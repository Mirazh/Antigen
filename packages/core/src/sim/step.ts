/**
 * Один тик волны — 50 мс, жёстко зафиксированный порядок шагов (GDD §17.2, §7.4; D28, D73, D74,
 * D75, D76, D78, D97, D100, D101, D102, D107, D175, D187, D188, D189, D190, D310, D311).
 *
 * Это единственное место, где меняется состояние волны. От порядка шагов зависит побитовый хэш,
 * поэтому здесь важнее, чем где бы то ни было, чтобы код читался как перечень §17.2, а не как
 * «эквивалентная» переделка.
 *
 * **Порядок шагов** (D28 в редакции D73, плюс шаг −1 из D190):
 *
 * | № | Шаг | Источник |
 * |---|---|---|
 * | −1 | действия игрока этого тика (`priority`) | D190 |
 * | 0 | спавн групп и вылупление спор | D73 |
 * | 1 | переходы конечных автоматов, по возрастанию слота | §7.4, D75 |
 * | 2 | движение по полю класса | D74, D310 |
 * | 3 | башни: перевыбор цели, удары, периодика | §6, D78, D86 |
 * | 4 | смерти и побочные эффекты, по возрастанию слота | §7.4, D75 |
 * | 5 | достижение ядра и утечка | D22, D97 |
 * | 6 | хэш состояния | §17.4 |
 *
 * **Нумерация тиков** (D189): первый исполненный тик — **нулевой**, `state.tick` растёт в самом
 * конце тика, после шага хэша. После N тиков `state.tick === N`, и `ticks: state.tick` псевдокода
 * §8.17 остаётся верным. От этого зависят все три часов D78: периодика при `tick % 10 == 0`,
 * `regen` при `tick % 20 == 0` (фаза 1), перевыбор цели при `tick % 5 == 0` — все от тика 0.
 *
 * **Часы** (D78) трёх видов, и смешивать их нельзя: перевыбор цели и периодика — **глобальные**,
 * от тика 0 волны; кулдаун удара — **персональный** счётчик башни, стартующий с нуля, поэтому
 * башня стреляет на первом же тике, когда у неё есть цель.
 *
 * **Что замерзает в хэше с этой карточки** (после дня 10 — золотые фикстуры, T-0.10.3): порядок
 * шагов выше; нумерация тиков D189; состав и порядок слов `hashState` и `hashWaveEnd` (§17.4,
 * D188 — тела в `hash/fnv.ts`); шесть полей записи события и `EVENT_STRIDE` (D94, файл
 * `sim/events.ts`); то, что урон применяется сразу, а тело снимается на шаге смертей. Каждое место
 * закреплено тестом в `packages/core/test/sim.test.ts`.
 *
 * **Аллокаций в тике нет** (§17.2, §17.8): всю ёмкость выделил `startWave`, включая три буфера
 * оснастки (`aoeScratch`, `periodicScratch`, `killerTower`). Единственный объект, который здесь
 * создаётся, — `subarray`-вид на журнал, который `stepWave` обязан вернуть по контракту.
 *
 * **Розыгрышей ГСЧ тик не делает.** В фазе 0 из `rng.sim` не тянет ни один шаг: споры — фаза 2, а
 * все ничьи разрешены детерминированно (меньший `id` — D77, меньший слот — D75, меньший индекс —
 * куча дня 1). Один «лишний» розыгрыш сдвинул бы каждую последующую волну (D79).
 */

import { leakDamage } from '../genome/phenotype';
import { CellType, DIR_VECTORS, neighbor, walkable } from '../grid/grid';
import { DAMAGE_TYPES } from '../content/index';
import type { DamageType, TowerData } from '../content/index';
import { hashState } from '../hash/fnv';
import type { Action } from './actions';
import { EVENT_STRIDE, EventType, pushEvent } from './events';
import type { TargetPriority } from './layout';
import { TARGET_PRIORITIES } from './layout';
import type { SimState } from './state';
import {
  CreatureColumn,
  CreatureState,
  FLOW_VARIANT,
  SPAWN_STRIDE,
  SpawnColumn,
  TowerColumn,
  allocSlot,
  flowDir,
  freeSlot,
} from './state';
import type { GroupTelemetry } from './telemetry';
import { foldLifetimeTicks, lifetimeNormTicks } from './telemetry';
import {
  PERIODIC_INTERVAL_TICKS,
  RETARGET_INTERVAL_TICKS,
  aoeTargets,
  applyDamage,
  applyPeriodic,
  hitTicksEff,
  selectTarget,
  slowPermilleAt,
  targetValid,
  towerSlowPermille,
} from './towers';

/** Клетка — 1024 мировых единицы (C3, §17.2). */
const CELL_UNITS = 1024;

/** Половина клетки: существо ставится в центр клетки входа; к ней же стягивается поперёк хода (D310). */
const HALF_CELL_UNITS = 512;

/** Доля пути и стойкости считаются в промилле (§17.2). */
const PERMILLE = 1000;

/**
 * Радиус «союзника» в правиле `choke_pause` — 1,5 клетки = 1536 единиц (D187, C5 строка 7).
 *
 * Сравнение идёт квадратами (`1536² = 2 359 296 < 2³¹`, §17.2 это разрешает явно). Отдельная
 * константа от `most_grouped` (там радиус — одна клетка, D184): два соседства различаются только
 * радиусом, и общая константа склеила бы два разных правила.
 */
const ALLY_RADIUS_UNITS = 1536;

/** Союзников, при которых `choke_pause` не начинается и заканчивается досрочно (C5 строка 7). */
const ALLY_BREAKTHROUGH = 3;

/** Проходимых соседей у следующей клетки, при которых она считается узким местом (C5 строка 7). */
const CHOKE_NEIGHBOR_MAX = 2;

/** «`waiting` не чаще 1 раза на 6 клеток» (C5 строка 7): счётчик клеток после выхода из ожидания. */
const CHOKE_COOLDOWN_CELLS = 6;

/**
 * Причина смерти — поле `a` записи события `DEATH` (§17.5: «id существа | слот башни-добивателя |
 * причина | 0»).
 *
 * Перечня причин не даёт ни один документ, а поле объявлено, поэтому коды заведены здесь и с этого
 * дня заморожены наравне с `EventType` (D180): поток событий уходит в реплеи (D129) и после дня 10
 * — в золотые фикстуры. В фазе 0 источников смерти ровно два: удар башни и периодический урон
 * (горение нейтрофила, D162). Новые причины (токсин, вакцина) **дописываются в конец**.
 *
 * У смерти от периодики слота башни нет: колонки горения хранят длительность и DPS, но не источник
 * (решение T-0.2.4 — тип горения в фазе 0 один), поэтому `objectId` такой записи равен −1.
 *
 * Сами числа закреплены тестом «коды DeathCause заморожены: strike 0, periodic 1»
 * (`packages/core/test/sim.test.ts`): тесты поведения сверяются с символом, то есть константы с
 * самой собой, и перенумерация без этого теста прошла бы весь прогон ядра зелёной.
 */
