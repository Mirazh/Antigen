/**
 * T-0.4.1 · атрибуция, имя линии, ориентир, контрмеры. Файл заводит эта карточка; T-0.4.2, T-0.4.3
 * и T-0.4.4 дополняют его своими блоками.
 *
 * Тесты каждого блока названы формулировкой критерия СВОЕЙ карточки («Атрибуция и имена» у T-0.4.1,
 * «Вход карт воспроизводим» у T-0.4.2), чтобы фильтр `-t` находил их все одной строкой: у T-0.4.1
 * три проверки самого критерия стоят первыми, остальные закрывают решения D231, D232, D233, D234,
 * D235, D241 и D148, которых критерий не видит.
 *
 * Эталоны выписаны числами и посчитаны по документам вручную (режим ядра §17.2 действует и на
 * `test/**`, `Math.*` в эталонах не участвует):
 *
 * - признаки дикого типа `nicheFeatures` (§8.9): `speed` = `(1000 − 600) × 1000 / 1400` = 285 ‰,
 *   составной `hp·size/6` = `1000 × 1000 / 6000` = 166 ‰, остальные пятнадцать — 0 ‰;
 * - порог имени линии 100 ‰ (D115): `resist_kinetic` = 80 единиц хранения даёт ровно
 *   `80 × 1000 / 800` = 100 ‰ и имя, 79 единиц — `trunc(98,75)` = 98 ‰ и `niche:generic`; у `speed`
 *   шаг мельче (1400 единиц на 1000 ‰), и порог прижимается вплотную с обеих сторон: 1138 единиц —
 *   `trunc(538 × 1000 / 1400)` = 384 ‰, то есть ровно 99 ‰ над диким типом, 1140 — 385 ‰, ровно
 *   100 ‰;
 * - доли атрибуции в промилле (D231): `9 × 1000 / 12` = 750 ‰, `5 × 1000 / 10` = 500 ‰,
 *   `6 × 1000 / 8` = 750 ‰, `12 × 1000 / 12` = 1000 ‰, `3 × 1000 / 4` = 750 ‰,
 *   `4 × 1000 / 5` = 800 ‰, `3 × 1000 / 12` = 250 ‰;
 * - доли с остатком (§17.2, деление только усечением): `2 × 1000 / 3` = `trunc(666,6…)` = 666 ‰
 *   (округление дало бы 667), `1 × 1000 / 3` = `trunc(333,3…)` = 333 ‰ (потолок дал бы 334),
 *   `1 × 1000 / 10` = 100 ‰;
 * - геометрия `bloodstream` (§5.4, `biomes.json`): `north_channel` — ряд 2 от x = 1 до x = 22,
 *   `north_bridge` — столбцы 8 и 16 в рядах 4–5, `south_bridge` — те же столбцы в рядах 10–11,
 *   `center_chamber` — ряды 6–9 от x = 1 до x = 19; клетка (8, 3) равноудалена от канала и моста
 *   (`d²` = 1), и тай-брейк D148 отдаёт её первому по списку; у мостов по ДВА прямоугольника, и
 *   клетки (16, 4), (17, 4) и (16, 11) лежат у второго из них;
 * - `routeTag` (§24.3, `routeTagRules`): тег 1 — ряды 1–3, тег 2 — ряды 12–14, тег 3 — ряды 6–9;
 *   четыре башни `protoLayout` стоят в ряду 1, то есть все на теге 1, а входы биома — (0, 2) и
 *   (0, 13), то есть теги входов ровно `{1, 2}` (D233);
 * - признак, чей ген поднят до своего максимума, даёт отклонение не меньше 500 ‰ (`hp`: 4000 ×
 *   1000 / 6000 = 666 ‰ против 166 ‰; `speed`: 1000 ‰ против 285 ‰; остальные пятнадцать — 1000 ‰
 *   против 0 ‰), то есть один поднятый ген всегда и есть argmax вектора признаков.
 */

import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT, routeLandmark } from '../src/content/biome';
import type { DifficultyId, GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { Arsenal } from '../src/explain/attribution';
import { attribute, counterHints, nearestLandmark, nicheName } from '../src/explain/attribution';
import type { Cand } from '../src/explain/templates';
import {
  buildParams,
  CARD_HEADER_PLACEHOLDERS,
  pickTemplate,
  TEMPLATE_IDS,
  TEMPLATE_PLACEHOLDERS,
} from '../src/explain/templates';
import { consolidation, explain } from '../src/explain/explain';
import type { EvalBudget } from '../src/evolve/evaluate';
import { evalBiomass, evalMaxCost, evalSeeds, evaluate } from '../src/evolve/evaluate';
import type { Fitness } from '../src/evolve/fitness';
import { generationLimits } from '../src/evolve/generation';
import type { GenomeLimits } from '../src/genome/normalize';
import { assignNiches } from '../src/evolve/kmeans';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, emptyPopulation, initialPopulation } from '../src/evolve/population';
import { select } from '../src/evolve/select';
import { stream } from '../src/rng/sfc32';
import type { Layout } from '../src/sim/layout';
import type { GeneName, Genome } from '../src/genome/genome';
import { GENE, toStorage, wildTypeGenome } from '../src/genome/genome';
import type { Attribution, MutationCard } from '../src/sim/wave-spec';
import type { GroupTelemetry } from '../src/sim/telemetry';
import { emptyTelemetry } from '../src/sim/telemetry';
import { PROTO_TOWER_IDS } from '../src/sim/proto-layout';

import { buildExplainInput } from './fixtures/explain-input';
import { TEST_BIOME, testBiome, testContent, testLayout } from './fixtures/wave';

/** Контрмеры `resist_oxidative` в порядке колонки C5 (`genes.json`, `requiresAny`). */
const OXIDATIVE_COUNTERS = ['tower:macrophage', 'tower:complement', 'vaccine:memory_serum', 'upgrade:b_cell.a1'];

/**
 * Семнадцать признаков ниши §8.9 своими генами (D229) — список выписан здесь ЗАНОВО, по документу,
 * а не импортирован из `attribution.ts`: таблица там и есть предмет проверки, и общий источник
 * повторил бы её ошибку. Порядок — порядок §8.9, у составного признака «тела» ключ `hp`.
 */
const NICHE_FEATURE_GENE_NAMES: readonly GeneName[] = [
  'speed',
  'hp',
  'resist_kinetic',
  'resist_oxidative',
  'resist_enzymatic',
  'armor_shell',
  'regen',
  'resist_signal',
  'tower_fear',
  'decoy',
  'swarm',
  'burrow',
  'split_on_death',
  'camouflage',
  'spores',
  'toxin',
  'latency',
];

/** Слотов популяции на нишу в двухнишевой оснастке: 64 слота пополам (§8.3). */
const HALF_POPULATION = 32;

/** Популяция из 64 одинаковых геномов в одной нише 0: центроид равен признакам самого генома. */
function uniformPopulation(genome: Genome): Population {
  const pop = emptyPopulation(1);
  for (let slot = 0; slot < pop.size; slot++) pop.genomes.set(genome, slot * GENE_COUNT);
  return pop;
}

/**
 * Сдвинуть геном места-заполнителя на единицу хранения по КАЖДОМУ гену.
 *
 * Заполнитель — линия, которая чуть отошла от дикого типа: карту закрепления из чистого дикого
 * типа D313 собрать запрещает («закрепила скорость» при дикой скорости — ложь D271). Сдвигаются
 * только гены с диапазоном шире тысячи единиц хранения: у них единица в нормировке
 * `|v − d| / range` усекается до нуля, и выбор гена закрепления вырождается в «меньший индекс
 * среди изменившихся» — порядок, на котором стоят ожидания блока. У целочисленных генов с узким
 * диапазоном та же единица дала бы сотни промилле и перетянула бы выбор на себя.
 *
 * @param pop популяция
 * @param slot место-заполнитель
 */
function nudgeFiller(pop: Population, slot: number): void {
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.GENE_RANGE[i] > PERMILLE_UNITS) pop.genomes[slot * GENE_COUNT + i] += 1;
  }
}

/** Промилле в единице: порог «единица хранения усекается до нуля» у `nudgeFiller`. */
const PERMILLE_UNITS = 1000;

/**
 * Популяция из двух ниш: слоты 0–31 — первый геном с `niches = 0`, слоты 32–63 — второй с
 * `niches = 1`. Разметка расставляется руками ровно так, как её оставляет `assignNiches`
 * (стабильные id ниш), потому что проверяется чтение СТРОКИ таблицы центроидов по номеру ниши.
 */
function twoNichePopulation(first: Genome, second: Genome): Population {
  const pop = emptyPopulation(1);
  for (let slot = 0; slot < pop.size; slot++) {
    const inFirst = slot < HALF_POPULATION;
    pop.genomes.set(inFirst ? first : second, slot * GENE_COUNT);
    pop.niches[slot] = inFirst ? 0 : 1;
  }
  return pop;
}

/** Геном дикого типа, у которого один ген поднят до своего максимума из `genes.json` (§7.2). */
function wildAtMax(gene: number): Genome {
  const data = testContent.genes[gene];
  return wildWith(gene, toStorage(data.max, data.scale));
}

/** Дикий тип с одним сдвинутым геном; значение — в единицах хранения (§7.2). */
function wildWith(gene: number, storage: number): Genome {
  const genome = wildTypeGenome(testContent);
  genome[gene] = storage;
  return genome;
}

/** Телеметрия группы на эталонной расстановке: 4 башни, 4 тега маршрутов, 6 ориентиров. */
function telemetryOf(deathsByTower: readonly number[], leakByRoute: readonly number[]) {
  const tel = emptyTelemetry(testLayout(), testBiome);
  tel.deathsByTower.set(deathsByTower);
  tel.leakByRoute.set(leakByRoute);
  return tel;
}

describe('T-0.4.1 · атрибуция, имя линии, ориентир, контрмеры', () => {
  it('Атрибуция и имена: популяция из одного дикого типа даёт niche:generic', () => {
    const pop = uniformPopulation(wildTypeGenome(testContent));

    // Центроид совпал с диким типом: максимальное отклонение — 0 ‰, то есть ниже порога 100 ‰ D115.
    expect(nicheName(pop, testContent, 0)).toBe('niche:generic');
  });

  it('Атрибуция и имена: клетка внутри прямоугольника north_channel даёт этот ориентир', () => {
    expect(nearestLandmark(testBiome, 5, 2)).toBe('north_channel');
    // Границы прямоугольника включающие: x = 1 и x = 22 — его крайние клетки.
    expect(nearestLandmark(testBiome, 1, 2)).toBe('north_channel');
    expect(nearestLandmark(testBiome, 22, 2)).toBe('north_channel');
  });

  it('Атрибуция и имена: counterHints для гена, чьи контрмеры все стоят на поле, недоступны', () => {
    const arsenal: Arsenal = { unlocked: OXIDATIVE_COUNTERS, placed: OXIDATIVE_COUNTERS };
    const hints = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', share: 1000 },
      testLayout(),
      arsenal,
    );

    expect(hints).toHaveLength(2);
    expect(hints[0]).toEqual({ id: 'tower:macrophage', kind: 'tower', available: false, reason: 'placed' });
    // Вторая — следующая по списку, тоже недоступной (D232): проходящей оба условия не осталось.
    expect(hints[1]).toEqual({ id: 'tower:complement', kind: 'tower', available: false, reason: 'placed' });
  });

  it('Атрибуция и имена: башня и маршрут берутся argmax с тай-брейком по меньшему индексу', () => {
    // Порядок башен телеметрии — позиция в `Layout.towers` (C6): макрофаг, нейтрофил, комплемент,
    // тучная клетка.
    expect(attribute(telemetryOf([3, 9, 0, 0], [0, 0, 0, 0]), testLayout(), testBiome)).toEqual({
      tower: 'tower:neutrophil',
      share: 750,
    });
    // Ничья — меньший индекс.
    expect(attribute(telemetryOf([5, 5, 0, 0], [0, 0, 0, 0]), testLayout(), testBiome)).toEqual({
      tower: 'tower:macrophage',
      share: 500,
    });
    // Маршрут — тот же argmax по `leakByRoute`, индекс равен `routeTag`.
    expect(attribute(telemetryOf([0, 0, 0, 0], [0, 6, 2, 0]), testLayout(), testBiome)).toEqual({
      route: 1,
      share: 750,
    });
    // Ничья маршрутов — меньший тег: 4 × 1000 / 8 = 500 ‰ у обоих.
    expect(attribute(telemetryOf([0, 0, 0, 0], [0, 4, 4, 0]), testLayout(), testBiome)).toEqual({
      route: 1,
      share: 500,
    });
  });

  it('Атрибуция и имена: доля считается от суммы того же массива (D231)', () => {
    // D231 задаёт ЗНАМЕНАТЕЛЬ, и проверяется он там, где определён без оговорок: массив один.
    // Смерти есть, утечек нет — 12 из 12, то есть 1000 ‰. Знаменателем «сумма обоих массивов»
    // вышло бы 600 ‰, знаменателем «размер группы» — что угодно, но не 1000.
    const deathsOnly = attribute(telemetryOf([12, 0, 0, 0], [0, 0, 0, 0]), testLayout(), testBiome);
    expect(deathsOnly.share).toBe(1000);

    // Утечки есть, смертей нет — 6 из 8, то есть 750 ‰: знаменатель считается по СВОЕМУ массиву.
    const leaksOnly = attribute(telemetryOf([0, 0, 0, 0], [0, 6, 2, 0]), testLayout(), testBiome);
    expect(leaksOnly.share).toBe(750);

    // Оба массива положительны — 12 убито и 8 утекло. Поля стоят оба (D234), а единственный `share`
    // берёт знаменатель ПЕРВИЧНОГО поля (D241): 12 из 12, то есть 1000 ‰, а не 6 из 8. Правило
    // первичности проверяется следующим тестом, здесь важно лишь, что знаменатели не смешиваются:
    // сумма обоих массивов дала бы 600 ‰.
    const both: Attribution = attribute(telemetryOf([12, 0, 0, 0], [0, 6, 2, 0]), testLayout(), testBiome);
    expect(both.tower).toBe('tower:macrophage');
    expect(both.route).toBe(1);
    expect(both.share).toBe(1000);
  });

  it('Атрибуция и имена: доля — доля первичного поля, и первична башня (D241)', () => {
    // Положительны ОБА массива — случай штатный, а не вырожденный: замер D231 («12 убито, 12
    // утекло») ровно таков, и по D234 стоят оба поля. Смерти: 3 из 4 = 750 ‰. Утечки: 4 из 5 =
    // 800 ‰. `share` — доля первичного поля, первично `tower`, значит 750; 800 в `Attribution` не
    // попадает вовсе, и это не потеря: `{leak_share}` при определённой башне `buildParams`
    // (T-0.4.3) считает сам из `leakByRoute[route]`, а `attribution.share` для него не читает.
    const both = attribute(telemetryOf([3, 1, 0, 0], [0, 1, 4, 0]), testLayout(), testBiome);
    expect(both).toEqual({ tower: 'tower:macrophage', route: 2, share: 750 });

    // Башни нет — первичен маршрут, и та же доля утечек становится `share`: 4 из 5 = 800 ‰.
    // Первичность, взятая наоборот («маршрут, когда он есть»), дала бы 800 и в первом случае.
    const routeOnly = attribute(telemetryOf([0, 0, 0, 0], [0, 1, 4, 0]), testLayout(), testBiome);
    expect(routeOnly).toEqual({ route: 2, share: 800 });
  });

  it('Атрибуция и имена: утечка на невходном теге маршрута не даёт, но остаётся в знаменателе', () => {
    // Теги входов `bloodstream` — 1 и 2 (D233), тег 3 — ряды 6–9, вход туда не выходит. Максимум
    // берётся СРЕДИ ТЕГОВ ВХОДОВ: отбор максимума по всему массиву с последующей отбраковкой
    // победителя оставил бы карту без маршрута вовсе — тег 3 несёт 9 против 3 у тега 1.
    //
    // Знаменатель при этом — сумма ВСЕГО массива (D231), включая невходные теги: 3 из 12 = 250 ‰.
    // Суммой одних маршрутных утечек вышло бы 3 из 3, то есть «там утекало 100 %».
    expect(attribute(telemetryOf([0, 0, 0, 0], [0, 3, 0, 9]), testLayout(), testBiome)).toEqual({
      route: 1,
      share: 250,
    });
    // Обратный порядок величин: входной тег крупнее невходного — 9 из 12 = 750 ‰.
    expect(attribute(telemetryOf([0, 0, 0, 0], [0, 9, 0, 3]), testLayout(), testBiome)).toEqual({
      route: 1,
      share: 750,
    });
  });

  it('Атрибуция и имена: доля с остатком усекается, а не округляется (§17.2, D231)', () => {
    // 2 смерти из 3 — 666,6…‰: округление дало бы 667, потолок тоже 667.
    expect(attribute(telemetryOf([1, 2, 0, 0], [0, 0, 0, 0]), testLayout(), testBiome).share).toBe(666);
    // Ничья трёх башен уходит к меньшему индексу, доля — 333,3…‰: потолок дал бы 334.
    expect(attribute(telemetryOf([1, 1, 1, 0], [0, 0, 0, 0]), testLayout(), testBiome).share).toBe(333);
    // Тот же счёт на утечках: тег 2 несёт 2 из 3 (теги входов — 1 и 2, D233).
    expect(attribute(telemetryOf([0, 0, 0, 0], [0, 1, 2, 0]), testLayout(), testBiome).share).toBe(666);
  });

  it('Атрибуция и имена: победитель вне длины расстановки не даёт башни из воздуха', () => {
    // Телеметрия размерена четырёхбашенной расстановкой, а пришла двухбашенная: `Fitness` считался
    // другим вызовом, и максимум в индексе 3 указывает в пустоту.
    const short = testLayout();
    short.towers = short.towers.slice(0, 2);

    // 1 из 10 смертей — 100 ‰: знаменатель остаётся суммой всего массива (D231).
    expect(attribute(telemetryOf([1, 0, 0, 9], [0, 0, 0, 0]), short, testBiome)).toEqual({
      tower: 'tower:macrophage',
      share: 100,
    });
  });

  it('Атрибуция и имена: нулевая телеметрия не изображает объяснения (D234)', () => {
    const empty = attribute(telemetryOf([0, 0, 0, 0], [0, 0, 0, 0]), testLayout(), testBiome);

    expect(empty.tower).toBeUndefined();
    expect(empty.route).toBeUndefined();
    expect(empty.share).toBe(0);

    // Поля независимы: смерти есть, утечек нет — башня названа, маршрута нет.
    const deathsOnly = attribute(telemetryOf([0, 0, 4, 0], [0, 0, 0, 0]), testLayout(), testBiome);
    expect(deathsOnly.tower).toBe('tower:complement');
    expect(deathsOnly.route).toBeUndefined();
    expect(deathsOnly.share).toBe(1000);

    // Тег 3 не тег входа `bloodstream` (D233), и маршрутом он не станет: карта была бы непечатаема.
    const offRoute = attribute(telemetryOf([0, 0, 0, 0], [0, 0, 0, 5]), testLayout(), testBiome);
    expect(offRoute.route).toBeUndefined();
    expect(offRoute.share).toBe(0);
  });

  it('Атрибуция и имена: имя линии даёт признак, ушедший вверх от дикого типа (D235)', () => {
    // Стойкость к огню на потолке: признак 3 равен 1000 ‰ против 0 ‰ у дикого типа.
    const fireproof = uniformPopulation(wildWith(GENE.resist_oxidative, 800));
    expect(nicheName(fireproof, testContent, 0)).toBe('niche:resist_oxidative');

    // Признак «тела» — составной `hp·size/6`, и ключ у него `hp` (D229): 4000 × 1000 / 6000 = 666 ‰
    // против 166 ‰ у дикого типа.
    const tough = uniformPopulation(wildWith(GENE.hp, 4000));
    expect(nicheName(tough, testContent, 0)).toBe('niche:hp');

    // Скорость ниже дикого типа: отклонение −285 ‰, максимум по вектору — 0 ‰, имени нет. С модулем
    // вместо разности линия называлась бы «Бегунами».
    const slow = uniformPopulation(wildWith(GENE.speed, 600));
    expect(nicheName(slow, testContent, 0)).toBe('niche:generic');
  });

  it('Атрибуция и имена: порог имени линии — 100 ‰ (D115)', () => {
    expect(nicheName(uniformPopulation(wildWith(GENE.resist_kinetic, 80)), testContent, 0)).toBe(
      'niche:resist_kinetic',
    );
    expect(nicheName(uniformPopulation(wildWith(GENE.resist_kinetic, 79)), testContent, 0)).toBe('niche:generic');

    // У `resist_kinetic` шаг квантования крупнее промилле (диапазон 800 единиц на 1000 ‰, то есть
    // 1,25 ‰ на единицу), и отклонение 99 ‰ им недостижимо: пара выше прижимает порог только
    // сверху — интервалом (98, 100], а не числом 100. Пороги 99 и 100 на ней неразличимы.
    //
    // `speed` мельче: диапазон 1400 единиц на 1000 ‰, 0,714 ‰ на единицу, и обе стороны порога
    // достижимы точно. Дикий тип — 1000 единиц, признак `trunc(400 × 1000 / 1400)` = 285 ‰.
    // 1138 единиц: `trunc(538 × 1000 / 1400)` = `trunc(384,28)` = 384 ‰, отклонение ровно 99 ‰ —
    // ниже порога, имени нет.
    expect(nicheName(uniformPopulation(wildWith(GENE.speed, 1138)), testContent, 0)).toBe('niche:generic');
    // 1140 единиц: `trunc(540 × 1000 / 1400)` = `trunc(385,71)` = 385 ‰, отклонение ровно 100 ‰ —
    // порог включающий (D115: имени нет при отклонении МЕНЬШЕ порога), имя есть.
    expect(nicheName(uniformPopulation(wildWith(GENE.speed, 1140)), testContent, 0)).toBe('niche:speed');

    // Равные отклонения — меньший индекс признака: обе стойкости на потолке дают по 1000 ‰, и имя
    // берёт кинетическая (признак 2 против 3, §8.9).
    const twoResists = wildWith(GENE.resist_kinetic, 800);
    twoResists[GENE.resist_oxidative] = 800;
    expect(nicheName(uniformPopulation(twoResists), testContent, 0)).toBe('niche:resist_kinetic');
  });

  it('Атрибуция и имена: каждый из семнадцати признаков даёт имя своего гена (§8.9, D229)', () => {
    // Семнадцать признаков §8.9 — и ни одним меньше: последний ловит верхнюю границу цикла.
    expect(NICHE_FEATURE_GENE_NAMES).toHaveLength(17);

    for (let f = 0; f < NICHE_FEATURE_GENE_NAMES.length; f++) {
      const name = NICHE_FEATURE_GENE_NAMES[f];
      const line = uniformPopulation(wildAtMax(GENE[name]));

      expect(nicheName(line, testContent, 0)).toBe(`niche:${name}`);
    }
  });

  it('Атрибуция и имена: номер ниши читает свою строку таблицы центроидов', () => {
    // Две линии в одной популяции: ниша 0 — кинетическая стойкость на потолке, ниша 1 —
    // ферментная. Строка ниши 1 начинается со смещения 17, и сдвиг на один признак дал бы ей имя
    // соседнего признака вместо своего.
    const pop = twoNichePopulation(wildWith(GENE.resist_kinetic, 800), wildWith(GENE.resist_enzymatic, 800));

    expect(nicheName(pop, testContent, 0)).toBe('niche:resist_kinetic');
    expect(nicheName(pop, testContent, 1)).toBe('niche:resist_enzymatic');
  });

  it('Атрибуция и имена: ниши вне разметки нет — nicheName бросает RangeError', () => {
    // Разметка популяции — одна ниша 0, и номер 1 в таблицу центроидов не попадает: без ВЕРХНЕЙ
    // границы чтение ушло бы за её конец, разность стала бы NaN, сравнение с порогом — ложью, и
    // карта напечатала бы имя первого признака §8.9 у линии, которой нет (столп P-B).
    const single = uniformPopulation(wildTypeGenome(testContent));
    expect(() => nicheName(single, testContent, 1)).toThrow(RangeError);
    expect(() => nicheName(single, testContent, -1)).toThrow(RangeError);

    // Граница считается по РАЗМЕТКЕ, а не по размеру популяции: слотов 64, а ниш две, и номер 2
    // уже за концом таблицы. Границей `population.size` ниша 2 прошла бы молча.
    const two = twoNichePopulation(wildWith(GENE.resist_kinetic, 800), wildWith(GENE.resist_enzymatic, 800));
    expect(() => nicheName(two, testContent, 2)).toThrow(RangeError);
  });

  it('Атрибуция и имена: ближайший ориентир — по квадрату расстояния до прямоугольника (D148)', () => {
    // Клетка (8, 3) стоит в одной клетке от ряда 2 (`north_channel`) и в одной от ряда 4
    // (`north_bridge`): равенство разрешается в пользу идущего раньше в `landmarks`.
    expect(nearestLandmark(testBiome, 8, 3)).toBe('north_channel');
    // Клетка (8, 4) — внутри `north_bridge`, `d²` = 0 против 4 у `north_channel`.
    expect(nearestLandmark(testBiome, 8, 4)).toBe('north_bridge');
    // Южный край поля: до `south_channel` (ряд 13) — 1, до `center_chamber` (ряды 6–9) — 25.
    expect(nearestLandmark(testBiome, 3, 14)).toBe('south_channel');

    // Ориентир из НЕСКОЛЬКИХ прямоугольников: у обоих мостов их два — столбец 8 и столбец 16 (§24.3),
    // — и расстояние до ориентира есть минимум по ним, а не расстояние до первого.
    //
    // (16, 4) лежит ВНУТРИ второго прямоугольника `north_bridge`: `d²` = 0 против 4 у `north_channel`
    // и 4 у `center_chamber`. Счёт по одному первому прямоугольнику дал бы мосту 64 и назвал бы
    // игроку `north_channel`.
    expect(nearestLandmark(testBiome, 16, 4)).toBe('north_bridge');
    // (17, 4) — в клетке от второго прямоугольника: `d²` = 1 против 4 у `north_channel` и 4 у
    // `center_chamber`; по первому прямоугольнику мост получил бы 81.
    expect(nearestLandmark(testBiome, 17, 4)).toBe('north_bridge');
    // То же у южного моста: (16, 11) — внутри его второго прямоугольника, `d²` = 0 против 4 у
    // `south_channel`.
    expect(nearestLandmark(testBiome, 16, 11)).toBe('south_bridge');

    // Кламп нулём стоит на ОБЕИХ осях, а не на одной. У клетки, чей `y` лежит внутри диапазона
    // прямоугольника, обе разности `y0 − y` и `y − y1` отрицательны, и без нуля в `max` вклад оси
    // получился бы отрицательным, а его квадрат — положительным: «внутри» перестало бы означать
    // ноль. Все клетки выше смещены только по y, поэтому потерю клампа по этой оси они не видят.
    //
    // `core_gate` — столбец 20 в рядах 2–13, и клетка (20, 5) лежит В НЁМ: `d²` = 0 против 2 у
    // `center_chamber` (ряды 6–9 до столбца 19: `dx` = 1, `dy` = 1). Без нижнего клампа по y у
    // ворот `dy` = `max(2 − 5, 5 − 13)` = −3, то есть `d²` = 9, и ближайшей стала бы центральная
    // камера — карта назвала бы игроку чужое место.
    expect(nearestLandmark(testBiome, 20, 5)).toBe('core_gate');
    // Зеркальное положение: `x` ВНЕ прямоугольника, `y` внутри его диапазона. У клетки (19, 4) до
    // `core_gate` `dx` = 1 и `dy` = 0, то есть `d²` = 1 против 4 у `north_channel` (ряд 2) и 4 у
    // `center_chamber` (ряд 6). Потерянный кламп по y даёт воротам 1 + 4 = 5, и ближайшим
    // становится `north_channel` — первый по списку из двух равных четвёрок.
    expect(nearestLandmark(testBiome, 19, 4)).toBe('core_gate');
  });

  it('Атрибуция и имена: контрмера вне арсенала недоступна по причине locked (D232)', () => {
    const hints = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', share: 1000 },
      testLayout(),
      { unlocked: [], placed: [] },
    );

    expect(hints).toEqual([
      { id: 'tower:macrophage', kind: 'tower', available: false, reason: 'locked' },
      { id: 'tower:complement', kind: 'tower', available: false, reason: 'locked' },
    ]);
  });

  it('Атрибуция и имена: контрмера, провалившая оба условия, недоступна как locked (D232)', () => {
    // Обе причины сразу: макрофаг и не открыт, и стоит на поле. D232 разводит их по природе —
    // `locked` «откроется в исследованиях», `placed` «уже стоит: поставьте ещё или перенесите», — и
    // закрытой контрмере второе не говорят: советовать перенести то, чего у игрока нет, нельзя.
    const closed = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', share: 1000 },
      testLayout(),
      { unlocked: [], placed: OXIDATIVE_COUNTERS },
    );

    expect(closed[0]).toEqual({ id: 'tower:macrophage', kind: 'tower', available: false, reason: 'locked' });

    // То же у карты с маршрутом, где условие (б) считается геометрией и `unlocked` не спрашивает
    // вовсе: четыре башни `protoLayout` стоят на теге 1, значит макрофаг и «стоит на этом
    // маршруте», и не открыт. Причина всё равно `locked`.
    const onRoute = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', route: 1, share: 1000 },
      testLayout(),
      { unlocked: [], placed: [] },
    );

    expect(onRoute[0]).toEqual({ id: 'tower:macrophage', kind: 'tower', available: false, reason: 'locked' });
  });

  it('Атрибуция и имена: первая контрмера — первая по списку, прошедшая оба условия', () => {
    const hints = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', share: 1000 },
      testLayout(),
      { unlocked: OXIDATIVE_COUNTERS, placed: ['tower:macrophage'] },
    );

    // Макрофаг куплен, поэтому первая — комплемент; вторая — следующая ПОСЛЕ неё, тоже прошедшая
    // оба условия, и вид берётся из префикса id (D37).
    expect(hints).toEqual([
      { id: 'tower:complement', kind: 'tower', available: true },
      { id: 'vaccine:memory_serum', kind: 'vaccine', available: true },
    ]);
  });

  it('Атрибуция и имена: вторая контрмера проходит те же два условия, что и первая (D232)', () => {
    const hints = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', share: 1000 },
      testLayout(),
      { unlocked: OXIDATIVE_COUNTERS, placed: ['tower:complement'] },
    );

    // Первая — макрофаг: открыт и не куплен. Вторая обязана ПРОПУСТИТЬ купленный комплемент и взять
    // следующую годную; проверяй второй цикл только условие (а), подсказкой стал бы комплемент.
    expect(hints).toEqual([
      { id: 'tower:macrophage', kind: 'tower', available: true },
      { id: 'vaccine:memory_serum', kind: 'vaccine', available: true },
    ]);
  });

  it('Атрибуция и имена: вид контрмеры — её пространство id, а «biopsy» — действие (D37)', () => {
    const attribution: Attribution = { tower: 'tower:macrophage', share: 1000 };
    const layout = testLayout();

    // `speed`: колонка C5 — `tower:mast_cell`, `tower:fibroblast`, `zone:edema`; открыта зона.
    const speed = counterHints(testContent, GENE.speed, attribution, layout, { unlocked: ['zone:edema'], placed: [] });
    expect(speed[0]).toEqual({ id: 'zone:edema', kind: 'zone', available: true });

    // `path_preference`: первая же контрмера колонки — действие.
    const route = counterHints(testContent, GENE.path_preference, attribution, layout, {
      unlocked: ['action:relocate'],
      placed: [],
    });
    expect(route[0]).toEqual({ id: 'action:relocate', kind: 'action', available: true });

    // `mutability`: `biopsy` идёт без префикса и попадает в тот же вид, что `action:*` (C5, §7.3).
    const mutability = counterHints(testContent, GENE.mutability, attribution, layout, {
      unlocked: ['biopsy'],
      placed: [],
    });
    expect(mutability).toEqual([
      { id: 'biopsy', kind: 'action', available: true },
      { id: 'tower:dendritic', kind: 'tower', available: false, reason: 'locked' },
    ]);
  });

  it('Атрибуция и имена: список контрмер кончился — карта несёт одну подсказку (D232)', () => {
    // `speed`: колонка C5 — `tower:mast_cell`, `tower:fibroblast`, `zone:edema`, и открыта только
    // ПОСЛЕДНЯЯ. Первая подсказка — она, а следующей в списке уже нет: карта несёт одну, и вторым
    // элементом не становится ни дубль первой, ни запись за концом колонки.
    const hints = counterHints(testContent, GENE.speed, { tower: 'tower:macrophage', share: 1000 }, testLayout(), {
      unlocked: ['zone:edema'],
      placed: [],
    });

    expect(hints).toEqual([{ id: 'zone:edema', kind: 'zone', available: true }]);
  });

  it('Атрибуция и имена: у карты с маршрутом условие — «не стоит на этом маршруте»', () => {
    const layout = testLayout();
    // Четыре башни `protoLayout` стоят в ряду 1, то есть на теге 1.
    const onRoute = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', route: 1, share: 1000 },
      layout,
      { unlocked: OXIDATIVE_COUNTERS, placed: [] },
    );

    expect(onRoute[0]).toEqual({ id: 'vaccine:memory_serum', kind: 'vaccine', available: true });
    expect(onRoute[1]).toEqual({ id: 'upgrade:b_cell.a1', kind: 'upgrade', available: true });

    // На теге 2 (ряды 12–14) не стоит ни одна башня, поэтому макрофаг годится, хотя он куплен:
    // условие «ещё не куплена» у карты с маршрутом заменяется, а не добавляется.
    const otherRoute = counterHints(
      testContent,
      GENE.resist_oxidative,
      { tower: 'tower:macrophage', route: 2, share: 1000 },
      layout,
      { unlocked: OXIDATIVE_COUNTERS, placed: OXIDATIVE_COUNTERS },
    );

    expect(otherRoute[0]).toEqual({ id: 'tower:macrophage', kind: 'tower', available: true });
  });
});

