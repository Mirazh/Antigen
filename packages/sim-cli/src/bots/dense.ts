/**
 * Бот-строитель `dense` (T-0.8.5): детерминированный строитель, моделирующий опытного игрока, — тот
 * единственный игрок, которым день 8 меряет утечку (§18.1, D120, уточнено D329 и D333).
 *
 * Фаза строительства — цикл покупок (D333), пока хватает АТФ:
 *
 * 1. **Какая башня.** Если карта ближайшей волны называет контрмеру `tower:*`, которой ещё нет на
 *    поле, — она; «на поле» включает башни, купленные в этой же фазе. Иначе — башня с наибольшим
 *    `dpsEffective / cost`, тай-брейк — меньший id. `dpsEffective` считается против среднего генома
 *    ПРОШЛОЙ волны (D329: вес — число существ, усечение к целому), а до первой волны — против
 *    дикого типа. Подсказки не про башни в фазе 0 не читаются: арсенал — четыре башни §6.2.
 * 2. **Хватает ли АТФ.** Нет — фаза кончается: бот копит и не покупает ничего другого, контрмера
 *    более дешёвой башней не заменяется (D120).
 * 3. **Куда.** Строимая клетка с наибольшим покрытием маршрута врага: число клеток маршрута в радиусе
 *    башни по центрам клеток; клетка, общая для маршрутов разных входов, считается один раз. Равное
 *    покрытие — по возрастанию `(y, x)`, то есть индекса клетки `y × width + x` (C3). Клетку, на
 *    которой `applyBuildAction` отказывает (путь перекрыт, §5.2), бот пропускает и берёт следующую;
 *    подходящей клетки нет — фаза кончается.
 * 4. Башня ложится в пробную расстановку фазы, цена списывается, цикл повторяется.
 *
 * **Маршрут врага** (D333) — то, что игрок видит на экране, а не поле, по которому считает ядро:
 * - до первой волны — клетки кратчайших путей дикого типа от входов к ядру по сосудам, те самые, что
 *   игра показывает слоем «Кратчайшие пути» (D309); строма в них не входит;
 * - дальше — клетки, на которых существа прошлой волны провели не менее `MIN_ROUTE_CREATURE_TICKS`
 *   «существо-тиков»: записей `MOVE` журнала волны (§17.5), по одной на каждое живое существо в
 *   каждом тике (D117).
 * Прежнее прочтение D329 — маршрут по базовому полю `distBase` — включало строму, по которой дикий
 * тип не ходит, и оставляло один из входов прикрытым в разы слабее другого.
 *
 * Бот читает карты, поле и ход прошлой волны, а не геномы популяции (§18.1, P-C): игрок геномов тоже
 * не видит, а средний геном прошлой волны — то, что он видел на поле фенотипами (P-B).
 *
 * **Чисел игры здесь нет** (§18.5): цены, радиусы и урон приходят из контента, а константы ниже —
 * параметры инструмента (порог маршрута, размер клетки в мировых единицах, поля записи журнала).
 */

import type {
  BiomeData,
  BuildAction,
  ContentIndex,
  FlowField,
  Genome,
  Layout,
  TowerInstance,
  WaveResult,
} from '@antigen/core';
import {
  CellType,
  DIR_VECTORS,
  EVENT_STRIDE,
  EventType,
  applyBuildAction,
  applyLayout,
  buildFlowField,
  dpsEffective,
  flowFieldClass,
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
 * литерал: радиус башни ядро меряет в тех же единицах (`towerRadiusUnits`, D106), и в них же лежат
 * позиции записей `MOVE` (D117).
 */
const CELL_UNITS = DIR_VECTORS[0][0];

/**
 * Сколько «существо-тиков» должно набраться в клетке, чтобы она вошла в наблюдаемый маршрут (D333).
 *
 * Параметр инструмента, а не число игры и не ручка `tuning.json`: это порог того, что бот считает
 * «здесь действительно ходят», а не правило боя. Один-два тика — существо задело край клетки
 * по диагонали; три и больше — оно в ней шло.
 */
export const MIN_ROUTE_CREATURE_TICKS = 3;

/** Поля записи журнала событий (§17.5): `[tick, type, subject, object, a, b]`; у `MOVE` `a` и `b` — x и y. */
const EVENT_TYPE = 1,
  EVENT_X = 4,
  EVENT_Y = 5;

/** Почему бот выбрал башню. */
export type DenseReason = 'counter' | 'dps';

/** Решение бота в одном шаге цикла покупок — для тестов и отчёта страницы сложности. */
export interface DenseDecision {
  wave: number;
  /** Башня, которую бот хочет купить. */
  tower: string;
  /** `counter` — контрмера из карты, `dps` — наибольший урон за цену. */
  reason: DenseReason;
  /** Хватило ли АТФ; нет — бот копит и фаза кончается (D120, D333). */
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
  /**
   * Наблюдатель решений: вызывается на каждом шаге цикла покупок, включая последний — тот, после
   * которого фаза кончается; на покупку не влияет.
   */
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
      // Пробная расстановка: покупки этой фазы ложатся в неё, и от неё считаются «уже стоит на поле»,
      // занятые клетки и допустимость пути. `applyBuildAction` правит расстановку только при успехе,
      // поэтому одной копии хватает на все отказы подряд.
      const trial: Layout = { ...ctx.layout, towers: [...ctx.layout.towers] };
      const route = routeOf(ctx);
      const actions: BuildAction[] = [];
      let atp = ctx.atp;
      for (;;) {
        const decision = decide(ctx, trial, route, atp);
        opts.onDecision?.(decision);
        if (decision.cell < 0) break;
        actions.push({ type: 'build', tower: decision.tower, cell: decision.cell });
        atp -= ctx.content.towers[decision.tower].cost;
      }
      return actions;
    },
  };
}

