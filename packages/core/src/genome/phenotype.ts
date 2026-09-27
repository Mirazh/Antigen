/**
 * Фенотип: геном → набор целых величин, которыми оперирует симуляция (GDD §7.6), и целочисленная
 * стоимость биомассы (D80, D81).
 *
 * Геном неизменяем в течение волны, поэтому фенотип выводится один раз при спавне: тик читает
 * `Phenotype`, а не геном. Тот же модуль даёт стоимость, на которой день 3 строит состав волны
 * (`cost` — он же урон ядру при утечке, §7.1), и `flowFieldClass` — проекцию генома на параметры
 * цены клетки, которую ждёт `flowfield.ts` с дня 1.
 *
 * **Три базовые константы живут здесь** (решение про раскладку кода, записано в журнале дня): HP
 * дикого типа 40, скорость 61 ед./тик при `speed = 1.0` и базовая стоимость 10 биомассы
 * (`BASE_COST` канона C5). В контенте им места нет: `tuning.schema.json` объявляет закрытый список
 * ключей (§24.3), `gene.schema.json` их не содержит, а сами числа существуют только прозой §7.6,
 * §7.3 и C5 — то есть меняются вместе с формулой, а не как ручка настройки §18.5. Прецедент —
 * таблицы `SIZE_MUL_PERMILLE` и `LOG2_PERMILLE` в `math/int.ts`. Имя `BASE_COST` в ядре уже занято
 * таблицей базовых цен клетки (`flowfield.ts`), поэтому здесь оно `BASE_BIOMASS_COST_MILLI`.
 *
 * Чего в фенотипе намеренно нет:
 *
 * - **`markPenalty`.** Строка §7.6 `resistEff = clamp(resist − markPenalty, 0, 800)` смешивает
 *   статическую величину с состоянием метки (колонка `markedTicks`, D83): метка появляется в
 *   середине волны, а фенотип выведен при спавне. В `resist` кладутся базовые стойкости, вычитание
 *   метки живёт в конвейере урона (T-0.2.4).
 * - **`armorEff`.** Он зависит от типа урона (`trunc(v/2)` для enzymatic) и от улучшения стрелка
 *   (0 при `complement.a1`), поэтому в `armorShell` лежит сырой ген, а не эффективная оболочка.
 * - **`spawnIntervalTicks`.** Строка в таблице §7.6 есть, а в объявлении `interface Phenotype` —
 *   нет, и то же имя в §8.11 означает другое (интервал между группами входа). Интервал внутри
 *   группы принадлежит очереди спавна (T-0.2.3), и заводить под ним поле фенотипа значило бы
 *   свести два разных числа под одним именем.
 * Правило 9 C5 (флаговый ген ниже порога сбрасывается в 0) действует **и здесь** — D204. Прежняя
 * шапка отдавала его одной `normalizeGenome` (T-0.3.2); нормализацию не проходят ручной,
 * импортированный и пришедший из реплея геном, и `choke_pause` в полосе 0,05–0,3 давал существу
 * поведение даром: `chokePauseTicks` больше нуля без слагаемого `flat` в стоимости (D169) и без
 * иконки. Общий источник обоих мест — `effectiveGeneValue` ниже: два независимых сравнения с
 * порогом разошлись бы на первой же правке.
 */

import { GENE_COUNT } from '../content/biome';
import type { ContentIndex, GeneData, Tuning } from '../content/index';
import type { ClassParams } from '../flowfield/flowfield';
import { SIZE_MUL_PERMILLE, clamp, roundHalfUp } from '../math/int';
// Тиков в секунде — общая константа шага §17.2: из неё считаются `chokePauseTicks` и `latencyTicks`.
import { TICKS_PER_SECOND } from '../math/time';

import { GENE, type Genome } from './genome';
import { visualKey } from './quantize';