/**
 * Стартовый арсенал §6.2 плюс то, что канон C5 объявляет открытым всегда, — список выписан ЗАНОВО
 * по документам, а не импортирован из фикстуры: она и есть предмет проверки, и общий источник
 * повторил бы её ошибку молча.
 *
 * Состав: шесть башен «стартового арсенала без меты» §6.2 (`macrophage`, `neutrophil`,
 * `complement`, `mast_cell`, `dendritic`, `fibroblast`), биопсия оттуда же и четыре действия C5
 * («`biopsy` и `action.*` — всегда»: `relocate`, `priority_marked_first`, `spacing`, `any_damage`).
 * Форма id — с префиксом пространства через двоеточие (D37), как в `requiresAny` `genes.json`;
 * `biopsy` префикса не несёт.
 */
const STARTING_ARSENAL: readonly string[] = [
  'tower:macrophage',
  'tower:neutrophil',
  'tower:complement',
  'tower:mast_cell',
  'tower:dendritic',
  'tower:fibroblast',
  'biopsy',
  'action:relocate',
  'action:priority_marked_first',
  'action:spacing',
  'action:any_damage',
];

/** Сид фикстуры, на котором проверяется повторяемость; любое целое, лишь бы записанное. */
const FIXTURE_SEED = 20260918;

/** Второй сид: на нём проверяется, что вход ВООБЩЕ зависит от сида, а не постоянен. */
const OTHER_FIXTURE_SEED = 20260919;

/** Слотов популяции — 64, элиты — 16 (§8.3, §8.7). */
const POPULATION_SIZE = 64,
  ELITE_COUNT = 16;

/** Ниш отбора на «Вспышке» — 4 (§8.8, `tuning.difficulty.outbreak.niches`). */
const OUTBREAK_NICHES = 4;

/** Целевая волна входа: поколение 1 идёт после завершённой волны 1 и объясняет волну 2 (D202). */
const TARGET_WAVE = 2;

/**
 * Завершённая волна перед поколением входа (D202): от НЕЁ считается потолок адаптации, а предел
 * стоимости — от бюджета оценки целевой `TARGET_WAVE`. Волны две, и путать их нельзя.
 */
const COMPLETED_WAVE = 1;

/** Сложность фазы 0 (D213); её профиль `tuning.difficulty.outbreak` и есть бюджет мутаций (D201). */
const DIFFICULTY: DifficultyId = 'outbreak';

/**
 * Имя потока эволюции по таблице §17.3 — строка выписана ЗАНОВО, а не импортирована из фикстуры:
 * фикстура и есть предмет проверки, и общий источник повторил бы её ошибку молча.
 */
const EVO_STREAM = 'evo';

/**
 * Индекс потока стартовой популяции — «поколение 0» (D218): правило забега, а не выбор оснастки.
 *
 * `hash(masterSeed, "evo", 0)` закреплён D218 и строкой `rng.evo` таблицы §17.3; тот же поток
 * возьмёт автомат забега дня 6. Ноль — номер шага поколения, ПОРОДИВШЕГО популяцию, и с полем
 * `generation` самой популяции (единица, §8.4) он не совпадает; причина — корреляция потоков:
 * поколение 1 на том же потоке переиграло бы свою последовательность там, где D79 обещает
 * независимость.
 */
const SEED_POPULATION_STREAM = 0;

/** Номер поколения конвейера — первое (§8.4); он же индекс `rng.evo` и третий аргумент `evalSeeds`. */
const PIPELINE_GENERATION = 1;

/** Мест под индексы мутировавших генов в слоте — три (§8.3: `64 × 3`), пустое место равно `−1`. */
const MUTATED_STRIDE = 3;

/**
 * Восемь генов прототипа — фаза контента 0 (§7.7, `genes.json`); остальные четырнадцать заморожены.
 * Список выписан по документу, а не выведен из `phase`: граница фазы и есть предмет проверки.
 */
const PROTO_GENE_NAMES: readonly GeneName[] = [
  'speed',
  'hp',
  'resist_kinetic',
  'resist_oxidative',
  'resist_enzymatic',
  'group_size',
  'path_preference',
  'choke_pause',
];

/**
 * Эталонный конвейер §8.2, собранный ЗДЕСЬ по документам, — второй экземпляр первых трёх шагов, и
 * это намеренно.
 *
 * Фикстура возвращает только результат, поэтому её внутренние решения (номер потока, имя потока,
 * сложность, номер волны у сидов, порядок шагов) не видны ни одному полю `ExplainInput`. Проверять
 * их можно единственным способом: собрать те же три шага заново, из документов, и сверить выход.
 * Импортировать константы из фикстуры при этом нельзя — общий источник повторил бы её ошибку.
 *
 * Две волны D202 эталон различает так же, как обязана фикстура: потолок адаптации считается от
 * `COMPLETED_WAVE`, сиды оценки и бюджет — от `TARGET_WAVE`.
 */
function referenceLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций «Вспышки» (D201, D213): 2 гена, 250 ‰, 4 ниши — числа берёт `tuning.json`. */
function referenceBudget(): MutationBudget {
  return budgetFromTuning(testContent.tuning, DIFFICULTY, referenceLockedGenes());
}

/**
 * Ограничения нормализации поколения (D202): потолок — от ЗАВЕРШЁННОЙ волны, предел стоимости — от
 * бюджета оценки ЦЕЛЕВОЙ. Вынесены в имя, потому что номер волны здесь — предмет отдельной проверки
 * («две волны D202 различимы»), а не деталь сборки популяции.
 */
function referenceLimits(budget: MutationBudget): GenomeLimits {
  return generationLimits(testContent.tuning, COMPLETED_WAVE, budget);
}

/** Стартовая популяция §8.4 на потоке `rng.evo` поколения 0 и пределах ЗАВЕРШЁННОЙ волны (D202). */
function referencePopulation(seed: number, budget: MutationBudget): Population {
  return initialPopulation(
    testContent,
    budget,
    referenceLimits(budget),
    stream(seed, EVO_STREAM, SEED_POPULATION_STREAM),
  );
}

/** Бюджет оценки §8.6: сиды ЦЕЛЕВОЙ волны и этого поколения, инвариант `runs` — D208. */
function referenceEvalBudget(seed: number, size: number): EvalBudget {
  const seeds = evalSeeds(seed, TARGET_WAVE, PIPELINE_GENERATION, testContent.tuning.evolution.seedsPerGenome);
  return { runs: size * seeds.length, seeds, only: 'all' };
}

/** Сколько генов сдвинуто у слота: непустые места строки `mutatedGenes` (§8.3). */
function mutatedCount(population: Population, slot: number): number {
  let count = 0;
  for (let place = 0; place < MUTATED_STRIDE; place++) {
    if (population.mutatedGenes[slot * MUTATED_STRIDE + place] >= 0) count++;
  }
  return count;
}

/**
 * Номера ниш, встретившиеся среди перечисленных слотов, по возрастанию.
 *
 * Флаговый массив, а не `Set`: обход множества в ядре запрещён (§17.2), а порядок ответа обязан
 * быть определён — иначе сравнение «покрыт ряд 0 … k−1» зависело бы от порядка вставки.
 */
function distinctNiches(niches: Uint8Array, slots: readonly number[]): number[] {
  const seen = new Uint8Array(POPULATION_SIZE);
  for (let i = 0; i < slots.length; i++) seen[niches[slots[i]]] = 1;
  const ids: number[] = [];
  for (let id = 0; id < seen.length; id++) if (seen[id] === 1) ids.push(id);
  return ids;
}

/**
 * Сумма счётчика телеметрии — всё, что нужно проверке «телеметрия непустая».
 *
 * Индексный цикл, а не обход итератором: порядок обхода в ядре обязан быть определён (§17.2), а
 * сложение целых по возрастанию индекса — ровно он.
 */
function sumOf(counter: Int32Array): number {
  let total = 0;
  for (let i = 0; i < counter.length; i++) total += counter[i];
  return total;
}

/** Все слоты популяции по возрастанию — аргумент `distinctNiches` для популяции целиком. */
function allSlots(size: number): number[] {
  const slots: number[] = [];
  for (let slot = 0; slot < size; slot++) slots.push(slot);
  return slots;
}

