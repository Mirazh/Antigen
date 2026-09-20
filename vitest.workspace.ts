import { defineWorkspace } from 'vitest/config';

/**
 * Проекты Vitest фазы 0. Проект `game` завела T-0.5.1 вместе с `apps/game`.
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
  {
    // T-0.5.1. Запись взята из таблицы «Умолчания по инструментам» целиком, и три её отличия от
    // трёх записей выше — не вкус:
    //
    // - `environment: 'jsdom'` нужен сразу: DOM требуют T-0.5.3, T-0.5.4 и T-0.5.7, а не только
    //   этот день;
    // - глоб с `tsx` обязателен: единственный тест T-0.5.7 лежит в `build-panel.test.tsx`, и при
    //   глобе только по `.ts` прогон печатает «No test files found» с кодом возврата 0 —
    //   `passWithNoTests` из `vitest.config.ts` красит пустоту зелёным;
    // - `setupFiles` ставит `IS_REACT_ACT_ENVIRONMENT`: без него React 19 печатает предупреждение
    //   про `act(...)` в каждом тесте с рендером.
    test: {
      name: 'game',
      root: './apps/game',
      include: ['test/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      pool: 'threads',
      setupFiles: ['./test/setup.ts'],
    },
  },
]);
