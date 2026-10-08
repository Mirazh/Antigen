/**
 * Нормализация генома и потолок адаптации (GDD §7.5, §8.15; C5, правила 1–3 и 7–10; D17, D203, D204).
 *
 * Единственное место, где ядро зажимает предложение эволюции (Атлас, §1, P2). Две формы, и они
 * НЕ взаимозаменяемы (D203):
 *
 * - `normalizeMutation` трогает **только** мутировавшие гены и не вправе сбрасывать геном в дикий
 *   тип: потомок отличается от родителя не более чем `budget.genes` генами, и на этом стоит вся
 *   атрибуция карт мутации (D13). Крайний допустимый результат сокращения — возврат родителя;
 * - `normalizeFull` (импорт кода линии, инициализация, пересев) правит любой ген и в пределе
 *   сводит геном к дикому типу.
 *
 * **Порядок операций фиксирован** (D203): 1, затем 9, затем 2, 3, 7, 8. Ограничения
 * перепроверяются после КАЖДОГО исправления; произвольного предела в три прохода нет.
 *
 * **Правило 8 в этом порядке принадлежит ПОЛНОЙ нормализации.** Так его называет сам D203
 * («порядок операций полной нормализации»), и на нём же стоит `GenomeLimits.ceilingPermille` из
 * D202. В `normalizeMutation` день 3 потолок адаптации НЕ подключает: и поле «Не входит» карточки
 * T-0.3.2, и объём T-0.8.2 отдают «подключение правила 8 в `normalizeMutation`» дню 8 — вместе с
 * тестом на 1 000 поколений. Из дня 8 в день 3 решением D203 вернулся только шаг починки D131, и
 * он здесь есть. Инлайн-комментарий §8.17 («потолок 1.0 + 0.15·w» в строке вызова
 * `normalizeMutation`) описывает конечное состояние дня 8, а не объём дня 3; расхождение названо в
 * отчёте задачи.
 *
 * **Почему цикл конечен.** Сертификат завершения — сумма модулей дельт по правимым генам
 * (`deltaSum`). Она целая, снизу ограничена нулём, каждое исправление её строго уменьшает, а
 * нулевое состояние есть базовый геном: родитель для нормализации мутации и дикий тип для полной.
 * Строгость даёт сокращение дельты (`trunc` от дроби меньше единицы), а правило 9, применённое
 * следом, её не отменяет: обнуление проходит только тогда, когда стоит не больше уже сокращённой
 * дельты, — это и есть проверка амплитуды в `applyFlagThreshold`.
 * Оба допустимы по построению — родитель прошёл нормализацию сам, дикий тип не отклоняется от
 * умолчаний вовсе и стоит 10 биомассы при пределе не ниже 30. Поэтому цикл не нуждается ни в
 * счётчике проходов, ни в аварийном выходе; страховка «сертификат не уменьшился → возврат к
 * базовому геному» стоит на случай данных, при которых базовый геном сам нарушает ограничение
 * (импортированный геном, реплей чужой версии): выйти иначе нормализация мутации не имеет права,
 * потому что сброс в дикий тип — это другая операция.
 *
 * **Запас считается от кандидата, у которого выбранный ген возвращён к базовому** (D203):
 * `base` — значение ограничения БЕЗ выбранной мутации, `contribution = current − base`,
 * `slack = limit − base`, новая дельта — `trunc(delta × clamp(slack, 0, contribution) / contribution)`.
 * Прежняя формула D131 «допустимое минус текущее» при нарушении даёт отрицательный запас и меняет
 * ЗНАК дельты вместо её сокращения: мутация `+200` при пределе 1600 и базе 1500 превращалась бы в
 * `−100` вместо `+100`. Возвращается та мутация, которая усугубляет конкретное нарушение
 * (`contribution > 0`), а не та, у которой наибольшая `|delta|`: наибольшая может быть смягчающей,
 * и её возврат нарушение усилит. Среди нескольких усугубляющих берётся наибольший ВКЛАД в
 * нарушение — одним правилом на обе формы (D221, уточняет клаузу C5 про `|delta|`); разбор — в
 * шапке `pickGene`.
 *
 * **Число игры в исходнике ядра здесь одно** — потолок произведения `hp × size` (правило 3).
 * Ручки для него нет: `tuning.schema.json` объявляет закрытый список ключей (§24.3), `gene.schema.json`
 * несёт `sumConstraint` только для суммы (правило 2), и 6.0 существует единственной строкой C5.
 * Прецедент — три базовые константы `phenotype.ts` (HP 40, скорость 61, `BASE_COST` 10): число
 * меняется вместе с формулой, а не как настроечная ручка §18.5. Предел суммы стойкостей (1.6) и
 * пороги флаговых генов, наоборот, живут в контенте и читаются оттуда.
 */

