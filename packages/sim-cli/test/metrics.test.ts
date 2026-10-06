/**
 * Метрики автономных забегов (T-0.8.6, GDD §18.2).
 *
 * Критерий карточки — первый тест: `leak_permille` считается по волне, а не накоплением (D133 —
 * медиана утечки 15-й волны, а не забега). Остальные держат определения §18.2 и то, что метрика
 * утечки совпадает с числом, которое ядро само пишет в событие `WAVE_END`.
 */

import { describe, expect, it } from 'vitest';

import type { Layout, WaveResult } from '@antigen/core';
import { EVENT_STRIDE, EventType, protoLayout, simulateWave, streamSeed, wildTypeWave, stream } from '@antigen/core';

import type { BotRunResult, BotWave } from '../src/bots/index';
import { runBotRun } from '../src/bots/index';
import { loadContentFromDisk } from '../src/content';
import { anomalies, entropyPerWave, fallbackRate, leakPermille, median, ttkTicks } from '../src/metrics/metrics';

const content = loadContentFromDisk();
const BIOME = 'biome:bloodstream';
const biome = content.biomes[BIOME];

/** Одна настоящая волна против расстановки прототипа — исходник для правленых копий итога. */
function realWave(layout: Layout): WaveResult {
  const spec = wildTypeWave(content, biome, 200, stream(1, 'compose', 1));
  return simulateWave(content, layout, spec, streamSeed(1, 'sim', 1, 0, 0));
}

/** Журнал из записей `[тик, тип, субъект]`; остальные поля записи — нули. */
function journal(records: readonly (readonly [number, number, number])[]): Int32Array {
  const events = new Int32Array(records.length * EVENT_STRIDE);
  records.forEach(([tick, type, subject], i) => {
    events[i * EVENT_STRIDE] = tick;
    events[i * EVENT_STRIDE + 1] = type;
    events[i * EVENT_STRIDE + 2] = subject;
  });
  return events;
}

/**
 * Потолок теста с полным забегом бота: в одиночку он идёт секунды, но полный `pnpm test` гоняет
 * пакеты параллельно, и умолчание Vitest в 5 с краснеет на исправном коде (прецедент — тест кровотока).
 */
const HEAVY_MS = 30_000;

describe('T-0.8.6 · метрики §18.2', () => {
  it(
    'leak_permille считается по волне, а не накоплением',
    () => {
      // Две волны: 10 из 100 и 90 из 100. По волне — 100 ‰ и 900 ‰; накоплением вторая дала бы 500 ‰.
      const waves = [
        { leakedBiomass: 10, spawnedBiomass: 100 },
        { leakedBiomass: 90, spawnedBiomass: 100 },
      ];
      expect(waves.map(leakPermille)).toEqual([100, 900]);

      // На настоящем забеге: утечка каждой волны — её собственные биомассы, и только они.
      const run = runBotRun(content, {
        seed: 0x3a7f19c2,
        difficulty: 'outbreak',
        biome: BIOME,
        waves: 3,
        builder: { build: () => [] },
      });
      for (const wave of run.waves) {
        expect(wave.leakPermille).toBe(Math.trunc((wave.leakedBiomass * 1000) / wave.spawnedBiomass));
      }
      // Волна без выпущенных существ утечки не имеет — ноль, как в событии WAVE_END ядра.
      expect(leakPermille({ leakedBiomass: 0, spawnedBiomass: 0 })).toBe(0);
    },
    HEAVY_MS,
  );

  it('утечка метрики — то же число, что ядро пишет в WAVE_END', () => {
    const result = realWave(protoLayout(content, biome));
    const end = result.events.length - EVENT_STRIDE;
    expect(result.events[end + 1]).toBe(EventType.WAVE_END);
    // Поля WAVE_END (§17.5): номер волны, 0, утечка в промилле, первые 8 hex хэша.
    expect(leakPermille(result)).toBe(result.events[end + 4]);
  });

  it('ttk_ticks — медиана жизни убитых; утёкшие не считаются; убитых нет — −1', () => {
    const events = journal([
      [10, EventType.SPAWN, 1],
      [20, EventType.SPAWN, 2],
      [30, EventType.SPAWN, 3],
      [70, EventType.DEATH, 2],
      [110, EventType.DEATH, 1],
      [120, EventType.LEAK, 3],
    ]);
    // Жизни 50 и 100 → медиана чётной выборки — среднее двух средних.
    expect(ttkTicks(events)).toBe(75);
    expect(ttkTicks(journal([[10, EventType.SPAWN, 1]]))).toBe(-1);
    const odd = journal([
      [0, EventType.SPAWN, 1],
      [0, EventType.SPAWN, 2],
      [0, EventType.SPAWN, 3],
      [5, EventType.DEATH, 1],
      [9, EventType.DEATH, 2],
      [40, EventType.DEATH, 3],
    ]);
    expect(ttkTicks(odd)).toBe(9);
  });

  it('H[w] и fallback_rate берутся из волн забега', () => {
    const waves = [
      { entropyPermille: 1200, fallback: false },
      { entropyPermille: null, fallback: true },
      { entropyPermille: 1500, fallback: false },
      { entropyPermille: null, fallback: false },
    ] as unknown as BotWave[];
    const run = { waves } as Pick<BotRunResult, 'waves'>;
    expect(entropyPerWave(run)).toEqual([1200, null, 1500, null]);
    expect(fallbackRate(run)).toBe(250);
    expect(fallbackRate({ waves: [] })).toBe(0);
  });

  it('аномалии: полная утечка без урона башен, клетка без прохода, не целое Int32, нет прогресса', () => {
    const layout = protoLayout(content, biome);
    const clean = realWave(layout);
    expect(anomalies(clean, layout, biome)).toEqual([]);

    // Пустое поле: всё утекло, башни не нанесли урона — так T-0.9.1 ловит расстановку без башен.
    const empty: Layout = { biome: BIOME, towers: [], barriers: [], zones: [] };
    const leaked = realWave(empty);
    expect(leaked.leakedBiomass).toBe(leaked.spawnedBiomass);
    expect(anomalies(leaked, empty, biome)).toEqual(['full_leak_no_tower_damage']);

    // Смерть в клетке башни — существо оказалось там, куда не ходит никто.
    const tower = layout.towers[0];
    const deathHeat = clean.deathHeat.slice();
    deathHeat[tower.y * biome.width + tower.x] = 1;
    expect(anomalies({ ...clean, deathHeat }, layout, biome)).toEqual(['creature_in_blocked_cell']);

    expect(anomalies({ ...clean, coreDamage: Number.NaN }, layout, biome)).toEqual(['int_overflow']);
    expect(anomalies({ ...clean, killedBiomass: 2 ** 31 }, layout, biome)).toEqual(['int_overflow']);
    expect(anomalies({ ...clean, total: { ...clean.total, stuck: 1 } }, layout, biome)).toEqual(['no_progress']);
  });

  it('медиана: нечётная выборка — середина, чётная — среднее двух средних, пустая — NaN', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});
