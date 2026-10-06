/**
 * Бот-строитель `dense` (T-0.8.5): детерминированный строитель, моделирующий опытного игрока, — тот
 * единственный игрок, которым день 8 меряет утечку (§18.1, D120, уточнено D329).
 *
 * Алгоритм — D120 по шагам, с двумя местами, которые закрыл D329:
 *
 * 1. **Одна покупка за фазу строительства** — при `atp ≥ cost`.
 * 2. **Какая башня.** Если карта ближайшей волны называет контрмеру `tower:*`, которой ещё нет на
 *    поле, — она; не хватает АТФ — бот копит и не покупает ничего другого. Иначе — башня с
 *    наибольшим `dpsEffective / cost`, тай-брейк — меньший id. `dpsEffective` считается против
 *    среднего генома ПРОШЛОЙ волны (D329: вес — число существ, усечение к целому), а до первой волны
 *    — против дикого типа. Подсказки не про башни в фазе 0 не читаются: арсенал — четыре башни §6.2.
 * 3. **Куда.** Строимая клетка с наибольшим покрытием пути: число клеток кратчайших маршрутов от
 *    каждого входа к ядру по полю `distBase`, лежащих в радиусе башни по центрам клеток (D329);
 *    клетка, общая для маршрутов разных входов, считается один раз. Маршрут — цепочка направлений
 *    того же прохода Дейкстры, что строит `distBase` (`buildBaseField`). Равное покрытие — по
 *    возрастанию `(y, x)`; клетку, на которой `applyBuildAction` отказывает (путь перекрыт, §5.2),
 *    бот пропускает и берёт следующую.
 *
 * Бот читает карты и поле, а не геномы популяции (§18.1, P-C): игрок геномов тоже не видит, а
 * средний геном прошлой волны — то, что он видел на поле фенотипами (P-B).
 *
 * **Чисел игры здесь нет** (§18.5): цены, радиусы и урон приходят из контента, а единственная
 * константа — размер клетки в мировых единицах — берётся у ядра.
 */

import type { BiomeData, BuildAction, ContentIndex, Genome, Layout, TowerInstance } from '@antigen/core';
import {
  CellType,
  DIR_VECTORS,
  applyBuildAction,
  applyLayout,
  buildBaseField,
  dpsEffective,
  makeGrid,
  neighbor,
  runArsenal,
  towerRadiusUnits,
  wildTypeGenome,
} from '@antigen/core';

import type { BuildContext, Builder } from './index';
import { meanWaveGenome } from './index';

/** Префикс пространства башен (D37): подсказка с ним — контрмера-башня. */
const TOWER_PREFIX = 'tower:';

/**
 * Клетка в мировых единицах (§17.2: 1 клетка = 1024) — длина прямого шага `DIR_VECTORS[0]` ядра, а не
 * литерал: радиус башни ядро меряет в тех же единицах (`towerRadiusUnits`, D106).
 */
const CELL_UNITS = DIR_VECTORS[0][0];

/** Почему бот выбрал башню. */
export type DenseReason = 'counter' | 'dps';

/** Решение бота в одной фазе строительства — для тестов и отчёта страницы сложности. */
export interface DenseDecision {
  wave: number;
  /** Башня, которую бот хочет купить. */
  tower: string;
  /** `counter` — контрмера из карты, `dps` — наибольший урон за цену. */
  reason: DenseReason;
  /** Хватило ли АТФ; нет — бот копит (D120). */
  affordable: boolean;
  /** Клетка покупки; `−1` — покупки нет. */
  cell: number;
  /** Покрытие маршрута в радиусе башни из выбранной клетки. */
  coverage: number;
  /** Клеток, на которых `applyBuildAction` отказал до выбранной. */
  refusedCells: number;
}

/** Параметры бота. */
export interface DenseBotOptions {
  /** Наблюдатель решений: вызывается на каждой фазе, на покупку не влияет. */
  onDecision?: (decision: DenseDecision) => void;
}

/**
 * Бот `dense` — единственная форма бота фазы 0 (T-0.8.5): `Builder`, а не функция одной покупки.
 *
 * @param opts наблюдатель решений
 */
export function denseBot(opts: DenseBotOptions = {}): Builder {
  return {
    build(ctx: BuildContext): BuildAction[] {
      const decision = decide(ctx);
      opts.onDecision?.(decision);
      return decision.cell < 0 ? [] : [{ type: 'build', tower: decision.tower, cell: decision.cell }];
    },
  };
}

/** Решение фазы: башня, затем клетка. */
function decide(ctx: BuildContext): DenseDecision {
  const counter = counterTower(ctx);
  const tower = counter ?? bestDpsPerCost(ctx);
  const decision: DenseDecision = {
    wave: ctx.wave,
    tower,
    reason: counter === null ? 'dps' : 'counter',
    affordable: ctx.atp >= ctx.content.towers[tower].cost,
    cell: -1,
    coverage: 0,
    refusedCells: 0,
  };
  if (!decision.affordable) return decision;

  // Проба на своей копии: `applyBuildAction` правит расстановку только при успехе, поэтому одной
  // копии хватает на все отказы подряд.
  const trial: Layout = { ...ctx.layout, towers: [...ctx.layout.towers] };
  for (const { cell, coverage } of rankCells(ctx, tower)) {
    if (applyBuildAction(ctx.content, trial, { type: 'build', tower, cell }).ok) {
      decision.cell = cell;
      decision.coverage = coverage;
      return decision;
    }
    decision.refusedCells++;
  }
  return decision;
}