export const DeathCause = {
  /** Удар башни: `objectId` записи — слот башни-добивателя. */
  strike: 0,
  /** Периодический урон (горение): `objectId` записи — −1, источник не хранится. */
  periodic: 1,
} as const;

/** Код причины смерти — одно из значений `DeathCause`. */
export type DeathCause = (typeof DeathCause)[keyof typeof DeathCause];

/** Значение `killerTower`, означающее «урона ещё не было». */
const KILLER_NONE = -1;

/** Значение `killerTower`, означающее «последний урон — периодический, источник не хранится». */
const KILLER_PERIODIC = -2;

/**
 * Исполнить `ticks` тиков волны и вернуть срез журнала событий за них — сигнатура канона C13 и
 * контракта карточки (§17.7: скорость ×2/×3 — два или три тика на одно сообщение `stepWave`).
 *
 * **Действия фильтрует сама эта функция** (D190), по полю `t` действия, и применяет их шагом −1 —
 * до спавна и, значит, до шага башен того же тика. Без фильтрации внутри `stepWave` вызов с
 * `ticks = 2` или `3` в бою дал бы не тот хэш, что потиковый реплей через `simulateWave`, то есть
 * реплей перестал бы совпадать с забегом. Шаг −1, а не какой-нибудь другой, — чтобы смена
 * приоритета отработала до выстрелов того же тика, а не проваливалась до следующего кратного пяти
 * (D78).
 *
 * Возвращается **вид** на буфер `state.events` (`subarray`), а не копия: копия была бы аллокацией
 * на каждый тик (§17.2). Пока журнал пишется в один буфер, вид действителен сколько угодно долго —
 * `eventCount` только растёт, и ранее выданные окна не переписываются. С появлением двойной
 * буферизации (D118, D266) у вида появился срок: `detachEvents` отсоединяет буфер `transfer`-ом, и
 * все ранее выданные виды на него молча становятся пустыми, не бросив ни одного исключения.
 * Поэтому срез отдаётся представлению ДО отсоединения, а не после.
 *
 * @param state состояние волны, заведённое `startWave`
 * @param actions действия игрока; берутся только те, у которых `t` равен исполняемому тику
 * @param ticks 1, 2 или 3 (§17.7)
 * @returns вид на журнал: записи по `EVENT_STRIDE` слов, добавленные этими тиками
 */
export function stepWave(state: SimState, actions: Action[], ticks: 1 | 2 | 3): Int32Array {
  if (ticks !== 1 && ticks !== 2 && ticks !== 3) {
    throw new RangeError(`stepWave: ticks = ${String(ticks)}, а протокол допускает 1, 2 или 3 (§17.7)`);
  }
  const from = state.eventCount;
  // Пачка останавливается на конце волны (D267). Без этой проверки волна, кончившаяся посреди
  // пачки, доигрывает лишние тики: при ×3 на эталонной расстановке — 558 вместо 556, а `state.tick`
  // стоит первым словом `hashState`, поэтому вместе с числом тиков расходится и `hashWaveEnd`. Цена
  // ровно та, ради которой писался день 10: бой на скорости ×3 и его же реплей через `simulateWave`
  // давали разные хэши.
  for (let i = 0; i < ticks && !waveOver(state); i++) oneTick(state, actions);
  return state.events.subarray(from * EVENT_STRIDE, state.eventCount * EVENT_STRIDE);
}

/**
 * Волна кончилась — условие продолжения §8.17, взятое с обратным знаком (D267).
 *
 * Единственное место, где это условие написано. Копий не заводить: их было две — строка цикла
 * `simulateWave` и строка диспетчера Worker, — и разъезжались они молча, потому что обе зелены на
 * волне, которая кончается по `alive`, и обе слепы к потолку биома.
 *
 * Проверяется **до** тика, а `state.tick` растёт в конце тика (D189), поэтому волна, дошедшая до
 * потолка, исполняет ровно `waveCapTicks` тиков.
 *
 * @param state состояние волны
 */
export function waveOver(state: SimState): boolean {
  return !(state.tick < state.biome.waveCapTicks && (state.alive > 0 || state.pendingGroups > 0));
}

/** Один тик в порядке §17.2. Разбит на шаги-функции: порядок вызовов здесь и есть контракт. */
function oneTick(state: SimState, actions: Action[]): void {
  const tick = state.tick;

  // `WAVE_START` пишет первый тик, а не `startWave` (решение дня 2 №28): §8.17 складывает в
  // `WaveResult.events` только срезы, которые вернул `stepWave`, и запись, сделанная до первого
  // тика, в поток бы не попала.
  if (tick === 0) {
    pushEvent(state, EventType.WAVE_START, state.spec.wave, 0, state.spec.groups.length, state.spec.biomassBudget);
  }

  applyActions(state, actions, tick); // шаг −1 (D190)
  spawnStep(state, tick); //             шаг 0 (D73)
  transitionStep(state); //              шаг 1 (§7.4)
  moveStep(state); //                    шаг 2 (D74)
  towerStep(state, tick); //             шаг 3 (§6, D78)
  deathStep(state); //                   шаг 4 (§7.4)
  leakStep(state); //                    шаг 5 (D22, D97)

  // Шаг 6. §17.4 дословно: «Хэш каждого тика включается флагом `hashEveryTick` в тестах, `sim-cli`
  // и верификации реплеев; в игре и `evaluate` — в конце волны и на чекпоинтах». Состояние от
  // флага не зависит, поэтому выключенный флаг ничего не меняет, кроме времени (T-0.2.8).
  if (state.hashEveryTick) state.tickHash = hashState(state);

  // D189: инкремент — в самом конце, после шага хэша. Тогда первый исполненный тик видит ноль
  // (часы D78 отсчитываются «от тика 0 волны»), а после N тиков `state.tick === N`.
  state.tick = tick + 1;
}

// ── Шаг −1: действия игрока (D190) ───────────────────────────────────────────────────────────

/**
 * Применить действия этого тика. Фильтр по `a.t` — здесь, а не у вызывающего (D190).
 *
 * В фазе 0 исполняется одно действие — `priority` (смена приоритета башни): `vaccine` и `zone`
 * приходят с вакцинами и зонами фаз 1–2 («Не входит» карточки), и молча проглатывать их нельзя —
 * тихо пропущенное действие означало бы расхождение боя и реплея, ровно то, от чего защищает D190.
 *
 * Порядок применения — порядок массива: он же порядок записи в реплей (§17.6).
 */
function applyActions(state: SimState, actions: Action[], tick: number): void {
  for (let i = 0; i < actions.length; i++) {
    const action = actions[i];
    if (action.t !== tick) continue;
    if (action.type !== 'priority') {
      throw new Error(
        `stepWave: действие «${action.type}» приходит с фазами 1–2; в фазе 0 исполняется только priority`,
      );
    }
    applyPriority(state, action);
  }
}

