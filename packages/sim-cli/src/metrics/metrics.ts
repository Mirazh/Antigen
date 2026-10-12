/**
 * Метрики автономных забегов (T-0.8.6, GDD §18.2): чем раннер ботов и команда `sim-cli bots`
 * измеряют забег — по волне и по забегу целиком.
 *
 * Здесь — пять имён карточки: `leakPermille`, `entropyPerWave`, `ttkTicks`, `fallbackRate`,
 * `anomalies`. Раннер (`bots/index.ts`) зовёт их на каждой волне, команда — на сводке выборки, и
 * второй формулы ни у того, ни у другого нет: одна величина, посчитанная в двух местах, расходится
 * первой.
 *
 * **Без `node:*`.** Тот же модуль считает отчёт и в Node (`sim-cli bots`), и в Worker страницы
 * сложности (`docs/research/difficulty-review.md`, 7.2): страница не должна заводить своих копий
 * формул §18.2.
 *
 * **Чисел игры здесь нет** (§18.5): единственная константа — промилле, единица измерения (§17.2).
 */

import type { BiomeData, GroupTelemetry, Layout, WaveResult } from '@antigen/core';
import {
  EVENT_STRIDE,
  EventType,
  applyLayout,
  leakPermille as coreLeakPermille,
  makeGrid,
  walkable,
} from '@antigen/core';

import type { BotRunResult } from '../bots/index';

/** Доли — в промилле (§17.2). */
export const PERMILLE = 1000;

/**
 * `leak_permille[w]` — утечка ОДНОЙ волны (§12.5, §18.2): `leakedBiomass × 1000 / spawnedBiomass`,
 * целочисленно (§17.2).
 *
 * По волне, а не накоплением: критерий дня — утечка 15-й волны (D133), и накопленная за забег величина
 * подменила бы его средним по всем волнам. Знаменатель — выпущенная биомасса, а не бюджет волны.
 * Волна, не выпустившая никого, даёт ноль. Формула — одна, ядровая: это ровно `leakPermille` ядра, которым оно
 * пишет поле утечки в событие `WAVE_END` (`finishWave`) и по которому правило D132 решает, плоха ли волна
 * (D335); совпадение с событием держит тест `metrics.test.ts`.
 *
 * @param result итог волны
 */
export function leakPermille(result: Pick<WaveResult, 'leakedBiomass' | 'spawnedBiomass'>): number {
  return coreLeakPermille(result.leakedBiomass, result.spawnedBiomass);
}

/** Поля записи журнала событий (§17.5): тик, тип, субъект. */
const EVENT_TICK = 0,
  EVENT_TYPE = 1,
  EVENT_SUBJECT = 2;

/**
 * `ttk_ticks[w]` — медиана тиков жизни убитого существа (§18.2): от записи `SPAWN` до записи `DEATH`
 * того же id (§17.5). Утёкшие и выжившие в выборку не входят — они не убиты.
 *
 * Медиана чётной выборки — среднее двух средних, усечённое до целого тика. `−1` — убитых в волне не
 * было: ноль был бы временем жизни, которого не было.
 *
 * @param events журнал волны, записи по `EVENT_STRIDE` слов (`WaveResult.events`)
 */
export function ttkTicks(events: Int32Array): number {
  const born = new Map<number, number>();
  const lifetimes: number[] = [];
  for (let at = 0; at + EVENT_STRIDE <= events.length; at += EVENT_STRIDE) {
    const type = events[at + EVENT_TYPE];
    const id = events[at + EVENT_SUBJECT];
    if (type === EventType.SPAWN) {
      born.set(id, events[at + EVENT_TICK]);
    } else if (type === EventType.DEATH) {
      const spawnedAt = born.get(id);
      if (spawnedAt !== undefined) lifetimes.push(events[at + EVENT_TICK] - spawnedAt);
    }
  }
  if (lifetimes.length === 0) return -1;
  lifetimes.sort((a, b) => a - b);
  const mid = lifetimes.length >> 1;
  return lifetimes.length % 2 === 1 ? lifetimes[mid] : Math.trunc((lifetimes[mid - 1] + lifetimes[mid]) / 2);
}

/**
 * `H[w]` забега — кластерная энтропия по волнам (§18.2), в промилле битов.
 *
 * `null` у волны — поколения после неё не было: после последней волны забег кончается (у автомата —
 * `victory`), а при отказе конвейера (§17.7) разметки ниш нет вовсе.
 *
 * @param run забег бота
 */
export function entropyPerWave(run: Pick<BotRunResult, 'waves'>): (number | null)[] {
  return run.waves.map((wave) => wave.entropyPermille);
}

/**
 * `fallback_rate` забега — доля волн с `WaveSpec.fallback = true` (§18.2), в промилле.
 *
 * @param run забег бота
 */
