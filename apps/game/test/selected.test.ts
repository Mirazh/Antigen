/**
 * Выбранный враг: табло чисел (`numbers.ts`) и жизнь выбора (`selected.ts`), D325.
 *
 * Табло проверяется на настоящей ленте фактов (сцена боя `combat-scene.ts`, регистратор Worker-а):
 * - каждое событие — ровно в одной группе, сумма группы — точная сумма её событий, потерь не теряется;
 * - ряд группы назначается при рождении и не меняется до её ухода;
 * - видно не больше трёх чисел: удары — до двух рядов, горение — один;
 * - удар и горение не складываются никогда.
 * Жизнь выбора: числа — только с мига выбора; гибель снимает плашку, последнее число доигрывает;
 * ручное снятие убирает всё сразу; другой враг (и новый на месте погибшего) выбор не наследует.
 */
import { startWave, stepWave, waveOver } from '@antigen/core';
import { Container } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import type { Palette } from '../src/render/palette';
import type { CombatLog } from '../src/render/preparat/combat';
import { HealthLog } from '../src/render/preparat/health';
import { BURN_CAP, LIFE_E, NumberBoard, STRIKE_CAP } from '../src/render/preparat/numbers';
import { SelectedHud } from '../src/render/preparat/selected';
import { FactRecorder } from '../src/worker/facts';
import { LAYOUT, SPEC, content } from './combat-scene';

/** Лента фактов сцены по шагам показа: шаг ×k — k тиков за 50 мс. */
function steps(k: 1 | 3): { facts: Int32Array; P: number }[] {
  const state = startWave(content, LAYOUT, SPEC, 0x51a7);
  const rec = new FactRecorder();
  const out: { facts: Int32Array; P: number }[] = [];
  for (let n = 0; !waveOver(state); n++) {
    for (let i = 0; i < k && !waveOver(state); i++) {
      const from = state.eventCount;
      stepWave(state, [], 1);
      rec.afterTick(state, from, state.eventCount);
    }
    out.push({ facts: rec.flush(), P: n * 0.05 });
  }
  return out;
}

/** Плашка без мира: Pixi-текста здесь нет, проверяется только табло и жизнь выбора. */
function hud(health: HealthLog): SelectedHud {
  return new SelectedHud({
    pal: {} as Palette,
    health,
    log: { tower: () => ({ dmg: 'kinetic' }) } as unknown as CombatLog,
    hud: new Container(),
    stage: () => ({ x: 0, y: 0, s: 1 }),
    screen: () => ({ w: 1280, h: 720 }),
    resolution: () => 1,
  });
}

