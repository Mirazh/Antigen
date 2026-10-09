/**
 * Шаг поколения μ+λ: элита в слоты 0–15, три потомка на родителя в слоты 16–63 (GDD §8.7, §8.8,
 * §8.17, канон C6, D26, D89, D202, D208).
 *
 * **Правило, которое ломается тихо и всплывает только на дне 4:** `elite[i]` кладётся в слот `i`, а
 * не «элита в слоты 0–15 в каком-нибудь порядке». На этом стоит D26 — `MutationCard.id` =
 * `w{wave}-e{eliteIndex}`, и `composeWave` находит геном карты по слоту БЕЗ ПОИСКА. Карт на дне 3
 * ещё нет, поэтому нарушение здесь не всплывёт ничем: волна соберётся, тесты позеленеют, а на дне 4
 * карта покажет чужой геном. Правило закреплено тестом явно.
 *
 * **Приспособленность едет вместе с геномом.** Запись слота `i` новой популяции — это запись слота
 * `elite[i]` прошлой (§8.7: «элиты копируются в слоты 0–15 с переупорядоченной
 * приспособленностью»). Перепутав, оценка досталась бы чужому слоту, и взвешенная выборка состава
 * волны (§8.11) считала бы чужое число приспособленностью генома. Запись переносится ссылкой, а не
 * копией: `Fitness` прошлого поколения никто не меняет на месте, а копия завела бы второй экземпляр
 * телеметрии на каждый слот.
 *
 * **Оператор мутации здесь не пишется второй раз.** §8.17 разыгрывает мутацию своими руками, но
 * канон C6 объявляет один штатный оператор на три места («иммигранты … генерируются тем же
 * оператором»), и он уже написан T-0.3.3. «Дословно» читается как «тот же порядок шагов и те же
 * формулы»: вторая копия разошлась бы с первой не значениями, а числом и порядком обращений к
 * потоку — а это по D79 определяет всю дальнейшую последовательность.
 *
 * **Число розыгрышей — контракт (D79):** `1 + 2k + c` обращений к `rng.evo` на потомка, и все они
 * внутри `mutateInto`. Своих розыгрышей `evolve` не делает ни одного; обход слотов — по возрастанию
 * (§17.2), потому что порядок слотов и есть порядок обращений к потоку. Иммигранты мягких мер
 * порождаются тем же оператором и идут по потоку ПОСЛЕ всех потомков (D336).
 *
 * **Чисел игры в файле нет** (§18.5): μ — `population.eliteCount`, λ — остаток слотов, потомков на
 * родителя — их частное. Бюджет генов и амплитуда приходят из `MutationBudget` (D201, D213),
 * ограничения нормализации — готовыми числами (D202).
 */

import type { ContentIndex } from '../content/index';
import { wildTypeGenome } from '../genome/genome';
import type { GenomeLimits } from '../genome/normalize';
import type { Rng } from '../rng/sfc32';
import type { GroupTelemetry } from '../sim/telemetry';
import { emptyTelemetryLike } from '../sim/telemetry';

import type { DiversityState } from './diversity';
import { immigrantSlots, smallestNiche } from './diversity';
import type { Fitness } from './fitness';
import { UNEVALUATED } from './fitness';
import type { MutationBudget, Population } from './population';
import { copyGenome, emptyPopulation, mutateInto } from './population';

/**
 * Новое поколение и переупорядоченная приспособленность — псевдокод §8.17 в порядке его шагов.
 *
 * **Расхождений с сигнатурой C6 ровно два, и оба вынужденные; править надо документ.** Канон
 * объявляет `evolve(population, fitness, elite, budget, wave, rng)`, карточка — её же плюс
 * `diversity`.
 *
 * 1. `content` — его требует штатный оператор мутации (T-0.3.3): диапазоны генов, границы
 *    изменчивости и стоимость живут в контенте, а не в ядре (§18.5). Без него функция неисполнима
 *    вовсе; преамбула §8.17 перечисляет получателей `content` поимённо и `evolve` в ней пропущен.
 * 2. `limits` вместо `wave` — D202 дословно: «в нормализатор передаются уже вычисленные ограничения
 *    (потолок адаптации и максимальная стоимость), а не номер волны». Одно число `wave` не несёт
 *    обе величины сразу: потолок считается от ЗАВЕРШЁННОЙ волны, предел стоимости — от бюджета
 *    оценки СЛЕДУЮЩЕЙ. Тем же расхождением живут `mutateInto` и `initialPopulation` (T-0.3.3).
 *
 * Третьего расхождения — параметра `Layout` — здесь нет сознательно: длины нулевых массивов записи
 * «не оценён» (D208) берутся у соседней записи того же массива `Fitness` через `emptyTelemetryLike`,
 * и новый параметр ради одних только длин не нужен.
 *
 * `diversity` стоит последним параметром и несёт память мягких мер §8.10, уже продвинутую шагом
 * поколения на ЭТОЙ популяции (T-0.8.3): пока `softPressure` включён, потомки самой малой ниши
 * мутируют `min(3, budget.genes + 1)` генами (мера (б)), а `evolution.immigrants` последних мест
 * списка элиты занимают иммигранты (мера (в), D27, D336). Мера (а), «жёсткие квоты», в фазу 0 не
 * входит (D336) и живёт в отборе, а не здесь.
 */
