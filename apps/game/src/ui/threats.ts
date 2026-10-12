/**
 * Карточки угроз и карточка врага словами — D288, D289: что печатает каждая строка и откуда число.
 *
 * Карточка угрозы — `MutationCard` ядра (§8.14) в три строки постоянной высоты: название линии,
 * счётчик носителей и «Найти»; изменение с поколением, последствие и «Подробнее»; ответ башней с ценой
 * и «Показать». Строки приходят только из `t()`: здесь выбираются ключи и считаются числа.
 *
 * Счётчик носителей идёт по событиям журнала (реестр существ), а не по виду: карта → её обещанная
 * группа в `WaveSpec.groups` (D289, `carrierGroups`) → `groupIndex` записи `SPAWN`.
 */
import type { ContentIndex, CounterHint, Genome, MutationCard, WaveSpec } from '@antigen/core';
import { GENE_IDS, flowFieldClass, quantizeForVisual, roundHalfUp, walksStroma, wildTypeGenome } from '@antigen/core';

import { t } from '../i18n/index';
import type { CreatureInfo, CreatureRegistry } from '../render/creatures';
import { carrierGroups, carrierMap } from '../render/creatures';

/** Состояние счётчика носителей карты (D288, исследование v3-4). */
export type CountKind = 'in_wave' | 'on_field' | 'not_out' | 'died' | 'leaked' | 'gone' | 'none';

/** Счётчик носителей: вид причины и число. */
export interface CardCount {
  kind: CountKind;
  n: number;
}

/**
 * Счётчик носителей карты.
 *
 * В фазе строительства — сколько их в идущей следом волне; в бою — сколько на поле, а ноль с
 * причиной: ещё не вышли, дошли до ядра, погибли; «нет в волне» — у карты нет обещанной группы.
 *
 * @param card карта
 * @param cards все карты поколения (порядок задаёт группы, D289)
 * @param build идёт ли фаза строительства
 * @param nextSpec состав следующей волны (в фазе строительства)
 * @param registry реестр существ идущей или прошедшей волны
 */
export function cardCount(
  card: MutationCard,
  cards: readonly MutationCard[],
  build: boolean,
  nextSpec: WaveSpec | null,
  registry: CreatureRegistry,
): CardCount {
  // Носители — все группы с геномом обещанной (D306): счётчик считает то же множество, что флажки.
  if (build) {
    const groups = nextSpec === null ? undefined : carrierMap(cards, nextSpec).get(card.id);
    if (nextSpec === null || groups === undefined || groups.length === 0) return { kind: 'none', n: 0 };
    let inWave = 0;
    for (const g of groups) inWave += nextSpec.groups[g].count;
    return { kind: 'in_wave', n: inWave };
  }
  const spec = registry.spec();
  const groups = spec === null ? undefined : carrierMap(cards, spec).get(card.id);
  if (groups === undefined || groups.length === 0) return { kind: 'none', n: 0 };
  // Итог «0 · …» — по всем таким группам вместе.
  const count = { total: 0, spawned: 0, died: 0, leaked: 0 };
  for (const g of groups) {
    const one = registry.group(g);
    if (one === undefined) continue;
    count.total += one.total;
    count.spawned += one.spawned;
    count.died += one.died;
    count.leaked += one.leaked;
  }
  const mine = new Set(groups);
  let n = 0;
  for (const c of registry.live()) if (mine.has(c.groupIndex) && c.placed) n++;
  if (n > 0) return { kind: 'on_field', n };
  // Группа выходит по очереди (`intervalTicks`): первый погиб, а остальные ещё впереди — это «ещё не
  // вышли», а не «погибли», и «Найти» не запирается (D289).
  if (count.spawned < count.total) return { kind: 'not_out', n: 0 };
  if (count.died > 0 && count.leaked > 0) return { kind: 'gone', n: 0 };
  if (count.leaked > 0) return { kind: 'leaked', n: 0 };
  if (count.died > 0) return { kind: 'died', n: 0 };
  return { kind: 'not_out', n: 0 };
}

