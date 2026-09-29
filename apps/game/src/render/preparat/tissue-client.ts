/**
 * Ткань «Препарата» в фоновом Worker-е и плотности растра под масштаб поля (D288, §14.3). Отдельным
 * модулем, а не в точке входа: его берут и игра, и отладочные страницы, а импорт `main.ts` поднимает
 * игру целиком.
 */
import type { Margins } from '../../ui/layout';
import type { RenderApp } from '../app';
import { CELL_PX } from '../app';
import type { Rgb } from './noise';
import type { TissueFields } from './tissue';
import type { StainWorld } from './world';

/**
 * Плотность растра текстур поля: не меньше масштаба поля на экране, шагом 0,5, от 1 до 5 (D288).
 *
 * @param scale масштаб поля
 * @param dpr плотность экрана
 */
export function textureDensity(scale: number, dpr: number): number {
  return Math.min(5, Math.max(1, Math.ceil(scale * dpr * 2 - 1e-6) / 2));
}

/**
 * Плотность растра ткани: целая, от 1 до 4 — выше растр ×4 растягивается (D288, решение исследования О-3).
 *
 * @param scale масштаб поля
 * @param dpr плотность экрана
 */
export function tissueDensity(scale: number, dpr: number): number {
  return Math.min(4, Math.max(1, Math.ceil(scale * dpr - 1e-6)));
}

/**
 * Наибольшая сторона растра ткани на всё окно, px (D322): больше не всякая графика держит в одной
 * текстуре. Растр карты при ×4 — 3072 px.
 */
export const MAX_TISSUE_SIDE = 8192;

/**
 * Плотность растра ткани на всё окно (D322): как у карты, но не выше 3 и так, чтобы сторона растра не
 * вышла за `MAX_TISSUE_SIDE`, — растр в разы больше карты.
 *
 * @param scale масштаб поля
 * @param dpr плотность экрана
 * @param w ширина растра 1×, px поля
 * @param h высота растра 1×, px поля
 */
export function surroundDensity(scale: number, dpr: number, w: number, h: number): number {
  let K = Math.min(3, tissueDensity(scale, dpr));
  while (K > 1 && Math.max(w, h) * K > MAX_TISSUE_SIDE) K--;
  return K;
}

/** Запас полей растра, клетки: мелкая подвижка окна растр на всё окно не пересчитывает. */
const MARGIN_SLACK = 2;

/** Сколько ждать конца перетаскивания окна, прежде чем пересчитывать растр на всё окно, мс. */
const REFIT_WAIT_MS = 200;

/** Ткань за краем карты из Worker-а (D322): см. `tissue.worker.ts`. */
export interface SurroundReply {
  dist: Float32Array;
  low: Uint8ClampedArray;
  lw: number;
  lh: number;
  far: Rgb;
  veil: Uint8Array;
}

/** Подача ткани миру. */
export interface TissueFeed {
  /**
   * Окно, композиция или плотность экрана сменились: ткань догоняет масштаб поля, а в погружённой
   * композиции (D322) — и поля вокруг карты.
   *
   * @param m поля вокруг карты до края страницы, клетки; `null` — ткань только под картой
   */
  refit(m: Margins | null): void;
  /**
   * Плотность растра, которую ткань догоняет при нынешнем окне: снимок сравним, когда она пришла. Пока
   * сетка ждёт пересчёта под выросшее окно или её растр ещё не пришёл — `Infinity`.
   */
  target(): number;
}

/**
 * Ткань «Препарата» в фоновом Worker-е: растр 1×, затем чёткий растр под масштаб поля (D288). В
 * погружённой композиции (D322) — растр на всё окно: сетка шире карты с запасом в две клетки, растр
 * пересчитывается, только когда окно вышло за запас; до прихода нового старый растр остаётся на поле.
 *
 * @param world мир поля
 * @param render приложение Pixi
 * @param failed Worker ткани упал: ткани не будет, поле остаётся на плоской заглушке, а экран загрузки
 *   (D323) обязан уйти
 */
