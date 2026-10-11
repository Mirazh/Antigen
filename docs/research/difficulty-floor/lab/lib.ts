/**
 * Исследовательский стенд «пол утечки» (вне репозитория: файл живёт в рабочей копии scratchpad).
 *
 * Здесь — только то, чего нет в `sim-cli`: накладка параметров на контент без правки файлов дерева и
 * статистика выборок (медиана, интервалы, парные разности). Игровых правил этот файл не меняет.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { ContentIndex, RawContentFiles } from '@antigen/core';
import { loadContent } from '@antigen/core';

const require_ = createRequire(import.meta.url);

/** Накладка: по файлу контента — пути через точку (`difficulty.carrier.niches`) и значения. */
export interface Overlay {
  tuning?: Record<string, number | boolean | number[]>;
  towers?: Record<string, number | boolean>;
  genes?: Record<string, number | boolean>;
  biomes?: Record<string, number | boolean | string[]>;
}

function rawFiles(): RawContentFiles {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(require_.resolve(`@antigen/content/data/${name}.json`), 'utf8'));
  return {
    biomes: read('biomes'),
    towers: read('towers'),
    genes: read('genes'),
    tuning: read('tuning'),
  } as RawContentFiles;
}

function setPath(root: unknown, dotted: string, value: unknown): void {
  const parts = dotted.split('.');
  let node = root as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i++) {
    const next = node[parts[i]];
    if (next === null || typeof next !== 'object') throw new Error(`накладка: пути ${dotted} нет (на «${parts[i]}»)`);
    node = next as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1];
  if (!(leaf in node)) throw new Error(`накладка: пути ${dotted} нет (лист «${leaf}»)`);
  node[leaf] = value;
}

/** Контент с накладкой: исходные файлы не правятся. */
export function contentWith(overlay: Overlay = {}): ContentIndex {
  const files = rawFiles() as unknown as Record<string, unknown>;
  for (const file of ['tuning', 'towers', 'genes', 'biomes'] as const) {
    const patch = overlay[file];
    if (patch === undefined) continue;
    for (const [path, value] of Object.entries(patch)) setPath(files[file], path, value);
  }
  return loadContent(files as unknown as RawContentFiles);
}

// ── Статистика ──────────────────────────────────────────────────────────────────────────────────

/** Медиана: чётная выборка — среднее двух средних (как у `sim-cli`). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Квантиль с линейной интерполяцией (тип 7). */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function mean(values: readonly number[]): number {
  return values.length === 0 ? Number.NaN : values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Доверительный интервал медианы без допущений о распределении: ранги порядковых статистик по
 * нормальному приближению биномиального (n, 1/2). Для n = 100 и 95 %: ранги 40 и 61.
 */
export function medianCI(values: readonly number[], z = 1.96): [number, number] {
  const n = values.length;
  if (n === 0) return [Number.NaN, Number.NaN];
  const sorted = [...values].sort((a, b) => a - b);
  const lo = Math.max(1, Math.floor((n - z * Math.sqrt(n)) / 2));
  const hi = Math.min(n, Math.ceil(1 + (n + z * Math.sqrt(n)) / 2));
  return [sorted[lo - 1], sorted[hi - 1]];
}

/** Детерминированный генератор для бутстрепа (mulberry32). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Бутстреп-интервал медианы (перцентильный), B повторов. */
export function bootMedianCI(values: readonly number[], B = 2000, alpha = 0.05, seed = 12345): [number, number] {
  const rnd = prng(seed);
  const n = values.length;
  const meds: number[] = [];
  for (let b = 0; b < B; b++) {
    const sample: number[] = new Array(n);
    for (let i = 0; i < n; i++) sample[i] = values[Math.floor(rnd() * n)];
    meds.push(median(sample));
  }
  meds.sort((a, b) => a - b);
  return [meds[Math.floor((alpha / 2) * B)], meds[Math.min(B - 1, Math.floor((1 - alpha / 2) * B))]];
}

/** Парная разность медиан: медиана(a) − медиана(b) и бутстреп-интервал по ПАРАМ (общие сиды). */
export function pairedMedianDiff(
  a: readonly number[],
  b: readonly number[],
  B = 2000,
  seed = 777,
): { diff: number; lo: number; hi: number } {
  if (a.length !== b.length) throw new Error('pairedMedianDiff: выборки разной длины');
  const rnd = prng(seed);
  const n = a.length;
  const diffs: number[] = [];
  for (let k = 0; k < B; k++) {
    const sa: number[] = new Array(n);
    const sb: number[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const j = Math.floor(rnd() * n);
      sa[i] = a[j];
      sb[i] = b[j];
    }
    diffs.push(median(sa) - median(sb));
  }
  diffs.sort((x, y) => x - y);
  return { diff: median(a) - median(b), lo: diffs[Math.floor(0.025 * B)], hi: diffs[Math.min(B - 1, Math.floor(0.975 * B))] };
}
