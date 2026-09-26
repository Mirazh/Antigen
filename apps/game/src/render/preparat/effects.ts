/**
 * Рисовальщики эффектов поля «Препарат» по семантическому слою (C20, D290; ART, раздел 2.6).
 *
 * Перенесено из исследования живого поля (`proto/render2.js`, коммит `bd3ab90`) с сохранением чисел.
 * Все функции чистые: получают `Graphics` кадра и координаты в пикселях поля, ничего не хранят.
 */
import type { Graphics } from 'pixi.js';

const TAU = Math.PI * 2;

/** Точка поля. */
export interface P {
  x: number;
  y: number;
}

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
 * Псевдоподия макрофага: от башни к цели, `k` — доля вытяжения.
 *
 * @param G графика
 * @param mac башня
 * @param x цель
 * @param y цель
 * @param k доля 0–1
 * @param fill тон тела клетки
 * @param edge тон контура
 */
export function pseudopod(G: Graphics, mac: P, x: number, y: number, k: number, fill: number, edge: number): void {
  if (k <= 0) return;
  const dx = x - mac.x;
  const dy = y - mac.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const start = 12;
  const len = Math.max(0, (d - start - 6) * Math.min(1, k));
  const px = -uy;
  const py = ux;
  const x0 = mac.x + ux * start;
  const y0 = mac.y + uy * start;
  const x1 = x0 + ux * len;
  const y1 = y0 + uy * len;
  G.poly([
    x0 + px * 6,
    y0 + py * 6,
    x1 + px * 3.5,
    y1 + py * 3.5,
    x1 + ux * 4,
    y1 + uy * 4,
    x1 - px * 3.5,
    y1 - py * 3.5,
    x0 - px * 6,
    y0 - py * 6,
  ])
    .fill({ color: fill, alpha: 0.97 })
    .stroke({ width: 1.8, color: edge, alpha: 0.95 });
}

/**
 * Цель псевдоподии, при которой её остриё на пике (`kmax`) касается края тела радиусом `rc`.
 *
 * @param mac башня
 * @param x центр тела
 * @param y центр тела
 * @param rc полуширина тела
 * @param kmax пик вытяжения
 */
export function tipAim(mac: P, x: number, y: number, rc: number, kmax: number): [number, number] {
  const dx = x - mac.x;
  const dy = y - mac.y;
  const d = Math.hypot(dx, dy) || 1;
  const dd = (d - rc + 1 - 12) / kmax + 18;
  return [mac.x + (dx / d) * dd, mac.y + (dy / d) * dd];
}

/**
 * Капля комплемента в полёте: хвост — к башне.
 *
 * @param G графика
 * @param comp башня
 * @param x цель
 * @param y цель
 * @param k доля полёта
 * @param color тон кислоты
 * @param edge тёмная кромка капли
 */
export function droplet(G: Graphics, comp: P, x: number, y: number, k: number, color: number, edge: number): void {
  const px = comp.x + (x - comp.x) * k;
  const py = comp.y + (y - comp.y) * k;
  G.moveTo(px, py)
    .lineTo(px - (x - comp.x) * 0.12, py - (y - comp.y) * 0.12)
    .stroke({ width: 2.2, color, alpha: 0.55, cap: 'round' });
  G.circle(px, py, 3.2).fill({ color, alpha: 0.95 }).stroke({ width: 1, color: edge, alpha: 0.8 });
}

/**
 * Поры комплемента на теле.
 *
 * @param G графика
 * @param x центр тела
 * @param y центр тела
 * @param r радиус тела
 * @param color тон кислоты
 * @param white светлая сердцевина поры
 * @param a непрозрачность
 */
export function pores(G: Graphics, x: number, y: number, r: number, color: number, white: number, a: number): void {
  for (const q of [0.4, 2.2, 4.1]) {
    G.circle(x + Math.cos(q) * r * 0.8, y + Math.sin(q) * r * 0.8, 2.2)
      .fill({ color: white, alpha: a * 0.8 })
      .stroke({ width: 1.5, color, alpha: a });
  }
}

/**
 * Попадание макрофага: три штриха удара у края тела со стороны башни (кольцо на поле значит другое).
 *
 * @param G графика
 * @param x центр тела
 * @param y центр тела
 * @param r радиус тела
 * @param mac башня
 * @param color тон фагоцитоза
 * @param white подложка штриха
 */
export function hitTicks(G: Graphics, x: number, y: number, r: number, mac: P, color: number, white: number): void {
  const a0 = Math.atan2(mac.y - y, mac.x - x);
  for (const da of [-0.55, 0, 0.55]) {
    const a = a0 + da;
    const x0 = x + Math.cos(a) * (r + 2);
    const y0 = y + Math.sin(a) * (r + 2);
    const x1 = x + Math.cos(a) * (r + 8);
    const y1 = y + Math.sin(a) * (r + 8);
    G.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 4.2, color: white, alpha: 0.75, cap: 'round' });
    G.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 2.2, color, alpha: 0.95, cap: 'round' });
  }
}

/**
 * Огонь по неустойчивому: подпалины по краю, а не заливка тела.
 *
 * @param G графика
 * @param x центр
 * @param y центр
 * @param r радиус
 * @param color тон огня
 * @param a непрозрачность
 */
export function scorch(G: Graphics, x: number, y: number, r: number, color: number, a: number): void {
  for (let k = 0; k < 4; k++) {
    const q = k * 1.6 + 0.3;
    G.moveTo(x + Math.cos(q) * (r + 1), y + Math.sin(q) * (r + 1))
      .arc(x, y, r + 1, q, q + 0.7)
      .stroke({ width: 2.4, color, alpha: a * 0.95 });
  }
}

/**
 * Стойкий к огню: искры отлетают от рёбер.
 *
 * @param G графика
 * @param x центр
 * @param y центр
 * @param r радиус
 * @param src центр взрыва
 * @param color тон огня
 * @param a непрозрачность
 */
export function sparks(G: Graphics, x: number, y: number, r: number, src: P, color: number, a: number): void {
  const base = Math.atan2(y - src.y, x - src.x);
  for (let k = -2; k <= 2; k++) {
    const q = base + k * 0.45;
    G.moveTo(x + Math.cos(q) * (r + 5), y + Math.sin(q) * (r + 5))
      .lineTo(x + Math.cos(q) * (r + 10), y + Math.sin(q) * (r + 10))
      .stroke({ width: 1.6, color, alpha: a, cap: 'round' });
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
