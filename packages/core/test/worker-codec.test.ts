/**
 * T-0.6.1 · кодек плоских буферов протокола Worker (D216, D264).
 *
 * Сообщение `evolved` везёт телеметрию не объектами, а одним `Int32Array`: «64 записей
 * `GroupTelemetry` плоско, **в порядке полей C6**» (C13, §17.7). Порядок полей при этом —
 * проводной контракт, а не стиль, и D216 требует объявить его кодеком ЯВНО: перечисление свойств
 * объекта его не задаёт, а перестановка двух полей местами переживает любую проверку на одной
 * записи — обе стороны прочитают одно и то же число не из того поля.
 *
 * Отсюда форма проверки, названная D216 дословно: «на нескольких последовательных записях с разными
 * ненулевыми значениями — так ловится ошибка шага между записями». Здесь записей три, и значения в
 * них не повторяются НИ РАЗУ: каждое поле каждой записи получает своё число подряд. Ошибка на слово
 * в шаге или перестановка двух соседних полей после этого видна сразу — при совпадающих длинах и
 * совпадающей сумме.
 *
 * Геометрия записи (число башен, маршрутов, типов урона и ориентиров) не выписывается числами: она
 * берётся у `emptyTelemetry` на эталонной расстановке и биоме прототипа. Числа башен и ориентиров —
 * содержимое контента, и выписанный здесь литерал разошёлся бы с ним молча.
 *
 * Режим детерминизма §17.2 действует и на тест: `Math.*` кроме разрешённых не зовётся, эталоны —
 * числа, а не вычисления.
 */
import { describe, expect, it } from 'vitest';

// Через бочку, а не по путям модулей: реэкспорт §17.1 — объявленный контракт карточки, а внутри
// `packages/core` у кодека нет ни одного другого потребителя. Пропавшая строка бочки всплыла бы
// только в `core.worker.ts` (T-0.6.2) — за границей дня.
import type { Fitness, GroupTelemetry } from '../src/index';
import { UNEVALUATED, emptyTelemetry, packFitness, packTelemetry, unpackFitness, unpackTelemetry } from '../src/index';

import { TEST_BIOME, testBiome, testLayout } from './fixtures/wave';

/** Образец геометрии записи: длины массивов у телеметрии эталонной расстановки (C6, §17.7). */
const sample = emptyTelemetry(testLayout(), testBiome);

/**
 * Запись, у которой ВСЕ 26 полей заполнены разными числами подряд, начиная с `base`.
 *
 * Значения идут одним счётчиком по порядку полей C6 — и это главное свойство фикстуры: при ошибке
 * шага или перестановке полей прочитанное число не совпадёт с записанным ни в одной позиции,
 * тогда как при одинаковых значениях (или нулях в полях фазы 2) ошибка прошла бы молча.
 *
 * Порядок вычисления полей литерала — порядок их записи в исходнике, поэтому счётчик раздаёт числа
 * ровно в порядке C6.
 */
function fillLike(shape: GroupTelemetry, base: number): GroupTelemetry {
  let next = base;
  const arr = (length: number): Int32Array => {
    const a = new Int32Array(length);
    for (let i = 0; i < length; i++) {
      next++;
      a[i] = next;
    }
    return a;
  };
  const num = (): number => {
    next++;
    return next;
  };
  return {
    deathsByTower: arr(shape.deathsByTower.length),
    leakByRoute: arr(shape.leakByRoute.length),
    damageByType: arr(shape.damageByType.length),
    damageByTower: arr(shape.damageByTower.length),
    zoneTicksByTower: arr(shape.zoneTicksByTower.length),
    hitsByTower: arr(shape.hitsByTower.length),
    hitByTowerSurvived: arr(shape.hitByTowerSurvived.length),
    shotsByTower: arr(shape.shotsByTower.length),
    shotsAtDecoyByTower: arr(shape.shotsAtDecoyByTower.length),
    retargetsByTower: arr(shape.retargetsByTower.length),
    cloakedTicksByTower: arr(shape.cloakedTicksByTower.length),
    towerDamageByTower: arr(shape.towerDamageByTower.length),
    chokeWaitTicksByLandmark: arr(shape.chokeWaitTicksByLandmark.length),
    healedHp: num(),
    fragmentsSpawned: num(),
    sporesHatched: num(),
    undergroundTicks: num(),
    burrowCount: num(),
    idleTicks: num(),
    stuck: num(),
    survivedAtCap: num(),
    count: num(),
    damageTaken: num(),
    sumActiveTicks: num(),
    sumMaxPathFracPermille: num(),
    sumLifetimeCappedTicks: num(),
  };
}

/** Начала счётчиков трёх записей: разведены так, чтобы диапазоны не пересекались. */
const BASES = [1000, 2000, 3000];