describe('T-0.4.2 · оснастка: фикстура входа карт', () => {
  it('Вход карт воспроизводим: два вызова с одним сидом дают побайтово равный вход', () => {
    const first = buildExplainInput(FIXTURE_SEED);
    const second = buildExplainInput(FIXTURE_SEED);

    expect(second.population.genomes).toEqual(first.population.genomes);
    expect(second.population.niches).toEqual(first.population.niches);
    expect(second.population.parentIndex).toEqual(first.population.parentIndex);
    expect(second.population.mutatedGenes).toEqual(first.population.mutatedGenes);
    expect(second.elite).toEqual(first.elite);

    // Критерий карточки называет `fitness[i].value` — именно оно решает и отбор, и взвешенную
    // выборку состава волны (§8.11). Но вход карт — это `Fitness` целиком, поэтому рядом со
    // значением сверяется ТЕЛЕМЕТРИЯ записью целиком: `attribute` читает `deathsByTower` и
    // `leakByRoute` (башня, маршрут, доля D231), `{sec}` — `chokeWaitTicksByLandmark` (D236),
    // `{survive_share}` — `hitByTowerSurvived`. На одном `value` не видны ни подмена одного
    // счётчика другим, ни потерянное поле, ни недетерминизм внутри `evaluate` — а формулировки
    // карт они меняют, и снапшоты T-0.4.4 закрепили бы любую телеметрию, какую отдаст фикстура.
    expect(second.fitness).toHaveLength(first.fitness.length);
    for (let slot = 0; slot < first.fitness.length; slot++) {
      expect(second.fitness[slot].value).toBe(first.fitness[slot].value);
      expect(second.fitness[slot].telemetry).toEqual(first.fitness[slot].telemetry);
    }

    // «Равно» удержалось бы и на двух пустых записях, поэтому счётчики, которые читает атрибуция,
    // проверяются на ненулевые: без смертей и утечек объяснять картам нечего.
    let deaths = 0;
    let leaks = 0;
    for (let slot = 0; slot < first.fitness.length; slot++) {
      deaths += sumOf(first.fitness[slot].telemetry.deathsByTower);
      leaks += sumOf(first.fitness[slot].telemetry.leakByRoute);
      // Знаменатель долей C13 и D173 — размер группы: на нуле доли атрибуции не считаются вовсе.
      expect(first.fitness[slot].telemetry.count).toBeGreaterThan(0);
    }
    expect(deaths).toBeGreaterThan(0);
    expect(leaks).toBeGreaterThan(0);
  });

  it('Вход карт воспроизводим: разные сиды дают разный вход', () => {
    const first = buildExplainInput(FIXTURE_SEED);
    const other = buildExplainInput(OTHER_FIXTURE_SEED);

    // Без этой проверки «воспроизводим» держалось бы и на фикстуре, которая сид игнорирует вовсе:
    // константа побайтово равна сама себе.
    expect(other.population.genomes).not.toEqual(first.population.genomes);

    // Сид входит в ДВА потока сразу (§17.3): мутационный `rng.evo` даёт геномы, оценочный `rng.sim`
    // через `evalSeeds` — приспособленность. Геномов мало и здесь: они расходятся и у фикстуры,
    // которая сиды оценки прибила к константе, — поэтому расхождение требуется и от оценки, и от
    // собранной по ней элиты.
    let differs = false;
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      if (other.fitness[slot].value !== first.fitness[slot].value) differs = true;
    }
    expect(differs).toBe(true);
    expect(other.elite).not.toEqual(first.elite);

    // А прибитый сид оценки ловится только сверкой с эталоном НА ВТОРОМ сиде: на первом такая
    // фикстура сходится с конвейером §8.2 полем в поле. Эталон здесь тот же, что в тесте «вход
    // совпадает с конвейером», только корень у него — `OTHER_FIXTURE_SEED`.
    const budget = referenceBudget();
    const population = referencePopulation(OTHER_FIXTURE_SEED, budget);
    const fitness = evaluate(
      testContent,
      population,
      testLayout(),
      TARGET_WAVE,
      referenceEvalBudget(OTHER_FIXTURE_SEED, population.size),
    );
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      expect(other.fitness[slot].value).toBe(fitness[slot].value);
      expect(other.fitness[slot].telemetry).toEqual(fitness[slot].telemetry);
    }
  });

  it('Вход карт воспроизводим: вызовы не делят изменяемого состояния', () => {
    const first = buildExplainInput(FIXTURE_SEED);
    const second = buildExplainInput(FIXTURE_SEED);

    // Общий закэшированный объект сделал бы равенство двух вызовов тождеством, а не свойством
    // фикстуры: `Layout` изменяем (`applyBuildAction`, D119), `Population` переписывает
    // `assignNiches` (§8.9), и один экземпляр на всех связал бы тесты друг с другом.
    expect(second.population).not.toBe(first.population);
    expect(second.layout).not.toBe(first.layout);
    expect(second.fitness).not.toBe(first.fitness);
    expect(second.elite).not.toBe(first.elite);
    // Индекс контента — наоборот, ОДИН: второй разбор тех же четырёх файлов дал бы второй
    // экземпляр тех же чисел и лишние секунды на каждый вызов.
    expect(second.content).toBe(testContent);
  });

  it('Вход карт воспроизводим: вход готов для explain — расстановка, арсенал, элита, волна', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Расстановка — эталонная `protoLayout` (T-0.2.6), а не своя копия четырёх башен.
    expect(input.layout).toEqual(testLayout());
    expect(input.layout.towers.map((tower) => tower.type)).toEqual(PROTO_TOWER_IDS);

    expect(input.arsenal.unlocked).toEqual(STARTING_ARSENAL);
    // Поставлено то, что стоит в этой же расстановке (карточка: «id поставленных башен из того же
    // `Layout`»), а не весь арсенал.
    expect(input.arsenal.placed).toEqual(PROTO_TOWER_IDS);

    expect(input.wave).toBe(TARGET_WAVE);
    expect(input.population.generation).toBe(TARGET_WAVE - 1);
    expect(input.fitness).toHaveLength(POPULATION_SIZE);
    expect(input.elite).toHaveLength(ELITE_COUNT);

    // Ниши размечены `assignNiches`: все слоты в ряду `0 … k−1` (D209), иначе `select` уже упал бы.
    // Граница односторонняя и сама по себе слаба (три ниши «Носителя» тоже меньше четырёх) —
    // точное число различных ниш проверяет тест «бюджет мутаций — профиль «Вспышки»».
    for (let slot = 0; slot < input.population.size; slot++) {
      expect(input.population.niches[slot]).toBeLessThan(OUTBREAK_NICHES);
    }
    // Элита указывает на слоты ПРОШЛОЙ популяции (D31) — той самой, что лежит во входе.
    for (let rank = 0; rank < input.elite.length; rank++) {
      expect(input.elite[rank]).toBeGreaterThanOrEqual(0);
      expect(input.elite[rank]).toBeLessThan(POPULATION_SIZE);
    }
    // Кандидаты карт — слоты с `parentIndex ≥ 0` (§8.17): без них explain нечего объяснять.
    let candidates = 0;
    for (let slot = 0; slot < input.population.size; slot++) {
      if (input.population.parentIndex[slot] >= 0) candidates++;
    }
    expect(candidates).toBeGreaterThan(0);
  });

  it('Вход карт воспроизводим: вход совпадает с конвейером §8.2, собранным в тесте по документам', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Эталон повторяет три шага §8.2 в их порядке. Сверка идёт по ВЫХОДУ каждого шага, поэтому
    // подмена внутри фикстуры — другого потока, другой сложности, другой волны у сидов, другой
    // границы замороженных генов, переставленных шагов — перестаёт быть невидимой.
    const budget = referenceBudget();
    const population = referencePopulation(FIXTURE_SEED, budget);
    expect(input.population.genomes).toEqual(population.genomes);
    expect(input.population.parentIndex).toEqual(population.parentIndex);
    expect(input.population.mutatedGenes).toEqual(population.mutatedGenes);
    expect(input.population.generation).toBe(PIPELINE_GENERATION);

    // (1) Оценка: сиды §8.6 ЦЕЛЕВОЙ волны, полная ступень `seedsPerGenome` (§8.12) и инвариант
    // D208. Число сидов и `runs` сверяются с ручками, а не с литералом: ступень деградации,
    // изображённая фикстурой, дала бы другую приспособленность всех 64 слотов.
    const evalBudget = referenceEvalBudget(FIXTURE_SEED, population.size);
    expect(evalBudget.seeds).toHaveLength(testContent.tuning.evolution.seedsPerGenome);
    expect(evalBudget.runs).toBe(POPULATION_SIZE * evalBudget.seeds.length);
    const fitness = evaluate(testContent, population, testLayout(), TARGET_WAVE, evalBudget);
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      expect(input.fitness[slot].value).toBe(fitness[slot].value);
      // Телеметрия — вторая половина входа карт (C6), и эталон сверяет её так же поштучно:
      // подменённый или недосчитанный счётчик на `value` не виден, а карту меняет.
      expect(input.fitness[slot].telemetry).toEqual(fitness[slot].telemetry);
    }

    // (2) Ниши: тот же поток `rng.evo` этого поколения и тот же бюджет (§8.9, D209).
    assignNiches(testContent, population, null, budget, stream(FIXTURE_SEED, EVO_STREAM, PIPELINE_GENERATION));
    expect(input.population.niches).toEqual(population.niches);

    // (3) Отбор: по УЖЕ размеченным нишам (§8.7). Отбор до разметки отработал бы по одной нише
    // вместо четырёх и собрал бы другую элиту — на возвращаемой популяции это не видно ничем.
    expect(input.elite).toEqual(select(population, fitness, population.niches, budget));
  });

  it('Вход карт воспроизводим: приспособленность посчитана против ЭТОЙ расстановки', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Без этой проверки равенство эталону держалось бы и на пустом поле: §8.6 и D202 требуют
    // оценки против ТЕКУЩЕЙ расстановки, а карта дня 4 объясняла бы адаптацию к расстановке,
    // против которой популяция никогда не оценивалась.
    const budget = referenceBudget();
    const population = referencePopulation(FIXTURE_SEED, budget);
    const bare: Layout = { ...testLayout(), towers: [] };
    const budgetOfEval = referenceEvalBudget(FIXTURE_SEED, population.size);
    const onBare = evaluate(testContent, population, bare, TARGET_WAVE, budgetOfEval);

    let differs = false;
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      if (input.fitness[slot].value !== onBare[slot].value) differs = true;
    }
    expect(differs).toBe(true);
  });

  it('Вход карт воспроизводим: бюджет мутаций — профиль «Вспышки», ниш ровно четыре', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Профиль D201 и D213 — 2 гена, 4 ниши и амплитуда строки `outbreak` (280 ‰ после D334); на
    // «Носителе» гена один, а ниш три. Амплитуда сверяется с ручкой, а не с числом: калибровка
    // (T-0.8.7) двигает строки, а проверяется здесь, что бюджет взят из строки именно этой сложности.
    const budget = referenceBudget();
    expect(budget.genes).toBe(2);
    expect(budget.amplitudePermille).toBe(testContent.tuning.difficulty[DIFFICULTY].mutationAmplitudePermille);
    expect(budget.nicheCount).toBe(OUTBREAK_NICHES);
    expect(testContent.tuning.difficulty[DIFFICULTY].niches).toBe(OUTBREAK_NICHES);

    // Различных ниш ровно k, и они покрывают ряд `0 … k−1` (D209). Односторонней границы
    // «меньше четырёх» мало: три ниши «Носителя» тоже меньше четырёх.
    expect(distinctNiches(input.population.niches, allSlots(input.population.size))).toEqual([0, 1, 2, 3]);

    // Число сдвинутых генов — розыгрыш `1 + rng.int(budget.genes)` (§8.8, шаг 1): у потомка их не
    // больше бюджета, и хотя бы у одного — ровно бюджет. Профиль «Носителя» дал бы максимум 1.
    let most = 0;
    for (let slot = 0; slot < input.population.size; slot++) {
      const count = mutatedCount(input.population, slot);
      expect(count).toBeLessThanOrEqual(budget.genes);
      most = Math.max(most, count);
    }
    expect(most).toBe(budget.genes);
  });

  it('Вход карт воспроизводим: мутация не трогает замороженных генов', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Список замороженного проверяется сам, а не через следствие: сдвинутая граница фазы пустила
    // бы в пул гены, которых в фазе 0 в игре нет вовсе (§7.7), и популяция осталась бы
    // детерминированной.
    const locked = referenceLockedGenes();
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      let isProto = false;
      for (let i = 0; i < PROTO_GENE_NAMES.length; i++) if (GENE[PROTO_GENE_NAMES[i]] === gene) isProto = true;
      expect(locked[gene]).toBe(isProto ? 0 : 1);
    }

    for (let slot = 0; slot < input.population.size; slot++) {
      for (let place = 0; place < MUTATED_STRIDE; place++) {
        const gene = input.population.mutatedGenes[slot * MUTATED_STRIDE + place];
        if (gene < 0) continue;
        expect(locked[gene]).toBe(0);
      }
    }
  });

  it('Вход карт воспроизводим: элита ранжирована по убыванию оценки и покрывает все ниши', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // `ExplainInput.elite` обещает ранг (D31), и карты дня 4 читают её именно так: любая
    // перестановка внутри отбора ставит лучший геном не туда, а по длине и диапазону не видна.
    for (let rank = 0; rank + 1 < input.elite.length; rank++) {
      const higher = input.elite[rank];
      const lower = input.elite[rank + 1];
      const better = input.fitness[higher].value;
      const worse = input.fitness[lower].value;
      // Ключ D89 полон: оценка по убыванию, при равенстве — меньший слот, — поэтому проверяется
      // строгий порядок пары, а не «не больше».
      expect(better > worse || (better === worse && higher < lower)).toBe(true);
    }

    // Квоты ниш §8.7 дают место каждой непустой нише: `floor(16 / 4) = 4` на нишу. Отбор,
    // отработавший до разметки, собрал бы шестнадцать лучших глобально — и малолюдная ниша в
    // элиту не попала бы вовсе.
    const ranked: number[] = [];
    for (let rank = 0; rank < input.elite.length; rank++) ranked.push(input.elite[rank]);
    expect(distinctNiches(input.population.niches, ranked)).toEqual([0, 1, 2, 3]);
  });

  it('Вход карт воспроизводим: две волны D202 различимы — потолок от завершённой, бюджет от целевой', () => {
    const evo = testContent.tuning.evolution;
    const budget = referenceBudget();
    const onCompleted = referenceLimits(budget);
    const onTarget = generationLimits(testContent.tuning, TARGET_WAVE, budget);

    // Потолок §8.15 — `ceilingA + ceilingB × w`, не выше `ceilingMaxPermille`; на волнах 1 и 2
    // предел ещё не связывает, и это часть проверки: связав, он сделал бы волны неразличимыми.
    // Числа берутся ручками §18.5, а не литералами: калибровка дня 8 (T-0.8.7) переставит их, но
    // не правило D202 «потолок от ЗАВЕРШЁННОЙ, предел стоимости от бюджета оценки ЦЕЛЕВОЙ».
    expect(evo.ceilingA + evo.ceilingB * TARGET_WAVE).toBeLessThan(evo.ceilingMaxPermille);
    expect(onCompleted.ceilingPermille).toBe(evo.ceilingA + evo.ceilingB * COMPLETED_WAVE);
    expect(onTarget.ceilingPermille).toBe(evo.ceilingA + evo.ceilingB * TARGET_WAVE);
    expect(onCompleted.ceilingPermille).not.toBe(onTarget.ceilingPermille);
    expect(onCompleted.maxCost).toBe(evalMaxCost(testContent.tuning, TARGET_WAVE));

    // Подмена `COMPLETED_WAVE` на `TARGET_WAVE` у пределов стартовой популяции не видна ни одному
    // полю входа: правило 8 подключено к `normalizeMutation` (T-0.8.2), но потолок волны 0 — 1000 ‰, а
    // стартовый потомок несёт не больше трёх мутировавших генов по ≤ амплитуде каждый (≤ 900 ‰ на
    // «Пандемии»), то есть потолка не достигает. Популяция на пределах ЦЕЛЕВОЙ волны выходит
    // побайтово той же, равенство закреплено намеренно; путаницу волн на длинной линии ловит
    // `ceiling.test.ts`, а на конвейере — сверка геномов с эталоном (тест «вход совпадает с
    // конвейером §8.2»).
    const onTargetPopulation = initialPopulation(
      testContent,
      budget,
      onTarget,
      stream(FIXTURE_SEED, EVO_STREAM, SEED_POPULATION_STREAM),
    );
    expect(onTargetPopulation.genomes).toEqual(referencePopulation(FIXTURE_SEED, budget).genomes);

    // Тот же зазор у оценки: `evaluate` зовётся с ЦЕЛЕВОЙ волной (D202), но `evalBudgetMin` держит
    // `B_eval` на волнах 1–4 (§8.6, D30), а номер волны дальше уезжает только в журнал `WAVE_END` и
    // в хэш не входит (D188), — значит подмена волны у самого `evaluate` не меняет ни одной оценки.
    // Номер волны у СИДОВ оценки при этом закреплён сверкой с эталоном: `evalSeeds` считает их от
    // волны (§8.6). Оба равенства закреплены ручкой, чтобы тест упал, как только калибровка
    // (T-0.8.7) разведёт бюджеты волн: с того дня волну у `evaluate` проверяет расхождение
    // приспособленности, как в тесте «против ЭТОЙ расстановки».
    expect(evalBiomass(testContent.tuning, COMPLETED_WAVE)).toBe(evo.evalBudgetMin);
    expect(evalBiomass(testContent.tuning, TARGET_WAVE)).toBe(evo.evalBudgetMin);
  });
});

// ── T-0.4.3 · шаблоны `T_*` и плейсхолдеры ───────────────────────────────────────────────────

/**
 * Пятнадцать шаблонов §8.14 с их плейсхолдерами — таблица выписана ЗАНОВО по документу, а не
 * импортирована из `templates.ts`: она там и есть предмет проверки, и общий источник повторил бы
 * её ошибку молча.
 *
 * Порядок строк — порядок таблицы §8.14 (он же нумерованный список C6), порядок плейсхолдеров
 * внутри строки — порядок их появления в русском тексте шаблона. Пять строк уже переписаны
 * решениями и выписаны здесь В НОВОЙ редакции: `T_SPEED`, `T_HP` и `T_RESIST_SIGNAL` печатают
 * «п. п.» (D238), `T_GROUP` и `T_BEHAVIOR_MORE` переписаны так, чтобы имя не стояло подлежащим
 * (D239), — наборов плейсхолдеров эти решения не меняли. Набор изменило одно: D242 разложил зону
 * `T_SPEED` на `{tower_name}` и `{landmark}`.
 *
 * **Ни у одной строки нет `{gen}` и `{niche_name}`** (D279): их печатает заголовок карты, и до D279
 * четырнадцать шаблонов начинались с «Поколение {gen}: », а два несли ещё и имя линии — то есть
 * каждая карта печатала поколение дважды. В `params` оба имени остаются: их кладёт `buildParams`
 * плейсхолдерами заголовка (D244), и проверяются они отдельным списком ниже.
 */
const TEMPLATE_TABLE: readonly (readonly [string, readonly string[]])[] = [
  ['T_RESIST', ['gene_name', 'value_pct', 'damage_type_ru', 'delta_signed', 'death_share', 'tower_name', 'landmark']],
  ['T_RESIST_SIGNAL', ['delta_signed', 'tower_name', 'sec']],
  // Зону называют ДВА плейсхолдера, а слова «зону … у …» принадлежат самой строке (D242):
  // «линия проходила зону {tower_name} у {landmark} на {sec} с быстрее». Плейсхолдера
  // `{zone_name}` не существует — он был бы конкатенацией (§14.6) и парой id в одном значении
  // (D128).
  ['T_SPEED', ['delta_signed', 'tower_name', 'landmark', 'sec']],
  ['T_HP', ['delta_signed', 'survive_share', 'tower_name']],
  ['T_STAT', ['gene_name', 'delta_signed', 'attribution']],
  ['T_ROUTE', ['route_name', 'leak_share']],
  ['T_FEAR', ['tower_name', 'delta_pct']],
  ['T_CHOKE', ['choke_name', 'sec']],
  ['T_BEHAVIOR_NEW', ['behavior_name', 'behavior_hint']],
  ['T_BEHAVIOR_MORE', ['behavior_name', 'param_before', 'param_after', 'attribution']],
  ['T_ARMOR', ['delta_signed', 'tower_name', 'delta_pct']],
  ['T_GROUP', ['n', 'tower_name', 'retargets']],
  ['T_DECOY', ['share', 'waste_pct']],
  ['T_CONSOLIDATE', ['gene_name']],
  ['T_CHAMPION', ['top_gene_1', 'top_gene_2', 'cost_mult']],
];

/**
 * Плейсхолдеры ЗАГОЛОВКА карты — ключа `card.header` «Поколение {gen} · линия „{niche_name}“»
 * (§14.6, D230), выписанные ЗАНОВО по документу: `CARD_HEADER_PLACEHOLDERS` в `templates.ts` и есть
 * предмет проверки.
 *
 * Таблицей пятнадцати они не покрыты — заголовок отделён от шаблона D230, — но в `params` стоят у
 * КАЖДОЙ карты (D244): панель собирает заголовок сама, а имя линии из `MutationCard.niche` не
 * выводится, его считает `nicheName` по центроидам предэволюционной популяции.
 */
const HEADER_TABLE: readonly string[] = ['gen', 'niche_name'];

/**
 * Восемь генов прототипа со своими шаблонами — таблица «Выбор шаблона» C6, выписанная заново.
 *
 * Две последние строки и есть грабли карточки: `path_preference` и `choke_pause` объявлены в
 * `genes.json` поведенческими (`kind: "behavior"`), но берут `T_ROUTE` и `T_CHOKE`, а не
 * `T_BEHAVIOR_*` — те принадлежат семи генам фазы 2 и карточке T-2.6.
 */
const PROTO_TEMPLATES: readonly (readonly [GeneName, string])[] = [
  ['speed', 'T_SPEED'],
  ['hp', 'T_HP'],
  ['resist_kinetic', 'T_RESIST'],
  ['resist_oxidative', 'T_RESIST'],
  ['resist_enzymatic', 'T_RESIST'],
  ['group_size', 'T_GROUP'],
  ['path_preference', 'T_ROUTE'],
  ['choke_pause', 'T_CHOKE'],
];

/**
 * Три стойкости и типы урона, от которых они защищают, — таблица C5 (§7.3), выписанная ЗАНОВО по
 * документу: `RESIST_DAMAGE` в `templates.ts` и есть предмет проверки.
 *
 * Строк три, и закреплять надо все три: карта «стойкость к ферментативному выросла» с типом урона
 * от соседней строки читается как связная фраза и проходит любой тест, который смотрит одну строку.
 */
const RESIST_DAMAGE_TABLE: readonly (readonly [GeneName, string])[] = [
  ['resist_kinetic', 'damage:kinetic'],
  ['resist_oxidative', 'damage:oxidative'],
  ['resist_enzymatic', 'damage:enzymatic'],
];

/** Маска D126, в которой не открыто ни одного поведения: начало забега (§17.6). */
const NO_BEHAVIOR_SEEN = 0;

/** Маска, в которой открыты все 22 бита: бит = индекс гена, поэтому 22 единицы подряд. */
const ALL_BEHAVIORS_SEEN = (1 << GENE_COUNT) - 1;

/** Слот потомка в оснастке карт: 16–63 — потомки (§8.3). */
const CHILD_SLOT = 16;

/** Слот родителя: 0–15 — элита прошлого отбора, и `parentIndex` указывает только в них (§8.3). */
const PARENT_SLOT = 0;

/**
 * Размер группы в телеметрии оснастки: 24 = 6 существ × 4 сида. `count` накапливается по сидам
 * вместе с числителями (D173), поэтому знаменатель `{sec}` — `20 × count` и ни разу не `× seeds`
 * (D236).
 */
const TELEMETRY_COUNT = 24;

/**
 * Размер группы РОДИТЕЛЯ там, где он обязан отличаться от потомкова: 48 = 12 существ × 4 сида.
 *
 * Нужен потому, что `{sec}` карты зоны — разность ПОДУШЕВЫХ времён, и каждая сторона делится на
 * `count` своей группы (D245): на равных `count` это правило неотличимо от прежнего «разность сумм
 * на один `count` потомка». Расходятся группы штатно — `group_size` мутирует, и замер D245 нашёл
 * такое расхождение у 7 записей элиты из 16.
 */
const PARENT_COUNT = 48;

/**
 * Тиков в зоне у потомка и у родителя (§8.14, `zoneTicksByTower`). На равных группах по 24 существа
 * это `trunc(340 × 500 / 24)` = 7083 милли-десятых против `trunc(100 × 500 / 24)` = 2083, то есть
 * ускорение на 5000 милли-десятых = 0,5 с (D245, D236).
 */
const CHILD_ZONE_TICKS = 100,
  PARENT_ZONE_TICKS = 340;

/**
 * Слот тучной клетки в эталонной расстановке: четвёртая башня `protoLayout` (C4, §6.2).
 *
 * Тики зоны стоят в оснастке ИМЕННО у неё, а не у башни с максимумом смертей, потому что так
 * устроен прототип: поле замедления в фазе 0 только у `mast_cell`, а `priority: "none"` не даёт ей
 * взять максимума смертей никогда. Оснастка на этом и держит D242: карта `T_SPEED`, взявшая башню
 * из `attribution.tower`, напечатает «на 0 с быстрее».
 */
const MAST_CELL_TOWER = 3;

/**
 * Телеметрия карты: все поля, которые читают семь шаблонов фазы 0, положительны сразу — иначе
 * проверка «ключи совпадают» падала бы не на ключах, а на отсутствии данных (D234).
 *
 * Числа подобраны так, чтобы доли были представимы точно и различались между собой:
 * смерти 6 из 8 = 750 ‰ = 75 %, утечки 9 из 12 = 750 ‰, выжившие под ударом 3 из 4 = 750 ‰.
 * Ожидание у перемычки стоит у ориентира с индексом 2 — `north_bridge` (§5.4).
 *
 * Смерти и тики зоны указывают на РАЗНЫЕ башни намеренно (D242): максимум смертей у макрофага
 * (слот 0), тики зоны — у тучной клетки (слот 3). Совпади они, подмена башни зоны атрибутированной
 * прошла бы мимо всех проверок `{sec}` этого файла.
 */
function cardTelemetry(zoneTicks: number): GroupTelemetry {
  const tel = emptyTelemetry(testLayout(), testBiome);
  tel.deathsByTower.set([6, 2, 0, 0]);
  tel.leakByRoute.set([0, 9, 3, 0]);
  tel.zoneTicksByTower[MAST_CELL_TOWER] = zoneTicks;
  tel.hitsByTower[0] = 4;
  tel.hitByTowerSurvived[0] = 3;
  tel.retargetsByTower[0] = 7;
  tel.chokeWaitTicksByLandmark[2] = 240;
  tel.count = TELEMETRY_COUNT;
  return tel;
}

/**
 * Расстановка из двух башен ОДНОГО типа: северный макрофаг у ряда 2, южный — у ряда 12.
 *
 * Нужна потому, что `Attribution` несёт ТИП башни (объявление C6), а ближайший ориентир D148
 * считается от клетки ЭКЗЕМПЛЯРА: на `protoLayout`, где каждый тип стоит в одном экземпляре, обе
 * трактовки совпадают и подмену одной другой не поймать.
 */
function twinLayout(): Layout {
  const layout = testLayout();
  const macrophage = layout.towers[0];
  return {
    ...layout,
    towers: [
      { ...macrophage, id: 0, x: 2, y: 1 },
      { ...macrophage, id: 1, x: 2, y: 12 },
    ],
  };
}

/**
 * Телеметрия на `twinLayout()`: смерти — у СЕВЕРНОГО экземпляра, тики зоны — у ЮЖНОГО.
 *
 * Массивы расходятся намеренно, и после D242 это уже не оснастка «на всякий случай», а предмет
 * проверки: зону называет максимум `zoneTicksByTower`, а не башня атрибуции. Тип у обеих башен
 * один, поэтому `{tower_name}` их не различает — различает `{landmark}`, а он считается от клетки
 * ЭКЗЕМПЛЯРА (C3, D148).
 */
function twinSplitTelemetry(zoneTicks: number): GroupTelemetry {
  const tel = emptyTelemetry(twinLayout(), testBiome);
  tel.deathsByTower.set([9, 1]);
  tel.zoneTicksByTower.set([0, zoneTicks]);
  tel.count = TELEMETRY_COUNT;
  return tel;
}

/**
 * Расстановка под карту зоны: макрофаг у северного канала (2, 1), тучная клетка у южного (2, 12).
 *
 * Отличается от `twinLayout()` типом второй башни: тучная клетка — единственная башня прототипа с
 * полем замедления (C4), поэтому расхождение «убивает одна, замедляет другая» здесь видно и в
 * `{tower_name}`, а не только в `{landmark}`.
 */
function zoneLayout(): Layout {
  const proto = testLayout();
  return {
    ...proto,
    towers: [
      { ...proto.towers[0], id: 0, x: 2, y: 1 },
      { ...proto.towers[MAST_CELL_TOWER], id: 1, x: 2, y: 12 },
    ],
  };
}

/**
 * Телеметрия на `zoneLayout()`: девять смертей из десяти — у макрофага, тики зоны — у тучной
 * клетки, но и у макрофага они НЕ нулевые.
 *
 * Ненулевая колонка убивающей башни здесь несущая. Будь она нулём, подмена башни зоны
 * атрибутированной дала бы `{sec}` = 0, и тест ловил бы её одним лишь нулём — то есть не отличил бы
 * подмены от любой другой поломки нормировки. С этими числами подмена печатает 48 тиков на 24
 * существа = 0,1 с, то есть другое правдоподобное число, а не ноль.
 */
function zoneTelemetry(zoneTicks: number, killerZoneTicks: number): GroupTelemetry {
  const tel = emptyTelemetry(zoneLayout(), testBiome);
  tel.deathsByTower.set([9, 1]);
  tel.zoneTicksByTower.set([killerZoneTicks, zoneTicks]);
  tel.count = TELEMETRY_COUNT;
  return tel;
}

/** Тики зоны у убивающей башни: разница 58 − 10 = 48 тиков, то есть 0,1 с на 24 существа. */
const KILLER_CHILD_ZONE_TICKS = 10,
  KILLER_PARENT_ZONE_TICKS = 58;

/** Запись `Fitness` с данной телеметрией: карты читают из неё только её. */
function fitnessWith(telemetry: GroupTelemetry): Fitness {
  return { value: 0, coreDamage: 0, progress: 0, lifetime: 0, absorbed: 0, penalty: 0, telemetry };
}

/** Кандидат карты — запись псевдокода §8.17 плюс шаблон и дельта, которые несёт `Cand`. */
function candOf(gene: number, template: string, delta: number): Cand {
  return {
    e: 0,
    child: CHILD_SLOT,
    parent: PARENT_SLOT,
    gene,
    niche: 0,
    gain: 0,
    score: 0,
    behavior: false,
    delta,
    template,
  };
}

/**
 * Популяция оснастки: 64 диких типа, у слота потомка один ген сдвинут.
 *
 * Поколение — первое (`emptyPopulation(1)` внутри `uniformPopulation`), поэтому `{gen}` обязан
 * равняться двум: карта объясняет переход «поколение 1 → 2» и показывается в `build` волны 2
 * (§8.2, §8.4).
 */
function populationWithChild(gene: number, storage: number): Population {
  const pop = uniformPopulation(wildTypeGenome(testContent));
  pop.genomes[CHILD_SLOT * GENE_COUNT + gene] = storage;
  return pop;
}

/**
 * Плейсхолдеры карты на оснастке.
 *
 * Массив `Fitness` заполнен только в двух слотах — потомка и родителя: обращение `buildParams` к
 * любому другому слоту уронит тест, а не пройдёт молча.
 */
