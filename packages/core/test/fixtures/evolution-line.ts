/**
 * Исполнитель критерия приёмки дня 3 (T-0.3.9, D211, D214) — общий вход обеих проверок.
 *
 * Файл не тест, а его вход: `vitest.workspace.ts` собирает только `test/**\/*.test.ts`, а
 * медленный прогон — `vitest.slow.config.ts` и только `test/**\/*.slow.ts`. Здесь живёт то, что
 * обеим проверкам нужно одинаковым: линия из двенадцати поколений против НЕИЗМЕННОЙ расстановки,
 * измерение утечки §18.2 и контрольная пара D214. Две копии линии разошлись бы молча, и «утечка
 * выросла» сравнивалось бы с «контроль отстал» на разных конвейерах.
 *
 * **Что здесь измеряется и зачем именно так** (D211). Одна медиана утечки эволюцию не доказывает:
 * за двенадцать волн бюджет `B(w)` растёт со 158 до 763 при неизменном уроне башен, то есть
 * плотность биомассы в секунду растёт впятеро САМА ПО СЕБЕ. Поэтому линия отдаёт две величины:
 *
 * 1. `leak[]` — утечка боевой волны каждого поколения (абсолютная кривая давления, §18.2:
 *    `leakedBiomass × 1000 / spawnedBiomass`);
 * 2. `transitions[]` — ПАРНАЯ разница «эволюционировавший состав минус замороженный» на одинаковых
 *    контрольных сидах композиции и симуляции (D214). Контроль — СНИМОК элиты предыдущего
 *    оценённого поколения: ни новых мутаций, ни переотбора, ни обновления весов. Обе волны
 *    собираются заново под один и тот же текущий бюджет, номер волны и расстановку, поэтому рост
 *    `B(w)` в разнице сокращается.
 *
 * **Почему снимок, а не ссылка на `GenerationResult`** (D214). `GenerationResult.population` — тот
 * же объект, который на следующем обороте цикла уходит в `stepGeneration` параметром `pop`, а его
 * шаг 2 (`assignNiches`) переписывает `pop.niches` во всех 64 слотах. Ветка, собранная по такой
 * «замороженной» популяции, брала бы ниши ТЕКУЩЕГО поколения, а `composeWave` распределяет бюджет
 * волны именно по нишам (§8.11), то есть пара сравнивала бы не то, что обещает D214. Снимок
 * `FrozenGeneration` копирует геномы, ниши и приспособленность и несёт подпись, которая при
 * использовании сверяется заново: подмена копии живой ссылкой краснеет, а не молчит.
 *
 * **Сиды.** Забеги линии берутся двумя РАЗНЫМИ именованными потоками: `day3-calib` — набор, на
 * котором подбиралась расстановка, `day3-control` — набор, на котором она проверяется. Общие сиды
 * измеряли бы приспособление к тем же случайным реализациям, на которых шла оптимизация (D211).
 * Пересечение наборов проверяется тестом, а не подразумевается. Сид каждого забега — чистая функция
 * имени потока и номера забега (`streamSeed`, §17.3), а не очередное значение общего генератора:
 * «заранее зафиксированные сиды» D211 означают ровно адресуемость по номеру.
 *
 * **Измерительная волна берёт канонический сид §17.3**, а не собственный поток: таблица потоков
 * задаёт боевой волне `hash(masterSeed, "sim", wave, 0, 0)` (`generation = 0`, `j = 0`), слот оценки
 * занят номерами поколений с единицы, и утечка приёмки — это утечка настоящей боевой волны забега.
 * У контрольной пары сиды свои (`ctl-compose`, `ctl-sim`) — их разрешает D214 прямым текстом.
 *
 * **Режим ядра §17.2 действует и здесь**: целочисленная арифметика, `Math.trunc`, сортировка со
 * вторичным ключом, никакого `Date`, `performance` и `Math.random`.
 */

import biomeLayoutJson from '../../../../fixtures/layouts/static-bloodstream.json';
import { biomassDiff } from '../../src/compose/biomass';
import { composeWave } from '../../src/compose/compose';
import { GENE_COUNT } from '../../src/content/biome';
import type { DifficultyId } from '../../src/content/index';
import { emptyDiversity } from '../../src/evolve/diversity';
import type { EvalBudget } from '../../src/evolve/evaluate';
import { evalSeeds } from '../../src/evolve/evaluate';
import type { Fitness } from '../../src/evolve/fitness';
import type { GenerationResult } from '../../src/evolve/generation';
import { generationLimits, stepGeneration } from '../../src/evolve/generation';
import type { MutationBudget, Population } from '../../src/evolve/population';
import { budgetFromTuning, initialPopulation } from '../../src/evolve/population';
import { fnv1a32Str, fnv1a32Words } from '../../src/hash/fnv';
import { EVENT_STRIDE, EventType } from '../../src/sim/events';
import type { Rng } from '../../src/rng/sfc32';
import { Sfc32, stream, streamSeed } from '../../src/rng/sfc32';
import type { Layout, Lvl, TargetPriority } from '../../src/sim/layout';
import { TARGET_PRIORITIES, targetPriorityCode } from '../../src/sim/layout';
import { simulateWave } from '../../src/sim/simulate';
import type { WaveSpec } from '../../src/sim/wave-spec';

