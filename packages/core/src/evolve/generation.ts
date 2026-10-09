/**
 * Конвейер одного поколения: шесть шагов §8.2 в единственном месте (GDD §8.2, §8.17, канон C6
 * «Конвейер одного поколения», D202, D208, D210, D214).
 *
 * **Почему файл вообще есть.** Порядок шагов — `evaluate → kmeans → select → explain → evolve →
 * composeWave` — фиксирован, и от него зависит хэш: шаги 2 и 5 идут по ОДНОМУ потоку `rng.evo`,
 * поэтому перестановка меняет не только удобство чтения, а всю популяцию. Вызывающих у порядка
 * трое — тест дня 3, `sim-cli` и Worker дня 6, — и три копии разошлись бы молча. GDD §17.1
 * перечисляет каталоги, а не файлы, так что дерево этим файлом не нарушено (оговорка карточки
 * «файл сверх дерева §17.1» снимается правкой документа).
 *
 * **Что здесь важнее кода — смысл номера волны (D202).** Параметр `wave` — это ЗАВЕРШЁННАЯ волна
 * `w`. От неё считается потолок адаптации; оценка и состав волны получают `w + 1`, а предел
 * стоимости генома — бюджет оценки той же `w + 1`. Скрытый ±1 внутри конвейера даёт не ошибку, а
 * другую популяцию с первого же поколения: потолок съезжает на 0,15 нормированной единицы, и
 * скорость адаптации, по которой день 3 сдаёт критерий, перестаёт воспроизводиться. Поэтому
 * арифметика волны живёт ЗДЕСЬ, одним местом, а `evolve` и `normalizeMutation` получают готовые
 * числа.
 *
 * **`GenerationResult` — НЕ снимок `E(g−1)` контрольной ветки.** D214 говорит прямо: «хранение
 * `E(g−1)` — новая структура: ни `Population`, ни `GenerationResult`, ни объявленная сигнатура шага
 * поколения её не несут, и это надо завести явно, а не обнаружить посреди дня 3». Причина не в
 * чистоте: `population` живёт дальше по конвейеру, и следующее поколение переписывает ей `niches`
 * — то есть «снимок», взятый ссылкой на этот результат, к моменту использования размечен уже
 * ТЕКУЩИМ поколением, и контрольная ветка собирает волну не по тем нишам. Ровно это и случилось на
 * T-0.3.9, пока здесь стояло обратное утверждение; заморозку — копию всех массивов с проверяемой
 * подписью — держит `freezeGeneration` в оснастке T-0.3.9, а ядру она понадобится в T-0.8.3.
 *
 * **Чисел игры в файле нет** (§18.5): всё приходит ручками через `tuning`, `MutationBudget` и
 * `EvalBudget`. Розыгрышей конвейер своих не делает — все обращения к `rng.evo` принадлежат шагам 2
 * и 5 (D79).
 */

import { biomassDiff } from '../compose/biomass';
import { composeWave } from '../compose/compose';
import type { BiomeData } from '../content/biome';
import { ceiling } from '../genome/normalize';
import type { GenomeLimits } from '../genome/normalize';
import type { ContentIndex, DifficultyId, Tuning } from '../content/index';
import type { Rng } from '../rng/sfc32';
import { stream } from '../rng/sfc32';
import type { Layout } from '../sim/layout';
import type { MutationCard, WaveSpec } from '../sim/wave-spec';

import type { Arsenal } from '../explain/attribution';
import { explain } from '../explain/explain';

import type { DiversityState } from './diversity';
import { advanceDiversity, entropyPermille, immigrantSlots } from './diversity';
import type { EvalBudget } from './evaluate';
import { evalMaxCost, evalSeeds, evaluateIter } from './evaluate';
import { evolve } from './evolve';
import type { Fitness } from './fitness';
import { assignNiches } from './kmeans';
import type { MutationBudget, Population } from './population';
import { select } from './select';

/**
 * Имя потока состава волны (§17.3): `rng.compose` = `stream(masterSeed, 'compose', wave)`.
 *
 * Строкой, а не литералом по месту: имя потока — часть сида, то есть часть реплея, и опечатка в нём
 * дала бы другой состав волны, не сломав ни одного типа.
 */
const COMPOSE_STREAM = 'compose';

/**
 * Итог одного поколения — то, что конвейер отдаёт вызывающей стороне и протокол Worker шлёт в
 * главный поток сообщением `evolved` (§17.7).
 *
 * Поля объявлены все сразу, включая `waveSpec` шестого шага: дописывать поле задним числом значило
 * бы менять форму сообщения Worker и снимка `E(g−1)` (D214) после того, как на них уже сослались.
 */
