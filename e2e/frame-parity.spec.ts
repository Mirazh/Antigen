/**
 * T-0.5.8 · сверка «кадр в кадр»: одна и та же волна в раннере (Node) и в представлении (WebKit).
 *
 * Критерий дня 5 плана — дословно: «Волна из раннера воспроизводится в представлении кадр в кадр
 * (сравнение хэшей)». D129 уточняет, ЧТО сравнивается: `hashWaveEnd` обеих сторон **и побайтовое
 * равенство потока `events`». Одного хэша мало — он покрывает состояние волны, но не порядок
 * записей в журнале, а представление живёт именно журналом: расхождение порядка оставило бы хэш
 * зелёным и развело бы картинку молча (H17).
 *
 * Почему WebKit, а не Chromium: в Chromium тот же V8, что и в Node, и сверка ничего не показывает
 * (§17.9, ответ на риск R11 канона C15). Единственный проект конфига — `webkit`.
 *
 * Стороны сверки считают РАЗНЫМ кодом, и это не недосмотр:
 *
 *   * Node зовёт `simulateWave` — раннер §8.17, он же отдаёт подрезанный журнал;
 *   * WebKit крутит `createWaveLoop` + `runWaveToEnd` — тот же лок-степ, которым идёт игра, с
 *     настоящим `Playback` на живом Pixi. Кадр ему подаёт не тикер, а сама оснастка: игру ведёт
 *     кадр приложения (§17.8, T-0.6.6), а сверка не должна зависеть ни от частоты кадров, ни от их
 *     длины (D109).
 *
 * `createWaveLoop` на стороне Node не годится (он требует `Playback`, а тот — живой Pixi), и
 * сверка «раннер против раннера» не проверяла бы ничего: расходятся именно эти два пути.
 *
 * **Чем доказано, что браузер крутил именно представление.** Равенства хэша и журнала для этого не
 * хватает: ядро в браузере считает одно и то же, каким бы кодом его там ни звали, поэтому страница,
 * подменившая всю связку одним `simulateWave`, прошла бы такую сверку насквозь — доказав ровно то,
 * что доказывает спек дня 1 (`hash-webkit.spec.ts`), и ни слова про критерий дня 5. Поэтому хук
 * отдаёт `render` — следы пути картинки (`ParityRenderTrace`): кадры лок-степа, тик `Playback` и
 * дети слоя `creatures` живой сцены Pixi. Раннер не производит ни одного из этих чисел, а спек
 * сверяет их не сами с собой, а с журналом эталона — видов заведено столько, сколько записей
 * `SPAWN`, снято столько, сколько `DEATH` и `LEAK`, кадров столько, сколько тиков.
 *
 * Вход у обеих сторон общий и собирается ОДНОЙ функцией — `buildParityCase` (`apps/game/src/e2e/
 * parity-case.ts`): расстановка, состав волны и сид. Модуль DOM не знает, поэтому его импортирует и
 * страница, и этот спек; вторая копия расстановки развела бы сверку на входе, а не на выходе.
 */

import { expect, test } from '@playwright/test';

import { EVENT_STRIDE, EventType, biomass, protoLayout, simulateWave, stream, wildTypeWave } from '@antigen/core';

import { buildParityCase } from '../apps/game/src/e2e/parity-case';
import { loadContentFromDisk } from '../packages/sim-cli/src/content';

/** Страница сверки: вторая точка входа сборки `apps/game` (`parity.html`). Адрес — `use.baseURL`. */
const PARITY_PAGE = '/parity.html';

/** Ширина 64-lite (§17.4, D107): 16 hex нижнего регистра, ведущие нули значимы. */
const HASH_64_LITE = /^[0-9a-f]{16}$/;

