/**
 * Ткань «Препарата» в фоновом Worker-е и плотности растра под масштаб поля (D288, §14.3). Отдельным
 * модулем, а не в точке входа: его берут и игра, и отладочные страницы, а импорт `main.ts` поднимает
 * игру целиком.
 */
import type { RenderApp } from '../app';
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
 * Ткань «Препарата» в фоновом Worker-е: растр 1×, затем чёткий растр под масштаб поля (D288).
 *
 * @param world мир поля
 * @param render приложение Pixi
 * @returns перезапрос: догнать растром ткани нынешний масштаб поля
 */
export function startTissue(world: StainWorld, render: RenderApp): () => void {
  if (typeof Worker === 'undefined') return (): void => {};
  const worker = new Worker(new URL('./tissue.worker.ts', import.meta.url), { type: 'module' });
  const req = world.tissueRequest();
  let base: { region: Uint8Array; F: TissueFields } | null = null;
  /** Самая плотная ткань, которую уже просили: растр только догоняет окно и не пересчитывается вниз. */
  let asked = 1;
  const want = (): void => {
    if (base === null) return;
    const K = tissueDensity(render.app.stage.scale.x, globalThis.devicePixelRatio || 1);
    if (K <= asked) return;
    asked = K;
    worker.postMessage({ id: 1 + K, kind: 'k', K });
  };
  worker.onmessage = (e: MessageEvent): void => {
    const m = e.data as
      | {
          kind: 'base';
          pixels: Uint8ClampedArray;
          region: Uint8Array;
          sdL: Float32Array;
          sdD: Float32Array;
          sdWalk: Float32Array;
          sdL0: Float32Array;
          rs: number;
        }
      | { kind: 'k'; K: number; pixels: Uint8ClampedArray };
    if (m.kind === 'base') {
      const W = req.input.width * 32;
      const H = req.input.height * 32;
      const empty = new Float32Array(0);
      base = {
        region: m.region,
        F: { W, H, rs: m.rs, sdL: m.sdL, sdD: m.sdD, sdWalk: m.sdWalk, sdL0: m.sdL0, sdD0: empty, vertS: empty },
      };
      world.setTissue(1, m.pixels, base);
      want();
    } else if (base !== null) {
      world.setTissue(m.K, m.pixels, base);
    }
  };
  worker.postMessage({ id: 1, kind: 'base', ...req });
  // Окно выросло или сменилась плотность экрана — ткань догоняет масштаб поля (решение 16 журнала).
  return want;
}
