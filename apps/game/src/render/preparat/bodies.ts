/**
 * Тела живого поля «Препарат»: патогены, союзники, орган, кровь и служебные метки (D281, D283–D287;
 * ART, разделы 2.6 и 4).
 *
 * Перенесено из исследования живого поля (`proto/bodies4.js`, `proto/bodies2.js`, `proto/bodies.js`,
 * коммит `bd3ab90`) с сохранением чисел. Отличия от демо — два, и оба про источник данных:
 *
 * 1. Геометрия тела берётся из КОРЗИН ядра (`quantizeForVisual`, D36, D193), а не из сырых генов:
 *    корзины скорости — D283, радиусы пятна живучести — D284. Поэтому текстура тела — функция
 *    `visualKey` и плотности экрана, и кэш ключуется ими же. Длина жгутика, как и в D255, считается
 *    по сырому гену: это непрерывная величина, которой в корзине нет.
 * 2. Цвета приходят из палитры (`living`, `iface`, роли D139), а не литералами: HEX в коде нет.
 *
 * Счёт геометрии — без DOM (его проверяют тесты); рисование — Canvas2D, один раз на ключ, дальше
 * текстура. По кадру рисуются только жгутики и события (вмятина, гибнущая доля) — `world.ts`.
 *
 * Система координат тела: +x — вперёд (голова), центр текстуры — середина тела. Круглые тела не
 * поворачиваются: секторы стойкостей стоят по часам поля (C12). Вытянутые и дробящиеся — по ходу.
 */
import type { Genome } from '@antigen/core';
import { GENE } from '@antigen/core';

import type { LivingTones, Palette } from '../palette';
import type { Rgb } from './noise';
import { mix, mixc, rgb, rgba, rngFor, valueNoise } from './noise';

const TAU = Math.PI * 2;

/**
 * Облик по корзине скорости (D283): k — отношение полудлины к полуширине, n — жгутики. Скорость ниже
 * дикой облика не имеет (D297): корзины «< 0,9» у C21.1 больше нет. Дробящийся берёт отсюда только
 * число жгутиков — форму у него держат доли (D305).
 */
export const SPEED_LOOK: readonly { k: number; n: number }[] = [
  { k: 1, n: 0 },
  { k: 1.7, n: 2 },
  { k: 1.95, n: 3 },
  { k: 2.2, n: 4 },
];

/**
 * Радиус пятна живучести по корзине `hp`, доля радиуса тела (D284). Канал живучести — это пятно до
 * плейтеста №2 (D300).
 */
export const HP_SPOT: readonly number[] = [0.3, 0.42, 0.66, 0.8];

/**
 * Толщина оболочки по корзине `armor_shell`, px (C21.1). Тонкая — мембрана 1,5 px, как на стенде.
 * Строение по умолчанию — «Слои» (D298): полоса неровной толщины внутри контура и прерывистые границы
 * слоёв в её толще. «Жёсткость» — отладочный флаг `?shell=rigid`, полоса без слоёв — `?shell=plain`.
 */
const ARMOR_W: readonly number[] = [1, 2, 3.5, 5];

/** Заполнение сектора стойкости по корзине: пусто · треть · две трети · весь (C21.1). */
const RESIST_FILL: readonly number[] = [0, 1 / 3, 2 / 3, 1];

/** Длина жгутика по сырой скорости: `7,2 + 7,2·(v − 0,6)` px (D283). */
export function flagLen(speed: number): number {
  return 7.2 + 7.2 * (speed - 0.6);
}

/** Средний профиль ширины вытянутого тела: нормирует площадь к площади круга. */
const PROFILE = ((): number => {
  let s = 0;
  for (let i = 0; i < 400; i++) {
    const u = (i + 0.5) / 400;
    s += Math.pow(4 * u * (1 - u), 0.5 + 0.3 * u);
  }
  return s / 400;
})();

/** Корзина толщины оболочки для правил пятна и «Жёсткости». */
export function shellBin(s: number): number {
  return s < 1.75 ? 0 : s < 2.75 ? 1 : s < 4.25 ? 2 : 3;
}

/** Что тело берёт у генома: корзины ядра и сырая скорость для жгутиков. */
export interface BodySpec {
  /** Радиус тела, px — корзина `size` ядра (целые пиксели). */
  r: number;
  /** Корзина скорости 0–3 (D283). */
  speedBin: number;
  /** Сырая скорость — для длины и частоты жгутиков. */
  speed: number;
  /** Корзина живучести 0–3 (D284). */
  hpBin: number;
  /** Корзины трёх стойкостей 0–3: фагоцитоз, огонь, кислота. */
  resist: [number, number, number];
  /** Корзина оболочки 0–3. */
  armorBin: number;
  /** Число долей минус один: 0 — круг (C21.1). */
  split: number;
  /** Масштаб тела: `r / 10`. */
  size: number;
}

/**
 * Собрать спецификацию тела из генома и его корзин.
 *
 * @param g геном
 * @param q корзины `quantizeForVisual(g)`
 */
export function bodySpec(g: Genome, q: Int32Array): BodySpec {
  const r = q[GENE.size];
  return {
    r,
    speedBin: q[GENE.speed],
    speed: g[GENE.speed] / 1000,
    hpBin: q[GENE.hp],
    resist: [q[GENE.resist_kinetic], q[GENE.resist_oxidative], q[GENE.resist_enzymatic]],
    armorBin: q[GENE.armor_shell],
    split: q[GENE.split_on_death],
    size: r / 10,
  };
}

/** Геометрия тела. */
export interface BodyGeom {
  kind: 'round' | 'long' | 'split' | 'lobe';
  r: number;
  /** Толщина оболочки, px. */
  shell: number;
  /** Половина габарита вдоль оси. */
  half: number;
  /** Радиус для круглого и доли — рабочий радиус контура. */
  R: number;
  /** Вытянутое: полуширина и длина. */
  W: number;
  L: number;
  /** Жгутики: у вытянутого и у дробящегося быстрее дикого (D283, D305), у круглого — 0. */
  n: number;
  /** Дробящееся: радиус доли, расстояние между центрами, доля перемычки. */
  a: number;
  d: number;
  k: number;
}

/**
 * Геометрия тела по спецификации: круг, вытянутое (D283) или две доли (D285).
 *
 * @param b спецификация тела
 */
export function bodyGeom(b: BodySpec): BodyGeom {
  const r = b.r;
  const shell = Math.max(1.5, ARMOR_W[b.armorBin]);
  const base = { r, shell, R: r, W: 0, L: 0, n: 0, a: 0, d: 0, k: 0 };
  if (b.split > 0) {
    // две доли, перекрытие 40 % (C21.1): центры на 1,2 радиуса доли. Форму держат доли, а скорость
    // выше дикой — жгутики с хвоста задней доли, по корзине, как у вытянутого (D305).
    const a = 7.2 * b.size;
    const n = SPEED_LOOK[b.speedBin].n;
    return { ...base, kind: 'split', a, W: a, d: 1.2 * a, k: 0.12, n, half: 1.1 * a + 0.6 * a };
  }
  const look = SPEED_LOOK[b.speedBin];
  if (look.k > 1) {
    const W = Math.sqrt((Math.PI * r * r) / (4 * look.k * PROFILE));
    return { ...base, kind: 'long', W, L: 2 * look.k * W, n: look.n, half: look.k * W };
  }
  return { ...base, kind: 'round', half: r };
}

