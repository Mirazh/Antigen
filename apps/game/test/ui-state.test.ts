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
import type { BiomeJson, GeneJson, MutationCard, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import { GENE, loadContent, wildTypeGenome } from '@antigen/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import type { UiState } from '../src/state/store';
import { UI_DEFAULTS } from '../src/state/store';
import { lowerMode } from '../src/ui/build-panel';
import { computeLayout, immersiveLayout, isShrunk, MIN_H, MIN_W, SHRUNK_SCALE, uiScale } from '../src/ui/layout';
import {
  clearFocus,
  closeDetail,
  detailTop,
  dropStale,
  selectCreature,
  selectTower,
  showTower,
  toggleBuild,
  toggleDetail,
  toggleFind,
  toggleRoutes,
  unwind,
} from '../src/ui/selection';
import { carrierGenome, changeText, dangerText, geneLines, lookText } from '../src/ui/threats';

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

  it('масштаб интерфейса по высоте окна: 1 до 1080, линейно до 1,25 к 1440, дальше 1,25 (D303)', () => {
    expect(uiScale(720)).toBe(1);
    expect(uiScale(1080)).toBe(1);
    expect(uiScale(1260)).toBe(1.125);
    expect(uiScale(1440)).toBe(1.25);
    expect(uiScale(1600)).toBe(1.25);
    // Full HD и ноутбуки не меняются: раскладка 1920×1080 — прежняя, в масштабе 1.
    expect(computeLayout(1920, 1080, 24, 16).ui).toBe(1);
  });

  it('масштаб не шире окна: не больше W / 960, узкое высокое окно не выносит полосы за край (D318)', () => {
    // 960×1440 — половина монитора 2560×1440 или портретный экран: по высоте масштаб 1,25, но раскладка
    // D302 шириной 960 в 1,25 не помещается, и «i» уходила за край окна.
    for (const [w, h, ui] of [
      [960, 1440, 1],
      [1080, 1440, 1.125],
      [1200, 1440, 1.25],
      [2560, 1440, 1.25],
      [1000, 1300, 1000 / 960],
    ] as const) {
      const L = computeLayout(w, h, 24, 16);
      expect(L.ui, `${w}×${h}`).toBeCloseTo(ui, 9);
      expect(L.top.x + L.top.w, `${w}×${h}: верхняя полоса в окне`).toBeLessThanOrEqual(w);
      expect(L.panel.x + L.panel.w, `${w}×${h}: панель в окне`).toBeLessThanOrEqual(w);
    }
  });

  it('2560×1440: интерфейс в 1,25 (D303) — полосы 70, панель 475, поле берёт оставшееся', () => {
    const L = computeLayout(2560, 1440, 24, 16);
    expect([L.ui, L.big, L.shrunk]).toEqual([1.25, true, false]);
    // Полосы 56·1,25 = 70, отступ 20, зазор 10: поле — (1440 − 2·20 − 70 − 70 − 2·10) / 512 = 1240 / 512.
    expect(L.field).toEqual({ x: 100, y: 100, w: 1860, h: 1240, s: 2.421875 });
    // Панель упирается в 380 пикселей раскладки — 475 на экране, промежуток 20·1,25 = 25.
    expect(L.panel).toEqual({ x: 1985, y: 100, w: 475, h: 1320 });
    expect(L.top).toEqual({ x: 100, y: 20, w: 2360, h: 70 });
    expect(L.bottom).toEqual({ x: 100, y: 1350, w: 1860, h: 70 });
    // Без масштаба поле было бы 2,5 и панель 380: интерфейс вырос, поле уступило ему место.
    expect([L.W, L.H]).toEqual([2560, 1440]);
  });

  it('окно 800×500 меньше минимума: всё в 0,75 под полосой предупреждения (§14.7, D302)', () => {
    expect([MIN_W, MIN_H]).toEqual([960, 540]);
    expect([isShrunk(800, 500), isShrunk(960, 540), isShrunk(1280, 539)]).toEqual([true, false, true]);
    const L = computeLayout(800, 500, 24, 16, 28);
    expect([L.ui, L.shrunk, L.big]).toEqual([SHRUNK_SCALE, true, false]);
    expect(SHRUNK_SCALE).toBe(0.75);
    // Раскладка малого окна для 1066⅔×629⅓ пикселей раскладки под полосой 28 px, показанная в 0,75:
    // полосы 36 и 37,5, отступ 6, промежуток 12, панель 296·0,75 = 222; поле упёрлось в ширину —
    // (800 − 2·6 − 12 − 222) / 768.
    expect(L.panel).toEqual({ x: 572, y: 79, w: 222, h: 411 });
    expect(L.top).toEqual({ x: 6, y: 38, w: 788, h: 36 });
    expect(L.field.x).toBe(6);
    expect(L.field.y).toBe(79);
    expect(L.field.w).toBe(554);
    expect(L.field.s).toBeCloseTo(554 / 768, 12);
    expect(L.bottom.y).toBe(453);
    expect(L.bottom.h).toBe(37.5);
    // Страница — ровно окно: прокрутки нет.
    expect([L.W, L.H]).toEqual([800, 500]);
  });

  it('окно меньше 720×405 — раскладка 960×540 в 0,75, дальше страница прокручивается (D302)', () => {
    const L = computeLayout(640, 400, 24, 16);
    expect(L.ui).toBe(0.75);
    // 960×540 — минимум §14.7 (D42), а не 900×520 исследования v3; в 0,75 — 720×405.
    expect([L.W, L.H]).toEqual([720, 405]);
    // С полосой предупреждения страница выше на её высоту.
    expect(computeLayout(640, 400, 24, 16, 28).H).toBe(433);
  });

  it('погружённая композиция (D322), 1280×720: масштаб и размеры те же, левее поля видно 0,8 клетки сосуда', () => {
    const L = immersiveLayout(1280, 720, 24, 16);
    // Масштаб, интерфейс и размеры коробок — у раскладки D288.
    expect([L.ui, L.big, L.field.s, L.panel.w]).toEqual([1, true, 1.09375, 380]);
    // Клетка 35 px: 0,8 клетки сосуда — 28 px, но панель тогда вышла бы за окно; группа сдвигается
    // вправо, пока панель не упрётся в отступ 16 от края окна: поле в 24, а не в 20.
    expect(L.field).toEqual({ x: 24, y: 80, w: 840, h: 560, s: 1.09375 });
    expect(L.panel).toEqual({ x: 884, y: 80, w: 380, h: 624 });
    expect(L.top).toEqual({ x: 24, y: 16, w: 1240, h: 56 });
    expect(L.bottom).toEqual({ x: 24, y: 648, w: 840, h: 56 });
    // Ткань — до края окна: 24 px слева — это 1 клетка, 416 справа — 12, 80 сверху и снизу — 3, и ещё по клетке.
    expect(L.margins).toEqual({ l: 2, t: 4, r: 13, b: 4 });
  });

  it('погружённая композиция (D322), 1920×1080: группа там же, где у раскладки D288', () => {
    const L = immersiveLayout(1920, 1080, 24, 16);
    const B = computeLayout(1920, 1080, 24, 16);
    expect([L.field, L.panel, L.top, L.bottom]).toEqual([B.field, B.panel, B.top, B.bottom]);
    expect(L.field).toEqual({ x: 70, y: 80, w: 1380, h: 920, s: 1.796875 });
    expect(L.margins).toEqual({ l: 3, t: 3, r: 10, b: 3 });
  });

  it('погружённая композиция (D322), окно в упор по ширине 1024×768: полосы у краёв окна, панель до низа', () => {
    const L = immersiveLayout(1024, 768, 24, 16);
    expect([L.big, L.field.s, L.panel.w]).toEqual([false, 0.90625, 296]);
    // Поле по центру по высоте, как у раскладки D288; полосы — у краёв окна, между ними ткань.
    expect(L.field).toEqual({ x: 8, y: 151, w: 696, h: 464, s: 0.90625 });
    expect(L.top).toEqual({ x: 8, y: 8, w: 1008, h: 48 });
    expect(L.bottom).toEqual({ x: 8, y: 710, w: 696, h: 50 });
    // Панель — от верхней полосы до низа окна: у раскладки D288 она 520 от 151.
    expect(L.panel).toEqual({ x: 720, y: 62, w: 296, h: 698 });
    expect(L.margins).toEqual({ l: 2, t: 7, r: 13, b: 7 });
  });

  it('погружённая композиция (D322), окно 800×500: всё в 0,75 под полосой предупреждения (D302)', () => {
    const L = immersiveLayout(800, 500, 24, 16, 28);
    expect([L.ui, L.shrunk, L.W, L.H]).toEqual([0.75, true, 800, 500]);
    // Верхняя полоса — под предупреждением 28 px и отступом 6, панель — под полосой.
    expect(L.top).toEqual({ x: 6, y: 34, w: 788, h: 36 });
    expect(L.panel).toEqual({ x: 572, y: 75, w: 222, h: 419 });
    expect(L.bottom).toEqual({ x: 6, y: 457, w: 554, h: 37.5 });
    expect([L.field.x, L.field.y, L.field.w]).toEqual([6, 79, 554]);
  });

  it('погружённая композиция (D322): под полосы уходят только крайние ряды карты, панель поле не перекрывает', () => {
    for (const [w, h, note] of [
      [960, 540, 0],
      [1280, 720, 0],
      [1366, 768, 0],
      [1440, 900, 0],
      [1024, 768, 0],
      [1920, 1080, 0],
      [2560, 1080, 0],
      [2560, 1440, 0],
      [3440, 1440, 0],
      [960, 1440, 0],
      [800, 500, 28],
      [640, 400, 28],
    ] as const) {
      const L = immersiveLayout(w, h, 24, 16, note);
      const cell = 32 * L.field.s;
      const at = `${w}×${h}`;
      // места — в целых пикселях, как у раскладки D288: сдвинутое на долю пикселя поле рисуется размыто
      expect([L.field.x, L.field.y, L.top.x, L.bottom.x].every(Number.isInteger), `${at}: целые места`).toBe(true);
      expect(L.field.y + cell, `${at}: ряд 1 ниже верхней полосы`).toBeGreaterThanOrEqual(L.top.y + L.top.h - 0.5);
      expect(L.field.y + 15 * cell, `${at}: ряд 14 выше нижней полосы`).toBeLessThanOrEqual(L.bottom.y + 0.5);
      expect(L.panel.x, `${at}: панель правее всей ширины карты`).toBeGreaterThanOrEqual(L.field.x + L.field.w - 0.5);
      expect(L.panel.x + L.panel.w, `${at}: панель в странице`).toBeLessThanOrEqual(L.W);
      expect(L.top.x + L.top.w, `${at}: верхняя полоса в странице`).toBeLessThanOrEqual(L.W);
      expect(L.bottom.x + L.bottom.w, `${at}: нижняя полоса не заходит под панель`).toBeLessThanOrEqual(L.panel.x);
      expect(
        L.field.x >= 0 && L.field.x + L.field.w <= L.W && L.field.y + L.field.h <= L.H,
        `${at}: карта в странице`,
      ).toBe(true);
      // Поля ткани покрывают страницу: от края карты до края страницы и ещё клетка.
      expect(L.margins.l * cell, `${at}: ткань слева`).toBeGreaterThanOrEqual(L.field.x + cell - 0.5);
      expect(L.margins.t * cell, `${at}: ткань сверху`).toBeGreaterThanOrEqual(L.field.y + cell - 0.5);
      expect(L.margins.r * cell, `${at}: ткань справа`).toBeGreaterThanOrEqual(
        L.W - L.field.x - L.field.w + cell - 0.5,
      );
      expect(L.margins.b * cell, `${at}: ткань снизу`).toBeGreaterThanOrEqual(L.H - L.field.y - L.field.h + cell - 0.5);
    }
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

describe('выбор и шаг «назад» (D288, D293, исследование v3-5)', () => {
  it('правая кнопка снимает выбранное в обратном порядке включения (D293: прежде это делал Escape)', () => {
    let s = sel();
    s = apply(s, toggleRoutes(s));
    s = apply(s, toggleFind(s, 'w2-e0', null));
    s = apply(s, toggleDetail(s, 'w2-e1'));
    s = apply(s, selectTower(s, 'tower:neutrophil'));
    s = apply(s, selectCreature(s, 7));
    expect(s.stack).toEqual(['routes', 'find', 'detail', 'tower', 'creature']);

    const order: string[] = [];
    for (;;) {
      const top = s.stack[s.stack.length - 1];
      const patch = unwind(s);
      if (patch === null) break;
      order.push(top);
      s = apply(s, patch);
    }
    expect(order).toEqual(['creature', 'tower', 'detail', 'find', 'routes']);
    expect([s.creature, s.selectedTower, s.detail, s.find, s.routes]).toEqual([null, null, null, null, false]);
  });

  it('клик по пустому месту поля снимает всё выбранное, кроме слоёв (D327)', () => {
    let s = sel({ refusal: 'ui.build.path_blocked' });
    s = apply(s, toggleRoutes(s));
    s = apply(s, toggleFind(s, 'w2-e0', null));
    s = apply(s, toggleDetail(s, 'w2-e1'));
    s = apply(s, toggleBuild(s));
    s = apply(s, selectTower(s, 'tower:neutrophil'));
    s = apply(s, selectCreature(s, 7));
    const patch = clearFocus(s);
    expect(patch).not.toBeNull();
    s = apply(s, patch);
    expect([s.creature, s.selectedTower, s.detail, s.find, s.refusal]).toEqual([null, null, null, null, null]);
    // слои — переключатели, а не выбор: остаются и в стеке, в прежнем порядке
    expect([s.routes, s.buildLayer]).toEqual([true, true]);
    expect(s.stack).toEqual(['routes', 'build']);
    // снимать больше нечего — правки нет, и правая кнопка дальше снимает слои
    expect(clearFocus(s)).toBeNull();
    expect(unwind(s)).toEqual({ buildLayer: false, stack: ['routes'] });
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
    s = apply(s, toggleFind(s, 'w2-e1', null));
    expect(s.creature).toBeNull();
    expect(s.stack).toEqual(['find']);
    s = apply(s, selectTower(s, 'tower:macrophage'));
    expect(s.refusal).toBeNull();
    s = apply(s, toggleBuild(s));
    expect(s.buildLayer).toBe(true);
    expect(s.stack[s.stack.length - 1]).toBe('build');
  });

  it('«Найти» другой угрозы оставляет показанную башню, только если она — ответ новой угрозы (D296)', () => {
    // Показана башня-ответ первой угрозы; вторая угроза отвечается ТОЙ ЖЕ башней — показ остаётся.
    let s = sel();
    s = apply(s, selectTower(s, 'tower:complement'));
    s = apply(s, toggleFind(s, 'w2-e0', 'tower:complement'));
    s = apply(s, toggleFind(s, 'w2-e1', 'tower:complement'));
    expect(s.find).toBe('w2-e1');
    expect(s.selectedTower).toBe('tower:complement');
    expect(s.stack).toEqual(['tower', 'find']);

    // Третья угроза отвечается другой башней — показ снимается вместе со своим местом в стеке.
    s = apply(s, toggleFind(s, 'w2-e2', 'tower:neutrophil'));
    expect(s.find).toBe('w2-e2');
    expect(s.selectedTower).toBeNull();
    expect(s.stack).toEqual(['find']);

    // Угроза без ответа — тоже снимает: обводка чужого ответа при ней сбивает.
    s = apply(s, selectTower(s, 'tower:macrophage'));
    s = apply(s, toggleFind(s, 'w2-e0', null));
    expect([s.find, s.selectedTower]).toEqual(['w2-e0', null]);
  });

  it('первое «Найти», когда угроза не выбрана, — не переход: башня из магазина остаётся (D296)', () => {
    let s = sel();
    s = apply(s, selectTower(s, 'tower:macrophage'));
    s = apply(s, toggleFind(s, 'w2-e0', 'tower:complement'));
    expect([s.find, s.selectedTower]).toEqual(['w2-e0', 'tower:macrophage']);
    expect(s.stack).toEqual(['tower', 'find']);
  });

  it('снятие «Найти» той же карточки — не переход: показанная башня остаётся (D296)', () => {
    let s = sel();
    s = apply(s, toggleFind(s, 'w2-e0', 'tower:complement'));
    s = apply(s, selectTower(s, 'tower:macrophage'));
    // Повторное «Найти» той же карточки снимает флажки; её ответ — другая башня, но это не переход.
    s = apply(s, toggleFind(s, 'w2-e0', 'tower:complement'));
    expect(s.find).toBeNull();
    expect(s.selectedTower).toBe('tower:macrophage');
    expect(s.stack).toEqual(['tower']);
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
    // Замедление на теле не видно (D297).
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
    expect(dangerText(card(GENE.resist_oxidative, 200), content)).toBe(ru['ui.card.danger.resist_oxidative']);
    expect(dangerText(card(GENE.speed, -150), content)).toBe(ru['ui.card.danger.generic']);
    const fixed = card(GENE.resist_oxidative, 0, 'T_CONSOLIDATE');
    fixed.params = { gen: 2, niche_name: 'niche:generic', gene_name: 'gene:resist_oxidative' };
    expect(changeText(fixed, content)).toBe(t('card.T_CONSOLIDATE', fixed.params));
    expect(dangerText(fixed, content)).toBe(ru['ui.card.danger.generic']);
  });

  it('последствие «Предпочтения пути» — по значению гена у носителя от порога стромы, а не по знаку дельты (D309)', () => {
    // Строму проходит класс с |`path_preference`| не меньше порога из контента
    // (`tuning.movement.stromaPathPreferencePermille`) любого знака: «ходят и по ткани» верно, пока
    // ген у носителя от порога, — и при дельте вниз. Ниже порога линия идёт только по сосудам.
    const threshold = content.tuning.movement.stromaPathPreferencePermille;
    const carrier = (value: number): Int32Array => {
      const g = wildTypeGenome(content);
      g[GENE.path_preference] = value;
      return g;
    };
    const own = ru['ui.card.danger.path_preference'];
    const generic = ru['ui.card.danger.generic'];
    expect(dangerText(card(GENE.path_preference, 300), content, carrier(threshold))).toBe(own);
    expect(dangerText(card(GENE.path_preference, -300), content, carrier(-threshold))).toBe(own);
    expect(dangerText(card(GENE.path_preference, 200), content, carrier(1000))).toBe(own);
    // Дельта вниз, а ген у носителя всё ещё от порога: линия по-прежнему ходит по ткани.
    expect(dangerText(card(GENE.path_preference, -200), content, carrier(threshold + 100))).toBe(own);
    // Ниже порога — на единицу и на 0,3 — строма закрыта, как у дикого типа (D309): своей строки нет.
    expect(dangerText(card(GENE.path_preference, 300), content, carrier(threshold - 1))).toBe(generic);
    expect(dangerText(card(GENE.path_preference, -300), content, carrier(-(threshold - 1)))).toBe(generic);
    expect(dangerText(card(GENE.path_preference, 300), content, carrier(300))).toBe(generic);
    // Рост от −0,3 до нуля: дельта положительна, но линия снова ходит только по сосудам.
    expect(dangerText(card(GENE.path_preference, 300), content, carrier(0))).toBe(generic);
    // Носителя нет (карта без группы в волне) — значения не знаем и последствия не обещаем.
    expect(dangerText(card(GENE.path_preference, 300), content)).toBe(generic);
    // Остальные гены — как были: своя строка у роста, носитель их не меняет.
    expect(dangerText(card(GENE.resist_oxidative, 200), content, carrier(0))).toBe(
      ru['ui.card.danger.resist_oxidative'],
    );
    expect(dangerText(card(GENE.speed, -150), content, carrier(threshold))).toBe(generic);
  });

  it('носитель карты — обещанная ею группа спеки, по порядку карт без закрепления (D289)', () => {
    const wild = wildTypeGenome(content);
    const first = Int32Array.from(wild);
    first[GENE.path_preference] = -400;
    const second = Int32Array.from(wild);
    second[GENE.speed] = 1300;
    const spec: WaveSpec = {
      wave: 3,
      biomassBudget: 200,
      fallback: false,
      groups: [
        { genome: first, count: 2, spawnIndex: 0, delayTicks: 0 },
        { genome: second, count: 2, spawnIndex: 1, delayTicks: 0 },
        { genome: wild, count: 2, spawnIndex: 0, delayTicks: 30 },
      ],
    };
    const a = { ...card(GENE.path_preference, -400), id: 'w2-e0' };
    const fixed = { ...card(GENE.hp, 0, 'T_CONSOLIDATE'), id: 'w2-e1' };
    const b = { ...card(GENE.speed, 300), id: 'w2-e2' };
    const cards = [a, fixed, b];
    expect(carrierGenome(a, cards, spec)).toBe(first);
    expect(carrierGenome(b, cards, spec)).toBe(second);
    expect(carrierGenome(fixed, cards, spec)).toBeNull();
    expect(carrierGenome(a, cards, null)).toBeNull();
    expect(dangerText(a, content, carrierGenome(a, cards, spec))).toBe(ru['ui.card.danger.generic']);
    first[GENE.path_preference] = -content.tuning.movement.stromaPathPreferencePermille;
    expect(dangerText(a, content, carrierGenome(a, cards, spec))).toBe(ru['ui.card.danger.path_preference']);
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
