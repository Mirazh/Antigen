/**
 * T-0.5.3 · спрайт патогена: кэш `GraphicsContext` по ключу ядра и каналы генов прототипа.
 *
 * Как читается картинка. `Application.init()` под jsdom не встаёт («CanvasRenderer is not yet
 * implemented»), но `Graphics` и `GraphicsContext` живут без рендерера, и всё, ради чего карточка
 * называет ART §4.1 и §4.3, лежит в инструкциях: радиус диска `hp`, дуга каждого сектора стойкости,
 * число, длина и наклон жгутиков. Тот же способ чтения ввела T-0.5.2 (`field.test.ts`).
 *
 * Почему каналы проверяются ДВУМЯ утверждениями, а не одним «присутствуют в дереве контейнера».
 * `drawStatic` запекает тело, кольцо, три сектора, диск `hp` и контур в ОДИН разделяемый контекст —
 * это один ребёнок дерева, а не шесть узлов, и счётчик детей на потерянном секторе не дрогнет.
 * Поэтому запечённое читается по составу инструкций контекста, а `speed` и `path_preference` — по
 * узлу `appendages`, который живёт на экземпляре и в контекст не попадает.
 *
 * Эталонные числа выписаны литералами из ART §4.1, §4.3 и §2.1: радиусы диска `0,30r`/`0,45r`/
 * `0,60r`/`0,75r`, заполнение сектора `1/3`/`2/3`/`весь` от 120°, ряд жгутиков «1 · 2 · 3 · 4» и их
 * длина `6 + 6·(v−0,6)` px, наклон `15°·v`, контур 1,5 px тёмным. Импортировать эти же числа из
 * проверяемого модуля нельзя: тест, читающий ответ у кода, зелен при любой его правке. Исключений
 * два, и оба — не числа, а СВЯЗИ: таблица секторов `RESIST_SECTORS` берётся из модуля затем, чтобы
 * сверить её с `visual.sectorDeg` контента, а нижняя граница `speed` — из `genes.json`, потому что
 * от неё отсчитывает длину сама формула ART.
 *
 * Что попадает в проекцию инструкции: действие (`fill` или `stroke`), НАЧАЛЬНАЯ ТОЧКА пути, имя
 * примитива, ВСЕ его числа, роль цвета, прозрачность и толщина обводки; список сверяется целиком, а
 * не счётчиком. Урок T-0.5.2: выборочное поле зеленеет на подсадке. Углы дуг показываются
 * градусами, потому что градусами их задаёт ART («сектор кольца 0–120°»), и в радианах ошибка на
 * треть сектора нечитаема.
 *
 * Начальная точка — не украшение, и выбрасывать `moveTo` из проекции нельзя. Pixi открывает новый
 * путь после каждой заливки и обводки, засевая его последней точкой предыдущего пути
 * (`GraphicsContext._initNextPathLocation`), а `arc` просто дописывает точки дуги в этот же
 * полигон. Без явного `moveTo` в начало дуги обводка сектора соединяет центр тела с началом дуги
 * отрезком — «спица», о которой предупреждает комментарий `drawStatic`; в проекции без `moveTo` она
 * не видна ни одним символом. `moveTo(undefined,undefined)` в ожиданиях — тоже правда Pixi: после
 * дуги последняя точка пути не определена, а лишний `moveTo` без второй точки всё равно отбрасывается
 * (`ShapePath.endPoly` держит полигоны длиннее одной точки).
 *
 * Матрица преобразования примитива в строку проекции не попадает — и потому проверяется отдельным
 * утверждением, а не объявляется единичной на словах. `circle` получает преобразование контекста
 * ОТДЕЛЬНЫМ аргументом и своих чисел не меняет: `translate`, `scale` или `rotate` перед ним сдвигает,
 * тянет или крутит фигуру, не тронув в проекции ни одного символа (диск `hp`, уехавший на полрадиуса
 * от центра тела, — целый класс дефектов, невидимый по литералам). Поэтому `steps` сверяет матрицу
 * каждого примитива с единичной: своего преобразования `drawStatic` не ставит вовсе. У `moveTo`,
 * `lineTo` и `arc` матрицы в инструкции нет — Pixi запекает её прямо в координаты, и их сдвиг
 * проекция печатает числами.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeJson, GeneJson, GeneName, Genome, TowerJson, TuningJson } from '@antigen/core';
import { GENE, loadContent, toStorage, visualKey, wildTypeGenome } from '@antigen/core';
import type { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import type { PathogenView } from '../src/render/pathogen';
import { RESIST_SECTORS, buildPathogenView, resetPathogenContextCache } from '../src/render/pathogen';
import type { Palette } from '../src/render/palette';
import { loadPalette } from '../src/render/palette';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const pal = loadPalette(paletteJson);

/** Градусов в радиане: углы ART заданы градусами, Pixi считает радианами. */
const DEG = 180 / Math.PI;

