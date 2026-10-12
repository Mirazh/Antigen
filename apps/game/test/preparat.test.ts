/**
 * Поле «Препарат» без Canvas2D: геометрия тел (D283–D285, D305), курс по прошлому (D130, D291), ворота
 * вспышек (D290), состояния органа (D286), носители карт (D289) и реестр существ (D288).
 *
 * Рисование Canvas2D под jsdom не исполняется — здесь проверяется то, что решает, ЧТО рисовать.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, MutationCard, TowerJson, TuningJson, WaveSpec } from '@antigen/core';
import { EVENT_STRIDE, EventType, loadContent } from '@antigen/core';
import { describe, expect, it } from 'vitest';

import type { ShownCard } from '../src/render/creatures';
import { CreatureRegistry, carrierGroups, carrierMap } from '../src/render/creatures';
import paletteStainJson from '@antigen/content/data/palette-stain.json';

import { loadPalette } from '../src/render/palette';
import type { BodySpec } from '../src/render/preparat/bodies';
import {
  HP_SPOT,
  bodyGeom,
  flagLen,
  flagellaPoints,
  longW,
  microbeTones,
  nucleiOf,
  organState,
  paintDynamic,
  rotates,
} from '../src/render/preparat/bodies';
import { makeGate } from '../src/render/preparat/effects';
import { PoseTrack } from '../src/render/preparat/motion';
import { cardCount, creatureKind } from '../src/ui/threats';

/** Спецификация тела дикого типа размера 1,0 с правками. */
function spec(patch: Partial<BodySpec> = {}): BodySpec {
  return { r: 10, speedBin: 0, speed: 1, hpBin: 1, resist: [0, 0, 0], armorBin: 0, split: 0, size: 1, ...patch };
}

/**
 * Сколько раз рисование тела позвало каждый метод Canvas2D.
 *
 * Canvas2D под jsdom не исполняется, поэтому контекст — записывающая заглушка: любой метод
 * считается и возвращает такую же заглушку (градиенты, `addColorStop`), свойства просто
 * принимаются. Сравниваются два тела, различающиеся одним геном, — так видно, ЧЕМ рисуется его узор.
 *
 * @param b спецификация тела
 */
function paintCalls(b: BodySpec): Record<string, number> {
  const calls: Record<string, number> = {};
  const stub: object = new Proxy(function () {}, {
    get: (_t, key) =>
      typeof key === 'string'
        ? (...args: unknown[]): unknown => {
            void args;
            calls[key] = (calls[key] ?? 0) + 1;
            return stub;
          }
        : undefined,
    set: () => true,
    apply: () => stub,
  });
  const canvas = { width: 0, height: 0, getContext: () => stub } as unknown as HTMLCanvasElement;
  paintDynamic(canvas, microbeTones(loadPalette(paletteStainJson)), b, 1, {});
  return calls;
}

