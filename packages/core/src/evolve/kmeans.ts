/**
 * Ниши: k-means++ по 17 признакам фенотипа и стабильные id линий (GDD §8.9, канон C5 «Ниши»,
 * D6, D79, D95, D115, D209, D212).
 *
 * Ниша — это «линия» штамма: от неё зависят квоты отбора (§8.7), доли состава волны (§8.11) и
 * правило «не более одной карты на нишу» (§8.14). Id ниши обязан пережить поколение, иначе линия в
 * досье и на картах меняет имя каждую волну.
 *
 * **Чем этот файл отличается от учебного k-means — тремя местами, и все три названы решением.**
 *
 * 1. **Сопоставление с прошлым поколением — ГЛОБАЛЬНЫЙ жадный выбор пар** (D209): все пары «новый
 *    кластер × прежний id» упорядочиваются по ключу «квадрат расстояния, затем прежний id, затем
 *    индекс нового кластера», и пары разбираются подряд. Последовательный обход новых кластеров,
 *    где каждый берёт себе ближайший свободный прежний id, — это ДРУГОЙ алгоритм, а не другая
 *    запись того же: он даёт другое разбиение даже когда ничьих нет (тест на это стоит рядом).
 * 2. **Пустой кластер получает ЧЛЕНСТВО точки, а не только её координаты** (D209): точка меняет
 *    свой `assign`, донор обязан содержать больше одной точки, и одна точка не отдаётся двум пустым
 *    кластерам в одном восстановлении. Кластер, которому выдали только координаты, оставил бы
 *    донора с прежним числом точек и на следующей итерации схлопнулся бы обратно.
 * 3. **Итерация завершается ПЕРЕСЧЁТОМ ЦЕНТРОИДОВ** (D209). Это не вкус и не микрооптимизация: на
 *    этом стоит вся схема хранения. Центроиды прошлого поколения не хранит ни `Population`, ни
 *    формат реплея (§17.6) — и нового поля не заводится. Прошлые центроиды ВОССТАНАВЛИВАЮТСЯ из
 *    `genomes` и `niches` прошлой популяции вызовом `centroidsOf`, и совпадают они с теми, что
 *    вернул `assignNiches`, ровно потому, что цикл закончился пересчётом. Реплей остаётся
 *    воспроизводимым без единого лишнего байта в чекпоинте.
 *
 * **Число розыгрышей — контракт (D79).** k-means++ тратит ровно `k` обращений к потоку `rng.evo`:
 * первый центроид — один `int(n)` по размеру популяции, каждый следующий — один `int(total)` внутри
 * `weightedPick` по кумулятивной сумме квадратов расстояний до ближайшего уже выбранного центроида.
 * Итерации не тратят ничего. Лишний или пропущенный розыгрыш сдвигает всё последующее поколение.
 *
 * **Чисел игры в файле нет** (§18.5): число ниш приходит из `budget.nicheCount` (D201, D209), число
 * итераций — из ручки `evolution.kmeansIterations` (§8.9: 8), нормировка признаков — из диапазонов
 * `genes.json` (D212, см. `nicheFeatures`). Расстояние — сумма квадратов в целых промилле без
 * весов: вектора весов нет, и это тоже решение (D212).
 *
 * Аллокации здесь допустимы: ниши размечаются раз в поколение, а запрет §17.2 — про тик.
 */

import type { ContentIndex } from '../content/index';
import { genomeAt } from '../genome/genome';
import { NICHE_FEATURE_COUNT, nicheFeatures } from '../genome/quantize';
import { weightedPick } from '../rng/helpers';
import type { Rng } from '../rng/sfc32';

import type { MutationBudget, Population } from './population';

/** Потолок стабильного id: `Population.niches` — `Uint8Array` (§8.3), больше 255 в него не влезет. */
const MAX_NICHE_ID = 255;

