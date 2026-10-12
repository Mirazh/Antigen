/**
 * Шаг 4 конвейера поколения (§8.2): три карты мутаций из телеметрии оценки (T-0.4.4).
 *
 * Функция дня 4 собирает то, ради чего затеян прототип: «что изменилось, почему и чем ответить».
 * Числа сюда приходят готовыми — приросты считает `evaluate` (T-0.3.4), ниши размечает k-means
 * (T-0.3.5), элиту отбирает `select` (T-0.3.6), — а `explain` только выбирает из них три
 * непересекающиеся истории и переводит каждую в `{ template, params }` (§8.14, канон C6).
 *
 * **Текста здесь нет и быть не может.** Наружу уходят id с префиксом пространства (D37) и целые
 * числа (D128); строку собирает `apps/game/src/i18n` по ключу `card.<шаблон>` (§14.6, D230).
 *
 * **Порядок карт детерминирован дважды.** Сортировка кандидатов несёт три ключа — `score`, индекс
 * гена, слот потомка (§8.17), — потому что двух равных `score` в целочисленной арифметике хватает
 * на каждом поколении: `gain` у половины элиты совпадает. Наборы `usedGene`/`usedNiche`/`usedElite`
 * — `Set`, но обходить их запрещено (§17.2): читается только `has`, а порядок задаёт массив
 * кандидатов.
 *
 * **Три карты — контракт, а не пожелание.** `composeWave` (T-0.3.7) берёт из каждой карты обещание
 * группы, поэтому укороченного массива не бывает: нехватку кандидатов добирает `consolidation`, а
 * исчерпание ниш И элит — явная ошибка (D227).
 */

import { GENE_COUNT } from '../content/biome';
import type { BiomeData } from '../content/biome';
import type { ContentIndex } from '../content/index';
import type { Fitness } from '../evolve/fitness';
import type { Population } from '../evolve/population';
import type { Genome } from '../genome/genome';
import { genomeAt, toStorage } from '../genome/genome';
import type { Layout } from '../sim/layout';
import type { GroupTelemetry } from '../sim/telemetry';
import type { Attribution, MutationCard } from '../sim/wave-spec';
import type { Arsenal } from './attribution';
import { attribute, counterHints } from './attribution';
import type { Cand } from './templates';
import { buildParams, pickTemplate, retargetTowerIndex, zoneSpeedupTenths, zoneTowerIndex } from './templates';

/** Карт на поколение — ровно три (§8.14, C6): столько же читает `composeWave` (D227). */
const CARDS_PER_GENERATION = 3;

/** Доля ниши `p_c` и все остальные доли ядра — в промилле (§17.2, C6). */
const PERMILLE = 1000;

/**
 * Множители формулы `score = gain × p_c × (1 + 0.5·isBehavior)` в десятых (§8.14, C6).
 *
 * Числами игры они не являются и в `packages/content` не выносятся (§18.5): ручки с таким смыслом
 * нет ни в `tuning.json`, ни в перечне §18.5 — «полтора» здесь форма самого правила «поведение
 * важнее статистики», а не настраиваемая величина. Запись в десятых, потому что арифметика ядра
 * целочисленная: `× 15 / 10` и есть `× 1.5`.
 */
const BEHAVIOR_WEIGHT = 15,
  PLAIN_WEIGHT = 10,
  WEIGHT_UNIT = 10;

/**
 * Порог обязательного включения поведенческого гена: `gain > 300` (§8.14, C6).
 *
 * Тот же разбор, что у множителей: ключа в `tuning.json` нет, число задано формулой правила трёх
 * карт и живёт здесь одним именем.
 */
const BEHAVIOR_MUST_GAIN = 300;

/**
 * Маска открытых поведений, с которой `explain` зовёт `pickTemplate`, — пустая.
 *
 * Носитель маски — состояние забега (D126, T-0.6) и снапшот реплея (T-0.10), а сигнатура `explain`
 * закрыта каноном C6 и D228 семью параметрами, среди которых маски нет: передать её сюда нечем.
 * В фазе 0 ветка недостижима — `T_BEHAVIOR_NEW` несут только гены фазы 2, а они заперты (§7.7), и
 * ни один запертый ген не мутирует. Когда день 6 заведёт состояние забега, маску придётся вносить
 * в сигнатуру решением, а не догадкой: `explain` её не выдумывает.
 */
