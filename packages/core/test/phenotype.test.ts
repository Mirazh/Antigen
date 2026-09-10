/**
 * T-0.2.2 · геном, фенотип и квантование визуала.
 *
 * Два теста критерия стоят первыми и названы дословно формулировкой карточки; остальные закрывают
 * то, что критерий не видит: единицы `GENE_RANGE`, порядок `GENE` против `GENE_IDS`, дикий тип как
 * набор умолчаний (а не нулевой массив), нестрогий порог флагового гена (D163) и одно округление
 * в конце `genomeCost` (D80).
 *
 * Оба примера критерия стоят на `size` = 1.0, где `sizeMul` равен 1000, и на дикому типу, где все
 * запертые гены равны умолчанию, — то есть ряд §7.6 и десять строк корзин запертых генов в них
 * невидимы. Их закрывают отдельные тесты: ряд `sizeMul` на трёх точках с `size` ≠ 1.0 (оба конца
 * ряда и середина), семь полей поведения `Phenotype` и по точке с каждой стороны каждого порога
 * таблицы ART §4.1 у запертых генов. Без них заглушка «`sizeMulPermille` всегда 1000» и
 * «`q[GENE.camouflage] = 0`» проходят весь файл насквозь, а `speedUnitsPerTick` с T-0.2.5 входит
 * в `hashState`.
 *
 * Того же порядка требование к прототипным генам, и критерий карточки его не покрывает: он берёт
 * по одному порогу на строку и только у `resist_kinetic`, оставляя шесть порогов из четырнадцати
 * и обе корзины `resist_oxidative`/`resist_enzymatic` ненаблюдаемыми. Их закрывает отдельный тест
 * по всем четырнадцати порогам таблицы. Мера достаточности всего файла — мутационная: сдвиг любого
 * элемента любой таблицы порогов `quantize.ts` на единицу, обнуление любой из 22 корзин и сдвиг
 * коэффициентов §7.6 (30 тиков захвата, 8 DPS токсина) обязаны ронять прогон.
 *
 * Эталоны выписаны числами. Считать их в тесте той же формулой, что и в коде, значит проверять,
 * что код равен самому себе: числа взяты из таблицы §7.6 («Панцирные» — 24 / 60 / 54, дикий тип —
 * 10 / 40 / 61; ряд `sizeMul` — 1133 / 912 / 785), из таблицы корзин ART §4.1 и из таблицы C5
 * через `genes.json`.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT, GENE_IDS } from '../src/content/biome';
import type { GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { Genome } from '../src/genome/genome';
import { GENE, genomeAt, wildTypeGenome } from '../src/genome/genome';
import { creatureCost, derivePhenotype, effectiveGeneValue, flowFieldClass, genomeCost } from '../src/genome/phenotype';
import { CHOKE_PAUSE_EDGES, LATENCY_EDGES, quantizeForVisual, visualKey } from '../src/genome/quantize';
import { fnv1a32Words } from '../src/hash/fnv';
import { roundHalfUp } from '../src/math/int';

/** Прототипный контент из `packages/content/data` — зовётся дважды: проверка отсутствия общего состояния. */
function loadFixtureContent(): ReturnType<typeof loadContent> {
  return loadContent({
    biomes: biomesJson as unknown as Record<string, BiomeJson>,
    towers: towersJson as unknown as Record<string, TowerJson>,
    genes: genesJson as unknown as Record<string, GeneJson>,
    tuning: tuningJson as unknown as TuningJson,
  });
}

const content = loadFixtureContent();

/**
 * Геном «Панцирных» из §7.6: `armor_shell` 12, `resist_kinetic` 0.4, `hp` 1.5, `speed` 0.9,
 * остальное — умолчания. Значения записаны в единицах хранения `Genome`: непрерывные гены в
 * промилле, `armor_shell` целым (C5, §7.2).
 */
function armouredGenome(): Genome {
  const g = wildTypeGenome(content);
  g[GENE.speed] = 900;
  g[GENE.hp] = 1500;
  g[GENE.resist_kinetic] = 400;
  g[GENE.armor_shell] = 12;
  return g;
}

/** Дикий тип с одним переставленным геном — вход обоих тестов квантования. */
function wildWith(gene: number, value: number): Genome {
  const g = wildTypeGenome(content);
  g[gene] = value;
  return g;
}

/** Корзина одного гена у дикого типа с этим геном, переставленным в `value`. */
function bucketOf(gene: number, value: number): number {
  return quantizeForVisual(wildWith(gene, value))[gene];
}

// ── Критерий карточки ────────────────────────────────────────────────────────────────────────

it('проверочный пример «Панцирные» из §7.6 сходится', () => {
  const armoured = armouredGenome();
  const armouredPheno = derivePhenotype(armoured, content);

  // Стоимость: 7.2 (armor_shell) + 4 (resist_kinetic) + 4 (hp) − 1.5 (speed) = 13.7, плюс
  // BASE_COST 10 → roundHalfUp(23700) = 24 (D80, якорь решения).
  expect(genomeCost(armoured, content)).toBe(24);
  expect(creatureCost(content, armoured)).toBe(24);
  expect(armouredPheno.biomassCost).toBe(24);
  expect(armouredPheno.maxHp).toBe(60);
  expect(armouredPheno.speedUnitsPerTick).toBe(54);

  // Колонка «Дикий тип» той же таблицы: HP 40, скорость 61 ед./тик, стоимость 10.
  const wild = wildTypeGenome(content);
  const wildPheno = derivePhenotype(wild, content);
  expect(genomeCost(wild, content)).toBe(10);
  expect(wildPheno.biomassCost).toBe(10);
  expect(wildPheno.maxHp).toBe(40);
  expect(wildPheno.speedUnitsPerTick).toBe(61);
});

