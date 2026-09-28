/**
 * Процедурная ткань поля «Препарат» (D281; ART, раздел 2.6), связанная с логической картой биома.
 *
 * Перенесено из исследования живого поля (`proto/tissue.js` и `proto/tissue2.js`, коммит `bd3ab90`)
 * с сохранением всех чисел. Одно отличие — источник карты: демо читало вшитую ASCII-карту
 * `bloodstream` и держало три её места литералами (ворота органа в столбце 21, вертикальный сосуд в
 * столбце 20, входы в рядах 2 и 13). Здесь всё это выводится из `BiomeData`: ворота — клетки просвета,
 * соседние с блоком ядра; вертикальный сосуд — клетки просвета с соседями сверху или снизу; входы —
 * `spawns`. На `bloodstream` это даёт те же маски, что в демо.
 *
 * Кромки строятся по ЛОГИЧЕСКОЙ карте (клетки не двигаются): точное поле расстояний от масок
 * «сосуд» и «плотная ткань» сглаживается гауссом — прямые участки остаются на месте, углы
 * скругляются, у развилок и изгибов сосуда радиус больше. Поверх — неровность до 1,5 px.
 *
 * Модуль без DOM в счётной части: `tissueFields`, `shadeTissue` и `paintTissueK` исполняются и в
 * главном потоке, и в фоновом Worker-е (растр K×). Волокна и края входов рисует Canvas2D
 * (`drawTissueOverlay`) — только в главном потоке.
 */
import type { Rgb } from './noise';
import { clamp, fbm, hashStr, mix, rgb, rgba, rngFor, smooth, valueNoise } from './noise';

/** Клетка поля в пикселях (§14.3): все расстояния ткани — в пикселях поля 1×. */
const CELL = 32;

/** Коды клеток C3 — те же числа, что `CellType` ядра; модуль Worker-а ядро не тянет. */
const WALL = 0;
const TISSUE = 1;
const BUILDABLE = 2;
const SPAWN = 3;
const CORE = 4;

/** Что ткань берёт у биома: размер, клетки, ядро и входы. */
export interface TissueInput {
  width: number;
  height: number;
  cells: Uint8Array;
  core: { x: number; y: number };
  spawns: readonly { x: number; y: number }[];
  /**
   * Где в сетке стоит угол карты биома, клетки (D322: сетка шире карты). Шум, мозаика клеток, ядра
   * эндотелия и волокна привязаны к нему, поэтому ткань под картой одна при любых полях вокруг неё.
   * Без поля — сетка и есть карта.
   */
  origin?: { x: number; y: number };
}

/** Тона ткани — группа `living.field` палитры, тремя каналами. */
export interface TissueColors {
  lumen: Rgb;
  plasma2: Rgb;
  stroma: Rgb;
  stroma2: Rgb;
  wall: Rgb;
  wall2: Rgb;
  membrane: Rgb;
  nucleus: Rgb;
  chromatin: Rgb;
  edge: Rgb;
  endoNucleus: Rgb;
}

/**
 * Тона ткани из группы `living.field` палитры.
 *
 * @param f тона группы числами `0xRRGGBB`
 */
export function tissueColors(f: Record<keyof TissueColors, number>): TissueColors {
  return {
    lumen: rgb(f.lumen),
    plasma2: rgb(f.plasma2),
    stroma: rgb(f.stroma),
    stroma2: rgb(f.stroma2),
    wall: rgb(f.wall),
    wall2: rgb(f.wall2),
    membrane: rgb(f.membrane),
    nucleus: rgb(f.nucleus),
    chromatin: rgb(f.chromatin),
    edge: rgb(f.edge),
    endoNucleus: rgb(f.endoNucleus),
  };
}

/** Поля расстояний, из которых рисуется ткань; 1 единица = 1 px поля. */
export interface TissueFields {
  W: number;
  H: number;
  /** Угол карты биома в сетке, px поля: от него считаются шум и мозаика (`TissueInput.origin`). */
  ox: number;
  oy: number;
  /** Сид шумов ткани. */
  rs: number;
  /** Логическая граница просвета: знаковое расстояние, внутри — отрицательно. */
  sdL0: Float32Array;
  /** Логическая граница плотной ткани. */
  sdD0: Float32Array;
  /** Расстояние до проходимых клеток — «спокойствие» фона вдали от путей. */
  sdWalk: Float32Array;
  /** Сглаженная граница просвета с неровностью. */
  sdL: Float32Array;
  /** Сглаженная граница плотной ткани с неровностью. */
  sdD: Float32Array;
  /** Доля вертикального течения в просвете — для разводов плазмы. */
  vertS: Float32Array;
}

const isLumen = (c: number): boolean => c === TISSUE || c === SPAWN;
const isDense = (c: number): boolean => c === WALL || c === CORE;
const isWalk = (c: number): boolean => c === TISSUE || c === SPAWN || c === BUILDABLE || c === CORE;

