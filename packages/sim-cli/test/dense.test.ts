/**
 * Бот-строитель `dense` (T-0.8.5; D120, уточнено D329 и D333).
 *
 * Критерий карточки — два теста: «Тот же сид → та же расстановка» и «бот не ставит башню,
 * перекрывающую путь» (отказ `applyBuildAction`, бот берёт следующую клетку). Остальные держат шаги
 * D120, оба места, которые закрыл D329 (геном для `dpsEffective`), и редакцию D333: бот покупает, пока
 * хватает АТФ, контрмера из карты приоритетнее и при нехватке АТФ ничего другого не покупается,
 * клетка выбирается по покрытию маршрута врага, а маршрут — это клетки, где существа прошлой волны
 * провели не менее трёх «существо-тиков», и пути дикого типа по сосудам до первой волны.
 *
 * Перекрытие пути на `bloodstream` не воспроизводится вовсе: строма там нигде не единственная
 * дорога — ядро связано со входами сосудами. Поэтому кейс идёт на своей карте, где вход выходит в
 * сосуд через одну клетку стромы. Строма такой карты должна быть открыта классу без генов маршрута,
 * иначе загрузка контента отвергнет биом (D309), — отсюда нулевой порог стромы в её ручках.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import type {
  BiomeJson,
  BuildAction,
  ContentIndex,
  Genome,
  Layout,
  MutationCard,
  RawContentFiles,
  TowerInstance,
  TuningJson,
  WaveResult,
  WaveSpec,
} from '@antigen/core';
import {
  CellType,
  EVENT_STRIDE,
  EventType,
  GENE,
  GENE_COUNT,
  applyBuildAction,
  applyLayout,
  dpsEffective,
  emptyTelemetry,
  loadContent,
  makeGrid,
  towerRadiusUnits,
  walkable,
  wildTypeGenome,
} from '@antigen/core';

import type { DenseDecision } from '../src/bots/dense';
import { MIN_ROUTE_CREATURE_TICKS, denseBot, observedRouteCells, wildRouteCells } from '../src/bots/dense';
import type { BuildContext } from '../src/bots/index';
import { meanWaveGenome, runBotRun } from '../src/bots/index';
import { contentPath, loadContentFromDisk } from '../src/content';

const content = loadContentFromDisk();
const BIOME = 'biome:bloodstream';
const SEED = 0x3a7f19c2;

/** Клетка в мировых единицах (§17.2): позиции в журнале волны лежат в них. */
const CELL_UNITS = 1024;

function emptyLayout(biome: string): Layout {
  return { biome, towers: [], barriers: [], zones: [] };
}

/** Контекст фазы строительства на пустом поле до первой волны. */
function context(c: ContentIndex, biome: string, overrides: Partial<BuildContext> = {}): BuildContext {
  return {
    content: c,
    biome: c.biomes[biome],
    layout: emptyLayout(biome),
    atp: c.tuning.economy.startAtp,
    wave: 1,
    cards: [],
    lastWave: null,
    lastResult: null,
    ...overrides,
  };
}

/** План бота на одной фазе: все его решения по порядку и итоговые действия. */
function plan(ctx: BuildContext): { decisions: DenseDecision[]; actions: BuildAction[] } {
  const decisions: DenseDecision[] = [];
  const actions = denseBot({ onDecision: (d) => decisions.push(d) }).build(ctx);
  return { decisions, actions };
}

/** Башни из действий `build`, по порядку. */
function towersOf(actions: readonly BuildAction[]): string[] {
  return actions.map((a) => (a.type === 'build' ? a.tower : a.type));
}

/** Клетки из действий `build`, по порядку. */
function cellsOf(actions: readonly BuildAction[]): number[] {
  return actions.map((a) => (a.type === 'build' ? a.cell : -1));
}

/** Карта с подсказками-башнями — остальные поля не читает ни бот, ни раннер. */
function card(towers: readonly string[]): MutationCard {
  return {
    id: 'card:test',
    eliteIndex: 0,
    gen: 1,
    niche: 0,
    gene: GENE.hp,
    delta: 100,
    template: 'T_HP',
    params: {},
    attribution: { share: 0 },
    counterHints: towers.map((id) => ({ id, kind: 'tower' as const, available: true })),
  };
}