/**
 * Смена приоритета башни — единственное действие внутри волны, доступное в фазе 0 (§6.3: игрок
 * меняет приоритет бесплатно и во время волны).
 *
 * Пишется **колонка** башни, а не `Layout`: живое значение приоритета лежит в
 * `TowerColumn.priority` (оно же в хэше), а постоянная правка расстановки — это `BuildAction`
 * того же имени и `applyBuildAction` (D119, T-0.5.6).
 *
 * Цель сбрасывается в −1, то есть перевыбор происходит на шаге башен **этого же тика**: ради этого
 * D190 и ставит действия шагом −1 («чтобы смена приоритета отработала до выстрелов того же тика»).
 * Без сброса новый приоритет проявился бы только на ближайшем тике, кратном пяти (D78).
 */
function applyPriority(state: SimState, action: Action): void {
  const slot = action.slot;
  const mode = action.mode;
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= state.layout.towers.length) {
    throw new RangeError(`stepWave: действие priority указывает слот ${String(slot)} вне расстановки`);
  }
  const code = TARGET_PRIORITIES.indexOf(mode as TargetPriority);
  if (code < 0) throw new Error(`stepWave: действие priority указывает режим «${String(mode)}», которого нет в C4`);
  state.towers.columns[TowerColumn.priority][slot] = code;
  state.towers.columns[TowerColumn.target][slot] = -1;
}

// ── Шаг 0: спавн (D73) ───────────────────────────────────────────────────────────────────────

/**
 * Выпустить всех, чей тик настал. Спавн — **шаг 0**, до переходов КА: существо на своём тике
 * спавна проходит все остальные шаги тика, то есть двигается и может быть обстреляно (D73).
 *
 * Группы обходятся по возрастанию индекса — тому же порядку, в котором они лежат в
 * `WaveSpec.groups` и в очереди спавна. Внутри группы существа выходят по одному с интервалом
 * `SpawnColumn.intervalTicks` (§7.6: 5 тиков, 3 при `swarm` > 0.5), а `nextTick` первого равен
 * `delayTicks` группы — абсолютному смещению от тика 0 волны (D98).
 */
function spawnStep(state: SimState, tick: number): void {
  const queue = state.spawnQueue;
  const groups = queue.length / SPAWN_STRIDE;
  for (let g = 0; g < groups; g++) {
    const at = g * SPAWN_STRIDE;
    // `while`, а не `if`: тик растёт по одному, поэтому за один тик группа выпускает не больше
    // одного существа, но условие `<=` делает шаг независимым от того, как считает вызывающий.
    while (queue[at + SpawnColumn.remaining] > 0 && queue[at + SpawnColumn.nextTick] <= tick) {
      spawnOne(state, g, at);
      queue[at + SpawnColumn.nextTick] += queue[at + SpawnColumn.intervalTicks];
      queue[at + SpawnColumn.remaining]--;
      if (queue[at + SpawnColumn.remaining] === 0) state.pendingGroups--;
    }
  }
}

/** Выпустить одно существо группы `g` (запись очереди по смещению `at`). */
function spawnOne(state: SimState, g: number, at: number): void {
  const slot = allocSlot(state);
  if (slot < 0) {
    // Ёмкость колонок считается по бюджету волны и по фактическому составу (`startWave`), поэтому
    // штатный спавн в неё укладывается всегда. Исчерпать её могут только осколки и споры фаз 1–2 —
    // и тогда это ошибка ёмкости, а не игровая ситуация: молча потерянное существо расходит хэш.
    throw new RangeError('stepWave: ёмкость колонок существ исчерпана — спавн потерял бы существо');
  }

  const classIndex = state.spawnQueue[at + SpawnColumn.classIndex];
  const spawnIndex = state.spawnQueue[at + SpawnColumn.spawnIndex];
  const phenotype = state.phenotypes[classIndex];
  const entrance = state.grid.spawns[spawnIndex];
  const columns = state.creatures.columns;

  columns[CreatureColumn.groupIndex][slot] = g;
  columns[CreatureColumn.x][slot] = entrance.x * CELL_UNITS + HALF_CELL_UNITS;
  columns[CreatureColumn.y][slot] = entrance.y * CELL_UNITS + HALF_CELL_UNITS;
  columns[CreatureColumn.hp][slot] = phenotype.maxHp;
  columns[CreatureColumn.maxHp][slot] = phenotype.maxHp;
  columns[CreatureColumn.speed][slot] = phenotype.speedUnitsPerTick;
  // §7.4: `[*] → dormant` при `latency` не меньше 0.5 с, `[*] → moving` при нуле. Ген `latency`
  // заперт в фазе 0 (§7.7), поэтому ветка `dormant` здесь недостижима — но правило описано
  // автоматом §7.4 целиком, и половина автомата хуже целого.
  columns[CreatureColumn.state][slot] = phenotype.latencyTicks > 0 ? CreatureState.dormant : CreatureState.moving;
  columns[CreatureColumn.stateTicks][slot] = 0;
  columns[CreatureColumn.cell][slot] = entrance.index;
  columns[CreatureColumn.lastSurfaceCell][slot] = entrance.index;
  columns[CreatureColumn.pathFrac][slot] = 0;
  columns[CreatureColumn.chokeCellsLeft][slot] = 0;
  columns[CreatureColumn.burnAcc][slot] = 0;
  // D315: выход со спавна — тоже вход в клетку, и правило `choke_pause` проверяется уже на этом тике.
  columns[CreatureColumn.cellEntered][slot] = 1;
  state.killerTower[slot] = KILLER_NONE;

  state.alive++;
  state.spawnedBiomass += phenotype.biomassCost;
  // §17.5: `SPAWN` — id существа, слот генома, `groupIndex`, вход. «Слот генома» — номер класса
  // поля, то есть индекс генома в `SimState.genomes`: другого слота у волны нет, а `groupIndex`
  // стоит отдельным полем `a` и связь с `WaveSpec` уже несёт (D117). Закреплено тестом «objectId
  // записи SPAWN — номер класса, а не индекс группы»: на волне из одного класса поле `objectId`
  // совпадает и с группой, и с входом, и подмена одного другим не видна.
  pushEvent(state, EventType.SPAWN, columns[CreatureColumn.id][slot], classIndex, g, spawnIndex);
}

// ── Шаг 1: переходы конечных автоматов (§7.4) ────────────────────────────────────────────────

/**
 * Переходы состояний всех существ **по возрастанию слота** (§7.4 шаг 1 в редакции D75: §17.2
 * говорит «по возрастанию `id`», но прав журнал — обход и хэш идут по слоту, а слот и `id`
 * расходятся сразу после первого переиспользования).
 *
 * В фазе 0 срабатывает ровно один переход из автомата §7.4 — `choke_pause`: `latency` и `burrow`
 * заперты (§7.7), а `dead` и `leaked` — работа шагов 4 и 5. Правило гена (C5 строка 7, §7.3):
 * `moving → waiting` при входе в клетку, у которой следующая по полю клетка имеет ≤2 проходимых
 * соседей (8-связность) и союзников меньше трёх; `waiting → moving` через `chokePauseTicks` или
 * при трёх союзниках; `waiting` не чаще одного раза на шесть клеток.
 *
 * «При входе в клетку» — буквально (D315): переход проверяется только на первом тике существа в
 * новой клетке, то есть при `cellEntered = 1`. Флаг ставит шаг движения прошлого тика на смене
 * клетки и спавн этого тика, а снимает этот шаг — у каждого существа, отработав его тик. Проверка
 * на каждом тике расходилась с правилом не только у стоящего существа: союзники уходят вперёд или
 * гибнут, пока кандидат идёт через клетку, и их число падало ниже трёх посреди неё — ожидание
 * включалось там, где на входе его не было.
 */
