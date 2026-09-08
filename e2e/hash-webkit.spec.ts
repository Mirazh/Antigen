/**
 * T-0.1.8 · паритет хэша Node ↔ WebKit.
 *
 * GDD §17.9, строка «Детерминизм», фаза 0 (день 1) требует ровно этого: «Node (V8) и WebKit
 * (Playwright, ⚠ допущение) дают одинаковый `hash64lite`». Это ответ на риск R11 канона C15
 * («недетерминизм между платформами/версиями», ранний сигнал — «несовпадение хэшей реплеев в CI»):
 * ядро целочисленно именно затем, чтобы V8 и JSC считали один и тот же хэш, и проверить это
 * дешевле всего сейчас, пока ядро состоит из ГСЧ и хэша.
 *
 * Chromium заменой не годится: там тот же V8, что и в Node, — сверка прошла бы, ничего не проверив.
 * Единственный проект конфига — `webkit` (JavaScriptCore), см. `playwright.config.ts`.
 *
 * Эталон не коммитится и в файле не лежит: обе стороны считают его в одном прогоне на одном сиде.
 * Золотые фикстуры появляются только на дне 10 (T-0.10.3), и подменять их прошитым сюда числом
 * нельзя — прошитое число превратило бы сверку двух движков в сверку одного движка с константой,
 * которую кто-то однажды перезапишет вместе с кодом.
 *
 * Как ядро попадает в браузер. Бандлера в фазе 0 ещё нет: Vite приходит с `apps/game` на дне 5,
 * `tsx` — с `sim-cli` на дне 2 (таблица «Умолчания по инструментам»), и тащить любой из них в день
 * 1 ради одного теста незачем. Поэтому источник модулей поднимается здесь же, из закреплённого
 * `typescript@5.7.3`: перехватчик `page.route` отдаёт браузеру каждый файл `packages/core/src`,
 * пропущенный через `ts.transpileModule`, а граф импортов обходит сам загрузчик модулей WebKit —
 * ровно тот же граф, что видит Node. Ни одной строки ядра тест не переписывает: и Node, и браузер
 * исполняют один и тот же исходник.
 *
 * Входят в ядро обе стороны одинаково — через единственную публичную бочку `packages/core/src/index.ts`
 * (§17.1): браузер грузит её по `/core/index.ts`, Node импортирует её же по имени пакета `@antigen/core`
 * (таблица «Умолчания по инструментам», строка «Имена пакетов и модульная система»; связывание — через
 * `paths` в `tsconfig.base.json`). Вход через внутренние модули ядра сделал бы сверку сверкой разных
 * поверхностей и задал бы дню 2 и дню 5 неверный прецедент: это первый внешний потребитель ядра.
 */

import { expect, test } from '@playwright/test';
import ts from 'typescript';

import { hash64lite, loadBiome, runDeterminismProbe, type BiomeJson } from '@antigen/core';

/** Та же бочка §17.1, что грузит браузер, и тот же спецификатор. Импорт только типа. */
type CoreModule = typeof import('@antigen/core');

/**
 * Происхождение страницы. Домена не существует и существовать не должно: все запросы отсюда
 * перехватываются `page.route` и в сеть не уходят. Origin нужен лишь затем, чтобы у страницы был
 * не-`null` origin и загрузчик модулей WebKit согласился разрешать относительные импорты ядра.
 */
const ORIGIN = 'http://antigen.local';

/** Префикс, под которым браузеру отдаётся `packages/core/src`. */
const CORE_PREFIX = '/core/';

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в `determinism.test.ts` и `rng.test.ts`. */
const MASTER = 305419896;

/** Длина пробы из критерия приёмки дня 1 (ANTIGEN_PLAN.md §2, строка T-0.1). */
const PROBE_TICKS = 1000;

/**
 * Сиды сверки. Один сид доказал бы только совпадение одного вектора; соседний ловит разницу в
 * размазывании сида (`splitmix32`, D157), далёкие — разницу в самом `Sfc32` и в FNV-1a.
 */
const SEEDS = [MASTER, MASTER + 1, 1, 2147483647, -2147483648];

/**
 * Слова для прямой сверки `hash64lite` — без ГСЧ, на голом FNV-1a (§17.4). Границы Int32 стоят
 * здесь намеренно: `Math.imul` и `>>> 0` на них расходятся первыми, если движок считает иначе.
 */
const HASH_WORDS = [0, 1, -1, 2147483647, -2147483648, 305419896, 2166136261 | 0, 16777619];

/** Ключ единственного биома фазы 0 (D37: внешние id — с префиксом пространства). */
const BLOODSTREAM = 'biome:bloodstream';

/** Каталог файла по его пути. `ts.sys` нормализует разделители в `/` на всех платформах. */
function dirNameOf(fileName: string | undefined): string {
  if (fileName === undefined) throw new Error('Playwright не сообщил путь конфига: корень репозитория не найти');
  const normalized = ts.sys.resolvePath(fileName);
  const cut = normalized.lastIndexOf('/');
  if (cut === -1) throw new Error(`не разобрать путь конфига: ${normalized}`);
  return normalized.slice(0, cut);
}

/** Читает файл. `ts.sys` вместо `node:fs` — чтобы e2e не тянул типы Node ради двух строк. */
function readFileOrThrow(fileName: string): string {
  const text = ts.sys.readFile(fileName);
  if (text === undefined) throw new Error(`не найден файл: ${fileName}`);
  return text;
}

