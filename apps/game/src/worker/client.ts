/**
 * Обёртка над Worker в главном потоке: меряет время, держит дедлайн и возвращает буферы
 * (GDD §17.7, §8.12, канон C13, D264, D266).
 *
 * Всё, что знает о времени, живёт здесь. `performance` в `packages/core` запрещён (§17.2), поэтому
 * `wallMs` меряет вызывающая сторона — эта обёртка, — и она же считает `msPerRun = wallMs / runs`
 * (§8.12), по которому T-1.17 выберет ступень деградации. Ядру ступень приходит параметром
 * `EvalBudget`, а не выводится из таймера: ступень — часть записи забега, а не свойство машины.
 *
 * **Дедлайн не отменяет счёт.** §8.12 требует, чтобы эволюция, не уложившаяся в
 * `tuning.worker.deadlineMs`, досчитала в фоне, а результат применился к следующему поколению.
 * Поэтому промах дедлайна — это СООБЩЕНИЕ (`onDeadline`), а не отмена: `abort()` по дедлайну не
 * шлётся, промись `evolve` остаётся висеть и разрешается пришедшим позже `evolved`. Автомат забега
 * (T-0.6.4) на этом сообщении собирает волну по D258 и идёт дальше.
 *
 * **Порт, а не Worker.** `createClient` принимает `MessageEndpoint` — структурный минимум
 * `{ postMessage, onmessage }`, которому отвечают и `Worker`, и `MessagePort`, и глобал самого
 * Worker-скрипта. Так клиент тестируется через `MessageChannel` в Node (настоящего `Worker` под
 * jsdom не существует вовсе) и переиспользуется fallback-ом T-0.6.3 без единой ветки «а если без
 * Worker».
 *
 * **Владение буферами журнала (D118, D266).** Пару буферов держит диспетчер. Клиент получает
 * заполненный буфер сообщением `events`, ОТДАЁТ его представлению до всего остального и тут же
 * возвращает `eventsReturn`-ом — иначе диспетчеру нечем подменить журнал на следующем тике.
 * Отправленный обратно буфер отсоединяется, поэтому обработчик `onEvents` обязан прочитать срез
 * синхронно: держать ссылку на него после возврата бессмысленно, она молча пуста.
 */

