/**
 * T-0.6.1 · протокол Worker и владение буферами журнала (§17.7, C13, D118, D264, D266).
 *
 * Здесь проверяются две вещи, которые ломаются ТИХО — ни одна из них не бросает исключения и ни
 * одна не видна в типах.
 *
 * 1. **Двойная буферизация журнала.** §17.7 требует отдавать буфер событий переносом, §17.2
 *    запрещает выделять новый буфер в тике — противоречие H06, закрытое D118 и D266. Уходящий
 *    буфер отдаётся целиком, запись переключается на свободный, а вид (`subarray`), выданный
 *    `stepWave` до отсоединения, после переноса молча становится пустым. Последнее проверяется
 *    настоящим переносом, а не рассуждением: `structuredClone(…, { transfer })` отсоединяет буфер
 *    ровно так же, как `postMessage`, и виден результат сразу — длина вида обнуляется.
 * 2. **Колонка `transfer` таблицы §17.7.** `transfers` — единственный её источник, и перечисляет
 *    она БУФЕРЫ, а не поля (D264): у `population` их четыре. Пропущенный буфер не роняет ничего —
 *    сообщение просто уедет копией и вдвое дороже, а лишний отсоединит у отправителя данные,
 *    которые он ещё читает. Поэтому строки таблицы выписаны здесь поимённо, а полнота перечня
 *    держится типом `Record` по объединению сообщений: новое сообщение без строки не скомпилируется.
 *    Полноту СТРОК тип держит, а вариативность полей внутри строки — нет, поэтому сообщение с
 *    непереносимым буфером в поле (`evolve` с ненулевым `prevCentroids`) выписано отдельной
 *    строкой-вариантом.
 * 3. **Обязательность полей строки §17.7.** Полноту СТРОК держит тип `Record`, а обязательность
 *    полей ВНУТРИ строки не держит ни он, ни компилятор: необязательное поле принимает и объект с
 *    ним, и объект без него, а `hasOwnProperty` на фикстуре, где поле выписано, зелен в обоих
 *    случаях. Между тем D264 требует обязательности дословно: без `centroids` рушится стабильность
 *    id ниш (D209), без `diversity` мягкое давление §8.10 теряется между поколениями, без `count` у
 *    `events` приёмная сторона не знает, сколько записей значимо. Поэтому перечень обязательных
 *    полей выписан таблицей, и держится он с обеих сторон: компилятор — тем, что строка перечисляет
 *    РОВНО обязательные ключи сообщения (поле, ставшее необязательным, становится лишним свойством
 *    литерала, а новое обязательное — недостающим), прогон — присутствием каждого имени в самом
 *    сообщении.
 * 4. **Хэш-нейтральность отсоединения.** Лок-степ зовёт `detachEvents` десятки раз за волну, а
 *    `simulateWave`, `evaluate` и верификация реплея — ни разу; при одном сиде `hashWaveEnd` у них
 *    обязан совпасть. Состав хэша D101/D188 журнала не содержит, и это инвариант, а не совпадение:
 *    сегодня его не держит ни одна проверка типов, и величина, зависящая от `eventCount`, дописалась
 *    бы в резерв D107 незаметно.
 *
 * `structuredClone` в тесте ядра законен: это стандартный глобал браузера, Worker и Node, он не
 * DOM и не `node:*`, а измерить им надо ровно то поведение переноса, ради которого протокол и
 * написан. В исходниках `packages/core` его нет — там о переносе знает только `transfers`.
 *
 * Режим детерминизма §17.2 действует и на тест: `Math.*` кроме разрешённых не зовётся, обход
 * таблицы сообщений идёт по отсортированным ключам.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

// Импорт идёт через бочку, а не по путям модулей, и это часть проверки: реэкспорт §17.1 —
// объявленный контракт карточки, а внутри `packages/core` у `transfers`, `detachEvents` и
// `returnEvents` нет ни одного другого потребителя. Первым стал бы `core.worker.ts` (T-0.6.2), то
// есть пропавшая строка бочки всплыла бы уже за границей дня и читалась бы как поломка T-0.6.2.
import type {
  AbortMsg,
  BiomeJson,
  ErrorMsg,
  EventsMsg,
  EventsReturnMsg,
  EvolveMsg,
  EvolvedMsg,
  FromWorker,
  GeneJson,
  InitMsg,
  LabMsg,
  Population,
  ProgressMsg,
  RawContentFiles,
  SimulateMsg,
  StartWaveMsg,
  StepWaveMsg,
  ToWorker,
  TowerJson,
  TuningJson,
  WaveResultMsg,
} from '../src/index';
import {
  EVENT_STRIDE,
  budgetFromTuning,
  detachEvents,
  emptyDiversity,
  emptyPopulation,
  finishWave,
  returnEvents,
  startWave,
  stepWave,
  transfers,
} from '../src/index';

import { testBiome, testContent, testLayout, testWaveSpec } from './fixtures/wave';

/** Сид волны теста: любое число, лишь бы одно и то же от прогона к прогону (§17.3). */
const SEED = 0x51ed0006;

