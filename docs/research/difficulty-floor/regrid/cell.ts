/**
 * Исполнитель одной ячейки перемера строк C9: КАНОНИЧЕСКИЙ раннер (`runBotRun`, бот `dense`) с накладкой ручек.
 * Запуск: tsx docs/research/difficulty-floor/regrid/cell.ts <cfg.json> <difficulty> <start> <end> <out.json>
 * Накладка — `contentWith` стенда исследования (файлы контента не правятся).
 */
import { readFileSync, writeFileSync } from 'node:fs';

import { denseBot } from '../../../../packages/sim-cli/src/bots/dense';
import { runBotRun, runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { runRecord } from '../../../../packages/sim-cli/src/bots/report';
import { contentWith } from '../lab/lib';

const [cfgPath, difficulty, startS, endS, outPath] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as {
  overlay?: { tuning?: Record<string, number> };
  masterSeed: string;
  runs: number;
  waves: number;
};
const start = Number(startS);
const end = Number(endS);
const content = contentWith(cfg.overlay ?? {});
const biome = Object.keys(content.biomes)[0];
const seeds = runSeeds(Number(cfg.masterSeed) | 0, cfg.runs);
const builder = denseBot();

const runs = [];
for (let i = start; i < Math.min(end, seeds.length); i++) {
  const run = runBotRun(content, {
    seed: seeds[i],
    difficulty: difficulty as 'carrier' | 'outbreak' | 'pandemic',
    biome,
    waves: cfg.waves,
    builder,
  });
  const rec = runRecord(run);
  runs.push({
    i,
    seed: rec.seed,
    leak: rec.leakPerWave,
    H: rec.H_perWave,
    defeat: rec.defeat_wave,
    step: rec.step_down_wave,
    pe: rec.pipelineErrors,
    an: rec.anomalies,
    fb: run.waves.filter((w) => w.fallback).length,
    soft: run.waves.map((w) => w.softPressure),
    hp: run.waves.map((w) => w.coreHp),
  });
}
writeFileSync(outPath, JSON.stringify({ contentHash: content.contentHash, runs }));
