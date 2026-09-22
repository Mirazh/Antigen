/**
 * Вход сверки «кадр в кадр» (T-0.5.8): расстановка, состав волны и сид — одни на обе стороны.
 *
 * Сверка D129 сравнивает `hashWaveEnd` и поток `events` раннера (Node, `simulateWave`) и
 * представления (WebKit, `createWaveLoop`). Сравнение имеет смысл ровно до тех пор, пока ВХОД у
 * сторон один и тот же: разойдись здесь хоть одна башня, хоть один тик задержки группы, и сверка
 * покажет расхождение движков там, где разошлись сами условия.
 *
 * Поэтому модуль:
 *
 *   * не знает DOM и не импортирует ни Pixi, ни React — его грузит и страница сверки, и спек
 *     Playwright, исполняемый в Node (корневой `tsconfig.json` включает этот файл поимённо, и
 *     DOM в `lib` корневого проекта от этого не приезжает);
 *   * не строит своей расстановки: башни и клетки берутся у `protoLayout` (T-0.2.6) — там же их
 *     берут `bench` (T-0.2.7) и вход `buildExplainInput` (T-0.4.2);
 *   * держит сид константой: обе стороны получают его отсюда, а не выписывают у себя.
 *
 * Своей арифметики в модуле нет вовсе — ни одного числа игры (§18.5): бюджет волны считает
 * `biomass` по `tuning.json`, состав собирает `wildTypeWave`.
 */

import type { BiomeData, ContentIndex, Layout, WaveSpec } from '@antigen/core';
import { applyBuildAction, biomass, protoLayout, stream, wildTypeWave } from '@antigen/core';

/**
 * Сид забега сверки — 0x12345678, сид примера реплея C13; тот же, что в тестах ядра и в
 * `apps/game/test/wave-loop.test.ts`.
 *
 * Константа модуля, а не аргумент: «обе стороны берут её отсюда» (контракт карточки). Сид,
 * пришедший снаружи, пришлось бы передавать через страницу, и сверка проверяла бы ещё и его
 * передачу.
 */
const PARITY_SEED = 305419896;

/**
 * Номер волны сверки: первая волна забега — дикий тип (§7.7), популяции и эволюции ей не нужно.
 * Волна с эволюцией потребовала бы прогона поколений на обеих сторонах, то есть сверяла бы не то,
 * ради чего заведена страница.
 */
const PARITY_WAVE = 1;

/**
 * Биом сверки: первый id по алфавиту — то же правило, по которому биом забега выбирает точка входа
 * (`pickBiome` в `src/main.ts`). Функция оттуда не импортируется намеренно: `main.ts` тянет за
 * собой Pixi и DOM, а этот модуль читает и Node-сторона спека.
 *
 * @param biomes индекс биомов — ветка `biomes` `ContentIndex`
 */
function parityBiome(biomes: Record<string, BiomeData>): BiomeData {
  const ids = Object.keys(biomes).sort();
  const biome = biomes[ids[0]];
  if (biome === undefined) throw new Error('parity: в biomes.json нет ни одного биома');
  return biome;
}

/**
 * Собрать вход сверки.
 *
 * Расстановка строится теми же действиями фазы строительства, какими её строит игрок
 * (`applyBuildAction`, T-0.5.6): `protoLayout` даёт перечень «тип башни → клетка», а в расстановку
 * башни кладёт ядро. Так сверка идёт против расстановки, которую действительно можно построить в
 * игре, и своей копии алгоритма расстановки здесь нет — есть перенос его результата.
 *
 * Расстановка новая на каждый вызов: `Layout` изменяем (D119), и общий экземпляр связал бы стороны
 * сверки между собой (а на одной странице — прогон с прогоном).
 *
 * @param content индекс контента
 * @returns расстановка, состав волны и сид — всё, что нужно и раннеру, и лок-степу
 */
export function buildParityCase(content: ContentIndex): { layout: Layout; spec: WaveSpec; seed: number } {
  const biome = parityBiome(content.biomes);

  const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
  for (const tower of protoLayout(content, biome).towers) {
    const cell = tower.y * biome.width + tower.x;
    const verdict = applyBuildAction(content, layout, { type: 'build', tower: tower.type, cell });
    if (!verdict.ok) {
      throw new Error(`parity: клетка ${cell} отвергнута постройкой «${tower.type}» (${verdict.reason ?? '—'})`);
    }
  }

  // Поток состава волны — `rng.compose` = `stream(masterSeed, 'compose', wave)` (§17.3).
  //
  // Бюджет — БАЗОВЫЙ `biomass(tuning, wave)`, без множителя сложности, и это не та же ошибка,
  // которую D268 исправил в автомате забега. Множителя требует D202 у всякой волны ЗАБЕГА, а забега
  // здесь нет: сложности у фикстуры сверки нет вовсе, а выдумать её значило бы завести скрытое
  // умолчание, которое запрещает D213. Волне сверки нужен один и тот же бюджет по обе стороны
  // канала, а не правильный по правилам забега: она сравнивает хэш Node и WebKit, а не играется.
  const spec = wildTypeWave(
    content,
    biome,
    biomass(content.tuning, PARITY_WAVE),
    stream(PARITY_SEED, 'compose', PARITY_WAVE),
  );

  return { layout, spec, seed: PARITY_SEED };
}
