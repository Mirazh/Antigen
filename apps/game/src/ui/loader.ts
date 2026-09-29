/**
 * Экран загрузки (D323): колония дробящихся микробов плавает и растёт делением, пока фоновый Worker
 * считает первый растр ткани «Препарата». Экран лежит в слое экранов (`#screen`, §14.3) и перехватывает
 * клики; клавиши игры до конца загрузки не принимает ввод (`UiState.loading`).
 *
 * Тело — дробящийся игры (D285; ART, раздел 4.5): его рисует та же `paintDynamic`, что и на поле, с
 * расстоянием между долями и перемычкой. Колония — маленькая модель, а не сценарий:
 * - клетка плавает: скорость и поворот — случайное блуждание с затуханием, как у взвеси в жидкости;
 *   слабая пружина держит колонию вместе;
 * - клетки сталкиваются: доли каждой клетки — круги, пересекающиеся круги разных клеток расталкиваются;
 *   делящаяся клетка сама раздвигает соседей;
 * - у каждой клетки свой срок покоя, потом она медленно делится — перетягивается и расходится на две;
 * - когда клеток шестнадцать, взгляд уходит в клетку у центра колонии, остальные гаснут, и она — снова
 *   одна клетка в начале цикла: место, поворот и скорость у неё те же, шва нет.
 * Случайность — от сида, поэтому колония одна и та же при каждой загрузке, и её проверяет тест.
 *
 * Цвета — тона микроба `living.microbe` палитры (D282), литералов здесь нет.
 */
import type { Palette } from '../render/palette';
import type { BodySpec, MicrobeTones } from '../render/preparat/bodies';
import { bodyGeom, lobeNuc, microbeTones, paintDynamic } from '../render/preparat/bodies';

/** Сколько клеток вырастает за цикл, прежде чем взгляд уйдёт в одну. */
export const COLONY_MAX = 16;
/** Покой клетки перед делением, с: у каждой свой срок в этих пределах — клетки делятся не хором. */
const REST_MIN_S = 0.8;
const REST_MAX_S = 1.5;
/** Деление, с: доли медленно перетягиваются и расходятся. */
export const DIVIDE_S = 1.15;
/** Когда колония выросла: покой всей колонии, затем взгляд в одну клетку, с. */
const FULL_REST_S = 1.0;
const DIVE_S = 1.6;

/** Шаг модели, с: кадр 60 Гц. */
export const STEP_S = 1 / 60;

/** Сколько гаснет экран, когда ткань пришла, мс. */
const FADE_MS = 400;

/** Расстояние между долями к концу деления, в радиусах доли: доли касаются, как у дробящегося поля (`split.ts`). */
const SPLIT_GAP = 2;
/** Доля перемычки у живого дробящегося (`bodyGeom`): на середине деления перемычка такая. */
const WAIST = 0.12;
/**
 * Часть деления в начале, за которую рисунок покоя сменяется рисунком деления. Контуры обоих рисунков
 * тут совпадают (круг доли), поэтому новый проявляется поверх непрозрачного старого, и тело не
 * просвечивает — меняется только пятно доли. В конце деления смены рисунка нет: когда перемычка сошлась
 * в точку, делящееся тело подменяется двумя клетками той же формы, на том же месте и с теми же пятнами,
 * как распад дробящегося в исследовании врагов (`handoff`), — и они отрываются друг от друга.
 */
const CROSS = 0.15;

/**
 * Коллайдер: радиус доли вместе со светлой капсулой, в радиусах доли. Капсула — обводка 3,8 px по
 * контуру тела радиусом 7,2 px (`paintBody`), то есть 7,2 + 1,9 px. Перекрытие снимается целиком, за
 * `PASSES` проходов на шаг: клетки не наползают друг на друга даже в плотной колонии.
 */
export const COLLIDE_R = (7.2 + 1.9) / 7.2;
const PASSES = 4;
/**
 * Дочерние клетки рождаются, касаясь долями (`SPLIT_GAP`), — их капсулы ещё перекрыты. Этой паре
 * перекрытие разрешено и за `PART_S` плавно сходит на нет: рывка нет, сёстры и так отрываются толчком.
 */