export function fallbackRate(run: Pick<BotRunResult, 'waves'>): number {
  if (run.waves.length === 0) return 0;
  let fallback = 0;
  for (const wave of run.waves) if (wave.fallback) fallback++;
  return Math.trunc((fallback * PERMILLE) / run.waves.length);
}

/**
 * Детекторы аномалий §8.15, которые видны в итоге волны, — подмножество, а не весь перечень.
 *
 * Сам детектор — `isAnomaly` ядра, задача T-0.9.1 (день 9): там шесть детекторов, часть из них
 * взводится в тике (`WaveResult.anomalyFlags`), и счётчик «три раза за забег» ведёт fallback. До неё
 * метрика `anomalies` §18.2 считает только то, что честно восстанавливается из `WaveResult`:
 *
 * - `full_leak_no_tower_damage` — «утечка 100 % при нулевом уроне башен»: вся выпущенная биомасса
 *   утекла, а башни не нанесли ни единицы урона (тем же правилом T-0.9.1 ловит расстановку без башен);
 * - `creature_in_blocked_cell` — «существо в непроходимой клетке», но только в моменты смерти и утечки:
 *   тепловые карты `deathHeat` и `leakHeat` пишут клетку существа ровно тогда, а обход стены между
 *   ними из итога волны не виден;
 * - `int_overflow` — «переполнение Int32» и NaN (§18.2): счётчик итога волны — не целое Int32;
 * - `no_progress` — «нет прогресса»: счётчик `stuck` телеметрии ядра. Его взводит T-0.9.1, до неё он
 *   всегда ноль — поле читается уже сейчас, чтобы метрика ожила без правки этого файла.
 *
 * «Длина пути < 3 клеток» и «сумма слагаемых до штрафа > 10000» из итога боевой волны не видны вовсе:
 * первая — свойство поля класса, вторая — оценки (`scoreFitness`), а не боя.
 */
export type AnomalyKind = 'full_leak_no_tower_damage' | 'creature_in_blocked_cell' | 'int_overflow' | 'no_progress';

/** Наибольшее и наименьшее Int32 — границы детектора переполнения (§17.2). */
const INT32_MAX = 0x7fffffff,
  INT32_MIN = -0x80000000;

/** Счётчики итога волны, которые обязаны быть целыми Int32. */
const INTEGER_FIELDS = [
  'ticks',
  'leakedBiomass',
  'killedBiomass',
  'spawnedBiomass',
  'coreDamage',
  'killed',
  'leaked',
  'survived',
] as const satisfies readonly (keyof WaveResult)[];

/**
 * Аномалии волны — виды, сработавшие на её итоге, в порядке объявления `AnomalyKind`. Пустой массив —
 * аномалий нет; число аномалий волны — его длина.
 *
 * @param result итог волны
 * @param layout расстановка, против которой волна шла: непроходимость клетки считается с башнями
 * @param biome биом волны
 */
export function anomalies(result: WaveResult, layout: Layout, biome: BiomeData): AnomalyKind[] {
  const found: AnomalyKind[] = [];
  if (result.spawnedBiomass > 0 && result.leakedBiomass >= result.spawnedBiomass && towerDamage(result.total) === 0) {
    found.push('full_leak_no_tower_damage');
  }
  if (inBlockedCell(result, layout, biome)) found.push('creature_in_blocked_cell');
  if (INTEGER_FIELDS.some((field) => !isInt32(result[field]))) found.push('int_overflow');
  if (result.total.stuck > 0) found.push('no_progress');
  return found;
}

/** Урон, нанесённый башнями за волну: сумма `damageByTower` по всем группам. */
function towerDamage(total: GroupTelemetry): number {
  let sum = 0;
  for (let i = 0; i < total.damageByTower.length; i++) sum += total.damageByTower[i];
  return sum;
}

/** Смерть или утечка в клетке, через которую не ходит никто: стенка, башня, барьер (§5.2). */
function inBlockedCell(result: WaveResult, layout: Layout, biome: BiomeData): boolean {
  const grid = makeGrid(biome);
  applyLayout(grid, layout);
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if ((result.deathHeat[cell] > 0 || result.leakHeat[cell] > 0) && !walkable(grid, cell)) return true;
  }
  return false;
}

function isInt32(value: number): boolean {
  return Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
}

/**
 * Медиана выборки: нечётная — середина, чётная — среднее двух средних (как у `bench`).
 *
 * Здесь, а не у команды: медиану `leak_permille[15]` (D133) печатает CLI, а страница сложности
 * рисует ту же медиану по волнам — одна функция на обоих.
 *
 * @param values выборка; пустая — `NaN`, потому что медианы у неё нет
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
