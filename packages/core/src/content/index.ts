/**
 * Индекс контента: сборка `ContentIndex` из уже прочитанных JSON и хэш контента (GDD §17.1, C13).
 *
 * Ввода-вывода здесь нет и быть не может: `packages/core` не импортирует ни Node API, ни `fetch`
 * (§17.1), поэтому файлы читает вызывающая сторона — `apps/game` через `fetch` (T-0.5.1), `sim-cli`
 * через `fs` (T-0.2.7), тесты через импорт JSON, — а `loadContent` остаётся чистой функцией от
 * разобранного JSON. Функция, которая внутри позвала бы `fs`, сломала бы и Worker дня 6, и
 * браузерную сборку дня 5.
 *
 * На дне 1 в индексе одна ветка — `biomes`. Остальные дописывают, не переписывая файл: `towers` и
 * `genes` — T-0.2.1, `tuning` — T-0.3.1, палитру — T-0.5.2, fallback-волны — T-0.9.4.
 */

// Таблицы генов объявлены и собираются в модуле генома (`GeneTables`, `buildGeneTables`), а живут
// полями индекса: §8.17 и контракт T-0.2.2 записаны индексацией `GENE_RANGE[i]`, и собрать их надо
// один раз — при загрузке контента. Обратной зависимости нет: `genome/genome.ts` берёт отсюда
// только типы (`import type`), поэтому цикла в рантайме не возникает.
import { buildDistBase } from '../flowfield/flowfield';
import type { GeneTables } from '../genome/genome';
import { buildGeneTables } from '../genome/genome';
import { fnv1a32Str } from '../hash/fnv';
// `TargetPriority` — enum `priority` схемы башни, но живёт он там, где его закрепляет таблица
// «Скелет репозитория»: `sim/layout.ts`, вместе с `TowerInstance.priority` (§17.5). Второй
// экземпляр здесь дал бы два типа с одним именем в одном пакете, как только T-0.2.3 заведёт
// расстановку.
import type { TargetPriority } from '../sim/layout';
import { TARGET_PRIORITIES } from '../sim/layout';
import type { BiomeData, BiomeJson } from './biome';
import { GENE_COUNT, loadBiome } from './biome';

/**
 * Прочитанные файлы пакета `content` — вход `loadContent`.
 *
 * Раскладка: контент лежит агрегатами, ключ записи совпадает с её `id` (`data/biomes.json` —
 * объект `{ "biome:bloodstream": { … } }`). Причина в §17.1: `apps/game` грузит контент через
 * `fetch` и каталог перечислить не может, а манифеста файлов ни один документ не описывает —
 * значит число файлов фиксировано, и поле здесь ровно одно на файл.
 *
 * Поля добавляются вместе с ветками индекса: `towers` и `genes` — T-0.2.1, `tuning` — T-0.2.3
 * (раздел `run`, D179) и T-0.3.1 (остальные разделы).
 *
 * Все поля обязательны, и это не придирка типов: `contentHash` считается по `RawContentFiles`
 * (D159), поэтому необязательное поле означало бы контент, молча выпавший из хэша, — реплей
 * пережил бы правку `towers.json` и разошёлся бы на первой же волне.
 */
export interface RawContentFiles {
  /** Содержимое `packages/content/data/biomes.json`. */
  biomes: Record<string, BiomeJson>;
  /** Содержимое `packages/content/data/towers.json`. */
  towers: Record<string, TowerJson>;
  /** Содержимое `packages/content/data/genes.json`. */
  genes: Record<string, GeneJson>;
  /**
   * Содержимое `packages/content/data/tuning.json` — единственный файл-объект, а не агрегат
   * записей: ручки настройки существуют в одном экземпляре (§18.5, §24.3).
   */
  tuning: TuningJson;
}

/**
 * Индекс контента — объявление C13. На дне 2 заполнены три ветки: остальные приходят с их
 * контентом, и каждая описана в карточке своего дня.
 */