const NO_BEHAVIOR_SEEN = 0;

/** Шаблон карты закрепления (§8.14): дискриминатор карты, у которой дельта равна нулю (D237). */
const CONSOLIDATE = 'T_CONSOLIDATE';

/**
 * Три карты мутаций поколения (§8.17, D114, D228).
 *
 * @param population популяция ДО `evolve`: карта объясняет ту, что оценена (§8.2)
 * @param fitness оценки тех же 64 слотов — источник `gain` и всей телеметрии карт
 * @param elite 16 слотов отбора: `eliteIndex` карты — место в ЭТОМ массиве (D26)
 * @param content индекс контента: шаблон гена, контрмеры, диапазоны (§18.5)
 * @param layout текущая расстановка: индексы телеметрии и координаты башен (D114)
 * @param arsenal открытое и поставленное — из него считаются подсказки ответа (D114)
 * @param wave ЦЕЛЕВАЯ волна `w + 1`, та же, что получает `composeWave` (D228)
 */
export function explain(
  population: Population,
  fitness: Fitness[],
  elite: Int16Array,
  content: ContentIndex,
  layout: Layout,
  arsenal: Arsenal,
  wave: number,
): MutationCard[] {
  if (fitness.length !== population.size) {
    throw new RangeError(`explain: приспособленностей ${fitness.length} при ${population.size} слотах (§8.7)`);
  }
  if (!Number.isInteger(wave) || wave < 1) {
    throw new RangeError(`explain: волна ${wave} — целое ≥ 1 (D228: целевая волна w + 1)`);
  }
  for (let e = 0; e < elite.length; e++) {
    if (elite[e] < 0 || elite[e] >= population.size) {
      throw new RangeError(`explain: элит ${e} указывает на слот ${elite[e]} вне популяции (§8.7)`);
    }
  }
  const biome = content.biomes[layout.biome];
  if (biome === undefined) {
    throw new RangeError(`explain: биома «${layout.biome}» нет в контенте (§5.4)`);
  }

  // Атрибуция считается по одной на элита, а не по одной на кандидата: телеметрия у всех мутаций
  // одного потомка общая, и второй счёт того же argmax разошёлся бы с первым только ошибкой.
  const attributions: Attribution[] = [];
  for (let e = 0; e < elite.length; e++) {
    attributions.push(attribute(telemetryOf(fitness, elite[e]), layout, biome));
  }

  const share = nicheSharesAfterSelect(population, elite);
  const stride = mutatedStride(population);
  const cand: Cand[] = [];
  for (let e = 0; e < elite.length; e++) {
    const child = elite[e];
    const parent = population.parentIndex[child];
    // Дикий тип и иммигрант объяснению не подлежат: родителя, с которым сравнивать, у них нет
    // (§8.14).
    if (parent < 0) continue;
    if (parent >= population.size) {
      throw new RangeError(`explain: слот ${child} назвал родителем ${parent} вне популяции (§8.3)`);
    }

    const niche = population.niches[child];
    const gain = fitness[child].value - fitness[parent].value;
    const telemetry = telemetryOf(fitness, child);
    // Телеметрия родителя нужна воротам: `{sec}` карты зоны — разность подушевых времён двух групп
    // (D245), и «не ускорилась» решается до сортировки, а не в `buildParams`.
    const parentTelemetry = telemetryOf(fitness, parent);
    const attribution = attributions[e];
    const childGenome = genomeAt(population, child);
    const parentGenome = genomeAt(population, parent);

    for (let place = 0; place < stride; place++) {
      const gene = population.mutatedGenes[child * stride + place];
      // `−1` — пустое место строки журнала (§8.3), а не ген 0.
      if (gene < 0) continue;

      // Журнал мутаций пишет РОЗЫГРЫШ, а не его последствие: ген, чей шаг съел кламп границы или
      // ужала починка D203, остаётся в строке журнала с фактической дельтой ноль — 17,7 % записей
      // по замеру D237. Объяснять такому гену нечего, и говорить о нём нечем: у стойкостей, чей
      // дикий тип стоит на нижней границе, карта выходила строкой «теперь получают на 0 % меньше
      // урона (+0 п. п.)». Поэтому кандидатом он не становится вовсе (D271), а недобор — та самая
      // «нехватка кандидатов» §8.14, которую добирает `consolidation`.
      const delta = childGenome[gene] - parentGenome[gene];
      if (delta === 0) continue;

      const template = pickTemplate(content, gene, NO_BEHAVIOR_SEEN);
      if (!fillable(template, attribution, telemetry, parentTelemetry, layout, biome)) continue;

      const behavior = content.genes[gene].kind === 'behavior';
      const base = Math.trunc((gain * share[niche]) / PERMILLE);
      const score = Math.trunc((base * (behavior ? BEHAVIOR_WEIGHT : PLAIN_WEIGHT)) / WEIGHT_UNIT);
      cand.push({
        e,
        child,
        parent,
        gene,
        niche,
        gain,
        score,
        behavior,
        delta,
        template,
      });
    }
  }

  // Три ключа сортировки, а не один: равные `score` на элите — правило, а не редкость (§8.17).
  cand.sort((a, b) => b.score - a.score || a.gene - b.gene || a.child - b.child);

  const picked: Cand[] = [];
  const usedGene = new Set<number>();
  const usedNiche = new Set<number>();
  // Четвёртый набор сверх псевдокода: `id` карты собран из `eliteIndex` (D26), поэтому два раза
  // взятый элит дал бы две карты с одним id. В основном отборе это следует из «≤ 1 карты на нишу»
  // (у одного элита одна ниша), а вот закрепление обходит ниши и без этого набора повторилось бы.
  const usedElite = new Set<number>();
  const push = (c: Cand): void => {
    picked.push(c);
    usedGene.add(c.gene);
    usedNiche.add(c.niche);
    usedElite.add(c.e);
  };

  // Поведенческий ген с `gain > 300` обязан войти — и входит первым, до правила «≤ 1 на нишу»
  // (§8.14): иначе его вытеснила бы статистика из той же ниши.
  for (let i = 0; i < cand.length; i++) {
    if (cand[i].behavior && cand[i].gain > BEHAVIOR_MUST_GAIN) {
      push(cand[i]);
      break;
    }
  }

  for (let i = 0; i < cand.length && picked.length < CARDS_PER_GENERATION; i++) {
    const c = cand[i];
    if (usedGene.has(c.gene) || usedNiche.has(c.niche)) continue;
    push(c);
  }

  // `consolidation` дописывает свою нишу, свой ген и свой элит в наборы сам (D227), поэтому здесь
  // карта просто кладётся в список: второй `push` был бы повторной записью тех же трёх значений.
  while (picked.length < CARDS_PER_GENERATION) {
    picked.push(consolidation(population, fitness, elite, content, usedNiche, usedGene, usedElite));
  }

  const cards: MutationCard[] = [];
  for (let i = 0; i < picked.length; i++) {
    const c = picked[i];
    const attribution = attributions[c.e];
    cards.push({
      id: `w${wave}-e${c.e}`,
      eliteIndex: c.e,
      // Карта объясняет переход «поколение N → N+1»: `explain` работает до `evolve`, а показывается
      // карта в `build` следующей волны (§8.2, §8.4, §9.3).
      gen: population.generation + 1,
      niche: c.niche,
      gene: c.gene,
      delta: c.delta,
      template: c.template,
      params: buildParams(c, population, fitness, attribution, biome, content, layout),
      attribution,
      counterHints: counterHints(content, c.gene, attribution, layout, arsenal),
    });
  }
  return cards;
}

