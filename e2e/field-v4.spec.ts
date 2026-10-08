/**
 * Поле «Препарата» в игре на ручном ходе кадров (`?frames=manual`, этап 5 переноса демо; D281,
 * D290, D291): кадр — функция сида, расстановки, тика и времени косметики, и проверяется это
 * побайтным равенством снимков, а не глазом.
 *
 * Что проверяется:
 * 1. два прогона одного забега до одного кадра волны дают один и тот же снимок сцены;
 * 2. «меньше движения»: на паузе тела не шевелятся — два снимка через секунду совпадают, а без режима
 *    различаются (тела живые);
 * 3. без скачков: за кадр 1/60 с нарисованное тело уходит от своего хода меньше чем на 0,8 px поля
 *    (метрика исследования v4), на ×1;
 * 4. вспышки одного источника — выстрел, попадание, прорыв — не чаще 2 Гц на ×1 и ×3 (C18.4, D290);
 * 5. остаток гибели живёт 1,2 с реального времени и на ×1, и на ×3 (D290).
 *
 * DOM страницы читается строками `evaluate`, как в `ui-v3.spec.ts`: корневой проект собирается без DOM.
 */
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';

/** Хук страницы — копия нужной части формы `AntigenHook` (`apps/game/src/e2e/parity.ts`). */
interface HookGlobal {
  __antigen?: {
    run?: {
      state: string;
      build(action: { type: 'build'; tower: string; cell: number }): string | null;
      ready(): Promise<void>;
    };
    ui?: {
      advance(frames: number, dtMs: number): Promise<void>;
      snapshot(): Promise<string>;
      poses(): { id: number; px: number; py: number; sx: number; sy: number; lead: number }[];
      worldStats(): {
        flashes: [string, number][];
        residues: [number, number][];
        tissueK: number;
        tissueTarget: number;
      } | null;
    };
  };
}

/** Сид забега и расстановка: одни на все проверки файла. */
const SEED = '3A7F19C2';

/** Кадр 1/60 с. */
const FRAME_MS = 1000 / 60;

/**
 * Потолок теста поля: сколько ждать, прежде чем признать его повисшим. С погружённой композицией (D322)
 * кадр закрашивает всё окно, и на раннере CI с программной отрисовкой тесты файла шли 1,4–2,0 мин против
 * 48–54 с до неё — прежние 120 с исчерпаны.
 */
const FIELD_TIMEOUT_MS = 240_000;

test.use({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });

/**
 * Открыть забег на ручном ходе кадров, дождаться ткани и начать волну против трёх башен.
 *
 * @param page страница
 * @param extra добавка к адресу
 * @param speed скорость волны
 * @param towers ставить ли башни: без них враги доходят до ядра и идут дольше
 */
async function startWave(page: Page, extra = '', speed = 1, towers = true): Promise<void> {
  await page.goto(`/?seed=${SEED}&frames=manual${extra}`);
  await page.waitForFunction(() => (globalThis as HookGlobal).__antigen?.ui !== undefined);
  // Ткань из Worker-а — той плотности, которую она догоняет при нынешнем масштабе поля: иначе снимок
  // зависел бы от того, успел ли чёткий растр прийти после растра 1×.
  await page.waitForFunction(() => {
    const st = (globalThis as HookGlobal).__antigen?.ui?.worldStats();
    return st !== null && st !== undefined && st.tissueK > 0 && st.tissueK >= st.tissueTarget;
  });
  await page.evaluate((build) => {
    const run = (globalThis as HookGlobal).__antigen?.run;
    if (build) {
      // Две башни — 220 АТФ из стартовых 300: хук держит бюджет панели (D253), и третья (комплемент,
      // 140) в долг не встала бы. Вспышки и попадания проверок дают макрофаг и нейтрофил.
      run?.build({ type: 'build', tower: 'tower:macrophage', cell: 1 * 24 + 4 });
      run?.build({ type: 'build', tower: 'tower:neutrophil', cell: 12 * 24 + 8 });
    }
    void run?.ready();
  }, towers);
  if (speed > 1) await page.click(`[data-hud="speed-${speed}"]`);
}

/**
 * Пройти кадры.
 *
 * @param page страница
 * @param frames сколько кадров
 */
