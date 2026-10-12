/**
 * Боевая подача «Препарата» — вид E исследования «Башни и бой» (`proto/src/paint-e.ts`): действия
 * башен, контакты и попадания, статусы, гибель и поле тучной. Источник — записи `CombatLog` (журнал
 * ядра), а не расписание сцены; время — реальное время мира `P` (стоит на паузе).
 *
 * Что и где (README исследования, «Башни в E» и «Соответствие эффектов событиям»):
 * - **две ступени обратной связи** (D290): яркий акцент — не чаще 2 Гц на источник; подавленная
 *   вспышка — спокойный акцент рабочего края башни и отметка контакта на каждом задетом. Удар по уже
 *   обнулённой цели — только акцент источника: действие было, урона нет;
 * - **макрофаг**: отросток — продолжение тела; основание лежит на настоящем контуре тела этого кадра
 *   (с дыханием и действием), края выходят галтелью, обводка начинается там, где край покидает тело;
 *   убивший удар продолжается фагоцитозом;
 * - **нейтрофил**: площадь удара — сразу в фактическом размере вокруг цели и гаснет на месте, край не
 *   расширяется; опалина — на каждом фактически задетом;
 * - **комплемент**: мгновенный след капель от поры к цели (урон мгновенный, D85: летящая капля
 *   приходила бы после урона) — гаснет от источника к цели за 100 мс; контакт — в миг попадания;
 * - **тучная**: поле — клетки, которые печёт ядро (`bakeTowerField`), тихой заливкой одной силы:
 *   перекрытие не гуще, сила не складывается; точный контур и клетки — при выборе и при размещении;
 * - **гибель**: фагоцитоз, окислительный разрыв, разрушение оболочки — по записи `DEATH`; распад
 *   дробящегося — тайминг игры (`splitFrame`, D285), но неживыми долями: живого потомства в фазе 0 нет;
 * - **статусы**: один знак горения без счёта стаков, вязкая плёнка замедления по тыльной стороне.
 */
import type { Graphics as GraphicsT } from 'pixi.js';
import { CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js';

import { CELL_PX } from '../app';
import type { Palette } from '../palette';
import type { BodySpec } from './bodies';
import { bodyGeom, rotates } from './bodies';
import type { CombatLog, DeathRec, Pose, ShotRec } from './combat';
import { DYING, RESIDUE } from './combat';
import { splitFrame } from './split';
import type { Act } from './tower-art';
import { ACT_LEN } from './tower-art';
import type { Phagosome, TowerBodies, TowerView } from './tower-bodies';
import { mixColor, mouthAt } from './tower-bodies';

const TAU = Math.PI * 2;

/** Длины эффектов E, с реального времени. */
const LEN = {
  pod: 0.22,
  podTouch: 0.08,
  strike: 0.12,
  burst: 0.18,
  burstFill: 0.1,
  link: 0.07,
  scorch: 0.24,
  trail: 0.1,
  splash: 0.12,
  pores: 0.28,
  calm: 0.16,
};
/** Сила спокойного действия тела при подавленной вспышке. */
const CALM_W = 0.35;

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
/** Детерминированная доля от целого — косметика, ГСЧ ядра не трогается. */
export const hash01 = (n: number): number => {
  let t = (n * 0x9e3779b1) >>> 0;
  t = Math.imul(t ^ (t >>> 16), 0x85ebca6b);
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35);
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
};
const unit = (x: number, y: number): [number, number] => {
  const d = Math.hypot(x, y) || 1;
  return [x / d, y / d];
};
const angDist = (a: number, b: number): number => {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
};

/** Живое тело на поле: где нарисовано, курс и геометрия. */
export interface LiveBody {
  x: number;
  y: number;
  r: number;
  h: number;
  spec: BodySpec;
  /** Ключ вида тела — для кэша текстур статусов. */
  key: number;
}

/** Что рисовальщик берёт у мира. */
export interface FxDeps {
  pal: Palette;
  /** Ширина карты, клетки: номера клеток покрытия — по ней. */
  mapWidth: number;
  log: CombatLog;
  bodies: TowerBodies;
  /** Живое тело по id или `null`, если на поле его нет. */
  live(id: number): LiveBody | null;
  /** Обойти живые тела: id и место. */
  eachLive(fn: (id: number, b: LiveBody) => void): void;
  /** Текстура живого тела — для перехода в неживое в первые 80 мс гибели. */
  bodyTex(spec: BodySpec, key: number): Texture;
  /** Остаток гибели дожил: рождение и угасание, с (оснастка проверок D290). */
  noteResidue(born: number, end: number): void;
}

/** Покрытие поля тучной: клетки карты и скруглённый контур объединения. */
export interface FieldCover {
  cells: number[];
  loops: [number, number][][];
}

/**
 * Рисовальщик боя.
 */
export class CombatFx {
  /** Поле тучной и заливка всплеска — под основаниями и телами. */
  readonly under = new Graphics();
  /** Гибель — под живыми телами врагов. */
  readonly dead = new Container();
  /** Отростки макрофагов — над телами башен, под врагами. */
  readonly pods = new Graphics();
  /** Статусы — над телами врагов. */
  /**
   * Статусы — спрайтами над телами врагов: знак горения и плёнка замедления. Рисунок E, но
   * текстурами: при сотнях врагов векторные знаки каждый кадр стоили около 4 мс на стенде нагрузки.
   */
  readonly status = new Container();
  private readonly statusPool: Sprite[] = [];
  /** Текстуры статусов по ключу; `wave` — волна, в которой текстура последний раз понадобилась. */
  private readonly statusTex = new Map<string, { tex: Texture; wave: number }>();
  private wave = 0;
  private K = 1;
  /**
   * Часы дрейфа — гранул поля тучной и покачивания знака горения: идут со временем показа, в «меньше
   * движения» стоят. Замирают на месте, а не прыгают к начальной фазе.
   */
  private driftT = 0;
  private lastP = Number.NaN;
  /** Штрихи, опалины, след капель, контакты, акценты. */
  readonly fx = new Graphics();
  private readonly deadG = new Graphics();
  private readonly deadSprites = new Map<number, Sprite>();
  private readonly d: FxDeps;
  private cover: FieldCover = { cells: [], loops: [] };
  /** Сколько показано за последний кадр — для проверок. */
  readonly drawn = { bright: 0, calm: 0, empty: 0, deaths: 0, statuses: 0 };

  constructor(d: FxDeps) {
    this.d = d;
    this.dead.addChild(this.deadG);
  }

  /**
   * Покрытие полей тучных по нынешней расстановке.
   *
   * @param cover клетки и контур
   */
  setCover(cover: FieldCover): void {
    this.cover = cover;
  }

  /**
   * Действия башни слота, ещё идущие: показанные и снявшие HP — в полную силу, прочие — спокойно. В
   * «меньше движения» тело их не показывает, но гасит не здесь, а долей движения тел (`TowerBodies`):
   * иначе переключение режима посреди действия рывком вернуло бы контур в покой.
   */
  actsOf(slot: number, P: number): Act[] {
    const v = this.d.bodies.list[slot];
    if (v === undefined || v === null) return [];
    const len = ACT_LEN[v.kind];
    if (len === 0) return [];
    const out: Act[] = [];
    const shots = this.d.log.shots;
    for (let i = shots.length - 1; i >= 0; i--) {
      const s = shots[i];
      if (P - s.t0 > len) break;
      if (s.slot !== slot || P < s.t0) continue;
      const at = this.aimOf(s);
      if (at === null) continue;
      out.push({ th: Math.atan2(at.y - v.y, at.x - v.x), a: P - s.t0, w: s.shown && landed(s) ? 1 : CALM_W });
    }
    return out;
  }

  /** Фагосомы в макрофаге слота: переваривание после фагоцитоза — остаток гибели. */
  phagoOf(slot: number, P: number): Phagosome[] {
    const v = this.d.bodies.list[slot];
    if (v === undefined || v === null || v.kind !== 'macrophage') return [];
    const out: Phagosome[] = [];
    for (const d of this.d.log.deaths) {
      if (d.family !== 'phago' || d.killer !== slot || d.pose === null || d.from === null || isSplit(d)) continue;
      const a = P - d.t0;
      if (a < DYING || a > DYING + RESIDUE) continue;
      const k = (a - DYING) / RESIDUE;
      const u = unit(d.pose.x - v.x, d.pose.y - v.y);
      out.push({ x: u[0] * 4.6, y: u[1] * 4.6, r: lerp(3.4, 2.4, k), alpha: 1 - smooth(k) });
    }
    return out;
  }

