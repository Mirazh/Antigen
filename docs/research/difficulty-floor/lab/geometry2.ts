import { contentWith } from './lib';
import { routeCells } from '../../../../packages/sim-cli/src/bots/dense';
import { wildRouteCells } from './bots';
import { towerRadiusUnits, makeGrid, CellType, DIR_VECTORS } from '@antigen/core';

const content = contentWith();
const biome = content.biomes['biome:bloodstream'];
const grid = makeGrid(biome);
const w = biome.width;
const CELL = DIR_VECTORS[0][0];
const base = routeCells(biome);
const wild = wildRouteCells(content, biome);
const key = (c: number) => `(${c % w},${Math.trunc(c / w)})`;
console.log('маршрут distBase:', base.length, 'клеток; строма среди них:', Array.from(base).filter((c) => grid.cells[c] === CellType.buildable).length);
console.log('маршрут дикого типа (поле класса):', wild.length, 'клеток; строма среди них:', Array.from(wild).filter((c) => grid.cells[c] === CellType.buildable).length);
const common = Array.from(base).filter((c) => wild.includes(c)).length;
console.log('общих клеток:', common);
const cov = (route: Int32Array, cell: number, r: number): number => {
  let n = 0;
  for (const rc of route) {
    const dx = ((rc % w) - (cell % w)) * CELL, dy = (Math.trunc(rc / w) - Math.trunc(cell / w)) * CELL;
    if (dx * dx + dy * dy <= r * r) n++;
  }
  return n;
};
for (const id of ['tower:macrophage', 'tower:complement', 'tower:neutrophil', 'tower:mast_cell']) {
  const r = towerRadiusUnits(content.towers[id]);
  const cells: { cell: number; b: number; wv: number }[] = [];
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    cells.push({ cell, b: cov(base, cell, r), wv: cov(wild, cell, r) });
  }
  cells.sort((a, b) => b.b - a.b || a.cell - b.cell); // порядок канонического бота
  const firstN = (n: number) => cells.slice(0, n);
  const useless = (n: number) => firstN(n).filter((c) => c.wv === 0).length;
  const lowUse = (n: number) => firstN(n).filter((c) => c.wv <= 1).length;
  console.log(`${id}: из первых 8 / 15 / 25 / 38 клеток канонического порядка не видят ни одной клетки пути дикого типа: ${useless(8)} / ${useless(15)} / ${useless(25)} / ${useless(38)}; видят ≤1: ${lowUse(8)} / ${lowUse(15)} / ${lowUse(25)} / ${lowUse(38)}`);
  // сколько в первых 15 у каждой стороны карты (север: y<8, юг: y>=8)
  const n15 = firstN(15);
  console.log(`   первые 15: север (y<8) ${n15.filter((c) => Math.trunc(c.cell / w) < 8).length}, юг ${n15.filter((c) => Math.trunc(c.cell / w) >= 8).length}`);
  if (id === 'tower:macrophage') console.log('   порядок первых 16:', firstN(16).map((c) => `${key(c.cell)}[b${c.b}/w${c.wv}]`).join(' '));
}
