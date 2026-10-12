/**
 * Фикстура входа `explain` (T-0.4.2): сид → `evaluate` → ниши → `select` → готовый вход карт.
 *
 * Файл не тест, а его вход: `vitest.workspace.ts` собирает только `test/**\/*.test.ts`, поэтому
 * `fixtures/` в прогон не попадает. Живёт он отдельно потому, что снапшоты формулировок дня 4
 * (T-0.4.4) и тест воспроизводимости просят один и тот же вход, а две копии конвейера разошлись бы
 * молча — и «карты детерминированы» сверялось бы с картами другой популяции.
 *
 * **Что здесь считается.** Ровно первые три шага конвейера §8.2 в их порядке: (1) `evaluate` против
 * ТЕКУЩЕЙ расстановки и бюджета целевой волны (D202), (2) `assignNiches` — k-means++ по 17
 * признакам фенотипа (§8.9), (3) `select` — μ+λ по квотам ниш (§8.7). Четвёртый шаг конвейера и
 * есть `explain`, ради которого фикстура и собрана, поэтому дальше она не идёт: ни `evolve`, ни
 * `composeWave` здесь не вызываются — после них популяция уже другая, а карта объясняет ту, что
 * оценена (§8.2, грабли T-0.4.3 про `gen = generation + 1`).
 *
 * **Одно поколение, а не двенадцать.** Стартовая популяция §8.4 — это 16 диких типов и 48 их
 * потомков штатным оператором мутации, то есть кандидаты с `parentIndex ≥ 0` есть уже на первом
 * `evaluate`, и §8.4 прямым текстом обещает на волне 2 атрибутируемые карты. Линия из двенадцати
 * поколений — предмет другой оснастки (`evolution-line.ts`, D211) и стоит минуты.
 *
 * **Своей расстановки фикстура не прячет**: `testLayout()` — вызов `protoLayout` (T-0.2.6),
 * единственного алгоритма эталонной расстановки прототипа; арсенал собирается из неё же и из §6.2.
 *
 * **Случайность — только потоки ядра** (§17.3): `Math.random`, `Date` и `performance` запрещены
 * ESLint на всём `packages/core/**`, включая тесты, и `eslint-disable` там не действует. Режим
 * детерминизма §17.2 действует здесь так же, как в исходнике ядра.
 */

import { GENE_COUNT } from '../../src/content/biome';
import type { ContentIndex, DifficultyId } from '../../src/content/index';
import type { EvalBudget } from '../../src/evolve/evaluate';
import { evalSeeds, evaluate } from '../../src/evolve/evaluate';
import type { Fitness } from '../../src/evolve/fitness';
import { generationLimits } from '../../src/evolve/generation';
import { assignNiches } from '../../src/evolve/kmeans';
import type { MutationBudget, Population } from '../../src/evolve/population';
import { budgetFromTuning, initialPopulation } from '../../src/evolve/population';
import { select } from '../../src/evolve/select';
import type { Arsenal } from '../../src/explain/attribution';
import { stream } from '../../src/rng/sfc32';
import type { Layout } from '../../src/sim/layout';

import { testBiome, testContent, testLayout } from './wave';

/** Сложность фазы 0; параметр обязателен и умолчания внутри ядра не имеет (D213). */
const DIFFICULTY: DifficultyId = 'outbreak';

/** Имя потока мутаций, ниш и иммигрантов (§17.3, `rng.evo`). */
const EVO_STREAM = 'evo';

/**
 * Завершённая волна перед поколением фикстуры — волна 1 дикого типа (§7.7, D202); целевая, которую
 * объясняют карты, — вторая.
 */
const COMPLETED_WAVE = 1;

/** Целевая волна `w + 1` (D202): её бюджет держит оценку, её номер уезжает в `MutationCard.id`. */
const TARGET_WAVE = COMPLETED_WAVE + 1;

/** Номер поколения конвейера: с него начинается `rng.evo` по таблице §17.3. */
const PIPELINE_GENERATION = 1;

