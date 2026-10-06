/**
 * Команда `bench`: сколько симуляций волны в секунду держит ядро в одном потоке Node (T-0.2.7).
 *
 * Критерий дня 2 — число, а не факт запуска: план T-0.2 требует «≥300 симуляций волны (30 существ ×
 * 60 с) в секунду на M2 в одном потоке (Node)», §17.8 выводит из той же строки бюджет 360 000
 * тиков/с. D194 закрывает четыре вопроса, без которых это число ничего не значит:
 *
 * 1. **Сравнение идёт тиками в секунду**, приведёнными к эталонной волне 1200 тиков: «≥300
 *    симуляций» = `ticksPerSec >= 360 000`. Фактическая волна фикстуры короче эталонной (существа
 *    умирают и утекают), и сырые «симуляции в секунду» на ней завышаются ровно во столько раз, во
 *    сколько она короче.
 * 2. **`simsPerSec`, `msPerRun`, `runs` и `ticksPerRun` печатаются всегда** — по одному числу нельзя
 *    понять, что мерялось.
 * 3. **Замер — медиана не менее чем трёх прогонов после отброшенного прогрева, на фиксированном
 *    наборе сидов.** Одиночное число не замер: холодный V8 на этой же фикстуре даёт вдвое меньше
 *    прогретого (измерено: 320 тыс. тиков/с против 550–660 тыс.), то есть первый прогон сам по себе
 *    «не проходит порог».
 * 4. **Ниже порога — ненулевой код возврата**: иначе «команда отработала» подменяет собой критерий.
 *
 * Время меряет обёртка, а не ядро: `performance` в `packages/core` запрещён (§17.2), и §17.7 прямо
 * назначает измерителем обёртку — в браузере `apps/game/src/worker`, в Node вот эту команду.
 *
 * Ту же пару имён (`simsPerSec`, `msPerRun`) день 6 кладёт в `stats` сообщения `evolved` (§17.7), и
 * это **не одна и та же величина**: там прогоны фактической длины поколения, и §8.12 запрещает
 * выбирать ступень деградации «по сим/с эталона». Здесь — фикстура дня 2 и только она.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname } from 'node:path';

import type { ContentIndex } from '@antigen/core';
import { simulateWave } from '@antigen/core';

import { BENCH_CREATURES, BENCH_GROUP_SIZE, REFERENCE_WAVE_TICKS, benchLayout, benchWaveSpec } from './fixture';

/** Порог §17.8 в его собственных единицах: 300 симуляций эталонной волны × 1200 тиков (D194). */
export const TICKS_PER_SEC_THRESHOLD = 360_000;

/** Симуляций в одном прогоне замера по умолчанию — столько же сидов в фиксированном наборе. */
export const DEFAULT_RUNS = 64;

/** Прогонов замера после отброшенного прогрева по умолчанию; нечётное число — медиана без усреднения. */
export const DEFAULT_REPEATS = 5;

/** Минимум прогонов замера: «медиана не менее чем трёх прогонов» (D194). */
export const MIN_REPEATS = 3;

/**
 * Начало фиксированного набора сидов: `seeds[i] = BENCH_SEED_BASE + i`.
 *
 * Соседние числа годятся в сиды без раздвижки: `startWave` заводит `rng.sim` через `splitmix32`
 * (§17.3, D174), а он и существует затем, чтобы близкие сиды давали независимые потоки.
 */
export const BENCH_SEED_BASE = 0x5eed_0001;

/**
 * Полоса падения относительного порога CI: за этим допуском к медиане окна команда роняет прогон.
 *
 * Сто процентов — не запас «на всякий случай», а измеренный шум площадки. Двадцать один архивный
 * отчёт `bench-report` из Actions (8–16 сентября, один и тот же контент, четыре разных процессора
 * под именем `ubuntu-latest`) дал `msPerRun` от 0,972 до 2,506 мс — разброс в 2,58 раза на
 * неизменном коде. Бэктест по этим прогонам: при линии-медиане окна допуск 25 % даёт три ложных
 * падения из двадцати, 50 % — три, 75 % — ноль при худшем наблюдавшемся отношении 174 %. Меньше
 * ста процентов на общем раннере поставить нечего: шум съест гейт раньше регрессии.
 */
export const DEFAULT_TOLERANCE_PERCENT = 100;

/** Полоса предупреждения: за этим допуском замер печатается как подозрительный, но не роняет прогон. */
export const DEFAULT_WARN_TOLERANCE_PERCENT = 50;

