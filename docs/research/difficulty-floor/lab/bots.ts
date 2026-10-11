/**
 * Лабораторный клон бота `dense` (T-0.8.5, D120/D329) с переключаемыми принципами — для проверки,
 * не виноват ли измеритель. По умолчанию (`{}`) решения побитово совпадают с каноническим `dense`;
 * это проверяет `check-parity.ts`, а не вера.
 *
 * Каждый вариант меняет РОВНО ОДИН принцип:
 * - `spend: 'all'`   — тратить доступный АТФ за фазу (канон: одна покупка за фазу, D120);
 * - `coverage: 'marginal'` — оценка клетки по ещё не прикрытым клеткам маршрута (канон: общее покрытие);
 * - `coverage: 'leak'`     — к покрытию добавляется вес мест прорыва прошлой волны (информация игрока);
 * - `reserve`        — не тратить последние N АТФ.
 * Вариант «знание будущего» здесь не реализован: он нужен только как диагностика остановимости волны
 * и живёт в отдельном файле опытов.
 */
import type { BiomeData, BuildAction, ContentIndex, Genome, Layout, TowerInstance, WaveResult } from '@antigen/core';
import {
  CellType,
  derivePhenotype,
  DIR_VECTORS,
  EVENT_STRIDE,
  EventType,
  applyBuildAction,
  applyLayout,
  buildBaseField,
  buildFlowField,
  dpsEffective,
  makeGrid,
  neighbor,
  runArsenal,
  walkable,
  towerRadiusUnits,
  wildTypeGenome,
} from '@antigen/core';
import { routelessClass } from '../../../../packages/core/src/flowfield/flowfield';

import type { BuildContext, Builder } from '../../../../packages/sim-cli/src/bots/index';
import { meanWaveGenome } from '../../../../packages/sim-cli/src/bots/index';
import { routeCells } from '../../../../packages/sim-cli/src/bots/dense';

const TOWER_PREFIX = 'tower:';
const CELL_UNITS = DIR_VECTORS[0][0];

/** Контекст лаборатории: канонический плюс то, что игрок видит на экране (итог прошлой волны). */
export interface LabContext extends BuildContext {
  lastResult: WaveResult | null;
}

export interface LabBotOpts {
  spend?: 'one' | 'all';
  coverage?: 'union' | 'marginal' | 'leak';
  /**
   * Какой маршрут бот считает путём врага: `distBase` (канон D329: поле видит и строму),
   * `wild` (путь дикого типа по сосудам, D309), `both` (объединение), `observed` (клетки, где
   * существа прошлой волны провели время, — то, что игрок видит на экране; в первой фазе — `wild`).
   */
  route?: 'distBase' | 'wild' | 'both' | 'observed' | 'gate';
  /** Порог `distBase` для `route: 'gate'` (по умолчанию 100 ≈ 10 клеток до ядра). */
  gateDist?: number;
  /**
   * Выбор типа башни: `mean` — канон D329 (dpsEffective против СРЕДНЕГО генома прошлой волны);
   * `mixture` — против состава прошлой волны по группам (то, что игрок видит на поле фенотипами):
   * тип с наибольшим выигрышем во времени убийства по группам на единицу цены.
   */
  towerChoice?: 'mean' | 'mixture';
  /** Не тратить последние `reserve` АТФ (только при `spend: 'all'`). */
  reserve?: number;
  /** Вес мест прорыва для `coverage: 'leak'`, в клетках покрытия на одну утечку (по умолчанию 3). */
  leakWeight?: number;
  /** Ограничить число покупок за фазу при `spend: 'all'` (по умолчанию без ограничения). */
  maxPerPhase?: number;
  onDecision?: (d: { wave: number; tower: string; cell: number; coverage: number }) => void;
}

interface Ranked {
  cell: number;
  score: number;
}

function counterTower(content: ContentIndex, layout: Layout, ctx: BuildContext): string | null {
  const unlocked = runArsenal(layout).unlocked;
  const placed = new Set(layout.towers.map((t) => t.type));
  for (const card of ctx.cards) {
    for (const hint of card.counterHints) {
      if (!hint.id.startsWith(TOWER_PREFIX) || placed.has(hint.id) || !unlocked.includes(hint.id)) continue;
      if (Object.prototype.hasOwnProperty.call(content.towers, hint.id)) return hint.id;
    }
  }
  return null;
}

function probeTower(content: ContentIndex, type: string): TowerInstance {
  const data = content.towers[type];
  return { id: 0, type, x: 0, y: 0, a: 0, b: 0, priority: data.priority, hp: data.hp, disabledTicks: 0, invested: data.cost };
}

