/**
 * T-0.2.3 · состояние волны: колонки, слоты, журнал событий, телеметрия.
 *
 * **Это первый файл дня, который замораживает хэш.** С T-0.2.5 состояние волны попадает в
 * `hashState`, с T-0.2.6 — в `hashWaveEnd`, а после дня 10 обе величины становятся золотыми
 * фикстурами. Поэтому здесь проверяется не «работает ли», а «зафиксировано ли»: порядок колонок
 * существа и башни, раскладка очереди спавна, порядок шести полей записи события и `EVENT_STRIDE`,
 * числовые коды `CreatureState` и `TargetPriority`, деривация потока волны. Каждая такая проверка
 * ссылается на источник — §17.5, D75, D94, D116, D174, D176 — и падает, если кто-то переставит
 * значения «эквивалентно».
 *
 * Эталонных значений хэша тут нет: `hashState` заводит T-0.2.5. Проверяется то, из чего он
 * считается.
 *
 * Режим детерминизма (§17.2) действует и на тест: `Math.*` кроме разрешённых не зовётся, эталоны
 * выписаны числами.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import type { ContentIndex, GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import { buildFlowField } from '../src/flowfield/flowfield';
import { GENE } from '../src/genome/genome';
import { wildTypeGenome } from '../src/genome/genome';
import { flowFieldClass } from '../src/genome/phenotype';
import { CellType, applyLayout, makeGrid } from '../src/grid/grid';
import { Sfc32, splitmix32, stream } from '../src/rng/sfc32';
import { EVENT_STRIDE, EventType, pushEvent } from '../src/sim/events';
import type { Layout, TowerInstance } from '../src/sim/layout';
import { TARGET_PRIORITIES, targetPriorityCode } from '../src/sim/layout';
import type { SimState } from '../src/sim/state';
import {
  CREATURE_COLUMN_COUNT,
  CreatureColumn,
  CreatureState,
  FLOW_VARIANT,
  FLOW_VARIANTS,
  SPAWN_STRIDE,
  SpawnColumn,
  TOWER_COLUMN_COUNT,
  TowerColumn,
  allocSlot,
  flowDir,
  freeSlot,
  startWave,
} from '../src/sim/state';
import type { GroupTelemetry } from '../src/sim/telemetry';
import { bakeTowerField } from '../src/sim/towers';
import { stepWave } from '../src/sim/step';
import { accumulate, collectTelemetry, emptyTelemetry, lifetimeNormTicks, sumTelemetry } from '../src/sim/telemetry';
import type { WaveSpec } from '../src/sim/wave-spec';

const content: ContentIndex = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

const bloodstream = content.biomes['biome:bloodstream'];
const CELLS = bloodstream.width * bloodstream.height;

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в `determinism.test.ts`. */
const SEED = 305419896;

/**
 * Клетка `buildable` первого ряда: башня и барьер встают на неё, не перекрывая путь (§5.2 — сам
 * запрет проверяет `canPlace`, здесь нужна только клетка, которую наложение расстановки обязано
 * пометить).
 */
const TOWER_CELL = { x: 2, y: 1 };
const BARRIER_CELL = { x: 4, y: 1 };

function tower(id: number, type: string, x: number, y: number): TowerInstance {
  const data = content.towers[type];
  return { id, type, x, y, a: 0, b: 0, priority: data.priority, hp: data.hp, disabledTicks: 0, invested: data.cost };
}

/** Расстановка из двух башен и одного барьера — минимум, на котором видно наложение на сетку. */
function testLayout(): Layout {
  return {
    biome: 'biome:bloodstream',
    towers: [
      tower(0, 'tower:macrophage', TOWER_CELL.x, TOWER_CELL.y),
      tower(1, 'tower:mast_cell', TOWER_CELL.x + 8, TOWER_CELL.y),
    ],
    barriers: [{ id: 0, x: BARRIER_CELL.x, y: BARRIER_CELL.y, hp: 400, a: 0, b: 0 }],
    zones: [],
  };
}

/** Геном дикого типа с одним изменённым геном — второй класс поля, отличный от дикого. */
function fasterGenome(): Int32Array {
  const g = wildTypeGenome(content);
  g[GENE.speed] = 1500;
  return g;
}

/**
 * Волна из двух групп: дикий тип с входа 0 без задержки и «быстрые» с входа 1 через 10 тиков.
 * `biomassBudget` взят с запасом — ёмкость колонок считается от него (§17.5).
 */
function testSpec(): WaveSpec {
  return {
    wave: 1,
    biomassBudget: 120,
    groups: [
      { genome: wildTypeGenome(content), count: 3, spawnIndex: 0, delayTicks: 0 },
      { genome: fasterGenome(), count: 2, spawnIndex: 1, delayTicks: 10 },
    ],
    fallback: false,
  };
}

function newState(): SimState {
  return startWave(content, testLayout(), testSpec(), SEED);
}

/**
 * Расстановка без единой башни — вход теста свёртки поштучного времени. Башни там были бы шумом:
 * они стреляют на том же тике и меняют HP существ, которым тест назначил судьбу вручную.
 */
function bareLayout(): Layout {
  return { biome: 'biome:bloodstream', towers: [], barriers: [], zones: [] };
}

/**
 * Волна свёртки поштучного времени: ДВЕ группы с разными геномами, у обеих `delayTicks` заведомо
 * больше прогоняемого тика — спавн в этот тик никого не выпускает, и слоты остаются за теми
 * существами, которых расставит сам тест.
 *
 * Групп именно две, а не одна. `sumLifetimeCappedTicks` — величина по геному, то есть по группе
 * (D205), а на волне из одной группы запись вклада в телеметрию группы 0 неотличима от записи в
 * телеметрию СВОЕЙ группы на всех трёх точках свёртки сразу. Второй геном — `fasterGenome`,
 * поэтому и классов два (C3): подмена `groupIndex` на номер класса тоже перестаёт быть незаметной.
 */
function foldSpec(): WaveSpec {
  return {
    wave: 1,
    biomassBudget: 120,
    groups: [
      { genome: wildTypeGenome(content), count: 3, spawnIndex: 0, delayTicks: 500 },
      { genome: fasterGenome(), count: 2, spawnIndex: 0, delayTicks: 500 },
    ],
    fallback: false,
  };
}

/**
 * Геном «сони»: `latency` 2,5 с и `choke_pause` 1,5 с. Оба флаговых гена заведомо выше своих
 * порогов правила 9 (0,5 с и 0,3 с, D204), поэтому `dormant` держится 50 тиков, а `waiting` — 30.
 *
 * Нужен затем, чтобы два ждущих состояния прожили прогон целиком: у дикого типа обе длительности
 * нулевые, и `transitionStep` выпустил бы существо в `moving` на первом же тике — проверка набора
 * состояний мерила бы тогда не тот набор, оставаясь зелёной.
 */
function sleeperGenome(): Int32Array {
  const g = wildTypeGenome(content);
  g[GENE.latency] = 2500;
  g[GENE.choke_pause] = 1500;
  return g;
}

/**
 * Волна из двух групп с разными геномами — значит, и с разными классами (C3), то есть с разными
 * фенотипами: дикий тип и «соня». `delayTicks` у обеих больше прогона, существ расставляет сам
 * тест, а не спавн.
 */
