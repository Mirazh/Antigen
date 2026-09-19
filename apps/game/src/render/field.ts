/**
 * Статика поля: плитки клеток, барьеры и силуэты четырёх прототипных башен (ART §2.1, GDD §5.1).
 *
 * Рисуется один раз на постройку, а не каждый кадр: всё, что меняется в тике, живёт слоями
 * `creatures` и `icons` (ART §4.3). Цвета приходят готовыми числами из `Palette` — второго
 * экземпляра HEX в этом файле нет, иначе переключение направления на T-0.11.1 покрасило бы поле
 * наполовину.
 *
 * Геометрия силуэтов снята с `docs/art/mockups/mockup-infographic.svg` — канон C22 объявляет мокап
 * фикстурой значений, и при расхождении правится файл, а не спецификация, — но снята не целиком, и
 * это оговаривается, а не выдаётся за перенос «как есть». Из мокапа взяты центры и радиусы фигур;
 * клетка мокапа 32 px, то есть ровно `CELL_PX`, поэтому координаты переносятся без пересчёта. Сборка
 * контура своя: мокап рисует `t-macrophage` одним union-путём с единым внешним контуром, а здесь
 * тело и три ложноножки — четыре отдельно обведённые окружности, и внутренние дуги контура видны.
 * Соединительная дуга трёх долей `t-neutrophil` (`M-5,2 Q-2,-6 0,-4 Q2,-6 5,2`) не рисуется вовсе.
 * Белая заливка тел `#FFFFFF` заменена ролью «Фон»: белый ролью палитры D139 не является, а второго
 * экземпляра HEX в этом файле нет.
 */
import type { BiomeData, ContentIndex, Layout } from '@antigen/core';
import { CellType } from '@antigen/core';
import { Container, Graphics } from 'pixi.js';

import { CELL_PX } from './app';
import type { Palette } from './palette';

/**
 * Бледность строимой клетки: тот же тон ткани при `fill-opacity` 0,45 (ART §2.1, строка «Ткань,
 * строимая»). Различие нужно не для красоты: вся панель строительства T-0.5.7 стоит на том, что
 * игрок видит, куда можно ставить, а силуэт башни обязан читаться на этой клетке.
 */
const BUILDABLE_ALPHA = 0.45;

/** Толщина контура башни — 2 px в цвете союзника (ART §2.1). */
const TOWER_STROKE = 2;

/** Заливка клетки: цвет и прозрачность. */
interface CellFill {
  color: number;
  alpha: number;
}

/**
 * Цвет клетки по её типу (C3, §5.1).
 *
 * Клетка под башней красится тоном строимой: башня стоит только на `buildable` (§5.2), а её силуэт
 * ложится сверху отдельным объектом. Барьер красится тоном стенки — он и есть стенка, поставленная
 * игроком (ART §1: «`barrier` — цвет стенки биома»).
 *
 * @param type код клетки из `cells`
 * @param pal палитра направления
 */
function cellFill(type: number, pal: Palette): CellFill {
  switch (type) {
    case CellType.wall:
    case CellType.barrier:
      return { color: pal.wall, alpha: 1 };
    case CellType.tissue:
      return { color: pal.tissue, alpha: 1 };
    case CellType.buildable:
    case CellType.tower:
      return { color: pal.tissue, alpha: BUILDABLE_ALPHA };
    case CellType.spawn_vessel:
      return { color: pal.ally, alpha: 1 };
    case CellType.core_organ:
      return { color: pal.danger, alpha: 1 };
    default:
      throw new Error(`field: неизвестный тип клетки ${type}`);
  }
}

/**
 * Залить поле биома: одна плоская заливка на клетку, без линий сетки (ART §2.1).
 *
 * Вход и ядро отдельных объектов не получают, и это отступление от §2.1, а не следствие из неё:
 * проза раздела просит у входа синюю «трубку» с тонкой стрелкой, а у ядра — контур органа 2×2.
 * Контракт карточки даёт этой функции ровно одну плоскую заливку на клетку по `CellType`, и он
 * исполняется буквально: входы и ядро остаются клетками, различимыми ролями «Союзник» и
 * «Опасность», а трубку со стрелкой и контур органа 2×2 день 5 не рисует. Отступление записано
 * строкой в `docs/agents/phase0-day5-log.md`. Подпись-выноска «Ядро · 840» к нему не относится
 * вовсе — выноски отданы E3.4 полем «Не входит».
 *
 * @param g графика слоя `field`
 * @param biome биом забега: его `cells` и стороны
 * @param pal палитра направления
 */