  /** Куда целился выстрел: у тела тика появления — место ядра, иначе — нарисованное тело. */
  private aimOf(s: ShotRec): { x: number; y: number } | null {
    if (s.at?.born === true) return s.at;
    return this.d.live(s.target) ?? s.at;
  }

  /** Цель для рисунка: тело тика появления — по месту ядра, иначе — живое, иначе — поза. */
  private targetOf(id: number, pose: Pose | null): LiveBody | null {
    if (pose?.born === true) return pose;
    return this.d.live(id) ?? pose;
  }

  /**
   * Кадр боя.
   *
   * @param P время показа, с
   * @param reduced «меньше движения»
   * @param exact показать точное покрытие полей тучных (выбрана тучная)
   * @param preview клетки покрытия тучной под курсором при размещении
   */
  draw(P: number, reduced: boolean, exact: boolean, preview: FieldCover | null): void {
    const step = Number.isNaN(this.lastP) ? 0 : Math.max(0, P - this.lastP);
    this.lastP = P;
    if (!reduced) this.driftT += step;
    const U = this.under;
    U.clear();
    this.fx.clear();
    this.pods.clear();
    this.drawn.bright = 0;
    this.drawn.calm = 0;
    this.drawn.empty = 0;
    this.drawField(exact);
    if (preview !== null) this.drawPreview(preview);
    for (const s of this.d.log.shots) if (s.resolved && P >= s.t0) this.drawShot(s, P, reduced);
    this.drawDeaths(P, reduced);
    this.drawStatuses();
  }

  // ── поле тучной ──

  private drawField(exact: boolean): void {
    const { pal } = this.d;
    const living = pal.living;
    if (living === undefined) return;
    const U = this.under;
    const w = this.d.mapWidth;
    // тихая заливка клеток ядра одной силы: где поле есть — одинаково, перекрытие не гуще
    for (const loop of this.cover.loops) {
      if (loop.length < 3) continue;
      U.poly(loop.flat()).fill({ color: pal.signal, alpha: 0.06 });
      U.poly(loop.flat()).stroke({ width: 1, color: pal.signal, alpha: exact ? 0 : 0.2 });
    }
    if (exact) {
      // точное покрытие: клетки, которые печёт ядро, и общий контур
      for (const c of this.cover.cells) {
        const x = (c % w) * CELL_PX;
        const y = Math.floor(c / w) * CELL_PX;
        U.rect(x + 1.5, y + 1.5, CELL_PX - 3, CELL_PX - 3).stroke({ width: 0.8, color: pal.signal, alpha: 0.45 });
      }
      for (const loop of this.cover.loops) if (loop.length >= 3) dashed(U, loop, pal.signal, 1.5, 0.9, 5, 3.5);
    }
    // гранулы секреции: по одной на клетку поля — плотность одна, где бы поля ни перекрывались;
    // дрейф медленный и непрерывный, без волн и ритма; в «меньше движения» стоят
    for (const c of this.cover.cells) {
      const cx = ((c % w) + 0.5) * CELL_PX;
      const cy = (Math.floor(c / w) + 0.5) * CELL_PX;
      const ph = TAU * hash01(c * 13 + 5);
      const T = 7 + 4 * hash01(c * 17 + 1);
      const a = ph + (TAU * this.driftT) / T;
      const ox = (hash01(c * 29) - 0.5) * 16 + 4 * Math.cos(a);
      const oy = (hash01(c * 31) - 0.5) * 16 + 3 * Math.sin(a * 1.3);
      U.circle(cx + ox, cy + oy, 0.95).fill({ color: living.cell.granule, alpha: 0.32 });
    }
  }

  /** Покрытие тучной под курсором при размещении: клетки и контур — ровно то, что испечёт ядро. */
  private drawPreview(c: FieldCover): void {
    const { pal } = this.d;
    const U = this.under;
    const w = this.d.mapWidth;
    for (const loop of c.loops) if (loop.length >= 3) U.poly(loop.flat()).fill({ color: pal.signal, alpha: 0.08 });
    for (const cell of c.cells) {
      const x = (cell % w) * CELL_PX;
      const y = Math.floor(cell / w) * CELL_PX;
      U.rect(x + 1.5, y + 1.5, CELL_PX - 3, CELL_PX - 3).stroke({ width: 0.8, color: pal.signal, alpha: 0.5 });
    }
    for (const loop of c.loops) if (loop.length >= 3) dashed(U, loop, pal.signal, 1.6, 0.95, 5, 3.5);
  }

  // ── выстрелы ──

