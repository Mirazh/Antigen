/**
 * Интерфейс «Препарата» v3 в игре (D288) — применимые проверки `check-ui3.mjs` исследования, в WebKit.
 *
 * Сверка идёт с независимым источником, а не с тем значением, из которого строится интерфейс: поле —
 * по трансформации сцены Pixi (где оно нарисовано), панель и полосы — по прямоугольникам DOM, враги —
 * по нарисованным телам реестра. Окна — четыре из §7 промпта переноса: 960×540, 1280×720, 1920×1080 и
 * 2560×1440 при плотности 2, — и 800×500, меньше минимума: предупреждение и интерфейс в 0,75 (D302).
 *
 * Что проверяется:
 * 1. раскладка: поле 3:2 целиком в окне, панель рядом (16–24 px), группа по центру, полосы по краям
 *    группы и поля, прокрутки нет, кнопки в окне и не перекрыты; размеры интерфейса — в масштабе по
 *    высоте окна (D303: 1 до 1080 px, 1,25 от 1440 px);
 * 2. текст не мельче 14 px и контраст не ниже 4,5:1 у всего видимого текста интерфейса;
 * 3. режим нижней зоны: при подробностях башни башню можно сменить — магазином или переключателем;
 * 4. правая кнопка мыши снимает выбранное в обратном порядке включения, начиная с подсказки «i», а Esc
 *    и Пробел ставят паузу — и на кнопке в фокусе тоже (D293, D294);
 * 5. фокус: виден (обводка 3 px) и не теряется, когда кнопка в фокусе исчезает;
 * 6. выбор движущегося врага на ×3 щелчком через 150 мс после того, как его увидели.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** Строки интерфейса: страница идёт по-русски, текст предупреждения сверяется с пакетом, а не с копией. */
const RU = JSON.parse(
  readFileSync(fileURLToPath(new URL('../packages/content/i18n/ru.json', import.meta.url)), 'utf8'),
) as Record<string, string>;

/**
 * Хук страницы — копия формы `AntigenHook` (`apps/game/src/e2e/parity.ts`), как у спека полного
 * забега: объявление живёт в модуле с Pixi и DOM, а спек проверяется корневым проектом без DOM.
 * По той же причине код, читающий DOM страницы, передаётся в `evaluate` строкой.
 */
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
      state(): {
        creature: number | null;
        selectedTower: string | null;
        routes: boolean;
        buildLayer: boolean;
        paused: boolean;
        speed: number;
        stack: readonly string[];
        loading: boolean;
      };
      creatures(): { id: number; x: number; y: number }[];
      towers(): { type: string; x: number; y: number }[];
    };
  };
}

/** Цены башен: строка ответа в карточке — имя с ценой, как в магазине (D320). */
const TOWERS = JSON.parse(
  readFileSync(fileURLToPath(new URL('../packages/content/data/towers.json', import.meta.url)), 'utf8'),
) as Record<string, { cost: number }>;

/** Сид забега: тот же, что у съёмки кадров, — волна и её враги повторяются. */
const SEED = '3A7F19C2';

/** Размер биома прототипа в пикселях поля (24×16 клеток по 32). */
const FIELD_W = 768;
const FIELD_H = 512;

/** Окна проверки и масштаб интерфейса в них (D303): выписан числами, а не посчитан формулой. */
const WINDOWS = [
  { w: 960, h: 540, dpr: 1, ui: 1 },
  // окно в упор по ширине: погружённая композиция прижимает полосы к краям окна (D322)
  { w: 1024, h: 768, dpr: 1, ui: 1 },
  { w: 1280, h: 720, dpr: 1, ui: 1 },
  { w: 1920, h: 1080, dpr: 1, ui: 1 },
  { w: 2560, h: 1440, dpr: 2, ui: 1.25 },
] as const;

/**
 * Открыть забег и дождаться фазы строительства.
 *
 * @param page страница
 */
async function openRun(page: Page, look = ''): Promise<void> {
  await page.goto(`/?seed=${SEED}${look}`);
  await expect(page.locator('body')).toHaveAttribute('data-antigen-page', 'game');
  await page.waitForFunction(
    () =>
      (globalThis as HookGlobal).__antigen?.ui !== undefined &&
      (globalThis as HookGlobal).__antigen?.run?.state === 'build',
  );
  // Экран загрузки (D323) закрывает интерфейс, пока считается ткань «Препарата».
  await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.ui?.state().loading === false, undefined, {
    timeout: 60_000,
  });
  // Раскладка и замер нижней зоны — после первого кадра.
  await page.waitForTimeout(300);
}

/**
 * Геометрия окна: поле по сцене Pixi, панель и полосы по DOM, прокрутка, перекрытые кнопки.
 *
 * @param page страница
 */