function transitionStep(state: SimState): void {
  const columns = state.creatures.columns;
  const stateColumn = columns[CreatureColumn.state];
  const ticksColumn = columns[CreatureColumn.stateTicks];
  const chokeColumn = columns[CreatureColumn.chokeCellsLeft];
  const enteredColumn = columns[CreatureColumn.cellEntered];

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    const creatureState = stateColumn[slot];
    const phenotype = phenotypeOf(state, slot);

    if (creatureState === CreatureState.dormant) {
      // §7.4: `dormant` длится `latency` секунд, затем существо идёт. Переход сбрасывает счётчик
      // двенадцати клеток `burrow` — вместе с самим `burrow` это фаза 2.
      if (ticksColumn[slot] >= phenotype.latencyTicks) changeState(state, slot, CreatureState.moving);
    } else if (creatureState === CreatureState.waiting) {
      if (ticksColumn[slot] >= phenotype.chokePauseTicks || allyCount(state, slot) >= ALLY_BREAKTHROUGH) {
        changeState(state, slot, CreatureState.moving);
        chokeColumn[slot] = CHOKE_COOLDOWN_CELLS;
      }
    } else if (creatureState === CreatureState.moving) {
      if (
        phenotype.chokePauseTicks > 0 &&
        enteredColumn[slot] === 1 &&
        chokeColumn[slot] === 0 &&
        chokeAhead(state, slot) &&
        allyCount(state, slot) < ALLY_BREAKTHROUGH
      ) {
        changeState(state, slot, CreatureState.waiting);
      }
    }
    enteredColumn[slot] = 0;

    // Счётчик растёт **после** проверки и одинаково во всех ветках, включая ту, где состояние
    // только что сменилось: `stateTicks` — это «сколько тиков уже прожито в состоянии», а тик,
    // который идёт прямо сейчас, тратится в новом состоянии целиком. Инкремент только в ветке
    // «перехода не было» сдвигал бы каждое ожидание на один тик, и обе длительности §7.4
    // (`latency` и `choke_pause`) оказались бы на единицу длиннее заявленных.
    ticksColumn[slot]++;
  }
}

/** Сменить состояние существа: колонка, обнулённый счётчик тиков и запись `STATE_CHANGE`. */
function changeState(state: SimState, slot: number, next: CreatureState): void {
  const columns = state.creatures.columns;
  const previous = columns[CreatureColumn.state][slot];
  columns[CreatureColumn.state][slot] = next;
  columns[CreatureColumn.stateTicks][slot] = 0;
  // §17.5: `STATE_CHANGE` — id существа, 0, прежнее состояние, новое (коды D176). Смерть и утечка
  // своей записи `STATE_CHANGE` не получают: у них есть собственные типы `DEATH` и `LEAK`, и вторая
  // запись о том же переходе удвоила бы поток без единого нового факта.
  pushEvent(state, EventType.STATE_CHANGE, columns[CreatureColumn.id][slot], 0, previous, next);
}

/**
 * Следующая по полю клетка — узкое место: у неё не больше `CHOKE_NEIGHBOR_MAX` проходимых соседей
 * в 8-связности (C5 строка 7).
 *
 * Проходимость — `walkable`, то есть без параметров класса: то же прочтение, что у §5.2 и у
 * `canPlace`. Это решение D311, а не пробел: узкое место — свойство карты, а не класса. После D309
 * строма закрыта классу без генов маршрута, и по его проходимости почти каждая клетка сосуда
 * шириной в одну клетку среди стромы стала бы узким местом (два соседа — сосуд до и после), а враг с
 * `choke_pause` тормозил бы на каждом шаге. Поэтому строма здесь считается проходимой для всех
 * (закреплено тестом `sim.test.ts` «D311 · узкое место choke_pause считается по карте»).
 */
function chokeAhead(state: SimState, slot: number): boolean {
  const grid = state.grid;
  const next = nextCellOf(state, slot);
  if (next < 0) return false;

  let passable = 0;
  for (let o = 0; o < 8; o++) {
    if (walkable(grid, neighbor(grid, next, o))) passable++;
  }
  return passable <= CHOKE_NEIGHBOR_MAX;
}

/** Следующая по полю клетка существа (поле «с барьером», C3) или −1, если хода нет (D102). */
function nextCellOf(state: SimState, slot: number): number {
  const cell = state.creatures.columns[CreatureColumn.cell][slot];
  const dir = flowDir(state, classIndexOf(state, slot), FLOW_VARIANT.withBarrier, cell);
  if (dir < 0) return -1;
  return neighbor(state.grid, cell, dir);
}

/**
 * Союзников у существа — D187: любое **живое** существо волны, кроме самого кандидата, в любом
 * состоянии, центр которого не дальше `ALLY_RADIUS_UNITS`; сравнение квадратами расстояний.
 *
 * Форма та же, что D184 дал `most_grouped`, и это сознательно: два соседства в одном тике,
 * различающиеся только радиусом, разошлись бы на ревью и в хэше.
 */
function allyCount(state: SimState, slot: number): number {
  const columns = state.creatures.columns;
  const stateColumn = columns[CreatureColumn.state];
  const x = columns[CreatureColumn.x][slot];
  const y = columns[CreatureColumn.y][slot];
  let count = 0;
  for (let other = 0; other < state.creatures.count; other++) {
    if (other === slot || state.occupied[other] === 0) continue;
    const otherState = stateColumn[other];
    if (otherState === CreatureState.dead || otherState === CreatureState.leaked) continue;
    const dx = columns[CreatureColumn.x][other] - x;
    const dy = columns[CreatureColumn.y][other] - y;
    if (dx * dx + dy * dy <= ALLY_RADIUS_UNITS * ALLY_RADIUS_UNITS) count++;
  }
  return count;
}

// ── Шаг 2: движение (D74) ────────────────────────────────────────────────────────────────────