export interface ContentIndex extends GeneTables {
  /** Ключ — `id` биома с префиксом пространства (D37), значение — разобранный `BiomeData`. */
  biomes: Record<string, BiomeData>;
  /**
   * Базовое поле расстояния до ядра на биом (D77): «одно на биом, строится при загрузке». Ключи —
   * те же, что у `biomes`.
   *
   * Почему ветка индекса, а не поле `BiomeData`: объявление `BiomeData` в каноне C6 дано дословно и
   * этого поля не содержит, а производные загрузки в этом индексе уже живут — `GENE_RANGE` и
   * `GENE_INT` из `GeneTables` собраны здесь ровно так же. Пересчёт на старте волны запрещён не
   * стилем, а D77: `startWave` берёт ссылку (D177), и лишняя Дейкстра съедала бы 3 % бюджета
   * симуляции (§17.8) до первого тика, повторяясь в каждом из 256 × 4 прогонов `evaluate`.
   */
  distBase: Record<string, Int32Array>;
  /**
   * Ключ — `id` башни целиком, вместе с префиксом (`"tower:macrophage"`, D37); он же лежит в
   * `TowerInstance.type` (T-0.2.3).
   */
  towers: Record<string, TowerData>;
  /**
   * Ровно `GENE_COUNT` записей; индекс массива равен полю `index` записи, то есть порядку таблицы
   * C5 (§7.3) и раскладке `Genome = Int32Array(22)`.
   */
  genes: GeneData[];
  /**
   * Ручки настройки (§18.5). В фазе 0 день 2 заводит один раздел — `run`, откуда `startWave` берёт
   * начальное HP ядра (D179); остальные разделы приходят с T-0.3.1.
   */
  tuning: Tuning;
  /**
   * Хэш контента — поле индекса, как объявляет канон C13, а не отдельная функция: `init(content,
   * contentHash)` дня 6 и `contentMismatch` дня 10 берут его готовым и сами не считают.
   *
   * Самоссылочности здесь нет: хэш считается по `RawContentFiles`, то есть по прочитанным файлам,
   * а не по индексу, в котором он лежит.
   */
  contentHash: string;
  // Наследуются от `GeneTables` (`genome/genome.ts`): `GENE_RANGE` и `GENE_INT` — производные
  // `genes.json`, собранные при загрузке ровно так же, как `contentHash` (D159). Имена оставлены
  // в форме §8.17 и контракта T-0.2.2, объявление и сборка живут в модуле генома.
}

// ── Башни: типы и разбор (T-0.2.1; схема `tower.schema.json`, §24.3) ─────────────────────────

/** Тип урона башни — enum `damageType` схемы §24.3; id с префиксом пространства (D37). */
export type DamageType =
  | 'damage:kinetic'
  | 'damage:oxidative'
  | 'damage:enzymatic'
  | 'damage:signal'
  | 'damage:interferon'
  | 'damage:barrier'
  | 'damage:marker';

/**
 * Те же семь типов значениями. Экспортированы, потому что длина `GroupTelemetry.damageByType`
 * задана каноном как «число типов урона» (C6, C13): вторая копия числа 7 в `sim/telemetry.ts`
 * разъехалась бы с перечислением молча, а через `DAMAGE_TYPES.length` расхождение невозможно.
 */
export const DAMAGE_TYPES: readonly DamageType[] = [
  'damage:kinetic',
  'damage:oxidative',
  'damage:enzymatic',
  'damage:signal',
  'damage:interferon',
  'damage:barrier',
  'damage:marker',
];

/**
 * Виды эффектов, которые ядро принимает в фазе 0.
 *
 * §24.3 требует: «`effects[].kind` — открытый перечень строк, который ядро валидирует при загрузке
 * … неизвестный `kind` роняет загрузку контента» (P2 «движок владеет состоянием»). Список закрыт
 * D162 по базовым эффектам прототипа — `slow_field_permille` (поле `mast_cell`, 350 ‰ по D105),
 * `aoe_radius` (площадь удара `neutrophil`, 0.75 клетки), `burn` (горение, dps 4, ticks 60).
 *
 * Пять видов ниже — эффекты улучшений `upgrade:macrophage.*`; они не изобретены здесь, а стоят в
 * примере §24.3 дословно, и валидатор, который их не принимает, отверг бы собственный пример
 * документа. Остальные улучшения прототипа приходят в фазе 1 вместе со своими видами (D162),
 * поэтому их `effects` в `towers.json` пусты.
 */
export type TowerEffectKind =
  | 'slow_field_permille'
  | 'aoe_radius'
  | 'burn'
  | 'damage_mult_permille'
  | 'chain_hit'
  | 'fire_rate_permille'
  | 'radius_add'
  | 'damage_mult_vs_marked_permille';

// Три базовых вида фазы 0 (D162) плюс пять из примера `upgrade:macrophage.*` §24.3, который
// карточка T-0.2.1 переносит дословно (D170). Виды остальных двенадцати веток прототипа
// называются вместе с самими улучшениями в фазе 1.
const TOWER_EFFECT_KINDS: readonly TowerEffectKind[] = [
  'slow_field_permille',
  'aoe_radius',
  'burn',
  'damage_mult_permille',
  'chain_hit',
  'fire_rate_permille',
  'radius_add',
  'damage_mult_vs_marked_permille',
];

