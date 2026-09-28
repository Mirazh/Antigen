/**
 * Автомат забега: `build` → `wave` → `report` → следующий `build`, и конец забега
 * (GDD §4.2, §4.4, §8.2, §8.12, §17.3, канон C2, D97, D198, D202, D213, D218, D258–D263).
 *
 * Это первое место в проекте, где существует ЗАБЕГ, а не отдельная волна: до него `startWave`
 * заводил состояние волны с нуля, поэтому `run.coreHpRestore` наблюдаемого эффекта не имел (D198), а
 * популяция жила ровно один шаг поколения. Здесь же круг замыкается: волна играется против
 * расстановки игрока, её отчёт запускает эволюцию в фоне (`evolving` — флаг, не состояние, §4.4), и
 * следующая волна собирается из того, что эволюция вернула, — или из прошлого поколения, если она
 * не уложилась в дедлайн (D258).
 *
 * **Две половины и граница между ними.** `transition` — чистая функция без таймеров, Worker и
 * ввода-вывода: таблица переходов §4.4 и вся арифметика забега (номер волны, остаток HP ядра, флаг
 * `evolving`, счёт промахов дедлайна). `RunMachine` — всё остальное: разговор с `CoreClient`, сборка
 * входа конвейера §8.2, состав запасной волны, таймер дедлайна отчёта и запись снимка в стор. Граница проведена так, потому
 * что проверяемо именно первое, а второе без подставного клиента не проверяемо вовсе: живое
 * поколение фазы 0 считается за 319 мс при дедлайне 5000 мс, и ветка промаха настоящим ядром не
 * воспроизводится.
 *
 * **Чисел игры здесь нет** (§18.5): число волн — `tuning.run.waves`, HP ядра — `tuning.run.coreHp`,
 * восстановление — `tuning.run.coreHpRestore`, дедлайн — `tuning.worker.deadlineMs`, сиды оценки —
 * `tuning.evolution.seedsPerGenome`. Перечень открытых контрмер берётся у ядра (`PROTO_TOWER_IDS`),
 * а не выписывается вторым списком (D262).
 *
 * **Порядок шагов поколения сюда не переезжает ни при каких обстоятельствах.** Шесть шагов §8.2
 * живут в `stepGeneration`; отсюда уходит только сообщение `evolve` (D264). Единственное место, где
 * забег зовёт функции состава напрямую, — запасная волна по D258: конвейер её не собрал, и собрать
 * её больше некому.
 */

