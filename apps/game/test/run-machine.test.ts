/**
 * T-0.6.4 · автомат забега: `evolving`, дедлайн, конец забега (GDD §4.2, §4.4, §8.12, C2).
 *
 * Здесь впервые проверяется ЗАБЕГ, а не волна: «Готов» → волна → отчёт с фоновой эволюцией →
 * следующий `build` по `evolved` или дедлайну → конец забега после последней волны или при
 * обнулении ядра.
 *
 * **Чем проверяется.** Ядро за каналом сообщений подменено (`fake-client.ts`), и это не упрощение,
 * а единственный способ увидеть ветки §8.12: живое поколение фазы 0 считается за 319 мс при
 * дедлайне 5000 мс (замер разведки дня 6), то есть промах дедлайна настоящим конвейером не
 * воспроизводится вовсе, а «Worker молчит» и «Worker прислал `error`» — тем более. Зато ВСЁ, что
 * автомат отправляет ядру, остаётся настоящим: вход конвейера `EvolveRequest`, перенос HP ядра
 * пятым аргументом `startWave` (D260) и состав запасной волны, собранный настоящим `composeWave`
 * (D258). Поколение-образец при этом считается настоящим шагом ядра — подставить вместо него
 * пустую популяцию значило бы собирать запасную волну из того, чего эволюция не рождает.
 *
 * **Что именно проверяется и почему именно так.**
 *
 * 1. **`report → build` только по `evolved` или дедлайну** (§4.2, C2) — критерий карточки.
 *    Проверяется с обеих сторон: чистая `transition` не двигает отчёт НИ ОДНИМ другим событием, а
 *    живой автомат с молчащим клиентом остаётся в `report` через обороты очереди задач. Автомат,
 *    уходящий в `build` сразу после волны, красит только вторую половину — и наоборот.
 * 2. **Конец забега** — «после последней волны — victory»: и таблицей переходов, и полным циклом
 *    из `tuning.run.waves` волн, доигранным до конечного состояния (D259).
 * 3. **Обнуление ядра даёт `defeat` ПОСЛЕ конца волны** (D97). Проверяется порядком: пока волна не
 *    закрыта, автомат обязан стоять в `wave` и не звать `abort` — обрыв сделал бы длину волны
 *    зависимой от урона и сломал сравнение прогонов.
 * 4. **`run.coreHpRestore` решает, переносится ли HP ядра** (D198, D260). Контраст: тот же забег на
 *    контенте с поднятым и со снятым флагом, и наблюдается ровно то, что уезжает в ядро, — пятый
 *    аргумент `startWave`. Автомат, ведущий остаток в модели, но не передающий его, красит
 *    проверку модели и падает на проверке аргумента.
 * 5. **Промах дедлайна собирает волну на ПРОШЛОМ поколении и ставит `fallback`** (D258). Состав
 *    сверяется с эталоном, посчитанным теми же функциями ядра, И с составом на СТАРТОВОЙ популяции:
 *    без второго сравнения автомат, собравший волну не из того, стоял бы зелёным.
 * 6. **Стартовая популяция — поток `rng.evo` с номером ноль** (D218). Ловушка названа «Граблями»
 *    карточки: индекс 1 прокручивает одну последовательность дважды, и поймать это можно только
 *    сравнением с обоими вариантами — оба воспроизводимы.
 * 7. **Популяция забега переживает отправку конвейеру.** Четыре буфера `Population` уезжают
 *    ПЕРЕНОСОМ (колонка `transfer` §17.7, D264), то есть `postMessage` отсоединяет их у
 *    отправителя, — а D258 велит собрать состав запасной волны ровно в окне между `evolve` и
 *    `evolved`. Подставной клиент этого не видит вовсе: он ничего не постит. Поэтому проверка
 *    стоит на НАСТОЯЩЕЙ паре `createFallbackClients()` с настоящим `MessageChannel` (глобала
 *    `Worker` под jsdom нет, а перенос через порт работает по-настоящему), и состав сверяется со
 *    снимком популяции, снятым ДО отправки.
 * 8. **Что автомат ОТПРАВИЛ, а не только что он сложил в модель**: сид боевой волны (§17.3),
 *    состав и расстановка в `startWave`, вход конвейера `EvolveRequest` поле за полем (D264) и
 *    контент, уехавший обоим клиентам сообщением `init`. Забег, ведущий верную модель и играющий
 *    чужой волной, обязан краснеть.
 * 9. **Отказ конвейера отпускает отчёт так же, как дедлайн** (§17.7 — `error` как триггер
 *    fallback, R14) — и отпускает его ровно ДЕДЛАЙН: C2 знает два выхода из `report`, и «Worker
 *    упал» среди них нет, а свой таймер клиент отказом снимает вместе с поколением. Проверяется на
 *    ПЕРВОМ отчёте, где оценённого поколения ещё нет: забег обязан дойти до `build`, а не встать в
 *    отчёте навсегда (D259). Там же — бюджет запасной волны с множителем сложности (D202), и
 *    потому на «Пандемии»: на прототипной «Вспышке» множитель нейтрален и формулы неотличимы.
 * 10. **Счёт промахов подряд** (§8.12) и усвоение ОПОЗДАВШЕГО поколения: дедлайн счёт не
 *     отменяет, и результат применяется к следующему поколению. Забег, выбрасывающий опоздавший
 *     ответ, эволюционировал бы от одной популяции вечно. Счёт именно ПОДРЯД идущих: поколение,
 *     пришедшее в срок, его обнуляет, иначе два промаха в разных местах забега включили бы режим
 *     fallback T-0.9.4 там, где §8.12 его не включает.
 * 11. **Чужое событие оставляет модель ТОЙ ЖЕ ССЫЛКОЙ**, из каждого из пяти состояний: сверка по
 *     полю `state` пропускает тихую правку HP ядра и флага `evolving`.
 * 12. **«Готов» замораживает расстановку** (столп P-A): панель правит `Layout` на месте (D119), и
 *     башня, поставленная за фазу `build`, обязана дойти и до модели, и до `EvolveRequest`.
 * 13. **Стартовый снимок забега лежит в сторе до первого «Готов»**: первая фаза `build` — ровно
 *     то, что игрок видит в начале забега, и HUD T-0.6.5 читает её оттуда.
 *
 * Режим детерминизма ядра (§17.2) на этот файл не действует: `apps/game` — слой представления.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type {
  Arsenal,
  BiomeData,
  BiomeJson,
  ContentIndex,
  DifficultyId,
  Fitness,
  GeneJson,
  GenerationResult,
  Layout,
  MutationBudget,
  Population,
  RawContentFiles,
  TowerJson,
  TuningJson,
  WaveResult,
} from '@antigen/core';
import {
  GENE_COUNT,
  PROTO_TOWER_IDS,
  biomass,
  biomassDiff,
  budgetFromTuning,
  composeWave,
  emptyDiversity,
  emptyTelemetry,
  evalSeeds,
  generationLimits,
  genomeAt,
  initialPopulation,
  loadContent,
  packFitness,
  packTelemetry,
  protoLayout,
  stepGeneration,
  stream,
  streamSeed,
  wildTypeWave,
} from '@antigen/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CoreClient, EvolvedResult } from '../src/worker/client';
import type { CoreMode } from '../src/worker/fallback';
import { createFallbackClients } from '../src/worker/fallback';
import type { RunEvent, RunMachine, RunModel, RunState } from '../src/state/run';
import { createRunMachine, transition } from '../src/state/run';
import type { Store, UiState } from '../src/state/store';
import { UI_DEFAULTS, createStore } from '../src/state/store';
import type { FakeCoreClient } from './fake-client';
import { createFakeClient } from './fake-client';

const raw: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};
const content = loadContent(raw);

/** Биом прототипа (C2): единственный биом фазы 0. */
const biome = content.biomes['biome:bloodstream'];

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в тестах ядра и дней 5–6. */
const SEED = 305419896;

/** Сложность прототипа (D213): скрытого умолчания внутри ядра нет, её называет запуск. */
const DIFFICULTY = 'outbreak';

/**
 * Сложность с НЕнейтральным множителем биомассы (§12.3): «Пандемия», 1200 ‰.
 *
 * Нужна ровно там, где проверяется бюджет полевой волны: на «Вспышке» множитель равен 1000 ‰, и
 * `biomassDiff` неотличима от базовой `biomass` — тест на прототипной сложности красит обе формулы
 * разом и не ловит ту, что расходится с D202.
 */
const HARD = 'pandemic';

/** Имя потока эволюции (§17.3). */
const EVO_STREAM = 'evo';

/** Имя потока состава волны (§17.3). */
const COMPOSE_STREAM = 'compose';

/** Имя потока симуляции (§17.3): `rng.sim` = `hash(masterSeed, "sim", wave, generation, j)`. */
const SIM_STREAM = 'sim';

/** Индексы потока `rng.sim` БОЕВОЙ волны (§17.3): не прогон оценки — поколение 0, прогон 0. */
const BATTLE_GENERATION = 0;
const BATTLE_RUN = 0;

/** Номер потока `rng.evo` стартовой популяции — ноль (D218): её не породил ни один шаг поколения. */
const START_GENERATION_STREAM = 0;

/**
 * Завершённая волна на момент рождения стартовой популяции — ноль: до первой волны не завершена ни
 * одна (D202). Число попадает только в `generationLimits`, и обе его половины на стартовой популяции
 * совпадают с теми, что дала бы единица (`maxCost` упирается в пол `evolution.evalBudgetMin`, а
 * потолок адаптации 1000 ‰ стартовый потомок не достигает: ≤ 3 гена по ≤ амплитуде), поэтому выбор
 * между нулём и единицей здесь не наблюдаем — его держит `generationLimits` по имени.
 */
const NO_WAVE_COMPLETED = 0;

/** Сидов оценки в образце поколения: один — образцу довольно, а считается он вчетверо быстрее. */
const SAMPLE_SEEDS = 1;

/** Урон ядру за подставную волну: мал настолько, что забег из 15 волн его переживает. */
const SMALL_CORE_DAMAGE = 3;

/** Тиков в подставной волне: число теста, важно лишь то, что волна не пустая. */
const FAKE_TICKS = 120;

/** Оборотов очереди задач, за которые молчащий отчёт обязан остаться отчётом. */
const SILENT_TURNS = 5;

/** Расстановка забега: четыре прототипные башни (§6.2) — из них же собирается `placed` арсенала. */
function runLayout(): Layout {
  return protoLayout(content, biome);
}

