/**
 * Меры разнообразия популяции (§8.10, канон C6).
 *
 * Кластерная энтропия `entropyPermille` пришла раньше своей карточки T-0.8.3, с раннером ботов
 * T-0.8.4, которому нужна кривая `H[w]` (§18.2). Остальное — T-0.8.3: порог и гистерезис мягкого
 * давления, самая малая ниша, мера (б) в `evolve`, фенотипическая энтропия и вооружение детектора
 * вырождения (его триггеры и проводка — E1.10).
 *
 * Эталоны выписаны числами: `Math.log2` в ядре запрещён и в тестах (§17.2), поэтому каждое число
 * ниже посчитано вне репозитория по тождеству `H = log2 n − (1/n)·Σ c·log2 c` на той же таблице
 * `LOG2_PERMILLE` и проверено против вещественного `−Σ p·log2 p` — разница меньше одного промилле,
 * то есть только усечение.
 */

import { describe, expect, it } from 'vitest';

import { GENE_COUNT } from '../src/content/biome';
import type { DiversityState } from '../src/evolve/diversity';
import {
  advanceDiversity,
  degenerateArmed,
  emptyDiversity,
  entropyPermille,
  entropyThreshold,
  entropyThresholdOf,
  immigrantSlots,
  phenoEntropyPermille,
  smallestNiche,
  softPressureActive,
} from '../src/evolve/diversity';
import { evolve } from '../src/evolve/evolve';
import type { Fitness } from '../src/evolve/fitness';
import { UNEVALUATED } from '../src/evolve/fitness';
import { generationLimits } from '../src/evolve/generation';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, initialPopulation } from '../src/evolve/population';
import { GENE, genomeAt, wildTypeGenome } from '../src/genome/genome';
import { creatureCost } from '../src/genome/phenotype';
import { stream } from '../src/rng/sfc32';
import { emptyTelemetry } from '../src/sim/telemetry';

import { testBiome, testContent, testLayout } from './fixtures/wave';

const tuning = testContent.tuning;

/** Размер популяции фазы 0 (§8.1). */
const POPULATION = 64;

/** Разметка популяции: ниша `i` занимает `sizes[i]` слотов подряд. */
function niches(sizes: readonly number[]): Uint8Array {
  const out = new Uint8Array(sizes.reduce((sum, size) => sum + size, 0));
  let slot = 0;
  sizes.forEach((size, niche) => {
    out.fill(niche, slot, slot + size);
    slot += size;
  });
  return out;
}

describe('§8.10 · кластерная энтропия', () => {
  it('равные ниши дают log2 k, одна ниша — ноль', () => {
    expect(entropyPermille(niches([16, 16, 16, 16]), 4)).toBe(2000);
    expect(entropyPermille(niches([32, 32]), 2)).toBe(1000);
    expect(entropyPermille(niches([POPULATION]), 4)).toBe(0);
  });

  it('неравные ниши — табличное значение, усечённое один раз в конце', () => {
    // −Σ p·log2 p = 1584,61 ‰; табличная сумма 101 438 / 64 = 1584,97 → 1584.
    expect(entropyPermille(niches([22, 21, 21]), 3)).toBe(1584);
    // 2321,21 ‰ → 148 580 / 64 = 2321,56 → 2321.
    expect(entropyPermille(niches([13, 13, 13, 13, 12]), 5)).toBe(2321);
    // 1198,19 ‰ → 76 680 / 64 = 1198,13 → 1198.
    expect(entropyPermille(niches([40, 20, 4]), 3)).toBe(1198);
    // 116,12 ‰ → 7 449 / 64 = 116,39 → 116.
    expect(entropyPermille(niches([63, 1]), 2)).toBe(116);
  });

  it('пустая ниша вклада не даёт, а порядок слотов не важен', () => {
    const spread = niches([16, 0, 16, 16, 16]);
    expect(entropyPermille(spread, 5)).toBe(2000);
    const shuffled = Uint8Array.from(spread).reverse();
    expect(entropyPermille(shuffled, 5)).toBe(2000);
  });

  it('геном вне 0…k−1 и популяция больше таблицы — отказ, а не правдоподобное число', () => {
    expect(() => entropyPermille(niches([16, 16, 16, 16]), 3)).toThrow(RangeError);
    expect(() => entropyPermille(new Uint8Array(POPULATION + 1), 1)).toThrow(RangeError);
    expect(() => entropyPermille(new Uint8Array(0), 1)).toThrow(RangeError);
    expect(() => entropyPermille(niches([POPULATION]), 0)).toThrow(RangeError);
  });
});

