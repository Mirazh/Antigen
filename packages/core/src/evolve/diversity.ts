/**
 * Состояние давления на разнообразие: **только тип и его пустое значение** (GDD §8.10, канон C6,
 * D27).
 *
 * Файл заведён днём 3 ради одного: обе функции отбора получают `diversity` ПОСЛЕДНИМ параметром, и
 * день 8 наполняет меры телами, не трогая ни одной сигнатуры. Наполнение — T-0.8.3: порог и
 * гистерезис мягкого давления (`entropyThreshold`, `softPressureActive`, `advanceDiversity`), самая
 * малая ниша для меры (б) (`smallestNiche`), места иммигрантов меры (в) (`immigrantSlots`, D336),
 * фенотипическая энтропия детектора вырождения (`phenoEntropyPermille`) и его вооружение
 * (`degenerateArmed`). Мера (а), «жёсткие квоты», в фазу 0 не входит (D336). Триггеры fallback и
 * проводка детектора — E1.10 (T-0.9.4 берёт один триггер, `anomaly`).
 *
 * `entropyPermille` пришла раньше своей карточки, с раннером ботов T-0.8.4, потому что кривая `H[w]`
 * нужна отчёту прогона (§18.2) раньше, чем мягкие меры.
 *
 * **Почему состояние — параметр, а не переменная модуля.** Мягкое давление помнит прошлые
 * поколения (§8.10: «включаются при `H < порога` два поколения подряд», «K = 4 поколения подряд»),
 * то есть это состояние забега, а не процесса. Модульная переменная связала бы два параллельных
 * забега `sim-cli` в один и сломала бы реплей: воспроизведение начинает поколение с чистого листа,
 * а живой забег — с накопленной памяти.
 *
 * **Чисел игры в файле нет** (§18.5). Пороги, гистерезисы и число поколений вооружения — ручки
 * `evolution` (`entropyThresholdRel`, `entropyHysteresisPermille`, `phenoEntropyThreshold`,
 * `degenerateK`, `degenerateArmGen`, `degenerateHysteresisPermille`); читать их будут меры дня 8.
 * Пустое состояние — нули и «выключено», потому что забег начинается без памяти, а не потому, что
 * ноль — чей-то порог.
 */

import type { ContentIndex, Tuning } from '../content/index';
import { genomeAt } from '../genome/genome';
import { nicheFeatures, quantizeForNiche } from '../genome/quantize';
import { LOG2_PERMILLE, roundHalfUp } from '../math/int';

/**
 * Двухпоколенная память мягкого давления и счётчик детектора вырождения (§8.10).
 *
 * Поля объявлены все сразу и с дня 3: тип едет в сигнатурах `select`, `evolve` и `stepGeneration`,
 * а дописывать поле задним числом — значит менять форму состояния, которое к тому времени уже
 * переживёт реплей и протокол Worker.
 */
export interface DiversityState {
  /**
   * Сколько поколений подряд кластерная энтропия ниже порога. Мягкие меры включаются на втором
   * (§8.10: «`H < порога` два поколения подряд») — отсюда и слово «двухпоколенная».
   */
  belowThresholdGenerations: number;
  /**
   * Включены ли мягкие меры сейчас. Отдельное поле, а не сравнение счётчика с двойкой: выключаются
   * они по ДРУГОМУ условию — `H ≥ 1.15 × порога` (§8.10, гистерезис против «дёргания»).
   */
  softPressure: boolean;
  /**
   * Сколько поколений подряд популяция признана вырожденной. Fallback наступает на `degenerateK`
   * (§8.10: K = 4); сам триггер — T-0.9.4.
   */
  degenerateGenerations: number;
  /**
   * С какого поколения детектор вооружён (§8.10: «активен с поколения ≥ 6 и после пересева
   * вооружается через 6 поколений»). Ноль — забег, в котором пересева ещё не было: порог первого
   * вооружения задаёт ручка `degenerateArmGen`, а не это поле.
   */
  armedFromGeneration: number;
}

/**
 * Пустое состояние: забег начинается без памяти о прошлых поколениях.
 *
 * Возвращается НОВЫЙ объект на каждый вызов, как `emptyPopulation` и записи `Fitness` (D208): общий
 * замороженный экземпляр — это разделяемое изменяемое состояние, а меры дня 8 пишут в него.
 */
