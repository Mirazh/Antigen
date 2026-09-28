/**
 * Башни: выбор цели, конвейер урона, периодика, поле замедления и оценка `dpsEffective`
 * (GDD §6.1, §6.3, канон C4; D77, D78, D82, D84–D88, D106, D112, D162, D181, D182, D183).
 *
 * Четыре прототипные башни — четыре вопроса, которые игрок задаёт популяции. Здесь лежит механика
 * ответа: кого башня выбирает, сколько снимает после стойкостей и оболочки, что делает башня, у
 * которой урона нет вовсе, и что за поле она при этом кладёт на клетки.
 *
 * **Порядок конвейера удара фиксирован** (§6.1, C4): стойкость применяется до оболочки, оболочка
 * вычитается последней, `max(1, …)` закрывается ПОСЛЕ вычитания. Обратный порядок даёт
 * правдоподобные числа и ломает всю контр-логику: проверочный пример «20 kinetic против стойкости
 * 0.5 и оболочки 10» даёт 1 только при этом порядке (при обратном — 5, при `max` до вычитания — 0).
 *
 * **Часы** (D78): периодический урон — при `tick % 10 == 0`, перевыбор цели — при `tick % 5 == 0`,
 * и оба отсчитываются от тика 0 волны; кулдаун удара — персональный счётчик башни. Сами `tick %`
 * стоят в тике (T-0.2.5), здесь — работа, которую он на этих тиках зовёт, и константы интервалов,
 * чтобы копий числа не завелось две.
 *
 * **Что этот модуль НЕ делает.** Не пишет событий: `TOWER_SHOT` и `HIT` пишет тик (T-0.2.5),
 * `applyDamage` отдаёт ему только число — поле `a` записи `HIT`. Не считает телеметрию. Не знает
 * улучшений ветвей A и B и бонусов `mult_permille` от башен фаз 1–2 (фаза 1): в фазе 0
 * `mult_permille = 1000` и `Σ rateBonus = 0`. Не знает меток, приманки и маскировки в utility-
 * формуле §6.3 — гены заперты (§7.7), и в фазе 0 все три слагаемых тождественно нулевые, поэтому
 * ранг по приоритету башни определяет выбор целиком.
 */

import type { ContentIndex, DamageType, TowerData, TowerEffect } from '../content/index';
import type { Genome } from '../genome/genome';
import { GENE } from '../genome/genome';
import type { Grid } from '../grid/grid';
import { clamp, roundHalfUp } from '../math/int';
// Тиков в секунде — общая константа шага §17.2: множитель `× 20 / hitTicks` формулы D88.
import { TICKS_PER_SECOND } from '../math/time';
import type { Layout, TowerInstance } from './layout';
import { TARGET_PRIORITIES } from './layout';
import type { SimState } from './state';
import { CreatureColumn, CreatureState, SPAWN_STRIDE, SpawnColumn, TowerColumn } from './state';

/** Периодический урон начисляется раз в 10 тиков (D78, C4). */
export const PERIODIC_INTERVAL_TICKS = 10;

/** Плановый перевыбор цели — раз в 5 тиков (D78, §6.3). */
export const RETARGET_INTERVAL_TICKS = 5;

/**
 * Множитель приведения периодического источника к тем же двадцати тикам, что и ударная часть
 * (D183): `periodic` начисляется раз в 10 тиков, `dpsEffective` считается за 20, то есть
 * `20 / 10 = 2`.
 *
 * Значение стоит готовым, а не считается из двух констант выше: правило §17.2 «таблицы-константы в
 * рантайме не вычисляются» — то же, по которому в ядре лежат готовыми `SIZE_MUL_PERMILLE` и восемь
 * векторов направлений.
 */
const PERIODIC_PER_SECOND = 2;

/**
 * Единиц остатка периодического урона в одном HP (D314): начисление раз в 10 тиков — половина
 * секундного `dps`, а `mult_permille × (1000 − resist_eff)` несёт ещё два множителя тысячи, то есть
 * `2 × 1000 × 1000`.
 */
export const PERIODIC_UNITS_PER_HP = 2_000_000;

/** Клетка — 1024 мировых единицы (C3, §17.2). */
const CELL_UNITS = 1024;

/** Потолок стойкости — 800 ‰ (§6.1: `clamp(resist_type − markPenalty, 0, 800)`). */
const RESIST_MAX_PERMILLE = 800;

/** `mult_permille = 1000 + Σ бонусов`; в фазе 0 бонусов нет (§6.1, «Не входит» карточки T-0.2.4). */
const MULT_BASE_PERMILLE = 1000;

/**
 * Соседство приоритета `most_grouped` — одна клетка (C4: «больше соседей в 1 клетке»).
 *
 * Закреплено D184: радиус одной клетки (1024 единицы, граница включительно), живые существа кроме
 * самого кандидата. Радиус, а не «та же клетка сетки»: приоритет существует ради площадного удара
 * нейтрофила (R 0.75 клетки, D84), и радиус приближает число задетых целей, тогда как клетка сетки
 * даёт ноль для двух существ, стоящих вплотную по разные стороны границы. Ничью разрешает меньший
 * `id` — одно правило на все девять приоритетов (D192, §17.2, D77).
 */
