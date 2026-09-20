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
 *
 * **T-0.2.6 дописала второй блок** — тот же критерий, переигранный с существами на 1000 и 2400
 * тиках (§17.9). Тесты пробы при этом остались: волна из `rng.sim` в фазе 0 не тянет ни одного
 * розыгрыша (споры — фаза 2), поэтому сдвиг самой последовательности ГСЧ ловит только проба.
 * Эталонных чисел во втором блоке нет и быть не может: хэш волны считается по состоянию, которое
 * отдельной реализацией не воспроизводится, — там проверяется совпадение прогонов между собой,
 * расхождение при смене сида и ширина строки (D164).
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import { hashWaveEnd } from '../src/hash/fnv';
import { stream } from '../src/rng/sfc32';
import type { Action } from '../src/sim/actions';
import { EVENT_STRIDE, EventType } from '../src/sim/events';
import { runDeterminismProbe } from '../src/sim/probe';
import { finishWave, simulateWave } from '../src/sim/simulate';
import type { SimState } from '../src/sim/state';
import { startWave } from '../src/sim/state';
import { stepWave } from '../src/sim/step';
import {
  TEST_BIOME,
  testContent,
  testLayout,
  testWaveSpec,
  testWaveSpecSkewed,
  testWaveSpecToCap,
} from './fixtures/wave';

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

/** Длина первого прогона §17.9: ровно 1 000 тиков волны. */
const WAVE_TICKS = 1000;

/** Ширина 64-lite (§17.4): 16 hex нижнего регистра, ведущие нули значимы. */
const HASH_64_LITE = /^[0-9a-f]{16}$/;

/** Пустой список действий — один на все прогоны: аллокация в цикле тиков запрещена (§17.2). */
const NO_ACTIONS: Action[] = [];

/**
 * Лок-степ ровно `ticks` тиков одной волны — та же пара `startWave` + `stepWave`, из которой
 * состоит `simulateWave`, и тот же путь, которым пойдёт представление (T-0.5.5).
 *
 * Почему не `simulateWave`: она числа тиков не принимает — волна кончается сама, когда никого не
 * осталось, либо на потолке биома (§8.17). Ровно 1 000 тиков §17.9 набираются только лок-степом, и
 * это не обход критерия: `simulateWave` покрыта прогоном на 2 400 тиках ниже, а отдельный тест
 * сверяет два пути между собой.
 */
function runWaveTicks(seed: number, ticks: number): SimState {
  const state = startWave(testContent, testLayout(), testWaveSpec(), seed);
  for (let tick = 0; tick < ticks; tick++) stepWave(state, NO_ACTIONS, 1);
  return state;
}

describe('T-0.2.6 · детерминизм волны с существами', () => {
  it('Два прогона с одним сидом дают одинаковый хэш на 1 000 тиков волны с существами', () => {
    const first = runWaveTicks(MASTER, WAVE_TICKS);
    const second = runWaveTicks(MASTER, WAVE_TICKS);

    expect(hashWaveEnd(first)).toBe(hashWaveEnd(second));
    expect(hashWaveEnd(first)).toMatch(HASH_64_LITE);

    // Прогон обязан идти по живым существам, иначе «1 000 тиков с существами» означало бы 1 000
    // тиков пустого поля: фикстура выпускает последнюю группу на 990-м тике (см. `fixtures/wave.ts`).
    expect(first.tick).toBe(WAVE_TICKS);
    expect(first.alive).toBeGreaterThan(0);
    expect(first.killed + first.leakedCount).toBeGreaterThan(0);
  });

  it('Два прогона с одним сидом дают одинаковый хэш на 2 400 тиках волны с существами', () => {
    const first = simulateWave(testContent, testLayout(), testWaveSpecToCap(), MASTER);
    const second = simulateWave(testContent, testLayout(), testWaveSpecToCap(), MASTER);

    // Потолок `bloodstream` — 2400 тиков (§4.2, C2). Волна доигрывается до него, потому что
    // группа-держатель фикстуры не выпускает никого и держит `pendingGroups > 0`.
    expect(first.ticks).toBe(2400);
    expect(first.ticks).toBe(testContent.biomes[TEST_BIOME].waveCapTicks);
    expect(first.hash).toBe(second.hash);
    expect(first.hash).toMatch(HASH_64_LITE);
    // «Живые на потолке» — не пустое множество: поздняя группа фикстуры доживает до конца.
    expect(first.survived).toBeGreaterThan(0);
  });

  it('смена сида меняет хэш волны с существами', () => {
    const base = simulateWave(testContent, testLayout(), testWaveSpec(), MASTER).hash;

    // В фазе 0 тик не делает ни одного розыгрыша `rng.sim` (споры — фаза 2, все ничьи разрешены
    // детерминированно), поэтому ход волны от сида не зависит вовсе, а хэш — зависит: состояние
    // потока входит в `hashState` последним слагаемым (§17.4). Тест проверяет именно это и не
    // притворяется проверкой «другой сид — другая волна»: она станет верной в фазе 2.
    expect(simulateWave(testContent, testLayout(), testWaveSpec(), MASTER + 1).hash).not.toBe(base);
    expect(simulateWave(testContent, testLayout(), testWaveSpec(), 1).hash).not.toBe(base);
  });

  it('WaveResult.hash — строка 16 hex, а не число (D164)', () => {
    const result = simulateWave(testContent, testLayout(), testWaveSpec(), MASTER);

    expect(typeof result.hash).toBe('string');
    expect(result.hash).toMatch(HASH_64_LITE);
    expect(result.hash).toHaveLength(16);
  });

  it('лок-степ и simulateWave дают один хэш конца волны', () => {
    // Критерий «кадр в кадр» дня 5 (D129) сводится к этому равенству: раннер зовёт `simulateWave`,
    // представление крутит `stepWave` лок-степом, и разойтись они не имеют права. Здесь оно
    // проверяется на той же волне и том же сиде — до дня 5, где ловить расхождение дороже.
    const result = simulateWave(testContent, testLayout(), testWaveSpec(), MASTER);
    const state = runWaveTicks(MASTER, result.ticks);

    expect(state.tick).toBe(result.ticks);
    expect(hashWaveEnd(state)).toBe(result.hash);
  });
});