/**
 * Текст счётчика: полный и короткий — короткий показывается, когда полный не влез (`fitCount`).
 *
 * @param c счётчик
 */
export function countText(c: CardCount): { full: string; short: string } {
  switch (c.kind) {
    case 'in_wave': {
      const s = t('ui.card.count.in_wave', { n: c.n });
      return { full: s, short: s };
    }
    case 'on_field': {
      const s = t('ui.card.count.on_field', { n: c.n });
      return { full: s, short: s };
    }
    case 'not_out':
      return { full: t('ui.card.count.not_out'), short: t('ui.card.count.not_out_short') };
    case 'died': {
      const s = t('ui.card.count.died');
      return { full: s, short: s };
    }
    case 'leaked':
      return { full: t('ui.card.count.leaked'), short: t('ui.card.count.gone_short') };
    case 'gone':
      return { full: t('ui.card.count.gone'), short: t('ui.card.count.gone_short') };
    case 'none': {
      const s = t('ui.card.count.none');
      return { full: s, short: s };
    }
  }
}

/**
 * Имя линии карты — ниша (`niche.<id>.name`).
 *
 * @param card карта
 */
export function nicheOf(card: MutationCard): string {
  const id = card.params.niche_name;
  return typeof id === 'string' ? id : 'niche:generic';
}

/**
 * Строка изменения: «Стойкость к огню +20 п. п.» — ген и дельта в единицах показа D238.
 *
 * @param card карта
 * @param content индекс контента
 */
export function changeText(card: MutationCard, content: ContentIndex): string {
  // Карта закрепления дельты не несёт (D237): строка изменения — её собственный шаблон.
  if (card.template === 'T_CONSOLIDATE') return t('card.T_CONSOLIDATE', card.params);
  const gene = content.genes[card.gene];
  const geneName = gene?.id ?? 'gene:speed';
  if (content.GENE_INT[card.gene] === 1) {
    return t('ui.card.change.plain', { gene_name: geneName, delta_signed: card.delta });
  }
  // Промилле → целые процентные пункты: та же арифметика, что `pct` у `buildParams` (D238).
  return t('ui.card.change.pp', { gene_name: geneName, delta_signed: roundHalfUp(card.delta * 100) });
}

/**
 * Имя гена без префикса пространства: `gene:resist_oxidative` → `resist_oxidative`.
 *
 * @param index индекс гена (C5)
 */
function bareGene(index: number): string | undefined {
  return GENE_IDS[index]?.replace(/^gene:/u, '');
}

/** Гены, у которых есть своя строка последствия и свой облик на поле (§14.2, D283, D284). */
const DANGER_GENES = new Set([
  'speed',
  'hp',
  'resist_kinetic',
  'resist_oxidative',
  'resist_enzymatic',
  'group_size',
  'path_preference',
  'choke_pause',
]);
const LOOK_GENES = new Set(['speed', 'hp', 'resist_kinetic', 'resist_oxidative', 'resist_enzymatic']);

/**
 * Носитель ходит и по ткани (D309) — по тому же правилу ядра `walksStroma`, по которому поле
 * направлений открывает ему строму: |`path_preference`| не меньше порога `tuning.movement`
 * (знак не важен) или `tower_fear` > 0. Это последствие карты «Предпочтение пути» (§14.2), и говорит
 * оно о значении гена у носителя, а не о росте: строка верна и при дельте вниз, пока ген от порога,
 * и неверна при росте, не дотянувшем до порога. Своего сравнения с порогом здесь нет — строка карты
 * не может разойтись с тем, куда враг на самом деле идёт.
 *
 * @param carrier геном носителя или `null`, если носителя нет
 * @param content контент: порог стромы
 */
function walksTissue(carrier: Genome | null, content: ContentIndex): boolean {
  return carrier !== null && walksStroma(flowFieldClass(content, carrier));
}

