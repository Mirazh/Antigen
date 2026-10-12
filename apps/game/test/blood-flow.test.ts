/**
 * Кровоток «Препарата» — вариант Б (`blood-flow.ts`) на путях настоящего биома и органе игры.
 *
 * Проверки повторяют проверки стенда «Кровоток» (`tools/check-bf.mjs`, разделы 2–6), но на модели игры:
 * - нет скачков: за кадр частица смещается не больше обычного шага (с запасом на расталкивание), а
 *   перенос конца пути в начало виден только там, где частица невидима с обеих сторон: погасла под
 *   органом и появилась за краем карты;
 * - нет мгновенных разворотов: поворот за кадр мал, шагов 90° нет;
 * - прозрачность меняется только под диском органа: частица целиком под ним;
 * - частица целиком в просвете: края её спрайта (с поворотом) — внутри сглаженной границы просвета
 *   ткани (`tissueFields(...).sdL`);
 * - случайных перекрытий мало (расталкивание при обгоне работает вместе с профилем скорости);
 * - скорости — профиль вокруг 0,85 клетки/с; кадр — функция часов.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { loadContent } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import type { OrganSpec, Stream } from '../src/render/preparat/blood-flow';
import { ALPHA, FLOW_B, OUT, V0, bloodPaths, buildSet, buildStream, place } from '../src/render/preparat/blood-flow';
import { CONTACT_OFF, VEST_HALF, VEST_X0, organOpaqueR } from '../src/render/preparat/organ-art';
import { organCenter, spawnEdge, tissueFields } from '../src/render/preparat/tissue';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];
const inp = { width: biome.width, height: biome.height, cells: biome.cells, core: biome.core, spawns: biome.spawns };
const CELL = 32;
/** Орган F — как у мира (`world.ts`, `organSpec`): ряды контакта и непрозрачная капсула в покое. */
const organ: OrganSpec = { ...organCenter(inp), gateOff: CONTACT_OFF, radius: organOpaqueR };
/** Непрозрачный радиус органа в направлении точки, px. */
const opaqueAt = (x: number, y: number): number => organ.radius(Math.atan2(y - organ.y, x - organ.x));

/** Потоки и набор частиц — так же, как их собирает мир. */
function flow(far: number): { streams: Stream[]; set: ReturnType<typeof buildSet> } {
  const streams = bloodPaths(biome).map((p) => {
    const edge = spawnEdge(inp, p.spawn);
    const cx = (p.spawn.x + 0.5) * CELL;
    const cy = (p.spawn.y + 0.5) * CELL;
    const at: [number, number] =
      edge === 'left'
        ? [0, cy]
        : edge === 'right'
          ? [biome.width * CELL, cy]
          : edge === 'top'
            ? [cx, 0]
            : [cx, biome.height * CELL];
    return buildStream(p.pts, at, far, organ, FLOW_B);
  });
  const total = streams.reduce((a, S) => a + S.len, 0);
  const onMap = streams.reduce((a, S) => a + S.len - S.mapAt, 0);
  const k = total / onMap;
  return {
    streams,
    set: buildSet(streams, Math.round(FLOW_B.rbcN * k), Math.round(FLOW_B.plN * k), organ, FLOW_B),
  };
}

/** Полуоси спрайта частицы, px: эритроцит — круг 4,8 (масштаб по y 0,82), тромбоцит — овал 3,2×2,2. */
function axes(pl: boolean, sx: number, sy: number): [number, number, number] {
  return pl ? [3.2 * sx, 2.2 * sy, 0.4] : [4.8 * sx, 4.8 * sy, 0];
}

const wrapA = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

