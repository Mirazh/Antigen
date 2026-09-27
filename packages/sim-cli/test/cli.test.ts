/**
 * Диспетчер `sim-cli`, словарь флагов, отчёт и относительный порог (T-0.2.7).
 *
 * Здесь один раз выбирается форма команды на весь фазовый CLI: дальше в `COMMANDS` дописываются
 * `bots` (T-0.8.6), `fuzz` (T-0.9.2), `record --golden` и `replay verify` (день 10) — последняя
 * двусоставная, поэтому разбор двух слов проверяется уже сегодня, а не переписывается на дне 10.
 */

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { BaselineWindow, BenchReport } from '../src/batch/bench';
import { TICKS_PER_SEC_THRESHOLD } from '../src/batch/bench';
import type { Command, Io } from '../src/index';
import { COMMANDS, main, resolveCommand } from '../src/index';

/** Накопитель вывода: команда пишет через `Io`, а не в `process.stdout` напрямую. */
function collectIo(): Io & { readonly lines: string[]; readonly errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return {
    lines,
    errors,
    out: (line: string) => lines.push(line),
    err: (line: string) => errors.push(line),
  };
}

/** Часы-заглушка: `bench` зовёт `now()` дважды на прогон. */
function scriptedClock(msPerPass: number, passes: number): () => number {
  const marks: number[] = [];
  for (let i = 0; i < passes; i++) marks.push(0, msPerPass);
  let i = 0;
  return () => marks[i++];
}

function tmpFile(name: string): string {
  return join(mkdtempSync(join(tmpdir(), 'antigen-bench-')), name);
}

/** Быстрый замер: 1 прогон, 3 повтора после прогрева (минимум D194), часы под порог. */
const FAST = ['--runs', '1', '--repeats', '3'];

describe('диспетчер команд', () => {
  it('COMMANDS содержит bench', () => {
    expect(Object.keys(COMMANDS)).toContain('bench');
  });

  it('двусоставное имя команды разбирается целиком', () => {
    const stub: Command = { help: '', flags: {}, run: () => 0 };
    const commands = { replay: stub, 'replay verify': stub, bench: stub };
    expect(resolveCommand(['replay', 'verify', '--file', 'a'], commands)?.name).toBe('replay verify');
    expect(resolveCommand(['replay', 'verify', '--file', 'a'], commands)?.rest).toEqual(['--file', 'a']);
    expect(resolveCommand(['replay', 'x'], commands)?.name).toBe('replay');
    expect(resolveCommand(['bench'], commands)?.rest).toEqual([]);
    expect(resolveCommand(['nope'], commands)).toBeUndefined();
  });

  it('неизвестная команда — ненулевой код и перечень команд', () => {
    const io = collectIo();
    expect(main(['nope'], { io })).not.toBe(0);
    expect(io.errors.join('\n')).toContain('nope');
    expect(io.errors.join('\n')).toContain('bench');
  });

  it('без аргументов печатается справка с ненулевым кодом', () => {
    const io = collectIo();
    expect(main([], { io })).not.toBe(0);
    expect(io.errors.join('\n')).toContain('sim-cli');
  });

  it('неизвестный флаг — ненулевой код', () => {
    const io = collectIo();
    expect(main(['bench', '--nope', '1'], { io })).not.toBe(0);
    expect(io.errors.join('\n')).toContain('--nope');
  });
});

