/**
 * Назначение входов и задержек группам волны (канон C5 строка 6, C6 «Состав волны», GDD §8.11,
 * D98, D217).
 *
 * Файл заводит T-0.3.4, хотя обе функции перечислены в контракте T-0.3.7: сценарий оценки строится
 * на каждый сид и назначает входы и задержки прежде, чем волна пойдёт в симуляцию (D207), — то
 * есть первый пользователь появляется на день раньше. `composeWave`, `wildTypeWave` и
 * `buildChampion` дописывает в этот файл T-0.3.7, и своих копий назначения она не заводит: правило
 * входа — вероятностное, и две записи одной вероятности разъедутся молча, изменив маршрут волны.
 *
 * `composeWave`, `wildTypeWave` и `buildChampion` дописала сюда T-0.3.7 — состав волны целиком
 * живёт в этом файле, вместе с назначением входов и задержек, которым он пользуется.
 *
 * Поток передаётся параметром и здесь не выбирается: реальная волна берёт `rng.compose`, оценка —
 * поток прогона `rng.sim` (§8.6 прямо оговаривает, что `rng.compose` в оценке не участвует).
 *
 * **Число розыгрышей — контракт (D79).** `assignEntrances` тратит ровно один `permille()` на
 * группу и обходит группы в порядке массива (D98); `assignDelays` не тратит ни одного.
 */

import type { BiomeData } from '../content/biome';
import type { ContentIndex, Tuning } from '../content/index';
import type { Fitness } from '../evolve/fitness';
import type { MutationBudget, Population } from '../evolve/population';
import { GENE, genomeAt, wildTypeGenome } from '../genome/genome';
import { creatureCost } from '../genome/phenotype';
import { clamp } from '../math/int';
import { weightedPick } from '../rng/helpers';
import type { Rng } from '../rng/sfc32';
import type { MutationCard, WaveGroup, WaveSpec } from '../sim/wave-spec';

/** Промилле — единица всех долей ядра (§17.2). */
const PERMILLE = 1000;

/**
 * Маршрутный тег входа A и входа B — `routeTag ∈ {0, 1 = «север/A», 2 = «юг/B», 3 = «центр/C»}`
 * (C3), то есть имена «A» и «B» строки 6 C5 закреплены за тегами, а не за порядком в `spawns`.
 *
 * Ровно эти же два числа стоят в `flowfield.ts` наказываемыми тегами: `v > 0` дорожает тег 1 и
 * тянет к маршруту B, `v < 0` дорожает тег 2 и тянет к A. Розыгрыш входа и штраф поля обязаны
 * читать знак гена одинаково — иначе геном с `v = −1000` получал бы гарантированный южный вход
 * при одновременном штрафе поля на южные клетки.
 */
const ROUTE_TAG_A = 1;
const ROUTE_TAG_B = 2;

/**
 * Разложить группы по входам биома по `path_preference` — C5, строка 6 таблицы генов дословно:
 * при двух входах `P(A) = (1 − v) / 2`, `P(B) = (1 + v) / 2`.
 *
 * Розыгрыш — один `permille()` на группу, и это не выбор из равных: `int(2)` вероятность вида
 * `(1 − v) / 2` выразить не может вовсе, а промилле — базовая единица долей ядра (§17.2). Порядок
 * обхода — порядок массива (D98), потому что от него зависит вся последующая последовательность
 * потока.
 *
 * Граница строгая (`< pA`), как у `Rng.chance`: при `v = +1000` доля входа A равна нулю и вход A
 * не выпадает никогда — ровно то, что обещает таблица C5.
 *
 * **Какой вход считается A, решает `routeTag`, а не индекс в `spawns`.** C5 связывает знак гена с
 * тегом маршрута («v<0 → тег 2, v>0 → тег 1»), а `BiomeData.spawns` — просто список клеток, чей
 * порядок задаёт файл контента. В `bloodstream` порядок совпадает с тегами, поэтому индекс массива
 * дал бы сегодня те же числа — и молча инвертировал бы `path_preference` у первого же биома,
 * записанного югом вперёд: розыгрыш вёл бы группу на юг, а штраф flow-field в ту же секунду делал
 * бы южные клетки дороже.
 *
 * **Три входа и больше — открытый вопрос, а не пропущенная ветка.** C5 задаёт распределение для
 * трёх входов (`P(A) = (1−v)/3`, `P(C, центр) = 1/3`, `P(B) = (1+v)/3`), но какой из трёх входов
 * биома считается центральным, не сказано нигде: тег 3 («центр/C») в данных стоит на клетках, а не
 * на входах. Это правило про игру, придумывать его исполнителю нельзя, и до ответа владельца биом
 * с тремя входами отвергается ошибкой. В фазе 0 биом один — `bloodstream` с двумя входами (C2).
 */
