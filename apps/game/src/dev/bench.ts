/**
 * Стенд замера кадра поля «Препарата» (ART §4.4; этап 5 переноса демо): сколько миллисекунд JS уходит
 * на кадр при 120, 300 и 500 существах. Замер снимает только JS-время кадра — шаг журнала,
 * интерполяцию, кадр мира и сборку команд рендерера; работа GPU в него не входит.
 *
 * Толпа синтетическая, но идёт тем же путём, что волна игры: записи журнала `SPAWN`, `MOVE`,
 * `TOWER_SHOT`, `HIT`, `DEATH` (§17.5) уходят в реестр существ, воспроизведение и мир. Путь — поле
 * направлений ядра от входа к ядру по той же функции `buildFlowField`; дошедший до ядра гибнет и
 * выходит заново, так что на поле всё время `n` существ. Башни стреляют по ближайшему раз в секунду:
 * эффекты выстрелов, попаданий и гибели входят в замер, как в бою. Геномы — восемь линий с разными
 * корзинами скорости, живучести, стойкостей и оболочки.
 *
 * Числа толпы (скорость, частота выстрелов, состав) — оснастка замера, а не числа игры: на игру они не
 * влияют ничем и живут только здесь.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteStainJson from '@antigen/content/data/palette-stain.json';
import presentationJson from '@antigen/content/data/presentation.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, FlowField, Genome, GeneJson, Layout, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import {
  CellType,
  DIRS8,
  EVENT_STRIDE,
  EventType,
  GENE,
  buildFlowField,
  flowFieldClass,
  loadContent,
  makeGrid,
  wildTypeGenome,
} from '@antigen/core';

import { CELL_PX, createRenderApp } from '../render/app';
import { CreatureRegistry } from '../render/creatures';
import { loadPalette } from '../render/palette';
import { applyEvents, beginStep, createPlayback, interpolate } from '../render/playback';
import { startTissue, textureDensity } from '../render/preparat/tissue-client';
import type { WorldUi } from '../render/preparat/world';
import { StainWorld } from '../render/preparat/world';
import { computeLayout, immersiveLayout } from '../ui/layout';
import { applyPaletteVars } from '../ui/palette-css';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];
const pal = loadPalette(paletteStainJson);
const presentation = presentationJson as {
  coreStates: { damagedBelowPermille: number; criticalAtOrBelowPermille: number };
};

const q = new URLSearchParams(location.search);
const N = Math.max(1, Number(q.get('n') ?? 120));
const SECONDS = Math.max(1, Number(q.get('s') ?? 5));
const frozen = q.has('t') ? Number(q.get('t')) : null;
const reduced = q.get('reduced') === '1';
/** Композиция — как у игры по умолчанию: погружённая (D322); `?comp=original` — поле на фоне. */
const immersive = q.get('comp') !== 'original';

/** Единиц ядра на клетку (§17.2). */
const UNITS = 1024;
/** Мс на тик (§17.2). */
const TICK_MS = 50;
/** Клеток за тик при скорости 1,0: 1,2 клетки в секунду, как у дикого типа демо. */
const CELLS_PER_TICK = 0.06;
/** Тиков между выстрелами башни. */
const SHOT_EVERY = 20;
/** Дальность выстрела стенда, клеток. */
const SHOT_RANGE = 3;

/** Восемь линий толпы: правки генома дикого типа. */
const LINES: Partial<Record<keyof typeof GENE, number>>[] = [
  {},
  { speed: 1200 },
  { speed: 1500 },
  { speed: 1700 },
  { hp: 2200 },
  { resist_oxidative: 500 },
  { resist_kinetic: 500, speed: 1300 },
  { armor_shell: 12, hp: 1800 },
];

/**
 * Геном линии.
 *
 * @param patch правки генов в единицах хранения
 */
function genomeOf(patch: Partial<Record<keyof typeof GENE, number>>): Genome {
  const g = wildTypeGenome(content);
  for (const [name, v] of Object.entries(patch)) g[GENE[name as keyof typeof GENE]] = v;
  return g;
}

