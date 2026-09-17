#!/usr/bin/env tsx
/**
 * Точка входа `sim-cli` и диспетчер команд (T-0.2.7).
 *
 * §17.1 перечисляет команды раннера: `bench`, `fuzz`, `bots`, `nightly`, `report`, `replay verify`.
 * В фазе 0 сюда дописываются `bench` (день 2), `bots` (T-0.8.6), `fuzz` (T-0.9.2), `record --golden`
 * и `replay verify` (день 10) — каждая одной строкой в `COMMANDS`, без правки диспетчера.
 *
 * **Почему разбор двух слов написан сегодня, а не на дне 10.** Последняя команда списка —
 * `replay verify`, имя из двух слов. Диспетчер, рассчитанный на одно слово, пришлось бы переписывать
 * вместе со словарём флагов, а к тому времени на этот словарь уже сошлются три карточки. Поэтому имя
 * команды здесь — ключ с пробелами, а `resolveCommand` берёт самое длинное совпадение.
 *
 * **Запуск.** `pnpm sim-cli <команда>` равно `tsx packages/sim-cli/src/index.ts <команда>` (таблица
 * «Умолчания по инструментам»). Поле `bin` манифеста пакета указывает на этот же файл, и шебанг над
 * шапкой — для него: `node_modules/.bin/sim-cli` исполняется через `tsx`, потому что исполняется
 * TypeScript.
 *
 * **Код возврата — часть контракта.** 0 — команда отработала и её порог взят; 1 — команда отработала,
 * но порог не взят или прогон упал; 2 — команда или флаг не разобраны. Ниже порога `bench` обязан
 * завершаться ненулевым кодом (D194), иначе «команда отработала» подменяет собой критерий дня.
 */

import { pathToFileURL } from 'node:url';

import type { ContentIndex } from '@antigen/core';

import type { BaselineVerdict } from './batch/bench';
import {
  DEFAULT_BASELINE_WINDOW,
  DEFAULT_TOLERANCE_PERCENT,
  DEFAULT_WARN_TOLERANCE_PERCENT,
  TICKS_PER_SEC_THRESHOLD,
  bench,
  buildReport,
  compareToBaseline,
  recordBaseline,
  renderBaseline,
  renderBench,
  writeReport,
} from './batch/bench';
import { loadContentFromDisk } from './content';

/** Куда команда пишет. Отдельным типом, чтобы вывод можно было проверить тестом, а не глазами. */
export interface Io {
  out(line: string): void;
  err(line: string): void;
}

/** Внешний мир команды: вывод, часы замера, календарь отчёта и контент. В тестах подменяется целиком. */
export interface CliDeps {
  io: Io;
  /** Часы замера (§17.7: время меряет обёртка, не ядро). */
  now: () => number;
  /** Календарь: имя файла отчёта и поле `at`. */
  at: () => Date;
  content: () => ContentIndex;
}

/** Разобранное значение флага. */
export type FlagValue = string | number | boolean;

/** Объявление флага команды: вид значения и строка справки. */
export interface FlagSpec {
  kind: 'string' | 'number' | 'boolean';
  help: string;
}

/** Команда CLI. `run` возвращает код возврата процесса, а не печатает его сама. */
export interface Command {
  help: string;
  flags: Readonly<Record<string, FlagSpec>>;
  run(flags: Readonly<Record<string, FlagValue>>, deps: CliDeps): number;
}

/** Флаги `bench`. Словарь наследуют команды дней 8–10: `--seed`, `--out` и `--runs` у них те же. */
const BENCH_FLAGS: Readonly<Record<string, FlagSpec>> = {
  runs: { kind: 'number', help: 'симуляций в одном прогоне замера (по умолчанию 64)' },
  repeats: { kind: 'number', help: 'прогонов замера после отброшенного прогрева, не менее 3 (по умолчанию 5)' },
  seed: { kind: 'number', help: 'начало фиксированного набора сидов, десятичное или 0x-hex' },
  out: { kind: 'string', help: 'куда положить отчёт (по умолчанию reports/bench-<дата>.json)' },
  baseline: { kind: 'string', help: 'окно замеров — базовая линия относительного порога CI' },
  'update-baseline': {
    kind: 'string',
    help: 'дописать этот замер в окно базовой линии по пути (зовётся только с main)',
  },
  'baseline-window': {
    kind: 'number',
    help: `сколько замеров держит окно линии (по умолчанию ${DEFAULT_BASELINE_WINDOW})`,
  },
  tolerance: {
    kind: 'number',
    help: `допуск к линии в процентах msPerRun, за которым команда падает (по умолчанию ${DEFAULT_TOLERANCE_PERCENT})`,
  },
  'warn-tolerance': {
    kind: 'number',
    help: `допуск, за которым замер печатается как подозрительный, но не роняет прогон (по умолчанию ${DEFAULT_WARN_TOLERANCE_PERCENT})`,
  },
  'no-absolute': {
    kind: 'boolean',
    help: 'не применять абсолютный порог §17.8 (он — ручная проверка на M2, в CI работает --baseline)',
  },
};

