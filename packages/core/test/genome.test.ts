/**
 * T-0.3.2 · нормализация генома и потолок адаптации; T-0.3.3 · популяция и оператор мутации.
 *
 * Файл завела T-0.3.2, второй блок дописала T-0.3.3 (её преамбула — перед своим `describe`).
 *
 * Два теста критерия карточки стоят первыми и названы дословно её формулировками («сумма
 * стойкостей не выше 1.6», «стоимость генома после нормализации не выше половины бюджета оценки»);
 * остальные закрывают то, чего критерий не видит, а именно — все четыре ловушки D203 и D204:
 *
 * - **знак запаса.** Прежняя формула D131 («допустимое минус текущее») при нарушении даёт
 *   отрицательный запас и превращает мутацию `+200` при пределе 1600 и базе 1500 в `−100` вместо
 *   `+100`, то есть меняет знак вместо сокращения. Тест на этот случай назван D203 обязательным;
 * - **выбор гена.** Возвращается мутация, которая усугубляет конкретное нарушение, а не та, у
 *   которой наибольшая `|delta|`: наибольшая может быть смягчающей, и её возврат нарушение усилит.
 *   Тест строит ровно такую расстановку — смягчающая дельта 300 против двух усугубляющих по 200;
 * - **конечность.** Сертификат завершения — сумма модулей дельт по мутировавшим генам; каждое
 *   исправление её строго уменьшает, нулевое состояние есть родитель. Тест показывает и сходимость
 *   к родителю (запас нулевой и запас отрицательный), и многошаговый случай с четырьмя
 *   исправлениями подряд;
 * - **правило 9 после сокращения дельты (D204).** Сокращение возвращает `choke_pause` в
 *   подпороговую полосу уже после первой проверки порога, и ген обязан обнулиться там же, а не
 *   уехать в волну «поведением даром». Проверяется в обеих формах: у полной — сокращением по
 *   потолку адаптации, у мутации — по стоимости.
 *
 * Правило 8 (потолок адаптации) в день 3 действовало только в `normalizeFull` — так его называет
 * порядок D203; в `normalizeMutation` его подключил T-0.8.2, а тест на 1 000 поколений и границы
 * D203 с правилом 8 живут в `ceiling.test.ts`. Здесь проверяется порядок правил и то, что обе формы
 * применяют правило 8 одинаково там, где родитель — дикий тип.
 *
 * Эталоны выписаны числами и посчитаны по документам вручную, а не тем же кодом, который
 * проверяется (режим ядра §17.2 действует и на `test/**`). Числа взяты из `genes.json` через C5:
 * диапазоны 1400 / 3500 / 800 / 1300 / 3000 / 30, умолчания 1000 / 0 / 2, пороги флаговых генов
 * 300 / 100 / 500 промилле, стоимости `8·(v−1)`, `25·v²`, `0.6·v` и `flat` 1 у флаговых.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT } from '../src/content/biome';
import type { ContentIndex, GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { Genome } from '../src/genome/genome';
import { GENE, genomeAt, toStorage, wildTypeGenome } from '../src/genome/genome';
import type { Fitness } from '../src/evolve/fitness';
import { UNEVALUATED } from '../src/evolve/fitness';
import type { MutationBudget, Population } from '../src/evolve/population';
import { budgetFromTuning, copyGenome, emptyPopulation, initialPopulation, mutateInto } from '../src/evolve/population';
import type { GenomeLimits } from '../src/genome/normalize';
import { ceiling, deviationSumPermille, normalizeFull, normalizeMutation } from '../src/genome/normalize';
import { hash64lite } from '../src/hash/fnv';
import { creatureCost } from '../src/genome/phenotype';
import type { Rng } from '../src/rng/sfc32';
import { stream } from '../src/rng/sfc32';
import { emptyTelemetry } from '../src/sim/telemetry';

import { testBiome, testContent, testLayout } from './fixtures/wave';

const content: ContentIndex = testContent;
/**
 * Амплитуда мутаций в тестах оператора и нормализатора, промилле, — третий вход ограничений по D223.
 *
 * Задана числом, а не читается из `tuning.json`: ожидания этого файла выписаны вручную под
 * `cap = trunc(250 × range / 1000)` (`+105`, `+210`, `+350`, `1375`, эталон стартовой популяции), и
 * проверяют они правило оператора, а не строку C9. Пересчёт строк (D334, калибровка T-0.8.7) не
 * должен их двигать. До D334 число совпадало с амплитудой `outbreak`; чтение строк из ручек держит
 * отдельный тест «бюджет мутаций читается только из ветки difficulty».
 */
const OPERATOR_AMPLITUDE = 250;

/**
 * Ограничения, которые заведомо не мешают: потолок адаптации на максимуме §8.18 (6.0) и предел
 * стоимости выше любого генома фазы 0. Нужны там, где тест изолирует одно правило: с настоящими
 * ограничениями волны 1 «сумму стойкостей» первым же поправило бы правило 7.
 */
const LOOSE: GenomeLimits = { ceilingPermille: 6000, maxCost: 1000, amplitudePermille: OPERATOR_AMPLITUDE };

/**
 * Предел стоимости по правилу 7 на минимальном бюджете оценки: `floor(B_eval / 2)` при
 * `B_eval = max(60, …)`, то есть `floor(60 / 2) = 30`. Число берётся из ручек (`evalBudgetMin`), а
 * не пишется литералом; сам `B_eval` считает `evaluate` (T-0.3.4) и передаёт сюда уже готовым (D202).
 */
const MIN_EVAL_MAX_COST = Math.trunc(content.tuning.evolution.evalBudgetMin / 2);

/** Ограничения волны 1: потолок адаптации от завершённой волны 0 и предел стоимости на `B_eval` 60. */
const WAVE1: GenomeLimits = {
  ceilingPermille: ceiling(content.tuning, 0),
  maxCost: MIN_EVAL_MAX_COST,
  amplitudePermille: OPERATOR_AMPLITUDE,
};

/** Геном с заданными значениями поверх дикого типа — вход обоих видов нормализации. */
function genomeWith(edits: readonly (readonly [number, number])[]): Genome {
  const g = wildTypeGenome(content);
  for (const [index, value] of edits) g[index] = value;
  return g;
}

/**
 * Популяция из двух слотов: 0 — родитель, 1 — потомок, полученный из него дельтами `edits`.
 *
 * Форма ровно та, в которой нормализацию зовёт `evolve` (§8.17): потомок уже скопирован в слот, а
 * `mutated` содержит индексы мутировавших генов и `−1` в незанятых местах (§7.5).
 */
function mutation(
  parent: Genome,
  edits: readonly (readonly [number, number])[],
): { pop: { genomes: Int32Array }; child: Genome; mutated: Int8Array } {
  const genomes = new Int32Array(2 * GENE_COUNT);
  genomes.set(parent, 0);
  genomes.set(parent, GENE_COUNT);
  const pop = { genomes };
  const child = genomeAt(pop, 1);
  const mutated = new Int8Array(3).fill(-1);
  for (let k = 0; k < edits.length; k++) {
    const [index, delta] = edits[k];
    child[index] += delta;
    mutated[k] = index;
  }
  return { pop, child, mutated };
}

/** Сумма трёх стойкостей — величина ограничения 2 C5 в единицах хранения. */
function resistSum(g: Genome): number {
  return g[GENE.resist_kinetic] + g[GENE.resist_oxidative] + g[GENE.resist_enzymatic];
}

