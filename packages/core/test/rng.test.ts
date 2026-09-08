/**
 * T-0.1.4 · sfc32, деривация именованных потоков и контракт розыгрышей помощников.
 *
 * Все эталонные значения выписаны числами (режим детерминизма §17.2: в тестах ядра `Math.*`
 * запрещён так же, как в исходнике). Числа получены отдельной реализацией по листингу GDD §17.3,
 * а не прогоном проверяемого модуля. Сид `3276372471` для потока `sim` сходится с уже принятым
 * вектором `hash.test.ts` — то есть цепочка `fnv1a32Words(Int32Array.of(master, ...idx),
 * fnv1a32Str(name))` проверена независимо от этого файла.
 *
 * Три вещи здесь проверяются не «на всякий случай», а потому что от них зависит вся дальнейшая
 * последовательность (D79):
 *
 * 1. 12 тиков прогрева — часть конструктора. Тест сравнивает состояние сконструированного `Sfc32`
 *    с состоянием сырого шага, прокрученного ровно 12 раз: пропуск или лишний тик виден сразу.
 * 2. Число и порядок вызовов `int()` в помощниках. Считает их подставной `Rng`, а не глазомер.
 * 3. Потоки независимы: вызовы одного не сдвигают другой.
 */
import { describe, expect, it } from 'vitest';

import { fnv1a32Str, fnv1a32Words } from '../src/hash/fnv';
import { pickDistinct, signedPermille } from '../src/rng/helpers';
import type { Rng } from '../src/rng/sfc32';
import { Sfc32, splitmix32, stream } from '../src/rng/sfc32';

/** 2^32 — граница диапазона u32; выписано числом, а не выражением. */
const TWO_POW_32 = 4294967296;

/** Сид забега из примера реплея C13 (0x12345678). Тем же числом сидированы векторы `hash.test.ts`. */
const MASTER = 305419896;

/** Проверка «вернулся именно u32», а не знаковый Int32 и не дробь. */
function expectU32(value: number): void {
  expect(Number.isInteger(value)).toBe(true);
  expect(value).toBeGreaterThanOrEqual(0);
  expect(value).toBeLessThan(TWO_POW_32);
}

/** Первые `n` розыгрышей потока — как u32. */
function take(rng: Sfc32, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(rng.next());
  return out;
}

/**
 * Подставной `Rng`, который считает обращения: `calls[i]` — аргумент `n` i-го вызова `int()`.
 * Нужен там, где проверяется не значение, а число и порядок розыгрышей (D79).
 */
function countingRng(values: readonly number[]): { rng: Rng; calls: number[] } {
  const calls: number[] = [];
  const rng: Rng = {
    int(n: number): number {
      calls.push(n);
      return values[(calls.length - 1) % values.length] % n;
    },
    permille(): number {
      throw new Error('permille в помощниках D79 не участвует');
    },
    chance(): boolean {
      throw new Error('chance в помощниках D79 не участвует');
    },
  };
  return { rng, calls };
}

