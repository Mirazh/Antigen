/**
 * Телеметрия группы волны: единый тип из 26 полей и его накопление (канон C6, C13, D113, D173, D216).
 *
 * Из неё день 3 считает приспособленность, а день 4 — «почему» карт мутаций: каждый плейсхолдер
 * атрибуции C13 — это дробь из полей ниже (`hitByTowerSurvived[t] / hitsByTower[t]`,
 * `idleTicks / (20 × count)` и так далее). Поэтому тип объявляется **один раз и здесь**: день 4 его
 * не переобъявляет и не дополняет, иначе два типа с одним именем разъедутся в `explain`.
 *
 * Почему 26 и почему в этом порядке. Объявление C6 даёт 22 поля (21 плюс `count`, добавленный
 * D173), D76 добавил три — `damageTaken`, `sumActiveTicks`, `sumMaxPathFracPermille`, — и D113
 * называет сумму: 25. Двадцать шестым дописан `sumLifetimeCappedTicks` (D205, D216): `lifetime_n`
 * считается с ПОШТУЧНЫМ пределом `Σ min(activeTicks_i, T_norm)`, а такую сумму из сырого
 * `sumActiveTicks` не восстановить. Вариант §17.5 не берётся: в нём нет `deathsByTower` и
 * `leakByRoute`, а `killed` и `leaked` объявлены дважды, то есть тип не компилируется; это дефект
 * документа, он в «Открытых вопросах».
 *
 * Порядок полей — проводной контракт, а не стиль: протокол Worker передаёт «64 записей
 * `GroupTelemetry` плоско, **в порядке полей C6**» (C13, §17.7), поэтому три поля D76 стоят в
 * конце, за `count`, а поштучно ограниченное время — за ними, последним (D216).
 *
 * Счётчики волны (`alive`, `spawned`, `killed`, `leaked`, `pendingGroups`) сюда не входят: это
 * поля `SimState` и `WaveResult` (D101, D175). Поля, зависящие от генов фаз 1–2 (`healedHp`,
 * `fragmentsSpawned`, `sporesHatched`, `undergroundTicks`, `burrowCount`, `cloakedTicksByTower`,
 * `towerDamageByTower`, `shotsAtDecoyByTower`), в фазе 0 остаются нулями — гены заперты (D113).
 */

// Взаимный импорт с `sim/state.ts` — сознательный и безопасный: `startWave` создаёт телеметрию
// (`emptyTelemetry`), а `collectTelemetry` читает колонки состояния. Обе стороны обращаются друг к
// другу только из тел функций, а объявления функций поднимаются при инстанцировании модуля,
// поэтому цикл не даёт ни TDZ, ни `undefined` при любом порядке входа. Разорвать его можно было бы
// только третьим модулем под колонки, а их место закреплено за `sim/state.ts` («Скелет репозитория»).
import type { BiomeData } from '../content/biome';
import type { ContentIndex } from '../content/index';
import { DAMAGE_TYPES } from '../content/index';
import type { Layout } from './layout';
import type { SimState } from './state';
import { CreatureColumn, CreatureState } from './state';
import type { WaveGroup } from './wave-spec';

/**
 * Число маршрутных тегов: `routeTag(cell) ∈ {0, 1 = «север/A», 2 = «юг/B», 3 = «центр/C»}` (C3),
 * то есть длина `leakByRoute` — четыре, включая тег 0 «без маршрута».
 */
const ROUTE_TAG_COUNT = 4;

/**
 * Предел поштучного времени жизни `T_norm` — ручка `fitnessWeights.lifetimeNormTicks[biome.id]`
 * (C6, §8.5). В стартовом контенте она равна половине потолка волны биома: 1200 тиков у
 * `bloodstream` и `mucosa`, 1800 у `lymph_node`.
 *
 * **Место чтения одно, и это принципиально.** `T_norm` входит в `lifetime_n` дважды: срезает
 * числитель поштучно (`Σ min(activeTicks_i, T_norm)`, D205) и стоит в знаменателе `n × T_norm`
 * у `scoreFitness`. Два источника разошлись бы ровно тогда, когда калибровка дня 8 (T-0.8.7)
 * сдвинет ручку с тождества `waveCapTicks / 2`: числитель продолжил бы срезаться по старому
 * пределу, `lifetime_n` перевалило бы за единицу, сумма слагаемых ушла бы выше шкалы, сработал бы
 * детектор переполнения §8.15 — и ВСЕ 64 приспособленности обнулились бы без единого сообщения.
 * Поэтому ручку читает только эта функция, а `evaluate` берёт знаменатель у неё же.
 *
 * Тождество ручки с `trunc(waveCapTicks / 2)` — свойство ДАННЫХ, а не кода: его держит проверка
 * контента, и сдвинуть ручку калибровкой она не мешает.
 *
 * Промах по ключу — отказ, а не `undefined`: ключ берётся по полному id биома с пространством имён
 * (D37, D201), а `undefined` в знаменателе дал бы NaN во всех 64 значениях, и воспроизводимый NaN
 * прошёл бы тест детерминизма молча.
 */