/** Поворачивается ли тело по ходу: круглое — нет (секторы по часам поля, C12). */
export function rotates(b: BodySpec): boolean {
  return bodyGeom(b).kind !== 'round';
}

// ── контуры в системе тела ──

type Pt = { x: number; y: number };

const smax = (p: number, q: number, k: number): number => {
  if (k <= 1e-6) return Math.max(p, q);
  const h = Math.max(k - Math.abs(p - q), 0) / k;
  return Math.max(p, q) + (h * h * k) / 4;
};
const ell = (x: number, c: number, a: number, W: number): number =>
  a > 0 && W > 0 ? W * Math.sqrt(Math.max(0, 1 - ((x - c) / a) ** 2)) : 0;

/** Полуширина вытянутого тела на оси x (голова — +L/2) с отступом внутрь `ins`. */
export function longW(G: BodyGeom, x: number, ins: number): number {
  const L = G.L - 2 * ins;
  const u = (G.L / 2 - ins - x) / L;
  return u <= 0 || u >= 1 ? 0 : (G.W - ins) * Math.pow(4 * u * (1 - u), 0.5 + 0.3 * u);
}

/** Полуширина дробящегося: перемычка — только между долями. */
function splitW(G: BodyGeom, x: number, ins: number): number {
  const c1 = G.d / 2;
  const c2 = -G.d / 2;
  const a = G.a - ins;
  const W = G.W - ins;
  const lo = c2 - a;
  const hi = c1 + a;
  if (ins && (x < lo || x > hi)) return 0;
  const k = ins > 1.6 ? 0 : G.k * (G.W - ins);
  return smax(ell(x, c1, a, W), ell(x, c2, a, W), k);
}

/** Замкнутые контуры вытянутого или дробящегося тела; `vary` — неровная толщина стенки вдоль оси. */
function axisLoops(G: BodyGeom, ins: number, vary = 0): Pt[][] {
  const f = G.kind === 'long' ? longW : splitW;
  const n = 36;
  const ext = G.kind === 'long' ? G.L / 2 : G.d / 2 + G.a;
  const xs: number[] = [];
  for (let i = 0; i <= n; i++) xs.push(ext * Math.cos((Math.PI * i) / n));
  const tk = (x: number): number =>
    ins * (1 + vary * (0.5 + 0.3 * Math.sin((1.7 * x) / G.a + 1.3) + 0.2 * Math.sin((2.9 * x) / G.a + 4.1)));
  const outerW = xs.map((x) => f(G, x, 0));
  const w = xs.map((x, i) => Math.min(f(G, x, ins), outerW[i] - (vary ? tk(x) : ins)));
  const loops: Pt[][] = [];
  let run: number[] = [];
  for (let i = 0; i <= xs.length; i++) {
    if (i < xs.length && (ins ? w[i] > 0.35 : true)) {
      run.push(i);
      continue;
    }
    if (run.length >= 2) {
      const top = run.map((k) => ({ x: xs[k], y: -Math.max(0, ins ? w[k] : outerW[k]) }));
      const bot = run.map((k) => ({ x: xs[k], y: Math.max(0, ins ? w[k] : outerW[k]) })).reverse();
      loops.push(top.concat(bot));
    }
    run = [];
  }
  return loops;
}

/** Событие на круглом теле: вмятина от удара, смятие гибнущей доли. */
export interface RoundEvent {
  dent?: { th: number; depth: number } | null;
  crumple?: number;
}

const angD = (a: number, b: number): number => {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
};

/** Круглое тело: радиус по углу (вмятина, смятие), толщина оболочки по углу (неровная у толстой). */
function roundRadii(G: BodyGeom, o: RoundEvent, N = 56): { rs: number[]; ts: number[]; N: number } {
  const rs: number[] = [];
  const ts: number[] = [];
  const vary = shellBin(G.shell) >= 1 ? 0.35 : 0;
  for (let k = 0; k < N; k++) {
    const q = (k / N) * TAU;
    let r = G.R * (1 + (valueNoise(Math.cos(q) * 1.6 + 5, Math.sin(q) * 1.6 + 5, 17) - 0.5) * 0.06);
    if (o.crumple) r *= 1 + o.crumple * (0.05 * Math.sin(3 * q + 0.7) + 0.035 * Math.sin(5 * q + 2.1));
    if (o.dent) r -= o.dent.depth * Math.exp(-((angD(q, o.dent.th) / 0.42) ** 2));
    rs.push(r);
    ts.push(G.shell * (1 + vary * (0.5 + 0.3 * Math.sin(2 * q + 1.3) + 0.2 * Math.sin(3 * q + 4.1))));
  }
  return { rs, ts, N };
}

const ringPts = (R: { rs: number[]; ts: number[]; N: number }, fr: number, ins?: number): Pt[] =>
  R.rs.map((r, k) => {
    const q = (k / R.N) * TAU;
    const ri = Math.max(0.5, r - (ins ?? fr * R.ts[k]));
    return { x: Math.cos(q) * ri, y: Math.sin(q) * ri };
  });

function tracePath(ctx: CanvasRenderingContext2D, pts: Pt[]): void {
  const n = pts.length;
  const m = { x: (pts[n - 1].x + pts[0].x) / 2, y: (pts[n - 1].y + pts[0].y) / 2 };
  ctx.moveTo(m.x, m.y);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2);
  }
  ctx.closePath();
}
const smoothLoop = (ctx: CanvasRenderingContext2D, pts: Pt[]): void => {
  ctx.beginPath();
  tracePath(ctx, pts);
};

/** Пятно живучести — неровное, без ободка (D284). */
function spot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  ang: number,
  e: number,
  seed: number,
): void {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const se = Math.sqrt(e);
  ctx.beginPath();
  for (let k = 0; k < 15; k++) {
    const q = (k / 14) * TAU;
    const f = 1 + (valueNoise(Math.cos(q) * 1.4 + 3, Math.sin(q) * 1.4 + 3, seed) - 0.5) * 0.45;
    const lx = Math.cos(q) * r * f * e;
    const ly = (Math.sin(q) * r * f) / se;
    if (k) ctx.lineTo(x + ca * lx - sa * ly, y + sa * lx + ca * ly);
    else ctx.moveTo(x + ca * lx - sa * ly, y + sa * lx + ca * ly);
  }
  ctx.closePath();
}

/** Пятно живучести в системе тела. */
export interface Nucleus {
  u: number;
  v: number;
  r: number;
  e: number;
  seed: number;
  ang?: number;
  pyk?: number;
}

/**
 * Где лежит пятно живучести (D284): размер — корзина `hp`, место — смещено от центра.
 *
 * @param G геометрия тела
 * @param b спецификация тела
 * @param nucOff место пятна у осколка — как было в передней доле
 */