/**
 * Карта «закрепления» — чем добирается недобор кандидатов (D125, уточнено D227, D237 и D313).
 *
 * Очередь элит — порядок D227: сперва элиты НЕИСПОЛЬЗОВАННЫХ ниш, затем остальные, внутри — по
 * убыванию `value`. Берётся первый элит очереди, у которого есть ИЗМЕНИВШИЙСЯ свободный ген (D313),
 * а в нём — ген с максимальным `|v − d| / range` среди генов вне `usedGene` с ненулевым
 * отклонением; при равенстве — меньший индекс гена. Не хватило элит или ни у одного нет
 * изменившегося свободного гена — явная ошибка, а не карта из воздуха и не укороченный массив.
 *
 * D328 смягчает последнее: если изменившегося гена вне `usedGene` нет ни у одного свободного элита,
 * той же очередью ищется изменившийся ген и среди уже названных. Карт остаётся ровно три, ген,
 * равный дикому типу, по-прежнему не называется; повторяется только ген и только у карты добора.
 * Явная ошибка — когда изменившегося гена нет вовсе (на `carrier` после первой волны популяция почти
 * дикая, и без D328 конвейер падал).
 *
 * Прежнее правило брало максимум и при нулевом отклонении — то есть первый свободный ген, — и
 * карта «закрепляла» ген, равный у элита дикому типу: «закрепила скорость» при дикой скорости, ровно
 * та ложь, которую называет D271.
 *
 * Функция **меняет свои наборы**: ниша уходит в `usedNiche`, ген — в `usedGene`, элит — в
 * `usedElite`. Без этого три вызова подряд вернули бы одну и ту же карту, а её критерий приёмки
 * («ни ген, ни ниша не повторяются») краснел бы мигающе.
 *
 * Дельта карты равна нулю, и отличать её по нулевой дельте нельзя (D237): нулевую дельту даёт и
 * штатная мутация стойкости. Дискриминатор — шаблон `T_CONSOLIDATE`.
 *
 * @param content нужен сверх псевдокода: `d` и `range` гена лежат только в контенте (§18.5)
 * @param usedNiche ниши уже собранных карт; функция дописывает в него свою
 * @param usedGene гены уже собранных карт; функция дописывает в него свой (D227)
 * @param usedElite места элиты уже собранных карт: `id` карты собран из `eliteIndex` (D26)
 */