/**
 * Сколько замеров с `main` держит окно базовой линии.
 *
 * Линия из одного наблюдения — не статистика, а лотерея: мерж PR #10 попал на быструю виртуалку
 * (1,143 мс при медиане площадки 1,479), и следующий же штатный прогон вышел за прежний допуск.
 * Нечётное число — медиана без усреднения, как и у самого замера (D194). Девять мержей в `main` —
 * примерно две недели работы, то есть окно успевает забыть старое железо и не успевает застыть.
 */
export const DEFAULT_BASELINE_WINDOW = 9;

/** Опции замера. Все — про измерение, ни одна не меняет фикстуру: её состав задан D194. */
export interface BenchOptions {
  /** Симуляций в одном прогоне замера (и сидов в наборе). */
  runs?: number;
  /** Прогонов замера после отброшенного прогрева; не меньше `MIN_REPEATS` (D194). */
  repeats?: number;
  /** Начало набора сидов. */
  seed?: number;
  /** Часы обёртки (§17.7). По умолчанию `performance.now`; в тестах — заглушка. */
  now?: () => number;
}

/** Одна волна набора: сид, её длина и её хэш конца волны (D107). */
export interface BenchWave {
  seed: number;
  ticks: number;
  /** `hashWaveEnd`: 16 hex (§17.4, D164). */
  hash: string;
}

/**
 * Итог замера. Первые четыре поля — контракт карточки, остальные существуют потому, что D194
 * требует печатать не только результат, но и то, как он получен.
 */
export interface BenchResult {
  /** Сырые прогоны фикстуры в секунду: `1000 / msPerRun`. Волна фикстуры короче эталонной. */
  simsPerSec: number;
  /** Медиана по прогонам замера, мс на одну симуляцию. */
  msPerRun: number;
  /** Симуляций в одном прогоне замера. */
  runs: number;
  /** Тиков в одной симуляции: длина волны фикстуры (одна и та же на всех сидах набора). */
  ticksPerRun: number;
  /** `simsPerSec × ticksPerRun` — величина, которая сравнивается с порогом (D194). */
  ticksPerSec: number;
  /** То же число в единицах плана: симуляций **эталонной** волны 1200 тиков в секунду. */
  simsPerRefWave: number;
  /** Прогонов замера (прогрев в число не входит). */
  repeats: number;
  /** `msPerRun` каждого прогона замера в порядке прогонов — разброс, а не одно число. */
  msPerRunPasses: number[];
  /** Фиксированный набор сидов. */
  seeds: number[];
  /** Волны набора: доказательство, что все прогоны замера мерили одно и то же. */
  waves: BenchWave[];
}

/** Один прогон замера: сколько времени он занял и что насимулировал. */
interface Pass {
  ms: number;
  ticks: number;
  waves: BenchWave[];
}

/**
 * Прогнать фикстуру `runs` раз и вернуть замер.
 *
 * Прогрев — отдельный прогон, чьё время **отбрасывается** (D194): его единственная задача — довести
 * горячий цикл до оптимизированного кода V8, иначе замер меряет компилятор, а не симуляцию.
 *
 * Хэши волн сверяются между прогонами: одна и та же волна на одном и том же сиде обязана дать один
 * `hashWaveEnd` (§17.9). Расхождение здесь — не медленный код, а сломанный детерминизм, и замер в
 * этом случае бессмыслен, поэтому команда падает, а не печатает число.
 */
