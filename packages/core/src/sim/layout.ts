/**
 * Расстановка игрока и её элементы (GDD §17.5).
 *
 * Файл принадлежит T-0.2.3: таблица «Скелет репозитория» закрепляет за ним `Layout`,
 * `TowerInstance`, `BarrierInstance`, `ZoneInstance`, `Lvl` и `TargetPriority`, и все шесть имён —
 * день 2. T-0.2.1 открывает его одним именем — `TargetPriority`, — потому что оно нужно ей раньше:
 * это enum `priority` схемы `tower.schema.json` (§24.3) и поле `TowerData`, а `TowerData` грузится
 * сегодня. Объявить его вторым экземпляром в `content/index.ts` нельзя: тогда в одном пакете
 * оказались бы два типа с одним именем, и бочка ядра перестала бы собираться на T-0.2.3.
 *
 * Правило для T-0.2.3, когда она допишет сюда остальные пять имён: из этого файла нет импортов
 * значений — только типов. `content/index.ts` импортирует отсюда `TARGET_PRIORITIES` как значение,
 * и обратный импорт значения замкнул бы цикл модулей.
 */

/**
 * Приоритет цели — enum `priority` схемы §24.3 в порядке схемы: восемь режимов, которые
 * переключает игрок (RU-подписи фиксированы, C4), плюс девятый `none` — «башня цель не выбирает»,
 * без подписи и без переключателя (D168). Девятый нужен прототипной `mast_cell`, у которой в
 * колонке «Приоритет» C4 стоит «—», и трём башням фаз 1–2.
 *
 * Перечень объявлен массивом, а тип выведен из него: загрузчику контента нужны обе формы —
 * значения, по которым строка JSON сужается до перечисления, и сам тип, — а две независимые копии
 * списка разъехались бы молча (пропуск `none` в массиве уронил бы загрузку `mast_cell`).
 */
export const TARGET_PRIORITIES = [
  'first',
  'last',
  'highest_hp',
  'lowest_hp',
  'fastest',
  'most_grouped',
  'marked_first',
  'unmarked_first',
  'none',
] as const;

/** Тип поля `priority` башни — девять значений `TARGET_PRIORITIES` (D168). */
export type TargetPriority = (typeof TARGET_PRIORITIES)[number];

/**
 * Числовой код приоритета — индекс в `TARGET_PRIORITIES`, то есть порядок C4 и §6.3: `first` 0 …
 * `unmarked_first` 7, `none` 8 (D176).
 *
 * Код уезжает в колонку `priority` башни, а с T-0.2.5 — в `hashState`: перестановка задним числом
 * обесценит реплеи и золотые фикстуры, не изменив в игре ничего. Отдельной таблицы кодов нет
 * намеренно — она была бы второй копией порядка, которая разъезжается молча.
 */
export function targetPriorityCode(priority: TargetPriority): number {
  return TARGET_PRIORITIES.indexOf(priority);
}

/** Уровень ветки улучшения: 0 — не куплена, 1 и 2 — уровни (§17.5, §6.2). */
export type Lvl = 0 | 1 | 2;

/**
 * Расстановка игрока — объявление §17.5 дословно. Биом хранится **id**, а не данными: тот же
 * `Layout` уходит в реплей и в Worker, а `BiomeData` собирается из контента (C6, §8.17).
 */
export interface Layout {
  /** id в `content.biomes` — с префиксом пространства (D37). */
  biome: string;
  towers: TowerInstance[];
  barriers: BarrierInstance[];
  zones: ZoneInstance[];
}

/** Поставленная башня — объявление §17.5 дословно. */
export interface TowerInstance {
  id: number;
  /** id типа башни в `content.towers` (`"tower:macrophage"`, D37). */
  type: string;
  x: number;
  y: number;
  /** Ветка A: уровень 0–2. */
  a: Lvl;
  /** Ветка B: уровень 0–2. */
  b: Lvl;
  priority: TargetPriority;
  /** HP башни (300, §6). */
  hp: number;
  /** 200 = 10 с отключения после обнуления HP от `toxin` (§6.2). */
  disabledTicks: number;
  /** Вложенные АТФ: продажа возвращает 70%, перестановка стоит 15% (C8). */
  invested: number;
}

/** Барьер `fibroblast` — объявление §17.5 дословно. HP 400 / 800 / 1600 по ветке A (§6.2). */
export interface BarrierInstance {
  id: number;
  x: number;
  y: number;
  hp: number;
  a: Lvl;
  b: Lvl;
}

/** Зона (`edema`, `fever_zone`) — тип заведён заранее: сами зоны приходят после EA (D24, §17.5). */
export interface ZoneInstance {
  id: string;
  x: number;
  y: number;
  wavesLeft: number;
}
