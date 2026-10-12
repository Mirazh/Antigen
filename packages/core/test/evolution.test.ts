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
 *   клампом — потолок интервала (30 тиков до D332, 100 после) выходит и на группах входа, и на
 *   группах всей волны, — поэтому он проверяется укороченной ручкой `spawnInterval.total`;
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
import type { ContentIndex, DifficultyId, Tuning } from '../src/content/index';
import { DIFFICULTY_IDS } from '../src/content/index';
import { biomass, biomassDiff } from '../src/compose/biomass';
import { assignDelays, assignEntrances, buildChampion, composeWave, wildTypeWave } from '../src/compose/compose';
import type { DiversityState } from '../src/evolve/diversity';
import { advanceDiversity, emptyDiversity, entropyPermille, smallestNiche } from '../src/evolve/diversity';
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
import { evolve } from '../src/evolve/evolve';
import type { Fitness } from '../src/evolve/fitness';
import { UNEVALUATED, fitnessScale, scoreFitness } from '../src/evolve/fitness';
import { generationLimits, stepGeneration } from '../src/evolve/generation';
import { assignNiches, centroidsOf, kmeans, matchNiches, nicheCount, populationFeatures } from '../src/evolve/kmeans';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, copyGenome, emptyPopulation, initialPopulation, mutateInto } from '../src/evolve/population';
import { select } from '../src/evolve/select';
import type { Arsenal } from '../src/explain/attribution';
import { explain } from '../src/explain/explain';
import type { Genome } from '../src/genome/genome';
import { GENE, genomeAt, toStorage, wildTypeGenome } from '../src/genome/genome';
import type { GenomeLimits } from '../src/genome/normalize';
import { ceiling, normalizeFull } from '../src/genome/normalize';
import { creatureCost } from '../src/genome/phenotype';
import { NICHE_FEATURE_COUNT, nicheFeatures, quantizeForNiche, quantizeForVisual } from '../src/genome/quantize';
import { canPlace } from '../src/grid/can-place';
import { CellType, makeGrid } from '../src/grid/grid';
import { hash64lite } from '../src/hash/fnv';
import { weightedPick } from '../src/rng/helpers';
import type { Rng } from '../src/rng/sfc32';
import { Sfc32, splitmix32, stream, streamSeed } from '../src/rng/sfc32';
import { EVENT_STRIDE, EventType } from '../src/sim/events';
import type { BarrierInstance, Layout, Lvl, TowerInstance } from '../src/sim/layout';
import type { WaveResult } from '../src/sim/simulate';
import { simulateWave, simulateWaveOnStream } from '../src/sim/simulate';
import type { GroupTelemetry } from '../src/sim/telemetry';
import { emptyTelemetry, lifetimeNormTicks } from '../src/sim/telemetry';
import type { MutationCard, WaveGroup, WaveSpec } from '../src/sim/wave-spec';

import type { FrozenGeneration, Transition } from './fixtures/evolution-line';
import {
  CALIBRATION_STREAM,
  CONTROL_RUNS,
  CONTROL_STREAM,
  FIRST_PIPELINE_GENERATION,
  GENERATIONS,
  HARNESS_SEED,
  SEED_POPULATION_GENERATION,
  calibrationSeeds,
  checkFrozen,
  controlSeeds,
  freezeGeneration,
  harnessSeed,
  initialLinePopulation,
  initialLinePopulationOnStream,
  layoutSignature,
  linePermille,
  meanPaired,
  median,
  populationSignature,
  positiveCount,
  spread,
  staticLayout,
} from './fixtures/evolution-line';
import { protoArsenal } from './fixtures/explain-input';
import { TEST_BIOME, testBiome, testContent, testLayout } from './fixtures/wave';

/** Сид забега тестов: любое целое, лишь бы одно на весь файл — от него считаются оценочные сиды. */
const MASTER_SEED = 20260910;
/**
 * Амплитуда мутаций «Вспышки» в промилле — третий вход ограничений по D223.
 *
 * Читается из ручек, а не пишется числом: в игре ограничения нормализации строит `generationLimits`
 * из того же бюджета (`amplitudePermille: budget.amplitudePermille`), и фикстура, где предел шага
 * флаговых генов считается по одному числу, а оператор мутации — по другому, давала бы популяцию,
 * которой игра не производит. Строки C9 пересчитывает калибровка (D334, T-0.8.7), и тесты не должны
 * цепляться за текущее значение.
 */
const OUTBREAK_AMPLITUDE = testContent.tuning.difficulty.outbreak.mutationAmplitudePermille;

/** Карт на поколение ровно три — контракт C6 и вход `composeWave` (§8.14, D227). */
const CARDS_PER_GENERATION = 3;

/** Завершённая волна конвейера поколения; целевая — следующая (D202). */
const COMPLETED_WAVE = 1;

/** Целевая волна оценки `w + 1` (§8.6, D202): против её бюджета оценивается потомство. */
const TARGET_WAVE = COMPLETED_WAVE + 1;

/** Номер поколения стартовой популяции (§8.4): у боевой волны `generation = 0`, у оценки ≥ 1. */
const GENERATION = 1;

/** Номер потока `rng.evo`, из которого рождается стартовая популяция (D218): шаги поколения — с единицы. */
const SEED_GENERATION = 0;

/** `T_norm` биома фикстуры — половина потолка волны `bloodstream` (§8.5). */
const T_NORM = 1200;

/**
 * Замороженные гены прототипа: всё, что не открыто фазой контента, плюс запертое биомом (§7.7).
 * Собирается из данных, а не списком индексов: `runBudget` (`run/inputs.ts`) собирает ровно это.
 */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/**
 * Арсенал забега для шага 4 конвейера (D114): открытое §6.2 и башни эталонной расстановки.
 *
 * Свой список здесь не пишется: тот же арсенал собирает фикстура карт (T-0.4.2), а две копии одних
 * и тех же id разъехались бы молча — подсказки ответа считаются принадлежностью к этим спискам.
 */
function testArsenal(): Arsenal {
  return protoArsenal(testLayout());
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
    amplitudePermille: OUTBREAK_AMPLITUDE,
  };
}

/**
 * Стартовая популяция 64 геномов на потоке `rng.evo` с номером 0 (§8.4, D218).
 *
 * Ноль, а не номер поколения: индекс потока — это номер шага поколения, ПОРОДИВШЕГО популяцию, а
 * стартовую не породил ни один. Прежняя единица давала два генератора с одним сидом — этот и тот,
 * которым потом работает шаг поколения 1, — то есть одну последовательность, прокрученную дважды:
 * числа, выбиравшие мутирующие гены здесь, повторно выбирали стартовые центроиды k-means++ там.
 * D79 обещает независимость, и поймать такую корреляцию тестом нельзя — оба прогона воспроизводимы.
 */