export function bench(content: ContentIndex, opts: BenchOptions = {}): BenchResult {
  const runs = opts.runs ?? DEFAULT_RUNS;
  const repeats = opts.repeats ?? DEFAULT_REPEATS;
  const seedBase = opts.seed ?? BENCH_SEED_BASE;
  const now = opts.now ?? ((): number => performance.now());

  if (!Number.isInteger(runs) || runs < 1)
    throw new RangeError(`bench: --runs равен ${String(runs)}, а нужно целое ≥ 1`);
  if (!Number.isInteger(repeats) || repeats < MIN_REPEATS) {
    throw new RangeError(
      `bench: замер — медиана не менее чем ${MIN_REPEATS} прогонов (D194), запрошено ${String(repeats)}`,
    );
  }

  const layout = benchLayout(content);
  const wave = benchWaveSpec(content);
  const seeds: number[] = [];
  for (let i = 0; i < runs; i++) seeds.push(seedBase + i);

  const runPass = (): Pass => {
    const waves: BenchWave[] = [];
    let ticks = 0;
    const started = now();
    for (let i = 0; i < runs; i++) {
      const result = simulateWave(content, layout, wave, seeds[i]);
      ticks += result.ticks;
      waves.push({ seed: seeds[i], ticks: result.ticks, hash: result.hash });
    }
    const ms = now() - started;
    return { ms, ticks, waves };
  };

  // Прогрев: результат нужен только как эталон сверки, время выбрасывается.
  const reference = runPass();
  const msPerRunPasses: number[] = [];
  let ticks = reference.ticks;
  for (let r = 0; r < repeats; r++) {
    const pass = runPass();
    assertSameWaves(reference.waves, pass.waves, r);
    msPerRunPasses.push(pass.ms / runs);
    ticks = pass.ticks;
  }

  const msPerRun = median(msPerRunPasses);
  const simsPerSec = 1000 / msPerRun;
  const ticksPerRun = ticks / runs;
  const ticksPerSec = simsPerSec * ticksPerRun;
  return {
    simsPerSec,
    msPerRun,
    runs,
    ticksPerRun,
    ticksPerSec,
    simsPerRefWave: ticksPerSec / REFERENCE_WAVE_TICKS,
    repeats,
    msPerRunPasses,
    seeds,
    waves: reference.waves,
  };
}

/** Порог D194 в одну строку: приведённые к эталонной волне тики в секунду не ниже 360 000. */
export function meetsThreshold(result: BenchResult): boolean {
  return result.ticksPerSec >= TICKS_PER_SEC_THRESHOLD;
}

/** Медиана: нечётное число прогонов — середина, чётное — среднее двух средних. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Волны прогона обязаны совпасть с эталонными по сиду, длине и хэшу — иначе сломан детерминизм. */
function assertSameWaves(reference: readonly BenchWave[], actual: readonly BenchWave[], pass: number): void {
  for (let i = 0; i < reference.length; i++) {
    if (reference[i].hash !== actual[i].hash || reference[i].ticks !== actual[i].ticks) {
      throw new Error(
        `bench: прогон ${pass + 1} разошёлся с прогревом на сиде ${reference[i].seed}: ` +
          `${reference[i].hash} (${reference[i].ticks} тиков) против ${actual[i].hash} (${actual[i].ticks} тиков)`,
      );
    }
  }
}

// ── Отчёт прогона и базовая линия ────────────────────────────────────────────────────────────────

/**
 * Отчёт прогона — файл в `reports/`, который не коммитится (`.gitignore`).
 *
 * Он же формат базовой линии: `--baseline` читает такой же файл, снятый раньше и на том же раннере.
 * Отсюда `version`: день 8 и день 10 сравнивают свои замеры с днём 2, и молча разъехавшийся формат
 * дал бы сравнение чисел, посчитанных по-разному.
 */
export interface BenchReport {
  version: 1;
  /** Время прогона, ISO 8601. */
  at: string;
  /** Машина замера: абсолютный порог §17.8 назван «на M2», и без модели процессора число не читается. */
  machine: { node: string; platform: string; arch: string; cpu: string };
  /** `contentHash` индекса (D159): другой контент — другая волна и другое число. */
  contentHash: string;
  /** Фикстура замера: она часть измерения (D194) и записывается вместе с числом. */
  fixture: {
    biome: string;
    creatures: number;
    groups: number;
    groupSize: number;
    /** Пауза между группами одного входа, тиков — формула C8 на этой волне. */
    groupPauseTicks: number;
    layout: string;
    towers: string[];
  };
  result: BenchResult;
  threshold: { ticksPerSec: number; referenceWaveTicks: number; passed: boolean; enforced: boolean };
  baseline?: BaselineVerdict;
}

/**
 * Одно наблюдение окна базовой линии.
 *
 * Хранится не только скорость: одно и то же `ubuntu-latest` — это четыре разных процессора (EPYC
 * 7763, EPYC 9V74, Xeon Platinum 8573C, Xeon 6973P-C), и без `cpu` рядом с числом невозможно
 * прочитать, чем окно разбросано. Ключевать окно по модели процессора пробовали и отвергли:
 * внутри одного 7763 разброс всё равно 1,76 раза, а окна по моделям заполнялись бы месяцами.
 */
