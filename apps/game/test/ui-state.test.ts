/**
 * Раскладка окна и выбор интерфейса «Препарата» v3 (D288): чистые функции без DOM и без Pixi.
 *
 * Числа раскладки выписаны здесь, а не посчитаны той же формулой: тест, считающий ожидание функцией,
 * которую проверяет, зелен при любой её ошибке.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import ruJson from '@antigen/content/i18n/ru.json';
import type { BiomeJson, GeneJson, MutationCard, TowerJson, TuningJson } from '@antigen/core';
import { GENE, loadContent, wildTypeGenome } from '@antigen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import type { UiState } from '../src/state/store';
import { UI_DEFAULTS } from '../src/state/store';
import { lowerMode } from '../src/ui/build-panel';
import { computeLayout, MIN_H, MIN_W } from '../src/ui/layout';
import {
  closeDetail,
  detailTop,
  dropStale,
  escape,
  selectCreature,
  selectTower,
  showTower,
  toggleBuild,
  toggleDetail,
  toggleFind,
  toggleRoutes,
} from '../src/ui/selection';
import { changeText, dangerText, geneLines, lookText } from '../src/ui/threats';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const ru = ruJson as Record<string, string>;

/**
 * Карта образца по гену и дельте.
 *
 * @param gene индекс гена
 * @param delta дельта в единицах хранения
 * @param template шаблон
 */
function card(gene: number, delta: number, template = 'T_STAT'): MutationCard {
  return {
    id: 'w2-e0',
    eliteIndex: 0,
    gen: 2,
    niche: 0,
    gene,
    delta,
    template,
    params: {
      gen: 2,
      niche_name: 'niche:generic',
      gene_name: 'gene:resist_oxidative',
      delta_signed: 0,
      attribution: '',
    },
    attribution: { share: 0 },
    counterHints: [],
  };
}

/** Снимок выбора: только поля, которые читают функции выбора. */
function sel(patch: Partial<UiState> = {}): UiState {
  return {
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: 300,
    coreHpLive: null,
    run: null,
    ...UI_DEFAULTS,
    ...patch,
  };
}

/**
 * Применить правку к снимку — как это делает `store.set`.
 *
 * @param s снимок
 * @param patch правка
 */
function apply(s: UiState, patch: Partial<UiState> | null): UiState {
  return patch === null ? s : { ...s, ...patch };
}

describe('раскладка окна (D288)', () => {
  it('1280×720: поле 3:2 во всю высоту за вычетом полос, панель 380, группа по центру', () => {
    const L = computeLayout(1280, 720, 24, 16);
    expect(L.big).toBe(true);
    // (720 − 2·16 − 56 − 56 − 2·8) / 512 = 560 / 512
    expect(L.field).toEqual({ x: 20, y: 80, w: 840, h: 560, s: 1.09375 });
    expect(L.panel).toEqual({ x: 880, y: 80, w: 380, h: 624 });
    expect(L.top).toEqual({ x: 20, y: 16, w: 1240, h: 56 });
    expect(L.bottom).toEqual({ x: 20, y: 648, w: 840, h: 56 });
  });

  it('малое окно 960×540: тоньше полосы, панель 296–330, промежуток 16', () => {
    const L = computeLayout(960, 540, 24, 16);
    expect(L.big).toBe(false);
    expect(L.top.h).toBe(48);
    expect(L.bottom.h).toBe(50);
    expect(L.panel.w).toBeGreaterThanOrEqual(296);
    expect(L.panel.w).toBeLessThanOrEqual(330);
    // Промежуток поле–панель — 16, и группа стоит по центру окна.
    expect(L.panel.x - (L.field.x + L.field.w)).toBeCloseTo(16, 0);
    const right = L.W - (L.panel.x + L.panel.w);
    expect(Math.abs(right - L.field.x)).toBeLessThanOrEqual(1);
  });

  it('2560×1440: поле растёт без потолка 1,0, панель упирается в 380', () => {
    const L = computeLayout(2560, 1440, 24, 16);
    expect(L.field.s).toBe(2.5);
    expect(L.panel.w).toBe(380);
    expect(L.field.x).toBe(120);
  });

  it('окно меньше 960×540 не ужимает раскладку: страница прокручивается (§14.7)', () => {
    const L = computeLayout(640, 400, 24, 16);
    // 960×540 — минимум §14.7 (D42), а не 900×520 исследования v3.
    expect([L.W, L.H]).toEqual([960, 540]);
    expect([MIN_W, MIN_H]).toEqual([960, 540]);
  });

  it('нижняя зона: магазин целиком, полоса значков или подробности на месте полосы', () => {
    // Большое окно, подробностям хватает места над магазином целиком.
    expect(lowerMode(true, 400, 100, 50, 6)).toBe('stack');
    // Не хватает над целым магазином — хватает над полосой.
    expect(lowerMode(true, 200, 100, 50, 6)).toBe('compact');
    // Не хватает и над полосой.
    expect(lowerMode(true, 150, 100, 50, 6)).toBe('tight');
    // В малом окне магазин целиком не ставится никогда.
    expect(lowerMode(false, 400, 100, 50, 5)).toBe('compact');
  });
});

