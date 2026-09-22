/**
 * Превью мутаций: три карты поколения в правой колонке (GDD §14.1, §14.2, §8.14, §14.6).
 *
 * Карта — обещание волны и главный носитель столпа P-B: каждая мутация видна ДО боя. Ядро отдаёт её
 * как `{ template, params }` (§17.1, §8.14), и собрать из этого строку в коде нельзя — ключ
 * `card.<шаблон>` и ключ заголовка `card.header` печатает `t()`, порядок слов задаёт словарь
 * (§14.6, D230, D244).
 *
 * **Почему функция, а не корень React.** `#panel` целиком принадлежит корню панели строительства
 * (T-0.5.7), а второго `createRoot` на том же узле React не разрешает. §14.2 и рисует карты с
 * магазином ОДНОЙ колонкой: «ПРЕВЬЮ МУТАЦИЙ · Поколение 7» сверху, «МАГАЗИН» под ним. Поэтому
 * `renderCards` отдаёт разметку колонки, а вставляет её в своё дерево панель — та же, что читает
 * стор.
 *
 * Третий блок карты — «ЧЕМ ОТВЕТИТЬ» (§14.2). Он и делает карту ходом, а не сводкой: без него она
 * сообщает игроку факт и не даёт ответа, а карта — единственный ответ на вопрос плейтеста «что
 * изменилось у врагов?». Контрмеры считает ядро (`counterHints`, §8.14), цену даёт индекс контента,
 * а склейки нет ни одной: имя контрмеры едет плейсхолдером-id, и `t()` разворачивает его в имя
 * нужной формы (D243, D247).
 *
 * Чего здесь нет: подсветки контрмеры в магазине — E1.5; анимации въезда карты — T-0.11.4.
 */
import type { ContentIndex, CounterHint, MutationCard } from '@antigen/core';
import type { ReactElement } from 'react';

import { t } from '../i18n/index';

/**
 * Разметка превью мутаций: заголовок колонки и карты поколения по порядку.
 *
 * Пустой список даёт `null`, а не пустую панель: на первой волне карт не бывает вовсе — состав
 * волны 1 собирает дикий тип и от популяции не зависит, а карты рождаются шагом конвейера, который
 * впервые отработает в `report` первой волны (§7.7, §8.2). Заголовок над пустотой обещал бы игроку
 * превью, которого нет.
 *
 * @param cards карты поколения из снимка забега (§8.14)
 * @param content индекс контента: из него берётся цена контрмеры (§14.2)
 */
export function renderCards(cards: MutationCard[], content: ContentIndex): ReactElement | null {
  if (cards.length === 0) return null;

  return (
    <section className="cards">
      <h2 className="cards__title">{t('ui.panel.mutations')}</h2>
      <ul className="cards__list">
        {cards.map((card) => (
          <li key={card.id} className="cards__card">
            <h3 className="cards__header" data-card-header={card.id}>
              {t('card.header', card.params)}
            </h3>
            <p className="cards__text" data-card-text={card.id}>
              {t(templateKey(card), card.params)}
            </p>
            <p className="cards__counter" data-card-counter={card.id}>
              {counterText(card.counterHints, content)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Строка блока «ЧЕМ ОТВЕТИТЬ» (§14.2, §8.14).
 *
 * Доступные контрмеры печатаются именем и ценой: одна — `card.counter.one`, две — `card.counter.two`
 * (§8.14 отдаёт одну или две). Недоступная печатается СВОЕЙ причиной и только ею: D232 развёл
 * `locked` («откроется в исследованиях») и `placed` («уже стоит: поставьте ещё или перенесите»),
 * потому что игроку они говорят разное, — а приписать к причине имя контрмеры значило бы склеить
 * строку в коде, что запрещает §14.6.
 *
 * Цена берётся у башни: в фазе 0 арсенал — четыре прототипные башни и ничего сверх (D262), поэтому
 * доступной контрмерой может быть только башня. Контрмера другого вида приходит сюда лишь
 * недоступной, и цены ей не нужно.
 *
 * @param hints контрмеры карты, одна или две
 * @param content индекс контента
 */
function counterText(hints: readonly CounterHint[], content: ContentIndex): string {
  const open = hints.filter((hint) => hint.available);
  const [first, second] = open;
  if (first === undefined) {
    const reason = hints[0]?.reason;
    return reason === undefined ? '' : t(`counter.${reason}`);
  }
  const price = content.towers[first.id]?.cost ?? 0;
  return second === undefined
    ? t('card.counter.one', { counter_name: first.id, price })
    : t('card.counter.two', { counter_name: first.id, price, counter_name_2: second.id });
}

/**
 * Ключ словаря шаблона карты: `MutationCard.template` несёт имя шаблона (`T_RESIST`), а строка
 * живёт ключом `card.T_RESIST` (§8.14, §14.6).
 *
 * @param card карта поколения
 */
function templateKey(card: MutationCard): string {
  return `card.${card.template}`;
}