describe('тело по корзинам ядра (D283–D285)', () => {
  it('скорость видна формой: круг без жгутиков, затем вытянутое k 1,7 · 1,95 · 2,2 и 2 · 3 · 4 жгутика', () => {
    expect(bodyGeom(spec()).kind).toBe('round');
    expect(rotates(spec()), 'круглое тело не поворачивается — секторы по часам поля (C12)').toBe(false);
    const rows: [number, number, number][] = [
      [1, 1.7, 2],
      [2, 1.95, 3],
      [3, 2.2, 4],
    ];
    for (const [bin, k, n] of rows) {
      const G = bodyGeom(spec({ speedBin: bin, speed: 1.2 + bin * 0.2 }));
      expect(G.kind).toBe('long');
      expect(G.n).toBe(n);
      expect(G.L / (2 * G.W), `k корзины ${bin}`).toBeCloseTo(k, 6);
    }
  });

  it('площадь вытянутого тела равна площади круга радиуса 10·size (D283)', () => {
    for (const bin of [1, 2, 3]) {
      const G = bodyGeom(spec({ speedBin: bin }));
      let area = 0;
      const n = 4000;
      for (let i = 0; i < n; i++) {
        const x = -G.L / 2 + ((i + 0.5) / n) * G.L;
        area += 2 * longW(G, x, 0) * (G.L / n);
      }
      expect(area / (Math.PI * 100), `корзина ${bin}`).toBeCloseTo(1, 2);
    }
  });

  it('дробящийся — две доли с центрами на 1,2 радиуса доли, поворачивается по ходу (D285)', () => {
    const G = bodyGeom(spec({ split: 1 }));
    expect(G.kind).toBe('split');
    expect(G.d / G.a).toBeCloseTo(1.2, 9);
    expect(rotates(spec({ split: 1 }))).toBe(true);
  });

  it('пятно живучести — 0,30 · 0,42 · 0,66 · 0,80 радиуса, смещение убывает с ростом пятна (D284)', () => {
    expect([...HP_SPOT]).toEqual([0.3, 0.42, 0.66, 0.8]);
    // Тонкая мембрана 1,5 px: радиус — ровно доля радиуса тела, без урезания. Прежний потолок
    // 0,8 внутреннего радиуса сводил ступени 3 и 4 к 6,6 и 6,8 px — плейтест №2 (D300) видел бы три.
    const inner = 10 - 1.5;
    let prevOff = Infinity;
    for (const [bin, ratio] of HP_SPOT.entries()) {
      const s = spec({ hpBin: bin });
      const [n] = nucleiOf(bodyGeom(s), s);
      const off = Math.hypot(n.u, n.v);
      expect(n.r, `корзина ${bin}`).toBeCloseTo(ratio * 10, 9);
      expect(off + n.r, `корзина ${bin}: пятно внутри мембраны`).toBeLessThanOrEqual(inner + 1e-9);
      expect(off, `корзина ${bin}: смещение не растёт с пятном`).toBeLessThanOrEqual(prevOff);
      prevOff = off;
    }
    // Малые пятна смещены от центра: центр с кольцом вокруг читался мишенью.
    const small = spec({ hpBin: 0 });
    const [s0] = nucleiOf(bodyGeom(small), small);
    expect(Math.hypot(s0.u, s0.v)).toBeGreaterThan(0);
    // Соседние ступени различимы глазом: не меньше пикселя между радиусами.
    for (let bin = 1; bin < HP_SPOT.length; bin++) {
      const a = spec({ hpBin: bin - 1 });
      const b = spec({ hpBin: bin });
      expect(nucleiOf(bodyGeom(b), b)[0].r - nucleiOf(bodyGeom(a), a)[0].r).toBeGreaterThanOrEqual(1);
    }
    // толстая оболочка (3,5 px): пятно не больше половины внутреннего радиуса
    const thick = spec({ hpBin: 3, armorBin: 2 });
    const [t] = nucleiOf(bodyGeom(thick), thick);
    expect(t.r).toBeLessThanOrEqual(0.5 * (10 - 3.5) + 1e-9);
  });

  it('стойкость к фагоцитозу — шестиугольники, а не кружки: дубль формы для дальтоников (C12, C18.4)', () => {
    // Три стойкости в поясе различаются цветом И формой узора — шестиугольники, рёбра, точки. Кружки
    // вместо шестиугольников оставляли фагоцитозу и кислоте одну и ту же форму, различимую лишь
    // размером, и дубль C18.4 для игрока с дейтеранопией пропадал.
    for (const patch of [{}, { speedBin: 2, speed: 1.5 }]) {
      const plain = paintCalls(spec(patch));
      const kinetic = paintCalls(spec({ ...patch, resist: [2, 0, 0] }));
      const added = (m: string): number => (kinetic[m] ?? 0) - (plain[m] ?? 0);
      const shape = 'speedBin' in patch ? 'вытянутое' : 'круглое';
      expect(added('arc'), `${shape}: узор фагоцитоза не рисуется кружками`).toBe(0);
      expect(added('closePath'), `${shape}: шестиугольники замкнуты`).toBeGreaterThan(0);
      expect(added('lineTo'), `${shape}: по пять рёбер на шестиугольник`).toBe(5 * added('closePath'));
    }
  });

  it('жгутики: пучок с заднего полюса, число по корзине, длина 7,2 + 7,2·(v − 0,6) (D283)', () => {
    expect(flagellaPoints(spec(), 0)).toHaveLength(0);
    const s = spec({ speedBin: 2, speed: 1.5 });
    const fl = flagellaPoints(s, 0.3, 1.1);
    expect(fl).toHaveLength(3);
    const G = bodyGeom(s);
    for (const pts of fl) {
      // основание — у заднего полюса, кончик — позади тела
      expect(pts[0][0]).toBeLessThan(0);
      expect(pts[pts.length - 1][0]).toBeLessThan(-G.L / 2);
      const [x0] = pts[0];
      const [x1] = pts[pts.length - 1];
      expect(Math.abs(x1 - x0)).toBeGreaterThan(0.9 * flagLen(1.5));
    }
    expect(flagLen(1.3)).toBeCloseTo(12.24, 9);
  });

  it('дробящийся быстрее дикого: доли и пучок жгутиков с хвоста задней доли, число по корзине (D305)', () => {
    // дикий дробящийся — доли без жгутиков
    const wild = spec({ split: 1 });
    expect(bodyGeom(wild).n).toBe(0);
    expect(flagellaPoints(wild, 0.3)).toHaveLength(0);
    const rows: [number, number, number][] = [
      [1, 1.3, 2],
      [2, 1.5, 3],
      [3, 2, 4],
    ];
    for (const [bin, speed, n] of rows) {
      const s = spec({ split: 1, speedBin: bin, speed });
      const G = bodyGeom(s);
      expect(G.kind, 'форму держат доли, а не вытянутость').toBe('split');
      expect(G.n, `корзина ${bin}`).toBe(n);
      const fl = flagellaPoints(s, 0.3, 1.1);
      expect(fl).toHaveLength(n);
      const tail = -(G.d / 2 + G.a);
      for (const pts of fl) {
        // основание — в задней доле, у её хвоста; кончик — позади тела
        expect(pts[0][0]).toBeLessThan(-G.d / 2);
        expect(pts[0][0]).toBeGreaterThanOrEqual(tail);
        expect(pts[pts.length - 1][0]).toBeLessThan(tail);
        expect(Math.abs(pts[pts.length - 1][0] - pts[0][0])).toBeGreaterThan(0.9 * flagLen(speed));
      }
    }
  });
});

