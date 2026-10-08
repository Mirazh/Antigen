/**
 * Headless-раннер забега бота (T-0.8.4).
 *
 * Критерий карточки — первый тест: два прогона одного сида дают одну последовательность
 * `hashWaveEnd` и одну расстановку. Остальные держат то, чем раннер отличается от автомата забега
 * игры и чем с ним совпадает: доигрывание погибшего забега (D196), цена башни против остатка АТФ
 * (D253), `ready` как конец фазы и сиды выборки от одного мастер-сида.
 *
 * Строитель здесь — оснастка теста, а не бот фазы 0: «самая дешёвая башня в первую строимую клетку».
 * Бот `dense` проверяется своим файлом (T-0.8.5), а раннер не должен зависеть от того, как устроен
 * бот.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { BuildAction, ContentIndex, Layout, RawContentFiles, TuningJson } from '@antigen/core';
import { CellType, applyLayout, loadContent, makeGrid } from '@antigen/core';

import type { BuildContext, Builder } from '../src/bots/index';
import { runBotRun, runBots, runSeeds } from '../src/bots/index';
import { contentPath, loadContentFromDisk } from '../src/content';

const content = loadContentFromDisk();
const BIOME = 'biome:bloodstream';
const SEED = 0x3a7f19c2;

/** Строимые клетки поля с расстановкой, по возрастанию индекса. */
function buildableCells(ctx: BuildContext): number[] {
  const grid = makeGrid(ctx.biome);
  applyLayout(grid, ctx.layout);
  const cells: number[] = [];
  for (let i = 0; i < grid.cells.length; i++) if (grid.cells[i] === CellType.buildable) cells.push(i);
  return cells;
}

/** Самая дешёвая башня контента; при равной цене — меньший id. */
function cheapestTower(c: ContentIndex): string {
  return Object.keys(c.towers).sort((a, b) => c.towers[a].cost - c.towers[b].cost || (a < b ? -1 : 1))[0];
}

/** Оснастка: одна самая дешёвая башня за фазу, в первую строимую клетку. */
const cheapest: Builder = {
  build(ctx) {
    const tower = cheapestTower(ctx.content);
    if (ctx.atp < ctx.content.towers[tower].cost) return [];
    return [{ type: 'build', tower, cell: buildableCells(ctx)[0] }];
  },
};

/** Ничего не строит: поле пустое весь забег. */
const idle: Builder = { build: () => [] };

/** Контент диска с правкой ручек забега — только для тестов, которым нужен иной `run`. */
function contentWithRun(run: Partial<TuningJson['run']>): ContentIndex {
  const read = (name: string): unknown => JSON.parse(readFileSync(contentPath(name), 'utf8')) as unknown;
  const tuning = read('tuning') as TuningJson;
  const files = {
    biomes: read('biomes'),
    towers: read('towers'),
    genes: read('genes'),
    tuning: { ...tuning, run: { ...tuning.run, ...run } },
  } as RawContentFiles;
  return loadContent(files);
}

function towersOf(layout: Layout): string[] {
  return layout.towers.map((t) => `${t.type}@${t.x},${t.y}`);
}

/**
 * Потолок теста с полным забегом бота: в одиночку он идёт секунды, но полный `pnpm test` гоняет
 * пакеты параллельно, и умолчание Vitest в 5 с краснеет на исправном коде (прецедент — тест кровотока).
 */
const HEAVY_MS = 30_000;

