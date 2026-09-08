/**
 * T-0.1.9 · Целочисленная математика ядра: округление, корень и таблицы.
 *
 * Все эталонные значения выписаны числами. Это не стиль, а режим детерминизма §17.2: `Math.sqrt`,
 * `Math.pow` и `Math.log` запрещены в тестах ядра ровно так же, как в исходнике (иначе тест сверял
 * бы таблицу с той самой функцией, вместо которой она заведена, и не поймал бы расхождение
 * последнего бита между V8 и JavaScriptCore — то есть провал паритета T-0.1.8).
 *
 * Эталоны `isqrt` получены независимой реализацией на BigInt (Ньютон в целых на `bigint`), а не
 * прогоном проверяемого кода: сравнение реализации с самой собой ничего не доказывает.
 */
import { describe, expect, it } from 'vitest';

import { LOG2_PERMILLE, SIZE_MUL_PERMILLE, clamp, isqrt, roundHalfUp } from '../src/math/int';

// ---------------------------------------------------------------------------------------------
// Критерий карточки: три пункта поля «Готово, когда» — отдельными тестами верхнего уровня, чтобы
// `vitest run packages/core/test/int.test.ts -t "…"` находил формулировку дословно.
// ---------------------------------------------------------------------------------------------

it('roundHalfUp на ровной половине даёт значение, названное D81, в обе стороны знака', () => {
  // D81: «половина всегда к +∞, включая отрицательные». Значит не «от нуля» и не «к чётному»:
  // −0.5 → 0, а −1.5 → −1, то есть у отрицательных половина идёт к большему, а не к меньшему.
  expect(roundHalfUp(500)).toBe(1); // 0.5 → 1
  expect(roundHalfUp(1500)).toBe(2); // 1.5 → 2
  expect(roundHalfUp(2500)).toBe(3); // 2.5 → 3
  expect(roundHalfUp(-500)).toBe(0); // −0.5 → 0
  expect(roundHalfUp(-1500)).toBe(-1); // −1.5 → −1
  expect(roundHalfUp(-2500)).toBe(-2); // −2.5 → −2
  expect(roundHalfUp(-10500)).toBe(-10); // −10.5 → −10 — пример G09 отчёта готовности

  // Режим «к ближайшему от нуля» дал бы −1, −2, −3 и −11: он опровергнут явно.
  expect(roundHalfUp(-500)).not.toBe(-1);
  expect(roundHalfUp(-1500)).not.toBe(-2);
  expect(roundHalfUp(-2500)).not.toBe(-3);
  expect(roundHalfUp(-10500)).not.toBe(-11);
});

it('isqrt совпадает с эталонными парами, выписанными в теле теста', () => {
  // Пары `n → isqrt(n)`: n, n = k², n = k² ± 1 и потолки диапазонов §17.2. Значения посчитаны
  // на BigInt вне этого файла и лежат здесь числами — `Math.sqrt` в ядре запрещён.
  const pairs: readonly (readonly [number, number])[] = [
    [0, 0],
    [1, 1],
    [2, 1],
    [3, 1],
    [4, 2],
    [5, 2],
    [8, 2],
    [9, 3],
    [10, 3],
    [15, 3],
    [16, 4],
    [17, 4], // isqrt(17) — делитель дистанции центроидов, канон C5 «Давление на разнообразие»
    [24, 4],
    [25, 5],
    [26, 5],
    [35, 5],
    [36, 6],
    [99, 9],
    [100, 10],
    [101, 10],
    [255, 15],
    [256, 16],
    [257, 16],
    [1000, 31],
    [1023, 31],
    [1024, 32],
    [1025, 32],
    [999999, 999],
    [1000000, 1000],
    [1000001, 1000],
    [1073741824, 32768], // 2³⁰
    [1100000000, 33166], // 1.1·10⁹ — потолок квадрата расстояния §17.2
    [2147395600, 46340], // 46340² — наибольший точный квадрат внутри Int32
    [2147483647, 46340], // 2³¹ − 1
    [4294967295, 65535], // 2³² − 1
    [9007199254740991, 94906265], // 2⁵³ − 1: верх точных целых в Number
  ];
  for (const [n, root] of pairs) {
    expect(isqrt(n)).toBe(root);
  }
});