function paramsOf(
  cand: Cand,
  population: Population,
  child: GroupTelemetry,
  parent: GroupTelemetry,
  attribution: Attribution,
  layout: Layout,
): Record<string, string | number> {
  const fitness = new Array<Fitness>(population.size);
  fitness[CHILD_SLOT] = fitnessWith(child);
  fitness[PARENT_SLOT] = fitnessWith(parent);
  return buildParams(cand, population, fitness, attribution, testBiome, testContent, layout);
}

/** Ключи набора по возрастанию — сравнение «без лишних и без пропусков» не зависит от порядка. */
function sortedKeys(params: Record<string, string | number>): string[] {
  return Object.keys(params).sort(compareStrings);
}

/** Тот же порядок для эталонного списка: копия, потому что `sort` пишет в массив на месте. */
function sortedNames(names: readonly string[]): string[] {
  return [...names].sort(compareStrings);
}

/**
 * Ключи, которые `buildParams` обязан вернуть на этом шаблоне, — объединение плейсхолдеров ШАБЛОНА
 * и ЗАГОЛОВКА (D244).
 *
 * Объединение, а не сумма: `{gen}` несут и заголовок, и четырнадцать шаблонов из пятнадцати, и
 * ключ в `params` от этого не удваивается. `{niche_name}` тот же у `T_CONSOLIDATE` и `T_CHAMPION` —
 * значение у него одно, и второго `niche_name` у карты не бывает.
 */
function expectedParams(template: string): string[] {
  const names = [...TEMPLATE_PLACEHOLDERS[template]];
  for (const name of HEADER_TABLE) if (!names.includes(name)) names.push(name);
  return sortedNames(names);
}

