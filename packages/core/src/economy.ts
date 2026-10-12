/**
 * Экономика забега: доход за волну (§11.2, C8, D12, включён в фазе 0 решением D278).
 *
 * Файл назван самой спецификацией — §11.2 приводит формулу как `packages/core/src/economy.ts`, — и
 * живёт он в ядре, а не в `apps/game`, по той же причине, что и остальная арифметика забега: число
 * уезжает в реплей и в отчёт бота дня 8, и второй его счёт на стороне представления разошёлся бы с
 * первым молча.
 *
 * **Чисел игры здесь нет** (§18.5): все пять ручек приходят из `tuning.economy`, множитель
 * сложности — из `tuning.difficulty[...]`. Литерал в этом файле был бы шестым местом, где живёт
 * цена волны.
 *
 * **Режим детерминизма §17.2** действует и здесь: арифметика целочисленная, деление — только
 * `Math.trunc`. Доход входит в состояние забега, а оно уезжает в снапшот реплея (§17.6), поэтому
 * «почти то же число» означает разошедшийся реплей.
 */

import type { DifficultyId, Tuning } from './content/index';

/** Доли и множители ядра — в промилле (§17.2). */
const PERMILLE = 1000;

/**
 * Процент, которым §11.2 считает надбавку ауры `t_helper.b1`: `trunc(15 × cost / 100)`.
 *
 * Числом игры не является и в контент не выносится: ручки с таким смыслом нет ни в `tuning.json`,
 * ни в перечне §18.5, а само слагаемое в фазе 0 всегда ноль — башни `t_helper` в прототипе нет
 * (§6.2), и передавать сюда ненулевой `killedCostInAura` некому. Имя стоит здесь, чтобы фаза 1
 * включала ауру правкой одного места, а не поиском «15» по файлу.
 */
const AURA_BONUS_PERCENT = 15,
  PERCENT = 100;

/**
 * Доход за волну — три слагаемых §11.2 в их порядке.
 *
 * `base` растёт с номером волны, `kills` платит за УБИТУЮ биомассу суммой за волну, `perfect` —
 * бонус за волну без единой утечки. Сумма за волну, а не за существо, — требование D12: осколки и
 * споры стоимостью 4 при поштучном делении давали бы 0 или 1 АТФ случайно.
 *
 * Делитель убийств — `killDivisor × множитель сложности`, и это не украшение формулы: он растёт
 * вместе с бюджетом биомассы волны, поэтому «Носитель» не оказывается беднее, а «Пандемия» не
 * компенсирует давление деньгами (анти-цель 3 §11.2).
 *
 * Начисляется доход при входе в `report` (C8, D12) — тем же переходом, которым забег уходит считать
 * поколение; здесь этого не видно и видно быть не должно: функция чистая и о состоянии забега не
 * знает.
 *
 * @param tuning ручки контента: `economy` и `difficulty` (§18.5)
 * @param wave НОМЕР ЗАВЕРШЁННОЙ волны `w` — той, за которую платят
 * @param killedBiomass Σ `biomassCost` убитых за волну (`WaveResult.killedBiomass`)
 * @param leakedBiomass Σ `biomassCost` утёкших за волну: ноль и только ноль даёт бонус
 * @param difficulty сложность забега; умолчания у неё нет (D213)
 * @param killedBiomassInAura Σ `biomassCost` убитых в ауре `t_helper.b1` — фаза 1, в фазе 0 ноль
 */
export function waveIncome(
  tuning: Tuning,
  wave: number,
  killedBiomass: number,
  leakedBiomass: number,
  difficulty: DifficultyId,
  killedBiomassInAura = 0,
): number {
  return waveIncomeParts(tuning, wave, killedBiomass, leakedBiomass, difficulty, killedBiomassInAura).total;
}

/** Три слагаемых дохода за волну §11.2 по отдельности; их сумма — `waveIncome`. */
export interface WaveIncomeParts {
  /** `incomeBase + incomeSlope × w`. */
  base: number;
  /** Плата за убитую биомассу, суммой за волну (D12). */
  kills: number;
  /** Бонус за волну без утечек; при любой утечке — 0. */
  perfect: number;
  /** `base + kills + perfect` — ровно то, что получает игрок; второй суммы нигде нет. */
  total: number;
}

/**
 * Доход за волну по слагаемым: то, что счётчик АТФ раскладывает в подсказке (D321).
 *
 * Формула и сумма живут здесь, а `waveIncome` только берёт `total`: складывай представление
 * слагаемые само, «+N» у счётчика мог бы разойтись с разбивкой рядом и с суммой, которую получил игрок.
 * Отказы — те же, что у `waveIncome`, и с тем же именем в тексте: вызывающий видит одну функцию.
 *
 * @param tuning ручки контента: `economy` и `difficulty` (§18.5)
 * @param wave НОМЕР ЗАВЕРШЁННОЙ волны `w` — той, за которую платят
 * @param killedBiomass Σ `biomassCost` убитых за волну (`WaveResult.killedBiomass`)
 * @param leakedBiomass Σ `biomassCost` утёкших за волну: ноль и только ноль даёт бонус
 * @param difficulty сложность забега; умолчания у неё нет (D213)
 * @param killedBiomassInAura Σ `biomassCost` убитых в ауре `t_helper.b1` — фаза 1, в фазе 0 ноль
 */
export function waveIncomeParts(
  tuning: Tuning,
  wave: number,
  killedBiomass: number,
  leakedBiomass: number,
  difficulty: DifficultyId,
  killedBiomassInAura = 0,
): WaveIncomeParts {
  if (!Number.isInteger(wave) || wave < 1) {
    throw new RangeError(`waveIncome: волна ${wave} — целое ≥ 1 (C2: волны нумеруются с единицы)`);
  }
  if (killedBiomass < 0 || leakedBiomass < 0 || killedBiomassInAura < 0) {
    throw new RangeError(
      `waveIncome: биомасса отрицательной не бывает (убито ${killedBiomass}, утекло ${leakedBiomass}, ` +
        `в ауре ${killedBiomassInAura})`,
    );
  }
  const profile = tuning.difficulty[difficulty];
  if (profile === undefined) {
    throw new Error(`waveIncome: сложности «${difficulty}» нет в ветке difficulty ручек (§12.3, D213)`);
  }

  const economy = tuning.economy;
  const base = economy.incomeBase + economy.incomeSlope * wave;
  const sum = killedBiomass + Math.trunc((AURA_BONUS_PERCENT * killedBiomassInAura) / PERCENT);
  const kills = Math.trunc((sum * PERMILLE) / (economy.killDivisor * profile.biomassMultPermille));
  const perfect = leakedBiomass === 0 ? economy.noLeakBase + economy.noLeakSlope * wave : 0;
  return { base, kills, perfect, total: base + kills + perfect };
}