export function lifetimeNormTicks(content: ContentIndex, biome: BiomeData): number {
  const tNorm = content.tuning.fitnessWeights.lifetimeNormTicks[biome.id];
  if (tNorm === undefined) {
    throw new Error(`lifetimeNormTicks: в fitnessWeights.lifetimeNormTicks нет ключа «${biome.id}» (§8.5, D37)`);
  }
  return tNorm;
}

/**
 * Свернуть поштучное активное время одного существа в `sumLifetimeCappedTicks` его группы —
 * `min(activeTicks_i, T_norm)` слагаемого `lifetime_n` (D205).
 *
 * Точек свёртки три (D216): шаг смертей, шаг утечки и проход по живым на потолке волны в
 * `collectTelemetry`. Сравнение с пределом стоит здесь одно на все три: два одинаковых выражения в
 * трёх местах разъехались бы молча — одна из трёх судеб просто перестала бы срезаться, и заметить
 * это можно было бы только по сдвигу приспособленности.
 *
 * Предел применяется к каждому существу, а не к сумме, — в этом вся разница D205: при пределе на
 * сумме один долгожитель добирал бы за рано погибших сверх своей доли.
 */
export function foldLifetimeTicks(telemetry: GroupTelemetry, activeTicks: number, cap: number): void {
  telemetry.sumLifetimeCappedTicks += Math.min(activeTicks, cap);
}

/**
 * Телеметрия одной группы волны: 26 полей, все суммарные по группе.
 *
 * Индексы массивов (C6): башни — по `Layout.towers` (позиция в расстановке, **не** слот в
 * `SimState`), маршруты — `routeTag`, типы — `DamageType`, ориентиры — `landmarks` биома.
 */
export interface GroupTelemetry {
  /** Смертей от башни; индекс = позиция в `Layout.towers`. Вход `T_FEAR` и «кем убит» (C6). */
  deathsByTower: Int32Array;
  /** Утечек по маршруту; индекс = `routeTag`. Вход `T_ROUTE`. */
  leakByRoute: Int32Array;
  /** Полученный урон по типу; индекс = `DamageType`. */
  damageByType: Int32Array;
  /** Полученный урон по башне. */
  damageByTower: Int32Array;
  /** Тиков под зоной башни (поле `mast_cell`, аура, лужа). Вход атрибуции `burrow`. */
  zoneTicksByTower: Int32Array;
  /** Фактические попадания, а не выстрелы: у AoE и снарядов они различаются (C6). */
  hitsByTower: Int32Array;
  /** Из них по выжившим — числитель `{survive_share}` шаблона `T_HP`. */
  hitByTowerSurvived: Int32Array;
  /** Выстрелов башни. */
  shotsByTower: Int32Array;
  /** Из них по приманкам — `T_DECOY` (ген `decoy`, фаза 2). */
  shotsAtDecoyByTower: Int32Array;
  /** Перевыборов цели — `{retargets}` шаблона `T_GROUP`. */
  retargetsByTower: Int32Array;
  /** Тиков, потраченных башней на захват замаскированной цели (ген `camouflage`, фаза 2). */
  cloakedTicksByTower: Int32Array;
  /** Урон, нанесённый башне ядовитой линией (ген `toxin`, фаза 2). */
  towerDamageByTower: Int32Array;
  /** Тиков ожидания у ориентира; индекс = ориентир биома. Вход `T_CHOKE`. */
  chokeWaitTicksByLandmark: Int32Array;
  /** Восстановлено HP (ген `regen`, фаза 1). */
  healedHp: number;
  /** Осколков появилось (ген `split_on_death`, фаза 2). */
  fragmentsSpawned: number;
  /** Спор вылупилось (ген `spores`, фаза 2). */
  sporesHatched: number;
  /** Тиков под тканью (ген `burrow`, фаза 2). */
  undergroundTicks: number;
  /** Зарываний (ген `burrow`, фаза 2). */
  burrowCount: number;
  /** Тиков в `dormant` и `waiting` вместе (C6) — вход `T_CHOKE` и атрибуции `latency`. */
  idleTicks: number;
  /** Существ, застрявших без прогресса (детекторы аномалий, C6). */
  stuck: number;
  /** Живых на потолке волны: не убиты и не утекли (§8.17). */
  survivedAtCap: number;
  /**
   * Размер группы — знаменатель плейсхолдеров атрибуции C13 (`healedHp / (count × HP)`,
   * `idleTicks / (20 × count)`), D173. При накоплении по сидам растёт вместе с числителями,
   * поэтому доли остаются верными без деления на число прогонов.
   */
  count: number;
  /** Поглощённый урон, все источники (D76) — слагаемое приспособленности `absorbed`. */
  damageTaken: number;
  /** Σ тиков в `moving` и `underground` по существам группы (D76) — слагаемое `lifetime`. */
  sumActiveTicks: number;
  /** Σ максимальной доли пути в промилле (D76) — слагаемое `progress`. */
  sumMaxPathFracPermille: number;
  /**
   * `Σ min(activeTicks_i, T_norm)` — поштучно ограниченное время жизни, числитель `lifetime_n`
   * (D205). Двадцать шестое поле, дописанное в конец (D216).
   *
   * Отличается от `sumActiveTicks` тем, что предел стоит на каждом существе, а не на сумме: иначе
   * один долгоживущий танк добирал бы за рано погибших сверх своей доли, и отбор награждал бы
   * другое поведение. Сырую сумму D205 при этом сохраняет — она нужна атрибуции C13.
   *
   * Складывается тик за тиком не здесь: поштучные счётчики живут вне колонок (`SimState.activeTicks`)
   * и сворачиваются в эту сумму в трёх точках — на шаге смертей, на шаге утечки и один раз в
   * `collectTelemetry` по живым на потолке волны (D216).
   */
  sumLifetimeCappedTicks: number;
}