/**
 * Признаки всей популяции одним плоским массивом `size × 17` — вход k-means (§8.9).
 *
 * Обход по возрастанию слота (§17.2): порядок точек — это порядок, в котором их видит и розыгрыш
 * центроидов, и тай-брейк «меньший индекс».
 *
 * Экспортируется не ради контракта карточки, а ради граблей той же карточки: восстановление прошлых
 * центроидов — это `centroidsOf(populationFeatures(content, prev), prev.niches, k)`, и второй
 * такой цикл у вызывающей стороны (T-0.3.6) был бы второй копией раскладки точки.
 */
export function populationFeatures(content: ContentIndex, pop: Population): Int32Array {
  const out = new Int32Array(pop.size * NICHE_FEATURE_COUNT);
  for (let slot = 0; slot < pop.size; slot++) {
    out.set(nicheFeatures(content, genomeAt(pop, slot)), slot * NICHE_FEATURE_COUNT);
  }
  return out;
}

/**
 * Квадрат расстояния между точкой `i` и центроидом `c` — сумма квадратов разностей 17 признаков в
 * промилле (§8.9: «расстояние — сумма квадратов в целых (×1000)»).
 *
 * Корня нет нигде: сравнение квадратов даёт тот же порядок, а `isqrt` нужен только средней попарной
 * дистанции центроидов детектора вырождения (§8.10, T-0.8.3).
 *
 * Разряды считаются по ДОСТИЖИМОМУ верху признака, а не по произведению сырых диапазонов: 1000 ‰
 * — потолок и у составного `hp·size/6`, потому что правило 3 C5 держит произведение под шестёркой
 * на каждом геноме, доходящем до k-means (разбор — в шапке `nicheFeatures`). Тогда квадрат разности
 * не больше 1 млн, сумма семнадцати — не больше 17 млн, а кумулятивная сумма по 64 точкам — не
 * больше 1,09 млрд, то есть в Int32 помещается вся.
 */
function dist2(features: Int32Array, i: number, centroids: Int32Array, c: number): number {
  const a = i * NICHE_FEATURE_COUNT;
  const b = c * NICHE_FEATURE_COUNT;
  let sum = 0;
  for (let f = 0; f < NICHE_FEATURE_COUNT; f++) {
    const d = features[a + f] - centroids[b + f];
    sum += d * d;
  }
  return sum;
}

/**
 * Центроиды по разметке: среднее признаков членов кластера, покомпонентно (§8.9).
 *
 * Деление — `Math.trunc` (§17.2), тем же приёмом, каким `evaluateIter` усредняет слагаемые
 * приспособленности по прогонам (D206). Это РЕШЕНИЕ D220, а не умолчание: §8.9 режима округления
 * для центроида не задавал вовсе, и §17.2 давал довод в обе стороны — «деление только `trunc`» за
 * усечение, «округление — единственная функция `roundHalfUp`» за округление. Развилку закрыла
 * однородность с D206: второе правило усреднения в коде одного дня стоило бы дороже смещения.
 *
 * Смещение при этом реально, и его границы стоит знать: признаки неотрицательные, поэтому усечение
 * всегда занижает координату меньше чем на одну тысячную. Оно НЕ накапливается — центры считаются
 * от точек заново на каждой итерации, а не от прошлых центров, — и в сравнениях между центрами
 * почти сокращается, потому что смещены все сразу.
 *
 * Пустой кластер получает нулевую строку. В рабочем цикле это недостижимо — восстановление пустых
 * кластеров отдаёт каждому по точке до пересчёта, — но функция публичная, и вызвать её можно с
 * любой разметкой.
 *
 * @param assign кластер каждой точки; для прошлой популяции это `niches`, то есть стабильные id
 * @param k число кластеров; для прошлой популяции — то же `budget.nicheCount`
 */
