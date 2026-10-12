/**
 * T-0.2.4 · башни: выбор цели, конвейер урона, периодика и поле замедления.
 *
 * Файл заведён этой карточкой; порядок тика и `stepWave` дописывает в него T-0.2.5 (таблица
 * «Скелет репозитория» закрепляет за `packages/core/test/sim.test.ts` оба набора тестов).
 *
 * Что здесь проверяется и почему именно так.
 *
 * 1. **Порядок конвейера удара** (§6.1, C4): стойкость применяется до оболочки, оболочка
 *    вычитается последней, `max(1, …)` закрывается ПОСЛЕ вычитания. Перестановка скобок даёт
 *    правдоподобные числа (0 или 5 вместо 1) и ломает всю контр-логику — поэтому проверочный
 *    пример документа стоит здесь тестом, а не иллюстрацией.
 * 2. **Тай-брейк выбора цели** (D77): при равном `distBase` побеждает меньший `id` существа, а не
 *    меньший слот. Слот и `id` расходятся сразу после первого переиспользования (D75), поэтому
 *    тест ставит их в противоречие намеренно.
 * 3. **`dpsEffective` у башни без удара** (D182) и **приведение периодики к 20 тикам** (D183):
 *    оба числа уезжают в `expectedDamage`, оттуда в цену каждой клетки поля.
 * 4. **Сильнейший источник замедления, а не сумма** (D181, D82).
 * 5. **Заморозка хэша**: колонки горения `burnTicks`/`burnDps` — единственное, что эта карточка
 *    добавила к раскладке T-0.2.3, и их позиции закреплены тестом.
 * 6. **Зарывшееся существо** (C4, C5 ген 15): его не берёт в цель и не задевает площадью никто,
 *    кроме `enzymatic`. Ген заперт в фазе 0, но правило замерзает в хэше вместе с раскладкой.
 * 7. **Направление ключей §6.3**: `first`/`last` по `distBase`, `highest_hp`/`lowest_hp` по HP,
 *    `fastest` по скорости, `most_grouped` по числу соседей. Каждый тест устроен так, что
 *    правильный ответ — существо с БОЛЬШИМ `id`: обнулённый ключ и перевёрнутый знак одинаково
 *    роняют его на тай-брейк D77 (меньший `id`), то есть подмена значения в реализации видна.
 *
 * Режим детерминизма §17.2 действует и на тест: эталоны выписаны числами, `Math.*` кроме
 * разрешённых не зовётся.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import type { ContentIndex, GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { Genome } from '../src/genome/genome';
import { GENE, wildTypeGenome } from '../src/genome/genome';
import { flowFieldClass } from '../src/genome/phenotype';
import { passableFor } from '../src/flowfield/flowfield';
import { CellType, applyLayout, makeGrid, neighbor } from '../src/grid/grid';
import { canPlace } from '../src/grid/can-place';
import type { Action } from '../src/sim/actions';
import type { BarrierInstance, Layout, Lvl, TargetPriority, TowerInstance } from '../src/sim/layout';
import type { SimState } from '../src/sim/state';
import {
  CREATURE_COLUMN_COUNT,
  CreatureColumn,
  CreatureState,
  FLOW_VARIANT,
  FLOW_VARIANTS,
  TowerColumn,
  allocSlot,
  freeSlot,
  startWave,
} from '../src/sim/state';
import { DeathCause, stepWave, waveOver } from '../src/sim/step';
import { EVENT_STRIDE, EventType } from '../src/sim/events';
import { FNV_OFFSET, FNV_OFFSET_B, fnv1a32Words, hashState, hashWaveEnd } from '../src/hash/fnv';
import {
  aoeTargets,
  applyDamage,
  applyPeriodic,
  dpsEffective,
  hitTicksEff,
  priorityKey,
  selectTarget,
  slowPermilleAt,
  strikeDamage,
} from '../src/sim/towers';
import type { WaveSpec } from '../src/sim/wave-spec';
import { PROTO_TOWER_IDS, protoLayout } from '../src/sim/proto-layout';
import { finishWave, simulateWave } from '../src/sim/simulate';
// Фикстура волны T-0.2.6: её же читает `determinism.test.ts`, поэтому она несёт свой индекс
// контента. Второй экземпляр `ContentIndex` в этом файле ничего не стоит — `loadContent` чиста, а
// общая фикстура важнее: две копии волны разошлись бы молча, и два файла сравнивали бы разное.
import {
  testBiome,
  testContent,
  testLayout,
  testWaveSpec,
  testWaveSpecSkewed,
  testWaveSpecToCap,
  testWaveSpecVaried,
} from './fixtures/wave';

const content: ContentIndex = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

const bloodstream = content.biomes['biome:bloodstream'];
const W = bloodstream.width;

/** Сид забега из примера реплея C13 (0x12345678) — тот же, что в `state.test.ts`. */
const SEED = 305419896;

/** Клетка 1024 мировых единицы (C3); существо ставится в её центр. */
const CELL_UNITS = 1024;

function cellOf(x: number, y: number): number {
  return y * W + x;
}

function tower(id: number, type: string, x: number, y: number, priority?: TargetPriority): TowerInstance {
  const data = content.towers[type];
  return {
    id,
    type,
    x,
    y,
    a: 0,
    b: 0,
    priority: priority ?? data.priority,
    hp: data.hp,
    disabledTicks: 0,
    invested: data.cost,
  };
}

function layoutOf(towers: TowerInstance[], barriers: BarrierInstance[] = []): Layout {
  return { biome: 'biome:bloodstream', towers, barriers, zones: [] };
}

/**
 * Барьер `fibroblast` на строимой клетке: HP 400 / 800 / 1600 по ветке A (§6.2).
 *
 * Нужен ровно одному тесту — составу `hashState` (§17.4): на пустом `barriers[]` слагаемое
 * `s.barrierHp` в хэше не наблюдаемо вовсе.
 */
function barrier(id: number, x: number, y: number, hp: number, a: Lvl): BarrierInstance {
  return { id, x, y, hp, a, b: 0 };
}

function specOf(genomes: Genome[]): WaveSpec {
  return {
    wave: 1,
    biomassBudget: 400,
    groups: genomes.map((genome, i) => ({ genome, count: 1, spawnIndex: i === 0 ? 0 : 1, delayTicks: 0 })),
    fallback: false,
  };
}

/**
 * Поставить существо в центр клетки и привести его в боевое состояние — ровно те колонки, которые
 * заполнит спавн T-0.2.5. Здесь они пишутся руками: тик — следующая карточка, а башням нужен только
 * заполненный слот.
 */
function place(state: SimState, groupIndex: number, x: number, y: number, hp: number): number {
  const slot = allocSlot(state);
  const columns = state.creatures.columns;
  columns[CreatureColumn.groupIndex][slot] = groupIndex;
  columns[CreatureColumn.x][slot] = x * CELL_UNITS + CELL_UNITS / 2;
  columns[CreatureColumn.y][slot] = y * CELL_UNITS + CELL_UNITS / 2;
  columns[CreatureColumn.cell][slot] = cellOf(x, y);
  columns[CreatureColumn.hp][slot] = hp;
  columns[CreatureColumn.maxHp][slot] = hp;
  columns[CreatureColumn.state][slot] = CreatureState.moving;
  state.alive++;
  return slot;
}

/**
 * Сумма отметок тепловой карты — число событий, которые в неё легли.
 *
 * Карты `deathHeat` и `leakHeat` одной длины по построению (обе — с поле биома), поэтому длиной они
 * не различаются вовсе и перестановка полей `WaveResult` под проверкой длины неразличима. Сумма же
 * у каждой своя и равна своему счётчику штук (D175).
 *
 * @param heat тепловая карта: индекс — клетка, значение — число отметок
 */
function sumOf(heat: Int32Array): number {
  let total = 0;
  for (let cell = 0; cell < heat.length; cell++) total += heat[cell];
  return total;
}

/** Геном дикого типа с точечными правками — вход всех тестов конвейера урона. */
function genomeWith(edits: Record<number, number>): Genome {
  const g = wildTypeGenome(content);
  for (const key of Object.keys(edits)) g[Number(key)] = edits[Number(key)];
  return g;
}