/**
 * Сид и номер волны сверки — вторая, намеренная копия констант `parity-case.ts`.
 *
 * Копия здесь и нужна: сверяются две стороны на ОБЩЕМ входе, поэтому любой его сдвиг сокращается в
 * сравнении и остаётся невидимым. Ожидание, выведенное из самого входа, такой сдвиг пропустит —
 * значит, ожидание выписывается отдельно.
 */
const PARITY_SEED = 0x12345678;
const PARITY_WAVE = 1;

/** Что отдаёт браузерный хук: `window.__antigen.parity.run()`. */
interface ParityRun {
  hashWaveEnd: string;
  ticks: number;
  eventsB64: string;
  render: ParityRenderTrace;
}

/**
 * Следы пути представления — вторая копия формы `ParityRenderTrace` (`apps/game/src/e2e/parity.ts`).
 *
 * Копия, а не импорт: тип живёт в модуле, который тянет Pixi и DOM, а этот спек исполняется в Node
 * (корневой `tsconfig.json` пускает из `apps/game` один DOM-свободный `parity-case.ts`). Разъехаться
 * незаметно две копии не могут: поле, потерянное здесь, роняет прогон обращением к `undefined`.
 */
interface ParityRenderTrace {
  frames: number;
  playbackTick: number;
  viewsAdded: number;
  viewsRemoved: number;
  liveViews: number;
  peakViews: number;
  stageLayers: number;
  creaturesDepth: number;
}

/** Глобал страницы с хуком — объявлен здесь, потому что DOM-библиотеки в корневом проекте нет. */
interface HookGlobal {
  __antigen?: { parity: { run(): Promise<ParityRun> } };
}

/**
 * Первое расходящееся слово двух журналов, либо −1.
 *
 * Индекс, а не булево: на расхождении сразу видно, в какой записи и в каком её поле оно случилось
 * (`index / EVENT_STRIDE` — номер записи, остаток — поле §17.5).
 */
function firstDiff(a: Int32Array, b: Int32Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}

/**
 * Сколько записей данного типа в журнале. Тип — второе слово записи (§17.5).
 *
 * Нужен не сверке, а проверке входа: журнал волны, в которой никто ни в кого не стрелял, сходится
 * с самим собой ничуть не хуже боевого.
 */
function countEvents(events: Int32Array, type: EventType): number {
  let n = 0;
  for (let i = 0; i < events.length; i += EVENT_STRIDE) if (events[i + 1] === type) n++;
  return n;
}

/** Разобрать base64 браузера обратно в журнал. Оба движка кладут Int32 little-endian. */
function decodeEvents(b64: string): Int32Array {
  const bytes = Buffer.from(b64, 'base64');
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return new Int32Array(copy);
}

