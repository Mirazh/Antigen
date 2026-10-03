/**
 * Кровоток «Препарата» — вариант Б исследования «Кровоток» (`docs/research/blood-flow`, стенд
 * вариантов, `?v=B`): исправления варианта А и согласованный набор движений потока.
 *
 * Всё здесь — чистые функции часов, сида и геометрии: положение, поворот, масштаб и прозрачность
 * частицы считаются заново на каждый кадр по времени, ничего не копится от кадра к кадру. Кадр —
 * функция часов (`Clocks`), неровный кадр не копит ошибку, переход к мигу равен проигрыванию.
 *
 * Что перенесено (П — предложения ревью, раздел 6 README исследования):
 * - П1 — непрерывные повороты: дуга радиуса ½ клетки на каждом изгибе оси; частица идёт по своей
 *   концентрической дуге с той же скоростью, что на прямой, повёрнута по касательной;
 * - П2 — путь через ворота под орган: полосы за 1,5 клетки до ворот сводятся к их оси (доля 0,45),
 *   частица гаснет за 0,3 с там, где её целиком закрывает диск органа;
 * - П3 — начало пути за краем видимого: переноса конца в начало на виду нет;
 * - П4 + П8 — профиль скорости поперёк просвета (ось/край 1,45, средняя 0,85 клетки/с) только вместе
 *   с разнесением при раздаче (1,2 диаметра, пар 3 %) и мягким расталкиванием при обгоне: один
 *   профиль поднимает долю перекрытий (README исследования, П4);
 * - П5 — эритроциты на ±0,22 клетки от оси, тромбоциты у стенки (0,2–0,3) и медленнее; дрейф полосы
 *   ±0,04 клетки, 4,5 с, у дуг и сведения затухает;
 * - П6 — треть эритроцитов медленно вращается (0,2–0,5 рад/с), знак — по стороне от оси;
 * - П7 — тромбоциты мельче (×0,75) и тише (контур на треть к контуру игры), 12 на длину путей карты;
 * - П10 — «меньше движения»: ход ×0,5, вращение замирает там, где было (его ведут часы).
 * Ракурс варианта В и «декор не быстрее ×2» (П11) не перенесены: выбран Б.
 *
 * Отличие от стенда — в привязке к игре, а не в движении. Путь начинается не у края окна стенда, а на
 * фиксированном удалении за краем карты (`far`, не меньше видимого продолжения сосуда): тогда смена
 * размера окна не перестраивает поток и частицы не прыгают. Число частиц — по плотности игры на длину
 * пути (54 эритроцита и 12 тромбоцитов на длину путей по карте), а не числа окна стенда. Орган, ворота
 * и сосуды — из биома и рисунка органа игры.
 */

import type { BiomeData } from '@antigen/core';
import { CellType } from '@antigen/core';

/** Пикселей поля на клетку. */
const CELL = 32;

/** Скорость крови игры, px поля в секунду игрового времени (0,85 клетки/с) — средняя по частицам. */
export const V0 = 0.85 * CELL;
/** Прозрачность частиц игры. */
export const ALPHA = 0.9;

/** Параметры варианта Б — значения стенда. */
export interface FlowParams {
  /** Радиус дуги на изгибе оси, клетки. */
  R: number;
  /** Доля смещения полосы в воротах: полосы сводятся к оси ворот. */
  gateK: number;
  /** Угасание под органом, с. */
  fade: number;
  /** Отношение скорости у оси к скорости у края. */
  ratio: number;
  /** Полосы эритроцитов — до ±этой доли клетки от оси. */
  rbcLat: number;
  /** Амплитуда дрейфа полосы, клетки, и его период, с. */
  drift: number;
  driftT: number;
  /** Доля вращающихся эритроцитов и скорость вращения, рад/с. */
  spin: number;
  spinMin: number;
  spinMax: number;
  /** Эритроцитов и тромбоцитов на длину путей крови по карте (плотность игры). */
  rbcN: number;
  plN: number;
  /** Размер тромбоцита. */
  plScale: number;
  /** Зазор при раздаче, доля суммы радиусов, и доля намеренных пар среди эритроцитов. */
  gap: number;
  pairs: number;
  /** Ход в «меньше движения». */
  redK: number;
  /** Мягкое расталкивание при обгоне, доля суммы радиусов. */
  push: number;
  /** Сид раздачи частиц. */
  seed: number;
}