/** Башня без улучшений — та же запись, что кладёт покупка. */
function probe(c: ContentIndex, type: string): TowerInstance {
  const data = c.towers[type];
  return {
    id: 0,
    type,
    x: 0,
    y: 0,
    a: 0,
    b: 0,
    priority: data.priority,
    hp: data.hp,
    disabledTicks: 0,
    invested: data.cost,
  };
}

/**
 * Эталон выбора по D120 вещественным делением — другой записью, чем перекрёстное умножение бота:
 * наибольший `dpsEffective / cost`, при равенстве — меньший id.
 */
function expectedTower(c: ContentIndex, genome: Genome): string {
  const ids = Object.keys(c.towers).sort();
  let best = ids[0];
  for (const id of ids) {
    const ratio = dpsEffective(c, probe(c, id), genome) / c.towers[id].cost;
    const bestRatio = dpsEffective(c, probe(c, best), genome) / c.towers[best].cost;
    if (ratio > bestRatio) best = id;
  }
  return best;
}

/** Состав из одной группы заданного генома. */
function waveOf(genome: Genome, count: number): WaveSpec {
  return {
    wave: 1,
    biomassBudget: 0,
    groups: [{ genome, count, spawnIndex: 0 } as WaveSpec['groups'][number]],
    fallback: false,
  };
}

/**
 * Итог волны с заданным журналом событий: остальные поля нейтральны — бот читает только `events`.
 * Журнал собирается тестом по §17.5, а не прогоном: так порог «не менее трёх существо-тиков» виден
 * до единицы, а не угадывается по тому, как долго существо идёт через клетку.
 */
function resultWith(c: ContentIndex, biome: string, events: readonly number[]): WaveResult {
  return {
    hash: '0000000000000000',
    ticks: 0,
    leakedBiomass: 0,
    killedBiomass: 0,
    spawnedBiomass: 0,
    coreDamage: 0,
    killed: 0,
    leaked: 0,
    survived: 0,
    deathHeat: new Int32Array(0),
    leakHeat: new Int32Array(0),
    telemetry: [],
    total: emptyTelemetry(emptyLayout(biome), c.biomes[biome]),
    events: Int32Array.from(events),
  };
}

/** Записи `MOVE` существа в клетке: `[tick, type, id, 0, x, y]`, позиция — середина клетки (D117). */
function moves(width: number, cell: number, creatureTicks: number): number[] {
  const x = (cell % width) * CELL_UNITS + CELL_UNITS / 2;
  const y = Math.trunc(cell / width) * CELL_UNITS + CELL_UNITS / 2;
  const out: number[] = [];
  for (let tick = 0; tick < creatureTicks; tick++) out.push(tick, EventType.MOVE, tick, 0, x, y);
  expect(out.length).toBe(creatureTicks * EVENT_STRIDE);
  return out;
}

/**
 * Эталон выбора клетки (D120, D333): среди клеток, на которых постройка допустима, — наибольшее
 * число клеток маршрута в радиусе башни по центрам клеток (D106: включительно), при равенстве —
 * меньший индекс. Считается вещественной геометрией в клетках, а не целыми мировыми единицами бота.
 */
function expectedCell(
  c: ContentIndex,
  layout: Layout,
  tower: string,
  route: readonly number[],
): { cell: number; coverage: number } {
  const biome = c.biomes[layout.biome];
  const grid = makeGrid(biome);
  applyLayout(grid, layout);
  const radius = towerRadiusUnits(c.towers[tower]) / CELL_UNITS;
  let best = { cell: -1, coverage: -1 };
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    const trial: Layout = { ...layout, towers: [...layout.towers] };
    if (!applyBuildAction(c, trial, { type: 'build', tower, cell }).ok) continue;
    let coverage = 0;
    for (const r of route) {
      const dx = (r % biome.width) - (cell % biome.width);
      const dy = Math.trunc(r / biome.width) - Math.trunc(cell / biome.width);
      if (dx * dx + dy * dy <= radius * radius) coverage++;
    }
    if (coverage > best.coverage) best = { cell, coverage };
  }
  return best;
}

/**
 * Карта «вход через одну клетку стромы»: вход (0, 1) выходит в сосуд только через `+` в (2, 1) —
 * соседи сверху и снизу стенки, а диагональ в (2, 2) срезала бы угол стенки (§5.2). Вторая клетка
 * стромы (2, 2) путь не рвёт.
 */