/** Сравнение по кодовым единицам: порядок сортировки не должен зависеть от локали (§17.2). */
function compareStrings(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Биом прототипа в исходной форме JSON — вход `loadContent` для проверки D233. */
const bloodstreamJson = biomesJson['biome:bloodstream'] as unknown as BiomeJson;

/** Остальные три файла контента: проверка D233 их не трогает. */
const otherContentFiles = {
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};

/**
 * Индекс контента из биома с подменёнными ориентирами: копия делается без общих ссылок.
 *
 * Второй параметр подменяет `routeTagRules` и нужен ровно одному случаю — прямоугольнику
 * ориентира, ВЫХОДЯЩЕМУ за полосу своего тега: полосы `bloodstream` идут рядами во всю ширину
 * (§24.3), то есть в готовых данных все клетки ряда однотегны и граница прямоугольника по X
 * ненаблюдаема. По умолчанию правила биома остаются своими.
 */
function contentWithLandmarks(
  landmarks: BiomeJson['landmarks'],
  routeTagRules: BiomeJson['routeTagRules'] = bloodstreamJson.routeTagRules,
): ReturnType<typeof loadContent> {
  const biome: BiomeJson = { ...bloodstreamJson, landmarks, routeTagRules };
  return loadContent({ biomes: { 'biome:bloodstream': biome }, ...otherContentFiles });
}

describe('T-0.4.3 · шаблоны T_* и плейсхолдеры', () => {
  it('Шаблоны: у каждого из восьми генов прототипа pickTemplate даёт шаблон таблицы C6', () => {
    for (const [name, template] of PROTO_TEMPLATES) {
      expect(pickTemplate(testContent, GENE[name], NO_BEHAVIOR_SEEN), name).toBe(template);
      // Маска D126 не перебивает шаблон из данных: у `path_preference` и `choke_pause`
      // `kind = "behavior"`, но их шаблоны — `T_ROUTE` и `T_CHOKE` (грабли карточки).
      expect(pickTemplate(testContent, GENE[name], ALL_BEHAVIORS_SEEN), name).toBe(template);
      expect(TEMPLATE_IDS).toContain(template);
    }
  });

  it('Шаблоны: ключи buildParams совпадают с TEMPLATE_PLACEHOLDERS без лишних и без пропусков', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    // Эталон — объединение таблицы шаблона с плейсхолдерами ЗАГОЛОВКА (D244): `params` несёт и те,
    // и другие, потому что заголовок собирает панель, а имя линии из номера ниши не выводится.
    // Сверка с одной таблицей шаблонов объявила бы `niche_name` лишним у тринадцати шаблонов.
    //
    // Шесть шаблонов фазы 0 приходят своими генами, седьмой — `T_CONSOLIDATE` — геном не
    // выбирается вовсе: его ставит `consolidation` при нехватке кандидатов (D125, D227).
    for (const [name] of PROTO_TEMPLATES) {
      const gene = GENE[name];
      const template = pickTemplate(testContent, gene, NO_BEHAVIOR_SEEN);
      const params = paramsOf(
        candOf(gene, template, 200),
        populationWithChild(gene, 200),
        child,
        parent,
        attribution,
        layout,
      );
      expect(sortedKeys(params), template).toEqual(expectedParams(template));
    }

    const consolidation = paramsOf(
      candOf(GENE.speed, 'T_CONSOLIDATE', 0),
      populationWithChild(GENE.speed, 1000),
      child,
      parent,
      attribution,
      layout,
    );
    expect(sortedKeys(consolidation)).toEqual(expectedParams('T_CONSOLIDATE'));

    // Дискриминатор карты закрепления — `template`, и только он (D237). Два кандидата разводят
    // шаблон и дельту, потому что на остальной оснастке они совпадают: у всех не-закрепительных
    // кандидатов дельта ненулевая, у единственного `T_CONSOLIDATE` — ноль, и правило «дельта равна
    // нулю» было бы от правила «шаблон такой-то» неотличимо. Нулевую дельту даёт и половина
    // мутаций стойкостей — такая карта обязана остаться `T_RESIST`.
    const zeroDelta = paramsOf(
      candOf(GENE.resist_kinetic, 'T_RESIST', 0),
      populationWithChild(GENE.resist_kinetic, 300),
      child,
      parent,
      attribution,
      layout,
    );
    expect(sortedKeys(zeroDelta)).toEqual(expectedParams('T_RESIST'));

    // И наоборот: дельта карты закрепления равна нулю по D237, но набор плейсхолдеров держит
    // шаблон, а не она.
    const nonZeroConsolidation = paramsOf(
      candOf(GENE.speed, 'T_CONSOLIDATE', 300),
      populationWithChild(GENE.speed, 1300),
      child,
      parent,
      attribution,
      layout,
    );
    expect(sortedKeys(nonZeroConsolidation)).toEqual(expectedParams('T_CONSOLIDATE'));
  });

  it('Шаблоны: пятнадцать идентификаторов в порядке таблицы §8.14', () => {
    expect([...TEMPLATE_IDS]).toEqual(TEMPLATE_TABLE.map(([id]) => id));
  });

  it('Шаблоны: список плейсхолдеров каждого шаблона — из таблицы §8.14', () => {
    expect(Object.keys(TEMPLATE_PLACEHOLDERS).sort(compareStrings)).toEqual(
      TEMPLATE_TABLE.map(([id]) => id).sort(compareStrings),
    );
    for (const [id, placeholders] of TEMPLATE_TABLE) {
      expect([...TEMPLATE_PLACEHOLDERS[id]], id).toEqual([...placeholders]);
    }
  });

  it('Шаблоны: плейсхолдеры заголовка карты — из ключа card.header (D244)', () => {
    // Заголовок отделён от шаблона (D230), поэтому его плейсхолдеры не входят и не могут входить в
    // таблицу пятнадцати. Но `params` их несёт, и список обязан жить в коде одним местом: вторая
    // копия разошлась бы со строкой `card.header` молча.
    expect([...CARD_HEADER_PLACEHOLDERS]).toEqual([...HEADER_TABLE]);
    for (const id of TEMPLATE_IDS) {
      expect(expectedParams(id), id).toContain('niche_name');
    }
  });

  it('Шаблоны: имя линии стоит в params КАЖДОЙ карты, а не только у T_CONSOLIDATE (D244)', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    // Линия поднята по стойкости к огню у ВСЕХ слотов: центроид уходит от дикого типа на 1000 ‰,
    // то есть имя у неё есть и отличается от запасного. На популяции из диких типов `niche:generic`
    // вернулся бы и от пропущенного имени, и от посчитанного — эти два случая надо различать.
    const fireproof = uniformPopulation(wildWith(GENE.resist_oxidative, 800));
    expect(nicheName(fireproof, testContent, 0)).toBe('niche:resist_oxidative');

    for (const [name] of PROTO_TEMPLATES) {
      const gene = GENE[name];
      const template = pickTemplate(testContent, gene, NO_BEHAVIOR_SEEN);
      const params = paramsOf(candOf(gene, template, 200), fireproof, child, parent, attribution, layout);
      // Значение — ключ i18n с префиксом пространства (D128), а не номер ниши и не готовая фраза.
      expect(params.niche_name, template).toBe('niche:resist_oxidative');
    }

    // И у карты закрепления оно то же самое: `{niche_name}` её шаблона и `{niche_name}` заголовка —
    // один ключ и одно значение, а не два разных имени одной линии.
    const consolidation = paramsOf(
      candOf(GENE.speed, 'T_CONSOLIDATE', 0),
      fireproof,
      child,
      parent,
      attribution,
      layout,
    );
    expect(consolidation.niche_name).toBe('niche:resist_oxidative');
  });

  it('Шаблоны: имя линии в params — имя СВОЕЙ ниши карты (D244)', () => {
    // Две линии в одной популяции: ниша 0 — кинетическая стойкость на потолке, ниша 1 — ферментная.
    // Номер ниши берётся из кандидата, и подстановка чужой строки таблицы центроидов даёт имя
    // соседней линии — на однонишевой оснастке это неразличимо.
    const population = twoNichePopulation(wildWith(GENE.resist_kinetic, 800), wildWith(GENE.resist_enzymatic, 800));
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    const first = { ...candOf(GENE.hp, 'T_HP', 300), niche: 0 };
    const second = { ...candOf(GENE.hp, 'T_HP', 300), niche: 1 };
    expect(paramsOf(first, population, child, parent, attribution, layout).niche_name).toBe('niche:resist_kinetic');
    expect(paramsOf(second, population, child, parent, attribution, layout).niche_name).toBe('niche:resist_enzymatic');
  });

  it('Шаблоны: шаблон каждого гена контента входит в таблицу пятнадцати', () => {
    // Второй список шаблонов в коде уже есть — `template` в `genes.json` и его enum §24.3. Он
    // обязан быть подмножеством таблицы карт, иначе ген с валидным контентом даст карту, которой
    // нет ни в i18n, ни в `TEMPLATE_PLACEHOLDERS`.
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      expect(TEMPLATE_IDS, testContent.genes[gene].id).toContain(testContent.genes[gene].template);
    }
  });

  it('Шаблоны: поведенческая ветка включается маской seenBehaviors (D126)', () => {
    // Ген фазы 2 с `template: "T_BEHAVIOR_NEW"` в данных: до первого появления в забеге — «новое
    // поведение», после — «усилилось».
    expect(pickTemplate(testContent, GENE.burrow, NO_BEHAVIOR_SEEN)).toBe('T_BEHAVIOR_NEW');
    expect(pickTemplate(testContent, GENE.burrow, 1 << GENE.burrow)).toBe('T_BEHAVIOR_MORE');
    // Бит соседнего поведения ветку не включает: бит = индекс гена.
    expect(pickTemplate(testContent, GENE.burrow, 1 << GENE.swarm)).toBe('T_BEHAVIOR_NEW');
    expect(pickTemplate(testContent, GENE.swarm, ALL_BEHAVIORS_SEEN)).toBe('T_BEHAVIOR_MORE');
  });

  it('Шаблоны: T_RESIST печатает значение гена, дельту и долю смертей (D238, D241)', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const layout = testLayout();
    const gene = GENE.resist_oxidative;
    const params = paramsOf(
      candOf(gene, 'T_RESIST', 200),
      // Значение гена у потомка и дельта РАЗНЫЕ намеренно: 300 ‰ стойкости, из них 200 ‰ принесла
      // эта мутация. В §9.1 они совпали только потому, что у дикого типа стойкость нулевая, и
      // подмена одного другим на готовых картах прототипа не видна.
      populationWithChild(gene, 300),
      child,
      cardTelemetry(PARENT_ZONE_TICKS),
      attribute(child, layout, testBiome),
      layout,
    );

    expect(params).toEqual({
      // Поколение популяции — первое, карта объясняет переход к второму (§8.4).
      gen: 2,
      // Имя линии стоит в `params` КАЖДОЙ карты, а не только у закрепления (D244): заголовок
      // «Поколение {gen} · линия „{niche_name}“» панель собирает сама, а вывести имя из номера
      // ниши ей нечем. Линия из диких типов имени не получает — отклонение центроида ниже D115.
      niche_name: 'niche:generic',
      gene_name: 'gene:resist_oxidative',
      // Значение гена у ПОТОМКА, 300 ‰ → 30 % (D238: `pct(x) = roundHalfUp(x × 100)`).
      value_pct: 30,
      damage_type_ru: 'damage:oxidative',
      // Дельта в единицах хранения — 200 ‰, то есть +20 п. п.
      delta_signed: 20,
      // 6 смертей из 8 отнесённых = 750 ‰ = 75 % (D231, D127).
      death_share: 75,
      tower_name: 'tower:macrophage',
      // Ближайший к макрофагу (2, 1) ориентир — `north_channel` (ряд 2), `d²` = 1 (D148); id
      // уходит с префиксом пространства (D37), потому что в данных он лежит без него.
      landmark: 'landmark:north_channel',
    });
  });

  it('Шаблоны: доля с половиной округляется вверх, а не усекается (D127)', () => {
    // 5 смертей из 8 = 625 ‰ = 62,5 %, и D127 требует `roundHalfUp`: 63, а не 62.
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    child.deathsByTower.set([5, 3, 0, 0]);
    const layout = testLayout();
    const gene = GENE.resist_kinetic;
    const params = paramsOf(
      candOf(gene, 'T_RESIST', 5),
      populationWithChild(gene, 15),
      child,
      cardTelemetry(PARENT_ZONE_TICKS),
      attribute(child, layout, testBiome),
      layout,
    );

    expect(params.death_share).toBe(63);
    // Та же половина у дельты гена: 5 ‰ = 0,5 п. п. → 1 (D238 называет этот случай прямо), и у
    // значения: 15 ‰ = 1,5 % → 2.
    expect(params.delta_signed).toBe(1);
    expect(params.value_pct).toBe(2);
  });

  it('Шаблоны: каждая из трёх стойкостей печатает свой тип урона (C5, §7.3)', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    for (const [name, damage] of RESIST_DAMAGE_TABLE) {
      const gene = GENE[name];
      const params = paramsOf(
        candOf(gene, 'T_RESIST', 200),
        populationWithChild(gene, 300),
        child,
        parent,
        attribution,
        layout,
      );
      expect(params.damage_type_ru, name).toBe(damage);
    }
  });

  it('Шаблоны: карта называет башню атрибуции и её экземпляр, а не argmax по всей телеметрии', () => {
    const layout = testLayout();
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    // Попадания у нейтрофила и у макрофага дают РАЗНЫЕ доли: 2 из 10 = 20 % против 3 из 4 = 75 %.
    // На равных долях подмена колонки ненаблюдаема.
    child.hitsByTower[1] = 10;
    child.hitByTowerSurvived[1] = 2;

    // Атрибуция назвала нейтрофила; максимум смертей при этом у макрофага. Карта печатает ту
    // башню, которую назвала атрибуция, и читает ЕЁ колонку телеметрии, а не чужую. Шаблон взят
    // `T_HP`, а не `T_GROUP`: башню группы с D246 называет максимум `retargetsByTower`, и
    // атрибуция её не определяет вовсе (отдельный тест ниже).
    const named = paramsOf(
      candOf(GENE.hp, 'T_HP', 300),
      populationWithChild(GENE.hp, 1300),
      child,
      cardTelemetry(PARENT_ZONE_TICKS),
      { tower: 'tower:neutrophil', share: 250 },
      layout,
    );
    expect(named.tower_name).toBe('tower:neutrophil');
    expect(named.survive_share).toBe(20);

    // Две башни ОДНОГО типа: `Attribution` несёт тип (объявление C6), а ориентир D148 считается от
    // клетки экземпляра — того, у которого больше смертей. Северный макрофаг стоит у ряда 2,
    // южный — у ряда 13, и ориентиры у них разные.
    const twin = twinLayout();
    const south = emptyTelemetry(twin, testBiome);
    south.deathsByTower.set([1, 9]);
    south.count = TELEMETRY_COUNT;
    const gene = GENE.resist_enzymatic;
    const cand = candOf(gene, 'T_RESIST', 200);
    const population = populationWithChild(gene, 300);
    expect(paramsOf(cand, population, south, south, attribute(south, twin, testBiome), twin).landmark).toBe(
      'landmark:south_channel',
    );

    const north = emptyTelemetry(twin, testBiome);
    north.deathsByTower.set([9, 1]);
    north.count = TELEMETRY_COUNT;
    expect(paramsOf(cand, population, north, north, attribute(north, twin, testBiome), twin).landmark).toBe(
      'landmark:north_channel',
    );

    // Равные смерти у двух экземпляров одного типа: тай-брейк обязателен (§17.2 требует вторичный
    // ключ у любого argmax), и он отдаёт МЕНЬШИЙ индекс — северный макрофаг. Без этого случая
    // строгое сравнение и нестрогое неразличимы, а разойдясь, они дают разный `{landmark}` на одном
    // входе, то есть течь детерминизма в карту и дальше в реплей.
    const tie = emptyTelemetry(twin, testBiome);
    tie.deathsByTower.set([5, 5]);
    tie.count = TELEMETRY_COUNT;
    expect(paramsOf(cand, population, tie, tie, attribute(tie, twin, testBiome), twin).landmark).toBe(
      'landmark:north_channel',
    );
  });

  it('Шаблоны: {sec} уходит целыми десятыми, знаменатель — 20 × count (D236)', () => {
    const layout = testLayout();
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const attribution = attribute(child, layout, testBiome);
    const speed = candOf(GENE.speed, 'T_SPEED', 150);
    const population = populationWithChild(GENE.speed, 1150);

    // Группы здесь равны (по 24 существа), и на равных группах разность подушевых времён D245
    // совпадает с прежней подушевой разностью сумм: `trunc(340 × 500 / 24)` = 7083 милли-десятых у
    // родителя против `trunc(100 × 500 / 24)` = 2083 у потомка, то есть 5000 милли-десятых = 0,5 с
    // = 5 десятых. Множитель `seeds` в знаменателе (буквальный D33) дал бы 1 десятую. Случай
    // неравных групп — предмет отдельного теста D245, здесь проверяется ЕДИНИЦА.
    const params = paramsOf(speed, population, child, parent, attribution, layout);
    expect(params.sec).toBe(5);

    // Зону называют два имени (D242): башня зоны и её ориентир, каждое — своим id с префиксом
    // пространства (D37, D148: ближайший к клетке башни). Башня зоны — argmax `zoneTicksByTower`,
    // то есть тучная клетка (5, 1), а не макрофаг, на которого указывает атрибуция.
    expect(attribution.tower).toBe('tower:macrophage');
    expect(params.tower_name).toBe('tower:mast_cell');
    expect(params.landmark).toBe('landmark:north_channel');

    // Экземпляр, а не тип: два макрофага одного типа стоят у разных ориентиров, смерти — у
    // северного, тики зоны — у южного. Тип у обоих один, поэтому `{tower_name}` здесь ничего не
    // различает, а `{landmark}` обязан назвать южный канал — ориентир башни ЗОНЫ.
    const twin = twinLayout();
    const twinChild = twinSplitTelemetry(CHILD_ZONE_TICKS);
    const twinParent = twinSplitTelemetry(PARENT_ZONE_TICKS);
    const twinParams = paramsOf(speed, population, twinChild, twinParent, attribute(twinChild, twin, testBiome), twin);
    expect(twinParams.landmark).toBe('landmark:south_channel');
    expect(twinParams.sec).toBe(5);

    // Положительная, но мелкая разность не вправе напечататься нулём: 1 тик на 24 существа — это
    // 0,02 с, и карта, уже сказавшая «быстрее», называет наименьшее, что умеет, — 0,1 с (D236 в
    // редакции D245: `max(1, …)` применяется к ПОЛОЖИТЕЛЬНОЙ разности).
    const almost = cardTelemetry(CHILD_ZONE_TICKS + 1);
    expect(paramsOf(speed, population, child, almost, attribution, layout).sec).toBe(1);

    // Округление, а не усечение (D236, D81 — одна функция округления на всё ядро): 172 тика против
    // 100 на 24 существа — это `trunc(86000 / 24)` = 3583 против `trunc(50000 / 24)` = 2083, то
    // есть 1500 милли-десятых, ровно половина десятой, и она уходит ВВЕРХ — 2 десятых. Усечение
    // напечатало бы 0,1 с вместо 0,2 с.
    const half = cardTelemetry(CHILD_ZONE_TICKS + 72);
    expect(paramsOf(speed, population, child, half, attribution, layout).sec).toBe(2);

    // И с остатком: 173 тика — это `trunc(86500 / 24)` = 3604, то есть 1521 милли-десятая и те же
    // 2 десятых; усечение и здесь дало бы 1.
    const remainder = cardTelemetry(CHILD_ZONE_TICKS + 73);
    expect(paramsOf(speed, population, child, remainder, attribution, layout).sec).toBe(2);

    // `T_CHOKE` считает тем же правилом от своего поля: 240 тиков ожидания → те же 5 десятых.
    const choke = paramsOf(
      candOf(GENE.choke_pause, 'T_CHOKE', 500),
      populationWithChild(GENE.choke_pause, 500),
      child,
      parent,
      attribution,
      layout,
    );
    expect(choke.sec).toBe(5);
    // Ориентир ожидания — argmax `chokeWaitTicksByLandmark`, то есть `north_bridge` (C6).
    expect(choke.choke_name).toBe('landmark:north_bridge');

    // Равные ожидания у двух ориентиров: §17.2 требует вторичного ключа у любого argmax, и он
    // отдаёт МЕНЬШИЙ индекс — `north_bridge`, а не `south_bridge`. Без этого случая строгое
    // сравнение и нестрогое неразличимы, а разойдясь, они дают разный `{choke_name}` на одном
    // входе — то есть течь детерминизма в карту и дальше в реплей.
    expect(testBiome.landmarks[2].id).toBe('north_bridge');
    expect(testBiome.landmarks[3].id).toBe('south_bridge');
    const tiedWaits = cardTelemetry(CHILD_ZONE_TICKS);
    tiedWaits.chokeWaitTicksByLandmark[3] = tiedWaits.chokeWaitTicksByLandmark[2];
    const tiedChoke = paramsOf(
      candOf(GENE.choke_pause, 'T_CHOKE', 500),
      populationWithChild(GENE.choke_pause, 500),
      tiedWaits,
      parent,
      attribution,
      layout,
    );
    expect(tiedChoke.choke_name).toBe('landmark:north_bridge');
  });

  it('Шаблоны: {sec} карты зоны — разность ПОДУШЕВЫХ времён двух групп (D245)', () => {
    const layout = testLayout();
    const attribution = attribute(cardTelemetry(CHILD_ZONE_TICKS), layout, testBiome);
    const speed = candOf(GENE.speed, 'T_SPEED', 150);
    const population = populationWithChild(GENE.speed, 1150);

    // Замер D245 на фикстуре дня 4: у 7 записей элиты из 16 `count` потомка и родителя различаются
    // вдвое-втрое — 12 против 24 и 40 против 24. Оснастка повторяет вторую пару наоборот: 24 у
    // потомка против 48 у родителя, то есть группы того же порядка расхождения.
    //
    // 340 тиков на 48 существ — `trunc(170000 / 48)` = 3541 милли-десятых на существо; 100 тиков на
    // 24 — `trunc(50000 / 24)` = 2083. Разность 1458 → `roundHalfUp` → 1 десятая, то есть 0,1 с.
    // Прежнее правило (разность СУММ на один `count` потомка) дало бы `trunc(240 × 500 / 24)` =
    // 5000, то есть 0,5 с — впятеро больше, и это то самое выдуманное ускорение, против которого
    // написано решение.
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const biggerParent = cardTelemetry(PARENT_ZONE_TICKS);
    biggerParent.count = PARENT_COUNT;
    expect(paramsOf(speed, population, child, biggerParent, attribution, layout).sec).toBe(1);

    // Вырожденный случай того же счёта: подушевое время РАВНО (по 10 тиков на существо), а сумма у
    // родителя вдвое больше — 480 тиков на 48 существ против 240 на 24. Линия не ускорилась ни на
    // тик, и карты быть не должно; деление разности сумм на один `count` напечатало бы
    // `trunc(240 × 500 / 24)` = 0,5 с.
    const evenChild = cardTelemetry(240);
    const evenParent = cardTelemetry(480);
    evenParent.count = PARENT_COUNT;
    expect(() => paramsOf(speed, population, evenChild, evenParent, attribution, layout)).toThrow(/D245/);

    // Ноль разности шаблона не даёт: строка утверждает «быстрее», а карта, которой нечего сказать,
    // не печатается вовсе (D245, механизм D234). Прежнее правило возвращало ровный ноль, то есть
    // карту «на 0 с быстрее».
    const same = cardTelemetry(CHILD_ZONE_TICKS);
    expect(() => paramsOf(speed, population, child, same, attribution, layout)).toThrow(/D245/);

    // Отрицательная разность — тем более: линия провела в зоне БОЛЬШЕ родителя (101 тик против
    // 100). `max(1, …)` D236 написано против нуля, а не против минуса, и его дословное применение
    // печатало бы «на 0,1 с быстрее» про замедлившуюся линию — в одной строке с `{delta_signed}`
    // со знаком минус.
    const slower = cardTelemetry(CHILD_ZONE_TICKS + 1);
    expect(() => paramsOf(speed, population, slower, child, attribution, layout)).toThrow(/D245/);

    // Группа из нуля существ подушевого времени не имеет — и у родителя тоже (D236). Проверяются
    // обе стороны: односторонняя проверка оставила бы деление на ноль во второй.
    const noChildCount = cardTelemetry(CHILD_ZONE_TICKS);
    noChildCount.count = 0;
    expect(() => paramsOf(speed, population, noChildCount, biggerParent, attribution, layout)).toThrow(/D236/);
    const noParentCount = cardTelemetry(PARENT_ZONE_TICKS);
    noParentCount.count = 0;
    expect(() => paramsOf(speed, population, child, noParentCount, attribution, layout)).toThrow(/D236/);
  });

  it('Шаблоны: зону называют башня зоны и её ориентир, а не атрибутированная башня (D242)', () => {
    // ПЕРВАЯ половина D242: плейсхолдера `{zone_name}` нет ни у одного из пятнадцати шаблонов. Он
    // был бы собранной фразой «зона {tower_name} у {landmark}» — конкатенацией, запрещённой §14.6,
    // и парой id в одном значении, запрещённой D128. Слова «зону … у …» принадлежат строке
    // шаблона, а ядро отдаёт два имени.
    for (const id of TEMPLATE_IDS) {
      expect([...TEMPLATE_PLACEHOLDERS[id]], id).not.toContain('zone_name');
    }
    expect([...TEMPLATE_PLACEHOLDERS.T_SPEED]).toContain('tower_name');
    expect([...TEMPLATE_PLACEHOLDERS.T_SPEED]).toContain('landmark');

    // ВТОРАЯ половина: башня зоны — argmax `zoneTicksByTower` с тай-брейком по меньшему индексу, а
    // НЕ `attribution.tower`. Расстановка та же, что в прототипе: убивает макрофаг, замедляет
    // тучная клетка, и стоят они у разных ориентиров.
    const layout = zoneLayout();
    const child = zoneTelemetry(CHILD_ZONE_TICKS, KILLER_CHILD_ZONE_TICKS);
    const parent = zoneTelemetry(PARENT_ZONE_TICKS, KILLER_PARENT_ZONE_TICKS);
    const attribution = attribute(child, layout, testBiome);
    // Максимум смертей — у макрофага (9 из 10); карта про зону называть его не вправе.
    expect(attribution.tower).toBe('tower:macrophage');

    const params = paramsOf(
      candOf(GENE.speed, 'T_SPEED', 150),
      populationWithChild(GENE.speed, 1150),
      child,
      parent,
      attribution,
      layout,
    );
    // Тучная клетка стоит у (2, 12) — это южный канал (D148), — и её колонку читает `{sec}`: 240
    // тиков на 24 существа = 0,5 с. Атрибутированная башня дала бы «tower:macrophage»,
    // «landmark:north_channel» и 48 тиков = 0,1 с, то есть три неверных значения сразу.
    expect(params).toEqual({
      gen: 2,
      niche_name: 'niche:generic',
      delta_signed: 15,
      tower_name: 'tower:mast_cell',
      landmark: 'landmark:south_channel',
      sec: 5,
    });

    // Тай-брейк: равные тики зоны у двух башен оставляют МЕНЬШИЙ индекс (§17.2 требует вторичного
    // ключа у любого argmax). Без этого случая строгое сравнение и нестрогое неразличимы, а
    // разойдясь, дают на одном входе разную карту — то есть течь детерминизма в реплей.
    const tieChild = zoneTelemetry(CHILD_ZONE_TICKS, CHILD_ZONE_TICKS);
    const tieParent = zoneTelemetry(PARENT_ZONE_TICKS, PARENT_ZONE_TICKS);
    const tie = paramsOf(
      candOf(GENE.speed, 'T_SPEED', 150),
      populationWithChild(GENE.speed, 1150),
      tieChild,
      tieParent,
      attribute(tieChild, layout, testBiome),
      layout,
    );
    expect(tie.tower_name).toBe('tower:macrophage');
    expect(tie.landmark).toBe('landmark:north_channel');

    // Argmax берётся по телеметрии ПОТОМКА: карта объясняет его, его же `count` стоит в
    // знаменателе `{sec}` (D236), и тот же выбор делает канон C6 для `burrow`. Здесь argmax
    // родителя указывает на другую башню — 900 тиков у макрофага против 340 у тучной клетки, — и
    // родительское прочтение напечатало бы макрофага, северный канал и 890 тиков = 1,9 с.
    const otherParent = zoneTelemetry(PARENT_ZONE_TICKS, 900);
    const byChild = paramsOf(
      candOf(GENE.speed, 'T_SPEED', 150),
      populationWithChild(GENE.speed, 1150),
      child,
      otherParent,
      attribution,
      layout,
    );
    expect(byChild.tower_name).toBe('tower:mast_cell');
    expect(byChild.landmark).toBe('landmark:south_channel');
    expect(byChild.sec).toBe(5);
  });

  it('Шаблоны: отрицательная дельта уходит со знаком, а не по модулю (D238, D81)', () => {
    const layout = testLayout();
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const attribution = attribute(child, layout, testBiome);

    // Линия замедлилась: дельта −150 ‰ — это −15 п. п., и знак несёт само число (`signDisplay`
    // слоя текста печатает тот знак, который пришёл, а не придумывает его). Модуль напечатал бы
    // «+15 п. п.» — ту же карту наоборот, и ни один тест долей его бы не заметил: доли
    // телеметрии неотрицательны по построению.
    const speed = paramsOf(
      candOf(GENE.speed, 'T_SPEED', -150),
      populationWithChild(GENE.speed, 850),
      child,
      parent,
      attribution,
      layout,
    );
    expect(speed.delta_signed).toBe(-15);

    // Ровная отрицательная половина — единственное место, где норма D81 («половина всегда к +∞»)
    // расходится с округлением от нуля: −0,5 п. п. уходит в 0, а не в −1. Модуль дал бы +1.
    const hp = paramsOf(
      candOf(GENE.hp, 'T_HP', -5),
      populationWithChild(GENE.hp, 995),
      child,
      parent,
      attribution,
      layout,
    );
    expect(hp.delta_signed).toBe(0);

    // Стойкость: дельта −200 ‰ = −20 п. п. при значении гена 100 ‰ = 10 %. Знак есть у дельты и
    // нет у значения — значит модуль ловится именно на дельте, а не на общем переводе единиц.
    const resist = paramsOf(
      candOf(GENE.resist_kinetic, 'T_RESIST', -200),
      populationWithChild(GENE.resist_kinetic, 100),
      child,
      parent,
      attribution,
      layout,
    );
    expect(resist.delta_signed).toBe(-20);
    expect(resist.value_pct).toBe(10);
  });

  it('Шаблоны: {leak_share} считается от утечек даже при определённой башне (D241)', () => {
    // Штатный случай: положительны оба массива. Смерти дают 9 из 10 = 900 ‰, утечки — 3 из 6 =
    // 500 ‰, и это РАЗНЫЕ числа: шаблон выбирается геном, а не атрибуцией, поэтому карта гена
    // `path_preference` обязана напечатать долю утечек под словом «утекало».
    //
    // Нулевой элемент массива утечек здесь НЕ нулевой: знаменатель — сумма ВСЕГО массива (D231), и
    // на `[0, …]` пропуск первого слагаемого был бы ненаблюдаем. Тег 0 при этом не тег входа, то
    // есть маршрутом не становится (D233, D234) — но из знаменателя не выпадает.
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    child.deathsByTower.set([9, 1, 0, 0]);
    child.leakByRoute.set([2, 1, 3, 0]);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);
    expect(attribution.tower).toBe('tower:macrophage');
    expect(attribution.route).toBe(2);
    expect(attribution.share).toBe(900);

    const gene = GENE.path_preference;
    const params = paramsOf(
      candOf(gene, 'T_ROUTE', -300),
      populationWithChild(gene, -300),
      child,
      cardTelemetry(PARENT_ZONE_TICKS),
      attribution,
      layout,
    );

    // 3 утечки из 6 = 500 ‰ = 50 % (D231, D127).
    expect(params).toEqual({
      gen: 2,
      niche_name: 'niche:generic',
      route_name: 'landmark:south_channel',
      leak_share: 50,
    });
  });

  it('Шаблоны: {route_name} — единственный ориентир вида route на этом теге (D233)', () => {
    // Соответствие выводится из геометрии: на `bloodstream` тег 1 — `north_channel`, тег 2 —
    // `south_channel`; теги входов ровно эти два (§5.4).
    expect(routeLandmark(testBiome, 1)).toBe('north_channel');
    expect(routeLandmark(testBiome, 2)).toBe('south_channel');
    // Тег 0 покрыт ориентирами вида `choke`, но ни одним вида `route`: запасного имени нет.
    expect(() => routeLandmark(testBiome, 0)).toThrow(/route/);
    expect(() => routeLandmark(testBiome, 3)).toThrow(/route/);
  });

  it('Шаблоны: loadContent падает, когда тегу входа не отвечает ровно один ориентир route (D233)', () => {
    // Вид `north_channel` подменён на `choke` — ориентира маршрута для тега 1 не осталось.
    const withoutRoute = bloodstreamJson.landmarks.map((l, i) => (i === 0 ? { ...l, kind: 'choke' } : l));
    expect(() => contentWithLandmarks(withoutRoute)).toThrow(/route/);

    // Второй ориентир вида `route`, целиком лежащий на теге 1 (ряд 1 — полоса тега 1): их стало
    // два, и соответствие перестало быть однозначным.
    const twice = [
      ...bloodstreamJson.landmarks,
      { id: 'north_channel_2', kind: 'route', cells: [{ x0: 1, y0: 1, x1: 5, y1: 1 }] },
    ];
    expect(() => contentWithLandmarks(twice)).toThrow(/route/);

    // Проверяется тег КАЖДОГО входа, а не только первого: у южного входа (0, 13) тег 2, и снятый
    // вид `route` у `south_channel` роняет загрузку ровно так же. Незакрытый тег входа снял бы у
    // `{route_name}` отказ при загрузке и уронил бы забег уже на построении карты.
    const withoutSouthRoute = bloodstreamJson.landmarks.map((l) =>
      l.id === 'south_channel' ? { ...l, kind: 'choke' } : l,
    );
    expect(() => contentWithLandmarks(withoutSouthRoute)).toThrow(/route/);

    // Симметрично и «их два» на теге 2: второй маршрутный ориентир целиком на ряду 12 — полосе
    // тега 2 (§24.3, `routeTagRules`).
    const twiceSouth = [
      ...bloodstreamJson.landmarks,
      { id: 'south_channel_2', kind: 'route', cells: [{ x0: 1, y0: 12, x1: 5, y1: 12 }] },
    ];
    expect(() => contentWithLandmarks(twiceSouth)).toThrow(/route/);

    // Граница прямоугольника по X — такая же клетка правила, как остальные: ориентир вида `route`,
    // у которого ПОСЛЕДНИЙ столбец лежит на чужом теге, тегу не отвечает и маршрутом не
    // становится. Полосы биома идут рядами во всю ширину, поэтому чужой тег правому столбцу даёт
    // добавленное правило «столбец 23 — тег 3»; ориентиры самого биома его не задевают (их клетки
    // кончаются на столбце 22). Пропущенный правый столбец сделал бы `north_channel_edge` вторым
    // ответом на тег 1 — и `{route_name}` назвал бы игроку не тот маршрут.
    const columnRules = [...bloodstreamJson.routeTagRules, { tag: 3, cols: [23, 23] }];
    const overhang = [
      ...bloodstreamJson.landmarks,
      { id: 'north_channel_edge', kind: 'route', cells: [{ x0: 1, y0: 1, x1: 23, y1: 1 }] },
    ];
    expect(() => contentWithLandmarks(overhang, columnRules)).not.toThrow();
    expect(routeLandmark(contentWithLandmarks(overhang, columnRules).biomes[TEST_BIOME], 1)).toBe('north_channel');

    // Ориентир вида `route` без прямоугольников тега не несёт: пустое «все клетки» объявило бы его
    // ответом на ЛЮБОЙ тег сразу — загрузка тега 1 упала бы ложным «их два», а в биоме без других
    // маршрутных ориентиров `{route_name}` получил бы имя, ни одной клеткой не подкреплённое.
    const phantom = [...bloodstreamJson.landmarks, { id: 'phantom_route', kind: 'route', cells: [] }];
    expect(() => contentWithLandmarks(phantom)).not.toThrow();
    // И на теге, где маршрутного ориентира нет вовсе, пустой не становится ответом: отказ, а не
    // `phantom_route`.
    expect(() => routeLandmark(contentWithLandmarks(phantom).biomes[TEST_BIOME], 3)).toThrow(/route/);

    // Данные пакета проверку проходят: без этого предыдущие ожидания ничего не значат.
    expect(() => contentWithLandmarks(bloodstreamJson.landmarks)).not.toThrow();
  });

  it('Шаблоны: T_HP берёт попадания, а T_GROUP — размер группы и перевыборы цели', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    // `{survive_share}` = `hitByTowerSurvived[t] / hitsByTower[t]` — попадания, а не выстрелы
    // (C6): 3 из 4 = 750 ‰ = 75 %.
    const hp = paramsOf(
      candOf(GENE.hp, 'T_HP', 300),
      populationWithChild(GENE.hp, 1300),
      child,
      parent,
      attribution,
      layout,
    );
    expect(hp).toEqual({
      gen: 2,
      niche_name: 'niche:generic',
      delta_signed: 30,
      survive_share: 75,
      tower_name: 'tower:macrophage',
    });

    // Нулевой знаменатель доли печатается НУЛЁМ, а не сотней (D231, §17.2: `trunc` на нуле не
    // определён, и ветка возвращает 0). Вход синтетический: в живом конвейере он недостижим —
    // `hitsByTower[t]++` и `state.killerTower[slot] = t` стоят в одной итерации `fire()`
    // (`src/sim/step.ts`), то есть у башни, названной атрибуцией, попадание есть всегда. Кламп от
    // этого не лишний, а тест его и держит: разведи `step.ts` эти два счётчика — и карта сказала
    // бы «100 % попаданий от макрофага она пережила» про башню, которая не попала ни разу, то есть
    // соврала бы против столпа P-B.
    const withoutHits = cardTelemetry(CHILD_ZONE_TICKS);
    withoutHits.hitsByTower[0] = 0;
    const noHits = paramsOf(
      candOf(GENE.hp, 'T_HP', 300),
      populationWithChild(GENE.hp, 1300),
      withoutHits,
      parent,
      attribute(withoutHits, layout, testBiome),
      layout,
    );
    expect(noHits.survive_share).toBe(0);

    // `group_size` — целочисленный ген (`scale = 1`), и печатается как есть, без процентов (D238).
    const group = paramsOf(
      candOf(GENE.group_size, 'T_GROUP', 2),
      populationWithChild(GENE.group_size, 4),
      child,
      parent,
      attribution,
      layout,
    );
    expect(group).toEqual({
      gen: 2,
      niche_name: 'niche:generic',
      n: 4,
      // Башня переключений цели — argmax `retargetsByTower` (D246): у оснастки он стоит в слоте 0,
      // и с башней атрибуции здесь совпадает. Расхождение двух правил держит отдельный тест.
      tower_name: 'tower:macrophage',
      retargets: 7,
    });
  });

  it('Шаблоны: T_GROUP называет башню максимума переключений цели, а не атрибутированную (D246)', () => {
    const layout = testLayout();
    const group = candOf(GENE.group_size, 'T_GROUP', 2);
    const population = populationWithChild(GENE.group_size, 4);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);

    // Числа — запись 15 элиты фикстуры `buildExplainInput(12345)` из замера D246: смерти 3/13/5
    // отдают атрибуцию нейтрофилу, а переключений у него 7 при максимуме 21 у комплемента. Карта
    // обязана назвать комплемент и его 21; атрибутированная башня дала бы нейтрофила и 7, то есть
    // не ту башню и число втрое меньше.
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    child.deathsByTower.set([3, 13, 5, 0]);
    child.retargetsByTower.set([15, 7, 21, 0]);
    const attribution = attribute(child, layout, testBiome);
    expect(attribution.tower).toBe('tower:neutrophil');

    const params = paramsOf(group, population, child, parent, attribution, layout);
    expect(params.tower_name).toBe('tower:complement');
    expect(params.retargets).toBe(21);

    // Имя и число — об ОДНОЙ башне: §8.14 читается «переключений цели у {tower_name}: {retargets}»,
    // и разведи их по двум правилам — карта назовёт одну башню и напечатает колонку другой.
    for (let i = 0; i < layout.towers.length; i++) {
      if (layout.towers[i].type !== params.tower_name) continue;
      expect(child.retargetsByTower[i]).toBe(params.retargets);
    }

    // Тай-брейк: равные переключения у двух башен оставляют МЕНЬШИЙ индекс (§17.2 требует
    // вторичного ключа у любого argmax). Без этого случая строгое сравнение и нестрогое
    // неразличимы, а разойдясь, дают на одном входе разную карту — течь детерминизма в реплей.
    const tied = cardTelemetry(CHILD_ZONE_TICKS);
    tied.deathsByTower.set([0, 0, 9, 0]);
    tied.retargetsByTower.set([21, 21, 0, 0]);
    const tiedParams = paramsOf(group, population, tied, parent, attribute(tied, layout, testBiome), layout);
    expect(tiedParams.tower_name).toBe('tower:macrophage');
    expect(tiedParams.retargets).toBe(21);

    // Нулевой массив башни не даёт: argmax по нулям вернул бы слот 0 — башню, которая цель не
    // переключала ни разу, — и карта напечатала бы «переключений цели у макрофага: 0». Смерти при
    // этом есть, то есть атрибуция башню называет: ворота у `T_GROUP` теперь СВОИ (D246).
    const noRetargets = cardTelemetry(CHILD_ZONE_TICKS);
    noRetargets.retargetsByTower.fill(0);
    const deathsOnly = attribute(noRetargets, layout, testBiome);
    expect(deathsOnly.tower).toBe('tower:macrophage');
    expect(() => paramsOf(group, population, noRetargets, parent, deathsOnly, layout)).toThrow(/D246/);

    // И наоборот: смертей нет вовсе — карта группы всё равно печатается, потому что переключения
    // цели есть. Прежнее правило требовало башню атрибуции и уронило бы вызов.
    const noDeaths = cardTelemetry(CHILD_ZONE_TICKS);
    noDeaths.deathsByTower.fill(0);
    noDeaths.retargetsByTower.set([0, 0, 21, 0]);
    const withoutTower = attribute(noDeaths, layout, testBiome);
    expect(withoutTower.tower).toBeUndefined();
    expect(paramsOf(group, population, noDeaths, parent, withoutTower, layout).tower_name).toBe('tower:complement');
  });

  it('Шаблоны: T_CONSOLIDATE несёт поколение, имя линии и имя гена', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const layout = testLayout();
    const params = paramsOf(
      candOf(GENE.resist_kinetic, 'T_CONSOLIDATE', 0),
      uniformPopulation(wildTypeGenome(testContent)),
      child,
      cardTelemetry(PARENT_ZONE_TICKS),
      attribute(child, layout, testBiome),
      layout,
    );

    // Линия из одних диких типов имени не получает — отклонение центроида ниже порога D115.
    expect(params).toEqual({ gen: 2, niche_name: 'niche:generic', gene_name: 'gene:resist_kinetic' });
  });

  it('Шаблоны: плейсхолдер без данных роняет buildParams, а не печатает ноль (D234)', () => {
    const layout = testLayout();
    const parent = cardTelemetry(PARENT_ZONE_TICKS);

    // Смертей нет — башни в атрибуции нет, и `T_RESIST` заполнить нечем: «{death_share}% смертей
    // были от {tower_name}» про группу, которую башня не видела, — ложь против столпа P-B.
    const noDeaths = cardTelemetry(CHILD_ZONE_TICKS);
    noDeaths.deathsByTower.set([0, 0, 0, 0]);
    const withoutTower = attribute(noDeaths, layout, testBiome);
    expect(withoutTower.tower).toBeUndefined();
    expect(() =>
      paramsOf(
        candOf(GENE.resist_oxidative, 'T_RESIST', 200),
        populationWithChild(GENE.resist_oxidative, 200),
        noDeaths,
        parent,
        withoutTower,
        layout,
      ),
    ).toThrow(/D234/);

    // Утечек нет — маршрута нет, и `T_ROUTE` не заполняется по той же причине.
    const noLeaks = cardTelemetry(CHILD_ZONE_TICKS);
    noLeaks.leakByRoute.set([0, 0, 0, 0]);
    expect(() =>
      paramsOf(
        candOf(GENE.path_preference, 'T_ROUTE', 300),
        populationWithChild(GENE.path_preference, 300),
        noLeaks,
        parent,
        attribute(noLeaks, layout, testBiome),
        layout,
      ),
    ).toThrow(/D234/);

    // `T_CHOKE` в фазе 0 недостижим ровно так же: `chokeWaitTicksByLandmark` тождественно нулевой
    // (пункт 42), и argmax по нулям ориентира не даёт.
    const noWait = cardTelemetry(CHILD_ZONE_TICKS);
    noWait.chokeWaitTicksByLandmark.fill(0);
    expect(() =>
      paramsOf(
        candOf(GENE.choke_pause, 'T_CHOKE', 500),
        populationWithChild(GENE.choke_pause, 500),
        noWait,
        parent,
        attribute(noWait, layout, testBiome),
        layout,
      ),
    ).toThrow(/D234/);

    // Нулевой `zoneTicksByTower` не даёт башни зоны: argmax по нулям вернул бы слот 0 — башню, под
    // которой линия не провела ни тика, — и карта назвала бы игроку чужую зону, а `{sec}` к ней
    // напечатал бы ноль. Шаблон, которому башни не нашлось, не выбирается (D234 в редакции D242).
    const noZone = cardTelemetry(CHILD_ZONE_TICKS);
    noZone.zoneTicksByTower.fill(0);
    expect(() =>
      paramsOf(
        candOf(GENE.speed, 'T_SPEED', 150),
        populationWithChild(GENE.speed, 1150),
        noZone,
        parent,
        attribute(noZone, layout, testBiome),
        layout,
      ),
    ).toThrow(/D234/);

    // Та же порода отказа у знаменателя `{sec}`: группа из нуля существ секунд не определяет
    // (D236). Без явной проверки деление на ноль дало бы `max(1, …)` = 1, то есть карта напечатала
    // бы «на 0,1 с быстрее» про группу, которой не было.
    const noCount = cardTelemetry(CHILD_ZONE_TICKS);
    noCount.count = 0;
    expect(() =>
      paramsOf(
        candOf(GENE.speed, 'T_SPEED', 150),
        populationWithChild(GENE.speed, 1150),
        noCount,
        parent,
        attribute(noCount, layout, testBiome),
        layout,
      ),
    ).toThrow(/D236/);
  });

  it('Шаблоны: шаблон, который фаза 0 не наполняет, роняет buildParams явной ошибкой', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);

    // Восемь шаблонов из пятнадцати в фазе 0 не наполняются: четыре ждут T-1.9, три — T-2.6,
    // `T_CHAMPION` — D149. Тихий пустой набор превратил бы это в карту без текста. Перечислены все
    // восемь: список короче своего же счёта оставлял бы часть из них непроверенной.
    for (const template of [
      'T_STAT',
      'T_ARMOR',
      'T_RESIST_SIGNAL',
      'T_FEAR',
      'T_BEHAVIOR_NEW',
      'T_BEHAVIOR_MORE',
      'T_DECOY',
      'T_CHAMPION',
    ]) {
      expect(() =>
        paramsOf(
          candOf(GENE.speed, template, 100),
          populationWithChild(GENE.speed, 1100),
          child,
          parent,
          attribution,
          layout,
        ),
      ).toThrow(/фаз/);
    }

    // Шаблона, которого нет в таблице §8.14, не существует вовсе.
    expect(() =>
      paramsOf(
        candOf(GENE.speed, 'T_NO_SUCH', 100),
        populationWithChild(GENE.speed, 1100),
        child,
        parent,
        attribution,
        layout,
      ),
    ).toThrow(/T_NO_SUCH/);
  });

  it('Шаблоны: {attribution} ядро не собирает никогда, а его шаблоны падают (D248)', () => {
    const child = cardTelemetry(CHILD_ZONE_TICKS);
    const parent = cardTelemetry(PARENT_ZONE_TICKS);
    const layout = testLayout();
    const attribution = attribute(child, layout, testBiome);

    // `{attribution}` — последний фразовый плейсхолдер: его варианты канон C6 расписывает по генам
    // фаз 1 и 2 (`regen`, `size`, `swarm`, `camouflage`, `burrow`), то есть это заготовка ТЕКСТА
    // будущей строки, а не значение, которое кто-то собирает. Собранная фраза в значении ключа
    // запрещена §14.6, пара id в одном значении — D128. Разложить его на отдельные плейсхолдеры
    // обязаны T-1.9 (`T_STAT`) и T-2.6 (`T_BEHAVIOR_MORE`), и до тех пор оба шаблона падают.
    for (const template of ['T_STAT', 'T_BEHAVIOR_MORE']) {
      expect([...TEMPLATE_PLACEHOLDERS[template]], template).toContain('attribution');
      expect(
        () =>
          paramsOf(
            candOf(GENE.speed, template, 100),
            populationWithChild(GENE.speed, 1100),
            child,
            parent,
            attribution,
            layout,
          ),
        template,
      ).toThrow(/фаз/);
    }

    // И ни одна карта, которую фаза 0 ВЫПУСКАЕТ, значения `attribution` не несёт: запрет — на
    // сборку, а не на конкретные две ветки `switch`. Проверяются все семь наполняемых шаблонов
    // разом, потому что «падает на двух» и «не собирает нигде» — разные утверждения.
    for (const [name] of PROTO_TEMPLATES) {
      const gene = GENE[name];
      const template = pickTemplate(testContent, gene, NO_BEHAVIOR_SEEN);
      const params = paramsOf(
        candOf(gene, template, 200),
        populationWithChild(gene, 200),
        child,
        parent,
        attribution,
        layout,
      );
      expect(sortedKeys(params), template).not.toContain('attribution');
    }
    const consolidation = paramsOf(
      candOf(GENE.speed, 'T_CONSOLIDATE', 0),
      populationWithChild(GENE.speed, 1000),
      child,
      parent,
      attribution,
      layout,
    );
    expect(sortedKeys(consolidation)).not.toContain('attribution');
  });
});