/**
 * Запись `effects[]`: обязателен только `kind`, остальное схема оставляет открытым
 * (`additionalProperties: true`). Перечислены имена параметров, которые встречаются в контенте
 * фазы 0: `value` (§24.3, D162), `dps` и `ticks` (горение, D162), `extraTargets` и `rangeCells`
 * (`upgrade:macrophage.a2`, §24.3).
 */
export interface TowerEffect {
  kind: TowerEffectKind;
  value?: number;
  dps?: number;
  ticks?: number;
  extraTargets?: number;
  rangeCells?: number;
}

/** Улучшение ветки — `definitions.upgrade` схемы §24.3. */
export interface TowerUpgrade {
  id: string;
  cost: number;
  effects: TowerEffect[];
}

/** Две ветки по два уровня — поле `upgrades` схемы §24.3; ур. 2 требует ур. 1 своей ветки (§6.2). */
export interface TowerUpgrades {
  a1: TowerUpgrade;
  a2: TowerUpgrade;
  b1: TowerUpgrade;
  b2: TowerUpgrade;
}

/**
 * Данные башни — свойства `tower.schema.json` один в один, без переименований (контракт T-0.2.1).
 *
 * Ведущие поля — `hitDamage` и `hitTicks`; `dps` производное и служит UI и `dpsEffective` (D112,
 * §6.2). Согласованность трёх чисел проверяется инвариантом `dps × hitTicks === hitDamage × 20` в
 * `packages/content/test/schema.test.ts` — целыми, а не делением, иначе сравнение уедет в дробь.
 */
export interface TowerData {
  id: string;
  damageType: DamageType;
  /** Клетки; попадание при `dist² ≤ R²` (D106). 0 — стена. */
  radius: number;
  dps: number;
  /** Тиков между ударами; 0 — удара нет (поле, аура, стена). */
  hitTicks: number;
  hitDamage: number;
  cost: number;
  hp: number;
  priority: TargetPriority;
  effects: TowerEffect[];
  upgrades: TowerUpgrades;
  /** Колонка «Контрит гены» C4; id генов с префиксом (D37). */
  counters: string[];
  /** Колонка «Контрится генами» C4. */
  counteredBy: string[];
  prototype: boolean;
  phase: number;
}

/**
 * Форма JSON башни — `tower.schema.json` (§24.3). Строковые поля объявлены как `string`, а не
 * сужениями: разобранный JSON приходит с широкими типами, и сужает их загрузчик — тем же приёмом,
 * что `landmarkKindOf` в `biome.ts`, и с той же целью: неизвестное значение роняет контент.
 */
export interface TowerJson {
  id: string;
  damageType: string;
  radius: number;
  dps: number;
  hitTicks: number;
  hitDamage: number;
  cost: number;
  hp: number;
  priority: string;
  effects?: readonly TowerEffectJson[];
  upgrades: {
    a1: TowerUpgradeJson;
    a2: TowerUpgradeJson;
    b1: TowerUpgradeJson;
    b2: TowerUpgradeJson;
  };
  counters: readonly string[];
  counteredBy: readonly string[];
  prototype: boolean;
  phase: number;
}

/** Форма JSON записи `effects[]`; `kind` сужается загрузчиком до `TowerEffectKind`. */
export interface TowerEffectJson {
  kind: string;
  value?: number;
  dps?: number;
  ticks?: number;
  extraTargets?: number;
  rangeCells?: number;
}

/** Форма JSON улучшения — `definitions.upgrade` схемы §24.3. */
export interface TowerUpgradeJson {
  id: string;
  cost: number;
  effects: readonly TowerEffectJson[];
}

// ── Гены: типы и разбор (T-0.2.1; схема `gene.schema.json`, §24.3) ───────────────────────────

/** Колонка «Тип» таблицы C5 — enum `kind` схемы §24.3. */
export type GeneKind = 'stat' | 'behavior' | 'meta';

const GENE_KINDS: readonly GeneKind[] = ['stat', 'behavior', 'meta'];

/**
 * Шаблон карты мутации гена — enum `template` схемы §24.3, колонка «Когда» таблицы §8.14.
 *
 * Трёх шаблонов §8.14 здесь нет намеренно: `T_BEHAVIOR_MORE` выбирается по «ген уже открыт»,
 * `T_CONSOLIDATE` и `T_CHAMPION` к гену не привязаны вовсе — это состояние забега, а не свойство
 * контента, и enum схемы их не содержит.
 */