const CHOKE: BiomeJson = {
  id: 'biome:test_choke',
  width: 16,
  height: 12,
  map: [
    '################',
    'S.+.........CC##',
    '##+#########CC##',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
  ],
  spawns: [{ x: 0, y: 1 }],
  core: { x: 12, y: 1 },
  routeTagRules: [{ tag: 1, rows: [1, 1] }],
  waveCapTicks: 2400,
  lockedGenes: [],
  landmarks: [{ id: 'test_channel', kind: 'route', cells: [{ x0: 1, y0: 1, x1: 11, y1: 1 }] }],
};

/** Контент с картой-удавкой вместо биомов диска; строма открыта классу без генов маршрута. */
function chokeContent(): ContentIndex {
  const read = (name: string): unknown => JSON.parse(readFileSync(contentPath(name), 'utf8')) as unknown;
  const tuning = read('tuning') as TuningJson;
  return loadContent({
    biomes: { [CHOKE.id]: CHOKE },
    towers: read('towers'),
    genes: read('genes'),
    tuning: { ...tuning, movement: { ...tuning.movement, stromaPathPreferencePermille: 0 } },
  } as RawContentFiles);
}

/**
 * Потолок теста с полным забегом бота: в одиночку он идёт секунды, но полный `pnpm test` гоняет
 * пакеты параллельно, и умолчание Vitest в 5 с краснеет на исправном коде (прецедент — тест кровотока).
 */
const HEAVY_MS = 30_000;

