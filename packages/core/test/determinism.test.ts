/**
 * T-0.1.7 · критерий приёмки дня 1: «два прогона с одним сидом → одинаковый хэш на 1 000 шагов;
 * смена сида меняет хэш» (ANTIGEN_PLAN.md §2, строка T-0.1, дословно).
 *
 * Файл — точка роста, а не одноразовая проверка. День 2 переигрывает критерий на `simulateWave` и
 * `hashWaveEnd` (D107) в этом же файле, дополняя его, а не переписывая: если тесты пробы отсюда
 * исчезнут, исчезнет и единственная проверка, которая ловит расхождение самого ГСЧ, — существа
 * `hashWaveEnd` покроют, а сдвиг последовательности `rng.sim` на пустом поле уже нет.
 *
 * Чего этот критерий на дне 1 не доказывает — сказано прямо в ANTIGEN_READINESS.md §4, строка дня 1:
 * существ ещё нет, поэтому «1 000 шагов» хэшируют только счётчик тика и состояние ГСЧ. Тесты
 * написаны так, чтобы это ограничение было видно из их текста, а не выяснялось на дне 2.
 *
 * Все эталонные значения выписаны числами (режим детерминизма §17.2: в тестах ядра `Math.*`
 * запрещён так же, как в исходнике). Шестнадцатеричные эталоны получены отдельной реализацией по
 * листингам GDD §17.3 (`Sfc32`, `splitmix32`, `stream`) и §17.4 (FNV-1a, 64-lite), а не прогоном
 * проверяемого модуля. Сид потока `sim` для `(master = 305419896, 1, 0, 0)` в той реализации вышел
 * тем же числом 3276372471, которое уже принято тестом `rng.test.ts`, — значит цепочка
 * `fnv1a32Words(Int32Array.of(master, ...idx), fnv1a32Str(name))` в ней воспроизведена верно.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import { stream } from '../src/rng/sfc32';
import { runDeterminismProbe } from '../src/sim/probe';

/** Данные биомов лежат агрегатом: ключ объекта совпадает с `id` записи (таблица «Скелет репозитория»). */
const bloodstreamJson: BiomeJson = biomesJson['biome:bloodstream'];
const bloodstream = loadBiome(bloodstreamJson);

/** Сид забега из примера реплея C13 (0x12345678); им же сидированы векторы `hash.test.ts` и `rng.test.ts`. */
const MASTER = 305419896;

/** Длина пробы из критерия приёмки плана: ровно 1 000 шагов. */
const PROBE_TICKS = 1000;

/** Эталоны отдельной реализации: `runDeterminismProbe(bloodstream, MASTER, N)` для N = 1000 и N = 999. */
const PROBE_1000 = '0f992f9951757970';
const PROBE_999 = 'ecc89c911ad18aee';

describe('T-0.1.7 · проба детерминизма', () => {
  it('Два прогона с одним сидом дают одинаковый хэш на 1 000 шагов', () => {
    const first = runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS);
    const second = runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS);

    expect(first).toBe(second);
    // 64-lite — ровно 16 hex нижнего регистра (§17.4): ширина значима, ведущие нули не срезаются.
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });

  it('смена сида меняет хэш', () => {
    const base = runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS);

    // Соседний сид: смена одного младшего бита обязана расходить всю последовательность, иначе
    // `splitmix32` не размазывает сид и близкие забеги пошли бы почти одинаково (§17.3).
    expect(runDeterminismProbe(bloodstream, MASTER + 1, PROBE_TICKS)).not.toBe(base);
    // И далёкий сид — на случай, если расхождение соседних окажется совпадением одного вектора.
    expect(runDeterminismProbe(bloodstream, 1, PROBE_TICKS)).not.toBe(base);
  });

  it('хэш пробы совпадает с эталоном отдельной реализации', () => {
    // Эталон пришпиливает состав пробы целиком: поток `stream(seed, "sim", 1, 0, 0)`, ровно один
    // розыгрыш `permille()` на тик, нумерация тиков **с нуля** (D189, T-0.2.5: первый исполненный
    // тик волны — нулевой, и проба считает так же) и порядок слов «тик, затем четыре слова
    // состояния ГСЧ». Любая «эквивалентная» переделка любого из четырёх пунктов роняет этот тест —
    // и правильно делает: T-0.1.8 сверяет с этим же значением WebKit, а день 2 наследует поток.
    expect(runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS)).toBe(PROBE_1000);
  });

  it('число шагов входит в хэш', () => {
    // Иначе проба, оборвавшаяся на шаге раньше, выдала бы тот же хэш, что и полная.
    expect(runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS - 1)).toBe(PROBE_999);
    expect(PROBE_999).not.toBe(PROBE_1000);
  });

  it('проба не зависит от чужих потоков и от порядка прогонов', () => {
    // Потоки независимы по построению (§17.3): розыгрыши `rng.evo` между прогонами не должны
    // сдвигать `rng.sim`. Модульное состояние в пробе поймалось бы именно здесь.
    const first = runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS);

    const evo = stream(MASTER, 'evo', 0);
    for (let i = 0; i < 100; i++) evo.int(64);

    expect(runDeterminismProbe(bloodstream, MASTER, PROBE_TICKS)).toBe(first);
  });
});
