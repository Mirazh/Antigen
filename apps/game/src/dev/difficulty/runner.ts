/**
 * Стык страницы «Лаборатория сложности» с раннером ботов `sim-cli` (T-0.8.4–T-0.8.6) — одним местом.
 *
 * Страница не заводит своего раннера, бота и метрик: забег в её Worker — тот же `runBotRun`, что у
 * команды `sim-cli bots`, отчёт — та же схема `antigen.runs`. Эти модули не импортируют `node:*`
 * (держит тест `bot-run.test.ts`), поэтому идут в браузер как есть.
 *
 * Импорт — относительным путём в исходники пакета, а не зависимостью воркспейса: страница существует
 * только на сервере разработки и в сборку не входит, а зависимость `@antigen/game` от `sim-cli`
 * затянула бы инструмент в манифест игры. Путь живёт в этом файле и больше нигде.
 */

export type { BotRunResult, BotWave } from '../../../../../packages/sim-cli/src/bots/index';
export { runBotRun, runSeeds } from '../../../../../packages/sim-cli/src/bots/index';
export { denseBot } from '../../../../../packages/sim-cli/src/bots/dense';
export type { RunRecord, RunsReport } from '../../../../../packages/sim-cli/src/bots/report';
export {
  RUNS_SCHEMA,
  RUNS_SCHEMA_VERSION,
  runRecord,
  seedHex,
  summarize,
} from '../../../../../packages/sim-cli/src/bots/report';
export { median } from '../../../../../packages/sim-cli/src/metrics/metrics';
