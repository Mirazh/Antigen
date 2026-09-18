/**
 * Слой «кто виноват» карты мутации (T-0.4.1): атрибуция телеметрии, имя линии, ближайший ориентир и
 * подсказки контрмер. Канон C6 («Формулы плейсхолдеров», «Выбор шаблона»), GDD §8.14, §8.9.
 *
 * Здесь кончается арифметика и начинается язык: наружу уходят только id с префиксом пространства
 * (D37) и целые числа в промилле (D128), а человекочитаемый текст собирает i18n по ключам
 * `niche.<признак>.name` и `landmark.<id>` — в ядре его нет и не будет (§24.3).
 *
 * Типы `Attribution` и `CounterHint` объявлены T-0.2.3 рядом с `MutationCard` (`sim/wave-spec.ts`)
 * и здесь только наполняются: канон C6 объявляет их дословно, и вторая копия объявления
 * разъехалась бы с первой молча.
 */

import type { BiomeData, Landmark } from '../content/biome';
import type { ContentIndex } from '../content/index';
import { centroidsOf, populationFeatures } from '../evolve/kmeans';
import type { Population } from '../evolve/population';
import { GENE, wildTypeGenome } from '../genome/genome';
import { NICHE_FEATURE_COUNT, nicheFeatures } from '../genome/quantize';
import type { Layout } from '../sim/layout';
import type { GroupTelemetry } from '../sim/telemetry';
import type { Attribution, CounterHint } from '../sim/wave-spec';

/**
 * Арсенал забега — то, что игроку открыто и то, что у него уже стоит (D114: `explain` принимает его
 * седьмым входом конвейера).
 *
 * Форма записи выбрана мной: канон называет состав («есть в арсенале забега», «ещё не куплена»), но
 * не тип. Два плоских списка id вместо множеств — потому что §17.2 запрещает обход `Map` и `Set`
 * без явной сортировки, а порядок проверки контрмер задан колонкой C5, а не порядком арсенала:
 * списки здесь только опрашиваются на принадлежность и ни разу не обходятся ради порядка.
 *
 * Валидации id по `content.towers` тут нет намеренно: колонка C5 называет вакцины, улучшения и зоны
 * фаз 1–2 (`vaccine:memory_serum`, `upgrade:b_cell.a1`), которых в контенте фазы 0 нет и не будет,
 * — сверка с индексом контента роняла бы подсказки на шести прототипных генах из восьми.
 */
export interface Arsenal {
  /** id контрмер, открытых в забеге, с префиксом пространства (D37): §6.2 плюс `biopsy` и `action:*`. */
  unlocked: readonly string[];
  /** id уже купленного и поставленного — в фазе 0 это типы башен из того же `Layout`. */
  placed: readonly string[];
}

// ── Атрибуция: башня, маршрут, доля ───────────────────────────────────────────────────────────

/** Доля считается в промилле (D231); до целых процентов её округляет `buildParams` по D127. */
const PERMILLE = 1000;

