/**
 * Тела башен «Препарата»: вид E исследования «Башни и бой» с объёмом исследования «Объём башен»
 * (`docs/research/tower-combat`, `docs/research/tower-volume` на ветке `docs/art-directions-v2`).
 *
 * Состав по выбору владельца: макрофаг, нейтрофил и тучная — тело E и мягкий рельеф (вариант 1
 * объёма), комплемент — тело E и выраженный объём (вариант 2). Геометрия — E дословно: поле
 * расстояний макрофага, радиусы нейтрофила и тучной, субъединицы и стыковочный блок комплемента,
 * гранулы тучной. Свет — один и экранный (сверху слева): тени и блики — тенями Canvas2D в пикселях
 * канвы, а канва не вращается, поэтому свет не поворачивается вместе с башней.
 *
 * Отличие от исследования — в устройстве, а не в рисунке. Там тело перерисовывалось в канву на каждый
 * шаг дыхания и действия (12 раз в секунду на башню) и стоило около 10 мс кадра на 19 башнях. Здесь
 * канва рисуется один раз на покой (`paintTowerRest`), а дыхание и действия — деформация сетки поверх
 * неё (`MeshRig`): контур идёт за той же функцией радиуса, что у E (`rimOf`), органеллы — малым
 * полем смещений. Отросток макрофага и эффекты рисует `combat-fx.ts`, их основание стоит на этом же
 * контуре (`MeshRig.rimAt`).
 *
 * «Союзник неподвижен» — про место на карте (решение владельца, README исследования): тело дышит и
 * деформируется внутри своей канвы, центр, основание и дальность не меняются.
 */
import type { Palette } from '../palette';

const TAU = Math.PI * 2;

/** Тип башни без префикса. */
export type TowerKind = 'macrophage' | 'neutrophil' | 'complement' | 'mast_cell';

const KINDS: readonly string[] = ['macrophage', 'neutrophil', 'complement', 'mast_cell'];

/**
 * Тип башни по id контента: `tower:macrophage` → `macrophage`; чужой тип — `null`.
 *
 * @param id башня с префиксом
 */
export function towerKindOf(id: string): TowerKind | null {
  const k = id.slice(id.indexOf(':') + 1);
  return KINDS.includes(k) ? (k as TowerKind) : null;
}

/** Полупоперечник канвы тела, px поля: хватает на самую широкую форму с тенью прилегания. */
export const ART_HALF = 25;

/** Засечка типа воздействия на основании — тон палитры по типу урона башни. */
export const TOWER_DMG: Record<TowerKind, 'kinetic' | 'oxidative' | 'enzymatic' | 'signal'> = {
  macrophage: 'kinetic',
  neutrophil: 'oxidative',
  complement: 'enzymatic',
  mast_cell: 'signal',
};

/** Масштаб тела к контуру основания (E): тело крупнее кольца и читается раньше него. */
const SCALE: Record<TowerKind, number> = { macrophage: 1.0, neutrophil: 1.2, complement: 1.12, mast_cell: 1.1 };

/** Период дыхания, с; 0 — не дышит (комплемент — белковый комплекс, не клетка). */
export const BREATH_T: Record<TowerKind, number> = { macrophage: 6.3, neutrophil: 4.1, complement: 0, mast_cell: 7.4 };

/**
 * Доля движения тел на кадр: первый кадр — сразу в режим, смена режима «меньше движения» — плавно за
 * 0,4 с; в режиме доля стоит. Шаг к цели ограничен с обеих сторон: при доле, равной цели, сдвига нет —
 * иначе она качалась бы на шаг кадра, дыхание дрожало бы, а кадр зависел бы от чётности числа кадров.
 *
 * @param amp доля прошлого кадра (меньше 0 — кадра ещё не было)
 * @param want цель: 1 — движение, 0 — «меньше движения»
 * @param dt длина кадра, с (на паузе — 0)
 */
export function motionAmp(amp: number, want: number, dt: number): number {
  if (amp < 0) return want;
  const step = dt / 0.4;
  return amp + Math.max(-step, Math.min(step, want - amp));
}

/** Длительность действия тела по типу, с (у тучной действия нет: она не стреляет). */
export const ACT_LEN: Record<TowerKind, number> = { macrophage: 0.38, neutrophil: 0.2, complement: 0.3, mast_cell: 0 };

/** Объём по типу: 1 — мягкий рельеф, 2 — выраженный объём (выбор владельца по стенду объёма). */
export const DEPTH_OF: Record<TowerKind, Depth> = { macrophage: 1, neutrophil: 1, complement: 2, mast_cell: 1 };

/** Действие тела: экранный угол на цель, возраст, с, и сила (1 — показанная вспышка, меньше — спокойное). */
export interface Act {
  th: number;
  a: number;
  w: number;
}

/** Действие в системе тела: угол на цель относительно поворота. */
interface ActL {
  thL: number;
  a: number;
  w: number;
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const wrap = (d: number): number => {
  let x = d % TAU;
  if (x > Math.PI) x -= TAU;
  if (x < -Math.PI) x += TAU;
  return x;
};
/** Колокол по углу. */
const bell = (d: number, w: number): number => {
  const x = wrap(d) / w;
  return Math.exp(-x * x);
};

/** Огибающие действий E по возрасту, 0…1. */
export const ENV = {
  /** Макрофаг: отдача материала отростку 0–80 мс, возврат к 380 мс. */
  mac(a: number): number {
    if (a < 0 || a > 0.38) return 0;
    if (a < 0.08) return 0.3 + 0.7 * smooth(a / 0.08);
    if (a < 0.2) return 1 - 0.3 * ((a - 0.08) / 0.12);
    return 0.7 * (1 - smooth((a - 0.2) / 0.18));
  },
  /** Нейтрофил: один импульс — сжатие к цели 0–80 мс, возврат к 200 мс. */
  neut(a: number): number {
    if (a < 0 || a > 0.2) return 0;
    if (a < 0.08) return smooth(a / 0.08);
    return 1 - smooth((a - 0.08) / 0.12);
  },
  /** Комплемент: субъединицы рабочей стороны раздвигаются в миг выстрела, возврат к 300 мс. */
  comp(a: number): number {
    if (a < 0 || a > 0.3) return 0;
    if (a < 0.04) return 0.55 + 0.45 * smooth(a / 0.04);
    return 1 - smooth((a - 0.04) / 0.26);
  },
};

// ── силуэты E (система тела, до масштаба) ──

const sdEllipse = (x: number, y: number, cx: number, cy: number, rx: number, ry: number): number => {
  const px = (x - cx) / rx;
  const py = (y - cy) / ry;
  return (Math.hypot(px, py) - 1) * Math.min(rx, ry);
};
/** Конус со скруглёнными концами: радиус меняется от r0 к r1 вдоль отрезка. */
const sdRoundCone = (
  x: number,
  y: number,
  x0: number,
  y0: number,
  r0: number,
  x1: number,
  y1: number,
  r1: number,
): number => {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L2 = dx * dx + dy * dy || 1;
  const h = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / L2));
  return Math.hypot(x - x0 - dx * h, y - y0 - dy * h) - (r0 + (r1 - r0) * h);
};
/** Гладкий минимум: формы срастаются перехватом, а не углом. */
const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
};

/**
 * Макрофаг E — гладкое объединение тела, широкой уплощённой ламеллы к линии и двух выростов разной
 * длины с круглыми концами (поле расстояний). Рабочая сторона — по +x системы тела.
 */
