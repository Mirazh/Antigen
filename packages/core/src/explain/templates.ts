/**
 * Шаблоны карт мутаций и их плейсхолдеры (T-0.4.3). Канон C6 («Шаблоны текста», «Формулы
 * плейсхолдеров», «Выбор шаблона»), GDD §8.14, §24.3.
 *
 * Это граница языка: дальше ядро не идёт. Наружу уходят только id с префиксом пространства (D37) и
 * целые числа (D128), а текст собирает `apps/game/src/i18n` по ключу `card.<шаблон>` (§14.6).
 * Шаблон при этом — текст блоков «Что изменилось» и «Почему», а НЕ вся карта (D230): заголовок
 * «Поколение {gen} · линия „{niche_name}“» и блок «Чем ответить» панель собирает сама из
 * `MutationCard.niche` и `counterHints[]`, поэтому плейсхолдера `{counter}` не существует.
 *
 * **Значения заголовка при этом кладёт ядро** (D244): панель собирает заголовок из полей карты, а
 * имя линии из номера ниши не выводится — его считает `nicheName` по центроидам ПРЕДЭВОЛЮЦИОННОЙ
 * популяции, которой у панели уже нет. Отсюда `CARD_HEADER_PLACEHOLDERS`: `params` несёт
 * плейсхолдеры шаблона И заголовка, и `niche_name` есть у каждой карты.
 *
 * **Дробей ядро не выпускает.** Доли — целые проценты через единственное округление `roundHalfUp`
 * (D127, D81), `{sec}` — целые десятые доли секунды (D236), а деление на десять и разделитель
 * дробной части принадлежат `t()` с его `Intl.NumberFormat`. Знак `{delta_signed}` тоже ставит
 * слой текста (`signDisplay: 'always'`, D238): в `params` лежит число.
 *
 * **Чисел игры здесь нет** (§18.5): единицы, диапазоны и шаблон каждого гена приходят из
 * `genes.json`, ориентиры — из `landmarks` биома, доли — из `GroupTelemetry`.
 */

import type { BiomeData } from '../content/biome';
import { routeLandmark } from '../content/biome';
import type { ContentIndex, DamageType } from '../content/index';
import type { Fitness } from '../evolve/fitness';
import type { Population } from '../evolve/population';
import { GENE, genomeAt } from '../genome/genome';
import { roundHalfUp } from '../math/int';
import type { Layout } from '../sim/layout';
import type { GroupTelemetry } from '../sim/telemetry';
import type { Attribution } from '../sim/wave-spec';
import { nearestLandmark, nicheName } from './attribution';

/**
 * Пятнадцать шаблонов §8.14 в порядке таблицы — он же порядок нумерованного списка канона C6.
 *
 * Список закрыт: шестнадцатый шаблон — это новая строка в §8.14, новый ключ `card.T_*` в обоих
 * языках и новая строка в `TEMPLATE_PLACEHOLDERS`, а не значение, которое можно вернуть из
 * `pickTemplate`.
 */
export const TEMPLATE_IDS: readonly string[] = [
  'T_RESIST',
  'T_RESIST_SIGNAL',
  'T_SPEED',
  'T_HP',
  'T_STAT',
  'T_ROUTE',
  'T_FEAR',
  'T_CHOKE',
  'T_BEHAVIOR_NEW',
  'T_BEHAVIOR_MORE',
  'T_ARMOR',
  'T_GROUP',
  'T_DECOY',
  'T_CONSOLIDATE',
  'T_CHAMPION',
];

/**
 * Плейсхолдеры каждого шаблона — единственное место, где этот список живёт в коде (контракт
 * карточки). Его сверяет с ключами `card.T_*` тест T-0.4.5: строка локализации обязана содержать
 * ровно те же имена, и расхождение валит CI (§14.6).
 *
 * Порядок внутри строки — порядок появления имени в русском тексте шаблона; смысла он не несёт
 * (подстановка идёт по имени), но делает список читаемым рядом с таблицей §8.14.
 *
 * Три записи стоят в редакции решений дня 4, и эти решения набора не изменили: «п. п.» вместо «%»
 * у `T_SPEED`, `T_HP` и `T_RESIST_SIGNAL` (D238), перефразированные `T_GROUP` и `T_BEHAVIOR_MORE`,
 * где имя не стоит подлежащим (D239).
 *
 * Четвёртая — `T_SPEED` — переписана D242, и вот она набор изменила: плейсхолдера `{zone_name}` не
 * существует, зону называют ДВА имени — `{tower_name}` и `{landmark}`, — а слова «зону … у …»
 * принадлежат самой строке шаблона. Один плейсхолдер на два id был бы и конкатенацией, запрещённой
 * §14.6, и парой id в одном значении, запрещённой D128.
 *
 * **`{gen}` и `{niche_name}` в этой таблице не стоят ни у одного шаблона** (D279). Их печатает
 * ЗАГОЛОВОК карты — `card.header`, «Поколение {gen} · линия „{niche_name}“», — и до D279 четырнадцать
 * шаблонов начинались с «Поколение {gen}: », а два несли ещё и имя линии, то есть каждая карта
 * печатала поколение дважды. `params` при этом обоих имён не лишается: их кладёт `buildParams` как
 * плейсхолдеры заголовка (`CARD_HEADER_PLACEHOLDERS`, D244), и сверка «ключи `params` против этой
 * таблицы» обязана считать их законными, а не лишними.
 */
