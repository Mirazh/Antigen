import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Сборка приложения. Корень — сам `apps/game`, поэтому `index.html` и `public/` лежат рядом.
 *
 * Плагин React нужен уже здесь, хотя первый `.tsx` приходит с панелью строительства T-0.5.7:
 * иначе он был бы «настройкой, которую забыли», и день 5 споткнулся бы о неё на середине.
 */
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // Две точки входа: игра и страница сверки «кадр в кадр» (T-0.5.8). Без явного `input` Rollup
      // собирает только `index.html`, и `parity.html` в `dist/` не появляется вовсе — а `vite
      // preview`, которым его открывает Playwright, отдаёт ровно `dist/`.
      //
      // Пути относительные: Rollup разрешает их от КОРНЯ Vite (`apps/game`), а не от рабочего
      // каталога процесса, поэтому сборка одинакова и из корня воркспейса (`pnpm -F @antigen/game
      // build`), и из самого `apps/game`.
      input: {
        main: 'index.html',
        parity: 'parity.html',
      },
    },
    // Четыре файла контента приезжают в страницу через `?url` + `fetch` (`src/main.ts`), и умолчание
    // `assetsInlineLimit` = 4096 разнесло бы их по двум механизмам: `towers.json` и `genes.json`
    // остались бы файлами в `dist/assets/`, а `biomes.json` и `tuning.json` уехали бы в бандл
    // строками `data:application/json;base64,…`. Граница переезжала бы сама по мере роста файлов, и
    // сборка перестала бы совпадать с `dev`, где все четыре — обычные HTTP-запросы. Ноль оставляет
    // один механизм на все четыре; паритет сборки и `dev` открывает e2e T-0.5.8.
    assetsInlineLimit: 0,
  },
});
