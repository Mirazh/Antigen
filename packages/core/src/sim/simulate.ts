/**
 * `simulateWave` — обёртка над `startWave`/`stepWave` (GDD §8.17) и `WaveResult` (§17.5, C6).
 *
 * Её зовут все: оценка популяции дня 3 (`evaluate` — 256 прогонов на поколение), лаборатория и
 * реплеи дня 10, сообщение `simulate` дня 6, боты дня 8. В бою представление вместо неё крутит
 * `stepWave` лок-степом 20 Гц (T-0.5.5) и подаёт действия игрока на их тике — тело здесь и есть
 * тот же цикл, поэтому оба пути обязаны давать один `hashWaveEnd`.
 *
 * **Хэш конца волны.** `WaveResult.hash` — это `hashWaveEnd` (D107), а не потиковый `hashState`:
 * счётчики волны и очередь спавна в узкий хэш не входят (D101), и тест «два прогона — один хэш» им
 * обманывается. Тип — `string` из 16 hex (D164, §17.4): 64 бита в `number` не помещаются. Имя поля
 * различается только здесь (`hash`, имя §17.5), во всех остальных структурах фазы 0 та же величина
 * зовётся `hashWaveEnd` (T-0.5.5 `WaveOutcome`, T-0.8.4 `BotRunResult`, чекпоинт реплея §17.6).
 *
 * **Волна не обрывается при нуле HP ядра** (D97): она доигрывается до конца, `coreHp` клампится в
 * ноль на шаге утечки. Обрыв сделал бы длину волны зависимой от урона и сломал сравнение прогонов.
 *
 * **Что замерзает с этой карточки** (после дня 10 — золотые фикстуры, T-0.10.3): условие цикла
 * §8.17 дословно, момент чтения `survived` (после цикла), состав и порядок полей `WaveResult`,
 * запись `WAVE_END` (её поля и то, что пишет её один-единственный слой). Каждое место закреплено
 * тестом в `packages/core/test/sim.test.ts` и `packages/core/test/determinism.test.ts`.
 *
 * **T-0.5.5 вынесла хвост волны в `finishWave`** (D251): хэш, запись `WAVE_END` и сборку
 * `WaveResult` зовёт и `simulateWave`, и лок-степ представления — иначе поток `events` у них
 * разошёлся бы последней записью, а критерий дня 5 требует побайтового равенства (D129).
 */

import { hashWaveEnd } from '../hash/fnv';
import type { Sfc32 } from '../rng/sfc32';
import { seedStream } from '../rng/sfc32';
import type { ContentIndex } from '../content/index';
import type { Action } from './actions';
import { EVENT_STRIDE, EventType, pushEvent } from './events';
import type { Layout } from './layout';
import type { SimState } from './state';
import { startWaveOnStream } from './state';
import { stepWave, waveOver } from './step';
import type { GroupTelemetry } from './telemetry';
import { collectTelemetry, sumTelemetry } from './telemetry';
import type { WaveSpec } from './wave-spec';

/** Промилле — единица всех долей ядра (§17.2). */
const PERMILLE = 1000;

/** Hex-цифр в одном 32-битном проходе FNV: первая половина строки 64-lite (§17.4). */
const HEX_PER_PASS = 8;

/**
 * Итог волны — объявление §17.5 и C6 дословно, в порядке объявления.
 *
 * Единицы счётчиков — D175, и одноимённые поля §8.17 в них расходятся: `leakedBiomass` и
 * `spawnedBiomass` — **биомасса** (`state.leakedBiomass`, `state.spawnedBiomass`), `killed` и
 * `leaked` — **штуки** (`state.killed`, `state.leakedCount`), `coreDamage` — HP ядра. Спутать
 * `leaked` с `leakedBiomass` значит подать в `waveIncome` (§11.2) штуки вместо биомассы.
 *
 * Три буфера — `deathHeat`, `leakHeat`, `events` — **копии**, а не виды на буферы `SimState`,
 * хотя §8.17 возвращает `state.deathHeat`. Причина не в стиле: `WaveResult` переживает состояние
 * волны, §17.7 отправляет ровно эти три буфера из Worker через `transfer` (то есть **отсоединяет**
 * их), а `bench` (T-0.2.7) и `evaluate` (T-0.3.4) гоняют сотни волн подряд. Вид на журнал ёмкостью
 * с потолок волны (≈3.7 МБ, решение дня 2 №23) вдобавок держал бы весь буфер живым ради заполненной
 * четверти. Телеметрия копируется по той же причине и уже это делает (`collectTelemetry`).
 *
 * Поле `anomalyFlags` дописывает день 9 (T-0.9.1) — и не кладёт его ни в хэш, ни в сериализацию
 * сообщения `waveResult` без пересмотра фикстур.
 */