export function drawField(g: Graphics, biome: BiomeData, pal: Palette): void {
  for (let y = 0; y < biome.height; y++) {
    for (let x = 0; x < biome.width; x++) {
      const fill = cellFill(biome.cells[y * biome.width + x], pal);
      g.rect(x * CELL_PX, y * CELL_PX, CELL_PX, CELL_PX).fill(fill);
    }
  }
}

/**
 * Силуэт одной башни в координатах её клетки: центр в нуле, как в мокапе.
 *
 * Четыре прототипные формы §2.1: `macrophage` — круг с тремя ложноножками, `neutrophil` —
 * трёхдольчатое ядро в круге, `complement` — цепочка из трёх колец, `mast_cell` — круг с
 * гранулами-точками. Восемь башен фаз 1–2 своих силуэтов ещё не имеют (T-2.29) и рисуются кругом:
 * отсутствие формы — не повод ронять кадр, в отличие от неизвестного типа башни.
 *
 * @param g графика башни
 * @param type id типа башни с префиксом пространства (D37)
 * @param pal палитра направления
 */
function drawTowerShape(g: Graphics, type: string, pal: Palette): void {
  const body = (radius: number): Graphics =>
    g.circle(0, 0, radius).fill(pal.bg).stroke({ width: TOWER_STROKE, color: pal.ally });

  switch (type) {
    case 'tower:macrophage':
      // Три ложноножки на ободе тела через 120°, первая под 30°, радиус выступа 5. Центры — обмер
      // `t-macrophage`: дуги `A5,5` мокапа сходятся к (9,56; 5,49), (−9,56; 5,49) и (0; −10,9), то
      // есть к радиусу 11 под 30°, 150° и 270°. Знак `y` не вкус: тёмное ядро-эллипс мокапа смещено
      // вниз, на 1 px в ту же сторону, куда смотрят две нижние ложноножки.
      body(11);
      for (const [x, y] of [
        [9.5, 5.5],
        [-9.5, 5.5],
        [0, -11],
      ]) {
        g.circle(x, y, 5).fill(pal.bg).stroke({ width: TOWER_STROKE, color: pal.ally });
      }
      g.ellipse(0, 1, 5, 3.5).fill(pal.ally);
      return;
    case 'tower:neutrophil':
      body(13);
      for (const [x, y] of [
        [-5.5, 2],
        [0, -4],
        [5.5, 2],
      ]) {
        g.circle(x, y, 3.2).fill(pal.ally);
      }
      return;
    case 'tower:complement':
      for (const x of [-9, 0, 9]) {
        g.circle(x, 0, 6.5).fill(pal.bg).stroke({ width: TOWER_STROKE, color: pal.ally });
      }
      g.circle(0, 0, 2).fill(pal.ally);
      return;
    case 'tower:mast_cell':
      body(13);
      for (const [x, y] of [
        [6, 0],
        [4.2, 4.2],
        [0, 6],
        [-4.2, 4.2],
        [-6, 0],
        [-4.2, -4.2],
        [0, -6],
        [4.2, -4.2],
        [0, 0],
      ]) {
        g.circle(x, y, 1.7).fill(pal.ally);
      }
      return;
    default:
      body(13);
      return;
  }
}

/**
 * Разложить расстановку игрока по слою поля: барьеры плиткой, башни силуэтами.
 *
 * Барьеры идут первыми и красятся тоном стенки биома: они перекрывают клетку целиком, и башня,
 * поставленная рядом, обязана лежать поверх. Контейнер очищается не здесь — им владеет вызывающая
 * сторона, потому что на слое `field` лежат ещё и плитки.
 *
 * @param c контейнер слоя `field`
 * @param layout расстановка игрока (§17.5)
 * @param content индекс контента: по нему сверяется тип башни
 * @param pal палитра направления
 */
export function drawTowers(c: Container, layout: Layout, content: ContentIndex, pal: Palette): void {
  for (const barrier of layout.barriers) {
    const g = new Graphics();
    g.rect(barrier.x * CELL_PX, barrier.y * CELL_PX, CELL_PX, CELL_PX).fill(pal.wall);
    c.addChild(g);
  }

  for (const tower of layout.towers) {
    if (content.towers[tower.type] === undefined) {
      throw new Error(`field: башня «${tower.type}» не найдена в контенте`);
    }
    const g = new Graphics();
    drawTowerShape(g, tower.type, pal);
    // Центр клетки: силуэты мокапа нарисованы вокруг нуля, а не от её угла.
    g.position.set((tower.x + 0.5) * CELL_PX, (tower.y + 0.5) * CELL_PX);
    c.addChild(g);
  }
}