export interface GenerationResult {
  /** Популяция следующего поколения: элита в слотах 0–15, потомки в 16–63 (§8.7). */
  population: Population;
  /** Переупорядоченная приспособленность: 0–15 — оценки элиты, 16–63 — «не оценён» (§8.17). */
  fitness: Fitness[];
  /** Шестнадцать индексов элиты в ПРОШЛОЙ популяции, по убыванию оценки (D31). */
  elite: Int16Array;
  /** Центроиды ниш по стабильным id — вход `prevCentroids` следующего поколения (§8.9, D209). */
  centroids: Int32Array;
  /**
   * Память забега о разнообразии — вход `diversity` СЛЕДУЮЩЕГО поколения (§8.10, D264).
   *
   * С T-0.8.3 шаг (2а) продвигает память по кластерной энтропии этой популяции и возвращает НОВОЕ
   * состояние: эхо пришедшей копии потеряло бы его молча — ни C6, ни §8.10, ни D264 не обещают
   * правки аргумента на месте, а `postMessage` уносит аргумент копией. Через это поле проходят обе
   * реализации диспетчера (Worker и срезы), и канал один.
   */
  diversity: DiversityState;
  /** Три карты мутаций поколения — шаг 4 конвейера (§8.14, D227): ни больше, ни меньше. */
  cards: MutationCard[];
  /**
   * Состав ЦЕЛЕВОЙ волны `w + 1` — шестой шаг конвейера (§8.2, D202).
   *
   * Тип сужен T-0.3.7 с `WaveSpec | null` до `WaveSpec`: поле объявила T-0.3.6, когда `composeWave`
   * ещё не было написано. Сужение результата вызывающих не ломает, в отличие от дописанного
   * параметра, — ровно поэтому поле и было объявлено заранее.
   */
  waveSpec: WaveSpec;
}

/**
 * Ход оценки: сколько прогонов позади из скольких (§17.7, D265).
 *
 * Та же пара, что везёт сообщение `progress` протокола Worker, и объявлена она ЗДЕСЬ, а не в
 * `apps/game`: считает прогоны конвейер, а главный поток их только показывает. `total` — это
 * `EvalBudget.runs`, то есть ступень деградации целиком (D208: `runs = число геномов × число
 * сидов`), а не второй счёт того же числа.
 */
export interface GenerationProgress {
  /** Прогонов оценки позади: от 1 до `total`. */
  done: number;
  /** Прогонов в поколении всего — `EvalBudget.runs`. */
  total: number;
}

