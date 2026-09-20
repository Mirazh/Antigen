/**
 * Кодек плоских буферов протокола Worker (D216, D264, §17.7, C13).
 *
 * Сообщение `evolved` возвращает в главный поток не объекты, а буферы: `fitnessValues` —
 * «Int32Array 64: 0–15 элита, 16–63 = −1», `telemetry` — «64 записей `GroupTelemetry` плоско, **в
 * порядке полей C6**». Оба рождаются здесь и только здесь: порядок упаковки D216 требует задать
 * кодеком ЯВНО и не выводить из перечисления свойств объекта — перестановка свойств в литерале
 * `emptyTelemetry` тогда молча сдвинула бы проводной формат.
 *
 * Почему буферы, а не структуры. Телеметрия поколения — это 64 записи по 26 полей, половина из
 * которых массивы: структурное клонирование такого дерева на каждое поколение стоит дороже самой
 * оценки, а плоский `Int32Array` уезжает `transfer`ом без копии вовсе (колонка `transfer` §17.7,
 * D264).
 *
 * Геометрия записи (сколько башен, маршрутов, типов урона и ориентиров) в буфер НЕ пишется: она
 * одна на весь забег и известна обеим сторонам из расстановки и биома. Распаковке она приходит
 * образцом — готовой пустой записью `emptyTelemetry(layout, biome)`, у которой длины массивов уже
 * правильные (D208). Собственного счёта длин здесь нет намеренно: вторая копия арифметики C6
 * разошлась бы с `emptyTelemetry` молча, и разошлась бы ровно на смене биома.
 */

import type { Fitness } from '../evolve/fitness';
import type { GroupTelemetry } from '../sim/telemetry';
import { emptyTelemetryLike } from '../sim/telemetry';

/**
 * Числовых полей записи — хвост объявления C6 от `healedHp` до `sumLifetimeCappedTicks`.
 *
 * Единственное число раскладки, которое нельзя взять у образца: у чисел нет длины. Его держит
 * проверка `packTelemetry` — упакованная запись обязана занять ровно `telemetryStride` слов, и
 * пропущенное поле обрывает упаковку отказом, а не молча.
 */
const TELEMETRY_SCALARS = 13;

/**
 * Слов на одну запись телеметрии: все массивы записи подряд плюс все её числа.
 *
 * Считается по образцу, а не по константам: длины массивов задаёт контент (башни расстановки,
 * ориентиры биома), и выписанное здесь число разошлось бы с ним на первой же новой башне.
 */
function telemetryStride(shape: GroupTelemetry): number {
  return (
    shape.deathsByTower.length +
    shape.leakByRoute.length +
    shape.damageByType.length +
    shape.damageByTower.length +
    shape.zoneTicksByTower.length +
    shape.hitsByTower.length +
    shape.hitByTowerSurvived.length +
    shape.shotsByTower.length +
    shape.shotsAtDecoyByTower.length +
    shape.retargetsByTower.length +
    shape.cloakedTicksByTower.length +
    shape.towerDamageByTower.length +
    shape.chokeWaitTicksByLandmark.length +
    TELEMETRY_SCALARS
  );
}

/** Ёмкость не кратна записи — буфер испорчен, и тихо потерять хвост нельзя. */
function checkLength(words: number, stride: number): void {
  if (stride <= 0) {
    throw new RangeError('unpackTelemetry: образец записи пуст — длины массивов берутся из расстановки и биома (C6)');
  }
  if (words % stride !== 0) {
    throw new RangeError(`unpackTelemetry: ${words} слов не кратны записи в ${stride} слов (§17.7, D216)`);
  }
}

/**
 * Записи телеметрии → плоский `Int32Array` в порядке полей C6 (D216).
 *
 * Все записи обязаны быть одной геометрии: их длины задаёт одна расстановка и один биом, и запись
 * с чужими длинами означает смешанные забеги, а не повод обрезать. Пустой список даёт пустой буфер.
 */
export function packTelemetry(list: readonly GroupTelemetry[]): Int32Array {
  if (list.length === 0) return new Int32Array(0);
  const stride = telemetryStride(list[0]);
  const out = new Int32Array(stride * list.length);
  let at = 0;
  for (const record of list) {
    const start = at;
    at = writeArray(out, at, record.deathsByTower);
    at = writeArray(out, at, record.leakByRoute);
    at = writeArray(out, at, record.damageByType);
    at = writeArray(out, at, record.damageByTower);
    at = writeArray(out, at, record.zoneTicksByTower);
    at = writeArray(out, at, record.hitsByTower);
    at = writeArray(out, at, record.hitByTowerSurvived);
    at = writeArray(out, at, record.shotsByTower);
    at = writeArray(out, at, record.shotsAtDecoyByTower);
    at = writeArray(out, at, record.retargetsByTower);
    at = writeArray(out, at, record.cloakedTicksByTower);
    at = writeArray(out, at, record.towerDamageByTower);
    at = writeArray(out, at, record.chokeWaitTicksByLandmark);
    out[at] = record.healedHp;
    out[at + 1] = record.fragmentsSpawned;
    out[at + 2] = record.sporesHatched;
    out[at + 3] = record.undergroundTicks;
    out[at + 4] = record.burrowCount;
    out[at + 5] = record.idleTicks;
    out[at + 6] = record.stuck;
    out[at + 7] = record.survivedAtCap;
    out[at + 8] = record.count;
    out[at + 9] = record.damageTaken;
    out[at + 10] = record.sumActiveTicks;
    out[at + 11] = record.sumMaxPathFracPermille;
    out[at + 12] = record.sumLifetimeCappedTicks;
    at += TELEMETRY_SCALARS;
    if (at - start !== stride) {
      throw new RangeError(
        `packTelemetry: запись заняла ${at - start} слов при шаге ${stride} — геометрия записей C6 разная`,
      );
    }
  }
  return out;
}

