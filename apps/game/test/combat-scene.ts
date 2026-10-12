/**
 * Общая сцена боя тестов поля «Препарата» (`combat.test.ts`, `facts.test.ts`): настоящая волна ядра,
 * в которой встречаются все трудные случаи E — два удара по одной цели в одном тике, удар по уже
 * обнулённой цели, гибель в тик появления, удар и горение в одном тике, гибель от горения, прорыв.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, Genome, Layout, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import { GENE, loadContent, wildTypeGenome } from '@antigen/core';

export const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
export const biome = content.biomes['biome:bloodstream'];

/** Геном дикого типа с правками генов в единицах хранения. */
export function genome(patch: Partial<Record<keyof typeof GENE, number>>): Genome {
  const g = wildTypeGenome(content);
  for (const [k, v] of Object.entries(patch)) g[GENE[k as keyof typeof GENE]] = v;
  return g;
}

/** Башня расстановки. */
export function tower(type: string, x: number, y: number, id: number): Layout['towers'][number] {
  const d = content.towers[type];
  return { id, type, x, y, a: 0, b: 0, priority: d.priority, hp: d.hp, disabledTicks: 0, invested: d.cost };
}

/**
 * Сцена: два макрофага по обе стороны северного входа — оба достают вход и бьют одну цель в тик её
 * появления; нейтрофил и комплемент дальше по северному каналу; тучная над каналом; у южного входа —
 * нейтрофил и макрофаг; у ядра — макрофаг (удар в тик прорыва).
 */
export const LAYOUT: Layout = {
  biome: biome.id,
  towers: [
    tower('tower:macrophage', 2, 1, 0),
    tower('tower:macrophage', 2, 3, 1),
    tower('tower:neutrophil', 6, 1, 2),
    tower('tower:mast_cell', 9, 3, 3),
    tower('tower:complement', 12, 1, 4),
    tower('tower:neutrophil', 4, 12, 5),
    tower('tower:macrophage', 7, 14, 6),
    tower('tower:macrophage', 21, 6, 7),
    tower('tower:complement', 6, 14, 8),
    tower('tower:neutrophil', 10, 12, 9),
    tower('tower:macrophage', 12, 14, 10),
    tower('tower:neutrophil', 15, 12, 11),
  ],
  barriers: [],
  zones: [],
};

/** Волна: слабые (гибнут от одного удара), крепкие (горят и доходят далеко), стойкие к сигналу. */
export const SPEC: WaveSpec = {
  wave: 3,
  biomassBudget: 400,
  groups: [
    { genome: genome({ hp: 500, size: 700 }), count: 6, spawnIndex: 0, delayTicks: 0 },
    { genome: genome({ hp: 1500 }), count: 6, spawnIndex: 0, delayTicks: 30 },
    { genome: genome({ hp: 2500, resist_signal: 500 }), count: 4, spawnIndex: 0, delayTicks: 90 },
    { genome: genome({ hp: 500, size: 700 }), count: 6, spawnIndex: 1, delayTicks: 10 },
    { genome: genome({ hp: 4000, speed: 1500 }), count: 6, spawnIndex: 1, delayTicks: 60 },
    { genome: genome({ hp: 1200 }), count: 8, spawnIndex: 1, delayTicks: 120 },
    { genome: genome({ hp: 1800, size: 1200 }), count: 8, spawnIndex: 1, delayTicks: 200 },
  ],
  fallback: false,
};
