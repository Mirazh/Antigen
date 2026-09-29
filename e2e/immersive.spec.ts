/**
 * Погружённая композиция «Препарата» (D322) в игре, в WebKit: ткань на всё окно, интерфейс —
 * листками на периферии, ввод за краем карты, подвод врага, прежняя композиция по `?comp=original`.
 *
 * Карта — из файла биома, а не со страницы: проверка сверяет интерфейс с тем, что считает ядро, а не с
 * тем, что знает раскладка.
 *
 * Что проверяется:
 * 1. ни один элемент интерфейса не лежит над проходимыми и строимыми клетками карты: в центре и у углов
 *    каждой такой клетки верхний элемент — канвас поля; окна — от 960×540 до 2560×1080, в том числе в
 *    упор по ширине;
 * 2. растр ткани закрывает окно целиком — по его прямоугольнику на странице, а не по пикселям углов:
 *    углы закрывают и пятна покоя под листками;
 * 3. за краем карты при размещении курсор «нельзя», клик — заметка «Плотная ткань…», в продолжении
 *    сосуда входа — «Сосуд…»; без размещения и слоя клик за краем карты заметки не даёт; над листками
 *    интерфейса клетка за краем карты не подсвечивается;
 * 4. подвод врага: на первом кадре тело за краем окна и позади места ядра, к концу подвода догоняет
 *    его; в окне 21:9, где сосуд за краем карты длиннее подвода, тело проявляется;
 * 5. состояния карточки угрозы видны и на листке: открытые подробности — полоса акцента;
 * 6. `?comp=original` — прежняя раскладка D288: поле в прямоугольнике, группа по центру окна;
 * 7. экран загрузки (D323): пока считается ткань, клетка делится под подписью `ui.loading`, клавиши
 *    игры не принимаются; с первым растром ткани экран уходит.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

const RU = JSON.parse(
  readFileSync(fileURLToPath(new URL('../packages/content/i18n/ru.json', import.meta.url)), 'utf8'),
) as Record<string, string>;

/** Карта `bloodstream` строками ASCII: `#` — плотная ткань, `+` — строма, `.` — сосуд, `S` — вход, `C` — ядро. */
const MAP = (
  JSON.parse(
    readFileSync(fileURLToPath(new URL('../packages/content/data/biomes.json', import.meta.url)), 'utf8'),
  ) as Record<string, { map: string[] }>
)['biome:bloodstream'].map;

/** Сид забега: тот же, что у проверок интерфейса. */
const SEED = '3A7F19C2';

/** Хук страницы — копия нужной части `AntigenHook` (`apps/game/src/e2e/parity.ts`). */
interface HookGlobal {
  __antigen?: {
    run?: {
      state: string;
      wave: number;
      build(action: { type: 'build'; tower: string; cell: number }): string | null;
      ready(): unknown;
    };
    ui?: {
      advance(frames: number, dtMs: number): Promise<void>;
      state(): { hoverOut: { x: number; y: number } | null; loading: boolean };
      field(): { x: number; y: number; s: number };
      towers(): { type: string }[];
      creatures(): { id: number; x: number; y: number }[];
      poses(): { id: number; px: number; py: number; sx: number; sy: number; lead: number; fade: number }[];
      worldStats(): {
        tissueK: number;
        tissueTarget: number;
        tissueRect: { x: number; y: number; w: number; h: number };
      } | null;
    };
  };
}

/** Композиция страницы — атрибут корня. Код, читающий DOM, передаётся строкой: спек проверяется без DOM. */
const COMP = 'document.documentElement.dataset.comp';

/** Кадр 1/60 с. */
const FRAME_MS = 1000 / 60;

/**
 * Открыть забег, дождаться строительства и растра ткани.
 *
 * @param page страница
 * @param extra добавка к адресу
 */
async function openRun(page: Page, extra = ''): Promise<void> {
  await page.goto(`/?seed=${SEED}${extra}`);
  await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.run?.state === 'build');
  await page.waitForFunction(
    () => {
      const st = (globalThis as HookGlobal).__antigen?.ui?.worldStats();
      return st !== null && st !== undefined && st.tissueK > 0 && st.tissueK >= st.tissueTarget;
    },
    undefined,
    { timeout: 60_000 },
  );
  await page.waitForTimeout(300);
}

