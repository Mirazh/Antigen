/**
 * T-0.6.2 · Worker и его клиент: два экземпляра, замер, дедлайн.
 *
 * Что здесь проверяется и почему именно так.
 *
 * 1. **Дедлайн не отменяет счёт (§8.12).** Критерий карточки. Клиент обязан СООБЩИТЬ о промахе
 *    дедлайна и при этом не тронуть Worker: `abort()` по дедлайну запрещён, эволюция досчитывает в
 *    фоне, а пришедший позже `evolved` принимается как ни в чём не бывало. Ветка проверяется
 *    подставным концом канала, а не настоящим диспетчером, и это не лень: разведка дня намерила
 *    319 мс на поколение из 256 прогонов при дедлайне в 5000 мс — живой забег фазы 0 в дедлайн не
 *    упирается, и подставить сюда настоящую эволюцию значило бы ждать пять секунд, чтобы проверить
 *    поведение КЛИЕНТА. У промаха есть зеркало, и оно тут же: поколение, УЛОЖИВШЕЕСЯ в срок, обязано
 *    снять таймер. В фазе 0 живая ветка именно эта — успевают все поколения, — а проверить её на
 *    выстрелившем таймере нельзя: он зануляет себя сам, и снимать после него нечего.
 * 2. **Состояние забега едет в сообщении целиком (D264).** Без `prevCentroids` рушится стабильность
 *    id ниш (D209), без `diversity` мягкое давление теряется между поколениями — и теряется молча,
 *    потому что `postMessage` уносит копию. Поэтому поля сверяются поимённо, а не «сообщение
 *    отправлено».
 * 3. **Волна за клиентом совпадает с раннером (D129).** Тот же сид, та же расстановка, тот же
 *    состав — и побайтово тот же журнал плюс тот же `hashWaveEnd`. Это же проверяет и владение
 *    буферами D118/D266: журнал уезжает `transfer`ом, возвращается `eventsReturn`, а «волна
 *    целиком» собирается склейкой кусков на приёмной стороне.
 * 4. **Поколение за диспетчером совпадает с прямым вызовом ядра.** Поток `rng.evo` по проводу не
 *    едет никогда (D264): диспетчер выводит его как `stream(masterSeed, 'evo', generation)`, и
 *    ошибка здесь дала бы другую популяцию при том же сиде — молча.
 * 5. **`msPerRun = wallMs / runs` и `simsPerSec` (§8.12, §17.7).** Два поля `stats`, которые
 *    заполняет обёртка: `performance` в ядре запрещён (§17.2). По первому T-1.17 выбирает ступень
 *    деградации, по второму день 8 калибрует бюджет оценки, и оба проверяются ЧИСЛОМ — фейковые
 *    часы делают стенное время управляемым, а знак держится при любом знаменателе.
 * 6. **Один клиент на весь забег.** `createWorkers` отдаёт один `sim` на все волны, и накопитель
 *    кусков журнала живёт между ними. Волна после первой — единственное место, где его забытая
 *    чистка видна; ломает она побайтовое равенство D129 и сверку T-0.5.8.
 * 7. **Отказ и прерывание — это сообщения, а не молчание.** `error` §17.7 роняет висящие промиси
 *    (тишина хуже отказа: без него главный поток ждёт вечно, и T-0.9.4 нечем узнать о падении
 *    Worker-а), `abort` доходит до диспетчера и выбрасывает волну вместе с парой буферов. Оба —
 *    выходы из поколения наравне с `evolved`, поэтому таймер дедлайна снимается и на них: переживший
 *    отказ таймер позвал бы `onDeadline` для поколения, которого уже нет, а автомат забега T-0.6.4
 *    собрал бы на этот сигнал запасную волну по D258 на ровном месте.
 * 8. **Буферы пересекают провод переносом, а не копией (D118, D266).** Побайтовое равенство D129
 *    одинаково зелено и на переносе, и на копии, поэтому проверяется сам перенос — с ОБЕИХ сторон
 *    провода: у отправителя каждый буфер колонки `transfer` §17.7 после `postMessage` отсоединён, у
 *    получателя возвращённый `eventsReturn`-ом журнал становится пустым видом. Копия означала бы
 *    новый `ArrayBuffer` на каждый тик вместо подменяемой пары — то есть §17.2 наизнанку.
 * 9. **Охраны клиента: одно поколение и один шаг в полёте.** Второй `evolve` при незакрытом первом
 *    прокрутил бы поток `rng.evo` вторым проходом того же поколения и потерял бы промись первого
 *    навсегда; второй `stepWave` перепутал бы журналы двух тиков в `Playback`. Обе охраны — синхронный
 *    отказ, и обе проверяются ещё и по тому, что в Worker при этом НЕ ушло второе сообщение.
 * 10. **Полезная нагрузка `stepWave`: `ticks` и `actions` (§17.7, D190).** Весь цикл дня зовёт
 *    `stepWave(1, [])`, поэтому оба поля закрываются нарочно: волна, сыгранная шагами по три тика,
 *    даёт тот же хэш и тот же журнал ВТРОЕ меньшим числом шагов, а действие внутри волны меняет хэш
 *    ровно так же, как у раннера с тем же списком.
 * 11. **Ход оценки доходит до вызывающего (§17.7).** Строка `progress` таблицы объявлена безусловно
 *    и исполняется на ОБОИХ путях: «тайм-слайсинг внутри Worker не нужен» сказано про уступки, а не
 *    про отчёт. Поэтому блокирующий диспетчер — то есть боевой путь Worker-а — обязан отчитываться
 *    тем же счётчиком прогонов, что и срезы: каждые 16 прогонов ступени. Сверяется весь ряд
 *    сообщений целиком, а не «хоть одно»: диспетчер, отчитывающийся на каждом прогоне, кладёт в
 *    очередь главного потока по задаче на прогон, и это так же неверно, как молчание.
 *
 * Настоящий `Worker` под jsdom не существует вовсе (глобала нет), поэтому `createWorkers` здесь не
 * зовётся: ветку «Worker доступен» закрывает e2e T-0.6.6. Клиент и диспетчер связываются
 * `MessageChannel` — ровно та пара портов, которой их свяжет fallback T-0.6.3, и перенос буферов
 * через неё работает по-настоящему.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type {
  Action,
  Arsenal,
  BiomeJson,
  DiversityState,
  ErrorMsg,
  EvolvedMsg,
  FromWorker,
  GeneJson,
  GenerationResult,
  MutationBudget,
  Population,
  RawContentFiles,
  ToWorker,
  TowerJson,
  TuningJson,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import {
  EVENT_STRIDE,
  GENE_COUNT,
  biomass,
  budgetFromTuning,
  emptyDiversity,
  evalSeeds,
  generationLimits,
  initialPopulation,
  loadContent,
  packFitness,
  packTelemetry,
  protoLayout,
  simulateWave,
  startWave,
  stepGeneration,
  stream,
  transfers,
  wildTypeWave,
} from '@antigen/core';
import { describe, expect, it, vi } from 'vitest';

import type { CoreClient, EvolveRequest, MessageEndpoint } from '../src/worker/client';
import { createClient, measureMsPerRun } from '../src/worker/client';
import { attachDispatcher, createDispatcher } from '../src/worker/dispatch';
import { withFailover } from '../src/worker/fallback';

const raw: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};
const content = loadContent(raw);

/** Биом прототипа (C2): единственный биом фазы 0. */
const biome = content.biomes['biome:bloodstream'];

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в тестах ядра и дня 5. */
const SEED = 305419896;

/** Завершённая волна конвейера: целевая — следующая за ней (D202). */
const COMPLETED_WAVE = 1;

/** Номер поколения: шаги поколения нумеруются с единицы (D218). */
const GENERATION = 1;

/** Сложность прототипа (D213): скрытого умолчания внутри ядра нет, её называет вызывающий. */
const DIFFICULTY = 'outbreak';

/**
 * Сидов оценки в тесте: два вместо четырёх.
 *
 * Не один, и это не вкус. При одном сиде `evalBudget.runs` равен `population.size`, два разных
 * числа §8.12 совпадают в фикстуре, и знаменатель замера перестаёт быть наблюдаемым: подсадка
 * «делить на размер популяции вместо числа прогонов» проходит весь набор зелёной. Двойка разводит
 * их, а строка ниже сторожит, чтобы они не сошлись снова.
 */
const TEST_SEEDS = 2;

/** Имя потока эволюции (§17.3): `rng.evo` = `stream(masterSeed, 'evo', generation)`. */
const EVO_STREAM = 'evo';

/** Номер потока `rng.evo`, из которого рождается стартовая популяция (D218): шаги — с единицы. */
const START_GENERATION_STREAM = 0;

/** Второе поколение подряд: в него и везёт `prevCentroids` первого (D209). */
const NEXT_GENERATION = GENERATION + 1;

/** Сколько сидов перебирает тест центроидов, прежде чем объявить фикстуру негодной. */
const CENTROID_SEED_PROBES = 12;

/**
 * Сид второй волны забега — любой ДРУГОЙ, лишь бы не первый.
 *
 * Тот же сид сделал бы вторую волну побайтовой копией первой, и склейка журналов двух волн стала бы
 * неотличима от удвоенного журнала одной.
 */
const SECOND_SEED = SEED + 1;