/**
 * Пустая телеметрия группы: все 26 полей нулевые, длины массивов — по расстановке и биому (D178).
 *
 * Два аргумента, а не ноль: длины заданы каноном через число башен, маршрутов, типов урона и
 * ориентиров (C6), и на массивах нулевой длины проверка «все поля нулевые» не проверяла бы ничего.
 */
export function emptyTelemetry(layout: Layout, biome: BiomeData): GroupTelemetry {
  return emptyTelemetrySized(layout.towers.length, biome.landmarks.length);
}

/**
 * Та же пустая запись, размеренная ПО ОБРАЗЦУ соседней — той, что уже лежит в этом же массиве
 * телеметрии (D208: «каждая неоценённая запись создаётся своей, со значением −1 и правильно
 * размеренными нулевыми массивами»).
 *
 * Нужна там, где расстановки на руках нет, а соседняя запись есть: `evolve` дописывает записи «не
 * оценён» в тот же массив `Fitness`, из которого читает оценки элиты, и брать длины у соседа —
 * значит гарантировать ровно то, что важно потребителю (кодек популяции D122 и `accumulate`
 * обходят массив целиком и на разной длине отказывают). Параметр `Layout` в `evolve` ради одних
 * только длин был бы пятым расхождением с сигнатурой C6, не покрытым ни одним решением.
 */
export function emptyTelemetryLike(sample: GroupTelemetry): GroupTelemetry {
  return emptyTelemetrySized(sample.deathsByTower.length, sample.chokeWaitTicksByLandmark.length);
}

/**
 * Единственное место, где перечислены все 26 полей пустой записи (D216).
 *
 * Обе формы выше зовут его, а не повторяют перечень: недостающее поле литерала TypeScript поймает,
 * а массив, размеренный не тем числом, — нет, и разойтись две копии могли бы именно так.
 */
function emptyTelemetrySized(towers: number, landmarks: number): GroupTelemetry {
  return {
    deathsByTower: new Int32Array(towers),
    leakByRoute: new Int32Array(ROUTE_TAG_COUNT),
    damageByType: new Int32Array(DAMAGE_TYPES.length),
    damageByTower: new Int32Array(towers),
    zoneTicksByTower: new Int32Array(towers),
    hitsByTower: new Int32Array(towers),
    hitByTowerSurvived: new Int32Array(towers),
    shotsByTower: new Int32Array(towers),
    shotsAtDecoyByTower: new Int32Array(towers),
    retargetsByTower: new Int32Array(towers),
    cloakedTicksByTower: new Int32Array(towers),
    towerDamageByTower: new Int32Array(towers),
    chokeWaitTicksByLandmark: new Int32Array(landmarks),
    healedHp: 0,
    fragmentsSpawned: 0,
    sporesHatched: 0,
    undergroundTicks: 0,
    burrowCount: 0,
    idleTicks: 0,
    stuck: 0,
    survivedAtCap: 0,
    count: 0,
    damageTaken: 0,
    sumActiveTicks: 0,
    sumMaxPathFracPermille: 0,
    sumLifetimeCappedTicks: 0,
  };
}

