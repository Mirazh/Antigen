/**
 * Фикстура замера и метод замера (T-0.2.7, D194).
 *
 * Проверяется не «команда отработала», а ровно то, что D194 называет измерением: состав фикстуры
 * (дикий тип, 30 существ, пятнадцать групп по два), медиана прогонов после **отброшенного**
 * прогрева, порог в тиках в секунду и ненулевой код возврата ниже порога.
 *
 * Числа фикстуры (591 тик, хэш волны) выписаны здесь значениями: фикстура — часть измерения
 * (D194), и её молчаливая правка обязана ронять тест, а не менять число в отчёте.
 */

import { describe, expect, it } from 'vitest';

import { BENCH_SEED_BASE, MIN_REPEATS, TICKS_PER_SEC_THRESHOLD, bench, meetsThreshold } from '../src/batch/bench';
import {
  BENCH_CREATURES,
  BENCH_GROUP_COUNT,
  BENCH_GROUP_SIZE,
  REFERENCE_WAVE_TICKS,
  benchLayout,
  benchWaveSpec,
} from '../src/batch/fixture';
import { loadContentFromDisk } from '../src/content';
import { simulateWave, wildTypeGenome } from '@antigen/core';

const content = loadContentFromDisk();

/** Часы-заглушка: `bench` зовёт `now()` дважды на прогон — до и после. */
function scriptedClock(marks: readonly number[]): () => number {
  let i = 0;
  return () => {
    if (i >= marks.length) throw new Error(`часы-заглушка исчерпаны на вызове ${i + 1}`);
    return marks[i++];
  };
}