export const PART_S = 0.3;
/** Блуждание: затухание скорости, 1/с, и сила случайных толчков — средняя скорость ≈ 0,25 радиуса/с. */
const DRAG = 1.2;
const JOLT = 0.4;
/** Поворот: затухание и толчки — клетка медленно поворачивается туда-сюда. */
const SPIN_DRAG = 1.0;
const SPIN_JOLT = 0.35;
/** Пружина к центру колонии, 1/с²: колония держится вместе, как в капле. */
const COHESION = 0.25;
/** Отрыв: скорость каждой дочерней клетки от сестры вдоль оси деления, радиусов доли в секунду. */
const TEAR = 1.2;

/** Кадр, CSS px. Радиус доли одной клетки — `UNIT` CSS px. */
export const FRAME_W = 320;
export const FRAME_H = 220;
export const UNIT = 40;
/** Поле вокруг колонии в кадре, в радиусах доли. */
const MARGIN = 1.6;
/** Сколько взгляд догоняет колонию, с: камера плывёт, а не дёргается за каждой клеткой. */
const VIEW_LAG_S = 0.45;

/** Гладкая ступень на [0, 1]. */
function smooth01(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c * c * (3 - 2 * c);
}

/** Линейно. */
function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

/**
 * Генератор равномерных чисел 0…1 от сида (mulberry32).
 *
 * @param seed сид
 */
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

/** Клетка колонии. */
interface Cell {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  /** Сколько ещё покоиться до деления, с. */
  wait: number;
  /** Идёт деление: доля пройденного 0…1; `-1` — покой. */
  split: number;
  /** Непрозрачность: гаснет, когда взгляд уходит в другую клетку. */
  alpha: number;
  /** Сестра по делению и время рождения, с модели: пока сёстры расходятся, их капсулам можно перекрываться. */
  sib: number;
  born: number;
  /** Пятно — передней (0) или задней (1) доли родителя: подмена при разрыве идёт без скачка пятна. */
  nuc: 0 | 1;
}

/** Что нарисовать на месте клетки: покой (одна доля) или деление (две доли с перемычкой). */
export interface ColonyBody {
  /** Клетка; у проявляющихся дочерних — клетка с `<` или `>`. */
  key: string;
  kind: 'rest' | 'split';
  x: number;
  y: number;
  /** Поворот: у деления — ось, у покоя — куда смотрит пятно доли. */
  rot: number;
  /** Деление: расстояние между долями, в радиусах доли, и доля перемычки. */
  d: number;
  k: number;
  alpha: number;
  /** Слой: 0 — тело; 1 — рисунок той же клетки, проявляющийся поверх непрозрачного тела слоя 0. */
  layer: 0 | 1;
  /** Пятно клетки в покое: передней (0) или задней (1) доли дробящегося. */
  nuc: 0 | 1;
}

/** Кадр колонии: взгляд (центр в радиусах доли и масштаб — CSS px на радиус доли) и тела. */
export interface ColonyScene {
  view: { x: number; y: number; zoom: number };
  bodies: ColonyBody[];
}

/**
 * Расстояние между долями и перемычка делящейся клетки.
 *
 * @param p доля пройденного деления 0…1
 */
function lobes(p: number): { d: number; k: number } {
  const e = smooth01(p);
  return { d: SPLIT_GAP * e, k: WAIST * Math.sin(Math.PI * e) };
}

/**
 * Колония: модель, которую двигают шагами `STEP_S`.
 */
export class Colony {
  private cells: Cell[] = [];
  private nextId = 1;
  private readonly rand: () => number;
  private view = { x: 0, y: 0, zoom: UNIT };
  /** Сколько колония, выросшая до `COLONY_MAX`, уже покоится, с. */
  private full = 0;
  /** Взгляд уходит в клетку: доля пути, клетка и откуда взгляд начал. */
  private dive: { q: number; pick: number; from: { x: number; y: number; zoom: number } } | null = null;
  /** Время модели, с. */
  time = 0;
  /** Сколько раз колония начиналась заново с одной клетки. */
  cycles = 0;

  /**
   * @param seed сид случайности: при одном сиде колония одна и та же
   */
  constructor(seed = 1) {
    this.rand = rng(seed);
    this.cells.push(this.cell(0, 0, 0, 0, 0));
  }

  private cell(x: number, y: number, vx: number, vy: number, rot: number): Cell {
    return {
      id: this.nextId++,
      x,
      y,
      vx,
      vy,
      rot,
      spin: 0,
      wait: lerp(REST_MIN_S, REST_MAX_S, this.rand()),
      split: -1,
      alpha: 1,
      sib: 0,
      born: this.time,
      nuc: 0,
    };
  }

