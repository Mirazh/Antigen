/**
 * Реестр рычагов сложности страницы «Лаборатория сложности» — какие ключи `tuning.json` профиль
 * вправе менять и в каких пределах (`docs/research/difficulty-review.md`, раздел 2).
 *
 * Правила реестра — ответ владельца (б) от 2026-10-03:
 *
 * - пределы — диапазоны канона: таблица C9 (ползунки `custom`) и §8.18. Рычаг без диапазона в
 *   каноне — `experiment`: менять можно, но страница помечает это как эксперимент;
 * - мёртвые рычаги (лежат в `tuning.json`, но в фазе 0 их никто не читает) не редактируются: правка
 *   не сдвинула бы ничего и выглядела бы измерением;
 * - скрытых множителей врага нет и завести их нельзя (P-C, C1: «сложность — тело, а не мозг»):
 *   профиль меняет только ключи из этого списка, и импортированный профиль с чужим ключом
 *   отвергается целиком.
 *
 * Профиль — накладка на `tuning.json` (ответ (в)): новых именованных сложностей страница не заводит,
 * её итог — предложение правки трёх существующих через решение D и PR.
 */

import type { DifficultyId } from '@antigen/core';

/** Откуда предел: таблица канона или «предела нет — эксперимент». */
export type LeverStatus = 'canon' | 'experiment';

/** Рычаг, который профиль вправе менять. */
export interface Lever {
  /** Путь в `tuning.json`; `{d}` — сложность профиля. */
  path: string;
  label: string;
  /** Раздел страницы. */
  group: 'Сложность' | 'Экономика' | 'Забег' | 'Биомасса' | 'Эволюция' | 'Приспособленность' | 'Движение';
  kind: 'int' | 'bool';
  status: LeverStatus;
  /** Предел канона, включительно, в единицах `tuning.json`. */
  range?: { min: number; max: number; source: string };
  /** Единица величины в подписи. */
  unit: string;
  /** Что рычаг делает со сложностью — подсказка у поля. */
  note: string;
}

/** Ключ, которого страница не трогает, и почему. */
export interface LockedKey {
  path: string;
  reason: string;
}

