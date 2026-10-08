/**
 * Фикстура замера: волна «30 существ × 60 с» и эталонная расстановка (T-0.2.7, D194).
 *
 * **Фикстура — часть измерения, а не подготовка к нему.** Два разных набора башен дают два разных
 * «≥300 симуляций в секунду» (§17.8), поэтому и расстановка, и состав волны заданы здесь один раз и
 * меняются только вместе с записью в отчёте (D194).
 *
 * Состав волны не изобретён: `group_size` дикого типа = 2 (C5), значит 30 существ — это пятнадцать
 * групп по два; интервал внутри группы (0.25 с = 5 тиков, C5) ставит сам `startWave` по фенотипу.
 * Свободна ровно одна величина — пауза между группами, — и она взята формулой состава волны C8
 * (`spawnIntervalTicks = clamp(600 / groupsOnEntrance, 10, 30)`, задержка накапливается внутри
 * входа, D98). Причина выбора: `composeWave` (T-0.3.7) построит волну дикого типа по этой же
 * формуле, поэтому обещанная заменa фикстуры на `wildTypeWave` не сдвинет измеренное число, и
 * замеры дней 2, 8 и 10 останутся сравнимыми.
 *
 * **D332 фикстуру не двигает.** Потолок интервала в составе волны с тех пор 100, а здесь остаётся 30:
 * замер — часть измерения (D194), он меняется только вместе с записью в отчёте, а не вслед за
 * балансом. Это значит, что фикстура больше не повторяет расписание `composeWave`, и замена на
 * `wildTypeWave` сдвинет `ticksPerRun`: такая замена идёт отдельной правкой, с новым порогом в отчёте.
 *
 * **Расстановка не пишется заново.** `benchLayout` — вызов `protoLayout` (T-0.2.6), единственного
 * алгоритма эталонной расстановки прототипа. Её вырожденность известна и намеренно не чинится:
 * четыре башни встают сплошным блоком над северным коридором, южный вход (0, 13) не накрыт ничем,
 * половина волны доходит до ядра без единого выстрела (D194 — «часть измерения, а не дефект»).
 * Улучшенная расстановка убивала бы существ раньше, укорачивала волну и **повышала** сырые
 * симуляции в секунду при неизменной скорости кода.
 */

import type { BiomeData, ContentIndex, Layout, WaveGroup, WaveSpec } from '@antigen/core';
import { clamp, creatureCost, protoLayout, wildTypeGenome } from '@antigen/core';

/** Биом замера — единственный биом фазы 0 (C2). */
export const BENCH_BIOME = 'biome:bloodstream';

/** Существ в волне замера — «30 существ» плана T-0.2 и §17.8. */
export const BENCH_CREATURES = 30;

/** Существ в группе: `group_size` дикого типа (C5, §7.5 «группами по 2»). */
export const BENCH_GROUP_SIZE = 2;

/** Групп в волне: 30 существ по два — пятнадцать групп (D194). */
export const BENCH_GROUP_COUNT = BENCH_CREATURES / BENCH_GROUP_SIZE;

/**
 * Эталонная длина волны, тиков: «30 существ × 60 с» = 1200 тиков при шаге 50 мс (§8.12, §17.8).
 *
 * Это не длина фикстуры, а единица порога: фактическая волна кончается раньше (существа умирают и
 * утекают), поэтому сравнение с «≥300 симуляций в секунду» идёт через тики (D194).
 */
export const REFERENCE_WAVE_TICKS = 1200;

/** Числитель формулы интервала между группами входа: `clamp(600 / groupsOnEntrance, 10, 30)` (C8). */
const SPAWN_INTERVAL_NUMERATOR = 600;

/** Границы того же интервала, тиков (C8). */
const SPAWN_INTERVAL_MIN = 10;
const SPAWN_INTERVAL_MAX = 30;

/** Биом замера из индекса контента. Отсутствие биома — отказ: мерить нечего. */
export function benchBiome(content: ContentIndex): BiomeData {
  const biome = content.biomes[BENCH_BIOME];
  if (biome === undefined) throw new Error(`sim-cli: в контенте нет биома «${BENCH_BIOME}»`);
  return biome;
}

/**
 * Расстановка замера — вызов `protoLayout` (T-0.2.6) и ничего больше.
 *
 * Новый объект на каждый вызов: `Layout` изменяем (`applyBuildAction`, D119), а прогоны замера
 * обязаны видеть одну и ту же расстановку в одном и том же состоянии.
 */
export function benchLayout(content: ContentIndex): Layout {
  return protoLayout(content, benchBiome(content));
}

/**
 * Волна замера: пятнадцать групп дикого типа по два существа, входы чередуются.
 *
 * Один экземпляр генома на все группы — не экономия, а состав: класс поля flow-field есть
 * уникальный геном волны (C3), и пятнадцать копий одних и тех же 22 чисел дали бы одно поле, но
 * пятнадцать сравнений при дедупликации в `startWave`.
 *
 * `biomassBudget` считается `creatureCost` по фактическому геному, а не числом 300: стоимость
 * дикого типа — производная `genes.json` (§7.6), и вторая её копия здесь разъехалась бы молча.
 */
export function benchWaveSpec(content: ContentIndex): WaveSpec {
  const biome = benchBiome(content);
  const genome = wildTypeGenome(content);
  const entrances = biome.spawns.length;

  // Сколько групп достаётся каждому входу: они чередуются в порядке массива `groups`, как их
  // раскладывает `assignEntrances` (D98) — интервал входа считается по его собственному числу групп.
  const onEntrance = new Array<number>(entrances).fill(0);
  for (let g = 0; g < BENCH_GROUP_COUNT; g++) onEntrance[g % entrances] += 1;

  const nextDelay = new Array<number>(entrances).fill(0);
  const groups: WaveGroup[] = [];
  for (let g = 0; g < BENCH_GROUP_COUNT; g++) {
    const entrance = g % entrances;
    const interval = clamp(
      Math.trunc(SPAWN_INTERVAL_NUMERATOR / onEntrance[entrance]),
      SPAWN_INTERVAL_MIN,
      SPAWN_INTERVAL_MAX,
    );
    groups.push({ genome, count: BENCH_GROUP_SIZE, spawnIndex: entrance, delayTicks: nextDelay[entrance] });
    nextDelay[entrance] += interval;
  }

  return {
    wave: 1,
    biomassBudget: BENCH_CREATURES * creatureCost(content, genome),
    groups,
    fallback: false,
  };
}
