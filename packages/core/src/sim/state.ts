/**
 * Состояние волны: Structure-of-Arrays, слоты существ и `startWave` (GDD §17.5, §17.2, D75, D177).
 *
 * **Здесь начинается заморозка хэша.** С T-0.2.5 колонки существ и башен уходят в `hashState`, а с
 * T-0.2.6 очередь спавна и счётчики волны — в `hashWaveEnd` (D107); после дня 10 обе величины
 * становятся золотыми фикстурами реплеев. Поэтому следующее — контракт, а не деталь реализации, и
 * каждое место закреплено ссылкой на источник и тестом `packages/core/test/state.test.ts`:
 *
 * 1. Порядок и состав колонок `CreatureColumn` (16 колонок §17.5, две колонки горения T-0.2.4 по
 *    D186, счётчик `chokeCellsLeft` по D191, остаток горения `burnAcc` по D314 и флаг входа в
 *    клетку `cellEntered` по D315) и `TowerColumn` (7 колонок).
 * 2. Раскладка очереди спавна: пять слов на группу, порядок полей `SpawnColumn`. Документами она
 *    не задана и выбрана здесь (D107 при этом кладёт её в `hashWaveEnd`).
 * 3. Коды `CreatureState` (D176) и приоритетов (`targetPriorityCode`, D176).
 * 4. Раскладка `flow`: `K × 2 поля × cells`, поле «с барьером» первым (§17.5, C3).
 * 5. Политика слотов D75: минимальный свободный, обнуление при освобождении, монотонный `id`,
 *    обход по возрастанию слота — и то, что `count` внутри волны не убывает.
 *
 * Аллокации живут только здесь: `startWave` выделяет всю ёмкость, тик не аллоцирует ничего
 * (§17.2, §17.8). Поэтому же в состоянии лежат запечённые фенотипы классов — вывод фенотипа на
 * спавне создавал бы объект в горячем цикле.
 */

import type { BiomeData } from '../content/biome';
import type { ContentIndex } from '../content/index';
import type { Genome } from '../genome/genome';
import type { Phenotype } from '../genome/phenotype';
import { derivePhenotype, flowFieldClass } from '../genome/phenotype';
import type { Grid } from '../grid/grid';
import { applyLayout, makeGrid } from '../grid/grid';
import type { FlowField } from '../flowfield/flowfield';
import { buildFlowField } from '../flowfield/flowfield';
import type { Sfc32 } from '../rng/sfc32';
import { seedStream } from '../rng/sfc32';
import { EVENT_STRIDE } from './events';
import type { Layout } from './layout';
import { targetPriorityCode } from './layout';
import type { GroupTelemetry } from './telemetry';
import { emptyTelemetry } from './telemetry';
import { bakeTowerField, towerRadiusUnits } from './towers';
import type { WaveSpec } from './wave-spec';

/**
 * Колонки существа — перечень §17.5 в порядке §17.5. Доступ к состоянию идёт только через них,
 * чтобы порядок колонок в хэше был одним для всех.
 *
 * Колонка `flags` в фазе 0 **зарезервирована и равна нулю**: ни одного бита документы не задают, и
 * назначает их та задача, которой первый бит понадобится, — после чего они замерзают так же, как
 * коды состояний (D176). Изобретать биты нельзя.
 *
 * Единицы: `x`, `y` — мировые (1024 = клетка, §17.2); `speed` — единиц за тик; `regenAcc` — промилле
 * HP в аккумуляторе (§7.6); `pathFrac` — промилле пройденного пути (D76); `cell` и
 * `lastSurfaceCell` — индексы клетки `y × width + x`.
 */
export const CreatureColumn = {
  /** Монотонный номер существа в волне (D75); присваивается `allocSlot`. */
  id: 0,
  /** Индекс группы в `WaveSpec.groups` — связь с геномом и с телеметрией (D117). */
  groupIndex: 1,
  x: 2,
  y: 3,
  hp: 4,
  maxHp: 5,
  speed: 6,
  /** Код `CreatureState` (D176). */
  state: 7,
  /** Тиков в текущем состоянии. */
  stateTicks: 8,
  cell: 9,
  /** Последняя клетка на поверхности — точка всплытия для `burrow` (фаза 2). */
  lastSurfaceCell: 10,
  /** Тиков до снятия метки (§6.2). */
  markedTicks: 11,
  /** Кулдаун зарывания (фаза 2). */
  burrowCd: 12,
  /** Аккумулятор `regen` в промилле HP (§7.6, фаза 1). */
  regenAcc: 13,
  /** Максимальная достигнутая доля пути в промилле — `maxPathFrac` (D76). */
  pathFrac: 14,
  /** Зарезервировано, всегда 0 в фазе 0 (D176). */
  flags: 15,
  /**
   * Тиков горения осталось; 0 — не горит. Начисление — раз в 10 тиков (D78), длительность
   * эффекта — из `effects[].kind = burn` башни (D162: у нейтрофила 60 тиков).
   */
  burnTicks: 16,
  /** DPS горения; 0 — не горит. Ведётся вместе с `burnTicks` и обнуляется вместе с ним. */
  burnDps: 17,
  /**
   * Сколько клеток существу осталось пройти, прежде чем `choke_pause` снова разрешит `waiting`:
   * правило C5 «`waiting` не чаще 1 раза на 6 клеток» (строка 7 таблицы генов, §7.3). Заводится
   * на выходе из `waiting`, уменьшается на каждой смене клетки, ноль — правило снова разрешено.
   */
  chokeCellsLeft: 18,
  /**
   * Остаток периодического урона в единицах 1/2 000 000 HP (D314): начисление прибавляет к нему
   * `dps × mult_permille × (1000 − resist_eff)` и снимает целую часть, дробная ждёт следующего
   * начисления. С концом горения не обнуляется — это остаток существа, а не эффекта.
   */
  burnAcc: 19,
  /**
   * 1 — существо на этом тике впервые в своей клетке: вошло в неё сменой клетки прошлого тика или
   * вышло со спавна (D315). Правило `choke_pause` проверяется только при нём, и шаг переходов
   * снимает флаг, отработав тик.
   */
  cellEntered: 20,
} as const;