/** Клетка по координатам клетки; вне поля — стенка. */
function cellAt(inp: TissueInput, c: number, r: number): number {
  if (c < 0 || r < 0 || c >= inp.width || r >= inp.height) return WALL;
  return inp.cells[r * inp.width + c];
}

/** Точное квадратичное EDT (Felzenszwalb) по одной оси. */
function edt1d(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s: number;
    for (;;) {
      const r = v[k];
      s = (f[q] + q * q - (f[r] + r * r)) / (2 * q - 2 * r);
      if (s <= z[k]) {
        k--;
        if (k < 0) {
          k = 0;
          break;
        }
      } else break;
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    d[q] = (q - r) * (q - r) + f[r];
  }
}

/** Расстояние до ближайшей точки маски для точек вне её. */
function edt(mask: Uint8Array, W: number, H: number): Float32Array {
  const INF = 1e12;
  const out = new Float32Array(W * H);
  const n = Math.max(W, H);
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  const tmp = new Float64Array(W * H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = mask[y * W + x] ? 0 : INF;
    edt1d(f, H, d, v, z);
    for (let y = 0; y < H; y++) tmp[y * W + x] = d[y];
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) f[x] = tmp[y * W + x];
    edt1d(f, W, d, v, z);
    for (let x = 0; x < W; x++) out[y * W + x] = Math.sqrt(d[x]);
  }
  return out;
}

/** Знаковое поле расстояний по пиксельной маске: внутри — отрицательно. */
function signedPx(W: number, H: number, fn: (x: number, y: number) => boolean): Float32Array {
  const m = new Uint8Array(W * H);
  const inv = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = fn(x + 0.5, y + 0.5);
      m[y * W + x] = v ? 1 : 0;
      inv[y * W + x] = v ? 0 : 1;
    }
  }
  const dOut = edt(m, W, H);
  const dIn = edt(inv, W, H);
  const sd = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) sd[i] = m[i] ? -dIn[i] : dOut[i];
  return sd;
}

/** Знаковое поле по маске клеток. */
function signedCells(inp: TissueInput, W: number, H: number, test: (c: number) => boolean): Float32Array {
  return signedPx(W, H, (x, y) => test(cellAt(inp, Math.floor(x / CELL), Math.floor(y / CELL))));
}

/** Разделимый гаусс (края — повтор крайнего значения). */
function blur(src: Float32Array, W: number, H: number, sigma: number): Float32Array {
  const r = Math.ceil(sigma * 3);
  const k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) {
    k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
    s += k[i + r];
  }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += src[row + clamp(x + i, 0, W - 1)] * k[i + r];
      tmp[row + x] = a;
    }
  }
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += tmp[clamp(y + i, 0, H - 1) * W + x] * k[i + r];
      out[y * W + x] = a;
    }
  }
  return out;
}

/** Вес «развилка или изгиб» по клеткам сосуда, размытый до плавной карты. */
function junctionWeight(inp: TissueInput, W: number, H: number): Float32Array {
  const m = new Float32Array(W * H);
  for (let r = 0; r < inp.height; r++) {
    for (let c = 0; c < inp.width; c++) {
      if (!isLumen(cellAt(inp, c, r))) continue;
      const n = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].map(([dx, dy]) => isLumen(cellAt(inp, c + dx, r + dy)) || cellAt(inp, c + dx, r + dy) === CORE);
      const cnt = n.filter(Boolean).length;
      const bend = cnt === 2 && !((n[0] && n[1]) || (n[2] && n[3]));
      const end = cnt === 1 && c > 0; // тупик сосуда (не вход с края поля)
      const w = cnt >= 3 || bend ? 1 : end ? 0.8 : 0;
      if (!w) continue;
      for (let y = r * CELL; y < (r + 1) * CELL; y++) for (let x = c * CELL; x < (c + 1) * CELL; x++) m[y * W + x] = w;
    }
  }
  return blur(m, W, H, 14);
}

/** Центр органа-ядра 2×2 в пикселях поля. */
export function organCenter(inp: TissueInput): { x: number; y: number } {
  return { x: (inp.core.x + 1) * CELL, y: (inp.core.y + 1) * CELL };
}

/**
 * Ворота органа: полосы от центра органа к клеткам просвета, соседним с блоком ядра. Сосуд уходит
 * под орган, а не упирается в его стенку (решение исследования v2-3).
 */