export type GeneTemplate =
  | 'T_RESIST'
  | 'T_RESIST_SIGNAL'
  | 'T_SPEED'
  | 'T_HP'
  | 'T_STAT'
  | 'T_ROUTE'
  | 'T_FEAR'
  | 'T_CHOKE'
  | 'T_BEHAVIOR_NEW'
  | 'T_ARMOR'
  | 'T_GROUP'
  | 'T_DECOY';

const GENE_TEMPLATES: readonly GeneTemplate[] = [
  'T_RESIST',
  'T_RESIST_SIGNAL',
  'T_SPEED',
  'T_HP',
  'T_STAT',
  'T_ROUTE',
  'T_FEAR',
  'T_CHOKE',
  'T_BEHAVIOR_NEW',
  'T_ARMOR',
  'T_GROUP',
  'T_DECOY',
];

/**
 * Параметры стоимости гена — поле `cost` схемы §24.3, обобщённая формула §24.2:
 * `cost_i = flat·[v ≥ onlyAbove] + k·(v − offset)^pow`, целочисленный порядок — D80.
 *
 * Порог `onlyAbove` нестрогий (D163): ген включён и `flat` начисляется при `v ≥ onlyAbove`.
 * `floor` — нижний предел возврата при `v < default` (колонка «Стоимость» C5: «при v<1 — возврат
 * до −6»); поле необязательное, и у `mutability` оно равно 0, потому что таблица C5 начисляет
 * `3·(v−1)` только при `v > 1`, а формула без предела вернула бы скидку.
 */
export interface GeneCost {
  k: number;
  pow: number;
  offset: number;
  flat: number;
  onlyAbove: number;
  floor?: number;
}

/** Групповое ограничение суммы — поле `sumConstraint` схемы §24.3 (правило 2 C5: три стойкости ≤ 1.6). */
export interface GeneSumConstraint {
  group: string;
  max: number;
}

/**
 * Визуальный канал гена — поле `visual` схемы §24.3, таблица §9.2. Обязательны `layer` и
 * `priority`, остальное схема оставляет открытым; перечислены имена, которые встречаются в
 * контенте фазы 0: `sectorDeg` и `pattern` (пример `resist_oxidative` §24.3), `outlinePriority`
 * (§9.2 задаёт отдельный «приоритет контура» у `burrow`, `camouflage`, `resist_signal`) и `icon`
 * (§9.2 даёт двойной приоритет «3 / 5» у `burrow` и «4 / 5» у `tower_fear`: `priority` держит
 * основной слой, `icon` сохраняет вторую половину записи).
 */
export interface GeneVisual {
  layer: string;
  priority: number;
  sectorDeg?: readonly number[];
  pattern?: string;
  outlinePriority?: number;
  icon?: boolean;
}

/**
 * Данные гена — свойства `gene.schema.json` один в один, без переименований (контракт T-0.2.1).
 *
 * `index` дублирует позицию записи в `ContentIndex.genes`: массив собирается по этому полю, а не
 * по порядку файла. Поимённая сверка порядка с `GENE_IDS` ядра — `packages/content/test`.
 */
export interface GeneData {
  id: string;
  index: number;
  kind: GeneKind;
  /** 1000 = ген хранится в промилле в `Genome`; 1 — целочисленный ген (C5, §7.2). */
  scale: number;
  min: number;
  max: number;
  default: number;
  /** Ниже порога ген считается нулём (C5, правило 9): `choke_pause`, `tower_fear`, `latency`. */
  flagThreshold?: number;
  cost: GeneCost;
  sumConstraint?: GeneSumConstraint;
  /** Признак «тела» (§8.9); какие ровно гены дают 17 признаков k-means — решает T-0.3.5 (D165). */
  phenotypeFeature: boolean;
  /** Колонка «Контрмера (id)» C5 — единственный норматив `requiresAny` и `counterHints` (§6.2). */
  requiresAny: string[];
  template: GeneTemplate;
  visual: GeneVisual;
  /** Запрет ломающего гена независимо от `phase` (D135, D167); в фазе 0 ни у одного гена нет. */
  lockedByDefault?: boolean;
  prototype: boolean;
  phase: number;
}

/** Форма JSON гена — `gene.schema.json` (§24.3); строковые перечисления сужает загрузчик. */
export interface GeneJson {
  id: string;
  index: number;
  kind: string;
  scale: number;
  min: number;
  max: number;
  default: number;
  flagThreshold?: number;
  cost: {
    k: number;
    pow: number;
    offset: number;
    flat: number;
    onlyAbove: number;
    floor?: number;
  };
  sumConstraint?: { group: string; max: number };
  phenotypeFeature: boolean;
  requiresAny: readonly string[];
  template: string;
  visual: {
    layer: string;
    priority: number;
    sectorDeg?: readonly number[];
    pattern?: string;
    outlinePriority?: number;
    icon?: boolean;
  };
  lockedByDefault?: boolean;
  prototype: boolean;
  phase: number;
}