/** Окна: 16:9, 21:9, малое и в упор по ширине. */
const WINDOWS = [
  [960, 540],
  [1024, 768],
  [1280, 720],
  [1440, 900],
  [1920, 1080],
  [2560, 1080],
] as const;

for (const [W, H] of WINDOWS) {
  test.describe(`окно ${W}×${H}`, () => {
    test.use({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

    test('листки интерфейса не лежат над проходимыми и строимыми клетками, ткань — до краёв окна', async ({ page }) => {
      test.setTimeout(90_000);
      await openRun(page);
      // Открыты подробности башни и оба слоя: так листков на экране больше всего.
      await page.locator('#panel .shop__item').nth(2).click();
      await page.keyboard.press('m');
      await page.keyboard.press('g');
      await page.waitForTimeout(200);
      expect(await page.evaluate<string>(COMP)).toBe('immersive');
      const f = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.field());
      if (f === undefined) throw new Error('нет хука поля');
      const cell = 32 * f.s;
      const points: { x: number; y: number; at: string }[] = [];
      MAP.forEach((row, r) =>
        [...row].forEach((ch, c) => {
          if (ch === '#') return;
          const x0 = f.x + c * cell;
          const y0 = f.y + r * cell;
          const inset = 3;
          for (const [dx, dy] of [
            [cell / 2, cell / 2],
            [inset, inset],
            [cell - inset, inset],
            [inset, cell - inset],
            [cell - inset, cell - inset],
          ])
            points.push({ x: x0 + dx, y: y0 + dy, at: `${ch} ${c},${r}` });
        }),
      );
      // Плавающее над полем — подписи слоёв, подпись башни, карточка врага, сообщения — не листки: оно
      // стоит над полем и в прежней композиции.
      const over = await page.evaluate<string[]>(`(() => {
        const bad = [];
        for (const p of ${JSON.stringify(points)}) {
          const e = document.elementFromPoint(p.x, p.y);
          if (e === null || e.id === 'field' || e.closest('.chips, .ttag, .ctip, .note') !== null) continue;
          bad.push(p.at + ': ' + e.tagName.toLowerCase() + '.' + e.className);
        }
        return bad;
      })()`);
      expect(points.length, 'точек проверено').toBeGreaterThan(1000);
      expect(over, 'элементы интерфейса над проходимыми и строимыми клетками').toEqual([]);

      const r = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.worldStats()?.tissueRect);
      if (r === undefined) throw new Error('нет растра ткани');
      expect(
        r.x <= 0.5 && r.y <= 0.5 && r.x + r.w >= W - 0.5 && r.y + r.h >= H - 0.5,
        `растр ткани ${JSON.stringify(r)} закрывает окно ${W}×${H}`,
      ).toBe(true);
    });
  });
}

