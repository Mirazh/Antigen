import { contentWith } from './lib';
import { routeCells } from '../../../../packages/sim-cli/src/bots/dense';
import { wildRouteCells } from './bots';
const c = contentWith(); const b = c.biomes['biome:bloodstream'];
const T = ['#', '.', '+', 'S', 'C'];
const a = new Set(Array.from(routeCells(b))), w = new Set(Array.from(wildRouteCells(c, b)));
const left: string[] = [], right: string[] = [];
for (let y = 0; y < b.height; y++) {
  let l = '', r = '';
  for (let x = 0; x < b.width; x++) { const i = y * b.width + x; const t = T[b.cells[i]] ?? '?'; l += a.has(i) && t !== 'C' ? '*' : t; r += w.has(i) && t !== 'C' && t !== 'S' ? '~' : t; }
  left.push(l); right.push(r);
}
console.log(left.map((l, i) => l + '            ' + right[i]).join('\n'));
