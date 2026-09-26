/**
 * Движение тел «Препарата» (D291; ART, раздел 4.5): сетки тела, их деформация по кадру и курс.
 *
 * Перенесено из исследования живого поля (`proto/render2.js`, ветка v4, коммит `bd3ab90`) с
 * сохранением чисел. Отличие одно, и оно принципиальное: демо брало курс тела по пути ВПЕРЁД — сцена
 * знала траекторию заранее. Игра будущего не знает (D130), поэтому курс здесь — хорда по ИСТОРИИ
 * позиций существа (`PoseTrack`), а поперечное смещение на изломе сглаживается по той же истории.
 *
 * Всё здесь — косметика реального времени: координаты ядра не меняются, фаза каждого колебания — от
 * id существа, ничто не бьётся чаще 2 Гц (C18.4). В режиме «меньше движения» тела стоят.
 */
import type { Container } from 'pixi.js';
import { MeshSimple, Texture } from 'pixi.js';

import type { BodyGeom, BodySpec } from './bodies';
import { shellBin } from './bodies';

const TAU = Math.PI * 2;

/** Узлов по кругу у круглой сетки. */
const RN = 32;
/** Столбцов у полосы вдоль оси тела. */
const SM = 20;

/**
 * Круглая сетка: центр и кольцо по вписанной окружности текстуры. Позиции — в единицах поля.
 */
export function roundMesh(): MeshSimple {
  const pos = new Float32Array((RN + 1) * 2);
  const uvs = new Float32Array((RN + 1) * 2);
  const idx = new Uint32Array(RN * 3);
  uvs[0] = 0.5;
  uvs[1] = 0.5;
  for (let k = 0; k < RN; k++) {
    const q = (k / RN) * TAU;
    uvs[2 + 2 * k] = 0.5 + 0.5 * Math.cos(q);
    uvs[3 + 2 * k] = 0.5 + 0.5 * Math.sin(q);
    idx[3 * k] = 0;
    idx[3 * k + 1] = 1 + k;
    idx[3 * k + 2] = 1 + ((k + 1) % RN);
  }
  return new MeshSimple({ texture: Texture.WHITE, vertices: pos, uvs, indices: idx });
}

/** Полоса вдоль оси тела: SM столбцов, два ряда (верх и низ текстуры). */
export function stripMesh(): MeshSimple {
  const n = (SM + 1) * 2;
  const pos = new Float32Array(n * 2);
  const uvs = new Float32Array(n * 2);
  const idx = new Uint32Array(SM * 6);
  for (let i = 0; i <= SM; i++) {
    uvs[4 * i] = i / SM;
    uvs[4 * i + 1] = 0;
    uvs[4 * i + 2] = i / SM;
    uvs[4 * i + 3] = 1;
  }
  for (let i = 0; i < SM; i++) {
    const a = 2 * i;
    idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], 6 * i);
  }
  return new MeshSimple({ texture: Texture.WHITE, vertices: pos, uvs, indices: idx });
}

/** Метка «сетка уже неподвижна при этом размере»: буфер вершин не перезаливается. */
const STILL = new WeakMap<MeshSimple, number>();

/**
 * Круглая сетка: радиус каждого угла масштабируется функцией f(q).
 *
 * @param m сетка
 * @param D сторона текстуры в единицах поля
 * @param f множитель радиуса по углу
 * @param still сетка неподвижна (reduced motion): буфер не трогается, если уже стоит
 */
export function deformRound(m: MeshSimple, D: number, f: (q: number) => number, still = false): void {
  if (still && STILL.get(m) === D) {
    m.autoUpdate = false;
    return;
  }
  STILL.set(m, still ? D : 0);
  m.autoUpdate = true;
  const v = m.vertices;
  const R = D / 2;
  v[0] = 0;
  v[1] = 0;
  for (let k = 0; k < RN; k++) {
    const q = (k / RN) * TAU;
    const r = R * f(q);
    v[2 + 2 * k] = Math.cos(q) * r;
    v[3 + 2 * k] = Math.sin(q) * r;
  }
}

/**
 * Полоса: столбец u сдвигается функцией f(u) → [u′, сдвиг поперёк, масштаб поперёк].
 *
 * @param m сетка
 * @param D сторона текстуры в единицах поля
 * @param f деформация столбца
 * @param still сетка неподвижна
 */
