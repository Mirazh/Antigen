/**
 * Лента фактов HP (`worker/facts.ts`, D325) против самого ядра на настоящей волне.
 *
 * Два независимых эталона:
 * - колонка `hp` ядра после каждого тика: HP, восстановленное по ленте (появление с запасом, снятое
 *   ударами и горением), обязано совпасть с ней у каждого живого существа в каждом тике;
 * - телеметрия ядра: прирост `damageTaken` всех групп за шаг (поглощённый урон из всех источников,
 *   §17.5) равен сумме снятого по ленте за тот же шаг — так видно и снятое у тех, кого после тика в
 *   колонках уже нет (погибшие и утёкшие).
 * В фазе 0 HP меняют только удары и горение, поэтому записей `set` («изменилось иначе») быть не должно.
 *
 * Сцена — общая с `combat.test.ts` плюс нейтрофил у самого ядра и крепкая быстрая группа: тела
 * доходят до ядра горящими, и горение в тик прорыва (снятое утёкшим — `periodicScratch` ядра) в сцене
 * встречается. Шаг диспетчера — по одному тику с чтением состояния между ними; рядом проверено, что
 * это тот же журнал и тот же хэш конца волны, что у шага пачкой (`stepWave(state, actions, 3)`).
 */
import type { Layout, WaveSpec } from '@antigen/core';
import {
  CreatureColumn,
  EVENT_STRIDE,
  EventType,
  PERIODIC_INTERVAL_TICKS,
  finishWave,
  startWave,
  stepWave,
  waveOver,
} from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { FACT_STRIDE, FactKind, FactRecorder } from '../src/worker/facts';
import { LAYOUT, SPEC, content, genome, tower } from './combat-scene';

/** Сцена с нейтрофилом у ядра: тела горят, когда прорываются. */
const LAYOUT_LEAK: Layout = {
  ...LAYOUT,
  towers: [...LAYOUT.towers, tower('tower:neutrophil', 19, 8, LAYOUT.towers.length)],
};

/**
 * Волна с крепкой быстрой группой с северного входа: доходит до ядра горящей. Задержка 154 тика
 * подобрана так, что часть прорывов приходится на тики начисления горения (кратные 10): путь
 * детерминирован, и с задержками, кратными 5, прорывы шли бы только на тиках …1 и …6.
 */
const SPEC_LEAK: WaveSpec = {
  ...SPEC,
  groups: [...SPEC.groups, { genome: genome({ hp: 3000, speed: 1400 }), count: 10, spawnIndex: 0, delayTicks: 154 }],
};

const SEED = 0x51a7;

interface Tally {
  /** Шагов, где сумма снятого по ленте сверена с приростом `damageTaken` телеметрии ядра. */
  absorbedChecks: number;
  /** Сверок HP живого существа с колонкой ядра. */
  checks: number;
  strikes: number;
  burns: number;
  burnAtLeak: number;
  sets: number;
  deaths: number;
  leaks: number;
}

interface Run {
  tally: Tally;
  mismatches: string[];
  hash: string;
  events: number[];
}

/**
 * Прогнать волну шагом диспетчера и сверять ленту с ядром после каждого шага.
 *
 * @param ticksPerStep тиков в шаге (×1, ×2, ×3)
 * @param breakLeakBurn контрольная поломка: выбросить горение утёкших (как без `periodicScratch`)
 */
