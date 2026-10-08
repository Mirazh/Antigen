/** Сверка стенда с каноном: лабораторный раннер + labDense({}) против runBotRun + denseBot(). */
import { runBotRun, runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { denseBot } from '../../../../packages/sim-cli/src/bots/dense';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
import type { DifficultyId } from '@antigen/core';

const content = contentWith();
const seeds = runSeeds(0x1b2c3d4e, 3);
let bad = 0;
for (const difficulty of ['carrier', 'outbreak', 'pandemic'] as DifficultyId[]) {
  for (const seed of seeds) {
    const a = runBotRun(content, { seed, difficulty, biome: 'biome:bloodstream', waves: 15, builder: denseBot() });
    const b = runLab(content, { seed, difficulty, waves: 15, builder: labDense({}) });
    const ha = a.waves.map((w) => w.hashWaveEnd).join();
    const hb = b.waves.map((w) => w.hash).join();
    const ok = ha === hb && a.defeatWave === b.defeatWave && a.pipelineErrors === b.pipelineErrors;
    if (!ok) bad++;
    console.log(difficulty, seed >>> 0, ok ? 'OK' : 'MISMATCH', 'leak15', a.waves[14].leakPermille, b.waves[14].leak);
  }
}
console.log(bad === 0 ? 'PARITY OK' : `PARITY BROKEN: ${bad}`);
process.exitCode = bad === 0 ? 0 : 1;