describe('Sfc32', () => {
  it('поток от одного сида повторяется', () => {
    // Два независимо построенных ГСЧ от одного сида идут шаг в шаг.
    const first = take(new Sfc32(1, 2, 3, 4), 8);
    const second = take(new Sfc32(1, 2, 3, 4), 8);
    expect(second).toEqual(first);

    // Эталон по листингу §17.3 — не самосверка: с другим числом тиков прогрева эти числа другие.
    expect(first).toEqual([417285410, 1196253302, 123583739, 800524041, 903873393, 3641854082, 3208635939, 1455060588]);

    // То же для именованного потока: `stream` от тех же (master, name, idx) повторяется целиком.
    const sim = stream(MASTER, 'sim', 1, 0, 0);
    const simAgain = stream(MASTER, 'sim', 1, 0, 0);
    expect(Array.from(simAgain.s)).toEqual(Array.from(sim.s));
    expect(Array.from(sim.s)).toEqual([894319342, 782114730, -1628908516, -976640306]);
    expect(take(sim, 4)).toEqual([699793766, 2323803248, 1942412438, 213223613]);
    expect(take(simAgain, 4)).toEqual([699793766, 2323803248, 1942412438, 213223613]);

    // И для остальных двух потоков ядра из таблицы §17.3.
    expect(take(stream(MASTER, 'evo', 1), 4)).toEqual([3528905165, 3624921952, 2307302922, 1815640785]);
    expect(take(stream(MASTER, 'evo', 1), 4)).toEqual([3528905165, 3624921952, 2307302922, 1815640785]);
    expect(take(stream(MASTER, 'compose', 1), 4)).toEqual([3160444215, 4037504387, 3100687376, 2381723593]);
    expect(take(stream(MASTER, 'compose', 1), 4)).toEqual([3160444215, 4037504387, 3100687376, 2381723593]);
  });

  it('конструктор делает ровно 12 тиков прогрева', () => {
    // Сырой шаг §17.3, выписанный здесь целыми операциями: сравнение идёт не с самим модулем, а с
    // прокруткой того же шага ровно 12 раз. Пропуск прогрева (грабли карточки) и лишний тик ловятся
    // одинаково: любое другое число тиков даёт другое состояние.
    const raw = Int32Array.of(1, 2, 3, 4);
    const firstRaw: number[] = [];
    for (let i = 0; i < 12; i++) {
      const t = (((raw[0] + raw[1]) | 0) + raw[3]) | 0;
      raw[3] = (raw[3] + 1) | 0;
      raw[0] = raw[1] ^ (raw[1] >>> 9);
      raw[1] = (raw[2] + (raw[2] << 3)) | 0;
      raw[2] = (((raw[2] << 21) | (raw[2] >>> 11)) + t) | 0;
      firstRaw.push(t >>> 0);
    }

    const rng = new Sfc32(1, 2, 3, 4);
    expect(Array.from(rng.s)).toEqual(Array.from(raw));
    expect(Array.from(rng.s)).toEqual([-1121468470, 1538753864, 1393812419, 16]);

    // `s[3]` — счётчик: за 12 тиков он вырос с 4 до 16, то есть тиков было ровно двенадцать.
    expect(rng.s[3]).toBe(16);

    // Первый розыгрыш непрогретого ГСЧ — 7; прогретый обязан вернуть другое число.
    expect(firstRaw[0]).toBe(7);
    expect(rng.next()).toBe(417285410);
  });

  it('состояние s — публичный Int32Array из четырёх слов', () => {
    // §17.3: «a, b, c, d — входит в снимок и хэш»; на дне 2 его читает `hashState` (§17.4).
    const rng = new Sfc32(1, 2, 3, 4);
    expect(rng.s).toBeInstanceOf(Int32Array);
    expect(rng.s).toHaveLength(4);

    const before = fnv1a32Words(rng.s);
    rng.next();
    // Розыгрыш обязан сдвинуть состояние — иначе снимок не отличал бы моменты волны.
    expect(fnv1a32Words(rng.s)).not.toBe(before);
  });

  it('next() возвращает u32, а не знаковое Int32', () => {
    const rng = new Sfc32(1, 2, 3, 4);
    for (let i = 0; i < 8; i++) expectU32(rng.next());
    // 3641854082 больше 2^31: без финального сдвига здесь было бы отрицательное число.
    expect(take(new Sfc32(1, 2, 3, 4), 6)[5]).toBe(3641854082);
  });

  it('int(n) лежит в 0..n−1 и совпадает с эталоном', () => {
    const rng = new Sfc32(1, 2, 3, 4);
    const drawn = [rng.int(100), rng.int(100), rng.int(100), rng.int(100), rng.int(100), rng.int(100)];
    expect(drawn).toEqual([10, 2, 39, 41, 93, 82]);
    for (const value of drawn) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(100);
    }
    expect(new Sfc32(1, 2, 3, 4).int(1)).toBe(0);
  });

  it('int(n) при n меньше единицы бросает RangeError', () => {
    const rng = new Sfc32(1, 2, 3, 4);
    expect(() => rng.int(0)).toThrow(RangeError);
    expect(() => rng.int(-1)).toThrow(RangeError);
  });

  it('permille() лежит в 0..999 и совпадает с эталоном', () => {
    const rng = new Sfc32(1, 2, 3, 4);
    const drawn = [rng.permille(), rng.permille(), rng.permille(), rng.permille(), rng.permille(), rng.permille()];
    expect(drawn).toEqual([410, 302, 739, 41, 393, 82]);
    for (const value of drawn) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1000);
    }
  });

  it('chance(0) не срабатывает никогда, chance(1000) — всегда', () => {
    const never = new Sfc32(1, 2, 3, 4);
    const always = new Sfc32(1, 2, 3, 4);
    for (let i = 0; i < 32; i++) {
      expect(never.chance(0)).toBe(false);
      expect(always.chance(1000)).toBe(true);
    }
    // Порог сравнивается строго: `permille() < pPermille`. Первый розыгрыш этого сида — 410.
    const edge = new Sfc32(1, 2, 3, 4);
    expect(edge.chance(410)).toBe(false);
    expect(new Sfc32(1, 2, 3, 4).chance(411)).toBe(true);
  });

  it('каждый розыгрыш тратит ровно один тик', () => {
    // int, permille и chance — обёртки над одним next(): три ГСЧ от одного сида идут в ногу.
    const a = new Sfc32(1, 2, 3, 4);
    const b = new Sfc32(1, 2, 3, 4);
    const c = new Sfc32(1, 2, 3, 4);
    a.next();
    b.int(1000);
    c.chance(500);
    expect(Array.from(b.s)).toEqual(Array.from(a.s));
    expect(Array.from(c.s)).toEqual(Array.from(a.s));
  });
});

