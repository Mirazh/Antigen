/**
 * T-0.6.3 · Fallback без Worker: срезы по 4 мс (GDD §17.7, канон C13, R14, D201, D265).
 *
 * Среда без `Worker` обязана давать тот же забег, а не белый экран: тот же диспетчер крутится в
 * главном потоке срезами по `tuning.worker.stepBudgetMs`, уступая между прогонами оценки, и
 * приоритет у `stepWave`.
 *
 * **Что здесь проверяется и почему именно так.**
 *
 * 1. **Срез уступает, а волна идёт вперёд** — критерий карточки. Проверяется не временем, а
 *    ПОРЯДКОМ: пока поколение не досчитано, шаги волны получают ответ, и на ожидание ответа
 *    приходится не больше одного среза. Блокирующий диспетчер красит этот тест немедленно — он
 *    досчитывает поколение целиком внутри одной задачи, и первый же шаг волны отвечается уже после
 *    `evolved`. Срезы считаются оборотами очереди задач (`turnsUntil`), а не сообщениями
 *    `progress`: частота отчёта — свойство протокола (каждые 16 прогонов, §17.7), одинаковое у
 *    обоих режимов, и считать им срезы значило бы мерить линейкой, которая к срезам не привязана.
 * 2. **Срезы не меняют поколение.** Побитовое равенство обеих форм держит тест ядра
 *    (`generation-iter.test.ts`), а здесь закрывается путь целиком — «сообщение `evolve` за
 *    срезами» против прямого вызова ядра: диспетчер, потерявший поток `rng.evo` или номер
 *    поколения, дал бы другую популяцию при том же сиде, молча.
 * 3. **Бюджет среза читается из контента, а не стоит литералом.** Проверяется контрастом: контент,
 *    у которого бюджет среза больше целого поколения, обязан доиграть поколение ОДНИМ срезом — и
 *    тогда порядок ответов переворачивается. Литерал `4` в коде этот контраст не переживёт.
 * 4. **Выбор реализации.** `isWorkerAvailable()` отвечает по наличию глобала — единственное, что
 *    можно спросить у среды до создания Worker, а `createCoreClients()` делает по нему выбор один
 *    раз и отдаёт его полем `mode` вместе с парой клиентов.
 * 5. **Срез наполняется работой.** Уступки мало: часы, заведённые ОДИН раз на всё поколение, дают
 *    честный первый срез и по одному прогону во всех следующих — и уступает такая сборка исправно.
 *    Ловится счётом оборотов очереди: на калиброванном бюджете поколение обязано уложиться в
 *    единицы срезов, а сборка с одним прогоном на срез тратит их столько, сколько в ступени
 *    прогонов.
 * 6. **Транспорт настоящий.** Прямая связка по ссылке вместо `MessageChannel` прошла бы всё
 *    вышеперечисленное: она «работает». Отличие от Worker-а всплыло бы на первом расхождении
 *    реплея, поэтому проверяется не работоспособность, а ПЕРЕНОС: буферы популяции и вернувшийся
 *    буфер журнала обязаны отсоединиться у отправителя.
 * 7. **Клиентов в паре два.** Один клиент под обоими именами тоже зелен везде выше — и роняет
 *    считающееся поколение первым же `abort` по волне, то есть ровно то допущение §8.12, ради
 *    которого экземпляров два.
 * 8. **Срезами крутятся ОБА клиента пары.** Режим — свойство среды, а не роли: поколение однажды
 *    уедет и в `sim` (ступень деградации T-1.17, лаборатория T-0.10.6, ошибка автомата в выборе
 *    клиента), и диспетчер без срезов заморозит главный поток на всё поколение — тот самый белый
 *    экран R14, ради которого карточка заведена. Все прочие тесты файла шлют `evolve` только в
 *    `evo` и пару, собранную вполовину, не замечают.
 * 9. **Сбой посреди срезов приходит сообщением `error`.** Отказ конвейера в отложенном срезе
 *    приходит ВНЕ разбора сообщения, мимо `try` в `handle`: без своей ветки он стал бы
 *    необработанным отказом задачи, а промись `evolve()` — вечным ожиданием, которого §17.7 не
 *    знает. Вход ломается не на первом прогоне намеренно: первый срез идёт синхронно внутри
 *    `handle`, и сбой на нём поймал бы разбор сообщения.
 *
 * Настоящего `Worker` под jsdom не существует вовсе (глобала нет), и это не помеха: fallback его и
 * не трогает. Транспорт — `MessageChannel`, как объявляет C13; перенос буферов через него работает
 * по-настоящему.
 *
 * **Ловушка среды, найденная измерением.** Сообщения портов в Node и jsdom обходят таймеры:
 * `port.postMessage` доставляется раньше `setTimeout(0)`, а порт, пересылающий сам себе, не отдаёт
 * очередь таймерам вовсе — двадцать срезов подряд прошли до первого `setTimeout(0)`. Поэтому
 * планировщик срезов стоит на таймере (C13 называет обе формы), и приоритет `stepWave` из §17.7
 * получается не обещанием, а устройством очереди.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type {
  Arsenal,
  BiomeJson,
  DiversityState,
  GeneJson,
  GenerationResult,
  MutationBudget,
  Population,
  RawContentFiles,
  TowerJson,
  TuningJson,
  WaveSpec,
} from '@antigen/core';
import {
  GENE_COUNT,
  biomass,
  budgetFromTuning,
  emptyDiversity,
  evalSeeds,
  generationLimits,
  initialPopulation,
  loadContent,
  protoLayout,
  stepGeneration,
  stream,
  wildTypeWave,
} from '@antigen/core';
import { describe, expect, it } from 'vitest';

import type { CoreClient, EvolveRequest } from '../src/worker/client';
import { createCoreClients, createFallbackClients, isWorkerAvailable } from '../src/worker/fallback';

const raw: RawContentFiles = {
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};
const content = loadContent(raw);

/** Биом прототипа (C2): единственный биом фазы 0. */
const biome = content.biomes['biome:bloodstream'];

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в тестах ядра и дня 5. */
const SEED = 305419896;

