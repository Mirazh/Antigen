/**
 * Вход конвейера забега — чистая сборка, общая для автомата забега игры и раннера `sim-cli`
 * (GDD §8.2, §8.6, §8.12, §17.3; D202, D208, D218, D258, D262, D268).
 *
 * **Зачем отдельно.** Забег существует в двух местах: автомат `RunMachine` (`apps/game/src/state/run.ts`)
 * играет его с игроком, раннер ботов дня 8 (T-0.8.4) — без представления. Если каждый соберёт вход
 * конвейера своей копией, копии разойдутся молча, и автономные забеги будут мерить не ту игру, в
 * которую играют люди. Здесь — всё, что нужно обоим и что не зависит ни от таймеров, ни от Worker:
 * имена и индексы потоков §17.3, бюджет мутаций со склейкой запертых генов, стартовая популяция,
 * состав первой волны, сид боевой волны, сиды оценки, арсенал и запасной состав (D258, D268).
 *
 * **Чисел игры здесь нет** (§18.5): ручки приходят из `tuning`, а нули и единицы ниже — индексы
 * потоков и номер первой волны, то есть определения, а не настройка.
 */

import { biomassDiff } from '../compose/biomass';
import { composeWave, wildTypeWave } from '../compose/compose';
import type { BiomeData } from '../content/biome';
import { GENE_COUNT } from '../content/biome';
import type { ContentIndex, DifficultyId, Tuning } from '../content/index';
import type { EvalBudget } from '../evolve/evaluate';
import { evalSeeds } from '../evolve/evaluate';
import type { Fitness } from '../evolve/fitness';
import { generationLimits } from '../evolve/generation';
import type { MutationBudget, Population } from '../evolve/population';
import { budgetFromTuning, initialPopulation } from '../evolve/population';
import type { Arsenal } from '../explain/attribution';
import type { Sfc32 } from '../rng/sfc32';
import { stream, streamSeed } from '../rng/sfc32';
import type { Layout } from '../sim/layout';
import { PROTO_TOWER_IDS } from '../sim/proto-layout';
import type { MutationCard, WaveSpec } from '../sim/wave-spec';

/** Имя потока эволюции (§17.3): `rng.evo` = `hash(masterSeed, "evo", generation)`. */
export const EVO_STREAM = 'evo';

/** Имя потока состава волны (§17.3): `rng.compose` = `hash(masterSeed, "compose", wave)`. */
export const COMPOSE_STREAM = 'compose';

/** Имя потока симуляции (§17.3): `rng.sim` = `hash(masterSeed, "sim", wave, generation, j)`. */
export const SIM_STREAM = 'sim';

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
 * центроиды k-means++ шага 1. Индекс потока — номер шага, ПОРОДИВШЕГО популяцию, а стартовую не
 * породил ни один.
 */
const START_POPULATION_STREAM = 0;

/** Завершённых волн на момент рождения стартовой популяции — ноль (D202). */
const NO_WAVE_COMPLETED = 0;

/** Первая волна забега (C2: волны нумеруются с единицы). */
const FIRST_WAVE = 1;

/**
 * Запертые гены забега: фаза контента и запрет биома (§7.7) — склейка принадлежит вызывающей
 * стороне ядра, а не `budgetFromTuning`, и делается одним местом.
 *
 * @param content контент
 * @param biome биом забега
 */
export function lockedGenes(content: ContentIndex, biome: BiomeData): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let gene = 0; gene < GENE_COUNT; gene++) {
    if (content.genes[gene].phase > 0 || biome.lockedGenes[gene] === 1) locked[gene] = 1;
  }
  return locked;
}

/**
 * Бюджет мутаций забега (§8.8): сложность передаётся явно (D213).
 *
 * @param content контент
 * @param biome биом забега
 * @param difficulty сложность забега
 */
export function runBudget(content: ContentIndex, biome: BiomeData, difficulty: DifficultyId): MutationBudget {
  return budgetFromTuning(content.tuning, difficulty, lockedGenes(content, biome));
}

/**
 * Стартовая популяция забега: один раз, на потоке `evo/0` (D218), с пределами «ни одна волна не
 * завершена» (D202).
 *
 * @param content контент
 * @param budget бюджет мутаций забега
 * @param masterSeed сид забега
 */
