/**
 * Разбор сообщений протокола §17.7 — тело Worker-а, вынесенное из самого Worker-а
 * (GDD §17.7, §8.2, §8.17, канон C13, D118, D264, D266).
 *
 * Файл отдельный от `core.worker.ts` ровно потому, что настоящего `Worker` в тестах нет: под jsdom
 * глобала не существует вовсе, а диспетчер обязан проверяться по-настоящему — с переносом буферов
 * и с настоящим ядром. Поэтому вся работа живёт здесь, а `core.worker.ts` остаётся тремя строками
 * связывания. Тот же диспетчер крутит в главном потоке fallback T-0.6.3.
 *
 * **Диспетчер — чистая функция от сообщения плюс контент из `init`.** Часов он не знает: `wallMs`
 * и `msPerRun` меряет обёртка главного потока (§8.12), а состояние забега целиком приезжает в
 * сообщении `evolve` (D264) и целиком уезжает обратно в `evolved`. Поэтому поток `rng.evo` по
 * проводу не едет никогда: он выводится здесь как `stream(masterSeed, 'evo', generation)` (§17.3).
 *
 * **Пару буферов журнала держит диспетчер** (D266): `startWave` берёт одну ёмкость, второй буфер
 * заводится здесь один раз за волну, уходящий отдаётся `transfer`-ом и возвращается сообщением
 * `eventsReturn`. Ни одной аллокации в тике при этом нет (§17.2).
 */

import type {
  ContentIndex,
  EvolveMsg,
  FromWorker,
  GenerationResult,
  SimState,
  SimulateMsg,
  StartWaveMsg,
  StepWaveMsg,
  ToWorker,
} from '@antigen/core';
import {
  detachEvents,
  finishWave,
  loadContent,
  packFitness,
  packTelemetry,
  returnEvents,
  simulateWave,
  startWave,
  stepGenerationIter,
  stepWave,
  stream,
  transfers,
  waveOver,
} from '@antigen/core';

import type { MessageEndpoint } from './client';
import { FactRecorder } from './facts';

/** Имя потока эволюции (§17.3): `rng.evo` = `stream(masterSeed, 'evo', generation)`. */
const EVO_STREAM = 'evo';

/**
 * Каждые сколько прогонов оценки уходит `progress` (§17.7: «`done`, `total` — каждые 16 прогонов»).
 *
 * Счётчик держит ДИСПЕТЧЕР, а не цикл вызывающего, и это не вкус. Строка протокола объявлена одна
 * на оба режима, а циклы у них разные: Worker выбирает прогоны подряд, главный поток режет их по
 * `stepBudgetMs`. Отчёт «с места уступки» дал бы в Worker-е ноль сообщений — уступок там нет
 * вовсе, — а без Worker вырождается в сообщение на КАЖДЫЙ прогон: при бюджете среза 4 мс и целевых
 * 4–12 мс на прогон (§17.8) в срез помещается ровно один прогон, и очередь главного потока
 * получила бы по задаче на прогон ступени. Частота отчёта — свойство протокола, а не среды.
 *
 * Ручки в контенте у этой величины нет намеренно: §17.7 объявляет её числом протокола, а из
 * контента приходят числа игры (§18.5) — бюджет среза `tuning.worker.stepBudgetMs` рядом.
 */
const PROGRESS_EVERY = 16;

/** Отправка в главный поток: сообщение и его буферы из колонки `transfer` §17.7. */
export type PostFromWorker = (msg: FromWorker, transfer: ArrayBufferLike[]) => void;

/** Разбор сообщений одного Worker-а. Состояние — контент из `init` и идущая волна. */
export interface Dispatcher {
  /** Разобрать сообщение главного потока. Сбой уходит обратно сообщением `error` (§17.7). */
  handle(msg: ToWorker): void;
}

