/**
 * T-0.5.7 · стор, подстановка строк, магазин и ввод поля — в раскладке D288.
 *
 * Проверки закрывают стыки дня, и ни одна не поднимает Pixi: `Application.init()` под jsdom не
 * встаёт, поэтому слой поля — `Container` без рендерера, а панель проверяется как DOM. Событие
 * указателя при этом настоящее: `Container.emit` работает и без приложения, то есть ввод поля
 * проверяется тем же путём, которым он приходит от игрока.
 *
 * С D288 панель больше не строит сама: магазин выбирает башню, а клетку разбирает ввод поля
 * (`ui/input.ts`) — выбор врага по нажатию, размещение, справка по клетке. Прежние проверки строки
 * «ВЫБРАНО» и заголовка «МАГАЗИН» переписаны под это: строки нет, её место заняла строка состояния.
 *
 * - **Отказ — ключ, а не текст.** Ядро возвращает `reason` ключом пространства `ui.*`, точка входа
 *   кладёт его в стор, а сообщение на поле печатает `t()` в слое тостов.
 * - **`get()` отдаёт ту же ссылку** — иначе `useSyncExternalStore` вешает React бесконечным циклом.
 * - **Падеж имени в ключе `ui.*`** и **`t()` падает, а не печатает заглушку** (§14.6, D247).
 * - **Ввод поля.** Наведение даёт плоский индекс клетки (C3), нажатие при размещении — действие §17.5
 *   с ней же, точка за краем биома не даёт ни того ни другого, снятый ввод отпускает поле.
 * - **Бюджет (D253, D257).** Башня дороже остатка показана недоступной и нажатием по полю не ставится;
 *   граница берётся ровно на цене.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import enJson from '@antigen/content/i18n/en.json';
import ruJson from '@antigen/content/i18n/ru.json';
import type { BiomeJson, BuildAction, GeneJson, Layout, TowerJson, TuningJson } from '@antigen/core';
import { CellType, PROTO_TOWER_IDS, applyBuildAction, loadContent } from '@antigen/core';
import type { FederatedPointerEvent, Graphics } from 'pixi.js';
import { Container, Rectangle } from 'pixi.js';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import type { RenderApp } from '../src/render/app';
import { CELL_PX } from '../src/render/app';
import { CreatureRegistry } from '../src/render/creatures';
import { drawTowers } from '../src/render/field';
import { loadPalette } from '../src/render/palette';
import type { RunModel } from '../src/state/run';
import type { Store, UiState } from '../src/state/store';
import { UI_DEFAULTS, createStore } from '../src/state/store';
import { drawBuildGhost, mountBuildPanel, shopTowers } from '../src/ui/build-panel';
import { mountHud } from '../src/ui/hud';
import { attachInput, cellNote } from '../src/ui/input';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

const biome = content.biomes['biome:bloodstream'];

const ru = ruJson as Record<string, string>;

const en = enJson as Record<string, string>;

const palette = loadPalette(paletteJson);

/** Разметка слоёв, которые монтируют панель и HUD. */
function markup(): void {
  document.body.innerHTML = '<div id="app"><div id="panel"></div><div id="hud"></div><div id="toast"></div></div>';
}

/**
 * Найти обязательный элемент.
 *
 * @param selector селектор
 */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  expect(found, `в разметке теста нет ${selector}`).not.toBeNull();
  return found as HTMLElement;
}

/** Снимок стора до забега: фаза строительства, стартовый капитал. */
function freshState(): UiState {
  return {
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: content.tuning.economy.startAtp,
    coreHpLive: null,
    run: null,
    ...UI_DEFAULTS,
  };
}

/** Пустая расстановка биома забега. */
function freshLayout(): Layout {
  return { biome: biome.id, towers: [], barriers: [], zones: [] };
}

/** Первая стена биома: постановка на неё отвергается ядром (§5.2). */
function firstWallCell(): number {
  for (let i = 0; i < biome.cells.length; i++) {
    if (biome.cells[i] === CellType.wall) return i;
  }
  throw new Error('в биоме забега нет ни одной стены');
}

/**
 * Первая клетка стромы, куда можно поставить башню, с несовпадающими координатами: на квадратном
 * индексе перестановка x и y незаметна.
 */