export function consolidation(
  population: Population,
  fitness: readonly Fitness[],
  elite: Int16Array,
  content: ContentIndex,
  usedNiche: Set<number>,
  usedGene: Set<number>,
  usedElite: Set<number>,
): Cand {
  // Очередь D227: элиты неиспользованных ниш раньше остальных, внутри — по убыванию `value`, при
  // равенстве — меньшее место в элите (вторичный ключ §17.2, без которого две одинаковые оценки
  // давали бы разные карты). «Остальные» — это и «следующий элит той же ниши» D227: когда
  // неиспользованных ниш не осталось, все ниши уже названы картами.
  const queue: number[] = [];
  for (let e = 0; e < elite.length; e++) if (!usedElite.has(e)) queue.push(e);
  if (queue.length === 0) {
    throw new Error(
      `consolidation: карту закрепления собрать не из чего — все ${elite.length} мест элиты уже названы ` +
        `картами (D227: явная ошибка вместо меньше чем трёх карт)`,
    );
  }
  const fresh = (e: number): number => (usedNiche.has(population.niches[elite[e]]) ? 1 : 0);
  queue.sort((a, b) => fresh(a) - fresh(b) || fitness[elite[b]].value - fitness[elite[a]].value || a - b);

  let pick = -1;
  let gene = -1;
  for (const e of queue) {
    gene = changedGene(genomeAt(population, elite[e]), content, usedGene);
    if (gene >= 0) {
      pick = e;
      break;
    }
  }
  // D328: вне названных изменившихся генов не осталось ни у кого — ген берётся и среди уже
  // названных, той же очередью элит. Повторяется только ген; дикий ген по-прежнему не называется.
  for (let k = 0; pick < 0 && k < queue.length; k++) {
    gene = changedGene(genomeAt(population, elite[queue[k]]), content, NO_GENES);
    if (gene >= 0) pick = queue[k];
  }
  if (pick < 0) {
    throw new Error(
      `consolidation: ни у одного из ${queue.length} свободных элит нет изменившегося гена — закреплять ` +
        `нечего (D313: карта не называет ген, равный дикому типу; D328: повтор названного гена не помог)`,
    );
  }

  const child = elite[pick];
  const niche = population.niches[child];
  usedNiche.add(niche);
  usedGene.add(gene);
  usedElite.add(pick);
  return {
    e: pick,
    child,
    parent: -1,
    gene,
    niche,
    gain: 0,
    score: 0,
    behavior: false,
    delta: 0,
    template: CONSOLIDATE,
  };
}