/** Вариант Б стенда «Кровоток». */
export const FLOW_B: FlowParams = {
  R: 0.5,
  gateK: 0.45,
  fade: 0.3,
  ratio: 1.45,
  rbcLat: 0.22,
  drift: 0.04,
  driftT: 4.5,
  spin: 1 / 3,
  spinMin: 0.2,
  spinMax: 0.5,
  rbcN: 54,
  plN: 12,
  plScale: 0.75,
  gap: 1.2,
  pairs: 0.03,
  redK: 0.5,
  push: 0.5,
  seed: 1,
};

/** Путь крови по карте: центры клеток просвета от входа до клетки ядра (только изгибы) и вход. */
export interface BloodPath {
  pts: [number, number][];
  spawn: { x: number; y: number };
}

/**
 * Пути крови: от каждого входа до ядра по клеткам просвета (сосуд и вход), кратчайшим ходом по
 * четырём соседям. Кровь течёт только в сосуде: строма проходима для врага с генами маршрута (D309),
 * но это не просвет. Промежуточные точки прямых отрезков сняты — остаются изгибы.
 *
 * @param biome биом
 */
export function bloodPaths(biome: Pick<BiomeData, 'width' | 'height' | 'cells' | 'spawns'>): BloodPath[] {
  const W = biome.width;
  const n = W * biome.height;
  const lumen = (i: number): boolean => {
    const c = biome.cells[i];
    return c === CellType.tissue || c === CellType.spawn_vessel || c === CellType.core_organ;
  };
  // расстояние до ядра по просвету — поиск в ширину от клеток ядра
  const dist = new Int32Array(n).fill(-1);
  const queue: number[] = [];
  for (let i = 0; i < n; i++) {
    if (biome.cells[i] === CellType.core_organ) {
      dist[i] = 0;
      queue.push(i);
    }
  }
  const steps: [number, number][] = [
    [1, 0],
    [0, 1],
    [0, -1],
    [-1, 0],
  ];
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const x = i % W;
    const y = Math.floor(i / W);
    for (const [dx, dy] of steps) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= biome.height) continue;
      const j = ny * W + nx;
      if (dist[j] >= 0 || !lumen(j)) continue;
      dist[j] = dist[i] + 1;
      queue.push(j);
    }
  }
  const out: BloodPath[] = [];
  for (const s of biome.spawns) {
    let i = s.y * W + s.x;
    if (dist[i] < 0) continue;
    const pts: [number, number][] = [[(s.x + 0.5) * CELL, (s.y + 0.5) * CELL]];
    while (dist[i] > 0) {
      const x = i % W;
      const y = Math.floor(i / W);
      let next = -1;
      for (const [dx, dy] of steps) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= biome.height) continue;
        const j = ny * W + nx;
        if (dist[j] >= 0 && dist[j] < dist[i]) {
          next = j;
          break;
        }
      }
      if (next < 0) break;
      i = next;
      pts.push([((i % W) + 0.5) * CELL, (Math.floor(i / W) + 0.5) * CELL]);
    }
    out.push({ pts: simplify(pts), spawn: { x: s.x, y: s.y } });
  }
  return out;
}

