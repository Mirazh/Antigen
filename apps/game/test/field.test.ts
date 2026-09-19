/**
 * T-0.5.2 · статика поля: таблица цветов клеток, раскладка плиток, барьеры и четыре силуэта башен.
 *
 * Проверяется состав инструкций `GraphicsContext`, а не картинка: `Application.init()` под jsdom не
 * встаёт («CanvasRenderer is not yet implemented»), но `Graphics` живёт и без рендерера, и всё, ради
 * чего карточка называет §2.1 и §16, лежит именно в инструкциях — цвет клетки, её координата,
 * радиусы примитивов силуэта. Тот же способ чтения предписан T-0.5.3 для `drawStatic`.
 *
 * Инструкция проецируется в строку без потерь: действие (`fill` или `stroke`), имя примитива, ВСЕ
 * его числа, роль цвета, прозрачность и толщина обводки. Сверяется список целиком, одним `toEqual`,
 * а не счётчиком и не выборочным полем, и это не аккуратность ради аккуратности — каждый из трёх
 * пропусков стоил зелёной мутации. «Заливок ровно семь» зелено на обводке, дописанной к каждой
 * плитке, то есть на сетке линий поверх всего поля, прямо запрещённой контрактом. Описание без
 * альфы зелено на теле башни, залитом `alpha: 0`, от которого на поле остаются одни контуры.
 * Описание без толщины обводки зелено на красном ореоле барьера в шесть пикселей, залезающем на
 * четыре соседние клетки. Лишняя, потерянная и перекрашенная команда рисования видны одинаково.
 *
 * Все три вида ошибок, которые здесь ловятся, немы по определению: перепутанные роли палитры
 * («вход = опасность, ядро = союзник»), перепутанный индекс клетки (`y × height + x` на поле 24×16
 * остаётся в границах массива) и потерянная ветка силуэта (счётчик детей слоя не меняется, потому
 * что силуэт рисуется в ту же `Graphics`).
 *
 * Эталонные числа выписаны литералами. Импортировать из проверяемого модуля нельзя ни альфу
 * строимой клетки, ни радиусы: тест, читающий ответ у кода, зелен при любой его правке.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import type { BiomeData, BiomeJson, ContentIndex, GeneJson, Layout, TowerJson, TuningJson } from '@antigen/core';
import { CellType, loadContent, protoLayout } from '@antigen/core';
import { Container, Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';

import { CELL_PX } from '../src/render/app';
import { drawField, drawTowers } from '../src/render/field';
import type { Palette } from '../src/render/palette';
import { loadPalette } from '../src/render/palette';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});
const biome = content.biomes['biome:bloodstream'];
const pal = loadPalette(paletteJson);

/**
 * Тон плитки по коду клетки в записи проекции: роль палитры и прозрачность.
 *
 * Таблица C3 выписана здесь целиком и литералами — это эталон, а не пересказ кода. Альфа 0,45 снята
 * с мокапа `palette-infographic.svg` (ART §2.1, строка «Ткань, строимая»), и на ней стоит вся панель
 * строительства T-0.5.7: игрок обязан видеть, куда можно ставить. Клетка под башней красится тоном
 * строимой, барьер — тоном стенки (ART §1: «`barrier` — цвет стенки биома»).
 *
 * Перестановка ролей местами — та самая ошибка, ради которой карточка называет §16 («цвет = тип
 * урона»): игрок увидел бы вход угрозой, а цель — дружественным объектом.
 */
const CELL_TONE: Record<number, string> = {
  [CellType.wall]: 'wall a1',
  [CellType.tissue]: 'tissue a1',
  [CellType.buildable]: 'tissue a0.45',
  [CellType.spawn_vessel]: 'ally a1',
  [CellType.core_organ]: 'danger a1',
  [CellType.barrier]: 'wall a1',
  [CellType.tower]: 'tissue a0.45',
};

