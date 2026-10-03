/**
 * Орган F по данным игры (`organ-model.ts`, D325) — на настоящей волне ядра без башен: тела
 * прорываются, HP ядра падает до нуля.
 *
 * Эталоны — ядро и правила игры, а не сама модель:
 * - уровень — пороги `presentation.json` по HP ядра после тика (`organState`, D286), уничтоженный —
 *   ровно при нуле;
 * - урон долей — `lobeDamage` от прорывов с последнего полного HP, угол входа — место ядра тела тиком
 *   раньше прорыва; восстановление HP очаги убирает, перенос — нет;
 * - реакция — у участка контакта ряда тела: тело пришло севернее оси органа — участок северный;
 * - переход в уничтоженный вид — один раз, за 0,6 с, монотонно; прорывы при нуле — только реакция;
 * - канвы перерисовываются только при смене рисунка, жизнь и вдавливание — поза сетки: контур позы —
 *   капсула мига, а нарисованный контур (по UV) — капсула рисунка.
 */
import presentationJson from '@antigen/content/data/presentation.json';
import type { Layout } from '@antigen/core';
import { CreatureColumn, EVENT_STRIDE, EventType, startWave, stepWave, waveOver } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { organState } from '../src/render/preparat/bodies';
import {
  LOBES,
  ORGAN_HALF,
  ORGAN_SCALE,
  ORGAN_SECTORS,
  OrganRig,
  RIG_BAND,
  RIG_CAPSULE,
  RIG_INNER,
  RIG_RINGS,
  capsuleRF,
  lobeDamage,
  lobeDepthF,
  lobeInnerF,
} from '../src/render/preparat/organ-art';
import { FALL_S, OrganModel, breachSide } from '../src/render/preparat/organ-model';
import { organCenter } from '../src/render/preparat/tissue';
import { SPEC, biome, content } from './combat-scene';

const TH = presentationJson.coreStates;
const MAX = content.tuning.run.coreHp;
/** Единиц ядра на px поля: клетка — 1024 единицы и 32 px. */
const UNITS_PER_PX = 32;
const DT = 1 / 20;

const inp = { width: biome.width, height: biome.height, cells: biome.cells, core: biome.core, spawns: biome.spawns };
const C = organCenter(inp);
const EMPTY: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };

interface Leak {
  tick: number;
  dx: number;
  dy: number;
  damage: number;
  hpLeft: number;
}

/** Волна без башен: прорывы с местом ядра тела тиком раньше и HP ядра после каждого тика. */
function leaks(coreHp?: number): { list: Leak[]; hp: number[] } {
  const state = startWave(content, EMPTY, SPEC, 0x51a7, coreHp);
  const cols = state.creatures.columns;
  const list: Leak[] = [];
  const hp: number[] = [];
  while (!waveOver(state)) {
    const before = new Map<number, [number, number]>();
    for (let s = 0; s < state.creatures.count; s++) {
      if (state.occupied[s] === 0) continue;
      before.set(cols[CreatureColumn.id][s], [
        cols[CreatureColumn.x][s] / UNITS_PER_PX,
        cols[CreatureColumn.y][s] / UNITS_PER_PX,
      ]);
    }
    const from = state.eventCount;
    stepWave(state, [], 1);
    for (let i = from; i < state.eventCount; i++) {
      const at = i * EVENT_STRIDE;
      if (state.events[at + 1] !== EventType.LEAK) continue;
      const p = before.get(state.events[at + 2]);
      if (p === undefined) continue;
      list.push({
        tick: state.events[at],
        dx: p[0] - C.x,
        dy: p[1] - C.y,
        damage: state.events[at + 4],
        hpLeft: state.events[at + 5],
      });
    }
    hp.push(Math.max(0, state.coreHp));
  }
  return { list, hp };
}

