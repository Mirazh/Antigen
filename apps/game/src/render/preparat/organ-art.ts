/**
 * Защищаемый орган (ядро уровня) «Препарата» — вид F исследования «Башни и бой»
 * (`docs/research/tower-combat/proto/src/organ-f.ts`, общие части — `organ-e.ts`; README, «Вариант F:
 * новое ядро», «Орган в E»; D325). Рисунок по настоящему HP ядра.
 *
 * Образ — живая ткань, а не жетон: капсула с пологой гранью к сосуду (все прорывы приходят двумя
 * полосами — по двум рядам ядра, ±16 px от оси), три корковые доли — массы ткани, перегородки,
 * подкапсульный синус и сосуды; свет — экранный, сверху слева, общий с башнями (D324). Доли — организация
 * одного органа: своего HP у них нет, они не цели. Область — те же 2×2 клетки ядра; место прорыва,
 * маршруты и доступ врагов не меняются.
 *
 * Слои состояния:
 * 1. спокойная жизнь — доли дышат со сдвигом фаз (толщина ±2,2 %), у повреждённого слабее, у
 *    критического едва, у уничтоженного и в «меньше движения» — неподвижно;
 * 2. реакция на прорыв — вдавливание капсулы у участка контакта ряда тела (`hits`) и тёмный серп по
 *    капсуле (`drawSickle`), яркий — не чаще 2 Гц на сторону (D290);
 * 3. долговременное по HP — очаги в долях по стороне прорывов (`lobeDamage`), масштабированные к
 *    недостающему HP; уровни не смешиваются; восстановление HP убирает очаги, течение времени — нет.
 * Уничтоженный (HP ровно 0) — осевший, в складках, пепельный, без жизни.
 *
 * Перенос — дословный, кроме трёх мест: преддверие вынесено в свою канву под кровь
 * (`paintVestibuleF`); рисование обёрнуто в `save`/`restore` — канва переиспользуется между
 * перерисовками, и её состояние не переходит из кадра в кадр; жизнь и вдавливание у участка контакта —
 * не перерисовкой, а сдвигом узлов сетки по контуру `capsuleRF` (`OrganRig`), канвы рисуются в покое.
 */
import type { Graphics } from 'pixi.js';

import type { Palette } from '../palette';

const TAU = Math.PI * 2;

/** Состояние органа: три порога игры (`organState`, presentation.json) и ноль HP. */
export type OrganLevel = 'healthy' | 'damaged' | 'critical' | 'destroyed';

/** Доли органа в его системе: угол от центра (0 — восток, запад — ворота) и размер. */
export const LOBES: { a: number; d: number; r: number }[] = [
  { a: -1.08, d: 17.5, r: 9.8 },
  { a: 0.06, d: 15.5, r: 10.2 },
  { a: 1.16, d: 17, r: 9.3 },
];
/** Угол ворот (вход сосуда): запад. */
export const HILUM = Math.PI;

/** Что нужно для рисунка. */
export interface OrganPaint {
  level: OrganLevel;
  /** Урон долей 0…1 — по порядку `LOBES`. */
  lobes: number[];
  /** Фаза жизни 0…1 (время показа), `null` — без движения («меньше движения» или уничтожен). */
  life: number | null;
  /** Сила жизненного движения: здоровый 1, повреждённый слабее, критический — едва. */
  amp: number;
  /** Реакции на прорывы: угол входа и сила 0…1 (по возрасту). */
  hits: { a: number; k: number }[];
  /** Переход в уничтоженный вид 0…1 (0 — только что обнулилось, 1 — завершён). */
  fall: number;
}

/** Полупоперечник канвы органа, px поля: капсула ~32, тяжи до ~44. */
export const ORGAN_HALF = 48;
/**
 * Масштаб рисунка органа: капсула почти заполняет свои 2×2 клетки (64 px) — по вертикали ~34 px от
 * центра, как у органа игры с кольцом клеток; за область не выходит ничего, кроме ореола стромы.
 */
export const ORGAN_SCALE = 1.1;