/** Шаг цикла: башня, затем клетка. При успехе башня уже лежит в пробной расстановке. */
function decide(ctx: BuildContext, trial: Layout, route: Int32Array, atp: number): DenseDecision {
  const counter = counterTower(ctx, trial);
  const tower = counter ?? bestDpsPerCost(ctx, trial);
  const decision: DenseDecision = {
    wave: ctx.wave,
    tower,
    reason: counter === null ? 'dps' : 'counter',
    affordable: atp >= ctx.content.towers[tower].cost,
    cell: -1,
    coverage: 0,
    refusedCells: 0,
  };
  if (!decision.affordable) return decision;

  for (const { cell, coverage } of rankCells(ctx, trial, tower, route)) {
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
 * «На поле» — в пробной расстановке, то есть с покупками этой же фазы.
 */
function counterTower(ctx: BuildContext, trial: Layout): string | null {
  const unlocked = runArsenal(trial).unlocked;
  const placed = new Set(trial.towers.map((t) => t.type));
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
function bestDpsPerCost(ctx: BuildContext, trial: Layout): string {
  const genome: Genome = ctx.lastWave === null ? wildTypeGenome(ctx.content) : meanWaveGenome(ctx.lastWave);
  let best = '';
  let bestDps = 0;
  let bestCost = 1;
  for (const id of runArsenal(trial).unlocked) {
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
 * Строимые клетки пробной расстановки по убыванию покрытия маршрута в радиусе башни, при равенстве —
 * по возрастанию `(y, x)`, то есть индекса клетки `y × width + x` (C3).
 */
function rankCells(ctx: BuildContext, trial: Layout, tower: string, route: Int32Array): RankedCell[] {
  const grid = makeGrid(ctx.biome);
  applyLayout(grid, trial);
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

/** Маршрут врага фазы строительства (D333): пути дикого типа до первой волны, дальше — ход прошлой. */
function routeOf(ctx: BuildContext): Int32Array {
  return ctx.lastResult === null
    ? wildRouteCells(ctx.content, ctx.biome)
    : observedRouteCells(ctx.biome, ctx.lastResult);
}

/**
 * Клетки кратчайших путей дикого типа от каждого входа к ядру по сосудам (D309, D333), без повторов, по
 * возрастанию индекса.
 *
 * Путь — цепочка направлений поля класса дикого типа на пустом поле: ровно то, что игра рисует слоем
 * «Кратчайшие пути» и по чему ходят существа без генов маршрута. Класс собирает ядро
 * (`flowFieldClass`) с порогом стромы из контента, поэтому строма в путь не входит, пока порог выше
 * нуля. Вход, от которого ядро недостижимо, — испорченный биом, и отказ громкий: такой биом не прошёл
 * бы и загрузку контента (проверка путей по сосудам, D309).
 *
 * @param content контент забега
 * @param biome биом забега
 */
export function wildRouteCells(content: ContentIndex, biome: BiomeData): Int32Array {
  const grid = makeGrid(biome);
  const field: FlowField = { dist: new Int32Array(grid.cells.length), dir: new Int8Array(grid.cells.length) };
  buildFlowField(grid, flowFieldClass(content, wildTypeGenome(content)), field);
  const onRoute = new Uint8Array(grid.cells.length);
  for (const spawn of biome.spawns) {
    let cell = spawn.y * biome.width + spawn.x;
    for (let steps = 0; ; steps++) {
      if (steps > grid.cells.length || cell < 0) {
        throw new Error(
          `dense: от входа (${spawn.x}, ${spawn.y}) биома ${biome.id} ядро недостижимо по путям дикого типа`,
        );
      }
      onRoute[cell] = 1;
      if (field.dist[cell] === 0) break;
      const direction = field.dir[cell];
      if (direction < 0) {
        throw new Error(
          `dense: от входа (${spawn.x}, ${spawn.y}) биома ${biome.id} ядро недостижимо по путям дикого типа`,
        );
      }
      cell = neighbor(grid, cell, direction);
    }
  }
  const cells: number[] = [];
  for (let i = 0; i < onRoute.length; i++) if (onRoute[i] === 1) cells.push(i);
  return Int32Array.from(cells);
}

/**
 * Клетки, на которых существа прошлой волны провели не менее `MIN_ROUTE_CREATURE_TICKS`
 * «существо-тиков» (D333), по возрастанию индекса.
 *
 * Единица счёта — запись `MOVE` журнала волны: ядро пишет её на каждое живое существо в каждом тике
 * (D117), позицией в мировых единицах. Записи других типов клетку не засчитывают, а три записи одного
 * существа подряд — это три существо-тика, а не одно существо.
 *
 * @param biome биом забега
 * @param result итог прошлой волны
 */
export function observedRouteCells(biome: BiomeData, result: WaveResult): Int32Array {
  const creatureTicks = new Int32Array(biome.width * biome.height);
  const events = result.events;
  for (let at = 0; at + EVENT_STRIDE <= events.length; at += EVENT_STRIDE) {
    if (events[at + EVENT_TYPE] !== EventType.MOVE) continue;
    const column = Math.trunc(events[at + EVENT_X] / CELL_UNITS);
    const row = Math.trunc(events[at + EVENT_Y] / CELL_UNITS);
    creatureTicks[row * biome.width + column]++;
  }
  const cells: number[] = [];
  for (let cell = 0; cell < creatureTicks.length; cell++) {
    if (creatureTicks[cell] >= MIN_ROUTE_CREATURE_TICKS) cells.push(cell);
  }
  return Int32Array.from(cells);
}
