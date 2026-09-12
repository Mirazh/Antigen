/**
 * T-0.3.4 · приспособленность и оценка популяции. Файл заводит эта карточка; T-0.3.5, T-0.3.6,
 * T-0.3.7 и T-0.3.9 его дополняют своими блоками.
 *
 * Первыми стоят два теста критерия карточки — оба названы её формулировкой дословно («оценка
 * детерминирована»), чтобы фильтр `-t` находил их обоих: побайтовое равенство двух вызовов
 * `evaluate` с одним набором сидов и нулевое значение у генома со штрафом аномалии.
 *
 * Остальное закрывает то, чего критерий не видит, а именно четыре решения владельца от 2026-09-10
 * и три «грабли» карточки:
 *
 * - **D206 — считать каждый прогон, потом усреднять.** Клампы не коммутируют с усреднением:
 *   среднее `min(1; 0,5)` и `min(1; 1,5)` равно 750 ‰, а `min(1; среднее)` — 1000 ‰. Тест
 *   воспроизводит прогоны генома сам и сравнивает значение `evaluate` со средним готовых значений;
 *   подсчёт из суммарной телеметрии дал бы другое число. Там же — одно усечение на слагаемое:
 *   `trunc(2500 × 1000 / 6000)` = 416, а через промилле — 415;
 * - **D205 — поштучный предел времени жизни.** Два результата с одинаковым сырым `sumActiveTicks`
 *   и разным `sumLifetimeCappedTicks` обязаны дать разное `lifetime`;
 * - **D207 — сценарий на каждый сид.** Вход группы разыгрывается из потока прогона, и тот же
 *   генератор продолжает работать в симуляции: тест сверяет спек, построенный вручную из сида, со
 *   спеком внутри `evaluate` (через равенство итоговой приспособленности) и показывает, что второй
 *   генератор с тем же сидом дал бы другой результат. На рабочем пути то же свойство держится
 *   хэшем прогона `evalRun` — той самой функции, которой `evaluateIter` гоняет каждый прогон:
 *   `Fitness[]` подмену потока не показывает вовсе (хэш оценка выбрасывает, а тик из потока в фазе
 *   0 не тянет), и без этого теста запрет D207 не был бы закрыт ничем, кроме примера;
 * - **D98 и D217 — порядок и делитель состава.** Входы назначаются группам в порядке массива, а
 *   задержки считаются уже ПО НАЗНАЧЕННЫМ входам и по группам своего входа. Оба свойства требуют
 *   собственных проверок: розыгрыши записаны наперёд (`scriptedRng`), иначе перестановка двух
 *   вызовов в сценарии оценки не видна, а делитель интервала при штатных 600 тиках прячется под
 *   клампом — 30 тиков выходит и на группах входа, и на группах всей волны, — поэтому он
 *   проверяется укороченной ручкой `spawnInterval.total`;
 * - **D208 — инвариант `runs = геномы × сиды`.** Проверяется отказом, а не комментарием;
 * - **грабля D91** — штраф не вычитается второй раз: `value` уже с ним, `penalty` только дублирует;
 * - **грабля §8.6** — поток `rng.compose` в оценке не участвует: входы берутся из сида прогона,
 *   поэтому два разных сида дают разные назначения входов при одной и той же популяции.
 *
 * Отдельно стоят пять проверок на то, что в фазе 0 не всплывает само собой и потому проходит мимо
 * критерия карточки: веса слагаемых читаются из ручек `fitnessWeights`, а не вписаны в формулу
 * (§18.5); кламп `min(1, …)` ограниченных слагаемых и верхняя граница шкалы достигаются только
 * собранным руками `WaveResult`; порог штрафа «застрял» задевается ровно на 200 ‰ группой из пяти;
 * бюджет оценки считается от целевой волны — а увидеть это можно лишь там, где минимум D30 уже не
 * действует (волна 6); правило «аномалия любого прогона обнуляет оценку» требует расстановки, где
 * штраф зависит от разыгранного входа. Их эталоны — те же документы, не вывод самого кода.
 *
 * Эталоны выписаны числами и посчитаны по документам вручную (режим ядра §17.2 действует и на
 * `test/**`). Числа взяты из `tuning.json` через §8.5 и §8.6: веса 4500 / 2500 / 1500 / 1500,
 * штрафы 3000 / 3000, `T_norm` 1200 у `bloodstream`, минимум бюджета оценки 60, `B(w) = 100 + 25w
 * + 2w²`, стоимость дикого типа 10, его HP 40 и `group_size` 2.
 */
import { describe, expect, it } from 'vitest';

import type { BiomeData } from '../src/content/biome';
import { GENE_COUNT } from '../src/content/biome';
import type { ContentIndex, Tuning } from '../src/content/index';
import { biomass } from '../src/compose/biomass';
import { assignDelays, assignEntrances } from '../src/compose/compose';
import type { EvalBudget } from '../src/evolve/evaluate';
import {
  evalBiomass,
  evalMaxCost,
  evalRun,
  evalSeeds,
  evaluate,
  evaluateIter,
  homogeneousGroup,
} from '../src/evolve/evaluate';
import type { Fitness } from '../src/evolve/fitness';
import { fitnessScale, scoreFitness } from '../src/evolve/fitness';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, emptyPopulation, initialPopulation } from '../src/evolve/population';
import type { Genome } from '../src/genome/genome';
import { GENE, genomeAt, toStorage, wildTypeGenome } from '../src/genome/genome';
import type { GenomeLimits } from '../src/genome/normalize';
import { ceiling } from '../src/genome/normalize';
import { creatureCost } from '../src/genome/phenotype';
import { hash64lite } from '../src/hash/fnv';
import type { Rng } from '../src/rng/sfc32';
import { Sfc32, splitmix32, stream, streamSeed } from '../src/rng/sfc32';
import type { BarrierInstance, Layout } from '../src/sim/layout';
import type { WaveResult } from '../src/sim/simulate';
import { simulateWave, simulateWaveOnStream } from '../src/sim/simulate';
import type { GroupTelemetry } from '../src/sim/telemetry';
import { emptyTelemetry, lifetimeNormTicks } from '../src/sim/telemetry';
import type { WaveGroup } from '../src/sim/wave-spec';

import { testBiome, testContent, testLayout } from './fixtures/wave';

/** Сид забега тестов: любое целое, лишь бы одно на весь файл — от него считаются оценочные сиды. */
const MASTER_SEED = 20260910;

/** Завершённая волна конвейера поколения; целевая — следующая (D202). */
const COMPLETED_WAVE = 1;

/** Целевая волна оценки `w + 1` (§8.6, D202): против её бюджета оценивается потомство. */
const TARGET_WAVE = COMPLETED_WAVE + 1;

/** Номер поколения стартовой популяции (§8.4): у боевой волны `generation = 0`, у оценки ≥ 1. */
const GENERATION = 1;

/** `T_norm` биома фикстуры — половина потолка волны `bloodstream` (§8.5). */
const T_NORM = 1200;

/**
 * Замороженные гены прототипа: всё, что не открыто фазой контента, плюс запертое биомом (§7.7).
 * Собирается из данных, а не списком индексов: `resolveBudget` (T-0.8.1) соберёт ровно это.
 */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций «Вспышки» — сложность фазы 0 передаётся явно (D213). */
function testBudget(): MutationBudget {
  return budgetFromTuning(testContent.tuning, 'outbreak', protoLockedGenes());
}

/** Ограничения нормализации: потолок адаптации от завершённой волны, предел стоимости от целевой (D202). */
function testLimits(): GenomeLimits {
  return {
    ceilingPermille: ceiling(testContent.tuning, COMPLETED_WAVE),
    maxCost: evalMaxCost(testContent.tuning, TARGET_WAVE),
  };
}

