/**
 * Регрессия D328: на `carrier` поколение после первой волны не падает в `consolidation`.
 *
 * Найдено автономными забегами ревью сложности (`docs/research/difficulty-review.md`, Р1): при
 * мастер-сиде `0xB1B4D321` популяция почти дикая, изменившиеся гены уже названы двумя первыми
 * картами, и до D328 `explain` бросал «закреплять нечего» — игра уходила в запасную волну и теряла
 * поколение. Вход собран так же, как его собирает автомат забега (`apps/game/src/state/run.ts`):
 * бюджет мутаций со склейкой запертых генов, стартовая популяция на потоке `evo/0`, сиды оценки
 * целевой волны, поток `evo/generation`.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT } from '../src/content/biome';
import type { GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import { emptyDiversity } from '../src/evolve/diversity';
import { evalSeeds } from '../src/evolve/evaluate';
import { generationLimits, stepGeneration } from '../src/evolve/generation';
import { budgetFromTuning, initialPopulation } from '../src/evolve/population';
import { wildTypeGenome } from '../src/genome/genome';
import { stream } from '../src/rng/sfc32';
import { PROTO_TOWER_IDS, protoLayout } from '../src/sim/proto-layout';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

/** Сид, на котором до D328 падало первое поколение «Носителя». */
const CRASH_SEED = 0xb1b4d321 | 0;

describe('D328 · закрепление на «Носителе» после первой волны', () => {
  it('поколение собирает три карты, а ген карты добора у её элита отличается от дикого типа', () => {
    const biome = content.biomes['biome:bloodstream'];
    const locked = new Uint8Array(GENE_COUNT);
    for (let gene = 0; gene < GENE_COUNT; gene++) {
      if (content.genes[gene].phase > 0 || biome.lockedGenes[gene] === 1) locked[gene] = 1;
    }
    const budget = budgetFromTuning(content.tuning, 'carrier', locked);
    const population = initialPopulation(
      content,
      budget,
      generationLimits(content.tuning, 0, budget),
      stream(CRASH_SEED, 'evo', 0),
    );
    const layout = protoLayout(content, biome);
    const placed: string[] = [];
    for (const tower of layout.towers) if (!placed.includes(tower.type)) placed.push(tower.type);
    const generation = population.generation;
    const seeds = evalSeeds(CRASH_SEED, 2, generation, content.tuning.evolution.seedsPerGenome);

    const result = stepGeneration(
      content,
      layout,
      { unlocked: PROTO_TOWER_IDS, placed },
      population,
      null,
      1,
      budget,
      'carrier',
      { runs: population.size * seeds.length, seeds, only: 'all' },
      stream(CRASH_SEED, 'evo', generation),
      CRASH_SEED,
      generation,
      emptyDiversity(),
    );

    expect(result.cards).toHaveLength(3);
    const wild = wildTypeGenome(content);
    const consolidations = result.cards.filter((card) => card.template === 'T_CONSOLIDATE');
    expect(consolidations.length, 'сценарий держит карту добора').toBeGreaterThan(0);
    for (const card of consolidations) {
      // элит карты — место элиты ПРОШЛОЙ популяции; его геном лежит в оценённой популяции поколения
      const slot = result.elite[card.eliteIndex];
      const value = population.genomes[slot * GENE_COUNT + card.gene];
      expect(value, `ген ${card.gene} у элита изменился (D313)`).not.toBe(wild[card.gene]);
    }
  });
});
