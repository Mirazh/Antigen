/**
 * T-0.6.3 · генераторная форма шага поколения (D265, GDD §8.2, §17.7).
 *
 * **Зачем форма вообще заводится.** Срез без Worker обязан уступать поток каждые
 * `worker.stepBudgetMs` мс, а уступать в конвейере поколения было нечему: единственная точка входа
 * `stepGeneration` звала блокирующую `evaluate`, и единственным генератором ядра был `evaluateIter`,
 * который порядок шагов §8.2 не держит. Переписать порядок шагов в `apps/game` запрещено — шаги 2 и
 * 5 идут по ОДНОМУ потоку `rng.evo`, и вынос порядка из ядра сдвинул бы хэш, — поэтому генераторную
 * форму получает сам конвейер (D265).
 *
 * **Что здесь проверяется и почему именно так.**
 *
 * 1. **Побитовое равенство двух форм** — критерий карточки и единственная защита от того, что
 *    генератор окажется вторым конвейером. Сравниваются не «результаты похожи», а каждое слово
 *    каждого буфера: геномы, разметка ниш, журнал происхождения, приспособленность со всей
 *    телеметрией, элита, центроиды, карты и состав целевой волны. Форма сравнения — и поимённая
 *    (`toEqual` по всему результату), и словесная (FNV-хэш по всем словам буферов): первая называет
 *    разошедшееся поле, вторая держит обещание «побитово» там, где полей у результата прибавится.
 * 2. **Генератор уступает ровно между прогонами оценки** (D265, «Грабли» карточки): уступок ровно
 *    столько, сколько прогонов в бюджете (D208: `runs = геномы × сиды`), пара «сделано / всего»
 *    растёт по одному и кончается на `total`. Без этой проверки генератор, уступающий раз в слот
 *    или раз в поколение, прошёл бы первую проверку зелёным — результат-то тот же, — а срез
 *    главного потока стал бы длиной в четверть поколения.
 * 3. **Блокирующая форма осталась блокирующей и проверяет вход при вызове.** `stepGeneration` —
 *    тонкая обёртка, и обёртка, отдавшая наружу генератор или отложившая проверки до первого
 *    `next()`, сменила бы подпись молча: `expect(() => …).toThrow()` у вызывающих перестал бы
 *    ловить что-либо вовсе.
 *
 * Режим детерминизма §17.2 действует и на тест: запрещённых функций нет, эталоны — числа и
 * значения, посчитанные тем же ядром, а не арифметикой теста.
 */
import { describe, expect, it } from 'vitest';

// Через бочку, а не по путям модулей: `stepGenerationIter` зовёт диспетчер Worker (T-0.6.2), то
// есть `apps/game`, и пропавшая строка реэкспорта всплыла бы уже за границей дня.
import type { DiversityState, EvalBudget, GenerationResult, MutationBudget, Population } from '../src/index';
import {
  GENE_COUNT,
  NICHE_FEATURE_COUNT,
  budgetFromTuning,
  emptyDiversity,
  evalSeeds,
  fnv1a32Words,
  generationLimits,
  initialPopulation,
  stepGeneration,
  stepGenerationIter,
  stream,
} from '../src/index';

import { protoArsenal } from './fixtures/explain-input';
import { testBiome, testContent, testLayout } from './fixtures/wave';

/** Сид забега теста: любое целое, лишь бы одно на файл — от него считаются оценочные сиды. */
const MASTER_SEED = 20260921;

/** Завершённая волна конвейера (D202); целевая — следующая за ней. */
const COMPLETED_WAVE = 1;

/** Целевая волна оценки `w + 1` (§8.6, D202). */
const TARGET_WAVE = COMPLETED_WAVE + 1;

/** Номер поколения: шаги поколения нумеруются с единицы (D218). */
const GENERATION = 1;

/** Номер потока `rng.evo` стартовой популяции — ноль (D218): её не породил ни один шаг. */
const SEED_GENERATION = 0;