/**
 * Колонок существа — двадцать одна: шестнадцать перечня §17.5, две колонки горения (D186), счётчик
 * шести клеток `chokeCellsLeft` (D191), остаток горения `burnAcc` (D314) и флаг входа в клетку
 * `cellEntered` (D315).
 *
 * **Почему они дописаны и почему в конец.** §17.5 перечисляет шестнадцать колонок и ни одной под
 * периодический урон, а C4 требует горения у прототипного нейтрофила («12 DPS площадью R 0.75 +
 * горение 4 DPS 3 с»), то есть состояния, которое живёт на существе между тиками (D186).
 * `chokeCellsLeft` попал сюда тем же порядком: T-0.2.5 держала его полем `SimState`, и он не
 * входил ни в `hashState`, ни в `hashWaveEnd`, — а величина решает будущий переход `moving →
 * waiting` (C5, строка 7), и восстановление из чекпоинта (§17.6) её теряло бы молча (D191).
 * Дописаны в конец, поэтому индексы первых шестнадцати не сдвинулись, а прецедент дописывания
 * колонки уже заложен планом фазы 0 (T-0.9.1 добавляет `stallTicks`). Упаковка счётчиков в
 * зарезервированную `flags` рассматривалась и отвергнута: биты, спрятанные в чужой колонке,
 * читаются хуже и мешают той задаче, которой `flags` понадобится под флаги.
 *
 * Общее правило D191, по которому решается и любая следующая величина: персистентная величина,
 * определяющая будущие переходы, живёт колонкой и хэшируется; вне колонок остаётся только
 * диагностика, которой в хэше быть не должно. По нему же дописаны `burnAcc` и `cellEntered`: остаток
 * решает, сколько HP снимет следующее начисление, а флаг переживает границу тиков — выставляется
 * движением одного тика и читается переходами следующего.
 *
 * Решение замораживается вместе с остальной раскладкой (`packages/core/test/sim.test.ts`).
 */
export const CREATURE_COLUMN_COUNT = 21;

/**
 * Колонки башни — перечень §17.5 в порядке §17.5: `radius²`, `dps`, `hitTicks`, `target`,
 * `cooldown`, `hp`, `priority`.
 *
 * Позиция башни, её тип и уровни веток в колонках не лежат: они читаются из `Layout.towers[i]`,
 * который достижим из состояния (D177). Индекс колонки равен позиции башни в `Layout.towers` —
 * тому же индексу, по которому телеметрия ведёт `deathsByTower` (C6).
 */
export const TowerColumn = {
  /** Квадрат радиуса в мировых единицах: попадание при `dist² ≤ R²` (D106, §17.2). */
  radiusSq: 0,
  dps: 1,
  /** Тиков между ударами; 0 — удара нет (поле, аура, стена). */
  hitTicks: 2,
  /**
   * Слот существа-цели или −1. Именно слот, а не `id`: колонки адресуются слотом. Слот мог быть
   * освобождён и переиспользован между перевыборами цели (D75, D78), поэтому стреляющий обязан
   * проверить, что цель жива и в радиусе, — это работа T-0.2.4.
   */
  target: 3,
  /** Персональный счётчик башни, стартует с нуля (D78). */
  cooldown: 4,
  hp: 5,
  /** Код `TargetPriority` (D176, `targetPriorityCode`). */
  priority: 6,
} as const;

/** Колонок башни — семь (§17.5). */
export const TOWER_COLUMN_COUNT = 7;

/**
 * Состояния существа — порядок §7.4 (D176). §17.5 перечисляет четыре, §7.4 — шесть, и прав §7.4:
 * без кодов `dead` и `leaked` непредставимы, а событие `STATE_CHANGE` возит эти коды числами.
 */
export const CreatureState = {
  dormant: 0,
  moving: 1,
  waiting: 2,
  underground: 3,
  dead: 4,
  leaked: 5,
} as const;

/** Код состояния существа — одно из шести значений §7.4. */
export type CreatureState = (typeof CreatureState)[keyof typeof CreatureState];

