/**
 * Трассировщик волны: по журналу событий (`WaveResult.events`) восстанавливает судьбу каждого
 * существа — вход, группу, геном и цену, путь, время под огнём, полученный урон, исход — и
 * загрузку каждой башни. Нужен, чтобы понять, ОТКУДА берётся утечка, а не только сколько её.
 *
 * Запуск: tsx docs/research/difficulty-floor/lab/trace.ts <cfg.json> <difficulty> <runIndex> <waves,через,запятую> [out.json]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { BiomeData, ContentIndex, DifficultyId, Layout, WaveResult, WaveSpec } from '@antigen/core';
import { EVENT_STRIDE, EventType, towerRadiusUnits, derivePhenotype } from '@antigen/core';
import { runSeeds } from '../../../../packages/sim-cli/src/bots/index';
import { contentWith } from './lib';
import { labDense } from './bots';
import { runLab } from './runner';
import type { CellCfg } from './cell';

const CELL = 1024;
/** Знаки рельефа по `CellType`: стенка, ткань (сосуд), строма, вход, ядро. */
const TERRAIN = ['#', '.', '+', 'S', 'C', 'B'];

export interface CreatureTrace {
  id: number;
  group: number;
  entrance: number;
  cls: number;
  cost: number;
  maxHp: number;
  speed: number;
  spawnTick: number;
  endTick: number;
  fate: 'killed' | 'leaked' | 'alive';
  aliveTicks: number;
  hits: number;
  damage: number;
  /** Тиков внутри радиуса хотя бы одной башни. */
  underFire: number;
  /** Тиков внутри радиуса k башен одновременно, k = 0..N. */
  byCover: number[];
  killerTower: number;
  /** Клетки, по которым шло существо, без повторов подряд. */
  path: number[];
}

export interface TowerTrace {
  slot: number;
  type: string;
  x: number;
  y: number;
  shots: number;
  hitDamage: number;
  /** Тиков, когда в радиусе была хотя бы одна цель. */
  availTicks: number;
  /** Доля занятости: выстрелы / (доступные тики / hitTicks). */
  utilization: number;
}

export interface WaveTrace {
  wave: number;
  truncated: boolean;
  ticks: number;
  creatures: CreatureTrace[];
  towers: TowerTrace[];
  occupancy: number[]; // существо-тиков в клетке
  deathHeat: number[];
  leakHeat: number[];
}

export function traceWave(
  content: ContentIndex,
  biome: BiomeData,
  layout: Layout,
  spec: WaveSpec,
  result: WaveResult,
): WaveTrace {
  const ev = result.events;
  const n = ev.length / EVENT_STRIDE;
  const width = biome.width;
  const towers = layout.towers;
  const radiusSq = towers.map((t) => {
    const r = towerRadiusUnits(content.towers[t.type]);
    return r * r;
  });
  const hitTicks = towers.map((t) => content.towers[t.type].hitTicks);
  const creatures = new Map<number, CreatureTrace>();
  const classOfGroupCost = (group: number): number => {
    const phe = derivePhenotype(spec.groups[group].genome, content);
    return phe.biomassCost;
  };
  const shots = new Int32Array(towers.length);
  const dmgBy = new Int32Array(towers.length);
  const avail = new Int32Array(towers.length);
  const availLast = new Int32Array(towers.length).fill(-1);
  const occupancy = new Int32Array(biome.width * biome.height);
  let truncated = true;
  let lastTick = 0;

  for (let i = 0; i < n; i++) {
    const at = i * EVENT_STRIDE;
    const tick = ev[at];
    const type = ev[at + 1];
    const subject = ev[at + 2];
    const object = ev[at + 3];
    const a = ev[at + 4];
    const b = ev[at + 5];
    lastTick = tick;
    switch (type) {
      case EventType.SPAWN: {
        const phe = derivePhenotype(spec.groups[a].genome, content);
        creatures.set(subject, {
          id: subject,
          group: a,
          entrance: b,
          cls: object,
          cost: classOfGroupCost(a),
          maxHp: phe.maxHp,
          speed: phe.speedUnitsPerTick,
          spawnTick: tick,
          endTick: -1,
          fate: 'alive',
          aliveTicks: 0,
          hits: 0,
          damage: 0,
          underFire: 0,
          byCover: new Array(towers.length + 1).fill(0),
          killerTower: -1,
          path: [],
        });
        break;
      }
      case EventType.MOVE: {
        const c = creatures.get(subject);
        if (c === undefined) break;
        c.aliveTicks++;
        const cell = Math.trunc(b / CELL) * width + Math.trunc(a / CELL);
        occupancy[cell]++;
        if (c.path.length === 0 || c.path[c.path.length - 1] !== cell) c.path.push(cell);
        let covered = 0;
        for (let t = 0; t < towers.length; t++) {
          const dx = a - (towers[t].x * CELL + CELL / 2);
          const dy = b - (towers[t].y * CELL + CELL / 2);
          if (dx * dx + dy * dy <= radiusSq[t]) {
            covered++;
            // «Доступный тик» — тик, на котором в радиусе есть хотя бы одна цель (а не существо-тик).
            if (availLast[t] !== tick) {
              availLast[t] = tick;
              avail[t]++;
            }
          }
        }
        c.byCover[covered]++;
        if (covered > 0) c.underFire++;
        break;
      }
      case EventType.TOWER_SHOT:
        shots[subject]++;
        break;
      case EventType.HIT: {
        const c = creatures.get(subject);
        if (c !== undefined) {
          c.hits++;
          c.damage += a;
        }
        dmgBy[object] += a;
        break;
      }
      case EventType.DEATH: {
        const c = creatures.get(subject);
        if (c !== undefined) {
          c.fate = 'killed';
          c.endTick = tick;
          c.killerTower = object;
        }
        break;
      }
      case EventType.LEAK: {
        const c = creatures.get(subject);
        if (c !== undefined) {
          c.fate = 'leaked';
          c.endTick = tick;
        }
        break;
      }
      case EventType.WAVE_END:
        truncated = false;
        break;
      default:
        break;
    }
  }
  const towerTraces: TowerTrace[] = towers.map((t, slot) => ({
    slot,
    type: t.type,
    x: t.x,
    y: t.y,
    shots: shots[slot],
    hitDamage: dmgBy[slot],
    availTicks: avail[slot],
    utilization: hitTicks[slot] > 0 && avail[slot] > 0 ? shots[slot] / (avail[slot] / hitTicks[slot]) : 0,
  }));
  return {
    wave: spec.wave,
    truncated,
    ticks: lastTick,
    creatures: [...creatures.values()],
    towers: towerTraces,
    occupancy: Array.from(occupancy),
    deathHeat: Array.from(result.deathHeat),
    leakHeat: Array.from(result.leakHeat),
  };
}

