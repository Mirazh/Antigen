/**
 * Лок-степ волны в главном потоке: кто в фазе 0 зовёт `stepWave` и подаёт журнал в `Playback`
 * (канон C6, GDD §8.17, §17.2, D109, D130, D251).
 *
 * В модуле нет ничего, кроме вызовов ядра и воспроизведения, и это не стиль, а условие переезда:
 * на дне 6 те же вызовы уходят за `CoreClient` (T-0.6.2), где меняется транспорт, а не форма цикла.
 * Любая игровая арифметика, поселившаяся здесь, переездом стала бы переписыванием — и разошлась бы
 * с ядром молча.
 *
 * **Две частоты.** Симуляция идёт фиксированным шагом `MS_PER_TICK` (§17.2), экран — как получится.
 * Накопитель копит время кадра; набрав шаг, цикл исполняет РОВНО ОДИН тик и обнуляет накопитель
 * (D109: «просадка кадра не догоняется»). Наивный `while (acc >= MS_PER_TICK)` вместо этого
 * отыграл бы долг пачкой тиков — после секундной просадки двадцать тиков в одном кадре, то есть
 * рывок всей волны вперёд и провал следующего кадра под тем же долгом. Симуляция от этого не
 * расходится (тик не знает про время вовсе), а картинка — да.
 *
 * **Длительность тика берётся из ядра** и своей копии здесь нет: §17.2 держит шаг одним числом,
 * и вторая его запись в представлении разъехалась бы с первой при любом пересмотре D109.
 *
 * **Конец волны пишет ядро** (D251). `finish()` не считает ни хэша, ни утечки: `finishWave` —
 * единственный конец волны на оба пути, и раннер (`simulateWave`) зовёт ту же функцию. Только так
 * потоки `events` у раннера и у представления совпадают побайтово, чего требует D129.
 */
import type { ContentIndex, Layout, SimState, WaveSpec } from '@antigen/core';
import { EVENT_STRIDE, MS_PER_TICK, finishWave, startWave, stepWave } from '@antigen/core';

import type { Playback } from '../render/playback';
import { applyEvents, interpolate } from '../render/playback';

/**
 * Пустой список действий — один на все тики всех волн.
 *
 * Действия внутри волны в фазе 0 не подаются вовсе: строительство идёт между волнами
 * (`applyBuildAction`, T-0.5.6), смена приоритета — T-1.11. Общий пустой массив, а не новый на
 * каждый тик: аллокаций в тике нет (§17.2), и запрет действует на того, кто тик зовёт, не меньше,
 * чем на сам тик.
 */
const NO_ACTIONS: never[] = [];

/**
 * Итог волны для представления — три величины, которые переживают само состояние волны.
 *
 * `WaveOutcome.hashWaveEnd` и `WaveResult.hash` — одна и та же величина, хэш конца волны §17.4
 * (D107). Имени у неё два, и оба живые: `hashWaveEnd` носят `WaveOutcome` и `BotRunResult` дня 8
 * (T-0.8.4), `hash` — `WaveResult` (§17.5) и чекпоинт реплея (§17.5, §17.6). Строка в 16 hex, а не
 * число: 64 бита в `number` не помещаются (D164).
 */
export interface WaveOutcome {
  /** Исполнено тиков волны. */
  ticks: number;
  /** `hashWaveEnd` волны: 16 hex нижнего регистра (§17.4, D107). */
  hashWaveEnd: string;
  /** Журнал волны целиком, записями по `EVENT_STRIDE` слов — вместе с последней `WAVE_END`. */
  events: Int32Array;
}

/**
 * Волна, которую крутит главный поток.
 *
 * Наружу торчит ровно то, что нужно кадру и оснастке сверки: где волна сейчас, кончилась ли она,
 * шаг на кадр и итог. Состояние волны (`SimState`) не отдаётся никому — представление не пишет в
 * него ничего (§17.2), а читает его через журнал `events` и только через него.
 */
export interface WaveLoop {
  /** Исполнено тиков: `state.tick` (D189 — после N тиков он равен N). */
  readonly tick: number;
  /** Закрылось ли условие продолжения §8.17. */
  readonly done: boolean;
  /**
   * Кадр представления: не более одного тика симуляции и одна интерполяция.
   *
   * @param dtMs время кадра в миллисекундах
   */
  advance(dtMs: number): void;
  /** Закрыть волну и получить её итог; повторный вызов отдаёт тот же самый. */
  finish(): WaveOutcome;
}