/**
 * Поля очереди спавна: пять слов на группу, запись `g` лежит по смещению `g × SPAWN_STRIDE`.
 *
 * Раскладка **выбрана здесь** — документами она не задана, — и с этого дня заморожена: D107 кладёт
 * `spawnQueue` в `hashWaveEnd`, то есть её смена после дня 10 перепишет все золотые фикстуры.
 *
 * Почему именно эти пять. Первые два слова — состояние выпуска (когда следующий и сколько
 * осталось), три остальных — то, что тик обязан знать о группе, не выводя ничего заново:
 * вход биома, интервал внутри группы (§7.6: 5 тиков; 3 при `swarm` > 0.5 — вывод из генома, а не
 * поле `Phenotype`) и номер класса поля. Записей ровно столько же, сколько групп, и в том же
 * порядке: `groupIndex` существа — это индекс записи.
 */
export const SpawnColumn = {
  /** Тик следующего выпуска; у первого существа группы равен `delayTicks` (D98). */
  nextTick: 0,
  /** Сколько существ группы ещё не выпущено. */
  remaining: 1,
  /** Индекс входа в `BiomeData.spawns`. */
  spawnIndex: 2,
  /** Тиков между существами внутри группы (§7.6). */
  intervalTicks: 3,
  /** Номер класса поля flow-field: индекс в `genomes` и в `flow`. */
  classIndex: 4,
} as const;

/** Слов на запись очереди спавна — пять. */
export const SPAWN_STRIDE = 5;

/**
 * Два поля на класс (§17.5: `K × 2 поля × cells`): «с барьером» и «без барьера» (C3).
 *
 * Существо идёт по полю «с барьером», пока кулдаун зарывания готов; осколки и вылупившиеся из спор
 * ходят по полю «без барьера» родителя. Для класса с `burrow = 0` оба поля совпадают клетка в
 * клетку — это не приближение, а тождество: без `burrow` барьер непроходим в обоих случаях.
 */
export const FLOW_VARIANT = {
  withBarrier: 0,
  withoutBarrier: 1,
} as const;

/** Полей на класс — два (§17.5). */
export const FLOW_VARIANTS = 2;

/** Ёмкость колонок существ считается от бюджета волны: минимальная стоимость существа — 4 (§17.5). */
const MIN_CREATURE_COST = 4;

/**
 * Состояние волны — объявление §17.5 плюс то, без чего тик не исполним.
 *
 * Три группы полей.
 *
 * 1. **Объявление §17.5** — от `tick` до `eventCount`: собственные данные волны, из которых
 *    считаются `hashState` и `hashWaveEnd`.
 * 2. **Ссылочные поля D177** — `layout`, `content`, `grid`, `distBase`, `spec`: у `stepWave(state,
 *    actions, ticks)` других входов нет, а без расстановки, контента, рабочей сетки, базового поля
 *    расстояния и самого `WaveSpec` тик не исполним.
 * 3. **Счётчики волны D175 и оснастка слотов.** Счётчики названы и измерены D175; оснастка
 *    (`freeSlots`, `freeCount`, `occupied`, `nextCreatureId`, `classCount`, `phenotypes`) — то, чем
 *    держится политика слотов D75 и запрет аллокаций в тике. Сюда же — поштучный счётчик
 *    `activeTicks` (D216): он не решает будущих переходов, а только сворачивается в телеметрию. В
 *    хэш оснастка не входит: она полностью выводится из колонок, очереди и `WaveSpec`.
 */
export interface SimState {
  /** Тик волны с нуля; шаг 50 мс (§17.2). */
  tick: number;
  /** HP ядра; при обнулении волна доигрывается, значение клампится в 0 (D97). */
  coreHp: number;
  /** Поток `rng.sim` волны (§17.3, D174). */
  rng: Sfc32;
  biome: BiomeData;
  /** K уникальных геномов волны × 22 (§17.5). */
  genomes: Int32Array;
  /** `K × 2 поля × cells`, значения — направления 0..7 и −1 «стоит на месте» (§17.5, D102). */
  flow: Int32Array;
  /** SoA существ: `count` — верхняя граница занятых слотов (D75). */
  creatures: { count: number; columns: Int32Array[] };
  /** SoA башен: индекс = позиция в `Layout.towers`. */
  towers: { columns: Int32Array[] };
  /** HP барьеров; индекс = позиция в `Layout.barriers`. */
  barrierHp: Int32Array;
  /** Очередь спавна: `SPAWN_STRIDE` слов на группу (см. `SpawnColumn`). */
  spawnQueue: Int32Array;
  /** Смертей в клетке — тепловая карта волны; индекс = клетка. */
  deathHeat: Int32Array;
  /** Утечек через клетку; индекс = клетка. */
  leakHeat: Int32Array;
  /** По записи на группу `WaveSpec.groups` (C6, §8.17). */
  telemetry: GroupTelemetry[];
  /** Журнал событий: записи по `EVENT_STRIDE` слов (D94). */
  events: Int32Array;
  /** Записей в журнале, а не слов (§17.5). */
  eventCount: number;

  // ── Ссылочные поля (D177) ──────────────────────────────────────────────────────────────────
  layout: Layout;
  content: ContentIndex;
  /** Рабочая копия сетки с наложенной расстановкой; данные биома не тронуты. */
  grid: Grid;
  /**
   * Базовое поле расстояния до ядра (D77): приоритет `first` и метрика прогресса.
   *
   * Ссылка на буфер `content.distBase[layout.biome]`, а не своя копия: D77 строит поле при загрузке
   * биома, один раз, и волна его только читает.
   */
  distBase: Int32Array;
  spec: WaveSpec;