import { GENE_COUNT } from '../content/biome';
import type { ContentIndex, Tuning } from '../content/index';
import { clamp } from '../math/int';

import { GENE, type Genome, HP_SIZE_MAX, genomeAt, toStorage, wildTypeGenome } from './genome';
import { creatureCost, effectiveGeneValue } from './phenotype';

/**
 * Ограничения, которые нормализатор получает УЖЕ ВЫЧИСЛЕННЫМИ (D202).
 *
 * Номера волны здесь нет намеренно: `evolve` считает потолок адаптации от ЗАВЕРШЁННОЙ волны, а
 * предел стоимости — от бюджета оценки следующей, и скрытые `±1` внутри нормализатора дали бы
 * расхождение, которое проявится не ошибкой, а другим составом популяции.
 */
export interface GenomeLimits {
  /**
   * Потолок адаптации в промилле — `ceiling(tuning, completedWave)`, правило 8.
   *
   * Поле стоит в структуре с дня 3, потому что структуру задаёт D202 («в нормализатор передаются
   * уже вычисленные ограничения — потолок адаптации и максимальная стоимость»), а не карточка дня.
   * Читает его пока только `normalizeFull`: подключение правила 8 в `normalizeMutation` — T-0.8.2.
   */
  readonly ceilingPermille: number;
  /** Предел стоимости существа — `floor(B_eval / 2)` (правило 7); считает `evaluate` (§8.6). */
  readonly maxCost: number;
  /**
   * Амплитуда мутаций в промилле — `budget.amplitudePermille` (D111).
   *
   * Третий вход нормализатора, добавленный D223 к закрытому перечню D202. Нужен ровно одному
   * месту — правилу 9: чтобы решить, вправе ли мутация ПОГАСИТЬ флаговый ген, надо знать предельный
   * шаг за поколение `trunc(amplitude × range / 1000)`, а из потолка адаптации и предела стоимости
   * он не выводится. Разбор — в шапке `applyFlagThreshold`.
   */
  readonly amplitudePermille: number;
}

/** Ограничения C5, действующие в фазе 0, в порядке применения D203 (правило 9 применено раньше). */
type ConstraintRule = 2 | 3 | 7 | 8;

/**
 * Тот же порядок списком — обход детерминирован (§17.2). Списков два, и различаются они ровно
 * правилом 8: D203 ставит его в порядок ПОЛНОЙ нормализации, а подключение в `normalizeMutation`
 * — объём T-0.8.2. Порядок первых трёх правил у обеих форм общий.
 */
const RULE_ORDER_FULL: readonly ConstraintRule[] = [2, 3, 7, 8];
const RULE_ORDER_MUTATION: readonly ConstraintRule[] = [2, 3, 7];

/**
 * Три стойкости группы `resist` (правило 2). Перечислены поимённо, а не собраны обходом
 * `sumConstraint`: правило C5 называет ровно эти три гена, и тем же приёмом `derivePhenotype`
 * перечисляет три флаговых гена. Порядок — по возрастанию индекса.
 */
const RESIST_GENES: readonly number[] = [GENE.resist_kinetic, GENE.resist_oxidative, GENE.resist_enzymatic];

/**
 * Порядок уменьшения при полной нормализации по правилу 3: «уменьшается `size`, затем `hp`» (C5).
 * Это единственное место, где канон задаёт порядок генов явно, вместо общего ранга полной
 * нормализации «наибольший вклад»: по вкладу первым шёл бы `hp`.
 */
const HP_SIZE_ORDER: readonly number[] = [GENE.size, GENE.hp];

/** Индексы всех 22 генов — правимый набор полной нормализации. */
const ALL_GENES: Int8Array = allGeneIndices();

function allGeneIndices(): Int8Array {
  const all = new Int8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) all[i] = i;
  return all;
}