export function assignEntrances(groups: readonly WaveGroup[], biome: BiomeData, rng: Rng): void {
  const entrances = biome.spawns.length;
  if (entrances < 1) throw new Error(`assignEntrances: у биома «${biome.id}» нет входов`);
  if (entrances > 2) {
    throw new Error(
      `assignEntrances: у биома «${biome.id}» ${entrances} входов, а какой из них центральный (C5, строка 6), ` +
        'документы не задают — правило про игру, до ответа владельца ветка не пишется',
    );
  }

  if (entrances === 1) {
    // Единственный вход: ген в `lockedGenes` биома (C5), розыгрыш нечему решать — и он не
    // тратится, иначе число обращений к потоку зависело бы от карты, а не от состава волны.
    for (const group of groups) group.spawnIndex = 0;
    return;
  }

  const entranceA = entranceWithTag(biome, ROUTE_TAG_A);
  const entranceB = entranceWithTag(biome, ROUTE_TAG_B);
  for (const group of groups) {
    const preference = group.genome[GENE.path_preference];
    const shareA = Math.trunc((PERMILLE - preference) / 2);
    group.spawnIndex = rng.permille() < shareA ? entranceA : entranceB;
  }
}

/**
 * Индекс входа с маршрутным тегом `tag` в `biome.spawns` (C3, C5 строка 6).
 *
 * Тег берётся с клетки самого входа: маршрут — разметка клеток, а вход — клетка, и другого
 * способа связать «A» и «B» строки 6 C5 с конкретным входом биома документы не дают.
 *
 * Оба промаха — отсутствие входа с таким тегом и два входа с одним тегом — это правило про игру,
 * которого нет ни в C3, ни в C5, поэтому они отвергаются вслух: молчаливый выбор первого
 * попавшегося развернул бы `path_preference` целого биома, не сломав ни одного теста.
 */
function entranceWithTag(biome: BiomeData, tag: number): number {
  let found = -1;
  for (let i = 0; i < biome.spawns.length; i++) {
    const spawn = biome.spawns[i];
    if (biome.routeTag[spawn.y * biome.width + spawn.x] !== tag) continue;
    if (found >= 0) {
      throw new Error(
        `assignEntrances: у биома «${biome.id}» входы ${found} и ${i} несут один маршрутный тег ${tag}, ` +
          'а C5 строка 6 различает входы A и B именно тегом',
      );
    }
    found = i;
  }
  if (found < 0) {
    throw new Error(
      `assignEntrances: у биома «${biome.id}» нет входа с маршрутным тегом ${tag} ` +
        '(C3: 1 = «север/A», 2 = «юг/B»), а без него сторона гена path_preference не определена',
    );
  }
  return found;
}

/**
 * Расставить группам абсолютные задержки от тика 0 волны (D98) с интервалом
 * `clamp(trunc(total / groupsOnEntrance), min, max)` — §8.11 и D217 дословно.
 *
 * Интервал считается **для каждого входа отдельно** (D217): две группы на северном входе идут с
 * шагом `clamp(trunc(total / 2), min, max)` (при штатных ручках — 100 тиков, потолок D332)
 * независимо от того, сколько групп ушло на южный. Общий счётчик групп растянул бы волну ровно
 * вдвое там, где входа два.
 *
 * Межгрупповой интервал — не то же, что интервал внутри группы (D217): существа одной группы
 * выходят через 3 или 5 тиков, и это очередь спавна `startWave`, а не задержка группы.
 *
 * Розыгрышей не тратит: числа входов достаточно, чтобы посчитать шаг.
 */
