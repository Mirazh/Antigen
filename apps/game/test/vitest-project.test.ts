/**
 * T-0.5.1 · запись проекта `game` в `vitest.workspace.ts`.
 *
 * Контракт карточки требует запись целиком, а не одно свойство, и объясняет почему: `jsdom` заводится
 * не ради этого дня (обе проверки `render-app.test.ts` — чистая арифметика), а ради T-0.5.3, T-0.5.4 и
 * T-0.5.7; глоб с `tsx` — ради единственного теста T-0.5.7 в `build-panel.test.tsx`. Обе потери молчат:
 * `passWithNoTests: true` из `vitest.config.ts` красит несобранный файл зелёным с кодом возврата 0, а
 * пропавший `jsdom` всплывает только там, где кто-то трогает `document`.
 *
 * Файл воркспейса читается текстом, а не импортируется: `import` тянет `vitest/config` → `vite` →
 * `esbuild`, а тот под jsdom падает на «`new TextEncoder().encode("") instanceof Uint8Array` is
 * incorrectly false». Проверено прогоном; поэтому здесь разбор текста плюс одна проверка живого
 * окружения, которую текст дать не может.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const workspaceSource = readFileSync(join(here, '..', '..', '..', 'vitest.workspace.ts'), 'utf8');

/**
 * Вырезать запись проекта по имени: от его `name:` до `name:` следующего проекта (или до конца файла).
 *
 * Разбор по фигурным скобкам здесь не годится — в самом глобе стоит `{ts,tsx}`.
 *
 * @param name имя проекта Vitest
 */
function projectEntry(name: string): string {
  const start = workspaceSource.indexOf(`name: '${name}'`);
  expect(start, `в vitest.workspace.ts нет проекта ${name}`).toBeGreaterThan(-1);
  const rest = workspaceSource.slice(start + `name: '${name}'`.length);
  const next = rest.indexOf('name: ');
  return next === -1 ? rest : rest.slice(0, next);
}

describe('проект vitest game', () => {
  it('запись проекта game заведена целиком: jsdom, глоб с tsx, пролог тестов', () => {
    const game = projectEntry('game');

    expect(game).toContain("root: './apps/game'");
    expect(game).toContain("environment: 'jsdom'");
    expect(game).toContain("pool: 'threads'");
    expect(game).toContain("setupFiles: ['./test/setup.ts']");

    // Глоб проверяется отдельно и дважды: целиком — как он записан в контракте, и подстрокой `tsx` —
    // потому что именно её теряет сужение глоба до `.ts`, а пропажу нечем заметить до T-0.5.7.
    const include = /include: \[([^\]]*)\]/.exec(game);
    expect(include?.[1]).toContain('tsx');
    expect(game).toContain("include: ['test/**/*.test.{ts,tsx}']");

    // Живое окружение: текст записи может быть каким угодно, а тест исполняется в том, что
    // действительно поднял Vitest. Под `environment: 'node'` этой строки не пережить.
    expect(typeof document).toBe('object');
    expect(typeof window).toBe('object');
  });
});