export function centroidsOf(features: Int32Array, assign: Uint8Array, k: number): Int32Array {
  const n = pointCount(features);
  if (assign.length < n) {
    throw new RangeError(`centroidsOf: разметка на ${assign.length} точек при ${n} точках признаков (§8.9)`);
  }
  const centroids = new Int32Array(k * NICHE_FEATURE_COUNT);
  const counts = new Int32Array(k);
  for (let i = 0; i < n; i++) {
    const c = assign[i];
    if (c >= k) throw new RangeError(`centroidsOf: точка ${i} отнесена к кластеру ${c} при k = ${k} (§8.9)`);
    counts[c]++;
    const at = i * NICHE_FEATURE_COUNT;
    const to = c * NICHE_FEATURE_COUNT;
    for (let f = 0; f < NICHE_FEATURE_COUNT; f++) centroids[to + f] += features[at + f];
  }
  for (let c = 0; c < k; c++) {
    const count = counts[c];
    const to = c * NICHE_FEATURE_COUNT;
    for (let f = 0; f < NICHE_FEATURE_COUNT; f++) {
      centroids[to + f] = count === 0 ? 0 : Math.trunc(centroids[to + f] / count);
    }
  }
  return centroids;
}

/**
 * k-means++ и `iterations` итераций Ллойда по готовым признакам (§8.9, D79, D209).
 *
 * Порядок одной итерации — разметка, восстановление пустых кластеров, пересчёт центроидов; именно
 * пересчёт стоит последним (D209, см. шапку файла).
 *
 * @param features плоский массив `n × 17` — `populationFeatures`
 * @param k число кластеров: `budget.nicheCount` (D209), не больше числа точек
 * @param iterations `evolution.kmeansIterations` (§8.9: 8)
 * @param rng поток `rng.evo`; тратится ровно `k` розыгрышей (D79)
 */
export function kmeans(
  features: Int32Array,
  k: number,
  iterations: number,
  rng: Rng,
): { assign: Uint8Array; centroids: Int32Array } {
  const n = pointCount(features);
  if (!Number.isInteger(k) || k < 1 || k > n || k > MAX_NICHE_ID + 1) {
    throw new RangeError(`kmeans: k = ${k} вне 1…${Math.min(n, MAX_NICHE_ID + 1)} при ${n} точках (§8.9)`);
  }
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new RangeError(`kmeans: число итераций ${iterations} — целое ≥ 1 (§8.9: 8)`);
  }

  let centroids = seedCentroids(features, n, k, rng);
  const assign = new Uint8Array(n);
  for (let it = 0; it < iterations; it++) {
    assignPoints(features, n, k, centroids, assign);
    fillEmptyClusters(features, n, k, centroids, assign);
    centroids = centroidsOf(features, assign, k); // итерация ЗАКАНЧИВАЕТСЯ пересчётом (D209)
  }
  return { assign, centroids };
}

/**
 * Стабильные id новых кластеров: жадное сопоставление с центроидами прошлого поколения (§8.9, D209).
 *
 * Выбор ГЛОБАЛЬНЫЙ: пары «новый кластер × прежний id» упорядочиваются по ключу «квадрат расстояния,
 * затем прежний id, затем индекс нового кластера» и разбираются подряд; занятый с любой стороны
 * пары пропускается. Тай-брейк — часть ключа, а не отдельная ветка: при равных расстояниях
 * выигрывает меньший прежний id, при равенстве и его — меньший индекс нового кластера.
 *
 * Несопоставленный кластер получает свободный id и тем самым статус «новая линия» (§8.9). Свободный
 * — наименьший не занятый в этом же сопоставлении: id живут в ряду `0 … k−1`, потому что сами же
 * служат индексами строк центроидов при восстановлении из `niches` прошлой популяции.
 *
 * @param next центроиды нового поколения, `k × 17`
 * @param prev центроиды прошлого поколения, `prevK × 17`, индексированные СТАБИЛЬНЫМ id; `null` —
 *             первое поколение, все линии новые
 * @returns стабильный id каждого нового кластера
 */