/** Завершённая волна конвейера: целевая — следующая за ней (D202). */
const COMPLETED_WAVE = 1;

/** Номер поколения: шаги поколения нумеруются с единицы (D218). */
const GENERATION = 1;

/** Номер потока `rng.evo` стартовой популяции — ноль (D218). */
const START_GENERATION_STREAM = 0;

/** Сложность прототипа (D213): скрытого умолчания внутри ядра нет. */
const DIFFICULTY = 'outbreak';

/** Имя потока эволюции (§17.3): `rng.evo` = `stream(masterSeed, 'evo', generation)`. */
const EVO_STREAM = 'evo';

/** Сидов оценки в тесте: два вместо четырёх — поколение вдвое короче, а срезам разницы нет. */
const TEST_SEEDS = 2;

/**
 * Шагов волны, которые тест делает при считающейся эволюции.
 *
 * Дюжина, а не полдюжины: ход оценки виден только по сообщению `progress`, а оно приходит каждые 16
 * прогонов (§17.7). На шаг приходится около двух оборотов очереди, то есть около двух срезов, и
 * даже в самой медленной среде — один прогон на срез — за дюжину шагов ступень уходит дальше
 * первого отчёта. С полудюжиной проверка «эволюция двигалась между шагами» покраснела бы на
 * исправной сборке, просто не дождавшись второго сообщения.
 */
const WAVE_STEPS = 12;

/**
 * Сколько шагов обязаны быть отвечены ПРИ НЕДОСЧИТАННОМ поколении.
 *
 * Не все двенадцать, и это не поблажка: на машине, где прогон оценки вчетверо быстрее, поколение из
 * 128 прогонов кончится раньше последнего шага, и требование «все в полёте» покраснело бы на
 * исправной сборке. Трёх довольно: блокирующий диспетчер не отвечает НИ ОДНОГО.
 */
const MIN_STEPS_IN_FLIGHT = 3;

/**
 * Потолок ожидания шага волны в срезах — «не простаивает дольше одного среза» (§17.7).
 *
 * Работы шаг ждёт один срез: начатый срез не рвётся посреди прогона — прогон оценки это симуляция
 * волны целиком, и тик не делится («Грабли» T-0.6.3). Двойка стоит не поблажкой, а ценой
 * наблюдения, и вот какой: ответ на шаг едет СООБЩЕНИЕМ, а созревший таймер следующего среза
 * очередь вправе взять раньше его доставки. Измерено на исправной сборке: ожидание равно одному
 * обороту очереди, изредка двум. Порядок величины при этом другой у обеих бед, от которых тест
 * сторожит: блокирующий диспетчер ждёт ВСЁ поколение — это полсотни срезов на фикстуре из 128
 * прогонов, — а срез, растянутый до поколения, кончает эволюцию раньше третьего шага и роняет
 * проверку `MIN_STEPS_IN_FLIGHT`.
 */