describe('T-0.8.5 · бот-строитель dense', () => {
  it(
    'Тот же сид → та же расстановка',
    () => {
      const opts = { seed: SEED, difficulty: 'outbreak', biome: BIOME, waves: 4 } as const;
      const first = runBotRun(content, { ...opts, builder: denseBot() });
      const second = runBotRun(content, { ...opts, builder: denseBot() });

      expect(first.waves.map((w) => w.hashWaveEnd)).toEqual(second.waves.map((w) => w.hashWaveEnd));
      expect(first.layout.towers.map((t) => [t.type, t.x, t.y])).toEqual(
        second.layout.towers.map((t) => [t.type, t.x, t.y]),
      );
      // Не пусто и не по одной башне: на стартовые 300 АТФ первая фаза покупает несколько (D333).
      expect(first.layout.towers.length).toBeGreaterThan(0);
      expect(first.waves[0].built.length).toBeGreaterThan(1);
    },
    HEAVY_MS,
  );

  it('бот не ставит башню, перекрывающую путь: applyBuildAction отказывает, бот берёт следующую клетку', () => {
    const choke = chokeContent();
    const biome = choke.biomes[CHOKE.id];
    const width = biome.width;
    const blocking = 1 * width + 2;
    const next = 2 * width + 2;
    // Предпосылка кейса: клетка (2, 1) строима, но постройка на ней рвёт путь.
    expect(makeGrid(biome).cells[blocking]).toBe(CellType.buildable);
    expect(
      applyBuildAction(choke, emptyLayout(CHOKE.id), { type: 'build', tower: 'tower:macrophage', cell: blocking }).ok,
    ).toBe(false);

    // Карта называет макрофаг — бот берёт его, радиус известен: 2.5 клетки.
    const { decisions, actions } = plan(context(choke, CHOKE.id, { cards: [card(['tower:macrophage'])], atp: 1000 }));
    expect(decisions[0].reason).toBe('counter');
    expect(decisions[0].refusedCells).toBe(1);
    expect(actions[0]).toEqual({ type: 'build', tower: 'tower:macrophage', cell: next });
    // Покрытие (2, 2) по центрам клеток и включительно (D106): ряд маршрута на dy = 1, |dx| ≤ 2 —
    // клетки (0..4, 1), пять штук.
    expect(decisions[0].coverage).toBe(5);

    // Подходящих клеток больше нет — единственная оставшаяся рвёт путь: цикл покупок кончается, а не
    // зацикливается и не ставит башню туда, где её не принял бы `applyBuildAction`.
    expect(actions).toHaveLength(1);
    const last = decisions[decisions.length - 1];
    expect(last.affordable).toBe(true);
    expect(last.cell).toBe(-1);
    expect(last.refusedCells).toBe(1);
    expect(cellsOf(actions)).not.toContain(blocking);
  });

  it('на стартовый капитал бот покупает несколько башен и не тратит больше, чем есть (D333)', () => {
    const ctx = context(content, BIOME);
    const { decisions, actions } = plan(ctx);

    expect(ctx.atp).toBe(content.tuning.economy.startAtp);
    expect(actions.length).toBeGreaterThan(1);
    const spent = towersOf(actions).reduce((sum, tower) => sum + content.towers[tower].cost, 0);
    expect(spent).toBeLessThanOrEqual(ctx.atp);

    // Покупки идут, пока хватает АТФ: последнее решение — «не хватает», а остаток меньше цены башни,
    // которую бот купил бы следующей.
    const last = decisions[decisions.length - 1];
    expect(last.affordable).toBe(false);
    expect(last.cell).toBe(-1);
    expect(ctx.atp - spent).toBeLessThan(content.towers[last.tower].cost);

    // План исполним с нуля: каждое действие принимает `applyBuildAction`, клетки не повторяются.
    const layout = emptyLayout(BIOME);
    for (const action of actions) expect(applyBuildAction(content, layout, action).ok).toBe(true);
    expect(new Set(cellsOf(actions)).size).toBe(actions.length);
  });

  it('контрмера из карты покупается первой и один раз, дальше бот продолжает покупки (D333)', () => {
    const counter = 'tower:complement';
    const { decisions, actions } = plan(context(content, BIOME, { cards: [card([counter])], atp: 1000 }));

    expect(decisions[0].reason).toBe('counter');
    expect(towersOf(actions)[0]).toBe(counter);
    // Башни, купленной в этой же фазе, «на поле» ещё нет, но бот её учитывает: второй раз контрмера не
    // покупается, и дальше выбор идёт по урону за цену.
    expect(towersOf(actions).filter((tower) => tower === counter)).toHaveLength(1);
    expect(actions.length).toBeGreaterThan(1);
    expect(decisions[1].reason).toBe('dps');
  });

  it('не хватает АТФ на контрмеру — бот копит и не покупает ничего другого (D120, D333)', () => {
    const counter = 'tower:complement';
    const cost = content.towers[counter].cost;
    const cheapest = Math.min(...Object.values(content.towers).map((t) => t.cost));
    expect(cheapest).toBeLessThan(cost);

    // АТФ меньше цены контрмеры, хотя на более дешёвую башню его хватило бы: бот не покупает ничего.
    const saved = plan(context(content, BIOME, { cards: [card([counter])], atp: cost - 1 }));
    expect(saved.decisions).toHaveLength(1);
    expect(saved.decisions[0].affordable).toBe(false);
    expect(saved.actions).toEqual([]);

    // Хватает ровно на контрмеру: покупка есть, остаток нулевой.
    const exact = plan(context(content, BIOME, { cards: [card([counter])], atp: cost }));
    expect(towersOf(exact.actions)).toEqual([counter]);
  });

  it('копит и в середине фазы: вторая контрмера не по карману — дешёвые башни не покупаются (D333)', () => {
    const first = 'tower:complement';
    const second = 'tower:neutrophil';
    const firstCost = content.towers[first].cost;
    const secondCost = content.towers[second].cost;
    const cheapest = Math.min(...Object.values(content.towers).map((t) => t.cost));
    // После первой контрмеры остаток на одну монету меньше второй, но больше самой дешёвой башни.
    const atp = firstCost + secondCost - 1;
    expect(atp - firstCost).toBeGreaterThanOrEqual(cheapest);

    const { decisions, actions } = plan(context(content, BIOME, { cards: [card([first, second])], atp }));
    expect(towersOf(actions)).toEqual([first]);
    const last = decisions[decisions.length - 1];
    expect(last.reason).toBe('counter');
    expect(last.tower).toBe(second);
    expect(last.affordable).toBe(false);
  });

  it('контрмера, которая уже стоит на поле, не считается: выбор идёт по урону за цену', () => {
    const counter = 'tower:complement';
    const layout = emptyLayout(BIOME);
    const cell = routeNeighbour(content, layout);
    expect(applyBuildAction(content, layout, { type: 'build', tower: counter, cell }).ok).toBe(true);
    const { decisions } = plan(context(content, BIOME, { cards: [card([counter])], layout, atp: 1000 }));
    expect(decisions[0].reason).toBe('dps');
  });

  it('dpsEffective считается против среднего генома прошлой волны, до первой волны — против дикого типа (D329)', () => {
    const wild = wildTypeGenome(content);
    const first = plan(context(content, BIOME, { atp: 1000 }));
    expect(first.decisions[0].tower).toBe(expectedTower(content, wild));

    // Прошлая волна — сплошь стойкие к кинетике: башня кинетического урона теряет свою долю.
    const resistant = Int32Array.from(wild);
    resistant[GENE.resist_kinetic] = content.genes[GENE.resist_kinetic].max * content.genes[GENE.resist_kinetic].scale;
    const lastWave = waveOf(resistant, 10);
    const later = plan(
      context(content, BIOME, { atp: 1000, wave: 2, lastWave, lastResult: resultWith(content, BIOME, []) }),
    );
    expect(later.decisions[0].tower).toBe(expectedTower(content, meanWaveGenome(lastWave)));
    expect(later.decisions[0].tower).not.toBe(first.decisions[0].tower);
  });

  it('средний геном волны — вес по числу существ, усечение к целому (D329)', () => {
    const a = new Int32Array(GENE_COUNT);
    const b = new Int32Array(GENE_COUNT);
    a[GENE.hp] = 1000;
    b[GENE.hp] = 2001;
    a[GENE.path_preference] = 0;
    b[GENE.path_preference] = -1;
    const spec: WaveSpec = {
      wave: 3,
      biomassBudget: 0,
      groups: [
        { genome: a, count: 3, spawnIndex: 0 } as WaveSpec['groups'][number],
        { genome: b, count: 1, spawnIndex: 1 } as WaveSpec['groups'][number],
      ],
      fallback: false,
    };
    const mean = meanWaveGenome(spec);
    expect(mean[GENE.hp]).toBe(1250); // (3 × 1000 + 2001) / 4 = 1250,25
    expect(mean[GENE.path_preference]).toBe(0); // −1 / 4 → к нулю, а не вниз
  });

  it('бот без памяти: тот же контекст дважды даёт тот же план', () => {
    const bot = denseBot();
    const ctx = context(content, BIOME, { atp: 700, cards: [card(['tower:neutrophil'])] });
    expect(bot.build(ctx)).toEqual(bot.build(ctx));
    expect(denseBot().build(ctx)).toEqual(bot.build(ctx));
  });
});