/** Замороженные гены прототипа: фаза контента плюс запертые биомом (§7.7). */
function protoLockedGenes(index: ContentIndex): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (index.genes[i].phase > 0 || biome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций прототипа: сложность передаётся явно (D213). */
function runBudget(index: ContentIndex = content): MutationBudget {
  return budgetFromTuning(index.tuning, DIFFICULTY, protoLockedGenes(index));
}

/**
 * Стартовая популяция забега — ровно та, которую обязан построить автомат: поток `rng.evo` с
 * номером ноль (D218) и ограничения «ни одна волна не завершена».
 */
function startPopulation(streamIndex: number = START_GENERATION_STREAM): Population {
  const budget = runBudget();
  return initialPopulation(
    content,
    budget,
    generationLimits(content.tuning, NO_WAVE_COMPLETED, budget),
    stream(SEED, EVO_STREAM, streamIndex),
  );
}

/**
 * Образец поколения — НАСТОЯЩИЙ шаг ядра, а не рукописная популяция.
 *
 * Из него собирается ответ `evolved`, и на нём же стоит вся проверка D258: запасную волну
 * `composeWave` собирает из оценённой элиты, а у выдуманной популяции оценок нет вовсе — состав
 * вышел бы пустым, и проверка стала бы бессодержательной. Считается один раз на файл: это 64
 * симуляции волны.
 */
let sampleCache: GenerationResult | null = null;
function sampleGeneration(): GenerationResult {
  if (sampleCache === null) {
    const population = startPopulation();
    const budget = runBudget();
    const layout = runLayout();
    const completedWave = 1;
    const seeds = evalSeeds(SEED, completedWave + 1, population.generation, SAMPLE_SEEDS);
    sampleCache = stepGeneration(
      content,
      layout,
      { unlocked: PROTO_TOWER_IDS, placed: layout.towers.map((t) => t.type) },
      population,
      null,
      completedWave,
      budget,
      DIFFICULTY,
      { runs: population.size * seeds.length, seeds, only: 'all' },
      stream(SEED, EVO_STREAM, population.generation),
      SEED,
      population.generation,
      emptyDiversity(),
    );
  }
  return sampleCache;
}

/** Ответ `evolved` в форме §17.7: плоские буферы собирает тот же кодек, что и диспетчер (D216). */
function sampleEvolved(wave?: number): EvolvedResult {
  const step = sampleGeneration();
  return {
    population: step.population,
    centroids: step.centroids,
    diversity: step.diversity,
    fitnessValues: packFitness(step.fitness),
    telemetry: packTelemetry(step.fitness.map((fitness) => fitness.telemetry)),
    cards: step.cards,
    // Номер целевой волны — параметром, а не намертво из образца: конвейер собирает состав для
    // `w + 1` от той волны, на которой его заказали, и забег берёт состав только у СВОЕГО поколения
    // (иначе карты одного поколения приехали бы с составом другого). Образец, замерший на второй
    // волне, годился бы только для первого оборота цикла.
    waveSpec: wave === undefined ? step.waveSpec : { ...step.waveSpec, wave },
    stats: { simsPerSec: 0, msPerRun: 0, H: 0, H_pheno: 0 },
  };
}

/**
 * ВТОРОЕ поколение-образец — отличимое от первого.
 *
 * Тот же настоящий шаг ядра (второй стоил бы ещё 64 симуляций и ничего бы не добавил), но со
 * своими объектами и своим номером поколения: проверка «опоздавший результат усвоен» на ОДНОМ
 * образце зелена сама собой — забег уже держит ровно его.
 */
let laterCache: EvolvedResult | null = null;
function laterEvolved(): EvolvedResult {
  if (laterCache === null) {
    const step = sampleGeneration();
    laterCache = {
      ...sampleEvolved(),
      population: { ...clonePopulation(step.population), generation: step.population.generation + 1 },
      centroids: step.centroids.slice(),
      diversity: { ...step.diversity },
    };
  }
  return laterCache;
}

/**
 * Приспособленность по слотам из значений, приехавших по проводу.
 *
 * Пять промилльных слагаемых и телеметрия остаются на стороне Worker (кодек §17.7), а `composeWave`
 * читает только `value` — поэтому эталон собирается ровно так же, как это делает автомат.
 */
function fitnessFrom(values: readonly number[], layout: Layout, data: BiomeData = biome): Fitness[] {
  return values.map((value) => ({
    value,
    coreDamage: 0,
    progress: 0,
    lifetime: 0,
    absorbed: 0,
    penalty: 0,
    telemetry: emptyTelemetry(layout, data),
  }));
}

/**
 * Итог подставной волны: автомат читает из него `coreDamage`, а с D278 ещё и обе биомассы —
 * убитую и утёкшую, из которых считается доход волны (§11.2). Всё остальное — форма (C6).
 */
function fakeWaveResult(
  coreDamage: number,
  layout: Layout,
  killedBiomass = 0,
  leakedBiomass = 0,
  spawnedBiomass = 0,
): WaveResult {
  return {
    hash: '0'.repeat(16),
    ticks: FAKE_TICKS,
    leakedBiomass,
    killedBiomass,
    spawnedBiomass,
    coreDamage,
    killed: 0,
    leaked: 0,
    survived: 0,
    deathHeat: new Int32Array(0),
    leakHeat: new Int32Array(0),
    telemetry: [],
    total: emptyTelemetry(layout, biome),
    events: new Int32Array(0),
  };
}

/**
 * Контент забега: индекс и ТЕ ЖЕ четыре файла, из которых он собран.
 *
 * Парой, а не одним индексом, потому что забег шлёт клиентам `init(files, contentHash)`, а
 * настоящий диспетчер собирает индекс из файлов сам и сверяет хэш (§17.7): индекс от одних ручек с
 * файлами от других разошёлся бы хэшем и получил `error` вместо поколения.
 */
interface RunContent {
  index: ContentIndex;
  files: RawContentFiles;
}

/** Контент прототипа как есть. */
const base: RunContent = { index: content, files: raw };

/** Контент с правленой ручкой: индекс пересобирается из тех же файлов, что уедут в `init`. */
function tuned(patch: (tuning: TuningJson) => void): RunContent {
  const tuning = JSON.parse(JSON.stringify(tuningJson)) as TuningJson;
  patch(tuning);
  const files = { ...raw, tuning };
  return { index: loadContent(files), files };
}

/** Контент со снятым переключателем восстановления HP ядра (D198): контраст ветки переноса. */
function contentWithRestore(restore: boolean): RunContent {
  return tuned((tuning) => {
    tuning.run.coreHpRestore = restore;
  });
}

/** Забег целиком: автомат, подставная пара клиентов, стор и расстановка. */
interface Harness {
  machine: RunMachine;
  evo: FakeCoreClient;
  sim: FakeCoreClient;
  store: Store<UiState>;
  layout: Layout;
  index: ContentIndex;
}

/** Забег с произвольным `evo`-клиентом: подставным в большинстве проверок, настоящим — в одной. */
interface Run {
  machine: RunMachine;
  store: Store<UiState>;
  layout: Layout;
  index: ContentIndex;
}

/** Что стенд вправе подменить в забеге — и ничего сверх. */
interface RunOptions {
  /** Чем считается ядро (T-0.6.3): забег берёт выбор среды готовым и своего не делает. */
  mode?: CoreMode;
  /** Расстановка игрока: панель правит её НА МЕСТЕ (D119), поэтому иногда ею владеет сам тест. */
  layout?: Layout;
  /** Сложность забега (D213): на её множителе стоит бюджет полевой волны (D202). */
  difficulty?: DifficultyId;
  /** Регистрация наблюдателя подмены Worker-а срезами (R14): так тест держит рычаг подмены. */
  onFallback?: (cb: () => void) => void;
}

/**
 * Завести забег. Волну играет подставной раннер: настоящую волну ведёт кадр тикера Pixi (T-0.6.6),
 * а лок-степ T-0.5.5 требует `Playback`, то есть Pixi, — под jsdom не поднимается ни тот, ни другой.
 */
function machineWith(c: RunContent, evo: CoreClient, sim: CoreClient, opts: RunOptions = {}): Run {
  const index = c.index;
  const layout = opts.layout ?? protoLayout(index, index.biomes[biome.id]);
  const store = createStore<UiState>({
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    coreHpLive: null,
    atp: index.tuning.economy.startAtp,
    run: null,
    ...UI_DEFAULTS,
  });
  const machine = createRunMachine({
    content: index,
    files: c.files,
    layout,
    store,
    clients: { evo, sim, mode: opts.mode ?? 'fallback', onFallback: opts.onFallback },
    masterSeed: SEED,
    difficulty: opts.difficulty ?? DIFFICULTY,
    playWave: (client, waveLayout, spec, seed, coreHp) => {
      client.startWave(waveLayout, spec, seed, coreHp);
      return client.finish();
    },
  });
  return { machine, store, layout, index };
}

/** Забег на подставной паре клиентов — им проверяется всё, кроме переноса буферов. */
function harness(c: RunContent = base, opts: RunOptions = {}): Harness {
  const evo = createFakeClient();
  const sim = createFakeClient();
  return { ...machineWith(c, evo, sim, opts), evo, sim };
}

/**
 * Настоящий клиент главного потока с рычагом дедлайна.
 *
 * Часы теста — не стенные: ждать дедлайн 5000 мс (§8.12) по-настоящему значило бы держать прогон
 * пять секунд, а подменить клиента подставным нельзя — проверяется ровно то, чего подставной не
 * делает: настоящий `postMessage` со списком переноса. Поэтому подменён ОДИН метод — регистрация
 * обработчика дедлайна, — а `init`, `evolve` и всё остальное уходят настоящему клиенту нетронутыми.
 */
function withDeadlineLever(client: CoreClient): CoreClient & { fireDeadline(): void } {
  let deadline: (() => void) | null = null;
  return {
    get msPerRun(): number {
      return client.msPerRun;
    },
    init: (files, hash) => {
      client.init(files, hash);
    },
    evolve: (req, onProgress) => client.evolve(req, onProgress),
    onDeadline: (cb) => {
      deadline = cb;
    },
    onError: (cb) => {
      client.onError(cb);
    },
    onBroken: (cb) => {
      client.onBroken(cb);
    },
    startWave: (layout, spec, seed, coreHp) => {
      client.startWave(layout, spec, seed, coreHp);
    },
    stepWave: (ticks, actions) => client.stepWave(ticks, actions),
    onEvents: (cb) => {
      client.onEvents(cb);
    },
    finish: () => client.finish(),
    abort: () => {
      client.abort();
    },
    fireDeadline: () => {
      if (deadline === null) throw new Error('withDeadlineLever: обработчика дедлайна нет — его ставит забег');
      deadline();
    },
  };
}

/** Копия популяции со своими буферами — снимок «до отправки», который перенос не отсоединяет. */
function clonePopulation(population: Population): Population {
  return {
    ...population,
    genomes: population.genomes.slice(),
    niches: population.niches.slice(),
    parentIndex: population.parentIndex.slice(),
    mutatedGenes: population.mutatedGenes.slice(),
  };
}

/** Сыграть волну до конца: «Готов», итог волны, и автомат доходит до отчёта или конца забега. */
async function playWave(h: Harness, coreDamage: number): Promise<void> {
  await playWaveOn(h.machine, h.sim, h.layout, coreDamage);
}

/** То же для забега с настоящим `evo`-клиентом: волну и там закрывает подставной `sim`. */
async function playWaveOn(machine: RunMachine, sim: FakeCoreClient, layout: Layout, coreDamage: number): Promise<void> {
  const ready = machine.ready();
  sim.settleWave(fakeWaveResult(coreDamage, layout));
  await ready;
}

/** Сыграть волну и получить поколение в срок — один полный оборот цикла (§4.2). */
async function playAndEvolve(h: Harness, coreDamage: number = SMALL_CORE_DAMAGE): Promise<void> {
  await playWave(h, coreDamage);
  h.evo.settleEvolve(sampleEvolved(h.machine.model.wave + 1));
  await settle();
}

/** Оборот очереди задач: промиси разрешаются микрозадачами, и автомату нужен ход. */
async function settle(): Promise<void> {
  // Под подменёнными часами `setTimeout` не сработает, пока стрелки не двинут: оборот очереди в
  // таком тесте — это `advanceTimersByTimeAsync(0)`, и он же спускает микрозадачи.
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0);
    return;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Часы возвращаются настоящими всегда: подменённые часы в соседнем тесте — молчаливый вис. */
afterEach(() => {
  vi.useRealTimers();
});

/**
 * События, которых состояние НЕ знает, — по таблице §4.4.
 *
 * `evolved` не входит сюда ни из одного состояния: §8.12 велит усвоить поколение, пришедшее после
 * дедлайна, то есть уже в `build` или в `wave`, — и модель он меняет законно.
 */
const KNOWN_EVENTS: Record<RunState, readonly RunEvent['type'][]> = {
  build: ['ready'],
  wave: ['waveEnded', 'coreDown'],
  report: ['deadline'],
  victory: [],
  defeat: [],
};

function strangeEvents(model: Readonly<RunModel>): RunEvent[] {
  const known = KNOWN_EVENTS[model.state];
  const all: RunEvent[] = [
    { type: 'ready', arsenal: { unlocked: PROTO_TOWER_IDS, placed: [] } },
    { type: 'waveEnded', coreDamage: 0, leakPermille: 0 },
    { type: 'coreDown', coreDamage: content.tuning.run.coreHp },
    { type: 'deadline', waveSpec: model.waveSpec },
  ];
  return all.filter((event) => !known.includes(event.type));
}

/**
 * Крутить очередь задач, пока условие не выполнится.
 *
 * Настоящий диспетчер главного потока считает поколение СРЕЗАМИ через `setTimeout(0)` (T-0.6.3),
 * поэтому ждать его надо оборотами очереди, а не микрозадачами. Потолок оборотов — чтобы сломанное
 * ожидание падало сообщением, а не таймаутом прогона.
 */
async function until(ready: () => boolean, turns = 2000): Promise<void> {
  for (let turn = 0; turn < turns && !ready(); turn++) await settle();
  if (!ready()) throw new Error(`until: условие не выполнилось за ${turns} оборотов очереди`);
}

describe('T-0.6.4 · автомат забега', () => {
  it('Worker не собрался и пара ушла на срезы — mode в модели и сторе становится fallback (R14)', () => {
    // Критерий T-0.6.6 отличает боевой путь от запасного ровно полем `mode`. Подмена Worker-а
    // срезами доигрывает забег неотличимо, поэтому поле, застрявшее на `worker`, скрыло бы её от
    // спека навсегда. Смена среды при этом не событие забега: состояние §4.4 от неё не меняется.
    let fire: (() => void) | null = null;
    const h = harness(base, {
      mode: 'worker',
      onFallback: (cb) => {
        fire = cb;
      },
    });
    expect(h.machine.model.mode).toBe('worker');
    expect(fire, 'забег подписался на подмену').not.toBeNull();

    (fire as unknown as () => void)();
    expect(h.machine.model.mode).toBe('fallback');
    expect(h.store.get().run?.mode, 'снимок в сторе тот же').toBe('fallback');
    expect(h.machine.model.state, 'смена среды — не событие забега').toBe('build');
  });

  it('карта «закрепления» приходит в модель с геномом своего элита (D312)', async () => {
    // `eliteIndex` указывает в популяцию ЭТОГО поколения, а популяцию модели позже сменит опоздавшее
    // поколение, пока карты останутся прежними (D258). Поэтому геном снимается сразу, вместе с картой.
    const h = harness();
    await playWave(h, SMALL_CORE_DAMAGE);
    const base = sampleEvolved(h.machine.model.wave + 1);
    const last = base.cards.length - 1;
    const evolved: EvolvedResult = {
      ...base,
      cards: base.cards.map((c, i) => (i === last ? { ...c, template: 'T_CONSOLIDATE' } : c)),
    };
    h.evo.settleEvolve(evolved);
    await settle();
    const fixed = h.machine.model.cards[last];
    expect(fixed.template).toBe('T_CONSOLIDATE');
    expect(Array.from(fixed.eliteGenome ?? [])).toEqual(Array.from(genomeAt(evolved.population, fixed.eliteIndex)));
    expect(h.machine.model.cards[0].eliteGenome, 'картам с обещанной группой геном не нужен').toBeUndefined();
  });

  it('report → build только по evolved или дедлайну', async () => {
    // §4.2 и C2: «отчёт нельзя пропустить до `evolved` или дедлайна». Половина проверки — таблица
    // переходов, половина — живой автомат: автомат, уходящий в `build` сразу после волны, проходит
    // первую половину и падает на второй.
    const h = harness();

    // Снимок забега поднимает в стор КОНСТРУКТОР, а не первый переход: до «Готов» волны 1 стор
    // держал бы `run: null`, а с ним пусты были бы и HUD T-0.6.5 (волна, поколение, HP ядра, сид),
    // и три карты входа в `build`, и `window.__antigen.run`, на котором стоит критерий T-0.6.6. И
    // ровно первая фаза строительства — то, что игрок видит в начале забега.
    expect(h.store.get().run, 'стартовый снимок забега поднят в стор ещё до первого «Готов»').toBe(h.machine.model);
    expect(h.store.get().run?.state, 'и это фаза строительства первой волны (§4.4)').toBe('build');

    // Контент уезжает ОБОИМ клиентам, и делает это забег: он единственный владелец пары и
    // единственное место, где порядок «init раньше всего остального» вообще соблюдается (§17.7).
    // Потерянный `init` у конвейера означает поколение, посчитанное без контента, — за каналом.
    expect(h.evo.inits, 'конвейер получил контент сообщением init').toBe(1);
    expect(h.sim.inits, 'и боевой клиент тоже').toBe(1);
    expect(h.machine.model.missedDeadlines, 'промахов дедлайна в начале забега нет').toBe(0);

    const firstSpec = h.machine.model.waveSpec;
    await playWave(h, SMALL_CORE_DAMAGE);

    // Волна сыграна ТЕМ составом и ТОЙ расстановкой, что лежат у забега: проверка модели без этой
    // пары доказывала бы лишь содержимое поля, а не то, что этим составом сыграли.
    expect(h.sim.started.length, 'волна начата ровно одна').toBe(1);
    expect(h.sim.started[0].spec, 'в ядро уехал состав из модели, а не собранный заново').toBe(firstSpec);
    expect(h.sim.started[0].layout, 'и расстановка забега').toBe(h.layout);

    expect(h.machine.model.state, 'после волны забег стоит в отчёте (§4.2)').toBe('report');
    expect(h.machine.model.evolving, 'флаг поднимается при входе в report (§4.4)').toBe(true);
    expect(h.evo.evolving, 'эволюция заказана и считается в фоне (§8.12)').toBe(true);

    // Молчащий клиент: отчёт обязан стоять, сколько бы оборотов очереди ни прошло.
    for (let turn = 0; turn < SILENT_TURNS; turn++) await settle();
    expect(h.machine.model.state, 'молчащая эволюция отчёт не отпускает').toBe('report');

    // Ни одно другое событие отчёт не двигает — это и есть «только». Сверяется ССЫЛКА, а не поле
    // `state`: контракт `transition` сильнее («событие, которого состояние не знает, оставляет
    // модель прежней, ТОЙ ЖЕ ССЫЛКОЙ»), и охрана, ослабленная до «не конечное состояние», тихо
    // вычла бы урон из HP ядра и заново подняла `evolving`, не тронув имени состояния.
    const reported = h.machine.model;
    for (const event of strangeEvents(reported)) {
      expect(transition(reported, event, content.tuning), `событие ${event.type} отчёт не двигает`).toBe(reported);
    }

    // Первый из двух законных ходов — пришедшее поколение.
    const evolved = sampleEvolved();
    h.evo.settleEvolve(evolved);
    await settle();
    expect(h.machine.model.state, 'evolved отпускает отчёт (§4.2)').toBe('build');
    expect(h.store.get().run, 'и каждый вход в build поднят в стор тем же снимком').toBe(h.machine.model);
    expect(h.machine.model.evolving, 'флаг снимается по evolved и только по нему (§4.4)').toBe(false);
    expect(h.machine.model.wave, 'следующая волна — вторая').toBe(2);

    // Ради этого день и замыкает круг: состав, посчитанный конвейером, обязан ДОЙТИ до следующей
    // волны. Забег, принявший поколение и продолжающий играть состав волны 1, зелен во всём
    // остальном.
    expect(h.machine.model.waveSpec, 'состав из evolved усвоен забегом').toBe(evolved.waveSpec);
    expect(h.machine.model.waveSpec.fallback, 'нормальный выход конвейера fallback не помечен').toBe(false);
    expect(h.machine.model.missedDeadlines, 'поколение пришло в срок — счёт промахов обнулён (§8.12)').toBe(0);

    // Второй — промах дедлайна. Проверяется на ВТОРОМ отчёте: запасной состав D258 собирается из
    // оценённого поколения, а до первого `evolved` оценённого поколения в забеге нет.
    const secondSpec = h.machine.model.waveSpec;
    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.sim.started[1].spec, 'вторая волна сыграна составом, пришедшим из конвейера').toBe(secondSpec);
    expect(h.machine.model.state, 'вторая волна тоже кончается отчётом').toBe('report');
    h.evo.fireDeadline();
    await settle();
    expect(h.machine.model.state, 'дедлайн отпускает отчёт (§8.12)').toBe('build');
    expect(h.machine.model.wave, 'и забег идёт к третьей волне').toBe(3);
    expect(h.machine.model.evolving, 'а эволюция досчитывает в фоне — дедлайн счёт не отменяет (§8.12)').toBe(true);
    expect(h.machine.model.missedDeadlines, 'промах засчитан (§8.12)').toBe(1);
    expect(h.evo.aborts, 'abort по дедлайну не шлётся — это запрещено §8.12').toBe(0);
  });

  it('после последней волны — victory', async () => {
    // §4.4: `report → victory` после последней волны забега; число волн — `tuning.run.waves`, а не
    // литерал (D195: в прототипе их 15, в полной игре 20).
    const waves = content.tuning.run.waves;
    const h = harness();

    for (let wave = 1; wave <= waves; wave++) {
      expect(h.machine.model.wave, 'номер волны растёт ровно на единицу за оборот цикла').toBe(wave);
      expect(h.machine.model.state, 'каждый оборот начинается фазой строительства').toBe('build');
      await playAndEvolve(h);
    }

    expect(h.machine.model.state, 'забег доигран до конечного состояния (D259)').toBe('victory');
    expect(h.machine.model.wave, 'и кончился на последней волне, а не за ней').toBe(waves);
    expect(h.store.get().run?.state, 'состояние поднято в стор — из него его берёт window.__antigen.run').toBe(
      'victory',
    );

    // То же таблицей переходов: победа приходит от номера волны, а не от числа оборотов цикла.
    const last = h.machine.model;
    const notLast: RunModel = { ...last, state: 'report', wave: waves - 1 };
    // Каждому отчёту — СВОЁ поколение: состав берётся, только если он собран на следующую волну
    // именно этого отчёта, и одним событием обе строки проверить уже нельзя.
    expect(transition({ ...last, state: 'report' }, evolvedEvent(last.wave + 1), content.tuning).state).toBe('victory');
    expect(
      transition(notLast, evolvedEvent(notLast.wave + 1), content.tuning).state,
      'до последней волны отчёт ведёт в build',
    ).toBe('build');
  });

  it('сбой боевого клиента посреди волны заканчивает забег, а не вешает его', async () => {
    // D269. До этой ветки отказ волны доходил до `void run.ready()` точки входа и проглатывался
    // там молча: забег оставался в состоянии `wave` НАВСЕГДА — против D259, на котором стоит
    // критерий дня, и молчаливым висом спека T-0.6.6, который ждёт конечного состояния.
    const h = harness();
    const failed = h.machine.ready().then(
      () => 'доиграна',
      (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)),
    );
    await until(() => h.sim.started.length > 0);
    expect(h.machine.model.state, 'волна началась').toBe('wave');

    h.sim.failWave('stepWave: воркер упал');

    expect(await failed, 'отказ не проглочен — он летит вызывающему дальше').toBe('stepWave: воркер упал');
    expect(h.machine.model.state, 'забег доигран до конечного состояния (D259, D269)').toBe('defeat');
    expect(h.machine.model.coreHp, 'ядро обнулено — третьего конечного состояния у прототипа нет').toBe(0);
    expect(h.store.get().run?.state, 'конечное состояние поднято в стор').toBe('defeat');
  });

  it('поколение чужого отчёта не отдаёт ни состав, ни карты', () => {
    // Третий случай, которого не знала ни одна проверка: забег стоит в `report`, но СВОЕГО
    // поколения этот отчёт не заказывал — `startEvolution` возвращается молча, когда конвейер занят
    // прошлым. Досчитавшее чужое поколение приходит состоянием `report` и до этой правки бралось
    // целиком: состав волны, собранный на ДРУГОЙ номер, плюс карты этого поколения.
    //
    // Цена — столп P-B и свойство §17.9 «геном из карты всегда есть в `WaveSpec.groups`»: карта
    // обещает группу волны (§8.11 шаг 1, D26), и карты одного поколения при составе другого
    // показывают игроку врага, которого в бою не будет.
    const h = harness();
    const report: RunModel = { ...h.machine.model, state: 'report', wave: 7, evolving: true };

    // Чужое: собрано на волну 5, пока забег стоит в отчёте седьмой.
    const foreign = evolvedEvent(5) as Extract<RunEvent, { type: 'evolved' }>;
    const after = transition(report, foreign, content.tuning);

    expect(after.state, 'чужое поколение отчёт не отпускает').toBe('report');
    expect(after.waveSpec, 'состав чужой волны не берётся').toBe(report.waveSpec);
    expect(after.cards, 'и карты чужого поколения тоже: они ездят вместе с составом').toBe(report.cards);
    // А популяция, центроиды и память забега усвоены: §8.12 велит принять досчитанное поколение.
    expect(after.population, 'популяция усвоена').toBe(foreign.population);
    expect(after.generation, 'номер поколения усвоен').toBe(foreign.population.generation);
    expect(after.evolving, 'флаг снят приходом поколения (§4.4)').toBe(false);

    // Своё — берётся целиком, иначе охрана заперла бы забег насовсем.
    const own = evolvedEvent(report.wave + 1) as Extract<RunEvent, { type: 'evolved' }>;
    const moved = transition(report, own, content.tuning);
    expect(moved.state, 'своё поколение отпускает отчёт').toBe('build');
    expect(moved.waveSpec, 'состав своей волны взят').toBe(own.waveSpec);
    expect(moved.cards, 'и карты вместе с ним').toBe(own.cards);
  });

  it('снимок забега в сторе идёт за моделью на КАЖДОЙ фазе, а не только в build', async () => {
    // Инвариант, а не точечная проверка: стор читает HUD T-0.6.5 и хук T-0.6.6, и снимок, застрявший
    // на прошлой фазе, замораживает и волну, и HP ядра, и поколение — молча, при исправной модели.
    const h = harness();
    const seen: string[] = [];
    const check = (label: string): void => {
      seen.push(`${label}:${h.machine.model.state}`);
      expect(h.store.get().run, `${label}: снимок отстал от модели`).toBe(h.machine.model);
    };

    check('старт');
    await playWave(h, SMALL_CORE_DAMAGE);
    check('после волны');
    h.evo.settleEvolve(sampleEvolved());
    await settle();
    check('после поколения');

    // Фазы обязаны быть разными — иначе инвариант проверен трижды на одном и том же.
    expect(new Set(seen.map((s) => s.split(':')[1])).size, 'проверка прошла по разным фазам').toBeGreaterThan(1);
  });

  it('coreDown с несмертельным уроном — отказ, а не тихое поражение', () => {
    // D97: поражение объявляется по ОБНУЛЁННОМУ ядру. `transition` экспортируется, и её будущие
    // вызывающие — HUD, рекордер T-0.10.5, реплей — вправе прислать `coreDown` с любым уроном;
    // охрана обязана отличать «ядро пало» от «ядру попало». Тихое поражение при живом ядре кончило
    // бы забег там, где игрок ещё играет.
    const h = harness();
    const model: RunModel = { ...h.machine.model, state: 'wave' };
    expect(() => transition(model, { type: 'coreDown', coreDamage: 1 }, content.tuning)).toThrow(/ещё жив/);
    // Контраст: смертельный урон охрану проходит и даёт defeat.
    expect(transition(model, { type: 'coreDown', coreDamage: model.coreHp }, content.tuning).state).toBe('defeat');
  });

  it('последний отчёт, отпущенный дедлайном, тоже даёт victory', async () => {
    // D259: цикл обязан доигрываться до КОНЕЧНОГО состояния. Развилка «последняя волна → victory»
    // живёт в выходе из отчёта, а выходов из него два — `evolved` и дедлайн (C2, §4.2), — и тест
    // выше гоняет только первый. Дыра тихая: забег, отпустивший последний отчёт дедлайном, уходил
    // бы в `build` шестнадцатой волны и не достигал конечного состояния НИКОГДА, а спек T-0.6.6
    // ждёт его по `window.__antigen.run` и висел бы молча.
    const waves = content.tuning.run.waves;
    const h = harness();

    for (let wave = 1; wave < waves; wave++) await playAndEvolve(h);
    expect(h.machine.model.wave).toBe(waves);

    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.machine.model.state, 'последняя волна доиграна и забег стоит в отчёте').toBe('report');
    const missedBefore = h.machine.model.missedDeadlines;

    h.evo.fireDeadline();
    await settle();

    expect(h.machine.model.state, 'дедлайн последнего отчёта ведёт в victory, а не в шестнадцатую волну').toBe(
      'victory',
    );
    expect(h.machine.model.wave, 'и номер волны за последнюю не уходит').toBe(waves);
    expect(h.machine.model.missedDeadlines, 'промах при этом засчитан').toBe(missedBefore + 1);
    expect(h.store.get().run?.state, 'конечное состояние поднято в стор').toBe('victory');
  });

  it('состав и бюджет ПЕРВОЙ волны забега сверены с эталоном ядра', async () => {
    // Волна 1 — то, что игрок видит первым, и якорь детерминизма (§17.3, §17.6): её молчаливый
    // сдвиг переигрывает весь забег на том же сиде и обесценивает золотые фикстуры дня 10. Тесты
    // цикла сверяют сыгранную волну с моделью ССЫЛКОЙ — то есть доказывают, что сыграли тем, что
    // лежит в модели, но не то, ЧТО в ней лежит.
    const h = harness();
    const first = h.machine.model.waveSpec;
    const expected = wildTypeWave(
      content,
      biome,
      biomassDiff(content.tuning, 1, DIFFICULTY),
      stream(SEED, COMPOSE_STREAM, 1),
    );

    expect(first.wave, 'забег начинается с первой волны').toBe(1);
    expect(first.biomassBudget, 'бюджет — B(w) со множителем сложности (§11.4, D202)').toBe(expected.biomassBudget);
    expect(first.groups, 'состав — дикий тип §7.7 на потоке compose своей волны').toEqual(expected.groups);
    expect(first.fallback, 'первая волна забега отступлением не является').toBe(false);
  });

  it('бюджет запасной волны несёт множитель сложности, а не голое B(w)', async () => {
    // D268 поправил D258: бюджет запасной волны — общий для всякой реальной волны, то есть со
    // множителем (D202). На сложности прототипа множитель нейтрален (1000 ‰ у «Вспышки»), поэтому
    // обе формулы дают одно число и ошибка была невидима до дня 8. Здесь берётся «Пандемия» (1200
    // ‰), где они расходятся.
    const heavy: DifficultyId = 'pandemic';
    const h = harness(base, { difficulty: heavy });
    const evolved = sampleEvolved();

    await playWave(h, SMALL_CORE_DAMAGE);
    h.evo.settleEvolve(evolved);
    await settle();
    await playWave(h, SMALL_CORE_DAMAGE);
    h.evo.fireDeadline();
    await settle();

    const spec = h.machine.model.waveSpec;
    const withMultiplier = biomassDiff(content.tuning, spec.wave, heavy);
    expect(spec.fallback).toBe(true);
    expect(spec.biomassBudget, 'бюджет запасной волны — с множителем сложности (D268)').toBe(withMultiplier);
    expect(withMultiplier, 'фикстура сторожит сама себя: на этой сложности формулы обязаны расходиться').not.toBe(
      biomass(content.tuning, spec.wave),
    );
  });

  it('доход за волну начисляется при входе в отчёт и не начисляется за проигранную (D278)', async () => {
    // §11.2 и C8: платят при входе в `report`, тем же переходом, которым забег уходит считать
    // поколение. За волну, снявшую последние HP ядра, не платят — тратить уже негде.
    const h = harness();
    const before = h.store.get().atp;
    const killed = 240;

    const ready = h.machine.ready();
    await settle();
    h.sim.settleWave(fakeWaveResult(SMALL_CORE_DAMAGE, h.layout, killed, 0));
    await ready;

    expect(h.machine.model.state, 'волна закрыта отчётом').toBe('report');
    // Эталон считается формулой документа на ручках контента, а не берётся у `waveIncome`: общий
    // вызов двигался бы вместе с кодом и подсадку «платить вдвое» оставил бы зелёной.
    const { economy } = content.tuning;
    const mult = content.tuning.difficulty[DIFFICULTY].biomassMultPermille;
    const wave = 1;
    const expected =
      economy.incomeBase +
      economy.incomeSlope * wave +
      Math.trunc((killed * 1000) / (economy.killDivisor * mult)) +
      economy.noLeakBase +
      economy.noLeakSlope * wave;
    expect(h.store.get().atp - before, 'доход волны 1 на чистой волне').toBe(expected);

    // Проигранная волна: тот же вход, но урон смертельный — остаток не меняется вовсе.
    const lost = harness();
    const lostBefore = lost.store.get().atp;
    const lethal = content.tuning.run.coreHp + 1;
    const lostReady = lost.machine.ready();
    await settle();
    lost.sim.settleWave(fakeWaveResult(lethal, lost.layout, killed, 0));
    await lostReady;

    expect(lost.machine.model.state).toBe('defeat');
    expect(lost.store.get().atp, 'за проигранную волну не платят').toBe(lostBefore);
  });

  it('D321 · доход прошлой волны лежит в сторе по слагаемым до начала следующей волны', async () => {
    // Счётчик АТФ показывает «+N» и раскладывает его «база + убитые + без утечек (утекло K)».
    // Эталон — формула документа на ручках контента, как в тесте D278 выше.
    const h = harness();
    expect(h.store.get().income, 'до первой волны показывать нечего').toBeNull();
    const before = h.store.get().atp;
    const killed = 110;

    const ready = h.machine.ready();
    await settle();
    h.sim.settleWave({ ...fakeWaveResult(SMALL_CORE_DAMAGE, h.layout, killed, 10), leaked: 1 });
    await ready;

    const { economy } = content.tuning;
    const mult = content.tuning.difficulty[DIFFICULTY].biomassMultPermille;
    const base = economy.incomeBase + economy.incomeSlope;
    const kills = Math.trunc((killed * 1000) / (economy.killDivisor * mult));
    const income = { wave: 1, base, kills, perfect: 0, total: base + kills, leaked: 1 };
    expect(h.store.get().income, 'одна утечка — бонус за чистую волну потерян целиком').toEqual(income);
    expect(h.store.get().atp - before, '«+N» — ровно начисленное').toBe(income.total);

    // Отчёт отпущен — фаза строительства второй волны: «+N» ещё виден.
    h.evo.settleEvolve(sampleEvolved(2));
    await settle();
    expect(h.machine.model.state).toBe('build');
    expect(h.store.get().income, 'в фазе строительства доход прошлой волны на месте').toEqual(income);

    // Следующая волна пошла — «+N» пропадает вместе с ней.
    void h.machine.ready();
    await settle();
    expect(h.machine.model.state).toBe('wave');
    expect(h.store.get().income, 'с началом волны прошлый доход не показывается').toBeNull();
  });

  it('D321 · отчёт, отпущенный дедлайном, доход прошлой волны не теряет', async () => {
    // Второй выход из отчёта (§8.12): поколение не успело, забег идёт дальше запасной волной.
    const h = harness();
    const ready = h.machine.ready();
    await settle();
    h.sim.settleWave(fakeWaveResult(SMALL_CORE_DAMAGE, h.layout, 240, 0));
    await ready;
    const income = h.store.get().income;
    expect(income?.perfect, 'чистая волна — бонус на месте').toBeGreaterThan(0);

    h.evo.fireDeadline();
    await settle();
    expect(h.machine.model.state, 'дедлайн отпускает отчёт').toBe('build');
    expect(h.store.get().income, 'доход прошлой волны на месте и после дедлайна').toEqual(income);
  });

  it('D321 · за проигранную волну дохода нет — и показывать нечего', async () => {
    const h = harness();
    const ready = h.machine.ready();
    await settle();
    h.sim.settleWave(fakeWaveResult(content.tuning.run.coreHp + 1, h.layout, 240, 0));
    await ready;
    expect(h.machine.model.state).toBe('defeat');
    expect(h.store.get().income).toBeNull();
  });

  it('обнуление ядра даёт defeat после конца волны', async () => {
    // D97: при обнулении HP ядра волна ДОИГРЫВАЕТСЯ, и `defeat` показывается после неё. Обрыв
    // волны по нулю HP сделал бы её длину зависимой от урона и сломал сравнение прогонов.
    const h = harness();
    const lethal = content.tuning.run.coreHp + 1;

    const ready = h.machine.ready();
    expect(h.machine.model.state, 'пока волна идёт, забег стоит в wave').toBe('wave');

    // Волна ещё не закрыта — автомат не вправе ни объявить поражение, ни оборвать её.
    await settle();
    expect(h.machine.model.state, 'смертельный урон не обрывает волну (D97)').toBe('wave');
    expect(h.sim.aborts, 'и не шлёт abort').toBe(0);

    h.sim.settleWave(fakeWaveResult(lethal, h.layout));
    await ready;

    expect(h.machine.model.state, 'поражение приходит после конца волны (D97)').toBe('defeat');
    expect(h.machine.model.coreHp, 'HP ядра клампится в ноль (D97)').toBe(0);
    expect(h.evo.requests.length, 'у проигранного забега следующего поколения не бывает').toBe(0);
    expect(h.store.get().run?.state, 'конец забега поднят в стор').toBe('defeat');

    // Граница: волна, снявшая ПОСЛЕДНИЕ HP, — тоже поражение. Заведомо смертельный урон её не
    // проверяет, а ошибка ровно на ней (`< 0` вместо `<= 0`) отправила бы забег в отчёт с нулевым
    // ядром и дала бы ещё одну волну мёртвым ядром — прямое нарушение D97.
    const edge = harness();
    await playWave(edge, content.tuning.run.coreHp);
    expect(edge.machine.model.state, 'ровно обнулённое ядро кончает забег (D97)').toBe('defeat');
    expect(edge.machine.model.coreHp, 'и остаток равен нулю, а не отрицателен').toBe(0);
    expect(edge.evo.requests.length, 'поколения после поражения не заказывают').toBe(0);
  });

  it('run.coreHpRestore решает, переносится ли HP ядра между волнами', async () => {
    // D198 и D260: при `true` каждая волна начинается с полного `run.coreHp`, при `false` — с
    // остатка предыдущей, и остаток уезжает в ядро ПЯТЫМ АРГУМЕНТОМ `startWave`. Наблюдается
    // именно аргумент: автомат, ведущий остаток в модели и не передающий его, оставил бы
    // переключатель мёртвой ручкой — ровно той болезнью, которую лечит D199.
    const restored = harness(contentWithRestore(true));
    const carried = harness(contentWithRestore(false));
    const full = content.tuning.run.coreHp;

    for (const h of [restored, carried]) {
      await playAndEvolve(h, SMALL_CORE_DAMAGE);
      await playWave(h, SMALL_CORE_DAMAGE);
    }

    expect(restored.sim.started.length, 'обе волны начаты').toBe(2);
    for (const h of [restored, carried]) {
      // Та же пара, что и в первой проверке: наблюдается ОТПРАВЛЕННОЕ, а не сложенное в модель.
      expect(h.sim.started[1].spec, 'вторая волна сыграна составом из модели').toBe(h.machine.model.waveSpec);
      expect(h.sim.started[1].layout, 'и расстановкой забега').toBe(h.layout);
    }
    expect(restored.sim.started[0].coreHp, 'первая волна остатка не несёт ни при каком флаге').toBeUndefined();
    expect(restored.sim.started[1].coreHp, 'при coreHpRestore = true остаток не передаётся вовсе').toBeUndefined();
    expect(restored.machine.model.coreHp, 'и волна начинается с полного run.coreHp').toBe(full - SMALL_CORE_DAMAGE);

    expect(carried.sim.started[1].coreHp, 'при coreHpRestore = false едет остаток предыдущей волны').toBe(
      full - SMALL_CORE_DAMAGE,
    );
    expect(carried.machine.model.coreHp, 'и он же продолжает убывать').toBe(full - 2 * SMALL_CORE_DAMAGE);
  });

  it('промах дедлайна собирает волну на прошлом поколении и ставит fallback', async () => {
    // D258: ни нового контента, ни новых правил — состав ближайшей волны собирает `composeWave` на
    // популяции ПРОШЛОГО поколения, волна помечается `fallback = true`, а карты при входе в `build`
    // повторяются. `mutationPool` §8.12 заводит только T-0.9.4, и подставить оттуда нечего.
    const h = harness();
    const evolved = sampleEvolved();

    await playWave(h, SMALL_CORE_DAMAGE);
    h.evo.settleEvolve(evolved);
    await settle();
    await playWave(h, SMALL_CORE_DAMAGE);

    const before = h.machine.model;
    expect(before.state).toBe('report');
    h.evo.fireDeadline();
    await settle();

    const spec = h.machine.model.waveSpec;
    expect(spec.fallback, 'волна помечена fallback (D258)').toBe(true);
    expect(spec.wave, 'и собрана она на ближайшую волну').toBe(3);
    expect(h.machine.model.missedDeadlines, 'промах засчитан — на счёте стоит режим fallback §8.12').toBe(1);
    expect(h.machine.model.cards, 'карты при входе в build — те же, новых не рождается (D258)').toBe(before.cards);
    expect(h.machine.model.population, 'популяция осталась прошлой: поколение не пришло').toBe(evolved.population);

    // Эталон: тот же состав теми же функциями ядра на ТОЙ ЖЕ популяции прошлого поколения.
    const expected = composeWave(
      content,
      evolved.population,
      fitnessFrom([...evolved.fitnessValues], h.layout),
      evolved.cards,
      spec.wave,
      biome,
      biomass(content.tuning, spec.wave),
      runBudget(),
      stream(SEED, COMPOSE_STREAM, spec.wave),
    );
    expect(spec.groups, 'состав — из популяции прошлого поколения').toEqual(expected.groups);
    expect(spec.biomassBudget, 'бюджет — ближайшей волны').toBe(expected.biomassBudget);

    // И контраст: состав на СТАРТОВОЙ популяции — другой. Без него автомат, собравший волну не из
    // того, стоял бы зелёным: обе волны собраны настоящим `composeWave`.
    const startPop = startPopulation();
    const fromStart = composeWave(
      content,
      startPop,
      fitnessFrom(new Array<number>(startPop.size).fill(0), h.layout),
      [],
      spec.wave,
      biome,
      biomass(content.tuning, spec.wave),
      runBudget(),
      stream(SEED, COMPOSE_STREAM, spec.wave),
    );
    expect(spec.groups, 'и это не состав стартовой популяции').not.toEqual(fromStart.groups);

    // Арсенал забега — четыре прототипные башни и типы расстановки (D262): он уехал в конвейер
    // вместе с первым же поколением, и второго источника перечня в проекте нет.
    expect(h.evo.requests[0].arsenal.unlocked).toEqual(PROTO_TOWER_IDS);
    expect(h.evo.requests[0].arsenal.placed).toEqual(h.layout.towers.map((t) => t.type));
  });

  it('стартовая популяция забега строится на потоке evo с номером ноль', () => {
    // D218: шаги поколения нумеруются с единицы, и взять для стартовой популяции `evo/1` значит
    // прокрутить одну последовательность дважды — числа, выбравшие мутирующие гены, повторно
    // выберут стартовые центроиды k-means++ шага 1. Поймать это можно только сравнением с обоими
    // вариантами: оба воспроизводимы, и тест на одном из них зелен всегда.
    const h = harness();

    expect(h.machine.model.population.genomes).toEqual(startPopulation(0).genomes);
    expect(h.machine.model.population.genomes, 'поток evo/1 — это поток ПЕРВОГО шага поколения').not.toEqual(
      startPopulation(1).genomes,
    );
    expect(h.machine.model.generation, 'а поле generation стартовой популяции равно единице (§8.4)').toBe(1);
    expect(h.machine.model.mode, 'выбор среды автомат берёт готовым у createCoreClients (T-0.6.3)').toBe('fallback');
    expect(h.machine.model.seenBehaviors, 'маска виденных поведений в фазе 0 — ноль (D263)').toBe(0);

    // Контраст: тот же забег на паре, объявившей себя Worker-ом, обязан сказать `worker`. Без него
    // проверка сверяет литерал стенда с литералом кода, а `mode` уезжает в `window.__antigen.run`,
    // и критерий T-0.6.6 мерил бы им не то, что работает.
    const worker = harness(base, { mode: 'worker' });
    expect(worker.machine.model.mode, 'забег кладёт в модель то, что отдала createCoreClients').toBe('worker');
    expect(worker.store.get().run?.mode, 'и тем же снимком режим уезжает в стор (T-0.6.6)').toBe('worker');
  });

  it('чужое событие оставляет модель той же ссылкой', () => {
    // Контракт `transition`: «событие, которого состояние не знает, оставляет модель прежней — ТОЙ
    // ЖЕ ССЫЛКОЙ». Проверяется из всех пяти состояний, а не из одного отчёта: охрана каждого
    // перехода — отдельная строка кода, и ослабленная охрана (скажем, `waveEnded` до «лишь бы не
    // конечное состояние») правит модель, не трогая имени состояния: второй раз вычитает урон из
    // HP ядра и заново поднимает `evolving`.
    const h = harness();
    const states: RunState[] = ['build', 'wave', 'report', 'victory', 'defeat'];

    for (const state of states) {
      const model: RunModel = { ...h.machine.model, state };
      for (const event of strangeEvents(model)) {
        expect(transition(model, event, content.tuning), `${state} не знает события ${event.type}`).toBe(model);
      }
    }

    // А поздний `evolved` законен в любом состоянии: §8.12 велит усвоить результат, пришедший
    // после дедлайна, — застаёт он забег уже в `build` или в `wave`.
    const inBuild: RunModel = { ...h.machine.model, state: 'build' };
    const late = transition(inBuild, evolvedEvent(), content.tuning);
    expect(late.population, 'опоздавшее поколение усваивается где угодно (§8.12)').toBe(sampleEvolved().population);
    expect(late.state, 'но состояния не двигает: отчёт давно отпущен').toBe('build');
  });

  it('Готов замораживает расстановку забега', async () => {
    // Столп P-A: «Готов» замораживает расстановку, и дальше против НЕЁ идут и волна, и оценка.
    // Панель строительства правит `Layout` на месте (D119), поэтому арсенал, посчитанный
    // конструктором, к моменту нажатия устарел: башни, поставленные за фазу `build`, обязаны
    // попасть и в `arsenal.placed` модели, и в `EvolveRequest.arsenal`. Иначе конвейер адаптирует
    // патогенов против расстановки, которой игрок уже не играет, а разбор «кем убит» (C6) читает
    // чужой арсенал.
    const layout = runLayout();
    const built = layout.towers.pop();
    if (built === undefined) throw new Error('тест: прототипная расстановка пуста');
    const h = harness(base, { layout });

    expect(h.machine.model.arsenal.placed, 'этой башни на поле ещё нет').not.toContain(built.type);
    // Ровно то, что делает панель: дописывает башню в ту же расстановку (D119).
    layout.towers.push(built);

    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.machine.model.arsenal.placed, '«Готов» пересобирает арсенал по расстановке (D262)').toContain(built.type);
    expect(h.evo.requests[0].arsenal.placed, 'и он же уезжает в конвейер (столп P-A)').toContain(built.type);

    // То же таблицей переходов: `ready` кладёт в модель ПРИШЕДШИЙ арсенал, а не оставляет старый.
    const frozen: Arsenal = { unlocked: PROTO_TOWER_IDS, placed: [built.type] };
    const inBuild: RunModel = { ...h.machine.model, state: 'build' };
    expect(
      transition(inBuild, { type: 'ready', arsenal: frozen }, content.tuning).arsenal,
      'ready берёт арсенал события',
    ).toBe(frozen);
  });

  it('сид боевой волны берётся потоком sim с нулевыми поколением и прогоном', async () => {
    // §17.3 и D107: `rng.sim` = `hash(masterSeed, "sim", wave, generation, j)`, и у БОЕВОЙ волны
    // последние два индекса — нули; у прогонов оценки `generation` ≥ 1. Сид боевой волны — якорь
    // детерминизма и реплеев (§17.6): его молчаливый сдвиг переигрывает весь забег при том же
    // сиде, поэтому проверяется не только значение, но и обе соседние подмены.
    const h = harness();
    await playAndEvolve(h);
    await playWave(h, SMALL_CORE_DAMAGE);

    expect(h.sim.started.length, 'сыграны две волны').toBe(2);
    expect(h.sim.started[0].seed, 'сид волны 1 (§17.3)').toBe(
      streamSeed(SEED, SIM_STREAM, 1, BATTLE_GENERATION, BATTLE_RUN),
    );
    expect(h.sim.started[1].seed, 'сид волны 2').toBe(streamSeed(SEED, SIM_STREAM, 2, BATTLE_GENERATION, BATTLE_RUN));
    expect(h.sim.started[0].seed, 'и это не сид прогона ОЦЕНКИ первого поколения').not.toBe(
      streamSeed(SEED, SIM_STREAM, 1, 1, BATTLE_RUN),
    );
    expect(h.sim.started[0].seed, 'и не сид второго прогона той же волны').not.toBe(
      streamSeed(SEED, SIM_STREAM, 1, BATTLE_GENERATION, 1),
    );
  });

  it('вход конвейера поколения собран целиком', async () => {
    // D264 объявил полный состав сообщения `evolve`, и каждое его поле что-то держит: без
    // `prevCentroids` со второго поколения молча рушится стабильность id ниш (D209), подменённая
    // пустышкой `diversity` обнуляет память забега каждое поколение (§8.10), номер ЗАВЕРШЁННОЙ
    // волны вместо целевой ломает D202, а `evalBudget` держит инвариант D208 «runs = геномы ×
    // сиды». Проверка одного поля — `arsenal` — оставляла остальные одиннадцать немыми.
    const h = harness();
    const evolved = sampleEvolved();
    const seedsPerGenome = content.tuning.evolution.seedsPerGenome;

    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.evo.requests.length, 'первый отчёт заказал поколение').toBe(1);
    const first = h.evo.requests[0];

    expect(first.layout, 'расстановка — та же, против которой играли (столп P-A)').toBe(h.layout);
    expect(first.arsenal.unlocked, 'открытое — четыре прототипные башни §6.2 (D262)').toEqual(PROTO_TOWER_IDS);
    expect(first.arsenal.placed, 'поставленное — типы расстановки (D262)').toEqual(h.layout.towers.map((t) => t.type));
    expect(first.population.genomes, 'популяция — стартовая').toEqual(startPopulation().genomes);
    expect(first.population.genomes, 'и уехала она КОПИЕЙ: буферы объявлены переносом (D264)').not.toBe(
      h.machine.model.population.genomes,
    );
    expect(first.prevCentroids, 'центроидов до первого поколения ещё нет (D209)').toBeNull();
    expect(first.wave, 'номер ЗАВЕРШЁННОЙ волны, а не целевой (D202)').toBe(1);
    expect(first.budget, 'бюджет мутаций забега (§8.8, D213)').toEqual(runBudget());
    expect(first.difficulty, 'сложность передаётся явно (D213)').toBe(DIFFICULTY);
    expect(first.masterSeed, 'сид забега (§17.3)').toBe(SEED);
    expect(first.generation, 'номер поколения текущей популяции (§8.4)').toBe(1);
    expect(first.diversity, 'память о разнообразии — пустая до первого поколения (§8.10)').toEqual(emptyDiversity());
    expect(first.deadlineMs, 'дедлайн из ручек, не литералом (§8.12)').toBe(content.tuning.worker.deadlineMs);

    // Сиды оценки считает ядро и от ЦЕЛЕВОЙ волны `w + 1` (D202), а число прогонов держит
    // инвариант D208.
    const firstSeeds = evalSeeds(SEED, 2, 1, seedsPerGenome);
    expect(first.evalBudget.seeds, 'сиды оценки — от целевой волны (D202)').toEqual(firstSeeds);
    expect(first.evalBudget.runs, 'runs = геномы × сиды (D208)').toBe(
      h.machine.model.population.size * firstSeeds.length,
    );
    expect(first.evalBudget.only, 'в фазе 0 ступень всегда полная (§8.12)').toBe('all');

    // Второе поколение: вот где поля, пустые на первом, обязаны нести возвращённое конвейером.
    h.evo.settleEvolve(evolved);
    await settle();
    expect(h.machine.model.generation, 'номер поколения в модели вырос (§8.4)').toBe(evolved.population.generation);
    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.evo.requests.length, 'второй отчёт заказал второе поколение').toBe(2);
    const second = h.evo.requests[1];

    expect(second.prevCentroids, 'центроиды прошлого поколения — вход стабильности id ниш (D209)').toBe(
      evolved.centroids,
    );
    expect(second.diversity, 'память забега о разнообразии возвращается в конвейер (§8.10, D264)').toBe(
      evolved.diversity,
    );
    expect(second.wave, 'снова номер ЗАВЕРШЁННОЙ волны (D202)').toBe(2);
    expect(second.generation, 'и номер поколения, пришедшего из конвейера').toBe(evolved.population.generation);
    expect(second.population.genomes, 'популяция — пришедшая из конвейера').toEqual(evolved.population.genomes);

    const secondSeeds = evalSeeds(SEED, 3, evolved.population.generation, seedsPerGenome);
    expect(second.evalBudget.seeds, 'сиды второго поколения — от волны 3 (D202)').toEqual(secondSeeds);
    expect(second.evalBudget.runs, 'runs = геномы × сиды (D208)').toBe(evolved.population.size * secondSeeds.length);
  });

  it('отказ конвейера отпускает отчёт так же, как дедлайн', async () => {
    // §17.7: `error` — триггер fallback, и приходит он, в частности, когда Worker не собрался или
    // упал на первом же поколении (R14). Отпускает отчёт при этом не сам отказ, а ДЕДЛАЙН: C2
    // знает ровно два выхода из `report` — `evolved` и дедлайн от входа в отчёт, — и «Worker упал»
    // среди них нет. Свой таймер клиент отказом снимает вместе с поколением, поэтому дедлайн этого
    // отчёта держит забег: иначе он встал бы в отчёте навсегда, то есть дал бы вылет вместо
    // конечного состояния (D259).
    //
    // Проверяется на ПЕРВОМ отчёте нарочно: оценённого поколения там ещё нет вовсе, и запасной
    // состав собирается не `composeWave`, а правилом волны 1.
    //
    // Часы подменены: ждать 5000 мс §8.12 по-настоящему значило бы держать прогон пять секунд, а
    // сокращать дедлайн в ручках — мерить не то число, которым живёт игра.
    vi.useFakeTimers();
    const deadlineMs = content.tuning.worker.deadlineMs;
    // Сложность НЕ прототипная: бюджет полевой волны идёт с множителем сложности (D202), а на
    // «Вспышке» множитель нейтрален — отличить `biomassDiff` от базовой `biomass` там нечем.
    const h = harness(base, { difficulty: HARD });
    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.machine.model.state, 'первая волна кончилась отчётом').toBe('report');

    h.evo.failEvolve('init: Worker не собрался');
    await vi.advanceTimersByTimeAsync(deadlineMs - 1);
    expect(h.machine.model.state, 'отказ сам по себе отчёт не отпускает (C2)').toBe('report');
    expect(h.machine.model.evolving, 'и флага не снимает: его снимает только evolved (§4.4)').toBe(true);
    expect(h.machine.model.missedDeadlines, 'и промаха не засчитывает: дедлайн ещё не истёк (§8.12)').toBe(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.machine.model.state, 'отчёт отпускает дедлайн от входа в него (§8.12, C2)').toBe('build');
    expect(h.machine.model.wave, 'и забег идёт ко второй волне').toBe(2);
    expect(h.machine.model.missedDeadlines, 'вот теперь промах засчитан (§8.12)').toBe(1);

    const spec = h.machine.model.waveSpec;
    expect(spec.fallback, 'волна помечена fallback (D258)').toBe(true);
    expect(spec.wave, 'и собрана на ближайшую волну').toBe(2);

    // Оценённого поколения у первого отчёта нет, а сочинять оценку нельзя: `value` есть ключ
    // отбора `composeWave`, и нули в нём были бы тихой ложью об измерении (D208). Поэтому состав
    // берётся правилом волны 1 — дикий тип, который от популяции не зависит вовсе (§7.7).
    const expected = wildTypeWave(
      content,
      biome,
      biomassDiff(content.tuning, 2, HARD),
      stream(SEED, COMPOSE_STREAM, 2),
    );
    expect(spec.groups, 'состав — дикий тип, как у волны 1 (§7.7)').toEqual(expected.groups);
    expect(spec.biomassBudget, 'бюджет — полевой волны, с множителем сложности (D202)').toBe(expected.biomassBudget);
    expect(spec.biomassBudget, 'а не базовый B(w) без множителя').not.toBe(biomass(content.tuning, 2));

    // И забег после отказа продолжается: конвейер снова свободен и снова заказывается.
    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.evo.requests.length, 'после отказа поколение заказывается заново').toBe(2);
    expect(h.machine.model.state, 'а забег дошёл до отчёта второй волны, а не упал').toBe('report');
  });

  it('дедлайн счёт не отменяет и опоздавшее поколение усваивается', async () => {
    // Вторая половина §8.12: «эволюция досчитывает в фоне, результат применяется к следующему
    // поколению». Отсюда два следствия, которые проверяются здесь и больше нигде. Первое: отчёт,
    // заставший конвейер занятым, не вправе заказать второе поколение — `CoreClient.evolve`
    // бросает синхронно, и бросок изнутри `ready()` оборвал бы круг «build → wave → report →
    // build» вылетом (D259). Второе: опоздавший результат обязан УСВОИТЬСЯ — забег, выбросивший
    // его, эволюционировал бы от одной и той же популяции вечно.
    vi.useFakeTimers();
    const h = harness();
    const later = laterEvolved();
    const deadlineMs = content.tuning.worker.deadlineMs;

    await playAndEvolve(h);
    await playWave(h, SMALL_CORE_DAMAGE);
    h.evo.fireDeadline();
    await settle();
    expect(h.machine.model.missedDeadlines, 'первый промах').toBe(1);
    expect(h.evo.evolving, 'счёт продолжается — дедлайн его не отменяет (§8.12)').toBe(true);

    // Третья волна: её отчёт застаёт конвейер занятым. Своего поколения он не заказывает — второй
    // `evolve` при живом первом сбил бы поток `rng.evo`, и клиент бросает синхронно, — но и
    // отпускает его не занятость конвейера, а тот же дедлайн от входа в `report` (C2, §4.2).
    await playWave(h, SMALL_CORE_DAMAGE);
    expect(h.evo.requests.length, 'второго evolve при живом первом не шлётся').toBe(2);
    await vi.advanceTimersByTimeAsync(deadlineMs - 1);
    expect(h.machine.model.state, 'занятый конвейер отчёта не отпускает (C2)').toBe('report');
    expect(h.machine.model.missedDeadlines, 'и промаха ему не засчитывает').toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(h.machine.model.state, 'отпускает его дедлайн — и он же считает промах (§8.12)').toBe('build');
    expect(h.machine.model.wave, 'и круг замкнулся к четвёртой волне').toBe(4);
    expect(h.machine.model.missedDeadlines, 'второй промах ПОДРЯД (§8.12): на счёте стоит T-0.9.4').toBe(2);
    expect(h.machine.model.waveSpec.fallback, 'состав снова запасной (D258)').toBe(true);

    // Опоздавшее поколение приходит уже в `build`.
    const before = h.machine.model;
    h.evo.settleEvolve(later);
    await settle();

    expect(h.machine.model.population, 'опоздавшая популяция усвоена (§8.12)').toBe(later.population);
    expect(h.machine.model.centroids, 'и её центроиды (D209)').toBe(later.centroids);
    expect(h.machine.model.diversity, 'и её память о разнообразии (§8.10)').toBe(later.diversity);
    expect(h.machine.model.generation, 'и номер поколения').toBe(later.population.generation);
    expect(h.machine.model.evolving, 'флаг снимается приходом поколения (§4.4)').toBe(false);
    expect(h.machine.model.state, 'а состояние не двигается: отчёт давно отпущен').toBe('build');
    expect(h.machine.model.wave, 'и волна тоже').toBe(before.wave);
    expect(h.machine.model.waveSpec, 'состав опоздавшего собран на другую волну и не берётся').toBe(before.waveSpec);
    expect(h.machine.model.missedDeadlines, 'опоздавшее поколение счёт не трогает — оно пришло не в отчёт').toBe(2);

    // А поколение, пришедшее В СРОК, счёт ПОДРЯД идущих промахов обнуляет. Без обнуления два
    // промаха в разных местах забега (волна 3 и волна 11) прочитались бы как подряд идущие, и
    // забег ушёл бы в режим fallback T-0.9.4 там, где §8.12 его не включает.
    await playAndEvolve(h);
    expect(h.machine.model.missedDeadlines, 'поколение в срок обнуляет счёт подряд идущих промахов (§8.12)').toBe(0);

    // И круг доигрывается до конечного состояния, а не виснет (D259).
    while (h.machine.model.state === 'build') await playAndEvolve(h);
    expect(h.machine.model.state, 'забег доигран до конечного состояния (D259)').toBe('victory');
  });

  it('второй Готов не начинает вторую волну', async () => {
    // Контракт `RunMachine.ready`: «вызов не из `build` не делает ничего — кнопка вправе нажаться
    // дважды». Таблица переходов лишнее событие ловит, но охрана живёт в автомате: с ослабленной
    // охраной второе нажатие запускает волну ПОВЕРХ идущей, а таблица этого не видит.
    const h = harness();
    const playing = h.machine.ready();
    expect(h.machine.model.state, 'первая волна пошла').toBe('wave');

    await h.machine.ready();
    expect(h.sim.started.length, 'второй «Готов» во время волны волны не начинает').toBe(1);

    h.sim.settleWave(fakeWaveResult(SMALL_CORE_DAMAGE, h.layout));
    await playing;
    expect(h.machine.model.state).toBe('report');

    await h.machine.ready();
    expect(h.sim.started.length, '«Готов» из отчёта волны не начинает').toBe(1);
    expect(h.evo.requests.length, 'и второго поколения не заказывает').toBe(1);
  });

  it('популяция прошлого поколения переживает отправку конвейеру', async () => {
    // Ловушка D266 в её популяционном виде. Четыре буфера `Population` объявлены переносом
    // (колонка `transfer` §17.7, D264), то есть `postMessage` отсоединяет их У ОТПРАВИТЕЛЯ — и
    // происходит это ровно в окне между `evolve` и `evolved`, то есть ровно тогда, когда D258
    // велит собрать состав запасной волны на популяции ПРОШЛОГО поколения. Отсоединённый буфер не
    // бросает: `size` остаётся числом, `composeWave` не падает и молча собирает не ту волну.
    //
    // Подставной клиент этого не видит вовсе — он ничего не постит, — поэтому здесь стоит
    // НАСТОЯЩАЯ пара главного потока: `MessageChannel`, структурное клонирование и настоящий
    // список переноса. Глобала `Worker` под jsdom нет, а порт есть, и перенос через него
    // настоящий. Часы при этом остаются у теста: дедлайн 5000 мс §8.12 ждать по-настоящему
    // незачем, и подменён ровно один метод клиента — регистрация его обработчика.
    const tunedContent = tuned((tuning) => {
      // Один сид оценки на геном вместо четырёх: поколение здесь считается по-настоящему, и 64
      // прогона вместо 256 стоят вчетверо дешевле. Проверяемое свойство от ступени не зависит.
      tuning.evolution.seedsPerGenome = 1;
    });
    const data = tunedContent.index.biomes[biome.id];
    const sim = createFakeClient();
    const evo = withDeadlineLever(createFallbackClients().evo);
    const { machine, layout } = machineWith(tunedContent, evo, sim);

    // Волна 1 и НАСТОЯЩЕЕ поколение за каналом: только после него у забега есть оценённая
    // популяция, на которой D258 велит собрать запасной состав.
    await playWaveOn(machine, sim, layout, SMALL_CORE_DAMAGE);
    await until(() => machine.model.generation > 1);

    // Снимок ДО отправки второго `evolve`: эталон обязан быть независим от того, что станет с
    // популяцией забега после переноса, иначе он повторит ту же ошибку, что и проверяемый код.
    const before = clonePopulation(machine.model.population);
    const values = [...machine.model.fitnessValues];
    const cards = machine.model.cards;

    await playWaveOn(machine, sim, layout, SMALL_CORE_DAMAGE);
    expect(machine.model.state, 'вторая волна кончилась отчётом').toBe('report');
    expect(machine.model.population.genomes.length, 'геномы забега не отсоединены отправкой').toBe(
      before.genomes.length,
    );
    expect(machine.model.population.niches.length, 'и ниши').toBe(before.niches.length);
    expect(machine.model.population.parentIndex.length, 'и журнал родителей').toBe(before.parentIndex.length);
    expect(machine.model.population.mutatedGenes.length, 'и журнал мутировавших генов').toBe(
      before.mutatedGenes.length,
    );

    evo.fireDeadline();
    await settle();

    const spec = machine.model.waveSpec;
    expect(spec.fallback, 'запасная волна помечена (D258)').toBe(true);
    expect(spec.wave, 'и собрана на ближайшую').toBe(3);
    const expected = composeWave(
      tunedContent.index,
      before,
      fitnessFrom(values, layout, data),
      cards,
      spec.wave,
      data,
      biomass(tunedContent.index.tuning, spec.wave),
      runBudget(tunedContent.index),
      stream(SEED, COMPOSE_STREAM, spec.wave),
    );
    expect(spec.groups, 'состав — из популяции прошлого поколения, а не из отсоединённых буферов').toEqual(
      expected.groups,
    );

    // Прибрать за собой: поколение второго отчёта всё ещё считается срезами главного потока.
    evo.abort();
    await settle();
  });
});