function stateSetSpec(): WaveSpec {
  return {
    wave: 1,
    biomassBudget: 120,
    groups: [
      { genome: wildTypeGenome(content), count: 2, spawnIndex: 0, delayTicks: 500 },
      { genome: sleeperGenome(), count: 2, spawnIndex: 0, delayTicks: 500 },
    ],
    fallback: false,
  };
}

/** Индекс клетки по координатам — та же формула, что в `makeGrid` (§5.1). */
function cellOf(x: number, y: number): number {
  return y * bloodstream.width + x;
}

// ── Критерий карточки ────────────────────────────────────────────────────────────────────────

it('освобождённый слот переиспользуется минимальным индексом', () => {
  const state = newState();
  const idCol = state.creatures.columns[CreatureColumn.id];
  const hpCol = state.creatures.columns[CreatureColumn.hp];
  const stateCol = state.creatures.columns[CreatureColumn.state];

  // Три спавна подряд занимают слоты 0, 1, 2 — свободного списка ещё нет, `count` растёт.
  expect(allocSlot(state)).toBe(0);
  expect(allocSlot(state)).toBe(1);
  expect(allocSlot(state)).toBe(2);
  expect(state.creatures.count).toBe(3);
  // `id` — монотонный счётчик волны (D75), а не индекс слота: первые три существа получили 0, 1, 2.
  expect([idCol[0], idCol[1], idCol[2]]).toEqual([0, 1, 2]);

  // Слоты заполнены хоть чем-то: это те самые данные, которые обязаны исчезнуть при освобождении.
  for (let slot = 0; slot < 3; slot++) {
    hpCol[slot] = 40 + slot;
    stateCol[slot] = CreatureState.moving;
    state.creatures.columns[CreatureColumn.cell][slot] = cellOf(1, 2);
    state.creatures.columns[CreatureColumn.pathFrac][slot] = 500;
  }

  // Освобождаются в «неудобном» порядке: сначала средний, потом первый. Free-list отсортирован,
  // поэтому следующий спавн обязан взять 0, а не 1 и не 3 (D75).
  freeSlot(state, 1);
  freeSlot(state, 0);

  // Слот обнуляется целиком: все колонки, а не только те, что читает автор кода.
  for (const slot of [0, 1]) {
    for (let col = 0; col < CREATURE_COLUMN_COUNT; col++) {
      expect(state.creatures.columns[col][slot], `колонка ${col} слота ${slot} не обнулена`).toBe(0);
    }
  }

  const reused = allocSlot(state);
  expect(reused).toBe(0);
  // `id` продолжает расти: переиспользованный слот получает четвёртый номер, а не нулевой.
  expect(idCol[0]).toBe(3);
  // `count` — верхняя граница занятых слотов и внутри волны не убывает: `hashState` хэширует
  // `subarray(0, count)` (§17.4), и откат границы сменил бы хэш на одинаковом состоянии.
  expect(state.creatures.count).toBe(3);

  expect(allocSlot(state)).toBe(1);
  expect(idCol[1]).toBe(4);
  // Свободных больше нет — очередь снова растёт вверх.
  expect(allocSlot(state)).toBe(3);
  expect(state.creatures.count).toBe(4);

  // Верхний занятый слот. Освобождение слота `count − 1` границу не двигает: `count` — верхняя
  // граница занятых слотов (D75), а `hashState` хэширует `subarray(0, count)` (§17.4), поэтому
  // откат границы дал бы другой хэш на одинаковом состоянии. Слот уходит в free-list и приходит
  // оттуда — а не тем же номером «сверху», как было бы после отката.
  freeSlot(state, 3);
  expect(state.creatures.count).toBe(4);
  expect(allocSlot(state)).toBe(3);
  expect(state.creatures.count).toBe(4);

  // Тот же критерий на ВОЗРАСТАЮЩЕМ порядке освобождения. Только он отделяет «минимальный по
  // индексу из отсортированного free-list» (D75) от «последний освобождённый»: на убывающем
  // порядке (1, затем 0) обычный стек отдаёт те же 0 и 1, и подмена политики была бы незаметна.
  const ascending = newState();
  expect(allocSlot(ascending)).toBe(0);
  expect(allocSlot(ascending)).toBe(1);
  expect(allocSlot(ascending)).toBe(2);
  freeSlot(ascending, 0);
  freeSlot(ascending, 1);
  expect(allocSlot(ascending)).toBe(0);
  expect(allocSlot(ascending)).toBe(1);
  expect(ascending.creatures.count).toBe(3);
});

// Имя повторяет критерий карточки минус скобки: `vitest -t` читает строку как регулярное
// выражение, и в `-t "emptyTelemetry() даёт ровно N полей, все нулевые"` пустая группа `()`
// схлопывается — регекс критерия находит именно это имя. Вставлять сюда слова («от расстановки и
// биома») нельзя: любая вставка рвёт совпадение, и команда критерия печатает «23 skipped» с кодом
// 0 — ловушка дня 2. Сигнатура при этом двухаргументная по D178, что проверяется телом теста, а не
// его именем.
//
// Число в имени — 26, а не 25: D205 дописал полем `sumLifetimeCappedTicks` и прямо сказал, что
// «число полей `GroupTelemetry` перестаёт быть 25», а D216 назвал его место — в конце, за тремя
// полями D76. Имя обязано говорить правду о том, что тест проверяет, поэтому оно сдвинуто вслед за
// нормой; критерий T-0.2.1 в списке задач всё ещё называет 25 и правится в документе, не здесь.
it('emptyTelemetry даёт ровно 26 полей, все нулевые', () => {
  const layout = testLayout();
  const tel = emptyTelemetry(layout, bloodstream);

  // Порядок полей — проводной контракт (§17.7: «64 записей GroupTelemetry плоско, в порядке полей
  // C6»), поэтому сверяется список целиком, а не только его длина: 21 поле объявления C6, `count`
  // (D173), три поля D76 и двадцать шестым — `sumLifetimeCappedTicks` (D205, D216). Список ловит
  // ровно ту ошибку, ради которой D216 и назвал порядок явно: поле, вставленное в середину,
  // развело бы проводной формат Worker, не тронув ни одного хэша.
  expect(Object.keys(tel)).toEqual([
    'deathsByTower',
    'leakByRoute',
    'damageByType',
    'damageByTower',
    'zoneTicksByTower',
    'hitsByTower',
    'hitByTowerSurvived',
    'shotsByTower',
    'shotsAtDecoyByTower',
    'retargetsByTower',
    'cloakedTicksByTower',
    'towerDamageByTower',
    'chokeWaitTicksByLandmark',
    'healedHp',
    'fragmentsSpawned',
    'sporesHatched',
    'undergroundTicks',
    'burrowCount',
    'idleTicks',
    'stuck',
    'survivedAtCap',
    'count',
    'damageTaken',
    'sumActiveTicks',
    'sumMaxPathFracPermille',
    'sumLifetimeCappedTicks',
  ]);
  expect(Object.keys(tel)).toHaveLength(26);

  // Длины массивов заданы числом башен, маршрутов, типов урона и ориентиров (C6) — ради этого
  // `emptyTelemetry` и принимает два аргумента (D178): на массивах нулевой длины проверка «все
  // поля нулевые» не проверяла бы ничего.
  expect(tel.deathsByTower).toHaveLength(layout.towers.length);
  expect(tel.damageByTower).toHaveLength(layout.towers.length);
  expect(tel.leakByRoute).toHaveLength(4);
  expect(tel.damageByType).toHaveLength(7);
  expect(tel.chokeWaitTicksByLandmark).toHaveLength(bloodstream.landmarks.length);
  expect(bloodstream.landmarks.length).toBeGreaterThan(0);

  for (const [name, value] of Object.entries(tel)) {
    if (typeof value === 'number') {
      expect(value, `поле ${name} не ноль`).toBe(0);
    } else {
      for (let i = 0; i < value.length; i++) expect(value[i], `${name}[${i}] не ноль`).toBe(0);
    }
  }
});

