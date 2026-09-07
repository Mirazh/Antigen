import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright фазы 0 (T-0.1.8). Единственный проект — `webkit`, каталог тестов — `e2e`: и то и
 * другое названо контрактом карточки и строкой «Playwright с WebKit» таблицы «Умолчания по
 * инструментам».
 *
 * Почему именно WebKit и почему Chromium заменой не годится: в Chromium тот же V8, что и в Node,
 * и сверка `hash64lite` между ними ничего не показывает. Расхождение, которого боится риск R11
 * (канон C15), живёт между V8 и JSC, поэтому второй движок обязан быть другим — WebKit.
 *
 * Тестов в браузере в фазе 0 два, и оба пишутся против этого конфига: `e2e/hash-webkit.spec.ts`
 * (день 1, §17.9 строка «Детерминизм») и `e2e/frame-parity.spec.ts` (день 5, критерий T-0.5).
 * Веб-сервера здесь нет намеренно: до дня 5 в репозитории нет `apps/game`, а день 1 поднимает
 * свой источник модулей сам — см. комментарий в `e2e/hash-webkit.spec.ts`.
 */
export default defineConfig({
  testDir: 'e2e',
  reporter: 'list',
  projects: [
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