/** Ручка с правкой: индекс пересобирается из тех же файлов, что и стартовые ручки (`testContent`). */
function tunedEvolution(patch: Partial<typeof tuning.evolution>): typeof tuning {
  return { ...tuning, evolution: { ...tuning.evolution, ...patch } };
}

/** Контент с правкой числа иммигрантов: ручки подменяются, остальное то же. Ноль — меры (б) и (в) разделены. */
function withImmigrants(count: number): typeof testContent {
  return { ...testContent, tuning: tunedEvolution({ immigrants: count }) };
}

/** Прогнать последовательность H через `advanceDiversity` и вернуть флаг мягких мер после каждого поколения. */
function flags(
  hs: readonly number[],
  k: number,
  t = tuning,
): { soft: boolean[]; below: number[]; last: DiversityState } {
  let state = emptyDiversity();
  const soft: boolean[] = [];
  const below: number[] = [];
  for (const h of hs) {
    state = advanceDiversity(state, h, k, t);
    soft.push(state.softPressure);
    below.push(state.belowThresholdGenerations);
  }
  return { soft, below, last: state };
}

describe('T-0.8.3 · порог энтропии и мягкое давление (§8.10, D18)', () => {
  it('порог — round(600 · log2 k) ‰: 951 / 1200 / 1393 при k = 3 / 4 / 5, число 600 читается из ручки', () => {
    expect(entropyThreshold(tuning, 3)).toBe(951);
    expect(entropyThreshold(tuning, 4)).toBe(1200);
    expect(entropyThreshold(tuning, 5)).toBe(1393);
    // Та же формула по самой ручке (её зовёт страница лаборатории): второй копии нет.
    expect([3, 4, 5].map((k) => entropyThresholdOf(600, k))).toEqual([951, 1200, 1393]);
    // Ручка `entropyThresholdRel` — не литерал: при 500 порог четырёх ниш — 1000.
    expect(entropyThreshold(tunedEvolution({ entropyThresholdRel: 500 }), 4)).toBe(1000);
    // Округление — половина вверх, а не усечение: 500 × 1,585 = 792,5 → 793.
    expect(entropyThreshold(tunedEvolution({ entropyThresholdRel: 500 }), 3)).toBe(793);
  });

  it('мягкие меры включаются при H ниже порога два поколения подряд и выключаются при 1,15 × порога', () => {
    // k = 4: порог 1200, выключение при H ≥ 1,15 × 1200 = 1380 (§8.10).
    const run = flags([1100, 1100, 1250, 1379, 1380, 1100, 1100], 4);
    expect(run.soft).toEqual([false, true, true, true, false, false, true]);
    // Счётчик считает поколения ниже порога подряд и обнуляется поколением на пороге и выше.
    expect(run.below).toEqual([1, 2, 0, 0, 0, 1, 2]);
  });

  it('одно поколение ниже порога не включает: поколение выше порога обрывает счёт', () => {
    const run = flags([1100, 1250, 1100, 1300, 1199], 4);
    expect(run.soft.every((on) => !on)).toBe(true);
    expect(run.below).toEqual([1, 0, 1, 0, 1]);
    // Ровно порог — не «ниже».
    expect(flags([1200, 1200, 1200], 4).soft.every((on) => !on)).toBe(true);
  });

  it('выключение сравнивает без деления: k = 3, порог 951, 1,15 × 951 = 1093,65 — 1093 держит, 1094 выключает', () => {
    const run = flags([900, 900, 1093, 1094], 3);
    expect(run.soft).toEqual([false, true, true, false]);
  });

  it('длина серии — ручка entropyGenerations: при трёх поколениях включает третье', () => {
    const three = tunedEvolution({ entropyGenerations: 3 });
    expect(flags([1100, 1100, 1100], 4, three).soft).toEqual([false, false, true]);
    expect(flags([1100, 1100, 1100], 4).soft).toEqual([false, true, true]);
  });

  it('предикат сам обрывает серию: поколение выше порога счёт не продолжает', () => {
    // При длине серии в одно поколение прошлый счёт «1» не должен включать меры на поколении с H выше порога.
    const one = tunedEvolution({ entropyGenerations: 1 });
    const carried: DiversityState = { ...emptyDiversity(), belowThresholdGenerations: 1 };
    expect(softPressureActive(carried, 1300, 1200, one)).toBe(false);
    expect(softPressureActive(carried, 1100, 1200, one)).toBe(true);
  });

  it('softPressureActive и advanceDiversity говорят одно: предикат — то, что ложится в состояние', () => {
    let state = emptyDiversity();
    for (const h of [1100, 1100, 1250, 1380, 1100, 1100]) {
      const predicted = softPressureActive(state, h, entropyThreshold(tuning, 4), tuning);
      state = advanceDiversity(state, h, 4, tuning);
      expect(state.softPressure).toBe(predicted);
    }
  });

  it('состояние не правится на месте, а чужие поля сохраняются', () => {
    const before: DiversityState = Object.freeze({
      belowThresholdGenerations: 1,
      softPressure: false,
      degenerateGenerations: 3,
      armedFromGeneration: 9,
    });
    const after = advanceDiversity(before, 1100, 4, tuning);
    expect(after).toEqual({
      belowThresholdGenerations: 2,
      softPressure: true,
      degenerateGenerations: 3,
      armedFromGeneration: 9,
    });
    expect(after).not.toBe(before);
    expect(before.belowThresholdGenerations).toBe(1);
  });
});

