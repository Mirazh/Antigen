/**
 * Интерфейс «Препарата» v3 в игре (D288) — применимые проверки `check-ui3.mjs` исследования, в WebKit.
 *
 * Сверка идёт с независимым источником, а не с тем значением, из которого строится интерфейс: поле —
 * по трансформации сцены Pixi (где оно нарисовано), панель и полосы — по прямоугольникам DOM, враги —
 * по нарисованным телам реестра. Окна — четыре из §7 промпта переноса: 960×540, 1280×720, 1920×1080 и
 * 2560×1440 при плотности 2.
 *
 * Что проверяется:
 * 1. раскладка: поле 3:2 целиком в окне, панель рядом (16–24 px), группа по центру, полосы по краям
 *    группы и поля, прокрутки нет, кнопки в окне и не перекрыты;
 * 2. текст не мельче 14 px и контраст не ниже 4,5:1 у всего видимого текста интерфейса;
 * 3. режим нижней зоны: при подробностях башни башню можно сменить — магазином или переключателем;
 * 4. Escape в обратном порядке включения и подсказка «i», которую Escape прячет первой;
 * 5. фокус: виден (обводка 3 px) и не теряется, когда кнопка в фокусе исчезает;
 * 6. выбор движущегося врага на ×3 щелчком через 150 мс после того, как его увидели.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/**
 * Хук страницы — копия формы `AntigenHook` (`apps/game/src/e2e/parity.ts`), как у спека полного
 * забега: объявление живёт в модуле с Pixi и DOM, а спек проверяется корневым проектом без DOM.
 * По той же причине код, читающий DOM страницы, передаётся в `evaluate` строкой.
 */
interface HookGlobal {
  __antigen?: {
    run?: { state: string; build(action: { type: 'build'; tower: string; cell: number }): string | null };
    ui?: {
      state(): {
        creature: number | null;
        selectedTower: string | null;
        routes: boolean;
        buildLayer: boolean;
        stack: readonly string[];
      };
      creatures(): { id: number; x: number; y: number }[];
      towers(): { type: string; x: number; y: number }[];
    };
  };
}

/** Сид забега: тот же, что у съёмки кадров, — волна и её враги повторяются. */
const SEED = '3A7F19C2';

/** Размер биома прототипа в пикселях поля (24×16 клеток по 32). */
const FIELD_W = 768;
const FIELD_H = 512;

