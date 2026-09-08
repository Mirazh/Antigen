/**
 * Правило «нельзя перекрыть путь» (C3, GDD §5.2).
 *
 * Постройка допустима, если после неё от **каждого** `spawn_vessel` есть путь до ядра по
 * проходимым клеткам. Проверка живёт в ядре, а не в UI: её вызывает и панель строительства
 * (T-0.5.6, `applyBuildAction`), и бот дня 8, и реплей — расстановка обязана отвергаться одинаково
 * во всех трёх.
 *
 * Код перенесён из §5.2 дословно, включая обход от ядра (а не от входов), 8-связность и запрет
 * срезания углов. Дословность здесь не педантизм: обход от ядра к входам и обход от входов к ядру
 * дают один ответ, а вот 8-связность без запрета срезания углов даёт другой — путь находится там,
 * где существо не пройдёт.
 */

import type { Grid } from './grid';
import { CellType, DIRS8, coreCells, shift, walkable } from './grid';

/** Постройка на клетке `i` допустима: все входы остаются достижимыми от ядра (§5.2). */
export function canPlace(grid: Grid, i: number): boolean {
  if (grid.cells[i] !== CellType.buildable) return false;
  grid.cells[i] = CellType.tower; // (1) временно пометить
  const reach = new Uint8Array(grid.cells.length);
  const q: number[] = [];
  for (const c of coreCells(grid)) {
    reach[c] = 1;
    q.push(c);
  } // (2) BFS от ядра, 8-связность
  for (let h = 0; h < q.length; h++)
    for (const [dx, dy] of DIRS8) {
      const j = shift(grid, q[h], dx, dy);
      if (j < 0 || reach[j] || !walkable(grid, j)) continue; // walkable: tissue | buildable | spawn_vessel | core_organ
      if (dx && dy && !(walkable(grid, shift(grid, q[h], dx, 0)) && walkable(grid, shift(grid, q[h], 0, dy)))) continue; // без срезания углов
      reach[j] = 1;
      q.push(j);
    }
  grid.cells[i] = CellType.buildable; // откат
  return grid.spawns.every((s) => reach[s.index] === 1); // (3) все входы достижимы
}
