/**
 * Регрессия D328: на `carrier` поколение после первой волны не падает в `consolidation`.
 *
 * Найдено автономными забегами ревью сложности (`docs/research/difficulty-review.md`, Р1): при
 * мастер-сиде `0xB1B4D321` популяция почти дикая, изменившиеся гены уже названы двумя первыми
 * картами, и до D328 `explain` бросал «закреплять нечего» — игра уходила в запасную волну и теряла
 * поколение. Вход собран так же, как его собирает автомат забега (`apps/game/src/state/run.ts`):
 * бюджет мутаций со склейкой запертых генов, стартовая популяция на потоке `evo/0`, сиды оценки
 * целевой волны, поток `evo/generation`.
 *
 * **Сид привязан к строкам C9 и темпу выпуска.** Ветвь D328 — свойство пары «сид × популяция», а
 * популяцию двигают амплитуда мутаций и потолок интервала выпуска (оценка идёт симуляцией). После
 * D332 и D334 (`carrier`: амплитуда 285 ‰ вместо 150, потолок 100 вместо 30) прежний сид ветвь
 * больше не взводит: перебор показал, что на прежних строках он её даёт, на нынешних — нет. Сид
 * ниже найден тем же перебором на нынешних строках; встречается ветвь примерно на каждом
 * двадцать втором сиде (109 из 2400). Калибровка T-0.8.7 сдвинет популяцию снова — красной станет строка «ветвь D328
 * взведена», и новый сид ищется перебором с той же подписью.
 *
 * **Подпись ветви:** карта закрепления повторяет ген другой карты того же поколения. D313 такого не
 * допускает (ген берётся вне `usedGene`), поэтому повтор возможен только там, где свободных
 * изменившихся генов не осталось, — то есть ровно там, где до D328 `explain` бросал ошибку.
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

/**
 * Сид, на котором ветвь D328 взведена на строках D334: карты — `T_RESIST` (ген 2) и две карты
 * закрепления по одному гену 0. Прежний сид падения до D328 — `0xB1B4D321` (строки до D334).
 */
const CRASH_SEED = 14;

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
    const named = result.cards.map((card) => card.gene);
    expect(
      consolidations.some((card) => named.filter((gene) => gene === card.gene).length > 1),
      'ветвь D328 взведена: карта добора повторяет ген другой карты (иначе сид надо искать заново)',
    ).toBe(true);
    for (const card of consolidations) {
      // элит карты — место элиты ПРОШЛОЙ популяции; его геном лежит в оценённой популяции поколения
      const slot = result.elite[card.eliteIndex];
      const value = population.genomes[slot * GENE_COUNT + card.gene];
      expect(value, `ген ${card.gene} у элита изменился (D313)`).not.toBe(wild[card.gene]);
    }
  });
});