function gateMask(inp: TissueInput): (x: number, y: number) => boolean {
  const o = organCenter(inp);
  const strips: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const { x: cx, y: cy } = inp.core;
  for (let dy = 0; dy < 2; dy++) {
    for (let dx = 0; dx < 2; dx++) {
      const c = cx + dx;
      const r = cy + dy;
      if (dx === 0 && isLumen(cellAt(inp, c - 1, r)))
        strips.push({ x0: c * CELL, x1: o.x, y0: o.y - 20, y1: o.y + 20 });
      if (dx === 1 && isLumen(cellAt(inp, c + 1, r)))
        strips.push({ x0: o.x, x1: (c + 1) * CELL, y0: o.y - 20, y1: o.y + 20 });
      if (dy === 0 && isLumen(cellAt(inp, c, r - 1)))
        strips.push({ x0: o.x - 20, x1: o.x + 20, y0: r * CELL, y1: o.y });
      if (dy === 1 && isLumen(cellAt(inp, c, r + 1)))
        strips.push({ x0: o.x - 20, x1: o.x + 20, y0: o.y, y1: (r + 1) * CELL });
    }
  }
  return (x, y) => {
    if (Math.hypot(x - o.x, y - o.y) < 19) return true;
    for (const s of strips) if (x >= s.x0 && x < s.x1 && y > s.y0 && y < s.y1) return true;
    return false;
  };
}

/**
 * Поля расстояний ткани по логической карте биома.
 *
 * @param inp биом
 * @param seed сид косметики
 */
export function tissueFields(inp: TissueInput, seed: number): TissueFields {
  const W = inp.width * CELL;
  const H = inp.height * CELL;
  const rs = seed * 7 + 3;
  const ox = (inp.origin?.x ?? 0) * CELL;
  const oy = (inp.origin?.y ?? 0) * CELL;
  const sdL0 = signedCells(inp, W, H, isLumen);
  const sdD0 = signedCells(inp, W, H, isDense);
  const sdWalk = signedCells(inp, W, H, isWalk);
  const gate = gateMask(inp);
  const hil = signedPx(W, H, (x, y) => isLumen(cellAt(inp, Math.floor(x / CELL), Math.floor(y / CELL))) || gate(x, y));
  const jw = junctionWeight(inp, W, H);
  const sdLs = blur(hil, W, H, 4.5);
  const sdLb = blur(hil, W, H, 9);
  // плотная ткань: радиус скругления меняется по полю, а не один на всех
  const sdDa = blur(sdD0, W, H, 3);
  const sdDb = blur(sdD0, W, H, 9);
  const sdL = new Float32Array(W * H);
  const sdD = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      // неровность: длина волны ~1–1,5 клетки, амплитуда ≤ 1,5 px — «живой» край, а не шум
      const ax = x - ox;
      const ay = y - oy;
      const nl = (fbm(ax / 34, ay / 34, rs + 61, 2) - 0.5) * 2.2;
      const nd = (fbm(ax / 26, ay / 26, rs + 67, 2) - 0.5) * 3.0;
      sdL[i] = mix(sdLs[i], sdLb[i], jw[i]) + nl;
      const wv = smooth(0.3, 0.7, fbm(ax / 90, ay / 90, rs + 71, 2));
      sdD[i] = mix(sdDa[i], sdDb[i], wv) + nd;
    }
  }
  // «вертикальность» течения: клетки просвета с просветом сверху или снизу и без просвета с обеих сторон
  const vert = new Float32Array(W * H);
  for (let r = 0; r < inp.height; r++) {
    for (let c = 0; c < inp.width; c++) {
      if (!isLumen(cellAt(inp, c, r))) continue;
      const up = isLumen(cellAt(inp, c, r - 1)) || cellAt(inp, c, r - 1) === CORE;
      const down = isLumen(cellAt(inp, c, r + 1)) || cellAt(inp, c, r + 1) === CORE;
      const side = isLumen(cellAt(inp, c - 1, r)) && isLumen(cellAt(inp, c + 1, r));
      if ((up || down) && !side) {
        for (let y = r * CELL; y < (r + 1) * CELL; y++)
          for (let x = (c - 1) * CELL; x < (c + 1) * CELL; x++) if (x >= 0) vert[y * W + x] = 1;
      }
    }
  }
  const vertS = blur(vert, W, H, 12);
  return { W, H, ox, oy, rs, sdL0, sdD0, sdWalk, sdL, sdD, vertS };
}

/** Центр клетки на дрожащей решётке. */
function hcell(X: number, Y: number, seed: number): [number, number, number] {
  let h = (Math.imul(X, 374761393) + Math.imul(Y, 668265263) + Math.imul(seed, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  const a = ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  h = Math.imul(h ^ 0x9e3779b9, 2246822519) >>> 0;
  const b = ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  h = Math.imul(h ^ 0x85ebca6b, 3266489917) >>> 0;
  const c = ((h ^ (h >>> 13)) >>> 0) / 4294967296;
  return [a, b, c];
}

/** Вороной на дрожащей решётке: F1, F2, id и центр ближайшей клетки. */
function voronoi(
  x: number,
  y: number,
  S: number,
  seed: number,
  jitter: number,
): [number, number, number, number, number] {
  const gx = Math.floor(x / S);
  const gy = Math.floor(y / S);
  let f1 = 1e9;
  let f2 = 1e9;
  let id = 0;
  let cx = 0;
  let cy = 0;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const X = gx + i;
      const Y = gy + j;
      const h = hcell(X, Y, seed);
      const px = (X + 0.5 + (h[0] - 0.5) * jitter) * S;
      const py = (Y + 0.5 + (h[1] - 0.5) * jitter) * S;
      const dd = Math.hypot(x - px, y - py);
      if (dd < f1) {
        f2 = f1;
        f1 = dd;
        id = Math.imul(X, 73856093) ^ Math.imul(Y, 19349663);
        cx = px;
        cy = py;
      } else if (dd < f2) f2 = dd;
    }
  }
  return [f1, f2, id >>> 0, cx, cy];
}

