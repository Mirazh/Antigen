/**
 * Раскладка интерфейса забега — D288, GDD §14.3: поле и панель одной группой по центру окна.
 * Погружённая композиция «Препарата» (D322) — `immersiveLayout` поверх неё: те же размеры, полосы у
 * краёв страницы и поля ткани вокруг карты.
 *
 * Поле 3:2 получает высоту окна за вычетом полос и отступов; панель стоит рядом и берёт то, что
 * осталось, в пределах удобной для чтения ширины; если окну не хватает ширины, поле ужимается по ней.
 * Верхняя полоса идёт по ширине группы «поле + панель», нижняя — по ширине поля. Координаты — в
 * CSS-пикселях окна; канвас Pixi занимает окно целиком, а сцена ставится в прямоугольник поля.
 *
 * **Масштаб интерфейса** `ui` (D302, D303). Полосы, панель, их поля и промежутки растут в `ui` раз;
 * поле вместе с ними не масштабируется, а пересчитывает оставшуюся область (C18.4). Стили интерфейса
 * писаны в пикселях при масштабе 1 — «пикселях раскладки»: коробка шириной `w` CSS px окна получает
 * ширину `w / ui` и `transform: scale(ui)`. Так кегль и все размеры внутри растут вместе, а
 * прямоугольник на экране совпадает с посчитанным здесь — по нему же ставится поле и ловятся клики.
 *
 * Числа здесь — раскладка D288, а не числа игры (§18.5): их знает §14.3, и меняются они вместе с ним.
 * Функция чистая: по ней же считают тест, страница и снимки кадров.
 */
import { CELL_PX } from '../render/app';

/** Малое окно — меньше 1180×680 в пикселях раскладки (§14.3): тоньше полосы, уже панель, меньше промежутки. */
const BIG_W = 1180;
const BIG_H = 680;

/**
 * Минимум окна — 960×540 (§14.7, D42). Раскладка D288 держится в окнах от 960 px шириной (D302);
 * окно меньше минимума показывает интерфейс и поле в 0,75 с полосой предупреждения, а меньше
 * 720×405 (минимум в 0,75) — ещё и прокручивается. Шторка окон 768–959 px — фаза 1 (T-1.11).
 */
export const MIN_W = 960;
export const MIN_H = 540;

/** Масштаб интерфейса и поля в окне меньше минимума (§14.7, D42, D302). */
export const SHRUNK_SCALE = 0.75;

/**
 * Укрупнение по высоте окна (D303): до 1080 CSS px масштаб 1, дальше линейно до 1,25 при 1440, выше —
 * 1,25. Ноутбуки и Full HD не меняются; на 2560×1440 текст 14–16 px иначе терялся рядом с полем.
 */
const GROW_FROM_H = 1080;
const GROW_TO_H = 1440;
const GROW_GAIN = 0.25;

/**
 * Масштаб интерфейса по высоте окна (D303): `1 + 0,25 · clamp((H − 1080) / 360, 0, 1)`.
 *
 * @param winH высота окна, CSS px
 */
export function uiScale(winH: number): number {
  return 1 + GROW_GAIN * clamp((winH - GROW_FROM_H) / (GROW_TO_H - GROW_FROM_H), 0, 1);
}

/**
 * Окно меньше минимума 960×540 (D302): интерфейс и поле в 0,75 и полоса предупреждения.
 *
 * @param winW ширина окна, CSS px
 * @param winH высота окна, CSS px
 */
export function isShrunk(winW: number, winH: number): boolean {
  return winW < MIN_W || winH < MIN_H;
}

/** Прямоугольник в CSS-пикселях окна. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Раскладка окна. */
export interface UiLayout {
  /** Большое окно (от 1180×680 в пикселях раскладки). */
  big: boolean;
  /** Масштаб интерфейса: CSS px окна на пиксель раскладки (D302, D303). */
  ui: number;
  /** Окно меньше 960×540: всё в 0,75, сверху полоса предупреждения (D302). */
  shrunk: boolean;
  /** Страница, CSS px: окно, а меньше 720×405 (и полосы предупреждения) — не меньше этого. */
  W: number;
  H: number;
  /** Поле и его масштаб: CSS px окна на пиксель поля (32 на клетку). */
  field: Rect & { s: number };
  top: Rect;
  panel: Rect;
  bottom: Rect;
}

/**
 * Посчитать раскладку окна.
 *
 * @param winW ширина окна, CSS px
 * @param winH высота окна, CSS px
 * @param cellsW ширина биома в клетках
 * @param cellsH высота биома в клетках
 * @param noteH высота полосы предупреждения малого окна, CSS px: её меряет страница, раскладка
 *   встаёт под неё (D302). В окне от минимума не читается.
 */