/**
 * Кто виноват в приросте приспособленности: башня с максимумом `deathsByTower`, маршрут с
 * максимумом `leakByRoute` и доля победителя (C6, §8.14).
 *
 * Четыре правила, каждое из которых — решение, а не вкус:
 *
 * - **D234, поля независимы.** `tower` есть тогда и только тогда, когда в `deathsByTower` нашёлся
 *   положительный элемент, `route` — тогда и только тогда, когда положительный элемент есть в
 *   `leakByRoute`. Argmax по массиву нулей вернул бы индекс 0 — «все смерти от макрофага» про
 *   группу, которую макрофаг ни разу не видел, — и карта соврала бы против столпа P-B.
 * - **D231, знаменатель доли — сумма того же массива**, а не размер группы: `deathsByTower[t] /
 *   Σ deathsByTower` при атрибуции на башню, `leakByRoute[r] / Σ leakByRoute` при атрибуции на
 *   маршрут, нулевая сумма даёт 0. Деление — `Math.trunc` (§17.2), и на долях с остатком это
 *   наблюдаемо: 2 из 3 дают 666 ‰, а не 667.
 * - **D241, `share` — доля ПЕРВИЧНОГО поля**, и первично `tower`, когда оно есть, иначе `route`.
 *   Поля стоят оба (D234), а доля в `Attribution` одна, и приоритет «сначала башня» действует
 *   ровно на неё и ни на что больше. Плейсхолдер же всегда считается от массива, который НАЗЫВАЕТ:
 *   `{death_share}` — от `deathsByTower`, `{leak_share}` — от `leakByRoute`. Отсюда обязанность
 *   соседа: шаблон карты выбирается ГЕНОМ, а не атрибуцией, поэтому `{leak_share}` при
 *   определённой башне `buildParams` (T-0.4.3) считает САМ из `leakByRoute[attribution.route]` по
 *   сумме своего массива и `attribution.share` для него не читает. Читал бы — карта гена
 *   `path_preference` («предпочитают {route_name} — там утекало {leak_share}%») напечатала бы при
 *   ненулевых смертях долю СМЕРТЕЙ, то есть ложное число; случай штатный, замер D231 («12 убито,
 *   12 утекло») ровно таков.
 * - **тай-брейк — меньший индекс** (§17.2): сравнение строгое, поэтому первый максимум остаётся.
 *
 * Башня возвращается **типом** (`tower:neutrophil`), а не экземпляром, — так объявлен
 * `Attribution` в каноне C6. Клетку атрибутированной башни, от которой D148 считает `{landmark}`,
 * ищет `buildParams` (T-0.4.3) в `Layout.towers`.
 *
 * @param tel телеметрия группы, накопленная по сидам (`Fitness.telemetry`)
 * @param layout расстановка: индекс `deathsByTower` — позиция в `Layout.towers`, не слот `SimState`
 * @param biome биом расстановки: из него берутся теги входов — область определения `leakByRoute`
 */
export function attribute(tel: GroupTelemetry, layout: Layout, biome: BiomeData): Attribution {
  const deaths = tel.deathsByTower;
  let tower = -1;
  // Обе длины в условии, хотя `emptyTelemetry` размеряет массив по той же расстановке: телеметрия
  // приходит из `Fitness`, то есть от другого вызова, и победитель, которому не нашлось башни, дал
  // бы `layout.towers[i].type` из воздуха.
  for (let i = 0; i < deaths.length && i < layout.towers.length; i++) {
    if (deaths[i] > 0 && (tower < 0 || deaths[i] > deaths[tower])) tower = i;
  }

  const leaks = tel.leakByRoute;
  let route = -1;
  for (let r = 0; r < leaks.length; r++) {
    // Тег, которого нет ни у одного входа биома, маршрутом не является (D233: область определения
    // `leakByRoute` — теги клеток ВХОДОВ), и по D234 такое поле не выставляется: ориентира вида
    // `route` с этим тегом не существует, то есть карта была бы непечатаема. На рабочей телеметрии
    // проверка ничего не меняет — шаг утечки считает тег по клетке входа, — она держит границу.
    if (leaks[r] <= 0 || !isEntranceTag(biome, r)) continue;
    if (route < 0 || leaks[r] > leaks[route]) route = r;
  }

  const result: Attribution = { share: 0 };
  if (tower >= 0) {
    result.tower = layout.towers[tower].type;
    result.share = shareOf(deaths, tower);
  }
  if (route >= 0) {
    result.route = route;
    // Доля маршрута попадает в `share` только когда маршрут первичен, то есть башни нет (D241).
    // Стоят оба — `share` остаётся долей смертей, а `{leak_share}` считает `buildParams` из
    // `leakByRoute` сам: это не потеря числа, а отказ хранить два разных числа в одном поле.
    if (tower < 0) result.share = shareOf(leaks, route);
  }
  return result;
}

/** Доля элемента в сумме своего массива, в промилле (D231); нулевая сумма даёт 0. */
function shareOf(values: Int32Array, index: number): number {
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  if (sum <= 0) return 0;
  return Math.trunc((values[index] * PERMILLE) / sum);
}

/** Несёт ли хоть один вход биома этот `routeTag` (D233). */
function isEntranceTag(biome: BiomeData, tag: number): boolean {
  const spawns = biome.spawns;
  for (let i = 0; i < spawns.length; i++) {
    if (biome.routeTag[spawns[i].y * biome.width + spawns[i].x] === tag) return true;
  }
  return false;
}

// ── Имя линии ─────────────────────────────────────────────────────────────────────────────────

