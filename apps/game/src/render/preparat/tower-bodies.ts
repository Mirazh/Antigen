/**
 * Тела башен на поле «Препарата» (вид E с объёмом, `tower-art.ts`): основание, тело на сетке поверх
 * текстуры покоя, дыхание и действия — деформацией сетки, фагосома в макрофаге после фагоцитоза.
 *
 * Материал готовится один раз: канва покоя рисуется на башню и плотность (с объёмом — размытые тени
 * Canvas2D, это дорого), дальше кадр двигает только узлы сетки. Покой и «меньше движения» — сетка
 * стоит, буфер узлов не перезаливается. Текстура живёт, пока стоит башня и не сменилась плотность:
 * продажа, перенос и смена расстановки разрушают ровно её (`destroy(true)`), а не копят.
 */
import type { Graphics } from 'pixi.js';
import { CanvasSource, Container, MeshSimple, Sprite, Texture } from 'pixi.js';

import type { Palette } from '../palette';
import type { Act, TowerKind } from './tower-art';
import { ART_HALF, BREATH_T, MeshRig, cellHash, motionAmp, paintPlinth, paintTowerRest } from './tower-art';

/** Башня поля для тела: место, тип и поворот. */
export interface TowerPlace {
  /** Ключ места: тип и клетка — при той же записи вид переиспользуется. */
  key: string;
  kind: TowerKind;
  cx: number;
  cy: number;
  x: number;
  y: number;
  face: number;
}

/** Фагосома в теле макрофага: смещение от центра (экранное), радиус, непрозрачность. */
export interface Phagosome {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

/** Вид одной башни. */
export interface TowerView extends TowerPlace {
  rig: MeshRig;
  mesh: MeshSimple;
  plinth: Sprite;
  /** Текстура покоя этой башни (своя: поворот у каждой башни свой). */
  tex: Texture | null;
  /** Сдвиг фазы дыхания — от клетки: соседние башни не дышат вместе. */
  phase: number;
  /**
   * Тон тела у края по сектору сетки (макрофаг): цитоплазма на 5 px глубже контура — за полосой
   * мембраны и тенью толщины. Им отросток закрывает устье и им же залит: тело и отросток — одна масса.
   */
  mouth: Uint32Array | null;
}

/** Ключ кэша оснований: у тучной кольцо — эллипс вдоль тела, у прочих — круг. */
function plinthKey(kind: TowerKind, face: number, K: number): string {
  return `${kind}:${kind === 'mast_cell' ? face.toFixed(3) : 0}:${K}`;
}

/**
 * Тела башен.
 */
export class TowerBodies {
  private readonly pal: Palette;
  private readonly plinths: Container;
  private readonly bodies: Container;
  private readonly phagoG: Graphics;
  /** Виды по слоту расстановки; `null` — у башни нет тела этого вида (тип вне четырёх). */
  private views: (TowerView | null)[] = [];
  private readonly plinthTex = new Map<string, Texture>();
  private K = 1;
  /** Счётчики для проверок и замера: перерисовок канв покоя и живых текстур тел. */
  readonly counts = { restPaints: 0, meshUploads: 0 };
  /**
   * Доля дыхания 0…1: при включении «меньше движения» уходит, при выключении входит за 0,4 с — узлы
   * не прыгают в покой и из покоя. Действий в «меньше движения» нет вовсе (сокращённая подача E).
   */
  private amp = -1;

  constructor(pal: Palette, plinths: Container, bodies: Container, phagoG: Graphics) {
    this.pal = pal;
    this.plinths = plinths;
    this.bodies = bodies;
    this.phagoG = phagoG;
  }

  /** Виды башен по слоту расстановки. */
  get list(): readonly (TowerView | null)[] {
    return this.views;
  }

  /** Живых текстур: тела и основания — для проверки, что ресурсы не копятся. */
  textures(): number {
    return this.views.filter((v) => v !== null && v.tex !== null).length + this.plinthTex.size;
  }

