/**
 * Загрузка биома из JSON пакета `content` в `BiomeData` (C6, GDD §24.3, §5.4).
 *
 * Ввода-вывода здесь нет и не будет: ядро не импортирует Node API и не знает `fetch` (§17.1).
 * Файл читает вызывающая сторона — `apps/game` через `fetch`, `sim-cli` через `fs`, — а сюда
 * приходит уже разобранный JSON. Сборка загруженных биомов в `ContentIndex` — T-0.1.10.
 *
 * Что делает загрузчик: строки карты → `cells`, `routeTagRules` → `routeTag`, список id
 * `lockedGenes` → `Uint8Array(22)`. То есть ровно то, чего в JSON нет в готовом виде.
 */

import { CellType } from '../grid/grid';

/**
 * Ориентир биома: id, вид и прямоугольники клеток (C3 в редакции D160, схема §24.3).
 *
 * Человекочитаемого имени здесь нет и не заводится: §24.3 запрещает хранить их в JSON, имя
 * приходит ключом i18n `landmark.<id>` (D128).
 */
export interface Landmark {
  id: string;
  kind: 'route' | 'choke' | 'chamber';
  cells: { x0: number; y0: number; x1: number; y1: number }[];
}

/**
 * Данные биома — объявление C6 дословно. Человекочитаемых имён здесь нет: и у биома, и у
 * ориентиров наружу идут только ключи i18n (§24.3, D128), поэтому колонка «RU» таблицы C3 в
 * `Landmark` не попадает.
 */
export interface BiomeData {
  id: string;
  width: number;
  height: number;
  cells: Uint8Array;
  routeTag: Uint8Array;
  spawns: { x: number; y: number }[];
  core: { x: number; y: number };
  waveCapTicks: number;
  /** 22 значения, 1 = ген заморожен в этом биоме; в JSON — список id (C6). */
  lockedGenes: Uint8Array;
  landmarks: Landmark[];
}

/**
 * Форма JSON биома — `biome.schema.json` (§24.3). Проверка данных против схемы через ajv живёт в
 * `packages/content` и приходит на дне 2 (T-0.2.1): ядро внешних библиотек не подключает (§17.1),
 * поэтому здесь стоит только то, что загрузчик обязан сузить сам.
 *
 * Диапазоны `rows` и `cols` объявлены как `readonly number[]`, а не парой: схема задаёт им
 * `minItems: 2, maxItems: 2`, но импортированный JSON выводится в `number[]`, и кортеж не принял
 * бы его без утверждения типа.
 */
export interface BiomeJson {
  id: string;
  width: number;
  height: number;
  map: readonly string[];
  spawns: readonly { x: number; y: number }[];
  core: { x: number; y: number };
  routeTagRules: readonly { tag: number; rows?: readonly number[]; cols?: readonly number[] }[];
  waveCapTicks: number;
  lockedGenes: readonly string[];
  landmarks: readonly {
    id: string;
    kind: string;
    cells: readonly { x0: number; y0: number; x1: number; y1: number }[];
  }[];
}

/** Число генов в `Genome` (C5, §7.3). Числа генов заводит T-0.2.1, длина массива известна уже здесь. */
export const GENE_COUNT = 22;

/**
 * Порядок генов: колонка «#» таблицы C5 (та же таблица — §7.3), индекс массива равен номеру гена.
 * Id — с префиксом пространства (D37), как в `lockedGenes` биома (схема §24.3 требует `^gene:`) и
 * как в `genes.json`, где то же число лежит в поле `index` записи (T-0.2.1).
 *
 * Таблица лежит в ядре, а не читается из контента, по той же причине, что и коды `CellType`:
 * индекс гена — это раскладка `Genome = Int32Array(22)`, то есть форма состояния, которое ядро
 * хэширует, а не настроечное число. Канон C5 задаёт порядок словами «порядок индексов = порядок
 * таблицы», и `genes.json` этот же порядок повторяет, а не назначает. Числа генов (диапазоны,
 * умолчания, стоимости) сюда по-прежнему не попадают — они целиком в контенте (§18.5).
 *
 * Читается таблица только вперёд, `indexOf` по массиву: обход `Map` без явной сортировки режим
 * детерминизма ядра запрещает (§17.2), а 22 элемента искать линейно дешевле, чем заводить порядок,
 * который потом придётся доказывать.
 *
 * Наружу таблица выведена ради T-0.2.1: `genes.json` заводит вторую копию того же порядка полем
 * `index`, и критерий карточки («индексы образуют 0–21 без пропусков и дублей») сверяет файл сам с
 * собой. Поимённая сверка двух копий живёт в `packages/content/test/schema.test.ts` и без экспорта
 * невозможна — а разъехавшись молча, копии дали бы фенотип не того гена (журнал дня 1).
 */