const GROUP_NEIGHBOR_UNITS = CELL_UNITS;

/**
 * Запечённая на старт волны расстановка — то, что читает цена клетки (C3, §5.3: «поля замедления и
 * страха запекаются на старт волны; во время волны поле не меняется»).
 *
 * Живёт полем `Grid`, потому что рабочая сетка — это и есть «карта с наложенной расстановкой»:
 * так `costK(grid, cell, k)` и `expectedDamage(grid, cell, k)` сохраняют сигнатуры контракта
 * T-0.1.6 и T-0.2.4, а сетка без расстановки (её строит `makeGrid` и по ней считается `distBase`)
 * получает пустое покрытие и башен не видит — ровно то, чего требует D77.
 *
 * Покрытие хранится в CSR: `coverStart[cell] … coverStart[cell + 1]` — отрезок в `coverTower` с
 * индексами башен в `Layout.towers`. Список башен на клетке короткий, а обход — линейный по
 * памяти; `Map` здесь был бы запрещён (§17.2 требует сортировки при обходе) и аллоцировал бы.
 */
export interface TowerField {
  /** Сильнейший источник замедления на клетке в промилле (D82, D181); длина — число клеток. */
  readonly slowPermille: Int32Array;
  /** Границы отрезков CSR; длина — число клеток + 1. */
  readonly coverStart: Int32Array;
  /** Индексы башен в `Layout.towers` по возрастанию внутри каждого отрезка. */
  readonly coverTower: Int32Array;
  /** Ссылка на `Layout.towers`: уровни веток и тип читает `dpsEffective`. */
  readonly instances: readonly TowerInstance[];
  /** Контент, из которого разобраны башни; `null` — сетка без расстановки. */
  readonly content: ContentIndex | null;
}

/**
 * Радиус башни в мировых единицах: клетки контента → 1024 единиц на клетку через единственную
 * функцию округления ядра (D81).
 *
 * Одна функция на весь пакет: `startWave` кладёт её квадрат в колонку `radiusSq` (§17.5, D106), а
 * запекание поля считает по ней же покрытие клеток. Две копии выражения разъехались бы на первом
 * дробном радиусе (`1.75` → 1792).
 */
export function towerRadiusUnits(data: TowerData): number {
  return roundHalfUp(data.radius * CELL_UNITS * 1000);
}

/** Эффект башни по виду или `undefined` (§24.3, D162). */
function effectOf(effects: readonly TowerEffect[], kind: TowerEffect['kind']): TowerEffect | undefined {
  for (const effect of effects) if (effect.kind === kind) return effect;
  return undefined;
}

/**
 * Индекс стойкости в `Phenotype.resist` по типу урона: порядок §7.6 — kinetic, oxidative,
 * enzymatic, signal. `−1` — у типа стойкости нет вовсе (`interferon`, `barrier`, `marker`, §6.1).
 *
 * `switch`, а не поиск в `DAMAGE_TYPES`: список типов лежит значением в `content/index.ts`, а этот
 * модуль импортирует оттуда только типы — иначе загрузка контента и загрузка башен образовали бы
 * цикл значений (см. шапку `flowfield.ts`).
 */
function resistIndexOf(type: DamageType): number {
  switch (type) {
    case 'damage:kinetic':
      return 0;
    case 'damage:oxidative':
      return 1;
    case 'damage:enzymatic':
      return 2;
    case 'damage:signal':
      return 3;
    default:
      return -1;
  }
}

/**
 * `armor_eff` таблицы §6.1: оболочка целиком для `kinetic`/`oxidative`, половина (с усечением) для
 * `enzymatic`, ноль для остальных типов. Пробитие 100 % улучшением `complement.a1` — фаза 1.
 */
function armorEffOf(armorShell: number, type: DamageType): number {
  switch (type) {
    case 'damage:kinetic':
    case 'damage:oxidative':
      return armorShell;
    case 'damage:enzymatic':
      return Math.trunc(armorShell / 2);
    default:
      return 0;
  }
}

/** Стойкость класса к типу урона в промилле, с потолком §6.1; `markPenalty` в фазе 0 — 0. */
function resistEffOf(resistPermille: number): number {
  return clamp(resistPermille, 0, RESIST_MAX_PERMILLE);
}

/**
 * Урон одного удара — формула §6.1 и C4 в редакции D314:
 * `max(1, roundHalfUp(trunc(base × mult_permille × (1000 − resist_eff) / 1000)) − armor_eff)`.
 *
 * Усечение — в милли-HP, округление — до целого HP: аргумент `roundHalfUp` в милли-единицах
 * (D158). Прежнее усечение до целого срезало единицу уже на 1 ‰ стойкости (12 → 11), и малая
 * стойкость, бесплатная и невидимая, отнимала у удара нейтрофила 8 % (D314). Три множителя целые и
 * меньше 2⁵³, поэтому произведение точно, а деление одно.
 */
export function strikeDamage(base: number, multPermille: number, resistEff: number, armorEff: number): number {
  return Math.max(1, roundHalfUp(Math.trunc((base * multPermille * (1000 - resistEff)) / 1000)) - armorEff);
}

