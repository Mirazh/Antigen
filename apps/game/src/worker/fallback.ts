/**
 * Среда без `Worker`: тот же диспетчер в главном потоке, срезами по 4 мс
 * (GDD §17.7, §17.1, канон C13, риск R14, D201, D265).
 *
 * **Зачем файл есть.** «Worker недоступен или падает» — риск R14 (§19.3), и ответ на него объявлен
 * прямо: «fallback без Worker — срезами по 4 мс через `setTimeout(0)`/`MessageChannel` в главном
 * потоке, приоритет — у `stepWave`». Вызывающая сторона о разнице не знает: наружу выходит та же
 * пара `CoreClient`, что у `createWorkers()`, и тот же протокол §17.7 с настоящим переносом буферов
 * — просто оба конца канала живут в одном потоке.
 *
 * **Что именно уступает.** Уступает шаг поколения, а не тик волны: генераторная форма
 * `stepGenerationIter` (D265) отдаёт управление между прогонами оценки. Внутри `simulateWave`
 * уступать нельзя — тик не делится, — а порядок шагов §8.2 не переносится в `apps/game` ни при
 * каких обстоятельствах: шаги 2 и 5 идут по одному потоку `rng.evo`, и вынос порядка из ядра сдвинул
 * бы хэш. Поэтому здесь нет ни одной строки конвейера: только часы и очередь.
 *
 * **Почему планировщик на таймере, а не на `MessageChannel`.** C13 называет обе формы, и выбор
 * решён измерением, а не вкусом: в Node и jsdom сообщения портов обходят таймеры, а порт,
 * пересылающий сам себе, очередь таймерам не отдаёт вовсе — проба дала двадцать срезов подряд до
 * первого `setTimeout(0)`. То есть планировщик на `MessageChannel` голодом морил бы ровно ту
 * очередь `stepWave`, которой §17.7 отдаёт приоритет. На таймере порядок обратный и совпадает с
 * тем, что обещает §17.7: всё, что пришло по каналу, разбирается раньше следующего среза. Цена —
 * зажим `setTimeout(0)` в браузере (не меньше 1 мс, после пятой вложенности 4 мс), то есть скважность
 * около половины; для среды, где Worker-а нет вовсе, это дешевле потерянного приоритета.
 *
 * **Бюджет среза — из контента** (§18.5): `tuning.worker.stepBudgetMs`, и берёт его диспетчер, у
 * которого контент есть. Литерала здесь нет и быть не может; лестница деградации 2500/3000/4000 —
 * ДРУГАЯ величина и лежит в `evolution.degradeMs` (D201).
 */

import type { Action, Layout, RawContentFiles, WaveResult, WaveSpec } from '@antigen/core';

import type { CoreClient, EventsHandler, EvolvedResult, EvolveRequest, ProgressHandler } from './client';
import { createClient, createWorkers } from './client';
import type { GenerationRunner, GenerationWork } from './dispatch';
import { attachDispatcher } from './dispatch';

/**
 * Чем считается ядро в этом запуске: настоящим Worker-ом или главным потоком срезами (§17.7, R14).
 *
 * Имя значения — то же, что уезжает в `window.__antigen.run` полем `mode` и которым критерий
 * T-0.6.6 отличает боевой путь от fallback: уход в срезы доигрывает забег неотличимо, и без этого
 * поля спек не заметил бы, что Worker не собрался вовсе.
 */
export type CoreMode = 'worker' | 'fallback';

/** Пара клиентов забега и то, чем она оказалась: `evo` — конвейер поколения, `sim` — волна. */
export interface CoreClients {
  evo: CoreClient;
  sim: CoreClient;
  /** Выбор среды; его кладёт в стор забега автомат T-0.6.4, а показывает `window.__antigen.run`. */
  mode: CoreMode;
  /**
   * Кого звать, когда Worker, не ответив ни разу, умер и пара ушла на срезы (R14). Необязателен:
   * пара, собранная срезами с самого начала, уходить уже некуда.
   */
  onFallback?(cb: () => void): void;
}

/**
 * Есть ли в среде `Worker` (§17.7, R14).
 *
 * Спрашивается наличие глобала, а не удачная попытка создания: скрипт Worker-а грузится
 * асинхронно, и «создался» ничего не доказывает — падение приходит позже сообщением `error`, на
 * котором стоит уход в авторские волны (T-0.9.4). Под jsdom глобала нет вовсе, поэтому ветка
 * «Worker доступен» проверяется только e2e (T-0.6.6).
 */
export function isWorkerAvailable(): boolean {
  return typeof Worker !== 'undefined';
}