  /** Нормальное случайное (Бокс — Мюллер). */
  private gauss(): number {
    const u = Math.max(1e-9, this.rand());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * this.rand());
  }

  /**
   * Круги клетки для коллайдера: одна доля в покое, две — в делении.
   *
   * @param c клетка
   */
  private circles(c: Cell): [number, number][] {
    if (c.split < 0) return [[c.x, c.y]];
    const { d } = lobes(c.split);
    const ux = (Math.cos(c.rot) * d) / 2;
    const uy = (Math.sin(c.rot) * d) / 2;
    return [
      [c.x - ux, c.y - uy],
      [c.x + ux, c.y + uy],
    ];
  }

  /** Сколько клеток сейчас: делящаяся — одна. */
  get count(): number {
    return this.cells.length;
  }

  /** Все круги коллайдера: клетка, сестра по делению, время рождения и круги. */
  circlesOf(): { id: number; sib: number; born: number; circles: [number, number][] }[] {
    return this.cells.map((c) => ({ id: c.id, sib: c.sib, born: c.born, circles: this.circles(c) }));
  }

  /**
   * Шаг модели.
   *
   * @param dt шаг, с (`STEP_S`)
   */
  step(dt: number): void {
    this.time += dt;
    const cells = this.cells;
    let cx = 0;
    let cy = 0;
    for (const c of cells) {
      cx += c.x / cells.length;
      cy += c.y / cells.length;
    }
    const sq = Math.sqrt(dt);
    // блуждание, пружина к центру колонии, поворот
    for (const c of cells) {
      c.vx += (-DRAG * c.vx - COHESION * (c.x - cx)) * dt + JOLT * sq * this.gauss();
      c.vy += (-DRAG * c.vy - COHESION * (c.y - cy)) * dt + JOLT * sq * this.gauss();
      c.spin += -SPIN_DRAG * c.spin * dt + SPIN_JOLT * sq * this.gauss();
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.spin * dt;
    }
    // деление: срок покоя вышел — клетка медленно делится; кончила — две клетки
    let dividing = cells.filter((c) => c.split >= 0).length;
    const next: Cell[] = [];
    for (const c of cells) {
      if (c.split >= 0) {
        c.split += dt / DIVIDE_S;
        if (c.split >= 1) {
          const ux = (Math.cos(c.rot) * SPLIT_GAP) / 2;
          const uy = (Math.sin(c.rot) * SPLIT_GAP) / 2;
          // дочерние расходятся с малым толчком вдоль оси: деление не останавливает движение
          // Перемычка сошлась в точку: тело подменяется двумя клетками той же формы, на том же месте, с тем же
          // поворотом и теми же пятнами, и они отрываются друг от друга толчком вдоль оси.
          const tx = Math.cos(c.rot) * TEAR;
          const ty = Math.sin(c.rot) * TEAR;
          const a = this.cell(c.x - ux, c.y - uy, c.vx - tx, c.vy - ty, c.rot);
          const b = this.cell(c.x + ux, c.y + uy, c.vx + tx, c.vy + ty, c.rot);
          a.nuc = 1;
          a.spin = c.spin;
          b.spin = c.spin;
          a.sib = b.id;
          b.sib = a.id;
          a.alpha = c.alpha;
          b.alpha = c.alpha;
          next.push(a, b);
          continue;
        }
      } else if (this.dive === null) {
        c.wait -= dt;
        // клеток после всех начатых делений — не больше `COLONY_MAX`
        if (c.wait <= 0 && cells.length + dividing < COLONY_MAX) {
          c.split = 0;
          dividing++;
        }
      }
      next.push(c);
    }
    this.cells = next;
    this.collide();
    this.moveView(dt);
  }

  /**
   * Сколько капсулам пары можно перекрываться, в радиусах доли: только сёстрам сразу после деления.
   *
   * @param A клетка
   * @param B клетка
   */
  allowance(A: { id: number; sib: number; born: number }, B: { id: number; sib: number }): number {
    if (A.sib !== B.id || B.sib !== A.id) return 0;
    return (2 * COLLIDE_R - SPLIT_GAP) * (1 - smooth01((this.time - A.born) / PART_S));
  }

  /**
   * Коллайдер: пересекающиеся круги разных клеток расходятся на всё перекрытие, встречная скорость
   * вдоль удара гасится — клетки не отскакивают, а упираются.
   */
  private collide(): void {
    const cells = this.cells;
    for (let pass = 0; pass < PASSES; pass++) {
      for (let i = 0; i < cells.length; i++) {
        for (let j = i + 1; j < cells.length; j++) {
          const A = cells[i];
          const B = cells[j];
          const allow = this.allowance(A, B);
          for (const [ax, ay] of this.circles(A)) {
            for (const [bx, by] of this.circles(B)) {
              const dx = bx - ax;
              const dy = by - ay;
              const dist = Math.hypot(dx, dy) || 1e-6;
              const over = 2 * COLLIDE_R - allow - dist;
              if (over <= 0) continue;
              const nx = dx / dist;
              const ny = dy / dist;
              A.x -= (nx * over) / 2;
              A.y -= (ny * over) / 2;
              B.x += (nx * over) / 2;
              B.y += (ny * over) / 2;
              const rel = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
              if (rel < 0) {
                A.vx += (nx * rel) / 2;
                A.vy += (ny * rel) / 2;
                B.vx -= (nx * rel) / 2;
                B.vy -= (ny * rel) / 2;
              }
            }
          }
        }
      }
    }
  }

  /**
   * Взгляд: плывёт за колонией; когда она выросла — уходит в клетку у её центра, и цикл начинается снова.
   *
   * @param dt шаг, с
   */
  private moveView(dt: number): void {
    const cells = this.cells;
    if (this.dive === null && cells.length >= COLONY_MAX && cells.every((c) => c.split < 0)) {
      this.full += dt;
      if (this.full >= FULL_REST_S) {
        let cx = 0;
        let cy = 0;
        for (const c of cells) {
          cx += c.x / cells.length;
          cy += c.y / cells.length;
        }
        let pick = cells[0].id;
        let best = Infinity;
        for (const c of cells) {
          const r = Math.hypot(c.x - cx, c.y - cy);
          if (r < best) {
            best = r;
            pick = c.id;
          }
        }
        this.dive = { q: 0, pick, from: { ...this.view } };
      }
    }
    if (this.dive !== null) {
      const dv = this.dive;
      dv.q = Math.min(1, dv.q + dt / DIVE_S);
      const e = smooth01(dv.q);
      const p = cells.find((c) => c.id === dv.pick) ?? cells[0];
      this.view = { x: lerp(dv.from.x, p.x, e), y: lerp(dv.from.y, p.y, e), zoom: lerp(dv.from.zoom, UNIT, e) };
      // соседи гаснут раньше, чем взгляд уведёт их за край кадра
      for (const c of cells) if (c.id !== dv.pick) c.alpha = 1 - smooth01(dv.q / 0.4);
      if (dv.q >= 1) {
        // Взгляд в клетке: она — первая клетка следующего цикла, остальные ушли.
        this.cells = [p];
        p.wait = lerp(REST_MIN_S, REST_MAX_S, this.rand());
        this.dive = null;
        this.full = 0;
        this.cycles++;
      }
      return;
    }
    // Колония целиком в кадре, но клетка не крупнее, чем в начале цикла.
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const c of cells) {
      for (const [x, y] of this.circles(c)) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
    }
    const zoom = Math.min(UNIT, FRAME_W / (x1 - x0 + 2 + 2 * MARGIN), FRAME_H / (y1 - y0 + 2 + 2 * MARGIN));
    const k = 1 - Math.exp(-dt / VIEW_LAG_S);
    this.view = {
      x: lerp(this.view.x, (x0 + x1) / 2, k),
      y: lerp(this.view.y, (y0 + y1) / 2, k),
      zoom: lerp(this.view.zoom, zoom, k),
    };
  }

  /** Кадр: что нарисовать. */
  scene(): ColonyScene {
    const bodies: ColonyBody[] = [];
    for (const c of this.cells) {
      const key = String(c.id);
      const rest = (x: number, y: number, rot: number, alpha: number, layer: 0 | 1): ColonyBody => ({
        key,
        kind: 'rest',
        x,
        y,
        rot,
        d: 0,
        k: 0,
        alpha,
        layer,
        nuc: c.nuc,
      });
      if (c.split < 0) {
        bodies.push(rest(c.x, c.y, c.rot, c.alpha, 0));
        continue;
      }
      const { d, k } = lobes(c.split);
      const split: ColonyBody = {
        key,
        kind: 'split',
        x: c.x,
        y: c.y,
        rot: c.rot,
        d,
        k,
        alpha: c.alpha,
        layer: 0,
        nuc: 0,
      };
      const toSplit = smooth01(c.split / CROSS);
      if (toSplit < 1) {
        // начало: деление проявляется поверх клетки в покое
        bodies.push(rest(c.x, c.y, c.rot, c.alpha, 0));
        bodies.push({ ...split, alpha: toSplit * c.alpha, layer: 1 });
      } else bodies.push(split);
    }
    return { view: { ...this.view }, bodies };
  }
}