  // ── Счётчики волны (D175, D101) ────────────────────────────────────────────────────────────
  /** Живых существ, штуки. */
  alive: number;
  /** Выпущено биомассы (Σ `biomassCost` заспавненных). */
  spawnedBiomass: number;
  /** Утекло биомассы. */
  leakedBiomass: number;
  /**
   * Убито биомассы (Σ `biomassCost` убитых) — числитель слагаемого убийств формулы дохода §11.2.
   *
   * Отдельным счётчиком, а не разностью `spawnedBiomass − leakedBiomass`: у волны есть третий исход
   * — выжившие на потолке (§4.2), их биомасса не убита и не утекла, и разность приписала бы доход
   * за них игроку. В хэш конца волны поле НЕ входит (D188 перечисляет слова явно): оно про деньги
   * игрока, а не про состояние волны, и добавление его в хэш переписало бы все фикстуры реплеев.
   */
  killedBiomass: number;
  /** Убито существ, штуки. */
  killed: number;
  /** Утекло существ, штуки. */
  leakedCount: number;
  /** Групп, из которых ещё не выпущены все существа, штуки. */
  pendingGroups: number;
  /** Нанесено урона ядру, HP. */
  coreDamage: number;

  // ── Оснастка слотов и классов ──────────────────────────────────────────────────────────────
  /** Свободные слоты, отсортированы по убыванию: минимальный лежит последним (D75, `allocSlot`). */
  freeSlots: Int32Array;
  /** Сколько записей `freeSlots` значимо. */
  freeCount: number;
  /** 1 — слот занят живым или ещё не убранным телом; 0 — дыра. Отличает дыру от `dormant`. */
  occupied: Uint8Array;
  /** Следующий `id` существа: монотонный счётчик волны (D75). */
  nextCreatureId: number;
  /** Число классов поля K: уникальных геномов волны (C3). */
  classCount: number;
  /** Фенотип на класс, запечённый в `startWave`: вывод фенотипа в тике был бы аллокацией (§17.2). */
  phenotypes: Phenotype[];
  /**
   * Кто нанёс существу **добивающий** удар: слот башни ≥ 0, −1 — добивания ещё не было, −2 —
   * периодический урон (источник горения в колонках не хранится).
   *
   * Тик пишет сюда на шаге башен, читает на шаге смертей — в `DEATH.objectId` («слот
   * башни-добивателя», §17.5) и в `deathsByTower` телеметрии (C6). Ни в один хэш не входит: между
   * двумя шагами одного тика величина не наблюдаема снаружи. Предвыделен, потому что аллокаций в
   * тике нет (§17.2).
   */
  killerTower: Int32Array;
  /** Буфер слотов, задетых площадным ударом (`aoeTargets`, D84): ёмкость колонок, без аллокаций. */
  aoeScratch: Int32Array;
  /** Буфер периодического урона по слотам за один тик (`applyPeriodic`): телеметрия ведётся по группам. */
  periodicScratch: Int32Array;
  /**
   * Поштучное активное время: тиков в `moving` и `underground` у существа этого слота (D205, D216).
   *
   * Живёт **вне** `creatures.columns` по общему правилу D191 и D186: величина не решает ни одного
   * будущего перехода — её читает только свёртка в `sumLifetimeCappedTicks`, — значит в хэше ей
   * места нет, и ни `hashState`, ни `hashWaveEnd` от неё не сдвигаются. Колонкой она была бы правкой
   * замороженной раскладки ради диагностики.
   *
   * Обнуляется при **переиспользовании** слота (`allocSlot`), а не при освобождении: свёртка на
   * шагах смертей и утечки читает счётчик прямо перед `freeSlot`, и обнуление там стёрло бы его
   * до того, как он попадёт в сумму.
   */
  activeTicks: Int32Array;

  // ── Хэш тика (§17.4) ───────────────────────────────────────────────────────────────────────
  /**
   * Считать ли `hashState` на шаге 6 каждого тика. §17.4 дословно: «Хэш каждого тика (шаг 6
   * порядка D28) включается **флагом** `hashEveryTick` в тестах, `sim-cli` и верификации реплеев;
   * в игре и `evaluate` — в конце волны и на чекпоинтах».
   *
   * По умолчанию `false`: сравнение прогонов идёт по `hashWaveEnd` (D107), состояние от флага не
   * зависит (§17.4), а потиковый проход по всем колонкам — самая дорогая часть горячего цикла
   * (T-0.2.8). Поднимает флаг тот, кто хочет потиковую сверку.
   */
  hashEveryTick: boolean;
  /**
   * Значение `hashState` последнего исполненного тика; 0, пока флаг ни разу не был поднят.
   *
   * Поле оснастки: в сам хэш не входит (иначе хэш зависел бы от собственного прошлого значения) и
   * существует затем, чтобы результат шага 6 был наблюдаем — считать его и выбросить бессмысленно.
   */
  tickHash: number;
}

/** Имя типа из сигнатур §8: `startWave`/`stepWave` канона C6 работают с ним (§17.5). */
export type WaveState = SimState;