/**
 * Потолок адаптации в промилле: `ceilingA + ceilingB × w`, не выше `ceilingMaxPermille` (§8.15, D17).
 *
 * Аргумент — **завершённая** волна (D202): к моменту эволюции волна `completedWave` уже сыграна, и
 * потолок, посчитанный от следующей, дал бы популяции лишние 0.15 нормированной единицы с первого
 * же поколения. Все три числа — ручки `evolution` (§18.5), в коде их нет.
 */
export function ceiling(tuning: Tuning, completedWave: number): number {
  const evo = tuning.evolution;
  return Math.min(evo.ceilingA + evo.ceilingB * completedWave, evo.ceilingMaxPermille);
}

/**
 * Сумма нормированных отклонений от дикого типа в промилле — левая часть правила 8:
 * `Σ_i |v_i − d_i| / range_i` по всем 22 генам.
 *
 * `range_i` — это `GENE_RANGE[i]`, собранный из `genes.json` (T-0.2.2): для `speed`, `hp`, `size` и
 * `mutability` он равен ровно 1.4 / 3.5 / 1.3 / 1.5, которые C5 называет в самом правиле, а для
 * целочисленных генов — `max − min`. Второй таблицы диапазонов ядру не нужно.
 *
 * Деление — внутри суммы, по каждому гену отдельно: так записана формула, и §17.2 требует
 * `Math.trunc` на каждом делении. Складывать сперва отклонения, а делить потом, нельзя вовсе —
 * знаменатели у генов разные.
 */
export function deviationSumPermille(content: ContentIndex, g: Genome): number {
  let sum = 0;
  for (let i = 0; i < GENE_COUNT; i++) {
    const gene = content.genes[i];
    const deviation = Math.abs(g[i] - toStorage(gene.default, gene.scale));
    sum += Math.trunc((deviation * 1000) / content.GENE_RANGE[i]);
  }
  return sum;
}

/**
 * Нормализация мутации: правит геном слота на месте и трогает только индексы из `mutated` (§7.5).
 *
 * Форма аргументов — псевдокода §8.17 (`normalizeMutation(next, slot, idx, wave)`), а не §7.5
 * (`(child, parent, mutated, wave, content)`): единственный вызывающий — `evolve`, и ядро не
 * аллоцирует внутри шага (дефект Y08 отчёта готовности). От записи §8.17 отличий два, и оба
 * обязательны по решениям владельца от 2026-09-10:
 *
 * - `parentSlot` вместо чтения `pop.parentIndex[slot]`: D203 считает и запас, и крайний результат
 *   («возврат родителя») ОТ РОДИТЕЛЯ, а `evolve` заполняет `parentIndex` строкой ПОСЛЕ вызова
 *   нормализации. Читать поле, которого на момент вызова ещё нет, нельзя, а переставлять строки
 *   псевдокода — значит прятать зависимость;
 * - `limits` вместо `wave`: D202 передаёт в нормализатор уже вычисленные ограничения.
 *
 * `pop` объявлена структурно (`{ genomes }`), как в `genomeAt`: тип `Population` заводит T-0.3.3,
 * и день 3 не должен зависеть от порядка своих же карточек.
 */
export function normalizeMutation(
  content: ContentIndex,
  pop: { readonly genomes: Int32Array },
  slot: number,
  parentSlot: number,
  mutated: Int8Array,
  limits: GenomeLimits,
): void {
  normalize(content, genomeAt(pop, slot), genomeAt(pop, parentSlot), mutated, limits, false);
}

/**
 * Полная нормализация (импорт кода линии, инициализация, пересев) — правила 1–3, 7–10 по всем генам.
 *
 * Базовый геном здесь — дикий тип: полная нормализация вправе свести к нему любой ген, и именно
 * это делает её конечной (D203). Аллокация одного генома на вызов допустима: в тике волны эта
 * функция не работает, её зовут на входе линии в забег.
 */
export function normalizeFull(content: ContentIndex, g: Genome, limits: GenomeLimits): void {
  normalize(content, g, wildTypeGenome(content), ALL_GENES, limits, true);
}

/**
 * Общее тело обеих форм. `baseline` — геном, к которому возвращается дельта (родитель или дикий
 * тип), `adjustable` — правимые гены (`−1` в незанятых местах `mutated`), `full` включает те два
 * места, где канон задаёт полной нормализации собственную процедуру: пропорциональное
 * масштабирование трёх стойкостей (правило 2) и порядок «`size`, затем `hp`» (правило 3).
 */