/** Вороной: центры двух ближайших клеток и разность расстояний до них. */
function voronoi2(
  x: number,
  y: number,
  S: number,
  seed: number,
  jitter: number,
): [[number, number], [number, number], number] {
  const gx = Math.floor(x / S);
  const gy = Math.floor(y / S);
  let f1 = 1e9;
  let f2 = 1e9;
  let c1: [number, number] = [0, 0];
  let c2: [number, number] = [0, 0];
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const X = gx + i;
      const Y = gy + j;
      const h = hcell(X, Y, seed);
      const px = (X + 0.5 + (h[0] - 0.5) * jitter) * S;
      const py = (Y + 0.5 + (h[1] - 0.5) * jitter) * S;
      const d = Math.hypot(x - px, y - py);
      if (d < f1) {
        f2 = f1;
        c2 = c1;
        f1 = d;
        c1 = [px, py];
      } else if (d < f2) {
        f2 = d;
        c2 = [px, py];
      }
    }
  }
  return [c1, c2, f2 - f1];
}

/** Направление вдоль поля расстояний (касательная), нормированное. */
function grad(sd: Float32Array, W: number, H: number, x: number, y: number): [number, number] {
  const gx = sd[y * W + Math.min(W - 1, x + 1)] - sd[y * W + Math.max(0, x - 1)];
  const gy = sd[Math.min(H - 1, y + 1) * W + x] - sd[Math.max(0, y - 1) * W + x];
  const l = Math.hypot(gx, gy) || 1;
  return [gx / l, gy / l];
}

/** Клетка мозаики внутри сглаженного контура плотной ткани. */
function cellIn(F: TissueFields, c: [number, number]): boolean {
  return F.sdD[clamp(Math.round(c[1] + F.oy), 0, F.H - 1) * F.W + clamp(Math.round(c[0] + F.ox), 0, F.W - 1)] < -1.2;
}

/** Доля плотной ткани в пикселе: у кромки решает клетка мозаики целиком. */
function denseCov(F: TissueFields, x: number, y: number, dd: number, d0: number): number {
  if (dd < -5) return 1;
  if (dd > 2.5 || d0 > 2.5) return 0;
  const [c1, c2, e] = voronoi2(x - F.ox, y - F.oy, 13, F.rs + 5, 0.85);
  const in1 = cellIn(F, c1);
  const in2 = cellIn(F, c2);
  let cov = in1 === in2 ? (in1 ? 1 : 0) : in1 ? 0.5 + 0.5 * smooth(0, 1.6, e) : 0.5 - 0.5 * smooth(0, 1.6, e);
  cov *= Math.min(smooth(2.5, 1.2, dd), smooth(2.5, 1.2, d0));
  return Math.max(cov, smooth(-3.8, -5, dd));
}

/** Угол волокна: касательная к сосуду, к краю плотной ткани, иначе поле шума. */
function fiberAngle(F: TissueFields, x: number, y: number): number {
  const { W, H, sdL, sdD } = F;
  const tang = (sd: Float32Array): number => {
    const gx = sd[y * W + Math.min(W - 1, x + 1)] - sd[y * W + Math.max(0, x - 1)];
    const gy = sd[Math.min(H - 1, y + 1) * W + x] - sd[Math.max(0, y - 1) * W + x];
    return Math.atan2(gx, -gy);
  };
  const i = y * W + x;
  const wl = Math.exp(-Math.max(0, sdL[i]) / 26);
  const wd = Math.exp(-Math.max(0, sdD[i]) / 16) * 0.8;
  const an = fbm((x - F.ox) / 70, (y - F.oy) / 70, F.rs + 51, 2) * Math.PI * 2;
  const wn = 0.35;
  const a1 = tang(sdL);
  const a2 = tang(sdD);
  const X = wl * Math.cos(2 * a1) + wd * Math.cos(2 * a2) + wn * Math.cos(2 * an);
  const Y = wl * Math.sin(2 * a1) + wd * Math.sin(2 * a2) + wn * Math.sin(2 * an);
  return Math.atan2(Y, X) / 2;
}