describe('T-0.2.4 · башни: цель, урон, периодика, замедление', () => {
  it('20 kinetic против стойкости 0.5 и оболочки 10 дают 1', () => {
    // Проверочный пример §6.1 и C4 дословно: `trunc(20 × 500/1000) − 10 = 0 → 1`.
    const armored = genomeWith({ [GENE.resist_kinetic]: 500, [GENE.armor_shell]: 10 });
    const state = startWave(content, layoutOf([tower(0, 'tower:macrophage', 2, 1)]), specOf([armored]), SEED);
    const slot = place(state, 0, 3, 2, 100);

    expect(applyDamage(state, 0, slot, 20, 'damage:kinetic')).toBe(1);

    // Урон применён, а не только посчитан: `applyDamage` — шаг конвейера, а не калькулятор.
    expect(state.creatures.columns[CreatureColumn.hp][slot]).toBe(99);

    // Два неверных порядка, каждый из которых выглядит правдоподобно и даёт другое число:
    // оболочка до стойкости — `trunc((20 − 10) × 500/1000) = 5`; `max` до вычитания оболочки —
    // `max(1, 10) − 10 = 0`. Ни 5, ни 0 здесь появиться не может.
    expect(applyDamage(state, 0, slot, 20, 'damage:kinetic')).not.toBe(5);
    expect(state.creatures.columns[CreatureColumn.hp][slot]).toBe(98);
  });

  it('оболочка не режет периодический урон, а стойкость режет', () => {
    // C4: «периодический урон … `armor_shell` к нему не применяется, стойкости — применяются».
    const shell = genomeWith({ [GENE.armor_shell]: 30 });
    const resistant = genomeWith({ [GENE.resist_oxidative]: 500 });
    const state = startWave(content, layoutOf([tower(0, 'tower:neutrophil', 2, 1)]), specOf([shell, resistant]), SEED);
    const thick = place(state, 0, 3, 2, 100);
    const burned = place(state, 1, 3, 2, 100);

    // Удар нейтрофила поджигает обоих (D162: `burn` dps 4, ticks 60).
    applyDamage(state, 0, thick, 12, 'damage:oxidative');
    applyDamage(state, 0, burned, 12, 'damage:oxidative');
    const hp = state.creatures.columns[CreatureColumn.hp];
    const afterHit = [hp[thick], hp[burned]];

    applyPeriodic(state);

    // Оболочка 30 периодику не трогает: 4 × 1000 × 1000 = 4 000 000 единиц остатка — 2 HP (D314).
    expect(afterHit[0] - hp[thick]).toBe(2);
    // Стойкость 0.5 режет: 4 × 1000 × 500 = 2 000 000 — 1 HP.
    expect(afterHit[1] - hp[burned]).toBe(1);
  });

  it('горение живёт 60 тиков и снимает 12 HP шестью начислениями', () => {
    // 4 DPS × 3 с = 12 HP; часы периодики глобальные, раз в 10 тиков (D78), поэтому начислений
    // ровно шесть, а не двенадцать и не три.
    const wild = wildTypeGenome(content);
    const state = startWave(content, layoutOf([tower(0, 'tower:neutrophil', 2, 1)]), specOf([wild]), SEED);
    const slot = place(state, 0, 3, 2, 100);
    applyDamage(state, 0, slot, 12, 'damage:oxidative');
    const hp = state.creatures.columns[CreatureColumn.hp];
    const afterHit = hp[slot];

    let ticks = 0;
    while (state.creatures.columns[CreatureColumn.burnTicks][slot] > 0) {
      applyPeriodic(state);
      ticks++;
    }

    expect(ticks).toBe(6);
    expect(afterHit - hp[slot]).toBe(12);
    expect(state.creatures.columns[CreatureColumn.burnDps][slot]).toBe(0);
  });

  it('удар округляется, а не усекается: 1 ‰ стойкости не снимает единицу из 12', () => {
    // D314: `max(1, roundHalfUp(trunc(base × mult × (1000 − r) / 1000)) − armor)`, аргумент
    // `roundHalfUp` — милли (D158). 12 × 959 = 11 508 милли → 12; 12 × 958 = 11 496 → 11. Усечение
    // давало 11 уже при r = 1.
    expect(strikeDamage(12, 1000, 1, 0)).toBe(12);
    expect(strikeDamage(12, 1000, 41, 0)).toBe(12);
    expect(strikeDamage(12, 1000, 42, 0)).toBe(11);
    // Проверочный пример §6.1 не сдвинулся: 20 × 500 = 10 000 милли → 10, 10 − 10 = 0 → 1.
    expect(strikeDamage(20, 1000, 500, 10)).toBe(1);
  });

  it('горение копит остаток: малая стойкость режет его пропорционально, без пола', () => {
    // D314: начисление прибавляет к остатку `dps × mult × (1000 − r)` в единицах 1/2 000 000 HP и
    // снимает целую часть. Горение 4 DPS × 3 с при r = 0, 1 и 800 ‰ даёт 12, 11 и 2 HP — вместо
    // 12, 6 и 6 у прежнего `max(1, trunc(…))` на каждом начислении.
    const genomes = [0, 1, 800].map((r) => genomeWith({ [GENE.resist_oxidative]: r }));
    const state = startWave(content, layoutOf([tower(0, 'tower:neutrophil', 2, 1)]), specOf(genomes), SEED);
    const columns = state.creatures.columns;
    const slots = genomes.map((_, group) => {
      const slot = place(state, group, 3, 2, 100);
      columns[CreatureColumn.burnTicks][slot] = 60;
      columns[CreatureColumn.burnDps][slot] = 4;
      return slot;
    });

    for (let accrual = 0; accrual < 6; accrual++) applyPeriodic(state);

    expect(slots.map((slot) => 100 - columns[CreatureColumn.hp][slot])).toEqual([12, 11, 2]);
    // Дробная часть ждёт следующего начисления и лежит в колонке: 6 × 3 996 000 − 11 × 2 000 000 и
    // 6 × 800 000 − 2 × 2 000 000.
    expect(slots.map((slot) => columns[CreatureColumn.burnAcc][slot])).toEqual([0, 1_976_000, 800_000]);
  });

  it('при равном distBase приоритет first берёт меньший id', () => {
    // Карта `bloodstream` зеркально симметрична относительно границы рядов 7 и 8, а ядро занимает
    // ровно эти два ряда, поэтому у клеток (20, 6) и (20, 9) базовое расстояние совпадает (D77).
    const wild = wildTypeGenome(content);
    // Комплемент R = 4.0 накрывает обе клетки: (1, 0) и (1, 3) от (21, 6). Приоритет переставлен на
    // `first` — игрок меняет его бесплатно (§6.3), и читается он из колонки, а не из данных башни.
    const state = startWave(content, layoutOf([tower(0, 'tower:complement', 21, 6, 'first')]), specOf([wild]), SEED);
    const north = cellOf(20, 6);
    const south = cellOf(20, 9);
    expect(state.distBase[north]).toBe(state.distBase[south]);

    const first = place(state, 0, 20, 6, 40); // слот 0, id 0
    const second = place(state, 0, 20, 9, 40); // слот 1, id 1
    expect(priorityKey(state, 0, first)).toBe(priorityKey(state, 0, second));
    expect(selectTarget(state, 0)).toBe(first);

    // Теперь слот 0 переиспользуется и получает id 2 — больший, чем у слота 1. Если бы тай-брейк
    // шёл по слоту, ответ не изменился бы; по `id` (D77) он обязан стать слотом 1.
    freeSlot(state, first);
    const reused = place(state, 0, 20, 6, 40);
    expect(reused).toBe(first);
    expect(state.creatures.columns[CreatureColumn.id][reused]).toBe(2);
    expect(selectTarget(state, 0)).toBe(second);
  });

  it('радиус включительный, а цель вне радиуса не выбирается', () => {
    // D106: попадание при `dist² ≤ R²`. Макрофаг R = 2.5 из (2, 1): клетка (4, 2) даёт (2, 1) —
    // 5 ≤ 6.25; клетка (5, 2) даёт (3, 1) — 10 > 6.25.
    const wild = wildTypeGenome(content);
    const state = startWave(content, layoutOf([tower(0, 'tower:macrophage', 2, 1)]), specOf([wild]), SEED);
    const inside = place(state, 0, 4, 2, 40);
    expect(selectTarget(state, 0)).toBe(inside);

    freeSlot(state, inside);
    place(state, 0, 5, 2, 40);
    expect(selectTarget(state, 0)).toBe(-1);
  });

  it('башня с приоритетом none цель не выбирает', () => {
    // Тучная клетка не бьёт: у неё нет цели, а поле применяется к скорости существа (D168, C4).
    const wild = wildTypeGenome(content);
    const state = startWave(content, layoutOf([tower(0, 'tower:mast_cell', 2, 1)]), specOf([wild]), SEED);
    place(state, 0, 3, 2, 40);
    expect(selectTarget(state, 0)).toBe(-1);
  });

  it('зарывшееся существо берёт в цель только кислота', () => {
    // C5 ген 15: под землёй «kinetic/oxidative не попадают и не выбирают цель, enzymatic ×1»;
    // C4: `enzymatic` — единственный тип, который «поражает зарывшихся», и единственная прототипная
    // кислота — комплемент. Ген `burrow` в фазе 0 заперт (§7.7), состояние ставится руками.
    const wild = wildTypeGenome(content);
    const layout = layoutOf([
      tower(0, 'tower:neutrophil', 2, 1, 'first'), // oxidative, R 1.75
      tower(1, 'tower:complement', 5, 1, 'first'), // enzymatic, R 4.0
    ]);
    const state = startWave(content, layout, specOf([wild]), SEED);
    const slot = place(state, 0, 3, 2, 40);

    // На поверхности цель у обеих башен одна и та же — значит, дальше меняется ровно состояние.
    expect(selectTarget(state, 0)).toBe(slot);
    expect(selectTarget(state, 1)).toBe(slot);

    state.creatures.columns[CreatureColumn.state][slot] = CreatureState.underground;
    expect(selectTarget(state, 0)).toBe(-1);
    expect(selectTarget(state, 1)).toBe(slot);
  });

  it('площадной удар не задевает зарывшееся существо', () => {
    // Вторая половина того же правила C5: «не попадают» — не только «не выбирают цель». Площадной
    // удар цель не выбирает, но урон наносит, и без фильтра нейтрофил снимал бы с зарывшегося HP и
    // поджигал бы его (`applyDamage` → `igniteBurn`), отобрав у кислоты её единственную роль (C4).
    const wild = wildTypeGenome(content);
    const state = startWave(content, layoutOf([tower(0, 'tower:neutrophil', 2, 1)]), specOf([wild]), SEED);
    const target = place(state, 0, 3, 2, 100);
    const buried = place(state, 0, 3, 2, 100);
    state.creatures.columns[CreatureColumn.x][buried] += 512; // полклетки — внутри 768 единиц D162

    const out = new Int32Array(8);
    expect(aoeTargets(state, 0, target, out)).toBe(2);
    expect([out[0], out[1]]).toEqual([target, buried]);

    // Тот же сосед под землёй из списка выпадает, а сама цель остаётся ровно одна (D84).
    state.creatures.columns[CreatureColumn.state][buried] = CreatureState.underground;
    expect(aoeTargets(state, 0, target, out)).toBe(1);
    expect(out[0]).toBe(target);
  });

  it('приоритет most_grouped берёт цель с наибольшим числом соседей', () => {
    // C4: «В гуще» — больше соседей в 1 клетке. Одиночка встаёт ПЕРВОЙ и получает наименьший id:
    // если ключ приоритета обнулить, все кандидаты сравняются и тай-брейк D77 выберет именно её.
    const wild = wildTypeGenome(content);
    const layout = layoutOf([tower(0, 'tower:macrophage', 2, 1, 'most_grouped')]);
    const state = startWave(content, layout, specOf([wild]), SEED);
    const lone = place(state, 0, 4, 2, 40); // id 0; до гущи 2 клетки — не сосед никому
    const grouped = place(state, 0, 2, 3, 40); // id 1
    place(state, 0, 2, 3, 40); // id 2
    place(state, 0, 2, 3, 40); // id 3

    expect(priorityKey(state, 0, lone)).toBe(0);
    expect(priorityKey(state, 0, grouped)).toBe(2);
    expect(selectTarget(state, 0)).toBe(grouped);
  });

  it('приоритеты first и last ранжируют по distBase в противоположные стороны', () => {
    // §6.3: `first` — ближе к ядру по пути, `last` — дальше; метрика обоих — базовое поле (D77).
    const near = cellOf(4, 2); // ближе к ядру (восток карты)
    const far = cellOf(2, 2);

    const first = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 1, 'first')]),
      specOf([wildTypeGenome(content)]),
      SEED,
    );
    expect(first.distBase[far]).toBeGreaterThan(first.distBase[near]);
    const behind = place(first, 0, 2, 2, 40); // id 0
    const ahead = place(first, 0, 4, 2, 40); // id 1
    expect(priorityKey(first, 0, ahead)).toBe(-first.distBase[near]);
    expect(priorityKey(first, 0, behind)).toBe(-first.distBase[far]);
    expect(selectTarget(first, 0)).toBe(ahead);

    const last = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 1, 'last')]),
      specOf([wildTypeGenome(content)]),
      SEED,
    );
    const lastAhead = place(last, 0, 4, 2, 40); // id 0
    const lastBehind = place(last, 0, 2, 2, 40); // id 1
    expect(priorityKey(last, 0, lastBehind)).toBe(last.distBase[far]);
    expect(priorityKey(last, 0, lastAhead)).toBe(last.distBase[near]);
    expect(selectTarget(last, 0)).toBe(lastBehind);
  });

  it('приоритеты highest_hp и lowest_hp ранжируют по HP в противоположные стороны', () => {
    // §6.3: «Самый живучий» и «Самый слабый». Победитель в обоих случаях встаёт вторым и получает
    // больший id, поэтому перевёрнутый знак ключа виден сразу.
    const highest = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 1, 'highest_hp')]),
      specOf([wildTypeGenome(content)]),
      SEED,
    );
    const weak = place(highest, 0, 2, 2, 10); // id 0
    const strong = place(highest, 0, 4, 2, 90); // id 1
    expect(priorityKey(highest, 0, strong)).toBe(90);
    expect(priorityKey(highest, 0, weak)).toBe(10);
    expect(selectTarget(highest, 0)).toBe(strong);

    const lowest = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 1, 'lowest_hp')]),
      specOf([wildTypeGenome(content)]),
      SEED,
    );
    const tough = place(lowest, 0, 2, 2, 90); // id 0
    const frail = place(lowest, 0, 4, 2, 10); // id 1
    expect(priorityKey(lowest, 0, frail)).toBe(-10);
    expect(priorityKey(lowest, 0, tough)).toBe(-90);
    expect(selectTarget(lowest, 0)).toBe(frail);
  });

  it('приоритет fastest берёт самое быстрое существо', () => {
    // §6.3: «Самый быстрый». Ключ — скорость в мировых единицах за тик, и чем она больше, тем лучше
    // цель; знак минус дал бы медленного, у которого id меньше, — то есть ответ по тай-брейку.
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 1, 'fastest')]),
      specOf([wildTypeGenome(content)]),
      SEED,
    );
    const slow = place(state, 0, 2, 2, 40); // id 0
    const fast = place(state, 0, 4, 2, 40); // id 1
    const speed = state.creatures.columns[CreatureColumn.speed];
    speed[slow] = 100;
    speed[fast] = 200;

    expect(priorityKey(state, 0, fast)).toBe(200);
    expect(priorityKey(state, 0, slow)).toBe(100);
    expect(selectTarget(state, 0)).toBe(fast);
  });

  it('приоритеты marked_first и unmarked_first ставят группу выше расстояния', () => {
    // C4 и §6.3: первичный ключ — «мечено / не мечено», вторичный внутри группы — `first`, затем
    // меньший `id`. Метящих башен в фазе 0 нет (`b_cell` и `dendritic` — фаза 1), но приоритет
    // живёт в колонке башни и переключается игроком бесплатно на любой (§6.3), а колонка
    // `markedTicks` уже есть, — поэтому оба режима проверяются здесь, а не откладываются.
    const wild = wildTypeGenome(content);
    const far = cellOf(2, 2);
    const near = cellOf(4, 2);
    const nearest = cellOf(5, 2); // ближе к ядру, чем оба кандидата «своей» группы

    const marked = startWave(
      content,
      layoutOf([tower(0, 'tower:complement', 2, 1, 'marked_first')]),
      specOf([wild]),
      SEED,
    );
    expect(marked.distBase[far]).toBeGreaterThan(marked.distBase[near]);
    expect(marked.distBase[near]).toBeGreaterThan(marked.distBase[nearest]);
    const markedFar = place(marked, 0, 2, 2, 40); // id 0
    const markedNear = place(marked, 0, 4, 2, 40); // id 1 — ответ
    const plainNearest = place(marked, 0, 5, 2, 40); // id 2, ближе всех и без метки
    marked.creatures.columns[CreatureColumn.markedTicks][markedFar] = 40;
    marked.creatures.columns[CreatureColumn.markedTicks][markedNear] = 40;
    expect(priorityKey(marked, 0, markedNear)).toBe(1_000_000 - marked.distBase[near]);
    expect(priorityKey(marked, 0, plainNearest)).toBe(-marked.distBase[nearest]);
    // Метка перевешивает расстояние (иначе выиграл бы `plainNearest`), а внутри меченых работает
    // вторичный ключ `first` (иначе выиграл бы `markedFar` — он же и с меньшим `id`).
    expect(selectTarget(marked, 0)).toBe(markedNear);

    const unmarked = startWave(
      content,
      layoutOf([tower(0, 'tower:complement', 2, 1, 'unmarked_first')]),
      specOf([wild]),
      SEED,
    );
    const plainFar = place(unmarked, 0, 2, 2, 40); // id 0
    const plainNear = place(unmarked, 0, 4, 2, 40); // id 1 — ответ
    const markedNearest = place(unmarked, 0, 5, 2, 40); // id 2
    unmarked.creatures.columns[CreatureColumn.markedTicks][markedNearest] = 40;
    expect(priorityKey(unmarked, 0, plainNear)).toBe(1_000_000 - unmarked.distBase[near]);
    expect(priorityKey(unmarked, 0, plainFar)).toBe(1_000_000 - unmarked.distBase[far]);
    expect(priorityKey(unmarked, 0, markedNearest)).toBe(-unmarked.distBase[nearest]);
    expect(selectTarget(unmarked, 0)).toBe(plainNear);
  });

  it('dpsEffective башни без удара равен нулю, а периодика приведена к 20 тикам', () => {
    const wild = wildTypeGenome(content);
    const mast = tower(0, 'tower:mast_cell', 2, 1);
    const neutrophil = tower(1, 'tower:neutrophil', 4, 1);
    const macrophage = tower(2, 'tower:macrophage', 6, 1);

    // D182: `hitTicks = 0` — ударная часть НОЛЬ, а не единица; буквальная D88 дала бы Infinity.
    expect(dpsEffective(content, mast, wild)).toBe(0);
    // D183: удар 12 (12 × 20/20) плюс горение 2 за 10 тиков, приведённое к 20 тикам, — 12 + 4 = 16.
    expect(dpsEffective(content, neutrophil, wild)).toBe(16);
    // Макрофаг: 20 × 20/20 = 20 — то самое число, из которого §5.3 выводит `expectedDamage = 16`.
    expect(dpsEffective(content, macrophage, wild)).toBe(20);

    // Стойкости и оболочка учитываются при `markPenalty = 0` (D88): `max(1, trunc(20 × 500/1000)
    // − 10) = 1`, то есть 1 × 20/20 = 1.
    const armored = genomeWith({ [GENE.resist_kinetic]: 500, [GENE.armor_shell]: 10 });
    expect(dpsEffective(content, macrophage, armored)).toBe(1);

    // D314: оценка считается теми же формулами, что и тик. 1 ‰ стойкости к огню оставляет
    // нейтрофилу 16 (удар 11 988 милли → 12, горение за 20 тиков 3 996 → 4); прежнее усечение
    // давало 13. Половина стойкости — 6 + 2 = 8.
    expect(dpsEffective(content, neutrophil, genomeWith({ [GENE.resist_oxidative]: 1 }))).toBe(16);
    expect(dpsEffective(content, neutrophil, genomeWith({ [GENE.resist_oxidative]: 500 }))).toBe(8);
  });

  it('hitTicksEff округляет по roundHalfUp и по D87 не опускается ниже одного тика', () => {
    // D87 в единицах D158: `roundHalfUp` принимает милли-единицы, а аргумент D87 — тики.
    expect(hitTicksEff(content, tower(0, 'tower:macrophage', 2, 1))).toBe(20);

    // Внешний `max(1, …)` D87 исключений не знает: у башни с `hitTicks = 0` период равен 1, а не 0.
    // D182 говорит только про ударную часть `dpsEffective` и на период не распространяется.
    expect(hitTicksEff(content, tower(0, 'tower:mast_cell', 2, 1))).toBe(1);

    // Признак «башня не бьёт» — сами данные типа, и проверяет их вызывающая сторона: тик T-0.2.5
    // не заводит персонального кулдауна (D78) башне, у которой `hitTicks = 0`.
    expect(content.towers['tower:mast_cell'].hitTicks).toBe(0);
    expect(content.towers['tower:macrophage'].hitTicks).toBe(20);
  });

  it('из двух замедлений действует сильнейшее, а не сумма', () => {
    // D82 и D181: `slowPermilleAt` — одна функция для цены клетки и для скорости, и она берёт
    // максимум. Сумма дала бы 700 и вдвое более дорогую клетку.
    const layout = layoutOf([tower(0, 'tower:mast_cell', 8, 1), tower(1, 'tower:mast_cell', 9, 1)]);
    const state = startWave(content, layout, specOf([wildTypeGenome(content)]), SEED);
    const covered = cellOf(8, 2); // в радиусе 2.0 обеих тучных клеток
    const far = cellOf(16, 2);

    expect(slowPermilleAt(state.grid, covered)).toBe(350);
    expect(slowPermilleAt(state.grid, far)).toBe(0);
  });

  it('покрытие клетки полем считается по включительному радиусу', () => {
    // Тот же критерий, что у выбора цели (D106), но по центрам клеток: тучная клетка R = 2.0 из
    // (8, 1) накрывает (8, 3) — 2² ≤ 2² — и не накрывает (8, 4).
    const layout = layoutOf([tower(0, 'tower:mast_cell', 8, 1)]);
    const state = startWave(content, layout, specOf([wildTypeGenome(content)]), SEED);
    expect(slowPermilleAt(state.grid, cellOf(8, 3))).toBe(350);
    expect(slowPermilleAt(state.grid, cellOf(8, 4))).toBe(0);

    // Сетка без расстановки поля замедления не имеет вовсе: `makeGrid` заводит пустое покрытие, и
    // именно поэтому `distBase` башен не видит (D77).
    expect(slowPermilleAt(makeGrid(bloodstream), cellOf(8, 3))).toBe(0);
  });

  it('площадной удар центрируется на цели и задевает соседей один раз', () => {
    // D84: центр — позиция цели, цель получает урон ровно один раз, попадание при
    // `dist² ≤ (R + aoeHitRadius)²`. У нейтрофила R площади 0.75 клетки = 768 единиц (D162).
    const wild = wildTypeGenome(content);
    const state = startWave(content, layoutOf([tower(0, 'tower:neutrophil', 2, 1)]), specOf([wild]), SEED);
    const target = place(state, 0, 3, 2, 100);
    const near = place(state, 0, 3, 2, 100);
    const far = place(state, 0, 3, 2, 100);
    // Полклетки от цели — внутри 768; целая клетка — снаружи.
    state.creatures.columns[CreatureColumn.x][near] += 512;
    state.creatures.columns[CreatureColumn.x][far] += 1024;

    const out = new Int32Array(8);
    const count = aoeTargets(state, 0, target, out);
    expect(count).toBe(2);
    expect([out[0], out[1]]).toEqual([target, near]);

    // У башни без эффекта `aoe_radius` удар одиночный — цель и никого больше.
    const single = startWave(content, layoutOf([tower(0, 'tower:macrophage', 2, 1)]), specOf([wild]), SEED);
    const only = place(single, 0, 3, 2, 100);
    place(single, 0, 3, 2, 100);
    expect(aoeTargets(single, 0, only, out)).toBe(1);
    expect(out[0]).toBe(only);
  });

  it('колонки горения и счётчик шести клеток стоят следом за перечнем §17.5', () => {
    // Заморозка хэша: §17.5 перечисляет шестнадцать колонок существа, горение C4 требует ещё двух
    // (D186), а счётчик правила «`waiting` не чаще 1 раза на 6 клеток» — девятнадцатой (D191).
    // Все три дописаны В КОНЕЦ — так индексы первых шестнадцати остались прежними.
    expect(CreatureColumn.burnTicks).toBe(16);
    expect(CreatureColumn.burnDps).toBe(17);
    expect(CreatureColumn.chokeCellsLeft).toBe(18);
    // Остаток горения (D314) и флаг входа в клетку (D315) — по тому же правилу D191, тоже в конец.
    expect(CreatureColumn.burnAcc).toBe(19);
    expect(CreatureColumn.cellEntered).toBe(20);
    expect(CREATURE_COLUMN_COUNT).toBe(21);
    // Колонок башни по-прежнему семь: позиция и тип читаются из `Layout.towers[i]` (D177).
    expect(Object.values(TowerColumn)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

/**
 * T-0.2.5 · тик волны: спавн, состояния, движение, смерти, утечка, хэш.
 *
 * Что здесь проверяется и почему именно так.
 *
 * 1. **Порядок шагов тика** (§17.2 в редакции D73 и D190). Спавн — шаг 0: существо на своём тике
 *    спавна проходит все остальные шаги, то есть двигается и может быть обстреляно. Смерти идут
 *    ПЕРЕД утечкой: существо, вошедшее в клетку ядра и добитое в том же тике, засчитывается
 *    убитым, а не утёкшим, — и это меняет и `coreHp`, и обе метрики дня 3.
 * 2. **Нумерация тиков** (D189): первый исполненный тик — нулевой, `state.tick` растёт в конце.
 *    Сдвиг на единицу переносит первый залп периодики и первый перевыбор цели.
 * 3. **Действия фильтрует `stepWave`** (D190) и применяет их до выстрелов того же тика.
 * 4. **Заморозка хэша.** Состав и порядок слов `hashState` (§17.4 дословно) и `hashWaveEnd`
 *    (D188: `spawnQueue`, пять счётчиков D101, два зарезервированных нуля). После дня 10 это
 *    золотые фикстуры, поэтому тесты пиннят не «правильность», а именно порядок и состав. Состав
 *    `hashState` проверяется на расстановке с ДВУМЯ барьерами: на пустом `barriers[]` слагаемое
 *    `s.barrierHp` не наблюдаемо вовсе, и реализация без него проходила прогон зелёной.
 * 4а. **Числовые коды, которые изобрела эта карточка**, закреплены числами, а не символами:
 *    `DeathCause` (`strike` 0, `periodic` 1, решение дня 2 № 49) и `objectId` записи `SPAWN` —
 *    номер класса, а не группы (решение дня 2 № 50). Обе величины уходят в поток событий, который
 *    день 5 сравнивает побайтово (D129), а день 10 замораживает золотой фикстурой.
 * 5. **D74**: сдвиг целочисленный, клетка пересчитывается после сдвига. **D102**: на клетке с
 *    `dir = −1` существо стоит на месте и тик не срывается. **D22/D97**: утечка снимает с ядра
 *    `biomassCost`, при нуле HP волна доигрывается.
 * 6. **`choke_pause`** (C5 строка 7, D187) — единственный переход КА, срабатывающий в фазе 0.
 *    Каждое его число пришпилено отдельным тестом: радиус союзника 1536 единиц (граница
 *    включительная), порог трёх союзников, исключение самого кандидата, ≤2 проходимых соседей у
 *    следующей клетки, повтор `waiting` ровно после шести смен клетки. Все пять входят в хэш каждой
 *    волны с этим геном, и подмена любого из них до этих тестов проходила ревью незамеченной.
 * 7. **Часы D78 обоих видов.** Периодика (`tick % 10`) закреплена смертью от горения, плановый
 *    перевыбор (`tick % 5`) — отдельным тестом, где прежняя цель остаётся валидной, а более
 *    приоритетная появляется между плановыми тиками.
 * 8. **Атрибуция смерти и потеря цели.** `DEATH.objectId` — «слот башни-добивателя» (§17.5): его
 *    пишет только удар, переведший HP из положительного в ноль. Смерть и утечка снимают слот с
 *    прицела башен, иначе переиспользование слота (D75) молча подменяет цель мимо приоритета (D86).
 *
 * Режим детерминизма §17.2 действует и на тест: эталоны выписаны числами.
 */
describe('T-0.2.5 · тик волны: порядок шагов, движение, смерти, утечка, хэш', () => {
  /** Спавн через тысячу тиков: тесты, которые ставят существ руками, спавна не ждут. */
  const LATE = 1000;

  /** Состав волны с явными группами — `specOf` даёт только по одному существу без задержки. */
  function specWith(groups: { genome: Genome; count: number; spawnIndex: number; delayTicks: number }[]): WaveSpec {
    return { wave: 1, biomassBudget: 400, groups, fallback: false };
  }

  /** Разложить смещение записи очереди спавна: то же выражение, что в `startWave`. */
  function flowAt(state: SimState, classIndex: number, cell: number): number {
    return (classIndex * FLOW_VARIANTS + FLOW_VARIANT.withBarrier) * state.grid.cells.length + cell;
  }

  /** Записи журнала заданного типа: срез разбирается по шесть Int32 (D94). */
  function records(slice: Int32Array, type: number): number[][] {
    const out: number[][] = [];
    for (let at = 0; at + EVENT_STRIDE <= slice.length; at += EVENT_STRIDE) {
      if (slice[at + 1] === type) {
        out.push([slice[at], slice[at + 1], slice[at + 2], slice[at + 3], slice[at + 4], slice[at + 5]]);
      }
    }
    return out;
  }

  /** Существо со скоростью: `place` ставит боевые колонки, но скорость ему не нужна. */
  function placeMoving(state: SimState, group: number, x: number, y: number, hp: number, speed: number): number {
    const slot = place(state, group, x, y, hp);
    state.creatures.columns[CreatureColumn.speed][slot] = speed;
    // Поставлено как только что вошедшее в клетку — так же, как его поставил бы спавн: правило
    // `choke_pause` проверяется только на тике входа (D315).
    state.creatures.columns[CreatureColumn.cellEntered][slot] = 1;
    return slot;
  }

  /**
   * Сцена правила `choke_pause` (C5 строка 7, D187): существо с геном стоит на (10, 2), поле его
   * класса смотрит на восток, а коридор ряда 2 от x = 10 до x = 20 сужён стенами рядов 1 и 3 — у
   * каждой «следующей» клетки ровно два проходимых соседа из восьми, то есть узкое место.
   *
   * Вторая группа — дикий тип, у которого `choke_pause` = 0 (умолчание `genes.json`): из неё
   * расставляются союзники, и сами они в `waiting` не уходят никогда, поэтому наблюдаемое
   * поведение принадлежит кандидату, а не сцене.
   *
   * Класс поля кандидата — нулевой: `startWave` нумерует классы в порядке групп `WaveSpec`.
   */
  function chokeScene(): { state: SimState; slot: number } {
    const choky = genomeWith({ [GENE.choke_pause]: 1000 }); // 1,0 с → `trunc(20 × 1000/1000)` = 20 тиков
    const state = startWave(
      content,
      layoutOf([]),
      specWith([
        { genome: choky, count: 1, spawnIndex: 0, delayTicks: LATE },
        { genome: wildTypeGenome(content), count: 1, spawnIndex: 1, delayTicks: LATE },
      ]),
      SEED,
    );
    for (let x = 10; x <= 20; x++) {
      state.grid.cells[1 * W + x] = CellType.wall;
      state.grid.cells[3 * W + x] = CellType.wall;
      state.flow[flowAt(state, 0, cellOf(x, 2))] = 0; // восток: следующая клетка — (x + 1, 2)
    }
    return { state, slot: placeMoving(state, 0, 10, 2, 100, 61) };
  }

  /** Состояние существа в слоте — короткая запись для тестов автомата §7.4. */
  function stateOf(state: SimState, slot: number): number {
    return state.creatures.columns[CreatureColumn.state][slot];
  }

  it('спавн — шаг 0 тика', () => {
    // D73: существо на своём тике спавна проходит все остальные шаги. Макрофаг стоит так, что
    // клетка входа (0, 2) лежит в его радиусе 2.5 клетки, поэтому один тик обязан дать сразу три
    // вещи: запись `SPAWN`, сдвиг с позиции спавна и попадание по только что выпущенному существу.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 3)]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    const slice = stepWave(state, [], 1);

    expect(state.alive).toBe(1);
    expect(records(slice, EventType.SPAWN)).toHaveLength(1);
    // Все записи тика помечены нулём: первый исполненный тик — нулевой (D189).
    expect(records(slice, EventType.SPAWN)[0][0]).toBe(0);

    const columns = state.creatures.columns;
    // Сдвинулось: позиция спавна — центр клетки входа (0, 2), то есть (512, 2560).
    const moved = columns[CreatureColumn.x][0] !== 512 || columns[CreatureColumn.y][0] !== 2560;
    expect(moved).toBe(true);
    // И получило урон: дикий тип — 40 HP, удар макрофага 20 без стойкостей и оболочки.
    expect(columns[CreatureColumn.maxHp][0]).toBe(40);
    expect(columns[CreatureColumn.hp][0]).toBe(20);
    expect(records(slice, EventType.HIT)).toHaveLength(1);
  });

  it('objectId записи SPAWN — номер класса, а не индекс группы', () => {
    // §17.5 задаёт поля записи `SPAWN` дословно: «id существа | слот генома | `groupIndex` |
    // вход». «Слот генома» — это номер класса поля, то есть индекс генома в `SimState.genomes`
    // (решение дня 2 № 50): другого слота у волны нет, а `groupIndex` стоит отдельным полем `a`.
    // Поле уходит в поток событий, который день 5 сравнивает побайтово (D129), поэтому подмена
    // класса на группу — молчаливое расхождение реплеев (проверено мутацией, аудит дня 2).
    //
    // Фикстура разводит все четыре поля: три группы, два уникальных генома (C3: класс — это
    // уникальный геном волны), поэтому у группы 2 `groupIndex` равен 2, а класс — нулевой.
    const wild = wildTypeGenome(content);
    const swift = genomeWith({ [GENE.speed]: 1600 });
    const state = startWave(
      content,
      layoutOf([]),
      specWith([
        { genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 },
        { genome: swift, count: 1, spawnIndex: 1, delayTicks: 0 },
        { genome: wild, count: 1, spawnIndex: 1, delayTicks: 0 },
      ]),
      SEED,
    );
    const slice = stepWave(state, [], 1);
    const spawns = records(slice, EventType.SPAWN);
    expect(spawns).toHaveLength(3);

    // Четыре последних поля записи: `subjectId` (id существа), `objectId` (класс), `a`
    // (`groupIndex`), `b` (вход). Числа выписаны, а не собраны из состояния.
    expect(spawns.map((record) => [record[2], record[3], record[4], record[5]])).toEqual([
      [0, 0, 0, 0],
      [1, 1, 1, 1],
      [2, 0, 2, 1],
    ]);

    // И это именно индекс в `SimState.genomes`: по нему читается геном группы целиком.
    expect(state.genomes.length).toBe(2 * 22);
    for (const record of spawns) {
      const classIndex = record[3];
      const genome = record[4] === 1 ? swift : wild;
      const stored = state.genomes.subarray(classIndex * 22, (classIndex + 1) * 22);
      expect(Array.from(stored)).toEqual(Array.from(genome));
    }
  });

  it('существо на клетке с dir = −1 стоит на месте и не срывает тик', () => {
    // D102: направления в клетке нет — существо стоит. Детектор «застрял» и колонка `stallTicks` —
    // T-0.9.1, здесь проверяется только то, что тик доигрывается до конца и позиция не меняется.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    stepWave(state, [], 1);

    const columns = state.creatures.columns;
    const cell = columns[CreatureColumn.cell][0];
    state.flow[flowAt(state, 0, cell)] = -1;
    const x = columns[CreatureColumn.x][0];
    const y = columns[CreatureColumn.y][0];

    const slice = stepWave(state, [], 1);

    expect(columns[CreatureColumn.x][0]).toBe(x);
    expect(columns[CreatureColumn.y][0]).toBe(y);
    expect(columns[CreatureColumn.cell][0]).toBe(cell);
    expect(state.alive).toBe(1);
    expect(state.tick).toBe(2);
    // Тик не сорван: запись `MOVE` пишется на каждое живое существо каждый тик (H05, вариант «а»).
    expect(records(slice, EventType.MOVE)).toHaveLength(1);
  });

  it('первый исполненный тик волны нулевой, а после N тиков state.tick равен N', () => {
    // D189: инкремент — в самом конце тика, после шага хэша. Иначе часы D78 (периодика 10,
    // перевыбор цели 5) сдвигаются на один тик, а с ними — весь ход волны.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    expect(state.tick).toBe(0);

    const first = stepWave(state, [], 1);
    expect(state.tick).toBe(1);
    // `WAVE_START` пишет тик волны, а не `startWave` (решение дня 2 №28), и помечен нулём.
    const start = records(first, EventType.WAVE_START);
    expect(start).toHaveLength(1);
    expect(start[0][0]).toBe(0);
    expect(start[0][2]).toBe(1);
    expect(start[0][4]).toBe(1);
    expect(start[0][5]).toBe(400);

    stepWave(state, [], 3);
    expect(state.tick).toBe(4);
  });

  it('stepWave фильтрует действия по тику и применяет их до выстрелов того же тика', () => {
    // D190: фильтрует сама функция, шагом −1. Проверяется наблюдаемым следствием: смена приоритета
    // с `first` на `last` обязана переставить цель ДО выстрела этого же тика, а не провалиться до
    // ближайшего тика, кратного пяти (D78).
    const wild = wildTypeGenome(content);
    const layout = layoutOf([tower(0, 'tower:macrophage', 10, 3)]);
    const spec = specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]);

    const plain = startWave(content, layout, spec, SEED);
    place(plain, 0, 9, 2, 100); // дальше от ядра — цель приоритета `last`
    place(plain, 0, 11, 2, 100); // ближе к ядру — цель приоритета `first`
    const shotFirst = records(stepWave(plain, [], 1), EventType.TOWER_SHOT);
    expect(shotFirst).toHaveLength(1);
    expect(shotFirst[0][3]).toBe(1);

    const switched = startWave(content, layout, spec, SEED);
    place(switched, 0, 9, 2, 100);
    place(switched, 0, 11, 2, 100);
    const shotLast = records(
      stepWave(switched, [{ t: 0, type: 'priority', slot: 0, mode: 'last' }], 1),
      EventType.TOWER_SHOT,
    );
    expect(shotLast).toHaveLength(1);
    expect(shotLast[0][3]).toBe(0);

    // Действие чужого тика не применяется: фильтр идёт по полю `t`, а не по факту подачи.
    const later = startWave(content, layout, spec, SEED);
    place(later, 0, 9, 2, 100);
    place(later, 0, 11, 2, 100);
    const shotLater = records(
      stepWave(later, [{ t: 7, type: 'priority', slot: 0, mode: 'last' }], 1),
      EventType.TOWER_SHOT,
    );
    expect(shotLater[0][3]).toBe(1);
  });

  it('движение целочисленное, клетка пересчитывается после сдвига', () => {
    // D74: `x += trunc(speed × dirX / 1024)` по табличному вектору, клетка = `(trunc(y/1024),
    // trunc(x/1024))` — после сдвига; перелёт не корректируется.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const slot = placeMoving(state, 0, 10, 2, 100, 61);
    const columns = state.creatures.columns;
    const cell = columns[CreatureColumn.cell][slot];
    state.flow[flowAt(state, 0, cell)] = 0; // восток: вектор (1024, 0)

    stepWave(state, [], 1);
    // Центр клетки 10 — это 10 × 1024 + 512 = 10 752; шаг ровно 61 единица, клетка та же.
    expect(columns[CreatureColumn.x][slot]).toBe(10813);
    expect(columns[CreatureColumn.y][slot]).toBe(2560);
    expect(columns[CreatureColumn.cell][slot]).toBe(cell);

    // Сдвиг через границу клетки: 11 260 + 61 = 11 321, то есть клетка 11.
    columns[CreatureColumn.x][slot] = 11260;
    state.flow[flowAt(state, 0, columns[CreatureColumn.cell][slot])] = 0;
    stepWave(state, [], 1);
    expect(columns[CreatureColumn.x][slot]).toBe(11321);
    expect(columns[CreatureColumn.cell][slot]).toBe(cell + 1);
  });

  it('коды DeathCause заморожены: strike 0, periodic 1', () => {
    // Перечня причин смерти не даёт ни один документ: §17.5 объявляет поле «причина» записи
    // `DEATH` («id существа | слот башни-добивателя | причина | 0»), а сами коды заведены
    // T-0.2.5 (решение дня 2 № 49) и с этого дня заморожены наравне с `EventType` (D180): поток
    // событий сравнивается побайтово (D129) и после дня 10 замерзает золотой фикстурой.
    //
    // Тесты поведения ниже сверяются с символом, то есть константы с самой собой: перенумерация
    // (`strike` 1, `periodic` 0) или новая причина, вставленная в НАЧАЛО перечня, прошла бы весь
    // прогон ядра зелёной и молча поменяла байты потока (проверено мутацией, аудит дня 2).
    // Поэтому числа выписаны здесь, а новые причины (токсин, вакцина) дописываются в КОНЕЦ — та
    // же формулировка, что в комментарии `sim/step.ts`.
    expect(Object.keys(DeathCause)).toEqual(['strike', 'periodic']);
    expect(Object.values(DeathCause)).toEqual([0, 1]);
    expect(DeathCause.strike).toBe(0);
    expect(DeathCause.periodic).toBe(1);
  });

  it('смерти идут перед утечкой: добитое у ядра засчитывается убитым', () => {
    // §7.4: шаг 4 — смерти, шаг 5 — утечка. Существо, вошедшее в клетку ядра и добитое в том же
    // тике, убито, а не утекло: иначе и `coreHp`, и обе метрики дня 3 считались бы иначе.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:complement', 18, 7)]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    // Комплемент снимает 16 за удар: ставим ровно столько HP, чтобы удар этого тика добил.
    place(state, 0, 21, 7, 16);
    const slice = stepWave(state, [], 1);

    expect(state.killed).toBe(1);
    expect(state.leakedCount).toBe(0);
    expect(state.coreHp).toBe(content.tuning.run.coreHp);
    expect(state.alive).toBe(0);

    const death = records(slice, EventType.DEATH);
    expect(death).toHaveLength(1);
    expect(death[0][3]).toBe(0); // слот башни-добивателя
    expect(death[0][4]).toBe(DeathCause.strike);
    expect(state.telemetry[0].deathsByTower[0]).toBe(1);
    expect(records(slice, EventType.LEAK)).toHaveLength(0);
  });

  it('утечка снимает с ядра biomassCost, а при нуле HP волна доигрывается', () => {
    // D22: урон утечки равен `biomassCost` существа, без округления и без делителя. D97: при
    // обнулении HP ядра волна не обрывается, `coreHp` клампится в 0, а `coreDamage` продолжает
    // считать нанесённый урон.
    const wild = wildTypeGenome(content);
    const spec = specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]);
    const state = startWave(content, layoutOf([]), spec, SEED);
    place(state, 0, 21, 7, 100);
    const slice = stepWave(state, [], 1);

    expect(state.leakedCount).toBe(1);
    expect(state.leakedBiomass).toBe(10); // дикий тип стоит 10 биомассы (§7.6)
    expect(state.coreDamage).toBe(10);
    expect(state.coreHp).toBe(content.tuning.run.coreHp - state.coreDamage);
    expect(state.alive).toBe(0);
    const leak = records(slice, EventType.LEAK);
    expect(leak).toHaveLength(1);
    expect(leak[0][4]).toBe(10);
    expect(leak[0][5]).toBe(content.tuning.run.coreHp - 10);
    // Маршрут — тег клетки входа: у клеток ядра он один на оба входа и «север/юг» на нём теряется.
    expect(state.telemetry[0].leakByRoute[1]).toBe(1);

    const doomed = startWave(content, layoutOf([]), spec, SEED);
    doomed.coreHp = 4;
    place(doomed, 0, 21, 7, 100);
    stepWave(doomed, [], 1);
    expect(doomed.coreHp).toBe(0);
    expect(doomed.coreDamage).toBe(10);
    expect(doomed.tick).toBe(1);
  });

  it('startWave принимает перенесённое HP ядра, а без него берёт полное', () => {
    // D260: перенос остатка при `run.coreHpRestore = false` входит в волну пятым аргументом —
    // явным и необязательным. Владелец остатка — автомат забега (T-0.6.4), ядро о забеге не знает
    // и своего умолчания, кроме `tuning.run.coreHp`, не держит. Отрицательное и дробное значение
    // обязано быть отказом, а не другим хэшем: `coreHp` входит в потиковый хэш (§17.4).
    const wild = wildTypeGenome(content);
    const spec = specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]);

    expect(startWave(content, layoutOf([]), spec, SEED).coreHp).toBe(content.tuning.run.coreHp);
    expect(startWave(content, layoutOf([]), spec, SEED, 42).coreHp).toBe(42);
    expect(startWave(content, layoutOf([]), spec, SEED, 0).coreHp, 'ноль законен: волну доигрывает D97').toBe(0);
    expect(() => startWave(content, layoutOf([]), spec, SEED, -1)).toThrow(/HP ядра/);
    expect(() => startWave(content, layoutOf([]), spec, SEED, 1.5)).toThrow(/HP ядра/);
  });

  it('leakDamageDivisor делит урон ядру, но не утёкшую биомассу', () => {
    // D199: делитель относится к урону ядру (`coreDamage`, `coreHp`, поле урона события `LEAK`),
    // а `leakedBiomass` — числитель `leak_permille` (§12.5) и метрик §18.4, и не делится ни при
    // каком делителе. Округление деления — `Math.trunc` (§17.2); при делителе 1 деления нет
    // вовсе, поэтому числа и хэши остаются прежними.
    const divided: ContentIndex = loadContent({
      biomes: biomesJson as unknown as Record<string, BiomeJson>,
      towers: towersJson as unknown as Record<string, TowerJson>,
      genes: genesJson as unknown as Record<string, GeneJson>,
      tuning: { ...tuningJson, run: { ...tuningJson.run, leakDamageDivisor: 4 } } as unknown as TuningJson,
    });
    expect(divided.tuning.run.leakDamageDivisor).toBe(4);

    const wild = wildTypeGenome(divided);
    const spec = specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]);
    const state = startWave(divided, layoutOf([]), spec, SEED);
    place(state, 0, 21, 7, 100);
    const slice = stepWave(state, [], 1);

    // Дикий тип стоит 10 биомассы (§7.6): `trunc(10 / 4)` = 2 HP ядру, но 10 биомассы утечки.
    expect(state.leakedBiomass).toBe(10);
    expect(state.coreDamage).toBe(2);
    expect(state.coreHp).toBe(divided.tuning.run.coreHp - 2);
    const leak = records(slice, EventType.LEAK);
    expect(leak).toHaveLength(1);
    expect(leak[0][4]).toBe(2);
    expect(leak[0][5]).toBe(divided.tuning.run.coreHp - 2);

    // Контроль «делитель 1»: та же волна на штатном контенте даёт неделёные числа — это и есть
    // причина, по которой правка D199 не сдвинула ни одного хэша.
    const plain = startWave(content, layoutOf([]), spec, SEED);
    place(plain, 0, 21, 7, 100);
    stepWave(plain, [], 1);
    expect(content.tuning.run.leakDamageDivisor).toBe(1);
    expect(plain.leakedBiomass).toBe(10);
    expect(plain.coreDamage).toBe(10);
  });

  it('башня стреляет на первом тике с целью, а дальше раз в hitTicks', () => {
    // D78: кулдаун удара — персональный счётчик башни, стартующий с нуля. У макрофага
    // `hitTicksEff` = 20, поэтому за 41 тик выстрелов ровно три: на тиках 0, 20 и 40.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 10, 3)]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    place(state, 0, 10, 2, 100000);

    const shots: number[] = [];
    for (let i = 0; i < 41; i++) {
      for (const record of records(stepWave(state, [], 1), EventType.TOWER_SHOT)) shots.push(record[0]);
    }
    expect(shots).toEqual([0, 20, 40]);
  });

  it('плановый перевыбор цели идёт ровно на тиках, кратных пяти', () => {
    // D78: «перевыбор цели при `tick % 5 == 0`», часы глобальные, от тика 0 волны. Немедленный
    // перевыбор D86 здесь исключён нарочно: прежняя цель остаётся живой, занятой и в радиусе — то
    // есть валидной, — а рядом появляется более приоритетная. Переставить цель башня обязана не
    // раньше ближайшего тика, кратного пяти, и не позже него.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 10, 3, 'lowest_hp')]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const tough = place(state, 0, 10, 2, 100000);
    const target = state.towers.columns[TowerColumn.target];

    stepWave(state, [], 1); // тик 0 — плановый: цель выбрана впервые
    expect(target[0]).toBe(tough);

    // Более приоритетная цель появляется ПОСЛЕ планового тика: у неё меньше HP, и `lowest_hp`
    // обязан её выбрать — но только на тике 5.
    const frail = place(state, 0, 10, 2, 1000);
    for (let tick = 1; tick <= 4; tick++) {
      stepWave(state, [], 1);
      expect(state.tick).toBe(tick + 1);
      expect(target[0]).toBe(tough);
    }

    stepWave(state, [], 1); // тик 5
    expect(state.tick).toBe(6);
    expect(target[0]).toBe(frail);
  });

  it('смерть записывается на башню, чей удар довёл HP до нуля', () => {
    // §17.5, таблица `EventType`: `DEATH` — «слот башни-добивателя». Обе башни стреляют на тике 0
    // и обе попадают, но HP до нуля довёл удар первой; выстрел второй приходит по уже нулевому HP
    // и пропадает (§17.2, разбор H1 отчёта готовности). Добивающий — не «последний», а именно тот,
    // после которого HP перестало быть положительным.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 10, 3), tower(1, 'tower:macrophage', 11, 3)]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    place(state, 0, 10, 2, 15);
    const slice = stepWave(state, [], 1);

    const hits = records(slice, EventType.HIT);
    expect(hits.map((record) => record[3])).toEqual([0, 1]);
    // Поле `a` записи `HIT` — «урон после стойкостей» (§17.5), а не снятые HP: у обоих ударов 20.
    expect(hits.map((record) => record[4])).toEqual([20, 20]);

    const death = records(slice, EventType.DEATH);
    expect(death).toHaveLength(1);
    expect(death[0][3]).toBe(0);
    expect(Array.from(state.telemetry[0].deathsByTower)).toEqual([1, 0]);

    // Пропавший выстрел не раздувает и телеметрию урона: `damageTaken` — «поглощённый урон»
    // (§17.5), а существо с 15 HP не может поглотить 40.
    expect(state.telemetry[0].damageTaken).toBe(15);
    expect(Array.from(state.telemetry[0].damageByTower)).toEqual([15, 0]);
    expect(state.telemetry[0].damageByType[0]).toBe(15);
    // Попадания при этом фактические, обоих башен: `hitsByTower` считает попадания, а не урон (C13).
    expect(Array.from(state.telemetry[0].hitsByTower)).toEqual([1, 1]);
  });

  it('потеря цели сбрасывает цель башни, а переиспользованный слот её не наследует', () => {
    // D86: перевыбор немедленный при ЛЮБОЙ потере валидности цели — смерть в том числе. D75: слот
    // переиспользуется минимальным индексом, поэтому «слот занят» и «цель жива» — разные факты, и
    // без сброса башня молча унаследовала бы существо, которое приоритет не выбирал.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 3, 'lowest_hp')]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 1 }]),
      SEED,
    );
    const doomed = place(state, 0, 2, 2, 15); // слот 0 — цель тика 0, удар макрофага её добивает
    const spare = place(state, 0, 2, 2, 30); // слот 1
    const target = state.towers.columns[TowerColumn.target];

    stepWave(state, [], 1);
    expect(state.killed).toBe(1);
    expect(target[0]).toBe(-1);

    // Тик 1: спавн занимает освободившийся слот 0 (D75) существом дикого типа с 40 HP. Перевыбор
    // тика 1 плановым не является (`1 % 5 ≠ 0`), поэтому цель обязан дать именно сброс.
    stepWave(state, [], 1);
    expect(state.occupied[doomed]).toBe(1);
    expect(state.creatures.columns[CreatureColumn.hp][doomed]).toBe(40);
    expect(target[0]).toBe(spare);

    // Утечка — вторая половина того же правила: слот исчезает так же, как при смерти, и цель
    // обязана сброситься на шаге 5 (D86 перечисляет утечку рядом со смертью).
    const leaking = startWave(
      content,
      layoutOf([tower(0, 'tower:complement', 18, 7)]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    place(leaking, 0, 21, 7, 40); // удар комплемента снимает 16 — существо доживает до утечки
    stepWave(leaking, [], 1);
    expect(leaking.leakedCount).toBe(1);
    expect(leaking.towers.columns[TowerColumn.target][0]).toBe(-1);
  });

  it('choke_pause переводит в waiting и не срабатывает второй раз в той же клетке', () => {
    // C5 строка 7 и D187: `moving → waiting`, когда следующая по полю клетка имеет ≤2 проходимых
    // соседей (8-связность) и союзников меньше трёх; обратно — через `chokePauseTicks`; повторно —
    // не чаще одного раза на шесть клеток.
    const choky = genomeWith({ [GENE.choke_pause]: 1000 }); // 1.0 с = 20 тиков
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: choky, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const slot = placeMoving(state, 0, 10, 2, 100, 61);
    const columns = state.creatures.columns;
    const cell = columns[CreatureColumn.cell][slot];
    state.flow[flowAt(state, 0, cell)] = 0; // восток: следующая клетка — (11, 2)
    // Сузить (11, 2) до узкого места: у него остаются проходимыми только (10, 2) и (12, 2).
    for (const x of [10, 11, 12]) {
      state.grid.cells[1 * W + x] = CellType.wall;
      state.grid.cells[3 * W + x] = CellType.wall;
    }

    const slice = stepWave(state, [], 1);
    expect(columns[CreatureColumn.state][slot]).toBe(CreatureState.waiting);
    const changes = records(slice, EventType.STATE_CHANGE);
    expect(changes).toHaveLength(1);
    expect(changes[0][4]).toBe(CreatureState.moving);
    expect(changes[0][5]).toBe(CreatureState.waiting);
    // Ожидание — не активное время: оно идёт в `idleTicks`, а не в `sumActiveTicks` (D76, C6).
    expect(state.telemetry[0].idleTicks).toBe(1);
    expect(state.telemetry[0].sumActiveTicks).toBe(0);

    // Девятнадцать тиков ожидания: `chokePauseTicks` = 20, и на девятнадцатом существо ещё ждёт.
    stepWave(state, [], 3);
    stepWave(state, [], 3);
    for (let i = 0; i < 13; i++) stepWave(state, [], 1);
    expect(columns[CreatureColumn.state][slot]).toBe(CreatureState.waiting);
    expect(columns[CreatureColumn.x][slot]).toBe(10752);

    stepWave(state, [], 1);
    expect(columns[CreatureColumn.state][slot]).toBe(CreatureState.moving);
    // И сразу же не уходит в ожидание снова: счётчик шести клеток заведён на выходе из `waiting`.
    stepWave(state, [], 1);
    expect(columns[CreatureColumn.state][slot]).toBe(CreatureState.moving);
  });

  it('choke_pause не начинается при трёх союзниках, а себя кандидат не считает', () => {
    // C5 строка 7: `moving → waiting` при узком месте впереди «и <3 союзниками в 1.5 кл.». D187:
    // союзник — любое живое существо волны, КРОМЕ самого кандидата, в любом состоянии.
    //
    // Обе половины правила закреплены одной парой сцен. Двое союзников — правило работает; трое —
    // выключается. Считай кандидат сам себя, двое читались бы как трое, и первая сцена упала бы.
    const two = chokeScene();
    place(two.state, 1, 11, 2, 100);
    place(two.state, 1, 9, 2, 100);
    stepWave(two.state, [], 1);
    expect(stateOf(two.state, two.slot)).toBe(CreatureState.waiting);

    const three = chokeScene();
    place(three.state, 1, 11, 2, 100);
    place(three.state, 1, 9, 2, 100);
    place(three.state, 1, 10, 1, 100);
    stepWave(three.state, [], 1);
    expect(stateOf(three.state, three.slot)).toBe(CreatureState.moving);
  });

  it('союзником считается существо не дальше 1536 единиц, граница включительная', () => {
    // D187: радиус союзника — 1,5 клетки = 1536 единиц, сравнение квадратами расстояний. Проверка
    // идёт через порог трёх союзников: третий кандидат в союзники ставится ровно на границу.
    // Центр клетки (10, 2) — это (10 752, 2560), поэтому третий стоит на 10 752 + 1536 и + 1537.
    const border = chokeScene();
    place(border.state, 1, 11, 2, 100);
    place(border.state, 1, 9, 2, 100);
    const inclusive = place(border.state, 1, 10, 2, 100);
    border.state.creatures.columns[CreatureColumn.x][inclusive] = 10752 + 1536;
    stepWave(border.state, [], 1);
    // Ровно 1536 — союзник; их трое, и правило не начинается. Радиус 1024 дал бы `waiting`.
    expect(stateOf(border.state, border.slot)).toBe(CreatureState.moving);

    const outside = chokeScene();
    place(outside.state, 1, 11, 2, 100);
    place(outside.state, 1, 9, 2, 100);
    const beyond = place(outside.state, 1, 10, 2, 100);
    outside.state.creatures.columns[CreatureColumn.x][beyond] = 10752 + 1537;
    stepWave(outside.state, [], 1);
    // На единицу дальше — уже не союзник; их двое, и правило работает. Радиус 2048 дал бы `moving`.
    expect(stateOf(outside.state, outside.slot)).toBe(CreatureState.waiting);
  });

  it('choke_pause не срабатывает у клетки с тремя проходимыми соседями', () => {
    // C5 строка 7: узкое место — «≤2 проходимых соседей (8-связность)» у СЛЕДУЮЩЕЙ по полю клетки.
    // Один открытый угол переводит её через порог, и правило молчит.
    const narrow = chokeScene();
    stepWave(narrow.state, [], 1);
    expect(stateOf(narrow.state, narrow.slot)).toBe(CreatureState.waiting);

    const wide = chokeScene();
    // Следующая клетка — (11, 2); её проходимые соседи были (10, 2) и (12, 2). Открытый (12, 1) —
    // третий, и порог ≤2 перестаёт выполняться.
    wide.state.grid.cells[1 * W + 12] = CellType.tissue;
    stepWave(wide.state, [], 1);
    expect(stateOf(wide.state, wide.slot)).toBe(CreatureState.moving);
  });

  it('waiting повторяется ровно после шести смен клетки', () => {
    // C5 строка 7: «`waiting` не чаще 1 раза на 6 клеток». Скорость выставлена ровно в клетку за
    // тик (1024 единицы), поэтому одна смена клетки — это ровно один тик и счётчик виден по одному.
    const { state, slot } = chokeScene();
    state.creatures.columns[CreatureColumn.speed][slot] = 1024;
    const cell = state.creatures.columns[CreatureColumn.cell];

    stepWave(state, [], 1); // тик 0: вход в `waiting`, существо стоит
    expect(stateOf(state, slot)).toBe(CreatureState.waiting);
    expect(cell[slot]).toBe(cellOf(10, 2));

    // Тики 1–19 — ожидание; на тике 20 `stateTicks` достигает `chokePauseTicks` = 20, существо
    // снова `moving` и в том же тике делает первую смену клетки (10 → 11), то есть счётчик 6 → 5.
    for (let i = 0; i < 20; i++) stepWave(state, [], 1);
    expect(state.tick).toBe(21);
    expect(stateOf(state, slot)).toBe(CreatureState.moving);
    expect(cell[slot]).toBe(cellOf(11, 2));

    // Тики 21–25 — смены клетки со второй по шестую. Ни на одной из них правило не повторяется:
    // счётчик six ещё не истёк, и проверка перехода идёт ДО движения этого тика.
    for (let x = 12; x <= 16; x++) {
      stepWave(state, [], 1);
      expect(stateOf(state, slot)).toBe(CreatureState.moving);
      expect(cell[slot]).toBe(cellOf(x, 2));
    }

    // Тик 26: шесть клеток пройдены, счётчик на нуле — `waiting` разрешён снова.
    stepWave(state, [], 1);
    expect(stateOf(state, slot)).toBe(CreatureState.waiting);
    expect(cell[slot]).toBe(cellOf(16, 2));
  });

  it('союзники, ушедшие посреди клетки, ожидания не включают: проверка — только на входе', () => {
    // D315: `moving → waiting` проверяется на первом тике существа в новой клетке. На входе в
    // (10, 2) союзников трое — правило молчит; потом они уходят, а существо ещё восемь тиков идёт
    // по той же клетке. Проверка на каждом тике остановила бы его на тике 1 посреди клетки.
    const { state, slot } = chokeScene();
    const allies = [place(state, 1, 11, 2, 100), place(state, 1, 9, 2, 100), place(state, 1, 10, 1, 100)];
    const columns = state.creatures.columns;
    const cell = columns[CreatureColumn.cell];

    stepWave(state, [], 1);
    expect(stateOf(state, slot)).toBe(CreatureState.moving);
    // Флаг входа снят после проверки своего тика — он живёт ровно один тик.
    expect(columns[CreatureColumn.cellEntered][slot]).toBe(0);
    for (const ally of allies) columns[CreatureColumn.x][ally] = 2 * CELL_UNITS + CELL_UNITS / 2;

    // Скорость 61: из центра (10 752) до границы 11 264 — девять шагов, то есть смена клетки на
    // тике 8. Тики 1–8 — все `moving`, хотя союзников уже нет.
    for (let tick = 1; tick <= 8; tick++) {
      stepWave(state, [], 1);
      expect(stateOf(state, slot)).toBe(CreatureState.moving);
    }
    expect(cell[slot]).toBe(cellOf(11, 2));

    // Тик 9 — первый тик в (11, 2): впереди узкое (12, 2), союзников ноль, и правило срабатывает.
    stepWave(state, [], 1);
    expect(stateOf(state, slot)).toBe(CreatureState.waiting);
  });

  it('choke_pause проверяется и на тике выхода со спавна', () => {
    // D315: «включая тик выхода со спавна» — спавн тоже вход в клетку. Вход 0 карты — (0, 2);
    // следующая по полю клетка (1, 2) сужается стенами рядов 1 и 3 до двух проходимых соседей.
    const choky = genomeWith({ [GENE.choke_pause]: 1000 });
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: choky, count: 1, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    for (const x of [0, 1, 2]) {
      state.grid.cells[1 * W + x] = CellType.wall;
      state.grid.cells[3 * W + x] = CellType.wall;
    }
    state.flow[flowAt(state, 0, cellOf(0, 2))] = 0; // восток

    stepWave(state, [], 1);
    expect(state.alive).toBe(1);
    expect(stateOf(state, 0)).toBe(CreatureState.waiting);
  });

  it('тик ожидания пишется в ориентир узкого места впереди, а без него — в ориентир клетки ожидания', () => {
    // D315: ожидающее стоит ПЕРЕД узким местом. На `bloodstream` ориентир перемычки
    // `north_bridge` (индекс 2) покрывает (8, 4)–(8, 5), а клетка перед ней (8, 3) не входит ни в
    // один ориентир, — прежде ожидание на (8, 3) не попадало в `chokeWaitTicksByLandmark` вовсе, и
    // карта `T_CHOKE` отбрасывалась.
    const choky = genomeWith({ [GENE.choke_pause]: 1000 });
    const scene = (x: number, y: number): { state: SimState; slot: number } => {
      const state = startWave(
        content,
        layoutOf([]),
        specWith([{ genome: choky, count: 1, spawnIndex: 0, delayTicks: LATE }]),
        SEED,
      );
      // Следующая клетка (x, y + 1): проходимы только (x, y) и (x, y + 2).
      for (const dy of [0, 1, 2]) {
        state.grid.cells[(y + dy) * W + x - 1] = CellType.wall;
        state.grid.cells[(y + dy) * W + x + 1] = CellType.wall;
      }
      state.flow[flowAt(state, 0, cellOf(x, y))] = 1; // юг
      return { state, slot: placeMoving(state, 0, x, y, 100, 61) };
    };

    const bridge = scene(8, 3);
    for (let tick = 0; tick < 5; tick++) stepWave(bridge.state, [], 1);
    expect(stateOf(bridge.state, bridge.slot)).toBe(CreatureState.waiting);
    expect(Array.from(bridge.state.telemetry[0].chokeWaitTicksByLandmark)).toEqual([0, 0, 5, 0, 0, 0]);

    // Впереди (8, 3) — без ориентира; ожидание на (8, 2) пишется в ориентир своей клетки,
    // `north_channel` (индекс 0).
    const channel = scene(8, 2);
    for (let tick = 0; tick < 5; tick++) stepWave(channel.state, [], 1);
    expect(stateOf(channel.state, channel.slot)).toBe(CreatureState.waiting);
    expect(Array.from(channel.state.telemetry[0].chokeWaitTicksByLandmark)).toEqual([5, 0, 0, 0, 0, 0]);
  });

  it('счётчик шести клеток входит в hashState девятнадцатой колонкой', () => {
    // D191: счётчик правила «`waiting` не чаще 1 раза на 6 клеток» — колонка существа 18, и он
    // хэшируется наравне с остальными. Величина персистентная и решает будущий переход `moving →
    // waiting` (C5 строка 7), поэтому вне колонок ей места нет: восстановление из чекпоинта (§17.6)
    // потеряло бы её, продолжение волны разошлось бы с оригиналом, а хэш момента восстановления
    // этого не показал бы. Ровно эту потерю тест и ловит.
    const { state, slot } = chokeScene();
    state.creatures.columns[CreatureColumn.speed][slot] = 1024;

    // Тик 0 — вход в `waiting`, тики 1–20 — ожидание и выход из него: на выходе счётчик заводится
    // на шесть клеток, и первая же смена клетки того же тика тратит одну. Состояние, в котором
    // счётчик ненулевой, — это и есть чекпоинт посреди правила.
    for (let i = 0; i < 21; i++) stepWave(state, [], 1);
    expect(stateOf(state, slot)).toBe(CreatureState.moving);
    const counter = state.creatures.columns[CreatureColumn.chokeCellsLeft];
    expect(counter[slot]).toBe(5);

    const withCounter = hashState(state);
    const withCounterWide = hashWaveEnd(state);

    // Потеря счётчика — это ровно обнуление колонки: так выглядит чекпоинт, снятый без неё.
    counter[slot] = 0;
    expect(hashState(state)).not.toBe(withCounter);
    // Видна она и хэшу конца волны: `hashWaveEnd` продолжает `hashState` (D188), то есть именно
    // тому хэшу, которым сверяются прогоны и реплеи.
    expect(hashWaveEnd(state)).not.toBe(withCounterWide);

    // Возврат прежнего значения возвращает оба хэша: они зависят от счётчика, а не от истории.
    counter[slot] = 5;
    expect(hashState(state)).toBe(withCounter);
    expect(hashWaveEnd(state)).toBe(withCounterWide);
  });

  it('hashState — состав §17.4: три скаляра, все колонки, барьеры и состояние ГСЧ', () => {
    // Заморозка хэша: проверяется не «правильность», а состав и ПОРЯДОК слов. Эталон собирается
    // здесь тем же перечнем, что в листинге §17.4, поэтому перестановка в реализации видна.
    //
    // Расстановка с барьерами — намеренно и обязательно. На пустом `barriers[]` массив
    // `state.barrierHp` имеет длину 0, пословный проход по нему тождественен, и слагаемое
    // `s.barrierHp` последней строки листинга §17.4 не наблюдаемо ничем: реализация, из которой
    // его убрали, и реализация, где `barrierHp` и `rng.s` поменяли местами, проходили весь
    // прогон ядра зелёными (проверено мутациями, аудит дня 2), а на любой расстановке с барьером
    // давали другой хэш каждой волны и несовместимые золотые фикстуры дня 10.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      // Клетки (5, 1) и (6, 1) — строимая ткань ряда 1 карты `bloodstream`, коридор ряда 2 они не
      // перекрывают. HP разные, чтобы была видна и перестановка двух записей внутри `barrierHp`.
      layoutOf([tower(0, 'tower:macrophage', 10, 3)], [barrier(0, 5, 1, 400, 0), barrier(1, 6, 1, 800, 1)]),
      specWith([{ genome: wild, count: 2, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    stepWave(state, [], 3);
    expect(Array.from(state.barrierHp)).toEqual([400, 800]);

    // Голова листинга: три скаляра, колонки существ по префиксу `count`, колонки башен целиком.
    let head = fnv1a32Words(Int32Array.of(state.tick, state.coreHp, state.creatures.count), FNV_OFFSET);
    for (const column of state.creatures.columns) {
      head = fnv1a32Words(column.subarray(0, state.creatures.count), head);
    }
    for (const column of state.towers.columns) head = fnv1a32Words(column, head);
    // Хвост листинга §17.4 дословно: `fnv1a32Words(s.rng.s, fnv1a32Words(s.barrierHp, h))` —
    // сначала HP барьеров, затем состояние ГСЧ.
    const expected = fnv1a32Words(state.rng.s, fnv1a32Words(state.barrierHp, head));
    expect(hashState(state)).toBe(expected);
    expect(hashState(state, FNV_OFFSET_B)).not.toBe(expected);

    // Два способа потерять барьеры молча — и оба теперь роняют тест: выкинуть слагаемое целиком
    // и поменять его местами с состоянием ГСЧ.
    expect(hashState(state)).not.toBe(fnv1a32Words(state.rng.s, head));
    expect(hashState(state)).not.toBe(fnv1a32Words(state.barrierHp, fnv1a32Words(state.rng.s, head)));

    // Все двадцать одна колонка существа и все семь колонок башни входят в хэш (D186, D191, D314,
    // D315, §17.5): колонка, которой в нём нет, — это молча пропущенное расхождение реплеев.
    const base = hashState(state);
    for (let column = 0; column < CREATURE_COLUMN_COUNT; column++) {
      const cells = state.creatures.columns[column];
      const kept = cells[0];
      cells[0] = kept + 1;
      expect(hashState(state)).not.toBe(base);
      cells[0] = kept;
    }
    for (let column = 0; column < state.towers.columns.length; column++) {
      const cells = state.towers.columns[column];
      const kept = cells[0];
      cells[0] = kept + 1;
      expect(hashState(state)).not.toBe(base);
      cells[0] = kept;
    }
    // То же для двух хвостовых слагаемых: каждое HP барьера и каждое слово состояния ГСЧ.
    for (let b = 0; b < state.barrierHp.length; b++) {
      const kept = state.barrierHp[b];
      state.barrierHp[b] = kept + 1;
      expect(hashState(state)).not.toBe(base);
      state.barrierHp[b] = kept;
    }
    for (let i = 0; i < state.rng.s.length; i++) {
      const kept = state.rng.s[i];
      state.rng.s[i] = kept + 1;
      expect(hashState(state)).not.toBe(base);
      state.rng.s[i] = kept;
    }
    expect(hashState(state)).toBe(base);

    // `hashWaveEnd` продолжает `hashState` (D188), поэтому барьеры входят и в него — и это
    // единственный прогон хэша конца волны на расстановке с непустым `barriers[]`.
    const wide = hashWaveEnd(state);
    state.barrierHp[0]++;
    expect(hashWaveEnd(state)).not.toBe(wide);
    state.barrierHp[0]--;
    expect(hashWaveEnd(state)).toBe(wide);
  });

  it('hashWaveEnd продолжает hashState очередью спавна, пятью счётчиками и двумя нулями', () => {
    // D188 дословно: `hex8(pass(s, FNV_OFFSET)) + hex8(pass(s, FNV_OFFSET_B))`, где `pass` — это
    // `hashState`, продолженный `spawnQueue`, пятью счётчиками в порядке D101 (`alive`, `spawned`,
    // `leaked`, `killed`, `pendingGroups`; имена `spawned` и `leaked` — биомасса, D175) и двумя
    // зарезервированными нулями под волны зон и кулдауны вакцин.
    //
    // Фикстура подобрана так, чтобы все ПЯТЬ счётчиков были попарно различны: часть существ убита,
    // часть утекла, часть жива, третья группа ещё не выпущена. На фикстуре с повторами (нулевые
    // утечки, равные `alive` и `pendingGroups`) три из четырёх соседних перестановок внутри пятёрки
    // прошли бы тест незамеченными, а порядок D101 замерзает золотыми фикстурами дня 10.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 2, 3)]),
      specWith([
        { genome: wild, count: 4, spawnIndex: 0, delayTicks: 0 },
        { genome: wild, count: 2, spawnIndex: 1, delayTicks: 0 },
        { genome: wild, count: 5, spawnIndex: 0, delayTicks: LATE },
      ]),
      SEED,
    );
    // Окно, где все пять различны и утечка уже есть, — тики 413–417: первая утечка на 413-м, вторая на
    // 418-м; берётся его середина. Окно сдвигалось дважды. D309: дикий тип идёт по сосуду (ряд 2 →
    // столбец 20), а не срезает через строму, путь длиннее — 410 → 423 (окно 421–425). D310: после
    // поворота тело стягивается к оси столбца 20, и последний шаг на восток, в ядро, начинается с
    // середины клетки (20, 7), а не с её западной кромки, — на восемь тиков короче: 423 → 415.
    for (let i = 0; i < 415; i++) stepWave(state, [], 1);

    const counters = [state.alive, state.spawnedBiomass, state.leakedBiomass, state.killed, state.pendingGroups];
    expect(counters).toEqual([3, 60, 10, 2, 1]);
    expect(new Set(counters).size).toBe(counters.length);

    const pass = (words: number[], basis: number): number => {
      let h = hashState(state, basis);
      h = fnv1a32Words(state.spawnQueue, h);
      h = fnv1a32Words(Int32Array.from(words), h);
      return fnv1a32Words(Int32Array.of(0, 0), h);
    };
    const hex8 = (u32: number): string => u32.toString(16).padStart(8, '0');
    const digest = (words: number[]): string => hex8(pass(words, FNV_OFFSET)) + hex8(pass(words, FNV_OFFSET_B));
    expect(hashWaveEnd(state)).toBe(digest(counters));
    expect(hashWaveEnd(state)).toMatch(/^[0-9a-f]{16}$/);

    // Порядок пятёрки пришпилен: любая перестановка соседей внутри неё даёт другой хэш. Это и есть
    // единственная защита от того, что D101 переставят задним числом, ничего не сломав в игре.
    for (let i = 0; i + 1 < counters.length; i++) {
      const swapped = counters.slice();
      swapped[i] = counters[i + 1];
      swapped[i + 1] = counters[i];
      expect(digest(swapped)).not.toBe(hashWaveEnd(state));
    }

    // И то, чего потиковый хэш не видит (D101 против D107): очередь спавна и счётчики волны.
    const narrow = hashState(state);
    const wide = hashWaveEnd(state);
    state.spawnQueue[0]++;
    expect(hashState(state)).toBe(narrow);
    expect(hashWaveEnd(state)).not.toBe(wide);
    state.spawnQueue[0]--;

    state.killed++;
    expect(hashState(state)).toBe(narrow);
    expect(hashWaveEnd(state)).not.toBe(wide);
    state.killed--;
    expect(hashWaveEnd(state)).toBe(wide);
  });

  it('хэш тика считается только под флагом hashEveryTick', () => {
    // §17.4 дословно: «Хэш каждого тика (шаг 6) включается флагом `hashEveryTick` в тестах,
    // `sim-cli` и верификации реплеев». Состояние от флага не зависит — зависит только время.
    const wild = wildTypeGenome(content);
    const spec = specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 }]);
    const quiet = startWave(content, layoutOf([]), spec, SEED);
    stepWave(quiet, [], 2);
    expect(quiet.hashEveryTick).toBe(false);
    expect(quiet.tickHash).toBe(0);

    const loud = startWave(content, layoutOf([]), spec, SEED);
    loud.hashEveryTick = true;
    stepWave(loud, [], 2);
    // Хэш считается шагом 6, то есть ДО инкремента тика (D189): в нём стоит номер только что
    // исполненного тика, а не следующего. Эталон берётся с откатом счётчика — так видно, что
    // порядок «хэш, потом инкремент» именно такой.
    loud.tick--;
    const expected = hashState(loud);
    loud.tick++;
    expect(loud.tickHash).toBe(expected);
    // Флаг ничего не меняет в состоянии: хэши конца волны у обоих прогонов совпадают.
    expect(hashWaveEnd(loud)).toBe(hashWaveEnd(quiet));
  });

  it('три тика одним вызовом дают то же состояние, что три вызова по одному', () => {
    // §17.7: скорость ×2/×3 — два или три тика на одно сообщение `stepWave`, «сами тики не
    // меняются». Если бы это было не так, бой на ускорении расходился бы с потиковым реплеем
    // (D190) — и заметить это можно было бы только по золотым фикстурам дня 10.
    const wild = wildTypeGenome(content);
    const spec = specWith([
      { genome: wild, count: 4, spawnIndex: 0, delayTicks: 0 },
      { genome: genomeWith({ [GENE.speed]: 1600 }), count: 2, spawnIndex: 1, delayTicks: 3 },
    ]);
    const layout = layoutOf([tower(0, 'tower:macrophage', 2, 3), tower(1, 'tower:mast_cell', 3, 1)]);

    const batched = startWave(content, layout, spec, SEED);
    const single = startWave(content, layout, spec, SEED);
    for (let i = 0; i < 10; i++) stepWave(batched, [], 3);
    for (let i = 0; i < 30; i++) stepWave(single, [], 1);

    expect(batched.tick).toBe(30);
    expect(hashWaveEnd(batched)).toBe(hashWaveEnd(single));
    expect(batched.eventCount).toBe(single.eventCount);
    expect(Array.from(batched.events.subarray(0, batched.eventCount * EVENT_STRIDE))).toEqual(
      Array.from(single.events.subarray(0, single.eventCount * EVENT_STRIDE)),
    );
  });

  it('срез журнала покрывает ровно свои тики', () => {
    // Контракт: `stepWave` возвращает срез журнала за исполненные тики — вид на буфер состояния,
    // а не копию (§17.2 запрещает аллокации в тике; двойная буферизация — D118, T-0.6.1).
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 2, spawnIndex: 0, delayTicks: 0 }]),
      SEED,
    );
    const first = stepWave(state, [], 1);
    const firstCount = state.eventCount;
    const second = stepWave(state, [], 1);

    expect(first.length).toBe(firstCount * EVENT_STRIDE);
    expect(second.length).toBe((state.eventCount - firstCount) * EVENT_STRIDE);
    expect(second.buffer).toBe(state.events.buffer);
    // Второй срез начинается там, где кончился первый: все его записи помечены тиком 1.
    for (let at = 0; at + EVENT_STRIDE <= second.length; at += EVENT_STRIDE) expect(second[at]).toBe(1);
  });

  it('действие фаз 1–2 роняет тик, а не пропускается молча', () => {
    // «Не входит» карточки: действия внутри волны, кроме смены приоритета, — дни 5–6. Тихо
    // проглоченное действие означало бы расхождение боя и реплея — ровно то, от чего защищает D190.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    expect(() => stepWave(state, [{ t: 0, type: 'vaccine', id: 'vaccine:adjuvant' }], 1)).toThrow(/priority/);
  });

  it('поле замедления режет скорость существа и считается в zoneTicksByTower', () => {
    // C5 ген 0 и ген 11 плюс D82/D181: действует сильнейший источник, `resist_signal` его режет.
    // Поле применяется к скорости в тике — сама башня не бьёт (приоритет `none`, D168).
    const layout = layoutOf([tower(0, 'tower:mast_cell', 10, 3)]);
    const plain = startWave(
      content,
      layout,
      specWith([{ genome: wildTypeGenome(content), count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const slot = placeMoving(plain, 0, 10, 2, 100, 61);
    plain.flow[flowAt(plain, 0, plain.creatures.columns[CreatureColumn.cell][slot])] = 0;
    stepWave(plain, [], 1);
    // Поле тучной клетки — 350 ‰ (D105): `trunc(61 × 650 / 1000)` = 39 единиц вместо 61.
    expect(plain.creatures.columns[CreatureColumn.x][slot]).toBe(10791);
    expect(plain.telemetry[0].zoneTicksByTower[0]).toBe(1);
    expect(records(stepWave(plain, [], 1), EventType.TOWER_SHOT)).toHaveLength(0);

    const tough = startWave(
      content,
      layout,
      specWith([{ genome: genomeWith({ [GENE.resist_signal]: 800 }), count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const resistant = placeMoving(tough, 0, 10, 2, 100, 61);
    tough.flow[flowAt(tough, 0, tough.creatures.columns[CreatureColumn.cell][resistant])] = 0;
    stepWave(tough, [], 1);
    // `resist_signal` 0.8: замедление 350 → 70 ‰, шаг `trunc(61 × 930 / 1000)` = 56 единиц.
    expect(tough.creatures.columns[CreatureColumn.x][resistant]).toBe(10808);
  });

  it('смерть от горения записывается периодикой и без слота башни', () => {
    // Периодика начисляется при `tick % 10 == 0` (D78), а источник горения в колонках не хранится
    // (решение T-0.2.4): у такой смерти `objectId` записи — −1, причина — `DeathCause.periodic`.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      specWith([{ genome: wild, count: 1, spawnIndex: 0, delayTicks: LATE }]),
      SEED,
    );
    const slot = place(state, 0, 10, 2, 1);
    state.creatures.columns[CreatureColumn.burnTicks][slot] = 60;
    state.creatures.columns[CreatureColumn.burnDps][slot] = 4;
    // Второе горящее существо, которому начисления хватает с запасом: на нём видна сама величина
    // начисления, на первом — то, что телеметрия считает поглощённое, а не назначенное.
    const alive = place(state, 0, 10, 2, 100);
    state.creatures.columns[CreatureColumn.burnTicks][alive] = 60;
    state.creatures.columns[CreatureColumn.burnDps][alive] = 4;

    // Часы периодики глобальные и отсчитываются от тика 0 волны (D78), а не от момента поджога:
    // первое начисление приходится на нулевой тик, потому что `0 % 10 == 0`.
    const slice = stepWave(state, [], 1);
    const death = records(slice, EventType.DEATH);
    expect(death).toHaveLength(1);
    expect(death[0][0]).toBe(0);
    expect(death[0][3]).toBe(-1);
    expect(death[0][4]).toBe(DeathCause.periodic);
    expect(state.killed).toBe(1);
    // Горение — `oxidative` (C4, C5 ген 3): начисление `max(1, trunc(4 × 1000 × 1000 / 2 000 000))`
    // = 2 HP, и живое существо теряет ровно два.
    expect(100 - state.creatures.columns[CreatureColumn.hp][alive]).toBe(2);
    // А у существа с одним HP поглощён один: `damageTaken` — «поглощённый урон» (§17.5), поэтому
    // сумма по обоим равна 3, а не 4.
    expect(state.telemetry[0].damageByType[1]).toBe(3);
    expect(state.telemetry[0].damageTaken).toBe(3);
  });

  it('волна доигрывается: существа доходят до ядра, счётчики и телеметрия сходятся', () => {
    // Сквозная проверка тика на настоящем биоме: условие цикла — §8.17 дословно
    // (`state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)`), сам цикл соберёт
    // T-0.2.6. Здесь важно не число, а то, что шаги складываются в волну: все выпущенные существа
    // кончаются либо убитыми, либо утёкшими, ядро получает урон, а потолок не достигается.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([tower(0, 'tower:macrophage', 10, 3), tower(1, 'tower:mast_cell', 12, 3)]),
      specWith([
        { genome: wild, count: 6, spawnIndex: 0, delayTicks: 0 },
        { genome: wild, count: 6, spawnIndex: 1, delayTicks: 10 },
      ]),
      SEED,
    );
    const cap = bloodstream.waveCapTicks;
    while (state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)) stepWave(state, [], 1);

    expect(state.tick).toBeLessThan(cap);
    expect(state.alive).toBe(0);
    expect(state.pendingGroups).toBe(0);
    expect(state.killed + state.leakedCount).toBe(12);
    expect(state.leakedCount).toBeGreaterThan(0);
    expect(state.spawnedBiomass).toBe(120); // двенадцать диких по 10 биомассы (§7.6)
    expect(state.leakedBiomass).toBe(state.coreDamage);
    expect(state.coreHp).toBe(content.tuning.run.coreHp - state.coreDamage);
    // Утечки разошлись по маршрутам двух входов: тег 1 — север, тег 2 — юг (C3, разметка биома).
    expect(state.telemetry[0].leakByRoute[1]).toBeGreaterThan(0);
    expect(state.telemetry[1].leakByRoute[2]).toBeGreaterThan(0);
    // Прогресс по пути накоплен приращениями максимума и переживает освобождение слотов (D75, D76).
    expect(state.telemetry[0].sumMaxPathFracPermille).toBeGreaterThan(0);
  });
});

describe('T-0.2.6 · simulateWave, WaveResult и эталонная расстановка', () => {
  it('protoLayout ставит четыре прототипные башни на первые клетки buildable по возрастанию индекса', () => {
    const layout = protoLayout(testContent, testBiome);

    expect(layout.biome).toBe(testBiome.id);
    expect(layout.barriers).toHaveLength(0);
    expect(layout.zones).toHaveLength(0);
    // Порядок типов — колонка «Прото» таблицы C4 (четыре башни прототипа), а не стартовый арсенал:
    // тот по §6.2 шире — вайрфрейм §14.2 показывает в магазине шесть башен. Он задаёт порядок слотов
    // `SimState.towers`, то есть входит в `hashState` и `hashWaveEnd`: перестановка обесценит
    // золотые фикстуры дня 10, не изменив в игре ничего.
    expect(layout.towers.map((t) => t.type)).toEqual([
      'tower:macrophage',
      'tower:neutrophil',
      'tower:complement',
      'tower:mast_cell',
    ]);
    expect(PROTO_TOWER_IDS).toEqual(layout.towers.map((t) => t.type));
    // Первые четыре `buildable` карты `bloodstream` — ряд 1, клетки 26…29 (`i = y × width + x`,
    // C3). Любое другое прочтение «первых клеток» (по столбцам, по расстоянию до ядра, по маршруту)
    // даёт другую расстановку, другой `hashWaveEnd` и другое число `bench` (T-0.2.7).
    expect(layout.towers.map((t) => t.y * testBiome.width + t.x)).toEqual([26, 27, 28, 29]);
    expect(layout.towers.map((t) => t.id)).toEqual([0, 1, 2, 3]);

    for (const instance of layout.towers) {
      const data = testContent.towers[instance.type];
      expect(instance.a).toBe(0);
      expect(instance.b).toBe(0);
      expect(instance.disabledTicks).toBe(0);
      // Приоритет, HP и вложенные АТФ — из данных типа: игрок купил башню и ничего не улучшал.
      expect(instance.priority).toBe(data.priority);
      expect(instance.hp).toBe(data.hp);
      expect(instance.invested).toBe(data.cost);
    }
  });

  it('эталонная расстановка допустима: путь от ядра к обоим входам остаётся', () => {
    const grid = makeGrid(testBiome);
    applyLayout(grid, protoLayout(testContent, testBiome));

    // `canPlace` истинна только тогда, когда после постройки **каждый** вход достижим от ядра
    // (§5.2). Проверка на свободной клетке того же ряда сильнее нужной: она требует достижимости
    // при пяти занятых клетках вместо четырёх.
    expect(canPlace(grid, cellOf(10, 1))).toBe(true);
  });

  it('WaveResult собирает счётчики §8.17 в единицах D175', () => {
    // Волна с ПЕРЕКОШЕННЫМИ входами, а не обычная фикстура: у той входы чередуются поровну, 12
    // убитых против 12 утёкших, и поля `killed` и `leaked` под перестановкой неразличимы — вместе
    // со всем, что из них выводится (сумма, «утекло больше нуля», `leakedBiomass === leaked × 10`).
    // D175 разводит их как разные единицы смысла, и проверяются они здесь поштучно.
    const result = simulateWave(testContent, testLayout(), testWaveSpecSkewed(), SEED);

    // Волна кончилась сама: все выпущенные существа убиты или утекли, до потолка дело не дошло.
    expect(result.ticks).toBeLessThan(testBiome.waveCapTicks);
    expect(result.survived).toBe(0);
    // `killed` и `leaked` — ШТУКИ (D175), каждое своим числом: девять групп по два идут севером,
    // который накрыт расстановкой, и гибнут; три группы по два идут югом и утекают целиком.
    expect(result.killed).toBe(18);
    expect(result.leaked).toBe(6);
    expect(result.killed + result.leaked).toBe(24);
    // `spawnedBiomass` и `leakedBiomass` — БИОМАССА (D175), и совпасть со штуками они не могут:
    // дикий тип стоит 10 биомассы (C3), поэтому 24 существа дают 240, а шесть утёкших — 60.
    expect(result.spawnedBiomass).toBe(240);
    expect(result.leakedBiomass).toBe(60);
    // Урон утечки равен `biomassCost` без делителя (D22, `leakDamageDivisor = 1`), поэтому
    // `coreDamage` численно совпадает с утёкшей биомассой — это следствие, а не тождество полей.
    expect(result.coreDamage).toBe(60);
    expect(result.deathHeat).toHaveLength(testBiome.width * testBiome.height);
    expect(result.leakHeat).toHaveLength(testBiome.width * testBiome.height);

    // Тепловые карты — не длиной: длины у них равны по построению, и поменянные местами поля такую
    // проверку проходят насквозь. Разводит их СОСТОЯНИЕ волны. Смерть пишется в клетку гибели, а
    // утечка — в клетку ядра, поэтому сумма каждой карты равна своему счётчику штук, и на
    // перекошенной волне суммы разные: 18 против 6.
    expect(sumOf(result.deathHeat), 'в карте смертей ровно `killed` отметок').toBe(result.killed);
    expect(sumOf(result.leakHeat), 'в карте утечек ровно `leaked` отметок').toBe(result.leaked);
    expect(sumOf(result.deathHeat), 'волна перекошена: суммы карт не совпадают').not.toBe(sumOf(result.leakHeat));

    // Клетки у карт тоже разные: утечка засчитывается только на `core_organ` (D22, шаг 5), смерть —
    // там, где существо застало попадание. Значит вне ядра карта утечек пуста, а карта смертей нет.
    const heatGrid = makeGrid(testBiome);
    let deathsOutsideCore = 0;
    for (let cell = 0; cell < heatGrid.cells.length; cell++) {
      if (heatGrid.cells[cell] === CellType.core_organ) continue;
      expect(result.leakHeat[cell], `утечка засчитана вне ядра, клетка ${cell}`).toBe(0);
      deathsOutsideCore += result.deathHeat[cell];
    }
    expect(deathsOutsideCore, 'смерти лежат не только у ядра').toBeGreaterThan(0);

    // Обычная фикстура рядом: на ней сходится только сумма, и это ровно та проверка, которая
    // перестановку полей пережила бы. Она остаётся — но как проверка суммы, а не счётчиков.
    const even = simulateWave(testContent, testLayout(), testWaveSpec(), SEED);
    expect(even.killed + even.leaked).toBe(24);
    expect(even.spawnedBiomass).toBe(240);
  });

  it('simulateWave принимает перенесённое HP ядра тем же аргументом, что и startWave (D276)', () => {
    // `coreHp` входит в потиковый `hashState` (§17.4), поэтому у волны обязан быть ОДИН вход с
    // обеих сторон: бой начинает её через `startWave(..., coreHp)`, реплей и лаборатория — через
    // `simulateWave`. Без аргумента волна, начатая с остатка, воспроизводилась бы с полного
    // значения, и бой разошёлся бы с реплеем хэшем — тот самый класс дефекта, который D267 закрыл
    // с другого конца. В фазе 0 он невидим: `run.coreHpRestore: true`.
    // Остаток берётся от ручки, а не числом: литерал разошёлся бы с `run.coreHp` первой же
    // калибровкой, и волна перестала бы доносить урон до ядра молча (§18.5).
    const carriedHp = Math.trunc(testContent.tuning.run.coreHp / 2);
    const full = simulateWave(testContent, testLayout(), testWaveSpec(), SEED);
    const carried = simulateWave(testContent, testLayout(), testWaveSpec(), SEED, [], carriedHp);

    // Остаток доехал: волна с половиной HP ядра кончается другим состоянием, то есть другим хэшем.
    expect(carried.hash, 'перенесённый остаток меняет состояние конца волны').not.toBe(full.hash);
    // И фикстура не врёт сама себе: волна обязана до ядра ДОЙТИ, иначе разошлись бы не хэши, а
    // ничего — при нулевой утечке остаток HP на состояние не влияет вовсе.
    expect(full.coreDamage, 'фикстура доносит урон до ядра').toBeGreaterThan(0);

    // Отсутствие аргумента и полное `run.coreHp` — одно и то же (D213: умолчания у поля нет, есть
    // отсутствие поля). Без этой половины проверка зелена и на аргументе, который ядро игнорирует.
    const explicit = simulateWave(testContent, testLayout(), testWaveSpec(), SEED, [], testContent.tuning.run.coreHp);
    expect(explicit.hash, 'полное HP явным аргументом равно его отсутствию').toBe(full.hash);
  });

  it('WaveResult.coreDamage считается по HP ядра, а не по утёкшей биомассе', () => {
    // Штатный делитель утечки — единица (D22), и при нём `coreDamage` и `leakedBiomass` численно
    // СОВПАДАЮТ: оба равны 60. Сверка с числом такое совпадение не различает вовсе, а совпадение —
    // следствие делителя, а не тождество полей (D175). Поэтому волна гоняется на контенте с
    // делителем 2: там урон по ядру `trunc(10 / 2) = 5` на существо, то есть 30 против шестидесяти
    // утёкшей биомассы, и подмена источника видна первым же числом. Правится ровно один ключ
    // `tuning.run.leakDamageDivisor` — состав волны, расстановка и число утёкших не меняются
    // (делитель не трогает ни одного шага тика, кроме урона ядру).
    const halvedTuning = {
      ...(tuningJson as unknown as TuningJson),
      run: { ...(tuningJson as unknown as TuningJson).run, leakDamageDivisor: 2 },
    };
    const halved = loadContent({
      biomes: biomesJson as unknown as Record<string, BiomeJson>,
      towers: towersJson as unknown as Record<string, TowerJson>,
      genes: genesJson as unknown as Record<string, GeneJson>,
      tuning: halvedTuning,
    });
    const halvedBiome = halved.biomes['biome:bloodstream'];

    // Цикл §8.17 вручную, а не `simulateWave`: состояние волны — независимый источник, и только
    // через него читается HP ядра до и после.
    const state = startWave(halved, protoLayout(halved, halvedBiome), testWaveSpecSkewed(), SEED);
    const coreHpAtStart = state.coreHp;
    const noActions: Action[] = [];
    while (state.tick < halvedBiome.waveCapTicks && (state.alive > 0 || state.pendingGroups > 0)) {
      stepWave(state, noActions, 1);
    }
    const result = finishWave(state);

    // Волна та же самая: шесть утёкших, 60 утёкшей биомассы (D175 — это мера биомассы, не урона).
    expect(result.leaked).toBe(6);
    expect(result.leakedBiomass).toBe(60);
    // Ядро выстояло: клампа в ноль не было (D97), поэтому разница HP читается как нанесённый урон.
    expect(state.coreHp).toBeGreaterThan(0);
    expect(result.coreDamage, 'урон по ядру — ровно то, что ядро потеряло').toBe(coreHpAtStart - state.coreHp);
    expect(result.coreDamage).toBe(30);
    expect(result.coreDamage, 'делитель развёл урон и биомассу').not.toBe(result.leakedBiomass);
  });

  it('WaveResult отдаёт deathHeat, leakHeat и events копиями, а не видами на состояние волны', () => {
    // Инвариант объявлен у самого `WaveResult`: три буфера — копии. Причина не в стиле. `WaveResult`
    // переживает состояние волны, лок-степ T-0.5.5 держит их оба разом (кадры после `finish()` идут
    // дальше), а §17.7 и T-0.6.1 отправляют ровно эти буферы `transfer`ом — вид отсоединил бы
    // вместе с собой всю ёмкость волны. Проверяется владение, а не содержимое: содержимое у вида и
    // у копии одинаково ровно до первой правки состояния.
    const state = startWave(testContent, testLayout(), testWaveSpecSkewed(), SEED);
    const noActions: Action[] = [];
    while (state.tick < testBiome.waveCapTicks && (state.alive > 0 || state.pendingGroups > 0)) {
      stepWave(state, noActions, 1);
    }
    const result = finishWave(state);

    expect(result.deathHeat.buffer).not.toBe(state.deathHeat.buffer);
    expect(result.leakHeat.buffer).not.toBe(state.leakHeat.buffer);
    expect(result.events.buffer).not.toBe(state.events.buffer);
    // Журнал вдобавок подрезан по `eventCount` и занимает свой буфер целиком: вид на ёмкость волны
    // (≈3,7 МБ, решение дня 2 №23) держал бы её живой ради заполненной четверти.
    expect(result.events.byteOffset).toBe(0);
    expect(result.events.buffer.byteLength).toBe(result.events.byteLength);
    expect(result.events.length).toBeLessThan(state.events.length);

    // То же поведением, а не сравнением ссылок: правка состояния после `finishWave` итога не
    // касается. Именно так дефект и выглядел бы снаружи — буфер, переписанный под ногами владельца.
    const deathBefore = result.deathHeat[0];
    const leakBefore = result.leakHeat[0];
    const eventBefore = result.events[0];
    state.deathHeat[0] += 1;
    state.leakHeat[0] += 1;
    state.events[0] += 1;
    expect(result.deathHeat[0]).toBe(deathBefore);
    expect(result.leakHeat[0]).toBe(leakBefore);
    expect(result.events[0]).toBe(eventBefore);
  });

  it('WaveResult.telemetry идёт по группам WaveSpec, а total — их сумма', () => {
    // Волна с РАЗНЫМИ размерами групп, а не обычная фикстура: у той все группы по `group_size`
    // дикого типа (C5), и `count` — единственное, чем запись телеметрии связана со своей группой, —
    // у всех записей одинаков. Тогда ПОРЯДОК списка ненаблюдаем вовсе: перевёрнутый список групп
    // (`collectTelemetry(state, [...groups].reverse())`) даёт ту же телеметрию до последнего слова.
    // Между тем на соответствии «запись ↔ группа» стоит геном группы: приспособленность (C13,
    // D173), размер группы оценки (D202) и атрибуция карт дня 4 читают телеметрию по индексу.
    const spec = testWaveSpecVaried();
    const result = simulateWave(testContent, testLayout(), spec, SEED);

    expect(result.telemetry).toHaveLength(spec.groups.length);
    // Волна годна для проверки порядка: размеры групп различаются, и первый не равен последнему —
    // иначе поэлементная сверка ниже зелена на любой перестановке.
    expect(spec.groups[0].count, 'размеры групп этой волны различаются').not.toBe(
      spec.groups[spec.groups.length - 1].count,
    );
    // `count` группы — размер из `WaveSpec` (D173), а не число дошедших, и каждая запись несёт
    // размер СВОЕЙ группы: сверка поэлементная, по индексу.
    for (let g = 0; g < spec.groups.length; g++) {
      expect(result.telemetry[g].count, `группа ${g}: размер своей группы, а не соседней`).toBe(spec.groups[g].count);
    }

    let damageTaken = 0;
    let hits = 0;
    for (const one of result.telemetry) {
      damageTaken += one.damageTaken;
      hits += one.hitsByTower[0];
    }
    expect(result.total.count).toBe(24);
    expect(result.total.damageTaken).toBe(damageTaken);
    expect(result.total.hitsByTower[0]).toBe(hits);
    // Сумма — отдельная запись, а не первая группа: иначе `total` менялся бы вместе с ней.
    expect(result.total).not.toBe(result.telemetry[0]);
  });

  it('журнал волны начинается WAVE_START и кончается WAVE_END с первыми 8 hex хэша', () => {
    const spec = testWaveSpec();
    const result = simulateWave(testContent, testLayout(), spec, SEED);

    expect(result.events.length % EVENT_STRIDE).toBe(0);
    // `WAVE_START` пишет тик 0, а не `startWave` (решение дня 2 №28), поэтому запись стоит первой.
    expect(result.events[0]).toBe(0);
    expect(result.events[1]).toBe(EventType.WAVE_START);
    expect(result.events[2]).toBe(spec.wave);
    expect(result.events[4]).toBe(spec.groups.length);
    expect(result.events[5]).toBe(spec.biomassBudget);

    // `WAVE_END` пишет `simulateWave`: до конца волны хэша не существует. Поля — таблица §17.5.
    const at = result.events.length - EVENT_STRIDE;
    expect(result.events[at]).toBe(result.ticks);
    expect(result.events[at + 1]).toBe(EventType.WAVE_END);
    expect(result.events[at + 2]).toBe(spec.wave);
    expect(result.events[at + 3]).toBe(0);
    // Утечка в промилле — §12.5 дословно (`leakedBiomass × 1000 / spawnedBiomass`), целочисленно.
    expect(result.events[at + 4]).toBe(Math.trunc((result.leakedBiomass * 1000) / result.spawnedBiomass));
    // Поле `b` — первые 8 hex строки `hashWaveEnd` одним Int32 (решение T-0.2.3): 16 hex в Int32 не
    // помещаются, а обе половины обязаны прийти из одного вызова (§17.4).
    expect(result.events[at + 5]).toBe(parseInt(result.hash.slice(0, 8), 16) | 0);
  });

  it('волна доигрывается до потолка, пока не выпущены все группы (§4.2)', () => {
    const result = simulateWave(testContent, testLayout(), testWaveSpecToCap(), SEED);

    expect(result.ticks).toBe(testBiome.waveCapTicks);
    // «Выжившие» §8.17 — живые на потолке: не убиты и не утекли. Читаются после цикла, поэтому
    // сходятся с `survivedAtCap` телеметрии, посчитанной тем же проходом по слотам.
    expect(result.survived).toBeGreaterThan(0);
    let survivedAtCap = 0;
    for (const one of result.telemetry) survivedAtCap += one.survivedAtCap;
    expect(survivedAtCap).toBe(result.survived);
    expect(result.total.survivedAtCap).toBe(result.survived);
  });

  it('действия применяются курсором §8.17, а до чего волна не дожила — не применяется', () => {
    const layout = testLayout();
    const base = simulateWave(testContent, layout, testWaveSpec(), SEED).hash;

    // Смена приоритета макрофага на нулевом тике: код приоритета лежит в колонке башни (D176) и
    // входит в `hashState`, поэтому расхождение хэша доказывает, что действие дошло до состояния;
    // что оно меняет выбор цели, проверено тестами приоритетов выше.
    const early: Action[] = [{ t: 0, type: 'priority', slot: 0, mode: 'last' }];
    expect(simulateWave(testContent, layout, testWaveSpec(), SEED, early).hash).not.toBe(base);

    // Действие на тике, до которого волна не дожила: курсор §8.17 двигается только на точном
    // равенстве `t === state.tick`, поэтому хвост остаётся неприменённым — и это не потеря, а конец
    // волны. Хэш обязан совпасть с прогоном без действий.
    const late: Action[] = [{ t: 100000, type: 'priority', slot: 0, mode: 'last' }];
    expect(simulateWave(testContent, layout, testWaveSpec(), SEED, late).hash).toBe(base);
  });

  it('несортированные действия и волна без групп роняют прогон, а не теряются молча', () => {
    const layout = testLayout();
    const unsorted: Action[] = [
      { t: 10, type: 'priority', slot: 0, mode: 'last' },
      { t: 5, type: 'priority', slot: 0, mode: 'first' },
    ];
    // Курсор §8.17 съел бы второе действие целиком и молча: бой разошёлся бы с реплеем без ошибки.
    expect(() => simulateWave(testContent, layout, testWaveSpec(), SEED, unsorted)).toThrow(/не отсортированы/);
    const negative: Action[] = [{ t: -1, type: 'priority', slot: 0, mode: 'last' }];
    expect(() => simulateWave(testContent, layout, testWaveSpec(), SEED, negative)).toThrow(/тик/);

    // Волна без групп: ноль тиков, журнал без `WAVE_START` и телеметрия без длин массивов.
    const empty: WaveSpec = { wave: 1, biomassBudget: 40, groups: [], fallback: false };
    expect(() => simulateWave(testContent, layout, empty, SEED)).toThrow(/без групп/);
  });

  it('Пачка тиков останавливается на конце волны: ×1, ×2 и ×3 дают тот же хэш, что раннер', () => {
    const layout = protoLayout(testContent, testBiome);
    // Две фикстуры, а не одна, и это не запас прочности: перелёт виден ТОЛЬКО когда длина волны не
    // делится на размер пачки нацело. Основная волна даёт 1401 тик (нечётна — ловит ×2, но кратна
    // трём и к ×3 слепа), разнородная — 1406 (ловит ×3, но чётна). Порознь каждая закрывает
    // половину, вместе — обе. Ровно так дефект D267 и прятался: при ×2 фикстура оказалась чётной.
    const cases = [
      { name: 'основная', spec: testWaveSpec() },
      { name: 'разнородная', spec: testWaveSpecVaried() },
    ].map((c) => ({ ...c, reference: simulateWave(testContent, layout, c.spec, SEED) }));

    // Страж проверки: для каждой пачки хотя бы одна фикстура обязана давать остаток. Без него
    // сдвинувшаяся длина волны превратила бы проверку в пустую, не уронив ни одной строки.
    for (const ticks of [2, 3] as const) {
      const meaningful = cases.filter((c) => c.reference.ticks % ticks !== 0).map((c) => c.name);
      expect(meaningful.length, `×${String(ticks)}: ни одна фикстура не даёт остатка`).toBeGreaterThan(0);
    }

    for (const { name, spec, reference } of cases) {
      for (const ticks of [1, 2, 3] as const) {
        const state = startWave(testContent, layout, spec, SEED);
        while (!waveOver(state)) stepWave(state, [], ticks);
        const played = finishWave(state);

        // Три величины, а не одна: число тиков ловит перелёт прямо, хэш — его следствие (D189:
        // `state.tick` стоит первым словом `hashState`), а журнал — лишние записи последних тиков.
        expect(played.ticks, `${name} ×${String(ticks)}: число тиков`).toBe(reference.ticks);
        expect(played.hash, `${name} ×${String(ticks)}: hashWaveEnd`).toBe(reference.hash);
        expect(Array.from(played.events), `${name} ×${String(ticks)}: журнал`).toEqual(Array.from(reference.events));
      }
    }
  });

  it('Волна кончается по потолку тиков биома, а не только по числу живых', () => {
    const layout = protoLayout(testContent, testBiome);
    const spec = testWaveSpecToCap();
    const cap = testBiome.waveCapTicks;

    const state = startWave(testContent, layout, spec, SEED);
    while (!waveOver(state)) stepWave(state, [], 1);

    // Ветка потолка: живые на поле ещё есть, и всё-таки волна окончена (§8.17, §4.2).
    expect(state.tick, 'волна упёрлась ровно в потолок биома').toBe(cap);
    expect(state.alive + state.pendingGroups, 'на потолке волна ещё не опустела').toBeGreaterThan(0);
    expect(waveOver(state)).toBe(true);

    // И граница не сдвинута на единицу: за тик до потолка волна ещё идёт. Без этой строки
    // подсадка `<` → `<=` проходит зелёной — проверено мутацией.
    const before = startWave(testContent, layout, spec, SEED);
    while (before.tick < cap - 1) stepWave(before, [], 1);
    expect(waveOver(before), 'за тик до потолка волна продолжается').toBe(false);

    expect(finishWave(state).ticks).toBe(cap);
  });
});

/**
 * D309 на волне: класс без генов маршрута ни разу не стоит на строме, а класс с геном маршрута по
 * ней ходит. Проверяется клетка существа после каждого тика — та, что входит в хэш, — а не поле:
 * поле проверено в `flowfield.test.ts`, здесь — что движение ему следует и на поворотах не съезжает
 * в строму (диагональный шаг пересекает ортогональные клетки угла).
 */
describe('D309 · враги без генов маршрута ходят только по сосудам', () => {
  it('дикий тип и линия ниже порога на волне не заходят в строму, линия от порога — заходит', () => {
    // Порог — `tuning.movement.stromaPathPreferencePermille` (0,5): `path_preference` 0,3 строму не
    // открывает, 0,5 — открывает (D309). Порог читается из контента, а не литералом.
    const threshold = content.tuning.movement.stromaPathPreferencePermille;
    const wild = wildTypeGenome(content);
    const routed = genomeWith({ [GENE.path_preference]: threshold });
    const fearful = genomeWith({ [GENE.tower_fear]: 500 });
    const below = genomeWith({ [GENE.path_preference]: 300 });
    const spec: WaveSpec = {
      wave: 1,
      biomassBudget: 400,
      groups: [
        { genome: wild, count: 4, spawnIndex: 0, delayTicks: 0 },
        { genome: wild, count: 4, spawnIndex: 1, delayTicks: 0 },
        { genome: routed, count: 2, spawnIndex: 0, delayTicks: 40 },
        { genome: fearful, count: 2, spawnIndex: 1, delayTicks: 40 },
        { genome: below, count: 2, spawnIndex: 0, delayTicks: 80 },
      ],
      fallback: false,
    };
    // Без башен: никто не гибнет, и каждое существо проходит путь до ядра целиком.
    const state = startWave(content, layoutOf([]), spec, SEED);
    const columns = state.creatures.columns;
    const onStroma = [0, 0, 0, 0, 0];
    const cap = bloodstream.waveCapTicks;
    while (state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)) {
      stepWave(state, [], 1);
      for (let slot = 0; slot < state.creatures.count; slot++) {
        if (state.occupied[slot] === 0) continue;
        if (state.grid.cells[columns[CreatureColumn.cell][slot]] === CellType.buildable) {
          onStroma[columns[CreatureColumn.groupIndex][slot]]++;
        }
      }
    }

    expect(state.leakedCount, 'все четырнадцать дошли до ядра').toBe(14);
    expect(onStroma[0], 'дикий тип северного входа').toBe(0);
    expect(onStroma[1], 'дикий тип южного входа').toBe(0);
    expect(onStroma[2], 'path_preference на пороге 0,5').toBeGreaterThan(0);
    expect(onStroma[3], 'tower_fear 0,5').toBeGreaterThan(0);
    expect(onStroma[4], 'path_preference 0,3 — ниже порога').toBe(0);
  });
});

/**
 * D311 · узкое место гена `choke_pause` — свойство карты, а не класса.
 *
 * Соседей следующей клетки `chokeAhead` считает по проходимости без генома (`walkable`: сосуд,
 * строма, вход, ядро), как до D309. Сосуд шириной в клетку, окружённый стромой, узким местом не
 * становится, хотя враг без генов маршрута по строме не ходит: по проходимости его класса почти
 * каждая клетка такого сосуда была бы узким местом (два соседа — сосуд до и после), и враг с
 * `choke_pause` тормозил бы на каждом шаге.
 */
describe('D311 · узкое место choke_pause считается по карте, а не по классу', () => {
  /** Прогнать одно существо с `choke_pause` 1,0 с от северного входа до ядра; клетки входа в `waiting`. */
  function chokyRun(barriers: BarrierInstance[]): { waits: number[]; path: number[]; leaked: number } {
    const choky = genomeWith({ [GENE.choke_pause]: 1000 });
    const state = startWave(
      content,
      layoutOf([], barriers),
      {
        wave: 1,
        biomassBudget: 400,
        groups: [{ genome: choky, count: 1, spawnIndex: 0, delayTicks: 0 }],
        fallback: false,
      },
      SEED,
    );
    const columns = state.creatures.columns;
    const waits: number[] = [];
    const path: number[] = [];
    while (state.tick < bloodstream.waveCapTicks && (state.alive > 0 || state.pendingGroups > 0)) {
      const slice = stepWave(state, [], 1);
      for (let at = 0; at + EVENT_STRIDE <= slice.length; at += EVENT_STRIDE) {
        if (slice[at + 1] === EventType.STATE_CHANGE && slice[at + 5] === CreatureState.waiting) {
          waits.push(columns[CreatureColumn.cell][0]);
        }
      }
      if (state.alive > 0) {
        const cell = columns[CreatureColumn.cell][0];
        if (path[path.length - 1] !== cell) path.push(cell);
      }
    }
    return { waits, path, leaked: state.leakedCount };
  }

  it('клетка сосуда шириной в одну клетку среди стромы не узкое место для класса без генов маршрута', () => {
    // Класс без генов маршрута строму не проходит (D309): у клетки (5, 2) сосуда ряда 2 для него
    // проходимы ровно два соседа из восьми — (4, 2) и (6, 2), — а по карте восемь (ряды 1 и 3 — строма).
    const grid = makeGrid(bloodstream);
    const k = flowFieldClass(content, genomeWith({ [GENE.choke_pause]: 1000 }));
    let byClass = 0;
    let byMap = 0;
    for (let o = 0; o < 8; o++) {
      const j = neighbor(grid, cellOf(5, 2), o);
      if (passableFor(grid, j, k)) byClass++;
      if (j >= 0 && grid.cells[j] !== CellType.wall) byMap++;
    }
    expect(byClass, 'соседей (5, 2) по проходимости класса').toBe(2);
    expect(byMap, 'соседей (5, 2) по карте').toBe(8);

    // На волне существо с `choke_pause` идёт весь сосуд до ядра без единого ожидания.
    const open = chokyRun([]);
    expect(open.leaked, 'дошло до ядра').toBe(1);
    expect(open.path, 'шло по сосуду ряда 2').toContain(cellOf(5, 2));
    expect(open.waits, 'клетки, где существо ушло в ожидание').toEqual([]);
  });

  it('узкое место по карте существо с choke_pause видит: барьеры сужают столбец 20', () => {
    // Контроль, что проверка выше не пуста: барьеры игрока на строме (19, 3) и (21, 3) оставляют у
    // клетки (20, 4) два проходимых по карте соседа — (20, 3) и (20, 5), — и существо ждёт перед ней,
    // на (20, 3). Барьер — не `walkable` (§5.2), и путь класса без `burrow` он не меняет.
    const narrowed = chokyRun([barrier(0, 19, 3, 400, 0), barrier(1, 21, 3, 400, 0)]);
    expect(narrowed.leaked).toBe(1);
    expect(narrowed.waits).toEqual([cellOf(20, 3)]);
  });
});

/**
 * D310 · стягивание к оси на ортогональном ходу.
 *
 * D74 двигает существо по табличному вектору направления и к центру клетки не ведёт: вошедшее в
 * клетку поворота у кромки шло дальше вдоль кромки — в столбце 20 `bloodstream` в 1,3 px от стенки
 * при ширине сосуда 32 px. D310 дополняет D74: на ортогональном ходу поперечная координата за тик
 * сдвигается к середине клетки существа на `min(|отступ|, скорость)`, вдоль хода — по-прежнему
 * `trunc(speed × dir / 1024)`; на диагональном ходу стягивания нет, и из клетки оно не выводит.
 *
 * «Его клетка» для поперечной оси — одна и та же до сдвига вдоль хода и после: ортогональный сдвиг
 * меняет только продольную координату, а середина клетки поперёк хода задаётся поперечной. На
 * повороте это столбец (ряд) самой клетки поворота — то есть ось сосуда, в который существо
 * поворачивает; проверяется последним тестом блока на настоящей волне.
 */
describe('D310 · на ортогональном ходу тело стягивается к оси клетки', () => {
  /** Середина столбца 20 — ось вертикального сосуда `bloodstream`: 20 × 1024 + 512. */
  const AXIS_20 = 20 * 1024 + 512;

  /**
   * Существо дикого типа в клетке (`cx`, `cy`) с заданными координатами и скоростью; волна пустая,
   * своя группа выпускается через тысячу тиков. Поле класса — настоящее поле дикого типа.
   */
  function scene(
    cx: number,
    cy: number,
    x: number,
    y: number,
    speed: number,
    towers: TowerInstance[] = [],
  ): { state: SimState; slot: number } {
    const state = startWave(
      content,
      layoutOf(towers),
      {
        wave: 1,
        biomassBudget: 400,
        groups: [{ genome: wildTypeGenome(content), count: 1, spawnIndex: 0, delayTicks: 1000 }],
        fallback: false,
      },
      SEED,
    );
    const slot = place(state, 0, cx, cy, 100);
    const columns = state.creatures.columns;
    columns[CreatureColumn.x][slot] = x;
    columns[CreatureColumn.y][slot] = y;
    columns[CreatureColumn.speed][slot] = speed;
    return { state, slot };
  }

  it('вдоль хода — D74, поперёк — к середине клетки на скорость за тик, без перелёта через середину', () => {
    // Клетка (20, 3), поле дикого типа ведёт на юг. Тело у западной кромки: x = 20 × 1024 + 40, отступ
    // от оси −472. Скорость 61: за тик +61 вдоль хода (y) и +61 к оси (x); восьмой тик добирает
    // остаток 45 и ставит тело ровно на ось — не дальше.
    const { state, slot } = scene(20, 3, 20 * 1024 + 40, 3 * 1024 + 512, 61);
    const columns = state.creatures.columns;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let i = 0; i < 10; i++) {
      stepWave(state, [], 1);
      xs.push(columns[CreatureColumn.x][slot]);
      ys.push(columns[CreatureColumn.y][slot]);
    }
    expect(xs).toEqual([20581, 20642, 20703, 20764, 20825, 20886, 20947, AXIS_20, AXIS_20, AXIS_20]);
    expect(ys).toEqual([3645, 3706, 3767, 3828, 3889, 3950, 4011, 4072, 4133, 4194]);
    // Клетка пересчитана по D74 после сдвига: на девятом тике тело перешло в (20, 4), на оси.
    expect(columns[CreatureColumn.cell][slot]).toBe(cellOf(20, 4));
  });

  it('стягивание симметрично: с восточной стороны тело идёт к оси с той же скоростью', () => {
    // Отступ +488 = 8 × 61: ровно восемь тиков по 61 к западу, дальше тело стоит на оси.
    const { state, slot } = scene(20, 3, 20 * 1024 + 1000, 3 * 1024 + 512, 61);
    for (let i = 0; i < 8; i++) stepWave(state, [], 1);
    expect(state.creatures.columns[CreatureColumn.x][slot]).toBe(AXIS_20);
    stepWave(state, [], 1);
    expect(state.creatures.columns[CreatureColumn.x][slot]).toBe(AXIS_20);
  });

  it('отступ меньше скорости снимается за один тик ровно до середины, из клетки не выводит', () => {
    // Скорость 300 больше отступа 100: `min(|отступ|, скорость)` = 100 — тело на оси, а не за ней.
    const { state, slot } = scene(20, 3, AXIS_20 - 100, 3 * 1024 + 512, 300);
    stepWave(state, [], 1);
    expect(state.creatures.columns[CreatureColumn.x][slot]).toBe(AXIS_20);
    expect(state.creatures.columns[CreatureColumn.y][slot]).toBe(3 * 1024 + 512 + 300);
  });

  it('замедленное тело стягивается к оси не быстрее, чем идёт вперёд: скорость — та же, что вдоль хода', () => {
    // Тучная клетка на строме (19, 3) накрывает (20, 3) полем замедления 350 ‰ (C5 ген 0, D82):
    // скорость дикого типа там trunc(61 × 650 / 1000) = 39. Вдоль хода тело проходит 39 — и к оси
    // смещается на те же 39, а не на собственные 61: «не быстрее скорости» (C3) — скорости этого тика.
    const { state, slot } = scene(20, 3, 20 * 1024 + 40, 3 * 1024 + 512, 61, [tower(0, 'tower:mast_cell', 19, 3)]);
    stepWave(state, [], 1);
    expect(state.creatures.columns[CreatureColumn.y][slot]).toBe(3 * 1024 + 512 + 39);
    expect(state.creatures.columns[CreatureColumn.x][slot]).toBe(20 * 1024 + 40 + 39);
  });

  it('на диагональном ходу стягивания нет: обе координаты — табличный вектор D74', () => {
    // Клетка (10, 7) — строма; направление класса в ней подменяется на юго-восток (индекс 4, вектор
    // (724, 724)). Тело не в середине клетки, и стягивать его диагональный ход не должен:
    // trunc(61 × 724 / 1024) = 43 по обеим осям.
    const { state, slot } = scene(10, 7, 10 * 1024 + 100, 7 * 1024 + 900, 61);
    const cell = cellOf(10, 7);
    state.flow[(0 * FLOW_VARIANTS + FLOW_VARIANT.withBarrier) * state.grid.cells.length + cell] = 4;
    stepWave(state, [], 1);
    expect(state.creatures.columns[CreatureColumn.x][slot]).toBe(10 * 1024 + 100 + 43);
    expect(state.creatures.columns[CreatureColumn.y][slot]).toBe(7 * 1024 + 900 + 43);
  });

  it('на волне враг без генов маршрута после поворота идёт по оси сосуда столбца 20, а не у кромки', () => {
    // Дикий тип северного входа: ряд 2 на восток, поворот на юг в (20, 2), столбец 20 до ядра. Ряд
    // 2 он проходит по оси (y = 2 × 1024 + 512: вход — центр клетки, ход ортогональный), а после
    // поворота x стягивается к оси столбца 20. До D310 тело шло у западной кромки: x = 20 × 1024
    // плюс остаток хода, на котором оно пересекло границу клетки.
    const wild = wildTypeGenome(content);
    const state = startWave(
      content,
      layoutOf([]),
      {
        wave: 1,
        biomassBudget: 400,
        groups: [{ genome: wild, count: 1, spawnIndex: 0, delayTicks: 0 }],
        fallback: false,
      },
      SEED,
    );
    const columns = state.creatures.columns;
    const offAxisInRow2: number[] = [];
    const xInColumn: number[] = [];
    while (state.alive > 0 || state.pendingGroups > 0) {
      stepWave(state, [], 1);
      if (state.alive === 0) break;
      const cell = columns[CreatureColumn.cell][0];
      const cx = cell % W;
      const cy = Math.trunc(cell / W);
      if (cy === 2 && cx < 20 && columns[CreatureColumn.y][0] !== 2 * 1024 + 512) offAxisInRow2.push(cell);
      if (cx === 20 && cy >= 4 && cy <= 6) xInColumn.push(columns[CreatureColumn.x][0]);
    }
    expect(state.leakedCount).toBe(1);
    expect(offAxisInRow2, 'клетки ряда 2, где тело не на оси').toEqual([]);
    // Проверка не пустая: тело прошло клетки (20, 4)–(20, 6), и на каждом тике там оно на оси.
    expect(xInColumn.length).toBeGreaterThan(30);
    expect(
      xInColumn.every((x) => x === AXIS_20),
      `x в столбце 20: ${xInColumn.join(', ')}`,
    ).toBe(true);
  });
});