export const TEMPLATE_PLACEHOLDERS: Record<string, readonly string[]> = {
  T_RESIST: ['gene_name', 'value_pct', 'damage_type_ru', 'delta_signed', 'death_share', 'tower_name', 'landmark'],
  T_RESIST_SIGNAL: ['delta_signed', 'tower_name', 'sec'],
  T_SPEED: ['delta_signed', 'tower_name', 'landmark', 'sec'],
  T_HP: ['delta_signed', 'survive_share', 'tower_name'],
  T_STAT: ['gene_name', 'delta_signed', 'attribution'],
  T_ROUTE: ['route_name', 'leak_share'],
  T_FEAR: ['tower_name', 'delta_pct'],
  T_CHOKE: ['choke_name', 'sec'],
  T_BEHAVIOR_NEW: ['behavior_name', 'behavior_hint'],
  T_BEHAVIOR_MORE: ['behavior_name', 'param_before', 'param_after', 'attribution'],
  T_ARMOR: ['delta_signed', 'tower_name', 'delta_pct'],
  T_GROUP: ['n', 'tower_name', 'retargets'],
  T_DECOY: ['share', 'waste_pct'],
  T_CONSOLIDATE: ['gene_name'],
  T_CHAMPION: ['top_gene_1', 'top_gene_2', 'cost_mult'],
};

/**
 * Плейсхолдеры ЗАГОЛОВКА карты — ключа `card.header` «Поколение {gen} · линия „{niche_name}“».
 *
 * Таблицей пятнадцати они не покрыты и покрыты быть не могут: заголовок отделён от шаблона D230, и
 * `card.header` — отдельный ключ i18n со своей строкой. Но `params` несёт плейсхолдеры ШАБЛОНА И
 * ЗАГОЛОВКА сразу (D244), поэтому список живёт рядом с таблицей: `buildParams` обязан вернуть
 * объединение двух наборов, а сверка «ключи `params` против `TEMPLATE_PLACEHOLDERS`» обязана
 * различать эти два источника, а не считать `niche_name` лишним.
 *
 * Почему имя кладёт ядро, а не панель: `MutationCard.niche` несёт НОМЕР ниши, а имя считает
 * `nicheName` по центроидам предэволюционной популяции — той, которой у панели уже нет (карта
 * живёт дольше популяции: она уходит в состав волны, в снапшот реплея и в отчёт).
 *
 * `{gen}` стоит здесь же, хотя его несут и четырнадцать шаблонов из пятнадцати: его просит СВОИМ
 * ключом заголовок, и из таблицы шаблонов эта обязанность не следует — `T_CHAMPION` единственный
 * написан без `{gen}`.
 */
export const CARD_HEADER_PLACEHOLDERS: readonly string[] = ['gen', 'niche_name'];

/**
 * Кандидат карты — запись псевдокода §8.17 (`{ e, child, parent, gene, gain, score, behavior,
 * niche }`) плюс два поля, без которых `buildParams` неисполним.
 *
 * Тип объявлен здесь, а не в `explain.ts`, потому что он — первый параметр `buildParams`, то есть
 * часть контракта этой карточки; `explain` (T-0.4.4) его заполняет и превращает в `MutationCard`.
 *
 * Два поля сверх псевдокода:
 *
 * - **`template`** — шаблон, выбранный `pickTemplate`. `buildParams` обязан вернуть ровно набор
 *   `TEMPLATE_PLACEHOLDERS[template]`, а маски `seenBehaviors` в его сигнатуре нет: значит шаблон
 *   приходит уже выбранным. Он же — дискриминатор карты закрепления (D237): у неё `delta` равна
 *   нулю, и отличать её по нулевой дельте нельзя — нулевую дельту даёт и половина мутаций
 *   стойкостей (замер D238).
 * - **`delta`** — дельта гена в единицах хранения `Genome` (D238). Она несущая: `MutationCard.delta`
 *   и `{delta_signed}` обязаны быть ОДНИМ числом, а не двумя вычислениями одной разности.
 */