export function nucleiOf(
  G: BodyGeom,
  b: BodySpec,
  nucOff?: { u: number; v: number; r?: number; seed?: number } | null,
): Nucleus[] {
  const ratio = HP_SPOT[b.hpBin];
  const hpR = ratio / 0.3; // во сколько раз пятно больше, чем у дикого типа
  if (G.kind === 'round' || G.kind === 'lobe') {
    if (nucOff) {
      const rn = Math.min(ratio * G.R, G.R - G.shell);
      return [{ u: nucOff.u, v: nucOff.v, r: Math.min(rn, nucOff.r ?? rn), e: 1.15, seed: nucOff.seed ?? 4101 }];
    }
    if (shellBin(G.shell) >= 2) {
      // толстая оболочка: пятно не больше половины внутреннего радиуса и смещено на 35 % его — к тонкой
      // стороне неровной стенки. Пятно в центре толстого кольца читалось глазом, со «Слоями» — мишенью
      const tk = (q: number): number =>
        G.shell * (1 + 0.35 * (0.5 + 0.3 * Math.sin(2 * q + 1.3) + 0.2 * Math.sin(3 * q + 4.1)));
      let dir = 0;
      let thin = 1e9;
      for (let k = 0; k < 64; k++) {
        const q = (k / 64) * TAU;
        const v = tk(q);
        if (v < thin) {
          thin = v;
          dir = q;
        }
      }
      const ri = G.R - G.shell;
      const rn = Math.min(ratio * G.R, 0.5 * ri);
      const off = Math.max(0, Math.min(0.35 * ri, G.R - thin - rn * 1.1 - 0.5));
      return [{ u: Math.cos(dir) * off, v: Math.sin(dir) * off, r: rn, e: 1.1, seed: 4101 }];
    }
    // Тонкая оболочка: радиус — ровно доля D284, ограничен только самим внутренним диском. Смещение
    // убывает с ростом пятна и у высшей ступени (0,80 при диске 0,85) сходит на нет — уточнение
    // D284: сдвинуть пятно, почти заполнившее клетку, некуда, а урезать его значит слить ступени.
    const ri = G.R - G.shell * (shellBin(G.shell) >= 1 ? 1.35 : 1);
    const rn = Math.min(ratio * G.R, ri);
    const off = Math.max(0, Math.min(0.35 * ri, ri - rn - 0.6));
    const dir = 2.5; // к заднему краю, чуть в сторону
    return [{ u: Math.cos(dir) * off, v: Math.sin(dir) * off, r: rn, e: 1.1, seed: 4101 }];
  }
  // вытянутое: пятно ближе к хвосту и вбок, почти круглое
  if (G.kind === 'long') return [{ u: -0.17 * G.L, v: 0.22 * G.W, r: 0.3 * G.W * hpR, e: 1.12, seed: 4102 }];
  // дробящийся: пятна долей по разные стороны оси; у задней — меньше и ближе к перетяжке
  const ri = G.a - G.shell;
  const sl = 0.25 * (G.a - G.shell);
  return [
    { u: G.d / 2 - sl, v: 0.28 * ri, r: Math.min(1.9, 0.42 * ri) * hpR, e: 1.15, seed: 4103 },
    { u: -G.d / 2 + 0.45 * (G.a - G.shell), v: -0.12 * ri, r: Math.min(1.3, 0.32 * ri) * hpR, e: 1.15, seed: 4104 },
  ];
}

/**
 * Пятно передней (0) или задней (1) доли дробящегося — относительно центра своей доли.
 *
 * @param b спецификация тела
 * @param j доля
 */
export function lobeNuc(b: BodySpec, j: 0 | 1): Nucleus {
  const G = bodyGeom(b);
  const n = nucleiOf(G, b)[j];
  return { ...n, u: n.u - (j ? -G.d / 2 : G.d / 2) };
}

/** Тона, которыми рисуется тело: группа `living.microbe` и цвета типов урона. */
export interface MicrobeTones {
  microbe: LivingTones['microbe'];
  sem: { kinetic: number; oxidative: number; enzymatic: number };
}

/**
 * Тона тела из палитры.
 *
 * @param pal палитра «Препарата»
 */
export function microbeTones(pal: Palette): MicrobeTones {
  if (pal.living === undefined) throw new Error('bodies: у палитры нет тонов живого поля (living)');
  return {
    microbe: pal.living.microbe,
    sem: { kinetic: pal.kinetic, oxidative: pal.oxidative, enzymatic: pal.enzymatic },
  };
}

/** Секторы стойкостей по часам от «12»: ген → дуга и узор (C12). */
const SECTORS: readonly { from: number; kind: 'hex' | 'ribs' | 'dots'; sem: 'kinetic' | 'oxidative' | 'enzymatic' }[] =
  [
    { from: 0, kind: 'hex', sem: 'kinetic' },
    { from: 120, kind: 'ribs', sem: 'oxidative' },
    { from: 240, kind: 'dots', sem: 'enzymatic' },
  ];

const clk = (deg: number): number => ((deg - 90) * Math.PI) / 180;

/** Пояс секторов вокруг круглого тела: от 1,6 до 5,2 px за контуром, сектор — по часам поля (D299). */
export const bandOf = (r: number): [number, number] => [r + 1.6, r + 5.2];

/**
 * Контур шестиугольника — узор стойкости к фагоцитозу (C12, C18.4). Форма узора — второй канал рядом
 * с цветом: шестиугольники, рёбра и точки различимы и без цвета, поэтому кружки здесь не годятся —
 * их от точек кислоты отличал только размер.
 *
 * @param rot поворот: вершина смотрит наружу по нормали к контуру
 */