describe('курс тела — только по прошлому (D130, D291)', () => {
  it('хорда по истории: поворот на изломе начинается только после излома (D130)', () => {
    const track = new PoseTrack();
    for (let x = 0; x <= 100; x += 5) track.push(x, 50);
    // Тело стоит в самом изломе, следующий тик уведёт его вниз, но курс знает только прошлое: ровно 0.
    // Курс по пути вперёд (как `bodyPose` демо) здесь уже повернул бы к π/2.
    expect(track.chord(100, 50, 20)).toBe(0);
    // излом вниз: пока хорда захватывает горизонтальный участок, курс между 0 и π/2
    track.push(100, 55);
    const mid = track.chord(100, 55, 20);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(Math.PI / 2);
    for (let y = 60; y <= 90; y += 5) track.push(100, y);
    expect(track.chord(100, 90, 20)).toBeCloseTo(Math.PI / 2, 9);
  });

  it('поворот сглажен: не быстрее заданной скорости и без скачка через ±π', () => {
    const track = new PoseTrack();
    track.push(0, 0);
    track.push(5, 0);
    track.chord(5, 0, 4);
    const h = track.steer(Math.PI / 2, 0.05, 6);
    expect(h).toBeCloseTo(0.3, 9);
    // от π − 0,1 к −π + 0,1 — короткой дугой через π, а не через ноль
    track.heading = Math.PI - 0.1;
    const h2 = track.steer(-Math.PI + 0.1, 0.01, 6);
    expect(h2).toBeGreaterThan(Math.PI - 0.1);
  });
});