export function matchNiches(next: Int32Array, prev: Int32Array | null): Uint8Array {
  const k = rowCount(next, 'matchNiches: центроиды нового поколения');
  const prevK = prev === null ? 0 : rowCount(prev, 'matchNiches: центроиды прошлого поколения');

  const ids = new Uint8Array(k);
  const matched = new Uint8Array(k);
  const usedId = new Uint8Array(MAX_NICHE_ID + 1);

  if (prev !== null && prevK > 0) {
    const pairs: { d2: number; prevId: number; cluster: number }[] = [];
    for (let c = 0; c < k; c++) {
      for (let p = 0; p < prevK; p++) pairs.push({ d2: dist2(next, c, prev, p), prevId: p, cluster: c });
    }
    // Ключ сортировки полон: пара (prevId, cluster) у каждой записи своя, поэтому порядок задан
    // однозначно и не зависит от устойчивости самой сортировки.
    pairs.sort((a, b) => a.d2 - b.d2 || a.prevId - b.prevId || a.cluster - b.cluster);
    for (const pair of pairs) {
      if (matched[pair.cluster] === 1 || usedId[pair.prevId] === 1) continue;
      ids[pair.cluster] = pair.prevId;
      matched[pair.cluster] = 1;
      usedId[pair.prevId] = 1;
    }
  }

  for (let c = 0; c < k; c++) {
    if (matched[c] === 1) continue;
    let free = 0;
    while (free <= MAX_NICHE_ID && usedId[free] === 1) free++;
    if (free > MAX_NICHE_ID) throw new RangeError(`matchNiches: свободных id ниш нет (потолок ${MAX_NICHE_ID}, §8.3)`);
    ids[c] = free;
    usedId[free] = 1;
  }
  return ids;
}

/**
 * Разметка популяции по нишам: k-means++ по признакам, стабильные id, запись в `pop.niches` (§8.9).
 *
 * Возвращаемые центроиды переставлены в порядок СТАБИЛЬНЫХ id — то есть ровно в том виде, в каком
 * их вернёт `centroidsOf(populationFeatures(content, pop), pop.niches, k)` на следующем поколении.
 * Без этой перестановки восстановление прошлых центроидов из `genomes` и `niches` (грабля карточки)
 * давало бы другую нумерацию, и линии переименовывались бы каждое поколение.
 *
 * Число ниш берётся из `budget.nicheCount` и НЕ вычисляется по числу различных id (D209): иначе оно
 * оказывалось бы меньше настроенного всякий раз, когда квота ниши не набрана.
 *
 * **Статус «новая линия» после первого поколения структурно недостижим — это названное прочтение, а
 * не недосмотр.** Сложность в фазе 0 задаётся запуском и на ходу не меняется (D213), поэтому
 * `prevK` всегда равно `k`; жадный разбор D209 идёт по ВСЕМ парам полного двудольного графа и
 * порога расстояния не имеет, а при равных размерах сторон такой разбор всегда даёт полное
 * паросочетание. Несопоставленных кластеров не остаётся, и `newNiches` пуст везде, кроме первого
 * поколения (`prev = null`). Недостающее правило — порог «кластер ушёл от прежнего центроида
 * слишком далеко, чтобы считаться той же линией»: его не задают ни §8.9, ни D209, а число это
 * ПРО ИГРУ — от него зависят шаблон `T_CONSOLIDATE`, досье «3 поколения» и правило «не более одной
 * карты на нишу» (§8.9), то есть день 4. Выбирать его здесь нельзя; вопрос вынесен владельцу
 * отчётом задачи, а до ответа статус живёт там, где канон задаёт его однозначно, — на первом
 * поколении.
 *
 * @param prevCentroids центроиды прошлого поколения по стабильным id или `null` на первом поколении
 * @param rng поток `rng.evo`; тратится ровно `k` розыгрышей (D79)
 * @returns центроиды по стабильным id и список id, у которых нет прошлого — «новые линии» (§8.9)
 */