/** Выпущенная биомасса подставной волны правила D132: утечка в промилле равна утёкшей биомассе. */
const WHOLE_BIOMASS = 1000;

/** Утечка открытия забега: у бота v2 она около 500–600 ‰, у прежнего бота — 900. Волна 1 не считается (D335). */
const OPENING_LEAK = 900;

/** Утечка «плохой» волны правила D132: выше порога `run.stepDownLeakPermille` (600 ‰). */
const BAD_LEAK = 650;

/** Утечка хорошей волны. */
const GOOD_LEAK = 100;

/** Бюджет мутаций сложности запуска — ровно то, чем забег начинается (§8.8, D213). */
function budgetFor(difficulty: DifficultyId): MutationBudget {
  return budgetFromTuning(content.tuning, difficulty, protoLockedGenes(content));
}

/**
 * Бюджет после ступени D132, собранный руками из нижней строки таблицы §12.3: гены и амплитуда
 * нижней сложности, а ниши и запертые гены — сложности запуска (D335).
 */
function loweredBudget(from: DifficultyId, to: DifficultyId): MutationBudget {
  const row = content.tuning.difficulty[to];
  return { ...budgetFor(from), genes: row.mutationGenes, amplitudePermille: row.mutationAmplitudePermille };
}

/** Сыграть волну с заданной утечкой в промилле и получить поколение в срок — один оборот цикла. */
async function playLeaky(h: Harness, leakPermille: number, spawnedBiomass = WHOLE_BIOMASS): Promise<void> {
  const ready = h.machine.ready();
  const leaked = Math.trunc((leakPermille * spawnedBiomass) / 1000);
  h.sim.settleWave(fakeWaveResult(SMALL_CORE_DAMAGE, h.layout, 0, leaked, spawnedBiomass));
  await ready;
  h.evo.settleEvolve(sampleEvolved(h.machine.model.wave + 1));
  await settle();
}

