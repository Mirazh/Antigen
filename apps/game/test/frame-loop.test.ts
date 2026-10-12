/**
 * Кадровый цикл боевой волны (T-0.6.6, круг 1) — `advanceOnFrames`.
 *
 * Он ведёт волну на БОЕВОЙ странице: один тик на кадр тикера Pixi (§17.8, D109), и он же снимает
 * след представления `peakViews` — свидетельство (5) критерия дня. До этого файла его не покрывал
 * ни один юнит-тест: функция была модульно-приватной, и единственной её проверкой был спек полного
 * забега — десять минут на прогон. Аудит дня показал, что и он почти не видит её охраны.
 *
 * Тикер и слои берутся структурными срезами (`FrameTicker`, `FrameLayers`): настоящее приложение
 * Pixi под jsdom не поднимается («CanvasRenderer is not yet implemented»), и шов здесь тот же, что
 * у `RenderHost` дня 5.
 */
import { describe, expect, it } from 'vitest';

import type { RunRenderTrace } from '../src/e2e/parity';
import type { FrameLayers } from '../src/main';
import { advanceOnFrames } from '../src/main';
import type { FrameTicker } from '../src/render/frame-stats';
import type { WaveLoop } from '../src/state/wave-loop';

/** Длина кадра: число любое, лишь бы одно и то же — цикл его только передаёт дальше. */
const FRAME_MS = 16;

/** Подставной тикер: кадры даёт тест, а не часы. */
function tickerStub(): { host: FrameTicker; frame(): void; subscribers: number } {
  const callbacks: ((ticker: { deltaMS: number }) => void)[] = [];
  return {
    host: {
      add(fn: (ticker: { deltaMS: number }) => void): void {
        callbacks.push(fn);
      },
      remove(fn: (ticker: { deltaMS: number }) => void): void {
        const at = callbacks.indexOf(fn);
        if (at >= 0) callbacks.splice(at, 1);
      },
    },
    frame(): void {
      for (const fn of [...callbacks]) fn({ deltaMS: FRAME_MS });
    },
    get subscribers(): number {
      return callbacks.length;
    },
  };
}

/** Слой существ: цикл читает у сцены только длину, и подставить её — вся оснастка. */
function layersWith(live: number): { layers: FrameLayers; set(n: number): void } {
  const children: unknown[] = new Array<unknown>(live).fill(null);
  return {
    layers: { creatures: { children } },
    set(n: number): void {
      children.length = 0;
      for (let i = 0; i < n; i++) children.push(null);
    },
  };
}

/** Подставной лок-степ: шаг разрешает тест, и он же считает вызовы. */
function loopStub(): WaveLoop & { calls: number; settle(): void; fail(message: string): void; finishWave(): void } {
  let pending: { resolve: () => void; reject: (failure: Error) => void } | null = null;
  const loop = {
    tick: 0,
    done: false,
    calls: 0,
    advance(): Promise<void> {
      loop.calls++;
      return new Promise<void>((resolve, reject) => {
        pending = { resolve, reject };
      });
    },
    finish(): Promise<never> {
      throw new Error('не нужен этому тесту');
    },
    settle(): void {
      const p = pending;
      pending = null;
      p?.resolve();
    },
    fail(message: string): void {
      const p = pending;
      pending = null;
      p?.reject(new Error(message));
    },
    finishWave(): void {
      loop.done = true;
    },
  };
  return loop as unknown as WaveLoop & {
    calls: number;
    settle(): void;
    fail(message: string): void;
    finishWave(): void;
  };
}

/** Дать микроочереди доставить разрешённые промиси. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
}

describe('T-0.6.6 · кадровый цикл боевой волны', () => {
  it('пока ответ шага не пришёл, кадр пропускается', async () => {
    // Шаг за Worker-ом асинхронный, и второй `advance` поверх незакрытого первого перепутал бы
    // порядок тиков. Снятие охраны не роняет ни спек полного забега, ни один прежний тест: журнал
    // всё равно доезжает, а порядок расходится молча.
    const ticker = tickerStub();
    const loop = loopStub();
    const scene = layersWith(0);
    const trace: RunRenderTrace = { peakViews: 0, minCoreHp: Number.POSITIVE_INFINITY };
    void advanceOnFrames(ticker.host, loop, scene.layers, trace);

    ticker.frame();
    expect(loop.calls, 'первый кадр шагнул').toBe(1);

    // Три кадра подряд, пока ответа нет: цикл обязан молчать.
    ticker.frame();
    ticker.frame();
    ticker.frame();
    expect(loop.calls, 'кадры поверх незакрытого шага не шагают').toBe(1);

    loop.settle();
    await settle();
    ticker.frame();
    expect(loop.calls, 'ответ пришёл — следующий кадр шагает').toBe(2);
  });

  it('след представления копит МАКСИМУМ живых видов, а не последнее число', async () => {
    // `peakViews` — свидетельство (5) критерия дня: число рождается только на пути «журнал →
    // Playback → сцена». Подсадка «писать последнее вместо максимума» невидима любому прогону, где
    // существа не умирают: на конце волны их ноль, и след обнулялся бы вместе с ними.
    const ticker = tickerStub();
    const loop = loopStub();
    const scene = layersWith(3);
    const trace: RunRenderTrace = { peakViews: 0, minCoreHp: Number.POSITIVE_INFINITY };
    void advanceOnFrames(ticker.host, loop, scene.layers, trace);

    ticker.frame();
    expect(trace.peakViews).toBe(3);

    loop.settle();
    await settle();
    scene.set(7);
    ticker.frame();
    expect(trace.peakViews, 'пик вырос').toBe(7);

    loop.settle();
    await settle();
    scene.set(1);
    ticker.frame();
    expect(trace.peakViews, 'пик НЕ падает вслед за сценой').toBe(7);
  });

  it('конец волны снимает подписку и разрешает ожидание', async () => {
    const ticker = tickerStub();
    const loop = loopStub();
    const scene = layersWith(2);
    const trace: RunRenderTrace = { peakViews: 0, minCoreHp: Number.POSITIVE_INFINITY };
    let finished = false;
    const running = advanceOnFrames(ticker.host, loop, scene.layers, trace).then(() => {
      finished = true;
    });

    ticker.frame();
    loop.settle();
    await settle();
    expect(finished, 'волна ещё идёт').toBe(false);

    loop.finishWave();
    ticker.frame();
    await running;

    expect(finished, 'ожидание разрешено концом волны').toBe(true);
    expect(ticker.subscribers, 'подписка снята — цикл живёт ровно одну волну').toBe(0);
  });

  it('отказ шага снимает подписку и отклоняет ожидание', async () => {
    // D269 стоит на этом: отказ обязан ДОЙТИ до забега, иначе тот встанет в волне навсегда.
    const ticker = tickerStub();
    const loop = loopStub();
    const scene = layersWith(0);
    const trace: RunRenderTrace = { peakViews: 0, minCoreHp: Number.POSITIVE_INFINITY };
    const running = advanceOnFrames(ticker.host, loop, scene.layers, trace).then(
      () => 'доиграна',
      (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)),
    );

    ticker.frame();
    loop.fail('stepWave: воркер упал');

    expect(await running).toBe('stepWave: воркер упал');
    expect(ticker.subscribers, 'подписка снята и на отказе').toBe(0);
  });
});
