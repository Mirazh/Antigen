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
 * Поток передаётся параметром и здесь не выбирается: реальная волна берёт `rng.compose`, оценка —
 * поток прогона `rng.sim` (§8.6 прямо оговаривает, что `rng.compose` в оценке не участвует).
 *
 * **Число розыгрышей — контракт (D79).** `assignEntrances` тратит ровно один `permille()` на
 * группу и обходит группы в порядке массива (D98); `assignDelays` не тратит ни одного.
 */

import type { BiomeData } from '../content/biome';
import type { Tuning } from '../content/index';
import { GENE } from '../genome/genome';
import { clamp } from '../math/int';
import type { Rng } from '../rng/sfc32';
import type { WaveGroup } from '../sim/wave-spec';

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
 * шагом 30 тиков независимо от того, сколько групп ушло на южный. Общий счётчик групп растянул бы
 * волну ровно вдвое там, где входа два.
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