  private drawShot(s: ShotRec, P: number, reduced: boolean): void {
    const a = P - s.t0;
    const tw = this.d.log.tower(s.slot);
    const tv = this.d.bodies.list[s.slot] ?? undefined;
    const { pal } = this.d;
    const living = pal.living;
    const iface = pal.iface;
    if (tw === undefined || tv === undefined || living === undefined || iface === undefined || s.dmg === 'signal')
      return;
    const F = this.fx;
    const ok = landed(s);
    const bright = s.shown && ok;
    const rim = (th: number): number => tv.rig.rimAt(th);
    const tgt = this.targetOf(s.target, s.at);
    if (tgt === null) return;
    const thT = Math.atan2(tw.y - tgt.y, tw.x - tgt.x);
    if (!bright) {
      // спокойная ступень: у источника — короткий акцент рабочего края к цели (неподвижный и в «меньше
      // движения»), у каждой фактически задетой цели — отметка контакта; по обнулённой — только источник
      if (a > LEN.calm) return;
      if (ok) this.drawn.calm++;
      else this.drawn.empty++;
      const k = reduced ? 1 : 1 - a / LEN.calm;
      const thS = Math.atan2(tgt.y - tw.y, tgt.x - tw.x);
      const rr = rim(thS) + 1.6;
      arcPath(F, tw.x, tw.y, rr, thS - 0.5, thS + 0.5).stroke({
        width: 4.4,
        color: iface.surface,
        alpha: 0.6 * k,
        cap: 'round',
      });
      arcPath(F, tw.x, tw.y, rr, thS - 0.5, thS + 0.5).stroke({
        width: 2.4,
        color: pal[tw.dmg],
        alpha: 0.92 * k,
        cap: 'round',
      });
      if (s.dmg === 'kinetic') {
        if (ok) {
          const e = extent(tgt, thT);
          const x0 = tgt.x + Math.cos(thT) * (e + 2.5);
          const y0 = tgt.y + Math.sin(thT) * (e + 2.5);
          F.moveTo(x0, y0)
            .lineTo(x0 + Math.cos(thT) * 3.5, y0 + Math.sin(thT) * 3.5)
            .stroke({ width: 1.6, color: pal.kinetic, alpha: 0.8 * k, cap: 'round' });
        }
      } else if (s.dmg === 'oxidative') {
        const at = s.at;
        if (at !== null && ok) {
          const R0 = tw.splash * CELL_PX;
          const loop: [number, number][] = [];
          for (let i = 0; i < 40; i++)
            loop.push([at.x + Math.cos((i / 40) * TAU) * R0, at.y + Math.sin((i / 40) * TAU) * R0]);
          dashed(F, loop, pal.oxidative, 1, 0.55 * k, 3, 3.5);
        }
        for (const h of s.hits) {
          const t2 = this.targetOf(h.id, h.pose);
          if (t2 === null || h.killed || !h.landed) continue;
          const th = at === null ? thT : Math.atan2(at.y - t2.y, at.x - t2.x);
          arcPath(F, t2.x, t2.y, extent(t2, th) + 2.5, th - 0.35, th + 0.35).stroke({
            width: 1.3,
            color: pal.oxidative,
            alpha: 0.75 * k,
            cap: 'round',
          });
        }
      } else if (s.dmg === 'enzymatic' && ok) {
        const r = extent(tgt, thT);
        for (const off of [-0.35, 0.35]) {
          const px = tgt.x + Math.cos(thT + off) * r * 0.82;
          const py = tgt.y + Math.sin(thT + off) * r * 0.82;
          F.circle(px, py, 1.4)
            .fill({ color: iface.surface, alpha: 0.5 * k })
            .stroke({ width: 1, color: pal.enzymatic, alpha: 0.8 * k });
        }
      }
      return;
    }
    if (a <= LEN.pod) this.drawn.bright++;
    if (s.dmg === 'kinetic') {
      if (a > LEN.pod) return;
      // убивший удар продолжается фагоцитозом — отросток рисует он; дробящийся гибнет своим распадом
      // (без фагоцитоза), поэтому отросток касания к нему рисует сам удар
      if (s.hits.some((h) => h.id === s.target && h.killed)) {
        const dr = this.d.log.deaths.find((x) => x.id === s.target && x.tick === s.tick);
        if (dr === undefined || !isSplit(dr)) return;
      }
      const ext = reduced
        ? a < 0.2
          ? 1
          : 0
        : a < LEN.podTouch
          ? 1
          : 1 - smooth((a - LEN.podTouch) / (LEN.pod - LEN.podTouch));
      if (reduced) {
        // «меньше движения»: зачаток отростка к цели — неподвижный, целиком появляется и снимается
        if (a < 0.2) {
          const th = Math.atan2(tgt.y - tw.y, tgt.x - tw.x);
          const stub = { x: tw.x + Math.cos(th) * (rim(th) + 10), y: tw.y + Math.sin(th) * (rim(th) + 10), r: 0 };
          podV(this.pods, tw, rim, stub, 1, 0, podTone(tv, th, living.cell), 0);
          strikes(F, tgt.x, tgt.y, extent(tgt, thT) + 3, thT, pal.kinetic, iface.surface, 1);
        }
        return;
      }
      const squash = a < 0.06 ? 1 - a / 0.06 : 0;
      podV(
        this.pods,
        tw,
        rim,
        { x: tgt.x, y: tgt.y, r: extent(tgt, thT) },
        ext,
        squash,
        podTone(tv, thT + Math.PI, living.cell),
        0,
      );
      if (a < LEN.strike) {
        const k = a / LEN.strike;
        strikes(F, tgt.x, tgt.y, extent(tgt, thT) + 3, thT, pal.kinetic, iface.surface, 1 - k * k);
      }
    } else if (s.dmg === 'oxidative') {
      const at = s.at;
      if (at === null || a > LEN.scorch) return;
      const R0 = tw.splash * CELL_PX;
      if (a < LEN.burst) {
        // площадь удара — сразу в фактическом размере и гаснет на месте: край не расширяется, тела
        // свободны к 180 мс
        const fillK = reduced ? (a < 0.12 ? 1 : 0) : 1 - smooth(a / LEN.burstFill);
        if (fillK > 0.01) this.under.circle(at.x, at.y, R0).fill({ color: pal.oxidative, alpha: 0.24 * fillK });
        const edgeK = reduced ? (a < 0.15 ? 1 : 0) : 1 - smooth((a - 0.04) / (LEN.burst - 0.04));
        if (edgeK > 0.01) {
          F.circle(at.x, at.y, R0).stroke({ width: 3, color: iface.surface, alpha: 0.5 * edgeK });
          F.circle(at.x, at.y, R0).stroke({ width: 1.5, color: pal.oxidative, alpha: 0.95 * edgeK });
        }
      }
      if (a < LEN.link) {
        const th = Math.atan2(at.y - tw.y, at.x - tw.x);
        const r0 = rim(th) + 1;
        const x0 = tw.x + Math.cos(th) * r0;
        const y0 = tw.y + Math.sin(th) * r0;
        const k = reduced ? 0.7 : 1 - a / LEN.link;
        const x1 = lerp(x0, at.x, 0.9);
        const y1 = lerp(y0, at.y, 0.9);
        F.moveTo(x0, y0)
          .lineTo(x1, y1)
          .stroke({ width: 3.4, color: iface.surface, alpha: 0.65 * k, cap: 'round' });
        F.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 1.6, color: pal.oxidative, alpha: k, cap: 'round' });
      }
      // опалина — на каждом фактически задетом, со стороны центра удара: связь одного действия с
      // несколькими целями держится дольше края
      for (const h of s.hits) {
        if (h.killed || !h.landed) continue;
        const t2 = this.targetOf(h.id, h.pose);
        if (t2 === null) continue;
        const th = Math.atan2(at.y - t2.y, at.x - t2.x);
        const k = reduced ? 1 : 1 - a / LEN.scorch;
        scorchE(F, t2.x, t2.y, extent(t2, th) + 3, th, t2.spec.resist[1] >= 2, pal.oxidative, iface.surface, k);
      }
    } else if (s.dmg === 'enzymatic') {
      if (a > LEN.pores) return;
      const r = extent(tgt, thT);
      const cx = tgt.x + Math.cos(thT) * (r + 1.5);
      const cy = tgt.y + Math.sin(thT) * (r + 1.5);
      if (a < LEN.trail) {
        const th = thT + Math.PI;
        const r0 = rim(th) + 0.5;
        dropTrail(
          F,
          tw.x + Math.cos(th) * r0,
          tw.y + Math.sin(th) * r0,
          cx,
          cy,
          reduced ? 0 : a / LEN.trail,
          pal.enzymatic,
          living.effect.dropletEdge,
          s.n,
        );
      }
      if (a < LEN.splash) {
        // контакт: плоский серп капли на оболочке — в миг попадания, один раз
        const k = reduced ? 1 : 1 - a / LEN.splash;
        arcPath(F, tgt.x, tgt.y, r + 1.6, thT - 0.5, thT + 0.5).stroke({
          width: 2.6,
          color: pal.enzymatic,
          alpha: 0.9 * k,
          cap: 'round',
        });
      }
      // поры — короткая реакция оболочки; у погибшего в этом тике их продолжает гибель
      if (!this.d.log.deaths.some((d) => d.id === s.target && d.tick === s.tick)) {
        const k = a < 0.03 ? a / 0.03 : a < 0.14 ? 1 : 1 - (a - 0.14) / (LEN.pores - 0.14);
        poreSet(
          F,
          tgt.x,
          tgt.y,
          r + 0.5,
          thT,
          pal.enzymatic,
          iface.surface,
          reduced ? 1 : k,
          reduced ? 2 : lerp(1.6, 2.1, Math.min(1, a / 0.2)),
        );
      }
    }
  }

  // ── гибель ──

  private drawDeaths(P: number, reduced: boolean): void {
    const G = this.deadG;
    G.clear();
    const seen = new Set<number>();
    let n = 0;
    for (const d of this.d.log.deaths) {
      const a = P - d.t0;
      if (d.pose === null || a < 0) continue;
      if (a > DYING + RESIDUE) {
        // остаток угас: рождение — конец окна гибели, угасание — кадр, который это заметил
        if (d.residueNoted !== true) {
          d.residueNoted = true;
          this.d.noteResidue(d.t0 + DYING, P);
        }
        continue;
      }
      seen.add(d.id);
      n++;
      if (isSplit(d)) {
        this.splitDeath(G, d, a, reduced);
        this.splitAccent(G, d, a);
        continue;
      }
      if (d.pose.born !== true) this.deathSprite(d, a);
      if (d.family === 'phago') this.phago(G, d, a, reduced);
      else if (d.family === 'rupture') this.rupture(G, d, a, reduced);
      else this.shell(G, d, a, reduced);
    }
    this.drawn.deaths = n;
    for (const [id, sp] of this.deadSprites)
      if (!seen.has(id)) {
        sp.destroy();
        this.deadSprites.delete(id);
      }
  }

  /** Живой рисунок тела растворяется в неживом за первые 80 мс: однозначный переход из живого. */
  private deathSprite(d: DeathRec, a: number): void {
    const pose = d.pose;
    if (pose === null) return;
    let sp = this.deadSprites.get(d.id);
    const k = a / 0.08;
    if (k >= 1) {
      if (sp !== undefined) sp.visible = false;
      return;
    }
    if (sp === undefined) {
      sp = new Sprite(this.d.bodyTex(pose.spec, pose.key));
      sp.anchor.set(0.5);
      this.dead.addChild(sp);
      this.deadSprites.set(d.id, sp);
    }
    sp.visible = true;
    sp.position.set(pose.x, pose.y);
    sp.rotation = rotates(pose.spec) ? pose.h : 0;
    sp.alpha = 1 - smooth(k);
  }

  /**
   * Плотность растра сменилась: живые текстуры спрайтов перехода из кэша прежней плотности могут быть
   * разрушены — спрайты заводятся заново.
   */
  resetSprites(): void {
    for (const sp of this.deadSprites.values()) sp.destroy();
    this.deadSprites.clear();
  }

  /**
   * Распад дробящегося: тайминг — функция игры (`splitFrame`, D285), рисунок — неживой: тон погибших,
   * рваная мембрана, бледное ядро. Передняя доля не «уходит осколком» (живых потомков нет, это механика
   * будущих фаз) — гаснет на месте; задняя сминается и гаснет. В «меньше движения» доли не расходятся.
   */
  private splitDeath(G: GraphicsT, d: DeathRec, a: number, reduced: boolean): void {
    const pose = d.pose;
    const living = this.d.pal.living;
    if (pose === null || living === undefined) return;
    const g = bodyGeom(pose.spec);
    const f = splitFrame(a, g.a, g.k);
    if (f.phase === 'done') return;
    const h = rotates(pose.spec) ? pose.h : 0;
    const ux = Math.cos(h);
    const uy = Math.sin(h);
    let dist = 1.2 * g.a;
    let front = 1;
    let rear = 1;
    let crumple = 0;
    if (reduced) {
      if (a > 0.9) return;
    } else if (f.phase === 'separate') dist = f.d;
    else {
      dist = 2 * g.a;
      front = 1 - smooth((a - 0.55) / 0.25);
      rear = 1 - f.fade;
      crumple = f.crumple;
    }
    const lobe = (x: number, y: number, r: number, al: number, seed: number): void => {
      if (al <= 0.01) return;
      const pts: number[] = [];
      for (let i = 0; i < 24; i++) {
        const t = (i / 24) * TAU;
        const rr = r * (1 - 0.18 * crumple * (0.5 + 0.5 * Math.sin(5 * t + seed))) - 0.6 * Math.sin(3 * t + seed);
        pts.push(x + Math.cos(t) * rr, y + Math.sin(t) * rr);
      }
      G.poly(pts).fill({ color: mixColor(living.microbe.dead, living.microbe.body, 0.12), alpha: 0.9 * al });
      G.circle(x, y, r * 0.32).fill({
        color: mixColor(living.microbe.nucleoid, living.microbe.dead, 0.65),
        alpha: 0.7 * al,
      });
      for (let q = 0; q < 3; q++) {
        const a0 = TAU * hash01(d.id * 13 + seed * 7 + q);
        arcPath(G, x, y, r, a0, a0 + 1.2).stroke({
          width: 1.2,
          color: mixColor(living.microbe.dead, 0x2a2228, 0.55),
          alpha: 0.9 * al,
          cap: 'round',
        });
      }
    };
    if (f.phase === 'separate' || reduced) {
      const k = reduced ? g.k : f.phase === 'separate' ? f.k : 0;
      if (k > 0.02)
        G.moveTo(pose.x - ux * dist * 0.3, pose.y - uy * dist * 0.3)
          .lineTo(pose.x + ux * dist * 0.3, pose.y + uy * dist * 0.3)
          .stroke({ width: 2 * k * g.a, color: living.microbe.dead, alpha: 0.6 });
    }
    lobe(pose.x + (ux * dist) / 2, pose.y + (uy * dist) / 2, g.a, front, 1);
    lobe(pose.x - (ux * dist) / 2, pose.y - (uy * dist) / 2, g.a, rear, 2);
  }

  /** Знак семейства у дробящегося — рядом с распадом, без своего тела. */
  private splitAccent(G: GraphicsT, d: DeathRec, a: number): void {
    const pose = d.pose;
    const { pal } = this.d;
    const iface = pal.iface;
    if (pose === null || iface === undefined || a > 0.3) return;
    const side = d.from === null ? -Math.PI / 2 : Math.atan2(d.from.y - pose.y, d.from.x - pose.x);
    const k = 1 - a / 0.3;
    if (d.family === 'phago') strikes(G, pose.x, pose.y, pose.r + 3, side, pal.kinetic, iface.surface, k);
    else if (d.family === 'shell') poreSet(G, pose.x, pose.y, pose.r, side, pal.enzymatic, iface.surface, k, 2);
    else
      arcPath(G, pose.x, pose.y, pose.r + 2, side - 0.8, side + 0.8).stroke({
        width: 2,
        color: pal.oxidative,
        alpha: 0.9 * k,
        cap: 'round',
      });
  }

  /** Фагоцитоз: отросток убившего макрофага обнимает тело чашей; тело втягивается в макрофаг. */
  private phago(G: GraphicsT, d: DeathRec, a: number, reduced: boolean): void {
    const pose = d.pose;
    const living = this.d.pal.living;
    if (pose === null || living === undefined || a > DYING) return;
    const tw = d.from;
    const tv = this.killerView(d);
    if (tw === null || tv === undefined) {
      // башня ушла (продана между волнами) — тело гаснет на месте
      corpse(G, pose, pose.x, pose.y, 0.9, 1, 0, 0, living, 1 - smooth(a / DYING), d.id);
      return;
    }
    const u = unit(pose.x - tw.x, pose.y - tw.y);
    const inside = { x: tw.x + u[0] * 4.6, y: tw.y + u[1] * 4.6 };
    const pull = reduced ? 0 : smooth((a - 0.25) / 0.65);
    const x = lerp(pose.x, inside.x, pull);
    const y = lerp(pose.y, inside.y, pull);
    const sc = reduced
      ? 0.8
      : a < 0.08
        ? lerp(1, 0.9, a / 0.08)
        : a < 0.25
          ? lerp(0.9, 0.8, (a - 0.08) / 0.17)
          : lerp(0.8, 0.4, (a - 0.25) / 0.65);
    const fadeIn = pose.born ? 1 : smooth(a / 0.08);
    const alpha = reduced ? 1 - smooth((a - 0.25) / 0.65) : 1;
    corpse(G, pose, x, y, sc, fadeIn, 0, 0, living, alpha, d.id);
    const cup = smooth((a - 0.06) / 0.19);
    const rc = pose.r * sc + 2.6;
    const th = Math.atan2(y - tw.y, x - tw.x);
    const rimAt = (t: number): number => tv.rig.rimAt(t);
    if (Math.hypot(x - tw.x, y - tw.y) > rimAt(th) + 1)
      podV(G, tw, rimAt, { x, y, r: rc - 2.6 }, 1, 0, podTone(tv, th, living.cell), cup);
    if (cup > 0) {
      const gap = lerp(2.4, 0.05, cup);
      G.circle(x, y, rc).fill({ color: living.cell.fill, alpha: 0.42 * cup * alpha });
      arcPath(G, x, y, rc, th + gap / 2, th - gap / 2 + TAU).stroke({
        width: 1.7,
        color: living.cell.edge,
        alpha: 0.9 * cup * alpha,
      });
    }
  }

  /** Вид башни-убийцы — тот, что стоит на её месте сейчас. */
  private killerView(d: DeathRec): TowerView | undefined {
    if (d.from === null || d.killer < 0) return undefined;
    const v = this.d.bodies.list[d.killer];
    return v !== undefined && v !== null && v.x === d.from.x && v.y === d.from.y ? v : undefined;
  }

  /** Окислительный разрыв: клочки мембраны недалеко и тускнеют; остаток — пепельные дуги и крошки. */
  private rupture(G: GraphicsT, d: DeathRec, a: number, reduced: boolean): void {
    const pose = d.pose;
    const { pal } = this.d;
    const living = pal.living;
    if (pose === null || living === undefined) return;
    const r = pose.r;
    const ash = living.effect.ash;
    if (a < DYING) {
      const inner = a < 0.08 ? 0.85 : lerp(0.85, 0, smooth((a - 0.08) / 0.5));
      if (inner > 0.01)
        corpse(G, pose, pose.x, pose.y, 1, pose.born ? 1 : smooth(a / 0.08), 0, 0, living, inner, d.id, true);
      if (a < 0.14) {
        const k = a < 0.04 ? a / 0.04 : 1 - (a - 0.04) / 0.1;
        G.circle(pose.x, pose.y, r + 1.4).stroke({ width: 2.2, color: pal.oxidative, alpha: 0.85 * k });
      }
      if (a >= 0.06) {
        const k = smooth((a - 0.06) / 0.19);
        const late = smooth((a - 0.25) / 0.65);
        const out = outlineOf(pose, 48);
        for (let i = 0; i < 6; i++) {
          const c = Math.floor((i / 6) * 48 + 7 * hash01(d.id * 17 + i)) % 48;
          const span = 3 + Math.floor(3 * hash01(d.id * 29 + i));
          // клочки отходят недалеко (до ~5 px) и тускнеют: остаток тела, а не разлёт осколков или спор
          const off = reduced ? 1.2 : (1 + 2.2 * k + 1.2 * late) * (0.5 + 0.7 * hash01(d.id * 41 + i));
          const w = lerp(2.4, 1.1, late);
          const col = mixColor(living.microbe.dead, ash, 0.3 + 0.6 * late);
          const pts: number[] = [];
          const inner2: number[] = [];
          for (let q = 0; q <= span; q++) {
            const [px, py, nx, ny] = out[(c + q) % 48];
            const bulge = Math.sin((Math.PI * q) / span);
            pts.push(pose.x + px + nx * off, pose.y + py + ny * off);
            inner2.push(pose.x + px + nx * (off - w * bulge), pose.y + py + ny * (off - w * bulge));
          }
          for (let q = inner2.length - 2; q >= 0; q -= 2) pts.push(inner2[q], inner2[q + 1]);
          G.poly(pts).fill({ color: col, alpha: lerp(1, 0.4, late) });
        }
      }
    } else {
      // остаток: пепельные дуги и крупинки у места тела — сухие, без заливки: не лужа и не поле
      const k = (a - DYING) / RESIDUE;
      const al = 0.55 * (1 - k);
      for (let i = 0; i < 3; i++) {
        const c = TAU * hash01(d.id * 5 + i);
        arcPath(G, pose.x, pose.y, r * 0.85, c, c + 0.8).stroke({ width: 1.4, color: ash, alpha: al, cap: 'round' });
      }
      for (let i = 0; i < 6; i++) {
        const c = TAU * hash01(d.id * 3 + i + 40);
        const dd = r + 1 + 3 * hash01(d.id + i + 90);
        const x = pose.x + Math.cos(c) * dd;
        const y = pose.y + Math.sin(c) * dd;
        G.poly([x, y - 1.1, x + 1.2, y + 0.7, x - 1.0, y + 0.8]).fill({ color: ash, alpha: al });
      }
    }
  }

  /** Разрушение оболочки: поры со стороны источника, разрывы, оседание; остаток — пустая оболочка. */
  private shell(G: GraphicsT, d: DeathRec, a: number, reduced: boolean): void {
    const pose = d.pose;
    const { pal } = this.d;
    const living = pal.living;
    const iface = pal.iface;
    if (pose === null || living === undefined || iface === undefined) return;
    const side = d.from === null ? Math.PI / 2 : Math.atan2(d.from.y - pose.y, d.from.x - pose.x);
    const res = a > DYING ? (a - DYING) / RESIDUE : 0;
    const alive = a <= DYING;
    const sag = alive ? (reduced ? (a > 0.08 ? 0.12 : 0) : 0.26 * smooth((a - 0.08) / 0.3)) : reduced ? 0.12 : 0.26;
    const wrinkle = alive ? (reduced ? 0.4 : 0.9 * smooth((a - 0.25) / 0.5)) : reduced ? 0.4 : 0.9;
    const content = alive
      ? a < 0.08
        ? 0.85
        : a < 0.25
          ? lerp(0.85, 0.35, (a - 0.08) / 0.17)
          : lerp(0.35, 0, smooth((a - 0.25) / 0.65))
      : 0;
    const fade = alive ? 1 : 1 - smooth(res);
    corpse(
      G,
      pose,
      pose.x,
      pose.y,
      1,
      pose.born ? 1 : smooth(a / 0.08),
      sag,
      wrinkle,
      living,
      content,
      d.id,
      false,
      side,
      {
        stroke: 0.8 * fade,
        gaps: a < 0.08 ? 0 : Math.min(1, (a - 0.08) / 0.3),
      },
    );
    // поры — след попадания, а не действующая кислота: гаснут к 0,45 с, пустая оболочка остаётся серой
    const k = a < 0.05 ? a / 0.05 : 1 - smooth((a - 0.2) / 0.25);
    if (k > 0.01)
      poreSet(
        G,
        pose.x,
        pose.y,
        pose.r * (1 - sag * 0.5),
        side,
        pal.enzymatic,
        iface.surface,
        reduced ? (a < 0.45 ? 1 : 0) : k,
        reduced ? 2 : lerp(1.7, 2.2, Math.min(1, a / 0.4)),
      );
  }

  // ── статусы ──

  private drawStatuses(): void {
    let used = 0;
    let n = 0;
    this.d.eachLive((id, t) => {
      const st = this.d.log.status(id);
      if (!st.burning && st.slowEff <= 0) return;
      n++;
      if (st.slowEff > 0) {
        // замедление — вязкая плёнка на тыльной стороне: толщина по фактическому замедлению после
        // стойкости (четыре ступени); плёнка облегает мембрану, а не тянется хвостом — не спутать со
        // жгутиками. Текстура — в системе тела (тыл — угол π), спрайт повёрнут по курсу
        const q = Math.max(1, Math.min(4, Math.round(Math.min(1, st.slowEff / 350) * 4)));
        const sp = this.statusSprite(used++);
        sp.texture = this.filmTex(t, q);
        sp.anchor.set(0.5);
        sp.position.set(t.x, t.y);
        sp.rotation = t.h;
      }
      if (st.burning) {
        // горение — один устойчивый знак, пока ядро держит горение: ни стаков, ни остатка длительности
        const sway = 0.1 * Math.sin(TAU * 1.3 * this.driftT + id);
        const sp = this.statusSprite(used++);
        const f = this.flameTex();
        sp.texture = f.tex;
        sp.anchor.set(f.ax, f.ay);
        sp.position.set(t.x + 1.5, t.y - extent(t, -Math.PI / 2) - 2.4);
        sp.rotation = -0.5 * sway;
      }
    });
    for (let i = used; i < this.statusPool.length; i++) this.statusPool[i].visible = false;
    this.drawn.statuses = n;
  }

  private statusSprite(i: number): Sprite {
    let sp = this.statusPool[i];
    if (sp === undefined) {
      sp = new Sprite();
      this.status.addChild(sp);
      this.statusPool[i] = sp;
    }
    sp.visible = true;
    return sp;
  }

  /** Знак горения текстурой нынешней плотности: якорь — основание пламени. */
  private flameTex(): { tex: Texture; ax: number; ay: number } {
    const H = 6.4;
    const pad = 1.5;
    const w = H + 2 * pad;
    const h = 1.1 * H + 2 * pad;
    // основание пламени в пикселях канвы; доли якоря — от целой канвы, иначе знак сдвигался бы на доли px
    const cw = Math.ceil(w * this.K);
    const ch = Math.ceil(h * this.K);
    const ox = (0.5 * H + pad) * this.K;
    const oy = (H + pad) * this.K;
    const key = `flame:${this.K}`;
    let tex = this.statusTexAt(key);
    if (tex === undefined) {
      const { pal } = this.d;
      const cv = document.createElement('canvas');
      cv.width = cw;
      cv.height = ch;
      const ctx = cv.getContext('2d');
      if (ctx !== null) {
        ctx.setTransform(this.K, 0, 0, this.K, ox, oy);
        flameCanvas(ctx, H, pal.oxidative, pal.iface?.surface ?? 0xffffff);
      }
      tex = new Texture({ source: new CanvasSource({ resource: cv, resolution: this.K }) });
      this.statusTex.set(key, { tex, wave: this.wave });
    }
    return { tex, ax: ox / cw, ay: oy / ch };
  }

  /** Плёнка замедления по тылу тела этого вида и ступени силы `q` (1…4) — в системе тела. */
  private filmTex(t: LiveBody, q: number): Texture {
    const key = `film:${t.key}:${q}:${this.K}`;
    let tex = this.statusTexAt(key);
    if (tex !== undefined) return tex;
    const { pal } = this.d;
    const s = q / 4;
    const off = 1.3 + 0.5 * s;
    const lw = 1.6 + 2.2 * s;
    const body = { r: t.r, h: 0, spec: t.spec };
    let R = 0;
    for (let i = 0; i <= 16; i++) R = Math.max(R, extent(body, Math.PI - 1 + (2 * i) / 16));
    R += off + lw + 3;
    const D = Math.ceil(2 * R * this.K);
    const cv = document.createElement('canvas');
    cv.width = D;
    cv.height = D;
    const ctx = cv.getContext('2d');
    if (ctx !== null) {
      ctx.setTransform(this.K, 0, 0, this.K, D / 2, D / 2);
      const at = (ang: number, extra: number): [number, number] => {
        const r = extent(body, ang) + extra;
        return [Math.cos(ang) * r, Math.sin(ang) * r];
      };
      ctx.beginPath();
      for (let i = 0; i <= 16; i++) {
        const [x, y] = at(Math.PI - 1 + (2 * i) / 16, off);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = cssColor(pal.signal, 0.42);
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      const g = s > 0.5 ? 2 : 1;
      for (let i = 0; i < g; i++) {
        const [x, y] = at(Math.PI + (i - (g - 1) / 2) * 0.55, off + 0.4);
        ctx.beginPath();
        ctx.arc(x, y, 1.25, 0, TAU);
        ctx.fillStyle = cssColor(pal.signal, 0.95);
        ctx.fill();
        ctx.strokeStyle = cssColor(pal.iface?.surface ?? 0xffffff, 0.8);
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
    tex = new Texture({ source: new CanvasSource({ resource: cv, resolution: this.K }) });
    this.statusTex.set(key, { tex, wave: this.wave });
    return tex;
  }

  /** Текстура статуса из кэша с отметкой волны, в которой она понадобилась. */
  private statusTexAt(key: string): Texture | undefined {
    const e = this.statusTex.get(key);
    if (e === undefined) return undefined;
    e.wave = this.wave;
    return e.tex;
  }

  /**
   * Новая волна: плёнки видов врагов, которых не было и в прошлой волне, освобождаются. Геном меняется
   * от волны к волне, и без этого кэш рос бы на каждый вид за весь забег.
   */
  waveStart(): void {
    this.wave++;
    for (const [k, e] of this.statusTex) {
      if (e.wave >= this.wave - 1) continue;
      e.tex.destroy(true);
      this.statusTex.delete(k);
    }
  }

  private dropStatusTex(): void {
    for (const e of this.statusTex.values()) e.tex.destroy(true);
    this.statusTex.clear();
  }

  /**
   * Новая плотность растра: текстуры статусов заводятся заново, спрайты перехода гибели — тоже.
   *
   * @param K плотность
   */
  setDensity(K: number): void {
    if (K === this.K) return;
    this.K = K;
    this.dropStatusTex();
    this.resetSprites();
  }

  /** Разрушить слои и спрайты: смена сцены и перезапуск. */
  destroy(): void {
    this.resetSprites();
    this.dropStatusTex();
    for (const l of [this.under, this.pods, this.fx, this.deadG]) l.destroy();
    this.status.destroy({ children: true });
    this.dead.destroy();
  }
}

/** Снял ли выстрел хоть одно HP — по фактическому итогу попаданий (см. `combat.ts`). */
function landed(s: ShotRec): boolean {
  return s.hits.some((h) => h.landed);
}

function isSplit(d: DeathRec): boolean {
  return d.pose !== null && bodyGeom(d.pose.spec).kind === 'split';
}

/** Протяжённость тела от центра в экранном угле `th`, px. */
export function extent(t: { r: number; h: number; spec: BodySpec }, th: number): number {
  const G = bodyGeom(t.spec);
  if (G.kind === 'round') return G.r;
  const hl = G.half;
  const hw = G.kind === 'long' ? G.W : G.a;
  const d = th - (rotates(t.spec) ? t.h : 0);
  const c = Math.cos(d);
  const sn = Math.sin(d);
  return (hl * hw) / Math.sqrt(hw * hw * c * c + hl * hl * sn * sn);
}

/** Дуга отдельным путём: в Pixi `arc` продолжает текущий путь от прошлой точки. */
function arcPath(G: GraphicsT, x: number, y: number, r: number, a0: number, a1: number): GraphicsT {
  return G.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r).arc(x, y, r, a0, a1);
}

/** Пунктир по замкнутой ломаной. */
function dashed(
  G: GraphicsT,
  loop: [number, number][],
  color: number,
  width: number,
  alpha: number,
  on: number,
  off: number,
): void {
  let phase = 0;
  let drawing = true;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    const len = Math.hypot(x1 - x0, y1 - y0);
    let at = 0;
    while (at < len) {
      const rest = (drawing ? on : off) - phase;
      const step = Math.min(rest, len - at);
      if (drawing) {
        const k0 = at / len;
        const k1 = (at + step) / len;
        G.moveTo(lerp(x0, x1, k0), lerp(y0, y1, k0)).lineTo(lerp(x0, x1, k1), lerp(y0, y1, k1));
      }
      at += step;
      phase += step;
      if (phase >= (drawing ? on : off) - 1e-6) {
        phase = 0;
        drawing = !drawing;
      }
    }
  }
  G.stroke({ width, color, alpha, cap: 'round' });
}