test.describe('ввод за краем карты, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

  test('при размещении — курсор «нельзя» и заметка про плотную ткань или сосуд; без размещения — ничего', async ({
    page,
  }) => {
    await openRun(page);
    const f = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.field());
    if (f === undefined) throw new Error('нет хука поля');
    const cell = 32 * f.s;
    const lane = MAP.findIndex((row) => row.startsWith('S'));
    // Левее карты: в ряду входа — продолжение сосуда, рядом — плотная ткань; ниже карты — плотная ткань.
    const vessel = { x: f.x - cell * 0.4, y: f.y + (lane + 0.5) * cell };
    const wall = { x: f.x - cell * 0.4, y: f.y + (lane + 3.5) * cell };
    // ниже карты — в зазоре до нижней полосы: 8 px при клетке 35
    const below = { x: f.x + 6.5 * cell, y: f.y + 16.1 * cell };
    expect(vessel.x, 'левее карты видно продолжение сосуда').toBeGreaterThan(0);
    const note = page.locator('#toast [data-hud="note"]');
    const hoverOut = async (): Promise<unknown> =>
      page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.state().hoverOut ?? null);

    // Без размещения и слоя клик за краем карты ничего не объясняет.
    await page.mouse.click(wall.x, wall.y);
    await expect(note).toHaveCount(0);

    await page.keyboard.press('1');
    await page.mouse.move(wall.x, wall.y);
    expect(await page.evaluate<string>("document.querySelector('#field').style.cursor")).toBe('not-allowed');
    expect(await hoverOut(), 'клетка за краем карты под курсором').toEqual({ x: -1, y: lane + 3 });
    // Над листком верхней полосы — не ткань: клетка за листком не подсвечивается.
    const stat = await page.locator('.top > .stat').first().boundingBox();
    if (stat === null) throw new Error('нет листка АТФ');
    await page.mouse.move(stat.x + stat.width / 2, stat.y + stat.height / 2);
    expect(await hoverOut(), 'над листком интерфейса').toBeNull();

    await page.mouse.click(wall.x, wall.y);
    await expect(note).toHaveText(RU['ui.cell.wall']);
    await page.mouse.click(vessel.x, vessel.y);
    await expect(note).toHaveText(RU['ui.cell.vessel']);
    await page.mouse.click(below.x, below.y);
    await expect(note).toHaveText(RU['ui.cell.wall']);
    // Башня не встала: за краем карты строить нельзя.
    expect(await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.towers().length)).toBe(0);
  });

  test('`?comp=original` — прежняя раскладка D288: группа по центру, поле 20 px от края', async ({ page }) => {
    await openRun(page, '&comp=original');
    expect(await page.evaluate<string>(COMP)).toBe('original');
    const f = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.field());
    // Раскладка D288 на 1280×720: поле (20, 80), клетка 35 px (тест раскладки, `ui-state.test.ts`).
    expect(f).toEqual({ x: 20, y: 80, s: 1.09375 });
  });
});

/**
 * Волна без башен на ручном ходе кадров: для каждого тела — первый нарисованный кадр и все кадры
 * подвода.
 *
 * @param page страница
 * @param frames сколько кадров пройти
 */
async function leadIns(
  page: Page,
  frames: number,
): Promise<{ first: { x: number; fade: number; lead: number }[]; behind: number; ahead: number; ends: number }> {
  await page.evaluate(() => void (globalThis as HookGlobal).__antigen?.run?.ready());
  return page.evaluate(
    async ({ n, dt }) => {
      const ui = (globalThis as HookGlobal).__antigen?.ui;
      if (ui === undefined) throw new Error('нет хука');
      // Кадр появления тела мир ещё не рисовал: воспроизведение ставит вид после кадра мира, и в хуке
      // лежит место ядра. Первый нарисованный кадр — следующий.
      const seen = new Map<number, number>();
      const first: { x: number; fade: number; lead: number }[] = [];
      let behind = 0;
      let ahead = 0;
      let ends = 0;
      const was = new Map<number, number>();
      for (let k = 0; k < n; k++) {
        await ui.advance(1, dt);
        const at = new Map(ui.creatures().map((c) => [c.id, c.x]));
        for (const p of ui.poses()) {
          const n = (seen.get(p.id) ?? 0) + 1;
          seen.set(p.id, n);
          if (n === 2) first.push({ x: at.get(p.id) ?? NaN, fade: p.fade, lead: p.lead });
          // Вход слева: рисунок на подводе — левее места ядра. У самого конца подвода сдвиг меньше хода
          // тела вперёд-назад (до 2,2 px, D291), поэтому сравнивается сдвиг больше 3 px.
          if (p.lead > 3) {
            if (p.px < p.sx) behind++;
            else ahead++;
          } else if ((was.get(p.id) ?? 0) > 0) ends++;
          was.set(p.id, p.lead);
        }
      }
      return { first, behind, ahead, ends };
    },
    { n: frames, dt: FRAME_MS },
  );
}