const genomes = LINES.map(genomeOf);
const spec: WaveSpec = {
  wave: 1,
  biomassBudget: 0,
  groups: genomes.map((genome) => ({ genome, count: N }) as WaveSpec['groups'][number]),
  fallback: false,
};

/** Путь от входа к ядру по полю направлений ядра: центры клеток в пикселях поля. */
function pathFrom(ff: FlowField, x: number, y: number): [number, number][] {
  const pts: [number, number][] = [];
  let i = y * biome.width + x;
  for (let k = 0; k < biome.width * biome.height && i >= 0; k++) {
    pts.push([((i % biome.width) + 0.5) * CELL_PX, (Math.trunc(i / biome.width) + 0.5) * CELL_PX]);
    const d = ff.dir[i];
    if (d < 0) break;
    const [dx, dy] = DIRS8[d];
    i = (Math.trunc(i / biome.width) + dy) * biome.width + (i % biome.width) + dx;
  }
  return pts;
}

/**
 * Точка на ломаной по расстоянию от начала.
 *
 * @param pts ломаная
 * @param d расстояние, px
 */
function along(pts: [number, number][], d: number): [number, number] | null {
  let rest = d;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (rest <= seg) return [x0 + ((x1 - x0) * rest) / seg, y0 + ((y1 - y0) * rest) / seg];
    rest -= seg;
  }
  return null;
}

const grid = makeGrid(biome);
const wild = wildTypeGenome(content);
const ff: FlowField = { dist: new Int32Array(grid.cells.length), dir: new Int8Array(grid.cells.length) };
buildFlowField(grid, flowFieldClass(content, wild), ff);
/** Пути от входов к ядру; вход, у которого поле направлений не ведёт никуда, пути не даёт. */
const paths = biome.spawns.map((s) => pathFrom(ff, s.x, s.y)).filter((pts) => pts.length > 2);
const pathLen = paths.map((pts) =>
  pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0),
);

// Башни — на строме у путей: восемь клеток, по одной на отрезок пути, из прототипного арсенала.
// `?towers=N` — больше башен для замера верхнего предела §17.8 (40 башен): после первых восьми —
// строимые клетки, ближайшие к просвету, по порядку расстояния и индекса.
const TOWERS = Math.max(0, Math.min(80, Number(q.get('towers') ?? 8)));
const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
const arsenal = ['tower:macrophage', 'tower:neutrophil', 'tower:complement', 'tower:mast_cell'];
const cellsFor: number[] = [];
for (let i = 0; i < grid.cells.length && cellsFor.length < Math.min(8, TOWERS); i += 23) {
  if (grid.cells[i] === CellType.buildable) cellsFor.push(i);
}
if (TOWERS > cellsFor.length) {
  const lumenDist = (i: number): number => {
    const x = i % biome.width;
    const y = Math.trunc(i / biome.width);
    let best = Infinity;
    for (let j = 0; j < grid.cells.length; j++) {
      const c = grid.cells[j];
      if (c !== CellType.tissue && c !== CellType.spawn_vessel) continue;
      best = Math.min(best, Math.abs((j % biome.width) - x) + Math.abs(Math.trunc(j / biome.width) - y));
    }
    return best;
  };
  const rest: [number, number][] = [];
  for (let i = 0; i < grid.cells.length; i++) {
    if (grid.cells[i] === CellType.buildable && !cellsFor.includes(i)) rest.push([lumenDist(i), i]);
  }
  rest.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [, i] of rest) {
    if (cellsFor.length >= TOWERS) break;
    cellsFor.push(i);
  }
}
cellsFor.forEach((i, t) => {
  const data = content.towers[arsenal[t % 4]];
  layout.towers.push({
    id: t,
    type: data.id,
    x: i % biome.width,
    y: Math.trunc(i / biome.width),
    a: 0,
    b: 0,
    priority: data.priority,
    hp: data.hp,
    disabledTicks: 0,
    invested: data.cost,
  });
});

