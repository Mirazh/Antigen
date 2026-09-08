/**
 * Фикстура волны для тестов ядра (T-0.2.6): контент, эталонная расстановка и два состава волны.
 *
 * Файл не тест, а его вход: `vitest.workspace.ts` собирает только `test/**\/*.test.ts`, поэтому
 * `fixtures/` в прогон не попадает. Живёт он здесь потому, что расстановку и состав волны просят
 * сразу два файла (`determinism.test.ts` и `sim.test.ts`), а две копии волны разъехались бы молча —
 * и «два прогона одного сида» сравнивали бы разные волны.
 *
 * Расстановка своя **не строится**: `testLayout()` — вызов `protoLayout` (T-0.2.6), единственного
 * алгоритма эталонной расстановки прототипа. Состав волн выбран здесь — документами он не задан, —
 * и подобран под критерий §17.9 «два прогона одного сида — один хэш на 1000 и 2400 тиков»:
 *
 * - `testWaveSpec()` — волна, у которой существа живы и на тысячном тике: группы выходят с шагом
 *   `GROUP_DELAY_TICKS`, последняя — на 990-м, и её существа идут к ядру ещё несколько сотен тиков.
 *   Прогон в 1000 тиков по ней — это тысяча тиков **с существами**, а не с пустым полем.
 * - `testWaveSpecToCap()` — та же волна плюс две группы-оснастки: поздняя (существа живы на потолке,
 *   то есть `survived > 0`) и группа-держатель, чей `delayTicks` равен потолку биома, поэтому она не
 *   выпускает никого и держит `pendingGroups > 0` до конца. Условие цикла §8.17 обрывается тогда
 *   ровно на потолке, и `WaveResult.ticks` равен 2400 — второй длине §17.9.
 *
 * Режим детерминизма §17.2 действует и здесь: `packages/core/test/**` подчиняется тем же запретам,
 * что исходник ядра.
 */

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeData, BiomeJson } from '../../src/content/biome';
import type { ContentIndex, GeneJson, TowerJson, TuningJson } from '../../src/content/index';
import { loadContent } from '../../src/content/index';
import { wildTypeGenome } from '../../src/genome/genome';
import type { Layout } from '../../src/sim/layout';
import { protoLayout } from '../../src/sim/proto-layout';
import type { WaveGroup, WaveSpec } from '../../src/sim/wave-spec';

/** Индекс контента фикстуры: те же четыре файла `packages/content/data`, что грузит игра. */
export const testContent: ContentIndex = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

/** Биом прототипа (C2): единственный биом фазы 0. */
export const TEST_BIOME = 'biome:bloodstream';

/** Данные биома фикстуры; `waveCapTicks` у него 2400 тиков = 120 с (§4.2). */
export const testBiome: BiomeData = testContent.biomes[TEST_BIOME];

/** Групп в волне фикстуры: двенадцать по два существа — 24 диких (`group_size` дикого типа 2, C5). */
const GROUP_COUNT = 12;

/** Существ в группе — `group_size` дикого типа (C5, §7.5 «группами по 2»). */
const GROUP_SIZE = 2;

/**
 * Шаг между группами, тиков. Взят так, чтобы последняя группа вышла на 990-м тике: прогон в 1000
 * тиков (§17.9) обязан идти по живым существам, а не по пустому полю. Формула интервала между
 * группами входа (`clamp(600 / groupsOnEntrance, 10, 30)`, C8) — это состав `composeWave` (T-0.3.7),
 * и фикстура дня 2 её не изображает: ей нужна длина, а не баланс.
 */
const GROUP_DELAY_TICKS = 90;

/** Биомасса дикого типа — 10 (C3, §7.6): бюджет волны считается по ней. */
const WILD_TYPE_BIOMASS = 10;

/** Тик поздней группы `testWaveSpecToCap`: её существа выходят перед потолком и доживают до него. */
const LATE_GROUP_TICK = 2300;

/**
 * Эталонная расстановка прототипа — вызов `protoLayout`, а не собственный список башен (T-0.2.6):
 * тот же алгоритм, что у `benchLayout` (T-0.2.7), `buildExplainInput` (T-0.4.2) и `buildParityCase`
 * (T-0.5.8).
 *
 * Возвращается новый объект на каждый вызов: `Layout` изменяем (`applyBuildAction`, D119), и общий
 * экземпляр связал бы тесты друг с другом.
 */
export function testLayout(): Layout {
  return protoLayout(testContent, testBiome);
}

/** Группы дикого типа: по две особи, входы чередуются, задержка — абсолютная от тика 0 (D98). */
function wildTypeGroups(): WaveGroup[] {
  const genome = wildTypeGenome(testContent);
  const groups: WaveGroup[] = [];
  for (let g = 0; g < GROUP_COUNT; g++) {
    groups.push({
      genome,
      count: GROUP_SIZE,
      spawnIndex: g % testBiome.spawns.length,
      delayTicks: g * GROUP_DELAY_TICKS,
    });
  }
  return groups;
}

/**
 * Волна фикстуры: 24 диких существа, двенадцать групп с шагом 90 тиков, входы чередуются.
 *
 * Один экземпляр генома на все группы — не экономия, а состав: класс поля flow-field есть
 * уникальный геном волны (C3), и двенадцать копий одних и тех же 22 чисел дали бы одно поле, но
 * двенадцать сравнений при дедупликации в `startWave`.
 */
export function testWaveSpec(): WaveSpec {
  const groups = wildTypeGroups();
  return {
    wave: 1,
    biomassBudget: GROUP_COUNT * GROUP_SIZE * WILD_TYPE_BIOMASS,
    groups,
    fallback: false,
  };
}

/**
 * Та же волна, доигранная до потолка биома (2400 тиков) — вторая длина §17.9.
 *
 * Две группы сверх обычного состава, обе — оснастка, а не игровой состав:
 *
 * 1. **Поздняя** (`LATE_GROUP_TICK`) выходит с южного входа, которого эталонная расстановка не
 *    накрывает, и её существа на потолке ещё живы: без неё `survived` был бы нулём и поле §8.17
 *    «живые на потолке» не проверялось бы ничем.
 * 2. **Держатель** с `delayTicks`, равным потолку, не выпускает никого: его `nextTick` никогда не
 *    наступает, `pendingGroups` остаётся положительным, и цикл §8.17 обрывается ровно по
 *    `state.tick < cap`. Другого способа дотянуть волну до потолка у фикстуры нет — `simulateWave`
 *    числа тиков не принимает.
 */
export function testWaveSpecToCap(): WaveSpec {
  const genome = wildTypeGenome(testContent);
  const groups = wildTypeGroups();
  // Южный вход — последний в списке входов биома: расстановка его не накрывает (см. `protoLayout`).
  const southEntrance = testBiome.spawns.length - 1;
  groups.push({ genome, count: GROUP_SIZE, spawnIndex: southEntrance, delayTicks: LATE_GROUP_TICK });
  groups.push({ genome, count: GROUP_SIZE, spawnIndex: southEntrance, delayTicks: testBiome.waveCapTicks });
  let creatures = 0;
  for (const group of groups) creatures += group.count;
  return { wave: 1, biomassBudget: creatures * WILD_TYPE_BIOMASS, groups, fallback: false };
}
