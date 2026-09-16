/**
 * Приспособленность генома: объявление типа и значение «не оценён» (канон C6, GDD §8.5, §17.5).
 *
 * Файл заводит T-0.3.3, потому что на `Fitness` ссылается её собственный контракт (`UNEVALUATED` в
 * псевдокоде `evolve`, §8.17), а считает это число T-0.3.4 — она дописывает сюда `scoreFitness` и
 * объявление `Fitness` не трогает.
 *
 * Единицы объявлены решениями и здесь не пересказываются числами: `value` — целое `0 … 10000`
 * («промилле × 10») уже ПОСЛЕ вычитания штрафа и клампа (D91), четыре компоненты — нормированные
 * промилле `0 … 1000`, усреднённые по сидам (D92), `penalty` дублируется отдельным полем только для
 * отчёта и детекторов (D91). Веса слагаемых живут в ручках `fitnessWeights` (§18.5), а не здесь.
 */

import type { ContentIndex, TuningFitnessWeights } from '../content/index';
import type { Genome } from '../genome/genome';
import { creatureCost, derivePhenotype, leakDamage } from '../genome/phenotype';
import { clamp } from '../math/int';
import type { WaveResult } from '../sim/simulate';
import type { GroupTelemetry } from '../sim/telemetry';

/**
 * Приспособленность одного генома — объявление C6 дословно, поле в поле и в том же порядке.
 *
 * `telemetry` — сумма по сидам (C6): она нужна отчёту волны и картам мутаций, а сами слагаемые
 * `value` считаются ПО ПРОГОНАМ и усредняются уже готовыми (D206), то есть из этой суммы не
 * выводятся. Тип телеметрии — единственный, объявленный `sim/telemetry.ts` (T-0.2.3, 26 полей по
 * D216); вариант того же имени из §17.5 не используется: он расходится с C6 и не компилируется.
 */
export interface Fitness {
  /** `0 … 10000` после клампа; `−1` — не оценён (C6). */
  value: number;
  /** `coreDamage_n` в промилле (§8.5, D92). */
  coreDamage: number;
  /** `progress_n` в промилле. */
  progress: number;
  /** `lifetime_n` в промилле — поштучно ограниченное время жизни (D205). */
  lifetime: number;
  /** `absorbed_n` в промилле. */
  absorbed: number;
  /** Штраф до клампа: 3000 «застрял», 3000 «выжившие на потолке», 10000 аномалия (§8.5, D91). */
  penalty: number;
  /** Телеметрия группы, суммированная по сидам (C6). */
  telemetry: GroupTelemetry;
}

/**
 * Значение `Fitness.value`, означающее «не оценён» (C6: «`−1` = не оценён»).
 *
 * Имя названо контрактом карточки и псевдокодом §8.17 (`f2[slot] = UNEVALUATED` у только что
 * рождённых потомков), но означает оно ЗНАЧЕНИЕ, а не готовую запись, и это решение D208:
 * «общий замороженный экземпляр `UNEVALUATED` с массивами нулевой длины не заводится — каждая
 * неоценённая запись создаётся своей, со значением −1 и правильно размеренными нулевыми массивами».
 * Причина названа там же: общий экземпляр — это разделяемое изменяемое состояние в структуре,
 * которую кодек популяции (D122) сериализует поштучно, и особый случай нулевых длин пришлось бы
 * держать в кодеке вечно. Поэтому `evolve` (T-0.3.6) пишет `{ value: UNEVALUATED, …, telemetry:
 * emptyTelemetry(layout, biome) }`, а расхождение названо в отчёте задачи: формулировку карточки
 * («`UNEVALUATED` — `Fitness` со значением „не оценён“») исполнить дословно нельзя, и править
 * надо её, в документах по протоколу `antigen-docs`, а не подгонять код сюда.
 */
export const UNEVALUATED = -1;

/**
 * Множитель знаменателя `absorbed_n` — «поглощён двойной запас HP» (§8.5: `count × HP(genome) × 2`).
 *
 * Ручки у него нет ни в §18.5, ни в `tuning.json`: это форма самого слагаемого, а не настраиваемая
 * величина — как половина в `T_norm = waveCapTicks / 2`. Вынести его в контент означало бы
 * разрешить крутить смысл слагаемого, не трогая его вес.
 */
const ABSORBED_HP_FACTOR = 2;

/**
 * Доля застрявших существ, с которой включается штраф «застрял» — 20 % в промилле (§8.5).
 *
 * Числитель (`GroupTelemetry.stuck`) в фазе 0 не наполняет никто: колонку `stallTicks` и оба
 * порога D108 (200 тиков — штраф, 600 — детектор) заводит T-0.9.1. Ветка написана сейчас, потому
 * что иначе день 9 нашёл бы на её месте пустоту и приписал бы штрафу порог детектора — то есть
 * приспособленность изменилась бы задним числом, уже после калибровки дня 8.
 */