/**
 * Направление поля класса в клетке: 0..7 по `DIRS8`, −1 — «стоит на месте» (D102).
 *
 * Единственное место, где раскладка `flow` разворачивается в индекс: `((k × 2) + variant) × cells +
 * cell`. Читать её напрямую в тике — значит завести вторую копию раскладки, которая переживёт
 * первую же правку.
 */
export function flowDir(state: SimState, classIndex: number, variant: number, cell: number): number {
  const cells = state.grid.cells.length;
  return state.flow[(classIndex * FLOW_VARIANTS + variant) * cells + cell];
}

/**
 * Взять свободный слот: минимальный по индексу из free-list, иначе следующий сверху (D75).
 *
 * Возвращает −1, когда ёмкость исчерпана: политика переполнения документами не задана, поэтому
 * решает вызывающая сторона (T-0.2.5), а не эта функция молча.
 *
 * `id` присваивается здесь: он монотонный счётчик волны, и другого места, где его нельзя было бы
 * забыть, нет. Остальные колонки заполняет спавн — слот уже обнулён.
 *
 * Free-list хранится по убыванию, и минимальный берётся с конца: «отсортированный список, из
 * которого берут минимальный» без сдвига всего массива на каждом спавне.
 */
export function allocSlot(state: SimState): number {
  let slot: number;
  if (state.freeCount > 0) {
    state.freeCount--;
    slot = state.freeSlots[state.freeCount];
  } else if (state.creatures.count < state.occupied.length) {
    slot = state.creatures.count;
    state.creatures.count++;
  } else {
    return -1;
  }
  state.occupied[slot] = 1;
  // Поштучное активное время лежит вне колонок, поэтому `freeSlot` его не трогает: обнуление
  // привязано к переиспользованию слота (D216). Иначе новое существо унаследовало бы прожитое
  // время прежнего жильца и внесло бы его в `sumLifetimeCappedTicks` второй раз.
  state.activeTicks[slot] = 0;
  state.creatures.columns[CreatureColumn.id][slot] = state.nextCreatureId;
  state.nextCreatureId++;
  return slot;
}

/**
 * Освободить слот: обнулить его целиком и вернуть в free-list (D75).
 *
 * Обнуление здесь, а не лениво перед переиспользованием: обе трактовки отвечают букве D75
 * («обнуляется целиком перед переиспользованием»), но наблюдаемы они по-разному — `hashState`
 * хэширует `subarray(0, count)`, то есть вместе с дырами. Освобождённый слот читается как нулевой
 * с того же тика; это и есть замороженный выбор.
 *
 * `count` при этом не убывает: D75 называет его «верхней границей занятых слотов», и откат границы
 * при освобождении верхнего слота дал бы другой хэш на одинаковом состоянии.
 */
export function freeSlot(state: SimState, slot: number): void {
  if (slot < 0 || slot >= state.creatures.count) {
    throw new RangeError(`freeSlot: слот ${slot} вне занятой части колонок (count = ${state.creatures.count})`);
  }
  if (state.occupied[slot] === 0) throw new Error(`freeSlot: слот ${slot} уже свободен`);
  state.occupied[slot] = 0;
  // Все колонки, включая `chokeCellsLeft` (D191) и `burnAcc` (D314): иначе новое существо
  // унаследовало бы запрет `choke_pause` или остаток горения от прежнего жильца слота (D75 —
  // «освобождённый слот обнуляется целиком»).
  for (let col = 0; col < CREATURE_COLUMN_COUNT; col++) state.creatures.columns[col][slot] = 0;

  // Вставка с хвоста в список, отсортированный по убыванию: минимальный остаётся последним.
  let at = state.freeCount;
  while (at > 0 && state.freeSlots[at - 1] < slot) {
    state.freeSlots[at] = state.freeSlots[at - 1];
    at--;
  }
  state.freeSlots[at] = slot;
  state.freeCount++;
}

/** Два генома совпадают поле в поле — тождество класса поля (C3: «класс = уникальный геном волны»). */
function sameGenome(a: Genome, b: Genome, at: number): boolean {
  for (let i = 0; i < 22; i++) if (a[i] !== b[at + i]) return false;
  return true;
}

/**
 * Ёмкость журнала событий в записях. Документами она не задана и выбрана здесь как оснастка.
 *
 * Считается по фактическому составу волны, а не по ёмкости колонок: доминирующий поток — `MOVE` на
 * каждое живое существо каждый тик (H05, вариант «а», D117). Слагаемые: две записи на волну
 * (`WAVE_START`, `WAVE_END`), две на существо (`SPAWN` и `DEATH`/`LEAK`) и на каждый тик — по две
 * записи на существо (`MOVE` плюс одна из `STATE_CHANGE`/`HIT`) и по одной на башню
 * (`TOWER_SHOT`). Оценка не гарантия: при площадном уроне попаданий за тик бывает больше, и лишние
 * записи `pushEvent` детерминированно отбрасывает.
 *
 * Считается по потолку волны `waveCapTicks`, а не по её ожидаемой длине: журнал обязан вместить
 * волну, доигранную до потолка (D97 — волна не обрывается даже при нуле HP ядра). Для эталонной
 * волны дня 2 (30 существ, 4 башни, потолок `bloodstream` 2400 тиков) это ≈154 тыс. записей ≈3.7 МБ
 * на прогон, из которых фактически заполняется около четверти. Двойная буферизация (D118) — задача
 * T-0.6.1; стоимость самого выделения меряет T-0.2.8, и ёмкость — первое, что она вправе пересчитать:
 * это оснастка, а не норма.
 */