describe('T-0.3.2 · нормализация генома', () => {
  it('сумма стойкостей не выше 1.6', () => {
    // Нормализация мутации: родитель на 1500 из 1600, мутация `+200` по третьей стойкости.
    // Запас 100 из вклада 200 → дельта сокращается вдвое, до `+100`, и сумма садится ровно на предел.
    const parent = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 700],
    ]);
    const { pop, child, mutated } = mutation(parent, [[GENE.resist_enzymatic, 200]]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    expect(child[GENE.resist_enzymatic]).toBe(100);
    expect(resistSum(child)).toBe(1600);

    // Полная нормализация: три стойкости на верхней границе (2400 из 1600) масштабируются
    // пропорционально — `trunc(800 × 1600 / 2400)` = 533 у каждой (C5, правило 2).
    const wide = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 800],
      [GENE.resist_enzymatic, 800],
    ]);
    normalizeFull(content, wide, LOOSE);
    expect(wide[GENE.resist_kinetic]).toBe(533);
    expect(wide[GENE.resist_oxidative]).toBe(533);
    expect(wide[GENE.resist_enzymatic]).toBe(533);
    expect(resistSum(wide)).toBeLessThanOrEqual(1600);
  });

  it('стоимость генома после нормализации не выше половины бюджета оценки', () => {
    expect(MIN_EVAL_MAX_COST).toBe(30);

    // Мутация `hp` до верхней границы стоит 34 биомассы при пределе 30. База (родитель по `hp`) —
    // 10, вклад 24, запас 20 → `trunc(3000 × 20 / 24)` = 2500, то есть `hp` 3.5 и стоимость ровно 30.
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [[GENE.hp, 3000]]);
    normalizeMutation(content, pop, 1, 0, mutated, WAVE1);
    expect(child[GENE.hp]).toBe(3500);
    expect(creatureCost(content, child)).toBe(30);
    expect(creatureCost(content, child)).toBeLessThanOrEqual(WAVE1.maxCost);

    // Полная нормализация дорогого генома: `hp` 4.0, `size` 2.0, оболочка 30 — 52 биомассы.
    const heavy = genomeWith([
      [GENE.hp, 4000],
      [GENE.size, 2000],
      [GENE.armor_shell, 30],
    ]);
    // Правило 3 уменьшает `size`, затем `hp` — порядок задан C5 явно, и он не совпадает с общим
    // правилом D203 «наибольший вклад»: по вкладу первым пошёл бы `hp`. Дальше правило 7 возвращает
    // `hp` к умолчанию (запас отрицательный) и урезает оболочку, правило 8 — оболочку ещё раз.
    normalizeFull(content, heavy, WAVE1);
    expect(heavy[GENE.size]).toBe(1500);
    expect(heavy[GENE.hp]).toBe(1000);
    expect(heavy[GENE.armor_shell]).toBe(18);
    expect(creatureCost(content, heavy)).toBeLessThanOrEqual(WAVE1.maxCost);
    expect(deviationSumPermille(content, heavy)).toBeLessThanOrEqual(WAVE1.ceilingPermille);
    expect(heavy[GENE.hp] * heavy[GENE.size]).toBeLessThanOrEqual(6_000_000);
  });

  it('запас считается от кандидата с возвращённым геном, а не как «допустимое минус текущее»', () => {
    // Ловушка D203 дословно: предел 1600, база 1500, мутация `+200`. Прежняя формула дала бы
    // `1600 − 1700 = −100`, то есть сменила бы знак; правильный ответ — `+100`.
    const parent = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 700],
    ]);
    const { pop, child, mutated } = mutation(parent, [[GENE.resist_enzymatic, 200]]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    expect(child[GENE.resist_enzymatic]).toBe(100);
    expect(child[GENE.resist_enzymatic]).toBeGreaterThan(0);
  });

  it('возвращается мутация, усугубляющая нарушение, а не наибольшая по модулю дельта', () => {
    // Родитель ровно на пределе (600 + 600 + 400 = 1600). Мутации: `+200`, `+200` и `−300`.
    // Наибольшая по модулю — третья, но она нарушение СМЯГЧАЕТ, и её возврат поднял бы сумму до
    // 2000. Усугубляют первые две, вклад у них равный, вторичный ключ — меньший индекс гена.
    const parent = genomeWith([
      [GENE.resist_kinetic, 600],
      [GENE.resist_oxidative, 600],
      [GENE.resist_enzymatic, 400],
    ]);
    const { pop, child, mutated } = mutation(parent, [
      [GENE.resist_kinetic, 200],
      [GENE.resist_oxidative, 200],
      [GENE.resist_enzymatic, -300],
    ]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    expect(child[GENE.resist_enzymatic]).toBe(100);
    expect(child[GENE.resist_kinetic]).toBe(700);
    expect(child[GENE.resist_oxidative]).toBe(800);
    expect(resistSum(child)).toBe(1600);
  });

  it('усугубляющие гены ранжируются по вкладу в нарушение, а не по |delta|', () => {
    // D221: ранг один на обе формы — наибольший ВКЛАД в конкретное нарушение. Прежняя редакция C5
    // давала форме мутации свой ранг, по `|delta|`, и он сравнивал величины в единицах ХРАНЕНИЯ:
    // непрерывный ген в промилле против целочисленного в штуках. Предельный шаг за поколение у
    // `speed` — 350, у `armor_shell` — 7, то есть непрерывный ген почти всегда «изменился сильнее»
    // не потому, что это правда про игру.
    //
    // Расстановка разводит два ранга: `speed` +0.1 — дельта 100, вклад 2 биомассы; `armor_shell`
    // +10 — дельта 10, вклад 6. Оба усугубляют одно нарушение правила 7, и отбор D203 их не
    // различает.
    const COST_17: GenomeLimits = { ceilingPermille: 6000, maxCost: 17, amplitudePermille: OPERATOR_AMPLITUDE };
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [
      [GENE.speed, 100],
      [GENE.armor_shell, 10],
    ]);
    // Дикий тип стоит 10; `+1.5` за скорость и `+6.0` за оболочку дают 17.5 → 18 при пределе 17.
    expect(creatureCost(content, child)).toBe(18);

    normalizeMutation(content, pop, 1, 0, mutated, COST_17);
    // По вкладу берётся `armor_shell`: база (потомок без этой мутации) стоит 12, вклад 6, запас 5 →
    // `trunc(10 × 5 / 6)` = 8. Скорость остаётся нетронутой.
    expect(child[GENE.armor_shell]).toBe(8);
    expect(child[GENE.speed]).toBe(1100);
    expect(creatureCost(content, child)).toBe(16);
    // Ранг по `|delta|` дал бы другой геном: `speed` 1050 при оболочке 10 и стоимости 17.
    expect(child[GENE.armor_shell]).not.toBe(10);
  });

  it('вторичный ключ выбора гена — индекс гена, а не порядок розыгрыша', () => {
    // Ранги равны — обе дельты `+200`, вклады тоже по 200, — и различает кандидатов только
    // вторичный ключ §17.2. `mutated` заполнен ПО УБЫВАНИЮ индекса: порядок в нём задаёт розыгрыш
    // `pickDistinct` (§8.17), и опора на него привязала бы нормализацию к потоку ГСЧ.
    const parent = genomeWith([
      [GENE.resist_kinetic, 500],
      [GENE.resist_oxidative, 500],
      [GENE.resist_enzymatic, 400],
    ]);
    const { pop, child, mutated } = mutation(parent, [
      [GENE.resist_oxidative, 200],
      [GENE.resist_kinetic, 200],
    ]);
    expect(Array.from(mutated)).toEqual([GENE.resist_oxidative, GENE.resist_kinetic, -1]);

    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    // Сумма 1800 при пределе 1600. Сокращается ген с МЕНЬШИМ индексом — `resist_kinetic`: его база
    // 1600, запас 0, дельта обнуляется, и одного исправления хватает. Взяв первого встреченного,
    // нормализация урезала бы `resist_oxidative` и дала бы зеркальный геном.
    expect(child[GENE.resist_kinetic]).toBe(500);
    expect(child[GENE.resist_oxidative]).toBe(700);
    expect(resistSum(child)).toBe(1600);
  });

  it('потолок адаптации действует и в нормализации мутации, и в полной: правило 8 подключено (T-0.8.2)', () => {
    // Мутация выводит геном за потолок адаптации волны 0 (1000 ‰), но правил 2, 3 и 7 не нарушает.
    // До T-0.8.2 порядок D203 держал правило 8 только у ПОЛНОЙ нормализации, и этот тест требовал,
    // чтобы потомок вышел из `normalizeMutation` нетронутым: так день 8 не получил бы вакуумно-зелёный
    // старт, если бы правило подключили раньше времени. Теперь он стоит на обороте — потомок обязан
    // быть зажат, а выключенное правило 8 у любой из двух форм красит свою половину.
    const NO_COST_LIMIT: GenomeLimits = {
      ceilingPermille: ceiling(content.tuning, 0),
      maxCost: 1000,
      amplitudePermille: OPERATOR_AMPLITUDE,
    };
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [
      [GENE.speed, 1000],
      [GENE.hp, 3000],
    ]);
    // `1000 / 1400` = 714 ‰ и `3000 / 3500` = 857 ‰ — вместе 1571 ‰ при потолке 1000 ‰.
    expect(deviationSumPermille(content, child)).toBe(1571);

    // Форма мутации: `hp` — наибольший вклад, база без него 714, запас 286 → `trunc(3000 × 286 / 857)`
    // = 1001, и сумма садится ровно на потолок; `speed` не тронут.
    normalizeMutation(content, pop, 1, 0, mutated, NO_COST_LIMIT);
    expect(child[GENE.speed]).toBe(2000);
    expect(child[GENE.hp]).toBe(2001);
    expect(deviationSumPermille(content, child)).toBe(1000);

    // Та же расстановка под полной нормализацией (родитель — дикий тип) даёт тот же геном: обе
    // формы применяют правило 8 одной формулой D203.
    const full = genomeWith([
      [GENE.speed, 2000],
      [GENE.hp, 4000],
    ]);
    normalizeFull(content, full, NO_COST_LIMIT);
    expect(full[GENE.hp]).toBe(2001);
    expect(deviationSumPermille(content, full)).toBe(1000);
  });

  it('полная нормализация правит любой из 22 генов', () => {
    // Правимый набор полной нормализации — все 22 гена; тест «дикий тип ничего не меняет» его не
    // держит, потому что дикий тип не отклоняется ни по одному гену, и усечённый набор ведёт себя
    // на нём точно так же. Потолок 0 ‰ делает нарушением ЛЮБОЕ отклонение, поэтому каждый ген
    // обязан вернуться к умолчанию поодиночке: выпадет один индекс — покраснеет его итерация.
    const ZERO_CEILING: GenomeLimits = { ceilingPermille: 0, maxCost: 1000, amplitudePermille: OPERATOR_AMPLITUDE };
    const wild = wildTypeGenome(content);
    for (let i = 0; i < GENE_COUNT; i++) {
      const gene = content.genes[i];
      // Значение подальше от умолчания: верхняя граница диапазона, а у гена с умолчанием на ней —
      // нижняя. Ни одно из них не нарушает правил 2, 3 и 7 в одиночку.
      const far = toStorage(gene.default === gene.max ? gene.min : gene.max, gene.scale);
      const g = genomeWith([[i, far]]);
      expect(g[i]).not.toBe(wild[i]);
      expect(deviationSumPermille(content, g)).toBeGreaterThan(0);

      normalizeFull(content, g, ZERO_CEILING);
      expect(Array.from(g)).toEqual(Array.from(wild));
    }
  });

  it('флаговый ген не съезжает под порог: гасится в пределах потолка шага, иначе мутация отклоняется', () => {
    const wild = wildTypeGenome(content);

    // Родитель на нуле, мутация `+200` не дотянула до порога 300 → ген обнуляется (правило 9),
    // и это укладывается в разрешённую амплитуду: |0 − 0| = 0 не больше |200|.
    const up = mutation(wild, [[GENE.choke_pause, 200]]);
    normalizeMutation(content, up.pop, 1, 0, up.mutated, WAVE1);
    expect(up.child[GENE.choke_pause]).toBe(0);

    // Родитель выше порога, мутация `−150` роняет ген в полосу 0–300. Родительские 400 укладываются
    // в предельный шаг за поколение (`trunc(250 × 3000 / 1000)` = 750), поэтому ген ГАСИТСЯ — D223.
    // Прежнее прочтение мерило разрешённое уже разыгранной дельтой и здесь мутацию отклоняло,
    // оставляя 400; из-за этого ген-выключатель залипал, а слот мутационного бюджета тратился
    // вхолостую. Это и есть класс, на котором два прочтения расходятся: родитель выше порога, но не
    // выше потолка шага, а мутация роняет ген в полосу `(0, порог)`.
    const parent = genomeWith([[GENE.choke_pause, 400]]);
    expect(Math.trunc((OPERATOR_AMPLITUDE * content.GENE_RANGE[GENE.choke_pause]) / 1000)).toBe(750);
    const down = mutation(parent, [[GENE.choke_pause, -150]]);
    normalizeMutation(content, down.pop, 1, 0, down.mutated, WAVE1);
    expect(down.child[GENE.choke_pause]).toBe(0);

    // А вот выше потолка шага мутация по-прежнему отклоняется: родитель 900 при потолке 750 одним
    // касанием не гасится, иначе прыжок вышел бы за объявленную амплитуду (P6).
    const high = genomeWith([[GENE.choke_pause, 900]]);
    const far = mutation(high, [[GENE.choke_pause, -650]]);
    normalizeMutation(content, far.pop, 1, 0, far.mutated, WAVE1);
    expect(far.child[GENE.choke_pause]).toBe(900);

    // Родитель 0.1 — сам в подпороговой полосе (нормализация его туда не заводит, но геном приходит
    // и из импорта, и из реплея); мутация `+100` оставляет потомка на 200, тоже ниже порога.
    // Родительские 100 укладываются в потолок 750, поэтому ген гасится, а не уезжает в волну
    // подпороговым — то есть с поведением даром, ровно тем случаем, ради которого D204 и добавил
    // порог в `derivePhenotype`.
    const inBand = genomeWith([[GENE.choke_pause, 100]]);
    const equal = mutation(inBand, [[GENE.choke_pause, 100]]);
    normalizeMutation(content, equal.pop, 1, 0, equal.mutated, WAVE1);
    expect(equal.child[GENE.choke_pause]).toBe(0);

    // Ровно в ноль — переход разрешён и при любом прочтении: ген и так приходит на ноль.
    const toZero = mutation(parent, [[GENE.choke_pause, -400]]);
    normalizeMutation(content, toZero.pop, 1, 0, toZero.mutated, WAVE1);
    expect(toZero.child[GENE.choke_pause]).toBe(0);

    // Выше порога ген живёт как есть: правило 9 трогает только подпороговую полосу.
    const above = mutation(parent, [[GENE.choke_pause, 100]]);
    normalizeMutation(content, above.pop, 1, 0, above.mutated, WAVE1);
    expect(above.child[GENE.choke_pause]).toBe(500);

    // Полная нормализация порог применяет без оглядки на амплитуду: родителя у неё нет.
    const imported = genomeWith([[GENE.choke_pause, 250]]);
    normalizeFull(content, imported, WAVE1);
    expect(imported[GENE.choke_pause]).toBe(0);
  });

  it('правило 9 применяется после сокращения дельты, а не только после мутации', () => {
    // Полная нормализация, правило 8. `choke_pause` = 2.0 с при потолке адаптации 90 ‰: вклад
    // 666 ‰, запас 90 → дельта садится до `trunc(2000 × 90 / 666)` = 270, то есть НИЖЕ порога 300.
    // Проверка порога после мутации это уже прошла, и без второй проверки ген уехал бы в волну с
    // поведением даром (D204).
    const tight: GenomeLimits = {
      ceilingPermille: 90,
      maxCost: MIN_EVAL_MAX_COST,
      amplitudePermille: OPERATOR_AMPLITUDE,
    };
    const imported = genomeWith([[GENE.choke_pause, 2000]]);
    normalizeFull(content, imported, tight);
    expect(imported[GENE.choke_pause]).toBe(0);
    expect(deviationSumPermille(content, imported)).toBeLessThanOrEqual(90);

    // То же самое в форме мутации — той, что работает 48 раз на поколение, и с T-0.8.2 правилом 8:
    // мутация `choke_pause` с 0 до 2.0 сокращается до 270, падает под порог 300 и возвращается к
    // родителю — к нулю.
    const fromParent = mutation(wildTypeGenome(content), [[GENE.choke_pause, 2000]]);
    normalizeMutation(content, fromParent.pop, 1, 0, fromParent.mutated, tight);
    expect(fromParent.child[GENE.choke_pause]).toBe(0);

    // Вторая ветвь — через правило 7: дельту сокращает предварительная поправка к пределу стоимости,
    // а на штатной стоимости `choke_pause` (ступенька высотой 1) сокращение всегда даёт либо
    // родителя, либо исходную дельту — подпороговой полосы не бывает. Поэтому стоимость гена здесь
    // линейна: форма `k·v` не выдумана (ею живут `decoy`, `swarm`, `toxin` C5), а величина подобрана
    // так, чтобы запас оказался мал.
    const linear = JSON.parse(JSON.stringify(genesJson)) as Record<string, GeneJson>;
    linear['gene:choke_pause'].cost = { k: 10, pow: 1, offset: 0, flat: 0, onlyAbove: 0 };
    const linearContent = loadContent({
      biomes: biomesJson as unknown as Record<string, BiomeJson>,
      towers: towersJson as unknown as Record<string, TowerJson>,
      genes: linear,
      tuning: tuningJson as unknown as TuningJson,
    });

    // Дикий тип стоит 10, `choke_pause` = 2.0 добавляет 20 → 30 при пределе 12. Вклад 20, запас 2,
    // предварительная поправка даёт `trunc(2000 × 2 / 20)` = 200 — подпороговая полоса. Без второй
    // проверки порога ген остался бы на 200: стоимость 12 в предел укладывается, и цикл встал бы.
    const budgetPop = new Int32Array(2 * GENE_COUNT);
    const wild = wildTypeGenome(linearContent);
    budgetPop.set(wild, 0);
    budgetPop.set(wild, GENE_COUNT);
    const pop = { genomes: budgetPop };
    const child = genomeAt(pop, 1);
    child[GENE.choke_pause] = 2000;
    const mutated = new Int8Array(3).fill(-1);
    mutated[0] = GENE.choke_pause;
    normalizeMutation(linearContent, pop, 1, 0, mutated, {
      ceilingPermille: 6000,
      maxCost: 12,
      amplitudePermille: OPERATOR_AMPLITUDE,
    });
    expect(child[GENE.choke_pause]).toBe(0);
    expect(creatureCost(linearContent, child)).toBe(10);
  });

  it('цикл нормализации конечен, а худший случай сходится к родителю', () => {
    // Запас ноль: родитель уже на пределе, любая усугубляющая дельта сокращается до нуля.
    const atLimit = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 800],
    ]);
    const tight = mutation(atLimit, [[GENE.resist_enzymatic, 400]]);
    normalizeMutation(content, tight.pop, 1, 0, tight.mutated, LOOSE);
    expect(Array.from(tight.child)).toEqual(Array.from(atLimit));

    // Запас отрицательный: родитель нарушает ограничение сам (импорт, реплей, ручной геном).
    // Сокращать нечего, и нормализация мутации возвращает родителя, а не сбрасывает геном в
    // дикий тип — это две разные операции (D203).
    const broken = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 800],
      [GENE.resist_enzymatic, 200],
    ]);
    const worse = mutation(broken, [[GENE.resist_enzymatic, 100]]);
    normalizeMutation(content, worse.pop, 1, 0, worse.mutated, LOOSE);
    expect(Array.from(worse.child)).toEqual(Array.from(broken));
    expect(resistSum(worse.child)).toBe(1800);

    // Многошаговый случай: родитель на 0.5 + 0.5 по двум стойкостям, мутация `resist_enzymatic`
    // +0.7, `hp` +2.5, `size` +1.0 нарушает сразу правила 2, 3 и 7. Исправления идут по одному,
    // ограничения перепроверяются после каждого, и их пять при трёх мутировавших генах — то есть
    // предела в три прохода нет (D203). Ранг — наибольший вклад в нарушение, один на обе формы (D221):
    //
    //   1. правило 2: сумма 1700 при пределе 1600. Усугубляет её одна стойкость — у `hp` и `size`
    //      вклад в сумму стойкостей нулевой: база 1000, вклад 700, запас 600 →
    //      `trunc(700 × 600 / 700)` = 600, стойкость садится ровно на предел;
    //   2. правило 3: 3500 × 2000 = 7·10⁶ при пределе 6·10⁶. Вклады 5·10⁶ у `hp` против 3.5·10⁶ у
    //      `size` → берётся `hp`: база 2·10⁶, запас 4·10⁶ → `trunc(2500 × 4 / 5)` = 2000, `hp` 3.0;
    //   3. правило 7: стоимость 56 при пределе 30. Наибольший вклад у `hp` (16 против 9 и 8), но
    //      запас отрицательный (30 − 40) → `hp` возвращается к родителю;
    //   4. правило 7: стоимость 40. Вклад стойкости 9 против 8 у `size`, запас снова отрицательный
    //      (30 − 31) → стойкость к родителю;
    //   5. правило 7: стоимость 31, остался `size`: база 23, вклад 8, запас 7 →
    //      `trunc(1000 × 7 / 8)` = 875, и стоимость садится на 30 = 10 + 6.25 + 6.25 + 7.0.
    const parent = genomeWith([
      [GENE.resist_kinetic, 500],
      [GENE.resist_oxidative, 500],
    ]);
    const many = mutation(parent, [
      [GENE.resist_enzymatic, 700],
      [GENE.hp, 2500],
      [GENE.size, 1000],
    ]);
    // Потолок адаптации здесь намеренно не связывает (`LOOSE`, 6000 ‰): родитель с двумя стойкостями
    // по 0.5 — это 1250 ‰, волне 1 не по карману, а проверяется предел стоимости — он настоящий.
    const costOnly: GenomeLimits = {
      ceilingPermille: LOOSE.ceilingPermille,
      maxCost: MIN_EVAL_MAX_COST,
      amplitudePermille: OPERATOR_AMPLITUDE,
    };
    normalizeMutation(content, many.pop, 1, 0, many.mutated, costOnly);
    expect(many.child[GENE.resist_enzymatic]).toBe(0);
    expect(many.child[GENE.hp]).toBe(1000);
    expect(many.child[GENE.size]).toBe(1875);
    expect(resistSum(many.child)).toBeLessThanOrEqual(1600);
    expect(many.child[GENE.hp] * many.child[GENE.size]).toBeLessThanOrEqual(6_000_000);
    expect(creatureCost(content, many.child)).toBe(30);
    expect(creatureCost(content, many.child)).toBeLessThanOrEqual(WAVE1.maxCost);
  });

  it('сертификат считает модули дельт, а не их знаковую сумму', () => {
    // D203 дословно: «сертификат завершения — сумма МОДУЛЕЙ дельт по мутировавшим генам». Со
    // знаковой суммой три мутации разных знаков гасят друг друга (`800 − 400 − 500 = −100`),
    // сертификат выходит неположительным, цикл правил 2/3/7 не запускается ВООБЩЕ, и недопустимый
    // геном принимается целиком. Ни одно из отдельных правил при этом не ломается — ломается
    // условие входа в цикл, поэтому расстановка обязана нарушать ограничение И иметь
    // разнознаковые дельты одновременно.
    const parent = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 800],
    ]);
    const { pop, child, mutated } = mutation(parent, [
      [GENE.resist_enzymatic, 800],
      [GENE.speed, -400],
      [GENE.hp, -500],
    ]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    // Две стойкости родителя уже дают 1600, запас третьей нулевой → она возвращается к родителю.
    expect(child[GENE.resist_enzymatic]).toBe(0);
    expect(resistSum(child)).toBe(1600);
    expect(resistSum(child)).toBeLessThanOrEqual(1600);
    // Отрицательные дельты ни одного ограничения не нарушают и остаются как есть: сокращается
    // только та мутация, которая нарушение усугубляет.
    expect(child[GENE.speed]).toBe(600);
    expect(child[GENE.hp]).toBe(500);
  });

  it('нарушение принёс родитель: возвращается родитель, а не дикий тип', () => {
    // Единственная ветка, где две формы нормализации расходятся наблюдаемо (D203: «крайний
    // допустимый результат — возврат родителя», «нормализация мутации не вправе сбрасывать геном
    // в дикий тип»). Чтобы в неё попасть, нарушение обязан принести САМ родитель, а ни один
    // мутировавший ген не должен его усугублять: тогда сокращать нечего и работает только
    // возврат к базовому геному.
    //
    // Родитель: 800 + 800 + 200 = 1800 при пределе 1600 (импорт, реплей, ручной геном — своей
    // нормализации такой геном не проходил). Мутация — `speed +100`, к сумме стойкостей
    // отношения не имеющая.
    const parent = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 800],
      [GENE.resist_enzymatic, 200],
      [GENE.speed, 1700],
    ]);
    const { pop, child, mutated } = mutation(parent, [[GENE.speed, 100]]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    // Возврат к РОДИТЕЛЮ: 1700. Сброс в дикий тип дал бы 1000 — и был бы другой операцией.
    expect(child[GENE.speed]).toBe(1700);
    expect(child[GENE.speed]).not.toBe(wildTypeGenome(content)[GENE.speed]);
    expect(Array.from(child)).toEqual(Array.from(parent));
    // Нарушение родителя нормализация мутации не чинит: чинить его — работа `normalizeFull`.
    expect(resistSum(child)).toBe(1800);
  });

  it('предварительная поправка проверяется настоящим ограничением, а не принимается на веру', () => {
    // D203: для нелинейной стоимости формула запаса — только предварительная поправка, после
    // которой ОБЯЗАТЕЛЬНА проверка действующим `creatureCost`. У контента фазы 0 все слагаемые
    // стоимости выпуклы по значению гена (`k·v`, `k·v²`, `max(floor, …)`), и на них поправка не
    // промахивается ни разу — то есть проверку нечем наблюдать, а незаметная проверка через
    // полгода исчезает при первой же правке. Поэтому здесь стоит контент, у которого стоимость
    // гена — ступенька: форма не выдуманная (`flat` + `onlyAbove` — это `choke_pause`, `tower_fear`
    // и `latency` C5), а только с большей высотой ступени, при которой запас перестаёт быть нулевым.
    const stepped = JSON.parse(JSON.stringify(genesJson)) as Record<string, GeneJson>;
    stepped['gene:camouflage'].cost = { k: 0, pow: 1, offset: 0, flat: 10, onlyAbove: 0.1 };
    const steppedContent = loadContent({
      biomes: biomesJson as unknown as Record<string, BiomeJson>,
      towers: towersJson as unknown as Record<string, TowerJson>,
      genes: stepped,
      tuning: tuningJson as unknown as TuningJson,
    });

    // Дикий тип стоит 10, ступенька добавляет 10 при `camouflage` ≥ 0.1, то есть от 100 в единицах
    // хранения. Предел 17: вклад 10, запас 7, предварительная поправка даёт 700 — и стоимость
    // по-прежнему 20, потому что 700 всё ещё выше порога ступеньки. Дальше идёт спуск, и он
    // приземляется на 99 — наибольшее значение, при котором ступенька не горит (D224). Без
    // проверки настоящего ограничения внутри исправления тот же геном пришёл бы к 81 (шесть
    // проходов внешнего цикла по формуле запаса) — разница наблюдаема, и ради неё D203 требует
    // именно проверки, а не веры в формулу.
    //
    // Эталон 99 закрепляет и сам шаг спуска: прежнее деление пополам давало 700 → 350 → 175 → 87 и
    // недобирало дюжину — тоже допустимо, но урезало мутацию сильнее необходимого. Двоичный поиск
    // находит границу ступеньки точно.
    const limits: GenomeLimits = { ceilingPermille: 6000, maxCost: 17, amplitudePermille: OPERATOR_AMPLITUDE };
    const genomes = new Int32Array(2 * GENE_COUNT);
    const parent = wildTypeGenome(steppedContent);
    genomes.set(parent, 0);
    genomes.set(parent, GENE_COUNT);
    const pop = { genomes };
    const child = genomeAt(pop, 1);
    child[GENE.camouflage] = 1000;
    const mutated = new Int8Array(3).fill(-1);
    mutated[0] = GENE.camouflage;
    normalizeMutation(steppedContent, pop, 1, 0, mutated, limits);
    expect(child[GENE.camouflage]).toBe(99);
    // И это именно максимум: на 100 ступенька загорается и предел перейдён.
    const atStep = genomeAt(pop, 1);
    atStep[GENE.camouflage] = 100;
    expect(creatureCost(steppedContent, atStep)).toBeGreaterThan(17);
    atStep[GENE.camouflage] = 99;
    expect(creatureCost(steppedContent, child)).toBeLessThanOrEqual(17);
  });

  it('нормализация мутации трогает только мутировавшие гены', () => {
    // Родитель далёк от дикого типа по семи генам; мутация нарушает правило 7, и её сокращение не
    // имеет права ни задеть соседние гены, ни свести геном к умолчаниям (D203: полная нормализация
    // и нормализация мутации — разные операции).
    const parent = genomeWith([
      [GENE.speed, 1700],
      [GENE.armor_shell, 10],
      [GENE.resist_signal, 500],
      [GENE.swarm, 400],
      [GENE.group_size, 5],
      [GENE.path_preference, -600],
      [GENE.mutability, 1400],
    ]);
    const { pop, child, mutated } = mutation(parent, [[GENE.hp, 2000]]);
    normalizeMutation(content, pop, 1, 0, mutated, WAVE1);
    for (let i = 0; i < GENE_COUNT; i++) {
      if (i !== GENE.hp) expect(child[i]).toBe(parent[i]);
    }
    expect(Array.from(child)).not.toEqual(Array.from(wildTypeGenome(content)));
  });

  it('неблагополучный родитель: правила 1 и 9 не чинят немутировавшие гены', () => {
    // Предыдущий тест проверяет контракт «только индексы из `mutated`» на благополучном родителе —
    // все гены в диапазоне, флаговые выше порога, — а там правила 1 и 9 молчат и на чужих генах:
    // клампить нечего и обнулять нечего. Наблюдаемым контракт становится только на родителе,
    // который сам ограничения нарушает (импорт, реплей, фаззинг дня 9): расширь набор правимых
    // генов до всех 22 — и нормализация мутации молча отредактирует чужой ген.
    //
    // Различает такое расширение здесь ОДНО правило 1, и это стоит сказать прямо. У правила 9
    // защиты две, и вторая срабатывает раньше набора: у немутировавшего гена `|value − baseline|`
    // равно нулю, проверка амплитуды в `applyFlagThreshold` не проходит никогда, и ген возвращается
    // к родителю даже в расширенном наборе. Строка про `choke_pause` ниже поэтому фиксирует
    // инвариант, а не ловит мутацию набора; поймает её `speed`.
    const parent = genomeWith([
      // Выше верхней границы 2.0 (правило 1) и НЕ мутировал.
      [GENE.speed, 2100],
      // В подпороговой полосе 0–0.3 (правило 9) и тоже НЕ мутировал.
      [GENE.choke_pause, 100],
    ]);
    const { pop, child, mutated } = mutation(parent, [[GENE.hp, 100]]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    expect(child[GENE.hp]).toBe(1100);
    expect(child[GENE.speed]).toBe(2100);
    expect(child[GENE.choke_pause]).toBe(100);
    for (let i = 0; i < GENE_COUNT; i++) {
      if (i !== GENE.hp) expect(child[i]).toBe(parent[i]);
    }
  });

  it('клампинг в диапазон трогает только мутировавшие гены', () => {
    // Правило 1: мутация вынесла `speed` за верхнюю границу 2.0 и `group_size` — за нижнюю 1.
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [
      [GENE.speed, 1500],
      [GENE.group_size, -5],
    ]);
    normalizeMutation(content, pop, 1, 0, mutated, LOOSE);
    expect(child[GENE.speed]).toBe(2000);
    expect(child[GENE.group_size]).toBe(1);
  });

  it('полная нормализация дикого типа ничего не меняет', () => {
    const wild = wildTypeGenome(content);
    const copy = wildTypeGenome(content);
    normalizeFull(content, copy, WAVE1);
    expect(Array.from(copy)).toEqual(Array.from(wild));
    expect(deviationSumPermille(content, copy)).toBe(0);
  });

  it('потолок адаптации растёт с завершённой волной и упирается в 6.0', () => {
    // `ceiling(w) = 1.0 + 0.15·w`, максимум 6.0 (§8.15, D17); аргумент — ЗАВЕРШЁННАЯ волна (D202).
    expect(ceiling(content.tuning, 0)).toBe(1000);
    expect(ceiling(content.tuning, 1)).toBe(1150);
    expect(ceiling(content.tuning, 5)).toBe(1750);
    expect(ceiling(content.tuning, 20)).toBe(4000);
    expect(ceiling(content.tuning, 34)).toBe(6000);
    expect(ceiling(content.tuning, 100)).toBe(6000);
  });

  it('сумма нормированных отклонений считается по всем 22 генам', () => {
    // Правило 8: `Σ |v − d| / range`. Диапазоны C5: `speed` 1.4, `hp` 3.5, стойкость 0.8,
    // `group_size` 7 (целый ген, `range = max − min`), `size` 1.3.
    expect(deviationSumPermille(content, wildTypeGenome(content))).toBe(0);
    expect(deviationSumPermille(content, genomeWith([[GENE.resist_kinetic, 800]]))).toBe(1000);
    expect(deviationSumPermille(content, genomeWith([[GENE.speed, 1700]]))).toBe(500);
    expect(deviationSumPermille(content, genomeWith([[GENE.speed, 300]]))).toBe(500);
    expect(deviationSumPermille(content, genomeWith([[GENE.group_size, 8]]))).toBe(857);
    expect(deviationSumPermille(content, genomeWith([[GENE.hp, 2750]]))).toBe(500);
    // Последний ген таблицы — `mutability`, диапазон 0.5–2.0: `|1750 − 1000| / 1500` = 500 ‰. Без
    // него цикл суммы можно укоротить на один индекс, и потолок адаптации разрешит бесплатное
    // отклонение ровно тому гену, который задаёт скорость самой эволюции.
    expect(deviationSumPermille(content, genomeWith([[GENE.mutability, 1750]]))).toBe(500);
    expect(
      deviationSumPermille(
        content,
        genomeWith([
          [GENE.speed, 1700],
          [GENE.group_size, 8],
          [GENE.resist_kinetic, 800],
        ]),
      ),
    ).toBe(2357);

    // Все двадцать два гена сразу, с разными слагаемыми: восемнадцать по 100 ‰ и четыре особых —
    // 200 и 300 по двум стойкостям, 142 у `group_size` (`|3 − 2| / 7`, целый ген) и 333 у
    // `split_on_death` (`1 / 3`). Сдвиг любой границы цикла меняет сумму, а не сохраняет её.
    const everyGene = genomeWith([
      [GENE.speed, 1140],
      [GENE.hp, 1350],
      [GENE.resist_kinetic, 80],
      [GENE.resist_oxidative, 160],
      [GENE.resist_enzymatic, 240],
      [GENE.group_size, 3],
      [GENE.path_preference, -200],
      [GENE.choke_pause, 300],
      [GENE.armor_shell, 3],
      [GENE.size, 1130],
      [GENE.regen, 400],
      [GENE.resist_signal, 80],
      [GENE.tower_fear, 100],
      [GENE.decoy, 100],
      [GENE.swarm, 100],
      [GENE.burrow, 100],
      [GENE.split_on_death, 1],
      [GENE.camouflage, 100],
      [GENE.spores, 100],
      [GENE.toxin, 100],
      [GENE.latency, 500],
      [GENE.mutability, 1150],
    ]);
    expect(deviationSumPermille(content, everyGene)).toBe(18 * 100 + 200 + 300 + 142 + 333);
  });
});

