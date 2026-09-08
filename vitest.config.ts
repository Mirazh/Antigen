import { defineConfig } from 'vitest/config';

/**
 * Корневые опции Vitest — те, которых нет у записи проекта в `vitest.workspace.ts`.
 *
 * `passWithNoTests` входит в `NonProjectOptions`, а `ProjectConfig` — это `Omit<InlineConfig,
 * NonProjectOptions | …>`: внутри записи проекта поле роняет `pnpm typecheck` (TS2353). Код
 * возврата всё равно решается один раз по всему воркспейсу, поэтому место у флага одно — здесь.
 *
 * Что он закрывает: прогон, суженный до пустого проекта. `vitest run --project content` без флага
 * возвращает 1, потому что в `content` и `sim-cli` тестов пока нет (они появятся на днях 2 и 3).
 */
export default defineConfig({
  test: {
    passWithNoTests: true,
  },
});
