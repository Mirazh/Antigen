/**
 * Разбор функции приспособленности на одних и тех же геномах, расстановке и оценочных сидах:
 * по каждому из 64 геномов поколения — компоненты оценки (то, чем отбор ранжирует) против РЕАЛЬНОЙ
 * опасности: утечки той же однородной группы при полном размере боевой волны (а не 1/4 бюджета, как в
 * оценке) на независимых сидах.
 * Запуск: tsx docs/research/difficulty-floor/lab/fitscan.ts <cfg.json> <difficulty> <runIndex> <волны,через,запятую> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { DifficultyId } from '@antigen/core';
import { biomassDiff, creatureCost, derivePhenotype, genomeAt, streamSeed } from '@antigen/core';
import { evalBiomass, evalRun } from '../../../../packages/core/src/evolve/evaluate';
import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
import type { CellCfg } from './cell';

const [cfgPath, difficulty, runIndexS, wavesS, outPath] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as CellCfg;
const content = contentWith(cfg.overlay ?? {});
const biome = content.biomes['biome:bloodstream'];
const seeds = runSeeds(Number(cfg.masterSeed) | 0, cfg.runs);
const seed = seeds[Number(runIndexS)];
const want = new Set(wavesS.split(',').map(Number));
const out: unknown[] = [];

runLab(content, {
  seed,
  difficulty: difficulty as DifficultyId,
  waves: cfg.waves,
  builder: labDense(cfg.bot ?? {}),
  mode: cfg.mode ?? 'normal',
  freezeAfter: cfg.freezeAfter,
  onGeneration: (g) => {
    if (!want.has(g.wave)) return;
    const target = g.wave + 1;
    const bReal = biomassDiff(content.tuning, target, difficulty as DifficultyId);
    const bEval = evalBiomass(content.tuning, target);
    const genomes: unknown[] = [];
    for (let slot = 0; slot < g.populationIn.size; slot++) {
      const genome = genomeAt(g.populationIn, slot);
      const cost = creatureCost(content, genome);
      const nEval = Math.max(1, Math.trunc(bEval / cost));
      const nReal = Math.max(1, Math.trunc(bReal / cost));
      // реальная опасность: тот же геном, полный размер боевой волны, 4 независимых сида
      let leakedB = 0, spawnedB = 0, coreDmg = 0;
      for (let j = 0; j < 4; j++) {
        const r = evalRun(content, g.layout, genome, nReal, biome, target, streamSeed(seed, 'fitscan', target, g.generation, j));
        leakedB += r.leakedBiomass;
        spawnedB += r.spawnedBiomass;
        coreDmg += r.coreDamage;
      }
      const f = g.fitness[slot];
      genomes.push({
        slot,
        genome: Array.from(genome).slice(0, 8),
        cost,
        maxHp: derivePhenotype(genome, content).maxHp,
        nEval,
        nReal,
        value: f.value,
        core: f.coreDamage,
        prog: f.progress,
        life: f.lifetime,
        abs: f.absorbed,
        penalty: f.penalty,
        realLeak: spawnedB > 0 ? Math.trunc((leakedB * 1000) / spawnedB) : 0,
        niche: g.populationIn.niches[slot],
        parent: g.populationIn.parentIndex[slot],
      });
    }
    out.push({ wave: g.wave, generation: g.generation, bEval, bReal, towers: g.layout.towers.length, genomes });
  },
});
writeFileSync(outPath, JSON.stringify({ cfg: cfg.tag, difficulty, seed, scans: out }));
console.log('сканов:', out.length);