/**
 * T-0.3.3 · популяция, оператор мутации, стартовая популяция.
 *
 * Первым стоит тест критерия карточки, названный её формулировкой дословно («потомок отличается не
 * более чем budget.genes генами») и прогоняемый по ВСЕМ сорока восьми потомкам стартовой популяции.
 *
 * Второй тест — главный: он закрепляет D79. Решение задаёт не результат оператора, а ЧИСЛО и
 * ПОРЯДОК обращений к потоку, и проверить это рассуждением нельзя — лишний или пропущенный
 * розыгрыш расходит поколение целиком начиная со второго, а тест детерминизма дня 1 этого не
 * увидит: он сравнивает два прогона одного и того же кода. Поэтому `Rng` оборачивается счётчиком,
 * который пишет каждый вызов, и проверяется вся запись: `1 + 2k` вызовов `int()` в порядке
 * «k → выборка генов → знаковое промилле» плюс `c` условных `chance(500)` на знак единицы у
 * целочисленных генов, чья дельта обнулилась (§8.17), — каждый сразу за промилле СВОЕГО гена.
 *
 * `c` зависит от данных, и полоса, в которой розыгрыш обязан случиться, выписана числом, а не
 * пересчитана тем же кодом: единственный целочисленный ген прототипа — `group_size`, у него
 * `cap = trunc(250 × 7 / 1000) = 1`, изменчивость дикого типа 1.0, значит `milli` равно самому
 * знаковому промилле, а `roundHalfUp` даёт ноль ровно на полосе `−500 … 499`, то есть на розыгрыше
 * `int(2001)` в полосе 500…1499. Ни одного `permille()` в записи быть не должно: `chance` — это
 * отдельный метод потока, и подмена одного другим сдвинула бы поток так же.
 *
 * Эталоны выписаны числами по документам: диапазоны 1400 / 3500 / 800 / 7 / 1500 (C5 через
 * `genes.json`), амплитуда `OPERATOR_AMPLITUDE` 250 ‰ и бюджет 2 гена (`outbreak`, §24.3, D213), границы изменчивости
 * 0.5–2.0 (§8.8).
 *
 * Третий тест — золотой вектор стартовой популяции. Сравнение двух прогонов одного кода ловит
 * недетерминизм, но не смену контракта: обход слотов по убыванию, сортировка выбранных генов перед
 * применением дельт, другой порядок промилле — всё это даёт другую популяцию и проходит любую
 * проверку «прогон равен прогону». Поэтому выход потока `rng.evo` выписан числами: два хэша
 * 64-lite и горсть слов россыпью. Ломаться он обязан от любой правки оператора — в этом его смысл,
 * и чинится он вместе с фикстурами эволюции дня 10, а не подгонкой ожидания.
 *
 * Одно прочтение приколочено числами намеренно и вынесено владельцу отчётом задачи: округление
 * целочисленной дельты (`roundHalfUp` по канону C6, §8.8 и D81 против усечения §8.17). На
 * «Вспышке» оно меняет ЧИСЛО розыгрышей, на «Пандемии» (`cap` = 2) — ещё и значения; обе стороны
 * закреплены. Ответ владельца обязан уронить эти тесты, а не поменять популяцию молча.
 *
 * Отдельным тестом закреплён момент чтения изменчивости (§8.8, шаг 3): она берётся у РОДИТЕЛЯ и до
 * цикла. На прототипе это ненаблюдаемо — ген 21 заморожен и в выборку не попадает, — поэтому тест
 * строит свой пул из `speed` и `mutability` и смотрит на шаг ВТОРОГО гена.
 */