/**
 * Периодический урон за одно начисление в единицах остатка — 1/2 000 000 HP (D314):
 * `dps × mult_permille × (1000 − resist_eff)`, раз в 10 тиков и **без** `armor_eff` (C4:
 * «периодический урон … `armor_shell` к нему не применяется, стойкости — применяются»).
 *
 * HP снимает не эта функция, а остаток существа (`applyPeriodic`): целая часть уходит, дробная ждёт
 * следующего начисления, пола `max(1, …)` нет. Прежнее `max(1, trunc(…))` на каждом начислении
 * держало горение нейтрофила на 1 HP при любой стойкости от 1 до 800 ‰ — ступень «0 или больше 0»
 * вместо пропорции.
 */
export function periodicUnits(dps: number, multPermille: number, resistEff: number): number {
  return dps * multPermille * (1000 - resistEff);
}

/**
 * Тиков между ударами с учётом скорострельности — D87: `max(1, roundHalfUp(hitTicks × 1000 /
 * (1000 + Σ rateBonus)))`.
 *
 * Единицы: `roundHalfUp` принимает **милли**-единицы (D158), а аргумент D87 — тики, поэтому
 * числитель домножен на 1000 ещё раз. При нулевых бонусах это тождественная операция
 * (`roundHalfUp(20 000 000 / 1000) = 20`), и именно на ней ловится перепутанная единица.
 *
 * При `hitTicks = 0` («удара нет»: поле, аура, стена — §24.3) формула даёт 1, и это канон, а не
 * недосмотр: внешний `max(1, …)` D87 исключений не знает, а D182 говорит только про ударную часть
 * `dpsEffective` — про период между ударами он не говорит ничего. Период у башни, которая не бьёт,
 * величина без смысла, поэтому «бьёт ли башня» проверяет ВЫЗЫВАЮЩАЯ сторона по `hitTicks === 0`
 * данных типа — ровно так, как это делает `dpsEffective` ниже, и так же обязан делать персональный
 * кулдаун удара в тике (D78, T-0.2.5): у `mast_cell` он не должен заводиться вовсе. Ранняя ветка
 * `return 0` здесь стояла и убрана: она расходилась с D87 на этом единственном входе, а ноль в
 * кулдауне читается как «стреляет каждый тик» — противоположность тому, что она хотела сказать.
 *
 * Сумма бонусов скорострельности от веток A/B и ауры `t_helper` — фаза 1.
 */
export function hitTicksEff(content: ContentIndex, tower: TowerInstance): number {
  const data = towerDataOf(content, tower);
  return Math.max(1, roundHalfUp((data.hitTicks * 1000 * 1000) / (1000 + rateBonusPermille())));
}

/** Σ бонусов скорострельности в промилле: в фазе 0 улучшений и ауры нет (§6.2, «Не входит»). */
function rateBonusPermille(): number {
  return 0;
}

/** Данные типа башни; отсутствие ключа — испорченный контент, а не отсутствующая башня. */
function towerDataOf(content: ContentIndex, tower: TowerInstance): TowerData {
  const data = content.towers[tower.type];
  if (data === undefined) throw new Error(`towers: башня «${tower.type}» не найдена в контенте`);
  return data;
}

/**
 * Оценка башни против класса генома — D88 в редакции D182, D183 и D314:
 *
 * ```
 * dpsEffective = ударная часть + Σ периодических источников
 * ударная часть = hitTicks > 0 ? trunc(strikeDamage(hitDamage) × 20 / hitTicks) : 0   // D182
 * периодический = roundHalfUp(trunc(dps × mult × (1000 − resist_eff) / 1000))       // D183, D314
 * ```
 *
 * Обе части — теми же формулами, что и тик (D314): удар — `strikeDamage`, горение — то же
 * количество единиц остатка, что прибавляют два начисления за двадцать тиков, округлённое до HP.
 *
 * `markPenalty = 0` (D88): оценка считается для непомеченного существа.
 *
 * **D182 — не мелочь.** Буквальная D88 на прототипной `mast_cell` (`hitTicks = 0`) делит на ноль и
 * даёт `Infinity`, который уезжает в `expectedDamage`, оттуда в `fear_penalty` и отравляет цену
 * каждой клетки поля. Схема башни разрешает `hitTicks = 0` явно — это штатный случай (поле, аура,
 * стена), а не край.
 *
 * **D183 — тоже.** Ударная часть приведена к секунде явным `× 20 / hitTicks`, периодическая — нет,
 * хотя начисляется вдвое реже. Без приведения нейтрофил даёт 14 вместо 16, и обе цифры выглядят
 * правдоподобно. Берётся номинальная длительность эффекта: простой между попаданиями не
 * учитывается — иначе оценка зависела бы от того, сколько времени цель провела под огнём.
 *
 * Тип периодического источника — тип урона самой башни: запись `effects[]` своего типа не несёт
 * (§24.3), а горение нейтрофила — `oxidative`, как и его удар (C4, C5 ген 3).
 */
