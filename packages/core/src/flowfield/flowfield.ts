/**
 * Flow-field с ценой клеток: Дейкстра от ядра с целыми ценами (C3, GDD §5.3) и базовое поле
 * расстояния `distBase` (D77).
 *
 * Поле строится ОТ ядра наружу, а в клетку пишется направление ОБРАТНО к источнику (`OPPOSITE[o]`):
 * одна Дейкстра даёт маршрут для всех клеток сразу, а существу на каждом тике нужно ровно одно
 * число — куда шагнуть. Цены целые, поэтому при равных ценах Дейкстра вырождается в BFS (C3), а
 * ничьи в очереди разрешаются меньшим индексом клетки (`IntMinHeap`): без этого два прогона одного
 * сида дают разные `dir` и разный хэш.
 *
 * Что здесь НЕ считается. Поле не пересчитывается во время волны: замедление и страх «запекаются»
 * на старт волны (C3, §5.3) — это требование детерминизма, а не оптимизация. `costK` читает их из
 * `grid.towerField`, который `startWave` заполняет один раз (T-0.2.4), поэтому цена клетки внутри
 * волны постоянна по построению, а не по договорённости. Пятое слагаемое формулы `cost_k` —
 * `edema_penalty` — появляется только после раннего доступа вместе с зонами (D24).
 *
 * Зависимость на `sim/towers.ts` (`dpsEffective`, `slowPermilleAt`) — та, которую называет
 * контракт T-0.2.4: «`dpsEffective` живёт там, а не в `flowfield`, потому что это оценка башни;
 * `buildFlowField` зовёт её через `expectedDamage`». Модули замкнуты в кольцо
 * (`flowfield → sim/towers → sim/state → flowfield`), и это безопасно ровно потому, что ни один из
 * трёх не читает импортированное значение на уровне модуля: все обращения — внутри функций, то
 * есть после того, как кольцо инициализировано.
 */

import type { BiomeData } from '../content/biome';
import type { Genome } from '../genome/genome';
import type { Grid } from '../grid/grid';
import {
  CellType,
  OPPOSITE,
  coreCells,
  cutsCorner,
  makeGrid,
  neighbor,
  passableForClass,
  walkable,
} from '../grid/grid';
// Тиков в секунде — общая константа шага §17.2: делитель `crossTicks / 20` в `expectedDamage` (§5.3).
import { TICKS_PER_SECOND } from '../math/time';
import { dpsEffective, slowPermilleAt } from '../sim/towers';
import { IntMinHeap } from './heap';

/**
 * «Недостижимо»: цена ∞ таблицы C3 и значение `dist` у клетки, до которой пути нет.
 *
 * Величина выбрана мной (документы называют ∞ словом): максимум Int32, то есть наибольшее число,
 * которое переживает `Int32Array` без переполнения. Ни одно реальное расстояние к нему не
 * приблизится — 448 клеток по цене 10 дают меньше 5 тысяч, — а сравнение `d + step < out.dist[j]`
 * остаётся корректным, потому что `d` берётся только у уже достижимых клеток.
 */
export const INF = 0x7fffffff;

/** Поле направлений: форма из §5.3. Упаковку в `SimState.flow` (Int32Array, §17.5) делает T-0.2.3. */
export interface FlowField {
  /** Расстояние до ядра в ценах `costK`; `INF` — клетка недостижима. */
  dist: Int32Array;
  /** Индекс направления 0–7 в `DIRS8`; `−1` — «стоит на месте» (D102). */
  dir: Int8Array;
}

/**
 * Параметры класса генома, от которых зависит цена клетки. Тип §5.3 называет (`k: ClassParams`),
 * но не объявляет: поля вычитаны из формулы `cost_k` и из правила «`barrier` проходим только для
 * класса с `burrow` > 0» (C3). Имена — контракт карточки T-0.1.6.
 *
 * Все четыре гена — в промилле, как в `Genome`: C3 говорит прямо, что в формулах `cost_k` гены стоят
 * в промилле (`tower_fear` 1.0 = 1000, `path_preference` ±1.0 = ±1000, `resist_signal` 0.8 = 800). В
 * промилле и порог стромы D309 — пятое число, но не ген, а ручка контента (`tuning.movement`).
 * На дне 1 читается только `burrowPermille` — остальные три ждут T-0.2.4, но объявлены здесь,
 * потому что тип принадлежит формуле, а не задаче: `flowFieldClass` (T-0.2.2) собирает его из
 * генома целиком.
 */