it('два генома внутри одной корзины таблицы ART §4.1 дают один visualKey, а переход через границу его меняет', () => {
  // Стойкость: «<0,1 пусто · 0,1–0,3: 1/3 · 0,3–0,55: 2/3 · ≥0,55: весь сектор». Границы
  // полуоткрыты снизу — это единственное чтение, при котором 0,3 не попадает в две корзины сразу.
  const low = wildWith(GENE.resist_kinetic, 150);
  const alsoLow = wildWith(GENE.resist_kinetic, 299);
  const across = wildWith(GENE.resist_kinetic, 300);
  expect(visualKey(alsoLow)).toBe(visualKey(low));
  expect(visualKey(across)).not.toBe(visualKey(low));

  // Скорость: «<0,9: 1 жгутик · 0,9–1,2: 2 · 1,2–1,6: 3 · ≥1,6: 4».
  const slow = wildWith(GENE.speed, 900);
  const alsoSlow = wildWith(GENE.speed, 1199);
  const faster = wildWith(GENE.speed, 1200);
  expect(visualKey(alsoSlow)).toBe(visualKey(slow));
  expect(visualKey(faster)).not.toBe(visualKey(slow));

  // Живучесть: «≤0,8 · 0,8–1,5 · 1,5–2,5 · >2,5» — здесь границы, наоборот, полуоткрыты сверху,
  // потому что крайние записи строки читаются как `≤` и `>`.
  const tough = wildWith(GENE.hp, 1500);
  const alsoTough = wildWith(GENE.hp, 900);
  const tougher = wildWith(GENE.hp, 1501);
  expect(visualKey(alsoTough)).toBe(visualKey(tough));
  expect(visualKey(tougher)).not.toBe(visualKey(tough));
});

// ── Фенотип: остальные поля объявления §7.6 ──────────────────────────────────────────────────