/** Копия записи: массивы копируются, а не разделяются ссылкой. */
function cloneTelemetry(src: GroupTelemetry): GroupTelemetry {
  return {
    deathsByTower: src.deathsByTower.slice(),
    leakByRoute: src.leakByRoute.slice(),
    damageByType: src.damageByType.slice(),
    damageByTower: src.damageByTower.slice(),
    zoneTicksByTower: src.zoneTicksByTower.slice(),
    hitsByTower: src.hitsByTower.slice(),
    hitByTowerSurvived: src.hitByTowerSurvived.slice(),
    shotsByTower: src.shotsByTower.slice(),
    shotsAtDecoyByTower: src.shotsAtDecoyByTower.slice(),
    retargetsByTower: src.retargetsByTower.slice(),
    cloakedTicksByTower: src.cloakedTicksByTower.slice(),
    towerDamageByTower: src.towerDamageByTower.slice(),
    chokeWaitTicksByLandmark: src.chokeWaitTicksByLandmark.slice(),
    healedHp: src.healedHp,
    fragmentsSpawned: src.fragmentsSpawned,
    sporesHatched: src.sporesHatched,
    undergroundTicks: src.undergroundTicks,
    burrowCount: src.burrowCount,
    idleTicks: src.idleTicks,
    stuck: src.stuck,
    survivedAtCap: src.survivedAtCap,
    count: src.count,
    damageTaken: src.damageTaken,
    sumActiveTicks: src.sumActiveTicks,
    sumMaxPathFracPermille: src.sumMaxPathFracPermille,
    sumLifetimeCappedTicks: src.sumLifetimeCappedTicks,
  };
}

/** Поэлементное сложение массивов одной длины. Разная длина — ошибка данных, а не повод обрезать. */
function addArray(dst: Int32Array, src: Int32Array, what: string): void {
  if (dst.length !== src.length) {
    throw new Error(`telemetry: длины ${what} не совпадают — ${dst.length} и ${src.length}`);
  }
  for (let i = 0; i < dst.length; i++) dst[i] = (dst[i] + src[i]) | 0;
}

/**
 * `dst += src` поле в поле — форма §8.17 (`accumulate(tel, r.total)`): оценка складывает сюда
 * телеметрию всех сидов одного генома. Источник не меняется.
 *
 * Все 26 полей складываются одинаково, включая `count`: доли атрибуции C13 — это дроби, у которых
 * и числитель, и знаменатель суммируются по прогонам, поэтому делить на число сидов не нужно.
 */
export function accumulate(dst: GroupTelemetry, src: GroupTelemetry): void {
  addArray(dst.deathsByTower, src.deathsByTower, 'deathsByTower');
  addArray(dst.leakByRoute, src.leakByRoute, 'leakByRoute');
  addArray(dst.damageByType, src.damageByType, 'damageByType');
  addArray(dst.damageByTower, src.damageByTower, 'damageByTower');
  addArray(dst.zoneTicksByTower, src.zoneTicksByTower, 'zoneTicksByTower');
  addArray(dst.hitsByTower, src.hitsByTower, 'hitsByTower');
  addArray(dst.hitByTowerSurvived, src.hitByTowerSurvived, 'hitByTowerSurvived');
  addArray(dst.shotsByTower, src.shotsByTower, 'shotsByTower');
  addArray(dst.shotsAtDecoyByTower, src.shotsAtDecoyByTower, 'shotsAtDecoyByTower');
  addArray(dst.retargetsByTower, src.retargetsByTower, 'retargetsByTower');
  addArray(dst.cloakedTicksByTower, src.cloakedTicksByTower, 'cloakedTicksByTower');
  addArray(dst.towerDamageByTower, src.towerDamageByTower, 'towerDamageByTower');
  addArray(dst.chokeWaitTicksByLandmark, src.chokeWaitTicksByLandmark, 'chokeWaitTicksByLandmark');
  dst.healedHp = (dst.healedHp + src.healedHp) | 0;
  dst.fragmentsSpawned = (dst.fragmentsSpawned + src.fragmentsSpawned) | 0;
  dst.sporesHatched = (dst.sporesHatched + src.sporesHatched) | 0;
  dst.undergroundTicks = (dst.undergroundTicks + src.undergroundTicks) | 0;
  dst.burrowCount = (dst.burrowCount + src.burrowCount) | 0;
  dst.idleTicks = (dst.idleTicks + src.idleTicks) | 0;
  dst.stuck = (dst.stuck + src.stuck) | 0;
  dst.survivedAtCap = (dst.survivedAtCap + src.survivedAtCap) | 0;
  dst.count = (dst.count + src.count) | 0;
  dst.damageTaken = (dst.damageTaken + src.damageTaken) | 0;
  dst.sumActiveTicks = (dst.sumActiveTicks + src.sumActiveTicks) | 0;
  dst.sumMaxPathFracPermille = (dst.sumMaxPathFracPermille + src.sumMaxPathFracPermille) | 0;
  dst.sumLifetimeCappedTicks = (dst.sumLifetimeCappedTicks + src.sumLifetimeCappedTicks) | 0;
}

