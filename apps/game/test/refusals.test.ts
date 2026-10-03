/**
 * Ключи отказа ядра — в обоих словарях (D326).
 *
 * `applyBuildAction` возвращает отказ ключом пространства `ui.*` (§5.2, D252), и `t()` печатает его в
 * тосте. Ключ без значения в словаре роняет `t()` — а с ним и HUD: так было с `ui.build.unavailable`,
 * которым ядро отвечает на четыре ветви, не исполняемые фазой 0. Проверка не перечисляет ключи сама,
 * а спрашивает ядро: каждую из пяти ветвей `BuildAction` подаёт в состоянии, где та отвергается, и
 * собирает то, что ядро вернуло.
 */
import ru from '@antigen/content/i18n/ru.json';
import en from '@antigen/content/i18n/en.json';
import type { BuildAction, Layout } from '@antigen/core';
import { applyBuildAction } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { LAYOUT, biome, content } from './combat-scene';

/** Отказы ядра на каждой ветви действия. */
function refusals(): string[] {
  const out = new Set<string>();
  const layout: Layout = { ...LAYOUT, towers: [...LAYOUT.towers] };
  const tower = layout.towers[0];
  // постройка на клетку, где уже стоит башня, — путь/клетка не годятся (§5.2)
  const cell = tower.y * biome.width + tower.x;
  const actions: BuildAction[] = [
    { type: 'build', tower: 'tower:macrophage', cell },
    { type: 'sell', slot: 0 },
    { type: 'relocate', slot: 0, cell: cell + 1 },
    { type: 'upgrade', slot: 0, branch: 'a', level: 1 },
    { type: 'priority', slot: 0, mode: 'first' },
  ];
  for (const a of actions) {
    const v = applyBuildAction(content, layout, a);
    expect(v.ok, `${a.type} в этом состоянии отвергается`).toBe(false);
    if (v.reason !== undefined) out.add(v.reason);
  }
  return [...out].sort();
}

describe('ключи отказа ядра (D326)', () => {
  it('каждый ключ, которым ядро отвечает на ветви BuildAction, есть в ru и en', () => {
    const keys = refusals();
    expect(keys).toEqual(['ui.build.path_blocked', 'ui.build.unavailable']);
    for (const k of keys) {
      expect((ru as Record<string, string>)[k], `ru: ${k}`).toBeTypeOf('string');
      expect((en as Record<string, string>)[k], `en: ${k}`).toBeTypeOf('string');
    }
  });
});