export const LEVERS: readonly Lever[] = [
  {
    path: 'difficulty.{d}.biomassMultPermille',
    label: 'Множитель биомассы',
    group: 'Сложность',
    kind: 'int',
    status: 'canon',
    range: { min: 700, max: 1500, source: 'C9, custom ×0,7–1,5' },
    unit: '‰',
    note: 'Больше врагов в волне; доход за убийства нормирован тем же множителем (C8)',
  },
  {
    path: 'difficulty.{d}.mutationGenes',
    label: 'Генов в мутации',
    group: 'Сложность',
    kind: 'int',
    status: 'canon',
    range: { min: 1, max: 3, source: 'C9, §8.18' },
    unit: 'шт',
    note: 'Сколько генов сдвигает одна мутация: быстрее адаптация',
  },
  {
    path: 'difficulty.{d}.mutationAmplitudePermille',
    label: 'Амплитуда мутации',
    group: 'Сложность',
    kind: 'int',
    status: 'canon',
    range: { min: 100, max: 500, source: 'C9 custom, §8.18' },
    unit: '‰',
    note: 'Шаг мутации в долях диапазона гена',
  },
  {
    path: 'difficulty.{d}.niches',
    label: 'Ниш',
    group: 'Сложность',
    kind: 'int',
    status: 'canon',
    range: { min: 3, max: 5, source: 'C9, §8.18' },
    unit: 'шт',
    note: 'Число линий популяции: разнообразие волны и доли состава',
  },
  {
    path: 'economy.startAtp',
    label: 'Стартовый АТФ',
    group: 'Экономика',
    kind: 'int',
    status: 'canon',
    range: { min: 200, max: 500, source: 'C9 custom' },
    unit: 'АТФ',
    note: 'Сколько игрок строит до первой волны',
  },
  {
    path: 'economy.incomeBase',
    label: 'Доход: основа',
    group: 'Экономика',
    kind: 'int',
    status: 'experiment',
    unit: 'АТФ',
    note: 'Слагаемое base дохода §11.2',
  },
  {
    path: 'economy.incomeSlope',
    label: 'Доход: рост за волну',
    group: 'Экономика',
    kind: 'int',
    status: 'experiment',
    unit: 'АТФ',
    note: 'base = incomeBase + incomeSlope × w',
  },
  {
    path: 'economy.killDivisor',
    label: 'Доход: делитель убийств',
    group: 'Экономика',
    kind: 'int',
    status: 'experiment',
    unit: '',
    note: 'Меньше — дороже убийство (D12)',
  },
  {
    path: 'economy.noLeakBase',
    label: 'Бонус чистой волны: основа',
    group: 'Экономика',
    kind: 'int',
    status: 'experiment',
    unit: 'АТФ',
    note: 'Платится только при нулевой утечке',
  },
  {
    path: 'economy.noLeakSlope',
    label: 'Бонус чистой волны: рост',
    group: 'Экономика',
    kind: 'int',
    status: 'experiment',
    unit: 'АТФ',
    note: 'perfect = noLeakBase + noLeakSlope × w',
  },
  {
    path: 'run.coreHp',
    label: 'HP ядра',
    group: 'Забег',
    kind: 'int',
    status: 'canon',
    range: { min: 500, max: 2000, source: 'C9 custom' },
    unit: 'HP',
    note: 'Порог гибели: выше — дальше до поражения',
  },
  {
    path: 'run.coreHpRestore',
    label: 'HP ядра восстанавливается',
    group: 'Забег',
    kind: 'bool',
    status: 'experiment',
    unit: '',
    note: 'Выключено — урон копится между волнами (D260)',
  },
  {
    path: 'run.leakDamageDivisor',
    label: 'Делитель урона утечки',
    group: 'Забег',
    kind: 'int',
    status: 'experiment',
    unit: '',
    note: 'Больше — утёкшее существо бьёт ядро слабее',
  },
  {
    path: 'biomass.b0',
    label: 'Биомасса: основа',
    group: 'Биомасса',
    kind: 'int',
    status: 'experiment',
    unit: '',
    note: 'B(w) = b0 + a·w + b·w² (§11.4)',
  },
  {
    path: 'biomass.a',
    label: 'Биомасса: линейный рост',
    group: 'Биомасса',
    kind: 'int',
    status: 'experiment',
    unit: '',
    note: 'Коэффициент a формулы B(w)',
  },
  {
    path: 'biomass.b',
    label: 'Биомасса: квадратичный рост',
    group: 'Биомасса',
    kind: 'int',
    status: 'experiment',
    unit: '',
    note: 'Коэффициент b формулы B(w)',
  },
  {
    path: 'evolution.seedsPerGenome',
    label: 'Сидов оценки на геном',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 1, max: 8, source: '§8.18' },
    unit: 'шт',
    note: 'Точность оценки: больше — эволюция видит расстановку вернее, но дороже',
  },
  {
    path: 'evolution.kmeansIterations',
    label: 'Итераций k-means',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 4, max: 16, source: '§8.18 ⚠' },
    unit: 'шт',
    note: 'Устойчивость разбиения на ниши',
  },
  {
    path: 'evolution.ceilingB',
    label: 'Потолок адаптации: прирост за волну',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 100, max: 200, source: '§8.18 ⚠' },
    unit: '‰',
    note: 'Сколько нормированных отклонений от дикого типа штамм вправе набрать за волну (правило 8, D17); действует с T-0.8.2',
  },
  {
    path: 'evolution.entropyThresholdRel',
    label: 'Порог энтропии: доля от log₂ k',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 400, max: 800, source: '§8.18 ⚠' },
    unit: '‰',
    note: 'Ниже какой доли максимальной энтропии ниш включаются мягкие меры (§8.10, D18); 600 ‰ — 951 / 1200 / 1393 при трёх, четырёх и пяти нишах; действует с T-0.8.3',
  },
  {
    path: 'evolution.entropyHysteresisPermille',
    label: 'Гистерезис мягких мер',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 1050, max: 1300, source: '§8.18 ⚠' },
    unit: '‰',
    note: 'Во сколько раз выше порога должна подняться энтропия, чтобы меры выключились: 1150 ‰ — это ×1,15 (§8.10)',
  },
  {
    path: 'evolution.immigrants',
    label: 'Иммигрантов за поколение',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 2, max: 8, source: '§8.18 ⚠' },
    unit: 'шт',
    note: 'Сколько последних мест списка элиты занимают иммигранты, пока мягкие меры включены (§8.10, D27, D336)',
  },
  {
    path: 'evolution.evalBudgetMin',
    label: 'Бюджет оценки: минимум',
    group: 'Эволюция',
    kind: 'int',
    status: 'canon',
    range: { min: 40, max: 100, source: '§8.18 ⚠' },
    unit: '',
    note: 'Нижняя граница биомассы прогона оценки',
  },
  {
    path: 'fitnessWeights.coreDamage',
    label: 'Вес: урон ядру',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 0, max: 10000, source: '§8.18: сумма четырёх весов = 10000' },
    unit: '',
    note: 'Что эволюция считает успехом',
  },
  {
    path: 'fitnessWeights.progress',
    label: 'Вес: прогресс пути',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 0, max: 10000, source: '§8.18: сумма четырёх весов = 10000' },
    unit: '',
    note: 'Насколько далеко дошло существо',
  },
  {
    path: 'fitnessWeights.lifetime',
    label: 'Вес: время жизни',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 0, max: 10000, source: '§8.18: сумма четырёх весов = 10000' },
    unit: '',
    note: 'Как долго существо продержалось',
  },
  {
    path: 'fitnessWeights.absorbed',
    label: 'Вес: поглощённый урон',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 0, max: 10000, source: '§8.18: сумма четырёх весов = 10000' },
    unit: '',
    note: 'Сколько урона существо приняло на себя',
  },
  {
    path: 'fitnessWeights.stuckPenalty',
    label: 'Штраф «застрял»',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 1000, max: 5000, source: '§8.18 ⚠' },
    unit: '',
    note: 'Отбор против застревания',
  },
  {
    path: 'fitnessWeights.capPenalty',
    label: 'Штраф «выжил на потолке»',
    group: 'Приспособленность',
    kind: 'int',
    status: 'canon',
    range: { min: 1000, max: 5000, source: '§8.18 ⚠' },
    unit: '',
    note: 'Отбор против медленных, не дошедших до конца волны',
  },
  {
    path: 'movement.stromaPathPreferencePermille',
    label: 'Порог стромы',
    group: 'Движение',
    kind: 'int',
    status: 'experiment',
    unit: '‰',
    note: 'С какого |path_preference| линия ходит по строме (D309)',
  },
];

