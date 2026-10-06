/**
 * T-0.1.6 · flow-field, `distBase`, целочисленная куча.
 *
 * Все эталонные значения выписаны числами (режим детерминизма §17.2: в тестах ядра `Math.*`
 * запрещён так же, как в исходнике). Цена прямого шага по ткани — 10 (базовая цена таблицы C3),
 * цена диагонали — `trunc(10 × 1448 / 1024) = 14` (§5.3): именно эта пара чисел и держит весь
 * файл, поэтому она стоит здесь литералами, а не пересчитывается на месте.
 *
 * Фикстуры — свои, а не `bloodstream`: поле на прототипной карте проверяется только там, где
 * нужна её ширина (`distBase` считается на всех 384 клетках). Всё остальное — маленькие карты,
 * где расстояние от ядра до каждой названной клетки считается руками в одну строку.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import type { ContentIndex, GeneJson, TowerJson, TuningJson } from '../src/content/index';
import { loadContent } from '../src/content/index';
import type { ClassParams, FlowField } from '../src/flowfield/flowfield';
import {
  INF,
  buildBaseField,
  buildDistBase,
  buildFlowField,
  costK,
  expectedDamage,
  passableFor,
  routelessClass,
} from '../src/flowfield/flowfield';
import { IntMinHeap } from '../src/flowfield/heap';
import { GENE, wildTypeGenome } from '../src/genome/genome';
import { flowFieldClass } from '../src/genome/phenotype';
import { CellType, DIRS8, applyLayout, cutsCorner, makeGrid, neighbor, shift } from '../src/grid/grid';
import type { Layout, TargetPriority, TowerInstance } from '../src/sim/layout';
import { bakeTowerField } from '../src/sim/towers';

/**
 * Данные биомов лежат агрегатом: `data/biomes.json` — объект, ключ которого совпадает с `id`
 * записи. Раскладка задана таблицей «Скелет репозитория» и одинакова для башен и генов (день 2):
 * `apps/game` грузит контент через `fetch` и каталог перечислить не может, поэтому файлов
 * фиксированное число, а не по файлу на сущность.
 */
const bloodstreamJson: BiomeJson = biomesJson['biome:bloodstream'];

/**
 * Открытая камера с ядром 2×2 в углу (2, 2)–(3, 3). Нужна ровно для одного: вокруг ядра есть и
 * ортогональные соседи, и клетки, до которых можно дойти только по диагонали, — то есть цена
 * диагонали видна в поле, а не выводится из кода.
 *
 * Размеры 16×12 — нижняя граница `biome.schema.json`, как и у фикстур T-0.1.5.
 */
const OPEN_JSON: BiomeJson = {
  id: 'biome:test_open',
  width: 16,
  height: 12,
  map: [
    '################',
    '#..............#',
    '#.CC...........#',
    '#.CC...........#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#.............S#',
    '################',
  ],
  spawns: [{ x: 14, y: 10 }],
  core: { x: 2, y: 2 },
  routeTagRules: [],
  waveCapTicks: 2400,
  lockedGenes: [],
  landmarks: [],
};

/**
 * Коридор с единственной перемычкой (3, 1) — та же фикстура, на которой T-0.1.5 проверяет
 * `canPlace`. Здесь она проверяет обратное: что делает поле, когда перемычка уже перекрыта.
 * Обхода у коридора нет — диагонали через (3, 2) режут угол, потому что (2, 2) и (4, 2) стенки.
 *
 * Расстояния от ядра (5, 1) по базовым ценам: (4,1) = 10, (3,1) = 20, (2,1) = 30, (1,1) = 40,
 * (3,2) = 30, (1,2) = 50.
 */
const CORRIDOR_JSON: BiomeJson = {
  id: 'biome:test_corridor',
  width: 16,
  height: 12,
  map: [
    '################',
    '#S.+.CC#########',
    '#+#.#CC#########',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
  ],
  spawns: [{ x: 1, y: 1 }],
  core: { x: 5, y: 1 },
  routeTagRules: [],
  waveCapTicks: 2400,
  lockedGenes: [],
  landmarks: [],
};

/** Ширина обеих фикстур — множитель `y × width + x`. */
const W = 16;

/**
 * Контент целиком: с T-0.2.4 цена клетки читает башни (`slow_penalty`, `fear_penalty`), а
 * `expectedDamage` — их данные и геном класса.
 */
const content: ContentIndex = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

/**
 * Порог D309 из контента: строму проходит класс с |`path_preference`| не меньше этого числа
 * (`tuning.movement.stromaPathPreferencePermille`). В тестах он читается из данных, а не пишется
 * литералом: проверяется норма «порог из одного места», и литерал здесь проверял бы сам себя.
 */
const STROMA = content.tuning.movement.stromaPathPreferencePermille;

/**
 * Класс без единого включённого гена: у него нулевые `tower_fear` и `path_preference`, поэтому три
 * слагаемых T-0.2.4 из пяти для него тождественно нулевые, и на расстановке без источников
 * замедления его поле совпадает с полем дня 1.
 */
const WILD: ClassParams = {
  burrowPermille: 0,
  resistSignalPermille: 0,
  towerFearPermille: 0,
  pathPreferencePermille: 0,
  stromaPathPreferencePermille: STROMA,
  genome: wildTypeGenome(content),
  speedUnitsPerTick: 61,
};

/** Тот же класс, но норный: `barrier` проходим и стоит 30 (C3). */
const BURROWER: ClassParams = { ...WILD, burrowPermille: 1 };

/**
 * Класс с геном маршрута (D309): строму `buildable` проходит только класс с |`path_preference`| не
 * меньше порога или положительным `tower_fear`. Значение — ровно порог, то есть наименьшее, которое
 * строму открывает. На фикстурах без правил тегов (`OPEN`, `CORRIDOR`) все теги нулевые и
 * `route_penalty` не начисляется: цены клеток у этого класса те же, что у дикого типа, — меняется
 * только проходимость. На `bloodstream` теги 1 и 2 есть, и там этот класс ещё и платит штраф маршрута.
 */
