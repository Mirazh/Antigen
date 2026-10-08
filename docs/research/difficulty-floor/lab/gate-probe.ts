import { contentWith } from './lib';
import { buildBaseField, makeGrid, walkable } from '@antigen/core';
const c = contentWith(); const b = c.biomes['biome:bloodstream']; const g = makeGrid(b); const f = buildBaseField(b);
console.log('dist спавнов:', b.spawns.map((s) => f.dist[s.y * b.width + s.x]));
for (const T of [60, 80, 100, 140]) {
  const cells: number[] = [];
  for (let i = 0; i < g.cells.length; i++) if (f.dist[i] > 0 && f.dist[i] <= T && walkable(g, i)) cells.push(i);
  console.log(`T=${T}: ${cells.length} клеток`);
  const rows: string[] = [];
  for (let y = 0; y < b.height; y++) { let l = ''; for (let x = 0; x < b.width; x++) { const i = y * b.width + x; l += cells.includes(i) ? '*' : ['#', '.', '+', 'S', 'C'][g.cells[i]] ?? '?'; } rows.push(l); }
  if (T === 100) console.log(rows.join('\n'));
}
