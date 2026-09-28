/**
 * Доход за волну (§11.2, C8, D12; включён в фазе 0 решением D278).
 *
 * Эталон считается ЗДЕСЬ по формуле документа и ручкам `tuning.economy`, а не снимается с кода:
 * снятое с кода число объявляет правильным любой его ответ. Ручки при этом читаются из контента, а
 * не переписываются литералами — иначе тест перестанет ловить поворот ручки, ради которого ручка и
 * заведена (§18.5).
 */

import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import type { GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import { waveIncome, waveIncomeParts } from '../src/economy';

/** Контент диска — тот же, что у остальных тестов ядра. */
const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

/** Волна, на которой считается эталон: не первая и не последняя — на них слагаемые вырождаются. */
const WAVE = 5;

/** Убитая биомасса эталона: делится на `killDivisor` нацело, чтобы усечение проверялось отдельно. */
const KILLED = 240;

/** Утёкшая биомасса, при которой бонуса за чистую волну нет. */
const LEAKED = 12;

describe('§11.2 · доход за волну', () => {
  it('три слагаемых складываются по формуле §11.2', () => {
    const { economy } = content.tuning;
    const mult = content.tuning.difficulty.outbreak.biomassMultPermille;

    // Эталон по документу: base + kills + perfect.
    const base = economy.incomeBase + economy.incomeSlope * WAVE;
    const kills = Math.trunc((KILLED * 1000) / (economy.killDivisor * mult));
    const perfect = economy.noLeakBase + economy.noLeakSlope * WAVE;

    expect(waveIncome(content.tuning, WAVE, KILLED, 0, 'outbreak')).toBe(base + kills + perfect);
    // На числах «Вспышки» это 80 + 30 + 25: слагаемые видны и по отдельности, иначе перепутанные
    // местами `incomeBase` и `noLeakBase` дали бы ту же сумму.
    expect(base).toBe(80);
    expect(kills).toBe(30);
    expect(perfect).toBe(25);
  });

  it('D321 · слагаемые по отдельности — те же, что в сумме, и в сумме дают её', () => {
    // Разбивка у счётчика АТФ печатает эти три числа; разойдись они с суммой, игрок увидел бы
    // «база 80 + убитые 30 + без утечек 25» рядом с «+136».
    const { economy } = content.tuning;
    const mult = content.tuning.difficulty.outbreak.biomassMultPermille;
    const clean = waveIncomeParts(content.tuning, WAVE, KILLED, 0, 'outbreak');
    const base = economy.incomeBase + economy.incomeSlope * WAVE;
    const kills = Math.trunc((KILLED * 1000) / (economy.killDivisor * mult));
    const perfect = economy.noLeakBase + economy.noLeakSlope * WAVE;
    expect(clean).toEqual({ base, kills, perfect, total: base + kills + perfect });
    for (const [killed, leaked, difficulty, aura] of [
      [KILLED, 0, 'outbreak', 0],
      [KILLED, LEAKED, 'outbreak', 0],
      [KILLED + 7, LEAKED, 'carrier', 0],
      [KILLED + 3, 0, 'pandemic', 40],
      [0, LEAKED, 'outbreak', 0],
    ] as const) {
      const p = waveIncomeParts(content.tuning, WAVE, killed, leaked, difficulty, aura);
      const label = `${killed}/${leaked}/${difficulty}/${aura}`;
      expect(p.base + p.kills + p.perfect, label).toBe(p.total);
      expect(p.total, label).toBe(waveIncome(content.tuning, WAVE, killed, leaked, difficulty, aura));
      expect(p.perfect === 0, 'бонуса нет ровно тогда, когда была утечка').toBe(leaked > 0);
    }
  });

  it('бонус даёт ТОЛЬКО нулевая утечка, а не малая', () => {
    const clean = waveIncome(content.tuning, WAVE, KILLED, 0, 'outbreak');
    const dirty = waveIncome(content.tuning, WAVE, KILLED, LEAKED, 'outbreak');
    const { economy } = content.tuning;

    expect(clean - dirty).toBe(economy.noLeakBase + economy.noLeakSlope * WAVE);
    // Единица утёкшей биомассы снимает бонус целиком: порога у «чистой волны» нет.
    expect(waveIncome(content.tuning, WAVE, KILLED, 1, 'outbreak')).toBe(dirty);
  });

  it('делитель убийств растёт вместе со сложностью, поэтому Пандемия не богаче Вспышки', () => {
    // Анти-цель 3 §11.2: множитель сложности стоит в ЗНАМЕНАТЕЛЕ убийств, и та же убитая биомасса
    // на «Пандемии» приносит меньше, а не столько же. Без множителя обе сложности дали бы 30.
    const outbreak = waveIncome(content.tuning, WAVE, KILLED, 0, 'outbreak');
    const pandemic = waveIncome(content.tuning, WAVE, KILLED, 0, 'pandemic');
    const carrier = waveIncome(content.tuning, WAVE, KILLED, 0, 'carrier');

    expect(pandemic).toBeLessThan(outbreak);
    expect(carrier).toBeGreaterThan(outbreak);
  });

  it('деление убийств усекается, а не округляется (§17.2)', () => {
    // На «Вспышке» делитель — 8 × 1000 / 1000 = 8: семь единиц биомассы дают ноль АТФ, восемь —
    // одну. Округление вверх дало бы 1 и там, и там.
    expect(waveIncome(content.tuning, WAVE, 7, LEAKED, 'outbreak')).toBe(
      waveIncome(content.tuning, WAVE, 0, LEAKED, 'outbreak'),
    );
    expect(waveIncome(content.tuning, WAVE, 8, LEAKED, 'outbreak')).toBe(
      waveIncome(content.tuning, WAVE, 0, LEAKED, 'outbreak') + 1,
    );
  });

  it('числа приходят из ручек, а не из исходника (§18.5)', () => {
    // Тот же вход на КОПИИ контента с другой экономикой: если бы формула несла литералы, доход не
    // сдвинулся бы ни на единицу.
    const raised = loadContent({
      biomes: biomesJson as unknown as Record<string, BiomeJson>,
      towers: towersJson as unknown as Record<string, TowerJson>,
      genes: genesJson as unknown as Record<string, GeneJson>,
      tuning: {
        ...(tuningJson as unknown as TuningJson),
        economy: { ...(tuningJson as unknown as TuningJson).economy, incomeBase: 400 },
      } as unknown as TuningJson,
    });

    expect(raised.tuning.economy.incomeBase).toBe(400);
    expect(waveIncome(raised.tuning, WAVE, KILLED, 0, 'outbreak')).toBe(
      waveIncome(content.tuning, WAVE, KILLED, 0, 'outbreak') + 400 - content.tuning.economy.incomeBase,
    );
  });

  it('отказ вместо молчаливого нуля: волна вне диапазона, отрицательная биомасса, чужая сложность', () => {
    expect(() => waveIncome(content.tuning, 0, KILLED, 0, 'outbreak')).toThrow(/волна/);
    expect(() => waveIncome(content.tuning, 1.5, KILLED, 0, 'outbreak')).toThrow(/волна/);
    expect(() => waveIncome(content.tuning, WAVE, -1, 0, 'outbreak')).toThrow(/биомасса/);
    expect(() => waveIncome(content.tuning, WAVE, KILLED, -1, 'outbreak')).toThrow(/биомасса/);
    expect(() => waveIncome(content.tuning, WAVE, KILLED, 0, 'нет такой' as 'outbreak')).toThrow(/сложности/);
  });
});