function run(ticksPerStep: 1 | 2 | 3, breakLeakBurn = false): Run {
  const state = startWave(content, LAYOUT_LEAK, SPEC_LEAK, SEED);
  const rec = new FactRecorder();
  const hp = new Map<number, number>();
  const tally: Tally = {
    absorbedChecks: 0,
    checks: 0,
    strikes: 0,
    burns: 0,
    burnAtLeak: 0,
    sets: 0,
    deaths: 0,
    leaks: 0,
  };
  const mismatches: string[] = [];
  const events: number[] = [];
  const cols = state.creatures.columns;
  const absorbedOf = (): number => state.telemetry.reduce((a, t) => a + t.damageTaken, 0);
  for (let guard = 0; guard < 5000 && !waveOver(state); guard++) {
    const stepFrom = state.eventCount;
    const absorbedBefore = absorbedOf();
    // шаг диспетчера: тики по одному, факты — между ними
    for (let i = 0; i < ticksPerStep && !waveOver(state); i++) {
      const from = state.eventCount;
      stepWave(state, [], 1);
      rec.afterTick(state, from, state.eventCount);
    }
    const absorbedStep = absorbedOf() - absorbedBefore;
    for (let w = stepFrom * EVENT_STRIDE; w < state.eventCount * EVENT_STRIDE; w++) events.push(state.events[w]);
    const facts = rec.flush();
    // тик прорыва каждого утёкшего в этом шаге
    const leakTick = new Map<number, number>();
    for (let i = stepFrom; i < state.eventCount; i++) {
      const at = i * EVENT_STRIDE;
      if (state.events[at + 1] === EventType.LEAK) {
        leakTick.set(state.events[at + 2], state.events[at]);
        tally.leaks++;
      }
      if (state.events[at + 1] === EventType.DEATH) tally.deaths++;
    }
    let takenStep = 0;
    for (let at = 0; at < facts.length; at += FACT_STRIDE) {
      const [tick, kind, id, a, b, c] = facts.subarray(at, at + FACT_STRIDE);
      if (breakLeakBurn && kind === FactKind.burn && leakTick.get(id) === tick) continue;
      if (kind === FactKind.born) hp.set(id, a);
      else if (kind === FactKind.strike || kind === FactKind.burn) {
        takenStep += b;
        const before = hp.get(id);
        if (before === undefined) mismatches.push(`t${tick} #${id}: потеря без появления`);
        else if (before - b !== c) mismatches.push(`t${tick} #${id}: ${before} − ${b} ≠ ${c}`);
        hp.set(id, c);
        if (kind === FactKind.strike) {
          tally.strikes++;
          if (b <= 0 || a < 0) mismatches.push(`t${tick} #${id}: удар без снятого HP или без слота`);
        } else {
          tally.burns++;
          if (tick % PERIODIC_INTERVAL_TICKS !== 0) mismatches.push(`t${tick} #${id}: горение вне тика начисления`);
          if (leakTick.get(id) === tick) tally.burnAtLeak++;
        }
      } else if (kind === FactKind.set) {
        tally.sets++;
        hp.set(id, b);
      }
    }
    // независимая сверка: поглощённое всеми группами за шаг (телеметрия ядра) = снятое по ленте
    tally.absorbedChecks++;
    if (takenStep !== absorbedStep)
      mismatches.push(`шаг до t${state.tick - 1}: лента ${takenStep}, телеметрия ${absorbedStep}`);
    // эталон: колонка ядра у каждого живого
    const alive = new Set<number>();
    for (let s = 0; s < state.creatures.count; s++) {
      if (state.occupied[s] === 0) continue;
      const id = cols[CreatureColumn.id][s];
      alive.add(id);
      tally.checks++;
      if (hp.get(id) !== cols[CreatureColumn.hp][s]) {
        mismatches.push(`t${state.tick - 1} #${id}: лента ${hp.get(id)}, ядро ${cols[CreatureColumn.hp][s]}`);
      }
    }
    for (const id of [...hp.keys()]) if (!alive.has(id)) hp.delete(id);
  }
  return { tally, mismatches, hash: finishWave(state).hash, events };
}

describe('лента фактов HP (D325) против ядра', () => {
  it('×1: HP по ленте = колонка ядра у каждого живого, снятое = телеметрия ядра; записей «иначе» нет', () => {
    const { tally, mismatches } = run(1);
    expect(mismatches.slice(0, 5), 'расхождения ленты с ядром').toEqual([]);
    expect(tally.sets, 'записей set (HP изменилось не ударом и не горением)').toBe(0);
    expect(tally.absorbedChecks).toBeGreaterThan(300);
    expect(tally.checks).toBeGreaterThan(5000);
    expect(tally.strikes).toBeGreaterThan(100);
    expect(tally.burns).toBeGreaterThan(50);
    expect(tally.deaths).toBeGreaterThan(10);
    expect(tally.leaks).toBeGreaterThan(0);
    // горение в тик прорыва: снятое утёкшим — из periodicScratch, в сцене оно есть
    expect(tally.burnAtLeak, 'горение в тик прорыва встретилось').toBeGreaterThan(0);
  });

  it('×2 и ×3: та же лента, что на ×1 — шаг пачкой не теряет и не удваивает фактов', () => {
    const one = run(1).tally;
    for (const k of [2, 3] as const) {
      const { tally, mismatches } = run(k);
      expect(mismatches.slice(0, 5), `×${k}`).toEqual([]);
      expect(tally.sets).toBe(0);
      expect(tally.strikes).toBe(one.strikes);
      expect(tally.burns).toBe(one.burns);
      expect(tally.burnAtLeak).toBe(one.burnAtLeak);
    }
  });

  it('шаг по одному тику — тот же журнал и тот же хэш конца волны, что шаг пачкой ядра', () => {
    const mine = run(3);
    const state = startWave(content, LAYOUT_LEAK, SPEC_LEAK, SEED);
    const events: number[] = [];
    while (!waveOver(state)) {
      const from = state.eventCount;
      stepWave(state, [], 3);
      for (let w = from * EVENT_STRIDE; w < state.eventCount * EVENT_STRIDE; w++) events.push(state.events[w]);
    }
    expect(mine.hash).toBe(finishWave(state).hash);
    expect(mine.events.length).toBe(events.length);
    expect(mine.events).toEqual(events);
  });

  it('контрольная поломка: лента без горения утёкших (без periodicScratch) расходится с телеметрией ядра', () => {
    const { mismatches } = run(1, true);
    expect(
      mismatches.some((m) => m.includes('телеметрия')),
      'сверка с телеметрией ловит потерю',
    ).toBe(true);
  });
});