/** Сумма весов приспособленности — §8.18; страница не даёт сохранить профиль, где она нарушена. */
export const FITNESS_WEIGHT_PATHS = [
  'fitnessWeights.coreDamage',
  'fitnessWeights.progress',
  'fitnessWeights.lifetime',
  'fitnessWeights.absorbed',
] as const;
export const FITNESS_WEIGHT_SUM = 10000;

/** Ключи, которые страница показывает, но менять не даёт. */
export const LOCKED_KEYS: readonly LockedKey[] = [
  { path: 'difficulty.{d}.leakTargetPermille', reason: 'цель, а не рычаг: меняется решением D вместе с C9' },
  {
    path: 'evolution.population, mu, lambda',
    reason: 'мёртвые: ядро берёт константы POPULATION_SIZE = 64 и ELITE_COUNT = 16',
  },
  { path: 'evolution.runsPerGeneration', reason: 'мёртвый дубль: прогонов = популяция × сиды (D208)' },
  {
    path: 'evolution.ceilingA, ceilingMaxPermille',
    reason: 'действуют с T-0.8.2, но диапазона канона у них нет: §8.18 даёт его только ручке ceilingB (она рычаг)',
  },
  {
    path: 'evolution.entropyGenerations',
    reason: 'длина серии мягких мер (D18) — определение меры, а не рычаг: меняется решением D',
  },
  {
    path: 'evolution.degenerate*, phenoEntropyThreshold',
    reason:
      'детектор вырождения: в ядре только чистые функции (вооружение, энтропия фенотипов), проводки и триггера нет — мёртвые до E1.10',
  },
  {
    path: 'evolution.nicheShares, spawnInterval',
    reason: 'действуют, но не ползунки: массив долей Σ = 100 и тайминг выпуска',
  },
  { path: 'biomass.bossMultPermille, bossWaves', reason: 'мёртвые до T-1.4 (D149)' },
  { path: 'economy.sellRefundPermille, relocateFeePermille', reason: 'мёртвые до T-1.14' },
  { path: 'run.scoreMultPermille', reason: 'мёртвый: очки забега фазы 0 не считаются' },
  {
    path: 'run.stepDownLeakPermille, stepDownWaves',
    reason: 'определение правила D132 (D335), а не рычаг: меняется решением D; ступень видна в колонке «Ступень D132»',
  },
  { path: 'run.waves', reason: 'длина забега: цель C9 стоит на 15-й волне' },
  { path: 'timers.*', reason: 'мёртвые до T-1.3; давят только на людей, бот их не видит' },
  { path: 'worker.*, evolution.degradeMs', reason: 'инструмент, а не сложность' },
  { path: 'множители HP, урона, скорости врага', reason: 'запрещены P-C: сложность — тело, а не мозг (C1)' },
];

/**
 * Путь рычага с подставленной сложностью.
 *
 * @param lever рычаг
 * @param difficulty сложность профиля
 */
export function leverKey(lever: Lever, difficulty: DifficultyId): string {
  return lever.path.replace('{d}', difficulty);
}

/** Значение по пути в объекте ручек; `undefined` — пути нет. */
export function readPath(tuning: unknown, key: string): unknown {
  let node: unknown = tuning;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

/**
 * Копия ручек с записанными значениями — сама база не меняется.
 *
 * @param tuning ручки базы
 * @param values значения по путям
 */
export function writePaths<T>(tuning: T, values: Readonly<Record<string, number | boolean>>): T {
  const copy = structuredClone(tuning) as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) {
    const parts = key.split('.');
    let node: Record<string, unknown> = copy;
    for (let i = 0; i < parts.length - 1; i++) {
      const next = node[parts[i]];
      if (next === null || typeof next !== 'object') throw new Error(`ручки: пути ${key} нет`);
      node = next as Record<string, unknown>;
    }
    const leaf = parts[parts.length - 1];
    if (!(leaf in node)) throw new Error(`ручки: пути ${key} нет`);
    node[leaf] = value;
  }
  return copy as T;
}