function normalize(
  content: ContentIndex,
  g: Genome,
  baseline: Genome,
  adjustable: Int8Array | readonly number[],
  limits: GenomeLimits,
  full: boolean,
): void {
  // Правило 1 — клампинг в диапазон.
  for (let k = 0; k < adjustable.length; k++) {
    const i = adjustable[k];
    if (i < 0) continue;
    const gene = content.genes[i];
    g[i] = clamp(g[i], toStorage(gene.min, gene.scale), toStorage(gene.max, gene.scale));
  }

  // Правило 9 — флаговый ген ниже порога сбрасывается в 0 (D204, первое из трёх мест применения).
  for (let k = 0; k < adjustable.length; k++) {
    const i = adjustable[k];
    if (i < 0) continue;
    applyFlagThreshold(content, g, baseline, i, limits, full);
  }

  // Правила 2, 3, 7, 8 — по одному исправлению за проход, с полной перепроверкой после каждого.
  let certificate = deltaSum(g, baseline, adjustable);
  while (certificate > 0) {
    const rule = firstViolated(content, g, limits, full);
    if (rule === 0) return;
    const fixed = fixViolation(content, g, baseline, adjustable, rule, limits, full);
    const next = deltaSum(g, baseline, adjustable);
    if (!fixed || next >= certificate) {
      // Сертификат не уменьшился: исправлять нечего (нарушение принесено базовым геномом).
      // Крайний допустимый результат — базовый геном (D203).
      //
      // Половины условия разные. `!fixed` — рабочая ветка, её проходит геном, нарушение которого
      // принёс базовый геном, а ни один правимый ген его не усугубляет (`pickGene` возвращает −1);
      // она закреплена тестом «нарушение принёс родитель». `next >= certificate` — страховка: при
      // правилах фазы 0 каждое исправление сертификат строго уменьшает (это и есть доказательство
      // конечности из D203), поэтому достижимости у неё сегодня нет, и держится она на случай
      // правила, которое доказательство нарушит. Убрать её — значит поменять зависание на
      // возврат базового генома молча.
      resetTo(g, baseline, adjustable);
      return;
    }
    certificate = next;
  }
}

/**
 * Правило 9 C5 для одного гена (D204). Обнуление само по себе есть изменение гена, поэтому итоговая
 * дельта проверяется относительно базового генома: переход через порог не вправе превысить
 * разрешённую амплитуду, и если допустимого перехода нет, мутация отклоняется — ген возвращается
 * к родителю.
 *
 * **«Разрешённая амплитуда» D204 — это предельный шаг за поколение** (D223):
 * `cap = trunc(amplitudePermille × GENE_RANGE[i] / 1000)`, тот же, которым оператор мутации
 * зажимает розыгрыш (§8.17, §7.4 «максимальная дельта за одно поколение = amplitude × range»).
 * Погасить флаговый ген мутация вправе, когда родительское значение в этот шаг укладывается:
 * `|baseline| ≤ cap`. Не укладывается — мутация отклоняется, ген возвращается к родителю.
 *
 * Прежде здесь стояло прочтение строже: обнуление разрешалось, только если стоило не больше уже
 * разыгранной дельты. Оно давало то же обещание амплитуды, но с побочным эффектом, которого не
 * задумывал никто: ген-выключатель ЗАЛИПАЛ. Родитель с `choke_pause` 0.4 отвергал любую мутацию
 * вниз меньше 0.4 — а слот мутационного бюджета (всего 1–3 гена за поколение) при этом тратился
 * вхолостую. D223 сменил меру на потолок: розыгрыш не пропадает, прыжок остаётся в пределах
 * объявленной амплитуды, и «читерского скачка» P6 не возникает — ген на 3.0 при потолке 0.75
 * по-прежнему не гасится одним касанием.
 *
 * Класс, на котором два прочтения расходятся, узок и выписывается точно: родитель ВЫШЕ порога, но
 * не выше `cap`, а мутация роняет ген в полосу `(0, порог)`. У всех трёх флаговых генов порог равен
 * 0.1 диапазона, поэтому при амплитуде `outbreak` (280 ‰, D334) потолок ровно в 2.8 раза больше порога —
 * родитель 300…840 у `choke_pause`, 100…280 у `tower_fear`, 500…1400 у `latency`. В фазе 0 из трёх
 * разморожен один `choke_pause`, поэтому выпадает класс редко; в фазах 1–2 станет обычным.
 *
 * Полная нормализация порог применяет безусловно: родителя у неё нет, а умолчание всех трёх
 * флаговых генов — ноль, то есть обнуление и здесь приближает геном к дикому типу.
 */
