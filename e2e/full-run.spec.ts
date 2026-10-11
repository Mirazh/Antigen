/**
 * T-0.6.6 · полный забег в WebKit: круг `build → wave → report → эволюция в фоне → build`.
 *
 * Критерий дня 6 плана — «Полный забег без вылетов; фоновая эволюция не роняет FPS ниже 60».
 * «Полный» читается по D259: забег доигрывается до КОНЕЧНОГО состояния автомата (`victory` или
 * `defeat`) без вылетов, а не обязательно до пятнадцатой волны — дохода между волнами в фазе 0 нет,
 * и поражение приходит раньше победы.
 *
 * **Почему одного «забег доигрался, консоль пуста» не хватает.** Такой критерий проходит насквозь
 * сборка, в которой нет ни Worker, ни эволюции, ни представления: страница, зовущая `simulateWave`
 * на каждую волну, дойдёт до конечного состояния ничуть не хуже. Это ровно та дыра, которую день 5
 * нашёл у себя и закрыл следами, которых подменённый путь произвести не может. Поэтому спек сверяет
 * независимые свидетельства:
 *
 *   1. `page.workers()` содержит два воркера с адресом `core.worker` — единственное доказательство,
 *      что Worker вообще создан; `worker.on('close')` ловит его смерть;
 *   2. `run.mode` равен `worker` — уход в fallback (T-0.6.3) доигрывает забег неотличимо;
 *   3. завершённых поколений столько же, сколько волн, за которыми шёл `report`, — эволюция
 *      действительно считала, а не пропускалась;
 *   4. счётчик кадров окна эволюции ненулевой — `markEvolving` работает, и сводка меряет то самое
 *      окно (§17.8); до первой волны сводка при этом ПУСТА: забег начинается фазой `build`, и окно
 *      там закрыто, — то есть сверяются две величины, а не одна сама с собой;
 *   5. представление волну действительно рисовало: на слое `creatures` стояли виды патогенов
 *      (`run.render.peakViews`). Число рождается только на пути «журнал → `Playback` → сцена», и
 *      забег, до которого журнал доехал пустым, доигрывается до конца ничуть не хуже — но с нулём
 *      здесь;
 *   6. расстановка действительно построена: действия фикстуры сняли с остатка АТФ ровно свою цену
 *      (полоса `[data-hud="atp"]` §14.2), а повторное действие на занятую клетку отвергнуто. Без
 *      этого «полный забег» мог бы играться на ПУСТОМ поле — хук, всегда отвечающий «принято»,
 *      спек бы не отличил.
 *
 * **Ждать по стенным часам нельзя.** D109: просадка кадра растягивает волну, и таймаут поймал бы
 * исправную сборку. Спек ждёт по наблюдаемому состоянию — полю `run` хука `window.__antigen`, — а
 * сами волны заказывает сам, ХУКОМ, а не кнопкой «Готов». Кнопка на странице есть и работает — ею
 * забег и играет человек, — но спек нажимает не её: фикстура ведёт забег тем же каналом, которым
 * применяет действия строительства, и второй путь входа сделал бы прогон зависимым от раскладки
 * HUD. Проводку самой кнопки держит юнит-тест точки входа («нажатие «Готов» в HUD доходит до
 * забега»), и держит он её целиком — от узла до перехода автомата.
 *
 * **Порог кадров здесь не проверяется числом.** Умолчание параллельности Playwright — несколько
 * воркеров на машине, и абсолютный FPS в таком прогоне не меряется вовсе. Спек пишет сводку в
 * `reports/` (каталога в свежем клоне нет, его создаёт сам спек) и падает только на вылетах — то же
 * умолчание, что у относительного порога `bench` дня 2.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

import type { BuildAction } from '@antigen/core';

import { loadContentFromDisk } from '../packages/sim-cli/src/content';

/**
 * Страница забега с фиксированным сидом: `?seed=<8 hex>` (умолчание дня 6, форма челленджа §12.6).
 *
 * Сид фиксирован, потому что забег обязан быть повторяемым: на случайном сиде красный прогон нельзя
 * ни воспроизвести, ни отличить от невезения. Значение — пример записи сида §14.2.
 */
const RUN_SEED_HEX = '3A7F19C2';
const GAME_PAGE = `/?seed=${RUN_SEED_HEX}`;