/**
 * Ген каждого из 17 признаков ниши, в порядке §8.9 — та же раскладка, что у `nicheFeatures`.
 *
 * Таблица нужна потому, что имя линии пишется идентификатором ПРИЗНАКА (D229), а признак знает
 * только свой номер: `niche:<признак>` собирается из id гена без префикса, и у составного признака
 * `hp·size/6` это `hp` — тот ген, чьё имя D229 и назвал «Живучими». Строк с именами генов здесь
 * нет: id приходят из `genes.json` (§18.5), в коде живёт только соответствие «признак → ген».
 *
 * Это ВТОРАЯ копия раскладки §8.9: первая — порядок присваиваний в `nicheFeatures`. Держать их
 * вместе нечем (раскладка там — код, а не данные), поэтому длина закреплена типом: тип требует
 * ровно `NICHE_FEATURE_COUNT` строк, и вставка восемнадцатого признака в `nicheFeatures` без
 * строки здесь не соберётся. Перестановку строк внутри таблицы тип не ловит — её ловит табличный
 * тест по всем семнадцати признакам в `explain.test.ts`, где ожидаемые id выписаны отдельным
 * списком.
 */
const NICHE_FEATURE_GENES: readonly number[] & { readonly length: typeof NICHE_FEATURE_COUNT } = [
  GENE.speed,
  GENE.hp,
  GENE.resist_kinetic,
  GENE.resist_oxidative,
  GENE.resist_enzymatic,
  GENE.armor_shell,
  GENE.regen,
  GENE.resist_signal,
  GENE.tower_fear,
  GENE.decoy,
  GENE.swarm,
  GENE.burrow,
  GENE.split_on_death,
  GENE.camouflage,
  GENE.spores,
  GENE.toxin,
  GENE.latency,
] as const;

/**
 * Порог имени линии, промилле (D115): отклонение меньше него имени не даёт. Это не ручка настройки
 * — `tuning.json` его не содержит, — а число решения, как пороги детекторов §8.15.
 */
const NICHE_NAME_THRESHOLD = 100;

/** Запасное имя линии, у которой ни один признак не поднялся над порогом (D115, D229). */
const NICHE_GENERIC = 'niche:generic';

/**
 * Имя линии по её центроиду: `niche:<признак>` с максимальным отклонением от дикого типа (D115 в
 * редакции D229 и D235).
 *
 * Отклонение берётся **со знаком** (D235): `d_f = c_f − w_f`, где `w_f` — тот же признак генома
 * дикого типа, посчитанный тем же `nicheFeatures`, чтобы усечение у обоих операндов было одно.
 * Признак, ушедший вниз, имени не даёт никогда — у всех девяти имён D229 направление зашито в само
 * слово, и «Бегуны» про медленную линию были бы ложью. Направление игроку сообщает не заголовок, а
 * `{delta_signed}` блока «Что изменилось».
 *
 * Центроид не принимается аргументом, а считается здесь: `assignNiches` гарантирует, что её
 * центроиды переставлены в порядок стабильных id, то есть равны
 * `centroidsOf(populationFeatures(content, pop), pop.niches, k)` бит в бит, — а лишний параметр
 * развёл бы два источника одной величины.
 *
 * `k` в сигнатуре нет, и вывести его из разметки — единственное, что здесь можно: `budget` до этого
 * места не доходит. Берётся `max(niches) + 1`, то есть ровно столько строк, сколько нужно
 * `centroidsOf`, чтобы не отвергнуть разметку; запрет D209 («не выводить k из разметки») говорит о
 * ЧИСЛЕ КЛАСТЕРОВ k-means, а не о длине таблицы центроидов, и пустые ниши имени не ищут.
 *
 * @param niche стабильный id ниши — поле `MutationCard.niche`
 */