async function advance(page: Page, frames: number): Promise<void> {
  await page.evaluate(({ n, dt }) => (globalThis as HookGlobal).__antigen?.ui?.advance(n, dt), {
    n: frames,
    dt: FRAME_MS,
  });
}

/**
 * Снимок сцены.
 *
 * @param page страница
 */
async function snapshot(page: Page): Promise<string> {
  return page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.snapshot() ?? Promise.resolve(''));
}

test('два прогона одного забега до одного кадра волны дают побайтно один снимок', async ({ browser }) => {
  test.setTimeout(FIELD_TIMEOUT_MS);
  const shots: string[] = [];
  for (let k = 0; k < 2; k++) {
    const page = await browser.newPage();
    await startWave(page);
    await advance(page, 420);
    shots.push(await snapshot(page));
    await page.close();
  }
  expect(shots[0].length, 'снимок не пустой').toBeGreaterThan(10_000);
  expect(shots[1] === shots[0], 'снимки двух прогонов совпадают').toBe(true);
});

test('«меньше движения»: тела идут ровно по своему ходу, без режима — блуждают; на паузе стоит всё', async ({
  browser,
}) => {
  test.setTimeout(FIELD_TIMEOUT_MS);
  // Наибольший отход нарисованного тела от места симуляции за 15 с волны — тела успевают дойти до
  // узких мест и изломов пути, px поля.
  // Тела на подводе ко входу (D322) — отдельно: их рисунок нарочно отстаёт от места ядра до двух клеток
  // вдоль сосуда, и в режиме «меньше движения» тоже — подвод идёт по пути, а не по времени.
  const drift = async (extra: string): Promise<{ off: number; lead: number; pausedSame: boolean }> => {
    const page = await browser.newPage();
    await startWave(page, extra);
    const { off, lead } = await page.evaluate(async (dt) => {
      const ui = (globalThis as HookGlobal).__antigen?.ui;
      if (ui === undefined) return { off: -1, lead: -1 };
      let worst = 0;
      let most = 0;
      for (let f = 0; f < 900; f++) {
        await ui.advance(1, dt);
        for (const p of ui.poses()) {
          if (p.lead > 0) most = Math.max(most, p.lead);
          else worst = Math.max(worst, Math.hypot(p.px - p.sx, p.py - p.sy));
        }
      }
      return { off: worst, lead: most };
    }, FRAME_MS);
    // Пауза (решение 28 журнала): кадр не меняется — ни ход, ни косметика.
    await page.click('[data-hud="play"]');
    await advance(page, 1);
    const a = await snapshot(page);
    await advance(page, 60);
    const b = await snapshot(page);
    await page.close();
    return { off, lead, pausedSame: a === b };
  };
  const reduced = await drift('&reduced=1');
  const live = await drift('&reduced=0');
  expect(reduced.off, 'в режиме «меньше движения» тело стоит на своём ходу').toBeLessThan(1e-6);
  // Подвод ко входу есть в обоих режимах и не длиннее двух клеток (D322).
  for (const r of [reduced, live]) {
    expect(r.lead, 'подвод ко входу, px поля').toBeGreaterThan(0);
    expect(r.lead).toBeLessThanOrEqual(64 + 1e-6);
  }
  expect(live.off, 'без режима тело блуждает поперёк хода (D291)').toBeGreaterThan(0.5);
  // …и недалеко: до 3 px поперёк и до 2,2 px продольного хода (D291), а не на толщину тела у стенки.
  expect(live.off, 'наибольший отход нарисованного тела от хода ядра, px поля').toBeLessThan(4);
  expect(reduced.pausedSame && live.pausedSame, 'на паузе кадр не меняется в обоих режимах').toBe(true);
});