describe('T-0.5.5 · конец волны пишет один слой ядра', () => {
  it('лок-степ через finishWave даёт тот же хэш и побайтово тот же поток events', () => {
    // Раннер и лок-степ — два вызывающих одной пары `startWave`/`stepWave`; с D251 у них общий и
    // конец волны. Тест доказывает, что вынос хвоста `simulateWave` в `finishWave` не тронул ни
    // одного наблюдаемого числа: ни хэша, ни числа тиков, ни единого слова журнала.
    //
    // Волна взята перекошенная (18 убитых против 6 утёкших): счётчики итога проверяются ниже, а на
    // волне с поровну разделёнными входами они равны и потому неразличимы (см. `fixtures/wave.ts`).
    const runner = simulateWave(testContent, testLayout(), testWaveSpecSkewed(), MASTER);

    const state = startWave(testContent, testLayout(), testWaveSpecSkewed(), MASTER);
    const cap = testContent.biomes[TEST_BIOME].waveCapTicks;
    // Условие §8.17 дословно — то же, которым живёт `WaveLoop.done` представления (T-0.5.5).
    while (state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)) stepWave(state, NO_ACTIONS, 1);
    const looped = finishWave(state);

    expect(looped.ticks).toBe(runner.ticks);
    expect(looped.hash).toBe(runner.hash);
    expect(looped.hash).toMatch(HASH_64_LITE);
    // Побайтовое равенство журнала — вторая половина критерия D129, и именно она разъезжалась бы
    // молча: у лок-степа без `finishWave` поток кончался бы на запись `WAVE_END` короче.
    expect(looped.events.length).toBe(runner.events.length);
    let diff = -1;
    for (let i = 0; i < runner.events.length; i++) {
      if (looped.events[i] !== runner.events[i]) {
        diff = i;
        break;
      }
    }
    expect(diff, `первое расходящееся слово журнала (запись ${Math.trunc(diff / EVENT_STRIDE)})`).toBe(-1);

    // Журнал не пуст и кончается `WAVE_END`: сравнение двух пустых буферов зелено само по себе.
    expect(looped.events.length).toBeGreaterThan(EVENT_STRIDE);
    const at = looped.events.length - EVENT_STRIDE;
    expect(looped.events[at + 1]).toBe(EventType.WAVE_END);
    expect(looped.events[at]).toBe(looped.ticks);
    expect(looped.events[at + 5]).toBe(parseInt(looped.hash.slice(0, 8), 16) | 0);

    // Счётчики итога тоже собирает `finishWave`, а не хвост `simulateWave`, — и сверяются они с
    // СОСТОЯНИЕМ волны, а не с раннером: раннер зовёт ту же `finishWave` (D251), поэтому обе
    // стороны меняются одинаково, и перепутанные местами поля прошли бы такую сверку насквозь.
    // Состояние — независимый источник: `killed` и `leakedCount` считает шаг тика.
    expect(state.killed, 'волна перекошена: убитых и утёкших разное число').not.toBe(state.leakedCount);
    expect(looped.killed).toBe(state.killed);
    expect(looped.leaked).toBe(state.leakedCount);
    expect(looped.survived).toBe(state.alive);
    expect(looped.leakedBiomass).toBe(state.leakedBiomass);
    expect(looped.spawnedBiomass).toBe(state.spawnedBiomass);
    // `coreDamage` — из своего счётчика, а не из соседнего: при штатном делителе утечки (D22,
    // `leakDamageDivisor = 1`) он численно совпадает с `leakedBiomass`, и подмена источника прошла
    // бы любую сверку с числом. Что совпадение — следствие делителя, а не тождество полей,
    // проверяет `sim.test.ts` на контенте с делителем 2.
    expect(looped.coreDamage).toBe(state.coreDamage);
    // Остальное сверяется с раннером: это проверка переноса, а не счёта.
    expect(looped.telemetry).toEqual(runner.telemetry);
    expect(looped.total).toEqual(runner.total);
  });
});