export interface ClassParams {
  /** `burrow` в промилле: > 0 — класс проходит `barrier` (C3). */
  readonly burrowPermille: number;
  /** `resist_signal` в промилле: множитель `slow_penalty` (C5, ген 11: «`slow_penalty` ×(1−v)»). */
  readonly resistSignalPermille: number;
  /**
   * `tower_fear` в промилле (после правила 9, D226): множитель `fear_penalty` (C3); > 0 — класс
   * проходит строму `buildable` (D309, `walksStroma`).
   */
  readonly towerFearPermille: number;
  /**
   * `path_preference` в промилле со знаком: `route_penalty` на непредпочитаемом маршруте (C3);
   * модуль не меньше `stromaPathPreferencePermille` — класс проходит строму `buildable` (D309,
   * `walksStroma`).
   */
  readonly pathPreferencePermille: number;
  /**
   * Порог стромы D309 в промилле — `tuning.movement.stromaPathPreferencePermille`: класс с
   * |`path_preference`| не меньше него проходит строму. Не свойство генома, а ручка контента; в класс
   * его кладёт `flowFieldClass`, и обе проходимости класса — клетки (`passableFor`) и угла
   * (`cutsCorner` с классом) — читают его отсюда через одну функцию `walksStroma`, а не литералом.
   */
  readonly stromaPathPreferencePermille: number;
  /**
   * Геном класса: §5.3 пишет `dpsEffective(tower, genome_k)` — оценка башни считается против
   * стойкостей и оболочки того самого генома, которым класс и определён («класс `k` = уникальный
   * геном волны», C3). Добавлено T-0.2.4 вместе с `expectedDamage`: без генома пятое слагаемое
   * цены клетки невычислимо.
   */
  readonly genome: Genome;
  /**
   * Скорость класса, единиц за тик: `crossTicks = 1024 / speedUnitsPerTick` в `expectedDamage`
   * (§5.3). Добавлено T-0.2.4 по той же причине; собирает поле `flowFieldClass` тем же выражением
   * §7.6, которым его считает `derivePhenotype`.
   */
  readonly speedUnitsPerTick: number;
}

/**
 * Базовая цена клетки — колонка «Базовая цена flow-field» таблицы C3, индекс = код `CellType`.
 *
 * Ряд лежит готовым и по порядку кодов: `base(cell)` — это чтение таблицы, а не вычисление, и
 * порядок здесь тот же, что у `CellType`, то есть тот же, что в хэшируемом `cells`.
 */
const BASE_COST: readonly number[] = [
  INF, // wall — ∞
  10, // tissue
  10, // buildable
  10, // spawn_vessel
  0, // core_organ — цель
  INF, // barrier — ∞, кроме класса с burrow > 0 (см. costK)
  INF, // tower — ∞
];

/** Цена `barrier` для класса с `burrow` > 0 (C3): три обычных шага. */
const BARRIER_COST_BURROW = 30;

/** Число генов в `Genome` (C5): длина нулевого генома `BASE_CLASS`. */
const GENOME_LENGTH = 22;

/**
 * Класс без единого включённого гена — им считаются цены `distBase` (D77: цены только `base(cell)`).
 *
 * Нулевые `resistSignalPermille`, `towerFearPermille` и `pathPreferencePermille` обнуляют три
 * слагаемых T-0.2.4 тождественно, а `genome` и `speedUnitsPerTick` до них не доходят: их читает
 * только `expectedDamage`, а он вызывается лишь при `tower_fear > 0`. Плюс сетка, по которой
 * считается `distBase`, башен не несёт вовсе (D77).
 *
 * Проходимость этого класса `distBase` НЕ берёт: у класса без генов маршрута строма закрыта (D309),
 * а базовое поле обязано покрывать и её — см. `buildDistBase`. Порог стромы здесь поэтому не
 * читается никем; нуль — «строма открыта каждому классу» — выбран так, чтобы и прочтение через
 * класс совпало с `walkable`, если кто-то когда-нибудь его сделает.
 */
const BASE_CLASS: ClassParams = {
  burrowPermille: 0,
  resistSignalPermille: 0,
  towerFearPermille: 0,
  pathPreferencePermille: 0,
  stromaPathPreferencePermille: 0,
  genome: new Int32Array(GENOME_LENGTH),
  speedUnitsPerTick: 1,
};