const STUCK_SHARE_PERMILLE = 200;

/** Доля живых на потолке волны, с которой включается штраф «выжившие на потолке» — 50 % (§8.5). */
const CAP_SURVIVOR_SHARE_PERMILLE = 500;

/** Порог прогресса второго условия того же штрафа — «`progress_n` < 0.5» (§8.5). */
const CAP_PROGRESS_PERMILLE = 500;

/** Промилле — единица всех долей ядра (§17.2) и единица четырёх компонент `Fitness` (D92). */
const PERMILLE = 1000;

/**
 * Верхняя граница приспособленности и она же штраф аномалии — сумма четырёх весов слагаемых
 * (§8.5: `clamp(…, 0, 10000)`, «+10000 при аномалии детектора вырожденных стратегий»).
 *
 * Считается из ручек, а не пишется числом (§18.5): 10000 в формуле — это ровно
 * `4500 + 2500 + 1500 + 1500`, и калибровка дня 8, переставившая веса, обязана переставить вместе
 * с ними и границу. Функция одна на два места — `scoreFitness` и `evaluate`, — потому что второе
 * сравнивает с ней агрегированный штраф (`penalty >= scale ? 0 : …`, §8.17): разойдясь, они дали
 * бы аномалию, обнулённую в прогоне и не обнулённую в среднем.
 */
export function fitnessScale(weights: TuningFitnessWeights): number {
  return weights.coreDamage + weights.progress + weights.lifetime + weights.absorbed;
}

/**
 * Приспособленность **одного прогона** — формула §8.5 целиком: четыре взвешенных слагаемых, два
 * штрафа и детектор переполнения §8.15.
 *
 * **Почему по прогону, а не по сумме телеметрии** (D206). Клампы не коммутируют с усреднением:
 * среднее `min(1; 0,5)` и `min(1; 1,5)` равно 0,75, а `min(1; среднее)` — 1,0. Считать слагаемые
 * из телеметрии, накопленной по сидам, значит систематически завышать ограниченные слагаемые,
 * поэтому `evaluate` зовёт эту функцию на **каждом** прогоне и усредняет уже готовые числа.
 *
 * **Порядок усечений — часть контракта** (D206): одно усечение на взвешенное слагаемое,
 * `term = trunc(вес × числитель / знаменатель)`. Промилле компонент считаются отдельно, для
 * отчёта и карт (D92), и промежуточным входом расчёта не служат: путь «сначала в промилле, потом
 * на вес» теряет до пяти единиц на слагаемое, а разница в четыре единицы переставляет элиту,
 * потому что 48 потомков первого поколения отличаются одним геном.
 *
 * **Урон ядру берётся из результата волны**, а не из телеметрии (D206): поля про ядро в
 * `GroupTelemetry` нет вовсе — `parts(tel)` псевдокода §8.17 неисполним, и это дефект документа.
 * Знаменатель делится тем же делителем, что и урон в симуляции (`leakDamage`, D199): при делителе
 * больше единицы разошедшиеся числитель и знаменатель заперли бы слагаемое весом 4500 на `1/d`.
 *
 * **Штраф не вычитается дважды** (D91): `value` — уже разность и уже с клампом, `penalty`
 * дублируется отдельным полем только для отчёта и детекторов. Аномалия обнуляет значение: §8.5
 * даёт `clamp(сумма − 10000, 0, 10000)`, а §8.17 при `penalty ≥ 10000` ставит ноль явно, и
 * расходятся эти две записи ровно в одном случае — когда сумма слагаемых больше 10000, то есть
 * когда сработал детектор переполнения. Поэтому ноль ставится здесь же: значение, оставшееся
 * положительным после аномалии, противоречило бы обеим записям.
 *
 * @param content индекс контента: веса, делитель утечки и стоимость генома живут в нём (§18.5)
 * @param r итог прогона; слагаемые берутся из `r.total` — суммы по группам одного и того же генома
 * @param genome оцениваемый геном: из него считаются стоимость (числитель утечки) и HP
 * @param n размер исходной группы (§8.5: «count = n»); осколки и споры в средние по `i` не входят
 * @param tNorm предел поштучного времени жизни биома — `fitnessWeights.lifetimeNormTicks[biome.id]`
 */