export function startPopulation(content: ContentIndex, budget: MutationBudget, masterSeed: number): Population {
  return initialPopulation(
    content,
    budget,
    generationLimits(content.tuning, NO_WAVE_COMPLETED, budget),
    stream(masterSeed, EVO_STREAM, START_POPULATION_STREAM),
  );
}

/**
 * Состав первой волны — дикий тип (§7.7): он не зависит от популяции, и карт на ней не бывает.
 * Бюджет — полевой, с множителем сложности (D202).
 *
 * @param content контент
 * @param biome биом забега
 * @param difficulty сложность забега
 * @param masterSeed сид забега
 */
export function firstWaveSpec(
  content: ContentIndex,
  biome: BiomeData,
  difficulty: DifficultyId,
  masterSeed: number,
): WaveSpec {
  return wildTypeWave(
    content,
    biome,
    biomassDiff(content.tuning, FIRST_WAVE, difficulty),
    stream(masterSeed, COMPOSE_STREAM, FIRST_WAVE),
  );
}

/**
 * Сид боевой волны (§17.3): `generation = 0`, `j = 0` отличают её от прогонов оценки.
 *
 * @param masterSeed сид забега
 * @param wave номер волны
 */
export function battleSeed(masterSeed: number, wave: number): number {
  return streamSeed(masterSeed, SIM_STREAM, wave, BATTLE_GENERATION, BATTLE_RUN);
}

/**
 * Поток эволюции шага поколения (§17.3): номер — поле `generation` популяции, которую шаг берёт.
 *
 * @param masterSeed сид забега
 * @param generation поколение входной популяции
 */
export function evolutionStream(masterSeed: number, generation: number): Sfc32 {
  return stream(masterSeed, EVO_STREAM, generation);
}

/**
 * Ступень оценки (§8.12, D93, D208): в фазе 0 она всегда полная. Инвариант D208 — `runs = геномы ×
 * сиды`; сиды — от ЦЕЛЕВОЙ волны `w + 1` (D202).
 *
 * @param tuning ручки
 * @param masterSeed сид забега
 * @param completedWave завершённая волна `w`
 * @param generation поколение входной популяции
 * @param populationSize размер популяции
 */
export function evalBudgetOf(
  tuning: Tuning,
  masterSeed: number,
  completedWave: number,
  generation: number,
  populationSize: number,
): EvalBudget {
  const seeds = evalSeeds(masterSeed, completedWave + 1, generation, tuning.evolution.seedsPerGenome);
  return { runs: populationSize * seeds.length, seeds, only: 'all' };
}

/**
 * Арсенал забега (D262): четыре прототипные башни §6.2 и типы расстановки — в порядке
 * `Layout.towers`, без повторов.
 *
 * @param layout расстановка
 */
export function runArsenal(layout: Layout): Arsenal {
  const placed: string[] = [];
  for (const tower of layout.towers) {
    if (!placed.includes(tower.type)) placed.push(tower.type);
  }
  return { unlocked: PROTO_TOWER_IDS, placed };
}

/**
 * Запасной состав ближайшей волны (D258, уточнено D268), помеченный `fallback`.
 *
 * Ветвей две: оценённое поколение есть — `composeWave` на прошлой популяции и её картах; оценённого
 * нет (отказ конвейера на первом поколении) — правило волны 1, дикий тип §7.7 с настоящим номером
 * волны. Бюджет у обеих — полевой, с множителем сложности (D202).
 *
 * @param content контент
 * @param biome биом забега
 * @param difficulty сложность забега
 * @param masterSeed сид забега
 * @param wave номер СОБИРАЕМОЙ волны
 * @param population популяция прошлого поколения
 * @param fitness её оценка по слотам или `null` — не оценена
 * @param cards её карты
 * @param budget бюджет мутаций забега
 */
export function fallbackWaveSpec(
  content: ContentIndex,
  biome: BiomeData,
  difficulty: DifficultyId,
  masterSeed: number,
  wave: number,
  population: Population,
  fitness: readonly Fitness[] | null,
  cards: readonly MutationCard[],
  budget: MutationBudget,
): WaveSpec {
  const biomassBudget = biomassDiff(content.tuning, wave, difficulty);
  const rng = stream(masterSeed, COMPOSE_STREAM, wave);
  if (fitness === null) {
    return { ...wildTypeWave(content, biome, biomassBudget, rng), wave, fallback: true };
  }
  const spec = composeWave(content, population, fitness, cards, wave, biome, biomassBudget, budget, rng);
  return { ...spec, fallback: true };
}