describe('derivePhenotype', () => {
  it('проводит скорость и HP через ряд sizeMul §7.6, а не через один множитель', () => {
    // Оба примера критерия («Панцирные» и дикий тип) стоят на `size` = 1.0, где `sizeMul` равен
    // 1000 и ряд невидим: заглушка «всегда 1000» и потерянный множитель `size` в `maxHp` проходят
    // их насквозь. Здесь `size` ≠ 1.0 на трёх точках ряда, включая оба его конца.
    //
    // Эталоны выписаны руками из ряда §7.6 (0.7 → 1133, 1.3 → 912, 2.0 → 785) и формул той же
    // таблицы: `trunc(61 × speed × sizeMul / 10⁶)` и `trunc(40 × hp × size / 10⁶)`.

    // size 0.7 — начало ряда: trunc(61 × 1000 × 1133 / 10⁶) = trunc(69,113) = 69;
    //                         trunc(40 × 1000 × 700 / 10⁶) = 28.
    const small = derivePhenotype(wildWith(GENE.size, 700), content);
    expect(small.speedUnitsPerTick).toBe(69);
    expect(small.maxHp).toBe(28);

    // size 1.3 — середина ряда: trunc(61 × 1000 × 912 / 10⁶) = trunc(55,632) = 55;
    //                           trunc(40 × 1000 × 1300 / 10⁶) = 52.
    const mid = derivePhenotype(wildWith(GENE.size, 1300), content);
    expect(mid.speedUnitsPerTick).toBe(55);
    expect(mid.maxHp).toBe(52);

    // size 2.0 — конец ряда: trunc(61 × 1000 × 785 / 10⁶) = trunc(47,885) = 47;
    //                        trunc(40 × 1000 × 2000 / 10⁶) = 80.
    const large = derivePhenotype(wildWith(GENE.size, 2000), content);
    expect(large.speedUnitsPerTick).toBe(47);
    expect(large.maxHp).toBe(80);
  });

  it('перемножает speed, hp и sizeMul вместе, а не по отдельности', () => {
    const g = wildTypeGenome(content);
    g[GENE.speed] = 1400;
    g[GENE.hp] = 2000;
    g[GENE.size] = 1600;
    const p = derivePhenotype(g, content);
    // sizeMul[1.6] = 848: trunc(61 × 1400 × 848 / 10⁶) = trunc(72,4192) = 72.
    expect(p.speedUnitsPerTick).toBe(72);
    // trunc(40 × 2000 × 1600 / 10⁶) = 128.
    expect(p.maxHp).toBe(128);
  });

  it('берёт burrowTicks максимумом из 60×burrow и времени прохода клетки под тканью', () => {
    // §7.6: `burrowTicks = max(60 × burrow / 1000, ticksPerCell / 0.6)`. У дикого типа
    // `speedUnitsPerTick` = 61, поэтому проход клетки — trunc(1024 / 61) = 16 тиков, а под тканью
    // (×0.6) — trunc(16 × 1000 / 600) = 26. Ниже 26 поле не опускается.
    expect(derivePhenotype(wildWith(GENE.burrow, 400), content).burrowTicks).toBe(26); // 60×0,4 = 24 < 26
    // burrow 1.0 → 60 тиков: побеждает первое слагаемое.
    expect(derivePhenotype(wildWith(GENE.burrow, 1000), content).burrowTicks).toBe(60);
  });

  it('переносит в фенотип поведенческие поля запертых генов, а не оставляет нули', () => {
    // Семь полей объявления §7.6, которые тик читает как есть: промилле остаются промилле, целый
    // ген — целым. Значения попарно различны, поэтому перепутанный ген виден так же, как нулевой.
    const g = wildTypeGenome(content);
    g[GENE.regen] = 2500;
    g[GENE.decoy] = 600;
    g[GENE.swarm] = 800;
    g[GENE.tower_fear] = 450;
    g[GENE.group_size] = 5;
    g[GENE.path_preference] = -600;
    const p = derivePhenotype(g, content);
    expect(p.regenPermillePerTick).toBe(2500);
    expect(p.decoyPermille).toBe(600);
    expect(p.swarmPermille).toBe(800);
    expect(p.towerFearPermille).toBe(450);
    expect(p.groupSize).toBe(5);
    expect(p.pathPreferencePermille).toBe(-600);
  });

  it('кладёт в resist базовые стойкости в порядке kinetic, oxidative, enzymatic, signal', () => {
    const g = wildTypeGenome(content);
    g[GENE.resist_kinetic] = 400;
    g[GENE.resist_oxidative] = 100;
    g[GENE.resist_enzymatic] = 200;
    g[GENE.resist_signal] = 300;
    const p = derivePhenotype(g, content);
    expect(Array.from(p.resist)).toEqual([400, 100, 200, 300]);
  });

  it('зажимает стойкость сверху 800 ‰ и не вычитает метку', () => {
    const p = derivePhenotype(wildWith(GENE.resist_kinetic, 900), content);
    expect(p.resist[0]).toBe(800);
  });

  it('оставляет в armorShell сырое значение гена, а не armorEff по типу урона', () => {
    expect(derivePhenotype(wildWith(GENE.armor_shell, 12), content).armorShell).toBe(12);
  });

  it('переводит секунды флаговых генов в тики по 20 на секунду', () => {
    const g = wildTypeGenome(content);
    g[GENE.choke_pause] = 1500;
    g[GENE.latency] = 2500;
    const p = derivePhenotype(g, content);
    expect(p.chokePauseTicks).toBe(30);
    expect(p.latencyTicks).toBe(50);
  });

  it('считает поля запертых генов, а не обнуляет их', () => {
    const g = wildTypeGenome(content);
    g[GENE.camouflage] = 800;
    g[GENE.split_on_death] = 2;
    g[GENE.spores] = 350;
    g[GENE.toxin] = 500;
    g[GENE.burrow] = 400;
    g[GENE.size] = 2000;
    const p = derivePhenotype(g, content);
    expect(p.acquireDelayTicks).toBe(24); // trunc(30 × 800 / 1000)
    expect(p.splitCount).toBe(2);
    expect(p.sporeChancePermille).toBe(350);
    expect(p.toxinDps).toBe(4); // trunc(8 × 500 / 1000)
    expect(p.burrowEnabled).toBe(true);
    // Вторая сторона предиката: без неё мутант `burrow >= 0` делает флаг константой true и
    // проходит весь прогон зелёным. На флаге висит второе поле flow-field и проходимость
    // барьера (§7.6, C3), то есть ошибка стоила бы класса поля, а не одного булева.
    expect(derivePhenotype(wildTypeGenome(content), content).burrowEnabled).toBe(false);
    expect(derivePhenotype(wildWith(GENE.burrow, 1), content).burrowEnabled).toBe(true);
    expect(p.aoeHitRadiusPermille).toBe(250); // 0.25 × (2.0 − 1.0) клетки
  });

  it('закрепляет коэффициенты §7.6: 30 тиков захвата на единицу camouflage и 8 DPS на единицу toxin', () => {
    // Тест выше стоит на camouflage 0,8 и toxin 0,5, где усечение съедает разницу коэффициентов:
    // trunc(30 × 0,8) и trunc(31 × 0,8) оба дают 24, trunc(8 × 0,5) и trunc(9 × 0,5) оба дают 4.
    // То есть обнуление поля он ловит, а подменённый коэффициент — нет. Точка `v = 1.0` делит
    // ровно: множитель виден в результате как есть.
    //
    // Эталоны — числами из документов: §7.6 «`acquireDelayTicks` = 30 × camouflage / 1000», C5
    // строка `toxin` «башне/стене в соседней клетке 8·v DPS».
    const g = wildTypeGenome(content);
    g[GENE.camouflage] = 1000;
    g[GENE.toxin] = 1000;
    const p = derivePhenotype(g, content);
    expect(p.acquireDelayTicks).toBe(30);
    expect(p.toxinDps).toBe(8);
  });

  it('не отдаёт минус ноль в aoeHitRadiusPermille при size чуть ниже 1,0', () => {
    // `aoeHitRadiusPermille = trunc(250 × (size − 1000) / 1000)` — единственное место фенотипа, где
    // числитель знакопеременный и по модулю меньше делителя: на size 0,997–0,999 частное лежит в
    // (−1, 0), и голый `Math.trunc` вернул бы −0. §17.2 требует «результат — `| 0` после проверки
    // диапазона» именно за этим (та же причина у хвостового `| 0` в `roundHalfUp`): арифметика −0
    // от 0 не отличает, а `Object.is`, снапшот и сериализация фенотипа — отличают.
    //
    // Значения достижимы: `size` мутирует с дня 3 шагом в единицах хранения по диапазону 0,7–2,0.
    for (const size of [997, 998, 999]) {
      const p = derivePhenotype(wildWith(GENE.size, size), content);
      expect(Object.is(p.aoeHitRadiusPermille, -0)).toBe(false);
      expect(p.aoeHitRadiusPermille).toBe(0);
    }
    // Соседние точки той же строки §7.6 остаются на месте: знак не потерян вместе с −0.
    expect(derivePhenotype(wildWith(GENE.size, 1000), content).aoeHitRadiusPermille).toBe(0);
    expect(derivePhenotype(wildWith(GENE.size, 996), content).aoeHitRadiusPermille).toBe(-1);
    expect(derivePhenotype(wildWith(GENE.size, 700), content).aoeHitRadiusPermille).toBe(-75);
  });

  it('не назначает номер поля flow-field: его выдаёт startWave', () => {
    expect(derivePhenotype(wildTypeGenome(content), content).flowFieldClass).toBe(-1);
  });

  it('кладёт в visualKey тот же ключ, что даёт quantizeForVisual', () => {
    const g = armouredGenome();
    expect(derivePhenotype(g, content).visualKey).toBe(visualKey(g));
  });

  it('флаговый ген ниже порога не даёт поведения', () => {
    // Правило 9 C5 в редакции D204: третье место применения — сам вывод фенотипа. До него
    // `choke_pause` в полосе 0,05–0,3 давал `chokePauseTicks` больше нуля, то есть поведение
    // доставалось существу даром — без слагаемого `flat` в стоимости (D169) и без иконки.
    const choke = content.genes[GENE.choke_pause];
    const fear = content.genes[GENE.tower_fear];
    const latency = content.genes[GENE.latency];

    // Порог берётся из данных гена, а не из литерала в ядре. Флаговый ген — тот, у которого поле
    // `flagThreshold` есть вовсе; их ровно три (C5), и четвёртый уронит эту строку первой.
    const flagged: string[] = [];
    for (let i = 0; i < GENE_COUNT; i++) {
      if (content.genes[i].flagThreshold !== undefined) flagged.push(content.genes[i].id);
    }
    expect(flagged).toEqual(['gene:choke_pause', 'gene:tower_fear', 'gene:latency']);

    // Порог в единицах хранения генома: 0,3 с → 300 ‰, 0,1 → 100 ‰, 0,5 с → 500 ‰ (C5).
    expect(roundHalfUp((choke.flagThreshold ?? -1) * choke.scale * 1000)).toBe(300);
    expect(roundHalfUp((fear.flagThreshold ?? -1) * fear.scale * 1000)).toBe(100);
    expect(roundHalfUp((latency.flagThreshold ?? -1) * latency.scale * 1000)).toBe(500);

    // Ниже границы: поведения нет вовсе, хотя формулы §7.6 дали бы 5 тиков, 99 ‰ и 9 тиков.
    expect(derivePhenotype(wildWith(GENE.choke_pause, 299), content).chokePauseTicks).toBe(0);
    expect(derivePhenotype(wildWith(GENE.tower_fear, 99), content).towerFearPermille).toBe(0);
    expect(derivePhenotype(wildWith(GENE.latency, 499), content).latencyTicks).toBe(0);
    // И ген ниже порога не стоит ничего: обнуление и бесплатность — одно правило (D169, D204).
    expect(genomeCost(wildWith(GENE.choke_pause, 299), content)).toBe(10);

    // На самой границе порог нестрогий (D163): ген уже включён и уже стоит 1 биомассу.
    expect(derivePhenotype(wildWith(GENE.choke_pause, 300), content).chokePauseTicks).toBe(6);
    expect(derivePhenotype(wildWith(GENE.tower_fear, 100), content).towerFearPermille).toBe(100);
    expect(derivePhenotype(wildWith(GENE.latency, 500), content).latencyTicks).toBe(10);
    expect(genomeCost(wildWith(GENE.choke_pause, 300), content)).toBe(11);

    // Выше границы — ровно те же числа, что были до правки: она трогает только подпороговую полосу.
    expect(derivePhenotype(wildWith(GENE.choke_pause, 1500), content).chokePauseTicks).toBe(30);
    expect(derivePhenotype(wildWith(GENE.tower_fear, 450), content).towerFearPermille).toBe(450);
    expect(derivePhenotype(wildWith(GENE.latency, 2500), content).latencyTicks).toBe(50);

    // Дикий тип: все три флаговых гена — нули, то есть фикстура замера правкой не задета (D215).
    const wild = derivePhenotype(wildTypeGenome(content), content);
    expect(wild.chokePauseTicks).toBe(0);
    expect(wild.towerFearPermille).toBe(0);
    expect(wild.latencyTicks).toBe(0);

    // ⚠ Что именно закрыто этими строками, а что нет. У `choke_pause` и `latency` поле фенотипа
    // читает шаг тика (`step.ts`: `dormant` держится `latencyTicks`, `waiting` — `chokePauseTicks`),
    // поэтому для них «нет поля» и есть «нет поведения». У `tower_fear` читателя поля в симуляции
    // нет вовсе: единственное его поведение — `fear_penalty` в цене клетки flow-field (C5 ген 12,
    // C3), а геном туда попадает не фенотипом, а `flowFieldClass`, которая берёт ген СЫРЫМ.
    //
    // Отсюда следует прямое: на `tower_fear` правило 9 сегодня не действует НИГДЕ, и из трёх
    // флаговых генов C5 оно фактически работает на двух. Строка ниже — не «так и задумано», а
    // снимок открытого расхождения, который держит его на виду.
    //
    // D204 называет три места применения правила 9 — мутация, сокращение дельты, `derivePhenotype`,
    // — и `flowFieldClass` среди них не названа. Расширение правила на неё двигает цену пути, а с
    // ней маршрут и хэш волны на любой карте с выбором маршрута, то есть это решение ПРО ИГРУ и
    // ответ владельца, а не правка исполнителя. До ответа расхождение закреплено здесь строкой, а
    // не оставлено молчаливым: она покраснеет ровно в тот день, когда порог доберётся до второго
    // читателя, — и до того же дня карточку нельзя докладывать как «D204 внесено целиком».
    expect(derivePhenotype(wildWith(GENE.tower_fear, 99), content).towerFearPermille).toBe(0);
    expect(flowFieldClass(wildWith(GENE.tower_fear, 99)).towerFearPermille).toBe(99);
  });
});

