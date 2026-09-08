/**
 * T-0.1.5 · сетка, биом `bloodstream`, `canPlace`.
 *
 * Все эталонные значения выписаны числами (режим детерминизма §17.2: в тестах ядра `Math.*`
 * запрещён так же, как в исходнике). Индексы клеток посчитаны руками по `y × width + x` и
 * записаны рядом с координатами §24.3 — именно поэтому перепутанные `x` и `y` в загрузчике
 * («Грабли» карточки: самая дешёвая ошибка дня) видны здесь, а не в `canPlace`.
 *
 * Данные биома берутся по имени пакета — `@antigen/content/data/biomes.json`, как
 * требует строка «Имена пакетов и модульная система» таблицы «Умолчания по инструментам»
 * («между пакетами импорт только по имени пакета»). Разрешает его workspace-зависимость
 * `@antigen/content` в `devDependencies` ядра: она заводит symlink в `packages/core/node_modules`,
 * и `exports` пакета контента (`"./data/*"`) отдаёт по нему файл — этого хватает Vitest без
 * резолвера tsconfig-путей, а `tsc` разрешает то же имя через `paths` из `tsconfig.base.json`.
 * Поле `dependencies` ядра остаётся пустым, как требуют контракт T-0.1.1 и §17.1: исходники ядра
 * по-прежнему не импортируют ничего чужого, JSON биома нужен только тесту.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import { canPlace } from '../src/grid/can-place';
import {
  CellType,
  DIRS8,
  DIR_VECTORS,
  OPPOSITE,
  coreCells,
  cutsCorner,
  makeGrid,
  neighbor,
  shift,
  walkable,
} from '../src/grid/grid';

/**
 * Данные биомов лежат агрегатом: `data/biomes.json` — объект, ключ которого совпадает с `id`
 * записи. Раскладка задана таблицей «Скелет репозитория» и одинакова для башен и генов (день 2):
 * `apps/game` грузит контент через `fetch` и каталог перечислить не может, поэтому файлов
 * фиксированное число, а не по файлу на сущность.
 */
const bloodstreamJson: BiomeJson = biomesJson['biome:bloodstream'];

/**
 * Проверочный биом для правила «нельзя перекрыть путь». На `bloodstream` его одной постройкой
 * не нарушить: §5.2 прямо говорит, что `tissue` не строима и потому в каждом биоме есть
 * гарантированный коридор (в `bloodstream` — ряд 2, колонка 20 и вход в ядро), а правило нужно
 * для `buildable`-перемычек. Такая перемычка и стоит здесь: клетка (3, 1).
 *
 * Карта устроена так, что тест заодно нагружает запрет срезания углов. После постройки на (3, 1)
 * от ядра остаётся обход по диагоналям (4,1) → (3,2) → (2,1) → вход, и он обязан не считаться
 * путём: у первой диагонали ортогональные соседи (4,2) — стенка, у второй (2,2) — стенка.
 * Разреши срезание — и `canPlace` вернёт `true`, то есть тест ловит обе половины §5.2 сразу.
 *
 * Вторая строимая клетка (1, 2) — карман у входа, ни на каком пути не стоящий. Она нужна как
 * контроль: `canPlace` на ней обязана вернуть `true`, иначе «отклонена» ниже означало бы просто
 * несвязную фикстуру, а не сработавшее правило. Она же — точка приложения проверок `barrier`
 * и `tower`: перемычка (3, 1) там переписывается прямо в `cells`, а спрашивается карман.
 *
 * Размеры 16×12 — нижняя граница `biome.schema.json`: фикстура остаётся валидной по схеме,
 * хотя ajv придёт только на дне 2 (T-0.2.1).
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

/**
 * Двухвходовая фикстура для второй половины правила §5.2: путь обязан оставаться от **каждого**
 * `spawn_vessel`, а не от какого-нибудь. На `bloodstream` такого случая нет — из 156 клеток
 * `buildable` ни одна не разрывает путь ни одному входу (гарантированные коридоры §5.2 — ткань
 * рядов 2 и 13, столбец 20 и вход в ядро — не строимы), поэтому проверять «каждый» приходится
 * на фикстуре. Без неё `every`, переписанное в `some`, оставляет весь файл зелёным, и игрок
 * закрывает наглухо один из двух каналов `bloodstream` — ровно то, ради чего C3 и написано.
 *
 * Устройство: два независимых входа к одному ядру.
 * — Вход A (1, 1) идёт по ряду 1 через единственную строимую перемычку (3, 1);
 * — Вход B (1, 4) идёт по ряду 4 и колонке 5 и перемычки не касается.
 * Обхода у A нет: (3, 2) — тупик, обе диагонали к нему срезают угол ((2, 2) и (4, 2) — стенки).
 * Постройка на (3, 1) отрезает A и оставляет B — то есть `every` = false, `some` = true.
 *
 * Карман (1, 2) — тот же контроль, что и в `CORRIDOR_JSON`: клетка, ни на каком пути не стоящая.
 */
