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
 * Против этого конфига пишутся все браузерные спеки фазы 0: `e2e/hash-webkit.spec.ts` (день 1,
 * §17.9 строка «Детерминизм»), `e2e/frame-parity.spec.ts` (день 5, критерий T-0.5) и
 * `e2e/full-run.spec.ts` (день 6, критерий T-0.6). Первому веб-сервер не нужен вовсе — он
 * поднимает свой источник модулей сам, см. комментарий в самом спеке, — остальным нужна собранная
 * страница: `parity.html` сверке кадров (T-0.5.8) и `index.html` полному забегу.
 *
 * `webServer` в Playwright один на весь конфиг, поэтому сборку ждёт и спек дня 1, которому она ни
 * к чему: это цена общего конфига, а не дефект. Команда идёт СО СБОРКОЙ, потому что голый `vite
 * preview` в каталоге без `dist/` не стартует вовсе («The directory "dist" does not exist»), а
 * задание `e2e` в CI сборки не делает.
 */

/**
 * Порт страницы сверки. Одно число на весь конфиг: его же получает `use.baseURL`, поэтому спек
 * ходит по относительному адресу и второй записи порта в репозитории нет.
 *
 * `--strictPort`: занятый порт обязан ронять прогон сообщением, а не уводить сервер на соседний,
 * где Playwright его не найдёт и отчитается таймаутом.
 */
const PREVIEW_PORT = 4173;
const PREVIEW_URL = `http://localhost:${PREVIEW_PORT}`;

export default defineConfig({
  testDir: 'e2e',
  reporter: 'list',
  use: { baseURL: PREVIEW_URL },
  webServer: {
    command: `pnpm -F @antigen/game build && pnpm -F @antigen/game preview --port ${PREVIEW_PORT} --strictPort`,
    url: PREVIEW_URL,
    // Локально сервер, поднятый руками (`pnpm -F @antigen/game preview`), переиспользуется: пересборка
    // на каждый прогон стоит дороже, чем экономит. В CI каждый прогон собирает свой — там чужого
    // сервера быть не может, и молча взятый чужой означал бы сверку с чужой сборкой.
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
});