function testPopulation(): Population {
  return initialPopulation(testContent, testBudget(), testLimits(), stream(MASTER_SEED, 'evo', SEED_GENERATION));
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
    killedBiomass: 0,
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
    // `clamp(trunc(600 / 2), 10, 100)` = 100 тиков (потолок D332), на южном группа одна и стоит на
    // нуле. Сценарий без `assignDelays` дал бы здесь три нуля, а порядок «сперва задержки, потом
    // входы» — 0, 100, 200: до розыгрыша все три группы числились бы на одном входе.
    expect(spec.groups.map((g) => g.delayTicks)).toEqual([0, 0, 100]);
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

    // clamp(trunc(600 / 2), 10, 100) = 100 на северном входе и clamp(600, …) = 100 на южном (потолок
    // D332): порядок внутри входа — порядок массива, а не общий счётчик групп.
    expect(groups.map((g) => g.delayTicks)).toEqual([0, 0, 100]);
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
    // Штатные 600 тиков делитель прячут: при любом числе групп до шести `clamp` упирается в потолок
    // 100 (D332; до него — до двадцати групп и потолок 30), и «группы входа» против «групп волны»
    // дают одно и то же число (D217, пример решения). Ручка, укороченная до 60, выводит делитель
    // из-под клампа — и только так правило «для каждого входа отдельно» вообще становится
    // наблюдаемым.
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

/**
 * Обёртка над `Rng`, считающая обращения к потоку: число розыгрышей — контракт D79, а не деталь.
 *
 * Стоит на уровне файла, потому что счёт розыгрышей проверяют два блока сразу — k-means++ T-0.3.5
 * (ровно `k` обращений) и шаг поколения T-0.3.6 (`1 + 2k + c` на потомка и ни одного своего).
 */
function countingRng(inner: Rng): { rng: Rng; counts: { int: number; permille: number; chance: number } } {
  const counts = { int: 0, permille: 0, chance: 0 };
  const rng: Rng = {
    int: (n: number): number => {
      counts.int++;
      return inner.int(n);
    },
    permille: (): number => {
      counts.permille++;
      return inner.permille();
    },
    chance: (p: number): boolean => {
      counts.chance++;
      return inner.chance(p);
    },
  };
  return { rng, counts };
}

/**
 * T-0.3.5 · ниши: признаки фенотипа, k-means++ и стабильные id линий.
 *
 * Первыми стоят два теста критерия карточки — оба названы её формулировкой дословно («ниши
 * детерминированы»), чтобы фильтр `-t` находил их обоих: побитовое равенство двух прогонов одного
 * сида и два непустых кластера у популяции из двух явно разных штаммов.
 *
 * Остальное закрывает то, чего критерий не видит, — решения владельца от 2026-09-10 и «грабли»
 * карточки:
 *
 * - **D212 — нормировка на полный диапазон гена, без весов.** Якоря решения выписаны числами:
 *   стойкость 400 → 500 ‰ и 800 → 1000 ‰ (сырое значение дало бы 400 и 800, то есть неявный вес
 *   0,64 у четырёх признаков, несущих почти всю дисперсию фазы 0), `speed` по D95 (600 → 0,
 *   1000 → 285, 2000 → 1000), делители §8.9 у `armor_shell`, `regen`, `split` и `latency`;
 * - **D165 — какой ген «лишний».** Лишнего нет: признаков 17 при 18 генах с `phenotypeFeature`,
 *   потому что `hp` и `size` дают ОДИН составной признак. Тест считает гены по контенту, а не
 *   повторяет число;
 * - **D95 — граница корзины.** `min(7, …)` проверяется ровно на `x_n = 1000`, где без неё корзина
 *   была бы восьмой в ряду из восьми;
 * - **D36 — квантований два.** Ключи разной длины (17 против 22) и разного смысла;
 * - **D79 — число розыгрышей.** `assignNiches` тратит ровно `k` обращений к потоку: один `int(n)` и
 *   `k − 1` внутри `weightedPick`. Считается обёрткой над `Rng`, а не читается глазами;
 * - **D209 (1) — глобальный жадный выбор пар.** Пример подобран так, что последовательный обход
 *   новых кластеров даёт ДРУГОЙ ответ: это разные алгоритмы, а не разная запись одного;
 * - **D209 (2) — пустой кластер получает членство.** Полностью одинаковая популяция: все четыре
 *   ниши непусты, и три донорские точки — разные;
 * - **D209 (3) — итерация заканчивается пересчётом центроидов.** На этом стоит вся схема хранения:
 *   тест восстанавливает центроиды из `genomes` и `niches` и сверяет их с возвращёнными;
 * - **D209 (4) — строгое сравнение в `weightedPick`.** Нулевой вес не выбирается ни на левой
 *   границе, ни в середине ряда;
 * - **D209 (5) — число ниш из `budget.nicheCount`.** Одна и та же популяция при 3 и 5 даёт разное
 *   число кластеров;
 * - **стабильность id** — второе поколение с переставленными местами штаммами сохраняет за каждым
 *   штаммом его прежний id, а «новых линий» не заводит.
 *
 * Эталоны посчитаны по документам вручную и выписаны числами (режим ядра §17.2 действует и на
 * `test/**`): диапазоны генов — из `genes.json` (`speed` 0,6–2,0, стойкости 0–0,8, `armor_shell`
 * 0–30, `regen` 0–4, `split_on_death` 0–3, `latency` 0–5), число итераций — ручка
 * `evolution.kmeansIterations`, число ниш «Вспышки» — `difficulty.outbreak.niches`.
 */
describe('T-0.3.5 · ниши: признаки фенотипа, k-means++, стабильные id', () => {
  /** Сколько поколений потока перебирает тест числа итераций Ллойда, прежде чем объявить фикстуру негодной. */
  const KMEANS_PROBE_STREAMS = 32;

  /** Бюджет мутаций с явно заданным числом ниш: k — ручка сложности (D201), а не число теста. */
  function nicheBudget(k: number): MutationBudget {
    return { ...testBudget(), nicheCount: k };
  }

  /** Поток `rng.evo` поколения — тот же, от которого k-means++ разыгрывает центроиды (§8.9). */
  function evoRng(generation: number = GENERATION): Rng {
    return stream(MASTER_SEED, 'evo', generation);
  }

  /** Популяция из 64 одинаковых геномов: вырожденный случай, который D209 требует проверить особо. */
  function clonePopulation(genome: Genome): Population {
    const pop = emptyPopulation(GENERATION);
    for (let slot = 0; slot < pop.size; slot++) pop.genomes.set(genome, slot * GENE_COUNT);
    return pop;
  }

  /** «Бегун»: скорость на верхней границе диапазона, остальное — дикий тип. */
  function runnerGenome(): Genome {
    const g = wildTypeGenome(testContent);
    g[GENE.speed] = toStorage(2, 1000);
    return g;
  }

  /** «Панцирный»: HP и кинетическая стойкость на верхней границе. */
  function toughGenome(): Genome {
    const g = wildTypeGenome(testContent);
    g[GENE.hp] = toStorage(4, 1000);
    g[GENE.resist_kinetic] = toStorage(0.8, 1000);
    return g;
  }

  /** Популяция из двух явно разных штаммов: `first` в слотах 0–31, `second` в 32–63. */
  function twoStrains(first: Genome, second: Genome): Population {
    const pop = emptyPopulation(GENERATION);
    for (let slot = 0; slot < pop.size; slot++) {
      pop.genomes.set(slot < pop.size / 2 ? first : second, slot * GENE_COUNT);
    }
    return pop;
  }

  /** Розыгрыш с наперёд заданным `int()`: граница взвешенной выборки проверяется точным числом. */
  function intRng(value: number, seen: number[] = []): Rng {
    return {
      int: (n: number): number => {
        seen.push(n);
        return value;
      },
      permille: (): number => 0,
      chance: (): boolean => false,
    };
  }

  /** Строка центроида с единственным ненулевым признаком: расстояния считаются по одной оси. */
  function centroidRows(values: readonly number[]): Int32Array {
    const rows = new Int32Array(values.length * NICHE_FEATURE_COUNT);
    for (let i = 0; i < values.length; i++) rows[i * NICHE_FEATURE_COUNT] = values[i];
    return rows;
  }

  /**
   * Плоский массив признаков из строк: `rows[i]` — начало вектора точки `i`, остальные признаки
   * нули. Нужен там, где точки задаются руками, а не геномами: метрика и тай-брейк проверяются на
   * числах, которые видно в самом тесте.
   */
  function featureRows(rows: readonly (readonly number[])[]): Int32Array {
    const flat = new Int32Array(rows.length * NICHE_FEATURE_COUNT);
    for (let i = 0; i < rows.length; i++) {
      for (let f = 0; f < rows[i].length; f++) flat[i * NICHE_FEATURE_COUNT + f] = rows[i][f];
    }
    return flat;
  }

  /**
   * Розыгрыш по заранее выписанному списку значений; `n` каждого обращения записывается в `seen`.
   *
   * Нужен там, где проверяется поведение АЛГОРИТМА, а не поток: зёрна k-means++ задаются числами,
   * и заодно сверяется контракт D79 — сколько розыгрышей и по какому диапазону.
   */
  function scriptedRng(values: readonly number[], seen: number[] = []): Rng {
    let at = 0;
    return {
      int: (n: number): number => {
        seen.push(n);
        if (at >= values.length) throw new RangeError(`scriptedRng: розыгрыш ${at + 1} сверх списка`);
        return values[at++];
      },
      permille: (): number => 0,
      chance: (): boolean => false,
    };
  }

  it('ниши детерминированы: два прогона одного сида дают одинаковые niches и одинаковые центроиды', () => {
    // Оба прогона идут по своей копии популяции и своему свежему потоку одного сида: разойтись они
    // могут только внутри самого алгоритма — обходом `Map`, нестабильной сортировкой или лишним
    // розыгрышем. Сравнение побитовое, а не «по кластерам»: id ниши едет в досье и на карты.
    const budget = nicheBudget(4);
    const first = testPopulation();
    const second = testPopulation();
    expect(Array.from(second.genomes)).toEqual(Array.from(first.genomes));

    const a = assignNiches(testContent, first, null, budget, evoRng());
    const b = assignNiches(testContent, second, null, budget, evoRng());

    expect(Array.from(second.niches)).toEqual(Array.from(first.niches));
    expect(Array.from(b.centroids)).toEqual(Array.from(a.centroids));
    expect(b.newNiches).toEqual(a.newNiches);
    // Разметка не вырождена: стартовая популяция мутирует по двум генам «Вспышки», и в ней есть
    // больше одной линии — иначе тест был бы зелёным и на популяции клонов.
    expect(nicheCount(first)).toBe(budget.nicheCount);
  });

  it('ниши детерминированы: популяция из двух явно разных штаммов даёт два непустых кластера', () => {
    const pop = twoStrains(runnerGenome(), toughGenome());
    const { centroids } = assignNiches(testContent, pop, null, nicheBudget(2), evoRng());

    const runners = pop.niches[0];
    const tough = pop.niches[pop.size / 2];
    expect(runners).not.toBe(tough);
    for (let slot = 0; slot < pop.size; slot++) {
      expect(pop.niches[slot]).toBe(slot < pop.size / 2 ? runners : tough);
    }
    expect(nicheCount(pop)).toBe(2);

    // Центроид «бегунов» стоит на верхней границе скорости, центроид «панцирных» — на дикой:
    // кластеры не просто непусты, а собраны по тому признаку, которым штаммы и различаются.
    expect(centroids[runners * NICHE_FEATURE_COUNT]).toBe(1000);
    expect(centroids[tough * NICHE_FEATURE_COUNT]).toBe(285);
  });

  it('подпороговый флаговый ген не даёт признака ниши: правило 9 действует и здесь (D226)', () => {
    // §8.9 кластеризует ПО ФЕНОТИПУ, а фенотип — то самое место, где подпороговый флаговый ген
    // считается нулём. Без этого два генома, различающиеся только подпороговым `tower_fear`, ведут
    // себя, выглядят и стоят одинаково, но оказываются в разных точках пространства линий.
    //
    // Из трёх флаговых генов признаками ниш служат два: `tower_fear` и `latency`. `choke_pause`
    // §8.9 исключает вместе с размером группы, предпочтением пути и изменчивостью как «не тело».
    expect(testContent.genes[GENE.tower_fear].phenotypeFeature).toBe(true);
    expect(testContent.genes[GENE.latency].phenotypeFeature).toBe(true);
    expect(testContent.genes[GENE.choke_pause].phenotypeFeature).toBe(false);

    const wild = wildTypeGenome(testContent);
    const base = nicheFeatures(testContent, wild);

    // Порог `tower_fear` — 0.1 диапазона, то есть 100 в единицах хранения; 99 ниже него.
    const below = Int32Array.from(wild);
    below[GENE.tower_fear] = 99;
    below[GENE.latency] = 499;
    expect(Array.from(nicheFeatures(testContent, below))).toEqual(Array.from(base));

    // На границе и выше признак появляется: правило трогает только подпороговую полосу.
    const at = Int32Array.from(wild);
    at[GENE.tower_fear] = 100;
    expect(Array.from(nicheFeatures(testContent, at))).not.toEqual(Array.from(base));
  });

  it('признаки нормируются на полный диапазон гена, а не остаются сырыми (D212)', () => {
    const g = wildTypeGenome(testContent);
    g[GENE.resist_kinetic] = toStorage(0.4, 1000);
    g[GENE.resist_oxidative] = toStorage(0.8, 1000);
    g[GENE.resist_signal] = toStorage(0.8, 1000);
    g[GENE.tower_fear] = toStorage(1, 1000);
    const f = nicheFeatures(testContent, g);

    // Якоря D212 дословно: 0 → 0, 400 → 500, 800 → 1000 при диапазоне 0–0,8.
    expect(f[2]).toBe(500);
    expect(f[3]).toBe(1000);
    expect(f[4]).toBe(0);
    expect(f[7]).toBe(1000);
    // Вес признака — единица у всех: стойкость на своём максимуме даёт ровно столько же, сколько
    // `tower_fear` на своём. Сырое значение дало бы 800 против 1000, то есть вес 0,64.
    expect(f[8]).toBe(f[3]);
  });

  it('speed нормируется формулой D95, а остальные делители берутся из диапазонов genes.json', () => {
    const slow = wildTypeGenome(testContent);
    slow[GENE.speed] = toStorage(0.6, 1000);
    expect(nicheFeatures(testContent, slow)[0]).toBe(0);

    const fast = wildTypeGenome(testContent);
    fast[GENE.speed] = toStorage(2, 1000);
    expect(nicheFeatures(testContent, fast)[0]).toBe(1000);

    // Дикий тип: (1000 − 600) × 1000 / 1400 = 285 при единственном усечении в конце.
    expect(nicheFeatures(testContent, wildTypeGenome(testContent))[0]).toBe(285);

    const wide = wildTypeGenome(testContent);
    wide[GENE.armor_shell] = 15; //                     диапазон 0–30, целочисленный ген
    wide[GENE.regen] = toStorage(1, 1000); //           диапазон 0–4
    wide[GENE.split_on_death] = 1; //                   диапазон 0–3
    wide[GENE.latency] = toStorage(2.5, 1000); //       диапазон 0–5
    const f = nicheFeatures(testContent, wide);
    expect(f[5]).toBe(500);
    expect(f[6]).toBe(250);
    expect(f[12]).toBe(333);
    expect(f[16]).toBe(500);
  });

  it('hp и size дают один составной признак: 17 признаков при 18 генах тела (D165, §8.9)', () => {
    let bodyGenes = 0;
    for (let i = 0; i < GENE_COUNT; i++) if (testContent.genes[i].phenotypeFeature) bodyGenes++;
    expect(bodyGenes).toBe(NICHE_FEATURE_COUNT + 1);

    const wild = wildTypeGenome(testContent);
    expect(nicheFeatures(testContent, wild)).toHaveLength(NICHE_FEATURE_COUNT);
    // `hp·size/6` у дикого типа: 1000 × 1000 / 6000 = 166.
    expect(nicheFeatures(testContent, wild)[1]).toBe(166);

    const heavy = wildTypeGenome(testContent);
    heavy[GENE.hp] = toStorage(4, 1000);
    expect(nicheFeatures(testContent, heavy)[1]).toBe(666);
    // Второго признака у `size` нет: он живёт внутри первого и в одиночку вектор не двигает.
    const big = wildTypeGenome(testContent);
    big[GENE.size] = toStorage(2, 1000);
    const changed = nicheFeatures(testContent, big);
    const base = nicheFeatures(testContent, wild);
    expect(changed[1]).toBe(333);
    for (let i = 0; i < NICHE_FEATURE_COUNT; i++) if (i !== 1) expect(changed[i]).toBe(base[i]);
  });

  it('делитель составного признака — потолок правила 3, а на нём признак равен 1000 ‰ (§8.9, D212)', () => {
    // Проверка ровно того прочтения, на котором стоит нормировка семнадцатого признака: шестёрка
    // §8.9 — это не самостоятельное число формулы, а потолок правила 3 C5 (`hp × size ≤ 6,0`),
    // то есть «свой максимум» признака по D212.
    //
    // Геном взят на верхних границах обоих генов: произведение 8,0 выше потолка, и полная
    // нормализация уменьшает сначала `size` (C5, правило 3) — 6 000 000 / 4000 = 1500. Предел
    // стоимости и потолок адаптации заданы заведомо недостижимыми: проверяется правило 3, а не они.
    const heavy = wildTypeGenome(testContent);
    heavy[GENE.hp] = toStorage(4, 1000);
    heavy[GENE.size] = toStorage(2, 1000);
    normalizeFull(testContent, heavy, {
      ceilingPermille: 1_000_000,
      maxCost: 1_000_000,
      amplitudePermille: OUTBREAK_AMPLITUDE,
    });
    expect(heavy[GENE.hp]).toBe(4000);
    expect(heavy[GENE.size]).toBe(1500);

    // Верх шкалы достигается и равен ровно 1000 ‰ — ось составного признака не длиннее осей
    // остальных шестнадцати, то есть неявного веса масштабом координаты (D212) у него нет. Делитель
    // 8 (произведение сырых диапазонов) дал бы здесь 750 ‰, нормировка с вычитанием минимума — 738.
    expect(nicheFeatures(testContent, heavy)[1]).toBe(1000);

    // Низ шкалы — 58 ‰, а не 0: нуля у составного признака нет, произведение не бывает меньше 0,35.
    const light = wildTypeGenome(testContent);
    light[GENE.hp] = toStorage(0.5, 1000);
    light[GENE.size] = toStorage(0.7, 1000);
    expect(nicheFeatures(testContent, light)[1]).toBe(58);
  });

  it('корзина ниши — min(7, trunc(x × 8 / 1000)): на 1000 ‰ седьмая, а не восьмая (D95)', () => {
    const features = new Int32Array(NICHE_FEATURE_COUNT);
    features[0] = 0;
    features[1] = 124;
    features[2] = 125;
    features[3] = 875;
    features[4] = 999;
    features[5] = 1000;
    const q = quantizeForNiche(features);
    expect(Array.from(q.subarray(0, 6))).toEqual([0, 0, 1, 7, 7, 7]);
    expect(q).toHaveLength(NICHE_FEATURE_COUNT);
    expect(() => quantizeForNiche(new Int32Array(GENE_COUNT))).toThrow(/признак/);
  });

  it('квантований два, и они не взаимозаменяемы: 17 корзин ниши против 22 корзин внешности (D36)', () => {
    const wild = wildTypeGenome(testContent);
    expect(quantizeForNiche(nicheFeatures(testContent, wild))).toHaveLength(NICHE_FEATURE_COUNT);
    expect(quantizeForVisual(wild)).toHaveLength(GENE_COUNT);
  });

  it('k-means++ тратит ровно k розыгрышей: int(n) на первый центроид и weightedPick на остальные (D79)', () => {
    const pop = testPopulation();
    const budget = nicheBudget(4);
    const counted = countingRng(evoRng());
    assignNiches(testContent, pop, null, budget, counted.rng);
    expect(counted.counts).toEqual({ int: budget.nicheCount, permille: 0, chance: 0 });

    // Число итераций на розыгрыши не влияет вовсе: тратит их только инициализация.
    const other = countingRng(evoRng());
    kmeans(populationFeatures(testContent, pop), 3, testContent.tuning.evolution.kmeansIterations * 2, other.rng);
    expect(other.counts.int).toBe(3);
  });

  it('weightedPick тратит один int() и никогда не выбирает нулевой вес (D79, D209)', () => {
    // Веса 0 / 5 / 0 / 4 — нулевой и на левой границе, и в середине ряда.
    const cum = Int32Array.from([0, 5, 5, 9]);
    const seen: number[] = [];
    expect(weightedPick(intRng(0, seen), cum, 4)).toBe(1);
    expect(weightedPick(intRng(4, seen), cum, 4)).toBe(1);
    // Ровно на границе 5 нестрогое сравнение выбрало бы элемент 2 с нулевым весом.
    expect(weightedPick(intRng(5, seen), cum, 4)).toBe(3);
    expect(weightedPick(intRng(8, seen), cum, 4)).toBe(3);
    expect(seen).toEqual([9, 9, 9, 9]);

    // При нулевой сумме — равномерный `int(n)`, и розыгрыш всё равно ровно один (D79).
    const zeros: number[] = [];
    expect(weightedPick(intRng(2, zeros), Int32Array.from([0, 0, 0]), 3)).toBe(2);
    expect(zeros).toEqual([3]);

    // `n` — длина УЧАСТВУЮЩЕГО отрезка, а не всего ряда: сумма берётся из `cum[n − 1]`. Сегодня
    // k-means++ всегда зовёт с `n === cum.length`, а T-0.3.7 (выборка из μ-элиты, §8.11) будет
    // звать с более коротким `n`. Проверяется именно ДИАПАЗОН розыгрыша: сумма с конца всего ряда
    // дала бы `int(900)` вместо `int(7)`, то есть другое обращение к потоку (D79).
    const tail: number[] = [];
    expect(weightedPick(intRng(6, tail), Int32Array.from([3, 7, 7, 900]), 2)).toBe(1);
    expect(tail).toEqual([7]);
  });

  it('сопоставление ниш глобально жадное, а не последовательное по новым кластерам (D209)', () => {
    // Прежние линии стоят в 0 и 100, новые кластеры — в 40 и 10. Расстояния: (N0,P0) = 1600,
    // (N0,P1) = 3600, (N1,P0) = 100, (N1,P1) = 8100. Последовательный обход отдал бы N0 ближайший
    // свободный P0, и N1 достался бы P1 — то есть [0, 1]. Глобальный выбор начинает с самой
    // короткой пары (N1,P0) и даёт [1, 0].
    const prev = centroidRows([0, 100]);
    const next = centroidRows([40, 10]);
    expect(Array.from(matchNiches(next, prev))).toEqual([1, 0]);

    // Ничьих тай-брейк разрешает по ключу «прежний id, затем индекс нового кластера».
    const tie = matchNiches(centroidRows([50, 50]), centroidRows([0, 100]));
    expect(Array.from(tie)).toEqual([0, 1]);

    // Первое поколение: прошлого нет, id раздаются по порядку кластеров.
    expect(Array.from(matchNiches(centroidRows([7, 3, 9]), null))).toEqual([0, 1, 2]);
  });

  it('пустой кластер получает членство точки, а не только координаты (D209)', () => {
    // Полностью одинаковая популяция — случай, который D209 требует проверить особо: все точки
    // уходят в кластер 0 по тай-брейку «меньший индекс», остальные три кластера пусты.
    const pop = clonePopulation(wildTypeGenome(testContent));
    assignNiches(testContent, pop, null, nicheBudget(4), evoRng());

    // Каждому пустому кластеру досталась СВОЯ точка — по одной, в порядке возрастания индекса
    // (расстояния все нулевые, выигрывает меньший индекс). Точка меняет членство, поэтому ниша не
    // схлопывается обратно на следующей итерации, и все четыре линии существуют.
    expect(Array.from(pop.niches.subarray(0, 4))).toEqual([1, 2, 3, 0]);
    expect(nicheCount(pop)).toBe(4);
    let big = 0;
    for (let slot = 0; slot < pop.size; slot++) if (pop.niches[slot] === 0) big++;
    expect(big).toBe(pop.size - 3);
  });

  it('пустому кластеру достаётся самая ДАЛЁКАЯ от своего центроида точка, а не ближайшая (§8.9, D209)', () => {
    // Правило §8.9 «пустой кластер получает точку с наибольшим расстоянием до своего центроида»
    // на клонах не проверяется вовсе: там все расстояния нулевые, и обе ветки берут меньший индекс.
    // Здесь пять точек по двум признакам, и правило решает исход.
    //
    // Зёрна заданы розыгрышами: c0 = точка 4 (1,1), c1 = точка 0 (0,0), c2 = точка 2 (0,2).
    // Итерация 1: точка 1 (0,1) равноудалена от всех трёх (по 1) и по тай-брейку уходит в кластер 0,
    // туда же точка 3 (1,0); разметка [1,0,2,0,0]. Центроид кластера 0 — усечённое среднее
    // (2/3, 2/3) = (0,0) (§17.2), то есть СЛИВАЕТСЯ с центроидом кластера 1.
    // Итерация 2: при равных расстояниях выигрывает меньший индекс, кластер 1 пустеет. Донорами
    // могут быть четыре точки кластера 0, расстояния до (0,0): точка 0 — 0, точки 1 и 3 — по 1,
    // точка 4 — 2. Канон отдаёт точку 4, и центроид кластера 1 становится (1,1) — линия снова
    // отделена. Ближайшая точка (нулевое расстояние) оставила бы кластеру 1 центроид (0,0), слитый
    // с нулевым, и на следующем поколении ниша схлопнулась бы обратно — то, ради чего принят D209.
    const features = featureRows([
      [0, 0],
      [0, 1],
      [0, 2],
      [1, 0],
      [1, 1],
    ]);
    const seen: number[] = [];
    const { assign, centroids } = kmeans(
      features,
      3,
      testContent.tuning.evolution.kmeansIterations,
      scriptedRng([4, 0, 1], seen),
    );
    expect(seen).toEqual([5, 6, 4]); // контракт D79: размер популяции, затем две кумулятивные суммы
    // Правило «ближайшая» дало бы [1, 0, 2, 0, 0] и центроид кластера 1 в (0,0).
    expect(Array.from(assign)).toEqual([0, 0, 2, 0, 1]);
    expect(centroids[0 * NICHE_FEATURE_COUNT]).toBe(0);
    expect(centroids[0 * NICHE_FEATURE_COUNT + 1]).toBe(0);
    expect(centroids[1 * NICHE_FEATURE_COUNT]).toBe(1);
    expect(centroids[1 * NICHE_FEATURE_COUNT + 1]).toBe(1);
    expect(centroids[2 * NICHE_FEATURE_COUNT]).toBe(0);
    expect(centroids[2 * NICHE_FEATURE_COUNT + 1]).toBe(2);
  });

  it('различных векторов меньше, чем кластеров: донор пустого кластера остаётся непустым (D209)', () => {
    // Второй случай, который D209 требует проверить особо (первый — полностью одинаковая
    // популяция): различных векторов два, кластеров три. Третьему зерну взяться неоткуда —
    // кумулятивная сумма после двух центроидов равна нулю, и k-means++ переходит на равномерный
    // розыгрыш, который выдаёт дубль координат.
    //
    // Зёрна: c0 = точка 0 [5], c1 = точка 1 [0], c2 = точка 2 [0] (дубль c1). Точки 1 и 2 уходят в
    // кластер 1 по тай-брейку, кластер 2 пуст. Донор обязан содержать больше одной точки, поэтому
    // единственный кандидат — кластер 1, и из двух его точек (обе на расстоянии 0) выигрывает
    // меньший индекс. Итог — три непустых кластера.
    //
    // Без условия «донор обязан остаться непустым» пустой кластер забрал бы единственную точку
    // кластера 0 и опустошил бы его: `centroidsOf` выдал бы кластеру 0 нулевую строку, ниша исчезла
    // бы, а стабильный id линии на следующем поколении переехал.
    const seen: number[] = [];
    const { assign, centroids } = kmeans(
      featureRows([[5], [0], [0]]),
      3,
      testContent.tuning.evolution.kmeansIterations,
      scriptedRng([0, 0, 2], seen),
    );
    expect(seen).toEqual([3, 50, 3]); // третий розыгрыш — равномерный по числу точек: сумма нулевая
    expect(Array.from(assign)).toEqual([0, 2, 1]);
    expect([0, 1, 2].map((c) => centroids[c * NICHE_FEATURE_COUNT])).toEqual([5, 0, 0]);
  });

  it('кумулятивная сумма k-means++ набирается по возрастанию слота (§17.2, D79)', () => {
    // Порядок обхода точек — не деталь цикла: он решает, КАКАЯ точка станет очередным центроидом,
    // а с ней едут разметка ниш, стабильные id линий, квоты §8.7 и доли состава §8.11. Счётчиком
    // розыгрышей это не ловится — диапазоны обращений к потоку у обоих порядков одинаковы.
    //
    // Три точки по одной оси: 0, 10, 1000. Первый центроид — точка 0. Квадраты расстояний 0, 100,
    // 1 000 000; кумулятивная сумма по возрастанию слота — [0, 100, 1000100], и розыгрыш 50 берёт
    // первый индекс со строго большей суммой, то есть точку 1. Обход по убыванию дал бы
    // [1000000, 1000100, 1000100] и на том же розыгрыше — точку 2, а с ней разметку [0, 0, 1] и
    // центроиды 5 и 1000.
    //
    // Итерация здесь одна намеренно: на восьми обе разметки сходятся к одной, и перестановка
    // перестаёт быть видимой — а поколение она всё равно разводит, потому что центроиды поколения
    // едут в следующее (грабля карточки).
    const seen: number[] = [];
    const { assign, centroids } = kmeans(featureRows([[0], [10], [1000]]), 2, 1, scriptedRng([0, 50], seen));
    expect(seen).toEqual([3, 1000100]);
    expect(Array.from(assign)).toEqual([0, 1, 1]);
    expect([0, 1].map((c) => centroids[c * NICHE_FEATURE_COUNT])).toEqual([0, 505]);
  });

  it('центроиды прошлого поколения восстанавливаются из genomes и niches без нового поля (D209)', () => {
    // Грабля карточки: центроидов не хранит ни `Population`, ни формат реплея. Работает это ровно
    // потому, что цикл k-means заканчивается пересчётом центроидов — иначе возвращённые центроиды
    // отвечали бы разметке предыдущей итерации, и восстановленные разошлись бы с ними.
    const pop = testPopulation();
    const budget = nicheBudget(4);
    const { centroids } = assignNiches(testContent, pop, null, budget, evoRng());

    const restored = centroidsOf(populationFeatures(testContent, pop), pop.niches, budget.nicheCount);
    expect(Array.from(restored)).toEqual(Array.from(centroids));

    // Проверка выше сошедшуюся разметку не различает: после восьми итераций центроиды уже не
    // двигаются, и пересчёт в начале итерации дал бы тот же ответ. Поэтому то же свойство
    // проверяется на ОДНОЙ итерации, где разметка ещё не сошлась: вернуть она обязана центроиды
    // своей же разметки, а не разыгранные k-means++ зёрна.
    const features = populationFeatures(testContent, pop);
    const single = kmeans(features, budget.nicheCount, 1, evoRng());
    expect(Array.from(single.centroids)).toEqual(Array.from(centroidsOf(features, single.assign, budget.nicheCount)));
  });

  it('id ниши переживает поколение: штамм сохраняет прежний id при другом порядке слотов (§8.9)', () => {
    const budget = nicheBudget(2);
    const first = twoStrains(runnerGenome(), toughGenome());
    const gen1 = assignNiches(testContent, first, null, budget, evoRng());
    const runnerId = first.niches[0];
    const toughId = first.niches[first.size / 2];
    expect(gen1.newNiches).toEqual([0, 1]);

    // Второе поколение: те же два штамма, но переставленные местами, — номера кластеров k-means
    // зависят от порядка точек и розыгрыша, а стабильный id обязан следовать за штаммом.
    const second = twoStrains(toughGenome(), runnerGenome());
    const gen2 = assignNiches(testContent, second, gen1.centroids, budget, evoRng(GENERATION + 1));
    expect(second.niches[0]).toBe(toughId);
    expect(second.niches[second.size / 2]).toBe(runnerId);
    // Новых линий нет: оба кластера сопоставлены с прошлым поколением.
    expect(gen2.newNiches).toEqual([]);
    // Возвращённые центроиды снова индексированы стабильным id, поэтому их можно передать дальше.
    expect(gen2.centroids[runnerId * NICHE_FEATURE_COUNT]).toBe(1000);
    expect(gen2.centroids[toughId * NICHE_FEATURE_COUNT]).toBe(285);
  });

  it('число ниш берётся из budget.nicheCount, а не из разметки (D209)', () => {
    for (const k of [3, 4, 5]) {
      const pop = testPopulation();
      const { centroids } = assignNiches(testContent, pop, null, nicheBudget(k), evoRng());
      expect(centroids).toHaveLength(k * NICHE_FEATURE_COUNT);
      expect(nicheCount(pop)).toBe(k);
      for (let slot = 0; slot < pop.size; slot++) expect(pop.niches[slot]).toBeLessThan(k);
    }
  });

  it('прошлые центроиды другого числа ниш отвергаются, а не режутся молча (D209)', () => {
    const pop = testPopulation();
    const prev = assignNiches(testContent, pop, null, nicheBudget(4), evoRng()).centroids;
    expect(() => assignNiches(testContent, testPopulation(), prev, nicheBudget(3), evoRng())).toThrow(/nicheCount/);
    expect(() => kmeans(populationFeatures(testContent, pop), pop.size + 1, 8, evoRng())).toThrow(/k =/);
    expect(() => kmeans(populationFeatures(testContent, pop), 4, 0, evoRng())).toThrow(/итерац/);
  });

  it('nicheCount считает различные id разметки и не заменяет собой k отбора (D209)', () => {
    const pop = emptyPopulation(GENERATION);
    for (let slot = 0; slot < pop.size; slot++) pop.niches[slot] = slot < 10 ? 0 : 2;
    expect(nicheCount(pop)).toBe(2);
  });

  it('порядок 17 признаков — порядок §8.9: каждый признак опознаётся своим значением', () => {
    // Порядок вектора — часть контракта, и проверяется он единственным способом, который ловит
    // перестановку: каждому признаку задано СВОЁ различимое значение. Прежняя проверка сравнивала
    // признаки друг с другом на диком типе, где шесть из них равны нулю, а два — тысяче, и
    // перестановка `decoy` с `swarm` или `resist_signal` с `tower_fear` проходила мимо неё.
    // Цена перестановки — не арифметика: D115 берёт имя линии по ИНДЕКСУ признака с максимальным
    // отклонением, то есть тихая перестановка переименовала бы линии.
    const g = wildTypeGenome(testContent);
    g[GENE.speed] = toStorage(0.74, 1000); //            (740 − 600) × 1000 / 1400 = 100
    g[GENE.hp] = toStorage(1.5, 1000); //                1500 × 1200 / 6000 = 300
    g[GENE.size] = toStorage(1.2, 1000);
    g[GENE.resist_kinetic] = toStorage(0.32, 1000); //   × 1000 / 800 = 400
    g[GENE.resist_oxidative] = toStorage(0.4, 1000); //  × 1000 / 800 = 500
    g[GENE.resist_enzymatic] = toStorage(0.48, 1000); // × 1000 / 800 = 600
    g[GENE.armor_shell] = 21; //                        × 1000 / 30  = 700
    g[GENE.regen] = toStorage(3.2, 1000); //            × 1000 / 4000 = 800
    g[GENE.resist_signal] = toStorage(0.6, 1000); //    × 1000 / 800 = 750
    g[GENE.tower_fear] = toStorage(0.65, 1000); //      диапазон 0–1
    g[GENE.decoy] = toStorage(0.55, 1000);
    g[GENE.swarm] = toStorage(0.45, 1000);
    g[GENE.burrow] = toStorage(0.35, 1000);
    g[GENE.split_on_death] = 1; //                      × 1000 / 3 = 333
    g[GENE.camouflage] = toStorage(0.25, 1000);
    g[GENE.spores] = toStorage(0.15, 1000);
    g[GENE.toxin] = toStorage(0.05, 1000);
    g[GENE.latency] = toStorage(4.5, 1000); //          × 1000 / 5000 = 900

    // Семнадцать различных чисел: любая перестановка любых двух признаков красит тест.
    expect(Array.from(nicheFeatures(testContent, g))).toEqual([
      100, 300, 400, 500, 600, 700, 800, 750, 650, 550, 450, 350, 333, 250, 150, 50, 900,
    ]);
  });

  it('расстояние — сумма КВАДРАТОВ разностей, а не сумма модулей (§8.9)', () => {
    // Метрика — не косметика: от неё зависит само разбиение на ниши, а значит id линий, квоты
    // отбора §8.7 и доли состава §8.11. Пример подобран так, что две метрики дают РАЗНЫЙ ответ:
    // пара (N0,P0) — разности (60, 0): квадратов 3600, модулей 60;
    // пара (N1,P0) — разности (40, 40): квадратов 3200, модулей 80.
    // По квадратам первой разбирается (N1,P0), и N1 получает id 0; по модулям — (N0,P0).
    const prev = featureRows([
      [0, 0],
      [1000, 1000],
    ]);
    const next = featureRows([
      [60, 0],
      [40, 40],
    ]);
    expect(Array.from(matchNiches(next, prev))).toEqual([1, 0]);
  });

  it('у признаков нет весов, и в расстояние входят все семнадцать (D212, §8.9)', () => {
    // Семнадцать новых кластеров, у каждого отклонение 100 ‰ по СВОЕМУ признаку, и один прежний
    // центроид в нуле. При равном весе всех признаков расстояния равны, и жадный выбор пар
    // разрешает ничью тай-брейком «меньший индекс кластера» — id 0 достаётся кластеру 0, остальные
    // получают свободные id по порядку.
    //
    // Тест ловит сразу два запрета. (1) Вектор весов D212 запрещает: с весами расстояния перестают
    // быть равными, и id 0 уезжает к признаку с наименьшим весом. (2) Выпадение любого признака из
    // цикла: у его кластера расстояние стало бы нулевым, и id 0 достался бы ему — в частности,
    // семнадцатый признак `latency` из суммы выбросить нельзя.
    const rows: number[][] = [];
    for (let f = 0; f < NICHE_FEATURE_COUNT; f++) {
      const row = new Array<number>(NICHE_FEATURE_COUNT).fill(0);
      row[f] = 100;
      rows.push(row);
    }
    const expected = Array.from({ length: NICHE_FEATURE_COUNT }, (_unused, i) => i);
    const prevAtZero = featureRows([[0]]); // единственный прежний центроид — начало координат
    expect(Array.from(matchNiches(featureRows(rows), prevAtZero))).toEqual(expected);
  });

  it('при равных расстояниях побеждает меньший индекс кластера, в том числе среди кластеров ≥ 1 (§8.9)', () => {
    // Четыре точки по одной оси: 100 — ровно посередине между 0 и 200, и далёкая 5000. Зёрна
    // k-means++ заданы розыгрышами явно, поэтому кластеры 1 и 2 встают в 0 и 200, а кластер 0 —
    // в 5000: ничья, в которой кластер 0 НЕ участвует. Прежняя проверка ловила тай-брейк только
    // на клонах, где в ничьей всегда был кластер 0, и обход по убыванию проходил мимо неё.
    const features = featureRows([[100], [0], [200], [5000]]);
    const seen: number[] = [];
    const { assign } = kmeans(
      features,
      3,
      testContent.tuning.evolution.kmeansIterations,
      scriptedRng([3, 24010000, 10000], seen),
    );
    // Диапазоны розыгрышей — тот же контракт D79: размер популяции, затем две кумулятивные суммы.
    expect(seen).toEqual([4, 72050000, 50000]);
    // Точка 100 равноудалена от кластеров 1 и 2 (по 10000) и уходит в 1. Обход по убыванию отдал
    // бы её кластеру 2 и дал бы [2, 1, 2, 0].
    expect(Array.from(assign)).toEqual([1, 1, 2, 0]);
  });

  it('число итераций Ллойда берётся из ручки evolution.kmeansIterations, а не из литерала (§8.9, §18.5)', () => {
    const budget = nicheBudget(4);
    const features = populationFeatures(testContent, testPopulation());
    const iterations = testContent.tuning.evolution.kmeansIterations;
    const oneIteration = contentWithTuning((t) => {
      t.evolution.kmeansIterations = 1;
    });

    // «Одна итерация сходится не туда, куда восемь» — свойство пары (популяция, зерно k-means++), а
    // не кода: на части пар Ллойд сходится за первый шаг, и тогда сдвиг ручки разметку не двигает
    // вовсе, а проверка «ручка читается» становилась бы тавтологией. Популяцию двигает калибровка
    // (амплитуда мутаций, темп выпуска), поэтому поколение потока подбирается: берётся первое
    // из пробных, на котором разметки при одной и при восьми итерациях расходятся. Нет такого —
    // сломана фикстура, и тест говорит об этом, а не проходит молча.
    const differs = (generation: number): boolean =>
      Array.from(kmeans(features, budget.nicheCount, 1, evoRng(generation)).assign).join() !==
      Array.from(kmeans(features, budget.nicheCount, iterations, evoRng(generation)).assign).join();
    let generation = GENERATION;
    while (generation < GENERATION + KMEANS_PROBE_STREAMS && !differs(generation)) generation++;
    expect(generation, 'среди пробных потоков нет такого, где одна и восемь итераций расходятся').toBeLessThan(
      GENERATION + KMEANS_PROBE_STREAMS,
    );

    const tuned = testPopulation();
    assignNiches(testContent, tuned, null, budget, evoRng(generation));
    expect(Array.from(tuned.niches)).toEqual(
      Array.from(kmeans(features, budget.nicheCount, iterations, evoRng(generation)).assign),
    );

    // Сдвиг ручки двигает разметку: ручка действительно читается, а не подменена литералом. На
    // первом поколении `matchNiches` раздаёт id по порядку кластеров, поэтому `niches` — это и
    // есть `assign`, и сравнивать можно напрямую.
    const single = testPopulation();
    assignNiches(oneIteration, single, null, budget, evoRng(generation));
    expect(Array.from(single.niches)).toEqual(
      Array.from(kmeans(features, budget.nicheCount, 1, evoRng(generation)).assign),
    );
    // …и одна итерация сходится не туда, куда восемь, — то есть закреплён и сам счётчик цикла.
    expect(Array.from(single.niches)).not.toEqual(Array.from(tuned.niches));
  });

  it('центроид — усечённое среднее, и режим округления закреплён числом (D220, §17.2)', () => {
    // Две точки в одном кластере, признак 0 равен 0 и 5: среднее 2,5. Усечение даёт 2, округление
    // «половина вверх» дало бы 3. Тест восстановления центроидов этой разницы не видит — обе его
    // стороны считает одна и та же функция.
    //
    // ⚠ §8.9 режима округления для центроида не задаёт вовсе; здесь стоит `Math.trunc` правила
    // §17.2 «деление только `Math.trunc(a / b)`», и это прочтение вынесено вопросом владельцу, а
    // не выбрано молча. Ответ меняет одну строку `centroidsOf` и это число.
    const centroids = centroidsOf(featureRows([[0], [5]]), Uint8Array.from([0, 0]), 1);
    expect(centroids[0]).toBe(2);
  });
});

/**
 * T-0.3.6 · отбор μ+λ, шаг поколения и общий конвейер.
 *
 * Первыми стоят три теста критерия карточки — все названы её формулировкой дословно («элита
 * занимает слоты 0-15»), чтобы фильтр `-t` находил их разом: состав и оценки слотов после `evolve`,
 * правило «`elite[i]` ложится в слот `i`» и журнал происхождения потомков.
 *
 * Остальное закрывает то, чего критерий не видит:
 *
 * - **§8.7 — квоты ниш.** `perNiche = floor(μ / k)` = 5 / 4 / 3 при k = 3 / 4 / 5; остаток
 *   `μ − perNiche × k` и недобор ниш добираются ЛУЧШИМИ ГЛОБАЛЬНО среди невыбранных, а не внутри
 *   ниш. Разметка примеров подобрана так, что «шестнадцать лучших глобально» и «по кругу внутри
 *   ниш» дают другой ответ, — иначе тест проходил бы при любой из трёх реализаций;
 * - **D31 — слот 0–15 = ранг.** Квоты дают элиту, сгруппированную по нишам; порядок задаёт
 *   последняя сортировка. Без неё `weightedPick` состава волны (§8.11) строил бы кумулятивную
 *   сумму в другом порядке и по тому же розыгрышу выбирал бы другой геном, а `eliteIndex` карты
 *   указывал бы на чужой (D26). Критерий «элита занимает слоты 0-15» этого не ловит;
 * - **D89 — тай-брейк.** На равных оценках (шестнадцать диких типов стартовой популяции дают
 *   ровно это) состав элиты обязан решаться номером слота, а не алгоритмом сортировки движка;
 * - **§8.17 и D26 — `elite[i]` в слот `i`.** Разметка теста делает элиту НЕ совпадающей с
 *   глобальной шестнадцаткой, и геном каждого слота сверяется с геномом своей элиты И с геномом
 *   соседней: перестановка внутри слотов 0–15 иначе всплыла бы только на дне 4, картой с чужим
 *   геномом;
 * - **§8.7, преамбула — приспособленность едет вместе с геномом.** Запись элиты `i` — это запись
 *   слота `elite[i]` прошлой популяции, а не слота `i`: перепутав, оценка досталась бы чужому
 *   слоту, и взвешенная выборка состава волны считала бы её чужой приспособленностью;
 * - **D208 — своя запись «не оценён» на каждого потомка.** Общего замороженного экземпляра нет:
 *   записи разные объекты, массивы телеметрии размерены по расстановке и биому;
 * - **D79 — число розыгрышей.** `evolve` тратит `1 + 2k + c` обращений к `rng.evo` на потомка —
 *   `1 + 2k` из них `int()`, потому что `signedPermille` по D79 тоже тянет `int(2001)`, — а
 *   `stepGeneration` не добавляет своих вовсе; считается обёрткой над `Rng`, а не глазами;
 * - **§8.2 — порядок шести шагов.** Шаги 2 и 5 идут по ОДНОМУ потоку `rng.evo`, поэтому порядок
 *   виден в геномах: `evolve`, начатый со свежего потока, даёт другую популяцию;
 * - **D202 — `completedWave` против `targetWave`.** Оценка идёт против бюджета следующей волны, а
 *   потолок адаптации считается от завершённой; скрытый ±1 даёт не ошибку, а другую популяцию,
 *   поэтому сиды оценки сверяются с формулой §8.6 и расхождение отвергается вслух;
 * - **§8.10 — пустое состояние разнообразия.** Мягкие меры дня 3 выключены: потомков ровно 48, все
 *   с реальным родителем, и ни один не мутирует по трём генам, как мера (б) дала бы малой нише.
 *
 * Эталоны выписаны числами и посчитаны по документам вручную (§17.2 действует и на `test/**`):
 * μ = 16 и λ = 48 — ручки `evolution.mu` и `evolution.lambda`, k = 4 — `difficulty.outbreak.niches`,
 * `perNiche` = 5 / 4 / 3 при k = 3 / 4 / 5, бюджет генов «Вспышки» — 2.
 */
describe('T-0.3.6 · отбор μ+λ, шаг поколения, общий конвейер', () => {
  /** Мест в журнале мутаций одного слота — `mutatedGenes` = 64 × 3 (§8.3). */
  const MUTATED_STRIDE = 3;

  /** Поток `rng.evo` поколения: им идут шаги 2 и 5 конвейера (§17.3, §8.2). */
  function evoRng(generation: number = GENERATION): Rng {
    return stream(MASTER_SEED, 'evo', generation);
  }

  /** Запись приспособленности с заданным значением; остальные поля нулевые, телеметрия своя (D208). */
  function fitnessList(values: readonly number[], layout: Layout = testLayout()): Fitness[] {
    const out: Fitness[] = [];
    for (const value of values) {
      out.push({
        value,
        coreDamage: 0,
        progress: 0,
        lifetime: 0,
        absorbed: 0,
        penalty: 0,
        telemetry: emptyTelemetry(layout, testBiome),
      });
    }
    return out;
  }

  /** Оценки «чем меньше слот, тем выше приспособленность»: слот `s` получает `size − s`. */
  function descendingValues(size: number): number[] {
    const values: number[] = [];
    for (let slot = 0; slot < size; slot++) values.push(size - slot);
    return values;
  }

  /**
   * Обратные оценки: слот `s` получает `s`, то есть лучший геном сидит в ПОСЛЕДНЕМ слоте.
   *
   * Фикстура нужна ровно одному свойству — порядку выдачи элиты (D31). На убывающих оценках порядок
   * ранга и порядок слота совпадают тождественно, и выдача «по возрастанию слота» неотличима от
   * выдачи «по убыванию оценки»: обе дают один и тот же массив. Здесь они противоположны.
   */
  function ascendingValues(size: number): number[] {
    const values: number[] = [];
    for (let slot = 0; slot < size; slot++) values.push(slot);
    return values;
  }

  /** Разметка ниш по правилу: id каждого слота считается функцией, а не переписывается списком. */
  function nichesBy(size: number, at: (slot: number) => number): Uint8Array {
    const niches = new Uint8Array(size);
    for (let slot = 0; slot < size; slot++) niches[slot] = at(slot);
    return niches;
  }

  /** Популяция без геномов: `select` читает только размеры, разметку и приспособленность. */
  function markedPopulation(niches: Uint8Array): Population {
    const pop = emptyPopulation(GENERATION);
    pop.niches.set(niches);
    return pop;
  }

  /** Бюджет мутаций с явно заданным числом ниш: k — ручка сложности (D201, D213), а не число теста. */
  function nicheBudget(k: number): MutationBudget {
    return { ...testBudget(), nicheCount: k };
  }

  /**
   * Разметка, при которой лучшие геномы собраны в ОДНОЙ нише: квоты §8.7 дают тогда элиту, не
   * совпадающую с глобальной шестнадцаткой, и любая перестановка слотов видна.
   *
   * При `k = 4` и убывающих оценках квоты дают по четыре лучших из каждой ниши:
   * ниша 3 — слоты 0–3, ниша 0 — 16–19, ниша 1 — 32–35, ниша 2 — 48–51; остаток `16 − 4 × 4` = 0.
   */
  function concentratedNiche(slot: number): number {
    if (slot < 16) return 3;
    if (slot < 32) return 0;
    if (slot < 48) return 1;
    return 2;
  }

  /** Ожидаемая элита той же разметки при `k = 4`, посчитанная по §8.7 вручную. */
  const CONCENTRATED_ELITE = [0, 1, 2, 3, 16, 17, 18, 19, 32, 33, 34, 35, 48, 49, 50, 51];

  /** Стартовая популяция с этой разметкой: геномы настоящие, разметка — теста. */
  function concentratedPopulation(): Population {
    const pop = testPopulation();
    pop.niches.set(nichesBy(pop.size, concentratedNiche));
    return pop;
  }

  /**
   * Завершённая волна, на которой предел стоимости у завершённой и целевой волн РАЗЛИЧАЕТСЯ.
   *
   * До неё минимум бюджета оценки D30 зажимает `B_eval` в 60 на обеих волнах сразу, и предел
   * стоимости выходит один и тот же — 30, — то есть ±1 в номере волны проходит молча. Тот же приём
   * («взять волну, где минимум D30 уже не действует») закрывает эту слепоту у T-0.3.4.
   */
  const COSTLY_WAVE = 5;

  /**
   * Популяция у самого предела стоимости волны `COSTLY_WAVE`: все 64 генома дешевле предела
   * завершённой волны, но мутация одного гена вправе его перешагнуть.
   *
   * Без такой фикстуры правило 7 не задевается вовсе: дикий тип стоит 10 при пределе 30–40, и любой
   * предел стоимости — что верный, что перевёрнутый — даёт одну и ту же популяцию. Числа здесь не
   * эталон, а фикстура: свойство, которое от них требуется, тест проверяет сам.
   */
  function costlyPopulation(): Population {
    const pop = emptyPopulation(GENERATION);
    const wild = wildTypeGenome(testContent);
    for (let slot = 0; slot < pop.size; slot++) {
      pop.genomes.set(wild, slot * GENE_COUNT);
      const g = genomeAt(pop, slot);
      g[GENE.hp] = wild[GENE.hp] + 600 + slot * 4;
      g[GENE.speed] = wild[GENE.speed] + 500;
      g[GENE.resist_kinetic] = 600;
    }
    return pop;
  }

  /** Наибольшая стоимость среди потомков — слоты 16–63 (§8.7). */
  function maxOffspringCost(pop: Population): number {
    let max = 0;
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      max = Math.max(max, creatureCost(testContent, genomeAt(pop, slot)));
    }
    return max;
  }

  /** 22 слова генома слота списком — сравнение геномов идёт побайтово, а не по ссылке. */
  function genomeWords(pop: Population, slot: number): number[] {
    return Array.from(genomeAt(pop, slot));
  }

  /** Индексы мутировавших генов слота: `−1` — пустое место (§8.3). */
  function mutatedRow(pop: Population, slot: number): number[] {
    return Array.from(pop.mutatedGenes.subarray(slot * MUTATED_STRIDE, (slot + 1) * MUTATED_STRIDE));
  }

  /** Сколько генов мутировало у слота — длина строки журнала без пустых мест. */
  function mutatedCount(pop: Population, slot: number): number {
    let count = 0;
    for (const gene of mutatedRow(pop, slot)) if (gene >= 0) count++;
    return count;
  }

  it('элита занимает слоты 0-15: первые 16 слотов — элита с сохранённой оценкой, остальные — потомки «не оценён»', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());

    expect(next.population.generation).toBe(pop.generation + 1);
    expect(next.fitness.length).toBe(pop.size);
    for (let i = 0; i < pop.eliteCount; i++) {
      // Оценка СОХРАНЕНА: это запись слота `elite[i]`, а не слота `i` прошлой популяции.
      expect(next.fitness[i]).toEqual(fitness[elite[i]]);
      expect(next.population.parentIndex[i]).toBe(-1);
      expect(mutatedRow(next.population, i)).toEqual([-1, -1, -1]);
    }
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      expect(next.fitness[slot].value).toBe(UNEVALUATED);
      expect(next.fitness[slot].penalty).toBe(0);
      expect(next.fitness[slot].coreDamage).toBe(0);
    }
  });

  it('элита занимает слоты 0-15: elite[i] ложится ровно в слот i, а не в каком-нибудь порядке (§8.17, D26)', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    // Разметка выбрана так, что элита НЕ совпадает с шестнадцаткой лучших глобально: перестановка
    // внутри слотов 0–15 иначе была бы неотличима от порядка «по убыванию оценки».
    expect(Array.from(elite)).toEqual(CONCENTRATED_ELITE);

    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());
    for (let i = 0; i < pop.eliteCount; i++) {
      expect(genomeWords(next.population, i)).toEqual(genomeWords(pop, elite[i]));
      expect(next.population.niches[i]).toBe(pop.niches[elite[i]]);
    }
    // И соседний геном в этот слот не ложится: у стартовой популяции все 64 генома различны, и
    // сдвиг на единицу тест обязан видеть (D26 — `composeWave` ищет геном карты по слоту).
    expect(genomeWords(next.population, 4)).not.toEqual(genomeWords(pop, elite[5]));

    // ⚠ И то же самое на ОБРАТНЫХ оценках, без которых проверка выше не проверяет ПОРЯДОК вовсе.
    // При убывающих оценках ранг слота тождественно совпадает с его номером, поэтому
    // `CONCENTRATED_ELITE` сам идёт по возрастанию — и «нормализовать порядок элиты перед
    // раскладкой» (самая вероятная форма нарушения D26: пересортировать `elite` по возрастанию
    // слота) на нём не меняет ничего. Здесь лучший геном сидит в слоте 63, элита идёт по УБЫВАНИЮ
    // слота, и любая перестановка внутри неё видна первым же слотом.
    const reversed = fitnessList(ascendingValues(pop.size));
    const reversedElite = select(pop, reversed, pop.niches, budget);
    expect(Array.from(reversedElite)).toEqual([63, 62, 61, 60, 47, 46, 45, 44, 31, 30, 29, 28, 15, 14, 13, 12]);

    const flipped = evolve(testContent, pop, reversed, reversedElite, budget, testLimits(), evoRng(), emptyDiversity());
    for (let i = 0; i < pop.eliteCount; i++) {
      expect(genomeWords(flipped.population, i)).toEqual(genomeWords(pop, reversedElite[i]));
      expect(flipped.population.niches[i]).toBe(pop.niches[reversedElite[i]]);
      // Оценки здесь все различны (0…63), поэтому та же проверка держит и вторую половину правила
      // §8.7: приспособленность едет вместе с геномом, а не остаётся при номере слота.
      expect(flipped.fitness[i]).toEqual(reversed[reversedElite[i]]);
    }
  });

  it('элита занимает слоты 0-15: по три потомка на родителя, parentIndex указывает на слот родителя', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());

    const children = new Int32Array(pop.eliteCount);
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      const parent = next.population.parentIndex[slot];
      expect(parent).toBeGreaterThanOrEqual(0);
      expect(parent).toBeLessThan(pop.eliteCount);
      // Раскладка §8.17: слот `16 + p × 3 + c` — потомок `c` родителя `p`.
      expect(parent).toBe(Math.trunc((slot - pop.eliteCount) / 3));
      children[parent]++;
      expect(mutatedCount(next.population, slot)).toBeGreaterThanOrEqual(1);
    }
    expect(Array.from(children)).toEqual(new Array<number>(pop.eliteCount).fill(3));
  });

  it('квоты ниш дают perNiche = floor(μ / k) лучших из каждой ниши, а остаток — лучшим глобально (§8.7)', () => {
    const size = 64;
    const fitness = fitnessList(descendingValues(size));

    // k = 3: perNiche = 5, остаток `16 − 5 × 3` = 1. Ниши по 22 / 21 / 21 слота подряд, оценки
    // убывают со слотом — значит лучшие пятёрки это начала ниш, а единственный остаток уходит
    // лучшему НЕВЫБРАННОМУ глобально, то есть слоту 5, а не четвёртому из какой-нибудь ниши.
    const three = markedPopulation(nichesBy(size, (slot) => (slot < 22 ? 0 : slot < 43 ? 1 : 2)));
    expect(Array.from(select(three, fitness, three.niches, nicheBudget(3)))).toEqual([
      0, 1, 2, 3, 4, 5, 22, 23, 24, 25, 26, 43, 44, 45, 46, 47,
    ]);

    // k = 5: perNiche = 3, остаток 1. Лучшие геномы собраны в нише 4 (слоты 0–15), поэтому «взять
    // шестнадцать лучших глобально» дало бы [0…15] — другой ответ.
    const five = markedPopulation(
      nichesBy(size, (slot) => (slot < 16 ? 4 : slot < 28 ? 0 : slot < 40 ? 1 : slot < 52 ? 2 : 3)),
    );
    expect(Array.from(select(five, fitness, five.niches, nicheBudget(5)))).toEqual([
      0, 1, 2, 3, 16, 17, 18, 28, 29, 30, 40, 41, 42, 52, 53, 54,
    ]);
  });

  it('k отбора — budget.nicheCount, а не число НАСЕЛЁННЫХ ниш: пустая ниша не поднимает perNiche (D209)', () => {
    const size = 64;
    const fitness = fitnessList(descendingValues(size));
    // Ниша 3 ряда `0…k−1` пуста — ровно схлопнувшийся кластер, которым D209 и объясняет запрет
    // выводить k из разметки. При k = 4 квота `perNiche = floor(16 / 4)` = 4: три населённые ниши
    // берут по четыре, и ЧЕТЫРЕ места уходят глобальному добору. Вывели бы k из разметки — вышло
    // бы 3, `perNiche` = 5 и другая элита, то есть давление на разнообразие ослабло бы ровно в тот
    // момент, когда популяция его теряет.
    //
    // Остальные фикстуры этого блока населяют все ниши ряда, и на них подмена k неотличима;
    // проверка через отказ (id вне ряда `0…k−1`) ловит только грубую форму `k = max(niches) + 1`.
    const pop = markedPopulation(nichesBy(size, (slot) => (slot < 22 ? 0 : slot < 43 ? 1 : 2)));
    expect(Array.from(select(pop, fitness, pop.niches, nicheBudget(4)))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 22, 23, 24, 25, 43, 44, 45, 46,
    ]);
  });

  it('недобор ниши добирается лучшими глобально среди невыбранных, а не внутри ниш (§8.7)', () => {
    const size = 64;
    const fitness = fitnessList(descendingValues(size));
    // Ниша 2 — из одного слота 63, и он худший в популяции. Квота даёт 4 + 4 + 1 + 4 = 13 мест,
    // недостающие три — лучшие невыбранные глобально (слоты 4, 5, 6), а не пятые своих ниш.
    const pop = markedPopulation(nichesBy(size, (slot) => (slot === 63 ? 2 : slot < 21 ? 0 : slot < 42 ? 1 : 3)));
    expect(Array.from(select(pop, fitness, pop.niches, nicheBudget(4)))).toEqual([
      0, 1, 2, 3, 4, 5, 6, 21, 22, 23, 24, 42, 43, 44, 45, 63,
    ]);
  });

  it('элита возвращается по убыванию приспособленности: слот 0–15 = ранг (D31)', () => {
    const pop = markedPopulation(nichesBy(64, concentratedNiche));
    const fitness = fitnessList(descendingValues(pop.size));
    const elite = select(pop, fitness, pop.niches, testBudget());

    // Квоты дают элиту, сгруппированную по нишам; порядок задаёт последняя сортировка.
    for (let i = 1; i < elite.length; i++) {
      expect(fitness[elite[i]].value).toBeLessThanOrEqual(fitness[elite[i - 1]].value);
    }
    expect(elite[0]).toBe(0);

    // ⚠ И то же самое на ОБРАТНЫХ оценках, без которых проверка выше не проверяет ничего: при
    // убывающих оценках «ранг» и «номер слота» — один и тот же порядок, поэтому выдача по
    // возрастанию слота (самое естественное прочтение «квоты → шестнадцать индексов») проходит её
    // насквозь. Здесь лучший геном сидит в слоте 63, и ответ развёрнут целиком.
    //
    // Эталон посчитан по §8.7 вручную: k = 4, `perNiche = 4`, остаток 0; лучшие четвёрки ниш —
    // 31…28 (ниша 0, слоты 16–31), 47…44 (ниша 1), 63…60 (ниша 2), 15…12 (ниша 3), — а выдаёт их
    // §8.7 в общем порядке убывания оценки, то есть начиная с 63.
    const reversed = fitnessList(ascendingValues(pop.size));
    expect(Array.from(select(pop, reversed, pop.niches, nicheBudget(4)))).toEqual([
      63, 62, 61, 60, 47, 46, 45, 44, 31, 30, 29, 28, 15, 14, 13, 12,
    ]);
  });

  it('при равных оценках состав и порядок элиты решает номер слота, а не алгоритм сортировки (D89)', () => {
    // Ровно случай стартовой популяции: шестнадцать диких типов дают одинаковую приспособленность.
    //
    // ⚠ Что этот тест ловит, а что нет. `Array.prototype.sort` устойчив по стандарту с ES2019, и на
    // возрастающем исходном порядке отсутствие второго ключа дало бы тот же ответ — то есть
    // пропажу ключа тест не видит; её держит сам конфиг (`no-restricted-*` не про это) и разбор в
    // шапке `select`. Ловит он ключ ПЕРЕВЁРНУТЫЙ (`b − a` вместо `a − b`) и любую выдачу, где при
    // равенстве оценок вперёд выходит больший слот, — а это и есть форма ошибки D27, на которую
    // ссылается D89.
    const size = 64;
    const pop = markedPopulation(nichesBy(size, (slot) => slot % 4));
    const fitness = fitnessList(new Array<number>(size).fill(5000));
    const elite = select(pop, fitness, pop.niches, nicheBudget(4));
    expect(Array.from(elite)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  });

  it('select отвергает id ниши вне ряда 0…k−1 и список приспособленностей не той длины', () => {
    const size = 64;
    const fitness = fitnessList(descendingValues(size));
    const pop = markedPopulation(nichesBy(size, (slot) => (slot === 7 ? 4 : slot % 4)));
    expect(() => select(pop, fitness, pop.niches, nicheBudget(4))).toThrow(/ниш/);

    const good = markedPopulation(nichesBy(size, (slot) => slot % 4));
    expect(() => select(good, fitness.slice(0, 10), good.niches, nicheBudget(4))).toThrow(/приспособленност/);
  });

  it('нишу получает только элита: потомку evolve её не назначает (§8.17 дословно)', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());

    // Псевдокод §8.17 пишет `next.niches` в ОДНОМ месте — в цикле элиты; у потомков строки нет
    // вовсе. Разметку слотов 16–63 выдаёт k-means шага 2 следующего поколения, и до него читателей
    // у неё нет: число ниш берётся из `budget.nicheCount`, а самая малая ниша — по распределению
    // всей оценённой популяции ДО отбора (D209); `composeWave` выбирает из слотов 0 … μ−1 (C6).
    const untouched = emptyPopulation(pop.generation + 1);
    for (let i = 0; i < pop.eliteCount; i++) expect(next.population.niches[i]).toBe(pop.niches[elite[i]]);
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      expect(next.population.niches[slot]).toBe(untouched.niches[slot]);
    }
    // Правило «ниша потомка = ниша родителя» — состояние сущности, а не раскладка кода: в §8.17,
    // C6 и решениях D201–D217 его нет, и вопрос возвращён владельцу, а не решён здесь. Пока ответа
    // нет, у потомков стоит то, чем `emptyPopulation` заполнила массив, — и тест держит именно это.
  });

  it('потомки рождаются по возрастанию слота: свой блок розыгрышей — своему слоту (§17.2, D79)', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const limits = testLimits();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, limits, evoRng(), emptyDiversity());

    // ⚠ Что здесь держится и почему этого нет ни в одном тесте выше. Порядок слотов — это порядок
    // обращений к `rng.evo` (§17.2, D79), поэтому перестановка вложенности циклов и разворот цикла
    // родителей раскладку слотов НЕ меняют (`slot = μ + p × 3 + c` остаётся тем же), `parentIndex`
    // не меняют и число розыгрышей не меняют — меняется только то, какой блок розыгрышей достался
    // какому слоту. Ни `parentIndex`, ни счётчик розыгрышей, ни конвейерные тесты (они гоняют тот
    // же `evolve` и сдвигаются вместе с ним) этого не видят. Видит независимый эталон.
    //
    // Эталон — тот же порядок §8.17, выписанный здесь руками: элита в слоты 0–15, затем родители по
    // возрастанию, у каждого — потомки по возрастанию. Поток свежий и того же сида; `mutateInto` —
    // штатный оператор, то есть общий с `evolve` чёрный ящик, а порядок его вызовов — теста.
    const reference = emptyPopulation(pop.generation + 1);
    for (let i = 0; i < pop.eliteCount; i++) copyGenome(pop, elite[i], reference, i);
    const rng = evoRng();
    const perParent = Math.trunc((pop.size - pop.eliteCount) / pop.eliteCount);
    for (let parent = 0; parent < pop.eliteCount; parent++) {
      for (let child = 0; child < perParent; child++) {
        const slot = pop.eliteCount + parent * perParent + child;
        const mutated = mutateInto(testContent, reference, slot, parent, budget.genes, budget, limits, rng);
        reference.mutatedGenes.set(mutated, slot * MUTATED_STRIDE);
      }
    }

    expect(Array.from(next.population.genomes)).toEqual(Array.from(reference.genomes));
    expect(Array.from(next.population.mutatedGenes)).toEqual(Array.from(reference.mutatedGenes));
    // И эталон не тавтология: те же розыгрыши, розданные слотам в другом порядке, дают другие
    // геномы — иначе проверка выше не отличала бы порядок от его отсутствия.
    const shuffled = emptyPopulation(pop.generation + 1);
    for (let i = 0; i < pop.eliteCount; i++) copyGenome(pop, elite[i], shuffled, i);
    const other = evoRng();
    for (let child = 0; child < perParent; child++) {
      for (let parent = 0; parent < pop.eliteCount; parent++) {
        const slot = pop.eliteCount + parent * perParent + child;
        mutateInto(testContent, shuffled, slot, parent, budget.genes, budget, limits, other);
      }
    }
    expect(Array.from(shuffled.genomes)).not.toEqual(Array.from(reference.genomes));
  });

  it('каждая запись «не оценён» своя, с массивами по расстановке и биому (D208)', () => {
    const layout = testLayout();
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size), layout);
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());

    const sample = emptyTelemetry(layout, testBiome);
    expect(next.fitness[16].telemetry).not.toBe(next.fitness[17].telemetry);
    expect(next.fitness[16].telemetry.deathsByTower.length).toBe(sample.deathsByTower.length);
    expect(next.fitness[16].telemetry.deathsByTower.length).toBe(layout.towers.length);
    expect(next.fitness[16].telemetry.chokeWaitTicksByLandmark.length).toBe(testBiome.landmarks.length);
    expect(next.fitness[16].telemetry).toEqual(sample);
  });

  it('evolve тратит 1 + 2k + c розыгрышей rng.evo на потомка и ни одного сверх (D79)', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const counted = countingRng(evoRng());
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), counted.rng, emptyDiversity());

    let sumK = 0;
    for (let slot = pop.eliteCount; slot < pop.size; slot++) sumK += mutatedCount(next.population, slot);
    const lambda = pop.size - pop.eliteCount;
    // (1) по одному `int(genes)` на потомка, (2) ровно `k` вызовов `int()` внутри `pickDistinct` и
    // (3) ещё `k` — `signedPermille`, который по D79 тоже тянет `int(2001)`, а не `permille()`.
    expect(counted.counts.int).toBe(lambda + 2 * sumK);
    expect(counted.counts.permille).toBe(0);
    // (4) `c` — знак единицы у целочисленных генов, чья дельта обнулилась; зависит от данных, но
    // больше одного на выбранный ген не бывает.
    expect(counted.counts.chance).toBeLessThanOrEqual(sumK);
  });

  it('потомок отличается от родителя только записанными в журнал генами (§8.8, атрибуция P-A)', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());

    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      const parent = next.population.parentIndex[slot];
      const row = mutatedRow(next.population, slot);
      const child = genomeWords(next.population, slot);
      const source = genomeWords(next.population, parent);
      for (let gene = 0; gene < GENE_COUNT; gene++) {
        if (row.indexOf(gene) < 0) expect(child[gene]).toBe(source[gene]);
      }
    }
  });

  it('пустое состояние разнообразия выключает мягкие меры: ни иммигрантов, ни третьего гена (§8.10)', () => {
    const empty = emptyDiversity();
    expect(empty).toEqual({
      belowThresholdGenerations: 0,
      softPressure: false,
      degenerateGenerations: 0,
      armedFromGeneration: 0,
    });
    // И НОВЫЙ объект на каждый вызов (D208), как записи `Fitness` рядом. `toEqual` структурный и на
    // общий модульный экземпляр не среагировал бы, а меры дня 8 (T-0.8.3) в это состояние ПИШУТ:
    // один экземпляр на модуль связал бы два параллельных забега `sim-cli` в один и разошёлся бы с
    // реплеем, который обязан начинать поколение с чистого листа. Сегодня тела мер пусты, и
    // всплыло бы это на дне 8 невоспроизводимостью — в самом дорогом месте.
    expect(emptyDiversity()).not.toBe(emptyDiversity());

    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const elite = select(pop, fitness, pop.niches, budget);
    const next = evolve(testContent, pop, fitness, elite, budget, testLimits(), evoRng(), empty);

    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      // Мера (в) дала бы иммигранта с `parentIndex = −1`, мера (б) — третий ген малой нише.
      expect(next.population.parentIndex[slot]).toBeGreaterThanOrEqual(0);
      expect(mutatedCount(next.population, slot)).toBeLessThanOrEqual(budget.genes);
    }
  });

  it('evolve отвергает элиту не той длины и слот элиты вне популяции', () => {
    const pop = concentratedPopulation();
    const fitness = fitnessList(descendingValues(pop.size));
    const budget = testBudget();
    const short = Int16Array.from([0, 1, 2]);
    expect(() => evolve(testContent, pop, fitness, short, budget, testLimits(), evoRng(), emptyDiversity())).toThrow(
      /элит/,
    );
    const outside = select(pop, fitness, pop.niches, budget);
    outside[0] = pop.size;
    expect(() => evolve(testContent, pop, fitness, outside, budget, testLimits(), evoRng(), emptyDiversity())).toThrow(
      /слот/,
    );
  });

  it('ограничения нормализации: потолок от ЗАВЕРШЁННОЙ волны, предел стоимости от ЦЕЛЕВОЙ (D202)', () => {
    const tuning = testContent.tuning;
    const target = COSTLY_WAVE + 1;

    // Волна выбрана так, что обе величины у завершённой и целевой РАЗЛИЧАЮТСЯ: 1750 против 1900 и
    // 34 против 40. На волне 1 фикстуры дня предел стоимости совпадает (минимум D30), и подмена
    // одного номера волны другим прошла бы мимо любой проверки.
    expect(ceiling(tuning, COSTLY_WAVE)).not.toBe(ceiling(tuning, target));
    expect(evalMaxCost(tuning, COSTLY_WAVE)).not.toBe(evalMaxCost(tuning, target));

    // Вся арифметика волны D202 одним выражением — и проверяется она поимённо, а не числом: числа
    // живут в `tuning.json` (§18.5), а держать надо то, ОТ КАКОЙ волны считается каждая величина.
    expect(generationLimits(tuning, COSTLY_WAVE, testBudget())).toEqual({
      ceilingPermille: ceiling(tuning, COSTLY_WAVE),
      maxCost: evalMaxCost(tuning, target),
      amplitudePermille: testBudget().amplitudePermille,
    });

    // Потолок адаптации виден и поведением `evolve` (T-0.8.2 подключил правило 8 к `normalizeMutation`):
    // линия из 1 000 поколений на потолке следующей волны вышла бы за потолок завершённой —
    // `ceiling.test.ts`. Здесь он держится по имени, рядом с пределом стоимости.
    expect(generationLimits(tuning, COSTLY_WAVE, testBudget()).ceilingPermille).not.toBe(ceiling(tuning, target));
  });

  it('stepGeneration доводит предел стоимости целевой волны до нормализации мутации (D202)', () => {
    const tuning = testContent.tuning;
    const target = COSTLY_WAVE + 1;
    const pop = costlyPopulation();

    // Фикстура обязана различать два предела, иначе тест слеп: родители дешевле предела завершённой
    // волны — значит правило 7 их не трогает, — а потомок вправе его перешагнуть.
    for (let slot = 0; slot < pop.size; slot++) {
      expect(creatureCost(testContent, genomeAt(pop, slot))).toBeLessThan(evalMaxCost(tuning, COSTLY_WAVE));
    }

    const result = stepGeneration(
      testContent,
      testLayout(),
      testArsenal(),
      pop,
      null,
      COSTLY_WAVE,
      testBudget(),
      'outbreak',
      testEvalBudget(pop, 1, target),
      evoRng(),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    const max = maxOffspringCost(result.population);
    // Предел ЦЕЛЕВОЙ волны действует: ни один потомок его не перешагнул. Без предела — или с
    // перевёрнутой парой, где на месте стоимости оказывается потолок в промилле, — перешагнул бы.
    expect(max).toBeLessThanOrEqual(evalMaxCost(tuning, target));
    // И это именно он: с пределом завершённой волны потомки упёрлись бы в 34.
    expect(max).toBeGreaterThan(evalMaxCost(tuning, COSTLY_WAVE));
  });

  it('оценка в конвейере идёт против ЦЕЛЕВОЙ волны, а не завершённой (D202, §8.6)', () => {
    // Номер волны попадает в `evaluate` ОДНИМ аргументом: `EvalBudget` везёт только `runs`, `seeds`
    // и `only`. Этот аргумент задаёт `B_eval`, то есть размер однородной группы оценки, — значит
    // подмена целевой волны завершённой меняет приспособленность всей популяции, а через неё состав
    // элиты и всё поколение.
    //
    // Тест обязан идти на волне, где бюджеты двух волн РАЗЛИЧАЮТСЯ: до пятой минимум D30 зажимает
    // `B_eval` в 60 на обеих сразу, и подмена проходит молча. Ровно эта слепота и осталась у
    // остальных тестов конвейера — все они стоят на `COMPLETED_WAVE = 1`.
    const tuning = testContent.tuning;
    const target = COSTLY_WAVE + 1;
    expect(evalBiomass(tuning, COSTLY_WAVE)).not.toBe(evalBiomass(tuning, target));

    // Популяция взята дешёвая, а не `costlyPopulation`: размер группы — `trunc(B_eval / cost)`, и у
    // генома за 31 биомассу и 68, и 80 дают по два существа, то есть разные бюджеты СОВПАДАЮТ в
    // наблюдаемом. У дикого типа за 10 выходит 6 против 8 — вот здесь подмена и видна.
    const layout = testLayout();
    const pop = testPopulation();
    const evalBudget = testEvalBudget(pop, 1, target);
    const result = stepGeneration(
      testContent,
      layout,
      testArsenal(),
      pop,
      null,
      COSTLY_WAVE,
      testBudget(),
      'outbreak',
      evalBudget,
      evoRng(),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    // Два прочтения дают разные оценки — иначе сравнение ниже ничего не значило бы.
    const onTarget = evaluate(testContent, testPopulation(), layout, target, evalBudget);
    const onCompleted = evaluate(testContent, testPopulation(), layout, COSTLY_WAVE, evalBudget);
    expect(flatFitness(onTarget)).not.toEqual(flatFitness(onCompleted));

    // В элиту уехала оценка ЦЕЛЕВОЙ волны, запись в запись: `fitness[i]` слота `i` — это оценка
    // генома `elite[i]` (§8.7, §8.17).
    for (let i = 0; i < result.elite.length; i++) {
      expect(result.fitness[i]).toEqual(onTarget[result.elite[i]]);
    }
  });

  it('конвейер поколения идёт шагами §8.2 в фиксированном порядке, шаг 4 отдаёт три карты', () => {
    const layout = testLayout();
    const budget = testBudget();
    const pipeline = testPopulation();
    const evalBudget = testEvalBudget(pipeline, 1);
    const result = stepGeneration(
      testContent,
      layout,
      testArsenal(),
      pipeline,
      null,
      COMPLETED_WAVE,
      budget,
      'outbreak',
      evalBudget,
      evoRng(),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    // Те же шесть шагов руками, на своей копии популяции и своём свежем потоке того же сида.
    const manual = testPopulation();
    const rng = evoRng();
    const fitness = evaluate(testContent, manual, layout, TARGET_WAVE, testEvalBudget(manual, 1));
    const { centroids } = assignNiches(testContent, manual, null, budget, rng);
    const elite = select(manual, fitness, manual.niches, budget);
    // Шаг 4 идёт ДО `evolve` и по ОЦЕНЁННОЙ популяции (§8.2): после эволюции в слотах 0–15 уже
    // другая разметка ниш, и `eliteIndex` карты указывал бы не на тот геном (D26, D210).
    const cards = explain(manual, fitness, elite, testContent, layout, testArsenal(), TARGET_WAVE);
    const evolved = evolve(testContent, manual, fitness, elite, budget, testLimits(), rng, emptyDiversity());

    expect(Array.from(result.elite)).toEqual(Array.from(elite));
    expect(Array.from(result.centroids)).toEqual(Array.from(centroids));
    expect(Array.from(result.population.genomes)).toEqual(Array.from(evolved.population.genomes));
    expect(Array.from(result.population.niches)).toEqual(Array.from(evolved.population.niches));
    expect(Array.from(result.population.parentIndex)).toEqual(Array.from(evolved.population.parentIndex));
    expect(flatFitness(result.fitness)).toEqual(flatFitness(evolved.fitness));

    // Шаг 4 — три карты из телеметрии оценки (§8.14, D227), и это те же карты, что собраны руками
    // из той же популяции. Шаг 6 собирает состав ЦЕЛЕВОЙ волны — тем же вызовом, что повторён
    // здесь: эволюционировавшая популяция, бюджет со множителем сложности, карты шага 4 и
    // ОТДЕЛЬНЫЙ поток `rng.compose`, а не продолжение `rng.evo` (T-0.3.7, §17.3).
    expect(result.cards).toHaveLength(CARDS_PER_GENERATION);
    expect(result.cards).toEqual(cards);
    const manualWave = composeWave(
      testContent,
      evolved.population,
      evolved.fitness,
      cards,
      TARGET_WAVE,
      testBiome,
      biomassDiff(testContent.tuning, TARGET_WAVE, 'outbreak'),
      budget,
      stream(MASTER_SEED, 'compose', TARGET_WAVE),
    );
    const shape = (spec: WaveSpec): unknown[] =>
      spec.groups.map((group) => [Array.from(group.genome), group.count, group.spawnIndex, group.delayTicks]);
    expect(result.waveSpec.wave).toBe(TARGET_WAVE);
    expect(result.waveSpec.biomassBudget).toBe(manualWave.biomassBudget);
    expect(shape(result.waveSpec)).toEqual(shape(manualWave));

    // Обещание карты дошло до состава волны: у каждой карты, кроме закрепления, в волне есть
    // группа с геномом её элиты (§8.11 шаг 1, D26 — `evolve` кладёт `elite[i]` в слот `i`).
    const waveGenomes = result.waveSpec.groups.map((group) => Array.from(group.genome));
    let promised = 0;
    for (const card of result.cards) {
      if (card.template === 'T_CONSOLIDATE') continue;
      promised++;
      expect(waveGenomes).toContainEqual(Array.from(genomeAt(result.population, card.eliteIndex)));
    }
    // Волна без обещаний — другая волна: иначе предыдущее сравнение прошло бы и с пустым списком.
    expect(promised).toBeGreaterThan(0);
    const withoutCards = composeWave(
      testContent,
      evolved.population,
      evolved.fitness,
      [],
      TARGET_WAVE,
      testBiome,
      biomassDiff(testContent.tuning, TARGET_WAVE, 'outbreak'),
      budget,
      stream(MASTER_SEED, 'compose', TARGET_WAVE),
    );
    expect(shape(result.waveSpec)).not.toEqual(shape(withoutCards));
  });

  it('шаги 2 и 5 идут по одному потоку rng.evo, и порядок между ними виден в геномах (§8.2, D79)', () => {
    const layout = testLayout();
    const budget = testBudget();
    const pipeline = testPopulation();
    const result = stepGeneration(
      testContent,
      layout,
      testArsenal(),
      pipeline,
      null,
      COMPLETED_WAVE,
      budget,
      'outbreak',
      testEvalBudget(pipeline, 1),
      evoRng(),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    // `evolve` со СВЕЖЕГО потока — то есть без `k` розыгрышей k-means впереди — даёт другую
    // популяцию. Порядок шагов конвейера держится этим, а не комментарием.
    const same = testPopulation();
    const fitness = evaluate(testContent, same, layout, TARGET_WAVE, testEvalBudget(same, 1));
    assignNiches(testContent, same, null, budget, evoRng());
    const elite = select(same, fitness, same.niches, budget);
    const wrong = evolve(testContent, same, fitness, elite, budget, testLimits(), evoRng(), emptyDiversity());
    expect(Array.from(wrong.population.genomes)).not.toEqual(Array.from(result.population.genomes));
  });

  it('stepGeneration не добавляет своих розыгрышей: k на ниши и 1 + 2k + c на потомка (D79)', () => {
    const layout = testLayout();
    const budget = testBudget();
    const pop = testPopulation();
    const counted = countingRng(evoRng());
    const result = stepGeneration(
      testContent,
      layout,
      testArsenal(),
      pop,
      null,
      COMPLETED_WAVE,
      budget,
      'outbreak',
      testEvalBudget(pop, 1),
      counted.rng,
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    let sumK = 0;
    for (let slot = pop.eliteCount; slot < pop.size; slot++) sumK += mutatedCount(result.population, slot);
    const lambda = pop.size - pop.eliteCount;
    // `k` розыгрышей шага 2 (k-means++) плюс `1 + 2k` на потомка у шага 5 — и ни одного своего.
    expect(counted.counts.int).toBe(budget.nicheCount + lambda + 2 * sumK);
    expect(counted.counts.permille).toBe(0);
    expect(counted.counts.chance).toBeLessThanOrEqual(sumK);
  });

  it('сиды оценки обязаны быть сидами ЦЕЛЕВОЙ волны этого поколения: скрытый ±1 отвергается (D202)', () => {
    const layout = testLayout();
    const budget = testBudget();
    const pop = testPopulation();
    // Сиды завершённой волны вместо целевой — ровно тот ±1, который дал бы не ошибку, а другую
    // популяцию: оценка шла бы против бюджета уже сыгранной волны.
    const stale = testEvalBudget(pop, 1, COMPLETED_WAVE);
    expect(() =>
      stepGeneration(
        testContent,
        layout,
        testArsenal(),
        pop,
        null,
        COMPLETED_WAVE,
        budget,
        'outbreak',
        stale,
        evoRng(),
        MASTER_SEED,
        GENERATION,
        emptyDiversity(),
      ),
    ).toThrow(/сид/);
  });

  it('номер поколения обязан совпадать с поколением популяции (D202)', () => {
    const pop = testPopulation();
    expect(() =>
      stepGeneration(
        testContent,
        testLayout(),
        testArsenal(),
        pop,
        null,
        COMPLETED_WAVE,
        testBudget(),
        'outbreak',
        testEvalBudget(pop, 1),
        evoRng(),
        MASTER_SEED,
        GENERATION + 1,
        emptyDiversity(),
      ),
    ).toThrow(/поколени/);
  });
});

/**
 * T-0.3.7 · бюджет биомассы и состав волны.
 *
 * Первым стоит тест критерия карточки, названный её формулировкой дословно («волна 1 не зависит от
 * популяции»), за ним — два инварианта, которые день 3 и закрывает: «сумма стоимостей групп не
 * превышает бюджет волны» и «геном из карты всегда присутствует в `WaveSpec.groups`» (C13, §17.9).
 *
 * Остальное закрывает то, чего три критерия не видят:
 *
 * - **D200 — обещание карты не обнуляется.** Доля младшей ниши (23 при бюджете 158) МЕНЬШЕ
 *   стоимости дорогой элиты (34), то есть без пола в одно существо обещанная группа исчезала бы не
 *   в углу, а в норме. Тест держит обе половины решения сразу: группа есть, её стоимость превысила
 *   долю СВОЕЙ ниши, и сумма по волне бюджета не превысила;
 * - **§8.11 шаг 2 — урезать, а не пропускать.** Элита за 34 с `group_size` 8 стоит группой 272 при
 *   доле 63 и обязана войти одним существом, а не пропасть;
 * - **D210 (1) — выбор среди помещающихся.** Остаток 18 при ценах 10 и 30: прежнее правило
 *   прекращало нишу первым же неудачным розыгрышем, и доля адаптированных врагов зависела от того,
 *   какой геном выпал первым;
 * - **D210 (2) — `spent` считает и обещанные группы.** Карта за 30 из бюджета 46 оставляет 16, а не
 *   46: без учёта обещаний волна вышла бы дороже бюджета;
 * - **D210 (4) — последняя неполная группа дикого типа.** 13 существ дикого типа — это шесть пар и
 *   одиночка, а непокупаемый остаток бюджета остаётся неизрасходованным (§7.7: «остаток 7 не
 *   покупает ничего»);
 * - **D89 — вторичный ключ в ранжировании ниш.** При равных средних оценках старший ранг берёт
 *   ниша с меньшим id, и волна это показывает: доли 40 % и 25 % достаются разным линиям;
 * - **D79 — число и порядок розыгрышей.** Один `int()` на выборку внутри ниши (`weightedPick`) и
 *   один `permille()` на группу (`assignEntrances`); обещания и дикий тип не разыгрывают ничего;
 * - **§8.11 шаг 1 — `T_CONSOLIDATE` и `T_CHAMPION` обещаниями не считаются.** Тот же состав с той
 *   же картой другого шаблона не несёт генома вовсе;
 * - **D213 и §11.4 — множитель сложности.** `biomass` и `biomassDiff` — разные числа на «Носителе»
 *   и «Пандемии», и параметр сложности обязателен;
 * - **D149 — чемпион в фазе 0 не выпускается**, в том числе на босс-волне 5;
 * - **§18.5 — долей ниш в исходниках нет.** Тот же состав на подменённой ручке `nicheShares` даёт
 *   другой ответ;
 * - **шаг 6 конвейера** — `stepGeneration` отдаёт состав целевой волны, а не `null`.
 *
 * Круг починки 1 дописал сюда девять свойств, которых не видел ни один из тестов выше: каждое
 * снято мутацией, пережившей полный прогон, и каждое меняет состав волны молча.
 *
 * - **C6 и §8.9 — остаток доли ниши индексируется стабильным id, а не рангом.** Фикстуры выше все
 *   строят оценку так, что ранг тождественно равен id, и подмена индекса в них не видна вовсе;
 * - **D209 — граница `weightedPick` строгая.** Слот с оценкой 0 стоит первым в кумулятивной сумме,
 *   и при розыгрыше 0 нестрогое сравнение выбрало бы именно его — геном с нулевым весом. Вместе с
 *   нулевой суммой весов (ниже) это обе объявленные ветки общего помощника: побайтовая копия
 *   `weightedPick` поведением неотличима по построению, и её держат контракт карточки и разбор, а
 *   копия с уехавшей границей падает здесь;
 * - **§17.2 и D79 — кумулятивная сумма набирается по возрастанию слота.** При равных весах выбор
 *   решает только порядок обхода, и обратный обход даёт другой геном первой группой;
 * - **D206 и D208 — ноль это ОЦЕНЁН.** Аномалия прогона обнуляет оценку слота целиком, и такой
 *   геном обязан остаться в выборке с нулевым весом; он же опускает среднюю своей ниши, то есть
 *   виден и в ранжировании;
 * - **D209 — число ниш элиты больше `budget.nicheCount` отвергается вслух.** Без отказа
 *   `shares[rank]` для лишних рангов даёт `undefined`, `trunc(158 × undefined / 100)` — `NaN`, а
 *   запись в `Int32Array` — молчаливый ноль;
 * - **D26 и D27 — ниша обещания берётся из карты, а не из разметки популяции.** Слот 0–15
 *   переписывается замещением иммигрантов, и ниша карты перестаёт совпадать с нишей слота;
 * - **§8.17 шаг 1 и D98 — обещания идут в порядке списка карт.** Единственный тест с тремя картами
 *   даёт всем трём один и тот же геном, и перестановка в нём не наблюдаема;
 * - **D207 и D217 — входы назначаются ДО задержек.** Интервал считается по НАЗНАЧЕННЫМ входам, и
 *   перестановка двух вызовов растягивает волну вдвое; проверяется у обеих функций состава;
 * - **D79 — у биома с одним входом розыгрыш не тратится.** Все фикстуры идут на `bloodstream` с
 *   двумя входами, и лишний `permille()` в этой ветке сдвинул бы `rng.compose` всей волны.
 *
 * Эталоны посчитаны по документам вручную и выписаны числами (§17.2 действует и на `test/**`):
 * `B(1)` = 127, `B(2)` = 158 и `B(20)` = 1400 по §11.5, доли ниш 45/33/22, 40/25/20/15 и
 * 35/25/18/12/10 по §8.11, множители сложности 850 / 1000 / 1200 ‰ по §12.3, стоимость дикого типа
 * 10 и его `group_size` 2 по §7.6 и §7.7, цена `hp` 8 за единицу и цена стойкости 25·v² по колонке
 * «Стоимость» C5.
 */
describe('T-0.3.7 · бюджет биомассы и состав волны', () => {
  /** Стоимость дикого типа — 10 (§7.6, C3). */
  const WILD_COST = 10;

  /** `group_size` дикого типа — 2 (§7.7: «группами по 2»). */
  const WILD_GROUP_SIZE = 2;

  /** Бюджет волны 1 — `B(1)` = 127 (§11.5); §7.7 считает от него 12 существ и остаток 7. */
  const WAVE_1_BUDGET = 127;

  /** Бюджет волны 2 на «Вспышке» — `B(2)` = 158 при множителе 1000 ‰ (§11.5, §12.3). */
  const WAVE_2_BUDGET = 158;

  /** Слотов элиты — μ = 16 (§8.7): длина фикстуры популяции. */
  const MU = 16;

  /** Поток состава волны `rng.compose` = `stream(masterSeed, 'compose', wave)` (§17.3, §8.2). */
  function composeRng(wave: number): Rng {
    return stream(MASTER_SEED, 'compose', wave);
  }

  /** Геном дикого типа с точечными правками генов: стоимость фикстур считается по C5 вручную. */
  function genomeWith(changes: readonly (readonly [number, number])[]): Genome {
    const g = Int32Array.from(wildTypeGenome(testContent));
    for (const [gene, value] of changes) g[gene] = value;
    return g;
  }

  /** Стоимость 10 и НЕ дикий тип: стойкость 0,1 стоит `25 × 0,01` = 0,25 и округляется вниз (C5). */
  function cheapGenome(): Genome {
    return genomeWith([[GENE.resist_kinetic, 100]]);
  }

  /** Стоимость 18 — `hp` 2,0: `8 × (2,0 − 1,0)` (C5). */
  function midGenome(): Genome {
    return genomeWith([[GENE.hp, 2000]]);
  }

  /** Стоимость 30 — `hp` 3,5: `8 × (3,5 − 1,0)` = 20 (C5); ровно цена из примера D210. */
  function pricyGenome(): Genome {
    return genomeWith([[GENE.hp, 3500]]);
  }

  /** Стоимость 34 при `group_size` 8: `hp` 4,0 стоит 24, размер группы не стоит ничего (C5). */
  function heavyGenome(): Genome {
    return genomeWith([
      [GENE.hp, 4000],
      [GENE.group_size, 8],
    ]);
  }

  /** Популяция, у которой заданы только слоты элиты: остальные `composeWave` не читает (§8.11). */
  function composePopulation(elite: readonly { genome: Genome; niche: number }[]): Population {
    const pop = emptyPopulation(GENERATION);
    if (elite.length !== pop.eliteCount) {
      throw new Error(`фикстура: элиты ${elite.length} при eliteCount = ${pop.eliteCount}`);
    }
    const wild = wildTypeGenome(testContent);
    for (let slot = 0; slot < pop.size; slot++) {
      const at = slot < elite.length ? elite[slot] : null;
      pop.genomes.set(at === null ? wild : at.genome, slot * GENE_COUNT);
      pop.niches[slot] = at === null ? 0 : at.niche;
    }
    return pop;
  }

  /** Приспособленность по слотам; потомки 16–63 — «не оценён» (§8.17, D208). */
  function composeFitness(eliteValues: readonly number[], layout: Layout = testLayout()): Fitness[] {
    const out: Fitness[] = [];
    for (let slot = 0; slot < 64; slot++) {
      out.push({
        value: slot < eliteValues.length ? eliteValues[slot] : UNEVALUATED,
        coreDamage: 0,
        progress: 0,
        lifetime: 0,
        absorbed: 0,
        penalty: 0,
        telemetry: emptyTelemetry(layout, testBiome),
      });
    }
    return out;
  }

  /** Одинаковое значение на все шестнадцать слотов элиты: там, где важен не ранг, а сам состав. */
  function flatValues(value: number): number[] {
    return new Array<number>(MU).fill(value);
  }

  /**
   * Четыре ниши по четыре слота: ниши 0–2 — дешёвые линии по 10, ниша 3 — дорогая элита за 34.
   *
   * Ранг ниши равен её id, потому что средняя приспособленность убывает вместе с ним: ниша 3
   * получает самую малую долю 15 %, то есть ровно ту, в которой D200 и ломался.
   */
  function rankedElite(): { genome: Genome; niche: number }[] {
    const out: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % 4;
      out.push({ genome: niche === 3 ? heavyGenome() : cheapGenome(), niche });
    }
    return out;
  }

  /** Оценки той же фикстуры: слот ниши `n` получает `4000 − 1000 n`, то есть ранг равен id. */
  function rankedValues(): number[] {
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) values.push(4000 - (slot % 4) * 1000);
    return values;
  }

  /**
   * Та же фикстура, но с числом ниш выбранной сложности: `k` ниш по кругу, младшая — дорогая элита.
   *
   * Сложность передаётся явно (D213), и число ниш берётся из её профиля, а не из разметки
   * популяции (D209): на «Носителе» это 3, на «Вспышке» 4, на «Пандемии» 5.
   */
  function difficultyFixture(difficulty: DifficultyId): {
    pop: Population;
    fitness: Fitness[];
    mutation: MutationBudget;
    k: number;
  } {
    const mutation = budgetFromTuning(testContent.tuning, difficulty, protoLockedGenes());
    const k = mutation.nicheCount;
    const elite: { genome: Genome; niche: number }[] = [];
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % k;
      elite.push({ genome: niche + 1 === k ? heavyGenome() : cheapGenome(), niche });
      values.push(4000 - niche * 500);
    }
    return { pop: composePopulation(elite), fitness: composeFitness(values), mutation, k };
  }

  /** Карта-обещание на слот элиты: `composeWave` читает у неё `eliteIndex`, `niche` и шаблон (D26). */
  function promiseCard(eliteIndex: number, niche: number, wave: number, template = 'T_STAT'): MutationCard {
    return {
      id: `w${wave}-e${eliteIndex}`,
      eliteIndex,
      gen: GENERATION,
      niche,
      gene: GENE.hp,
      delta: 0,
      template,
      params: {},
      attribution: { share: 1000 },
      counterHints: [],
    };
  }

  /** Сумма стоимостей групп волны — левая часть инварианта «не превышает бюджет» (§8.11). */
  function totalCost(spec: WaveSpec): number {
    let sum = 0;
    for (const group of spec.groups) sum += creatureCost(testContent, group.genome) * group.count;
    return sum;
  }

  /** Совпадают ли геномы поэлементно: ссылочное равенство здесь ничего не значит. */
  function sameGenome(a: Genome, b: Genome): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /** Есть ли геном в составе волны — тот самый инвариант C13 «геном из карты всегда присутствует». */
  function hasGenome(spec: WaveSpec, genome: Genome): boolean {
    for (const group of spec.groups) if (sameGenome(group.genome, genome)) return true;
    return false;
  }

  /** Существ по группам в порядке массива — он же порядок спавна (D98). */
  function counts(spec: WaveSpec): number[] {
    return spec.groups.map((group) => group.count);
  }

  it('волна 1 не зависит от популяции', () => {
    // §11.5: `B(1) = 100 + 25 + 2` = 127. Число проверяется, а не берётся у формулы: от него
    // считается весь состав §7.7.
    expect(biomass(testContent.tuning, 1)).toBe(WAVE_1_BUDGET);

    // Две популяции, различающиеся всем, чем популяция вообще может различаться: стартовая с
    // мутировавшими потомками и своей разметкой ниш — против шестнадцати копий дорогой элиты в
    // одной нише с оценками вдвое выше.
    const heavyElite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) heavyElite.push({ genome: heavyGenome(), niche: 1 });

    const first = composeWave(
      testContent,
      testPopulation(),
      composeFitness(rankedValues()),
      [],
      1,
      testBiome,
      WAVE_1_BUDGET,
      testBudget(),
      composeRng(1),
    );
    const second = composeWave(
      testContent,
      composePopulation(heavyElite),
      composeFitness(flatValues(9000)),
      [],
      1,
      testBiome,
      WAVE_1_BUDGET,
      testBudget(),
      composeRng(1),
    );

    // §7.7 дословно: `B(1)` биомассы дикого типа группами по 2 — 12 существ (127/10, остаток 7 не
    // покупает ничего), в `bloodstream` это 6 групп.
    const wild = wildTypeGenome(testContent);
    expect(first.groups.length).toBe(6);
    expect(counts(first)).toEqual([2, 2, 2, 2, 2, 2]);
    for (const group of first.groups) expect(sameGenome(group.genome, wild)).toBe(true);
    expect(totalCost(first)).toBe(120);
    expect(WAVE_1_BUDGET - totalCost(first)).toBe(7);
    expect(first.wave).toBe(1);
    expect(first.biomassBudget).toBe(WAVE_1_BUDGET);
    expect(first.fallback).toBe(false);
    expect(first.champion).toBeUndefined();

    // И при другой популяции — тот же состав до последнего числа, включая входы и задержки.
    expect(counts(second)).toEqual(counts(first));
    for (let i = 0; i < first.groups.length; i++) {
      expect(sameGenome(second.groups[i].genome, first.groups[i].genome)).toBe(true);
      expect(second.groups[i].spawnIndex).toBe(first.groups[i].spawnIndex);
      expect(second.groups[i].delayTicks).toBe(first.groups[i].delayTicks);
    }
  });

  it('сумма стоимостей групп не превышает бюджет волны', () => {
    const tuning = testContent.tuning;
    for (const difficulty of DIFFICULTY_IDS) {
      const { pop, fitness, mutation, k } = difficultyFixture(difficulty);
      for (const wave of [2, 3, 5, 10, 20]) {
        const waveBudget = biomassDiff(tuning, wave, difficulty);
        // Три обещания — предел §12.2 без чемпиона; все три на дорогую элиту МЛАДШЕЙ ниши, то есть
        // худший случай D200 («три карты по потолку стоимости съедают максимум 67 % бюджета»).
        const cards = [
          promiseCard(k - 1, k - 1, wave),
          promiseCard(2 * k - 1, k - 1, wave),
          promiseCard(3 * k - 1, k - 1, wave),
        ];
        for (const promised of [[], cards]) {
          const spec = composeWave(
            testContent,
            pop,
            fitness,
            promised,
            wave,
            testBiome,
            waveBudget,
            mutation,
            composeRng(wave),
          );
          const spent = totalCost(spec);
          expect(spent).toBeLessThanOrEqual(waveBudget);
          // И не вырожденно: жадное заполнение доходит до бюджета, а непокупаемый остаток меньше
          // самого дешёвого существа игры — дикого типа за 10 (§8.11 шаг 3, D210).
          expect(waveBudget - spent).toBeLessThan(WILD_COST);
          expect(spec.biomassBudget).toBe(waveBudget);
          expect(spec.fallback).toBe(false);
        }
      }
    }
  });

  it('геном из карты всегда присутствует в `WaveSpec.groups`', () => {
    const tuning = testContent.tuning;
    const heavy = heavyGenome();

    // Волна 2 «Вспышки» — тот самый случай D200: доля младшей ниши 15 % от 158 равна 23, а дорогая
    // элита стоит 34. Без пола в одно существо обещание карты исчезало бы здесь, а не в углу.
    expect(Math.trunc((WAVE_2_BUDGET * 15) / 100)).toBe(23);
    expect(creatureCost(testContent, heavy)).toBe(34);

    const spec = composeWave(
      testContent,
      composePopulation(rankedElite()),
      composeFitness(rankedValues()),
      [promiseCard(3, 3, 2)],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    expect(hasGenome(spec, heavy)).toBe(true);
    // Ровно одно существо: пол D200, а не полная группа из восьми и не пропуск.
    expect(sameGenome(spec.groups[0].genome, heavy)).toBe(true);
    expect(spec.groups[0].count).toBe(1);
    // Обещание вправе превысить долю СВОЕЙ ниши (34 > 23) и не вправе — бюджет волны.
    expect(totalCost(spec)).toBeLessThanOrEqual(WAVE_2_BUDGET);

    // «Всегда» — это все двадцать волн на всех трёх сложностях, а не одна подобранная волна: на
    // «Пандемии» (k = 5) доля младшей ниши меньше потолка стоимости на КАЖДОЙ волне 2–20 (D200).
    for (const difficulty of DIFFICULTY_IDS) {
      const { pop, fitness, mutation, k } = difficultyFixture(difficulty);
      for (let wave = 2; wave <= 20; wave++) {
        const waveBudget = biomassDiff(tuning, wave, difficulty);
        const promised = composeWave(
          testContent,
          pop,
          fitness,
          [promiseCard(k - 1, k - 1, wave)],
          wave,
          testBiome,
          waveBudget,
          mutation,
          composeRng(wave),
        );
        expect(hasGenome(promised, heavy)).toBe(true);
        expect(totalCost(promised)).toBeLessThanOrEqual(waveBudget);
      }
    }
  });

  it('обещание берётся первым и считается в `spent` (D210)', () => {
    // Бюджет 46 выбран так, чтобы доля старшей ниши (40 %) равнялась 18 — остатку из примера D210.
    const budget = 46;
    expect(Math.trunc((budget * 40) / 100)).toBe(18);

    const pricy = pricyGenome();
    expect(creatureCost(testContent, pricy)).toBe(30);

    const elite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) elite.push({ genome: slot === 0 ? pricy : cheapGenome(), niche: 0 });

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(flatValues(1000)),
      [promiseCard(0, 0, 2)],
      2,
      testBiome,
      budget,
      testBudget(),
      composeRng(2),
    );

    // Обещание первое в массиве (§8.17, шаг 1) и стоит 30 из 46 при доле ниши 18.
    expect(sameGenome(spec.groups[0].genome, pricy)).toBe(true);
    expect(spec.groups[0].count).toBe(1);
    // `spent` считает обещанную группу (D210): дикому типу остаётся 16 — одно существо, а не
    // четыре. Без учёта обещаний волна стоила бы 70 при бюджете 46.
    expect(totalCost(spec)).toBe(40);
    expect(totalCost(spec)).toBeLessThanOrEqual(budget);
  });

  it('ниша выбирает среди помещающихся геномов, а не прекращается первым промахом (D210)', () => {
    // Пример D210 дословно: остаток 18, цены 10 и 30. Прежнее правило завершало нишу, если розыгрыш
    // выпал на дорогой геном, — и доля адаптированных врагов зависела от последнего розыгрыша.
    const budget = 46;
    const cheap = cheapGenome();
    const pricy = pricyGenome();
    expect(creatureCost(testContent, cheap)).toBe(WILD_COST);
    expect(creatureCost(testContent, pricy)).toBe(30);

    const elite: { genome: Genome; niche: number }[] = [];
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) {
      elite.push({ genome: slot === 0 ? cheap : pricy, niche: 0 });
      // Дорогие геномы несут почти весь вес выборки: при выборе среди ВСЕХ геномов ниши первый же
      // розыгрыш почти наверняка выпал бы на них, и ниша завершилась бы пустой.
      values.push(slot === 0 ? 1 : 9999);
    }

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(values),
      [],
      2,
      testBiome,
      budget,
      testBudget(),
      composeRng(2),
    );

    // Дешёвый геном в волне есть: 18 ≥ 10, значит он помещается и обязан участвовать в выборке.
    expect(hasGenome(spec, cheap)).toBe(true);
    // А дорогого нет вовсе: 30 > 18, из него не помещается ни одного существа.
    expect(hasGenome(spec, pricy)).toBe(false);
  });

  it('группа урезается до целого числа существ, а не пропускается (§8.11, шаг 2)', () => {
    // Дорогая элита: `group_size` 8 × 34 = 272 при доле старшей ниши 63 — полная группа не влезает.
    const heavy = heavyGenome();
    expect(Math.trunc((WAVE_2_BUDGET * 40) / 100)).toBe(63);

    const elite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) elite.push({ genome: heavy, niche: 0 });

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(flatValues(1000)),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    // `max(1, floor(63 / 34))` = 1: группа урезана до одного существа, а не пропущена.
    expect(sameGenome(spec.groups[0].genome, heavy)).toBe(true);
    expect(spec.groups[0].count).toBe(1);
    // Остаток доли (63 − 34 = 29) меньше стоимости — ниша завершается, и дальше идёт дикий тип.
    expect(hasGenome(spec, wildTypeGenome(testContent))).toBe(true);
    expect(totalCost(spec)).toBeLessThanOrEqual(WAVE_2_BUDGET);
  });

  it('состав волны 2 совпадает с §8.11 по группам, долям и порядку', () => {
    // Полный разбор одной волны числами: обещание 34 (ниша 3), затем ниши по рангу — доли 63 / 39 /
    // 31 / 23 от бюджета 158. Ниша 0: 2 + 2 + 2 существа (60 из 63), ниша 1: 2 + 1 (30 из 39), ниша
    // 2: 2 + 1 (30 из 31), ниша 3: доля перерасходована обещанием. Остатка 4 дикому типу не хватает.
    const spec = composeWave(
      testContent,
      composePopulation(rankedElite()),
      composeFitness(rankedValues()),
      [promiseCard(3, 3, 2)],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    expect(counts(spec)).toEqual([1, 2, 2, 2, 2, 1, 2, 1]);
    expect(totalCost(spec)).toBe(154);
    expect(WAVE_2_BUDGET - totalCost(spec)).toBe(4);
  });

  it('при равных средних оценках старший ранг берёт ниша с меньшим id (D89)', () => {
    // Две ниши с ОДИНАКОВОЙ средней оценкой: доли 40 % (63) и 25 % (39) обязаны лечь по возрастанию
    // id. Линии стоят по-разному (10 и 18), поэтому обмен рангами виден составом: при обратном
    // порядке ниша 1 взяла бы 2 + 1 существа за 54, а волна стоила бы 154 вместо 156.
    const elite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % 2;
      elite.push({ genome: niche === 0 ? cheapGenome() : midGenome(), niche });
    }
    expect(creatureCost(testContent, midGenome())).toBe(18);

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(flatValues(2000)),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    const cheap = cheapGenome();
    const mid = midGenome();
    expect(counts(spec)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    for (let i = 0; i < 3; i++) expect(sameGenome(spec.groups[i].genome, cheap)).toBe(true);
    expect(sameGenome(spec.groups[3].genome, mid)).toBe(true);
    expect(totalCost(spec)).toBe(156);
  });

  it('карты `T_CONSOLIDATE` и `T_CHAMPION` обещаниями не считаются (§8.11, шаг 1)', () => {
    // Тот же слот и та же ниша, что у теста обещания, — но шаблон другой, и дорогая элита в волну
    // не попадает вовсе: её доля 23 меньше стоимости 34, а пола без обещания нет.
    for (const template of ['T_CONSOLIDATE', 'T_CHAMPION']) {
      const spec = composeWave(
        testContent,
        composePopulation(rankedElite()),
        composeFitness(rankedValues()),
        [promiseCard(3, 3, 2, template)],
        2,
        testBiome,
        WAVE_2_BUDGET,
        testBudget(),
        composeRng(2),
      );
      expect(hasGenome(spec, heavyGenome())).toBe(false);
      expect(totalCost(spec)).toBeLessThanOrEqual(WAVE_2_BUDGET);
    }
  });

  it('доли ниш читаются из ручки `evolution.nicheShares`, а не из исходника (§18.5)', () => {
    // Та же волна на подменённой ручке: вся биомасса уходит старшей нише, младшие не получают
    // ничего. Литерал 40/25/20/15 в исходнике этого теста не прошёл бы.
    const content = contentWithTuning((t) => {
      t.evolution.nicheShares[4] = [100, 0, 0, 0];
    });
    const spec = composeWave(
      content,
      composePopulation(rankedElite()),
      composeFitness(rankedValues()),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    const cheap = cheapGenome();
    for (const group of spec.groups) expect(sameGenome(group.genome, cheap)).toBe(true);
    expect(totalCost(spec)).toBe(150);
  });

  it('wildTypeWave добивает бюджет парами и оставляет непокупаемый остаток (D210, §7.7)', () => {
    const wild = wildTypeGenome(testContent);
    expect(creatureCost(testContent, wild)).toBe(WILD_COST);
    expect(wild[GENE.group_size]).toBe(WILD_GROUP_SIZE);

    const exact = wildTypeWave(testContent, testBiome, WAVE_1_BUDGET, composeRng(1));
    expect(counts(exact)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(exact.wave).toBe(1);
    expect(exact.biomassBudget).toBe(WAVE_1_BUDGET);
    expect(exact.fallback).toBe(false);

    // Последняя неполная группа разрешена (D210): 13 существ — это шесть пар и одиночка.
    const odd = wildTypeWave(testContent, testBiome, 130, composeRng(1));
    expect(counts(odd)).toEqual([2, 2, 2, 2, 2, 2, 1]);
    expect(totalCost(odd)).toBe(130);
  });

  it('волна 1 пользуется общим назначением задержек, без своего расписания (D217, D98)', () => {
    // Все шесть групп идут в один вход (`permille` = 0 при `path_preference` = 0 даёт вход A), и
    // интервал считается по группам ЭТОГО входа: `clamp(trunc(600 / 6), 10, 100)` = 100 (потолок D332).
    const spec = wildTypeWave(testContent, testBiome, WAVE_1_BUDGET, fixedRng(0));
    const entranceA = entranceWithRouteTag(testBiome, 1);
    for (const group of spec.groups) expect(group.spawnIndex).toBe(entranceA);
    expect(spec.groups.map((group) => group.delayTicks)).toEqual([0, 100, 200, 300, 400, 500]);
  });

  it('состав волны тратит один int() на выборку и один permille() на группу (D79)', () => {
    const { rng, counts: draws } = countingRng(composeRng(2));
    const spec = composeWave(
      testContent,
      composePopulation(rankedElite()),
      composeFitness(rankedValues()),
      [promiseCard(3, 3, 2)],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      rng,
    );

    // Восемь групп: одна обещанная (розыгрыша не тратит) и семь выборок по нишам.
    expect(spec.groups.length).toBe(8);
    expect(draws.int).toBe(7);
    expect(draws.permille).toBe(8);
    expect(draws.chance).toBe(0);
  });

  it('biomassDiff множит бюджет волны на ручку сложности, а biomass — нет (§11.4, D213)', () => {
    const tuning = testContent.tuning;
    // §11.5: `B(1)` = 127, `B(2)` = 158, `B(20)` = 1400.
    expect(biomass(tuning, 1)).toBe(WAVE_1_BUDGET);
    expect(biomass(tuning, 2)).toBe(WAVE_2_BUDGET);
    expect(biomass(tuning, 20)).toBe(1400);

    // §12.3: 850 / 1000 / 1100 ‰ (множитель «Пандемии» — D334, было 1200) и округление вниз (§11.4).
    expect(biomassDiff(tuning, 2, 'carrier')).toBe(134);
    expect(biomassDiff(tuning, 2, 'outbreak')).toBe(WAVE_2_BUDGET);
    expect(biomassDiff(tuning, 2, 'pandemic')).toBe(173);
    expect(biomassDiff(tuning, 20, 'carrier')).toBe(1190);
    expect(biomassDiff(tuning, 20, 'pandemic')).toBe(1540);
  });

  it('чемпион в фазе 0 не выпускается даже на босс-волне (D149)', () => {
    expect(buildChampion()).toBeUndefined();
    const spec = composeWave(
      testContent,
      composePopulation(rankedElite()),
      composeFitness(rankedValues()),
      [],
      5,
      testBiome,
      biomassDiff(testContent.tuning, 5, 'outbreak'),
      testBudget(),
      composeRng(5),
    );
    expect(spec.champion).toBeUndefined();
    expect(spec.fallback).toBe(false);
  });

  it('состав волны отвергает приманку и нечитаемую карту вслух, а не молча (§8.11, D26)', () => {
    const pop = composePopulation(rankedElite());
    const fitness = composeFitness(rankedValues());
    const wave = (cards: MutationCard[], population: Population = pop): WaveSpec =>
      composeWave(testContent, population, fitness, cards, 2, testBiome, WAVE_2_BUDGET, testBudget(), composeRng(2));

    // Потолок доли приманок ручки не имеет, а ген заперт (§7.7): ветка обязана отказать, а не
    // собрать волну без потолка. Тот же отказ стоит в оценке (§8.6).
    const decoyPop = composePopulation(rankedElite());
    // Приманка ставится всей элите, а не одному слоту: выборка внутри ниши взвешенная, и на одном
    // слоте тест зависел бы от розыгрыша.
    for (let slot = 0; slot < decoyPop.eliteCount; slot++) {
      decoyPop.genomes[slot * GENE_COUNT + GENE.decoy] = 500;
    }
    expect(() => wave([], decoyPop)).toThrow(/приманк|decoy/i);

    // Слот и ниша карты — индексы: за границей массива чтение молча даёт `undefined`, а из него
    // число существ группы выходит `NaN`.
    expect(() => wave([promiseCard(pop.eliteCount, 0, 2)])).toThrow(/слот элиты/);
    expect(() => wave([promiseCard(0, 256, 2)])).toThrow(/нишу/);
  });

  it('шестой шаг конвейера отдаёт состав ЦЕЛЕВОЙ волны, а не null (§8.2, D202)', () => {
    const pop = testPopulation();
    const result = stepGeneration(
      testContent,
      testLayout(),
      testArsenal(),
      pop,
      null,
      COMPLETED_WAVE,
      testBudget(),
      'outbreak',
      testEvalBudget(pop, 1),
      stream(MASTER_SEED, 'evo', GENERATION),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    const spec = result.waveSpec;
    expect(spec.wave).toBe(TARGET_WAVE);
    expect(spec.biomassBudget).toBe(biomassDiff(testContent.tuning, TARGET_WAVE, 'outbreak'));
    expect(spec.fallback).toBe(false);
    expect(spec.groups.length).toBeGreaterThan(0);
    let sum = 0;
    for (const group of spec.groups) sum += creatureCost(testContent, group.genome) * group.count;
    expect(sum).toBeLessThanOrEqual(spec.biomassBudget);
  });

  /**
   * Розыгрыш с наперёд записанным списком `permille()` и нулевым `int()`.
   *
   * Вход каждой группы известен до вызова, поэтому в результате читается и порядок обхода групп
   * (D98), и то, что задержки считались уже ПО НАЗНАЧЕННЫМ входам (D217). Локальный, а не общий
   * `scriptedRng`: тот отказывает на `int()`, а составу волны розыгрыш выборки нужен.
   */
  function entranceRng(permilles: readonly number[]): Rng {
    let at = 0;
    return {
      int: (): number => 0,
      permille: (): number => {
        if (at >= permilles.length) {
          throw new Error(`entranceRng: розыгрыш ${at + 1} сверх списка из ${permilles.length} (D79)`);
        }
        return permilles[at++];
      },
      chance: (): boolean => false,
    };
  }

  /** Шестнадцать слотов одной ниши: там, где важен не ранг ниши, а сама выборка внутри неё. */
  function oneNiche(genomeOf: (slot: number) => Genome, niche = 0): { genome: Genome; niche: number }[] {
    const out: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) out.push({ genome: genomeOf(slot), niche });
    return out;
  }

  /** Задержки групп в порядке массива — вторая половина шага 4 §8.11. */
  function delays(spec: WaveSpec): number[] {
    return spec.groups.map((group) => group.delayTicks);
  }

  /** Входы групп в порядке массива — первая половина шага 4 §8.11. */
  function entrances(spec: WaveSpec): number[] {
    return spec.groups.map((group) => group.spawnIndex);
  }

  it('остаток доли ниши хранится по стабильному id ниши, а не по её рангу (C6, §8.9)', () => {
    // Ранг и id расходятся нарочно: средняя оценка РАСТЁТ с номером ниши, то есть ранги идут
    // 3 → 2 → 1 → 0, а доли 63 / 39 / 31 / 23 обязаны лечь на ниши 3, 2, 1, 0 именно в этом порядке.
    // При индексировании остатка рангом доля 63 досталась бы нише 0, а нише 3 остались бы 23 — и
    // дорогая элита за 34 не влезла бы в собственную долю вовсе.
    const elite: { genome: Genome; niche: number }[] = [];
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % 4;
      elite.push({ genome: niche === 3 ? heavyGenome() : cheapGenome(), niche });
      values.push(1000 * (niche + 1));
    }
    expect(Math.trunc((WAVE_2_BUDGET * 40) / 100)).toBe(63);
    expect(Math.trunc((WAVE_2_BUDGET * 15) / 100)).toBe(23);
    expect(creatureCost(testContent, heavyGenome())).toBe(34);

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(values),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    // Старшая ниша — та, у которой выше средняя оценка (id 3), и первой в волну идёт именно она.
    expect(sameGenome(spec.groups[0].genome, heavyGenome())).toBe(true);
    // Разбор числами: 34 (ниша 3 из доли 63) · 20 + 10 (ниша 2 из 39) · 20 + 10 (ниша 1 из 31) ·
    // 20 (ниша 0 из 23) · остаток 44 диким типом парами.
    expect(counts(spec)).toEqual([1, 2, 1, 2, 1, 2, 2, 2]);
    expect(totalCost(spec)).toBe(154);
    expect(WAVE_2_BUDGET - totalCost(spec)).toBe(4);
  });

  it('выборка внутри ниши не берёт нулевой вес: граница `weightedPick` строгая (D209)', () => {
    // Слот 0 оценён в НОЛЬ (аномалия прогона, D206) и стоит первым в кумулятивной сумме, то есть
    // `cum[0]` = 0. При розыгрыше 0 нестрогая граница `cum[i] >= r` выбрала бы ровно его — геном с
    // нулевым весом, — а строгая `cum[i] > r` уходит к первому слоту с ненулевой оценкой.
    const mid = midGenome();
    const cheap = cheapGenome();
    const spec = composeWave(
      testContent,
      composePopulation(oneNiche((slot) => (slot === 0 ? mid : cheap))),
      composeFitness([0, ...new Array<number>(MU - 1).fill(5000)]),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      // `int()` = 0 — единственная точка шкалы, где строгая граница отличается от нестрогой.
      fixedRng(0),
    );

    expect(hasGenome(spec, mid)).toBe(false);
    expect(sameGenome(spec.groups[0].genome, cheap)).toBe(true);
    expect(counts(spec)).toEqual([2, 2, 2, 2, 2, 2, 2, 1]);
    expect(totalCost(spec)).toBe(150);
  });

  it('кумулятивная сумма выборки набирается по возрастанию слота (§17.2, D79)', () => {
    // Веса всех шестнадцати слотов равны, значит выбор решает только ПОРЯДОК обхода: при розыгрыше
    // 0 строгая граница отдаёт первый элемент ряда. Обход по возрастанию слота — это слот 0
    // (дешёвый геном), обход в обратную сторону — слот 15 (средний), и состав волны становится
    // другим.
    const cheap = cheapGenome();
    const mid = midGenome();
    const spec = composeWave(
      testContent,
      composePopulation(oneNiche((slot) => (slot === 0 ? cheap : mid))),
      composeFitness(flatValues(1000)),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      fixedRng(0),
    );

    expect(sameGenome(spec.groups[0].genome, cheap)).toBe(true);
    expect(hasGenome(spec, mid)).toBe(false);
    expect(counts(spec)).toEqual([2, 2, 2, 2, 2, 2, 2, 1]);
    expect(totalCost(spec)).toBe(150);
  });

  it('оценка ровно 0 — это ОЦЕНЁН, а не «не оценён» (D206, D208)', () => {
    // D206: аномалия хотя бы одного прогона обнуляет оценку слота целиком. Такой геном обязан
    // остаться в выборке с НУЛЕВЫМ весом, а не выпасть из волны: «не оценён» — это `value < 0`.
    const mid = midGenome();
    const allZero = composeWave(
      testContent,
      composePopulation(oneNiche(() => mid)),
      composeFitness(flatValues(0)),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    // Вся элита с нулевой суммой весов — вторая половина контракта `weightedPick`: «поровну»
    // одним `int(n)`, а не отказ и не пустая ниша. Волна собирается из элиты, а не диким типом.
    expect(hasGenome(allZero, mid)).toBe(true);
    expect(counts(allZero)).toEqual([2, 1, 2, 2, 2, 2, 2]);
    expect(totalCost(allZero)).toBe(154);

    // И тот же ноль виден в РАНЖИРОВАНИИ ниш: один нулевой слот из восьми опускает среднюю нишу 0
    // до 875 против 1000 у ниши 1, то есть старшую долю 40 % берёт ниша 1. Выброси ноль из
    // выборки — средние сравняются, и по D89 старший ранг ушёл бы к меньшему id, то есть нише 0.
    const elite: { genome: Genome; niche: number }[] = [];
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % 2;
      elite.push({ genome: niche === 0 ? mid : cheapGenome(), niche });
      values.push(slot === 0 ? 0 : 1000);
    }

    const ranked = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(values),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    // Ниша 1 первая: три пары дешёвых из доли 63, затем пара средних из доли 39, затем дикий тип.
    for (let i = 0; i < 3; i++) expect(sameGenome(ranked.groups[i].genome, cheapGenome())).toBe(true);
    expect(sameGenome(ranked.groups[3].genome, mid)).toBe(true);
    expect(counts(ranked)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    expect(totalCost(ranked)).toBe(156);
  });

  it('элита с числом ниш больше `budget.nicheCount` отвергается вслух (D209)', () => {
    // Пять различных ниш при четырёх долях профиля «Вспышки»: `shares[4]` не существует, и без
    // отказа `trunc(158 × undefined / 100)` дал бы `NaN`, а запись в `Int32Array` — молчаливый ноль,
    // то есть лишние ниши получили бы нулевую долю вместо громкого отказа.
    const five: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) five.push({ genome: cheapGenome(), niche: slot % 5 });
    const budget = testBudget();
    expect(budget.nicheCount).toBe(4);

    const wave = (elite: { genome: Genome; niche: number }[]): WaveSpec =>
      composeWave(
        testContent,
        composePopulation(elite),
        composeFitness(flatValues(1000)),
        [],
        2,
        testBiome,
        WAVE_2_BUDGET,
        budget,
        composeRng(2),
      );

    expect(() => wave(five)).toThrow(/различных ниш/);
    // И проверка не «всегда красная»: ровно четыре ниши профиль покрывает и отказа не вызывает.
    expect(() => wave(rankedElite())).not.toThrow();
  });

  it('ниша обещания берётся из карты, а не из разметки популяции (D26, D27)', () => {
    // D27 предупреждает ровно об этом: карта снимается ДО замещения иммигрантами, слот 0–15 может
    // быть переписан, и ниша карты перестаёт совпадать с нишей слота. Здесь слот 0 размечен нишей 3,
    // а карта помнит нишу 0 — значит доля списывается с ниши 0 (39 − 34 = 5), и средний геном ниши 0
    // за 18 в волну уже не помещается.
    const heavy = heavyGenome();
    const mid = midGenome();
    const elite: { genome: Genome; niche: number }[] = [];
    const values: number[] = [];
    for (let slot = 0; slot < MU; slot++) {
      elite.push(slot === 0 ? { genome: heavy, niche: 3 } : { genome: mid, niche: 0 });
      values.push(slot === 0 ? 5000 : 1000);
    }

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(values),
      [promiseCard(0, 0, 2)],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    // Обещание за счёт ниши 0 (доля 39), затем ниша 3 берёт свою долю 63 второй дорогой группой, а
    // на нишу 0 остаётся 5 — меньше 18, и средний геном не входит вовсе.
    expect(sameGenome(spec.groups[0].genome, heavy)).toBe(true);
    expect(sameGenome(spec.groups[1].genome, heavy)).toBe(true);
    expect(hasGenome(spec, mid)).toBe(false);
    expect(counts(spec)).toEqual([1, 1, 2, 2, 2, 2, 1]);
    expect(totalCost(spec)).toBe(WAVE_2_BUDGET);
  });

  it('обещания карт идут в порядке списка карт (§8.17, шаг 1, D98)', () => {
    // Две карты с РАЗНЫМИ геномами и разными нишами: порядок обещаний задаёт порядок групп, а с ним
    // и парность розыгрышей входа (`assignEntrances` тратит один `permille()` на группу в порядке
    // массива). Перестановка обхода разворачивает обе группы и вместе с ними — их входы.
    const heavy = heavyGenome();
    const pricy = pricyGenome();
    const elite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) {
      if (slot === 0) elite.push({ genome: heavy, niche: 0 });
      else if (slot === 1) elite.push({ genome: pricy, niche: 1 });
      else elite.push({ genome: cheapGenome(), niche: slot % 2 });
    }

    const spec = composeWave(
      testContent,
      composePopulation(elite),
      composeFitness(flatValues(1000)),
      [promiseCard(0, 0, 2), promiseCard(1, 1, 2)],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      composeRng(2),
    );

    expect(sameGenome(spec.groups[0].genome, heavy)).toBe(true);
    expect(sameGenome(spec.groups[1].genome, pricy)).toBe(true);
    expect(totalCost(spec)).toBeLessThanOrEqual(WAVE_2_BUDGET);
  });

  it('входы назначаются ДО задержек, и интервал считается по назначенным входам (D207, D217)', () => {
    // Розыгрыши входов записаны наперёд и чередуются, значит группы ложатся на входы по очереди.
    // Интервал считается ДЛЯ КАЖДОГО ВХОДА отдельно (D217), поэтому лестница задержек идёт парами
    // 0 / 0 / 100 / 100 / … (потолок D332); посчитай задержки ДО назначения входов — и все группы
    // окажутся на входе 0 одним списком 0 / 100 / 200 / 300 / …, то есть волна растянется вдвое.
    const entranceA = entranceWithRouteTag(testBiome, 1);
    const entranceB = entranceWithRouteTag(testBiome, 2);
    const alternating = [0, 999, 0, 999, 0, 999, 0, 999];

    const wild = wildTypeWave(testContent, testBiome, WAVE_1_BUDGET, entranceRng(alternating.slice(0, 6)));
    expect(entrances(wild)).toEqual([entranceA, entranceB, entranceA, entranceB, entranceA, entranceB]);
    // Три группы на входе: `clamp(trunc(600 / 3), 10, 100)` = 100, и счётчик задержки свой у каждого.
    expect(delays(wild)).toEqual([0, 0, 100, 100, 200, 200]);

    const spec = composeWave(
      testContent,
      composePopulation(oneNiche(() => cheapGenome())),
      composeFitness(flatValues(1000)),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      entranceRng(alternating),
    );
    expect(spec.groups.length).toBe(alternating.length);
    expect(entrances(spec)).toEqual([
      entranceA,
      entranceB,
      entranceA,
      entranceB,
      entranceA,
      entranceB,
      entranceA,
      entranceB,
    ]);
    expect(delays(spec)).toEqual([0, 0, 100, 100, 200, 200, 300, 300]);
  });

  it('у биома с одним входом розыгрыш входа не тратится (D79, C5 строка 6)', () => {
    // Число обращений к потоку — часть контракта: лишний розыгрыш на группу сдвинул бы `rng.compose`
    // всей последующей волны. При единственном входе решать нечего, и ветка обязана молчать, а не
    // «разыграть и выбросить» — иначе длина последовательности зависела бы от карты, а не от состава.
    const single: BiomeData = { ...testBiome, spawns: [testBiome.spawns[0]] };

    const wildCounter = countingRng(composeRng(1));
    const wild = wildTypeWave(testContent, single, WAVE_1_BUDGET, wildCounter.rng);
    expect(entrances(wild)).toEqual([0, 0, 0, 0, 0, 0]);
    // Шесть групп одного входа: `clamp(trunc(600 / 6), 10, 100)` = 100.
    expect(delays(wild)).toEqual([0, 100, 200, 300, 400, 500]);
    expect(wildCounter.counts).toEqual({ int: 0, permille: 0, chance: 0 });

    const composeCounter = countingRng(composeRng(2));
    const spec = composeWave(
      testContent,
      composePopulation(oneNiche(() => cheapGenome())),
      composeFitness(flatValues(1000)),
      [],
      2,
      single,
      WAVE_2_BUDGET,
      testBudget(),
      composeCounter.rng,
    );
    // Три выборки внутри ниши — и ни одного `permille()`: восемь групп волны входа не разыгрывают.
    expect(spec.groups.length).toBe(8);
    expect(composeCounter.counts).toEqual({ int: 3, permille: 0, chance: 0 });
  });

  /**
   * Элита из шестнадцати слотов одной ниши: слот 0 — заданный, остальные пятнадцать — дешёвые.
   *
   * Нужна трём тестам ниже, и всем по одной причине: они смотрят, КТО попал в пул взвешенной
   * выборки. Пока в нише один геном, пул не наблюдаем вовсе — состав волны одинаков при любом
   * наборе кандидатов.
   */
  function oneNicheElite(first: Genome): { genome: Genome; niche: number }[] {
    const out: { genome: Genome; niche: number }[] = [{ genome: first, niche: 0 }];
    for (let slot = 1; slot < MU; slot++) out.push({ genome: cheapGenome(), niche: 0 });
    return out;
  }

  it('обещание карты ограничено и остатком БЮДЖЕТА, а не только долей своей ниши (D200)', () => {
    // Вторая половина D200: обе выборки ограничены `min(остаток доли, бюджет − потрачено)`. Первую
    // половину (пол в одно существо) закрывает тест «геном из карты всегда присутствует», а эта
    // остаётся невидимой, пока доля ниши МЕНЬШЕ остатка бюджета — то есть во всех фикстурах выше.
    //
    // Здесь наоборот: бюджет 50 при долях 20/12/10/7. Первое обещание — дорогая элита ниши 3 за 34:
    // пол даёт одно существо и съедает бюджет до остатка 16. Второе обещание — дешёвый геном ниши 0,
    // у которого доля 20 БОЛЬШЕ остатка 16: по доле влезли бы два существа за 20, по бюджету — одно.
    const pop = composePopulation(rankedElite());
    const spec = composeWave(
      testContent,
      pop,
      composeFitness(rankedValues()),
      [promiseCard(3, 3, 2), promiseCard(0, 0, 2)],
      2,
      testBiome,
      50,
      testBudget(),
      fixedRng(0),
    );

    expect(sameGenome(spec.groups[0].genome, heavyGenome())).toBe(true);
    expect(spec.groups[0].count).toBe(1);
    // Одно существо, а не два: предел взят по остатку бюджета.
    expect(sameGenome(spec.groups[1].genome, cheapGenome())).toBe(true);
    expect(spec.groups[1].count).toBe(1);
    expect(totalCost(spec)).toBeLessThanOrEqual(50);
  });

  it('обещание, не влезающее в бюджет волны, отвергается отказом, а не молча (D200, C13)', () => {
    // Загородка на случай, когда обещания карт исчерпали бюджет: D200 считает его недостижимым
    // (три карты по потолку стоимости съедают максимум 67 % бюджета), но если он всё же настал —
    // это противоречие между «карта = обещание» и «сумма стоимостей групп не превышает бюджет
    // волны», и выбирать между двумя нормами канона исполнитель не вправе.
    //
    // Фикстура ставит дорогую элиту в ДВЕ ниши и даёт по обещанию на каждую: 34 + 34 = 68 при
    // бюджете 50. Без загородки волна выходит за бюджет — и инвариант C13, ради которого написан
    // весь день, нарушается молча.
    const elite: { genome: Genome; niche: number }[] = [];
    for (let slot = 0; slot < MU; slot++) {
      const niche = slot % 4;
      elite.push({ genome: niche >= 2 ? heavyGenome() : cheapGenome(), niche });
    }

    expect(() =>
      composeWave(
        testContent,
        composePopulation(elite),
        composeFitness(rankedValues()),
        [promiseCard(2, 2, 2), promiseCard(3, 3, 2)],
        2,
        testBiome,
        50,
        testBudget(),
        fixedRng(0),
      ),
    ).toThrow(/обещанная группа/);
  });

  it('в выборку ниши идут только ОЦЕНЁННЫЕ слоты элиты (D208, D210)', () => {
    // Неоценённый слот элиты — не выдумка: мягкие меры дня 8 (D27, T-0.8.3) переписывают четырёх
    // худших элит иммигрантами, и до первой оценки у тех `value = −1`. Попав в пул, такой слот
    // получил бы вес `max(0, −1)` = 0 — и при равных нулевых весах выборка идёт РАВНОМЕРНО, то есть
    // неоценённый геном вышел бы в волну наравне с измеренными.
    const pop = composePopulation(oneNicheElite(midGenome()));
    const fitness = composeFitness(flatValues(0));
    fitness[0] = { ...fitness[0], value: UNEVALUATED };

    const spec = composeWave(testContent, pop, fitness, [], 2, testBiome, WAVE_2_BUDGET, testBudget(), fixedRng(0));
    expect(hasGenome(spec, midGenome())).toBe(false);
  });

  it('в выборку ниши идёт только μ-элита, а не вся популяция (§8.11)', () => {
    // Слоты 16–63 — потомки текущего поколения: они не оценены и в состав волны не входят вовсе
    // (§8.17 «выбирает только из слотов 0 … eliteCount−1»). Во всех прочих фикстурах это незаметно,
    // потому что потомки неоценены и отсеиваются вторым фильтром; здесь потомок оценён и стоит
    // дороже — если пул расширить до всей популяции, он немедленно выиграет выборку.
    const pop = composePopulation(oneNicheElite(cheapGenome()));
    pop.genomes.set(midGenome(), MU * GENE_COUNT);
    pop.niches[MU] = 0;
    const fitness = composeFitness(flatValues(0));
    fitness[MU] = { ...fitness[MU], value: 5000 };

    const spec = composeWave(testContent, pop, fitness, [], 2, testBiome, WAVE_2_BUDGET, testBudget(), fixedRng(0));
    expect(hasGenome(spec, midGenome())).toBe(false);
  });

  it('вход `weightedPick` — КУМУЛЯТИВНАЯ сумма, а не ряд весов (§8.11, D79)', () => {
    // `weightedPick` ждёт неубывающий ряд и ищет первый индекс, у которого накопленная сумма строго
    // больше розыгрыша. Подай ему сами веса — и ряд перестанет быть кумулятивным: полная сумма
    // окажется весом ПОСЛЕДНЕГО кандидата, а при нулевом хвосте — нулём, то есть выборка свалится в
    // равномерную ветку и выберет первого попавшегося.
    //
    // Фикстура ставит нулевой вес в хвост: слот 0 — дорогой геном с нулём, слоты 1–14 — дешёвые со
    // ста, слот 15 — дешёвый с нулём. Кумулятивный ряд даёт полную сумму 1400 и выбирает слот 1;
    // ряд весов даёт «полную сумму» 0, равномерную ветку и слот 0.
    const pop = composePopulation(oneNicheElite(midGenome()));
    const values = flatValues(100);
    values[0] = 0;
    values[MU - 1] = 0;

    const spec = composeWave(
      testContent,
      pop,
      composeFitness(values),
      [],
      2,
      testBiome,
      WAVE_2_BUDGET,
      testBudget(),
      fixedRng(0),
    );
    expect(hasGenome(spec, midGenome())).toBe(false);
  });

  it('конвейер доводит множитель сложности до бюджета волны (D213, §11.4)', () => {
    // `difficulty` в `stepGeneration` нужен ровно одному месту — шестому шагу, где базовый бюджет
    // волны умножается на множитель сложности. Все прочие тесты конвейера идут на «Вспышке», у
    // которой множитель ровно 1000 ‰, то есть неотличим от его отсутствия. На «Пандемии» (1100 ‰,
    // D334) разница видна: 158 против 173.
    const tuning = testContent.tuning;
    const difficulty: DifficultyId = 'pandemic';
    const mutation = budgetFromTuning(tuning, difficulty, protoLockedGenes());
    expect(biomass(tuning, TARGET_WAVE)).toBe(WAVE_2_BUDGET);
    expect(biomassDiff(tuning, TARGET_WAVE, difficulty)).toBe(173);

    const pop = testPopulation();
    const result = stepGeneration(
      testContent,
      testLayout(),
      testArsenal(),
      pop,
      null,
      COMPLETED_WAVE,
      mutation,
      difficulty,
      testEvalBudget(pop, 1),
      stream(MASTER_SEED, 'evo', GENERATION),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    );

    expect(result.waveSpec.biomassBudget).toBe(biomassDiff(tuning, TARGET_WAVE, difficulty));
    expect(result.waveSpec.biomassBudget).not.toBe(biomass(tuning, TARGET_WAVE));
  });
});