/**
 * Класс без генов маршрута с порогом стромы из контента (D309): так ходит дикий тип. Нужен проверке
 * путей по сосудам при загрузке биома — она обязана открыть строму ровно тогда, когда её открывает
 * поле направлений, в том числе при законном пороге 0.
 *
 * @param stromaPathPreferencePermille порог `tuning.movement.stromaPathPreferencePermille`
 */
export function routelessClass(stromaPathPreferencePermille: number): ClassParams {
  return { ...BASE_CLASS, stromaPathPreferencePermille };
}

/**
 * Множитель `fear_penalty` (C3): `trunc(tower_fear_permille × expectedDamage / 4000)`. Проверка
 * §5.3: при `tower_fear = 1000` и `expectedDamage = 16` клетка дорожает на 4.
 */
const FEAR_DIVISOR = 4000;

/** Множитель `route_penalty` (C3): `trunc(6 × |path_preference| / 1000)` — 6 за клетку при v = ±1. */
const ROUTE_PENALTY_PER_UNIT = 6;

/** Множитель `slow_penalty` (C3): базовая цена клетки 10, отсюда `trunc(10 × slow × (1000 − r) / 10⁶)`. */
const SLOW_PENALTY_PER_UNIT = 10;

/** Клетка — 1024 мировых единицы: числитель `crossTicks = 1024 / speedUnitsPerTick` (C3). */
const CELL_UNITS = 1024;

/**
 * Теги маршрутов, которые наказывает `path_preference` (C5, ген 6): `v > 0` — тег 1 («север/A»),
 * `v < 0` — тег 2 («юг/B»). Теги 0 и 3 не наказываются никогда.
 *
 * Скобка канона называет **наказываемый** тег, а не предпочитаемый: вероятности входа в той же
 * строке дают `P(B) = (1 + v)/2`, то есть `v > 0` тянет к маршруту B (тег 2), а дорожает
 * противоположный ему тег 1. Перепутать знак — увести всю популяцию по чужому каналу.
 */
const PENALIZED_TAG_POSITIVE = 1;
const PENALIZED_TAG_NEGATIVE = 2;

/**
 * Клетка проходима для класса `k` (C3): `tissue`, `spawn_vessel` и ядро — всегда; строма
 * `buildable` — только классу с |`path_preference`| не меньше порога или с положительным
 * `tower_fear` (D309, `walksStroma`); `barrier` — только классу с `burrow` > 0; стенка и башня —
 * никогда.
 *
 * Сама норма — `passableForClass` в `grid.ts`, одна на поле, правило углов и проверку путей по
 * сосудам при загрузке биома; тест `flowfield.test.ts` «правило углов и passableFor — одна норма для
 * каждого класса» держит это и дальше.
 *
 * `walkable` (§5.2) классов не знает и строму считает проходимой: им живёт `canPlace` — правило
 * «нельзя перекрыть путь» — и `distBase` (D77).
 */
export function passableFor(grid: Grid, cell: number, k: ClassParams): boolean {
  return passableForClass(grid, cell, k);
}

/**
 * Ожидаемый урон на клетке для класса `k` (C3, §5.3): Σ по башням, накрывающим клетку,
 * `dpsEffective(tower, genome_k) × crossTicks / 20`, где `crossTicks = 1024 / speedUnitsPerTick` —
 * сколько тиков класс проводит в клетке.
 *
 * Проверка §5.3 целиком: макрофаг (20 DPS) против дикого типа (61 ед./тик, `crossTicks = 16`) даёт
 * `trunc(20 × 16 / 20) = 16`, и при `tower_fear = 1000` клетка дорожает на 4 при базовой цене 10.
 *
 * Башни берутся из запечённого покрытия сетки (`grid.towerField`), поэтому сетка без расстановки
 * честно даёт ноль: `distBase` башен не видит (D77), и это свойство сигнатуры, а не забывчивость
 * вызывающей стороны.
 *
 * Маскировку башен полем `interferon` (§5.3, помечено самим GDD как ⚠ допущение) здесь не
 * считаем: `interferon` — башня фазы 2, в прототипе её нет.
 */