/** Окна проверки. */
const WINDOWS = [
  { w: 960, h: 540, dpr: 1 },
  { w: 1280, h: 720, dpr: 1 },
  { w: 1920, h: 1080, dpr: 1 },
  { w: 2560, h: 1440, dpr: 2 },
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
    return {
      field: { x: f.x, y: f.y, w: ${FIELD_W} * f.s, h: ${FIELD_H} * f.s },
      panel: R('#panel'), top: R('[data-hud="top"]'), bottom: R('[data-hud="bottom"]'),
      scrollW: document.scrollingElement.scrollWidth, scrollH: document.scrollingElement.scrollHeight, covered,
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
      const big = win.w >= 1180 && win.h >= 680;
      expect(g.scrollW, 'без прокрутки по ширине').toBeLessThanOrEqual(win.w);
      expect(g.scrollH, 'без прокрутки по высоте').toBeLessThanOrEqual(win.h);
      expect(F.x >= 0 && F.y >= 0 && F.x + F.w <= win.w && F.y + F.h <= win.h, 'поле целиком в окне').toBe(true);
      const gap = g.panel.left - (F.x + F.w);
      expect(gap, 'промежуток поле–панель').toBeGreaterThanOrEqual(15.5);
      expect(gap).toBeLessThanOrEqual(24);
      if (big) {
        expect(g.panel.width).toBeGreaterThanOrEqual(340);
        expect(g.panel.width).toBeLessThanOrEqual(380);
      } else {
        expect(g.panel.width).toBeGreaterThanOrEqual(296);
        expect(g.panel.width).toBeLessThanOrEqual(330);
      }
      expect(Math.abs(F.x - (win.w - g.panel.right)), 'группа по центру').toBeLessThanOrEqual(1.5);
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
      await page.keyboard.press('b');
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

  test('подсказка «i» не закрыта панелью: её текст сверху', async ({ page }) => {
    await openRun(page);
    await page.hover('[data-hud="info"]');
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
    const big = await mode();
    await page.setViewportSize({ width: 960, height: 540 });
    await page.waitForTimeout(300);
    const small = await mode();
    expect(big, 'большое окно — магазин целиком').toBe('stack');
    expect(small, 'малое окно — полоса значков или подробности на её месте').not.toBe('stack');
  });

  test('Escape снимает выбранное в обратном порядке, а сначала прячет подсказку «i»', async ({ page }) => {
    await openRun(page);
    await page.keyboard.press('b');
    await page.keyboard.press('m');
    await page.locator('#panel .shop__item').first().click();
    expect((await uiState(page))?.stack).toEqual(['build', 'routes', 'tower']);

    // «i» по наведению: Escape прячет подсказку и выбора не трогает.
    await page.hover('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hud-info')).toBeHidden();
    expect((await uiState(page))?.stack, 'выбор цел').toEqual(['build', 'routes', 'tower']);
    // И по фокусу — так же.
    await page.mouse.move(5, 300);
    await page.focus('[data-hud="info"]');
    await expect(page.locator('#hud-info')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hud-info')).toBeHidden();
    await page.locator('[data-hud="play"]').focus();

    const order: string[] = [];
    for (let k = 0; k < 3; k++) {
      await page.keyboard.press('Escape');
      const s = await uiState(page);
      order.push(`${s?.selectedTower ?? '-'},${s?.routes},${s?.buildLayer}`);
    }
    expect(order).toEqual(['-,true,true', '-,false,true', '-,false,false']);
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

    let hits = 0;
    const tries = 12;
    for (let k = 0; k < tries; k++) {
      await page.waitForTimeout(120);
      const target = await page.evaluate((i) => {
        const cs = ((globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []).filter((c) => c.x > 60);
        return cs.length === 0 ? null : cs[i % cs.length];
      }, k);
      if (target === null) continue;
      await page.waitForTimeout(150);
      await page.mouse.click(target.x, target.y);
      if ((await uiState(page))?.creature === target.id) hits++;
    }
    expect(hits, `попаданий ${hits} из ${tries}`).toBeGreaterThanOrEqual(10);

    // Клик по башне на поле открывает её сведения.
    await page.click('[data-hud="play"]');
    const tower = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.towers()[0]);
    expect(tower).toBeDefined();
    await page.keyboard.press('Escape');
    await page.mouse.click(tower?.x ?? 0, tower?.y ?? 0);
    expect((await uiState(page))?.selectedTower).toBe(tower?.type);
  });

  test('справка «Где строить» и размещение не перехватывают клик по врагу; Escape гасит слой', async ({ page }) => {
    test.setTimeout(60_000);
    await openRun(page);
    await page.click('[data-hud="ready"]');
    await page.waitForFunction(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures().filter((c) => c.x > 60).length ?? 0) >= 1,
      null,
      { timeout: 30_000 },
    );
    await page.click('[data-hud="play"]');
    await page.keyboard.press('b');
    // Башня выбрана — в бою размещения нет, но выбор есть: клик по врагу всё равно выбирает врага.
    await page.locator('#panel .shop__item').first().click();
    const target = await page.evaluate(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []).filter((c) => c.x > 60)[0],
    );
    await page.mouse.click(target.x, target.y);
    expect((await uiState(page))?.creature, 'при справке и выбранной башне клик выбирает врага').toBe(target.id);
    // Escape снимает врага, башню, затем справку — слой «Где строить» гаснет.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const s = await uiState(page);
    expect([s?.creature, s?.selectedTower, s?.buildLayer]).toEqual([null, null, false]);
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
    const target = await page.evaluate(
      () => ((globalThis as HookGlobal).__antigen?.ui?.creatures() ?? []).filter((c) => c.x > 60)[0],
    );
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