/**
 * T-0.3.9 · быстрая половина оснастки критерия дня 3 (D211, D214).
 *
 * Сам критерий — два теста в `packages/core/test/evolution-property.slow.ts`: тридцать два забега по
 * двенадцать поколений, минуты работы, и в обычный `pnpm test` они не входят («Грабли» карточки).
 * Здесь стоит то, что этими двумя тестами НЕ проверяется и потому проходило бы молча: оба их порога
 * сравнивают число с числом и с огромным запасом (0 ‰ против 50 ‰ и ≈740 ‰ против 300 ‰), а значит
 * всё, что не переворачивает знак этих неравенств, приёмка не замечает — подменённая единица
 * утечки, подменённая медиана, подменённая деривация сидов, ослабленная на башню расстановка,
 * стартовая популяция на потоке поколения 1 и «замороженный» снимок, который на самом деле ссылка.
 *
 * Все проверки блока быстрые: ни одна не гоняет ни одного поколения оценки. Самая дорогая из них —
 * одна волна дикого типа на эталонной расстановке, чтобы сверить единицу утечки с той, которую
 * ядро пишет в журнал событий.
 */
describe('T-0.8.3 · шаг поколения несёт память мягкого давления (§8.10)', () => {
  /** Поколение целиком на настоящем конвейере; `pop.niches` размечает сам шаг, на месте. */
  function step(content: ContentIndex, diversity: DiversityState, evoSeed: number = MASTER_SEED) {
    const pop = testPopulation();
    const result = stepGeneration(
      content,
      testLayout(),
      testArsenal(),
      pop,
      null,
      COMPLETED_WAVE,
      testBudget(),
      'outbreak',
      testEvalBudget(pop, 1, TARGET_WAVE),
      stream(evoSeed, 'evo', GENERATION),
      MASTER_SEED,
      GENERATION,
      diversity,
    );
    return { pop, result };
  }

  /** Сколько генов мутировало у потомка слота (журнал §8.3). */
  function mutatedCount(pop: Population, slot: number): number {
    const stride = pop.mutatedGenes.length / pop.size;
    let count = 0;
    for (let k = 0; k < stride; k++) if (pop.mutatedGenes[slot * stride + k] >= 0) count++;
    return count;
  }

  it('память продвигается по H ниш ЭТОЙ популяции и уезжает в результат новым объектом', () => {
    const before: DiversityState = { ...emptyDiversity(), belowThresholdGenerations: 1 };
    const { pop, result } = step(testContent, before);
    const k = testBudget().nicheCount;
    // Ниши размечены шагом на месте, поэтому H считается по ним же — тем, что видит раннер ботов.
    const h = entropyPermille(pop.niches, k);
    expect(result.diversity).toEqual(advanceDiversity(before, h, k, testContent.tuning));
    expect(result.diversity).not.toBe(before);
    expect(before.belowThresholdGenerations, 'аргумент не правится на месте').toBe(1);

    // Порог в 200 ‰ популяция заведомо перешагивает: счёт обязан оборваться, а меры — остаться выключенными.
    // Без этого случая шаг, считающий H по пустой разметке (нулевая энтропия — всегда «ниже порога»),
    // совпал бы с настоящим там, где настоящая H тоже низка.
    const calm = contentWithTuning((t) => {
      t.evolution.entropyThresholdRel = 100;
    });
    const calmed = step(calm, before);
    expect(calmed.result.diversity.belowThresholdGenerations).toBe(0);
    expect(calmed.result.diversity.softPressure).toBe(false);
  });

  it('включённые шагом меры доходят до evolve того же поколения: потомки малой ниши получают лишний ген', () => {
    // Порог 1000 ‰ от log2 k и серия в одно поколение включают меры на ПЕРВОМ же поколении при любой
    // неидеальной разметке ниш, поэтому на входе их ещё нет, а в `evolve` они обязаны прийти из шага.
    const eager = contentWithTuning((t) => {
      t.evolution.entropyThresholdRel = 1000;
      t.evolution.entropyGenerations = 1;
    });
    const k = testBudget().nicheCount;
    const genes = testBudget().genes;
    let extra = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { pop, result } = step(eager, emptyDiversity(), seed);
      expect(result.diversity.softPressure, `сид ${seed}: меры включены шагом`).toBe(true);
      const small = smallestNiche(pop.niches, k);
      for (let slot = 16; slot < 64; slot++) {
        const parent = result.population.parentIndex[slot];
        const inSmall = pop.niches[result.elite[parent]] === small;
        const count = mutatedCount(result.population, slot);
        if (inSmall) {
          expect(count).toBeLessThanOrEqual(genes + 1);
          if (count === genes + 1) extra++;
        } else {
          expect(count, `сид ${seed}, слот ${slot}: родитель вне малой ниши`).toBeLessThanOrEqual(genes);
        }
      }
    }
    // Без мер больше `genes` генов не мутирует никто: если лишний ген встретился, его принёс шаг.
    expect(extra).toBeGreaterThan(0);
  });

  it('при ручках по умолчанию первое поколение мер не включает: серия в два поколения', () => {
    const { result } = step(testContent, emptyDiversity());
    expect(result.diversity.softPressure).toBe(false);
  });

  /** Контент, в котором меры включаются на первом же поколении: порог 1000 ‰ от log2 k и серия в одно поколение. */
  function eager(): ContentIndex {
    return contentWithTuning((t) => {
      t.evolution.entropyThresholdRel = 1000;
      t.evolution.entropyGenerations = 1;
    });
  }

  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  it('карты строятся только для пережившей замещение части элиты: иммигрант на месте карты был бы чужим геномом (D210, D336)', () => {
    const immigrants = testContent.tuning.evolution.immigrants;
    const survivors = testPopulation().eliteCount - immigrants;
    let plainReachesTail = 0;
    for (const seed of SEEDS) {
      // Без мер карты свободно берут любое место элиты, в том числе хвостовое, — это и есть опасность.
      const plain = step(testContent, emptyDiversity(), seed).result;
      if (plain.cards.some((card) => card.eliteIndex >= survivors)) plainReachesTail++;

      const { result } = step(eager(), emptyDiversity(), seed);
      expect(result.diversity.softPressure, `сид ${seed}: меры включены шагом`).toBe(true);
      expect(result.cards, `сид ${seed}`).toHaveLength(3);
      for (const card of result.cards) {
        expect(card.eliteIndex, `сид ${seed}, карта ${card.id}`).toBeLessThan(survivors);
        // Слот карты оценён: в нём сидит переживший, а не иммигрант с оценкой «не оценён».
        expect(result.fitness[card.eliteIndex].value, `сид ${seed}, карта ${card.id}`).toBeGreaterThanOrEqual(0);
      }
    }
    // Не вакуум: на этих сидах без мер хвостовые места элиты в картах бывают.
    expect(plainReachesTail).toBeGreaterThan(0);
  });

  it('результат шага по-прежнему несёт полную элиту, а слоты пережившей части — её геномы по порядку', () => {
    const immigrants = testContent.tuning.evolution.immigrants;
    for (const seed of SEEDS.slice(0, 4)) {
      const { pop, result } = step(eager(), emptyDiversity(), seed);
      expect(result.elite, `сид ${seed}`).toHaveLength(pop.eliteCount);
      const survivors = pop.eliteCount - immigrants;
      for (let rank = 0; rank < survivors; rank++) {
        expect(Array.from(genomeAt(result.population, rank)), `сид ${seed}, ранг ${rank}`).toEqual(
          Array.from(genomeAt(pop, result.elite[rank])),
        );
      }
      for (let rank = survivors; rank < pop.eliteCount; rank++) {
        expect(result.fitness[rank].value, `сид ${seed}, слот ${rank}`).toBe(UNEVALUATED);
        expect(result.population.parentIndex[rank], `сид ${seed}, слот ${rank}`).toBe(-1);
      }
    }
  });

  it('при выключенных мерах карты вольны брать любые места элиты, и замещения нет', () => {
    for (const seed of SEEDS) {
      const { pop, result } = step(testContent, emptyDiversity(), seed);
      for (let rank = 0; rank < pop.eliteCount; rank++) {
        expect(result.fitness[rank].value, `сид ${seed}, слот ${rank}`).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('T-0.3.9 · оснастка свойства эволюции', () => {
  it('T-0.3.9 · утечка линии измеряется в промилле §18.2 — той же величиной, что ядро пишет в WAVE_END', () => {
    // Волна с НЕНУЛЕВОЙ утечкой обязательна: при нулевой утечке любой делитель даёт ноль, и
    // проверка была бы слепа ровно к тому, ради чего стоит.
    const wave = 2;
    const spec = wildTypeWave(
      testContent,
      testBiome,
      biomassDiff(testContent.tuning, wave, 'outbreak'),
      stream(MASTER_SEED, 'compose', wave),
    );
    const result = simulateWave(testContent, testLayout(), spec, 11);
    expect(result.spawnedBiomass).toBe(150);
    expect(result.leakedBiomass).toBe(100);

    // Утечка записи `WAVE_END` (§17.5: поле `a` — «утечка в промилле») — это число самого ядра.
    let written = -1;
    for (let at = 0; at + EVENT_STRIDE <= result.events.length; at += EVENT_STRIDE) {
      if (result.events[at + 1] === EventType.WAVE_END) written = result.events[at + 4];
    }
    expect(written).toBe(666);
    expect(linePermille(result.leakedBiomass, result.spawnedBiomass)).toBe(written);

    // Единица §18.2 поштучно: 1000 ‰ = 100 %, деление усечением (§17.2), пустая волна — ноль.
    expect(linePermille(1, 2)).toBe(500);
    expect(linePermille(2, 3)).toBe(666);
    expect(linePermille(100, 100)).toBe(1000);
    expect(linePermille(0, 100)).toBe(0);
    expect(linePermille(7, 0)).toBe(0);
    // Больше 100 % утечки не бывает: утёкшая биомасса — часть выпущенной.
    expect(() => linePermille(2, 1)).toThrow(/вне 0…1000/);
  });

  it('T-0.3.9 · медиана линии — нижняя из двух средних, по числовому порядку и не среднее', () => {
    // Нижняя из двух средних при чётной длине: верхняя даёт другое число приёмки.
    expect(median([1, 2, 3, 4])).toBe(2);
    expect(median([0, 10])).toBe(0);
    // Не среднее арифметическое: у этой выборки среднее 25, медиана 0 (D211 требует медиану).
    expect(median([0, 0, 0, 100])).toBe(0);
    // Сравнение числовое, а не лексикографическое: сортировка по умолчанию дала бы 2 (§17.2).
    expect(median([2, 10, 3])).toBe(3);
    expect(median([-40, -5, 1])).toBe(-5);
    expect(median([7])).toBe(7);
    expect(() => median([])).toThrow();

    expect(spread([3, -2, 7])).toEqual({ min: -2, max: 7 });
    // Положительный эффект — СТРОГО больше нуля: ноль означает «эффекта нет», а не улучшение.
    expect(positiveCount([-1, 0, 1])).toBe(1);
    expect(positiveCount([0, 0, 0])).toBe(0);
  });

  it('T-0.3.9 · эффект забега — ПАРНАЯ разница по переходам, а не разность медиан веток (D214)', () => {
    const transitions: Transition[] = [
      { wave: 2, biomassBudget: 158, adaptivePermille: 10, controlPermille: 0, diffPermille: 10 },
      { wave: 3, biomassBudget: 190, adaptivePermille: 0, controlPermille: 100, diffPermille: -100 },
    ];
    // Парная: trunc((10 + (−100)) / 2) = −45.
    expect(meanPaired(transitions)).toBe(-45);
    // Непарная разность медиан на той же паре даёт 0 — то есть «эффекта нет» там, где он −45 ‰.
    const adaptive = transitions.map((t) => t.adaptivePermille);
    const control = transitions.map((t) => t.controlPermille);
    expect(median(adaptive) - median(control)).toBe(0);

    expect(meanPaired([])).toBe(0);
    // Разница обязана быть разницей своих же веток: иначе «парность» держалась бы на комментарии.
    expect(() => meanPaired([{ ...transitions[0], diffPermille: 11 }])).toThrow(/парным/);
  });

  it('T-0.3.9 · сиды забегов заранее зафиксированы: чистая функция номера, наборы не пересекаются', () => {
    const calibration = calibrationSeeds(CONTROL_RUNS);
    const control = controlSeeds(CONTROL_RUNS);

    // «Заранее зафиксированные сиды» D211 — это адресуемость по номеру: сид забега 17 называется, не
    // разыграв предыдущие шестнадцать. Очередное значение общего генератора это свойство теряет.
    for (let i = 0; i < CONTROL_RUNS; i++) {
      expect(calibration[i]).toBe(harnessSeed(CALIBRATION_STREAM, i));
      expect(control[i]).toBe(harnessSeed(CONTROL_STREAM, i));
    }
    expect(harnessSeed(CONTROL_STREAM, 0)).toBe(streamSeed(HARNESS_SEED, CONTROL_STREAM, 0));
    // Размер набора сида не меняет.
    expect(calibrationSeeds(4)).toEqual(calibration.slice(0, 4));
    // Контроль — held-out: пересечения с набором калибровки нет ни в одном забеге (D211).
    for (const seed of control) expect(calibration).not.toContain(seed);
    // Корень заморожен вместе с калибровкой: его смена сменила бы оба набора разом.
    expect(HARNESS_SEED).toBe(20260913);
    // Объём и длина линии — из §17.9 («за 12 поколений») и D211 («тридцать два запуска»).
    expect(GENERATIONS).toBe(12);
    expect(CONTROL_RUNS).toBe(32);
  });

  it('T-0.3.9 · замороженная расстановка: восемь башен на 920 АТФ, все клетки проходят canPlace', () => {
    const layout = staticLayout();
    expect(layout.biome).toBe(TEST_BIOME);
    expect(layout.barriers).toHaveLength(0);
    expect(layout.zones).toHaveLength(0);

    // Содержимое фикстуры выписано целиком: это главный артефакт D211, и ослабление её на одну
    // башню проходит оба порога медленной приёмки незамеченным.
    expect(layout.towers.map((t) => [t.id, t.type, t.x, t.y, t.priority, t.a, t.b])).toEqual([
      [0, 'tower:macrophage', 7, 3, 'first', 0, 0],
      [1, 'tower:complement', 15, 3, 'highest_hp', 0, 0],
      [2, 'tower:macrophage', 7, 12, 'first', 0, 0],
      [3, 'tower:complement', 15, 12, 'highest_hp', 0, 0],
      [4, 'tower:macrophage', 19, 6, 'first', 0, 0],
      [5, 'tower:macrophage', 19, 9, 'first', 0, 0],
      [6, 'tower:neutrophil', 19, 3, 'most_grouped', 0, 0],
      [7, 'tower:neutrophil', 9, 12, 'most_grouped', 0, 0],
    ]);

    // Расстановка выглядит так, как если бы игрок купил восемь башен и ничего не улучшал (§6.2, C8):
    // 4 × 100 + 2 × 140 + 2 × 120 = 920 АТФ.
    let cost = 0;
    for (const tower of layout.towers) {
      const data = testContent.towers[tower.type];
      if (data === undefined) throw new Error(`башня «${tower.type}» не найдена в контенте`);
      expect(tower.invested).toBe(data.cost);
      expect(tower.hp).toBe(data.hp);
      expect(tower.disabledTicks).toBe(0);
      cost += tower.invested;
    }
    expect(cost).toBe(920);

    // Примета правила отбора D219, которая обязана пережить перекалибровку: расстановка несёт ВСЕ
    // три вида урона, к которым у прототипа есть стойкость. Оборону одного вида популяция пробивает
    // одним геном стойкости, и такая проверка мерила бы меньше — поэтому список выше может смениться
    // при новой калибровке, а это свойство нет. Сверяется перебором, а не списком типов башен: важен
    // набор видов урона, а не то, какие именно башни его дают.
    const damage = layout.towers.map((tower) => testContent.towers[tower.type].damageType);
    for (const type of ['damage:kinetic', 'damage:oxidative', 'damage:enzymatic'] as const) {
      expect(damage, `вид урона ${type} не представлен в расстановке (D219, правило отбора 3)`).toContain(type);
    }

    // Все восемь клеток проходят `canPlace` (§5.2): фикстура, которую нельзя построить в игре, не
    // мерила бы ничего. Клетка помечается сразу — восьмая проверяется на сетке с семью башнями.
    const grid = makeGrid(testBiome);
    for (const tower of layout.towers) {
      const cell = tower.y * grid.width + tower.x;
      expect(grid.cells[cell]).toBe(CellType.buildable);
      expect(canPlace(grid, cell)).toBe(true);
      grid.cells[cell] = CellType.tower;
    }

    // Свой экземпляр на вызов: `Layout` изменяем (D119), общий связал бы тридцать два забега.
    const second = staticLayout();
    expect(second).not.toBe(layout);
    expect(second.towers[0]).not.toBe(layout.towers[0]);
    expect(second).toEqual(layout);
  });

  it('T-0.3.9 · подпись расстановки различает ветки пары: башня, клетка и приоритет входят в неё', () => {
    const layout = staticLayout();
    expect(layoutSignature(staticLayout())).toBe(layoutSignature(layout));

    const weaker = staticLayout();
    weaker.towers.pop();
    expect(layoutSignature(weaker)).not.toBe(layoutSignature(layout));

    const moved = staticLayout();
    moved.towers[0].x += 1;
    expect(layoutSignature(moved)).not.toBe(layoutSignature(layout));

    const reprioritised = staticLayout();
    reprioritised.towers[0].priority = 'last';
    expect(layoutSignature(reprioritised)).not.toBe(layoutSignature(layout));

    const other = staticLayout();
    other.towers[0].type = 'tower:neutrophil';
    expect(layoutSignature(other)).not.toBe(layoutSignature(layout));

    // Остальные шесть полей `TowerInstance` — тем же перебором, а не на выбор. Подпись охраняет
    // равенство расстановок у веток пары D214, и «разная оборона» — это в том числе разный уровень
    // улучшения: пара, чьи ветки различаются одной веткой A, обязана падать, а не зеленеть.
    const fields: readonly (readonly [string, (t: TowerInstance) => void])[] = [
      ['id', (t): void => void (t.id += 1)],
      ['y', (t): void => void (t.y += 1)],
      ['a', (t): void => void (t.a = ((t.a + 1) % 3) as Lvl)],
      ['b', (t): void => void (t.b = ((t.b + 1) % 3) as Lvl)],
      ['hp', (t): void => void (t.hp -= 1)],
      ['disabledTicks', (t): void => void (t.disabledTicks += 1)],
      ['invested', (t): void => void (t.invested += 1)],
    ];
    for (const [name, touch] of fields) {
      const changed = staticLayout();
      touch(changed.towers[0]);
      expect(layoutSignature(changed), `поле ${name} не входит в подпись расстановки`).not.toBe(
        layoutSignature(layout),
      );
    }
  });

  it('T-0.3.9 · снимок E(g−1) — копия, а не ссылка: k-means следующего поколения его не переразмечает', () => {
    const live = initialLinePopulation(MASTER_SEED);
    for (let slot = 0; slot < live.size; slot++) live.niches[slot] = slot % 4;

    const frozen = freezeGeneration(live, []);
    expect(frozen.generation).toBe(live.generation);

    // Это и делает `assignNiches` следующего поколения: переписывает `niches` во всех 64 слотах.
    for (let slot = 0; slot < live.size; slot++) live.niches[slot] = (slot + 1) % 4;
    for (let slot = 0; slot < live.size; slot++) expect(frozen.population.niches[slot]).toBe(slot % 4);
    expect(() => checkFrozen(frozen)).not.toThrow();

    // Ссылка вместо копии — ровно та ошибка, ради которой стоит подпись: `composeWave` раздаёт
    // бюджет волны по нишам (§8.11), и контроль собрался бы по нишам ТЕКУЩЕГО поколения.
    const alias: FrozenGeneration = {
      generation: live.generation,
      population: live,
      fitness: [],
      signature: populationSignature(live, []),
    };
    live.niches[0] = (live.niches[0] + 1) % 4;
    expect(() => checkFrozen(alias)).toThrow(/снимок поколения/);
  });

  it('T-0.3.9 · подпись снимка покрывает и приспособленность, а не одну популяцию', () => {
    // Вторая половина того же контракта D214: контрольная ветка взвешивает выборку элиты по
    // `fitness[slot].value` (§8.11), поэтому правка записи НА МЕСТЕ сместила бы её ровно так же,
    // как живая ссылка на `niches`. Массив копируется поверхностно — значит охранять должна подпись.
    const live = emptyPopulation(GENERATION);
    const scores: Fitness[] = [];
    for (let slot = 0; slot < live.size; slot++) {
      scores.push({
        value: slot * 10,
        coreDamage: 0,
        progress: 0,
        lifetime: 0,
        absorbed: 0,
        penalty: 0,
        telemetry: emptyTelemetry(testLayout(), testBiome),
      });
    }

    const frozen = freezeGeneration(live, scores);
    expect(() => checkFrozen(frozen)).not.toThrow();

    // Запись правится на месте — ни один массив популяции при этом не тронут.
    frozen.fitness[0].value = 9999;
    expect(() => checkFrozen(frozen)).toThrow(/снимок поколения/);
  });

  it('T-0.3.9 · подпись снимка покрывает геномы и журнал происхождения, а не одни ниши', () => {
    // Ниши и приспособленность закреплены соседними тестами, а геномы — главное содержимое снимка:
    // контрольная ветка собирает из них волну. Каждое поле шевелится отдельно, чтобы выпадение
    // любого из подписи было названо по имени, а не поймано случайно.
    const base = initialLinePopulation(MASTER_SEED);
    const reference = populationSignature(base, []);

    const genome = initialLinePopulation(MASTER_SEED);
    genome.genomes[0] += 1;
    expect(populationSignature(genome, []), 'геномы не входят в подпись снимка').not.toBe(reference);

    const eliteCount = base.eliteCount;
    const parent = initialLinePopulation(MASTER_SEED);
    parent.parentIndex[eliteCount] = (parent.parentIndex[eliteCount] + 1) % eliteCount;
    expect(populationSignature(parent, []), 'parentIndex не входит в подпись снимка').not.toBe(reference);

    const mutated = initialLinePopulation(MASTER_SEED);
    mutated.mutatedGenes[base.eliteCount * 3] = 21;
    expect(populationSignature(mutated, []), 'mutatedGenes не входит в подпись снимка').not.toBe(reference);

    const niche = initialLinePopulation(MASTER_SEED);
    niche.niches[0] = (niche.niches[0] + 1) % 4;
    expect(populationSignature(niche, []), 'niches не входят в подпись снимка').not.toBe(reference);
  });

  it('T-0.3.9 · стартовая популяция линии не переигрывает поток поколения 1', () => {
    expect(SEED_POPULATION_GENERATION).not.toBe(FIRST_PIPELINE_GENERATION);

    const line = initialLinePopulation(MASTER_SEED);
    const own = initialLinePopulationOnStream(stream(MASTER_SEED, 'evo', SEED_POPULATION_GENERATION));
    const collision = initialLinePopulationOnStream(stream(MASTER_SEED, 'evo', FIRST_PIPELINE_GENERATION));

    expect(Array.from(line.genomes)).toEqual(Array.from(own.genomes));
    // Тот же поток, которым потом мутирует поколение 1, дал бы ту же последовательность (D79).
    expect(Array.from(line.genomes)).not.toEqual(Array.from(collision.genomes));
  });
});