function macField(x: number, y: number, br: number, acts: readonly ActL[]): number {
  const b = TAU * br;
  const eA = 0.7 * Math.sin(b + 2.1);
  const eB = 0.55 * Math.sin(b + 4.3);
  let d = sdEllipse(x, y, -1.2, 0.3, 9.4, 9.0);
  const ang = Math.atan2(y, x);
  const ruffle = 0.5 * Math.sin(8 * ang + 1.1 + 1.1 * Math.sin(b)) * bell(ang, 0.8);
  let lam = sdEllipse(x, y, 5.9, -0.3, 7.2, 11.8) + ruffle;
  for (const act of acts) {
    // сторона, отдавшая материал отростку, уплощается и чуть оседает; возвращаясь — чуть выпирает
    const c = ENV.mac(act.a) * act.w;
    const back = act.a > 0.2 ? 0.5 * act.w * Math.sin(Math.PI * smooth((act.a - 0.2) / 0.18)) : 0;
    const k = Math.max(0, Math.cos(ang - act.thL));
    const r = Math.hypot(x, y);
    lam += (2.3 * c - back) * k * k * Math.min(1, r / 12);
  }
  d = smin(d, lam, 4.2);
  d = smin(d, sdRoundCone(x, y, -3.4, -5.0, 4.4, -7.2 - 0.5 * eA, -12.6 - 0.9 * eA, 3.9), 3.6);
  d = smin(d, sdRoundCone(x, y, -5.2, 5.3, 3.5, -10.8 - 0.9 * eB, 9.0 + 0.4 * eB, 3.0), 3.2);
  return d;
}

/** Контур поля по нулевому уровню — марширующие квадраты, самый длинный замкнутый контур. */
function contour(f: (x: number, y: number) => number, half: number, step: number): [number, number][] {
  const n = Math.round((2 * half) / step);
  const v = new Float64Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) v[j * (n + 1) + i] = f(-half + i * step, -half + j * step);
  const at = (i: number, j: number): number => v[j * (n + 1) + i];
  const pt = new Map<string, [number, number]>();
  const edge = (i0: number, j0: number, i1: number, j1: number): string => {
    const key = i0 < i1 || (i0 === i1 && j0 < j1) ? `${i0},${j0},${i1},${j1}` : `${i1},${j1},${i0},${j0}`;
    if (!pt.has(key)) {
      const a = at(i0, j0);
      const b = at(i1, j1);
      const t = a / (a - b);
      pt.set(key, [-half + (i0 + (i1 - i0) * t) * step, -half + (j0 + (j1 - j0) * t) * step]);
    }
    return key;
  };
  const next = new Map<string, string>();
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const m =
        (at(i, j) < 0 ? 1 : 0) |
        (at(i + 1, j) < 0 ? 2 : 0) |
        (at(i + 1, j + 1) < 0 ? 4 : 0) |
        (at(i, j + 1) < 0 ? 8 : 0);
      if (m === 0 || m === 15) continue;
      const T = (): string => edge(i, j, i + 1, j);
      const R = (): string => edge(i + 1, j, i + 1, j + 1);
      const B = (): string => edge(i, j + 1, i + 1, j + 1);
      const L = (): string => edge(i, j, i, j + 1);
      // обход против часовой стрелки: внутри — слева
      const segs: [() => string, () => string][] = [];
      switch (m) {
        case 1:
          segs.push([T, L]);
          break;
        case 2:
          segs.push([R, T]);
          break;
        case 3:
          segs.push([R, L]);
          break;
        case 4:
          segs.push([B, R]);
          break;
        case 5:
          segs.push([T, L], [B, R]);
          break;
        case 6:
          segs.push([B, T]);
          break;
        case 7:
          segs.push([B, L]);
          break;
        case 8:
          segs.push([L, B]);
          break;
        case 9:
          segs.push([T, B]);
          break;
        case 10:
          segs.push([R, T], [L, B]);
          break;
        case 11:
          segs.push([R, B]);
          break;
        case 12:
          segs.push([L, R]);
          break;
        case 13:
          segs.push([T, R]);
          break;
        case 14:
          segs.push([L, T]);
          break;
        default:
          break;
      }
      for (const [p, q] of segs) next.set(p(), q());
    }
  let best: [number, number][] = [];
  const used = new Set<string>();
  for (const k0 of next.keys()) {
    if (used.has(k0)) continue;
    const loop: [number, number][] = [];
    let k: string | undefined = k0;
    while (k !== undefined && !used.has(k)) {
      used.add(k);
      const p = pt.get(k);
      if (p !== undefined) loop.push(p);
      k = next.get(k);
    }
    if (loop.length > best.length) best = loop;
  }
  return best;
}

