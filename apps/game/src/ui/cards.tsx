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
 * Чего здесь нет: блока «Чем ответить» с ценой контрмеры (§14.2) — цена приходит из `towers.json`, а
 * контракт карточки контента этой функции не даёт; подсветка контрмеры в магазине — E1.5. Анимация
 * въезда карты — T-0.11.4.
 */
import type { MutationCard } from '@antigen/core';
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
 */
export function renderCards(cards: MutationCard[]): ReactElement | null {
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
          </li>
        ))}
      </ul>
    </section>
  );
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
