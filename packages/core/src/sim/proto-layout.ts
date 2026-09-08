/**
 * Эталонная расстановка прототипа — одна на всех, кто её просит (T-0.2.6).
 *
 * До этой карточки расстановку из четырёх прототипных башен собирали вручную и каждая задача
 * по-своему: `benchLayout` (T-0.2.7), вход `buildExplainInput` (T-0.4.2) и `buildParityCase`
 * (T-0.5.8) берут её отсюда и своих копий не строят. Расстановка — часть измерения: два разных
 * набора башен дают два разных «≥300 симуляций в секунду» (§17.8), поэтому источник у неё один.
 *
 * **Чего эта расстановка не решает.** Она не про баланс: вопрос «какая расстановка держит утечку у
 * нижней границы» — это T-0.3.9 и её собственная фикстура `fixtures/layouts/static-bloodstream.json`.
 * На `bloodstream` четыре башни встают сплошным блоком в ряду 1 — над северным коридором, — и южный
 * вход (0, 13) не накрыт ни одной клеткой: половина волны доходит до ядра, ни разу не попав под
 * огонь. Это следствие правила «первые клетки `buildable`», а не недосмотр, и менять его вправе
 * только тот, кто перепишет и правило, и все фикстуры, которые на нём стоят.
 *
 * **Что здесь заморожено.** Порядок «тип башни → клетка»: он задаёт и порядок слотов в
 * `SimState.towers`, то есть `hashState` и `hashWaveEnd` (§17.4, D107), и порядок индексов
 * телеметрии `deathsByTower` (C6). После первой золотой фикстуры дня 10 (T-0.10.3) перестановка
 * обесценит реплеи, не изменив в игре ничего. Закреплено тестом
 * `packages/core/test/sim.test.ts` — «protoLayout ставит четыре прототипные башни…».
 */

import type { BiomeData } from '../content/biome';
import type { ContentIndex } from '../content/index';
import { CellType, makeGrid } from '../grid/grid';
import { canPlace } from '../grid/can-place';
import type { Layout, TowerInstance } from './layout';

/**
 * Четыре прототипные башни в порядке таблицы C4 (`Прото` = да): макрофаг, нейтрофил, комплемент,
 * тучная клетка. Тот же порядок у стартового арсенала §6.2 и у записей `towers.json`.
 *
 * Список записан здесь, а не выведен фильтром `prototype === true` по `content.towers`: обход
 * объекта без явной сортировки запрещён (§17.2), а сортировка по ключу дала бы порядок
 * `complement, macrophage, mast_cell, neutrophil` — алфавит вместо таблицы C4. Порядок замерзает в
 * хэше (см. шапку файла), поэтому он взят из документа, а не из порядка записей файла контента.
 */
export const PROTO_TOWER_IDS: readonly string[] = [
  'tower:macrophage',
  'tower:neutrophil',
  'tower:complement',
  'tower:mast_cell',
];

/**
 * Эталонная расстановка: по одной башне каждого из четырёх прототипных типов на первых клетках
 * `buildable` в порядке возрастания индекса клетки (`i = y × width + x`, C3).
 *
 * Состав выбран мной — документами он не задан, — а правило обхода взято у карточки дословно.
 * Клетки перебираются по возрастанию индекса, а не по расстоянию до ядра, по маршруту или по
 * столбцам: любое другое прочтение «первых клеток» даёт другую расстановку, другой `hashWaveEnd` и
 * другое число `bench`.
 *
 * Клетка проверяется `canPlace` (§5.2) и пропускается, если постройка на ней перекрыла бы путь от
 * ядра хотя бы к одному входу. На `bloodstream` ни одна из четырёх клеток не пропускается (ряд 1 —
 * тупиковая полоса вдоль коридора ряда 2), то есть проверка ничего не меняет, — она стоит здесь
 * потому, что эталонная расстановка обязана быть **допустимой** расстановкой: `applyBuildAction`
 * (T-0.5.6) отверг бы недопустимую, и фикстура, которую нельзя построить в игре, ничего не мерила
 * бы. Проверка идёт по уже поставленным башням: клетка помечается `tower` сразу, поэтому четвёртая
 * проверяется на сетке с тремя башнями.
 *
 * Уровни веток нулевые, приоритет и HP — из данных типа башни, `invested` — её цена: расстановка
 * выглядит так, как если бы игрок купил четыре башни и ничего не улучшал (§6.2, C8).
 *
 * @param content индекс контента: из него берутся данные типов башен
 * @param biome биом расстановки; `Layout.biome` хранит его id (§17.5)
 * @returns расстановка из ровно четырёх башен, без барьеров и зон
 */
export function protoLayout(content: ContentIndex, biome: BiomeData): Layout {
  const grid = makeGrid(biome);
  const towers: TowerInstance[] = [];

  for (let cell = 0; cell < grid.cells.length && towers.length < PROTO_TOWER_IDS.length; cell++) {
    if (grid.cells[cell] !== CellType.buildable) continue;
    if (!canPlace(grid, cell)) continue;

    const type = PROTO_TOWER_IDS[towers.length];
    const data = content.towers[type];
    if (data === undefined) throw new Error(`protoLayout: башня «${type}» не найдена в контенте`);
    towers.push({
      id: towers.length,
      type,
      x: cell % grid.width,
      y: Math.trunc(cell / grid.width),
      a: 0,
      b: 0,
      priority: data.priority,
      hp: data.hp,
      disabledTicks: 0,
      invested: data.cost,
    });
    // Клетка занята: следующая `canPlace` считает путь уже с этой башней.
    grid.cells[cell] = CellType.tower;
  }

  if (towers.length < PROTO_TOWER_IDS.length) {
    throw new Error(`protoLayout: на биоме «${biome.id}» нашлось ${towers.length} клеток под четыре прототипные башни`);
  }
  return { biome: biome.id, towers, barriers: [], zones: [] };
}