/** Сложность прототипа (D213): скрытого умолчания внутри ядра нет, её называет вызывающий. */
const DIFFICULTY = 'outbreak';

/**
 * Сидов оценки в тесте два, а не один.
 *
 * При одном сиде число прогонов совпадает с числом геномов, и счётчик уступок перестаёт быть
 * наблюдаемым: генератор, уступающий раз в СЛОТ, а не раз в ПРОГОН, дал бы ровно то же число.
 */
const TEST_SEEDS = 2;

/** Имя потока эволюции (§17.3): `rng.evo` = `stream(masterSeed, 'evo', generation)`. */
const EVO_STREAM = 'evo';

/**
 * Замороженные гены прототипа: всё, что не открыто фазой контента, плюс запертое биомом (§7.7).
 *
 * Собирается из данных, а не списком индексов: незапертый ген фазы 2 доезжает мутацией до оценки, и
 * `evaluate` отвергает смешанную группу — то есть бюджет, собранный мимо фазы контента, роняет
 * поколение целиком.
 */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (testContent.genes[i].phase > 0 || testBiome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций прототипа — сложность передаётся явно (D213). */
function testBudget(): MutationBudget {
  return budgetFromTuning(testContent.tuning, DIFFICULTY, protoLockedGenes());
}

/** Бюджет оценки: инвариант D208 считается здесь же, а не пишется числом. */
function testEvalBudget(pop: Population): EvalBudget {
  const seeds = evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, TEST_SEEDS);
  return { runs: pop.size * seeds.length, seeds, only: 'all' };
}

/**
 * Стартовая популяция забега на потоке `rng.evo` с номером ноль (D218).
 *
 * Новая на каждый вызов, и это не вкус: шаг 2 конвейера пишет разметку ниш прямо в неё, поэтому
 * вторая форма обязана получить свой экземпляр — иначе сравнивались бы два прохода по одной и той
 * же переписанной популяции.
 */
function testPopulation(): Population {
  const budget = testBudget();
  return initialPopulation(
    testContent,
    budget,
    generationLimits(testContent.tuning, COMPLETED_WAVE, budget),
    stream(MASTER_SEED, EVO_STREAM, SEED_GENERATION),
  );
}

/**
 * Память мягкого давления забега: состояние, ОТЛИЧНОЕ от пустого (§8.10, D264).
 *
 * Пустое состояние в фикстуре неотличимо от потерянного: телами мер `diversity` сегодня не читается
 * (T-0.8.3), и наружу конвейер отдаёт то, что получил, — а обёртка, подставившая вместо аргумента
 * свежий `emptyDiversity()`, дала бы при пустом входе тот же результат. Числа здесь — теста, а не
 * игры: важно лишь то, что каждое поле отличается от нуля и «выключено».
 */
function carriedDiversity(): DiversityState {
  return { belowThresholdGenerations: 2, softPressure: true, degenerateGenerations: 1, armedFromGeneration: 6 };
}

/**
 * Центроиды прошлого поколения — вход стабильных id ниш (D209), посчитанный настоящим шагом.
 *
 * `null` в фикстуре был бы тем же, чем пустая `diversity`: аргумент, потеря которого не наблюдаема.
 * Обёртка из тринадцати параметров ломается прежде всего пробросом, а подставленный вместо
 * `prevCentroids` литерал `null` убивает стабильность id ниш у ВСЕХ блокирующих вызывающих молча —
 * и сравнение двух форм, одинаково слепых к потерянному аргументу, остаётся зелёным.
 *
 * **Строки переставлены в обратном порядке, и это ГЛАВНОЕ в фикстуре.** Центроиды, снятые с того же
 * поколения, ложатся id в id: разметочный прогон кластеризует ту же популяцию тем же потоком, и
 * сопоставление §8.9 выдаёт тождественную перестановку — ровно ту же нумерацию, что и `prevCentroids
 * = null` на первом поколении. То есть честно посчитанного входа мало: потеря аргумента осталась бы
 * ненаблюдаемой. Перевёрнутый порядок строк делает сопоставление настоящей перестановкой — ниша,
 * бывшая нулевой, становится последней, — и подстановка `null` немедленно расходится и разметкой
 * `niches`, и порядком центроидов.
 *
 * Считается один раз и отдаётся копией: разметка ниш читает этот массив, и общий экземпляр связал бы
 * две формы одним буфером. Бюджет разметочного прогона — один сид: длина центроидов задана числом
 * ниш и признаков (§8.9), от числа сидов она не зависит, а поколение считается вдвое короче.
 */