/**
 * Плоский буфер → записи телеметрии (D216).
 *
 * @param buf буфер из поля `telemetry` сообщения `evolved`
 * @param shape образец геометрии — `emptyTelemetry(layout, biome)` той же расстановки и биома
 */
export function unpackTelemetry(buf: Int32Array, shape: GroupTelemetry): GroupTelemetry[] {
  const stride = telemetryStride(shape);
  checkLength(buf.length, stride);
  const list: GroupTelemetry[] = [];
  let at = 0;
  while (at < buf.length) {
    const record = emptyTelemetryLike(shape);
    at = readArray(buf, at, record.deathsByTower);
    at = readArray(buf, at, record.leakByRoute);
    at = readArray(buf, at, record.damageByType);
    at = readArray(buf, at, record.damageByTower);
    at = readArray(buf, at, record.zoneTicksByTower);
    at = readArray(buf, at, record.hitsByTower);
    at = readArray(buf, at, record.hitByTowerSurvived);
    at = readArray(buf, at, record.shotsByTower);
    at = readArray(buf, at, record.shotsAtDecoyByTower);
    at = readArray(buf, at, record.retargetsByTower);
    at = readArray(buf, at, record.cloakedTicksByTower);
    at = readArray(buf, at, record.towerDamageByTower);
    at = readArray(buf, at, record.chokeWaitTicksByLandmark);
    record.healedHp = buf[at];
    record.fragmentsSpawned = buf[at + 1];
    record.sporesHatched = buf[at + 2];
    record.undergroundTicks = buf[at + 3];
    record.burrowCount = buf[at + 4];
    record.idleTicks = buf[at + 5];
    record.stuck = buf[at + 6];
    record.survivedAtCap = buf[at + 7];
    record.count = buf[at + 8];
    record.damageTaken = buf[at + 9];
    record.sumActiveTicks = buf[at + 10];
    record.sumMaxPathFracPermille = buf[at + 11];
    record.sumLifetimeCappedTicks = buf[at + 12];
    at += TELEMETRY_SCALARS;
    list.push(record);
  }
  return list;
}

/** Массив записи подряд, без разделителей: длину знает обратная сторона по образцу. */
function writeArray(out: Int32Array, at: number, src: Int32Array): number {
  out.set(src, at);
  return at + src.length;
}

/** Обратное чтение того же куска: длина берётся у приёмника, размеренного образцом. */
function readArray(buf: Int32Array, at: number, dst: Int32Array): number {
  dst.set(buf.subarray(at, at + dst.length));
  return at + dst.length;
}

/**
 * Приспособленность → `fitnessValues`: по слову на слот популяции (§17.7, §17.6).
 *
 * `Fitness` целиком по проводу не едет и ехать не должен: §17.7 объявляет `fitnessValues` как
 * «Int32Array 64: 0–15 элита, 16–63 = −1», а телеметрия идёт отдельным буфером. Пять промилльных
 * слагаемых (`coreDamage`, `progress`, `lifetime`, `absorbed`, `penalty`) остаются на стороне
 * Worker: главному потоку нужна оценка — её показывает лаборатория и её же кладёт в чекпоинт реплея
 * base64-строкой (§17.6), — а слагаемые читает только сам конвейер поколения.
 *
 * Переупорядочивание слотов здесь не делается: «0–15 элита, 16–63 = −1» — это форма, в которой
 * `evolve` уже отдал массив (§8.17). Кодек пишет то, что ему дали, слот в слот.
 */
export function packFitness(fitness: readonly Fitness[]): Int32Array {
  const out = new Int32Array(fitness.length);
  for (let i = 0; i < fitness.length; i++) out[i] = fitness[i].value;
  return out;
}

/**
 * `fitnessValues` → значения приспособленности по слотам.
 *
 * Возвращаются числа, а не записи `Fitness`: собрать запись из одного значения нельзя, а запись с
 * нулями вместо слагаемых была бы тихой ложью — ровно того же класса, что общий экземпляр
 * `UNEVALUATED`, запрещённый D208.
 */
export function unpackFitness(values: Int32Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) out.push(values[i]);
  return out;
}