/** HP дикого типа при `hp = 1.0` и `size = 1.0` (§7.6, §7.3, C5). */
const BASE_HP = 40;
/** Скорость дикого типа при `speed = 1.0` и `size = 1.0`: 61 ед./тик = 1.2 кл/с (§7.6, C5). */
const BASE_SPEED_UNITS_PER_TICK = 61;
/** `BASE_COST` C5 в милли-единицах: 10 биомассы у дикого типа (§7.1, §24.2). */
const BASE_BIOMASS_COST_MILLI = 10_000;
/** Нижняя граница стоимости существа: `max(4, …)` (§7.1, D80). Она же стоимость осколка и споры. */
const MIN_BIOMASS_COST = 4;
/** Единиц в клетке (D4, §17.2): 1 клетка = 1024 единиц позиции. */
const CELL_UNITS = 1024;
/** Потолок стойкости в промилле — `clamp(…, 0, 800)` строки `resistEff` §7.6. */
const RESIST_MAX_PERMILLE = 800;
/** Нижняя граница ряда `sizeMul` в промилле: `SIZE_MUL_PERMILLE[0]` — это `size` 0.7 (§7.6). */
const SIZE_MUL_BASE_PERMILLE = 700;
/** Шаг ряда `sizeMul`: 0.1 единицы игрока, то есть 100 ‰ (§7.6). */
const SIZE_MUL_STEP_PERMILLE = 100;
/** `aoeHitRadius = +0.25·(size − 1)` клетки (§7.6) — коэффициент в промилле. */
const AOE_RADIUS_PER_SIZE_PERMILLE = 250;
/** `acquireDelayTicks = 30 × camouflage` (§7.6, C5: захват через 1.5·v с). */
const ACQUIRE_DELAY_TICKS_PER_UNIT = 30;
/** `burrowTicks` — первое слагаемое `max`: `60 × burrow` тиков, то есть 3·v секунды (§7.6, C5). */
const BURROW_TICKS_PER_UNIT = 60;
/** Скорость под тканью — ×0.6 (C5, §7.4), в промилле. */
const UNDERGROUND_SPEED_PERMILLE = 600;
/** `toxin` — `8·v` DPS башне или стене в соседней клетке (C5, §7.4). */
const TOXIN_DPS_PER_UNIT = 8;

/**
 * Фенотип — объявление §7.6 дословно, поле в поле и в том же порядке.
 *
 * Все доли — в промилле, все времена — в тиках, все расстояния — в промилле клетки: тик работает
 * целыми (§17.2).
 */
export interface Phenotype {
  maxHp: number;
  speedUnitsPerTick: number;
  biomassCost: number;
  /** 4 значения: kinetic, oxidative, enzymatic, signal — промилле, без вычитания метки. */
  resist: Int32Array;
  armorShell: number;
  regenPermillePerTick: number;
  aoeHitRadiusPermille: number;
  acquireDelayTicks: number;
  burrowTicks: number;
  burrowEnabled: boolean;
  splitCount: number;
  sporeChancePermille: number;
  toxinDps: number;
  decoyPermille: number;
  swarmPermille: number;
  towerFearPermille: number;
  chokePauseTicks: number;
  latencyTicks: number;
  groupSize: number;
  pathPreferencePermille: number;
  /**
   * Номер поля flow-field, по которому ходит существо. Уникален **в пределах волны**, поэтому
   * назначает его `startWave` по порядку `WaveSpec.groups` (при `burrow` > 0 — два поля подряд,
   * §7.6, C3), а не `derivePhenotype`, который волны не видит. До назначения здесь стоит −1:
   * ноль означал бы «поле 0» и молча увёл бы существо по чужому маршруту.
   */
  flowFieldClass: number;
  /** `fnv1a32Words(quantizeForVisual(g))` — ключ кэша внешности (§7.6, ART §4.3, D36). */
  visualKey: number;
}

/**
 * Число единиц игрока в тысячные доли, целым. Через `roundHalfUp` — единственную функцию
 * округления ядра (D81): `k = 0.6` обязан стать ровно 600, а `Math.trunc` на другом коэффициенте
 * молча потерял бы единицу.
 */
function thousandths(value: number): number {
  return roundHalfUp(value * 1_000_000);
}

