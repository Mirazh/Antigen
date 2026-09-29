/**
 * Экран загрузки (D323): колония дробящихся плавает и растёт делением — модель `Colony` и монтаж экрана
 * без холста.
 *
 * Проверяется то, что видно глазом:
 * - колония растёт от одной клетки до шестнадцати, взгляд уходит в одну, и цикл начинается снова без шва;
 * - клетки плавают (живые, но не мечутся), сталкиваются и не проходят друг сквозь друга;
 * - колония всегда в кадре, взгляд плывёт, а не прыгает;
 * - тела не просвечивают и не мигают: рисунок, проявляющийся поверх, всегда лежит на непрозрачном теле.
 */
import paletteStainJson from '@antigen/content/data/palette-stain.json';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadPalette } from '../src/render/palette';
import type { ColonyScene } from '../src/ui/loader';
import {
  COLLIDE_R,
  COLONY_MAX,
  Colony,
  DIVIDE_S,
  FRAME_H,
  FRAME_W,
  PART_S,
  STEP_S,
  UNIT,
  mountLoader,
} from '../src/ui/loader';

/**
 * Прогнать колонию до конца первого цикла, собирая кадры.
 *
 * @param seed сид колонии
 */
function run(seed = 1): { frames: ColonyScene[]; counts: number[]; colony: Colony } {
  const colony = new Colony(seed);
  const frames: ColonyScene[] = [colony.scene()];
  const counts: number[] = [colony.count];
  for (let i = 0; i < 60 * 90 && colony.cycles === 0; i++) {
    colony.step(STEP_S);
    frames.push(colony.scene());
    counts.push(colony.count);
  }
  return { frames, counts, colony };
}

const R = run();

