/**
 * Бой глазами поля «Препарата» (`combat.ts`, вид E исследования «Башни и бой»): записи действий,
 * итоги попаданий, гибель и статусы — против самого ядра на настоящей волне.
 *
 * Модель не читает колонок ядра: ей достаётся только журнал, как игре за Worker-ом. Поэтому эталон
 * здесь — колонки и порядок ядра, а не повтор её же правил:
 * - итог попадания — лента HP: перед тиком HP берётся из колонки, удары тика снимают `min(a, HP)` в
 *   порядке записей `HIT`; удар «снял HP» ровно когда HP перед ним было больше нуля;
 * - горение — колонка `burnTicks` после тика;
 * - замедление — шаг тика сделан из клетки поля (`slowPermilleAt` запечённой расстановки) существом в
 *   движении, сила — после `resist_signal`, как `effectiveSpeed` ядра.
 * Сцена подобрана так, чтобы в ней были все трудные случаи E: два удара по одной цели в одном тике,
 * удар по уже обнулённой цели, гибель в тик появления, удар и горение в одном тике, гибель от горения.
 * Тест проверяет и то, что эти случаи в сцене действительно встретились.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, Genome, Layout, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import {
  CreatureColumn,
  CreatureState,
  EVENT_STRIDE,
  EventType,
  GENE,
  PERIODIC_INTERVAL_TICKS,
  derivePhenotype,
  loadContent,
  slowPermilleAt,
  startWave,
  stepWave,
  waveOver,
  wildTypeGenome,
} from '@antigen/core';
import { describe, expect, it } from 'vitest';

import { CreatureRegistry } from '../src/render/creatures';
import type { CombatTower, Dmg, ShotRec } from '../src/render/preparat/combat';
import { CombatLog, burnAfter } from '../src/render/preparat/combat';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];

/** Геном дикого типа с правками генов в единицах хранения. */
function genome(patch: Partial<Record<keyof typeof GENE, number>>): Genome {
  const g = wildTypeGenome(content);
  for (const [k, v] of Object.entries(patch)) g[GENE[k as keyof typeof GENE]] = v;
  return g;
}

/** Башня расстановки. */
function tower(type: string, x: number, y: number, id: number): Layout['towers'][number] {
  const d = content.towers[type];
  return { id, type, x, y, a: 0, b: 0, priority: d.priority, hp: d.hp, disabledTicks: 0, invested: d.cost };
}

/**
 * Сцена: два макрофага по обе стороны северного входа — оба достают вход и бьют одну цель в тик её
 * появления; нейтрофил и комплемент дальше по северному каналу; тучная над каналом; у южного входа —
 * нейтрофил и макрофаг; у ядра — макрофаг (удар в тик прорыва).
 */
const LAYOUT: Layout = {
  biome: biome.id,
  towers: [
    tower('tower:macrophage', 2, 1, 0),
    tower('tower:macrophage', 2, 3, 1),
    tower('tower:neutrophil', 6, 1, 2),
    tower('tower:mast_cell', 9, 3, 3),
    tower('tower:complement', 12, 1, 4),
    tower('tower:neutrophil', 4, 12, 5),
    tower('tower:macrophage', 7, 14, 6),
    tower('tower:macrophage', 21, 6, 7),
    tower('tower:complement', 6, 14, 8),
    tower('tower:neutrophil', 10, 12, 9),
    tower('tower:macrophage', 12, 14, 10),
    tower('tower:neutrophil', 15, 12, 11),
  ],
  barriers: [],
  zones: [],
};

/** Волна: слабые (гибнут от одного удара), крепкие (горят и доходят далеко), стойкие к сигналу. */
const SPEC: WaveSpec = {
  wave: 3,
  biomassBudget: 400,
  groups: [
    { genome: genome({ hp: 500, size: 700 }), count: 6, spawnIndex: 0, delayTicks: 0 },
    { genome: genome({ hp: 1500 }), count: 6, spawnIndex: 0, delayTicks: 30 },
    { genome: genome({ hp: 2500, resist_signal: 500 }), count: 4, spawnIndex: 0, delayTicks: 90 },
    { genome: genome({ hp: 500, size: 700 }), count: 6, spawnIndex: 1, delayTicks: 10 },
    { genome: genome({ hp: 4000, speed: 1500 }), count: 6, spawnIndex: 1, delayTicks: 60 },
    { genome: genome({ hp: 1200 }), count: 8, spawnIndex: 1, delayTicks: 120 },
    { genome: genome({ hp: 1800, size: 1200 }), count: 8, spawnIndex: 1, delayTicks: 200 },
  ],
  fallback: false,
};

