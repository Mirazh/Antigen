/**
 * Бот-строитель `dense` (T-0.8.5; D120, уточнено D329).
 *
 * Критерий карточки — два теста: «Тот же сид → та же расстановка» и «бот не ставит башню,
 * перекрывающую путь» (отказ `applyBuildAction`, бот берёт следующую клетку). Остальные держат шаги
 * D120 и оба места, которые закрыл D329: геном, против которого считается `dpsEffective`, и
 * покрытие маршрута по `distBase`.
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
  ContentIndex,
  Genome,
  Layout,
  MutationCard,
  RawContentFiles,
  TowerInstance,
  TuningJson,
  WaveSpec,
} from '@antigen/core';
import {
  CellType,
  GENE,
  GENE_COUNT,
  applyBuildAction,
  dpsEffective,
  makeGrid,
  walkable,
  wildTypeGenome,
  loadContent,
} from '@antigen/core';

import type { DenseDecision } from '../src/bots/dense';
import { denseBot, routeCells } from '../src/bots/dense';
import type { BuildContext } from '../src/bots/index';
import { meanWaveGenome, runBotRun } from '../src/bots/index';
import { contentPath, loadContentFromDisk } from '../src/content';

const content = loadContentFromDisk();
const BIOME = 'biome:bloodstream';
const SEED = 0x3a7f19c2;

function emptyLayout(biome: string): Layout {
  return { biome, towers: [], barriers: [], zones: [] };
}

/** Контекст фазы строительства на пустом поле. */
function context(c: ContentIndex, biome: string, overrides: Partial<BuildContext> = {}): BuildContext {
  return {
    content: c,
    biome: c.biomes[biome],
    layout: emptyLayout(biome),
    atp: c.tuning.economy.startAtp,
    wave: 1,
    cards: [],
    lastWave: null,
    ...overrides,
  };
}

/** Решение бота на одной фазе. */
function decide(ctx: BuildContext): {
  decision: DenseDecision;
  actions: ReturnType<ReturnType<typeof denseBot>['build']>;
} {
  let decision: DenseDecision | undefined;
  const actions = denseBot({ onDecision: (d) => (decision = d) }).build(ctx);
  if (decision === undefined) throw new Error('бот не сообщил решения');
  return { decision, actions };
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
      // Не пусто: одна покупка за фазу, пока хватает АТФ (D120).
      expect(first.layout.towers.length).toBeGreaterThan(0);
      for (const wave of first.waves) expect(wave.built.length).toBeLessThanOrEqual(1);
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
    const { decision, actions } = decide(context(choke, CHOKE.id, { cards: [card(['tower:macrophage'])] }));
    expect(decision.reason).toBe('counter');
    expect(decision.refusedCells).toBe(1);
    expect(actions).toEqual([{ type: 'build', tower: 'tower:macrophage', cell: next }]);
    // Покрытие (2, 2) по центрам клеток и включительно (D106): ряд маршрута на dy = 1, |dx| ≤ 2 —
    // клетки (0..4, 1), пять штук.
    expect(decision.coverage).toBe(5);
  });

  it('контрмера-башня из карты, которой нет на поле, покупается; не хватает АТФ — бот копит (D120)', () => {
    const counter = 'tower:complement';
    const cost = content.towers[counter].cost;
    const bought = decide(context(content, BIOME, { cards: [card([counter])], atp: cost }));
    expect(bought.decision.reason).toBe('counter');
    expect(bought.actions).toEqual([{ type: 'build', tower: counter, cell: bought.decision.cell }]);

    // АТФ меньше цены контрмеры, хотя на другую башню его хватило бы: бот не покупает ничего.
    const cheapest = Math.min(...Object.values(content.towers).map((t) => t.cost));
    expect(cheapest).toBeLessThan(cost);
    const saved = decide(context(content, BIOME, { cards: [card([counter])], atp: cost - 1 }));
    expect(saved.decision.affordable).toBe(false);
    expect(saved.actions).toEqual([]);
  });

  it('контрмера, которая уже стоит на поле, не считается: выбор идёт по урону за цену', () => {
    const counter = 'tower:complement';
    const layout = emptyLayout(BIOME);
    const cell = routeNeighbour(content, layout);
    expect(applyBuildAction(content, layout, { type: 'build', tower: counter, cell }).ok).toBe(true);
    const { decision } = decide(context(content, BIOME, { cards: [card([counter])], layout, atp: 1000 }));
    expect(decision.reason).toBe('dps');
  });

  it('dpsEffective считается против среднего генома прошлой волны, до первой волны — против дикого типа (D329)', () => {
    const wild = wildTypeGenome(content);
    const first = decide(context(content, BIOME, { atp: 1000 }));
    expect(first.decision.tower).toBe(expectedTower(content, wild));

    // Прошлая волна — сплошь стойкие к кинетике: башня кинетического урона теряет свою долю.
    const resistant = Int32Array.from(wild);
    resistant[GENE.resist_kinetic] = content.genes[GENE.resist_kinetic].max * content.genes[GENE.resist_kinetic].scale;
    const lastWave = waveOf(resistant, 10);
    const later = decide(context(content, BIOME, { atp: 1000, wave: 2, lastWave }));
    expect(later.decision.tower).toBe(expectedTower(content, meanWaveGenome(lastWave)));
    expect(later.decision.tower).not.toBe(first.decision.tower);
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

  it('маршрут D329 — клетки от каждого входа до ядра, общие клетки один раз', () => {
    const biome = content.biomes[BIOME];
    const route = Array.from(routeCells(biome));
    const grid = makeGrid(biome);

    expect(new Set(route).size).toBe(route.length);
    expect([...route].sort((x, y) => x - y)).toEqual(route);
    for (const spawn of biome.spawns) expect(route).toContain(spawn.y * biome.width + spawn.x);
    expect(route.some((cell) => grid.cells[cell] === CellType.core_organ)).toBe(true);
    for (const cell of route) expect(walkable(grid, cell)).toBe(true);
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