/**
 * Движение по полю класса и всё, что считается «раз в тик на существо»: телеметрия времени, доля
 * пути и запись `MOVE`.
 *
 * Сдвиг вдоль хода — D74 дословно: `x += trunc(speed × dirX / 1024)`, `y += trunc(speed × dirY /
 * 1024)` по табличному вектору направления; клетка = `(trunc(y/1024), trunc(x/1024))` и
 * пересчитывается **после** сдвига; перелёт через клетку не корректируется. Столкновений нет (D100):
 * существа проходят друг сквозь друга, ёмкость клетки не ограничена.
 *
 * Поперёк хода — D310: на ортогональном ходу поперечная координата стягивается к оси клетки
 * (`stepTowardAxis`), на диагональном — нет. Порядок внутри тика существа закреплён: (1) направление
 * и скорость читаются по клетке **до** сдвига; (2) сдвиг вдоль хода по D74; (3) стягивание поперёк;
 * (4) пересчёт клетки. Шаги 2 и 3 трогают разные координаты, поэтому их порядок на результат не
 * влияет, а стягивание клетку не меняет — оно не переходит середину. Клетка пересчитывается один раз,
 * после обоих.
 *
 * На клетке с `dir = −1` существо стоит на месте (D102) — и тик от этого не срывается. Детектор
 * «застрял» и колонка `stallTicks` — T-0.9.1 («Не входит» карточки).
 *
 * Состояние `underground` здесь только перечислено: множитель скорости ×0.6, переключение на поле
 * «без барьера» и обновление `lastSurfaceCell` приходят вместе с геном `burrow` в фазах 1–2 («Не
 * входит» карточки), а в фазе 0 ген заперт (§7.7) и ветка недостижима.
 *
 * Замедление применяется здесь, а не хранится в колонке: колонка `speed` — собственная скорость
 * существа (она в хэше), а поле — свойство клетки. Величина — C5 ген 0 и ген 11: `speed × (1 −
 * slow · (1 − resist_signal))`, где сильнейший источник даёт `slowPermilleAt` (D82, D181).
 *
 * `MOVE` пишется **на каждое живое существо каждый тик** (H05, вариант «а», D117): представление
 * восстанавливает картинку только из потока событий, и пропуск записи у неподвижного существа
 * оставил бы его без позиции.
 */
function moveStep(state: SimState): void {
  const columns = state.creatures.columns;
  const stateColumn = columns[CreatureColumn.state];
  const cellColumn = columns[CreatureColumn.cell];
  const xColumn = columns[CreatureColumn.x];
  const yColumn = columns[CreatureColumn.y];
  const chokeColumn = columns[CreatureColumn.chokeCellsLeft];
  const enteredColumn = columns[CreatureColumn.cellEntered];
  const grid = state.grid;

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    const creatureState = stateColumn[slot];
    const telemetry = telemetryOf(state, slot);

    if (creatureState === CreatureState.moving || creatureState === CreatureState.underground) {
      const cell = cellColumn[slot];
      const dir = flowDir(state, classIndexOf(state, slot), FLOW_VARIANT.withBarrier, cell);
      if (dir >= 0) {
        const speed = effectiveSpeed(state, slot, cell);
        const vector = DIR_VECTORS[dir];
        xColumn[slot] += Math.trunc((speed * vector[0]) / CELL_UNITS);
        yColumn[slot] += Math.trunc((speed * vector[1]) / CELL_UNITS);
        // D310: ход по вертикали стягивает x, ход по горизонтали — y; диагональ (обе проекции ≠ 0) —
        // ничего.
        if (vector[0] === 0) xColumn[slot] = stepTowardAxis(xColumn[slot], speed);
        else if (vector[1] === 0) yColumn[slot] = stepTowardAxis(yColumn[slot], speed);
        const next = Math.trunc(yColumn[slot] / CELL_UNITS) * grid.width + Math.trunc(xColumn[slot] / CELL_UNITS);
        if (next !== cell) {
          cellColumn[slot] = next;
          enteredColumn[slot] = 1;
          if (creatureState === CreatureState.moving) columns[CreatureColumn.lastSurfaceCell][slot] = next;
          if (chokeColumn[slot] > 0) chokeColumn[slot]--;
          updatePathFrac(state, slot, next, telemetry);
        }
      }
      // D76: тики в `moving` и `underground` — слагаемое `lifetime` приспособленности.
      telemetry.sumActiveTicks++;
      // Та же величина поштучно (D205): сумма по группе не даёт разложить себя обратно по
      // существам, а предел `T_norm` стоит на каждом из них. Счётчик живёт вне колонок (D216),
      // читается только свёрткой и в хэш не входит.
      state.activeTicks[slot]++;
    } else {
      // C6, D76: `dormant` и `waiting` идут в `idleTicks`, а не в активные тики, — «ожидание не
      // приносит фитнес даром» (§7.4).
      telemetry.idleTicks++;
      if (creatureState === CreatureState.waiting) {
        const landmark = waitLandmarkOf(state, slot);
        if (landmark >= 0) telemetry.chokeWaitTicksByLandmark[landmark]++;
      }
    }

    accumulateZoneTicks(state, cellColumn[slot], telemetry);
    pushEvent(state, EventType.MOVE, columns[CreatureColumn.id][slot], 0, xColumn[slot], yColumn[slot]);
  }
}

/**
 * Поперечная координата после стягивания к оси клетки за тик (D310): к середине `trunc(c / 1024) ×
 * 1024 + 512` на `min(|отступ|, speed)`.
 *
 * **Чья клетка.** D310 говорит «к середине его клетки», а по D74 клетка пересчитывается после сдвига
 * вдоль хода. Для поперечной оси это одна и та же клетка: ортогональный сдвиг меняет только
 * продольную координату, а середина поперёк хода задаётся поперечной, поэтому она берётся из самой
 * координаты. На повороте это столбец (ряд) клетки поворота — ось сосуда, в который существо
 * поворачивает: вошедшее в клетку (20, 2) у западной кромки выходит на ось столбца 20 за восемь
 * тиков, ещё не покинув ряд 2 (`sim.test.ts`, «D310»).
 *
 * **Скорость** — та же, что у сдвига вдоль хода: собственная, урезанная замедлением
 * (`effectiveSpeed`). «Не быстрее скорости» (C3) — значит не быстрее, чем существо идёт в этот тик;
 * замедленное тело не выправляется поперёк быстрее, чем идёт вперёд.
 *
 * Середину стягивание не переходит (`min`), поэтому клетку не меняет и из неё не выводит. Отступ по
 * модулю не больше половины клетки, скорость — Int32: переполнения нет.
 *
 * @param c поперечная координата, единицы (≥ 0: поле начинается в нуле)
 * @param speed скорость этого тика, единиц
 */
function stepTowardAxis(c: number, speed: number): number {
  const offset = c - (Math.trunc(c / CELL_UNITS) * CELL_UNITS + HALF_CELL_UNITS);
  if (offset > 0) return c - Math.min(offset, speed);
  if (offset < 0) return c + Math.min(-offset, speed);
  return c;
}

/**
 * Скорость существа на клетке: собственная скорость, урезанная сильнейшим источником замедления с
 * поправкой на `resist_signal` (C5 гены 0 и 11, D82, D181).
 *
 * Обе величины в промилле и обе усекаются `Math.trunc`, как всякое деление в ядре (§17.2).
 */
function effectiveSpeed(state: SimState, slot: number, cell: number): number {
  const speed = state.creatures.columns[CreatureColumn.speed][slot];
  const slow = slowPermilleAt(state.grid, cell);
  if (slow === 0) return speed;
  const resistSignal = phenotypeOf(state, slot).resist[3];
  const slowEff = Math.trunc((slow * (PERMILLE - resistSignal)) / PERMILLE);
  return Math.trunc((speed * (PERMILLE - slowEff)) / PERMILLE);
}

