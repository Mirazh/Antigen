import { defineWorkspace } from 'vitest/config';

/**
 * Проекты Vitest фазы 0. Проект `game` заводит T-0.5.1 вместе с `apps/game`.
 *
 * Контракт T-0.1.1 требует `passWithNoTests: true` именно здесь. На закреплённом vitest@3.0.5
 * это неисполнимо, и обе половины требования проверены на самом инструменте:
 *
 * 1. Типы. `ProjectConfig = Omit<InlineConfig, NonProjectOptions | ...>`, а `NonProjectOptions`
 *    содержит `passWithNoTests`. Поле внутри проекта роняет `pnpm typecheck`: TS2353, EXIT=2.
 * 2. Поведение. Даже в обход типа поле мертво: `resolveWorkspace` подмешивает `passWithNoTests`
 *    в проекты только из опций CLI, а решение о коде возврата принимается один раз по всему
 *    воркспейсу — `Vitest.start` читает корневой `this.config.passWithNoTests`. С полем в проекте
 *    прогон `vitest run --project content` по-прежнему даёт EXIT=1.
 *    Корневого слота у `defineWorkspace` нет: он принимает только список проектов.
 *
 * Поэтому флаг стоит корнем — в скрипте `test` корневого package.json. Обоснование карточки
 * («иначе pnpm test дня 1 падает на пустых content и sim-cli») тоже не воспроизводится: без флага
 * `vitest run` по всему воркспейсу даёт EXIT=0. Флаг защищает другой случай — прогон, суженный
 * до пустого проекта (`vitest run --project content` → EXIT=1, с флагом → EXIT=0).
 * Расхождение карточки с инструментом чинится наверху, правкой карточки, а не этим файлом.
 */

export default defineWorkspace([
  {
    test: {
      name: 'core',
      root: './packages/core',
      include: ['test/**/*.test.ts'],
      environment: 'node',
      pool: 'threads',
    },
  },
  {
    test: {
      name: 'content',
      root: './packages/content',
      include: ['test/**/*.test.ts'],
      environment: 'node',
      pool: 'threads',
    },
  },
  {
    test: {
      name: 'sim-cli',
      root: './packages/sim-cli',
      include: ['test/**/*.test.ts'],
      environment: 'node',
      pool: 'threads',
    },
  },
]);