async function geometry(page: Page): Promise<Geometry> {
  return page.evaluate<Geometry>(`(() => {
    const f = window.__antigen.ui.field();
    const R = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, width: r.width }; };
    const buttons = [...document.querySelectorAll('#hud button, #panel button')].filter(
      (e) => e.offsetParent !== null && getComputedStyle(e).visibility !== 'hidden');
    const covered = buttons.filter((e) => {
      const q = e.getBoundingClientRect();
      if (q.left < 0 || q.top < 0 || q.right > innerWidth || q.bottom > innerHeight) return true;
      const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      return !(hit !== null && (hit === e || e.contains(hit)));
    }).map((e) => e.getAttribute('aria-label') || e.textContent.trim());
    const sc = (s) => { const m = /matrix\\(([^,]+),/u.exec(getComputedStyle(document.querySelector(s)).transform); return m === null ? 1 : Number(m[1]); };
    return {
      field: { x: f.x, y: f.y, w: ${FIELD_W} * f.s, h: ${FIELD_H} * f.s },
      panel: R('#panel'), top: R('[data-hud="top"]'), bottom: R('[data-hud="bottom"]'),
      scrollW: document.scrollingElement.scrollWidth, scrollH: document.scrollingElement.scrollHeight, covered,
      ui: sc('#panel'), barUi: [sc('[data-hud="top"]'), sc('[data-hud="bottom"]')],
    };
  })()`);
}

/** Прямоугольник DOM в том виде, в каком его отдаёт проверка геометрии. */
interface Box {
  left: number;
  top: number;
  right: number;
  width: number;
}

/** Геометрия окна: поле по сцене Pixi, панель и полосы по DOM. */
interface Geometry {
  field: { x: number; y: number; w: number; h: number };
  panel: Box;
  top: Box;
  bottom: Box;
  scrollW: number;
  scrollH: number;
  covered: string[];
  /** Масштаб панели по её `transform` в DOM (D303). */
  ui: number;
  /** Масштаб верхней и нижней полос по их `transform` — тот же, что у панели (D303). */
  barUi: number[];
}

/**
 * Весь видимый текст интерфейса: кегль и контраст с фоном под ним (WCAG 1.4.3). Фон — слои
 * предков, сложенные сверху вниз; цвет `color-mix` WebKit отдаёт записью `color(srgb …)`.
 *
 * @param page страница
 */
async function textAudit(page: Page): Promise<{ small: string[]; low: string[]; seen: number }> {
  return page.evaluate<{ small: string[]; low: string[]; seen: number }>(`(() => {
    const parse = (v) => {
      const m = /rgba?\(([^)]+)\)/u.exec(v);
      if (m !== null) { const p = m[1].split(/[\s,/]+/u).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; }
      const c = /color\(srgb ([^)]+)\)/u.exec(v);
      if (c !== null) { const p = c[1].split(/[\s/]+/u).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] ?? 1]; }
      return [0, 0, 0, 0];
    };
    const over = (t, u) => { const a = t[3]; return [t[0] * a + u[0] * (1 - a), t[1] * a + u[1] * (1 - a), t[2] * a + u[2] * (1 - a), 1]; };
    const lum = (c) => { const ch = c.slice(0, 3).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2]; };
    const background = (e) => { const chain = []; for (let q = e; q !== null; q = q.parentElement) chain.unshift(q);
      let acc = [255, 255, 255, 1]; for (const q of chain) { const bg = parse(getComputedStyle(q).backgroundColor); if (bg[3] > 0) acc = over(bg, acc); } return acc; };
    const small = [], low = []; let seen = 0;
    for (const e of document.querySelectorAll('#hud *, #panel *, #toast *')) {
      if (e.offsetParent === null) continue;
      const st = getComputedStyle(e);
      if (st.visibility === 'hidden' || st.display === 'none') continue;
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() !== '')) continue;
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      seen++;
      const label = (e.className || e.tagName) + ':' + e.textContent.trim().slice(0, 24);
      if (parseFloat(st.fontSize) < 14) small.push(label + ' ' + st.fontSize);
      const bg = background(e); const fg = over(parse(st.color), bg);
      const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) low.push(label + ' ' + ratio.toFixed(2));
    }
    return { small, low, seen };
  })()`);
}

/**
 * Элемент в фокусе: кнопка ли и видна ли.
 *
 * @param page страница
 */
async function focused(page: Page): Promise<{ tag: string; visible: boolean }> {
  return page.evaluate<{ tag: string; visible: boolean }>(
    `(() => { const a = document.activeElement; return { tag: a.tagName, visible: a.offsetParent !== null }; })()`,
  );
}

/**
 * Точка поля в окне по доле его ширины и высоты — по сцене Pixi, где поле нарисовано.
 *
 * @param page страница
 * @param fx доля ширины поля
 * @param fy доля высоты поля
 */
async function fieldPoint(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const f = await page.evaluate<{ x: number; y: number; s: number }>(`window.__antigen.ui.field()`);
  return { x: f.x + FIELD_W * f.s * fx, y: f.y + FIELD_H * f.s * fy };
}

/**
 * Снимок выбора из хука.
 *
 * @param page страница
 */
async function uiState(page: Page) {
  return page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.state());
}