describe('ворота вспышек (D290)', () => {
  it('на ×3 выстрел каждые 1/3 с показывается не чаще 2 раз в секунду на источник', () => {
    const gate = makeGate(0.5);
    let shown = 0;
    for (let k = 0; k < 30; k++) if (gate('tower:0', k / 3)) shown++;
    // 10 с реального времени — не больше 20 показанных вспышек, и промежуток между ними ≥ 0,5 с
    expect(shown).toBeLessThanOrEqual(20);
    const g2 = makeGate(0.5);
    const times: number[] = [];
    for (let k = 0; k < 30; k++) if (g2('tower:0', k / 3)) times.push(k / 3);
    for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(0.5 - 1e-9);
    // источники независимы
    const g3 = makeGate(0.5);
    expect(g3('tower:0', 0)).toBe(true);
    expect(g3('tower:1', 0)).toBe(true);
  });
});

describe('состояния органа-ядра (D286)', () => {
  it('здоровое от 70 %, критическое до 25 % включительно, между — повреждено', () => {
    expect(organState(1000, 700, 250)).toBe('healthy');
    expect(organState(700, 700, 250)).toBe('healthy');
    expect(organState(699, 700, 250)).toBe('damaged');
    expect(organState(251, 700, 250)).toBe('damaged');
    expect(organState(250, 700, 250)).toBe('critical');
    expect(organState(0, 700, 250)).toBe('critical');
  });
});

/** Спека волны из N групп по две особи. */
function waveSpec(groups: number): WaveSpec {
  return {
    wave: 2,
    biomassBudget: 1000,
    groups: Array.from({ length: groups }, (_, i) => ({
      genome: new Int32Array(22).fill(i),
      count: 2,
      spawnIndex: 0,
      delayTicks: 0,
    })),
    champion: null,
    fallback: false,
  } as unknown as WaveSpec;
}

/** Карта с шаблоном. */
function card(id: string, template: string): MutationCard {
  return { id, template } as unknown as MutationCard;
}

describe('носители карт (D289)', () => {
  it('обещанные группы идут первыми в порядке карт; закрепление и чемпион группы не обещают', () => {
    const map = carrierGroups(
      [card('w2-e0', 'T_RESIST'), card('w2-e3', 'T_CONSOLIDATE'), card('w2-e5', 'T_SPEED')],
      waveSpec(6),
    );
    expect([...map.entries()]).toEqual([
      ['w2-e0', 0],
      ['w2-e5', 1],
    ]);
  });
});

describe('счётчик носителей карты (D289)', () => {
  it('первый из группы погиб, остальные ещё не вышли — «ещё не вышли», а не «погибли»', () => {
    const reg = new CreatureRegistry();
    reg.begin(waveSpec(2));
    const cards = [card('w2-e0', 'T_RESIST'), card('w2-e1', 'T_SPEED')];
    const feed = (words: number[]): void => reg.apply(new Int32Array(words), words.length / EVENT_STRIDE);
    feed([
      ...rec(1, EventType.WAVE_START, 2, 0, 2, 0),
      ...rec(1, EventType.SPAWN, 10, 0, 0, 0),
      ...rec(2, EventType.DEATH, 10, 0, 0, 0),
    ]);
    expect(cardCount(cards[0], cards, false, null, reg).kind).toBe('not_out');
    // Вышел и погиб второй — теперь вся группа погибла.
    feed([...rec(9, EventType.SPAWN, 11, 0, 0, 0), ...rec(10, EventType.DEATH, 11, 0, 0, 0)]);
    expect(cardCount(cards[0], cards, false, null, reg).kind).toBe('died');
  });
});

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

