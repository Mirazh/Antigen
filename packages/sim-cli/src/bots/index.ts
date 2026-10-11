/**
 * Headless-раннер забега бота (T-0.8.4): забег без представления — «строительство ботом → волна →
 * доход → поколение», повторённый заданное число волн от одного сида (§4.2, §8.2).
 *
 * **Та же игра, что у людей.** Вход конвейера берётся из общего модуля ядра `run/inputs.ts`, которым
 * собирает забег и автомат `RunMachine` (`apps/game/src/state/run.ts`): бюджет мутаций, стартовая
 * популяция, состав первой волны, сид боевой волны, сиды оценки, арсенал и запасной состав (D258,
 * D268). Своего у раннера — только то, чего у автомата нет по смыслу: бот вместо игрока и
 * доигрывание погибшего забега (D196).
 *
 * Шаги волны идут в порядке автомата:
 * 1. фаза строительства — `Builder.build` один раз; действия проходят через `applyBuildAction`
 *    (D119), а цену башни сверяет с остатком АТФ раннер — так же, как панель магазина (D253: бюджет
 *    ядро не проверяет);
 * 2. волна — `simulateWave` против расстановки, сид `battleSeed`; HP ядра — полное при
 *    `run.coreHpRestore`, иначе перенесённый остаток (D260);
 * 3. доход при входе в отчёт (C8, D12, D278) — `waveIncomeParts`;
 * 4. поколение — `stepGeneration` на КОПИИ популяции, как в запросе автомата: шаг размечает ниши
 *    входной популяции на месте, и запасной состав автомата видит популяцию без этой разметки;
 * 5. отказ конвейера (`error` §17.7) — запасной состав ближайшей волны (D258, D268), а карты
 *    прошлого поколения повторяются, как при входе автомата в `build`.
 *
 * **Чем раннер отличается от автомата — и почему.**
 * - Гибель ядра забег не обрывает (D196): волна, снявшая последние HP, доигрывается (D97), доход за
 *   неё начисляется, и забег идёт дальше так, как если бы ядро выдержало. Факт гибели несёт
 *   `defeatWave` — первая волна, на которой ядро уничтожено.
 * - Дедлайна нет: поколение никто не торопит, и ветвь «промах дедлайна» автомата здесь недостижима.
 *   Запасной состав остаётся только у отказа конвейера.
 * - Правило D132 в редакции D335 идёт ТОЙ ЖЕ функцией ядра, что и в автомате (`stepDownAfterWave`,
 *   `runBudgetAt`): серия плохих волн считается по утечке, записанной в строку волны, ступень наступает
 *   не раньше 3-й волны, а поколения после неё строятся бюджетом нижней сложности. Волны доигранного
 *   после гибели ядра забега (D196) в правило входят так же, как если бы ядро выдержало.
 *
 * **Без `node:*`**: тот же модуль гоняет забеги в Worker страницы сложности
 * (`docs/research/difficulty-review.md`, 7.2), а файлы читает и пишет только команда `bots`.
 */