/**
 * Значение гена после правила 9 C5: флаговый ген ниже своего порога читается нулём (D204).
 *
 * Флаговый ген — тот, у которого в данных есть `flagThreshold` («ниже — ген считается 0»); их три,
 * и порог у каждого свой (0,3 с, 0,1 и 0,5 с). Число сюда не выписывается: оно живёт в
 * `genes.json`, как и всякое число игры (§18.5). `flagThreshold` равен `cost.onlyAbove` — это
 * пришпилено проверкой контента, — поэтому обнуление и бесплатность включаются на одном и том же
 * значении и сравнение здесь такое же нестрогое, как в `genomeCost` (D163).
 *
 * Порог в данных записан в единицах игрока, а `Genome` хранит промилле у непрерывного гена и целое
 * у целочисленного (`scale`), поэтому перевод — `roundHalfUp(threshold × scale × 1000)`: тот же
 * приём, которым `quantize.ts` считает границу иконки, и то же единственное округление ядра (D81).
 *
 * Экспортируется, потому что мест применения три (D204): вывод фенотипа здесь, нормализация
 * (T-0.3.2) и сокращение дельты мутации. Два независимых сравнения с порогом разошлись бы, и
 * разошлись бы молча — ген просто перестал бы обнуляться в одном из мест.
 */
export function effectiveGeneValue(g: Genome, gene: GeneData): number {
  const threshold = gene.flagThreshold;
  if (threshold === undefined) return g[gene.index];
  const value = g[gene.index];
  return value >= roundHalfUp(threshold * gene.scale * 1000) ? value : 0;
}

/**
 * Множитель скорости от размера — `size^−0.35` из ряда §7.6 (`Math.pow` в ядре запрещён, §17.2).
 *
 * Индекс — `round((size − 0.7)/0.1)` (§7.6), и в промилле это `roundHalfUp((size − 700) × 10)`:
 * деление на 1000 сидит внутри `roundHalfUp`, поэтому множитель именно 10, а не 1. Индекс
 * зажимается в ряд: диапазон `size` 0.7–2.0 (C5) его не нарушает, но ненормализованный геном из
 * фаззинга (день 9) иначе прочитал бы `undefined` и получил `NaN` в хэшируемом поле.
 */
function sizeMulPermille(sizePermille: number): number {
  const raw = roundHalfUp((sizePermille - SIZE_MUL_BASE_PERMILLE) * (1000 / SIZE_MUL_STEP_PERMILLE));
  return SIZE_MUL_PERMILLE[clamp(raw, 0, SIZE_MUL_PERMILLE.length - 1)];
}

/**
 * Стоимость генома в биомассе — целочисленный порядок D80: `cost = max(4, roundHalfUp(10000 +
 * Σ cost_i_milli))`, где `cost_i_milli = flat·[v ≥ onlyAbove] + trunc(k_milli × (v − offset)^pow /
 * 1000^pow)`.
 *
 * Единицы. `v` и `offset` — в промилле единиц игрока (целочисленный ген, у которого `scale = 1`,
 * поднимается ×1000), `k_milli = 1000·k`, делитель `1000^pow`. Якорь D80 сходится точно и целыми:
 * «Панцирные» дают 7200 + 4000 + 4000 − 1500 = 13700 милли, `roundHalfUp(23700) = 24`.
 *
 * ⚠ Запись D80 в каноне («делитель `1000^(pow−1)`») буквально не сходится ни в одной трактовке
 * единиц: при `pow = 2` она даёт 4 милли вместо 4000, то есть теряет якорь собственного решения.
 * Взята единственная форма, которая его держит; расхождение вынесено наверх отчётом задачи и
 * правится в документе, а не здесь.
 *
 * Порог `onlyAbove` — **нестрогий** (D163): на самом пороге ген уже включён правилом 9 C5, и при
 * строгом `>` получился бы активный, но бесплатный ген.
 *
 * `pow` разворачивается в умножение (`pow ∈ {1, 2}`, §7.2): оператор `**` и `Math.pow` в ядре
 * запрещены (§17.2), а неизвестная степень роняет контент, а не считается «как-нибудь».
 *
 * Округление — одно, в самом конце. Поштучное округление слагаемых сдвинуло бы стоимость на 1–2
 * биомассы, а стоимость — это и урон ядру при утечке (D22), и делитель `n = floor(B_eval/cost)` в
 * оценке, и правило 7 нормализации.
 */