/**
 * Геном дикого типа с подменёнными генами — в единицах ХРАНЕНИЯ (§7.2): непрерывные гены в
 * промилле, `group_size`, `armor_shell` и `split_on_death` целыми как есть.
 *
 * От дикого типа, а не от нулевого массива: у `new Int32Array(22)` `size` равен нулю, то есть
 * радиус тела равен нулю, и ни одна пропорция ART не наблюдаема.
 *
 * @param overrides гены, отличные от умолчания `genes.json`
 */
function genome(overrides: Partial<Record<GeneName, number>>): Genome {
  const g = wildTypeGenome(content);
  for (const [name, value] of Object.entries(overrides)) {
    g[GENE[name as GeneName]] = value;
  }
  return g;
}

/**
 * Узел вида по метке: тело, отростки или сердцевина.
 *
 * Метки выписаны здесь строками, а не импортированы из модуля: имя узла — это контракт дерева, по
 * которому T-0.5.4 и T-0.11.4 будут искать отростки, и переименование обязано быть видно тестом.
 *
 * @param view вид патогена
 * @param label метка узла
 */
function node(view: PathogenView, label: string): Graphics {
  const found = view.root.getChildByLabel(label);
  expect(found, `в дереве вида есть узел «${label}»`).not.toBeNull();
  return found as Graphics;
}

/** Примитив пути внутри инструкции: имя команды и её аргументы (последний — матрица). */
interface PathStep {
  action: string;
  data: unknown[];
}

/** Единичная матрица в порядке полей Pixi (`a`, `b`, `c`, `d`, `tx`, `ty`): ни сдвига, ни поворота. */
const IDENTITY = [1, 0, 0, 1, 0, 0];

/**
 * Матрица преобразования примитива, если Pixi её вообще кладёт в инструкцию.
 *
 * Кладёт она её не всем: `circle`, `rect`, `poly` и `ellipse` получают преобразование контекста
 * последним аргументом и свои числа оставляют как есть, тогда как `moveTo`, `lineTo` и `arc`
 * запекают его прямо в координаты (`GraphicsContext.circle` против `GraphicsContext.moveTo`).
 * Отсюда и правило: у первых матрицу надо сверять, у вторых сверять нечего.
 *
 * @param prim примитив пути из инструкции контекста
 */
function transformOf(prim: PathStep): number[] | undefined {
  const last = prim.data[prim.data.length - 1];
  if (typeof last !== 'object' || last === null) return undefined;
  const m = last as { a: number; b: number; c: number; d: number; tx: number; ty: number };
  return [m.a, m.b, m.c, m.d, m.tx, m.ty];
}

/** Инструкция контекста: заливка или обводка вместе с накопленным под неё путём. */
interface DrawStep {
  action: string;
  color: number;
  alpha: number;
  width: number | undefined;
  path: PathStep[];
}

/**
 * Прочитать инструкции графики в форме, удобной утверждениям, и заодно проверить, что ни один
 * примитив не сдвинут преобразованием контекста.
 *
 * Типы Pixi объявляют `data` объединением по виду инструкции, и сужать его здесь нечем: тесту нужны
 * ровно два поля — стиль и путь, — а они есть и у заливки, и у обводки.
 *
 * Утверждение про матрицу стоит ЗДЕСЬ, а не в отдельном тесте: так оно достаётся каждому читателю
 * инструкций — и запечённому телу, и отросткам, — и не забывается при следующем случае в таблице.
 *
 * @param g графика, чей контекст читается
 */
function steps(g: Graphics): DrawStep[] {
  return g.context.instructions.map((one) => {
    const data = one.data as unknown as {
      style: { color: number; alpha: number; width?: number };
      path: { instructions: PathStep[] };
    };
    for (const prim of data.path.instructions) {
      const matrix = transformOf(prim);
      if (matrix === undefined) continue;
      expect(matrix, `${one.action}: преобразование примитива «${prim.action}» единичное`).toEqual(IDENTITY);
    }
    return {
      action: one.action,
      color: data.style.color,
      alpha: data.style.alpha,
      width: data.style.width,
      path: data.path.instructions,
    };
  });
}

/**
 * Имя роли палитры по её числу: отчёт обязан называть роль, а не «0xd9532b не равно 0xe39b1b».
 *
 * `enemyDark` стоит выше `ui` намеренно: `loadPalette` берёт его тоном роли «UI / текст», то есть
 * это одно и то же число, а на теле патогена рисуется именно тёмный контур врага (ART §4.3).
 *
 * @param color число `0xRRGGBB` из инструкции
 * @param palette палитра направления
 */