export interface WaveResult {
  /** `hashWaveEnd` волны: 16 hex нижнего регистра (D107, D164, §17.4). */
  hash: string;
  /** Исполнено тиков: `state.tick` после цикла (D189 — после N тиков он равен N). */
  ticks: number;
  /** Утекло биомассы (D175). */
  leakedBiomass: number;
  /** Убито биомассы — числитель слагаемого убийств формулы дохода (§11.2, D12, D278). */
  killedBiomass: number;
  /** Выпущено биомассы (D175). */
  spawnedBiomass: number;
  /** Нанесено урона ядру, HP; клампа нет — клампится только `coreHp` (D97, D175). */
  coreDamage: number;
  /** Убито существ, штуки. */
  killed: number;
  /** Утекло существ, штуки (`state.leakedCount`, D175). */
  leaked: number;
  /** Живых на потолке: не убиты и не утекли (§4.2, §8.17). */
  survived: number;
  /** Смертей в клетке; индекс = клетка. */
  deathHeat: Int32Array;
  /** Утечек через клетку; индекс = клетка. */
  leakHeat: Int32Array;
  /** По записи на группу `WaveSpec.groups`, в порядке массива (C6). */
  telemetry: GroupTelemetry[];
  /** Сумма по группам — `sum(telemetry)` §8.17. */
  total: GroupTelemetry;
  /**
   * Хвост журнала после последнего `detachEvents`; при прогоне без отсоединений — волна целиком.
   * Записи по `EVENT_STRIDE` слов (D94). Полный журнал лок-степа собирается склейкой отправленных
   * кусков на приёмной стороне (D266).
   */
  events: Int32Array;
}

/**
 * Прогнать волну целиком и вернуть её итог — публичный вход §8.17.
 *
 * **Сигнатура — канон C6 и §8.17 дословно**, включая `seed: number`: сид волны приходит числом, а
 * поток из него собирается здесь (D174). Прогон на уже начатом потоке (оценка популяции, D207)
 * идёт через `simulateWaveOnStream` ниже, отдельным именем, а не расширением типа этого параметра:
 * объявление канона правится решением `D<n>` до кода, а не подписью в исходнике.
 *
 * @param content индекс контента (`Layout` хранит только id биома, поэтому он передаётся явно)
 * @param layout расстановка игрока
 * @param wave состав волны
 * @param seed сид волны (`rng.sim = sfc32(seed)` через `splitmix32`, D174)
 * @param actions действия игрока по тикам, отсортированные по возрастанию `t`
 * @param coreHp перенесённый остаток HP ядра или `undefined` — волна берёт полное `run.coreHp` (D276)
 */
export function simulateWave(
  content: ContentIndex,
  layout: Layout,
  wave: WaveSpec,
  seed: number,
  actions: Action[] = [],
  coreHp?: number,
): WaveResult {
  return simulateWaveOnStream(content, layout, wave, seedStream(seed), actions, coreHp);
}