export function startTissue(world: StainWorld, render: RenderApp, failed: () => void = (): void => {}): TissueFeed {
  const dpr = (): number => globalThis.devicePixelRatio || 1;
  if (typeof Worker === 'undefined') {
    failed();
    return { refit: (): void => {}, target: (): number => 1 };
  }
  let worker: Worker | null = null;
  let base: { region: Uint8Array; F: TissueFields } | null = null;
  /** Поля растра, который считается или уже на поле; `null` — растр только под картой. */
  let margins: Margins | null = null;
  /** Самая плотная ткань, которую уже просили у этой сетки: растр только догоняет окно. */
  let asked = 1;
  let started = false;
  let waiting: ReturnType<typeof setTimeout> | null = null;

  const targetFor = (m: Margins | null): number => {
    const scale = render.app.stage.scale.x;
    if (m === null) return tissueDensity(scale, dpr());
    const { biome } = world;
    return surroundDensity(scale, dpr(), (biome.width + m.l + m.r) * CELL_PX, (biome.height + m.t + m.b) * CELL_PX);
  };
  const want = (): void => {
    if (base === null || worker === null) return;
    const K = targetFor(margins);
    if (K <= asked) return;
    asked = K;
    worker.postMessage({ id: 1 + K, kind: 'k', K });
  };
  const begin = (m: Margins | null): void => {
    // Новая сетка — новый Worker: ответ прежнего расчёта опоздал бы и лёг поверх нового растра.
    worker?.terminate();
    const w = new Worker(new URL('./tissue.worker.ts', import.meta.url), { type: 'module' });
    worker = w;
    margins = m;
    asked = 1;
    base = null;
    const req = world.tissueRequest(m);
    w.onerror = (e: ErrorEvent): void => {
      console.error(`ткань: Worker упал — ${e.message}`);
      failed();
    };
    w.onmessage = (e: MessageEvent): void => {
      const msg = e.data as
        | {
            kind: 'base';
            pixels: Uint8ClampedArray;
            region: Uint8Array;
            sdL: Float32Array;
            sdD: Float32Array;
            sdWalk: Float32Array;
            sdL0: Float32Array;
            rs: number;
            surround: SurroundReply | null;
          }
        | { kind: 'k'; K: number; pixels: Uint8ClampedArray };
      if (msg.kind === 'base') {
        const W = req.input.width * CELL_PX;
        const H = req.input.height * CELL_PX;
        const empty = new Float32Array(0);
        base = {
          region: msg.region,
          F: {
            W,
            H,
            ox: (req.input.origin?.x ?? 0) * CELL_PX,
            oy: (req.input.origin?.y ?? 0) * CELL_PX,
            rs: msg.rs,
            sdL: msg.sdL,
            sdD: msg.sdD,
            sdWalk: msg.sdWalk,
            sdL0: msg.sdL0,
            sdD0: empty,
            vertS: empty,
          },
        };
        world.setTissue(1, msg.pixels, base, { m, input: req.input, surround: msg.surround });
        want();
      } else if (base !== null) {
        world.setTissue(msg.K, msg.pixels, base, { m, input: req.input, surround: null });
      }
    };
    w.postMessage({ id: 1, kind: 'base', ...req });
  };
  const covers = (have: Margins | null, need: Margins | null): boolean => {
    if (have === null || need === null) return have === need;
    return have.l >= need.l && have.t >= need.t && have.r >= need.r && have.b >= need.b;
  };

  return {
    refit: (m: Margins | null): void => {
      if (started && covers(margins, m)) {
        // окно вернулось в запас нынешней сетки — отложенный пересчёт больше не нужен
        if (waiting !== null) clearTimeout(waiting);
        waiting = null;
        want();
        return;
      }
      const next =
        m === null
          ? null
          : { l: m.l + MARGIN_SLACK, t: m.t + MARGIN_SLACK, r: m.r + MARGIN_SLACK, b: m.b + MARGIN_SLACK };
      if (waiting !== null) clearTimeout(waiting);
      waiting = null;
      // Первый растр — сразу; пересчёт под выросшее окно — по концу перетаскивания: каждый пересчёт
      // сетки на всё окно занимает секунды, а старый растр до его конца остаётся на поле.
      if (!started) {
        started = true;
        begin(next);
        return;
      }
      waiting = setTimeout(() => {
        waiting = null;
        begin(next);
      }, REFIT_WAIT_MS);
    },
    // Пока сетка ждёт пересчёта или её растр 1× ещё не пришёл, ткань окно не закрывает: цели нет.
    target: (): number => (waiting !== null || base === null ? Infinity : targetFor(margins)),
  };
}