/**
 * Контрмера-башня из карт ближайшей волны, которой ещё нет на поле: первая по порядку карт и
 * подсказок. Башня вне арсенала забега (`locked`, D232) купить нельзя — такая подсказка пропускается.
 */
function counterTower(ctx: BuildContext): string | null {
  const unlocked = runArsenal(ctx.layout).unlocked;
  const placed = new Set(ctx.layout.towers.map((t) => t.type));
  for (const card of ctx.cards) {
    for (const hint of card.counterHints) {
      if (!hint.id.startsWith(TOWER_PREFIX) || placed.has(hint.id) || !unlocked.includes(hint.id)) continue;
      if (Object.prototype.hasOwnProperty.call(ctx.content.towers, hint.id)) return hint.id;
    }
  }
  return null;
}

/**
 * Башня с наибольшим `dpsEffective / cost` против среднего генома прошлой волны (D329), тай-брейк —
 * меньший id. Сравнение — перекрёстным умножением, без деления: доли в целых не теряют порядка.
 */
function bestDpsPerCost(ctx: BuildContext): string {
  const genome: Genome = ctx.lastWave === null ? wildTypeGenome(ctx.content) : meanWaveGenome(ctx.lastWave);
  let best = '';
  let bestDps = 0;
  let bestCost = 1;
  for (const id of runArsenal(ctx.layout).unlocked) {
    if (!Object.prototype.hasOwnProperty.call(ctx.content.towers, id)) continue;
    const cost = ctx.content.towers[id].cost;
    const dps = dpsEffective(ctx.content, probeTower(ctx.content, id), genome);
    const better = best === '' || dps * bestCost > bestDps * cost || (dps * bestCost === bestDps * cost && id < best);
    if (better) {
      best = id;
      bestDps = dps;
      bestCost = cost;
    }
  }
  if (best === '') throw new Error('dense: в арсенале забега нет ни одной башни из контента');
  return best;
}

/** Башня без улучшений — та же запись, что кладёт `applyBuildAction` при покупке. */
function probeTower(content: ContentIndex, type: string): TowerInstance {
  const data = content.towers[type];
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

/** Клетка-кандидат и её покрытие маршрута. */
interface RankedCell {
  cell: number;
  coverage: number;
}

/**
 * Строимые клетки по убыванию покрытия маршрута в радиусе башни, при равенстве — по возрастанию
 * `(y, x)`, то есть индекса клетки `y × width + x` (C3).
 */
function rankCells(ctx: BuildContext, tower: string): RankedCell[] {
  const grid = makeGrid(ctx.biome);
  applyLayout(grid, ctx.layout);
  const route = routeCells(ctx.biome);
  const radius = towerRadiusUnits(ctx.content.towers[tower]);
  const radiusSq = radius * radius;
  const width = ctx.biome.width;

  const ranked: RankedCell[] = [];
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    const x = cell % width;
    const y = Math.trunc(cell / width);
    let coverage = 0;
    for (const r of route) {
      const dx = ((r % width) - x) * CELL_UNITS;
      const dy = (Math.trunc(r / width) - y) * CELL_UNITS;
      if (dx * dx + dy * dy <= radiusSq) coverage++;
    }
    ranked.push({ cell, coverage });
  }
  ranked.sort((a, b) => b.coverage - a.coverage || a.cell - b.cell);
  return ranked;
}

/** Клетки маршрутов по биому: поле одно на биом и от расстановки не зависит (D77). */
const ROUTES = new WeakMap<BiomeData, Int32Array>();

/**
 * Клетки кратчайших маршрутов от каждого входа к ядру по полю `distBase` (D329), без повторов, по
 * возрастанию индекса.
 *
 * Маршрут — цепочка направлений базового поля от клетки входа до первой клетки ядра: это и есть
 * кратчайший путь по `distBase` с тай-брейком самого поля. Вход, от которого ядро недостижимо, —
 * испорченный биом, и отказ громкий: такой биом не прошёл бы и загрузку контента.
 *
 * @param biome биом забега
 */
export function routeCells(biome: BiomeData): Int32Array {
  const cached = ROUTES.get(biome);
  if (cached !== undefined) return cached;
  const grid = makeGrid(biome);
  const field = buildBaseField(biome);
  const onRoute = new Uint8Array(grid.cells.length);
  for (const spawn of biome.spawns) {
    let cell = spawn.y * biome.width + spawn.x;
    for (let steps = 0; ; steps++) {
      if (steps > grid.cells.length || cell < 0) {
        throw new Error(`dense: от входа (${spawn.x}, ${spawn.y}) биома ${biome.id} ядро недостижимо по distBase`);
      }
      onRoute[cell] = 1;
      if (field.dist[cell] === 0) break;
      const direction = field.dir[cell];
      if (direction < 0) {
        throw new Error(`dense: от входа (${spawn.x}, ${spawn.y}) биома ${biome.id} ядро недостижимо по distBase`);
      }
      cell = neighbor(grid, cell, direction);
    }
  }
  const cells: number[] = [];
  for (let i = 0; i < onRoute.length; i++) if (onRoute[i] === 1) cells.push(i);
  const route = Int32Array.from(cells);
  ROUTES.set(biome, route);
  return route;
}