// ── Ручки настройки: типы и разбор (T-0.2.3, раздел `run`; схема `tuning.schema.json`, §24.3) ─

/**
 * Раздел `run` файла ручек — «порог поражения, очки» (§18.5).
 *
 * `scoreMultPermille` объявлен необязательным: список `required` раздела в схеме §24.3 называет
 * четыре поля, а стартовое содержимое там же несёт пятое, и добавил его D121 («в
 * `tuning.schema.json` и стартовый файл добавлены … `run.scoreMultPermille`»). Свойство объявлено
 * по решению, обязательность оставлена по листингу схемы; расхождение вынесено отчётом задачи.
 */
export interface TuningRun {
  /** Волн в забеге (§12.5). */
  waves: number;
  /** Начальное HP ядра волны; восстанавливается при каждом входе в `build` (C3, D22, D179). */
  coreHp: number;
  /**
   * Восстанавливать ли HP ядра между волнами забега (C14, D22, D198).
   *
   * «Не восстанавливать» означает перенос HP из волны в волну, а забега как последовательности
   * волн в фазе 0 ещё нет: `startWave` заводит состояние волны с нуля и HP на входе не принимает.
   * Поэтому здесь ручка только объявлена и доведена до индекса, а исполняет её автомат забега
   * дня 6 (T-0.6.4) — единственный код фазы 0, который волны в забег и складывает.
   */
  coreHpRestore: boolean;
  /** Делитель урона ядру при утечке; урон = `trunc(biomassCost / divisor)` (D22, D199). */
  leakDamageDivisor: number;
  /** Множитель очков в промилле (§12.5, D121). */
  scoreMultPermille?: number;
}

/**
 * Ручки настройки баланса — единственный файл параметров игры (§18.5: «ядро чисел не содержит»).
 *
 * В фазе 0 объявлены `version` и `run`: раздел `run` перенесён в день 2 решением D179, потому что
 * `startWave` берёт оттуда начальное HP ядра, а прямая константа 1000 в `packages/core` нарушила
 * бы правило «ни одна константа игры не попадает в исходники ядра». Остальные семь разделов
 * (`economy`, `biomass`, `evolution`, `difficulty`, `timers`, `fitnessWeights`, `worker`) заводит
 * T-0.3.1 — вместе со своими полями схемы и стартовыми значениями §24.3.
 */
export interface Tuning {
  version: number;
  run: TuningRun;
}

/** Форма JSON ручек — `tuning.schema.json` (§24.3). */
export interface TuningJson {
  version: number;
  run: {
    waves: number;
    coreHp: number;
    coreHpRestore: boolean;
    leakDamageDivisor: number;
    scoreMultPermille?: number;
  };
}

/**
 * Целое число из ручек. Ручки — вход целочисленного ядра (§17.2), поэтому дробное или нечисловое
 * значение роняет контент, а не превращается в `NaN` посреди волны (P2 «движок владеет
 * состоянием»).
 */
function tuningInt(value: number, what: string): number {
  if (!Number.isInteger(value)) throw new Error(`content: ${what} в tuning.json — не целое: ${value}`);
  return value;
}

/**
 * Логическая ручка. Причина та же, что у `tuningInt`: `"true"`, `1` или `0` из файла превратились
 * бы в истину молча, и переключатель, который никогда не выключается, выглядел бы исправным.
 */
function tuningBool(value: boolean, what: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`content: ${what} в tuning.json — не логическое: ${value}`);
  return value;
}

/** JSON ручек → `Tuning`. Поле в поле; проверка данных против схемы живёт в `packages/content`. */
export function loadTuning(json: TuningJson): Tuning {
  const run: TuningRun = {
    waves: tuningInt(json.run.waves, 'run.waves'),
    coreHp: tuningInt(json.run.coreHp, 'run.coreHp'),
    coreHpRestore: tuningBool(json.run.coreHpRestore, 'run.coreHpRestore'),
    leakDamageDivisor: tuningInt(json.run.leakDamageDivisor, 'run.leakDamageDivisor'),
  };
  if (json.run.scoreMultPermille !== undefined) {
    run.scoreMultPermille = tuningInt(json.run.scoreMultPermille, 'run.scoreMultPermille');
  }
  // HP ядра — знаменатель поражения и первое слово `hashState` (§17.4): ноль означал бы волну,
  // проигранную до первого тика, и молча сломал бы каждый прогон.
  if (run.coreHp < 1) throw new Error(`content: run.coreHp в tuning.json должен быть ≥ 1, а равен ${run.coreHp}`);
  // Делитель — знаменатель урона ядру (D199): ноль дал бы деление на ноль посреди волны, а
  // отрицательный — лечение ядра утечкой. Схема держит ту же границу (`minimum: 1`).
  if (run.leakDamageDivisor < 1) {
    throw new Error(`content: run.leakDamageDivisor в tuning.json должен быть ≥ 1, а равен ${run.leakDamageDivisor}`);
  }
  return { version: tuningInt(json.version, 'version'), run };
}