/** Часть адреса скрипта Worker-а: Vite собирает его в `assets/core.worker-<hash>.js`. */
const WORKER_URL_MARK = 'core.worker';

/** Воркеров ядра ровно два: `evo` и `sim` (§17.7, `createWorkers`). */
const CORE_WORKERS = 2;

/**
 * Потолок теста. Умолчание Playwright — 30 с, а полный забег идёт минуты: волну ведёт КАДР тикера
 * Pixi (§17.8), то есть она занимает столько же, сколько у игрока, — §4.2 отводит ей 45–90 с при
 * потолке `waveCapTicks`. Без явного подъёма критерий красный на исправной сборке («Грабли»
 * карточки).
 *
 * **Полчаса, а не четверть часа, и число измерено, а не выбрано.** На машине разработчика забег
 * занимает 9,9–10,0 мин, и прежние пятнадцать минут выглядели двукратным запасом. На раннере CI
 * запаса не оказалось вовсе: два прогона подряд уткнулись ровно в 15,0 мин, не дойдя до конечного
 * состояния, — забег идёт по КАДРАМ, а headless-WebKit на общем раннере выдаёт их заметно реже
 * шестидесяти в секунду (там же измерены 80 медленных кадров из 144). Потолок теста — это «сколько
 * ждать, прежде чем признать забег повисшим», и на самой медленной среде, где он исполняется, он
 * обязан быть больше законного прогона, а не больше удобного.
 *
 * С полем «Препарата» (D281) кадр стал тяжелее, и на ×1 раннер CI в полчаса уже не укладывался;
 * забег теперь идёт на ×3 (ниже, у кнопки скорости) — на машине разработчика 3,2 мин, с тем же
 * исходом, что на ×1: поражение на волне 12, поколений 11.
 *
 * С погружённой композицией (D322) кадр закрашивает всё окно, и на раннере CI тот же забег шёл уже
 * 24,6 мин против 13,1: запас до получаса — меньше пятой части, потолок поднят до 45 мин.
 */
const RUN_TIMEOUT_MS = 45 * 60 * 1000;

/**
 * Потолок ожидания одного перехода автомата — волны, отчёта или входа в `build`.
 *
 * Не «сколько идёт волна» (это стенные часы, D109), а «сколько ждать, прежде чем признать забег
 * повисшим»: число заведомо больше любой законной паузы, включая дедлайн отчёта 5 с.
 */
const PHASE_TIMEOUT_MS = 120 * 1000;

/** Конечные состояния забега (§4.4, D259). */
const TERMINAL: readonly string[] = ['victory', 'defeat'];

/**
 * Сценарий действий забега — `fixtures/runs/bloodstream-run.json`.
 *
 * Массив по волнам: `wave` — номер волны, в чьей фазе `build` эти действия применяются, `actions` —
 * действия §17.5 в порядке применения. Волна, которой в фикстуре нет, играется без построек: дохода
 * между волнами в фазе 0 не бывает (D259), и стартовый капитал можно потратить только в первой фазе.
 *
 * Фикстура подобрана вручную и правилом игры не является: бот-строитель `dense` заменит её на дне 8
 * (T-0.8.5), а если правка баланса того же дня перестанет её вмещать — чинит T-0.8.7, а не этот спек.
 * Так и вышло с темпом выпуска D332: при группах через 100 тиков прежние три башни (тучная клетка и два
 * макрофага) не пускали к ядру никого, а свидетельству 7 нужна утечка в первой волне. Оставлена одна
 * тучная клетка.
 */
interface FixtureWave {
  wave: number;
  actions: BuildAction[];
}

/** Снимок забега из `window.__antigen.run` — то, по чему спек ждёт и что он сверяет. */
interface RunView {
  /** Номер идущей волны (§14.2). */
  wave: number;
  /** Состояние автомата (§4.4). */
  state: string;
  /** Идёт ли фоновая эволюция (флаг §4.4, не состояние). */
  evolving: boolean;
  /** Завершённых поколений конвейера (§8.2). */
  generations: number;
  /** Промахов дедлайна эволюции за забег (§8.12): на столько законно отстаёт счёт поколений. */
  missedDeadlines: number;
  /** Чем считается ядро: `worker` или `fallback` (T-0.6.3). */
  mode: string;
  /** Сообщения `error` протокола §17.7, которые страница видела за забег. */
  errors: string[];
  /** Наибольшее число видов патогенов на слое `creatures` за забег — след представления. */
  peakViews: number;
  /** Наименьшее HP ядра, показанное HUD за забег: живое число существует только в разгар волны. */
  minCoreHp: number;
}