let markedCentroids: Int32Array | null = null;
function seedCentroids(): Int32Array {
  if (markedCentroids === null) {
    const pop = testPopulation();
    const seeds = evalSeeds(MASTER_SEED, TARGET_WAVE, GENERATION, 1);
    const fresh = stepGeneration(
      testContent,
      testLayout(),
      protoArsenal(testLayout()),
      pop,
      null,
      COMPLETED_WAVE,
      testBudget(),
      DIFFICULTY,
      { runs: pop.size * seeds.length, seeds, only: 'all' },
      stream(MASTER_SEED, EVO_STREAM, GENERATION),
      MASTER_SEED,
      GENERATION,
      emptyDiversity(),
    ).centroids;
    const k = testBudget().nicheCount;
    const flipped = new Int32Array(fresh.length);
    for (let row = 0; row < k; row++) {
      flipped.set(
        fresh.subarray(row * NICHE_FEATURE_COUNT, (row + 1) * NICHE_FEATURE_COUNT),
        (k - 1 - row) * NICHE_FEATURE_COUNT,
      );
    }
    markedCentroids = flipped;
  }
  return markedCentroids.slice();
}

/**
 * Аргументы конвейера одним списком: обе формы обязаны получить их поле в поле.
 *
 * Тип списка взят у блокирующей формы (`Parameters<typeof stepGeneration>`), а раскрывается он ниже
 * в вызов ОБЕИХ форм — то есть «те же аргументы, что у `stepGeneration`» из контракта карточки
 * держится компилятором, а не обещанием: разойдись подписи хоть одним параметром, файл не соберётся.
 *
 * Ни одного значения «по умолчанию» в списке нет намеренно: `null` у центроидов и пустая
 * `diversity` — ровно те аргументы, потерю которых сравнение двух форм не заметило бы.
 */
function pipelineArgs(pop: Population): Parameters<typeof stepGeneration> {
  return [
    testContent,
    testLayout(),
    protoArsenal(testLayout()),
    pop,
    seedCentroids(),
    COMPLETED_WAVE,
    testBudget(),
    DIFFICULTY,
    testEvalBudget(pop),
    stream(MASTER_SEED, EVO_STREAM, GENERATION),
    MASTER_SEED,
    GENERATION,
    carriedDiversity(),
  ];
}

/**
 * Все слова итога поколения подряд — вход хэша «побитово».
 *
 * Строки карт и состава волны сюда не идут: их держит поимённое сравнение `toEqual`. Задача этой
 * свёртки другая — одним числом закрыть ВСЕ буферы сразу, включая те поля, которые конвейеру
 * допишут завтра: забытое в поимённом списке поле хэш поймает, если оно числовое, а забытый буфер —
 * всегда.
 */
function resultWords(result: GenerationResult): Int32Array {
  const words: number[] = [];
  const push = (values: ArrayLike<number>): void => {
    for (let i = 0; i < values.length; i++) words.push(values[i]);
  };
  push(result.population.genomes);
  push(result.population.niches);
  push(result.population.parentIndex);
  push(result.population.mutatedGenes);
  words.push(result.population.size, result.population.eliteCount, result.population.generation);
  push(result.elite);
  push(result.centroids);
  for (const fitness of result.fitness) {
    words.push(
      fitness.value,
      fitness.coreDamage,
      fitness.progress,
      fitness.lifetime,
      fitness.absorbed,
      fitness.penalty,
    );
    push(fitness.telemetry.deathsByTower);
    push(fitness.telemetry.leakByRoute);
    push(fitness.telemetry.damageByTower);
    push(fitness.telemetry.hitsByTower);
    words.push(fitness.telemetry.count, fitness.telemetry.damageTaken, fitness.telemetry.sumActiveTicks);
  }
  words.push(result.waveSpec.wave, result.waveSpec.biomassBudget, result.waveSpec.groups.length);
  for (const group of result.waveSpec.groups) {
    words.push(group.count, group.spawnIndex, group.delayTicks);
    push(group.genome);
  }
  return Int32Array.from(words);
}

