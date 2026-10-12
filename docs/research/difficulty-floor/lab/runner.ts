/**
 * Лабораторный форк раннера `runBotRun` (T-0.8.4): тот же порядок шагов, плюс режимы КОНТРОЛЯ и
 * крючки для измерений. С `mode: 'normal'` и без крючков повторяет канонический раннер побитово
 * (проверяет `check-parity.ts`). Игровых правил не меняет; в репозиторий не входит.
 *
 * Режимы эволюции (`mode`):
 * - `normal`  — штатный конвейер;
 * - `wild`    — эволюции нет вовсе: каждая волна — дикий тип на бюджет волны (карт у бота нет);
 * - `freeze`  — штатный конвейер до волны `freezeAfter` включительно, дальше популяция, оценки и
 *               карты заморожены, а волны собираются `composeWave` из неё же;
 * - `neutral` — штатный конвейер, но приспособленность заменена случайной, независимой от
 *               расстановки (мутации идут, отбор слеп): настоящий дрейф, а не «равные оценки», при
 *               которых тай-брейк по слоту навсегда оставил бы прежнюю элиту.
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
  WaveIncomeParts,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import {
  EVENT_STRIDE,
  EventType,
  GENE_COUNT,
  applyBuildAction,
  assignNiches,
  battleSeed,
  biomassDiff,
  budgetFromTuning,
  composeWave,
  derivePhenotype,
  emptyDiversity,
  entropyPermille,
  evalBudgetOf,
  evaluate,
  evolutionStream,
  evolve,
  explain,
  fallbackWaveSpec,
  firstWaveSpec,
  generationLimits,
  lockedGenes,
  runArsenal,
  runBudget,
  select,
  simulateWave,
  startPopulation,
  stream,
  waveIncomeParts,
  wildTypeWave,
} from '@antigen/core';

import type { BuildContext, Builder } from '../../../../packages/sim-cli/src/bots/index';
import { meanWaveGenome } from '../../../../packages/sim-cli/src/bots/index';
import { anomalies, leakPermille, ttkTicks } from '../../../../packages/sim-cli/src/metrics/metrics';
import type { LabContext } from './bots';

export type Mode = 'normal' | 'wild' | 'freeze' | 'neutral';

export interface D132Opts {
  /** `genes` — понижаются гены и амплитуда; `all` — ещё и число ниш. */
  variant: 'genes' | 'all';
  /** Считается ли волна 1 в счётчике «двух волн подряд». */
  countWave1: boolean;
  threshold?: number; // промилле, по умолчанию 600
  consecutive?: number; // по умолчанию 2
}

export interface FitnessHookCtx {
  seed: number;
  difficulty: DifficultyId;
  generation: number;
  wave: number;
}

export interface LabOpts {
  seed: number;
  difficulty: DifficultyId;
  waves: number;
  builder: Builder;
  mode?: Mode;
  freezeAfter?: number;
  d132?: D132Opts | null;
  /** Подмена приспособленности после оценки и до ниш/отбора. */
  fitnessHook?: (f: Fitness[], ctx: FitnessHookCtx) => Fitness[];
  /** Крючок после каждой волны (для трассировки): полный итог волны. */
  onWave?: (info: WaveInfo) => void;
  /** Крючок после каждого поколения: популяция и оценки (для анализа функции приспособленности). */
  onGeneration?: (info: GenInfo) => void;
}

export interface WaveInfo {
  wave: number;
  layout: Layout;
  spec: WaveSpec;
  result: WaveResult;
  shownCards: readonly MutationCard[];
}

export interface GenInfo {
  wave: number;
  generation: number;
  layout: Layout;
  populationIn: Population;
  fitness: Fitness[];
  cards: MutationCard[];
  populationOut: Population;
  waveSpec: WaveSpec;
}