describe('T-0.8.3 · самая малая ниша (D209)', () => {
  it('ниша с наименьшим числом геномов; при равенстве — меньший id', () => {
    expect(smallestNiche(niches([40, 20, 4]), 3)).toBe(2);
    expect(smallestNiche(niches([22, 21, 21]), 3)).toBe(1);
    expect(smallestNiche(niches([16, 16, 16, 16]), 4)).toBe(0);
  });

  it('пустая ниша не «самая малая»: меры адресованы живой нише, у которой есть родители', () => {
    expect(smallestNiche(niches([16, 0, 8, 16, 24]), 5)).toBe(2);
    expect(smallestNiche(niches([POPULATION]), 4)).toBe(0);
  });

  it('не отвечает на неразмеченную популяцию: геном вне 0…k−1 — отказ', () => {
    expect(() => smallestNiche(niches([16, 16, 16, 16]), 3)).toThrow(RangeError);
    expect(() => smallestNiche(new Uint8Array(0), 3)).toThrow(RangeError);
  });
});

/** Геном дикого типа с правкой: хранимые значения (§7.2). */
function genome(edits: readonly (readonly [number, number])[] = []): Int32Array {
  const g = wildTypeGenome(testContent);
  for (const [gene, value] of edits) g[gene] = value;
  return g;
}

/** Популяция из геномов: слот `i` — `genomes[i % genomes.length]`; число слотов — 64. */
function populationOf(genomes: readonly Int32Array[]): Population {
  const pop = initialPopulation(
    testContent,
    budgetFromTuning(tuning, 'outbreak', new Uint8Array(GENE_COUNT)),
    generationLimits(tuning, 0, budgetFromTuning(tuning, 'outbreak', new Uint8Array(GENE_COUNT))),
    stream(7, 'evo', 0),
  );
  for (let slot = 0; slot < pop.size; slot++) pop.genomes.set(genomes[slot % genomes.length], slot * GENE_COUNT);
  return pop;
}