/** Существо толпы. */
interface Walker {
  id: number;
  line: number;
  path: number;
  d: number;
  speed: number;
}

/** Поднять стенд. Без верхнеуровневого `await`: цель сборки — es2020. */
async function main(): Promise<void> {
  const app = await createRenderApp(document.getElementById('field') as HTMLCanvasElement, biome);
  app.app.ticker.stop();
  applyPaletteVars(document.documentElement, pal);
  const registry = new CreatureRegistry();
  const uiState: WorldUi = {
    paused: false,
    speed: 1,
    creature: null,
    find: null,
    show: null,
    vs: null,
    routes: false,
    build: false,
    hoverCell: -1,
    placing: null,
    cards: [],
    hpPermille: 1000,
    coreHp: content.tuning.run.coreHp,
  };
  const world = new StainWorld({
    app,
    biome,
    content,
    pal,
    registry,
    thresholds: presentation.coreStates,
    seed: 1,
    // оболочка — как в игре по умолчанию: «Слои» (D298)
    flags: { layers: true, rigid: false, reduced, immersive },
    ui: () => uiState,
  });
  world.redrawStatics(layout);
  const tissue = startTissue(world, app);
  registry.begin(spec);
  const pb = createPlayback({ spec, layers: app, pal, views: (g, id) => world.view(g, id) });

  const fit = (): void => {
    const IL = immersive ? immersiveLayout(innerWidth, innerHeight, biome.width, biome.height) : null;
    const L = IL ?? computeLayout(innerWidth, innerHeight, biome.width, biome.height);
    app.resize({ W: L.W, H: L.H, x: L.field.x, y: L.field.y, s: L.field.s });
    world.setDensity(textureDensity(L.field.s, devicePixelRatio || 1));
    // ткань на всё окно и подвод врагов — как в игре (D322)
    const s = L.field.s;
    world.setInlet({
      l: L.field.x / s,
      t: L.field.y / s,
      r: (L.W - L.field.x - L.field.w) / s,
      b: (L.H - L.field.y - L.field.h) / s,
    });
    tissue.refit(IL?.margins ?? null);
  };
  fit();
  addEventListener('resize', fit);

  // Журнал одного тика: запись на существо и запас на выстрелы и гибели.
  const buf = new Int32Array((N * 3 + 64) * EVENT_STRIDE);
  let n = 0;
  const put = (tick: number, type: number, id: number, a: number, b: number, c: number): void => {
    const at = n * EVENT_STRIDE;
    buf[at] = tick;
    buf[at + 1] = type;
    buf[at + 2] = id;
    buf[at + 3] = a;
    buf[at + 4] = b;
    buf[at + 5] = c;
    n++;
  };

  let nextId = 0;
  const walkers: Walker[] = [];
  let tick = 0;
  const spawn = (w: Walker | null, d: number): Walker => {
    const line = nextId % LINES.length;
    const path = nextId % paths.length;
    const speed = genomes[line][GENE.speed] / 1000;
    const next: Walker = { id: nextId++, line, path, d, speed };
    put(tick, EventType.SPAWN, next.id, 0, line, path);
    if (w !== null) walkers[walkers.indexOf(w)] = next;
    return next;
  };
  put(tick, EventType.WAVE_START, 0, 0, 0, 0);
  // Толпа разнесена по всей длине своего пути: иначе замер мерил бы кучу у входа.
  for (let i = 0; i < N; i++) walkers.push(spawn(null, (i / N) * pathLen[nextId % paths.length] * 0.95));
  applyEvents(pb, buf, n);
  registry.apply(buf, n);

  /** Тик толпы: шаги, выстрелы, гибель на пороге ядра — журнал §17.5. */
  function stepCrowd(): void {
    tick++;
    n = 0;
    for (const w of [...walkers]) {
      w.d += w.speed * CELLS_PER_TICK * CELL_PX;
      const p = along(paths[w.path], w.d);
      if (p === null) {
        put(tick, EventType.DEATH, w.id, -1, 1, 0);
        spawn(w, 0);
        continue;
      }
      put(tick, EventType.MOVE, w.id, 0, Math.round((p[0] / CELL_PX) * UNITS), Math.round((p[1] / CELL_PX) * UNITS));
    }
    if (tick % SHOT_EVERY === 0) {
      layout.towers.forEach((tw, slot) => {
        const tx = (tw.x + 0.5) * CELL_PX;
        const ty = (tw.y + 0.5) * CELL_PX;
        let best: Walker | null = null;
        let bd = SHOT_RANGE * CELL_PX;
        for (const w of walkers) {
          const c = registry.byId.get(w.id);
          if (c === undefined || !c.placed) continue;
          const dd = Math.hypot(c.x - tx, c.y - ty);
          if (dd < bd) {
            bd = dd;
            best = w;
          }
        }
        if (best === null) return;
        const type = content.towers[tw.type].damageType;
        const code = ['damage:kinetic', 'damage:oxidative', 'damage:enzymatic', 'damage:signal'].indexOf(type);
        put(tick, EventType.TOWER_SHOT, slot, best.id, code, 0);
        put(tick, EventType.HIT, best.id, slot, 10, code);
        if ((best.id + tick) % 3 === 0) {
          put(tick, EventType.DEATH, best.id, slot, 0, 0);
          spawn(best, 0);
        }
      });
    }
    beginStep(pb);
    applyEvents(pb, buf, n);
    registry.apply(buf, n);
  }

  // Кадр: шаг толпы по часам, интерполяция, мир, сборка рендера — и его JS-время.
  const times: number[] = [];
  // Доли кадра: мир (позы, эффекты, отметки) и сборка команд рендерера Pixi.
  const worldMs: number[] = [];
  const renderMs: number[] = [];
  const mean = (xs: number[]): number => +(xs.reduce((x, y) => x + y, 0) / Math.max(1, xs.length)).toFixed(2);
  let acc = 0;
  let last: number | null = null;
  let t0: number | null = null;
  let start: number | null = null;
  const label = document.createElement('div');
  Object.assign(label.style, { position: 'absolute', left: '12px', top: '12px', font: '700 16px monospace' });
  document.getElementById('hud')?.append(label);
  const loop = (now: number): void => {
    if (last === null) last = now;
    const dt = now - last;
    last = now;
    const a = performance.now();
    acc += dt;
    if (acc >= TICK_MS) {
      stepCrowd();
      acc = 0;
    }
    interpolate(pb, acc / TICK_MS);
    const b = performance.now();
    world.frame(frozen === null ? dt : 0);
    const c = performance.now();
    app.app.render();
    const ms = performance.now() - a;
    // Первые две секунды — прогрев: ткань и текстуры собираются, их не меряем.
    start ??= now;
    if (t0 === null && now - start >= 2000) t0 = now;
    if (t0 !== null) {
      times.push(ms);
      worldMs.push(c - b);
      renderMs.push(performance.now() - c);
    }
    if (t0 !== null && now - t0 >= SECONDS * 1000) {
      const sorted = [...times].sort((x, y) => x - y);
      const avg = times.reduce((x, y) => x + y, 0) / times.length;
      const bench = {
        n: N,
        avgMs: +avg.toFixed(2),
        p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
        fps: +(times.length / SECONDS).toFixed(1),
        frames: times.length,
        worldMs: mean(worldMs),
        renderMs: mean(renderMs),
        live: [...registry.live()].length,
      };
      (globalThis as { __bench?: unknown }).__bench = bench;
      label.textContent = `n ${bench.n} · кадр ${bench.avgMs} мс · p95 ${bench.p95Ms} · ${bench.fps} к/с`;
      return;
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

void main();