describe('T-0.8.4 · headless-раннер забега', () => {
  it(
    'Тот же сид → та же расстановка',
    () => {
      const opts = { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 4, builder: cheapest } as const;
      const first = runBotRun(content, opts);
      const second = runBotRun(content, opts);

      expect(first.waves.map((w) => w.hashWaveEnd)).toEqual(second.waves.map((w) => w.hashWaveEnd));
      expect(towersOf(first.layout)).toEqual(towersOf(second.layout));
      for (const wave of first.waves) expect(wave.hashWaveEnd).toMatch(/^[0-9a-f]{16}$/);
      // Проверка не пустая: башни куплены, и другой сид даёт другие волны.
      expect(first.layout.towers.length).toBeGreaterThan(0);
      const other = runBotRun(content, { ...opts, seed: SEED + 1 });
      expect(other.waves.map((w) => w.hashWaveEnd)).not.toEqual(first.waves.map((w) => w.hashWaveEnd));
    },
    HEAVY_MS,
  );

  it(
    'гибель ядра забег не обрывает: волны доигрываются, доход за летальную идёт (D196)',
    () => {
      // HP ядра меньше урона первой волны на пустом поле: ядро гибнет сразу.
      const fragile = contentWithRun({ coreHp: 50 });
      const run = runBotRun(fragile, { seed: SEED, difficulty: 'pandemic', biome: BIOME, waves: 3, builder: idle });

      expect(run.defeatWave).toBe(1);
      expect(run.waves).toHaveLength(3);
      expect(run.waves[0].defeated).toBe(true);
      expect(run.waves[0].coreHp).toBe(0);
      expect(run.waves[0].income.total).toBeGreaterThan(0);
      expect(run.waves[0].atp).toBe(run.waves[0].atpStart + run.waves[0].income.total);
      // Поколение после летальной волны считается: забег идёт так, как если бы ядро выдержало.
      expect(run.waves[0].entropyPermille).not.toBeNull();
      expect(run.generationReached).toBeGreaterThan(0);
    },
    HEAVY_MS,
  );

  it(
    'без восстановления остаток HP переносится в следующую волну (D260)',
    () => {
      const carried = contentWithRun({ coreHpRestore: false });
      const run = runBotRun(carried, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 2, builder: idle });
      const [first, second] = run.waves;
      expect(first.coreHp).toBe(carried.tuning.run.coreHp - first.coreDamage);
      expect(second.coreHp).toBe(Math.max(0, first.coreHp - second.coreDamage));
    },
    HEAVY_MS,
  );

  it('цена башни сверяется с остатком АТФ: лишние покупки отказаны, АТФ не уходит в минус (D253)', () => {
    const greedy: Builder = {
      build(ctx) {
        const tower = cheapestTower(ctx.content);
        return buildableCells(ctx)
          .slice(0, 10)
          .map((cell): BuildAction => ({ type: 'build', tower, cell }));
      },
    };
    const run = runBotRun(content, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 1, builder: greedy });
    const [wave] = run.waves;
    const cost = content.towers[cheapestTower(content)].cost;

    expect(wave.built).toHaveLength(Math.trunc(content.tuning.economy.startAtp / cost));
    expect(wave.refused).toBe(10 - wave.built.length);
    expect(wave.spent).toBe(wave.built.length * cost);
    expect(wave.atpStart - wave.spent).toBeGreaterThanOrEqual(0);
  });

  it('ready заканчивает фазу: действия после него не исполняются', () => {
    const early: Builder = {
      build(ctx) {
        return [{ type: 'ready' }, { type: 'build', tower: cheapestTower(ctx.content), cell: buildableCells(ctx)[0] }];
      },
    };
    const run = runBotRun(content, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 1, builder: early });
    expect(run.waves[0].built).toEqual([]);
    expect(run.layout.towers).toEqual([]);
  });

  it(
    'бот видит копию расстановки, карты ближайшей волны и итог прошлой волны',
    () => {
      const seen: {
        towers: number;
        cards: number;
        lastWave: number | null;
        lastResult: string | null;
        eventWords: number;
      }[] = [];
      const vandal: Builder = {
        build(ctx) {
          seen.push({
            towers: ctx.layout.towers.length,
            cards: ctx.cards.length,
            lastWave: ctx.lastWave?.wave ?? null,
            lastResult: ctx.lastResult?.hash ?? null,
            eventWords: ctx.lastResult?.events.length ?? 0,
          });
          const actions = cheapest.build(ctx);
          // Правка копии ничего не строит: строит только раннер.
          ctx.layout.towers.length = 0;
          return actions;
        },
      };
      const run = runBotRun(content, { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 3, builder: vandal });

      expect(seen.map((s) => s.towers)).toEqual([0, 1, 2]);
      expect(seen[0].cards).toBe(0);
      expect(seen[1].cards).toBe(3);
      expect(seen.map((s) => s.lastWave)).toEqual([null, 1, 2]);
      // D333: итог прошлой волны — тот самый, что дал хэш её конца; до первой волны его нет.
      expect(seen.map((s) => s.lastResult)).toEqual([null, run.waves[0].hashWaveEnd, run.waves[1].hashWaveEnd]);
      // И журнал событий в нём настоящий: по нему бот видит, где ходили существа.
      expect(seen[0].eventWords).toBe(0);
      expect(seen[1].eventWords).toBeGreaterThan(0);
      expect(seen[2].eventWords).toBeGreaterThan(0);
      expect(run.layout.towers).toHaveLength(3);
    },
    HEAVY_MS,
  );

  it(
    'сиды выборки — от мастер-сида, по порядку прогонов',
    () => {
      const seeds = runSeeds(SEED, 3);
      expect(new Set(seeds).size).toBe(3);
      for (const seed of seeds) expect(seed | 0).toBe(seed);

      const order: number[] = [];
      const runs = runBots(content, {
        seed: SEED,
        difficulty: 'carrier',
        biome: BIOME,
        waves: 1,
        builder: idle,
        runs: 3,
        onRun: (index) => order.push(index),
      });
      expect(runs.map((r) => r.seed)).toEqual(seeds);
      expect(order).toEqual([0, 1, 2]);
    },
    HEAVY_MS,
  );

  it('неверный вход — отказ, а не забег по умолчанию', () => {
    const base = { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 1, builder: idle } as const;
    expect(() => runBotRun(content, { ...base, biome: 'biome:nope' })).toThrow();
    expect(() => runBotRun(content, { ...base, waves: 0 })).toThrow(RangeError);
    expect(() => runBotRun(content, { ...base, waves: content.tuning.run.waves + 1 })).toThrow(RangeError);
    expect(() => runBotRun(content, { ...base, seed: 1.5 })).toThrow(RangeError);
    expect(() => runBots(content, { ...base, runs: 0 })).toThrow(RangeError);
  });

  it('раннер, бот и метрики не импортируют node:* — их же гоняет Worker страницы сложности', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
    for (const file of ['bots/index.ts', 'bots/dense.ts', 'bots/report.ts', 'metrics/metrics.ts']) {
      expect(readFileSync(join(src, file), 'utf8')).not.toMatch(/from\s+'node:/);
    }
  });
});