import { protoArsenal } from './explain-input';
import { testBiome, testContent } from './wave';

/**
 * Промилле — единица всех долей ядра (§17.2): 1000 ‰ и есть 100 %.
 *
 * То же число стоит делителем `leakPermille` в `packages/core/src/sim/simulate.ts` и уезжает в
 * запись `WAVE_END` журнала событий. Две копии одной единицы расходятся молча — «утечка 7771 ‰»
 * читается как проходящая порог 300 ‰, хотя утечки больше 100 % не бывает, — поэтому равенство
 * `linePermille` величине, которую пишет ядро, закреплено тестом в `evolution.test.ts`, а не
 * комментарием.
 */
const PERMILLE = 1000;

/** Сложность фазы 0; параметр обязателен и умолчания внутри ядра не имеет (D213). */
const DIFFICULTY: DifficultyId = 'outbreak';

/**
 * Поколений в линии — двенадцать (§17.9, «утечка растёт … за 12 поколений»).
 *
 * Поколение `g` идёт ПОСЛЕ завершённой волны `g` и собирает целевую волну `g + 1` (D202), то есть
 * линия покрывает боевые волны 2…13. Волна 1 в линию не входит: её состав фиксирован диким типом
 * (§7.7) и от популяции не зависит вовсе.
 */
export const GENERATIONS = 12;

/**
 * Забегов в проверке — тридцать два независимых, с заранее зафиксированными сидами (D211).
 *
 * Одного забега не хватает: и утечка, и парная разница — величины с разбросом, и по одному
 * значению нельзя отличить работающую эволюцию от удачного розыгрыша входов.
 */
export const CONTROL_RUNS = 32;

/**
 * Корень обоих наборов сидов. Любое целое, лишь бы одно и записанное: от него считаются и
 * калибровочные, и контрольные сиды, и смена корня сменила бы оба набора разом — то есть обесценила
 * бы калибровку, на которой заморожены расстановка и порог парного эффекта (D211).
 */
export const HARNESS_SEED = 20260913;

/** Имя потока сидов КАЛИБРОВКИ: на них подбиралась расстановка (D211). */
export const CALIBRATION_STREAM = 'day3-calib';

/** Имя потока сидов КОНТРОЛЯ: на них расстановка проверяется, и в подборе они не участвовали. */
export const CONTROL_STREAM = 'day3-control';

/**
 * Индекс потока стартовой популяции забега — «поколение 0» (D218).
 *
 * Правило забега, а не раскладка испытания: первая популяция рождается из `hash(masterSeed, "evo",
 * 0)` (D218 и строка `rng.evo` таблицы §17.3), и тот же поток обязан взять автомат забега дня 6.
 * Смена индекса — другая стартовая популяция каждого забега, то есть другие хэши и все фикстуры
 * эволюции. Ноль — номер шага поколения, ПОРОДИВШЕГО популяцию; стартовую не породил ни один, и с
 * полем `generation` самой популяции (единица, §8.4) он намеренно не совпадает. Причина названа
 * внутри D218: поколение 1 берёт `stream(seed, 'evo', 1)`, и стартовая популяция на том же потоке
 * переиграла бы ровно ту последовательность, которой потом мутирует поколение 1, — корреляция там,
 * где D79 обещает независимость.
 */
export const SEED_POPULATION_GENERATION = 0;

/** Номер первого поколения конвейера: с него начинается `rng.evo` по таблице §17.3. */
export const FIRST_PIPELINE_GENERATION = 1;

/** Завершённая волна перед первым поколением линии: волна 1 дикого типа (§7.7, D202). */
const FIRST_COMPLETED_WAVE = 1;

/** Имя потока композиции контрольной пары: независим от `rng.compose` линии (D214). */
const CONTROL_COMPOSE_STREAM = 'ctl-compose';

/** Имя потока симуляции контрольной пары: обе ветки пары гоняются на одном и том же сиде (D214). */
const CONTROL_SIM_STREAM = 'ctl-sim';

/** Имя потока симуляции §17.3; измерительная волна берёт его слот боевой волны. */
const SIM_STREAM = 'sim';

/** Индексы боевой волны в потоке `sim` (§17.3: «боевая волна: `generation = 0`, `j = 0`»). */
const BATTLE_GENERATION = 0,
  BATTLE_RUN = 0;

/** Точка кривой давления: утечка боевой волны одного поколения. */
export interface LinePoint {
  /** Номер поколения, 1…`GENERATIONS`. */
  generation: number;
  /** Номер собранной волны — `generation + 1` (D202); равен `WaveSpec.wave` измеренной волны. */
  wave: number;
  /** Утечка §18.2 в промилле. */
  leakPermille: number;
}

/** Один переход контрольной пары: эволюционировавший состав против замороженного (D214). */
export interface Transition {
  /** Волна, под которую собраны ОБЕ ветки пары. */
  wave: number;
  /** Бюджет биомассы, общий у обеих веток (D214: «одинаковые текущие бюджет, номер волны и…»). */
  biomassBudget: number;
  /** Утечка ветки, собранной из элиты текущего поколения. */
  adaptivePermille: number;
  /** Утечка ветки, собранной из снимка элиты ПРЕДЫДУЩЕГО оценённого поколения. */
  controlPermille: number;
  /** Парная разница в промилле: положительная — эволюция бьёт заморозку. */
  diffPermille: number;
}