/**
 * Сравнение строк по кодовым единицам UTF-16.
 *
 * Именно оператор `<`, а не `localeCompare`: порядок сортировки в локали зависит от машины и
 * версии ICU, и `contentHash`, посчитанный через него, разъехался бы между разработчиком и CI —
 * ровно та ошибка, от которой канонизация и защищает (§17.1, «Грабли» T-0.1.10).
 */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Канонизированный JSON: та же сериализация, что у `JSON.stringify`, но ключи каждого объекта
 * отсортированы, и это верно на всех уровнях вложенности (§17.1).
 *
 * Всё остальное совпадает с `JSON.stringify` намеренно: экранирование строк, запись чисел, порядок
 * элементов массива, пропуск `undefined` и функций в свойствах объекта и их замена на `null` в
 * массиве. `JSON.stringify` уже пишет без пробелов, поэтому «без пробелов» из §17.1 отдельного кода
 * не требует.
 *
 * Типизированные массивы (`BiomeData.cells`, `routeTag`, `lockedGenes`) — обычные объекты с
 * ключами-индексами, и сюда они попадают как объекты: `{"0":1,"1":2}`. Ключи у них строковые,
 * поэтому сортируются как строки («10» раньше «2»); на свойство «любая правка значения меняет
 * строку» это не влияет, а именно оно и нужно `contentHash`.
 *
 * Чего здесь нет: `toJSON`, циклических ссылок и `bigint` — в контенте их не бывает, а тихо
 * поддержать их значило бы завести второе, необъявленное правило канонизации.
 */
