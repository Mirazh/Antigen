/**
 * Ввод забега — D288, исследование v3-5: клики по полю и клавиши.
 *
 * **Поле.** Клик принимает Pixi (§14.3, слой 0): координаты считает `toLocal` контейнера поля, DOM в
 * этом не участвует. Выбор срабатывает по нажатию кнопки (`pointerdown`), а не по `click`: на ×3 враг
 * за время щелчка уходит на треть клетки, и берётся ближайший к отрезку «где был 0,18 с назад → где
 * сейчас». Враг — всегда первым: ни справка «Где строить», ни размещение не перехватывают клик по
 * нему. Дальше по порядку: размещение башни (постройка через `dispatch`), клик по башне (её
 * подробности), справка по клетке. Клик по пустому месту снимает всё выбранное — врага, башню,
 * подробности карты, «Найти»; слои остаются (D327).
 *
 * **Клавиши.** Пробел и Esc — пауза всегда, и на кнопке в фокусе тоже: кнопку Пробел не нажимает
 * (D293, D294). Enter — кнопка в фокусе, без неё в строительстве — «Готов». F — скорость по кругу
 * ×1 → ×2 → ×3, 1–4 — башня магазина, M — кратчайшие пути, G — где строить (D295); B свободна — она
 * отдана биопсии. Раскладка ЙЦУКЕН читается теми же клавишами.
 *
 * **Правая кнопка мыши по полю** — шаг «назад» (D293): сначала подсказка «i», затем выбранное в
 * обратном порядке включения.
 *
 * **За краем карты** (D322, погружённая композиция): там та же плотная ткань, что клетки `wall`, и
 * ввод отвечает, как над нестроимой клеткой: при размещении — курсор «нельзя» и рамка клетки без
 * круга дальности, клик — заметка «Плотная ткань…», над продолжением сосуда входа — «Сосуд…». Враг,
 * нарисованный там подводом ко входу, выбирается так же, как на карте.
 */
import type { BiomeData, BuildAction, ContentIndex, Layout } from '@antigen/core';
import { CellType, applyLayout, canPlace, makeGrid } from '@antigen/core';
import { inletEdge } from '../render/preparat/surround';
import type { FederatedPointerEvent } from 'pixi.js';
import { Rectangle } from 'pixi.js';

import { CELL_PX } from '../render/app';
import type { RenderApp } from '../render/app';
import type { CreatureRegistry } from '../render/creatures';
import type { Store, UiState } from '../state/store';
import { shopTowers } from './build-panel';
import type { MountedHud } from './hud';
import { placingTower, rememberPoint, unwindSelection } from './hud';
import { clearFocus, selectCreature, selectTower, showTower, toggleBuild, toggleRoutes } from './selection';

/** Поправка выбора на движение врага: человек жмёт туда, где видел его мгновение назад (v3-5), с. */
export const PICK_LEAD_S = 0.18;

/** Через сколько миллисекунд под курсором враг показывает свою карточку (D288). */
const PEEK_MS = 300;

/** Скоростей волны три: ×1, ×2, ×3 (D288, C1); F идёт по ним по кругу (D295). */
const SPEEDS = 3;

/** Что сказать о клетке справкой «Где строить» по её типу (C3): ткань и вход — путь врага. */
const CELL_KEYS: Record<number, string> = {
  [CellType.wall]: 'ui.cell.wall',
  [CellType.core_organ]: 'ui.cell.core',
  [CellType.spawn_vessel]: 'ui.cell.vessel',
  [CellType.tissue]: 'ui.cell.vessel',
  [CellType.tower]: 'ui.cell.tower',
};

/** Что ввод берёт снаружи. */
export interface InputDeps {
  store: Store<UiState>;
  content: ContentIndex;
  biome: BiomeData;
  app: RenderApp;
  registry: CreatureRegistry;
  hud: Pick<MountedHud, 'infoVisible' | 'closeInfo'>;
  /** Действие строительства — та же воронка, что у оснастки (`dispatch` точки входа). */
  dispatch(a: BuildAction): void;
  /** «Готов». */
  ready(): void;
  /** Башня под точкой поля, px поля; `null` — нет. Вид поля знает, где его башни. */
  towerAt(x: number, y: number): string | null;
  /** Расстановка игрока: занятые клетки. */
  layout: Layout;
  /** Погружённая композиция (D322): поле ткани за краем карты тоже принимает ввод. */
  immersive?: boolean;
}