/** Итог одного забега линии. */
export interface LineResult {
  /** Сид забега — тот, из которого выведены все его потоки. */
  seed: number;
  /** Кривая давления: по точке на поколение. */
  points: LinePoint[];
  /** Переходы контрольной пары: на один меньше, чем поколений. */
  transitions: Transition[];
  /** Средняя ПАРНАЯ разница по переходам забега, промилле (D214). */
  meanDiffPermille: number;
}

/**
 * Снимок `E(g−1)` контрольной ветки (D214): геномы, ниши и массив приспособленности.
 *
 * Отдельная структура заведена ровно потому, что её требует D214: ни `Population`, ни
 * `GenerationResult` замороженного состояния не несут — их массивы переписывает следующее поколение.
 */
export interface FrozenGeneration {
  /** Номер поколения снимка — `generation` его популяции. */
  generation: number;
  /** Копия популяции: все типизированные массивы сняты поэлементно. */
  population: Population;
  /** Копия массива приспособленности той же популяции (записи `Fitness` неизменяемы). */
  fitness: readonly Fitness[];
  /** Подпись популяции в момент заморозки; сверяется при использовании (см. `checkFrozen`). */
  signature: number;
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

/** Бюджет мутаций «Вспышки» — сложность фазы 0 передаётся явно (D213). */
function lineBudget(): MutationBudget {
  return budgetFromTuning(testContent.tuning, DIFFICULTY, protoLockedGenes());
}

/**
 * Неизменная расстановка дня 3 — фикстура `fixtures/layouts/static-bloodstream.json` (§17.5).
 *
 * Новый объект на каждый вызов, а не общий: `Layout` изменяем (`applyBuildAction`, D119), и общий
 * экземпляр связал бы тридцать два забега друг с другом. Вызывать её надо ВНУТРИ цикла забегов.
 *
 * Читается разбором, а не двойным кастом `as unknown as Layout`. Каст через `unknown` отключает
 * сверку JSON с типом целиком, а промах здесь молчит: неизвестный `priority` дал бы
 * `targetPriorityCode = −1` (это `indexOf`), −1 уехал бы в колонку `priority` башни и с T-0.2.5 —
 * прямо в `hashState`. Загрузчика и схемы у `fixtures/layouts/*.json` нет, в отличие от
 * `packages/content`, поэтому проверка стоит здесь.
 */
export function staticLayout(): Layout {
  const src = biomeLayoutJson;
  if (src.barriers.length !== 0 || src.zones.length !== 0) {
    throw new Error('staticLayout: фикстура дня 3 — только башни; барьеры и зоны приходят со своими картами');
  }
  return {
    biome: src.biome,
    towers: src.towers.map((tower) => ({
      id: tower.id,
      type: tower.type,
      x: tower.x,
      y: tower.y,
      a: levelOf(tower.a, tower.id, 'a'),
      b: levelOf(tower.b, tower.id, 'b'),
      priority: priorityOf(tower.priority, tower.id),
      hp: tower.hp,
      disabledTicks: tower.disabledTicks,
      invested: tower.invested,
    })),
    barriers: [],
    zones: [],
  };
}

/** Уровень ветки улучшения фикстуры — 0, 1 или 2 (§17.5, §6.2). */
function levelOf(value: number, tower: number, branch: string): Lvl {
  if (value === 0) return 0;
  if (value === 1) return 1;
  if (value === 2) return 2;
  throw new RangeError(`staticLayout: башня ${tower}, ветка ${branch}: уровень ${value} вне 0…2 (§6.2)`);
}

/** Приоритет цели фикстуры — одно из девяти значений `TARGET_PRIORITIES` (D168). */
function priorityOf(value: string, tower: number): TargetPriority {
  const found = TARGET_PRIORITIES.find((priority) => priority === value);
  if (found === undefined) {
    throw new RangeError(`staticLayout: башня ${tower}: приоритет «${value}» вне перечисления §24.3 (D168)`);
  }
  return found;
}

/**
 * Подпись расстановки — FNV-1a по биому и всем полям башен в порядке массива (§17.4, D188).
 *
 * Нужна свидетелем контрольной пары: D214 требует от её веток ОДИНАКОВОЙ расстановки, и без подписи
 * это требование не проверяется ничем — подмена расстановки одной ветки делает пару зеленее, а не
 * краснее. Порядок башен входит в подпись намеренно: он же задаёт порядок слотов `hashState`.
 */
export function layoutSignature(layout: Layout): number {
  let h = fnv1a32Str(layout.biome);
  for (const tower of layout.towers) {
    h = fnv1a32Str(tower.type, h);
    h = fnv1a32Words(
      Int32Array.of(
        tower.id,
        tower.x,
        tower.y,
        tower.a,
        tower.b,
        targetPriorityCode(tower.priority),
        tower.hp,
        tower.disabledTicks,
        tower.invested,
      ),
      h,
    );
  }
  return fnv1a32Words(Int32Array.of(layout.towers.length, layout.barriers.length, layout.zones.length), h);
}

/**
 * Подпись снимка: популяция целиком и приспособленность, по которой идёт взвешенная выборка.
 *
 * Приспособленность входит в подпись не для полноты. Контрольная ветка собирает волну
 * `composeWave`, а та взвешивает выборку элиты по `fitness[slot].value` (§8.11) — то есть правка
 * записи `Fitness` на месте сместила бы ветку ровно так же, как это делала живая ссылка на
 * `niches`, ради которой подпись и заведена. Сегодня такой правки никто не делает (`evaluate`
 * строит новую запись на слот), но охранять надо оба входа, а не тот, на котором уже обожглись.
 *
 * В подпись идут `value` и `penalty`: остальные поля записи в состав волны не входят, а телеметрия
 * — это шестьдесят четыре массива, чей обход стоил бы дороже самой заморозки.
 */
export function populationSignature(pop: Population, fitness: readonly Fitness[]): number {
  let h = fnv1a32Words(Int32Array.of(pop.size, pop.eliteCount, pop.generation));
  h = fnv1a32Words(pop.genomes, h);
  h = fnv1a32Words(Int32Array.from(pop.niches), h);
  h = fnv1a32Words(Int32Array.from(pop.parentIndex), h);
  h = fnv1a32Words(Int32Array.from(pop.mutatedGenes), h);
  const scores = new Int32Array(fitness.length * 2);
  for (let i = 0; i < fitness.length; i++) {
    scores[i * 2] = fitness[i].value;
    scores[i * 2 + 1] = fitness[i].penalty;
  }
  return fnv1a32Words(scores, h);
}

/**
 * Снимок `E(g−1)` — копия популяции и массива приспособленности (D214).
 *
 * Копируются все четыре массива, а не одни ниши: сегодня следующее поколение переписывает только
 * `niches`, но снимок обязан быть снимком, а не наблюдением за живым объектом. Записи `Fitness` не
 * копируются поштучно: их никто не переписывает — `evolve` собирает новый массив, — а глубокая
 * копия телеметрии стоила бы шестидесяти четырёх аллокаций на поколение. Зато `value` и `penalty`
 * входят в подпись, поэтому правка записи на месте будет поймана, а не пройдёт молча.
 */
export function freezeGeneration(src: Population, fitness: readonly Fitness[]): FrozenGeneration {
  const population: Population = {
    genomes: Int32Array.from(src.genomes),
    size: src.size,
    eliteCount: src.eliteCount,
    generation: src.generation,
    niches: Uint8Array.from(src.niches),
    parentIndex: Int16Array.from(src.parentIndex),
    mutatedGenes: Int8Array.from(src.mutatedGenes),
  };
  return {
    generation: src.generation,
    population,
    fitness: fitness.slice(),
    signature: populationSignature(population, fitness),
  };
}

/**
 * Проверка, что снимок и правда заморожен: подпись обязана совпасть с той, что снята при заморозке.
 *
 * Проверка не украшение. Подставленная вместо копии живая `GenerationResult.population` к моменту
 * использования уже переразмечена k-means следующего поколения — подпись разойдётся, и пара D214
 * упадёт с внятным сообщением вместо того, чтобы молча измерить не то.
 */
export function checkFrozen(frozen: FrozenGeneration): void {
  const now = populationSignature(frozen.population, frozen.fitness);
  if (now !== frozen.signature) {
    throw new Error(
      `checkFrozen: снимок поколения ${frozen.generation} изменился после заморозки ` +
        `(подпись ${frozen.signature} → ${now}) — контроль D214 обязан быть копией, а не ссылкой`,
    );
  }
}

/** Сиды забегов КАЛИБРОВКИ: на них подбиралась расстановка (D211). */
export function calibrationSeeds(count: number): number[] {
  return seedsOf(CALIBRATION_STREAM, count);
}

/** Сиды забегов КОНТРОЛЯ: в подборе расстановки они не участвовали (D211). */
export function controlSeeds(count: number): number[] {
  return seedsOf(CONTROL_STREAM, count);
}

/**
 * Сид забега номер `index` именованного набора — `streamSeed(HARNESS_SEED, name, index)` (§17.3).
 *
 * Чистая функция номера, а не очередное значение общего генератора: «заранее зафиксированные сиды»
 * D211 означают, что сид забега 17 можно назвать, не разыграв предыдущие шестнадцать, и что размер
 * набора его не меняет.
 */
export function harnessSeed(name: string, index: number): number {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError(`harnessSeed: номер забега ${index} — целое ≥ 0`);
  }
  return streamSeed(HARNESS_SEED, name, index);
}

