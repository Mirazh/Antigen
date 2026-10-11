/**
 * ДИАГНОСТИКА остановимости волны (не баланс реального забега!): жадная расстановка со знанием
 * будущего. Берётся ФАКТИЧЕСКИЙ состав волны из забега бота (входы групп уже назначены), и башни
 * ставятся по одной в клетку, дающую наименьшую утечку этой волны на нескольких сидах боя.
 * Состав и сиды оптимизации известны обороне заранее — игрок так не играет; результат отвечает на
 * вопрос «можно ли остановить ЭТУ волну N башнями вообще», то есть где узкое место: в правилах и
 * геометрии или в расстановке бота.
 * Запуск: tsx docs/research/difficulty-floor/lab/oracle.ts <cfg.json> <difficulty> <runIndex> <волна> [башен] [тип]
 */
import { readFileSync } from 'node:fs';
import type { DifficultyId, Layout, WaveSpec } from '@antigen/core';
import { CellType, applyBuildAction, battleSeed, makeGrid, simulateWave, streamSeed } from '@antigen/core';
import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
import type { CellCfg } from './cell';

const [cfgPath, difficulty, runIndexS, waveS, nS, typeS] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as CellCfg;
const content = contentWith(cfg.overlay ?? {});
const biome = content.biomes['biome:bloodstream'];
const seeds = runSeeds(Number(cfg.masterSeed) | 0, cfg.runs);
const seed = seeds[Number(runIndexS)];
const wave = Number(waveS);

let spec: WaveSpec | null = null;
let botLayout: Layout | null = null;
let botLeak = -1;
runLab(content, {
  seed,
  difficulty: difficulty as DifficultyId,
  waves: wave,
  builder: labDense(cfg.bot ?? {}),
  mode: cfg.mode ?? 'normal',
  onWave: (i) => {
    if (i.wave === wave) {
      spec = i.spec;
      botLayout = i.layout;
      botLeak = Math.trunc((i.result.leakedBiomass * 1000) / i.result.spawnedBiomass);
    }
  },
});
if (spec === null || botLayout === null) throw new Error('волна не сыграна');
const theSpec: WaveSpec = spec;
const bot: Layout = botLayout;
const N = nS !== undefined ? Number(nS) : bot.towers.length;
const type = typeS ?? 'tower:macrophage';
const optSeeds = [battleSeed(seed, wave), streamSeed(seed, 'oracle', wave, 1), streamSeed(seed, 'oracle', wave, 2)];
const testSeeds = [streamSeed(seed, 'oracle-test', wave, 1), streamSeed(seed, 'oracle-test', wave, 2), streamSeed(seed, 'oracle-test', wave, 3), streamSeed(seed, 'oracle-test', wave, 4)];

function leakOf(layout: Layout, ss: number[]): number {
  let leaked = 0, spawned = 0;
  for (const s of ss) {
    const r = simulateWave(content, layout, theSpec, s);
    leaked += r.leakedBiomass;
    spawned += r.spawnedBiomass;
  }
  return Math.trunc((leaked * 1000) / spawned);
}

const grid = makeGrid(biome);
const cells: number[] = [];
for (let c = 0; c < grid.cells.length; c++) if (grid.cells[c] === CellType.buildable) cells.push(c);
const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
const t0 = Date.now();
console.log(`волна ${wave}, ${difficulty}, забег ${runIndexS}: состав ${theSpec.groups.reduce((a, g) => a + g.count, 0)} существ; расстановка бота (${bot.towers.length} башен) утечка ${botLeak} ‰`);
for (let k = 0; k < N; k++) {
  let best = -1, bestLeak = Infinity;
  for (const cell of cells) {
    const trial: Layout = { ...layout, towers: [...layout.towers] };
    if (!applyBuildAction(content, trial, { type: 'build', tower: type, cell }).ok) continue;
    const l = leakOf(trial, optSeeds);
    if (l < bestLeak) { bestLeak = l; best = cell; }
  }
  applyBuildAction(content, layout, { type: 'build', tower: type, cell: best });
  console.log(`  башня ${k + 1}: (${best % biome.width},${Math.trunc(best / biome.width)}) → утечка на сидах подбора ${bestLeak} ‰ (${Math.round((Date.now() - t0) / 1000)} с)`);
  if (bestLeak === 0 && k >= 2) { console.log('  утечка 0 — дальше не добавляем'); break; }
}
console.log(`ИТОГ: ${layout.towers.length} башен типа ${type}; утечка на сидах подбора ${leakOf(layout, optSeeds)} ‰, на новых сидах ${leakOf(layout, testSeeds)} ‰ (расстановка бота на этих же сидах: ${leakOf(bot, testSeeds)} ‰)`);
console.log('клетки:', layout.towers.map((t) => `(${t.x},${t.y})`).join(' '));
