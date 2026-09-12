/**
 * Оценка популяции симуляцией: бюджет оценки, сценарий прогона и генератор `evaluateIter`
 * (канон C6 «Оценка одного генома», GDD §8.6, §8.17, §17.7, D30, D91, D92, D93, D202, D206–D208).
 *
 * Это число, ради которого существует день: во что превращается прогон волны против **текущей**
 * расстановки. Отбор, ниши и карты читают только его.
 *
 * **Что здесь важнее формул — порядок обращений к потоку.** Сценарий строится ОТДЕЛЬНО НА КАЖДЫЙ
 * СИД (D207): на пару «геном × оценочный сид» создаётся `rng.sim`, им разыгрываются входы групп по
 * `path_preference`, и ТОТ ЖЕ генератор продолжает работать в симуляции. Второй генератор с тем же
 * сидом после назначения входов не заводится: он переиспользовал бы начало последовательности, то
 * есть дал бы коррелированные розыгрыши там, где документ обещает независимые. Всю эту пару держит
 * `evalRun` — одна функция на сценарий и симуляцию, поэтому «тот же поток» проверяется тестом там,
 * где он на самом деле продолжается, а не только в собранном руками примере.
 *
 * **Поток `rng.compose` в оценке не участвует** — §8.6 оговаривает это прямо: входы групп оценки
 * берутся из потока прогона. Иначе смена расстановки меняла бы последовательность `rng.compose`, и
 * лаборатория перестала бы объяснять разницу волн одной только расстановкой.
 *
 * **Слагаемые считаются по каждому прогону и усредняются готовыми** (D206). Телеметрия при этом
 * суммируется отдельно и только для отчётов: из неё слагаемые не выводятся — клампы не коммутируют
 * с усреднением.
 *
 * Чисел игры здесь нет (§18.5): веса, минимум бюджета оценки, число сидов и делитель утечки живут
 * в ручках. Единственные числа файла — доли самих формул §8.6, у которых ручки нет вовсе; каждая
 * разобрана при своей константе.
 */

import { biomass } from '../compose/biomass';
import { assignDelays, assignEntrances } from '../compose/compose';
import type { BiomeData } from '../content/biome';
import type { ContentIndex, Tuning } from '../content/index';
import type { Genome } from '../genome/genome';
import { GENE, genomeAt } from '../genome/genome';
import { creatureCost, derivePhenotype } from '../genome/phenotype';
import type { Rng } from '../rng/sfc32';
import { seedStream, streamSeed } from '../rng/sfc32';
import type { Layout } from '../sim/layout';
import type { WaveResult } from '../sim/simulate';
import { simulateWaveOnStream } from '../sim/simulate';
import { accumulate, emptyTelemetry, lifetimeNormTicks } from '../sim/telemetry';
import type { WaveGroup, WaveSpec } from '../sim/wave-spec';
import type { Fitness } from './fitness';
import { fitnessScale, scoreFitness } from './fitness';
import type { Population } from './population';

/**
 * Имя потока прогона в таблице §17.3. Строка, а не число игры: тем же именем сидируется боевая
 * волна, и разойдясь, две записи дали бы разные волны при одном сиде забега.
 */
const SIM_STREAM = 'sim';

/**
 * Знаменатель бюджета оценки: `B_eval = max(минимум, floor(B(w+1) / 4))` (§8.6, C6).
 *
 * Четвёрка — форма самой формулы, ручки у неё нет ни в §18.5, ни в `tuning.json`; настраиваемым
 * объявлен только минимум (`evolution.evalBudgetMin`, D30 — он действует при `w ≤ 3`).
 */
const EVAL_BUDGET_DIVISOR = 4;

/**
 * Делитель предела стоимости существа: `cost ≤ floor(B_eval / 2)` (C5, правило 7).
 *
 * Смысл двойки назван там же: она гарантирует `n ≥ 2` в оценке — иначе эволюция собрала бы одно
 * существо на весь бюджет и мерила бы приспособленность по одному прогону одного существа.
 */
const MAX_COST_DIVISOR = 2;

/**
 * Ступень деградации оценки (§8.12, D93, D208).
 *
 * `runs` объявлен числом, а не перечислением `256 | 128 | 96` из D93: ступень D90 (16 родителей и
 * 48 потомков по одному сиду) в перечисление не помещается, поэтому D208 заменяет его инвариантом
 * `runs = число оцениваемых геномов × длина списка сидов`. Инвариант проверяется в `evaluateIter`,
 * а не подразумевается: ровно эта пара едет в чекпоинт реплея (§17.6), и ступень, которой не было,
 * сверялась бы при воспроизведении с той, которая была.
 */