/**
 * Замороженные гены прототипа (§7.7: «мутируют только индексы 0–7») — это гены с `prototype: false`
 * в `genes.json`. Массив составляет ВЫЗЫВАЮЩАЯ сторона (`runBudget` в `run/inputs.ts`, которым живут автомат
 * забега и раннер ботов), а не `budgetFromTuning`: биом запирает своё (`bloodstream` — ничего), фаза контента —
 * своё, `requiresAny` — своё, и склейка трёх источников этой карточке не принадлежит.
 */
function prototypeLockedGenes(): Uint8Array {
  const locked = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) locked[i] = content.genes[i].prototype ? 0 : 1;
  return locked;
}

/** Незамороженные гены прототипа — восемь индексов 0–7; длина нужна тесту розыгрышей. */
const UNLOCKED_COUNT = 8;

/**
 * Амплитуда «Пандемии» для теста округления целочисленной дельты, промилле: при ней `cap`
 * `group_size` (диапазон 7) равен 2 — ровно там трактовки «округление» и «усечение» расходятся. Это
 * строка C9 после D334; до неё было 350 ‰, `cap` тот же.
 */
const ROUNDING_AMPLITUDE = 300;

/** Сид потока `rng.evo` в тестах карточки; поколение стартовой популяции — первое (§8.4, §8.6). */
const EVO_SEED = 20260910;

