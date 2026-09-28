/**
 * Фикстура замера и метод замера (T-0.2.7, D194).
 *
 * Проверяется не «команда отработала», а ровно то, что D194 называет измерением: состав фикстуры
 * (дикий тип, 30 существ, пятнадцать групп по два), медиана прогонов после **отброшенного**
 * прогрева, порог в тиках в секунду и ненулевой код возврата ниже порога.
 *
 * Числа фикстуры (598 тиков, хэш волны) выписаны здесь значениями: фикстура — часть измерения
 * (D194), и её молчаливая правка обязана ронять тест, а не менять число в отчёте.
 */

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { BaselineVerdict, BaselineWindow, BenchReport } from '../src/batch/bench';
import {
  BENCH_SEED_BASE,
  DEFAULT_BASELINE_WINDOW,
  DEFAULT_TOLERANCE_PERCENT,
  DEFAULT_WARN_TOLERANCE_PERCENT,
  MIN_REPEATS,
  TICKS_PER_SEC_THRESHOLD,
  bench,
  buildReport,
  compareToBaseline,
  meetsThreshold,
  readBaselineWindow,
  recordBaseline,
} from '../src/batch/bench';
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

  it('фикстура замера не изменилась: 598 тиков и тот же хэш волны', () => {
    const result = simulateWave(content, benchLayout(content), benchWaveSpec(content), BENCH_SEED_BASE);
    // Расстановка `protoLayout` вырождена (южный вход не накрыт) — это часть измерения, а не
    // дефект (D194): 16 убито, 14 утекло из тридцати.
    //
    // Длина и хэш пересчитаны прогоном дважды. После D309 дикий тип больше не срезает через строму,
    // а идёт по сосуду (ряд 2 или 13 → столбец 20 → ядро), путь длиннее: 591 → 606 тиков. После D310
    // тело на повороте стягивается к оси столбца 20, и последний шаг на восток, в ядро, начинается с
    // середины клетки, а не с западной кромки: на восемь тиков короче, 606 → 598. Исход оба раза тот
    // же — 16 убито, 14 утекло: башни `protoLayout` стоят в ряду 1 над северным сосудом, а по рядам 2
    // и 13 тело идёт по оси и до D310. Хэши: до D309 — `157f991687a68133`, после D309 —
    // `dbd5fc2ba681c1be`, после D310 — `204376c379dc1826`, после D314 и D315 — нынешний; до D195 —
    // `fb3c259f01fbc3da` (понижение `coreHp` 1000 → 667 сдвинуло второе слово `hashState`, не
    // изменив ни длины, ни исхода, D97). D314 и D315 дописали две колонки существа (остаток горения
    // и флаг входа в клетку), а колонки хэшируются целиком: хэш сдвинулся, длина и исход — нет.
    expect(result.ticks).toBe(598);
    expect(result.hash).toBe('1967288b803f6326');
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
    expect(result.ticksPerRun).toBe(598);
    expect(result.ticksPerSec).toBe(598 * 80);
    expect(result.simsPerRefWave).toBeCloseTo((598 * 80) / REFERENCE_WAVE_TICKS, 9);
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
    // медиана 12.5. Тиков прогон насимулировал 1794 (три волны по 598), а в `ticksPerRun` обязано
    // попасть 598: порог D194 сравнивается с `simsPerSec × ticksPerRun`, и сумма завысила бы его
    // ровно в `runs` раз — на умолчании `--runs 64` порог брался бы в 64 раза фиктивно.
    const now = scriptedClock([0, 100, 0, 30, 0, 37.5, 0, 120]);
    const result = bench(content, { runs: 3, repeats: 3, now });

    expect(result.runs).toBe(3);
    expect(result.waves.map((w) => w.ticks)).toEqual([598, 598, 598]);
    expect(result.waves.reduce((sum, w) => sum + w.ticks, 0)).toBe(1794);
    expect(result.msPerRunPasses).toEqual([10, 12.5, 40]);
    expect(result.msPerRun).toBe(12.5);
    expect(result.simsPerSec).toBe(80);
    expect(result.ticksPerRun).toBe(598);
    expect(result.ticksPerSec).toBe(598 * 80);
    expect(result.simsPerRefWave).toBeCloseTo((598 * 80) / REFERENCE_WAVE_TICKS, 9);
  });

  it('меньше трёх прогонов замера — отказ', () => {
    expect(() => bench(content, { runs: 1, repeats: MIN_REPEATS - 1 })).toThrow(/медиана/);
    expect(MIN_REPEATS).toBe(3);
  });

  it('прогоны идут на фиксированном наборе сидов и дают одинаковые хэши', () => {
    const result = bench(content, { runs: 3, repeats: MIN_REPEATS });
    expect(result.seeds).toEqual([BENCH_SEED_BASE, BENCH_SEED_BASE + 1, BENCH_SEED_BASE + 2]);
    expect(result.waves).toHaveLength(3);
    expect(result.waves[0]).toEqual({ seed: BENCH_SEED_BASE, ticks: 598, hash: '1967288b803f6326' });
    // Сид меняет хэш, но не длину: длина фикстуры от сида не зависит (существа дикие).
    expect(new Set(result.waves.map((w) => w.hash)).size).toBe(3);
    expect(result.waves.every((w) => w.ticks === 598)).toBe(true);
  });

  it('порог сравнивается тиками в секунду, приведёнными к эталонной волне', () => {
    expect(TICKS_PER_SEC_THRESHOLD).toBe(360_000);
    expect(REFERENCE_WAVE_TICKS).toBe(1200);
    // 300 симуляций эталонной волны в секунду и есть 360 000 тиков в секунду (D194, §17.8).
    expect(TICKS_PER_SEC_THRESHOLD / REFERENCE_WAVE_TICKS).toBe(300);

    // Оба набора перекошены так, что вердикт по медиане противоположен вердикту по среднему:
    // 0.5, 2, 2 — медиана 2 (299 000 тиков/с, порог НЕ взят), среднее 1.5 (≈398 667, взят был бы).
    const slow = bench(content, { runs: 1, repeats: 3, now: scriptedClock([0, 1, 0, 0.5, 0, 2, 0, 2]) });
    expect(slow.msPerRun).toBe(2);
    expect(slow.ticksPerSec).toBe(598 * 500);
    expect(slow.ticksPerSec).toBeLessThan(TICKS_PER_SEC_THRESHOLD);
    expect(meetsThreshold(slow)).toBe(false);

    // 10, 1, 1 — медиана 1 (598 000 тиков/с, порог взят), среднее 4 (149 500, взят не был бы).
    const fast = bench(content, { runs: 1, repeats: 3, now: scriptedClock([0, 1, 0, 10, 0, 1, 0, 1]) });
    expect(fast.msPerRun).toBe(1);
    expect(fast.ticksPerSec).toBe(598 * 1000);
    expect(fast.ticksPerSec).toBeGreaterThanOrEqual(TICKS_PER_SEC_THRESHOLD);
    expect(meetsThreshold(fast)).toBe(true);
  });
});