/**
 * Индекс потока стартовой популяции — «поколение 0» (D218).
 *
 * Это правило забега, а не раскладка оснастки: первая популяция рождается из `hash(masterSeed,
 * "evo", 0)` — так сказано в D218 и в строке `rng.evo` таблицы §17.3, — и тот же поток обязан взять
 * автомат забега дня 6. Фикстура индекс ИСПОЛНЯЕТ, а не выбирает; сменить его «потому что номер
 * потока принадлежит забегу» нельзя — это другая стартовая популяция каждого забега, другие хэши и
 * все фикстуры эволюции заново.
 *
 * Ноль — номер шага поколения, ПОРОДИВШЕГО популяцию: стартовую не породил ни один. С полем
 * `population.generation` той же популяции (единица, §8.4) он намеренно не совпадает, и расхождение
 * названо в самом решении. Причина, по которой ноль, названа там же: поколение 1 берёт
 * `stream(seed, 'evo', 1)`, и стартовая популяция на том же потоке переиграла бы ровно ту
 * последовательность, которой потом размечает ниши поколение 1, — корреляция там, где D79 обещает
 * независимость, и поймать её тестом нельзя, оба прогона воспроизводимы.
 */
const SEED_POPULATION_GENERATION = 0;

/**
 * Стартовый арсенал забега (§6.2 и канон C5).
 *
 * Шесть башен «стартового арсенала без меты» §6.2 плюс биопсия оттуда же; четыре действия — из C5,
 * где `biopsy` и `action.*` объявлены доступными ВСЕГДА, то есть входят в арсенал любого забега.
 * Вакцин, улучшений и зон в фазе 0 нет: их контрмеры остаются `locked`, и это ровно то состояние,
 * на котором `counterHints` проверяются картами (T-0.4.1).
 *
 * Форма id — с префиксом пространства через двоеточие (D37), как в `requiresAny` `genes.json`;
 * `biopsy` префикса не несёт. Порядок списка выбран мной (порядок §6.2, затем C5): арсенал только
 * опрашивается на принадлежность и ни разу не обходится ради порядка.
 */
const STARTING_ARSENAL: readonly string[] = [
  'tower:macrophage',
  'tower:neutrophil',
  'tower:complement',
  'tower:mast_cell',
  'tower:dendritic',
  'tower:fibroblast',
  'biopsy',
  'action:relocate',
  'action:priority_marked_first',
  'action:spacing',
  'action:any_damage',
];

/**
 * Арсенал забега прототипа для данной расстановки (D114): открытое §6.2 и поставленное в ней.
 *
 * Экспортируется потому, что `arsenal` с T-0.4.4 стоит и в сигнатуре `stepGeneration` — шаг 4
 * конвейера зовёт `explain`, — а второй список тех же id в другом файле разъехался бы с этим молча.
 */
export function protoArsenal(layout: Layout): Arsenal {
  return { unlocked: STARTING_ARSENAL, placed: placedTypes(layout) };
}

/**
 * Готовый вход `explain` (D114): всё, что функция дня 4 принимает, и ничего сверх того.
 *
 * Поля названы контрактом карточки и повторяют порядок параметров `explain` настолько, насколько
 * это возможно: популяция и её оценки, элита прошлого отбора, контент, расстановка, арсенал и
 * ЦЕЛЕВАЯ волна `w + 1` (D228).
 */
export interface ExplainInput {
  /** Индекс контента — тот же экземпляр, что у остальных тестов ядра (`testContent`). */
  content: ContentIndex;
  /** Эталонная расстановка `protoLayout`; свой экземпляр на вызов (`Layout` изменяем, D119). */
  layout: Layout;
  /** Арсенал забега: открытое §6.2 и поставленное в этой же расстановке (D114). */
  arsenal: Arsenal;
  /** Популяция поколения 1 с разметкой ниш шага 2 (§8.9). */
  population: Population;
  /** Приспособленность тех же 64 слотов — результат шага 1 (§8.6). */
  fitness: Fitness[];
  /** Шестнадцать индексов элиты в этой популяции, по убыванию оценки (D31). */
  elite: Int16Array;
  /** Целевая волна `w + 1`, та же, что получает `composeWave` (D202, D228). */
  wave: number;
}