/** Тело дробящегося для экрана загрузки: без стойкостей и жгутиков, оболочка тонкая (D285). */
const SPEC: BodySpec = {
  r: 10,
  speedBin: 0,
  speed: 1,
  hpBin: 0,
  resist: [0, 0, 0],
  armorBin: 1,
  split: 1,
  size: 1,
};

/** Радиус доли дробящегося в пикселях поля (`bodyGeom`): модель считает в этих радиусах. */
const LOBE = bodyGeom(SPEC).a;

/** Плотность текстуры тела не выше этой: крупнее рисунок не нужен, а память растёт квадратом. */
const MAX_DENSITY = 8;

/** Рисовальщик тел: тело — холст с телом в центре; капсула — тон светлого ореола. */
interface BodyPainter {
  /**
   * Тело: покой — доля без капсулы (капсулы кладутся отдельным слоем под телами), деление — дробящийся
   * с перемычкой и своей общей капсулой.
   */
  body(kind: 'rest' | 'split', d: number, s: number, nuc: 0 | 1): HTMLCanvasElement;
  capsule: string;
}

/** Капсула — обводка по контуру тела, как в `paintBody`: ширина 3,8 px поля, тон на 90 %. */
const CAPSULE_W = 3.8;
const CAPSULE_ALPHA = 0.9;