/** Пустой набор «уже названных» генов: второй проход D328 не исключает ни одного (читается только `has`). */
const NO_GENES: ReadonlySet<number> = new Set<number>();

/**
 * Ген закрепления у генома (D227, D313): максимальное `|v − d| / range` среди генов вне `usedGene`
 * с НЕНУЛЕВЫМ отклонением, при равенстве — меньший индекс; такого гена нет — −1.
 *
 * Отклонение проверяется сырым, а не нормированным: нормировка усекает, и ген, чуть отошедший от
 * дикого типа на широком диапазоне, дал бы ноль промилле, хотя он изменился.
 */
function changedGene(genome: Genome, content: ContentIndex, usedGene: ReadonlySet<number>): number {
  let gene = -1;
  let best = -1;
  for (let i = 0; i < GENE_COUNT; i++) {
    if (usedGene.has(i)) continue;
    const data = content.genes[i];
    const deviation = Math.abs(genome[i] - toStorage(data.default, data.scale));
    if (deviation === 0) continue;
    const normalized = Math.trunc((deviation * PERMILLE) / content.GENE_RANGE[i]);
    if (gene < 0 || normalized > best) {
      gene = i;
      best = normalized;
    }
  }
  return gene;
}

/**
 * Доли ниш после отбора `p_c` в промилле (C6): сколько мест элиты занимает каждая ниша.
 *
 * Знаменатель — длина элиты, то есть «популяция после отбора» из формулы канона, а не 64 слота
 * оценённой популяции: доля считается там же, где написана, — после `select`.
 */
function nicheSharesAfterSelect(population: Population, elite: Int16Array): Int32Array {
  let k = 0;
  for (let e = 0; e < elite.length; e++) {
    const niche = population.niches[elite[e]];
    if (niche + 1 > k) k = niche + 1;
  }
  const count = new Int32Array(k);
  for (let e = 0; e < elite.length; e++) count[population.niches[elite[e]]]++;

  const share = new Int32Array(k);
  if (elite.length === 0) return share;
  for (let c = 0; c < k; c++) share[c] = Math.trunc((count[c] * PERMILLE) / elite.length);
  return share;
}

/**
 * Есть ли у шаблона данные, которых он требует (D234).
 *
 * «Нет положительного элемента — плейсхолдер не заполняется и шаблон, который его требует, не
 * выбирается»: правило решения распространено им на ВСЕ argmax по массивам телеметрии, и место
 * ему здесь, до сортировки, а не в `buildParams`. Иначе кандидат с пустой колонкой вытеснял бы
 * годного по `score`, а потом ронял бы всю функцию — тот же отказ, только на три карты позже.
 *
 * Перечислены шаблоны, у которых есть требование к телеметрии или к атрибуции. `T_CONSOLIDATE`
 * сюда не приходит вовсе: карту закрепления собирает `consolidation` в обход `pickTemplate`, и
 * требований у неё нет — ни телеметрии, ни родителя она не читает. Шаблоны, которые фаза 0 не
 * наполняет, остаются `true` и падают в `buildParams` громко: их гены заперты фазой контента, то
 * есть в живом конвейере такой карты не бывает, а молчаливый пропуск спрятал бы ошибку отбора.
 * Исключение одно и названо решением: `T_RESIST_SIGNAL` стоит здесь рядом с `T_SPEED`, потому что
 * ворота ускорения D245 заданы обоим шаблонам сразу, а не тому из них, который фаза 0 наполняет.
 *
 * Требования у шаблонов разные, и три из них называют РАЗНЫЕ башни: `T_RESIST` и `T_HP` — башню
 * атрибуции (максимум смертей), `T_SPEED` и `T_RESIST_SIGNAL` — башню зоны (максимум
 * `zoneTicksByTower`, D242), `T_GROUP` — башню переключений цели (максимум `retargetsByTower`,
 * D246). Argmax по каждому массиву считает `templates.ts`, а не этот файл: вторая копия того же
 * выбора разошлась бы с первой молча, и `buildParams` уронил бы `explain` на кандидате, который
 * ворота пропустили.
 */
