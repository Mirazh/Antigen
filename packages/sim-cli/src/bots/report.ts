/**
 * Отчёт выборки забегов — схема `antigen.runs` версии 1 (T-0.8.6; ответ владельца (д) от 2026-10-03:
 * схема сразу общая с телеметрией живых забегов T-0.11.7).
 *
 * **Общая часть.** Запись забега несёт поля телеметрии §17.10 под их именами дословно: `seed`,
 * `difficulty`, `biome`, `wavesReached`, `leakPerWave`, `generationReached`, `H_perWave`,
 * `actionsByType`, `cardsShown`, `fallbackTriggered`. Страница сложности читает их одинаково у бота и
 * у человека — когда появится выгрузка T-0.11.7, её записи лягут в тот же график без перевода.
 * `contentHash` стоит в шапке отчёта, а не в каждой записи: выборка бота идёт на одном контенте.
 *
 * **Часть бота.** `defeat_wave` (D196, −1 у выжившего), `step_down_wave` (правило D132, D335: волна,
 * после которой бюджет мутаций понижен на ступень, 0 — не понижен), `fallback_rate` и `anomalies`
 * (§18.2), `ttkPerWave`, отказы конвейера и волны целиком (`BotWave`, в том числе `softPressure` —
 * включены ли мягкие меры §8.10 в поколении после волны, D336): то, чего у живого забега нет или что
 * ему не нужно. Поля ступени и мер добавлены в версию 1 без смены версии: читатель отчёта, снятого
 * до T-0.8.1 или T-0.8.3, видит их отсутствие как «ступень не наступала» и «меры не включались».
 *
 * **Без `node:*`**: отчёт собирает и команда `bots`, и страница сложности; файл пишет только команда.
 */

import type { ContentIndex, DifficultyId } from '@antigen/core';

import { PERMILLE, entropyPerWave, fallbackRate, median } from '../metrics/metrics';

import type { BotRunResult, BotWave } from './index';

/** Имя схемы и её версия — по ним страница узнаёт файл. */
export const RUNS_SCHEMA = 'antigen.runs';
export const RUNS_SCHEMA_VERSION = 1;

/** Состояние рабочего дерева, на котором снят отчёт: число без коммита не воспроизводится. */
export interface GitState {
  sha: string;
  /** Есть незакоммиченные правки — отчёт снят не с `sha`, а с него плюс правки. */
  dirty: boolean;
}

/** Условия выборки: всё, от чего зависит число, кроме контента и кода. */
export interface RunsConditions {
  bot: string;
  difficulty: DifficultyId;
  biome: string;
  waves: number;
  runs: number;
  /** Мастер-сид выборки, 8 hex (u32). */
  masterSeed: string;
  /** Цель утечки последней волны сложности (`tuning.difficulty[...].leakTargetPermille`, §12.3). */
  leakTargetPermille: number;
  /**
   * Накладка на `tuning.json`, на которой снята выборка: имя профиля и изменённые ключи. `null` —
   * ручки контента как есть (у команды `bots` — всегда). Ключи накладки входят и в `contentHash`.
   */
  profile: { name: string; values: Record<string, number | boolean> } | null;
}

/** Сводка выборки — то, что команда печатает в stdout. */
export interface RunsSummary {
  /** Волна, по которой считается медиана: последняя сыгранная (15 = `run.waves`, D133). */
  leakWave: number;
  /** Медиана `leak_permille[leakWave]` по ВСЕЙ выборке, включая погибшие забеги (D133, D196). */
  medianLeakPermille: number;
  /** Медиана минус цель: плюс — игра тяжелее цели. */
  deltaPermille: number;
  /** Медиана утечки по каждой волне — кривая выборки. */
  medianLeakByWave: number[];
  /** `defeated_runs` (D196). */
  defeatedRuns: number;
  /** Волны гибели погибших забегов, по возрастанию. */
  defeatWaves: number[];
  /** Забегов, где наступила ступень правила D132 (D335): рядом с `defeated_runs`, потому что выборка без неё мерит смесь двух игр. */
  stepDownRuns: number;
  /** Волны, после которых наступила ступень, по возрастанию (с повторами, как `defeatWaves`). */
  stepDownWaves: number[];
  /** Забегов, где мягкие меры разнообразия (§8.10, D336) включались хотя бы в одном поколении. */
  softPressureRuns: number;
  /** Волны, после которых меры включились впервые, по одной на забег, по возрастанию (с повторами). */
  softPressureWaves: number[];
  /** Доля запасных волн по всем волнам выборки, промилле. */
  fallbackRatePermille: number;
  anomalies: number;
  pipelineErrors: number;
}

/** Запись забега: поля §17.10 дословно, затем поля бота. */
export interface RunRecord {
  /** Сид забега, 8 hex (u32) — тот же, что параметр `?seed=` игры. */
  seed: string;
  difficulty: DifficultyId;
  biome: string;
  wavesReached: number;
  leakPerWave: number[];
  generationReached: number;
  H_perWave: (number | null)[];
  actionsByType: Record<string, number>;
  /** Сколько раз карта называла ген: ключ — `id` гена. */
  cardsShown: Record<string, number>;
  fallbackTriggered: boolean;

  defeat_wave: number;
  /** Волна ступени D132; `0` — не наступала. Нет в отчётах, снятых до T-0.8.1. */
  step_down_wave?: number;
  fallback_rate: number;
  anomalies: number;
  ttkPerWave: number[];
  pipelineErrors: number;
  waves: BotWave[];
}