/** Штрихи удара со стороны макрофага. */
function strikes(
  G: GraphicsT,
  x: number,
  y: number,
  r: number,
  th: number,
  color: number,
  under: number,
  k: number,
): void {
  for (const off of [-0.5, 0, 0.5]) {
    const a = th + off;
    const x0 = x + Math.cos(a) * r;
    const y0 = y + Math.sin(a) * r;
    const x1 = x + Math.cos(a) * (r + 4.5);
    const y1 = y + Math.sin(a) * (r + 4.5);
    G.moveTo(x0, y0)
      .lineTo(x1, y1)
      .stroke({ width: 3.6, color: under, alpha: 0.7 * k, cap: 'round' });
    G.moveTo(x0, y0).lineTo(x1, y1).stroke({ width: 1.8, color, alpha: k, cap: 'round' });
  }
}

/** Поры на мембране со стороны источника. */
function poreSet(
  G: GraphicsT,
  x: number,
  y: number,
  r: number,
  th: number,
  color: number,
  under: number,
  k: number,
  size: number,
): void {
  if (k <= 0.01) return;
  for (const off of [-0.62, 0, 0.62]) {
    const a = th + off;
    const px = x + Math.cos(a) * r * 0.82;
    const py = y + Math.sin(a) * r * 0.82;
    G.circle(px, py, size)
      .fill({ color: under, alpha: 0.55 * k })
      .stroke({ width: 1.3, color, alpha: k });
  }
}