/**
 * Доля пройденного пути — D76: `1000 − trunc(dist_base(cell) × 1000 / dist_base(spawnCell))`,
 * величина монотонная (колонка хранит максимум за жизнь).
 *
 * Знаменатель — базовое расстояние клетки спавна **этого** существа: у двух входов `bloodstream`
 * он разный, поэтому берётся вход его группы, а не первый вход биома.
 *
 * В телеметрию списывается **приращение** максимума, а не сам максимум: тогда
 * `sumMaxPathFracPermille` в любой момент равна сумме максимумов по всем существам группы —
 * включая тех, кто дожил до потолка волны, и тех, чей слот уже освобождён и обнулён (D75).
 */
function updatePathFrac(state: SimState, slot: number, cell: number, telemetry: GroupTelemetry): void {
  const denominator = state.distBase[spawnCellOf(state, slot)];
  const frac = denominator > 0 ? PERMILLE - Math.trunc((state.distBase[cell] * PERMILLE) / denominator) : PERMILLE;
  const column = state.creatures.columns[CreatureColumn.pathFrac];
  if (frac > column[slot]) {
    telemetry.sumMaxPathFracPermille += frac - column[slot];
    column[slot] = frac;
  }
}

/**
 * Тики под полем башни — `zoneTicksByTower` (C6): существо на клетке, накрытой башней, у которой
 * есть поле замедления (в фазе 0 это `mast_cell`, D105, D162).
 *
 * Быстрый выход по `slowPermille[cell]`: клетка без единого источника замедления — общий случай, и
 * на ней покрытие не разворачивается вовсе.
 */
function accumulateZoneTicks(state: SimState, cell: number, telemetry: GroupTelemetry): void {
  const field = state.grid.towerField;
  if (field.slowPermille[cell] === 0) return;
  const to = field.coverStart[cell + 1];
  for (let i = field.coverStart[cell]; i < to; i++) {
    const tower = field.coverTower[i];
    if (towerSlowPermille(towerDataOf(state, tower)) > 0) telemetry.zoneTicksByTower[tower]++;
  }
}

// ── Шаг 3: башни (§6, D78, D86) ──────────────────────────────────────────────────────────────

/**
 * Башни: перевыбор цели, удары, периодика — в порядке контракта карточки.
 *
 * Часы (D78) трёх видов. Плановый перевыбор — при `tick % 5 == 0`, и вдобавок **немедленный** при
 * любой потере валидности цели: смерть, утечка, выход из радиуса, зарывание (D86) — без него башня
 * простаивала бы до четырёх тиков после каждого убийства. Периодика — при `tick % 10 == 0`. И то и
 * другое отсчитывается от тика 0 волны. Кулдаун удара — персональный счётчик башни, стартующий с
 * нуля: башня стреляет на первом же тике, когда у неё есть цель.
 *
 * Башни обходятся по возрастанию слота в `Layout.towers` — тому же индексу, которым телеметрия
 * ведёт `deathsByTower` и `hitsByTower` (C6), и тому же, по которому колонки башен лежат в хэше.
 *
 * Порядок «сначала все удары, потом периодика» взят из контракта карточки («выбор цели, удары,
 * периодика») и закреплён здесь: от него зависит, кто попадёт в `DEATH.objectId` у существа,
 * которое добивают в один тик удар и горение, — то есть атрибуция карт мутаций дня 4.
 */
function towerStep(state: SimState, tick: number): void {
  const towers = state.layout.towers;
  const targetColumn = state.towers.columns[TowerColumn.target];
  const cooldownColumn = state.towers.columns[TowerColumn.cooldown];
  const planned = tick % RETARGET_INTERVAL_TICKS === 0;

  for (let t = 0; t < towers.length; t++) {
    const data = towerDataOf(state, t);
    const previous = targetColumn[t];
    if (planned || previous < 0 || !targetValid(state, t, previous)) {
      const next = selectTarget(state, t);
      if (next !== previous) {
        targetColumn[t] = next;
        // Перевыбор списывается группе новой цели: это она «перетянула» башню на себя
        // (`{retargets}` шаблона `T_GROUP`, C13). Перевыбор в пустоту (−1) списывать некому.
        if (next >= 0) telemetryOf(state, next).retargetsByTower[t]++;
      }
    }

    // Башня без удара (`hitTicks = 0` — поле, аура, стена; §24.3) кулдауна не заводит вовсе: у неё
    // нет ни цели, ни выстрела, а ноль в кулдауне читался бы как «стреляет каждый тик» (D182).
    if (data.hitTicks === 0) continue;
    if (cooldownColumn[t] > 0) cooldownColumn[t]--;
    const target = targetColumn[t];
    if (cooldownColumn[t] !== 0 || target < 0) continue;
    fire(state, t, data, target);
    cooldownColumn[t] = hitTicksEff(state.content, towers[t]);
  }

  if (tick % PERIODIC_INTERVAL_TICKS === 0) periodicStep(state);
}

/**
 * Выстрел башни по цели: одна запись `TOWER_SHOT`, затем по записи `HIT` на каждого задетого.
 *
 * Все выстрелы мгновенные (D85): урон применяется на том же тике, полёт снаряда — визуал слоя
 * представления. Площадь считает `aoeTargets` (D84): центр — позиция цели, сама цель получает урон
 * ровно один раз.
 *
 * Урон применяется сразу, а тело снимается на шаге смертей (§17.2, разбор H1 отчёта готовности):
 * поэтому выстрелы по существу, у которого HP уже ноль, в том же тике пропадают — это норма, а не
 * потеря. HP клампится в ноль внутри `applyDamage`, в минус не уходит.
 *
 * «Пропадает» тут — про две разные величины, и их нельзя путать.
 *
 * 1. **Добивание.** `killerTower` ставит только удар, переведший HP из положительного в ноль:
 *    сравнивается `before > 0`. Иначе вторая башня того же тика, стреляющая по уже нулевому HP,
 *    переписала бы `killerTower` и забрала себе `DEATH.objectId` («слот башни-добивателя», §17.5)
 *    и `deathsByTower` (C6) — то есть атрибуцию карт мутаций дня 4. Это же условие защищает и от
 *    «последнего источника урона»: горение, догоревшее после чужого удара, смерть себе не пишет.
 * 2. **Телеметрия урона.** В `damageTaken`, `damageByTower` и `damageByType` идёт **поглощённое**
 *    HP (`before − after`), а не назначенный урон: §17.5 объявляет `damageTaken` как «поглощённый
 *    урон, все источники», а §8.5 берёт его слагаемым `absorbed_n` («поглощение урона»). Существо
 *    с 15 HP не может поглотить 40, и пропавший выстрел не должен раздувать ни фитнес дня 3, ни
 *    карты дня 4. Поле `a` записи `HIT` при этом остаётся назначенным уроном — §17.5 задаёт его
 *    дословно как «урон после стойкостей», и представление рисует именно его.
 *
 * `hitsByTower` считает попадания, а не урон (C13: «фактические попадания, не выстрелы»), поэтому
 * пропавший выстрел из него не исчезает: он состоялся.
 */