describe('табло чисел выбранного (D325)', () => {
  for (const k of [1, 3] as const) {
    it(`×${k}: событие — ровно в одной группе, суммы точные, ряды не прыгают, видно не больше трёх`, () => {
      const run = steps(k);
      // выбранный — враг с самым большим числом потерь
      const health = new HealthLog();
      for (const s of run) health.onFacts(s.facts, s.P);
      const byId = new Map<number, number>();
      for (const l of health.losses) byId.set(l.id, (byId.get(l.id) ?? 0) + 1);
      const id = [...byId.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      expect(byId.get(id), 'у выбранного много потерь').toBeGreaterThan(4);

      const h2 = new HealthLog();
      const sel = hud(h2);
      const rows = new Map<string, number>();
      const sums = new Map<string, number>();
      let fed = 0;
      let taken = 0;
      let maxVisible = 0;
      let selected = false;
      for (const s of run) {
        h2.onFacts(s.facts, s.P);
        if (!selected && h2.of(id) !== undefined) {
          sel.update(id, s.P);
          selected = true;
          continue;
        }
        if (!selected) continue;
        for (const l of h2.losses)
          if (l.id === id && l.t0 === s.P && l.taken > 0) {
            fed++;
            taken += l.taken;
          }
        sel.feed(s.P);
        const board = sel.numbers;
        if (board === null) break;
        for (const g of board.groups) {
          const r = rows.get(g.key);
          if (r !== undefined) expect(g.row, `ряд группы ${g.key}`).toBe(r);
          rows.set(g.key, g.row);
          sums.set(g.key, g.sum);
          expect(g.row).toBeLessThan(g.lane === 'burn' ? BURN_CAP : STRIKE_CAP);
        }
        maxVisible = Math.max(maxVisible, board.visible(s.P).length);
        if (h2.of(id) === undefined) sel.onEnd(id, null, s.P);
      }
      expect(fed).toBeGreaterThan(0);
      expect(
        [...sums.values()].reduce((a, b) => a + b, 0),
        'сумма групп = снятое с мига выбора',
      ).toBe(taken);
      expect(maxVisible).toBeLessThanOrEqual(STRIKE_CAP + BURN_CAP);
    });
  }

  it('удар и горение не складываются; горение — в окне 0,45 с, удары — только при занятых рядах', () => {
    const b = new NumberBoard();
    b.add({ key: 'a', t0: 0, kind: 'strike', dmg: 'kinetic', taken: 5, fatal: false });
    b.add({ key: 'b', t0: 0.05, kind: 'burn', dmg: null, taken: 2, fatal: false });
    b.add({ key: 'c', t0: 0.1, kind: 'burn', dmg: null, taken: 2, fatal: false });
    b.add({ key: 'e', t0: 0.15, kind: 'strike', dmg: 'oxidative', taken: 7, fatal: false });
    b.add({ key: 'f', t0: 0.2, kind: 'strike', dmg: 'enzymatic', taken: 3, fatal: true });
    // горение через 0,55 с после начала группы — за окном 0,45 с: своя группа на месте прежней
    b.add({ key: 'd', t0: 0.6, kind: 'burn', dmg: null, taken: 2, fatal: false });
    const lanes = b.groups.map((g) => [g.lane, g.sum, g.count]);
    // удар 5 и удар 7 — два ряда; третий удар при занятых рядах входит в новейшую (7 + 3)
    expect(lanes).toEqual([
      ['strike', 5, 1],
      ['burn', 4, 2],
      ['strike', 10, 2],
      ['burn', 2, 1],
    ]);
    expect(b.groups[2].types).toEqual(['oxidative', 'enzymatic']);
    expect(b.groups[2].fatal).toBe(true);
    // ключ принимается один раз
    b.add({ key: 'a', t0: 0.3, kind: 'strike', dmg: 'kinetic', taken: 5, fatal: false });
    expect(b.groups[0].sum).toBe(5);
    // жизнь числа — 0,75 с после последнего события группы
    expect(b.visible(0.2 + LIFE_E - 0.01).some((g) => g.key === 'e')).toBe(true);
    expect(b.visible(0.2 + LIFE_E + 0.01).some((g) => g.key === 'e')).toBe(false);
  });
});

describe('жизнь выбора (D325)', () => {
  /** Потеря выбранному: факт удара. */
  const strike = (tick: number, id: number, taken: number, after: number): Int32Array =>
    Int32Array.from([tick, 1, id, 0, taken, after]);
  const born = (tick: number, id: number, hp: number): Int32Array => Int32Array.from([tick, 0, id, hp, hp, 0]);

  it('числа — только с мига выбора; гибель — последнее число доигрывает; ручное снятие — сразу', () => {
    const h = new HealthLog();
    const sel = hud(h);
    h.onFacts(born(0, 5, 40), 0);
    h.onFacts(strike(1, 5, 10, 30), 0.05);
    sel.update(5, 0.05); // выбор в том же кадре — удар этого кадра уже история
    sel.feed(0.05);
    expect(sel.numbers?.groups).toHaveLength(0);
    h.onFacts(strike(2, 5, 30, 0), 0.1);
    sel.onEnd(5, null, 0.1);
    sel.feed(0.1);
    expect(sel.numbers?.groups.map((g) => g.sum)).toEqual([30]);
    // интерфейс снял выбор (гибель) — табло доигрывает до 0,75 с
    sel.update(null, 0.3);
    expect(sel.id).toBe(5);
    sel.update(null, 0.1 + LIFE_E + 0.01);
    expect(sel.id).toBeNull();
    // ручное снятие живого — сразу
    h.onFacts(born(3, 6, 40), 1);
    sel.update(6, 1);
    sel.update(null, 1.05);
    expect(sel.id).toBeNull();
  });

  it('новый враг на месте погибшего выбор не наследует; смена выбора начинает табло заново', () => {
    const h = new HealthLog();
    const sel = hud(h);
    h.onFacts(born(0, 5, 40), 0);
    sel.update(5, 0);
    h.onFacts(strike(1, 5, 40, 0), 0.05);
    sel.onEnd(5, null, 0.05);
    // слот погибшего занял новый — другой id, его потери выбранному не идут
    h.onFacts(born(2, 9, 40), 0.1);
    h.onFacts(strike(3, 9, 10, 30), 0.15);
    sel.feed(0.15);
    expect(sel.id).toBe(5);
    expect(sel.numbers?.groups.map((g) => g.sum)).toEqual([40]);
    sel.update(9, 0.2);
    expect(sel.id).toBe(9);
    sel.feed(0.2);
    expect(sel.numbers?.groups, 'потери до выбора — история').toHaveLength(0);
  });
});