export interface EvalBudget {
  /** Прогонов на поколение; инвариант D208. */
  runs: number;
  /** Сиды оценки — `evalSeeds`; список непустой (D208). */
  seeds: number[];
  /** Кого оценивать: всех или только потомков. Ступень `lambda` — T-1.17 (правило D90). */
  only: 'all' | 'lambda';
}

/**
 * Сиды прогонов оценки: `seed_j = hash(masterSeed, "sim", wave, generation, j)`, `j = 0 … count−1`
 * (§8.13, §8.6).
 *
 * `wave` — **целевая** волна, та же, что у `evaluate` (D202: оценка идёт против бюджета волны,
 * куда пойдёт потомство). Восстановление бюджета из реплея (`restoreEvalBudget`, T-0.10.1) зовёт
 * эту же функцию и передаёт `checkpoint.w + 1`: живой забег и воспроизведение обязаны получить
 * один и тот же набор сидов, иначе разойдутся все 64 приспособленности сразу.
 *
 * Числовой сид считает `streamSeed` — единственная запись формулы в ядре (D207). Здесь его нельзя
 * заменить вызовом `stream()`: `EvalBudget` и чекпоинт реплея (§17.6) везут сиды числами, а
 * повторное хэширование готового сида через `stream()` запрещено (D174).
 */
export function evalSeeds(masterSeed: number, wave: number, generation: number, count: number): number[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`evalSeeds: число сидов ${count} — целое ≥ 1 (§8.6: seeds = 4, при деградации 2)`);
  }
  const seeds: number[] = [];
  for (let j = 0; j < count; j++) seeds.push(streamSeed(masterSeed, SIM_STREAM, wave, generation, j));
  return seeds;
}

/**
 * Бюджет оценки `B_eval = max(evalBudgetMin, floor(B(w+1) / 4))` — §8.6 и C6 дословно.
 *
 * Минимум действует только при `w ≤ 3` (D30: `B(4) = 232 → 58 → 60`, а с `B(5) = 275 → 68` работает
 * формула) и даёт ≥ 6 диких существ: оценка по одному-трём существам слишком шумная.
 *
 * Функция экспортируется, потому что `B_eval` нужен ДВУМ местам сразу — оценке и пределу стоимости
 * нормализации (D202: «предел стоимости генома считается от бюджета оценки для `targetWave`»), а
 * второй счёт того же числа разошёлся бы с первым на единицу и дал бы другую популяцию.
 *
 * @param wave целевая волна `w + 1` (D202), а не завершённая
 */
export function evalBiomass(tuning: Tuning, wave: number): number {
  return Math.max(tuning.evolution.evalBudgetMin, Math.trunc(biomass(tuning, wave) / EVAL_BUDGET_DIVISOR));
}

/**
 * Предел стоимости существа `floor(B_eval / 2)` — правило 7 C5, уже вычисленное для нормализатора
 * (D202: «в нормализатор передаются уже вычисленные ограничения … а не номер волны»).
 *
 * Живёт рядом с `evalBiomass`, а не в `normalize.ts`, ровно потому, что считается от бюджета
 * оценки: нормализатор, посчитавший его сам, завёл бы в ядре второй счёт `B_eval`.
 */
export function evalMaxCost(tuning: Tuning, wave: number): number {
  return Math.trunc(evalBiomass(tuning, wave) / MAX_COST_DIVISOR);
}

/**
 * Сценарий прогона одного генома: однородная группа из `n` существ, разбитая по `group_size`, с
 * назначенными входами и задержками (§8.6, C6 «Оценка одного генома»).
 *
 * **Генератор в аргументах — расхождение с контрактом карточки, и правится карточка** (D207):
 * строка контракта T-0.3.4 в `docs/ANTIGEN_PHASE0_TASKS.md` обязана получить шестым параметром
 * `rng: Rng`. Сама правка возвращена владельцу: документы дня приведены в порядок решениями
 * D201–D217, и исполнитель карточки в них не пишет.
 * Карточка объявляет `homogeneousGroup(content, genome, n, biome, wave)` без ГСЧ, а вход группы —
 * правило вероятностное (C5, строка 6: `P(A) = (1 − v) / 2`), и разыгрывается оно из потока
 * ПРОГОНА: «на каждый геном и каждый общий оценочный сид создаётся `rng.sim`, формируются группы,
 * назначаются входы и задержки». Без потока функция обязана была бы выбрать вход сама — то есть
 * выдумать правило игры, от которого зависит вся оценка: на эталонной расстановке южный вход не
 * накрыт башнями, и «все группы в первый вход» против «все во второй» — это разница между оценкой
 * под огнём и стопроцентной утечкой у всех 64 геномов.
 *
 * Возвращаемый `WaveSpec` полностью разрешён: `spawnIndex` действительный, проверка `startWave` не
 * ослабляется, значения `−1` в публичном типе нет (D207).
 *
 * `biomassBudget` — фактическая биомасса группы (`n × cost`), а не `B_eval`: спек описывает волну,
 * которая пойдёт в симуляцию, а не бюджет, из которого её собрали. От него же считается ёмкость
 * колонок в `startWave`, и завышенный бюджет означал бы лишние мегабайты на каждый из 256 прогонов.
 *
 * Смешанная группа гена приманки (правило 11 C5) — фаза 2, ветка отвергается `evaluateIter`.
 */