/**
 * Геном носителя карты — её обещанной группы в спеке волны (D289, `carrierGroups`): в фазе
 * строительства — спеки следующей волны, в бою — идущей.
 *
 * @param card карта
 * @param cards все карты поколения (порядок задаёт группы)
 * @param spec спека волны; `null` — её нет
 * @returns геном группы или `null`, если спеки нет или у карты нет группы (закрепление, чемпион)
 */
export function carrierGenome(
  card: MutationCard,
  cards: readonly MutationCard[],
  spec: WaveSpec | null,
): Genome | null {
  if (spec === null) return null;
  const g = carrierGroups(cards, spec).get(card.id);
  return g === undefined ? null : spec.groups[g].genome;
}

/**
 * Последствие изменения: «огонь ранит слабее». Строки последствий написаны для роста гена; у дельты
 * вниз и у закрепления последствие общее — «признак закреплён» (D320).
 *
 * Исключение — `path_preference`: его строка «ходят и по ткани» говорит о значении гена у носителя,
 * и она своя, когда носитель проходит строму (`walksTissue`, D309), в том числе при дельте вниз. Без
 * носителя значение неизвестно, и строка общая.
 *
 * @param card карта
 * @param content контент: порог стромы для `path_preference`
 * @param carrier геном носителя карты (`carrierGenome`) или `null`
 */
export function dangerText(card: MutationCard, content: ContentIndex, carrier: Genome | null = null): string {
  const name = bareGene(card.gene);
  if (name === undefined || !DANGER_GENES.has(name) || card.template === 'T_CONSOLIDATE') {
    return t('ui.card.danger.generic');
  }
  const own = name === 'path_preference' ? walksTissue(carrier, content) : card.delta > 0;
  return t(own ? `ui.card.danger.${name}` : 'ui.card.danger.generic');
}

/**
 * Как изменение видно на теле: «на поле — янтарные рёбра по контуру». Облик меняется только тогда,
 * когда ген перешёл в другую корзину `quantizeForVisual` (ART §4.1): замедление (D297) и сдвиг внутри
 * корзины на теле не видны, и строка это говорит, а не обещает картинку, которой нет.
 *
 * @param card карта
 * @param before геном до изменения или `null`, если группы носителей нет
 * @param after геном после
 */
export function lookText(card: MutationCard, before: Genome | null = null, after: Genome | null = null): string {
  const name = bareGene(card.gene);
  const channel = name !== undefined && LOOK_GENES.has(name);
  const changed =
    before === null || after === null || quantizeForVisual(before)[card.gene] !== quantizeForVisual(after)[card.gene];
  return t(channel && changed && card.delta > 0 ? `ui.detail.look.${name}` : 'ui.detail.look.hidden');
}

/**
 * Башня-ответ карты: первая доступная контрмера-башня, или `null`.
 *
 * @param card карта
 * @param content индекс контента
 */
export function answerTower(card: MutationCard, content: ContentIndex): string | null {
  const hint = card.counterHints.find((h) => h.available && content.towers[h.id] !== undefined);
  return hint?.id ?? null;
}

/**
 * Ответ в подробностях карты: «Ответ: Комплемент (140 АТФ)» (D319), со второй контрмерой — «… или
 * Тучная клетка»; или причина, если ответа нет (D232).
 *
 * @param hints контрмеры карты
 * @param content индекс контента
 */
export function answerText(hints: readonly CounterHint[], content: ContentIndex): string {
  const open = hints.filter((hint) => hint.available);
  const [first, second] = open;
  if (first === undefined) return reasonText(hints);
  const price = content.towers[first.id]?.cost ?? 0;
  return second === undefined
    ? t('card.counter.one', { counter_name: first.id, price })
    : t('card.counter.two', { counter_name: first.id, price, counter_name_2: second.id });
}