/**
 * Рисовальщик тел с кэшем: покой — по плотности и пятну, деление — по плотности и расстоянию между
 * долями шагом 1/24 (соседние кадры и соседние клетки берут одну текстуру).
 *
 * @param T тона микроба
 */
function bodyPainter(T: MicrobeTones): BodyPainter {
  const cache = new Map<string, HTMLCanvasElement>();
  const nucs = [lobeNuc(SPEC, 0), lobeNuc(SPEC, 1)];
  const cap = T.microbe.capsule;
  return {
    capsule: `rgb(${(cap >> 16) & 255} ${(cap >> 8) & 255} ${cap & 255} / ${CAPSULE_ALPHA})`,
    body: (kind, d, s, nuc) => {
      const e = kind === 'rest' ? 0 : Math.round((d / SPLIT_GAP) * 24) / 24;
      const key = `${kind}|${s}|${e}|${kind === 'rest' ? nuc : 0}`;
      let cv = cache.get(key);
      if (cv === undefined) {
        cv = document.createElement('canvas');
        if (kind === 'rest') paintDynamic(cv, T, SPEC, s, { lobe: { nuc: nucs[nuc], pale: 0, crumple: 0, halo: 0 } });
        else paintDynamic(cv, T, SPEC, s, { split: { d: SPLIT_GAP * e * LOBE, k: WAIST * Math.sin(Math.PI * e) } });
        cache.set(key, cv);
        // держим последние: взгляд меняет плотность плавно, старые текстуры больше не нужны
        while (cache.size > 64) {
          const first = cache.keys().next();
          if (first.done === true) break;
          cache.delete(first.value);
        }
      }
      return cv;
    },
  };
}

/**
 * Нарисовать кадр колонии: капсулы клеток в покое, затем тела, затем рисунки, проявляющиеся поверх.
 * Капсулы — под всеми телами: капсулы соседей, едва оторвавшихся друг от друга, перекрыты, и капсула
 * одной клетки, нарисованная поверх тела другой, выглядела бы наползанием.
 *
 * @param ctx контекст холста в пикселях устройства
 * @param dpr пикселей устройства на CSS px
 * @param s кадр
 * @param paint рисовальщик тел
 */