/** Тиков до первого отсоединения: на первом тике пишется `WAVE_START`, дальше идут спавны и ходы. */
const TICKS_BEFORE_DETACH = 3;

/** Те же четыре файла контента, что грузит игра, — полезная нагрузка сообщения `init`. */
const rawContent: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};

/** Дискриминант сообщения — он же ключ строки таблицы §17.7 в обеих таблицах теста. */
type MsgType = ToWorker['type'] | FromWorker['type'];

/** Сообщение по его дискриминанту: тело строки `MsgType`. */
type MsgOf<T extends MsgType> = Extract<ToWorker | FromWorker, { type: T }>;

/** Строка таблицы §17.7: сообщение и буферы, которые обязана перечислить колонка `transfer`. */
interface TransferRow {
  msg: ToWorker | FromWorker;
  buffers: ArrayBufferLike[];
  /**
   * Буферы ТОГО ЖЕ сообщения, которых в колонке `transfer` быть не должно: отправитель читает их
   * дальше сам. Проверяются они отдельно от длины перечня, потому что длина ловит их только по
   * счастливому совпадению — лишний буфер вместе с забытым сходятся в ту же длину.
   */
  absent?: ArrayBufferLike[];
}

/**
 * Строка `evolve` при заданном `prevCentroids` (D264, D209).
 *
 * Вынесена отдельно, потому что строк у неё ДВЕ. Колонка `transfer` §17.7 у обеих одна и та же —
 * четыре буфера популяции, — но случай `prevCentroids !== null` проверяет другое: центроиды
 * прошлого поколения остаются у главного потока и переносом уходить не должны никогда. Обход полей
 * вместо таблицы отправил бы их переносом, и главный поток получил бы пустой буфер без единого
 * исключения — стабильность id ниш (D209) рассыпалась бы ЧЕРЕЗ поколение.
 */
function evolveRow(population: Population, prevCentroids: Int32Array | null): TransferRow {
  const budget = budgetFromTuning(testContent.tuning, 'outbreak', testBiome.lockedGenes);
  return {
    msg: {
      type: 'evolve',
      layout: testLayout(),
      arsenal: { unlocked: [], placed: [] },
      population,
      prevCentroids,
      wave: testWaveSpec().wave,
      budget,
      difficulty: 'outbreak',
      evalBudget: { runs: 1, seeds: [SEED], only: 'all' },
      masterSeed: SEED,
      generation: population.generation,
      diversity: emptyDiversity(),
      deadlineMs: testContent.tuning.worker.deadlineMs,
    },
    buffers: [
      population.genomes.buffer,
      population.niches.buffer,
      population.parentIndex.buffer,
      population.mutatedGenes.buffer,
    ],
    absent: prevCentroids === null ? [] : [prevCentroids.buffer],
  };
}

/**
 * Все строки таблицы §17.7 поимённо.
 *
 * Тип ключа — объединение всех сообщений обоих направлений, поэтому пропущенная строка не
 * компилируется. Счётчика строк здесь нет намеренно: он разошёлся бы с таблицей первым.
 */