const MAX_SLICES_WAITED = 2;

/**
 * Оборотов задач на то, чтобы очередь улеглась после `abort`.
 *
 * Сотня, а не пара: поколение фикстуры — это полсотни срезов, и счётчик, сверенный после пяти
 * оборотов, показал бы «срезы кончились» у любой сборки, просто потому что их ещё много впереди.
 */
const SETTLE_TURNS = 100;

/** Сколько оборотов задач ждать доставки, прежде чем считать, что её не будет. */
const DELIVERY_TURNS = 400;

/** Бюджет среза, которого хватает на поколение целиком: контраст для проверки «читается из контента». */
const WHOLE_GENERATION_BUDGET_MS = 1000000;

/**
 * На сколько срезов калиброванный бюджет обязан разложить поколение.
 *
 * Бюджет наполнения считается ДОЛЕЙ измеренного поколения, а не ставится числом миллисекунд: на
 * вдвое более быстрой машине константа вместила бы поколение целиком, и наполнять срез стало бы
 * нечем, а на вдвое более медленной — свелась бы к одному прогону на срез и покрасила исправную
 * сборку. Восьмая часть поколения — это полтора десятка прогонов на срез, то есть запас в порядок
 * величины до единицы, которой отвечает сборка с испорченными часами.
 */
const CALIBRATION_SLICES = 8;

/**
 * Сколько срезов обязано получиться на калиброванном бюджете.
 *
 * Не восемь: калибровка меряет ОДНО поколение, а второе идёт по каналу и с уступками, и разброс
 * между ними законен. Три довольно — одним срезом (контраст соседнего теста) наполнение
 * неотличимо от часов, заведённых один раз.
 */
const MIN_CALIBRATED_SLICES = 3;

/**
 * Сколько срезов обязано уйти на поколение у КАЖДОГО клиента пары на бюджете из контента.
 *
 * Диспетчер без срезов кончает поколение в той же задаче, где пришло сообщение, — за один оборот
 * очереди; сборка со срезами по 4 мс тратит на фикстуру из 128 прогонов их десятки. Тройка стоит
 * между этими числами с запасом в порядок величины.
 */
const MIN_SLICES_PER_GENERATION = 3;

/**
 * Во сколько раз срезов обязано быть меньше, чем прогонов в ступени.
 *
 * Двойка, а не точное число срезов: сколько прогонов ляжет в бюджет, решают часы машины, и
 * калиброванный бюджет держит это число около `CALIBRATION_SLICES`. Проверяется другое — что срез
 * НЕ выродился в один прогон: такая сборка тратит оборот очереди на каждый прогон ступени.
 */
const SLICES_TO_RUNS_MARGIN = 2;

/** Оборот очереди задач: доставка сообщения — задача, а не оборот микроочереди. */
async function turn(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/**
 * Дождаться события, ограничив ожидание сверху: не дождавшись, тест обязан упасть на своём
 * утверждении с внятным текстом, а не висеть до таймаута прогона.
 */
async function delivered(what: () => boolean): Promise<void> {
  for (let left = DELIVERY_TURNS; left > 0 && !what(); left--) await turn();
}

/**
 * Сколько оборотов очереди задач прошло, пока не случилось `settled()`, — счётчик СРЕЗОВ.
 *
 * Планировщик fallback заводит следующий срез `setTimeout(0)`, ожидающий заводит такой же, и
 * созревают они по очереди: между двумя оборотами теста проходит ровно один срез. Поэтому оборот
 * очереди — и есть наблюдаемая единица среза, а сообщение `progress` ею быть перестало: его
 * частота объявлена протоколом (каждые 16 прогонов, §17.7) и у блокирующего диспетчера ровно та
 * же. Ожидание ограничено сверху тем же `DELIVERY_TURNS`: не дождавшись, тест обязан упасть на
 * своём утверждении, а не висеть.
 */
async function turnsUntil(settled: () => boolean): Promise<number> {
  let turns = 0;
  while (!settled() && turns < DELIVERY_TURNS) {
    await turn();
    turns++;
  }
  return turns;
}

/**
 * Волна 1 дикого типа на своём бюджете `B(1)` — состав считают функции ядра, а не этот файл
 * (§18.5). Новая на каждый вызов: `WaveSpec` уезжает копией.
 */
function testSpec(): WaveSpec {
  return wildTypeWave(content, biome, biomass(content.tuning, COMPLETED_WAVE), stream(SEED, 'compose', COMPLETED_WAVE));
}

/** Замороженные гены прототипа: фаза контента плюс заперты биомом (§7.7). */
function protoLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    if (content.genes[i].phase > 0 || biome.lockedGenes[i] === 1) locked[i] = 1;
  }
  return locked;
}