export function assignNiches(
  content: ContentIndex,
  pop: Population,
  prevCentroids: Int32Array | null,
  budget: MutationBudget,
  rng: Rng,
): { centroids: Int32Array; newNiches: number[] } {
  const k = budget.nicheCount;
  if (prevCentroids !== null && prevCentroids.length !== k * NICHE_FEATURE_COUNT) {
    // Прошлые центроиды индексируются стабильным id, а id живут в ряду `0 … k−1`: строка не той
    // длины означает другое число ниш в прошлом поколении, то есть смену сложности на ходу. В фазе
    // 0 этого не бывает (сложность задаётся запуском, D213), и молчаливое продолжение дало бы id
    // вне ряда центроидов — то есть развал восстановления из `niches` на следующем поколении.
    throw new RangeError(
      `assignNiches: прошлых центроидов ${prevCentroids.length / NICHE_FEATURE_COUNT} при nicheCount = ${k} (D209)`,
    );
  }

  const features = populationFeatures(content, pop);
  const { assign, centroids } = kmeans(features, k, content.tuning.evolution.kmeansIterations, rng);
  const ids = matchNiches(centroids, prevCentroids);

  for (let slot = 0; slot < pop.size; slot++) pop.niches[slot] = ids[assign[slot]];

  const byId = new Int32Array(k * NICHE_FEATURE_COUNT);
  const isNew = new Uint8Array(k);
  const prevK = prevCentroids === null ? 0 : prevCentroids.length / NICHE_FEATURE_COUNT;
  for (let c = 0; c < k; c++) {
    const id = ids[c];
    byId.set(centroids.subarray(c * NICHE_FEATURE_COUNT, (c + 1) * NICHE_FEATURE_COUNT), id * NICHE_FEATURE_COUNT);
    // Сопоставленные id — это id прошлого поколения, то есть ряд `0 … prevK−1`; всё, что выше, —
    // свободный id, выданный несопоставленному кластеру, а он и есть «новая линия» (§8.9).
    if (id >= prevK) isNew[id] = 1;
  }
  const newNiches: number[] = [];
  for (let id = 0; id < k; id++) if (isNew[id] === 1) newNiches.push(id);

  return { centroids: byId, newNiches };
}

/**
 * Сколько РАЗЛИЧНЫХ ниш в популяции сейчас.
 *
 * ⚠ Это наблюдение о разметке, а не число ниш отбора. Квоты §8.7, доли состава §8.11 и мягкие меры
 * §8.10 берут `k` из `budget.nicheCount` и только оттуда (D209): вычисленное по разметке число
 * меньше настроенного всякий раз, когда кластер схлопнулся, и квоты поехали бы следом. Читатели
 * этой функции — индикатор разнообразия (§9) и отчёты.
 */
export function nicheCount(pop: Population): number {
  const seen = new Uint8Array(MAX_NICHE_ID + 1);
  let count = 0;
  for (let slot = 0; slot < pop.size; slot++) {
    const id = pop.niches[slot];
    if (seen[id] === 0) {
      seen[id] = 1;
      count++;
    }
  }
  return count;
}

/** Число точек в плоском массиве признаков; длина не по 17 — ошибка вызывающей стороны, а не ноль. */
function pointCount(features: Int32Array): number {
  return rowCount(features, 'признаки');
}

/** Число строк по 17 признаков в плоском массиве. */
function rowCount(flat: Int32Array, what: string): number {
  if (flat.length === 0 || flat.length % NICHE_FEATURE_COUNT !== 0) {
    throw new RangeError(`${what}: длина ${flat.length} не кратна ${NICHE_FEATURE_COUNT} признакам (§8.9)`);
  }
  return flat.length / NICHE_FEATURE_COUNT;
}

/**
 * Инициализация k-means++ (§8.9, D79): первый центроид — один `int(n)`, каждый следующий — один
 * розыгрыш `weightedPick` по кумулятивной сумме квадратов расстояний до ближайшего уже выбранного.
 *
 * Ровно `k` обращений к потоку, и порядок их такой же: сначала первый центроид, потом остальные по
 * возрастанию номера. Уже выбранная точка имеет нулевой квадрат расстояния и повторно не выбирается
 * — это держится строгим сравнением внутри `weightedPick` (D209), а не отдельной проверкой.
 */