function buildableCell(): { x: number; y: number; cell: number } {
  for (let cell = 0; cell < biome.cells.length; cell++) {
    const x = cell % biome.width;
    const y = Math.trunc(cell / biome.width);
    if (x !== y && cellNote({ biome, layout: freshLayout() }, cell) === 'ui.cell.buildable') return { x, y, cell };
  }
  throw new Error('в биоме забега нет строимой клетки');
}

/**
 * Событие указателя в центре клетки.
 *
 * @param x столбец
 * @param y строка
 */
function pointerAtCell(x: number, y: number): FederatedPointerEvent {
  return pointerAt((x + 0.5) * CELL_PX, (y + 0.5) * CELL_PX);
}

/**
 * Событие указателя в точке поля.
 *
 * @param x px поля
 * @param y px поля
 */
function pointerAt(x: number, y: number): FederatedPointerEvent {
  return { global: { x, y }, button: 0 } as unknown as FederatedPointerEvent;
}

/**
 * Инструкции графики — для сверки силуэтов.
 *
 * @param g графика
 */
function shape(g: Graphics): unknown[] {
  return g.context.instructions.map((one) => {
    const data = one.data as unknown as {
      style: { color: number; alpha: number; width?: number };
      path: { instructions: unknown[] };
    };
    return {
      action: one.action,
      color: data.style.color,
      alpha: data.style.alpha,
      width: data.style.width,
      path: data.path.instructions,
    };
  });
}

/**
 * Силуэт башни в начале координат — эталон для призрака.
 *
 * @param type башня
 */
function towerShape(type: string): unknown[] {
  const data = content.towers[type];
  const ref = new Container();
  drawTowers(
    ref,
    {
      biome: biome.id,
      towers: [
        {
          id: 1,
          type,
          x: 0,
          y: 0,
          a: 0,
          b: 0,
          priority: data.priority,
          hp: data.hp,
          disabledTicks: 0,
          invested: data.cost,
        },
      ],
      barriers: [],
      zones: [],
    },
    content,
    palette,
  );
  return shape(ref.children[0] as Graphics);
}

/** Кнопки магазина. */
function shopButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('#panel button.shop__item')];
}

/**
 * Кнопка магазина по башне.
 *
 * @param id башня
 */
function shopButton(id: string): HTMLButtonElement {
  const found = shopButtons().find((b) => b.dataset.tower === id);
  expect(found, `в магазине нет кнопки ${id}`).toBeDefined();
  return found as HTMLButtonElement;
}

/** Поднятые панель, HUD и ввод поля на одном сторе. */
interface Mounted {
  field: Container;
  store: Store<UiState>;
  dispatched: BuildAction[];
  readies: number;
  unmount: () => void;
}

let mounted: Mounted[] = [];

/**
 * Поднять панель, HUD и ввод поля — как точка входа, но без Pixi.
 *
 * @param initial правки стора
 */
function mountAll(initial: Partial<UiState> = {}): Mounted {
  const field = new Container();
  const store = createStore<UiState>({ ...freshState(), ...initial });
  const registry = new CreatureRegistry();
  const layout = freshLayout();
  const result: Mounted = { field, store, dispatched: [], readies: 0, unmount: () => {} };
  act(() => {
    const hud = mountHud(element('#hud'), {
      store,
      content,
      registry,
      layout,
      biome: content.biomes['biome:bloodstream'],
      waveSeconds: () => 0,
      thresholds: { damagedBelowPermille: 700, criticalAtOrBelowPermille: 250 },
      toastRoot: element('#toast'),
      onReady: () => result.readies++,
    });
    const panel = mountBuildPanel(element('#panel'), { store, content, registry, layout, painters: null });
    const input = attachInput({
      store,
      content,
      biome,
      app: { field, app: { canvas: { style: { cursor: '' } } } } as unknown as RenderApp,
      registry,
      hud,
      dispatch: (a) => result.dispatched.push(a),
      ready: () => result.readies++,
      towerAt: () => null,
      layout,
    });
    result.unmount = (): void => {
      input.detach();
      panel.unmount();
      hud.unmount();
    };
  });
  mounted.push(result);
  return result;
}

beforeEach(() => {
  markup();
  setLocale('ru', ru);
});

afterEach(() => {
  act(() => {
    for (const m of mounted) m.unmount();
  });
  mounted = [];
});