export const GENE_IDS: readonly string[] = [
  'gene:speed',
  'gene:hp',
  'gene:resist_kinetic',
  'gene:resist_oxidative',
  'gene:resist_enzymatic',
  'gene:group_size',
  'gene:path_preference',
  'gene:choke_pause',
  'gene:armor_shell',
  'gene:size',
  'gene:regen',
  'gene:resist_signal',
  'gene:tower_fear',
  'gene:decoy',
  'gene:swarm',
  'gene:burrow',
  'gene:split_on_death',
  'gene:camouflage',
  'gene:spores',
  'gene:toxin',
  'gene:latency',
  'gene:mutability',
];

/** Номер гена по id. Неизвестный id — отказ, по той же причине, что и неизвестный символ карты. */
function geneIndexOf(id: string): number {
  const index = GENE_IDS.indexOf(id);
  if (index < 0) throw new Error(`biome: неизвестный ген «${id}» в lockedGenes`);
  return index;
}

/** Легенда ASCII §5.4: `#` wall, `.` tissue, `+` buildable, `S` spawn_vessel, `C` core_organ. */
function cellTypeOf(ch: string): number {
  switch (ch) {
    case '#':
      return CellType.wall;
    case '.':
      return CellType.tissue;
    case '+':
      return CellType.buildable;
    case 'S':
      return CellType.spawn_vessel;
    case 'C':
      return CellType.core_organ;
    default:
      // P2 «движок владеет состоянием» (§24.3): неизвестный символ роняет загрузку, а не молча
      // превращается в стенку — иначе опечатка в карте стала бы игровым правилом.
      throw new Error(`biome: неизвестный символ карты «${ch}»`);
  }
}

/** Вид ориентира сужается при загрузке по той же причине, что и символ карты: неизвестный — отказ. */
function landmarkKindOf(kind: string): Landmark['kind'] {
  if (kind === 'route' || kind === 'choke' || kind === 'chamber') return kind;
  throw new Error(`biome: неизвестный kind ориентира «${kind}»`);
}

/**
 * JSON биома → `BiomeData`.
 *
 * Индекс клетки — `y × width + x`, и это единственное место, где порядок можно перепутать: карта
 * приходит списком строк (сначала ряд, потом столбец), а входы и ядро — парами `{ x, y }`.
 */