function fire(state: SimState, tower: number, data: TowerData, target: number): void {
  const idColumn = state.creatures.columns[CreatureColumn.id];
  const hpColumn = state.creatures.columns[CreatureColumn.hp];
  const typeCode = damageTypeCode(data.damageType);

  pushEvent(state, EventType.TOWER_SHOT, tower, idColumn[target], typeCode, 0);
  telemetryOf(state, target).shotsByTower[tower]++;

  const hit = aoeTargets(state, tower, target, state.aoeScratch);
  for (let i = 0; i < hit; i++) {
    const slot = state.aoeScratch[i];
    const before = hpColumn[slot];
    const damage = applyDamage(state, tower, slot, data.hitDamage, data.damageType);
    const absorbed = before - hpColumn[slot];
    pushEvent(state, EventType.HIT, idColumn[slot], tower, damage, typeCode);

    const telemetry = telemetryOf(state, slot);
    telemetry.hitsByTower[tower]++;
    telemetry.damageByTower[tower] += absorbed;
    telemetry.damageByType[typeCode] += absorbed;
    telemetry.damageTaken += absorbed;
    // «Из них по выжившим» (C6) — попадания, которые существо пережило: числитель `{survive_share}`
    // шаблона `T_HP`, то есть мера того, что линия стала толще, а не того, кто дожил до конца волны.
    if (hpColumn[slot] > 0) telemetry.hitByTowerSurvived[tower]++;
    else if (before > 0) state.killerTower[slot] = tower;
  }
}

/**
 * Периодический урон всем горящим — раз в 10 тиков (D78). Механику ведёт `applyPeriodic`
 * (T-0.2.4), здесь — телеметрия и атрибуция смерти.
 *
 * Источник горения в колонках не хранится (решение T-0.2.4: тип периодического урона в фазе 0
 * один), поэтому в `damageByTower` периодика не попадает, а добивание записывается как
 * `KILLER_PERIODIC` — смерть без слота башни.
 *
 * Буфер `periodicScratch` несёт **поглощённое** HP, а не назначенное начисление (`applyPeriodic`
 * кладёт туда снятое): телеметрия урона считает поглощённое по той же причине, что и на ударе
 * башни (§17.5 — «поглощённый урон, все источники»). Нулевая запись означает «начисления не было
 * или поглощать было нечего» — в обоих случаях телеметрии и добиванию тут делать нечего.
 */
function periodicStep(state: SimState): void {
  const count = state.creatures.count;
  state.periodicScratch.fill(0, 0, count);
  applyPeriodic(state, state.periodicScratch);

  // Горение нейтрофила — единственный периодический источник прототипа, и его тип совпадает с
  // типом удара башни (C4, C5 ген 3): `oxidative`.
  const typeCode = damageTypeCode('damage:oxidative');
  for (let slot = 0; slot < count; slot++) {
    const absorbed = state.periodicScratch[slot];
    if (absorbed === 0) continue;
    const telemetry = telemetryOf(state, slot);
    telemetry.damageByType[typeCode] += absorbed;
    telemetry.damageTaken += absorbed;
    // Добивание записывается на периодику только если добила именно она: `killerTower` ставит
    // ТОЛЬКО убивающий удар, поэтому уже занятое значение означает, что существо в этом же тике
    // добила башня, а горение пришло по нулевому HP и смерть себе не присваивает.
    if (state.creatures.columns[CreatureColumn.hp][slot] === 0 && state.killerTower[slot] === KILLER_NONE) {
      state.killerTower[slot] = KILLER_PERIODIC;
    }
  }
}

// ── Шаг 4: смерти (§7.4, D75) ────────────────────────────────────────────────────────────────

/**
 * Смерти — по возрастанию слота (§7.4 шаг 4 в редакции D75).
 *
 * Тело снимается здесь, а не в момент обнуления HP: урон применяется сразу, а удаление отложено,
 * поэтому выстрелы по уже нулевому HP в том же тике пропадают (§17.2, разбор H1). Слот
 * освобождается **после** того, как накопленное списано в телеметрию: `freeSlot` обнуляет слот
 * целиком (D75), и `pathFrac` с ним.
 *
 * Осколки `split_on_death` и бросок споры `spores` — фаза 2, их гены заперты («Не входит»
 * карточки); в порядке §7.4 они стоят здесь же, сразу после снятия тела.
 *
 * Здесь же первая из трёх точек свёртки поштучного времени жизни (D216): счётчик слота лежит вне
 * колонок, `freeSlot` обнуляет слот целиком, и после него читать уже нечего.
 */
function deathStep(state: SimState): void {
  const columns = state.creatures.columns;
  const hpColumn = columns[CreatureColumn.hp];
  const stateColumn = columns[CreatureColumn.state];
  const lifetimeCap = lifetimeNormTicks(state.content, state.biome);

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    if (hpColumn[slot] > 0) continue;
    const creatureState = stateColumn[slot];
    if (creatureState === CreatureState.dead || creatureState === CreatureState.leaked) continue;

    const killer = state.killerTower[slot];
    const cause = killer >= 0 ? DeathCause.strike : DeathCause.periodic;
    stateColumn[slot] = CreatureState.dead;
    pushEvent(state, EventType.DEATH, columns[CreatureColumn.id][slot], killer >= 0 ? killer : -1, cause, 0);

    const telemetry = telemetryOf(state, slot);
    if (killer >= 0) telemetry.deathsByTower[killer]++;
    foldLifetimeTicks(telemetry, state.activeTicks[slot], lifetimeCap);
    state.deathHeat[columns[CreatureColumn.cell][slot]]++;
    state.killed++;
    // Биомасса убитого — тем же доступом, что и у утечки: доход §11.2 считает СУММУ за волну,
    // иначе осколки и споры стоимостью 4 давали бы 0 или 1 АТФ случайно (D12).
    state.killedBiomass += phenotypeOf(state, slot).biomassCost;
    state.alive--;
    dropTarget(state, slot);
    freeSlot(state, slot);
  }
}

// ── Шаг 5: утечка (D22, D97) ─────────────────────────────────────────────────────────────────

/**
 * Достижение ядра и утечка — засчитывается в любом состоянии существа, включая `underground`
 * (D28, §7.4 шаг 5).
 *
 * Урон ядру равен `biomassCost` существа, делённому на `run.leakDamageDivisor` (D22, D199).
 * Штатное значение делителя — 1, и тогда деления нет вовсе: дешёвые штаммы не бьют больнее на
 * единицу биомассы, и ни одно число волны не меняется. При делителе больше единицы деление
 * целочисленное — `Math.trunc` (§17.2).
 *
 * Делится **только урон ядру** — `coreDamage`, `coreHp` и поле урона события `LEAK`. Утёкшая
 * биомасса `leakedBiomass` берёт `biomassCost` неделёным при любом делителе: она числитель
 * `leak_permille` (§12.5), метрик §18.4 и слова `hashWaveEnd` (D188), то есть мера биомассы, а не
 * урона. Совпадение двух величин при делителе 1 — следствие, а не тождество полей (D175).
 *
 * Волна при нуле HP ядра **не обрывается** (D97): она доигрывается до конца, `coreHp` клампится в
 * ноль, состояние `defeat` показывается после волны. Обрыв сделал бы длину волны зависимой от
 * урона и сломал сравнение прогонов. `coreDamage` при этом продолжает расти: он считает нанесённый
 * урон, а не отнятые HP (§8.5, `coreDamage_n`).
 *
 * Маршрут утечки берётся по клетке **входа** существа, а не по клетке ядра: `routeTag` клеток ядра
 * у `bloodstream` равен тегу центра, одинаковому для обоих входов, и разметка «север/юг» на нём
 * теряется. Вход же — это и есть маршрут, который выбрал `path_preference` (C5 ген 6, шаблон
 * `T_ROUTE`).
 *
 * Вторая точка свёртки поштучного времени жизни (D216) — по той же причине, что и на шаге смертей:
 * утёкший слот освобождается, и счётчик вне колонок надо списать до `freeSlot`.
 */