function hexagon(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number): void {
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(rot) * r, y + Math.sin(rot) * r);
  for (let k = 1; k < 6; k++) {
    const a = rot + (k * Math.PI) / 3;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

/** Узор стойкости в секторе круглого тела. */
function sectorRing(
  ctx: CanvasRenderingContext2D,
  T: MicrobeTones,
  r0: number,
  r1: number,
  a0: number,
  frac: number,
  kind: string,
  color: number,
): void {
  if (frac <= 0) return;
  const a1 = a0 + 120 * frac;
  const mid = (r0 + r1) / 2;
  ctx.lineCap = 'round';
  if (kind === 'ribs') {
    for (let a = a0 + 5; a < a1; a += 10) {
      const x0 = Math.cos(clk(a)) * r0;
      const y0 = Math.sin(clk(a)) * r0;
      const x1 = Math.cos(clk(a)) * r1;
      const y1 = Math.sin(clk(a)) * r1;
      ctx.strokeStyle = rgba(T.microbe.ribShadow, 0.55);
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.strokeStyle = rgba(color);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  } else if (kind === 'hex') {
    const hs = (r1 - r0) * 0.5;
    for (let a = a0 + 8; a < a1; a += 16) {
      ctx.fillStyle = rgba(color);
      ctx.strokeStyle = rgba(T.microbe.bumpEdge, 0.5);
      ctx.lineWidth = 0.7;
      hexagon(ctx, Math.cos(clk(a)) * mid, Math.sin(clk(a)) * mid, hs, clk(a));
      ctx.fill();
      ctx.stroke();
    }
  } else {
    for (let a = a0 + 5.5; a < a1; a += 11) {
      ctx.fillStyle = rgba(color);
      ctx.beginPath();
      ctx.arc(Math.cos(clk(a)) * mid, Math.sin(clk(a)) * mid, 1.25, 0, TAU);
      ctx.fill();
    }
  }
}

/** Узор стойкостей вдоль контура вытянутого и дробящегося тела: сектор — по часам тела, поворачивается с ним (D299). */
function sectorsOnLoops(ctx: CanvasRenderingContext2D, T: MicrobeTones, loops: Pt[][], b: BodySpec): void {
  SECTORS.forEach((sec, si) => {
    const frac = RESIST_FILL[b.resist[si]];
    if (!frac) return;
    const a0 = sec.from;
    const a1 = a0 + 120 * frac;
    const color = T.sem[sec.sem];
    const step = sec.kind === 'ribs' ? 2.7 : sec.kind === 'hex' ? 4.4 : 3.2;
    for (const loop of loops) {
      const n = loop.length;
      let acc = step;
      for (let i = 0; i < n; i++) {
        const p = loop[i];
        const q = loop[(i + 1) % n];
        const pr = loop[(i - 1 + n) % n];
        const deg = ((Math.atan2(p.x, -p.y) * 180) / Math.PI + 360) % 360;
        if (deg < a0 || deg >= a1) {
          acc = step;
          continue;
        }
        acc += Math.hypot(q.x - p.x, q.y - p.y);
        if (acc < step) continue;
        acc = 0;
        let nx = q.y - pr.y;
        let ny = -(q.x - pr.x);
        const l = Math.hypot(nx, ny) || 1;
        nx /= l;
        ny /= l;
        if (nx * p.x + ny * p.y < 0) {
          nx = -nx;
          ny = -ny;
        }
        const x0 = p.x + nx * 1.6;
        const y0 = p.y + ny * 1.6;
        const x1 = p.x + nx * 5.2;
        const y1 = p.y + ny * 5.2;
        const xm = p.x + nx * 3.4;
        const ym = p.y + ny * 3.4;
        ctx.lineCap = 'round';
        if (sec.kind === 'ribs') {
          ctx.strokeStyle = rgba(T.microbe.ribShadow, 0.55);
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
          ctx.strokeStyle = rgba(color);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, y1);
          ctx.stroke();
        } else if (sec.kind === 'hex') {
          ctx.fillStyle = rgba(color);
          ctx.strokeStyle = rgba(T.microbe.bumpEdge, 0.5);
          ctx.lineWidth = 0.7;
          hexagon(ctx, xm, ym, 1.8, Math.atan2(ny, nx));
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = rgba(color);
          ctx.beginPath();
          ctx.arc(xm, ym, 1.25, 0, TAU);
          ctx.fill();
        }
      }
    }
  });
}

const DASH = [5, 1.4, 2.6, 1.1, 7.5, 1.8, 3.4, 1.3];

/** Что рисуется поверх тела: события, строение оболочки, пятна. */
interface PaintOpts extends RoundEvent {
  layers?: boolean;
  nuc: Nucleus[];
  arc?: { th: number; a: number } | null;
  pale?: number;
  halo?: number;
  under?: ((outer: Pt[][]) => void) | null;
}

/** Нарисовать тело в текущей системе ctx (единицы поля, центр — (0, 0), +x вперёд). */
function paintBody(ctx: CanvasRenderingContext2D, T: MicrobeTones, G: BodyGeom, o: PaintOpts): void {
  const M = T.microbe;
  const body = rgb(M.body);
  const thick = G.shell > 1.6;
  const N = shellBin(G.shell) >= 1 ? [0, 1, 2, 3][shellBin(G.shell)] : 0;
  let outer: Pt[][];
  let inners: Pt[][];
  const bands: Pt[][][] = [];
  let clip: Pt[][];
  if (G.kind === 'round' || G.kind === 'lobe') {
    const R = roundRadii(G, o);
    outer = [ringPts(R, 0, 0)];
    inners = [ringPts(R, 1)];
    if (o.layers && N >= 2) for (let i = 1; i < N; i++) bands.push([ringPts(R, i / N)]);
    clip = [ringPts(R, 0, 0.7)];
  } else {
    outer = axisLoops(G, 0);
    inners = axisLoops(G, G.shell, G.kind === 'split' && shellBin(G.shell) >= 1 ? 0.3 : 0);
    if (o.layers && N >= 2) for (let i = 1; i < N; i++) bands.push(axisLoops(G, (G.shell * i) / N));
    clip = axisLoops(G, 0.7);
  }
  // капсула — светлый ореол вокруг тела: отделяет врага от розовой ткани
  const halo = o.halo ?? 1;
  if (halo > 0.01) {
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(M.capsule, 0.9 * halo);
    ctx.lineWidth = 3.8;
    for (const l of outer) {
      smoothLoop(ctx, l);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (o.under) o.under(outer); // секторы стойкостей — поверх ореола, под телом
  for (const l of outer) {
    smoothLoop(ctx, l);
    ctx.fillStyle = rgba(thick ? M.granule : M.membrane);
    ctx.fill();
  }
  // «Слои» (D298, вид по умолчанию): границы слоёв — тёмные прерывистые линии в толще оболочки 3,5 и 5 px
  if (bands.length) {
    ctx.save();
    ctx.strokeStyle = rgba(M.membrane);
    ctx.lineWidth = Math.min(0.9, G.shell / (2.2 * N));
    ctx.lineCap = 'butt';
    bands.forEach((loops, i) => {
      ctx.setLineDash(DASH);
      ctx.lineDashOffset = (i * 11.1 + 3) % 22;
      for (const l of loops) {
        smoothLoop(ctx, l);
        ctx.stroke();
      }
    });
    ctx.restore();
  }
  const size = G.kind === 'round' || G.kind === 'lobe' ? G.R : G.W;
  for (const l of inners) {
    // цитоплазма: градиент от центра своей петли
    let cx = 0;
    let cy = 0;
    for (const p of l) {
      cx += p.x;
      cy += p.y;
    }
    cx /= l.length;
    cy /= l.length;
    const gr = ctx.createRadialGradient(cx - size * 0.3, cy - size * 0.35, size * 0.1, cx, cy, size * 1.4);
    gr.addColorStop(0, rgba(mixc(body, [255, 255, 255], 0.16)));
    gr.addColorStop(1, rgba(mixc(body, [0, 0, 0], 0.1)));
    smoothLoop(ctx, l);
    ctx.fillStyle = gr;
    ctx.fill();
  }
  if (thick) {
    ctx.strokeStyle = rgba(M.membrane);
    ctx.lineWidth = 1;
    for (const l of outer) {
      smoothLoop(ctx, l);
      ctx.stroke();
    }
  }
  if (o.arc && o.arc.a > 0.01) {
    // «Жёсткость» (D298, отладочный флаг): уплотнение стенки в месте удара — темнее, без блеска
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, G.R - G.shell / 2, o.arc.th - 0.5, o.arc.th + 0.5);
    ctx.strokeStyle = rgba(M.membrane, 0.85 * o.arc.a);
    ctx.lineWidth = G.shell * 0.9;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
  if (o.pale) {
    // погибшая доля: внутри мембраны — почти целиком, мембрана — наполовину
    const dead = rgb(M.dead);
    ctx.save();
    for (const l of outer) smoothLoop(ctx, l);
    ctx.clip();
    ctx.fillStyle = rgba(dead, 0.5 * o.pale);
    ctx.fillRect(-60, -60, 120, 120);
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    for (const l of clip) tracePath(ctx, l);
    ctx.clip();
    ctx.fillStyle = rgba(dead, o.pale);
    ctx.fillRect(-60, -60, 120, 120);
    ctx.restore();
  }
  for (const n of o.nuc) {
    spot(ctx, n.u, n.v, n.r, n.ang ?? 0, n.e, n.seed);
    ctx.fillStyle = rgba(M.nucleoid, 0.92 + 0.08 * (n.pyk ?? 0));
    ctx.fill();
  }
}

/** Холст под текстуру (в Worker-е и тестах его нет — там тела не рисуются). */
function canvas(w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  return cv;
}

/** Нарисованная текстура тела и её габариты в единицах поля. */
export interface BodyTexture {
  canvas: HTMLCanvasElement;
  /** Радиус тела. */
  r: number;
  /** Половина габарита вдоль оси. */
  half: number;
  G: BodyGeom;
}

/** Опции текстуры тела: строение оболочки, место пятна у осколка, доля ореола. */
export interface BodyOpts {
  /** «Слои» в толще оболочки (D298): по умолчанию есть, `false` — вид `?shell=plain` для сравнения. */
  layers?: boolean;
  nucOff?: { u: number; v: number; r?: number; seed?: number } | null;
  halo?: number;
}

/**
 * Текстура тела один раз на фенотип и плотность. Кэш держит вызывающий (`world.ts`): ключ —
 * `visualKey`, плотность и опции.
 *
 * @param T тона тела
 * @param b спецификация тела
 * @param s плотность растра
 * @param opt строение оболочки, место пятна, ореол
 */
export function microbeTexture(T: MicrobeTones, b: BodySpec, s: number, opt: BodyOpts = {}): BodyTexture {
  const G = bodyGeom(b);
  const pad = 8;
  const half = Math.max(G.half, G.r) + pad + 5.2;
  const D = Math.ceil(2 * half * s) + 2;
  const cv = canvas(D, D);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  ctx.translate(D / 2, D / 2);
  ctx.scale(s, s);
  const under =
    G.kind === 'round'
      ? (): void => {
          const [r0, r1] = bandOf(G.r);
          SECTORS.forEach((sec, si) =>
            sectorRing(ctx, T, r0, r1, sec.from, RESIST_FILL[b.resist[si]], sec.kind, T.sem[sec.sem]),
          );
        }
      : (outer: Pt[][]): void => sectorsOnLoops(ctx, T, outer, b);
  paintBody(ctx, T, G, { layers: opt.layers ?? true, nuc: nucleiOf(G, b, opt.nucOff), under, halo: opt.halo });
  return { canvas: cv, r: G.r, half: G.half, G };
}

/** Кадровое событие на теле: вмятина, дробление перед гибелью, гибнущая доля. */
export interface DynamicOpts extends RoundEvent {
  /** «Слои» в толще оболочки (D298): по умолчанию есть. */
  layers?: boolean;
  arc?: { th: number; a: number } | null;
  /** Гибнущая доля дробящегося: пятно, бледность, смятие, ореол. */
  lobe?: { nuc: Nucleus; pale: number; crumple: number; halo: number };
  /** Дробящийся при гибели: расстояние между центрами долей и доля перемычки (D285). */
  split?: { d: number; k: number };
}

/**
 * Перерисовать кадровую текстуру в своём холсте: вмятина, расхождение долей, гибнущая доля.
 *
 * @param cv холст слота
 * @param T тона тела
 * @param b спецификация тела
 * @param s плотность растра
 * @param o событие
 */
export function paintDynamic(
  cv: HTMLCanvasElement,
  T: MicrobeTones,
  b: BodySpec,
  s: number,
  o: DynamicOpts,
): BodyTexture {
  const G0 = bodyGeom(b);
  const G: BodyGeom = { ...G0 };
  if (o.lobe) {
    G.kind = 'lobe';
    G.R = G.a;
    G.half = G.a;
  }
  if (o.split && G.kind === 'split') {
    G.d = o.split.d;
    G.k = o.split.k;
    G.half = G.d / 2 + G.a;
  }
  const pad = 8;
  const half = (o.lobe ? G.a : Math.max(G.half, G.r)) + pad + 5.2;
  const D = Math.ceil(2 * half * s) + 2;
  if (cv.width !== D || cv.height !== D) {
    cv.width = D;
    cv.height = D;
  }
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, D, D);
  ctx.translate(D / 2, D / 2);
  ctx.scale(s, s);
  const under = o.lobe
    ? null
    : G.kind !== 'round'
      ? (outer: Pt[][]): void => sectorsOnLoops(ctx, T, outer, b)
      : (): void => {
          const [r0, r1] = bandOf(G.r);
          SECTORS.forEach((sec, si) =>
            sectorRing(ctx, T, r0, r1, sec.from, RESIST_FILL[b.resist[si]], sec.kind, T.sem[sec.sem]),
          );
        };
  const nuc = o.lobe
    ? [{ ...o.lobe.nuc, e: 1.15, r: o.lobe.nuc.r * (1 - 0.4 * (o.lobe.pale / 0.8)), pyk: o.lobe.pale / 0.8 }]
    : nucleiOf(G, b);
  paintBody(ctx, T, G, {
    layers: o.layers ?? true,
    nuc,
    dent: o.dent,
    arc: o.arc,
    pale: o.lobe?.pale,
    crumple: o.lobe ? o.lobe.crumple : o.crumple,
    halo: o.lobe ? o.lobe.halo : undefined,
    under,
  });
  return { canvas: cv, r: G.r, half: o.lobe ? G.a : G.half, G };
}

/**
 * Удар по круглому телу: глубина вмятины и уплотнение («Жёсткость», отладочный флаг D298).
 *
 * @param b спецификация тела
 * @param tau секунды от удара
 * @param th угол со стороны удара
 * @param rigid отладочный флаг «Жёсткость»
 */
export function hitShape(
  b: BodySpec,
  tau: number,
  th: number,
  rigid: boolean,
): { dent: { th: number; depth: number } | null; arc: { th: number; a: number } | null } {
  const G = bodyGeom(b);
  const bin = shellBin(G.shell);
  const soft = rigid ? [1, 0.66, 0.33, 0][bin] : 1;
  const D = 0.12 * G.r * soft;
  const env = tau < 0.06 ? tau / 0.06 : Math.max(0, 1 - (tau - 0.06) / 0.2);
  const depth = D * env;
  const st = rigid && bin >= 2 ? (bin - 1) / 2 : 0;
  return { dent: depth > 0.01 ? { th, depth } : null, arc: st ? { th, a: st * env } : null };
}

/**
 * Жгутики в системе тела: пучок с заднего полюса, почти общая волна (D283). Задний полюс вытянутого —
 * его хвост, дробящегося — хвост задней доли (D305); у круглого тела жгутиков нет.
 *
 * @param b спецификация тела
 * @param t время косметики, с
 * @param phase сдвиг фазы (от id существа)
 */
export function flagellaPoints(b: BodySpec, t: number, phase = 0): [number, number][][] {
  const G = bodyGeom(b);
  const n = G.n;
  if (n === 0 || (G.kind !== 'long' && G.kind !== 'split')) return [];
  const width = G.kind === 'long' ? longW : splitW;
  // полудлина тела по оси: основание жгутика ищется от заднего полюса внутрь, шагом 1/120 длины
  const ext = G.kind === 'long' ? G.L / 2 : G.d / 2 + G.a;
  const len = flagLen(b.speed);
  const f = (n - 2) / 2;
  const amp = mix(1.5, 1.8, f) * 0.9;
  const wl = mix(9, 10, f);
  const hz = Math.min(1.9, 1.5 * b.speed); // косметика — не быстрее 2 Гц (C18.4)
  const out: [number, number][][] = [];
  for (let j = 0; j < n; j++) {
    const fr = n === 1 ? 0 : (j / (n - 1)) * 2 - 1;
    const phi = fr * 0.14;
    const off = fr * G.W * 0.32;
    let x = -ext;
    for (let q = 0; q < 60 && width(G, x, 0) < Math.abs(off) / 0.85 + 0.6; q++) x += ext / 60;
    const dx = -Math.cos(phi);
    const dy = Math.sin(phi);
    const px = -dy;
    const py = dx;
    const pts: [number, number][] = [];
    const ph = phase + j * 0.15;
    for (let k = 0; k <= 14; k++) {
      const sd = (k / 14) * len;
      const env = Math.pow(sd / len, 1.3);
      const o = amp * env * Math.sin(TAU * (sd / wl - hz * t) + ph);
      pts.push([x + dx * sd + px * o, off + dy * sd + py * o]);
    }
    out.push(pts);
  }
  return out;
}

// ── союзники, орган, кровь, служебные метки ──

/** Тона союзника: группа `living.cell`, роль «Союзник» и цвета типов урона. */
function cellTone(pal: Palette): LivingTones['cell'] {
  if (pal.living === undefined) throw new Error('bodies: у палитры нет тонов живого поля (living)');
  return pal.living.cell;
}

function blob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  seed: number,
  amp = 0.12,
  lobes = 0,
  lobeAmp = 0,
): void {
  ctx.beginPath();
  const N = 48;
  for (let k = 0; k <= N; k++) {
    const a = (k / N) * TAU;
    let rr = r * (1 + (valueNoise(Math.cos(a) * 1.6 + 5, Math.sin(a) * 1.6 + 5, seed) - 0.5) * 2 * amp);
    if (lobes) rr *= 1 + lobeAmp * Math.max(0, Math.cos(a * lobes + seed));
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (k) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

/** Текстура и её плотность. */
export interface Tex {
  canvas: HTMLCanvasElement;
  res: number;
}

/** Тип башни без префикса: `tower:macrophage` → `macrophage`. */
export function towerKind(id: string): string {
  return id.slice(id.indexOf(':') + 1);
}

/**
 * Иммунная клетка — белое тело со строением своей клетки и контуром роли «Союзник» (D287).
 *
 * @param pal палитра
 * @param kind тип башни без префикса
 * @param s плотность растра
 */
export function immuneCell(pal: Palette, kind: string, s: number): Tex {
  const C = cellTone(pal);
  const D = Math.ceil(46 * s);
  const cv = canvas(D, D);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  const cx = D / 2;
  const cy = D / 2;
  const rng = rngFor('cell2', kind);
  const edgeW = 2.3 * s;
  const body = (r: number, seedN: number, amp: number, lobes = 0, lobeAmp = 0): void => {
    const gr = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r * 1.1);
    gr.addColorStop(0, rgba(C.fill));
    gr.addColorStop(1, rgba(mixc(C.fill, C.edge, 0.1)));
    ctx.fillStyle = gr;
    blob(ctx, cx, cy, r, seedN, amp, lobes, lobeAmp);
    ctx.fill();
    ctx.strokeStyle = rgba(C.edge);
    ctx.lineWidth = edgeW;
    ctx.stroke();
  };
  const gran = (n: number, r: number, rad: number, color: number, alpha: number): void => {
    ctx.fillStyle = rgba(color, alpha);
    for (let k = 0; k < n; k++) {
      const a = rng() * TAU;
      const d = r * Math.sqrt(rng()) * 0.85;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, rad * s, 0, TAU);
      ctx.fill();
    }
  };
  if (kind === 'macrophage') {
    body(14 * s, 3, 0.09, 4, 0.26);
    gran(7, 9 * s, 1.7, C.vacuole, 1);
    ctx.fillStyle = rgba(C.nucleus);
    ctx.beginPath();
    ctx.ellipse(cx + 2 * s, cy + 1 * s, 6 * s, 4 * s, 0.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = rgba(C.fill);
    ctx.beginPath();
    ctx.ellipse(cx + 4.4 * s, cy - 1 * s, 2.1 * s, 1.5 * s, 0.4, 0, TAU);
    ctx.fill();
  } else if (kind === 'neutrophil') {
    body(12.5 * s, 5, 0.05);
    gran(24, 10 * s, 0.55, C.granule, 0.35);
    ctx.fillStyle = rgba(C.nucleus);
    for (const [dx, dy] of [
      [-4, 2.5],
      [0, -3.5],
      [4, 2.5],
    ]) {
      ctx.beginPath();
      ctx.arc(cx + dx * s, cy + dy * s, 3 * s, 0, TAU);
      ctx.fill();
    }
    ctx.strokeStyle = rgba(C.nucleus);
    ctx.lineWidth = 1.5 * s;
    ctx.beginPath();
    ctx.moveTo(cx - 4 * s, cy + 2.5 * s);
    ctx.lineTo(cx, cy - 3.5 * s);
    ctx.lineTo(cx + 4 * s, cy + 2.5 * s);
    ctx.stroke();
  } else if (kind === 'complement') {
    // кольцо белков вокруг поры — отдельные шарики с общим контуром
    ctx.fillStyle = rgba(C.fill);
    ctx.strokeStyle = rgba(C.edge);
    ctx.lineWidth = edgeW;
    ctx.beginPath();
    ctx.arc(cx, cy, 12.5 * s, 0, TAU);
    ctx.fill();
    ctx.stroke();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      const x = cx + Math.cos(a) * 7.6 * s;
      const y = cy + Math.sin(a) * 7.6 * s;
      ctx.fillStyle = rgba(C.protein);
      ctx.strokeStyle = rgba(C.nucleus, 0.85);
      ctx.lineWidth = 1 * s;
      ctx.beginPath();
      ctx.arc(x, y, 3.2 * s, 0, TAU);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = rgba(C.nucleus, 0.25);
    ctx.beginPath();
    ctx.arc(cx, cy, 3 * s, 0, TAU);
    ctx.fill();
  } else if (kind === 'mast_cell') {
    body(12.5 * s, 7, 0.06);
    gran(40, 10.5 * s, 1.1, C.granule, 0.8);
  } else if (kind === 'dendritic') {
    ctx.strokeStyle = rgba(C.edge);
    ctx.lineCap = 'round';
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.3;
      ctx.lineWidth = 4.4 * s;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(
        cx + Math.cos(a + 0.3) * 9 * s,
        cy + Math.sin(a + 0.3) * 9 * s,
        cx + Math.cos(a) * 18 * s,
        cy + Math.sin(a) * 18 * s,
      );
      ctx.stroke();
    }
    ctx.strokeStyle = rgba(C.fill);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.3;
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(
        cx + Math.cos(a + 0.3) * 9 * s,
        cy + Math.sin(a + 0.3) * 9 * s,
        cx + Math.cos(a) * 17 * s,
        cy + Math.sin(a) * 17 * s,
      );
      ctx.stroke();
    }
    body(8 * s, 9, 0.1);
    ctx.fillStyle = rgba(C.nucleus);
    ctx.beginPath();
    ctx.arc(cx, cy, 3.4 * s, 0, TAU);
    ctx.fill();
  } else if (kind === 'fibroblast') {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.35);
    ctx.fillStyle = rgba(C.fill);
    ctx.strokeStyle = rgba(C.edge);
    ctx.lineWidth = edgeW;
    ctx.beginPath();
    ctx.ellipse(0, 0, 17 * s, 5.5 * s, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = rgba(C.nucleus);
    ctx.beginPath();
    ctx.ellipse(0, 0, 6 * s, 2.2 * s, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  } else {
    // башни фаз 1–2 своих клеток ещё не имеют (T-2.29): белая клетка с ядром — не повод ронять кадр
    body(12.5 * s, 11, 0.06);
    ctx.fillStyle = rgba(C.nucleus);
    ctx.beginPath();
    ctx.arc(cx, cy, 4 * s, 0, TAU);
    ctx.fill();
  }
  return { canvas: cv, res: s };
}

/** Тип урона башни по её типу — для засечки площадки (D287). */
const TOWER_DMG: Record<string, 'kinetic' | 'oxidative' | 'enzymatic' | 'signal'> = {
  macrophage: 'kinetic',
  neutrophil: 'oxidative',
  complement: 'enzymatic',
  mast_cell: 'signal',
};

/**
 * Площадка союзника: светлое «расчищенное» пятно, кольцо роли «Союзник» и засечка цвета типа урона.
 *
 * @param pal палитра
 * @param kind тип башни без префикса
 * @param s плотность растра
 */
export function plinth(pal: Palette, kind: string, s: number): Tex {
  const C = cellTone(pal);
  const D = Math.ceil(56 * s);
  const cv = canvas(D, D);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  const cx = D / 2;
  const cy = D / 2;
  const g = ctx.createRadialGradient(cx, cy, 12 * s, cx, cy, 24 * s);
  g.addColorStop(0, rgba(C.plinth, 0.95));
  g.addColorStop(0.75, rgba(C.plinth, 0.85));
  g.addColorStop(1, rgba(C.plinth, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, 24 * s, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = rgba(pal.ally);
  ctx.lineWidth = 2.2 * s;
  ctx.beginPath();
  ctx.arc(cx, cy, 19 * s, 0, TAU);
  ctx.stroke();
  const dmg = TOWER_DMG[kind];
  if (dmg !== undefined) {
    ctx.strokeStyle = rgba(pal[dmg]);
    ctx.lineWidth = 4 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 19 * s, clk(-28), clk(28));
    ctx.stroke();
  }
  return { canvas: cv, res: s };
}

/** Состояние органа-ядра (D286). */
export type OrganState = 'healthy' | 'damaged' | 'critical';

/**
 * Состояние органа по доле HP в промилле и порогам `presentation.json` (D286).
 *
 * @param permille HP ядра к стартовому, промилле
 * @param damagedBelow здоровое — не меньше этого
 * @param criticalAtOrBelow критическое — не больше этого
 */
export function organState(permille: number, damagedBelow: number, criticalAtOrBelow: number): OrganState {
  if (permille <= criticalAtOrBelow) return 'critical';
  return permille >= damagedBelow ? 'healthy' : 'damaged';
}

/**
 * Орган-ядро по состоянию: здоровый, повреждённый, критический — разное тело, а не только затемнение.
 *
 * @param pal палитра
 * @param state состояние органа
 * @param s плотность растра
 */
export function organ(pal: Palette, state: OrganState, s: number): Tex & { R: number } {
  if (pal.living === undefined) throw new Error('bodies: у палитры нет тонов живого поля (living)');
  const O = pal.living.organ;
  const F = pal.living.field;
  const D = Math.ceil(80 * s);
  const cv = canvas(D, D);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  const cx = D / 2;
  const cy = D / 2;
  const R = 31 * s;
  const rng = rngFor('organ2', state);
  const crit = state === 'critical';
  const dam = state !== 'healthy';
  const base: Rgb = crit ? mixc(O.base, O.critical, 0.55) : rgb(O.base);
  // оболочка из сплющенных клеток ткани вокруг капсулы; у ворот (запад, куда входит сосуд) её нет
  for (let k = 0; k < 26; k++) {
    const a = (k / 26) * TAU + 0.06;
    if (Math.cos(a) < -0.86) continue;
    const rr = R + 4.2 * s;
    ctx.save();
    ctx.translate(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    ctx.rotate(a + Math.PI / 2);
    ctx.fillStyle = rgba(F.wall, 0.9);
    ctx.strokeStyle = rgba(F.membrane, 0.8);
    ctx.lineWidth = 0.9 * s;
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.6 * s, 2.4 * s, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = rgba(F.nucleus, 0.55);
    ctx.beginPath();
    ctx.ellipse(0, 0, 2 * s, 0.9 * s, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // капсула: у повреждённого — воспалённый ободок, у критического — рваная, тёмная
  ctx.fillStyle = rgba(crit ? O.necrosis : dam ? O.inflamed : O.rim);
  blob(ctx, cx, cy, R + (dam ? 1.5 * s : 0), 31, crit ? 0.1 : 0.05);
  ctx.fill();
  // паренхима — матовая, без блика: светлее к центру
  const gr = ctx.createRadialGradient(cx, cy, R * 0.15, cx, cy, R);
  const lob: Rgb = crit ? mixc(O.lobule, O.critical, 0.6) : rgb(O.lobule);
  gr.addColorStop(0, rgba(mixc(lob, base, 0.3)));
  gr.addColorStop(1, rgba(base));
  ctx.fillStyle = gr;
  blob(ctx, cx, cy, R - 3 * s, 31, 0.05);
  ctx.fill();
  // фолликулы: у повреждённого часть потемнела, у критического — большинство
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * TAU + rng() * 0.4;
    const d = R * (0.55 + rng() * 0.15);
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    const rr = (5 + rng() * 2.5) * s;
    const dead = crit ? k % 3 !== 0 : dam ? k % 3 === 0 : false;
    const c = dead ? O.necrosis : O.follicle;
    const g2 = ctx.createRadialGradient(x, y, 0, x, y, rr);
    g2.addColorStop(0, rgba(c, 0.95));
    g2.addColorStop(0.7, rgba(c, 0.7));
    g2.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g2;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, TAU);
    ctx.fill();
  }
  // сосуды ворот — спокойного лилового, не цвета опасности: красное на органе значит только урон
  ctx.strokeStyle = rgba(crit ? O.critical : O.follicle, 0.55);
  ctx.lineWidth = 1.5 * s;
  ctx.lineCap = 'round';
  for (let k = 0; k < 4; k++) {
    ctx.beginPath();
    ctx.moveTo(cx - R * 0.9, cy + (k - 1.5) * 4 * s);
    ctx.bezierCurveTo(
      cx - R * 0.4,
      cy + (k - 1.5) * 9 * s,
      cx,
      cy + (k - 1.5) * 3 * s,
      cx + R * 0.3,
      cy + (k - 1.5) * 10 * s,
    );
    ctx.stroke();
  }
  if (crit) {
    for (let k = 0; k < 5; k++) {
      const a = rng() * TAU;
      const d = R * 0.45 * rng();
      ctx.fillStyle = rgba(O.necrosis, 0.75);
      blob(ctx, cx + Math.cos(a) * d, cy + Math.sin(a) * d, (4 + rng() * 4) * s, 40 + k, 0.3);
      ctx.fill();
    }
  }
  return { canvas: cv, res: s, R: R / s };
}

/**
 * Эритроцит: двояковогнутый диск.
 *
 * @param pal палитра
 * @param s плотность растра
 */
export function rbc(pal: Palette, s: number): Tex {
  if (pal.living === undefined) throw new Error('bodies: у палитры нет тонов живого поля (living)');
  const B = pal.living.blood;
  const cv = canvas(Math.round(12 * s), Math.round(12 * s));
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  if (s !== 1) ctx.scale(cv.width / 12, cv.height / 12);
  const gr = ctx.createRadialGradient(6, 6, 0.5, 6, 6, 5);
  gr.addColorStop(0, rgba(B.rbcCenter));
  gr.addColorStop(0.55, rgba(B.rbcFill));
  gr.addColorStop(1, rgba(B.rbcEdge));
  ctx.fillStyle = gr;
  ctx.beginPath();
  ctx.arc(6, 6, 4.8, 0, TAU);
  ctx.fill();
  return { canvas: cv, res: cv.width / 12 };
}

/**
 * Тромбоцит: мелкий неровный диск с зернистым центром.
 *
 * @param pal палитра
 * @param s плотность растра
 */
export function platelet(pal: Palette, s: number): Tex {
  if (pal.living === undefined) throw new Error('bodies: у палитры нет тонов живого поля (living)');
  const B = pal.living.blood;
  const cv = canvas(Math.round(8 * s), Math.round(8 * s));
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  if (s !== 1) ctx.scale(cv.width / 8, cv.height / 8);
  ctx.fillStyle = rgba(B.plateletFill);
  ctx.strokeStyle = rgba(B.plateletEdge);
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  ctx.ellipse(4, 4, 3.2, 2.2, 0.4, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = rgba(B.plateletEdge, 0.8);
  for (const [dx, dy] of [
    [-0.8, -0.3],
    [0.7, 0.4],
    [0.1, -0.9],
  ]) {
    ctx.beginPath();
    ctx.arc(4 + dx, 4 + dy, 0.5, 0, TAU);
    ctx.fill();
  }
  return { canvas: cv, res: cv.width / 8 };
}

/**
 * Кольцо метки у мини-фенотипа «после»: сплошное тонкое кольцо и точки.
 *
 * @param color тон метки
 * @param r радиус тела
 * @param s плотность растра
 */
export function markerRing(color: number, r: number, s: number): Tex {
  const R = r + 9;
  const D = Math.ceil(2 * R) + 2;
  const P = Math.round(D * s);
  const cv = canvas(P, P);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  const c = D / 2;
  if (P !== D) ctx.scale(P / D, P / D);
  ctx.strokeStyle = rgba(color, 0.9);
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(c, c, r + 6.2, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = rgba(color);
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * TAU;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * (r + 8.2), c + Math.sin(a) * (r + 8.2), 1.05, 0, TAU);
    ctx.fill();
  }
  return { canvas: cv, res: P / D };
}

/**
 * Уголки рамки у выбранного врага: белые с тёмной подводкой (D288).
 *
 * @param pal палитра (тона интерфейса)
 * @param r радиус тела
 * @param s плотность растра
 */
export function reticle(pal: Palette, r: number, s: number): Tex {
  const ink = pal.iface?.ink ?? pal.ui;
  const white = pal.iface?.surface ?? pal.bg;
  const h = r + 7;
  const arm = 6;
  const D = Math.ceil(2 * (h + 4)) + 2;
  const P = Math.round(D * s);
  const cv = canvas(P, P);
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  const c = D / 2;
  ctx.scale(P / D, P / D);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, col] of [
    [5, rgba(ink, 0.85)],
    [2.4, rgba(white)],
  ] as const) {
    ctx.strokeStyle = col;
    ctx.lineWidth = w;
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const x = c + sx * h;
      const y = c + sy * h;
      ctx.beginPath();
      ctx.moveTo(x - sx * arm, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y - sy * arm);
      ctx.stroke();
    }
  }
  return { canvas: cv, res: P / D };
}