/**
 * Одно поколение целиком — шесть шагов §8.2 в фиксированном порядке, генераторной формой (D265).
 *
 * **Почему форма генераторная.** Срез без Worker обязан уступать поток каждые
 * `worker.stepBudgetMs` мс (§17.7, C13, R14), а уступать в конвейере было нечему: единственный
 * генератор ядра `evaluateIter` покрывает только оценку и порядка шагов §8.2 не держит. Второй
 * способ — переписать порядок шагов в `apps/game` — запрещён: шаги 2 и 5 идут по ОДНОМУ потоку
 * `rng.evo`, на разделении потоков стоит свойство §17.3 «смена расстановки не двигает
 * последовательность `rng.evo`», и вынос порядка из ядра сдвинул бы хэш. Поэтому уступает сам
 * конвейер, и уступает он ровно между прогонами оценки: тик не делится, и рвать `simulateWave`
 * нельзя.
 *
 * **Времени генератор не спрашивает.** `performance` и `Date` в ядре запрещены (§17.2), поэтому
 * решение «пора уступить» принимает только вызывающий цикл: Worker выбирает генератор подряд
 * (`stepGeneration`), главный поток без Worker — срезами по бюджету из контента (T-0.6.3).
 *
 * Проверки входа стоят в теле, то есть срабатывают на ПЕРВОМ `next()`, — как и у `evaluateIter`. У
 * блокирующей обёртки от этого ничего не меняется: она выбирает генератор в том же вызове.
 *
 * Шаги и их номера стоят комментариями в теле. Заглушки не осталось ни одной: шаг 4 (`explain`,
 * T-0.4.4) отдаёт три карты, и их обещания уходят в состав волны шестым шагом (§8.11 шаг 1, D26,
 * D200). Порядок при этом не выбирается: план замещения иммигрантами вычисляется ДО объяснения
 * (D210), а объяснение — до `evolve`, потому что замещение переписывает до четырёх слотов 0–15
 * (D27, D336) и карта, хранящая `eliteIndex`, иначе указывала бы на слот, где уже сидит иммигрант:
 * объясняется только пережившая замещение часть элиты, а план даёт `immigrantSlots`.
 *
 * **Потоки ГСЧ.** `rng` — это `rng.evo` поколения, `stream(masterSeed, 'evo', pop.generation)`; им
 * идут шаги 2 и 5. Поток `rng.compose` = `stream(masterSeed, 'compose', wave + 1)` создаёт шаг 6 —
 * своим, а не общим: смешивать состав волны с `rng.evo` нельзя, на разделении потоков стоит
 * свойство «смена расстановки меняет результаты `evaluate`, но не последовательность `rng.evo` того
 * же поколения» (§17.3).
 *
 * @param arsenal открытое и поставленное в забеге: шаг 4 считает из него подсказки ответа (D114).
 *                Стоит рядом с `layout`, потому что это вторая половина того же входа — «чем игрок
 *                отвечает сейчас»; на `explain` оба уходят подряд, и разнородность типов не даёт
 *                переставить их молча
 * @param pop популяция поколения `g`; шаг 2 пишет в её `niches` (§8.9)
 * @param prevCentroids центроиды прошлого поколения по стабильным id или `null` на первом; берутся
 *                      только из `GenerationResult.centroids` прошлого вызова (D209)
 * @param wave ЗАВЕРШЁННАЯ волна `w` (D202); целевая — `w + 1`
 * @param difficulty сложность забега; параметр обязателен, скрытого умолчания на `outbreak` внутри
 *                   ядра нет — умолчание принадлежит запуску прототипа (D213)
 * @param generation номер поколения; обязан совпадать с `pop.generation` — два источника истины о
 *                   номере поколения разошлись бы сидами оценки
 */