/** Набор сидов именованного потока: `harnessSeed(name, i)`, `i = 0 … count−1`. */
function seedsOf(name: string, count: number): number[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`seedsOf: число сидов ${count} — целое ≥ 1`);
  }
  const seeds: number[] = [];
  for (let i = 0; i < count; i++) seeds.push(harnessSeed(name, i));
  return seeds;
}

/**
 * Утечка волны §18.2 — `leakedBiomass × 1000 / spawnedBiomass`, целочисленно (§17.2).
 *
 * Волна, не выпустившая никого, даёт ноль: делить нечего, и утечки при этом тоже нет. Больше 1000 ‰
 * величина не бывает: утёкшая биомасса — часть выпущенной, и всё, что вышло за 100 %, означает
 * подменённый делитель, а не тяжёлую волну.
 */
export function linePermille(leaked: number, spawned: number): number {
  if (spawned <= 0) return 0;
  const permille = Math.trunc((leaked * PERMILLE) / spawned);
  if (permille < 0 || permille > PERMILLE) {
    throw new RangeError(`linePermille: утечка ${permille} ‰ вне 0…${PERMILLE} ‰ при ${leaked} из ${spawned} (§18.2)`);
  }
  return permille;
}

/**
 * Стартовая популяция забега на ГОТОВОМ потоке — 16 копий дикого типа и 48 их потомков (§8.4).
 *
 * Поток параметром, а не сидом, ровно ради проверки столкновения потоков: тест строит ту же
 * популяцию на `stream(seed, 'evo', 1)` и требует, чтобы она отличалась от рабочей.
 */