export function loadBiome(json: BiomeJson): BiomeData {
  const { width, height } = json;
  if (json.map.length !== height) {
    throw new Error(`biome ${json.id}: строк карты ${json.map.length}, а height ${height}`);
  }

  const cells = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = json.map[y];
    if (row.length !== width) {
      throw new Error(`biome ${json.id}: ряд ${y} длиной ${row.length}, а width ${width}`);
    }
    for (let x = 0; x < width; x++) cells[y * width + x] = cellTypeOf(row[x]);
  }

  // routeTag: правила задают полосы рядов и столбцов (C3, §5.4); неохваченная клетка остаётся 0.
  // Правила применяются по порядку списка — при пересечении полос выигрывает последнее.
  const routeTag = new Uint8Array(width * height);
  for (const rule of json.routeTagRules) {
    const y0 = rule.rows ? rule.rows[0] : 0;
    const y1 = rule.rows ? rule.rows[1] : height - 1;
    const x0 = rule.cols ? rule.cols[0] : 0;
    const x1 = rule.cols ? rule.cols[1] : width - 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) routeTag[y * width + x] = rule.tag;
  }

  // lockedGenes: список id → 22 флага, 1 = ген заморожен в этом биоме (C6). Список короткий и
  // почти всегда пустой: в `bloodstream` он пуст (§24.3), а непустой — у `lymph_node`, который
  // запирает `path_preference`, потому что вход там один (C3, C5).
  const lockedGenes = new Uint8Array(GENE_COUNT);
  for (const id of json.lockedGenes) lockedGenes[geneIndexOf(id)] = 1;

  return {
    id: json.id,
    width,
    height,
    cells,
    routeTag,
    spawns: json.spawns.map((s) => ({ x: s.x, y: s.y })),
    core: { x: json.core.x, y: json.core.y },
    waveCapTicks: json.waveCapTicks,
    lockedGenes,
    landmarks: json.landmarks.map((l) => ({
      id: l.id,
      kind: landmarkKindOf(l.kind),
      cells: l.cells.map((c) => ({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 })),
    })),
  };
}

/**
 * Ориентир маршрута по его тегу (D233): тот единственный ориентир вида `route`, ВСЕ клетки
 * которого несут этот `routeTag`.
 *
 * Соответствие «тег → ориентир» в данных не хранится: `landmarks` поля `tag` не несут, а второй
 * источник одного числа однажды разошёлся бы с `routeTagRules`. Поэтому оно выводится из
 * геометрии здесь — и здесь же проверяется: `loadContent` зовёт эту функцию на теге каждого входа
 * биома при загрузке, поэтому запасного имени у `{route_name}` не существует и ветки «ориентир не
 * нашёлся» в `buildParams` нет.
 *
 * Оговорка про ВИД обязательна, а не украшает правило: на `bloodstream` обе перемычки целиком
 * лежат на теге 0, и правило без вида отдало бы тегу 0 `north_bridge`, который маршрутом не
 * является (замер D233).
 *
 * Живёт функция рядом с `landmarks` и `routeTag`, а не в слое объяснений: её читатели — загрузка
 * контента и `buildParams` (T-0.4.3), и содержимое биома знает только этот файл.
 *
 * @param tag `routeTag` клетки входа 0–3 (C3); область определения правила — теги ВХОДОВ
 * @returns id ориентира, как он лежит в контенте, — без префикса пространства (D37 приписывает
 *          его слой карт, потому что в `landmarks` id хранится голым)
 */
export function routeLandmark(biome: BiomeData, tag: number): string {
  let found = -1;
  for (let i = 0; i < biome.landmarks.length; i++) {
    const landmark = biome.landmarks[i];
    if (landmark.kind !== 'route' || !allCellsTagged(biome, landmark, tag)) continue;
    if (found >= 0) {
      throw new Error(
        `biome ${biome.id}: тегу маршрута ${tag} отвечают два ориентира вида route — ` +
          `«${biome.landmarks[found].id}» и «${landmark.id}» (D233)`,
      );
    }
    found = i;
  }
  if (found < 0) {
    throw new Error(`biome ${biome.id}: тегу маршрута ${tag} не отвечает ни один ориентир вида route (D233)`);
  }
  return biome.landmarks[found].id;
}

/**
 * Все ли клетки прямоугольников ориентира несут этот тег (D233).
 *
 * Ориентир без прямоугольников тега не несёт: пустое «все» иначе объявило бы его ответом на любой
 * тег сразу, то есть отказ D233 «их больше одного» зависел бы от пустой записи в контенте.
 */
function allCellsTagged(biome: BiomeData, landmark: Landmark, tag: number): boolean {
  if (landmark.cells.length === 0) return false;
  for (let r = 0; r < landmark.cells.length; r++) {
    const box = landmark.cells[r];
    for (let y = box.y0; y <= box.y1; y++) {
      for (let x = box.x0; x <= box.x1; x++) {
        if (biome.routeTag[y * biome.width + x] !== tag) return false;
      }
    }
  }
  return true;
}
