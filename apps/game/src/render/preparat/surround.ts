/**
 * Ткань за краем карты — погружённая композиция «Препарата» (D322; ART, раздел 2.6).
 *
 * Перенесено из исследования погружённого поля v1 (`docs/research/immersive-field/proto/src/
 * tissue-ext.ts` ветки `docs/art-directions-v2`, коммит `16b7d43`) с сохранением чисел. Отличия от
 * исследования:
 * - успокоение, низкочастотная копия и вуаль считаются здесь, в Worker-е ткани, а не в главном
 *   потоке: растр на всё окно в несколько раз больше карты, и кадр игры не должен их ждать;
 * - средний тон для успокоения растра K× берётся у растра 1× (тот же радиус в пикселях поля): растр K×
 *   с двумя массивами того же размера занимал сотни мегабайт;
 * - проходимые клетки карты не успокаиваются вовсе: в исследовании шум изолинии заносил до 0,1
 *   успокоения на сосуды и строму.
 *
 * Генератор ткани (`tissue.ts`) не меняется: он получает сетку шире карты — карта биома на своём
 * месте, вокруг плотная ткань того же строения, что клетки `wall`, а сосуды входов продолжаются до
 * края сетки. Поэтому рисунок, масштаб, освещение и кромки непрерывны: у генератора нет «поля» и
 * «подложки», есть одна ткань.
 *
 * Модуль без DOM: его исполняет Worker ткани.
 */
import type { Margins } from '../../ui/layout';
import type { Rgb } from './noise';
import { fbm } from './noise';
import type { TissueInput } from './tissue';
import { REGION } from './tissue';

/** Клетка поля, px (§14.3). */
const CELL = 32;

/** Коды клеток C3 — те же числа, что `CellType` ядра; модуль Worker-а ядро не тянет. */
const WALL = 0;
const TISSUE = 1;
const BUILDABLE = 2;
const SPAWN = 3;
const CORE = 4;

/** Успокоение: с какого расстояния от проходимых клеток начинается и где полное, клетки. */
const CALM_FROM = 2.5;
const CALM_FULL = 12;
/** Разброс изолинии успокоения, клетки, и масштаб её изгибов: 1–2 языка на высоту экрана. */
const CALM_WOBBLE = 4.5;
const CALM_SCALE = 10;
/** Потолок успокоения и его крупная неравномерность: без одного «центра» максимума. */
const CALM_CAP = 0.85;
/** Насколько сохраняется мелкая деталь и насколько плотнее тон в полностью спокойной ткани. */
const DETAIL_KEEP = 0.48;
export const DENSER = 0.08;
/** Радиус среднего тона, px поля: деталь мельче гаснет к нему. */
const MEAN_R = 3;
/** Шаг сетки карты успокоения, px поля: карта гладкая, считать её в каждом пикселе незачем. */
const GRID = 8;
/** Низкочастотная копия ткани и вуаль: 1 пиксель на `LOW` px поля. */
export const LOW = 4;

/** Сторона карты биома, у которой стоит вход; `null` — вход не на краю карты. */
export type Edge = 'left' | 'right' | 'top' | 'bottom';

/**
 * Край карты, у которого стоит вход, или `null`, если вход внутри карты: продолжать его сосуд некуда.
 *
 * @param inp биом
 * @param s клетка входа
 */
export function inletEdge(inp: Pick<TissueInput, 'width' | 'height'>, s: { x: number; y: number }): Edge | null {
  if (s.x === 0) return 'left';
  if (s.x === inp.width - 1) return 'right';
  if (s.y === 0) return 'top';
  if (s.y === inp.height - 1) return 'bottom';
  return null;
}

/**
 * Расширенная сетка ткани: карта в середине, вокруг — плотная ткань, входы на краю карты — сосудом
 * до края сетки. Клетка входа карты становится сосудом, входом — крайняя клетка продолжения.
 *
 * @param inp биом
 * @param m поля вокруг карты, клетки
 */