const ROUTED: ClassParams = { ...WILD, pathPreferencePermille: STROMA };

/** Поле под размер сетки. Форма — из §5.3: `dist: Int32Array`, `dir: Int8Array`. */
function emptyField(size: number): FlowField {
  return { dist: new Int32Array(size), dir: new Int8Array(size) };
}

describe('T-0.1.6 · flow-field, distBase и целочисленная куча', () => {
  it('куча отдаёт меньшую цену первой, при равной цене — меньший индекс', () => {
    // Тай-брейк здесь не украшение: §5.3 требует его прямо, иначе два прогона одного сида дают
    // разные `dir` на клетках с равной ценой — то есть разный хэш волны.
    const heap = new IntMinHeap();
    for (const [d, i] of [
      [5, 3],
      [5, 1],
      [3, 9],
      [5, 2],
      [0, 7],
      [3, 2],
    ])
      heap.push(d, i);

    expect(heap.size).toBe(6);

    const order: number[][] = [];
    while (heap.size > 0) {
      const [d, i] = heap.pop();
      order.push([d, i]);
    }

    expect(order).toEqual([
      [0, 7],
      [3, 2],
      [3, 9],
      [5, 1],
      [5, 2],
      [5, 3],
    ]);
    expect(heap.size).toBe(0);
  });

  it('куча растит ёмкость и остаётся отсортированной', () => {
    // Дейкстра с ленивым удалением кладёт клетку столько раз, сколько её улучшили: ёмкость кучи
    // не ограничена числом клеток, и рост обязан сохранять порядок.
    //
    // Ёмкость взята маленькой намеренно. С ёмкостью по умолчанию (512) сотня элементов роста не
    // вызывает вовсе, и тест с таким именем остаётся зелёным на любой сломанной `grow` — включая
    // ту, что теряет содержимое при удвоении. Здесь удвоений шесть: 4 → 8 → 16 → 32 → 64 → 128 →
    // 256, и через каждое проезжают все 200 элементов.
    const heap = new IntMinHeap(4);

    // Цены идут вниз парами: каждый следующий `push` всплывает до корня — худший случай для
    // всплытия. Индексы начинаются с 1000, чтобы обнулённый после плохого роста массив не совпал
    // с ожиданием случайно: настоящих клеток с индексом 0 в этом тесте нет.
    for (let n = 199; n >= 0; n--) heap.push(n >> 1, 1000 + n);

    expect(heap.size).toBe(200);

    const drained: [number, number][] = [];
    while (heap.size > 0) drained.push(heap.pop());

    // Каждая цена встречается дважды, и внутри пары первым идёт меньший индекс: рост обязан
    // сохранить не только элементы, но и тай-брейк §5.3.
    expect(drained.length).toBe(200);
    for (let d = 0; d < 100; d++) {
      expect(drained[2 * d]).toEqual([d, 1000 + 2 * d]);
      expect(drained[2 * d + 1]).toEqual([d, 1001 + 2 * d]);
    }
    expect(heap.size).toBe(0);
  });

  it('начальная ёмкость кучи — подсказка, а не потолок', () => {
    // `buildFlowField` создаёт кучу без аргумента (§5.3 дословно), поэтому путь роста от ёмкости
    // по умолчанию проверяется отдельно: 600 элементов переполняют начальные 512.
    const heap = new IntMinHeap();
    for (let i = 0; i < 600; i++) heap.push(599 - i, i);

    expect(heap.size).toBe(600);

    for (let i = 0; i < 600; i++) {
      const [d, cell] = heap.pop();
      expect(d).toBe(i);
      expect(cell).toBe(599 - i);
    }
    expect(heap.size).toBe(0);
  });

  it('куча с нулевой ёмкостью не создаётся', () => {
    // Удвоение нуля — ноль, а запись за границу `Int32Array` не бросает, а молча пропадает: куча
    // нулевой ёмкости приняла бы `push` и потеряла бы элемент. В поле это выглядело бы как
    // недостижимая клетка, то есть как ошибка карты, а не кучи, — поэтому ёмкость проверяется
    // в конструкторе, на строке вызывающего.
    expect(() => new IntMinHeap(0)).toThrow();
    expect(() => new IntMinHeap(-1)).toThrow();

    // Единица законна: с неё рост и начинается, удваиваясь в 2, 4, 8.
    const heap = new IntMinHeap(1);
    heap.push(7, 3);
    heap.push(2, 9);
    heap.push(7, 1);
    expect(heap.size).toBe(3);
    expect(heap.pop()).toEqual([2, 9]);
    expect(heap.pop()).toEqual([7, 1]);
    expect(heap.pop()).toEqual([7, 3]);
  });

  it('пустая куча не отдаёт элемент', () => {
    const heap = new IntMinHeap();
    expect(() => heap.pop()).toThrow();

    heap.push(1, 1);
    heap.pop();
    expect(() => heap.pop()).toThrow();
  });

  it('поле строится от ядра: ядро — ноль, стенка — INF и dir = −1', () => {
    const grid = makeGrid(loadBiome(OPEN_JSON));
    const out = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, out);

    // Ядро 2×2 в (2, 2): индексы 2×16+2, 2×16+3, 3×16+2, 3×16+3.
    for (const c of [34, 35, 50, 51]) {
      expect(out.dist[c]).toBe(0);
      // D102: `dir = −1` — «стоит на месте». Для клетки ядра это и есть конец пути: существо,
      // вошедшее в ядро, утекает, и следующего шага у него нет.
      expect(out.dir[c]).toBe(-1);
    }

    // Стенка недостижима: цена ∞ по таблице C3.
    expect(out.dist[0]).toBe(INF);
    expect(out.dir[0]).toBe(-1);
    expect(out.dist[11 * W + 15]).toBe(INF);

    // Вход (14, 10) достижим, и у него есть направление на следующую клетку.
    expect(out.dist[10 * W + 14]).toBeLessThan(INF);
    expect(out.dir[10 * W + 14]).toBeGreaterThanOrEqual(0);
  });

  it('диагональ дороже прямой', () => {
    const grid = makeGrid(loadBiome(OPEN_JSON));
    const out = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, out);

    // (3, 1) — ортогональный сосед клетки ядра (3, 2): один прямой шаг по ткани, цена 10.
    expect(out.dist[1 * W + 3]).toBe(10);
    // (4, 2) — ортогональный сосед клетки ядра (3, 2) с другой стороны: та же цена 10.
    expect(out.dist[2 * W + 4]).toBe(10);
    // (4, 1) — только диагональный сосед ядра: trunc(10 × 1448 / 1024) = 14 (§5.3).
    expect(out.dist[1 * W + 4]).toBe(14);

    // Диагональ дороже одного прямого шага и дешевле двух: 10 < 14 < 20. Без множителя 1448/1024
    // она стоила бы 10 и поле поехало бы по диагоналям; с множителем 2048/1024 — 20, и диагональ
    // не выбиралась бы никогда.
    expect(out.dist[1 * W + 4]).toBeGreaterThan(out.dist[1 * W + 3]);
    expect(out.dist[1 * W + 4]).toBeLessThan(out.dist[1 * W + 3] + 10);

    // (5, 1) — два шага: прямой плюс диагональ в любом порядке, 24. Проверка, что диагональ
    // складывается с прямым шагом, а не заменяет его.
    expect(out.dist[1 * W + 5]).toBe(24);

    // `dir` смотрит НА ядро, а не от него: §5.3 пишет в клетку `OPPOSITE[o]`.
    // (4, 2) → запад (индекс 2), (3, 1) → юг (индекс 1), (4, 1) → юго-запад (индекс 5).
    expect(out.dir[2 * W + 4]).toBe(2);
    expect(out.dir[1 * W + 3]).toBe(1);
    expect(out.dir[1 * W + 4]).toBe(5);
  });

  it('перекрытая перемычка делает клетки недостижимыми', () => {
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));
    const out = emptyField(grid.cells.length);
    const bridge = 1 * W + 3;
    const spawn = 1 * W + 1;

    // Перемычка — строма `buildable`, а по строме ходит только класс с геном маршрута (D309): дикий
    // тип до входа не дошёл бы и через пустую перемычку, и проверка перекрытия ничего бы не
    // различала. Поэтому здесь класс, которому строма открыта.
    //
    // Контроль: пока перемычка пуста, вход достижим, и расстояния — базовые цены C3 по 10 за шаг.
    buildFlowField(grid, ROUTED, out);
    expect(out.dist[1 * W + 4]).toBe(10);
    expect(out.dist[bridge]).toBe(20);
    expect(out.dist[1 * W + 2]).toBe(30);
    expect(out.dist[spawn]).toBe(40);
    expect(out.dist[2 * W + 3]).toBe(30);
    expect(out.dist[2 * W + 1]).toBe(50);
    expect(out.dir[spawn]).toBeGreaterThanOrEqual(0);

    // Постройка на перемычке: обхода нет, диагонали через (3, 2) режут угол.
    grid.cells[bridge] = CellType.tower;
    buildFlowField(grid, ROUTED, out);

    // D102: недостижимая клетка получает INF и `dir = −1` — существо на ней стоит на месте.
    for (const i of [bridge, spawn, 1 * W + 2, 2 * W + 3, 2 * W + 1]) {
      expect(out.dist[i]).toBe(INF);
      expect(out.dir[i]).toBe(-1);
    }

    // Ближняя к ядру половина коридора не пострадала: поле пересчитано целиком, а не испорчено.
    expect(out.dist[1 * W + 4]).toBe(10);
    expect(out.dist[1 * W + 5]).toBe(0);
  });

  it('барьер проходим только для класса с burrow и стоит 30', () => {
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));
    const bridge = 1 * W + 3;
    const spawn = 1 * W + 1;
    grid.cells[bridge] = CellType.barrier;

    // C3: `barrier` не проходим, исключение — класс с `burrow > 0`.
    expect(passableFor(grid, bridge, WILD)).toBe(false);
    expect(passableFor(grid, bridge, BURROWER)).toBe(true);
    // Всё остальное от класса не зависит: стенка и башня не проходимы никогда, ткань — всегда.
    grid.cells[2 * W + 1] = CellType.tower;
    for (const k of [WILD, BURROWER]) {
      expect(passableFor(grid, 0, k)).toBe(false);
      expect(passableFor(grid, 2 * W + 1, k)).toBe(false);
      expect(passableFor(grid, 1 * W + 4, k)).toBe(true);
      expect(passableFor(grid, -1, k)).toBe(false);
    }
    grid.cells[2 * W + 1] = CellType.buildable;

    // Цена барьера для норного класса — 30, то есть три обычных шага (C3).
    expect(costK(grid, bridge, BURROWER)).toBe(30);
    expect(costK(grid, bridge, WILD)).toBe(INF);

    const wild = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, wild);
    expect(wild.dist[spawn]).toBe(INF);
    expect(wild.dir[spawn]).toBe(-1);

    // Норный класс проходит: 10 до (4,1), плюс 30 за барьер, дальше по 10 за клетку.
    const burrower = emptyField(grid.cells.length);
    buildFlowField(grid, BURROWER, burrower);
    expect(burrower.dist[1 * W + 4]).toBe(10);
    expect(burrower.dist[bridge]).toBe(40);
    expect(burrower.dist[1 * W + 2]).toBe(50);
    expect(burrower.dist[spawn]).toBe(60);
    expect(burrower.dist[2 * W + 3]).toBe(50);
    // Карман (1, 2) — строма `buildable`, а `burrow` открывает барьер, но не строму (D309): у
    // норного класса без гена маршрута карман недостижим, у норного с геном — 70, как до D309.
    expect(burrower.dist[2 * W + 1]).toBe(INF);
    const routedBurrower = emptyField(grid.cells.length);
    buildFlowField(grid, { ...BURROWER, pathPreferencePermille: STROMA }, routedBurrower);
    expect(routedBurrower.dist[spawn]).toBe(60);
    expect(routedBurrower.dist[2 * W + 1]).toBe(70);
  });

  it('угол по барьеру срезается только норным классом', () => {
    // Запрет срезания углов §5.2 написан на `walkable`, а §5.3 зовёт `cutsCorner(grid, i, o, k)` с
    // классом. Правило «`barrier` проходим только при `burrow` > 0» живёт в двух местах —
    // `passableFor` здесь и проверка угла в `grid.ts`, — и эта проверка держит их вместе.
    const grid = makeGrid(loadBiome(OPEN_JSON));
    const from = 2 * W + 3; // клетка ядра (3, 2)
    const diagonal = 7; // DIRS8[7] = (1, −1), то есть шаг на (4, 1)
    grid.cells[2 * W + 4] = CellType.barrier; // угол (4, 2)

    expect(passableFor(grid, 2 * W + 4, WILD)).toBe(false);
    expect(passableFor(grid, 2 * W + 4, BURROWER)).toBe(true);

    // Без класса — правило §5.2 дословно: барьер углом не считается проходимым.
    expect(cutsCorner(grid, from, diagonal)).toBe(true);
    expect(cutsCorner(grid, from, diagonal, WILD)).toBe(true);
    expect(cutsCorner(grid, from, diagonal, BURROWER)).toBe(false);
  });

  it('costK на дне 1 — базовая цена клетки из таблицы C3', () => {
    const grid = makeGrid(loadBiome(bloodstreamJson));
    const bw = 24;

    // Ткань, строимая ткань и вход — по 10; ядро — 0; стенка и башня — ∞ (C3).
    expect(costK(grid, 2 * bw + 5, WILD)).toBe(10); // ткань ряда 2
    expect(costK(grid, 1 * bw + 5, WILD)).toBe(10); // строимая ткань ряда 1
    expect(costK(grid, 2 * bw + 0, WILD)).toBe(10); // вход (0, 2)
    expect(costK(grid, 7 * bw + 21, WILD)).toBe(0); // клетка ядра (21, 7)
    expect(costK(grid, 0, WILD)).toBe(INF); // стенка

    grid.cells[1 * bw + 5] = CellType.tower;
    expect(costK(grid, 1 * bw + 5, WILD)).toBe(INF);
  });

  it('два прогона одного поля дают одинаковые dist и dir', () => {
    const grid = makeGrid(loadBiome(bloodstreamJson));
    const first = emptyField(grid.cells.length);
    const second = emptyField(grid.cells.length);

    buildFlowField(grid, WILD, first);
    buildFlowField(grid, WILD, second);

    expect(Array.from(second.dist)).toEqual(Array.from(first.dist));
    expect(Array.from(second.dir)).toEqual(Array.from(first.dir));

    // Поле пишется целиком: повторный вызов в тот же буфер не оставляет хвостов прошлого прогона.
    const reused = emptyField(grid.cells.length);
    buildFlowField(makeGrid(loadBiome(CORRIDOR_JSON)), WILD, reused);
    buildFlowField(grid, WILD, reused);
    expect(Array.from(reused.dist)).toEqual(Array.from(first.dist));
    expect(Array.from(reused.dir)).toEqual(Array.from(first.dir));
  });

  it('distBase считается по базовым ценам и башен не видит', () => {
    // D77: одно поле на биом, строится при загрузке, цены только `base(cell)`.
    const biome = loadBiome(CORRIDOR_JSON);
    const distBase = buildDistBase(biome);

    expect(distBase.length).toBe(16 * 12);
    expect(distBase[1 * W + 5]).toBe(0); // клетка ядра
    expect(distBase[1 * W + 3]).toBe(20); // перемычка
    expect(distBase[1 * W + 1]).toBe(40); // вход
    expect(distBase[2 * W + 3]).toBe(30);
    expect(distBase[0]).toBe(INF); // стенка

    // Башня на перемычке рвёт поле класса, а `distBase` остаётся прежним: он строится по данным
    // биома и расстановки не знает. Без этого приоритет `first` менялся бы от каждой постройки.
    const blocked = makeGrid(biome);
    blocked.cells[1 * W + 3] = CellType.tower;
    const out = emptyField(blocked.cells.length);
    buildFlowField(blocked, ROUTED, out);

    expect(out.dist[1 * W + 1]).toBe(INF);
    expect(buildDistBase(biome)[1 * W + 1]).toBe(40);
    expect(Array.from(buildDistBase(biome))).toEqual(Array.from(distBase));

    // На прототипной карте поле покрывает все 384 клетки, и оба входа §24.3 достижимы.
    const bloodstream = buildDistBase(loadBiome(bloodstreamJson));
    expect(bloodstream.length).toBe(384);
    expect(bloodstream[7 * 24 + 21]).toBe(0);
    expect(bloodstream[2 * 24 + 0]).toBeLessThan(INF);
    expect(bloodstream[13 * 24 + 0]).toBeLessThan(INF);
  });
});