export interface LabWave {
  w: number;
  leak: number;
  spawned: number;
  killedB: number;
  leakedB: number;
  killed: number;
  leaked: number;
  survived: number;
  coreDamage: number;
  atpStart: number;
  spent: number;
  built: string[];
  towers: Record<string, number>;
  creatures: number;
  groups: number;
  fallback: boolean;
  meanGenome: number[];
  meanCost: number;
  H: number | null;
  hash: string;
  ticks: number;
  income: number;
  /** Ступень D132 понижена к началу ЭТОЙ волны. */
  stepped: boolean;
  /** Бюджет мутаций, которым строилась СЛЕДУЮЩАЯ волна (генов/амплитуда/ниши). */
  budgetAfter: [number, number, number];
  /** Текст отказа конвейера после этой волны или `null`. */
  error: string | null;
  /** Клетки башен, купленных в фазе этой волны, в порядке `built`. */
  builtCells: number[];
  /** Выпущенная биомасса по входам биома (индекс = `spawnIndex`). */
  spawnedByEntrance: number[];
  /** Утёкшая биомасса по входам биома. */
  leakedByEntrance: number[];
}

export interface LabRun {
  seed: number;
  difficulty: DifficultyId;
  defeatWave: number;
  pipelineErrors: number;
  fallbackWaves: number;
  anomalies: number;
  steppedAfter: number; // волна, после которой понижена ступень; −1 — нет
  waves: LabWave[];
}

const LOWER: Record<DifficultyId, DifficultyId | null> = { pandemic: 'outbreak', outbreak: 'carrier', carrier: null };

function copyLayout(layout: Layout): Layout {
  return { ...layout, towers: [...layout.towers], barriers: [...layout.barriers], zones: [...layout.zones] };
}

function copyPopulation(p: Population): Population {
  return {
    ...p,
    genomes: p.genomes.slice(),
    niches: p.niches.slice(),
    parentIndex: p.parentIndex.slice(),
    mutatedGenes: p.mutatedGenes.slice(),
  };
}

function creatureCount(spec: WaveSpec): number {
  let n = 0;
  for (const g of spec.groups) n += g.count;
  return n;
}

function towerCounts(layout: Layout): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of layout.towers) counts[t.type] = (counts[t.type] ?? 0) + 1;
  return counts;
}


/** Выпущенная и утёкшая биомасса по входам — по журналу событий волны. */
function entranceBreakdown(content: ContentIndex, spec: WaveSpec, ev: Int32Array): { spawned: number[]; leaked: number[] } {
  const costOfGroup = spec.groups.map((g) => derivePhenotype(g.genome, content).biomassCost);
  const spawned = [0, 0];
  const leaked = [0, 0];
  const info = new Map<number, [number, number]>(); // id → [вход, цена]
  for (let at = 0; at + EVENT_STRIDE <= ev.length; at += EVENT_STRIDE) {
    const type = ev[at + 1];
    if (type === EventType.SPAWN) {
      const id = ev[at + 2];
      const entrance = ev[at + 5];
      const cost = costOfGroup[ev[at + 4]];
      info.set(id, [entrance, cost]);
      spawned[entrance] += cost;
    } else if (type === EventType.LEAK) {
      const rec = info.get(ev[at + 2]);
      if (rec !== undefined) leaked[rec[0]] += rec[1];
    }
  }
  return { spawned, leaked };
}

/** Один шаг поколения — копия `stepGenerationIter` с крючком подмены приспособленности. */
function stepGenerationLab(
  content: ContentIndex,
  layout: Layout,
  pop: Population,
  prevCentroids: Int32Array | null,
  wave: number,
  budget: MutationBudget,
  difficulty: DifficultyId,
  seed: number,
  generation: number,
  hook: LabOpts['fitnessHook'],
  diversity: DiversityState,
) {
  const targetWave = wave + 1;
  const tuning = content.tuning;
  const evalBudget = evalBudgetOf(tuning, seed, wave, generation, pop.size);
  const rng = evolutionStream(seed, generation);
  let fitness = evaluate(content, pop, layout, targetWave, evalBudget);
  if (hook !== undefined) fitness = hook(fitness, { seed, difficulty, generation, wave });
  const { centroids } = assignNiches(content, pop, prevCentroids, budget, rng);
  const elite = select(pop, fitness, pop.niches, budget);
  const cards = explain(pop, fitness, elite, content, layout, runArsenal(layout), targetWave);
  const evolved = evolve(content, pop, fitness, elite, budget, generationLimits(tuning, wave, budget), rng, diversity);
  const biome = content.biomes[layout.biome];
  const waveSpec = composeWave(
    content,
    evolved.population,
    evolved.fitness,
    cards,
    targetWave,
    biome,
    biomassDiff(tuning, targetWave, difficulty),
    budget,
    stream(seed, 'compose', targetWave),
  );
  return { population: evolved.population, fitness: evolved.fitness, centroids, cards, waveSpec, diversity, pre: fitness };
}

