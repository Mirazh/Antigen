/**
 * Исполнитель одной ячейки: (конфигурация × сложность × срез забегов) → JSON с кривыми.
 * Запуск: tsx docs/research/difficulty-floor/lab/cell.ts <cfg.json> <difficulty> <start> <end> <out.json>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { DifficultyId, Fitness } from '@antigen/core';
import { stream } from '@antigen/core';
import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import type { Overlay } from './lib';
import { labDense } from './bots';
import type { LabBotOpts } from './bots';
import { runLab } from './runner';
import type { D132Opts, Mode } from './runner';

export interface CellCfg {
  tag: string;
  overlay?: Overlay;
  masterSeed: string;
  runs: number;
  waves: number;
  mode?: Mode;
  freezeAfter?: number;
  bot?: LabBotOpts;
  d132?: D132Opts | null;
  /** Веса приспособленности по сложностям, вне tuning: пересчёт value из компонент (для опытов «веса по сложностям»). */
  weightsByDifficulty?: Partial<Record<DifficultyId, [number, number, number, number]>>;
  /**
   * Давление отбора по сложностям, промилле (опыт, не канон): value' = λ·value + (1000 − λ)·U(1…10000), случайная часть — из
   * независимого потока `neutral`. 1000 — канонический отбор, 0 — нейтральный дрейф.
   */
  pressureByDifficulty?: Partial<Record<DifficultyId, number>>;
}

const [cfgPath, difficulty, startS, endS, outPath] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as CellCfg;
const start = Number(startS);
const end = Number(endS);
const content = contentWith(cfg.overlay ?? {});
const seeds = runSeeds(Number(cfg.masterSeed) | 0, cfg.runs);

const wbd = cfg.weightsByDifficulty?.[difficulty as DifficultyId];
const lambda = cfg.pressureByDifficulty?.[difficulty as DifficultyId];
const pressureHook =
  lambda === undefined
    ? undefined
    : (f: Fitness[], ctx: { seed: number; generation: number }): Fitness[] => {
        const rng = stream(ctx.seed, 'neutral', ctx.generation);
        return f.map((x) => ({ ...x, value: Math.max(0, Math.trunc((lambda * x.value + (1000 - lambda) * (1 + rng.int(10000))) / 1000)) }));
      };
const weightsHook = wbd === undefined ? undefined : (f: Fitness[]): Fitness[] =>
  f.map((x) => {
    const sum = Math.trunc((wbd[0] * x.coreDamage + wbd[1] * x.progress + wbd[2] * x.lifetime + wbd[3] * x.absorbed) / 1000);
    const value = x.penalty >= 10000 ? 0 : Math.max(0, Math.min(10000, sum - x.penalty));
    return { ...x, value };
  });

const runs = [];
for (let i = start; i < Math.min(end, seeds.length); i++) {
  const run = runLab(content, {
    seed: seeds[i],
    difficulty: difficulty as DifficultyId,
    waves: cfg.waves,
    builder: labDense(cfg.bot ?? {}),
    mode: cfg.mode ?? 'normal',
    freezeAfter: cfg.freezeAfter,
    d132: cfg.d132 ?? null,
    fitnessHook: pressureHook ?? weightsHook,
  });
  runs.push({ index: i, ...run });
}
writeFileSync(outPath, JSON.stringify({ tag: cfg.tag, difficulty, contentHash: content.contentHash, start, end, runs }));
