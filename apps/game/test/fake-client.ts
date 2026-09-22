/**
 * Подставной `CoreClient` для тестов забега (T-0.6.4, GDD §17.7, §8.12).
 *
 * Зачем он есть. Автомат забега разговаривает с ядром одним интерфейсом (`CoreClient`, T-0.6.2), и
 * все три интересных случая §8.12 — «Worker молчит», «Worker ответил ПОЗЖЕ дедлайна», «Worker
 * прислал `error`» — задаются именно им, а не настоящим ядром: живое поколение фазы 0 считается за
 * 319 мс при дедлайне 5000 мс (замер разведки дня 6), то есть промах дедлайна настоящим конвейером
 * не воспроизводится вовсе. Здесь же становится наблюдаемым и то, что автомат ОТПРАВИЛ: вход
 * конвейера (`EvolveRequest`) и перенесённый остаток HP ядра пятым аргументом `startWave` (D260).
 *
 * Часов у подставного клиента нет: дедлайн — это сообщение (`fireDeadline`), а не таймер, ровно
 * потому, что §8.12 запрещает отменять счёт по дедлайну. Настоящий `PortClient` заводит таймер сам
 * и зовёт тот же обработчик; тест управляет им вручную и не зависит от стенных часов.
 */

import type { Action, Layout, WaveResult, WaveSpec } from '@antigen/core';

import type { CoreClient, EventsHandler, EvolveRequest, EvolvedResult, ProgressHandler } from '../src/worker/client';

/** Записанный вызов `startWave`: по нему видно и состав волны, и перенос HP ядра (D260). */
export interface StartedWave {
  layout: Layout;
  spec: WaveSpec;
  seed: number;
  /** Перенесённый остаток HP ядра или `undefined` — волна берёт полное `tuning.run.coreHp`. */
  coreHp: number | undefined;
}

/** Подставное ядро: тот же `CoreClient`, плюс рычаги теста. */
export interface FakeCoreClient extends CoreClient {
  /** Входы конвейера поколения в порядке отправки (§17.7). */
  readonly requests: readonly EvolveRequest[];
  /** Начатые волны в порядке старта. */
  readonly started: readonly StartedWave[];
  /** Сколько раз звали `abort` — по дедлайну его звать запрещено (§8.12). */
  readonly aborts: number;
  /** Сколько раз клиент получил контент (`init`, §17.7). */
  readonly inits: number;
  /** Ждёт ли поколение ответа: `true` — клиент молчит. */
  readonly evolving: boolean;
  /** Ответить на поколение — в срок или после дедлайна, разницы для приёмки нет (§8.12). */
  settleEvolve(result: EvolvedResult): void;
  /** Уронить поколение сообщением `error` (§17.7). */
  failEvolve(message: string): void;
  /** Уронить идущую волну — то же, что сообщение `error` от `sim` посреди боя (§17.7, D269). */
  failWave(message: string): void;
  /** Сообщить о промахе дедлайна; счёт при этом продолжается (§8.12). */
  fireDeadline(): void;
  /** Прислать сообщение `error` §17.7 наблюдателю. */
  fireError(message: string): void;
  /** Закрыть идущую волну её итогом — то же, что приход `waveResult`. */
  settleWave(result: WaveResult): void;
}

/** Промись, разрешаемая снаружи, — одна на ожидаемое сообщение. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: Error): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeClient implements FakeCoreClient {
  readonly requests: EvolveRequest[] = [];
  readonly started: StartedWave[] = [];
  aborts = 0;
  inits = 0;
  msPerRun = 0;

  private pendingEvolve: Deferred<EvolvedResult> | null = null;
  private pendingWave: Deferred<WaveResult> | null = null;
  private deadlineCb: (() => void) | null = null;

  /** Наблюдатель сообщения `error`; `null`, пока никто не подписался. */
  private errorCb: ((message: string) => void) | null = null;
  private progressCb: ProgressHandler | null = null;
  private eventsCb: EventsHandler | null = null;

  get evolving(): boolean {
    return this.pendingEvolve !== null;
  }

  init(): void {
    this.inits++;
  }

  evolve(req: EvolveRequest, onProgress: ProgressHandler): Promise<EvolvedResult> {
    if (this.pendingEvolve !== null) {
      throw new Error('FakeCoreClient.evolve: поколение уже считается — так же отвечает настоящий клиент');
    }
    this.requests.push(req);
    this.progressCb = onProgress;
    const pending = deferred<EvolvedResult>();
    this.pendingEvolve = pending;
    return pending.promise;
  }

  onDeadline(cb: () => void): void {
    this.deadlineCb = cb;
  }

  /** Наблюдатель сообщения `error` §17.7. Подставной клиент его не шлёт — подписку принимает и молчит. */
  onError(cb: (message: string) => void): void {
    this.errorCb = cb;
  }

  /** Прислать сообщение `error` наблюдателю: им проверяется проводка до хука оснастки. */
  fireError(message: string): void {
    if (this.errorCb === null) {
      throw new Error('FakeCoreClient.fireError: наблюдателя нет — его ставит onError (§17.7)');
    }
    this.errorCb(message);
  }

  startWave(layout: Layout, spec: WaveSpec, seed: number, coreHp?: number): void {
    this.started.push({ layout, spec, seed, coreHp });
    this.pendingWave = deferred<WaveResult>();
  }

  stepWave(_ticks: 1 | 2 | 3, _actions: Action[]): Promise<void> {
    return Promise.resolve();
  }

  onEvents(cb: EventsHandler): void {
    this.eventsCb = cb;
  }

  finish(): Promise<WaveResult> {
    if (this.pendingWave === null) {
      throw new Error('FakeCoreClient.finish: волна не начата — сперва startWave (§17.7)');
    }
    return this.pendingWave.promise;
  }

  abort(): void {
    this.aborts++;
  }

  settleEvolve(result: EvolvedResult): void {
    const pending = this.pendingEvolve;
    this.pendingEvolve = null;
    this.progressCb = null;
    if (pending === null) throw new Error('FakeCoreClient.settleEvolve: поколения никто не заказывал');
    pending.resolve(result);
  }

  failEvolve(message: string): void {
    const pending = this.pendingEvolve;
    this.pendingEvolve = null;
    this.progressCb = null;
    if (pending === null) throw new Error('FakeCoreClient.failEvolve: поколения никто не заказывал');
    pending.reject(new Error(message));
  }

  failWave(message: string): void {
    const pending = this.pendingWave;
    this.pendingWave = null;
    if (pending === null) throw new Error('FakeCoreClient.failWave: волны никто не начинал');
    pending.reject(new Error(message));
  }

  fireDeadline(): void {
    if (this.deadlineCb === null) {
      throw new Error('FakeCoreClient.fireDeadline: обработчика дедлайна нет — его ставит onDeadline (§8.12)');
    }
    this.deadlineCb();
  }

  settleWave(result: WaveResult): void {
    const pending = this.pendingWave;
    this.pendingWave = null;
    if (pending === null) throw new Error('FakeCoreClient.settleWave: волна не начата');
    // Журнал подставная волна не везёт: его читает `Playback` (T-0.5.4), а забег — нет. Обработчик
    // всё равно зовётся, чтобы потеря `onEvents` у автомата была видна, если она однажды случится.
    this.eventsCb?.(result.events, 0);
    pending.resolve(result);
  }
}

/** Завести подставного клиента. По команде молчит, отвечает поздно или шлёт `error`. */
export function createFakeClient(): FakeCoreClient {
  return new FakeClient();
}