export function emptyDiversity(): DiversityState {
  return {
    belowThresholdGenerations: 0,
    softPressure: false,
    degenerateGenerations: 0,
    armedFromGeneration: 0,
  };
}

/**
 * Кластерная энтропия популяции `H = −Σ_c p_c·log2 p_c` — в промилле битов, по таблице
 * `LOG2_PERMILLE` (§8.10, канон C6; §17.2 — вещественной арифметики в ядре нет).
 *
 * Считается тождеством `H = log2 n − (1/n)·Σ_c c·log2 c`, где `n` — число геномов, а `c` — размер
 * ниши: в сумму входят только целые из таблицы, и единственное деление стоит последним. Поэтому
 * результат — точное табличное значение, усечённое до промилле (§17.2), а не сумма `k` уже
 * усечённых слагаемых, каждое из которых теряло бы свою долю. Пустая ниша вклада не даёт
 * (`0·log2 0 = 0`), и `log2 0`, которого в таблице нет, не спрашивается вовсе.
 *
 * Максимум — `log2 k` при равных нишах: 2000 ‰ у четырёх ниш по 16 геномов. Ниши — это разметка
 * `assignNiches` ВХОДНОЙ популяции шага: у популяции, которую шаг возвращает, ниша известна только
 * элите, а слоты потомков ещё не распределены.
 *
 * Без аллокаций: счётчик ниши собирается проходом по массиву на каждую нишу — `k × n` сравнений
 * (не больше 5 × 64), против временного массива на каждое поколение.
 *
 * @param niches ниша каждого генома, `0…k−1`
 * @param k число ниш (`MutationBudget.nicheCount`)
 */
export function entropyPermille(niches: Uint8Array, k: number): number {
  const n = niches.length;
  if (n === 0 || n > LOG2_PERMILLE.length) {
    throw new RangeError(
      `entropyPermille: ${n} геномов — таблица log2 покрывает 1…${LOG2_PERMILLE.length} (§17.2, T-0.1.9)`,
    );
  }
  if (!Number.isInteger(k) || k < 1) {
    throw new RangeError(`entropyPermille: число ниш ${k} — целое ≥ 1 (§8.9)`);
  }
  let counted = 0;
  let weighted = 0;
  for (let niche = 0; niche < k; niche++) {
    let size = 0;
    for (let i = 0; i < n; i++) {
      if (niches[i] === niche) size++;
    }
    if (size > 0) weighted += size * LOG2_PERMILLE[size - 1];
    counted += size;
  }
  // Геном вне 0…k−1 — неразмеченная популяция или чужое `k`: энтропия по части слотов была бы
  // числом, которое выглядит правдоподобно и ничего не значит.
  if (counted !== n) {
    throw new RangeError(`entropyPermille: ${n - counted} из ${n} геномов вне ниш 0…${k - 1} (§8.9)`);
  }
  return Math.trunc((n * LOG2_PERMILLE[n - 1] - weighted) / n);
}

/**
 * Порог кластерной энтропии в промилле битов: `round(entropyThresholdRel × log2 k)` — 951 / 1200 /
 * 1393 при k = 3 / 4 / 5 (§8.10, канон C5, D18).
 *
 * Округление — `roundHalfUp` по таблице `LOG2_PERMILLE`, а не усечение: `trunc(0.6 × 1585)` дал бы
 * 951 только случайно, а `trunc(0.6 × 2322)` — 1393 при дробной части .2; настоящий якорь — таблица,
 * посчитанная округлением (T-0.1.9), и документы, которым она подчинена.
 *
 * @param tuning ручки (`evolution.entropyThresholdRel`)
 * @param k число ниш (`MutationBudget.nicheCount`)
 */
export function entropyThreshold(tuning: Tuning, k: number): number {
  return entropyThresholdOf(tuning.evolution.entropyThresholdRel, k);
}

/**
 * Тот же порог по самой ручке: страница лаборатории держит `entropyThresholdRel` загруженного отчёта
 * отдельно от ручек и не должна заводить вторую формулу.
 *
 * @param rel `evolution.entropyThresholdRel`, промилле от `log2 k`
 * @param k число ниш
 */
