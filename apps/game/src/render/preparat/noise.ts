/**
 * Детерминированный шум и генератор косметики живого поля «Препарат» (D281; ART, раздел 2.6).
 *
 * Перенесено из исследования живого поля (`docs/research/living-field/proto/lib/rng.js`, коммит
 * `bd3ab90`) без изменения чисел: ткань, тела и фон обязаны совпадать с образцом кадр в кадр.
 *
 * Это код представления, а не ядра, и `Math.random` здесь не запрещён правилом §17.2 — но он и не
 * нужен: кадр косметики — чистая функция сида, биома и времени, поэтому два снимка одного
 * состояния совпадают побайтно, а ткань, досчитанная в фоновом Worker-е, совпадает с тканью 1×.
 * Потоки ГСЧ ядра сюда не заходят и отсюда не читаются.
 */

/** FNV-1a над строкой — ключ генератора по имени потока. */
export function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/**
 * Генератор mulberry32: равномерное [0, 1).
 *
 * @param seed начальное состояние
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Генератор потока по имени: одинаковые части — одинаковая последовательность.
 *
 * @param parts части имени потока
 */
export function rngFor(...parts: (string | number)[]): () => number {
  return mulberry32(hashStr(parts.join('|')));
}

/** Хэш точки решётки → [0, 1). */
function h2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smoothT = (t: number): number => t * t * (3 - 2 * t);

/**
 * Шум значений на решётке с шагом 1: плавный, [0, 1).
 *
 * @param x координата
 * @param y координата
 * @param seed поток шума
 */
export function valueNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothT(x - ix);
  const fy = smoothT(y - iy);
  const a = h2(ix, iy, seed);
  const b = h2(ix + 1, iy, seed);
  const c = h2(ix, iy + 1, seed);
  const d = h2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/**
 * Фрактальный шум: сумма октав `valueNoise`, нормированная в [0, 1).
 *
 * @param x координата
 * @param y координата
 * @param seed поток
 * @param oct число октав
 */
export function fbm(x: number, y: number, seed: number, oct = 4): number {
  let s = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    s += amp * valueNoise(x * f, y * f, seed + i * 101);
    f *= 2;
    amp *= 0.5;
  }
  return s / (1 - Math.pow(0.5, oct));
}

/** Ограничить отрезком. */
export function clamp(v: number, a = 0, b = 1): number {
  return v < a ? a : v > b ? b : v;
}

/** Линейная смесь. */
export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Плавная ступень от `a` к `b` (в обе стороны: `a > b` даёт спад). */
export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** Цвет тремя каналами 0–255. */
export type Rgb = [number, number, number];

/**
 * Тон палитры `0xRRGGBB` → три канала.
 *
 * @param c тон палитры
 */
export function rgb(c: number): Rgb {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

/**
 * Строка CSS `rgba(…)` для Canvas2D.
 *
 * @param c тон палитры или три канала
 * @param a непрозрачность
 */
export function rgba(c: number | Rgb, a = 1): string {
  const [r, g, b] = typeof c === 'number' ? rgb(c) : c;
  return `rgba(${r | 0},${g | 0},${b | 0},${a})`;
}

/**
 * Смесь двух цветов по каналам.
 *
 * @param c1 первый цвет
 * @param c2 второй цвет
 * @param t доля второго
 */
export function mixc(c1: number | Rgb, c2: number | Rgb, t: number): Rgb {
  const a = typeof c1 === 'number' ? rgb(c1) : c1;
  const b = typeof c2 === 'number' ? rgb(c2) : c2;
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}