// ── Заморозка хэша: колонки, коды, раскладки ─────────────────────────────────────────────────

describe('порядок колонок §17.5', () => {
  it('колонки существа стоят в порядке §17.5, горение дописано в конец', () => {
    expect(Object.keys(CreatureColumn)).toEqual([
      'id',
      'groupIndex',
      'x',
      'y',
      'hp',
      'maxHp',
      'speed',
      'state',
      'stateTicks',
      'cell',
      'lastSurfaceCell',
      'markedTicks',
      'burrowCd',
      'regenAcc',
      'pathFrac',
      'flags',
      // Шестнадцать колонок §17.5 кончились здесь; две колонки горения дописала T-0.2.4 (C4:
      // «горение 4 DPS 3 с» у прототипного нейтрофила, D186), счётчик шести клеток правила
      // `choke_pause` — D191, остаток горения — D314, флаг входа в клетку — D315. Все дописаны В
      // КОНЕЦ — индексы перечня §17.5 не сдвинулись.
      'burnTicks',
      'burnDps',
      'chokeCellsLeft',
      'burnAcc',
      'cellEntered',
    ]);
    expect(Object.values(CreatureColumn)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
    ]);
    expect(CREATURE_COLUMN_COUNT).toBe(21);
  });

  it('колонки башни стоят в порядке §17.5', () => {
    expect(Object.keys(TowerColumn)).toEqual(['radiusSq', 'dps', 'hitTicks', 'target', 'cooldown', 'hp', 'priority']);
    expect(Object.values(TowerColumn)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(TOWER_COLUMN_COUNT).toBe(7);
  });

  it('коды CreatureState и TargetPriority закреплены D176', () => {
    expect(CreatureState).toEqual({ dormant: 0, moving: 1, waiting: 2, underground: 3, dead: 4, leaked: 5 });
    // Девять приоритетов: восемь режимов игрока в порядке C4 и §6.3 плюс `none` (D168).
    expect(TARGET_PRIORITIES).toHaveLength(9);
    expect(targetPriorityCode('first')).toBe(0);
    expect(targetPriorityCode('last')).toBe(1);
    expect(targetPriorityCode('highest_hp')).toBe(2);
    expect(targetPriorityCode('lowest_hp')).toBe(3);
    expect(targetPriorityCode('fastest')).toBe(4);
    expect(targetPriorityCode('most_grouped')).toBe(5);
    expect(targetPriorityCode('marked_first')).toBe(6);
    expect(targetPriorityCode('unmarked_first')).toBe(7);
    expect(targetPriorityCode('none')).toBe(8);
  });
});

