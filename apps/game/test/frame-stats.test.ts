/**
 * T-0.6.6 · счётчик кадров окна фоновой эволюции (GDD §17.8, §4.2, D109).
 *
 * Меряется здесь не «сколько кадров нарисовал Pixi», а **окно**: §17.8 отдаёт кадр тикеру Pixi, а
 * критерий дня 6 говорит про фоновую эволюцию, то есть про промежуток между подъёмом и снятием
 * флага `evolving` (§4.2, §4.4). Всё, что снаружи окна, счётчику не принадлежит: кадры волны меряет
 * не он, и складывать их вместе значило бы усреднить просадку эволюции по всему забегу.
 *
 * Настоящий `Application` здесь не поднимается ни разу: `Application.init()` под jsdom падает
 * («CanvasRenderer is not yet implemented», «Грабли» T-0.5.3), поэтому на месте тикера стоит стуб —
 * тот же приём, что у `RenderHost` в `render-app.test.ts`. Стуб отдаёт ровно то, что счётчик берёт
 * у тикера: подписку и длину кадра `deltaMS`.
 *
 * Эталонные длины кадров выписаны числами: порог — `1000 / 60` мс из строки «Кадр» §17.8, то есть
 * 16,67 мс, и кадры 10 и 16 мс стоят под ним, а 20 и 50 — над.
 */
import { describe, expect, it } from 'vitest';

import type { FrameStats, TickerHost } from '../src/render/frame-stats';
import { startFrameStats } from '../src/render/frame-stats';

/**
 * Стуб тикера Pixi: подписка и кадр заданной длины.
 *
 * Кадр подаётся вручную, а не часами: счётчик обязан считать то, что ему сообщил тикер, и ни одно
 * число здесь не приходит из стенных часов — иначе тест мерил бы машину, а не счётчик.
 */
function tickerStub(): { host: TickerHost; frame(deltaMS: number): void } {
  const callbacks: ((ticker: { deltaMS: number }) => void)[] = [];
  return {
    host: {
      ticker: {
        add(fn: (ticker: { deltaMS: number }) => void): void {
          callbacks.push(fn);
        },
        remove(fn: (ticker: { deltaMS: number }) => void): void {
          const at = callbacks.indexOf(fn);
          if (at >= 0) callbacks.splice(at, 1);
        },
      },
    },
    frame(deltaMS: number): void {
      for (const fn of callbacks) fn({ deltaMS });
    },
  };
}

/** Сводка счётчика в том виде, в каком её читает `window.__antigen.frameStats`. */
function summary(stats: FrameStats): { frames: number; worstMs: number; slowFrames: number } {
  return { frames: stats.frames, worstMs: stats.worstMs, slowFrames: stats.slowFrames };
}

describe('T-0.6.6 · счётчик кадров', () => {
  it('Счётчик кадров копит только окно фоновой эволюции', () => {
    const ticker = tickerStub();
    const stats = startFrameStats(ticker.host);

    // До окна счётчик молчит: кадры фазы `build` и волны эволюции не принадлежат.
    ticker.frame(10);
    ticker.frame(50);
    expect(summary(stats), 'кадры вне окна не считаются').toEqual({ frames: 0, worstMs: 0, slowFrames: 0 });

    stats.markEvolving(true);
    ticker.frame(10);
    ticker.frame(20);
    expect(summary(stats), 'кадры окна посчитаны').toEqual({ frames: 2, worstMs: 20, slowFrames: 1 });

    // Окно закрылось приходом поколения (§4.4): дальше счёт снова не идёт, а накопленное остаётся.
    stats.markEvolving(false);
    ticker.frame(50);
    expect(summary(stats), 'после окна счёт стоит, накопленное цело').toEqual({
      frames: 2,
      worstMs: 20,
      slowFrames: 1,
    });

    // Второе окно продолжает ту же сводку: за забег окон столько же, сколько отчётов, и сводка у
    // них одна — иначе последний отчёт стирал бы просадку всех предыдущих.
    stats.markEvolving(true);
    ticker.frame(16);
    expect(summary(stats), 'второе окно копит в ту же сводку').toEqual({ frames: 3, worstMs: 20, slowFrames: 1 });
  });

  it('Счётчик кадров считает кадры длиннее бюджета 60 FPS', () => {
    const ticker = tickerStub();
    const stats = startFrameStats(ticker.host);
    stats.markEvolving(true);

    // 16 мс — это 62,5 FPS, кадр укладывается; 16,67 мс — ровно бюджет, и он тоже не просадка;
    // 17 мс — уже 58,8 FPS. Граница проверяется с обеих сторон: сравнение `>=` вместо `>` красило
    // бы ровный бюджет просадкой, а `>` на большем числе — пропускало бы настоящую.
    ticker.frame(16);
    expect(stats.slowFrames, 'кадр 16 мс укладывается в 60 FPS').toBe(0);
    ticker.frame(1000 / 60);
    expect(stats.slowFrames, 'кадр ровно в бюджет не просадка').toBe(0);
    ticker.frame(17);
    expect(stats.slowFrames, 'кадр 17 мс — просадка ниже 60 FPS').toBe(1);
    ticker.frame(50);
    expect(stats.slowFrames, 'кадр 50 мс — вторая просадка').toBe(2);

    expect(stats.frames, 'кадров окна всего').toBe(4);
    expect(stats.worstMs, 'самый долгий кадр окна').toBe(50);
  });
});
