/**
 * T-0.3.2 · нормализация генома и потолок адаптации.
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
 * Правило 8 (потолок адаптации) в день 3 действует только в `normalizeFull` — так его называет
 * порядок D203; его подключение в `normalizeMutation` и тест на 1 000 поколений остаются за
 * T-0.8.2 («Не входит» этой карточки). Поэтому суммой отклонений проверяются геномы после полной
 * нормализации, а не после нормализации мутации.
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
import type { GenomeLimits } from '../src/genome/normalize';
import { ceiling, deviationSumPermille, normalizeFull, normalizeMutation } from '../src/genome/normalize';
import { creatureCost } from '../src/genome/phenotype';

import { testContent } from './fixtures/wave';

const content: ContentIndex = testContent;

/**
 * Ограничения, которые заведомо не мешают: потолок адаптации на максимуме §8.18 (6.0) и предел
 * стоимости выше любого генома фазы 0. Нужны там, где тест изолирует одно правило: с настоящими
 * ограничениями волны 1 «сумму стойкостей» первым же поправило бы правило 7.
 */
const LOOSE: GenomeLimits = { ceilingPermille: 6000, maxCost: 1000 };

/**
 * Предел стоимости по правилу 7 на минимальном бюджете оценки: `floor(B_eval / 2)` при
 * `B_eval = max(60, …)`, то есть `floor(60 / 2) = 30`. Число берётся из ручек (`evalBudgetMin`), а
 * не пишется литералом; сам `B_eval` считает `evaluate` (T-0.3.4) и передаёт сюда уже готовым (D202).
 */
const MIN_EVAL_MAX_COST = Math.trunc(content.tuning.evolution.evalBudgetMin / 2);