function transferRows(): Record<MsgType, TransferRow> {
  const population = emptyPopulation(1);
  const budget = budgetFromTuning(testContent.tuning, 'outbreak', testBiome.lockedGenes);
  const layout = testLayout();
  const waveSpec = testWaveSpec();
  const centroids = new Int32Array(budget.nicheCount);
  const fitnessValues = new Int32Array(population.size);
  const telemetry = new Int32Array(population.size);
  const events = new Int32Array(EVENT_STRIDE);
  // факты HP шага (D325): шесть слов на запись, свой буфер переноса
  const facts = new Int32Array(6);

  const state = startWave(testContent, testLayout(), testWaveSpec(), SEED);
  stepWave(state, [], 1);
  const result = finishWave(state);

  return {
    init: { msg: { type: 'init', content: rawContent, contentHash: testContent.contentHash }, buffers: [] },
    evolve: evolveRow(population, null),
    progress: { msg: { type: 'progress', done: 0, total: 1 }, buffers: [] },
    evolved: {
      msg: {
        type: 'evolved',
        population,
        centroids,
        diversity: emptyDiversity(),
        fitnessValues,
        telemetry,
        cards: [],
        waveSpec,
        stats: { simsPerSec: 0, msPerRun: 0, H: 0, H_pheno: 0 },
      },
      buffers: [
        population.genomes.buffer,
        population.niches.buffer,
        population.parentIndex.buffer,
        population.mutatedGenes.buffer,
        fitnessValues.buffer,
        telemetry.buffer,
      ],
      // Центроиды ниш возвращаются главному потоку и живут у него до следующего поколения (D209):
      // перенос отсоединил бы их молча. Из совпадения длины перечня это НЕ следует.
      absent: [centroids.buffer],
    },
    startWave: { msg: { type: 'startWave', layout, waveSpec, seed: SEED }, buffers: [] },
    stepWave: { msg: { type: 'stepWave', ticks: 1, actions: [] }, buffers: [] },
    events: { msg: { type: 'events', events, count: 1, facts }, buffers: [events.buffer, facts.buffer] },
    eventsReturn: { msg: { type: 'eventsReturn', events }, buffers: [events.buffer] },
    simulate: { msg: { type: 'simulate', layout, waveSpec, seed: SEED, actions: [] }, buffers: [] },
    waveResult: {
      msg: { type: 'waveResult', result, facts },
      buffers: [result.deathHeat.buffer, result.leakHeat.buffer, result.events.buffer, facts.buffer],
    },
    lab: { msg: { type: 'lab', generations: 1, layout }, buffers: [] },
    abort: { msg: { type: 'abort' }, buffers: [] },
    error: { msg: { type: 'error', code: 'worker_failed', message: 'проба' }, buffers: [] },
  };
}

/**
 * Варианты полей ВНУТРИ строки таблицы — то, чего тип `Record` не держит.
 *
 * Ключ `Record` требует строку на каждое сообщение, но поля строки он не перебирает: `evolve` с
 * `prevCentroids = null` не проверяет ровно тот случай, ради которого предупреждение в `transfers`
 * и написано. Поэтому здесь выписано сообщение с НЕНУЛЕВЫМ `prevCentroids`.
 */
function variantRows(): TransferRow[] {
  const budget = budgetFromTuning(testContent.tuning, 'outbreak', testBiome.lockedGenes);
  return [evolveRow(emptyPopulation(1), new Int32Array(budget.nicheCount))];
}

/**
 * Проверить строку: перечень буферов совпал с колонкой `transfer` и ни один буфер из `absent` в
 * него не попал. Второе — не следствие первого: лишний буфер вместе с забытым дают ту же длину.
 */
function checkRow(row: TransferRow, label: string): void {
  const got = transfers(row.msg);
  expect(got.length, label).toBe(row.buffers.length);
  for (let i = 0; i < row.buffers.length; i++) {
    expect(got[i], `${label} #${String(i)}`).toBe(row.buffers[i]);
  }
  for (const buffer of row.absent ?? []) {
    expect(got.includes(buffer), `${label}: буфер, который остаётся у отправителя, уехал переносом`).toBe(false);
  }
}

/**
 * Ключи `M`, объявленные ОБЯЗАТЕЛЬНЫМИ.
 *
 * Проба читается так: `Pick<M, K>` необязательного поля — это тип, у которого нет ни одного
 * обязательного свойства, и объект без свойств ему подходит; у обязательного — не подходит.
 * Больше тип ничего не вычисляет: ни числа сообщений, ни числа полей здесь нет — счётчик разошёлся
 * бы с таблицей первым.
 */