/** Номер потока `rng.evo` стартовой популяции (D218): шаги поколения нумеруются с единицы. */
const SEED_GENERATION = 0;

/**
 * Бюджет мутаций прототипа для тестов оператора: число генов и ниш — `outbreak` из ручек (D213),
 * замороженные гены фаз 1–2, а амплитуда — `OPERATOR_AMPLITUDE`, а не строка C9: ожидания тестов
 * выписаны под неё.
 */
function protoBudget(): MutationBudget {
  return {
    ...budgetFromTuning(content.tuning, 'outbreak', prototypeLockedGenes()),
    amplitudePermille: OPERATOR_AMPLITUDE,
  };
}

/** Запись одного обращения к потоку: имя метода, аргумент и выданное значение. */
interface RngCall {
  fn: 'int' | 'permille' | 'chance';
  n: number;
  value: number;
}

/**
 * Обёртка над настоящим `Rng`, считающая обращения. Алгоритм не подменяется: тест проверяет число и
 * порядок розыгрышей у того же потока, каким пользуется игра.
 */
class CountingRng implements Rng {
  readonly calls: RngCall[] = [];

  constructor(private readonly inner: Rng) {}

  int(n: number): number {
    const value = this.inner.int(n);
    this.calls.push({ fn: 'int', n, value });
    return value;
  }

  permille(): number {
    const value = this.inner.permille();
    this.calls.push({ fn: 'permille', n: 0, value });
    return value;
  }

  chance(pPermille: number): boolean {
    const value = this.inner.chance(pPermille) ? 1 : 0;
    this.calls.push({ fn: 'chance', n: pPermille, value });
    return value === 1;
  }
}

/**
 * Поток с заранее выписанными ответами: тест диктует каждый розыгрыш и падает на первом же лишнем.
 * Значение отдаётся как есть, а не по модулю `n`, — несовпадение с ожидаемым `n` означает, что
 * оператор спросил не то, что тест писал, и это ошибка теста или кода, а не повод её замаскировать.
 */
class ScriptedRng implements Rng {
  private at = 0;

  constructor(private readonly values: readonly number[]) {}

  int(n: number): number {
    if (this.at >= this.values.length) throw new Error(`ScriptedRng: лишний int(${n})`);
    const value = this.values[this.at++];
    if (value < 0 || value >= n) throw new Error(`ScriptedRng: розыгрыш ${value} не влезает в int(${n})`);
    return value;
  }

  permille(): number {
    throw new Error('ScriptedRng: оператор мутации не зовёт permille() напрямую (D79)');
  }

  /**
   * `chance(p)` настоящего потока — это `permille() < p` (§17.3), поэтому здесь он тоже съедает
   * ровно одно выписанное значение и сравнивает его с порогом. Значение — сырое промилле
   * `0 … 999`: тест пишет `0` там, где ждёт «плюс», и `999` там, где ждёт «минус».
   */
  chance(pPermille: number): boolean {
    if (this.at >= this.values.length) throw new Error(`ScriptedRng: лишний chance(${pPermille})`);
    const value = this.values[this.at++];
    if (value < 0 || value > 999) throw new Error(`ScriptedRng: промилле ${value} вне 0…999`);
    return value < pPermille;
  }
}

/** Популяция из двух слотов: 0 — родитель `parent`, 1 — место потомка. */
function pairPopulation(parent: Genome): Population {
  const pop = emptyPopulation(1);
  pop.genomes.set(parent, 0);
  return pop;
}

/** Индексы генов, которыми потомок отличается от родителя. */
function differingGenes(child: Genome, parent: Genome): number[] {
  const differing: number[] = [];
  for (let i = 0; i < GENE_COUNT; i++) if (child[i] !== parent[i]) differing.push(i);
  return differing;
}

/** Журнал мутаций слота без пустых мест (`−1`). */
function journalOf(pop: Population, slot: number): number[] {
  const stride = pop.mutatedGenes.length / pop.size;
  const journal: number[] = [];
  for (let k = 0; k < stride; k++) {
    const i = pop.mutatedGenes[slot * stride + k];
    if (i >= 0) journal.push(i);
  }
  return journal;
}