/** Ограничения волны 1: потолок адаптации от завершённой волны 0 и предел стоимости на `B_eval` 60. */
const WAVE1: GenomeLimits = { ceilingPermille: ceiling(content.tuning, 0), maxCost: MIN_EVAL_MAX_COST };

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

  it('форма мутации ранжирует усугубляющие гены по |delta|, а не по вкладу', () => {
    // C5, форма мутации: «`delta` мутировавших генов масштабируется к нулю последовательно, начиная
    // с большего `|delta|`». D203 добавил к этому отбор усугубляющих («наибольшая дельта может быть
    // той, что нарушение смягчает»), но порядок СРЕДИ усугубляющих не переопределил, поэтому ранг
    // здесь — модуль дельты. У полной нормализации ранг другой, и он тоже из C5: «по убыванию
    // вклада в стоимость» (правило 7) и «по убыванию отклонения» (правило 8).
    //
    // Расстановка разводит два ранга: `speed` +0.1 — дельта 100, вклад 2 биомассы; `armor_shell`
    // +10 — дельта 10, вклад 6. Оба усугубляют одно и то же нарушение правила 7, и отбор D203 их
    // не различает.
    const COST_17: GenomeLimits = { ceilingPermille: 6000, maxCost: 17 };
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [
      [GENE.speed, 100],
      [GENE.armor_shell, 10],
    ]);
    // Дикий тип стоит 10; `+1.5` за скорость и `+6.0` за оболочку дают 17.5 → 18 при пределе 17.
    expect(creatureCost(content, child)).toBe(18);

    normalizeMutation(content, pop, 1, 0, mutated, COST_17);
    // По `|delta|` берётся `speed`: база (потомок без этой мутации) стоит 16, вклад 2, запас 1 →
    // `trunc(100 × 1 / 2)` = 50. Оболочка остаётся нетронутой.
    expect(child[GENE.speed]).toBe(1050);
    expect(child[GENE.armor_shell]).toBe(10);
    expect(creatureCost(content, child)).toBe(17);
    // Ранг по вкладу дал бы другой геном: `armor_shell` 8 при `speed` 1100 и стоимости 16.
    expect(child[GENE.speed]).not.toBe(1100);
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

  it('потолок адаптации в нормализации мутации не действует: правило 8 — объём T-0.8.2', () => {
    // Мутация выводит геном за потолок адаптации волны 1 (1000 ‰), но правил 2, 3 и 7 не нарушает.
    // Порядок D203 ставит правило 8 в ПОЛНУЮ нормализацию, а его подключение в `normalizeMutation`
    // карточка отдаёт дню 8 вместе с тестом на 1 000 поколений — значит потомок обязан выйти из
    // нормализации нетронутым. Без этой проверки день 8 получил бы вакуумно-зелёный старт: правило
    // 8 можно было бы подключить сегодня, и ни один тест этого не заметил бы.
    const NO_COST_LIMIT: GenomeLimits = { ceilingPermille: ceiling(content.tuning, 0), maxCost: 1000 };
    const { pop, child, mutated } = mutation(wildTypeGenome(content), [
      [GENE.speed, 1000],
      [GENE.hp, 3000],
    ]);
    // `1000 / 1400` = 714 ‰ и `3000 / 3500` = 857 ‰ — вместе 1571 ‰ при потолке 1000 ‰.
    expect(deviationSumPermille(content, child)).toBe(1571);

    normalizeMutation(content, pop, 1, 0, mutated, NO_COST_LIMIT);
    expect(child[GENE.speed]).toBe(2000);
    expect(child[GENE.hp]).toBe(4000);
    expect(deviationSumPermille(content, child)).toBe(1571);

    // Та же расстановка под полной нормализацией правило 8 применяет: `hp` — наибольший вклад,
    // база 714, запас 286 → `trunc(3000 × 286 / 857)` = 1001, и сумма садится ровно на потолок.
    // Без этой половины теста он остался бы зелёным и при правиле 8, выключенном у обеих форм.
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
    const ZERO_CEILING: GenomeLimits = { ceilingPermille: 0, maxCost: 1000 };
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

  it('флаговый ген не съезжает под порог: обнуление или отказ от мутации', () => {
    const wild = wildTypeGenome(content);

    // Родитель на нуле, мутация `+200` не дотянула до порога 300 → ген обнуляется (правило 9),
    // и это укладывается в разрешённую амплитуду: |0 − 0| = 0 не больше |200|.
    const up = mutation(wild, [[GENE.choke_pause, 200]]);
    normalizeMutation(content, up.pop, 1, 0, up.mutated, WAVE1);
    expect(up.child[GENE.choke_pause]).toBe(0);

    // Родитель выше порога, мутация `−150` роняет ген в полосу 0–300. Обнуление стоило бы дельты
    // 400 при разрешённых 150, поэтому мутация отклоняется — потомок равен родителю (D204).
    //
    // ⚠ **Единственная строка файла, закрывающая НЕЗАКРЫТЫЙ вопрос про игру, и эталоном она не
    // является.** Держится она на прочтении «разрешённая амплитуда = уже разыгранная дельта», а не
    // на `cap = amplitude × range` из §8.17 (см. шапку `applyFlagThreshold`): при втором прочтении
    // `400 ≤ cap 750`, и ген обязан обнулиться. Ответ владельца отдельным `D<next>` меняет эту
    // строку на `toBe(0)`; до ответа снимать с этой ветки золотые фикстуры дня 10 нельзя (D215).
    // Расходятся прочтения ровно здесь: родитель выше порога, но не выше `cap`, мутация роняет ген
    // в полосу `(0, порог)`. Остальные случаи теста от выбора не зависят.
    const parent = genomeWith([[GENE.choke_pause, 400]]);
    const down = mutation(parent, [[GENE.choke_pause, -150]]);
    normalizeMutation(content, down.pop, 1, 0, down.mutated, WAVE1);
    expect(down.child[GENE.choke_pause]).toBe(400);

    // Граница нестрогого сравнения. Родитель 0.1 — сам в подпороговой полосе (нормализация его
    // туда не заводит, но геном приходит и из импорта, и из реплея); мутация `+100` оставляет
    // потомка на 200, тоже ниже порога. Обнуление стоит дельты 100 при разыгранных 100 — равенство,
    // и превышения нет, поэтому переход РАЗРЕШЁН. Со строгим сравнением ген уехал бы в волну на
    // 200: подпороговым, то есть с поведением даром, — ровно тем случаем, ради которого D204
    // добавил порог в `derivePhenotype`.
    const inBand = genomeWith([[GENE.choke_pause, 100]]);
    const equal = mutation(inBand, [[GENE.choke_pause, 100]]);
    normalizeMutation(content, equal.pop, 1, 0, equal.mutated, WAVE1);
    expect(equal.child[GENE.choke_pause]).toBe(0);

    // Ровно в ноль — переход разрешён: дельта та же самая, что и запрошенная.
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
    const tight: GenomeLimits = { ceilingPermille: 90, maxCost: MIN_EVAL_MAX_COST };
    const imported = genomeWith([[GENE.choke_pause, 2000]]);
    normalizeFull(content, imported, tight);
    expect(imported[GENE.choke_pause]).toBe(0);
    expect(deviationSumPermille(content, imported)).toBeLessThanOrEqual(90);

    // То же самое в форме мутации — той, что работает 48 раз на поколение. Правилом 8 её проверить
    // нельзя: его подключение в `normalizeMutation` — объём T-0.8.2, а из правил дня 3 дельту
    // сокращает только 7, и на штатной стоимости `choke_pause` (ступенька высотой 1) сокращение
    // всегда даёт либо родителя, либо исходную дельту — подпороговой полосы не бывает. Поэтому
    // стоимость гена здесь линейна: форма `k·v` не выдумана (ею живут `decoy`, `swarm`, `toxin`
    // C5), а величина подобрана так, чтобы запас оказался мал.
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
    normalizeMutation(linearContent, pop, 1, 0, mutated, { ceilingPermille: 6000, maxCost: 12 });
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
    // предела в три прохода нет (D203). Ранг формы мутации — `|delta|` (C5, форма мутации):
    //
    //   1. правило 2: сумма 1700 при пределе 1600. Усугубляет её одна стойкость — у `hp` и `size`
    //      вклад в сумму стойкостей нулевой: база 1000, вклад 700, запас 600 →
    //      `trunc(700 × 600 / 700)` = 600, стойкость садится ровно на предел;
    //   2. правило 3: 3500 × 2000 = 7·10⁶ при пределе 6·10⁶. Дельты 2500 и 1000 → берётся `hp`:
    //      база 2·10⁶, вклад 5·10⁶, запас 4·10⁶ → `trunc(2500 × 4 / 5)` = 2000, то есть `hp` 3.0;
    //   3. правило 7: стоимость 56 при пределе 30. Наибольшая дельта — `hp` (2000), но запас
    //      отрицательный (30 − 40) → `hp` возвращается к родителю;
    //   4. правило 7: стоимость 40. Наибольшая дельта теперь у `size` (1000 против 600), запас
    //      снова отрицательный (30 − 32) → `size` к родителю. Ранг по вкладу взял бы здесь
    //      стойкость (вклад 9 против 8) и оставил бы `size` 1.875 — ровно та развилка, что вынесена
    //      владельцу отдельным вопросом;
    //   5. правило 7: стоимость 32, осталась одна стойкость: база 23, вклад 9, запас 7 →
    //      `trunc(600 × 7 / 9)` = 466, и стоимость садится на 28 = 10 + 6.25 + 6.25 + 5.43.
    const parent = genomeWith([
      [GENE.resist_kinetic, 500],
      [GENE.resist_oxidative, 500],
    ]);
    const many = mutation(parent, [
      [GENE.resist_enzymatic, 700],
      [GENE.hp, 2500],
      [GENE.size, 1000],
    ]);
    // Потолок адаптации здесь намеренно не связывает: правило 8 в форме мутации подключает
    // T-0.8.2, и связывающий потолок пришлось бы пересчитывать вместе с ним, а сам родитель
    // (две стойкости по 0.5 — это 1250 ‰) волне 1 не по карману. Предел стоимости — настоящий.
    const costOnly: GenomeLimits = { ceilingPermille: LOOSE.ceilingPermille, maxCost: MIN_EVAL_MAX_COST };
    normalizeMutation(content, many.pop, 1, 0, many.mutated, costOnly);
    expect(many.child[GENE.resist_enzymatic]).toBe(466);
    expect(many.child[GENE.hp]).toBe(1000);
    expect(many.child[GENE.size]).toBe(1000);
    expect(resistSum(many.child)).toBeLessThanOrEqual(1600);
    expect(many.child[GENE.hp] * many.child[GENE.size]).toBeLessThanOrEqual(6_000_000);
    expect(creatureCost(content, many.child)).toBe(28);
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

    // Дикий тип стоит 10, ступенька добавляет 10 при `camouflage` ≥ 0.1. Предел 17: вклад 10,
    // запас 7, предварительная поправка даёт 700 — и стоимость по-прежнему 20, потому что 700 всё
    // ещё выше порога ступеньки. Дальше дельта детерминированно уменьшается вдвое: 350, 175, 87 —
    // и только на 87 ступенька гаснет. Без проверки настоящего ограничения внутри исправления
    // тот же геном пришёл бы к 81 (шесть проходов внешнего цикла по формуле запаса) — разница
    // наблюдаема, и ради неё D203 требует именно проверки, а не веры в формулу.
    //
    // ⚠ Само число 87 держится на шаге уменьшения «пополам», который документами не задан
    // (дефект H19). Шаг выбран временно и вынесен владельцу вопросом; проверка «стоимость не выше
    // предела» строкой ниже от выбора шага не зависит, а эталон 87 — зависит.
    const limits: GenomeLimits = { ceilingPermille: 6000, maxCost: 17 };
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
    expect(child[GENE.camouflage]).toBe(87);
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