/** Ломаная без промежуточных точек на прямых участках: курс меняется только на изгибах. */
function simplify(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const out: [number, number][] = [pts[0]];
  for (let k = 1; k < pts.length - 1; k++) {
    const [ax, ay] = out[out.length - 1];
    const [bx, by] = pts[k];
    const [cx, cy] = pts[k + 1];
    if (Math.abs((bx - ax) * (cy - by) - (by - ay) * (cx - bx)) > 1e-6) out.push(pts[k]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Кусок оси: прямая или дуга. Параметр `s` — длина по оси от начала пути. */
interface Line {
  kind: 'line';
  s0: number;
  len: number;
  x0: number;
  y0: number;
  ux: number;
  uy: number;
  h: number;
}
interface Arc {
  kind: 'arc';
  s0: number;
  len: number;
  cx: number;
  cy: number;
  R: number;
  /** Знак поворота: +1 — к нормали (−sin h, cos h) курса. */
  sg: number;
  h0: number;
  dth: number;
}
type Piece = Line | Arc;

/** Поток — путь одного входа: куски оси, сведение полос перед воротами, конец под органом. */
export interface Stream {
  pieces: Piece[];
  /** Длина оси, px. */
  len: number;
  /** Где по оси сведение полос начинается и где закончено (начало дуги перед воротами). */
  convFrom: number;
  convTo: number;
  /** Где по оси поток входит на карту, px (до этого места частицы за краем карты). */
  mapAt: number;
  /** Последняя прямая — ворота и путь под органом. */
  gate: Line;
}

/** Орган для потока: центр, места контакта и непрозрачное тело рисунка. */
export interface OrganSpec {
  x: number;
  y: number;
  /** Смещение оси ворот потока от оси органа, px: поток входит в свой ряд ядра (орган F: ±16). */
  gateOff: number;
  /** Непрозрачное тело органа в угле `th` от центра, px (орган F — капсула в покое, `organOpaqueR`). */
  radius: (th: number) => number;
}

const dirOf = (ax: number, ay: number, bx: number, by: number): { ux: number; uy: number; len: number } => {
  const len = Math.hypot(bx - ax, by - ay) || 1e-9;
  return { ux: (bx - ax) / len, uy: (by - ay) / len, len };
};

/**
 * Ось потока по пути крови мира: начало вынесено на `far` за край карты по направлению входа, изгибы —
 * дугами, последний отрезок — по оси ворот своей стороны (свой ряд ядра, `gateOff` от оси органа: два
 * потока входят своими участками контакта и не пересекаются) и дальше под орган на полклетки за его
 * центр.
 *
 * @param pts путь мира: ломаная по центрам клеток просвета от входа до клетки ядра
 * @param edge точка входа на краю карты, px (центр клетки входа на её внешнем ребре)
 * @param far насколько начать за краем карты, px
 * @param organ орган
 * @param p параметры
 */
export function buildStream(
  pts: readonly (readonly [number, number])[],
  edge: readonly [number, number],
  far: number,
  organ: OrganSpec,
  p: FlowParams,
): Stream {
  if (pts.length < 2) throw new Error('кровоток: путь крови короче двух точек');
  // направление входа — по первому отрезку пути
  const d0 = dirOf(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
  const P0: [number, number] = [edge[0] - d0.ux * far, edge[1] - d0.uy * far];
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  // последний отрезок — к ядру; ось ворот — по свою сторону от оси органа
  const u = dirOf(prev[0], prev[1], last[0], last[1]);
  const nx = -u.uy;
  const ny = u.ux;
  const side = Math.sign((prev[0] - organ.x) * nx + (prev[1] - organ.y) * ny) || -1;
  const g = side * organ.gateOff;
  // точка начала ворот: проекция предпоследнего узла на ось ворот
  const along = (prev[0] - organ.x) * u.ux + (prev[1] - organ.y) * u.uy;
  const Vg: [number, number] = [organ.x + u.ux * along + nx * g, organ.y + u.uy * along + ny * g];
  const E: [number, number] = [organ.x + u.ux * 0.5 * CELL + nx * g, organ.y + u.uy * 0.5 * CELL + ny * g];
  const axis: [number, number][] = [P0];
  for (let i = 1; i < pts.length - 2; i++) axis.push([pts[i][0], pts[i][1]]);
  axis.push(Vg, E);
  const pieces: Piece[] = [];
  let s = 0;
  let from: [number, number] = P0;
  let convTo = 0;
  for (let i = 1; i < axis.length - 1; i++) {
    const A = axis[i - 1];
    const B = axis[i];
    const C = axis[i + 1];
    const a = dirOf(A[0], A[1], B[0], B[1]);
    const b = dirOf(B[0], B[1], C[0], C[1]);
    const z = a.ux * b.uy - a.uy * b.ux;
    const dot = Math.max(-1, Math.min(1, a.ux * b.ux + a.uy * b.uy));
    const dth = Math.acos(dot);
    if (dth < 1e-6) continue;
    const sg = Math.sign(z);
    // радиус дуги — не больше, чем позволяют соседние отрезки
    const lenA = Math.hypot(B[0] - from[0], B[1] - from[1]);
    const R = Math.min(p.R * CELL, (0.9 * Math.min(lenA, b.len)) / Math.max(1e-6, Math.tan(dth / 2)));
    const t = R * Math.tan(dth / 2);
    const T1: [number, number] = [B[0] - a.ux * t, B[1] - a.uy * t];
    const T2: [number, number] = [B[0] + b.ux * t, B[1] + b.uy * t];
    const l = dirOf(from[0], from[1], T1[0], T1[1]);
    pieces.push({
      kind: 'line',
      s0: s,
      len: l.len,
      x0: from[0],
      y0: from[1],
      ux: l.ux,
      uy: l.uy,
      h: Math.atan2(l.uy, l.ux),
    });
    s += l.len;
    const cx = T1[0] + -a.uy * R * sg;
    const cy = T1[1] + a.ux * R * sg;
    if (i === axis.length - 2) convTo = s;
    pieces.push({ kind: 'arc', s0: s, len: R * dth, cx, cy, R, sg, h0: Math.atan2(a.uy, a.ux), dth });
    s += R * dth;
    from = T2;
  }
  const l = dirOf(from[0], from[1], E[0], E[1]);
  const gate: Line = {
    kind: 'line',
    s0: s,
    len: l.len,
    x0: from[0],
    y0: from[1],
    ux: l.ux,
    uy: l.uy,
    h: Math.atan2(l.uy, l.ux),
  };
  pieces.push(gate);
  s += l.len;
  if (convTo === 0) convTo = gate.s0;
  return { pieces, len: s, convFrom: Math.max(0, convTo - 1.5 * CELL), convTo, mapAt: far, gate };
}

/** Набор частиц: всё — типизированные массивы, без объектов в кадре. */
export interface FlowSet {
  n: number;
  stream: Uint8Array;
  /** 1 — тромбоцит. */
  pl: Uint8Array;
  /** Базовая полоса, px (смещение по нормали курса). */
  lat: Float64Array;
  /** Фаза: доля длины полосы в миг 0. */
  ph: Float64Array;
  /** Скорость по своей полосе, px/с часов хода. */
  v: Float64Array;
  sc: Float64Array;
  rot: Float64Array;
  /** Радиус частицы, px. */
  r: Float64Array;
  /** Вращение, рад/с часов вращения (0 — не вращается). */
  w: Float64Array;
  /** Намеренная пара: 1 у обоих. */
  pair: Uint8Array;
  dph1: Float64Array;
  dph2: Float64Array;
  /** Полоса: границы кусков по своей длине — n × (кусков + 1). */
  bounds: Float64Array;
  /** Где по полосе начинается угасание и где полоса кончается, px. */
  fadeAt: Float64Array;
  L: Float64Array;
  /** Кусков у потока (одинаково у всех потоков биома не обязано быть — берётся наибольшее). */
  np: number;
}

/** Детерминированный ГСЧ (mulberry32) — свой у набора; ГСЧ ядра не трогается. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Сведение полос к оси ворот по оси пути `s`: 1 до начала сведения, `gateK` с начала дуги к воротам. */
function convAt(S: Stream, s: number, gateK: number): number {
  if (s <= S.convFrom) return 1;
  if (s >= S.convTo) return gateK;
  const u = (s - S.convFrom) / (S.convTo - S.convFrom);
  return 1 + (gateK - 1) * u * u * (3 - 2 * u);
}

/** Плавная ступень 0…1. */
function sm(u: number): number {
  return u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u);
}

/** Где дрейф полосы в силе (1) и где снят (0): у дуг, в сведении и у начала пути полоса держится. */
function driftW(S: Stream, s: number): number {
  const pad = 0.7 * CELL;
  let w = 1;
  for (const pc of S.pieces) {
    if (pc.kind !== 'arc') continue;
    const d = s < pc.s0 ? pc.s0 - s : s > pc.s0 + pc.len ? s - (pc.s0 + pc.len) : 0;
    w = Math.min(w, sm(d / pad));
  }
  w = Math.min(w, sm(s / (1.5 * CELL)));
  const dc = S.convFrom - s;
  if (dc <= 0) return 0;
  return Math.min(w, sm(dc / pad));
}

/** Длина полосы и её кусков: дуга — по своей концентрической дуге `(R − знак·смещение)·угол`. */
function laneBounds(S: Stream, lat: number, gateK: number, out: Float64Array, o: number, np: number): number {
  let d = 0;
  out[o] = 0;
  for (let i = 0; i < np; i++) {
    const pc = S.pieces[i];
    if (pc === undefined) {
      out[o + i + 1] = d;
      continue;
    }
    if (pc.kind === 'line') d += pc.len;
    else d += Math.max(1e-6, pc.R - pc.sg * convAt(S, pc.s0, gateK) * lat) * pc.dth;
    out[o + i + 1] = d;
  }
  return d;
}

/** Где под органом начинается угасание (px по полосе): частица целиком под телом органа с запасом 2 px. */
function fadeStart(
  S: Stream,
  b: Float64Array,
  o: number,
  lat: number,
  r: number,
  organ: OrganSpec,
  gateK: number,
): number {
  const g = S.gate;
  const off = gateK * lat;
  // точка полосы на последней прямой: начало + u·t + n·off; первое t, где частица целиком под телом
  // органа: расстояние до центра + радиус + 2 px не больше непрозрачного радиуса в этом угле
  const px = g.x0 - Math.sin(g.h) * off - organ.x;
  const py = g.y0 + Math.cos(g.h) * off - organ.y;
  let t = g.len;
  for (let q = 0; q <= g.len; q += 0.25) {
    const x = px + g.ux * q;
    const y = py + g.uy * q;
    if (Math.hypot(x, y) + r + 2 <= organ.radius(Math.atan2(y, x))) {
      t = q;
      break;
    }
  }
  return b[o + S.pieces.indexOf(g)] + t;
}

/**
 * Набор частиц варианта Б: эритроциты ближе к оси, тромбоциты у стенки, скорость по профилю
 * просвета, разнесение и редкие пары, вращение трети эритроцитов.
 *
 * @param streams потоки
 * @param nRbc эритроцитов
 * @param nPl тромбоцитов
 * @param organ орган
 * @param p параметры
 */
export function buildSet(streams: Stream[], nRbc: number, nPl: number, organ: OrganSpec, p: FlowParams): FlowSet {
  const n = nRbc + nPl;
  const np = Math.max(...streams.map((S) => S.pieces.length));
  const set: FlowSet = {
    n,
    stream: new Uint8Array(n),
    pl: new Uint8Array(n),
    lat: new Float64Array(n),
    ph: new Float64Array(n),
    v: new Float64Array(n),
    sc: new Float64Array(n),
    rot: new Float64Array(n),
    r: new Float64Array(n),
    w: new Float64Array(n),
    pair: new Uint8Array(n),
    dph1: new Float64Array(n),
    dph2: new Float64Array(n),
    bounds: new Float64Array(n * (np + 1)),
    fadeAt: new Float64Array(n),
    L: new Float64Array(n),
    np,
  };
  const rr = rng(0x5eed ^ p.seed);
  const maxLat = 0.3 * CELL;
  for (let k = 0; k < n; k++) {
    const pl = k >= nRbc;
    set.stream[k] = k % streams.length;
    set.pl[k] = pl ? 1 : 0;
    if (pl) {
      const side = rr() < 0.5 ? -1 : 1;
      set.lat[k] = side * (0.2 + rr() * 0.1) * CELL;
      set.sc[k] = (0.8 + rr() * 0.4) * p.plScale;
      set.r[k] = 3.2 * set.sc[k];
    } else {
      set.lat[k] = (rr() * 2 - 1) * p.rbcLat * CELL;
      rr();
      set.sc[k] = 0.8 + rr() * 0.45;
      set.r[k] = 4.8 * set.sc[k];
    }
    set.rot[k] = rr() * Math.PI * 2;
    set.dph1[k] = rr() * Math.PI * 2;
    set.dph2[k] = rr() * Math.PI * 2;
  }
  // профиль скорости: v(lat) = vc·(1 − β·(lat/maxLat)²), край/ось = 1/ratio; средняя по частицам — V0
  const beta = 1 - 1 / Math.max(1, p.ratio);
  let mean = 0;
  for (let k = 0; k < n; k++) mean += 1 - beta * (set.lat[k] / maxLat) ** 2;
  mean /= Math.max(1, n);
  const vc = V0 / mean;
  for (let k = 0; k < n; k++) set.v[k] = vc * (1 - beta * (set.lat[k] / maxLat) ** 2);
  // вращение трети эритроцитов: знак — по стороне от оси (сдвиг потока крутит выше и ниже оси в разные стороны)
  for (let k = 0; k < nRbc; k++) {
    if (rr() >= p.spin) continue;
    const s = Math.sign(set.lat[k]) || 1;
    set.w[k] = s * (p.spinMin + rr() * (p.spinMax - p.spinMin));
    // два числа ракурса варианта В тянутся и здесь: раздача та же, что у стенда Б
    rr();
    rr();
  }
  finish(set, streams, organ, p);
  // фазы с зазором: по потоку, у соседей по полосе — не ближе `gap` суммы радиусов; редкие пары
  const placed: number[][] = streams.map(() => []);
  for (let k = 0; k < n; k++) {
    const st = set.stream[k];
    const L = set.L[k];
    const pair = !set.pl[k] && placed[st].length > 0 && rr() < p.pairs;
    if (pair) {
      const cand = placed[st].filter((j) => !set.pl[j]);
      if (cand.length > 0) {
        const j = cand[Math.floor(rr() * cand.length)];
        set.lat[k] = set.lat[j] + (rr() - 0.5) * 1.2;
        set.v[k] = set.v[j];
        set.w[k] = set.w[j];
        set.dph1[k] = set.dph1[j];
        set.dph2[k] = set.dph2[j];
        const back = 1.1 * Math.max(set.r[k], set.r[j]);
        set.ph[k] = ((((set.ph[j] * set.L[j] - back) % L) + L) % L) / L;
        set.pair[k] = 1;
        set.pair[j] = 1;
        placed[st].push(k);
        continue;
      }
    }
    let best = rr();
    let bestGap = -1;
    for (let tries = 0; tries < 40; tries++) {
      const ph = tries === 0 ? best : rr();
      let worst = Infinity;
      for (const j of placed[st]) {
        if (Math.abs(set.lat[j] - set.lat[k]) >= set.r[j] + set.r[k]) continue;
        const dd = Math.abs(ph * L - set.ph[j] * set.L[j]);
        worst = Math.min(worst, Math.min(dd, L - dd) / ((set.r[j] + set.r[k]) * p.gap));
      }
      if (worst > bestGap) {
        bestGap = worst;
        best = ph;
      }
      if (worst >= 1) break;
    }
    set.ph[k] = best;
    placed[st].push(k);
  }
  // пары сменили полосу — длины полос и угасание заново
  finish(set, streams, organ, p);
  return set;
}

/** Длины полос, начало угасания и конец полосы. */
function finish(set: FlowSet, streams: Stream[], organ: OrganSpec, p: FlowParams): void {
  const np = set.np + 1;
  for (let k = 0; k < set.n; k++) {
    const S = streams[set.stream[k]];
    const o = k * np;
    laneBounds(S, set.lat[k], p.gateK, set.bounds, o, set.np);
    const f = fadeStart(S, set.bounds, o, set.lat[k], set.r[k], organ, p.gateK);
    set.fadeAt[k] = f;
    // полоса кончается, когда частица уже погасла: угасание — `fade` секунд её собственной скорости
    set.L[k] = f + set.v[k] * p.fade + 2;
  }
}

/** Часы потока: ход частиц и вращение (вращение стоит в «меньше движения»). */
export interface Clocks {
  D: number;
  Dspin: number;
}

/** Что кадр пишет на частицу: x, y, поворот, масштаб по x и y, прозрачность, место на оси пути. */
export const OUT = 7;

let scratch = {
  s: new Float64Array(0),
  w: new Float64Array(0),
  off: new Float64Array(0),
  h: new Float64Array(0),
  d: new Float64Array(0),
};
function scratchOf(n: number): typeof scratch {
  if (scratch.s.length < n)
    scratch = {
      s: new Float64Array(n),
      w: new Float64Array(n),
      off: new Float64Array(n),
      h: new Float64Array(n),
      d: new Float64Array(n),
    };
  return scratch;
}

/**
 * Положение частиц в миг часов — в `out` (n × `OUT`), без новых объектов.
 *
 * @param set набор
 * @param streams потоки
 * @param p параметры
 * @param c часы
 * @param out куда писать
 */
export function place(set: FlowSet, streams: Stream[], p: FlowParams, c: Clocks, out: Float64Array): void {
  const np = set.np + 1;
  const sc = scratchOf(set.n);
  const dAmp = p.drift * CELL;
  const w1 = (2 * Math.PI) / Math.max(0.5, p.driftT);
  const w2 = w1 / 1.73;
  for (let k = 0; k < set.n; k++) {
    const S = streams[set.stream[k]];
    const L = set.L[k];
    const v = set.v[k];
    let d = (set.ph[k] * L + v * c.D) % L;
    if (d < 0) d += L;
    const o = k * np;
    let i = 0;
    while (i < S.pieces.length - 1 && d > set.bounds[o + i + 1]) i++;
    const pc = S.pieces[i];
    const dl = d - set.bounds[o + i];
    const lat = set.lat[k];
    let x: number;
    let y: number;
    let h: number;
    if (pc.kind === 'line') {
      const s = pc.s0 + dl;
      const wd = driftW(S, s);
      const dr =
        wd === 0 ? 0 : dAmp * wd * (0.62 * Math.sin(w1 * c.D + set.dph1[k]) + 0.38 * Math.sin(w2 * c.D + set.dph2[k]));
      const off = convAt(S, s, p.gateK) * lat + dr;
      h = pc.h;
      x = pc.x0 + pc.ux * (s - pc.s0) - Math.sin(h) * off;
      y = pc.y0 + pc.uy * (s - pc.s0) + Math.cos(h) * off;
      sc.s[k] = s;
      sc.w[k] = wd;
      sc.off[k] = off;
    } else {
      const off = convAt(S, pc.s0, p.gateK) * lat;
      sc.w[k] = 0;
      sc.off[k] = off;
      const rl = Math.max(1e-6, pc.R - pc.sg * off);
      const phi = Math.min(pc.dth, dl / rl);
      sc.s[k] = pc.s0 + phi * pc.R;
      h = pc.h0 + pc.sg * phi;
      const a = pc.h0 - pc.sg * (Math.PI / 2) + pc.sg * phi;
      x = pc.cx + Math.cos(a) * rl;
      y = pc.cy + Math.sin(a) * rl;
    }
    // прозрачность: гаснет под органом за `fade` с своей скорости
    let alpha = ALPHA;
    const f0 = set.fadeAt[k];
    if (d > f0) {
      const u = Math.min(1, (d - f0) / Math.max(1e-6, v * p.fade));
      alpha = ALPHA * (1 - u * u * (3 - 2 * u));
    }
    const j = k * OUT;
    out[j] = x;
    out[j + 1] = y;
    out[j + 2] = set.rot[k] + h + set.w[k] * c.Dspin;
    out[j + 3] = set.sc[k];
    out[j + 4] = set.sc[k] * 0.82;
    out[j + 5] = alpha;
    out[j + 6] = sc.s[k];
    sc.h[k] = h;
  }
  if (p.push <= 0) return;
  // второй проход: расталкивание при обгоне — только на прямых вдали от дуг и сведения (там `w` = 0)
  sc.d.fill(0, 0, set.n);
  for (let k = 0; k < set.n; k++) {
    if (sc.w[k] <= 0) continue;
    for (let i = k + 1; i < set.n; i++) {
      if (sc.w[i] <= 0 || set.stream[i] !== set.stream[k]) continue;
      if (set.pair[k] === 1 && set.pair[i] === 1) continue;
      const R = set.r[k] + set.r[i];
      const du = Math.abs(sc.s[k] - sc.s[i]);
      if (du >= 1.4 * R) continue;
      const dl = sc.off[k] - sc.off[i];
      if (Math.abs(dl) >= R) continue;
      const bump = sm(1 - du / (1.4 * R)) * sm(1 - Math.abs(dl) / R);
      const f = p.push * R * bump * Math.tanh(dl / 1.5) * 0.5 * Math.min(sc.w[k], sc.w[i]);
      sc.d[k] += f;
      sc.d[i] -= f;
    }
  }
  for (let k = 0; k < set.n; k++) {
    const dd = sc.d[k];
    if (dd === 0) continue;
    // предел — край своей полосы или нынешнее смещение, если дрейф уже вынес частицу за край: обрезка
    // по краю полосы дёргала бы частицу на величину дрейфа
    const band = Math.max((set.pl[k] ? 0.3 : Math.max(p.rbcLat, 0.05)) * CELL, Math.abs(sc.off[k]));
    const off = sc.off[k];
    const q = Math.max(-band, Math.min(band, off + dd)) - off;
    const j = k * OUT;
    out[j] += -Math.sin(sc.h[k]) * q;
    out[j + 1] += Math.cos(sc.h[k]) * q;
  }
}