export function scoreFitness(content: ContentIndex, r: WaveResult, genome: Genome, n: number, tNorm: number): Fitness {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`scoreFitness: размер группы ${n} — целое ≥ 1 (§8.6: n = max(1, floor(B_eval / cost)))`);
  }
  if (!Number.isInteger(tNorm) || tNorm < 1) {
    // Ключ `lifetimeNormTicks` берётся по полному id биома (D37): промах по ключу даёт `undefined`,
    // а с ним NaN во всём значении — и воспроизводимый NaN прошёл бы тест детерминизма молча.
    throw new RangeError(`scoreFitness: предел времени жизни T_norm = ${tNorm} — целое ≥ 1 (§8.5, D205)`);
  }

  const weights = content.tuning.fitnessWeights;
  // Сумма по группам прогона: группы оценки однородны, то есть это и есть телеметрия всей группы
  // размера `n` (§8.6). Запись возвращается как есть, без копии, — `evaluate` из неё только
  // складывает свою (`accumulate` источник не меняет), а прогон её больше не трогает.
  const total = r.total;
  const scale = fitnessScale(weights);

  // Знаменатели §8.5. `leakDamage` даёт ноль у существа, которое ядру ничего не делает: делить на
  // ноль нечего, и слагаемое равно нулю (D206).
  const coreDen = n * leakDamage(content.tuning, creatureCost(content, genome));
  const progressDen = n * PERMILLE;
  const lifetimeDen = n * tNorm;
  const absorbedDen = n * derivePhenotype(genome, content).maxHp * ABSORBED_HP_FACTOR;

  const coreTerm = ratioTerm(weights.coreDamage, r.coreDamage, coreDen, true, 'coreDamage');
  const progressTerm = ratioTerm(weights.progress, total.sumMaxPathFracPermille, progressDen, false, 'progress');
  const lifetimeTerm = ratioTerm(weights.lifetime, total.sumLifetimeCappedTicks, lifetimeDen, false, 'lifetime');
  const absorbedTerm = ratioTerm(weights.absorbed, total.damageTaken, absorbedDen, true, 'absorbed');
  const sum = coreTerm + progressTerm + lifetimeTerm + absorbedTerm;
  assertFinite(sum, 'сумма слагаемых');

  let penalty = 0;
  // «Застрял»: нет прогресса 200 тиков у ≥ 20 % существ (§8.5). Сравнение долей — умножением, а не
  // делением: целочисленное деление обнулило бы долю у маленькой группы (§17.2).
  if (total.stuck * PERMILLE >= STUCK_SHARE_PERMILLE * n) penalty += weights.stuckPenalty;
  // «Выжившие на потолке»: живых больше половины И прогресс ниже половины. Оба условия сравниваются
  // с сырыми числителями, а не с промилле компонент: промилле — для показа (D206).
  const manySurvived = total.survivedAtCap * PERMILLE > CAP_SURVIVOR_SHARE_PERMILLE * n;
  const lowProgress = total.sumMaxPathFracPermille < CAP_PROGRESS_PERMILLE * n;
  if (manySurvived && lowProgress) penalty += weights.capPenalty;
  // Детектор 6 §8.15 — «сумма слагаемых до штрафа > 10000»: аномалия переполнения. Проверяется до
  // финального ограничения (D206), иначе кламп спрятал бы её от отчёта.
  if (sum > scale) penalty += scale;

  return {
    value: penalty >= scale ? 0 : clamp(sum - penalty, 0, scale),
    coreDamage: ratioTerm(PERMILLE, r.coreDamage, coreDen, true, 'coreDamage‰'),
    progress: ratioTerm(PERMILLE, total.sumMaxPathFracPermille, progressDen, false, 'progress‰'),
    lifetime: ratioTerm(PERMILLE, total.sumLifetimeCappedTicks, lifetimeDen, false, 'lifetime‰'),
    absorbed: ratioTerm(PERMILLE, total.damageTaken, absorbedDen, true, 'absorbed‰'),
    penalty,
    telemetry: total,
  };
}

/**
 * Взвешенная доля с ОДНИМ усечением: `trunc(weight × numerator / denominator)`, при `capped` — не
 * выше самого веса (это и есть `min(1, …)` формулы §8.5).
 *
 * Произведение считается до деления и в `Number` (§17.2: промежуточные точны до 2⁵³), деление —
 * единственным `Math.trunc`. Нулевой знаменатель даёт ноль: у существа, которое ядру ничего не
 * делает, слагаемое равно нулю без деления на ноль (D206).
 */
function ratioTerm(weight: number, numerator: number, denominator: number, capped: boolean, what: string): number {
  if (denominator <= 0) return 0;
  const term = Math.trunc((weight * numerator) / denominator);
  assertFinite(term, what);
  return capped ? Math.min(weight, term) : term;
}

/**
 * Конечность и диапазон — до финального ограничения (D206): кламп превратил бы NaN и переполнение
 * Int32 в тихое число, а воспроизводимая ошибка прошла бы тест детерминизма незамеченной.
 */
function assertFinite(value: number, what: string): void {
  if (!Number.isFinite(value) || value > INT32_MAX || value < INT32_MIN) {
    throw new RangeError(`scoreFitness: слагаемое «${what}» = ${value} вне Int32 или неконечно (§17.2, D206)`);
  }
}

/** Границы Int32 — предел арифметики ядра (§17.2). */
const INT32_MAX = 2_147_483_647;
const INT32_MIN = -2_147_483_648;