export function computeLayout(winW: number, winH: number, cellsW: number, cellsH: number, noteH = 0): UiLayout {
  const shrunk = isShrunk(winW, winH);
  // Масштаб по высоте (D303), но не шире окна (D318): раскладка D302 держится от 960 px ширины, и в
  // узком высоком окне укрупнение выносило бы верхнюю полосу и «i» за его край.
  const ui = shrunk ? SHRUNK_SCALE : Math.min(uiScale(winH), Math.max(1, winW / MIN_W));
  const note = shrunk ? noteH : 0;
  // Ниже минимума раскладка не ужимается дальше 960×540 в своих пикселях: страница прокручивается.
  const W = shrunk ? Math.max(MIN_W * ui, winW) : winW;
  const H = shrunk ? Math.max(MIN_H * ui, winH - note) : winH;
  const big = W >= BIG_W * ui && H >= BIG_H * ui;
  // отступ от края окна, промежуток поле–панель, высоты полос, зазор полоса–поле
  const M = (big ? 16 : 8) * ui;
  const G = (big ? 20 : 16) * ui;
  const TH = (big ? 56 : 48) * ui;
  const BH = (big ? 56 : 50) * ui;
  const GV = (big ? 8 : 6) * ui;
  const fieldW = cellsW * CELL_PX;
  const fieldH = cellsH * CELL_PX;
  const sH = (H - 2 * M - TH - BH - 2 * GV) / fieldH;
  // Ширина панели — целая в пикселях раскладки: в них писаны её стили.
  const PW = Math.round(clamp((W - 2 * M - G - fieldW * sH) / ui, big ? 340 : 296, big ? 380 : 330)) * ui;
  const sW = (W - 2 * M - G - PW) / fieldW;
  const s = Math.min(sH, sW);
  const fw = fieldW * s;
  const fh = fieldH * s;
  const gw = fw + G + PW;
  const gh = TH + GV + fh + GV + BH;
  const x0 = Math.round((W - gw) / 2);
  const y0 = note + Math.round((H - gh) / 2);
  const field = { x: x0, y: Math.round(y0 + TH + GV), w: fw, h: fh, s };
  return {
    big,
    ui,
    shrunk,
    W,
    H: H + note,
    field,
    top: { x: x0, y: y0, w: gw, h: TH },
    panel: { x: Math.round(x0 + fw + G), y: field.y, w: PW, h: Math.round(fh + GV + BH) },
    bottom: { x: x0, y: Math.round(field.y + fh + GV), w: fw, h: BH },
  };
}

/** Сколько клеток ткани от края карты до края страницы с каждой стороны (D322), с запасом в клетку. */
export interface Margins {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** Раскладка погружённой композиции: та же раскладка окна и поля ткани вокруг карты (D322). */
export interface ImmersiveLayout extends UiLayout {
  margins: Margins;
}

/** Сколько сосуда хотя бы видно левее входа, клетки (D322): враг приходит из-за края окна. */
const MIN_INLET_CELLS = 0.8;

/**
 * Раскладка погружённой композиции (D322): ткань — на всё окно, полосы и панель — листками поверх
 * спокойной периферии.
 *
 * Масштаб поля, масштаб интерфейса и размеры коробок — у `computeLayout` (D288, D302, D303, D318):
 * клетки и существа того же размера. Меняется только, где они стоят:
 * - полосы прижаты к верхнему и нижнему краю страницы, панель — под верхней полосой до низа;
 * - поле стоит по высоте посередине между полосами: при масштабе `computeLayout` карта целиком между
 *   ними (C18.6), а формула и при другом масштабе пустила бы под полосы только крайние ряды карты —
 *   ряды 0 и 15 `bloodstream`, плотную ткань;
 * - поле и панель — группой по центру окна, панель после всей ширины карты; левее поля видно хотя
 *   бы 0,8 клетки сосуда, уходящего за край окна, если на это хватает ширины.
 * В окнах, где поле упирается в высоту (16:9, 21:9), группа стоит там же, где у `computeLayout`, со
 * сдвигом до нескольких пикселей ради 0,8 клетки сосуда.
 *
 * @param winW ширина окна, CSS px
 * @param winH высота окна, CSS px
 * @param cellsW ширина биома в клетках
 * @param cellsH высота биома в клетках
 * @param noteH высота полосы предупреждения малого окна (D302), как у `computeLayout`
 */
export function immersiveLayout(
  winW: number,
  winH: number,
  cellsW: number,
  cellsH: number,
  noteH = 0,
): ImmersiveLayout {
  const base = computeLayout(winW, winH, cellsW, cellsH, noteH);
  const { ui, big, W, H } = base;
  const note = base.shrunk ? noteH : 0;
  const s = base.field.s;
  const M = (big ? 16 : 8) * ui;
  const G = (big ? 20 : 16) * ui;
  const TH = (big ? 56 : 48) * ui;
  const BH = (big ? 56 : 50) * ui;
  const GV = (big ? 8 : 6) * ui;
  const cell = CELL_PX * s;
  const PW = base.panel.w;
  const fw = cellsW * cell;
  const fh = cellsH * cell;
  // Панель — после всей ширины карты (последний столбец — плотная ткань) и промежутка G, как у игры.
  // целый пиксель, как все места раскладки D288: поле на дробном сдвиге рисуется размыто
  const xmin = Math.ceil(M + MIN_INLET_CELLS * cell);
  let x = Math.max(xmin, Math.round((W - (fw + G + PW)) / 2));
  let px = Math.round(x + fw + G);
  if (px + PW > W - M) {
    px = Math.round(W - M - PW);
    x = Math.round(Math.min(x, px - G - fw));
  }
  const py = Math.round(note + M + TH + GV);
  const tx = Math.max(M, x);
  // По вертикали внутренние ряды — между полосами, крайние могут уйти под них.
  const ymin = note + M + TH + GV - cell;
  const ymax = H - M - BH - GV - (cellsH - 1) * cell;
  const y = Math.round((ymin + ymax) / 2);
  return {
    ...base,
    field: { x, y, w: fw, h: fh, s },
    top: { x: tx, y: note + M, w: Math.round(px + PW - tx), h: TH },
    panel: { x: px, y: py, w: PW, h: Math.round(H - py - M) },
    bottom: { x: tx, y: Math.round(H - M - BH), w: Math.round(Math.min(fw, px - G - tx)), h: BH },
    margins: {
      l: Math.ceil(x / cell) + 1,
      t: Math.ceil(y / cell) + 1,
      r: Math.ceil((W - x - fw) / cell) + 1,
      b: Math.ceil((H - y - fh) / cell) + 1,
    },
  };
}

/**
 * Ограничить отрезком.
 *
 * @param v значение
 * @param a нижняя граница
 * @param b верхняя граница
 */
function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}
