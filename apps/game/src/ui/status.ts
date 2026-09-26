/**
 * Строка состояния под полем (D288, исследование v3-5): что выбрано, что сделает следующий клик и что
 * снимет правая кнопка мыши (D293). Чистая функция от снимка стора: печатает `t()`, решает — стек
 * выбранного.
 */
import type { ContentIndex } from '@antigen/core';

import { t } from '../i18n/index';
import type { CreatureRegistry } from '../render/creatures';
import type { UiState } from '../state/store';
import { affordableTower } from './build-panel';
import { creatureKind, nicheOf } from './threats';

/** Строка состояния: метка паузы и текст. */
export interface StatusLine {
  paused: boolean;
  text: string;
}

/**
 * Строка состояния по снимку.
 *
 * @param s снимок стора
 * @param content индекс контента
 * @param registry реестр существ
 * @param waves число волн забега
 * @param onField стоит ли на поле башня этого типа
 */
export function statusLine(
  s: Readonly<UiState>,
  content: ContentIndex,
  registry: CreatureRegistry,
  waves: number,
  onField: (towerId: string) => boolean,
): StatusLine {
  return { paused: s.paused, text: statusText(s, content, registry, waves, onField) };
}

/**
 * Текст строки состояния.
 *
 * @param s снимок стора
 * @param content индекс контента
 * @param registry реестр существ
 * @param waves число волн забега
 * @param onField стоит ли на поле башня этого типа
 */
function statusText(
  s: Readonly<UiState>,
  content: ContentIndex,
  registry: CreatureRegistry,
  waves: number,
  onField: (towerId: string) => boolean,
): string {
  const run = s.run;
  // Конец забега и отчёт важнее выбора: строка конца забега D270 и «Штамм готовится» §14.2.
  if (run !== null && run.state === 'defeat') return t('ui.hud.defeat', { wave: run.wave, waves });
  if (run !== null && run.state === 'victory') return t('ui.hud.victory', { waves });
  const cards = run?.cards ?? [];
  const cardById = (id: string | null) => (id === null ? undefined : cards.find((c) => c.id === id));
  const k = s.stack[s.stack.length - 1];
  switch (k) {
    case 'creature': {
      const c = s.creature === null ? undefined : registry.byId.get(s.creature);
      if (c === undefined) break;
      const who = creatureKind(c, cards, registry.spec(), content);
      if (who.kind === 'carrier') return t('ui.status.creature', { niche_name: nicheOf(who.card) });
      return t(who.kind === 'wild' ? 'ui.status.creature_wild' : 'ui.status.creature_other');
    }
    case 'tower': {
      if (s.selectedTower === null) break;
      const build = run === null || run.state === 'build';
      if (build && affordableTower(s.selectedTower, s.atp, content) !== null) {
        return t('ui.status.placing', { tower_name: s.selectedTower });
      }
      // «Обведены синим» — только про башни, которые на поле есть.
      if (onField(s.selectedTower)) return t('ui.status.tower', { tower_name: s.selectedTower });
      break;
    }
    case 'detail': {
      const card = cardById(s.detail);
      if (card !== undefined) return t('ui.status.detail', { niche_name: nicheOf(card) });
      break;
    }
    case 'find': {
      const card = cardById(s.find);
      if (card !== undefined) return t('ui.status.card', { niche_name: nicheOf(card) });
      break;
    }
    case 'routes':
      return t('ui.status.routes');
    case 'build':
      return t('ui.status.build');
    default:
      break;
  }
  if (run !== null && run.state === 'report') return t('ui.report.strain_pending');
  return t('ui.status.idle');
}