it('длины LOG2_PERMILLE и SIZE_MUL_PERMILLE равны длинам рядов §17.2 и §7.6', () => {
  // §17.2: «`size^−0.35` — таблица 14 значений в промилле; `log2` для энтропии — таблица 64
  // значений». §7.6 перечисляет ряд `sizeMul` от 0.7 до 2.0 с шагом 0.1 — те же 14 значений.
  expect(SIZE_MUL_PERMILLE.length).toBe(14);
  expect(LOG2_PERMILLE.length).toBe(64);
});

// ---------------------------------------------------------------------------------------------
// Сверх критерия: то, чем пользуются дни 2, 3, 4 и 8.
// ---------------------------------------------------------------------------------------------

describe('roundHalfUp', () => {
  it('на якоре D80 «Панцирные» даёт 24', () => {
    // D80: `genomeCost` — один `roundHalfUp` от `10000 + Σ cost_i_milli`, затем `max(4, …)`.
    // §7.6: 7.2 + 4 + 4 − 1.5 = 13.7 биомассы сверх десяти → round(23.7) = 24.
    expect(roundHalfUp(10000 + 7200 + 4000 + 4000 - 1500)).toBe(24);
    expect(roundHalfUp(23700)).toBe(24);
  });

  it('на целых милли-единицах ничего не двигает', () => {
    // Инвариант любого округления, и ровно он опровергает буквальное `trunc` из записи D81:
    // `trunc((−1000 + 500)/1000)` дал бы 0, то есть −1 превратилось бы в 0. См. комментарий
    // у `roundHalfUp` и отчёт задачи: это дефект документа, а не выбор реализации.
    expect(roundHalfUp(0)).toBe(0);
    expect(roundHalfUp(1000)).toBe(1);
    expect(roundHalfUp(-1000)).toBe(-1);
    expect(roundHalfUp(-2000)).toBe(-2);
    expect(roundHalfUp(1000000)).toBe(1000);
    expect(roundHalfUp(-1000000)).toBe(-1000);
  });

  it('ниже половины остаётся на месте, выше — переходит', () => {
    expect(roundHalfUp(499)).toBe(0);
    expect(roundHalfUp(501)).toBe(1);
    expect(roundHalfUp(1499)).toBe(1);
    expect(roundHalfUp(1501)).toBe(2);
  });

  it('возвращает целое и никогда не возвращает −0', () => {
    // −0 прошло бы `=== 0`, но провалило бы `Object.is` и разошлось бы в снапшоте.
    expect(Object.is(roundHalfUp(-1), 0)).toBe(true);
    expect(Object.is(roundHalfUp(-499), 0)).toBe(true);
    expect(Object.is(roundHalfUp(-500), 0)).toBe(true);
    expect(Object.is(roundHalfUp(0), 0)).toBe(true);
    expect(Number.isInteger(roundHalfUp(23700))).toBe(true);
    expect(Number.isInteger(roundHalfUp(-23700))).toBe(true);
  });

  it('на отрицательных не-половинах округляет к ближайшему, а не к нулю', () => {
    // Норма D81 — «половина к +∞», а не «всё к нулю»: −0.6 ближе к −1, чем к 0, и −1.6 ближе
    // к −2. Буквальная запись D81 через `trunc` дала бы здесь 0 и −1 — см. отчёт задачи.
    expect(roundHalfUp(-600)).toBe(-1);
    expect(roundHalfUp(-1600)).toBe(-2);
    expect(roundHalfUp(-999)).toBe(-1);
    expect(roundHalfUp(-501)).toBe(-1);
    // Симметрия с положительной стороной нарушена ровно на половине, и только на ней:
    // 500 → 1, а −500 → 0 (обе к +∞).
    expect(roundHalfUp(499)).toBe(0);
    expect(roundHalfUp(-499)).toBe(0);
  });
});

