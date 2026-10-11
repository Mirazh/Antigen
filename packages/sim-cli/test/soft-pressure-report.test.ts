/**
 * T-0.8.3 · мягкие меры разнообразия в отчёте `antigen.runs` и в раннере ботов (§8.10, D336).
 *
 * Меры включаются не всегда, и сколько раз они вмешивались в забег, нужно знать рядом с утечкой:
 * выборка без этой цифры мерила бы смесь двух игр, не говоря об этом (так же, как со ступенью D132).
 * Строка волны несёт флаг `softPressure` — память мер после поколения, заказанного за этой волной;
 * сводка — `softPressureRuns` (забегов, где меры включались хоть раз) и `softPressureWaves` (волны,
 * после которых они включились впервые), stdout — строка `soft_pressure_runs`.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type { ContentIndex, RawContentFiles, TuningJson } from '@antigen/core';
import { loadContent } from '@antigen/core';

import type { Builder } from '../src/bots/index';
import { runBotRun } from '../src/bots/index';
import type { RunRecord } from '../src/bots/report';
import { summarize } from '../src/bots/report';
import { contentPath, loadContentFromDisk } from '../src/content';

const BIOME = 'biome:bloodstream';
const SEED = 0x3a7f19c2;
const HEAVY_MS = 60_000;

/** Запись забега с флагами мер по волнам; остальное в сводке не читается. */
function record(flags: readonly (boolean | null)[]): RunRecord {
  return {
    defeat_wave: -1,
    anomalies: 0,
    pipelineErrors: 0,
    waves: flags.map((softPressure) => ({ leakPermille: 100, fallback: false, softPressure })),
  } as unknown as RunRecord;
}

describe('T-0.8.3 · отчёт: мягкие меры рядом с defeated_runs и step_down_runs', () => {
  it('сводка считает забеги, где меры включались, и волну, после которой они включились впервые', () => {
    const summary = summarize(
      [
        record([false, true, true, false, null]),
        record([false, false, false, false, null]),
        record([true, false, true, null]),
        record([false, false, true, null]),
      ],
      250,
    );
    expect(summary.softPressureRuns).toBe(3);
    // Первая волна включения по каждому забегу, по возрастанию: 2, 1 и 3.
    expect(summary.softPressureWaves).toEqual([1, 2, 3]);
  });

  it('без включений — ноль и пустой список; null (поколения не было) включением не считается', () => {
    const summary = summarize([record([false, false, null]), record([null])], 250);
    expect(summary.softPressureRuns).toBe(0);
    expect(summary.softPressureWaves).toEqual([]);
  });

  it('отчёт, снятый до T-0.8.3, поля не несёт: для него меры не включались', () => {
    const old = {
      defeat_wave: -1,
      anomalies: 0,
      pipelineErrors: 0,
      waves: [{ leakPermille: 100, fallback: false }],
    } as unknown as RunRecord;
    const summary = summarize([old], 250);
    expect(summary.softPressureRuns).toBe(0);
    expect(summary.softPressureWaves).toEqual([]);
  });
});

/** Контент диска с правкой ручек эволюции. */
function contentWithEvolution(patch: Partial<TuningJson['evolution']>): ContentIndex {
  const read = (name: string): unknown => JSON.parse(readFileSync(contentPath(name), 'utf8')) as unknown;
  const tuning = read('tuning') as TuningJson;
  const files = {
    biomes: read('biomes'),
    towers: read('towers'),
    genes: read('genes'),
    tuning: { ...tuning, evolution: { ...tuning.evolution, ...patch } },
  } as RawContentFiles;
  return loadContent(files);
}

/** Ничего не строит: поле пустое весь забег. */
const idle: Builder = { build: () => [] };

describe('T-0.8.3 · мягкие меры в раннере: память идёт из результата шага в следующий', () => {
  it(
    'по умолчанию первое поколение мер не включает; последняя волна поколения не имеет — null',
    () => {
      const run = runBotRun(loadContentFromDisk(), {
        seed: SEED,
        difficulty: 'outbreak',
        biome: BIOME,
        waves: 3,
        builder: idle,
      });
      expect(run.waves[0].softPressure, 'серия в два поколения: одно ниже порога не включает').toBe(false);
      expect(run.waves[2].softPressure, 'после последней волны поколения нет').toBeNull();
    },
    HEAVY_MS,
  );

  it(
    'при пороге 1000 ‰ и серии в одно поколение меры включены на каждом поколении забега',
    () => {
      const eager = contentWithEvolution({ entropyThresholdRel: 1000, entropyGenerations: 1 });
      const run = runBotRun(eager, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 4, builder: idle });
      expect(run.waves.map((wave) => wave.softPressure)).toEqual([true, true, true, null]);
    },
    HEAVY_MS,
  );
});
