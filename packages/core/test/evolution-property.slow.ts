/**
 * T-0.3.9 · свойство эволюции: первая половина критерия приёмки дня 3 (D211, D214).
 *
 * **Почему файл отдельный и почему не `*.test.ts`.** Карточка называет местом теста дополнение
 * `packages/core/test/evolution.test.ts`, и это расхождение объявлено вслух: обе проверки гоняют
 * тридцать два забега по двенадцать поколений полной оценки — минуты, а не секунды, — а «Грабли»
 * той же карточки требуют держать их ВНЕ обычного `pnpm test`, иначе день 4 будет ждать их на
 * каждом запуске. Конвенции тегов в репозитории нет, `process.env` в тестах ядра запрещён режимом
 * §17.2, поэтому отбор идёт раскладкой файлов: `vitest.workspace.ts` собирает `test/**\/*.test.ts`
 * и этот файл не видит, а `vitest.slow.config.ts` собирает `test/**\/*.slow.ts` и видит только его.
 * Запуск — `pnpm test:slow`, и обе команды поля «Готово, когда» карточки требуют правки владельцем
 * по протоколу `antigen-docs`: как написаны, они выбирают ноль тестов.
 *
 * Быстрая половина работы карточки живёт в `packages/core/test/evolution.test.ts`, блок
 * «T-0.3.9 · оснастка свойства эволюции»: там закреплены единица утечки, соглашение о медиане,
 * содержимое замороженной расстановки, деривация сидов и заморозка снимка `E(g−1)`. Здесь — только
 * то, ради чего гоняются тридцать два забега.
 *
 * **Проверок две, и вторая не украшение** (D211). Первая — штатные двенадцать поколений с
 * растущими волнами: она показывает, что полный конвейер работает и достигает заявленной кривой
 * давления. Сама по себе она не доказывает ничего: за двенадцать волн бюджет `B(w)` растёт со 158
 * до 763 при неизменном уроне башен и окне спавна не более 30 с, то есть плотность биомассы в
 * секунду растёт впятеро без всякой эволюции. Вторая проверка сравнивает эволюционировавший состав
 * с ЗАМОРОЖЕННЫМ при одинаковых бюджете, номере волны, расстановке и сидах — в этой паре рост
 * бюджета сокращается, и остаётся ровно вклад одного шага эволюции (D214).
 *
 * **Порядок работ соблюдён и он часть результата** (D211): сперва собран исполнитель
 * (`test/fixtures/evolution-line.ts`), затем расстановка подобрана на наборе сидов `day3-calib`,
 * заморожена в `fixtures/layouts/static-bloodstream.json` и только потом проверена на наборе
 * `day3-control`, в подборе не участвовавшем. Порог парного эффекта установлен по калибровочным
 * числам ДО прогона на контрольных сидах — его подгонка под контрольный результат обесценила бы обе
 * проверки. Полученные числа обоих наборов выписаны в `docs/agents/phase0-day3-log.md`.
 *
 * **Чем выбрана расстановка фикстуры.** Критерий подбора зафиксирован ДО прогонов и применялся
 * только к калибровочным числам: (1) утечка первого поколения не выше 5 % на КАЖДОМ калибровочном
 * сиде, а не только по медиане — нижняя граница и есть работа этой расстановки; (2) утечка
 * двенадцатого не ниже 30 % с запасом; (3) среди прошедших — та, что несёт больше видов урона, к
 * которым у прототипа есть стойкость: оборону одного вида урона популяция пробивает одним геном, и
 * мерила бы такая проверка меньше; (4) при равенстве — больший медианный парный эффект. Сверх
 * критерия отброшены расстановки с заведомо мёртвым стволом: в отобранной каждая из восьми башен
 * стреляет хотя бы на одном из двух входов. Что все восемь клеток проходят `canPlace` (§5.2) и что
 * вся расстановка стоит 920 АТФ — проверяется тестом в `evolution.test.ts`, а не заявляется здесь.
 *
 * Линия обоих тестов считается один раз и запоминается: фильтр `-t` включает один тест, полный
 * прогон файла — оба, и во втором случае вторая проверка берёт уже посчитанное.
 */

import { describe, expect, it } from 'vitest';

import type { LineResult } from './fixtures/evolution-line';
import {
  CONTROL_RUNS,
  GENERATIONS,
  calibrationSeeds,
  controlSeeds,
  evolutionLine,
  meanPaired,
  median,
  positiveCount,
  spread,
  staticLayout,
} from './fixtures/evolution-line';

