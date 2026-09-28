/**
 * Погружённая композиция «Препарата» (D322) в игре, в WebKit: ткань на всё окно, интерфейс —
 * листками на периферии, ввод за краем карты, прежняя композиция по `?comp=original`.
 *
 * Карта — из файла биома, а не со страницы: проверка сверяет интерфейс с тем, что считает ядро, а не с
 * тем, что знает раскладка.
 *
 * Что проверяется:
 * 1. ни один элемент интерфейса не лежит над проходимыми и строимыми клетками карты: в центре и у углов
 *    каждой такой клетки верхний элемент — канвас поля; окна — от 960×540 до 2560×1080, в том числе в
 *    упор по ширине;
 * 2. ткань закрывает окно: у всех четырёх углов окна канвас рисует ткань, а не фон страницы;
 * 3. за краем карты при размещении курсор «нельзя», клик — заметка «Плотная ткань…», в продолжении
 *    сосуда входа — «Сосуд…»; без размещения и слоя клик за краем карты заметки не даёт;
 * 4. `?comp=original` — прежняя раскладка D288: поле в прямоугольнике, группа по центру окна.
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
    run?: { state: string };
    ui?: {
      field(): { x: number; y: number; s: number };
      towers(): { type: string }[];
      worldStats(): { tissueK: number; tissueTarget: number } | null;
    };
  };
}

/** Композиция страницы — атрибут корня. Код, читающий DOM, передаётся строкой: спек проверяется без DOM. */
const COMP = 'document.documentElement.dataset.comp';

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

      // Ткань до краёв окна: нижние углы окна (верхние бывают под полосой) без канваса выглядят иначе,
      // чем с ним, — канвас рисует там ткань, а не пропускает фон страницы.
      for (const [x, y] of [
        [0, H - 4],
        [W - 4, H - 4],
      ]) {
        const clip = { x, y, width: 4, height: 4 };
        const withField = await page.screenshot({ clip });
        await page.evaluate("document.querySelector('#field').style.visibility = 'hidden'");
        const without = await page.screenshot({ clip });
        await page.evaluate("document.querySelector('#field').style.visibility = ''");
        expect(withField.equals(without), `угол ${x},${y}: ткань, а не фон страницы`).toBe(false);
      }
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

    // Без размещения и слоя клик за краем карты ничего не объясняет.
    await page.mouse.click(wall.x, wall.y);
    await expect(note).toHaveCount(0);

    await page.keyboard.press('1');
    await page.mouse.move(wall.x, wall.y);
    expect(await page.evaluate<string>("document.querySelector('#field').style.cursor")).toBe('not-allowed');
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