import type {
  BiomeData,
  BuildAction,
  ContentIndex,
  DifficultyId,
  DiversityState,
  Fitness,
  Layout,
  MutationBudget,
  MutationCard,
  Population,
  StepDownState,
  WaveIncomeParts,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import {
  GENE_COUNT,
  applyBuildAction,
  battleSeed,
  emptyDiversity,
  entropyPermille,
  evalBudgetOf,
  evolutionStream,
  fallbackWaveSpec,
  firstWaveSpec,
  initialStepDown,
  runArsenal,
  runBudget,
  runBudgetAt,
  simulateWave,
  startPopulation,
  stepDownAfterWave,
  stepGeneration,
  streamSeed,
  waveIncomeParts,
} from '@antigen/core';

import type { AnomalyKind } from '../metrics/metrics';
import { anomalies, leakPermille, ttkTicks } from '../metrics/metrics';

/**
 * Что бот знает в фазе строительства — ровно то, что видит игрок (§18.1, P-C): поле, свой АТФ, карты
 * ближайшей волны, состав прошлой и её ход. Геномов популяции здесь нет и быть не должно.
 *
 * Состояния забега бот не держит: один экземпляр обслуживает все забеги `runBots`, поэтому всё, что
 * ему нужно знать о забеге, приходит сюда. Боту, которому понадобится память (например, продажа
 * башни по доле убийств за две волны, T-2.22), её даст новое поле контекста, а не поле бота.
 */
export interface BuildContext {
  /** Контент забега. */
  readonly content: ContentIndex;
  /** Биом забега. */
  readonly biome: BiomeData;
  /**
   * Расстановка на начало фазы — копия: правка её боту ничего не даёт, строит только раннер, через
   * `applyBuildAction`. Проба клетки делается на своей копии (так и поступает бот `dense`).
   */
  readonly layout: Layout;
  /** АТФ на начало фазы. */
  readonly atp: number;
  /** Номер волны, которая начнётся после фазы (C2: с единицы). */
  readonly wave: number;
  /** Карты ближайшей волны (§8.14, D26); перед первой волной их нет — карты рождает поколение. */
  readonly cards: readonly MutationCard[];
  /** Состав прошлой волны — то, что игрок видел на поле фенотипами (P-B); `null` до первой волны. */
  readonly lastWave: WaveSpec | null;
  /**
   * Итог прошлой волны: журнал событий, по которому видно, где ходили существа, — то, что игрок видел
   * на экране (P-B, D333); `null` до первой волны.
   */
  readonly lastResult: WaveResult | null;
}

/**
 * Бот-строитель (T-0.8.4): вызывается один раз на фазу строительства и отдаёт действия в порядке
 * исполнения. Действие `ready` заканчивает фазу — следующие за ним не исполняются.
 */
export interface Builder {
  build(ctx: BuildContext): BuildAction[];
}

/** Параметры одного забега. */
export interface BotRunOptions {
  /** Сид забега — целое Int32 (§17.3). */
  seed: number;
  /** Сложность; умолчания у неё нет (D213). */
  difficulty: DifficultyId;
  /** `id` биома (D37). */
  biome: string;
  /** Сколько волн сыграть: от одной до `run.waves`. */
  waves: number;
  builder: Builder;
  /**
   * Поколение получено от конвейера: бюджет, которым оно построено, и сама популяция. Наблюдатель
   * для проверок и страниц: по нему видно, что ступень D132 применена к эволюции, а не только
   * записана в строку волны. Отказ конвейера его не зовёт — поколения нет.
   */
  onGeneration?: (generation: BotGeneration) => void;
}

/** Поколение забега бота, как его видит наблюдатель `BotRunOptions.onGeneration`. */
export interface BotGeneration {
  /** ЗАВЕРШЁННАЯ волна, после которой оно заказано; целевая — `wave + 1` (D202). */
  wave: number;
  /** Бюджет мутаций поколения: с учётом ступени D132 (D335). */
  budget: MutationBudget;
  /** Популяция, которую вернул шаг поколения. */
  population: Population;
}

/** Карта мутации в отчёте: ген, сдвиг, шаблон и ниша — без текста и атрибуции. */
export interface CardBrief {
  /** `id` гена (D37). */
  gene: string;
  /** Сдвиг гена в его единицах `Genome`. */
  delta: number;
  template: string;
  niche: number;
}

/** Волна забега бота: фаза строительства, бой, отчёт. */
export interface BotWave {
  wave: number;

  /** АТФ на начало фазы строительства. */
  atpStart: number;
  /** Потрачено в фазе. */
  spent: number;
  /** Купленные в фазе башни, по порядку покупки. */
  built: string[];
  /** Отказанные действия: не хватило АТФ, путь перекрыт, ветвь фазы 1. */
  refused: number;
  /** Расстановка после фазы — число башен по типам. */
  towers: Record<string, number>;
  /** Карты, которые бот видел перед волной. */
  cards: CardBrief[];

  /** Состав волны — запасной (D258, D268), а не собранный поколением. */
  fallback: boolean;
  /** Существ в составе. */
  creatures: number;
  /** Средний геном состава: вес — число существ, усечение к целому (форма D329). */
  meanGenome: number[];
  /** `hashWaveEnd` — 16 hex (§17.4, D107). */
  hashWaveEnd: string;
  ticks: number;
  spawnedBiomass: number;
  killedBiomass: number;
  leakedBiomass: number;
  /** `leak_permille[w]` (§18.2). */
  leakPermille: number;
  /**
   * Состояние правила D132 на конец волны (D335): серия плохих волн и волна ступени (0 — не
   * понижена). Бюджет поколения после этой волны выводится из него и сложности забега.
   */
  stepDown: StepDownState;
  killed: number;
  leaked: number;
  /** Живых на потолке волны (§8.17). */
  survived: number;
  coreDamage: number;
  /** Остаток HP ядра после волны; ноль — пол (D97). */
  coreHp: number;
  /** Волна сняла последние HP ядра. */
  defeated: boolean;
  /** `ttk_ticks[w]`; `−1` — убитых не было. */
  ttkTicks: number;
  /** Число аномалий волны — длина `anomalyKinds`. */
  anomalies: number;
  anomalyKinds: AnomalyKind[];

  /** Доход за волну по слагаемым (§11.2). */
  income: WaveIncomeParts;
  /** АТФ после дохода — с ним бот входит в следующую фазу. */
  atp: number;
  /** `H[w]`: энтропия ниш поколения после волны; `null` — поколения не было (последняя волна, отказ). */
  entropyPermille: number | null;
  /**
   * Мягкие меры разнообразия §8.10 в поколении, заказанном после этой волны (D336): `true` — потомки
   * малой ниши получили лишний ген и последние места элиты заняли иммигранты. `null` — поколения не
   * было, как у `entropyPermille`.
   */
  softPressure: boolean | null;
  /** Текст отказа конвейера после волны или `null`. */
  pipelineError: string | null;
}

/** Забег бота целиком. */
export interface BotRunResult {
  seed: number;
  difficulty: DifficultyId;
  biome: string;
  waves: BotWave[];
  /** Первая волна, на которой ядро уничтожено; `−1` — выстояло (D196). */
  defeatWave: number;
  /** Волна, после которой наступила ступень D132 (D335); `0` — не наступала. */
  stepDownWave: number;
  /** Отказов конвейера за забег (§17.7). */
  pipelineErrors: number;
  /** Поколение популяции на конец забега. */
  generationReached: number;
  /** Расстановка на конец забега. */
  layout: Layout;
}

/** Имя потока сидов прогонов выборки: `seed_i = hash(masterSeed, "bots", i)` (§17.3). */
export const BOTS_STREAM = 'bots';

/**
 * Сиды прогонов выборки от одного мастер-сида — тем же хэшем потоков, что и всё остальное (§17.3).
 *
 * Сид приводится к Int32 (`| 0`), как сид забега игры (`resolveSeed`): хэш потока возвращает u32, а
 * забег бота с тем же числом в hex открывается в игре параметром `?seed=`.
 *
 * @param masterSeed мастер-сид выборки
 * @param runs число прогонов
 */
export function runSeeds(masterSeed: number, runs: number): number[] {
  const seeds: number[] = [];
  for (let i = 0; i < runs; i++) seeds.push(streamSeed(masterSeed, BOTS_STREAM, i) | 0);
  return seeds;
}

/** Параметры выборки: мастер-сид в поле `seed`. */
export interface BotBatchOptions extends BotRunOptions {
  runs: number;
  /** Забег `index` доигран — для прогресса команды и страницы. */
  onRun?: (index: number, run: BotRunResult) => void;
}

/**
 * Выборка забегов одного бота (T-0.8.4): сиды прогонов — от мастер-сида (`runSeeds`), забеги — по
 * очереди в одном потоке. Шардирование по `worker_threads` — T-0.9 и T-2.23.
 *
 * Погибшие забеги в выборке остаются (D196): их выбраковка мерила бы игру легче, чем она есть.
 *
 * @param content контент
 * @param opts параметры выборки
 */
export function runBots(content: ContentIndex, opts: BotBatchOptions): BotRunResult[] {
  if (!Number.isInteger(opts.runs) || opts.runs < 1) {
    throw new RangeError(`runBots: прогонов ${opts.runs} — целое ≥ 1`);
  }
  const results: BotRunResult[] = [];
  runSeeds(opts.seed, opts.runs).forEach((seed, index) => {
    const run = runBotRun(content, { ...opts, seed });
    results.push(run);
    opts.onRun?.(index, run);
  });
  return results;
}

/**
 * Один забег бота от сида до последней волны (T-0.8.4).
 *
 * @param content контент
 * @param opts сид, сложность, биом, число волн и бот
 */
export function runBotRun(content: ContentIndex, opts: BotRunOptions): BotRunResult {
  const { seed, difficulty, waves, builder } = opts;
  const tuning = content.tuning;
  if (!Object.prototype.hasOwnProperty.call(content.biomes, opts.biome)) {
    throw new Error(`runBotRun: биом «${opts.biome}» не найден в контенте`);
  }
  if (!Number.isInteger(seed) || (seed | 0) !== seed) {
    throw new RangeError(`runBotRun: сид ${seed} — целое Int32 (§17.3)`);
  }
  if (!Number.isInteger(waves) || waves < 1 || waves > tuning.run.waves) {
    throw new RangeError(`runBotRun: волн ${waves} — от 1 до run.waves = ${tuning.run.waves}`);
  }
  const biome = content.biomes[opts.biome];

  // Бюджет сложности запуска: ступени D132 у забега без сыгранной волны нет. Дальше им живут
  // поколения через `runBudgetAt` — с учётом правила.
  let stepDown: StepDownState = initialStepDown();
  let population: Population = startPopulation(content, runBudget(content, biome, difficulty), seed);
  let generation = population.generation;
  let fitness: Fitness[] | null = null;
  let cards: MutationCard[] = [];
  let centroids: Int32Array | null = null;
  let diversity: DiversityState = emptyDiversity();
  let spec: WaveSpec = firstWaveSpec(content, biome, difficulty, seed);
  let lastWave: WaveSpec | null = null;
  let lastResult: WaveResult | null = null;

  // Забег начинается с пустого поля и стартового капитала (§11.1): расставляет бот.
  const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
  let atp = tuning.economy.startAtp;
  let coreHp = tuning.run.coreHp;
  let defeatWave = -1;
  let pipelineErrors = 0;
  const rows: BotWave[] = [];

  for (let wave = 1; wave <= waves; wave++) {
    const atpStart = atp;
    const shown = cards;
    const actions = builder.build({
      content,
      biome,
      layout: copyLayout(layout),
      atp,
      wave,
      cards: shown,
      lastWave,
      lastResult,
    });
    const phase = applyActions(content, layout, actions, atp);
    atp -= phase.spent;

    // HP ядра на входе в волну (D260): полное при восстановлении, иначе остаток прошлой волны.
    const hpBefore = tuning.run.coreHpRestore ? tuning.run.coreHp : coreHp;
    const result = simulateWave(
      content,
      layout,
      spec,
      battleSeed(seed, wave),
      [],
      tuning.run.coreHpRestore ? undefined : hpBefore,
    );
    // Та же развилка, что у автомата: волна летальна, если урон снял всё, что было (D97).
    const defeated = hpBefore - result.coreDamage <= 0;
    coreHp = Math.max(0, hpBefore - result.coreDamage);
    if (defeated && defeatWave < 0) defeatWave = wave;

    // Доход — и за летальную волну тоже: забег идёт дальше так, как если бы ядро выдержало (D196).
    const income = waveIncomeParts(tuning, wave, result.killedBiomass, result.leakedBiomass, difficulty);
    atp += income.total;

    // Правило D132 (D335): утечку считает ядро, и она же пишется в строку волны. Ступень решается ДО
    // заказа поколения — оно должно жить уже новым бюджетом.
    const leak = leakPermille(result);
    stepDown = stepDownAfterWave(tuning, difficulty, wave, leak, stepDown);
    const budget = runBudgetAt(content, biome, difficulty, stepDown);

    const found = anomalies(result, layout, biome);
    const row: BotWave = {
      wave,
      atpStart,
      spent: phase.spent,
      built: phase.built,
      refused: phase.refused,
      towers: towerCounts(layout),
      cards: shown.map((card) => cardBrief(content, card)),
      fallback: spec.fallback,
      creatures: creatureCount(spec),
      meanGenome: Array.from(meanWaveGenome(spec)),
      hashWaveEnd: result.hash,
      ticks: result.ticks,
      spawnedBiomass: result.spawnedBiomass,
      killedBiomass: result.killedBiomass,
      leakedBiomass: result.leakedBiomass,
      leakPermille: leak,
      stepDown,
      killed: result.killed,
      leaked: result.leaked,
      survived: result.survived,
      coreDamage: result.coreDamage,
      coreHp,
      defeated,
      ttkTicks: ttkTicks(result.events),
      anomalies: found.length,
      anomalyKinds: found,
      income,
      atp,
      entropyPermille: null,
      softPressure: null,
      pipelineError: null,
    };
    rows.push(row);
    lastWave = spec;
    lastResult = result;

    // После последней волны поколения нет: у автомата это `victory`.
    if (wave === waves) break;

    // Копия, как в запросе автомата (`clonePopulation`): шаг размечает ниши ВХОДНОЙ популяции на
    // месте, и по этой разметке считается энтропия поколения — а популяция забега остаётся той, какой
    // её видит запасной состав.
    const input = copyPopulation(population);
    try {
      const step = stepGeneration(
        content,
        layout,
        runArsenal(layout),
        input,
        centroids,
        wave,
        budget,
        difficulty,
        evalBudgetOf(tuning, seed, wave, generation, input.size),
        evolutionStream(seed, generation),
        seed,
        generation,
        diversity,
      );
      row.entropyPermille = entropyPermille(input.niches, budget.nicheCount);
      population = step.population;
      generation = population.generation;
      fitness = step.fitness;
      cards = step.cards;
      centroids = step.centroids;
      diversity = step.diversity;
      row.softPressure = diversity.softPressure;
      spec = step.waveSpec;
      opts.onGeneration?.({ wave, budget, population });
    } catch (failure) {
      // Отказ конвейера (§17.7): поколения нет, ближайшая волна — запасной состав на популяции
      // прошлого поколения, карты повторяются (D258, D268). Раннер не падает — падение потеряло бы
      // ровно тот забег, ради которого стоило смотреть.
      pipelineErrors++;
      row.pipelineError = failure instanceof Error ? failure.message : String(failure);
      spec = fallbackWaveSpec(content, biome, difficulty, seed, wave + 1, population, fitness, cards, budget);
    }
  }

  return {
    seed,
    difficulty,
    biome: biome.id,
    waves: rows,
    defeatWave,
    stepDownWave: stepDown.steppedAfterWave,
    pipelineErrors,
    generationReached: generation,
    layout: copyLayout(layout),
  };
}

/** Итог фазы строительства. */
interface PhaseResult {
  spent: number;
  built: string[];
  refused: number;
}

/**
 * Исполнить действия бота по порядку: постройка — против остатка АТФ и `applyBuildAction`, `ready` —
 * конец фазы, ветви фазы 1 — отказ ядра (T-1.11, T-1.14).
 */
function applyActions(
  content: ContentIndex,
  layout: Layout,
  actions: readonly BuildAction[],
  atp: number,
): PhaseResult {
  const phase: PhaseResult = { spent: 0, built: [], refused: 0 };
  for (const action of actions) {
    if (action.type === 'ready') break;
    if (action.type === 'build') {
      if (!Object.prototype.hasOwnProperty.call(content.towers, action.tower)) {
        // Такой кнопки нет ни в одном магазине: это ошибка бота, а не спорная постройка.
        throw new Error(`бот: башня «${action.tower}» не найдена в контенте`);
      }
      const cost = content.towers[action.tower].cost;
      if (cost > atp - phase.spent || !applyBuildAction(content, layout, action).ok) {
        phase.refused++;
        continue;
      }
      phase.spent += cost;
      phase.built.push(action.tower);
      continue;
    }
    if (!applyBuildAction(content, layout, action).ok) phase.refused++;
  }
  return phase;
}

/**
 * Средний геном состава волны (D329): по каждому гену — среднее по существам с весом по числу в
 * группе, с усечением к целому.
 *
 * @param spec состав волны
 */
export function meanWaveGenome(spec: WaveSpec): Int32Array {
  const creatures = creatureCount(spec);
  if (creatures <= 0) throw new RangeError(`meanWaveGenome: в составе волны ${spec.wave} нет существ`);
  const mean = new Int32Array(GENE_COUNT);
  for (let gene = 0; gene < GENE_COUNT; gene++) {
    let sum = 0;
    for (const group of spec.groups) sum += group.genome[gene] * group.count;
    mean[gene] = Math.trunc(sum / creatures);
  }
  return mean;
}

function creatureCount(spec: WaveSpec): number {
  let creatures = 0;
  for (const group of spec.groups) creatures += group.count;
  return creatures;
}

/** Копия расстановки: башни, барьеры и зоны — свои массивы, записи общие (их никто не правит). */
function copyLayout(layout: Layout): Layout {
  return { ...layout, towers: [...layout.towers], barriers: [...layout.barriers], zones: [...layout.zones] };
}

/** Копия популяции со своими буферами — та же, что у автомата (`clonePopulation`, D264). */
function copyPopulation(population: Population): Population {
  return {
    ...population,
    genomes: population.genomes.slice(),
    niches: population.niches.slice(),
    parentIndex: population.parentIndex.slice(),
    mutatedGenes: population.mutatedGenes.slice(),
  };
}

function towerCounts(layout: Layout): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const tower of layout.towers) counts[tower.type] = (counts[tower.type] ?? 0) + 1;
  return counts;
}

function cardBrief(content: ContentIndex, card: MutationCard): CardBrief {
  return { gene: content.genes[card.gene].id, delta: card.delta, template: card.template, niche: card.niche };
}
