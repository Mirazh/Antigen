/**
 * Меры разнообразия популяции (§8.10, канон C6).
 *
 * Пока здесь одна мера — кластерная энтропия `entropyPermille`: она пришла раньше своей карточки
 * T-0.8.3, с раннером ботов T-0.8.4, которому нужна кривая `H[w]` (§18.2). Мягкие меры и детектор
 * вырождения допишет T-0.8.3 в этот же файл.
 *
 * Эталоны выписаны числами: `Math.log2` в ядре запрещён и в тестах (§17.2), поэтому каждое число
 * ниже посчитано вне репозитория по тождеству `H = log2 n − (1/n)·Σ c·log2 c` на той же таблице
 * `LOG2_PERMILLE` и проверено против вещественного `−Σ p·log2 p` — разница меньше одного промилле,
 * то есть только усечение.
 */

import { describe, expect, it } from 'vitest';

import { entropyPermille } from '../src/evolve/diversity';

/** Размер популяции фазы 0 (§8.1). */
const POPULATION = 64;

/** Разметка популяции: ниша `i` занимает `sizes[i]` слотов подряд. */
function niches(sizes: readonly number[]): Uint8Array {
  const out = new Uint8Array(sizes.reduce((sum, size) => sum + size, 0));
  let slot = 0;
  sizes.forEach((size, niche) => {
    out.fill(niche, slot, slot + size);
    slot += size;
  });
  return out;
}

describe('§8.10 · кластерная энтропия', () => {
  it('равные ниши дают log2 k, одна ниша — ноль', () => {
    expect(entropyPermille(niches([16, 16, 16, 16]), 4)).toBe(2000);
    expect(entropyPermille(niches([32, 32]), 2)).toBe(1000);
    expect(entropyPermille(niches([POPULATION]), 4)).toBe(0);
  });

  it('неравные ниши — табличное значение, усечённое один раз в конце', () => {
    // −Σ p·log2 p = 1584,61 ‰; табличная сумма 101 438 / 64 = 1584,97 → 1584.
    expect(entropyPermille(niches([22, 21, 21]), 3)).toBe(1584);
    // 2321,21 ‰ → 148 580 / 64 = 2321,56 → 2321.
    expect(entropyPermille(niches([13, 13, 13, 13, 12]), 5)).toBe(2321);
    // 1198,19 ‰ → 76 680 / 64 = 1198,13 → 1198.
    expect(entropyPermille(niches([40, 20, 4]), 3)).toBe(1198);
    // 116,12 ‰ → 7 449 / 64 = 116,39 → 116.
    expect(entropyPermille(niches([63, 1]), 2)).toBe(116);
  });

  it('пустая ниша вклада не даёт, а порядок слотов не важен', () => {
    const spread = niches([16, 0, 16, 16, 16]);
    expect(entropyPermille(spread, 5)).toBe(2000);
    const shuffled = Uint8Array.from(spread).reverse();
    expect(entropyPermille(shuffled, 5)).toBe(2000);
  });

  it('геном вне 0…k−1 и популяция больше таблицы — отказ, а не правдоподобное число', () => {
    expect(() => entropyPermille(niches([16, 16, 16, 16]), 3)).toThrow(RangeError);
    expect(() => entropyPermille(new Uint8Array(POPULATION + 1), 1)).toThrow(RangeError);
    expect(() => entropyPermille(new Uint8Array(0), 1)).toThrow(RangeError);
    expect(() => entropyPermille(niches([POPULATION]), 0)).toThrow(RangeError);
  });
});