type RequiredKey<M> = { [K in keyof M]-?: object extends Pick<M, K> ? never : K }[keyof M];

/**
 * Обязательные поля каждой строки §17.7 — вторая таблица теста рядом с `transferRows()`.
 *
 * Строка перечисляет РОВНО обязательные ключи своего сообщения, и потому держит обе стороны сразу:
 * поле, ставшее необязательным (`centroids?`), уходит из `RequiredKey` и становится лишним
 * свойством литерала, а новое обязательное поле — недостающим. Без этого объявления обязательность
 * D264 не держится ничем: прогон читает фикстуру, где все поля выписаны, и молчит в обоих случаях.
 *
 * `type` в таблице §17.7 отдельной ячейкой не стоит — строку там называет колонка «Сообщение», а в
 * коде её называет дискриминант, и без него сообщение не разобрать ни одной стороной.
 *
 * Единственное поле таблицы, помеченное `?`, — `coreHp` сообщения `startWave` (D260): владелец
 * остатка HP ядра — автомат забега главного потока, и без поля `startWave` берёт полное
 * `tuning.run.coreHp`. В перечень оно не входит.
 *
 * Поля выписаны в порядке §17.7, чтобы строка сверялась с документом глазами; обход идёт по
 * отсортированным именам (§17.2).
 */
const REQUIRED_FIELDS: { [T in MsgType]: { readonly [K in RequiredKey<MsgOf<T>>]: true } } = {
  init: { type: true, content: true, contentHash: true },
  evolve: {
    type: true,
    layout: true,
    arsenal: true,
    population: true,
    prevCentroids: true,
    wave: true,
    budget: true,
    difficulty: true,
    evalBudget: true,
    masterSeed: true,
    generation: true,
    diversity: true,
    deadlineMs: true,
  },
  progress: { type: true, done: true, total: true },
  evolved: {
    type: true,
    population: true,
    centroids: true,
    diversity: true,
    fitnessValues: true,
    telemetry: true,
    cards: true,
    waveSpec: true,
    stats: true,
  },
  startWave: { type: true, layout: true, waveSpec: true, seed: true },
  stepWave: { type: true, ticks: true, actions: true },
  events: { type: true, events: true, count: true, facts: true },
  eventsReturn: { type: true, events: true },
  simulate: { type: true, layout: true, waveSpec: true, seed: true, actions: true },
  // Колонка «Поля» называет здесь тип, а не имя: итог волны лежит одним полем `result`, потому что
  // `WaveResult` объявлен каноном C6 дословно и второе его перечисление разошлось бы с первым.
  waveResult: { type: true, result: true },
  lab: { type: true, generations: true, layout: true },
  abort: { type: true },
  error: { type: true, code: true, message: true },
};

/** Ключи `M`, объявленные НЕОБЯЗАТЕЛЬНЫМИ, — зеркало `RequiredKey` с перевёрнутым условием. */
type OptionalKey<M> = { [K in keyof M]-?: object extends Pick<M, K> ? K : never }[keyof M];

/**
 * Необязательные поля строк §17.7 — третья таблица теста, и заведена она не для симметрии.
 *
 * `REQUIRED_FIELDS` по построению перечисляет ровно ОБЯЗАТЕЛЬНЫЕ ключи, поэтому единственное
 * необязательное поле таблицы она не держит ни с какой стороны: удали `coreHp` из `StartWaveMsg`
 * целиком — и обе таблицы останутся верными, а вместе с полем исчезнет единственный канал переноса
 * остатка HP ядра между волнами (D260), заведённый специально под этот день. Ветвь
 * `run.coreHpRestore = false` (D198) стала бы недостижимой молча: каждая волна начиналась бы с
 * полного `tuning.run.coreHp`, и ни один тест не покраснел бы.
 *
 * Строка держит обе стороны, но НЕ прямым mapped-типом: `{ [K in never]: true }` вырождается в
 * `{}`, а `{}` в TypeScript означает «любое не-null значение», и литерал `{ coreHp: true }`
 * присваивается ему без единой жалобы — проверено подсадкой, удаляющей поле. Поэтому пустая
 * строка объявляется `Record<string, never>`: ей годится только `{}`, и пропавшее поле
 * становится ошибкой типа. Поле, ставшее обязательным, уходит из `OptionalKey` туда же.
 */