/**
 * Что скажет справка о клетке за краем карты (D322): продолжение сосуда входа — путь врага, всё
 * остальное — плотная ткань.
 *
 * @param biome биом
 * @param x клетка, может быть вне карты
 * @param y клетка, может быть вне карты
 */
export function outsideNote(biome: BiomeData, x: number, y: number): string {
  for (const s of biome.spawns) {
    const edge = inletEdge(biome, s);
    const lane =
      (edge === 'left' && x < 0 && y === s.y) ||
      (edge === 'right' && x >= biome.width && y === s.y) ||
      (edge === 'top' && y < 0 && x === s.x) ||
      (edge === 'bottom' && y >= biome.height && x === s.x);
    if (lane) return 'ui.cell.vessel';
  }
  return 'ui.cell.wall';
}

/**
 * Что скажет справка о клетке (D288): можно ли строить, а если нет — почему. «Нельзя: перекроет путь»
 * решает та же чистая функция ядра, что проверяет постройку (`canPlace`, §5.2).
 *
 * @param deps биом и расстановка
 * @param cell плоский индекс клетки
 */
export function cellNote(deps: Pick<InputDeps, 'biome' | 'layout'>, cell: number): string {
  const grid = makeGrid(deps.biome);
  applyLayout(grid, deps.layout);
  const kind = grid.cells[cell];
  if (kind === CellType.buildable) return canPlace(grid, cell) ? 'ui.cell.buildable' : 'ui.cell.blocked';
  return CELL_KEYS[kind] ?? 'ui.cell.wall';
}

/** Подключённый ввод. */
export interface AttachedInput {
  /**
   * Кадр: враг под неподвижным курсором ушёл или сменился — карточка по наведению гаснет. Сцена Pixi
   * открыта `static`, и движения указателя без движения мыши она не присылает.
   */
  frame(): void;
  /** Отписаться. */
  detach(): void;
}

/**
 * Подписать поле и окно на ввод забега.
 *
 * @param deps стор, контент, биом, приложение, реестр, HUD, приёмники действий
 */