for (const win of WINDOWS) {
  test.describe(`окно ${win.w}×${win.h} при плотности ${win.dpr}`, () => {
    test.use({ viewport: { width: win.w, height: win.h }, deviceScaleFactor: win.dpr });

    test('раскладка D288: поле 3:2 в окне, панель рядом, группа по центру, кнопки не перекрыты', async ({ page }) => {
      await openRun(page);
      const g = await geometry(page);
      const F = g.field;
      // Размеры интерфейса — в масштабе по высоте окна (D303); малое окно — по размеру в его пикселях.
      const k = win.ui;
      expect(g.ui, 'масштаб интерфейса по высоте окна').toBeCloseTo(k, 6);
      for (const b of g.barUi) expect(b, 'полосы — в том же масштабе, что панель').toBeCloseTo(k, 6);
      const big = win.w >= 1180 * k && win.h >= 680 * k;
      expect(g.scrollW, 'без прокрутки по ширине').toBeLessThanOrEqual(win.w);
      expect(g.scrollH, 'без прокрутки по высоте').toBeLessThanOrEqual(win.h);
      expect(F.x >= 0 && F.y >= 0 && F.x + F.w <= win.w && F.y + F.h <= win.h, 'поле целиком в окне').toBe(true);
      const gap = g.panel.left - (F.x + F.w);
      expect(gap, 'промежуток поле–панель').toBeGreaterThanOrEqual(16 * k - 0.5);
      expect(gap).toBeLessThanOrEqual(24 * k);
      if (big) {
        expect(g.panel.width).toBeGreaterThanOrEqual(340 * k);
        expect(g.panel.width).toBeLessThanOrEqual(380 * k);
      } else {
        expect(g.panel.width).toBeGreaterThanOrEqual(296 * k);
        expect(g.panel.width).toBeLessThanOrEqual(330 * k);
      }
      // Группа по центру окна. Погружённая композиция (D322) сдвигает её вправо, чтобы левее поля было
      // видно хотя бы 0,8 клетки сосуда, — до упора панели в отступ окна.
      const centred = Math.abs(F.x - (win.w - g.panel.right)) <= 1.5;
      const inlet = Math.abs(F.x - ((big ? 16 : 8) * k + 0.8 * (F.w / 24))) <= 1.5;
      const pinned = Math.abs(win.w - g.panel.right - (big ? 16 : 8) * k) <= 1.5 && F.x > win.w - g.panel.right;
      expect(centred || inlet || pinned, `группа по центру (поле с ${F.x}, панель до ${g.panel.right})`).toBe(true);
      expect(Math.abs(g.top.left - F.x), 'верхняя полоса от края поля').toBeLessThanOrEqual(1);
      expect(Math.abs(g.top.right - g.panel.right), 'до края панели').toBeLessThanOrEqual(1);
      expect(Math.abs(g.bottom.left - F.x), 'нижняя полоса — по ширине поля').toBeLessThanOrEqual(1);
      expect(Math.abs(g.bottom.width - F.w)).toBeLessThanOrEqual(1);
      expect(g.bottom.top, 'нижняя полоса под полем').toBeGreaterThanOrEqual(F.y + F.h - 0.5);
      expect(g.covered, 'кнопки в окне и не перекрыты').toEqual([]);
    });

    test('текст не мельче 14 px и контраст не ниже 4,5:1 — с подробностями и слоями', async ({ page }) => {
      await openRun(page);
      // Открыто всё, что несёт текст: подробности башни, слои с подписями, строка состояния.
      await page.locator('#panel .shop__item').nth(2).click();
      await page.keyboard.press('m');
      await page.keyboard.press('g');
      const audit = await textAudit(page);
      // Проверка не пустая: подписи полос, строка состояния, магазин, подробности, подписи слоёв.
      expect(audit.seen, 'проверено текстовых узлов').toBeGreaterThan(25);
      expect(audit.small, 'текст мельче 14 px').toEqual([]);
      expect(audit.low, 'контраст ниже 4,5:1').toEqual([]);
    });

    test('при подробностях башни её можно сменить — магазином или переключателем', async ({ page }) => {
      await openRun(page);
      await page.locator('#panel .shop__item').nth(2).click();
      const z = await page.evaluate<{ mode: string; shop: boolean; sw: boolean; dz: number }>(`(() => {
        const vis = (e) => e !== null && e.offsetParent !== null;
        return {
          mode: document.querySelector('#panel .panel').dataset.mode,
          shop: vis(document.querySelector('#panel .shop')),
          sw: vis(document.querySelector('#panel .dsw')),
          dz: document.querySelector('#panel .dz').clientHeight,
        };
      })()`);
      expect(['stack', 'compact', 'tight']).toContain(z.mode);
      expect(z.shop || z.sw, `режим ${z.mode}: магазин или переключатель`).toBe(true);
      if (z.mode !== 'tight') expect(z.dz, 'зона подробностей рядом с магазином').toBeGreaterThanOrEqual(130);
    });
  });
}