export function extendedInput(inp: TissueInput, m: Margins): TissueInput {
  const W = inp.width + m.l + m.r;
  const H = inp.height + m.t + m.b;
  const cells = new Uint8Array(W * H).fill(WALL);
  for (let y = 0; y < inp.height; y++) {
    for (let x = 0; x < inp.width; x++) {
      const c = inp.cells[y * inp.width + x];
      const edge = c === SPAWN ? inletEdge(inp, { x, y }) : null;
      cells[(y + m.t) * W + x + m.l] = edge !== null ? TISSUE : c;
    }
  }
  const spawns: { x: number; y: number }[] = [];
  for (const s of inp.spawns) {
    const X = s.x + m.l;
    const Y = s.y + m.t;
    const edge = inletEdge(inp, s);
    if (edge === 'left') {
      for (let x = 0; x < X; x++) cells[Y * W + x] = TISSUE;
      spawns.push({ x: 0, y: Y });
    } else if (edge === 'right') {
      for (let x = X + 1; x < W; x++) cells[Y * W + x] = TISSUE;
      spawns.push({ x: W - 1, y: Y });
    } else if (edge === 'top') {
      for (let y = 0; y < Y; y++) cells[y * W + X] = TISSUE;
      spawns.push({ x: X, y: 0 });
    } else if (edge === 'bottom') {
      for (let y = Y + 1; y < H; y++) cells[y * W + X] = TISSUE;
      spawns.push({ x: X, y: H - 1 });
    } else {
      spawns.push({ x: X, y: Y });
    }
    const last = spawns[spawns.length - 1];
    cells[last.y * W + last.x] = SPAWN;
  }
  return {
    width: W,
    height: H,
    cells,
    core: { x: inp.core.x + m.l, y: inp.core.y + m.t },
    spawns,
    origin: { x: m.l, y: m.t },
  };
}

/**
 * Расстояние в клетках до проходимых клеток сетки (сосуд с продолжением, строма, вход, ядро) — фаска
 * Borgefors 1 / √2 по клеткам.
 *
 * @param inp расширенная сетка
 */
export function walkDistance(inp: TissueInput): Float32Array {
  const W = inp.width;
  const H = inp.height;
  const d = new Float32Array(W * H).fill(1e9);
  for (let i = 0; i < W * H; i++) {
    const c = inp.cells[i];
    if (c === TISSUE || c === BUILDABLE || c === SPAWN || c === CORE) d[i] = 0;
  }
  const D = Math.SQRT2;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - W] + 1);
        if (x > 0) v = Math.min(v, d[i - W - 1] + D);
        if (x < W - 1) v = Math.min(v, d[i - W + 1] + D);
      }
      d[i] = v;
    }
  }
  for (let y = H - 1; y >= 0; y--) {
    for (let x = W - 1; x >= 0; x--) {
      const i = y * W + x;
      let v = d[i];
      if (x < W - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < H - 1) {
        v = Math.min(v, d[i + W] + 1);
        if (x < W - 1) v = Math.min(v, d[i + W + 1] + D);
        if (x > 0) v = Math.min(v, d[i + W - 1] + D);
      }
      d[i] = v;
    }
  }
  return d;
}

/**
 * Расстояние до проходимых клеток в точке, px поля от угла сетки, — билинейно между центрами клеток.
 *
 * @param d расстояния по клеткам
 * @param W ширина сетки, клетки
 * @param H высота сетки, клетки
 * @param x точка, px поля
 * @param y точка, px поля
 */
export function distAt(d: Float32Array, W: number, H: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(W - 1, x / CELL - 0.5));
  const cy = Math.max(0, Math.min(H - 1, y / CELL - 0.5));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(W - 1, x0 + 1);
  const y1 = Math.min(H - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const a = d[y0 * W + x0] + (d[y0 * W + x1] - d[y0 * W + x0]) * fx;
  const b = d[y1 * W + x0] + (d[y1 * W + x1] - d[y1 * W + x0]) * fx;
  return a + (b - a) * fy;
}

/** Гладкая ступень на [0, 1]. */
export function smooth01(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c * c * (3 - 2 * c);
}

/** Карта успокоения на сетке `GRID` px поля: 0…`CALM_CAP`. */
export interface CalmGrid {
  gw: number;
  gh: number;
  g: Float32Array;
}

/**
 * Карта успокоения. Изолиния расстояния искривлена шумом со сдвигом координат (domain warp): на высоту
 * экрана приходится один-два «языка», граница не идёт параллельно краю карты. На проходимых клетках
 * успокоения нет.
 *
 * @param inp расширенная сетка
 * @param d расстояния до проходимых клеток
 * @param seed сид косметики
 */