/**
 * T-0.2.4 · четыре слагаемых `cost_k` сверх базовой цены (C3, §5.3).
 *
 * Пятое, `edema_penalty`, появляется только после раннего доступа (D24) и здесь не проверяется —
 * зон в фазе 0 нет вовсе.
 *
 * Все эталоны — числа из документов, а не пересчёт: `slow_penalty` тучной клетки при нулевой
 * стойкости — `trunc(10 × 350 × 1000 / 1_000_000) = 3`; `expectedDamage` макрофага для дикого типа
 * — 16, и при `tower_fear = 1000` клетка дорожает на 4 (проверка §5.3 дословно); непредпочитаемый
 * маршрут при `|path_preference| = 1000` — на 6.
 */
describe('T-0.2.4 · полные слагаемые cost_k', () => {
  const biome = loadBiome(bloodstreamJson);
  /** Ширина прототипной карты — множитель `y × width + x`. */
  const BW = 24;

  function at(x: number, y: number): number {
    return y * BW + x;
  }

  function towerAt(id: number, type: string, x: number, y: number, priority?: TargetPriority): TowerInstance {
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

  /** Сетка дня 1: расстановка наложена на клетки, но поля замедления и страха не запечены. */
  function plainGrid(layout: Layout): ReturnType<typeof makeGrid> {
    const grid = makeGrid(biome);
    applyLayout(grid, layout);
    return grid;
  }

  /** Сетка старта волны: та же расстановка плюс запечённое покрытие башнями (C3, §5.3). */
  function bakedGrid(layout: Layout): ReturnType<typeof makeGrid> {
    const grid = plainGrid(layout);
    bakeTowerField(grid, layout, content);
    return grid;
  }

  /** Класс дикого типа с одним включённым геном — вход `fear_penalty` и `route_penalty`. */
  function classWith(gene: number, value: number): ClassParams {
    const genome = wildTypeGenome(content);
    genome[gene] = value;
    return {
      burrowPermille: 0,
      resistSignalPermille: genome[GENE.resist_signal],
      towerFearPermille: genome[GENE.tower_fear],
      pathPreferencePermille: genome[GENE.path_preference],
      stromaPathPreferencePermille: STROMA,
      genome,
      speedUnitsPerTick: 61,
    };
  }

  it('клетка под башней дороже пустой', () => {
    // Поле замедления: тучная клетка (10, 1) накрывает (10, 2), и при нулевой `resist_signal`
    // клетка дорожает на 3 (D181 — по сильнейшему источнику, а не по сумме).
    const slowed = bakedGrid(layoutOf([towerAt(0, 'tower:mast_cell', 10, 1)]));
    expect(costK(slowed, at(10, 2), WILD)).toBe(13);
    expect(costK(slowed, at(16, 2), WILD)).toBe(10);

    // Страх: макрофаг (2, 1) накрывает (2, 2), `expectedDamage` для дикого типа — 16, и при
    // `tower_fear = 1000` клетка дорожает ровно на 4 (§5.3, C3).
    const feared = classWith(GENE.tower_fear, 1000);
    const guarded = bakedGrid(layoutOf([towerAt(0, 'tower:macrophage', 2, 1)]));
    expect(expectedDamage(guarded, at(2, 2), feared)).toBe(16);
    expect(costK(guarded, at(2, 2), feared)).toBe(14);
    expect(costK(guarded, at(16, 2), feared)).toBe(10);

    // Включённые слагаемые действительно меняют поле: на расстановке с тучной клеткой поле,
    // запечённое по C3, отличается от поля дня 1 на той же сетке.
    const slowLayout = layoutOf([towerAt(0, 'tower:mast_cell', 10, 1)]);
    const dayOne = emptyField(384);
    const baked = emptyField(384);
    buildFlowField(plainGrid(slowLayout), WILD, dayOne);
    buildFlowField(bakedGrid(slowLayout), WILD, baked);
    expect(Array.from(baked.dist)).not.toEqual(Array.from(dayOne.dist));

    // И обратное: класс с нулевым `path_preference` и нулевым `tower_fear` на расстановке без
    // источников замедления даёт поле дня 1 без изменений — ни `dist`, ни `dir`.
    const dryLayout = layoutOf([towerAt(0, 'tower:macrophage', 2, 1)]);
    const before = emptyField(384);
    const after = emptyField(384);
    buildFlowField(plainGrid(dryLayout), WILD, before);
    buildFlowField(bakedGrid(dryLayout), WILD, after);
    expect(Array.from(after.dist)).toEqual(Array.from(before.dist));
    expect(Array.from(after.dir)).toEqual(Array.from(before.dir));
  });

  it('стойкость к замедлению режет slow_penalty', () => {
    // C5, ген 11: «`slow_penalty` ×(1−v)». При максимальной стойкости 0.8 штраф
    // `trunc(10 × 350 × 200 / 1_000_000)` обнуляется, и клетка снова стоит 10.
    const grid = bakedGrid(layoutOf([towerAt(0, 'tower:mast_cell', 10, 1)]));
    const tough = classWith(GENE.resist_signal, 800);
    const half = classWith(GENE.resist_signal, 400);

    expect(costK(grid, at(10, 2), tough)).toBe(10);
    expect(costK(grid, at(10, 2), half)).toBe(12); // trunc(10 × 350 × 600 / 1e6) = 2
  });

  it('непредпочитаемый маршрут дорожает на 6 за клетку', () => {
    // C5, ген 6: штраф `6·|v|` на клетках с тегом противоположного маршрута — `v > 0` наказывает
    // тег 1 («север/A»), `v < 0` — тег 2 («юг/B»); теги 0 и 3 без штрафа.
    const grid = bakedGrid(layoutOf([]));
    const north = classWith(GENE.path_preference, 1000);
    const south = classWith(GENE.path_preference, -1000);

    expect(costK(grid, at(5, 2), north)).toBe(16); // ряд 2 — тег 1
    expect(costK(grid, at(5, 13), north)).toBe(10); // ряд 13 — тег 2, не наказывается
    expect(costK(grid, at(5, 7), north)).toBe(10); // ряд 7 — тег 3, без штрафа

    expect(costK(grid, at(5, 13), south)).toBe(16);
    expect(costK(grid, at(5, 2), south)).toBe(10);

    // Половина силы гена — половина штрафа: `trunc(6 × 500 / 1000) = 3`.
    expect(costK(grid, at(5, 2), classWith(GENE.path_preference, 500))).toBe(13);
  });

  it('expectedDamage суммирует башни, накрывающие клетку, и нулевой у поля без урона', () => {
    // §5.3: Σ по башням, покрывающим клетку, `dpsEffective × crossTicks / 20`; для дикого типа
    // `crossTicks = trunc(1024 / 61) = 16`, поэтому макрофаг даёт 16, а два макрофага — 32.
    const feared = classWith(GENE.tower_fear, 1000);
    const one = bakedGrid(layoutOf([towerAt(0, 'tower:macrophage', 2, 1)]));
    const two = bakedGrid(layoutOf([towerAt(0, 'tower:macrophage', 2, 1), towerAt(1, 'tower:macrophage', 3, 1)]));

    expect(expectedDamage(one, at(2, 2), feared)).toBe(16);
    expect(expectedDamage(two, at(2, 2), feared)).toBe(32);

    // Тучная клетка урона не наносит вовсе (D182), поэтому страха не добавляет: цена клетки под её
    // полем растёт только замедлением.
    const mast = bakedGrid(layoutOf([towerAt(0, 'tower:mast_cell', 10, 1)]));
    expect(expectedDamage(mast, at(10, 2), feared)).toBe(0);
    expect(costK(mast, at(10, 2), feared)).toBe(13);

    // Сетка без запекания башен не видит: `distBase` строится именно по такой (D77).
    expect(expectedDamage(plainGrid(layoutOf([towerAt(0, 'tower:macrophage', 2, 1)])), at(2, 2), feared)).toBe(0);
  });
});

/**
 * D309 · строму проходит только класс с генами маршрута.
 *
 * Решение владельца: строимую ткань (`buildable`, на поле «Препарата» — строма) проходит только
 * класс с |`path_preference`| ≥ порога `tuning.movement.stromaPathPreferencePermille` (любой знак) или
 * положительным `tower_fear`; остальные, и дикий тип, идут по `tissue` (сосуд), входу и ядру — ровно
 * по сосудам. Правило живёт в проходимости класса (`passableFor`) и в правиле углов (`cutsCorner` с
 * классом), порог оба берут из класса (`ClassParams.stromaPathPreferencePermille`); цены клеток C3
 * не меняются.
 *
 * Эталон пути выписан руками по карте `bloodstream`: сосуд северного входа — ряд 2, у столбца 20 он
 * поворачивает на юг и спускается к клетке ядра (21, 7); южный — зеркально по ряду 13 к (21, 8). По
 * 10 за прямой шаг: (20, 7) — 10, (20, 2) — 60, вход (0, 2) — 60 + 20 × 10 = 260. Диагоналей на пути
 * нет ни одной: на обоих поворотах угол занят стромой, и правило углов их закрывает.
 */
describe('D309 · строму проходит только класс с генами маршрута', () => {
  const biome = loadBiome(bloodstreamJson);
  /** Ширина прототипной карты — множитель `y × width + x`. */
  const BW = 24;

  function at(x: number, y: number): number {
    return y * BW + x;
  }

  /** Класс с положительным `tower_fear`: без башен `expectedDamage` нулевой, цены те же. */
  const FEARFUL: ClassParams = { ...WILD, towerFearPermille: 1 };

  /** Путь по полю от клетки до первой клетки ядра включительно; обрывается на `dir = −1`. */
  function walk(grid: ReturnType<typeof makeGrid>, field: FlowField, from: number): number[] {
    const path = [from];
    let i = from;
    for (let guard = 0; guard < grid.cells.length && grid.cells[i] !== CellType.core_organ; guard++) {
      const d = field.dir[i];
      if (d < 0) break;
      i = neighbor(grid, i, d);
      path.push(i);
    }
    return path;
  }

  /** Сосуд от входа ряда `row` до поворота в столбце 20 и по столбцу к клетке ядра (21, `coreRow`). */
  function vesselPath(row: number, coreRow: number): number[] {
    const path: number[] = [];
    for (let x = 0; x <= 20; x++) path.push(at(x, row));
    const step = coreRow > row ? 1 : -1;
    for (let y = row + step; y !== coreRow + step; y += step) path.push(at(20, y));
    path.push(at(21, coreRow));
    return path;
  }

  it('класс без генов маршрута идёт от обоих входов к ядру ровно по сосудам', () => {
    const grid = makeGrid(biome);
    const out = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, out);

    // Строма закрыта целиком: ни одной клетки `buildable` в поле класса нет.
    let stroma = 0;
    for (let i = 0; i < grid.cells.length; i++) {
      if (grid.cells[i] !== CellType.buildable) continue;
      stroma++;
      expect(passableFor(grid, i, WILD), `строма ${String(i)}`).toBe(false);
      expect(out.dist[i], `строма ${String(i)}`).toBe(INF);
      expect(out.dir[i], `строма ${String(i)}`).toBe(-1);
    }
    expect(stroma).toBeGreaterThan(0);

    // Путь от каждого входа — сосуд клетка в клетку, без срезанного угла на поворотах.
    expect(walk(grid, out, at(0, 2))).toEqual(vesselPath(2, 7));
    expect(walk(grid, out, at(0, 13))).toEqual(vesselPath(13, 8));
    expect(out.dist[at(0, 2)]).toBe(260);
    expect(out.dist[at(0, 13)]).toBe(260);
    for (const i of [...walk(grid, out, at(0, 2)), ...walk(grid, out, at(0, 13))]) {
      expect([CellType.tissue, CellType.spawn_vessel, CellType.core_organ]).toContain(grid.cells[i]);
    }

    // Дикий тип из данных — тот же класс: `path_preference` и `tower_fear` у него нулевые (C5).
    const real = emptyField(grid.cells.length);
    buildFlowField(grid, flowFieldClass(content, wildTypeGenome(content)), real);
    expect(Array.from(real.dir)).toEqual(Array.from(out.dir));
  });

  it('|path_preference| от порога открывает строму — любого знака, ниже порога — нет', () => {
    const grid = makeGrid(biome);
    const vessel = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, vessel);

    // Ниже порога строма закрыта при любом знаке: поле — поле сосудов клетка в клетку.
    for (const v of [1, -1, 300, STROMA - 1, -(STROMA - 1)]) {
      const k: ClassParams = { ...WILD, pathPreferencePermille: v };
      expect(passableFor(grid, at(5, 7), k), `v = ${String(v)}`).toBe(false);
      const out = emptyField(grid.cells.length);
      buildFlowField(grid, k, out);
      for (const spawn of [at(0, 2), at(0, 13)]) {
        expect(
          walk(grid, out, spawn).every((i) => grid.cells[i] !== CellType.buildable),
          `v = ${String(v)}`,
        ).toBe(true);
      }
    }

    for (const v of [STROMA, -STROMA, 1000, -1000]) {
      const k: ClassParams = { ...WILD, pathPreferencePermille: v };
      const out = emptyField(grid.cells.length);
      buildFlowField(grid, k, out);

      // Каждая клетка стромы пустой карты достижима и имеет направление.
      for (let i = 0; i < grid.cells.length; i++) {
        if (grid.cells[i] !== CellType.buildable) continue;
        expect(passableFor(grid, i, k), `v = ${String(v)}, строма ${String(i)}`).toBe(true);
        expect(out.dist[i], `v = ${String(v)}, строма ${String(i)}`).toBeLessThan(INF);
      }
      // И путь от входа срезает через строму: поле класса с геном маршрута — не поле сосудов.
      for (const spawn of [at(0, 2), at(0, 13)]) {
        const path = walk(grid, out, spawn);
        expect(grid.cells[path[path.length - 1]]).toBe(CellType.core_organ);
        expect(path.some((i) => grid.cells[i] === CellType.buildable)).toBe(true);
      }
    }

    // Класс, которому строма открыта без единого штрафа (`tower_fear` > 0 без башен), доходит от
    // входа короче сосуда: разницу в расстоянии даёт одна проходимость.
    const open = emptyField(grid.cells.length);
    buildFlowField(grid, FEARFUL, open);
    expect(open.dist[at(0, 2)]).toBeLessThan(vessel.dist[at(0, 2)]);
  });

  it('порог стромы класс берёт из своих параметров, а не из литерала', () => {
    // Порог 0 открывает строму каждому классу, включая дикий тип (как до D309); порог 1000 — только
    // гену на пределе. Обе проходимости — клетки и угла — читают его из одного поля класса.
    const grid = makeGrid(biome);
    const everyone: ClassParams = { ...WILD, stromaPathPreferencePermille: 0 };
    expect(passableFor(grid, at(5, 7), everyone)).toBe(true);
    const ceiling: ClassParams = { ...WILD, stromaPathPreferencePermille: 1000 };
    expect(passableFor(grid, at(5, 7), { ...ceiling, pathPreferencePermille: 999 })).toBe(false);
    expect(passableFor(grid, at(5, 7), { ...ceiling, pathPreferencePermille: -1000 })).toBe(true);

    // Класс из генома собирает порог из контента: `flowFieldClass` — единственный, кто его туда кладёт.
    const g = wildTypeGenome(content);
    expect(flowFieldClass(content, g).stromaPathPreferencePermille).toBe(STROMA);
    g[GENE.path_preference] = STROMA - 1;
    expect(passableFor(grid, at(5, 7), flowFieldClass(content, g))).toBe(false);
    g[GENE.path_preference] = -STROMA;
    expect(passableFor(grid, at(5, 7), flowFieldClass(content, g))).toBe(true);
  });

  it('положительный tower_fear открывает строму, подпороговый — нет (правило 9)', () => {
    const grid = makeGrid(biome);
    const out = emptyField(grid.cells.length);
    buildFlowField(grid, FEARFUL, out);
    expect(passableFor(grid, at(5, 7), FEARFUL)).toBe(true);
    expect(out.dist[at(5, 7)]).toBeLessThan(INF);
    expect(walk(grid, out, at(0, 2)).some((i) => grid.cells[i] === CellType.buildable)).toBe(true);

    // `tower_fear` ниже порога 0,1 считается нулём (C5, правило 9, D226): такой класс строму не
    // проходит, на пороге — проходит. Класс собран из генома тем же `flowFieldClass`, что у волны.
    const below = wildTypeGenome(content);
    below[GENE.tower_fear] = 99;
    const onThreshold = wildTypeGenome(content);
    onThreshold[GENE.tower_fear] = 100;
    expect(passableFor(grid, at(5, 7), flowFieldClass(content, below))).toBe(false);
    expect(passableFor(grid, at(5, 7), flowFieldClass(content, onThreshold))).toBe(true);
  });

  it('угол стромы не срезает класс без генов маршрута', () => {
    // Та же сцена, что у барьера выше: из клетки ядра (3, 2) на северо-восток в (4, 1), угол (4, 2).
    const grid = makeGrid(loadBiome(OPEN_JSON));
    const from = 2 * W + 3;
    const diagonal = 7; // DIRS8[7] = (1, −1)
    grid.cells[2 * W + 4] = CellType.buildable;

    // Правило §5.2 без класса строму проходимой считает: `canPlace` о классах не знает.
    expect(cutsCorner(grid, from, diagonal)).toBe(false);
    // С классом — та же проходимость, что у `passableFor`.
    expect(cutsCorner(grid, from, diagonal, WILD)).toBe(true);
    expect(cutsCorner(grid, from, diagonal, ROUTED)).toBe(false);
    expect(cutsCorner(grid, from, diagonal, FEARFUL)).toBe(false);

    // В поле это видно расстоянием: диагональ 14 закрыта, остаётся два прямых шага через (3, 1).
    const wild = emptyField(grid.cells.length);
    buildFlowField(grid, WILD, wild);
    expect(wild.dist[1 * W + 4]).toBe(20);
    const routed = emptyField(grid.cells.length);
    buildFlowField(grid, ROUTED, routed);
    expect(routed.dist[1 * W + 4]).toBe(14);
  });

  it('правило углов и passableFor — одна норма для каждого класса', () => {
    // Правило стромы у них общее (`walksStroma` в `grid.ts`), а правило барьера повторено в
    // `cornerPassable` одной строкой (цикл импортов). Держит их вместе эта проверка: на карте со
    // стромой, барьером и башней для каждого класса и каждой диагонали угол закрыт ровно тогда,
    // когда одна из двух ортогональных клеток непроходима.
    //
    // Классы подобраны на границах, где две копии разошлись бы: `path_preference` ровно на пороге и
    // на единицу ниже — обоих знаков (сравнение `≥` против `>` и модуль против знака), отрицательный
    // `tower_fear` (`> 0` против `≠ 0` — ненормализованный геном фаззинга дня 9) и порог 0.
    const grid = makeGrid(biome);
    grid.cells[at(8, 4)] = CellType.barrier;
    grid.cells[at(16, 4)] = CellType.tower;
    const classes: ClassParams[] = [
      WILD,
      ROUTED,
      { ...WILD, pathPreferencePermille: -STROMA },
      { ...WILD, pathPreferencePermille: STROMA - 1 },
      { ...WILD, pathPreferencePermille: -(STROMA - 1) },
      FEARFUL,
      { ...WILD, towerFearPermille: -1 },
      { ...WILD, stromaPathPreferencePermille: 0 },
      BURROWER,
      { ...BURROWER, pathPreferencePermille: STROMA },
    ];
    for (const k of classes) {
      for (let i = 0; i < grid.cells.length; i++) {
        for (let o = 4; o < 8; o++) {
          const [dx, dy] = DIRS8[o];
          const a = shift(grid, i, dx, 0);
          const b = shift(grid, i, 0, dy);
          const open = passableFor(grid, a, k) && passableFor(grid, b, k);
          expect(cutsCorner(grid, i, o, k)).toBe(!open);
        }
      }
    }
  });

  it('barrier по-прежнему открывает только burrow, а distBase классов не знает', () => {
    const grid = makeGrid(biome);
    const wall = at(8, 4); // северная перемычка
    grid.cells[wall] = CellType.barrier;

    // C3: `barrier` — только для `burrow` > 0; гены маршрута его не открывают.
    expect(passableFor(grid, wall, BURROWER)).toBe(true);
    expect(passableFor(grid, wall, WILD)).toBe(false);
    expect(passableFor(grid, wall, ROUTED)).toBe(false);
    expect(passableFor(grid, wall, FEARFUL)).toBe(false);
    expect(costK(grid, wall, BURROWER)).toBe(30);
    // `burrow` открывает барьер, но не строму: строма — только генам маршрута (D309).
    expect(passableFor(grid, at(5, 7), BURROWER)).toBe(false);
    expect(passableFor(grid, at(5, 7), { ...BURROWER, pathPreferencePermille: STROMA })).toBe(true);

    // Цена стромы не менялась (C3): 10 для любого класса — закрывает её проходимость, а не цена.
    expect(costK(grid, at(5, 7), WILD)).toBe(10);
    expect(costK(grid, at(5, 7), ROUTED)).toBe(10);

    // `distBase` (D77) — одно поле на биом по базовым ценам: строма в нём достижима, иначе у
    // существа с геном маршрута на строме не было бы ни прогресса пути (D76), ни ключа `first`.
    const distBase = buildDistBase(biome);
    expect(distBase[at(5, 7)]).toBeLessThan(INF);
    expect(distBase[at(0, 2)]).toBeLessThan(260);
  });

  it('D309 не сдвинул distBase ни на клетку: оно равно полю класса, которому строма открыта даром', () => {
    // `distBase` строится по проходимости без класса (`walkable`, строма открыта) и базовым ценам.
    // Поле класса, которому строма открыта, а штрафов нет, обязано совпасть с ним поэлементно — и
    // `dist`, и `INF` там, где пути нет. Сравнений «меньше 260» для этого мало: они не заметили бы,
    // что базовое поле пошло, скажем, по правилу углов класса без генов маршрута.
    const distBase = Array.from(buildDistBase(biome));

    // Страх без башен: `expectedDamage` нулевой, `fear_penalty` нулевой, строма открыта.
    const grid = makeGrid(biome);
    const fearful = emptyField(grid.cells.length);
    buildFlowField(grid, FEARFUL, fearful);
    expect(Array.from(fearful.dist)).toEqual(distBase);

    // Класс с геном маршрута на пороге — на той же карте без тегов маршрута: теги дали бы ему
    // `route_penalty`, а он — слагаемое цены, а не проходимости.
    const untagged = makeGrid({ ...biome, routeTag: new Uint8Array(biome.routeTag.length) });
    const routed = emptyField(untagged.cells.length);
    buildFlowField(untagged, ROUTED, routed);
    expect(Array.from(routed.dist)).toEqual(distBase);
    // Проверка не пустая: на `bloodstream` у ROUTED с тегами поле другое — теги в карте есть.
    const tagged = emptyField(grid.cells.length);
    buildFlowField(grid, ROUTED, tagged);
    expect(Array.from(tagged.dist)).not.toEqual(distBase);
  });
});

