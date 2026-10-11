/** Ручные расстановки против ФАКТИЧЕСКОГО состава волны 15 (outbreak, сид 0): где предел остановимости? */
import { readFileSync } from 'node:fs';
import type { DifficultyId, Layout, WaveSpec } from '@antigen/core';
import { applyBuildAction, battleSeed, simulateWave, streamSeed, derivePhenotype } from '@antigen/core';
import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
const content = contentWith();
const biome = content.biomes['biome:bloodstream'];
const seed = runSeeds(0x1b2c3d4e, 1)[0];
let spec: WaveSpec | null = null;
runLab(content, { seed, difficulty: 'outbreak' as DifficultyId, waves: 15, builder: labDense({}), onWave: (i) => { if (i.wave === 15) spec = i.spec; } });
const S = spec as unknown as WaveSpec;
const seeds = [battleSeed(seed, 15), streamSeed(seed, 'm', 1), streamSeed(seed, 'm', 2), streamSeed(seed, 'm', 3)];
const w = biome.width;
function leak(cells: [number, number, string?][]): string {
  const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
  for (const [x, y, t] of cells) {
    const r = applyBuildAction(content, layout, { type: 'build', tower: t ?? 'tower:macrophage', cell: y * w + x });
    if (!r.ok) return `клетка (${x},${y}) отказ: ${r.reason}`;
  }
  let l = 0, s = 0, killed = 0;
  for (const sd of seeds) { const r = simulateWave(content, layout, S, sd); l += r.leakedBiomass; s += r.spawnedBiomass; killed += r.killedBiomass; }
  const cost = cells.reduce((a, [, , t]) => a + content.towers[t ?? 'tower:macrophage'].cost, 0);
  return `${cells.length} башен (${cost} АТФ): утечка ${Math.trunc((l * 1000) / s)} ‰`;
}
const cnt = S.groups.reduce((a, g) => a + g.count, 0);
const byEnt = [0, 0];
for (const g of S.groups) byEnt[g.spawnIndex] += g.count * derivePhenotype(g.genome, content).biomassCost;
console.log(`состав: ${cnt} существ, биомасса по входам N/S: ${byEnt[0]}/${byEnt[1]}`);
const row = (y: number, x0: number, x1: number) => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y] as [number, number]);
console.log('юг: ряд 12, x=12..19      ', leak(row(12, 12, 19)));
console.log('юг: ряды 12+14, x=12..19  ', leak([...row(12, 12, 19), ...row(14, 12, 19)]));
console.log('север: ряд 3, x=12..19    ', leak(row(3, 12, 19)));
console.log('обе стороны: 3 и 12, x=14..19', leak([...row(3, 14, 19), ...row(12, 14, 19)]));
console.log('обе стороны, 3+12+1+14, x=13..19', leak([...row(3, 13, 19), ...row(12, 13, 19), ...row(1, 13, 19), ...row(14, 13, 19)]));
const comp = (y: number, x0: number, x1: number): [number, number, string][] => row(y, x0, x1).map(([x, yy]) => [x, yy, 'tower:complement']);
console.log('10 комплементов (r=4) вдоль 12/3 x=15..19', leak([...comp(3, 15, 19), ...comp(12, 15, 19)]));

// ── Кривая «башни → утечка» для плотной двусторонней расстановки у ворот ядра (порядок: ближе к воротам, север/юг по очереди)
const order: [number, number][] = [];
for (let x = 19; x >= 8; x--) for (const [yn, ys] of [[3, 12], [1, 14]]) { order.push([x, yn]); order.push([x, ys]); }
const curve: string[] = [];
for (const n of [8, 12, 16, 20, 22, 24, 26, 28, 32]) curve.push(`${n}: ${leak(order.slice(0, n)).replace(/^.*утечка /, '')}`);
console.log('плотная двусторонняя расстановка у ворот (башни → утечка):', curve.join(' | '));