type OptionalFieldsOf<T extends MsgType> = [OptionalKey<MsgOf<T>>] extends [never]
  ? Record<string, never>
  : { readonly [K in OptionalKey<MsgOf<T>>]: true };

const OPTIONAL_FIELDS: { [T in MsgType]: OptionalFieldsOf<T> } = {
  init: {},
  evolve: {},
  progress: {},
  evolved: {},
  // D260: владелец остатка HP ядра — автомат забега главного потока, и без поля `startWave` берёт
  // полное `tuning.run.coreHp`.
  startWave: { coreHp: true },
  stepWave: {},
  events: {},
  eventsReturn: {},
  simulate: {},
  // D325: факты HP шага несёт только боевая волна; итог `simulate` (реплеи, лаборатория) — без них.
  waveResult: { facts: true },
  lab: {},
  abort: {},
  error: {},
};

/**
 * Обязательные поля ВЛОЖЕННОГО объекта `stats` сообщения `evolved`.
 *
 * Отдельной строкой, потому что таблицы выше смотрят только на верхний уровень: сделай `H` и
 * `H_pheno` внутри `stats` необязательными — и ни одна из них не заметит. §17.7 объявляет `stats`
 * четырьмя полями без пометок, и день 6 заполняет два из них (меры разнообразия пишет T-0.8.3),
 * — но ОБЪЯВЛЕНЫ все четыре, иначе T-0.8.3 добавляла бы поля в протокол вместо значений.
 */
const STATS_REQUIRED: { readonly [K in RequiredKey<EvolvedMsg['stats']>]: true } = {
  simsPerSec: true,
  msPerRun: true,
  H: true,
  H_pheno: true,
};

/**
 * Каждой строке §17.7 — своё имя в бочке ядра.
 *
 * Объединений `ToWorker` и `FromWorker` для этого не хватает: убери из `packages/core/src/index.ts`
 * тринадцать поимённых реэкспортов, оставив только два объединения, — и весь пакет останется
 * зелёным, потому что тесты разбирают строки через `MsgOf<T>`, то есть через объединение. Первым
 * пропажу нашёл бы `core.worker.ts` (T-0.6.2), уже за границей дня.
 *
 * Таблица связывает имя с дискриминантом строки, поэтому ловит и пропажу имени (импорт выше не
 * соберётся), и привязку имени к чужой строке (`['type']` не сойдётся).
 */
interface NamedByType {
  init: InitMsg;
  evolve: EvolveMsg;
  progress: ProgressMsg;
  evolved: EvolvedMsg;
  startWave: StartWaveMsg;
  stepWave: StepWaveMsg;
  events: EventsMsg;
  eventsReturn: EventsReturnMsg;
  simulate: SimulateMsg;
  waveResult: WaveResultMsg;
  lab: LabMsg;
  abort: AbortMsg;
  error: ErrorMsg;
}

/**
 * Строка таблицы сошлась: поимённый тип равен телу строки объединения в ОБЕ стороны.
 *
 * Несовпадение даёт не `false`, а сам дискриминант: `true | never` в объединении схлопывается в
 * `true` и молчит, а `true | 'startWave'` не присваивается и называет виноватую строку.
 */
type SameRow<T extends MsgType> = [NamedByType[T]] extends [MsgOf<T>]
  ? [MsgOf<T>] extends [NamedByType[T]]
    ? true
    : T
  : T;

/** Свидетель на прогоне: таблица обязана быть полной, и каждая её строка — сошедшейся. */
const NAMED_ROWS: { [T in MsgType]: SameRow<T> } = {
  init: true,
  evolve: true,
  progress: true,
  evolved: true,
  startWave: true,
  stepWave: true,
  events: true,
  eventsReturn: true,
  simulate: true,
  waveResult: true,
  lab: true,
  abort: true,
  error: true,
};