/**
 * Та же волна на **готовом** потоке прогона (D207) — тело §8.17 дословно и единственное.
 *
 * Зачем отдельное имя: сценарий оценки разыгрывает входы групп на `rng.sim` и передаёт сюда тот же
 * генератор сдвинутым; второй генератор с тем же сидом не заводится, иначе симуляция переиграла бы
 * начало последовательности, уже потраченное на входы. Наружу пакета (`src/index.ts`) имя не
 * выводится: единственный вызывающий — `evaluate` внутри ядра.
 *
 * Цикл: `while (!waveOver(state))` — условие продолжения §8.17 одной функцией ядра (D267). Оно
 * проверяется **до** тика, а `state.tick` растёт в конце тика (D189), поэтому волна, дошедшая до
 * потолка, исполняет ровно `waveCapTicks` тиков и `ticks` равен потолку.
 *
 * **Действия** разбираются курсором §8.17: `while (cursor < actions.length && actions[cursor].t ===
 * state.tick)`. Курсор двигается только на точном равенстве, поэтому несортированный массив съел бы
 * весь хвост молча — и бой разошёлся бы с реплеем без единой ошибки (ровно то, от чего защищает
 * D190). Отсюда проверка сортированности перед циклом: она стоит один проход по массиву действий
 * (их единицы на волну) и делает расхождение видимым. Действия с `t`, до которого волна не дожила,
 * остаются неприменёнными — волна кончилась раньше, чем игрок успел бы их совершить.
 *
 * Буфер `due` один на всю волну (`length = 0` вместо нового массива): §17.2 запрещает аллокации в
 * тике, а `stepWave` фильтрует действия по `t` ещё раз и за пределы вызова ссылку не сохраняет.
 *
 * **Остаток HP ядра приходит сюда тем же необязательным аргументом, что и в `startWave`** (D276).
 * Поле входит в потиковый `hashState` (§17.4), поэтому вход у волны обязан быть один и тот же с
 * обеих сторон: бой начинает её через `startWave(..., coreHp)`, реплей и лаборатория — через этот
 * вызов, и без аргумента волна, начатая с остатка, воспроизводилась бы с полного значения. В фазе 0
 * расхождение невидимо (`run.coreHpRestore: true`), и ровно поэтому оно записано решением, а не
 * оставлено на день реплеев: ловится оно только сверкой хэшей, то есть уже после сохранения файла.
 *
 * @param rng поток прогона `rng.sim`, возможно уже сдвинутый розыгрышами входов (D207)
 * @param coreHp перенесённый остаток HP ядра или `undefined` — полное `run.coreHp` биома (D276)
 */
export function simulateWaveOnStream(
  content: ContentIndex,
  layout: Layout,
  wave: WaveSpec,
  rng: Sfc32,
  actions: Action[] = [],
  coreHp?: number,
): WaveResult {
  // Волна без групп: `alive = 0` и `pendingGroups = 0` уже на первом обороте, то есть ноль тиков,
  // журнал без `WAVE_START` (его пишет тик 0, решение дня 2 №28) и телеметрия без единой записи, у
  // которой неоткуда взять длины массивов (`sumTelemetry` роняет пустой список, решение №33).
  // Игровой такая волна не бывает — `composeWave` всегда даёт хотя бы одну группу, — а фаззингу дня
  // 9 внятная ошибка полезнее, чем результат, у которого нет ни начала волны, ни `total`.
  if (wave.groups.length === 0) throw new Error('simulateWave: волна без групп — журнал остался бы без WAVE_START');
  assertSortedByTick(actions);

  const state = startWaveOnStream(content, layout, wave, rng, coreHp);
  const due: Action[] = [];
  let cursor = 0;

  // Условие продолжения §8.17 живёт одной функцией ядра (D267): вторая его копия здесь разошлась бы
  // с первой молча — обе зелены на волне, которая кончается по `alive`, и обе слепы к потолку биома.
  while (!waveOver(state)) {
    due.length = 0;
    while (cursor < actions.length && actions[cursor].t === state.tick) due.push(actions[cursor++]);
    stepWave(state, due, 1);
  }

  return finishWave(state);
}

/**
 * Закрыть волну: посчитать `hashWaveEnd`, дописать в журнал `WAVE_END` и собрать `WaveResult`.
 *
 * **Единственный конец волны во всём проекте** (D251). До дня 5 эта работа стояла хвостом
 * `simulateWave`, и у лок-степа представления (T-0.5.5) выбора не было: либо отдать журнал без
 * последней записи, либо завести в `apps/game` вторую копию формулы утечки §12.5. Обе ветки ломают
 * критерий дня 5 — D129 требует не только совпадения хэшей раннера и представления, но и
 * **побайтового равенства потока `events`**, — причём ломают молча. Отсюда правило: кто бы ни крутил
 * тики (`simulateWave`, лок-степ главного потока, Worker дня 6, реплей дня 10), конец волны пишет
 * эта функция и только она. `leakPermille` и `hashHead` остаются приватными здесь же.
 *
 * Функция зовётся **после** того, как условие §8.17 закрылось, и ничего за вызывающего не решает:
 * сколько тиков исполнить — дело цикла, а не конца волны.
 *
 * Порядок внутри зафиксирован и наблюдаем: сначала `survived`, потом хэш, потом запись. «Выжившие»
 * читаются после цикла — шаг смертей и шаг утечки уменьшают `alive` внутри тика, поэтому
 * послетиковое значение и есть «живые на потолке: не убиты, не утекли» (§4.2); если волна кончилась
 * не по потолку, оно равно нулю по построению условия цикла. Запись `WAVE_END` в сам хэш не входит
 * (журнал не хэшируется ни `hashState`, ни `hashWaveEnd` — §17.4, D188), поэтому «сначала хэш,
 * потом запись» ничего не сдвигает и читается в единственно возможном направлении.
 *
 * Повторного вызова функция не стережёт: второй вызов допишет в журнал вторую запись `WAVE_END`.
 * Владение концом волны лежит на вызывающем — у `WaveLoop` (T-0.5.5) это `finish()`, который держит
 * уже посчитанный итог.
 *
 * @param state состояние волны, у которой условие продолжения §8.17 закрылось
 */