test('тело качается и после поворота, а не только у входа (D291; ART, раздел 4.5)', async ({ page }) => {
  test.setTimeout(FIELD_TIMEOUT_MS);
  // Однажды тело после первого поворота плыло ровно: блуждание было ограничено стенкой сосуда и гасло
  // в ноль там, где враги шли по строме (баг, найденный владельцем). С D309 волна 1 — дикий тип без
  // генов маршрута, и он весь путь идёт по сосуду: ряд 2 или 13, поворот у столбца 20, столбец 20 до
  // ядра — по оси (D310). Поэтому здесь проверяется покачивание в сосуде после поворота, а не на
  // строме: блуждание не должно гаснуть и там. Башен нет: враги идут до ядра, и после поворота у
  // каждого есть секунды пути.
  //
  // Поворот узнаётся по накопленному углу хода ядра, а не по скачку курса за кадр. До D310 курс
  // ломался на 90° в один кадр; теперь тело на повороте стягивается к оси столбца 20, и ход ядра
  // поворачивает двумя шагами по 45° (восток → юго-восток → юг). Скачок больше 1,2 рад за кадр не
  // случается вовсе, и прежняя проверка не нашла бы ни одного поворота. По той же причине окно — 3 с,
  // а не 4: от конца поворота до ядра по оси столбца 20 около 3,8 с хода.
  await startWave(page, '', 1, false);
  const spans = await page.evaluate(async (dt) => {
    const ui = (globalThis as HookGlobal).__antigen?.ui;
    if (ui === undefined) return [];
    const track = new Map<
      number,
      { prev: { sx: number; sy: number } | null; dir: number | null; bend: number; lat: number[] }
    >();
    for (let f = 0; f < 1500; f++) {
      await ui.advance(1, dt);
      for (const p of ui.poses()) {
        let tr = track.get(p.id);
        if (tr === undefined) {
          tr = { prev: null, dir: null, bend: 0, lat: [] };
          track.set(p.id, tr);
        }
        if (tr.prev !== null) {
          const dx = p.sx - tr.prev.sx;
          const dy = p.sy - tr.prev.sy;
          if (Math.hypot(dx, dy) > 0.05) {
            const a = Math.atan2(dy, dx);
            if (tr.dir !== null) tr.bend += Math.abs(Math.atan2(Math.sin(a - tr.dir), Math.cos(a - tr.dir)));
            tr.dir = a;
            // боковой отход нарисованного тела от хода ядра — само покачивание; после поворота —
            // когда ход ядра накопил больше 1,2 рад (оба шага по 45°)
            if (tr.bend > 1.2) tr.lat.push(-(p.px - p.sx) * Math.sin(a) + (p.py - p.sy) * Math.cos(a));
          }
        }
        tr.prev = { sx: p.sx, sy: p.sy };
      }
      if ((globalThis as HookGlobal).__antigen?.run?.state !== 'wave' && f > 10) break;
    }
    const out: number[] = [];
    for (const tr of track.values()) if (tr.lat.length >= 180) out.push(Math.max(...tr.lat) - Math.min(...tr.lat));
    return out;
  }, FRAME_MS);
  // Проверка не пустая: тела прошли поворот и шли после него не меньше 3 с.
  expect(spans.length, 'тел, долго шедших после поворота').toBeGreaterThan(5);
  // Блуждание — до 3 px в обе стороны (D291): за 3 с и больше размах почти всегда больше 3 px.
  const still = spans.filter((s) => s < 2);
  expect(still, 'тела, которые после поворота почти не качаются (размах < 2 px)').toEqual([]);
});