export function assignDelays(groups: readonly WaveGroup[], biome: BiomeData, tuning: Tuning): void {
  const entrances = biome.spawns.length;
  const onEntrance = new Int32Array(entrances);
  for (const group of groups) {
    if (group.spawnIndex < 0 || group.spawnIndex >= entrances) {
      throw new RangeError(`assignDelays: вход ${group.spawnIndex} вне 0…${entrances - 1} биома «${biome.id}»`);
    }
    onEntrance[group.spawnIndex]++;
  }

  const spawnInterval = tuning.evolution.spawnInterval;
  const placed = new Int32Array(entrances);
  for (const group of groups) {
    const entrance = group.spawnIndex;
    const interval = clamp(
      Math.trunc(spawnInterval.total / onEntrance[entrance]),
      spawnInterval.min,
      spawnInterval.max,
    );
    group.delayTicks = placed[entrance] * interval;
    placed[entrance]++;
  }
}

/** Проценты — единица долей ниш §8.11: набор хранится в процентах, потому что §8.17 делит на сто. */
const PERCENT = 100;

/** Номер первой волны (C2: «номер волны, с 1») — единственной, чей состав не зависит от популяции. */
const FIRST_WAVE = 1;

/** Потолок стабильного id ниши: `Population.niches` — `Uint8Array` (§8.3), тот же, что у k-means. */
const MAX_NICHE_ID = 255;

/** Шаблон карты «закрепление» — обещанием состава не считается (§8.11, шаг 1). */
const TEMPLATE_CONSOLIDATE = 'T_CONSOLIDATE';

/** Шаблон карты чемпиона — обещанием состава не считается (§8.11, шаг 1); сам чемпион — C7. */
const TEMPLATE_CHAMPION = 'T_CHAMPION';

/**
 * Состав волны из популяции — четыре шага §8.11 в редакции D200 и D210.
 *
 * **Расхождение с сигнатурой карточки ровно одно, и править надо документ** (прецедент D207, где то
 * же случилось с `homogeneousGroup`). Карточка и §8.17 объявляют
 * `composeWave(content, population, fitness, cards, wave, biome, biomassBudget, rng)`, а
 * псевдокод берёт число ниш вызовом `nicheCount(population)`. Так брать его нельзя: D209 говорит
 * «число ниш берётся из `budget.nicheCount` и не вычисляется как число различных идентификаторов
 * среди отобранной элиты», а `composeWave` получает популяцию ПОСЛЕ `evolve`, где ниши потомков —
 * это ниши их родителей-элит, то есть `nicheCount` там считает ровно запрещённое. Цена ошибки не
 * теоретическая: схлопнувшийся кластер дал бы `k = 3` при настроенных четырёх, а `nicheShares[3]`
 * — это другая таблица долей (45/33/22 вместо 40/25/20/15), то есть другой состав волны. Поэтому
 * восьмым параметром идёт `budget: MutationBudget` — тот же, которым живут квоты отбора §8.7.
 *
 * **Порядок шагов и есть спецификация.** (1) Обещания карт: одна группа на карту за счёт доли её
 * ниши, с полом в одно существо ПОСЛЕ ограничений (D200). (2) Заполнение ниш по рангу: взвешенная
 * по приспособленности выборка из μ-элиты, `weightedPick` из `rng/helpers` и своей копии здесь нет
 * (D79). (3) Остаток бюджета — дикому типу. (4) Входы и задержки — общими функциями этого файла.
 *
 * **Число розыгрышей — контракт (D79):** ровно один `int()` на каждую группу шага 2 (внутри
 * `weightedPick`) и ровно один `permille()` на каждую группу волны (внутри `assignEntrances`). Шаги
 * 1 и 3 не разыгрывают ничего, `assignDelays` — тоже. Порядок: сначала все выборки в порядке рангов
 * ниш, затем все входы в порядке массива групп.
 *
 * **Чисел игры здесь нет** (§18.5): доли ниш — `tuning.evolution.nicheShares[k]`, число ниш —
 * `budget.nicheCount`, бюджет волны приходит параметром (`biomassDiff` для реальной волны, D202).
 *
 * @param fitness приспособленность ПО СЛОТАМ этой популяции; `value < 0` — «не оценён» (D208)
 * @param cards карты шага объяснения того же поколения (T-0.4.4): каждая, кроме закрепления и
 *              чемпиона, даёт волне обещанную группу (§8.11 шаг 1, D26). Пустой список — только у
 *              прямых вызовов из тестов, конвейер §8.2 отдаёт сюда три карты
 * @param wave номер СОБИРАЕМОЙ волны (целевая `w + 1` конвейера, D202)
 * @param biomassBudget бюджет волны целиком: `B_diff(w)` со множителем сложности (§11.4, D202)
 * @param budget бюджет мутаций той же сложности — отсюда и только отсюда берётся число ниш (D209)
 * @param rng поток `rng.compose` волны (§17.3); поток оценки сюда не попадает никогда (§8.6)
 */
