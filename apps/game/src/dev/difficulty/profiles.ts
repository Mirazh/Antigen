/**
 * Профили сложности страницы «Лаборатория сложности»: накладка на `tuning.json` поверх одной из трёх
 * сложностей (ответы владельца (б) и (в) от 2026-10-03).
 *
 * Профиль — эксперимент, а не новая сложность: он меняет только рычаги реестра (`levers.ts`) и
 * только в пределах канона; итог эксперимента — предложение правки существующей сложности через
 * решение D и PR. Три базовых профиля — сложности как они есть, их не правят, а клонируют.
 *
 * Хранятся профили в `localStorage` этой страницы: это удобство одного разработчика, а не данные
 * игры. Хранилище может быть недоступно (приватное окно, запрет данных сайта) — тогда страница
 * работает с базовыми профилями и экспортом файлом.
 */

import type { DifficultyId, TuningJson } from '@antigen/core';

import type { Lever } from './levers';
import { FITNESS_WEIGHT_PATHS, FITNESS_WEIGHT_SUM, LEVERS, leverKey, readPath, writePaths } from './levers';

export const DIFFICULTIES: readonly DifficultyId[] = ['carrier', 'outbreak', 'pandemic'];

export const DIFFICULTY_LABEL: Readonly<Record<DifficultyId, string>> = {
  carrier: 'Носитель',
  outbreak: 'Вспышка',
  pandemic: 'Пандемия',
};

/** Профиль: база и изменённые рычаги. */
export interface Profile {
  id: string;
  name: string;
  base: DifficultyId;
  /** Значения по путям `tuning.json` с подставленной сложностью; только ключи реестра. */
  values: Record<string, number | boolean>;
  /** Обоснование эксперимента — уходит в черновик решения D. */
  note: string;
  /** Базовый профиль — сама сложность, без правок; его не правят. */
  builtin: boolean;
}

/** Три базовых профиля — сложности как есть. */
export function builtinProfiles(): Profile[] {
  return DIFFICULTIES.map((base) => ({
    id: `base:${base}`,
    name: DIFFICULTY_LABEL[base],
    base,
    values: {},
    note: '',
    builtin: true,
  }));
}

/** Рычаги профиля с путями под его сложность. */
export function leversOf(profile: Pick<Profile, 'base'>): { lever: Lever; key: string }[] {
  return LEVERS.map((lever) => ({ lever, key: leverKey(lever, profile.base) }));
}

/** Нарушение профиля: ключ и текст. */
export interface ProfileIssue {
  key: string;
  message: string;
  /** `error` не даёт гнать профиль; `experiment` — рычаг без предела канона, только пометка. */
  level: 'error' | 'experiment';
}

/**
 * Проверка профиля против реестра: чужой ключ, тип, предел канона, сумма весов приспособленности.
 *
 * Чужой ключ — ошибка, а не пропуск: так в профиль не протащить ни мёртвый рычаг, ни скрытый
 * множитель врага (P-C), даже импортом файла.
 *
 * @param profile профиль
 * @param base ручки базы
 */
export function validateProfile(profile: Profile, base: TuningJson): ProfileIssue[] {
  const issues: ProfileIssue[] = [];
  const known = new Map(leversOf(profile).map(({ lever, key }) => [key, lever]));
  for (const [key, value] of Object.entries(profile.values)) {
    const lever = known.get(key);
    if (lever === undefined) {
      issues.push({ key, message: 'ключа нет в реестре рычагов: страница его не меняет', level: 'error' });
      continue;
    }
    if (lever.kind === 'bool') {
      if (typeof value !== 'boolean') issues.push({ key, message: 'ждёт да или нет', level: 'error' });
      continue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      issues.push({ key, message: 'ждёт целое число', level: 'error' });
      continue;
    }
    if (lever.range !== undefined && (value < lever.range.min || value > lever.range.max)) {
      issues.push({
        key,
        message: `вне предела канона ${lever.range.min}–${lever.range.max} (${lever.range.source})`,
        level: 'error',
      });
      continue;
    }
    if (lever.status === 'experiment') {
      issues.push({ key, message: 'предела в каноне нет — эксперимент', level: 'experiment' });
    }
  }
  const touchesWeights = FITNESS_WEIGHT_PATHS.some((key) => key in profile.values);
  if (touchesWeights) {
    let sum = 0;
    for (const key of FITNESS_WEIGHT_PATHS) sum += Number(profile.values[key] ?? readPath(base, key));
    if (sum !== FITNESS_WEIGHT_SUM) {
      issues.push({
        key: 'fitnessWeights',
        message: `сумма четырёх весов ${sum}, а §8.18 требует ${FITNESS_WEIGHT_SUM}`,
        level: 'error',
      });
    }
  }
  return issues;
}

/**
 * Ручки профиля: база с записанными значениями.
 *
 * @param profile профиль
 * @param base ручки базы
 */
export function profileTuning(profile: Profile, base: TuningJson): TuningJson {
  return writePaths(base, profile.values);
}

/** Строки «рычаг: было → стало» — разница профиля с базой. */
export function profileDiff(
  profile: Profile,
  base: TuningJson,
): { key: string; label: string; from: unknown; to: unknown }[] {
  const labels = new Map(leversOf(profile).map(({ lever, key }) => [key, lever.label]));
  return Object.entries(profile.values)
    .filter(([key, value]) => readPath(base, key) !== value)
    .map(([key, value]) => ({ key, label: labels.get(key) ?? key, from: readPath(base, key), to: value }));
}

const STORAGE_KEY = 'antigen.difficultyLab.profiles.v1';

/** Сохранённые профили; хранилище недоступно или испорчено — пусто. */
export function loadStoredProfiles(): Profile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isProfile).map((p) => ({ ...p, builtin: false }));
  } catch {
    return [];
  }
}

/** Сохранить свои профили; без хранилища — молча: экспорт файлом остаётся. */
export function storeProfiles(profiles: readonly Profile[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles.filter((p) => !p.builtin)));
  } catch {
    // Хранилище недоступно: страница работает и без него.
  }
}

/** Похоже ли на профиль: форма, а не содержимое — содержимое проверяет `validateProfile`. */
export function isProfile(value: unknown): value is Profile {
  if (value === null || typeof value !== 'object') return false;
  const p = value as Record<string, unknown>;
  return (
    typeof p.id === 'string' &&
    typeof p.name === 'string' &&
    typeof p.base === 'string' &&
    (DIFFICULTIES as readonly string[]).includes(p.base) &&
    p.values !== null &&
    typeof p.values === 'object' &&
    typeof p.note === 'string'
  );
}

/** Новый id профиля: время и счётчик, без случайности — его видно в отчёте. */
let counter = 0;
export function newProfileId(): string {
  counter++;
  return `p${Date.now().toString(36)}${counter}`;
}
