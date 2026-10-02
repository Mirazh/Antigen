/**
 * Рисовальщики эффектов поля «Препарат» по семантическому слою (C20, D290; ART, раздел 2.6).
 *
 * Перенесено из исследования живого поля (`proto/render2.js`, коммит `bd3ab90`) с сохранением чисел.
 * Все функции чистые: получают `Graphics` кадра и координаты в пикселях поля, ничего не хранят.
 */
import type { Graphics } from 'pixi.js';

const TAU = Math.PI * 2;

/**
 * Пунктирное кольцо.
 *
 * @param G графика
 * @param x центр
 * @param y центр
 * @param r радиус
 * @param color тон
 * @param w толщина
 * @param a непрозрачность
 */
export function dashedRing(G: Graphics, x: number, y: number, r: number, color: number, w: number, a: number): void {
  const n = Math.max(12, Math.round((TAU * r) / 8));
  for (let k = 0; k < n; k += 2) {
    const a0 = (k / n) * TAU;
    const a1 = ((k + 1) / n) * TAU;
    G.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r)
      .arc(x, y, r, a0, a1)
      .stroke({ width: w, color, alpha: a });
  }
}

/**
 * Штриховка клетки (слой «Где строить»).
 *
 * @param G графика
 * @param x левый край клетки
 * @param y верхний край клетки
 * @param cell сторона клетки
 * @param color тон
 * @param a непрозрачность
 */
export function hatch(G: Graphics, x: number, y: number, cell: number, color: number, a = 0.7): void {
  for (let k = 6; k < 2 * cell; k += 8) {
    const x0 = x + Math.max(0, k - cell);
    const y0 = y + Math.min(k, cell);
    const x1 = x + Math.min(k, cell);
    const y1 = y + Math.max(0, k - cell);
    G.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 1, color, alpha: a });
  }
}

/**
 * Жгутики вытянутого и дробящегося тела (D283, D305) в системе поля: светлая кромка и три отрезка от
 * основания к кончику.
 *
 * @param G графика
 * @param x центр тела (у дробящегося — со сдвигом задней доли вдоль оси)
 * @param y центр тела
 * @param h курс тела
 * @param pts жгутики в системе тела
 * @param capsule тон кромки
 * @param flag тон жгутика
 * @param alpha непрозрачность
 * @param und волна по телу: сдвиг основания поперёк оси
 */
export function drawFlagella(
  G: Graphics,
  x: number,
  y: number,
  h: number,
  pts: [number, number][][],
  capsule: number,
  flag: number,
  alpha: number,
  und: ((u: number) => number) | null,
): void {
  const ca = Math.cos(h);
  const sa = Math.sin(h);
  for (const one of pts) {
    const dv = und ? und(one[0][0]) : 0;
    const P2 = one.map(([u, v]) => [x + ca * u - sa * (v + dv), y + sa * u + ca * (v + dv)]);
    G.moveTo(P2[0][0], P2[0][1]);
    for (let k = 1; k < P2.length; k++) G.lineTo(P2[k][0], P2[k][1]);
    G.stroke({ width: 2.4, color: capsule, alpha: 0.5 * alpha, cap: 'round', join: 'round' });
    for (const [k0, k1, lw] of [
      [0, 5, 1.5],
      [5, 10, 1.15],
      [10, 14, 0.85],
    ]) {
      G.moveTo(P2[k0][0], P2[k0][1]);
      for (let k = k0 + 1; k <= k1; k++) G.lineTo(P2[k][0], P2[k][1]);
      G.stroke({ width: lw, color: flag, alpha, cap: 'round', join: 'round' });
    }
  }
}

/**
 * Ворота вспышек в реальном времени (D290): новая вспышка источника показывается, только если с
 * прошлой ПОКАЗАННОЙ прошло не меньше `gap` секунд; решение принимается один раз на вспышку.
 *
 * @param gap наименьший промежуток между показанными вспышками источника, с
 */
export function makeGate(gap = 0.5): (source: string, now: number) => boolean {
  const last = new Map<string, number>();
  return (source, now) => {
    const prev = last.get(source);
    if (prev !== undefined && now - prev < gap - 1e-9) return false;
    last.set(source, now);
    return true;
  };
}