function bestDpsPerCost(content: ContentIndex, layout: Layout, ctx: BuildContext): string {
  const genome: Genome = ctx.lastWave === null ? wildTypeGenome(content) : meanWaveGenome(ctx.lastWave);
  let best = '';
  let bestDps = 0;
  let bestCost = 1;
  for (const id of runArsenal(layout).unlocked) {
    if (!Object.prototype.hasOwnProperty.call(content.towers, id)) continue;
    const cost = content.towers[id].cost;
    const dps = dpsEffective(content, probeTower(content, id), genome);
    const better = best === '' || dps * bestCost > bestDps * cost || (dps * bestCost === bestDps * cost && id < best);
    if (better) {
      best = id;
      bestDps = dps;
      bestCost = cost;
    }
  }
  return best;
}

const WILD_ROUTES = new WeakMap<BiomeData, Int32Array>();

/** Кратчайшие маршруты дикого типа от входов к ядру по ПОЛЮ КЛАССА (сосуды, D309). */
export function wildRouteCells(content: ContentIndex, biome: BiomeData): Int32Array {
  const cached = WILD_ROUTES.get(biome);
  if (cached !== undefined) return cached;
  const grid = makeGrid(biome);
  const field = { dist: new Int32Array(grid.cells.length), dir: new Int8Array(grid.cells.length) };
  buildFlowField(grid, routelessClass(content.tuning.movement.stromaPathPreferencePermille), field);
  const onRoute = new Uint8Array(grid.cells.length);
  for (const spawn of biome.spawns) {
    let cell = spawn.y * biome.width + spawn.x;
    for (let steps = 0; steps <= grid.cells.length; steps++) {
      onRoute[cell] = 1;
      if (field.dist[cell] === 0 || field.dir[cell] < 0) break;
      cell = neighbor(grid, cell, field.dir[cell]);
    }
  }
  const cells: number[] = [];
  for (let i = 0; i < onRoute.length; i++) if (onRoute[i] === 1) cells.push(i);
  const route = Int32Array.from(cells);
  WILD_ROUTES.set(biome, route);
  return route;
}

/** Клетки, где существа прошлой волны провели хотя бы `minTicks` существо-тиков. */
function observedCells(biome: BiomeData, last: WaveResult, minTicks: number): Int32Array {
  const occ = new Int32Array(biome.width * biome.height);
  const ev = last.events;
  for (let at = 0; at + EVENT_STRIDE <= ev.length; at += EVENT_STRIDE) {
    if (ev[at + 1] !== EventType.MOVE) continue;
    occ[Math.trunc(ev[at + 5] / 1024) * biome.width + Math.trunc(ev[at + 4] / 1024)]++;
  }
  const cells: number[] = [];
  for (let i = 0; i < occ.length; i++) if (occ[i] >= minTicks) cells.push(i);
  return Int32Array.from(cells);
}

const GATE_CELLS = new WeakMap<BiomeData, Map<number, Int32Array>>();

/** «Ворота ядра»: проходимые клетки (сосуд и строма), чей `distBase` не больше порога, — где сходятся ВСЕ пути. */
export function gateCells(biome: BiomeData, threshold: number): Int32Array {
  let byT = GATE_CELLS.get(biome);
  if (byT === undefined) {
    byT = new Map();
    GATE_CELLS.set(biome, byT);
  }
  const hit = byT.get(threshold);
  if (hit !== undefined) return hit;
  const grid = makeGrid(biome);
  const field = buildBaseField(biome);
  const cells: number[] = [];
  for (let i = 0; i < grid.cells.length; i++) if (field.dist[i] > 0 && field.dist[i] <= threshold && walkable(grid, i)) cells.push(i);
  const out = Int32Array.from(cells);
  byT.set(threshold, out);
  return out;
}

function routeFor(
  content: ContentIndex,
  biome: BiomeData,
  mode: NonNullable<LabBotOpts['route']>,
  last: WaveResult | null,
  gateDist = 100,
): Int32Array {
  if (mode === 'gate') return gateCells(biome, gateDist);
  if (mode === 'distBase') return routeCells(biome);
  if (mode === 'wild') return wildRouteCells(content, biome);
  if (mode === 'both') {
    const set = new Set<number>([...routeCells(biome), ...wildRouteCells(content, biome)]);
    return Int32Array.from([...set].sort((a, b) => a - b));
  }
  if (last === null) return wildRouteCells(content, biome);
  return observedCells(biome, last, 3);
}

/** Выбор типа башни против состава прошлой волны по группам (вариант лаборатории, не канон D329). */
function mixtureChoice(content: ContentIndex, layout: Layout, ctx: BuildContext): string {
  if (ctx.lastWave === null) return bestDpsPerCost(content, layout, ctx);
  const groups = ctx.lastWave.groups.map((g) => {
    const phe = derivePhenotype(g.genome, content);
    return { genome: g.genome, weight: g.count * phe.biomassCost, hp: phe.maxHp };
  });
  const have = groups.map((g) => {
    let d = 0;
    for (const t of layout.towers) d += dpsEffective(content, t, g.genome);
    return d;
  });
  let best = '';
  let bestGain = -1;
  for (const id of runArsenal(layout).unlocked) {
    if (!Object.prototype.hasOwnProperty.call(content.towers, id)) continue;
    const cost = content.towers[id].cost;
    let gain = 0;
    for (let i = 0; i < groups.length; i++) {
      const eff = dpsEffective(content, probeTower(content, id), groups[i].genome);
      gain += groups[i].weight * groups[i].hp * (1 / (1 + have[i]) - 1 / (1 + have[i] + eff));
    }
    const perCost = gain / cost;
    if (perCost > bestGain || (perCost === bestGain && id < best)) {
      bestGain = perCost;
      best = id;
    }
  }
  return best;
}