function roleOf(color: number, palette: Palette): string {
  const roles: (keyof Palette)[] = [
    'enemyDark',
    'bg',
    'tissue',
    'ally',
    'enemy',
    'danger',
    'ui',
    'accent',
    'kinetic',
    'oxidative',
    'enzymatic',
    'signal',
    'wall',
  ];
  for (const role of roles) {
    if (palette[role] === color) return role;
  }
  return `#${color.toString(16).toUpperCase()}`;
}

/** Угол дуги в градусах с отсечённым мусором последних разрядов перевода. */
function toDeg(rad: number): number {
  return Number((rad * DEG).toFixed(6));
}

/**
 * Показать одно число пути: мусор последних разрядов отсечён, нечисло печатается как есть.
 *
 * Нечисло здесь законно и осмысленно: после дуги Pixi не знает последней точки пути и пишет
 * `moveTo(undefined, undefined)`.
 *
 * @param value число или `undefined` из аргументов примитива
 */
function show(value: unknown): string {
  return typeof value === 'number' ? String(Number(value.toFixed(6))) : String(value);
}

/**
 * Описать одну инструкцию строкой «действие, начало пути, примитив со всеми числами, роль цвета,
 * альфа, толщина».
 *
 * Фигура в инструкции обязана быть ровно одна: `moveTo` Pixi ставит и сам, а вторая ФИГУРА под одной
 * заливкой означает, что закрашен будет весь накопленный путь. Сам `moveTo` при этом из проекции не
 * выбрасывается — печатается последний перед фигурой (разбор в шапке файла).
 *
 * @param step инструкция графики вместе с накопленным под неё путём
 */
function describeStep(step: DrawStep): string {
  const prims = step.path.filter((one) => one.action !== 'moveTo');
  expect(
    prims.map((one) => one.action),
    `${step.action}: под одной инструкцией ровно одна фигура`,
  ).toHaveLength(1);
  const prim = prims[0];
  const numbers = prim.data.filter((one): one is number => typeof one === 'number');
  // `arc(x, y, r, startRad, endRad)`: три первых числа — центр и радиус, два последних — углы.
  const shown = prim.action === 'arc' ? [...numbers.slice(0, 3), ...numbers.slice(3).map(toDeg)] : numbers;
  const moves = step.path.slice(0, step.path.indexOf(prim)).filter((one) => one.action === 'moveTo');
  const start = moves.length === 0 ? '' : `moveTo(${moves[moves.length - 1].data.map(show).join(',')})+`;
  const width = step.width === undefined ? '' : ` w${step.width}`;
  return `${step.action} ${start}${prim.action}(${shown.map(show).join(',')}) ${roleOf(step.color, pal)} a${step.alpha}${width}`;
}

/**
 * Описать все команды рисования по порядку: порядок слоёв ART §4.3 — часть контракта.
 *
 * @param g графика, чей контекст читается
 */
function drawingOf(g: Graphics): string[] {
  return steps(g).map(describeStep);
}

/** Один жгутик: откуда растёт, какой длины, под каким углом и каким стилем обведён. */
interface Flagellum {
  baseRadius: number;
  length: number;
  angleDeg: number;
  /**
   * Роль палитры, которой обведён отросток. Читается теми же литералами, что и запечённое тело:
   * ролевая раскраска D250 и ART §4.3 не делит существо на «проверяемую» и «динамическую» половины.
   */
  role: string;
  /** Толщина линии отростка в px. */
  width: number | undefined;
}

/** Угол в диапазоне [0, 360): `atan2` отдаёт отрицательные, а ART считает наклон от нуля. */
function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Прочитать жгутики узла `appendages`: по одному отрезку на инструкцию.
 *
 * Берётся ПОСЛЕДНИЙ `moveTo` перед отрезком: Pixi открывает новый путь собственным `moveTo` в
 * последнюю точку предыдущего, и первая точка инструкции — не всегда основание жгутика.
 *
 * @param g узел отростков
 */
function flagella(g: Graphics): Flagellum[] {
  return steps(g).map((step) => {
    const moves = step.path.filter((one) => one.action === 'moveTo');
    const lines = step.path.filter((one) => one.action === 'lineTo');
    expect(lines, 'жгутик — один отрезок').toHaveLength(1);
    const [x0, y0] = moves[moves.length - 1].data as number[];
    const [x1, y1] = lines[0].data as number[];
    return {
      baseRadius: Math.hypot(x0, y0),
      length: Math.hypot(x1 - x0, y1 - y0),
      angleDeg: normalizeDeg(Math.atan2(y0, x0) * DEG),
      role: roleOf(step.color, pal),
      width: step.width,
    };
  });
}

/**
 * Геном №`i` для проверки кэша: ключи различны, а значения не выходят за диапазоны `genes.json`.
 *
 * Варьируются три канала с непрерывной или крупной корзиной: `size` (радиус тела 7…20 px),
 * `path_preference` (наклон −15°…+15°) и `hp` (четыре корзины диска) — 14 × 21 × 4 = 1176 ключей,
 * чего хватает на потолок 512 с запасом. Различность ключей тест не предполагает, а утверждает.
 *
 * @param i номер пробного штамма
 */
