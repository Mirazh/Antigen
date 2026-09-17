/**
 * T-0.4.1 · атрибуция, имя линии, ориентир, контрмеры. Файл заводит эта карточка; T-0.4.2, T-0.4.3
 * и T-0.4.4 дополняют его своими блоками.
 *
 * Все тесты названы формулировкой критерия карточки («Атрибуция и имена»), чтобы фильтр `-t` нашёл
 * их все одной строкой: три проверки самого критерия стоят первыми, остальные закрывают решения
 * D231, D232, D233, D234, D235, D241 и D148, которых критерий не видит.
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

import { GENE_COUNT } from '../src/content/biome';
import type { Arsenal } from '../src/explain/attribution';
import { attribute, counterHints, nearestLandmark, nicheName } from '../src/explain/attribution';
import type { Population } from '../src/evolve/population';
import { emptyPopulation } from '../src/evolve/population';
import type { GeneName, Genome } from '../src/genome/genome';
import { GENE, toStorage, wildTypeGenome } from '../src/genome/genome';
import type { Attribution } from '../src/sim/wave-spec';
import { emptyTelemetry } from '../src/sim/telemetry';

import { testBiome, testContent, testLayout } from './fixtures/wave';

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