describe('D333 · маршрут врага: пути дикого типа до первой волны, дальше — где ходили существа', () => {
  it('путь первой фазы — сосуды: 54 клетки, ни одной стромы на bloodstream', () => {
    const biome = content.biomes[BIOME];
    const grid = makeGrid(biome);
    const route = Array.from(wildRouteCells(content, biome));

    expect(route).toHaveLength(54);
    expect(new Set(route).size).toBe(route.length);
    expect([...route].sort((x, y) => x - y)).toEqual(route);
    // Строма (`buildable`) — единственная клетка, где игрок ставит башни; дикий тип по ней не ходит
    // (D309), и в маршрут она не входит.
    for (const cell of route) {
      expect(grid.cells[cell], `клетка ${cell}`).not.toBe(CellType.buildable);
      expect(walkable(grid, cell)).toBe(true);
    }
    for (const spawn of biome.spawns) expect(route).toContain(spawn.y * biome.width + spawn.x);
    expect(route.some((cell) => grid.cells[cell] === CellType.core_organ)).toBe(true);
  });

  it('до первой волны покрытие клетки считается по путям дикого типа, а клетка — первая из лучших (D333)', () => {
    const biome = content.biomes[BIOME];
    const route = Array.from(wildRouteCells(content, biome));
    const layout = emptyLayout(BIOME);
    const { decisions, actions } = plan(context(content, BIOME, { atp: 1000 }));

    // Каждая покупка фазы — лучшая по покрытию клетка из допустимых на расстановке, куда прошлые
    // покупки этой же фазы уже поставлены; при равенстве — меньший индекс (то есть `(y, x)`).
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i];
      if (action.type !== 'build') throw new Error('ожидалась постройка');
      const expected = expectedCell(content, layout, action.tower, route);
      expect({ cell: action.cell, coverage: decisions[i].coverage }, `покупка ${i}`).toEqual(expected);
      expect(applyBuildAction(content, layout, action).ok).toBe(true);
    }
    expect(actions.length).toBeGreaterThan(1);
  });

  it('существо-тики считаются по записям MOVE, порог — три: ровно на пороге клетка входит, ниже — нет', () => {
    const biome = content.biomes[BIOME];
    const width = biome.width;
    const at = (x: number, y: number): number => y * width + x;
    expect(MIN_ROUTE_CREATURE_TICKS).toBe(3);

    // Клетки одного ряда: ровно порог, на единицу ниже порога, заметно выше.
    const events = [
      ...moves(width, at(5, 2), MIN_ROUTE_CREATURE_TICKS),
      ...moves(width, at(6, 2), MIN_ROUTE_CREATURE_TICKS - 1),
      ...moves(width, at(7, 2), MIN_ROUTE_CREATURE_TICKS + 4),
    ];
    // Записи не движения на клетки не работают, даже когда их слова `a` и `b` выглядят позицией:
    // три `HIT` с «координатами» клетки (8, 2) прошли бы порог, если бы декодер не смотрел на тип.
    for (let k = 0; k < MIN_ROUTE_CREATURE_TICKS; k++) {
      events.push(k, EventType.HIT, 99, 0, 8 * CELL_UNITS + CELL_UNITS / 2, 2 * CELL_UNITS + CELL_UNITS / 2);
    }
    const route = Array.from(observedRouteCells(biome, resultWith(content, BIOME, events)));

    expect(route).toEqual([at(5, 2), at(7, 2)]);
  });

  it('счёт идёт по существо-тикам, а не по существам: одно существо, три тика в клетке — клетка входит', () => {
    const biome = content.biomes[BIOME];
    const cell = 3 * biome.width + 9;
    // Три записи одного и того же существа (id 7) подряд в одной клетке.
    const x = (cell % biome.width) * CELL_UNITS + 100;
    const y = Math.trunc(cell / biome.width) * CELL_UNITS + 900;
    const events = [
      0,
      EventType.MOVE,
      7,
      0,
      x,
      y,
      1,
      EventType.MOVE,
      7,
      0,
      x + 5,
      y,
      2,
      EventType.MOVE,
      7,
      0,
      x + 10,
      y,
    ];
    expect(Array.from(observedRouteCells(biome, resultWith(content, BIOME, events)))).toEqual([cell]);
  });

  it('после первой волны бот считает покрытие по наблюдаемому маршруту, а не по путям дикого типа', () => {
    const biome = content.biomes[BIOME];
    const width = biome.width;
    const visited = 2 * width + 5; // клетка сосуда, на которой существа провели три тика
    const lastResult = resultWith(content, BIOME, moves(width, visited, MIN_ROUTE_CREATURE_TICKS));
    const route = Array.from(observedRouteCells(biome, lastResult));
    expect(route).toEqual([visited]);

    // АТФ ровно на одну покупку лучшей башни (до первой волны — против дикого типа, D329).
    const tower = expectedTower(content, wildTypeGenome(content));
    const atp = content.towers[tower].cost;
    const observed = plan(context(content, BIOME, { atp, wave: 2, lastResult }));
    const wild = plan(context(content, BIOME, { atp, wave: 1 }));

    // Маршрут из одной клетки: покрытие любой клетки — ноль или единица, и бот берёт лучшую по тому
    // же правилу, что и на путях дикого типа.
    expect(observed.decisions[0].tower).toBe(tower);
    const expected = expectedCell(content, emptyLayout(BIOME), tower, route);
    expect(expected.coverage).toBe(1);
    expect(observed.decisions[0].coverage).toBe(1);
    expect(cellsOf(observed.actions)).toEqual([expected.cell]);
    // Пути дикого типа покрывают больше: решение действительно зависит от источника маршрута.
    expect(wild.decisions[0].coverage).toBeGreaterThan(observed.decisions[0].coverage);
  });
});

/** Строимая клетка рядом с маршрутом — первая по индексу, на которой постройка допустима. */
function routeNeighbour(c: ContentIndex, layout: Layout): number {
  const grid = makeGrid(c.biomes[layout.biome]);
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    const trial: Layout = { ...layout, towers: [...layout.towers] };
    if (applyBuildAction(c, trial, { type: 'build', tower: 'tower:mast_cell', cell }).ok) return cell;
  }
  throw new Error('на поле нет строимой клетки');
}