// ── Правило 9 C5 на самой функции (D204) ─────────────────────────────────────────────────────

describe('effectiveGeneValue', () => {
  it('ген без порога проходит как есть', () => {
    // Ветка «`flagThreshold` не задан» сегодня мертва: `derivePhenotype` зовёт функцию поимённо на
    // трёх флаговых генах, и ни один прогон в неё не заходит. Функция экспортирована ровно затем,
    // что второе и третье места применения D204 — нормализация (T-0.3.2) и сокращение дельты
    // мутации — позовут её ПО ВСЕМ генам. Неверная ветка обнулила бы или исказила каждый
    // нефлаговый ген, то есть почти весь геном, оставив три флаговых верными: такую поломку не
    // видно ни в одном сегодняшнем тесте, а с T-0.3.2 она молча переписала бы отбор.
    //
    // Проверяется весь список сразу: у каждого гена своё значение, отличное и от соседних, и от
    // собственного индекса. Тогда «вернуть 0», «вернуть значение соседнего гена» и «вернуть индекс»
    // дают три разных красных, а не одно общее.
    const g = wildTypeGenome(content);
    for (let i = 0; i < GENE_COUNT; i++) g[i] = i + 1;

    const plain: string[] = [];
    for (let i = 0; i < GENE_COUNT; i++) {
      const gene = content.genes[i];
      if (gene.flagThreshold !== undefined) continue;
      plain.push(gene.id);
      expect(effectiveGeneValue(g, gene), `ген ${gene.id} прошёл не как есть`).toBe(i + 1);
    }
    // Нефлаговых генов девятнадцать — двадцать два минус три флаговых (C5). Без этой пары строк
    // пустой или укоротившийся список прошёл бы цикл выше молча.
    expect(GENE_COUNT).toBe(22);
    expect(plain).toHaveLength(19);

    // Обратная сторона того же входа: значения выше — единицы промилле, то есть ниже всех трёх
    // порогов C5 (300, 100, 500), и флаговые гены на нём обязаны обнулиться. Порог, применённый к
    // гену БЕЗ порога, обнулил бы вместе с ними каждую строку цикла.
    expect(effectiveGeneValue(g, content.genes[GENE.choke_pause])).toBe(0);
    expect(effectiveGeneValue(g, content.genes[GENE.tower_fear])).toBe(0);
    expect(effectiveGeneValue(g, content.genes[GENE.latency])).toBe(0);

    // И на осмысленных величинах, а не только на единицах: непрерывный ген хранится в промилле,
    // целочисленный — целым (C5, §7.2), и оба возвращаются нетронутыми.
    expect(effectiveGeneValue(wildWith(GENE.speed, 1500), content.genes[GENE.speed])).toBe(1500);
    expect(effectiveGeneValue(wildWith(GENE.hp, 500), content.genes[GENE.hp])).toBe(500);
    expect(effectiveGeneValue(wildWith(GENE.armor_shell, 12), content.genes[GENE.armor_shell])).toBe(12);
    // Ноль у гена без порога — тоже ноль, а не «сброшен как подпороговый»: две ветки не должны
    // сойтись случайно на самом частом значении генома.
    expect(effectiveGeneValue(wildWith(GENE.armor_shell, 0), content.genes[GENE.armor_shell])).toBe(0);
  });
});