export function finishWave(state: SimState): WaveResult {
  const survived = state.alive;
  const hash = hashWaveEnd(state);

  // Поля записи — таблица §17.5: номер волны, 0, утечка в промилле, первые 8 hex `hashWaveEnd`.
  // Пишет её не тик, а конец волны (решение дня 2 №28): до конца волны хэша не существует, а
  // `startWave` в журнал не пишет вовсе.
  pushEvent(
    state,
    EventType.WAVE_END,
    state.spec.wave,
    0,
    leakPermille(state.leakedBiomass, state.spawnedBiomass),
    hashHead(hash),
  );

  const telemetry = collectTelemetry(state, state.spec.groups);
  return {
    hash,
    ticks: state.tick,
    leakedBiomass: state.leakedBiomass,
    killedBiomass: state.killedBiomass,
    spawnedBiomass: state.spawnedBiomass,
    coreDamage: state.coreDamage,
    killed: state.killed,
    leaked: state.leakedCount,
    survived,
    deathHeat: state.deathHeat.slice(),
    leakHeat: state.leakHeat.slice(),
    telemetry,
    total: sumTelemetry(telemetry),
    events: state.events.slice(0, state.eventCount * EVENT_STRIDE),
  };
}

/**
 * Утечка волны в промилле — §12.5 дословно: `leakedBiomass × 1000 / spawnedBiomass`, целочисленно
 * (§17.2). Та же величина зовётся `leak_permille(w)` в очках забега и `leakPermille` в метриках
 * дня 8 (§12, T-0.8.6), поэтому знаменатель — выпущенная биомасса, а не бюджет волны.
 *
 * Волна, не выпустившая никого, даёт ноль: делить на ноль нечего, а утечки при этом тоже нет.
 */
function leakPermille(leakedBiomass: number, spawnedBiomass: number): number {
  if (spawnedBiomass <= 0) return 0;
  return Math.trunc((leakedBiomass * PERMILLE) / spawnedBiomass);
}

/**
 * Первые 8 hex строки 64-lite одним Int32 — поле `b` записи `WAVE_END` (§17.5, решение T-0.2.3:
 * «16 hex туда не помещаются, идёт первый из двух проходов»).
 *
 * Разбор строки, а не второй вызов прохода FNV: обе половины обязаны прийти из **одного** вызова
 * `hashWaveEnd` (§17.4 — порядок половин зафиксирован), иначе три представления одной величины —
 * поле `WaveResult.hash`, событие и чекпоинт реплея — начнут расходиться по одному биту.
 * `parseInt` над восемью hex точен: 32 бита помещаются в double без потерь, `| 0` переводит u32 в
 * то же битовое значение Int32, которым его прочтёт представление (T-0.5.4).
 */
function hashHead(hash: string): number {
  return parseInt(hash.slice(0, HEX_PER_PASS), 16) | 0;
}

/**
 * Действия обязаны идти по возрастанию `t` — иначе курсор §8.17 молча теряет хвост.
 *
 * Проверка нестрогая (`<`, а не `<=`): два действия на один тик законны и применяются в порядке
 * массива, который и есть порядок записи в реплей (§17.6). Отрицательный и дробный `t` отвергается
 * здесь же: до такого тика волна не дойдёт никогда, то есть действие пропало бы бесследно.
 */
function assertSortedByTick(actions: readonly Action[]): void {
  for (let i = 0; i < actions.length; i++) {
    const t = actions[i].t;
    if (!Number.isInteger(t) || t < 0) {
      throw new RangeError(`simulateWave: действие ${i} стоит на тике ${String(t)}, а тик — целое ≥ 0`);
    }
    if (i > 0 && t < actions[i - 1].t) {
      throw new Error(`simulateWave: действия не отсортированы по тику (${actions[i - 1].t} перед ${t})`);
    }
  }
}
