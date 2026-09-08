/**
 * T-0.2.2 · геном, фенотип и квантование визуала.
 *
 * Два теста критерия стоят первыми и названы дословно формулировкой карточки; остальные закрывают
 * то, что критерий не видит: единицы `GENE_RANGE`, порядок `GENE` против `GENE_IDS`, дикий тип как
 * набор умолчаний (а не нулевой массив), нестрогий порог флагового гена (D163) и одно округление
 * в конце `genomeCost` (D80).
 *
 * Эталоны выписаны числами. Считать их в тесте той же формулой, что и в коде, значит проверять,
 * что код равен самому себе: числа взяты из таблицы §7.6 («Панцирные» — 24 / 60 / 54, дикий тип —
 * 10 / 40 / 61) и из таблицы C5 через `genes.json`.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT, GENE_IDS } from '../src/content/biome';
import type { GeneJson, TowerJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { Genome } from '../src/genome/genome';
import { GENE, genomeAt, wildTypeGenome } from '../src/genome/genome';
import { creatureCost, derivePhenotype, flowFieldClass, genomeCost } from '../src/genome/phenotype';
import { CHOKE_PAUSE_EDGES, LATENCY_EDGES, quantizeForVisual, visualKey } from '../src/genome/quantize';
import { fnv1a32Words } from '../src/hash/fnv';
import { roundHalfUp } from '../src/math/int';

/** Прототипный контент из `packages/content/data` — зовётся дважды: проверка отсутствия общего состояния. */
function loadFixtureContent(): ReturnType<typeof loadContent> {
  return loadContent({
    biomes: biomesJson as unknown as Record<string, BiomeJson>,
    towers: towersJson as unknown as Record<string, TowerJson>,
    genes: genesJson as unknown as Record<string, GeneJson>,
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
    expect(p.aoeHitRadiusPermille).toBe(250); // 0.25 × (2.0 − 1.0) клетки
  });

  it('не назначает номер поля flow-field: его выдаёт startWave', () => {
    expect(derivePhenotype(wildTypeGenome(content), content).flowFieldClass).toBe(-1);
  });

  it('кладёт в visualKey тот же ключ, что даёт quantizeForVisual', () => {
    const g = armouredGenome();
    expect(derivePhenotype(g, content).visualKey).toBe(visualKey(g));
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

  it('flowFieldClass проецирует четыре поля ClassParams из генома', () => {
    const g = wildTypeGenome(content);
    g[GENE.burrow] = 400;
    g[GENE.resist_signal] = 300;
    g[GENE.tower_fear] = 200;
    g[GENE.path_preference] = -600;
    expect(flowFieldClass(g)).toEqual({
      burrowPermille: 400,
      resistSignalPermille: 300,
      towerFearPermille: 200,
      pathPreferencePermille: -600,
    });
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

  it('квантует целочисленные гены по их собственным корзинам', () => {
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 2))[GENE.armor_shell]).toBe(0);
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 3))[GENE.armor_shell]).toBe(1);
    expect(quantizeForVisual(wildWith(GENE.armor_shell, 20))[GENE.armor_shell]).toBe(3);
    expect(quantizeForVisual(wildWith(GENE.split_on_death, 3))[GENE.split_on_death]).toBe(3);
    expect(quantizeForVisual(wildWith(GENE.group_size, 1))[GENE.group_size]).toBe(0);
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

    // Порог нестрогий (D163): ровно на пороге ген жив и иконка уже есть.
    const edge = CHOKE_PAUSE_EDGES[0];
    expect(quantizeForVisual(wildWith(GENE.choke_pause, edge))[GENE.choke_pause]).toBe(1);
    expect(quantizeForVisual(wildWith(GENE.choke_pause, edge - 1))[GENE.choke_pause]).toBe(0);
  });

  it('квантует непрерывные каналы в их собственных единицах — пикселях и градусах', () => {
    expect(quantizeForVisual(wildWith(GENE.size, 2000))[GENE.size]).toBe(20);
    expect(quantizeForVisual(wildWith(GENE.size, 700))[GENE.size]).toBe(7);
    expect(quantizeForVisual(wildWith(GENE.path_preference, 1000))[GENE.path_preference]).toBe(15);
    expect(quantizeForVisual(wildWith(GENE.path_preference, -1000))[GENE.path_preference]).toBe(-15);
  });
});