/**
 * Шаг поколения, разобранный на прогоны, — то, чем вызывающий цикл крутит конвейер (§17.7, D265).
 *
 * Времени ядро не знает (§17.2), поэтому решение «пора уступить» принимает только тот, у кого есть
 * часы: Worker выбирает прогоны подряд, главный поток без Worker — срезами по `budgetMs`.
 */
export interface GenerationWork {
  /** Бюджет одного среза, мс: `tuning.worker.stepBudgetMs` — 4 мс, а не пороги деградации (D201). */
  readonly budgetMs: number;
  /**
   * Один прогон оценки.
   *
   * @returns `true` — работа продолжается; `false` — поколение кончилось, прервано или отказало, и
   *          ответ (`evolved` или `error`) уже отправлен. После `false` звать ещё раз нечего.
   */
  step(): boolean;
}

/**
 * Как крутить шаг поколения: Worker — подряд, главный поток без Worker — срезами (§17.7, C13).
 *
 * Параметром, а не веткой внутри диспетчера: ветка «а если без Worker» означала бы, что одна из
 * двух половин в Worker-е никогда не исполняется и проверить её нечем.
 */
export type GenerationRunner = (work: GenerationWork) => void;

/**
 * Умолчание — выбрать генератор целиком, не уступая (§17.7: «тайм-слайсинг внутри Worker не нужен»).
 *
 * Фраза §17.7 говорит про уступки, а не про отчёт: строка `progress` таблицы объявлена безусловно и
 * исполняется в обоих режимах — считает прогоны диспетчер (`PROGRESS_EVERY`), а этот цикл только
 * выбирает генератор до конца.
 */
const runWithoutYield: GenerationRunner = (work: GenerationWork): void => {
  let more = work.step();
  while (more) more = work.step();
};

/** Волна в лок-степе: её состояние, свободный буфер журнала и потолок тиков биома. */
interface WaveSession {
  state: SimState;
  /** Свободный буфер пары (D266); `null` — он в полёте у главного потока. */
  spare: Int32Array | null;
  /** Факты HP существ по тикам (D325): снимаются между тиками, уходят с журналом шага. */
  facts: FactRecorder;
}

class MessageDispatcher implements Dispatcher {
  private content: ContentIndex | null = null;
  private wave: WaveSession | null = null;
  /**
   * Метка идущего поколения: по ней срез узнаёт, что его работу отменили.
   *
   * Объектом, а не флагом: `abort` во время срезов приходит между прогонами, а следом может прийти
   * новый `evolve`, и общий булев флаг закрыл бы уже следующее поколение.
   */
  private evolving: object | null = null;

  constructor(
    private readonly post: PostFromWorker,
    private readonly run: GenerationRunner,
  ) {}

  handle(msg: ToWorker): void {
    try {
      this.dispatch(msg);
    } catch (failure) {
      // Сбой Worker-а — это сообщение, а не молчание: на нём стоит триггер fallback (§17.7), и
      // клиент роняет им все ожидающие промиси. `code` — тип сообщения, на котором сбой: он
      // называет место, а разбор читается в `message`.
      this.send({ type: 'error', code: msg.type, message: describe(failure) });
    }
  }

  private dispatch(msg: ToWorker): void {
    switch (msg.type) {
      case 'init':
        // Индекс собирается здесь, а не едет по проводу: он несёт производные загрузки (поле
        // расстояния на биом, таблицы генов), и клонировать их дороже, чем пересобрать один раз.
        this.content = loadContent(msg.content);
        if (this.content.contentHash !== msg.contentHash) {
          throw new Error(
            `init: контент собрался в хэш ${this.content.contentHash} при ${msg.contentHash} в сообщении (C13)`,
          );
        }
        break;
      case 'evolve':
        this.evolve(msg);
        break;
      case 'startWave':
        this.startWave(msg);
        break;
      case 'stepWave':
        this.stepWave(msg);
        break;
      case 'eventsReturn': {
        // Вернувшийся буфер становится свободным: `returnEvents` проверяет его пригодность, а
        // держит пару диспетчер (D266).
        const wave = this.session('eventsReturn');
        returnEvents(wave.state, msg.events);
        wave.spare = msg.events;
        break;
      }
      case 'simulate':
        this.simulate(msg);
        break;
      case 'lab':
        throw new Error('lab: поток поколений без игрока заводит T-0.10.6');
      case 'abort':
        // «Прекратить текущую работу» (§17.7) — обе работы сразу. Волна выбрасывается вместе с
        // парой буферов, а поколение останавливается на ближайшем прогоне: с генераторной формой
        // (D265) у срезов наконец есть место, где их можно прервать. В Worker-е ветка недостижима
        // — там шаг поколения не уступает, и `abort` попадёт в разбор уже после `evolved`.
        this.wave = null;
        this.evolving = null;
        break;
    }
  }