export interface Cand {
  /** Индекс в элите 0–15 — будущий `MutationCard.eliteIndex` (D26). */
  e: number;
  /** Слот потомка в популяции 16–63: его телеметрия и есть «линия» карты. */
  child: number;
  /** Слот родителя 0–15 (`Population.parentIndex`); у карты закрепления родителя нет. */
  parent: number;
  /** Индекс гена 0–21 (C5). */
  gene: number;
  /** Стабильный id ниши потомка (§8.9). */
  niche: number;
  /** `fitness(child) − fitness(parent)` на тех же сидах (§8.14). */
  gain: number;
  /** `gain × p_c × (1 + 0.5·isBehavior)` — ключ сортировки кандидатов (§8.14). */
  score: number;
  /** Поведенческий ли ген (`kind === 'behavior'`): им правило трёх карт даёт приоритет. */
  behavior: boolean;
  /** Дельта гена в единицах хранения `Genome`, со знаком; у карты закрепления — 0 (D237). */
  delta: number;
  /** Ключ шаблона из `TEMPLATE_IDS`. */
  template: string;
}

/**
 * Шаблон карты по гену и маске открытых поведений (C6 «Выбор шаблона», D126).
 *
 * Отображение «ген → шаблон» живёт в контенте (`gene.template`, §24.3), а не в коде: таблица C6 и
 * поле схемы — один и тот же список, и вторая копия в ядре разъехалась бы с данными молча.
 *
 * Поведенческая ветка включается ТОЛЬКО там, где контент назвал `T_BEHAVIOR_NEW`, и это не вкус:
 * C6 в одном предложении задаёт и отображение по id (`path_preference → T_ROUTE`,
 * `choke_pause → T_CHOKE`), и правило «для поведенческого гена — `T_BEHAVIOR_*`», не говоря, какое
 * из них сильнее. Оба гена объявлены поведенческими, поэтому правило, сформулированное через
 * `kind`, отдало бы им `T_BEHAVIOR_NEW` вопреки таблице; сформулированное через `template` —
 * совпадает с обоими прочтениями сразу. Ветка не мёртвая: семь генов фазы 2 несут
 * `T_BEHAVIOR_NEW` в `genes.json` уже сейчас.
 *
 * Бит маски — индекс гена 0–21 (раскладка выбрана мной; она уезжает в снапшот реплея §17.6, D126).
 *
 * @param seenBehaviors маска `seenBehaviors` состояния забега: 1 = поведение уже показывали (D126)
 */
export function pickTemplate(content: ContentIndex, gene: number, seenBehaviors: number): string {
  const data = content.genes[gene];
  if (data === undefined) throw new RangeError(`pickTemplate: гена ${gene} нет в контенте (C5)`);
  if (data.template !== BEHAVIOR_NEW) return data.template;
  return (seenBehaviors & (1 << gene)) !== 0 ? BEHAVIOR_MORE : BEHAVIOR_NEW;
}

/**
 * Плейсхолдеры карты — ровно набор `TEMPLATE_PLACEHOLDERS[cand.template]`, без лишних и без
 * пропусков (C6 «Формулы плейсхолдеров», §8.14).
 *
 * **Что здесь считается и по каким решениям.** Доли — от массива, который плейсхолдер НАЗЫВАЕТ, и
 * никогда от другого (D241), знаменатель — сумма того же массива (D231), результат — целые
 * проценты через `roundHalfUp` (D127). `{sec}` — целые десятые, знаменатель `20 × telemetry.count`
 * и ни разу не `× seeds` (D236, уточняет D33). `{value_pct}` — значение гена у ПОТОМКА, а не
 * дельта, `{delta_signed}` — перевод `cand.delta` (D238). Ориентиры (`{landmark}`, `{route_name}`,
 * `{choke_name}`) уходят id с префиксом `landmark:` (D37, D128), потому что в контенте они лежат
 * голыми.
 *
 * **Карта называет ТРИ разные башни, и путать их нельзя** (D242, D246). `{tower_name}` шаблонов
 * `T_RESIST` и `T_HP` — башня атрибуции, то есть максимум СМЕРТЕЙ; `{tower_name}` и `{landmark}`
 * шаблона `T_SPEED` — башня зоны, то есть максимум `zoneTicksByTower`; `{tower_name}` и
 * `{retargets}` шаблона `T_GROUP` — башня максимума `retargetsByTower`. Совпадают они только
 * случайно: замедляет одна башня, убивает другая, а цель чаще всего переключает третья.
 *
 * **Плейсхолдер, которому нет данных, роняет вызов.** D234 говорит: нет положительного элемента —
 * нет поля атрибуции, и шаблон, который его требует, не выбирается. Значит вызов `buildParams` на
 * таком шаблоне — ошибка отбора кандидатов, а не повод напечатать ноль: «0 % смертей были от
 * макрофага» про группу, которую макрофаг не видел, — ложь против столпа P-B.
 *
 * **Восемь шаблонов из пятнадцати фаза 0 не наполняет** и отказывает громко: `T_STAT`, `T_ARMOR`,
 * `T_RESIST_SIGNAL` и `T_FEAR` ждут T-1.9, `T_BEHAVIOR_NEW`, `T_BEHAVIOR_MORE` и `T_DECOY` —
 * T-2.6, `T_CHAMPION` в фазе 0 не выпускается вовсе (D149). Их гены заперты фазой контента, то
 * есть в живом конвейере такой карты не бывает; пустой набор вместо отказа дал бы карту без текста.
 *
 * **Двум из восьми отказ предписан отдельно и бессрочно** (D248). `T_STAT` и `T_BEHAVIOR_MORE`
 * несут `{attribution}` — последний фразовый плейсхолдер, — и значение ему ядро не собирает
 * НИКОГДА: собранная фраза в значении ключа запрещена §14.6, а пара id в одном значении — D128.
 * Варианты `{attribution}` расписаны каноном C6 по генам фаз 1 и 2, и разложить их на отдельные
 * плейсхолдеры обязаны T-1.9 и T-2.6 — в тот же день, когда шаблоны получат свои параметры. До
 * разложения оба падают здесь, в ветке `default`, и это часть решения, а не недоделка.
 *
 * @param cand кандидат с уже выбранным шаблоном и дельтой
 * @param population популяция ДО `evolve`: `{gen}` равен `generation + 1` (§8.2, §8.4)
 * @param fitness оценки той же популяции; читаются телеметрии потомка и родителя
 * @param attribution атрибуция той же карты (T-0.4.1)
 * @param layout расстановка: индекс телеметрии — позиция в `Layout.towers`, и только здесь лежат
 *               координаты башни, от которой D148 считает ближайший ориентир
 */