export function nicheName(population: Population, content: ContentIndex, niche: number): string {
  let k = 0;
  for (let slot = 0; slot < population.size; slot++) {
    if (population.niches[slot] + 1 > k) k = population.niches[slot] + 1;
  }
  if (niche < 0 || niche >= k) {
    throw new RangeError(`nicheName: ниши ${niche} нет в популяции (размечено ${k} ниш, §8.9)`);
  }

  const centroids = centroidsOf(populationFeatures(content, population), population.niches, k);
  const wild = nicheFeatures(content, wildTypeGenome(content));
  const at = niche * NICHE_FEATURE_COUNT;

  let best = -1;
  let bestDelta = 0;
  // Разность считается одним выражением на все 17 признаков, включая нулевой: вторая форма для
  // первого признака — это второе место, где знак D235 можно потерять. Сравнение строгое: при
  // равенстве остаётся меньший индекс признака (D115).
  for (let f = 0; f < NICHE_FEATURE_COUNT; f++) {
    const delta = centroids[at + f] - wild[f];
    if (best < 0 || delta > bestDelta) {
      best = f;
      bestDelta = delta;
    }
  }
  if (bestDelta < NICHE_NAME_THRESHOLD) return NICHE_GENERIC;

  const geneId = content.genes[NICHE_FEATURE_GENES[best]].id;
  return `niche:${geneId.slice(geneId.indexOf(':') + 1)}`;
}

// ── Ориентир ──────────────────────────────────────────────────────────────────────────────────

/**
 * Ближайший к клетке ориентир биома (D148): минимум квадрата расстояния до прямоугольника, при
 * равенстве — идущий раньше в `landmarks`.
 *
 * Координаты — в КЛЕТКАХ, а не в 1024-х долях: прямоугольники `Landmark.cells` заданы клетками
 * (§24.3), и клетка атрибутированной башни (`TowerInstance.x/y`) тоже. На поле 24×16 разности
 * координат не превосходят 23 и 15, то есть квадрат расстояния не больше 23² + 15² = 754 — Int32
 * не задевается и `Math.imul` здесь не нужен.
 *
 * @returns id ориентира без префикса, как он лежит в контенте; имя игроку даёт ключ `landmark.<id>`
 */
export function nearestLandmark(biome: BiomeData, x: number, y: number): string {
  const landmarks = biome.landmarks;
  if (landmarks.length === 0) {
    throw new RangeError(`nearestLandmark: у биома «${biome.id}» нет ориентиров (C3)`);
  }

  let best = 0;
  let bestDist = distance2(landmarks[0], x, y);
  // Сравнение строгое: при равенстве остаётся идущий раньше в списке (D148).
  for (let i = 1; i < landmarks.length; i++) {
    const dist = distance2(landmarks[i], x, y);
    if (dist < bestDist) {
      best = i;
      bestDist = dist;
    }
  }
  return landmarks[best].id;
}

/** Квадрат расстояния от клетки до ориентира — минимум по его прямоугольникам; внутри — 0. */
function distance2(landmark: Landmark, x: number, y: number): number {
  let best = -1;
  for (let r = 0; r < landmark.cells.length; r++) {
    const box = landmark.cells[r];
    const dx = Math.max(box.x0 - x, 0, x - box.x1);
    const dy = Math.max(box.y0 - y, 0, y - box.y1);
    const dist = dx * dx + dy * dy;
    if (best < 0 || dist < best) best = dist;
  }
  return best;
}

// ── Контрмеры ─────────────────────────────────────────────────────────────────────────────────

/**
 * Чем ответить: одна или две контрмеры из колонки C5 (`GeneData.requiresAny`) — C6, §8.14, D232.
 *
 * Правило целиком: ПЕРВАЯ — первая по списку, которая (а) есть в арсенале забега и (б) ещё не
 * куплена / не стоит на этом маршруте; не прошла ни одна — первая по списку, недоступной. ВТОРАЯ —
 * следующая ПОСЛЕ первой, проходящая те же два условия; такой не осталось — просто следующая по
 * списку, недоступной; список кончился — карта несёт одну.
 *
 * Условие (б) у карт с `attribution.route` читается как «не стоит на этом маршруте», а у остальных
 * — как «не куплена»; это замена условия, а не добавление: башня, купленная и стоящая в другом
 * коридоре, для карты про маршрут остаётся годным советом «поставьте ещё или перенесите».
 *
 * Недоступность несёт причину (D232): `locked` — контрмеры нет в арсенале, `placed` — открыта, но
 * условие (б) не выполнено. Поле `reason` есть тогда и только тогда, когда `available = false`.
 *
 * @param gene индекс гена 0–21 — поле `MutationCard.gene`
 * @param attribution атрибуция той же карты: её `route` переключает условие (б)
 */