/** Башни боя из расстановки — как их собирает мир. */
function combatTowers(layout: Layout): CombatTower[] {
  return layout.towers.map((t, slot) => {
    const d = content.towers[t.type];
    return {
      slot,
      x: (t.x + 0.5) * 32,
      y: (t.y + 0.5) * 32,
      dmg: d.damageType.slice('damage:'.length) as Dmg,
      splash: d.effects.find((e) => e.kind === 'aoe_radius')?.value ?? 0,
      burnTicks: d.effects.find((e) => e.kind === 'burn')?.ticks ?? 0,
    };
  });
}

interface Tally {
  hits: number;
  emptyHits: number;
  doubleInTick: number;
  bornDeaths: number;
  strikeAndBurnTick: number;
  burnDeaths: number;
  burningChecks: number;
  slowChecks: number;
  deaths: number;
}

/** Прогнать волну ядра, кормя модель журналом, и сверять с колонками на каждом тике. */
function run(ticksPerStep: 1 | 3): { tally: Tally; mismatches: string[] } {
  const state = startWave(content, LAYOUT, SPEC, 0x51a7);
  const log = new CombatLog(content);
  log.setTowers(combatTowers(LAYOUT), state.grid.towerField.slowPermille, biome.width);
  const registry = new CreatureRegistry();
  registry.begin(SPEC);
  const resolved: ShotRec[][] = [];
  let deathRecs = 0;
  registry.listen({
    shot: (slot, target, type) => log.onShot(registry.ticks, slot, target, type, 0, true, null),
    hit: (id, slot, dmg) => log.onHit(registry.ticks, id, slot, dmg, null),
    death: (c) => {
      log.onDeath(registry.ticks, c.id, c.death?.tower ?? -1, c.death?.cause ?? 1, 0, null);
      deathRecs++;
    },
    leak: (c) => log.onLeak(registry.ticks, c.id),
    end: () => resolved.push(log.endSlice(registry.live(), registry.ticks)),
  });
  const cols = state.creatures.columns;
  const tally: Tally = {
    hits: 0,
    emptyHits: 0,
    doubleInTick: 0,
    bornDeaths: 0,
    strikeAndBurnTick: 0,
    burnDeaths: 0,
    burningChecks: 0,
    slowChecks: 0,
    deaths: 0,
  };
  const mismatches: string[] = [];
  const maxHpOf = new Map<number, number>();
  for (let guard = 0; guard < 4000 && !waveOver(state); guard++) {
    // перед шагом: HP, клетка, место и состояние живых
    const before = new Map<number, { hp: number; cell: number; x: number; y: number; st: number; group: number }>();
    for (let s = 0; s < state.creatures.count; s++) {
      if (state.occupied[s] === 0) continue;
      before.set(cols[CreatureColumn.id][s], {
        hp: cols[CreatureColumn.hp][s],
        cell: cols[CreatureColumn.cell][s],
        x: cols[CreatureColumn.x][s],
        y: cols[CreatureColumn.y][s],
        st: cols[CreatureColumn.state][s],
        group: cols[CreatureColumn.groupIndex][s],
      });
    }
    const events = Int32Array.from(stepWave(state, [], ticksPerStep));
    const count = events.length / EVENT_STRIDE;
    // эталон итогов: лента HP по записям тика (удары — по порядку; периодика — после ударов)
    const hp = new Map<number, number>();
    for (const [id, b] of before) hp.set(id, b.hp);
    const oracle: { landed: boolean; killed: boolean; tick: number; id: number }[] = [];
    const deathsByTick = new Map<string, number>();
    for (let i = 0; i < count; i++) {
      const at = i * EVENT_STRIDE;
      if (events[at + 1] === EventType.DEATH) deathsByTick.set(`${events[at]}:${events[at + 2]}`, events[at + 3]);
    }
    const hitsInTick = new Map<string, number>();
    const spawnedTick = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const at = i * EVENT_STRIDE;
      const tick = events[at];
      const type = events[at + 1];
      const id = events[at + 2];
      if (type === EventType.SPAWN) {
        const g = SPEC.groups[events[at + 4]].genome;
        const m = derivePhenotype(g, content).maxHp;
        maxHpOf.set(id, m);
        hp.set(id, m);
        spawnedTick.set(id, tick);
      } else if (type === EventType.HIT) {
        const slot = events[at + 3];
        const dmg = events[at + 4];
        const b = hp.get(id) ?? 0;
        const after = Math.max(0, b - dmg);
        hp.set(id, after);
        const killer = deathsByTick.get(`${tick}:${id}`);
        // убил — башня, которую ядро записало добивателем (`killerTower` ставит только удар, переведший
        // HP из положительного в ноль); снял HP — HP перед ударом больше нуля по ленте
        oracle.push({ landed: b > 0, killed: killer === slot && b > 0, tick, id });
        if (ticksPerStep === 1 && killer === slot && after !== 0)
          mismatches.push(`лента HP: убийца ${slot} оставил ${after}`);
        const key = `${tick}:${id}`;
        hitsInTick.set(key, (hitsInTick.get(key) ?? 0) + 1);
      } else if (type === EventType.DEATH) {
        tally.deaths++;
        if (spawnedTick.get(id) === tick) tally.bornDeaths++;
        if (events[at + 3] < 0) tally.burnDeaths++;
        if (events[at + 3] < 0 && (hitsInTick.get(`${tick}:${id}`) ?? 0) > 0) tally.strikeAndBurnTick++;
      }
    }
    for (const n of hitsInTick.values()) if (n >= 2) tally.doubleInTick++;
    registry.apply(events, count);
    const recs = resolved.pop() ?? [];
    const hits = recs.flatMap((s) => s.hits.map((h) => ({ s, h })));
    if (hits.length !== oracle.length)
      mismatches.push(`тик ${state.tick}: попаданий ${hits.length} против ${oracle.length}`);
    for (let i = 0; i < Math.min(hits.length, oracle.length); i++) {
      const { h } = hits[i];
      const o = oracle[i];
      tally.hits++;
      if (!o.landed) tally.emptyHits++;
      if (h.id !== o.id || h.landed !== o.landed || h.killed !== o.killed)
        mismatches.push(
          `тик ${o.tick} id ${o.id}: снял ${String(h.landed)}/${String(o.landed)}, убил ${String(h.killed)}/${String(o.killed)}`,
        );
    }
    // статусы после шага — против колонок ядра
    for (let s = 0; s < state.creatures.count; s++) {
      if (state.occupied[s] === 0) continue;
      const id = cols[CreatureColumn.id][s];
      const st = log.status(id);
      const burning = cols[CreatureColumn.burnTicks][s] > 0;
      if (st.burning !== burning)
        mismatches.push(`тик ${state.tick} id ${id}: горение ${String(st.burning)} против ${String(burning)}`);
      if (burning) tally.burningChecks++;
      // замедление шага последнего тика пачки: клетка до шага — у ×1 из снимка перед шагом
      if (ticksPerStep !== 1) continue;
      const b = before.get(id);
      let slowEff = 0;
      if (
        b !== undefined &&
        (b.st === CreatureState.moving || b.st === CreatureState.underground) &&
        (b.x !== cols[CreatureColumn.x][s] || b.y !== cols[CreatureColumn.y][s])
      ) {
        const slow = slowPermilleAt(state.grid, b.cell);
        const resist = derivePhenotype(SPEC.groups[b.group].genome, content).resist[3];
        if (slow > 0) slowEff = Math.trunc((slow * (1000 - resist)) / 1000);
      }
      if (st.slowEff !== slowEff)
        mismatches.push(`тик ${state.tick} id ${id}: замедление ${st.slowEff} против ${slowEff}`);
      if (slowEff > 0) tally.slowChecks++;
    }
  }
  if (deathRecs !== tally.deaths) mismatches.push(`гибелей в модели ${deathRecs} против ${tally.deaths} записей DEATH`);
  return { tally, mismatches };
}

