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

import type {
  BuildAction,
  ContentIndex,
  Layout,
  MutationBudget,
  Population,
  RawContentFiles,
  TuningJson,
} from '@antigen/core';
import { CellType, applyLayout, loadContent, makeGrid, runBudget } from '@antigen/core';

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

/** Поколение, которое раннер получил от конвейера: бюджет, которым оно построено, и сама популяция. */
interface SeenGeneration {
  wave: number;
  budget: MutationBudget;
  population: Population;
}

/** Мутировавших генов у самого «плодовитого» потомка (слоты 16–63; `−1` — пустое место, §8.3). */
function mostMutatedGenes(population: Population): number {
  const stride = population.mutatedGenes.length / population.size;
  let most = 0;
  for (let slot = population.eliteCount; slot < population.size; slot++) {
    let count = 0;
    for (let k = 0; k < stride; k++) if (population.mutatedGenes[slot * stride + k] >= 0) count++;
    most = Math.max(most, count);
  }
  return most;
}

/**
 * T-0.8.1 · правило D132 в раннере ботов (D335).
 *
 * Раннер и автомат забега зовут ОДНУ функцию ядра, и здесь проверяется проводка раннера: серия
 * плохих волн считается по утечке, которую раннер записал в строку волны, ступень наступает после
 * 3-й волны, а поколения после неё строятся бюджетом нижней сложности. На пустом поле утечка
 * каждой волны близка к полной, поэтому бот-оснастка `idle` даёт предсказуемую серию плохих волн.
 */
describe('T-0.8.1 · правило D132 в раннере (D335)', () => {
  const tuning = content.tuning;

  function observe(difficulty: 'carrier' | 'outbreak' | 'pandemic', waves: number) {
    const seen: SeenGeneration[] = [];
    const run = runBotRun(content, {
      seed: SEED,
      difficulty,
      biome: BIOME,
      waves,
      builder: idle,
      onGeneration: (generation) => seen.push(generation),
    });
    // Предпосылка тестов: на пустом поле волны со 2-й плохие. Если баланс это изменит, падать должна
    // предпосылка, а не правило.
    for (const wave of run.waves.slice(1)) {
      expect(wave.leakPermille, `волна ${wave.wave} на пустом поле`).toBeGreaterThan(tuning.run.stepDownLeakPermille);
    }
    return { run, seen };
  }

  it(
    '«Пандемия» на пустом поле: ступень после 3-й волны, поколения после неё — бюджет «Вспышки»',
    () => {
      const { run, seen } = observe('pandemic', 6);
      const own = runBudget(content, content.biomes[BIOME], 'pandemic');
      const row = tuning.difficulty.outbreak;

      expect(run.stepDownWave).toBe(3);
      expect(run.waves.map((w) => w.stepDown)).toEqual([
        { badWaves: 0, steppedAfterWave: 0 },
        { badWaves: 1, steppedAfterWave: 0 },
        { badWaves: 2, steppedAfterWave: 3 },
        { badWaves: 2, steppedAfterWave: 3 },
        { badWaves: 2, steppedAfterWave: 3 },
        { badWaves: 2, steppedAfterWave: 3 },
      ]);

      // Поколения заказаны после волн 1–5 (после последней его нет).
      expect(seen.map((g) => g.wave)).toEqual([1, 2, 3, 4, 5]);
      for (const g of seen.slice(0, 2)) expect(g.budget, `после волны ${g.wave}`).toEqual(own);
      for (const g of seen.slice(2)) {
        expect(g.budget, `после волны ${g.wave}`).toEqual({
          ...own,
          genes: row.mutationGenes,
          amplitudePermille: row.mutationAmplitudePermille,
        });
        expect(g.budget.nicheCount, 'ниши остаются «Пандемии» (D335)').toBe(tuning.difficulty.pandemic.niches);
      }

      // Бюджет не только записан, но и применён: потомки до ступени мутируют тремя генами, после — двумя.
      expect(mostMutatedGenes(seen[1].population), 'до ступени').toBe(tuning.difficulty.pandemic.mutationGenes);
      expect(mostMutatedGenes(seen[2].population), 'после ступени').toBe(row.mutationGenes);
      expect(mostMutatedGenes(seen[4].population), 'ступень однократна: не «Носитель»').toBe(row.mutationGenes);
    },
    HEAVY_MS,
  );

  it(
    'волна 1 не считается: две плохие волны, из которых первая — первая, ступени не дают',
    () => {
      const { run, seen } = observe('pandemic', 2);

      expect(run.waves[0].leakPermille, 'открытие забега на пустом поле').toBeGreaterThan(
        tuning.run.stepDownLeakPermille,
      );
      expect(run.waves.map((w) => w.stepDown)).toEqual([
        { badWaves: 0, steppedAfterWave: 0 },
        { badWaves: 1, steppedAfterWave: 0 },
      ]);
      expect(run.stepDownWave).toBe(0);
      expect(seen[0].budget).toEqual(runBudget(content, content.biomes[BIOME], 'pandemic'));
    },
    HEAVY_MS,
  );

  it(
    '«Носитель»: ступени нет, серия считается, бюджет поколений свой (D330)',
    () => {
      const { run, seen } = observe('carrier', 5);
      const own = runBudget(content, content.biomes[BIOME], 'carrier');

      expect(run.stepDownWave).toBe(0);
      expect(run.waves.map((w) => w.stepDown.badWaves)).toEqual([0, 1, 2, 3, 4]);
      for (const g of seen) expect(g.budget).toEqual(own);
    },
    HEAVY_MS,
  );

  it(
    '«Вспышка» понижается до гена и амплитуды «Носителя», ниши остаются своими',
    () => {
      const { run, seen } = observe('outbreak', 4);
      const row = tuning.difficulty.carrier;

      expect(run.stepDownWave).toBe(3);
      expect(seen[2].budget.genes).toBe(row.mutationGenes);
      expect(seen[2].budget.amplitudePermille).toBe(row.mutationAmplitudePermille);
      expect(seen[2].budget.nicheCount).toBe(tuning.difficulty.outbreak.niches);
      expect(seen[1].budget.genes, 'до ступени').toBe(tuning.difficulty.outbreak.mutationGenes);
    },
    HEAVY_MS,
  );
});
