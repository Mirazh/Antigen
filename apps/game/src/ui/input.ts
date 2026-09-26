/**
 * Ввод забега — D288, исследование v3-5: клики по полю и клавиши.
 *
 * **Поле.** Клик принимает Pixi (§14.3, слой 0): координаты считает `toLocal` контейнера поля, DOM в
 * этом не участвует. Выбор срабатывает по нажатию кнопки (`pointerdown`), а не по `click`: на ×3 враг
 * за время щелчка уходит на треть клетки, и берётся ближайший к отрезку «где был 0,18 с назад → где
 * сейчас». Враг — всегда первым: ни справка «Где строить», ни размещение не перехватывают клик по
 * нему. Дальше по порядку: размещение башни (постройка через `dispatch`), клик по башне (её
 * подробности), справка по клетке, снятие выбора.
 *
 * **Клавиши.** Пробел — пауза (на кнопке в фокусе нажимает её), Enter — «Готов», 1–4 — башня
 * магазина, M — кратчайшие пути, B — где строить, Escape — сначала подсказка «i», затем выбранное в
 * обратном порядке. Раскладка ЙЦУКЕН читается теми же клавишами.
 */
import type { BiomeData, BuildAction, ContentIndex, Layout } from '@antigen/core';
import { CellType, applyLayout, canPlace, makeGrid } from '@antigen/core';
import type { FederatedPointerEvent } from 'pixi.js';
import { Rectangle } from 'pixi.js';

import { CELL_PX } from '../render/app';
import type { RenderApp } from '../render/app';
import type { CreatureRegistry } from '../render/creatures';
import type { Store, UiState } from '../state/store';
import { shopTowers } from './build-panel';
import type { MountedHud } from './hud';
import { escapeKey, placingTower, rememberPoint } from './hud';
import { selectCreature, selectTower, showTower, toggleBuild, toggleRoutes } from './selection';

/** Поправка выбора на движение врага: человек жмёт туда, где видел его мгновение назад (v3-5), с. */
export const PICK_LEAD_S = 0.18;

/** Через сколько миллисекунд под курсором враг показывает свою карточку (D288). */
const PEEK_MS = 300;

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

  const onDown = (e: FederatedPointerEvent): void => {
    // Правая кнопка — то же, что Escape (§14.4: «ПКМ или Esc»).
    if (e.button === 2) {
      escapeKey(store, deps.hud);
      return;
    }
    if (e.button !== 0) return;
    const p = local(e);
    const cell = cellOf(p);
    if (cell < 0) return;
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
    if (s.creature !== null) store.set(selectCreature(s, null));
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
    const p = local(e);
    pointer = p;
    const s = store.get();
    const cell = cellOf(p);
    const wantsCell = s.buildLayer || placingTower(s, deps.content) !== null;
    const hover = wantsCell ? cell : -1;
    if (s.hoverCell !== hover) store.set({ hoverCell: hover });
    const c = registry.pick(p.x, p.y, 0, s.speed);
    const canvas = app.app.canvas;
    const cursor =
      c !== null || deps.towerAt(p.x, p.y) !== null
        ? 'pointer'
        : placingTower(s, deps.content) !== null
          ? cellNote(deps, cell) === 'ui.cell.buildable'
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
  const onLeave = (): void => {
    pointer = null;
    clearPeek();
    if (store.get().hoverCell !== -1) store.set({ hoverCell: -1 });
  };

  target.on('pointerdown', onDown);
  target.on('pointermove', onMove);
  target.on('pointerleave', onLeave);

  const onKey = (e: KeyboardEvent): void => {
    // Пробел и Enter на кнопке в фокусе нажимают её — как везде. ОТСТУПЛЕНИЕ: Q23 — поведение
    // исследования v3; вопрос о Пробеле на кнопке в фокусе открыт.
    if (e.target instanceof HTMLButtonElement && (e.key === ' ' || e.key === 'Enter')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Удержание клавиши не щёлкает переключателем много раз.
    if (e.repeat) return;
    const k = e.key;
    const s = store.get();
    if (k === ' ' || k === 'p' || k === 'P' || k === 'з' || k === 'З') {
      e.preventDefault();
      store.set({ paused: !s.paused });
    } else if (k === 'Enter') {
      if (s.run !== null && s.run.state === 'build') deps.ready();
    } else if (k >= '1' && k <= '4') {
      // ОТСТУПЛЕНИЕ: Q25 — 1–4 — башни магазина, B — «Где строить», как в исследовании v3; спор с
      // клавишами C18.3 (биопсия на B) открыт.
      const tw = shopTowers(deps.content)[Number(k) - 1];
      if (tw !== undefined) store.set(selectTower(s, tw.id));
    } else if (k === 'm' || k === 'M' || k === 'ь' || k === 'Ь') {
      store.set(toggleRoutes(s));
    } else if (k === 'b' || k === 'B' || k === 'и' || k === 'И') {
      store.set(toggleBuild(s));
    } else if (k === 'Escape') {
      // ОТСТУПЛЕНИЕ: Q28 — Esc снимает выбранное (D288), паузу не ставит (C18.4: Space/Esc/кнопка).
      escapeKey(store, deps.hud);
    }
  };
  window.addEventListener('keydown', onKey);
  // Контекстное меню браузера над полем не открывается: правая кнопка снимает выбор.
  const canvas = (app.app as { canvas?: HTMLCanvasElement } | undefined)?.canvas;
  const noMenu = (e: Event): void => e.preventDefault();
  canvas?.addEventListener?.('contextmenu', noMenu);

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
      canvas?.removeEventListener?.('contextmenu', noMenu);
    },
  };
}