/** Строма: рыхлая соединительная ткань с редкими фибробластами вдоль волокон. */
function stromaColor(F: TissueFields, C: TissueColors, gx: number, gy: number, calm: number): Rgb {
  // шум и мозаика — от угла карты, поля — в координатах сетки
  const x = gx - F.ox;
  const y = gy - F.oy;
  const m = fbm(x / 34, y / 34, F.rs + 31, 3);
  let r = mix(C.stroma[0], C.stroma2[0], m * 0.7);
  let g = mix(C.stroma[1], C.stroma2[1], m * 0.7);
  let b = mix(C.stroma[2], C.stroma2[2], m * 0.7);
  const [, , id, cx, cy] = voronoi(x, y, 34, F.rs + 41, 0.9);
  const hc = hcell(id & 0xffff, id >>> 16, 13);
  if (hc[2] < 0.32) {
    const ang = fiberAngle(F, clamp(Math.round(cx + F.ox), 0, F.W - 1), clamp(Math.round(cy + F.oy), 0, F.H - 1));
    const dx = x - cx;
    const dy = y - cy;
    const u = dx * Math.cos(ang) + dy * Math.sin(ang);
    const w = -dx * Math.sin(ang) + dy * Math.cos(ang);
    const dn = Math.hypot(u / 4.6, w / 1.4);
    if (dn < 1) {
      const t = smooth(1, 0.7, dn) * mix(0.45, 0.7, calm);
      r = mix(r, C.nucleus[0], t);
      g = mix(g, C.nucleus[1], t);
      b = mix(b, C.nucleus[2], t);
    }
  }
  return [r, g, b];
}

/** Области ткани: 0 просвет, 1 стенка сосуда, 2 строма, 3 плотная ткань. */
export const REGION = { lumen: 0, wall: 1, stroma: 2, dense: 3 } as const;

/**
 * Цвет ткани в точке. dl, dd, sw, v, d0 — значения полей в этой точке (в растре 1× — сами значения,
 * в растре K× — билинейная выборка). Цвет — в `out`, возвращает область.
 */
function shade(
  F: TissueFields,
  C: TissueColors,
  gx: number,
  gy: number,
  dl: number,
  dd: number,
  sw: number,
  v: number,
  d0: number,
  out: number[],
): number {
  const calm = smooth(24, 96, sw);
  // шум и мозаика — от угла карты, поля — в координатах сетки
  const x = gx - F.ox;
  const y = gy - F.oy;
  let r: number;
  let g: number;
  let b: number;
  let cov = 0;
  let reg: number;
  if (dl < 0) {
    reg = REGION.lumen;
    // плазма: разводы вдоль течения
    const s = mix(fbm(x / 40, y / 5, F.rs + 11, 3), fbm(x / 5, y / 40, F.rs + 11, 3), v);
    const t = clamp(s * 1.2 - 0.25) * 0.8;
    r = mix(C.lumen[0], C.plasma2[0], t);
    g = mix(C.lumen[1], C.plasma2[1], t);
    b = mix(C.lumen[2], C.plasma2[2], t);
    // у самой стенки плазма чуть темнее — просвет читается объёмной трубкой
    const rim = smooth(-7, 0, dl) * 0.35;
    r = mix(r, C.membrane[0], rim * 0.25);
    g = mix(g, C.membrane[1], rim * 0.25);
    b = mix(b, C.membrane[2], rim * 0.25);
  } else if (dl < 5.5) {
    // стенка сосуда: тонкая тёмная интима и плотная медиа
    reg = REGION.wall;
    [r, g, b] = stromaColor(F, C, gx, gy, calm);
    const intima = 1 - smooth(0.2, 1.7, dl);
    const media = smooth(5.5, 2.4, dl) * 0.78;
    r = mix(r, C.wall[0], media);
    g = mix(g, C.wall[1], media);
    b = mix(b, C.wall[2], media);
    r = mix(r, C.membrane[0], intima * 0.8);
    g = mix(g, C.membrane[1], intima * 0.8);
    b = mix(b, C.membrane[2], intima * 0.8);
  } else if ((cov = Math.max(denseCov(F, gx, gy, dd, d0), smooth(-4.5, -6, d0))) > 0) {
    // плотная ткань: упакованные клетки; у края — уплощённые вдоль кромки
    const [f1, f2, id, cx, cy] = voronoi(x, y, 13, F.rs + 5, 0.85);
    const hc = hcell(id & 0xffff, id >>> 16, 7);
    const edge = f2 - f1;
    r = mix(C.wall[0], C.wall2[0], hc[0]);
    g = mix(C.wall[1], C.wall2[1], hc[0]);
    b = mix(C.wall[2], C.wall2[2], hc[0]);
    const nearEdge = 1 - smooth(-10, -3, dd);
    let ang = hc[1] * Math.PI;
    let asp = 1.2;
    if (nearEdge > 0.01) {
      const [tx, ty] = grad(
        F.sdD,
        F.W,
        F.H,
        clamp(Math.round(cx + F.ox), 0, F.W - 1),
        clamp(Math.round(cy + F.oy), 0, F.H - 1),
      );
      ang = mix(ang, Math.atan2(tx, -ty), nearEdge);
      asp = mix(1.2, 1.8, nearEdge);
    }
    const dx = x - (cx + (hc[2] - 0.5) * 2.5);
    const dy = y - (cy + (hc[1] - 0.5) * 2.5);
    const u = dx * Math.cos(ang) + dy * Math.sin(ang);
    const w = -dx * Math.sin(ang) + dy * Math.cos(ang);
    const rn = 2.7 + hc[2] * 0.9;
    const dn = Math.hypot(u / asp, w * (asp > 1.3 ? 1.2 : 1)) / rn;
    if (dn < 1) {
      const k = smooth(1, 0.75, dn) * mix(0.5, 0.78, calm);
      const nc = valueNoise(x / 1.5, y / 1.5, F.rs + 23) > 0.66 ? C.chromatin : C.nucleus;
      r = mix(r, nc[0], k);
      g = mix(g, nc[1], k);
      b = mix(b, nc[2], k);
    }
    const mem = (1 - smooth(0.4, 1.7, edge)) * mix(0.6, 0.8, calm);
    r = mix(r, C.membrane[0], mem);
    g = mix(g, C.membrane[1], mem);
    b = mix(b, C.membrane[2], mem);
    const rim = 1 - smooth(-9, -1, dd);
    r = mix(r, C.edge[0], rim * 0.12);
    g = mix(g, C.edge[1], rim * 0.12);
    b = mix(b, C.edge[2], rim * 0.12);
    if (cov < 1) {
      const [sr, sg, sb] = stromaColor(F, C, gx, gy, calm);
      r = mix(sr, r, cov);
      g = mix(sg, g, cov);
      b = mix(sb, b, cov);
    }
    reg = cov > 0.5 ? REGION.dense : REGION.stroma;
  } else {
    reg = REGION.stroma;
    [r, g, b] = stromaColor(F, C, gx, gy, calm);
  }
  // зерно препарата — мелкое и тихое
  const gr = (valueNoise(x / 2.2, y / 2.2, 91) - 0.5) * 6 + (fbm(x / 110, y / 110, 93, 2) - 0.5) * 10;
  out[0] = clamp(r + gr, 0, 255);
  out[1] = clamp(g + gr, 0, 255);
  out[2] = clamp(b + gr * 0.8, 0, 255);
  return reg;
}