function probe(i: number): Genome {
  const HP_BUCKETS = [500, 1000, 2000, 4000];
  const SIZES = 14;
  const TILTS = 21;
  return genome({
    size: 700 + (i % SIZES) * 100,
    path_preference: -1000 + (Math.trunc(i / SIZES) % TILTS) * 100,
    hp: HP_BUCKETS[Math.trunc(i / (SIZES * TILTS)) % HP_BUCKETS.length],
  });
}

describe('T-0.5.3 · спрайт патогена', () => {
  it('кэш запечённых тел выселяет по LRU на потолке 512', () => {
    // Потолок выписан литералом ART §4.3 («LRU, cap 512»), а не импортирован из модуля: тест,
    // читающий число у проверяемого кода, зелен при любом его сдвиге.
    const CAP = 512;

    // Кэш `GraphicsContext` живёт на модуле и переживает `it`, поэтому утверждения ниже мерялись бы
    // от чужого наполнения: любая запись, попавшая в него раньше, сдвигает момент первого выселения
    // внутрь цикла. Явный сброс снимает зависимость от порядка тестов в файле и от того, кто ещё
    // импортирует модуль, — вместо комментария «этот тест стоит первым».
    resetPathogenContextCache();

    const keys = new Set<number>();
    for (let i = 0; i <= CAP; i++) keys.add(visualKey(probe(i)));
    expect(keys.size, 'у CAP + 1 пробных штаммов ключи различны').toBe(CAP + 1);

    // Ровно CAP штаммов в кэше: выселять ещё нечего.
    const first = node(buildPathogenView(probe(0), pal, 0), 'body').context;
    const second = node(buildPathogenView(probe(1), pal, 0), 'body').context;
    for (let i = 2; i < CAP; i++) buildPathogenView(probe(i), pal, 0);
    expect(node(buildPathogenView(probe(0), pal, 0), 'body').context, 'на CAP штаммах выселения нет').toBe(first);

    // Обращение выше — попадание, и оно переставляет первый штамм в конец очереди. Поэтому
    // CAP + 1-й штамм выселяет ВТОРОЙ: LRU выкидывает давно не встречавшегося, а не давно
    // положенного (при FIFO выселился бы самый частый — первый).
    buildPathogenView(probe(CAP), pal, 0);
    expect(node(buildPathogenView(probe(0), pal, 0), 'body').context, 'LRU держит недавно виденный').toBe(first);
    expect(node(buildPathogenView(probe(1), pal, 0), 'body').context, 'CAP + 1-й выселил давний').not.toBe(second);
  });

  it('два генома одной корзины делят GraphicsContext', () => {
    // `hp` 1,0 и 1,4 лежат в одной корзине внутреннего диска (ART §4.1: «0,8–1,5»), остальные гены
    // равны, значит квантованный геном совпадает целиком — и ключ, и запечённая картинка.
    const same = [genome({ hp: 1000 }), genome({ hp: 1400 })];
    expect(same[0], 'геномы пары различны до квантования').not.toEqual(same[1]);

    const views = same.map((g) => buildPathogenView(g, pal, 0));

    // Ключ — готовый `visualKey` ядра (T-0.2.2), а не собственный хэш представления: своя
    // корзинарность развела бы кэш спрайта с мини-фенотипами карт мутаций.
    expect(views[0].key).toBe(visualKey(same[0]));
    expect(views[1].key).toBe(visualKey(same[1]));
    expect(views[0].key).toBe(views[1].key);

    // Контекст — ТОТ ЖЕ объект, а не равный по содержимому: ради этого он и кэшируется.
    expect(node(views[0], 'body').context).toBe(node(views[1], 'body').context);

    // Проверка не холостая: `hp` 2,0 — уже другая корзина («1,5–2,5»), и контекст обязан быть свой.
    const other = buildPathogenView(genome({ hp: 2000 }), pal, 0);
    expect(other.key).not.toBe(views[0].key);
    expect(node(other, 'body').context).not.toBe(node(views[0], 'body').context);
  });

  it('диск hp и три сектора стойкостей запечены в общий контекст', () => {
    // Дикий тип фазы 0: `size` заперт на 1,0 → r = 10 px, `armor_shell` заперт на 0 → кольцо 1 px,
    // `camouflage` заперт на 0 → alpha 1,0 (ART §4.1, GDD §7.7).
    const cases: { name: string; genes: Partial<Record<GeneName, number>>; drawing: string[] }[] = [
      {
        name: 'диск «1,5–2,5» = 0,60r, сектор на треть, на две трети и целиком',
        genes: { hp: 2000, resist_kinetic: 200, resist_oxidative: 400, resist_enzymatic: 600 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          // Каждая дуга начинается НА ОБОДЕ, в точке `(r·cos(from), r·sin(from))`, а не в центре
          // тела: старт в центре — это спица от сердцевины к началу сектора.
          'stroke moveTo(10,0)+arc(0,0,10,0,40) kinetic a1 w1',
          'stroke moveTo(-5,8.660254)+arc(0,0,10,120,200) oxidative a1 w1',
          'stroke moveTo(-5,-8.660254)+arc(0,0,10,240,360) enzymatic a1 w1',
          'fill moveTo(undefined,undefined)+circle(0,0,6) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'диск «≤0,8» = 0,30r, стойкости ниже 0,1 — сектор пуст',
        genes: { hp: 500 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          'fill moveTo(0,0)+circle(0,0,3) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'диск «>2,5» = 0,75r, стойкость ≥0,55 — весь сектор',
        genes: { hp: 4000, resist_kinetic: 800 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          'stroke moveTo(10,0)+arc(0,0,10,0,120) kinetic a1 w1',
          'fill moveTo(undefined,undefined)+circle(0,0,7.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        // Корзины `camouflage` — вторая таблица прозрачности тела (ART §4.1: «<0,1: 1,0 · 0,1–0,4:
        // 0,8 · 0,4–0,7: 0,6 · ≥0,7: 0,5»), и все случаи выше проверяют ровно её первый элемент:
        // у дикого типа ген заперт на 0 (§7.7). Без случая на каждую корзину перестановка двух
        // соседних значений остаётся зелёной, а на поле даёт патогена-невидимку с T-1.12.
        // Значения взяты НИЖНИМИ границами корзин ART, поэтому сдвиг самой границы виден тоже.
        //
        // Альфа стоит ТОЛЬКО на теле: псевдокод ART §4.3 передаёт её одному `fillCircle(lobe, …)`,
        // а диск и контур получают свой стиль. Вторая прозрачность была бы решением про игру,
        // принятым молча (гаснет ли сердцевина вместе с телом — вопрос владельца канала, T-2.25);
        // контур по той же причине не светлеет, хотя строка §4.1 этого просит: насколько именно —
        // не сказано нигде. Ген заперт §7.7, и до T-2.25 разница ненаблюдаема.
        name: 'camouflage «0,1–0,4»: тело гаснет до alpha 0,8, диск и контур — нет',
        genes: { camouflage: 100 },
        drawing: [
          'fill circle(0,0,10) enemy a0.8',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          'fill moveTo(0,0)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'camouflage «0,4–0,7»: alpha 0,6',
        genes: { camouflage: 400 },
        drawing: [
          'fill circle(0,0,10) enemy a0.6',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          'fill moveTo(0,0)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'camouflage «≥0,7»: alpha 0,5',
        genes: { camouflage: 700 },
        drawing: [
          'fill circle(0,0,10) enemy a0.5',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1',
          'fill moveTo(0,0)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        // Корзины `armor_shell` — таблица толщины кольца (ART §4.1: «0–2: 1 px · 3–9: 2 px · 10–19:
        // 3,5 px · 20–30: 5 px»), и у дикого типа ген заперт на 0 так же, как `camouflage`: случаи
        // выше проверяют её первый элемент и при `size` 2,0 — его же, умноженный на масштаб.
        // Значения 3, 10 и 20 — первые числа отрезков ART, то есть сдвиг границы виден тоже.
        //
        // В каждом случае стоит сектор стойкости: та же толщина обводит три сектора (`ringWidth`),
        // то есть перепутанная корзина ломает не только канал `armor_shell`, но и читаемость трёх
        // стойкостей — второго канала дальтоник-дублирования §14.5.
        name: 'armor_shell «3–9»: кольцо и сектор по 2 px',
        genes: { armor_shell: 3, resist_kinetic: 800 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w2',
          'stroke moveTo(10,0)+arc(0,0,10,0,120) kinetic a1 w2',
          'fill moveTo(undefined,undefined)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'armor_shell «10–19»: кольцо и сектор по 3,5 px',
        genes: { armor_shell: 10, resist_kinetic: 800 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w3.5',
          'stroke moveTo(10,0)+arc(0,0,10,0,120) kinetic a1 w3.5',
          'fill moveTo(undefined,undefined)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        name: 'armor_shell «20–30»: кольцо и сектор по 5 px',
        genes: { armor_shell: 20, resist_kinetic: 800 },
        drawing: [
          'fill circle(0,0,10) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w5',
          'stroke moveTo(10,0)+arc(0,0,10,0,120) kinetic a1 w5',
          'fill moveTo(undefined,undefined)+circle(0,0,4.5) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,10) enemyDark a1 w1.5',
        ],
      },
      {
        // Все размеры ART записаны при `size = 1,0` и «масштабируются с `r`»: при `size` 2,0 радиус
        // тела 20 px, и вместе с ним удваиваются толщина кольца (и секторов) и радиус диска
        // `0,60r` = 12. На дикого типа этот перевод единиц не наблюдаем — `size` заперт §7.7.
        name: 'при size 2,0 кольцо, секторы и диск масштабируются вместе с телом',
        genes: { size: 2000, hp: 2000, resist_kinetic: 200, resist_oxidative: 400, resist_enzymatic: 600 },
        drawing: [
          'fill circle(0,0,20) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,20) enemyDark a1 w2',
          'stroke moveTo(20,0)+arc(0,0,20,0,40) kinetic a1 w2',
          'stroke moveTo(-10,17.320508)+arc(0,0,20,120,200) oxidative a1 w2',
          'stroke moveTo(-10,-17.320508)+arc(0,0,20,240,360) enzymatic a1 w2',
          'fill moveTo(undefined,undefined)+circle(0,0,12) enemy a1',
          'stroke moveTo(0,0)+circle(0,0,20) enemyDark a1 w3',
        ],
      },
    ];

    for (const one of cases) {
      const view = buildPathogenView(genome(one.genes), pal, 0);
      expect(drawingOf(node(view, 'body')), one.name).toEqual(one.drawing);
    }

    // Сектор стойкости — не тон тела: D250 развёл базовый цвет врага и янтарный `oxidative`.
    expect(pal.oxidative).not.toBe(pal.enemy);

    // Углы секторов и привязка «ген → сектор» живут в контенте (`gene:resist_*.visual.sectorDeg`),
    // а в представлении лежит их копия: `quantizeForVisual` контента не принимает, а
    // `buildPathogenView` получает палитру, но не `ContentIndex`. Копия сверяется с первым
    // экземпляром — иначе правка сектора в балансе разойдётся с картинкой молча. Тот же приём у
    // ядра: `CHOKE_PAUSE_EDGES` против `flagThreshold` (`packages/core/src/genome/quantize.ts`).
    expect(
      RESIST_SECTORS.map((sector) => content.genes[sector.gene].id),
      'секторы кольца — три гена стойкости в порядке возрастания угла',
    ).toEqual(['gene:resist_kinetic', 'gene:resist_oxidative', 'gene:resist_enzymatic']);
    for (const sector of RESIST_SECTORS) {
      const gene = content.genes[sector.gene];
      expect([sector.fromDeg, sector.toDeg], `сектор ${gene.id} — тот же, что в genes.json`).toEqual(
        gene.visual.sectorDeg,
      );
    }
  });

  it('число, длина и наклон жгутиков читаются по узлу appendages', () => {
    // ART §4.1: `speed` 1,3 — корзина «1,2–1,6», три жгутика; длина `6 + 6·(1,3−0,6)` = 10,2 px;
    // `path_preference` +0,4 — наклон `15°·0,4` = 6°. Жгутики расходятся от тела радиуса 10 px.
    const three = buildPathogenView(genome({ speed: 1300, path_preference: 400 }), pal, 0);
    const parts = flagella(node(three, 'appendages'));
    expect(parts).toHaveLength(3);
    for (const [i, expected] of [6, 126, 246].entries()) {
      expect(parts[i].baseRadius, 'жгутик растёт от обода тела').toBeCloseTo(10, 6);
      expect(parts[i].length, 'длина 6 + 6·(v−0,6)').toBeCloseTo(10.2, 6);
      expect(parts[i].angleDeg, 'наклон 15°·v от местного нуля').toBeCloseTo(expected, 6);
      // Стиль отростка проверяется теми же литералами, что и запечённый контур: тело патогена
      // красится ролью «Враг», а его контур и отростки — тёмным тоном врага (D250, ART §4.3).
      // Красить их ролью «Союзник» значило бы красить патогена цветом башен игрока.
      expect(parts[i].role, 'отросток обведён тёмным тоном врага').toBe('enemyDark');
      expect(parts[i].width, 'толщина линии 1 px при size = 1,0').toBe(1);
    }

    // Состав и ПОРЯДОК детей — контракт дерева (ART §4.3: «тело → оболочка → паттерн → отростки →
    // сердцевина → иконки», приоритеты слоёв GDD §9.2). Метки выписаны строками: по ним T-0.5.4 и
    // T-0.11.4 находят узлы. Сердцевина в фазе 0 пуста, но узел обязан стоять на своём месте —
    // ради этого он и заведён, и `getChildByLabel` к порядку безразличен.
    expect(three.root.children.map((one) => one.label)).toEqual(['body', 'appendages', 'nucleus']);

    // `speed` 0,8 — корзина «<0,9», один жгутик длиной `6 + 6·0,2` = 7,2 px; `path_preference` −1,0 —
    // наклон −15°, то есть 345° в приведённом виде.
    const one = buildPathogenView(genome({ speed: 800, path_preference: -1000 }), pal, 0);
    const single = flagella(node(one, 'appendages'));
    expect(single).toHaveLength(1);
    expect(single[0].length).toBeCloseTo(7.2, 6);
    expect(single[0].angleDeg).toBeCloseTo(345, 6);

    // Ряд ART §4.1 «<0,9: 1 жгутик · 0,9–1,2: 2 · 1,2–1,6: 3 · ≥1,6: 4» — ВСЕ четыре корзины, а не
    // два конца. Одна корзина на тест не наблюдает ни таблицу, ни формулу числа: `min(q + 1, 3)`
    // ломает только верхнюю корзину, `q === 1 ? 1 : q + 1` — только вторую, и обе подсадки живут,
    // пока середина ряда не проверена. `speed` не заперт (гены 0–7 мутируют, §7.7) и по D95 доходит
    // до 2,0, то есть до верхней корзины: это главный канал существа на поле.
    //
    // Значения взяты НИЖНИМИ границами отрезков ART, поэтому сдвиг самой границы виден тоже, а
    // длина `6 + 6·(v − 0,6)` считается на каждой из них: перестановка ряда длин или правка
    // множителя красит ту же таблицу. Углы — равномерный развод по ободу при нулевом наклоне.
    const bySpeed: { name: string; speed: number; length: number; angles: number[] }[] = [
      { name: '«<0,9»: 1 жгутик, длина 6', speed: 600, length: 6, angles: [0] },
      { name: '«0,9–1,2»: 2 жгутика, длина 7,8', speed: 900, length: 7.8, angles: [0, 180] },
      { name: '«1,2–1,6»: 3 жгутика, длина 9,6', speed: 1200, length: 9.6, angles: [0, 120, 240] },
      { name: '«≥1,6»: 4 жгутика, длина 12', speed: 1600, length: 12, angles: [0, 90, 180, 270] },
    ];
    for (const row of bySpeed) {
      const grown = flagella(node(buildPathogenView(genome({ speed: row.speed }), pal, 0), 'appendages'));
      expect(
        grown.map((flagellum) => Number(flagellum.angleDeg.toFixed(6))),
        `${row.name}: число и развод по ободу`,
      ).toEqual(row.angles);
      for (const flagellum of grown) expect(flagellum.length, `${row.name}: длина`).toBeCloseTo(row.length, 6);
    }

    // Нижняя граница отрезка `speed` — не литерал теста, а `gene:speed.min` контента: то же число
    // стоит константой формулы ART §4.1 `6 + 6·(v − 0,6)`, и разъехаться молча они не должны.
    // Сдвиг `min` в балансе обязан красить строку выше, а не менять длину жгутиков всей популяции.
    expect(
      toStorage(content.genes[GENE.speed].min, content.genes[GENE.speed].scale),
      'нижняя граница `speed` контента — та же, от которой ART отсчитывает длину',
    ).toBe(bySpeed[0].speed);

    // Отростки живут на ЭКЗЕМПЛЯРЕ, а не в общем контексте: у пары геномов одной корзины ключ и
    // запечённое тело совпадают, а длина жгутика берётся из сырого гена и остаётся разной.
    const slow = buildPathogenView(genome({ speed: 1000 }), pal, 0);
    const fast = buildPathogenView(genome({ speed: 1100 }), pal, 0);
    expect(slow.key).toBe(fast.key);
    expect(node(slow, 'body').context).toBe(node(fast, 'body').context);
    expect(flagella(node(slow, 'appendages'))[0].length).toBeCloseTo(8.4, 6);
    expect(flagella(node(fast, 'appendages'))[0].length).toBeCloseTo(9, 6);

    // Длина и толщина отростка записаны ART при `size = 1,0` и масштабируются вместе с телом: при
    // `size` 2,0 радиус 20 px, длина 10,2 · 2 = 20,4 px, линия 2 px. Без этого множителя жгутики
    // остались бы прежними и у крупного существа начали бы визуально пропадать.
    const big = flagella(node(buildPathogenView(genome({ size: 2000, speed: 1300 }), pal, 0), 'appendages'));
    expect(big).toHaveLength(3);
    for (const [i, expected] of [0, 120, 240].entries()) {
      expect(big[i].baseRadius, 'жгутик растёт от обода тела r = 20').toBeCloseTo(20, 6);
      expect(big[i].length, 'длина масштабируется вместе с телом').toBeCloseTo(20.4, 6);
      expect(big[i].width, 'толщина линии масштабируется вместе с телом').toBe(2);
      expect(big[i].angleDeg, 'наклон 15°·v от местного нуля').toBeCloseTo(expected, 6);
    }

    // Отростки есть на LOD 0 и 1, и только LOD 2 не строит динамическую часть вовсе (ART §4.3).
    // Сам уровень детализации заводит T-1.13, но ветка живёт здесь с первого дня, и сдвиг её
    // границы виден только этой парой утверждений — на одном конце диапазона он незаметен.
    const lod1 = buildPathogenView(genome({ speed: 1300 }), pal, 1);
    const lod2 = buildPathogenView(genome({ speed: 1300 }), pal, 2);
    expect(lod1.root.getChildByLabel('appendages'), 'LOD 1 — с отростками').not.toBeNull();
    expect(lod2.root.getChildByLabel('appendages'), 'LOD 2 — только запечённое тело').toBeNull();
    expect(lod2.root.children.map((one) => one.label)).toEqual(['body']);

    // Поле `lod` — часть контракта `PathogenView`: по нему T-1.13 будет решать пересборку вида, и
    // подменённая константа уехала бы туда незамеченной.
    expect(buildPathogenView(genome({ speed: 1300 }), pal, 0).lod).toBe(0);
    expect(lod1.lod).toBe(1);
    expect(lod2.lod).toBe(2);
  });

  it('tick ставит вид в позицию и разворачивает жгутики против направления', () => {
    const view = buildPathogenView(genome({ speed: 1000 }), pal, 0);
    const appendages = node(view, 'appendages');

    view.tick(16, { x: 128, y: 64, dirX: 0, dirY: 1, state: 1, ageTicks: 0 });
    expect(view.root.position.x).toBe(128);
    expect(view.root.position.y).toBe(64);
    // Корень не поворачивается: углы секторов стойкостей — второй канал дальтоник-дублирования
    // (§14.5), и поворот тела развернул бы их вместе с телом.
    expect(view.root.rotation).toBe(0);
    // Жгутики тянутся ПРОТИВ движения: направление «вниз» (90°) разворачивает узел на 270°.
    expect(normalizeDeg(appendages.rotation * DEG)).toBeCloseTo(270, 6);

    // Нулевое направление не портит поворот: существо стоит (`dormant`, `waiting`), а не исчезает с
    // экрана из-за `NaN` в повороте.
    view.tick(16, { x: 130, y: 64, dirX: 0, dirY: 0, state: 1, ageTicks: 1 });
    expect(normalizeDeg(appendages.rotation * DEG)).toBeCloseTo(270, 6);

    // Поворот — ПРИСВАИВАНИЕ, а не накопление. `tick` зовётся каждый кадр (T-0.5.4, лок-степ
    // T-0.5.5), и при `+=` тот же вектор движения крутил бы жгутики на 60 оборотов в секунду:
    // существо визуально вращалось бы вместо того, чтобы тянуть отростки за собой. Двух тиков для
    // этого мало — первый идёт от нуля и даёт верный угол при любом из двух способов; красит
    // разницу только ВТОРОЙ тик с тем же ненулевым направлением.
    view.tick(16, { x: 132, y: 64, dirX: 0, dirY: 1, state: 1, ageTicks: 2 });
    expect(normalizeDeg(appendages.rotation * DEG), 'тот же вектор — тот же угол').toBeCloseTo(270, 6);

    // И смена направления доводит поворот до нового значения, а не докручивает от прежнего:
    // движение вправо (0°) разворачивает узел на 180°.
    view.tick(16, { x: 134, y: 64, dirX: 1, dirY: 0, state: 1, ageTicks: 3 });
    expect(normalizeDeg(appendages.rotation * DEG), 'новый вектор — новый угол').toBeCloseTo(180, 6);

    // Позиция ставится БЕЗУСЛОВНО, а не только там, где есть динамическая часть: на LOD 2 отростков
    // нет вовсе (ART §4.3), а `PathogenView.tick` на уровень детализации не смотрит. Вид, который
    // двигают вместе с жгутиками, остался бы на LOD 2 в точке (0,0) поля.
    const flat = buildPathogenView(genome({ speed: 1300 }), pal, 2);
    flat.tick(16, { x: 128, y: 64, dirX: 0, dirY: 1, state: 1, ageTicks: 0 });
    expect(flat.root.position.x, 'LOD 2 двигается так же').toBe(128);
    expect(flat.root.position.y, 'LOD 2 двигается так же').toBe(64);

    // Позиция НЕ округляется до целого пикселя. `interpolate(pb, alpha)` (D130, T-0.5.4) выдаёт
    // дробные позиции между тиками N−1 и N, и округление отменило бы весь слой сглаживания —
    // 60 кадров на 20 тиков превратились бы в скачки по пикселю. Заодно это фиксирует единицу
    // измерения `CreatureViewState.x/y`: пиксели поля, а не целочисленные единицы ядра.
    view.tick(16, { x: 128.5, y: 64.25, dirX: 0, dirY: 1, state: 1, ageTicks: 4 });
    expect(view.root.position.x, 'дробная позиция доезжает как есть').toBeCloseTo(128.5, 6);
    expect(view.root.position.y, 'дробная позиция доезжает как есть').toBeCloseTo(64.25, 6);
  });
});