test('без скачков на ×1: за кадр тело уходит от своего хода меньше чем на 0,8 px поля', async ({ page }) => {
  test.setTimeout(FIELD_TIMEOUT_MS);
  // Без башен: проверка про гладкость рисунка, а не про бой, и ей нужны тела, дошедшие до излома пути
  // (~340 тиков от входа). С двумя башнями и темпом выпуска D332 (группы идут через 100 тиков, а не через
  // 30) их выбивало раньше излома, и `bends` был нулевым: условие проверки зависело от баланса боя.
  await startWave(page, '', 1, false);
  const jump = await page.evaluate(async (dt) => {
    const ui = (globalThis as HookGlobal).__antigen?.ui;
    if (ui === undefined) return { worst: Infinity, pairs: 0, bends: 0, leads: 0 };
    let prev = new Map<number, { px: number; py: number; sx: number; sy: number; lead: number }>();
    // Курс хода по ядру у каждого тела и накопленный поворот: больше 60° — тело прошло излом пути.
    const course = new Map<number, number>();
    const turned = new Map<number, number>();
    let worst = 0;
    let pairs = 0;
    let bends = 0;
    let leads = 0;
    // 1500 кадров (25 с, 500 тиков), а не 900: с D309 дикий тип идёт по сосуду, и первый излом его
    // пути — поворот у столбца 20 после двадцати клеток ряда 2 или 13 (~340 тиков от входа). За 900
    // кадров (300 тиков) до излома не доходил никто, и проверка ниже стала бы пустой. На изломе тело
    // по D310 стягивается к оси столбца 20 — это тоже ход ядра, и рисунок обязан идти за ним без скачка.
    for (let f = 0; f < 1500; f++) {
      await ui.advance(1, dt);
      const cur = new Map(ui.poses().map((p) => [p.id, p]));
      for (const [id, a] of cur) {
        const b = prev.get(id);
        if (b === undefined) continue;
        // Подвод ко входу (D322) нарочно быстрее хода ядра: рисунок догоняет место ядра за 1,45 клетки.
        if (a.lead > 0 || b.lead > 0) {
          leads++;
          continue;
        }
        const drawn = Math.hypot(a.px - b.px, a.py - b.py);
        const sim = Math.hypot(a.sx - b.sx, a.sy - b.sy);
        worst = Math.max(worst, drawn - sim);
        pairs++;
        if (sim > 1e-6) {
          const h = Math.atan2(a.sy - b.sy, a.sx - b.sx);
          const was = course.get(id);
          if (was !== undefined) {
            const sum = (turned.get(id) ?? 0) + Math.abs(Math.atan2(Math.sin(h - was), Math.cos(h - was)));
            turned.set(id, sum);
          }
          course.set(id, h);
        }
      }
      prev = cur;
      if ((globalThis as HookGlobal).__antigen?.run?.state !== 'wave' && f > 10) break;
    }
    for (const sum of turned.values()) if (sum > Math.PI / 3) bends++;
    return { worst, pairs, bends, leads };
  }, FRAME_MS);
  // Проверка не пустая: тел в кадрах много, и изломы пути среди пройденного есть.
  expect(jump.pairs, 'пар кадров одного тела').toBeGreaterThan(1000);
  expect(jump.bends, 'тел, прошедших излом пути').toBeGreaterThan(0);
  expect(jump.leads, 'пар кадров на подводе ко входу — они не в счёт').toBeGreaterThan(0);
  expect(jump.worst, 'наибольший скачок сверх своего хода, px поля').toBeLessThan(0.8);
});

for (const speed of [1, 3]) {
  test(`×${speed}: вспышки источника не чаще 2 Гц, остаток гибели живёт 1,2 с реального времени`, async ({ page }) => {
    test.setTimeout(FIELD_TIMEOUT_MS);
    await startWave(page, '', speed);
    await advance(page, 900);
    const st = await page.evaluate(() => (globalThis as HookGlobal).__antigen?.ui?.worldStats() ?? null);
    expect(st).not.toBeNull();
    const bySource = new Map<string, number[]>();
    for (const [src, t] of st?.flashes ?? []) bySource.set(src, [...(bySource.get(src) ?? []), t]);
    let gap = Infinity;
    for (const times of bySource.values())
      for (let i = 1; i < times.length; i++) gap = Math.min(gap, times[i] - times[i - 1]);
    // Проверка не пустая: башни стреляли и попадали, и хотя бы один источник вспыхнул дважды.
    expect(st?.flashes.length ?? 0, 'вспышек показано').toBeGreaterThan(3);
    expect(
      [...bySource.keys()].some((k) => k.startsWith('hit:')),
      'попадания показаны',
    ).toBe(true);
    expect(gap, 'хотя бы один источник вспыхнул дважды').toBeLessThan(Infinity);
    expect(gap, 'наименьший промежуток вспышек одного источника, с').toBeGreaterThanOrEqual(0.5 - 1e-6);
    const lives = (st?.residues ?? []).map(([a, b]) => b - a);
    expect(lives.length, 'остатков гибели дожило до угасания').toBeGreaterThan(0);
    // 1,2 с по кадрам 1/60: угасание замечается кадром позже — 1,2 ≤ жизнь < 1,2 + кадр.
    for (const life of lives) {
      expect(life).toBeGreaterThanOrEqual(1.2 - 1e-6);
      expect(life).toBeLessThan(1.2 + FRAME_MS / 1000 + 1e-6);
    }
  });
}