export function homogeneousGroup(
  content: ContentIndex,
  genome: Genome,
  n: number,
  biome: BiomeData,
  wave: number,
  rng: Rng,
): WaveSpec {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError(`homogeneousGroup: размер группы ${n} — целое ≥ 1 (§8.6)`);
  }
  const groupSize = derivePhenotype(genome, content).groupSize;
  if (!Number.isInteger(groupSize) || groupSize < 1) {
    throw new RangeError(`homogeneousGroup: group_size ${groupSize} — целое ≥ 1 (C5, строка 5)`);
  }

  const groups: WaveGroup[] = [];
  for (let left = n; left > 0; left -= groupSize) {
    // Последняя группа неполная: `group_size` — размер группы, а не делитель `n` (§8.6 «спавн по
    // правилам `group_size`»), и остаток тоже выходит на поле.
    groups.push({ genome, count: Math.min(groupSize, left), spawnIndex: 0, delayTicks: 0 });
  }
  assignEntrances(groups, biome, rng);
  assignDelays(groups, biome, content.tuning);

  return { wave, biomassBudget: n * creatureCost(content, genome), groups, fallback: false };
}

/**
 * Один прогон оценки: сценарий на оценочном сиде и симуляция **тем же** потоком (D207).
 *
 * Две строки вынесены из `evaluateIter` в отдельную функцию не ради краткости, а ради
 * проверяемости. Хэш прогона `evaluate` выбрасывает, а в фазе 0 тик из потока не тянет ни одного
 * розыгрыша (`step.ts`), — то есть подмена продолженного потока вторым генератором с тем же сидом
 * не меняет ни одного числа `Fitness[]` и на уровне `evaluate` не ловится ничем. Здесь она
 * ловится: `WaveResult.hash` хранит состояние `rng.sim` (§17.4), и тест сверяет хэш этого прогона с
 * хэшем прогона, начатого заново с того же сида. Ровно эту функцию зовёт `evaluateIter`, поэтому
 * закрыт и её вызов, а не только пример, собранный тестом руками.
 *
 * Порядок обращений к потоку — часть контракта (D79): сначала по одному `permille()` на группу
 * (`assignEntrances`), затем симуляция. `assignDelays` розыгрышей не тратит.
 *
 * @param n размер группы оценки `max(1, floor(B_eval / cost))` (§8.6)
 * @param wave целевая волна `w + 1` (D202)
 * @param seed оценочный сид прогона — `evalSeeds`
 */
export function evalRun(
  content: ContentIndex,
  layout: Layout,
  genome: Genome,
  n: number,
  biome: BiomeData,
  wave: number,
  seed: number,
): WaveResult {
  const rng = seedStream(seed);
  const spec = homogeneousGroup(content, genome, n, biome, wave, rng);
  return simulateWaveOnStream(content, layout, spec, rng);
}

/**
 * Оценка популяции — генератор, уступающий после КАЖДОГО прогона (§17.7, §8.17).
 *
 * Времени генератор не спрашивает: `performance` в ядре запрещён (§17.2), и решение «пора
 * уступить» принимает вызывающий цикл — Worker выбирает генератор подряд, а fallback без Worker
 * режет его на срезы по 4 мс (§17.7, T-0.6.3).
 *
 * Порядок обхода — по возрастанию слота (§17.2), внутри слота — по порядку сидов: это и есть
 * порядок обращений к потокам, а значит часть контракта.
 *
 * Что делает каждый прогон: `evalRun` — свой `rng.sim` из сида, свой сценарий на этом же потоке и
 * симуляция тем же потоком (D207), — а следом готовое значение `scoreFitness`. Что делает конец
 * слота: усреднение готовых значений и компонент, максимум штрафа, обнуление при аномалии (D206,
 * §8.17).
 *
 * Проверки бюджета и контента стоят в теле генератора, то есть срабатывают на ПЕРВОМ `next()`, а
 * не при вызове: у `evaluate` разницы нет (он выбирает генератор целиком), а вызывающему циклу
 * Worker важно только то, что до первого прогона дело не дойдёт.
 */