describe('T-0.6.3 · генераторная форма шага поколения', () => {
  it('Генератор и блокирующая форма дают побитово одинаковый результат', () => {
    const blocking = stepGeneration(...pipelineArgs(testPopulation()));

    const iterator = stepGenerationIter(...pipelineArgs(testPopulation()));
    let step = iterator.next();
    let yields = 0;
    while (step.done !== true) {
      yields++;
      step = iterator.next();
    }
    const sliced = step.value;

    // Сравнение не вхолостую: формы шли по своим популяциям и отдали разные объекты, а генератор
    // действительно уступал — иначе «побитово одинаково» держалось бы на том, что сравнивают одно и
    // то же значение с самим собой.
    expect(sliced).not.toBe(blocking);
    expect(sliced.population).not.toBe(blocking.population);
    expect(yields).toBeGreaterThan(0);

    // Поимённо: несовпадение называет поле.
    expect(sliced.population).toEqual(blocking.population);
    expect(sliced.fitness).toEqual(blocking.fitness);
    expect(sliced.elite).toEqual(blocking.elite);
    expect(sliced.centroids).toEqual(blocking.centroids);
    expect(sliced.cards).toEqual(blocking.cards);
    expect(sliced.waveSpec).toEqual(blocking.waveSpec);
    expect(sliced.diversity).toEqual(blocking.diversity);

    // Словом: все буферы поколения одним хэшем (§17.4 — та же свёртка, что у хэша состояния).
    const words = resultWords(blocking);
    expect(words.length).toBeGreaterThan(0);
    expect(fnv1a32Words(resultWords(sliced))).toBe(fnv1a32Words(words));
  });

  it('Генератор уступает между прогонами оценки и считает их до одного', () => {
    const pop = testPopulation();
    const budget = testEvalBudget(pop);
    const iterator = stepGenerationIter(...pipelineArgs(pop));

    let yields = 0;
    let step = iterator.next();
    while (step.done !== true) {
      yields++;
      // Пара «сделано / всего» — ровно та, что везёт сообщение `progress` (§17.7, D265): «всего» не
      // меняется от уступки к уступке, «сделано» растёт по одному и не забегает вперёд.
      expect(step.value.total).toBe(budget.runs);
      expect(step.value.done).toBe(yields);
      step = iterator.next();
    }

    // Уступок ровно столько, сколько прогонов: D208 объявляет `runs = число геномов × число сидов`,
    // и уступка раз в слот дала бы вчетверо меньше при том же результате.
    expect(yields).toBe(budget.runs);
    expect(budget.runs).toBe(pop.size * TEST_SEEDS);
  });

  it('Блокирующая форма проверяет вход при вызове, а не при первом шаге', () => {
    const pop = testPopulation();
    const args = pipelineArgs(pop);
    // Номер поколения не совпадает с `pop.generation` — отказ C6. У обёртки он обязан прилететь из
    // самого вызова: отданный наружу генератор отложил бы его до первого `next()`, и `toThrow` у
    // всех вызывающих ядра замолчал бы разом.
    args[11] = GENERATION + 1;
    expect(() => stepGeneration(...args)).toThrow(/поколение/i);

    // У генератора та же проверка стоит в теле — то есть срабатывает на первом `next()`, как и у
    // `evaluateIter`: вызывающему циклу среза важно лишь то, что до первого прогона дело не дойдёт.
    const iterator = stepGenerationIter(...args);
    expect(() => iterator.next()).toThrow(/поколение/i);
  });
});