describe('орган F по данным игры (D325)', () => {
  const { list, hp } = leaks();

  it('сцена: прорывы с обоих рядов, HP ядра доходит до нуля и прорывы при нуле есть', () => {
    expect(list.length).toBeGreaterThan(10);
    expect(list.some((l) => l.dy < 0)).toBe(true);
    expect(list.some((l) => l.dy > 0)).toBe(true);
    expect(Math.min(...hp)).toBe(0);
    expect(list.some((l) => l.hpLeft === 0 && l.damage >= 0)).toBe(true);
  });

  it('уровень — пороги игры по HP ядра; ноль — один раз, переход 0,6 с монотонно; урон долей — lobeDamage', () => {
    const m = new OrganModel();
    const entries: { a: number; damage: number }[] = [];
    let k = 0;
    let fallPrev = 0;
    let zeroAt: number | null = null;
    for (let t = 0; t < hp.length; t++) {
      const P = t * DT;
      for (; k < list.length && list[k].tick === t; k++) {
        const l = list[k];
        m.onLeak(l.dx, l.dy, l.damage, P, true);
        if (l.damage > 0) entries.push({ a: Math.atan2(l.dy, l.dx), damage: l.damage });
      }
      const f = m.frame(hp[t], MAX, TH, P, false, 1);
      const pm = Math.trunc((hp[t] * 1000) / MAX);
      const want = hp[t] === 0 ? 'destroyed' : organState(pm, TH.damagedBelowPermille, TH.criticalAtOrBelowPermille);
      expect(f.st.level, `тик ${t}, HP ${hp[t]}`).toBe(want);
      // урон долей — общая функция исследования от тех же прорывов (полного HP в волне нет — со старта),
      // с шагом 0,01
      expect(f.st.lobes).toEqual(lobeDamage(entries, MAX - hp[t], MAX).map((x) => Math.round(x * 100) / 100));
      if (hp[t] === 0) {
        zeroAt ??= P;
        expect(f.st.fall, 'оседание монотонно').toBeGreaterThanOrEqual(fallPrev);
        const exact = Math.min(1, (P - zeroAt) / FALL_S);
        expect(Math.abs(f.st.fall - exact)).toBeLessThanOrEqual(0.025 + 1e-9);
        expect(f.st.life, 'у уничтоженного жизни нет').toBeNull();
        fallPrev = f.st.fall;
      } else expect(f.st.fall).toBe(0);
    }
    expect(zeroAt).not.toBeNull();
    expect(fallPrev, 'переход завершён').toBe(1);
  });

  it('реакция — у участка контакта ряда тела; яркий серп — только у прорыва, прошедшего ограничитель', () => {
    for (const l of list.slice(0, 20)) {
      const m = new OrganModel();
      m.onLeak(l.dx, l.dy, l.damage, 0, false);
      const f = m.frame(MAX - 1, MAX, TH, 0.1, false, 1);
      expect(f.st.hits).toHaveLength(1);
      // тело с запада: участок — на грани, по свою сторону от оси (север — sin < 0)
      expect(Math.sign(Math.sin(f.st.hits[0].a)), `dy ${l.dy}`).toBe(Math.sign(l.dy));
      expect(Math.cos(f.st.hits[0].a)).toBeLessThan(0);
      expect(f.sickles, 'без ограничителя — без яркого серпа').toHaveLength(0);
      expect(breachSide(l.dx, l.dy)).toBe(l.dy < 0 ? 'n' : 's');
    }
    const m = new OrganModel();
    m.onLeak(list[0].dx, list[0].dy, 1, 0, true);
    expect(m.frame(MAX - 1, MAX, TH, 0.2, false, 1).sickles).toHaveLength(1);
    // реакция живёт 0,4 с
    expect(m.frame(MAX - 1, MAX, TH, 0.41, false, 1).st.hits).toHaveLength(0);
  });

  it('восстановление HP убирает очаги, перенос — сохраняет; «меньше движения» — без жизни и сразу', () => {
    const half = Math.floor(list.length / 2);
    const fill = (m: OrganModel): void => {
      for (const l of list.slice(0, half)) m.onLeak(l.dx, l.dy, l.damage, 0, false);
    };
    const hpMid = list[half - 1].hpLeft;
    expect(hpMid).toBeLessThan(MAX);
    // перенос: волна кончилась, HP не восстановлено — урон долей тот же
    const carry = new OrganModel();
    fill(carry);
    const a = carry.frame(hpMid, MAX, TH, 10, false, 1).st.lobes;
    const b = carry.frame(hpMid, MAX, TH, 30, false, 1).st.lobes;
    expect(a.some((x) => x > 0)).toBe(true);
    expect(b).toEqual(a);
    // восстановление: HP снова полное — очагов нет, и старые прорывы не возвращаются
    const restore = new OrganModel();
    fill(restore);
    expect(restore.frame(MAX, MAX, TH, 10, false, 1).st.lobes).toEqual([0, 0, 0]);
    expect(restore.frame(MAX - 5, MAX, TH, 11, false, 1).st.lobes.every((x) => x < 0.05)).toBe(true);
    // «меньше движения»: жизни нет, ноль — сразу осевший
    const red = new OrganModel();
    expect(red.frame(MAX, MAX, TH, 1, true, 1).st.life).toBeNull();
    expect(red.frame(0, MAX, TH, 2, true, 1).st.fall).toBe(1);
  });

  it('перерисовка — не каждый кадр: ключ рисунка не меняется ни с жизнью, ни с реакциями', () => {
    const m = new OrganModel();
    const keys = new Set<string>();
    for (let f = 0; f < 120; f++) keys.add(m.frame(MAX, MAX, TH, f / 60, false, 1).key);
    expect(keys.size).toBe(1);
    const [rest] = [...keys];
    // жизнь — в состоянии мига, но не в рисунке
    const a = m.frame(MAX, MAX, TH, 1.3, false, 1);
    expect(a.st.life).not.toBeNull();
    expect(a.paint.life).toBeNull();
    // реакция без урона вдавливает капсулу, а рисунок тот же; урон долей — новый рисунок
    m.onLeak(list[0].dx, list[0].dy, 0, 2, true);
    const b = m.frame(MAX, MAX, TH, 2.1, false, 1);
    expect(b.st.hits).toHaveLength(1);
    expect(b.paint.hits).toHaveLength(0);
    expect(b.key).toBe(rest);
    m.onLeak(list[0].dx, list[0].dy, 30, 2.2, true);
    expect(m.frame(MAX - 30, MAX, TH, 2.3, false, 1).key).not.toBe(rest);
    // плотность растра — новый рисунок
    expect(m.frame(MAX - 30, MAX, TH, 2.3, false, 2).key).not.toBe(m.frame(MAX - 30, MAX, TH, 2.3, false, 1).key);
  });

  it('сетка: капсула и граница доли позы — те, что нарисовал бы рисунок мига; UV — рисунок покоя', () => {
    const S = ORGAN_SECTORS;
    const ring = RIG_CAPSULE;
    const outer = RIG_RINGS - 1;
    const at = (v: Float32Array, ri: number, s: number): [number, number] => [
      v[2 * (1 + ri * S + s)],
      v[2 * (1 + ri * S + s) + 1],
    ];
    for (const K of [1, 1.5, 2.5]) {
      const m = new OrganModel();
      for (const l of list.slice(0, 6)) m.onLeak(l.dx, l.dy, l.damage, 0, true);
      const f = m.frame(MAX - 60, MAX, TH, 0.1, false, K);
      expect(f.st.hits.length).toBeGreaterThan(0);
      const half = Math.ceil(2 * ORGAN_HALF * K) / (2 * K);
      const rig = new OrganRig();
      rig.setRest(f.paint, half);
      expect(rig.pose(f.st), 'жизнь и реакции сдвигают узлы').toBe(true);
      for (let s = 0; s < S; s++) {
        const t = (s / S) * Math.PI * 2;
        const [x, y] = at(rig.vertices, ring, s);
        expect(Math.hypot(x, y)).toBeCloseTo(capsuleRF(t, f.st) * ORGAN_SCALE, 4);
        // UV контура указывает на капсулу, нарисованную в канве: в канве центр органа — середина
        const [u, v] = at(rig.uvs, ring, s);
        const r0 = capsuleRF(t, f.paint) * ORGAN_SCALE;
        expect((u - 0.5) * 2 * half).toBeCloseTo(Math.cos(t) * r0, 4);
        expect((v - 0.5) * 2 * half).toBeCloseTo(Math.sin(t) * r0, 4);
        const [ex, ey] = at(rig.vertices, outer, s);
        expect(Math.hypot(ex, ey)).toBeCloseTo(half, 4);
      }
      // граница доли у её середины: толщина доли дышит, как в рисунке F (±2,2 %)
      LOBES.forEach((l, i) => {
        const s = (Math.round((l.a / (2 * Math.PI)) * S) + S) % S;
        const t = (s / S) * Math.PI * 2;
        expect(lobeDepthF(i, f.st), `доля ${i} дышит`).not.toBeCloseTo(lobeDepthF(i, f.paint), 3);
        const [x, y] = at(rig.vertices, RIG_INNER, s);
        expect(Math.hypot(x, y)).toBeCloseTo(lobeInnerF(i, t, f.st) * ORGAN_SCALE, 4);
        const [u, v] = at(rig.uvs, RIG_INNER, s);
        expect(Math.hypot((u - 0.5) * 2 * half, (v - 0.5) * 2 * half)).toBeCloseTo(
          lobeInnerF(i, t, f.paint) * ORGAN_SCALE,
          4,
        );
      });
      // у грани вне долей середина стоит: капсула надвигается на неё, как в рисунке, а не сжимает её; полоса
      // у капсулы — не уже доли RIG_BAND покоя, глубже граница коры уходит вместе с капсулой
      for (const s of [S / 2 - 6, S / 2, S / 2 + 6]) {
        const t = (s / S) * Math.PI * 2;
        const [x, y] = at(rig.vertices, RIG_INNER, s);
        const [u, v] = at(rig.uvs, RIG_INNER, s);
        const [cu, cv] = at(rig.uvs, ring, s);
        const in0 = Math.hypot((u - 0.5) * 2 * half, (v - 0.5) * 2 * half);
        const r0 = Math.hypot((cu - 0.5) * 2 * half, (cv - 0.5) * 2 * half);
        const r = capsuleRF(t, f.st) * ORGAN_SCALE;
        expect(Math.hypot(x, y)).toBeCloseTo(Math.min(in0, r - RIG_BAND * (r0 - in0)), 4);
      }
      // реакции отжили, жизни нет («меньше движения»): поза — покой, и только один раз
      const g = m.frame(MAX - 60, MAX, TH, 1, true, K);
      expect(g.key).toBe(f.key);
      expect(rig.pose(g.st)).toBe(true);
      expect(rig.pose(g.st)).toBe(false);
    }
  });

  it('сетка не выворачивается: серия прорывов в один ряд — треугольники не меняют ориентацию', () => {
    const m = new OrganModel();
    const l = list[0];
    for (let i = 0; i < 12; i++) m.onLeak(l.dx, l.dy, 0, 0, false);
    const f = m.frame(MAX, MAX, TH, 0, false, 1);
    const rig = new OrganRig();
    const area = (v: Float32Array, i: number): number => {
      const [a, b, c] = [rig.indices[i], rig.indices[i + 1], rig.indices[i + 2]];
      return (
        (v[2 * b] - v[2 * a]) * (v[2 * c + 1] - v[2 * a + 1]) - (v[2 * c] - v[2 * a]) * (v[2 * b + 1] - v[2 * a + 1])
      );
    };
    const rest = Float32Array.from(rig.vertices);
    // в покое все треугольники одной ориентации и не вырождены
    const sign = Math.sign(area(rest, 0));
    for (let i = 0; i < rig.indices.length; i += 3) {
      expect(Math.sign(area(rest, i))).toBe(sign);
      expect(Math.abs(area(rest, i))).toBeGreaterThan(1e-3);
    }
    expect(rig.pose(f.st)).toBe(true);
    for (let i = 0; i < rig.indices.length; i += 3)
      expect(Math.sign(area(rig.vertices, i))).toBe(Math.sign(area(rest, i)));
  });
});
