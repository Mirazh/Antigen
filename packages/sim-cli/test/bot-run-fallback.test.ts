/**
 * Отказ конвейера в забеге бота (T-0.8.4; §17.7, D258, D268).
 *
 * Отказ подстраивается подменой `stepGeneration`: на настоящем контенте после D328 он больше не
 * воспроизводится, а ветвь обязана работать — она та же, по которой автомат игры уходит в запасную
 * волну. Подмена живёт в своём файле: `vi.mock` действует на весь модуль теста.
 */

import { describe, expect, it, vi } from 'vitest';

import { fallbackWaveSpec, firstWaveSpec, runBudget, startPopulation } from '@antigen/core';

import type { Builder } from '../src/bots/index';
import { runBotRun } from '../src/bots/index';
import { loadContentFromDisk } from '../src/content';

/** Номера вызовов `stepGeneration` (с единицы), на которых конвейер отказывает. */
const plan = vi.hoisted(() => ({ failOn: new Set<number>(), calls: 0 }));

vi.mock('@antigen/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@antigen/core')>();
  return {
    ...actual,
    stepGeneration: (...args: Parameters<typeof actual.stepGeneration>) => {
      plan.calls++;
      if (plan.failOn.has(plan.calls)) throw new Error(`отказ конвейера в тесте (вызов ${plan.calls})`);
      return actual.stepGeneration(...args);
    },
  };
});

const content = loadContentFromDisk();
const BIOME = 'biome:bloodstream';
const SEED = 0x3a7f19c2;
const idle: Builder = { build: () => [] };

function arm(...calls: number[]): void {
  plan.calls = 0;
  plan.failOn = new Set(calls);
}

/**
 * Потолок теста с полным забегом бота: в одиночку он идёт секунды, но полный `pnpm test` гоняет
 * пакеты параллельно, и умолчание Vitest в 5 с краснеет на исправном коде (прецедент — тест кровотока).
 */
const HEAVY_MS = 30_000;

describe('T-0.8.4 · отказ конвейера', () => {
  it(
    'на первом поколении — волна по правилу волны 1 с настоящим номером (D268)',
    () => {
      arm(1);
      const run = runBotRun(content, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 2, builder: idle });
      const [first, second] = run.waves;

      expect(run.pipelineErrors).toBe(1);
      expect(first.pipelineError).toContain('отказ конвейера');
      expect(first.entropyPermille).toBeNull();
      expect(second.fallback).toBe(true);
      expect(second.cards).toEqual([]);

      // Состав — ровно запасной состав общего модуля: дикий тип с номером волны 2.
      const biome = content.biomes[BIOME];
      const budget = runBudget(content, biome, 'outbreak');
      const expected = fallbackWaveSpec(
        content,
        biome,
        'outbreak',
        SEED,
        2,
        startPopulation(content, budget, SEED),
        null,
        [],
        budget,
      );
      let creatures = 0;
      for (const group of expected.groups) creatures += group.count;
      expect(second.creatures).toBe(creatures);
      expect(expected.wave).toBe(2);
      // И это не первая волна под другим номером: бюджет — волны 2.
      expect(expected.biomassBudget).not.toBe(firstWaveSpec(content, biome, 'outbreak', SEED).biomassBudget);
    },
    HEAVY_MS,
  );

  it(
    'после оценённого поколения — состав на прошлой популяции, карты повторяются (D258)',
    () => {
      arm(2);
      const run = runBotRun(content, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 3, builder: idle });
      const [, second, third] = run.waves;

      expect(run.pipelineErrors).toBe(1);
      expect(second.fallback).toBe(false);
      expect(second.pipelineError).toContain('отказ конвейера');
      expect(third.fallback).toBe(true);
      expect(third.cards).toEqual(second.cards);
      expect(third.cards).toHaveLength(3);
      // Поколение сдвинулось один раз — первым шагом; отказавший второй его не породил.
      const biome = content.biomes[BIOME];
      const start = startPopulation(content, runBudget(content, biome, 'outbreak'), SEED);
      expect(run.generationReached).toBe(start.generation + 1);
    },
    HEAVY_MS,
  );
});