describe('startWave', () => {
  it('выделяет колонки, очередь спавна и журнал по объявлению §17.5', () => {
    const layout = testLayout();
    const spec = testSpec();
    const state = startWave(content, layout, spec, SEED);

    expect(state.tick).toBe(0);
    // Ёмкость колонок — `floor(B(w) / 4) × 4` (§17.5): 120 / 4 × 4 = 120.
    const capacity = 120;
    expect(state.creatures.columns).toHaveLength(CREATURE_COLUMN_COUNT);
    for (const col of state.creatures.columns) expect(col).toHaveLength(capacity);
    expect(state.creatures.count).toBe(0);

    expect(state.towers.columns).toHaveLength(TOWER_COLUMN_COUNT);
    for (const col of state.towers.columns) expect(col).toHaveLength(layout.towers.length);

    expect(state.barrierHp).toHaveLength(layout.barriers.length);
    expect(state.barrierHp[0]).toBe(400);
    expect(state.deathHeat).toHaveLength(CELLS);
    expect(state.leakHeat).toHaveLength(CELLS);
    expect(state.telemetry).toHaveLength(spec.groups.length);
    expect(state.eventCount).toBe(0);
    expect(state.events.length % EVENT_STRIDE).toBe(0);
    expect(state.events.length).toBeGreaterThan(0);

    // Ссылочные поля D177: без них тик не исполним.
    expect(state.layout).toBe(layout);
    expect(state.content).toBe(content);
    expect(state.spec).toBe(spec);
    expect(state.biome).toBe(bloodstream);
    expect(state.distBase).toHaveLength(CELLS);
    expect(state.grid.cells).toHaveLength(CELLS);
  });

  it('ёмкость колонок — floor(B(w) / 4) × 4, а не сам бюджет', () => {
    // Фикстура `testSpec` берёт бюджет 120, кратный четырём, и на ней `floor(B/4) × 4` неотличимо
    // от `B`: единственная числовая формула §17.5 в этой карточке осталась бы непокрытой. Бюджет
    // 122 разводит варианты — ожидаемая ёмкость 120, а не 122.
    const spec: WaveSpec = { ...testSpec(), biomassBudget: 122 };
    const state = startWave(content, testLayout(), spec, SEED);
    for (const col of state.creatures.columns) expect(col).toHaveLength(120);
    // Служебные массивы слотов D75 живут в той же ёмкости — округление обязано дойти и до них.
    expect(state.freeSlots).toHaveLength(120);
    expect(state.occupied).toHaveLength(120);

    // Остаток бюджета меньше минимальной стоимости существа (4) не покупает ни одного слота:
    // 123 → 120, и только 124 даёт следующую четвёрку.
    const at123 = startWave(content, testLayout(), { ...testSpec(), biomassBudget: 123 }, SEED);
    expect(at123.creatures.columns[CreatureColumn.id]).toHaveLength(120);
    const at124 = startWave(content, testLayout(), { ...testSpec(), biomassBudget: 124 }, SEED);
    expect(at124.creatures.columns[CreatureColumn.id]).toHaveLength(124);

    // Нижняя граница по фактическому составу волны — оснастка `startWave`, а не §17.5: при
    // бюджете меньше состава спавн не должен пропадать молча.
    const tiny = startWave(content, testLayout(), { ...testSpec(), biomassBudget: 3 }, SEED);
    expect(tiny.creatures.columns[CreatureColumn.id]).toHaveLength(5);
  });

  it('берёт начальное HP ядра из ветки tuning.run (D179)', () => {
    expect(newState().coreHp).toBe(content.tuning.run.coreHp);
    // Значение приходит из контента, а не из константы ядра: правка ручки видна в состоянии.
    const patched: ContentIndex = {
      ...content,
      tuning: { ...content.tuning, run: { ...content.tuning.run, coreHp: 777 } },
    };
    expect(startWave(patched, testLayout(), testSpec(), SEED).coreHp).toBe(777);
  });

  it('кладёт в состояние готовый distBase биома, а не строит его на волне (D77)', () => {
    const first = newState();
    const second = newState();
    // D77: `distBase` — одно поле на биом, построенное ПРИ ЗАГРУЗКЕ. Значит в состоянии лежит
    // ссылка на него (D177), и две волны одного биома делят один буфер. Сравнение по значению это
    // не поймало бы: величина детерминирована, и пересчёт на каждом старте дал бы те же числа —
    // просто ценой лишней Дейкстры в бюджете 3,33 мс на симуляцию (§17.8).
    expect(first.distBase).toBe(content.distBase['biome:bloodstream']);
    expect(second.distBase).toBe(first.distBase);
  });

  it('строит поток волны как Sfc32 из четырёх слов splitmix32(seed) (D174)', () => {
    const state = newState();
    const sm = splitmix32(SEED);
    const expected = new Sfc32(sm(), sm(), sm(), sm());
    expect(Array.from(state.rng.s)).toEqual(Array.from(expected.s));

    // Второй правдоподобный вариант — `stream(seed, 'sim')` — хэшировал бы имя поверх сида,
    // который его уже несёт, и дал бы другую волну при том же сиде (D174).
    expect(Array.from(state.rng.s)).not.toEqual(Array.from(stream(SEED, 'sim').s));
  });

  it('заводит счётчики волны в единицах D175', () => {
    const state = newState();
    expect(state.alive).toBe(0);
    expect(state.spawnedBiomass).toBe(0);
    expect(state.leakedBiomass).toBe(0);
    expect(state.killed).toBe(0);
    expect(state.leakedCount).toBe(0);
    expect(state.coreDamage).toBe(0);
    // `pendingGroups` — группы, которые ещё не выпущены целиком: на старте это все группы.
    expect(state.pendingGroups).toBe(testSpec().groups.length);
  });

  it('кладёт расстановку на рабочую сетку, а данные биома не трогает', () => {
    const state = newState();
    const towerIndex = cellOf(TOWER_CELL.x, TOWER_CELL.y);
    const barrierIndex = cellOf(BARRIER_CELL.x, BARRIER_CELL.y);

    expect(state.grid.cells[towerIndex]).toBe(CellType.tower);
    expect(state.grid.cells[barrierIndex]).toBe(CellType.barrier);
    // Копия, а не сам биом: следующая волна на тех же данных обязана начаться с чистой карты.
    expect(bloodstream.cells[towerIndex]).toBe(CellType.buildable);
    expect(bloodstream.cells[barrierIndex]).toBe(CellType.buildable);

    // Поле класса печётся уже с расстановкой: в клетку под башней хода нет.
    expect(flowDir(state, 0, FLOW_VARIANT.withBarrier, towerIndex)).toBe(-1);
    // А соседняя ткань проходима и направление у неё есть.
    expect(flowDir(state, 0, FLOW_VARIANT.withBarrier, cellOf(1, 2))).toBeGreaterThanOrEqual(0);
  });

  it('печёт поле на класс генома, а одинаковые геномы делят один класс (C3)', () => {
    const twoWild: WaveSpec = {
      wave: 1,
      biomassBudget: 120,
      groups: [
        { genome: wildTypeGenome(content), count: 2, spawnIndex: 0, delayTicks: 0 },
        { genome: wildTypeGenome(content), count: 2, spawnIndex: 1, delayTicks: 5 },
      ],
      fallback: false,
    };
    const state = startWave(content, testLayout(), twoWild, SEED);
    // Класс — уникальный геном волны: две группы с одним геномом дают одно поле.
    expect(state.classCount).toBe(1);
    expect(state.genomes).toHaveLength(22);
    expect(state.flow).toHaveLength(1 * FLOW_VARIANTS * CELLS);
    expect(state.spawnQueue[SpawnColumn.classIndex]).toBe(0);
    expect(state.spawnQueue[SPAWN_STRIDE + SpawnColumn.classIndex]).toBe(0);

    // А два разных генома — два класса и два поля подряд.
    const mixed = startWave(content, testLayout(), testSpec(), SEED);
    expect(mixed.classCount).toBe(2);
    expect(mixed.genomes).toHaveLength(44);
    expect(mixed.flow).toHaveLength(2 * FLOW_VARIANTS * CELLS);
    expect(mixed.spawnQueue[SPAWN_STRIDE + SpawnColumn.classIndex]).toBe(1);

    // Пока `burrow` заперт, «с барьером» и «без барьера» совпадают клетка в клетку (C3).
    for (let cell = 0; cell < CELLS; cell++) {
      expect(flowDir(mixed, 1, FLOW_VARIANT.withBarrier, cell)).toBe(
        flowDir(mixed, 1, FLOW_VARIANT.withoutBarrier, cell),
      );
    }
  });

  it('проставляет запечённому фенотипу номер его поля (§7.6)', () => {
    // §7.6 объявляет `Phenotype.flowFieldClass` как «уникальный геном волны», а волны
    // `derivePhenotype` не видит и кладёт сторожевой −1 (phenotype.test.ts это закрепляет).
    // Назначающий — `startWave`, и здесь проверяется, что он это делает: с −1 индексация
    // `flow[(cls × 2 + variant) × cells + cell]` ушла бы за левую границу буфера.
    const mixed = startWave(content, testLayout(), testSpec(), SEED);
    expect(mixed.phenotypes).toHaveLength(mixed.classCount);
    for (let k = 0; k < mixed.classCount; k++) expect(mixed.phenotypes[k].flowFieldClass).toBe(k);

    // Один и тот же номер класса лежит в двух местах — в фенотипе и в очереди спавна; расхождение
    // увело бы существо по чужому маршруту молча.
    for (let g = 0; g < testSpec().groups.length; g++) {
      const cls = mixed.spawnQueue[g * SPAWN_STRIDE + SpawnColumn.classIndex];
      expect(mixed.phenotypes[cls].flowFieldClass).toBe(cls);
    }

    // Две группы с одним геномом делят класс 0 — нумерация идёт по классам, а не по группам.
    const twoWild = startWave(
      content,
      testLayout(),
      {
        ...testSpec(),
        groups: [
          { genome: wildTypeGenome(content), count: 2, spawnIndex: 0, delayTicks: 0 },
          { genome: wildTypeGenome(content), count: 2, spawnIndex: 1, delayTicks: 5 },
        ],
      },
      SEED,
    );
    expect(twoWild.phenotypes.map((p) => p.flowFieldClass)).toEqual([0]);
  });

  it('раскладывает flow как K × 2 поля × cells: класс-мажорно, «с барьером» первым', () => {
    // Два класса с РАЗНЫМИ полями. Это условие теста, а не украшение: у дикого типа и «быстрого»
    // генома поля совпадают клетка в клетку (`cost_k` дня 2 — только `base(cell)`, скорость в цену
    // не входит), а при `burrow = 0` совпадают и оба варианта класса. На таких данных перестановка
    // срезов неотличима. Различие даёт `burrow`: барьер расстановки проходим только для норного
    // класса (C3), и поле у него другое.
    const layout = testLayout();
    const wild = wildTypeGenome(content);
    const burrower = wildTypeGenome(content);
    burrower[GENE.burrow] = 500;
    const spec: WaveSpec = {
      wave: 1,
      biomassBudget: 120,
      groups: [
        { genome: wild, count: 2, spawnIndex: 0, delayTicks: 0 },
        { genome: burrower, count: 2, spawnIndex: 1, delayTicks: 5 },
      ],
      fallback: false,
    };
    const state = startWave(content, layout, spec, SEED);
    expect(state.classCount).toBe(2);
    expect(state.flow).toHaveLength(2 * FLOW_VARIANTS * CELLS);

    // Эталон считается здесь напрямую, той же функцией дня 1 и по той же рабочей сетке. Запекание
    // расстановки обязательно: с T-0.2.4 цена клетки читает поле замедления башен (C3, §5.3), и
    // сетка без `bakeTowerField` дала бы поле дня 1, то есть другое.
    const grid = makeGrid(bloodstream);
    applyLayout(grid, layout);
    bakeTowerField(grid, layout, content);
    const scratch = { dist: new Int32Array(CELLS), dir: new Int8Array(CELLS) };
    buildFlowField(grid, flowFieldClass(content, wild), scratch);
    const wildDir = Array.from(scratch.dir);
    buildFlowField(grid, flowFieldClass(content, burrower), scratch);
    const burrowerDir = Array.from(scratch.dir);

    // Поля действительно разные: в клетку барьера дикому типу хода нет, а норный в неё входит.
    const barrierIndex = cellOf(BARRIER_CELL.x, BARRIER_CELL.y);
    expect(wildDir[barrierIndex]).toBe(-1);
    expect(burrowerDir[barrierIndex]).toBeGreaterThanOrEqual(0);
    expect(burrowerDir).not.toEqual(wildDir);

    // Раскладка читается формулой §17.5 напрямую — `((k × 2) + variant) × cells + cell`, — а не
    // через `flowDir`: чтение через сам аксессор самосогласовано и переставленные срезы пропустит.
    const slice = (n: number): number[] => Array.from(state.flow.subarray(n * CELLS, (n + 1) * CELLS));
    // Срез 0 — класс 0 «с барьером», 1 — класс 0 «без барьера», 2 и 3 — то же у класса 1. То есть
    // класс-мажорно, вариант внутри класса (§17.5: `K × 2 поля × cells`; порядок вариантов — C3).
    expect(slice(0)).toEqual(wildDir);
    expect(slice(1)).toEqual(wildDir);
    expect(slice(2)).toEqual(burrowerDir);
    // «Без барьера» у норного класса — это его же поле с `burrow = 0`, а других отличий от дикого
    // генома у него нет, поэтому оно тождественно полю класса 0.
    expect(slice(3)).toEqual(wildDir);

    // И аксессор читает ту же раскладку, что записал `startWave`.
    expect(flowDir(state, 0, FLOW_VARIANT.withBarrier, barrierIndex)).toBe(-1);
    expect(flowDir(state, 0, FLOW_VARIANT.withoutBarrier, barrierIndex)).toBe(-1);
    expect(flowDir(state, 1, FLOW_VARIANT.withBarrier, barrierIndex)).toBe(burrowerDir[barrierIndex]);
    expect(flowDir(state, 1, FLOW_VARIANT.withoutBarrier, barrierIndex)).toBe(-1);
    for (let cell = 0; cell < CELLS; cell++) {
      expect(flowDir(state, 1, FLOW_VARIANT.withBarrier, cell)).toBe(state.flow[2 * CELLS + cell]);
    }
  });

  it('раскладывает очередь спавна по пять слов на группу', () => {
    const spec = testSpec();
    const state = startWave(content, testLayout(), spec, SEED);

    expect(SPAWN_STRIDE).toBe(5);
    expect(Object.keys(SpawnColumn)).toEqual(['nextTick', 'remaining', 'spawnIndex', 'intervalTicks', 'classIndex']);
    // Значения, а не только порядок ключей: очередь входит в `hashWaveEnd` (D107), и перестановка
    // двух номеров сменила бы байтовую раскладку, не тронув ни одного имени. Ниже очередь читается
    // через сами константы, то есть без этой строки проверка была бы самосогласованной.
    expect(Object.values(SpawnColumn)).toEqual([0, 1, 2, 3, 4]);
    expect(state.spawnQueue).toHaveLength(spec.groups.length * SPAWN_STRIDE);

    for (let g = 0; g < spec.groups.length; g++) {
      const at = g * SPAWN_STRIDE;
      // `delayTicks` абсолютен от тика 0 волны (D98).
      expect(state.spawnQueue[at + SpawnColumn.nextTick]).toBe(spec.groups[g].delayTicks);
      expect(state.spawnQueue[at + SpawnColumn.remaining]).toBe(spec.groups[g].count);
      expect(state.spawnQueue[at + SpawnColumn.spawnIndex]).toBe(spec.groups[g].spawnIndex);
      // Интервал внутри группы — 5 тиков; 3 при `swarm` > 0.5 (§7.6). `swarm` заперт в фазе 0.
      expect(state.spawnQueue[at + SpawnColumn.intervalTicks]).toBe(5);
    }
  });

  it('заполняет колонки башен из расстановки и контента', () => {
    const layout = testLayout();
    const state = startWave(content, layout, testSpec(), SEED);
    const macrophage = content.towers['tower:macrophage'];

    // Радиус хранится квадратом в мировых единицах: попадание — сравнение квадратов (§17.2, D106).
    expect(state.towers.columns[TowerColumn.radiusSq][0]).toBe(2560 * 2560);
    expect(state.towers.columns[TowerColumn.dps][0]).toBe(macrophage.dps);
    expect(state.towers.columns[TowerColumn.hitTicks][0]).toBe(macrophage.hitTicks);
    // Цели нет, кулдаун стартует с нуля: башня стреляет на первом тике, когда цель появится (D78).
    expect(state.towers.columns[TowerColumn.target][0]).toBe(-1);
    expect(state.towers.columns[TowerColumn.cooldown][0]).toBe(0);
    expect(state.towers.columns[TowerColumn.hp][0]).toBe(layout.towers[0].hp);
    expect(state.towers.columns[TowerColumn.priority][0]).toBe(targetPriorityCode('first'));
    // `mast_cell` — башня без выбора цели: девятый код перечисления (D168).
    expect(state.towers.columns[TowerColumn.priority][1]).toBe(targetPriorityCode('none'));
  });

  it('роняет волну с чемпионом: в фазе 0 он не выпускается (D149)', () => {
    const spec = testSpec();
    const withChampion: WaveSpec = { ...spec, champion: { genome: fasterGenome(), budget: 137 } };
    expect(() => startWave(content, testLayout(), withChampion, SEED)).toThrow(/чемпион/);
  });

  it('роняет волну с входом вне списка входов биома', () => {
    const spec = testSpec();
    const broken: WaveSpec = { ...spec, groups: [{ ...spec.groups[0], spawnIndex: 7 }] };
    expect(() => startWave(content, testLayout(), broken, SEED)).toThrow(/spawnIndex/);
  });
});