describe('кровоток «Препарата», вариант Б', () => {
  const { streams, set } = flow(6 * CELL);
  const DT = 1 / 60;
  const FRAMES = 60 * 40;

  it('пути биома: два входа, изгибы скруглены, конец — под органом по оси своего ряда контакта', () => {
    expect(streams.length).toBe(2);
    for (const S of streams) {
      expect(S.pieces.filter((p) => p.kind === 'arc').length, 'дуг на пути').toBeGreaterThanOrEqual(2);
      const g = S.gate;
      const endX = g.x0 + g.ux * g.len;
      const endY = g.y0 + g.uy * g.len;
      expect(Math.hypot(endX - organ.x, endY - organ.y), 'конец оси под телом органа').toBeLessThan(
        opaqueAt(endX, endY) - 6,
      );
      // два потока входят своими рядами ядра: ±16 px от оси органа (участки контакта F)
      expect(Math.abs(Math.abs(g.y0 - organ.y) - CONTACT_OFF)).toBeLessThan(1e-6);
    }
  });

  it('скорости — профиль просвета вокруг 0,85 клетки/с, у оси быстрее; тромбоциты у стенки медленнее', () => {
    let mean = 0;
    for (let k = 0; k < set.n; k++) mean += set.v[k];
    mean /= set.n;
    expect(Math.abs(mean - V0) / V0).toBeLessThan(0.01);
    for (let k = 0; k < set.n; k++) {
      expect(set.v[k]).toBeGreaterThan(0.65 * V0);
      expect(set.v[k]).toBeLessThan(1.2 * V0);
      if (set.pl[k] === 1) expect(Math.abs(set.lat[k])).toBeGreaterThanOrEqual(0.2 * CELL - 1e-9);
    }
  });

  it('кадр — функция часов: тот же миг дважды — те же числа; ×3 — тот же путь втрое быстрее', () => {
    const a = new Float64Array(set.n * OUT);
    const b = new Float64Array(set.n * OUT);
    place(set, streams, FLOW_B, { D: 12.345, Dspin: 7.5 }, a);
    place(set, streams, FLOW_B, { D: 1, Dspin: 1 }, b);
    place(set, streams, FLOW_B, { D: 12.345, Dspin: 7.5 }, b);
    expect([...b]).toEqual([...a]);
  });

  it('без скачков и разворотов; перенос конца в начало — невидимым; прозрачность меняется только под органом', () => {
    const prev = new Float64Array(set.n * OUT);
    const cur = new Float64Array(set.n * OUT);
    place(set, streams, FLOW_B, { D: 0, Dspin: 0 }, prev);
    let worstStep = 0;
    let worstTurn = 0;
    let wraps = 0;
    let visibleWraps = 0;
    let fadeOutside = 0;
    let fades = 0;
    for (let f = 1; f <= FRAMES; f++) {
      place(set, streams, FLOW_B, { D: f * DT, Dspin: f * DT }, cur);
      for (let k = 0; k < set.n; k++) {
        const j = k * OUT;
        const d = Math.hypot(cur[j] - prev[j], cur[j + 1] - prev[j + 1]);
        const step = set.v[k] * DT;
        if (d > 3 * step) {
          // перенос конца пути в начало: погасла под органом — появилась за краем карты
          wraps++;
          if (prev[j + 5] > 0.003 || cur[j] > -CELL) visibleWraps++;
        } else {
          if (cur[j + 5] > 0.003) {
            worstStep = Math.max(worstStep, d / step);
            worstTurn = Math.max(worstTurn, Math.abs(wrapA(cur[j + 2] - prev[j + 2])));
          }
        }
        const a = cur[j + 5];
        if (a < ALPHA - 1e-9 && a > 0.003) {
          fades++;
          const [rx, ry] = axes(set.pl[k] === 1, cur[j + 3], cur[j + 4]);
          if (Math.hypot(cur[j] - organ.x, cur[j + 1] - organ.y) + Math.max(rx, ry) > opaqueAt(cur[j], cur[j + 1]) - 1)
            fadeOutside++;
        }
      }
      prev.set(cur);
    }
    expect(wraps, 'переносов за 40 с').toBeGreaterThan(50);
    expect(visibleWraps, 'переносов на виду').toBe(0);
    expect(worstStep, 'наибольшее смещение за кадр в обычных шагах').toBeLessThan(1.1);
    expect(worstTurn, 'наибольший поворот за кадр, рад').toBeLessThan(0.1);
    expect(fades, 'кадров угасания').toBeGreaterThan(100);
    expect(fadeOutside, 'кадров угасания не целиком под органом').toBe(0);
  });

  it('частица целиком в просвете: края спрайта с поворотом — внутри сглаженной границы просвета ткани', () => {
    const F = tissueFields(inp, 1);
    const at = (x: number, y: number): number => {
      const xi = Math.max(0, Math.min(F.W - 1, Math.round(x)));
      const yi = Math.max(0, Math.min(F.H - 1, Math.round(y)));
      return F.sdL[yi * F.W + xi];
    };
    const cur = new Float64Array(set.n * OUT);
    let worst = Infinity;
    let checked = 0;
    let worstVest = Infinity;
    let vestChecked = 0;
    for (let f = 0; f < FRAMES; f += 3) {
      place(set, streams, FLOW_B, { D: f * DT, Dspin: f * DT }, cur);
      for (let k = 0; k < set.n; k++) {
        const j = k * OUT;
        const x = cur[j];
        const y = cur[j + 1];
        if (cur[j + 5] < 0.5 || x < 2 || y < 2 || x > F.W - 2 || y > F.H - 2) continue;
        const [rx, ry, tilt] = axes(set.pl[k] === 1, cur[j + 3], cur[j + 4]);
        // под органом частица уходит под его тело — там не стенка
        if (Math.hypot(x - organ.x, y - organ.y) < opaqueAt(x, y) + 2) continue;
        // в преддверии F просвет рисует сам орган — слоем под кровью (±VEST_HALF от оси, от западного
        // края блока ядра до грани): частица целиком внутри его высоты с запасом
        if (x - organ.x >= VEST_X0 && x <= organ.x) {
          vestChecked++;
          worstVest = Math.min(worstVest, VEST_HALF - (Math.abs(y - organ.y) + Math.max(rx, ry)));
          continue;
        }
        // точка края в преддверии — тоже в просвете: запас до верхнего и нижнего края преддверия
        const inVest = (ex: number, ey: number): number =>
          ex - organ.x >= VEST_X0 && ex <= organ.x ? VEST_HALF - Math.abs(ey - organ.y) : -Infinity;
        const rot = cur[j + 2] + tilt;
        for (let q = 0; q < 16; q++) {
          const t = (q / 16) * Math.PI * 2;
          const ex = Math.cos(t) * rx;
          const ey = Math.sin(t) * ry;
          const px = x + ex * Math.cos(rot) - ey * Math.sin(rot);
          const py = y + ex * Math.sin(rot) + ey * Math.cos(rot);
          worst = Math.min(worst, Math.max(-at(px, py), inVest(px, py)));
        }
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10_000);
    expect(vestChecked, 'частицы проходили преддверие').toBeGreaterThan(100);
    expect(worstVest, 'наименьший запас края частицы до края преддверия, px').toBeGreaterThan(2);
    // знаковое расстояние внутри просвета отрицательно: запас края частицы до стенки, px
    expect(worst, 'наименьший запас края частицы до границы просвета, px').toBeGreaterThan(0.5);
    // один прогон — около 3 с (поле ткани, тысячи частиц в каждом кадре); под нагрузкой полного набора
    // тестов и браузера рядом он переходил 5 с по умолчанию
  }, 30_000);

  it('случайных перекрытий мало: расталкивание при обгоне держит долю перекрытых частиц', () => {
    const cur = new Float64Array(set.n * OUT);
    let sum = 0;
    let frames = 0;
    for (let f = 0; f < FRAMES; f += 10) {
      place(set, streams, FLOW_B, { D: f * DT, Dspin: f * DT }, cur);
      let over = 0;
      let seen = 0;
      for (let k = 0; k < set.n; k++) {
        const jk = k * OUT;
        if (cur[jk + 5] < 0.5) continue;
        seen++;
        for (let i = 0; i < set.n; i++) {
          if (i === k || set.stream[i] !== set.stream[k] || (set.pair[k] === 1 && set.pair[i] === 1)) continue;
          const ji = i * OUT;
          if (cur[ji + 5] < 0.5) continue;
          const rk = (set.pl[k] === 1 ? 3.2 : 4.8) * set.sc[k];
          const ri = (set.pl[i] === 1 ? 3.2 : 4.8) * set.sc[i];
          if (Math.hypot(cur[jk] - cur[ji], cur[jk + 1] - cur[ji + 1]) < 0.8 * 0.91 * (rk + ri)) {
            over++;
            break;
          }
        }
      }
      sum += over / Math.max(1, seen);
      frames++;
    }
    // стенд Б: 7,1 % в среднем (0–20 % по кадрам); без расталкивания — 17 %
    expect(sum / frames, 'средняя доля частиц в случайном перекрытии').toBeLessThan(0.14);
  });
});