describe('фикстура волны 30 существ', () => {
  it('bench меряет дикий тип: 30 существ пятнадцатью группами по два', () => {
    const wave = benchWaveSpec(content);
    const wild = wildTypeGenome(content);

    expect(wave.groups).toHaveLength(BENCH_GROUP_COUNT);
    expect(BENCH_GROUP_COUNT * BENCH_GROUP_SIZE).toBe(BENCH_CREATURES);
    let creatures = 0;
    for (const group of wave.groups) {
      expect(group.count).toBe(BENCH_GROUP_SIZE);
      expect(Array.from(group.genome)).toEqual(Array.from(wild));
      creatures += group.count;
    }
    expect(creatures).toBe(BENCH_CREATURES);
    expect(wave.fallback).toBe(false);
    // Один экземпляр генома на все группы: класс поля flow-field есть уникальный геном волны (C3).
    expect(wave.groups.every((g) => g.genome === wave.groups[0].genome)).toBe(true);
  });

  it('пауза между группами взята формулой C8 и накапливается внутри входа', () => {
    const wave = benchWaveSpec(content);
    // Пятнадцать групп на два входа: 8 на северном, 7 на южном; `clamp(600 / groupsOnEntrance, 10,
    // 30)` даёт 30 тиков обоим, задержка — абсолютное смещение от тика 0 (D98).
    expect(wave.groups.map((g) => g.spawnIndex)).toEqual([0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    expect(wave.groups.map((g) => g.delayTicks)).toEqual([
      0, 0, 30, 30, 60, 60, 90, 90, 120, 120, 150, 150, 180, 180, 210,
    ]);
  });

  it('фикстура замера не изменилась: 591 тик и тот же хэш волны', () => {
    const result = simulateWave(content, benchLayout(content), benchWaveSpec(content), BENCH_SEED_BASE);
    // Расстановка `protoLayout` вырождена (южный вход не накрыт) — это часть измерения, а не
    // дефект (D194): 16 убито, 14 утекло из тридцати.
    expect(result.ticks).toBe(591);
    // Хэш пересчитан прогоном после D195: `coreHp` — второе слово `hashState`, и понижение
    // 1000 → 667 обязано его сдвинуть. Длина волны и исход не изменились — `coreHp` ни на одно
    // решение симуляции не влияет (D97), и подстановка 1000 обратно воспроизводит прежний
    // `fb3c259f01fbc3da`.
    expect(result.hash).toBe('157f991687a68133');
    expect(result.killed).toBe(16);
    expect(result.leaked).toBe(14);
    expect(result.ticks).toBeLessThan(REFERENCE_WAVE_TICKS);
  });
});

describe('метод замера', () => {
  it('замер — медиана прогонов после отброшенного прогрева', () => {
    // Прогрев 100 мс отбрасывается; замеряются 10, 12.5 и 40 мс — медиана 12.5 мс на прогон.
    //
    // Набор перекошен намеренно: среднее арифметическое тех же трёх чисел — 20.8(3), и совпади оно
    // с медианой, тест не отличил бы «медиану не менее чем трёх прогонов» (D194) от среднего.
    const now = scriptedClock([0, 100, 0, 10, 0, 12.5, 0, 40]);
    const result = bench(content, { runs: 1, repeats: 3, now });

    expect(result.repeats).toBe(3);
    expect(result.runs).toBe(1);
    expect(result.msPerRunPasses).toEqual([10, 12.5, 40]);
    expect(result.msPerRun).toBe(12.5);
    expect(result.msPerRun).not.toBe((10 + 12.5 + 40) / 3);
    expect(result.simsPerSec).toBe(80);
    expect(result.ticksPerRun).toBe(591);
    expect(result.ticksPerSec).toBe(591 * 80);
    expect(result.simsPerRefWave).toBeCloseTo((591 * 80) / REFERENCE_WAVE_TICKS, 9);
  });

  it('медиана чётного числа прогонов — среднее двух средних', () => {
    // 40, 10, 50, 12.5 → середина отсортированного ряда (12.5 и 40) даёт 26.25; среднее — 28.125.
    const now = scriptedClock([0, 100, 0, 40, 0, 10, 0, 50, 0, 12.5]);
    const result = bench(content, { runs: 1, repeats: 4, now });

    // Прогоны печатаются в порядке прогонов: медиана сортирует копию, а не сам разброс.
    expect(result.msPerRunPasses).toEqual([40, 10, 50, 12.5]);
    expect(result.msPerRun).toBe(26.25);
    expect(result.msPerRun).not.toBe((40 + 10 + 50 + 12.5) / 4);
  });

  it('ticksPerRun — тики одной симуляции, а не сумма прогона', () => {
    // Три симуляции в прогоне: 30 / 37.5 / 120 мс на прогон — это 10 / 12.5 / 40 мс на симуляцию,
    // медиана 12.5. Тиков прогон насимулировал 1773 (три волны по 591), а в `ticksPerRun` обязано
    // попасть 591: порог D194 сравнивается с `simsPerSec × ticksPerRun`, и сумма завысила бы его
    // ровно в `runs` раз — на умолчании `--runs 64` порог брался бы в 64 раза фиктивно.
    const now = scriptedClock([0, 100, 0, 30, 0, 37.5, 0, 120]);
    const result = bench(content, { runs: 3, repeats: 3, now });

    expect(result.runs).toBe(3);
    expect(result.waves.map((w) => w.ticks)).toEqual([591, 591, 591]);
    expect(result.waves.reduce((sum, w) => sum + w.ticks, 0)).toBe(1773);
    expect(result.msPerRunPasses).toEqual([10, 12.5, 40]);
    expect(result.msPerRun).toBe(12.5);
    expect(result.simsPerSec).toBe(80);
    expect(result.ticksPerRun).toBe(591);
    expect(result.ticksPerSec).toBe(591 * 80);
    expect(result.simsPerRefWave).toBeCloseTo((591 * 80) / REFERENCE_WAVE_TICKS, 9);
  });

  it('меньше трёх прогонов замера — отказ', () => {
    expect(() => bench(content, { runs: 1, repeats: MIN_REPEATS - 1 })).toThrow(/медиана/);
    expect(MIN_REPEATS).toBe(3);
  });

  it('прогоны идут на фиксированном наборе сидов и дают одинаковые хэши', () => {
    const result = bench(content, { runs: 3, repeats: MIN_REPEATS });
    expect(result.seeds).toEqual([BENCH_SEED_BASE, BENCH_SEED_BASE + 1, BENCH_SEED_BASE + 2]);
    expect(result.waves).toHaveLength(3);
    expect(result.waves[0]).toEqual({ seed: BENCH_SEED_BASE, ticks: 591, hash: '157f991687a68133' });
    // Сид меняет хэш, но не длину: длина фикстуры от сида не зависит (существа дикие).
    expect(new Set(result.waves.map((w) => w.hash)).size).toBe(3);
    expect(result.waves.every((w) => w.ticks === 591)).toBe(true);
  });

  it('порог сравнивается тиками в секунду, приведёнными к эталонной волне', () => {
    expect(TICKS_PER_SEC_THRESHOLD).toBe(360_000);
    expect(REFERENCE_WAVE_TICKS).toBe(1200);
    // 300 симуляций эталонной волны в секунду и есть 360 000 тиков в секунду (D194, §17.8).
    expect(TICKS_PER_SEC_THRESHOLD / REFERENCE_WAVE_TICKS).toBe(300);

    // Оба набора перекошены так, что вердикт по медиане противоположен вердикту по среднему:
    // 0.5, 2, 2 — медиана 2 (295 500 тиков/с, порог НЕ взят), среднее 1.5 (394 000, взят был бы).
    const slow = bench(content, { runs: 1, repeats: 3, now: scriptedClock([0, 1, 0, 0.5, 0, 2, 0, 2]) });
    expect(slow.msPerRun).toBe(2);
    expect(slow.ticksPerSec).toBe(591 * 500);
    expect(slow.ticksPerSec).toBeLessThan(TICKS_PER_SEC_THRESHOLD);
    expect(meetsThreshold(slow)).toBe(false);

    // 10, 1, 1 — медиана 1 (591 000 тиков/с, порог взят), среднее 4 (147 750, взят не был бы).
    const fast = bench(content, { runs: 1, repeats: 3, now: scriptedClock([0, 1, 0, 10, 0, 1, 0, 1]) });
    expect(fast.msPerRun).toBe(1);
    expect(fast.ticksPerSec).toBe(591 * 1000);
    expect(fast.ticksPerSec).toBeGreaterThanOrEqual(TICKS_PER_SEC_THRESHOLD);
    expect(meetsThreshold(fast)).toBe(true);
  });
});