export function calmGrid(inp: TissueInput, d: Float32Array, seed: number): CalmGrid {
  const W = inp.width;
  const H = inp.height;
  const gw = Math.ceil((W * CELL) / GRID) + 2;
  const gh = Math.ceil((H * CELL) / GRID) + 2;
  const g = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const cx = (gx * GRID) / CELL - 0.5;
      const cy = (gy * GRID) / CELL - 0.5;
      const wx = cx / CALM_SCALE + 1.6 * (fbm(cx / 6, cy / 6, seed + 5, 2) - 0.5);
      const wy = cy / CALM_SCALE + 1.6 * (fbm(cx / 6 + 3.7, cy / 6, seed + 6, 2) - 0.5);
      const n = (fbm(wx, wy, seed + 71, 3) - 0.5) * 2 * CALM_WOBBLE;
      const dist = distAt(d, W, H, gx * GRID, gy * GRID);
      const c = smooth01((dist + n - CALM_FROM) / (CALM_FULL - CALM_FROM)) * smooth01(dist);
      // крупная неравномерность 0,8…1,0 — чтобы в самом дальнем углу не собиралось одно пятно
      const lump = 0.8 + 0.2 * fbm(cx / 7, cy / 7, seed + 91, 2);
      g[gy * gw + gx] = Math.min(CALM_CAP, c * lump);
    }
  }
  return { gw, gh, g };
}

/**
 * Значение карты успокоения в точке растра K× (билинейно).
 *
 * @param G карта
 * @param x точка растра K×
 * @param y точка растра K×
 * @param K плотность растра
 */
export function calmAt(G: CalmGrid, x: number, y: number, K: number): number {
  const gx = Math.min(G.gw - 1.001, x / (GRID * K));
  const gy = Math.min(G.gh - 1.001, y / (GRID * K));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const i = y0 * G.gw + x0;
  const a = G.g[i] + (G.g[i + 1] - G.g[i]) * fx;
  const b = G.g[i + G.gw] + (G.g[i + G.gw + 1] - G.g[i + G.gw]) * fx;
  return a + (b - a) * fy;
}

/**
 * Размытие ящиком по одной оси, каналы RGB.
 *
 * @param src источник: `stride` значений на пиксель, RGB — первые три
 * @param stride значений на пиксель в источнике
 * @param dst приёмник, три значения на пиксель
 * @param W ширина
 * @param H высота
 * @param r радиус
 * @param horizontal по строкам или по столбцам
 */
function boxBlurRGB(
  src: ArrayLike<number>,
  stride: number,
  dst: Float32Array,
  W: number,
  H: number,
  r: number,
  horizontal: boolean,
): void {
  const n = horizontal ? W : H;
  const lines = horizontal ? H : W;
  const step = horizontal ? 1 : W;
  const win = 2 * r + 1;
  for (let l = 0; l < lines; l++) {
    const base = horizontal ? l * W : l;
    let a0 = 0;
    let a1 = 0;
    let a2 = 0;
    for (let k = -r; k <= r; k++) {
      const q = (base + Math.max(0, Math.min(n - 1, k)) * step) * stride;
      a0 += src[q];
      a1 += src[q + 1];
      a2 += src[q + 2];
    }
    for (let k = 0; k < n; k++) {
      const o = (base + k * step) * 3;
      dst[o] = a0 / win;
      dst[o + 1] = a1 / win;
      dst[o + 2] = a2 / win;
      const qa = (base + Math.max(0, k - r) * step) * stride;
      const qb = (base + Math.min(n - 1, k + r + 1) * step) * stride;
      a0 += src[qb] - src[qa];
      a1 += src[qb + 1] - src[qa + 1];
      a2 += src[qb + 2] - src[qa + 2];
    }
  }
}

/**
 * Средний тон растра 1× в окне `MEAN_R` px: к нему гаснет мелкая деталь периферии.
 *
 * @param px растр 1× RGBA
 * @param W ширина, px
 * @param H высота, px
 */
export function meanTone(px: Uint8ClampedArray, W: number, H: number): Float32Array {
  const tmp = new Float32Array(W * H * 3);
  boxBlurRGB(px, 4, tmp, W, H, MEAN_R, true);
  const mean = new Float32Array(W * H * 3);
  boxBlurRGB(tmp, 3, mean, W, H, MEAN_R, false);
  return mean;
}

/**
 * Успокоить периферию растра на месте: мелкая деталь гаснет к среднему тону, тон чуть плотнее.
 *
 * @param px растр K× RGBA
 * @param K плотность растра
 * @param W ширина растра 1×, px
 * @param H высота растра 1×, px
 * @param G карта успокоения
 * @param mean средний тон растра 1× (`meanTone`)
 */