  /**
   * Одно поколение: шесть шагов §8.2 внутри ядра, здесь — только развёртка сообщения.
   *
   * Порядок шагов в `apps/game` не переносится ни при каких обстоятельствах: шаги 2 и 5 идут по
   * одному потоку `rng.evo`, и вынос порядка из ядра сдвинул бы хэш.
   *
   * Конвейер берётся генераторной формой (D265) в ОБОИХ режимах, а не только без Worker: две точки
   * входа в один конвейер разошлись бы первой же дописанной строкой развёртки. Сколько прогонов
   * делать подряд, решает `run` — цикл вызывающего, у которого есть часы (§17.2).
   */
  private evolve(msg: EvolveMsg): void {
    const content = this.require();
    const pipeline = stepGenerationIter(
      content,
      msg.layout,
      msg.arsenal,
      msg.population,
      msg.prevCentroids,
      msg.wave,
      msg.budget,
      msg.difficulty,
      msg.evalBudget,
      // Поток эволюции выводится, а не передаётся (D264, §17.3): по проводу ездит сид забега и
      // номер поколения, а генератор из них собирается на месте.
      stream(msg.masterSeed, EVO_STREAM, msg.generation),
      msg.masterSeed,
      msg.generation,
      msg.diversity,
    );

    const token = {};
    this.evolving = token;
    this.run({
      budgetMs: content.tuning.worker.stepBudgetMs,
      step: (): boolean => {
        // Работу отменили (`abort`) или перезаказали новым `evolve`: срез, доживший до следующего
        // прогона, обязан остановиться молча — ответа на прерванное поколение §17.7 не знает.
        if (this.evolving !== token) return false;
        try {
          const next = pipeline.next();
          if (next.done !== true) {
            // Ход оценки — каждый `PROGRESS_EVERY`-й прогон, одинаково в обоих режимах (§17.7).
            // Считается он здесь, а не в цикле вызывающего: пара «сделано / всего» приходит от
            // ядра по одному прогону (D265), и условие отчёта у Worker и у срезов одно.
            if (next.value.done % PROGRESS_EVERY === 0) {
              this.send({ type: 'progress', done: next.value.done, total: next.value.total });
            }
            return true;
          }
          this.evolving = null;
          this.sendEvolved(next.value);
        } catch (failure) {
          // Сбой посреди срезов приходит вне разбора сообщения, то есть мимо `try` в `handle`:
          // без этой ветки он стал бы необработанным отказом задачи, а главный поток — вечным
          // ожиданием промиси. `code` называет сообщение, на котором сбой (§17.7).
          this.evolving = null;
          this.send({ type: 'error', code: 'evolve', message: describe(failure) });
        }
        return false;
      },
    });
  }

