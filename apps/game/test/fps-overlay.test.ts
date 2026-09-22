/**
 * Экранный счётчик кадров (`?fps=1`) — инструмент разработчика.
 *
 * Проверяется ровно то, ради чего он заведён: включается адресом и только им, считает кадры тикера,
 * показывает вместе со средним худший кадр окна и число просадок, снимается без следа.
 */

import { describe, expect, it } from 'vitest';

import type { FrameTicker, TickerHost } from '../src/render/frame-stats';
import { fpsRequested, mountFpsOverlay } from '../src/render/fps-overlay';

/** Тикер под управлением теста: кадры подаёт сам тест, стенных часов здесь нет (D109). */
function tickerStub(): TickerHost & { frame(deltaMS: number): void; subscribers(): number } {
  const handlers: ((t: { deltaMS: number }) => void)[] = [];
  const ticker: FrameTicker = {
    add: (fn) => void handlers.push(fn),
    remove: (fn) => {
      const i = handlers.indexOf(fn);
      if (i >= 0) handlers.splice(i, 1);
    },
  };
  return {
    ticker,
    frame: (deltaMS) => handlers.slice().forEach((fn) => fn({ deltaMS })),
    subscribers: () => handlers.length,
  };
}

/** Длина ровного кадра 60 FPS, мс. */
const SMOOTH_MS = 1000 / 60;

describe('T-0.7 · экранный счётчик кадров', () => {
  it('включается только параметром ?fps=1', () => {
    expect(fpsRequested('?fps=1')).toBe(true);
    expect(fpsRequested('?seed=3A7F19C2&fps=1')).toBe(true);
    // Ноль выключает, а не включает: иначе `?fps=0` читался бы как «параметр есть, значит да».
    expect(fpsRequested('?fps=0')).toBe(false);
    expect(fpsRequested('?fps')).toBe(false);
    expect(fpsRequested('')).toBe(false);
    expect(fpsRequested('?seed=3A7F19C2')).toBe(false);
  });

  it('строка появляется после окна замера и несёт средний, худший и просадки', () => {
    const host = tickerStub();
    const root = document.createElement('div');
    mountFpsOverlay(host, root);
    const node = root.querySelector<HTMLElement>('[data-fps]');

    expect(node, 'узел счётчика вставлен сразу').not.toBeNull();
    expect(node?.textContent, 'до первого окна показывать нечего').toBe('');

    // Тридцать ровных кадров — это 500 мс окна ровно: строка обязана появиться.
    for (let i = 0; i < 30; i++) host.frame(SMOOTH_MS);
    expect(node?.textContent, '60 FPS на ровных кадрах').toBe('60 FPS · худший 17 мс · просадок 0');

    // Следующее окно с одним долгим кадром: среднее держится, а худший и просадки его выдают —
    // ради этого они и печатаются рядом, одно среднее рывок спрятало бы.
    for (let i = 0; i < 29; i++) host.frame(SMOOTH_MS);
    host.frame(100);
    expect(node?.textContent, 'худший кадр окна виден отдельно от среднего').toMatch(
      /^\d+ FPS · худший 100 мс · просадок 1$/,
    );
  });

  it('снимается без следа: ни узла, ни подписки', () => {
    const host = tickerStub();
    const root = document.createElement('div');
    const overlay = mountFpsOverlay(host, root);

    expect(host.subscribers(), 'подписка на тикер одна').toBe(1);
    overlay.stop();
    expect(host.subscribers(), 'после stop подписки нет').toBe(0);
    expect(root.querySelector('[data-fps]'), 'узел убран').toBeNull();
  });
});