// ── Стоимость генома (D80, D163) ─────────────────────────────────────────────────────────────

describe('genomeCost', () => {
  it('начисляет flat флагового гена ровно на пороге (D163)', () => {
    // choke_pause: «1 при v ≥ 0.3 с». На пороге ген активен и стоит 1 биомассу.
    expect(genomeCost(wildWith(GENE.choke_pause, 300), content)).toBe(11);
    expect(genomeCost(wildWith(GENE.choke_pause, 299), content)).toBe(10);
  });

  it('округляет один раз в конце, а не каждое слагаемое', () => {
    // Одно слагаемое границу трактовок не переходит: armor_shell 1 → +0.6 (10.6) и armor_shell 2 →
    // +1.2 (11.2) дают 11 и при округлении суммы, и при округлении слагаемого.
    expect(genomeCost(wildWith(GENE.armor_shell, 1), content)).toBe(11);
    expect(genomeCost(wildWith(GENE.armor_shell, 2), content)).toBe(11);

    // Различает трактовки только геном, у которого дробные части складываются: speed 0.96 даёт
    // 15·(0,96 − 1) = −0,6, armor_shell 4 даёт 0,6·4 = +2,4. Норма D80 («один roundHalfUp от
    // 10000 + Σ») считает 10 − 0,6 + 2,4 = 11,8 → 12. Поштучное округление слагаемых округлило бы
    // −0,6 → −1 и +2,4 → +2 и дало бы 11: этот вход — единственный страж порядка округления.
    const g = wildTypeGenome(content);
    g[GENE.speed] = 960;
    g[GENE.armor_shell] = 4;
    expect(genomeCost(g, content)).toBe(12);
  });

  it('не опускается ниже четырёх биомасс', () => {
    const g = wildTypeGenome(content);
    g[GENE.speed] = 600; // −6
    g[GENE.hp] = 500; //   −4
    expect(genomeCost(g, content)).toBe(4);
  });

  it('держит нижний предел возврата (`cost.floor`) у mutability', () => {
    // Таблица C5 начисляет `3·(v−1)` только при v > 1: при v = 0.5 предел 0 гасит скидку −1.5.
    expect(genomeCost(wildWith(GENE.mutability, 500), content)).toBe(10);
    expect(genomeCost(wildWith(GENE.mutability, 2000), content)).toBe(13);
  });

  it('совпадает с creatureCost при обратном порядке аргументов', () => {
    const g = armouredGenome();
    expect(creatureCost(content, g)).toBe(genomeCost(g, content));
  });
});

// ── Таблицы генома ───────────────────────────────────────────────────────────────────────────