  /** Итог поколения в форме §17.7: плоские буферы собирает кодек ядра (D216, D264). */
  private sendEvolved(result: GenerationResult): void {
    this.send({
      type: 'evolved',
      population: result.population,
      // Без `centroids` в ответе разметка ниш следующего поколения теряет стабильные id (D209), а
      // без `diversity` — память мягкого давления: `postMessage` унёс её копией (D264).
      centroids: result.centroids,
      // Наружу уходит результат ШАГА, а не пришедшая копия (D264): эхо аргумента верно лишь пока
      // конвейер правит `diversity` на месте, а этого не обещает ни C6, ни §8.10.
      diversity: result.diversity,
      fitnessValues: packFitness(result.fitness),
      telemetry: packTelemetry(result.fitness.map((fitness) => fitness.telemetry)),
      cards: result.cards,
      waveSpec: result.waveSpec,
      // Часов у диспетчера нет: `simsPerSec` и `msPerRun` проставляет обёртка главного потока
      // (§8.12), а `H` и `H_pheno` пишет T-0.8.3 — до неё они нули.
      stats: { simsPerSec: 0, msPerRun: 0, H: 0, H_pheno: 0 },
    });
  }

  /** Начало боевой волны и второй буфер журнала — один раз за волну, между тиками (D266). */
  private startWave(msg: StartWaveMsg): void {
    const content = this.require();
    const biome = content.biomes[msg.layout.biome];
    if (biome === undefined) throw new Error(`startWave: биом «${msg.layout.biome}» не найден в контенте`);
    // Остаток HP ядра едет насквозь и разбирается ядром (D260): при `run.coreHpRestore = true`
    // поля в сообщении нет вовсе, и волна берёт полное `tuning.run.coreHp`. Своего умолчания здесь
    // не заводится — второе место, знающее стартовое HP, разошлось бы с первым молча.
    const state = startWave(content, msg.layout, msg.waveSpec, msg.seed, msg.coreHp);
    this.wave = { state, spare: new Int32Array(state.events.length), facts: new FactRecorder() };
    // Волна без единого существа закрыта условием §8.17 уже на нулевом тике, и ждать от неё
    // `stepWave` не приходится. Итогом такая волна не станет: `finishWave` отказывается сводить
    // телеметрию пустого списка групп, как и `simulateWave` отказывается такую волну считать, —
    // поэтому наружу уедет `error` с кодом `startWave`. Это и есть смысл ветки: превратить молчание
    // канала (клиент ждал бы ответа вечно) в названный отказ.
    if (this.over(this.wave)) this.finish(this.wave);
  }

  /**
   * Шаг волны: тики, потом журнал.
   *
   * Кончившаяся волна журнал отдельным сообщением НЕ шлёт: `finishWave` дописывает `WAVE_END` в тот
   * же буфер, и хвост уезжает целиком в `waveResult` (D266). Так на каждый `stepWave` приходится
   * ровно одно ответное сообщение, и главному потоку не нужно гадать, какое из двух последнее.
   *
   * **Инвариант ёмкости журнала.** `detachEvents` обнуляет `eventCount`, поэтому ёмкость буфера
   * ограничивает здесь записи ОДНОГО шага, а у `simulateWave` — записи всей волны: переполнение там
   * детерминированно отбрасывает лишнее (`pushEvent`), а на этом пути не наступает вовсе. Пока
   * журнал волны целиком помещается в одну ёмкость, разницы не видно; на первой же переполнившей
   * волне побайтовое равенство потока `events` (D129) разойдётся между раннером и лок-степом, и
   * разойдётся молча — отбрасывание не бросает исключения. Сравнять политики отсюда нечем: и
   * отбрасывание, и ёмкость живут в ядре (`pushEvent`, `startWave`), а ёмкость там объявлена
   * оснасткой. Инвариант держит тест «журнал волны целиком помещается в одну ёмкость буфера»
   * (`apps/game/test/worker-client.test.ts`): он покраснеет раньше, чем e2e.
   */
  private stepWave(msg: StepWaveMsg): void {
    const wave = this.session('stepWave');
    // По одному тику: между тиками диспетчер снимает факты HP (D325). Шаг из `ticks` тиков — тот же
    // цикл `oneTick`, что и внутри `stepWave` ядра, с той же проверкой конца волны (D267): журнал и
    // хэш не меняются.
    for (let i = 0; i < msg.ticks && !this.over(wave); i++) {
      const from = wave.state.eventCount;
      stepWave(wave.state, msg.actions, 1);
      wave.facts.afterTick(wave.state, from, wave.state.eventCount);
    }
    if (this.over(wave)) {
      this.finish(wave);
      return;
    }

    // Число записей читается ДО отсоединения: `detachEvents` обнуляет счётчик (D266).
    const count = wave.state.eventCount;
    const full = detachEvents(wave.state, wave.spare);
    if (full === null) {
      throw new Error(
        'stepWave: свободного буфера журнала нет — главный поток не вернул прошлый eventsReturn-ом (D118)',
      );
    }
    wave.spare = null;
    this.send({ type: 'events', events: full, count, facts: wave.facts.flush() });
  }