describe('T-0.8.3 · энтропия по квантованным фенотипам (D18)', () => {
  it('одинаковые геномы дают ноль, 64 разных ключа — log2 64 = 6000 ‰', () => {
    expect(phenoEntropyPermille(testContent, populationOf([genome()]))).toBe(0);

    // 64 разных ключа: один признак даёт 8 корзин, поэтому разные ключи делаются двумя (скорость 0,6…2,0 и
    // стойкость 0…0,8, по одному значению в середине каждой корзины): 8 × 8 = 64.
    const distinct: Int32Array[] = [];
    for (let a = 0; a < 8; a++) {
      for (let b = 0; b < 8; b++) {
        distinct.push(
          genome([
            [GENE.speed, 600 + a * 175 + 50],
            [GENE.resist_kinetic, b * 100 + 50],
          ]),
        );
      }
    }
    expect(phenoEntropyPermille(testContent, populationOf(distinct))).toBe(6000);
  });

  it('две равные группы ключей — один бит; корзина, а не точное значение, делает ключ', () => {
    const a = genome([[GENE.speed, 700]]);
    const b = genome([[GENE.speed, 1900]]);
    expect(phenoEntropyPermille(testContent, populationOf([a, b]))).toBe(1000);

    // Скорость 700 и 720 лежат в одной из восьми корзин признака — для детектора это один фенотип.
    const near = genome([[GENE.speed, 720]]);
    expect(phenoEntropyPermille(testContent, populationOf([a, near]))).toBe(0);
  });
});

describe('T-0.8.3 · вооружение детектора вырождения (D18, §8.10)', () => {
  it('до поколения degenerateArmGen детектор молчит; после пересева — через armedFromGeneration', () => {
    const fresh = emptyDiversity();
    expect(degenerateArmed(fresh, tuning.evolution.degenerateArmGen - 1, tuning)).toBe(false);
    expect(degenerateArmed(fresh, tuning.evolution.degenerateArmGen, tuning)).toBe(true);

    const reseeded: DiversityState = { ...emptyDiversity(), armedFromGeneration: 12 };
    expect(degenerateArmed(reseeded, 11, tuning)).toBe(false);
    expect(degenerateArmed(reseeded, 12, tuning)).toBe(true);
    // Порог первого вооружения не отменяется пересевом, вооружённым «раньше срока».
    const early: DiversityState = { ...emptyDiversity(), armedFromGeneration: 2 };
    expect(degenerateArmed(early, tuning.evolution.degenerateArmGen - 1, tuning)).toBe(false);
  });
});

/** Приспособленность из значений: остальное `evolve` не читает. */
function fitnessOf(values: readonly number[]): Fitness[] {
  const telemetry = emptyTelemetry(testLayout(), testBiome);
  return values.map((value) => ({
    value,
    coreDamage: 0,
    progress: 0,
    lifetime: 0,
    absorbed: 0,
    penalty: 0,
    telemetry,
  }));
}

/** Сколько генов мутировало у потомка слота (журнал §8.3: три места, `−1` — пусто). */
function mutatedCount(pop: Population, slot: number): number {
  const stride = pop.mutatedGenes.length / pop.size;
  let count = 0;
  for (let k = 0; k < stride; k++) if (pop.mutatedGenes[slot * stride + k] >= 0) count++;
  return count;
}