/** Бюджет мутаций прототипа: сложность передаётся явно (D213). */
function testBudget(): MutationBudget {
  return budgetFromTuning(content.tuning, DIFFICULTY, protoLockedGenes());
}

/** Арсенал прототипа (D262): открыты четыре башни §6.2, поставлены типы из расстановки. */
function testArsenal(): Arsenal {
  const layout = protoLayout(content, biome);
  return { unlocked: layout.towers.map((t) => t.type), placed: layout.towers.map((t) => t.type) };
}

/** Стартовая популяция забега: поток `rng.evo` с номером ноль (D218). */
function testPopulation(): Population {
  const budget = testBudget();
  return initialPopulation(
    content,
    budget,
    generationLimits(content.tuning, COMPLETED_WAVE, budget),
    stream(SEED, EVO_STREAM, START_GENERATION_STREAM),
  );
}

/** Вход конвейера поколения целиком (D264): поле в поле, как его собирает автомат забега. */
function testRequest(population: Population): EvolveRequest {
  return {
    layout: protoLayout(content, biome),
    arsenal: testArsenal(),
    population,
    prevCentroids: null,
    wave: COMPLETED_WAVE,
    budget: testBudget(),
    difficulty: DIFFICULTY,
    evalBudget: {
      runs: population.size * TEST_SEEDS,
      seeds: evalSeeds(SEED, COMPLETED_WAVE + 1, GENERATION, TEST_SEEDS),
      only: 'all',
    },
    masterSeed: SEED,
    generation: GENERATION,
    diversity: emptyDiversity(),
    deadlineMs: content.tuning.worker.deadlineMs,
  };
}

/**
 * Тот же шаг поколения прямым вызовом ядра — эталон для всего, что приезжает из-за канала.
 *
 * Поток `rng.evo` выводится здесь по формуле §17.3, а не берётся из сообщения: по проводу он не
 * едет никогда (D264).
 */
function stepGenerationDirect(population: Population): GenerationResult {
  return stepGeneration(
    content,
    protoLayout(content, biome),
    testArsenal(),
    population,
    null,
    COMPLETED_WAVE,
    testBudget(),
    DIFFICULTY,
    {
      runs: population.size * TEST_SEEDS,
      seeds: evalSeeds(SEED, COMPLETED_WAVE + 1, GENERATION, TEST_SEEDS),
      only: 'all',
    },
    stream(SEED, EVO_STREAM, GENERATION),
    SEED,
    GENERATION,
    emptyDiversity(),
  );
}

/** Два клиента главного потока с уже отданным контентом — так их заводит запуск игры. */
function fallbackWith(files: RawContentFiles): { evo: CoreClient; sim: CoreClient } {
  const clients = createFallbackClients();
  const hash = loadContent(files).contentHash;
  clients.evo.init(files, hash);
  clients.sim.init(files, hash);
  return clients;
}

/**
 * Бросить недоигранную волну, не оставив висящего отказа.
 *
 * `abort` роняет промись `finish()` (§17.7: тишина хуже отказа), а её в этих тестах никто не ждёт —
 * необработанный отказ попал бы в прогон чужой ошибкой и мог бы покрасить соседний файл.
 */
async function dropWave(sim: CoreClient): Promise<void> {
  const abandoned = sim.finish().catch(() => undefined);
  sim.abort();
  await abandoned;
}

/** Контент с другим бюджетом среза: единственная правка — ручка `worker.stepBudgetMs` (D201). */
function withStepBudget(ms: number): RawContentFiles {
  const tuning = raw.tuning as unknown as { worker: { deadlineMs: number; stepBudgetMs: number } };
  return { ...raw, tuning: { ...tuning, worker: { ...tuning.worker, stepBudgetMs: ms } } as unknown as TuningJson };
}