/**
 * Проверить, что сообщение несёт каждое обязательное поле своей строки §17.7.
 *
 * Поле проверяется дважды: `hasOwnProperty` ловит пропавшее, сравнение с `undefined` — выписанное
 * значением `undefined`. Второе не следует из первого и не теоретическое: ровно так выглядит поле,
 * собранное из необязательного источника, и `postMessage` такое сообщение унесёт молча.
 */
function checkFields(msg: ToWorker | FromWorker, label: string): void {
  // Обход по отсортированным именам: §17.2 запрещает порядок, зависящий от порядка вставки.
  const names = Object.keys(REQUIRED_FIELDS[msg.type]).sort();
  const fields = msg as unknown as Record<string, unknown>;

  expect(names.length, `${label}: строка без единого обязательного поля`).toBeGreaterThan(0);
  for (const name of names) {
    expect(Object.prototype.hasOwnProperty.call(msg, name), `${label}.${name}: поля нет вовсе`).toBe(true);
    expect(fields[name] === undefined, `${label}.${name}: поле есть, а значения нет`).toBe(false);
  }
}

/** Итог прогона волны, не зависящий от журнала: им сравниваются прогон с отсоединениями и без. */
interface WaveRun {
  /** `hashWaveEnd` волны — 16 hex (§17.4, D107). */
  hash: string;
  /** Тиков исполнено. */
  ticks: number;
  /** Состояние потока `rng.sim` после последнего тика — слова `Sfc32`. */
  rng: number[];
  /** Сколько раз буфер журнала подменялся: у прогона без отсоединений это ноль. */
  detaches: number;
}

/**
 * Прогнать волну фикстуры до конца по условию §8.17, отсоединяя журнал каждые `everyTicks` тиков.
 *
 * `everyTicks = 0` — прогон без единого отсоединения: так волну крутят `simulateWave`, `evaluate` и
 * верификация реплея. Пару буферов держит диспетчер (D266), поэтому свободный буфер заводится ДО
 * цикла тиков, а отсоединённый возвращается сообщением `eventsReturn` и становится свободным для
 * следующего отсоединения — аллокаций в тике нет (§17.2).
 */
function runWaveToEnd(everyTicks: number): WaveRun {
  const state = startWave(testContent, testLayout(), testWaveSpec(), SEED);
  const cap = testBiome.waveCapTicks;
  let spare: Int32Array | null = everyTicks > 0 ? new Int32Array(state.events.length) : null;
  let detaches = 0;

  while (state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)) {
    stepWave(state, [], 1);
    if (everyTicks > 0 && state.tick % everyTicks === 0) {
      const full = detachEvents(state, spare);
      if (full !== null) {
        detaches++;
        // Главный поток прочитал кусок и вернул буфер: `eventsReturn` (D118, §17.7).
        returnEvents(state, full);
        spare = full;
      }
    }
  }

  const result = finishWave(state);
  return { hash: result.hash, ticks: result.ticks, rng: Array.from(state.rng.s), detaches };
}

/** Период отсоединения в прогоне лок-степа: важно не число, а то, что отсоединений много. */
const DETACH_EVERY_TICKS = 5;