describe('isqrt', () => {
  it('возвращает целое неотрицательное', () => {
    for (const n of [0, 1, 2, 17, 1000, 1100000000]) {
      const root = isqrt(n);
      expect(Number.isInteger(root)).toBe(true);
      expect(root).toBeGreaterThanOrEqual(0);
    }
  });

  it('удовлетворяет определению целого корня: root² ≤ n < (root + 1)²', () => {
    // Свойство проверяется умножением, а не корнем: обратная функция в ядре запрещена.
    for (let n = 0; n <= 4096; n++) {
      const root = isqrt(n);
      expect(root * root).toBeLessThanOrEqual(n);
      expect((root + 1) * (root + 1)).toBeGreaterThan(n);
    }
    for (const n of [1000000, 1073741824, 1100000000, 2147483647]) {
      const root = isqrt(n);
      expect(root * root).toBeLessThanOrEqual(n);
      expect((root + 1) * (root + 1)).toBeGreaterThan(n);
    }
  });

  it('не сходит с целого квадрата вниз на границе', () => {
    // Классическая ошибка Ньютона в целых: k² − 1 и k² дают один и тот же корень k.
    for (const k of [2, 3, 7, 46340, 65535]) {
      expect(isqrt(k * k)).toBe(k);
      expect(isqrt(k * k - 1)).toBe(k - 1);
      expect(isqrt(k * k + 1)).toBe(k);
    }
  });

  it('на отрицательном аргументе бросает RangeError', () => {
    expect(() => isqrt(-1)).toThrow(RangeError);
    expect(() => isqrt(-1100000000)).toThrow(RangeError);
  });
});

describe('SIZE_MUL_PERMILLE', () => {
  it('совпадает с рядом §7.6 значение в значение', () => {
    // §7.6 дословно: 0.7 → 1133, 0.8 → 1081, 0.9 → 1038, 1.0 → 1000, 1.1 → 967, 1.2 → 938,
    // 1.3 → 912, 1.4 → 889, 1.5 → 868, 1.6 → 848, 1.7 → 831, 1.8 → 814, 1.9 → 799, 2.0 → 785.
    expect(Array.from(SIZE_MUL_PERMILLE)).toEqual([
      1133, 1081, 1038, 1000, 967, 938, 912, 889, 868, 848, 831, 814, 799, 785,
    ]);
  });

  it('индексируется как round((size − 0.7)/0.1): нулевой элемент — 0.7, третий — 1.0', () => {
    // Индекс — правило C13 и §7.6; сама индексация живёт в `derivePhenotype` (T-0.2.2).
    expect(SIZE_MUL_PERMILLE[0]).toBe(1133); // size 0.7 — нижняя граница, размер осколка (§7.3, ген 16)
    expect(SIZE_MUL_PERMILLE[3]).toBe(1000); // size 1.0 — дикий тип, множитель нейтрален
    expect(SIZE_MUL_PERMILLE[13]).toBe(785); // size 2.0 — верхняя граница ряда
  });

  it('строго убывает: отрицательная степень размера', () => {
    for (let i = 1; i < SIZE_MUL_PERMILLE.length; i++) {
      expect(SIZE_MUL_PERMILLE[i]).toBeLessThan(SIZE_MUL_PERMILLE[i - 1]);
    }
  });

  it('даёт скорость «Панцирных» из §7.6: 54 ед./тик при speed 0.9 и size 1.0', () => {
    // §7.6: `speedUnitsPerTick = trunc(61 × speed × sizeMul[…] / 10⁶)`; формула — T-0.2.2,
    // здесь проверяется только то, что таблица подставляется в неё без сюрприза.
    expect(Math.trunc((61 * 900 * SIZE_MUL_PERMILLE[3]) / 1000000)).toBe(54);
    // Дикий тип: speed 1.0, size 1.0 → 61 ед./тик (1.2 клетки в секунду).
    expect(Math.trunc((61 * 1000 * SIZE_MUL_PERMILLE[3]) / 1000000)).toBe(61);
  });
});