test.describe('подвод врага ко входу, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

  test('тело появляется за краем окна, идёт позади места ядра и догоняет его', async ({ page }) => {
    test.setTimeout(90_000);
    await openRun(page, '&frames=manual');
    const r = await leadIns(page, 420);
    expect(r.first.length, 'тел вышло').toBeGreaterThan(3);
    for (const b of r.first) {
      expect(b.x, 'первый кадр тела — за краем окна').toBeLessThanOrEqual(0);
      expect(b.fade, 'проявления нет: подвод дотягивает до края окна').toBe(1);
    }
    expect(r.behind, 'кадров подвода позади места ядра').toBeGreaterThan(20);
    expect(r.ahead, 'кадров подвода впереди места ядра').toBe(0);
    expect(r.ends, 'тел, догнавших место ядра').toBeGreaterThan(3);
  });
});

test.describe('подвод врага ко входу, 2560×1080', () => {
  test.use({ viewport: { width: 2560, height: 1080 }, deviceScaleFactor: 1 });

  test('сосуд за краем карты длиннее подвода — тело проявляется, а не возникает', async ({ page }) => {
    test.setTimeout(90_000);
    await openRun(page, '&frames=manual');
    const r = await leadIns(page, 300);
    expect(r.first.length, 'тел вышло').toBeGreaterThan(3);
    for (const b of r.first) expect(b.fade, 'на первом нарисованном кадре тело почти прозрачно').toBeLessThan(0.2);
  });
});

test.describe('состояния карточки угрозы на листке, 960×540', () => {
  test.use({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });

  test('открытые подробности — полоса акцента поверх тени листка', async ({ page }) => {
    test.setTimeout(180_000);
    // Карточки угроз есть со второй фазы строительства: волна 1 — на ручном ходе кадров, как у проверки
    // обрезки текста (`ui-v3.spec.ts`).
    await openRun(page, '&frames=manual');
    await page.evaluate(() => {
      const run = (globalThis as HookGlobal).__antigen?.run;
      run?.build({ type: 'build', tower: 'tower:macrophage', cell: 1 * 24 + 4 });
      run?.build({ type: 'build', tower: 'tower:neutrophil', cell: 12 * 24 + 8 });
      void run?.ready();
    });
    await page.click('[data-hud="speed-3"]');
    for (let i = 0; i < 200; i++) {
      const done = await page.evaluate(async () => {
        const hook = (globalThis as HookGlobal).__antigen;
        if (hook?.run?.state === 'build' && hook.run.wave >= 2) return true;
        await hook?.ui?.advance(30, 1000 / 60);
        return false;
      });
      if (done) break;
    }
    await page.locator('#panel .card .card__more').first().click();
    await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.advance(2, 1000 / 60));
    const shadow = await page.evaluate<string>(
      'getComputedStyle(document.querySelector("#panel .card[data-open=\'true\']")).boxShadow',
    );
    expect(shadow, 'полоса открытых подробностей').toContain('inset');
    expect(shadow, 'и тень листка').toMatch(/22px/);
  });
});

test.describe('экран загрузки, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

  test('пока считается ткань — деление клетки и подпись, Enter не начинает волну; потом экран уходит', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto(`/?seed=${SEED}`);
    const loader = page.locator('[data-screen="loading"]');
    await expect(loader, 'экран загрузки').toBeVisible();
    await expect(loader).toHaveText(RU['ui.loading']);
    await expect(loader.locator('canvas'), 'деление клетки').toBeVisible();
    await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.run?.state === 'build');
    // Ткань считается секунды, забег уже в строительстве: Enter — «Готов» — под экраном не срабатывает.
    expect(await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.state().loading)).toBe(true);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (globalThis as HookGlobal).__antigen?.run?.state)).toBe('build');
    await expect(loader, 'экран ушёл с первым растром ткани').toHaveCount(0, { timeout: 60_000 });
    const st = await page.evaluate(() => {
      const ui = (globalThis as HookGlobal).__antigen?.ui;
      return { loading: ui?.state().loading, tissueK: ui?.worldStats()?.tissueK };
    });
    expect(st.loading).toBe(false);
    expect(st.tissueK, 'ткань на поле').toBeGreaterThan(0);
  });
});