function fillable(
  template: string,
  attribution: Attribution,
  tel: GroupTelemetry,
  parent: GroupTelemetry,
  layout: Layout,
  biome: BiomeData,
): boolean {
  switch (template) {
    // `{tower_name}` этих двух — башня АТРИБУЦИИ, то есть максимум смертей (D242).
    case 'T_RESIST':
    case 'T_HP':
      return attribution.tower !== undefined;
    case 'T_ROUTE':
      return attribution.route !== undefined;
    // `{tower_name}` и `{landmark}` карты скорости — башня ЗОНЫ (D242), и ищется она независимо от
    // атрибуции. Мало найти башню: строка утверждает «быстрее», поэтому шаблон требует ещё и
    // положительной разности подушевых времён (D245) — иначе карта соврала бы о замедлившейся линии.
    case 'T_SPEED':
    case 'T_RESIST_SIGNAL': {
      const tower = zoneTowerIndex(tel, layout);
      return tower >= 0 && zoneSpeedupTenths(tel, parent, tower) > 0;
    }
    // `{tower_name}` и `{retargets}` карты группы — башня максимума `retargetsByTower` (D246), и
    // смерти её не определяют вовсе: нулевой массив переключений шаблона не даёт.
    case 'T_GROUP':
      return retargetTowerIndex(tel, layout) >= 0;
    case 'T_CHOKE':
      return hasPositive(tel.chokeWaitTicksByLandmark, biome.landmarks.length);
    default:
      return true;
  }
}

/**
 * Есть ли в первых `limit` элементах счётчика хотя бы один положительный. Остался один потребитель
 * — `T_CHOKE`: остальные ворота спрашивают argmax у `templates.ts`, где он посчитан один раз.
 *
 * Обе длины в границе цикла — как в `attribute` и `chokeLandmark`: телеметрия приходит из
 * `Fitness`, то есть от другого вызова, и победитель за пределами списка ориентиров биома назвал бы
 * место, которого нет.
 */
function hasPositive(counter: Int32Array, limit: number): boolean {
  for (let i = 0; i < counter.length && i < limit; i++) if (counter[i] > 0) return true;
  return false;
}

/** Мест под индексы мутировавших генов в слоте — `mutatedGenes.length / size` (§8.3: 64 × 3). */
function mutatedStride(population: Population): number {
  return Math.trunc(population.mutatedGenes.length / population.size);
}

/**
 * Телеметрия слота популяции; отсутствующая запись `Fitness` — ошибка вызывающей стороны (D208).
 *
 * Проверяется именно запись, а не её поле: неоценённый слот телеметрии не лишён — по D208 каждая
 * неоценённая запись создаётся своей, со значением −1 и правильно размеренными нулевыми массивами,
 * — и `Fitness.telemetry` необязательным не объявлен. Сработать ветка может только на дыре в
 * массиве `fitness`, то есть на входе, собранном не тем вызовом.
 */
function telemetryOf(fitness: readonly Fitness[], slot: number): GroupTelemetry {
  const record = fitness[slot];
  if (record === undefined) {
    throw new RangeError(`explain: у слота ${slot} нет записи Fitness — карту не из чего собрать (§8.7)`);
  }
  return record.telemetry;
}