  /** Прогон волны целиком — реплеи и лаборатория (§17.7). Лок-степа не трогает. */
  private simulate(msg: SimulateMsg): void {
    const content = this.require();
    this.send({ type: 'waveResult', result: simulateWave(content, msg.layout, msg.waveSpec, msg.seed, msg.actions) });
  }

  /**
   * Волна кончилась — вопрос задаётся ЯДРУ (D267), своей формулировки здесь нет и быть не может.
   *
   * Копия условия §8.17 стояла тут до D267 и была слепа ровно там же, где слепа была строка цикла
   * `simulateWave`: обе зелены на волне, кончающейся по числу живых, и ни одна не проверяется на
   * потолке биома.
   */
  private over(wave: WaveSession): boolean {
    return waveOver(wave.state);
  }

  /** Конец волны пишет ядро (D251); диспетчеру остаётся отпустить волну и отправить итог. */
  private finish(wave: WaveSession): void {
    const result = finishWave(wave.state);
    this.wave = null;
    this.send({ type: 'waveResult', result, facts: wave.facts.flush() });
  }

  private require(): ContentIndex {
    if (this.content === null) throw new Error('Worker не получил init: контента нет (§17.7)');
    return this.content;
  }

  private session(what: string): WaveSession {
    if (this.wave === null) throw new Error(`${what}: волна не начата — сперва startWave (§17.7)`);
    return this.wave;
  }

  private send(msg: FromWorker): void {
    this.post(msg, transfers(msg));
  }
}

/** Сбой в читаемом виде: `Error` отдаёт текст, всё остальное — себя. */
function describe(failure: unknown): string {
  return failure instanceof Error ? failure.message : String(failure);
}

/**
 * Диспетчер, отправляющий ответы через `post`.
 *
 * Отправка параметром, а не глобалом Worker-а: та же обработка сообщений крутится в главном потоке
 * без Worker вовсе (T-0.6.3) и в тестах через `MessageChannel`.
 *
 * @param run чем крутить шаг поколения; умолчание — подряд, без уступок (§17.7). Срезами его крутит
 *            только главный поток без Worker, и свой цикл он приносит с собой
 */
export function createDispatcher(post: PostFromWorker, run: GenerationRunner = runWithoutYield): Dispatcher {
  return new MessageDispatcher(post, run);
}

/**
 * Диспетчер на конце канала: разбирает входящие и отвечает туда же.
 *
 * Связывание вынесено сюда, чтобы не повторять его тремя копиями — в `core.worker.ts`, в fallback
 * T-0.6.3 и в тестах. Список переноса собирается на этой границе: ядро отдаёт `ArrayBufferLike[]`,
 * потому что `Transferable` живёт только в `lib.dom.d.ts`, а DOM в `packages/core` запрещён.
 *
 * @param port конец канала: глобал Worker-скрипта или `MessagePort`
 * @param run чем крутить шаг поколения (см. `createDispatcher`)
 */
export function attachDispatcher(port: MessageEndpoint, run?: GenerationRunner): Dispatcher {
  const dispatcher = createDispatcher((msg, transfer) => {
    port.postMessage(msg, transfer as Transferable[]);
  }, run);
  port.onmessage = (event: MessageEvent): void => {
    dispatcher.handle(event.data as ToWorker);
  };
  return dispatcher;
}