export function attachInput(deps: InputDeps): AttachedInput {
  const { store, biome, app, registry } = deps;
  const field = app.field;
  field.eventMode = 'static';
  field.hitArea = new Rectangle(0, 0, biome.width * CELL_PX, biome.height * CELL_PX);
  // Слушает сцена, а не контейнер поля. Сцена открыта для кликов (`eventMode = 'static'`, §14.3), и
  // Pixi считает весь её рисунок целью: клик по телу врага достаётся сцене, до поля не доходит, и
  // выбрать врага было бы нельзя. Поле с `hitArea` даёт сцене клики и по пустым клеткам.
  const target = app.app?.stage ?? field;
  // За краем карты — ткань того же поля (D322): сцена принимает клики по всему канвасу, а не только
  // там, где у неё рисунок.
  const immersive = deps.immersive === true;
  if (immersive && app.app?.stage !== undefined) app.app.stage.hitArea = { contains: (): boolean => true };

  const local = (e: FederatedPointerEvent): { x: number; y: number } => field.toLocal(e.global);
  const cellOf = (p: { x: number; y: number }): number => {
    const x = Math.floor(p.x / CELL_PX);
    const y = Math.floor(p.y / CELL_PX);
    if (x < 0 || y < 0 || x >= biome.width || y >= biome.height) return -1;
    return y * biome.width + x;
  };
  const screen = (p: { x: number; y: number }): { x: number; y: number } => {
    const L = store.get().layout;
    return L === null ? p : { x: L.field.x + p.x * L.field.s, y: L.field.y + p.y * L.field.s };
  };
  let seq = 0;
  const note = (key: string, p: { x: number; y: number }): void => {
    const at = screen(p);
    store.set({ note: { key, x: at.x, y: at.y, seq: ++seq } });
  };
  /** Клетка за краем карты под точкой (D322), в клетках карты; `null` — точка на карте. */
  const outCell = (p: { x: number; y: number }): { x: number; y: number } | null => {
    if (!immersive) return null;
    const x = Math.floor(p.x / CELL_PX);
    const y = Math.floor(p.y / CELL_PX);
    return x >= 0 && y >= 0 && x < biome.width && y < biome.height ? null : { x, y };
  };

  /** Нажатие за краем карты (D322): враг подвода — первым, дальше — как по нестроимой клетке. */
  const onDownOut = (p: { x: number; y: number }, out: { x: number; y: number }): void => {
    const s = store.get();
    const at = screen(p);
    rememberPoint(at.x, at.y);
    const c = registry.pick(p.x, p.y, s.paused ? 0 : PICK_LEAD_S, s.speed, performance.now());
    if (c !== null) {
      if (s.creature !== c.id) store.set(selectCreature(s, c.id));
      return;
    }
    if (placingTower(s, deps.content) !== null || s.buildLayer) {
      note(outsideNote(biome, out.x, out.y), p);
      return;
    }
    const clear = clearFocus(s);
    if (clear !== null) store.set(clear);
  };

  const onDown = (e: FederatedPointerEvent): void => {
    // Правая кнопка и Ctrl+клик — шаг «назад» (D293), его ловит окно ниже, а не сцена: иначе над
    // панелью и полосами он не работал бы. Поле такие нажатия не принимает — иначе Ctrl+клик ставил бы
    // башню.
    if (e.button !== 0 || e.ctrlKey) return;
    const p = local(e);
    const cell = cellOf(p);
    if (cell < 0) {
      const out = outCell(p);
      if (out !== null) onDownOut(p, out);
      return;
    }
    const s = store.get();
    const at = screen(p);
    rememberPoint(at.x, at.y);
    // Враг — первым. На паузе поправки на движение нет: враг стоит там, где его видно.
    const c = registry.pick(p.x, p.y, s.paused ? 0 : PICK_LEAD_S, s.speed, performance.now());
    if (c !== null) {
      if (s.creature !== c.id) store.set(selectCreature(s, c.id));
      return;
    }
    const placing = placingTower(s, deps.content);
    if (placing !== null) {
      const key = cellNote(deps, cell);
      if (key === 'ui.cell.buildable') deps.dispatch({ type: 'build', tower: placing, cell });
      else note(key, p);
      return;
    }
    const tower = deps.towerAt(p.x, p.y);
    if (tower !== null) {
      // Клик по башне показывает её сведения и выбора не снимает — сколько ни кликай.
      store.set(showTower(s, tower));
      return;
    }
    if (s.buildLayer) {
      note(cellNote(deps, cell), p);
      return;
    }
    // Пустое место — снять всё выбранное, кроме слоёв (D327)
    const clear = clearFocus(s);
    if (clear !== null) store.set(clear);
  };

  // Наведение: клетка под курсором — призраку и справке; враг под курсором дольше 300 мс — карточке.
  let peekId: number | null = null;
  let peekTimer: ReturnType<typeof setTimeout> | null = null;
  /** Где курсор над полем, px поля; `null` — курсора над полем нет. */
  let pointer: { x: number; y: number } | null = null;
  const underPointer = (): number | null => {
    if (pointer === null) return null;
    return registry.pick(pointer.x, pointer.y, 0, store.get().speed)?.id ?? null;
  };
  const clearPeek = (): void => {
    if (peekTimer !== null) clearTimeout(peekTimer);
    peekTimer = null;
    peekId = null;
    if (store.get().peek !== null) store.set({ peek: null });
  };
  const onMove = (e: FederatedPointerEvent): void => {
    // Pixi слушает движение по всему документу: над полосами и панелью курсор не над тканью, и рамка
    // клетки за листком обещала бы ответ, которого клик там не даст (D322).
    if (immersive && e.nativeEvent.target !== app.app.canvas) {
      onLeave();
      return;
    }
    const p = local(e);
    pointer = p;
    const s = store.get();
    const cell = cellOf(p);
    const wantsCell = s.buildLayer || placingTower(s, deps.content) !== null;
    const hover = wantsCell ? cell : -1;
    if (s.hoverCell !== hover) store.set({ hoverCell: hover });
    const out = wantsCell ? outCell(p) : null;
    if (out?.x !== s.hoverOut?.x || out?.y !== s.hoverOut?.y) store.set({ hoverOut: out });
    const c = registry.pick(p.x, p.y, 0, s.speed);
    const canvas = app.app.canvas;
    const cursor =
      c !== null || deps.towerAt(p.x, p.y) !== null
        ? 'pointer'
        : placingTower(s, deps.content) !== null
          ? cell >= 0 && cellNote(deps, cell) === 'ui.cell.buildable'
            ? 'copy'
            : 'not-allowed'
          : s.buildLayer
            ? 'help'
            : 'default';
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
    const id = c?.id ?? null;
    if (id === peekId) return;
    clearPeek();
    if (id === null) return;
    peekId = id;
    peekTimer = setTimeout(() => {
      peekTimer = null;
      // Через 300 мс враг обязан быть под курсором до сих пор: на ×3 он успевает уйти.
      if (peekId === id && underPointer() === id) store.set({ peek: id });
      else clearPeek();
    }, PEEK_MS);
  };
  function onLeave(): void {
    pointer = null;
    clearPeek();
    if (store.get().hoverCell !== -1) store.set({ hoverCell: -1 });
    if (store.get().hoverOut !== null) store.set({ hoverOut: null });
  }

  target.on('pointerdown', onDown);
  target.on('pointermove', onMove);
  target.on('pointerleave', onLeave);

  const onKey = (e: KeyboardEvent): void => {
    // Enter на кнопке в фокусе нажимает её — как везде (D294).
    if (e.target instanceof HTMLButtonElement && e.key === 'Enter') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Экран загрузки (D323): поле и интерфейс под ним не видны — «Готов» по Enter начал бы волну вслепую.
    if (store.get().loading) return;
    const k = e.key;
    // Пробел — пауза и на кнопке в фокусе: браузер кнопку не нажимает и страницу не листает (D294).
    // Отменяется и автоповтор — он тоже нажал бы кнопку.
    if (k === ' ') e.preventDefault();
    // Удержание клавиши не щёлкает переключателем много раз.
    if (e.repeat) return;
    const s = store.get();
    if (k === ' ' || k === 'Escape' || k === 'p' || k === 'P' || k === 'з' || k === 'З') {
      // Esc — пауза всегда, как Пробел и кнопка паузы (D293).
      store.set({ paused: !s.paused });
    } else if (k === 'Enter') {
      if (s.run !== null && s.run.state === 'build') deps.ready();
    } else if (k === 'f' || k === 'F' || k === 'а' || k === 'А') {
      // Скорость по кругу ×1 → ×2 → ×3 → ×1 (D295); ×3 — с первой волны (D292).
      store.set({ speed: (s.speed % SPEEDS) + 1 });
    } else if (k >= '1' && k <= '4') {
      // 1–4 — башни магазина по порядку арсенала (D295).
      const tw = shopTowers(deps.content)[Number(k) - 1];
      if (tw !== undefined) store.set(selectTower(s, tw.id));
    } else if (k === 'm' || k === 'M' || k === 'ь' || k === 'Ь') {
      store.set(toggleRoutes(s));
    } else if (k === 'g' || k === 'G' || k === 'п' || k === 'П') {
      // «Где строить» — G (D295): B отдана биопсии, в фазе 0 на ней ничего нет.
      store.set(toggleBuild(s));
    }
  };
  // Кнопку браузер нажимает Пробелом на его отпускании: отмена нажатия гасит и эту половину (D294).
  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === ' ' && !(e.metaKey || e.ctrlKey || e.altKey)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);
  // Правая кнопка — шаг «назад» по всей странице игры, над полем и над панелью (D293). Ловится нажатие,
  // в фазе перехвата: оно приходит раньше, чем браузер переносит фокус, — а уход фокуса с «i» прячет
  // подсказку сам, и шаг «назад» тогда снял бы уже выбранное. Ctrl+клик — та же правая кнопка
  // (однокнопочный трекпад macOS). Меню браузера `contextmenu` не открывает нигде на странице.
  const onBack = (e: PointerEvent | MouseEvent): void => {
    if (store.get().loading) return;
    if (e.button === 2 || (e.button === 0 && e.ctrlKey)) unwindSelection(store, deps.hud);
  };
  const onMenu = (e: Event): void => e.preventDefault();
  window.addEventListener('pointerdown', onBack, true);
  window.addEventListener('contextmenu', onMenu);

  return {
    frame: (): void => {
      const peek = store.get().peek;
      if (peek !== null && underPointer() !== peek) clearPeek();
    },
    detach: (): void => {
      clearPeek();
      target.off('pointerdown', onDown);
      target.off('pointermove', onMove);
      target.off('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', onBack, true);
      window.removeEventListener('contextmenu', onMenu);
    },
  };
}