export interface BaselineSample {
  /** Время прогона, ISO 8601 — поле `at` отчёта. */
  at: string;
  msPerRun: number;
  ticksPerSec: number;
  contentHash: string;
  cpu: string;
  node: string;
}

/**
 * Базовая линия — окно последних замеров с `main`, а не одно наблюдение.
 *
 * Отдельный формат, а не отчёт прогона: `version` здесь своя, потому что отчёт (`BenchReport`,
 * v1) описывает один замер целиком, а линия — ряд, от которого нужна медиана.
 */
export interface BaselineWindow {
  version: 2;
  /** Сколько наблюдений окно держит; лишние вытесняются с головы. */
  window: number;
  /** Наблюдения в порядке снятия, последнее — самое свежее. */
  samples: BaselineSample[];
}

/** Итог сравнения с базовой линией: относительный порог CI. */
export interface BaselineVerdict {
  path: string;
  /** Медиана окна, мс/прогон — то, с чем сравнивается замер. */
  msPerRun: number;
  /** Наблюдений в окне: по одному числу не видно, насколько линия устойчива. */
  samples: number;
  /** Края окна — они и есть измеренный шум площадки. */
  spread: { min: number; max: number };
  /** Полоса предупреждения, процентов. */
  warnTolerancePercent: number;
  /** Полоса падения, процентов. */
  tolerancePercent: number;
  /** `msPerRun` замера в процентах от линии: 100 — та же скорость, 130 — на 30 % медленнее. */
  ratioPercent: number;
  /** Замер вышел за полосу предупреждения. Печатается, но прогон не роняет. */
  warned: boolean;
  passed: boolean;
}

/** Собрать отчёт прогона. Числа не округляются: округление — дело печати, а не файла. */
export function buildReport(
  content: ContentIndex,
  result: BenchResult,
  at: Date,
  enforced: boolean,
  baseline?: BaselineVerdict,
): BenchReport {
  const wave = benchWaveSpec(content);
  const layout = benchLayout(content);
  const first = wave.groups[0];
  const second = wave.groups.length > 2 ? wave.groups[2] : first;
  const report: BenchReport = {
    version: 1,
    at: at.toISOString(),
    machine: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpu: cpus()[0]?.model ?? 'неизвестен',
    },
    contentHash: content.contentHash,
    fixture: {
      biome: layout.biome,
      creatures: BENCH_CREATURES,
      groups: wave.groups.length,
      groupSize: BENCH_GROUP_SIZE,
      groupPauseTicks: second.delayTicks - first.delayTicks,
      layout: 'protoLayout',
      towers: layout.towers.map((t) => t.type),
    },
    result,
    threshold: {
      ticksPerSec: TICKS_PER_SEC_THRESHOLD,
      referenceWaveTicks: REFERENCE_WAVE_TICKS,
      passed: meetsThreshold(result),
      enforced,
    },
  };
  return baseline === undefined ? report : { ...report, baseline };
}

/**
 * Записать отчёт. Каталог создаётся сам: `reports/` в репозитории нет — его содержимое игнорируется.
 *
 * Писатель один на все команды (`bench`, `bots`): второй экземпляр записи завёл бы второе правило,
 * где лежат отчёты. Отступ — параметр: замер `bench` читают глазами, а выборка `bots` — это сотни
 * забегов по 15 волн, и построчный JSON раздул бы её в разы без пользы для страницы, которая его читает.
 *
 * @param path куда писать
 * @param report отчёт
 * @param indent отступ JSON; 0 — одной строкой
 */