const TWO_SPAWN_JSON: BiomeJson = {
  id: 'biome:test_two_spawns',
  width: 16,
  height: 12,
  map: [
    '################',
    '#S.+.CC#########',
    '#+#.#CC#########',
    '#####.##########',
    '#S....##########',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
    '################',
  ],
  spawns: [
    { x: 1, y: 1 },
    { x: 1, y: 4 },
  ],
  core: { x: 5, y: 1 },
  routeTagRules: [],
  waveCapTicks: 2400,
  lockedGenes: [],
  landmarks: [],
};

/**
 * Таблица C5 (та же — §7.3) целиком: id гена и его номер из колонки «#», выписанный числом.
 *
 * Порядок здесь несущий: C5 говорит «`Genome = Int32Array(22)`, порядок индексов = порядок
 * таблицы», то есть номер гена — это раскладка хэшируемого состояния, а не настроечное число.
 * Проверка «22 id дают 22 единицы» такую раскладку не держит: она order-agnostic и ловит только
 * пропуск или дубль id, а перестановку двух соседей пропускает. Поэтому каждый id проверяется
 * поимённо против своего индекса. Вторая копия того же порядка появится на дне 2 полем `index`
 * в `genes.json` (T-0.2.1), и сверять их будет уже T-0.2.1 — здесь закрепляется копия ядра.
 */
const GENE_ORDER: readonly (readonly [string, number])[] = [
  ['gene:speed', 0],
  ['gene:hp', 1],
  ['gene:resist_kinetic', 2],
  ['gene:resist_oxidative', 3],
  ['gene:resist_enzymatic', 4],
  ['gene:group_size', 5],
  ['gene:path_preference', 6],
  ['gene:choke_pause', 7],
  ['gene:armor_shell', 8],
  ['gene:size', 9],
  ['gene:regen', 10],
  ['gene:resist_signal', 11],
  ['gene:tower_fear', 12],
  ['gene:decoy', 13],
  ['gene:swarm', 14],
  ['gene:burrow', 15],
  ['gene:split_on_death', 16],
  ['gene:camouflage', 17],
  ['gene:spores', 18],
  ['gene:toxin', 19],
  ['gene:latency', 20],
  ['gene:mutability', 21],
];

/** Ширина `bloodstream` из §24.3 — множитель `y × width + x` во всех индексах ниже. */
const W = 24;

/** Ширина фикстуры-коридора — множитель в её собственных индексах. */
const CW = 16;