const benchCommand: Command = {
  help: 'замер симуляций волны 30 существ × 60 с в секунду в одном потоке Node',
  flags: BENCH_FLAGS,
  run(flags, deps): number {
    const content = deps.content();
    const result = bench(content, {
      runs: numberFlag(flags, 'runs'),
      repeats: numberFlag(flags, 'repeats'),
      seed: numberFlag(flags, 'seed'),
      now: deps.now,
    });

    const enforced = flags['no-absolute'] !== true;
    const at = deps.at();
    const baselinePath = stringFlag(flags, 'baseline');
    let baseline: BaselineVerdict | undefined;
    if (baselinePath !== undefined) {
      baseline = compareToBaseline(
        result,
        baselinePath,
        numberFlag(flags, 'tolerance') ?? DEFAULT_TOLERANCE_PERCENT,
        numberFlag(flags, 'warn-tolerance') ?? DEFAULT_WARN_TOLERANCE_PERCENT,
      );
    }

    const report = buildReport(content, result, at, enforced, baseline);
    const out = stringFlag(flags, 'out') ?? defaultReportPath(at);
    writeReport(out, report);

    for (const line of renderBench(result, report)) deps.io.out(line);
    if (baseline !== undefined) for (const line of renderBaseline(baseline)) deps.io.out(line);
    deps.io.out(`  отчёт       ${out}`);

    // Окно дописывается последним и уже готовым отчётом: сравнение выше шло с линией, какой она
    // была ДО этого замера, иначе замер сравнивался бы отчасти сам с собой.
    const updatePath = stringFlag(flags, 'update-baseline');
    if (updatePath !== undefined) {
      const window = recordBaseline(
        updatePath,
        report,
        numberFlag(flags, 'baseline-window') ?? DEFAULT_BASELINE_WINDOW,
      );
      deps.io.out(`  окно линии  ${window.samples.length} из ${window.window} замеров, ${updatePath}`);
    }

    let code = 0;
    if (enforced && !report.threshold.passed) {
      deps.io.err(
        `bench: ${result.ticksPerSec.toFixed(0)} тиков/с ниже порога ${TICKS_PER_SEC_THRESHOLD} тиков/с ` +
          `(${result.simsPerRefWave.toFixed(1)} симуляций эталонной волны в секунду против 300) — критерий дня не взят`,
      );
      code = 1;
    }
    if (baseline !== undefined && !baseline.passed) {
      deps.io.err(
        `bench: замер за допуском базовой линии — ${baseline.ratioPercent.toFixed(1)} % от ${baseline.msPerRun.toFixed(3)} мс/прогон ` +
          `(медиана окна из ${baseline.samples}) при допуске ${baseline.tolerancePercent} %`,
      );
      code = 1;
    }
    return code;
  },
};

/**
 * Команды раннера. Ключ — имя команды целиком, включая пробел у двусоставных (`replay verify`).
 *
 * Порядок ключей — порядок справки; на разбор он не влияет: `resolveCommand` берёт самое длинное
 * совпадение, а не первое.
 */
export const COMMANDS: Readonly<Record<string, Command>> = {
  bench: benchCommand,
};

/** Найденная команда: её имя, она сама и оставшиеся аргументы. */
export interface ResolvedCommand {
  name: string;
  command: Command;
  rest: string[];
}

/**
 * Разобрать имя команды из начала аргументов.
 *
 * Совпадения проверяются от самого длинного имени к самому короткому: если когда-нибудь появятся и
 * `replay`, и `replay verify`, второе имя обязано выиграть у первого — иначе `verify` уедет в флаги.
 */
