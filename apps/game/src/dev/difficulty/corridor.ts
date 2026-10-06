/**
 * Коридор утечки по волнам и детектор просадок и скачков (D331).
 *
 * Норма волны `w`: середина — прямая от 0 ‰ на первой волне до цели утечки 15-й волны сложности
 * (C9), `цель × (w − 1) / 14`; ширина — ±50 ‰, допуск D133. Мерится медиана `leak_permille[w]` по
 * всей выборке бота, с погибшими забегами (D133, D196): ниже коридора — просадка (волна легче
 * нормы), выше — скачок.
 *
 * Числа здесь — числа решений D331 и D133 и волна цели C9, а не настройка страницы: другой коридор
 * — новым решением владельца. Просадка или скачок бота — свойство пары «баланс × бот», проблемой
 * игроков их называет только плейтест.
 */

/** Волна, к которой задана цель утечки (C9: «целевая утечка к в. 15»). */
export const TARGET_WAVE = 15;

/** Полуширина коридора — допуск критерия дня 8, ±5 процентных пунктов (D133). */
export const CORRIDOR_HALF_WIDTH = 50;

/** Якоря 12-й волны — верхние границы утечки бота `dense` (C13, §17.9, §18.4). */
export const WAVE12_ANCHOR = { wave: 12, max: { carrier: 150, outbreak: 300, pandemic: 500 } } as const;

/**
 * Середина коридора на волне `w` (D331).
 *
 * @param target цель утечки 15-й волны сложности, ‰
 * @param wave номер волны, с единицы
 */
export function corridorCenter(target: number, wave: number): number {
  return (target * (wave - 1)) / (TARGET_WAVE - 1);
}

/** Границы коридора на волнах `1…waves`. */
export function corridor(target: number, waves: number): { lo: number[]; mid: number[]; hi: number[] } {
  const mid = Array.from({ length: waves }, (_, i) => corridorCenter(target, i + 1));
  return {
    lo: mid.map((m) => m - CORRIDOR_HALF_WIDTH),
    mid,
    hi: mid.map((m) => m + CORRIDOR_HALF_WIDTH),
  };
}

/** Вердикт волны: `dip` — просадка, `spike` — скачок, `null` — в коридоре. */
export type CorridorKind = 'dip' | 'spike' | null;

/** Волна выборки против коридора. */
export interface CorridorVerdict {
  wave: number;
  median: number;
  lo: number;
  hi: number;
  kind: CorridorKind;
  /** На сколько медиана вышла за границу, ‰; в коридоре — 0. Просадка — отрицательное число. */
  outside: number;
}

/**
 * Детектор D331: каждая волна выборки — в коридоре, просадка или скачок.
 *
 * @param medians медиана утечки по волнам, ‰
 * @param target цель утечки 15-й волны сложности, ‰
 */
export function detect(medians: readonly number[], target: number): CorridorVerdict[] {
  const { lo, hi } = corridor(target, medians.length);
  return medians.map((median, i) => {
    let kind: CorridorKind = null;
    let outside = 0;
    if (median < lo[i]) {
      kind = 'dip';
      outside = median - lo[i];
    } else if (median > hi[i]) {
      kind = 'spike';
      outside = median - hi[i];
    }
    return { wave: i + 1, median, lo: lo[i], hi: hi[i], kind, outside };
  });
}