/** Пятно ядра эндотелия в растре K× (центр и радиусы — в пикселях поля 1×). */
function stampK(
  P: Uint8ClampedArray,
  F: TissueFields,
  K: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  ang: number,
  c: Rgb,
  a: number,
): void {
  const WK = F.W * K;
  const HK = F.H * K;
  const R = Math.ceil(Math.max(rx, ry)) + 1;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  for (let Y = Math.max(0, Math.floor((cy - R) * K)); Y <= Math.min(HK - 1, Math.ceil((cy + R) * K)); Y++) {
    for (let X = Math.max(0, Math.floor((cx - R) * K)); X <= Math.min(WK - 1, Math.ceil((cx + R) * K)); X++) {
      const dx = (X + 0.5) / K - 0.5 - cx;
      const dy = (Y + 0.5) / K - 0.5 - cy;
      const u = dx * ca + dy * sa;
      const w = -dx * sa + dy * ca;
      const d = Math.hypot(u / rx, w / ry);
      if (d >= 1) continue;
      const t = smooth(1, 0.65, d) * a;
      const j = (Y * WK + X) * 4;
      P[j] = mix(P[j], c[0], t);
      P[j + 1] = mix(P[j + 1], c[1], t);
      P[j + 2] = mix(P[j + 2], c[2], t);
    }
  }
}

/**
 * Эндотелиальные ядра вдоль стенки сосуда, по касательной, шаг ~15 px; одни и те же в 1× и K×. Выбор
 * и размер ядра — хэшем точки от угла карты, а не очередью генератора по строкам сетки: иначе поля
 * вокруг карты (D322) сдвигали бы очередь, и ядра под картой зависели бы от размера окна.
 */
function stampEndothelium(P: Uint8ClampedArray, F: TissueFields, C: TissueColors, seed: number, K: number): void {
  const hs = hashStr(`endo2:${seed}`);
  const taken = new Set<number>();
  for (let y = 1; y < F.H - 1; y++) {
    for (let x = 1; x < F.W - 1; x++) {
      const d = F.sdL[y * F.W + x];
      if (d < 2.4 || d > 3.6) continue;
      const ax = x - F.ox;
      const ay = y - F.oy;
      const key = Math.floor(ax / 15) * 4096 + Math.floor(ay / 15);
      if (taken.has(key)) continue;
      const [pick, size] = hcell(ax, ay, hs);
      if (pick > 0.22) continue;
      taken.add(key);
      const [gx, gy] = grad(F.sdL, F.W, F.H, x, y);
      stampK(P, F, K, x, y, 3.6 + size * 1.6, 1.15, Math.atan2(gx, -gy), C.endoNucleus, 0.42);
    }
  }
}