describe('журнал событий', () => {
  it('пишет ровно шесть Int32 на запись в порядке §17.5', () => {
    const state = newState();

    pushEvent(state, EventType.SPAWN, 11, 22, 33, 44);
    expect(state.eventCount).toBe(1);
    expect(Array.from(state.events.subarray(0, EVENT_STRIDE))).toEqual([0, EventType.SPAWN, 11, 22, 33, 44]);

    state.tick = 7;
    pushEvent(state, EventType.MOVE, 11, 0, 1024, 2048);
    expect(state.eventCount).toBe(2);
    expect(Array.from(state.events.subarray(EVENT_STRIDE, 2 * EVENT_STRIDE))).toEqual([
      7,
      EventType.MOVE,
      11,
      0,
      1024,
      2048,
    ]);
  });

  it('перечень EventType — девять типов таблицы §17.5 (D116)', () => {
    expect(EVENT_STRIDE).toBe(6);
    expect(Object.keys(EventType)).toEqual([
      'WAVE_START',
      'SPAWN',
      'MOVE',
      'TOWER_SHOT',
      'HIT',
      'STATE_CHANGE',
      'DEATH',
      'LEAK',
      'WAVE_END',
    ]);
    expect(Object.values(EventType)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('на переполнении журнала запись отбрасывается, а счётчик не растёт', () => {
    const state = newState();
    const capacityRecords = state.events.length / EVENT_STRIDE;
    for (let i = 0; i < capacityRecords; i++) pushEvent(state, EventType.MOVE, i, 0, 0, 0);
    expect(state.eventCount).toBe(capacityRecords);

    pushEvent(state, EventType.MOVE, -1, 0, 0, 0);
    expect(state.eventCount).toBe(capacityRecords);
    // Последняя запись осталась прежней: отброшена новая, а не затёрта старая.
    expect(state.events[state.events.length - EVENT_STRIDE + 2]).toBe(capacityRecords - 1);
  });
});

describe('телеметрия', () => {
  it('accumulate складывает поля, sumTelemetry — весь список', () => {
    const layout = testLayout();
    const a = emptyTelemetry(layout, bloodstream);
    const b = emptyTelemetry(layout, bloodstream);

    a.count = 3;
    a.healedHp = 10;
    a.deathsByTower[0] = 2;
    a.sumMaxPathFracPermille = 500;
    b.count = 2;
    b.healedHp = 5;
    b.deathsByTower[0] = 1;
    b.deathsByTower[1] = 4;
    b.damageByType[2] = 7;

    accumulate(a, b);
    expect(a.count).toBe(5);
    expect(a.healedHp).toBe(15);
    expect(a.deathsByTower[0]).toBe(3);
    expect(a.deathsByTower[1]).toBe(4);
    expect(a.damageByType[2]).toBe(7);
    expect(a.sumMaxPathFracPermille).toBe(500);
    // Источник не тронут: `accumulate(tel, r.total)` в §8.17 зовётся на чужой записи.
    expect(b.count).toBe(2);
    expect(b.deathsByTower[0]).toBe(1);

    const total = sumTelemetry([a, b]);
    expect(total.count).toBe(7);
    expect(total.healedHp).toBe(20);
    expect(total.deathsByTower[0]).toBe(4);
    expect(total.deathsByTower[1]).toBe(8);
    // Сумма — новая запись, а не ссылка на первый элемент списка.
    expect(total).not.toBe(a);
    expect(a.count).toBe(5);
  });

  it('collectTelemetry даёт запись на группу: count — размер группы, survivedAtCap — живые', () => {
    const spec = testSpec();
    const state = startWave(content, testLayout(), spec, SEED);

    // Два существа группы 0 и одно группы 1 дожили до конца волны.
    for (const groupIndex of [0, 0, 1]) {
      const slot = allocSlot(state);
      state.creatures.columns[CreatureColumn.groupIndex][slot] = groupIndex;
      state.creatures.columns[CreatureColumn.state][slot] = CreatureState.moving;
    }
    // Плюс одно мёртвое тело, ещё не убранное из слотов: в выживших ему места нет.
    const dead = allocSlot(state);
    state.creatures.columns[CreatureColumn.groupIndex][dead] = 0;
    state.creatures.columns[CreatureColumn.state][dead] = CreatureState.dead;

    // И дыра — освобождённый слот внутри занятой части. Он обнулён целиком, то есть его `state`
    // равен нулю, а ноль — это код `dormant`, живого существа у входа (D176). Считать дыру
    // выжившей нельзя, и отличается она только по занятости слота.
    const hole = allocSlot(state);
    state.creatures.columns[CreatureColumn.groupIndex][hole] = 1;
    state.creatures.columns[CreatureColumn.state][hole] = CreatureState.moving;
    freeSlot(state, hole);
    expect(state.creatures.columns[CreatureColumn.state][hole]).toBe(CreatureState.dormant);

    state.telemetry[0].healedHp = 12;

    const collected = collectTelemetry(state, spec.groups);
    expect(collected).toHaveLength(spec.groups.length);
    expect(collected[0].count).toBe(spec.groups[0].count);
    expect(collected[1].count).toBe(spec.groups[1].count);
    expect(collected[0].survivedAtCap).toBe(2);
    expect(collected[1].survivedAtCap).toBe(1);
    expect(collected[0].healedHp).toBe(12);

    // Запись копируется: `WaveResult` переживает состояние волны, буферы которого переиспользуются.
    expect(collected[0]).not.toBe(state.telemetry[0]);
    expect(collected[0].deathsByTower).not.toBe(state.telemetry[0].deathsByTower);
  });

  it('телеметрия волны — по записи на группу, размеры от расстановки и биома', () => {
    const state = newState();
    const tel: GroupTelemetry = state.telemetry[0];
    expect(tel.deathsByTower).toHaveLength(state.layout.towers.length);
    expect(tel.chokeWaitTicksByLandmark).toHaveLength(bloodstream.landmarks.length);
    expect(tel.count).toBe(0);
  });

  it('accumulate складывает КАЖДОЕ поле, а не пять названных поимённо', () => {
    // Тест выше перечисляет поля руками, и на 26 полях такой список оставляет 21 поле без единой
    // проверки: забытая строка в `accumulate` — в том числе новая, `sumLifetimeCappedTicks`, — не
    // красит ни одного прогона. Цена по контракту дня 3 прямая: приспособленность §8.17 складывает
    // телеметрию всех сидов именно этой функцией (`accumulate(tel, r.total)`), и пропущенное поле
    // молча считалось бы по ОДНОМУ прогону вместо всех — сдвиг отбора без красного теста.
    //
    // Поэтому поля перебираются по `Object.keys`, а не списком: список, который надо дописывать
    // руками вслед за каждым новым полем, и есть источник дефекта. Поле, добавленное в интерфейс
    // мимо `emptyTelemetry`, до сюда не доберётся — его раньше уронит typecheck.
    const layout = testLayout();
    const dst = emptyTelemetry(layout, bloodstream);
    const src = emptyTelemetry(layout, bloodstream);
    // Массивы должны быть непустыми, иначе поэлементная часть проверки не проверяет ничего (D178).
    expect(layout.towers.length).toBeGreaterThan(0);
    expect(bloodstream.landmarks.length).toBeGreaterThan(0);

    // Запись читается как таблица «имя → число или массив»: перебор именно по именам, а перечень
    // полей `GroupTelemetry` в тип этого перебора не заглядывает.
    const dstCells = dst as unknown as Record<string, number | Int32Array>;
    const srcCells = src as unknown as Record<string, number | Int32Array>;
    const names = Object.keys(dst);

    // Значения различимы в трёх смыслах сразу: у каждого поля своё, у `dst` и `src` разные, и
    // сумма не совпадает ни с одним из слагаемых. Тогда пропуск строки, присваивание вместо
    // сложения и сложение не с тем полем дают три разных красных, а не один общий.
    names.forEach((name, i) => {
      const cell = dstCells[name];
      if (typeof cell === 'number') {
        dstCells[name] = 100 + i;
        srcCells[name] = 1000 + 3 * i;
      } else {
        const other = srcCells[name] as Int32Array;
        for (let j = 0; j < cell.length; j++) {
          cell[j] = 200 + 31 * i + j;
          other[j] = 7 + 13 * i + 5 * j;
        }
      }
    });

    accumulate(dst, src);

    names.forEach((name, i) => {
      const cell = dstCells[name];
      if (typeof cell === 'number') {
        expect(cell, `поле ${name} не сложено`).toBe(1100 + 4 * i);
        expect(srcCells[name], `поле ${name} источника изменено`).toBe(1000 + 3 * i);
      } else {
        const other = srcCells[name] as Int32Array;
        for (let j = 0; j < cell.length; j++) {
          expect(cell[j], `${name}[${j}] не сложено`).toBe(207 + 44 * i + 6 * j);
          expect(other[j], `${name}[${j}] источника изменён`).toBe(7 + 13 * i + 5 * j);
        }
      }
    });
  });

  it('записи, уходящие из волны наружу, повторяют порядок полей emptyTelemetry', () => {
    // Порядок полей — проводной контракт протокола Worker («64 записей `GroupTelemetry` плоско, в
    // порядке полей C6» — C13, §17.7), и D216 назвал место двадцать шестого поля именно поэтому.
    // Сверялся он при этом только у `emptyTelemetry`, а наружу уходит не она: и
    // `WaveResult.telemetry`, и `WaveResult.total` — записи `cloneTelemetry`. Перестановка двух
    // полей в её литерале развела бы проводной формат, не тронув ни одного хэша и не уронив
    // typecheck: порядок ключей объектного литерала TypeScript безразличен.
    const spec = testSpec();
    const state = startWave(content, testLayout(), spec, SEED);
    const wireOrder = Object.keys(emptyTelemetry(testLayout(), bloodstream));

    for (const one of collectTelemetry(state, spec.groups)) expect(Object.keys(one)).toEqual(wireOrder);
    expect(Object.keys(sumTelemetry(state.telemetry))).toEqual(wireOrder);
  });

  it('поштучное время копится ровно в тех состояниях, что и sumActiveTicks', () => {
    // Контракт `state.activeTicks[slot]` — тот же набор состояний, что у `telemetry.sumActiveTicks`
    // (D76): тики в `moving` и `underground`, ни одного в `dormant` и `waiting` — «ожидание не
    // приносит фитнес даром» (§7.4). Набор выписан в трёх комментариях, а держится одной строкой в
    // `moveStep`, и любой сдвиг условия вокруг неё не виден ни в одном хэше: счётчик живёт вне
    // колонок (D216) ровно потому, что в хэше ему места нет. Между тем это числитель `lifetime_n`
    // (D205), который следующей читает приспособленность T-0.3.4, — сдвиг набора молча переписал
    // бы отбор.
    //
    // Поэтому здесь пинается не сумма, а СООТВЕТСТВИЕ двух счётчиков: четыре существа в четырёх
    // состояниях, и поштучный обязан двигаться ровно там, где двигается групповой. Тест свёртки
    // ниже этого не ловит: он проставляет `activeTicks` руками и до ветки накопления не доходит.
    const spec = stateSetSpec();
    const state = startWave(content, bareLayout(), spec, SEED);
    const columns = state.creatures.columns;
    const stateColumn = columns[CreatureColumn.state];

    // Классов два, и у «сони» обе длительности ожидания длиннее прогона: иначе `transitionStep`
    // вернул бы существо в `moving` посреди теста, и строки ниже говорили бы о другом наборе.
    expect(state.classCount).toBe(2);
    expect(state.phenotypes[1].latencyTicks).toBe(50);
    expect(state.phenotypes[1].chokePauseTicks).toBe(30);

    /**
     * Существо заданной группы в заданном состоянии на клетке `(x, 2)` — сквозной ряд ткани биома.
     * Клетки берутся через четыре: `waiting` с тремя союзниками в радиусе прорывается в `moving`
     * (D187, `ALLY_BREAKTHROUGH`), и тест снова мерил бы не тот набор.
     */
    function place(group: number, creatureState: CreatureState, x: number): number {
      const cell = cellOf(x, 2);
      expect(state.grid.cells[cell]).toBe(CellType.tissue);
      const slot = allocSlot(state);
      columns[CreatureColumn.groupIndex][slot] = group;
      columns[CreatureColumn.state][slot] = creatureState;
      columns[CreatureColumn.hp][slot] = 40;
      columns[CreatureColumn.maxHp][slot] = 40;
      columns[CreatureColumn.speed][slot] = 61;
      columns[CreatureColumn.cell][slot] = cell;
      columns[CreatureColumn.x][slot] = x * 1024 + 512;
      columns[CreatureColumn.y][slot] = 2 * 1024 + 512;
      state.alive++;
      return slot;
    }

    const moving = place(0, CreatureState.moving, 2);
    const underground = place(0, CreatureState.underground, 6);
    const dormant = place(1, CreatureState.dormant, 10);
    const waiting = place(1, CreatureState.waiting, 14);

    stepWave(state, [], 3);

    // Ни одно состояние за прогон не сменилось и никто не выбыл: без этих шести строк проверка
    // набора держалась бы на предположении, а не на факте.
    expect(stateColumn[moving]).toBe(CreatureState.moving);
    expect(stateColumn[underground]).toBe(CreatureState.underground);
    expect(stateColumn[dormant]).toBe(CreatureState.dormant);
    expect(stateColumn[waiting]).toBe(CreatureState.waiting);
    expect(state.killed).toBe(0);
    expect(state.leakedCount).toBe(0);

    // Поштучно: три тика активным и ни одного ждущим. Ловит и лишнее состояние в наборе, и
    // выпавшее из него — `underground` считается наравне с `moving` (D76).
    expect(state.activeTicks[moving]).toBe(3);
    expect(state.activeTicks[underground]).toBe(3);
    expect(state.activeTicks[dormant]).toBe(0);
    expect(state.activeTicks[waiting]).toBe(0);

    // Групповые счётчики D76 говорят ровно то же самое — это и есть проверяемое соответствие.
    expect(state.telemetry[0].sumActiveTicks).toBe(6);
    expect(state.telemetry[0].idleTicks).toBe(0);
    expect(state.telemetry[1].sumActiveTicks).toBe(0);
    expect(state.telemetry[1].idleTicks).toBe(6);

    // И то же тождество без опоры на конкретные числа: на волне без смертей и утечек сумма
    // поштучных счётчиков живых равна сумме групповых `sumActiveTicks`. Эта строка краснеет на
    // любом расхождении наборов, включая то, которого сегодняшние состояния не покрывают.
    let perCreature = 0;
    for (let slot = 0; slot < state.creatures.count; slot++) {
      if (state.occupied[slot] === 1) perCreature += state.activeTicks[slot];
    }
    expect(perCreature).toBe(state.telemetry[0].sumActiveTicks + state.telemetry[1].sumActiveTicks);
    expect(perCreature).toBe(6);
  });

  it('поштучное время сворачивается в трёх точках', () => {
    // D205 и D216: `sumLifetimeCappedTicks` — это `Σ min(activeTicks_i, T_norm)`, поштучный предел.
    // Слот освобождается при смерти и при утечке, а доживший до потолка не освобождается вовсе,
    // поэтому точек сборки три. Пропуск третьей занизил бы ровно тех, кто прожил дольше всех.
    //
    // Одного существа на судьбу для этого мало: на такой фикстуре «свернулось один раз» и
    // «свернулось для всех» неразличимы, и реализация, сворачивающая только первую смерть, только
    // первую утечку и только первого выжившего, остаётся зелёной. Поэтому здесь закреплены три
    // свойства, каждое своей чертой расстановки:
    //
    // 1. **Вклад вносит КАЖДОЕ существо.** На каждую судьбу приходится по два существа в каждой
    //    группе, и прожитое время у всех двенадцати разное — «только первый» даёт другое число на
    //    любой из трёх точек.
    // 2. **Вклад попадает в СВОЮ группу.** Групп две, с разными геномами, и у каждой есть все три
    //    судьбы: запись в телеметрию группы 0 вместо телеметрии группы существа обнулила бы вторую
    //    сумму и раздула первую. Образец свойства рядом — «collectTelemetry даёт запись на группу».
    // 3. **Счётчик читается по индексу слота.** Судьбы намеренно чередуются по слотам, и ни смерть,
    //    ни утечка не стоят в слоте 0: свёртка, читающая `activeTicks[0]` вместо `activeTicks[slot]`,
    //    краснеет на каждой из трёх точек.
    const spec = foldSpec();
    const state = startWave(content, bareLayout(), spec, SEED);
    const cap = lifetimeNormTicks(content, bloodstream);
    expect(cap).toBe(1200); // потолок волны `bloodstream` 2400 тиков пополам (C6)
    // Геномы групп разные — значит и классы разные (C3). Без этой строки «две группы» держались бы
    // на предположении: одинаковые геномы дали бы один класс и одну судьбу на две записи.
    expect(state.classCount).toBe(2);
    expect(state.telemetry).toHaveLength(2);

    const columns = state.creatures.columns;
    const coreCell = cellOf(bloodstream.core.x, bloodstream.core.y);
    expect(state.grid.cells[coreCell]).toBe(CellType.core_organ);
    const entranceCell = cellOf(bloodstream.spawns[0].x, bloodstream.spawns[0].y);

    /**
     * Существо заданной группы со «прожитой» историей: поштучный счётчик и сырая сумма ЕГО группы
     * наполняются вместе, как их наполнил бы шаг движения за `ticks` тиков.
     */
    function place(group: number, cell: number, hp: number, ticks: number): number {
      const slot = allocSlot(state);
      columns[CreatureColumn.groupIndex][slot] = group;
      columns[CreatureColumn.state][slot] = CreatureState.moving;
      columns[CreatureColumn.hp][slot] = hp;
      columns[CreatureColumn.maxHp][slot] = 40;
      columns[CreatureColumn.speed][slot] = 61;
      columns[CreatureColumn.cell][slot] = cell;
      columns[CreatureColumn.x][slot] = (cell % bloodstream.width) * 1024 + 512;
      columns[CreatureColumn.y][slot] = Math.trunc(cell / bloodstream.width) * 1024 + 512;
      state.activeTicks[slot] = ticks;
      state.telemetry[group].sumActiveTicks += ticks;
      state.alive++;
      return slot;
    }

    /** Нулевое HP у входа: шаг смертей снимет тело в этом же тике. */
    function dying(group: number, ticks: number): number {
      return place(group, entranceCell, 0, ticks);
    }
    /** Живое существо на клетке ядра: шаг утечки спишет его в этом же тике. */
    function leaking(group: number, ticks: number): number {
      return place(group, coreCell, 40, ticks);
    }
    /** Живое существо у входа: за тик оно сдвигается на 61 единицу, клетки не меняет и доживает. */
    function surviving(group: number, ticks: number): number {
      return place(group, entranceCell, 40, ticks);
    }

    // Двенадцать существ: по две на каждую из трёх судеб в каждой из двух групп. Порядок вызовов —
    // он же порядок слотов — намеренно не совпадает ни с порядком судеб, ни с порядком групп.
    // У каждой точки свёртки есть существо НАД пределом: смерть на 1501 и на 1251, утечка на 1301,
    // доживший на 1601. Без поштучного клампа один долгожитель перекрыл бы раннюю гибель остальных
    // (разбор D205), и предел на сумме вместо предела на существе прошёл бы незамеченным.
    const slots = [
      surviving(1, 30),
      leaking(0, 60),
      dying(0, 100),
      leaking(1, 1300),
      dying(1, 400),
      surviving(0, 1600),
      dying(0, 1500),
      surviving(1, 700),
      leaking(0, 200),
      dying(1, 1250),
      leaking(1, 15),
      surviving(0, 44),
    ];
    expect(slots).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    // Смерти стоят в слотах 2, 4, 6 и 9, утечки — в 1, 3, 8 и 10, а слот 0 занят выжившим группы 1
    // с самой короткой историей. Подмена `activeTicks[slot]` на `activeTicks[0]` дала бы на всех
    // трёх точках одно и то же 31 вместо двенадцати разных чисел.
    expect(state.activeTicks[0]).toBe(30);

    stepWave(state, [], 1);

    // Шаг движения добавил каждому по тику: 31, 61, 101, 1301, 401, 1601, 1501, 701, 201, 1251, 16
    // и 45. Восемь выбыли, четверо остались.
    expect(state.killed).toBe(4);
    expect(state.leakedCount).toBe(4);
    expect(state.alive).toBe(4);

    // Две первые точки — шаги смертей и утечки — пишут прямо в запись группы, и после тика в ней
    // лежат только они. Группа 0: смерти 101 и 1200 (1501 срезано пределом) плюс утечки 61 и 201.
    // Группа 1: смерти 401 и 1200 (срезано с 1251) плюс утечки 1200 (срезано с 1301) и 16.
    expect(state.telemetry[0].sumLifetimeCappedTicks).toBe(1563);
    expect(state.telemetry[1].sumLifetimeCappedTicks).toBe(2817);

    const collected = collectTelemetry(state, spec.groups);
    expect(collected[0].survivedAtCap).toBe(2);
    expect(collected[1].survivedAtCap).toBe(2);

    // Третья точка живёт в `collectTelemetry` и пишет в КОПИЮ записи: к 1563 добавились 1200
    // (срезано с 1601) и 45, к 2817 — 31 и 701.
    expect(collected[0].sumLifetimeCappedTicks).toBe(2808);
    expect(collected[1].sumLifetimeCappedTicks).toBe(3549);
    expect(collected[0].sumLifetimeCappedTicks - state.telemetry[0].sumLifetimeCappedTicks).toBe(1245);
    expect(collected[1].sumLifetimeCappedTicks - state.telemetry[1].sumLifetimeCappedTicks).toBe(732);

    // Сырой `sumActiveTicks` сохраняется несрезанным (D205), и у ОБЕИХ групп он отличается от
    // свёрнутого: 3510 против 2808 и 3701 против 3549. Совпади две величины хоть у одной группы —
    // подмена одной другой прошла бы там незамеченной.
    expect(collected[0].sumActiveTicks).toBe(3510);
    expect(collected[1].sumActiveTicks).toBe(3701);
  });

  it('поштучный счётчик обнуляется при переиспользовании слота', () => {
    // D216: счётчик живёт ВНЕ `creatures.columns` (в хэше ему места нет, D186 и D191), поэтому
    // `freeSlot` его не обнуляет — обнуление привязано к переиспользованию слота.
    const state = startWave(content, bareLayout(), foldSpec(), SEED);
    const slot = allocSlot(state);
    state.activeTicks[slot] = 777;
    freeSlot(state, slot);
    expect(allocSlot(state)).toBe(slot);
    expect(state.activeTicks[slot]).toBe(0);
  });
});