/**
 * Разрешение спецификатора модуля так же, как его разрешает сборщик: точное имя, затем `.ts`,
 * затем `index.ts` в каталоге. Ядро пишет импорты без расширений (`moduleResolution: bundler`,
 * таблица «Умолчания по инструментам»), поэтому браузер просит `/core/hash/fnv` — файл на диске
 * называется `fnv.ts`, и это единственное место, где разница лечится.
 */
function resolveCoreFile(coreRoot: string, specifier: string): string | undefined {
  const base = coreRoot + '/' + specifier;
  for (const candidate of [base, base + '.ts', base + '/index.ts']) {
    if (ts.sys.fileExists(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Транспиляция одного файла ядра в ES-модуль для браузера. Типы стираются, всё остальное остаётся
 * как в исходнике: цель ES2022 и модули ESNext — те же, что в `tsconfig.base.json`, чтобы браузер
 * исполнял ту же форму кода, какую исполняет Node.
 */
function transpileCoreFile(fileName: string, source: string): string {
  return ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
      verbatimModuleSyntax: true,
    },
  }).outputText;
}

/** Путь запроса без origin, строки запроса и якоря. */
function requestPath(url: string): string {
  const withoutOrigin = url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url;
  const cut = withoutOrigin.search(/[?#]/);
  return cut === -1 ? withoutOrigin : withoutOrigin.slice(0, cut);
}

test('Node и WebKit дают одинаковый hash64lite', async ({ page }, testInfo) => {
  // Корень репозитория — каталог `playwright.config.ts`, а не текущий каталог процесса: критерий
  // запускают и из корня, и из IDE. `rootDir` для этого не годится — он равен `testDir`, то есть
  // `e2e`, поэтому берётся путь самого файла конфига.
  const repoRoot = dirNameOf(testInfo.config.configFile);
  const coreRoot = repoRoot + '/packages/core/src';
  const biomesText = readFileOrThrow(repoRoot + '/packages/content/data/biomes.json');
  const biomesJson = JSON.parse(biomesText) as Record<string, BiomeJson>;

  const bloodstreamJson = biomesJson[BLOODSTREAM];
  if (bloodstreamJson === undefined) throw new Error(`в biomes.json нет записи ${BLOODSTREAM}`);

  // Сторона Node (V8): та же бочка ядра, тот же биом, те же сиды — импортом по имени пакета.
  const nodeBiome = loadBiome(bloodstreamJson);
  const nodeProbe = SEEDS.map((seed) => runDeterminismProbe(nodeBiome, seed, PROBE_TICKS));
  const nodeWords = hash64lite(Int32Array.from(HASH_WORDS));

  // Источник модулей для браузера. В сеть не уходит ни один запрос: всё, что не найдено на диске,
  // отдаётся как 404, и тест падает на понятном сообщении вместо таймаута загрузки.
  await page.route(ORIGIN + '/**', async (route) => {
    const path = requestPath(route.request().url());

    if (path === '/' || path === '') {
      await route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><meta charset="utf-8"><title>antigen core parity</title>',
      });
      return;
    }

    if (path.startsWith(CORE_PREFIX)) {
      const fileName = resolveCoreFile(coreRoot, path.slice(CORE_PREFIX.length));
      if (fileName !== undefined) {
        await route.fulfill({
          contentType: 'text/javascript; charset=utf-8',
          body: transpileCoreFile(fileName, readFileOrThrow(fileName)),
        });
        return;
      }
    }

    await route.fulfill({ status: 404, contentType: 'text/plain; charset=utf-8', body: `нет модуля: ${path}` });
  });

  await page.goto(ORIGIN + '/');

  // Сторона WebKit (JavaScriptCore): тот же исходник, тот же биом, те же сиды.
  //
  // Текст `biomes.json` уезжает аргументом, а не забирается из страницы через `fetch`: разбирает
  // его всё равно браузер, тем же `JSON.parse`, а зависимости от DOM-библиотеки в e2e не заводится
  // — и `pnpm typecheck` остаётся одним проходом `tsc` по одному корневому проекту (T-0.1.1).
  const browser = await page.evaluate(
    async (args) => {
      const core = (await import(args.coreUrl)) as CoreModule;
      const biomes = JSON.parse(args.biomesText) as Record<string, BiomeJson>;

      const biomeJson = biomes[args.biomeId];
      if (biomeJson === undefined) throw new Error(`в biomes.json нет записи ${args.biomeId}`);

      const biome = core.loadBiome(biomeJson);
      return {
        probe: args.seeds.map((seed) => core.runDeterminismProbe(biome, seed, args.ticks)),
        words: core.hash64lite(Int32Array.from(args.words)),
      };
    },
    {
      coreUrl: ORIGIN + CORE_PREFIX + 'index.ts',
      biomesText,
      biomeId: BLOODSTREAM,
      seeds: SEEDS,
      ticks: PROBE_TICKS,
      words: HASH_WORDS,
    },
  );

  // Форма ответа проверяется до сравнения: пустая строка с обеих сторон совпала бы «успешно».
  expect(browser.words).toMatch(/^[0-9a-f]{16}$/);
  for (const value of browser.probe) expect(value).toMatch(/^[0-9a-f]{16}$/);

  // Собственно паритет: 64-lite на голом FNV-1a и проба на 1 000 шагов на каждом из сидов.
  expect(browser.words).toBe(nodeWords);
  expect(browser.probe).toEqual(nodeProbe);

  // И страховка от вырождения сверки: если бы обе стороны отдавали одну константу на любой сид,
  // равенство выше держалось бы, а детерминизм не проверялся бы вовсе.
  expect(new Set(browser.probe).size).toBe(SEEDS.length);
});
