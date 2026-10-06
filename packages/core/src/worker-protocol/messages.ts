/**
 * Протокол Web Worker: сообщения обоих направлений и правило `transfer` (канон C13, GDD §17.7).
 *
 * Единственное место, где объявлена таблица §17.7. Объявлена она в ядре, а не в `apps/game`, по той
 * же причине, по которой в ядре живёт конец волны (D251): форму сообщения читают ОБЕ стороны, и две
 * копии объявления разъехались бы на первом дописанном поле — молча, потому что `postMessage`
 * принимает что угодно.
 *
 * **Состав сообщений — D264.** Worker остаётся чистой функцией от сообщения плюс контент из `init`,
 * а владельцем состояния забега остаётся главный поток: оттуда его берёт снапшот реплея. Поэтому
 * `evolve` везёт конвейер поколения целиком (`prevCentroids`, `difficulty`, `evalBudget`,
 * `masterSeed`, `generation`, `diversity`), а `evolved` обязательно возвращает `centroids` и
 * `diversity` — без первого рушится стабильность id ниш (D209), без второго мягкое давление §8.10
 * теряется между поколениями. Поток `rng.evo` не передаётся никогда: он выводится в Worker как
 * `stream(masterSeed, 'evo', generation)` (§17.3).
 *
 * **DOM здесь нет и быть не может.** `Transferable` и `MessagePort` объявлены только в
 * `lib.dom.d.ts`, а у ядра `lib: ["ES2022"]` и `types: []` — проба даёт `TS2304`. Поэтому
 * `transfers` отдаёт `ArrayBufferLike[]`: на стороне приложения, где DOM есть, `ArrayBuffer`
 * структурно подходит под `Transferable`, и второй список переноса заводить не нужно.
 */

import type { DifficultyId, RawContentFiles } from '../content/index';
import type { DiversityState } from '../evolve/diversity';
import type { EvalBudget } from '../evolve/evaluate';
import type { MutationBudget, Population } from '../evolve/population';
import type { Arsenal } from '../explain/attribution';
import type { Action } from '../sim/actions';
import type { Layout } from '../sim/layout';
import type { WaveResult } from '../sim/simulate';
import type { MutationCard, WaveSpec } from '../sim/wave-spec';

/**
 * `init` (main → W): контент и его хэш.
 *
 * Контент едет ЧИТАННЫМИ ФАЙЛАМИ, а не собранным `ContentIndex`: индекс несёт производные загрузки
 * — базовое поле расстояния на каждый биом (D77) и таблицы генов, — и клонировать их через
 * `postMessage` дороже, чем пересобрать `loadContent` один раз на запуск Worker. Хэш при этом едет
 * отдельным полем, как объявляет §17.7: Worker берёт его готовым и сам не считает (C13).
 */
export interface InitMsg {
  type: 'init';
  content: RawContentFiles;
  contentHash: string;
}

/** `evolve` (main → evo): вход конвейера поколения целиком (D264, §8.2). */
export interface EvolveMsg {
  type: 'evolve';
  /** Текущая расстановка игрока — против неё идёт оценка (§8.6). */
  layout: Layout;
  /** Открытое и поставленное: из него шаг 4 считает подсказки ответа (D114). */
  arsenal: Arsenal;
  /** Популяция поколения `g`; уезжает переносом четырёх буферов. */
  population: Population;
  /** Центроиды прошлого поколения по стабильным id или `null` на первом (D209). */
  prevCentroids: Int32Array | null;
  /** ЗАВЕРШЁННАЯ волна `w`; целевая — `w + 1` (D202). */
  wave: number;
  /** Бюджет мутаций — он же ползунок сложности (§8.8). */
  budget: MutationBudget;
  /** Сложность забега: скрытого умолчания внутри ядра нет (D213). */
  difficulty: DifficultyId;
  /** Ступень деградации целиком — сиды, число прогонов и `only` (D93, D264). */
  evalBudget: EvalBudget;
  /** Мастер-сид забега: из него Worker выводит `rng.evo` (§17.3). */
  masterSeed: number;
  /** Номер поколения; обязан совпадать с `population.generation`. */
  generation: number;
  /** Память забега о разнообразии: уезжает копией и возвращается в `evolved` (D264). */
  diversity: DiversityState;
  /** Дедлайн эволюции от входа в `report`, мс (`tuning.worker.deadlineMs`, §8.12). */
  deadlineMs: number;
}