test('Волна из раннера воспроизводится в представлении кадр в кадр (сравнение хэшей)', async ({ page }) => {
  // Сторона Node (V8): раннер §8.17 на том же входе, что уедет в браузер.
  const content = loadContentFromDisk();
  const { layout, spec, seed } = buildParityCase(content);

  // Вход сверки закрепляется здесь, до прогона. Он ОБЩИЙ у обеих сторон и потому сокращается в
  // сравнении: сдвинь волну, сид, биом или состав расстановки — сдвинутся обе стороны разом, и
  // сверка останется зелёной, сверяя не ту волну. Ни одна проверка ниже на вход не смотрит.
  expect(seed, 'сид сверки — сид примера реплея C13').toBe(PARITY_SEED);
  const firstBiomeId = Object.keys(content.biomes).sort()[0];
  expect(layout.biome, 'биом сверки — первый id по алфавиту').toBe(firstBiomeId);
  // Расстановка закрепляется ЦЕЛИКОМ, а не проекциями. Проекция по типам и клеткам слепа ко всему
  // остальному: чужой `priority` у невролитика, другой `hp`, лишний барьер в `barriers` — каждое из
  // этого меняет волну, и каждое сокращается в сравнении, потому что вход у сторон общий. Сдвиг
  // расстановки переживает и сторожей журнала ниже (`TOWER_SHOT > 0`, `DEATH > 0`), а `hashWaveEnd`
  // при нём совпадает с собой — журнал в хэш не входит (D188).
  //
  // Источник по контракту карточки один — `protoLayout` (T-0.2.6), закреплённый своими тестами
  // ядра. Расстановка, собранная `applyBuildAction` по его перечню, равна ему поле в поле: те же
  // `id` подряд с нуля, те же `priority`, `hp` и `invested` из данных типа, `biome` и пустые
  // `barriers` и `zones`. Поэтому сверяется вся расстановка, а не выборка из неё.
  const biome = content.biomes[firstBiomeId];
  expect(layout, 'расстановка сверки — ровно protoLayout').toEqual(protoLayout(content, biome));
  // Номер волны наблюдаем только через бюджет `biomass(tuning, wave)` и поток `compose`: поле
  // `spec.wave` для этого не годится вовсе — `wildTypeWave` ставит в него `FIRST_WAVE`, какой бы
  // номер ни ушёл в бюджет и в поток. Поэтому состав сверяется целиком с составом первой волны на
  // сиде сверки: это закрепляет и номер волны, и сид, и биом входа сразу.
  expect(spec, 'состав волны сверки — дикий тип первой волны §7.7').toEqual(
    wildTypeWave(
      content,
      content.biomes[firstBiomeId],
      biomass(content.tuning, PARITY_WAVE),
      stream(PARITY_SEED, 'compose', PARITY_WAVE),
    ),
  );

  const reference = simulateWave(content, layout, spec, seed);

  // Сторона WebKit (JavaScriptCore): лок-степ представления на живом Pixi.
  const response = await page.goto(PARITY_PAGE);
  // Страница опознаётся ДО ожидания хука. Несобранная `parity.html` — например, выпавшая точка входа
  // `rollupOptions.input` в `apps/game/vite.config.ts` — иначе диагностируется тридцатисекундным
  // таймаутом `waitForFunction` и читается в отчёте как «сервер не поднялся»: ровно та путаница, от
  // которой шапка задания `e2e` в `ci.yml` предостерегает отдельным абзацем.
  //
  // Кода ответа для этого НЕ хватает: `vite preview` отдаёт на ненайденный путь запасной
  // `index.html` со статусом 200 (SPA-fallback), то есть страницу игры вместо страницы сверки.
  // Поэтому проверяются оба признака: код ответа ловит сервер без fallback (404 или 500), метка
  // `data-antigen-page` — подмену страницы, и обе падают мгновенно и по делу.
  expect(response?.ok(), 'сервер ответил на запрос страницы сверки').toBe(true);
  expect(
    await page.getAttribute('body', 'data-antigen-page'),
    'отдана страница сверки, а не запасной index.html: parity.html не собрана',
  ).toBe('parity');
  await page.waitForFunction(() => (globalThis as HookGlobal).__antigen !== undefined);
  const browser = await page.evaluate(async () => {
    const hook = (globalThis as HookGlobal).__antigen;
    if (hook === undefined) throw new Error('на странице сверки нет window.__antigen');
    return hook.parity.run();
  });

  // Форма ответа проверяется до сравнения: две пустые строки совпали бы «успешно».
  expect(browser.hashWaveEnd).toMatch(HASH_64_LITE);
  expect(reference.hash).toMatch(HASH_64_LITE);
  expect(browser.ticks).toBeGreaterThan(0);

  const browserEvents = decodeEvents(browser.eventsB64);
  // Журнал непуст и подрезан по записям, а не по словам: пустая сверка зелена вхолостую.
  expect(reference.events.length).toBeGreaterThan(0);
  expect(reference.events.length % EVENT_STRIDE).toBe(0);
  expect(browserEvents.length % EVENT_STRIDE).toBe(0);
  // И журнал нетривиален по существу: боевая половина на месте. Без этих двух строк сверка зелена
  // на любой волне, где башни перестали стрелять, — вход-то у сторон общий, и вырождение
  // сокращается в сравнении.
  expect(countEvents(reference.events, EventType.TOWER_SHOT), 'записей TOWER_SHOT в эталоне').toBeGreaterThan(0);
  expect(countEvents(reference.events, EventType.DEATH), 'записей DEATH в эталоне').toBeGreaterThan(0);
  // Последняя запись обеих сторон — `WAVE_END` (D251): её пишет одна и та же функция ядра, и без
  // неё потоки расходились бы именно последней записью при совпавшем хэше.
  expect(browserEvents[browserEvents.length - EVENT_STRIDE + 1]).toBe(EventType.WAVE_END);
  expect(reference.events[reference.events.length - EVENT_STRIDE + 1]).toBe(EventType.WAVE_END);

  // Свидетельство представления: волну крутил путь картинки, а не раннер (см. шапку). Проверяется
  // ДО сравнения хэшей: если браузер волну не воспроизводил, сравнивать нечего — равенство хэша
  // тогда говорит про ядро, а не про критерий дня.
  const trace = browser.render;
  expect(trace, 'страница сверки отдала следы представления').toBeDefined();
  // Кадр лок-степа на каждый тик волны: `runWaveToEnd` шагает ровно по `MS_PER_TICK`, а `advance`
  // исполняет не больше одного тика за вызов (T-0.5.5, D109).
  expect(trace.frames, 'кадров лок-степа против тиков волны').toBe(reference.ticks);
  // Тик последней записи, которую разобрало воспроизведение. Эталон — ПРЕДПОСЛЕДНЯЯ запись журнала,
  // её первое слово (§17.5): последнюю, `WAVE_END`, кладёт `finish()` уже после конца волны, и в
  // `applyEvents` она не попадает вовсе (T-0.5.5).
  expect(trace.playbackTick, 'тик последней записи, разобранной Playback').toBe(
    reference.events[reference.events.length - 2 * EVENT_STRIDE],
  );
  // Виды патогенов на сцене против журнала: `Playback` кладёт корень вида в слой `creatures` на
  // каждой записи `SPAWN` и снимает его на `DEATH` и `LEAK` (T-0.5.4). Число приходит от самой
  // сцены Pixi (события контейнера), а не от воспроизведения, которое здесь и проверяется.
  expect(trace.viewsAdded, 'видов заведено против записей SPAWN').toBe(countEvents(reference.events, EventType.SPAWN));
  expect(trace.viewsRemoved, 'видов снято против записей DEATH и LEAK').toBe(
    countEvents(reference.events, EventType.DEATH) + countEvents(reference.events, EventType.LEAK),
  );
  expect(trace.liveViews, 'детей слоя creatures на конец волны').toBe(trace.viewsAdded - trace.viewsRemoved);
  expect(trace.peakViews, 'патогены действительно лежали в слое creatures').toBeGreaterThan(0);
  // И сама сцена собрана: пять контейнеров слоёв (`field`, `trails`, `creatures`, `effects`, `icons` —
  // §14.3, ART §4.3; `effects` добавлен для «Препарата», D290), существа третьим снизу. Числа выписаны
  // здесь, а не взяты из `FIELD_LAYERS`: `apps/game/src/render/app.ts` тянет `pixi.js`, а этот спек
  // исполняется в Node.
  expect(trace.stageLayers, 'контейнеров слоёв на сцене Pixi').toBe(5);
  expect(trace.creaturesDepth, 'слой creatures — третий снизу (ART §4.3)').toBe(2);

  // Собственно сверка: состояние волны — хэшем, журнал — побайтово (D129).
  expect(browser.hashWaveEnd).toBe(reference.hash);
  expect(browser.ticks).toBe(reference.ticks);
  expect(browserEvents.length, 'журналы одной длины').toBe(reference.events.length);
  expect(firstDiff(browserEvents, reference.events), 'первое расходящееся слово журнала').toBe(-1);
});