  /**
   * Новая расстановка: вид остаётся у башни, чьё место и тип не сменились; ушедшие разрушаются.
   *
   * @param places башни по слоту расстановки
   */
  set(places: readonly (TowerPlace | null)[]): void {
    const old = new Map<string, TowerView>();
    for (const v of this.views) if (v !== null) old.set(v.key, v);
    const next: (TowerView | null)[] = [];
    for (const p of places) {
      if (p === null) {
        next.push(null);
        continue;
      }
      const keep = old.get(p.key);
      if (keep !== undefined) {
        old.delete(p.key);
        next.push(keep);
        continue;
      }
      next.push(this.make(p));
    }
    for (const v of old.values()) this.drop(v);
    this.views = next;
    // порядок детей — порядок слотов: у соседей сверху тот же, что в расстановке
    for (const v of next) {
      if (v === null) continue;
      this.plinths.addChild(v.plinth);
      this.bodies.addChild(v.mesh);
    }
    this.trimPlinths();
  }

  private make(p: TowerPlace): TowerView {
    const rig = new MeshRig(p.kind, p.face);
    const mesh = new MeshSimple({ texture: Texture.EMPTY, vertices: rig.vertices, uvs: rig.uvs, indices: rig.indices });
    // буфер узлов перезаливается только когда сетка сдвинулась (`frame`), а не каждый кадр
    mesh.autoUpdate = false;
    mesh.position.set(p.x, p.y);
    const plinth = new Sprite(Texture.EMPTY);
    plinth.anchor.set(0.5);
    plinth.position.set(p.x, p.y);
    const v: TowerView = { ...p, rig, mesh, plinth, tex: null, phase: cellHash(p.cx, p.cy, 3), mouth: null };
    this.paint(v);
    return v;
  }

  /** Канва покоя и основание при нынешней плотности; узлы сетки — UV этой канвы. */
  private paint(v: TowerView): void {
    const art = paintTowerRest(this.pal, v.kind, this.K, v.face);
    this.counts.restPaints++;
    v.tex?.destroy(true);
    v.tex = new Texture({ source: new CanvasSource({ resource: art.canvas, resolution: art.res }) });
    v.rig.uvFor(art.canvas.width, art.res);
    v.mesh.texture = v.tex;
    v.mesh.geometry.uvs = v.rig.uvs;
    v.mesh.vertices = v.rig.vertices;
    v.mouth = v.kind === 'macrophage' ? sampleMouth(art.canvas, art.res, v.rig.rim0) : null;
    const key = plinthKey(v.kind, v.face, this.K);
    let pt = this.plinthTex.get(key);
    if (pt === undefined) {
      const pa = paintPlinth(this.pal, v.kind, this.K, v.face);
      pt = new Texture({ source: new CanvasSource({ resource: pa.canvas, resolution: pa.res }) });
      this.plinthTex.set(key, pt);
    }
    v.plinth.texture = pt;
  }

  private drop(v: TowerView): void {
    v.mesh.destroy();
    v.plinth.destroy();
    v.tex?.destroy(true);
    v.tex = null;
  }

  /** Основания, которыми больше не пользуется ни одна башня, — разрушить. */
  private trimPlinths(): void {
    const used = new Set<string>();
    for (const v of this.views) if (v !== null) used.add(plinthKey(v.kind, v.face, this.K));
    for (const [k, t] of this.plinthTex) {
      if (used.has(k)) continue;
      t.destroy(true);
      this.plinthTex.delete(k);
    }
  }

  /**
   * Новая плотность растра: канвы покоя заново (с нужной плотностью — иначе тело мылится или
   * переплачивает память).
   *
   * @param K плотность
   */
  setDensity(K: number): void {
    if (K === this.K) return;
    this.K = K;
    for (const t of this.plinthTex.values()) t.destroy(true);
    this.plinthTex.clear();
    for (const v of this.views) if (v !== null) this.paint(v);
  }

  /** Плотность канв тел. */
  get density(): number {
    return this.K;
  }

  /**
   * Фаза дыхания башни: функция времени показа и места — кадр повторим.
   *
   * @param v вид
   * @param P время показа, с
   * @param reduced «меньше движения» — без дыхания
   */
  breathOf(v: TowerView, P: number, reduced: boolean): number | null {
    const T = BREATH_T[v.kind];
    if (reduced || T === 0) return null;
    return ((((P + v.phase * T) / T) % 1) + 1) % 1;
  }

