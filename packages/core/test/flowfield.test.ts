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

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import type { ClassParams, FlowField } from '../src/flowfield/flowfield';
import { INF, buildDistBase, buildFlowField, costK, passableFor } from '../src/flowfield/flowfield';
import { IntMinHeap } from '../src/flowfield/heap';
import { CellType, cutsCorner, makeGrid } from '../src/grid/grid';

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
 * Класс без единого включённого гена: на дне 1 `costK` возвращает только `base(cell)`, и такой
 * класс — единственный, чьё поле не изменится, когда T-0.2.4 доведёт цену до пяти слагаемых.
 */
const WILD: ClassParams = {
  burrowPermille: 0,
  resistSignalPermille: 0,
  towerFearPermille: 0,
  pathPreferencePermille: 0,
};

/** Тот же класс, но норный: `barrier` проходим и стоит 30 (C3). */
const BURROWER: ClassParams = { ...WILD, burrowPermille: 1 };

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

    // Контроль: пока перемычка пуста, вход достижим, и расстояния — базовые цены C3 по 10 за шаг.
    buildFlowField(grid, WILD, out);
    expect(out.dist[1 * W + 4]).toBe(10);
    expect(out.dist[bridge]).toBe(20);
    expect(out.dist[1 * W + 2]).toBe(30);
    expect(out.dist[spawn]).toBe(40);
    expect(out.dist[2 * W + 3]).toBe(30);
    expect(out.dist[2 * W + 1]).toBe(50);
    expect(out.dir[spawn]).toBeGreaterThanOrEqual(0);

    // Постройка на перемычке: обхода нет, диагонали через (3, 2) режут угол.
    grid.cells[bridge] = CellType.tower;
    buildFlowField(grid, WILD, out);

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
    expect(burrower.dist[2 * W + 1]).toBe(70);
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
    buildFlowField(blocked, WILD, out);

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