describe('выбор и Escape (D288, исследование v3-5)', () => {
  it('Escape снимает выбранное в обратном порядке включения', () => {
    let s = sel();
    s = apply(s, toggleRoutes(s));
    s = apply(s, toggleFind(s, 'w2-e0'));
    s = apply(s, toggleDetail(s, 'w2-e1'));
    s = apply(s, selectTower(s, 'tower:neutrophil'));
    s = apply(s, selectCreature(s, 7));
    expect(s.stack).toEqual(['routes', 'find', 'detail', 'tower', 'creature']);

    const order: string[] = [];
    for (;;) {
      const top = s.stack[s.stack.length - 1];
      const patch = escape(s);
      if (patch === null) break;
      order.push(top);
      s = apply(s, patch);
    }
    expect(order).toEqual(['creature', 'tower', 'detail', 'find', 'routes']);
    expect([s.creature, s.selectedTower, s.detail, s.find, s.routes]).toEqual([null, null, null, null, false]);
  });

  it('видны последние открытые подробности; повторный выбор скрытых поднимает их, а не снимает', () => {
    let s = sel();
    s = apply(s, toggleDetail(s, 'w2-e0'));
    s = apply(s, selectTower(s, 'tower:complement'));
    expect(detailTop(s)).toBe('tower');
    // «Подробнее» той же карты, чьи подробности закрыты подробностями башни, — поднимает их.
    s = apply(s, toggleDetail(s, 'w2-e0'));
    expect(detailTop(s)).toBe('detail');
    expect(s.detail).toBe('w2-e0');
    // Башня — так же.
    s = apply(s, selectTower(s, 'tower:complement'));
    expect(detailTop(s)).toBe('tower');
    expect(s.selectedTower).toBe('tower:complement');
    // Второй выбор видимой — снимает.
    s = apply(s, selectTower(s, 'tower:complement'));
    expect(s.selectedTower).toBeNull();
    expect(detailTop(s)).toBe('detail');
    // Крестик закрывает то, что видно.
    s = apply(s, closeDetail(s));
    expect(detailTop(s)).toBeNull();
  });

  it('«Найти» снимает выбранного врага, выбор башни снимает прошлый отказ', () => {
    let s = sel({ refusal: 'ui.build.path_blocked' });
    s = apply(s, selectCreature(s, 3));
    s = apply(s, toggleFind(s, 'w2-e1'));
    expect(s.creature).toBeNull();
    expect(s.stack).toEqual(['find']);
    s = apply(s, selectTower(s, 'tower:macrophage'));
    expect(s.refusal).toBeNull();
    s = apply(s, toggleBuild(s));
    expect(s.buildLayer).toBe(true);
    expect(s.stack[s.stack.length - 1]).toBe('build');
  });
});

