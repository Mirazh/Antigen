/**
 * «Лаборатория сложности» — модули страницы без DOM: реестр рычагов, профили и сводки выборки
 * (`docs/research/difficulty-review.md`, 7.3; ответы владельца (б) и (в) от 2026-10-03).
 *
 * Здесь держатся три правила, которые страница обещает владельцу:
 * - профиль меняет только рычаги реестра: чужой ключ — ошибка, и так в профиль не протащить ни
 *   мёртвый рычаг, ни скрытый множитель врага (P-C);
 * - рычаг с пределом канона за предел не выходит, сумма весов приспособленности держит 10000 (§8.18);
 * - накладка не меняет базу, а сводка страницы — та же медиана, что у `sim-cli bots`.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import tuningJson from '@antigen/content/data/tuning.json';
import type { TuningJson } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { CORRIDOR_HALF_WIDTH, corridor, corridorCenter, detect } from '../src/dev/difficulty/corridor';
import { LEVERS, LOCKED_KEYS, readPath, writePaths } from '../src/dev/difficulty/levers';
import type { Profile } from '../src/dev/difficulty/profiles';
import {
  builtinProfiles,
  isProfile,
  profileDiff,
  profileTuning,
  validateProfile,
} from '../src/dev/difficulty/profiles';
import type { BotWave, RunRecord } from '../src/dev/difficulty/runner';
import { median } from '../src/dev/difficulty/runner';
import { quantile, waveConditions, waveStats } from '../src/dev/difficulty/stats';

const BASE = tuningJson as unknown as TuningJson;

function profile(values: Profile['values']): Profile {
  return { id: 'p', name: 'опыт', base: 'outbreak', values, note: '', builtin: false };
}

describe('Лаборатория сложности · рычаги и профили', () => {
  it('каждый рычаг реестра есть в tuning.json, и база лежит в его пределе канона', () => {
    for (const lever of LEVERS) {
      for (const difficulty of ['carrier', 'outbreak', 'pandemic'] as const) {
        const key = lever.path.replace('{d}', difficulty);
        const value = readPath(BASE, key);
        expect(value, key).not.toBeUndefined();
        if (lever.range !== undefined) {
          expect(Number(value), key).toBeGreaterThanOrEqual(lever.range.min);
          expect(Number(value), key).toBeLessThanOrEqual(lever.range.max);
        }
      }
    }
  });

  it('мёртвые рычаги и множители врага в реестр не входят (P-C)', () => {
    const paths = LEVERS.map((l) => l.path);
    for (const dead of [
      'evolution.population',
      'evolution.mu',
      'evolution.lambda',
      'evolution.runsPerGeneration',
      'evolution.ceilingA',
      'evolution.ceilingMaxPermille',
      'biomass.bossMultPermille',
      'economy.sellRefundPermille',
      'run.scoreMultPermille',
      'run.stepDownLeakPermille',
      'run.stepDownWaves',
      'timers.buildTicks',
      'difficulty.{d}.leakTargetPermille',
    ]) {
      expect(paths).not.toContain(dead);
    }
    expect(paths.some((p) => /hp(Mult|Scale)|damageMult|speedMult/i.test(p))).toBe(false);
    expect(LOCKED_KEYS.length).toBeGreaterThan(0);
  });

  it('чужой ключ — ошибка: ни мёртвый рычаг, ни скрытый множитель в профиль не проходят', () => {
    const issues = validateProfile(profile({ 'evolution.mu': 12, 'enemy.hpMultPermille': 1500 }), BASE);
    expect(issues.filter((i) => i.level === 'error').map((i) => i.key)).toEqual([
      'evolution.mu',
      'enemy.hpMultPermille',
    ]);
  });

  it('предел канона держится, эксперимент только помечается', () => {
    const over = validateProfile(profile({ 'difficulty.outbreak.biomassMultPermille': 1600 }), BASE);
    expect(over).toHaveLength(1);
    expect(over[0].level).toBe('error');

    expect(validateProfile(profile({ 'difficulty.outbreak.biomassMultPermille': 900 }), BASE)).toEqual([]);

    const experiment = validateProfile(profile({ 'economy.killDivisor': 6 }), BASE);
    expect(experiment.map((i) => i.level)).toEqual(['experiment']);
  });

  it('ceilingB — рычаг с пределом §8.18 с T-0.8.2: потолок адаптации действует на мутации', () => {
    // До T-0.8.2 правило 8 не действовало на мутацию, и правка не сдвинула бы волны — ключ был закрыт.
    // Теперь он рычаг в пределах 100…200 ‰; ceilingA и ceilingMaxPermille остаются закрытыми: диапазона
    // канона у них нет.
    expect(LEVERS.map((l) => l.path)).toContain('evolution.ceilingB');
    expect(validateProfile(profile({ 'evolution.ceilingB': 120 }), BASE)).toEqual([]);
    const over = validateProfile(profile({ 'evolution.ceilingB': 250 }), BASE);
    expect(over.map((i) => [i.key, i.level])).toEqual([['evolution.ceilingB', 'error']]);
    const locked = validateProfile(profile({ 'evolution.ceilingA': 1200 }), BASE);
    expect(locked.map((i) => i.level)).toEqual(['error']);
  });

  it('пороги мягких мер и число иммигрантов — рычаги с пределами §8.18 с T-0.8.3 (D336)', () => {
    // До T-0.8.3 эти ключи были мёртвыми и закрытыми; теперь мягкие меры действуют, и правка порога,
    // гистерезиса или числа иммигрантов сдвигает волны. Длина серии (D18) — определение меры, а ручки
    // детектора вырождения ядро пока не читает вовсе (проводка — E1.10): они остаются закрытыми.
    const paths = LEVERS.map((l) => l.path);
    for (const key of [
      'evolution.entropyThresholdRel',
      'evolution.entropyHysteresisPermille',
      'evolution.immigrants',
    ]) {
      expect(paths).toContain(key);
    }
    const inside = profile({
      'evolution.entropyThresholdRel': 500,
      'evolution.entropyHysteresisPermille': 1100,
      'evolution.immigrants': 6,
    });
    expect(validateProfile(inside, BASE)).toEqual([]);

    const outside = profile({
      'evolution.entropyThresholdRel': 900,
      'evolution.entropyHysteresisPermille': 1400,
      'evolution.immigrants': 9,
    });
    expect(validateProfile(outside, BASE).map((i) => [i.key, i.level])).toEqual([
      ['evolution.entropyThresholdRel', 'error'],
      ['evolution.entropyHysteresisPermille', 'error'],
      ['evolution.immigrants', 'error'],
    ]);

    for (const key of ['evolution.entropyGenerations', 'evolution.phenoEntropyThreshold', 'evolution.degenerateK']) {
      expect(
        validateProfile(profile({ [key]: 3 }), BASE).map((i) => i.level),
        key,
      ).toEqual(['error']);
    }
  });

  it('сумма четырёх весов приспособленности обязана остаться 10000 (§8.18)', () => {
    const broken = validateProfile(profile({ 'fitnessWeights.coreDamage': 5000 }), BASE);
    expect(broken.some((i) => i.key === 'fitnessWeights' && i.level === 'error')).toBe(true);

    const balanced = validateProfile(
      profile({ 'fitnessWeights.coreDamage': 5000, 'fitnessWeights.progress': 2000 }),
      BASE,
    );
    expect(balanced).toEqual([]);
  });

  it('накладка пишет копию: база не меняется, разница показывает только изменённое', () => {
    const p = profile({ 'difficulty.outbreak.niches': 5, 'economy.startAtp': 300 });
    const tuning = profileTuning(p, BASE);
    expect(tuning.difficulty.outbreak.niches).toBe(5);
    expect(BASE.difficulty.outbreak.niches).toBe(4);
    expect(profileDiff(p, BASE).map((d) => d.key)).toEqual(['difficulty.outbreak.niches']);
    expect(() => writePaths(BASE, { 'nope.key': 1 })).toThrow();
  });

  it('базовые профили — три сложности без правок; импорт проверяет форму', () => {
    expect(builtinProfiles().map((p) => [p.base, Object.keys(p.values).length])).toEqual([
      ['carrier', 0],
      ['outbreak', 0],
      ['pandemic', 0],
    ]);
    expect(isProfile(profile({}))).toBe(true);
    expect(isProfile({ id: 'x', name: 'y', base: 'custom', values: {}, note: '' })).toBe(false);
  });
});

/** Волна забега для сводки: только поля, которые читают сводки. */
function wave(leak: number, extra: Partial<BotWave> = {}): BotWave {
  return {
    leakPermille: leak,
    defeated: false,
    atpStart: 100,
    ttkTicks: 300,
    towers: {},
    entropyPermille: 1000,
    anomalies: 0,
    fallback: false,
    creatures: 10,
    meanGenome: new Array(22).fill(0),
    cards: [],
    ...extra,
  } as BotWave;
}