export function expectedDamage(grid: Grid, cell: number, k: ClassParams): number {
  const field = grid.towerField;
  const content = field.content;
  // `null` — сетка без расстановки: покрытие пусто, и цикл ниже не сделал бы ни одного шага.
  // Проверка стоит ради типа, а не ради поведения.
  if (content === null || cell < 0) return 0;

  const crossTicks = Math.trunc(CELL_UNITS / Math.max(1, k.speedUnitsPerTick));
  let sum = 0;
  for (let at = field.coverStart[cell]; at < field.coverStart[cell + 1]; at++) {
    const tower = field.instances[field.coverTower[at]];
    sum += Math.trunc((dpsEffective(content, tower, k.genome) * crossTicks) / TICKS_PER_SECOND);
  }
  return sum;
}

/**
 * Цена входа в клетку для класса `k` — формула `cost_k` C3 и §5.3 целиком:
 *
 * ```
 * cost_k(cell) = base(cell)
 *              + slow_penalty   // trunc(10 × max(slow_permille) × (1000 − resist_signal_k) / 10⁶)
 *              + fear_penalty   // trunc(tower_fear_k × expectedDamage(cell, k) / 4000)
 *              + route_penalty  // trunc(6 × |path_preference_k| / 1000) на чужом маршруте
 *              + edema_penalty  // +10 в зоне «Отёк» — после EA (D24)
 * ```
 *
 * Замедление берётся по **сильнейшему** источнику, а не по сумме (D181): та же функция
 * `slowPermilleAt`, которой считается фактическая скорость существа (D82). Сумма дала бы клетке под
 * двумя тучными клетками штраф, которого в скорости нет, — и поле повело бы существ в обход
 * замедления, которого симуляция не применяет.
 *
 * Непроходимая клетка стоит `INF`. Складывать эту цену нельзя и не с чем: `buildFlowField` зовёт
 * `costK` только после `passableFor`, а наружу `INF` едет как ответ «сюда нет хода».
 *
 * Строма `buildable` стоит 10 и для класса, которому она закрыта (D309): решение меняет
 * проходимость, а не цены C3, и закрывает строму `passableFor`, а не эта функция.
 *
 * Штрафы клампятся снизу нулём. На нормализованном геноме (C5: `resist_signal` ≤ 0.8) они и так
 * неотрицательны; кламп нужен фаззингу дня 9, где ненормализованный геном дал бы отрицательное
 * ребро, а Дейкстра на отрицательных рёбрах перестаёт быть корректной вовсе.
 */
export function costK(grid: Grid, cell: number, k: ClassParams): number {
  if (cell < 0) return INF;
  const t = grid.cells[cell];
  let cost: number;
  if (t === CellType.barrier) {
    if (k.burrowPermille <= 0) return INF;
    cost = BARRIER_COST_BURROW;
  } else {
    cost = BASE_COST[t];
    if (cost === INF) return INF;
  }

  const slow = slowPermilleAt(grid, cell);
  if (slow > 0) {
    cost += Math.max(0, Math.trunc((SLOW_PENALTY_PER_UNIT * slow * (1000 - k.resistSignalPermille)) / 1_000_000));
  }

  // `expectedDamage` считается только при включённом гене: при `tower_fear = 0` слагаемое
  // тождественно нулевое, а обход покрытия клетки — работа на каждом ребре Дейкстры.
  if (k.towerFearPermille > 0) {
    cost += Math.max(0, Math.trunc((k.towerFearPermille * expectedDamage(grid, cell, k)) / FEAR_DIVISOR));
  }

  const preference = k.pathPreferencePermille;
  if (preference !== 0) {
    const penalizedTag = preference > 0 ? PENALIZED_TAG_POSITIVE : PENALIZED_TAG_NEGATIVE;
    if (grid.routeTag[cell] === penalizedTag) {
      cost += Math.trunc((ROUTE_PENALTY_PER_UNIT * Math.abs(preference)) / 1000);
    }
  }

  return cost;
}

/**
 * Поле направлений для класса `k` — код §5.3 дословно.
 *
 * Дословность несущая: `d > out.dist[i]` (ленивое удаление устаревших записей очереди), строгое
 * `<` при релаксации (первым выигрывает тот, кого очередь отдала раньше, то есть тай-брейк кучи) и
 * множитель диагонали `1448/1024` — каждое из трёх меняет поле, а вместе с ним движение всех
 * существ и хэш волны.
 *
 * Буфер `out` перезаписывается целиком (`fill`), поэтому его можно переиспользовать между
 * классами и между волнами — этого и ждёт `startWave` дня 2, которому §17.2 запрещает аллокации.
 *
 * Проходимость — класса `k`: `passableFor` и правило углов с тем же классом (C3, D309).
 */
