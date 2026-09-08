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
 * на старт волны (C3, §5.3) — это требование детерминизма, а не оптимизация. И `costK` на дне 1
 * возвращает только `base(cell)`: остальные четыре слагаемых формулы `cost_k` (`slow_penalty`,
 * `fear_penalty`, `route_penalty`, `edema_penalty`) требуют башен, `dpsEffective` и зон, которых
 * ещё нет; их подключает T-0.2.4 одной правкой этого файла, а `edema_penalty` — только после EA
 * (D24).
 */

import type { BiomeData } from '../content/biome';
import type { Grid } from '../grid/grid';
import { CellType, OPPOSITE, coreCells, cutsCorner, makeGrid, neighbor, walkable } from '../grid/grid';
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
 * Все четыре — в промилле, как в `Genome`: C3 говорит прямо, что в формулах `cost_k` гены стоят в
 * промилле (`tower_fear` 1.0 = 1000, `path_preference` ±1.0 = ±1000, `resist_signal` 0.8 = 800).
 * На дне 1 читается только `burrowPermille` — остальные три ждут T-0.2.4, но объявлены здесь,
 * потому что тип принадлежит формуле, а не задаче: `flowFieldClass` (T-0.2.2) собирает его из
 * генома целиком.
 */
export interface ClassParams {
  /** `burrow` в промилле: > 0 — класс проходит `barrier` (C3). */
  readonly burrowPermille: number;
  /** `resist_signal` в промилле: множитель `slow_penalty` (T-0.2.4). */
  readonly resistSignalPermille: number;
  /** `tower_fear` в промилле: множитель `fear_penalty` (T-0.2.4). */
  readonly towerFearPermille: number;
  /** `path_preference` в промилле со знаком: `route_penalty` на непредпочитаемом маршруте (T-0.2.4). */
  readonly pathPreferencePermille: number;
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

/** Класс без единого включённого гена — им считается `distBase` (D77: цены только `base(cell)`). */
const BASE_CLASS: ClassParams = {
  burrowPermille: 0,
  resistSignalPermille: 0,
  towerFearPermille: 0,
  pathPreferencePermille: 0,
};

/**
 * Клетка проходима для класса `k`: то же, что `walkable` (§5.2), плюс `barrier` для класса с
 * `burrow` > 0 (C3). Единственное место, где проходимость зависит от генома.
 */
export function passableFor(grid: Grid, cell: number, k: ClassParams): boolean {
  if (walkable(grid, cell)) return true;
  return cell >= 0 && grid.cells[cell] === CellType.barrier && k.burrowPermille > 0;
}

/**
 * Цена входа в клетку для класса `k`. На дне 1 — только `base(cell)` из таблицы C3; четыре
 * оставшихся слагаемых формулы `cost_k` подключает T-0.2.4 (см. шапку файла).
 *
 * Непроходимая клетка стоит `INF`. Складывать эту цену нельзя и не с чем: `buildFlowField` зовёт
 * `costK` только после `passableFor`, а наружу `INF` едет как ответ «сюда нет хода».
 */
export function costK(grid: Grid, cell: number, k: ClassParams): number {
  if (cell < 0) return INF;
  const t = grid.cells[cell];
  if (t === CellType.barrier) return k.burrowPermille > 0 ? BARRIER_COST_BURROW : INF;
  return BASE_COST[t];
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
 */
export function buildFlowField(grid: Grid, k: ClassParams, out: FlowField): void {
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
      if (j < 0 || !passableFor(grid, j, k) || cutsCorner(grid, i, o, k)) continue;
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
 */
export function buildDistBase(biome: BiomeData): Int32Array {
  const grid = makeGrid(biome);
  const out: FlowField = {
    dist: new Int32Array(grid.cells.length),
    dir: new Int8Array(grid.cells.length),
  };
  buildFlowField(grid, BASE_CLASS, out);
  return out.dist;
}