export function* evaluateIter(
  content: ContentIndex,
  population: Population,
  layout: Layout,
  wave: number,
  budget: EvalBudget,
): Generator<void, Fitness[], void> {
  const biome = content.biomes[layout.biome];
  if (biome === undefined) throw new Error(`evaluate: биом «${layout.biome}» не найден в контенте`);
  if (budget.only !== 'all') {
    // Ступень D90 требует проверки пригодности родительских оценок: неизменная расстановка ещё не
    // означает те же оценочные сиды (D208). Ветка — T-1.17, и молча считать всех вместо потомков
    // нельзя: это была бы другая ступень при том же числе в чекпоинте реплея.
    throw new Error(`evaluate: ступень only='${budget.only}' — T-1.17 (правило D90), в фазе 0 оценка идёт по всем`);
  }
  if (budget.seeds.length === 0) throw new RangeError('evaluate: список сидов пуст (D208)');
  const expectedRuns = population.size * budget.seeds.length;
  if (budget.runs !== expectedRuns) {
    throw new RangeError(
      `evaluate: runs = ${budget.runs}, а инвариант D208 требует ${expectedRuns} = ${population.size} геномов × ` +
        `${budget.seeds.length} сидов`,
    );
  }

  // `T_norm` берётся ТОЙ ЖЕ функцией, которой телеметрия срезает числитель `lifetime_n` поштучно
  // (D205): второй читатель ручки разошёлся бы с первым при первой же калибровке дня 8, и
  // `lifetime_n` перевалило бы за единицу молча — разбор при самой `lifetimeNormTicks`.
  const tNorm = lifetimeNormTicks(content, biome);
  const bEval = evalBiomass(content.tuning, wave);
  const scale = fitnessScale(content.tuning.fitnessWeights);

  const out: Fitness[] = new Array<Fitness>(population.size);
  for (let slot = 0; slot < population.size; slot++) {
    const genome = genomeAt(population, slot);
    if (genome[GENE.decoy] > 0) {
      // Смешанная группа приманок (правило 11 C5, §8.6) — фаза 2: ген заперт в прототипе, ветка
      // недостижима. Запирает его `lockedGenes`, а не эта функция, поэтому промах обязан быть
      // громким: однородная группа приманок ничего не «оттягивает» и даёт систематически неверную
      // приспособленность — молча.
      throw new Error(`evaluate: слот ${slot} несёт decoy — смешанная группа оценки это фаза 2 (§8.6, C5 правило 11)`);
    }
    const n = Math.max(1, Math.trunc(bEval / creatureCost(content, genome)));

    // Телеметрия суммируется по сидам и служит только отчёту (D206); каждая запись своей длины и
    // своя (D208) — общего замороженного экземпляра в ядре нет.
    const telemetry = emptyTelemetry(layout, biome);
    let sumValue = 0;
    let sumCore = 0;
    let sumProgress = 0;
    let sumLifetime = 0;
    let sumAbsorbed = 0;
    let penalty = 0;

    for (const seed of budget.seeds) {
      const run = evalRun(content, layout, genome, n, biome, wave, seed);
      const f = scoreFitness(content, run, genome, n, tNorm);
      sumValue += f.value;
      sumCore += f.coreDamage;
      sumProgress += f.progress;
      sumLifetime += f.lifetime;
      sumAbsorbed += f.absorbed;
      // Штраф агрегируется максимумом, а не суммой: он свойство худшего прогона, а не их сложения.
      penalty = Math.max(penalty, f.penalty);
      accumulate(telemetry, run.total);
      yield;
    }

    const runs = budget.seeds.length;
    out[slot] = {
      // Аномалия любого прогона обнуляет итоговую оценку (§8.17, D206) — среднее из нулей и
      // ненулей ноль не даёт, поэтому правило стоит здесь, а не только внутри прогона.
      value: penalty >= scale ? 0 : Math.trunc(sumValue / runs),
      coreDamage: Math.trunc(sumCore / runs),
      progress: Math.trunc(sumProgress / runs),
      lifetime: Math.trunc(sumLifetime / runs),
      absorbed: Math.trunc(sumAbsorbed / runs),
      penalty,
      telemetry,
    };
  }
  return out;
}

/**
 * Оценка популяции целиком — публичная сигнатура §8.17: полный прогон генератора без уступок.
 *
 * Заголовок §8.17 всё ещё называет пятым параметром `seeds`, а тело того же раздела принимает
 * `budget` (дефект документа Y03); спор решает журнал — D93, берётся `EvalBudget`.
 *
 * @param wave **целевая** волна `w + 1` (D202): потомство оценивается против бюджета той волны,
 *             куда оно пойдёт
 */
export function evaluate(
  content: ContentIndex,
  population: Population,
  layout: Layout,
  wave: number,
  budget: EvalBudget,
): Fitness[] {
  const iterator = evaluateIter(content, population, layout, wave, budget);
  let step = iterator.next();
  while (step.done !== true) step = iterator.next();
  return step.value;
}