function paintColony(ctx: CanvasRenderingContext2D, dpr: number, s: ColonyScene, paint: BodyPainter): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  // пикселей устройства на пиксель поля тела; текстура — шагом 0,5, дальше масштабом
  const px = (s.view.zoom / LOBE) * dpr;
  const q = Math.min(MAX_DENSITY, Math.max(1, Math.round(px * 2) / 2));
  const at = (b: ColonyBody): [number, number] => [
    (FRAME_W / 2 + (b.x - s.view.x) * s.view.zoom) * dpr,
    (FRAME_H / 2 + (b.y - s.view.y) * s.view.zoom) * dpr,
  ];
  ctx.strokeStyle = paint.capsule;
  ctx.lineWidth = CAPSULE_W * px;
  for (const b of s.bodies) {
    if (b.kind !== 'rest' || b.layer !== 0 || b.alpha <= 0.002) continue;
    const [x, y] = at(b);
    ctx.globalAlpha = b.alpha;
    ctx.beginPath();
    ctx.arc(x, y, LOBE * px, 0, 2 * Math.PI);
    ctx.stroke();
  }
  const order = [...s.bodies].sort((a, b) => a.layer - b.layer);
  for (const b of order) {
    if (b.alpha <= 0.002) continue;
    const tex = paint.body(b.kind, b.d, q, b.nuc);
    const scale = px / q;
    const c = Math.cos(b.rot) * scale;
    const sn = Math.sin(b.rot) * scale;
    const [x, y] = at(b);
    ctx.globalAlpha = b.alpha;
    ctx.setTransform(c, sn, -sn, c, x, y);
    ctx.drawImage(tex, -tex.width / 2, -tex.height / 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  ctx.globalAlpha = 1;
}

/** Смонтированный экран загрузки. */
export interface Loader {
  /** Ткань пришла (или считать её нечем): экран гаснет и уходит из DOM. */
  done(): void;
}

/**
 * Показать экран загрузки.
 *
 * @param host слой экранов (`#screen`)
 * @param opts палитра, режим «меньше движения», подпись
 * @param opts.pal палитра «Препарата»
 * @param opts.reduced «меньше движения»: вместо движения — неподвижный кадр колонии
 * @param opts.label подпись под колонией — строка `ui.loading`
 */
export function mountLoader(host: HTMLElement, opts: { pal: Palette; reduced: boolean; label: string }): Loader {
  const root = document.createElement('section');
  root.className = 'loader';
  root.dataset.screen = 'loading';
  root.dataset.hud = 'loader';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  const cv = document.createElement('canvas');
  cv.className = 'loader__cell';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(3, globalThis.devicePixelRatio || 1);
  cv.width = Math.round(FRAME_W * dpr);
  cv.height = Math.round(FRAME_H * dpr);
  cv.style.width = `${FRAME_W}px`;
  cv.style.height = `${FRAME_H}px`;
  const text = document.createElement('p');
  text.className = 'loader__text';
  text.textContent = opts.label;
  root.append(cv, text);
  host.append(root);

  const ctx = cv.getContext('2d');
  let raf = 0;
  if (ctx !== null && opts.pal.living !== undefined) {
    const painter = bodyPainter(microbeTones(opts.pal));
    const colony = new Colony(1);
    if (opts.reduced) {
      // неподвижный кадр: колония из нескольких клеток, одна на середине деления
      const midSplit = (): boolean =>
        colony.scene().bodies.some((b) => b.kind === 'split' && b.layer === 0 && b.d > 0.8);
      for (let i = 0; i < 6000 && (colony.count < 4 || !midSplit()); i++) colony.step(STEP_S);
      paintColony(ctx, dpr, colony.scene(), painter);
    } else {
      let last = performance.now();
      let acc = 0;
      const tick = (now: number): void => {
        // шагом модели, не больше четверти секунды за кадр: из фоновой вкладки колония не прыгает
        acc = Math.min(acc + (now - last) / 1000, 0.25);
        last = now;
        while (acc >= STEP_S) {
          colony.step(STEP_S);
          acc -= STEP_S;
        }
        paintColony(ctx, dpr, colony.scene(), painter);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
  }

  let gone = false;
  return {
    done: (): void => {
      if (gone) return;
      gone = true;
      root.dataset.done = 'true';
      setTimeout(() => {
        cancelAnimationFrame(raf);
        root.remove();
      }, FADE_MS);
    },
  };
}