function applyFlagThreshold(
  content: ContentIndex,
  g: Genome,
  baseline: Genome,
  i: number,
  limits: GenomeLimits,
  full: boolean,
): void {
  const gene = content.genes[i];
  if (gene.flagThreshold === undefined) return;
  const value = g[i];
  // `effectiveGeneValue` — общий с `derivePhenotype` источник сравнения с порогом (D204): два
  // независимых сравнения разошлись бы молча, и ген перестал бы обнуляться в одном из мест.
  if (effectiveGeneValue(g, gene) === value) return;
  // Полная нормализация порог применяет безусловно: родителя у неё нет, а умолчание всех трёх
  // флаговых генов — ноль, то есть обнуление и здесь приближает геном к дикому типу.
  const cap = Math.trunc((limits.amplitudePermille * content.GENE_RANGE[i]) / 1000);
  g[i] = full || Math.abs(baseline[i]) <= cap ? 0 : baseline[i];
}

/** Сертификат завершения D203 — сумма модулей дельт по правимым генам. */
function deltaSum(g: Genome, baseline: Genome, adjustable: Int8Array | readonly number[]): number {
  let sum = 0;
  for (let k = 0; k < adjustable.length; k++) {
    const i = adjustable[k];
    if (i < 0) continue;
    sum += Math.abs(g[i] - baseline[i]);
  }
  return sum;
}

/** Возврат правимых генов к базовому геному — нулевое состояние сертификата. */
function resetTo(g: Genome, baseline: Genome, adjustable: Int8Array | readonly number[]): void {
  for (let k = 0; k < adjustable.length; k++) {
    const i = adjustable[k];
    if (i < 0) continue;
    g[i] = baseline[i];
  }
}

/** Левая часть ограничения в единицах хранения генома. */
function measure(content: ContentIndex, g: Genome, rule: ConstraintRule): number {
  if (rule === 2) return g[GENE.resist_kinetic] + g[GENE.resist_oxidative] + g[GENE.resist_enzymatic];
  if (rule === 3) return g[GENE.hp] * g[GENE.size];
  if (rule === 7) return creatureCost(content, g);
  return deviationSumPermille(content, g);
}

/** Правая часть ограничения. Числа игры приходят из контента и от вызывающей стороны (D202). */
function limitOf(content: ContentIndex, rule: ConstraintRule, limits: GenomeLimits): number {
  if (rule === 2) return resistLimit(content);
  if (rule === 3) return HP_SIZE_MAX;
  if (rule === 7) return limits.maxCost;
  return limits.ceilingPermille;
}

/**
 * Предел суммы стойкостей (правило 2) в единицах хранения. Число — поле `sumConstraint.max` гена
 * `resist_kinetic` (§18.5: чисел игры в ядре нет); совпадение поля у всех трёх генов группы
 * держит проверка контента.
 */
function resistLimit(content: ContentIndex): number {
  const gene = content.genes[GENE.resist_kinetic];
  const constraint = gene.sumConstraint;
  if (constraint === undefined) {
    throw new Error('normalize: у resist_kinetic нет sumConstraint — правилу 2 C5 негде взять предел');
  }
  return toStorage(constraint.max, gene.scale);
}

/** Первое нарушенное ограничение в порядке D203, либо 0. Правило 8 — только у полной формы. */
function firstViolated(content: ContentIndex, g: Genome, limits: GenomeLimits, full: boolean): ConstraintRule | 0 {
  const order = full ? RULE_ORDER_FULL : RULE_ORDER_MUTATION;
  for (let k = 0; k < order.length; k++) {
    const rule = order[k];
    if (measure(content, g, rule) > limitOf(content, rule, limits)) return rule;
  }
  return 0;
}

/**
 * Одно исправление одного нарушения. Возвращает `false`, если исправлять нечего — нарушение
 * принесено базовым геномом, и сокращать в нём нечего.
 */