export function genomeCost(g: Genome, content: ContentIndex): number {
  let sumMilli = 0;
  for (let i = 0; i < GENE_COUNT; i++) {
    const gene = content.genes[i];
    const cost = gene.cost;
    // Промилле единиц игрока: непрерывный ген уже хранится в них, целочисленный поднимается.
    const v = gene.scale === 1 ? g[i] * 1000 : g[i];

    if (v >= thousandths(cost.onlyAbove)) sumMilli += thousandths(cost.flat);

    const kMilli = thousandths(cost.k);
    const d = v - thousandths(cost.offset);
    let term: number;
    if (cost.pow === 1) term = Math.trunc((kMilli * d) / 1000);
    else if (cost.pow === 2) term = Math.trunc((kMilli * d * d) / 1_000_000);
    else throw new Error(`genomeCost: степень ${cost.pow} у гена «${gene.id}» — D80 знает только 1 и 2`);

    // `cost.floor` — нижний предел возврата при `v < default` (колонка «Стоимость» C5: «при v<1 —
    // возврат до −6»). У `mutability` он гасит скидку, которой в таблице нет вовсе.
    if (cost.floor !== undefined) term = Math.max(thousandths(cost.floor), term);
    sumMilli += term;
  }
  return Math.max(MIN_BIOMASS_COST, roundHalfUp(BASE_BIOMASS_COST_MILLI + sumMilli));
}

/**
 * Та же величина, что `genomeCost`, в том порядке аргументов, каким её зовёт псевдокод §8.17
 * (`creatureCost(content, genome)`).
 *
 * Именно синоним, а не вторая реализация: две копии формулы разошлись бы при первой же правке
 * ручек, а зовут их разные дни — `evaluate` и `composeWave` (§8.17) против нормализации (§7.5).
 */
export function creatureCost(content: ContentIndex, g: Genome): number {
  return genomeCost(g, content);
}

/**
 * Фактический урон ядру от одного утёкшего существа — `trunc(biomassCost / run.leakDamageDivisor)`
 * (D22, D199).
 *
 * Функция одна на два места, и это решение D206: тем же выражением считает урон шаг утечки
 * (`sim/step.ts`) и знаменатель слагаемого `coreDamage_n` приспособленности (§8.5:
 * «`leakDamage = biomassCost`»). Пока ручка равна единице, две копии выглядели бы одинаково — а
 * при делителе больше единицы разошлись бы молча: числитель делился бы, знаменатель нет, и
 * слагаемое весом 4500 уперлось бы в `1/d`, то есть эволюция перестала бы гнаться за утечкой.
 *
 * При делителе 1 деления нет вовсе — так записано D22 и так сохранены все хэши фазы 0.
 *
 * @param tuning ветка ручек: делитель живёт в разделе `run` (D199)
 * @param biomassCost стоимость существа — `creatureCost` генома или `Phenotype.biomassCost`
 */
export function leakDamage(tuning: Tuning, biomassCost: number): number {
  const divisor = tuning.run.leakDamageDivisor;
  return divisor === 1 ? biomassCost : Math.trunc(biomassCost / divisor);
}