describe('базовая линия — окно замеров', () => {
  /** Отчёт с заданной скоростью: линия хранит `msPerRun`, всё остальное в ней — пояснение к числу. */
  function reportAt(msPerRun: number, at: string): BenchReport {
    const result = bench(content, {
      runs: 1,
      repeats: MIN_REPEATS,
      now: scriptedClock([0, 1, 0, msPerRun, 0, msPerRun, 0, msPerRun]),
    });
    return buildReport(content, result, new Date(at), false);
  }

  function tmpFile(name: string): string {
    return join(mkdtempSync(join(tmpdir(), 'antigen-baseline-')), name);
  }

  it('линия — медиана окна, а не последнее наблюдение', () => {
    // Окно перекошено намеренно: последнее наблюдение 0.5 мс вдвое быстрее медианы 1 мс, и
    // сравнение с ним объявило бы штатный замер 1 мс двукратной просадкой. Ровно это и валило PR.
    const path = tmpFile('window.json');
    let window: BaselineWindow | undefined;
    for (const [i, ms] of [1.2, 0.9, 1.0, 1.4, 0.5].entries()) {
      window = recordBaseline(path, reportAt(ms, `2026-09-1${i}T00:00:00.000Z`), DEFAULT_BASELINE_WINDOW);
    }

    expect(window?.samples).toHaveLength(5);
    expect(window?.samples.map((s) => s.msPerRun)).toEqual([1.2, 0.9, 1.0, 1.4, 0.5]);

    const verdict = compareToBaseline(
      bench(content, { runs: 1, repeats: MIN_REPEATS, now: scriptedClock([0, 1, 0, 1, 0, 1, 0, 1]) }),
      path,
    );
    expect(verdict.msPerRun).toBe(1.0);
    expect(verdict.samples).toBe(5);
    expect(verdict.spread).toEqual({ min: 0.5, max: 1.4 });
    expect(verdict.ratioPercent).toBe(100);
    expect(verdict.passed).toBe(true);
    expect(verdict.warned).toBe(false);
  });

  it('окно вытесняет старые наблюдения с головы', () => {
    const path = tmpFile('trim.json');
    let window: BaselineWindow | undefined;
    for (let i = 0; i < 5; i++) window = recordBaseline(path, reportAt(1 + i, `2026-09-0${i + 1}T00:00:00.000Z`), 3);

    expect(window?.window).toBe(3);
    expect(window?.samples.map((s) => s.msPerRun)).toEqual([3, 4, 5]);
    expect(readBaselineWindow(path).samples).toHaveLength(3);
  });

  it('отчёт формата v1 читается как окно из одного наблюдения', () => {
    // Без этого смена формата потребовала бы ронять кэш Actions руками: в нём лежит отчёт v1.
    const path = tmpFile('v1.json');
    writeFileSync(path, `${JSON.stringify(reportAt(2, '2026-09-01T00:00:00.000Z'))}\n`, 'utf8');

    const window = readBaselineWindow(path);
    expect(window.version).toBe(2);
    expect(window.samples).toHaveLength(1);
    expect(window.samples[0].msPerRun).toBe(2);
  });

  it('две полосы: предупреждение не роняет, падение роняет', () => {
    const path = tmpFile('bands.json');
    recordBaseline(path, reportAt(1, '2026-09-01T00:00:00.000Z'), DEFAULT_BASELINE_WINDOW);
    const measure = (ms: number): BaselineVerdict =>
      compareToBaseline(
        bench(content, { runs: 1, repeats: MIN_REPEATS, now: scriptedClock([0, 1, 0, ms, 0, ms, 0, ms]) }),
        path,
      );

    expect(DEFAULT_WARN_TOLERANCE_PERCENT).toBe(50);
    expect(DEFAULT_TOLERANCE_PERCENT).toBe(100);

    // Штатный разброс ubuntu-latest: 21 архивный отчёт CI дал отношение к медиане окна до 174 %.
    const normal = measure(1.4);
    expect(normal.warned).toBe(false);
    expect(normal.passed).toBe(true);

    const noisy = measure(1.74);
    expect(noisy.warned).toBe(true);
    expect(noisy.passed).toBe(true);

    // Граница полосы падения принадлежит допуску: роняет то, что за ней.
    expect(measure(2).passed).toBe(true);
    const regressed = measure(3);
    expect(regressed.ratioPercent).toBe(300);
    expect(regressed.warned).toBe(true);
    expect(regressed.passed).toBe(false);
  });

  it('повреждённое окно — отказ, а не пустая линия', () => {
    const path = tmpFile('broken.json');
    writeFileSync(path, '{"version":2,"window":9,"samples":[]}', 'utf8');
    expect(() => readBaselineWindow(path)).toThrow(/базов/);
  });
});
