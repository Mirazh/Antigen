import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
const content = contentWith({ tuning: { 'difficulty.carrier.mutationAmplitudePermille': 1, 'difficulty.outbreak.mutationAmplitudePermille': 1, 'difficulty.pandemic.mutationAmplitudePermille': 1 } });
const seeds = runSeeds(0x1b2c3d4e, 30);
for (const [d, i] of [['outbreak', 5], ['carrier', 2], ['outbreak', 6]] as const) {
  const r = runLab(content, { seed: seeds[i], difficulty: d, waves: 15, builder: labDense({}) });
  console.log(d, i, 'ошибки:', r.waves.filter((w) => w.error).map((w) => `после волны ${w.w}: ${w.error}`).slice(0, 3));
}