/**
 * Абсолютные позиции проводного формата — выписаны числами, а не посчитаны кодеком.
 *
 * Round-trip и шаг между записями меряют кодек им же самим: `packTelemetry` и `unpackTelemetry`
 * читают перечень полей дважды, и согласованная перестановка двух массивов ОДИНАКОВОЙ длины
 * (`hitsByTower` ↔ `shotsByTower`) переживает обе проверки — обе стороны ошибутся одинаково и
 * сойдутся. Поэтому здесь эталон снаружи кодека: где в буфере лежит первое слово, где начинается
 * хвост чисел C6 и где стоит последнее поле записи.
 *
 * Числа держатся расстановки прототипа и биома крови: четыре башни (`deathsByTower`,
 * `damageByTower`, `zoneTicksByTower`, `hitsByTower`, `hitByTowerSurvived`, `shotsByTower`,
 * `shotsAtDecoyByTower`, `retargetsByTower`, `cloakedTicksByTower`, `towerDamageByTower`), четыре
 * маршрута, семь типов урона, шесть ориентиров и тринадцать чисел хвоста. Новая башня или новый
 * ориентир уронят проверку длины первой строкой — это громкий отказ, а не тихий сдвиг формата.
 */
const STRIDE = 70;

/** Первое слово хвоста чисел: `healedHp` — `STRIDE − 13` (C6). */
const HEALED_HP_AT = 57;

/** Последнее слово записи: `sumLifetimeCappedTicks` (C6). */
const LAST_AT = 69;

describe('T-0.6.1 · кодек плоских буферов протокола Worker', () => {
  it('Телеметрия переживает упаковку и распаковку на нескольких записях подряд', () => {
    const records = [fillLike(sample, BASES[0]), fillLike(sample, BASES[1]), fillLike(sample, BASES[2])];

    const packed = packTelemetry(records);
    const back = unpackTelemetry(packed, sample);

    expect(back).toEqual(records);

    // Шаг между записями: буфер трёх записей — это ровно три буфера одной, приставленных друг к
    // другу. Проверка стоит рядом с round-trip, потому что round-trip переживает ОБЩИЙ сдвиг шага:
    // упаковка и распаковка ошиблись бы одинаково и сошлись бы.
    const one = packTelemetry([records[0]]);
    expect(packed.length).toBe(one.length * records.length);
    expect(packed.subarray(0, one.length)).toEqual(one);
    expect(unpackTelemetry(one, sample)).toEqual([records[0]]);

    // Абсолютные позиции: эталон снаружи кодека. Иначе перестановка двух массивов одинаковой длины
    // в ОБЕИХ функциях сразу переживает и round-trip, и проверку шага.
    expect(one.length).toBe(STRIDE);
    expect(one[0]).toBe(records[0].deathsByTower[0]);
    expect(one[HEALED_HP_AT]).toBe(records[0].healedHp);
    expect(one[LAST_AT]).toBe(records[0].sumLifetimeCappedTicks);

    // И порядок полей целиком. `fillLike` раздаёт числа подряд в порядке C6 — значит, запись,
    // упакованная в том же порядке, обязана лечь в буфер возрастающей единичной цепочкой. Это
    // второе, независимое от кодека объявление порядка C6: любая перестановка блоков — в том числе
    // `hitsByTower` ↔ `shotsByTower`, которую не видит ни одна позиция выше, — рвёт цепочку.
    for (let i = 0; i < one.length; i++) {
      expect(one[i], `слово ${String(i)}`).toBe(BASES[0] + 1 + i);
    }
  });

  it('Записи разной геометрии в один буфер не упаковываются', () => {
    const other = emptyTelemetry({ biome: TEST_BIOME, towers: [], barriers: [], zones: [] }, testBiome);
    expect(() => packTelemetry([fillLike(sample, BASES[0]), other])).toThrow();
    // Хвост не кратен записи — обрезанный буфер обязан быть отказом, а не молчаливой потерей записи.
    expect(() => unpackTelemetry(packTelemetry([fillLike(sample, BASES[0])]).subarray(1), sample)).toThrow();
  });

  it('Значения приспособленности переживают упаковку и распаковку слот в слот', () => {
    const telemetry = fillLike(sample, BASES[0]);
    // Значения НЕ монотонны по слоту, и это главное в фикстуре: `[7321, 0, -1]` уже отсортирован по
    // убыванию, поэтому пересортировка слотов по значению в нём невидима — а кодек объявляет
    // обратное дословно («пишет то, что ему дали, слот в слот»), и §17.7 объявляет `fitnessValues`
    // как «0–15 элита, 16–63 = −1», то есть индекс слова ЕСТЬ слот популяции. Неоценённый слот
    // стоит в середине по той же причине: сжатие массива и реверс на такой фикстуре рвут проверку,
    // а на отсортированной проходят.
    const fitness: Fitness[] = [
      { value: 0, coreDamage: 0, progress: 0, lifetime: 0, absorbed: 0, penalty: 3000, telemetry },
      { value: 7321, coreDamage: 100, progress: 200, lifetime: 300, absorbed: 400, penalty: 0, telemetry },
      { value: UNEVALUATED, coreDamage: 0, progress: 0, lifetime: 0, absorbed: 0, penalty: 0, telemetry },
      { value: 4100, coreDamage: 50, progress: 60, lifetime: 70, absorbed: 80, penalty: 10, telemetry },
    ];

    const packed = packFitness(fitness);

    expect(packed.length).toBe(fitness.length);
    expect(unpackFitness(packed)).toEqual([0, 7321, -1, 4100]);
    // И поимённо: слот неоценённого — тот же, что был на входе. Проверка независима от предыдущей
    // строки: сравнение массивов целиком покраснело бы и от сдвига на единицу, а эта называет слот.
    expect(packed[2], 'неоценённый слот обязан остаться третьим').toBe(UNEVALUATED);
    expect(packed[1], 'лучший слот не переезжает в начало').toBe(7321);
  });
});