/** Случайная приспособленность, не зависящая от расстановки: мутации идут, отбор слеп. */
export function neutralHook(f: Fitness[], ctx: FitnessHookCtx): Fitness[] {
  const rng = stream(ctx.seed, 'neutral', ctx.generation);
  return f.map((x) => ({ ...x, value: 1 + rng.int(10000) }));
}

export function runLab(content: ContentIndex, opts: LabOpts): LabRun {
  const { seed, difficulty, waves, builder } = opts;
  const mode = opts.mode ?? 'normal';
  const tuning = content.tuning;
  const biome: BiomeData = content.biomes['biome:bloodstream'];
  const locked = lockedGenes(content, biome);
  let budget: MutationBudget = runBudget(content, biome, difficulty);

  let population: Population = startPopulation(content, budget, seed);
  let generation = population.generation;
  let fitness: Fitness[] | null = null;
  let cards: MutationCard[] = [];
  let centroids: Int32Array | null = null;
  const diversity: DiversityState = emptyDiversity();
  let spec: WaveSpec = firstWaveSpec(content, biome, difficulty, seed);
  let lastWave: WaveSpec | null = null;
  let lastResult: WaveResult | null = null;
  let frozen = false;

  const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
  let atp = tuning.economy.startAtp;
  let coreHp = tuning.run.coreHp;
  let defeatWave = -1;
  let pipelineErrors = 0;
  const rows: LabWave[] = [];
  let streak = 0;
  let steppedAfter = -1;
  let anomalyCount = 0;
  const d132 = opts.d132 ?? null;

  const hook = opts.fitnessHook ?? (mode === 'neutral' ? neutralHook : undefined);

  for (let wave = 1; wave <= waves; wave++) {
    const atpStart = atp;
    const shown = cards;
    const ctx: LabContext = {
      content,
      biome,
      layout: copyLayout(layout),
      atp,
      wave,
      cards: shown,
      lastWave,
      lastResult,
    };
    const actions: BuildAction[] = builder.build(ctx);
    const phase = { spent: 0, built: [] as string[], cells: [] as number[], refused: 0 };
    for (const action of actions) {
      if (action.type === 'ready') break;
      if (action.type === 'build') {
        const cost = content.towers[action.tower].cost;
        if (cost > atp - phase.spent || !applyBuildAction(content, layout, action).ok) {
          phase.refused++;
          continue;
        }
        phase.spent += cost;
        phase.built.push(action.tower);
        phase.cells.push(action.cell);
      }
    }
    atp -= phase.spent;

    const hpBefore = tuning.run.coreHpRestore ? tuning.run.coreHp : coreHp;
    const result = simulateWave(content, layout, spec, battleSeed(seed, wave), [], tuning.run.coreHpRestore ? undefined : hpBefore);
    const defeated = hpBefore - result.coreDamage <= 0;
    coreHp = Math.max(0, hpBefore - result.coreDamage);
    if (defeated && defeatWave < 0) defeatWave = wave;
    const income: WaveIncomeParts = waveIncomeParts(tuning, wave, result.killedBiomass, result.leakedBiomass, difficulty);
    atp += income.total;

    const leak = leakPermille(result);
    const found = anomalies(result, layout, biome);
    anomalyCount += found.length;
    const creatures = creatureCount(spec);
    const row: LabWave = {
      w: wave,
      leak,
      spawned: result.spawnedBiomass,
      killedB: result.killedBiomass,
      leakedB: result.leakedBiomass,
      killed: result.killed,
      leaked: result.leaked,
      survived: result.survived,
      coreDamage: result.coreDamage,
      atpStart,
      spent: phase.spent,
      built: phase.built,
      towers: towerCounts(layout),
      creatures,
      groups: spec.groups.length,
      fallback: spec.fallback,
      meanGenome: Array.from(meanWaveGenome(spec)),
      meanCost: creatures > 0 ? Math.trunc(result.spawnedBiomass / Math.max(1, result.killed + result.leaked + result.survived)) : 0,
      H: null,
      hash: result.hash,
      ticks: result.ticks,
      income: income.total,
      stepped: steppedAfter >= 0,
      budgetAfter: [budget.genes, budget.amplitudePermille, budget.nicheCount],
      error: null,
      builtCells: phase.cells,
      spawnedByEntrance: [0, 0],
      leakedByEntrance: [0, 0],
    };
    const eb = entranceBreakdown(content, spec, result.events);
    row.spawnedByEntrance = eb.spawned;
    row.leakedByEntrance = eb.leaked;
    rows.push(row);
    opts.onWave?.({ wave, layout: copyLayout(layout), spec, result, shownCards: shown });
    lastWave = spec;
    lastResult = result;

    // Правило D132 (экспериментальная трактовка; в игре его нет): счётчик двух плохих волн подряд.
    if (d132 !== null && steppedAfter < 0) {
      const counts = wave > 1 || d132.countWave1;
      if (counts) {
        streak = leak > (d132.threshold ?? 600) ? streak + 1 : 0;
        const lower = LOWER[difficulty];
        if (streak >= (d132.consecutive ?? 2) && lower !== null) {
          steppedAfter = wave;
          const low = budgetFromTuning(tuning, lower, locked);
          budget =
            d132.variant === 'genes'
              ? { ...budget, genes: low.genes, amplitudePermille: low.amplitudePermille }
              : { ...low, lockedGenes: budget.lockedGenes };
          if (d132.variant === 'all') centroids = null;
        }
      }
    }

    if (wave === waves) break;
    const next = wave + 1;

    if (mode === 'wild') {
      spec = { ...wildTypeWave(content, biome, biomassDiff(tuning, next, difficulty), stream(seed, 'compose', next)), wave: next };
      continue;
    }
    if (frozen && fitness !== null) {
      spec = composeWave(content, population, fitness, cards, next, biome, biomassDiff(tuning, next, difficulty), budget, stream(seed, 'compose', next));
      continue;
    }

    const input = copyPopulation(population);
    try {
      const step = stepGenerationLab(content, layout, input, centroids, wave, budget, difficulty, seed, generation, hook, diversity);
      row.H = entropyPermille(input.niches, budget.nicheCount);
      opts.onGeneration?.({
        wave,
        generation,
        layout: copyLayout(layout),
        populationIn: input,
        fitness: step.pre,
        cards: step.cards,
        populationOut: step.population,
        waveSpec: step.waveSpec,
      });
      population = step.population;
      generation = population.generation;
      fitness = step.fitness;
      cards = step.cards;
      centroids = step.centroids;
      spec = step.waveSpec;
      if (mode === 'freeze' && wave >= (opts.freezeAfter ?? 1)) frozen = true;
    } catch (failure) {
      pipelineErrors++;
      row.error = failure instanceof Error ? failure.message : String(failure);
      spec = fallbackWaveSpec(content, biome, difficulty, seed, next, population, fitness, cards, budget);
    }
  }

  let fallbackWaves = 0;
  for (const r of rows) if (r.fallback) fallbackWaves++;
  void GENE_COUNT;
  return {
    seed,
    difficulty,
    defeatWave,
    pipelineErrors,
    fallbackWaves,
    anomalies: anomalyCount,
    steppedAfter,
    waves: rows,
  };
}

export type { BuildContext };