describe('genome', () => {
  it('GENE совпадает с GENE_IDS поимённо', () => {
    expect(Object.keys(GENE)).toHaveLength(GENE_COUNT);
    for (let i = 0; i < GENE_COUNT; i++) {
      const name = GENE_IDS[i].slice('gene:'.length);
      expect(GENE[name as keyof typeof GENE]).toBe(i);
    }
  });

  it('дикий тип несёт умолчания всех 22 генов, а не нули', () => {
    const g = wildTypeGenome(content);
    expect(g).toHaveLength(GENE_COUNT);
    expect(g[GENE.speed]).toBe(1000);
    expect(g[GENE.hp]).toBe(1000);
    expect(g[GENE.size]).toBe(1000);
    expect(g[GENE.mutability]).toBe(1000);
    expect(g[GENE.group_size]).toBe(2);
    expect(g[GENE.resist_kinetic]).toBe(0);
  });

  it('GENE_RANGE даёт (max − min) в единицах хранения генома', () => {
    const range = content.GENE_RANGE;
    expect(range[GENE.speed]).toBe(1400);
    expect(range[GENE.hp]).toBe(3500);
    expect(range[GENE.size]).toBe(1300);
    expect(range[GENE.mutability]).toBe(1500);
    expect(range[GENE.group_size]).toBe(7);
    expect(range[GENE.armor_shell]).toBe(30);
    expect(range[GENE.path_preference]).toBe(2000);
  });

  it('GENE_INT помечает ровно три целочисленных гена', () => {
    const int = content.GENE_INT;
    const flagged: string[] = [];
    for (let i = 0; i < GENE_COUNT; i++) if (int[i] === 1) flagged.push(GENE_IDS[i]);
    expect(flagged).toEqual(['gene:group_size', 'gene:armor_shell', 'gene:split_on_death']);
  });

  it('собирает GENE_RANGE и GENE_INT один раз при загрузке контента', () => {
    // Контракт карточки и §8.17 записаны индексацией (`GENE_RANGE[i]`), а не вызовом: обе таблицы —
    // поля `ContentIndex`, собранные `loadContent`. Тождество ссылки — это и есть «один раз»:
    // функция, строящая массив на каждый вызов, здесь бы упала.
    expect(content.GENE_RANGE).toBe(content.GENE_RANGE);
    expect(content.GENE_INT).toBe(content.GENE_INT);

    // И при этом никакого общего состояния: второй индекс несёт свои массивы с теми же числами.
    const second = loadFixtureContent();
    expect(second.GENE_RANGE).not.toBe(content.GENE_RANGE);
    expect(Array.from(second.GENE_RANGE)).toEqual(Array.from(content.GENE_RANGE));
    expect(Array.from(second.GENE_INT)).toEqual(Array.from(content.GENE_INT));
  });

  it('genomeAt отдаёт вид на 22 слова популяции, а не копию', () => {
    const genomes = new Int32Array(3 * GENE_COUNT);
    genomes[2 * GENE_COUNT + GENE.speed] = 1234;
    const g = genomeAt({ genomes }, 2);
    expect(g).toHaveLength(GENE_COUNT);
    expect(g[GENE.speed]).toBe(1234);
    g[GENE.hp] = 777;
    expect(genomes[2 * GENE_COUNT + GENE.hp]).toBe(777);
  });

  it('flowFieldClass проецирует поля ClassParams из генома', () => {
    const g = wildTypeGenome(content);
    g[GENE.burrow] = 400;
    g[GENE.resist_signal] = 300;
    g[GENE.tower_fear] = 200;
    g[GENE.path_preference] = -600;
    // Четыре промилле формулы `cost_k` плюс два поля, которые T-0.2.4 добавила вместе с
    // `expectedDamage`: сам геном (стойкости и оболочка для `dpsEffective`, §5.3) и скорость
    // класса (`crossTicks = 1024 / speedUnitsPerTick`). Скорость обязана совпадать с полем
    // фенотипа: выражение §7.6 у них общее.
    expect(flowFieldClass(g)).toEqual({
      burrowPermille: 400,
      resistSignalPermille: 300,
      towerFearPermille: 200,
      pathPreferencePermille: -600,
      genome: g,
      speedUnitsPerTick: 61,
    });
    expect(flowFieldClass(g).speedUnitsPerTick).toBe(derivePhenotype(g, content).speedUnitsPerTick);
  });
});

// ── Квантование визуала ──────────────────────────────────────────────────────────────────────