/** `progress` (evo → main): сколько прогонов оценки позади (§17.7). */
export interface ProgressMsg {
  type: 'progress';
  done: number;
  total: number;
}

/** `evolved` (evo → main): итог поколения (D264). */
export interface EvolvedMsg {
  type: 'evolved';
  /** Популяция следующего поколения; уезжает переносом четырёх буферов. */
  population: Population;
  /** Центроиды ниш по стабильным id — вход `prevCentroids` следующего поколения (D209). */
  centroids: Int32Array;
  /** Память забега о разнообразии, обновлённая поколением (D264). */
  diversity: DiversityState;
  /** По слову на слот: 0–15 элита, 16–63 равны `−1`. Собирает `packFitness`. */
  fitnessValues: Int32Array;
  /** Записи `GroupTelemetry` плоско, в порядке полей C6. Собирает `packTelemetry` (D216). */
  telemetry: Int32Array;
  /** Три карты мутаций поколения (§8.14, D227). */
  cards: MutationCard[];
  /** Состав целевой волны `w + 1` — шестой шаг конвейера (§8.2). */
  waveSpec: WaveSpec;
  /**
   * Замер и меры разнообразия. Объявлены все четыре поля сразу, как объявляет §17.7, но в фазе 0
   * заполнены только два: `simsPerSec` и `msPerRun` меряет обёртка Worker (§17.2 запрещает
   * `performance` в ядре), а `H` и `H_pheno` пишет T-0.8.3 — до неё они нули.
   */
  stats: { simsPerSec: number; msPerRun: number; H: number; H_pheno: number };
}

/** `startWave` (main → sim): начало боевой волны в лок-степе. */
export interface StartWaveMsg {
  type: 'startWave';
  layout: Layout;
  waveSpec: WaveSpec;
  seed: number;
  /**
   * Перенесённый остаток HP ядра при `run.coreHpRestore = false` (D260). Поле необязательное, и
   * владелец остатка — автомат забега главного потока: без него `startWave` берёт полное
   * `tuning.run.coreHp`.
   */
  coreHp?: number;
}

/** `stepWave` (main → sim): шагнуть волну. `ticks` — 1–3 (×1, ×2, ×3 после победы). */
export interface StepWaveMsg {
  type: 'stepWave';
  ticks: 1 | 2 | 3;
  actions: Action[];
}

/**
 * `events` (sim → main): журнал за прошедшие тики, 20 Гц.
 *
 * Буфер уезжает переносом целиком — значимы первые `count × EVENT_STRIDE` слов (D264, §17.5).
 * Режет буфер до значимой части та сторона, которая его читает, а не отправитель: копия среза в
 * тике была бы аллокацией (§17.2).
 */
export interface EventsMsg {
  type: 'events';
  events: Int32Array;
  /** Число ЗАПИСЕЙ (не слов) — то же `eventCount` §17.5. */
  count: number;
  /**
   * Факты HP существ за те же тики (D325): записи по шесть слов `[tick, kind, id, a, b, c]` — появление
   * с запасом HP, фактически снятое ударом и горением, прочая смена HP. Снимает их диспетчер с
   * состояния между тиками; в журнал они не входят, хэш и реплеи их не знают.
   */
  facts: Int32Array;
}

/** `eventsReturn` (main → sim): свободный буфер возвращается владельцу пары — диспетчеру (D118, D266). */
export interface EventsReturnMsg {
  type: 'eventsReturn';
  events: Int32Array;
}