describe('T-0.8.3 · мера (б): потомки самой малой ниши мутируют min(3, genes + 1) генами', () => {
  // Мера (в) выключена нулём иммигрантов: она переписывает потомков хвоста элиты, а здесь проверяется только (б).
  const content = withImmigrants(0);
  // Бюджет в один ген: обычный потомок мутирует ровно одним, потомок малой ниши — одним или двумя.
  const oneGene: MutationBudget = { ...budgetFromTuning(tuning, 'outbreak', new Uint8Array(GENE_COUNT)), genes: 1 };
  const limits = generationLimits(tuning, 3, oneGene);

  /** Ниши 0…3: у ниши 3 четыре генома из шестидесяти четырёх, она самая малая; родители элиты — по слотам. */
  function labelled(): Population {
    const pop = populationOf([genome()]);
    const sizes = [24, 20, 16, 4];
    let slot = 0;
    sizes.forEach((size, niche) => {
      pop.niches.fill(niche, slot, slot + size);
      slot += size;
    });
    return pop;
  }

  /** Элита — слоты 0…15, кроме ниши 3, чьи геномы — слоты 60…63: четыре из них входят в элиту. */
  const elite = Int16Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 60, 61, 62, 63]);

  function run(softPressure: boolean, seed: number) {
    const pop = labelled();
    const values = Array.from({ length: pop.size }, (_, slot) => 10_000 - slot);
    const state: DiversityState = { ...emptyDiversity(), softPressure };
    return evolve(content, pop, fitnessOf(values), elite, oneGene, limits, stream(seed, 'evo', 1), state).population;
  }

  it('при выключенных мерах все потомки мутируют ровно одним геном', () => {
    for (const seed of [1, 2, 3]) {
      const next = run(false, seed);
      for (let slot = 16; slot < 64; slot++) expect(mutatedCount(next, slot), `слот ${slot}`).toBe(1);
    }
  });

  it('при включённых мерах потомки малой ниши мутируют одним или двумя генами, остальные — одним', () => {
    let twoGenes = 0;
    for (const seed of [1, 2, 3]) {
      const next = run(true, seed);
      for (let slot = 16; slot < 64; slot++) {
        const parent = next.parentIndex[slot];
        const inSmall = parent >= 12; // слоты 12…15 новой элиты занимают геномы ниши 3
        const count = mutatedCount(next, slot);
        if (inSmall) {
          expect(count, `слот ${slot} (родитель ${parent}) — малая ниша`).toBeGreaterThanOrEqual(1);
          expect(count).toBeLessThanOrEqual(2);
          if (count === 2) twoGenes++;
        } else {
          expect(count, `слот ${slot} (родитель ${parent})`).toBe(1);
        }
      }
    }
    // Не вакуум: на трёх сидах хотя бы у одного потомка малой ниши два гена.
    expect(twoGenes).toBeGreaterThan(0);
  });

  it('малая ниша определяется по ВХОДНОЙ популяции, а не по нишам элиты нового поколения (D209)', () => {
    // На входе самая малая ниша — 0 (четыре генома, слоты 0…3), но в элиту она не попала: элита
    // набрана из ниш 1, 2 и 3 (8, 6 и 2 генома), и среди ЭЛИТЫ самая малая — ниша 3. Мера адресована
    // нише входа, у которой родителей нет, поэтому ни у одного потомка лишнего гена быть не должно.
    // Реализация, считающая малую нишу по элите, дала бы лишний ген потомкам двух родителей ниши 3.
    const pop = populationOf([genome()]);
    const sizes = [4, 20, 20, 20];
    let from = 0;
    sizes.forEach((size, niche) => {
      pop.niches.fill(niche, from, from + size);
      from += size;
    });
    const noSmall = Int16Array.from([4, 5, 6, 7, 8, 9, 10, 11, 24, 25, 26, 27, 28, 29, 44, 45]);
    const values = Array.from({ length: pop.size }, (_, slot) => 10_000 - slot);
    const state: DiversityState = { ...emptyDiversity(), softPressure: true };
    for (const seed of [1, 2, 3]) {
      const next = evolve(
        content,
        pop,
        fitnessOf(values),
        noSmall,
        oneGene,
        limits,
        stream(seed, 'evo', 1),
        state,
      ).population;
      for (let slot = 16; slot < 64; slot++) {
        expect(mutatedCount(next, slot), `сид ${seed}, слот ${slot}`).toBe(1);
      }
    }
  });
});

describe('T-0.8.3 · план замещения иммигрантами (D27, D336)', () => {
  it('мягкие меры выключены — замещать нечего; включены — последние места списка элиты', () => {
    const off = emptyDiversity();
    const on: DiversityState = { ...emptyDiversity(), softPressure: true };
    expect(immigrantSlots(tuning, off, 16)).toEqual([]);
    expect(immigrantSlots(tuning, on, 16)).toEqual([12, 13, 14, 15]);
  });

  it('число иммигрантов — ручка evolution.immigrants, а не литерал 4', () => {
    const on: DiversityState = { ...emptyDiversity(), softPressure: true };
    expect(immigrantSlots(tunedEvolution({ immigrants: 2 }), on, 16)).toEqual([14, 15]);
    expect(immigrantSlots(tunedEvolution({ immigrants: 0 }), on, 16)).toEqual([]);
    expect(immigrantSlots(tunedEvolution({ immigrants: 16 }), on, 16)).toHaveLength(16);
  });

  it('иммигрантов больше, чем мест элиты, — отказ, а не молчаливое урезание, и при выключенных мерах тоже', () => {
    const on: DiversityState = { ...emptyDiversity(), softPressure: true };
    expect(() => immigrantSlots(tunedEvolution({ immigrants: 17 }), on, 16)).toThrow(RangeError);
    // Ошибка контента не зависит от состояния мер: иначе она всплыла бы только на первом включении.
    expect(() => immigrantSlots(tunedEvolution({ immigrants: 17 }), emptyDiversity(), 16)).toThrow(RangeError);
  });
});