describe('T-0.6.3 · Fallback без Worker: срезы по 4 мс', () => {
  it('Срез уступает управление и stepWave идёт вперёд', async () => {
    const clients = fallbackWith(raw);

    // Ход оценки приходит каждые 16 прогонов (§17.7) — по нему видно, что поколение ПОШЛО. Чем оно
    // порезано, этот счётчик не говорит и говорить не может: частота отчёта одна у обоих режимов,
    // поэтому срезы ниже считаются оборотами очереди (`turnsUntil`).
    let reports = 0;
    let done = 0;
    let total = 0;
    let evolved = false;
    const generation = clients.evo.evolve(testRequest(testPopulation()), (d, t) => {
      reports++;
      done = d;
      total = t;
    });
    void generation.then(() => {
      evolved = true;
    });

    let records = 0;
    clients.sim.onEvents((_events, count) => {
      records += count;
    });
    clients.sim.startWave(protoLayout(content, biome), testSpec(), SEED);

    // Эволюция действительно пошла: без этого всё, что ниже, проверяло бы очередь, в которой нет
    // работы.
    await delivered(() => reports > 0);
    expect(reports, 'ход оценки обязан доходить до вызывающего').toBeGreaterThan(0);
    expect(total, 'пара «сделано / всего» обязана нести число прогонов ступени').toBe(
      testRequest(testPopulation()).evalBudget.runs,
    );

    const doneAtFirstStep = done;
    const waits: number[] = [];
    let inFlight = 0;
    for (let step = 0; step < WAVE_STEPS && !evolved; step++) {
      // Оборот очереди перед шагом — чтобы срез успел взять поток: иначе тест меряет очередь, в
      // которой эволюция не получала хода вовсе.
      await turn();
      let answered = false;
      const stepped = clients.sim.stepWave(1, []).then(() => {
        answered = true;
      });
      // Ожидание меряется срезами: сколько оборотов очереди — столько срезов прошло мимо шага.
      const waited = await turnsUntil(() => answered);
      await stepped;
      if (!evolved) {
        inFlight++;
        waits.push(waited);
      }
    }

    // Шаги волны отвечены ПРИ НЕДОСЧИТАННОМ поколении: у блокирующего диспетчера ни один шаг сюда
    // не попадает — к первому же ответу поколение уже закрыто.
    expect(inFlight, 'шаги волны обязаны отвечаться, пока поколение считается').toBeGreaterThanOrEqual(
      MIN_STEPS_IN_FLIGHT,
    );
    // Ни один шаг не простоял дольше среза: §17.7 отдаёт приоритет `stepWave`, а разбор потолка —
    // при самой `MAX_SLICES_WAITED`.
    for (const waited of waits) expect(waited).toBeLessThanOrEqual(MAX_SLICES_WAITED);
    // Волна действительно шла: журнал непустой, то есть тики исполнялись, а не подтверждались.
    expect(records, 'журнал волны обязан приходить, иначе шаг подтверждён без тиков').toBeGreaterThan(0);
    // И эволюция двигалась между шагами: уступают обе стороны, а не одна. Видно это с точностью до
    // отчёта — то есть до 16 прогонов, — и на дюжину шагов её хватает даже при одном прогоне на
    // срез (разбор при `WAVE_STEPS`).
    expect(done, 'срезы обязаны продолжаться между шагами волны').toBeGreaterThan(doneAtFirstStep);

    // Поколение досчитывается до конца — дальше забега ведёт `evolved`, а не таймаут.
    const result = await generation;
    expect(result.population.generation).toBe(GENERATION + 1);
    await dropWave(clients.sim);
  });

  it('Поколение за срезами совпадает с прямым вызовом ядра', async () => {
    const clients = fallbackWith(raw);
    const direct = stepGenerationDirect(testPopulation());

    const evolved = await clients.evo.evolve(testRequest(testPopulation()), () => undefined);

    // Популяция — четыре буфера, и сверяются все: срез, потерявший поток `rng.evo` или номер
    // поколения, дал бы другую популяцию при том же сиде.
    expect(Array.from(evolved.population.genomes)).toEqual(Array.from(direct.population.genomes));
    expect(Array.from(evolved.population.niches)).toEqual(Array.from(direct.population.niches));
    expect(Array.from(evolved.population.parentIndex)).toEqual(Array.from(direct.population.parentIndex));
    expect(Array.from(evolved.population.mutatedGenes)).toEqual(Array.from(direct.population.mutatedGenes));
    expect(Array.from(evolved.centroids)).toEqual(Array.from(direct.centroids));
    expect(evolved.cards).toEqual(direct.cards);

    // Состав целевой волны сверяется полями, а не `toEqual` целиком: сообщение прошло через
    // клонирование канала, и типизированные массивы внутри него — из ДРУГОГО realm. `toEqual`
    // сравнивает ещё и конструктор, поэтому побайтово равные `Int32Array` он считает разными и
    // печатает «Compared values have no visual difference».
    expect(evolved.waveSpec.wave).toBe(direct.waveSpec.wave);
    expect(evolved.waveSpec.biomassBudget).toBe(direct.waveSpec.biomassBudget);
    expect(evolved.waveSpec.fallback).toBe(direct.waveSpec.fallback);
    expect(evolved.waveSpec.groups.length).toBe(direct.waveSpec.groups.length);
    for (let g = 0; g < direct.waveSpec.groups.length; g++) {
      const got = evolved.waveSpec.groups[g];
      const want = direct.waveSpec.groups[g];
      expect(Array.from(got.genome)).toEqual(Array.from(want.genome));
      expect([got.count, got.spawnIndex, got.delayTicks]).toEqual([want.count, want.spawnIndex, want.delayTicks]);
    }
  });

  it('Бюджет среза читается из контента: срез длиной в поколение доигрывает его целиком', async () => {
    const order: string[] = [];
    const clients = fallbackWith(withStepBudget(WHOLE_GENERATION_BUDGET_MS));

    const generation = clients.evo
      .evolve(testRequest(testPopulation()), () => undefined)
      .then(() => {
        order.push('evolved');
      });
    clients.sim.startWave(protoLayout(content, biome), testSpec(), SEED);
    const step = clients.sim.stepWave(1, []).then(() => {
      order.push('stepWave');
    });

    await Promise.all([generation, step]);
    // Срез, в который помещается всё поколение, поток не отпускает вовсе — и шаг волны ждёт конца
    // эволюции. С бюджетом из `tuning.json` порядок обратный (тест критерия выше), а литерал в коде
    // не дал бы разницы ни там, ни тут.
    expect(order).toEqual(['evolved', 'stepWave']);
    await dropWave(clients.sim);
  });

  it('abort прекращает срезы поколения, а не только волну', async () => {
    const clients = fallbackWith(raw);

    let slices = 0;
    let done = 0;
    let total = 0;
    const generation = clients.evo
      .evolve(testRequest(testPopulation()), (d, t) => {
        slices++;
        done = d;
        total = t;
      })
      .catch(() => 'прервано');

    await delivered(() => slices > 0);
    clients.evo.abort();
    expect(await generation).toBe('прервано');

    // Отмена — это сообщение, и между её отправкой и разбором срез успевает доработать: счётчик
    // сверяется после того, как очередь улеглась.
    for (let left = SETTLE_TURNS; left > 0; left--) await turn();
    const stopped = slices;
    for (let left = SETTLE_TURNS; left > 0; left--) await turn();

    // Срезы кончились, и кончились НЕ концом поколения: до генераторной формы прерывать шаг
    // поколения было нечем, и работа доезжала до конца, сколько бы её ни отменяли (§17.7).
    expect(slices).toBe(stopped);
    // Отмена застала поколение в начале — на первых срезах, — и дальше него оно не ушло. Половина
    // стоит порогом с запасом: отменённое поколение стоит на единицах прогонов, а доигравшее — на
    // всех 128, и промахнуться между этими двумя числами не на чем.
    expect(done).toBeLessThan(total / 2);
  });

  it('abort и немедленный новый evolve отвечают результатом ВТОРОГО заказа', async () => {
    const clients = fallbackWith(raw);

    let firstSlices = 0;
    const first = clients.evo
      .evolve(testRequest(testPopulation()), () => {
        firstSlices++;
      })
      .catch(() => 'прервано');
    await delivered(() => firstSlices > 0);

    // Отмена и перезаказ в ОДНОЙ синхронной задаче: сообщения портов в Node и jsdom обходят
    // таймеры, поэтому обе команды разбираются раньше, чем созреет таймер отложенного среза
    // прерванного поколения. Метка идущего поколения обязана быть СВОЕЙ у каждого заказа — с общей
    // меткой проснувшийся срез старого конвейера видит её и доигрывает чужую работу, отвечает
    // `evolved`, и этим ответом клиент разрешает промись ВТОРОГО заказа, а второе поколение
    // замолкает навсегда. Молчание вместо ответа §17.7 запрещает отдельной строкой.
    clients.evo.abort();
    const carried: DiversityState = {
      belowThresholdGenerations: 2,
      softPressure: true,
      degenerateGenerations: 1,
      armedFromGeneration: 6,
    };
    const second = clients.evo.evolve({ ...testRequest(testPopulation()), diversity: carried }, () => undefined);

    expect(await first).toBe('прервано');
    const result = await second;

    // Ответ принадлежит ВТОРОМУ заказу, и узнаётся он по тому, чего у первого не было: память
    // забега пришла с ним и вернулась продвинутой шагом (T-0.8.3, D264). У первого заказа она пустая.
    // Поля детектора вырождения шаг не трогает — по ним заказ и узнаётся, эхо флага мер для этого
    // не годится: мягкое давление шаг решает заново по H этой популяции.
    expect(result.diversity.degenerateGenerations).toBe(carried.degenerateGenerations);
    expect(result.diversity.armedFromGeneration).toBe(carried.armedFromGeneration);
  });

  it('Срез наполняется работой на весь бюджет, а не одним прогоном', async () => {
    // Часы поколения меряются тем же конвейером и тем же контентом — бюджет среза выводится из
    // измерения, а не из константы в миллисекундах (разбор при `CALIBRATION_SLICES`).
    const startedWhole = performance.now();
    stepGenerationDirect(testPopulation());
    const wholeMs = performance.now() - startedWhole;
    const budgetMs = Math.max(content.tuning.worker.stepBudgetMs, Math.round(wholeMs / CALIBRATION_SLICES));

    const clients = fallbackWith(withStepBudget(budgetMs));
    let total = 0;
    let finished = false;
    const generation = clients.evo.evolve(testRequest(testPopulation()), (_done, t) => {
      total = t;
    });
    void generation.then(() => {
      finished = true;
    });
    // Срезы считаются оборотами очереди: каждый следующий срез приходит своим `setTimeout(0)`, и
    // ожидающий получает ход ровно между двумя срезами.
    const slices = await turnsUntil(() => finished);
    await generation;

    expect(slices, 'калиброванный бюджет обязан разложить поколение на несколько срезов').toBeGreaterThanOrEqual(
      MIN_CALIBRATED_SLICES,
    );
    // Каждый срез работает СВОЙ бюджет. Часы, заведённые один раз на всё поколение, уступают так же
    // исправно и отчитываются так же — но после первого среза берут ровно по одному прогону,
    // превращая ступень в столько оборотов таймера, сколько в ней прогонов.
    expect(total, 'ход оценки обязан назвать число прогонов ступени').toBeGreaterThan(0);
    expect(slices, 'срезов обязано быть кратно меньше, чем прогонов ступени').toBeLessThan(
      total / SLICES_TO_RUNS_MARGIN,
    );
  });

  it('Срезами крутятся оба клиента пары, а не только evo', async () => {
    const clients = fallbackWith(raw);

    // Режим — свойство среды, а не роли: `evolve` однажды уедет и в `sim` (ступень деградации
    // T-1.17, лаборатория T-0.10.6, ошибка автомата в выборе клиента), и диспетчер без срезов
    // заморозит главный поток на всё поколение — тот самый белый экран R14.
    for (const [name, client] of [
      ['evo', clients.evo],
      ['sim', clients.sim],
    ] as const) {
      let finished = false;
      const generation = client.evolve(testRequest(testPopulation()), () => undefined);
      void generation.then(() => {
        finished = true;
      });
      const slices = await turnsUntil(() => finished);
      const result = await generation;

      expect(slices, `поколение у клиента ${name} обязано идти срезами`).toBeGreaterThanOrEqual(
        MIN_SLICES_PER_GENERATION,
      );
      expect(result.population.generation, `клиент ${name} обязан досчитать поколение`).toBe(GENERATION + 1);
    }
  });

  it('Сбой посреди срезов приходит сообщением error, а не тишиной', async () => {
    const clients = fallbackWith(raw);

    // Вход ломается НЕ на первом прогоне: длину `prevCentroids` проверяет шаг 2 §8.2, то есть уже
    // после всей оценки — в срезе, заведённом таймером, мимо `try` разбора сообщения. Сбой на
    // первом прогоне такой проверки не даёт вовсе: первый срез идёт синхронно внутри `handle`, и
    // его `try` отправил бы `error` и без ветки при срезах.
    const broken: EvolveRequest = { ...testRequest(testPopulation()), prevCentroids: new Int32Array(1) };
    let refused: unknown = null;
    const generation = clients.evo
      .evolve(broken, () => undefined)
      .catch((failure: unknown) => {
        refused = failure;
      });

    await delivered(() => refused !== null);
    await generation;
    // Без сообщения `error` промись `evolve()` висит вечно, и дедлайн §8.12 её не снимает: тишина
    // вместо отказа — ровно то, что §17.7 запрещает отдельной строкой.
    expect(refused, 'отказ конвейера обязан приходить сообщением, а не тишиной').toBeInstanceOf(Error);
    // `code` называет сообщение, на котором сбой (§17.7): разбор сбоя читается в `message`.
    expect(String((refused as Error).message), 'код отказа обязан называть evolve').toMatch(/^evolve: /);
  });

  it('Транспорт переносит буферы: популяция и журнал отсоединяются у отправителя', async () => {
    const clients = fallbackWith(raw);

    // Популяция уезжает ПЕРЕНОСОМ (§17.7, колонка `transfer`): после `evolve` ссылка вызывающего
    // отсоединена, и обратно популяция приходит только в `evolved`. Связка по ссылке вместо канала
    // оставила бы её живой — главный поток правил бы буферы, по которым конвейер считает.
    const population = testPopulation();
    const generation = clients.evo.evolve(testRequest(population), () => undefined);
    expect(population.genomes.length, 'геномы обязаны уехать переносом, а не ссылкой').toBe(0);
    expect(population.niches.length).toBe(0);
    expect(population.parentIndex.length).toBe(0);
    expect(population.mutatedGenes.length).toBe(0);

    const handed: Int32Array[] = [];
    let records = 0;
    clients.sim.onEvents((events, count) => {
      // Внутри обработчика буфер ещё живой: представление читает срез синхронно (D266).
      expect(events.length, 'представлению обязан достаться живой буфер журнала').toBeGreaterThan(0);
      handed.push(events);
      records += count;
    });
    clients.sim.startWave(protoLayout(content, biome), testSpec(), SEED);
    for (let step = 0; step < WAVE_STEPS && records === 0; step++) await clients.sim.stepWave(1, []);

    expect(records, 'журнал волны обязан прийти хотя бы одной записью').toBeGreaterThan(0);
    // Возврат буфера — тоже перенос: выданный представлению вид после `eventsReturn` молча пуст
    // (D266), и держать его нельзя. Связка по ссылке оставила бы вид живым — вместе с правом ядра
    // писать в него на следующем тике.
    for (const view of handed) expect(view.length, 'вернувшийся буфер журнала обязан отсоединиться').toBe(0);

    await dropWave(clients.sim);
    await generation;
  });

  it('Клиенты пары независимы: abort волны не роняет считающееся поколение', async () => {
    const clients = fallbackWith(raw);
    // Два разных клиента, а не одна ручка под двумя именами: общий клиент держит одну очередь и
    // один `abort` на обе работы.
    expect(clients.evo, 'в паре обязаны быть два независимых клиента').not.toBe(clients.sim);

    let slices = 0;
    const generation = clients.evo.evolve(testRequest(testPopulation()), () => {
      slices++;
    });
    clients.sim.startWave(protoLayout(content, biome), testSpec(), SEED);
    await delivered(() => slices > 0);

    // Волну бросают посреди считающегося поколения. У общего клиента `abort` разрешает и отказ
    // волны, и отказ поколения — то есть ломает ровно допущение §8.12, на котором стоит D258:
    // эволюция досчитывает в фоне, а следующую волну шагают, не дожидаясь её.
    await dropWave(clients.sim);

    const evolved = await generation;
    expect(evolved.population.generation, 'поколение обязано досчитаться после броска волны').toBe(GENERATION + 1);
  });

  it('createCoreClients выбирает реализацию по среде и называет её полем mode', () => {
    // Выбор делается ЗДЕСЬ, одним выражением с парой клиентов: разведи их по двум местам — и стор
    // забега однажды покажет `worker` у пары, собранной срезами, а критерий T-0.6.6 читает именно
    // это поле. Под jsdom глобала `Worker` нет вовсе (R14), поэтому ветка «Worker доступен»
    // проверяется только e2e.
    const clients = createCoreClients();
    expect(clients.mode).toBe('fallback');
    expect(clients.evo).not.toBe(clients.sim);
  });

  it('isWorkerAvailable отвечает по наличию глобала Worker', () => {
    // Под jsdom глобала `Worker` не существует вовсе — ровно та среда R14, ради которой заведён
    // fallback.
    expect(isWorkerAvailable()).toBe(false);

    Reflect.set(globalThis, 'Worker', class {});
    try {
      expect(isWorkerAvailable()).toBe(true);
    } finally {
      Reflect.deleteProperty(globalThis, 'Worker');
    }
    expect(isWorkerAvailable()).toBe(false);
  });
});