export function evolve(
  content: ContentIndex,
  population: Population,
  fitness: readonly Fitness[],
  elite: Int16Array,
  budget: MutationBudget,
  limits: GenomeLimits,
  rng: Rng,
  diversity: DiversityState,
): { population: Population; fitness: Fitness[] } {
  const size = population.size;
  const mu = population.eliteCount;
  const lambda = size - mu;

  if (fitness.length !== size) {
    throw new RangeError(`evolve: приспособленностей ${fitness.length} при ${size} слотах популяции (§8.7)`);
  }
  if (elite.length !== mu) {
    throw new RangeError(`evolve: элиты ${elite.length} при μ = ${mu} (§8.7: select возвращает μ индексов)`);
  }
  if (mu < 1 || lambda < 1 || lambda % mu !== 0) {
    // λ = 48 при μ = 16 — это ровно три потомка на родителя (§8.7). Неделимость означала бы, что
    // часть родителей даёт больше потомства, чем другая, то есть другое давление отбора.
    throw new RangeError(`evolve: λ = ${lambda} не делится на μ = ${mu} (§8.7: каждый родитель даёт λ/μ потомков)`);
  }
  // Образец длин для записей «не оценён» (D208): соседняя запись того же массива. Берётся ДО цикла
  // и один раз — длины у всех 64 записей одни и те же, их задали расстановка и биом при оценке.
  const shape = fitness[0].telemetry;

  const next = emptyPopulation(population.generation + 1);
  const stride = mutatedStride(next);
  const reordered: Fitness[] = new Array<Fitness>(size);

  // 1. Элита → слоты 0–15, `elite[i]` в слот `i` (§8.17, D26).
  for (let i = 0; i < mu; i++) {
    const from = elite[i];
    if (from < 0 || from >= size) {
      throw new RangeError(`evolve: элита ${i} указывает на слот ${from} вне популяции из ${size} слотов (§8.7)`);
    }
    copyGenome(population, from, next, i);
    // Журнал элиты пуст: она не потомок этого поколения, объяснять в ней нечего (§8.3). Обе строки
    // стоят явно, как в §8.17, а не держатся на том, чем `emptyPopulation` заполняет массивы.
    next.parentIndex[i] = -1;
    next.mutatedGenes.fill(-1, i * stride, (i + 1) * stride);
    next.niches[i] = population.niches[from];
    reordered[i] = fitness[from];
  }

  // Мера (б) §8.10: пока мягкие меры включены (`diversity.softPressure` — его решает шаг поколения по
  // H этой популяции, T-0.8.3), потомки самой малой ниши мутируют по `min(3, budget.genes + 1)` генам.
  // Малая ниша считается по распределению ВСЕЙ оценённой популяции ДО отбора, то есть по `population.niches`
  // входа, а не по нишам элиты нового поколения (D209). Выключены меры — бюджет у всех один.
  const soft = diversity.softPressure;
  const small = soft ? smallestNiche(population.niches, budget.nicheCount) : -1;
  const perParent = Math.trunc(lambda / mu);

  // 2. Каждый родитель → `λ/μ` потомков, слоты 16–63. Обход по возрастанию слота (§17.2): порядок
  // слотов — это порядок обращений к потоку `rng.evo` (D79).
  for (let parent = 0; parent < mu; parent++) {
    for (let child = 0; child < perParent; child++) {
      const slot = mu + parent * perParent + child;
      const genes = soft && next.niches[parent] === small ? Math.min(stride, budget.genes + 1) : budget.genes;
      const mutated = mutateInto(content, next, slot, parent, genes, budget, limits, rng);
      next.parentIndex[slot] = parent;
      next.mutatedGenes.set(mutated, slot * stride);
      // `next.niches[slot]` НЕ присваивается: §8.17 ставит `niches` только элите, и разметку слотов
      // 16–63 выдаёт k-means шага 2 следующего поколения. Читателей до него нет — `smallestNiche`
      // и «самая малая ниша» берутся по распределению ВСЕЙ оценённой популяции до отбора, а число
      // ниш — из `budget.nicheCount` (D209); `composeWave` выбирает только из слотов 0 … μ−1 (C6).
      // Правило «ниша потомка = ниша родителя» выглядит разумным, но это состояние сущности, а не
      // раскладка кода: его нет ни в §8.17, ни в C6, ни в D201–D217, и вопрос возвращён владельцу.
      reordered[slot] = unevaluated(shape);
    }
  }

  // 3. Мера (в) §8.10 (D27, D336): иммигранты вместо последних мест списка элиты — ПОСЛЕ потомков, как
  // в §8.17: иммигрант, порождающий потомков до первой оценки, был бы вторым отличием от псевдокода.
  // План (`immigrantSlots`) известен конвейеру ещё до шага объяснения (D210), здесь он применяется.
  const replaced = immigrantSlots(content.tuning, diversity, mu);
  if (replaced.length > 0) {
    // Родителя потомков заменённой элиты в её слоте больше нет: `parentIndex` на него показал бы карте
    // следующего поколения чужую дельту и чужой прирост, поэтому потомки остаются в популяции без
    // происхождения — `parentIndex = −1` и пустой журнал, как у дикого типа (D336, §8.14).
    const gone = new Uint8Array(mu);
    for (const slot of replaced) gone[slot] = 1;
    for (let slot = mu; slot < size; slot++) {
      const parent = next.parentIndex[slot];
      if (parent >= 0 && gone[parent] === 1) {
        next.parentIndex[slot] = -1;
        next.mutatedGenes.fill(-1, slot * stride, (slot + 1) * stride);
      }
    }
    // Иммигрант — дикий тип плюс штатная мутация с бюджетом поколения, тем же оператором и теми же
    // ограничениями, что у потомков (C6). Оператор рождает потомка в соседнем слоте ТОЙ ЖЕ популяции, а
    // в `next` дикого типа нет, поэтому он строится в черновой популяции: родитель — слот 0, потомок —
    // слот 1. Розыгрыши идут после всех потомков, по возрастанию слота (D79, §17.2).
    const scratch = emptyPopulation(next.generation);
    scratch.genomes.set(wildTypeGenome(content), 0);
    for (const slot of replaced) {
      const mutated = mutateInto(content, scratch, 1, 0, budget.genes, budget, limits, rng);
      copyGenome(scratch, 1, next, slot);
      // `−1` — не «слот родителя»: у иммигранта его нет (§8.3). Ниша остаётся меткой заменённой элиты
      // до k-means следующего поколения; на состав волны это не влияет — `value = −1`, `composeWave`
      // берёт только оценённых.
      next.parentIndex[slot] = -1;
      next.mutatedGenes.set(mutated, slot * stride);
      reordered[slot] = unevaluated(shape);
    }
  }

  return { population: next, fitness: reordered };
}