/**
 * Выбор реализации при загрузке — единственное место, где он делается (контракт T-0.6.3).
 *
 * Фабрика здесь, а не у вызывающего, ровно затем, чтобы `mode` и пара клиентов родились одним
 * выражением: разведи их по двум местам — и стор однажды покажет `worker` у пары, собранной
 * срезами. Автомату забега (T-0.6.4) остаётся положить готовое поле в стор, откуда его берёт
 * `window.__antigen.run` и сверяет критерий T-0.6.6.
 *
 * В HUD признак среды НЕ показывается: строки для него нет ни в §14.2, ни в §14.4, ни в §5.2, а
 * ключ `ui.*` без строки не заводится (D256).
 */
export function createCoreClients(): CoreClients {
  if (!isWorkerAvailable()) return { ...createFallbackClients(), mode: 'fallback' };
  const workers = createWorkers();
  const listeners: (() => void)[] = [];
  const clients: CoreClients = {
    evo: workers.evo,
    sim: workers.sim,
    mode: 'worker',
    onFallback(cb: () => void): void {
      listeners.push(cb);
    },
  };
  // Наличие глобала ещё не доказывает, что Worker соберётся (R14: «Worker недоступен или падает»):
  // скрипт грузится асинхронно, и узнать о провале можно только событием `error`. Каждый клиент
  // пары уходит на срезы сам, а `mode` становится `fallback` на первой же подмене — ровно этим полем
  // критерий T-0.6.6 отличает боевой путь от запасного.
  const switched = (): void => {
    if (clients.mode === 'fallback') return;
    clients.mode = 'fallback';
    for (const cb of listeners) cb();
  };
  clients.evo = withFailover(workers.evo, slicedPair, switched);
  clients.sim = withFailover(workers.sim, slicedPair, switched);
  return clients;
}

/**
 * Клиент, который уходит на запасной, если основной умер, так ни разу и не ответив (R14).
 *
 * **Когда подмена законна.** Не ответивший Worker не продвинул ни волны, ни поколения: боевая волна
 * отвечает на каждый шаг, поколение — ходом оценки или итогом. Значит, повторить на запасном `init`,
 * начатую волну и висящий шаг безопасно — хэш выйдет тот же, что без сбоя. Ответивший Worker уже
 * продвинул волну, повторить её с середины нечем, и его смерть остаётся сбоем: автомат забега
 * закрывает забег по D269, а отчёт отпускает свой дедлайн по D268.
 *
 * **Поколение повторяется с копии.** Популяция уезжает в `evolve` переносом и у отправителя
 * отсоединена, поэтому пока основной не доказал, что жив, запрос копируется до отправки. Копия
 * дешёвая — 64 генома на поколение против 256 симуляций его оценки.
 *
 * **Порядок.** Основной сообщает о смерти (`onBroken`) синхронно и раньше, чем отклоняет ожидания,
 * поэтому к моменту, когда ждущий увидит отказ, подмена уже случилась, и он повторяет работу на
 * запасном.
 *
 * @param primary основной клиент — за настоящим `Worker`
 * @param spare фабрика запасного — главный поток срезами
 * @param onSwitch кого позвать после подмены
 */
export function withFailover(primary: CoreClient, spare: () => CoreClient, onSwitch: () => void): CoreClient {
  return new FailoverClient(primary, spare, onSwitch);
}

/** Реализация `withFailover`: держит всё, что нужно повторить на запасном клиенте. */
class FailoverClient implements CoreClient {
  private current: CoreClient;
  /** Подмена уже случилась: второй не бывает, запасной клиент живёт в главном потоке. */
  private switched = false;
  private initArgs: [RawContentFiles, string] | null = null;
  /** Последняя начатая волна: повторяется на запасном, если основной не успел её продвинуть. */
  private waveArgs: [Layout, WaveSpec, number, number | undefined] | null = null;
  private deadlineCb: (() => void) | null = null;
  private errorCb: ((message: string) => void) | null = null;
  private brokenCb: ((failure: Error, answered: boolean) => void) | null = null;
  private eventsCb: EventsHandler | null = null;

  constructor(
    primary: CoreClient,
    private readonly spare: () => CoreClient,
    private readonly onSwitch: () => void,
  ) {
    this.current = primary;
    primary.onBroken((failure, answered) => {
      if (!answered && !this.switched) this.switchToSpare();
      else this.brokenCb?.(failure, answered);
    });
  }

  get msPerRun(): number {
    return this.current.msPerRun;
  }

  init(content: RawContentFiles, contentHash: string): void {
    this.initArgs = [content, contentHash];
    this.current.init(content, contentHash);
  }

  evolve(req: EvolveRequest, onProgress: ProgressHandler): Promise<EvolvedResult> {
    const client = this.current;
    // Копия — только пока основной не доказал, что жив: после подмены повторять уже нечего.
    const backup = this.switched ? null : structuredClone(req);
    return client.evolve(req, onProgress).catch((failure: unknown) => {
      if (this.current !== client && backup !== null) return this.current.evolve(backup, onProgress);
      throw failure;
    });
  }