export function dpsEffective(content: ContentIndex, tower: TowerInstance, g: Genome): number {
  const data = towerDataOf(content, tower);
  const resistIndex = resistIndexOf(data.damageType);
  const resistEff = resistIndex < 0 ? 0 : resistEffOf(resistOfGenome(g, resistIndex));
  const armorEff = armorEffOf(g[GENE.armor_shell], data.damageType);

  let total = 0;
  if (data.hitTicks > 0) {
    const strike = strikeDamage(data.hitDamage, MULT_BASE_PERMILLE, resistEff, armorEff);
    total += Math.trunc((strike * TICKS_PER_SECOND) / data.hitTicks);
  }
  const burn = effectOf(data.effects, 'burn');
  if (burn !== undefined && burn.dps !== undefined) {
    const units = PERIODIC_PER_SECOND * periodicUnits(burn.dps, MULT_BASE_PERMILLE, resistEff);
    total += roundHalfUp(Math.trunc((units * 1000) / PERIODIC_UNITS_PER_HP));
  }
  return total;
}

/** Ген стойкости по индексу таблицы `Phenotype.resist` (§7.6): kinetic, oxidative, enzymatic, signal. */
function resistOfGenome(g: Genome, resistIndex: number): number {
  switch (resistIndex) {
    case 0:
      return g[GENE.resist_kinetic];
    case 1:
      return g[GENE.resist_oxidative];
    case 2:
      return g[GENE.resist_enzymatic];
    default:
      return g[GENE.resist_signal];
  }
}

/**
 * Запечь расстановку в сетку: покрытие башнями и поле замедления (C3, §5.3).
 *
 * Зовётся один раз — из `startWave`, после `applyLayout` и до первого поля класса. Во время волны
 * ни покрытие, ни замедление не меняются: это требование детерминизма, а не оптимизация (§5.3).
 *
 * Покрытие считается по **центрам клеток** и включительно (D106): `dist² ≤ R²`, где обе величины —
 * в мировых единицах. Обход идёт по ограничивающему прямоугольнику радиуса, а не по всем клеткам:
 * башен на карте десятки, клеток сотни, и полный обход на каждую был бы 448 × N без нужды.
 *
 * Замедление берётся **максимумом**, а не суммой (D181 в редакции D82): две тучные клетки в одном
 * месте — обычная игра за 90 АТФ, и сумма удваивала бы штраф, которого в скорости существа нет.
 */
export function bakeTowerField(grid: Grid, layout: Layout, content: ContentIndex): void {
  const cells = grid.cells.length;
  const slowPermille = new Int32Array(cells);
  const coverStart = new Int32Array(cells + 1);
  const towers = layout.towers;

  // Первый проход: сколько башен накрывает каждую клетку. `coverStart[cell + 1]` заполняется
  // счётчиком, потом превращается в префиксную сумму — CSR строится без промежуточных списков.
  for (let t = 0; t < towers.length; t++) {
    const data = towerDataOf(content, towers[t]);
    const radiusUnits = towerRadiusUnits(data);
    const radiusSq = radiusUnits * radiusUnits;
    const reach = Math.trunc(radiusUnits / CELL_UNITS);
    const slow = towerSlowPermille(data);
    const x0 = Math.max(0, towers[t].x - reach);
    const x1 = Math.min(grid.width - 1, towers[t].x + reach);
    const y0 = Math.max(0, towers[t].y - reach);
    const y1 = Math.min(grid.height - 1, towers[t].y + reach);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - towers[t].x) * CELL_UNITS;
        const dy = (y - towers[t].y) * CELL_UNITS;
        if (dx * dx + dy * dy > radiusSq) continue;
        const cell = y * grid.width + x;
        coverStart[cell + 1]++;
        if (slow > slowPermille[cell]) slowPermille[cell] = slow;
      }
    }
  }

  for (let cell = 0; cell < cells; cell++) coverStart[cell + 1] += coverStart[cell];
  const coverTower = new Int32Array(coverStart[cells]);
  const cursor = new Int32Array(cells);

  // Второй проход тем же обходом: башни ложатся в отрезок клетки по возрастанию своего индекса в
  // `Layout.towers` — порядок стабилен и не зависит от геометрии (§17.2).
  for (let t = 0; t < towers.length; t++) {
    const data = towerDataOf(content, towers[t]);
    const radiusUnits = towerRadiusUnits(data);
    const radiusSq = radiusUnits * radiusUnits;
    const reach = Math.trunc(radiusUnits / CELL_UNITS);
    const x0 = Math.max(0, towers[t].x - reach);
    const x1 = Math.min(grid.width - 1, towers[t].x + reach);
    const y0 = Math.max(0, towers[t].y - reach);
    const y1 = Math.min(grid.height - 1, towers[t].y + reach);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x - towers[t].x) * CELL_UNITS;
        const dy = (y - towers[t].y) * CELL_UNITS;
        if (dx * dx + dy * dy > radiusSq) continue;
        const cell = y * grid.width + x;
        coverTower[coverStart[cell] + cursor[cell]] = t;
        cursor[cell]++;
      }
    }
  }

  grid.towerField = { slowPermille, coverStart, coverTower, instances: towers, content };
}

