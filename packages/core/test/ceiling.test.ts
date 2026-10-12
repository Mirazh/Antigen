/**
 * T-0.8.2 · потолок адаптации в нормализации мутации (GDD §7.5 правило 8, §8.15; D17, D203, D221, D224).
 *
 * Правило 8 C5: сумма нормированных отклонений генома от дикого типа, `Σ|v_i − d_i| / range_i`, не
 * выше `ceiling(w) = ceilingA + ceilingB × w` (максимум `ceilingMaxPermille`), где `w` — ЗАВЕРШЁННАЯ
 * волна (D202). До T-0.8.2 его применяла только полная нормализация, а мутация потомка шла мимо:
 * `RULE_ORDER_MUTATION` держал `[2, 3, 7]`. Здесь проверяется то, ради чего правило нужно, — штамм
 * не может «взорваться», как бы ни шёл отбор, — и то, как правило ведёт себя на границах D203.
 *
 * **Что именно проверяется и почему именно так.**
 *
 * 1. **Тест на 1 000 поколений** — критерий карточки и строка плана T-0.8. `evolve` гонится от
 *    популяции, рождённой оператором из дикого типа, с приспособленностью из `rng` вместо
 *    `simulateWave`: потолок не зависит от отбора, а прогон на симуляции в тест не влезает. Лимиты
 *    ставит `generationLimits(tuning, w, budget)` — той же функцией, которой их строит конвейер, —
 *    а число потолка читается через `ceiling(tuning, w)`: пара 1,75 и 4,0 верна только при
 *    `ceilingB` = 0,15, а §8.18 объявляет его ручкой с диапазоном, которую двигает T-0.8.7.
 * 2. **Потолок связывает.** Одно «не больше» зеленеет и у нормализации, которая сбрасывает всё в дикий
 *    тип, поэтому вторая линия идёт под давлением, награждающим отклонение: максимум обязан сесть на
 *    потолок завершённой волны, а не на потолок следующей — оба конца зажаты.
 * 3. **Границы D203.** Нарушение, принесённое родителем, не лечится сбросом в дикий тип: потомок
 *    равен родителю. Не мутировавшие гены не правятся, как бы ни велик был их вклад. Потолок
 *    читается из входа `limits` (D202), а не из номера волны.
 *
 * Режим детерминизма §17.2 действует и здесь: `test/**` подчиняется тем же запретам, что исходник.
 */
import { describe, expect, it } from 'vitest';

import { GENE_COUNT } from '../src/content/biome';
import { emptyDiversity } from '../src/evolve/diversity';
import { evolve } from '../src/evolve/evolve';
import type { Fitness } from '../src/evolve/fitness';
import { generationLimits } from '../src/evolve/generation';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, initialPopulation } from '../src/evolve/population';
import { GENE, genomeAt, wildTypeGenome } from '../src/genome/genome';
import type { GenomeLimits } from '../src/genome/normalize';
import { ceiling, deviationSumPermille, normalizeMutation } from '../src/genome/normalize';
import type { Rng } from '../src/rng/sfc32';
import { stream } from '../src/rng/sfc32';
import { emptyTelemetry } from '../src/sim/telemetry';

import { testBiome, testContent, testLayout } from './fixtures/wave';

const content = testContent;
const tuning = content.tuning;

/** Сколько поколений гонит критерий карточки. */
const GENERATIONS = 1000;

/** Сид линии: любое целое, лишь бы одно на файл. */
const SEED = 20261009;

/**
 * Потолок теста с тысячей поколений: в одиночку он идёт секунды, но полный `pnpm test` гоняет пакеты
 * параллельно, и умолчание Vitest в 5 с краснеет на исправном коде.
 */
const HEAVY_MS = 60_000;

/**
 * Допуск «села на потолок»: сумма считается по генам с усечением каждого слагаемого, а починка
 * D203 усекает дельту, поэтому итог может оказаться ниже потолка на единицы промилле, но не на
 * десятки. Число выбрано по прогону и закреплено вместе с проверкой, что оно мало против шага
 * потолка за волну (`ceilingB`): иначе допуск съел бы различие между волнами.
 */