  onDeadline(cb: () => void): void {
    this.deadlineCb = cb;
    this.current.onDeadline(cb);
  }

  onError(cb: (message: string) => void): void {
    this.errorCb = cb;
    this.current.onError(cb);
  }

  onBroken(cb: (failure: Error, answered: boolean) => void): void {
    this.brokenCb = cb;
  }

  startWave(layout: Layout, spec: WaveSpec, seed: number, coreHp?: number): void {
    this.waveArgs = [layout, spec, seed, coreHp];
    this.current.startWave(layout, spec, seed, coreHp);
  }

  stepWave(ticks: 1 | 2 | 3, actions: Action[]): Promise<void> {
    const client = this.current;
    return client.stepWave(ticks, actions).catch((failure: unknown) => {
      if (this.current !== client) return this.current.stepWave(ticks, actions);
      throw failure;
    });
  }

  onEvents(cb: EventsHandler): void {
    this.eventsCb = cb;
    this.current.onEvents(cb);
  }

  finish(): Promise<WaveResult> {
    const client = this.current;
    return client.finish().catch((failure: unknown) => {
      if (this.current !== client) return this.current.finish();
      throw failure;
    });
  }

  abort(): void {
    this.current.abort();
  }

  /** Подмена: запасной получает всех наблюдателей, контент и начатую волну — в том же порядке. */
  private switchToSpare(): void {
    const next = this.spare();
    this.current = next;
    this.switched = true;
    if (this.deadlineCb !== null) next.onDeadline(this.deadlineCb);
    if (this.errorCb !== null) next.onError(this.errorCb);
    if (this.eventsCb !== null) next.onEvents(this.eventsCb);
    if (this.brokenCb !== null) next.onBroken(this.brokenCb);
    if (this.initArgs !== null) next.init(...this.initArgs);
    if (this.waveArgs !== null) next.startWave(...this.waveArgs);
    this.onSwitch();
  }
}

/**
 * Пара клиентов главного потока — та же, что отдаёт `createWorkers()` (§17.7).
 *
 * Экземпляров два по той же причине, что и Worker-ов: при пропуске дедлайна эволюция досчитывает в
 * фоне, и следующую волну надо шагать, не дожидаясь её (§8.12). Общий диспетчер на две работы
 * означал бы очередь, в которой `stepWave` ждёт `evolve`, — а здесь эта очередь и есть предмет
 * спора.
 *
 * Срезами крутятся ОБА: режим — свойство среды, а не роли, и диспетчер `sim`, которому однажды
 * пошлют `evolve`, обязан уступать так же.
 */
export function createFallbackClients(): { evo: CoreClient; sim: CoreClient } {
  return { evo: slicedPair(), sim: slicedPair() };
}

/**
 * Клиент и диспетчер на двух концах одного канала в одном потоке.
 *
 * `MessageChannel`, а не прямой вызов: протокол §17.7 обязан остаться настоящим — со структурным
 * клонированием и переносом буферов, — иначе fallback молча делил бы с ядром живые объекты, и
 * отличие от Worker-а всплыло бы не здесь, а на первом расхождении реплея.
 */
function slicedPair(): CoreClient {
  const channel = new MessageChannel();
  attachDispatcher(channel.port2, runSliced);
  return createClient(channel.port1);
}

/**
 * Срез: прогоны оценки, пока не вышел бюджет, потом уступка потока.
 *
 * Первый срез идёт синхронно — в той же задаче, где пришло сообщение `evolve`: откладывать начало
 * работы на оборот очереди незачем, дедлайн эволюции считается от входа в `report` (§8.12).
 *
 * Бюджет проверяется МЕЖДУ прогонами, поэтому срез вправе перебрать на один прогон: прогон — это
 * симуляция волны целиком, и рвать её нельзя (§17.7, «Грабли» T-0.6.3). Один прогон за срез
 * исполняется всегда, иначе цикл крутил бы очередь задач впустую.
 *
 * Отчёта о ходе оценки здесь нет: `progress` шлёт диспетчер по счётчику прогонов, одинаково в обоих
 * режимах (§17.7). Отчёт на границе среза при 4 мс бюджета и ≥4 мс на прогон (§17.8) означал бы
 * сообщение на каждый прогон — то есть задачу главного потока на каждый прогон ступени.
 */
const runSliced: GenerationRunner = (work: GenerationWork): void => {
  const slice = (): void => {
    const started = performance.now();
    let more = work.step();
    while (more && performance.now() - started < work.budgetMs) more = work.step();
    // Работа кончилась: ответ (`evolved`, `error`) уже отправлен диспетчером, а прерванное
    // поколение отвечать не обязано вовсе (§17.7).
    if (!more) return;
    setTimeout(slice, 0);
  };
  slice();
};
