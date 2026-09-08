import { defineWorkspace } from 'vitest/config';

/**
 * Проекты Vitest фазы 0. Проект `game` заводит T-0.5.1 вместе с `apps/game`.
 *
 * `passWithNoTests` здесь стоять не может: он входит в `NonProjectOptions`, а `ProjectConfig` —
 * это `Omit<InlineConfig, NonProjectOptions | …>`. Корневого слота у `defineWorkspace` нет,
 * поэтому флаг живёт в `vitest.config.ts`.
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