/** Сводка счётчика кадров окна эволюции (T-0.6.6, §17.8). */
interface FrameView {
  frames: number;
  worstMs: number;
  slowFrames: number;
}

/**
 * Хук страницы — вторая копия формы `AntigenHook` (`apps/game/src/e2e/parity.ts`).
 *
 * Копия, а не импорт: объявление живёт в модуле, который тянет Pixi и DOM, а спек исполняется в
 * Node (корневой `tsconfig.json` пускает из `apps/game` один DOM-свободный `parity-case.ts`).
 * Разъехаться незаметно копии не могут: поле, потерянное здесь, роняет прогон обращением к
 * `undefined`.
 */
interface HookGlobal {
  __antigen?: {
    frameStats?: FrameView;
    run?: Omit<RunView, 'peakViews'> & {
      render: { peakViews: number; minCoreHp: number };
      build(action: BuildAction): string | null;
      ready(): Promise<void>;
    };
  };
}

/**
 * Остаток АТФ с полосы HUD (§14.2) числом.
 *
 * Читается со СТРАНИЦЫ, а не из хука: постройку доказывает то, что видит игрок. Подпись и разделитель
 * разрядов (§14.6 печатает их по языку) отбрасываются — остаются цифры записи.
 *
 * @param page страница забега
 */
async function hudAtp(page: Page): Promise<number> {
  const text = (await page.locator('[data-hud="atp"]').textContent()) ?? '';
  const digits = text.replace(/\D/gu, '');
  expect(digits, 'на полосе АТФ HUD есть число').not.toBe('');
  return Number(digits);
}

/**
 * Цена списка действий по контенту: сумма цен построек (§18.5 — числа берутся из ручек).
 *
 * @param actions действия фикстуры одной волны
 * @param towers ветка `towers` индекса контента
 */
function priceOf(actions: BuildAction[], towers: Record<string, { cost: number }>): number {
  return actions.reduce((sum, action) => (action.type === 'build' ? sum + towers[action.tower].cost : sum), 0);
}

/** Действия фикстуры для волны с этим номером; пустой список — волна играется как есть. */
function actionsFor(fixture: FixtureWave[], wave: number): BuildAction[] {
  return fixture.find((entry) => entry.wave === wave)?.actions ?? [];
}

/** Прочитать сценарий забега с диска: `page.evaluate` получает его аргументом, а не импортом. */
function readFixture(): FixtureWave[] {
  const path = fileURLToPath(new URL('../fixtures/runs/bloodstream-run.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8')) as FixtureWave[];
}