describe('splitmix32', () => {
  it('возвращает u32 и продвигает своё состояние', () => {
    const sm = splitmix32(0);
    const drawn = [sm(), sm(), sm(), sm()];
    expect(drawn).toEqual([1684164658, 3653269916, 2939563536, 2141751570]);
    for (const value of drawn) expectU32(value);
  });

  it('от одного сида повторяется, от разных — расходится с первого вызова', () => {
    const first = splitmix32(MASTER);
    const second = splitmix32(MASTER);
    expect([first(), first(), first(), first()]).toEqual([2986037511, 744488920, 2204577711, 2810942300]);
    expect([second(), second(), second(), second()]).toEqual([2986037511, 744488920, 2204577711, 2810942300]);

    const other = splitmix32(MASTER + 1);
    expect(other()).not.toBe(2986037511);
  });
});

describe('stream', () => {
  it('сидируется как splitmix32(fnv1a32Words(master и idx, fnv1a32Str(name)))', () => {
    // Форма §17.3 дословно: тест собирает сид из уже проверенных кирпичей и сверяет с потоком.
    const seed = fnv1a32Words(Int32Array.of(MASTER, 1, 0, 0), fnv1a32Str('sim'));
    expect(seed).toBe(3276372471);

    const sm = splitmix32(seed);
    const expected = new Sfc32(sm(), sm(), sm(), sm());
    expect(Array.from(stream(MASTER, 'sim', 1, 0, 0).s)).toEqual(Array.from(expected.s));
  });

  it('различает имена потоков при одинаковых master и idx', () => {
    // Иначе `rng.evo` шёл бы по той же последовательности, что `rng.sim`, и волна повторяла бы мутации.
    const sim = Array.from(stream(MASTER, 'sim', 1).s);
    const evo = Array.from(stream(MASTER, 'evo', 1).s);
    const compose = Array.from(stream(MASTER, 'compose', 1).s);
    expect(evo).not.toEqual(sim);
    expect(compose).not.toEqual(sim);
    expect(compose).not.toEqual(evo);
  });

  it('различает индексы и master', () => {
    const wave1 = take(stream(MASTER, 'sim', 1, 0, 0), 4);
    const wave2 = take(stream(MASTER, 'sim', 2, 0, 0), 4);
    const seedJ = take(stream(MASTER, 'sim', 1, 1, 0), 4);
    const otherMaster = take(stream(MASTER + 1, 'sim', 1, 0, 0), 4);
    expect(wave1).toEqual([699793766, 2323803248, 1942412438, 213223613]);
    expect(wave2).toEqual([1293601704, 3193077226, 2623493235, 765504546]);
    expect(seedJ).not.toEqual(wave1);
    expect(otherMaster).not.toEqual(wave1);
  });

  it('даёт независимые потоки: розыгрыши одного не сдвигают другой', () => {
    // §17.3: «вызовы rng.present в рендере или лишний сид в evaluate не сдвигают rng.sim боевой волны».
    const sim = stream(MASTER, 'sim', 1, 0, 0);
    const evo = stream(MASTER, 'evo', 1);
    for (let i = 0; i < 100; i++) evo.next();
    expect(take(sim, 4)).toEqual([699793766, 2323803248, 1942412438, 213223613]);
  });

  it('без индексов даёт поток от одного имени', () => {
    // `rng.evo` в §17.3 сидируется одним индексом, но форма `...idx` допускает и пустой список.
    const a = stream(MASTER, 'sim');
    const b = stream(MASTER, 'sim');
    expect(Array.from(a.s)).toEqual(Array.from(b.s));
    expect(Array.from(a.s)).not.toEqual(Array.from(stream(MASTER, 'sim', 0).s));
  });
});