export function buildParams(
  cand: Cand,
  population: Population,
  fitness: Fitness[],
  attribution: Attribution,
  biome: BiomeData,
  content: ContentIndex,
  layout: Layout,
): Record<string, string | number> {
  if (TEMPLATE_PLACEHOLDERS[cand.template] === undefined) {
    throw new RangeError(`buildParams: шаблона «${cand.template}» нет в таблице пятнадцати (§8.14)`);
  }

  // Плейсхолдеры ЗАГОЛОВКА — у каждой карты, независимо от шаблона (D244). Поколение: `explain`
  // работает ДО `evolve`, а карта показывается в `build` следующей волны, то есть объясняет переход
  // «поколение N → N+1» (§8.2, §8.4, §9.3). Имя линии считается здесь, пока предэволюционная
  // популяция ещё на руках: панели её не достаётся.
  const header = { gen: population.generation + 1, niche_name: nicheName(population, content, cand.niche) };

  // Карта закрепления не читает ни телеметрии, ни родителя: гену не с чем сравниваться — он не
  // менялся (D125, D237). Имя линии у неё стоит и в самой строке шаблона, и это один и тот же
  // ключ: второго значения `niche_name` не бывает.
  if (cand.template === 'T_CONSOLIDATE') {
    return { ...header, gene_name: geneName(content, cand.gene) };
  }

  const child = telemetryOf(fitness, cand.child, 'потомка');
  const childGenome = genomeAt(population, cand.child);

  switch (cand.template) {
    case 'T_RESIST': {
      const tower = attributedTower(child, attribution, layout, cand.template);
      return {
        ...header,
        gene_name: geneName(content, cand.gene),
        value_pct: display(content, cand.gene, childGenome[cand.gene]),
        damage_type_ru: damageTypeOf(content, cand.gene),
        delta_signed: display(content, cand.gene, cand.delta),
        // Доля первичного поля атрибуции уже посчитана `attribute` по арифметике D231, и башня
        // первична всегда, когда она есть (D241), — второго счёта той же величины здесь нет.
        death_share: pct(attribution.share),
        tower_name: layout.towers[tower].type,
        landmark: landmarkId(nearestLandmark(biome, layout.towers[tower].x, layout.towers[tower].y)),
      };
    }
    case 'T_SPEED': {
      // Башня ЗОНЫ, а не атрибуции (D242): зону линия проходила под полем замедления, а умирала
      // под другой башней — и «на 0 с быстрее» получилось бы ровно из подстановки второй в первую.
      const tower = zoneTower(child, layout, cand.template);
      const parent = telemetryOf(fitness, cand.parent, 'родителя');
      return {
        ...header,
        delta_signed: display(content, cand.gene, cand.delta),
        // «Зону {tower_name} у {landmark}» — два имени и два id (D242): слова «зону … у …»
        // принадлежат строке шаблона, потому что §14.6 отдаёт порядок слов ей, а не ядру.
        tower_name: layout.towers[tower].type,
        landmark: landmarkId(nearestLandmark(biome, layout.towers[tower].x, layout.towers[tower].y)),
        // Разность ПОДУШЕВЫХ времён в зоне, от родителя к потомку (D245): каждая сторона делится на
        // `count` СВОЕЙ группы, потому что группы родителя и потомка разного размера штатно —
        // `group_size` мутирует, и цена генома у потомка другая.
        sec: speedup(child, parent, tower, cand.template),
      };
    }
    case 'T_HP': {
      const tower = attributedTower(child, attribution, layout, cand.template);
      return {
        ...header,
        delta_signed: display(content, cand.gene, cand.delta),
        // Попадания, а не выстрелы: у AoE и снарядов они различаются (C6).
        survive_share: pct(permilleOf(child.hitByTowerSurvived[tower], child.hitsByTower[tower])),
        tower_name: layout.towers[tower].type,
      };
    }
    case 'T_ROUTE': {
      const route = attribution.route;
      if (route === undefined) {
        throw new Error(`buildParams: шаблон «${cand.template}» требует маршрут, а атрибуция его не назвала (D234)`);
      }
      return {
        ...header,
        route_name: landmarkId(routeLandmark(biome, route)),
        // Доля СВОЕГО массива, а не `attribution.share`: при определённой башне доля атрибуции —
        // это доля смертей, и она уехала бы в карту под словом «утекало» (D241).
        leak_share: pct(permilleOf(child.leakByRoute[route], sumOf(child.leakByRoute))),
      };
    }
    case 'T_CHOKE': {
      const landmark = chokeLandmark(child, biome, cand.template);
      return {
        ...header,
        choke_name: landmarkId(biome.landmarks[landmark].id),
        sec: secTenths(child.chokeWaitTicksByLandmark[landmark], child.count),
      };
    }
    case 'T_GROUP': {
      // Башня ПЕРЕКЛЮЧЕНИЙ, а не атрибуции (D246): «переключений цели у {tower_name}: {retargets}»
      // — одно придаточное об одной башне, и это та, чьё число карта печатает.
      const tower = retargetTower(child, layout, cand.template);
      return {
        ...header,
        // Размер группы — целочисленный ген, и печатается как есть (D238).
        n: display(content, cand.gene, childGenome[cand.gene]),
        tower_name: layout.towers[tower].type,
        retargets: child.retargetsByTower[tower],
      };
    }
    default:
      throw new Error(
        `buildParams: шаблон «${cand.template}» в фазе 0 не наполняется — его параметры приходят с ` +
          `его контентом (T-1.9, T-2.6, D149)`,
      );
  }
}