export function writeReport(path: string, report: unknown, indent = 2): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(report, null, indent)}\n`, 'utf8');
}

/**
 * Сравнить замер с базовой линией — относительный порог CI.
 *
 * Абсолютное «≥300 симуляций в секунду на M2» остаётся ручной проверкой на машине разработчика
 * (таблица «Умолчания по инструментам»), потому что раннер ubuntu-latest не M2 и общей с ним шкалы
 * не имеет. Перенести абсолютный порог в CI пробовали по тем же архивным отчётам и отвергли: на
 * `ubuntu-latest` он не берётся в пяти прогонах из двадцати одного (24 %) — гейт из него выходит
 * такой же ложный, как прежний относительный. В CI сравнивается своё со своим.
 *
 * Сравнивается `msPerRun`, а не `ticksPerSec`: длина волны фикстуры от машины не зависит, поэтому
 * оба отношения равны, но именно «порог мс/прогон с допуском» назван в §17.8 и в C15.
 *
 * Линия — медиана окна, а не последний замер. Одиночное наблюдение попадает то на быструю
 * виртуалку, то на придушенную, и нормой становится случайное из двух. Полос две: за полосой
 * предупреждения замер печатается как подозрительный, за полосой падения — роняет прогон.
 */
export function compareToBaseline(
  result: BenchResult,
  path: string,
  tolerancePercent: number = DEFAULT_TOLERANCE_PERCENT,
  warnTolerancePercent: number = DEFAULT_WARN_TOLERANCE_PERCENT,
): BaselineVerdict {
  const window = readBaselineWindow(path);
  const values = window.samples.map((s) => s.msPerRun);
  const msPerRun = median(values);
  const ratioPercent = (result.msPerRun / msPerRun) * 100;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    path,
    msPerRun,
    samples: values.length,
    spread: { min: sorted[0], max: sorted[sorted.length - 1] },
    warnTolerancePercent,
    tolerancePercent,
    ratioPercent,
    warned: ratioPercent > 100 + warnTolerancePercent,
    passed: ratioPercent <= 100 + tolerancePercent,
  };
}

/**
 * Прочитать окно базовой линии. Нет файла, не разбирается, пусто — отказ, а не пропуск сравнения.
 *
 * Отчёт формата v1 (одиночный `BenchReport` — то, чем линия была до окна) читается как окно из
 * одного наблюдения. Это не вежливость к старым файлам: линия живёт в кэше Actions, и без миграции
 * первый же прогон после смены формата упал бы, а починка означала бы ручной сброс ключа кэша.
 */
export function readBaselineWindow(path: string): BaselineWindow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (cause) {
    throw new Error(
      `bench: базовая линия ${path} не читается: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
  const window = asWindow(parsed) ?? asLegacyReport(parsed);
  if (window === undefined) {
    throw new Error(
      `bench: в базовой линии ${path} нет ни окна samples[] с положительными msPerRun, ни отчёта v1 с result.msPerRun`,
    );
  }
  return window;
}

/**
 * Дописать замер в окно базовой линии и вернуть новое окно.
 *
 * Зовётся только на `main` (см. job `bench` воркфлоу): замер ветки не должен становиться нормой для
 * следующих PR — это и был верный замысел прежней схемы, ломало её лишь то, что нормой становилось
 * одно-единственное наблюдение.
 *
 * Отсутствующий файл заводит окно с нуля, а присутствующий, но нечитаемый — роняет команду: первое
 * бывает штатно (новый ключ кэша), второе означает, что линию кто-то испортил, и тихо стереть её
 * историю хуже, чем показать ошибку.
 */
export function recordBaseline(
  path: string,
  report: BenchReport,
  window: number = DEFAULT_BASELINE_WINDOW,
): BaselineWindow {
  if (!Number.isInteger(window) || window < 1) {
    throw new RangeError(`bench: --baseline-window равен ${String(window)}, а нужно целое ≥ 1`);
  }
  const samples = existsSync(path) ? readBaselineWindow(path).samples : [];
  samples.push({
    at: report.at,
    msPerRun: report.result.msPerRun,
    ticksPerSec: report.result.ticksPerSec,
    contentHash: report.contentHash,
    cpu: report.machine.cpu,
    node: report.machine.node,
  });
  const updated: BaselineWindow = { version: 2, window, samples: samples.slice(-window) };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
  return updated;
}

/** Разобрать файл как окно v2. Пустое окно — не окно: медианы у него нет. */
function asWindow(parsed: unknown): BaselineWindow | undefined {
  const candidate = parsed as { version?: unknown; window?: unknown; samples?: unknown } | null;
  if (candidate?.version !== 2 || !Array.isArray(candidate.samples) || candidate.samples.length === 0) return undefined;
  const samples: BaselineSample[] = [];
  for (const raw of candidate.samples as readonly unknown[]) {
    const sample = raw as Partial<BaselineSample> | null;
    if (typeof sample?.msPerRun !== 'number' || !Number.isFinite(sample.msPerRun) || sample.msPerRun <= 0) {
      return undefined;
    }
    samples.push({
      at: typeof sample.at === 'string' ? sample.at : '',
      msPerRun: sample.msPerRun,
      ticksPerSec: typeof sample.ticksPerSec === 'number' ? sample.ticksPerSec : 0,
      contentHash: typeof sample.contentHash === 'string' ? sample.contentHash : '',
      cpu: typeof sample.cpu === 'string' ? sample.cpu : 'неизвестен',
      node: typeof sample.node === 'string' ? sample.node : '',
    });
  }
  const size =
    typeof candidate.window === 'number' && candidate.window >= 1 ? candidate.window : DEFAULT_BASELINE_WINDOW;
  return { version: 2, window: size, samples };
}