function fixViolation(
  content: ContentIndex,
  g: Genome,
  baseline: Genome,
  adjustable: Int8Array | readonly number[],
  rule: ConstraintRule,
  limits: GenomeLimits,
  full: boolean,
): boolean {
  // Полная нормализация масштабирует три стойкости пропорционально — процедура правила 2 C5.
  if (rule === 2 && full) return scaleResists(content, g);

  const limit = limitOf(content, rule, limits);
  const current = measure(content, g, rule);
  const i = pickGene(content, g, baseline, adjustable, rule, current, full);
  if (i < 0) return false;

  const base = measureWithout(content, g, baseline, i, rule);
  const contribution = current - base;
  if (contribution <= 0) return false;
  const slack = limit - base;
  const delta = g[i] - baseline[i];

  // Предварительная поправка D203. `clamp(slack, 0, contribution)` — то место, где прежняя формула
  // ломалась: при `slack < 0` (нарушает уже база) дельта обнуляется, а не меняет знак.
  let applied = setDelta(
    content,
    g,
    baseline,
    i,
    Math.trunc((delta * clamp(slack, 0, contribution)) / contribution),
    limits,
    full,
  );

  // Для произведения `hp × size` и для нелинейной стоимости формула — только предварительная
  // поправка: настоящее ограничение проверяется действующим `creatureCost` вместе с итоговым
  // округлением, и при неудаче дельта детерминированно уменьшается к базовому геному (D203).
  //
  // **Шаг спуска — двоичный поиск наибольшей допустимой дельты** (D224), а не деление пополам.
  // Этим закрыт дефект H19 отчёта готовности: «три „естественные“ реализации (пополам, на единицу,
  // прямой пересчёт) одинаково соблюдают потолок и дают три разные популяции». Деление пополам
  // стоит столько же по числу шагов, но приземляется на произвольную степень двойки — может дать
  // четверть там, где влезали три восьмых, то есть урезает мутацию сильнее необходимого. Шаг «на
  // единицу» находит максимум точно, но стоит до трёх тысяч итераций на ген, а нормализация
  // зовётся 48 раз на поколение внутри бюджета среза §17.2.
  //
  // «Наибольшая» гарантирована, пока ограничение монотонно по дельте гена; на нынешнем контенте
  // это так — вдоль отрезка от потомка к родителю стоимость монотонна, потому что квадратичные
  // слагаемые стойкостей имеют минимум на границе диапазона. Сломайся монотонность, поиск всё
  // равно вернёт ДОПУСТИМОЕ значение (инвариант держит `lo`), просто не обязательно наибольшее, —
  // то есть хуже деления пополам не станет.
  //
  // Интервал на каждом шаге сокращается вдвое, поэтому поиск конечен и упирается в ноль.
  //
  // Срабатывает спуск сегодня только у правила 7: у произведения `hp × size` мера линейна по
  // правимому гену, а `trunc` может лишь уменьшить результат, поэтому предварительная поправка
  // правила 3 не промахивается никогда (проверено перебором всех 1 060 760 пар `hp × size`
  // аудитом карточки). Правило 3 стоит в условии не «на всякий случай»: D203 называет его в одном
  // ряду со стоимостью, а линейность держится только на нынешней форме ограничения — стоит
  // появиться исключению чемпиона C7 или второму множителю, и промах станет достижимым молча.
  if ((rule === 3 || rule === 7) && applied !== 0 && measure(content, g, rule) > limit) {
    // Инвариант: `hi` ограничение нарушает, `lo` — текущий ответ. Ноль на допустимость намеренно
    // не проверяется: он и есть крайний результат D203 («возврат родителя»), и если нарушение
    // принёс сам родитель, выйти отсюда нечем — это разбирает сертификат внешнего цикла.
    const sign = applied < 0 ? -1 : 1;
    let lo = 0;
    let hi = Math.abs(applied);
    while (hi - lo > 1) {
      const mid = lo + Math.trunc((hi - lo) / 2);
      setDelta(content, g, baseline, i, sign * mid, limits, full);
      if (measure(content, g, rule) > limit) hi = mid;
      else lo = mid;
    }
    applied = setDelta(content, g, baseline, i, sign * lo, limits, full);
  }
  return true;
}