export function entropyThresholdOf(rel: number, k: number): number {
  if (!Number.isInteger(k) || k < 1 || k > LOG2_PERMILLE.length) {
    throw new RangeError(`entropyThreshold: число ниш ${k} — целое 1…${LOG2_PERMILLE.length} (§8.9)`);
  }
  return roundHalfUp(rel * LOG2_PERMILLE[k - 1]);
}

/**
 * Включены ли мягкие меры на этом поколении (§8.10): включаются, когда `H` ниже порога
 * `entropyGenerations` поколений подряд, считая текущее; выключаются только при `H ≥ 1.15 × порога`
 * (`entropyHysteresisPermille`) — гистерезис против «дёргания».
 *
 * Выключение сравнивается БЕЗ деления: `H × 1000 ≥ порог × гистерезис`. Так «H ≥ 1.15 × порога» — это
 * точное неравенство целых (1380 при k = 4; при k = 3 порог 951, и 1093,65 требует H ≥ 1094), а не
 * сравнение с усечённым или округлённым числом, про округление которого §8.10 молчит.
 *
 * @param st память до этого поколения
 * @param hPermille кластерная энтропия популяции этого поколения
 * @param thresholdPermille порог (`entropyThreshold`)
 * @param tuning ручки: гистерезис и длина серии
 */
export function softPressureActive(
  st: DiversityState,
  hPermille: number,
  thresholdPermille: number,
  tuning: Tuning,
): boolean {
  const evo = tuning.evolution;
  if (st.softPressure) return hPermille * 1000 < thresholdPermille * evo.entropyHysteresisPermille;
  const below = hPermille < thresholdPermille ? st.belowThresholdGenerations + 1 : 0;
  return below >= evo.entropyGenerations;
}

/**
 * Память мягкого давления после этого поколения: счётчик «ниже порога подряд» и флаг мер. Чистая:
 * возвращает НОВОЕ состояние, чужие поля (детектор вырождения) переезжают как есть.
 *
 * @param st память до этого поколения
 * @param hPermille кластерная энтропия популяции этого поколения (`entropyPermille`)
 * @param k число ниш
 * @param tuning ручки
 */
export function advanceDiversity(st: DiversityState, hPermille: number, k: number, tuning: Tuning): DiversityState {
  const threshold = entropyThreshold(tuning, k);
  return {
    ...st,
    belowThresholdGenerations: hPermille < threshold ? st.belowThresholdGenerations + 1 : 0,
    softPressure: softPressureActive(st, hPermille, threshold, tuning),
  };
}

/**
 * Самая малая ниша: id занятой ниши с наименьшим числом геномов, при равенстве — меньший id (D209,
 * §17.2: сортировка со вторичным ключом).
 *
 * Считается по распределению ВСЕЙ оценённой популяции до отбора (D209), то есть по `pop.niches` входа
 * шага, а не по нишам элиты. Пустая ниша не «самая малая»: мера (б) нужна, чтобы потомство малой, но
 * живой ниши не вымерло, а у пустой родителей нет.
 *
 * @param niches ниша каждого генома, `0…k−1`
 * @param k число ниш
 */
export function smallestNiche(niches: Uint8Array, k: number): number {
  const n = niches.length;
  if (n === 0) throw new RangeError('smallestNiche: пустая популяция (§8.9)');
  if (!Number.isInteger(k) || k < 1) throw new RangeError(`smallestNiche: число ниш ${k} — целое ≥ 1 (§8.9)`);
  let counted = 0;
  let best = -1;
  let bestSize = n + 1;
  for (let niche = 0; niche < k; niche++) {
    let size = 0;
    for (let i = 0; i < n; i++) {
      if (niches[i] === niche) size++;
    }
    counted += size;
    if (size > 0 && size < bestSize) {
      best = niche;
      bestSize = size;
    }
  }
  if (counted !== n) {
    throw new RangeError(`smallestNiche: ${n - counted} из ${n} геномов вне ниш 0…${k - 1} (§8.9)`);
  }
  return best;
}