/** Отчёт целиком. */
export interface RunsReport {
  schema: typeof RUNS_SCHEMA;
  version: typeof RUNS_SCHEMA_VERSION;
  /** Откуда записи: `bots` — раннер ботов; телеметрия T-0.11.7 придёт как `telemetry`. */
  source: 'bots';
  /** Время снятия, ISO 8601. */
  at: string;
  git: GitState | null;
  contentHash: string;
  conditions: RunsConditions;
  summary: RunsSummary;
  /** Время прогона — свойство машины, а не игры; в сравнение выборок не входит. */
  timing: { msTotal: number; msPerRun: number };
  runs: RunRecord[];
}

/**
 * Сид в hex: 8 цифр без знака — так его печатает и принимает игра (`?seed=`).
 *
 * @param seed сид, Int32 или u32
 */
export function seedHex(seed: number): string {
  return (seed >>> 0).toString(16).padStart(8, '0');
}

/**
 * Запись забега бота в общей форме.
 *
 * @param run забег бота
 */
export function runRecord(run: BotRunResult): RunRecord {
  const cardsShown: Record<string, number> = {};
  let builds = 0;
  for (const wave of run.waves) {
    builds += wave.built.length;
    for (const card of wave.cards) cardsShown[card.gene] = (cardsShown[card.gene] ?? 0) + 1;
  }
  return {
    seed: seedHex(run.seed),
    difficulty: run.difficulty,
    biome: run.biome,
    wavesReached: run.waves.length,
    leakPerWave: run.waves.map((wave) => wave.leakPermille),
    generationReached: run.generationReached,
    H_perWave: entropyPerWave(run),
    actionsByType: builds > 0 ? { build: builds } : {},
    cardsShown,
    fallbackTriggered: run.waves.some((wave) => wave.fallback),

    defeat_wave: run.defeatWave,
    step_down_wave: run.stepDownWave,
    fallback_rate: fallbackRate(run),
    anomalies: anomaliesTotal(run),
    ttkPerWave: run.waves.map((wave) => wave.ttkTicks),
    pipelineErrors: run.pipelineErrors,
    waves: run.waves,
  };
}

/**
 * Сводка выборки: медиана утечки последней волны рядом с `defeated_runs` и волнами гибели (D196).
 *
 * Считается по записям отчёта, а не по забегам раннера: так одной функцией сводятся и выборка
 * команды, и выборка страницы, и отчёт, загруженный файлом.
 *
 * @param runs записи забегов выборки
 * @param leakTargetPermille цель утечки сложности
 */
export function summarize(runs: readonly RunRecord[], leakTargetPermille: number): RunsSummary {
  const waves = runs.length === 0 ? 0 : Math.min(...runs.map((run) => run.waves.length));
  const medianLeakByWave: number[] = [];
  for (let w = 0; w < waves; w++) medianLeakByWave.push(median(runs.map((run) => run.waves[w].leakPermille)));
  const medianLeakPermille = waves === 0 ? Number.NaN : medianLeakByWave[waves - 1];

  let fallbackWaves = 0;
  let allWaves = 0;
  let anomalies = 0;
  let pipelineErrors = 0;
  const defeatWaves: number[] = [];
  const stepDownWaves: number[] = [];
  const softPressureWaves: number[] = [];
  for (const run of runs) {
    if (run.defeat_wave >= 0) defeatWaves.push(run.defeat_wave);
    // Отчёт, снятый до T-0.8.1, поля не несёт: для него ступень не наступала.
    const stepped = run.step_down_wave ?? 0;
    if (stepped > 0) stepDownWaves.push(stepped);
    // Отчёт, снятый до T-0.8.3, флага мер не несёт (`undefined`), и `null` — поколения не было: ни то
    // ни другое включением не считается.
    const firstSoft = run.waves.findIndex((wave) => wave.softPressure === true);
    if (firstSoft >= 0) softPressureWaves.push(firstSoft + 1);
    for (const wave of run.waves) if (wave.fallback) fallbackWaves++;
    allWaves += run.waves.length;
    anomalies += run.anomalies;
    pipelineErrors += run.pipelineErrors;
  }
  defeatWaves.sort((a, b) => a - b);
  stepDownWaves.sort((a, b) => a - b);
  softPressureWaves.sort((a, b) => a - b);
  return {
    leakWave: waves,
    medianLeakPermille,
    deltaPermille: medianLeakPermille - leakTargetPermille,
    medianLeakByWave,
    defeatedRuns: defeatWaves.length,
    defeatWaves,
    stepDownRuns: stepDownWaves.length,
    stepDownWaves,
    softPressureRuns: softPressureWaves.length,
    softPressureWaves,
    fallbackRatePermille: allWaves === 0 ? 0 : Math.trunc((fallbackWaves * PERMILLE) / allWaves),
    anomalies,
    pipelineErrors,
  };
}

/** Аномалий за забег — сумма по волнам. */
function anomaliesTotal(run: BotRunResult): number {
  let total = 0;
  for (const wave of run.waves) total += wave.anomalies;
  return total;
}

/** Входы отчёта, которые знает только вызывающий: часы, git, условия, время прогона. */
export interface RunsReportInput {
  at: Date;
  git: GitState | null;
  conditions: RunsConditions;
  timing: { msTotal: number; msPerRun: number };
}

/**
 * Отчёт выборки целиком.
 *
 * @param content контент выборки
 * @param runs забеги
 * @param input часы, git, условия и время прогона
 */
export function buildRunsReport(
  content: ContentIndex,
  runs: readonly BotRunResult[],
  input: RunsReportInput,
): RunsReport {
  const records = runs.map(runRecord);
  return {
    schema: RUNS_SCHEMA,
    version: RUNS_SCHEMA_VERSION,
    source: 'bots',
    at: input.at.toISOString(),
    git: input.git,
    contentHash: content.contentHash,
    conditions: input.conditions,
    summary: summarize(records, input.conditions.leakTargetPermille),
    timing: input.timing,
    runs: records,
  };
}
