/**
 * Картинки панели (D288): значок башни в магазине и в строке ответа, тело врага «до → после» в
 * подробностях карты. Рисуют те же функции, что и поле «Препарата», поэтому картинка в панели и тело
 * на поле — одно и то же. Без Canvas2D (jsdom тестов) и без тонов живого поля (`?look=infographic`)
 * картинок нет, и панель обходится текстом.
 */
import type { Genome } from '@antigen/core';
import { quantizeForVisual } from '@antigen/core';

import type { Palette } from '../render/palette';
import {
  bodySpec,
  flagellaPoints,
  immuneCell,
  microbeTexture,
  microbeTones,
  towerKind,
} from '../render/preparat/bodies';
import { cssColor } from './palette-css';

/** Рисовальщики панели. */
export interface PanelPainters {
  /**
   * Значок башни в холсте размера `px` CSS-пикселей.
   *
   * @param cv холст
   * @param towerId башня с префиксом
   * @param px размер в CSS-пикселях
   */
  tower(cv: HTMLCanvasElement, towerId: string, px: number): void;
  /**
   * Тело врага по геному — как на поле, высотой 40 CSS-пикселей.
   *
   * @param cv холст
   * @param g геном
   */
  body(cv: HTMLCanvasElement, g: Genome): void;
}

/**
 * Рисовальщики панели под палитру; `null` — картинок не будет.
 *
 * @param pal палитра вида поля
 * @param layers «Слои» оболочки (D298) — как у поля, чтобы значок врага не расходился с телом на поле
 */
export function panelPainters(pal: Palette, layers = true): PanelPainters | null {
  if (pal.living === undefined || typeof OffscreenCanvas === 'undefined') return null;
  const living = pal.living;
  const tones = microbeTones(pal);
  const dpr = (): number => Math.min(3, globalThis.devicePixelRatio || 1);
  const icons = new Map<string, HTMLCanvasElement>();
  return {
    tower(cv, towerId, px): void {
      const d = Math.ceil(dpr()) + 1;
      const key = `${towerId}|${d}`;
      let src = icons.get(key);
      if (src === undefined) {
        // Рисовальщик клетки ждёт тип башни без префикса пространства, как у поля (`world.ts`).
        src = immuneCell(pal, towerKind(towerId), d).canvas;
        icons.set(key, src);
      }
      cv.width = Math.round(px * d);
      cv.height = Math.round(px * d);
      cv.style.width = `${px}px`;
      cv.style.height = `${px}px`;
      cv.getContext('2d')?.drawImage(src, 0, 0, cv.width, cv.height);
    },
    body(cv, g): void {
      const s = 2 * dpr();
      const spec = bodySpec(g, quantizeForVisual(g));
      const tex = microbeTexture(tones, spec, s, { layers });
      const flags = flagellaPoints(spec, 0);
      let tail = 0;
      for (const line of flags) for (const [x] of line) tail = Math.max(tail, -x);
      const half = tex.canvas.width / 2;
      const W = Math.ceil(half * 2 + tail * s) + 2;
      const H = tex.canvas.height;
      cv.width = W;
      cv.height = H;
      cv.style.height = '40px';
      cv.style.width = `${(40 * W) / H}px`;
      const ctx = cv.getContext('2d');
      if (ctx === null) return;
      const cx = W - half - 1;
      const cy = H / 2;
      ctx.strokeStyle = cssColor(living.microbe.flag);
      ctx.lineWidth = 1.1 * s;
      ctx.lineCap = 'round';
      for (const line of flags) {
        ctx.beginPath();
        line.forEach(([x, y], i) =>
          i === 0 ? ctx.moveTo(cx + x * s, cy + y * s) : ctx.lineTo(cx + x * s, cy + y * s),
        );
        ctx.stroke();
      }
      ctx.drawImage(tex.canvas, cx - half, cy - H / 2);
    },
  };
}
