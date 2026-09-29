/**
 * Ткань за краем карты — погружённая композиция «Препарата» (D322): расширенная сетка, успокоение
 * периферии и ответ ввода за краем карты. Чистые функции, без DOM и без Pixi.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { CellType, loadContent } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { calmAt, calmGrid, denseCover, extendedInput, inletEdge, walkDistance } from '../src/render/preparat/surround';
import paletteStainJson from '@antigen/content/data/palette-stain.json';

import { loadPalette } from '../src/render/palette';
import { REGION, shadeTissue, tissueColors, tissueFields } from '../src/render/preparat/tissue';
import { surroundDensity } from '../src/render/preparat/tissue-client';
import { outsideNote } from '../src/ui/input';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];
const map = { width: biome.width, height: biome.height, cells: biome.cells, core: biome.core, spawns: biome.spawns };
const M = { l: 3, t: 2, r: 5, b: 4 };

describe('расширенная сетка ткани (D322)', () => {
  const ext = extendedInput(map, M);
  const W = ext.width;

  it('карта лежит на своём месте, вокруг — плотная ткань', () => {
    expect([ext.width, ext.height]).toEqual([24 + 3 + 5, 16 + 2 + 4]);
    expect(ext.core).toEqual({ x: biome.core.x + 3, y: biome.core.y + 2 });
    for (let y = 0; y < biome.height; y++) {
      for (let x = 0; x < biome.width; x++) {
        const c = biome.cells[y * biome.width + x];
        const e = ext.cells[(y + 2) * W + x + 3];
        // вход на краю карты становится сосудом: вход — крайняя клетка продолжения
        expect(e, `клетка ${x},${y}`).toBe(c === CellType.spawn_vessel ? CellType.tissue : c);
      }
    }
    let wall = 0;
    for (let y = 0; y < ext.height; y++) {
      for (let x = 0; x < W; x++) {
        const inMap = x >= 3 && x < 27 && y >= 2 && y < 18;
        const lane = biome.spawns.some((s) => y === s.y + 2 && x < 3);
        if (!inMap && !lane) {
          expect(ext.cells[y * W + x], `периферия ${x},${y}`).toBe(CellType.wall);
          wall++;
        }
      }
    }
    expect(wall).toBeGreaterThan(0);
  });

  it('оба входа bloodstream — на левом краю, сосуд продолжается до края сетки', () => {
    expect(biome.spawns.map((s) => inletEdge(map, s))).toEqual(['left', 'left']);
    expect(ext.spawns).toEqual(biome.spawns.map((s) => ({ x: 0, y: s.y + 2 })));
    for (const s of biome.spawns) {
      const y = s.y + 2;
      expect(ext.cells[y * W], 'вход — у края сетки').toBe(CellType.spawn_vessel);
      for (let x = 1; x <= 3; x++) expect(ext.cells[y * W + x], `сосуд в ${x}`).toBe(CellType.tissue);
    }
  });

  it('вход внутри карты не продолжается: вести его сосуд некуда', () => {
    const cells = new Uint8Array(biome.cells);
    const inner = { width: 24, height: 16, cells, core: biome.core, spawns: [{ x: 22, y: 14 }] };
    cells[14 * 24 + 22] = CellType.spawn_vessel;
    expect(inletEdge(inner, inner.spawns[0])).toBeNull();
    const e = extendedInput(inner, M);
    expect(e.spawns).toEqual([{ x: 25, y: 16 }]);
    expect(e.cells[16 * e.width + 25]).toBe(CellType.spawn_vessel);
  });
});

describe('успокоение периферии (D322)', () => {
  const ext = extendedInput(map, { l: 4, t: 4, r: 14, b: 4 });
  const d = walkDistance(ext);
  const G = calmGrid(ext, d, 1);

  it('на проходимых клетках — сосуде, строме, входе, ядре — успокоения нет вовсе', () => {
    let seen = 0;
    for (let y = 0; y < ext.height; y++) {
      for (let x = 0; x < ext.width; x++) {
        const c = ext.cells[y * ext.width + x];
        if (c === CellType.wall) continue;
        expect(d[y * ext.width + x]).toBe(0);
        // центр клетки, px поля 1×
        expect(calmAt(G, (x + 0.5) * 32, (y + 0.5) * 32, 1), `клетка ${x},${y}`).toBeLessThan(0.002);
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(200);
  });

  it('вдали от проходимых клеток ткань успокоена сильно, но не больше 0,85', () => {
    let far = 0;
    let max = 0;
    for (let y = 0; y < ext.height; y++) {
      for (let x = 0; x < ext.width; x++) {
        const c = calmAt(G, (x + 0.5) * 32, (y + 0.5) * 32, 1);
        max = Math.max(max, c);
        if (d[y * ext.width + x] >= 12) {
          expect(c, `клетка ${x},${y}`).toBeGreaterThan(0.5);
          far++;
        }
      }
    }
    expect(far, 'клеток дальше 12 от проходимых').toBeGreaterThan(10);
    // карта хранится в Float32: 0,85 в ней — 0,8500000238
    expect(max).toBeLessThanOrEqual(0.85 + 1e-6);
  });

  it('вуаль «Где строить» — доля плотной ткани в квадрате 4 px', () => {
    const region = new Uint8Array(8 * 4).fill(REGION.lumen);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) region[y * 8 + x] = REGION.dense;
    region[0 * 8 + 4] = REGION.dense;
    expect([...denseCover(region, 8, 4)]).toEqual([255, 16]);
  });
});

describe('ткань под картой не зависит от полей вокруг неё (D322)', () => {
  it('растр 1× под картой одинаков при разных полях: шум, мозаика и ядра эндотелия — от угла карты', () => {
    const colors = tissueColors(loadPalette(paletteStainJson).living?.field ?? ({} as never));
    const cut = (m: { l: number; t: number; r: number; b: number }): Uint8ClampedArray => {
      const inp = extendedInput(map, m);
      const F = tissueFields(inp, 1);
      const { pixels } = shadeTissue(F, colors, 1);
      const out = new Uint8ClampedArray(768 * 512 * 4);
      for (let y = 0; y < 512; y++) {
        const from = ((y + m.t * 32) * F.W + m.l * 32) * 4;
        out.set(pixels.subarray(from, from + 768 * 4), y * 768 * 4);
      }
      return out;
    };
    const a = cut({ l: 2, t: 2, r: 2, b: 2 });
    const b = cut({ l: 3, t: 2, r: 5, b: 3 });
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
    expect(diff, 'разных байт под картой').toBe(0);
  }, 60_000);
});

describe('растр на всё окно и ввод за краем карты (D322)', () => {
  it('плотность растра — как у карты, но не выше 3 и не шире 8192 px', () => {
    expect(surroundDensity(1.1, 1, 1376, 896)).toBe(2);
    expect(surroundDensity(1.8, 2, 1376, 896)).toBe(3);
    // 3440×1440 на экране ×2: сетка 60 клеток в ширину — 1920 px, ×3 — 5760, ещё держится
    expect(surroundDensity(2.4, 2, 1920, 960)).toBe(3);
    // сетка 90 клеток — 2880 px: ×3 — 8640, больше 8192, растр идёт ×2
    expect(surroundDensity(2.4, 2, 2880, 960)).toBe(2);
    expect(surroundDensity(0.5, 1, 1376, 896)).toBe(1);
  });

  it('за краем карты — плотная ткань, в продолжении сосуда входа — путь врага', () => {
    const lane = biome.spawns[0].y;
    expect(outsideNote(biome, -1, lane)).toBe('ui.cell.vessel');
    expect(outsideNote(biome, -5, lane)).toBe('ui.cell.vessel');
    expect(outsideNote(biome, -1, lane + 1)).toBe('ui.cell.wall');
    expect(outsideNote(biome, 30, lane)).toBe('ui.cell.wall');
    expect(outsideNote(biome, 5, -1)).toBe('ui.cell.wall');
  });
});