function eventCapacityRecords(spawnTotal: number, towerCount: number, capTicks: number): number {
  return 2 + spawnTotal * 2 + capTicks * (spawnTotal * 2 + towerCount);
}

/**
 * Начало волны — публичный вход §8.17 и C6.
 *
 * **Сигнатура — канон дословно**, включая `seed: number`: сид волны приходит числом, а поток из
 * него собирается как `new Sfc32(sm(), sm(), sm(), sm())`, где `sm = splitmix32(seed)` (D174) —
 * сид уже несёт имя потока и индексы (`hash(masterSeed, "sim", wave, generation, j)`, §17.3), и
 * повторное хэширование через `stream()` дало бы другую волну при том же сиде.
 *
 * Продолжить уже начатый поток (D207) умеет `startWaveOnStream` ниже — отдельным именем, а не
 * расширением типа этого параметра: объявление C6 правится решением `D<n>` до кода, а не кодом
 * (CLAUDE.md), и до такого решения каноническое имя ядра держит ровно канонический тип.
 *
 * **Пятый параметр — перенос HP ядра** (D260): при `run.coreHpRestore = false` волна начинается не
 * с полного `tuning.run.coreHp`, а с остатка предыдущей. Остаток приходит аргументом, а не полем
 * `WaveSpec` и не чтением состояния забега внутри ядра: забега в ядре нет вовсе, а `WaveSpec`
 * уезжает в реплей и в хэш содержимого, и остаток сдвинул бы описание волны. Владелец остатка —
 * автомат забега главного потока (T-0.6.4), и он же передаёт его только при снятом флаге; ни один
 * вызов на стартовом контенте (`coreHpRestore = true`) этого параметра не несёт, поэтому ни одна
 * золотая фикстура не пересдаётся.
 *
 * @param seed сид волны — число (§17.3)
 * @param coreHp перенесённый остаток HP ядра (D260); без него волна берёт `tuning.run.coreHp`
 */
export function startWave(
  content: ContentIndex,
  layout: Layout,
  wave: WaveSpec,
  seed: number,
  coreHp?: number,
): SimState {
  return startWaveOnStream(content, layout, wave, seedStream(seed), coreHp);
}

/**
 * То же начало волны на **готовом** потоке прогона (D207): печёт поля классов, кладёт `rng.sim` в
 * состояние и выделяет всю ёмкость — тело §8.17 дословно и единственное.
 *
 * После возврата тик не аллоцирует ничего (§17.2): колонки, очередь спавна, журнал, тепловые
 * карты, телеметрия и фенотипы классов выделены здесь.
 *
 * Зачем отдельное имя. Оценка популяции строит сценарий прогона на том же потоке, который потом
 * работает в симуляции: `rng.sim` создаётся из сида, разыгрывает входы групп по `path_preference`
 * (§8.6 — `rng.compose` в оценке не участвует) и приходит сюда уже сдвинутым. Второй генератор с
 * тем же сидом после назначения входов дал бы коррелированные розыгрыши там, где документ обещает
 * независимые. Другого способа исполнить D207 нет: генератор волны кладётся в состояние ровно
 * здесь. Имени же, которого в C6 нет вовсе, канон не противоречит — ровно так в ядре живут
 * `evalBiomass`, `evalSeeds` и `assignEntrances`.
 *
 * Наружу пакета (`src/index.ts`) не выводится: продолженный поток нужен одной `evaluate` внутри
 * ядра, а публичный вход в волну остаётся каноническим.
 *
 * Поле не пересчитывается во время волны (§5.3, C3): замедление и страх запекаются здесь.
 *
 * @param rng поток прогона `rng.sim`, возможно уже сдвинутый розыгрышами входов (D207)
 * @param coreHp перенесённый остаток HP ядра (D260); разбор — при `startWave`
 */