// ── Единицы показа ────────────────────────────────────────────────────────────────────────────

/** Шаблон, который данные дают поведенческому гену до его первого появления в забеге (D126). */
const BEHAVIOR_NEW = 'T_BEHAVIOR_NEW';

/** Он же после: «усилилось поведение» (D126). Ген его в данных не несёт — это состояние забега. */
const BEHAVIOR_MORE = 'T_BEHAVIOR_MORE';

/** Промилле в целых процентах: `pct(x) = roundHalfUp(x × 100)` (D238; вход `roundHalfUp` — милли). */
function pct(permille: number): number {
  return roundHalfUp(permille * 100);
}

/**
 * Доля в промилле: `trunc(part × 1000 / whole)`, нулевой знаменатель даёт 0 (D231, §17.2).
 *
 * Та же арифметика стоит в `attribute` (T-0.4.1), и это не копия по недосмотру: D241 прямо требует,
 * чтобы `buildParams` считал долю НЕ первичного поля сам, из массива, который плейсхолдер называет.
 */
function permilleOf(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.trunc((part * PERMILLE) / whole);
}

/** Промилле — единица долей телеметрии (D231). */
const PERMILLE = 1000;

/** Сумма счётчика: индексный проход, порядок обхода в ядре обязан быть определён (§17.2). */
function sumOf(values: Int32Array): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  return total;
}

/**
 * Тики ОДНОЙ группы в целые десятые доли секунды: `secTenths(ticks, count) = roundHalfUp(trunc(ticks
 * × 500 / count))` (D236), то есть `ticks / (20 × count)` секунд, выраженные десятыми.
 *
 * Знаменатель — `20 × telemetry.count` и ни разу не `× seeds` (D236 уточняет D33): телеметрия
 * суммируется по сидам вместе с `count` (D173), и множитель сидов делил бы на них дважды — замер
 * D236 показал, что 25 значений из 27 напечатались бы тогда нулём.
 *
 * Ненулевой числитель не вправе напечататься нулём: карта, уже сказавшая «ждут», называет
 * наименьшее, что умеет, — 0.1 с (D236). Отсюда `max(1, …)` при ненулевом числителе и ровный ноль
 * при нулевом.
 *
 * Разностей эта функция не считает: `{sec}` шаблонов `T_SPEED` и `T_RESIST_SIGNAL` — разность
 * ПОДУШЕВЫХ времён двух групп (D245), и живёт она в `zoneSpeedupTenths`. Здесь остался `T_CHOKE`,
 * у которого группа одна и вычитать не из чего.
 *
 * Второго деления (на десять) здесь нет и не будет: §17.2 не выпускает дробей из ядра, печатает
 * их `t()` через `Intl.NumberFormat` с одним знаком после запятой (D236).
 */