/**
 * Строка ответа в карточке угрозы — первая контрмера с ценой, так же, как строка магазина: «Тучная
 * клетка 90» (D320). Рядом значок башни и «Показать», поэтому слово «Ответ» не нужно, а вторая
 * контрмера — в подробностях (`answerText`): строки карточки постоянной высоты, и в узкой панели
 * полный ответ обрезался. Нет ответа — причина (D232).
 *
 * @param hints контрмеры карты
 * @param content индекс контента
 */
export function answerLine(hints: readonly CounterHint[], content: ContentIndex): string {
  const first = hints.find((hint) => hint.available);
  if (first === undefined) return reasonText(hints);
  return t('ui.shop.item', { tower_name: first.id, price: content.towers[first.id]?.cost ?? 0 });
}

/**
 * Причина, по которой ответа нет: «откроется в исследованиях» или «уже стоит…» (D232); пустая
 * строка, если контрмер нет вовсе.
 *
 * @param hints контрмеры карты
 */
function reasonText(hints: readonly CounterHint[]): string {
  const reason = hints[0]?.reason;
  return reason === undefined ? '' : t(`counter.${reason}`);
}

/**
 * Башня «отбора в зоне» карты — та, против которой линия закрепила изменение (C12): её обводит
 * пунктир на поле, пока открыты подробности карты.
 *
 * @param card карта
 */
export function vsTower(card: MutationCard): string | null {
  const id = card.params.tower_name;
  return typeof id === 'string' && id.startsWith('tower:') ? id : null;
}

/** Кто этот враг для карточки врага (D288). */
export type CreatureKind = { kind: 'carrier'; card: MutationCard } | { kind: 'wild' } | { kind: 'other' };

/**
 * Носитель какой карты этот враг (по геному, D306), дикий тип или изменённый вне карт поколения.
 *
 * @param c существо
 * @param cards карты поколения
 * @param spec спека волны существа
 * @param content индекс контента
 */
export function creatureKind(
  c: Pick<CreatureInfo, 'groupIndex' | 'genome'>,
  cards: readonly MutationCard[],
  spec: WaveSpec | null,
  content: ContentIndex,
): CreatureKind {
  // Носитель — по геному, а не по номеру группы (D306): та же карта, что у флажков и счётчика.
  if (spec !== null) {
    for (const [id, groups] of carrierMap(cards, spec)) {
      if (!groups.includes(c.groupIndex)) continue;
      const card = cards.find((q) => q.id === id);
      if (card !== undefined) return { kind: 'carrier', card };
    }
  }
  const wild = wildTypeGenome(content);
  for (let i = 0; i < wild.length; i++) if (wild[i] !== c.genome[i]) return { kind: 'other' };
  return { kind: 'wild' };
}

/** Гены в секундах: пауза перед узким местом и задержка (C5). */
const SECONDS_GENES = new Set(['choke_pause', 'latency']);

/**
 * Строки генов карточки врага: только отличия от дикого типа, в единицах показа D238 — целые гены как
 * есть, секунды секундами, остальное (доли и множители дикого типа) — процентами.
 *
 * @param g геном
 * @param content индекс контента
 */
export function geneLines(g: Genome, content: ContentIndex): string[] {
  const wild = wildTypeGenome(content);
  const out: string[] = [];
  for (let i = 0; i < g.length; i++) {
    if (g[i] === wild[i]) continue;
    const data = content.genes[i];
    const name = bareGene(i);
    if (data === undefined || name === undefined) continue;
    if (content.GENE_INT[i] === 1) {
      out.push(t('ui.creature.gene.plain', { gene_name: data.id, value: g[i] }));
    } else if (SECONDS_GENES.has(name)) {
      out.push(t('ui.creature.gene.sec', { gene_name: data.id, value: roundHalfUp(g[i] * 10) / 10 }));
    } else {
      out.push(t('ui.creature.gene.pct', { gene_name: data.id, value: roundHalfUp(g[i] * 100) }));
    }
  }
  return out;
}
