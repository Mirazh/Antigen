/**
 * T-0.1.3 · Векторы FNV-1a и независимость пословного хэша от порядка байтов.
 *
 * Все эталонные значения выписаны числами (режим детерминизма §17.2: в тестах ядра `Math.*`
 * запрещён так же, как в исходнике). Числа получены независимой реализацией на BigInt, а не
 * прогоном проверяемого кода: иначе тест сверял бы реализацию саму с собой. Векторы
 * `fnv1a32Str` для «a», «b», «c» и «foobar» — общеизвестные эталоны FNV-1a 32, то есть
 * доказывают ещё и совпадение с настоящим алгоритмом, а не только с самим собой.
 */
import { describe, expect, it } from 'vitest';

import { FNV_OFFSET, FNV_OFFSET_B, FNV_PRIME, fnv1a32Str, fnv1a32Words, hash64lite } from '../src/hash/fnv';

/** 2^32 — граница диапазона u32; выписано числом, а не выражением. */
const TWO_POW_32 = 4294967296;

/** Проверка «вернулся именно u32», а не знаковый Int32 и не дробь. */
function expectU32(value: number): void {
  expect(Number.isInteger(value)).toBe(true);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThan(TWO_POW_32);
}

describe('константы FNV-1a', () => {
  it('совпадают с объявленными в §17.4', () => {
    expect(FNV_OFFSET).toBe(0x811c9dc5);
    expect(FNV_PRIME).toBe(0x01000193);
    expect(FNV_OFFSET_B).toBe(0x9747b28c);
  });
});

describe('fnv1a32Str', () => {
  it('на пустой строке возвращает offset basis', () => {
    expect(fnv1a32Str('')).toBe(2166136261);
  });

  it('совпадает с эталонными векторами FNV-1a 32', () => {
    expect(fnv1a32Str('a')).toBe(3826002220);
    expect(fnv1a32Str('b')).toBe(3876335077);
    expect(fnv1a32Str('c')).toBe(3859557458);
    expect(fnv1a32Str('foobar')).toBe(3214735720);
  });

  it('возвращает u32, а не знаковое Int32', () => {
    // 3826002220 больше 2^31: без финального сдвига здесь было бы отрицательное число.
    expectU32(fnv1a32Str('a'));
    expectU32(fnv1a32Str('foobar'));
    expectU32(fnv1a32Str(''));
  });

  it('вторым аргументом продолжает хэш с заданного значения', () => {
    // Этим свойством пользуется `stream()` из §17.3: имя потока сидирует пословный проход.
    expect(fnv1a32Str('bar', fnv1a32Str('foo'))).toBe(3214735720);
    expect(fnv1a32Str('bar', fnv1a32Str('foo'))).toBe(fnv1a32Str('foobar'));
  });

  it('даёт разные значения именам потоков §17.3', () => {
    expect(fnv1a32Str('sim')).toBe(3710920084);
    expect(fnv1a32Str('evo')).toBe(1638002487);
    expect(fnv1a32Str('compose')).toBe(11041011);
  });
});