/**
 * Проекция генома на параметры цены клетки — вход `costK`, `passableFor` и `buildFlowField`
 * (§5.3, C3). Именно то, что шапка `flowfield.ts` дня 1 обещает под этим именем.
 *
 * Собирается из **генома**, а не из фенотипа: в `Phenotype` нет `burrowPermille` (там `burrowTicks`
 * и `burrowEnabled`), а без него `barrier` перестал бы быть проходимым для норного класса.
 *
 * Одноимённое поле `Phenotype.flowFieldClass` — другое: там номер поля в волне, его выдаёт
 * `startWave`. Два имени разведены сознательно (§7.6 против §5.3).
 *
 * **Правило 9 действует и здесь** (D226): `tower_fear` уходит в цену клетки через
 * `effectiveGeneValue`, а не сырым. Иначе подпороговый ген давал бы слагаемое `fear_penalty` (C3) —
 * ровно то «поведение даром, без стоимости и без иконки», ради запрета которого правило и принято,
 * — и правило 9 из трёх флаговых генов работало бы фактически на двух: `Phenotype.towerFearPermille`
 * не читает никто, и цена клетки была единственным читателем гена в симуляции.
 *
 * D204 перечислял три места применения — после мутации, после каждого сокращения дельты и в
 * `derivePhenotype`; `flowFieldClass` четвёртое, и D226 добавил его к перечню вместе с признаками
 * ниш. Момент выбран не случайно: `tower_fear` — ген фазы 1 и в прототипе заперт, поэтому правка не
 * сдвинула ни одного хэша; на фазе 1 она стоила бы новых фикстур реплея.
 */
export function flowFieldClass(content: ContentIndex, g: Genome): ClassParams {
  return {
    burrowPermille: g[GENE.burrow],
    resistSignalPermille: g[GENE.resist_signal],
    towerFearPermille: effectiveGeneValue(g, content.genes[GENE.tower_fear]),
    pathPreferencePermille: g[GENE.path_preference],
    // Порог стромы D309 — ручка контента, а не ген: класс несёт его, чтобы обе проходимости класса
    // (клетки и угла) читали его из одного места (`walksStroma`), а не литералом в ядре (§18.5).
    stromaPathPreferencePermille: content.tuning.movement.stromaPathPreferencePermille,
    // Два поля ниже дописала T-0.2.4 вместе с `expectedDamage`: §5.3 считает ожидаемый урон как
    // `dpsEffective(tower, genome_k) × crossTicks / 20`, то есть цене клетки нужны и сам геном
    // (стойкости, оболочка), и скорость класса. Скорость берётся тем же выражением §7.6, что и в
    // `derivePhenotype`, — общей функцией, а не второй копией формулы.
    genome: g,
    speedUnitsPerTick: speedUnitsPerTick(g),
  };
}

/**
 * `speedUnitsPerTick = trunc(61 × speed × sizeMul[…] / 10⁶)` — строка §7.6.
 *
 * Вынесено из `derivePhenotype`, потому что читателей стало два: фенотип существа и `ClassParams`
 * поля flow-field. Две копии выражения разъехались бы на первом же изменении таблицы `sizeMul`, и
 * поле повело бы существ по маршруту, посчитанному для другой скорости.
 */
function speedUnitsPerTick(g: Genome): number {
  return Math.trunc((BASE_SPEED_UNITS_PER_TICK * g[GENE.speed] * sizeMulPermille(g[GENE.size])) / 1_000_000);
}

/**
 * Геном → фенотип (§7.6). Чистая функция: ни ГСЧ, ни состояния волны, ни времени.
 *
 * Все деления — `Math.trunc`, все входы — в промилле (§17.2). Поля запертых генов считаются, а не
 * обнуляются: ген заперт значением по умолчанию (§7.7), и формула обязана давать на нём то же, что
 * даст в фазе 1, когда его разморозят.
 */