describe('sim-cli bench', () => {
  it('bench печатает simsPerSec, msPerRun, runs и ticksPerRun', () => {
    const io = collectIo();
    const out = tmpFile('bench.json');
    const code = main(['bench', ...FAST, '--out', out], { io, now: scriptedClock(1, 4) });

    const text = io.lines.join('\n');
    expect(text).toContain('simsPerSec');
    expect(text).toContain('msPerRun');
    expect(text).toContain('runs');
    expect(text).toContain('ticksPerRun');
    expect(text).toContain('ticksPerSec');
    expect(code).toBe(0);
  });

  it('ниже порога — ненулевой код возврата', () => {
    const io = collectIo();
    // 20 мс на прогон в 598 тиков — 29 900 тиков/с против порога 360 000 (D194).
    const code = main(['bench', ...FAST, '--out', tmpFile('slow.json')], { io, now: scriptedClock(20, 4) });
    expect(code).toBe(1);
    expect(io.errors.join('\n')).toContain(String(TICKS_PER_SEC_THRESHOLD));
  });

  it('флаг --no-absolute снимает абсолютный порог, но не относительный', () => {
    const io = collectIo();
    const code = main(['bench', ...FAST, '--no-absolute', '--out', tmpFile('slow.json')], {
      io,
      now: scriptedClock(20, 4),
    });
    expect(code).toBe(0);
  });

  it('отчёт прогона пишется файлом и читается как базовая линия', () => {
    const io = collectIo();
    const out = tmpFile('bench.json');
    expect(main(['bench', ...FAST, '--out', out], { io, now: scriptedClock(1, 4) })).toBe(0);

    const report = JSON.parse(readFileSync(out, 'utf8')) as BenchReport;
    expect(report.result.msPerRun).toBe(1);
    expect(report.result.ticksPerRun).toBe(598);
    expect(report.fixture.creatures).toBe(30);
    expect(report.threshold.ticksPerSec).toBe(TICKS_PER_SEC_THRESHOLD);
    // `contentHash` — один проход FNV-1a по канонизированным файлам (D159): 8 hex, а не 16 (§17.4).
    expect(report.contentHash).toMatch(/^[0-9a-f]{8}$/);

    // Отчёт прогона формата v1 читается как линия из одного наблюдения: ровно в таком виде линия
    // лежит в кэше Actions с прежней схемы, и смена формата не должна требовать сброса кэша.
    const io2 = collectIo();
    expect(
      main(['bench', ...FAST, '--baseline', out, '--out', tmpFile('b2.json')], { io: io2, now: scriptedClock(1, 4) }),
    ).toBe(0);
    expect(io2.lines.join('\n')).toContain('медиана окна из 1');

    // Полоса предупреждения: вдвое медленнее линии печатается, но прогон не роняет. Ровно так
    // выглядит штатный шум ubuntu-latest — 21 архивный отчёт CI дал разброс в 2,58 раза на
    // неизменном коде, и прежний допуск 25 % красил на нём PR, не менявшие ни строки под packages/.
    const io3 = collectIo();
    const code = main(['bench', ...FAST, '--no-absolute', '--baseline', out, '--out', tmpFile('b3.json')], {
      io: io3,
      now: scriptedClock(2, 4),
    });
    expect(code).toBe(0);
    expect(io3.lines.join('\n')).toContain('200.0 %');

    // Полоса падения: втрое медленнее линии — ненулевой код.
    const io4 = collectIo();
    const failed = main(['bench', ...FAST, '--no-absolute', '--baseline', out, '--out', tmpFile('b4.json')], {
      io: io4,
      now: scriptedClock(3, 4),
    });
    expect(failed).toBe(1);
    expect(io4.errors.join('\n')).toContain('базов');
  });

  it('--update-baseline дописывает замер в окно, а не затирает линию', () => {
    // Прежняя схема клала на место линии отчёт последнего мержа в main — одно наблюдение, снятое
    // случайной виртуалкой. Окно из нескольких замеров и есть починка гейта.
    const line = tmpFile('window.json');
    for (const ms of [1, 2, 3]) {
      const io = collectIo();
      expect(
        main(
          [
            'bench',
            ...FAST,
            '--no-absolute',
            '--update-baseline',
            line,
            '--baseline-window',
            '2',
            '--out',
            tmpFile(`u${ms}.json`),
          ],
          {
            io,
            now: scriptedClock(ms, 4),
          },
        ),
      ).toBe(0);
    }

    const window = JSON.parse(readFileSync(line, 'utf8')) as BaselineWindow;
    expect(window.version).toBe(2);
    expect(window.window).toBe(2);
    expect(window.samples.map((s) => s.msPerRun)).toEqual([2, 3]);

    // Линия теперь — медиана окна (2.5 мс), а не последний замер: замер 3 мс в допуске.
    const io = collectIo();
    expect(
      main(['bench', ...FAST, '--no-absolute', '--baseline', line, '--out', tmpFile('cmp.json')], {
        io,
        now: scriptedClock(3, 4),
      }),
    ).toBe(0);
    expect(io.lines.join('\n')).toContain('2.500 мс/прогон');
  });

  it('базовая линия без файла — ненулевой код, а не молчаливый пропуск', () => {
    const io = collectIo();
    const code = main(['bench', ...FAST, '--baseline', tmpFile('нет.json'), '--out', tmpFile('b.json')], {
      io,
      now: scriptedClock(1, 4),
    });
    expect(code).toBe(1);
  });

  it('повреждённая базовая линия — ненулевой код', () => {
    const broken = tmpFile('broken.json');
    writeFileSync(broken, '{"result":{}}', 'utf8');
    const io = collectIo();
    const code = main(['bench', ...FAST, '--baseline', broken, '--out', tmpFile('b.json')], {
      io,
      now: scriptedClock(1, 4),
    });
    expect(code).toBe(1);
  });
});