/**
 * Сумма списка записей — поле `total` результата волны (§8.17: `total: sum(telemetry)`).
 *
 * Возвращается новая запись: `total` едет в `WaveResult` рядом с самими группами, и общая ссылка
 * с первой из них означала бы, что сумма меняется вместе с группой.
 *
 * Пустой список — ошибка, а не пустая запись: длины массивов заданы расстановкой и биомом
 * (`emptyTelemetry`), и угадать их здесь неоткуда. В волне всегда есть хотя бы одна группа.
 */
export function sumTelemetry(list: readonly GroupTelemetry[]): GroupTelemetry {
  if (list.length === 0) throw new Error('telemetry: сумма пустого списка — длины массивов неизвестны');
  const total = cloneTelemetry(list[0]);
  for (let i = 1; i < list.length; i++) accumulate(total, list[i]);
  return total;
}

/**
 * Телеметрия волны по группам — форма §8.17 (`collectTelemetry(state, wave.groups)`).
 *
 * Что здесь считается, а что накоплено раньше. Все поля, кроме трёх, тик накапливает по ходу волны
 * прямо в `state.telemetry[groupIndex]`. Здесь дописываются:
 *
 * 1. `count` — размер группы из `WaveSpec` (знаменатель формул C13, D173);
 * 2. `survivedAtCap` — живые на конец волны: они считаются одним проходом по слотам, потому что до
 *    последнего тика неизвестно, кто доживёт, а тик не должен тратить на это ни одного действия
 *    (§17.8 — 90 нс на существо-тик);
 * 3. `sumLifetimeCappedTicks` **этих же живых** — третья и последняя точка свёртки поштучного
 *    времени (D216). Первые две стоят на шагах смертей и утечки, где слот освобождается; доживший
 *    до потолка не освобождается вовсе, и без этого прохода его вклад пропал бы — то есть занижены
 *    оказались бы ровно те существа, которые прожили дольше всех, а `lifetime_n` ради них и
 *    считается. Проход тот же самый, что у `survivedAtCap`: второго обхода слотов не заводится.
 *
 * Записи копируются: `WaveResult` переживает `SimState`, буферы которого переиспользуются между
 * волнами и уходят из Worker через `transfer` (§17.7).
 */
export function collectTelemetry(state: SimState, groups: readonly WaveGroup[]): GroupTelemetry[] {
  const out: GroupTelemetry[] = new Array<GroupTelemetry>(state.telemetry.length);
  for (let g = 0; g < state.telemetry.length; g++) {
    const one = cloneTelemetry(state.telemetry[g]);
    if (g < groups.length) one.count = groups[g].count;
    one.survivedAtCap = 0;
    out[g] = one;
  }

  const stateCol = state.creatures.columns[CreatureColumn.state];
  const groupCol = state.creatures.columns[CreatureColumn.groupIndex];
  const cap = lifetimeNormTicks(state.content, state.biome);
  // Обход по возрастанию слота, а не `id` (D75): тот же порядок, что у хэша и у всех шагов тика.
  // Дыры пропускаются по `occupied`, а не по колонкам: освобождённый слот обнулён целиком, и его
  // `state` равен нулю, то есть коду `dormant` — живому существу, дремлющему у входа (D176).
  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    const st = stateCol[slot];
    if (st === CreatureState.dead || st === CreatureState.leaked) continue;
    const group = groupCol[slot];
    if (group >= 0 && group < out.length) {
      out[group].survivedAtCap++;
      foldLifetimeTicks(out[group], state.activeTicks[slot], cap);
    }
  }
  return out;
}