describe('бой глазами поля (вид E) против ядра', () => {
  it('×1: итог каждого попадания, гибель, горение и замедление совпадают с ядром; трудные случаи в сцене есть', () => {
    const { tally, mismatches } = run(1);
    expect(mismatches.slice(0, 10)).toEqual([]);
    expect(tally.hits, 'попаданий').toBeGreaterThan(100);
    expect(tally.deaths, 'гибелей').toBeGreaterThan(20);
    expect(tally.emptyHits, 'ударов по уже обнулённой цели').toBeGreaterThan(0);
    expect(tally.doubleInTick, 'двух ударов по одной цели в тике').toBeGreaterThan(0);
    expect(tally.bornDeaths, 'гибелей в тик появления').toBeGreaterThan(0);
    expect(tally.burnDeaths, 'гибелей от горения').toBeGreaterThan(0);
    expect(tally.burningChecks, 'тиков горения').toBeGreaterThan(50);
    expect(tally.slowChecks, 'замедленных шагов').toBeGreaterThan(20);
  });

  it('×3 (пачка из трёх тиков в одном срезе): итоги попаданий и горение те же', () => {
    const { tally, mismatches } = run(3);
    expect(mismatches.slice(0, 10)).toEqual([]);
    expect(tally.hits).toBeGreaterThan(100);
  });

  it('трудные случаи E на записях журнала: 20 + 20 по одной цели, удар и добивание горением, удар после убийцы', () => {
    // Записи — в порядке ядра: удары тика по возрастанию слота, затем шаг смертей. Башни: 0 и 1 —
    // макрофаги, 2 — комплемент.
    const log = new CombatLog(content);
    const T = (slot: number, dmg: Dmg): CombatTower => ({ slot, x: 0, y: 0, dmg, splash: 0, burnTicks: 0 });
    log.setTowers(
      [T(0, 'kinetic'), T(1, 'kinetic'), T(2, 'enzymatic')],
      new Int32Array(biome.width * biome.height),
      biome.width,
    );
    // тик 40: цель 7 с 25 HP — удар 20 (слот 0), удар 20 (слот 1, добивает), удар 16 (слот 2, по нулю)
    log.onShot(40, 0, 7, 0, 1, true, null);
    log.onHit(40, 7, 0, 20, null);
    log.onShot(40, 1, 7, 0, 1, true, null);
    log.onHit(40, 7, 1, 20, null);
    log.onShot(40, 2, 7, 2, 1, true, null);
    log.onHit(40, 7, 2, 16, null);
    // тик 40 (начисление горения): цель 8 — удар 16 комплемента, добита горением (убийца −1)
    log.onShot(40, 2, 8, 2, 1, true, null);
    log.onHit(40, 8, 2, 16, null);
    log.onDeath(40, 7, 1, 0, 1, null);
    log.onDeath(40, 8, -1, 1, 1, null);
    const shots = log.endSlice([], 40);
    const [a, b, c, d] = shots;
    expect([a.hits[0].landed, a.hits[0].killed]).toEqual([true, false]);
    expect([b.hits[0].landed, b.hits[0].killed]).toEqual([true, true]);
    expect([c.hits[0].landed, c.hits[0].killed]).toEqual([false, false]);
    expect([d.hits[0].landed, d.hits[0].killed]).toEqual([true, false]);
    // семейства гибели — по записи `DEATH`: макрофаг — фагоцитоз, горение — разрыв
    expect(log.deaths.map((x) => [x.id, x.family])).toEqual([
      [7, 'phago'],
      [8, 'rupture'],
    ]);
    // следующая волна: id начинаются заново — выстрелы и статусы прошлой не переходят на новых
    log.waveStart();
    expect(log.shots).toEqual([]);
    expect(log.status(7)).toEqual({ burning: false, slowEff: 0 });
  });

  it('горение по D185: max(остаток, длительность), периодика по 10 на тиках кратных 10 — после ударов тика', () => {
    // подожжён на тике 7 на 60 тиков: начисления на 10, 20, …, 60 — шесть; на тике 59 ещё горит
    const b = { mid: 60, k: 7 };
    expect(burnAfter(b, 9)).toBe(60);
    expect(burnAfter(b, 10)).toBe(50);
    expect(burnAfter(b, 59)).toBe(10);
    expect(burnAfter(b, 60)).toBe(0);
    // подожжён на тике 10: начисление того же тика идёт после удара
    expect(burnAfter({ mid: 60, k: 10 }, 10)).toBe(50);
    expect(burnAfter({ mid: 60, k: 10 }, 60)).toBe(0);
    expect(PERIODIC_INTERVAL_TICKS).toBe(10);
  });
});