export function* stepGenerationIter(
  content: ContentIndex,
  layout: Layout,
  arsenal: Arsenal,
  pop: Population,
  prevCentroids: Int32Array | null,
  wave: number,
  budget: MutationBudget,
  difficulty: DifficultyId,
  evalBudget: EvalBudget,
  rng: Rng,
  masterSeed: number,
  generation: number,
  diversity: DiversityState,
): Generator<GenerationProgress, GenerationResult, void> {
  if (generation !== pop.generation) {
    throw new RangeError(
      `stepGeneration: поколение ${generation} при pop.generation = ${pop.generation} — номер поколения один (C6)`,
    );
  }
  const targetWave = wave + 1;
  checkSeeds(evalBudget, masterSeed, targetWave, generation);

  // (1) Оценка против ТЕКУЩЕЙ расстановки и бюджета ЦЕЛЕВОЙ волны (§8.6, D202). Единственное место
  // конвейера, где он уступает управление: `evaluateIter` отдаёт его после каждого прогона, и пара
  // «сделано / всего» выходит наружу — ровно та, что везёт сообщение `progress` (§17.7).
  const evaluation = evaluateIter(content, pop, layout, targetWave, evalBudget);
  let done = 0;
  let run = evaluation.next();
  while (run.done !== true) {
    done++;
    // Пара новая на каждую уступку, а не общий изменяемый объект: вызывающий вправе придержать её
    // до отправки сообщения, а переписанная на месте пара соврала бы ему молча. Тик этим не задет —
    // запрет аллокаций §17.2 стоит на тике симуляции, а не на конвейере поколения, где каждый
    // прогон и так заводит своё состояние волны.
    yield { done, total: evalBudget.runs };
    run = evaluation.next();
  }
  const fitness = run.value;

  // (2) Ниши: k-means++ по фенотипу и стабильные id (§8.9); тратит ровно k розыгрышей `rng.evo`.
  const { centroids } = assignNiches(content, pop, prevCentroids, budget, rng);

  // (2а) Память мягкого давления (§8.10, T-0.8.3): кластерная энтропия по нишам ЭТОЙ популяции — тем,
  // что только что разметил шаг 2 и что видит раннер ботов, — продвигает счётчик «ниже порога подряд» и
  // флаг мер. Новое состояние уходит в `evolve` (мера (б) читает флаг ЭТОГО поколения) и в результат
  // шага. Своих розыгрышей шаг не делает: на разделении потоков стоит свойство §17.3.
  const advanced = advanceDiversity(
    diversity,
    entropyPermille(pop.niches, budget.nicheCount),
    budget.nicheCount,
    content.tuning,
  );

  // (3) Отбор μ+λ по квотам ниш (§8.7). `diversity` сюда не идёт: мера (а) §8.10 в фазу 0 не входит
  // (D336), а C6 и §8.17 объявляют `select` без него — разбор в шапке `select`.
  const elite = select(pop, fitness, pop.niches, budget);

  // (3а) План замещения иммигрантами — ДО шага объяснения (D210, D336): мера (в) заменяет последние
  // места списка элиты, а карта хранит `eliteIndex` — место в этом списке, по которому `composeWave` без
  // поиска берёт геном (D26). Карта хвостового места указала бы на слот, где уже сидит иммигрант, то
  // есть обещала бы группу чужого генома. Поэтому объясняется только пережившая замещение часть.
  // `elite` в результате остаётся полным: замещает слоты `evolve`, а не отбор.
  const replaced = immigrantSlots(content.tuning, advanced, pop.eliteCount);
  const survivors = elite.subarray(0, elite.length - replaced.length);

  // (4) Объяснение: три карты мутаций из телеметрии ОЦЕНЁННОЙ популяции (§8.14, D114, D227).
  // Волна, которую получает `explain`, — целевая `w + 1`: из неё собран `MutationCard.id` (D228),
  // и она же уходит в `composeWave` шестым шагом, где обещание каждой карты становится группой
  // (§8.11 шаг 1, D26). Вызов стоит до `evolve` намеренно — карта объясняет ту популяцию, которую
  // оценили, а `evolve` переписывает и слоты, и разметку ниш.
  const cards = explain(pop, fitness, survivors, content, layout, arsenal, targetWave);

  // (5) Новое поколение. Ограничения нормализации считаются ЗДЕСЬ и готовыми числами (D202).
  const evolved = evolve(
    content,
    pop,
    fitness,
    elite,
    budget,
    generationLimits(content.tuning, wave, budget),
    rng,
    advanced,
  );

  // (6) Состав целевой волны. Бюджет — со множителем сложности (D202: «реальная волна получает
  // бюджет с множителем, а группа оценки — базовый `B_eval`»), поток свой: `rng.compose` целевой
  // волны, а не `rng.evo` поколения. На разделении потоков стоит свойство §17.3 «смена расстановки
  // меняет результаты `evaluate`, но не последовательность `rng.evo` того же поколения», и общий
  // поток разрушил бы его молча — состав волны зависит от оценок, а оценки от расстановки.
  const waveSpec = composeWave(
    content,
    evolved.population,
    evolved.fitness,
    cards,
    targetWave,
    waveBiome(content, layout),
    biomassDiff(content.tuning, targetWave, difficulty),
    budget,
    stream(masterSeed, COMPOSE_STREAM, targetWave),
  );

  return {
    population: evolved.population,
    fitness: evolved.fitness,
    elite,
    centroids,
    // Результат шага, а не аргумент вызывающего (§8.10, D264): память продвинута шагом (2а) и
    // новым объектом. Эхо входа было верно, пока тела мер не писались (до T-0.8.3).
    diversity: advanced,
    cards,
    waveSpec,
  };
}

/**
 * Одно поколение целиком, блокирующей формой — публичная сигнатура §8.2 и C6.
 *
 * Тонкая обёртка над генератором и ничего больше (D265): подпись, порядок шагов и потоки ГСЧ не
 * меняются ни на один розыгрыш, а результаты обеих форм обязаны совпадать ПОБИТОВО — иначе у забега
 * оказалось бы два конвейера, и второй расходился бы с первым молча, на реплее.
 *
 * **Чем это равенство держится на самом деле.** Не тестом `generation-iter.test.ts`: тело функции
 * ЕСТЬ слив того же генератора, поэтому тест сливает генератор и сравнивает со сливом генератора —
 * он сторожит «слив не потерял `step.value`», и это полезно, но тождество двух форм он доказать не
 * может по построению. Равенство НОВОЙ формы со СТАРОЙ, звавшей блокирующую `evaluate`, держат
 * двое: сама `evaluate`, которая и до дня 6 была сливом `evaluateIter` (шаги 2–6 конвейера правка
 * D265 не тронула ни строкой), и тест «`stepGeneration` не добавляет своих розыгрышей» из
 * `evolution.test.ts` — он считает обращения к `rng.evo` и краснеет на любом лишнем или
 * потерянном. Золотого хэша результата поколения в проекте нет: `fnv1a32Words(resultWords(...))`
 * для него готов, не хватает только замороженного числа, и заводить его до калибровки T-0.8.7
 * значило бы переснимать его каждым днём эволюции.
 *
 * Аргументы и их смысл объявлены при генераторе — второе перечисление разошлось бы с первым.
 */
