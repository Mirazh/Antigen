/**
 * Сетка поля: типы клеток, соседство и восемь табличных направлений (C3, GDD §5.1, §5.2, §5.3).
 *
 * Сетка 24×16 по умолчанию, клетка — 1024 мировых единицы (C3). Клетка адресуется одним числом
 * `i = y × width + x`: и `cells`, и `routeTag`, и поля flow-field дня 1 — плоские типизированные
 * массивы, потому что их хэширует `hashState` без канонизации (§17.2).
 *
 * Направлений восемь и они табличные: §17.2 запрещает ядру тригонометрию и `Math.sqrt`, а
 * замена названа там же дословно — «8 табличных направлений (1024; диагонали 724)». Значения
 * лежат готовыми и в рантайме не вычисляются: посчитанная на старте таблица прошла бы все тесты
 * дня и уронила бы паритет Node ↔ WebKit (T-0.1.8), потому что считалась бы уже на целевом движке.
 */

import type { BiomeData } from '../content/biome';
import type { ClassParams } from '../flowfield/flowfield';
import type { Layout } from '../sim/layout';
import type { TowerField } from '../sim/towers';

/**
 * Типы клеток — числовые коды в порядке таблицы C3 (`wall`, `tissue`, `buildable`, `spawn_vessel`,
 * `core_organ`, `barrier`, `tower`). Порядок — часть контракта: коды лежат в `Uint8Array cells`,
 * который входит в хэш состояния, и переставить их значит сменить все хэши и все реплеи.
 *
 * Объект-константа, а не `enum`: `isolatedModules` (таблица «Умолчания по инструментам») запрещает
 * `const enum`, а обычный `enum` — единственная TS-конструкция, у которой есть рантайм-форма.
 */
export const CellType = {
  /** Стенка: не проходима, не строима, цена flow-field ∞. */
  wall: 0,
  /** Ткань: гарантированный проход, не строима. */
  tissue: 1,
  /**
   * Строимая ткань (на поле «Препарата» — строма): пока пуста, проходима по §5.2 (`walkable`), а
   * существу — только классу с геном маршрута от порога (D309, `walksStroma`).
   */
  buildable: 2,
  /** Сосуд-вход. */
  spawn_vessel: 3,
  /** Ядро-орган 2×2 — цель. */
  core_organ: 4,
  /** Барьер: проходим только для класса с `burrow > 0` (T-0.1.6, `passableFor`). */
  barrier: 5,
  /** Клетка занята башней. */
  tower: 6,
} as const;

/** Код клетки — одно из значений таблицы C3. */
export type CellType = (typeof CellType)[keyof typeof CellType];

/**
 * Восемь направлений шагом в клетку. Индексы 0–3 — ортогональные, 4–7 — диагональные: этого
 * требует ветка `o < 4` в коде `buildFlowField` (§5.3), которая по индексу отличает прямой шаг от
 * диагонального (цена ×1448/1024).
 *
 * Порядок внутри каждой четвёрки закреплён D161: восток, юг, запад, север, затем юго-восток,
 * юго-запад, северо-запад, северо-восток. Он же зафиксирован `OPPOSITE`.
 *
 * Переставлять нельзя, и причина не в игре: перестановка внутри групп поле flow-field не меняет —
 * ни расстояний, ни направлений как векторов (у фиксированной клетки каждый сосед свой, а ничьи
 * между источниками разрешает куча по `(dist, index)`). Но сами числа `dir` — это кодировка, и с
 * дня 2 они входят в `SimState`, а значит в `hashState` и `hashWaveEnd`: другой порядок обесценит
 * реплеи и золотые фикстуры, не изменив в игре ничего.
 */
export const DIRS8: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
  [1, -1],
];

/**
 * Те же восемь направлений в мировых единицах: 1024 на ортогональный шаг, 724 на ось диагонали
 * (§17.2, §5.3). 724 — не «724.077…», округлённое на старте, а записанное число: движение
 * `x += trunc(speed × dirX / 1024)` (D74) обязано совпасть до последнего бита во всех движках.
 */
export const DIR_VECTORS: readonly (readonly [number, number])[] = [
  [1024, 0],
  [0, 1024],
  [-1024, 0],
  [0, -1024],
  [724, 724],
  [-724, 724],
  [-724, -724],
  [724, -724],
];

/**
 * Обратное направление: `DIRS8[OPPOSITE[o]] = −DIRS8[o]`. Нужно `buildFlowField` (§5.3), который
 * идёт от ядра наружу и записывает в клетку направление обратно к источнику.
 */
export const OPPOSITE: readonly number[] = [2, 3, 0, 1, 6, 7, 4, 5];

/**
 * Рабочая сетка одной расстановки. `cells` — копия `BiomeData.cells`: `canPlace` помечает клетку
 * временно, а `Layout` дня 2 (T-0.2.3) кладёт на неё башни и барьеры, и данные биома при этом
 * остаются нетронутыми. `routeTag` копией не нужен — маршрутная разметка от построек не зависит.
 */