export function composeWave(
  content: ContentIndex,
  population: Population,
  fitness: readonly Fitness[],
  cards: readonly MutationCard[],
  wave: number,
  biome: BiomeData,
  biomassBudget: number,
  budget: MutationBudget,
  rng: Rng,
): WaveSpec {
  if (!Number.isInteger(wave) || wave < FIRST_WAVE) {
    throw new RangeError(`composeWave: волна ${wave} — номер волны целый и не меньше 1 (C2)`);
  }
  if (!Number.isInteger(biomassBudget) || biomassBudget < 0) {
    throw new RangeError(`composeWave: бюджет волны ${biomassBudget} — целое ≥ 0 (§11.4)`);
  }
  if (fitness.length !== population.size) {
    throw new RangeError(
      `composeWave: ${fitness.length} записей приспособленности при популяции ${population.size} — ` +
        'оценка едет вместе со слотом (§8.7)',
    );
  }

  // §7.7: волна 1 не зависит от популяции вовсе — ни картами, ни нишами, ни оценкой.
  if (wave === FIRST_WAVE) return wildTypeWave(content, biome, biomassBudget, rng);

  const k = budget.nicheCount;
  const shares = content.tuning.evolution.nicheShares[k];
  if (shares === undefined || shares.length !== k) {
    throw new Error(
      `composeWave: набора долей evolution.nicheShares[${k}] нет или его длина не равна ${k} (§8.11, D201)`,
    );
  }

  // Оценённая μ-элита: слоты `0 … eliteCount−1` с оценкой ≥ 0 (§8.11). Потомки в выборку не идут
  // вовсе — у них `value = −1`, то есть волна собирается только из того, что измерено (D208).
  const elite: number[] = [];
  for (let slot = 0; slot < population.eliteCount; slot++) {
    if (fitness[slot].value >= 0) elite.push(slot);
  }

  const ranked = rankNiches(population, fitness, elite);
  if (ranked.length > k) {
    throw new RangeError(
      `composeWave: у элиты ${ranked.length} различных ниш при k = ${k} из профиля сложности — ` +
        'число ниш берётся из бюджета и обязано их покрывать (D209)',
    );
  }

  // Остаток доли по стабильному id ниши. Массив, а не `Map`: обход `Map` без сортировки режим ядра
  // запрещает (§17.2), а ниша, не попавшая в ранжирование, получает ноль — и обещание карты на неё
  // всё равно исполняется полом D200.
  const left = new Int32Array(MAX_NICHE_ID + 1);
  for (let rank = 0; rank < ranked.length; rank++) {
    left[ranked[rank]] = Math.trunc((biomassBudget * shares[rank]) / PERCENT);
  }

  const groups: WaveGroup[] = [];
  // `spent` считает ВСЕ уже добавленные группы, включая обещанные картами (D210). Счётчик, а не
  // пересчёт `spent(groups)` псевдокода: значение то же по построению, а стоимость — одно сложение.
  let spent = 0;

  /**
   * Взять одну группу генома слота за счёт доли ниши — `take` псевдокода §8.17 в редакции D200.
   *
   * Обе выборки ограничены `min(остаток доли, бюджет − потрачено)`: это и есть «жадное заполнение
   * до `budget − minCost`» C6. У обещанной группы пол в одно существо стоит ПОСЛЕ ограничения —
   * C5 правило 5 говорит «не пропускается и не обнуляется», — поэтому она вправе перебрать долю
   * СВОЕЙ ниши (остаток уходит в минус, и ниша дальше ничего не берёт) и не вправе перебрать
   * бюджет волны.
   */
  const take = (slot: number, niche: number, promised: boolean): boolean => {
    const genome = genomeAt(population, slot);
    if (genome[GENE.decoy] > 0) {
      // Потолок «доля приманок ≤ 40 %» (§8.11, шаг 4) ручки в `tuning.json` не имеет вовсе, а
      // число 40 в исходнике ядра запрещено (§18.5). Ген заперт в прототипе (§7.7), то есть ветка
      // недостижима; промах обязан быть громким, потому что молча он дал бы волну без потолка.
      throw new Error(
        `composeWave: слот ${slot} несёт decoy — потолок доли приманок это фаза 2 (§8.11 шаг 4, C5 правило 5)`,
      );
    }
    const cost = creatureCost(content, genome);
    const room = Math.min(left[niche], biomassBudget - spent);
    let count = Math.min(genome[GENE.group_size], Math.trunc(room / cost));
    if (promised) count = Math.max(1, count);
    if (count < 1) return false;

    const price = cost * count;
    if (price > biomassBudget - spent) {
      // Достижимость посчитана D200: три карты по потолку стоимости съедают максимум 67 % бюджета
      // волны, поэтому шаг 1 общий бюджет исчерпать не может и обе нормы держатся разом. Если
      // всё-таки исчерпал — противоречие между обещанием карты и «сумма стоимостей групп не
      // превышает бюджет волны», и выбирать одну из двух норм за владельца исполнитель не вправе.
      throw new Error(
        `composeWave: обещанная группа слота ${slot} стоит ${price} при остатке бюджета ` +
          `${biomassBudget - spent} — D200 такой волны не допускает`,
      );
    }

    groups.push({ genome, count, spawnIndex: 0, delayTicks: 0 });
    left[niche] -= price;
    spent += price;
    return true;
  };

  // (1) Обещания: `evolve` кладёт `elite[i]` в слот `i`, поэтому геном карты берётся по слоту без
  // поиска (D26). Карты закрепления и чемпиона обещаниями не считаются (§8.11).
  for (const card of cards) {
    if (card.template === TEMPLATE_CONSOLIDATE || card.template === TEMPLATE_CHAMPION) continue;
    if (!Number.isInteger(card.eliteIndex) || card.eliteIndex < 0 || card.eliteIndex >= population.eliteCount) {
      throw new RangeError(
        `composeWave: карта «${card.id}» указывает на слот элиты ${card.eliteIndex} вне 0…${population.eliteCount - 1} (D26)`,
      );
    }
    // Ниша карты — стабильный id (C6), и он же индекс остатка доли. Проверяется, потому что промах
    // здесь МОЛЧАЛИВ: чтение за границей типизированного массива даёт `undefined`, из него `count`
    // выходит `NaN`, и в волну попала бы группа с нечисловым числом существ.
    if (!Number.isInteger(card.niche) || card.niche < 0 || card.niche > MAX_NICHE_ID) {
      throw new RangeError(`composeWave: карта «${card.id}» несёт нишу ${card.niche} вне 0…${MAX_NICHE_ID} (§8.3)`);
    }
    take(card.eliteIndex, card.niche, true);
  }

  // (2) Заполнение ниш по рангу: выборка идёт среди тех геномов ниши, из которых помещается хотя бы
  // ОДНО существо; если таких нет — ниша завершается (D210). Прежнее правило прекращало нишу первым
  // же неудачным розыгрышем, и при остатке 18 с ценами 10 и 30 доля адаптированных врагов зависела
  // от того, какой геном выпал первым.
  const cum = new Int32Array(population.eliteCount);
  const fitting = new Int32Array(population.eliteCount);
  for (const niche of ranked) {
    for (;;) {
      const room = Math.min(left[niche], biomassBudget - spent);
      // `minCost` по доступным оценённым элитам ниши (D210) здесь не считается отдельным числом:
      // «влезает хотя бы одно существо» — это `cost ≤ room`, то есть то же условие, но с учётом
      // остатка бюджета, а не одной доли ниши.
      let fitCount = 0;
      for (const slot of elite) {
        if (population.niches[slot] !== niche) continue;
        if (creatureCost(content, genomeAt(population, slot)) > room) continue;
        // Кумулятивная сумма `max(0, fitness)` — вход `weightedPick` дословно (D79).
        const weight = Math.max(0, fitness[slot].value);
        cum[fitCount] = (fitCount === 0 ? 0 : cum[fitCount - 1]) + weight;
        fitting[fitCount] = slot;
        fitCount++;
      }
      if (fitCount === 0) break;
      if (!take(fitting[weightedPick(rng, cum, fitCount)], niche, false)) break;
    }
  }

  // (3) Остаток бюджета — дикому типу (§8.11, шаг 3); `max(0, …)` — D200 дословно.
  spent += fillWildType(content, groups, Math.max(0, biomassBudget - spent));

  // (4) Входы и задержки — те же функции, что у сценария оценки (D207, D210).
  assignEntrances(groups, biome, rng);
  assignDelays(groups, biome, content.tuning);

  return { wave, biomassBudget, groups, champion: buildChampion(), fallback: false };
}