describe('fnv1a32Words', () => {
  it('на пустом массиве возвращает offset basis', () => {
    expect(fnv1a32Words(new Int32Array(0))).toBe(2166136261);
  });

  it('идёт по 32-битным словам, а не по байтам', () => {
    // Грабли карточки: побайтовый вариант дал бы другое значение и развалил сверку Node и WebKit
    // (T-0.1.8). Одно слово — ровно один раунд, а не четыре.
    expect(fnv1a32Words(Int32Array.of(1))).toBe(67918732);
    expect(fnv1a32Words(Int32Array.of(0))).toBe(84696351);
    // `fnv1a32Str` — как раз байтовый проход: по тем же четырём байтам слова (little-endian
    // 01 00 00 00) он обязан дать другое число, потому что делает четыре раунда вместо одного.
    expect(fnv1a32Words(Int32Array.of(1))).not.toBe(fnv1a32Str(String.fromCharCode(1, 0, 0, 0)));
  });

  it('зависит от порядка слов', () => {
    expect(fnv1a32Words(Int32Array.of(1, 2, 3))).toBe(1456420779);
    expect(fnv1a32Words(Int32Array.of(2, 1, 3))).toBe(2776361117);
  });

  it('читает отрицательные слова как u32', () => {
    expect(fnv1a32Words(Int32Array.of(-1))).toBe(4193493326);
    expect(fnv1a32Words(Int32Array.of(-2147483648, 2147483647))).toBe(3985204896);
  });

  it('возвращает u32, а не знаковое Int32', () => {
    expectU32(fnv1a32Words(Int32Array.of(-1)));
    expectU32(fnv1a32Words(Int32Array.of(1, 2, 3)));
    expectU32(fnv1a32Words(new Int32Array(0)));
  });

  it('вторым аргументом задаёт offset basis', () => {
    expect(fnv1a32Words(new Int32Array(0), FNV_OFFSET_B)).toBe(2538058380);
    expect(fnv1a32Words(Int32Array.of(1, 2, 3), FNV_OFFSET_B)).toBe(3045256388);
  });

  it('складывается в цепочку, которой сидируется stream() §17.3', () => {
    // `fnv1a32Words(Int32Array.of(master, ...idx), fnv1a32Str(name))` — форма §17.3 дословно.
    expect(fnv1a32Words(Int32Array.of(305419896, 1, 0, 0), fnv1a32Str('sim'))).toBe(3276372471);
  });
});

describe('hash64lite', () => {
  it('даёт 16 hex в нижнем регистре', () => {
    expect(hash64lite(new Int32Array(0))).toMatch(/^[0-9a-f]{16}$/);
    expect(hash64lite(Int32Array.of(1, 2, 3))).toMatch(/^[0-9a-f]{16}$/);
    // Ведущие нули не съедаются: у этого массива первый проход начинается с нуля.
    expect(hash64lite(Int32Array.of(0))).toHaveLength(16);
    expect(hash64lite(Int32Array.of(0))).toBe('050c5d1fb1de1264');
  });

  it('совпадает с эталонными значениями', () => {
    expect(hash64lite(new Int32Array(0))).toBe('811c9dc59747b28c');
    expect(hash64lite(Int32Array.of(1, 2, 3))).toBe('56cf37abb582ecc4');
  });

  it('первые восемь hex — проход с FNV_OFFSET, последние восемь — с FNV_OFFSET_B', () => {
    // На дне 2 в поле `b` записи WAVE_END уходит первый проход, то есть первые 8 hex (T-0.2.3).
    const a = Int32Array.of(1, 2, 3);
    const hash = hash64lite(a);
    expect(hash.slice(0, 8)).toBe('56cf37ab');
    expect(hash.slice(8)).toBe('b582ecc4');
    expect(fnv1a32Words(a, FNV_OFFSET)).toBe(1456420779);
    expect(fnv1a32Words(a, FNV_OFFSET_B)).toBe(3045256388);
  });

  it('hash64lite от одного массива устойчив между вызовами', () => {
    const a = Int32Array.of(7, -3, 0, 2147483647, -2147483648, 42);
    const first = hash64lite(a);
    expect(first).toBe('1ee7cd92d936a813');
    expect(hash64lite(a)).toBe(first);
    expect(hash64lite(a)).toBe(first);
    // Тот же массив, собранный заново: хэш зависит от содержимого, а не от объекта.
    expect(hash64lite(Int32Array.of(7, -3, 0, 2147483647, -2147483648, 42))).toBe(first);
  });

  it('hash64lite меняется при изменении любого одного слова', () => {
    const base = Int32Array.of(7, -3, 0, 2147483647, -2147483648, 42);
    const baseHash = hash64lite(base);
    expect(baseHash).toBe('1ee7cd92d936a813');

    const seen: string[] = [baseHash];
    for (let i = 0; i < base.length; i++) {
      const changed = Int32Array.from(base);
      changed[i] = changed[i] === 0 ? 1 : 0;
      const hash = hash64lite(changed);
      expect(hash).not.toBe(baseHash);
      expect(seen).not.toContain(hash);
      seen.push(hash);
    }
    expect(seen).toHaveLength(7);
  });
});