describe('T-0.8.1 · правило D132 в автомате забега (D335)', () => {
  it('две плохие волны подряд, считая со 2-й, понижают бюджет поколения, которое заказывает отчёт 3-й волны', async () => {
    const h = harness(base, { difficulty: HARD });
    await playLeaky(h, OPENING_LEAK);
    await playLeaky(h, BAD_LEAK);
    expect(h.machine.model.stepDown, 'после 2-й волны серия из одной').toEqual({ badWaves: 1, steppedAfterWave: 0 });
    await playLeaky(h, BAD_LEAK);

    expect(h.evo.requests.length).toBe(3);
    expect(h.evo.requests[0].budget, 'после 1-й волны — бюджет «Пандемии»').toEqual(budgetFor(HARD));
    expect(h.evo.requests[1].budget, 'после 2-й — тоже: серия ещё одна').toEqual(budgetFor(HARD));
    expect(h.evo.requests[2].budget, 'после 3-й — гены и амплитуда «Вспышки»').toEqual(loweredBudget(HARD, 'outbreak'));
    expect(h.evo.requests[2].budget.nicheCount, 'ниши остаются «Пандемии» (D335)').toBe(
      content.tuning.difficulty.pandemic.niches,
    );
    expect(h.machine.model.stepDown).toEqual({ badWaves: 2, steppedAfterWave: 3 });
    expect(h.store.get().run?.stepDown, 'и снимок в сторе, откуда читают HUD и оснастка').toEqual({
      badWaves: 2,
      steppedAfterWave: 3,
    });
  });

  it('волна 1 в счёте не участвует: плохие 1-я и 2-я волны ступени не дают (D335)', async () => {
    const h = harness(base, { difficulty: HARD });
    await playLeaky(h, OPENING_LEAK);
    await playLeaky(h, BAD_LEAK);

    expect(h.machine.model.stepDown).toEqual({ badWaves: 1, steppedAfterWave: 0 });
    expect(h.evo.requests[1].budget, 'при счёте с 1-й волны ступень наступила бы здесь').toEqual(budgetFor(HARD));
  });

  it('ступень однократна: дальше бюджет остаётся бюджетом нижней сложности, а не «Носителя» (D335)', async () => {
    const h = harness(base, { difficulty: HARD });
    for (const leak of [GOOD_LEAK, BAD_LEAK, BAD_LEAK, BAD_LEAK, BAD_LEAK]) await playLeaky(h, leak);

    expect(h.evo.requests.length).toBe(5);
    expect(h.evo.requests[1].budget, 'до ступени').toEqual(budgetFor(HARD));
    for (const k of [2, 3, 4]) {
      expect(h.evo.requests[k].budget, `поколение после волны ${k + 1}`).toEqual(loweredBudget(HARD, 'outbreak'));
    }
    expect(h.machine.model.stepDown, 'после ступени серия не ведётся').toEqual({ badWaves: 2, steppedAfterWave: 3 });
  });

  it('хорошая волна обрывает серию: плохая, хорошая, плохая — ступени нет', async () => {
    const h = harness(base, { difficulty: HARD });
    for (const leak of [GOOD_LEAK, BAD_LEAK, GOOD_LEAK, BAD_LEAK]) await playLeaky(h, leak);

    expect(h.machine.model.stepDown).toEqual({ badWaves: 1, steppedAfterWave: 0 });
    for (const request of h.evo.requests) expect(request.budget).toEqual(budgetFor(HARD));
  });

  it('на «Носителе» правило ничего не меняет, а серия считается (D330)', async () => {
    const h = harness(base, { difficulty: 'carrier' });
    for (const leak of [GOOD_LEAK, BAD_LEAK, BAD_LEAK, BAD_LEAK]) await playLeaky(h, leak);

    for (const request of h.evo.requests) expect(request.budget).toEqual(budgetFor('carrier'));
    expect(h.machine.model.stepDown).toEqual({ badWaves: 3, steppedAfterWave: 0 });
  });

  it('«Вспышка» понижается до гена и амплитуды «Носителя», ниши остаются своими', async () => {
    const h = harness(base, { difficulty: DIFFICULTY });
    for (const leak of [OPENING_LEAK, BAD_LEAK, BAD_LEAK]) await playLeaky(h, leak);

    expect(h.evo.requests[2].budget).toEqual(loweredBudget(DIFFICULTY, 'carrier'));
    expect(h.evo.requests[2].budget.nicheCount).toBe(content.tuning.difficulty.outbreak.niches);
  });

  it('утечку автомат берёт у ядра: утёкшая биомасса к выпущенной, а не сама утёкшая биомасса', async () => {
    // 650 из 2000 — 325 ‰, хорошая волна; 1300 из 2000 — 650 ‰, плохая. Автомат, сравнивающий с
    // порогом утёкшую биомассу как есть (650 и 1300), нашёл бы две плохие волны подряд.
    const h = harness(base, { difficulty: HARD });
    await playLeaky(h, GOOD_LEAK);
    await playLeaky(h, 325, 2000);
    await playLeaky(h, 650, 2000);

    expect(h.machine.model.stepDown).toEqual({ badWaves: 1, steppedAfterWave: 0 });
    for (const request of h.evo.requests) expect(request.budget).toEqual(budgetFor(HARD));
  });

  it('порог строгий: утечка ровно 600 ‰ волну не портит', async () => {
    const h = harness(base, { difficulty: HARD });
    for (const leak of [GOOD_LEAK, 600, 600, 600]) await playLeaky(h, leak);

    expect(h.machine.model.stepDown).toEqual({ badWaves: 0, steppedAfterWave: 0 });
  });

  it('переход чистый: утечка приходит в событии, а состояние правила считает таблица переходов', () => {
    const h = harness(base, { difficulty: HARD });
    const tuning = h.index.tuning;
    const arsenal = { unlocked: PROTO_TOWER_IDS, placed: [] };
    // Забег, уже стоящий в фазе строительства 3-й волны с одной плохой волной за спиной.
    const third: RunModel = { ...h.machine.model, wave: 3, stepDown: { badWaves: 1, steppedAfterWave: 0 } };
    const inWave = transition(third, { type: 'ready', arsenal }, tuning);
    const done = transition(
      inWave,
      { type: 'waveEnded', coreDamage: SMALL_CORE_DAMAGE, leakPermille: BAD_LEAK },
      tuning,
    );

    expect(done.state).toBe('report');
    expect(done.stepDown).toEqual({ badWaves: 2, steppedAfterWave: 3 });
    expect(third.stepDown, 'прежняя модель не правится на месте').toEqual({ badWaves: 1, steppedAfterWave: 0 });

    // Гибель ядра забег обрывает, и правилу считать нечего: состояние остаётся прежним.
    const lethal = transition(inWave, { type: 'coreDown', coreDamage: tuning.run.coreHp }, tuning);
    expect(lethal.state).toBe('defeat');
    expect(lethal.stepDown).toEqual({ badWaves: 1, steppedAfterWave: 0 });
  });

  it('забег открывается без серии и без ступени', () => {
    const h = harness(base, { difficulty: HARD });
    expect(h.machine.model.stepDown).toEqual({ badWaves: 0, steppedAfterWave: 0 });
    expect(h.store.get().run?.stepDown).toEqual({ badWaves: 0, steppedAfterWave: 0 });
  });
});

/** Событие «поколение пришло» из образца — одно на все проверки таблицы переходов. */
function evolvedEvent(wave?: number): RunEvent {
  const evolved = sampleEvolved(wave);
  return {
    type: 'evolved',
    population: evolved.population,
    fitnessValues: [...evolved.fitnessValues],
    cards: evolved.cards,
    centroids: evolved.centroids,
    diversity: evolved.diversity,
    waveSpec: evolved.waveSpec,
  };
}