export function deformStrip(m: MeshSimple, D: number, f: (u: number) => [number, number, number], still = false): void {
  if (still && STILL.get(m) === D) {
    m.autoUpdate = false;
    return;
  }
  STILL.set(m, still ? D : 0);
  m.autoUpdate = true;
  const v = m.vertices;
  const H = D / 2;
  for (let i = 0; i <= SM; i++) {
    const [u, dy, k] = f((i / SM - 0.5) * D);
    v[4 * i] = u;
    v[4 * i + 1] = -H * k + dy;
    v[4 * i + 2] = u;
    v[4 * i + 3] = H * k + dy;
  }
}

/** Шесть фаз колебаний существа — постоянные, от его номера. */
export function phases(id: number): number[] {
  return [0, 1, 2, 3, 4, 5].map((i) => {
    const v = Math.sin(id * 12.9898 + i * 78.233) * 43758.5453;
    return (v - Math.floor(v)) * TAU;
  });
}

export const smooth01 = (v: number): number => {
  v = Math.min(1, Math.max(0, v));
  return v * v * (3 - 2 * v);
};

/** Сколько последних позиций держит история курса. */
const TRACK = 12;

/**
 * История позиций существа для курса по хорде (D130: только прошлое).
 *
 * Позиции ядра приходят раз в тик; курс берётся хордой между текущей позицией и позицией, отстоящей
 * по пути на полдлины тела назад, — вытянутое тело на изгибе поворачивает плавно, а не рывком.
 */
export class PoseTrack {
  private readonly xs = new Float64Array(TRACK);
  private readonly ys = new Float64Array(TRACK);
  private n = 0;
  private head = 0;
  /** Сглаженный курс, рад. */
  heading = 0;
  private started = false;

  /**
   * Запомнить позицию тика (в пикселях поля). Повтор той же позиции — стоянка: не пишется.
   *
   * @param x позиция
   * @param y позиция
   */
  push(x: number, y: number): void {
    if (this.n > 0) {
      const last = (this.head + TRACK - 1) % TRACK;
      if (Math.abs(this.xs[last] - x) < 1e-6 && Math.abs(this.ys[last] - y) < 1e-6) return;
    }
    this.xs[this.head] = x;
    this.ys[this.head] = y;
    this.head = (this.head + 1) % TRACK;
    if (this.n < TRACK) this.n++;
  }

  /**
   * Курс по хорде на `back` пикселей пути назад от точки (x, y); если истории мало — по последнему шагу.
   *
   * @param x нарисованная точка тела
   * @param y нарисованная точка тела
   * @param back длина хорды назад, px
   */
  chord(x: number, y: number, back: number): number {
    let px = x;
    let py = y;
    let acc = 0;
    let found = false;
    for (let i = 1; i <= this.n; i++) {
      const j = (this.head + TRACK - i) % TRACK;
      const qx = this.xs[j];
      const qy = this.ys[j];
      acc += Math.hypot(px - qx, py - qy);
      px = qx;
      py = qy;
      if (acc >= back) {
        found = true;
        break;
      }
    }
    const dx = x - px;
    const dy = y - py;
    if (!found && Math.hypot(dx, dy) < 0.5) return this.heading;
    const h = Math.atan2(dy, dx);
    if (!this.started) {
      this.heading = h;
      this.started = true;
    }
    return h;
  }

  /**
   * Сгладить курс к цели: не больше `rate` рад за секунду кадра, без скачка через ±π.
   *
   * @param target курс по хорде
   * @param dt секунды кадра
   * @param rate скорость поворота, рад/с
   */
  steer(target: number, dt: number, rate = 6): number {
    let d = target - this.heading;
    d -= TAU * Math.round(d / TAU);
    const max = rate * dt;
    this.heading += Math.abs(d) <= max ? d : Math.sign(d) * max;
    return this.heading;
  }
}

/** Сетки тела на его контейнере: круглая и полоса заводятся по требованию. */
export interface BodyMeshes {
  ct: Container;
  mr: MeshSimple | null;
  ms: MeshSimple | null;
}

