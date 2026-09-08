/**
 * FNV-1a — измерительный прибор ядра (GDD §17.4, C13).
 *
 * Хэш заведён раньше ГСЧ, потому что `stream()` из §17.3 сидируется именно им:
 * `splitmix32(fnv1a32Words(Int32Array.of(master, ...idx), fnv1a32Str(name)))`.
 *
 * Три вещи здесь — не стиль, а контракт:
 *
 * 1. `fnv1a32Words` идёт по 32-битным словам, а не по байтам: §17.4 объясняет это независимостью
 *    от порядка байтов. Побайтовый проход по тому же буферу даёт другое число и разваливает
 *    сверку Node и WebKit (T-0.1.8), а с ней реплеи и чекпоинты.
 * 2. Умножение — `Math.imul` (§17.2, «умножение в хэшах»): обычное `*` ушло бы в float64 и
 *    потеряло младшие биты на произведениях больше 2^53.
 * 3. Оба прохода возвращают u32 (`>>> 0`), а не знаковый Int32: значение печатается в hex и
 *    сравнивается между движками.
 *
 * `hashState` и `hashWaveEnd` (D107: потиковый хэш узкий, хэш конца волны шире) дописаны в этот же
 * файл T-0.2.5; `hashLayout` — на дне 9. Пара offset basis у них та же, что здесь.
 */

import type { SimState } from '../sim/state';

// §17.4 дословно: offset basis, простое число FNV и второй offset basis для 64-lite.
export const FNV_OFFSET = 0x811c9dc5,
  FNV_PRIME = 0x01000193,
  FNV_OFFSET_B = 0x9747b28c;

/**
 * Байтовый проход по ASCII-строке (§17.4). Пользователи — `rng.daily` (§17.3), `contentHash`
 * (§17.1) и имя потока в `stream()`.
 *
 * @param s строка ASCII; для символов вне ASCII `charCodeAt` вернёт код единицы UTF-16, а не байт
 * @param h начальное значение: позволяет продолжить хэш, а не начать его заново
 * @returns u32
 */
export function fnv1a32Str(s: string, h = FNV_OFFSET): number {
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return h >>> 0;
}

/**
 * Пословный проход по `Int32Array` (§17.4): один раунд на 32-битное слово, а не четыре на байты.
 * Это и есть «хэш по конкатенации типизированных массивов» C13.
 *
 * @param a слова состояния; отрицательные читаются как u32 — важен бит-в-бит, а не знак
 * @param h начальное значение: цепочка проходов и второй offset basis для 64-lite
 * @returns u32
 */
export function fnv1a32Words(a: Int32Array, h = FNV_OFFSET): number {
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], FNV_PRIME);
  return h >>> 0;
}

/** u32 в ровно восемь hex нижнего регистра: ведущие нули значимы, строка склеивается по позиции. */
function hex8(u32: number): string {
  return u32.toString(16).padStart(8, '0');
}

/**
 * «FNV-1a 64-lite» для реплеев, чекпоинтов и лидербордов (§17.4, C13): два независимых
 * 32-битных прохода с разными offset basis, записанные как 16 hex.
 *
 * Порядок половин зафиксирован: первые восемь hex — проход с `FNV_OFFSET`, последние восемь — с
 * `FNV_OFFSET_B`. День 2 кладёт в поле `b` записи события `WAVE_END` именно первый проход, то
 * есть первые 8 hex этой строки (T-0.2.3), и от порядка это зависит.
 *
 * Арность над `Int32Array` — решение T-0.1.3: §17.4 определяет 64-lite через `hashState`, но
 * `SimState` появляется только на дне 2. День 2 добавляет `hashState`/`hashWaveEnd` поверх той
 * же пары basis, не меняя эту функцию.
 */
export function hash64lite(a: Int32Array): string {
  return hex8(fnv1a32Words(a, FNV_OFFSET)) + hex8(fnv1a32Words(a, FNV_OFFSET_B));
}