function secTenths(ticks: number, count: number): number {
  requireCount(count, 'группы');
  if (ticks === 0) return 0;
  return Math.max(1, roundHalfUp(Math.trunc((ticks * TENTHS_PER_TICK_MILLI) / count)));
}

/**
 * Насколько линия стала быстрее в зоне башни `tower`, целые десятые доли секунды (D245).
 *
 * Считается разность ПОДУШЕВЫХ времён, а не подушевая разность сумм: `roundHalfUp(trunc(parent ×
 * 500 / parent.count) − trunc(child × 500 / child.count))`, каждая сторона делится на `count` своей
 * группы. Размеры групп расходятся штатно — замер D245 на фикстуре дня 4 нашёл 7 записей элиты из
 * 16, где `count` потомка и родителя различаются вдвое-втрое (12 против 24, 40 против 24), потому
 * что `group_size` мутирует и цена генома у потомка другая. Деление разности сумм на один `count`
 * на таких записях врёт систематически: при равном подушевом времени и вдвое меньшей группе
 * потомка разность сумм равна половине родительской суммы, то есть карта печатает ускорение там,
 * где линия не ускорилась ни на тик.
 *
 * **Ноль означает «шаблон не выбирается»**, а не «ускорение нулевое». Строка шаблона утверждает
 * «быстрее», значит её условие — ускорение (D245 в редакции D234): неположительная разность карты
 * не даёт вовсе, и `max(1, …)` D236 применяется только к положительной — правило написано против
 * нуля, а не против отрицательного числа. Иначе карта сказала бы «на 0.1 с быстрее» про линию,
 * которая стала МЕДЛЕННЕЕ, и противоречила бы собственному `{delta_signed}` со знаком минус.
 *
 * Нулевой `count` даёт тот же ноль: у группы из нуля существ подушевого времени нет. Отказ по D236
 * ставит `buildParams` (`speedup`) — ворота `fillable` падать не вправе.
 *
 * Экспортируется ради этих ворот: `explain` (T-0.4.4) отбраковывает кандидата ДО сортировки, и
 * второй счёт той же разности в `explain.ts` разошёлся бы с этим молча.
 */
export function zoneSpeedupTenths(child: GroupTelemetry, parent: GroupTelemetry, tower: number): number {
  if (child.count <= 0 || parent.count <= 0) return 0;
  const raw =
    Math.trunc((parent.zoneTicksByTower[tower] * TENTHS_PER_TICK_MILLI) / parent.count) -
    Math.trunc((child.zoneTicksByTower[tower] * TENTHS_PER_TICK_MILLI) / child.count);
  if (raw <= 0) return 0;
  return Math.max(1, roundHalfUp(raw));
}

/** `{sec}` карты зоны с отказами вместо нуля: вызов на невыбираемом шаблоне — ошибка отбора. */
function speedup(child: GroupTelemetry, parent: GroupTelemetry, tower: number, template: string): number {
  requireCount(child.count, 'потомка');
  requireCount(parent.count, 'родителя');
  const tenths = zoneSpeedupTenths(child, parent, tower);
  if (tenths <= 0) {
    throw new Error(
      `buildParams: шаблон «${template}» говорит «быстрее», а подушевое время линии в зоне не упало (D245)`,
    );
  }
  return tenths;
}

/** Знаменатель `{sec}` — `20 × count` (D236), и на нуле он не определён. */
function requireCount(count: number, who: string): void {
  if (count <= 0) {
    throw new RangeError(`buildParams: {sec} при count ${who} = ${count} не определён (D236: знаменатель 20 × count)`);
  }
}

/**
 * Милли-десятых секунды в одном тике на одно существо: `1000 / (20 тиков в секунде / 10 десятых)`
 * = 500 (D236). Не число игры, а перевод единиц: частота тика 20 Гц задана §4.2 и живёт в этом
 * множителе так же, как в `waveCapTicks`.
 */
const TENTHS_PER_TICK_MILLI = 500;

/**
 * Значение гена в единицах показа (D238): ген-доля и ген-множитель дикого типа печатаются
 * процентами, ген в собственных абсолютных единицах — как есть.
 *
 * Различие берётся из `GENE_INT` (то есть из `scale` контента), а не из списка имён: `group_size`
 * и `armor_shell` целочисленны, у остальных прототипных генов значение — доля дикого типа.
 * Исключение, названное D238, — `regen` в «HP/с» (десятыми): его шаблон `T_STAT` фаза 0 не
 * наполняет, и перевод придёт вместе с ним в T-1.9.
 */