/** Растр ткани 1×: пиксели RGBA и карта областей. */
export interface TissueRaster {
  pixels: Uint8ClampedArray;
  region: Uint8Array;
}

/**
 * Растр ткани 1× по полям — без DOM.
 *
 * @param F поля ткани
 * @param C тона ткани
 * @param seed сид косметики
 */
export function shadeTissue(F: TissueFields, C: TissueColors, seed: number): TissueRaster {
  const { W, H } = F;
  const pixels = new Uint8ClampedArray(W * H * 4);
  const region = new Uint8Array(W * H);
  const out = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      region[i] = shade(F, C, x, y, F.sdL[i], F.sdD[i], F.sdWalk[i], F.vertS[i], F.sdD0[i], out);
      const j = i * 4;
      pixels[j] = out[0];
      pixels[j + 1] = out[1];
      pixels[j + 2] = out[2];
      pixels[j + 3] = 255;
    }
  }
  stampEndothelium(pixels, F, C, seed, 1);
  return { pixels, region };
}

/**
 * Растр ткани K× — тот же рисунок, посчитанный в точках между пикселями поля, а не растянутый. Для
 * фонового Worker-а: без DOM.
 *
 * @param F поля ткани
 * @param C тона ткани
 * @param seed сид косметики
 * @param K во сколько раз растр плотнее поля (целое ≥ 2)
 */
