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
import { makeGrid } from '../src/grid/grid';
import type { Layout, TargetPriority, TowerInstance } from '../src/sim/layout';
import type { SimState } from '../src/sim/state';
import {
  CREATURE_COLUMN_COUNT,
  CreatureColumn,
  CreatureState,
  TowerColumn,
  allocSlot,
  freeSlot,
  startWave,
} from '../src/sim/state';
import {
  aoeTargets,
  applyDamage,
  applyPeriodic,
  dpsEffective,
  hitTicksEff,
  priorityKey,
  selectTarget,
  slowPermilleAt,
} from '../src/sim/towers';
import type { WaveSpec } from '../src/sim/wave-spec';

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

function layoutOf(towers: TowerInstance[]): Layout {
  return { biome: 'biome:bloodstream', towers, barriers: [], zones: [] };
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

    // Оболочка 30 периодику не трогает: `max(1, trunc(4/2)) = 2`.
    expect(afterHit[0] - hp[thick]).toBe(2);
    // Стойкость 0.5 режет: `max(1, trunc(4/2 × 500/1000)) = 1`.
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

  it('колонки горения стоят следом за перечнем §17.5', () => {
    // Заморозка хэша: §17.5 перечисляет шестнадцать колонок существа, горение C4 требует ещё двух,
    // и они дописаны В КОНЕЦ — так индексы первых шестнадцати остались прежними.
    expect(CreatureColumn.burnTicks).toBe(16);
    expect(CreatureColumn.burnDps).toBe(17);
    expect(CREATURE_COLUMN_COUNT).toBe(18);
    // Колонок башни по-прежнему семь: позиция и тип читаются из `Layout.towers[i]` (D177).
    expect(Object.values(TowerColumn)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