export interface Grid {
  width: number;
  height: number;
  /** Рабочая копия карты: коды `CellType`, длина `width × height`. */
  cells: Uint8Array;
  /** Маршрутная разметка 0..3 из данных биома (C3), общая с `BiomeData`. */
  routeTag: Uint8Array;
  /** Входы биома с посчитанным индексом клетки: §5.2 читает `s.index`, C6 хранит только `x` и `y`. */
  spawns: { x: number; y: number; index: number }[];
  /** Индексы четырёх клеток ядра 2×2 по возрастанию. */
  coreIndices: Int32Array;
  /**
   * Запечённая расстановка: покрытие клеток башнями и поле замедления (C3, §5.3 — «поля замедления
   * и страха запекаются на старт волны»). Заполняет её `bakeTowerField` (T-0.2.4), которую зовёт
   * `startWave` сразу после `applyLayout`.
   *
   * У свежей сетки покрытие пустое, и это не заглушка, а норма: по такой сетке считается
   * `distBase`, который башен не видит по определению (D77). Тип объявлен в `sim/towers.ts` и
   * импортирован **только как тип** — значение отсюда не импортируется, чтобы сетка осталась ниже
   * симуляции по зависимостям (та же причина, что у `ClassParams`).
   */
  towerField: TowerField;
}

/** Рабочая сетка из данных биома. Индекс входа считается здесь: C6 хранит вход как `{ x, y }`. */
export function makeGrid(biome: BiomeData): Grid {
  const core = biome.core.y * biome.width + biome.core.x;
  const cells = biome.width * biome.height;
  return {
    width: biome.width,
    height: biome.height,
    cells: biome.cells.slice(),
    routeTag: biome.routeTag,
    spawns: biome.spawns.map((s) => ({ x: s.x, y: s.y, index: s.y * biome.width + s.x })),
    coreIndices: Int32Array.of(core, core + 1, core + biome.width, core + biome.width + 1),
    // Пустое покрытие строится здесь, а не вызовом конструктора из `sim/towers.ts`: импорт
    // значения из симуляции в сетку замкнул бы модули по значениям. Поля пять, и любое расхождение
    // с объявлением `TowerField` ловится типом возврата.
    towerField: {
      slowPermille: new Int32Array(cells),
      coverStart: new Int32Array(cells + 1),
      coverTower: new Int32Array(0),
      instances: [],
      content: null,
    },
  };
}

/**
 * Клетка проходима: `tissue | buildable | spawn_vessel | core_organ` (§5.2). `barrier` сюда не
 * входит — он проходим только для класса с `burrow > 0`, и это отдельная функция `passableFor`
 * (T-0.1.6): у неё есть параметры класса, а у `walkable` их нет.
 *
 * Индекс `−1` («нет клетки», см. `shift`) — не проходим: §5.2 передаёт сюда результат `shift`
 * без проверки.
 */
export function walkable(grid: Grid, i: number): boolean {
  if (i < 0) return false;
  const t = grid.cells[i];
  return t === CellType.tissue || t === CellType.buildable || t === CellType.spawn_vessel || t === CellType.core_organ;
}

/** Клетки ядра 2×2 — источник обхода и в `canPlace` (§5.2), и в `buildFlowField` (§5.3). */
export function coreCells(grid: Grid): Int32Array {
  return grid.coreIndices;
}

/**
 * Сдвиг клетки на `(dx, dy)`; `−1`, если вышли за край.
 *
 * Проверка по столбцу обязательна: без неё шаг влево из столбца 0 даёт хвост предыдущего ряда, и
 * поле «заворачивается» — путь находится там, где его нет.
 */
export function shift(grid: Grid, i: number, dx: number, dy: number): number {
  const x = (i % grid.width) + dx;
  const y = Math.trunc(i / grid.width) + dy;
  if (x < 0 || x >= grid.width || y < 0 || y >= grid.height) return -1;
  return y * grid.width + x;
}

/** Сосед по направлению `o` из `DIRS8`; `−1`, если за краем. Форма вызова — из §5.3. */
export function neighbor(grid: Grid, i: number, o: number): number {
  const d = DIRS8[o];
  return shift(grid, i, d[0], d[1]);
}

/**
 * Диагональный шаг `o` из клетки `i` срезает угол — то есть запрещён (§5.2): диагональ разрешена,
 * только если обе ортогональные соседние клетки проходимы. Для ортогональных шагов — всегда
 * `false`.
 *
 * Тот же запрет записан внутри `canPlace` выражением из §5.2, и это не дублирование по недосмотру:
 * §5.2 даёт правило кодом внутри BFS, а §5.3 вызывает его отдельной функцией. `canPlace` перенесён
 * дословно, поэтому оба вида остаются.
 *
 * Проходимость здесь — `walkable`, то есть без класса генома, ровно как в §5.2. Необязательный
 * четвёртый параметр `k` — форма вызова из §5.3 (`cutsCorner(grid, i, o, k)`), добавленная
 * T-0.1.6: с ним угол проходим по проходимости класса — по `barrier`, если класс норный, и по строме
 * `buildable`, только если класс её проходит (`walksStroma`, D309). Без него правило остаётся
 * правилом §5.2, поэтому `canPlace` и все вызовы фазы строительства не меняются.
 *
 * Тип параметра — `ClassParams` из `flowfield`, импортированный только как тип: при
 * `verbatimModuleSyntax` такой импорт стирается, и рантайм-зависимости сетки от flow-field не
 * возникает (§17.1 — зависимости идут вниз).
 */