function record(seed: string, leaks: readonly number[], defeat = -1): RunRecord {
  return { seed, defeat_wave: defeat, waves: leaks.map((l) => wave(l)) } as unknown as RunRecord;
}

describe('Лаборатория сложности · сводки выборки', () => {
  it('медиана по волне — та же, что у sim-cli bots; квантиль в середине равен медиане', () => {
    const runs = [record('a', [100, 900]), record('b', [300, 500]), record('c', [200, 700]), record('d', [400, 800])];
    const stats = waveStats(runs);
    expect(stats.map((s) => s.leak.p50)).toEqual([median([100, 300, 200, 400]), median([900, 500, 700, 800])]);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(median([1, 2, 3, 4]));
    expect(quantile([1, 2, 3, 4, 5], 0.25)).toBe(2);
  });

  it('доля погибших по волнам считается от defeat_wave, доля летальных — от самой волны', () => {
    const runs = [record('a', [100, 900], 2), record('b', [100, 200])];
    runs[0].waves[1].defeated = true;
    const stats = waveStats(runs);
    expect(stats.map((s) => s.deadShare)).toEqual([0, 0.5]);
    expect(stats.map((s) => s.lethalShare)).toEqual([0, 0.5]);
  });

  it('разбор волны ставит выше признак, по которому тяжёлая четверть отличается сильнее', () => {
    const runs = Array.from({ length: 8 }, (_, i) => {
      const r = record(`s${i}`, [i * 100]);
      r.waves[0].towers = { 'tower:macrophage': 8 - i };
      return r;
    });
    const rows = waveConditions(runs, 1);
    expect(rows[0].name).toBe('башен macrophage');
    // Больше утечки — меньше макрофагов: знак разницы отрицательный.
    expect(rows[0].weight).toBeLessThan(0);
  });
});