function display(content: ContentIndex, gene: number, raw: number): number {
  return content.GENE_INT[gene] === 1 ? raw : pct(raw);
}

/** Id гена с префиксом пространства — так он и лежит в `genes.json` (D37, D128). */
function geneName(content: ContentIndex, gene: number): string {
  const data = content.genes[gene];
  if (data === undefined) throw new RangeError(`buildParams: гена ${gene} нет в контенте (C5)`);
  return data.id;
}

/** Ориентир с префиксом пространства: в контенте id лежит голым, наружу идёт с ним (D37, D128). */
function landmarkId(id: string): string {
  return `landmark:${id}`;
}

// ── Кого называет карта ───────────────────────────────────────────────────────────────────────

/** Три стойкости и типы урона, от которых они защищают (C5, §7.3). */
const RESIST_DAMAGE: readonly (readonly [number, DamageType])[] = [
  [GENE.resist_kinetic, 'damage:kinetic'],
  [GENE.resist_oxidative, 'damage:oxidative'],
  [GENE.resist_enzymatic, 'damage:enzymatic'],
];

/** Тип урона гена стойкости — `{damage_type_ru}` шаблона `T_RESIST`. */
function damageTypeOf(content: ContentIndex, gene: number): DamageType {
  for (let i = 0; i < RESIST_DAMAGE.length; i++) {
    if (RESIST_DAMAGE[i][0] === gene) return RESIST_DAMAGE[i][1];
  }
  throw new Error(`buildParams: у гена «${geneName(content, gene)}» нет типа урона, а «T_RESIST» его требует (C5)`);
}

/**
 * Позиция атрибутированной башни в `Layout.towers` — индекс массивов телеметрии по башням (C6) и
 * точка, от которой D148 считает `{landmark}` шаблона `T_RESIST`.
 *
 * Зоны это НЕ касается: `{tower_name}` и `{landmark}` шаблона `T_SPEED` берёт `zoneTower`, потому
 * что зону называет максимум `zoneTicksByTower`, а не максимум смертей (D242).
 *
 * `Attribution` несёт ТИП башни, а не экземпляр (объявление C6), поэтому экземпляр доискивается
 * здесь: среди башен названного типа берётся та, у которой больше `deathsByTower`, при равенстве —
 * меньший индекс. Правило то же, каким `attribute` выбирал победителя, но привязано к уже
 * названному типу — разойтись в выборе ТИПА две ветки не могут.
 *
 * Башни в атрибуции нет — отказ (D234): «{death_share}% смертей были от {tower_name}» про группу,
 * которую башня не видела, карта сказать не вправе, и шаблон, требующий поля, не выбирается.
 */
function attributedTower(tel: GroupTelemetry, attribution: Attribution, layout: Layout, template: string): number {
  const type = attribution.tower;
  if (type === undefined) {
    throw new Error(`buildParams: шаблон «${template}» требует башню, а атрибуция её не назвала (D234)`);
  }
  let best = -1;
  for (let i = 0; i < layout.towers.length && i < tel.deathsByTower.length; i++) {
    if (layout.towers[i].type !== type) continue;
    if (best < 0 || tel.deathsByTower[i] > tel.deathsByTower[best]) best = i;
  }
  if (best < 0) {
    throw new Error(`buildParams: башни «${type}» нет в расстановке — индекс телеметрии её не найдёт (C6)`);
  }
  return best;
}

/**
 * Позиция башни, чью ЗОНУ называет карта, — argmax `zoneTicksByTower` с тай-брейком по меньшему
 * индексу (D242). Её имя и её ориентир стоят в `{tower_name}` и `{landmark}` шаблона `T_SPEED`, и
 * её же колонку читает `{sec}` — у `T_SPEED` и у `T_RESIST_SIGNAL`, когда тот придёт с T-1.9.
 *
 * Это ДРУГАЯ башня, чем у `attributedTower`: атрибуция называет максимум смертей, а тики зоны
 * растут только там, где стоит поле замедления. В фазе 0 расхождение тотально — замедляет одна
 * `mast_cell` с `priority: "none"`, а максимума смертей она не берёт никогда, — и подстановка
 * атрибутированной башни напечатала бы каждой карте `T_SPEED` «на 0 с быстрее» (D242).
 *
 * Телеметрия берётся ПОТОМКОВА: карта объясняет потомка, его же телеметрию читают все остальные
 * плейсхолдеры, и тот же выбор уже сделан каноном C6 для `burrow` («`t` — башня с максимумом
 * `zoneTicksByTower`» при знаменателе из телеметрии той же группы).
 *
 * Нулевой массив башни не даёт (D234 в редакции D242): argmax по нулям вернул бы индекс 0 — башню,
 * под которой линия не провела ни тика, — и карта назвала бы игроку чужую зону. Шаблон, которому
 * башни не нашлось, не выбирается, и вызов на нём — ошибка отбора кандидатов.
 *
 * Экспортируется `zoneTowerIndex` — та же функция без отказа: её зовут ворота `fillable` в
 * `explain` (T-0.4.4), а второй argmax по тому же массиву разошёлся бы с этим молча.
 */