/**
 * Запись «не оценён» для только что рождённого потомка (§8.17: `f2[slot] = UNEVALUATED`).
 *
 * Собирается на каждый слот заново, и это решение D208: «общий замороженный экземпляр `UNEVALUATED`
 * с массивами нулевой длины не заводится — каждая неоценённая запись создаётся своей, со значением
 * −1 и правильно размеренными нулевыми массивами». Причина названа там же: общий экземпляр — это
 * разделяемое изменяемое состояние в структуре, которую кодек популяции (D122) сериализует
 * поштучно, и особый случай нулевых длин пришлось бы держать в кодеке вечно.
 */
function unevaluated(shape: GroupTelemetry): Fitness {
  return {
    value: UNEVALUATED,
    coreDamage: 0,
    progress: 0,
    lifetime: 0,
    absorbed: 0,
    penalty: 0,
    telemetry: emptyTelemetryLike(shape),
  };
}

/**
 * Мест в журнале мутаций одного слота — `mutatedGenes.length / size` (§8.3: 64 × 3).
 *
 * Считается по самой популяции, а не пишется числом: раскладку журнала задаёт `emptyPopulation`
 * (T-0.3.3), и вторая запись той же тройки разошлась бы с первой молча — запись за границу строки
 * типизированный массив глотает без ошибки.
 */
function mutatedStride(pop: Population): number {
  return Math.trunc(pop.mutatedGenes.length / pop.size);
}