export function initialLinePopulationOnStream(rng: Rng): Population {
  return initialPopulation(
    testContent,
    lineBudget(),
    generationLimits(testContent.tuning, FIRST_COMPLETED_WAVE, lineBudget()),
    rng,
  );
}

/**
 * Стартовая популяция забега: ограничения — те же, что у поколения 1 (потолок адаптации от
 * ЗАВЕРШЁННОЙ волны 1, предел стоимости от бюджета оценки целевой волны 2, D202).
 */
export function initialLinePopulation(seed: number): Population {
  return initialLinePopulationOnStream(stream(seed, 'evo', SEED_POPULATION_GENERATION));
}

/**
 * Один забег линии: двенадцать поколений полного конвейера против НЕИЗМЕННОЙ расстановки.
 *
 * Расстановка не меняется ни разу — ни башни, ни улучшения, ни приоритеты: это и есть «статичная
 * оборона» §17.9. Меняется только противник.
 *
 * **Что тратится на поколение.** Один `evaluate` (64 генома × `seedsPerGenome` сидов), один
 * `assignNiches`, один `select`, один `evolve`, один `composeWave` — всё внутри `stepGeneration`,
 * своих розыгрышей линия в конвейер не добавляет. Сверх конвейера линия гоняет измерительную волну
 * (канонический сид боевой волны §17.3) и, начиная со второго поколения, пару контрольных волн
 * (сиды `ctl-compose` и `ctl-sim`). Слот боевой волны свободен — оценка занимает `generation ≥ 1`, —
 * а потоки пары собственные, поэтому измерение не сдвигает ни одного розыгрыша поколения (D79).
 *
 * @param layout неизменная расстановка забега; свой экземпляр на забег
 * @param seed сид забега: корень всех его потоков
 * @param generations сколько поколений прогнать; в приёмке — `GENERATIONS`
 */
export function evolutionLine(layout: Layout, seed: number, generations: number = GENERATIONS): LineResult {
  const budget = lineBudget();
  // Память мягких мер идёт из результата шага в следующий вызов, как в автомате и в раннере ботов
  // (T-0.8.3, D264): с неизменным пустым входом меры никогда не включались бы, и приёмка дня 3 не видела
  // бы ни лишних генов малой ниши, ни иммигрантов на последних местах элиты.
  let diversity = emptyDiversity();

  let population: Population = initialLinePopulation(seed);
  let prevCentroids: Int32Array | null = null;
  let frozen: FrozenGeneration | null = null;
  const points: LinePoint[] = [];
  const transitions: Transition[] = [];

  for (let generation = 1; generation <= generations; generation++) {
    // Поколение `g` идёт после завершённой волны `g` и собирает волну `g + 1` (D202).
    const completedWave = generation;
    const targetWave = completedWave + 1;
    const result = stepGeneration(
      testContent,
      layout,
      protoArsenal(layout),
      population,
      prevCentroids,
      completedWave,
      budget,
      DIFFICULTY,
      evalBudgetFor(seed, targetWave, generation, population.size),
      stream(seed, 'evo', generation),
      seed,
      generation,
      diversity,
    );

    // Измеряется волна ЭТОГО поколения: `measureLeak` требует, чтобы `WaveSpec.wave` совпал с
    // `targetWave`. Спек предыдущего поколения сдвинул бы всю кривую на поколение молча.
    points.push({
      generation,
      wave: targetWave,
      leakPermille: measureLeak(layout, result.waveSpec, targetWave, battleWaveSeed(seed, targetWave)).permille,
    });

    if (frozen !== null) {
      transitions.push(transitionOf(layout, budget, seed, targetWave, result, frozen));
    }

    population = result.population;
    prevCentroids = result.centroids;
    diversity = result.diversity;
    // Снимок снимается ЗДЕСЬ, до следующего `stepGeneration`: дальше `assignNiches` переразметит
    // `result.population.niches` во всех 64 слотах (D214).
    frozen = freezeGeneration(result.population, result.fitness);
  }

  return { seed, points, transitions, meanDiffPermille: meanPaired(transitions) };
}

/**
 * Средняя ПАРНАЯ разница по переходам забега, промилле (D214).
 *
 * Именно парная: разность медиан двух веток — это непарное сравнение, в котором рост `B(w)` не
 * сокращается, а разброс вырастает вчетверо. Равенство `diff = adaptive − control` проверяется на
 * каждом переходе, чтобы «парность» не держалась на одном комментарии.
 */