export function calmRaster(
  px: Uint8ClampedArray,
  K: number,
  W: number,
  H: number,
  G: CalmGrid,
  mean: Float32Array,
): void {
  const WK = W * K;
  const HK = H * K;
  for (let Y = 0; Y < HK; Y++) {
    for (let X = 0; X < WK; X++) {
      const c = calmAt(G, X, Y, K);
      if (c <= 0.002) continue;
      // средний тон — билинейно по растру 1× в точке пикселя K×
      const x = Math.max(0, Math.min(W - 1, (X + 0.5) / K - 0.5));
      const y = Math.max(0, Math.min(H - 1, (Y + 0.5) / K - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const x1 = Math.min(W - 1, x0 + 1);
      const y1 = Math.min(H - 1, y0 + 1);
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * W + x0) * 3;
      const i10 = (y0 * W + x1) * 3;
      const i01 = (y1 * W + x0) * 3;
      const i11 = (y1 * W + x1) * 3;
      const keep = 1 - (1 - DETAIL_KEEP) * c;
      const dark = 1 - DENSER * c;
      const j = (Y * WK + X) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const m =
          (mean[i00 + ch] * (1 - fx) + mean[i10 + ch] * fx) * (1 - fy) +
          (mean[i01 + ch] * (1 - fx) + mean[i11 + ch] * fx) * fy;
        const tint = ch === 0 ? -2 : ch === 1 ? -3 : 1;
        px[j + ch] = (m + (px[j + ch] - m) * keep) * dark + tint * c;
      }
    }
  }
}

/** Низкочастотная копия ткани: 1 пиксель на `LOW` px поля, RGB. */
export interface LowCopy {
  lw: number;
  lh: number;
  rgb: Uint8ClampedArray;
  /** Средний тон дальней периферии: фон страницы там, куда растр ещё не дошёл. */
  far: Rgb;
}

/**
 * Низкочастотная копия успокоенного растра 1× — для пятен покоя под листками интерфейса — и средний
 * тон дальней периферии.
 *
 * @param px растр 1× RGBA, уже успокоенный
 * @param W ширина, px
 * @param H высота, px
 * @param G карта успокоения
 */
export function lowCopy(px: Uint8ClampedArray, W: number, H: number, G: CalmGrid): LowCopy {
  const lw = Math.ceil(W / LOW);
  const lh = Math.ceil(H / LOW);
  const acc = new Float32Array(lw * lh * 3);
  const cnt = new Float32Array(lw * lh);
  for (let y = 0; y < H; y++) {
    const ly = Math.floor(y / LOW);
    for (let x = 0; x < W; x++) {
      const i = ly * lw + Math.floor(x / LOW);
      const j = (y * W + x) * 4;
      acc[i * 3] += px[j];
      acc[i * 3 + 1] += px[j + 1];
      acc[i * 3 + 2] += px[j + 2];
      cnt[i]++;
    }
  }
  for (let i = 0; i < lw * lh; i++) {
    const n = Math.max(1, cnt[i]);
    acc[i * 3] /= n;
    acc[i * 3 + 1] /= n;
    acc[i * 3 + 2] /= n;
  }
  const blur = new Float32Array(acc.length);
  boxBlurRGB(acc, 3, blur, lw, lh, 2, true);
  const blur2 = new Float32Array(acc.length);
  boxBlurRGB(blur, 3, blur2, lw, lh, 2, false);
  const rgb = new Uint8ClampedArray(lw * lh * 3);
  const far: Rgb = [0, 0, 0];
  let fn = 0;
  for (let i = 0; i < lw * lh; i++) {
    for (let ch = 0; ch < 3; ch++) rgb[i * 3 + ch] = blur2[i * 3 + ch] * (1 - DENSER);
    if (calmAt(G, (i % lw) * LOW, Math.floor(i / lw) * LOW, 1) > 0.7) {
      for (let ch = 0; ch < 3; ch++) far[ch] += rgb[i * 3 + ch];
      fn++;
    }
  }
  if (fn > 0) for (let ch = 0; ch < 3; ch++) far[ch] = Math.round(far[ch] / fn);
  else for (let ch = 0; ch < 3; ch++) far[ch] = Math.round(blur2[ch] * (1 - DENSER));
  return { lw, lh, rgb, far };
}

/**
 * Доля плотной ткани в каждом квадрате `LOW` px — для вуали «здесь не строят» слоя «Где строить».
 *
 * @param region карта областей растра 1×
 * @param W ширина, px
 * @param H высота, px
 * @returns доля 0…255, `ceil(W / LOW) × ceil(H / LOW)`
 */
export function denseCover(region: Uint8Array, W: number, H: number): Uint8Array {
  const lw = Math.ceil(W / LOW);
  const lh = Math.ceil(H / LOW);
  const out = new Uint8Array(lw * lh);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      let dense = 0;
      let n = 0;
      for (let yy = y * LOW; yy < Math.min(H, (y + 1) * LOW); yy++) {
        for (let xx = x * LOW; xx < Math.min(W, (x + 1) * LOW); xx++) {
          if (region[yy * W + xx] === REGION.dense) dense++;
          n++;
        }
      }
      out[y * lw + x] = Math.round((255 * dense) / Math.max(1, n));
    }
  }
  return out;
}