describe('носитель карты — по геному, а не по номеру группы (D306)', () => {
  it('два врага из разных групп с одинаковым геномом — оба носители, оба под флажком, счётчик считает обоих', () => {
    // Группа 0 обещана первой карте; группа 2 — тот же геном ещё раз: шаг 2 `composeWave` может снова
    // вытянуть ту же элиту ниши.
    const spec = waveSpec(3);
    spec.groups[2].genome = Int32Array.from(spec.groups[0].genome);
    const cards = [card('w2-e0', 'T_RESIST'), card('w2-e1', 'T_SPEED')];
    // Флажки мира и приглушение читают это множество групп.
    expect([...carrierMap(cards, spec).entries()]).toEqual([
      ['w2-e0', [0, 2]],
      ['w2-e1', [1]],
    ]);
    // Строительство: «N в волне» — все группы с этим геномом.
    const reg = new CreatureRegistry();
    reg.begin(spec);
    expect(cardCount(cards[0], cards, true, spec, reg)).toEqual({ kind: 'in_wave', n: 4 });
    // Бой: один враг из обещанной группы, другой — из повтора.
    const feed = (words: number[]): void => reg.apply(new Int32Array(words), words.length / EVENT_STRIDE);
    feed([
      ...rec(1, EventType.WAVE_START, 3, 0, 3, 0),
      ...rec(1, EventType.SPAWN, 10, 0, 0, 0),
      ...rec(1, EventType.SPAWN, 11, 2, 2, 0),
      ...rec(1, EventType.MOVE, 10, 0, 1024, 1024),
      ...rec(1, EventType.MOVE, 11, 0, 2048, 1024),
    ]);
    expect(cardCount(cards[0], cards, false, null, reg)).toEqual({ kind: 'on_field', n: 2 });
    for (const id of [10, 11]) {
      const c = reg.byId.get(id);
      if (c === undefined) throw new Error(`существа ${id} нет`);
      const who = creatureKind(c, cards, spec, content);
      expect(who.kind, `враг ${id} — носитель`).toBe('carrier');
      expect(who.kind === 'carrier' ? who.card.id : null).toBe('w2-e0');
    }
    // Итог «0 · …» — по всем таким группам вместе: погиб один из двух — остальные ещё впереди.
    feed([...rec(2, EventType.DEATH, 10, 0, 0, 0), ...rec(2, EventType.DEATH, 11, 0, 0, 0)]);
    expect(cardCount(cards[0], cards, false, null, reg).kind).toBe('not_out');
  });

  it('носители «закрепления» — враги с геномом её элита, хоть обещанной группы у неё нет (D312)', () => {
    // Группа 2 — геном элита карты закрепления, вытянутый жребием шага 2 `composeWave`. Раньше у
    // карты было «нет в волне», а враг из этой группы подписывался «нет среди карт поколения N».
    const spec = waveSpec(3);
    const elite = Int32Array.from(spec.groups[2].genome);
    const fixed: ShownCard = { ...card('w2-e5', 'T_CONSOLIDATE'), eliteGenome: elite };
    const cards: ShownCard[] = [card('w2-e0', 'T_RESIST'), card('w2-e1', 'T_SPEED'), fixed];
    expect(carrierMap(cards, spec).get('w2-e5')).toEqual([2]);
    const reg = new CreatureRegistry();
    reg.begin(spec);
    expect(cardCount(fixed, cards, true, spec, reg)).toEqual({ kind: 'in_wave', n: 2 });
    const feed = (words: number[]): void => reg.apply(new Int32Array(words), words.length / EVENT_STRIDE);
    feed([...rec(1, EventType.WAVE_START, 3, 0, 3, 0), ...rec(1, EventType.SPAWN, 12, 2, 2, 0)]);
    feed([...rec(1, EventType.MOVE, 12, 0, 1024, 1024)]);
    const c = reg.byId.get(12);
    if (c === undefined) throw new Error('существа 12 нет');
    const who = creatureKind(c, cards, spec, content);
    expect(who.kind === 'carrier' ? who.card.id : who.kind).toBe('w2-e5');
    // Генома закрепления в волне нет — «нет в волне» остаётся правдой.
    const absent: ShownCard = { ...fixed, eliteGenome: Int32Array.from(elite).fill(7) };
    expect(cardCount(absent, [cards[0], cards[1], absent], true, spec, reg)).toEqual({ kind: 'none', n: 0 });
  });

  it('геномы двух карт совпали — враг принадлежит первой карте в порядке карт', () => {
    const spec = waveSpec(2);
    spec.groups[1].genome = Int32Array.from(spec.groups[0].genome);
    const cards = [card('w2-e0', 'T_RESIST'), card('w2-e1', 'T_SPEED')];
    expect([...carrierMap(cards, spec).entries()]).toEqual([
      ['w2-e0', [0, 1]],
      ['w2-e1', []],
    ]);
  });
});