export function counterHints(
  content: ContentIndex,
  gene: number,
  attribution: Attribution,
  layout: Layout,
  arsenal: Arsenal,
): CounterHint[] {
  const data = content.genes[gene];
  if (data === undefined) throw new RangeError(`counterHints: гена ${gene} нет в контенте (C5)`);

  const counters = data.requiresAny;
  if (counters.length === 0) return [];

  let first = -1;
  for (let i = 0; i < counters.length; i++) {
    if (passes(counters[i], attribution, layout, arsenal, content)) {
      first = i;
      break;
    }
  }
  // Не прошла ни одна — первая по списку, недоступной (C6).
  const firstIndex = first < 0 ? 0 : first;

  let second = -1;
  for (let i = firstIndex + 1; i < counters.length; i++) {
    if (passes(counters[i], attribution, layout, arsenal, content)) {
      second = i;
      break;
    }
  }
  // Проходящей не осталось — просто следующая по списку (D232); список кончился — одна подсказка.
  const secondIndex = second < 0 ? firstIndex + 1 : second;

  const hints: CounterHint[] = [hint(counters[firstIndex], attribution, layout, arsenal, content)];
  if (secondIndex < counters.length) {
    hints.push(hint(counters[secondIndex], attribution, layout, arsenal, content));
  }
  return hints;
}

/** Запись подсказки: доступность считается по тем же двум условиям, что и отбор (C6, D232). */
function hint(
  id: string,
  attribution: Attribution,
  layout: Layout,
  arsenal: Arsenal,
  content: ContentIndex,
): CounterHint {
  if (!contains(arsenal.unlocked, id)) return { id, kind: counterKind(id), available: false, reason: 'locked' };
  if (blocked(id, attribution, layout, arsenal, content)) {
    return { id, kind: counterKind(id), available: false, reason: 'placed' };
  }
  return { id, kind: counterKind(id), available: true };
}

/** Оба условия сразу: контрмера в арсенале (а) и не занята (б). */
function passes(
  id: string,
  attribution: Attribution,
  layout: Layout,
  arsenal: Arsenal,
  content: ContentIndex,
): boolean {
  return contains(arsenal.unlocked, id) && !blocked(id, attribution, layout, arsenal, content);
}

/**
 * Условие (б) наоборот: «уже куплена» у карт без маршрута и «уже стоит на этом маршруте» у карт с
 * маршрутом (C6, грабли T-0.4.1).
 *
 * Маршрут башни — `routeTag` её клетки: у нетипов башни (вакцина, улучшение, зона, действие) в
 * `Layout.towers` записи нет, и такая контрмера маршрутом не блокируется никогда.
 */
function blocked(
  id: string,
  attribution: Attribution,
  layout: Layout,
  arsenal: Arsenal,
  content: ContentIndex,
): boolean {
  if (attribution.route === undefined) return contains(arsenal.placed, id);

  const biome = content.biomes[layout.biome];
  if (biome === undefined) throw new Error(`counterHints: биома «${layout.biome}» нет в контенте (C6)`);
  for (let i = 0; i < layout.towers.length; i++) {
    const tower = layout.towers[i];
    if (tower.type !== id) continue;
    if (biome.routeTag[tower.y * biome.width + tower.x] === attribution.route) return true;
  }
  return false;
}

/** Есть ли id в списке арсенала: список опрашивается, а не обходится ради порядка (§17.2). */
function contains(list: readonly string[], id: string): boolean {
  for (let i = 0; i < list.length; i++) if (list[i] === id) return true;
  return false;
}

/**
 * Вид контрмеры — префикс пространства её id (D37). `biopsy` префикса не несёт и попадает в
 * `action`: C5 и §7.3 называют её в одном ряду с действиями («`biopsy` и `action.*` — всегда»), а
 * пятого вида у `CounterHint` нет.
 */
function counterKind(id: string): CounterHint['kind'] {
  const colon = id.indexOf(':');
  if (colon < 0) return 'action';
  const prefix = id.slice(0, colon);
  if (prefix === 'tower' || prefix === 'upgrade' || prefix === 'vaccine' || prefix === 'zone' || prefix === 'action') {
    return prefix;
  }
  throw new Error(`counterHints: у контрмеры «${id}» неизвестное пространство id (D37)`);
}