/**
 * Ниши оценённой элиты по убыванию средней приспособленности — «ранг ниши» §8.11.
 *
 * Вторичный ключ обязателен (D89): при равных средних старший ранг берёт ниша с МЕНЬШИМ стабильным
 * id. Без него две линии с одинаковой средней оценкой получали бы доли 40 % и 25 % в порядке,
 * зависящем от реализации сортировки, то есть состав волны перестал бы воспроизводиться.
 *
 * Среднее целочисленное (`trunc`): деление в ядре только такое (§17.2). Две ниши, чьи средние
 * различаются на дробь, сравняются — и разойдутся по id, а не случайно.
 */
function rankNiches(population: Population, fitness: readonly Fitness[], elite: readonly number[]): number[] {
  const sum = new Int32Array(MAX_NICHE_ID + 1);
  const count = new Int32Array(MAX_NICHE_ID + 1);
  const ids: number[] = [];
  for (const slot of elite) {
    const niche = population.niches[slot];
    if (count[niche] === 0) ids.push(niche);
    sum[niche] += Math.max(0, fitness[slot].value);
    count[niche]++;
  }

  const mean = new Int32Array(MAX_NICHE_ID + 1);
  for (const niche of ids) mean[niche] = Math.trunc(sum[niche] / count[niche]);
  // Сортировка по убыванию среднего, при равенстве — по возрастанию id (D89).
  ids.sort((a, b) => mean[b] - mean[a] || a - b);
  return ids;
}