describe('T-0.3.3 · популяция и оператор мутации', () => {
  it('потомок отличается не более чем budget.genes генами', () => {
    const budget = protoBudget();
    expect(budget.genes).toBe(2);

    const pop = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));
    expect(pop.size).toBe(64);
    expect(pop.eliteCount).toBe(16);

    const wild = wildTypeGenome(content);
    let changed = 0;
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      const parentSlot = pop.parentIndex[slot];
      // §7.7: 48 потомков из дикого типа, `parentIndex = j mod 16`.
      expect(parentSlot).toBe(slot % pop.eliteCount);
      const parent = genomeAt(pop, parentSlot);
      expect([...parent]).toEqual([...wild]);

      const child = genomeAt(pop, slot);
      const differing = differingGenes(child, parent);
      expect(differing.length).toBeLessThanOrEqual(budget.genes);
      if (differing.length > 0) changed++;

      // Журнал происхождения: отличаться вправе только тот ген, который записан в `mutatedGenes`,
      // и записаны там ровно незамороженные гены без повторов (D79, `pickDistinct`).
      const journal = journalOf(pop, slot);
      expect(journal.length).toBeLessThanOrEqual(budget.genes);
      expect(new Set(journal).size).toBe(journal.length);
      for (const i of journal) expect(budget.lockedGenes[i]).toBe(0);
      for (const i of differing) expect(journal).toContain(i);
    }

    // Оператор, который не меняет ничего, критерий «не более чем» прошёл бы тоже: 48 потомков
    // обязаны быть потомками, а не копиями. Граница нестрогая, и причина считается: дикий тип стоит
    // на НИЖНЕЙ границе четырёх из восьми незамороженных генов (три стойкости и `choke_pause`,
    // умолчание 0), поэтому отрицательный розыгрыш по такому гену правило 1 возвращает в ноль, то
    // есть к родителю; сверх того `choke_pause` ниже порога 0.3 обнуляет правило 9. Совпадение
    // потомка с родителем — законный исход, и на этом сиде таких семь из сорока восьми.
    expect(changed).toBeGreaterThanOrEqual(30);
  });

  it('на потомка приходится 1 + 2k розыгрышей D79 плюс chance(500) на знак единицы', () => {
    const budget = protoBudget();
    const rng = new CountingRng(stream(EVO_SEED, 'evo', 1));
    const pop = pairPopulation(wildTypeGenome(content));

    // Сорок восемь потомков подряд из одного родителя — ровно столько, сколько их в стартовой
    // популяции, и на том же сиде, то есть та же запись потока. У первого поток свежий, у
    // остальных — сдвинутый, и запись обязана быть одинаковой по форме на каждом. Сорок восемь, а
    // не горсть: розыгрыш знака условный, и на коротком отрезке ветка может не выпасть ни разу.
    let withSign = 0;
    let withoutSign = 0;
    for (let child = 0; child < 48; child++) {
      rng.calls.length = 0;
      const mutated = mutateInto(content, pop, 1, 0, budget.genes, budget, WAVE1, rng);

      const calls = rng.calls;
      // Розыгрыш 1 — число генов: `k = 1 + rng.evo.int(budget.genes)` (§8.8, шаг 1).
      expect(calls[0].fn).toBe('int');
      expect(calls[0].n).toBe(budget.genes);
      const k = 1 + calls[0].value;
      expect(k).toBeGreaterThanOrEqual(1);
      expect(k).toBeLessThanOrEqual(budget.genes);

      // Розыгрыши 2…k+1 — частичный Фишер–Йетс по копии незамороженных: `int(длина − i)` (D79).
      for (let i = 0; i < k; i++) {
        expect(calls[1 + i].fn).toBe('int');
        expect(calls[1 + i].n).toBe(UNLOCKED_COUNT - i);
      }

      // Дальше по одному блоку на выбранный ген, В ПОРЯДКЕ ВЫБОРКИ: `signedPermille` — `int(2001)`
      // (D79), и следом `chance(500)` на знак единицы, если целочисленная дельта обнулилась
      // (§8.17). Условие выписано числом: у `group_size` `cap` = 1 и изменчивость родителя 1.0,
      // значит `milli` равно знаковому промилле, а `roundHalfUp` даёт ноль на полосе `−500 … 499`,
      // то есть на розыгрыше `int(2001)` в полосе 500…1499.
      let at = 1 + k;
      let signs = 0;
      for (let i = 0; i < k; i++) {
        expect(calls[at].fn).toBe('int');
        expect(calls[at].n).toBe(2001);
        const drawn = calls[at].value;
        at++;
        const zeroed = mutated[i] === GENE.group_size && drawn >= 500 && drawn <= 1499;
        if (zeroed) {
          expect(calls[at].fn).toBe('chance');
          expect(calls[at].n).toBe(500);
          at++;
          signs++;
        } else if (at < calls.length) {
          // Следующее обращение — это уже следующий ген, а не лишний знак.
          expect(calls[at].fn).toBe('int');
        }
      }

      // Итого `1 + 2k + c`, и хвоста после последнего гена нет.
      expect(at).toBe(calls.length);
      expect(calls.length).toBe(1 + 2 * k + signs);
      // `permille()` напрямую оператор не зовёт: в записи только `int` и `chance`.
      expect(calls.filter((c) => c.fn === 'permille')).toEqual([]);
      if (signs > 0) withSign++;
      else withoutSign++;
    }
    // Обе ветки на этом сиде встречаются, то есть разбор выше проверен, а не проскочен.
    expect(withSign).toBeGreaterThan(0);
    expect(withoutSign).toBeGreaterThan(0);
  });

  it('дельта достаётся выпавшему гену, а журнал идёт в порядке розыгрыша', () => {
    const budget = protoBudget();
    // `k = 2`, и выборка выпадает в порядке, ОБРАТНОМ индексному: `int(8) = 5` даёт `group_size`,
    // после обмена `pool[5] = 0`, поэтому `int(7) = 4` даёт `speed`. Дальше два промилле подряд:
    // `+1000` и `+300` (D79 — сначала вся выборка, потом дельты).
    const pop = pairPopulation(wildTypeGenome(content));
    const mutated = mutateInto(
      content,
      pop,
      1,
      0,
      2,
      budget,
      WAVE1,
      new ScriptedRng([1, GENE.group_size, 4, 2000, 1300]),
    );

    // Контракт карточки дословно: «индексы мутировавших генов в порядке розыгрыша», а не по
    // возрастанию индекса.
    expect([...mutated]).toEqual([GENE.group_size, GENE.speed, -1]);

    // Пара «розыгрыш ↔ ген» проверяется значениями, потому что состав журнала её не ловит:
    // сортировка выбранных по индексу дала бы тот же СОСТАВ, но отдала бы `+1000` скорости
    // (шаг 350, то есть 1350) и `+300` — `group_size`, где правило «минимум ±1» вернуло бы те же 3.
    const child = genomeAt(pop, 1);
    expect(child[GENE.speed]).toBe(1000 + 105);
    expect(child[GENE.group_size]).toBe(3);
  });

  it('бюджет генов потомка — параметр вызова, а не budget.genes', () => {
    const budget = protoBudget();
    expect(budget.genes).toBe(2);

    // Ради этого различия параметр и заведён: мягкие меры дают самой малой нише
    // `min(3, budget.genes + 1)` (§8.10), а `mutagen_block` — `max(1, budget.genes − 1)` (§8.8);
    // считает оба числа вызывающая сторона. Проверяется АРГУМЕНТ первого розыгрыша: `int(1)` и
    // `int(2)` тратят по одному тику, но дают разное `k`, то есть разное число оставшихся
    // розыгрышей `1 + 2k` — и другую популяцию, которую тест на порядок D79 не увидит.
    const pop = pairPopulation(wildTypeGenome(content));
    for (const genes of [1, 3]) {
      const rng = new CountingRng(stream(EVO_SEED, 'evo', 1));
      mutateInto(content, pop, 1, 0, genes, budget, WAVE1, rng);
      expect(rng.calls[0].n).toBe(genes);
      const k = 1 + rng.calls[0].value;
      expect(k).toBeLessThanOrEqual(genes);
      // Считаются именно `int()`: их ровно `1 + 2k`, а всё сверх — только знак единицы `chance(500)`.
      expect(rng.calls.filter((c) => c.fn === 'int').length).toBe(1 + 2 * k);
      for (const call of rng.calls.filter((c) => c.fn !== 'int')) expect([call.fn, call.n]).toEqual(['chance', 500]);
    }
  });

  it('стартовая популяция тратит поток ровно на потомков', () => {
    const budget = protoBudget();
    const rng = new CountingRng(stream(EVO_SEED, 'evo', 1));
    const pop = initialPopulation(content, budget, WAVE1, rng);

    // Шестнадцать элит — копии дикого типа, они потока не касаются вовсе (§7.7). Значит вся запись
    // разбирается ровно на 48 блоков вида «k, выборка, затем по гену: промилле и, если дельта
    // целочисленного гена обнулилась, знак `chance(500)`» — и хвоста после последнего не остаётся.
    let at = 0;
    let signs = 0;
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      expect(rng.calls[at].fn).toBe('int');
      expect(rng.calls[at].n).toBe(budget.genes);
      const k = 1 + rng.calls[at].value;
      at += 1 + k;
      for (let i = 0; i < k; i++) {
        expect(rng.calls[at].fn).toBe('int');
        expect(rng.calls[at].n).toBe(2001);
        at++;
        if (at < rng.calls.length && rng.calls[at].fn === 'chance') {
          expect(rng.calls[at].n).toBe(500);
          at++;
          signs++;
        }
      }
    }
    expect(at).toBe(rng.calls.length);
    // Знак единицы на стартовой популяции разыгрывается, а не остаётся мёртвой веткой.
    expect(signs).toBeGreaterThan(0);
  });

  it('дельта не выходит за amplitude × range, а изменчивость ускоряет внутри бюджета', () => {
    const budget = protoBudget();
    const pop = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));

    // По всей стартовой популяции: `|delta_i| ≤ amplitude × range_i × 1.0` (§8.8, шаг 3).
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      const parent = genomeAt(pop, pop.parentIndex[slot]);
      const child = genomeAt(pop, slot);
      for (const i of differingGenes(child, parent)) {
        const cap = Math.trunc((budget.amplitudePermille * content.GENE_RANGE[i]) / 1000);
        expect(Math.abs(child[i] - parent[i])).toBeLessThanOrEqual(cap);
      }
    }

    // Изменчивость 2.0 против 1.0 на одном и том же розыгрыше `+300`: шаг ровно удваивается,
    // 105 → 210, и оба лежат внутри `cap` скорости (250 ‰ × 1400 / 1000 = 350).
    const draws = [0, GENE.speed, 1300]; // k = 1; выбран ген 0; знаковое промилле +300
    const calm = pairPopulation(wildTypeGenome(content));
    mutateInto(content, calm, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng(draws));
    expect(genomeAt(calm, 1)[GENE.speed]).toBe(1000 + 105);

    const wild = wildTypeGenome(content);
    wild[GENE.mutability] = 2000;
    const wildly = pairPopulation(wild);
    mutateInto(content, wildly, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng(draws));
    expect(genomeAt(wildly, 1)[GENE.speed]).toBe(1000 + 210);

    // Тот же родитель на предельном розыгрыше `+1000` упирается в `cap`, а не получает 2 × cap:
    // «изменчивость ускоряет ВНУТРИ бюджета, не сверх него» (§8.8, шаг 3).
    const capped = pairPopulation(wild);
    mutateInto(content, capped, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng([0, GENE.speed, 2000]));
    expect(genomeAt(capped, 1)[GENE.speed]).toBe(1000 + 350);
  });

  it('изменчивость родителя зажимается в 0.5…2.0 границами самого гена', () => {
    // §8.8, шаг 3: `clamp(mutability_родителя, 0.5, 2.0)` — те же 0.5 и 2.0 стоят границами гена
    // в `genes.json`, поэтому ядро берёт их из контента, а не литералом.
    const gene = content.genes[GENE.mutability];
    expect(gene.min).toBe(0.5);
    expect(gene.max).toBe(2);

    // Родитель с изменчивостью ниже нижней границы (такой геном приходит из импорта кода линии):
    // шаг считается по 0.5, а не по сырому значению. Розыгрыш `+1000`, `cap` скорости 350 → 175.
    const weak = wildTypeGenome(content);
    weak[GENE.mutability] = 100;
    const pop = pairPopulation(weak);
    mutateInto(content, pop, 1, 0, 1, protoBudget(), WAVE1, new ScriptedRng([0, GENE.speed, 2000]));
    expect(genomeAt(pop, 1)[GENE.speed]).toBe(1000 + 175);
  });

  it('изменчивость берётся у РОДИТЕЛЯ и до цикла, а не у уже мутировавшего потомка', () => {
    // §8.8, шаг 3 и §8.17 (`const mut = …next.genomes[p * 22 + GENE.mutability]…` ДО цикла по
    // генам): шаг всех генов потомка считается по ОДНОЙ величине — изменчивости родителя.
    //
    // Наблюдаемо это только при `k ≥ 2` и только когда сам `mutability` попал в выборку: чтение
    // внутри цикла считало бы шаг оставшихся генов по уже мутировавшей изменчивости. На прототипе
    // ген 21 заморожен (`prototype: false` в `genes.json`, §7.7 — «мутируют только индексы 0–7»),
    // в пул выборки не попадает никогда, и подмена прошла бы молча — но на фазах 1–2 он
    // размораживается и меняет популяцию. Поэтому пул здесь свой, из двух генов.
    expect(content.genes[GENE.mutability].prototype).toBe(false);
    const locked = new Uint8Array(GENE_COUNT).fill(1);
    locked[GENE.speed] = 0;
    locked[GENE.mutability] = 0;
    const budget: MutationBudget = { ...protoBudget(), lockedGenes: locked };

    // `unlocked` = [0, 21]. `int(2) = 1` даёт `k = 2`; выборка `int(2) = 1` — `mutability` первым,
    // `int(1) = 0` — `speed` вторым; промилле `+1000` и `+500`.
    const pop = pairPopulation(wildTypeGenome(content));
    const mutated = mutateInto(content, pop, 1, 0, 2, budget, LOOSE, new ScriptedRng([1, 1, 0, 2000, 1500]));
    expect([...mutated]).toEqual([GENE.mutability, GENE.speed, -1]);

    // Изменчивость: диапазон 1500 (0.5…2.0), `cap = trunc(250 × 1500 / 1000) = 375`, шаг по
    // родительской 1.0 — ровно `+375`.
    const child = genomeAt(pop, 1);
    expect(content.GENE_RANGE[GENE.mutability]).toBe(1500);
    expect(child[GENE.mutability]).toBe(1375);

    // Скорость — второй ген: `cap = 350`, `milli = trunc(500 × 350 × 1000 / 1000) = 175 000`,
    // дельта `+175`. По уже мутировавшей изменчивости 1.375 вышло бы `trunc(240 625 / 1000) = 240`,
    // то есть 1240, — ровно эту подмену тест и ловит.
    expect(child[GENE.speed]).toBe(1175);
  });

  it('целочисленный ген получает минимум ±1, а знак — отдельным chance(500)', () => {
    const budget = protoBudget();
    // `group_size` — единственный целочисленный ген прототипа: диапазон 7, `cap` = 250 × 7 / 1000 = 1,
    // то есть округление даёт ноль на всём, кроме крайних розыгрышей, и без правила «минимум ±1»
    // ген не двигался бы вовсе (§8.8, шаг 4). Знак единицы §8.17 берёт отдельным `rng.chance(500)`.
    expect(content.GENE_INT[GENE.group_size]).toBe(1);
    expect(content.GENE_RANGE[GENE.group_size]).toBe(7);

    // Одно и то же промилле `+400` (дельта обнуляется) при двух исходах знака: 0 ‰ < 500 — «плюс»,
    // 999 ‰ — «минус». Знак решает ЭТОТ розыгрыш, а не знак промилле.
    const up = pairPopulation(wildTypeGenome(content));
    mutateInto(content, up, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng([0, GENE.group_size, 1400, 0]));
    expect(genomeAt(up, 1)[GENE.group_size]).toBe(3);

    const down = pairPopulation(wildTypeGenome(content));
    mutateInto(content, down, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng([0, GENE.group_size, 1400, 999]));
    expect(genomeAt(down, 1)[GENE.group_size]).toBe(1);

    // Обратная проверка: промилле ОТРИЦАТЕЛЬНОЕ (`−400`), а знак всё равно «плюс», потому что его
    // назначил `chance`. Прочтение «знак берётся у уже разыгранного промилле» здесь и падает.
    const against = pairPopulation(wildTypeGenome(content));
    mutateInto(content, against, 1, 0, budget.genes, budget, WAVE1, new ScriptedRng([0, GENE.group_size, 600, 0]));
    expect(genomeAt(against, 1)[GENE.group_size]).toBe(3);
  });

  it('при РОВНО нулевом розыгрыше знак берёт тот же chance(500), особого случая нет', () => {
    // Один исход из 2001: `signedPermille` вернул 0, дельта обнулилась. У §8.17 это не особый
    // случай — знак назначает тот же `chance(500)`, что и на любом другом обнулившемся розыгрыше,
    // и обе стороны достижимы. Собственного правила («при нуле — плюс») в ядре нет и быть не
    // может: ни §8.8, ни канон C6 знака не называют, то есть это было бы решение про игру.
    const plus = pairPopulation(wildTypeGenome(content));
    mutateInto(content, plus, 1, 0, 1, protoBudget(), WAVE1, new ScriptedRng([0, GENE.group_size, 1000, 0]));
    expect(genomeAt(plus, 1)[GENE.group_size]).toBe(3);

    const minus = pairPopulation(wildTypeGenome(content));
    mutateInto(content, minus, 1, 0, 1, protoBudget(), WAVE1, new ScriptedRng([0, GENE.group_size, 1000, 999]));
    expect(genomeAt(minus, 1)[GENE.group_size]).toBe(1);
  });

  it('минимум ±1 применяется ПОСЛЕ клампинга и потому сильнее нулевого cap', () => {
    // Порядок шагов 4 и 5 §8.17 наблюдаем ровно там, где `cap` равен нулю: правило «минимум ±1»
    // стоит ПОСЛЕ клампинга и двигает ген, а переставленное — обнуляется тем же клампингом.
    // Число розыгрышей у обеих расстановок одинаковое (`chance(500)` тратится и там, и там),
    // поэтому счётчик потока подмену не увидит: ловится она только значением гена.
    //
    // Единственный целочисленный ген прототипа не годится: у `group_size` (диапазон 7) `cap`
    // равен 1 на «Носителе» и «Вспышке» и 2 на «Пандемии», нулевым он не бывает. Нужен ген с
    // диапазоном 3 — `split_on_death`: `trunc(250 × 3 / 1000)` = 0. На фазе 2, когда ген
    // разморожен, это его ШТАТНОЕ поведение на двух сложностях из трёх, то есть ветка не
    // экзотическая, а отложенная.
    expect(content.genes[GENE.split_on_death].prototype).toBe(false);
    expect(content.GENE_INT[GENE.split_on_death]).toBe(1);
    expect(content.GENE_RANGE[GENE.split_on_death]).toBe(3);

    const locked = new Uint8Array(GENE_COUNT).fill(1);
    locked[GENE.split_on_death] = 0;
    const budget: MutationBudget = { ...protoBudget(), lockedGenes: locked };
    expect(Math.trunc((budget.amplitudePermille * content.GENE_RANGE[GENE.split_on_death]) / 1000)).toBe(0);

    // Пул из одного гена: `int(1) = 0` даёт `k = 1`, выборка `int(1) = 0` берёт ген 16, промилле
    // `+1000` — предельное, и всё равно обнуляется нулевым `cap`; знак назначает `chance(500)`.
    const up = pairPopulation(wildTypeGenome(content));
    mutateInto(content, up, 1, 0, 1, budget, LOOSE, new ScriptedRng([0, 0, 2000, 0]));
    expect(genomeAt(up, 1)[GENE.split_on_death]).toBe(1);

    // Шаг вниз считается от родителя с двумя осколками: у дикого типа `split_on_death` = 0, и
    // «минус единицу» вернуло бы в диапазон правило 1, то есть ветка осталась бы ненаблюдаемой.
    const down = pairPopulation(genomeWith([[GENE.split_on_death, 2]]));
    mutateInto(content, down, 1, 0, 1, budget, LOOSE, new ScriptedRng([0, 0, 2000, 999]));
    expect(genomeAt(down, 1)[GENE.split_on_death]).toBe(1);
  });

  it('целочисленный ген округляется, и ровная половина идёт к +∞ (D81)', () => {
    // На «Вспышке» округление ненаблюдаемо: у `group_size` `cap = trunc(280 × 7 / 1000) = 1`, и
    // правило «минимум ±1» съедает разницу между усечением и округлением. На «Пандемии»
    // `cap = trunc(300 × 7 / 1000) = 2` (до D334 было 350 ‰ — тот же `cap`), и трактовки
    // расходятся — это единственная ветка, где выбор виден. Бюджет задан явно, а не читается из
    // строки C9: калибровка строки (T-0.8.7) не должна убирать ветку из-под теста, а предпосылка
    // `cap = 2` проверена ниже. Родитель взят с `group_size = 4`, чтобы шаг вниз не упирался в
    // границу гена (1).
    const pandemic: MutationBudget = { ...protoBudget(), genes: 3, amplitudePermille: ROUNDING_AMPLITUDE };
    expect(Math.trunc((pandemic.amplitudePermille * content.GENE_RANGE[GENE.group_size]) / 1000)).toBe(2);
    const parent = genomeWith([[GENE.group_size, 4]]);

    // Розыгрыш `+800`: `milli = trunc(800 × 2 × 1000 / 1000) = 1600`, округление даёт `+2`
    // (усечение §8.17 дало бы `+1`). Симметричный `−800` даёт `−2`.
    const up = pairPopulation(parent);
    mutateInto(content, up, 1, 0, 1, pandemic, LOOSE, new ScriptedRng([0, GENE.group_size, 1800]));
    expect(genomeAt(up, 1)[GENE.group_size]).toBe(6);
    const down = pairPopulation(parent);
    mutateInto(content, down, 1, 0, 1, pandemic, LOOSE, new ScriptedRng([0, GENE.group_size, 200]));
    expect(genomeAt(down, 1)[GENE.group_size]).toBe(2);

    // Ровная половина, `milli = ±1500`. D81 — «половина всегда к +∞, включая отрицательные»,
    // поэтому `+1500` даёт `+2`, а `−1500` — `−1`: мутация целого гена НЕСИММЕТРИЧНА, и это
    // прямое следствие единственной функции округления. Расхождение с усечением §8.17 названо в
    // отчёте задачи и вынесено владельцу.
    const half = pairPopulation(parent);
    mutateInto(content, half, 1, 0, 1, pandemic, LOOSE, new ScriptedRng([0, GENE.group_size, 1750]));
    expect(genomeAt(half, 1)[GENE.group_size]).toBe(6);
    const halfDown = pairPopulation(parent);
    mutateInto(content, halfDown, 1, 0, 1, pandemic, LOOSE, new ScriptedRng([0, GENE.group_size, 250]));
    expect(genomeAt(halfDown, 1)[GENE.group_size]).toBe(3);
  });

  it('оператор сам зовёт нормализацию мутации', () => {
    const budget = protoBudget();
    // Родитель на 1500 из 1600 по сумме стойкостей; розыгрыш `+1000` даёт полную амплитуду 200,
    // и нормализация обязана сократить её до 100 — тот же случай, что в критерии T-0.3.2.
    const parent = genomeWith([
      [GENE.resist_kinetic, 800],
      [GENE.resist_oxidative, 700],
    ]);
    const pop = pairPopulation(parent);
    const mutated = mutateInto(
      content,
      pop,
      1,
      0,
      budget.genes,
      budget,
      LOOSE,
      new ScriptedRng([0, GENE.resist_enzymatic, 2000]),
    );
    const child = genomeAt(pop, 1);
    expect(child[GENE.resist_enzymatic]).toBe(100);
    expect(resistSum(child)).toBe(1600);
    expect([...mutated]).toEqual([GENE.resist_enzymatic, -1, -1]);
  });

  it('пустая популяция — 64 слота по 22 гена с пустым журналом происхождения', () => {
    const pop = emptyPopulation(7);
    expect(pop.generation).toBe(7);
    // Форма популяции сверена с ручками §24.3: 64 генома, μ = 16, λ = 48 (§8.3, §8.7).
    expect(pop.size).toBe(content.tuning.evolution.population);
    expect(pop.eliteCount).toBe(content.tuning.evolution.mu);
    expect(pop.size - pop.eliteCount).toBe(content.tuning.evolution.lambda);
    expect(pop.genomes.length).toBe(pop.size * GENE_COUNT);
    expect(pop.niches.length).toBe(pop.size);
    expect(pop.parentIndex.length).toBe(pop.size);
    expect(pop.mutatedGenes.length).toBe(pop.size * 3);
    // Ноль в журнале означал бы «родитель — слот 0» и «мутировал ген 0»; пустое место — это `−1`.
    expect([...pop.parentIndex].every((v) => v === -1)).toBe(true);
    expect([...pop.mutatedGenes].every((v) => v === -1)).toBe(true);
    expect([...pop.genomes].every((v) => v === 0)).toBe(true);
    expect([...pop.niches].every((v) => v === 0)).toBe(true);
  });

  it('копирование генома берёт ровно 22 слова и не задевает соседей', () => {
    const pop = emptyPopulation(1);
    const source = genomeWith([
      [GENE.speed, 1234],
      [GENE.armor_shell, 7],
    ]);
    pop.genomes.set(source, 0);
    genomeAt(pop, 2).fill(9);

    copyGenome(pop, 0, pop, 1);
    expect([...genomeAt(pop, 1)]).toEqual([...source]);
    expect([...genomeAt(pop, 2)]).toEqual(new Array(GENE_COUNT).fill(9));

    // Между двумя разными популяциями — та же операция (иммигранты и пересев дня 8).
    const other = emptyPopulation(2);
    copyGenome(pop, 1, other, 63);
    expect([...genomeAt(other, 63)]).toEqual([...source]);
  });

  it('стартовая популяция — 16 диких типов и 48 потомков от них', () => {
    const budget = protoBudget();
    const pop = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));

    // Поколение первое: «Поколение 1 → 2» — после первого `evaluate` (§8.4), а `generation = 0`
    // зарезервирован сидами боевой волны (§8.6, таблица потоков §17.3).
    expect(pop.generation).toBe(1);

    const wild = wildTypeGenome(content);
    for (let slot = 0; slot < pop.eliteCount; slot++) {
      expect([...genomeAt(pop, slot)]).toEqual([...wild]);
      expect(pop.parentIndex[slot]).toBe(-1);
      expect(journalOf(pop, slot)).toEqual([]);
    }
    for (let slot = pop.eliteCount; slot < pop.size; slot++) {
      expect(pop.parentIndex[slot]).toBe(slot % pop.eliteCount);
      expect(journalOf(pop, slot).length).toBeGreaterThanOrEqual(1);
    }
    // Ниши стартовой популяции не размечены: их считает k-means после первой оценки (§8.9, T-0.3.5).
    expect([...pop.niches].every((v) => v === 0)).toBe(true);
  });

  it('стартовая популяция детерминирована по сиду потока', () => {
    const budget = protoBudget();
    const first = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));
    const again = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));
    expect([...again.genomes]).toEqual([...first.genomes]);
    expect([...again.mutatedGenes]).toEqual([...first.mutatedGenes]);

    // Другой номер — другой поток и другая популяция (§17.3). Единица здесь не случайна: это
    // поток ШАГА поколения 1, и он обязан давать не ту же последовательность, что стартовый (D218).
    const other = initialPopulation(content, budget, WAVE1, stream(EVO_SEED, 'evo', 1));
    expect([...other.genomes]).not.toEqual([...first.genomes]);
  });

  it('стартовая популяция сверена с выписанным эталоном, а не только сама с собой', () => {
    // Тест выше ловит недетерминизм, но не смену контракта: он сравнивает два прогона ОДНОГО И
    // ТОГО ЖЕ кода. Обход слотов по убыванию (§17.2 требует возрастания), сортировка выбранных
    // генов, другой порядок дельт — всё это даёт другую популяцию, и без эталона она проходит.
    // Поэтому выход эволюционного потока выписан числами: два хэша 64-lite по `genomes` и по
    // журналу мутаций плюс горсть слов россыпью, чтобы эталон читался, а не только сходился.
    //
    // ⚠ Эталон СМЕНИЛСЯ решением D218, и это ожидаемое срабатывание, а не поломка. Стартовая
    // популяция переехала с потока `evo/1` на `evo/0`: прежний индекс совпадал с потоком шага
    // поколения 1, и одна последовательность прокручивалась дважды. Числа ниже выведены вручную
    // репликацией порядка вызовов §8.8 и сошлись с популяцией до значения — прежние получены тем
    // же способом на прежнем потоке (D215: обновлять только затронутое и с названной причиной).
    const pop = initialPopulation(content, protoBudget(), WAVE1, stream(EVO_SEED, 'evo', SEED_GENERATION));
    expect(hash64lite(pop.genomes)).toBe('cc1d620ca455f131');
    expect(hash64lite(Int32Array.from(pop.mutatedGenes))).toBe('1d4e15a545c563bc');

    // Первый потомок: два гена за один розыгрыш, оба непрерывные. `path_preference` — розыгрыш
    // `int(2001)` = 108, то есть `−892` ‰ при `cap = trunc(250 × 2000 / 1000) = 500` → `−446`.
    // `choke_pause` — `+935` ‰ при `cap` 750 → `+701`, и это выше порога 0.3, поэтому правило 9
    // ген не обнуляет.
    expect(journalOf(pop, 16)).toEqual([GENE.path_preference, GENE.choke_pause]);
    expect(genomeAt(pop, 16)[GENE.path_preference]).toBe(-446);
    expect(genomeAt(pop, 16)[GENE.choke_pause]).toBe(701);

    // Второй потомок — единственная в эталоне ветка «минимума ±1» и заодно клампинг правила 1.
    // `group_size`: `−148` ‰ при `cap` 1, округление даёт ноль, знак берёт следующий тик потока —
    // `chance(500)` вернул 532, то есть «минус», и 2 → 1. `choke_pause`: `−577` ‰ → `−432`, а ген
    // не может уйти ниже нуля, поэтому правило 1 возвращает его на границу, и от дикого типа он не
    // отличается. Журнал при этом помнит оба гена — атрибуция считает розыгрыш, а не результат.
    expect(journalOf(pop, 17)).toEqual([GENE.group_size, GENE.choke_pause]);
    expect(genomeAt(pop, 17)[GENE.group_size]).toBe(1);
    expect(genomeAt(pop, 17)[GENE.choke_pause]).toBe(0);

    // Слот 63: журнал не пуст, а геном равен родителю целиком — обе дельты съедены границами
    // диапазона. Тот самый законный исход, из-за которого критерий карточки нестрогий («не более
    // чем `budget.genes` генами», а не «ровно столько»).
    expect(journalOf(pop, 63).length).toBe(2);
    expect([...genomeAt(pop, 63)]).toEqual([...wildTypeGenome(content)]);
  });

  it('бюджет мутаций читается только из ветки difficulty', () => {
    const locked = prototypeLockedGenes();
    // 1 / 28.5% / 3 ниши на «Носителе», 2 / 42% / 4 на «Вспышке», 3 / 50% / 5 на «Пандемии» (§8.8,
    // D201); амплитуды — лесенка D337 (по D334 были 285 / 280 / 300 ‰, до него 150 / 250 / 350 ‰).
    const carrier = budgetFromTuning(content.tuning, 'carrier', locked);
    expect([carrier.genes, carrier.amplitudePermille, carrier.nicheCount]).toEqual([1, 285, 3]);
    const outbreak = budgetFromTuning(content.tuning, 'outbreak', locked);
    expect([outbreak.genes, outbreak.amplitudePermille, outbreak.nicheCount]).toEqual([2, 420, 4]);
    const pandemic = budgetFromTuning(content.tuning, 'pandemic', locked);
    expect([pandemic.genes, pandemic.amplitudePermille, pandemic.nicheCount]).toEqual([3, 500, 5]);

    // Замороженные гены передаются насквозь тем же массивом: второй копии флагов в ядре нет.
    expect(outbreak.lockedGenes).toBe(locked);
    // Кроссовера в игре нет (D13): флаг лаборатории бюджет не заводит.
    expect(outbreak.crossover).toBeUndefined();
  });

  it('бюджет генов больше журнала мутаций — ошибка вызова, а не тихая потеря индекса', () => {
    // `mutatedGenes` — 64 × 3 (§8.3), и запись за границу типизированный массив глотает молча:
    // потомок отличался бы генами, которых нет в журнале, и атрибуция карт молча разошлась бы.
    const budget = protoBudget();
    const pop = pairPopulation(wildTypeGenome(content));
    expect(() => mutateInto(content, pop, 1, 0, 4, budget, WAVE1, new ScriptedRng([]))).toThrow(RangeError);
    expect(() => mutateInto(content, pop, 1, 0, 0, budget, WAVE1, new ScriptedRng([]))).toThrow(RangeError);
  });

  it('UNEVALUATED — значение «не оценён» приспособленности', () => {
    // C6: `value: 0..10000 после clamp; −1 = не оценён`. Общего замороженного экземпляра `Fitness`
    // с массивами нулевой длины нет и не заводится (D208): неоценённая запись создаётся своей, с
    // правильно размеренной телеметрией, а имя `UNEVALUATED` держит само значение.
    expect(UNEVALUATED).toBe(-1);
    const unevaluated: Fitness = {
      value: UNEVALUATED,
      coreDamage: 0,
      progress: 0,
      lifetime: 0,
      absorbed: 0,
      penalty: 0,
      telemetry: emptyTelemetry(testLayout(), testBiome),
    };
    expect(unevaluated.value).toBe(-1);
    expect(unevaluated.telemetry.count).toBe(0);
  });
});