test.describe('окно 800×500 — меньше минимума 960×540 (D302)', () => {
  test.use({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 1 });

  test('предупреждение сверху, интерфейс в 0,75, без прокрутки; кегль и контраст', async ({ page }) => {
    await openRun(page);
    const note = page.locator('#toast [data-hud="window-small"]');
    await expect(note, 'полоса предупреждения видна').toBeVisible();
    await expect(note).toHaveText(RU['ui.window.small']);

    const g = await geometry(page);
    const F = g.field;
    expect(g.ui, 'интерфейс в 0,75').toBeCloseTo(0.75, 6);
    for (const b of g.barUi) expect(b, 'полосы тоже в 0,75').toBeCloseTo(0.75, 6);
    expect(g.scrollW, 'без прокрутки по ширине').toBeLessThanOrEqual(800);
    expect(g.scrollH, 'без прокрутки по высоте').toBeLessThanOrEqual(500);
    expect(F.x >= 0 && F.y >= 0 && F.x + F.w <= 800 && F.y + F.h <= 500, 'поле целиком в окне').toBe(true);
    expect(g.panel.left - (F.x + F.w), 'промежуток поле–панель в 0,75').toBeGreaterThanOrEqual(16 * 0.75 - 0.5);
    expect(g.covered, 'кнопки в окне и не перекрыты').toEqual([]);

    // Полоса — вне масштаба: на экране её текст 14 px, и раскладка встаёт под неё, а не под неё прячется.
    const n = await page.evaluate<{ bottom: number; font: string; scaleY: number }>(`(() => {
      const e = document.querySelector('#toast [data-hud="window-small"]');
      const r = e.getBoundingClientRect();
      return { bottom: r.bottom, font: getComputedStyle(e).fontSize, scaleY: r.height / e.offsetHeight };
    })()`);
    expect([n.font, n.scaleY], 'текст предупреждения 14 px на экране').toEqual(['14px', 1]);
    expect(g.top.top, 'верхняя полоса под предупреждением').toBeGreaterThanOrEqual(n.bottom - 0.5);

    await page.locator('#panel .shop__item').nth(2).click();
    await page.keyboard.press('m');
    await page.keyboard.press('g');
    const audit = await textAudit(page);
    expect(audit.seen, 'проверено текстовых узлов').toBeGreaterThan(25);
    // Кегль — в пикселях раскладки: на экране интерфейс в 0,75 по D42 и D302, полоса выше говорит об этом.
    expect(audit.small, 'текст мельче 14 px в пикселях раскладки').toEqual([]);
    expect(audit.low, 'контраст ниже 4,5:1').toEqual([]);
  });
});