/** Запись журнала. */
function rec(tick: number, type: number, subject: number, object: number, a: number, b: number): number[] {
  return [tick, type, subject, object, a, b];
}

describe('реестр существ (D288)', () => {
  it('считает вышедших, погибших и дошедших по группам; выбор — по нарисованному телу с упреждением', () => {
    const reg = new CreatureRegistry();
    reg.begin(waveSpec(2));
    const words = [
      ...rec(1, EventType.WAVE_START, 2, 0, 2, 0),
      ...rec(1, EventType.SPAWN, 10, 0, 0, 0),
      ...rec(1, EventType.SPAWN, 11, 1, 1, 1),
      ...rec(1, EventType.MOVE, 10, 0, 1024, 1024),
      ...rec(1, EventType.MOVE, 11, 0, 4096, 1024),
      ...rec(2, EventType.MOVE, 10, 0, 1024 + 64, 1024),
      ...rec(2, EventType.DEATH, 11, 0, 0, 0),
    ];
    reg.apply(new Int32Array(words), words.length / EVENT_STRIDE);
    expect(reg.group(0)).toEqual({ total: 2, spawned: 1, died: 0, leaked: 0 });
    expect(reg.group(1)).toEqual({ total: 2, spawned: 1, died: 1, leaked: 0 });
    expect(reg.progress()).toEqual({ total: 4, resolved: 1 });
    // существо 10: 34 px поля по x, движется вправо на 2 px за тик
    const c = reg.byId.get(10);
    expect(c?.x).toBe(34);
    expect(reg.pick(34, 32, 0, 1)?.id).toBe(10);
    // щелчок туда, где тело было 0,18 с назад (≈ 3,6 тика ⇒ 7 px левее), всё равно попадает
    expect(reg.pick(27, 32, 0.18, 1)?.id).toBe(10);
    expect(reg.pick(200, 200, 0.18, 1)).toBeNull();

    // След нарисованных мест: тело прошло излом — сначала вправо, потом вниз. Там, где оно было
    // 0,15 с назад (до излома), выбор по следу попадает, хотя отмотка по скорости последнего тика
    // (вниз) ушла бы в пустоту.
    const pts: [number, number][] = [
      [34, 32],
      [44, 32],
      [54, 32],
      [54, 42],
      [54, 52],
    ];
    const body = reg.byId.get(10);
    if (body === undefined) throw new Error('существа 10 нет');
    pts.forEach(([x, y], k) => {
      body.px = x;
      body.py = y;
      reg.sample(1000 + k * 50, 300);
    });
    const now = 1000 + 4 * 50;
    expect(reg.pick(44, 32, 0.18, 1, now)?.id, 'место 0,15 с назад — по следу').toBe(10);
    expect(reg.pick(44, 32, 0, 1, now), 'без упреждения старое место не выбирает').toBeNull();
    expect(reg.pick(4, 32, 0.18, 1, now), 'место, где тела в окне следа не было, не выбирает').toBeNull();
  });
});