describe('T-0.5.7 · стор, строки, магазин и ввод поля (D288)', () => {
  it('отказ кладёт в стор ключ, а текст собирает подстановка', () => {
    const layout = freshLayout();
    // Ядро отказывает КЛЮЧОМ пространства `ui.*` (§14.6, D252), а не готовой строкой.
    const verdict = applyBuildAction(content, layout, {
      type: 'build',
      tower: 'tower:macrophage',
      cell: firstWallCell(),
    });
    expect(verdict.ok, 'постановка на стену обязана быть отвергнута (§5.2)').toBe(false);
    expect(verdict.reason).toBe('ui.build.path_blocked');
    expect(layout.towers, 'отвергнутая постановка не меняет расстановку').toHaveLength(0);

    const m = mountAll();
    expect(document.body.textContent, 'до отказа сообщения нет').not.toContain(ru['ui.build.path_blocked']);
    act(() => m.store.set({ refusal: verdict.reason ?? null }));
    expect(element('#toast').textContent, 'сообщение — слой тостов §14.3, текст §5.2 дословно').toBe('Путь перекрыт');
    expect(document.body.textContent, 'ключ игроку не показывается').not.toContain('ui.build.path_blocked');

    act(() => m.unmount());
    expect(element('#toast').textContent, 'снятый HUD убирает за собой и сообщение').toBe('');
    mounted = [];
  });

  it('get() дважды подряд без set даёт ту же ссылку', () => {
    const store = createStore<UiState>(freshState());

    expect(store.get()).toBe(store.get());

    const before = store.get();
    const seen: Readonly<UiState>[] = [];
    const off = store.subscribe((s) => seen.push(s));

    store.set({ atp: before.atp - 100 });

    expect(store.get(), 'после `set` ссылка новая').not.toBe(before);
    expect(store.get(), 'и снова стабильна до следующего `set`').toBe(store.get());
    expect(before.atp, 'старый снимок не мутирован на месте').toBe(content.tuning.economy.startAtp);
    expect(store.get().atp).toBe(content.tuning.economy.startAtp - 100);
    expect(seen, 'подписчик получил ровно один новый снимок').toHaveLength(1);
    // Именно ТОТ ЖЕ объект, а не равный ему: структурное сравнение оставляет зелёной раздачу копий
    // (`fn({ ...state })`), то есть второй расходящийся снимок — ровно то, ради чего день и держит
    // стабильность ссылки.
    expect(seen[0], 'подписчику уходит тот же объект, что отдаёт `get`').toBe(store.get());

    off();
    store.set({ atp: 1 });
    expect(seen, 'отписка снимает подписчика').toHaveLength(1);
  });

  it('{tower_name} в ключе ui.* печатается именительным', () => {
    // Строка магазина §14.2 «Макрофаг 100» — именительный, а не «Макрофага».
    expect(t('ui.shop.item', { tower_name: 'tower:macrophage', price: 100 })).toBe('Макрофаг 100');

    // …а там, где таблица D247 велит родительный, он и печатается: без этой половины проверка выше
    // остаётся зелёной и на реализации «всегда .name».
    const card = t('card.T_HP', { gen: 7, delta_signed: 12, survive_share: 40, tower_name: 'tower:macrophage' });
    expect(card).toContain(ru['tower.macrophage.gen']);
    expect(card).not.toContain(ru['tower.macrophage.name']);
    // D238: знак принадлежит показу, ядро отдаёт целое со своим знаком и второй раз его не рисует.
    expect(card).toContain('+12');
  });

  it('пропавший ключ и непереданный плейсхолдер роняют t(), а не печатают заглушку', () => {
    expect(() => t('ui.нет.такого')).toThrow();
    expect(() => t('ui.panel.shop')).not.toThrow();
    // Ключ из прототипа `Object` — тот же «ключа нет в словаре».
    expect(() => t('toString'), 'ключ из Object.prototype словарём не является').toThrow(/нет в словаре/);
    expect(() => t('ui.shop.item', { tower_name: 'tower:macrophage' })).toThrow();
    expect(() => t('ui.shop.item', { tower_name: 'tower:macrophage', price: 100 })).not.toThrow();
  });

  it('магазин — четыре прототипа в порядке C4, цена из контента, роль башни (D288)', () => {
    const ids = [...PROTO_TOWER_IDS];
    // Арсенал ряда C4 — ровно прототипные башни контента.
    expect([...ids].sort()).toEqual(
      Object.keys(content.towers)
        .filter((id) => content.towers[id].prototype)
        .sort(),
    );
    // Порядок — колонки «Прото» §6.2, а не алфавит id.
    expect(ids).not.toEqual([...ids].sort());
    expect(shopTowers(content).map((tw) => tw.id)).toEqual(ids);

    mountAll();
    expect(shopButtons().map((b) => b.dataset.tower)).toEqual(ids);
    for (const id of ids) {
      const b = shopButton(id);
      // Цена — поле `cost`: у всех четырёх прототипов `hp` одинаков, и подстановка не того поля
      // дала бы четыре одинаковых числа.
      expect(b.querySelector('.shop__price')?.textContent, id).toBe(String(content.towers[id].cost));
      // Имя с ценой — одной строкой словаря `ui.shop.item` (D256): склейки в разметке нет.
      expect(b.querySelector('.shop__name')?.textContent, id).toBe(
        t('ui.shop.item', { tower_name: id, price: content.towers[id].cost }),
      );
      expect(b.querySelector('.shop__role')?.textContent, id).toBe(ru[`ui.shop.role.${id.replace('tower:', '')}`]);
      expect(b.getAttribute('aria-label'), id).toBe(
        t('ui.shop.item_title', {
          tower_name: id,
          role: ru[`ui.shop.role.${id.replace('tower:', '')}`],
          price: content.towers[id].cost,
        }),
      );
    }
    // Группа кнопок подписана заголовком магазина §14.2 — для чтения экрана.
    expect(element('#panel .shop').getAttribute('aria-label')).toBe(ru['ui.panel.shop']);
  });

  it('клик по кнопке магазина кладёт в стор её id, снимает прошлый отказ и открывает её сведения', () => {
    const m = mountAll({ refusal: 'ui.build.path_blocked' });
    expect(element('#toast').textContent, 'прошлый отказ висит сообщением').toBe(ru['ui.build.path_blocked']);

    act(() => shopButton('tower:macrophage').click());
    expect(m.store.get().selectedTower).toBe('tower:macrophage');
    expect(m.store.get().refusal, 'новый выбор снимает прошлый отказ').toBeNull();
    expect(element('#toast').textContent, 'и убирает его сообщение').toBe('');
    expect(shopButton('tower:macrophage').getAttribute('aria-pressed')).toBe('true');
    for (const id of PROTO_TOWER_IDS.filter((id) => id !== 'tower:macrophage')) {
      expect(shopButton(id).getAttribute('aria-pressed'), `не выбранная ${id} не нажата`).toBe('false');
    }
    // Сведения открылись в нижней зоне, и в строительстве по карману — с обещанием размещения.
    expect(element('#panel .detail').textContent).toContain(ru['ui.detail.tower_place']);
    expect(element('#hud [data-hud="status"]').textContent).toBe(
      t('ui.status.placing', { tower_name: 'tower:macrophage' }),
    );

    // Второй клик по другой — переносит выбор, нажатой остаётся ровно одна.
    act(() => shopButton('tower:mast_cell').click());
    expect(m.store.get().selectedTower).toBe('tower:mast_cell');
    expect(shopButtons().filter((b) => b.getAttribute('aria-pressed') === 'true')).toHaveLength(1);
  });

  it('форму числа выбирает Intl.PluralRules языка, а не суффикс в коде', () => {
    // §14.6 приводит ровно этот пример (`ui.report.killed_one/_few/_many`). Словарь свой, а не из
    // `ru.json`: инвентарь дня 4 закрыт в обе стороны, ключей отчёта фаза 0 не заводит (D252), и
    // проверяется здесь слой `t()`, а не содержимое файла контента.
    setLocale('ru', {
      'ui.report.killed_one': '{n} патоген убит',
      'ui.report.killed_few': '{n} патогена убито',
      'ui.report.killed_many': '{n} патогенов убито',
    });

    expect(t('ui.report.killed', { n: 1 }), 'одна форма').toBe('1 патоген убит');
    expect(t('ui.report.killed', { n: 3 }), 'вторая форма').toBe('3 патогена убито');
    expect(t('ui.report.killed', { n: 5 }), 'третья форма').toBe('5 патогенов убито');

    // Английских форм две, и `_many` у него не выбирается никогда: суффикс приходит от языка, а не
    // от кода — иначе `_few` искался бы и в EN, где такого ключа нет вовсе.
    setLocale('en', {
      'ui.report.killed_one': '{n} pathogen killed',
      'ui.report.killed_other': '{n} pathogens killed',
    });

    expect(t('ui.report.killed', { n: 1 })).toBe('1 pathogen killed');
    expect(t('ui.report.killed', { n: 3 })).toBe('3 pathogens killed');
  });
  it('число печатается записью своего языка, а не одной на оба', () => {
    // Проверка четырёхзначная намеренно: до тысячи записи RU и EN совпадают, и `Intl.NumberFormat`
    // с прибитым языком остаётся невидимым на всех числах панели (цены 90–140, координаты клетки).
    // В игре это «1,000» в русском интерфейсе, тогда как §14.6 требует `Intl.NumberFormat(locale)`.
    const price = { tower_name: 'tower:macrophage', price: 1000 };

    const ruLine = t('ui.shop.item', price);
    expect(ruLine, 'в русской записи тысячи разделяет неразрывный пробел').toContain('1\u00A0000');
    expect(ruLine, 'и не запятая').not.toContain('1,000');

    setLocale('en', en);
    const enLine = t('ui.shop.item', price);
    expect(enLine, 'в английской — запятая').toContain('1,000');
    expect(enLine, 'и не неразрывный пробел').not.toContain('1\u00A0000');
  });

  it('наведение по полю даёт клетку C3, нажатие при размещении — постройку, снятый ввод — тишину', () => {
    const m = mountAll({ selectedTower: 'tower:macrophage' });
    const { x, y, cell } = buildableCell();

    // Проводка ввода: без `eventMode` Pixi не доставит полю ни движения, ни нажатия.
    expect(m.field.eventMode, 'поле слушает указатель (§14.3)').toBe('static');
    const hit = m.field.hitArea as Rectangle;
    expect([hit.x, hit.y, hit.width, hit.height], 'область наведения — прямоугольник биома').toEqual([
      0,
      0,
      biome.width * CELL_PX,
      biome.height * CELL_PX,
    ]);

    // Снимок рождается на входе в клетку и на переходе в соседнюю — и больше ни разу.
    const seen: number[] = [];
    const off = m.store.subscribe((state) => {
      if (seen[seen.length - 1] !== state.hoverCell) seen.push(state.hoverCell);
    });
    act(() => {
      m.field.emit('pointermove', pointerAt((x + 0.25) * CELL_PX, (y + 0.25) * CELL_PX));
      m.field.emit('pointermove', pointerAt((x + 0.75) * CELL_PX, (y + 0.75) * CELL_PX));
      m.field.emit('pointermove', pointerAtCell(x + 1, y));
    });
    off();
    expect(seen, 'два движения в одной клетке — одна клетка, переход в соседнюю — вторая').toEqual([cell, cell + 1]);

    act(() => m.field.emit('pointermove', pointerAtCell(x, y)));
    expect(m.store.get().hoverCell, 'плоский индекс C3 — y × width + x').toBe(cell);
    expect(m.store.get().hoverCell).not.toBe(x * biome.height + y);

    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.dispatched, 'нажатие отправляет действие §17.5 с той же клеткой').toEqual([
      { type: 'build', tower: 'tower:macrophage', cell },
    ]);

    // За краем биома клетки нет: ни наведения, ни постройки.
    act(() => m.field.emit('pointermove', pointerAt(biome.width * CELL_PX + 1, CELL_PX / 2)));
    expect(m.store.get().hoverCell, 'справа за краем клетки нет').toBe(-1);
    act(() => m.field.emit('pointerdown', pointerAt(-1, -1)));
    expect(m.dispatched, 'нажатие мимо поля не строит').toHaveLength(1);

    // Нажатие на стену при размещении не строит, а объясняет клетку сообщением у точки.
    const wall = firstWallCell();
    act(() => m.field.emit('pointerdown', pointerAtCell(wall % biome.width, Math.trunc(wall / biome.width))));
    expect(m.dispatched).toHaveLength(1);
    expect(m.store.get().note?.key).toBe('ui.cell.wall');

    // Курсор ушёл с поля — клетки нет.
    act(() => m.field.emit('pointermove', pointerAtCell(x, y)));
    act(() => m.field.emit('pointerleave', pointerAtCell(x, y)));
    expect(m.store.get().hoverCell, 'курсор ушёл с поля — клетки нет').toBe(-1);

    // Снятый ввод отпускает поле.
    act(() => m.unmount());
    mounted = [];
    act(() => {
      m.field.emit('pointermove', pointerAtCell(x, y));
      m.field.emit('pointerdown', pointerAtCell(x, y));
    });
    expect(m.store.get().hoverCell, 'снятый ввод поле не слушает').toBe(-1);
    expect(m.dispatched, 'снятый ввод не строит').toHaveLength(1);
  });

  it('справка «Где строить» объясняет клетку, а без выбора и справки клик по клетке ничего не делает', () => {
    const m = mountAll();
    const { x, y } = buildableCell();
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.store.get().note, 'без справки сообщения нет').toBeNull();
    act(() => m.store.set({ buildLayer: true, stack: ['build'] }));
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.store.get().note?.key).toBe('ui.cell.buildable');
    expect(element('#toast').textContent).toBe(ru['ui.cell.buildable']);
    expect(m.dispatched, 'справка не строит').toEqual([]);
  });

  it('клик по пустому месту поля снимает всё выбранное, кроме слоёв; размещение и справка — как прежде (D327)', () => {
    const { x, y } = buildableCell();
    const wall = firstWallCell();
    const m = mountAll({
      atp: 0,
      creature: 7,
      selectedTower: 'tower:complement',
      routes: true,
      stack: ['routes', 'tower', 'creature'],
    });
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    const s = m.store.get();
    expect([s.creature, s.selectedTower], 'враг и показанная башня сняты').toEqual([null, null]);
    expect([s.routes, s.stack], 'слой путей — переключатель, он остаётся').toEqual([true, ['routes']]);
    expect(m.dispatched, 'клик по пустому месту не строит').toEqual([]);

    // «Где строить»: клик по клетке объясняет её и выбранного не снимает
    act(() =>
      m.store.set({ selectedTower: 'tower:complement', buildLayer: true, stack: ['routes', 'tower', 'build'] }),
    );
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.store.get().note?.key).toBe('ui.cell.buildable');
    expect(m.store.get().selectedTower).toBe('tower:complement');

    // размещение: на башню хватает АТФ — клик по стене объясняет клетку, а выбор остаётся
    const price = content.towers['tower:macrophage'].cost;
    act(() => m.store.set({ atp: price, selectedTower: 'tower:macrophage', buildLayer: false, stack: ['tower'] }));
    act(() => m.field.emit('pointerdown', pointerAtCell(wall % biome.width, Math.trunc(wall / biome.width))));
    expect(m.store.get().note?.key).toBe('ui.cell.wall');
    expect(m.store.get().selectedTower).toBe('tower:macrophage');
    expect(m.dispatched).toEqual([]);
  });

  it('призрак постройки стоит в клетке под курсором и только при выборе', () => {
    const field = new Container();
    // Выбрана НЕ та башня, которой пользуются остальные случаи файла: на макрофаге подмена
    // `state.selectedTower` фиксированным `tower:macrophage` невидима, а силуэты у прототипов разные
    // — игрок ставил бы одну фигуру, а видел другую.
    const selected = 'tower:mast_cell';

    // Клетка с несовпадающими координатами: на квадратном индексе перестановка x и y незаметна.
    drawBuildGhost(
      field,
      biome,
      { ...freshState(), selectedTower: selected, hoverCell: 2 * biome.width + 8 },
      content,
      palette,
    );

    expect(field.children, 'призрак — один объект поверх статики').toHaveLength(1);
    const ghost = field.children[0];
    expect(ghost.alpha, 'силуэт читается как намерение, а не как стоящая башня').toBeLessThan(1);
    // Силуэт стоит в центре своей клетки — тем же правилом, что и настоящие башни.
    expect([ghost.children[0].position.x, ghost.children[0].position.y]).toEqual([8.5 * CELL_PX, 2.5 * CELL_PX]);

    // Чья это фигура: под курсором — силуэт ВЫБРАННОЙ башни, нарисованный тем же `drawTowers`, что
    // и настоящие башни. Вторая сверка — с силуэтом чужой башни — держит первую честной: без неё
    // зелёным оставалось бы и «все призраки одинаковые».
    const drawn = shape(ghost.children[0] as Graphics);
    expect(drawn, 'силуэт призрака — выбранная башня').toEqual(towerShape(selected));
    expect(drawn, 'и не другая башня арсенала').not.toEqual(towerShape('tower:macrophage'));

    // Без выбора и без курсора призрака нет вовсе: пустой слой, а не силуэт в клетке −1.
    const idle = new Container();
    drawBuildGhost(idle, biome, freshState(), content, palette);
    drawBuildGhost(idle, biome, { ...freshState(), selectedTower: 'tower:macrophage' }, content, palette);
    expect(idle.children).toHaveLength(0);

    // D257: призрак не обещает того, чего клик уже не сделает. До этого решения условие было
    // «выбрана башня и курсор на поле» и цены не знало вовсе, поэтому силуэт продолжал стоять в
    // клетке, когда остаток упал ниже цены, а тап молча не делал ничего.
    const hovered = { ...freshState(), selectedTower: selected, hoverCell: 2 * biome.width + 8 };
    const price = content.towers[selected].cost;

    const broke = new Container();
    drawBuildGhost(broke, biome, { ...hovered, atp: price - 1 }, content, palette);
    expect(broke.children, 'выбор дороже остатка призрака не даёт').toHaveLength(0);

    // Граница берётся РОВНО равной цене, как и у кнопки магазина: на ней видно подмену `>` на `>=`.
    const exact = new Container();
    drawBuildGhost(exact, biome, { ...hovered, atp: price }, content, palette);
    expect(exact.children, 'ровно на цене призрак есть').toHaveLength(1);
  });

  it('башня дороже остатка АТФ показана недоступной и нажатием по полю не ставится (D253)', () => {
    const cheapest = [...PROTO_TOWER_IDS].reduce((a, b) => (content.towers[a].cost <= content.towers[b].cost ? a : b));
    const price = content.towers[cheapest].cost;
    const { x, y, cell } = buildableCell();

    const m = mountAll({ atp: price - 1, selectedTower: cheapest, stack: ['tower'] });
    expect(shopButton(cheapest).getAttribute('aria-disabled'), 'на единицу дешевле цены — недоступна').toBe('true');
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.dispatched, 'и нажатием такая башня не ставится').toEqual([]);
    // недоступная башня — не размещение, а показ: клик по пустому месту снимает его (D327)
    expect(m.store.get().selectedTower).toBeNull();

    // Граница — ровно на цене: на ней видно подмену `>` на `>=`.
    act(() => m.store.set({ atp: price, selectedTower: cheapest, stack: ['tower'] }));
    expect(shopButton(cheapest).getAttribute('aria-disabled')).toBe('false');
    act(() => m.field.emit('pointerdown', pointerAtCell(x, y)));
    expect(m.dispatched, 'ровно на цене башня ставится').toEqual([{ type: 'build', tower: cheapest, cell }]);
  });

  it('клавиши: 1–4 — башня магазина, M и G — слои, F — скорость, Пробел и Esc — пауза, Enter — «Готов» (D293–D295)', () => {
    const m = mountAll();
    const key = (k: string, target: EventTarget = window, init: KeyboardEventInit = {}): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
      act(() => {
        target.dispatchEvent(e);
      });
      return e;
    };
    const ui = (): [boolean, boolean, readonly string[]] => {
      const s = m.store.get();
      return [s.routes, s.buildLayer, s.stack];
    };
    key('3');
    expect(m.store.get().selectedTower).toBe(PROTO_TOWER_IDS[2]);
    key('m');
    key('п');
    expect(ui()).toEqual([true, true, ['tower', 'routes', 'build']]);
    // B отдана биопсии (D295): в фазе 0 на ней ничего нет — ни в латинице, ни в ЙЦУКЕН.
    key('b');
    key('И');
    expect(ui(), 'B ничего не переключает').toEqual([true, true, ['tower', 'routes', 'build']]);
    // G — «Где строить» и в раскладке ЙЦУКЕН (п/П).
    key('G');
    expect(m.store.get().buildLayer).toBe(false);
    key('П');
    expect(m.store.get().buildLayer).toBe(true);

    // F — скорость по кругу ×1 → ×2 → ×3 → ×1 (D295), ×3 — с первой волны (D292); а/А — то же.
    const speeds: number[] = [];
    for (const k of ['f', 'А', 'F', 'а']) {
      key(k);
      speeds.push(m.store.get().speed);
    }
    expect(speeds).toEqual([2, 3, 1, 2]);

    // Пробел и Esc — пауза, всегда; выбранного Esc не трогает (D293).
    key(' ');
    expect(m.store.get().paused).toBe(true);
    key('Escape');
    expect(m.store.get().paused).toBe(false);
    key('Escape');
    expect(m.store.get().paused).toBe(true);
    expect(ui(), 'Esc выбора не снимает').toEqual([true, true, ['tower', 'routes', 'build']]);
    // С модификатором и на автоповторе клавиши молчат.
    key(' ', window, { ctrlKey: true });
    key('Escape', window, { repeat: true });
    key('f', window, { repeat: true });
    expect([m.store.get().paused, m.store.get().speed]).toEqual([true, 2]);

    // Пробел на кнопке в фокусе — тоже пауза, а кнопку браузер не нажимает: отменены и нажатие, и
    // отпускание, на котором браузер жмёт кнопку Пробелом (D294).
    const onButton = key(' ', shopButton(PROTO_TOWER_IDS[0]));
    expect(m.store.get().paused, 'Пробел на кнопке снимает паузу, как и без фокуса').toBe(false);
    expect(onButton.defaultPrevented, 'нажатие Пробела отменено').toBe(true);
    const up = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
    act(() => {
      shopButton(PROTO_TOWER_IDS[0]).dispatchEvent(up);
    });
    expect(up.defaultPrevented, 'отпускание Пробела отменено').toBe(true);
    expect(m.store.get().selectedTower, 'башня магазина не нажата').toBe(PROTO_TOWER_IDS[2]);
    // Автоповтор Пробела на кнопке тоже отменён: иначе его нажатие кнопку всё-таки нажало бы.
    expect(key(' ', shopButton(PROTO_TOWER_IDS[0]), { repeat: true }).defaultPrevented).toBe(true);

    // Enter — «Готов» только в фазе строительства идущего забега.
    key('Enter');
    expect(m.readies, 'без забега Enter ничего не начинает').toBe(0);
    act(() =>
      m.store.set({
        run: {
          state: 'build',
          wave: 1,
          generation: 1,
          coreHp: content.tuning.run.coreHp,
          masterSeed: 1,
          cards: [],
          waveSpec: { wave: 1, biomassBudget: 0, groups: [], fallback: false },
        } as unknown as RunModel,
      }),
    );
    key('Enter');
    expect(m.readies, 'Enter в строительстве — «Готов»').toBe(1);
    // Enter на кнопке в фокусе нажимает её, а не «Готов»: ввод его не трогает и не отменяет.
    const enter = key('Enter', shopButton(PROTO_TOWER_IDS[0]));
    expect([m.readies, enter.defaultPrevented]).toEqual([1, false]);
  });

  it('правая кнопка снимает выбранное в обратном порядке включения — над полем и над панелью (D293)', () => {
    const m = mountAll();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    });
    act(() => shopButton(PROTO_TOWER_IDS[0]).click());
    expect(m.store.get().stack).toEqual(['build', 'routes', 'tower']);
    // Нажатие правой кнопки — где угодно на странице, Ctrl+клик — тоже; меню браузера не открывается.
    const press = (on: EventTarget, init: MouseEventInit): void => {
      act(() => {
        on.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, ...init }));
      });
    };
    const order: string[] = [];
    const presses: [EventTarget, MouseEventInit][] = [
      [document.body, { button: 2 }],
      [shopButton(PROTO_TOWER_IDS[1]), { button: 2 }],
      [document.body, { button: 0, ctrlKey: true }],
    ];
    for (const [on, init] of presses) {
      press(on, init);
      const s = m.store.get();
      order.push(`${s.selectedTower ?? '-'},${s.routes},${s.buildLayer}`);
    }
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
    act(() => {
      shopButton(PROTO_TOWER_IDS[1]).dispatchEvent(menu);
    });
    expect(menu.defaultPrevented, 'меню браузера не открывается').toBe(true);
    expect(order).toEqual(['-,true,true', '-,false,true', '-,false,false']);
    expect(m.store.get().paused, 'шаг «назад» паузу не ставит').toBe(false);
    // Сцена поля правую кнопку и Ctrl+клик не принимает: не строит и выбор сама не снимает.
    act(() => shopButton(PROTO_TOWER_IDS[0]).click());
    const at = { x: CELL_PX / 2, y: CELL_PX / 2 };
    act(() => m.field.emit('pointerdown', { global: at, button: 2 } as unknown as FederatedPointerEvent));
    act(() =>
      m.field.emit('pointerdown', { global: at, button: 0, ctrlKey: true } as unknown as FederatedPointerEvent),
    );
    expect(m.dispatched, 'ни правая кнопка, ни Ctrl+клик не строят').toEqual([]);
    expect(m.store.get().selectedTower, 'и выбор не снимают').toBe(PROTO_TOWER_IDS[0]);
  });
});