/**
 * Потиковый хэш состояния волны — листинг GDD §17.4 **дословно** (шаг 6 порядка тика, D28/D73).
 *
 * Состав узкий и таким задуман (D101, уточнено D107): три скаляра, все колонки существ по префиксу
 * `count`, все колонки башен целиком, HP барьеров и состояние `rng.sim`. Счётчики волны, очередь
 * спавна, тепловые карты и телеметрия сюда **не входят** — их покрывает `hashWaveEnd`, и путать
 * две функции нельзя: расхождение в очереди спавна потиковым хэшем не видно.
 *
 * Порядок слов — это и есть хэш. После первой золотой фикстуры дня 10 (T-0.10.3) любая
 * перестановка обесценит реплеи, ничего не изменив в игре, поэтому здесь не «эквивалентная»
 * запись листинга, а он сам: сначала `tick`, `coreHp`, `count`, затем колонки существ в порядке
 * `CreatureColumn` (18 колонок, D186), затем колонки башен в порядке `TowerColumn` (7 колонок),
 * затем `barrierHp`, затем `rng.s`. Закреплено тестами `packages/core/test/sim.test.ts`.
 *
 * `col.subarray(0, count)` — вид, а не копия, но объект вида всё же аллоцируется; поэтому в тике
 * функция зовётся только под флагом `SimState.hashEveryTick` (§17.4: «Хэш каждого тика включается
 * флагом `hashEveryTick` в тестах, `sim-cli` и верификации реплеев»), а не на каждом шаге.
 *
 * @param s состояние волны
 * @param basis начальное значение: `FNV_OFFSET` — первая половина 64-lite, `FNV_OFFSET_B` — вторая
 * @returns u32
 */
export function hashState(s: SimState, basis = FNV_OFFSET): number {
  let h = fnv1a32Words(Int32Array.of(s.tick, s.coreHp, s.creatures.count), basis);
  for (const col of s.creatures.columns) h = fnv1a32Words(col.subarray(0, s.creatures.count), h);
  for (const col of s.towers.columns) h = fnv1a32Words(col, h);
  return fnv1a32Words(s.rng.s, fnv1a32Words(s.barrierHp, h));
}

/**
 * Слова, которыми `hashWaveEnd` продолжает `hashState`, — состав и порядок задаёт **D188**:
 * весь `spawnQueue`, затем пять счётчиков в порядке D101, затем два зарезервированных нуля.
 *
 * Пять счётчиков D101 — `alive`, `spawned`, `leaked`, `killed`, `pendingGroups`; имена `spawned` и
 * `leaked` означают **биомассу** (§8.17: `spawnedBiomass: state.spawned`, `leakedBiomass:
 * state.leaked`), поэтому в состоянии им отвечают `spawnedBiomass` и `leakedBiomass` (D175).
 * `leakedCount` и `coreDamage` в пятёрку не входят: D188 перечисляет ровно пять.
 *
 * Два нуля — резерв под «оставшиеся волны зон» и «кулдауны вакцин» из D107. В фазе 0 этих величин
 * в состоянии нет вовсе (зоны живут в `Layout`, вакцин в ядре нет), но без резерва их появление в
 * фазах 1–2 сдвинуло бы состав слов задним числом и обесценило все золотые фикстуры дня 10.
 */
function waveEndPass(s: SimState, basis: number): number {
  let h = hashState(s, basis);
  h = fnv1a32Words(s.spawnQueue, h);
  h = fnv1a32Words(Int32Array.of(s.alive, s.spawnedBiomass, s.leakedBiomass, s.killed, s.pendingGroups), h);
  return fnv1a32Words(Int32Array.of(0, 0), h);
}

/**
 * Хэш конца волны (D107, D188) — та же форма 64-lite, что у `hash64lite`: два прохода с разными
 * offset basis, записанные как 16 hex нижнего регистра (§17.4).
 *
 * Именно он сравнивается в тесте детерминизма, в чекпоинтах реплея и при сверке прогонов: потиковый
 * `hashState` для этого слишком узок. Считается один раз после последнего тика — это работа
 * `simulateWave` (T-0.2.6), которая кладёт результат в поле `WaveResult.hash` (D164: `string`,
 * 16 hex) и первые восемь hex — в поле `b` записи события `WAVE_END`.
 *
 * @param s состояние волны после последнего тика
 * @returns 16 hex нижнего регистра
 */
export function hashWaveEnd(s: SimState): string {
  return hex8(waveEndPass(s, FNV_OFFSET)) + hex8(waveEndPass(s, FNV_OFFSET_B));
}