/** Примитив пути внутри инструкции: имя команды `Graphics` и её аргументы (последний — матрица). */
interface PathStep {
  action: string;
  data: unknown[];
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
 * Прочитать инструкции графики в форме, удобной утверждениям.
 *
 * Типы Pixi объявляют `data` объединением по виду инструкции, и сужать его здесь нечем: тесту нужны
 * ровно два поля — стиль и путь, — а они есть и у заливки, и у обводки.
 *
 * @param g графика, в которую рисовал проверяемый код
 */
function steps(g: Graphics): DrawStep[] {
  return g.context.instructions.map((one) => {
    const data = one.data as unknown as {
      style: { color: number; alpha: number; width?: number };
      path: { instructions: PathStep[] };
    };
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
 * Имя роли палитры по её числу: отчёт обязан называть роль, а не «0x1f6fb2 не равно 0xb3261e».
 *
 * `enemyDark` в таблице нет намеренно — он равен роли «UI / текст» тем же числом, и обратный поиск
 * на нём неоднозначен; статика поля его не рисует.
 *
 * @param color число `0xRRGGBB` из инструкции
 * @param palette палитра направления
 */
function roleOf(color: number, palette: Palette): string {
  const roles: (keyof Palette)[] = [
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

/**
 * Описать одну инструкцию строкой «действие, примитив со всеми числами, роль цвета, альфа, толщина».
 *
 * Проекция без потерь: из инструкции в строку уходит всё, чем она отличается от соседней, — и
 * действие (`fill` против `stroke`), и каждое число примитива, и стиль целиком. Выборочное поле
 * зеленит подсадку: описание без центра оставляет три кольца `complement`, сведённые в одну точку,
 * «тремя кругами радиуса 6,5»; без альфы — невидимую заливку `alpha: 0`; без толщины — обводку в
 * шесть пикселей там, где ART §2.1 просит два.
 *
 * Матрица примитива из описания выпадает: Pixi приписывает её каждой фигуре последним аргументом, и
 * на статике поля она всегда единичная — числа, которые ставит проверяемый код, идут до неё.
 *
 * Фигура в инструкции обязана быть ровно одна. `moveTo` Pixi ставит сам — после каждой заливки путь
 * начинается заново с текущей точки, — а вот вторая ФИГУРА под той же заливкой означает, что Pixi
 * закрасит весь накопленный путь: лишний круг радиуса 40, дописанный в тело башни, вырос бы диском
 * поверх четырёх соседних клеток, а описание одного шага пути этого не заметило бы.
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
  const width = step.width === undefined ? '' : ` w${step.width}`;
  return `${step.action} ${prim.action}(${numbers.join(',')}) ${roleOf(step.color, pal)} a${step.alpha}${width}`;
}

/**
 * Описать все команды рисования графики по порядку.
 *
 * Порядок — часть контракта, а не деталь: обводка кладётся поверх своей заливки, а тёмное ядро
 * `macrophage` — поверх тела. Списком, а не множеством, поэтому и перестановка видна.
 *
 * @param g графика, в которую рисовал проверяемый код
 */
function drawingOf(g: Graphics): string[] {
  return steps(g).map(describeStep);
}

/**
 * Биом-заглушка под таблицу цветов: `drawField` читает только стороны и `cells`.
 *
 * Остальные поля `BiomeData` (маршрутные метки, входы, ядро, ориентиры) заливке не нужны, и
 * подставлять их значило бы уверять, что она их читает.
 *
 * @param width ширина в клетках
 * @param height высота в клетках
 * @param cells коды клеток построчно
 */
function biomeStub(width: number, height: number, cells: number[]): BiomeData {
  return { id: 'biome:stub', width, height, cells: Uint8Array.from(cells) } as BiomeData;
}

/**
 * Расстановка с одной башней заданного типа и без барьеров.
 *
 * @param type id типа башни с префиксом пространства (D37)
 */
function oneTower(type: string): Layout {
  return {
    biome: biome.id,
    towers: [{ id: 0, type, x: 3, y: 5, a: 0, b: 0, priority: 'first', hp: 300, disabledTicks: 0, invested: 0 }],
    barriers: [],
    zones: [],
  };
}

describe('статика поля', () => {
  it('цвет и прозрачность клетки заданы её типом', () => {
    // Семь кодов C3 подряд: таблица `cellFill` закрывается поимённо, а не «цвет не равен соседнему».
    const strip = [
      CellType.wall,
      CellType.tissue,
      CellType.buildable,
      CellType.spawn_vessel,
      CellType.core_organ,
      CellType.barrier,
      CellType.tower,
    ];
    const g = new Graphics();
    drawField(g, biomeStub(strip.length, 1, strip), pal);

    // Сверяется весь состав команд рисования, а не одни заливки: контракт карточки даёт `drawField`
    // «одну плоскую заливку на клетку по `CellType`, без линий сетки» (ART §2.1), и обводка,
    // дописанная к каждой плитке, — это и есть сетка линий поверх всего поля.
    expect(drawingOf(g), 'по одной плоской заливке на клетку и ничего сверх: линий сетки нет').toEqual(
      strip.map((type, i) => `fill rect(${i * CELL_PX},0,${CELL_PX},${CELL_PX}) ${CELL_TONE[type]}`),
    );

    // Вход и ядро различимы не только ролями: одинаковый цвет у них означал бы поле, на котором не
    // видно, откуда идут патогены и куда.
    expect(pal.ally).not.toBe(pal.danger);
    // Испорченный код клетки роняет кадр, а не рисует поле наполовину (P2).
    expect(() => drawField(new Graphics(), biomeStub(1, 1, [99]), pal)).toThrow('99');
  });

  it('плитка каждой клетки лежит на своём месте карты', () => {
    // Биом неквадратный, и это условие проверки: на 24×16 индекс `y × height + x` остаётся в
    // границах массива (15 × 16 + 23 = 263 < 384), поэтому перекос карты нем — исключения нет, а
    // плитки молча берут чужие типы клеток.
    expect(biome.width).not.toBe(biome.height);

    const g = new Graphics();
    drawField(g, biome, pal);

    // Эталон — вся карта целиком: плитка на каждой клетке, со своим тоном и на своих координатах.
    // Две плитки на одной клетке этим же `toEqual` красные — вместе с ними обязательно пропадает
    // чья-то чужая.
    const expected: string[] = [];
    for (let y = 0; y < biome.height; y++) {
      for (let x = 0; x < biome.width; x++) {
        const tone = CELL_TONE[biome.cells[y * biome.width + x]];
        expected.push(`fill rect(${x * CELL_PX},${y * CELL_PX},${CELL_PX},${CELL_PX}) ${tone}`);
      }
    }

    // Списки сортируются перед сверкой: плитки не перекрываются, поэтому порядок обхода — по строкам
    // или по столбцам — картинки не меняет и контрактом не является. Состав при этом сверяется
    // целиком: лишняя команда рисования и потерянная клетка видны и здесь.
    expect(drawingOf(g).sort(), 'карта: плитка на каждой клетке своим тоном и на своём месте').toEqual(expected.sort());
  });

  it('башня встаёт в центр своей клетки', () => {
    const c = new Container();
    const layout = protoLayout(content, biome);
    drawTowers(c, layout, content, pal);

    expect(layout.towers.length).toBeGreaterThan(0);
    expect(c.children).toHaveLength(layout.towers.length);
    for (let i = 0; i < layout.towers.length; i++) {
      const tower = layout.towers[i];
      // Полклетки — это не украшение: силуэты мокапа нарисованы вокруг нуля, и без сдвига башня
      // висит углом на стыке четырёх клеток. Перестановка осей на этом же утверждении красная.
      expect(c.children[i].position.x, `${tower.type} (${tower.x}, ${tower.y}): x`).toBe((tower.x + 0.5) * CELL_PX);
      expect(c.children[i].position.y, `${tower.type} (${tower.x}, ${tower.y}): y`).toBe((tower.y + 0.5) * CELL_PX);
    }
    // Условие проверки: хотя бы одна башня стоит вне диагонали. На клетке с x = y перестановка осей
    // даёт те же два числа, и утверждения выше зелены при любой из них.
    expect(
      layout.towers.some((tower) => tower.x !== tower.y),
      'на расстановке из одних диагональных клеток перестановка осей неразличима',
    ).toBe(true);
  });

  it('каждый прототипный силуэт нарисован своими примитивами', () => {
    // Абсолютные числа силуэтов сняты с мокапа, чья клетка — 32 px; связь с размером клетки поля
    // держит это утверждение, а не комментарий: при `CELL_PX = 16` башни вылезли бы за свою клетку,
    // а все эталоны ниже остались бы зелёными.
    expect(CELL_PX, 'силуэты обмерены по мокапу с клеткой 32 px').toBe(32);

    // Числа — обмер `docs/art/mockups/mockup-infographic.svg`: центры и радиусы сняты с узлов
    // `t-macrophage`, `t-neutrophil`, `t-complement`, `t-mast_cell`. Ветка, выпавшая из `switch`,
    // схлопывается в круг радиуса 13 по умолчанию и не меняет ни числа детей слоя, ни одного
    // другого наблюдаемого признака.
    //
    // Заливка и обводка идут одним списком в порядке рисования: контур ложится поверх своей заливки,
    // а тёмное ядро `macrophage` — поверх тела, и перестановка этих команд местами закрасила бы одно
    // другим. Толщина контура — 2 px в цвете союзника (ART §2.1): без него плоская заливка не
    // читается на ткани, а залитая тоном «Фон» ложноножка не читается вовсе.
    const expected: Record<string, string[]> = {
      // Круг с тремя ложноножками и тёмным ядром-эллипсом (ART §2.1). Ложноножки стоят на ободе
      // тела через 120°, первая — под 30°: в мокапе дуги радиуса 5 сходятся к центрам (9,56; 5,49),
      // (−9,56; 5,49) и (0; −10,9), то есть ровно радиус 11 под 30°, 150° и 270°.
      'tower:macrophage': [
        'fill circle(0,0,11) bg a1',
        'stroke circle(0,0,11) ally a1 w2',
        'fill circle(9.5,5.5,5) bg a1',
        'stroke circle(9.5,5.5,5) ally a1 w2',
        'fill circle(-9.5,5.5,5) bg a1',
        'stroke circle(-9.5,5.5,5) ally a1 w2',
        'fill circle(0,-11,5) bg a1',
        'stroke circle(0,-11,5) ally a1 w2',
        'fill ellipse(0,1,5,3.5) ally a1',
      ],
      // Трёхдольчатое ядро в круге.
      'tower:neutrophil': [
        'fill circle(0,0,13) bg a1',
        'stroke circle(0,0,13) ally a1 w2',
        'fill circle(-5.5,2,3.2) ally a1',
        'fill circle(0,-4,3.2) ally a1',
        'fill circle(5.5,2,3.2) ally a1',
      ],
      // Цепочка из трёх колец и точка в центре: центры −9, 0 и 9 и есть цепочка, при общем центре
      // остаётся одно кольцо.
      'tower:complement': [
        'fill circle(-9,0,6.5) bg a1',
        'stroke circle(-9,0,6.5) ally a1 w2',
        'fill circle(0,0,6.5) bg a1',
        'stroke circle(0,0,6.5) ally a1 w2',
        'fill circle(9,0,6.5) bg a1',
        'stroke circle(9,0,6.5) ally a1 w2',
        'fill circle(0,0,2) ally a1',
      ],
      // Круг с девятью гранулами-точками: восемь по окружности радиуса 6 через 45° и одна в центре.
      'tower:mast_cell': [
        'fill circle(0,0,13) bg a1',
        'stroke circle(0,0,13) ally a1 w2',
        'fill circle(6,0,1.7) ally a1',
        'fill circle(4.2,4.2,1.7) ally a1',
        'fill circle(0,6,1.7) ally a1',
        'fill circle(-4.2,4.2,1.7) ally a1',
        'fill circle(-6,0,1.7) ally a1',
        'fill circle(-4.2,-4.2,1.7) ally a1',
        'fill circle(0,-6,1.7) ally a1',
        'fill circle(4.2,-4.2,1.7) ally a1',
        'fill circle(0,0,1.7) ally a1',
      ],
    };

    for (const type of Object.keys(expected).sort()) {
      const c = new Container();
      drawTowers(c, oneTower(type), content, pal);
      expect(drawingOf(c.children[0] as Graphics), `${type}: состав силуэта`).toEqual(expected[type]);
    }

    // Все четыре силуэта различны: иначе перестановка двух веток местами прошла бы молча.
    const drawn = Object.keys(expected).map((type) => expected[type].join('|'));
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  it('барьеры красятся тоном стенки и ложатся под башни', () => {
    // Расстановка собрана руками: `protoLayout` возвращает `barriers: []`, и на ней ветка барьеров
    // не исполняется ни разу — дефект любой формы прошёл бы незамеченным.
    const layout: Layout = {
      ...oneTower('tower:macrophage'),
      barriers: [
        { id: 0, x: 2, y: 7, hp: 400, a: 0, b: 0 },
        { id: 1, x: 8, y: 1, hp: 400, a: 0, b: 0 },
      ],
    };

    const c = new Container();
    drawTowers(c, layout, content, pal);
    expect(c.children).toHaveLength(3);

    for (let i = 0; i < layout.barriers.length; i++) {
      const barrier = layout.barriers[i];
      // Барьеры идут первыми: они перекрывают клетку целиком, и башня рядом обязана лежать поверх.
      // Сверяется весь состав команд: барьер — ровно одна плитка своей клетки тоном стенки биома
      // (ART §1: «`barrier` — цвет стенки биома»), он и есть стенка, поставленная игроком. Обводка,
      // дописанная к плитке, вылезла бы за её края на соседние клетки чужой ролью.
      expect(
        drawingOf(c.children[i] as Graphics),
        `барьер ${barrier.id}: одна заливка клетки тоном стенки и ничего сверх`,
      ).toEqual([`fill rect(${barrier.x * CELL_PX},${barrier.y * CELL_PX},${CELL_PX},${CELL_PX}) wall a1`]);
    }

    // Третий ребёнок — башня: порядок в слое и есть контракт перекрытия.
    expect(c.children[2].position.x).toBe((layout.towers[0].x + 0.5) * CELL_PX);
  });

  it('неизвестный тип башни роняет кадр, а известный без силуэта — нет', () => {
    expect(() => drawTowers(new Container(), oneTower('tower:нет-такой'), content, pal)).toThrow('tower:нет-такой');

    // Обратная ветка `default`: башня фаз 1–2 с настоящим id силуэта ещё не имеет (T-2.29) и
    // рисуется кругом. Две ветки по умолчанию — разные, и путать их нельзя: отсутствие формы не
    // повод ронять кадр, испорченный контент — повод.
    const future: ContentIndex = {
      ...content,
      towers: { ...content.towers, 'tower:nk_cell': content.towers['tower:macrophage'] },
    };
    const c = new Container();
    drawTowers(c, oneTower('tower:nk_cell'), future, pal);
    expect(drawingOf(c.children[0] as Graphics), 'башня без силуэта — круг по умолчанию').toEqual([
      'fill circle(0,0,13) bg a1',
      'stroke circle(0,0,13) ally a1 w2',
    ]);
  });
});