/** Опалина: дуга со стороны удара; у стойкого к огню — отскочившие штрихи. */
function scorchE(
  G: GraphicsT,
  x: number,
  y: number,
  r: number,
  th: number,
  resist: boolean,
  color: number,
  under: number,
  k: number,
): void {
  if (resist) {
    for (const off of [-0.45, 0, 0.45]) {
      const a = th + off;
      G.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r)
        .lineTo(x + Math.cos(a) * (r + 3.5), y + Math.sin(a) * (r + 3.5))
        .stroke({ width: 1.4, color, alpha: k, cap: 'round' });
    }
    return;
  }
  arcPath(G, x, y, r, th - 0.65, th + 0.65).stroke({ width: 3.2, color: under, alpha: 0.55 * k, cap: 'round' });
  arcPath(G, x, y, r, th - 0.65, th + 0.65).stroke({ width: 1.7, color, alpha: k, cap: 'round' });
}

/**
 * След капли комплемента: сужающаяся цепочка капель от поры к цели — редкая у источника, плотная и
 * крупная у цели. Появляется целиком в миг выстрела и гаснет от источника к цели: не луч и не полёт.
 *
 * @param k доля жизни следа 0…1 (0 — только что)
 */
function dropTrail(
  G: GraphicsT,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  k: number,
  fill: number,
  edge: number,
  seed: number,
): void {
  const N = 8;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L;
  const ny = dx / L;
  for (let i = 0; i < N; i++) {
    const u = 1 - (1 - (i + 0.5) / N) ** 1.7;
    const gone = 0.25 + 0.75 * (i / (N - 1));
    const al = k >= gone ? 0 : 1 - smooth(k / gone);
    if (al <= 0.02) continue;
    const jitter = (hash01(seed * 13 + i) - 0.5) * 1.6 * (1 - u);
    const x = x0 + dx * u + nx * jitter;
    const y = y0 + dy * u + ny * jitter;
    const r = lerp(0.8, 1.9, u ** 1.3);
    G.circle(x, y, r).fill({ color: fill, alpha: 0.95 * al });
    if (r > 1.2) G.circle(x, y, r).stroke({ width: 0.7, color: edge, alpha: 0.7 * al });
  }
}