describe('T-0.1.5 · сетка и биом bloodstream', () => {
  it('коды CellType — числа таблицы C3 в её порядке', () => {
    // Числа, а не `CellType.*`: коды лежат в `Uint8Array cells`, который входит в хэш состояния
    // (§17.2), поэтому перестановка кодов меняет все хэши и все реплеи. Тест, написанный через
    // сами константы, такую перестановку пропускает — значения обязаны стоять здесь литералами.
    expect(CellType.wall).toBe(0);
    expect(CellType.tissue).toBe(1);
    expect(CellType.buildable).toBe(2);
    expect(CellType.spawn_vessel).toBe(3);
    expect(CellType.core_organ).toBe(4);
    expect(CellType.barrier).toBe(5);
    expect(CellType.tower).toBe(6);

    // Семь типов и ни одного лишнего: восьмой код в таблице C3 означал бы новый тип клетки.
    expect(Object.keys(CellType).length).toBe(7);
  });

  it('оба входа и блок ядра 2×2 стоят на клетках, названных в §24.3', () => {
    const biome = loadBiome(bloodstreamJson);

    expect(biome.id).toBe('biome:bloodstream');
    expect(biome.width).toBe(24);
    expect(biome.height).toBe(16);
    expect(biome.cells.length).toBe(384);
    expect(biome.waveCapTicks).toBe(2400);

    const grid = makeGrid(biome);

    // Входы §24.3: (0, 2) и (0, 13). Индексы — 2 × 24 + 0 и 13 × 24 + 0.
    expect(grid.spawns).toEqual([
      { x: 0, y: 2, index: 48 },
      { x: 0, y: 13, index: 312 },
    ]);
    expect(grid.cells[48]).toBe(CellType.spawn_vessel);
    expect(grid.cells[312]).toBe(CellType.spawn_vessel);

    // Ядро §24.3: левый верхний угол (21, 7), блок 2×2 — (21,7), (22,7), (21,8), (22,8).
    expect(Array.from(coreCells(grid))).toEqual([189, 190, 213, 214]);
    for (const c of [189, 190, 213, 214]) expect(grid.cells[c]).toBe(CellType.core_organ);

    // Тот же вход, прочитанный как (2, 0) — то есть с перепутанными x и y, — попадает в стенку
    // ряда 0. Проверка держит порядок `y × width + x` в загрузчике.
    expect(grid.cells[2]).toBe(CellType.wall);

    // Легенда §5.4 целиком: ряд 2 — ткань, ряд 1 — строимая ткань, ряд 0 — стенка.
    expect(grid.cells[2 * W + 5]).toBe(CellType.tissue);
    expect(grid.cells[1 * W + 5]).toBe(CellType.buildable);
  });

  it('шесть ориентиров bloodstream — id, kind и клетки §24.3 в порядке таблицы C3', () => {
    const biome = loadBiome(bloodstreamJson);

    // Порядок и состав здесь несущие, а не декоративные. По **индексу** в этом массиве C6
    // адресует `chokeWaitTicksByLandmark: Int32Array /* индекс = landmark биома */`, то есть
    // переставленные ориентиры молча переписывают телеметрию узких мест; по **id** карты мутаций
    // T-0.4.1 подставляют `{choke_name}` и `{route_name}` (C6, §8.14). Поэтому таблица §24.3
    // сверяется целиком — длина, порядок, id, kind и все прямоугольники, — а не выборочно.
    expect(biome.landmarks.length).toBe(6);
    expect(biome.landmarks).toEqual([
      { id: 'north_channel', kind: 'route', cells: [{ x0: 1, y0: 2, x1: 22, y1: 2 }] },
      { id: 'south_channel', kind: 'route', cells: [{ x0: 1, y0: 13, x1: 22, y1: 13 }] },
      {
        id: 'north_bridge',
        kind: 'choke',
        cells: [
          { x0: 8, y0: 4, x1: 8, y1: 5 },
          { x0: 16, y0: 4, x1: 16, y1: 5 },
        ],
      },
      {
        id: 'south_bridge',
        kind: 'choke',
        cells: [
          { x0: 8, y0: 10, x1: 8, y1: 11 },
          { x0: 16, y0: 10, x1: 16, y1: 11 },
        ],
      },
      { id: 'center_chamber', kind: 'chamber', cells: [{ x0: 1, y0: 6, x1: 19, y1: 9 }] },
      { id: 'core_gate', kind: 'choke', cells: [{ x0: 20, y0: 2, x1: 20, y1: 13 }] },
    ]);

    // Прямоугольники сверяются с самой картой, а не только с числами §24.3: перемычки §5.4 —
    // «единственные строимые связи каналов с камерой», значит их клетки обязаны быть `buildable`,
    // а `core_gate` — тканевый коллектор перед ядром, то есть `tissue`. Уехавший на ряд вниз
    // прямоугольник числа §24.3 нарушит, а вот уехавшая карта — нет: сверка нужна с обеих сторон.
    const grid = makeGrid(biome);
    const cellsOf = (id: string): number[] => {
      const landmark = biome.landmarks.find((l) => l.id === id);
      if (landmark === undefined) throw new Error(`нет ориентира ${id}`);
      const out: number[] = [];
      for (const r of landmark.cells)
        for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) out.push(y * W + x);
      return out;
    };

    // Два прямоугольника `north_bridge` — столбцы 8 и 16, ряды 4–5 (§5.4, C3).
    expect(cellsOf('north_bridge')).toEqual([4 * W + 8, 5 * W + 8, 4 * W + 16, 5 * W + 16]);
    for (const i of cellsOf('north_bridge')) expect(grid.cells[i]).toBe(CellType.buildable);

    // `core_gate` — столбец 20, ряды 2–13: двенадцать клеток ткани.
    expect(cellsOf('core_gate').length).toBe(12);
    for (const i of cellsOf('core_gate')) expect(grid.cells[i]).toBe(CellType.tissue);

    // P2 «движок владеет состоянием» (§24.3): перечень `kind` схемы — `route | choke | chamber`,
    // и неизвестный вид роняет загрузку, а не подставляет умолчание. Иначе опечатка в данных
    // превратила бы узкое место в маршрут — и `{choke_name}` карты мутации указал бы не туда.
    expect(() =>
      loadBiome({
        ...CORRIDOR_JSON,
        landmarks: [{ id: 'sinus_1', kind: 'sinus', cells: [{ x0: 1, y0: 1, x1: 1, y1: 1 }] }],
      }),
    ).toThrow();
  });

  it('cells сетки — рабочая копия данных биома', () => {
    const biome = loadBiome(bloodstreamJson);
    const grid1 = makeGrid(biome);
    const grid2 = makeGrid(biome);
    const i = 1 * W + 5;

    expect(biome.cells[i]).toBe(CellType.buildable);

    // T-0.2.3 кладёт `Layout` прямо в `cells`, поэтому алиасинг испортил бы данные биома для всех
    // последующих расстановок. На дне 1 это не видно: `canPlace` откатывает временную пометку.
    grid1.cells[i] = CellType.tower;

    expect(grid1.cells[i]).toBe(CellType.tower);
    expect(biome.cells[i]).toBe(CellType.buildable);
    expect(grid2.cells[i]).toBe(CellType.buildable);
  });

  it('routeTagRules разложены в routeTag по рядам §5.4', () => {
    const biome = loadBiome(bloodstreamJson);

    expect(biome.routeTag.length).toBe(384);

    // Ряды 1–3 = 1 «север», 12–14 = 2 «юг», 6–9 = 3 «центр» (§5.4, C3). Границы полос
    // включительны с обоих концов, поэтому проверяются оба крайних ряда каждой полосы, а не одна
    // середина: `y <= y1`, переписанное в `y < y1`, теряет разметку ровно на рядах 3, 14 и 9.
    const x = 5;
    expect(biome.routeTag[1 * W + x]).toBe(1);
    expect(biome.routeTag[2 * W + x]).toBe(1);
    expect(biome.routeTag[3 * W + x]).toBe(1);
    expect(biome.routeTag[12 * W + x]).toBe(2);
    expect(biome.routeTag[13 * W + x]).toBe(2);
    expect(biome.routeTag[14 * W + x]).toBe(2);
    expect(biome.routeTag[6 * W + x]).toBe(3);
    expect(biome.routeTag[7 * W + x]).toBe(3);
    expect(biome.routeTag[8 * W + x]).toBe(3);
    expect(biome.routeTag[9 * W + x]).toBe(3);

    // По соседнему ряду с каждой стороны каждой полосы: там разметки нет.
    for (const y of [0, 4, 5, 10, 11, 15]) expect(biome.routeTag[y * W + x]).toBe(0);

    // Правило без `cols` кроет ряд целиком, включая оба крайних столбца.
    expect(biome.routeTag[1 * W + 0]).toBe(1);
    expect(biome.routeTag[1 * W + 23]).toBe(1);
    expect(biome.routeTag[9 * W + 0]).toBe(3);
    expect(biome.routeTag[9 * W + 23]).toBe(3);
  });

  it('список lockedGenes разложен в 22 флага по таблице C5', () => {
    // В `bloodstream` список пуст (§24.3): все 22 гена свободны.
    const bloodstream = loadBiome(bloodstreamJson);
    expect(bloodstream.lockedGenes.length).toBe(22);
    expect(Array.from(bloodstream.lockedGenes)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);

    // Единственный реальный случай канона: `lymph_node` (C3, §5.4) запирает `path_preference` —
    // ген № 6 таблицы C5. Индекс выписан числом: он же индекс в `Genome = Int32Array(22)`.
    const locked = loadBiome({ ...CORRIDOR_JSON, lockedGenes: ['gene:path_preference'] });
    expect(Array.from(locked.lockedGenes)).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

    // Весь ряд C5 поимённо: каждый id, поданный в `lockedGenes` в одиночку, обязан зажечь свой
    // и только свой флаг. Двадцать два прогона, а не один список из 22 id: список из 22 id даёт
    // 22 единицы при любой перестановке таблицы, а перестановка — это смена раскладки
    // `Genome = Int32Array(22)`, то есть другой хэш состояния и другой смысл у каждого реплея.
    expect(GENE_ORDER.length).toBe(22);
    for (const [id, index] of GENE_ORDER) {
      const one = loadBiome({ ...CORRIDOR_JSON, lockedGenes: [id] });
      const expected: number[] = new Array<number>(22).fill(0);
      expected[index] = 1;
      expect(Array.from(one.lockedGenes)).toEqual(expected);
    }

    // Тот же ряд разом: 22 id занимают 22 разных индекса, ни один не пропущен и не занят дважды.
    const all = loadBiome({ ...CORRIDOR_JSON, lockedGenes: GENE_ORDER.map(([id]) => id) });
    expect(Array.from(all.lockedGenes)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);

    // P2 «движок владеет состоянием» (§24.3): неизвестный ген роняет загрузку, а не теряется
    // молча. Биом с опечаткой в `lockedGenes` иначе разморозил бы ген, который канон запер.
    expect(() => loadBiome({ ...CORRIDOR_JSON, lockedGenes: ['gene:no_such_gene'] })).toThrow();
    // Id без префикса пространства — тоже не id (D37): в JSON контента их не бывает.
    expect(() => loadBiome({ ...CORRIDOR_JSON, lockedGenes: ['path_preference'] })).toThrow();
  });

  it('восемь направлений: 0–3 ортогональные, 4–7 диагональные', () => {
    expect(DIRS8.length).toBe(8);
    expect(DIR_VECTORS.length).toBe(8);
    expect(OPPOSITE.length).toBe(8);

    for (let o = 0; o < 4; o++) {
      const [dx, dy] = DIRS8[o];
      // Ортогональная: ровно одна координата нулевая; вектор движения — 1024 единицы (§17.2).
      expect(dx === 0 || dy === 0).toBe(true);
      expect(dx === 0 && dy === 0).toBe(false);
      expect(DIR_VECTORS[o]).toEqual([dx * 1024, dy * 1024]);
    }
    for (let o = 4; o < 8; o++) {
      const [dx, dy] = DIRS8[o];
      // Диагональная: обе координаты ненулевые; вектор — 724 единицы на ось (§17.2, §5.3).
      expect(dx !== 0 && dy !== 0).toBe(true);
      expect(DIR_VECTORS[o]).toEqual([dx * 724, dy * 724]);
    }
    for (let o = 0; o < 8; o++) {
      const [dx, dy] = DIRS8[o];
      const [ox, oy] = DIRS8[OPPOSITE[o]];
      // Сумма, а не сравнение с `-dx`: у нулевой координаты `-0` и `0` — разные значения для
      // `toEqual`, хотя направление одно и то же.
      expect(ox + dx).toBe(0);
      expect(oy + dy).toBe(0);
      expect(OPPOSITE[OPPOSITE[o]]).toBe(o);
    }
  });

  it('shift и neighbor не заворачивают за край сетки', () => {
    const grid = makeGrid(loadBiome(bloodstreamJson));

    expect(shift(grid, 2 * W + 5, 1, 0)).toBe(2 * W + 6);
    expect(shift(grid, 2 * W + 5, 0, 1)).toBe(3 * W + 5);
    // Влево от столбца 0 — не хвост предыдущего ряда, а «нет клетки».
    expect(shift(grid, 2 * W + 0, -1, 0)).toBe(-1);
    expect(shift(grid, 2 * W + 23, 1, 0)).toBe(-1);
    expect(shift(grid, 0, 0, -1)).toBe(-1);
    expect(shift(grid, 15 * W + 5, 0, 1)).toBe(-1);

    for (let o = 0; o < 8; o++) {
      const [dx, dy] = DIRS8[o];
      expect(neighbor(grid, 7 * W + 10, o)).toBe(shift(grid, 7 * W + 10, dx, dy));
    }

    expect(walkable(grid, -1)).toBe(false);
    expect(walkable(grid, 48)).toBe(true); // вход
    expect(walkable(grid, 189)).toBe(true); // ядро
    expect(walkable(grid, 1 * W + 5)).toBe(true); // строимая ткань, пока пуста
    expect(walkable(grid, 0)).toBe(false); // стенка
  });

  it('barrier и tower не проходимы', () => {
    // Ни в `bloodstream`, ни в фикстуре-коридоре этих клеток нет: `barrier` кладёт башня
    // `fibroblast`, `tower` — постройка, и обе появятся в `cells` только с `Layout` дня 2
    // (T-0.2.3). Поэтому здесь они пишутся в рабочую копию руками.
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));
    const bridge = 1 * CW + 3;

    expect(walkable(grid, bridge)).toBe(true); // пока это buildable

    // C3: `barrier` не проходим (исключение — класс с `burrow` > 0, у него отдельная функция
    // `passableFor` с параметрами класса, T-0.1.6); `tower` не проходим никогда.
    grid.cells[bridge] = CellType.barrier;
    expect(walkable(grid, bridge)).toBe(false);

    grid.cells[bridge] = CellType.tower;
    expect(walkable(grid, bridge)).toBe(false);
  });

  it('путь, идущий только через barrier, путём не считается', () => {
    // Барьер встаёт на единственную перемычку (3, 1): обхода нет, диагонали через (3, 2) режут
    // угол. Спрашивается карман (1, 2) — клетка, которая сама ни на каком пути не стоит, поэтому
    // `false` здесь означает ровно одно: `barrier` перекрыл путь от ядра до входа.
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));
    const bridge = 1 * CW + 3;
    const pocket = 2 * CW + 1;

    expect(canPlace(grid, pocket)).toBe(true); // контроль: без барьера карман строится

    grid.cells[bridge] = CellType.barrier;
    expect(canPlace(grid, pocket)).toBe(false);

    // Та же проверка для клетки, занятой башней: путь через чужую башню — тоже не путь.
    grid.cells[bridge] = CellType.tower;
    expect(canPlace(grid, pocket)).toBe(false);
  });

  it('постройка, разрывающая путь от входа, отклонена', () => {
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));
    const bridge = 1 * CW + 3;
    const pocket = 2 * CW + 1;

    // Контроль: до перемычки фикстура связна и постройка в кармане у входа разрешена.
    expect(canPlace(grid, pocket)).toBe(true);

    expect(grid.cells[bridge]).toBe(CellType.buildable);
    expect(canPlace(grid, bridge)).toBe(false);
    // Проверка не оставляет следов: §5.2 откатывает временную пометку.
    expect(grid.cells[bridge]).toBe(CellType.buildable);
  });

  it('постройка, отрезающая один из двух входов, отклонена', () => {
    // Правило C3 говорит «от **каждого** `spawn_vessel`». Здесь проверяется именно слово «каждого»:
    // постройка на перемычке (3, 1) отрезает вход A и не трогает вход B.
    const grid = makeGrid(loadBiome(TWO_SPAWN_JSON));
    const bridgeA = 1 * CW + 3;
    const pocket = 2 * CW + 1;

    // Контроль связности: до постройки строится и карман, и сама перемычка была бы не нужна.
    expect(grid.spawns).toEqual([
      { x: 1, y: 1, index: 1 * CW + 1 },
      { x: 1, y: 4, index: 4 * CW + 1 },
    ]);
    expect(canPlace(grid, pocket)).toBe(true);

    expect(grid.cells[bridgeA]).toBe(CellType.buildable);
    expect(canPlace(grid, bridgeA)).toBe(false);
    expect(grid.cells[bridgeA]).toBe(CellType.buildable);

    // Та же карта и та же клетка, но в списке входов остался только B: постройка разрешена.
    // Значит `false` выше — не «фикстура несвязна» и не «B тоже отрезан», а ровно потеря входа A.
    // Эта пара и отделяет `every` от `some`: при `some` обе строки вернули бы `true`.
    const onlyB = makeGrid(loadBiome({ ...TWO_SPAWN_JSON, spawns: [{ x: 1, y: 4 }] }));

    expect(onlyB.spawns).toEqual([{ x: 1, y: 4, index: 4 * CW + 1 }]);
    expect(canPlace(onlyB, bridgeA)).toBe(true);
  });

  it('постройка, оставляющая путь, разрешена', () => {
    const grid = makeGrid(loadBiome(bloodstreamJson));
    // Северная перемычка `north_bridge`, столбец 8, ряд 4: строимая связь канала с камерой.
    const northBridge = 4 * W + 8;

    expect(grid.cells[northBridge]).toBe(CellType.buildable);
    expect(canPlace(grid, northBridge)).toBe(true);
    expect(grid.cells[northBridge]).toBe(CellType.buildable);
  });

  it('строить можно только на buildable', () => {
    const grid = makeGrid(loadBiome(bloodstreamJson));

    expect(canPlace(grid, 0)).toBe(false); // стенка
    expect(canPlace(grid, 2 * W + 5)).toBe(false); // ткань — гарантированный коридор
    expect(canPlace(grid, 48)).toBe(false); // вход
    expect(canPlace(grid, 189)).toBe(false); // ядро
  });

  it('срезание угла не считается путём', () => {
    const grid = makeGrid(loadBiome(CORRIDOR_JSON));

    // Диагональ (4,1) → (3,2): ортогональные соседи — (3,1) строимая и (4,2) стенка.
    const from = 1 * CW + 4;
    const diagonal = DIRS8.findIndex(([dx, dy]) => dx === -1 && dy === 1);
    expect(cutsCorner(grid, from, diagonal)).toBe(true);

    // Та же клетка, ортогональный шаг влево — углов не срезает по определению.
    const straight = DIRS8.findIndex(([dx, dy]) => dx === -1 && dy === 0);
    expect(cutsCorner(grid, from, straight)).toBe(false);
  });
});