import type {
  Arsenal,
  BiomeData,
  ContentIndex,
  DifficultyId,
  DiversityState,
  EvalBudget,
  Fitness,
  Layout,
  MutationBudget,
  MutationCard,
  Population,
  RawContentFiles,
  Tuning,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import {
  GENE_COUNT,
  PROTO_TOWER_IDS,
  biomassDiff,
  budgetFromTuning,
  composeWave,
  emptyDiversity,
  emptyTelemetry,
  evalSeeds,
  generationLimits,
  genomeAt,
  initialPopulation,
  stream,
  streamSeed,
  unpackFitness,
  waveIncomeParts,
  wildTypeWave,
} from '@antigen/core';

import type { ShownCard } from '../render/creatures';
import type { CoreClient, EvolveRequest, EvolvedResult } from '../worker/client';
import type { CoreClients, CoreMode } from '../worker/fallback';

import type { Store, UiState } from './store';

/** Имя потока эволюции (§17.3): `rng.evo` = `hash(masterSeed, "evo", generation)`. */
const EVO_STREAM = 'evo';

/** Имя потока состава волны (§17.3): `rng.compose` = `hash(masterSeed, "compose", wave)`. */
const COMPOSE_STREAM = 'compose';

/** Имя потока симуляции (§17.3): `rng.sim` = `hash(masterSeed, "sim", wave, generation, j)`. */
const SIM_STREAM = 'sim';

/**
 * Индексы потока `rng.sim` БОЕВОЙ волны (§17.3): `generation = 0`, `j = 0`.
 *
 * Ноль здесь означает «не прогон оценки»: у оценки `generation` ≥ 1 и `j` = 0…3. Числа выписаны
 * именами, потому что перепутанные местами индексы дают другую волну при том же сиде — молча.
 */
const BATTLE_GENERATION = 0;
const BATTLE_RUN = 0;

/**
 * Номер потока `rng.evo` СТАРТОВОЙ популяции — ноль (D218).
 *
 * Шаги поколения нумеруются с единицы, и взять для стартовой популяции `evo/1` значит прокрутить
 * одну последовательность дважды: числа, выбравшие мутирующие гены, повторно выберут стартовые
 * центроиды k-means++ шага 1. Индекс потока не совпадает с полем `generation` самой популяции,
 * равным единице, и это нарочно — индекс есть номер шага, ПОРОДИВШЕГО популяцию, а стартовую не
 * породил ни один.
 */
const START_POPULATION_STREAM = 0;

/**
 * Завершённых волн на момент рождения стартовой популяции — ноль (D202).
 *
 * До первой волны не завершена ни одна, и это не выбор, а определение: `generationLimits` читает
 * `ceiling(tuning, completedWave)` и `evalMaxCost(tuning, completedWave + 1)`. Сегодня обе половины
 * совпадают с теми, что дала бы единица (предел стоимости упирается в пол
 * `evolution.evalBudgetMin`, а потолок адаптации читает только `normalizeFull`), то есть выбор
 * ненаблюдаем до T-0.8.2 — тем важнее, чтобы он был выведен, а не угадан.
 */
const NO_WAVE_COMPLETED = 0;

/**
 * Прототипное подмножество `RunState` (C2, §4.4).
 *
 * Полных состояний четырнадцать, и остальные девять приходят не сюда: `boot`, `menu`, `run_setup`,
 * `lab`, `replay`, `codex` — экраны вне забега, `paused` — T-1.3, `endless_prompt` и `summary` —
 * фаза 1 вместе с экраном итогов (D261). Имена — EN id канона дословно: они уезжают в
 * `window.__antigen.run` и в телеметрию §17.10, и переименовать их потом нельзя.
 */
export type RunState = 'build' | 'wave' | 'report' | 'victory' | 'defeat';

/**
 * Состояние забега целиком — всё, что переживает отдельную волну.
 *
 * Модель неизменяема: `transition` собирает новый объект, а не правит старый. Так снимок, уже
 * отданный стору и подписчикам, остаётся таким, каким его увидели (то же правило, что у `Store`
 * дня 5), и так же он ляжет в снапшот реплея T-0.10.2.
 */
export interface RunModel {
  /** Где забег сейчас (§4.4). */
  state: RunState;
  /** Номер идущей волны, с 1 (C2). В `build` — волны, которая пойдёт по «Готов». */
  wave: number;
  /** Номер поколения текущей популяции (§8.4): у стартовой — единица. */
  generation: number;
  /** HP ядра: в `build` — с чем волна начнётся, после волны — остаток (D22, D97). */
  coreHp: number;
  /** Флаг §4.4, не состояние: поднимается при входе в `report`, снимается ТОЛЬКО по `evolved`. */
  evolving: boolean;
  /** Сид забега (§17.3, §12.6): из него выводятся все потоки. */
  masterSeed: number;
  /** Чем считается ядро в этом запуске (T-0.6.3): выбор сделан `createCoreClients`, не забегом. */
  mode: CoreMode;
  /** Состав ближайшей волны (§17.5). */
  waveSpec: WaveSpec;
  /** Популяция текущего поколения: из неё собирается запасная волна при промахе дедлайна (D258). */
  population: Population;
  /**
   * Приспособленность по слотам той же популяции — ЗНАЧЕНИЯ, а не записи `Fitness`.
   *
   * По проводу едет `fitnessValues` (§17.7), а пять промилльных слагаемых и телеметрия остаются на
   * стороне Worker: главному потоку нужна оценка, и собрать из неё запись с нулями значило бы
   * завести ту самую тихую ложь, которую запрещает D208. Единственный читатель — `composeWave`, и
   * он читает ровно `value`.
   */
  fitnessValues: number[];
  /**
   * Три карты мутаций поколения (§8.14, D227); при промахе дедлайна повторяются прошлые (D258). У
   * «закрепления» — с геномом его элита (D312): носителей такой карты находят по нему.
   */
  cards: ShownCard[];
  /** Центроиды ниш по стабильным id — вход `prevCentroids` следующего поколения (D209). */
  centroids: Int32Array | null;
  /** Память забега о разнообразии (§8.10, D264): уезжает в `evolve` и возвращается в `evolved`. */
  diversity: DiversityState;
  /** Арсенал забега: открытое §6.2 и поставленное в расстановке (D262). */
  arsenal: Arsenal;
  /**
   * Маска виденных поведений (D126): в фазе 0 ноль и в Worker не уезжает (D263).
   *
   * Поведенческие гены заперты биомом, поэтому ни один существующий геном не может поднять бит —
   * ноль здесь не заглушка, а единственное достижимое значение. Передачей займётся та задача,
   * которая отопрёт первый поведенческий ген.
   */
  seenBehaviors: number;
  /** Промахов дедлайна ПОДРЯД (§8.12): второй подряд включает режим fallback — T-0.9.4. */
  missedDeadlines: number;
}

/**
 * События забега — ровно пять (контракт T-0.6.4).
 *
 * Данные события несут потому, что `transition` чистая: всё, что она кладёт в модель, обязано
 * прийти аргументом. `ready` несёт арсенал, потому что «Готов» замораживает расстановку — с этого
 * момента и волна, и оценка идут против неё (столп P-A, §4.2), и пересобирать `placed` позже
 * значило бы объяснять волну не той расстановкой, что её встретила.
 */
export type RunEvent =
  | { type: 'ready'; arsenal: Arsenal }
  | { type: 'waveEnded'; coreDamage: number }
  | { type: 'coreDown'; coreDamage: number }
  | {
      type: 'evolved';
      population: Population;
      fitnessValues: number[];
      cards: ShownCard[];
      centroids: Int32Array;
      diversity: DiversityState;
      waveSpec: WaveSpec;
    }
  | { type: 'deadline'; waveSpec: WaveSpec };

/**
 * Таблица переходов §4.4 и вся арифметика забега — чистой функцией.
 *
 * **Событие, которого состояние не знает, оставляет модель прежней** — той же ссылкой. Это не
 * снисходительность к вызывающему: поздний `evolved` приходит уже в `build` или в `wave` (дедлайн
 * счёт не отменяет, §8.12), лишний «Готов» приходит из кнопки, а отказ конвейера — из промиси,
 * которую никто не ждал. Падать на них значило бы ронять забег ради событий, которые протокол
 * считает законными.
 *
 * @param model текущее состояние забега
 * @param event что случилось
 * @param tuning ручки забега: число волн, HP ядра и переключатель его восстановления
 */
export function transition(model: Readonly<RunModel>, event: RunEvent, tuning: Tuning): RunModel {
  switch (event.type) {
    case 'ready':
      // §4.2: «Готов» завершает строительство досрочно. Таймер 60/75 с — T-1.3.
      if (model.state !== 'build') return model;
      return { ...model, state: 'wave', arsenal: event.arsenal };

    case 'waveEnded':
      if (model.state !== 'wave') return model;
      // Эволюция стартует при входе в `report` (§4.2), поэтому флаг поднимается здесь же.
      return { ...model, state: 'report', coreHp: hpLeft(model, event.coreDamage), evolving: true };

    case 'coreDown': {
      if (model.state !== 'wave') return model;
      const left = hpLeft(model, event.coreDamage);
      if (left > 0) {
        // Событие обнуления ядра шлёт только волна, снявшая последние HP (D97). Промах здесь
        // молчалив: забег объявил бы поражение живому ядру, и ни один тип этого не поймает.
        throw new RangeError(`transition: coreDown при остатке HP ядра ${left} — ядро ещё живо (D97)`);
      }
      return { ...model, state: 'defeat', coreHp: left, evolving: false };
    }

    case 'evolved': {
      // Поколение применяется ВСЕГДА, в срок оно пришло или нет: §8.12 требует, чтобы эволюция,
      // не уложившаяся в дедлайн, досчитала в фоне и её результат применился к следующему
      // поколению. Не применяется только состав волны — ближайшая уже собрана по D258.
      const adopted: RunModel = {
        ...model,
        population: event.population,
        fitnessValues: event.fitnessValues,
        centroids: event.centroids,
        diversity: event.diversity,
        generation: event.population.generation,
        evolving: false,
      };

      // Состав и карты применяются ВМЕСТЕ — или не применяются вовсе. Карта обещает группу волны
      // (§8.11 шаг 1, D26), и свойство §17.9 «геном из карты всегда есть в `WaveSpec.groups`»
      // держится только этой связкой: карты одного поколения при составе другого показывают игроку
      // врага, которого в бою не будет.
      //
      // «Этот отчёт заказал это поколение» проверяется НОМЕРОМ волны, а не состоянием: отчёт,
      // заставший конвейер занятым, своего поколения не заказывает вовсе (`startEvolution`
      // возвращается молча), и чужое, досчитанное от прошлой волны, пришло бы в него состоянием
      // `report` и было бы взято целиком. Поколение, заказанное на завершённой волне `w`, собирает
      // состав `w + 1`; отчёт волны `w` стоит с `model.wave === w`.
      const ours = model.state === 'report' && event.waveSpec.wave === model.wave + 1;
      if (!ours) return adopted;
      return leaveReport({ ...adopted, cards: event.cards, waveSpec: event.waveSpec, missedDeadlines: 0 }, tuning);
    }

    case 'deadline':
      if (model.state !== 'report') return model;
      // Флаг `evolving` НЕ снимается: он снимается только по `evolved` (§4.4), а счёт продолжается
      // (§8.12). Кнопка отчёта при этом отпирается и по дедлайну — это уже дело T-0.6.5.
      return leaveReport({ ...model, waveSpec: event.waveSpec, missedDeadlines: model.missedDeadlines + 1 }, tuning);
  }
}

/**
 * Остаток HP ядра после волны: урон вычитается, ноль — пол (D97).
 *
 * Клампится именно `coreHp`, а не `coreDamage`: нанесённый урон продолжает считаться и за нулём —
 * на нём стоят метрики дня 8.
 */
function hpLeft(model: Readonly<RunModel>, coreDamage: number): number {
  return Math.max(0, model.coreHp - coreDamage);
}

/**
 * Копия популяции со СВОИМИ буферами — то, что уезжает в сообщении `evolve`.
 *
 * Перечень копируемого совпадает с перечнем переносимого (`transfers`, D264) не случайно и не
 * навсегда: допишут `Population` пятым буфером — допишется он и в обе эти стороны. Второй список
 * заводить нельзя, поэтому копируется популяция ЦЕЛИКОМ через распыление, а каждый типизированный
 * массив — своим `slice`.
 *
 * Копия не трогает детерминизм: по проводу и так едет клон, а ядро читает популяцию, не правя её.
 * Цена — 5,6 КБ геномов на поколение, то есть одно поколение в 320 мс против буфера, который иначе
 * молча опустел бы у владельца.
 */
function clonePopulation(population: Population): Population {
  return {
    ...population,
    genomes: population.genomes.slice(),
    niches: population.niches.slice(),
    parentIndex: population.parentIndex.slice(),
    mutatedGenes: population.mutatedGenes.slice(),
  };
}

/**
 * Карты поколения с геномом элита у «закрепления» (D312).
 *
 * Снимается здесь, в момент прихода поколения, а не по месту чтения: `eliteIndex` указывает в
 * популяцию ЭТОГО поколения (D26 — `evolve` кладёт элит в слоты по порядку), а популяцию модели
 * позже сменит опоздавшее поколение, пока карты остаются прежними (D258). Копия, а не вид: геном
 * живёт с картой дольше, чем популяция, из которой он взят. Карты без «закрепления» возвращаются
 * тем же массивом.
 *
 * @param cards карты пришедшего поколения
 * @param population популяция того же поколения, после `evolve`
 */
function withEliteGenomes(cards: readonly MutationCard[], population: Population): ShownCard[] {
  if (!cards.some((card) => card.template === CONSOLIDATE)) return cards as ShownCard[];
  return cards.map((card) =>
    card.template === CONSOLIDATE
      ? { ...card, eliteGenome: Int32Array.from(genomeAt(population, card.eliteIndex)) }
      : card,
  );
}

/** Шаблон «закрепления» — единственной карты, чей геном носителей не приходит обещанной группой (D312). */
const CONSOLIDATE = 'T_CONSOLIDATE';

/**
 * Выход из отчёта — единственная развилка конца забега (§4.4): `report → victory` после последней
 * волны, иначе `report → build` со следующей волной.
 *
 * HP ядра на входе в `build` решает `run.coreHpRestore` (D22, D198): при `true` волна начинается с
 * полного `run.coreHp`, при `false` остаток переносится. Литерала здесь нет и быть не может —
 * обе величины лежат в ветке `run` файла ручек.
 */
function leaveReport(next: RunModel, tuning: Tuning): RunModel {
  if (next.wave >= tuning.run.waves) return { ...next, state: 'victory' };
  return {
    ...next,
    state: 'build',
    wave: next.wave + 1,
    coreHp: tuning.run.coreHpRestore ? tuning.run.coreHp : next.coreHp,
  };
}

/**
 * Чем забег играет одну волну.
 *
 * Швом, а не вызовом `createWaveLoop` изнутри, по двум причинам сразу. Кадр волны принадлежит не
 * автомату, а точке входа — `WaveLoop.advance` зовёт кадр тикера Pixi (T-0.6.6, §17.8), — и второе:
 * лок-степ требует `Playback`, то есть Pixi, который под jsdom не поднимается вовсе. Забег при этом
 * остаётся владельцем клиента и остатка HP ядра: раннер получает и то и другое аргументами и своего
 * решения ни о том, ни о другом не принимает.
 *
 * @param client клиент `sim` пары (T-0.6.3)
 * @param layout расстановка, против которой идёт волна
 * @param coreHp перенесённый остаток HP ядра или `undefined` — волна берёт полное `run.coreHp` (D260)
 */
export type PlayWave = (
  client: CoreClient,
  layout: Layout,
  spec: WaveSpec,
  seed: number,
  coreHp?: number,
) => Promise<WaveResult>;

/** Всё, что забег берёт снаружи. */
export interface RunDeps {
  /** Индекс контента: из него приходят все числа забега (§18.5). */
  content: ContentIndex;
  /** Четыре прочитанных файла — их забег отдаёт обоим клиентам сообщением `init` (§17.7). */
  files: RawContentFiles;
  /** Расстановка игрока: панель строительства правит её на месте (D119). */
  layout: Layout;
  /** Стор интерфейса дня 5: в него уезжает снимок модели. */
  store: Store<UiState>;
  /** Пара клиентов и выбранная среда — готовыми от `createCoreClients()` (T-0.6.3). */
  clients: CoreClients;
  /** Сид забега (§17.3): выбирается вне ядра, приходит из `?seed=` или от запуска. */
  masterSeed: number;
  /** Сложность забега: скрытого умолчания нет ни в ядре, ни здесь (D213). */
  difficulty: DifficultyId;
  /** Чем играть волну. */
  playWave: PlayWave;
}

/** Забег, которым управляет интерфейс. */
export interface RunMachine {
  /** Текущий снимок забега — тот же объект, что лежит в сторе. */
  readonly model: Readonly<RunModel>;
  /**
   * «Готов»: `build` → `wave`, волна играется целиком, дальше отчёт и эволюция в фоне.
   *
   * Разрешается, когда забег дошёл до отчёта (эволюция при этом ещё считается) или до конечного
   * состояния. Вызов не из `build` не делает ничего: кнопка вправе нажаться дважды.
   */
  ready(): Promise<void>;
}

class Run implements RunMachine {
  private current: RunModel;

  /**
   * Заказано ли поколение, на которое ещё не пришло ни `evolved`, ни отказа.
   *
   * Поле модели `evolving` на этот вопрос не отвечает: оно поднимается ВХОДОМ в `report` (§4.4) и
   * снимается только приходом поколения, то есть к моменту заказа оно уже поднято. А знать надо
   * именно занятость клиента — после промаха дедлайна счёт продолжается (§8.12), и следующий
   * отчёт застаёт конвейер занятым.
   */
  private evolvePending = false;

  /**
   * Таймер дедлайна ОТЧЁТА (§8.12, C2): заводится входом в `report`, снимается выходом из него.
   *
   * Второй источник дедлайна рядом с `onDeadline` клиента нужен потому, что клиентский таймер
   * ставится ОТПРАВКОЙ `evolve` и снимается отказом конвейера: отчёт, своего поколения не
   * заказавший (конвейер занят прошлым) или получивший `error` вместо поколения, остался бы без
   * дедлайна вовсе. А «переход `report → build` — только по `evolved` или по дедлайну 5 с от входа
   * в `report`» (C2, §4.2) исключений не знает: отпустить такой отчёт сразу значило бы завести
   * третий выход из отчёта, которого нет ни в каноне, ни в GDD. Отсчёт идёт ОТ ВХОДА в отчёт —
   * оттуда же, откуда его ведёт канон, — а какой из двух таймеров сработает первым, неважно:
   * `missDeadline` смотрит на состояние, и второй приходит уже не в `report`.
   */
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: RunDeps) {
    const { content, masterSeed, difficulty } = deps;
    // Контент уезжает в оба клиента здесь, а не у вызывающего: забег — единственный владелец пары
    // в бою, и порядок «init раньше всего остального» гарантируется тем, что его никому не
    // поручено соблюдать.
    deps.clients.evo.init(deps.files, content.contentHash);
    deps.clients.sim.init(deps.files, content.contentHash);

    const budget = this.budget();
    const population = initialPopulation(
      content,
      budget,
      generationLimits(content.tuning, NO_WAVE_COMPLETED, budget),
      stream(masterSeed, EVO_STREAM, START_POPULATION_STREAM),
    );
    const firstWave = 1;
    this.current = {
      state: 'build',
      wave: firstWave,
      generation: population.generation,
      coreHp: content.tuning.run.coreHp,
      evolving: false,
      masterSeed,
      mode: deps.clients.mode,
      // §7.7: состав волны 1 — дикий тип, он не зависит от популяции вовсе, и карт на ней не бывает
      // (они рождаются шагом конвейера, который впервые отработает в отчёте первой волны).
      // `composeWave` для волны 1 делает ровно это, но требует оценку по всем слотам, которой у
      // ещё не оценённой популяции нет.
      waveSpec: wildTypeWave(
        content,
        this.biome(),
        biomassDiff(content.tuning, firstWave, difficulty),
        stream(masterSeed, COMPOSE_STREAM, firstWave),
      ),
      population,
      fitnessValues: [],
      cards: [],
      centroids: null,
      diversity: emptyDiversity(),
      arsenal: this.arsenal(),
      seenBehaviors: 0,
      missedDeadlines: 0,
    };
    deps.store.set({ run: this.current });

    // Worker не собрался, и пара ушла на срезы (R14). Это не событие забега — таблица §4.4 его не
    // знает, и состояние от него не меняется, — а смена среды: модель получает её тем же снимком,
    // что и всё остальное, иначе `window.__antigen.run.mode` врал бы до конца забега.
    deps.clients.onFallback?.(() => {
      this.current = { ...this.current, mode: 'fallback' };
      deps.store.set({ run: this.current });
    });

    // Дедлайн приходит сообщением, а не отменой счёта (§8.12): обработчик ставится один раз на
    // забег, а какому отчёту он достался, решает состояние модели.
    deps.clients.evo.onDeadline(() => {
      this.missDeadline();
    });
  }

  get model(): Readonly<RunModel> {
    return this.current;
  }

  async ready(): Promise<void> {
    // Через локальную величину, а не прямым сравнением поля: сужение типа по полю `this.current`
    // компилятор держит до конца метода — вызов `apply`, который это поле меняет, он не видит, — и
    // следующая проверка состояния стала бы «сравнением, которого не бывает».
    const started: RunState = this.current.state;
    if (started !== 'build') return;
    this.apply({ type: 'ready', arsenal: this.arsenal() });
    // Доход прошлой волны виден до начала следующей (D321): во время боя «+N» читался бы как
    // заработанное в этой волне.
    this.deps.store.set({ income: null });

    const wave = this.current.wave;
    let result: WaveResult;
    try {
      result = await this.play(wave);
    } catch (failure) {
      // D269: сбой боевого клиента посреди волны заканчивает забег. До этой ветки отказ доходил до
      // `void run.ready()` точки входа и проглатывался там молча, а забег оставался в состоянии
      // `wave` НАВСЕГДА — против D259, на котором стоит критерий дня, и молчаливым висом спека,
      // который ждёт конечного состояния. Правильный ответ §17.7 — авторские волны, но их заводит
      // T-0.9.4; до неё подставить в бой нечего, и `victory` объявил бы победу, которой не было.
      this.clearDeadline();
      this.apply({ type: 'coreDown', coreDamage: this.current.coreHp });
      throw failure;
    }

    // D97: волна доигрывается до конца, и только теперь решается, поражение это или отчёт. Своей
    // арифметики у развилки нет — остаток считает `transition`, здесь только знак.
    const lethal = this.current.coreHp - result.coreDamage <= 0;
    const type = lethal ? 'coreDown' : 'waveEnded';
    this.apply({ type, coreDamage: result.coreDamage });

    // Поражение отчёта не открывает: у проигранного забега следующего поколения не бывает.
    const reached: RunState = this.current.state;
    if (reached !== 'report') return;

    // Доход за волну — ПРИ ВХОДЕ В ОТЧЁТ (C8, D12, D278), то есть здесь и только на этой ветви:
    // за проигранную волну не платят, потому что тратить уже негде. Остаток живёт в `UiState.atp`
    // (D253), а не в модели забега: второй экземпляр одного числа разъехался бы с первым.
    // Слагаемые кладутся рядом с суммой (D321): счётчик АТФ показывает «+N» и раскладывает его, а
    // и слагаемые, и сумму `total` считает ядро — своего счёта у представления нет.
    const { content, difficulty, store } = this.deps;
    const parts = waveIncomeParts(content.tuning, wave, result.killedBiomass, result.leakedBiomass, difficulty);
    store.set({
      atp: store.get().atp + parts.total,
      income: { wave, ...parts, leaked: result.leaked },
    });

    this.startEvolution(wave);
  }

  /**
   * Отчёт: поколение уходит считаться в фон (§4.2, §8.12).
   *
   * Промись не ждётся вовсе — её ждёт сам отчёт: до `evolved` или дедлайна забег стоит в `report`, а
   * дальше идёт по тому из двух, что случилось раньше.
   *
   * @param completedWave ЗАВЕРШЁННАЯ волна `w` (D202); целевая — `w + 1`
   */
  private startEvolution(completedWave: number): void {
    if (this.evolvePending) {
      // Прошлое поколение ещё считается: дедлайн счёт НЕ отменяет (§8.12), и клиент второго
      // `evolve` не принимает — `CoreClient.evolve` бросает синхронно, потому что два поколения
      // подряд сбили бы поток `rng.evo`. Поэтому этот отчёт своего поколения не заказывает — и
      // ждёт ровно столько же, сколько всякий другой: до `evolved` (чужое поколение досчитает, и
      // §8.12 велит его усвоить) или до дедлайна от входа в `report` (C2, §4.2). Отпускать его
      // раньше нельзя: это был бы третий выход из отчёта, которого канон не знает. Таймер ему
      // поставлен входом в отчёт, а не отправкой `evolve`, — иначе ждать было бы нечем.
      return;
    }
    const request = this.request(completedWave);
    const pending = this.deps.clients.evo.evolve(request, () => undefined);
    this.evolvePending = true;
    void pending.then(
      (evolved) => {
        this.evolvePending = false;
        this.adopt(evolved);
      },
      () => {
        // Отказ конвейера (§17.7 — триггер fallback, R14): поколения не будет, и следующее
        // заказывать уже можно. Отчёт при этом отпускает не отказ, а его собственный дедлайн: C2
        // знает ровно два выхода из `report`, и «Worker упал» среди них нет. Ждёт он не впустую и
        // не навсегда — ждёт таймер, поставленный входом в отчёт, поэтому забег доигрывается до
        // конечного состояния (D259), а не встаёт в отчёте.
        this.evolvePending = false;
      },
    );
  }

  /**
   * Сыграть волну: тот же лок-степ, что и у страницы сверки, на настоящем воспроизведении.
   *
   * Отдельным методом, чтобы отказ волны ловился ОДНИМ `try` вокруг одного вызова: раскрытые
   * аргументы внутри `try` затянули бы туда и сбор сида, а сбой сида — это не сбой волны.
   *
   * @param wave номер идущей волны
   */
  private play(wave: number): Promise<WaveResult> {
    const { deps } = this;
    return deps.playWave(
      deps.clients.sim,
      deps.layout,
      this.current.waveSpec,
      // Сид боевой волны (§17.3): `generation = 0`, `j = 0` отличают её от прогонов оценки.
      streamSeed(deps.masterSeed, SIM_STREAM, wave, BATTLE_GENERATION, BATTLE_RUN),
      // Остаток переносится только при снятом флаге (D260): при поднятом волна берёт полное
      // `run.coreHp` сама, и лишний аргумент был бы вторым местом, знающим стартовое HP.
      deps.content.tuning.run.coreHpRestore ? undefined : this.current.coreHp,
    );
  }

  /** Поколение пришло — в срок или после дедлайна, разницы для приёмки нет (§8.12). */
  private adopt(evolved: EvolvedResult): void {
    this.apply({
      type: 'evolved',
      population: evolved.population,
      fitnessValues: unpackFitness(evolved.fitnessValues),
      cards: withEliteGenomes(evolved.cards, evolved.population),
      centroids: evolved.centroids,
      diversity: evolved.diversity,
      waveSpec: evolved.waveSpec,
    });
  }

  /**
   * Промах дедлайна (§8.12, D258): ближайшая волна собирается на популяции ПРОШЛОГО поколения и
   * помечается `fallback`, карты при входе в `build` повторяются, а счёт продолжается в фоне.
   */
  private missDeadline(): void {
    if (this.current.state !== 'report') return;
    this.apply({ type: 'deadline', waveSpec: this.fallbackWave(this.current.wave + 1) });
  }

  /**
   * Запасной состав волны (D258).
   *
   * Ветвей отступления две, и обе названы D268, уточнившим D258.
   *
   * Промах дедлайна при живой популяции прошлого поколения — `composeWave` на ней. Отказ конвейера
   * (`error` §17.7: Worker не собрался, упал или отказал на первом поколении забега) — правило
   * волны 1, дикий тип §7.7: когда ни одно поколение не оценено, информации, из которой можно было
   * бы собрать состав, не существует вовсе, а `composeWave` на неоценённой популяции завела бы
   * тихую ложь об измерении — `value` есть ключ отбора, и нули в нём запрещает D208.
   *
   * Бюджет у обеих ветвей ОДИН и общий для всякой реальной волны — `biomassDiff`, то есть с
   * множителем сложности (D202). D258 называл голый `biomass(tuning, wave)` по недосмотру: на
   * сложности прототипа множитель нейтрален (1000 ‰) и числа совпадают, поэтому ошибка была
   * невидима до дня 8, когда бот пойдёт по трём сложностям. Исправлено D268.
   *
   * @param wave номер СОБИРАЕМОЙ волны — ближайшей, то есть `w + 1`
   */
  private fallbackWave(wave: number): WaveSpec {
    const { content, masterSeed, difficulty } = this.deps;
    const model = this.current;
    if (model.fitnessValues.length !== model.population.size) {
      // Первый отчёт забега: оценённого поколения ещё нет. Ветка достижима — и не дедлайном
      // (поколение фазы 0 считается за 319 мс при дедлайне 5000 мс), а ОТКАЗОМ конвейера: `error`
      // §17.7 объявлен триггером fallback и приходит, в частности, когда Worker не собрался или
      // упал на первом же поколении (R14). Падать здесь нельзя: бросок из обработчика отклонения
      // промиси оставил бы забег в `report` навсегда, то есть дал бы вылет вместо конечного
      // состояния, которого требует D259.
      //
      // Состав берётся правилом волны 1 (§7.7): дикий тип не зависит от популяции вовсе, а
      // сочинять оценку, которой не было, нельзя — `value` есть ключ отбора `composeWave`, и нули
      // в нём означали бы тихую ложь об измерении (D208). Номер волны при этом настоящий:
      // `wildTypeWave` ставит первый, потому что для неё он и писан.
      return {
        ...wildTypeWave(
          content,
          this.biome(),
          // Полевая волна, а не группа оценки: бюджет с множителем сложности (D202).
          biomassDiff(content.tuning, wave, this.deps.difficulty),
          stream(masterSeed, COMPOSE_STREAM, wave),
        ),
        wave,
        fallback: true,
      };
    }
    const spec = composeWave(
      content,
      model.population,
      this.fitness(),
      model.cards,
      wave,
      this.biome(),
      biomassDiff(content.tuning, wave, difficulty),
      this.budget(),
      // Тот же поток, каким собрал бы эту волну конвейер (§17.3): потоки выводятся из сида и номера
      // волны, а не хранятся, поэтому опоздавшее поколение ничего не сдвигает.
      stream(masterSeed, COMPOSE_STREAM, wave),
    );
    // `composeWave` ставит `fallback = false` (это его нормальный выход), а волна, собранная в обход
    // конвейера, обязана быть помеченной: флаг едет в чекпоинт реплея (§17.6).
    return { ...spec, fallback: true };
  }

  /** Вход конвейера поколения целиком (D264, §8.2): состояние забега уезжает копией. */
  private request(completedWave: number): EvolveRequest {
    const deps = this.deps;
    const model = this.current;
    return {
      layout: deps.layout,
      arsenal: model.arsenal,
      // Копия, а не сама популяция забега: четыре её буфера объявлены переносом (колонка
      // `transfer` §17.7, D264), и `postMessage` отсоединяет их У ОТПРАВИТЕЛЯ. Отдай сюда
      // `model.population` — и ровно в окне между `evolve` и `evolved`, то есть ровно тогда, когда
      // D258 велит собрать состав на популяции ПРОШЛОГО поколения, у забега лежала бы популяция с
      // пустыми массивами. Молча: `size` остаётся числом 64, `composeWave` не падает и собирает
      // волну из нулевых геномов (D266 — отсоединённый вид просто пуст).
      population: clonePopulation(model.population),
      prevCentroids: model.centroids,
      wave: completedWave,
      budget: this.budget(),
      difficulty: deps.difficulty,
      evalBudget: this.evalBudget(completedWave, model),
      masterSeed: deps.masterSeed,
      generation: model.generation,
      diversity: model.diversity,
      deadlineMs: deps.content.tuning.worker.deadlineMs,
    };
  }

  /**
   * Ступень оценки (§8.12, D93, D208): в фазе 0 она всегда полная.
   *
   * Выбор ступени по `msPerRun` — T-1.17; здесь стоит инвариант D208 `runs = геномы × сиды`, а число
   * сидов приходит из `evolution.seedsPerGenome`. Сиды считает ядро (`evalSeeds`) и от ЦЕЛЕВОЙ
   * волны `w + 1` (D202): второй счёт той же формулы разошёлся бы с первым молча.
   */
  private evalBudget(completedWave: number, model: Readonly<RunModel>): EvalBudget {
    const tuning = this.deps.content.tuning;
    const seeds = evalSeeds(this.deps.masterSeed, completedWave + 1, model.generation, tuning.evolution.seedsPerGenome);
    return { runs: model.population.size * seeds.length, seeds, only: 'all' };
  }

  /**
   * Приспособленность по слотам в форме, которую требует `composeWave`.
   *
   * Слагаемые и телеметрия по проводу не едут (§17.7), а состав волны читает только `value` —
   * поэтому нули здесь не подмена измерения, а единственная честная форма: собирать их обратно
   * неоткуда, и притворяться, что они измерены, запрещает D208.
   */
  private fitness(): Fitness[] {
    const telemetry = emptyTelemetry(this.deps.layout, this.biome());
    return this.current.fitnessValues.map((value) => ({
      value,
      coreDamage: 0,
      progress: 0,
      lifetime: 0,
      absorbed: 0,
      penalty: 0,
      telemetry,
    }));
  }

  /**
   * Арсенал забега (D262): четыре прототипные башни §6.2 и типы расстановки.
   *
   * Перечень открытого берётся у ядра — тот же список, которым `protoLayout` ставит башни
   * прототипа, — а не выписывается здесь вторым. Вакцины, зоны, биопсия и действия `action:*` в
   * фазе 0 заперты, и карта мутации честно печатает по ним «locked»: подсказка называет контрмеру,
   * которой у игрока ещё нет, а не обещает то, чего в сборке не существует.
   */
  private arsenal(): Arsenal {
    // Порядок — порядок `Layout.towers`, без повторов. Список читается только на принадлежность,
    // но обязан быть определён, а не зависеть от обхода множества.
    const placed: string[] = [];
    for (const tower of this.deps.layout.towers) {
      if (!placed.includes(tower.type)) placed.push(tower.type);
    }
    return { unlocked: PROTO_TOWER_IDS, placed };
  }

  /** Бюджет мутаций забега (§8.8): сложность передаётся явно (D213). */
  private budget(): MutationBudget {
    const content = this.deps.content;
    const biome = this.biome();
    // Склейка «фаза контента + заперто биомом» принадлежит вызывающей стороне (§7.7): ядро второй
    // копии флагов не держит.
    const locked = new Uint8Array(GENE_COUNT);
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      if (content.genes[gene].phase > 0 || biome.lockedGenes[gene] === 1) locked[gene] = 1;
    }
    return budgetFromTuning(content.tuning, this.deps.difficulty, locked);
  }

  /** Данные биома забега: `Layout` хранит только его id (§17.5). */
  private biome(): BiomeData {
    const biome = this.deps.content.biomes[this.deps.layout.biome];
    if (biome === undefined) throw new Error(`run: биом «${this.deps.layout.biome}» не найден в контенте`);
    return biome;
  }

  /** Применить событие, завести или снять дедлайн отчёта и поднять снимок в стор. */
  private apply(event: RunEvent): void {
    const next = transition(this.current, event, this.deps.content.tuning);
    if (next === this.current) return;
    const was = this.current.state;
    this.current = next;
    if (next.state === 'report' && was !== 'report') this.armDeadline();
    else if (next.state !== 'report') this.clearDeadline();
    this.deps.store.set({ run: next });
  }

  /**
   * Завести дедлайн отчёта: `tuning.worker.deadlineMs` от входа в `report` (§8.12, C2).
   *
   * Литерала здесь нет и быть не может — дедлайн приходит из ручек той же строкой, что уезжает в
   * сообщение `evolve`, и разойтись вторым числом ему негде.
   */
  private armDeadline(): void {
    this.clearDeadline();
    this.deadlineTimer = setTimeout(() => {
      this.deadlineTimer = null;
      this.missDeadline();
    }, this.deps.content.tuning.worker.deadlineMs);
  }

  /** Снять таймер: отчёт кончился, и его дедлайну больше некуда сработать. */
  private clearDeadline(): void {
    if (this.deadlineTimer !== null) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
  }
}

/**
 * Завести забег: стартовая популяция, состав первой волны и фаза строительства.
 *
 * Волна 1 собирается здесь же, а не по первому «Готов»: карты и состав показываются при входе в
 * `build` (§4.2), и первый `build` наступает сразу.
 */
export function createRunMachine(deps: RunDeps): RunMachine {
  return new Run(deps);
}