describe('T-0.6.1 · протокол Worker и владение буферами журнала', () => {
  it('Уходящий буфер журнала передаётся, запись идёт в свободный', () => {
    const state = startWave(testContent, testLayout(), testWaveSpec(), SEED);
    const first = state.events;
    const capacity = first.length;

    const view = stepWave(state, [], TICKS_BEFORE_DETACH);
    expect(view.length).toBeGreaterThan(0);
    const count = state.eventCount;
    // Копия головы записи снимается ДО отсоединения — ровно так, как обязан поступить диспетчер
    // с тем, что отдаёт представлению (D266).
    const head = Array.from(view.subarray(0, EVENT_STRIDE));

    // Пару буферов держит диспетчер, а не состояние волны: `startWave` берёт одну ёмкость (D266),
    // и на первом отсоединении волны свободного буфера ещё нет.
    expect(detachEvents(state, null)).toBe(null);
    expect(state.events).toBe(first);
    expect(state.eventCount).toBe(count);

    const spare = new Int32Array(capacity);
    const full = detachEvents(state, spare);

    // Буфер отдан ЦЕЛИКОМ, а не срезом: значимы первые `count × EVENT_STRIDE` слов (§17.5).
    expect(full).toBe(first);
    expect(full!.length).toBe(capacity);
    expect(Array.from(full!.subarray(0, EVENT_STRIDE))).toEqual(head);
    // Запись переключена на свободный буфер и начинается с нуля.
    expect(state.events).toBe(spare);
    expect(state.eventCount).toBe(0);

    // Перенос: то же, что делает `postMessage(msg, transfers(msg))`.
    const sent = structuredClone({ events: full!, count }, { transfer: [full!.buffer] });
    expect(sent.count).toBe(count);
    expect(Array.from(sent.events.subarray(0, EVENT_STRIDE))).toEqual(head);
    // Тихое следствие D266: отсоединённый буфер не бросает исключения — он молча пуст, и вместе с
    // ним пуст вид, выданный `stepWave` до отсоединения.
    expect(full!.length).toBe(0);
    expect(view.length).toBe(0);

    // Запись идёт в свободный буфер, а перенесённый её не видит.
    const next = stepWave(state, [], TICKS_BEFORE_DETACH);
    expect(state.events).toBe(spare);
    expect(state.eventCount).toBeGreaterThan(0);
    expect(next.length).toBe(state.eventCount * EVENT_STRIDE);
    expect(sent.events.length).toBe(capacity);
    expect(Array.from(sent.events.subarray(0, EVENT_STRIDE))).toEqual(head);

    // Буфер вернулся сообщением `eventsReturn`: своя ёмкость принимается, чужая и рабочая — нет.
    const returned = new Int32Array(capacity);
    expect(() => returnEvents(state, returned)).not.toThrow();
    expect(() => returnEvents(state, state.events)).toThrow();
    expect(() => returnEvents(state, new Int32Array(capacity + EVENT_STRIDE))).toThrow();
    expect(() => detachEvents(state, new Int32Array(capacity + EVENT_STRIDE))).toThrow();

    // Свободным буфером подан рабочий: `detachEvents` вернул бы его же и обнулил счётчик — журнал
    // волны стёрся бы без единого сообщения, а `transfer` следом отсоединил бы буфер, в который сим
    // продолжает писать. Сторож симметричен тому, что выше проверено для `returnEvents`.
    expect(() => detachEvents(state, state.events)).toThrow();

    // Ёмкость проверяется в ОБЕ стороны, и меньший буфер опаснее большего: `pushEvent` писал бы за
    // границу `Int32Array`, а запись за границу в JS не бросает исключения — журнал потерял бы хвост
    // молча, и сверка D129 прочиталась бы как расхождение Node ↔ WebKit. Предельный меньший — уже
    // отсоединённый буфер нулевой длины: его главный поток может вернуть по ошибке.
    expect(full!.length).toBe(0);
    expect(() => returnEvents(state, full!)).toThrow();
    expect(() => returnEvents(state, new Int32Array(capacity - EVENT_STRIDE))).toThrow();
    expect(() => detachEvents(state, full!)).toThrow();
    expect(() => detachEvents(state, new Int32Array(capacity - EVENT_STRIDE))).toThrow();

    // Ни один из отказов состояние волны не тронул.
    expect(state.events).toBe(spare);
  });

  it('Отсоединение буфера журнала не двигает хэш волны', () => {
    // Один сид, одна расстановка, один состав волны — разная ТОЛЬКО частота отсоединения журнала.
    const lockstep = runWaveToEnd(DETACH_EVERY_TICKS);
    const whole = runWaveToEnd(0);

    expect(lockstep.detaches).toBeGreaterThan(0);
    expect(whole.detaches).toBe(0);

    // Состав хэша D101/D188 журнала не содержит, поэтому подмена буфера хэш-нейтральна. Это
    // инвариант, а не совпадение: без него лок-степ игрока разошёлся бы с `evaluate` и с
    // верификацией реплея, у которых отсоединений нет ни одного.
    expect(lockstep.hash).toBe(whole.hash);
    expect(lockstep.ticks).toBe(whole.ticks);
    expect(lockstep.rng).toEqual(whole.rng);
  });

  it('`transfers` перечисляет буферы каждой строки колонки `transfer` §17.7', () => {
    const rows = transferRows();
    // Обход по отсортированным ключам: §17.2 запрещает порядок, зависящий от порядка вставки.
    const types = Object.keys(rows).sort();
    expect(types.length).toBeGreaterThan(0);

    for (const type of types) {
      checkRow(rows[type as MsgType], type);
    }

    // Вариативность полей внутри строки тип `Record` не держит: `evolve` с ненулевым
    // `prevCentroids` — это отдельный случай, а не та же строка.
    const variants = variantRows();
    expect(variants.length).toBeGreaterThan(0);
    for (let i = 0; i < variants.length; i++) {
      checkRow(variants[i], `вариант ${variants[i].msg.type} №${String(i)}`);
    }
  });

  it('Каждое сообщение несёт обязательные поля своей строки §17.7', () => {
    const rows = transferRows();
    // Обход по отсортированным ключам: §17.2 запрещает порядок, зависящий от порядка вставки.
    const types = Object.keys(rows).sort();
    expect(types.length).toBeGreaterThan(0);

    for (const type of types) {
      checkFields(rows[type as MsgType].msg, type);
    }

    const variants = variantRows();
    expect(variants.length).toBeGreaterThan(0);
    for (let i = 0; i < variants.length; i++) {
      checkFields(variants[i].msg, `вариант ${variants[i].msg.type} №${String(i)}`);
    }
  });

  it('Необязательных полей в таблице ровно два — coreHp и facts итога волны, — и поля stats обязательны все', () => {
    const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
    const rows = transferRows();

    // Таблица покрывает ровно те же строки, что и таблица переноса: новое сообщение §17.7 не
    // проскочит мимо проверки обязательности.
    expect(Object.keys(OPTIONAL_FIELDS).sort(byName)).toEqual(Object.keys(rows).sort(byName));

    // Необязательных полей в таблице §17.7 ровно два: `coreHp` (D260) и факты HP у итога волны
    // (D325 — у итога `simulate` их нет). Проверяется и то, что они есть, и то, что других нет:
    // третье необязательное поле — это поле, которое кто-то сделал таковым, не тронув ни одного
    // документа.
    const withOptional = Object.keys(OPTIONAL_FIELDS)
      .filter((type) => Object.keys(OPTIONAL_FIELDS[type as MsgType]).length > 0)
      .sort(byName);
    expect(withOptional).toEqual(['startWave', 'waveResult']);
    expect(Object.keys(OPTIONAL_FIELDS.startWave)).toEqual(['coreHp']);
    expect(Object.keys(OPTIONAL_FIELDS.waveResult)).toEqual(['facts']);

    // Вложенный объект: §17.7 объявляет `stats` четырьмя полями, и все четыре обязательны.
    expect(Object.keys(STATS_REQUIRED).sort(byName)).toEqual(['H', 'H_pheno', 'msPerRun', 'simsPerSec']);
  });

  it('Бочка ядра отдаёт каждое сообщение своим именем, а не только объединением', () => {
    const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
    const rows = transferRows();

    expect(Object.keys(NAMED_ROWS).sort(byName)).toEqual(Object.keys(rows).sort(byName));
    for (const type of Object.keys(NAMED_ROWS).sort(byName)) {
      expect(NAMED_ROWS[type as MsgType], `${type}: имя бочки разошлось с телом строки`).toBe(true);
    }
  });

  it('Отсоединение на пустом журнале подменяет буфер, а null значит только отсутствие свободного', () => {
    const state = startWave(testContent, testLayout(), testWaveSpec(), SEED);
    const first = state.events;
    expect(state.eventCount, 'журнал сразу после startWave пуст').toBe(0);

    // Единственная документированная причина `null` — свободного буфера нет (D266). Вторая
    // причина, слитая с первой, стоила бы диспетчеру T-0.6.2 парного буфера на каждом пустом тике:
    // он читает `null` как «заводи буфер у себя» и заводил бы его двадцать раз в секунду.
    const spare = new Int32Array(first.length);
    const out = detachEvents(state, spare);

    expect(out, 'пустой журнал отсоединяется так же, как непустой').toBe(first);
    expect(state.events).toBe(spare);
    expect(state.eventCount).toBe(0);
  });
});