describe('signedPermille', () => {
  it('делает ровно один вызов int(2001)', () => {
    const { rng, calls } = countingRng([1500]);
    expect(signedPermille(rng)).toBe(500);
    expect(calls).toEqual([2001]);
  });

  it('покрывает −1000..1000 включительно', () => {
    // Диапазон D79: 2001 значение, ноль ровно посередине.
    const low = countingRng([0]);
    const mid = countingRng([1000]);
    const high = countingRng([2000]);
    expect(signedPermille(low.rng)).toBe(-1000);
    expect(signedPermille(mid.rng)).toBe(0);
    expect(signedPermille(high.rng)).toBe(1000);
  });

  it('на живом потоке совпадает с эталоном', () => {
    const rng = new Sfc32(1, 2, 3, 4);
    expect([signedPermille(rng), signedPermille(rng), signedPermille(rng)]).toEqual([-128, 475, 979]);
  });
});

describe('pickDistinct', () => {
  it('pickDistinct делает ровно k вызовов int', () => {
    // Контракт D79: расхождение в одном вызове расходит поколение целиком.
    const unlocked = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
    for (const k of [0, 1, 3, 22]) {
      const { rng, calls } = countingRng([0, 1, 2, 3, 4, 5, 6, 7]);
      const picked = pickDistinct(rng, k, unlocked);
      expect(calls).toHaveLength(k);
      expect(picked).toHaveLength(k);
    }
  });

  it('идёт частичным Фишером–Йетсом: i-й вызов — int(длина − i)', () => {
    const { rng, calls } = countingRng([0]);
    pickDistinct(rng, 3, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    expect(calls).toEqual([22, 21, 20]);
  });

  it('возвращает k различных элементов исходного списка', () => {
    const unlocked = [3, 5, 7, 11, 13, 17];
    const rng = new Sfc32(1, 2, 3, 4);
    for (let k = 0; k <= unlocked.length; k++) {
      const picked = pickDistinct(rng, k, unlocked);
      expect(picked).toHaveLength(k);
      expect(new Set(picked).size).toBe(k);
      for (const value of picked) expect(unlocked).toContain(value);
    }
  });

  it('не трогает исходный список', () => {
    // «По копии unlocked» из D79: список разморожённых генов переживает 16 родителей волны.
    const unlocked = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
    const rng = new Sfc32(1, 2, 3, 4);
    pickDistinct(rng, 5, unlocked);
    pickDistinct(rng, 5, unlocked);
    expect(unlocked).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
  });

  it('на живом потоке совпадает с эталоном', () => {
    const unlocked = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
    expect(pickDistinct(new Sfc32(1, 2, 3, 4), 3, unlocked)).toEqual([14, 21, 1]);
  });

  it('при k больше длины списка падает RangeError из int()', () => {
    // Ни клампинга, ни повторов: `k` больше длины — ошибка бюджета мутаций у вызывающей стороны,
    // а не повод молча выдать меньше генов. Ошибку бросает `int(0)` контрактом §17.3.
    expect(() => pickDistinct(new Sfc32(1, 2, 3, 4), 3, [5, 7])).toThrow(RangeError);
  });

  it('k = длине списка даёт перестановку без повторов', () => {
    const unlocked = [3, 5, 7, 11, 13, 17];
    const picked = pickDistinct(new Sfc32(1, 2, 3, 4), unlocked.length, unlocked);
    expect([...picked].sort((a, b) => a - b)).toEqual(unlocked);
  });
});