// ── T-0.4.4 · `explain`: три карты, закрепление, снапшоты ─────────────────────────────────────

/**
 * Карт на поколение ровно три — контракт C6 и вход `composeWave` (§8.14, D227): укороченный массив
 * запрещён решением, поэтому число выписано именем, а не подразумевается длиной ожидания.
 */
const CARDS_PER_GENERATION = 3;

/**
 * Эталон трёх карт фикстуры, посчитанный ЗДЕСЬ по псевдокоду §8.17 и D231, а не снятый с кода.
 *
 * Снапшот сам себя не удостоверяет: он фиксирует то, что вернула функция, и первый же прогон
 * объявит правильным любой её ответ. Поэтому рядом со снапшотом стоят числа, выведенные из
 * документов при помощи распечатки входа (гены, приросты и ниши элиты — свойства фикстуры T-0.4.2,
 * а не этой карточки). Вывод выполнен заново после D332 и D334: фикстура собрана настоящим
 * конвейером, а амплитуда мутаций и темп выпуска двигают и популяцию, и оценки, поэтому прежние
 * числа (карты `w2-e0`, `w2-e2`, `w2-e10`) к новой фикстуре не относятся:
 *
 * - доли ниш после отбора (`p_c` в промилле, C6): элита фикстуры лежит в нишах
 *   `0,0,0,0,0,0,0,0,1,1,2,2,3,3,3,1`, то есть 8 мест у ниши 0, 3 у ниши 1, 2 у ниши 2 и 3 у ниши 3;
 *   `8 × 1000 / 16` = 500 ‰, `3 × 1000 / 16` = 187 ‰, `2 × 1000 / 16` = 125 ‰ (деление усечением,
 *   §17.2);
 * - `score = trunc(trunc(gain × p_c / 1000) × (behavior ? 15 : 10) / 10)`: у элиты 0 (`path_preference`,
 *   `gain` = 2193, ниша 0) — `trunc(2193 × 500 / 1000)` = 1096 и `trunc(1096 × 15 / 10)` = 1644; у элиты 14
 *   (`resist_kinetic`, `gain` = 100, ниша 3) — `trunc(100 × 187 / 1000)` = 18;
 * - `must` — первый по порядку сортировки поведенческий ген с `gain > 300`: это элита 0, она же и
 *   первая по `score`;
 * - дальше правило «≤ 1 карта на ген, ≤ 1 на нишу» снимает всё, что идёт в нише 0 (её занимает
 *   `must`) и по гену `path_preference`: `path_preference` и `hp` элит 1 и 2, `group_size` элит 4, 6 и 7;
 * - **все кандидаты по гену `speed` выпадают до сортировки** (D234): `zoneTicksByTower` фикстуры
 *   нулевой во всех 64 записях, а `T_SPEED` требует башню зоны — «шаблон, который требует
 *   плейсхолдер без данных, не выбирается». Тем же правилом выпадает `choke_pause` элиты 11: `T_CHOKE`
 *   требует положительного `chokeWaitTicksByLandmark`, а он нулевой везде. Без этих ворот `speed`
 *   элиты 8 (`score` 56) обогнал бы стойкость, а `buildParams` уронил бы `explain`: башни зоны нет;
 * - вторую карту берёт самый ранний из кандидатов с `score` = 18: ключ сортировки — `score`, затем
 *   индекс гена, затем слот потомка (§8.17), и из восемнадцатых наименьший ген — `resist_kinetic`
 *   (2) элиты 14 (слот 63, ниша 3). Стойкость к ферментам (ген 4) элит 12–14 уже не проходит —
 *   ниша 3 названа, — а стойкость к кинетике элит 10 и 11 (`score` 12) — ген 2 назван;
 * - кандидатов больше нет, значит третью карту добирает `consolidation` (D125, D227): лучший по
 *   `value` элит НЕИСПОЛЬЗОВАННОЙ ниши — элита 8 (`value` 3432, ниша 1; ниши 0 и 3 уже названы, а
 *   элита упорядочена по убыванию оценки, D31), и в нём ген с максимальным `|v − d| / range` среди
 *   генов вне `usedGene`: `speed`, у которого `|1219 − 1000| / 1400` = 156 ‰ при нуле у всех
 *   остальных двадцати одного;
 * - `id` карты — `w{wave}-e{eliteIndex}` целевой волны `w + 1` = 2 (D26, D228).
 */
const FIXTURE_CARD_IDS: readonly string[] = ['w2-e0', 'w2-e14', 'w2-e8'];

/** Шаблоны тех же трёх карт: ген карты выбирает шаблон, а не атрибуция (C6 «Выбор шаблона»). */
const FIXTURE_CARD_TEMPLATES: readonly string[] = ['T_ROUTE', 'T_RESIST', 'T_CONSOLIDATE'];

/** Гены тех же трёх карт в том же порядке (§7.2: 6 — `path_preference`, 2 — `resist_kinetic`, 0 — `speed`). */
const FIXTURE_CARD_GENES: readonly GeneName[] = ['path_preference', 'resist_kinetic', 'speed'];

/** Ниши тех же трёх карт: правило «≤ 1 карта на нишу» делает их попарно разными (§8.14). */
const FIXTURE_CARD_NICHES: readonly number[] = [0, 3, 1];

/** Приспособленность лучшего элита синтетического входа; шаг между соседними слотами — 10. */
const TOP_FITNESS = 1000,
  FITNESS_STEP = 10;

/** Приспособленность потомка-кандидата: прирост над родителем из слота 0 — ровно 200 (§8.14). */
const CHILD_FITNESS = 1200;

/** Ниш в синтетическом входе — четыре, как на «Вспышке» (D201): ниша 0 у кандидата, 1–3 у элиты. */
const SYNTH_NICHE_COUNT = 4;

/** Второй слот потомка синтетического входа: два кандидата — два слота 16–63 (§8.3). */
const SECOND_CHILD_SLOT = 17;

/** Второй слот родителя: `parentIndex` указывает только в элиту прошлого отбора 0–15 (§8.3). */
const SECOND_PARENT_SLOT = 1;

/** Прирост кандидата с меньшим приростом: он обязан остаться ниже первого по `score`. */
const LOWER_CHILD_FITNESS = 1100;

/** Значение `hp` потомка в единицах хранения: дикий тип 1000, сдвиг вверх на 200 (§7.2). */
const RAISED_HP = 1200;

/** Значение `speed` потомка в единицах хранения: дикий тип 1000, сдвиг вверх на 100 (§7.2). */
const RAISED_SPEED = 1100;

/**
 * Вход `explain`, собранный руками: четыре из семи параметров функции, остальные три —
 * `testContent`, арсенал §6.2 и целевая волна — одни на все синтетические случаи.
 */
interface SyntheticInput {
  population: Population;
  fitness: Fitness[];
  elite: Int16Array;
  layout: Layout;
}

/** Потомок синтетического входа: одна строка журнала мутаций и одна запись `Fitness`. */
interface CandidateSpec {
  /** Слот потомка 16–63; порядок массива — порядок элиты, то есть будущий `eliteIndex`. */
  child: number;
  /** Слот родителя 0–15 (`Population.parentIndex`). */
  parent: number;
  /** Индекс сдвинутого гена — единственная запись строки `mutatedGenes`. */
  gene: number;
  /** Значение того же гена у потомка в единицах хранения: разность с родителем и есть `delta`. */
  storage: number;
  /** Ниша потомка: правило «≤ 1 карта на нишу» читает её. */
  niche: number;
  /** Приспособленность потомка; `gain` — разность с приспособленностью родителя. */
  value: number;
  /** Телеметрия потомка: из неё считаются атрибуция и плейсхолдеры. */
  telemetry: GroupTelemetry;
}

/** Запись `Fitness` с данным значением и телеметрией: карты читают из неё только эти два поля. */
function fitnessOf(value: number, telemetry: GroupTelemetry): Fitness {
  return { value, coreDamage: 0, progress: 0, lifetime: 0, absorbed: 0, penalty: 0, telemetry };
}

/**
 * Синтетический вход `explain`: перечисленные потомки становятся кандидатами, остальные места
 * элиты занимают дикие типы прошлого отбора (`parentIndex = −1`, объяснять нечего).
 *
 * Приспособленность убывает по слоту (`1000 − 10 × slot`), поэтому «лучший по `value` элит»
 * закрепления — это элит с наименьшим слотом среди подходящих, и проверять его можно числом, а не
 * перебором. Ниши мест-заполнителей идут по кругу `1 + slot mod 3`: ниша 0 остаётся кандидатам,
 * чтобы карта закрепления не могла взять её случайно.
 */
function syntheticInput(candidates: readonly CandidateSpec[]): SyntheticInput {
  const population = uniformPopulation(wildTypeGenome(testContent));
  const fitness = new Array<Fitness>(POPULATION_SIZE);
  for (let slot = 0; slot < POPULATION_SIZE; slot++) {
    fitness[slot] = fitnessOf(TOP_FITNESS - slot * FITNESS_STEP, cardTelemetry(PARENT_ZONE_TICKS));
  }

  const elite = new Int16Array(ELITE_COUNT);
  for (let e = candidates.length; e < ELITE_COUNT; e++) {
    const slot = e - candidates.length;
    elite[e] = slot;
    population.niches[slot] = 1 + (slot % (SYNTH_NICHE_COUNT - 1));
    nudgeFiller(population, slot);
  }
  const wild = wildTypeGenome(testContent);
  for (let i = 0; i < candidates.length; i++) {
    const spec = candidates[i];
    elite[i] = spec.child;
    population.parentIndex[spec.child] = spec.parent;
    population.mutatedGenes[spec.child * MUTATED_STRIDE] = spec.gene;
    // Изменённый ген отсчитывается от родителя: родитель-заполнитель сдвинут `nudgeFiller`, и
    // дельта кандидата (разность с родителем) обязана остаться той, что задал тест, — в том числе
    // нулевой (D271).
    const parentShift = population.genomes[spec.parent * GENE_COUNT + spec.gene] - wild[spec.gene];
    population.genomes[spec.child * GENE_COUNT + spec.gene] = spec.storage + parentShift;
    population.niches[spec.child] = spec.niche;
    fitness[spec.child] = fitnessOf(spec.value, spec.telemetry);
  }
  return { population, fitness, elite, layout: testLayout() };
}

/** Единственный кандидат входа: потомок с поднятым `hp` — шаблон `T_HP`, ниша 0 (§8.14). */
function singleCandidate(): CandidateSpec {
  return {
    child: CHILD_SLOT,
    parent: PARENT_SLOT,
    gene: GENE.hp,
    storage: RAISED_HP,
    niche: 0,
    value: CHILD_FITNESS,
    telemetry: cardTelemetry(0),
  };
}

/** Слот элиты, чей геном поднят под карту закрепления: второе место элиты после кандидата. */
const CONSOLIDATED_SLOT = 1;

/**
 * Вход, где кандидат один, а второй элит закрепления поднят по `resist_oxidative` до максимума.
 *
 * Поднятый ген у слота 1 несущий: закрепление берёт ген с максимальным `|v − d| / range` среди
 * неиспользованных (D227), и у дикого типа все отклонения нулевые — тогда правило вырождается в
 * «меньший индекс» и подмену argmax на первый попавшийся ген было бы не поймать.
 */
function oneCandidateInput(): SyntheticInput {
  const input = syntheticInput([singleCandidate()]);
  input.population.genomes.set(wildAtMax(GENE.resist_oxidative), CONSOLIDATED_SLOT * GENE_COUNT);
  return input;
}

/**
 * Тот же вход, но ген кандидата НЕ сдвинулся: `hp` потомка равен родительскому дикому типу.
 *
 * Строка журнала мутаций при этом на месте — так и пишет `mutateInto`, которому кламп границы и
 * починка D203 возвращают ген уже после розыгрыша (D271). Отличие от `oneCandidateInput` ровно
 * одно, и это значение гена: всё прочее — тот же кандидат, та же телеметрия, тот же элит.
 */
function unmovedCandidateInput(): SyntheticInput {
  const wild = wildTypeGenome(testContent);
  const input = syntheticInput([{ ...singleCandidate(), storage: wild[GENE.hp] }]);
  input.population.genomes.set(wildAtMax(GENE.resist_oxidative), CONSOLIDATED_SLOT * GENE_COUNT);
  return input;
}

/**
 * Вход, где закреплять уже нечем: два элита одной ниши и ни одного кандидата.
 *
 * `uniformPopulation` оставляет всю разметку в нише 0, поэтому после первой карты неиспользованных
 * ниш не остаётся, после второй — не остаётся и элит. Третьей карте взяться неоткуда, и по D227 это
 * явная ошибка, а не массив из двух карт.
 */
function exhaustedInput(): SyntheticInput {
  const population = uniformPopulation(wildTypeGenome(testContent));
  nudgeFiller(population, 0);
  nudgeFiller(population, 1);
  const fitness = new Array<Fitness>(POPULATION_SIZE);
  for (let slot = 0; slot < POPULATION_SIZE; slot++) {
    fitness[slot] = fitnessOf(TOP_FITNESS - slot * FITNESS_STEP, cardTelemetry(0));
  }
  return { population, fitness, elite: new Int16Array([0, 1]), layout: testLayout() };
}

// ── Входы, на которых правила отбора §8.14 расходятся между собой ────────────────────────────

/**
 * Ниша кандидатов синтетического входа — нулевая: места-заполнители идут по нишам 1–3.
 *
 * Названа именем потому, что на ней держатся обе арифметики долей: одинокая ниша 0 даёт `p_c` =
 * `1 × 1000 / 16` = 62 ‰, а населённая — 375 ‰, и на паре 62/375 видно, длиной ЧЕГО делится доля.
 */
const CANDIDATE_NICHE = 0;

/**
 * Ниши мест-заполнителей: `syntheticInput` раздаёт их по кругу `1 + slot mod 3`.
 *
 * Кандидат, вставший в такую нишу, делает её населённой — шесть мест элиты из шестнадцати, то есть
 * `p_c` = `6 × 1000 / 16` = 375 ‰ против 62 ‰ у одинокой нулевой. На этой паре и держится вся
 * арифметика долей блока.
 */
const FILLER_NICHE_A = 1,
  FILLER_NICHE_B = 2,
  FILLER_NICHE_C = 3;

/**
 * Приспособленность второго родителя (слот 1): ряд `syntheticInput` — `1000 − 10 × slot`.
 *
 * Выписана именем потому, что `gain` считается от приспособленности ЕГО родителя, и кандидат со
 * вторым родителем при том же значении получает прирост на десять меньше.
 */
const SECOND_PARENT_FITNESS = TOP_FITNESS - FITNESS_STEP;

/** Прирост поведенческого кандидата ВЫШЕ порога `gain > 300` (§8.14): правило обязано сработать. */
const BEHAVIOR_GAIN_OVER = 301;

/** Он же РОВНО на пороге: сравнение строгое, и 300 карты не даёт (§8.14). */
const BEHAVIOR_GAIN_EDGE = 300;

/**
 * Прирост статистического кандидата, чей `score` выше поведенческого при любом множителе.
 *
 * В одной нише с поведенческим (`p_c` = `2 × 1000 / 16` = 125 ‰) счёт таков:
 * `trunc(trunc(301 × 125 / 1000) × 15 / 10)` = 55 у поведенческого против
 * `trunc(500 × 125 / 1000)` = 62 у статистического. Правило «поведенческий ген с `gain > 300`
 * обязан войти» — единственное, что ставит карту маршрута первой.
 */
const PLAIN_GAIN_HIGH = 500;

/**
 * Пара приростов, на которой порядок карт задаёт ТОЛЬКО множитель 1,5 (§8.14, C6).
 *
 * Ниши обоих кандидатов населены одинаково (по шесть мест элиты из шестнадцати, `p_c` = 375 ‰),
 * поэтому `score` различают лишь прирост и множитель: `trunc(200 × 375 / 1000)` = 75 и
 * `trunc(75 × 15 / 10)` = 112 у поведенческого против `trunc(250 × 375 / 1000)` = 93 у
 * статистического. С множителем 10/10 поведенческий даёт 75 и уходит вторым. Порог `must` оба
 * прироста проходят снизу — правило трёх карт здесь молчит.
 */
const WEIGHTED_BEHAVIOR_GAIN = 200,
  WEIGHTED_PLAIN_GAIN = 250;

/**
 * Пара приростов, на которой порядок карт задаёт ТОЛЬКО знаменатель доли ниши (C6: «популяция
 * ПОСЛЕ отбора»).
 *
 * Ниша 0 занимает одно место элиты, ниша 1 — шесть. При знаменателе 16 доли равны 62 ‰ и 375 ‰:
 * `trunc(6100 × 62 / 1000)` = 378 против `trunc(1000 × 375 / 1000)` = 375, и первой идёт карта
 * одинокой ниши. При знаменателе 64, то есть при доле от всей оценённой популяции, те же доли
 * становятся 15 ‰ и 93 ‰: `trunc(6100 × 15 / 1000)` = 91 против `trunc(1000 × 93 / 1000)` = 93 —
 * и порядок карт переворачивается.
 */
const LONELY_NICHE_GAIN = 6100,
  CROWDED_NICHE_GAIN = 1000;

/**
 * Прирост, дающий тот же `score`, что и `CROWDED_NICHE_GAIN` при доле 375 ‰:
 * `trunc(1002 × 375 / 1000)` = 375 и `trunc(1000 × 375 / 1000)` = 375.
 *
 * Ничья здесь построена, а не поймана: без неё вторичный и третичный ключи сортировки
 * ненаблюдаемы, а §8.17 объявляет их обязательными. Она же ловит пропущенное деление на промилле —
 * произведения `1002 × 375` и `1000 × 375` не равны, и порядок задал бы больший прирост.
 */
const TIED_SCORE_GAIN = 1002;

/** Прирост кандидата, который обязан выбыть ДО сортировки: ворота D234 сильнее любого `score`. */
const REJECTED_GAIN = 2000;

/** Прирост кандидата, остающегося после ворот D234: он и даёт единственную карту отбора. */
const SURVIVING_GAIN = 200;

/** `path_preference` потомка в единицах хранения: дикий тип 0, диапазон −1000…1000 (§7.2). */
const RAISED_PATH_PREFERENCE = 700;

/** `resist_enzymatic` потомка: дикий тип 0, максимум 800 (§7.2). */
const RAISED_RESIST = 400;

/** `group_size` потомка: дикий тип 2, максимум 8; ген целочисленный (§7.2). */
const RAISED_GROUP_SIZE = 4;

/** Второе значение `hp` потомка: две карты одного гена различимы дельтой (§7.2). */
const SECOND_RAISED_HP = 1300;

/**
 * Кандидат на ПЕРВОМ месте элиты: слот потомка 16, родитель — слот 0 с приспособленностью 1000.
 *
 * Собирается функцией, а не литералом по месту, потому что различие между входами этого блока — в
 * двух-трёх числах, и литерал на двадцать строк прятал бы их среди неизменного.
 */
function firstCandidate(
  gene: number,
  storage: number,
  niche: number,
  gain: number,
  telemetry: GroupTelemetry = cardTelemetry(0),
): CandidateSpec {
  return { child: CHILD_SLOT, parent: PARENT_SLOT, gene, storage, niche, value: TOP_FITNESS + gain, telemetry };
}

/** Кандидат на ВТОРОМ месте элиты: слот потомка 17, родитель — слот 1, он же на шаг ниже по оценке. */
function secondCandidate(
  gene: number,
  storage: number,
  niche: number,
  gain: number,
  telemetry: GroupTelemetry = cardTelemetry(0),
): CandidateSpec {
  return {
    child: SECOND_CHILD_SLOT,
    parent: SECOND_PARENT_SLOT,
    gene,
    storage,
    niche,
    value: SECOND_PARENT_FITNESS + gain,
    telemetry,
  };
}

/**
 * Телеметрия без смертей при ненулевых утечках — штатный вход, а не выдуманный (D234).
 *
 * Линия, которую ни одна башня не убила, но которая утекла, в оценке обычна: замер D234 нашёл
 * одиночный ноль у половины записей элиты. Атрибуция такой телеметрии башни не называет, и
 * шаблоны, которые её требуют, не выбираются — иначе `buildParams` уронил бы весь `explain`.
 */
function telemetryWithoutDeaths(): GroupTelemetry {
  const tel = cardTelemetry(0);
  tel.deathsByTower.fill(0);
  return tel;
}

/** Зеркальный случай: смерти есть, утечек нет — атрибуция не называет маршрута (D234). */
function telemetryWithoutLeaks(): GroupTelemetry {
  const tel = cardTelemetry(0);
  tel.leakByRoute.fill(0);
  return tel;
}

/**
 * Значения `speed`, `hp` и `resist_kinetic` элита закрепления: три прочтения D227 расходятся.
 *
 * Отклонения от дикого типа в единицах хранения и в долях своего диапазона (`GENE_RANGE`, §8.17):
 *
 * - `speed` — ВНИЗ на 400 при диапазоне 1400: `trunc(400 × 1000 / 1400)` = 285 ‰;
 * - `hp` — вверх на 700 при диапазоне 3500: `trunc(700 × 1000 / 3500)` = 200 ‰;
 * - `resist_kinetic` — вверх на 200 при диапазоне 800: `trunc(200 × 1000 / 800)` = 250 ‰.
 *
 * Правило D227 («argmax `|v − d| / range` среди генов вне `usedGene`») называет `speed`. Снятая
 * нормировка на диапазон назвала бы `hp` — 700 единиц есть наибольшее сырое отклонение; снятый
 * модуль назвал бы `resist_kinetic` — у ушедшего вниз `speed` отклонение отрицательное и не
 * выигрывает никогда.
 */
const LOWERED_SPEED = 600,
  WIDE_RAISED_HP = 1700,
  NARROW_RAISED_RESIST = 200;