function seedCentroids(features: Int32Array, n: number, k: number, rng: Rng): Int32Array {
  const centroids = new Int32Array(k * NICHE_FEATURE_COUNT);
  const copyPoint = (point: number, to: number): void => {
    centroids.set(features.subarray(point * NICHE_FEATURE_COUNT, (point + 1) * NICHE_FEATURE_COUNT), to);
  };

  copyPoint(rng.int(n), 0); // розыгрыш 1 — первый центроид
  const nearest = new Int32Array(n);
  for (let i = 0; i < n; i++) nearest[i] = dist2(features, i, centroids, 0);

  const cum = new Int32Array(n);
  for (let c = 1; c < k; c++) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      total += nearest[i];
      cum[i] = total;
    }
    const point = weightedPick(rng, cum, n); // розыгрыш c + 1 — очередной центроид
    copyPoint(point, c * NICHE_FEATURE_COUNT);
    for (let i = 0; i < n; i++) {
      const d = dist2(features, i, centroids, c);
      if (d < nearest[i]) nearest[i] = d;
    }
  }
  return centroids;
}

/** Каждая точка — к ближайшему центроиду; при равенстве расстояний выигрывает меньший индекс (§8.9). */
function assignPoints(features: Int32Array, n: number, k: number, centroids: Int32Array, assign: Uint8Array): void {
  for (let i = 0; i < n; i++) {
    let best = 0;
    let bestD = dist2(features, i, centroids, 0);
    for (let c = 1; c < k; c++) {
      const d = dist2(features, i, centroids, c);
      if (d < bestD) {
        // Строгое «меньше» и есть тай-брейк: при равенстве кластер не меняется, то есть остаётся
        // меньший индекс (§8.9).
        bestD = d;
        best = c;
      }
    }
    assign[i] = best;
  }
}

/**
 * Восстановление пустых кластеров (§8.9, D209): пустому достаётся точка с наибольшим расстоянием до
 * СВОЕГО центроида, при равенстве — меньший индекс.
 *
 * Три условия решения D209, каждое отдельной строкой ниже: (1) точка меняет членство, а не только
 * даёт координаты; (2) донор обязан содержать больше одной точки — иначе он опустеет сам; (3) одна
 * точка не отдаётся двум пустым кластерам в одном восстановлении.
 *
 * Донора может не быть вовсе (все кластеры по одной точке) — тогда кластер остаётся пустым, и
 * `centroidsOf` даст ему нулевую строку. В рабочем цикле это недостижимо: точек 64, кластеров ≤ 5.
 *
 * Условия (2) и (3) перекрываются, и это названо здесь, чтобы `moved` не сняли как лишний: после
 * переноса счётчик кластера-получателя равен единице, поэтому та же точка отсеклась бы и условием
 * (2). D209 называет оба запрета, и оба стоят в коде — второй замок на той же двери, а не мёртвая
 * строка; снять его значит оставить правило держаться на совпадении.
 */
function fillEmptyClusters(
  features: Int32Array,
  n: number,
  k: number,
  centroids: Int32Array,
  assign: Uint8Array,
): void {
  const counts = new Int32Array(k);
  for (let i = 0; i < n; i++) counts[assign[i]]++;

  const moved = new Uint8Array(n);
  for (let c = 0; c < k; c++) {
    if (counts[c] > 0) continue;
    let best = -1;
    let bestD = -1;
    for (let i = 0; i < n; i++) {
      if (moved[i] === 1) continue; // (3) одна точка — одному пустому кластеру
      if (counts[assign[i]] <= 1) continue; // (2) донор обязан остаться непустым
      const d = dist2(features, i, centroids, assign[i]);
      // Строгое «больше» — тай-брейк «меньший индекс» при равных расстояниях (§8.9).
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    if (best < 0) continue;
    counts[assign[best]]--;
    assign[best] = c; // (1) членство, а не только координаты
    counts[c] = 1;
    moved[best] = 1;
  }
}