/** ASCII-карта: рельеф биома, башни буквами, поверх — произвольная метка клеток. */
export function asciiMap(biome: BiomeData, layout: Layout, mark?: (cell: number) => string | null): string {
  const letters: Record<string, string> = {
    'tower:macrophage': 'M',
    'tower:neutrophil': 'N',
    'tower:complement': 'C',
    'tower:mast_cell': 'S',
  };
  const rows: string[] = [];
  for (let y = 0; y < biome.height; y++) {
    let line = '';
    for (let x = 0; x < biome.width; x++) {
      const cell = y * biome.width + x;
      const tower = layout.towers.find((t) => t.x === x && t.y === y);
      const m = mark?.(cell) ?? null;
      if (tower !== undefined) line += letters[tower.type] ?? 'T';
      else if (m !== null) line += m;
      else line += TERRAIN[biome.cells[cell]] ?? '?';
    }
    rows.push(line);
  }
  return rows.join('\n');
}

if (process.argv[1]?.endsWith('trace.ts')) {
  const [cfgPath, difficulty, runIndexS, wavesS, outPath] = process.argv.slice(2);
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as CellCfg;
  const content = contentWith(cfg.overlay ?? {});
  const biome = content.biomes['biome:bloodstream'];
  const seeds = runSeeds(Number(cfg.masterSeed) | 0, cfg.runs);
  const want = new Set(wavesS.split(',').map(Number));
  const traces: WaveTrace[] = [];
  const layouts: Record<number, Layout> = {};
  const specs: Record<number, WaveSpec> = {};
  runLab(content, {
    seed: seeds[Number(runIndexS)],
    difficulty: difficulty as DifficultyId,
    waves: cfg.waves,
    builder: labDense(cfg.bot ?? {}),
    mode: cfg.mode ?? 'normal',
    freezeAfter: cfg.freezeAfter,
    d132: cfg.d132 ?? null,
    onWave: (info) => {
      if (!want.has(info.wave)) return;
      traces.push(traceWave(content, biome, info.layout, info.spec, info.result));
      layouts[info.wave] = info.layout;
      specs[info.wave] = info.spec;
    },
  });
  if (outPath !== undefined) writeFileSync(outPath, JSON.stringify({ cfg, difficulty, runIndex: Number(runIndexS), traces, layouts, specs }));
  for (const t of traces) {
    const cs = t.creatures;
    const leaked = cs.filter((c) => c.fate === 'leaked');
    console.log(`волна ${t.wave}: существ ${cs.length}, утекло ${leaked.length}, тиков ${t.ticks}${t.truncated ? ' ЖУРНАЛ ОБРЕЗАН' : ''}`);
  }
}