/** Геном элиты закрепления: дикий тип с тремя уведёнными генами (D227). */
function consolidationGenome(): Genome {
  const genome = wildTypeGenome(testContent);
  genome[GENE.speed] = LOWERED_SPEED;
  genome[GENE.hp] = WIDE_RAISED_HP;
  genome[GENE.resist_kinetic] = NARROW_RAISED_RESIST;
  return genome;
}

/** Место элиты, которое берёт ПЕРВАЯ карта закрепления: лучший по `value` элит свободной ниши. */
const FIRST_CONSOLIDATED_SLOT = 0;

/**
 * Вход, где ген карты закрепления решается нормировкой и модулем: у элита слота 0 уведены три гена.
 *
 * Карта основного отбора берёт `group_size`, поэтому `usedGene` закрепления не содержит ни одного
 * из трёх — иначе правило вырождалось бы в «первый свободный индекс», как на диком типе.
 */
function consolidationGeneInput(): SyntheticInput {
  const input = syntheticInput([firstCandidate(GENE.group_size, RAISED_GROUP_SIZE, CANDIDATE_NICHE, SURVIVING_GAIN)]);
  input.population.genomes.set(consolidationGenome(), FIRST_CONSOLIDATED_SLOT * GENE_COUNT);
  return input;
}

/**
 * Вход, где лучший по `value` элит лежит в нише, которую основная карта уже назвала (D125, D227).
 *
 * Первый проход `consolidation` предпочитает элит НЕИСПОЛЬЗОВАННОЙ ниши, а не просто неназванный
 * элит, и различить два правила можно только здесь: слот 0 с оценкой 1000 переставлен в нишу
 * кандидата, а следующий по оценке слот 1 (990) остаётся в свободной нише 2.
 */
function bestEliteInUsedNicheInput(): SyntheticInput {
  const input = syntheticInput([singleCandidate()]);
  input.population.niches[FIRST_CONSOLIDATED_SLOT] = CANDIDATE_NICHE;
  return input;
}

/** Слот, чья оценка приравнена к оценке слота 0: второе и третье места элиты идут вровень. */
const TIED_SLOT = 1;

/**
 * Вход, где два элита свободных ниш идут вровень по `value` (§17.2).
 *
 * Сравнение в `consolidation` строгое, поэтому при равенстве обязано остаться МЕНЬШЕЕ место в
 * элите. Без равных оценок ветка не исполняется вовсе: ряд `1000 − 10 × slot` различает все слоты.
 */
function tiedEliteInput(): SyntheticInput {
  const input = syntheticInput([singleCandidate()]);
  input.fitness[TIED_SLOT] = fitnessOf(TOP_FITNESS, cardTelemetry(PARENT_ZONE_TICKS));
  return input;
}

/** Слот третьего места элиты: его оценка приравнена к оценке второго — вход второго прохода. */
const SECOND_PASS_TIED_SLOT = 2;

/**
 * Вход, где все места элиты, кроме кандидата, лежат в ОДНОЙ нише.
 *
 * Держит два правила сразу. После двух карт (кандидат в нише 0, закрепление в нише 1) свободных
 * ниш не остаётся, и третья карта идёт ВТОРЫМ проходом `consolidation` — тем, который ниши
 * обходит и держится только на наборе `usedElite`: без него лучшим по `value` там оказался бы
 * кандидат основной карты, и две карты получили бы один `id` (D26). Там же стоит вторичный ключ
 * §17.2 — слотам 1 и 2 дана одна оценка, и остаться обязано меньшее место.
 */
function oneNicheEliteInput(): SyntheticInput {
  const input = syntheticInput([singleCandidate()]);
  for (let e = 1; e < input.elite.length; e++) input.population.niches[input.elite[e]] = FILLER_NICHE_A;
  input.fitness[SECOND_PASS_TIED_SLOT] = fitnessOf(TOP_FITNESS - FITNESS_STEP, cardTelemetry(PARENT_ZONE_TICKS));
  return input;
}

/**
 * Волна, заведомо не равная `population.generation + 1`: седьмая при поколении 1.
 *
 * В фазе 0 два независимых входа `explain` идут в ногу — целевая волна фикстуры равна двум, и
 * номер поколения плюс один равен двум же, — поэтому подмена одного другим не меняет ни одной
 * карты ни на фикстуре, ни на синтетике. Связь эта временная: `stepGeneration` получает целевую
 * волну и популяцию порознь (T-0.3.6), а лаборатория без игрока (T-0.10.6) и fallback-волна
 * (T-0.9.4) двигают одно, не двигая другого. Число выбрано так, чтобы не совпасть ни с волной
 * фикстуры (2), ни с номером поколения (1), ни с их суммой.
 */
const FOREIGN_WAVE = 7;

/** Второе и третье места строки журнала мутаций: мест ровно три (`MUTATED_STRIDE`, §8.3). */
const SECOND_PLACE = 1,
  THIRD_PLACE = 2;

/**
 * Прирост кандидата с тремя сдвинутыми генами — ниже порога `must` (§8.14: «gain > 300»).
 *
 * Порог обойдён намеренно: порядок карт этого входа обязан задавать один только `score`, иначе
 * правило «поведенческий ген обязан войти» подняло бы третью мутацию наверх и по нему, и различить
 * «третье место прочитано» от «третье место прочитано правилом must» стало бы нечем.
 */
const THREE_GENE_GAIN = 250;

/** Дописывает потомку ещё одно место строки `mutatedGenes` и значение того же гена (§8.3, §8.8). */
function alsoMutated(input: SyntheticInput, place: number, gene: number, storage: number): void {
  input.population.mutatedGenes[CHILD_SLOT * MUTATED_STRIDE + place] = gene;
  input.population.genomes[CHILD_SLOT * GENE_COUNT + gene] = storage;
}

/**
 * Вход, где у кандидата заполнена ВСЯ строка журнала мутаций: три места из трёх (§8.3, §8.8).
 *
 * `mutateInto` берёт бюджет 1…3, то есть элит с тремя сдвинутыми генами — штатный вход, а не
 * редкость. Без него внутренний цикл `explain` по местам строки читается двумя итерациями из трёх:
 * кандидат от третьей мутации не строится ни разу, и ошибка в границе цикла молча вырезала бы
 * часть кандидатов из отбора.
 *
 * Третье место несёт поведенческий ген, и это единственный способ дать ему наибольший `score`:
 * все три кандидата одного потомка делят прирост, нишу и долю ниши, поэтому различает их только
 * множитель 1,5 (§8.14). Ниша кандидата одинока (`p_c` = `1 × 1000 / 16` = 62 ‰), прирост 250, и
 * счёт таков: `trunc(250 × 62 / 1000)` = 15 у обеих статистик против `trunc(15 × 15 / 10)` = 22 у
 * поведения. Читай `explain` только два первых места — первой картой стала бы `T_HP` (ген 1
 * впереди гена 4 по вторичному ключу), а `T_ROUTE` не появилась бы вовсе.
 */
function threeMutationsInput(): SyntheticInput {
  const input = syntheticInput([firstCandidate(GENE.hp, RAISED_HP, CANDIDATE_NICHE, THREE_GENE_GAIN)]);
  alsoMutated(input, SECOND_PLACE, GENE.resist_enzymatic, RAISED_RESIST);
  alsoMutated(input, THIRD_PLACE, GENE.path_preference, RAISED_PATH_PREFERENCE);
  return input;
}

/** Слот тучной клетки в `zoneLayout()`: вторая из двух её башен (C4). */
const ZONE_LAYOUT_MAST_CELL = 1;

/** Тики зоны ЗА длиной расстановки: больше любого счётчика внутри неё, чтобы подмена была видна. */
const BEYOND_ZONE_TICKS = 9000;

/** Ожидание у ориентира ЗА длиной списка ориентиров биома — единственный положительный элемент. */
const BEYOND_CHOKE_TICKS = 240;

/** `choke_pause` потомка в единицах хранения: дикий тип 0, максимум 3 при `scale` = 1000 (§7.2). */
const RAISED_CHOKE_PAUSE = 1500;

/**
 * `{sec}` карты зоны: `trunc(340 × 500 / 24) − trunc(100 × 500 / 24)` = 7083 − 2083 = 5000
 * милли-десятых, то есть 0,5 с (D236 в редакции D245).
 */
const ZONE_CARD_SEC = 5;

/**
 * Тики зоны и размер группы потомка, у которого подушевое время в зоне РАВНО родительскому.
 *
 * Родитель синтетического входа несёт `cardTelemetry(340)` при группе 24, то есть 14,16 тика на
 * существо; 170 тиков на 12 существ — ровно столько же. Разность подушевых времён нулевая, а
 * разность СУММ — 170 тиков, и на ней прежнее правило печатало 0,7 с (D245).
 */
const HALVED_ZONE_TICKS = 170,
  HALVED_COUNT = 12;

/**
 * Вход, где единственный положительный `zoneTicksByTower` лежит ЗА длиной расстановки.
 *
 * Телеметрия размерена по эталонной расстановке (четыре башни), а `explain` зовётся на
 * `zoneLayout()` — двух: тики зоны стоят у слота 3, то есть у башни, которой в этой расстановке
 * нет. Случай не выдуманный — два массива приходят из разных вызовов, телеметрию собирал
 * `evaluate`, — и граница цикла обязана нести ОБЕ длины, как в `attribute` (T-0.4.1). Без клампа
 * `hasPositive` объявит `T_SPEED` наполнимым, `zoneTower` не найдёт башни внутри расстановки и
 * уронит весь `explain` — вместо того чтобы отдать место карте закрепления.
 */
function zoneBeyondLayoutInput(): SyntheticInput {
  const input = syntheticInput([
    { ...singleCandidate(), gene: GENE.speed, storage: RAISED_SPEED, telemetry: cardTelemetry(CHILD_ZONE_TICKS) },
  ]);
  input.layout = zoneLayout();
  return input;
}

/**
 * Тот же перекос длин, но положительные тики есть и ВНУТРИ расстановки, а за её длиной — больше.
 *
 * Здесь карта зоны выбирается, то есть `zoneTower` действительно зовётся, и кламп наблюдаем именем
 * башни: внутри расстановки максимум у тучной клетки (слот 1 `zoneLayout`), за её длиной — 9000
 * тиков у слота 3. Снятый кламп назвал бы `layout.towers[3]`, которого нет.
 */
function zoneWithinAndBeyondInput(): SyntheticInput {
  const child = cardTelemetry(0);
  child.zoneTicksByTower.set([0, CHILD_ZONE_TICKS, 0, BEYOND_ZONE_TICKS]);
  const parent = cardTelemetry(0);
  parent.zoneTicksByTower.set([0, PARENT_ZONE_TICKS, 0, BEYOND_ZONE_TICKS]);

  const input = syntheticInput([{ ...singleCandidate(), gene: GENE.speed, storage: RAISED_SPEED, telemetry: child }]);
  input.layout = zoneLayout();
  input.fitness[PARENT_SLOT] = fitnessOf(TOP_FITNESS, parent);
  return input;
}

/**
 * Вход, где единственное ожидание у перемычки стоит ЗА длиной списка ориентиров биома.
 *
 * Перекос тот же, что у зоны, только по второму массиву: запись телеметрии на семь ориентиров при
 * шести у биома расстановки. Без клампа `hasPositive` пропустит `T_CHOKE` в отбор, а `chokeLandmark`
 * (он границу держит) уронит `explain` на `buildParams`.
 */
function chokeBeyondBiomeInput(): SyntheticInput {
  const waits = new Int32Array(testBiome.landmarks.length + 1);
  waits[testBiome.landmarks.length] = BEYOND_CHOKE_TICKS;
  const telemetry: GroupTelemetry = { ...cardTelemetry(0), chokeWaitTicksByLandmark: waits };
  return syntheticInput([{ ...singleCandidate(), gene: GENE.choke_pause, storage: RAISED_CHOKE_PAUSE, telemetry }]);
}

/**
 * Вызов `explain` с подменой одного параметра: четыре входные проверки различаются ровно одним.
 *
 * Остальные параметры берутся из синтетического входа, поэтому каждая проверка ловится своим
 * аргументом, а не общей негодностью входа.
 */
function explainWith(
  input: SyntheticInput,
  over: { fitness?: Fitness[]; elite?: Int16Array; wave?: number },
): MutationCard[] {
  return explain(
    input.population,
    over.fitness ?? input.fitness,
    over.elite ?? input.elite,
    testContent,
    input.layout,
    { unlocked: STARTING_ARSENAL, placed: [] },
    over.wave ?? TARGET_WAVE,
  );
}

/**
 * Отказ входа: проверяются и класс ошибки, и её сообщение.
 *
 * Класса мало: слот вне популяции роняет `telemetryOf` и без входной проверки — тем же
 * `RangeError`, — то есть одно `toThrow(RangeError)` зеленело бы и на снятой проверке. Сообщение
 * называет ту строку, которая обязана сработать первой.
 */
function expectInputRejected(call: () => MutationCard[], message: RegExp): void {
  expect(call).toThrow(RangeError);
  expect(call).toThrow(message);
}

/** Элита синтетического входа, у которой первое место указывает на данный слот. */
function elitePointingAt(input: SyntheticInput, slot: number): Int16Array {
  const elite = Int16Array.from(input.elite);
  elite[0] = slot;
  return elite;
}

/**
 * Вызов `explain` на синтетическом входе: контент и арсенал — общие на все случаи (D114).
 *
 * Волна параметром с умолчанием, а не константой в теле: целевая волна и номер поколения — два
 * независимых входа карты (D26, D228), и различить их можно только вызовом, где они разошлись.
 */
function explainSynthetic(input: SyntheticInput, wave: number = TARGET_WAVE): MutationCard[] {
  return explain(
    input.population,
    input.fitness,
    input.elite,
    testContent,
    input.layout,
    { unlocked: STARTING_ARSENAL, placed: [] },
    wave,
  );
}

/** Вызов `explain` на фикстуре T-0.4.2: все семь параметров лежат в `ExplainInput` (D114, D228). */
function explainFixture(input: ReturnType<typeof buildExplainInput>): MutationCard[] {
  return explain(input.population, input.fitness, input.elite, input.content, input.layout, input.arsenal, input.wave);
}