/** Разобрать файл как отчёт прогона v1 — прежний формат линии. */
function asLegacyReport(parsed: unknown): BaselineWindow | undefined {
  const report = parsed as Partial<BenchReport> | null;
  const msPerRun = report?.result?.msPerRun;
  if (typeof msPerRun !== 'number' || !Number.isFinite(msPerRun) || msPerRun <= 0) return undefined;
  return {
    version: 2,
    window: DEFAULT_BASELINE_WINDOW,
    samples: [
      {
        at: report?.at ?? '',
        msPerRun,
        ticksPerSec: report?.result?.ticksPerSec ?? 0,
        contentHash: report?.contentHash ?? '',
        cpu: report?.machine?.cpu ?? 'неизвестен',
        node: report?.machine?.node ?? '',
      },
    ],
  };
}

// ── Печать ──────────────────────────────────────────────────────────────────────────────────────

/** Число с фиксированной точностью — печать, а не хранение. */
function fixed(value: number, digits: number): string {
  return value.toFixed(digits);
}

/**
 * Строки вывода замера. Четыре поля контракта печатаются всегда (D194), и рядом с ними — то, без
 * чего они не читаются: тики в секунду (единица порога), разброс прогонов и состав фикстуры.
 */
export function renderBench(result: BenchResult, report: BenchReport): string[] {
  const passes = result.msPerRunPasses.map((ms) => fixed(ms, 3)).join(', ');
  return [
    `bench · волна ${report.fixture.creatures} существ × ${report.fixture.groups} групп по ${report.fixture.groupSize}` +
      ` на ${report.fixture.biome}, расстановка ${report.fixture.layout}`,
    `  simsPerSec  ${fixed(result.simsPerSec, 1)}   (сырые прогоны фикстуры в секунду)`,
    `  msPerRun    ${fixed(result.msPerRun, 3)}   (медиана ${result.repeats} прогонов после отброшенного прогрева)`,
    `  runs        ${result.runs}   (симуляций в прогоне, сиды ${result.seeds[0]}…${result.seeds[result.seeds.length - 1]})`,
    `  ticksPerRun ${fixed(result.ticksPerRun, 1)}   (эталон плана — ${REFERENCE_WAVE_TICKS} тиков)`,
    `  ticksPerSec ${fixed(result.ticksPerSec, 0)}   = ${fixed(result.simsPerRefWave, 1)} симуляций эталонной волны в секунду`,
    `  разброс     ${passes} мс/прогон`,
    `  порог       ${TICKS_PER_SEC_THRESHOLD} тиков/с (≥300 × ${REFERENCE_WAVE_TICKS}) — ${
      report.threshold.passed ? 'взят' : 'НЕ взят'
    }${report.threshold.enforced ? '' : ' (абсолютный порог снят флагом --no-absolute)'}`,
    `  машина      ${report.machine.cpu}, ${report.machine.platform}/${report.machine.arch}, node ${report.machine.node}`,
    `  контент     ${report.contentHash}`,
  ];
}

/**
 * Строки вердикта по базовой линии.
 *
 * Печатается и состав окна: вердикт «112 % от линии» ничего не значит без того, из скольких
 * наблюдений линия сложена и как широко они разбросаны.
 */
export function renderBaseline(verdict: BaselineVerdict): string[] {
  const bands = `предупреждение за ${verdict.warnTolerancePercent} %, падение за ${verdict.tolerancePercent} %`;
  const band = verdict.passed
    ? verdict.warned
      ? `ПОДОЗРИТЕЛЬНО, но в допуске (${bands})`
      : `в допуске (${bands})`
    : `ЗА допуском (${bands})`;
  return [
    `  линия       ${fixed(verdict.msPerRun, 3)} мс/прогон — медиана окна из ${verdict.samples}` +
      ` (${fixed(verdict.spread.min, 3)}…${fixed(verdict.spread.max, 3)}), ${verdict.path}`,
    `  отношение   ${fixed(verdict.ratioPercent, 1)} % от линии — ${band}`,
  ];
}