/**
 * Замедление, которое кладёт башня, в промилле: эффект `slow_field_permille` (D162, D105).
 *
 * Экспортирована, потому что тик (T-0.2.5) считает по ней `zoneTicksByTower`: `slowPermilleAt`
 * даёт максимум по клетке и башню назвать не может, а вторая копия перебора `effects[]` в
 * `sim/step.ts` разъехалась бы с этой при первом же новом источнике замедления.
 */
export function towerSlowPermille(data: TowerData): number {
  const effect = effectOf(data.effects, 'slow_field_permille');
  return effect !== undefined && effect.value !== undefined ? effect.value : 0;
}

/**
 * Сильнейший источник замедления на клетке в промилле (D82, D181).
 *
 * **Одна функция на две величины.** Из неё считается и `slow_penalty` цены клетки (`costK`,
 * §5.3), и фактическая скорость существа в поле (`speed × (1 − 0.35 · (1 − resist_signal))`, C5
 * ген 0) — ровно то, чего требует D181. Разные функции для этих двух мест и были пробелом G10:
 * поле вело существо в обход замедления, которого симуляция не применяла.
 *
 * Стойкость `resist_signal` здесь не учитывается: она класса, а не клетки, и её применяет
 * потребитель.
 */
export function slowPermilleAt(grid: Grid, cell: number): number {
  if (cell < 0 || cell >= grid.towerField.slowPermille.length) return 0;
  return grid.towerField.slowPermille[cell];
}

/**
 * Фенотип класса, которому принадлежит существо в слоте: `groupIndex` → запись очереди спавна →
 * номер класса поля → запечённый в `startWave` фенотип.
 *
 * Через очередь, а не через собственную таблицу: `SpawnColumn.classIndex` — единственное место,
 * где живёт соответствие «группа → класс», и вторая копия разъехалась бы молча.
 */
function phenotypeOf(state: SimState, creatureSlot: number): SimState['phenotypes'][number] {
  const groupIndex = state.creatures.columns[CreatureColumn.groupIndex][creatureSlot];
  const classIndex = state.spawnQueue[groupIndex * SPAWN_STRIDE + SpawnColumn.classIndex];
  return state.phenotypes[classIndex];
}

/**
 * Применить удар башни по существу и вернуть нанесённый урон — то же число, которое тик кладёт в
 * поле `a` записи `HIT` (§17.5, D94).
 *
 * `base` и `damageType` приходят снаружи: у площадного удара это тот же `hitDamage` башни, а у
 * улучшений фазы 1 — уже другой. HP клампится в ноль; смерть, осколки, споры и события — работа
 * тика (T-0.2.5), здесь только урон.
 *
 * Попадание башни с эффектом `burn` поджигает цель (D162). Повторное попадание по уже горящему
 * существу второго источника не заводит — закреплено D185: `burnTicks = max(текущий, 60)`,
 * `burnDps = max(текущий, новый)`.
 */
export function applyDamage(
  state: SimState,
  towerSlot: number,
  creatureSlot: number,
  base: number,
  damageType: DamageType,
): number {
  const phenotype = phenotypeOf(state, creatureSlot);
  const resistIndex = resistIndexOf(damageType);
  const resistEff = resistIndex < 0 ? 0 : resistEffOf(phenotype.resist[resistIndex]);
  const armorEff = armorEffOf(phenotype.armorShell, damageType);
  const damage = strikeDamage(base, MULT_BASE_PERMILLE, resistEff, armorEff);

  const hp = state.creatures.columns[CreatureColumn.hp];
  hp[creatureSlot] = Math.max(0, hp[creatureSlot] - damage);

  igniteBurn(state, towerSlot, creatureSlot);
  return damage;
}

/** Поджечь цель эффектом `burn` башни, если он у неё есть (D162; умолчание пункта 7, см. выше). */
function igniteBurn(state: SimState, towerSlot: number, creatureSlot: number): void {
  const data = towerDataOf(state.content, state.layout.towers[towerSlot]);
  const burn = effectOf(data.effects, 'burn');
  if (burn === undefined || burn.dps === undefined || burn.ticks === undefined) return;
  const ticksColumn = state.creatures.columns[CreatureColumn.burnTicks];
  const dpsColumn = state.creatures.columns[CreatureColumn.burnDps];
  ticksColumn[creatureSlot] = Math.max(ticksColumn[creatureSlot], burn.ticks);
  dpsColumn[creatureSlot] = Math.max(dpsColumn[creatureSlot], burn.dps);
}