describe('колония дробящихся', () => {
  it('растёт от одной клетки до шестнадцати, потом снова одна — цикл замкнут', () => {
    expect(R.colony.cycles, 'цикл кончился').toBe(1);
    expect(R.counts[0]).toBe(1);
    expect(Math.max(...R.counts)).toBe(COLONY_MAX);
    // до взгляда в клетку клеток только прибавляется
    const top = R.counts.indexOf(COLONY_MAX);
    for (let i = 1; i <= top; i++) expect(R.counts[i]).toBeGreaterThanOrEqual(R.counts[i - 1]);
    expect(R.counts[R.counts.length - 1], 'после цикла — одна клетка').toBe(1);
    // деление неторопливое: цикл не короткий, но и не бесконечный
    expect(DIVIDE_S).toBeGreaterThanOrEqual(0.9);
    expect(R.colony.time, 'длина цикла, с').toBeGreaterThan(8);
    expect(R.colony.time).toBeLessThan(30);
  });

  it('при одном сиде колония та же', () => {
    const a = new Colony(7);
    const b = new Colony(7);
    for (let i = 0; i < 600; i++) {
      a.step(STEP_S);
      b.step(STEP_S);
    }
    expect(b.scene()).toEqual(a.scene());
  });

  it('клетки живые: плавают и поворачиваются, но не мечутся', () => {
    const c = new Colony(1);
    const s0 = c.scene().bodies[0];
    let path = 0;
    let prev = s0;
    // первая секунда — одна клетка в покое
    for (let i = 0; i < 60; i++) {
      c.step(STEP_S);
      const b = c.scene().bodies[0];
      path += Math.hypot(b.x - prev.x, b.y - prev.y);
      prev = b;
    }
    expect(path, 'путь клетки за секунду, радиусов доли').toBeGreaterThan(0.05);
    expect(path).toBeLessThan(1.2);
    expect(Math.abs(prev.rot - s0.rot), 'поворот за секунду, рад').toBeGreaterThan(0.005);
  });

  it('коллайдер: тела не заходят друг в друга, капсулы — только у сестёр сразу после деления', () => {
    const c = new Colony(1);
    const smooth = (v: number): number => {
      const k = Math.max(0, Math.min(1, v));
      return k * k * (3 - 2 * k);
    };
    let bodies = 0;
    let capsules = 0;
    let contacts = 0;
    for (let i = 0; i < 60 * 90 && c.cycles === 0; i++) {
      c.step(STEP_S);
      const all = c.circlesOf();
      for (let a = 0; a < all.length; a++) {
        for (let b = a + 1; b < all.length; b++) {
          const A = all[a];
          const B = all[b];
          // сёстры рождаются, касаясь долями, и за `PART_S` расходятся до капсул
          const sisters = A.sib === B.id && B.sib === A.id;
          const allow = sisters ? (2 * COLLIDE_R - 2) * (1 - smooth((c.time - A.born) / PART_S)) : 0;
          for (const [ax, ay] of A.circles) {
            for (const [bx, by] of B.circles) {
              const d = Math.hypot(bx - ax, by - ay);
              if (d < 2 * COLLIDE_R + 0.02) contacts++;
              // тела (доли радиусом 1) не пересекаются никогда
              bodies = Math.max(bodies, 2 - d);
              capsules = Math.max(capsules, 2 * COLLIDE_R - allow - d);
            }
          }
        }
      }
    }
    expect(contacts, 'клетки соприкасаются — коллайдеру есть что делать').toBeGreaterThan(100);
    expect(bodies, 'наибольший заход тела в тело, радиусов доли').toBeLessThanOrEqual(0.01);
    expect(capsules, 'наибольшее лишнее перекрытие капсул, радиусов доли').toBeLessThanOrEqual(0.02);
  });

  it('разрыв: перемычка сходится в точку, тело подменяется двумя клетками на месте долей, и они отрываются', () => {
    const c = new Colony(1);
    let prev = c.scene();
    let births = 0;
    const watch: { a: string; b: string; t: number; gap: number }[] = [];
    const turn = (x: number, y: number): number => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)));
    for (let i = 0; i < 60 * 90 && c.cycles === 0; i++) {
      c.step(STEP_S);
      const cur = c.scene();
      for (const sp of prev.bodies.filter((b) => b.kind === 'split' && b.layer === 0)) {
        if (cur.bodies.some((b) => b.key === sp.key)) continue;
        births++;
        // последний кадр деления: доли касаются, перемычка — точка
        expect(sp.d, 'доли разошлись до касания').toBeGreaterThan(1.98);
        expect(sp.k, 'перемычка сошлась').toBeLessThan(0.01);
        const ux = (Math.cos(sp.rot) * sp.d) / 2;
        const uy = (Math.sin(sp.rot) * sp.d) / 2;
        const near = (x: number, y: number) =>
          cur.bodies.find((b) => b.kind === 'rest' && b.layer === 0 && Math.hypot(b.x - x, b.y - y) < 0.05);
        const back = near(sp.x - ux, sp.y - uy);
        const front = near(sp.x + ux, sp.y + uy);
        expect(back !== undefined && front !== undefined, 'дочерние — на месте долей').toBe(true);
        if (back === undefined || front === undefined) continue;
        // тот же поворот и те же пятна: задняя доля — пятно задней, передняя — передней
        expect([back.nuc, front.nuc]).toEqual([1, 0]);
        expect(turn(back.rot, sp.rot)).toBeLessThan(0.02);
        expect(turn(front.rot, sp.rot)).toBeLessThan(0.02);
        watch.push({ a: back.key, b: front.key, t: c.time, gap: -Infinity });
      }
      // наибольший зазор между капсулами сестёр за первую секунду после разрыва
      for (const w of watch) {
        if (c.time - w.t > 1) continue;
        const A = cur.bodies.find((b) => b.key === w.a && b.layer === 0);
        const B = cur.bodies.find((b) => b.key === w.b && b.layer === 0);
        if (A !== undefined && B !== undefined && A.kind === 'rest' && B.kind === 'rest') {
          w.gap = Math.max(w.gap, Math.hypot(A.x - B.x, A.y - B.y) - 2 * COLLIDE_R);
        }
      }
      prev = cur;
    }
    expect(births, 'делений за цикл').toBeGreaterThanOrEqual(COLONY_MAX - 1);
    // Сёстры отрываются: за первую секунду между их капсулами открывается зазор. Первое деление идёт на
    // свободном месте — отрыв там явный; в колонии сёстры упираются в соседей, но и там зазор есть.
    const gaps = watch.map((w) => w.gap);
    expect(gaps[0], 'зазор после первого деления, радиусов доли').toBeGreaterThan(0.6);
    const sorted = gaps.filter((g) => g > -Infinity).sort((x, y) => x - y);
    expect(sorted[Math.floor(sorted.length / 2)], 'медианный зазор между сёстрами, радиусов доли').toBeGreaterThan(
      0.15,
    );
  });

  it('колония в кадре, взгляд плывёт, тела не прыгают', () => {
    let worstView = 0;
    let worstZoom = 0;
    let worstMove = 0;
    let outside = 0;
    for (let i = 1; i < R.frames.length; i++) {
      const a = R.frames[i - 1];
      const b = R.frames[i];
      worstView = Math.max(worstView, Math.hypot(a.view.x - b.view.x, a.view.y - b.view.y) * a.view.zoom);
      worstZoom = Math.max(worstZoom, Math.abs(a.view.zoom - b.view.zoom));
      const pa = new Map(a.bodies.filter((x) => x.layer === 0).map((x) => [`${x.key}:${x.kind}`, x]));
      for (const x of b.bodies) {
        const y = pa.get(`${x.key}:${x.kind}`);
        if (x.layer === 0 && y !== undefined) {
          worstMove = Math.max(worstMove, Math.hypot(x.x - y.x, x.y - y.y) * b.view.zoom);
        }
        // гаснущие соседи, когда взгляд уходит в одну клетку, уходят за край — и растворяются в краях кадра
        if (x.layer !== 0 || x.alpha < 1) continue;
        // тело с капсулой — в кадре, с запасом на то, что взгляд догоняет колонию
        const sx = Math.abs(x.x - b.view.x) * b.view.zoom + (x.kind === 'split' ? (x.d / 2) * b.view.zoom : 0);
        const sy = Math.abs(x.y - b.view.y) * b.view.zoom;
        if (sx + b.view.zoom > FRAME_W / 2 + 6 || sy + b.view.zoom > FRAME_H / 2 + 6) outside++;
      }
    }
    expect(outside, 'кадров, где тело вышло за кадр').toBe(0);
    expect(worstView, 'сдвиг взгляда за кадр, CSS px').toBeLessThan(4);
    expect(worstZoom, 'смена масштаба за кадр, CSS px на радиус доли').toBeLessThan(0.6);
    expect(worstMove, 'сдвиг тела за кадр, CSS px').toBeLessThan(3);
  });

  it('тела не просвечивают и не мигают: рисунок поверх лежит на непрозрачном теле, гаснут плавно', () => {
    let overlays = 0;
    let worstAlpha = 0;
    for (let i = 1; i < R.frames.length; i++) {
      const a = R.frames[i - 1];
      const b = R.frames[i];
      for (const o of b.bodies.filter((x) => x.layer === 1)) {
        overlays++;
        const under = b.bodies.some(
          (u) =>
            u.layer === 0 &&
            u.alpha >= o.alpha - 1e-9 &&
            (Math.hypot(u.x - o.x, u.y - o.y) < 1e-9 ||
              (u.kind === 'split' && Math.abs(Math.hypot(u.x - o.x, u.y - o.y) - u.d / 2) < 1e-9)),
        );
        expect(under, `рисунок ${o.key} ${o.kind} лежит на непрозрачном теле`).toBe(true);
      }
      const pa = new Map(a.bodies.filter((x) => x.layer === 0).map((x) => [`${x.key}:${x.kind}`, x.alpha]));
      for (const x of b.bodies.filter((y) => y.layer === 0)) {
        const y = pa.get(`${x.key}:${x.kind}`);
        if (y !== undefined) worstAlpha = Math.max(worstAlpha, Math.abs(x.alpha - y));
      }
    }
    expect(overlays, 'смен рисунка за цикл').toBeGreaterThan(0);
    expect(worstAlpha, 'скачок непрозрачности тела за кадр').toBeLessThan(0.1);
  });

  it('без шва: в конце цикла одна клетка в центре кадра начального размера, и колония растёт снова', () => {
    const end = R.frames[R.frames.length - 1];
    const vis = end.bodies.filter((b) => b.alpha > 0.01);
    expect(vis).toHaveLength(1);
    expect((vis[0].x - end.view.x) * end.view.zoom).toBeCloseTo(0, 1);
    expect((vis[0].y - end.view.y) * end.view.zoom).toBeCloseTo(0, 1);
    expect(end.view.zoom).toBeCloseTo(UNIT, 3);
    const c = R.colony;
    for (let i = 0; i < 60 * 8; i++) c.step(STEP_S);
    expect(c.count, 'второй цикл: колония снова делится').toBeGreaterThan(1);
  });
});

describe('экран загрузки', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // под jsdom холста нет: модель проверена выше, здесь — только разметка и уход экрана
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('экран в слое экранов с подписью; по готовности гаснет и уходит из DOM', () => {
    const host = document.createElement('div');
    const loader = mountLoader(host, { pal: loadPalette(paletteStainJson), reduced: true, label: 'Готовим препарат…' });
    const root = host.querySelector<HTMLElement>('[data-screen="loading"]');
    expect(root?.getAttribute('role')).toBe('status');
    expect(root?.querySelector('.loader__text')?.textContent).toBe('Готовим препарат…');
    expect(root?.querySelector('canvas')?.getAttribute('aria-hidden')).toBe('true');
    loader.done();
    expect(root?.dataset.done).toBe('true');
    vi.advanceTimersByTime(399);
    expect(host.contains(root ?? null)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(host.querySelector('[data-screen="loading"]')).toBeNull();
    // повторный вызов ничего не ломает
    loader.done();
  });
});