describe('LOG2_PERMILLE', () => {
  it('на степенях двойки даёт ровные значения log2 в промилле бита', () => {
    // Индекс i хранит log2(i + 1): таблица покрывает n = 1..64, потому что и кластерная `H`,
    // и `H_pheno` считаются по популяции из 64 геномов, а максимум log2(64) = 6 бит = 6000 ‰.
    expect(LOG2_PERMILLE[0]).toBe(0); // log2 1
    expect(LOG2_PERMILLE[1]).toBe(1000); // log2 2
    expect(LOG2_PERMILLE[3]).toBe(2000); // log2 4
    expect(LOG2_PERMILLE[7]).toBe(3000); // log2 8
    expect(LOG2_PERMILLE[15]).toBe(4000); // log2 16
    expect(LOG2_PERMILLE[31]).toBe(5000); // log2 32
    expect(LOG2_PERMILLE[63]).toBe(6000); // log2 64 — «максимум log2(64) = 6 бит = 6000 ‰»
  });

  it('даёт пороги разнообразия канона C5: 951 / 1200 / 1393 при k = 3 / 4 / 5', () => {
    // `entropyThreshold = round(600 · log2(k))` ‰ — единственный якорь значений таблицы в
    // документах. Он же отделяет округление D81 от усечения: `trunc(1000·log2 3) = 1584`
    // дало бы 950, а не 951. Сама `entropyPermille` — T-0.8.3, здесь только сверка ряда.
    expect(roundHalfUp(600 * LOG2_PERMILLE[2])).toBe(951); // k = 3
    expect(roundHalfUp(600 * LOG2_PERMILLE[3])).toBe(1200); // k = 4
    expect(roundHalfUp(600 * LOG2_PERMILLE[4])).toBe(1393); // k = 5
  });

  it('строго возрастает и остаётся в промилле бита', () => {
    for (let i = 1; i < LOG2_PERMILLE.length; i++) {
      expect(LOG2_PERMILLE[i]).toBeGreaterThan(LOG2_PERMILLE[i - 1]);
    }
    expect(LOG2_PERMILLE[0]).toBe(0);
    expect(LOG2_PERMILLE[LOG2_PERMILLE.length - 1]).toBe(6000);
  });

  it('содержит целые значения ряда дословно', () => {
    expect(Array.from(LOG2_PERMILLE)).toEqual([
      0, 1000, 1585, 2000, 2322, 2585, 2807, 3000, 3170, 3322, 3459, 3585, 3700, 3807, 3907, 4000, 4087, 4170, 4248,
      4322, 4392, 4459, 4524, 4585, 4644, 4700, 4755, 4807, 4858, 4907, 4954, 5000, 5044, 5087, 5129, 5170, 5209, 5248,
      5285, 5322, 5358, 5392, 5426, 5459, 5492, 5524, 5555, 5585, 5615, 5644, 5672, 5700, 5728, 5755, 5781, 5807, 5833,
      5858, 5883, 5907, 5931, 5954, 5977, 6000,
    ]);
  });
});

describe('clamp', () => {
  it('зажимает значение в отрезок, как `resistEff` §7.6', () => {
    // §7.6: `resistEff[type] = clamp(resist_type − markPenalty, 0, 800)` ‰.
    expect(clamp(400, 0, 800)).toBe(400);
    expect(clamp(-100, 0, 800)).toBe(0);
    expect(clamp(950, 0, 800)).toBe(800);
    expect(clamp(0, 0, 800)).toBe(0);
    expect(clamp(800, 0, 800)).toBe(800);
  });

  it('на вырожденном отрезке возвращает границу', () => {
    expect(clamp(5, 3, 3)).toBe(3);
    expect(clamp(-5, 3, 3)).toBe(3);
  });
});