type Rgb = [number, number, number];
const rgb = (c: number): Rgb => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
const mixR = (p: Rgb, q: Rgb, k: number): Rgb => [
  p[0] + (q[0] - p[0]) * k,
  p[1] + (q[1] - p[1]) * k,
  p[2] + (q[2] - p[2]) * k,
];
const mix = (a: number, b: number, k: number): Rgb => mixR(rgb(a), rgb(b), k);
const css = (c: Rgb | number, alpha = 1): string => {
  const [r, g, b] = typeof c === 'number' ? rgb(c) : c;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${Math.max(0, Math.min(1, alpha))})`;
};
const wrap = (d: number): number => {
  let x = d % TAU;
  if (x > Math.PI) x -= TAU;
  if (x < -Math.PI) x += TAU;
  return x;
};
const bell = (d: number, w: number): number => {
  const x = wrap(d) / w;
  return Math.exp(-x * x);
};
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Гладкий минимум: грань к сосуду сходится с эллипсом без угла. */
const smin = (a: number, b: number, k: number): number => {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};

/** Детерминированный ГСЧ косметики: рисунок органа — функция состояния, ГСЧ ядра не трогается. */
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

/** Грань к сосуду: расстояние от центра до пологой западной стороны капсулы, ед. органа. */
export const FACE_X = 19.5;
/** Участки контакта: ряды ядра на ±16 px поля от оси — в единицах органа. */
export const PAD_Y = 16 / ORGAN_SCALE;
/** Углы участков контакта на грани (север, юг). */
export const PAD_A = [Math.atan2(-PAD_Y, -FACE_X), Math.atan2(PAD_Y, -FACE_X)];
/** Свет — сверху слева, общий с башнями; в системе органа не вращается. */
const LIGHT_A = Math.atan2(-0.72, -0.69);

/** Смещение участков контакта от оси органа, px поля: два ряда ядра 2×2 — центры клеток (±16). */
export const CONTACT_OFF = 16;
/** Преддверие: от западного края блока ядра до грани, px поля — край и полувысота (рисунок `paintVestibuleF`). */
export const VEST_X0 = -32;
export const VEST_HALF = 27 * ORGAN_SCALE;

/** Капсула в покое: ни дыхания, ни реакций, ни урона — форма для кровотока и проверок. */
const REST: OrganPaint = { level: 'healthy', lobes: [0, 0, 0], life: null, amp: 0, hits: [], fall: 0 };

/**
 * Непрозрачное тело органа в угле `th` от его центра, px поля: внешний край капсулы в покое. Под ним
 * частица крови скрыта целиком, если лежит внутри с запасом своего радиуса.
 *
 * @param th угол от центра органа
 */
export function organOpaqueR(th: number): number {
  return capsuleRF(th, REST) * ORGAN_SCALE;
}

/** Секторов сетки органа: контур капсулы гладкий на 2×2 клетках. */
export const ORGAN_SECTORS = 64;
/**
 * Кольца сетки по сектору: середина, внутренняя граница коры (у долей — граница доли, `lobeInner`),
 * капсула, ореол, край канвы.
 */
export const RIG_RINGS = 5;
/** Номер кольца капсулы и кольца внутренней границы коры. */
export const RIG_CAPSULE = 2;
export const RIG_INNER = 1;
/** Граница коры вне долей и ореол — доли радиуса капсулы покоя; середина — доля границы коры. */
const RING_INNER = 0.7;
const RING_HALO = 1.15;
const RING_MID = 0.5;
/**
 * Вдавливание сетки — не глубже 60 % радиуса покоя: реакции прорывов складываются, и серия прорывов в
 * один ряд иначе вывернула бы сетку через центр.
 */
const RIG_MIN = 0.4;
/**
 * Полоса между границей коры и капсулой сжимается не больше чем до этой доли покоя: рисунок срезает
 * середину надвинутой капсулой, сетка — сжимает полосу; сдвиг самой границы коры гнёт сосуды (замер
 * против перерисовки: при доле 0,5 серия из четырёх прорывов в ряд давала излом ствола, при 0,1 — нет).
 */
export const RIG_BAND = 0.1;

/**
 * Сетка органа (D325): канвы тела и преддверия рисуются в покое — без жизни и реакций, — а дыхание долей
 * и вдавливание у участка контакта делает сдвиг узлов. Узлы капсулы стоят на капсуле мига (`capsuleRF`),
 * узлы внутренней границы доли — на её границе мига (`lobeInnerF`: толщина доли дышит ±2,2 %); вне долей
 * граница коры стоит, и вдавливание у грани принимает полоса у капсулы; середина идёт за границей коры,
 * ореол сходит к неподвижному краю канвы; конец преддверия под капсулой идёт за гранью, как у рисунка
 * исследования. Так канва перерисовывается только при смене уровня, урона
 * долей и оседания, а не 10 раз в секунду: перерисовка с загрузкой в WebKit стоила кадру до 12 мс.
 */
export class OrganRig {
  readonly vertices: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
  /** Радиус капсулы и внутренней границы коры в покое по секторам, px поля — то, что нарисовано. */
  private readonly rest = new Float32Array(ORGAN_SECTORS);
  private readonly inner = new Float32Array(ORGAN_SECTORS);
  /** Доля сектора (−1 — вне долей). */
  private readonly lobeOf = new Int8Array(ORGAN_SECTORS);
  private readonly dRim = new Float32Array(ORGAN_SECTORS);
  private readonly dIn = new Float32Array(ORGAN_SECTORS);
  private readonly restVerts: Float32Array;
  /** Полупоперечник канвы, px поля: внешнее кольцо сетки — её край. */
  private half = ORGAN_HALF;
  private posed = false;

  constructor() {
    const S = ORGAN_SECTORS;
    this.vertices = new Float32Array(2 * (1 + S * RIG_RINGS));
    this.restVerts = new Float32Array(this.vertices.length);
    this.uvs = new Float32Array(this.vertices.length);
    const idx: number[] = [];
    for (let s = 0; s < S; s++) {
      const s1 = (s + 1) % S;
      idx.push(0, 1 + s, 1 + s1);
      for (let r = 0; r < RIG_RINGS - 1; r++) {
        const a = 1 + r * S + s;
        const b = 1 + r * S + s1;
        const c = 1 + (r + 1) * S + s;
        const d = 1 + (r + 1) * S + s1;
        idx.push(a, c, b, b, c, d);
      }
    }
    this.indices = Uint32Array.from(idx);
    this.setRest(REST, ORGAN_HALF);
  }

  /**
   * Форма покоя нарисованных канв: капсула и граница коры по секторам, узлы покоя; UV — по ним же.
   *
   * @param st состояние рисунка (без жизни и реакций)
   * @param half полупоперечник канвы, px поля (сторона канвы в пикселях ÷ 2 ÷ плотность)
   */
  setRest(st: OrganPaint, half: number): void {
    const S = ORGAN_SECTORS;
    this.half = half;
    for (let s = 0; s < S; s++) {
      const t = (s / S) * TAU;
      this.rest[s] = capsuleRF(t, st) * ORGAN_SCALE;
      let li = -1;
      LOBES.forEach((l, i) => {
        const d = Math.abs(wrap(t - l.a));
        if (d <= LOBE_W[i] && (li < 0 || d < Math.abs(wrap(t - LOBES[li].a)))) li = i;
      });
      this.lobeOf[s] = li;
      this.inner[s] = li < 0 ? RING_INNER * this.rest[s] : lobeInnerF(li, t, st) * ORGAN_SCALE;
    }
    this.dRim.fill(0);
    this.dIn.fill(0);
    this.place(this.restVerts);
    this.vertices.set(this.restVerts);
    this.posed = false;
    for (let i = 0; i < this.vertices.length; i += 2) {
      this.uvs[i] = 0.5 + this.restVerts[i] / (2 * half);
      this.uvs[i + 1] = 0.5 + this.restVerts[i + 1] / (2 * half);
    }
  }

  /**
   * Поза мига: капсула и граница доли — те, что нарисовал бы рисунок с жизнью и реакциями.
   *
   * @param st состояние мига (уровень, урон долей и оседание — те же, что у рисунка покоя)
   * @returns сдвинулись ли узлы с прошлой позы
   */
  pose(st: OrganPaint): boolean {
    const S = ORGAN_SECTORS;
    let moved = false;
    for (let s = 0; s < S; s++) {
      const t = (s / S) * TAU;
      const r = Math.max(RIG_MIN * this.rest[s], capsuleRF(t, st) * ORGAN_SCALE);
      const d = r - this.rest[s];
      const li = this.lobeOf[s];
      // вне долей середина стоит: капсула у грани надвигается на неподвижную середину, как в рисунке, —
      // сдвиг принимает полоса у капсулы (сжатие середины давало расхождение с перерисовкой до 103 уровней)
      const inn = li < 0 ? this.inner[s] : lobeInnerF(li, t, st) * ORGAN_SCALE;
      // полоса у капсулы сжимается до доли RIG_BAND; глубже вдавливание сдвигает и границу коры
      const band = RIG_BAND * (this.rest[s] - this.inner[s]);
      const dIn = Math.min(r - band, Math.max(RING_MID * this.inner[s], inn)) - this.inner[s];
      this.dRim[s] = d;
      this.dIn[s] = dIn;
      if (Math.abs(d) > 1e-4 || Math.abs(dIn) > 1e-4) moved = true;
    }
    if (!moved) {
      if (!this.posed) return false;
      this.vertices.set(this.restVerts);
      this.posed = false;
      return true;
    }
    this.place(this.vertices);
    this.posed = true;
    return true;
  }

  /** Узлы по сдвигам капсулы и границы коры: середина — за границей, ореол — полсдвига капсулы. */
  private place(out: Float32Array): void {
    const S = ORGAN_SECTORS;
    out[0] = 0;
    out[1] = 0;
    for (let s = 0; s < S; s++) {
      const t = (s / S) * TAU;
      const c = Math.cos(t);
      const sn = Math.sin(t);
      const r0 = this.rest[s];
      const in0 = this.inner[s];
      const radii = [
        RING_MID * (in0 + this.dIn[s]),
        in0 + this.dIn[s],
        r0 + this.dRim[s],
        RING_HALO * r0 + 0.5 * this.dRim[s],
        this.half,
      ];
      for (let ri = 0; ri < RIG_RINGS; ri++) {
        out[2 * (1 + ri * S + s)] = c * radii[ri];
        out[2 * (1 + ri * S + s) + 1] = sn * radii[ri];
      }
    }
  }
}

/** Угловая полуширина корковой доли: доли соседствуют через перегородки на серединах между ними. */
const LOBE_W = [0.56, 0.55, 0.56];

/**
 * Радиус капсулы F в угле `t`: эллипс, полнее к северу, с пологой гранью к сосуду на западе и
 * неглубокой ямкой ворот посередине грани. Доли чуть выпячивают выпуклую сторону и дышат; реакции
 * вдавливают капсулу у участка контакта; уничтоженный оседает.
 */
export function capsuleRF(t: number, st: OrganPaint): number {
  const c = Math.cos(t);
  const sn = Math.sin(t);
  const rx = 24;
  const ry = 29.5;
  let r =
    (rx * ry) / Math.sqrt(ry * ry * c * c + rx * rx * sn * sn) +
    1.2 * bell(t + 1.5, 0.7) +
    0.35 * Math.sin(5 * t + 0.4);
  if (c < -0.05) r = smin(r, FACE_X / -c, 5);
  // ворота: широкая пологая ямка во всю грань (боб), в середине — чуть глубже, сюда входит ствол
  r -= 1.6 * bell(t - Math.PI, 0.42) + 0.8 * bell(t - Math.PI, 0.13);
  LOBES.forEach((l, i) => {
    const alive = 1 - 0.55 * (st.lobes[i] ?? 0);
    // дыхание тише реакции на прорыв с запасом (замер: README, «Вариант F», «Жизнь»)
    const breath = st.life === null ? 0 : 0.26 * st.amp * Math.sin(TAU * (st.life + i * 0.31));
    r += (1.6 * alive + breath * alive) * bell(t - l.a, 0.36);
  });
  for (const h of st.hits) r -= 2.4 * h.k * bell(t - h.a, 0.3);
  r -= st.fall * (1.8 + 1.3 * Math.max(0, Math.sin(t)) + 0.5 * Math.sin(7 * t + 1.1));
  return r;
}

/**
 * Угол реакции на капсуле F по месту тела относительно центра органа (px поля): тело с запада касается
 * грани напротив своего ряда, а не по лучу из центра.
 *
 * @param dx смещение тела от центра органа по x
 * @param dy по y
 */
export function contactAngleF(dx: number, dy: number): number {
  if (dx < 0 && Math.abs(dy) < 34) return Math.atan2(Math.max(-26, Math.min(26, dy / ORGAN_SCALE)), -FACE_X);
  return Math.atan2(dy, dx);
}

type P2 = [number, number];
/** Деление квадратичной кривой Безье в `t` (де Кастельжо): две части тем же видом. */
function splitQuad(p0: P2, p1: P2, p2: P2, t: number): [[P2, P2, P2], [P2, P2, P2]] {
  const l = (a: P2, b: P2): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p01 = l(p0, p1);
  const p12 = l(p1, p2);
  const m = l(p01, p12);
  return [
    [p0, p01, m],
    [m, p12, p2],
  ];
}

function capsulePathF(ctx: CanvasRenderingContext2D, st: OrganPaint, inset = 0, n = 144): void {
  ctx.beginPath();
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * TAU;
    const r = capsuleRF(t, st) - inset;
    if (i === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
    else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  ctx.closePath();
}

/** Внутренняя граница корковой доли (к мозговому веществу): линза, толще в середине доли. */
function lobeInner(i: number, t: number, st: OrganPaint, depth: number): number {
  const l = LOBES[i];
  const u = wrap(t - l.a) / LOBE_W[i];
  const prof = 0.42 + 0.58 * Math.cos((Math.PI / 2) * Math.max(-1, Math.min(1, u))) ** 2;
  const lob = 0.7 * Math.sin(3.2 * u * Math.PI + i * 1.7);
  return capsuleRF(t, st) - 1.6 - depth * prof + lob;
}

/**
 * Толщина корковой доли `i`, ед. органа: урон и оседание её истончают, жизнь — дыхание ±2,2 %.
 *
 * @param i номер доли
 * @param st состояние
 */
export function lobeDepthF(i: number, st: OrganPaint): number {
  const dead = st.level === 'destroyed' ? st.fall : 0;
  const lob = st.lobes[i] ?? 0;
  const dmg = Math.max(st.level === 'healthy' ? 0.3 * lob : lob, dead);
  const breath = st.life === null ? 0 : st.amp * Math.sin(TAU * (st.life + i * 0.31));
  return LOBES[i].r * 1.55 * (1 - 0.2 * dmg - 0.3 * dead) * (1 + 0.022 * breath);
}

/**
 * Внутренняя граница корковой доли `i` в угле `t` при её толщине в этом состоянии, ед. органа.
 *
 * @param i номер доли
 * @param t угол от центра органа
 * @param st состояние
 */
export function lobeInnerF(i: number, t: number, st: OrganPaint): number {
  return lobeInner(i, t, st, lobeDepthF(i, st));
}

/** Путь корковой доли `i`: внешняя сторона — по капсуле, внутренняя — линзой. */
function lobePath(ctx: CanvasRenderingContext2D, i: number, st: OrganPaint, depth: number, n = 28): void {
  const l = LOBES[i];
  const w = LOBE_W[i];
  ctx.beginPath();
  for (let q = 0; q <= n; q++) {
    const t = l.a - w + (2 * w * q) / n;
    const r = capsuleRF(t, st) - 1.2;
    if (q === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
    else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  for (let q = n; q >= 0; q--) {
    const t = l.a - w + (2 * w * q) / n;
    const r = lobeInner(i, t, st, depth);
    ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  ctx.closePath();
}

/**
 * Очаг доли `i`: территория доли — сектор со стороны ближнего участка контакта, от внутренней границы
 * доли почти до капсулы, с неровными краями; с уроном расширяется по доле и сливается с ней. Не пятно
 * и не россыпь: очаг — это поражённая часть той же доли.
 */
function lesionPath(
  ctx: CanvasRenderingContext2D,
  i: number,
  st: OrganPaint,
  depth: number,
  dmg: number,
  grow = 0,
): void {
  const l = LOBES[i];
  const R = rng(0xf00d + i * 131);
  // сторона очага: к ближнему участку контакта (север/юг); у средней доли — к воротам, посередине
  const toward = l.a < -0.3 ? -1 : l.a > 0.3 ? 1 : 0;
  const hw = LOBE_W[i] * (0.28 + 0.62 * dmg) + grow * 0.04;
  const ta = l.a + toward * (LOBE_W[i] - hw) * 0.9;
  const N = 20;
  const ph = [R() * TAU, R() * TAU, R() * TAU];
  const edge = (t: number, k: number): number =>
    0.9 * Math.sin(4 * t * 3 + ph[k]) + 0.5 * Math.sin(7 * t * 3 + ph[(k + 1) % 3]);
  ctx.beginPath();
  for (let q = 0; q <= N; q++) {
    const t = ta - hw + (2 * hw * q) / N;
    const r = capsuleRF(t, st) - 2.4 + grow * 0.6 + 0.5 * edge(t, 0);
    if (q === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
    else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  for (let q = N; q >= 0; q--) {
    const t = ta - hw + (2 * hw * q) / N;
    const r =
      lobeInner(i, t, st, depth) + 1.2 - grow * 0.6 + 0.8 * edge(t, 1) - 1.5 * (1 - dmg) * Math.sin((Math.PI * q) / N);
    ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
  }
  ctx.closePath();
}

/**
 * Нарисовать тело органа F в канву (центр канвы — центр органа); преддверие — своей канвой
 * (`paintVestibuleF`).
 *
 * @param cv канва
 * @param pal палитра игры
 * @param K плотность растра
 * @param st состояние
 */
export function paintOrganF(
  cv: HTMLCanvasElement,
  pal: Palette,
  K: number,
  st: OrganPaint,
): { canvas: HTMLCanvasElement; res: number } {
  const living = pal.living;
  if (living === undefined) throw new Error('organ-art: у палитры нет тонов живого поля');
  const O = living.organ;
  const F = living.field;
  const B = living.blood;
  const D = Math.ceil(2 * ORGAN_HALF * K);
  if (cv.width !== D || cv.height !== D) {
    cv.width = D;
    cv.height = D;
  }
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('organ-art: нет контекста Canvas2D');
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, D, D);
  ctx.setTransform(K * ORGAN_SCALE, 0, 0, K * ORGAN_SCALE, D / 2, D / 2);
  const dead = st.level === 'destroyed' ? st.fall : 0;
  const crit = st.level === 'critical' || st.level === 'destroyed';
  const healthy = st.level === 'healthy';
  // признаки уровня — от уровня (как в E): здоровый — лёгкий след без очагов; очаги — с повреждённого;
  // некроз, разрывы и тромбы — только у критического и уничтоженного
  const lobeD = (i: number): number => Math.max(healthy ? 0.3 * (st.lobes[i] ?? 0) : (st.lobes[i] ?? 0), dead);
  const breathOf = (i: number, lag = 0): number =>
    st.life === null ? 0 : st.amp * Math.sin(TAU * (st.life + i * 0.31 - lag));
  const R = rng(0x0a9f);

  // 1. строма вокруг: мягкий ореол и сужающиеся тяжи — капсула вплетена в ткань; к сосуду тяжей нет
  const halo = ctx.createRadialGradient(4, 0, 20, 4, 0, 40);
  halo.addColorStop(0, css(mix(F.stroma2, F.fiber, 0.22), 0.5));
  halo.addColorStop(1, css(F.stroma2, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(4, 0, 40, 0, TAU);
  ctx.fill();
  for (let i = 0; i < 11; i++) {
    const a = -1.95 + (i / 10) * 3.9 + 0.22 * (R() - 0.5);
    const r0 = capsuleRF(a, st) - 0.6;
    const len = 3.5 + 5 * R();
    const w0 = 1 + 0.6 * R();
    const bend = (R() - 0.5) * 0.4;
    const ex = Math.cos(a + bend) * (r0 + len);
    const ey = Math.sin(a + bend) * (r0 + len);
    const nx = -Math.sin(a) * w0;
    const ny = Math.cos(a) * w0;
    ctx.fillStyle = css(mix(F.fiber, F.membrane, 0.3 + 0.3 * dead), 0.42 - 0.18 * dead);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0 + nx, Math.sin(a) * r0 + ny);
    ctx.quadraticCurveTo(
      Math.cos(a + bend * 0.5) * (r0 + len * 0.5),
      Math.sin(a + bend * 0.5) * (r0 + len * 0.5),
      ex,
      ey,
    );
    ctx.lineTo(Math.cos(a) * r0 - nx, Math.sin(a) * r0 - ny);
    ctx.closePath();
    ctx.fill();
  }

  // 3. тело: капсула с мягкой тенью прилегания (ткань вокруг чуть темнее) и паренхима — мозговое
  // вещество светлее к воротам, корковое — плотнее к капсуле
  const base = crit ? mix(O.base, O.critical, 0.45 + 0.4 * dead) : rgb(O.base);
  ctx.save();
  ctx.shadowColor = css(F.shade, 0.22 - 0.08 * dead);
  ctx.shadowBlur = 2.6 * K;
  ctx.shadowOffsetX = 0.5 * K;
  ctx.shadowOffsetY = 0.8 * K;
  capsulePathF(ctx, st);
  ctx.fillStyle = css(mixR(base, rgb(O.lobule), 0.35));
  ctx.fill();
  ctx.restore();
  const pg = ctx.createRadialGradient(-FACE_X + 4, 0, 1, 2, 0, 31);
  pg.addColorStop(0, css(mixR(rgb(O.lobule), base, 0.3 + 0.35 * dead)));
  pg.addColorStop(0.55, css(mixR(rgb(O.lobule), base, 0.58 + 0.25 * dead)));
  pg.addColorStop(1, css(mixR(base, rgb(O.follicle), 0.12 - 0.1 * dead)));
  capsulePathF(ctx, st);
  ctx.fillStyle = pg;
  ctx.fill();

  ctx.save();
  capsulePathF(ctx, st, 0.8);
  ctx.clip();
  // 3a. мозговые тяжи: чуть темнее, от долей к воротам, между ними — светлые синусы
  LOBES.forEach((l, i) => {
    const dmg = lobeD(i);
    const tx = Math.cos(l.a) * (l.d - l.r * 0.9);
    const ty = Math.sin(l.a) * (l.d - l.r * 0.9);
    for (const side of [-1, 1]) {
      const off = side * 3.2;
      const nx = -Math.sin(l.a) * off;
      const ny = Math.cos(l.a) * off;
      ctx.strokeStyle = css(mixR(base, rgb(O.follicle), 0.25 + 0.2 * dmg), 0.16);
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-FACE_X + 5, side * 2);
      ctx.quadraticCurveTo(tx * 0.35 + nx, ty * 0.55 + ny, tx + nx, ty + ny);
      ctx.stroke();
    }
    // синус: светлое сужающееся русло от доли к воротам
    const sw = 2.8 - 1.2 * dmg;
    ctx.fillStyle = css(mix(O.lobule, O.base, 0.12 + 0.45 * dmg), 0.62 - 0.3 * dead);
    ctx.beginPath();
    const N = 14;
    const pts: [number, number, number][] = [];
    for (let q = 0; q <= N; q++) {
      const k = q / N;
      const x0 = -FACE_X + 4;
      const x = (1 - k) * (1 - k) * x0 + 2 * (1 - k) * k * (tx * 0.35 - 2) + k * k * tx;
      const y = (1 - k) * (1 - k) * 0 + 2 * (1 - k) * k * (ty * 0.55) + k * k * ty;
      pts.push([x, y, sw * (1 - 0.6 * k)]);
    }
    for (let q = 0; q <= N; q++) {
      const [x, y, w] = pts[q];
      const [x2, y2] = pts[Math.min(N, q + 1)];
      const [x1, y1] = pts[Math.max(0, q - 1)];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const L = Math.hypot(dx, dy) || 1;
      const px = x - (dy / L) * w * 0.5;
      const py = y + (dx / L) * w * 0.5;
      if (q === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    for (let q = N; q >= 0; q--) {
      const [x, y, w] = pts[q];
      const [x2, y2] = pts[Math.min(N, q + 1)];
      const [x1, y1] = pts[Math.max(0, q - 1)];
      const dx = x2 - x1;
      const dy = y2 - y1;
      const L = Math.hypot(dx, dy) || 1;
      ctx.lineTo(x + (dy / L) * w * 0.5, y - (dx / L) * w * 0.5);
    }
    ctx.closePath();
    ctx.fill();
  });

  // 3b. корковые доли: массы ткани, сросшиеся с капсулой
  const depths = LOBES.map((_, i) => lobeDepthF(i, st));
  LOBES.forEach((l, i) => {
    const dmg = lobeD(i);
    const depth = depths[i];
    const rc = capsuleRF(l.a, st);
    const cx = Math.cos(l.a) * (rc - 1.5);
    const cy = Math.sin(l.a) * (rc - 1.5);
    // здоровый с недостающим HP — мягкий след: чуть воспалённый тон доли, без очагов
    const tone = mixR(mix(O.follicle, O.necrosis, 0.55 * dmg), rgb(O.critical), 0.35 * dead);
    lobePath(ctx, i, st, depth);
    ctx.fillStyle = css(mixR(tone, base, 0.22), 0.9);
    ctx.fill();
    // кора плотнее у капсулы: доля лежит под капсулой и уходит вглубь к мозговому веществу
    const lg = ctx.createRadialGradient(cx, cy, 1, cx, cy, depth * 1.1);
    lg.addColorStop(0, css(mixR(tone, rgb(F.shade), 0.12), 0.5));
    lg.addColorStop(1, css(tone, 0));
    lobePath(ctx, i, st, depth);
    ctx.fillStyle = lg;
    ctx.fill();
    if (healthy && (st.lobes[i] ?? 0) > 0.05) {
      lobePath(ctx, i, st, depth);
      ctx.fillStyle = css(O.inflamed, 0.1 + 0.12 * (st.lobes[i] ?? 0));
      ctx.fill();
    }
    // светлое поле центра — неровное, бледное, без блика; с запаздыванием к дыханию доли
    ctx.save();
    lobePath(ctx, i, st, depth);
    ctx.clip();
    const tc = l.a + 0.12 * Math.sin(i * 2.1);
    const rm = rc - 1.6 - depth * 0.56;
    const gx = Math.cos(tc) * rm;
    const gy = Math.sin(tc) * rm;
    const gr = depth * (0.36 + 0.014 * breathOf(i, 0.12));
    const gg = ctx.createRadialGradient(gx, gy, 0.3, gx, gy, gr * 1.25);
    const pale = mixR(mix(O.lobule, O.follicle, 0.52), rgb(O.critical), 0.7 * dmg);
    gg.addColorStop(0, css(pale, 0.46 - 0.28 * dmg));
    gg.addColorStop(0.65, css(pale, 0.26 - 0.16 * dmg));
    gg.addColorStop(1, css(pale, 0));
    ctx.fillStyle = gg;
    ctx.beginPath();
    for (let v = 0; v <= 18; v++) {
      const va = (v / 18) * TAU;
      const vr = gr * 1.25 * (0.86 + 0.14 * Math.sin(3 * va + i * 2.3) + 0.06 * Math.sin(5 * va + i));
      const px = gx + Math.cos(va) * vr * 1.15;
      const py = gy + Math.sin(va) * vr * 0.85;
      if (v === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    // зерно ткани: мелкие клетки мантии — едва заметно, в игровом размере сливается в фактуру
    const Rz = rng(0x5eed + i * 17);
    ctx.fillStyle = css(mix(O.follicle, O.necrosis, 0.4), 0.16);
    for (let q = 0; q < 46; q++) {
      const t = l.a + (Rz() * 2 - 1) * LOBE_W[i];
      const r = capsuleRF(t, st) - 1.6 - depth * Rz() * 0.95;
      ctx.beginPath();
      ctx.arc(Math.cos(t) * r, Math.sin(t) * r, 0.32 + 0.2 * Rz(), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    // внутренняя граница доли — мягкая тень к мозговому веществу: доля лежит над ним
    ctx.save();
    ctx.beginPath();
    for (let q = 0; q <= 28; q++) {
      const t = l.a - LOBE_W[i] + (2 * LOBE_W[i] * q) / 28;
      const r = lobeInner(i, t, st, depth) + 0.3;
      if (q === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    ctx.strokeStyle = css(mixR(tone, rgb(F.shade), 0.3), 0.3);
    ctx.lineWidth = 0.9;
    ctx.stroke();
    ctx.restore();
  });

  // 3c. очаги: поле в доле со стороны контакта и ворот; у критического — некроз со штриховкой
  LOBES.forEach((l, i) => {
    const dmg = lobeD(i);
    if (healthy || dmg <= 0.05) return;
    const depth = depths[i];
    ctx.save();
    lobePath(ctx, i, st, depth);
    ctx.clip();
    // мягкий край: то же поле чуть шире и прозрачнее
    lesionPath(ctx, i, st, depth, dmg, 1.3);
    ctx.fillStyle = css(mix(O.damage, O.necrosis, 0.4), 0.18 + 0.2 * dmg);
    ctx.fill('nonzero');
    lesionPath(ctx, i, st, depth, dmg);
    ctx.fillStyle = css(mix(O.damage, O.necrosis, 0.3 + 0.4 * dead), 0.42 + 0.4 * dmg);
    ctx.fill('nonzero');
    if (crit && dmg > 0.45) {
      lesionPath(ctx, i, st, depth, dmg);
      ctx.clip('nonzero');
      const Rh = rng(0x4a7c + i * 29);
      const ang = l.a + Math.PI / 2 + 0.7;
      const ux = Math.cos(ang);
      const uy = Math.sin(ang);
      const cx = Math.cos(l.a) * (l.d - 1);
      const cy = Math.sin(l.a) * (l.d - 1);
      ctx.strokeStyle = css(mix(O.critical, O.lobule, 0.2), 0.3 + 0.15 * dmg);
      ctx.lineCap = 'round';
      let s = -15;
      while (s < 15) {
        const jitter = (Rh() - 0.5) * 0.35;
        const len = 7 + 9 * Rh();
        const mid = (Rh() - 0.5) * 6;
        const px = cx - uy * s;
        const py = cy + ux * s;
        const vx = Math.cos(ang + jitter);
        const vy = Math.sin(ang + jitter);
        ctx.lineWidth = 0.45 + 0.35 * Rh();
        ctx.beginPath();
        ctx.moveTo(px + vx * (mid - len / 2), py + vy * (mid - len / 2));
        ctx.lineTo(px + vx * (mid + len / 2), py + vy * (mid + len / 2));
        ctx.stroke();
        s += 2.3 + 1.6 * Rh();
      }
    }
    ctx.restore();
  });

  // 3d. перегородки: продолжение слоя капсулы между долями, сужаются к воротам
  const septum = (a: number, reach: number, w0: number): void => {
    const r0 = capsuleRF(a, st) - 0.4;
    const N = 10;
    const pts: [number, number, number][] = [];
    for (let q = 0; q <= N; q++) {
      const k = q / N;
      const r = r0 * (1 - reach * k);
      const bend = 1.4 * Math.sin(Math.PI * k) * Math.sign(Math.sin(a));
      pts.push([Math.cos(a) * r - Math.sin(a) * bend * 0.3, Math.sin(a) * r + bend, w0 * (1 - 0.75 * k)]);
    }
    ctx.fillStyle = css(mix(O.rim, O.lobule, 0.45), 0.72 - 0.35 * dead);
    ctx.beginPath();
    pts.forEach(([x, y, w], q) => {
      const n2 = pts[Math.min(N, q + 1)];
      const n1 = pts[Math.max(0, q - 1)];
      const dx = n2[0] - n1[0];
      const dy = n2[1] - n1[1];
      const L = Math.hypot(dx, dy) || 1;
      if (q === 0) ctx.moveTo(x - (dy / L) * w * 0.5, y + (dx / L) * w * 0.5);
      else ctx.lineTo(x - (dy / L) * w * 0.5, y + (dx / L) * w * 0.5);
    });
    for (let q = N; q >= 0; q--) {
      const [x, y, w] = pts[q];
      const n2 = pts[Math.min(N, q + 1)];
      const n1 = pts[Math.max(0, q - 1)];
      const dx = n2[0] - n1[0];
      const dy = n2[1] - n1[1];
      const L = Math.hypot(dx, dy) || 1;
      ctx.lineTo(x + (dy / L) * w * 0.5, y - (dx / L) * w * 0.5);
    }
    ctx.closePath();
    ctx.fill();
  };
  for (let i = 0; i < LOBES.length - 1; i++) septum((LOBES[i].a + LOBES[i + 1].a) / 2, 0.55, 2.3);
  septum(LOBES[0].a - LOBE_W[0] - 0.08, 0.42, 2);
  septum(LOBES[2].a + LOBE_W[2] + 0.08, 0.42, 2);

  // 3e. подкапсульный синус под гранью: светлая полоса одним контуром, шире у двух участков контакта
  {
    const a0 = PAD_A[1] - 0.55;
    const a1 = PAD_A[0] + TAU + 0.55;
    const N = 48;
    const out: [number, number][] = [];
    const inn: [number, number][] = [];
    for (let q = 0; q <= N; q++) {
      const t = a0 + ((a1 - a0) * q) / N;
      const ends = Math.min(1, q / 6, (N - q) / 6);
      const w = (0.7 + 1.9 * Math.max(bell(t - PAD_A[0], 0.2), bell(t - PAD_A[1], 0.2))) * ends;
      const r = capsuleRF(t, st) - 1.5;
      out.push([Math.cos(t) * r, Math.sin(t) * r]);
      inn.push([Math.cos(t) * (r - w), Math.sin(t) * (r - w)]);
    }
    ctx.fillStyle = css(mix(O.lobule, F.lumen, 0.3), 0.5 - 0.3 * dead);
    ctx.beginPath();
    out.forEach(([x, y], q) => (q === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    for (let q = inn.length - 1; q >= 0; q--) ctx.lineTo(inn[q][0], inn[q][1]);
    ctx.closePath();
    ctx.fill();
  }

  // 3f. сосуды: ствол из ямки ворот, ветвь к каждой доле и разветвление внутри её массы; у поражённой
  // доли ветвь темнеет, у некротической — обрывается тромбом (не пунктир)
  const vessel = (col: number, w: number, off: number, artery: boolean): void => {
    const hx = -FACE_X + 0.5;
    LOBES.forEach((l, i) => {
      const dmg = lobeD(i);
      const depth = depths[i];
      const rIn = lobeInner(i, l.a, st, depth);
      const p0: [number, number] = [hx, off];
      const ex = Math.cos(l.a) * (rIn + 1.5);
      const ey = Math.sin(l.a) * (rIn + 1.5) + off * 0.3;
      const p1: [number, number] = [-3, off * 1.2 + ey * 0.35];
      const p2: [number, number] = [ex, ey];
      // цвет непрозрачный (смешан с паренхимой): стыки участков не темнеют, пунктира нет
      // у уничтоженного живого цвета в сосудах нет: к пеплу пропорционально оседанию
      const ash = mixR(mix(O.critical, O.necrosis, 0.35), base, 0.25);
      const live = mixR(mixR(rgb(col), base, 0.22), ash, 0.9 * dead);
      const sick = mixR(mixR(mix(col, O.necrosis, 0.65), base, 0.3), ash, 0.9 * dead);
      const thromb = crit && dmg > 0.45;
      const cut = thromb ? (artery ? 0.74 + 0.12 * ((i * 0.37) % 1) : 0.6) : 1;
      const [a, b] = splitQuad(p0, p1, p2, cut);
      const g = ctx.createLinearGradient(p0[0], p0[1], a[2][0], a[2][1]);
      g.addColorStop(0, css(mixR(live, sick, 0.2 * dmg)));
      g.addColorStop(1, css(mixR(live, sick, 0.85 * dmg)));
      ctx.strokeStyle = g;
      ctx.lineCap = 'round';
      // ствол толще, к доле тоньше: две обводки одного пути (непрозрачные — наложение не видно)
      ctx.lineWidth = w * (1 - 0.3 * dmg);
      ctx.beginPath();
      ctx.moveTo(a[0][0], a[0][1]);
      ctx.quadraticCurveTo(a[1][0], a[1][1], a[2][0], a[2][1]);
      ctx.stroke();
      const [c] = splitQuad(a[0], a[1], a[2], 0.4);
      ctx.lineWidth = w * 1.3 * (1 - 0.3 * dmg);
      ctx.beginPath();
      ctx.moveTo(c[0][0], c[0][1]);
      ctx.quadraticCurveTo(c[1][0], c[1][1], c[2][0], c[2][1]);
      ctx.stroke();
      if (thromb) {
        if (artery) {
          // тромб: тёмный вытянутый сгусток в конце живой части артерии
          const ang = Math.atan2(b[1][1] - b[0][1], b[1][0] - b[0][0]);
          ctx.fillStyle = css(mix(O.damage, O.necrosis, 0.5), 0.85);
          ctx.beginPath();
          ctx.ellipse(b[0][0], b[0][1], 1.2 * w, 0.55 * w, ang, 0, TAU);
          ctx.fill();
        }
        // дальше — бледный след запустевшего сосуда
        const [, rest] = splitQuad(b[0], b[1], b[2], 0.18);
        ctx.strokeStyle = css(mixR(mix(col, O.critical, 0.7), base, 0.6));
        ctx.lineWidth = w * 0.55;
        ctx.beginPath();
        ctx.moveTo(rest[0][0], rest[0][1]);
        ctx.quadraticCurveTo(rest[1][0], rest[1][1], rest[2][0], rest[2][1]);
        ctx.stroke();
        return;
      }
      // разветвление в массе доли: две-три веточки, сходят на нет
      const Rv = rng(0xbe57 + i * 7 + (off > 0 ? 3 : 0));
      for (let q = 0; q < 3; q++) {
        const ta = l.a + (q - 1) * LOBE_W[i] * 0.45 + (Rv() - 0.5) * 0.12;
        const r1 = capsuleRF(ta, st) - 1.6 - depth * (0.28 + 0.12 * Rv());
        const x1 = Math.cos(ta) * r1;
        const y1 = Math.sin(ta) * r1;
        const gb = ctx.createLinearGradient(ex, ey, x1, y1);
        const c0 = mix(col, O.necrosis, 0.4 * dmg);
        gb.addColorStop(0, css(c0, 0.7 - 0.3 * dmg));
        gb.addColorStop(1, css(c0, 0));
        ctx.strokeStyle = gb;
        ctx.lineWidth = w * 0.55;
        ctx.beginPath();
        ctx.moveTo(ex, ey);
        ctx.quadraticCurveTo((ex + x1) / 2 + (Rv() - 0.5) * 2, (ey + y1) / 2 + (Rv() - 0.5) * 2, x1, y1);
        ctx.stroke();
      }
    });
  };
  vessel(F.chromatin, 1.05, 1.1, false);
  vessel(B.rbcEdge, 1.2, -1, true);

  // 3g. уничтожен: складки осевшей ткани — вдоль капсулы над долями (ткань оседает к капсуле), разной
  // длины и глубины, с неровным шагом; не линовка через весь орган
  if (dead > 0) {
    const Rw = rng(0xd1e);
    ctx.strokeStyle = css(mix(O.necrosis, O.critical, 0.3), 0.42 * dead);
    ctx.lineCap = 'round';
    LOBES.forEach((l, i) => {
      const n = 1 + (i === 1 ? 1 : 2);
      for (let q = 0; q < n; q++) {
        const inset = 3 + q * (2.6 + 1.8 * Rw()) + Rw();
        const c = l.a + (Rw() - 0.5) * LOBE_W[i] * 0.6;
        const half = LOBE_W[i] * (0.35 + 0.4 * Rw());
        ctx.lineWidth = 0.6 + 0.5 * Rw();
        ctx.beginPath();
        for (let k = 0; k <= 10; k++) {
          const t = c - half + (2 * half * k) / 10;
          const r = capsuleRF(t, st) - inset - 0.8 * Math.sin(k * 1.3 + i) * Rw();
          if (k === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
          else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
        }
        ctx.stroke();
      }
    });
  }
  ctx.restore();

  // 4. капсула: слой ткани с толщиной — основной тон, светлая внутренняя кромка со стороны света;
  // у поражённых долей истончена и воспалена, у критических — разрывы с разволокнёнными краями
  const tears: [number, number][] = [];
  if (crit)
    LOBES.forEach((l, i) => {
      const dmg = lobeD(i);
      if (dmg <= 0.45) return;
      const Rt = rng(0x7ea5 + i * 53);
      const n = dmg > 0.8 ? 2 : 1;
      for (let q = 0; q < n; q++) {
        const c = l.a + (Rt() - 0.5) * LOBE_W[i] * 1.1 + (q === 1 ? 0.3 * Math.sign(Rt() - 0.5) : 0);
        const half = 0.05 + 0.07 * dmg + 0.03 * Rt();
        tears.push([c - half, c + half]);
      }
    });
  const inTear = (t: number): boolean => tears.some(([a, b]) => wrap(t - a) >= 0 && wrap(b - t) >= 0);
  const dmgAt = (t: number): number => {
    let d = dead;
    LOBES.forEach((l, j) => {
      d = Math.max(d, lobeD(j) * bell(t - l.a, 0.5));
    });
    return d;
  };
  // цвет по окружности — коническим градиентом: одна заливка на участок, стыков нет
  const conic = (stop: (t: number) => string): CanvasGradient | string => {
    if (typeof ctx.createConicGradient !== 'function') return stop(0);
    const g = ctx.createConicGradient(0, 0, 0);
    for (let q = 0; q <= 48; q++) g.addColorStop(q / 48, stop((q / 48) * TAU));
    return g;
  };
  const bandFill = conic((t) => css(mix(O.rim, crit ? O.necrosis : O.inflamed, Math.min(1, dmgAt(t) * 0.8)), 0.93));
  const edgeFill = conic((t) => {
    const lit = 0.5 + 0.5 * Math.cos(t - LIGHT_A);
    return css(mix(O.lobule, O.rim, 0.3 + 0.5 * dmgAt(t)), (0.22 + 0.45 * lit) * (1 - 0.6 * dead));
  });
  // участки капсулы между разрывами: полоса переменной ширины — один многоугольник на участок
  const NS = 240;
  const runs: number[][] = [];
  {
    let first = 0;
    for (let q = 0; q < NS; q++)
      if (inTear((q / NS) * TAU)) {
        first = q;
        break;
      }
    let cur: number[] = [];
    for (let k = 0; k <= NS; k++) {
      const q = (first + k) % NS;
      const t = (q / NS) * TAU + (first + k >= NS ? TAU : 0);
      if (inTear(t)) {
        if (cur.length > 1) runs.push(cur);
        cur = [];
      } else cur.push(t);
    }
    if (cur.length > 1) runs.push(cur);
  }
  const band = (
    ts: number[],
    rOut: (t: number) => number,
    rIn: (t: number) => number,
    fill: CanvasGradient | string,
  ): void => {
    ctx.beginPath();
    ts.forEach((t, q) => {
      const r = rOut(t);
      if (q === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    });
    for (let q = ts.length - 1; q >= 0; q--) {
      const t = ts[q];
      const r = rIn(t);
      ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const halfW = (t: number): number =>
    (2.5 - 1.1 * dmgAt(t) + 0.25 * Math.sin(9 * t + 0.7) + 0.15 * Math.sin(17 * t)) / 2;
  for (const ts of runs) {
    band(
      ts,
      (t) => capsuleRF(t, st) + halfW(t),
      (t) => capsuleRF(t, st) - halfW(t),
      bandFill,
    );
    // внутренняя кромка — светлее со стороны света: толщина слоя, а не рамка
    band(
      ts,
      (t) => capsuleRF(t, st) - halfW(t) + 0.75,
      (t) => capsuleRF(t, st) - halfW(t),
      edgeFill,
    );
  }
  // края разрывов: разволокнённые — короткие волокна наружу и внутрь, тёмный край ткани в просвете
  for (const [a, b] of tears) {
    const Rt = rng(Math.round((a + 7) * 1000));
    for (const e of [a, b]) {
      const re = capsuleRF(e, st);
      for (let q = 0; q < 3; q++) {
        const dir = e === a ? -1 : 1;
        const ang = e + dir * (0.02 + 0.05 * Rt());
        const rr = re + (Rt() - 0.5) * 2.4;
        const len = 1.4 + 1.8 * Rt();
        const out = (Rt() - 0.5) * 1.6;
        ctx.strokeStyle = css(mix(O.rim, O.necrosis, 0.6), 0.75);
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(Math.cos(e) * re, Math.sin(e) * re);
        ctx.lineTo(
          Math.cos(ang) * (rr + out) + Math.cos(e + (dir * Math.PI) / 2) * len * 0.3,
          Math.sin(ang) * (rr + out) + Math.sin(e + (dir * Math.PI) / 2) * len * 0.3,
        );
        ctx.stroke();
      }
    }
    ctx.strokeStyle = css(mix(O.necrosis, O.damage, 0.3), 0.8);
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (let q = 0; q <= 8; q++) {
      const t = a + ((b - a) * q) / 8;
      const r = capsuleRF(t, st) - 0.6 + (Rt() - 0.5) * 1.4;
      if (q === 0) ctx.moveTo(Math.cos(t) * r, Math.sin(t) * r);
      else ctx.lineTo(Math.cos(t) * r, Math.sin(t) * r);
    }
    ctx.stroke();
  }
  // уничтожен: пепельная вуаль — жизни нет
  if (dead > 0) {
    capsulePathF(ctx, st);
    ctx.fillStyle = css(mix(O.critical, O.necrosis, 0.45), 0.42 * dead);
    ctx.fill();
  }
  ctx.restore();
  return { canvas: cv, res: K };
}

/**
 * Преддверие органа F отдельной канвой: просвет сосуда доходит до грани во всю высоту проёма стенки —
 * продолжение сосуда, а не новый проход. Лежит ПОД кровью (кровь течёт в нём и гаснет уже под
 * непрозрачным телом органа), тело органа — над кровью. Канва и преобразование — как у `paintOrganF`.
 *
 * @param cv канва
 * @param pal палитра игры
 * @param K плотность растра
 * @param st состояние
 */
export function paintVestibuleF(
  cv: HTMLCanvasElement,
  pal: Palette,
  K: number,
  st: OrganPaint,
): { canvas: HTMLCanvasElement; res: number } {
  const living = pal.living;
  if (living === undefined) throw new Error('organ-art: у палитры нет тонов живого поля');
  const F = living.field;
  const D = Math.ceil(2 * ORGAN_HALF * K);
  if (cv.width !== D || cv.height !== D) {
    cv.width = D;
    cv.height = D;
  }
  const ctx = cv.getContext('2d');
  if (ctx === null) throw new Error('organ-art: нет контекста Canvas2D');
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, D, D);
  ctx.setTransform(K * ORGAN_SCALE, 0, 0, K * ORGAN_SCALE, D / 2, D / 2);
  const dead = st.level === 'destroyed' ? st.fall : 0;
  // преддверие: просвет сосуда доходит до грани во всю высоту проёма стенки — продолжение сосуда,
  // а не новый проход; к концам проёма мягко уходит в ткань
  {
    const x0 = -32 / ORGAN_SCALE;
    const H = 27;
    const g = ctx.createLinearGradient(x0, 0, -FACE_X + 2, 0);
    const lum = mix(F.lumen, F.plasma2, 0.25 + 0.5 * dead);
    g.addColorStop(0, css(lum, 0.9));
    g.addColorStop(1, css(lum, 0.72));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x0, -H);
    for (let q = 0; q <= 24; q++) {
      const y = -H + (2 * H * q) / 24;
      const t = Math.atan2(y, -FACE_X);
      const xr = Math.cos(t) * capsuleRF(t, st) + 1.2;
      // края проёма скруглены: к концам преддверие сужается к капсуле
      const edge = Math.max(0, (Math.abs(y) - (H - 12)) / 12);
      ctx.lineTo(Math.min(xr, x0 + (xr - x0) * (1 - edge * edge) + 0.01), y);
    }
    ctx.lineTo(x0, H);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
  return { canvas: cv, res: K };
}

/**
 * Реакция органа F на прорыв: тёмный серп по капсуле у участка контакта и короткий «синяк» под ней
 * внутрь — местно, со стороны ряда, откуда пришло тело. Светлая только тонкая кромка. У уничтоженного —
 * механический след останка (пепельный, без красной кромки): контакт есть, жизни нет.
 *
 * @param OT графика над телами (координаты поля)
 * @param C центр органа, px поля
 * @param a угол участка контакта на капсуле
 * @param kk сила 0…1 (по возрасту)
 * @param level уровень органа
 * @param lobes урон долей
 * @param living тона живого поля
 * @param fall оседание органа сейчас (0…1, как у рисунка)
 */
export function drawSickle(
  OT: Graphics,
  C: { x: number; y: number },
  a: number,
  kk: number,
  level: OrganLevel,
  lobes: number[],
  living: NonNullable<Palette['living']>,
  fall: number,
): void {
  const dead = level === 'destroyed';
  const st0: OrganPaint = { level, lobes, life: null, amp: 0, hits: [], fall };
  const HALF = 0.4;
  const N = 16;
  const outer: number[] = [];
  const inner: number[] = [];
  const deep: number[] = [];
  for (let q = 0; q <= N; q++) {
    const t = a - HALF + (2 * HALF * q) / N;
    const prof = Math.sin((Math.PI * q) / N);
    const R = capsuleRF(t, st0) * ORGAN_SCALE;
    outer.push(C.x + Math.cos(t) * (R + 0.8 + 3.4 * prof), C.y + Math.sin(t) * (R + 0.8 + 3.4 * prof));
    inner.push(C.x + Math.cos(t) * (R - 1.1), C.y + Math.sin(t) * (R - 1.1));
    deep.push(C.x + Math.cos(t) * (R - 1.1 - 3.6 * prof), C.y + Math.sin(t) * (R - 1.1 - 3.6 * prof));
  }
  const band = (a1: number[], a2: number[]): number[] => {
    const out = [...a1];
    for (let i = a2.length - 2; i >= 0; i -= 2) out.push(a2[i], a2[i + 1]);
    return out;
  };
  const col = dead ? living.effect.ash : living.effect.breachDark;
  // синяк под капсулой — слабее серпа, внутрь органа
  OT.poly(band(inner, deep)).fill({ color: col, alpha: (dead ? 0.22 : 0.34) * kk });
  OT.poly(band(outer, inner)).fill({ color: col, alpha: (dead ? 0.6 : 0.86) * kk });
  if (!dead) {
    OT.moveTo(outer[0], outer[1]);
    for (let i = 2; i < outer.length; i += 2) OT.lineTo(outer[i], outer[i + 1]);
    OT.stroke({ width: 0.9, color: living.effect.breach, alpha: 0.7 * kk, cap: 'round', join: 'round' });
  }
}

/**
 * Урон долей по прорывам: вес доли — близость угла входа к её углу; сумма урона масштабируется к
 * недостающему HP (как очаги мира игры: `carried`), доля — к трети максимума.
 *
 * @param entries прорывы с последнего полного HP: угол входа и урон ядру
 * @param missing недостающее HP сейчас
 * @param max максимум HP
 */
export function lobeDamage(entries: { a: number; damage: number }[], missing: number, max: number): number[] {
  const acc = LOBES.map(() => 0);
  let total = 0;
  for (const e of entries) {
    const w = LOBES.map((l) => bell(e.a - l.a, 1.1) + 0.05);
    const sw = w.reduce((a, b) => a + b, 0);
    w.forEach((x, i) => (acc[i] += (e.damage * x) / sw));
    total += e.damage;
  }
  const carried = total > missing ? missing / Math.max(1, total) : 1;
  return acc.map((d) => clamp01((d * carried) / (max / LOBES.length) / 0.9));
}