/**
 * Вход карт из одного сида — чистая функция: тот же сид даёт тот же вход, и ничего, кроме сида, на
 * результат не влияет.
 *
 * Общего закэшированного результата фикстура не держит намеренно: `Population` переписывает
 * `assignNiches`, `Layout` — `applyBuildAction`, и один экземпляр на всех связал бы снапшоты дня 4
 * друг с другом, а заодно сделал бы «два вызова дают равный вход» тождеством вместо свойства.
 *
 * @param seed сид забега: корень обоих его потоков — стартовой популяции и поколения
 */
export function buildExplainInput(seed: number): ExplainInput {
  if (!Number.isInteger(seed)) {
    throw new RangeError(`buildExplainInput: сид ${seed} — целое (§17.3: сид потока целочислен)`);
  }

  const layout = testLayout();
  const budget = protoBudget();
  const population = initialPopulation(
    testContent,
    budget,
    generationLimits(testContent.tuning, COMPLETED_WAVE, budget),
    stream(seed, EVO_STREAM, SEED_POPULATION_GENERATION),
  );
  if (population.generation !== PIPELINE_GENERATION) {
    // Номер поколения — источник сидов оценки (§17.3), и разойтись он может только молча.
    throw new Error(
      `buildExplainInput: стартовая популяция поколения ${population.generation} при ожидаемом ` +
        `${PIPELINE_GENERATION} (§8.4)`,
    );
  }

  // (1) Оценка против ТЕКУЩЕЙ расстановки и бюджета ЦЕЛЕВОЙ волны (§8.6, D202).
  const fitness = evaluate(testContent, population, layout, TARGET_WAVE, evalBudgetOf(seed, population.size));

  // (2) Ниши: k-means++ по фенотипу и стабильные id (§8.9). Прошлых центроидов нет — поколение
  // первое, и все ниши на нём новые.
  assignNiches(testContent, population, null, budget, stream(seed, EVO_STREAM, PIPELINE_GENERATION));

  // (3) Отбор μ+λ по квотам ниш (§8.7): элита указывает на слоты ЭТОЙ популяции (D31).
  const elite = select(population, fitness, population.niches, budget);

  return {
    content: testContent,
    layout,
    arsenal: protoArsenal(layout),
    population,
    fitness,
    elite,
    wave: TARGET_WAVE,
  };
}

/**
 * Бюджет оценки поколения: все 64 генома на штатном числе сидов `evolution.seedsPerGenome`.
 *
 * Ступень деградации не изображается: измеренного `msPerRun` у фикстуры нет, и полная ступень — это
 * ровно то, что видит игрок на машине, которая тянет (§8.12). Сиды — `evalSeeds` ЦЕЛЕВОЙ волны
 * (D202), инвариант `runs = геномы × сиды` — D208.
 */
function evalBudgetOf(seed: number, size: number): EvalBudget {
  const seeds = evalSeeds(seed, TARGET_WAVE, PIPELINE_GENERATION, testContent.tuning.evolution.seedsPerGenome);
  return { runs: size * seeds.length, seeds, only: 'all' };
}

/** Бюджет мутаций «Вспышки» — сложность фазы 0 передаётся явно (D213). */
function protoBudget(): MutationBudget {
  return budgetFromTuning(testContent.tuning, DIFFICULTY, protoLockedGenes());
}

/**
 * Замороженные гены прототипа: всё, что не открыто фазой контента, плюс запертое биомом (§7.7).
 *
 * Собирается из данных, а не списком индексов: `runBudget` (`run/inputs.ts`) собирает ровно это.
 */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/**
 * Поставленное — типы башен этой же расстановки, в порядке `Layout.towers` и без повторов.
 *
 * Список читается только на принадлежность (`counterHints`), поэтому порядок здесь ничего не решает
 * — но он обязан быть определён, а не зависеть от обхода множества (§17.2 запрещает обход `Map` и
 * `Set` без явной сортировки).
 */
function placedTypes(layout: Layout): string[] {
  const placed: string[] = [];
  for (let i = 0; i < layout.towers.length; i++) {
    const type = layout.towers[i].type;
    let seen = false;
    for (let j = 0; j < placed.length; j++) if (placed[j] === type) seen = true;
    if (!seen) placed.push(type);
  }
  return placed;
}