/**
 * Начислить периодический урон всем горящим существам и вернуть суммарно снятые HP.
 *
 * Зовётся тиком при `tick % 10 == 0` (D78) — часы глобальные, от тика 0 волны, поэтому существо,
 * подожжённое на тике 7, получает первое начисление на тике 10. Обход — по возрастанию слота
 * (D75), как и весь остальной тик.
 *
 * Оболочка к периодике не применяется, стойкость применяется (C4, §6.1). Тип периодического урона
 * в фазе 0 один — `oxidative` (горение нейтрофила, единственный периодический источник прототипа):
 * ни NET-пятна, ни лужи, ни поля `mast_cell.b2`, ни зон в фазе 0 нет. Когда появится источник
 * другого типа, к колонкам горения добавится тип — сейчас его хранение было бы третьей колонкой,
 * тождественно равной константе.
 *
 * Необязательный `out` — буфер вызывающего, в который по индексу слота кладётся снятое HP
 * (T-0.2.5). Он нужен потому, что телеметрия ведётся **по группам**, а возвращаемая сумма группу
 * назвать не может; сам модуль телеметрию по-прежнему не считает (см. шапку файла). Буфер
 * заводится один раз в `startWave` и обнуляется вызывающим: аллокаций в тике нет (§17.2).
 *
 * И буфер, и сумма несут именно **снятое** HP, а не назначенное начисление: у существа с 1 HP
 * начисление 2 снимает один.
 *
 * Начисление копится в остатке существа `burnAcc` (D314): снимается целая часть, дробная ждёт
 * следующего начисления. Начисление, не набравшее целого HP, ничего не снимает — пола нет. Телеметрия тика кладёт это число в `damageTaken` — «поглощённый урон,
 * все источники» (§17.5), слагаемое `absorbed_n` приспособленности (§8.5).
 */
export function applyPeriodic(state: SimState, out?: Int32Array): number {
  const ticksColumn = state.creatures.columns[CreatureColumn.burnTicks];
  const dpsColumn = state.creatures.columns[CreatureColumn.burnDps];
  const accColumn = state.creatures.columns[CreatureColumn.burnAcc];
  const hp = state.creatures.columns[CreatureColumn.hp];
  const stateColumn = state.creatures.columns[CreatureColumn.state];
  let total = 0;

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    if (ticksColumn[slot] <= 0) continue;
    const creatureState = stateColumn[slot];
    if (creatureState === CreatureState.dead || creatureState === CreatureState.leaked) continue;

    const resistEff = resistEffOf(phenotypeOf(state, slot).resist[1]);
    const acc = accColumn[slot] + periodicUnits(dpsColumn[slot], MULT_BASE_PERMILLE, resistEff);
    const damage = Math.trunc(acc / PERIODIC_UNITS_PER_HP);
    accColumn[slot] = acc - damage * PERIODIC_UNITS_PER_HP;
    const before = hp[slot];
    hp[slot] = Math.max(0, before - damage);
    const absorbed = before - hp[slot];
    if (out !== undefined) out[slot] = absorbed;
    total += absorbed;

    ticksColumn[slot] = Math.max(0, ticksColumn[slot] - PERIODIC_INTERVAL_TICKS);
    if (ticksColumn[slot] === 0) dpsColumn[slot] = 0;
  }
  return total;
}

/**
 * Ключ ранжирования кандидата для приоритета башни: чем больше, тем лучше цель.
 *
 * §6.3 объявляет `priorityTerm` как ранг, нормированный в 0–100, и складывает его со слагаемыми
 * приманки, маскировки и метки. В фазе 0 все три слагаемых тождественно нулевые (гены `decoy`,
 * `camouflage` и метящие башни — фазы 1–2, §7.7), поэтому порядок кандидатов по нормированному
 * рангу и по сырому ключу совпадает клетка в клетку, а нормировка потеряла бы различимость целей
 * при более чем ста кандидатах. Нормировку и три слагаемых добавляет фаза 1 — вместе с генами,
 * которые их включают.
 *
 * Приоритет читается из **колонки** башни, а не из данных её типа: игрок меняет его бесплатно и во
 * время волны (§6.3), и живое значение лежит в `TowerColumn.priority` (оно же в хэше).
 */
export function priorityKey(state: SimState, towerSlot: number, creatureSlot: number): number {
  const priority = TARGET_PRIORITIES[state.towers.columns[TowerColumn.priority][towerSlot]];
  const columns = state.creatures.columns;
  switch (priority) {
    case 'first':
      // D77: метрика — базовое поле расстояния до ядра, одно на биом. Поле стоимостей класса не
      // годится: у каждого генома оно своё, и «ближе к ядру» означало бы разное для разных существ.
      return -state.distBase[columns[CreatureColumn.cell][creatureSlot]];
    case 'last':
      return state.distBase[columns[CreatureColumn.cell][creatureSlot]];
    case 'highest_hp':
      return columns[CreatureColumn.hp][creatureSlot];
    case 'lowest_hp':
      return -columns[CreatureColumn.hp][creatureSlot];
    case 'fastest':
      return columns[CreatureColumn.speed][creatureSlot];
    case 'most_grouped':
      return neighborCount(state, creatureSlot);
    case 'marked_first':
      // Вторичный ключ внутри группы «все мечены» / «все немечены» — `first` (C4, §6.3). Оба ключа
      // сложены в одно число: вес метки заведомо больше любого расстояния (448 клеток × 14).
      return (
        markWeight(columns[CreatureColumn.markedTicks][creatureSlot] > 0) -
        state.distBase[columns[CreatureColumn.cell][creatureSlot]]
      );
    case 'unmarked_first':
      return (
        markWeight(columns[CreatureColumn.markedTicks][creatureSlot] === 0) -
        state.distBase[columns[CreatureColumn.cell][creatureSlot]]
      );
    default:
      // `none` — башня цель не выбирает (D168); до `priorityKey` дело не доходит.
      return 0;
  }
}