/** Миллисекунд в секунде: единица пересчёта `simsPerSec`, а не число игры. */
const MS_PER_SEC = 1000;

/** Заведомо чужой хэш контента: ширина настоящего (16 hex, §17.4, D107), содержимое — нет. */
const STRANGE_HASH = '0000000000000000';

/**
 * «Перенесённый» остаток HP ядра (D260) — любое положительное число, отличное от полного.
 *
 * Считается от ручки, а не пишется литералом: проверяется не число, а то, что диспетчер отказывается
 * молча выбрасывать остаток. Ноль здесь не годится — он неотличим от «поля не было».
 */
const CARRIED_CORE_HP = Math.trunc(content.tuning.run.coreHp / 2);

/** Тиков на шаг при скорости ×3 (§17.7): верхняя граница `ticks` протокола. */
const TRIPLE_SPEED = 3;

/** Пара «сделано / всего» хода оценки: числа теста, игрового в них нет ничего. */
const PROGRESS_DONE = 7;
const PROGRESS_TOTAL = 64;

/**
 * Каждые сколько прогонов диспетчер шлёт `progress` (§17.7) — то же число, что у `PROGRESS_EVERY`
 * диспетчера, выписанное здесь своей строкой: эталон теста не берётся из проверяемого модуля.
 */
const PROGRESS_EVERY = 16;

/** Записей в подставном журнале ответа `events`: содержимое не читается, важна сама доставка. */
const FAKE_RECORDS = 2;

/** Сколько задач ждать доставки сообщения по каналу, прежде чем считать, что его не будет. */
const DELIVERY_TURNS = 50;

/**
 * Дождаться доставки сообщения по каналу: она ЗАДАЧА, а не микрозадача.
 *
 * Ограничено сверху нарочно: не дождавшись, тест обязан упасть на своём утверждении с внятным
 * текстом, а не висеть до таймаута прогона.
 */