describe('quantizeForVisual', () => {
  it('даёт 22 корзины и хэшируется пословно тем же fnv1a32Words', () => {
    const q = quantizeForVisual(armouredGenome());
    expect(q).toHaveLength(GENE_COUNT);
    expect(visualKey(armouredGenome())).toBe(fnv1a32Words(q));
  });

  it('кладёт дикий тип в корзины «нет отклонения»', () => {
    const q = quantizeForVisual(wildTypeGenome(content));
    expect(Array.from(q)).toEqual([
      1, // speed 1.0 → 0,9–1,2: два жгутика
      1, // hp 1.0 → 0,8–1,5: диск 0,45r
      0, // resist_kinetic 0 → сектор пуст
      0, // resist_oxidative
      0, // resist_enzymatic
      1, // group_size 2 → линии-связи есть
      0, // path_preference 0 → наклон 0°
      0, // choke_pause 0 → иконки нет
      0, // armor_shell 0 → кольцо 1 px
      10, // size 1.0 → радиус тела 10 px
      0, // regen 0
      0, // resist_signal 0
      0, // tower_fear 0
      0, // decoy 0
      0, // swarm 0
      0, // burrow 0
      0, // split_on_death 0 → круг
      0, // camouflage 0 → alpha 1,0
      0, // spores 0
      0, // toxin 0
      0, // latency 0
      0, // mutability 1.0 → мерцания нет
    ]);
  });

  it('квантует прототипные гены по всем порогам ART §4.1: speed, hp, три стойкости, armor_shell', () => {
    // Критерий карточки берёт по одному порогу на строку (speed 1,2 · hp 1,5 · resist 0,3 —
    // и только у `resist_kinetic`), поэтому шесть из четырнадцати порогов таблицы не переходит
    // ни один тест: сдвиг такого порога на единицу оставляет прогон зелёным, а корзины
    // `resist_oxidative` и `resist_enzymatic` не наблюдаемы вовсе — дикий тип держит их на нуле.
    // Это гены прототипа (индексы 0–4 и 8): они мутируют уже в фазе 0, и выпавшая корзина
    // разведёт «до/после» карты мутации с телом на поле и с кэшем `GraphicsContext` дня 5.
    //
    // Ниже — по точке с каждой стороны каждого порога; все значения внутри диапазонов C5
    // (speed 0,6–2,0 · hp 0,5–4,0 · стойкости 0–0,8 · armor_shell 0–30), то есть достижимы.

    // `speed` — жгутики: «<0,9: 1 · 0,9–1,2: 2 · 1,2–1,6: 3 · ≥1,6: 4». Границы полуоткрыты снизу.
    expect(bucketOf(GENE.speed, 899)).toBe(0);
    expect(bucketOf(GENE.speed, 900)).toBe(1);
    expect(bucketOf(GENE.speed, 1199)).toBe(1);
    expect(bucketOf(GENE.speed, 1200)).toBe(2);
    expect(bucketOf(GENE.speed, 1599)).toBe(2);
    expect(bucketOf(GENE.speed, 1600)).toBe(3);

    // `hp` — внутренний диск: «0,30r (≤0,8) · 0,45r (0,8–1,5) · 0,60r (1,5–2,5) · 0,75r (>2,5)».
    // Здесь границы полуоткрыты сверху: крайние записи строки читаются как `≤` и `>`.
    expect(bucketOf(GENE.hp, 800)).toBe(0);
    expect(bucketOf(GENE.hp, 801)).toBe(1);
    expect(bucketOf(GENE.hp, 1500)).toBe(1);
    expect(bucketOf(GENE.hp, 1501)).toBe(2);
    expect(bucketOf(GENE.hp, 2500)).toBe(2);
    expect(bucketOf(GENE.hp, 2501)).toBe(3);

    // Три стойкости — три сектора одного кольца, и три строки таблицы дословно совпадают:
    // «<0,1 пусто · 0,1–0,3: 1/3 сектора · 0,3–0,55: 2/3 · ≥0,55: весь сектор». Проверяются все
    // три гена, а не один: у каждого своя строка `quantizeForVisual`, и выпавшая молчит.
    for (const resist of [GENE.resist_kinetic, GENE.resist_oxidative, GENE.resist_enzymatic]) {
      expect(bucketOf(resist, 99)).toBe(0);
      expect(bucketOf(resist, 100)).toBe(1);
      expect(bucketOf(resist, 299)).toBe(1);
      expect(bucketOf(resist, 300)).toBe(2);
      expect(bucketOf(resist, 549)).toBe(2);
      expect(bucketOf(resist, 550)).toBe(3);
    }

    // `armor_shell` — толщина кольца: «0–2: 1 px · 3–9: 2 px · 10–19: 3,5 px · 20–30: 5 px».
    // Ген целый, отрезки заданы концами, поэтому границы полуоткрыты сверху.
    expect(bucketOf(GENE.armor_shell, 2)).toBe(0);
    expect(bucketOf(GENE.armor_shell, 3)).toBe(1);
    expect(bucketOf(GENE.armor_shell, 9)).toBe(1);
    expect(bucketOf(GENE.armor_shell, 10)).toBe(2);
    expect(bucketOf(GENE.armor_shell, 19)).toBe(2);
    expect(bucketOf(GENE.armor_shell, 20)).toBe(3);

    // Корзина — не самоцель: переход через порог обязан сдвинуть ключ кэша внешности. Обе
    // стойкости, которых не было в критерии, проверяются и по ключу.
    expect(visualKey(wildWith(GENE.resist_oxidative, 550))).not.toBe(visualKey(wildWith(GENE.resist_oxidative, 549)));
    expect(visualKey(wildWith(GENE.resist_enzymatic, 100))).not.toBe(visualKey(wildWith(GENE.resist_enzymatic, 99)));
  });

  it('квантует запертые гены с несколькими корзинами: camouflage, resist_signal, mutability', () => {
    // Дикий тип стоит на умолчании каждого из этих генов, то есть в корзине 0: тест «кладёт дикий
    // тип в корзины «нет отклонения»» их строки не различает вовсе. Точки ниже — по одной на
    // каждую корзину строки ART §4.1, с обеих сторон каждого порога.

    // `camouflage` — alpha: «<0,1: 1,0 · 0,1–0,4: 0,8 · 0,4–0,7: 0,6 · ≥0,7: 0,5».
    expect(bucketOf(GENE.camouflage, 99)).toBe(0);
    expect(bucketOf(GENE.camouflage, 100)).toBe(1);
    expect(bucketOf(GENE.camouflage, 400)).toBe(2);
    expect(bucketOf(GENE.camouflage, 700)).toBe(3);

    // `resist_signal` — тёмный сплошной контур: «<0,3: — · ≥0,3: 2 px · ≥0,7: 3 px».
    expect(bucketOf(GENE.resist_signal, 299)).toBe(0);
    expect(bucketOf(GENE.resist_signal, 300)).toBe(1);
    expect(bucketOf(GENE.resist_signal, 700)).toBe(2);

    // `mutability` — мерцание: «≤1,2 нет · 1,2–1,6: ±10 % · >1,6: ±20 %». Здесь границы
    // полуоткрыты сверху (крайние записи строки читаются как `≤` и `>`), поэтому 1,2 и 1,6 —
    // ещё нижняя корзина, а не верхняя.
    expect(bucketOf(GENE.mutability, 1200)).toBe(0);
    expect(bucketOf(GENE.mutability, 1201)).toBe(1);
    expect(bucketOf(GENE.mutability, 1600)).toBe(1);
    expect(bucketOf(GENE.mutability, 1601)).toBe(2);

    // Корзина — не самоцель: переход через порог обязан сдвинуть и ключ кэша внешности.
    expect(visualKey(wildWith(GENE.camouflage, 700))).not.toBe(visualKey(wildWith(GENE.camouflage, 699)));
  });

  it('квантует запертые гены «есть/нет»: regen, decoy, spores, toxin, tower_fear, swarm, burrow', () => {
    // Строки ART §4.1, где таблица называет один порог — «нет» против «есть»; остальные ступени
    // (амплитуды пульса, размеры гало, число пятен, частота капель) она перечисляет без чисел, и
    // достраивать их — работа T-1.12. Проверяется тот порог, который назван.
    expect(bucketOf(GENE.regen, 499)).toBe(0); //      пульс сердцевины: «<0,5 нет»
    expect(bucketOf(GENE.regen, 500)).toBe(1);
    expect(bucketOf(GENE.decoy, 99)).toBe(0); //       гало и шипы: «<0,1 нет»
    expect(bucketOf(GENE.decoy, 100)).toBe(1);
    expect(bucketOf(GENE.spores, 149)).toBe(0); //     пятна: «<0,15 нет»
    expect(bucketOf(GENE.spores, 150)).toBe(1);
    expect(bucketOf(GENE.toxin, 149)).toBe(0); //      капли: «<0,15 нет»
    expect(bucketOf(GENE.toxin, 150)).toBe(1);
    expect(bucketOf(GENE.tower_fear, 149)).toBe(0); // пунктир и «глазок»: «<0,15 нет»
    expect(bucketOf(GENE.tower_fear, 150)).toBe(1);
    expect(bucketOf(GENE.swarm, 299)).toBe(0); //      линии-связи: «<0,3 нет»
    expect(bucketOf(GENE.swarm, 300)).toBe(1);
    expect(bucketOf(GENE.burrow, 149)).toBe(0); //     иконка «↓»: «при v ≥ 0,15»
    expect(bucketOf(GENE.burrow, 150)).toBe(1);
  });

  it('квантует целочисленные гены по их собственным корзинам', () => {
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 2))[GENE.armor_shell]).toBe(0);
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 3))[GENE.armor_shell]).toBe(1);
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 20))[GENE.armor_shell]).toBe(3);
    expect(quantizeForVisual(wildWith(GENE.split_on_death, 3))[GENE.split_on_death]).toBe(3);
    expect(quantizeForVisual(wildWith(GENE.group_size, 1))[GENE.group_size]).toBe(0);

    // Верхняя доля — 3 («0 круг · 1 две доли · 2 трилистник · 3 четырёхлистник», диапазон гена
    // C5 — 0–3), и зажим не декоративен: без точки выше диапазона его граница не наблюдаема
    // вовсе, а ненормализованный геном фаззинга (день 9) увёл бы `visualKey` в корзину, для
    // которой ART §4.1 фигуры не называет. Та же причина, по какой зажимается индекс `sizeMul`.
    expect(quantizeForVisual(wildWith(GENE.split_on_death, 4))[GENE.split_on_death]).toBe(3);
    expect(quantizeForVisual(wildWith(GENE.split_on_death, -1))[GENE.split_on_death]).toBe(0);
  });

  it('держит пороги иконок «⏸» и «⏱» равными flagThreshold контента', () => {
    // Строки `choke_pause` и `latency` таблицы ART §4.1 порога не называют («только в состоянии
    // waiting/dormant»), поэтому корзина взята от порога гена C5 — и это вторая копия числа
    // контента в исходнике ядра. Подпись `quantizeForVisual(g: Genome)` контента не принимает,
    // убрать копию нельзя; сверка с первой копией живёт здесь, иначе они разъедутся молча и
    // сдвинут `visualKey` — ключ кэша внешности дня 5.
    const choke = content.genes[GENE.choke_pause];
    const latency = content.genes[GENE.latency];
    const chokeThreshold = choke.flagThreshold ?? -1;
    const latencyThreshold = latency.flagThreshold ?? -1;
    expect(chokeThreshold).toBeGreaterThan(0);
    expect(latencyThreshold).toBeGreaterThan(0);

    // `flagThreshold` записан в единицах игрока (0.3 с), корзина — в единицах хранения генома:
    // ×`scale`, и ещё ×1000, потому что `roundHalfUp` принимает милли-единицы (D81).
    expect(CHOKE_PAUSE_EDGES[0]).toBe(roundHalfUp(chokeThreshold * choke.scale * 1000));
    expect(LATENCY_EDGES[0]).toBe(roundHalfUp(latencyThreshold * latency.scale * 1000));

    // Порог нестрогий (D163): ровно на пороге ген жив и иконка уже есть. Обе строки проверяются
    // вызовом: сверка константы с контентом доказывает, что число правильное, но не что оно
    // используется, — без пары точек по `latency` корзина «⏱» не наблюдаема ни одним тестом.
    const chokeEdge = CHOKE_PAUSE_EDGES[0];
    expect(quantizeForVisual(wildWith(GENE.choke_pause, chokeEdge))[GENE.choke_pause]).toBe(1);
    expect(quantizeForVisual(wildWith(GENE.choke_pause, chokeEdge - 1))[GENE.choke_pause]).toBe(0);

    const latencyEdge = LATENCY_EDGES[0];
    expect(quantizeForVisual(wildWith(GENE.latency, latencyEdge))[GENE.latency]).toBe(1);
    expect(quantizeForVisual(wildWith(GENE.latency, latencyEdge - 1))[GENE.latency]).toBe(0);
  });

  it('квантует непрерывные каналы в их собственных единицах — пикселях и градусах', () => {
    expect(quantizeForVisual(wildWith(GENE.size, 2000))[GENE.size]).toBe(20);
    expect(quantizeForVisual(wildWith(GENE.size, 700))[GENE.size]).toBe(7);
    expect(quantizeForVisual(wildWith(GENE.path_preference, 1000))[GENE.path_preference]).toBe(15);
    expect(quantizeForVisual(wildWith(GENE.path_preference, -1000))[GENE.path_preference]).toBe(-15);
  });
});