/** Вес первичного ключа «мечено / не мечено»: больше любого расстояния по `distBase`. */
function markWeight(matches: boolean): number {
  return matches ? 1_000_000 : 0;
}

/**
 * Соседей у кандидата — живых существ, кроме него самого, в пределах одной клетки (см.
 * `GROUP_NEIGHBOR_UNITS`).
 *
 * Обход линейный по всем слотам: кандидатов в радиусе башни немного, но соседом может быть любое
 * существо волны. Профиль горячего цикла — T-0.2.8; если эта функция окажется в его списке,
 * лечится она счётчиком по клеткам, а не сменой правила.
 */
function neighborCount(state: SimState, creatureSlot: number): number {
  const columns = state.creatures.columns;
  const x = columns[CreatureColumn.x][creatureSlot];
  const y = columns[CreatureColumn.y][creatureSlot];
  const stateColumn = columns[CreatureColumn.state];
  let count = 0;
  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (slot === creatureSlot || state.occupied[slot] === 0) continue;
    const creatureState = stateColumn[slot];
    if (creatureState === CreatureState.dead || creatureState === CreatureState.leaked) continue;
    const dx = columns[CreatureColumn.x][slot] - x;
    const dy = columns[CreatureColumn.y][slot] - y;
    if (dx * dx + dy * dy <= GROUP_NEIGHBOR_UNITS * GROUP_NEIGHBOR_UNITS) count++;
  }
  return count;
}

/**
 * Достаёт ли башня зарывшихся: только `enzymatic` (C4, таблица «Типы урона» — кислота «поражает
 * зарывшихся»; C5 ген 15 — под землёй «kinetic/oxidative не попадают и не выбирают цель,
 * enzymatic ×1»).
 */
function reachesUndergroundOf(data: TowerData): boolean {
  return data.damageType === 'damage:enzymatic';
}

/**
 * Может ли башня с таким типом урона вообще тронуть существо в слоте — **одно** правило на два
 * места: выбор цели и список задетых площадным ударом.
 *
 * C5 ген 15 говорит про зарывшееся существо две вещи, а не одну: «kinetic/oxidative **не попадают
 * и не выбирают цель**». Вторая половина — фильтр `selectTarget`, первая — фильтр `aoeTargets`:
 * площадной удар цель не выбирает, но урон наносит, и без этой проверки нейтрофил снимал бы с
 * зарывшегося HP и поджигал бы его (`applyDamage` → `igniteBurn`), то есть кислота перестала бы
 * быть единственным прототипным ответом на `burrow` (C4: «поражает зарывшихся», C5 контрмера
 * `complement`). Отсюда общая функция: две копии условия разъехались бы ровно так, как разъехались
 * до этой правки.
 *
 * В фазе 0 ветка недостижима — ген `burrow` заперт (§7.7, «Прото» = нет), — но раскладка и
 * поведение этой карточки замерзают в хэше (D107), поэтому правило пишется сразу.
 */
function isTargetable(state: SimState, slot: number, reachesUnderground: boolean): boolean {
  const creatureState = state.creatures.columns[CreatureColumn.state][slot];
  if (creatureState === CreatureState.dead || creatureState === CreatureState.leaked) return false;
  return creatureState !== CreatureState.underground || reachesUnderground;
}

/**
 * Цель ещё годится: слот занят живым существом, доступным этому типу урона, и оно в радиусе башни
 * (D106 — граница включительная).
 *
 * Это вторая половина D86: плановый перевыбор идёт раз в пять тиков, но при **любой** потере
 * валидности — смерть, утечка, выход из радиуса, зарывание — перевыбор немедленный, и проверяет
 * это тик (T-0.2.5) вот этим предикатом. Живёт здесь, а не в тике, по той же причине, что и
 * `isTargetable`: правило одно, и вторая его копия разъехалась бы молча.
 *
 * Чего предикат **не** ловит и не может поймать: цель, исчезнувшую вместе со слотом. Колонка
 * `target` хранит слот, а не существо (§17.5, семь колонок), а слот переиспользуется минимальным
 * индексом (D75) — «в слоте кто-то есть» и «цель жива» после смерти и утечки перестают совпадать.
 * Поэтому смерть и утечка сами снимают слот с прицела (`dropTarget` в `sim/step.ts`), а проверка
 * занятости здесь остаётся страховкой от слота, освобождённого мимо тика.
 */
export function targetValid(state: SimState, towerSlot: number, creatureSlot: number): boolean {
  if (creatureSlot < 0 || creatureSlot >= state.creatures.count) return false;
  if (state.occupied[creatureSlot] === 0) return false;
  const instance = state.layout.towers[towerSlot];
  const data = towerDataOf(state.content, instance);
  if (!isTargetable(state, creatureSlot, reachesUndergroundOf(data))) return false;

  const columns = state.creatures.columns;
  const dx = columns[CreatureColumn.x][creatureSlot] - (instance.x * CELL_UNITS + CELL_UNITS / 2);
  const dy = columns[CreatureColumn.y][creatureSlot] - (instance.y * CELL_UNITS + CELL_UNITS / 2);
  return dx * dx + dy * dy <= state.towers.columns[TowerColumn.radiusSq][towerSlot];
}