/**
 * Нижняя граница кривой давления: утечка первого поколения не выше 5 % (§17.9, §19.2).
 *
 * Это требование к РАССТАНОВКЕ: она обязана держать первую эволюционировавшую волну почти всухую,
 * иначе «рост утечки» начинался бы с середины шкалы и ничего не значил.
 */
const FIRST_MAX_PERMILLE = 50;

/**
 * Верхняя граница: к двенадцатому поколению утечка не ниже 30 % (§17.9 — день 3 принимает
 * смягчённый порог; полные 40 % против полностью статичной обороны — T-2.27).
 */
const LAST_MIN_PERMILLE = 300;

/**
 * Потолок доли §18.2: утечка — часть выпущенной биомассы, и 1000 ‰ это 100 %.
 *
 * Проверка стоит рядом с порогом ≥300 ‰ намеренно. Порог сравнивает число с числом и не отличает
 * промилле от десятитысячных: подменённый делитель даёт «медиану 7771 ‰», которая проходит порог с
 * запасом и означает утечку в 777 % — величину, физически невозможную. Единица закреплена ещё и
 * быстрым тестом (`evolution.test.ts`), но обе половины приёмки обязаны краснеть сами.
 */
const MAX_LEAK_PERMILLE = 1000;

/** Волна первого поколения линии — вторая (D202: поколение `g` собирает волну `g + 1`). */
const FIRST_LINE_WAVE = 2;

/**
 * Минимально значимый парный эффект, промилле: медиана средних парных разниц по забегу (D214).
 *
 * Число установлено при калибровке на сидах `day3-calib` (8 забегов) ДО прогона на контрольных.
 * Правило порога записано вместе с числом, потому что само правило и есть содержание решения:
 * берётся ПОЛОВИНА калибровочной медианы, округлённая вниз до пяти промилле. Половина — запас на
 * то, что контрольная выборка другая; округление — чтобы порог не выглядел подобранным до единицы.
 *
 * Калибровка дала медиану среднего эффекта забега 49 ‰ при разбросе 22…86 ‰ и 8 положительных
 * забегах из 8. Правило по ней: `trunc(49 / 2)` = 24, `trunc(24 / 5) × 5` = **20**. Все числа
 * калибровки выписаны в `docs/agents/phase0-day3-log.md`.
 *
 * Подстраивать его под контрольный результат нельзя ни при каком исходе: красная проверка при
 * честном пороге — это результат, а зелёная при подогнанном — брак, который отравит калибровку
 * дня 8.
 */
const MIN_EFFECT_PERMILLE = 20;

/**
 * Сколько забегов из тридцати двух обязаны дать положительный средний парный эффект.
 *
 * Требовать улучшения на каждом переходе нельзя (D214: возможны плато и размены между слагаемыми
 * приспособленности), поэтому распределение проверяется долей забегов, а не каждым переходом.
 * Порог — две трети выборки, округлённые ВВЕРХ: `ceil(32 × 2 / 3)` = 22. Калибровка дала 8 из 8, и
 * две трети оставляют запас на то, что контрольные сиды окажутся тяжелее. Правило записано до
 * прогона контрольных сидов, как и порог эффекта.
 */
const MIN_POSITIVE_RUNS = 22;

/** Забеги контрольного набора; считаются один раз на прогон файла. */
let cached: LineResult[] | null = null;

function controlLines(): LineResult[] {
  if (cached !== null) return cached;
  const lines: LineResult[] = [];
  // Своя расстановка на забег: `Layout` изменяем (D119), и общий экземпляр связал бы тридцать два
  // «независимых запуска» D211 друг с другом — сегодня молча, а с первым `applyBuildAction` громко.
  for (const seed of controlSeeds(CONTROL_RUNS)) lines.push(evolutionLine(staticLayout(), seed, GENERATIONS));
  cached = lines;
  return lines;
}

/** Срез кривой на поколении `generation`: значения по забегам плюс волна, на которой они сняты. */
function leaksAt(lines: readonly LineResult[], generation: number): { wave: number; values: number[] } {
  const values: number[] = [];
  let wave = 0;
  for (const line of lines) {
    const point = line.points[generation - 1];
    if (point.generation !== generation) {
      throw new Error(`leaksAt: точка ${generation - 1} несёт поколение ${point.generation}`);
    }
    if (wave === 0) wave = point.wave;
    if (point.wave !== wave) throw new Error(`leaksAt: поколение ${generation} снято на разных волнах`);
    values.push(point.leakPermille);
  }
  return { wave, values };
}