function leakStep(state: SimState): void {
  const columns = state.creatures.columns;
  const cellColumn = columns[CreatureColumn.cell];
  const lifetimeCap = lifetimeNormTicks(state.content, state.biome);

  for (let slot = 0; slot < state.creatures.count; slot++) {
    if (state.occupied[slot] === 0) continue;
    const cell = cellColumn[slot];
    if (state.grid.cells[cell] !== CellType.core_organ) continue;

    const biomass = phenotypeOf(state, slot).biomassCost;
    // Делитель применяет `leakDamage` — общая функция шага утечки и знаменателя приспособленности
    // (D206): вторая копия этого выражения разошлась бы с первой при первом же повороте ручки.
    const damage = leakDamage(state.content.tuning, biomass);
    columns[CreatureColumn.state][slot] = CreatureState.leaked;
    state.coreDamage += damage;
    state.coreHp = Math.max(0, state.coreHp - damage);
    state.leakedBiomass += biomass;
    state.leakedCount++;
    state.alive--;
    state.leakHeat[cell]++;
    const telemetry = telemetryOf(state, slot);
    telemetry.leakByRoute[state.grid.routeTag[spawnCellOf(state, slot)]]++;
    foldLifetimeTicks(telemetry, state.activeTicks[slot], lifetimeCap);
    pushEvent(state, EventType.LEAK, columns[CreatureColumn.id][slot], 0, damage, state.coreHp);
    dropTarget(state, slot);
    freeSlot(state, slot);
  }
}

// ── Общее ────────────────────────────────────────────────────────────────────────────────────

/**
 * Снять освобождаемый слот с прицела всех башен — зовётся на шагах смертей и утечки перед
 * `freeSlot`.
 *
 * D86 требует немедленного перевыбора при **любой** потере валидности цели, но `TowerColumn.target`
 * хранит только слот, а не существо: колонок башни семь (§17.5, D177), и восьмая — под `id` цели —
 * была бы правкой раскладки, замерзающей в хэше. Слот же переиспользуется минимальным индексом
 * (D75), поэтому уже на следующем тике «слот занят» снова истинно, `targetValid` возвращает `true`
 * и башня молча наследует ДРУГОЕ существо — то, которое выбрало переиспользование слота, а не
 * приоритет §6.3. Если персональный кулдаун истекает внутри окна между плановыми перевыборами
 * (первый выстрел башни не обязан приходиться на тик, кратный пяти, — D78), она по нему и выстрелит.
 *
 * Сброс в −1 закрывает разрыв там, где он возникает, — в момент исчезновения существа, — и стоит
 * одного прохода по башням на смерть. Обход по возрастанию слота башни, как и весь остальной тик.
 */
function dropTarget(state: SimState, slot: number): void {
  const targetColumn = state.towers.columns[TowerColumn.target];
  for (let t = 0; t < targetColumn.length; t++) {
    if (targetColumn[t] === slot) targetColumn[t] = -1;
  }
}

/** Номер класса поля существа: `groupIndex` → запись очереди спавна → `SpawnColumn.classIndex`. */
function classIndexOf(state: SimState, slot: number): number {
  const group = state.creatures.columns[CreatureColumn.groupIndex][slot];
  return state.spawnQueue[group * SPAWN_STRIDE + SpawnColumn.classIndex];
}

/** Клетка входа группы, которой принадлежит существо: знаменатель `pathFrac` и маршрут утечки. */
function spawnCellOf(state: SimState, slot: number): number {
  const group = state.creatures.columns[CreatureColumn.groupIndex][slot];
  return state.grid.spawns[state.spawnQueue[group * SPAWN_STRIDE + SpawnColumn.spawnIndex]].index;
}

/** Запечённый фенотип класса, которому принадлежит существо (аллокаций в тике нет, §17.2). */
function phenotypeOf(state: SimState, slot: number): SimState['phenotypes'][number] {
  return state.phenotypes[classIndexOf(state, slot)];
}

/** Телеметрия группы существа: индекс записи равен `groupIndex` (C6, D117). */
function telemetryOf(state: SimState, slot: number): GroupTelemetry {
  return state.telemetry[state.creatures.columns[CreatureColumn.groupIndex][slot]];
}

/** Данные типа башни по её слоту в `Layout.towers`. */
function towerDataOf(state: SimState, tower: number): TowerData {
  const type = state.layout.towers[tower].type;
  const data = state.content.towers[type];
  if (data === undefined) throw new Error(`stepWave: башня «${type}» не найдена в контенте`);
  return data;
}

/** Код типа урона — индекс в `DAMAGE_TYPES`: поле `a` записи `TOWER_SHOT` и `b` записи `HIT`. */
function damageTypeCode(type: DamageType): number {
  return DAMAGE_TYPES.indexOf(type);
}

/**
 * Ориентир тика ожидания — D315: ориентир следующей по полю клетки, той самой, что `chokeAhead`
 * проверяет на узкое место, а без него — ориентир клетки ожидания; −1, если нет ни того, ни другого.
 *
 * Ожидающее стоит ПЕРЕД узким местом по построению правила, а ориентиры перемычек `bloodstream`
 * покрывают сами перемычки: запись по клетке ожидания их не находила, и карта `T_CHOKE`
 * отбрасывалась за пустой телеметрией.
 */
function waitLandmarkOf(state: SimState, slot: number): number {
  const next = nextCellOf(state, slot);
  const ahead = next < 0 ? -1 : landmarkOf(state, next);
  if (ahead >= 0) return ahead;
  return landmarkOf(state, state.creatures.columns[CreatureColumn.cell][slot]);
}

/**
 * Ориентир биома, накрывающий клетку, или −1: индекс `chokeWaitTicksByLandmark` (C6).
 *
 * При пересечении прямоугольников берётся ориентир с наименьшим индексом — стабильный ключ (§17.2),
 * а не первый встреченный по геометрии.
 */
function landmarkOf(state: SimState, cell: number): number {
  const width = state.grid.width;
  const x = cell % width;
  const y = Math.trunc(cell / width);
  const landmarks = state.biome.landmarks;
  for (let i = 0; i < landmarks.length; i++) {
    const rectangles = landmarks[i].cells;
    for (let r = 0; r < rectangles.length; r++) {
      const box = rectangles[r];
      if (x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1) return i;
    }
  }
  return -1;
}