describe('строки карточек и карточки врага (D238, D283, D284, D288)', () => {
  beforeEach(() => setLocale('ru', ru));

  it('облик называется, только если ген сменил корзину и вырос; иначе — «на теле не видно»', () => {
    const wild = wildTypeGenome(content);
    const up = Int32Array.from(wild);
    up[GENE.hp] = 1800;
    const within = Int32Array.from(wild);
    within[GENE.hp] = 1400;
    expect(lookText(card(GENE.hp, 800), wild, up)).toBe(ru['ui.detail.look.hp']);
    // 1,0 → 1,4 — та же корзина `hp`: картинка не меняется, и строка этого не обещает.
    expect(lookText(card(GENE.hp, 400), wild, within)).toBe(ru['ui.detail.look.hidden']);
    // Замедление на теле не видно (Q19).
    const slow = Int32Array.from(wild);
    slow[GENE.speed] = 800;
    expect(lookText(card(GENE.speed, -200), wild, slow)).toBe(ru['ui.detail.look.hidden']);
  });

  it('гены карточки врага — в единицах D238: доли и множители процентами, целые как есть', () => {
    const g = wildTypeGenome(content);
    g[GENE.speed] = 1500;
    g[GENE.resist_oxidative] = 300;
    g[GENE.group_size] = 4;
    expect(geneLines(g, content)).toEqual([
      t('ui.creature.gene.pct', { gene_name: 'gene:speed', value: 150 }),
      t('ui.creature.gene.pct', { gene_name: 'gene:resist_oxidative', value: 30 }),
      t('ui.creature.gene.plain', { gene_name: 'gene:group_size', value: 4 }),
    ]);
  });

  it('последствие своё только у роста гена; закрепление пишет свой шаблон вместо «+0»', () => {
    expect(dangerText(card(GENE.resist_oxidative, 200))).toBe(ru['ui.card.danger.resist_oxidative']);
    expect(dangerText(card(GENE.speed, -150))).toBe(ru['ui.card.danger.generic']);
    const fixed = card(GENE.resist_oxidative, 0, 'T_CONSOLIDATE');
    fixed.params = { gen: 2, niche_name: 'niche:generic', gene_name: 'gene:resist_oxidative' };
    expect(changeText(fixed, content)).toBe(t('card.T_CONSOLIDATE', fixed.params));
    expect(dangerText(fixed)).toBe(ru['ui.card.danger.generic']);
  });
});

describe('выбор между кликами, волнами и поколениями (D288)', () => {
  it('клик по башне на поле показывает её сведения и выбор не снимает, что бы ни включали между кликами', () => {
    let s = sel();
    s = apply(s, showTower(s, 'tower:macrophage'));
    s = apply(s, toggleRoutes(s));
    s = apply(s, showTower(s, 'tower:macrophage'));
    expect(s.selectedTower).toBe('tower:macrophage');
    expect(detailTop(s)).toBe('tower');
    expect(s.stack).toEqual(['routes', 'tower']);
  });

  it('выбор прошлой волны и карты прошлого поколения сбрасываются; башня — на входе в строительство', () => {
    let s = sel({ creature: 5, peek: 6, find: 'w2-e0', detail: 'w2-e1', selectedTower: 'tower:neutrophil' });
    s = { ...s, stack: ['find', 'detail', 'tower', 'creature'] };
    s = apply(s, dropStale(s, { creature: true }));
    expect([s.creature, s.peek]).toEqual([null, null]);
    s = apply(s, dropStale(s, { cards: ['w3-e0', 'w3-e1'] }));
    expect([s.find, s.detail]).toEqual([null, null]);
    s = apply(s, dropStale(s, { tower: true }));
    expect(s.selectedTower).toBeNull();
    expect(s.stack).toEqual([]);
    // Сбрасывать нечего — правки нет.
    expect(dropStale(s, { creature: true, cards: [], tower: true })).toBeNull();
  });
});