/** Строка отчёта «медиана и разброс» — числа приёмки печатаются, а не пересказываются. */
function report(label: string, values: readonly number[]): string {
  const range = spread(values);
  return `${label}: медиана ${median(values)} ‰, разброс ${range.min}…${range.max} ‰`;
}

describe('T-0.3.9 · свойство эволюции против неизменной обороны', () => {
  it('Против статичной расстановки утечка растёт с ≤5 % до ≥30 % за 12 поколений', () => {
    const lines = controlLines();
    const first = leaksAt(lines, 1);
    const last = leaksAt(lines, GENERATIONS);

    const curve: string[] = [];
    for (let generation = 1; generation <= GENERATIONS; generation++) {
      const slice = leaksAt(lines, generation);
      const range = spread(slice.values);
      curve.push(
        `  поколение ${generation} (волна ${slice.wave}): медиана ${median(slice.values)} ‰, ` +
          `разброс ${range.min}…${range.max} ‰`,
      );
    }
    console.log(`Кривая утечки, ${lines.length} забегов на контрольных сидах:\n${curve.join('\n')}`);

    // Кривая покрывает ровно двенадцать поколений и начинается на волне 2: сдвиг на поколение или
    // укороченная линия прошли бы оба порога незамеченными.
    for (const line of lines) expect(line.points).toHaveLength(GENERATIONS);
    expect(first.wave).toBe(FIRST_LINE_WAVE);
    expect(last.wave).toBe(FIRST_LINE_WAVE + GENERATIONS - 1);

    // Доля §18.2 не бывает больше 100 %: подменённый делитель проходит порог ≥300 ‰ с запасом.
    for (const line of lines) {
      for (const point of line.points) {
        expect(point.leakPermille).toBeGreaterThanOrEqual(0);
        expect(point.leakPermille).toBeLessThanOrEqual(MAX_LEAK_PERMILLE);
      }
    }

    expect(median(first.values)).toBeLessThanOrEqual(FIRST_MAX_PERMILLE);
    expect(median(last.values)).toBeGreaterThanOrEqual(LAST_MIN_PERMILLE);
  });

  it('Эволюционировавший состав бьёт замороженный на контрольных сидах', () => {
    // Сиды контроля обязаны отличаться от сидов, на которых подбиралась расстановка (D211).
    // Проверка стоит здесь, а не подразумевается: общий сид сделал бы «held-out» словом.
    const calibration = calibrationSeeds(CONTROL_RUNS);
    for (const seed of controlSeeds(CONTROL_RUNS)) {
      expect(calibration).not.toContain(seed);
    }

    const lines = controlLines();
    const effects = lines.map((line) => line.meanDiffPermille);
    const adaptive = lines.flatMap((line) => line.transitions.map((t) => t.adaptivePermille));
    const control = lines.flatMap((line) => line.transitions.map((t) => t.controlPermille));
    const diffs = lines.flatMap((line) => line.transitions.map((t) => t.diffPermille));

    console.log(
      [
        `Контрольная пара, ${lines.length} забегов × ${GENERATIONS - 1} переходов:`,
        `  ${report('эволюционировавший состав', adaptive)}`,
        `  ${report('замороженный состав', control)}`,
        `  ${report('парная разница по переходам', diffs)}`,
        `  ${report('средний парный эффект забега', effects)}`,
        `  забегов с положительным эффектом: ${positiveCount(effects)} из ${effects.length}`,
      ].join('\n'),
    );

    // Эффект забега — ПАРНАЯ разница по его переходам, а не разность медиан двух веток (D214):
    // непарное сравнение не сокращает рост `B(w)` и вчетверо шире по разбросу.
    expect(effects).toEqual(lines.map((line) => meanPaired(line.transitions)));
    // Пара обязана быть парой: у обеих веток один номер волны и один бюджет (D214).
    for (const line of lines) {
      expect(line.transitions).toHaveLength(GENERATIONS - 1);
      for (const transition of line.transitions) {
        expect(transition.diffPermille).toBe(transition.adaptivePermille - transition.controlPermille);
        expect(transition.biomassBudget).toBeGreaterThan(0);
      }
    }

    expect(median(effects)).toBeGreaterThanOrEqual(MIN_EFFECT_PERMILLE);
    expect(positiveCount(effects)).toBeGreaterThanOrEqual(MIN_POSITIVE_RUNS);
  });
});