export function startWaveOnStream(
  content: ContentIndex,
  layout: Layout,
  wave: WaveSpec,
  rng: Sfc32,
  coreHp?: number,
): SimState {
  const biome = content.biomes[layout.biome];
  if (biome === undefined) throw new Error(`startWave: биом «${layout.biome}» не найден в контенте`);
  // Готовое поле, а не пересчёт: D77 строит `distBase` при загрузке, один раз на биом, а здесь
  // берётся ссылка (D177). Ветка индекса заполняется тем же циклом, что и `biomes`, поэтому
  // отсутствие ключа означает испорченный индекс, а не отсутствующий биом.
  const distBase = content.distBase[layout.biome];
  if (distBase === undefined) throw new Error(`startWave: у биома «${layout.biome}» нет distBase в индексе контента`);
  if (wave.champion !== undefined) {
    // D149: в фазе 0 чемпион не выпускается, `buildChampion` возвращает `undefined`. Ни входа, ни
    // задержки для него документы не задают, поэтому молча выпустить его нельзя — это правило
    // игры, а не раскладка кода.
    throw new Error('startWave: чемпион в фазе 0 не выпускается (D149) — включается в E1.2');
  }

  // Перенесённый остаток (D260) или полное HP ядра. Проверка стоит здесь, а не у вызывающего:
  // `coreHp` входит в потиковый хэш (§17.4), поэтому дробное или отрицательное значение дало бы не
  // отказ, а другой хэш волны — то есть разошедшийся реплей. Ноль законен: волну, снявшую последние
  // HP, доигрывает D97, и автомат забега вправе начать следующую с нуля, если таков остаток.
  const startCoreHp = coreHp ?? content.tuning.run.coreHp;
  if (!Number.isInteger(startCoreHp) || startCoreHp < 0) {
    throw new RangeError(`startWave: перенесённое HP ядра ${startCoreHp} — целое ≥ 0 (D260, D97)`);
  }

  const groups = wave.groups;
  let spawnTotal = 0;
  for (let g = 0; g < groups.length; g++) {
    const group = groups[g];
    if (group.spawnIndex < 0 || group.spawnIndex >= biome.spawns.length) {
      throw new Error(
        `startWave: группа ${g} имеет spawnIndex ${group.spawnIndex}, а входов у биома ${biome.spawns.length}`,
      );
    }
    if (!Number.isInteger(group.count) || group.count < 1) {
      throw new Error(`startWave: группа ${g} имеет count ${group.count}, а должно быть целое ≥ 1`);
    }
    spawnTotal += group.count;
  }

  // Рабочая сетка: копия карты биома с наложенной расстановкой. Поля классов печутся уже по ней —
  // иначе башни и барьеры не участвовали бы в цене клетки (§5.3).
  const grid = makeGrid(biome);
  applyLayout(grid, layout);
  // Поля замедления и страха «запекаются» на старт волны и внутри неё не меняются (C3, §5.3):
  // покрытие клеток башнями считается один раз здесь, до первого поля класса, и дальше `costK`
  // только читает его. Без этого вызова полная формула `cost_k` до реальной волны не доезжает —
  // тесты слагаемых при этом остаются зелёными, потому что зовут `costK` напрямую.
  bakeTowerField(grid, layout, content);
  const cells = grid.cells.length;

  // Классы: уникальный геном волны — один класс (C3). Дедупликация именно по значениям генома, а
  // не по индексу группы: волна 1 — шесть групп дикого типа, и это одно поле, а не шесть.
  const classOfGroup = new Int32Array(groups.length);
  const genomes = new Int32Array(groups.length * 22);
  let classCount = 0;
  for (let g = 0; g < groups.length; g++) {
    const genome = groups[g].genome;
    if (genome.length !== 22) throw new Error(`startWave: геном группы ${g} длиной ${genome.length}, а нужно 22`);
    let found = -1;
    for (let k = 0; k < classCount; k++) {
      if (sameGenome(genome, genomes, k * 22)) {
        found = k;
        break;
      }
    }
    if (found < 0) {
      found = classCount;
      genomes.set(genome, classCount * 22);
      classCount++;
    }
    classOfGroup[g] = found;
  }

  // Поля: K × 2 × cells направлений. Буфер Дейкстры один на все классы — `buildFlowField`
  // перезаписывает его целиком (`fill`), чего эта функция от него и ждёт.
  const flow = new Int32Array(classCount * FLOW_VARIANTS * cells);
  const scratch: FlowField = { dist: new Int32Array(cells), dir: new Int8Array(cells) };
  const phenotypes: Phenotype[] = new Array<Phenotype>(classCount);
  for (let k = 0; k < classCount; k++) {
    const genome = genomes.subarray(k * 22, (k + 1) * 22);
    phenotypes[k] = derivePhenotype(genome, content);
    // Номер поля волны проставляет именно `startWave` (§7.6: «уникальный геном волны»): волны
    // `derivePhenotype` не видит и кладёт сторожевой −1. Нумерация — по порядку первого появления
    // генома в `WaveSpec.groups`, то есть ровно `classOfGroup`, которым живёт `spawnQueue`.
    // Оставить −1 нельзя: `flow[(−1 × 2 + variant) × cells + cell]` — чтение за левой границей
    // Int32Array, то есть `undefined` и NaN в хэшируемых колонках у T-0.2.4/T-0.2.5.
    phenotypes[k].flowFieldClass = k;
    const params = flowFieldClass(content, genome);

    buildFlowField(grid, params, scratch);
    const withBarrier = (k * FLOW_VARIANTS + FLOW_VARIANT.withBarrier) * cells;
    for (let cell = 0; cell < cells; cell++) flow[withBarrier + cell] = scratch.dir[cell];

    const withoutBarrier = (k * FLOW_VARIANTS + FLOW_VARIANT.withoutBarrier) * cells;
    if (params.burrowPermille > 0) {
      buildFlowField(grid, { ...params, burrowPermille: 0 }, scratch);
      for (let cell = 0; cell < cells; cell++) flow[withoutBarrier + cell] = scratch.dir[cell];
    } else {
      // Без `burrow` барьер непроходим и «с барьером» тождественно равно «без барьера» (C3):
      // копия, а не второй прогон Дейкстры.
      flow.copyWithin(withoutBarrier, withBarrier, withBarrier + cells);
    }
  }

  // Ёмкость колонок — `floor(B(w) / 4) × 4` (§17.5): минимальная стоимость существа 4, до трёх
  // осколков и споры сверх него. Нижняя граница по фактическому составу волны — оснастка: спавн,
  // не поместившийся в ёмкость, иначе пропадал бы молча, а `composeWave` в бюджет укладывается.
  const budgetCapacity = Math.trunc(wave.biomassBudget / MIN_CREATURE_COST) * MIN_CREATURE_COST;
  const capacity = Math.max(budgetCapacity, spawnTotal);
  const columns: Int32Array[] = new Array<Int32Array>(CREATURE_COLUMN_COUNT);
  for (let col = 0; col < CREATURE_COLUMN_COUNT; col++) columns[col] = new Int32Array(capacity);

  const towerColumns: Int32Array[] = new Array<Int32Array>(TOWER_COLUMN_COUNT);
  for (let col = 0; col < TOWER_COLUMN_COUNT; col++) towerColumns[col] = new Int32Array(layout.towers.length);
  for (let t = 0; t < layout.towers.length; t++) {
    const instance = layout.towers[t];
    const data = content.towers[instance.type];
    if (data === undefined) throw new Error(`startWave: башня «${instance.type}» не найдена в контенте`);
    // Радиус клеток → мировые единицы через единственную функцию округления ядра (D81), затем
    // квадрат: расстояния сравниваются квадратами, корня в тике нет (§17.2, D106). Выражение живёт
    // в `towerRadiusUnits` (T-0.2.4) — той же функцией считает покрытие клеток запекание поля.
    const radiusUnits = towerRadiusUnits(data);
    towerColumns[TowerColumn.radiusSq][t] = radiusUnits * radiusUnits;
    towerColumns[TowerColumn.dps][t] = data.dps;
    towerColumns[TowerColumn.hitTicks][t] = data.hitTicks;
    towerColumns[TowerColumn.target][t] = -1;
    towerColumns[TowerColumn.cooldown][t] = 0;
    towerColumns[TowerColumn.hp][t] = instance.hp;
    towerColumns[TowerColumn.priority][t] = targetPriorityCode(instance.priority);
  }

  const barrierHp = new Int32Array(layout.barriers.length);
  for (let b = 0; b < layout.barriers.length; b++) barrierHp[b] = layout.barriers[b].hp;

  const spawnQueue = new Int32Array(groups.length * SPAWN_STRIDE);
  for (let g = 0; g < groups.length; g++) {
    const at = g * SPAWN_STRIDE;
    const phenotype = phenotypes[classOfGroup[g]];
    spawnQueue[at + SpawnColumn.nextTick] = groups[g].delayTicks;
    spawnQueue[at + SpawnColumn.remaining] = groups[g].count;
    spawnQueue[at + SpawnColumn.spawnIndex] = groups[g].spawnIndex;
    // Интервал внутри группы — 5 тиков, 3 при `swarm` > 0.5 (§7.6). Поля `spawnIntervalTicks` в
    // `Phenotype` нет намеренно (решение дня 2 №19): то же имя в §8.11 означает другое число —
    // интервал между группами одного входа.
    spawnQueue[at + SpawnColumn.intervalTicks] = phenotype.swarmPermille > 500 ? 3 : 5;
    spawnQueue[at + SpawnColumn.classIndex] = classOfGroup[g];
  }

  const telemetry: GroupTelemetry[] = new Array<GroupTelemetry>(groups.length);
  for (let g = 0; g < groups.length; g++) telemetry[g] = emptyTelemetry(layout, biome);

  const capTicks = biome.waveCapTicks;
  const events = new Int32Array(eventCapacityRecords(spawnTotal, layout.towers.length, capTicks) * EVENT_STRIDE);

  return {
    tick: 0,
    coreHp: startCoreHp,
    rng,
    biome,
    genomes: genomes.slice(0, classCount * 22),
    flow,
    creatures: { count: 0, columns },
    towers: { columns: towerColumns },
    barrierHp,
    spawnQueue,
    deathHeat: new Int32Array(cells),
    leakHeat: new Int32Array(cells),
    telemetry,
    events,
    eventCount: 0,

    layout,
    content,
    grid,
    distBase,
    spec: wave,

    alive: 0,
    spawnedBiomass: 0,
    leakedBiomass: 0,
    killedBiomass: 0,
    killed: 0,
    leakedCount: 0,
    pendingGroups: groups.length,
    coreDamage: 0,

    freeSlots: new Int32Array(capacity),
    freeCount: 0,
    occupied: new Uint8Array(capacity),
    nextCreatureId: 0,
    classCount,
    phenotypes,
    // −1 во всех слотах: ноль означал бы «добила башня 0» у существа, которого ещё не били.
    killerTower: new Int32Array(capacity).fill(-1),
    aoeScratch: new Int32Array(capacity),
    periodicScratch: new Int32Array(capacity),
    // Та же ёмкость, что у колонок: индекс — слот существа. Выделено здесь, потому что аллокаций
    // в тике нет (§17.2), а сворачивать поштучное время тик обязан каждую смерть и каждую утечку.
    activeTicks: new Int32Array(capacity),

    hashEveryTick: false,
    tickHash: 0,
  };
}