describe('T-0.8.3 · мера (в): иммигранты вместо последних мест элиты (D27, D336)', () => {
  const outbreak = budgetFromTuning(tuning, 'outbreak', new Uint8Array(GENE_COUNT));
  const limits = generationLimits(tuning, 3, outbreak);
  const on: DiversityState = { ...emptyDiversity(), softPressure: true };
  const wild = wildTypeGenome(testContent);
  const eliteSlots = Int16Array.from({ length: 16 }, (_, i) => i);

  /** Вход: слот `s` несёт скорость 810 + 3·s — ни один геном входа не равен дикому типу (скорость 1000). */
  function input(): Population {
    const pop = populationOf([genome()]);
    for (let slot = 0; slot < pop.size; slot++) pop.genomes[slot * GENE_COUNT + GENE.speed] = 810 + 3 * slot;
    const sizes = [24, 20, 16, 4];
    let from = 0;
    sizes.forEach((size, niche) => {
      pop.niches.fill(niche, from, from + size);
      from += size;
    });
    return pop;
  }

  function run(content: typeof testContent, state: DiversityState, seed: number, lim = limits) {
    const pop = input();
    const values = Array.from({ length: pop.size }, (_, slot) => 10_000 - slot);
    const fitness = fitnessOf(values);
    const result = evolve(content, pop, fitness, eliteSlots, outbreak, lim, stream(seed, 'evo', 1), state);
    return { pop, result };
  }

  it('четыре последних места заняты иммигрантами: дикий тип плюс штатная мутация, parentIndex −1, value −1', () => {
    const { pop, result } = run(testContent, on, 1);
    const next = result.population;
    for (let slot = 12; slot < 16; slot++) {
      expect(next.parentIndex[slot], `слот ${slot}`).toBe(-1);
      expect(result.fitness[slot].value, `слот ${slot}`).toBe(UNEVALUATED);
      // Геном — дикий тип с мутацией не более чем `budget.genes` генов, и каждый изменённый ген назван в журнале.
      const g = genomeAt(next, slot);
      const changed: number[] = [];
      for (let gene = 0; gene < GENE_COUNT; gene++) if (g[gene] !== wild[gene]) changed.push(gene);
      expect(changed.length, `слот ${slot}: ген-изменений`).toBeLessThanOrEqual(outbreak.genes);
      const journal = Array.from(next.mutatedGenes.subarray(slot * 3, slot * 3 + 3)).filter((gene) => gene >= 0);
      for (const gene of changed) expect(journal, `слот ${slot}: ген ${gene} назван в журнале`).toContain(gene);
      // Не прежняя элита: у каждого слота входа своя скорость, а у иммигранта она дикая или мутировавшая от дикой.
      for (let from = 0; from < 16; from++) {
        expect(Array.from(g), `слот ${slot} — не копия элиты ${from}`).not.toEqual(Array.from(genomeAt(pop, from)));
      }
    }
    // Запись «не оценён» — своя на каждый слот и размерена как у соседей (D208): общий экземпляр был бы
    // разделяемым изменяемым состоянием, а массивы не той длины ломали бы кодек популяции.
    const sample = result.fitness[0].telemetry;
    expect(result.fitness[12].telemetry).not.toBe(result.fitness[13].telemetry);
    for (let slot = 12; slot < 16; slot++) {
      const mine = result.fitness[slot].telemetry;
      expect(mine.deathsByTower.length, `слот ${slot}`).toBe(sample.deathsByTower.length);
      expect(mine.chokeWaitTicksByLandmark.length, `слот ${slot}`).toBe(sample.chokeWaitTicksByLandmark.length);
    }
  });

  it('иммигрант мутирует не более чем budget.genes генами: бюджет поколения, а не «+1» малой ниши', () => {
    let widest = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const { result } = run(testContent, on, seed);
      for (let slot = 12; slot < 16; slot++) {
        const g = genomeAt(result.population, slot);
        let changed = 0;
        for (let gene = 0; gene < GENE_COUNT; gene++) if (g[gene] !== wild[gene]) changed++;
        widest = Math.max(widest, changed);
        expect(changed, `сид ${seed}, слот ${slot}`).toBeLessThanOrEqual(outbreak.genes);
      }
    }
    // Не вакуум: бюджет в самом деле расходуется до конца.
    expect(widest).toBe(outbreak.genes);
  });

  it('слоты 0…11 — прежняя элита с её оценкой; замещение идёт ПОСЛЕ потомков', () => {
    const withMeasure = run(testContent, on, 1);
    const withoutImmigrants = run(withImmigrants(0), on, 1);
    const a = withMeasure.result;
    const b = withoutImmigrants.result;
    for (let slot = 0; slot < 12; slot++) {
      expect(genomeAt(a.population, slot)).toEqual(genomeAt(withMeasure.pop, slot));
      expect(a.fitness[slot].value).toBe(10_000 - slot);
    }
    // Потомки рождены до иммигрантов: геномы слотов 16…63 те же, что при нуле иммигрантов.
    for (let slot = 16; slot < 64; slot++) {
      expect(Array.from(genomeAt(a.population, slot)), `слот ${slot}`).toEqual(
        Array.from(genomeAt(b.population, slot)),
      );
    }
    // А без иммигрантов места 12…15 остались элитой.
    for (let slot = 12; slot < 16; slot++) expect(b.fitness[slot].value).toBe(10_000 - slot);
  });

  it('потомки заменённой элиты получают parentIndex −1 и пустой журнал; потомки уцелевших — прежние', () => {
    const { result } = run(testContent, on, 1);
    const next = result.population;
    for (let slot = 16; slot < 64; slot++) {
      const parent = Math.trunc((slot - 16) / 3);
      const journal = Array.from(next.mutatedGenes.subarray(slot * 3, slot * 3 + 3));
      if (parent >= 12) {
        expect(next.parentIndex[slot], `слот ${slot}`).toBe(-1);
        expect(journal, `слот ${slot}`).toEqual([-1, -1, -1]);
      } else {
        expect(next.parentIndex[slot], `слот ${slot}`).toBe(parent);
        expect(
          journal.some((gene) => gene >= 0),
          `слот ${slot}`,
        ).toBe(true);
      }
    }
  });

  it('иммигрант проходит нормализацию мутации: при пределе стоимости дикого типа ни один его не превышает', () => {
    // Иммигрант строится от слота с диким типом, отличного от целевого. Построй его мутацией «слот в слот»
    // — база и потомок одна память, сертификат нормализации нулевой, и пределы не проверяются: на
    // `maxCost` дикого типа это давало бы превышение у каждого четвёртого иммигранта.
    const tight = { ...limits, maxCost: creatureCost(testContent, wild) };
    for (let seed = 1; seed <= 20; seed++) {
      const { result } = run(testContent, on, seed, tight);
      for (let slot = 12; slot < 16; slot++) {
        expect(
          creatureCost(testContent, genomeAt(result.population, slot)),
          `сид ${seed}, слот ${slot}`,
        ).toBeLessThanOrEqual(tight.maxCost);
      }
    }
  });

  it('число иммигрантов — ручка: два заменяют слоты 14 и 15, ноль не заменяет никого', () => {
    const two = run(withImmigrants(2), on, 1).result;
    expect([12, 13, 14, 15].map((slot) => two.fitness[slot].value)).toEqual([
      10_000 - 12,
      10_000 - 13,
      UNEVALUATED,
      UNEVALUATED,
    ]);
    const none = run(withImmigrants(0), on, 1).result;
    expect(none.fitness.every((f, slot) => slot >= 16 || f.value >= 0)).toBe(true);
  });

  it('при выключенных мерах замещения нет: все потомки хранят своего родителя', () => {
    const { result } = run(testContent, emptyDiversity(), 1);
    for (let slot = 0; slot < 16; slot++) expect(result.fitness[slot].value).toBe(10_000 - slot);
    for (let slot = 16; slot < 64; slot++)
      expect(result.population.parentIndex[slot]).toBe(Math.trunc((slot - 16) / 3));
  });
});