describe('Лаборатория сложности · доставка', () => {
  it('страницы нет во входах сборки: в dist и в сборку плейтеста она не попадает', () => {
    // Решение о доставке (difficulty-lab-log.md): страница живёт только на сервере разработки, а
    // публикация плейтеста копирует весь `apps/game/dist`. Вход сборки добавляется решением владельца.
    const config = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'vite.config.ts'), 'utf8');
    const input = config.slice(config.indexOf('input:'), config.indexOf('},', config.indexOf('input:')));
    expect(input).toContain('index.html');
    expect(input).not.toContain('difficulty');
  });
});

describe('Лаборатория сложности · коридор D331', () => {
  it('середина — прямая от 0 ‰ на первой волне до цели 15-й, ширина ±50 ‰', () => {
    expect(corridorCenter(250, 1)).toBe(0);
    expect(corridorCenter(250, 15)).toBe(250);
    expect(corridorCenter(450, 8)).toBe(225);
    const c = corridor(100, 15);
    expect(c.lo[0]).toBe(-CORRIDOR_HALF_WIDTH);
    expect(c.hi[14]).toBe(100 + CORRIDOR_HALF_WIDTH);
  });

  it('ниже коридора — просадка, выше — скачок, на границе — норма', () => {
    // «Вспышка», цель 250: на волне 8 середина 125, коридор 75–175.
    const medians = new Array(15).fill(0).map((_, i) => corridorCenter(250, i + 1));
    medians[7] = 60;
    medians[8] = 400;
    medians[9] = corridorCenter(250, 10) + CORRIDOR_HALF_WIDTH;
    const verdicts = detect(medians, 250);
    expect(verdicts[7].kind).toBe('dip');
    expect(verdicts[7].outside).toBe(60 - 75);
    expect(verdicts[8].kind).toBe('spike');
    expect(verdicts[8].outside).toBeGreaterThan(0);
    expect(verdicts[9].kind).toBeNull();
    expect(verdicts.filter((v) => v.kind !== null)).toHaveLength(2);
  });
});