export function buildFlowField(grid: Grid, k: ClassParams, out: FlowField): void {
  fillField(grid, k, true, out);
}

/**
 * Дейкстра §5.3 для обоих полей: поля класса (`byClass`) и `distBase`. Разница одна — чья
 * проходимость: класса `k` (`passableFor`, `cutsCorner(…, k)`) или правила §5.2 без класса
 * (`walkable`, `cutsCorner` без `k`), которым строится `distBase` (D77). Цены у обоих — `costK`.
 */
function fillField(grid: Grid, k: ClassParams, byClass: boolean, out: FlowField): void {
  out.dist.fill(INF);
  out.dir.fill(-1);
  const heap = new IntMinHeap(); // ключ (dist, index): при равной цене — меньший index
  for (const c of coreCells(grid)) {
    out.dist[c] = 0;
    heap.push(0, c);
  }
  while (heap.size > 0) {
    const [d, i] = heap.pop();
    if (d > out.dist[i]) continue;
    for (let o = 0; o < 8; o++) {
      const j = neighbor(grid, i, o);
      if (j < 0) continue;
      const open = byClass
        ? passableFor(grid, j, k) && !cutsCorner(grid, i, o, k)
        : walkable(grid, j) && !cutsCorner(grid, i, o);
      if (!open) continue;
      // Диагональ дороже прямой ровно в 1448/1024 раза (§5.3, ⚠ допущение GDD): 10 → 14.
      const step = o < 4 ? costK(grid, j, k) : Math.trunc((costK(grid, j, k) * 1448) / 1024);
      if (d + step < out.dist[j]) {
        out.dist[j] = d + step;
        out.dir[j] = OPPOSITE[o];
        heap.push(d + step, j);
      }
    }
  }
}

/**
 * Базовое поле расстояния до ядра (D77): одно на биом, цены только `base(cell)`, башен и барьеров
 * не видит — их в `BiomeData` нет по определению, и это не упущение сигнатуры, а её смысл.
 *
 * По нему ранжирует цели приоритет `first` и считается метрика прогресса. Поле стоимостей класса
 * для этого не годится: у каждого генома оно своё, и «ближе к ядру» означало бы разное для разных
 * существ — тот самый пробел, который закрыл D77.
 *
 * Считается один раз при загрузке биома, поэтому аллокация здесь допустима: в тике этот код не
 * работает.
 *
 * Проходимость — правило §5.2 без класса (`walkable`), а не класса без генов: строма в поле есть,
 * хотя дикому типу она закрыта (D309). Поле одно на всех, а по строме ходят линии с генами маршрута
 * — без её клеток у такого существа на строме доля пути (D76) и ключ `first` считались бы от `INF`.
 * Поэтому D309 базового поля не сдвинул ни на клетку.
 */
export function buildDistBase(biome: BiomeData): Int32Array {
  return buildBaseField(biome).dist;
}

/**
 * Базовое поле целиком — расстояние `distBase` и направления того же прохода Дейкстры (D77, D329).
 *
 * Направления нужны боту `dense`: «покрытие пути по `distBase`» D329 — это клетки кратчайших
 * маршрутов от входов к ядру, а кратчайший маршрут по полю — цепочка его собственных направлений.
 * Спуск по одному `dist` (шаг в соседа с меньшим расстоянием) с ним не совпадает: диагональ дороже
 * прямой (1448/1024), и сосед с меньшим `dist` не обязан лежать на кратчайшем пути. Восстановить же
 * шаг по ценам значило бы держать вторую копию `costK` и класса поля вне этого файла.
 *
 * Поле одно на биом и не видит ни башен, ни барьеров — как и `distBase`, половиной которого оно
 * является. Аллокация допустима по той же причине: в тике этот код не работает.
 *
 * @param biome данные биома
 */
export function buildBaseField(biome: BiomeData): FlowField {
  const grid = makeGrid(biome);
  const out: FlowField = {
    dist: new Int32Array(grid.cells.length),
    dir: new Int8Array(grid.cells.length),
  };
  fillField(grid, BASE_CLASS, false, out);
  return out;
}