/**
 * Места элиты, которые займут иммигранты, — мера (в) §8.10 (D27, D336).
 *
 * Пока мягкие меры включены, `evolution.immigrants` иммигрантов заменяют столько же ПОСЛЕДНИХ мест
 * списка элиты: слоты `μ − immigrants … μ − 1` новой популяции, то есть 12–15 при штатных ручках.
 * Список упорядочен по убыванию оценки, при равных — по возрастанию слота (D31, D89), поэтому
 * «последние» — это худшие, а порядок замещения при равных оценках тот же, что у остальной элиты.
 *
 * Единственный источник плана: по нему `evolve` кладёт иммигрантов, и по нему же конвейер решает,
 * для какой части элиты строить карты (D210) — до шага объяснения, пока `evolve` ещё не вызван.
 * Число иммигрантов, большее числа мест элиты, — ошибка контента при любом состоянии мер: заменить
 * больше, чем есть мест, нельзя, а молчаливое урезание дало бы другую популяцию без единого отказа.
 *
 * @param tuning ручки (`evolution.immigrants`)
 * @param st память мягкого давления ЭТОГО поколения (результат `advanceDiversity`)
 * @param eliteCount μ — число мест элиты
 * @returns слоты по возрастанию; пусто, пока меры выключены или иммигрантов ноль
 */
export function immigrantSlots(tuning: Tuning, st: DiversityState, eliteCount: number): number[] {
  const count = tuning.evolution.immigrants;
  if (count > eliteCount) {
    throw new RangeError(`immigrantSlots: иммигрантов ${count} при ${eliteCount} местах элиты (D27, D336)`);
  }
  const slots: number[] = [];
  if (!st.softPressure) return slots;
  for (let slot = eliteCount - count; slot < eliteCount; slot++) slots.push(slot);
  return slots;
}

/**
 * Энтропия распределения популяции по квантованным фенотипам, промилле битов (§8.10, D18): ключ —
 * 17 признаков по 8 корзин (`quantizeForNiche`), максимум `log2 64` = 6000 ‰.
 *
 * Не кластерная `H`: k-means делит даже вырожденную популяцию на k кластеров. Эта метрика видит
 * вырождение там, где все геномы лежат в одной клетке фенотипа. Ключи сравниваются по векторам
 * корзин, а не по хэшу: на 64 геномах это 64² сравнений по 17 признаков раз в поколение, и
 * коллизию ключа нечем было бы отличить от настоящего совпадения.
 *
 * @param content контент (нормировка признаков по диапазонам генов)
 * @param population популяция; геномы читаются по слотам
 */
export function phenoEntropyPermille(
  content: ContentIndex,
  population: { readonly genomes: Int32Array; readonly size: number },
): number {
  const n = population.size;
  const keys: Int32Array[] = [];
  for (let slot = 0; slot < n; slot++) {
    keys.push(quantizeForNiche(nicheFeatures(content, genomeAt(population, slot))));
  }
  const labels = new Uint8Array(n);
  let groups = 0;
  for (let i = 0; i < n; i++) {
    let found = -1;
    for (let j = 0; j < i && found < 0; j++) {
      if (sameKey(keys[i], keys[j])) found = labels[j];
    }
    labels[i] = found >= 0 ? found : groups++;
  }
  return entropyPermille(labels, groups);
}

/** Равенство двух ключей фенотипа — вектор корзин поэлементно. */
function sameKey(a: Int32Array, b: Int32Array): boolean {
  for (let f = 0; f < a.length; f++) if (a[f] !== b[f]) return false;
  return true;
}

/**
 * Вооружён ли детектор вырождения на этом поколении (§8.10, D18): «активен с поколения ≥
 * `degenerateArmGen` и после пересева вооружается через 6 поколений» — иначе fallback наступал бы на
 * волне 5 в каждом забеге. `armedFromGeneration` — поколение, с которого детектор вооружён после
 * пересева (ноль — пересева не было); раньше порога первого вооружения детектор не включается ни
 * при каком пересеве.
 *
 * Только предикат: проводка детектора и его триггер fallback — E1.10.
 *
 * @param st память забега
 * @param generation номер поколения (`Population.generation`)
 * @param tuning ручки (`evolution.degenerateArmGen`)
 */
export function degenerateArmed(st: DiversityState, generation: number, tuning: Tuning): boolean {
  return generation >= tuning.evolution.degenerateArmGen && generation >= st.armedFromGeneration;
}
