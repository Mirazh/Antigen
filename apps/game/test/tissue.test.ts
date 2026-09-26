/**
 * Ткань «Препарата» (D281; ART, раздел 2.6): кромка идёт по логической карте биома.
 *
 * Сверка — та же, что у исследования живого поля (`fieldStats`, проверки v2-2 и v2-18): центральная
 * часть каждой клетки (без 4 px у краёв) обязана читаться своим логическим типом, а плотная ткань —
 * не выходить наружу за логическую границу дальше 2,5 px. Пороги — из журнала исследования.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import paletteStainJson from '@antigen/content/data/palette-stain.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { loadContent } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { loadPalette } from '../src/render/palette';
import {
  REGION,
  organCenter,
  shadeTissue,
  tissueColors,
  tissueFields,
  tissueStats,
} from '../src/render/preparat/tissue';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];
const pal = loadPalette(paletteStainJson);

/**
 * Предел теста со вторым полным проходом растра. Проход идёт 3,4 с на машине разработчика и 6,1 с на
 * раннере CI, где умолчание Vitest 5 с тест и уронило; предел — «сколько ждать, прежде чем признать
 * счёт повисшим», а не «сколько он идёт».
 */
const FULL_PASS_TIMEOUT_MS = 30_000;

describe('ткань «Препарата» по логической карте', () => {
  // Счёт полей 768×512 — несколько EDT и гауссов; одна сборка на весь файл.
  const F = tissueFields(biome, 1);
  const living = pal.living;
  if (living === undefined) throw new Error('у палитры «Препарата» нет тонов живого поля');
  const { region } = shadeTissue(F, tissueColors(living.field), 1);

  it('клетки держат свой тип: сосуд — просвет, строма — не плотная, стенка — плотная', () => {
    const st = tissueStats(biome, F, region);
    expect(st.lumenMin, 'просвет в клетках сосуда').toBeGreaterThanOrEqual(0.9);
    expect(st.stromaMaxDense, 'плотная ткань в клетках стромы').toBeLessThanOrEqual(0.08);
    expect(st.stromaMaxLumen, 'просвет в клетках стромы').toBeLessThanOrEqual(0.1);
    expect(st.denseMin, 'плотная ткань в клетках стенки').toBeGreaterThanOrEqual(0.85);
    expect(st.denseOutMaxPx, 'выход плотной ткани за логическую границу').toBeLessThanOrEqual(2.5);
  });

  it('ворота органа: просвет уходит под орган, а не упирается в его стенку', () => {
    const o = organCenter(biome);
    // Центр органа и точка на полпути от западной кромки блока ядра к центру — просвет.
    expect(region[o.y * F.W + o.x]).toBe(REGION.lumen);
    expect(region[o.y * F.W + (o.x - 16)]).toBe(REGION.lumen);
  });

  it(
    'счёт детерминирован: второй проход даёт тот же растр',
    () => {
      const again = shadeTissue(tissueFields(biome, 1), tissueColors(living.field), 1);
      expect(again.region).toEqual(region);
    },
    FULL_PASS_TIMEOUT_MS,
  );
});