/**
 * Ген, чью мутацию возвращаем: тот, который УСУГУБЛЯЕТ это нарушение (`contribution > 0`, D203), с
 * наибольшим ВКЛАДОМ в него (D221); вторичный ключ — меньший индекс гена (§17.2: сортировка со
 * вторичным ключом; порядок `mutated` задаёт розыгрыш, и опираться на него нельзя).
 *
 * Ранг ОДИН на обе формы, и это решение D221. Прежняя редакция C5 давала форме мутации свой ранг —
 * «`delta` мутировавших генов масштабируется к нулю последовательно, начиная с большего `|delta|`»,
 * — и он сравнивал величины в единицах ХРАНЕНИЯ, а они у генов разные: непрерывный ген хранится в
 * промилле, целочисленный в штуках. Предельный шаг за поколение у `speed` — 350, у `armor_shell` —
 * 7, у `group_size` — 1, то есть непрерывный ген почти всегда «изменился сильнее» целочисленного не
 * потому, что это правда про игру, а потому что у них разные единицы. В фазе 0 перекос почти не
 * виден (из целочисленных разморожен один `group_size`), в фазах 1–2 он стал бы системным.
 *
 * Вклад отвечает на тот вопрос, ради которого шаг и делается: кто виноват в том, что предел
 * перейдён. Он же уже посчитан — без него не отсеять смягчающие, — и он же стоит в правилах 7 и 8
 * полной формы («по убыванию вклада в стоимость», «по убыванию отклонения»), так что две формы
 * перестали ранжировать по-разному. Правилу 3 канон задаёт явный порядок генов, правилу 2 —
 * пропорциональное масштабирование; их D221 не трогает.
 */
function pickGene(
  content: ContentIndex,
  g: Genome,
  baseline: Genome,
  adjustable: Int8Array | readonly number[],
  rule: ConstraintRule,
  current: number,
  full: boolean,
): number {
  const candidates: ArrayLike<number> = rule === 3 && full ? HP_SIZE_ORDER : adjustable;
  let best = -1;
  let bestRank = 0;
  for (let k = 0; k < candidates.length; k++) {
    const i = candidates[k];
    if (i < 0 || g[i] === baseline[i]) continue;
    const contribution = current - measureWithout(content, g, baseline, i, rule);
    if (contribution <= 0) continue;
    if (rule === 3 && full) return i;
    // Вклад строго положителен у дошедшего сюда кандидата (проверен выше), поэтому `bestRank = 0`
    // — пустое начальное состояние, а не значение-кандидат.
    if (contribution > bestRank || (contribution === bestRank && i < best)) {
      best = i;
      bestRank = contribution;
    }
  }
  return best;
}

/**
 * Значение ограничения у кандидата, «у которого выбранный ген возвращён к родителю» (D203) —
 * та самая `base`, от которой считаются и вклад, и запас.
 *
 * Ген подменяется на месте и возвращается обратно: копия генома здесь была бы аллокацией на
 * каждого кандидата каждого исправления.
 */
function measureWithout(content: ContentIndex, g: Genome, baseline: Genome, i: number, rule: ConstraintRule): number {
  const saved = g[i];
  g[i] = baseline[i];
  const base = measure(content, g, rule);
  g[i] = saved;
  return base;
}

/**
 * Записать ген как «базовый плюс дельта» и тут же применить правило 9 (D204: порог проверяется
 * после КАЖДОГО сокращения дельты). Возвращается дельта, которая в итоге легла в геном: правило 9
 * могло её уменьшить до нуля или отклонить мутацию целиком.
 */
function setDelta(
  content: ContentIndex,
  g: Genome,
  baseline: Genome,
  i: number,
  delta: number,
  limits: GenomeLimits,
  full: boolean,
): number {
  g[i] = baseline[i] + delta;
  applyFlagThreshold(content, g, baseline, i, limits, full);
  return g[i] - baseline[i];
}

/**
 * Процедура правила 2 C5 для полной нормализации: «все три масштабируются пропорционально».
 * `trunc` гарантирует, что сумма после масштабирования не превысит предела.
 */
function scaleResists(content: ContentIndex, g: Genome): boolean {
  const limit = resistLimit(content);
  const sum = g[GENE.resist_kinetic] + g[GENE.resist_oxidative] + g[GENE.resist_enzymatic];
  if (sum <= limit) return false;
  for (let k = 0; k < RESIST_GENES.length; k++) {
    const i = RESIST_GENES[k];
    g[i] = Math.trunc((g[i] * limit) / sum);
  }
  return true;
}