/** Цвет `0xRRGGBB` с прозрачностью — строкой Canvas2D. */
function cssColor(c: number, a: number): string {
  return `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
}

/** Знак горения E в канву: начало координат — основание пламени, высота `h`. */
function flameCanvas(ctx: CanvasRenderingContext2D, h: number, color: number, under: number): void {
  const OUT: [number, number][] = [
    [0, 0.1],
    [-0.3, 0.04],
    [-0.46, -0.18],
    [-0.43, -0.42],
    [-0.3, -0.63],
    [-0.2, -0.5],
    [-0.1, -0.74],
    [0.04, -1.0],
    [0.2, -0.74],
    [0.35, -0.53],
    [0.45, -0.3],
    [0.42, -0.08],
    [0.27, 0.05],
  ];
  const CORE: [number, number][] = [
    [0, 0.02],
    [-0.17, -0.1],
    [-0.15, -0.3],
    [0.01, -0.52],
    [0.14, -0.3],
    [0.16, -0.1],
  ];
  const path = (list: [number, number][]): void => {
    ctx.beginPath();
    list.forEach(([u, v], i) => (i === 0 ? ctx.moveTo(u * h, v * h) : ctx.lineTo(u * h, v * h)));
    ctx.closePath();
  };
  path(OUT);
  ctx.fillStyle = cssColor(color, 0.97);
  ctx.fill();
  ctx.strokeStyle = cssColor(under, 0.9);
  ctx.lineWidth = 1;
  ctx.lineJoin = 'round';
  ctx.stroke();
  path(CORE);
  ctx.fillStyle = cssColor(under, 0.72);
  ctx.fill();
}

/** Тон отростка: заливка — тон тела у края в его сторону, сердцевина светлее, мембрана — как у тела. */
interface PodTone {
  fill: number;
  core: number;
  edge: number;
}

/**
 * Тон отростка башни в сторону `th`: из тела этого макрофага (тон у края за полосой мембраны) — устье
 * закрывается тем же материалом, что вокруг, и шва нет.
 *
 * @param v вид башни
 * @param th угол на цель
 * @param cell тона клетки
 */
function podTone(v: TowerView, th: number, cell: { fill: number; edge: number; nucleus: number }): PodTone {
  const fill = v.mouth === null ? mixColor(cell.fill, cell.nucleus, 0.1) : mouthAt(v.mouth, th);
  return { fill, core: mixColor(fill, cell.fill, 0.6), edge: mixColor(cell.edge, cell.nucleus, 0.18) };
}

/**
 * Отросток макрофага — продолжение тела (вид E): широкое основание на мембране, ширина сходит к концу
 * плавно, лёгкая S-линия, круглый конец, сплющенный о цель в миг касания.
 *
 * Стык — строже исходника E. Там край отростка начинался на 1,3 px внутри тела прямо вдоль оси, и в
 * крупном плане у корня видны две ступеньки, где обводка тела встречает обводку отростка. Здесь край
 * выходит из точки на нарисованном контуре этого кадра (`rimAt`: дыхание и действие) по касательной к
 * нему и галтелью (кривой Безье) сходит к ширине отростка — обводка тела переходит в обводку отростка
 * без излома. Устье (контур между краями и 4,5 px под ним, где у тела полоса мембраны и тень толщины)
 * закрыто тоном тела у края — тело и отросток читаются одной массой, без заплатки и без шва.
 */
function podV(
  G: GraphicsT,
  tw: { x: number; y: number },
  rimAt: (th: number) => number,
  tgt: { x: number; y: number; r: number },
  ext: number,
  squash: number,
  tone: PodTone,
  cup: number,
): void {
  if (ext <= 0.02) return;
  const th = Math.atan2(tgt.y - tw.y, tgt.x - tw.x);
  const ux = Math.cos(th);
  const uy = Math.sin(th);
  const nx = -uy;
  const ny = ux;
  const rim = rimAt(th);
  const full = Math.max(0, Math.hypot(tgt.x - tw.x, tgt.y - tw.y) - tgt.r - 0.6 - rim);
  const L = full * ext;
  if (L < 2) return;
  const tip = (4 + 1.1 * cup) * (1 + 0.2 * squash);
  // средняя ширина растёт с длиной: длинный отросток — толще, а не нить с шариком
  const mid = Math.max(2.9, Math.min(4.2, L * 0.055));
  const bend = Math.min(2.4, L * 0.05);
  const tipA = rim + Math.max(0, L - tip * 0.6);
  const w0 = Math.min(8.5, 0.6 * rim);
  const D = Math.asin(Math.min(0.95, w0 / Math.max(1, rim)));
  /** Точка контура в угле `t`. */
  const at = (t: number): [number, number] => {
    const r = rimAt(t);
    return [tw.x + Math.cos(t) * r, tw.y + Math.sin(t) * r];
  };
  /** Точка края отростка на оси `a` со стороны `side` (E: изгиб и ширина по доле длины). */
  const edgeAt = (a: number, side: number, a0: number): [number, number] => {
    const tt = Math.max(0, (a - a0) / Math.max(1, tipA - a0));
    const off = bend * Math.sin(TAU * tt) * 0.6;
    const w = tt < 0.7 ? mid : lerp(mid, tip * 0.92, smooth((tt - 0.7) / 0.3));
    return [tw.x + ux * a + nx * (off + side * w), tw.y + uy * a + ny * (off + side * w)];
  };
  /** Край со стороны `side` (+1 — левый): от точки на контуре по касательной к нему — галтель — и вдоль оси. */
  const edge = (side: number): number[] => {
    const phi = th + side * D;
    const J = at(phi);
    // касательная контура по ходу к устью: у левого края угол убывает, у правого растёт
    const h = 0.02;
    const p1 = at(phi + h);
    const p0 = at(phi - h);
    let tx = (p1[0] - p0[0]) * -side;
    let ty = (p1[1] - p0[1]) * -side;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    const aJ = (J[0] - tw.x) * ux + (J[1] - tw.y) * uy;
    const wJ = Math.abs((J[0] - tw.x) * nx + (J[1] - tw.y) * ny);
    let a1 = aJ + Math.max(2.5, Math.min(7, 0.9 * (wJ - mid) + 2));
    if (a1 > tipA - 0.5) a1 = Math.max(aJ + 0.5, (aJ + tipA) / 2);
    const E1 = edgeAt(a1, side, aJ);
    const E2 = edgeAt(a1 + 0.5, side, aJ);
    let ex = E2[0] - E1[0];
    let ey = E2[1] - E1[1];
    const el = Math.hypot(ex, ey) || 1;
    ex /= el;
    ey /= el;
    const k = 0.4 * Math.hypot(E1[0] - J[0], E1[1] - J[1]);
    const out: number[] = [];
    // галтель: кубическая кривая Безье от J по касательной контура к E1 по направлению края
    for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const mt = 1 - t;
      const b0 = mt * mt * mt;
      const b1 = 3 * mt * mt * t;
      const b2 = 3 * mt * t * t;
      const b3 = t * t * t;
      out.push(
        b0 * J[0] + b1 * (J[0] + tx * k) + b2 * (E1[0] - ex * k) + b3 * E1[0],
        b0 * J[1] + b1 * (J[1] + ty * k) + b2 * (E1[1] - ey * k) + b3 * E1[1],
      );
    }
    const N = 16;
    for (let i = 1; i <= N; i++) {
      const p = edgeAt(lerp(a1, Math.max(a1, tipA), i / N), side, aJ);
      out.push(p[0], p[1]);
    }
    return out;
  };
  const left = edge(1);
  const right = edge(-1);
  // конец — полукруг между концами краёв
  const eL = left.length - 2;
  const tipX = (left[eL] + right[eL]) / 2;
  const tipY = (left[eL + 1] + right[eL + 1]) / 2;
  const tipR = Math.hypot(left[eL] - right[eL], left[eL + 1] - right[eL + 1]) / 2;
  const cap: number[] = [];
  for (let q = 1; q < 10; q++) {
    const ang = th + Math.PI / 2 - (Math.PI * q) / 10;
    const rr = tipR * (1 - 0.25 * squash * Math.abs(Math.cos(ang - th)));
    cap.push(tipX + Math.cos(ang) * rr, tipY + Math.sin(ang) * rr);
  }
  // устье: контур между краями и 4,5 px под ним — закрыт тоном тела у края
  const mouth: number[] = [];
  for (let q = 0; q <= 8; q++) {
    const t = th - D + (2 * D * q) / 8;
    const r = rimAt(t) - 4.5;
    mouth.push(tw.x + Math.cos(t) * r, tw.y + Math.sin(t) * r);
  }
  const outline: number[] = [...left, ...cap];
  for (let i = right.length - 2; i >= 0; i -= 2) outline.push(right[i], right[i + 1]);
  outline.push(...mouth);
  G.poly(outline).fill({ color: tone.fill, alpha: 1 });
  const outside = (x: number, y: number, pad: number): boolean =>
    Math.hypot(x - tw.x, y - tw.y) > rimAt(Math.atan2(y - tw.y, x - tw.x)) + pad;
  // светлая сердцевина вдоль оси — объём плазмы; начинается вне тела
  const core: number[] = [];
  for (let i = 18; i < left.length - 6; i += 2) {
    const cx = (left[i] + right[i]) / 2;
    const cy = (left[i + 1] + right[i + 1]) / 2;
    if (outside(cx, cy, 2.5)) core.push(cx, cy);
  }
  if (core.length >= 4) {
    G.moveTo(core[0], core[1]);
    for (let i = 2; i < core.length; i += 2) G.lineTo(core[i], core[i + 1]);
    G.stroke({ width: Math.max(1.5, mid * 0.9), color: tone.core, alpha: 0.85, cap: 'round', join: 'round' });
  }
  // мембрана отростка продолжает мембрану тела: обводка — от точки контура до точки контура
  G.moveTo(left[0], left[1]);
  for (let i = 2; i < left.length; i += 2) G.lineTo(left[i], left[i + 1]);
  for (let i = 0; i < cap.length; i += 2) G.lineTo(cap[i], cap[i + 1]);
  for (let i = right.length - 2; i >= 0; i -= 2) G.lineTo(right[i], right[i + 1]);
  G.stroke({ width: 1.6, color: tone.edge, alpha: 0.9, join: 'round', cap: 'round' });
}

/**
 * Неживое тело: контур по геометрии тела, цвет — к «мёртвому» тону палитры, внутреннее пятно сжато.
 *
 * @param fillA непрозрачность содержимого
 * @param shredded контур не обводится (его рвут клочки)
 * @param side сторона оседания
 * @param opt обводка и разрывы оболочки
 */
function corpse(
  G: GraphicsT,
  pose: Pose,
  x: number,
  y: number,
  sc: number,
  dead: number,
  sag: number,
  wrinkle: number,
  living: NonNullable<Palette['living']>,
  fillA: number,
  id: number,
  shredded = false,
  side = 0,
  opt: { stroke: number; gaps: number } | null = null,
): void {
  const g = bodyGeom(pose.spec);
  const hl = (g.kind === 'long' || g.kind === 'split' ? g.half : g.r) * sc;
  const hw = (g.kind === 'long' ? g.W : g.kind === 'split' ? g.a : g.r) * sc;
  const rot = rotates(pose.spec) ? pose.h : 0;
  const N = 36;
  const pts: number[] = [];
  const dents = [TAU * hash01(id * 7), TAU * hash01(id * 7 + 1)];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * TAU;
    const c = Math.cos(t);
    const s = Math.sin(t);
    let r = (hl * hw) / Math.sqrt(hw * hw * c * c + hl * hl * s * s);
    // неживое: две вмятины контура и лёгкая неровность
    for (const dn of dents) r -= 1.3 * dead * sc * Math.exp(-(angDist(t, dn) ** 2) / 0.12);
    r += wrinkle * Math.sin(9 * t + id);
    const wx = Math.cos(t + rot) * r;
    const wy = Math.sin(t + rot) * r;
    const sagK = sag * Math.max(0, Math.cos(Math.atan2(wy, wx) - side));
    pts.push(x + wx * (1 - sagK), y + wy * (1 - sagK));
  }
  const col = mixColor(living.microbe.body, living.microbe.dead, dead);
  const mem = mixColor(living.microbe.membrane, mixColor(living.microbe.dead, 0x2a2228, 0.55), dead);
  if (fillA > 0.01) G.poly(pts).fill({ color: col, alpha: fillA });
  const spot = hw * lerp(0.45, 0.2, dead);
  if (fillA > 0.05)
    G.circle(x, y, spot).fill({
      color: mixColor(living.microbe.nucleoid, living.microbe.dead, dead * 0.6),
      alpha: fillA * 0.8,
    });
  if (shredded) return;
  const strokeA = opt === null ? Math.min(1, fillA + 0.2) : opt.stroke;
  if (strokeA <= 0.01) return;
  if (opt === null || opt.gaps <= 0) {
    G.poly(pts).stroke({ width: 1.3, color: mem, alpha: strokeA, join: 'round' });
    return;
  }
  // оболочка с разрывами: два разрыва растут
  const gapAt = [Math.floor(N * hash01(id * 11)), Math.floor(N * hash01(id * 11 + 5))];
  const gapLen = Math.round(2 + 3 * opt.gaps);
  let drawing = false;
  for (let i = 0; i <= N; i++) {
    const j = i % N;
    if (gapAt.some((g0) => (j - g0 + N) % N < gapLen)) {
      drawing = false;
      continue;
    }
    if (!drawing) {
      G.moveTo(pts[j * 2], pts[j * 2 + 1]);
      drawing = true;
    } else G.lineTo(pts[j * 2], pts[j * 2 + 1]);
  }
  G.stroke({ width: 1.3, color: mem, alpha: strokeA, join: 'round', cap: 'round' });
}

/** Контур тела в миг гибели: точки и внешние нормали, относительно центра. */
function outlineOf(pose: Pose, N: number): [number, number, number, number][] {
  const g = bodyGeom(pose.spec);
  const hl = g.kind === 'long' || g.kind === 'split' ? g.half : g.r;
  const hw = g.kind === 'long' ? g.W : g.kind === 'split' ? g.a : g.r;
  const rot = rotates(pose.spec) ? pose.h : 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const out: [number, number, number, number][] = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * TAU;
    const x = Math.cos(t) * hl;
    const y = Math.sin(t) * hw;
    const nx0 = Math.cos(t) * hw;
    const ny0 = Math.sin(t) * hl;
    const nl = Math.hypot(nx0, ny0) || 1;
    out.push([x * c - y * s, x * s + y * c, (nx0 * c - ny0 * s) / nl, (nx0 * s + ny0 * c) / nl]);
  }
  return out;
}

/** Замкнутая ломаная со скруглёнными углами (и выпуклыми, и вогнутыми). */
function roundLoop(pts: [number, number][], r: number): [number, number][] {
  const out: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[(i - 1 + n) % n];
    const b = pts[(i + 1) % n];
    const ua = unit(a[0] - p[0], a[1] - p[1]);
    const ub = unit(b[0] - p[0], b[1] - p[1]);
    const la = Math.min(r, Math.hypot(a[0] - p[0], a[1] - p[1]) / 2);
    const lb = Math.min(r, Math.hypot(b[0] - p[0], b[1] - p[1]) / 2);
    const s: [number, number] = [p[0] + ua[0] * la, p[1] + ua[1] * la];
    const e: [number, number] = [p[0] + ub[0] * lb, p[1] + ub[1] * lb];
    for (let q = 0; q <= 6; q++) {
      const t = q / 6;
      out.push([
        (1 - t) * (1 - t) * s[0] + 2 * (1 - t) * t * p[0] + t * t * e[0],
        (1 - t) * (1 - t) * s[1] + 2 * (1 - t) * t * p[1] + t * t * e[1],
      ]);
    }
  }
  return out;
}

/**
 * Покрытие по клеткам: сами клетки и скруглённый контур их объединения.
 *
 * @param on клетка покрыта
 * @param w ширина карты, клетки
 * @param h высота карты, клетки
 */
export function coverOf(on: (x: number, y: number) => boolean, w: number, h: number): FieldCover {
  const cells: number[] = [];
  const edges = new Map<string, [number, number]>();
  const key = (x: number, y: number): string => `${x},${y}`;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && on(x, y);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!inside(x, y)) continue;
      cells.push(y * w + x);
      if (!inside(x, y - 1)) edges.set(key(x, y), [x + 1, y]);
      if (!inside(x + 1, y)) edges.set(key(x + 1, y), [x + 1, y + 1]);
      if (!inside(x, y + 1)) edges.set(key(x + 1, y + 1), [x, y + 1]);
      if (!inside(x - 1, y)) edges.set(key(x, y + 1), [x, y]);
    }
  const loops: [number, number][][] = [];
  while (edges.size > 0) {
    const first = edges.keys().next().value as string;
    const loop: [number, number][] = [];
    let cur = first;
    for (let guard = 0; guard < 10000; guard++) {
      const next = edges.get(cur);
      if (next === undefined) break;
      edges.delete(cur);
      const [x, y] = cur.split(',').map(Number);
      loop.push([x * CELL_PX, y * CELL_PX]);
      cur = key(next[0], next[1]);
      if (cur === first) break;
    }
    const corners = loop.filter((p, i) => {
      const a = loop[(i - 1 + loop.length) % loop.length];
      const b = loop[(i + 1) % loop.length];
      return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]) !== 0;
    });
    loops.push(roundLoop(corners, 9));
  }
  return { cells, loops };
}