/**
 * Натянуть текстуру тела на сетку и деформировать её по кадру (D291; ART, раздел 4.5): волна по
 * вытянутому телу от головы к хвосту, «дыхание» долей дробящегося в противофазе, «дыхание» и редкие
 * тычки круглого. Общая для поля и отладочной страницы фенотипов.
 *
 * @param v сетки тела
 * @param G геометрия тела
 * @param b спецификация тела
 * @param tex текстура тела
 * @param t время косметики, с
 * @param ph фазы существа
 * @param live движение включено (не режим «меньше движения»)
 * @param rigid отладочный флаг «Жёсткость» (D298)
 * @param hitNow тело сейчас в кадровой вмятине — тычки молчат
 * @returns видимая сетка, покачивание оси, волна по телу и сдвиг заднего полюса вдоль оси (для оснований
 *   жгутиков: у дробящегося задняя доля ходит «гусеницей», и жгутики с её хвоста идут вместе с ней, D305)
 */
export function animateBody(
  v: BodyMeshes,
  G: BodyGeom,
  b: BodySpec,
  tex: Texture,
  t: number,
  ph: readonly number[],
  live: boolean,
  rigid: boolean,
  hitNow: boolean,
): { mesh: MeshSimple; wig: number; und: ((u: number) => number) | null; tail: number } {
  const strip = G.kind === 'long' || G.kind === 'split';
  let m: MeshSimple;
  if (strip) {
    if (v.ms === null) {
      v.ms = stripMesh();
      v.ct.addChild(v.ms);
    }
    m = v.ms;
    if (v.mr) v.mr.visible = false;
  } else {
    if (v.mr === null) {
      v.mr = roundMesh();
      v.ct.addChild(v.mr);
    }
    m = v.mr;
    if (v.ms) v.ms.visible = false;
  }
  m.visible = true;
  if (m.texture !== tex) m.texture = tex;
  const D = tex.width;
  let wig = 0;
  let und: ((u: number) => number) | null = null;
  let tail = 0;
  if (G.kind === 'long') {
    wig = live ? 0.07 * Math.sin(TAU * 0.9 * t + ph[2] + 1.2) : 0;
    const L = G.L;
    const w = TAU * Math.min(1.9, 1.2 * b.speed);
    if (live) {
      const phase = ph[3];
      und = (u: number): number =>
        1.5 *
        Math.pow(Math.min(1.2, Math.max(0, (L / 2 - u) / L)), 1.5) *
        Math.sin((TAU * u) / (1.1 * L) + w * t + phase);
    }
    const f = und;
    deformStrip(m, D, (u) => [u, f ? f(u) : 0, 1], !live);
  } else if (G.kind === 'split') {
    const amp = live ? 1 : 0;
    const q = TAU * 0.7 * t + ph[3];
    const dw = 0.06 * amp * Math.sin(q);
    const dd = 0.8 * amp * Math.sin(q);
    const a = G.a;
    // столбцы задней доли (wf = 0) сдвигаются на −dd: туда же уходит её хвост
    tail = -dd;
    deformStrip(
      m,
      D,
      (u) => {
        const f = Math.min(1, Math.max(0, (u + 0.3 * a) / (0.6 * a)));
        const wf = f * f * (3 - 2 * f);
        return [u + dd * (2 * wf - 1), 0, 1 - dw + 2 * dw * wf];
      },
      !live,
    );
  } else {
    const soft = rigid ? [1, 0.66, 0.33, 0][shellBin(G.shell)] : 1;
    const wob = !live ? 0 : soft;
    let pk = 0;
    let th = 0;
    if (live && !hitNow) {
      const P = 6 + 4 * (ph[5] / TAU);
      const T0 = t + 3 * ph[4];
      const tp = T0 - Math.floor(T0 / P) * P;
      th = ph[0] + 2.4 * Math.floor(T0 / P);
      if (tp < 0.6) {
        pk =
          0.12 *
          soft *
          (tp < 0.12 ? Math.sin((Math.PI / 2) * (tp / 0.12)) : Math.exp(-8 * (tp - 0.12)) * Math.cos(9 * (tp - 0.12)));
      }
    }
    const ph4 = ph[4];
    const ph5 = ph[5];
    deformRound(
      m,
      D,
      (q) => {
        let dq = q - th;
        dq -= TAU * Math.round(dq / TAU);
        return (
          1 +
          wob * (0.065 * Math.sin(2 * q + TAU * 0.2 * t + ph4) + 0.03 * Math.sin(3 * q - TAU * 0.15 * t + ph5)) -
          (pk ? pk * Math.exp(-((dq / 0.42) ** 2)) : 0)
        );
      },
      wob === 0 && !pk,
    );
  }
  return { mesh: m, wig, und, tail };
}