export function stepGeneration(
  content: ContentIndex,
  layout: Layout,
  arsenal: Arsenal,
  pop: Population,
  prevCentroids: Int32Array | null,
  wave: number,
  budget: MutationBudget,
  difficulty: DifficultyId,
  evalBudget: EvalBudget,
  rng: Rng,
  masterSeed: number,
  generation: number,
  diversity: DiversityState,
): GenerationResult {
  const iterator = stepGenerationIter(
    content,
    layout,
    arsenal,
    pop,
    prevCentroids,
    wave,
    budget,
    difficulty,
    evalBudget,
    rng,
    masterSeed,
    generation,
    diversity,
  );
  let step = iterator.next();
  while (step.done !== true) step = iterator.next();
  return step.value;
}

/**
 * Данные биома расстановки — тем же выражением их берёт `evaluate` (§8.17).
 *
 * Отдельной строкой, потому что промах здесь молчит: `Layout` хранит только id биома, а
 * несуществующий ключ дал бы `undefined` и падение в `assignEntrances` уже внутри состава волны.
 */
function waveBiome(content: ContentIndex, layout: Layout): BiomeData {
  const biome = content.biomes[layout.biome];
  if (biome === undefined) throw new Error(`stepGeneration: биом «${layout.biome}» не найден в контенте`);
  return biome;
}

/**
 * Ограничения нормализации одного поколения — вся арифметика волны D202 одним выражением.
 *
 * Отдельная функция, а не литерал внутри `stepGeneration`, ровно потому, что это и есть
 * спецификация карточки: «потолок — от ЗАВЕРШЁННОЙ волны, предел стоимости — от бюджета оценки
 * СЛЕДУЮЩЕЙ». Скрытый ±1 здесь даёт не ошибку, а другую популяцию с первого же поколения. С T-0.8.2
 * потолок виден и через `evolve`: правило 8 подключено к `normalizeMutation`, и тест на 1 000
 * поколений (`ceiling.test.ts`) ловит потолок следующей волны, а не завершённой. Прямая проверка обеих
 * формул по имени остаётся рядом: предел стоимости на коротких линиях по-прежнему упирается в пол
 * `evalBudgetMin` и подмену волны сам не показывает.
 *
 * Третий вход — амплитуда мутаций (D223): правилу 9 нужен предельный шаг за поколение, чтобы
 * решить, вправе ли мутация погасить флаговый ген. Берётся он из бюджета мутаций, а не из ручек
 * напрямую, потому что бюджет и есть место, где сложность уже разобрана в числа (D213).
 *
 * @param completedWave ЗАВЕРШЁННАЯ волна `w` (D202); целевая — `w + 1`
 */
export function generationLimits(tuning: Tuning, completedWave: number, budget: MutationBudget): GenomeLimits {
  return {
    ceilingPermille: ceiling(tuning, completedWave),
    maxCost: evalMaxCost(tuning, completedWave + 1),
    amplitudePermille: budget.amplitudePermille,
  };
}

/**
 * Сиды оценки обязаны быть сидами ЦЕЛЕВОЙ волны этого поколения: `hash(masterSeed, "sim", w+1, g,
 * j)` (§8.6, §8.13, D202).
 *
 * Проверка стоит тут, а не подразумевается, ровно по причине D202: собранный вызывающей стороной
 * `EvalBudget` — единственное место, где номер волны попадает в оценку числом, и ошибка на единицу
 * дала бы не отказ, а другую популяцию и невоспроизводимый реплей (та же пара «сиды и ступень»
 * едет в чекпоинт, §17.6). Деградация D93 режет число сидов, но не их формулу: список любой длины —
 * это префикс того же ряда `j = 0 …`, поэтому проверка работает на всех ступенях.
 */
function checkSeeds(budget: EvalBudget, masterSeed: number, targetWave: number, generation: number): void {
  const expected = evalSeeds(masterSeed, targetWave, generation, budget.seeds.length);
  for (let j = 0; j < expected.length; j++) {
    if (budget.seeds[j] !== expected[j]) {
      throw new RangeError(
        `stepGeneration: сид оценки ${j} равен ${budget.seeds[j]}, а формула §8.6 для волны ${targetWave} и ` +
          `поколения ${generation} даёт ${expected[j]} (D202)`,
      );
    }
  }
}