export function canonicalJson(v: unknown): string {
  if (v === null) return 'null';

  const kind = typeof v;
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return JSON.stringify(v);
  // `undefined`, функция и символ: в свойстве объекта они отбрасываются (ниже), в массиве и на
  // верхнем уровне JSON пишет на их месте `null`.
  if (kind === 'undefined' || kind === 'function' || kind === 'symbol') return 'null';
  if (kind === 'bigint') throw new TypeError('canonicalJson: bigint не сериализуется в JSON');

  if (Array.isArray(v)) {
    const items: string[] = [];
    for (let i = 0; i < v.length; i++) items.push(canonicalJson(v[i]));
    return `[${items.join(',')}]`;
  }

  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj);
  keys.sort(compareCodeUnits);
  const entries: string[] = [];
  for (const key of keys) {
    const value = obj[key];
    const valueKind = typeof value;
    if (value === undefined || valueKind === 'function' || valueKind === 'symbol') continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(value)}`);
  }
  return `{${entries.join(',')}}`;
}

/**
 * Хэш контента: FNV-1a 32 по канонизированному JSON **прочитанных файлов**, записанный восемью
 * hex-цифрами (§17.1, §17.4, C13 — «FNV по канонизированному JSON контента»). Это то значение, по
 * которому реплей и чекпоинт узнают, что контент сменился (C13, §17.6).
 *
 * Считается именно от `RawContentFiles`, а не от собранного индекса, и это не стилистика.
 * Загрузчики переносят в индекс не всё: `unlock` объявлен обязательным полем схемы биома и лежит в
 * `biomes.json`, но в `BiomeData` не попадает. Хэш по индексу такую правку не заметил бы —
 * проверено, — и смена условий разблокировки не пометила бы реплеи несовместимыми (§17.6) и не
 * сбросила бы кэш, где ключ — `version` + `contentHash` (§17.11).
 *
 * Ширина фиксирована: `padStart` дописывает ведущие нули, иначе хэш вроде `0x00abcdef` вышел бы
 * шестью цифрами и сравнение строк в реплее сломалось бы на одном забеге из 256.
 */
function hashContentFiles(files: RawContentFiles): string {
  return fnv1a32Str(canonicalJson(files)).toString(16).padStart(8, '0');
}

/**
 * Сужение строки перечисления при загрузке. Неизвестное значение роняет контент — тот же приём и
 * та же причина, что у `cellTypeOf` и `landmarkKindOf` в `biome.ts` (P2 «движок владеет
 * состоянием», §24.3): опечатка в данных не должна становиться игровым правилом.
 *
 * Поиск идёт `indexOf` по массиву, а не через `Set`: обход неупорядоченных коллекций режим
 * детерминизма ядра запрещает (§17.2), а перечисления здесь длиной девять элементов.
 */
function oneOf<T extends string>(allowed: readonly T[], value: string, what: string): T {
  const at = allowed.indexOf(value as T);
  if (at < 0) throw new Error(`content: неизвестное значение «${value}» — ${what}`);
  return allowed[at];
}

/** Запись `effects[]`: `kind` сужается, числовые параметры переносятся как есть (§24.3, D162). */
function loadEffect(json: TowerEffectJson, where: string): TowerEffect {
  const effect: TowerEffect = { kind: oneOf(TOWER_EFFECT_KINDS, json.kind, `kind эффекта ${where}`) };
  if (json.value !== undefined) effect.value = json.value;
  if (json.dps !== undefined) effect.dps = json.dps;
  if (json.ticks !== undefined) effect.ticks = json.ticks;
  if (json.extraTargets !== undefined) effect.extraTargets = json.extraTargets;
  if (json.rangeCells !== undefined) effect.rangeCells = json.rangeCells;
  return effect;
}

/** Список эффектов: поле необязательное по схеме, отсутствие читается как пустой список. */
function loadEffects(json: readonly TowerEffectJson[] | undefined, where: string): TowerEffect[] {
  if (json === undefined) return [];
  return json.map((one) => loadEffect(one, where));
}

function loadUpgrade(json: TowerUpgradeJson): TowerUpgrade {
  return { id: json.id, cost: json.cost, effects: loadEffects(json.effects, json.id) };
}

/**
 * JSON башни → `TowerData`. Переносится всё поле в поле; сужаются три перечисления схемы —
 * `damageType`, `priority` и `effects[].kind`.
 *
 * Инвариант D112 (`dps` производно от `hitDamage` и `hitTicks`) здесь не проверяется намеренно:
 * решение отдаёт его «инварианту в CI», и живёт он тестом `packages/content/test/schema.test.ts`.
 * Дублировать его в загрузчике значило бы завести второе место, где норма может измениться.
 */
export function loadTower(json: TowerJson): TowerData {
  return {
    id: json.id,
    damageType: oneOf(DAMAGE_TYPES, json.damageType, `damageType башни ${json.id}`),
    radius: json.radius,
    dps: json.dps,
    hitTicks: json.hitTicks,
    hitDamage: json.hitDamage,
    cost: json.cost,
    hp: json.hp,
    priority: oneOf(TARGET_PRIORITIES, json.priority, `priority башни ${json.id}`),
    effects: loadEffects(json.effects, json.id),
    upgrades: {
      a1: loadUpgrade(json.upgrades.a1),
      a2: loadUpgrade(json.upgrades.a2),
      b1: loadUpgrade(json.upgrades.b1),
      b2: loadUpgrade(json.upgrades.b2),
    },
    counters: json.counters.slice(),
    counteredBy: json.counteredBy.slice(),
    prototype: json.prototype,
    phase: json.phase,
  };
}

/** JSON гена → `GeneData`. Сужаются `kind` и `template`; необязательные поля переносятся, если есть. */
export function loadGene(json: GeneJson): GeneData {
  const gene: GeneData = {
    id: json.id,
    index: json.index,
    kind: oneOf(GENE_KINDS, json.kind, `kind гена ${json.id}`),
    scale: json.scale,
    min: json.min,
    max: json.max,
    default: json.default,
    cost: {
      k: json.cost.k,
      pow: json.cost.pow,
      offset: json.cost.offset,
      flat: json.cost.flat,
      onlyAbove: json.cost.onlyAbove,
    },
    phenotypeFeature: json.phenotypeFeature,
    requiresAny: json.requiresAny.slice(),
    template: oneOf(GENE_TEMPLATES, json.template, `template гена ${json.id}`),
    visual: { layer: json.visual.layer, priority: json.visual.priority },
    prototype: json.prototype,
    phase: json.phase,
  };
  if (json.flagThreshold !== undefined) gene.flagThreshold = json.flagThreshold;
  if (json.cost.floor !== undefined) gene.cost.floor = json.cost.floor;
  if (json.sumConstraint !== undefined) {
    gene.sumConstraint = { group: json.sumConstraint.group, max: json.sumConstraint.max };
  }
  if (json.visual.sectorDeg !== undefined) gene.visual.sectorDeg = json.visual.sectorDeg.slice();
  if (json.visual.pattern !== undefined) gene.visual.pattern = json.visual.pattern;
  if (json.visual.outlinePriority !== undefined) gene.visual.outlinePriority = json.visual.outlinePriority;
  if (json.visual.icon !== undefined) gene.visual.icon = json.visual.icon;
  if (json.lockedByDefault !== undefined) gene.lockedByDefault = json.lockedByDefault;
  return gene;
}

/**
 * Прочитанные JSON → `ContentIndex`. Чистая функция: ни файлов, ни времени, ни ГСЧ.
 *
 * Ключи биомов и башен вставляются отсортированными — порядок ключей индекса не должен зависеть от
 * порядка записей в файле (§17.2 «стабильный порядок»). Для `contentHash` это ничего не меняет
 * (`canonicalJson` сортирует сам), но делает одинаковыми и обходы индекса.
 *
 * Гены сортировки не требуют вовсе: они раскладываются в массив по полю `index`, то есть по
 * порядку таблицы C5, а не по ключу и не по порядку файла (контракт T-0.2.1).
 *
 * Расхождение ключа и `id` записи — отказ, а не выбор одного из двух: раскладка агрегата держится
 * на их равенстве, а испорченный контент обязан ронять загрузку (P2 «движок владеет состоянием»,
 * §24.3 — там же по этой причине падает неизвестный символ карты в `loadBiome`).
 */
export function loadContent(files: RawContentFiles): ContentIndex {
  const biomes: Record<string, BiomeData> = {};
  // Базовое поле расстояния строится здесь и только здесь: D77 говорит «одно на биом, строится при
  // загрузке», и `startWave` кладёт в состояние готовую ссылку (D177). Считается в том же цикле,
  // что и сам биом, — две ветки с одинаковыми ключами иначе разъезжаются молча.
  const distBase: Record<string, Int32Array> = {};
  const biomeIds = Object.keys(files.biomes);
  biomeIds.sort(compareCodeUnits);
  for (const id of biomeIds) {
    const json = files.biomes[id];
    if (json.id !== id) {
      throw new Error(`content: ключ «${id}» в biomes.json не совпадает с id записи «${json.id}»`);
    }
    biomes[id] = loadBiome(json);
    distBase[id] = buildDistBase(biomes[id]);
  }

  const towers: Record<string, TowerData> = {};
  const towerIds = Object.keys(files.towers);
  towerIds.sort(compareCodeUnits);
  for (const id of towerIds) {
    const json = files.towers[id];
    if (json.id !== id) {
      throw new Error(`content: ключ «${id}» в towers.json не совпадает с id записи «${json.id}»`);
    }
    towers[id] = loadTower(json);
  }

  // Массив собирается по `index`, а не `push`-ем в порядке ключей: индекс гена — это раскладка
  // `Genome = Int32Array(22)`, то есть форма хэшируемого состояния, и она не должна зависеть от
  // того, в каком порядке записи лежат в файле. Пропуск, дубль и выход за границы — отказ.
  const genes: GeneData[] = new Array<GeneData>(GENE_COUNT);
  const geneIds = Object.keys(files.genes);
  for (const id of geneIds) {
    const json = files.genes[id];
    if (json.id !== id) {
      throw new Error(`content: ключ «${id}» в genes.json не совпадает с id записи «${json.id}»`);
    }
    const index = json.index;
    if (!Number.isInteger(index) || index < 0 || index >= GENE_COUNT) {
      throw new Error(`content: index гена «${id}» равен ${index}, а должен быть 0…${GENE_COUNT - 1}`);
    }
    if (genes[index] !== undefined) {
      throw new Error(`content: index ${index} занят дважды — «${genes[index].id}» и «${id}»`);
    }
    genes[index] = loadGene(json);
  }
  for (let i = 0; i < GENE_COUNT; i++) {
    if (genes[i] === undefined) throw new Error(`content: в genes.json нет записи с index ${i}`);
  }

  // Таблицы генов — производные того же `genes.json`, поэтому собираются здесь, один раз на
  // индекс: контракт T-0.2.2 требует индексируемых `GENE_RANGE[i]` и `GENE_INT[i]`, собранных
  // «при загрузке контента».
  return {
    biomes,
    distBase,
    towers,
    genes,
    tuning: loadTuning(files.tuning),
    ...buildGeneTables(genes),
    contentHash: hashContentFiles(files),
  };
}