export function cutsCorner(grid: Grid, i: number, o: number, k?: ClassParams): boolean {
  const d = DIRS8[o];
  const dx = d[0];
  const dy = d[1];
  if (dx === 0 || dy === 0) return false;
  return !(cornerPassable(grid, shift(grid, i, dx, 0), k) && cornerPassable(grid, shift(grid, i, 0, dy), k));
}

/**
 * Класс проходит строму `buildable` (D309): |`path_preference`| не меньше порога класса
 * (`stromaPathPreferencePermille`, из `tuning.movement` через `flowFieldClass`) — знак не важен —
 * или положительный `tower_fear`. `tower_fear` приходит уже через правило 9 (`flowFieldClass`,
 * D226), поэтому подпороговый ген строму не открывает; отрицательный — тоже (ненормализованный
 * геном фаззинга дня 9).
 *
 * Одно место на обе проходимости класса — клетки (`passableFor` в `flowfield`) и угла
 * (`cornerPassable` ниже): живёт здесь, в сетке, потому что `flowfield` импортирует сетку, а
 * обратный импорт замкнул бы модули в цикл. Порог приходит в параметрах класса, а не из модуля: в
 * ядре чисел игры нет (§18.5).
 */
export function walksStroma(k: ClassParams): boolean {
  return Math.abs(k.pathPreferencePermille) >= k.stromaPathPreferencePermille || k.towerFearPermille > 0;
}

/**
 * Клетка проходима для класса `k` (C3): сосуд, вход и ядро — всем; строма `buildable` — классу, у
 * которого `walksStroma` (D309); `barrier` — классу с `burrow` > 0; стенка и башня — никому.
 *
 * Единственное место этой нормы: её берут и Дейкстра поля (`passableFor` во `flowfield`), и правило
 * углов (`cutsCorner`), и проверка путей по сосудам при загрузке биома. Живёт она здесь, а не во
 * `flowfield`, потому что сетка не импортирует поле направлений, а поле — сетку.
 *
 * @param grid сетка
 * @param j индекс клетки или `−1`
 * @param k параметры класса
 */
export function passableForClass(grid: Grid, j: number, k: ClassParams): boolean {
  if (j < 0) return false;
  const t = grid.cells[j];
  if (t === CellType.buildable) return walksStroma(k);
  if (t === CellType.barrier) return k.burrowPermille > 0;
  return walkable(grid, j);
}

/**
 * Ортогональная клетка угла проходима: без класса — правило §5.2 (`walkable`), с классом — норма
 * `passableForClass`.
 */
function cornerPassable(grid: Grid, j: number, k?: ClassParams): boolean {
  return k === undefined ? walkable(grid, j) : passableForClass(grid, j, k);
}

/**
 * Наложить расстановку на рабочую копию карты: клетки башен становятся `tower`, клетки барьеров —
 * `barrier` (таблица «Скелет репозитория», T-0.1.5 → T-0.2.3).
 *
 * Без этого шага ни `canPlace`, ни `costK` построек не видят: башня стоит ценой ∞ именно потому,
 * что её клетка помечена в `cells` (C3, §5.3), а барьер проходим только для класса с `burrow` > 0.
 * Поэтому вызов идёт в `startWave` до того, как печётся первое поле класса.
 *
 * Проверок «сюда можно ставить» здесь нет: правило «нельзя перекрыть путь» и вся валидация
 * постройки живут в `canPlace` (§5.2) и `applyBuildAction` (T-0.5.6). Эта функция переносит уже
 * принятую расстановку, поэтому единственный отказ — координата вне поля: она означала бы
 * испорченный `Layout`, а не спорную постройку.
 *
 * Тип `Layout` импортирован только как тип: при `verbatimModuleSyntax` такой импорт стирается, и
 * рантайм-зависимости сетки от `sim` не возникает (§17.1 — зависимости идут вниз).
 */
export function applyLayout(grid: Grid, layout: Layout): void {
  for (const tower of layout.towers) grid.cells[indexInside(grid, tower.x, tower.y, 'башни')] = CellType.tower;
  for (const barrier of layout.barriers) {
    grid.cells[indexInside(grid, barrier.x, barrier.y, 'барьера')] = CellType.barrier;
  }
}

/** Индекс клетки с проверкой границ: `Layout` вне поля — испорченные данные, а не край карты. */
function indexInside(grid: Grid, x: number, y: number, what: string): number {
  if (x < 0 || x >= grid.width || y < 0 || y >= grid.height) {
    throw new RangeError(`applyLayout: клетка ${what} (${x}, ${y}) вне поля ${grid.width}×${grid.height}`);
  }
  return y * grid.width + x;
}