import type {
  Action,
  EventsReturnMsg,
  EvolveMsg,
  EvolvedMsg,
  FromWorker,
  Layout,
  RawContentFiles,
  ToWorker,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import { EVENT_STRIDE, EventType, transfers } from '@antigen/core';

/**
 * Конец канала сообщений — ровно то, что нужно клиенту и диспетчеру.
 *
 * Именно интерфейс, а не `Worker`: структурно ему отвечают `Worker`, `MessagePort` и глобальная
 * область самого Worker-скрипта, и ни один из трёх не упоминается в коде обёртки. `Transferable`
 * здесь законен — это `apps/game`, где DOM есть; в ядре его нет и быть не может (§17.2), поэтому
 * `transfers` отдаёт `ArrayBufferLike[]`, а список переноса собирается на этой границе.
 */
export interface MessageEndpoint {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  /**
   * Смерть самого конца канала вне протокола — есть только у `Worker`: скрипт не загрузился, упал
   * при вычислении модуля или его убила среда (R14). Сообщение `error` §17.7 в этом случае не
   * придёт никогда: его шлёт диспетчер, а диспетчера нет.
   */
  onerror?: ((event: ErrorEvent) => void) | null;
  /** Сообщение, которое среда не смогла разобрать (`messageerror`): ответ пропал, ждать его нечего. */
  onmessageerror?: ((event: MessageEvent) => void) | null;
}

/** Вход конвейера поколения — сообщение `evolve` без дискриминанта (§17.7, D264). */
export type EvolveRequest = Omit<EvolveMsg, 'type'>;

/** Итог поколения — сообщение `evolved` без дискриминанта; `stats` уже с замером обёртки (§8.12). */
export type EvolvedResult = Omit<EvolvedMsg, 'type'>;

/** Ход оценки: сколько прогонов позади из скольких (§17.7); шлёт их диспетчер каждый 16-й прогон в обоих режимах. */
export type ProgressHandler = (done: number, total: number) => void;

/**
 * Журнал за прошедшие тики: буфер ЦЕЛИКОМ и число записей в нём (§17.5, §17.7).
 *
 * `count` — записи по `EVENT_STRIDE` слов, а не слова. Читать срез нужно синхронно: сразу после
 * обработчика буфер уезжает обратно `eventsReturn`-ом и отсоединяется (D266).
 */
/**
 * Обработчик журнала шага: срез журнала (`count` записей) и факты HP тех же тиков (D325).
 */
export type EventsHandler = (events: Int32Array, count: number, facts: Int32Array) => void;

/**
 * Ядро за каналом сообщений — единственный интерфейс, которым главный поток трогает симуляцию.
 *
 * Имя одно на обе реализации: Worker (`createWorkers`) и главный поток срезами (T-0.6.3). Типа
 * `WorkerClient` в проекте не существует.
 */
export interface CoreClient {
  /**
   * Замер последнего поколения: `wallMs / runs` (§8.12). Ноль — поколений ещё не было; ступень
   * деградации по нему выбирает T-1.17.
   */
  readonly msPerRun: number;
  /**
   * Отдать Worker-у контент и его хэш (§17.7).
   *
   * Ответа у `init` в таблице §17.7 нет, поэтому и ждать нечего: сообщения канала приходят по
   * порядку, и всё, что послано следом, Worker разберёт уже с контентом.
   *
   * @param content четыре прочитанных файла; `ContentIndex` собирает сам Worker (C13)
   * @param contentHash готовый хэш из ядра (T-0.1.10) — клиент его не считает
   */
  init(content: RawContentFiles, contentHash: string): void;
  /**
   * Прогнать одно поколение. Промись разрешается пришедшим `evolved` — и после дедлайна тоже.
   *
   * @param req вход конвейера целиком (D264); буферы популяции уезжают переносом
   * @param onProgress ход оценки: `done` из `total` прогонов
   */
  evolve(req: EvolveRequest, onProgress: ProgressHandler): Promise<EvolvedResult>;
  /** Кого звать при промахе дедлайна эволюции. Счёт при этом продолжается (§8.12). */
  onDeadline(cb: () => void): void;
  /**
   * Кого звать на сообщение `error` §17.7 — НА САМО СООБЩЕНИЕ, а не на его последствие.
   *
   * Отказ промиси для этого не годится: `acceptError` роняет только то, что сейчас в полёте
   * (`evolving`, `waving`, `stepping`), поэтому `error`, пришедший, когда в полёте нет ничего,
   * не наблюдается вовсе — а «Грабли» T-0.6.6 требуют, чтобы спек проверял именно сообщение:
   * консоль страницы слепа ко всему, что случилось ВНУТРИ воркера.
   */
  onError(cb: (message: string) => void): void;
  /**
   * Кого звать, когда умер сам конец канала — вне протокола, без сообщения `error` (R14).
   *
   * `answered` говорит, успел ли он ответить хоть раз. Не ответивший не продвинул ни волны, ни
   * поколения, и его работу можно повторить на запасном клиенте (`withFailover`); ответивший уже
   * продвинул, и повторить её с середины нечем.
   */
  onBroken(cb: (failure: Error, answered: boolean) => void): void;
  /**
   * Начать боевую волну в лок-степе. Ответа нет: волна идёт тиками.
   *
   * @param coreHp перенесённый остаток HP ядра при `run.coreHpRestore = false` (D260). Владелец
   *               остатка — автомат забега (T-0.6.4); без аргумента волна берёт `tuning.run.coreHp`
   */
  startWave(layout: Layout, spec: WaveSpec, seed: number, coreHp?: number): void;
  /**
   * Шагнуть волну. Промись разрешается, когда диспетчер ответил за ЭТОТ шаг — журналом (`events`)
   * или концом волны (`waveResult`).
   *
   * @param ticks 1–3 (×1, ×2, ×3 после победы)
   * @param actions действия игрока этого шага
   */
  stepWave(ticks: 1 | 2 | 3, actions: Action[]): Promise<void>;
  /** Кому отдавать журнал волны. Обработчик читает срез синхронно (D266). */
  onEvents(cb: EventsHandler): void;
  /**
   * Итог волны. Разрешается, когда условие продолжения §8.17 закрылось у диспетчера: за Worker-ом
   * `SimState` не виден, и спросить его напрямую, как делал `WaveLoop.done` до дня 6, нечем.
   *
   * `events` итога — волна ЦЕЛИКОМ: склейка отправленных кусков и хвоста (D266).
   */
  finish(): Promise<WaveResult>;
  /** Прекратить текущую работу (§17.7). По дедлайну не зовётся — это запрещено §8.12. */
  abort(): void;
}

/** Промись, разрешаемая снаружи: одна на ожидаемое сообщение. */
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

/**
 * Время на прогон оценки — §8.12 дословно: `msPerRun = wallMs / runs`.
 *
 * Отдельная функция, а не выражение по месту: по этому числу T-1.17 выбирает ступень деградации,
 * и та же формула считается в `sim-cli` при ночных прогонах. Ноль прогонов — не «ноль времени», а
 * испорченный бюджет: делить на него нечего, и молчаливый `Infinity` увёл бы ступень в fallback.
 *
 * @param wallMs стенное время поколения, мс
 * @param runs прогонов в поколении — `EvalBudget.runs`
 */
export function measureMsPerRun(wallMs: number, runs: number): number {
  if (!Number.isFinite(runs) || runs <= 0) {
    throw new RangeError(`measureMsPerRun: прогонов ${runs} — msPerRun = wallMs / runs требует положительного числа`);
  }
  return wallMs / runs;
}

/**
 * Симуляций в секунду за то же поколение — второе поле `stats`, которое заполняет обёртка (§17.7).
 *
 * Нулевое стенное время означает «часы не различили», а не бесконечную скорость: так бывает на
 * подставном конце канала в тестах, и печатать в статистику `Infinity` ради этого случая нельзя.
 */
function measureSimsPerSec(wallMs: number, runs: number): number {
  if (wallMs <= 0) return 0;
  return (runs * MS_PER_SEC) / wallMs;
}

/** Миллисекунд в секунде: единица пересчёта `simsPerSec`, а не число игры. */
const MS_PER_SEC = 1000;

/** Пустая лента фактов: хвост волны без шага (волна закрылась на нулевом тике). */
const NO_FACTS = new Int32Array(0);

/** Реализация клиента. Класс, а не замыкание: у `msPerRun` в интерфейсе объявлено поле. */
class PortClient implements CoreClient {
  /** Ожидаемое поколение: промись разрешает `evolved`, отклоняет `error` и `abort`. */
  private evolving: Deferred<EvolvedResult> | null = null;
  /** Метка старта поколения по часам главного потока (§8.12). */
  private evolveStarted = 0;
  /** Прогонов в идущем поколении — знаменатель `msPerRun`. */
  private evolveRuns = 0;
  /** Таймер дедлайна: снимается пришедшим `evolved`, но счёт не отменяет (§8.12). */
  private deadlineTimer: ReturnType<typeof setTimeout> | null = null;
  private deadlineCb: (() => void) | null = null;

  /** Кого звать на сообщение `error` §17.7: наблюдатель самого сообщения, а не его последствия. */
  private errorCb: ((message: string) => void) | null = null;
  private progressCb: ProgressHandler | null = null;
  private eventsCb: EventsHandler | null = null;
  /** Ожидаемый ответ за шаг волны: журнал или конец волны. */
  private stepping: Deferred<void> | null = null;
  /** Ожидаемый итог волны; `null` — волна не начата. */
  private waving: Deferred<WaveResult> | null = null;
  /** Куски журнала в порядке прихода — из них собирается «волна целиком» (D266). */
  private chunks: Int32Array[] = [];
  private msPerRunValue = 0;

  /** Пришёл ли с того конца хоть один ответ: не ответивший не продвинул ни волны, ни поколения. */
  private answered = false;
  /** Конец канала умер вне протокола (R14); с этого момента работа ему не отправляется. */
  private broken: Error | null = null;
  private brokenCb: ((failure: Error, answered: boolean) => void) | null = null;

  constructor(private readonly port: MessageEndpoint) {
    port.onmessage = (event: MessageEvent): void => {
      this.answered = true;
      // Разбор обёрнут, и это не перестраховка: диспетчер на другом конце канала устроен так же —
      // он превращает свой сбой в сообщение `error` (§17.7), — а здесь бросок уходил В НИКУДА.
      // `onmessage` зовёт среда, и его исключение не ловит никто: промиси волны и поколения
      // оставались бы висеть навсегда, а забег — стоять в фазе, из которой его никто не выпустит.
      // Сбой разбора поэтому роняет то, что в полёте, тем же путём, что и сообщение `error`.
      try {
        this.receive(event.data as FromWorker);
      } catch (failure) {
        const message = failure instanceof Error ? failure.message : String(failure);
        this.errorCb?.(`receive: ${message}`);
        this.acceptError(failure instanceof Error ? failure : new Error(message));
      }
    };
    // Смерть `Worker` вне протокола: без этих двух обработчиков её не видел никто, и шаг волны,
    // ушедший незагрузившемуся Worker-у, ждал ответа вечно — забег стоял в `wave` с таймером 0:00.
    // `onerror` есть только у настоящего `Worker`: у `MessagePort` запасного пути оба конца живут в
    // одном потоке, и умереть отдельно от главного его конец не может.
    if ('onerror' in port) {
      port.onerror = (event: ErrorEvent): void => {
        this.die(`worker: ${describeFailure(event)}`);
      };
    }
    if ('onmessageerror' in port) {
      port.onmessageerror = (): void => {
        this.die('worker: ответ не удалось разобрать (messageerror)');
      };
    }
  }

  get msPerRun(): number {
    return this.msPerRunValue;
  }

  init(content: RawContentFiles, contentHash: string): void {
    this.send({ type: 'init', content, contentHash });
  }

  evolve(req: EvolveRequest, onProgress: ProgressHandler): Promise<EvolvedResult> {
    if (this.evolving !== null) {
      throw new Error('CoreClient.evolve: поколение уже считается — второе сообщение evolve сбило бы поток rng.evo');
    }
    // Мёртвому концу канала работа не уходит: ответа не будет, и ожидание повисло бы навсегда.
    if (this.broken !== null) return Promise.reject(this.broken);
    const pending = deferred<EvolvedResult>();
    this.evolving = pending;
    this.progressCb = onProgress;
    this.evolveRuns = req.evalBudget.runs;
    this.evolveStarted = performance.now();
    // Дедлайн приходит в самом сообщении (`tuning.worker.deadlineMs`, §8.12) — литерала у него нет
    // ни здесь, ни в автомате забега.
    this.deadlineTimer = setTimeout(() => {
      this.deadlineTimer = null;
      this.deadlineCb?.();
    }, req.deadlineMs);
    // Буферы популяции уезжают переносом: после этой строки ссылка вызывающего отсоединена, и
    // обратно популяция приходит только в `evolved`.
    this.send({ type: 'evolve', ...req });
    return pending.promise;
  }

  onDeadline(cb: () => void): void {
    this.deadlineCb = cb;
  }

  onError(cb: (message: string) => void): void {
    this.errorCb = cb;
  }

  onBroken(cb: (failure: Error, answered: boolean) => void): void {
    this.brokenCb = cb;
  }

  startWave(layout: Layout, spec: WaveSpec, seed: number, coreHp?: number): void {
    this.chunks = [];
    this.waving = deferred<WaveResult>();
    // Промись итога волны рождается ЗДЕСЬ, а забирает её `finish()` — и только в конце волны.
    // Между этими двумя точками её не держит никто, поэтому сбой ядра посреди волны роняет её в
    // отказ, которого никто не ждёт: среда объявляет `unhandledrejection` и валит прогон, хотя сам
    // сбой обработан — `onError` его объявил, а шаг отклонён своим отказом. Пустой обработчик
    // вешается на ту же промись и только снимает этот ярлык: `finish()` отдаёт ИСХОДНУЮ промись,
    // и её отказ вызывающий по-прежнему видит.
    this.waving.promise.catch(() => undefined);
    if (this.broken !== null) {
      // Волна мёртвому концу канала не уходит, а её итог сразу отклонён: `finish()` и первый шаг
      // отвечают отказом, и автомат забега уходит по D269, а не ждёт вечно.
      this.waving.reject(this.broken);
      return;
    }
    this.send({ type: 'startWave', layout, waveSpec: spec, seed, coreHp });
  }

  stepWave(ticks: 1 | 2 | 3, actions: Action[]): Promise<void> {
    if (this.waving === null) throw new Error('CoreClient.stepWave: волна не начата — сперва startWave (§17.7)');
    if (this.stepping !== null) {
      throw new Error('CoreClient.stepWave: прошлый шаг ещё не отвечен — лок-степ шагает по одному шагу');
    }
    if (this.broken !== null) return Promise.reject(this.broken);
    const pending = deferred<void>();
    this.stepping = pending;
    this.send({ type: 'stepWave', ticks, actions });
    return pending.promise;
  }

  onEvents(cb: EventsHandler): void {
    this.eventsCb = cb;
  }

  finish(): Promise<WaveResult> {
    if (this.waving === null) throw new Error('CoreClient.finish: волна не начата — сперва startWave (§17.7)');
    return this.waving.promise;
  }

  abort(): void {
    this.send({ type: 'abort' });
    this.clearDeadline();
    const stopped = new Error('CoreClient.abort: работа прервана (§17.7)');
    this.settleEvolveError(stopped);
    this.settleWaveError(stopped);
  }

  /** Отправить сообщение с его буферами: колонку `transfer` §17.7 называет ядро и только оно. */
  private send(msg: ToWorker): void {
    // Мёртвому Worker-у не шлётся ничего: ответа не будет, а буферы уехали бы переносом в никуда.
    if (this.broken !== null) return;
    this.port.postMessage(msg, transfers(msg) as Transferable[]);
  }

  /** Разбор ответов Worker-а. Порядок внутри `waveResult` важен — разбор при самом случае. */
  private receive(msg: FromWorker): void {
    switch (msg.type) {
      case 'progress':
        this.progressCb?.(msg.done, msg.total);
        break;
      case 'evolved':
        this.acceptEvolved(msg);
        break;
      case 'events':
        this.acceptEvents(msg.events, msg.count, msg.facts);
        break;
      case 'waveResult':
        this.acceptWaveResult(msg.result, msg.facts);
        break;
      case 'error':
        // Сообщение объявляется наблюдателю ДО того, как упадут промиси: отказ роняет только то,
        // что в полёте, и `error` без единого ожидания иначе не наблюдался бы ничем.
        this.errorCb?.(`${msg.code}: ${msg.message}`);
        this.acceptError(new Error(`${msg.code}: ${msg.message}`));
        break;
    }
  }

  /**
   * Поколение пришло — в срок или после дедлайна, разницы для приёмки нет (§8.12).
   *
   * Здесь же единственный замер забега: `wallMs` от отправки до ответа, `msPerRun` и `simsPerSec` в
   * `stats`. Диспетчер их не считает намеренно — он остаётся чистой функцией от сообщения, а часы
   * живут на стороне, которая умеет ждать.
   */
  private acceptEvolved(msg: EvolvedMsg): void {
    const pending = this.evolving;
    this.evolving = null;
    this.progressCb = null;
    this.clearDeadline();
    // Незаказанное поколение: мерить нечего и делить не на что — прогонов у него ноль. Молча
    // выбросить его можно: `evolve` ждёт ровно один ответ, и второй `evolved` — это чужое эхо.
    if (pending === null) return;
    const wallMs = performance.now() - this.evolveStarted;
    const runs = this.evolveRuns;
    this.msPerRunValue = measureMsPerRun(wallMs, runs);
    const { type: _discriminant, ...rest } = msg;
    pending.resolve({
      ...rest,
      stats: { ...msg.stats, msPerRun: this.msPerRunValue, simsPerSec: measureSimsPerSec(wallMs, runs) },
    });
  }

  /**
   * Журнал тика: представлению — срез, диспетчеру — буфер обратно, шагу — ответ.
   *
   * Порядок трёх действий не переставляется. Представление читает буфер ДО возврата: `eventsReturn`
   * отсоединяет его, и любой вид на него молча станет пустым (D266). Копия для склейки снимается
   * там же и по `count` записей: хвост предвыделенного буфера в «волну целиком» не входит, а
   * сравнение D129 идёт по первым `count × EVENT_STRIDE` словам.
   */
  private acceptEvents(events: Int32Array, count: number, facts: Int32Array): void {
    this.eventsCb?.(events, count, facts);
    this.chunks.push(events.slice(0, count * EVENT_STRIDE));
    const back: EventsReturnMsg = { type: 'eventsReturn', events };
    this.send(back);
    this.settleStep();
  }

  /**
   * Конец волны: хвост журнала — представлению, итог — вызывающему, ответ — последнему шагу.
   *
   * Хвост приходит сюда, а не отдельным `events`, потому что `finishWave` дописывает `WAVE_END` в
   * тот же буфер (D266): последний тик волны и её закрытие лежат рядом. Представлению он отдаётся
   * БЕЗ последней записи — `WAVE_END` в `Playback` не попадала с дня 5 (T-0.5.5), и кормить её
   * теперь значило бы сдвинуть тик последней разобранной записи, на котором стоит сверка T-0.5.8.
   *
   * Итог разрешается ПЕРЕД шагом: обе промиси разрешаются микрозадачами в порядке разрешения, и
   * цикл, ждущий шаг, обязан увидеть уже закрытую волну — иначе он шагнёт по кончившейся.
   */
  private acceptWaveResult(result: WaveResult, facts: Int32Array = NO_FACTS): void {
    const records = result.events.length / EVENT_STRIDE;
    if (records < 1 || result.events[(records - 1) * EVENT_STRIDE + 1] !== EventType.WAVE_END) {
      throw new Error('CoreClient: хвост журнала волны не кончается записью WAVE_END — конец волны пишет ядро (D251)');
    }
    this.eventsCb?.(result.events, records - 1, facts);
    const pending = this.waving;
    this.waving = null;
    pending?.resolve({ ...result, events: this.assemble(result.events) });
    this.settleStep();
  }

  /** Сбой Worker-а роняет всё, чего ждали: тишина хуже отказа (§17.7 — триггер fallback). */
  private acceptError(failure: Error): void {
    this.clearDeadline();
    this.settleEvolveError(failure);
    this.settleWaveError(failure);
  }

  /**
   * Конец канала умер вне протокола (R14): запомнить, объявить и уронить всё, что в полёте.
   *
   * Порядок важен. Наблюдатель смерти (`onBroken`) зовётся ПЕРВЫМ и синхронно: `withFailover`
   * успевает подменить клиент до того, как отказы дойдут до ждущих, и те повторяют работу уже на
   * запасном. Сообщение наблюдателю сбоев — вторым: сбой виден оснастке и после удачной подмены.
   */
  private die(message: string): void {
    if (this.broken !== null) return;
    const failure = new Error(message);
    this.broken = failure;
    this.brokenCb?.(failure, this.answered);
    this.errorCb?.(message);
    this.acceptError(failure);
  }

  /**
   * Волна целиком — склейка кусков и хвоста (D266).
   *
   * Собирает её приёмная сторона, потому что отправитель журнала целиком не видит: он отдал его по
   * частям, и `WaveResult.events` после первого отсоединения несёт только хвост.
   */
  private assemble(tail: Int32Array): Int32Array {
    let words = tail.length;
    for (const chunk of this.chunks) words += chunk.length;
    const whole = new Int32Array(words);
    let at = 0;
    for (const chunk of this.chunks) {
      whole.set(chunk, at);
      at += chunk.length;
    }
    whole.set(tail, at);
    this.chunks = [];
    return whole;
  }

  private settleStep(): void {
    const pending = this.stepping;
    this.stepping = null;
    pending?.resolve();
  }

  private settleEvolveError(failure: Error): void {
    const pending = this.evolving;
    this.evolving = null;
    pending?.reject(failure);
  }

  private settleWaveError(failure: Error): void {
    const wave = this.waving;
    this.waving = null;
    wave?.reject(failure);
    const step = this.stepping;
    this.stepping = null;
    step?.reject(failure);
  }

  private clearDeadline(): void {
    if (this.deadlineTimer !== null) clearTimeout(this.deadlineTimer);
    this.deadlineTimer = null;
  }
}

/**
 * Что сказать о смерти Worker-а. Текст и место есть не всегда: при провале загрузки скрипта среда
 * шлёт событие без `message`, и тогда остаётся только сам факт.
 *
 * @param event событие `error` самого `Worker`
 */
function describeFailure(event: ErrorEvent): string {
  if (typeof event.message === 'string' && event.message !== '') {
    return event.filename ? `${event.message} (${event.filename}:${event.lineno ?? 0})` : event.message;
  }
  return 'Worker не загрузился или упал вне протокола (событие error)';
}

/**
 * Клиент на конце канала.
 *
 * @param port конец канала: `Worker`, `MessagePort` или что угодно с той же парой методов
 */
export function createClient(port: MessageEndpoint): CoreClient {
  return new PortClient(port);
}

/**
 * Два экземпляра одного скрипта: `evo` — конвейер поколения, `sim` — лок-степ боевой волны (§17.7).
 *
 * Их два не ради параллелизма, а ради допущения §17.7: при пропуске дедлайна эволюция досчитывает
 * в фоне, и следующую волну надо шагать, не дожидаясь её. Один экземпляр на две работы означал бы
 * очередь, в которой `stepWave` ждёт `evolve`.
 *
 * Под jsdom глобала `Worker` не существует вовсе, поэтому эта функция проверяется только e2e
 * (T-0.6.6). Формат модуля закреплён явно и в сборке (`worker.format: 'es'` в `vite.config.ts`):
 * умолчание Vite 6 собирает Worker одним IIFE, инлайня весь граф импортов, — `@antigen/core`
 * уехал бы во вторую копию, а `{ type: 'module' }` в этой строке остался бы ложью.
 */
export function createWorkers(): { evo: CoreClient; sim: CoreClient } {
  return {
    evo: createClient(new Worker(new URL('./core.worker.ts', import.meta.url), { type: 'module' })),
    sim: createClient(new Worker(new URL('./core.worker.ts', import.meta.url), { type: 'module' })),
  };
}