export function meanPaired(transitions: readonly Transition[]): number {
  let sum = 0;
  for (const transition of transitions) {
    if (transition.diffPermille !== transition.adaptivePermille - transition.controlPermille) {
      throw new Error(
        `meanPaired: волна ${transition.wave}: разница ${transition.diffPermille} ‰ не равна ` +
          `${transition.adaptivePermille} − ${transition.controlPermille} — сравнение перестало быть парным (D214)`,
      );
    }
    sum += transition.diffPermille;
  }
  return transitions.length === 0 ? 0 : Math.trunc(sum / transitions.length);
}

/**
 * Сид измерительной волны — канонический сид боевой волны §17.3: `hash(seed, "sim", wave, 0, 0)`.
 *
 * Собственного потока у измерения нет намеренно: слот боевой волны в забеге свободен (оценка живёт
 * на `generation ≥ 1`), и утечка приёмки обязана быть утечкой той самой волны, которая в забеге и
 * бывает, а не волны, которой не бывает нигде.
 */
function battleWaveSeed(seed: number, wave: number): number {
  return streamSeed(seed, SIM_STREAM, wave, BATTLE_GENERATION, BATTLE_RUN);
}

/**
 * Бюджет оценки поколения: все 64 генома на штатном числе сидов `evolution.seedsPerGenome`.
 *
 * Ступень деградации не изображается: измеренного `msPerRun` у теста нет, и полная ступень — это
 * ровно то, что видит игрок на машине, которая тянет (§8.12).
 */
function evalBudgetFor(seed: number, targetWave: number, generation: number, size: number): EvalBudget {
  const seeds = evalSeeds(seed, targetWave, generation, testContent.tuning.evolution.seedsPerGenome);
  return { runs: size * seeds.length, seeds, only: 'all' };
}

/** Свидетель одного вызова `composeWave`: то, чем ветки пары обязаны совпадать (D214). */
interface ComposeWitness {
  /** Номер волны, под которую собран состав. */
  wave: number;
  /** Бюджет биомассы волны. */
  biomassBudget: number;
  /** Число ниш и амплитуда бюджета мутаций: доли §8.11 считаются по ним. */
  budget: number;
  /** Числовой сид потока композиции (§17.3): у обеих веток он один. */
  /** Подпись СОСТОЯНИЯ потока композиции перед вызовом — наблюдение, а не пересчёт сида. */
  composeState: number;
  /** Подпись числа розыгрышей ветки: закрывает класс «украденный розыгрыш», а не его позицию. */
  draws: number;
}

/** Свидетель одной симуляции: расстановка и сид, на которых ветка гонялась (D214). */
interface SimWitness {
  /** Подпись расстановки, снятая в точке симуляции. */
  layout: number;
  /** Сид волны. */
  seed: number;
}

/** Состав одной ветки пары вместе со свидетелем её входов. */
interface ComposeBranch {
  spec: WaveSpec;
  witness: ComposeWitness;
}

/** Утечка одной ветки пары вместе со свидетелем её входов. */
interface LeakBranch {
  permille: number;
  witness: SimWitness;
}

/**
 * Один переход контрольной пары (D214): элита текущего поколения против снимка предыдущего.
 *
 * Обе ветки собираются ЗАНОВО под одни и те же текущие бюджет, номер волны и расстановку, на одном
 * и том же сиде композиции и одном и том же сиде симуляции. Прежнее число существ не сохраняется:
 * сохранённое, оно сравнивало бы разные бюджеты, а не разные составы.
 *
 * «Одинаковые» здесь не обещание, а проверка: у каждой ветки снимается свидетель её входов, и пара
 * сверяется свидетелями. Без сверки подмена расстановки, бюджета или лишний розыгрыш в потоке одной
 * ветки делают приёмку ЗЕЛЕНЕЕ, а не краснее, — то есть проходят незамеченными.
 */
function transitionOf(
  layout: Layout,
  budget: MutationBudget,
  seed: number,
  targetWave: number,
  current: GenerationResult,
  frozen: FrozenGeneration,
): Transition {
  checkFrozen(frozen);
  if (frozen.generation !== current.population.generation - 1) {
    throw new Error(
      `transitionOf: снимок поколения ${frozen.generation} против текущего ` +
        `${current.population.generation} — контроль D214 это элита ПРЕДЫДУЩЕГО оценённого поколения`,
    );
  }

  const biomassBudget = biomassDiff(testContent.tuning, targetWave, DIFFICULTY);
  const simSeed = streamSeed(seed, CONTROL_SIM_STREAM, targetWave);

  const adaptive = composeBranch(current.population, current.fitness, targetWave, biomassBudget, budget, seed);
  const control = composeBranch(frozen.population, frozen.fitness, targetWave, biomassBudget, budget, seed);
  requireSameCompose(adaptive.witness, control.witness);

  const adaptiveLeak = measureLeak(layout, adaptive.spec, targetWave, simSeed);
  const controlLeak = measureLeak(layout, control.spec, targetWave, simSeed);
  requireSameSim(adaptiveLeak.witness, controlLeak.witness);

  return {
    wave: targetWave,
    biomassBudget,
    adaptivePermille: adaptiveLeak.permille,
    controlPermille: controlLeak.permille,
    diffPermille: adaptiveLeak.permille - controlLeak.permille,
  };
}