test('Полный забег доигрывается до конечного состояния без вылетов', async ({ page }) => {
  test.setTimeout(RUN_TIMEOUT_MS);

  // Числа забега берутся из ручек, а не выписываются здесь: `run.waves` — то же число, по которому
  // забег решает, что волна была последней (§18.5). Оттуда же цены башен — ими сверяется постройка.
  const content = loadContentFromDisk();
  const waves = content.tuning.run.waves;
  const coreHpMax = content.tuning.run.coreHp;
  const fixture = readFixture();
  // Фикстура обязана что-то строить: пустой сценарий сделал бы свидетельство постройки немым.
  expect(priceOf(actionsFor(fixture, 1), content.towers), 'фикстура тратит капитал на первой волне').toBeGreaterThan(0);

  // Слушатели ставятся ДО перехода: воркеры создаются на загрузке страницы, и подписка после
  // `goto` пропустила бы и их появление, и раннюю ошибку.
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  const pageErrors: string[] = [];
  page.on('pageerror', (failure) => pageErrors.push(failure.message));
  const deadWorkers: string[] = [];
  page.on('worker', (worker) => {
    worker.on('close', () => deadWorkers.push(worker.url()));
  });

  const response = await page.goto(GAME_PAGE);
  // Страница опознаётся ДО ожидания хука: `vite preview` отдаёт на ненайденный путь запасной
  // `index.html` со статусом 200, и без метки страницы подмена читалась бы таймаутом ожидания.
  expect(response?.ok(), 'сервер ответил на запрос страницы игры').toBe(true);
  expect(await page.getAttribute('body', 'data-antigen-page'), 'отдана страница игры').toBe('game');

  await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.run !== undefined, undefined, {
    timeout: PHASE_TIMEOUT_MS,
  });

  /** Снимок забега со страницы. Отдельной функцией: спек спрашивает его на каждом шаге цикла. */
  const runView = async (): Promise<RunView> =>
    page.evaluate(() => {
      const run = (globalThis as HookGlobal).__antigen?.run;
      if (run === undefined) throw new Error('на странице игры нет window.__antigen.run');
      return {
        wave: run.wave,
        state: run.state,
        evolving: run.evolving,
        generations: run.generations,
        missedDeadlines: run.missedDeadlines,
        mode: run.mode,
        errors: run.errors,
        peakViews: run.render.peakViews,
        minCoreHp: run.render.minCoreHp,
      };
    });

  /** Сводка счётчика кадров со страницы. Спрашивается дважды: до первой волны и после забега. */
  const frameView = async (): Promise<FrameView> =>
    page.evaluate(() => {
      const stats = (globalThis as HookGlobal).__antigen?.frameStats;
      if (stats === undefined) throw new Error('на странице игры нет window.__antigen.frameStats');
      return { frames: stats.frames, worstMs: stats.worstMs, slowFrames: stats.slowFrames };
    });

  // Свидетельство 1: Worker действительно создан, и их два (§17.7). Ждать приходится: воркеры
  // заводит `createCoreClients()` по ходу загрузки контента.
  await expect
    .poll(() => page.workers().filter((worker) => worker.url().includes(WORKER_URL_MARK)).length, {
      message: 'воркеров ядра с адресом core.worker на странице',
      timeout: PHASE_TIMEOUT_MS,
    })
    .toBe(CORE_WORKERS);

  // Свидетельство 2: забег идёт настоящим Worker-ом, а не срезами главного потока. Уход в fallback
  // доигрывает забег неотличимо, и без этой строки спек не заметил бы, что Worker не собрался.
  const started = await runView();
  expect(started.mode, 'забег считает ядро в Worker, а не срезами fallback').toBe('worker');
  expect(started.state, 'забег начинается фазой строительства').toBe('build');
  expect(started.wave, 'забег начинается с первой волны').toBe(1);
  // Сид пришёл из адреса, а не выбран случайно: HUD печатает его восемью знаками (§12.6, §14.2).
  await expect(page.locator('[data-hud="seed"]'), 'HUD печатает сид из адреса').toContainText(RUN_SEED_HEX);

  // Первая половина свидетельства 4: до первой волны окно замера закрыто. Сводка, посчитавшая хоть
  // один кадр здесь, меряет не фоновую эволюцию — например, её дополнение или весь забег целиком.
  expect((await frameView()).frames, 'кадров в сводке до первого отчёта').toBe(0);

  // Забег идёт на ×3 — той же кнопкой HUD, которой скорость ставит игрок (×3 с первой волны — D292).
  // Исход от скорости не зависит: тики фиксированы, ×N — это N тиков одним `stepWave`, и волна
  // останавливается на своём конце и внутри пачки (D267). Меняется число КАДРОВ на волну — втрое
  // меньше. На ×1 раннер CI не уложился в `RUN_TIMEOUT_MS` на поле «Препарата» (D281): забег идёт по
  // кадрам, а headless-WebKit раннера отдаёт их реже одного шага волны за кадр, и уже эталонное поле
  // дня 6 шло там 27,6 мин из 30.
  // Экран загрузки (D323) закрывает интерфейс, пока считается ткань «Препарата».
  await expect(page.locator('[data-screen="loading"]'), 'экран загрузки ушёл').toHaveCount(0, { timeout: 60_000 });
  await page.locator('[data-hud="speed-3"]').click();
  await expect(page.locator('[data-hud="speed-3"]'), 'забег идёт на ×3').toHaveAttribute('aria-pressed', 'true');

  // Круг забега: действия фикстуры → «Готов» → волна целиком → отчёт с эволюцией в фоне → `build`
  // следующей волны. Шагов не больше, чем волн: лишний означал бы, что автомат не дошёл до конца.
  let played = 0;
  for (let step = 0; step < waves; step++) {
    const before = await runView();
    if (TERMINAL.includes(before.state)) break;
    expect(before.state, `забег ждёт «Готов» в фазе build, волна ${before.wave}`).toBe('build');

    /** Применить действие фазы строительства тем же хуком, которым его применяет сценарий. */
    const build = async (a: BuildAction): Promise<string | null> =>
      page.evaluate((action: BuildAction) => {
        const run = (globalThis as HookGlobal).__antigen?.run;
        if (run === undefined) throw new Error('на странице игры нет window.__antigen.run');
        return run.build(action);
      }, a);

    const planned = actionsFor(fixture, before.wave);
    const atpBefore = await hudAtp(page);
    for (const action of planned) {
      expect(await build(action), `действие фикстуры волны ${before.wave} принято расстановкой`).toBeNull();
    }

    // Свидетельство 6: постройка ИЗМЕНИЛА расстановку, а не просто вернула `null`. Величины две и
    // они независимы: цена по контенту — с одной стороны, остаток АТФ на полосе HUD — с другой.
    // Хук, молча не применяющий ни одного действия, оставил бы остаток прежним.
    expect(atpBefore - (await hudAtp(page)), `АТФ за постройки волны ${before.wave}`).toBe(
      priceOf(planned, content.towers),
    );

    // И обратная ветвь: клетка, только что занятая, второй башни не принимает (§5.2). Хук, всегда
    // отвечающий «принято», краснеет здесь, а отвергнутое действие остатка не трогает (D253).
    if (planned.length > 0) {
      const occupied = await hudAtp(page);
      expect(await build(planned[0]), 'повторное действие на занятую клетку отвергнуто ключом').not.toBeNull();
      expect(await hudAtp(page), 'отвергнутое действие остаток АТФ не трогает').toBe(occupied);
    }

    // Волна играется целиком тем же лок-степом, каким её играет игрок: промись «Готов» разрешается
    // концом волны, а не таймером.
    await page.evaluate(() => {
      const run = (globalThis as HookGlobal).__antigen?.run;
      if (run === undefined) throw new Error('на странице игры нет window.__antigen.run');
      return run.ready();
    });
    played++;

    // Свидетельство 5 снимается на ПЕРВОЙ же волне, а не в конце забега: волна, на которой
    // представление не завело ни одного вида, нарисована не была, и ждать ради этого ещё
    // одиннадцать волн незачем.
    //
    // Тем же снимком берётся и свидетельство 7 (D280): HP ядра, показанное игроку, за первую же
    // волну обязано ОПУСТИТЬСЯ ниже стартового. Спрашивать его после волны бесполезно —
    // `coreHpRestore` возвращает полное (D22), — поэтому страница копит минимум сама, как и число
    // видов. Сборка, в которой живое HP не доехало до HUD, оставляет здесь стартовое значение и
    // доигрывает забег как ни в чём не бывало: ровно то, что игрок описал как «ядро не бьётся».
    if (played === 1) {
      const afterFirst = await runView();
      expect(afterFirst.peakViews, 'видов патогенов на слое creatures за первую волну').toBeGreaterThan(0);
      expect(afterFirst.minCoreHp, 'HP ядра на экране падало по ходу первой волны').toBeLessThan(coreHpMax);
    }

    // Выход из отчёта — `evolved` или дедлайн (C2, §4.2): ждём по состоянию, а не по часам.
    await page.waitForFunction(
      () => {
        const run = (globalThis as HookGlobal).__antigen?.run;
        return run !== undefined && run.state !== 'wave' && run.state !== 'report';
      },
      undefined,
      { timeout: PHASE_TIMEOUT_MS },
    );
  }

  const final = await runView();
  const frames = await frameView();

  // Сводка кадров сохраняется ДО проверок: красный прогон интересен ею не меньше зелёного, а
  // каталога `reports/` в свежем клоне нет.
  const reportsDir = fileURLToPath(new URL('../reports/', import.meta.url));
  mkdirSync(reportsDir, { recursive: true });
  writeFileSync(
    `${reportsDir}full-run-frames.json`,
    `${JSON.stringify({ seed: RUN_SEED_HEX, state: final.state, wave: final.wave, generations: final.generations, missedDeadlines: final.missedDeadlines, mode: final.mode, errors: final.errors, peakViews: final.peakViews, frameStats: frames }, null, 2)}\n`,
  );

  // Забег дошёл до конца: `victory` или `defeat` — по D259 не обязательно до пятнадцатой волны.
  expect(TERMINAL, `забег дошёл до конечного состояния, волна ${final.wave} из ${waves}`).toContain(final.state);
  expect(final.wave, 'номер последней волны не вышел за длину забега').toBeLessThanOrEqual(waves);
  expect(played, 'сыграно волн за забег').toBeGreaterThan(0);

  // Свидетельство 3: эволюция считала, а не пропускалась. Отчёт шёл за каждой волной, кроме той,
  // что сняла последние HP ядра: из `wave` выходят ровно два перехода — `waveEnded` в `report` и
  // `coreDown` в `defeat` (§4.4). Число сыграных волн спек ведёт сам, поэтому сверяются две
  // независимые величины, а не поле само с собой.
  const reports = final.state === 'defeat' ? played - 1 : played;
  expect(reports, 'волн, за которыми шёл отчёт').toBeGreaterThan(0);
  // Точное равенство здесь — не «строже», а неверно: отчёт, отпущенный дедлайном (§8.12),
  // поколения НЕ применяет, оно приходит позже и уже в `build`, — и промах на ПОСЛЕДНЕМ отчёте
  // забега законно оставляет одно поколение недосчитанным. Собственный тест дня
  // (`run-machine.test.ts`, «последний отчёт, отпущенный дедлайном, тоже даёт victory») эту ветвь
  // объявляет законной. Сегодня она не стреляет только из-за запаса производительности: поколение
  // считается за ~319 мс при дедлайне 5000 мс, — то есть точное равенство держалось на запасе, а
  // не на правиле. Поэтому оно требуется там, где промахов не было, и ослабляется ровно на число
  // промахов там, где были: слабее «≥ reports − 1» и сильнее любого неравенства без числа.
  if (final.missedDeadlines === 0) {
    expect(final.generations, 'без промахов дедлайна — поколение за каждым отчётом').toBe(reports);
  } else {
    expect(final.generations, 'поколений и промахов вместе — не меньше числа отчётов').toBeGreaterThanOrEqual(
      reports - final.missedDeadlines,
    );
    expect(final.generations, 'поколений не больше, чем отчётов').toBeLessThanOrEqual(reports);
    expect(final.generations, 'эволюция считала').toBeGreaterThan(0);
  }

  // Свидетельство 7, вторая половина (D280): у проигранного забега живой канал обязан был показать
  // НОЛЬ. Модель и журнал — два независимых источника одного числа, и сходятся они только если
  // читатель журнала берёт то самое поле записи `LEAK`: сдвиг на слово даст не ноль, а чужое число.
  if (final.state === 'defeat') {
    expect(final.minCoreHp, 'поражение видно и живым числом HUD, а не только моделью').toBe(0);
  }

  // Свидетельство 4, вторая половина: окно замера открывалось и кадры в нём были. Вместе с нулём
  // до первой волны это две величины, а не одна: окно, открытое не там, краснеет одной из них.
  expect(frames.frames, 'кадров в окнах фоновой эволюции').toBeGreaterThan(0);
  expect(frames.worstMs, 'самый долгий кадр окна измерен').toBeGreaterThan(0);

  // Свидетельство 5: волну рисовало представление. Виды патогенов ложатся на слой `creatures`
  // только из журнала, разобранного `Playback`; забег, до которого журнал доехал пустым (или не
  // доехал вовсе), доигрывается до конечного состояния ничуть не хуже — но оставляет здесь ноль.
  expect(final.peakViews, 'видов патогенов на слое creatures в разгар волны').toBeGreaterThan(0);

  // И ни одного вылета: ни у страницы, ни ВНУТРИ воркеров — оттуда ошибка приходит сообщением
  // `error` (§17.7), которого «консоль пуста» не видит вовсе.
  expect(final.errors, 'сообщений error протокола §17.7 за забег').toEqual([]);
  expect(deadWorkers, 'ни один Worker ядра не умер за забег').toEqual([]);
  expect(page.workers().filter((worker) => worker.url().includes(WORKER_URL_MARK)).length, 'воркеры живы').toBe(
    CORE_WORKERS,
  );
  expect(pageErrors, 'непойманных ошибок страницы').toEqual([]);
  expect(consoleErrors, 'ошибок в консоли страницы').toEqual([]);
});
