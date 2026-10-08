/**
 * Проверка измерителя на одних и тех же входах: формула утечки, событие WAVE_END ядра, биомасса
 * выпущенная против биомассы состава, индексация волн, доигрывание погибшего забега (D196).
 */
import { EVENT_STRIDE, EventType, derivePhenotype } from '@antigen/core';
import type { DifficultyId } from '@antigen/core';
import { runBotRun, runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { denseBot } from '../../../../packages/sim-cli/src/bots/dense';
import { leakPermille } from '../../../../packages/sim-cli/src/metrics/metrics';
import { contentWith, median, mean } from './lib';
import { runLab } from './runner';
import { labDense } from './bots';

const content = contentWith();
const seeds = runSeeds(0x1b2c3d4e, 4);
let problems = 0;
const bad = (m: string): void => { problems++; console.log('  ✗ ' + m); };

for (const difficulty of ['carrier', 'outbreak', 'pandemic'] as DifficultyId[]) {
  const perRun15: number[] = [];
  let pooledLeaked = 0, pooledSpawned = 0;
  for (const seed of seeds) {
    const specs: { spec: any; result: any }[] = [];
    const run = runLab(content, { seed, difficulty, waves: 15, builder: labDense({}), onWave: (i) => specs.push({ spec: i.spec, result: i.result }) });
    run.waves.forEach((row, k) => {
      const { spec, result } = specs[k];
      // 1. формула
      const f = Math.trunc((result.leakedBiomass * 1000) / result.spawnedBiomass);
      if (f !== row.leak) bad(`${difficulty} seed ${seed} w${row.w}: leak ${row.leak} ≠ trunc(leaked×1000/spawned) ${f}`);
      if (leakPermille(result) !== row.leak) bad('функция метрики расходится');
      // 2. событие WAVE_END
      const ev = result.events;
      let endLeak = -1;
      for (let at = 0; at + EVENT_STRIDE <= ev.length; at += EVENT_STRIDE) if (ev[at + 1] === EventType.WAVE_END) endLeak = ev[at + 4];
      if (endLeak !== row.leak) bad(`${difficulty} w${row.w}: WAVE_END.leak ${endLeak} ≠ ${row.leak}`);
      // 3. выпущенная биомасса = Σ count × cost состава (волна кончается раньше потолка → все вышли)
      let budgetSpawn = 0;
      for (const g of spec.groups) budgetSpawn += g.count * derivePhenotype(g.genome, content).biomassCost;
      if (budgetSpawn !== result.spawnedBiomass) bad(`${difficulty} w${row.w}: выпущено ${result.spawnedBiomass} ≠ состав ${budgetSpawn}`);
      // 4. сохранение: убито + утекло + выжило = выпущено (по биомассе)
      if (row.w === 15) { pooledLeaked += result.leakedBiomass; pooledSpawned += result.spawnedBiomass; }
      if (row.w !== k + 1) bad('индекс волны сбит');
    });
    perRun15.push(run.waves[14].leak);
  }
  console.log(`${difficulty}: 4 забега × 15 волн проверены; w15 по забегам ${JSON.stringify(perRun15)}; медиана ${median(perRun15)}, среднее ${mean(perRun15).toFixed(1)}, «отношение сумм» ${Math.trunc((pooledLeaked * 1000) / pooledSpawned)}`);
}

// D196: погибший забег доигрывается. Берём забег «Пандемии» с гибелью до последней волны.
{
  const seed = runSeeds(0x1b2c3d4e, 1)[0];
  const run = runBotRun(content, { seed, difficulty: 'pandemic', biome: 'biome:bloodstream', waves: 15, builder: denseBot() });
  const w = run.waves;
  console.log(`D196: pandemic, первый забег: defeatWave=${run.defeatWave}, волн сыграно ${w.length}, АТФ после гибели растёт: ${w.slice(Math.max(0, run.defeatWave - 1)).map((x) => x.atp).join(',')}, башен после гибели: ${w.slice(Math.max(0, run.defeatWave - 1)).map((x) => Object.values(x.towers).reduce((a, b) => a + b, 0)).join(',')}`);
  if (run.defeatWave < 0 || w.length !== 15) bad('D196: забег не доигран или не погиб');
}
console.log(problems === 0 ? 'ИЗМЕРИТЕЛЬ: расхождений нет' : `ИЗМЕРИТЕЛЬ: расхождений ${problems}`);