/** Габарит флажка носителя в единицах поля. */
export const PIN = { w: 14, h: 17 };

/**
 * Флажок над носителем изменения (D289): залитый — носитель поколения карточки, полый — прошлое поколение.
 *
 * @param pal палитра (тона интерфейса)
 * @param kind залитый или полый
 * @param s плотность растра
 */
export function pin(pal: Palette, kind: 'new' | 'old', s: number): Tex {
  const ink = pal.iface?.ink ?? pal.ui;
  const white = pal.iface?.surface ?? pal.bg;
  const cv = canvas(Math.round(PIN.w * s), Math.round(PIN.h * s));
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('bodies: нет контекста Canvas2D');
  ctx.scale(cv.width / PIN.w, cv.height / PIN.h);
  ctx.lineJoin = 'round';
  // капля остриём вниз: остриё — в (7, 16), голова — круг r 5,2 с центром (7, 6,4)
  ctx.beginPath();
  ctx.arc(7, 6.4, 5.2, Math.PI * 0.8, Math.PI * 0.2);
  ctx.lineTo(7, 16);
  ctx.closePath();
  ctx.fillStyle = kind === 'new' ? rgba(white) : rgba(white, 0.35);
  ctx.fill();
  ctx.strokeStyle = rgba(ink, 0.9);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  if (kind === 'new') {
    ctx.fillStyle = rgba(ink);
    ctx.beginPath();
    ctx.arc(7, 6.4, 1.8, 0, TAU);
    ctx.fill();
  } else {
    ctx.strokeStyle = rgba(white);
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(7, 6.4, 2.6, 0, TAU);
    ctx.stroke();
  }
  return { canvas: cv, res: cv.width / PIN.w };
}