function rankCells(
  content: ContentIndex,
  biome: BiomeData,
  layout: Layout,
  tower: string,
  mode: 'union' | 'marginal' | 'leak',
  lastResult: WaveResult | null,
  leakWeight: number,
  route: Int32Array,
): Ranked[] {
  const grid = makeGrid(biome);
  applyLayout(grid, layout);
  const radius = towerRadiusUnits(content.towers[tower]);
  const radiusSq = radius * radius;
  const width = biome.width;

  // Сколько башен уже прикрывает каждую клетку маршрута (для marginal).
  const cover = new Int32Array(route.length);
  if (mode === 'marginal') {
    for (const t of layout.towers) {
      const r = towerRadiusUnits(content.towers[t.type]);
      for (let i = 0; i < route.length; i++) {
        const dx = ((route[i] % width) - t.x) * CELL_UNITS;
        const dy = (Math.trunc(route[i] / width) - t.y) * CELL_UNITS;
        if (dx * dx + dy * dy <= r * r) cover[i]++;
      }
    }
  }

  const ranked: Ranked[] = [];
  for (let cell = 0; cell < grid.cells.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    const x = cell % width;
    const y = Math.trunc(cell / width);
    let score = 0;
    for (let i = 0; i < route.length; i++) {
      const dx = ((route[i] % width) - x) * CELL_UNITS;
      const dy = (Math.trunc(route[i] / width) - y) * CELL_UNITS;
      if (dx * dx + dy * dy > radiusSq) continue;
      score += mode === 'marginal' ? Math.trunc(1000 / (1 + cover[i])) : 1000;
    }
    if (mode === 'leak' && lastResult !== null) {
      // Места прорыва: клетки, где утекали существа прошлой волны, в радиусе башни.
      for (let c = 0; c < lastResult.leakHeat.length; c++) {
        const heat = lastResult.leakHeat[c];
        if (heat === 0) continue;
        const dx = ((c % width) - x) * CELL_UNITS;
        const dy = (Math.trunc(c / width) - y) * CELL_UNITS;
        if (dx * dx + dy * dy <= radiusSq) score += 1000 * leakWeight * Math.min(heat, 5);
      }
    }
    ranked.push({ cell, score });
  }
  ranked.sort((a, b) => b.score - a.score || a.cell - b.cell);
  return ranked;
}

/** Бот-строитель лаборатории; `{}` — канонический `dense`. */
export function labDense(opts: LabBotOpts = {}): Builder {
  const spend = opts.spend ?? 'one';
  const coverage = opts.coverage ?? 'union';
  const reserve = opts.reserve ?? 0;
  const leakWeight = opts.leakWeight ?? 3;
  const routeMode = opts.route ?? 'distBase';
  const towerChoice = opts.towerChoice ?? 'mean';
  const maxPerPhase = opts.maxPerPhase ?? Number.POSITIVE_INFINITY;
  return {
    build(base: BuildContext): BuildAction[] {
      const ctx = base as LabContext;
      const trial: Layout = { ...ctx.layout, towers: [...ctx.layout.towers] };
      let atp = ctx.atp;
      const actions: BuildAction[] = [];
      for (let bought = 0; bought < (spend === 'one' ? 1 : maxPerPhase); bought++) {
        const counter = counterTower(ctx.content, trial, ctx);
        const tower = counter ?? (towerChoice === 'mixture' ? mixtureChoice(ctx.content, trial, ctx) : bestDpsPerCost(ctx.content, trial, ctx));
        const cost = ctx.content.towers[tower].cost;
        const spendable = spend === 'one' ? atp : atp - reserve;
        if (spendable < cost) break; // копит (D120)
        let placed = -1;
        let placedScore = 0;
        const route = routeFor(ctx.content, ctx.biome, routeMode, ctx.lastResult ?? null, opts.gateDist ?? 100);
        for (const { cell, score } of rankCells(
          ctx.content,
          ctx.biome,
          trial,
          tower,
          coverage,
          ctx.lastResult ?? null,
          leakWeight,
          route,
        )) {
          if (applyBuildAction(ctx.content, trial, { type: 'build', tower, cell }).ok) {
            placed = cell;
            placedScore = score;
            break;
          }
        }
        if (placed < 0) break;
        actions.push({ type: 'build', tower, cell: placed });
        atp -= cost;
        opts.onDecision?.({ wave: ctx.wave, tower, cell: placed, coverage: placedScore });
      }
      return actions;
    },
  };
}