/**
 * Добить остаток бюджета диким типом — шаг 3 §8.11 и §7.7 («остаток бюджета любой волны после
 * жадного заполнения нишами отдаётся ему»). Возвращает потраченное.
 *
 * Последняя неполная группа разрешена, а непокупаемый остаток бюджета остаётся неизрасходованным
 * (D210): 127 биомассы волны 1 — это 12 существ шестью парами и остаток 7, который не покупает
 * ничего (§7.7 дословно).
 *
 * Розыгрышей не тратит: вход и задержка назначаются общим шагом 4 вместе со всеми группами.
 */
function fillWildType(content: ContentIndex, groups: WaveGroup[], room: number): number {
  const genome = wildTypeGenome(content);
  const cost = creatureCost(content, genome);
  if (cost < 1) throw new RangeError(`fillWildType: стоимость дикого типа ${cost} — целое ≥ 1 (§7.6)`);
  const groupSize = genome[GENE.group_size];
  if (!Number.isInteger(groupSize) || groupSize < 1) {
    throw new RangeError(`fillWildType: group_size дикого типа ${groupSize} — целое ≥ 1 (C5, строка 5)`);
  }

  const creatures = Math.trunc(room / cost);
  for (let rest = creatures; rest > 0; rest -= groupSize) {
    groups.push({ genome, count: Math.min(groupSize, rest), spawnIndex: 0, delayTicks: 0 });
  }
  return creatures * cost;
}