/**
 * Состав одной ветки пары на СВОЁМ экземпляре потока композиции с общим сидом.
 *
 * Именно новый экземпляр: обе ветки обязаны получить одинаковую последовательность розыгрышей,
 * иначе разница между ними мерила бы ещё и разные входы групп. Один экземпляр на пару отдал бы
 * второй ветке хвост последовательности, а не её начало.
 */
function composeBranch(
  population: Population,
  fitness: readonly Fitness[],
  targetWave: number,
  biomassBudget: number,
  budget: MutationBudget,
  seed: number,
): ComposeBranch {
  // Поток даётся ветке СВОЙ и нетронутым. Свидетель снимает его СОСТОЯНИЕ прямо перед вызовом, а
  // не пересчитывает сид тем же выражением: пересчёт — тавтология, он повторяет вход вызова вместо
  // того, чтобы его наблюдать, и молча пропускает ровно тот дефект, ради которого свидетель
  // заведён, — украденный у одной ветки розыгрыш. Отнятый `permille()` сдвигает `rng.s`, подписи
  // веток расходятся, и пара падает вместо того, чтобы позеленеть (D79, D214).
  const rng = stream(seed, CONTROL_COMPOSE_STREAM, targetWave);
  const before = fnv1a32Words(Int32Array.from((rng as Sfc32).s));

  // Счёт розыгрышей — вторая половина охраны, и без неё первая закрывает только ПОЗИЦИЮ дефекта.
  // Подпись состояния наблюдает поток в одной точке, а розыгрыш, украденный ПОСЛЕ неё, не виден
  // вовсе: между снимком и вызовом всегда можно вставить строку. Счёт закрывает класс — он не
  // зависит от того, где розыгрыш украден, потому что сверяется с инвариантом спеки.
  let intDraws = 0;
  let permilleDraws = 0;
  const counted: Rng = {
    int: (n: number): number => {
      intDraws++;
      return rng.int(n);
    },
    permille: (): number => {
      permilleDraws++;
      return rng.permille();
    },
    chance: (p: number): boolean => {
      permilleDraws++;
      return rng.chance(p);
    },
  };

  const spec = composeWave(testContent, population, fitness, [], targetWave, testBiome, biomassBudget, budget, counted);

  // Инвариант C5 (строка 6) и §8.6: вход группы разыгрывается ровно одним `permille()` на группу, и
  // больше `composeWave` из промилле не тянет. Лишний розыгрыш — хоть до вызова, хоть между снимком
  // и вызовом, хоть внутри — ломает равенство, и пара падает вместо того, чтобы позеленеть на
  // одиннадцати промилле парного эффекта (D79). У биома с одним входом розыгрышей нет вовсе,
  // поэтому сверка идёт только там, где входов хотя бы два.
  if (testBiome.spawns.length > 1 && permilleDraws !== spec.groups.length) {
    throw new Error(
      `пара D214, волна ${targetWave}: composeWave потратил ${permilleDraws} промилле на ` +
        `${spec.groups.length} групп — вход разыгрывается ровно один раз на группу (C5 строка 6, D79)`,
    );
  }

  // А это закрывает класс целиком, и без него счётчик выше ловит только половину. Счётчик считает
  // ВЫЗОВЫ через обёртку, поэтому розыгрыш, взятый у потока напрямую — мимо неё, — для него
  // невидим, хотя поток он продвигает. Сверка идёт по продвижению: `int`, `permille` и `chance`
  // тратят ровно одно слово (§17.3), значит состояние потока после вызова обязано совпасть с
  // состоянием эталона, прокрученного столько же раз. Не совпало — поток тронул кто-то помимо
  // `composeWave`, и где именно, уже неважно.
  const replay = stream(seed, CONTROL_COMPOSE_STREAM, targetWave) as Sfc32;
  for (let step = 0; step < intDraws + permilleDraws; step++) replay.next();
  const after = fnv1a32Words(Int32Array.from((rng as Sfc32).s));
  const expected = fnv1a32Words(Int32Array.from(replay.s));
  if (after !== expected) {
    throw new Error(
      `пара D214, волна ${targetWave}: поток композиции продвинут мимо ${intDraws + permilleDraws} ` +
        `розыгрышей composeWave (состояние ${after} против эталонного ${expected}) — у ветки отняли ` +
        'или добавили розыгрыш (D79)',
    );
  }

  return {
    spec,
    witness: {
      wave: targetWave,
      biomassBudget,
      budget: fnv1a32Words(Int32Array.of(budget.genes, budget.amplitudePermille, budget.nicheCount)),
      composeState: before,
      draws: fnv1a32Words(Int32Array.of(intDraws, permilleDraws)),
    },
  };
}

/** Обе ветки пары обязаны войти в `composeWave` с одинаковыми входами (D214). */
function requireSameCompose(adaptive: ComposeWitness, control: ComposeWitness): void {
  if (adaptive.wave !== control.wave) {
    throw new Error(`пара D214: волна ${adaptive.wave} против ${control.wave} — номер волны у веток один`);
  }
  if (adaptive.biomassBudget !== control.biomassBudget) {
    throw new Error(
      `пара D214, волна ${adaptive.wave}: бюджет ${adaptive.biomassBudget} против ${control.biomassBudget} — ` +
        'обе волны формируются под ОДИН текущий бюджет, иначе сравнивались бы разные бюджеты',
    );
  }
  if (adaptive.budget !== control.budget) {
    throw new Error(`пара D214, волна ${adaptive.wave}: разные бюджеты мутаций у веток`);
  }
  if (adaptive.composeState !== control.composeState) {
    throw new Error(
      `пара D214, волна ${adaptive.wave}: потоки композиции веток разошлись (${adaptive.composeState} и ` +
        `${control.composeState}) — у ветки отняли розыгрыш, пара перестала быть парой (D79)`,
    );
  }
}