/** Стартовая популяция 64 геномов на потоке `rng.evo` поколения (§8.4). */
function testPopulation(): Population {
  return initialPopulation(testContent, testBudget(), testLimits(), stream(MASTER_SEED, 'evo', GENERATION));
}

/** Популяция из 64 копий дикого типа: нужна там, где важна не разница геномов, а сама оценка. */
function wildTypePopulation(): Population {
  const pop = emptyPopulation(GENERATION);
  const wild = wildTypeGenome(testContent);
  for (let slot = 0; slot < pop.size; slot++) pop.genomes.set(wild, slot * GENE_COUNT);
  return pop;
}

/** Бюджет оценки на `count` сидов; инвариант D208 считается здесь же, а не пишется числом. */
function testEvalBudget(pop: Population, count: number, wave: number = TARGET_WAVE): EvalBudget {
  const seeds = evalSeeds(MASTER_SEED, wave, GENERATION, count);
  return { runs: pop.size * seeds.length, seeds, only: 'all' };
}

/**
 * Индекс входа биома с маршрутным тегом `tag` — та же связка «A = тег 1, B = тег 2», которую C5
 * строка 6 и C3 задают для `path_preference`.
 *
 * Считается тестом самостоятельно и из данных: эталон, взятый у проверяемой функции, не проверял бы
 * ничего, а эталон, записанный числом, сломался бы вместе с порядком входов в `biomes.json` — то
 * есть ровно там, где и должен держать.
 */
function entranceWithRouteTag(biome: BiomeData, tag: number): number {
  for (let i = 0; i < biome.spawns.length; i++) {
    const spawn = biome.spawns[i];
    if (biome.routeTag[spawn.y * biome.width + spawn.x] === tag) return i;
  }
  throw new Error(`фикстура: у биома «${biome.id}» нет входа с маршрутным тегом ${tag}`);
}

/** Розыгрыш-заглушка с наперёд заданным `permille()`: граница розыгрыша проверяется точным числом. */
function fixedRng(permille: number): Rng {
  return { int: () => 0, permille: () => permille, chance: () => false };
}

/**
 * Розыгрыш по наперёд записанному списку `permille()`: вход каждой группы известен до вызова, а
 * значит в результате читается и порядок обхода групп, и то, что задержки считались уже по
 * назначенным входам.
 *
 * Список исчерпан — отказ, а не молчаливый ноль: лишний розыгрыш сдвинул бы всё последующее
 * поколение (D79), и тест обязан это видеть. `int()` и `chance()` отказывают по той же причине:
 * назначение входов тратит ровно один `permille()` на группу и ничего больше.
 */
function scriptedRng(permilles: readonly number[]): Rng {
  let at = 0;
  const refuse = (name: string): never => {
    throw new Error(`scriptedRng: назначение входов не разыгрывает ${name}() (C5, строка 6)`);
  };
  return {
    int: (): number => refuse('int'),
    permille: (): number => {
      if (at >= permilles.length) {
        throw new Error(`scriptedRng: розыгрыш ${at + 1} сверх списка из ${permilles.length} (D79)`);
      }
      return permilles[at++];
    },
    chance: (): boolean => refuse('chance'),
  };
}

/** Расстановка без единой башни: против неё утекает вся волна (P-C — оценка меряет оборону). */
function emptyLayout(): Layout {
  return { biome: testBiome.id, towers: [], barriers: [], zones: [] };
}

/**
 * Расстановка, у которой ядро обнесено барьерами со всех шести проходимых сторон: волна доигрывает
 * до потолка, существа не гибнут и не утекают.
 *
 * Правило «нельзя перекрыть путь» (§5.2) она нарушает, и в игре её построить нельзя — но `Layout`
 * фикстуры собирается не `applyBuildAction`, а руками, и другой достижимой в фазе 0 расстановки со
 * штрафом «выжившие на потолке» нет: дикий тип доходит до ядра за полтысячи тиков при любой
 * обороне. Клетки — соседи четырёх клеток ядра `(21…22, 7…8)` карты `bloodstream` §5.4.
 */
function sealedCoreLayout(): Layout {
  const cells: readonly (readonly [number, number])[] = [
    [20, 6],
    [20, 7],
    [20, 8],
    [20, 9],
    [21, 6],
    [21, 9],
  ];
  return {
    biome: testBiome.id,
    towers: [],
    barriers: cells.map(([x, y], id) => ({ id, x, y, hp: BARRIER_HP, a: 0, b: 0 }) as BarrierInstance),
    zones: [],
  };
}

/**
 * Расстановка, у которой южный вход отрезан от поля одним барьером: клетка `(1, 13)` — его
 * единственная проходимая соседка (§5.4, ряды 12 и 14 у `bloodstream` — стена).
 *
 * Что она даёт тесту: асимметрию по входам. Группа, вышедшая с юга, стоит на месте до потолка
 * волны (прогресса нет, живы все), группа с севера доходит до ядра и утекает — значит выпадет
 * штраф «выжившие на потолке» или нет, решает розыгрыш входа, то есть сид прогона. Другой
 * достижимой в фазе 0 разницы между прогонами одного генома нет вовсе: тик из потока не тянет.
 *
 * Правило «нельзя перекрыть путь» (§5.2) она, как и `sealedCoreLayout`, нарушает — и по той же
 * причине: `Layout` фикстуры собирается руками, а не `applyBuildAction`.
 */
function trappedSouthLayout(): Layout {
  return {
    biome: testBiome.id,
    towers: [],
    barriers: [{ id: 0, x: 1, y: 13, hp: BARRIER_HP, a: 0, b: 0 } as BarrierInstance],
    zones: [],
  };
}

/** HP барьера ветки A уровня 0 (§17.5: 400 / 800 / 1600). Фикстуре важно только то, что оно > 0. */
const BARRIER_HP = 400;

/**
 * Итог волны, собранный вручную: слагаемые §8.5 берутся из `total`, а урон ядру — из самого
 * результата (D206), поэтому проверять формулу можно, не гоняя симуляцию.
 */
function fakeResult(coreDamage: number, total: Partial<GroupTelemetry>, layout: Layout = testLayout()): WaveResult {
  const tel = emptyTelemetry(layout, testBiome);
  Object.assign(tel, total);
  return {
    hash: '0000000000000000',
    ticks: 0,
    leakedBiomass: 0,
    spawnedBiomass: 0,
    coreDamage,
    killed: 0,
    leaked: 0,
    survived: 0,
    deathHeat: new Int32Array(0),
    leakHeat: new Int32Array(0),
    telemetry: [tel],
    total: tel,
    events: new Int32Array(0),
  };
}

/**
 * Копия индекса контента с подменённой веткой ручек: ядро читает числа только из неё (§18.5).
 *
 * Копия — через JSON, а не `structuredClone`: `Tuning` — это чистые числа и записи, а глобалов
 * среды тест ядра не знает так же, как исходник (§17.1, §17.2).
 */
function contentWithTuning(patch: (t: Tuning) => void): ContentIndex {
  const tuning = JSON.parse(JSON.stringify(testContent.tuning)) as Tuning;
  patch(tuning);
  return { ...testContent, tuning };
}

/** Все ли числа списка различны — замена `Set`, обход которого режим ядра запрещает (§17.2). */
function allDistinct(values: readonly number[]): boolean {
  for (let i = 0; i < values.length; i++) {
    for (let j = i + 1; j < values.length; j++) if (values[i] === values[j]) return false;
  }
  return true;
}

/**
 * Плоская запись `Fitness[]` для побайтового сравнения: шесть чисел записи и все 26 полей её
 * телеметрии в порядке объявления C6. Именно порядок и делает сравнение побайтовым — перестановка
 * полей даёт другую строку хэша.
 */