/** Радиус контура макрофага в угле системы тела: первый выход луча из тела. */
function macRim(t: number, br: number, acts: readonly ActL[]): number {
  const c = Math.cos(t);
  const s = Math.sin(t);
  let r = 4;
  while (r < 24 && macField(c * r, s * r, br, acts) < 0) r += 0.25;
  let lo = r - 0.25;
  let hi = r;
  for (let i = 0; i < 6; i++) {
    const m = (lo + hi) / 2;
    if (macField(c * m, s * m, br, acts) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

function neutRadius(t: number, br: number, acts: readonly ActL[]): number {
  const b = TAU * br;
  let r = 11.9 + 0.5 * Math.sin(6 * t + 0.7) + 0.35 * Math.sin(9 * t + 2.1) + 0.32 * Math.cos(2 * t + 0.4);
  // рябь края бежит по кругу — живой край, не пульс масштаба
  r += 0.28 * Math.sin(11 * t - b + 0.6);
  for (const act of acts) {
    const p = ENV.neut(act.a) * act.w;
    r -= 1.5 * p * bell(t - act.thL, 0.75);
    r += 0.6 * p * bell(t - act.thL - Math.PI, 0.9);
  }
  return r;
}

function mastRadius(t: number, br: number): number {
  const a = 15.6;
  const bb = 10.5;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const b = TAU * br;
  return (
    (a * bb) / Math.sqrt(bb * bb * c * c + a * a * s * s) +
    0.4 * Math.sin(3 * t + 1) +
    0.28 * Math.sin(5 * t + 2.2) +
    0.3 * Math.sin(4 * t - b)
  );
}

/** Детерминированный ГСЧ формы (mulberry32): геометрия одна и та же в каждом запуске. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Комплемент E: незамкнутое кольцо субъединиц (дуга ~300°) и в разрыве — отдельный тёмный
 * стыковочный блок без радиальных швов. Так собирается мембраноатакующий комплекс: блок, к которому
 * полимеризуются субъединицы поры. Силуэт теряет центральную симметрию шайбы и цветка.
 */
const DOCK_A = Math.PI + 0.75;
const DOCK_W = 0.62;
const COMP_SEG: { a: number; w: number; ro: number; tone: number }[] = (() => {
  const out: { a: number; w: number; ro: number; tone: number }[] = [];
  const N = 10;
  const R = rng(0xc0e3);
  const shares: number[] = [];
  for (let i = 0; i < N; i++) shares.push(0.82 + 0.36 * R());
  const sum = shares.reduce((a, b) => a + b, 0);
  const span0 = TAU - 2 * DOCK_W;
  let at = DOCK_A + DOCK_W;
  for (let i = 0; i < N; i++) {
    const span = (shares[i] / sum) * span0;
    out.push({ a: at + span / 2, w: span / 2 - 0.012, ro: 10.8 + 2.0 * R(), tone: R() });
    at += span;
  }
  return out;
})();

/** Внутренний радиус просвета комплемента. */
const COMP_RI = 5.3;
/** Сдвиг просвета от стыковочного блока: стенка у блока толще, напротив — тоньше. */
const LUMEN_OFF = 2.1;
const LUMEN_X = -Math.cos(DOCK_A) * LUMEN_OFF;
const LUMEN_Y = -Math.sin(DOCK_A) * LUMEN_OFF;

/** Расстояние от центра тела до края сдвинутого просвета по лучу `t`. */
function lumenR(t: number, ri: number): number {
  const d = Math.cos(t) * LUMEN_X + Math.sin(t) * LUMEN_Y;
  return d + Math.sqrt(Math.max(0, d * d - LUMEN_OFF * LUMEN_OFF + ri * ri));
}

/** Внешний радиус стыковочного блока в угле `t` (0 — вне блока): округлая глыба. */
function dockR(t: number): number {
  const u = wrap(t - DOCK_A) / (DOCK_W + 0.12);
  if (Math.abs(u) >= 1) return 0;
  return 14.6 * Math.pow(1 - u ** 4, 0.35);
}

function compRadius(t: number): number {
  const d = dockR(t);
  for (const s of COMP_SEG) if (Math.abs(wrap(t - s.a)) <= s.w + 0.02) return Math.max(s.ro, d);
  return Math.max(d, 11);
}

/** Толчок субъединиц комплемента к цели в угле `t`, px системы тела (E: `pushOf`). */
function compPush(t: number, acts: readonly ActL[]): number {
  let p = 0;
  for (const act of acts) p += 1.5 * ENV.comp(act.a) * act.w * bell(t - act.thL, 0.75);
  return p;
}

/** Раскрытие просвета комплемента действием, 0…1. */
function compOpen(acts: readonly ActL[]): number {
  let m = 0;
  for (const act of acts) m = Math.max(m, ENV.comp(act.a) * act.w);
  return m;
}

/** Радиус контура тела в угле системы тела (до масштаба): дыхание `br` (0…1) и действия. */
function radiusOf(kind: TowerKind, t: number, br: number, acts: readonly ActL[]): number {
  if (kind === 'macrophage') return macRim(t, br, acts);
  if (kind === 'neutrophil') return neutRadius(t, br, acts);
  if (kind === 'mast_cell') return mastRadius(t, br);
  return compRadius(t) + compPush(t, acts);
}

/**
 * Гранулы тучной E: группами по плотности (три области гуще), мелких меньше, над ядром — нет: ядро
 * читается своим местом, клетка остаётся цельной.
 */
const MAST_GRAN: { x: number; y: number; r: number; ph: number }[] = (() => {
  const R = rng(0x3a61);
  const out: { x: number; y: number; r: number; ph: number }[] = [];
  const a = 13.2;
  const b = 8.6;
  const dens = [
    [-8.2, -2.0, 4.8],
    [6.8, -3.4, 5.2],
    [5.2, 4.2, 4.6],
  ];
  let guard = 0;
  while (out.length < 50 && guard++ < 6000) {
    const x = (R() * 2 - 1) * a;
    const y = (R() * 2 - 1) * b;
    if ((x / a) ** 2 + (y / b) ** 2 > 1) continue;
    const nx0 = x + 1.6;
    const ny0 = y - 0.7;
    const nu = nx0 * Math.cos(0.22) + ny0 * Math.sin(0.22);
    const nv = -nx0 * Math.sin(0.22) + ny0 * Math.cos(0.22);
    if ((nu / 6.8) ** 2 + (nv / 5.4) ** 2 < 1) continue;
    const w = Math.max(...dens.map(([cx, cy, rr]) => Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (rr * rr))));
    if (R() > 0.25 + 0.75 * w) continue;
    const r = 0.9 + 0.6 * R() ** 1.2;
    if (out.some((g) => Math.hypot(g.x - x, g.y - y) < g.r + r + 0.3)) continue;
    out.push({ x, y, r, ph: R() * TAU });
  }
  return out;
})();

// ── свет и объём ──

/** Направление к свету в экранной системе (сверху слева) — общее для всех башен; канва не вращается. */
export const LIGHT: readonly [number, number] = [-0.633, -0.774];

/** Вариант объёма: 1 — мягкий рельеф, 2 — выраженный объём. */
export type Depth = 1 | 2;

/** Сила приёмов по варианту — числа стенда объёма. */
const DEPTH: Record<
  Depth,
  {
    form: number;
    edgeDark: number;
    edgeLit: number;
    contact: [number, number, number];
    occl: number;
    veil: number;
    lumen: number;
    seams: number;
    gloss: number;
  }
> = {
  1: {
    form: 0.55,
    edgeDark: 0.16,
    edgeLit: 0.26,
    contact: [0.16, 1.5, 0.6],
    occl: 0.12,
    veil: 0.1,
    lumen: 0.65,
    seams: 0.4,
    gloss: 0.32,
  },
  2: {
    form: 1.6,
    edgeDark: 0.44,
    edgeLit: 0.5,
    contact: [0.3, 2.4, 1.4],
    occl: 0.42,
    veil: 0.2,
    lumen: 1.3,
    seams: 1,
    gloss: 0.16,
  },
};

type Rgb = [number, number, number];
const rgb = (c: number): Rgb => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const mix = (a: number, b: number, k: number): Rgb => {
  const p = rgb(a);
  const q = rgb(b);
  return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k];
};
const mixR = (p: Rgb, q: Rgb, k: number): Rgb => [
  p[0] + (q[0] - p[0]) * k,
  p[1] + (q[1] - p[1]) * k,
  p[2] + (q[2] - p[2]) * k,
];
const css = (c: Rgb | number, alpha = 1): string => {
  const [r, g, b] = typeof c === 'number' ? rgb(c) : c;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${alpha})`;
};

/** Путь по точкам контура: гладкий (квадратичные кривые через середины). */
function path2Of(pts: [number, number][]): Path2D {
  const p = new Path2D();
  const n = pts.length;
  if (n < 3) return p;
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  p.moveTo(m0[0], m0[1]);
  for (let i = 0; i < n; i++) {
    const q = pts[i];
    const m = mid(q, pts[(i + 1) % n]);
    p.quadraticCurveTo(q[0], q[1], m[0], m[1]);
  }
  p.closePath();
  return p;
}

/** Полярный контур — сплайном через точки. */
function polar2(f: (t: number) => number, n = 90): Path2D {
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU;
    const r = f(t);
    pts.push([Math.cos(t) * r, Math.sin(t) * r]);
  }
  const p = new Path2D();
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    if (i === 0) p.moveTo(p1[0], p1[1]);
    p.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    );
  }
  p.closePath();
  return p;
}

/**
 * Внутренний край формы: дополнение формы отбрасывает тень внутрь — со сдвигом к свету это
 * затенение стороны от света (толщина края), от света — освещённая кромка. Сдвиг и размытие — в
 * пикселях поля, переводятся в пиксели канвы: не зависят от поворота тела.
 */
function innerEdge(
  ctx: CanvasRenderingContext2D,
  shape: Path2D,
  K: number,
  color: string,
  blur: number,
  dx: number,
  dy: number,
): void {
  ctx.save();
  ctx.clip(shape, 'evenodd');
  const out = new Path2D();
  out.rect(-30, -30, 60, 60);
  out.addPath(shape);
  ctx.shadowColor = color;
  ctx.shadowBlur = blur * K;
  ctx.shadowOffsetX = dx * K;
  ctx.shadowOffsetY = dy * K;
  ctx.fillStyle = '#000';
  ctx.fill(out, 'evenodd');
  ctx.restore();
}

/**
 * Тень прилегания: тень формы на ткань — вплотную, узкая, со стороны от света. Сама форма рисуется
 * далеко за канвой, на место ложится только её тень: тело не подкрашивается, и просвет комплемента
 * остаётся сквозным — тень кольца падает в него на подложку.
 */
function contactShadow(
  ctx: CanvasRenderingContext2D,
  shape: Path2D,
  K: number,
  color: Rgb,
  d: Depth,
  fill: CanvasFillRule = 'nonzero',
): void {
  const [a, blur, off] = DEPTH[d].contact;
  const FAR = 4000;
  ctx.save();
  const m = ctx.getTransform();
  ctx.setTransform(m.a, m.b, m.c, m.d, m.e + FAR, m.f);
  ctx.shadowColor = css(color, a);
  ctx.shadowBlur = blur * K;
  ctx.shadowOffsetX = -FAR - LIGHT[0] * off * K;
  ctx.shadowOffsetY = -LIGHT[1] * off * K;
  ctx.fillStyle = '#000';
  ctx.fill(shape, fill);
  ctx.restore();
}

/** Градиент органеллы со светом к экранному источнику: светлее сторона к свету, без блестящей точки. */
function lit(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  L: readonly [number, number],
  c0: Rgb,
  c1: Rgb,
): CanvasGradient {
  const g = ctx.createRadialGradient(x + L[0] * r * 0.4, y + L[1] * r * 0.4, r * 0.15, x, y, r * 1.05);
  g.addColorStop(0, css(c0));
  g.addColorStop(1, css(c1));
  return g;
}

/** Тень под органеллой (глубина внутри клетки): в экранной системе, мягкая. */
function underShadow(ctx: CanvasRenderingContext2D, K: number, color: Rgb, alpha: number, draw: () => void): void {
  if (alpha <= 0) return;
  ctx.save();
  ctx.shadowColor = css(color, alpha);
  ctx.shadowBlur = 1.8 * K;
  ctx.shadowOffsetX = -LIGHT[0] * 0.8 * K;
  ctx.shadowOffsetY = -LIGHT[1] * 0.8 * K;
  draw();
  ctx.restore();
}

/** Нарисованное тело: канва и её плотность. */
export interface TowerTex {
  canvas: HTMLCanvasElement;
  res: number;
}

/**
 * Тело башни в покое: геометрия E, объём своего варианта (`DEPTH_OF`). Центр канвы — центр башни,
 * сторона — `2·ART_HALF` px поля. Тело повёрнуто на `face`, канва — нет: свет экранный.
 *
 * @param pal палитра
 * @param kind тип
 * @param K плотность растра
 * @param face поворот рабочей стороны, рад
 * @param cv канва (по умолчанию — новая)
 */
export function paintTowerRest(
  pal: Palette,
  kind: TowerKind,
  K: number,
  face: number,
  cv: HTMLCanvasElement = document.createElement('canvas'),
): TowerTex {
  const living = pal.living;
  if (living === undefined) throw new Error('tower-art: у палитры нет тонов живого поля');
  const C = living.cell;
  const shade = living.field.shade;
  const depth = DEPTH_OF[kind];
  const P = DEPTH[depth];
  const D = Math.ceil(2 * ART_HALF * K);
  if (cv.width !== D || cv.height !== D) {
    cv.width = D;
    cv.height = D;
  }
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('tower-art: нет контекста Canvas2D');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, D, D);
  ctx.setTransform(K, 0, 0, K, D / 2, D / 2);
  // свет в системе тела (для градиентов внутри тела); тени канвы — в экранной системе
  const Lb: [number, number] = [
    Math.cos(-face) * LIGHT[0] - Math.sin(-face) * LIGHT[1],
    Math.sin(-face) * LIGHT[0] + Math.cos(-face) * LIGHT[1],
  ];
  const lx = Lb[0] * 7.1;
  const ly = Lb[1] * 7.1;
  ctx.rotate(face);
  ctx.scale(SCALE[kind], SCALE[kind]);
  const Ks = K * SCALE[kind];
  if (kind === 'complement') {
    paintComplement(ctx, pal, lx, ly, Ks, depth);
    return { canvas: cv, res: K };
  }
  const f = (t: number): number => radiusOf(kind, t, 0, []);
  const macPts = kind === 'macrophage' ? contour((x, y) => macField(x, y, 0, []), 22, 0.7) : null;
  const shape = macPts !== null ? path2Of(macPts) : polar2(f);
  // 1. прилегание к ткани
  contactShadow(ctx, shape, Ks, rgb(shade), depth);
  // 2. тело: заливка как у E
  const g = ctx.createRadialGradient(lx, ly, 1, lx * 0.4, ly * 0.4, 18);
  g.addColorStop(0, css(C.fill));
  g.addColorStop(0.55, css(mix(C.fill, C.nucleus, 0.035)));
  g.addColorStop(1, css(mix(C.fill, C.nucleus, 0.13)));
  ctx.fillStyle = g;
  ctx.fill(shape);
  // 3. органеллы — со светом в экранной системе
  ctx.save();
  ctx.clip(shape);
  if (kind === 'macrophage') paintMacrophage(ctx, pal, macPts ?? [], Lb, Ks, depth);
  else if (kind === 'neutrophil') paintNeutrophil(ctx, pal, Lb, Ks, depth);
  else paintMast(ctx, pal, Lb, Ks, depth);
  ctx.restore();
  // 4. вуаль цитоплазмы у края: органеллы — внутри клетки
  if (P.veil > 0) {
    ctx.save();
    ctx.clip(shape);
    const vg = ctx.createRadialGradient(0, 0, 6, 0, 0, 17);
    vg.addColorStop(0, css(C.fill, 0));
    vg.addColorStop(1, css(C.fill, P.veil));
    ctx.fillStyle = vg;
    ctx.fill(shape);
    ctx.restore();
  }
  // 5. форма: мягкий свет к источнику и тень от него — поверх органелл
  {
    ctx.save();
    ctx.clip(shape);
    const fg = ctx.createRadialGradient(lx, ly, 0.5, lx * 0.2, ly * 0.2, 19);
    fg.addColorStop(0, css(0xffffff, 0.2 * P.form));
    fg.addColorStop(0.45, css(0xffffff, 0));
    fg.addColorStop(0.75, css(shade, 0.04 * P.form));
    fg.addColorStop(1, css(shade, 0.16 * P.form));
    ctx.fillStyle = fg;
    ctx.fill(shape);
    ctx.restore();
  }
  // 6. мембрана: светлая полоса внутри края, толщина — внутренней тенью и кромкой света
  ctx.save();
  ctx.clip(shape);
  ctx.strokeStyle = css(mix(C.fill, C.edge, 0.22), 0.4);
  ctx.lineWidth = (2 * 2.2) / SCALE[kind] + 2.2;
  ctx.stroke(shape);
  ctx.restore();
  innerEdge(ctx, shape, Ks, css(mix(C.nucleus, shade, 0.4), P.edgeDark), 2.2, LIGHT[0] * 1.6, LIGHT[1] * 1.6);
  innerEdge(ctx, shape, Ks, css(0xffffff, P.edgeLit), 1.6, -LIGHT[0] * 1.2, -LIGHT[1] * 1.2);
  // 7. край «Союзника» в E — тонкий и чуть приглушённый: тело не теряется на ткани, обводка не спорит
  ctx.strokeStyle = css(mix(C.edge, C.nucleus, 0.18), 0.9);
  ctx.lineWidth = 1.6 / SCALE[kind];
  ctx.lineJoin = 'round';
  ctx.stroke(shape);
  return { canvas: cv, res: K };
}

/** Макрофаг: ламелла, вакуоли и бобовидное ядро E, свет экранный. */
function paintMacrophage(
  ctx: CanvasRenderingContext2D,
  pal: Palette,
  pts: [number, number][],
  Lb: [number, number],
  K: number,
  d: Depth,
): void {
  const C = pal.living!.cell;
  const shade = rgb(pal.living!.field.shade);
  const P = DEPTH[d];
  // ламелла: тонкая прозрачная кайма у рабочего края — плоская, без объёма
  ctx.save();
  const lp = path2Of(pts);
  ctx.clip(lp);
  const lg = ctx.createLinearGradient(1, 0, 12, 0);
  lg.addColorStop(0, css(mix(C.fill, C.vacuole, 0.6), 0));
  lg.addColorStop(1, css(mix(C.fill, C.vacuole, 0.6), 0.6));
  ctx.strokeStyle = lg;
  ctx.lineWidth = 6.5;
  ctx.stroke(lp);
  ctx.restore();
  // вакуоли: край к свету чуть темнее (вогнутость), без блестящей точки
  for (const [x, y, r] of [
    [4.2, -2.6, 2.3],
    [3.0, 3.6, 1.6],
    [-5.6, -6.2, 1.5],
    [0.4, -5.6, 1.15],
    [-7.4, 6.4, 1.1],
  ] as const) {
    const g = ctx.createRadialGradient(x - Lb[0] * r * 0.35, y - Lb[1] * r * 0.35, r * 0.2, x, y, r);
    g.addColorStop(0, css(mix(C.vacuole, C.fill, 0.55)));
    g.addColorStop(1, css(mixR(rgb(C.vacuole), shade, 0.06 * P.form)));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = css(C.nucleus, 0.3);
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
  ctx.save();
  ctx.translate(-3.6, 1.2);
  const rot = 0.9;
  ctx.rotate(rot);
  const bean = (t: number): [number, number] => {
    const pinch = 1.8 * bell(t, 0.6);
    return [Math.cos(t) * 5.0 - pinch, Math.sin(t) * 3.4];
  };
  const np = new Path2D();
  for (let i = 0; i <= 48; i++) {
    const [x, y] = bean((i / 48) * TAU);
    if (i === 0) np.moveTo(x, y);
    else np.lineTo(x, y);
  }
  np.closePath();
  const Ln: [number, number] = [
    Math.cos(-rot) * Lb[0] - Math.sin(-rot) * Lb[1],
    Math.sin(-rot) * Lb[0] + Math.cos(-rot) * Lb[1],
  ];
  underShadow(ctx, K, shade, P.occl, () => {
    ctx.fillStyle = css(C.nucleus);
    ctx.fill(np);
  });
  ctx.fillStyle = lit(ctx, 0, 0, 5.2, Ln, mix(C.nucleus, C.fill, 0.24), rgb(C.nucleus));
  ctx.fill(np);
  ctx.strokeStyle = css(mix(C.nucleus, 0x000000, 0.25), 0.5);
  ctx.lineWidth = 0.6;
  ctx.stroke(np);
  ctx.restore();
}

/** Нейтрофил: дольчатое ядро одной массой (доли и перемычки одного тона, один свет), гранулы без блеска. */
function paintNeutrophil(ctx: CanvasRenderingContext2D, pal: Palette, Lb: [number, number], K: number, d: Depth): void {
  const C = pal.living!.cell;
  const shade = rgb(pal.living!.field.shade);
  const P = DEPTH[d];
  const R = rng(0x4e75);
  for (const [gx, gy] of [
    [-1.2, 6.2],
    [5.6, 5.0],
    [-6.6, -4.2],
    [4.6, -6.0],
  ] as const) {
    for (let k = 0; k < 6; k++) {
      const a = R() * TAU;
      const dd = 0.6 + R() * 1.9;
      ctx.fillStyle = css(mix(C.granule, C.fill, 0.25), 0.45 + 0.15 * R());
      ctx.beginPath();
      ctx.arc(gx + Math.cos(a) * dd, gy + Math.sin(a) * dd, 0.7 + R() * 0.3, 0, TAU);
      ctx.fill();
    }
  }
  const lobes: [number, number, number][] = [
    [-4.9, 1.9, 3.0],
    [0.0, -2.4, 3.3],
    [5.2, 0.4, 2.8],
  ];
  const mass = new Path2D();
  for (const [x, y, r] of lobes) {
    mass.moveTo(x + r, y);
    mass.ellipse(x, y, r, r * 0.86, 0.5, 0, TAU);
  }
  const body = mix(C.nucleus, C.fill, 0.06);
  underShadow(ctx, K, shade, P.occl, () => {
    ctx.fillStyle = css(body);
    ctx.fill(mass);
  });
  ctx.strokeStyle = css(body);
  ctx.lineWidth = 2.2 + 0.4 * d;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(lobes[0][0], lobes[0][1]);
  ctx.quadraticCurveTo(-3.0, -1.6, lobes[1][0], lobes[1][1]);
  ctx.quadraticCurveTo(3.2, -2.4, lobes[2][0], lobes[2][1]);
  ctx.stroke();
  ctx.fillStyle = css(body);
  ctx.fill(mass);
  for (const [x, y, r] of lobes) {
    const lg = ctx.createRadialGradient(x + Lb[0] * r * 0.38, y + Lb[1] * r * 0.38, 0.3, x, y, r);
    lg.addColorStop(0, css(mix(C.nucleus, C.fill, 0.22)));
    lg.addColorStop(1, css(mixR(rgb(C.nucleus), shade, 0.08 * P.form)));
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.86, 0.5, 0, TAU);
    ctx.fill();
  }
  // сквозь цитоплазму: лёгкая вуаль — ядро внутри клетки, а не наклеено
  ctx.fillStyle = css(C.fill, 0.04 + 0.3 * P.veil);
  ctx.fill(mass);
}

/**
 * Тучная: своё ядро и группы гранул; объём — у групп (мягкая тень плотности под группой), у гранул —
 * слабый свет к источнику без блестящей точки: клетка → ядро → группы, а не россыпь бусин.
 */
function paintMast(ctx: CanvasRenderingContext2D, pal: Palette, Lb: [number, number], K: number, d: Depth): void {
  const C = pal.living!.cell;
  const shade = rgb(pal.living!.field.shade);
  const P = DEPTH[d];
  for (const [cx, cy, rr] of [
    [-8.2, -2.0, 4.8],
    [6.8, -3.4, 5.2],
    [5.2, 4.2, 4.6],
  ] as const) {
    // смещение от света — в системе тела: иначе пятно поворачивалось бы вместе с башней
    const g = ctx.createRadialGradient(cx - Lb[0] * 0.8, cy - Lb[1] * 0.8, 0.5, cx, cy, rr * 1.2);
    g.addColorStop(0, css(mix(C.granule, C.fill, 0.7), 0.16 * P.form));
    g.addColorStop(1, css(mix(C.granule, C.fill, 0.7), 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, rr * 1.2, 0, TAU);
    ctx.fill();
  }
  ctx.save();
  ctx.translate(-1.6, 0.7);
  ctx.rotate(0.22);
  const Ln: [number, number] = [
    Math.cos(-0.22) * Lb[0] - Math.sin(-0.22) * Lb[1],
    Math.sin(-0.22) * Lb[0] + Math.cos(-0.22) * Lb[1],
  ];
  const np = new Path2D();
  np.ellipse(0, 0, 5.0, 3.7, 0, 0, TAU);
  underShadow(ctx, K, shade, P.occl, () => {
    ctx.fillStyle = css(mix(C.nucleus, C.fill, 0.62));
    ctx.fill(np);
  });
  ctx.fillStyle = lit(ctx, 0, 0, 5, Ln, mix(C.nucleus, C.fill, 0.7), mix(C.nucleus, C.fill, 0.52));
  ctx.fill(np);
  ctx.strokeStyle = css(mix(C.nucleus, C.fill, 0.05), 0.85);
  ctx.lineWidth = 1.05;
  ctx.stroke(np);
  const R = rng(0x77a1);
  for (let i = 0; i < 9; i++) {
    const a = R() * TAU;
    const dd = 1.2 + R() * 2.4;
    ctx.fillStyle = css(mix(C.nucleus, C.fill, 0.4), 0.55);
    ctx.beginPath();
    ctx.arc(Math.cos(a) * dd * 1.2, Math.sin(a) * dd * 0.8, 0.45 + 0.25 * R(), 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = css(C.nucleus, 0.75);
  ctx.beginPath();
  ctx.arc(0.9, -0.6, 0.95, 0, TAU);
  ctx.fill();
  ctx.restore();
  for (const g of MAST_GRAN) {
    ctx.fillStyle = css(C.granule, 0.86);
    ctx.beginPath();
    ctx.arc(g.x, g.y, g.r, 0, TAU);
    ctx.fill();
    ctx.fillStyle = css(mix(C.granule, C.fill, 0.5), P.gloss);
    ctx.beginPath();
    ctx.arc(g.x + Lb[0] * g.r * 0.32, g.y + Lb[1] * g.r * 0.32, g.r * 0.45, 0, TAU);
    ctx.fill();
  }
}

/**
 * Комплемент: дуга субъединиц, стыковочный блок и сквозной просвет — геометрия E. Объём: тень ближней
 * (к свету) стенки в просвете — полупрозрачная, подложка видна; освещённая дальняя стенка — полоса;
 * у выраженного объёма — швы бороздками, верх субъединиц светлее к свету, блок темнее и глубже.
 */
function paintComplement(
  ctx: CanvasRenderingContext2D,
  pal: Palette,
  lx: number,
  ly: number,
  K: number,
  d: Depth,
): void {
  const C = pal.living!.cell;
  const shade = rgb(pal.living!.field.shade);
  const P = DEPTH[d];
  const Ri = COMP_RI;
  const squash = (t: number): number => 1 - 0.06 * Math.cos(2 * (t - 0.6));
  const endR = (s: (typeof COMP_SEG)[number], t: number): number => {
    const corner = 0.9;
    const edge = (s.w - Math.abs(wrap(t - s.a))) * s.ro;
    const round =
      edge < corner ? corner - Math.sqrt(Math.max(0, corner * corner - (corner - Math.max(0, edge)) ** 2)) : 0;
    return s.ro - round;
  };
  const segOf = (t: number): (typeof COMP_SEG)[number] | null => {
    for (const s of COMP_SEG) if (Math.abs(wrap(t - s.a)) <= s.w + 0.012) return s;
    return null;
  };
  const outerRaw = (t: number): number => {
    const g = segOf(t);
    return Math.max(g === null ? 0 : endR(g, t), dockR(t)) * squash(t);
  };
  const outer = (t: number): number => (outerRaw(t - 0.035) + outerRaw(t) + outerRaw(t + 0.035)) / 3;
  const lightA = Math.atan2(ly, lx);
  // силуэт кольца: внешний контур и просвет (чётно-нечётно) — просвет остаётся дырой
  const ring = new Path2D();
  {
    const N = 240;
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * TAU;
      const r = outer(t);
      if (i === 0) ring.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      else ring.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    ring.closePath();
    ring.moveTo(LUMEN_X + Ri, LUMEN_Y);
    ring.arc(LUMEN_X, LUMEN_Y, Ri, 0, TAU, true);
    ring.closePath();
  }
  // 1. прилегание: тень кольца на ткань — и сквозь просвет на подложку
  contactShadow(ctx, ring, K, shade, d, 'evenodd');
  // 2. стыковочный блок: тёмная округлая глыба одной массой, без швов
  {
    const dock = new Path2D();
    const a0 = DOCK_A - DOCK_W - 0.12;
    const a1 = DOCK_A + DOCK_W + 0.12;
    for (let q = 0; q <= 30; q++) {
      const t = a0 + ((a1 - a0) * q) / 30;
      const r = Math.max(dockR(t), lumenR(t, Ri) + 1) * squash(t);
      if (q === 0) dock.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      else dock.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    for (let q = 30; q >= 0; q--) {
      const t = a0 + ((a1 - a0) * q) / 30;
      dock.lineTo(Math.cos(t) * (lumenR(t, Ri) + 0.3), Math.sin(t) * (lumenR(t, Ri) + 0.3));
    }
    dock.closePath();
    const dg = ctx.createRadialGradient(
      Math.cos(DOCK_A) * 10 + lx * 0.4,
      Math.sin(DOCK_A) * 10 + ly * 0.4,
      1,
      Math.cos(DOCK_A) * 10,
      Math.sin(DOCK_A) * 10,
      9,
    );
    dg.addColorStop(0, css(mix(C.protein, C.nucleus, 0.4)));
    dg.addColorStop(1, css(mixR(mix(C.protein, C.nucleus, 0.62), shade, 0.1 * P.form)));
    ctx.fillStyle = dg;
    ctx.fill(dock);
    // бугристость блока: несколько неглубоких складок — белок, а не гладкая заливка
    ctx.strokeStyle = css(mix(C.nucleus, C.protein, 0.3), 0.35);
    ctx.lineWidth = 0.7;
    for (const off of [-0.35, 0.05, 0.4]) {
      const t = DOCK_A + off;
      ctx.beginPath();
      ctx.arc(Math.cos(t) * 10.5, Math.sin(t) * 10.5, 2.4, t + 1.9, t + 4.3);
      ctx.stroke();
    }
  }
  // 3. субъединицы: гранёный верх — тон от поворота грани к свету, а не трубка
  COMP_SEG.forEach((s, idx) => {
    const n = 12;
    const sp = new Path2D();
    for (let q = 0; q <= n; q++) {
      const t = s.a - s.w + (2 * s.w * q) / n;
      const r = endR(s, t) * squash(t);
      if (q === 0) sp.moveTo(Math.cos(t) * (lumenR(t, Ri) + 0.2), Math.sin(t) * (lumenR(t, Ri) + 0.2));
      sp.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    for (let q = n; q >= 0; q--) {
      const t = s.a - s.w + (2 * s.w * q) / n;
      sp.lineTo(Math.cos(t) * (lumenR(t, Ri) + 0.2), Math.sin(t) * (lumenR(t, Ri) + 0.2));
    }
    sp.closePath();
    const base = mix(C.protein, C.nucleus, 0.1 + 0.08 * s.tone + (idx % 2 === 0 ? 0.07 : 0));
    const litK = 0.5 + 0.5 * Math.cos(s.a - lightA);
    const top = mixR(
      mixR(base, rgb(C.fill), 0.2 + 0.3 * litK * (0.8 + 0.4 * P.form)),
      shade,
      0.07 * (1 - litK) * P.form,
    );
    const g = ctx.createLinearGradient(
      Math.cos(s.a) * lumenR(s.a, Ri),
      Math.sin(s.a) * lumenR(s.a, Ri),
      Math.cos(s.a) * s.ro,
      Math.sin(s.a) * s.ro,
    );
    g.addColorStop(0, css(mixR(top, shade, 0.06 * P.form)));
    g.addColorStop(0.18, css(top));
    g.addColorStop(1, css(top));
    ctx.fillStyle = g;
    ctx.fill(sp);
  });
  // швы: у выраженного объёма — бороздки (тёмная линия и светлая со стороны света)
  ctx.lineCap = 'round';
  for (let i = 0; i < COMP_SEG.length - 1; i++) {
    const s = COMP_SEG[i];
    const t = s.a + s.w + 0.012;
    const ro = Math.min(endR(s, s.a + s.w - 0.02), endR(COMP_SEG[i + 1], t + 0.03)) * squash(t);
    const ri = lumenR(t, Ri) + 0.8;
    ctx.strokeStyle = css(mix(C.protein, C.nucleus, 0.5), 0.3 + 0.2 * P.seams);
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(Math.cos(t) * (ro - 0.6), Math.sin(t) * (ro - 0.6));
    ctx.lineTo(Math.cos(t) * (ro - 2.6 - 3 * P.seams * 0.5), Math.sin(t) * (ro - 2.6 - 3 * P.seams * 0.5));
    ctx.stroke();
    if (P.seams >= 1) {
      const side = Math.sign(Math.sin(t - lightA)) || 1;
      const off = 0.018 * side;
      ctx.strokeStyle = css(C.fill, 0.35);
      ctx.lineWidth = 0.4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(t - off) * (ro - 0.8), Math.sin(t - off) * (ro - 0.8));
      ctx.lineTo(Math.cos(t - off) * Math.max(ri, ro - 5.5), Math.sin(t - off) * Math.max(ri, ro - 5.5));
      ctx.stroke();
    }
  }
  // 4. просвет: сквозной. Ближняя к свету стенка бросает полупрозрачную тень внутрь; дальняя стенка
  // освещена — видна полосой; середина пустая: сквозь неё видна подложка
  ctx.save();
  const lum = new Path2D();
  lum.arc(LUMEN_X, LUMEN_Y, Ri, 0, TAU);
  ctx.clip(lum);
  {
    const sx = LUMEN_X - Math.cos(lightA) * 2.6 * P.lumen;
    const sy = LUMEN_Y - Math.sin(lightA) * 2.6 * P.lumen;
    const sh = new Path2D();
    sh.arc(LUMEN_X, LUMEN_Y, Ri + 0.3, 0, TAU);
    sh.moveTo(sx + Ri, sy);
    sh.arc(sx, sy, Ri, 0, TAU, true);
    ctx.fillStyle = css(shade, 0.22 + 0.2 * P.lumen);
    ctx.fill(sh, 'evenodd');
    const wx = LUMEN_X + Math.cos(lightA) * 1.5 * P.lumen;
    const wy = LUMEN_Y + Math.sin(lightA) * 1.5 * P.lumen;
    const wall = new Path2D();
    wall.arc(LUMEN_X, LUMEN_Y, Ri + 0.3, 0, TAU);
    wall.moveTo(wx + Ri, wy);
    wall.arc(wx, wy, Ri, 0, TAU, true);
    ctx.fillStyle = css(mix(C.protein, C.fill, 0.35), 0.5 + 0.25 * P.lumen);
    ctx.fill(wall, 'evenodd');
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(LUMEN_X, LUMEN_Y, Ri, 0, TAU);
  ctx.strokeStyle = css(mix(C.nucleus, 0x000000, 0.2), 0.5);
  ctx.lineWidth = 0.7;
  ctx.stroke();
  // 5. толщина кольца: внутренний край со стороны от света темнее, к свету — светлая кромка
  innerEdge(ctx, ring, K, css(mixR(rgb(C.nucleus), shade, 0.4), P.edgeDark), 1.8, LIGHT[0] * 1.3, LIGHT[1] * 1.3);
  innerEdge(ctx, ring, K, css(0xffffff, P.edgeLit * 0.9), 1.3, -LIGHT[0] * 1, -LIGHT[1] * 1);
  // 6. один спокойный край «Союзника» по внешнему силуэту — дуга и блок вместе
  ctx.beginPath();
  const N = 240;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * TAU;
    const r = outer(t);
    if (i === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
    else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  ctx.closePath();
  ctx.strokeStyle = css(mix(C.edge, C.nucleus, 0.2), 0.88);
  ctx.lineWidth = 1.3;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

/** Кольцо основания E по типу: у круглых тел проходит под краем тела и им прерывается. */
const RING: Record<TowerKind, [number, number]> = {
  macrophage: [17.0, 17.0],
  neutrophil: [14.5, 14.5],
  complement: [14.6, 14.6],
  mast_cell: [18.4, 13.6],
};

/**
 * Основание E: спокойная подложка, тонкое кольцо роли «Союзник», засечка типа воздействия. Кольцо
 * тоньше и тише тела: тело читается раньше основания (вид E).
 *
 * @param pal палитра
 * @param kind тип
 * @param K плотность
 * @param face поворот (у тучной — эллипс вдоль тела)
 */
export function paintPlinth(pal: Palette, kind: TowerKind, K: number, face: number): TowerTex {
  const C = pal.living!.cell;
  const D = Math.ceil(2 * ART_HALF * K);
  const cv = document.createElement('canvas');
  cv.width = D;
  cv.height = D;
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('tower-art: нет контекста Canvas2D');
  ctx.setTransform(K, 0, 0, K, D / 2, D / 2);
  const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 19.5);
  g.addColorStop(0, css(C.plinth, 0.4));
  g.addColorStop(0.75, css(C.plinth, 0.28));
  g.addColorStop(1, css(C.plinth, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 19.5, 0, TAU);
  ctx.fill();
  const [ra, rb] = RING[kind];
  const rot = kind === 'mast_cell' ? face : 0;
  ctx.strokeStyle = css(pal.ally, 0.7);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.ellipse(0, 0, ra, rb, rot, 0, TAU);
  ctx.stroke();
  // засечка типа — над краем тела, чтобы тело её не закрывало (кольцо у круглых проходит под краем)
  const lift = kind === 'neutrophil' || kind === 'complement' ? 1.9 : 0;
  ctx.strokeStyle = css(pal[TOWER_DMG[kind]]);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(0, 0, ra + lift, rb + lift, rot, -Math.PI / 2 - rot - 0.38, -Math.PI / 2 - rot + 0.38);
  ctx.stroke();
  return { canvas: cv, res: K };
}

// ── деформация сетки: дыхание и действия поверх текстуры покоя ──

/**
 * Секторов сетки тела. 32 сектора на три кольца — 97 узлов: Pixi 8 собирает сетку до 100 узлов в
 * общий пакет отрисовки, и 40 башен не дают 40 отдельных вызовов.
 */
export const MESH_SECTORS = 32;

/** Внутреннее кольцо клетки в долях контура покоя: там лежат органеллы. */
const INNER_RING = 0.62;

/** Отсчётов мелкой таблицы контура покоя (1,4°): по ней стык отростка ложится на нарисованный край. */
const FINE = 256;

/**
 * Сетка тела башни: узлы покоя, UV и контур кадра. Узлы — в экранной системе (как канва), px поля от
 * центра башни: центр — узел 0, дальше три кольца по `MESH_SECTORS` узлов — внутреннее (органеллы
 * клетки; у комплемента — край просвета), контур тела, край канвы (неподвижен). Тень прилегания за
 * контуром идёт за ним интерполяцией к краю канвы.
 */
export class MeshRig {
  readonly kind: TowerKind;
  readonly face: number;
  /** Контур покоя по экранному углу сектора, px поля (с масштабом тела). */
  readonly rim0: Float32Array;
  /** Просвет комплемента: расстояние до его края по экранному углу сектора, px поля (у клеток — 0). */
  readonly lum0: Float32Array;
  /** Радиусы колец сетки по сектору, px поля. */
  readonly rings: Float32Array[];
  /** Контур этого кадра по сектору, px поля: на нём стоит основание отростка и эффекты. */
  readonly rim: Float32Array;
  /**
   * Контур покоя с мелким шагом, px поля: между секторами сетки нарисованный контур идёт по кривой
   * покоя, а не по хорде — по этой таблице стык отростка ложится на нарисованный край.
   */
  readonly fine0: Float32Array;
  readonly vertices: Float32Array;
  /** Узлы покоя — для смешения с позой, пока дыхание входит или уходит. */
  private readonly restVerts: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  /** Сетка стоит в покое: узлы равны покою. */
  still = true;

  constructor(kind: TowerKind, face: number) {
    this.kind = kind;
    this.face = face;
    const S = MESH_SECTORS;
    this.rim0 = new Float32Array(S);
    this.lum0 = new Float32Array(S);
    for (let s = 0; s < S; s++) {
      const t = (s / S) * TAU - face;
      this.rim0[s] = SCALE[kind] * radiusOf(kind, t, 0, []);
      if (kind === 'complement') this.lum0[s] = SCALE[kind] * lumenR(t, COMP_RI);
    }
    this.rim = Float32Array.from(this.rim0);
    this.fine0 = new Float32Array(FINE);
    for (let i = 0; i < FINE; i++) this.fine0[i] = SCALE[kind] * radiusOf(kind, (i / FINE) * TAU - face, 0, []);
    const ring = (f: (s: number) => number): Float32Array => {
      const r = new Float32Array(S);
      for (let s = 0; s < S; s++) r[s] = f(s);
      return r;
    };
    this.rings = [
      kind === 'complement' ? ring((s) => this.lum0[s]) : ring((s) => INNER_RING * this.rim0[s]),
      ring((s) => this.rim0[s]),
      ring(() => ART_HALF),
    ];
    const n = 1 + this.rings.length * S;
    this.vertices = new Float32Array(n * 2);
    this.restVerts = new Float32Array(n * 2);
    this.uvs = new Float32Array(n * 2);
    const tri: number[] = [];
    for (let s = 0; s < S; s++) tri.push(0, 1 + s, 1 + ((s + 1) % S));
    for (let k = 0; k + 1 < this.rings.length; k++) {
      for (let s = 0; s < S; s++) {
        const a = 1 + k * S + s;
        const b = 1 + k * S + ((s + 1) % S);
        const c = 1 + (k + 1) * S + s;
        const d = 1 + (k + 1) * S + ((s + 1) % S);
        tri.push(a, c, b, b, c, d);
      }
    }
    this.indices = Uint32Array.from(tri);
    this.rest();
    this.restVerts.set(this.vertices);
  }

  /** Узлы — в покой. */
  rest(): void {
    const S = MESH_SECTORS;
    this.vertices[0] = 0;
    this.vertices[1] = 0;
    for (let k = 0; k < this.rings.length; k++) {
      const r = this.rings[k];
      for (let s = 0; s < S; s++) {
        const phi = (s / S) * TAU;
        const i = 2 * (1 + k * S + s);
        this.vertices[i] = Math.cos(phi) * r[s];
        this.vertices[i + 1] = Math.sin(phi) * r[s];
      }
    }
    this.rim.set(this.rim0);
    this.still = true;
  }

  /**
   * UV узлов покоя для канвы стороной `D` пикселей при плотности `K`: центр канвы — центр башни.
   *
   * @param D сторона канвы, px
   * @param K плотность
   */
  uvFor(D: number, K: number): void {
    const S = MESH_SECTORS;
    this.uvs[0] = 0.5;
    this.uvs[1] = 0.5;
    for (let k = 0; k < this.rings.length; k++) {
      const r = this.rings[k];
      for (let s = 0; s < S; s++) {
        const phi = (s / S) * TAU;
        const i = 2 * (1 + k * S + s);
        this.uvs[i] = 0.5 + (Math.cos(phi) * r[s] * K) / D;
        this.uvs[i + 1] = 0.5 + (Math.sin(phi) * r[s] * K) / D;
      }
    }
  }

  /**
   * Контур в экранном угле `th` этого кадра (после дыхания и действий), px поля.
   *
   * @param th экранный угол
   */
  rimAt(th: number): number {
    const a = ((th % TAU) + TAU) % TAU;
    // покой — по мелкой таблице (кривая, а не хорда), сдвиг кадра — между узлами сетки линейно
    let u = a * (FINE / TAU);
    if (u >= FINE) u -= FINE;
    const j = Math.floor(u);
    const g = u - j;
    const rest = this.fine0[j] * (1 - g) + this.fine0[(j + 1) % FINE] * g;
    if (this.still) return rest;
    const S = MESH_SECTORS;
    let v = a * (S / TAU);
    if (v >= S) v -= S;
    const i = Math.floor(v);
    const f = v - i;
    const k = (i + 1) % S;
    return rest + (this.rim[i] - this.rim0[i]) * (1 - f) + (this.rim[k] - this.rim0[k]) * f;
  }

  /**
   * Поставить узлы по дыханию и действиям: контур — той же функцией радиуса, что у E, органеллы —
   * малым полем смещений внутри тела. Без дыхания и действий — покой.
   *
   * @param br фаза дыхания 0…1 или `null` (не дышит: «меньше движения» или комплемент)
   * @param acts действия тела
   * @param amp доля движения 0…1: при смене режима «меньше движения» дыхание входит и уходит плавно
   */
  pose(br: number | null, acts: readonly Act[], amp = 1): void {
    if ((br === null && acts.length === 0) || amp <= 0) {
      if (!this.still) this.rest();
      return;
    }
    const S = MESH_SECTORS;
    const kind = this.kind;
    const sc = SCALE[kind];
    const face = this.face;
    const b = br ?? 0;
    const actsL: ActL[] = acts.map((x) => ({ thL: x.th - face, a: x.a, w: x.w }));
    for (let s = 0; s < S; s++) {
      const t = (s / S) * TAU - face;
      if (kind === 'macrophage') {
        // Ньютон от контура покоя: два шага по полю расстояний — контур E без перебора луча
        let r = this.rim0[s] / sc;
        const c = Math.cos(t);
        const sn = Math.sin(t);
        for (let it = 0; it < 2; it++) {
          const f0 = macField(c * r, sn * r, b, actsL);
          const f1 = macField(c * (r + 0.05), sn * (r + 0.05), b, actsL);
          const g = (f1 - f0) / 0.05;
          if (g > 0.05) r -= f0 / g;
        }
        this.rim[s] = sc * Math.max(2, r);
      } else this.rim[s] = sc * radiusOf(kind, t, b, actsL);
    }
    // смещения органелл: течение цитоплазмы дыхания и сдвиг к цели в действии
    const flowA = kind === 'macrophage' ? 0.25 : kind === 'neutrophil' ? 0.35 : kind === 'mast_cell' ? 0.3 : 0;
    const rot = kind === 'mast_cell' ? 0.035 * Math.sin(TAU * b) : 0;
    let shx = 0;
    let shy = 0;
    let gp = 0;
    let gux = 0;
    let guy = 0;
    for (const act of acts) {
      if (kind === 'macrophage') {
        const c = ENV.mac(act.a) * act.w;
        shx += Math.cos(act.th) * 0.88 * c;
        shy += Math.sin(act.th) * 0.88 * c;
      } else if (kind === 'neutrophil') {
        const p = ENV.neut(act.a) * act.w;
        if (p > gp) {
          gp = p;
          gux = Math.cos(act.th);
          guy = Math.sin(act.th);
        }
      }
    }
    const v = this.vertices;
    // центр: у макрофага ядро и вакуоли смещаются к цели, у нейтрофила ядро — от неё
    v[0] = shx - gux * 0.5 * gp;
    v[1] = shy - guy * 0.5 * gp;
    const open = kind === 'complement' ? compOpen(actsL) : 0;
    for (let s = 0; s < S; s++) {
      const phi = (s / S) * TAU;
      const cx = Math.cos(phi);
      const cy = Math.sin(phi);
      const r0 = this.rim0[s];
      const dRim = this.rim[s] - r0;
      // внутреннее кольцо
      const rho = this.rings[0][s];
      let dr: number;
      let dx = 0;
      let dy = 0;
      if (kind === 'complement') {
        // просвет раскрывается, субъединицы у края просвета идут за толчком вполсилы
        dr = sc * (0.6 * open + 0.3 * compPush(phi - face, actsL));
      } else {
        dr = INNER_RING * dRim;
        if (flowA > 0) {
          // течение: фаза меняется по телу — соседние органеллы идут по своим малым кругам
          const ps = TAU * b + 2.1 * (phi - face) + 0.33 * rho;
          dx += flowA * Math.cos(ps);
          dy += flowA * Math.sin(ps);
        }
        if (rot !== 0) {
          dx += -rot * cy * rho;
          dy += rot * cx * rho;
        }
        dx += 0.7 * shx;
        dy += 0.7 * shy;
        if (gp > 0) {
          // гранулы к цели — только со стороны цели
          const m = 1.6 * gp * Math.max(0, cx * gux + cy * guy);
          dx += gux * m;
          dy += guy * m;
        }
      }
      let i = 2 * (1 + s);
      v[i] = cx * (rho + dr) + dx;
      v[i + 1] = cy * (rho + dr) + dy;
      // контур
      i = 2 * (1 + S + s);
      v[i] = cx * this.rim[s];
      v[i + 1] = cy * this.rim[s];
      // край канвы стоит
      i = 2 * (1 + 2 * S + s);
      v[i] = cx * ART_HALF;
      v[i + 1] = cy * ART_HALF;
    }
    if (amp < 1) {
      // дыхание входит или уходит: поза смешана с покоем — и узлы, и контур для отростка
      const R = this.restVerts;
      for (let i = 0; i < v.length; i++) v[i] = R[i] + (v[i] - R[i]) * amp;
      for (let s = 0; s < S; s++) this.rim[s] = this.rim0[s] + (this.rim[s] - this.rim0[s]) * amp;
    }
    this.still = false;
  }
}

/**
 * Поворот рабочей стороны башни к ближнему просвету (E): у тучной — длинная ось вдоль сосуда. Вместо
 * слота исследования (он переиспользуется при продаже) разброс берётся от клетки башни: поворот не
 * меняется, пока башня стоит.
 *
 * @param lumen просвет ли клетка карты (x, y)
 * @param cx клетка башни
 * @param cy клетка башни
 * @param kind тип
 */
export function towerFace(lumen: (x: number, y: number) => boolean, cx: number, cy: number, kind: TowerKind): number {
  let sx = 0;
  let sy = 0;
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      if ((dx === 0 && dy === 0) || !lumen(cx + dx, cy + dy)) continue;
      const w = 1 / (dx * dx + dy * dy);
      sx += dx * w;
      sy += dy * w;
    }
  const toLane = sx === 0 && sy === 0 ? -Math.PI / 2 : Math.atan2(sy, sx);
  if (kind === 'mast_cell') return toLane + Math.PI / 2 + 0.18;
  return toLane + (cellHash(cx, cy, 11) - 0.5) * 0.5;
}

/**
 * Детерминированная доля 0…1 от клетки и соли — косметика, ГСЧ ядра не трогается.
 *
 * @param x клетка
 * @param y клетка
 * @param salt соль
 */
export function cellHash(x: number, y: number, salt: number): number {
  let t = (Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 7, 0x85ebca6b) ^ Math.imul(salt + 3, 0xc2b2ae35)) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
}

/** Для проверок: контур E в экранном угле прямым счётом (без сетки), px поля. */
export function rimExact(kind: TowerKind, face: number, th: number, br: number, acts: readonly Act[]): number {
  return (
    SCALE[kind] *
    radiusOf(
      kind,
      th - face,
      br,
      acts.map((x) => ({ thL: x.th - face, a: x.a, w: x.w })),
    )
  );
}