describe('T-0.4.4 · explain: три карты, закрепление, снапшоты', () => {
  it('Карты детерминированы из телеметрии: карты фикстуры совпадают со снапшотом', () => {
    expect(explainFixture(buildExplainInput(FIXTURE_SEED))).toMatchSnapshot();
  });

  it('Карты детерминированы из телеметрии: три карты фикстуры посчитаны по псевдокоду §8.17', () => {
    const cards = explainFixture(buildExplainInput(FIXTURE_SEED));

    expect(cards).toHaveLength(CARDS_PER_GENERATION);
    expect(cards.map((card) => card.id)).toEqual(FIXTURE_CARD_IDS);
    expect(cards.map((card) => card.template)).toEqual(FIXTURE_CARD_TEMPLATES);
    expect(cards.map((card) => card.gene)).toEqual(FIXTURE_CARD_GENES.map((name) => GENE[name]));
    expect(cards.map((card) => card.niche)).toEqual(FIXTURE_CARD_NICHES);
    // `eliteIndex` — место в элите, а не слот популяции: `composeWave` находит геном карты по нему
    // без поиска (D26).
    expect(cards.map((card) => card.eliteIndex)).toEqual([0, 14, 8]);
    // Поколение карты — `generation + 1`: карта объясняет переход и показывается в `build` волны 2
    // (§8.2, §8.4).
    expect(cards.map((card) => card.gen)).toEqual([2, 2, 2]);
  });

  it('Карты детерминированы из телеметрии: повторный вызов с тем же входом даёт тот же массив', () => {
    const input = buildExplainInput(FIXTURE_SEED);

    // Тот же экземпляр входа: `explain` не имеет права накапливать состояние между вызовами.
    expect(explainFixture(input)).toEqual(explainFixture(input));
    // И тот же вход, собранный заново из того же сида: карты детерминированы сидом, а не ссылкой.
    expect(explainFixture(buildExplainInput(FIXTURE_SEED))).toEqual(explainFixture(buildExplainInput(FIXTURE_SEED)));
  });

  it('Карты детерминированы из телеметрии: ни ген, ни ниша не повторяются между картами', () => {
    for (const cards of [explainFixture(buildExplainInput(FIXTURE_SEED)), explainSynthetic(oneCandidateInput())]) {
      expect(cards).toHaveLength(CARDS_PER_GENERATION);
      for (let i = 0; i < cards.length; i++) {
        for (let j = i + 1; j < cards.length; j++) {
          expect(cards[i].gene, `гены карт ${i} и ${j}`).not.toBe(cards[j].gene);
          expect(cards[i].niche, `ниши карт ${i} и ${j}`).not.toBe(cards[j].niche);
          // `id` карты собран из `eliteIndex`, и повтор элиты дал бы две карты с одним id (D26).
          expect(cards[i].eliteIndex, `элита карт ${i} и ${j}`).not.toBe(cards[j].eliteIndex);
        }
      }
    }
  });

  it('Карты детерминированы из телеметрии: вход с одним кандидатом даёт две карты T_CONSOLIDATE из разных ниш', () => {
    const cards = explainSynthetic(oneCandidateInput());

    expect(cards.map((card) => card.template)).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
    // Ниши закрепления — ниши двух лучших по `value` элит среди неиспользованных (D125, D227):
    // слот 0 в нише 1 и слот 1 в нише 2.
    expect(cards.map((card) => card.niche)).toEqual([0, 1, 2]);
    expect(cards.map((card) => card.eliteIndex)).toEqual([0, 1, 2]);
    // Ген закрепления — argmax `|v − d| / range` среди ИЗМЕНИВШИХСЯ генов вне `usedGene` (D227,
    // D313): у слота 0 гены сдвинуты на единицу хранения, нормированные отклонения усекаются до
    // нуля, и правило вырождается в меньший индекс — `speed`; у слота 1 поднят `resist_oxidative`,
    // и он же назван картой.
    expect(cards.map((card) => card.gene)).toEqual([GENE.hp, GENE.speed, GENE.resist_oxidative]);
    // Дельта карты закрепления равна нулю, а дискриминатором служит шаблон (D237).
    const hpData = testContent.genes[GENE.hp];
    expect(cards.map((card) => card.delta)).toEqual([RAISED_HP - toStorage(hpData.default, hpData.scale), 0, 0]);
    // Плейсхолдеры закрепления — ровно три (§8.14): поколение, имя линии и имя гена.
    expect(sortedKeys(cards[1].params)).toEqual(expectedParams('T_CONSOLIDATE'));
  });

  it('Карты детерминированы из телеметрии: ген с нулевой дельтой кандидатом не становится (D271)', () => {
    // Журнал мутаций пишет РОЗЫГРЫШ, а не его последствие: у стойкостей, чей дикий тип стоит на
    // нижней границе гена, шаг вниз снимает кламп, и ген остаётся в журнале со сдвигом ноль.
    // Такой кандидат печатался игроку строкой «теперь получают на 0 % меньше урона (+0 п. п.)» —
    // картой, которая не сообщает ничего, — и его место теперь уходит закреплению.
    const unmoved = explainSynthetic(unmovedCandidateInput());

    expect(unmoved.map((card) => card.template)).toEqual(['T_CONSOLIDATE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
    // И ни одна из трёх ничего не обещает: дельта всех трёх — ноль, то есть строки «изменилось на
    // ноль» не осталось. Ген `hp` при этом у одной из карт есть: закрепление берёт argmax
    // `|v − d| / range`, а у дикого типа правило вырождается в меньший индекс среди свободных.
    expect(unmoved.map((card) => card.delta)).toEqual([0, 0, 0]);

    // Вторая половина обязательна: без неё проверка зелена и на функции, которая не выдаёт карт
    // вовсе. Тот же вход, где ген ДЕЙСТВИТЕЛЬНО сдвинулся, карту даёт — и это единственное
    // отличие двух входов.
    const moved = explainSynthetic(oneCandidateInput());
    expect(moved[0].template).toBe('T_HP');
    expect(moved[0].delta).not.toBe(0);
  });

  it('Карты детерминированы из телеметрии: ниш и элит не осталось — explain падает явной ошибкой', () => {
    expect(() => explainSynthetic(exhaustedInput())).toThrow(/D227/);
  });

  it('Карты детерминированы из телеметрии: шаблон без данных телеметрии не выбирается (D234)', () => {
    // Два кандидата: `speed` с бо́льшим приростом и `hp` с меньшим. При ненулевых тиках зоны карту
    // берут оба, при нулевых `T_SPEED` требует башню зоны, которой нет, — и место уходит
    // закреплению, а не падению `buildParams`.
    const withZone = syntheticInput([
      {
        child: CHILD_SLOT,
        parent: PARENT_SLOT,
        gene: GENE.speed,
        storage: RAISED_SPEED,
        niche: 0,
        value: CHILD_FITNESS,
        telemetry: cardTelemetry(CHILD_ZONE_TICKS),
      },
      {
        child: SECOND_CHILD_SLOT,
        parent: SECOND_PARENT_SLOT,
        gene: GENE.hp,
        storage: RAISED_HP,
        niche: 1,
        value: LOWER_CHILD_FITNESS,
        telemetry: cardTelemetry(CHILD_ZONE_TICKS),
      },
    ]);
    // Порядок карт — порядок `score`, а не приростов: `score = gain × p_c`, и ниши у кандидатов
    // разной населённости. Ниша 0 занимает одно место элиты из шестнадцати (`1 × 1000 / 16` = 62 ‰),
    // ниша 1 — шесть (`6 × 1000 / 16` = 375 ‰), поэтому `trunc(200 × 62 / 1000)` = 12 у `speed`
    // против `trunc(110 × 375 / 1000)` = 41 у `hp`, и первой идёт карта живучести.
    expect(explainSynthetic(withZone).map((card) => card.template)).toEqual(['T_HP', 'T_SPEED', 'T_CONSOLIDATE']);

    const withoutZone = syntheticInput([
      { ...singleCandidate(), gene: GENE.speed, storage: RAISED_SPEED },
      {
        child: SECOND_CHILD_SLOT,
        parent: SECOND_PARENT_SLOT,
        gene: GENE.hp,
        storage: RAISED_HP,
        niche: 1,
        value: LOWER_CHILD_FITNESS,
        telemetry: cardTelemetry(0),
      },
    ]);
    const templates = explainSynthetic(withoutZone).map((card) => card.template);
    expect(templates).not.toContain('T_SPEED');
    expect(templates).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
  });

  it('Карты детерминированы из телеметрии: линия без ускорения карты скорости не получает (D245)', () => {
    // Тики зоны у потомка вдвое меньше родительских, но и группа вдвое меньше: подушевое время
    // РАВНО — `trunc(170 × 500 / 12)` = 7083 милли-десятых против `trunc(340 × 500 / 24)` = 7083.
    // Линия не ускорилась ни на тик, и карты быть не должно. Прежнее правило делило разность СУММ
    // на один `count` потомка — `trunc(170 × 500 / 12)` = 7083, то есть 0,7 с выдуманного
    // ускорения, — и кандидат с приростом 2000 отобрал бы карту у кандидата с приростом 200.
    const noSpeedup = cardTelemetry(HALVED_ZONE_TICKS);
    noSpeedup.count = HALVED_COUNT;
    const templates = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.speed, RAISED_SPEED, CANDIDATE_NICHE, REJECTED_GAIN, noSpeedup),
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_A, SURVIVING_GAIN),
      ]),
    ).map((card) => card.template);
    expect(templates).not.toContain('T_SPEED');
    expect(templates).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);

    // Контроль: та же оснастка с настоящим ускорением карту скорости выпускает — иначе проверка
    // выше держалась бы и на шаблоне, отключённом целиком.
    const withSpeedup = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.speed, RAISED_SPEED, CANDIDATE_NICHE, REJECTED_GAIN, cardTelemetry(CHILD_ZONE_TICKS)),
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_A, SURVIVING_GAIN),
      ]),
    );
    expect(withSpeedup.map((card) => card.template)).toEqual(['T_SPEED', 'T_HP', 'T_CONSOLIDATE']);
    // 340 тиков на 24 против 100 на 24 — 5000 милли-десятых, то есть 0,5 с (D245, D236).
    expect(withSpeedup[0].params.sec).toBe(ZONE_CARD_SEC);
  });

  it('Карты детерминированы из телеметрии: consolidation дописывает нишу, ген и элиту в свои наборы (D227)', () => {
    const input = exhaustedInput();
    const usedNiche = new Set<number>();
    const usedGene = new Set<number>();
    const usedElite = new Set<number>();

    const first = consolidation(
      input.population,
      input.fitness,
      input.elite,
      testContent,
      usedNiche,
      usedGene,
      usedElite,
    );

    expect(first.template).toBe('T_CONSOLIDATE');
    expect(first.delta).toBe(0);
    expect(usedNiche.has(first.niche)).toBe(true);
    expect(usedGene.has(first.gene)).toBe(true);
    expect(usedElite.has(first.e)).toBe(true);

    // Второй вызов не имеет права повторить ни ген, ни элиту: наборы для того и общие (D125, D227).
    const second = consolidation(
      input.population,
      input.fitness,
      input.elite,
      testContent,
      usedNiche,
      usedGene,
      usedElite,
    );
    expect(second.gene).not.toBe(first.gene);
    expect(second.e).not.toBe(first.e);
    // Неиспользованных ниш не осталось — берётся следующий по `value` элит той же ниши (D227).
    expect(second.niche).toBe(first.niche);
  });

  it('Карты детерминированы из телеметрии: закрепление не называет ген, равный дикому типу (D313)', () => {
    // Лучший по `value` элит свободной ниши — чистый дикий тип: закреплять у него нечего, и прежнее
    // правило назвало бы первый свободный ген — «закрепила скорость» при дикой скорости. D313 берёт
    // следующий элит той же очереди, у которого ген изменился, и называет именно этот ген.
    const population = uniformPopulation(wildTypeGenome(testContent));
    const oxidative = testContent.genes[GENE.resist_oxidative];
    population.genomes[1 * GENE_COUNT + GENE.resist_oxidative] =
      toStorage(oxidative.default, oxidative.scale) + RAISED_RESIST;
    population.niches.set([0, 1, 2]);
    const fitness = new Array<Fitness>(POPULATION_SIZE);
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      fitness[slot] = fitnessOf(TOP_FITNESS - slot * FITNESS_STEP, cardTelemetry(0));
    }
    const elite = new Int16Array([0, 1, 2]);

    const card = consolidation(population, fitness, elite, testContent, new Set(), new Set(), new Set());
    expect(card.e, 'дикий элит пропущен в пользу следующего по value').toBe(1);
    expect(card.gene, 'назван изменившийся ген, а не меньший индекс').toBe(GENE.resist_oxidative);

    // Ни у одного свободного элита нет изменившегося гена — явная ошибка, а не карта-неправда.
    const allWild = uniformPopulation(wildTypeGenome(testContent));
    allWild.niches.set([0, 1]);
    expect(() =>
      consolidation(allWild, fitness, new Int16Array([0, 1]), testContent, new Set(), new Set(), new Set()),
    ).toThrow(/D313/);
  });

  it('Карты детерминированы из телеметрии: изменившийся ген только среди названных — закрепление его повторяет (D328)', () => {
    // Свободные элиты — дикий тип, кроме слота 1, у которого изменилась стойкость к окислению, а этот
    // ген уже назван предыдущей картой. По D313 закреплять вне названных нечего; D328 берёт тот же
    // ген у этого элита, а не роняет конвейер: карт остаётся три, дикий ген не называется.
    const population = uniformPopulation(wildTypeGenome(testContent));
    const oxidative = testContent.genes[GENE.resist_oxidative];
    population.genomes[1 * GENE_COUNT + GENE.resist_oxidative] =
      toStorage(oxidative.default, oxidative.scale) + RAISED_RESIST;
    population.niches.set([0, 1, 2]);
    const fitness = new Array<Fitness>(POPULATION_SIZE);
    for (let slot = 0; slot < POPULATION_SIZE; slot++) {
      fitness[slot] = fitnessOf(TOP_FITNESS - slot * FITNESS_STEP, cardTelemetry(0));
    }
    const usedGene = new Set<number>([GENE.resist_oxidative]);
    const usedNiche = new Set<number>();
    const usedElite = new Set<number>();

    const card = consolidation(
      population,
      fitness,
      new Int16Array([0, 1, 2]),
      testContent,
      usedNiche,
      usedGene,
      usedElite,
    );
    expect(card.template).toBe('T_CONSOLIDATE');
    expect(card.e, 'элит с изменившимся геном').toBe(1);
    expect(card.gene, 'повторён уже названный, но изменившийся ген').toBe(GENE.resist_oxidative);
    expect(usedElite.has(1)).toBe(true);
    expect(usedNiche.has(1)).toBe(true);
  });

  it('Карты детерминированы из телеметрии: карта несёт атрибуцию и одну-две контрмеры (C6)', () => {
    const cards = explainFixture(buildExplainInput(FIXTURE_SEED));

    for (const card of cards) {
      expect(card.counterHints.length).toBeGreaterThanOrEqual(1);
      expect(card.counterHints.length).toBeLessThanOrEqual(2);
      for (const hint of card.counterHints) {
        // Причина есть тогда и только тогда, когда контрмера недоступна (D232).
        if (hint.available) expect(hint.reason).toBeUndefined();
        else expect(hint.reason === 'locked' || hint.reason === 'placed').toBe(true);
      }
      // Атрибуция карты — та же, из которой считались её плейсхолдеры: башня и маршрут фикстуры
      // определены оба (D234), доля — доля первичного поля, то есть смертей (D241).
      expect(card.attribution.share).toBeGreaterThan(0);
      expect(sortedKeys(card.params)).toEqual(expectedParams(card.template));
    }
  });

  it('Карты детерминированы из телеметрии: поведенческий ген с приростом больше 300 входит вопреки score', () => {
    // Оба кандидата в ОДНОЙ нише, поэтому правило «≤ 1 карта на нишу» пропускает ровно одного, а
    // `score` у поведенческого ниже: 55 против 62. Без правила «поведенческий ген с `gain > 300`
    // обязан войти» (§8.14) карта живучести вытеснила бы карту маршрута целиком.
    const sameNiche = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.path_preference, RAISED_PATH_PREFERENCE, CANDIDATE_NICHE, BEHAVIOR_GAIN_OVER),
        secondCandidate(GENE.hp, RAISED_HP, CANDIDATE_NICHE, PLAIN_GAIN_HIGH),
      ]),
    );
    expect(sameNiche.map((card) => card.template)).toEqual(['T_ROUTE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
    expect(sameNiche[0].gene).toBe(GENE.path_preference);

    // В разных нишах обе карты проходят, но порядок задаёт то же правило: `must` кладёт
    // поведенческую ПЕРВОЙ, хотя её `score` (27) втрое ниже статистического (187).
    const otherNiche = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.path_preference, RAISED_PATH_PREFERENCE, CANDIDATE_NICHE, BEHAVIOR_GAIN_OVER),
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_B, PLAIN_GAIN_HIGH),
      ]),
    );
    expect(otherNiche.map((card) => card.template)).toEqual(['T_ROUTE', 'T_HP', 'T_CONSOLIDATE']);

    // Порог строгий: ровно 300 карты не даёт, и место уходит статистике (§8.14 — «gain > 300»).
    const atEdge = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.path_preference, RAISED_PATH_PREFERENCE, CANDIDATE_NICHE, BEHAVIOR_GAIN_EDGE),
        secondCandidate(GENE.hp, RAISED_HP, CANDIDATE_NICHE, PLAIN_GAIN_HIGH),
      ]),
    );
    expect(atEdge.map((card) => card.template)).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
  });

  it('Карты детерминированы из телеметрии: множитель поведения решает порядок карт (§8.14)', () => {
    // Ниши обоих кандидатов населены одинаково (по 375 ‰), приросты ниже порога `must`, гены и
    // ниши разные — то есть кроме множителя 1,5 порядок задать нечему: 112 против 93. С множителем
    // 10/10 поведенческий кандидат даёт 75 и уходит вторым.
    const cards = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.path_preference, RAISED_PATH_PREFERENCE, FILLER_NICHE_A, WEIGHTED_BEHAVIOR_GAIN),
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_B, WEIGHTED_PLAIN_GAIN),
      ]),
    );

    expect(cards.map((card) => card.template)).toEqual(['T_ROUTE', 'T_HP', 'T_CONSOLIDATE']);
    expect(cards.map((card) => card.gene)).toEqual([GENE.path_preference, GENE.hp, cards[2].gene]);
  });

  it('Карты детерминированы из телеметрии: доля ниши делится на длину элиты, а не на популяцию (C6)', () => {
    // 378 против 375 при знаменателе 16 и 91 против 93 при знаменателе 64: единственное, что
    // различает два прочтения «популяции после отбора», — порядок этих двух карт.
    const cards = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.hp, RAISED_HP, CANDIDATE_NICHE, LONELY_NICHE_GAIN),
        secondCandidate(GENE.resist_enzymatic, RAISED_RESIST, FILLER_NICHE_A, CROWDED_NICHE_GAIN),
      ]),
    );

    expect(cards.map((card) => card.template)).toEqual(['T_HP', 'T_RESIST', 'T_CONSOLIDATE']);
    expect(cards.map((card) => card.niche)).toEqual([CANDIDATE_NICHE, FILLER_NICHE_A, cards[2].niche]);
  });

  it('Карты детерминированы из телеметрии: равный score разводится по индексу гена и слоту потомка', () => {
    // Ничья первого ключа построена: `trunc(1000 × 375 / 1000)` = `trunc(1002 × 375 / 1000)` = 375.
    // Ниши разные, поэтому проходят обе карты, и порядок задаёт ТОЛЬКО `a.gene − b.gene`: живучесть
    // (ген 1) впереди размера группы (ген 5). Обратный ключ поменял бы их местами, а пропущенное
    // деление на промилле поставило бы первым больший прирост.
    const byGene = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_A, CROWDED_NICHE_GAIN),
        secondCandidate(GENE.group_size, RAISED_GROUP_SIZE, FILLER_NICHE_B, TIED_SCORE_GAIN),
      ]),
    );
    expect(byGene.map((card) => card.template)).toEqual(['T_HP', 'T_GROUP', 'T_CONSOLIDATE']);
    expect(byGene.map((card) => card.gene)).toEqual([GENE.hp, GENE.group_size, byGene[2].gene]);

    // Тот же приём на третьем ключе: `score` и ген совпадают, поэтому решает слот потомка. Первое
    // место элиты отдано БОЛЬШЕМУ слоту (17), и правило `a.child − b.child` обязано выбрать второе.
    const byChild = explainSynthetic(
      syntheticInput([
        secondCandidate(GENE.hp, SECOND_RAISED_HP, FILLER_NICHE_A, TIED_SCORE_GAIN),
        firstCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_B, CROWDED_NICHE_GAIN),
      ]),
    );
    const hpData = testContent.genes[GENE.hp];
    expect(byChild[0].eliteIndex).toBe(1);
    expect(byChild[0].niche).toBe(FILLER_NICHE_B);
    expect(byChild[0].delta).toBe(RAISED_HP - toStorage(hpData.default, hpData.scale));
    // Второй кандидат несёт тот же ген, и правило «≤ 1 карта на ген» снимает его целиком (§8.14).
    expect(byChild.map((card) => card.template)).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);

    // Оба ключа поочерёдно ещё не говорят об их ПОРЯДКЕ: пока в каждом входе различается ровно
    // один, перестановка второго ключа с третьим ненаблюдаема. Здесь ключи спорят: у кандидата
    // живучести ген МЕНЬШЕ (1 против 5), а слот потомка БОЛЬШЕ (17 против 16), `score` у обоих та
    // же ничья 375. Порядок §8.17 («score, затем ген, затем слот») ставит первой живучесть;
    // порядок «score, затем слот, затем ген» поставил бы первым размер группы — и `composeWave`
    // взял бы обещание другой группы (T-0.3.7).
    const geneBeforeChild = explainSynthetic(
      syntheticInput([
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_A, CROWDED_NICHE_GAIN),
        firstCandidate(GENE.group_size, RAISED_GROUP_SIZE, FILLER_NICHE_B, TIED_SCORE_GAIN),
      ]),
    );
    expect(geneBeforeChild.map((card) => card.template)).toEqual(['T_HP', 'T_GROUP', 'T_CONSOLIDATE']);
    expect(geneBeforeChild.map((card) => card.gene)).toEqual([GENE.hp, GENE.group_size, geneBeforeChild[2].gene]);
    // Слоты потомков названы прямо: без них ожидание выше читалось бы как повтор случая `byGene`,
    // где меньшему гену достался и меньший слот.
    expect(geneBeforeChild.map((card) => card.eliteIndex)).toEqual([0, 1, geneBeforeChild[2].eliteIndex]);
  });

  it('Карты детерминированы из телеметрии: шаблон без башни атрибуции и без маршрута не выбирается (D234)', () => {
    // Смертей нет, утечки есть: карта стойкости непечатаема («{death_share}% смертей были от
    // {tower_name}» про группу, которую башня не видела), а карта маршрута — печатаема. Место
    // стойкости уходит закреплению, и `explain` не падает.
    const withoutDeaths = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.resist_enzymatic, RAISED_RESIST, CANDIDATE_NICHE, REJECTED_GAIN, telemetryWithoutDeaths()),
        secondCandidate(
          GENE.path_preference,
          RAISED_PATH_PREFERENCE,
          FILLER_NICHE_A,
          SURVIVING_GAIN,
          telemetryWithoutDeaths(),
        ),
      ]),
    );
    expect(withoutDeaths.map((card) => card.template)).toEqual(['T_ROUTE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);

    // Башню атрибуции требует не одна стойкость. Строка стража у каждого шаблона своя, и снятая у
    // одного она молчит у остальных: кандидат с нулевым `deathsByTower` прошёл бы отбор ПЕРВЫМ —
    // его прирост в десять раз выше выжившего, — и `buildParams` уронил бы весь шаг поколения
    // вместо того, чтобы отдать три карты. У `T_GROUP` страж с D246 СВОЙ (нулевые переключения
    // цели, а не нулевые смерти), и проверяется он тут же: смертей нет, переключения есть — карта
    // группы обязана пройти, а не выпасть вместе с картами атрибуции.
    const groupWithoutDeaths = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.group_size, RAISED_GROUP_SIZE, CANDIDATE_NICHE, REJECTED_GAIN, telemetryWithoutDeaths()),
        secondCandidate(
          GENE.path_preference,
          RAISED_PATH_PREFERENCE,
          FILLER_NICHE_A,
          SURVIVING_GAIN,
          telemetryWithoutDeaths(),
        ),
      ]),
    );
    expect(groupWithoutDeaths.map((card) => card.template)).toEqual(['T_GROUP', 'T_ROUTE', 'T_CONSOLIDATE']);

    // А без переключений цели она выпадает — и место уходит карте маршрута и закреплению, а не
    // отказу `buildParams`.
    const groupTelemetry = telemetryWithoutDeaths();
    groupTelemetry.retargetsByTower.fill(0);
    const groupWithoutRetargets = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.group_size, RAISED_GROUP_SIZE, CANDIDATE_NICHE, REJECTED_GAIN, groupTelemetry),
        secondCandidate(
          GENE.path_preference,
          RAISED_PATH_PREFERENCE,
          FILLER_NICHE_A,
          SURVIVING_GAIN,
          telemetryWithoutDeaths(),
        ),
      ]),
    );
    expect(groupWithoutRetargets.map((card) => card.template)).toEqual(['T_ROUTE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);

    // Третий шаблон той же строки — `T_HP`: «{survive_share}% попаданий от {tower_name} она
    // пережила» про башню, которая не убила никого, непечатаемо ровно так же.
    const hpWithoutDeaths = explainSynthetic(
      syntheticInput([
        firstCandidate(GENE.hp, RAISED_HP, CANDIDATE_NICHE, REJECTED_GAIN, telemetryWithoutDeaths()),
        secondCandidate(
          GENE.path_preference,
          RAISED_PATH_PREFERENCE,
          FILLER_NICHE_A,
          SURVIVING_GAIN,
          telemetryWithoutDeaths(),
        ),
      ]),
    );
    expect(hpWithoutDeaths.map((card) => card.template)).toEqual(['T_ROUTE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);

    // Зеркальный случай: утечек нет, смерти есть. Теперь непечатаема карта маршрута, а карта
    // живучести проходит — хотя её прирост в десять раз меньше.
    const withoutLeaks = explainSynthetic(
      syntheticInput([
        firstCandidate(
          GENE.path_preference,
          RAISED_PATH_PREFERENCE,
          CANDIDATE_NICHE,
          REJECTED_GAIN,
          telemetryWithoutLeaks(),
        ),
        secondCandidate(GENE.hp, RAISED_HP, FILLER_NICHE_A, SURVIVING_GAIN, telemetryWithoutLeaks()),
      ]),
    );
    expect(withoutLeaks.map((card) => card.template)).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
  });

  it('Карты детерминированы из телеметрии: закрепление берёт элита свободной ниши, а не лучшего по value', () => {
    // Лучший по оценке элит (слот 0, 1000) переставлен в нишу основной карты, следующий (слот 1,
    // 990) остался в свободной. Правило D125 «элит НЕИСПОЛЬЗОВАННОЙ ниши» называет второго; правило
    // «просто неназванный элит» назвало бы первого и повторило бы нишу уже показанной карты.
    const cards = explainSynthetic(bestEliteInUsedNicheInput());

    expect(cards.map((card) => card.template)).toEqual(['T_HP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
    expect(cards[1].eliteIndex).toBe(2);
    expect(cards[1].niche).toBe(FILLER_NICHE_B);
    expect(cards.map((card) => card.niche)).toEqual([CANDIDATE_NICHE, FILLER_NICHE_B, FILLER_NICHE_C]);
  });

  it('Карты детерминированы из телеметрии: ген закрепления — наибольшее отклонение в долях диапазона', () => {
    // У элита закрепления уведены три гена: `speed` вниз на 400 из 1400 (285 ‰), `hp` вверх на 700
    // из 3500 (200 ‰) и `resist_kinetic` вверх на 200 из 800 (250 ‰). Правило D227 называет
    // `speed`; сырое отклонение назвало бы `hp`, отклонение без модуля — `resist_kinetic`.
    const cards = explainSynthetic(consolidationGeneInput());

    expect(cards.map((card) => card.template)).toEqual(['T_GROUP', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
    expect(cards[1].eliteIndex).toBe(1);
    expect(cards[1].gene).toBe(GENE.speed);
  });

  it('Карты детерминированы из телеметрии: при равных value закрепление берёт меньшее место в элите', () => {
    // Слоты 0 и 1 идут вровень (1000), ниши у них разные и обе свободны. Сравнение строгое, поэтому
    // остаётся меньшее место элиты — вторичный ключ §17.2, без которого две одинаковые оценки
    // давали бы разные карты от прогона к прогону.
    const cards = explainSynthetic(tiedEliteInput());

    expect(cards[1].eliteIndex).toBe(1);
    expect(cards[1].niche).toBe(FILLER_NICHE_A);
    expect(cards[2].eliteIndex).toBe(2);
  });

  it('Карты детерминированы из телеметрии: закрепление не повторяет элиту основной карты (D26)', () => {
    // Все места элиты, кроме кандидата, лежат в одной нише, поэтому третья карта идёт вторым
    // проходом `consolidation` — тем, который ниши обходит. Лучший по `value` там — сам кандидат
    // (1200 против 1000 и ниже), и без набора `usedElite` две карты получили бы один `id` вида
    // `w2-e0`, а `composeWave` дважды взял бы геном одного слота. Слоты 1 и 2 идут вровень (990):
    // при равенстве обязано остаться меньшее место.
    const cards = explainSynthetic(oneNicheEliteInput());

    expect(cards.map((card) => card.eliteIndex)).toEqual([0, 1, 2]);
    expect(cards.map((card) => card.id)).toEqual(['w2-e0', 'w2-e1', 'w2-e2']);
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        expect(cards[i].id, `id карт ${i} и ${j}`).not.toBe(cards[j].id);
        expect(cards[i].eliteIndex, `элита карт ${i} и ${j}`).not.toBe(cards[j].eliteIndex);
      }
    }
    // Ниша третьей карты повторяет нишу второй — это D227 дословно: неиспользованных ниш не
    // осталось, и берётся следующий по `value` элит той же ниши.
    expect(cards[2].niche).toBe(cards[1].niche);
  });

  it('Карты детерминированы из телеметрии: id берёт целевую волну, а gen — номер поколения (D26, D228)', () => {
    const input = oneCandidateInput();
    // Седьмой параметр и счётчик поколений — два разных числа, и вход это утверждает: на равных
    // (волна 2 при поколении 1) подстановка одного вместо другого не меняет ни одной карты.
    expect(input.population.generation + 1).not.toBe(FOREIGN_WAVE);

    const cards = explainSynthetic(input, FOREIGN_WAVE);

    // `id` собран из ЦЕЛЕВОЙ волны `w + 1` — той же, что получает `composeWave` (D26, D228).
    expect(cards.map((card) => card.id)).toEqual(['w7-e0', 'w7-e1', 'w7-e2']);
    // `gen` — переход «поколение N → N+1» оценённой популяции, и волной он не двигается (§8.2, §8.4).
    expect(cards.map((card) => card.gen)).toEqual([2, 2, 2]);
  });

  it('Карты детерминированы из телеметрии: кандидат от третьей мутации участвует в отборе (§8.3)', () => {
    const input = threeMutationsInput();
    expect(mutatedCount(input.population, CHILD_SLOT)).toBe(MUTATED_STRIDE);

    const cards = explainSynthetic(input);

    // Третье место строки несёт поведенческий ген, и множитель 1,5 делает его `score` наибольшим
    // из трёх (22 против 15 у обеих статистик): карта маршрута обязана быть первой. Прочитай
    // `explain` только два первых места — первой стала бы `T_HP`, а `T_ROUTE` не появилась бы.
    expect(cards[0].template).toBe('T_ROUTE');
    expect(cards[0].gene).toBe(GENE.path_preference);
    // Два первых места лежат в той же нише, и правило «≤ 1 карта на нишу» снимает их обоих —
    // оставшиеся два места берёт закрепление (§8.14, D227).
    expect(cards.map((card) => card.template)).toEqual(['T_ROUTE', 'T_CONSOLIDATE', 'T_CONSOLIDATE']);
  });

  it('Карты детерминированы из телеметрии: положительный счётчик за длиной расстановки шаблона не даёт (D234)', () => {
    // Приём теста T-0.4.1 «победитель вне длины расстановки не даёт башни из воздуха», перенесённый
    // на ворота `fillable`: там та же граница выписана ещё дважды, по массиву на шаблон.
    const beyondTowers = explainSynthetic(zoneBeyondLayoutInput());
    expect(beyondTowers).toHaveLength(CARDS_PER_GENERATION);
    expect(beyondTowers.map((card) => card.template)).not.toContain('T_SPEED');

    const beyondLandmarks = explainSynthetic(chokeBeyondBiomeInput());
    expect(beyondLandmarks).toHaveLength(CARDS_PER_GENERATION);
    expect(beyondLandmarks.map((card) => card.template)).not.toContain('T_CHOKE');
  });

  it('Карты детерминированы из телеметрии: башню зоны называет максимум ВНУТРИ расстановки (D242)', () => {
    // Внутри расстановки максимум тиков зоны у тучной клетки (слот 1), за её длиной — 9000 тиков у
    // слота 3, которого в расстановке нет. Карта обязана назвать первую и напечатать её разницу.
    const cards = explainSynthetic(zoneWithinAndBeyondInput());

    expect(cards[0].template).toBe('T_SPEED');
    expect(cards[0].params.tower_name).toBe(zoneLayout().towers[ZONE_LAYOUT_MAST_CELL].type);
    expect(cards[0].params.sec).toBe(ZONE_CARD_SEC);
  });

  it('Карты детерминированы из телеметрии: негодный вход explain отвергает явной ошибкой (§8.7, D228)', () => {
    const input = oneCandidateInput();

    // Оценок не столько, сколько слотов популяции: массивы пришли от разных вызовов (§8.7).
    expectInputRejected(
      () => explainWith(input, { fitness: input.fitness.slice(0, POPULATION_SIZE - 1) }),
      /приспособленностей/,
    );

    // Место элиты указывает за популяцию и под неё: `elite` — индексы ЭТОЙ популяции (D31).
    expectInputRejected(() => explainWith(input, { elite: elitePointingAt(input, POPULATION_SIZE) }), /вне популяции/);
    expectInputRejected(() => explainWith(input, { elite: elitePointingAt(input, -1) }), /вне популяции/);

    // Волна — целое ≥ 1: без проверки `explain(…, 0)` выпустил бы карты с `id` вида «w0-e0», а
    // `explain(…, NaN)` — «wNaN-e0», и обе строки уехали бы в снапшот реплея и в `composeWave`.
    expectInputRejected(() => explainWith(input, { wave: 0 }), /D228/);
    expectInputRejected(() => explainWith(input, { wave: 1.5 }), /D228/);
    expectInputRejected(() => explainWith(input, { wave: Number.NaN }), /D228/);

    // Родитель кандидата лежит за популяцией: сравнивать потомка не с чем, а тихий слот 0 подставил
    // бы карте чужую дельту и чужой прирост (§8.3).
    const orphan = oneCandidateInput();
    orphan.population.parentIndex[CHILD_SLOT] = POPULATION_SIZE;
    expectInputRejected(() => explainSynthetic(orphan), /вне популяции/);
  });
});