/** Обе ветки пары обязаны гоняться на одной расстановке и одном сиде симуляции (D211, D214). */
function requireSameSim(adaptive: SimWitness, control: SimWitness): void {
  if (adaptive.layout !== control.layout) {
    throw new Error(
      `пара D214: расстановки веток различаются (подписи ${adaptive.layout} и ${control.layout}) — ` +
        'пара сравнивает составы, а не обороны',
    );
  }
  if (adaptive.seed !== control.seed) {
    throw new Error(`пара D214: сиды симуляции веток ${adaptive.seed} и ${control.seed} — сид у пары один`);
  }
}

/**
 * Утечка волны на заданном сиде: прогон целиком и формула §18.2, со свидетелем входов.
 *
 * `expectedWave` — не украшение: спек, собранный под другую волну, сдвинул бы всю кривую давления
 * на поколение, и ни один порог этого не заметил бы.
 */
function measureLeak(layout: Layout, spec: WaveSpec, expectedWave: number, seed: number): LeakBranch {
  if (spec.wave !== expectedWave) {
    throw new Error(`measureLeak: состав собран под волну ${spec.wave}, а измеряется волна ${expectedWave} (D202)`);
  }
  const result = simulateWave(testContent, layout, spec, seed);
  const permille = linePermille(result.leakedBiomass, result.spawnedBiomass);

  // Сверка с числом, которое ядро само записало в `WAVE_END`. Формула §18.2 — «биомасса к
  // биомассе», и подмена её долей ШТУК дошедших существ даёт похожую кривую, которая порог ≥300 ‰
  // проходит: без этой сверки числитель и знаменатель приёмки не закреплены ничем.
  const written = waveEndPermille(result.events);
  if (permille !== written) {
    throw new Error(
      `measureLeak: утечка волны ${spec.wave} посчитана как ${permille} ‰, а ядро записало ${written} ‰ — ` +
        '§18.2 считает утечку по биомассе (`leakedBiomass × 1000 / spawnedBiomass`)',
    );
  }

  return { permille, witness: { layout: layoutSignature(layout), seed } };
}

/**
 * Утечка из записи `WAVE_END` — ПОСЛЕДНЕЙ записи журнала волны (§17.5, D94).
 *
 * Последней, а не найденной перебором: журнал волны — это сотни тысяч записей, и линейный поиск по
 * каждой из полутора тысяч волн приёмки стоил бы больше самой симуляции. `simulateWave` пишет
 * `WAVE_END` после цикла и после хэша, и ничего после неё не пишет; запись, вытесненная
 * переполнением журнала, тоже будет замечена — последней окажется чужая.
 */
function waveEndPermille(events: Int32Array): number {
  const at = events.length - EVENT_STRIDE;
  if (at < 0 || events[at + 1] !== EventType.WAVE_END) {
    throw new Error('waveEndPermille: последняя запись журнала волны — не WAVE_END (§17.5)');
  }
  return events[at + 4];
}

/**
 * Медиана выборки — нижняя из двух средних при чётной длине.
 *
 * Соглашение записано и закреплено тестом: верхняя из двух средних даёт другое число приёмки (777 ‰
 * против 793 ‰ на кривой дня 3), а `sim-cli` держит своё соглашение — среднее двух средних, — и
 * молчаливое расхождение всплыло бы при сведении чисел дня 8.
 *
 * Сортировка со вторичным ключом (§17.2): сравниваются пары «значение, индекс», поэтому порядок
 * равных значений задан входом, а не реализацией `sort`, и сравнение числовое, а не строковое.
 */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new RangeError('median: пустая выборка');
  const sorted = sortWithIndex(values);
  return sorted[Math.trunc((sorted.length - 1) / 2)];
}

/** Разброс выборки как пара «минимум, максимум» — вторая величина рядом с медианой (D211). */
export function spread(values: readonly number[]): { min: number; max: number } {
  if (values.length === 0) throw new RangeError('spread: пустая выборка');
  let min = values[0];
  let max = values[0];
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { min, max };
}

/** Сколько значений выборки СТРОГО больше нуля: ноль — это «эффекта нет», а не улучшение. */
export function positiveCount(values: readonly number[]): number {
  let count = 0;
  for (const value of values) if (value > 0) count++;
  return count;
}

/** Копия выборки по возрастанию; ничья решается индексом входа (§17.2). */
function sortWithIndex(values: readonly number[]): number[] {
  const pairs: { value: number; index: number }[] = [];
  for (let i = 0; i < values.length; i++) pairs.push({ value: values[i], index: i });
  pairs.sort((a, b) => (a.value !== b.value ? a.value - b.value : a.index - b.index));
  return pairs.map((pair) => pair.value);
}
