/**
 * Раскладка интерфейса забега — D288, GDD §14.3: поле и панель одной группой по центру окна.
 *
 * Поле 3:2 получает высоту окна за вычетом полос и отступов; панель стоит рядом и берёт то, что
 * осталось, в пределах удобной для чтения ширины; если окну не хватает ширины, поле ужимается по ней.
 * Верхняя полоса идёт по ширине группы «поле + панель», нижняя — по ширине поля. Координаты — в
 * CSS-пикселях окна; канвас Pixi занимает окно целиком, а сцена ставится в прямоугольник поля.
 *
 * Числа здесь — раскладка D288, а не числа игры (§18.5): их знает §14.3, и меняются они вместе с ним.
 * Функция чистая: по ней же считают тест, страница и снимки кадров.
 */
import { CELL_PX } from '../render/app';

/** Малое окно — меньше 1180×680 (§14.3): тоньше полосы, уже панель, меньше промежутки. */
const BIG_W = 1180;
const BIG_H = 680;

/**
 * Меньше этого окно не ужимается: дальше страница прокручивается. Минимум — §14.7 (D42).
 * ОТСТУПЛЕНИЕ: Q27 — по §14.7 ниже минимума предупреждение и масштаб 0,75, а C18.6 назначает раскладку
 * D288 ширинам от 1024; здесь она держит и 960×540, как в исследовании v3-1 и в проверках переноса.
 * ОТСТУПЛЕНИЕ: Q24 — интерфейс на больших окнах не укрупняется: текст 14–16 px при любом поле.
 */
export const MIN_W = 960;
export const MIN_H = 540;

/** Прямоугольник в CSS-пикселях окна. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Раскладка окна. */
export interface UiLayout {
  /** Большое окно (от 1180×680). */
  big: boolean;
  W: number;
  H: number;
  /** Поле и его масштаб: CSS-пикселей на пиксель поля (32 на клетку). */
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
 */
export function computeLayout(winW: number, winH: number, cellsW: number, cellsH: number): UiLayout {
  const W = Math.max(MIN_W, winW);
  const H = Math.max(MIN_H, winH);
  const big = W >= BIG_W && H >= BIG_H;
  // отступ от края окна, промежуток поле–панель, высоты полос, зазор полоса–поле
  const M = big ? 16 : 8;
  const G = big ? 20 : 16;
  const TH = big ? 56 : 48;
  const BH = big ? 56 : 50;
  const GV = big ? 8 : 6;
  const fieldW = cellsW * CELL_PX;
  const fieldH = cellsH * CELL_PX;
  const sH = (H - 2 * M - TH - BH - 2 * GV) / fieldH;
  const PW = Math.round(clamp(W - 2 * M - G - fieldW * sH, big ? 340 : 296, big ? 380 : 330));
  const sW = (W - 2 * M - G - PW) / fieldW;
  const s = Math.min(sH, sW);
  const fw = fieldW * s;
  const fh = fieldH * s;
  const gw = fw + G + PW;
  const gh = TH + GV + fh + GV + BH;
  const x0 = Math.round((W - gw) / 2);
  const y0 = Math.round((H - gh) / 2);
  const field = { x: x0, y: y0 + TH + GV, w: fw, h: fh, s };
  return {
    big,
    W,
    H,
    field,
    top: { x: x0, y: y0, w: gw, h: TH },
    panel: { x: Math.round(x0 + fw + G), y: field.y, w: PW, h: Math.round(fh + GV + BH) },
    bottom: { x: x0, y: Math.round(field.y + fh + GV), w: fw, h: BH },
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