test.describe('ввод и фокус, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

  test('`?look=infographic`: тот же интерфейс держит кегль и контраст на своей палитре', async ({ page }) => {
    await openRun(page, '&look=infographic');
    await page.locator('#panel .shop__item').nth(2).click();
    await page.keyboard.press('m');
    const audit = await textAudit(page);
    expect(audit.seen).toBeGreaterThan(25);
    expect(audit.small, 'текст мельче 14 px').toEqual([]);
    expect(audit.low, 'контраст ниже 4,5:1').toEqual([]);
  });

  test('подсказка «i» открывается только нажатием и не закрыта панелью: её текст сверху (D307)', async ({ page }) => {
    await openRun(page);
    // Наведение и фокус подсказку не открывают (D307): её открывает и закрывает нажатие.
    await page.hover('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeHidden();
    await page.focus('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(page.locator('#hud-info')).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(page.locator('#hud-info')).toBeHidden();
    await page.click('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeVisible();
    const top = await page.evaluate<boolean>(`(() => {
      const tip = document.getElementById('hud-info');
      const r = tip.getBoundingClientRect();
      const probes = [[0.5, 0.5], [0.2, 0.8], [0.8, 0.3]];
      return probes.every(([fx, fy]) => { const e = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy); return e !== null && tip.contains(e); });
    })()`);
    expect(top, 'в центре и по краям подсказки — сама подсказка, а не панель').toBe(true);
  });

  test('режим нижней зоны пересчитывается при смене размера окна', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await openRun(page);
    const mode = (): Promise<string> => page.evaluate<string>(`document.querySelector('#panel .panel').dataset.mode`);
    expect(await mode(), 'большое окно — магазин целиком').toBe('stack');
    await page.setViewportSize({ width: 960, height: 540 });
    // Замер идёт после перерисовки React, а её срок не назначен: на раннере CI 300 мс не хватило.
    await expect.poll(mode, { message: 'малое окно — полоса значков или подробности на её месте' }).not.toBe('stack');
  });

  test('правая кнопка снимает выбранное в обратном порядке, а сначала прячет подсказку «i»; Esc — пауза (D293)', async ({
    page,
  }) => {
    await openRun(page);
    await page.keyboard.press('g');
    await page.keyboard.press('m');
    await page.locator('#panel .shop__item').first().click();
    expect((await uiState(page))?.stack).toEqual(['build', 'routes', 'tower']);

    // Esc ставит и снимает паузу, выбора не трогает (D293).
    await page.keyboard.press('Escape');
    let s = await uiState(page);
    expect([s?.paused, s?.stack], 'Esc — пауза, выбор цел').toEqual([true, ['build', 'routes', 'tower']]);
    await page.keyboard.press('Escape');
    expect((await uiState(page))?.paused).toBe(false);

    // «i» открыта нажатием: правая кнопка по полю прячет подсказку и выбора не трогает.
    const center = await fieldPoint(page, 0.5, 0.5);
    await page.click('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeVisible();
    await page.mouse.click(center.x, center.y, { button: 'right' });
    await expect(page.locator('#hud-info')).toBeHidden();
    expect((await uiState(page))?.stack, 'выбор цел').toEqual(['build', 'routes', 'tower']);
    // Открытая Enter — так же; Esc её не прячет, а ставит паузу (D293, D307).
    await page.focus('[data-hud="info"]');
    await page.keyboard.press('Enter');
    await expect(page.locator('#hud-info')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hud-info')).toBeVisible();
    expect((await uiState(page))?.paused, 'Esc — пауза').toBe(true);
    await page.keyboard.press('Escape');
    await page.mouse.click(center.x, center.y, { button: 'right' });
    await expect(page.locator('#hud-info')).toBeHidden();
    expect((await uiState(page))?.stack, 'выбор цел').toEqual(['build', 'routes', 'tower']);

    const order: string[] = [];
    for (let k = 0; k < 3; k++) {
      await page.mouse.click(center.x, center.y, { button: 'right' });
      s = await uiState(page);
      order.push(`${s?.selectedTower ?? '-'},${s?.routes},${s?.buildLayer}`);
    }
    expect(order).toEqual(['-,true,true', '-,false,true', '-,false,false']);
    expect((await uiState(page))?.paused, 'правая кнопка паузу не ставит').toBe(false);
  });

  test('Пробел и Esc — пауза и на кнопке в фокусе, кнопку нажимает Enter (D293, D294); G, F, B свободна (D295)', async ({
    page,
  }) => {
    await openRun(page);
    const item = page.locator('#panel .shop__item').nth(1);
    const id = await item.getAttribute('data-tower');
    const focusedTower = (): Promise<string | null> =>
      page.evaluate<string | null>(`document.activeElement.getAttribute('data-tower')`);
    await item.focus();
    await page.keyboard.press('Space');
    let s = await uiState(page);
    expect([s?.paused, s?.selectedTower], 'Пробел: пауза, а кнопка в фокусе не нажата').toEqual([true, null]);
    // Esc на той же кнопке — тоже пауза (снимает её) и кнопку не нажимает (D293).
    await page.keyboard.press('Escape');
    s = await uiState(page);
    expect([s?.paused, s?.selectedTower], 'Esc: пауза снята, кнопка не нажата').toEqual([false, null]);
    await page.keyboard.press('Escape');
    expect((await uiState(page))?.paused, 'Esc ставит паузу').toBe(true);
    await page.keyboard.press('Space');
    s = await uiState(page);
    expect([s?.paused, s?.selectedTower], 'Пробел снял паузу, кнопка не нажата').toEqual([false, null]);
    expect(await focusedTower(), 'всё это время фокус на кнопке').toBe(id);
    await page.keyboard.press('Enter');
    expect((await uiState(page))?.selectedTower, 'Enter нажимает кнопку в фокусе').toBe(id);
    // B свободна — отдана биопсии, в фазе 0 на ней ничего нет; «Где строить» — G и п (D295).
    await page.keyboard.press('b');
    s = await uiState(page);
    expect([s?.buildLayer, s?.stack], 'B ничего не делает').toEqual([false, ['tower']]);
    await page.keyboard.press('g');
    expect((await uiState(page))?.buildLayer, 'G включает «Где строить»').toBe(true);
    // Клавиш раскладки ЙЦУКЕН Playwright не знает («Unknown key»): нажатие приходит окну событием.
    await page.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'п' }))`);
    expect((await uiState(page))?.buildLayer, 'п (ЙЦУКЕН) выключает его').toBe(false);
    // F — ×1 → ×2 → ×3 → ×1; ×3 — с первой волны (D292).
    const speeds: (number | undefined)[] = [];
    for (let k = 0; k < 3; k++) {
      await page.keyboard.press('f');
      speeds.push((await uiState(page))?.speed);
    }
    expect(speeds).toEqual([2, 3, 1]);
  });

  test('фокус виден и не теряется, когда его кнопка закрывается', async ({ page }) => {
    await openRun(page);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const ring = await page.evaluate<{ tag: string; style: string; width: string }>(`(() => {
      const e = document.activeElement, cs = getComputedStyle(e);
      return { tag: e.tagName, style: cs.outlineStyle, width: cs.outlineWidth };
    })()`);
    expect(ring).toEqual({ tag: 'BUTTON', style: 'solid', width: '3px' });

    // Enter на башне магазина: подробности открыты, фокус — на видимой кнопке (в малом окне —
    // в переключателе башен на ней же).
    await page.locator('#panel .shop__item').nth(2).focus();
    await page.keyboard.press('Enter');
    let f = await focused(page);
    expect(f).toEqual({ tag: 'BUTTON', visible: true });
    // Enter на «закрыть» подробностей — кнопка исчезает, фокус переезжает на видимую.
    await page.locator('#panel .detail__x').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(50);
    f = await focused(page);
    expect(f).toEqual({ tag: 'BUTTON', visible: true });
  });

  test('×3: щелчок через 150 мс попадает во врага, которого видел игрок; клик по башне — её сведения', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openRun(page);
    await page.evaluate(() => {
      (globalThis as HookGlobal).__antigen?.run?.build({ type: 'build', tower: 'tower:macrophage', cell: 1 * 24 + 4 });
      (globalThis as HookGlobal).__antigen?.run?.build({ type: 'build', tower: 'tower:neutrophil', cell: 12 * 24 + 8 });
    });
    await page.click('[data-hud="ready"]');
    await page.click('[data-hud="speed-3"]');
    await page.waitForFunction(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures().filter((c) => c.x > 60).length ?? 0) >= 3,
      null,
      {
        timeout: 30_000,
      },
    );

    // «Через 150 мс после того, как увидел»: цель читается в кадре, сразу за кадром игры, — там, где её
    // видит игрок, — а нажатие приходит в страницу через 150 мс по её часам. Обмен с Playwright на
    // медленном раннере сам съедает десятки миллисекунд: при паузе на стороне теста нажатие приходило
    // через 200–420 мс после кадра, за окном следа выбора (1,5 × `PICK_LEAD_S`), и тест мерил раннер, а
    // не выбор. Поэтому мышь подводится к цели сразу, а ожидание короче на замеренное запаздывание
    // нажатия. Цель, погибшая до проверки, — не промах выбора, и нажатие позже 250 мс — не тот щелчок:
    // такие попытки не засчитываются.
    await page.evaluate(`addEventListener('pointerdown', () => { window.__downAt = performance.now(); }, true)`);
    const TRIES = 12;
    let hits = 0;
    let tries = 0;
    let gone = 0;
    let late = 0;
    let lag = 0;
    for (let k = 0; k < 40 && tries < TRIES; k++) {
      const target = await page.evaluate<{ id: number; x: number; y: number; t0: number } | null>(`new Promise((done) =>
        requestAnimationFrame(() => {
          const cs = window.__antigen.ui.creatures().filter((c) => c.x > 60);
          window.__downAt = NaN;
          done(cs.length === 0 ? null : { ...cs[${k} % cs.length], t0: performance.now() });
        }))`);
      if (target === null) continue;
      await page.mouse.move(target.x, target.y);
      const wait = 150 - lag;
      await page.evaluate(`new Promise((done) => setTimeout(done, ${target.t0} + ${wait} - performance.now()))`);
      await page.mouse.down();
      await page.mouse.up();
      const after = await page.evaluate<{ creature: number | null; age: number; alive: boolean }>(`({
        creature: window.__antigen.ui.state().creature,
        age: window.__downAt - ${target.t0},
        alive: window.__antigen.ui.creatures().some((c) => c.id === ${target.id}),
      })`);
      if (Number.isFinite(after.age)) lag = Math.min(100, Math.max(0, after.age - wait));
      if (!after.alive) gone++;
      else if (!(after.age <= 250)) late++;
      else {
        tries++;
        if (after.creature === target.id) hits++;
      }
    }
    // Волна на ×3 коротка, и на медленном раннере в неё может не уложиться двенадцать попыток: тогда
    // доля попаданий — та же, 10 из 12, по не меньше чем восьми засчитанным.
    const why = `попаданий ${hits} из ${tries}; цель погибла — ${gone}, нажатие позже 250 мс — ${late}`;
    expect(tries, why).toBeGreaterThanOrEqual(8);
    expect(hits * TRIES, why).toBeGreaterThanOrEqual(10 * tries);

    // Клик по башне на поле открывает её сведения.
    await page.click('[data-hud="play"]');
    const tower = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.towers()[0]);
    expect(tower).toBeDefined();
    // Выбранный враг снимается правой кнопкой (D293): Esc теперь снял бы паузу.
    await page.mouse.click(tower?.x ?? 0, tower?.y ?? 0, { button: 'right' });
    await page.mouse.click(tower?.x ?? 0, tower?.y ?? 0);
    expect((await uiState(page))?.selectedTower).toBe(tower?.type);
  });

  test('справка «Где строить» и размещение не перехватывают клик по врагу; правая кнопка гасит слой', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await openRun(page);
    await page.click('[data-hud="ready"]');
    await page.waitForFunction(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures().filter((c) => c.x > 60).length ?? 0) >= 1,
      null,
      { timeout: 30_000 },
    );
    await page.click('[data-hud="play"]');
    await page.keyboard.press('g');
    // Башня выбрана — в бою размещения нет, но выбор есть: клик по врагу всё равно выбирает врага.
    await page.locator('#panel .shop__item').first().click();
    const target = await page.evaluate(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []).filter((c) => c.x > 60)[0],
    );
    await page.mouse.click(target.x, target.y);
    expect((await uiState(page))?.creature, 'при справке и выбранной башне клик выбирает врага').toBe(target.id);
    // Правая кнопка снимает врага, башню, затем справку — слой «Где строить» гаснет (D293).
    for (let k = 0; k < 3; k++) await page.mouse.click(target.x, target.y, { button: 'right' });
    const s = await uiState(page);
    expect([s?.creature, s?.selectedTower, s?.buildLayer]).toEqual([null, null, false]);
    expect(s?.paused, 'пауза стоит: правая кнопка её не трогает').toBe(true);
    await expect(page.locator('[data-hud="chips"]')).toHaveCount(0);
  });

  test('в бою движется каждый враг — и вышедший в тике начала волны тоже', async ({ page }) => {
    // Существа, заведённые в одном срезе журнала с записью `WAVE_START`, мир однажды забывал: реестр
    // получает журнал после воспроизведения, и очистка видов по началу волны делала их сиротами —
    // тело стояло у входа, а выбор смотрел туда же.
    test.setTimeout(60_000);
    await openRun(page);
    await page.click('[data-hud="ready"]');
    await page.waitForFunction(() => ((globalThis as HookGlobal).__antigen?.ui?.creatures().length ?? 0) >= 2, null, {
      timeout: 30_000,
    });
    const first = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []);
    await page.waitForTimeout(1500);
    const later = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []);
    const still = first
      .map((c) => ({ c, d: later.find((q) => q.id === c.id) }))
      .filter(({ d }) => d !== undefined)
      .filter(({ c, d }) => Math.hypot((d?.x ?? 0) - c.x, (d?.y ?? 0) - c.y) < 2)
      .map(({ c }) => c.id);
    expect(still, 'враги, стоящие на месте полторы секунды').toEqual([]);
  });

  test('выбранный враг ушёл с поля — выбор снят сам, сказано почему', async ({ page }) => {
    test.setTimeout(120_000);
    await openRun(page);
    await page.evaluate(() => {
      (globalThis as HookGlobal).__antigen?.run?.build({ type: 'build', tower: 'tower:neutrophil', cell: 12 * 24 + 8 });
    });
    await page.click('[data-hud="ready"]');
    await page.click('[data-hud="speed-3"]');
    await page.waitForFunction(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures().filter((c) => c.x > 60).length ?? 0) >= 1,
      null,
      {
        timeout: 30_000,
      },
    );
    await page.click('[data-hud="play"]');
    // На паузе кадр ещё может дорисовать последний тик: позиции читаются, когда перестали меняться.
    await page.waitForFunction(
      () => {
        const g = globalThis as HookGlobal & { __lastPoses?: string };
        const now = JSON.stringify(g.__antigen?.ui?.creatures() ?? []);
        const still = now === g.__lastPoses;
        g.__lastPoses = now;
        return still;
      },
      null,
      { polling: 100 },
    );
    // Цель — враг без соседа ближе 24 px: на наложившихся телах выбор решает правило реестра, а тест
    // проверяет не его, а снятие выбора. На CI за медленным кадром к первому врагу успевал подойти
    // следующий, и щелчок по первому выбирал второго.
    const target = await page.evaluate(() => {
      const cs = ((globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []).filter((c) => c.x > 60);
      return cs.find((c) => cs.every((d) => d === c || Math.hypot(d.x - c.x, d.y - c.y) > 24)) ?? cs[0];
    });
    await page.mouse.click(target.x, target.y);
    expect((await uiState(page))?.creature).toBe(target.id);
    await page.click('[data-hud="play"]');
    await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.ui?.state().creature === null, null, {
      timeout: 90_000,
    });
    const note = await page.locator('#toast [data-hud="note"]').textContent();
    expect(note ?? '').toMatch(/прорвался|погиб/u);
    expect((await uiState(page))?.stack).not.toContain('creature');
  });
});

/**
 * Окна проверки обрезки: самые узкие панели (960×540, 960×700 — 296 px), узкая большая (1440×900 —
 * 340 px), широкая (1920×1080) и узкое высокое окно (960×1440).
 */
const TEXT_WINDOWS = [
  { w: 960, h: 540 },
  { w: 960, h: 700 },
  { w: 1440, h: 900 },
  { w: 1920, h: 1080 },
  { w: 960, h: 1440 },
] as const;

/**
 * Строки, которых на экране второй фазы строительства нет, но которые встают в те же элементы: все
 * ответы, причины, последствия, счётчики и строки состояния — с самыми длинными подстановками.
 */
function fitStrings(): {
  answers: string[];
  reasons: string[];
  dangers: string[];
  counts: [string, string][];
  status: string[];
} {
  const longest = (xs: string[]): string => xs.reduce((a, b) => (b.length > a.length ? b : a));
  const ids = Object.keys(TOWERS).map((id) => id.replace(/^tower:/u, ''));
  const niche = longest(
    Object.keys(RU)
      .filter((k) => /^niche\.[a-z_]+\.name$/u.test(k))
      .map((k) => RU[k]),
  );
  const tower = longest(ids.map((id) => RU[`tower.${id}.name`]));
  const fill = (s: string): string =>
    s.replace('{niche_name}', niche).replace('{tower_name}', tower).replaceAll('{waves}', '15').replace('{wave}', '15');
  const count = (key: string, n = 999): string => RU[key].replace('{n}', String(n));
  return {
    answers: ids.map((id) =>
      RU['ui.shop.item']
        .replace('{tower_name}', RU[`tower.${id}.name`])
        .replace('{price}', String(TOWERS[`tower:${id}`].cost)),
    ),
    reasons: Object.keys(RU)
      .filter((k) => k.startsWith('counter.'))
      .map((k) => RU[k]),
    dangers: Object.keys(RU)
      .filter((k) => k.startsWith('ui.card.danger.'))
      .map((k) => RU[k]),
    counts: [
      [count('ui.card.count.in_wave'), count('ui.card.count.in_wave')],
      [count('ui.card.count.on_field'), count('ui.card.count.on_field')],
      [RU['ui.card.count.not_out'], RU['ui.card.count.not_out_short']],
      [RU['ui.card.count.leaked'], RU['ui.card.count.gone_short']],
      [RU['ui.card.count.died'], RU['ui.card.count.died']],
      [RU['ui.card.count.gone'], RU['ui.card.count.gone_short']],
      [RU['ui.card.count.none'], RU['ui.card.count.none']],
    ],
    status: [
      ...Object.keys(RU)
        .filter((k) => k.startsWith('ui.status.') && k !== 'ui.status.paused')
        .map((k) => fill(RU[k])),
      fill(RU['ui.hud.defeat']),
      fill(RU['ui.hud.victory']),
    ],
  };
}

/**
 * Обрезанный текст в HUD и панели. Два прохода: всё видимое с `overflow: hidden` или `clip`, что не
 * влезает сейчас, — и строки словаря, подставленные в те же элементы (карточка угрозы, строка
 * состояния с плашкой «Пауза» и без неё). Подставленное возвращается на место.
 *
 * @param page страница
 * @param S строки для подстановки
 */
async function clipAudit(page: Page, S: ReturnType<typeof fitStrings>): Promise<string[]> {
  return page.evaluate<string[]>(`((S) => {
    const bad = [];
    // Обрезка — по оси, которую элемент режет: зона подробностей прокручивается по вертикали (auto), и
    // её высота обрезкой не считается.
    const cut = (o) => o === 'hidden' || o === 'clip';
    const over = (e) => {
      const st = getComputedStyle(e);
      return (cut(st.overflowX) && e.scrollWidth > e.clientWidth + 0.5) || (cut(st.overflowY) && e.scrollHeight > e.clientHeight + 0.5);
    };
    const size = (e) => e.scrollWidth + '/' + e.clientWidth + '×' + e.scrollHeight + '/' + e.clientHeight;
    for (const e of document.querySelectorAll('#hud *, #panel *')) {
      if (e.offsetParent === null) continue;
      if (e.clientWidth === 0 || e.clientHeight === 0 || e.textContent.trim() === '') continue;
      if (over(e)) bad.push('на экране ' + (e.className || e.tagName) + ' «' + e.textContent.trim() + '» ' + size(e));
    }
    const probe = (e, box, texts, what) => {
      const old = e.textContent;
      for (const t of texts) { e.textContent = t; if (over(box)) bad.push(what + ' «' + t + '» ' + size(box)); }
      e.textContent = old;
    };
    const card = [...document.querySelectorAll('#panel .card')].find((c) => c.querySelector('.card__r3 button') !== null);
    if (card === undefined) bad.push('нет карточки с ответом');
    else {
      const answer = card.querySelector('.card__answer');
      probe(answer, answer, S.answers, 'ответ');
      // Без ответа в строке нет ни значка башни, ни «Показать» — причина занимает её целиком.
      const others = [...card.querySelector('.card__r3').children].filter((e) => e !== answer);
      for (const e of others) e.style.display = 'none';
      probe(answer, answer, S.reasons, 'причина');
      for (const e of others) e.style.display = '';
      const danger = card.querySelector('.card__danger');
      probe(danger, danger, S.dangers, 'последствие');
      const box = card.querySelector('.card__count');
      const full = box.querySelector('.card__count-full'), short = box.querySelector('.card__count-short');
      const was = [full.textContent, short.textContent, box.dataset.short];
      for (const [f, s] of S.counts) {
        full.textContent = f; short.textContent = s;
        box.dataset.short = 'false';
        if (over(box)) { box.dataset.short = 'true'; if (over(box)) bad.push('счётчик «' + f + '», короткий «' + s + '» ' + size(box)); }
      }
      [full.textContent, short.textContent, box.dataset.short] = was;
    }
    const status = document.querySelector('[data-hud=status]');
    const text = status.lastElementChild;
    const chip = document.createElement('span');
    chip.className = 'status__pause';
    chip.textContent = 'Пауза';
    const hadChip = status.querySelector('.status__pause') !== null;
    for (const paused of [false, true]) {
      const own = status.querySelector('.status__pause');
      if (paused && own === null) status.insertBefore(chip, text);
      if (!paused && own !== null) own.style.display = 'none';
      probe(text, status, S.status, paused ? 'строка состояния с паузой' : 'строка состояния');
      if (own !== null) own.style.display = '';
      if (!hadChip && chip.parentElement !== null) chip.remove();
    }
    return bad;
  })(${JSON.stringify(S)})`);
}

test.describe('обрезка текста', () => {
  // Волна 1 идёт в самом маленьком окне: кадр там дешевле всего, а на CI WebKit рисует программно, и
  // в окне 1920×1080 одна волна не укладывалась в две минуты. Остальные окна — сменой размера того же
  // забега: раскладка пересчитывается по событию окна.
  test.use({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });

  test('ни одна строка интерфейса не обрезается: карточки угроз, магазин, строка состояния — в пяти окнах', async ({
    page,
  }) => {
    test.setTimeout(180_000);
    // Карточки угроз есть со второй фазы строительства: волна 1 проходит на ручном ходе кадров.
    await page.goto(`/?seed=${SEED}&frames=manual`);
    await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.run?.state === 'build');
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
    await expect(page.locator('#panel .card')).toHaveCount(3);
    const strings = fitStrings();
    for (const win of TEXT_WINDOWS) {
      await page.setViewportSize({ width: win.w, height: win.h });
      await page.waitForTimeout(300);
      // Узлы текста и раскладка сменились после кадра: замер — после него.
      await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.advance(2, 1000 / 60));
      expect.soft(await clipAudit(page, strings), `обрезанный текст, окно ${win.w}×${win.h}`).toEqual([]);
    }
  });
});