export function zoneTowerIndex(tel: GroupTelemetry, layout: Layout): number {
  return argmaxByTower(tel.zoneTicksByTower, layout);
}

function zoneTower(tel: GroupTelemetry, layout: Layout, template: string): number {
  const best = zoneTowerIndex(tel, layout);
  if (best < 0) {
    throw new Error(`buildParams: шаблон «${template}» требует башню зоны, а zoneTicksByTower пуст (D234, D242)`);
  }
  return best;
}

/**
 * Позиция башни, чьи ПЕРЕКЛЮЧЕНИЯ ЦЕЛИ называет карта `T_GROUP`, — argmax `retargetsByTower` с
 * тай-брейком по меньшему индексу (D246).
 *
 * Это ТРЕТЬЯ башня карты, и она не атрибутированная: §8.14 читается «идут группами по {n} —
 * переключений цели у {tower_name}: {retargets}», то есть имя и число стоят в одном придаточном и
 * об одной башне. Замер D246 на фикстуре дня 4: у 4 записей элиты из 16 argmax `retargetsByTower` и
 * максимум смертей — разные башни, и у записи 15 атрибутированная башня имеет 7 переключений при
 * максимуме 21, то есть карта назвала бы не ту башню и занизила число втрое.
 *
 * Нулевой массив башни не даёт (D234): argmax по нулям вернул бы индекс 0 — башню, которая цель не
 * переключала ни разу. Шаблон, которому башни не нашлось, не выбирается.
 */
export function retargetTowerIndex(tel: GroupTelemetry, layout: Layout): number {
  return argmaxByTower(tel.retargetsByTower, layout);
}

function retargetTower(tel: GroupTelemetry, layout: Layout, template: string): number {
  const best = retargetTowerIndex(tel, layout);
  if (best < 0) {
    throw new Error(
      `buildParams: шаблон «${template}» требует башню переключений, а retargetsByTower пуст (D234, D246)`,
    );
  }
  return best;
}

/**
 * Argmax счётчика по башням расстановки; `−1` — положительного элемента нет (D234).
 *
 * Обе длины в границе цикла — как в `attribute`: телеметрия приходит из `Fitness`, то есть от
 * другого вызова, и победитель за пределами расстановки дал бы `layout.towers[i].type` из воздуха.
 * Сравнение строгое: при равенстве остаётся меньший индекс (§17.2 требует вторичного ключа).
 */
function argmaxByTower(counter: Int32Array, layout: Layout): number {
  let best = -1;
  for (let i = 0; i < counter.length && i < layout.towers.length; i++) {
    if (counter[i] > 0 && (best < 0 || counter[i] > counter[best])) best = i;
  }
  return best;
}

/**
 * Ориентир, у которого линия ждала дольше всего, — `{choke_name}` шаблона `T_CHOKE` (C6: argmax
 * `chokeWaitTicksByLandmark`).
 *
 * Пустой массив ориентира не даёт: argmax по нулям вернул бы индекс 0, то есть `north_channel` с
 * видом `route`, и карта прочиталась бы «ждут друг друга перед северным каналом 0 с». В фазе 0
 * массив тождественно нулевой (`chokeAhead` на `bloodstream` не срабатывает — пункт 42 реестра),
 * то есть шаблон недостижим, и это отказ, а не молчаливая ветка.
 */
function chokeLandmark(tel: GroupTelemetry, biome: BiomeData, template: string): number {
  let best = -1;
  const waits = tel.chokeWaitTicksByLandmark;
  for (let i = 0; i < waits.length && i < biome.landmarks.length; i++) {
    if (waits[i] > 0 && (best < 0 || waits[i] > waits[best])) best = i;
  }
  if (best < 0) {
    throw new Error(
      `buildParams: шаблон «${template}» требует ориентир ожидания, а chokeWaitTicksByLandmark пуст (D234)`,
    );
  }
  return best;
}

/** Телеметрия слота популяции; отсутствующая запись `Fitness` — ошибка вызывающей стороны (D208). */
function telemetryOf(fitness: Fitness[], slot: number, who: string): GroupTelemetry {
  const record = fitness[slot];
  if (record === undefined) {
    throw new RangeError(`buildParams: у слота ${slot} (${who}) нет записи Fitness — карту не из чего собрать`);
  }
  return record.telemetry;
}