/**
 * Волна 1: `B(1)` биомассы дикого типа группами по `group_size` (§7.7).
 *
 * **Генератор в аргументах — расхождение с контрактом карточки, и правится карточка** (D210
 * дословно: «`wildTypeWave` получает генератор и пользуется общими функциями назначения входов и
 * задержек»; та же правка в псевдокоде §8.17). Без потока функция обязана была бы раскладывать
 * группы по входам сама — то есть завести второе правило спавна рядом с `path_preference`.
 *
 * Своего расписания у волны 1 нет (D217): межгрупповой интервал считает общий `assignDelays` по
 * той же формуле `clamp(trunc(600 / groupsOnEntrance), 10, 100)` (потолок — D332, был 30), и на
 * шести группах одного входа это 100 тиков.
 *
 * `biomassBudget` в ответе — бюджет волны, а не потраченное: §17.5 объявляет полем `WaveSpec`
 * именно `B(w)`, а неизрасходованный остаток (7 на волне 1) частью состава не становится.
 */
export function wildTypeWave(content: ContentIndex, biome: BiomeData, biomassBudget: number, rng: Rng): WaveSpec {
  if (!Number.isInteger(biomassBudget) || biomassBudget < 0) {
    throw new RangeError(`wildTypeWave: бюджет волны ${biomassBudget} — целое ≥ 0 (§11.4)`);
  }
  const groups: WaveGroup[] = [];
  fillWildType(content, groups, biomassBudget);
  assignEntrances(groups, biome, rng);
  assignDelays(groups, biome, content.tuning);
  return { wave: FIRST_WAVE, biomassBudget, groups, fallback: false };
}

/**
 * Чемпион штамма — в фазе 0 не выпускается, функция возвращает `undefined` (D149).
 *
 * Заглушка объявлена без параметров §8.17 (`content`, `population`, `fitness`, ниша-лидер и
 * `B_champ`) намеренно. Считать `B_champ = trunc(B(w) / 2)` и проверять «волна кратна пяти» здесь
 * значило бы завести в ядре два числа игры (половина бюджета и период босс-волн) ради значения,
 * которое всё равно отбрасывается: босс-волны и сам чемпион — T-1.4 (C7, §12.2). Список босс-волн
 * и множитель уже лежат ручками `biomass.bossWaves` и `biomass.bossMultPermille`, и читать их
 * будет тот, кто выпустит чемпиона.
 *
 * Вызов стоит в `composeWave` на своём месте — поле `champion` состава волны, — поэтому включение
 * фазы 1 меняет тело этой функции, а не форму `WaveSpec` и не порядок шагов §8.11.
 *
 * ⚠ D149 говорит «возвращает `undefined` **по флагу контента**», а такого флага нет ни в §24.3, ни
 * в `tuning.json`: заводить ключ ручек — правка контента и схемы, то есть вопрос владельцу, а не
 * решение исполнителя. Пока флага нет, фазу держит сама заглушка.
 */
export function buildChampion(): undefined {
  return undefined;
}