async function delivered(what: () => boolean): Promise<void> {
  for (let turn = 0; turn < DELIVERY_TURNS && !what(); turn++) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * Волна 1 дикого типа на своём бюджете `B(1)` — состав считают функции ядра, а не этот файл
 * (§18.5). Новая на каждый вызов: `WaveSpec` уезжает копией, а сравнивать надо с тем же составом.
 */
function testSpec(): WaveSpec {
  return wildTypeWave(content, biome, biomass(content.tuning, COMPLETED_WAVE), stream(SEED, 'compose', COMPLETED_WAVE));
}

/**
 * Замороженные гены прототипа: всё, что не открыто фазой контента, плюс запертое биомом (§7.7).
 *
 * Собирается из данных, а не списком индексов, и не ради красоты: незапертый ген фазы 2 (`decoy`)
 * доезжает мутацией до оценки, и `evaluate` отвергает смешанную группу — то есть бюджет мутаций,
 * собранный мимо фазы контента, роняет поколение целиком.
 */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (content.genes[i].phase > 0 || biome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций прототипа: сложность передаётся явно (D213), заморозка — из контента. */
function testBudget(): MutationBudget {
  return budgetFromTuning(content.tuning, DIFFICULTY, protoLockedGenes());
}

/** Арсенал прототипа (D262): открыты четыре башни §6.2, поставлены типы из расстановки. */
function testArsenal(): Arsenal {
  const layout = protoLayout(content, biome);
  return { unlocked: layout.towers.map((t) => t.type), placed: layout.towers.map((t) => t.type) };
}

/**
 * Стартовая популяция забега: поток `rng.evo` с номером НОЛЬ (D218) — шаги поколения нумеруются с
 * единицы, и взять для неё `evo/1` значило бы прокрутить одну последовательность дважды.
 */
function testPopulation(seed: number = SEED): Population {
  const budget = testBudget();
  return initialPopulation(
    content,
    budget,
    generationLimits(content.tuning, COMPLETED_WAVE, budget),
    stream(seed, EVO_STREAM, START_GENERATION_STREAM),
  );
}

/**
 * Непустое состояние разнообразия забега — то самое, что обязано вернуться обратно (D264).
 *
 * Пустым его не берёт ни один тест этого файла, и это не вкус: `emptyDiversity()` — ровно то, что
 * фабрикует сторона, ПОТЕРЯВШАЯ состояние, и на пустом входе «вернул пришедшее» неотличимо от
 * «выдумал пустое». Все четыре поля разведены и разнотипны, поэтому провод виден целиком; шаг
 * поколения продвигает два из них (T-0.8.3), а поля детектора вырождения не трогает вовсе.
 */
function carriedDiversity(): DiversityState {
  return { belowThresholdGenerations: 2, softPressure: true, degenerateGenerations: 1, armedFromGeneration: 6 };
}

/**
 * Вход конвейера поколения целиком — та самая «полнота» D264, поле в поле.
 *
 * @param population популяция поколения; её буферы уедут переносом
 * @param generation номер поколения — он же сидирует оценку (`evalSeeds`), поэтому параметром, а не
 *                   константой: второе поколение подряд обязано идти со своим номером
 * @param seed мастер-сид забега; умолчание — `SEED`, остальные нужны тесту центроидов (см. ниже)
 */
function testRequest(population: Population, generation: number = GENERATION, seed: number = SEED): EvolveRequest {
  return {
    layout: protoLayout(content, biome),
    arsenal: testArsenal(),
    population,
    prevCentroids: null,
    wave: COMPLETED_WAVE,
    budget: testBudget(),
    difficulty: DIFFICULTY,
    evalBudget: {
      runs: population.size * TEST_SEEDS,
      seeds: evalSeeds(seed, COMPLETED_WAVE + 1, generation, TEST_SEEDS),
      only: 'all',
    },
    masterSeed: seed,
    generation,
    diversity: carriedDiversity(),
    deadlineMs: content.tuning.worker.deadlineMs,
  };
}

/**
 * Тот же шаг поколения прямым вызовом ядра — эталон для всего, что приезжает из-за канала.
 *
 * Поток `rng.evo` выводится здесь по формуле §17.3, а не берётся из сообщения: по проводу он не едет
 * никогда (D264), и разойдись диспетчер в имени потока или в номере поколения — поколение вышло бы
 * другим при том же сиде, молча.
 *
 * @param population популяция поколения; шаг 2 пишет разметку ниш прямо в неё
 * @param prevCentroids центроиды прошлого поколения или `null` на первом (D209)
 * @param generation номер поколения: он же сидирует оценку и поток эволюции
 * @param seed мастер-сид забега; умолчание — `SEED`
 */
function stepGenerationAt(
  population: Population,
  prevCentroids: Int32Array | null,
  generation: number,
  seed: number = SEED,
): GenerationResult {
  return stepGeneration(
    content,
    protoLayout(content, biome),
    testArsenal(),
    population,
    prevCentroids,
    COMPLETED_WAVE,
    testBudget(),
    DIFFICULTY,
    {
      runs: population.size * TEST_SEEDS,
      seeds: evalSeeds(seed, COMPLETED_WAVE + 1, generation, TEST_SEEDS),
      only: 'all',
    },
    stream(seed, EVO_STREAM, generation),
    seed,
    generation,
    carriedDiversity(),
  );
}

/**
 * Сид забега, на котором второе поколение «с центроидами первого» и «без них» размечает ниши по-разному.
 *
 * Это свойство пары (популяция, зерно k-means++), а не кода: на части пар k-means++ раздаёт id в том
 * же порядке, что и сопоставление с прежними центроидами, и тогда проверка «центроиды доехали» была бы
 * тавтологией — подставляющий `null` диспетчер неотличим от исправного. Популяцию двигает калибровка
 * (амплитуда мутаций, темп выпуска — D332, D334), поэтому сид подбирается от `SEED` вверх: первый, на
 * котором разметки расходятся. Нет такого среди пробных — фикстура негодна, и тест говорит об этом
 * вслух, а не проходит молча. Номер поколения подобрать нельзя: он равен `pop.generation` (C6).
 */
function centroidSensitiveSeed(): number {
  for (let probe = 0; probe < CENTROID_SEED_PROBES; probe++) {
    const seed = SEED + probe;
    const first = stepGenerationAt(testPopulation(seed), null, GENERATION, seed);
    const withPrev = stepGenerationAt(
      structuredClone(first.population),
      Int32Array.from(first.centroids),
      NEXT_GENERATION,
      seed,
    );
    const without = stepGenerationAt(structuredClone(first.population), null, NEXT_GENERATION, seed);
    if (Array.from(withPrev.population.niches).join() !== Array.from(without.population.niches).join()) return seed;
  }
  throw new Error('среди пробных сидов нет такого, где центроиды двигают разметку ниш');
}

/**
 * Подставной конец канала: записывает всё, что прислал клиент, и отвечает только по команде теста.
 *
 * Им проверяется ровно то, чего настоящий диспетчер показать не может: КОГДА клиент сообщает о
 * дедлайне и что он при этом НЕ шлёт.
 */
function fakeWorker(port: MessagePort): {
  received: ToWorker[];
  wait(count: number): Promise<void>;
  reply(msg: FromWorker): void;
} {
  const received: ToWorker[] = [];
  const waiting: (() => void)[] = [];
  port.onmessage = (event: MessageEvent): void => {
    received.push(event.data as ToWorker);
    for (const resume of waiting.splice(0)) resume();
  };
  return {
    received,
    async wait(count: number): Promise<void> {
      while (received.length < count) await new Promise<void>((resolve) => waiting.push(resolve));
    },
    reply(msg: FromWorker): void {
      port.postMessage(msg, transfers(msg) as Transferable[]);
    },
  };
}

/**
 * Дать каналу доставить всё, что в нём лежит.
 *
 * Именно макрозадачами, а не оборотами микроочереди: `MessageChannel` доставляет сообщение задачей,
 * и цикл из `await Promise.resolve()` крутится впустую — проверено, оба теста ниже молчали на нём.
 */
async function settleChannel(): Promise<void> {
  for (let turn = 0; turn < DELIVERY_TURNS; turn++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** Ответ `evolved`, собранный тестом: подставному концу считать нечего, а форма обязана быть полной. */
function fakeEvolved(): EvolvedMsg {
  const population = testPopulation();
  return {
    type: 'evolved',
    population,
    centroids: new Int32Array(content.tuning.difficulty[DIFFICULTY].niches),
    diversity: carriedDiversity(),
    fitnessValues: new Int32Array(population.size),
    telemetry: new Int32Array(0),
    cards: [],
    waveSpec: testSpec(),
    stats: { simsPerSec: 0, msPerRun: 0, H: 0, H_pheno: 0 },
  };
}

/** Одна отправка глазами провода: что послано и что стало с буферами колонки `transfer` §17.7. */
interface SentMessage {
  type: FromWorker['type'];
  /** Сколько буферов у этого сообщения называет протокол. */
  named: number;
  /** Сколько из них после `postMessage` ОСТАЛИСЬ у отправителя, то есть уехали копией. */
  attached: number;
}

/**
 * Конец канала, который смотрит на отправку: перенос буферов видно только отсюда.
 *
 * Буфер, уехавший переносом, у отправителя отсоединяется — его `byteLength` становится нулём, — а
 * уехавший копией остаётся целым. Разницы не видно ни по содержимому сообщения, ни по хэшу волны:
 * побайтовое равенство D129 одинаково выполняется в обоих случаях, поэтому спрашивается сам буфер.
 *
 * Пересылается РОВНО то, что дал отправитель, включая пустой список переноса: добавь сюда перенос от
 * себя — и диспетчер, выбросивший `transfers(msg)`, станет неотличим от исправного.
 */
function watchedEndpoint(port: MessagePort): { endpoint: MessageEndpoint; sent: SentMessage[] } {
  const sent: SentMessage[] = [];
  let handler: ((event: MessageEvent) => void) | null = null;
  const endpoint: MessageEndpoint = {
    postMessage(message: unknown, transfer?: Transferable[]): void {
      const named = transfers(message as FromWorker);
      port.postMessage(message, transfer ?? []);
      sent.push({
        type: (message as FromWorker).type,
        named: named.length,
        attached: named.filter((buffer) => buffer.byteLength > 0).length,
      });
    },
    set onmessage(next: ((event: MessageEvent) => void) | null) {
      handler = next;
      port.onmessage = next;
    },
    get onmessage(): ((event: MessageEvent) => void) | null {
      return handler;
    },
  };
  return { endpoint, sent };
}

/** Клиент на одном конце канала и настоящий диспетчер на другом — связка без Worker. */
function connected(): CoreClient {
  const channel = new MessageChannel();
  attachDispatcher(channel.port2);
  const client = createClient(channel.port1);
  client.init(raw, content.contentHash);
  return client;
}

/**
 * Волна за клиентом от начала до конца: шаг за шагом, пока диспетчер не закрыл условие §8.17.
 *
 * Функция, а не тело теста, потому что волн в одном тесте бывает несколько: клиент в забеге ОДИН
 * (`createWorkers` отдаёт один `sim` на все волны), и вторая волна на нём — не оснастка, а рабочий
 * случай T-0.6.4.
 *
 * Число ШАГОВ возвращается вместе с итогом: при `ticks = 3` их втрое меньше тиков, и это
 * единственное наблюдаемое отличие скорости ×3 от ×1 — сам итог волны от неё не зависит.
 *
 * @param client клиент, на котором идёт волна
 * @param seed сид волны
 * @param ticks тиков на шаг: 1, 2 или 3 (§17.7)
 * @param actions действия игрока волны целиком; нужные тику отбирает `stepWave` ядра (D190)
 * @param coreHp перенесённый остаток HP ядра (D260); без него волна берёт `tuning.run.coreHp`
 * @param spec состав волны; без него — `testSpec()`
 */
async function playWave(
  client: CoreClient,
  seed: number,
  ticks: 1 | 2 | 3 = 1,
  actions: Action[] = [],
  coreHp?: number,
  spec: WaveSpec = testSpec(),
): Promise<{ result: WaveResult; steps: number }> {
  client.startWave(protoLayout(content, biome), spec, seed, coreHp);
  const finished = client.finish();
  let ended = false;
  void finished.then(() => {
    ended = true;
  });
  let steps = 0;
  while (!ended) {
    await client.stepWave(ticks, actions);
    steps++;
  }
  return { result: await finished, steps };
}

describe('T-0.6.2 · Worker и его клиент', () => {
  it('Дедлайн не отменяет эволюцию', async () => {
    vi.useFakeTimers();
    try {
      const channel = new MessageChannel();
      const worker = fakeWorker(channel.port2);
      const client = createClient(channel.port1);

      let deadlines = 0;
      client.onDeadline(() => {
        deadlines++;
      });

      client.init(raw, content.contentHash);
      const request = testRequest(testPopulation());
      const pending = client.evolve(request, () => undefined);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });

      // Дождаться, пока `init` и `evolve` дойдут до Worker: сообщения едут задачами, а не
      // микрозадачами, и фейковые таймеры им не мешают — канал не таймер.
      await worker.wait(2);
      expect(worker.received[1].type).toBe('evolve');

      // Дедлайн отсчитывается от отправки и берётся из ручек (`tuning.worker.deadlineMs`, §8.12):
      // литерала у него нет ни в клиенте, ни здесь.
      expect(deadlines, 'до дедлайна клиент молчит').toBe(0);
      vi.advanceTimersByTime(content.tuning.worker.deadlineMs);
      expect(deadlines, 'о промахе дедлайна клиент сообщает ровно один раз').toBe(1);

      // §8.12: «эволюция досчитывает в фоне». Единственное, чего клиент не вправе сделать по
      // дедлайну, — прервать счёт; ни `abort`, ни второго `evolve` он не шлёт.
      await Promise.resolve();
      expect(
        worker.received.some((msg) => msg.type === 'abort'),
        'abort() по дедлайну запрещён',
      ).toBe(false);
      expect(worker.received.filter((msg) => msg.type === 'evolve').length).toBe(1);
      expect(settled, 'после дедлайна результата ещё нет').toBe(false);

      // Поколение досчиталось ПОСЛЕ дедлайна — и принимается.
      const answer = fakeEvolved();
      const expectedWave = answer.waveSpec.wave;
      worker.reply(answer);
      const result = await pending;

      expect(result.waveSpec.wave, 'поздний `evolved` принят, а не отброшен').toBe(expectedWave);
      expect(result.population.generation).toBe(GENERATION);
      expect(result.diversity, 'память забега о разнообразии вернулась (D264)').toEqual(carriedDiversity());

      // Замер обёртки: `msPerRun = wallMs / runs` (§8.12). В ядре его посчитать нечем — там нет
      // `performance` (§17.2), и фейковые часы сдвинуты ровно на срок дедлайна — значит проверяется
      // ЧИСЛО, а не знак. Знаменатель — `runs` из бюджета запроса: поколение, поделённое на единицу
      // вместо прогонов, завысило бы `msPerRun` в шестьдесят четыре раза, и ступень деградации
      // T-1.17 уехала бы в самый дешёвый режим на исправной машине.
      const runs = request.evalBudget.runs;
      const wallMs = content.tuning.worker.deadlineMs;
      expect(runs).toBeGreaterThan(1);
      // Фикстура сторожит сама себя: сойдись эти два числа — и проверка ниже перестанет различать
      // знаменатель §8.12 и размер популяции, не уронив ни одной строки.
      expect(runs, 'число прогонов обязано отличаться от размера популяции').not.toBe(request.population.size);
      expect(result.stats.msPerRun).toBe(wallMs / runs);
      expect(client.msPerRun).toBe(result.stats.msPerRun);
      // Второе поле `stats`, которое заполняет обёртка (§17.7): им день 8 калибрует бюджет оценки,
      // и ноль вместо замера — такая же тихая потеря, как ноль вместо телеметрии.
      expect(result.stats.simsPerSec).toBe((runs * MS_PER_SEC) / wallMs);
      expect(result.stats.H, 'меры разнообразия пишет T-0.8.3 — до неё нули').toBe(0);

      // Второго сообщения о промахе не будет — таймер одноразовый. СНЯТИЕ таймера эта пара строк не
      // проверяет и проверить не может: к этому месту он уже выстрелил и занулил себя сам, снимать
      // нечего. Зеркальную ветку — поколение уложилось в срок — держит следующий тест.
      vi.advanceTimersByTime(content.tuning.worker.deadlineMs);
      expect(deadlines).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('поколение, уложившееся в срок, снимает таймер дедлайна', async () => {
    // Зеркало критерия и единственная ветка, ради которой `clearDeadline` написан. В фазе 0 она же
    // и единственная живая: разведка дня намерила поколение в 319 мс при дедлайне 5000 мс, то есть
    // успевают ВСЕ поколения. Клиент, не снявший таймер, сообщит о промахе на каждом из них, а
    // автомат забега соберёт на этот сигнал запасную волну по D258 — `fallback = true` и
    // повторяющиеся карты на всём забеге, молча.
    vi.useFakeTimers();
    try {
      const channel = new MessageChannel();
      const worker = fakeWorker(channel.port2);
      const client = createClient(channel.port1);
      let deadlines = 0;
      client.onDeadline(() => {
        deadlines++;
      });
      client.init(raw, content.contentHash);

      const pending = client.evolve(testRequest(testPopulation()), () => undefined);
      await worker.wait(2);

      // Ответ приходит ДО срока и мгновенно: фейковые часы не сдвинулись ни на миллисекунду.
      worker.reply(fakeEvolved());
      const result = await pending;

      // Часы не различили поколение. Ноль — это ноль, а не `Infinity`: делить на нулевое стенное
      // время нельзя, а печатать бесконечность в статистику забега тем более.
      expect(result.stats.simsPerSec, 'нулевое стенное время даёт ноль, а не Infinity').toBe(0);
      expect(result.stats.msPerRun).toBe(0);

      // Срок истёк бы дважды — и ни разу не сообщено.
      vi.advanceTimersByTime(content.tuning.worker.deadlineMs * 2);
      expect(deadlines, 'уложившееся поколение промахом дедлайна не считается').toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('срок дедлайна берётся из сообщения, а не из литерала в клиенте', async () => {
    vi.useFakeTimers();
    try {
      const channel = new MessageChannel();
      const worker = fakeWorker(channel.port2);
      const client = createClient(channel.port1);
      let deadlines = 0;
      client.onDeadline(() => {
        deadlines++;
      });
      client.init(raw, content.contentHash);

      // Срок вдвое больше ручки `tuning.worker.deadlineMs`. Клиент, у которого дедлайн зашит
      // числом, сообщит о промахе на ручке — то есть вдвое раньше, чем его просили, — и тест
      // упадёт на первой же строке ожидания.
      const longer = content.tuning.worker.deadlineMs * 2;
      void client.evolve({ ...testRequest(testPopulation()), deadlineMs: longer }, () => undefined);
      await worker.wait(2);

      vi.advanceTimersByTime(longer - 1);
      expect(deadlines, 'до срока из сообщения клиент молчит').toBe(0);
      vi.advanceTimersByTime(1);
      expect(deadlines, 'и сообщает ровно на нём').toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('сообщение evolve несёт состояние забега целиком, популяция уезжает переносом', async () => {
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);

    const population = testPopulation();
    const request = testRequest(population);
    const centroids = new Int32Array(content.tuning.difficulty[DIFFICULTY].niches);
    const withCentroids: EvolveRequest = { ...request, prevCentroids: centroids };
    void client.evolve(withCentroids, () => undefined);

    await worker.wait(2);
    const sent = worker.received[1];
    if (sent.type !== 'evolve') throw new Error(`ожидалось сообщение evolve, пришло ${sent.type}`);

    // D264: конвейеру нужны все тринадцать входов, а §17.7 до правки объявляла семь. Поля
    // проверяются поимённо — «сообщение ушло» здесь ничего не значит.
    expect(sent.masterSeed).toBe(SEED);
    expect(sent.generation).toBe(GENERATION);
    expect(sent.wave).toBe(COMPLETED_WAVE);
    expect(sent.difficulty).toBe(DIFFICULTY);
    expect(sent.evalBudget.seeds).toEqual(request.evalBudget.seeds);
    expect(sent.budget.nicheCount).toBe(request.budget.nicheCount);
    expect(sent.diversity).toEqual(carriedDiversity());
    expect(sent.arsenal.unlocked).toEqual(request.arsenal.unlocked);
    expect(sent.layout.towers.length).toBe(request.layout.towers.length);
    expect(sent.deadlineMs).toBe(content.tuning.worker.deadlineMs);
    expect(Array.from(sent.prevCentroids ?? new Int32Array(0))).toEqual(Array.from(centroids));

    // Поток `rng.evo` не передаётся никогда: диспетчер выводит его сам (D264, §17.3).
    expect(Object.prototype.hasOwnProperty.call(sent, 'rng')).toBe(false);

    // Четыре буфера популяции ушли переносом — ссылка в сторе отсоединена, держать её нельзя.
    expect(population.genomes.length, 'population уехала transfer‑ом').toBe(0);
    expect(sent.population.genomes.length).toBeGreaterThan(0);
    // А `prevCentroids` переносом НЕ уходит: он нужен главному потоку следующим поколением.
    expect(centroids.length).toBeGreaterThan(0);
  });

  it('волна за клиентом даёт тот же хэш и побайтово тот же журнал, что раннер', async () => {
    const client = connected();
    const chunks: number[] = [];
    client.onEvents((events, count) => {
      // Срез читается СРАЗУ: сейчас же буфер уедет обратно `eventsReturn`-ом и станет пустым (D266).
      for (let at = 0; at < count * EVENT_STRIDE; at++) chunks.push(events[at]);
    });

    const { result } = await playWave(client, SEED);

    const runner = simulateWave(content, protoLayout(content, biome), testSpec(), SEED);
    expect(result.hash).toBe(runner.hash);
    expect(result.ticks).toBe(runner.ticks);
    expect(result.coreDamage).toBe(runner.coreDamage);

    // D129: побайтово один поток. Журнал волны целиком — склейка кусков на приёмной стороне (D266),
    // и куски дошли до представления до последнего слова: хвост после последнего отсоединения
    // приезжает в `WaveResult`.
    expect(result.events.length).toBe(runner.events.length);
    expect(Array.from(result.events)).toEqual(Array.from(runner.events));
    expect(chunks.length).toBeGreaterThan(0);
    // До представления дошло ВСЁ, кроме последней записи: `WAVE_END` пишет конец волны, и в
    // `Playback` она не попадала с дня 5 (T-0.5.5) — на этом стоит сверка T-0.5.8. Недоехавший
    // хвост последнего тика иначе виден только по e2e: он уносит с собой записи `DEATH` и `LEAK`
    // финального тика, и существа остаются на поле навсегда.
    expect(chunks.length, 'представление получило журнал без одной записи WAVE_END').toBe(
      result.events.length - EVENT_STRIDE,
    );
    expect(Array.from(result.events.subarray(0, chunks.length))).toEqual(chunks);
  });

  it('две волны через один клиент: журнал второй не склеен с первой', async () => {
    // Клиент в забеге ОДИН: `createWorkers` отдаёт один `sim` на все волны, и автомат T-0.6.4
    // позовёт `createWaveLoop` на нём пятнадцать раз подряд. Накопитель кусков журнала живёт между
    // волнами, поэтому забытая чистка видна только НЕ на первой волне: на ней он пуст всегда. А
    // ломает она побайтовое равенство D129, на котором стоит сверка T-0.5.8.
    const client = connected();
    let words = 0;
    client.onEvents((_events, count) => {
      words += count * EVENT_STRIDE;
    });

    const { result: first } = await playWave(client, SEED);
    expect(first.events.length).toBeGreaterThan(0);

    // Вторая волна обрывается посередине: столько же шагов, сколько половина первой, и `abort`.
    // Её куски остаются у клиента — их не должно быть видно в третьей.
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const aborted = client.finish();
    words = 0;
    const half = Math.trunc(first.ticks / 2);
    for (let step = 0; step < half; step++) await client.stepWave(1, []);
    expect(words, 'прерванная волна успела оставить клиенту журнал').toBeGreaterThan(0);
    client.abort();
    await expect(aborted, 'прерванная волна кончается отказом, а не итогом').rejects.toThrow(/прервана/);

    // Третья волна — на ДРУГОМ сиде. Склейка с первой или со второй разойдётся с раннером и длиной,
    // и содержимым.
    const { result: third } = await playWave(client, SECOND_SEED);
    const runner = simulateWave(content, protoLayout(content, biome), testSpec(), SECOND_SEED);
    expect(third.hash).toBe(runner.hash);
    expect(third.hash, 'вторая волна забега — не копия первой').not.toBe(first.hash);
    expect(third.events.length).toBe(runner.events.length);
    expect(Array.from(third.events)).toEqual(Array.from(runner.events));
  });

  it('поколение за диспетчером выводит rng.evo и возвращает centroids и diversity', async () => {
    const client = connected();
    // Сид забега — тот, на котором центроиды первого поколения двигают разметку второго (см. ниже).
    const seed = centroidSensitiveSeed();
    const reference = testPopulation(seed);
    const request = testRequest(testPopulation(seed), GENERATION, seed);
    const progress: number[] = [];
    const result = await client.evolve(request, (done) => progress.push(done));

    // Эталон — прямой вызов ядра на СВОЕЙ копии популяции.
    const direct = stepGenerationAt(reference, null, GENERATION, seed);

    expect(Array.from(result.population.genomes)).toEqual(Array.from(direct.population.genomes));
    expect(Array.from(result.population.niches)).toEqual(Array.from(direct.population.niches));
    expect(result.population.generation).toBe(direct.population.generation);
    // Без `centroids` в ответе стабильные id ниш следующего поколения взять неоткуда (D209).
    expect(Array.from(result.centroids)).toEqual(Array.from(direct.centroids));
    // Состав волны сверяется полями, а не `toEqual` целиком: сообщение прошло через клонирование
    // jsdom, и типизированные массивы внутри него — из ДРУГОГО realm. `toEqual` сравнивает ещё и
    // конструктор, поэтому побайтово равные `Int32Array` он считает разными и печатает
    // «Compared values have no visual difference».
    expect(result.waveSpec.wave).toBe(direct.waveSpec.wave);
    expect(result.waveSpec.biomassBudget).toBe(direct.waveSpec.biomassBudget);
    expect(result.waveSpec.fallback).toBe(direct.waveSpec.fallback);
    expect(result.waveSpec.groups.length).toBe(direct.waveSpec.groups.length);
    for (let g = 0; g < direct.waveSpec.groups.length; g++) {
      const got = result.waveSpec.groups[g];
      const want = direct.waveSpec.groups[g];
      expect(Array.from(got.genome)).toEqual(Array.from(want.genome));
      expect([got.count, got.spawnIndex, got.delayTicks]).toEqual([want.count, want.spawnIndex, want.delayTicks]);
    }
    expect(result.cards.length).toBe(direct.cards.length);
    expect(Array.from(result.fitnessValues)).toEqual(Array.from(packFitness(direct.fitness)));
    // Плоская телеметрия поколения: её читает панель карт (T-0.6.5) и «Скачать данные» (T-0.11.7).
    // Сверка идёт с `packTelemetry` на том же входе, поэтому красит обе беды разом — и потерянный
    // буфер, и перекладку полей внутри кодека (D216).
    expect(Array.from(result.telemetry)).toEqual(
      Array.from(packTelemetry(direct.fitness.map((fitness) => fitness.telemetry))),
    );
    // Память забега о разнообразии вернулась (D264) — продвинутая шагом поколения (T-0.8.3), а не
    // свежая пустая и не эхо входа: `postMessage` унёс её копией, и мягкое давление потерялось бы без
    // единого сообщения. Эталон — результат прямого вызова ядра на том же входе. Вход разведён с
    // пустым нарочно: поля детектора вырождения шаг не трогает, и по ним видно, что пришло именно то
    // состояние, которое уехало.
    expect(carriedDiversity(), 'фикстура обязана отличаться от пустого состояния').not.toEqual(emptyDiversity());
    expect(result.diversity).toEqual(direct.diversity);
    expect(result.diversity.degenerateGenerations).toBe(carriedDiversity().degenerateGenerations);
    expect(result.diversity.armedFromGeneration).toBe(carriedDiversity().armedFromGeneration);
    // Ход оценки пришёл ровно по строке §17.7: каждые 16 прогонов ступени и ни разу чаще. Уступок у
    // блокирующего цикла нет вовсе, и отчёт «с места уступки» дал бы здесь пустой список — то самое
    // молчание, которого протокол не знает.
    const cadence: number[] = [];
    for (let at = PROGRESS_EVERY; at <= request.evalBudget.runs; at += PROGRESS_EVERY) cadence.push(at);
    expect(cadence.length, 'ступень теста обязана быть длиннее одного отчёта').toBeGreaterThan(1);
    expect(progress).toEqual(cadence);

    // Второе поколение — на центроидах первого. Без них k-means размечает ниши заново и с нуля,
    // id ниш перестают значить одно и то же между поколениями (D209), а `prevCentroids` в
    // сообщении становится украшением: диспетчер, подставляющий `null`, неотличим от исправного,
    // пока второе поколение не прогнали.
    const carriedCentroids = result.centroids;
    expect(carriedCentroids.length).toBeGreaterThan(0);

    const second = await client.evolve(
      { ...testRequest(result.population, NEXT_GENERATION, seed), prevCentroids: carriedCentroids },
      () => undefined,
    );

    // Эталон — прямой вызов на тех же ненулевых центроидах. Копия популяции нужна второму
    // эталону: шаг 2 пишет разметку ниш прямо в неё.
    const spare = structuredClone(direct.population);
    const directSecond = stepGenerationAt(direct.population, Int32Array.from(direct.centroids), NEXT_GENERATION, seed);
    const withoutPrev = stepGenerationAt(spare, null, NEXT_GENERATION, seed);
    expect(
      Array.from(directSecond.population.niches),
      'фикстура обязана разводить «с центроидами» и «без них», иначе проверка ниже тавтологична',
    ).not.toEqual(Array.from(withoutPrev.population.niches));

    expect(Array.from(second.population.niches)).toEqual(Array.from(directSecond.population.niches));
    expect(Array.from(second.centroids)).toEqual(Array.from(directSecond.centroids));
    expect(Array.from(second.population.genomes)).toEqual(Array.from(directSecond.population.genomes));
    expect(second.population.generation).toBe(directSecond.population.generation);
  });

  it('abort доходит до Worker и роняет висящие промиси волны', async () => {
    // Клиент, уронивший свои промиси молча, оставил бы Worker считать прерванную волну: её журнал
    // приехал бы в следующую, а пара буферов осталась бы занятой. Проверяется подставным концом
    // канала, потому что настоящий диспетчер ответил бы раньше, чем тест успел бы прервать волну.
    // Часы фейковые: прерывание — это ещё и ВЫХОД из поколения, и таймер дедлайна обязан сняться на
    // нём, а проверить снятие можно только прокрутив часы дальше срока.
    vi.useFakeTimers();
    try {
      const channel = new MessageChannel();
      const worker = fakeWorker(channel.port2);
      const client = createClient(channel.port1);
      let deadlines = 0;
      client.onDeadline(() => {
        deadlines++;
      });
      client.init(raw, content.contentHash);
      // Поколение в полёте: единственный выход из него, проверенный до этого места, — пришедший
      // `evolved`. Прерывание — второй, и оно роняет промись поколения так же, как промиси волны.
      const evolving = client.evolve(testRequest(testPopulation()), () => undefined);
      client.startWave(protoLayout(content, biome), testSpec(), SEED);
      const finished = client.finish();
      const step = client.stepWave(1, []);
      await worker.wait(4);

      client.abort();
      await expect(evolving, 'прерванное поколение — отказ, а не вечное ожидание').rejects.toThrow(/прервана/);
      await expect(finished, 'итог прерванной волны — отказ, а не вечное ожидание').rejects.toThrow(/прервана/);
      await expect(step, 'висящий шаг прерванной волны падает вместе с ней').rejects.toThrow(/прервана/);

      await worker.wait(5);
      expect(worker.received.map((msg) => msg.type)).toEqual(['init', 'evolve', 'startWave', 'stepWave', 'abort']);

      // Таймер дедлайна прерванного поколения снят. Переживи он прерывание — `onDeadline` позвался
      // бы для поколения, которого уже нет, и автомат забега T-0.6.4 собрал бы на этот сигнал
      // запасную волну по D258 (`fallback = true`, повторяющиеся карты) на ровном месте. Плюс
      // утёкший таймер на каждую прерванную волну забега.
      vi.advanceTimersByTime(content.tuning.worker.deadlineMs * 2);
      expect(deadlines, 'прерывание снимает таймер дедлайна').toBe(0);

      // Вторая половина — у диспетчера: `abort` выбрасывает состояние волны вместе с парой буферов,
      // и следующий шаг исполнять уже нечем. Здесь он зовётся напрямую: клиент до диспетчера такой
      // шаг не донесёт — у него своя проверка «волна не начата».
      const sent: FromWorker[] = [];
      const dispatcher = createDispatcher((msg) => {
        sent.push(msg);
      });
      dispatcher.handle({ type: 'init', content: raw, contentHash: content.contentHash });
      dispatcher.handle({ type: 'startWave', layout: protoLayout(content, biome), waveSpec: testSpec(), seed: SEED });
      dispatcher.handle({ type: 'abort' });
      dispatcher.handle({ type: 'stepWave', ticks: 1, actions: [] });

      expect(sent.length, 'до шага по прерванной волне диспетчеру сказать нечего').toBe(1);
      const refusal = sent[0];
      if (refusal.type !== 'error') throw new Error(`ожидалось сообщение error, пришло ${refusal.type}`);
      expect(refusal.code).toBe('stepWave');
      expect(refusal.message).toMatch(/волна не начата/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('сбой диспетчера приходит сообщением error и роняет висящие промиси', async () => {
    // §17.7 называет `error` триггером fallback, и весь путь отказа держится на нём: тишина хуже
    // отказа. Без сообщения главный поток висит на промиси навсегда, и T-0.9.4 нечем узнать, что
    // Worker упал. Часы фейковые по той же причине, что в тесте прерывания: сбой — это выход из
    // поколения, и таймер дедлайна снимается на нём так же, как на пришедшем `evolved`.
    vi.useFakeTimers();
    try {
      const channel = new MessageChannel();
      attachDispatcher(channel.port2);
      const client = createClient(channel.port1);
      let deadlines = 0;
      client.onDeadline(() => {
        deadlines++;
      });

      // `init` не послан нарочно: контента у диспетчера нет, и конвейер поколения падает на первом же
      // обращении к нему. `code` отказа — тип сообщения, на котором сбой: он называет место.
      const evolving = client.evolve(testRequest(testPopulation()), () => undefined);
      await expect(evolving, 'отказ несёт тип сообщения, на котором сбой').rejects.toThrow(/^evolve: /);

      // Упавшее поколение не дожидается своего дедлайна: таймер снят отказом. Иначе после падения
      // Worker-а `onDeadline` позвался бы для поколения, которого уже нет, — а на этот сигнал
      // автомат забега T-0.6.4 собирает запасную волну по D258.
      vi.advanceTimersByTime(content.tuning.worker.deadlineMs * 2);
      expect(deadlines, 'сбой Worker-а снимает таймер дедлайна').toBe(0);

      client.startWave(protoLayout(content, biome), testSpec(), SEED);
      await expect(client.finish(), 'волна без контента тоже кончается отказом').rejects.toThrow(/^startWave: /);

      // `init` с чужим хэшем объявляется в пустоту: висящих промисей у клиента в этот момент нет
      // вовсе, поэтому сообщение проверяется на самом диспетчере.
      const sent: FromWorker[] = [];
      const dispatcher = createDispatcher((msg) => {
        sent.push(msg);
      });
      dispatcher.handle({ type: 'init', content: raw, contentHash: STRANGE_HASH });

      expect(sent.length).toBe(1);
      const refusal = sent[0];
      if (refusal.type !== 'error') throw new Error(`ожидалось сообщение error, пришло ${refusal.type}`);
      expect(refusal.code).toBe('init');
      expect(refusal.message, 'отказ называет оба хэша — собранный и присланный').toContain(content.contentHash);
      expect(refusal.message).toContain(STRANGE_HASH);
    } finally {
      vi.useRealTimers();
    }
  });

  it('буферы пересекают провод переносом, а не копией', async () => {
    // D118 и D266 держатся на переносе: пара предвыделенных буферов подменяется, а не копируется, и
    // ни одной аллокации в тике нет (§17.2). Проверить это побайтовым равенством потока нельзя —
    // D129 одинаково выполняется и на переносе, и на копии, — поэтому спрашивается сам буфер, с
    // обеих сторон провода. Клиент, отдающий журнал копией, вдобавок тихо обезвреживает порядок
    // «срез представлению ДО отсоединения»: перестановка тех же строк перестаёт быть видимой.
    const channel = new MessageChannel();
    const watched = watchedEndpoint(channel.port2);
    attachDispatcher(watched.endpoint);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);

    const seen: Int32Array[] = [];
    client.onEvents((events) => {
      seen.push(events);
    });

    const { result } = await playWave(client, SEED);
    expect(result.events.length).toBeGreaterThan(0);

    // Сторона ОТПРАВИТЕЛЯ: каждый буфер колонки `transfer` §17.7 после `postMessage` отсоединён.
    // Диспетчер, пославший сообщение без списка переноса, оставит их себе — и на каждый тик у него
    // появится новый `ArrayBuffer` вместо подменяемой пары.
    const journals = watched.sent.filter((one) => one.type === 'events');
    expect(journals.length, 'волна прошла многими шагами, иначе проверять нечего').toBeGreaterThan(1);
    expect(journals[0].named, 'у сообщения events два буфера: журнал и факты HP (D325)').toBe(2);
    const results = watched.sent.filter((one) => one.type === 'waveResult');
    expect(results.length).toBe(1);
    expect(results[0].named, 'итог волны везёт четыре буфера: две карты, хвост журнала и факты HP').toBe(4);
    for (const one of watched.sent) {
      expect(one.attached, `сообщение ${one.type} увезло буферы копией, а не переносом`).toBe(0);
    }

    // Сторона ПОЛУЧАТЕЛЯ: отдав журнал `eventsReturn`-ом, главный поток теряет на него вид — это и
    // есть тихое следствие D266, объявленное шапкой клиента. Живая ссылка в двух местах означала бы,
    // что пара буферов разошлась и диспетчеру нечем подменять журнал.
    expect(seen.length, 'представление видело каждый кусок журнала и хвост').toBe(journals.length + 1);
    for (let at = 0; at < seen.length - 1; at++) {
      expect(seen[at].length, 'возвращённый журнал у главного потока пуст').toBe(0);
    }
    expect(seen[seen.length - 1].length, 'хвост волны остаётся у главного потока').toBeGreaterThan(0);

    // Поколение — те же шесть буферов обратного направления: четыре у популяции плюс
    // приспособленности и телеметрия. Уехав копией, популяция начинает жить в двух местах сразу.
    const generation = await client.evolve(testRequest(testPopulation()), () => undefined);
    expect(generation.population.genomes.length, 'популяция доехала до главного потока').toBeGreaterThan(0);
    const evolved = watched.sent.filter((one) => one.type === 'evolved');
    expect(evolved.length).toBe(1);
    expect(evolved[0].named, 'поколение везёт четыре буфера популяции плюс два буфера итогов').toBe(6);
    expect(evolved[0].attached, 'поколение уехало переносом, у диспетчера его буферов больше нет').toBe(0);
  });

  it('шаг волны несёт ticks и actions вызывающего, а не свои', async () => {
    // Оба поля полезной нагрузки `stepWave` §17.7 не проверял никто: весь цикл дня зовёт
    // `stepWave(1, [])`, и клиент, зашивший единицу, или диспетчер, шагающий один тик вместо
    // присланных трёх, прошли бы набор целиком. `ticks` — это скорости ×2 и ×3 (§17.7), `actions` —
    // единственное, что игрок делает внутри волны в фазе 0 (§6.3, D190).
    const client = connected();
    // Фикстура обязана кончаться на кратном трём тике. Условие продолжения §8.17 проверяется МЕЖДУ
    // сообщениями, а не внутри шага: волна, кончившаяся посреди тройки, доиграла бы ещё тик-другой
    // вхолостую, и `state.tick` внутри `hashState` увёл бы хэш. Это свойство протокола, а не теста,
    // и здесь оно объявлено, чтобы красная строка называла причину.
    //
    // Длина волны фикстуры — следствие темпа выпуска и физики движения: `testSpec()` кончалась на
    // 456-м тике; после D310 — на 448-м (тело на последнем повороте идёт к ядру от оси столбца 20, а
    // не от его кромки), и выпуск всех групп сдвигали на два тика вручную. Потолок интервала D332
    // растянул расписание групп, и ручной сдвиг пришлось бы подбирать при каждой такой правке заново,
    // поэтому он вычисляется: наименьший сдвиг выпуска всех групп, при котором волна кончается на
    // кратном трём тике. Волна та же — сдвинут только момент старта.
    const base = testSpec();
    const shifted = (by: number): WaveSpec => ({
      ...base,
      groups: base.groups.map((g) => ({ ...g, delayTicks: g.delayTicks + by })),
    });
    let shift = 0;
    while (
      shift < TRIPLE_SPEED &&
      simulateWave(content, protoLayout(content, biome), shifted(shift), SEED).ticks % TRIPLE_SPEED !== 0
    ) {
      shift++;
    }
    const spec = shifted(shift);
    const runner = simulateWave(content, protoLayout(content, biome), spec, SEED);
    expect(runner.ticks % TRIPLE_SPEED, 'волна фикстуры кончается на тике, кратном трём').toBe(0);

    const fast = await playWave(client, SEED, TRIPLE_SPEED, [], undefined, spec);
    expect(fast.steps, 'втрое больше тиков на шаг — втрое меньше шагов').toBe(runner.ticks / TRIPLE_SPEED);
    expect(fast.result.ticks).toBe(runner.ticks);
    expect(fast.result.hash, 'скорость волну не меняет: тот же сид — тот же хэш').toBe(runner.hash);
    expect(Array.from(fast.result.events)).toEqual(Array.from(runner.events));

    // Действия: смена приоритета башни на нулевом тике. Код приоритета лежит в колонке башни (D176)
    // и входит в `hashState`, поэтому дошедшее действие видно по хэшу — а сторона, подменившая
    // список пустым, даст хэш волны БЕЗ действий, тот самый `runner.hash` выше.
    const actions: Action[] = [{ t: 0, type: 'priority', slot: 0, mode: 'last' }];
    const expected = simulateWave(content, protoLayout(content, biome), testSpec(), SEED, actions);
    expect(expected.hash, 'фикстура обязана разводить волну с действием и без него').not.toBe(runner.hash);

    const played = await playWave(client, SEED, 1, actions);
    expect(played.result.hash, 'действие вызывающего дошло до волны').toBe(expected.hash);
    expect(Array.from(played.result.events)).toEqual(Array.from(expected.events));
  });

  it('журнал волны целиком помещается в одну ёмкость буфера', async () => {
    // Асимметрия политик переполнения. `simulateWave` пишет волну в ОДИН буфер, и записи сверх
    // ёмкости `pushEvent` детерминированно отбрасывает; лок-степ отсоединяет журнал на каждом шаге,
    // `eventCount` обнуляется, и переполнения у него не наступает вовсе. Пока волна целиком
    // помещается в одну ёмкость, оба пути дают один поток; на первой же переполнившей волне
    // побайтовое равенство D129 разойдётся молча, и сверка T-0.5.8 покраснеет непонятно отчего.
    // Ёмкость здесь не пересчитывается по формуле, а читается у ядра: копия формулы сторожила бы
    // саму себя.
    const capacityWords = startWave(content, protoLayout(content, biome), testSpec(), SEED).events.length;
    const runner = simulateWave(content, protoLayout(content, biome), testSpec(), SEED);
    expect(runner.events.length, 'пустой журнал сделал бы проверку бессодержательной').toBeGreaterThan(0);
    expect(runner.events.length, 'волна фазы 0 укладывается в одну ёмкость журнала').toBeLessThanOrEqual(capacityWords);

    // И то же самое с другого конца: журнал, собранный лок-степом из кусков, той же длины. Разойдись
    // длины — отброшенные записи были бы ровно у раннера.
    const { result } = await playWave(connected(), SEED);
    expect(result.events.length).toBe(runner.events.length);
  });

  it('перенос HP ядра доезжает до волны и виден в её хэше', async () => {
    // D260 объявил канал переноса остатка, а исполняет его автомат забега (T-0.6.4): до неё
    // диспетчер отвергал поле, теперь — проводит насквозь в `startWave` ядра. Наблюдается хэш конца
    // волны: `coreHp` входит в потиковый `hashState` (§17.4), поэтому волна, начатая с остатка,
    // обязана отличаться от волны, начатой с полного HP, — и ничем, кроме него.
    const full = await playWave(connected(), SEED);
    const carried = await playWave(connected(), SEED, 1, [], CARRIED_CORE_HP);
    const explicitFull = await playWave(connected(), SEED, 1, [], content.tuning.run.coreHp);

    expect(CARRIED_CORE_HP, 'остаток положителен: ноль был бы неотличим от отсутствия поля').toBeGreaterThan(0);
    expect(carried.result.hash, 'перенесённый остаток меняет волну — иначе поле выброшено молча').not.toBe(
      full.result.hash,
    );
    expect(explicitFull.result.hash, 'умолчание — ровно tuning.run.coreHp и ничто другое').toBe(full.result.hash);
    expect(carried.result.ticks, 'волна та же самая: отличается только HP ядра на входе').toBe(full.result.ticks);
    expect(carried.result.coreDamage, 'и урон ядру тот же — клампится только coreHp (D97)').toBe(
      full.result.coreDamage,
    );
  });

  it('второе поколение при незакрытом первом клиент отвергает', async () => {
    // Без охраны второй `evolve` затирает поле ожидания: промись первого поколения не разрешается и
    // не отклоняется НИКОГДА — главный поток виснет, — а `msPerRun` считается по чужому поколению.
    // В Worker при этом уезжает второе сообщение, и поток `rng.evo` идёт вторым проходом того же
    // поколения (§17.3): при том же сиде получилась бы другая популяция.
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);

    const first = client.evolve(testRequest(testPopulation()), () => undefined);
    expect(() => client.evolve(testRequest(testPopulation(), NEXT_GENERATION), () => undefined)).toThrow(
      /поколение уже считается/,
    );
    await worker.wait(2);
    expect(worker.received.filter((msg) => msg.type === 'evolve').length, 'в Worker ушло одно сообщение').toBe(1);

    // Зеркало: закрытое поколение открывает дорогу следующему — иначе охрана запирала бы забег после
    // первого же поколения.
    worker.reply(fakeEvolved());
    await first;
    const second = client.evolve(testRequest(testPopulation(), NEXT_GENERATION), () => undefined);
    await worker.wait(3);
    expect(worker.received.filter((msg) => msg.type === 'evolve').length).toBe(2);

    client.abort();
    await expect(second, 'висящее поколение падает вместе с прерыванием').rejects.toThrow(/прервана/);
  });

  it('второй шаг волны при неотвеченном первом клиент отвергает', async () => {
    // Лок-степ шагает по одному шагу — это контракт карточки. Кадровый цикл T-0.6.4 зовёт `advance`
    // из тикера, и один пропущенный `await` дал бы два шага в полёте: промись первого теряется
    // навсегда, а журналы двух тиков приходят в `Playback` в порядке ОТВЕТОВ, а не тиков.
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const finished = client.finish();

    const step = client.stepWave(1, []);
    expect(() => client.stepWave(1, [])).toThrow(/лок-степ шагает по одному шагу/);
    await worker.wait(3);
    expect(worker.received.filter((msg) => msg.type === 'stepWave').length, 'в Worker ушёл один шаг').toBe(1);

    // Зеркало: отвеченный шаг открывает дорогу следующему, и журнал уезжает обратно между ними.
    worker.reply({
      type: 'events',
      events: new Int32Array(EVENT_STRIDE * FAKE_RECORDS),
      count: FAKE_RECORDS,
      facts: new Int32Array(0),
    });
    await step;
    const next = client.stepWave(1, []);
    await worker.wait(5);
    expect(worker.received.map((msg) => msg.type)).toEqual([
      'init',
      'startWave',
      'stepWave',
      'eventsReturn',
      'stepWave',
    ]);

    client.abort();
    await expect(next, 'висящий шаг падает вместе с прерыванием').rejects.toThrow(/прервана/);
    await expect(finished, 'и волна вместе с ним').rejects.toThrow(/прервана/);
  });

  it('ход оценки доходит до обработчика вызывающего', async () => {
    // Строка `progress { done, total }` §17.7 объявлена, `onProgress` стоит в подписи `evolve`, а
    // путь «сообщение → обработчик» до сих пор держался только тем, что слать `progress` некому:
    // блокирующий шаг поколения не уступает нигде. Живые сообщения приносит T-0.6.3 (срезы по 4 мс),
    // и клиент, выбрасывающий их молча, сдаст ту карточку на мёртвой полосе загрузки.
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);

    const seen: number[][] = [];
    const pending = client.evolve(testRequest(testPopulation()), (done, total) => seen.push([done, total]));
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await worker.wait(2);

    worker.reply({ type: 'progress', done: PROGRESS_DONE, total: PROGRESS_TOTAL });
    await delivered(() => seen.length > 0);
    expect(seen, 'ход оценки доходит парой «сделано / всего»').toEqual([[PROGRESS_DONE, PROGRESS_TOTAL]]);
    expect(settled, 'ход оценки поколения не закрывает').toBe(false);

    // Закрывает поколение только `evolved`, и обработчик хода после него больше не зовётся.
    worker.reply(fakeEvolved());
    await pending;
    expect(seen.length).toBe(1);
  });

  it('msPerRun считается как wallMs на прогон', () => {
    // §8.12 дословно: `msPerRun = wallMs / runs`, ступень деградации выбирается по нему (T-1.17).
    expect(measureMsPerRun(2500, 256)).toBe(2500 / 256);
    expect(measureMsPerRun(0, 96)).toBe(0);
    expect(() => measureMsPerRun(1000, 0)).toThrow();
  });

  it('сбой разбора роняет ожидания и объявляется наблюдателю, а не уходит в никуда', async () => {
    // `onmessage` зовёт среда, и его исключение не ловит никто. Диспетчер на другом конце канала
    // устроен наоборот: он превращает свой сбой в сообщение `error` §17.7. У клиента этой
    // симметрии не было — бросок разбора оставлял бы промиси волны и поколения висеть навсегда,
    // а забег стоять в фазе, из которой его никто не выпустит.
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    const seen: string[] = [];
    client.onError((message) => seen.push(message));
    client.init(raw, content.contentHash);

    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const stepping = client.stepWave(1, []).then(
      () => 'закрыт',
      (failure: unknown) => (failure instanceof Error ? failure.message : String(failure)),
    );
    await worker.wait(2);

    // Итог волны, чей хвост НЕ кончается записью `WAVE_END`: разбор бросает, потому что конец
    // волны пишет ядро (D251), и клиент отказывается склеивать журнал из такого хвоста.
    // Отправка мимо `worker.reply`: `transfers` собрал бы буферы настоящего итога, а здесь важен
    // ровно испорченный хвост — и он до этих буферов не доходит.
    channel.port2.postMessage({ type: 'waveResult', result: { events: new Int32Array(EVENT_STRIDE) } });

    const outcome = await stepping;
    expect(outcome, 'ожидание шага отклонено, а не брошено висеть').not.toBe('закрыт');
    expect(seen.length, 'сбой разбора объявлен наблюдателю').toBe(1);
    expect(seen[0]).toMatch(/receive:/);
    // Утверждения выше — не весь тест. Сбой роняет ДВЕ промиси: шаг, который здесь ждут, и итог
    // волны, за которым до `finish()` не пришёл ещё никто. У второй обработчика нет, и её отказ
    // среда объявляет `unhandledrejection`: vitest считает его ошибкой прогона, поэтому этот
    // случай — единственный сторож пустого `catch` в `startWave`. Снимите там строку — файл
    // останется зелёным по тестам и красным по «Unhandled Rejection».
  });

  it('Шаг волны разрешается только своим ответом, а не любым пришедшим сообщением', async () => {
    const channel = new MessageChannel();
    const worker = fakeWorker(channel.port2);
    const client = createClient(channel.port1);
    client.init(raw, content.contentHash);

    // Поколение в полёте нужно, чтобы `progress` и `evolved` были законными сообщениями канала:
    // проверяется не отказ от чужого сообщения, а то, что чужой ответ не закрывает ожидание шага.
    const evolving = client.evolve(testRequest(testPopulation()), () => undefined);
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    let stepped = false;
    const stepping = client.stepWave(1, []).then(() => {
      stepped = true;
    });

    await worker.wait(3);
    worker.reply({ type: 'progress', done: PROGRESS_DONE, total: PROGRESS_TOTAL });
    worker.reply(fakeEvolved());
    await evolving;

    // Ход поколения и его итог прошли насквозь, а шаг волны всё ещё ждёт своего ответа.
    expect(stepped, 'чужое сообщение закрыло ожидание шага').toBe(false);

    worker.reply({ type: 'events', events: new Int32Array(0), count: 0, facts: new Int32Array(0) });
    await stepping;
    expect(stepped).toBe(true);
  });

  it('Второй шаг без возврата буфера журнала отвечает отказом, а не молчанием', async () => {
    const channel = new MessageChannel();
    attachDispatcher(channel.port2);
    const answers: FromWorker[] = [];
    channel.port1.onmessage = (event: MessageEvent): void => {
      answers.push(event.data as FromWorker);
    };
    channel.port1.start();

    const post = (msg: ToWorker): void => {
      channel.port1.postMessage(msg, transfers(msg) as Transferable[]);
    };
    post({ type: 'init', content: raw, contentHash: content.contentHash });
    post({ type: 'startWave', layout: protoLayout(content, biome), waveSpec: testSpec(), seed: SEED });
    // Два шага подряд БЕЗ `eventsReturn` между ними: первый уносит буфер переносом, второму
    // подменить нечем (D118). Ветка отказа достижима только так — клиент возвращает буфер сам и
    // синхронно, поэтому на живой связке `spare` никогда не пуст.
    post({ type: 'stepWave', ticks: 1, actions: [] });
    post({ type: 'stepWave', ticks: 1, actions: [] });
    await settleChannel();

    const failure = answers.find((msg): msg is ErrorMsg => msg.type === 'error');
    expect(failure, 'диспетчер промолчал вместо отказа').toBeDefined();
    expect(failure?.code).toBe('stepWave');
    expect(failure?.message).toMatch(/eventsReturn/);
  });

  it('Волна без групп не начинается и отвечает отказом, а не тишиной', async () => {
    const channel = new MessageChannel();
    attachDispatcher(channel.port2);
    const answers: FromWorker[] = [];
    channel.port1.onmessage = (event: MessageEvent): void => {
      answers.push(event.data as FromWorker);
    };
    channel.port1.start();

    const post = (msg: ToWorker): void => {
      channel.port1.postMessage(msg, transfers(msg) as Transferable[]);
    };
    post({ type: 'init', content: raw, contentHash: content.contentHash });
    // Условие §8.17 закрыто уже на нулевом тике: `alive` и `pendingGroups` нули. Итогом такая волна
    // не станет — ядро отказывается сводить телеметрию пустого списка групп, — но ответить обязана:
    // без этого клиент ждал бы `waveResult`, которого никто не пошлёт.
    const empty: WaveSpec = { wave: 1, biomassBudget: 0, groups: [], fallback: false };
    post({ type: 'startWave', layout: protoLayout(content, biome), waveSpec: empty, seed: SEED });
    await settleChannel();

    const failure = answers.find((msg): msg is ErrorMsg => msg.type === 'error');
    expect(failure, 'пустая волна осталась без единого ответа').toBeDefined();
    expect(failure?.code).toBe('startWave');
  });
});

/**
 * Конец канала Worker-а, который умирает вне протокола: скрипт не загрузился, упал при вычислении
 * модуля или его убила среда. Сообщения уходят и пропадают, ответа нет, а среда объявляет событие
 * `error` у самого `Worker` — сообщение `error` §17.7 шлёт диспетчер, а его в этом случае нет вовсе.
 *
 * Буферы уходят НАСТОЯЩИМ переносом в порт, который никто не слушает: так видно, что повторить
 * отправку тех же буферов после смерти нечем — они отсоединены у отправителя.
 */
function dyingWorker(): {
  endpoint: MessageEndpoint;
  sent: ToWorker[];
  die(): void;
  answer(msg: FromWorker): void;
} {
  const sink = new MessageChannel();
  const sent: ToWorker[] = [];
  const endpoint: MessageEndpoint = {
    postMessage(message: unknown, transfer?: Transferable[]): void {
      sent.push(message as ToWorker);
      sink.port1.postMessage(message, transfer ?? []);
    },
    onmessage: null,
    onerror: null,
  };
  return {
    endpoint,
    sent,
    die(): void {
      // Провал загрузки скрипта приходит событием без `message`: ровно такой случай и проверяется.
      endpoint.onerror?.(new Event('error') as ErrorEvent);
    },
    answer(msg: FromWorker): void {
      endpoint.onmessage?.(new MessageEvent('message', { data: msg }));
    },
  };
}

/** Запасной клиент — связка с настоящим диспетчером, как у fallback T-0.6.3, только без срезов. */
function spareClient(): CoreClient {
  const channel = new MessageChannel();
  attachDispatcher(channel.port2);
  return createClient(channel.port1);
}

describe('R14 · Worker, упавший вне протокола', () => {
  it('роняет ожидания, объявляет сбой и больше не принимает работу', async () => {
    // Без этого забег висел навсегда: Worker не загрузился, игрок нажал «Готов», шаг волны ушёл в
    // никуда, и ни ответа, ни отказа не пришло — таймер 0:00, «Готов» заперт, `errors` пуст.
    const worker = dyingWorker();
    const client = createClient(worker.endpoint);
    const seen: string[] = [];
    client.onError((message) => seen.push(message));
    client.init(raw, content.contentHash);
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const finished = client.finish();
    const stepping = client.stepWave(1, []);

    worker.die();
    await expect(stepping, 'шаг, ушедший мёртвому Worker-у, отклонён').rejects.toThrow(/worker/);
    await expect(finished, 'и волна вместе с ним').rejects.toThrow(/worker/);
    expect(seen, 'сбой объявлен наблюдателю ровно один раз').toHaveLength(1);

    // Мёртвому Worker-у работа больше не уходит: новое ожидание повисло бы так же навсегда.
    const before = worker.sent.length;
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    await expect(client.stepWave(1, [])).rejects.toThrow(/worker/);
    await expect(client.finish()).rejects.toThrow(/worker/);
    await expect(client.evolve(testRequest(testPopulation()), () => undefined)).rejects.toThrow(/worker/);
    expect(worker.sent.length, 'мёртвому Worker-у ничего не отправлено').toBe(before);
  });

  it('Worker, не ответивший ни разу, подменяется срезами, и волна доигрывается тем же хэшем', async () => {
    // R14: «Worker недоступен или падает» → fallback, детекция — ошибки инициализации. Не ответив ни
    // разу, Worker не продвинул волну ни на тик, поэтому повторить `init` и `startWave` на запасном
    // клиенте безопасно: хэш обязан совпасть с волной, сыгранной без всякого сбоя.
    const { result: reference } = await playWave(connected(), SEED);

    const worker = dyingWorker();
    let switched = 0;
    const client = withFailover(createClient(worker.endpoint), spareClient, () => {
      switched++;
    });
    const seen: string[] = [];
    client.onError((message) => seen.push(message));
    client.init(raw, content.contentHash);
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const finished = client.finish();
    let ended = false;
    void finished.then(() => {
      ended = true;
    });
    const first = client.stepWave(1, []);
    worker.die();
    await first;
    while (!ended) await client.stepWave(1, []);
    const result = await finished;

    expect(switched, 'подмена случилась ровно один раз').toBe(1);
    expect(seen, 'сбой Worker-а виден и после подмены').toHaveLength(1);
    expect(result.hash).toBe(reference.hash);
    expect(Array.from(result.events)).toEqual(Array.from(reference.events));
  });

  it('поколение, отправленное Worker-у, который так и не ответил, досчитывает запасной клиент', async () => {
    // Популяция уехала переносом и у отправителя отсоединена, поэтому повторить можно только копию,
    // снятую до отправки. Эталон — прямой вызов ядра на своей копии.
    const worker = dyingWorker();
    const client = withFailover(createClient(worker.endpoint), spareClient, () => undefined);
    client.init(raw, content.contentHash);
    const pending = client.evolve(testRequest(testPopulation()), () => undefined);
    worker.die();
    const result = await pending;

    const direct = stepGenerationAt(testPopulation(), null, GENERATION);
    expect(Array.from(result.population.genomes)).toEqual(Array.from(direct.population.genomes));
    expect(result.waveSpec.wave).toBe(direct.waveSpec.wave);
  });

  it('Worker, который уже отвечал, не подменяется: сбой посреди волны остаётся сбоем (D269)', async () => {
    // Ответивший Worker уже продвинул волну, и повторить её с середины нечем. Автомат забега
    // заканчивает такой забег поражением (D269) — подмена здесь молча переиграла бы волну заново.
    const worker = dyingWorker();
    let switched = 0;
    const client = withFailover(createClient(worker.endpoint), spareClient, () => {
      switched++;
    });
    client.init(raw, content.contentHash);
    client.startWave(protoLayout(content, biome), testSpec(), SEED);
    const finished = client.finish();
    const first = client.stepWave(1, []);
    worker.answer({ type: 'events', events: new Int32Array(0), count: 0, facts: new Int32Array(0) });
    await first;

    const second = client.stepWave(1, []);
    worker.die();
    await expect(second).rejects.toThrow(/worker/);
    await expect(finished).rejects.toThrow(/worker/);
    expect(switched).toBe(0);
  });
});