export function derivePhenotype(g: Genome, content: ContentIndex): Phenotype {
  const size = g[GENE.size];
  const burrow = g[GENE.burrow];

  // Правило 9 C5 в редакции D204: три флаговых гена читаются через порог из данных, а не как есть.
  // Перечислены поимённо, а не циклом по всем генам: полей `Phenotype` у них три штуки и каждое
  // считается своей формулой §7.6. Что флаговых генов ровно три, держит `phenotype.test.ts`.
  const chokePause = effectiveGeneValue(g, content.genes[GENE.choke_pause]);
  const towerFear = effectiveGeneValue(g, content.genes[GENE.tower_fear]);
  const latency = effectiveGeneValue(g, content.genes[GENE.latency]);

  // Имя локали отличается от имени поля намеренно: одноимённая функция `speedUnitsPerTick` — общий
  // источник этого выражения для фенотипа и для `ClassParams` (T-0.2.4).
  const speedPerTick = speedUnitsPerTick(g);

  // `ticksPerCell` строки `burrowTicks` §7.6 — это `crossTicks = 1024 / speedUnitsPerTick` C3 и
  // §5.3 под другим именем (единственное вхождение имени во всём пакете). Деление на 0.6 —
  // «время прохода 1 клетки на ×0.6», то есть умножение на 1000 и деление на 600 ‰. Нулевая
  // скорость возможна только у ненормализованного генома, и `max(1, …)` не даёт ей превратить
  // хэшируемое поле в `Infinity`.
  const crossTicks = Math.trunc(CELL_UNITS / Math.max(1, speedPerTick));
  const undergroundCrossTicks = Math.trunc((crossTicks * 1000) / UNDERGROUND_SPEED_PERMILLE);

  return {
    maxHp: Math.trunc((BASE_HP * g[GENE.hp] * size) / 1_000_000),
    speedUnitsPerTick: speedPerTick,
    biomassCost: genomeCost(g, content),
    resist: Int32Array.of(
      clamp(g[GENE.resist_kinetic], 0, RESIST_MAX_PERMILLE),
      clamp(g[GENE.resist_oxidative], 0, RESIST_MAX_PERMILLE),
      clamp(g[GENE.resist_enzymatic], 0, RESIST_MAX_PERMILLE),
      clamp(g[GENE.resist_signal], 0, RESIST_MAX_PERMILLE),
    ),
    armorShell: g[GENE.armor_shell],
    // `regen` — HP в секунду, и начисляется он «+v HP каждые 20 тиков» (C5, D78: `tick % 20`).
    // В поле лежит слагаемое тик-аккумулятора в промилле HP, то есть сам ген: делить его на 20
    // здесь нельзя — начисление происходит раз в 20 тиков, а не каждый тик (имя поля дано §7.6).
    regenPermillePerTick: g[GENE.regen],
    // Хвостовой `| 0` — правило §17.2 «результат — `| 0` после проверки диапазона», и здесь он
    // не украшение: `250 × (size − 1000)` — единственный знакопеременный числитель файла, а на
    // `size` 997–999 ‰ частное лежит в (−1, 0), где `Math.trunc` возвращает −0. Поле уезжает в
    // фенотип как есть, и −0 разошёлся бы с 0 в `Object.is`, в снапшоте и в сериализации — ровно
    // то, чем `| 0` в `roundHalfUp` объяснён в шапке `math/int.ts`. Остальные `Math.trunc` файла
    // обходятся без него по правилу выше: их числители на диапазонах генов C5 неотрицательны.
    aoeHitRadiusPermille: Math.trunc((AOE_RADIUS_PER_SIZE_PERMILLE * (size - 1000)) / 1000) | 0,
    acquireDelayTicks: Math.trunc((ACQUIRE_DELAY_TICKS_PER_UNIT * g[GENE.camouflage]) / 1000),
    burrowTicks: Math.max(Math.trunc((BURROW_TICKS_PER_UNIT * burrow) / 1000), undergroundCrossTicks),
    burrowEnabled: burrow > 0,
    splitCount: g[GENE.split_on_death],
    sporeChancePermille: g[GENE.spores],
    toxinDps: Math.trunc((TOXIN_DPS_PER_UNIT * g[GENE.toxin]) / 1000),
    decoyPermille: g[GENE.decoy],
    swarmPermille: g[GENE.swarm],
    towerFearPermille: towerFear,
    chokePauseTicks: Math.trunc((TICKS_PER_SECOND * chokePause) / 1000),
    latencyTicks: Math.trunc((TICKS_PER_SECOND * latency) / 1000),
    groupSize: g[GENE.group_size],
    pathPreferencePermille: g[GENE.path_preference],
    flowFieldClass: -1,
    visualKey: visualKey(g),
  };
}
