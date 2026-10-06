/**
 * Сводки выборки для страницы «Лаборатория сложности»: кривые по волнам и разбор волны по условиям.
 *
 * Считается по записям отчёта `antigen.runs` (`RunRecord`) — той же форме, что пишет `sim-cli bots`,
 * поэтому выборка, посчитанная страницей, и выборка, загруженная файлом, сводятся одним кодом.
 * Медиана — та же функция, что у команды (`median` метрик T-0.8.6): страница и CLI не расходятся в
 * одном и том же числе.
 */

import { GENE } from '@antigen/core';

import type { RunRecord } from './runner';
import { median } from './runner';

/** Квантиль выборки линейной интерполяцией; при `p = 0.5` совпадает с `median`. */
export function quantile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

/** Сводка одной волны выборки. */
export interface WaveStats {
  wave: number;
  runs: number;
  leak: { p10: number; p25: number; p50: number; p75: number; p90: number };
  /** Доля забегов, где ядро пало именно на этой волне. */
  lethalShare: number;
  /** Доля забегов, погибших на этой волне или раньше (`defeat_wave ≤ w`). */
  deadShare: number;
  atpStart: number;
  ttk: number;
  towers: number;
  hMedian: number | null;
  anomalies: number;
  fallback: number;
}

/**
 * Сводки по волнам: квантили утечки, доли гибели, медианы АТФ, времени до убийства и числа башен.
 *
 * @param runs записи выборки
 */
export function waveStats(runs: readonly RunRecord[]): WaveStats[] {
  const waves = runs.length === 0 ? 0 : Math.min(...runs.map((run) => run.waves.length));
  const out: WaveStats[] = [];
  for (let i = 0; i < waves; i++) {
    const rows = runs.map((run) => run.waves[i]);
    const leaks = rows.map((row) => row.leakPermille);
    const kills = rows.map((row) => row.ttkTicks).filter((ttk) => ttk >= 0);
    const entropies = rows.map((row) => row.entropyPermille).filter((h): h is number => h !== null);
    const wave = i + 1;
    out.push({
      wave,
      runs: rows.length,
      leak: {
        p10: quantile(leaks, 0.1),
        p25: quantile(leaks, 0.25),
        p50: median(leaks),
        p75: quantile(leaks, 0.75),
        p90: quantile(leaks, 0.9),
      },
      lethalShare: rows.filter((row) => row.defeated).length / rows.length,
      deadShare: runs.filter((run) => run.defeat_wave >= 0 && run.defeat_wave <= wave).length / runs.length,
      atpStart: median(rows.map((row) => row.atpStart)),
      ttk: kills.length === 0 ? Number.NaN : median(kills),
      towers: median(rows.map((row) => Object.values(row.towers).reduce((a, b) => a + b, 0))),
      hMedian: entropies.length === 0 ? null : median(entropies),
      anomalies: rows.reduce((sum, row) => sum + row.anomalies, 0),
      fallback: rows.filter((row) => row.fallback).length,
    });
  }
  return out;
}

/** Признак разбора волны: имя и значение у забега на этой волне. */
interface Feature {
  name: string;
  value: (run: RunRecord, index: number) => number;
}

/** Гены фазы 0, которые видны в составе волны (§7.3, C5). */
const VISIBLE_GENES = [
  'speed',
  'hp',
  'resist_kinetic',
  'resist_oxidative',
  'resist_enzymatic',
  'group_size',
  'path_preference',
  'choke_pause',
] as const;

/** Типы башен прототипа в порядке магазина. */
const TOWERS = ['tower:macrophage', 'tower:neutrophil', 'tower:complement', 'tower:mast_cell'] as const;

function features(): Feature[] {
  const list: Feature[] = [];
  for (const tower of TOWERS) {
    list.push({ name: `башен ${tower.slice('tower:'.length)}`, value: (run, i) => run.waves[i].towers[tower] ?? 0 });
  }
  list.push({ name: 'АТФ на начало фазы', value: (run, i) => run.waves[i].atpStart });
  list.push({ name: 'существ в волне', value: (run, i) => run.waves[i].creatures });
  for (const gene of VISIBLE_GENES) {
    list.push({ name: `средний ген ${gene}`, value: (run, i) => run.waves[i].meanGenome[GENE[gene]] });
  }
  for (const gene of VISIBLE_GENES) {
    list.push({
      name: `карт про ${gene}`,
      value: (run, i) => run.waves[i].cards.filter((card) => card.gene === `gene:${gene}`).length,
    });
  }
  return list;
}

/** Строка разбора: признак у тяжёлой и у лёгкой четверти забегов. */
export interface ConditionRow {
  name: string;
  heavy: number;
  light: number;
  /** Разница, нормированная на размах признака по всей выборке: 0…1 по модулю. */
  weight: number;
}

/**
 * «При каких условиях» волна тяжела: средние признаков у четверти забегов с наибольшей утечкой этой
 * волны против четверти с наименьшей, по убыванию нормированной разницы.
 *
 * Это корреляция по выборке бота, а не причина и не вывод об игроках: просадку, найденную ботом,
 * проблемой игроков называет только плейтест.
 *
 * @param runs записи выборки
 * @param wave номер волны
 */
export function waveConditions(runs: readonly RunRecord[], wave: number): ConditionRow[] {
  const index = wave - 1;
  const sorted = [...runs].sort((a, b) => b.waves[index].leakPermille - a.waves[index].leakPermille);
  const quarter = Math.max(1, Math.floor(sorted.length / 4));
  const heavy = sorted.slice(0, quarter);
  const light = sorted.slice(-quarter);
  const mean = (group: readonly RunRecord[], f: Feature): number =>
    group.reduce((sum, run) => sum + f.value(run, index), 0) / group.length;
  return features()
    .map((f) => {
      const all = runs.map((run) => f.value(run, index));
      const span = Math.max(...all) - Math.min(...all);
      const h = mean(heavy, f);
      const l = mean(light, f);
      return { name: f.name, heavy: h, light: l, weight: span === 0 ? 0 : (h - l) / span };
    })
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight));
}