export function resolveCommand(
  argv: readonly string[],
  commands: Readonly<Record<string, Command>>,
): ResolvedCommand | undefined {
  const names = Object.keys(commands).sort((a, b) => wordCount(b) - wordCount(a) || (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    const words = name.split(' ');
    if (words.length > argv.length) continue;
    let matches = true;
    for (let i = 0; i < words.length; i++) {
      if (argv[i] !== words[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return { name, command: commands[name], rest: argv.slice(words.length) };
  }
  return undefined;
}

function wordCount(name: string): number {
  return name.split(' ').length;
}

/**
 * Разобрать флаги команды по её объявлению.
 *
 * Форма одна: `--имя значение` для строк и чисел, `--имя` для булевых. Неизвестный флаг, пропущенное
 * значение и лишний позиционный аргумент — отказ, а не молчаливый пропуск: замер, запущенный с
 * опечаткой в `--repeats`, напечатал бы правдоподобное число не по той методике.
 */
export function parseFlags(
  rest: readonly string[],
  spec: Readonly<Record<string, FlagSpec>>,
): Record<string, FlagValue> {
  const flags: Record<string, FlagValue> = {};
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (!token.startsWith('--')) throw new Error(`лишний аргумент «${token}»: у команды есть только флаги --имя`);
    const name = token.slice(2);
    const declared = spec[name];
    if (declared === undefined) throw new Error(`неизвестный флаг «--${name}»`);
    if (declared.kind === 'boolean') {
      flags[name] = true;
      continue;
    }
    const value = rest[++i];
    if (value === undefined) throw new Error(`флаг «--${name}» ждёт значение`);
    if (declared.kind === 'number') {
      // `Number` понимает и десятичное, и `0x`-hex: сиды в hex приняты словарём флагов дня 8.
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) throw new Error(`флаг «--${name}» ждёт число, а получил «${value}»`);
      flags[name] = parsed;
    } else {
      flags[name] = value;
    }
  }
  return flags;
}

function numberFlag(flags: Readonly<Record<string, FlagValue>>, name: string): number | undefined {
  const value = flags[name];
  return typeof value === 'number' ? value : undefined;
}

function stringFlag(flags: Readonly<Record<string, FlagValue>>, name: string): string | undefined {
  const value = flags[name];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Куда лечь отчёту по умолчанию: `reports/bench-<дата>-<время>.json`.
 *
 * Время в имени, а не только дата: T-0.2.8 сравнивает замер до правок с замером после, и два прогона
 * не должны затирать друг друга — миллисекунды в имени стоят ровно за это (два прогона подряд
 * укладываются в одну секунду). Каталог `reports/` в репозитории не заводится — его содержимое
 * игнорируется (`.gitignore`), а команда создаёт его сама.
 */
function defaultReportPath(at: Date): string {
  const stamp = at.toISOString().replace(/[:.]/g, '').replace('T', '-').replace('Z', '');
  return `reports/bench-${stamp}.json`;
}

/** Справка: перечень команд и их флагов. */
function usage(): string[] {
  const lines = ['sim-cli <команда> [флаги]', '', 'Команды:'];
  for (const [name, command] of Object.entries(COMMANDS)) {
    lines.push(`  ${name} — ${command.help}`);
    for (const [flag, declared] of Object.entries(command.flags)) lines.push(`      --${flag} — ${declared.help}`);
  }
  return lines;
}

const consoleIo: Io = {
  out: (line: string) => process.stdout.write(`${line}\n`),
  err: (line: string) => process.stderr.write(`${line}\n`),
};

/**
 * Разобрать аргументы, исполнить команду и вернуть код возврата.
 *
 * Возвращает код, а не завершает процесс: тест зовёт `main` напрямую, а точка входа внизу файла
 * кладёт результат в `process.exitCode`.
 */
export function main(argv: readonly string[], deps: Partial<CliDeps> = {}): number {
  const io = deps.io ?? consoleIo;
  const resolved = resolveCommand(argv, COMMANDS);
  if (resolved === undefined) {
    if (argv.length > 0) io.err(`sim-cli: неизвестная команда «${argv.join(' ')}»`);
    for (const line of usage()) io.err(line);
    return 2;
  }

  let flags: Record<string, FlagValue>;
  try {
    flags = parseFlags(resolved.rest, resolved.command.flags);
  } catch (cause) {
    io.err(`sim-cli ${resolved.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    for (const line of usage()) io.err(line);
    return 2;
  }

  try {
    return resolved.command.run(flags, {
      io,
      now: deps.now ?? ((): number => performance.now()),
      at: deps.at ?? ((): Date => new Date()),
      content: deps.content ?? loadContentFromDisk,
    });
  } catch (cause) {
    io.err(`sim-cli ${resolved.name}: ${cause instanceof Error ? cause.message : String(cause)}`);
    return 1;
  }
}

// Точка входа: файл исполнён напрямую (`tsx packages/sim-cli/src/index.ts`, `node_modules/.bin/sim-cli`),
// а не импортирован тестом. Код возврата ставится полем `process.exitCode`, а не `process.exit`:
// поток вывода успевает опустеть.
const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = main(process.argv.slice(2));
}