/** `simulate` (main → W): прогнать волну целиком — реплеи и лаборатория. */
export interface SimulateMsg {
  type: 'simulate';
  layout: Layout;
  waveSpec: WaveSpec;
  seed: number;
  actions: Action[];
}

/**
 * `waveResult` (W → main): итог волны целиком.
 *
 * Итог лежит одним полем, а не расплющен по сообщению: `WaveResult` объявлен каноном C6 дословно, и
 * второе его перечисление здесь разошлось бы с первым на дописанном поле (`anomalyFlags`, T-0.9.1).
 */
export interface WaveResultMsg {
  type: 'waveResult';
  result: WaveResult;
  /** Факты HP последнего шага боевой волны (D325); у `simulate` их нет. */
  facts?: Int32Array;
}

/** `lab` (main → evo): прогнать поколения без игрока — поток `generation` (T-0.10.6). */
export interface LabMsg {
  type: 'lab';
  generations: number;
  layout: Layout;
}

/** `abort` (main → W): прекратить текущую работу. Полей нет (§17.7). */
export interface AbortMsg {
  type: 'abort';
}

/** `error` (W → main): сбой Worker — триггер fallback (§17.7, T-0.6.3). */
export interface ErrorMsg {
  type: 'error';
  code: string;
  message: string;
}

/** Всё, что главный поток шлёт в Worker (§17.7, направления «main → W», «main → evo», «main → sim»). */
export type ToWorker =
  | InitMsg
  | EvolveMsg
  | StartWaveMsg
  | StepWaveMsg
  | EventsReturnMsg
  | SimulateMsg
  | LabMsg
  | AbortMsg;

/** Всё, что Worker шлёт главному потоку (§17.7, направления «evo → main», «sim → main», «W → main»). */
export type FromWorker = ProgressMsg | EvolvedMsg | EventsMsg | WaveResultMsg | ErrorMsg;

/**
 * Буферы сообщения — колонка `transfer` §17.7 и единственный её источник (D264).
 *
 * Зовётся перед каждым `postMessage`: `worker.postMessage(msg, transfers(msg))`. Перечисляет она
 * БУФЕРЫ, а не поля, и это не формальность — у `population` полей одно, а буферов четыре, и три
 * забытых уехали бы копией.
 *
 * Список закрыт таблицей, а не выведен обходом полей: обход отправил бы переносом всё, что похоже на
 * типизированный массив, — в том числе `prevCentroids`, который главный поток обязан сохранить у
 * себя, и `centroids`, который ему же нужен следующим поколением. Отсоединение такого буфера не
 * бросает исключения: он просто становится пустым (D266), и ошибка всплыла бы разметкой ниш через
 * поколение.
 *
 * @returns буферы в порядке колонки `transfer`; у сообщений без переноса — пустой список
 */
export function transfers(msg: ToWorker | FromWorker): ArrayBufferLike[] {
  switch (msg.type) {
    case 'evolve':
      return populationBuffers(msg.population);
    case 'evolved':
      return [...populationBuffers(msg.population), msg.fitnessValues.buffer, msg.telemetry.buffer];
    case 'events':
      return [msg.events.buffer, msg.facts.buffer];
    case 'eventsReturn':
      return [msg.events.buffer];
    case 'waveResult':
      return [
        msg.result.deathHeat.buffer,
        msg.result.leakHeat.buffer,
        msg.result.events.buffer,
        ...(msg.facts === undefined ? [] : [msg.facts.buffer]),
      ];
    default:
      return [];
  }
}

/**
 * Четыре буфера `Population` в порядке объявления C6: геномы, ниши, журнал родителей, журнал
 * мутировавших генов.
 *
 * Порядок объявлен здесь один раз на оба сообщения (`evolve` и `evolved`): две копии перечня
 * разошлись бы ровно тогда, когда в `Population` допишут поле.
 */
function populationBuffers(population: Population): ArrayBufferLike[] {
  return [
    population.genomes.buffer,
    population.niches.buffer,
    population.parentIndex.buffer,
    population.mutatedGenes.buffer,
  ];
}