/**
 * Выбрать цель башни: слот существа или −1 (§6.3, D77, D86, D106).
 *
 * Кандидат обязан быть живым, находиться в радиусе (`dist² ≤ R²` включительно, D106) и не быть
 * `underground` — зарывшееся существо не кандидат ни для одной башни, кроме `enzymatic` (C4, C5
 * ген 15). Башня с приоритетом `none` цели не выбирает вовсе (D168): тучная клетка не бьёт, её
 * поле применяется к скорости существа.
 *
 * Тай-брейк — меньший `id` существа, а не меньший слот (D77, §17.2). Слот и `id` расходятся после
 * первого же переиспользования (D75), поэтому «по слоту» — другой выбор цели и другой хэш.
 *
 * Возвращается слот, а не `id`: колонки адресуются слотом, и колонка `TowerColumn.target` хранит
 * именно его. Тик обязан проверять валидность цели заново (`targetValid`) и снимать слот с прицела
 * при смерти и утечке (`dropTarget`): между перевыборами слот мог быть освобождён и переиспользован
 * (D75, D78, D86).
 */
export function selectTarget(state: SimState, towerSlot: number): number {
  const instance = state.layout.towers[towerSlot];
  const priority = TARGET_PRIORITIES[state.towers.columns[TowerColumn.priority][towerSlot]];
  if (priority === 'none') return -1;

  const data = towerDataOf(state.content, instance);
  const reachesUnderground = reachesUndergroundOf(data);
  const radiusSq = state.towers.columns[TowerColumn.radiusSq][towerSlot];
  const towerX = instance.x * CELL_UNITS + CELL_UNITS / 2;
  const towerY = instance.y * CELL_UNITS + CELL_UNITS / 2;

  const columns = state.creatures.columns;
  const idColumn = columns[CreatureColumn.id];
  let bestSlot = -1;
  let bestKey = 0;
  let bestId = 0;

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    if (!isTargetable(state, slot, reachesUnderground)) continue;
    const dx = columns[CreatureColumn.x][slot] - towerX;
    const dy = columns[CreatureColumn.y][slot] - towerY;
    if (dx * dx + dy * dy > radiusSq) continue;

    const key = priorityKey(state, towerSlot, slot);
    const id = idColumn[slot];
    if (bestSlot < 0 || key > bestKey || (key === bestKey && id < bestId)) {
      bestSlot = slot;
      bestKey = key;
      bestId = id;
    }
  }
  return bestSlot;
}

/**
 * Слоты, которые задевает удар башни по цели `targetSlot`, — D84.
 *
 * Центр — позиция **цели**, а не башни; сама цель получает урон ровно один раз (поэтому она в
 * списке ровно одна, первой); попадание при `dist² ≤ (R + aoeHitRadius)²`, где `aoeHitRadius`
 * расширяет тело существа (§7.6: `+0.25 · (size − 1)` клетки, у мелких — отрицателен, поэтому
 * досягаемость клампится снизу нулём).
 *
 * У башни без эффекта `aoe_radius` список — одна цель: удар одиночный.
 *
 * Задетые проходят **тот же** фильтр `isTargetable`, что и кандидаты в цели: зарывшееся существо
 * под площадной удар не попадает ни от кого, кроме `enzymatic` (C5 ген 15: «kinetic/oxidative не
 * попадают и не выбирают цель»). Сама цель `targetSlot` не перепроверяется: её выдал `selectTarget`
 * тем же фильтром, а D84 требует, чтобы цель получила урон ровно один раз и, значит, была в списке;
 * следить за валидностью цели между перевыборами обязан тик (D86).
 *
 * Результат пишется в переданный буфер: тик не аллоцирует (§17.2). Возвращается число записей; при
 * нехватке буфера обход прекращается — политика детерминированная и не зависит от порядка вызовов.
 */
export function aoeTargets(state: SimState, towerSlot: number, targetSlot: number, out: Int32Array): number {
  if (out.length === 0) return 0;
  const data = towerDataOf(state.content, state.layout.towers[towerSlot]);
  const aoe = effectOf(data.effects, 'aoe_radius');
  out[0] = targetSlot;
  if (aoe === undefined || aoe.value === undefined) return 1;

  const reachesUnderground = reachesUndergroundOf(data);
  const radiusUnits = roundHalfUp(aoe.value * CELL_UNITS * 1000);
  const columns = state.creatures.columns;
  const x = columns[CreatureColumn.x][targetSlot];
  const y = columns[CreatureColumn.y][targetSlot];
  let count = 1;

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (slot === targetSlot || state.occupied[slot] === 0) continue;
    if (count >= out.length) break;
    if (!isTargetable(state, slot, reachesUnderground)) continue;
    const extra = Math.trunc((phenotypeOf(state, slot).aoeHitRadiusPermille * CELL_UNITS) / 1000);
    const reach = Math.max(0, radiusUnits + extra);
    const dx = columns[CreatureColumn.x][slot] - x;
    const dy = columns[CreatureColumn.y][slot] - y;
    if (dx * dx + dy * dy > reach * reach) continue;
    out[count] = slot;
    count++;
  }
  return count;
}