const TRUNC_SLACK = 20;

/** Замороженные гены прототипа: фаза контента плюс запертое биомом (§7.7) — гены не из списка индексов. */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (content.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций «Вспышки»: сложность фазы 0 передаётся явно (D213). */
function budget(): MutationBudget {
  return budgetFromTuning(tuning, 'outbreak', protoLockedGenes());
}

/** Пустая телеметрия расстановки фикстуры: `evolve` берёт из неё длины для записей «не оценён» (D208). */
const TELEMETRY = emptyTelemetry(testLayout(), testBiome);

/** Приспособленность из значений: остальные слагаемые `evolve` не читает. */
function fitnessOf(values: readonly number[]): Fitness[] {
  return values.map((value) => ({
    value,
    coreDamage: 0,
    progress: 0,
    lifetime: 0,
    absorbed: 0,
    penalty: 0,
    telemetry: TELEMETRY,
  }));
}

/**
 * μ лучших слотов по значению, при равных — меньший слот (§17.2: сортировка со вторичным ключом).
 * Отбор здесь — оснастка: потолку важно предложение эволюции, а не то, кто его породил.
 */
function topSlots(fitness: readonly Fitness[], mu: number): Int16Array {
  const order = fitness.map((_, slot) => slot).sort((a, b) => fitness[b].value - fitness[a].value || a - b);
  return Int16Array.from(order.slice(0, mu));
}

/** Наибольшая сумма отклонений среди всех слотов популяции. */
function maxDeviation(population: Population): number {
  let most = 0;
  for (let slot = 0; slot < population.size; slot++) {
    most = Math.max(most, deviationSumPermille(content, genomeAt(population, slot)));
  }
  return most;
}

/** Как оснастка выбирает приспособленность. */
type Pressure = 'random' | 'deviation';

/**
 * Линия из `generations` поколений на ограничениях ЗАВЕРШЁННОЙ волны `completedWave`.
 *
 * `random` — значения из `rng`, ровно как в карточке; `deviation` — приспособленность равна сумме
 * отклонений генома, то есть отбор тянет штамм к потолку изо всех сил.
 *
 * @returns наибольшая сумма отклонений за всю линию и последняя популяция
 */
function runLine(completedWave: number, pressure: Pressure, generations: number = GENERATIONS) {
  const mutationBudget = budget();
  const limits = generationLimits(tuning, completedWave, mutationBudget);
  let population = initialPopulation(content, mutationBudget, limits, stream(SEED, 'evo', 0));
  const evo = stream(SEED, 'evo', 1);
  const fit: Rng = stream(SEED, 'fit', completedWave);
  let most = maxDeviation(population);
  for (let generation = 0; generation < generations; generation++) {
    const values: number[] = [];
    for (let slot = 0; slot < population.size; slot++) {
      values.push(
        pressure === 'random'
          ? fit.int(10_000)
          : // Значение — целое 0…10000 (D91); сумма отклонений на нём не упирается в клампы.
            Math.min(10_000, deviationSumPermille(content, genomeAt(population, slot))),
      );
    }
    const fitness = fitnessOf(values);
    const elite = topSlots(fitness, population.eliteCount);
    population = evolve(content, population, fitness, elite, mutationBudget, limits, evo, emptyDiversity()).population;
    most = Math.max(most, maxDeviation(population));
  }
  return { most, population, limits };
}

describe('T-0.8.2 · потолок адаптации держит штамм при любом отборе', () => {
  it(
    'сумма нормированных отклонений любого генома ≤ 1,75 на волне 5 и ≤ 4,0 на волне 20 (тест на 1 000 поколений)',
    () => {
      // Имя перенесено из критерия плана дословно; числа 1,75 и 4,0 верны при `ceilingB` = 0,15, а сам
      // тест считает потолок через `ceiling(tuning, w)`: калибровка T-0.8.7 двигает ручку (§8.18).
      for (const wave of [5, 20]) {
        const { most, limits } = runLine(wave, 'random');
        const allowed = ceiling(tuning, wave);
        expect(limits.ceilingPermille, `потолок линии волны ${wave} — от ЗАВЕРШЁННОЙ волны (D202)`).toBe(allowed);
        expect(most, `волна ${wave}: наибольшая сумма отклонений за ${GENERATIONS} поколений`).toBeLessThanOrEqual(
          allowed,
        );
      }
    },
    HEAVY_MS,
  );

  it(
    'потолок связывает, а не просто не нарушается: под отбором на отклонение максимум садится на потолок завершённой волны',
    () => {
      // «Не больше потолка» верно и у нормализации, которая сбрасывает каждого потомка в дикий тип.
      // Отбор, награждающий отклонение, гонит штамм к потолку: максимум обязан до него дойти — в
      // пределах шага усечения `trunc` по генам, — но не перешагнуть его.
      for (const wave of [5, 20]) {
        const { most } = runLine(wave, 'deviation', 400);
        const allowed = ceiling(tuning, wave);
        expect(most, `волна ${wave}: не выше потолка`).toBeLessThanOrEqual(allowed);
        expect(most, `волна ${wave}: потолок достигнут`).toBeGreaterThan(allowed - TRUNC_SLACK);
        expect(TRUNC_SLACK, 'допуск мал против шага потолка за волну').toBeLessThan(tuning.evolution.ceilingB);
        // Потолок следующей волны выше: тот, кто считал бы его, не уложился бы в границу выше.
        expect(ceiling(tuning, wave + 1)).toBeGreaterThan(allowed);
      }
    },
    HEAVY_MS,
  );
});

describe('T-0.8.2 · границы D203 нормализации мутации с правилом 8', () => {
  /** Потолок 1000 ‰ — волна 0; предел стоимости снят, чтобы правило 7 не вмешивалось. */
  const TIGHT: GenomeLimits = {
    ceilingPermille: ceiling(tuning, 0),
    maxCost: 1000,
    amplitudePermille: tuning.difficulty.outbreak.mutationAmplitudePermille,
  };

  /** Тот же вход, но потолок следующей волны. */
  const LOOSER: GenomeLimits = { ...TIGHT, ceilingPermille: ceiling(tuning, 5) };

  /** Популяция из двух слотов: родитель — слот 0, потомок — слот 1 (копия родителя до мутации). */
  function pair(parent: Int32Array, mutations: readonly (readonly [number, number])[]) {
    const genomes = new Int32Array(2 * GENE_COUNT);
    genomes.set(parent, 0);
    genomes.set(parent, GENE_COUNT);
    const mutated = new Int8Array(3).fill(-1);
    mutations.forEach(([gene, value], k) => {
      genomes[GENE_COUNT + gene] = value;
      mutated[k] = gene;
    });
    const pop = { genomes };
    return { pop, parent: genomeAt(pop, 0), child: genomeAt(pop, 1), mutated };
  }

  /** Дикий тип с правками хранимых значений. */
  function genomeWith(edits: readonly (readonly [number, number])[]): Int32Array {
    const g = wildTypeGenome(content);
    for (const [gene, value] of edits) g[gene] = value;
    return g;
  }

  it('мутация, выводящая за потолок, сокращается до потолка: наибольший вклад — первым', () => {
    // `speed` 2000 (+1000) даёт 714 ‰, `hp` 4000 (+3000) — 857 ‰: вместе 1571 при потолке 1000.
    // Больший вклад у `hp`: база без него 714, запас 286, `trunc(3000 × 286 / 857)` = 1001.
    const { pop, child, mutated } = pair(wildTypeGenome(content), [
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    expect(deviationSumPermille(content, child)).toBe(1571);

    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);

    expect(child[GENE.speed]).toBe(2000);
    expect(child[GENE.hp]).toBe(2001);
    expect(deviationSumPermille(content, child)).toBe(1000);
  });

  it('первым урезается ген с наибольшим ВКЛАДОМ, а не с наибольшей |дельтой| (D221)', () => {
    // `speed` +1000 даёт 714 ‰, `group_size` +6 — 857 ‰. По величине дельты в единицах хранения
    // первым был бы `speed` (1000 против 6), по вкладу в нарушение — `group_size`. Единицы хранения у
    // генов разные, поэтому правило ранжирует вклад (D221). Сумма 1571 при потолке 1000: база без
    // `group_size` 714, запас 286, `trunc(6 × 286 / 857)` = 2 — группа садится на 4 (285 ‰), и сумма
    // ровно 999; скорость не тронута.
    const { pop, child, mutated } = pair(wildTypeGenome(content), [
      [GENE.speed, 2000],
      [GENE.group_size, 8],
    ]);
    expect(deviationSumPermille(content, child)).toBe(1571);

    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);

    expect(child[GENE.speed]).toBe(2000);
    expect(child[GENE.group_size]).toBe(4);
    expect(deviationSumPermille(content, child)).toBe(999);
  });

  it('потолок читается из входа limits, а не из номера волны (D202)', () => {
    const wild = wildTypeGenome(content);
    const loose = pair(wild, [
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    normalizeMutation(content, loose.pop, 1, 0, loose.mutated, LOOSER);
    // При потолке 1750 тот же потомок нетронут: 1571 в него укладывается.
    expect(loose.child[GENE.hp]).toBe(4000);
    expect(deviationSumPermille(content, loose.child)).toBe(1571);

    const tight = pair(wild, [
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    normalizeMutation(content, tight.pop, 1, 0, tight.mutated, TIGHT);
    expect(tight.child[GENE.hp]).toBe(2001);
  });

  it('нарушение принёс родитель: потомок равен родителю, а не дикому типу (D203)', () => {
    // Родитель уже за потолком (1571 при 1000): так бывает у импортированного генома или реплея
    // чужой версии. Мутация `size` его усугубляет, и запас отрицателен — дельта обнуляется. Ген
    // возвращается к родителю, дикий тип нормализации мутации недоступен.
    const parent = genomeWith([
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    const { pop, child, mutated } = pair(parent, [[GENE.size, 1300]]);
    expect(deviationSumPermille(content, child), 'мутация усугубляет: 1571 + 230').toBe(1801);

    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);

    expect(Array.from(child)).toEqual(Array.from(parent));
    expect(deviationSumPermille(content, child)).toBe(1571);
  });

  it('мутация, смягчающая нарушение родителя, потомка не портит, но и нарушение не лечит', () => {
    // Родитель за потолком, мутация `hp` 4000 → 3500 отклонение уменьшает (857 → 714 ‰), всё равно
    // 1428 > 1000. Чинить нечем: смягчающая мутация не усугубляет, а родитель — не правимый ген.
    // Результат — родитель: «потомок = родитель» (D203), а не дикий тип.
    const parent = genomeWith([
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    const { pop, child, mutated } = pair(parent, [[GENE.hp, 3500]]);

    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);

    expect(Array.from(child)).toEqual(Array.from(parent));
  });

  it('не мутировавшие гены не правятся, как бы велик ни был их вклад в нарушение', () => {
    // `speed` 2000 — вклад родителя (714 ‰), но мутирует `size`; скорость обязана остаться как есть.
    // `size` 2000 даёт 769 ‰: вместе 1483 при потолке 800. База без мутации 714, запас 86,
    // `trunc(1000 × 86 / 769)` = 111 — размер садится на 1111 (85 ‰), и сумма ровно 799.
    const parent = genomeWith([[GENE.speed, 2000]]);
    const { pop, child, mutated } = pair(parent, [[GENE.size, 2000]]);

    normalizeMutation(content, pop, 1, 0, mutated, { ...TIGHT, ceilingPermille: 800 });

    expect(child[GENE.speed], 'скорость не мутировала и не правится').toBe(2000);
    expect(child[GENE.size]).toBe(1111);
    expect(deviationSumPermille(content, child)).toBe(799);
  });

  it('повторная нормализация уже нормализованного потомка ничего не меняет', () => {
    const { pop, child, mutated } = pair(wildTypeGenome(content), [
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);
    const once = Array.from(child);
    normalizeMutation(content, pop, 1, 0, mutated, TIGHT);
    expect(Array.from(child)).toEqual(once);
  });
});