function flatFitness(list: readonly Fitness[]): Int32Array {
  const out: number[] = [];
  for (const f of list) {
    out.push(f.value, f.coreDamage, f.progress, f.lifetime, f.absorbed, f.penalty);
    const t = f.telemetry;
    for (const array of [
      t.deathsByTower,
      t.leakByRoute,
      t.damageByType,
      t.damageByTower,
      t.zoneTicksByTower,
      t.hitsByTower,
      t.hitByTowerSurvived,
      t.shotsByTower,
      t.shotsAtDecoyByTower,
      t.retargetsByTower,
      t.cloakedTicksByTower,
      t.towerDamageByTower,
      t.chokeWaitTicksByLandmark,
    ]) {
      for (let i = 0; i < array.length; i++) out.push(array[i]);
    }
    out.push(
      t.healedHp,
      t.fragmentsSpawned,
      t.sporesHatched,
      t.undergroundTicks,
      t.burrowCount,
      t.idleTicks,
      t.stuck,
      t.survivedAtCap,
      t.count,
      t.damageTaken,
      t.sumActiveTicks,
      t.sumMaxPathFracPermille,
      t.sumLifetimeCappedTicks,
    );
  }
  return Int32Array.from(out);
}

describe('T-0.3.4 · приспособленность и оценка популяции', () => {
  it('оценка детерминирована: два вызова evaluate с одним набором сидов дают побайтово равные Fitness[]', () => {
    const layout = testLayout();
    const pop = testPopulation();
    const budget = testEvalBudget(pop, testContent.tuning.evolution.seedsPerGenome);

    const first = evaluate(testContent, pop, layout, TARGET_WAVE, budget);
    const second = evaluate(testContent, pop, layout, TARGET_WAVE, budget);

    expect(first).toHaveLength(pop.size);
    expect(hash64lite(flatFitness(first))).toBe(hash64lite(flatFitness(second)));
    expect(second).toEqual(first);
    // Оценка не пустая: иначе равенство держалось бы на нулях.
    expect(first.some((f) => f.value > 0)).toBe(true);
  });

  it('оценка детерминирована: геном со штрафом аномалии получает нулевое значение', () => {
    const genome = wildTypeGenome(testContent);
    const n = 6;
    // Единственный путь перешагнуть 10000 — переполнение `progress`: три остальных слагаемых
    // зажаты `min(…)`. Ровно это и есть детектор 6 §8.15 («сумма слагаемых до штрафа > 10000»).
    const overflow = scoreFitness(testContent, fakeResult(0, { sumMaxPathFracPermille: 30_000 }), genome, n, T_NORM);

    expect(overflow.penalty).toBeGreaterThanOrEqual(10_000);
    expect(overflow.value).toBe(0);

    // Без переполнения тот же геном и тот же прогон дают положительное значение — то есть ноль
    // выше пришёл от штрафа, а не от пустого результата.
    const sane = scoreFitness(testContent, fakeResult(0, { sumMaxPathFracPermille: 3000 }), genome, n, T_NORM);
    expect(sane.penalty).toBe(0);
    expect(sane.value).toBe(1250);
  });

  it('scoreFitness считает четыре слагаемых §8.5 с одним усечением на слагаемое', () => {
    const genome = wildTypeGenome(testContent);
    const n = 6; // знаменатели: 6 × 10 = 60, 6 × 1000 = 6000, 6 × 1200 = 7200, 6 × 40 × 2 = 480
    const f = scoreFitness(
      testContent,
      fakeResult(20, { sumMaxPathFracPermille: 3000, sumLifetimeCappedTicks: 1800, damageTaken: 120 }),
      genome,
      n,
      T_NORM,
    );

    // 4500 × 20 / 60 = 1500; 2500 × 3000 / 6000 = 1250; 1500 × 1800 / 7200 = 375;
    // 1500 × 120 / 480 = 375. Сумма 3500, штрафов нет.
    expect(f.value).toBe(3500);
    expect(f.penalty).toBe(0);
    // Компоненты D92 — те же доли в промилле, посчитанные отдельно для отчёта.
    expect([f.coreDamage, f.progress, f.lifetime, f.absorbed]).toEqual([333, 500, 250, 250]);
  });

  it('веса слагаемых берутся из ручек fitnessWeights, а не вписаны в формулу (§18.5)', () => {
    const genome = wildTypeGenome(testContent);
    // Тот же прогон, что в тесте четырёх слагаемых: числители 20 / 3000 / 1800 / 120 при n = 6.
    const run = (): WaveResult =>
      fakeResult(20, { sumMaxPathFracPermille: 3000, sumLifetimeCappedTicks: 1800, damageTaken: 120 });
    const reweighted = contentWithTuning((t) => {
      t.fitnessWeights.coreDamage = 1000;
      t.fitnessWeights.progress = 5000;
      t.fitnessWeights.lifetime = 2000;
      t.fitnessWeights.absorbed = 2000;
    });

    // 4500 / 2500 / 1500 / 1500 дают 1500 + 1250 + 375 + 375 = 3500 (тест выше),
    // 1000 / 5000 / 2000 / 2000 — 333 + 2500 + 500 + 500 = 3833. Каждая из четырёх ручек двигает
    // своё слагаемое, поэтому литерал на месте любой из них красит этот тест.
    expect(scoreFitness(testContent, run(), genome, 6, T_NORM).value).toBe(3500);
    const f = scoreFitness(reweighted, run(), genome, 6, T_NORM);
    expect(f.value).toBe(3833);
    // Компоненты D92 — доли в промилле, от весов они не зависят вовсе.
    expect([f.coreDamage, f.progress, f.lifetime, f.absorbed]).toEqual([333, 500, 250, 250]);
  });

  it('ограниченное слагаемое не перерастает свой вес, а значение — верхнюю границу шкалы (§8.5)', () => {
    const genome = wildTypeGenome(testContent);
    // Числители выше знаменателей у обоих ограниченных слагаемых: урон ядру 100 при пределе
    // 6 × 10 = 60, поглощено 1000 при 6 × 40 × 2 = 480. В штатном прогоне фазы 0 так не бывает
    // (существо утекает не больше раза), поэтому кламп `min(1, …)` проверяется только собранным
    // руками результатом — и без него эти два слагаемых дали бы 7500 и 3125, сумма перерастает
    // шкалу, и вместо максимума получилась бы аномалия, то есть ноль.
    const maxed = fakeResult(100, {
      sumMaxPathFracPermille: 6000, // ровно n × 1000 — предел слагаемого прогресса
      sumLifetimeCappedTicks: 7200, // ровно n × T_norm — предел слагаемого времени жизни
      damageTaken: 1000,
    });
    const f = scoreFitness(testContent, maxed, genome, 6, T_NORM);

    expect(f.penalty).toBe(0);
    expect([f.coreDamage, f.progress, f.lifetime, f.absorbed]).toEqual([1000, 1000, 1000, 1000]);
    // Верхняя граница достигается ровно здесь: 4500 + 2500 + 1500 + 1500 (§8.5, D91).
    expect(f.value).toBe(10_000);

    // И граница эта — сумма весов, а не число в исходнике: вчетверо меньшие веса дают вчетверо
    // меньший максимум на том же самом прогоне.
    const light = contentWithTuning((t) => {
      t.fitnessWeights.coreDamage = 1000;
      t.fitnessWeights.progress = 1000;
      t.fitnessWeights.lifetime = 1000;
      t.fitnessWeights.absorbed = 1000;
    });
    expect(scoreFitness(light, maxed, genome, 6, T_NORM).value).toBe(4000);
  });

  it('scoreFitness усекает взвешенное слагаемое один раз, а не дважды через промилле (D206)', () => {
    const genome = wildTypeGenome(testContent);
    // 2500 × 1000 / 6000 = 416,67 → 416. Через промилле: trunc(1000 × 1000 / 6000) = 166,
    // затем trunc(2500 × 166 / 1000) = 415 — на единицу меньше.
    const f = scoreFitness(testContent, fakeResult(0, { sumMaxPathFracPermille: 1000 }), genome, 6, T_NORM);
    expect(f.value).toBe(416);
    expect(f.progress).toBe(166);
  });

  it('scoreFitness берёт время жизни с поштучным пределом, а не сырую сумму тиков (D205)', () => {
    const genome = wildTypeGenome(testContent);
    const raw = { sumActiveTicks: 7200, sumLifetimeCappedTicks: 2400 };
    const capped = { sumActiveTicks: 7200, sumLifetimeCappedTicks: 7200 };

    // Сырая сумма у обоих одна и та же — значит различить их можно только 26-м полем. Проверяются
    // обе стороны: и компонента в промилле (отчёт), и само слагаемое в `value` (отбор).
    const short = scoreFitness(testContent, fakeResult(0, raw), genome, 6, T_NORM);
    const long = scoreFitness(testContent, fakeResult(0, capped), genome, 6, T_NORM);

    expect([short.lifetime, short.value]).toEqual([333, 500]); // 1500 × 2400 / 7200
    expect([long.lifetime, long.value]).toEqual([1000, 1500]); // 1500 × 7200 / 7200
  });

  it('scoreFitness не вычитает штраф второй раз: value уже с ним, penalty только дублирует (D91)', () => {
    const genome = wildTypeGenome(testContent);
    // Штраф «застрял»: доля застрявших ≥ 20 % (§8.5). При n = 6 это два существа из шести.
    const stuck = scoreFitness(
      testContent,
      fakeResult(20, { sumMaxPathFracPermille: 3000, sumLifetimeCappedTicks: 1800, damageTaken: 120, stuck: 2 }),
      genome,
      6,
      T_NORM,
    );

    expect(stuck.penalty).toBe(3000);
    expect(stuck.value).toBe(500); // 3500 − 3000, а не 3500 − 3000 − 3000
  });

  it('штраф «застрял» включается ровно на доле 20 % существ', () => {
    const genome = wildTypeGenome(testContent);
    const at = (n: number, stuck: number): number =>
      scoreFitness(testContent, fakeResult(0, { sumMaxPathFracPermille: 3000, stuck }), genome, n, T_NORM).penalty;

    expect(at(6, 1)).toBe(0); // 1 из 6 — 166 ‰
    expect(at(6, 2)).toBe(3000); // 2 из 6 — 333 ‰
    // Саму границу группа из шести не задевает никогда, поэтому здесь стоит группа из пяти: один
    // застрявший из пяти — ровно 200 ‰, и порог включительный (§8.5: «у ≥ 20 % существ»).
    expect(at(5, 0)).toBe(0);
    expect(at(5, 1)).toBe(3000);
  });

  it('штраф «выжившие на потолке» требует обоих условий: больше половины живых и прогресс ниже половины', () => {
    const genome = wildTypeGenome(testContent);
    const at = (survivedAtCap: number, sumMaxPathFracPermille: number): number =>
      scoreFitness(testContent, fakeResult(0, { survivedAtCap, sumMaxPathFracPermille }), genome, 6, T_NORM).penalty;

    expect(at(4, 2999)).toBe(3000); // 666 ‰ живых, прогресс 499 ‰
    expect(at(3, 2999)).toBe(0); // ровно половина живых — «> 50 %» не выполнено
    expect(at(4, 3000)).toBe(0); // прогресс ровно 500 ‰ — «< 0.5» не выполнено
  });

  it('знаменатель утечки делится тем же делителем, что и урон в симуляции (D199, D206)', () => {
    const genome = wildTypeGenome(testContent);
    const halved = contentWithTuning((t) => {
      t.run.leakDamageDivisor = 2;
    });

    // Фактический урон утечки одного дикого существа — 10 при делителе 1 и 5 при делителе 2,
    // значит знаменатель 6 × 5 = 30, и тот же урон ядру даёт вдвое большую долю.
    expect(scoreFitness(testContent, fakeResult(15, {}), genome, 6, T_NORM).coreDamage).toBe(250);
    expect(scoreFitness(halved, fakeResult(15, {}), genome, 6, T_NORM).coreDamage).toBe(500);
  });

  it('scoreFitness падает на неконечном пределе времени жизни, а не считает NaN', () => {
    const genome = wildTypeGenome(testContent);
    expect(() => scoreFitness(testContent, fakeResult(0, {}), genome, 6, Number.NaN)).toThrow(/T_norm|предел/i);
  });

  it('сиды оценки берутся формулой потока rng.sim §8.13 и живут в одном месте', () => {
    const seeds = evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 4);
    expect(seeds).toHaveLength(4);
    expect(allDistinct(seeds)).toBe(true);

    // Та же формула, что у `stream()`: генератор из сида оценки обязан совпасть с потоком целиком.
    for (let j = 0; j < seeds.length; j++) {
      expect(seeds[j]).toBe(streamSeed(MASTER_SEED, 'sim', TARGET_WAVE, GENERATION, j));
      const sm = splitmix32(seeds[j]);
      const fromSeed = new Sfc32(sm(), sm(), sm(), sm());
      expect(Array.from(fromSeed.s)).toEqual(Array.from(stream(MASTER_SEED, 'sim', TARGET_WAVE, GENERATION, j).s));
    }

    // Волна, поколение и номер прогона входят в сид: иначе два поколения оценивались бы одинаково.
    expect(evalSeeds(MASTER_SEED, TARGET_WAVE + 1, GENERATION, 1)[0]).not.toBe(seeds[0]);
    expect(evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION + 1, 1)[0]).not.toBe(seeds[0]);
    expect(evalSeeds(MASTER_SEED + 1, TARGET_WAVE, GENERATION, 1)[0]).not.toBe(seeds[0]);
  });

  it('бюджет оценки — max(минимум, четверть бюджета целевой волны), предел стоимости — его половина', () => {
    const tuning = testContent.tuning;
    // B(2) = 158 → 39 < 60, работает минимум; B(5) = 275 → 68 — уже формула (D30).
    expect(biomass(tuning, 2)).toBe(158);
    expect(biomass(tuning, 5)).toBe(275);
    expect(evalBiomass(tuning, 2)).toBe(tuning.evolution.evalBudgetMin);
    expect(evalBiomass(tuning, 5)).toBe(68);
    expect(evalMaxCost(tuning, 5)).toBe(34);
  });

  it('однородная группа режется по group_size и тратит ровно n существ', () => {
    const genome = wildTypeGenome(testContent);
    const rng = stream(MASTER_SEED, 'sim', TARGET_WAVE, GENERATION, 0);
    const spec = homogeneousGroup(testContent, genome, 7, testBiome, TARGET_WAVE, rng);

    expect(spec.wave).toBe(TARGET_WAVE);
    expect(spec.fallback).toBe(false);
    // `group_size` дикого типа 2: четыре группы, последняя неполная.
    expect(spec.groups.map((g) => g.count)).toEqual([2, 2, 2, 1]);
    expect(spec.biomassBudget).toBe(7 * creatureCost(testContent, genome));
    for (const group of spec.groups) {
      expect(group.spawnIndex).toBeGreaterThanOrEqual(0);
      expect(group.spawnIndex).toBeLessThan(testBiome.spawns.length);
    }
  });

  it('сценарий оценки назначает задержки, и назначает их ПОСЛЕ входов (D207, D217)', () => {
    const genome = wildTypeGenome(testContent); // `path_preference` = 0, порог розыгрыша 500 ‰
    const entranceA = entranceWithRouteTag(testBiome, 1);
    const entranceB = entranceWithRouteTag(testBiome, 2);
    // Шесть существ по два в группе — три группы, и розыгрыши записаны наперёд: A, B, A.
    const spec = homogeneousGroup(testContent, genome, 6, testBiome, TARGET_WAVE, scriptedRng([0, 999, 0]));

    expect(spec.groups.map((g) => g.spawnIndex)).toEqual([entranceA, entranceB, entranceA]);
    // Задержки считаются по группам СВОЕГО входа (D217): на северном их две —
    // `clamp(trunc(600 / 2), 10, 30)` = 30 тиков, на южном группа одна и стоит на нуле.
    // Сценарий без `assignDelays` дал бы здесь три нуля, а порядок «сперва задержки, потом входы» —
    // 0, 30, 60: до розыгрыша все три группы числились бы на одном входе.
    expect(spec.groups.map((g) => g.delayTicks)).toEqual([0, 0, 30]);
  });

  it('вход группы разыгрывается по path_preference из потока прогона (§8.6, D207)', () => {
    const north: Genome = wildTypeGenome(testContent);
    north[GENE.path_preference] = -1000; // P(A) = 1: весь штамм идёт первым входом
    const south: Genome = wildTypeGenome(testContent);
    south[GENE.path_preference] = 1000; // P(B) = 1

    const groupsOf = (genome: Genome, seed: number): number[] =>
      homogeneousGroup(testContent, genome, 6, testBiome, TARGET_WAVE, seedRng(seed)).groups.map((g) => g.spawnIndex);

    expect(groupsOf(north, 1)).toEqual([0, 0, 0]);
    expect(groupsOf(south, 1)).toEqual([1, 1, 1]);

    // У дикого типа `path_preference` = 0, значит вход решает розыгрыш, а розыгрыш — сид прогона.
    const wild = wildTypeGenome(testContent);
    const a = groupsOf(wild, 1);
    const b = groupsOf(wild, 2);
    expect(a).toEqual(groupsOf(wild, 1));
    expect(a).not.toEqual(b);
  });

  it('вход A и вход B различаются маршрутным тегом, а не порядком в biome.spawns (C3, C5 строка 6)', () => {
    const north: Genome = wildTypeGenome(testContent);
    north[GENE.path_preference] = -1000; // P(A) = 1: строка 6 C5 обещает «север/A», то есть тег 1

    const drawnEntrance = (biome: BiomeData): number => {
      const groups: WaveGroup[] = [{ genome: north, count: 2, spawnIndex: 0, delayTicks: 0 }];
      assignEntrances(groups, biome, seedRng(1));
      return groups[0].spawnIndex;
    };
    // Тот же биом с переставленным списком входов: юг записан первым. Разметка маршрутов при этом
    // не меняется — значит и клетка, куда обязан пойти северный штамм, остаётся той же.
    const reversed: BiomeData = { ...testBiome, spawns: [testBiome.spawns[1], testBiome.spawns[0]] };

    const straight = drawnEntrance(testBiome);
    const flipped = drawnEntrance(reversed);
    expect(straight).toBe(entranceWithRouteTag(testBiome, 1));
    expect(flipped).toBe(entranceWithRouteTag(reversed, 1));
    // Индекс разный, клетка одна: выбор по порядку массива дал бы здесь два разных входа, а с ними
    // и штамм, который flow-field гонит на север, а розыгрыш — на юг.
    expect(straight).not.toBe(flipped);
    expect(testBiome.spawns[straight]).toEqual(reversed.spawns[flipped]);

    // Биом, у которого входы стоят на клетках без маршрутных тегов A и B, отвергается вслух: какой
    // из них «первый», документы не задают, а молчаливый выбор развернул бы ген целого биома.
    const untagged: BiomeData = {
      ...testBiome,
      spawns: [
        { x: 1, y: 7 },
        { x: 2, y: 7 },
      ],
    };
    expect(() => drawnEntrance(untagged)).toThrow(/тег/);
  });

  it('вход A не выпадает при P(A) = 0: граница розыгрыша строгая (C5, строка 6)', () => {
    const entranceA = entranceWithRouteTag(testBiome, 1);
    const entranceB = entranceWithRouteTag(testBiome, 2);
    // Начальный вход всегда противоположен ожидаемому: иначе проверка прошла бы и на функции,
    // которая группу не трогает вовсе.
    const drawnEntrance = (preference: number, permille: number, startAt: number): number => {
      const genome: Genome = wildTypeGenome(testContent);
      genome[GENE.path_preference] = preference;
      const groups: WaveGroup[] = [{ genome, count: 2, spawnIndex: startAt, delayTicks: 0 }];
      assignEntrances(groups, testBiome, fixedRng(permille));
      return groups[0].spawnIndex;
    };

    // P(A) = 0 и самый маленький возможный розыгрыш: единственная точка, где строгая граница
    // отличается от нестрогой. C5 обещает «вход A не выпадает никогда» — значит вход B.
    expect(drawnEntrance(1000, 0, entranceA)).toBe(entranceB);
    // Зеркально: при P(A) = 1000 ‰ даже наибольший розыгрыш ведёт в A.
    expect(drawnEntrance(-1000, 999, entranceB)).toBe(entranceA);
    // И середина шкалы у дикого типа: 499 ‰ — ещё A, 500 ‰ — уже B.
    expect(drawnEntrance(0, 499, entranceB)).toBe(entranceA);
    expect(drawnEntrance(0, 500, entranceA)).toBe(entranceB);
  });

  it('прогон продолжает тот же поток, на котором разыграны входы (D207)', () => {
    const genome = wildTypeGenome(testContent);
    const seed = evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 1)[0];

    const advanced = seedRng(seed);
    const spec = homogeneousGroup(testContent, genome, 6, testBiome, TARGET_WAVE, advanced);
    // Назначение входов сдвинуло поток: три группы — три розыгрыша.
    expect(Array.from(advanced.s)).not.toEqual(Array.from(seedRng(seed).s));

    // Разница между «тем же генератором» и «вторым генератором с тем же сидом» видна в хэше волны:
    // состояние `rng.sim` входит в `hashState` и `hashWaveEnd` (§17.4). В фазе 0 тик из потока не
    // тянет вовсе (споры — фаза 2), поэтому на приспособленности она пока не сказывается — но
    // запрет D207 на второй генератор написан ровно про этот случай, и держится он здесь.
    //
    // Здесь свойство показано на примере, собранном руками; на самом рабочем пути его держит
    // следующий тест — `evalRun` и есть та функция, которой `evaluateIter` гоняет каждый прогон.
    const continued = simulateWaveOnStream(testContent, testLayout(), spec, advanced);
    const restarted = simulateWave(testContent, testLayout(), spec, seed);
    expect(continued.hash).not.toBe(restarted.hash);
    // Сама волна при этом одна и та же: расходится только состояние потока.
    expect(continued.ticks).toBe(restarted.ticks);
    expect(continued.coreDamage).toBe(restarted.coreDamage);
  });

  it('прогон оценки продолжает поток, на котором разыграны входы, — на рабочем пути (D207)', () => {
    const layout = testLayout();
    const genome = wildTypeGenome(testContent);
    const seed = evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 1)[0];
    const n = 6;

    // `evalRun` — ровно то, что зовёт `evaluateIter` на каждый прогон. Проверять D207 приходится
    // здесь: хэш прогона `evaluate` выбрасывает, а больше поток в фазе 0 ни на чём не сказывается
    // (тик из него не тянет), поэтому на уровне `Fitness[]` подмена потока невидима вовсе.
    const run = evalRun(testContent, layout, genome, n, testBiome, TARGET_WAVE, seed);

    // Эталон собран тестом: тот же генератор разыгрывает входы и идёт с ними в симуляцию.
    const advanced = seedRng(seed);
    const spec = homogeneousGroup(testContent, genome, n, testBiome, TARGET_WAVE, advanced);
    expect(run.hash).toBe(simulateWaveOnStream(testContent, layout, spec, advanced).hash);

    // А второй генератор с тем же сидом даёт другой хэш — это и есть запрещённый D207 вариант.
    expect(run.hash).not.toBe(simulateWave(testContent, layout, spec, seed).hash);
    // Волна при этом одна и та же: расходится только состояние потока.
    expect(run.ticks).toBe(simulateWave(testContent, layout, spec, seed).ticks);
  });

  it('задержки групп считаются для каждого входа отдельно и абсолютны от тика 0 (D98, D217)', () => {
    const genome = wildTypeGenome(testContent);
    const groups: WaveGroup[] = [
      { genome, count: 2, spawnIndex: 0, delayTicks: 0 },
      { genome, count: 2, spawnIndex: 1, delayTicks: 0 },
      { genome, count: 2, spawnIndex: 0, delayTicks: 0 },
    ];
    assignDelays(groups, testBiome, testContent.tuning);

    // clamp(trunc(600 / 2), 10, 30) = 30 на северном входе и clamp(600, …) = 30 на южном:
    // порядок внутри входа — порядок массива, а не общий счётчик групп.
    expect(groups.map((g) => g.delayTicks)).toEqual([0, 0, 30]);
  });

  it('назначение входов тратит ровно один розыгрыш на группу (D79)', () => {
    const genome = wildTypeGenome(testContent);
    const groups: WaveGroup[] = [0, 0, 0, 0].map(() => ({ genome, count: 2, spawnIndex: 0, delayTicks: 0 }));
    let draws = 0;
    const counting = {
      int: (n: number): number => {
        draws++;
        return 0;
      },
      permille: (): number => {
        draws++;
        return 0;
      },
      chance: (): boolean => {
        draws++;
        return false;
      },
    };
    assignEntrances(groups, testBiome, counting);
    expect(draws).toBe(groups.length);
  });

  it('входы назначаются группам в порядке массива groups (D98)', () => {
    const genome = wildTypeGenome(testContent);
    const entranceA = entranceWithRouteTag(testBiome, 1);
    const entranceB = entranceWithRouteTag(testBiome, 2);
    // Начальный вход у всех — B, чтобы функция, не тронувшая группы, тест не прошла.
    const groups: WaveGroup[] = [0, 0, 0].map(() => ({ genome, count: 2, spawnIndex: entranceB, delayTicks: 0 }));

    // Список розыгрышей несимметричный: обратный обход раздал бы те же самые входы, но другим
    // группам — B, A, A вместо A, A, B, — а от порядка групп зависит вся последующая
    // последовательность потока (D98), то есть и задержки, и сама волна.
    assignEntrances(groups, testBiome, scriptedRng([0, 0, 999]));

    expect(groups.map((g) => g.spawnIndex)).toEqual([entranceA, entranceA, entranceB]);
  });

  it('делитель межгруппового интервала — группы своего входа, а не вся волна (D217)', () => {
    const genome = wildTypeGenome(testContent);
    const entranceA = entranceWithRouteTag(testBiome, 1);
    const entranceB = entranceWithRouteTag(testBiome, 2);
    // Штатные 600 тиков делитель прячут: при любом числе групп до двадцати `clamp` упирается в
    // потолок 30, и «группы входа» против «групп волны» дают одно и то же число (D217, пример
    // решения). Ручка, укороченная до 60, выводит делитель из-под клампа — и только так правило
    // «для каждого входа отдельно» вообще становится наблюдаемым.
    const shortWave = contentWithTuning((t) => {
      t.evolution.spawnInterval = { min: 10, max: 30, total: 60 };
    });
    const groups: WaveGroup[] = [entranceA, entranceB, entranceA, entranceA].map((spawnIndex) => ({
      genome,
      count: 2,
      spawnIndex,
      delayTicks: 0,
    }));

    assignDelays(groups, testBiome, shortWave.tuning);

    // Северный вход несёт три группы: `clamp(trunc(60 / 3), 10, 30)` = 20 → 0, 20, 40.
    // Южный — одну: `clamp(trunc(60 / 1), 10, 30)` = 30, и первая группа входа стоит на нуле.
    // Делитель по всей волне дал бы `trunc(60 / 4)` = 15 и задержки 0, 0, 15, 30.
    expect(groups.map((g) => g.delayTicks)).toEqual([0, 0, 20, 40]);
  });

  it('оценка детерминирована: значение — среднее готовых значений прогонов, а не пересчёт из суммарной телеметрии (D206)', () => {
    const layout = testLayout();
    // Популяция настоящая, а не 64 копии дикого типа: у одинаковых геномов прогоны отличаются
    // только входом, и разница между «средним готовых значений» и «пересчётом из суммы» ужимается
    // до единиц. Сверяется слот 0 и весь набор компонент: пересчёт из суммарной телеметрии
    // расходится не в каждом слоте и не в каждом слагаемом сразу — первым уезжает то, которое
    // попало под кламп в одном прогоне и не попало в другом.
    const pop = testPopulation();
    const slot = 0;
    const budget = testEvalBudget(pop, 4);
    const result = evaluate(testContent, pop, layout, TARGET_WAVE, budget)[slot];

    // Тот же сценарий, собранный тестом: на каждый сид — свой генератор, свой спек и та же волна.
    const genome = genomeAt(pop, slot);
    const n = Math.trunc(evalBiomass(testContent.tuning, TARGET_WAVE) / creatureCost(testContent, genome));
    const runs: Fitness[] = [];
    for (const seed of budget.seeds) {
      const rng = seedRng(seed);
      const spec = homogeneousGroup(testContent, genome, n, testBiome, TARGET_WAVE, rng);
      const run = simulateWaveOnStream(testContent, layout, spec, rng);
      runs.push(scoreFitness(testContent, run, genome, n, T_NORM));
    }
    const mean = (pick: (f: Fitness) => number): number => {
      let sum = 0;
      for (const f of runs) sum += pick(f);
      return Math.trunc(sum / runs.length);
    };

    expect([result.value, result.coreDamage, result.progress, result.lifetime, result.absorbed]).toEqual([
      mean((f) => f.value),
      mean((f) => f.coreDamage),
      mean((f) => f.progress),
      mean((f) => f.lifetime),
      mean((f) => f.absorbed),
    ]);
    // Прогоны действительно различаются — иначе среднее совпало бы с любым из них по построению,
    // и подсчёт из суммарной телеметрии дал бы то же число.
    expect(runs.some((f) => f.value !== runs[0].value)).toBe(true);
  });

  it('телеметрия оценки суммируется по сидам, а слагаемые из неё не выводятся', () => {
    const layout = testLayout();
    const pop = wildTypePopulation();
    const one = evaluate(testContent, pop, layout, TARGET_WAVE, testEvalBudget(pop, 1))[0];
    const four = evaluate(testContent, pop, layout, TARGET_WAVE, testEvalBudget(pop, 4))[0];

    // `count` растёт вместе с числителями: четыре прогона по n существ дают вчетверо больший счёт.
    expect(four.telemetry.count).toBe(one.telemetry.count * 4);
    // А компонента остаётся долей 0…1000, то есть усреднена, а не просуммирована.
    expect(four.coreDamage).toBeLessThanOrEqual(1000);
  });

  it('оценка идёт против текущей расстановки: без башен утечка полная', () => {
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 2);
    const withTowers = evaluate(testContent, pop, testLayout(), TARGET_WAVE, budget)[0];
    const without = evaluate(testContent, pop, emptyLayout(), TARGET_WAVE, budget)[0];

    expect(without.coreDamage).toBe(1000);
    expect(without.value).toBeGreaterThan(withTowers.value);
  });

  it('геном дороже всего бюджета оценки идёт группой из одного существа (§8.6)', () => {
    // `n = max(1, floor(B_eval / cost))`: единица в максимуме — не украшение, а единственное, что
    // отделяет дорогой геном от группы нулевого размера. В штатном забеге правило 7 C5 держит
    // стоимость не выше `floor(B_eval / 2)`, поэтому ветка достижима только руками — и тем более
    // обязана быть проверена: нормализацию обходят импорт кода линии и пересев.
    const pop = wildTypePopulation();
    const heavy = genomeAt(pop, 0);
    for (const name of ['hp', 'size', 'resist_kinetic', 'resist_oxidative', 'resist_enzymatic'] as const) {
      const gene = testContent.genes[GENE[name]];
      heavy[GENE[name]] = toStorage(gene.max, gene.scale);
    }
    expect(creatureCost(testContent, heavy)).toBeGreaterThan(evalBiomass(testContent.tuning, TARGET_WAVE));

    const f = evaluate(testContent, pop, testLayout(), TARGET_WAVE, testEvalBudget(pop, 1))[0];
    expect(f.telemetry.count).toBe(1);
  });

  it('штраф прогона доезжает до оценки и агрегируется максимумом, а не суммой (D206)', () => {
    // Расстановка, у которой ядро обнесено барьерами: волна доигрывает до потолка, никто не гибнет
    // и не утекает. Оба условия штрафа «выжившие на потолке» выполнены в КАЖДОМ прогоне — значит
    // сумма по четырём сидам дала бы 12000, а максимум даёт один штраф.
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 4);
    const f = evaluate(testContent, pop, sealedCoreLayout(), TARGET_WAVE, budget)[0];

    expect(f.penalty).toBe(testContent.tuning.fitnessWeights.capPenalty);
    expect(f.progress).toBe(0);
    // Время жизни упирается в поштучный предел у всех шестерых: 6 × 1200 из 6 × 1200 (D205).
    expect(f.lifetime).toBe(1000);
    // 1500 за время жизни минус штраф 3000 — ноль после клампа (§8.5, D91).
    expect(f.value).toBe(0);
  });

  it('размер группы оценки считается от ЦЕЛЕВОЙ волны, а не от завершённой (D202)', () => {
    // На волнах 2–4 подмена целевой волны завершённой не видна вовсе: минимум `evalBudgetMin`
    // держит обе (D30). Поэтому оценка идёт на волне 6, где минимум уже не действует и соседние
    // волны дают разные размеры группы: B_eval(5) = 68 → шесть существ, B_eval(6) = 80 → восемь.
    const target = 6;
    const tuning = testContent.tuning;
    const pop = wildTypePopulation();
    const cost = creatureCost(testContent, genomeAt(pop, 0));
    expect([evalBiomass(tuning, target - 1), evalBiomass(tuning, target)]).toEqual([68, 80]);

    const f = evaluate(testContent, pop, testLayout(), target, testEvalBudget(pop, 1, target))[0];

    // `count` одного прогона — это и есть `n` (§8.6): один сид, одна однородная группа.
    expect(f.telemetry.count).toBe(Math.trunc(evalBiomass(tuning, target) / cost));
    expect(f.telemetry.count).toBe(8);
    expect(Math.trunc(evalBiomass(tuning, target - 1) / cost)).toBe(6);
  });

  it('аномалия хотя бы одного прогона обнуляет оценку слота целиком (D206, §8.17)', () => {
    // Штраф «выжившие на потолке», поднятый ручкой до самой шкалы: прогон с ним даёт ноль (§8.5),
    // и весь вопрос в том, что с этим нулём делает усреднение. Расстановка отрезает южный вход
    // одним барьером, поэтому выпадет штраф или нет, решает розыгрыш входа — то есть сид прогона.
    const content = contentWithTuning((t) => {
      t.fitnessWeights.capPenalty = fitnessScale(t.fitnessWeights);
    });
    const scale = fitnessScale(content.tuning.fitnessWeights);
    const layout = trappedSouthLayout();
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 4);
    const result = evaluate(content, pop, layout, TARGET_WAVE, budget)[0];

    // Прогоны, воспроизведённые тестом: аномалия выпадает не во всех, а среднее готовых значений
    // положительно — значит ноль ниже приходит от правила D206, а не от нулевых прогонов.
    const genome = genomeAt(pop, 0);
    const n = Math.trunc(evalBiomass(content.tuning, TARGET_WAVE) / creatureCost(content, genome));
    const runs: Fitness[] = [];
    for (const seed of budget.seeds) {
      const rng = seedRng(seed);
      const spec = homogeneousGroup(content, genome, n, testBiome, TARGET_WAVE, rng);
      runs.push(scoreFitness(content, simulateWaveOnStream(content, layout, spec, rng), genome, n, T_NORM));
    }
    let sum = 0;
    for (const f of runs) sum += f.value;
    expect(runs.some((f) => f.penalty >= scale)).toBe(true);
    expect(runs.some((f) => f.penalty === 0)).toBe(true);
    expect(Math.trunc(sum / runs.length)).toBeGreaterThan(0);

    // Штраф ровно на границе — `penalty ≥ scale`, а не «строго больше»: калибровка дня 8 вправе
    // поставить штраф вровень со шкалой, и правило обязано сработать и там.
    expect(result.penalty).toBe(scale);
    expect(result.value).toBe(0);
  });

  it('слоты обходятся по возрастанию, а прогоны — внутри слота (§17.2, §8.17)', () => {
    const pop = wildTypePopulation();
    // Два запертых гена в разных концах популяции: обход по возрастанию упирается в меньший слот,
    // обход по убыванию — в больший, и номер стоит прямо в тексте отказа.
    pop.genomes[3 * GENE_COUNT + GENE.decoy] = 500;
    pop.genomes[40 * GENE_COUNT + GENE.decoy] = 500;
    const budget = testEvalBudget(pop, 2);

    expect(() => evaluate(testContent, pop, testLayout(), TARGET_WAVE, budget)).toThrow(/слот 3 несёт/);

    // И до отказа генератор успевает уступить ровно три слота по два прогона: слоты — внешний
    // цикл, сиды — внутренний. Перестановка циклов дала бы здесь другое число уступок.
    const iterator = evaluateIter(testContent, pop, testLayout(), TARGET_WAVE, budget);
    let yields = 0;
    expect(() => {
      let step = iterator.next();
      while (step.done !== true) {
        yields++;
        step = iterator.next();
      }
    }).toThrow(/слот 3 несёт/);
    expect(yields).toBe(3 * budget.seeds.length);
  });

  it('evaluateIter уступает после каждого прогона и возвращает те же значения, что evaluate (§17.7)', () => {
    const layout = testLayout();
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 2);

    const iterator = evaluateIter(testContent, pop, layout, TARGET_WAVE, budget);
    let yields = 0;
    let step = iterator.next();
    while (step.done !== true) {
      yields++;
      step = iterator.next();
    }

    expect(yields).toBe(budget.runs);
    expect(step.value).toEqual(evaluate(testContent, pop, layout, TARGET_WAVE, budget));
  });

  it('evaluate требует инвариант runs = число геномов × число сидов (D208)', () => {
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 2);

    expect(() => evaluate(testContent, pop, testLayout(), TARGET_WAVE, { ...budget, runs: 256 })).toThrow(/runs/);
    expect(() => evaluate(testContent, pop, testLayout(), TARGET_WAVE, { ...budget, seeds: [] })).toThrow(/сид/i);
  });

  it('ступень «только потомки» и смешанная группа приманки отвергаются внятно, а не считаются молча', () => {
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 1);
    expect(() => evaluate(testContent, pop, testLayout(), TARGET_WAVE, { ...budget, only: 'lambda' })).toThrow(
      /lambda|T-1\.17/,
    );

    const decoyPop = wildTypePopulation();
    decoyPop.genomes[GENE.decoy] = 500;
    expect(() => evaluate(testContent, decoyPop, testLayout(), TARGET_WAVE, budget)).toThrow(/приманк|decoy/i);
  });

  it('evaluate падает, когда у биома нет предела времени жизни в ручках', () => {
    const pop = wildTypePopulation();
    const broken = contentWithTuning((t) => {
      t.fitnessWeights.lifetimeNormTicks = {};
    });
    expect(() => evaluate(broken, pop, testLayout(), TARGET_WAVE, testEvalBudget(pop, 1))).toThrow(/lifetimeNormTicks/);
  });

  it('T_norm читается одним местом: сдвиг ручки двигает и числитель, и знаменатель', () => {
    // `T_norm` входит в `lifetime_n` дважды — срезает числитель поштучно (D205) и стоит в
    // знаменателе `n × T_norm`. Пока ручка равна `trunc(waveCapTicks / 2)`, два источника
    // неразличимы; расходятся они ровно тогда, когда калибровка дня 8 (T-0.8.7) сдвинет ручку с
    // тождества. Тогда числитель продолжил бы срезаться по старому пределу, `lifetime_n`
    // перевалило бы за единицу, сумма слагаемых ушла бы выше шкалы, сработал бы детектор
    // переполнения §8.15 — и все 64 приспособленности обнулились бы БЕЗ СООБЩЕНИЯ.
    const shifted = contentWithTuning((t) => {
      t.fitnessWeights.lifetimeNormTicks[testBiome.id] = 600;
    });
    // Первое: ручку читает функция, а не формула по данным биома.
    expect(lifetimeNormTicks(shifted, testBiome)).toBe(600);
    expect(lifetimeNormTicks(testContent, testBiome)).toBe(T_NORM);
    expect(Math.trunc(testBiome.waveCapTicks / 2)).toBe(T_NORM);

    // Второе: на расстановке, где волна доигрывает до потолка, каждое существо живёт дольше ОБОИХ
    // пределов — и сдвинутого, и стартового. Значит `lifetime_n` равно единице при любом из них, и
    // сдвиг ручки обязан не менять ни слагаемое, ни значение. При двух источниках числитель
    // остался бы срезан на 1200 против знаменателя 600, `lifetime_n` вышло бы 2000 ‰ — доля
    // БОЛЬШЕ единицы, то есть тихо завышенная приспособленность, а не отказ.
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 2);
    const layout = sealedCoreLayout();
    const result = evaluate(shifted, pop, layout, TARGET_WAVE, budget)[0];
    const base = evaluate(testContent, pop, layout, TARGET_WAVE, budget)[0];
    expect(result.lifetime).toBe(1000);
    expect(result.lifetime).toBe(base.lifetime);
    expect(result.value).toBe(base.value);
  });

  it('штраф не вычитается второй раз при усреднении (D91)', () => {
    // Защита внутри `scoreFitness` закреплена отдельно, но значение слота собирает `evaluate`, и
    // там вычесть штраф ещё раз так же легко. Нужен случай `0 < penalty < scale` с положительным
    // средним: у прогонов со штрафом вровень со шкалой оба прочтения дают ноль и не различаются.
    const content = contentWithTuning((t) => {
      t.fitnessWeights.capPenalty = 500;
    });
    const layout = sealedCoreLayout();
    const pop = wildTypePopulation();
    const budget = testEvalBudget(pop, 2);
    const result = evaluate(content, pop, layout, TARGET_WAVE, budget)[0];

    // Эталон считает тест сам, по прогонам: значение слота — среднее УЖЕ ГОТОВЫХ значений (D206),
    // в каждом из которых штраф вычтен один раз.
    const genome = genomeAt(pop, 0);
    const n = Math.trunc(evalBiomass(content.tuning, TARGET_WAVE) / creatureCost(content, genome));
    let sum = 0;
    for (const seed of budget.seeds) {
      const rng = seedRng(seed);
      const spec = homogeneousGroup(content, genome, n, testBiome, TARGET_WAVE, rng);
      sum += scoreFitness(content, simulateWaveOnStream(content, layout, spec, rng), genome, n, T_NORM).value;
    }
    expect(result.penalty).toBe(500);
    expect(result.value).toBe(Math.trunc(sum / budget.seeds.length));
    expect(result.value).toBeGreaterThan(0);
  });

  it('шкала аномалии считается из весов, а не равна 10000 (§18.5)', () => {
    // Тест аномалии выше идёт на ДЕФОЛТНЫХ весах, у которых сумма и есть 10000, поэтому литерал и
    // ручка там совпадают и подмену не различают. Здесь веса вчетверо меньше: шкала 4000, и
    // литерал 10000 перестал бы обнулять аномальный слот — тот попал бы в элиту.
    const content = contentWithTuning((t) => {
      t.fitnessWeights.coreDamage = 1000;
      t.fitnessWeights.progress = 1000;
      t.fitnessWeights.lifetime = 1000;
      t.fitnessWeights.absorbed = 1000;
      t.fitnessWeights.capPenalty = 4000;
    });
    expect(fitnessScale(content.tuning.fitnessWeights)).toBe(4000);

    const pop = wildTypePopulation();
    const result = evaluate(content, pop, trappedSouthLayout(), TARGET_WAVE, testEvalBudget(pop, 4))[0];
    expect(result.penalty).toBe(4000);
    expect(result.value).toBe(0);
  });

  it('пустой список сидов отвергается сам по себе, а не через инвариант runs (D208)', () => {
    // Проверка выше подаёт `{ …budget, seeds: [] }`, не трогая `runs`, поэтому первым срабатывает
    // инвариант `runs = геномы × сиды`, и его текст случайно проходит фильтр «сид». Согласованный
    // бюджет инвариант пропускает, и без собственной проверки получились бы 64 записи с NaN во всех
    // пяти числах — воспроизводимый NaN прошёл бы тест детерминизма молча.
    const pop = wildTypePopulation();
    expect(() => evaluate(testContent, pop, testLayout(), TARGET_WAVE, { runs: 0, seeds: [], only: 'all' })).toThrow(
      /список сидов пуст/,
    );
  });

  it('evalSeeds отвергает нецелое и неположительное число сидов', () => {
    // Пустой список сидов отсюда попал бы и в `evaluate`, и в восстановление бюджета из реплея
    // (`restoreEvalBudget`, T-0.10.1) — то есть в тот же NaN, но с другой стороны.
    expect(() => evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 0)).toThrow(/сид/i);
    expect(() => evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, -1)).toThrow(/сид/i);
    expect(() => evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 1.5)).toThrow(/сид/i);
    expect(evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 1)).toHaveLength(1);
  });

  it('evaluateIter уступает ПОСЛЕ прогона: первый next() уже считает волну', () => {
    // Число уступок у обеих расстановок `yield` одинаково, и оба соседних теста считают именно
    // его — значит позицию `yield` они не видят вовсе. А держится на ней контракт §17.7 и срез
    // 4 мс (T-0.6.3): при `yield` в начале тела первый `next()` не делает ничего, а последний,
    // вместе с `done`, прогоняет целую волну и переваливает за дедлайн ровно на один прогон.
    //
    // Наблюдаемо это отказом внутри прогона: башня неизвестного типа роняет `startWave`. При
    // «уступать после» отказ приходит на ПЕРВОМ `next()`, при «уступать до» — на втором.
    const layout: Layout = {
      biome: testBiome.id,
      towers: [
        {
          id: 0,
          type: 'tower:missing',
          x: 10,
          y: 8,
          a: 0,
          b: 0,
          priority: 'first',
          hp: 300,
          disabledTicks: 0,
          invested: 0,
        },
      ],
      barriers: [],
      zones: [],
    };
    const pop = wildTypePopulation();
    const iterator = evaluateIter(testContent, pop, layout, TARGET_WAVE, testEvalBudget(pop, 2));
    expect(() => iterator.next()).toThrow(/не найдена в контенте/);
  });
});

/** Поток прогона из числового сида — та же сборка, что в `startWave` (D174): без повторного хэша. */
function seedRng(seed: number): Sfc32 {
  const sm = splitmix32(seed);
  return new Sfc32(sm(), sm(), sm(), sm());
}