/**
 * D329 · базовое поле целиком: направления того же прохода Дейкстры, что строит `distBase`.
 *
 * По ним бот `dense` (T-0.8.5) идёт кратчайшим маршрутом от входа к ядру. Проверяется не форма, а
 * свойство: каждый шаг цепочки снимает с расстояния ровно цену шага — прямого или диагонального, —
 * то есть цепочка лежит на кратчайшем пути, а не просто спускается к ядру.
 */
describe('D329 · базовое поле с направлениями', () => {
  const biome = loadBiome(bloodstreamJson);
  const grid = makeGrid(biome);
  /** Класс базового поля: без генов, строма открыта — проходимость `distBase` (D77, D309). */
  const base = routelessClass(0);

  it('расстояния — ровно distBase', () => {
    expect(Array.from(buildBaseField(biome).dist)).toEqual(Array.from(buildDistBase(biome)));
  });

  it('цепочка направлений от каждого входа — кратчайший путь до ядра', () => {
    const field = buildBaseField(biome);
    for (const spawn of biome.spawns) {
      let cell = spawn.y * biome.width + spawn.x;
      let steps = 0;
      while (field.dist[cell] > 0) {
        const direction = field.dir[cell];
        expect(direction).toBeGreaterThanOrEqual(0);
        const next = neighbor(grid, cell, direction);
        // Шаг из `next` в `cell` стоил цену входа в `cell`; диагональ — в 1448/1024 раза дороже (§5.3).
        const price = costK(grid, cell, base);
        const step = direction < 4 ? price : Math.trunc((price * 1448) / 1024);
        expect(field.dist[cell] - field.dist[next]).toBe(step);
        cell = next;
        steps++;
        expect(steps).toBeLessThan(grid.cells.length);
      }
      expect(field.dir[cell]).toBe(-1);
    }
  });
});