  /**
   * Кадр тел: дыхание и действия — узлами сетки, фагосомы — поверх тела макрофага.
   *
   * @param P время показа, с
   * @param dt длина кадра, с (на паузе — 0)
   * @param reduced «меньше движения»
   * @param actsOf действия башни слота
   * @param phagoOf фагосомы башни слота
   */
  frame(
    P: number,
    dt: number,
    reduced: boolean,
    actsOf: (slot: number) => Act[],
    phagoOf: (slot: number) => Phagosome[],
  ): void {
    const want = reduced ? 0 : 1;
    // первый кадр — сразу в режиме; дальше — плавно
    this.amp = motionAmp(this.amp, want, dt);
    const G = this.phagoG;
    G.clear();
    const living = this.pal.living;
    this.views.forEach((v, slot) => {
      if (v === null) return;
      const acts = actsOf(slot);
      const was = v.rig.still;
      v.rig.pose(this.breathOf(v, P, this.amp <= 0), acts, this.amp);
      if (!(was && v.rig.still)) {
        // узлы сдвинулись (или только что вернулись в покой) — буфер узлов перезаливается
        v.mesh.vertices = v.rig.vertices;
        this.counts.meshUploads++;
      }
      if (v.kind !== 'macrophage' || living === undefined) return;
      for (const p of phagoOf(slot)) {
        // фагосома: переваривается внутри тела — тон погибшего к ядру клетки, гаснет
        G.circle(v.x + p.x, v.y + p.y, p.r).fill({
          color: mixColor(living.microbe.dead, living.cell.nucleus, 0.3),
          alpha: 0.78 * p.alpha,
        });
        G.circle(v.x + p.x, v.y + p.y, p.r).stroke({ width: 0.7, color: living.cell.nucleus, alpha: 0.5 * p.alpha });
        G.circle(v.x + p.x - p.r * 0.25, v.y + p.y - p.r * 0.25, p.r * 0.35).fill({
          color: living.cell.vacuole,
          alpha: 0.65 * p.alpha,
        });
      }
    });
  }

  /** Разрушить всё: смена сцены и перезапуск. */
  destroy(): void {
    for (const v of this.views) if (v !== null) this.drop(v);
    this.views = [];
    for (const t of this.plinthTex.values()) t.destroy(true);
    this.plinthTex.clear();
  }

  /** Полупоперечник канвы тела — для проверок кадра. */
  static readonly half = ART_HALF;
}

/**
 * Тон тела у края по секторам сетки: пиксель канвы покоя на 5 px поля глубже контура.
 *
 * @param cv канва покоя
 * @param K плотность канвы
 * @param rim0 контур покоя по сектору, px поля
 */
function sampleMouth(cv: HTMLCanvasElement, K: number, rim0: Float32Array): Uint32Array | null {
  const ctx = cv.getContext('2d');
  if (ctx === null) return null;
  const D = cv.width;
  const img = ctx.getImageData(0, 0, D, D).data;
  const out = new Uint32Array(rim0.length);
  for (let s = 0; s < rim0.length; s++) {
    const a = (s / rim0.length) * Math.PI * 2;
    const r = Math.max(2, rim0[s] - 5);
    const x = Math.min(D - 1, Math.max(0, Math.round(D / 2 + Math.cos(a) * r * K)));
    const y = Math.min(D - 1, Math.max(0, Math.round(D / 2 + Math.sin(a) * r * K)));
    const i = (y * D + x) * 4;
    out[s] = (img[i] << 16) | (img[i + 1] << 8) | img[i + 2];
  }
  return out;
}

/**
 * Тон тела у края в экранном угле `th` — между секторами смешан.
 *
 * @param mouth тона по секторам
 * @param th угол
 */
export function mouthAt(mouth: Uint32Array, th: number): number {
  const n = mouth.length;
  let u = (((th % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * (n / (Math.PI * 2));
  if (u >= n) u -= n;
  const i = Math.floor(u);
  return mixColor(mouth[i], mouth[(i + 1) % n], u - i);
}

/** Смешать два цвета `0xRRGGBB`. */
export function mixColor(a: number, b: number, k: number): number {
  const r = Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * k);
  const g = Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k);
  const bb = Math.round((a & 255) + ((b & 255) - (a & 255)) * k);
  return (r << 16) | (g << 8) | bb;
}