/**
 * Реализация лок-степа. Класс, а не замыкание: `WaveLoop` объявлен интерфейсом с двумя
 * `readonly`-величинами, и геттеры читают состояние волны напрямую, без второй копии тика.
 */
class MainThreadWaveLoop implements WaveLoop {
  /** Состояние волны: заводится `startWave`, дальше его трогает только `stepWave` и `finishWave`. */
  private readonly state: SimState;
  /** Потолок тиков биома `waveCapTicks` (§4.2, C2) — вторая половина условия §8.17. */
  private readonly cap: number;
  /** Накопитель времени кадра, мс: остаток после тика отбрасывается (D109). */
  private acc = 0;
  /** Итог закрытой волны; `undefined` — волна ещё не закрыта. */
  private outcome: WaveOutcome | undefined;

  constructor(
    content: ContentIndex,
    layout: Layout,
    spec: WaveSpec,
    seed: number,
    private readonly pb: Playback,
  ) {
    this.state = startWave(content, layout, spec, seed);
    this.cap = content.biomes[layout.biome].waveCapTicks;
  }

  get tick(): number {
    return this.state.tick;
  }

  /**
   * Условие продолжения §8.17 **дословно**, с отрицанием: `state.tick < cap && (state.alive > 0 ||
   * state.pendingGroups > 0)`. Своей формулировки здесь нет и быть не может — расхождение с ядром
   * ломает паритет молча: волна представления кончилась бы на другом тике, чем волна раннера, и
   * `hashWaveEnd` разошёлся бы, не назвав причины.
   */
  get done(): boolean {
    const s = this.state;
    return !(s.tick < this.cap && (s.alive > 0 || s.pendingGroups > 0));
  }

  advance(dtMs: number): void {
    this.acc += dtMs;
    if (!this.done && this.acc >= MS_PER_TICK) {
      // Ровно один тик за кадр. Срез журнала приходит видом (`subarray`) на буфер состояния, а не
      // копией: копия была бы аллокацией в тике (§17.2), и своей здесь тоже не делается.
      const slice = stepWave(this.state, NO_ACTIONS, 1);
      applyEvents(this.pb, slice, slice.length / EVENT_STRIDE);
      // D109: долг длинного кадра не откладывается на следующий, а пропадает.
      this.acc = 0;
    }
    // Каждый кадр, а не только тиковый: между тиками картинка и живёт (D130). На кончившейся волне
    // накопитель перерастает шаг, `alpha` упирается в единицу внутри `interpolate` — и существа
    // замирают там, где их оставил последний тик, вместо рывка назад.
    interpolate(this.pb, this.acc / MS_PER_TICK);
  }

  /**
   * Итог волны. Считает его ядро (`finishWave`, D251) — здесь остаётся только запомнить ответ:
   * второй вызов `finishWave` дописал бы в журнал вторую запись `WAVE_END` и сломал побайтовое
   * равенство потока (D129) любому, кто спросил итог дважды.
   */
  finish(): WaveOutcome {
    if (this.outcome === undefined) {
      const result = finishWave(this.state);
      this.outcome = { ticks: result.ticks, hashWaveEnd: result.hash, events: result.events };
    }
    return this.outcome;
  }
}

/**
 * Завести волну и её лок-степ.
 *
 * Волна начинается сразу: `startWave` печёт поля классов и выделяет всю ёмкость (§17.2), поэтому
 * первый же кадр исполняет тик, а не достраивает состояние.
 *
 * @param content индекс контента (`Layout` хранит только id биома)
 * @param layout расстановка игрока на момент старта волны
 * @param spec состав волны
 * @param seed сид волны
 * @param pb воспроизведение, которому пойдёт журнал
 */
export function createWaveLoop(
  content: ContentIndex,
  layout: Layout,
  spec: WaveSpec,
  seed: number,
  pb: Playback,
): WaveLoop {
  return new MainThreadWaveLoop(content, layout, spec, seed, pb);
}

/**
 * Докрутить волну до конца без стенных часов — оснастка сверки «кадр в кадр» (T-0.5.8) и тестов.
 *
 * Кадр ровно в один шаг: `Date` и `performance` здесь не нужны вовсе, а результат от длины кадра
 * не зависит (D109) — именно это и проверяется тестом.
 *
 * @param loop лок-степ, заведённый `createWaveLoop`
 */
export function runWaveToEnd(loop: WaveLoop): WaveOutcome {
  while (!loop.done) loop.advance(MS_PER_TICK);
  return loop.finish();
}