export function paintTissueK(F: TissueFields, C: TissueColors, seed: number, K: number): Uint8ClampedArray {
  const { W, H } = F;
  const WK = W * K;
  const HK = H * K;
  const P = new Uint8ClampedArray(WK * HK * 4);
  const out = [0, 0, 0];
  const bil = (a: Float32Array, x: number, y: number): number => {
    x = clamp(x, 0, W - 1);
    y = clamp(y, 0, H - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(W - 1, x0 + 1);
    const y1 = Math.min(H - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    return (
      (a[y0 * W + x0] * (1 - fx) + a[y0 * W + x1] * fx) * (1 - fy) +
      (a[y1 * W + x0] * (1 - fx) + a[y1 * W + x1] * fx) * fy
    );
  };
  for (let Y = 0; Y < HK; Y++) {
    for (let X = 0; X < WK; X++) {
      const x = (X + 0.5) / K - 0.5;
      const y = (Y + 0.5) / K - 0.5;
      shade(
        F,
        C,
        x,
        y,
        bil(F.sdL, x, y),
        bil(F.sdD, x, y),
        bil(F.sdWalk, x, y),
        bil(F.vertS, x, y),
        bil(F.sdD0, x, y),
        out,
      );
      const j = (Y * WK + X) * 4;
      P[j] = out[0];
      P[j + 1] = out[1];
      P[j + 2] = out[2];
      P[j + 3] = 255;
    }
  }
  stampEndothelium(P, F, C, seed, K);
  return P;
}

/** Сколько точек пробуется под начало волокна на карте 768×512 (24×16 клеток). */
const FIBER_TRIES = 1300;

/**
 * Волокна коллагена и края входов — Canvas2D поверх растра, в единицах поля (контекст уже
 * масштабирован под плотность растра).
 *
 * @param ctx контекст холста ткани
 * @param F поля ткани
 * @param region карта областей 1×
 * @param inp биом (входы)
 * @param fiber тон волокон
 * @param plasma2 тон плазмы у входа
 * @param seed сид косметики
 * @param map где в сетке карта биома, px поля: начала волокон пробуются в её прямоугольнике —
 *   строма есть только на карте, и волокна под картой не зависят от полей вокруг неё (D322)
 */
export function drawTissueOverlay(
  ctx: CanvasRenderingContext2D,
  F: TissueFields,
  region: Uint8Array,
  inp: TissueInput,
  fiber: number,
  plasma2: number,
  seed: number,
  map: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: F.W, h: F.H },
): void {
  const { W, H } = F;
  const fr = rngFor('fibers2', seed);
  ctx.lineCap = 'round';
  for (let k = 0; k < FIBER_TRIES; k++) {
    let x = map.x + fr() * map.w;
    let y = map.y + fr() * map.h;
    if (region[(y | 0) * W + (x | 0)] !== REGION.stroma) continue;
    const len = 18 + fr() * 46;
    ctx.beginPath();
    ctx.moveTo(x, y);
    let ok = 0;
    let prev: number | null = null;
    for (let s = 0; s < len; s += 3) {
      let a = fiberAngle(F, x | 0, y | 0) + Math.sin(s / 8 + k) * 0.22;
      // держим направление движения (угол волокна задан с точностью до π)
      if (prev !== null && Math.cos(a - prev) < 0) a += Math.PI;
      prev = a;
      x += Math.cos(a) * 3;
      y += Math.sin(a) * 3;
      if (x < 0 || y < 0 || x >= W || y >= H || region[(y | 0) * W + (x | 0)] !== REGION.stroma) break;
      ctx.lineTo(x, y);
      ok++;
    }
    if (ok < 3) continue;
    const calm = smooth(24, 96, F.sdWalk[(y | 0) * W + (x | 0)] || 0);
    ctx.strokeStyle = rgba(fiber, mix(0.26, 0.4, calm));
    ctx.lineWidth = 0.7 + fr() * 1.0;
    ctx.stroke();
  }
  // входы сосудов уходят за край поля
  for (const s of inp.spawns) {
    const edge = spawnEdge(inp, s);
    let g: CanvasGradient;
    if (edge === 'left') {
      g = ctx.createLinearGradient(0, 0, 36, 0);
    } else if (edge === 'right') {
      g = ctx.createLinearGradient(W, 0, W - 36, 0);
    } else if (edge === 'top') {
      g = ctx.createLinearGradient(0, 0, 0, 36);
    } else {
      g = ctx.createLinearGradient(0, H, 0, H - 36);
    }
    g.addColorStop(0, rgba(plasma2, 0.9));
    g.addColorStop(1, rgba(plasma2, 0));
    ctx.fillStyle = g;
    if (edge === 'left') ctx.fillRect(0, s.y * CELL + 5, 36, CELL - 10);
    else if (edge === 'right') ctx.fillRect(W - 36, s.y * CELL + 5, 36, CELL - 10);
    else if (edge === 'top') ctx.fillRect(s.x * CELL + 5, 0, CELL - 10, 36);
    else ctx.fillRect(s.x * CELL + 5, H - 36, CELL - 10, 36);
  }
}

/**
 * Край поля, у которого стоит вход.
 *
 * @param inp биом
 * @param s клетка входа
 */
export function spawnEdge(inp: TissueInput, s: { x: number; y: number }): 'left' | 'right' | 'top' | 'bottom' {
  if (s.x === 0) return 'left';
  if (s.x === inp.width - 1) return 'right';
  if (s.y === 0) return 'top';
  return 'bottom';
}

/** Сверка ткани с логической картой: насколько визуальные области держат клетки. */
export interface TissueStats {
  /** Наименьшая доля просвета в центральной части клеток сосуда (без 4 px у краёв). */
  lumenMin: number;
  /** Наибольшая доля плотной ткани в центральной части клеток стромы. */
  stromaMaxDense: number;
  /** Наибольшая доля просвета в центральной части клеток стромы. */
  stromaMaxLumen: number;
  /** Наименьшая доля плотной ткани в центральной части клеток стенки. */
  denseMin: number;
  /** Наибольший выход плотной ткани за логическую границу наружу, px. */
  denseOutMaxPx: number;
}

/**
 * Посчитать сверку ткани с картой — как `fieldStats` исследования (проверки v2-2 и v2-18).
 *
 * @param inp биом
 * @param F поля ткани
 * @param region карта областей 1×
 */
export function tissueStats(inp: TissueInput, F: TissueFields, region: Uint8Array): TissueStats {
  const { W } = F;
  const st: TissueStats = { lumenMin: 1, stromaMaxDense: 0, stromaMaxLumen: 0, denseMin: 1, denseOutMaxPx: 0 };
  for (let r = 0; r < inp.height; r++) {
    for (let c = 0; c < inp.width; c++) {
      const ch = cellAt(inp, c, r);
      let n = 0;
      let lum = 0;
      let den = 0;
      for (let y = r * CELL + 4; y < (r + 1) * CELL - 4; y++) {
        for (let x = c * CELL + 4; x < (c + 1) * CELL - 4; x++) {
          n++;
          const v = region[y * W + x];
          if (v === REGION.lumen) lum++;
          if (v === REGION.dense) den++;
        }
      }
      const fl = lum / n;
      const fd = den / n;
      if (isLumen(ch)) st.lumenMin = Math.min(st.lumenMin, fl);
      else if (ch === BUILDABLE) {
        st.stromaMaxDense = Math.max(st.stromaMaxDense, fd);
        st.stromaMaxLumen = Math.max(st.stromaMaxLumen, fl);
      } else if (ch === WALL) st.denseMin = Math.min(st.denseMin, fd);
    }
  }
  for (let i = 0; i < region.length; i++)
    if (region[i] === REGION.dense && F.sdD0[i] > 0) st.denseOutMaxPx = Math.max(st.denseOutMaxPx, F.sdD0[i]);
  return st;
}
