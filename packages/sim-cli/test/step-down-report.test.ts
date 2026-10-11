/**
 * T-0.8.1 · правило D132 в отчёте `antigen.runs` и в stdout команды `bots` (D335).
 *
 * После T-0.8.1 «Вспышка» и «Пандемия» играют часть забега бюджетом нижней сложности, и выборка без
 * этой цифры мерила бы смесь двух игр, не говоря об этом. Поэтому отчёт несёт долю забегов со
 * ступенью рядом с долей погибших (`defeated_runs`, D196): запись забега — `step_down_wave`, сводка —
 * `stepDownRuns` и `stepDownWaves`, stdout — строка `step_down_runs`.
 */
import { describe, expect, it } from 'vitest';

import type { BotRunResult } from '../src/bots/index';
import type { RunRecord } from '../src/bots/report';
import { runRecord, summarize } from '../src/bots/report';

/** Запись забега с нужными полями правила; остальное в сводке не читается. */
function record(stepDownWave: number, defeatWave = -1): RunRecord {
  return {
    defeat_wave: defeatWave,
    step_down_wave: stepDownWave,
    anomalies: 0,
    pipelineErrors: 0,
    waves: [{ leakPermille: 100, fallback: false }],
  } as unknown as RunRecord;
}

describe('T-0.8.1 · отчёт: ступень D132 рядом с defeated_runs', () => {
  it('сводка считает забеги со ступенью и волны, на которых она наступила', () => {
    const summary = summarize([record(4), record(0), record(3), record(3), record(0, 7)], 250);
    expect(summary.stepDownRuns).toBe(3);
    expect(summary.stepDownWaves, 'по возрастанию, с повторами — как defeatWaves').toEqual([3, 3, 4]);
    // Соседняя величина D196 не пострадала.
    expect(summary.defeatedRuns).toBe(1);
    expect(summary.defeatWaves).toEqual([7]);
  });

  it('без ступеней — ноль и пустой список', () => {
    const summary = summarize([record(0), record(0)], 250);
    expect(summary.stepDownRuns).toBe(0);
    expect(summary.stepDownWaves).toEqual([]);
  });

  it('запись забега несёт волну ступени под своим именем; 0 — не наступала', () => {
    const run = {
      seed: 1,
      difficulty: 'pandemic',
      biome: 'biome:bloodstream',
      waves: [],
      defeatWave: -1,
      stepDownWave: 3,
      pipelineErrors: 0,
      generationReached: 1,
      layout: { biome: 'biome:bloodstream', towers: [], barriers: [], zones: [] },
    } as unknown as BotRunResult;
    expect(runRecord(run).step_down_wave).toBe(3);
    expect(runRecord({ ...run, stepDownWave: 0 }).step_down_wave).toBe(0);
  });
});
