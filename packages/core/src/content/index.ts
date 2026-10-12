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
 * `genes` — T-0.2.1, `tuning` — T-0.2.3 (раздел `run`) и T-0.3.1 (остальные восемь), палитру —
 * T-0.5.2, fallback-волны — T-0.9.4.
 */

// Таблицы генов объявлены и собираются в модуле генома (`GeneTables`, `buildGeneTables`), а живут
// полями индекса: §8.17 и контракт T-0.2.2 записаны индексацией `GENE_RANGE[i]`, и собрать их надо
// один раз — при загрузке контента. Обратной зависимости нет: `genome/genome.ts` берёт отсюда
// только типы (`import type`), поэтому цикла в рантайме не возникает.
import { buildDistBase, passableFor, routelessClass } from '../flowfield/flowfield';
import { coreCells, makeGrid } from '../grid/grid';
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
import { GENE_COUNT, loadBiome, routeLandmark } from './biome';

/**
 * Прочитанные файлы пакета `content` — вход `loadContent`.
 *
 * Раскладка: контент лежит агрегатами, ключ записи совпадает с её `id` (`data/biomes.json` —
 * объект `{ "biome:bloodstream": { … } }`). Причина в §17.1: `apps/game` грузит контент через
 * `fetch` и каталог перечислить не может, а манифеста файлов ни один документ не описывает —
 * значит число файлов фиксировано, и поле здесь ровно одно на файл.
 *
 * Поля добавляются вместе с ветками индекса: `towers` и `genes` — T-0.2.1, `tuning` — T-0.2.3
 * (раздел `run`, D179) и T-0.3.1 (остальные восемь разделов).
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
   * Ручки настройки (§18.5) — разделы §24.3 в редакции D201 и раздел `movement` (D309). Раздел `run`
   * перенесён в день 2 (D179: оттуда `startWave` берёт начальное HP ядра), остальные разделы §24.3
   * пришли с T-0.3.1, `movement` — с порогом стромы D309.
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

// ── Ручки настройки: типы и разбор (T-0.2.3 — раздел `run`, T-0.3.1 — остальные восемь) ──────

/**
 * Идентификатор сложности — ключ ветки `difficulty` (§24.3) и обязательный параметр функций
 * эволюции (D213: «Параметр сложности у функций ядра обязателен: скрытого умолчания на `outbreak`
 * внутри ядра нет, умолчание принадлежит запуску прототипа»).
 */
export type DifficultyId = 'carrier' | 'outbreak' | 'pandemic';

/** Те же три значениями — перечень для обхода ветки `difficulty` в стабильном порядке (§17.2). */
export const DIFFICULTY_IDS: readonly DifficultyId[] = ['carrier', 'outbreak', 'pandemic'];

/** Раздел `economy` — «резерв, отвеченные карты» (§18.5, §11). Доли — в промилле. */
export interface TuningEconomy {
  startAtp: number;
  incomeBase: number;
  incomeSlope: number;
  /** Знаменатель дохода за убийство (§11.2): `trunc(Σ cost / killDivisor)`. */
  killDivisor: number;
  noLeakBase: number;
  noLeakSlope: number;
  sellRefundPermille: number;
  relocateFeePermille: number;
}

/** Раздел `biomass` — бюджет волны `B(w)` и босс-волны (§11.4, §12). */
export interface TuningBiomass {
  b0: number;
  a: number;
  b: number;
  bossMultPermille: number;
  bossWaves: number[];
}

/**
 * Пороги выбора ступени деградации, миллисекунды (§8.12).
 *
 * Отдельный ключ, а не `worker.stepBudgetMs`: одно имя обозначало две величины, различающиеся в
 * 600 раз, и исполнитель деградации взял бы бюджет среза 4 мс за порог полной ступени (D201).
 */
export interface TuningDegradeMs {
  full: number;
  half: number;
  lambda: number;
}

/** Интервал между группами одного входа, тики: `clamp(total / groupsOnEntrance, min, max)` (§8.11). */
export interface TuningSpawnInterval {
  min: number;
  max: number;
  total: number;
}

/**
 * Раздел `evolution` — «скорость адаптации, `H`, fallback» (§18.5, §8.18).
 *
 * Числа ниш и бюджета мутаций здесь нет: они читаются только из `difficulty[id]` (D201, D213).
 */
export interface TuningEvolution {
  population: number;
  mu: number;
  lambda: number;
  runsPerGeneration: number;
  /** Сидов на геном; знаменатель усреднения приспособленности по прогонам (D206). */
  seedsPerGenome: number;
  /**
   * Доли состава волны по рангу ниши, **проценты** (§8.11, D201): ключ — число ниш, длина набора
   * равна ключу, сумма — 100. Единица здесь не промилле, потому что §8.17 делит на 100.
   */
  nicheShares: Record<number, readonly number[]>;
  immigrants: number;
  /** Минимум бюджета оценки в биомассе (§8.6, D30). */
  evalBudgetMin: number;
  entropyThresholdRel: number;
  /** Гистерезис снятия мягкого давления, промилле: множитель порога, 1.15 → 1380 ‰ при k = 4 (§8.10). */
  entropyHysteresisPermille: number;
  /**
   * Поколений **подряд** с кластерной энтропией ниже порога до включения мягких мер (§8.10, D18:
   * «два поколения подряд»). Число правила, а не константа ядра: рядом с `degenerateK` — той же природы.
   */
  entropyGenerations: number;
  /** Порог энтропии распределения по квантованным фенотипам, промилле бит; максимум 6000 (§8.10). */
  phenoEntropyThreshold: number;
  /**
   * Поколений **подряд** с признаком вырождения до fallback (§8.10, D18: K = 4).
   *
   * Не число соседей: признак вырождения считается по распределению популяции по квантованным
   * фенотипам и по средней попарной дистанции центроидов, и ни один из них соседей не перебирает.
   */
  degenerateK: number;
  /** Поколений до повторного вооружения детектора после пересева (§8.10, D18: 6). */
  degenerateArmGen: number;
  /**
   * Гистерезис снятия тревоги вырождения, промилле: множитель порога `phenoEntropyThreshold`,
   * 1.2 → тревога снимается при `H_pheno ≥ 1800 ‰` (§8.10, §8.18, D18).
   *
   * Третий параметр детектора вырождения, которого не было ни в схеме, ни в файле §24.3. D201
   * требует, чтобы места с явно названными единицами получили все они, — отсюда суффикс единицы
   * в имени, как у `entropyHysteresisPermille` из §24.3; C14 и §8.18 называют ключ без суффикса.
   * Перечень «Граблей» карточки T-0.3.1 назвал пять ключей из шести, и прав здесь не он (D201).
   */
  degenerateHysteresisPermille: number;
  degradeMs: TuningDegradeMs;
  /** Свободный член потолка адаптации, промилле (§8.15, D17). */
  ceilingA: number;
  /** Прирост потолка адаптации за волну, промилле (§8.15, D17). */
  ceilingB: number;
  /** Максимум потолка адаптации, промилле (§8.15, §8.18: 6.0). */
  ceilingMaxPermille: number;
  /** Итераций k-means по фенотипу (§8.9). */
  kmeansIterations: number;
  spawnInterval: TuningSpawnInterval;
}

/**
 * Профиль сложности (§24.3, D213). Имена ключей действующие: `niches`, `mutationGenes`,
 * `mutationAmplitudePermille`, `biomassMultPermille` — а не `nicheCount` и `amplitudePermille`
 * из прозы §8.18.
 */
export interface TuningDifficulty {
  biomassMultPermille: number;
  mutationGenes: number;
  mutationAmplitudePermille: number;
  /** Число ниш k; набор долей — `evolution.nicheShares[k]` (D201). */
  niches: number;
  leakTargetPermille: number;
}

/**
 * Раздел `run` файла ручек — «порог поражения, очки» (§18.5).
 *
 * `scoreMultPermille` — объект по сложностям (carrier 800, outbreak 1000, pandemic 1300, §12.5),
 * а не скаляр: скаляр физически не несёт трёх множителей, и день 10 получил бы либо неверные
 * очки, либо литерал в ядре против §18.5 (D201). Необязательным поле тоже больше не объявляется.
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
  /**
   * Порог «плохой» волны правила D132, промилле: плохая — утечка СТРОГО выше порога («выше 60 %»,
   * D132, D197, D335). Правило определено в каноне, но число лежит здесь, а не в ядре (§18.5).
   */
  stepDownLeakPermille: number;
  /**
   * Сколько плохих волн подряд, считая со 2-й, понижают бюджет мутаций на одну ступень до конца
   * забега (D132, D335). Волна 1 в счёте не участвует — это определение правила, а не ручка.
   */
  stepDownWaves: number;
  /** Множитель очков по сложностям, промилле (§12.5, D121, D201). */
  scoreMultPermille: Record<DifficultyId, number>;
}

/**
 * Раздел `timers` — «длительность забега» (§18.5): ровно две ручки, обе в тиках.
 *
 * Потолка длительности волны здесь нет и быть не может: он живёт в `biomes[id].waveCapTicks`
 * (C14, §18.5, D201). Копия в ручках валидировалась бы и входила в `contentHash`, но не читалась
 * бы ни одной строкой — `simulateWave` берёт потолок из биома (§8.17).
 */
export interface TuningTimers {
  buildTicks: number;
  buildBossTicks: number;
}

/**
 * Раздел `fitnessWeights` — «что считается „пробитием“» (§18.5, §8.5).
 *
 * Четыре веса в сумме дают 10000; два штрафа вычитаются (§8.18). `lifetimeNormTicks` ключуется
 * **полным** id биома (D37, D201): `evaluate` берёт `lifetimeNormTicks[biome.id]` (§8.17), а
 * `BiomeData.id` — с префиксом пространства.
 */
export interface TuningFitnessWeights {
  coreDamage: number;
  progress: number;
  lifetime: number;
  absorbed: number;
  /** Штраф «застрял»: нет прогресса 200 тиков у ≥20 % существ (§8.5, D108). */
  stuckPenalty: number;
  /** Штраф «выжившие на потолке волны» (§8.5). */
  capPenalty: number;
  /** `T_norm` по биому, тики; знаменатель `lifetime_n` (§8.5, D205). Ключ — полный id биома. */
  lifetimeNormTicks: Record<string, number>;
}

/** Раздел `worker` — дедлайн эволюции и бюджет среза главного потока без Worker (§8.12, D201). */
export interface TuningWorker {
  /** Дедлайн эволюции от входа в `report`, мс (C2, §8.12). */
  deadlineMs: number;
  /** Бюджет среза главного потока, мс; пороги ступеней — `evolution.degradeMs` (D201). */
  stepBudgetMs: number;
}

/**
 * Раздел `movement` — проходимость по классу генома (C3, D309).
 *
 * Отдельный раздел, а не ручка в `evolution`: порог — правило движения существа, его читает
 * `flowFieldClass` при сборке класса поля, а не эволюция.
 */
export interface TuningMovement {
  /**
   * Порог |`path_preference`|, промилле: класс с |`path_preference`| не меньше него (или с
   * `tower_fear` > 0) проходит строимую ткань `buildable`, прочие идут только по `tissue`,
   * `spawn_vessel` и ядру (D309). 0 — строма открыта каждому классу. Границы 0…1000 держат схема и
   * загрузчик (`tuningPermille`).
   */
  stromaPathPreferencePermille: number;
}

/**
 * Ручки настройки баланса — единственный файл параметров игры (§18.5: «ядро чисел не содержит»).
 *
 * Разделы §24.3 в редакции D201 и раздел `movement` (D309). Имя типа — `Tuning`, а не `TuningData`: карточки называют
 * второе, но D201 оставляет действующее («Имя типа остаётся `Tuning`»), и переименование стоило бы
 * правки трёх мест кода ради одного слова в документе.
 *
 * Все значения целые (§17.2): доли — в промилле, кроме `evolution.nicheShares` (проценты, §8.17
 * делит на 100); исключения — логический `run.coreHpRestore` (D198) и массив `biomass.bossWaves`.
 */
export interface Tuning {
  version: number;
  economy: TuningEconomy;
  biomass: TuningBiomass;
  evolution: TuningEvolution;
  difficulty: Record<DifficultyId, TuningDifficulty>;
  run: TuningRun;
  timers: TuningTimers;
  fitnessWeights: TuningFitnessWeights;
  worker: TuningWorker;
  movement: TuningMovement;
}

/**
 * Форма JSON ручек — `tuning.schema.json` (§24.3).
 *
 * Ветки, ключуемые строкой (`nicheShares`, `difficulty`, `scoreMultPermille`, `lifetimeNormTicks`),
 * объявлены записями с широким ключом: разобранный JSON приходит с ключами-строками, а сужает их
 * загрузчик — тем же приёмом, что `oneOf` для перечислений, и с той же целью.
 */
export interface TuningJson {
  version: number;
  economy: TuningEconomy;
  biomass: { b0: number; a: number; b: number; bossMultPermille: number; bossWaves: readonly number[] };
  evolution: {
    population: number;
    mu: number;
    lambda: number;
    runsPerGeneration: number;
    seedsPerGenome: number;
    nicheShares: Record<string, readonly number[]>;
    immigrants: number;
    evalBudgetMin: number;
    entropyThresholdRel: number;
    entropyHysteresisPermille: number;
    entropyGenerations: number;
    phenoEntropyThreshold: number;
    degenerateK: number;
    degenerateArmGen: number;
    degenerateHysteresisPermille: number;
    degradeMs: TuningDegradeMs;
    ceilingA: number;
    ceilingB: number;
    ceilingMaxPermille: number;
    kmeansIterations: number;
    spawnInterval: TuningSpawnInterval;
  };
  difficulty: Record<string, TuningDifficulty>;
  run: {
    waves: number;
    coreHp: number;
    coreHpRestore: boolean;
    leakDamageDivisor: number;
    stepDownLeakPermille: number;
    stepDownWaves: number;
    scoreMultPermille: Record<string, number>;
  };
  timers: TuningTimers;
  fitnessWeights: {
    coreDamage: number;
    progress: number;
    lifetime: number;
    absorbed: number;
    stuckPenalty: number;
    capPenalty: number;
    lifetimeNormTicks: Record<string, number>;
  };
  worker: TuningWorker;
  movement: TuningMovement;
}

/**
 * Целое число из ручек. Ручки — вход целочисленного ядра (§17.2), поэтому дробное или нечисловое
 * значение роняет контент, а не превращается в `NaN` посреди волны (P2 «движок владеет
 * состоянием»). Отсутствующий ключ приходит сюда как `undefined` и падает здесь же: `apps/game`
 * грузит контент через `fetch` без `ajv`, и схема его файл не проверяет вовсе.
 */
function tuningInt(value: number, what: string): number {
  if (!Number.isInteger(value)) throw new Error(`content: ${what} в tuning.json — не целое: ${value}`);
  return value;
}

/**
 * Целое, которым делят или на которое умножают счёт: ноль даёт деление на ноль посреди волны,
 * отрицательное — перевёрнутый смысл ручки. D201: «знаменатели положительны».
 */
function tuningPositive(value: number, what: string): number {
  const int = tuningInt(value, what);
  if (int < 1) throw new Error(`content: ${what} в tuning.json должен быть ≥ 1, а равен ${int}`);
  return int;
}

/** Верх доли в промилле: целое (§17.2). Единица измерения, а не ручка баланса. */
const PERMILLE_WHOLE = 1000;

/**
 * Доля в промилле с обеими границами, 0…1000 включительно. Отрицательная доля и доля больше целого
 * меняют смысл ручки молча (порог стромы ниже нуля открыл бы её всем, выше 1000 — не открыл бы
 * никому), поэтому отказ — здесь, а не в ядре посреди волны. Схема держит те же границы, но
 * `apps/game` грузит контент без `ajv`.
 */
function tuningPermille(value: number, what: string): number {
  const int = tuningInt(value, what);
  if (int < 0 || int > PERMILLE_WHOLE) {
    throw new Error(`content: ${what} в tuning.json должен быть 0…${PERMILLE_WHOLE} ‰, а равен ${int}`);
  }
  return int;
}

/**
 * Логическая ручка. Причина та же, что у `tuningInt`: `"true"`, `1` или `0` из файла превратились
 * бы в истину молча, и переключатель, который никогда не выключается, выглядел бы исправным.
 */
function tuningBool(value: boolean, what: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`content: ${what} в tuning.json — не логическое: ${value}`);
  return value;
}

/** Ветка ручек: отсутствие раздела обязано называться разделом, а не падать чтением поля у `undefined`. */
function tuningBranch<T>(value: T, what: string): T {
  if (value === null || typeof value !== 'object') {
    throw new Error(`content: раздела ${what} нет в tuning.json`);
  }
  return value;
}

/** Сумма долей ниш в процентах (§8.11): единица измерения ветки `nicheShares`, а не ручка баланса. */
const SHARES_TOTAL_PERCENT = 100;

/**
 * Доли ниш: объект по числу ниш, значения в **процентах** (§8.11, D201).
 *
 * Две связи, которых JSON Schema draft-07 выразить не может: сумма элементов массива и равенство
 * длины набора его ключу. Схема держит длину через `minItems`/`maxItems` у трёх известных ключей,
 * здесь она считается от самого ключа — то есть проверка переживёт появление шестой ниши.
 */
function loadNicheShares(json: Record<string, readonly number[]>): Record<number, readonly number[]> {
  const out: Record<number, readonly number[]> = {};
  const keys = Object.keys(tuningBranch(json, 'evolution.nicheShares'));
  keys.sort(compareCodeUnits);
  if (keys.length === 0) throw new Error('content: ветка evolution.nicheShares в tuning.json пуста');
  for (const key of keys) {
    const k = Number(key);
    if (!Number.isInteger(k) || k < 1) {
      throw new Error(`content: ключ «${key}» ветки evolution.nicheShares в tuning.json — не число ниш`);
    }
    const set = json[key];
    const what = `evolution.nicheShares[${k}]`;
    if (!Array.isArray(set) || set.length !== k) {
      const length = Array.isArray(set) ? set.length : 'не массив';
      throw new Error(`content: ${what} в tuning.json — длина набора ${length}, а ниш ${k}`);
    }
    const shares: number[] = [];
    let sum = 0;
    for (let i = 0; i < set.length; i++) {
      const share = tuningInt(set[i], `${what}[${i}]`);
      if (share < 0) throw new Error(`content: ${what}[${i}] в tuning.json отрицателен: ${share}`);
      shares.push(share);
      sum += share;
    }
    // Проценты, а не промилле: §8.17 делит бюджет волны на 100. Сто здесь — определение единицы,
    // а не балансовое число, поэтому оно и живёт в проверке, а не в файле контента.
    if (sum !== SHARES_TOTAL_PERCENT) {
      throw new Error(
        `content: ${what} в tuning.json даёт ${sum} %, а доли ниш обязаны давать ${SHARES_TOTAL_PERCENT}`,
      );
    }
    out[k] = shares;
  }
  return out;
}

/**
 * Форма полного id биома (D37): префикс пространства и непустое тело в нижнем регистре — та же
 * запись, что у ключей `biomes.json`, и тот же образец, что стоит в `propertyNames` схемы ручек.
 *
 * Проверять один префикс мало: `«biome:»` без тела и `«biome:GUT»` префикс проходят, а `BiomeData`
 * с таким id не существует — то есть в `lifetimeNormTicks[biome.id]` снова `undefined`. Схема
 * такие ключи отвергает, но `apps/game` грузит контент через `fetch` без `ajv`, поэтому образец
 * обязан стоять и здесь, слово в слово со схемой.
 */
const BIOME_ID = /^biome:[a-z][a-z0-9_]*$/;

/**
 * Ветка, ключуемая биомом: ключ — **полный** id с префиксом пространства (D37, D201).
 *
 * Ключ без префикса — это `undefined` в `lifetimeNormTicks[biome.id]` и `NaN` во всей
 * приспособленности, причём молча: `noUncheckedIndexedAccess` в проекте выключен, а NaN
 * воспроизводим и потому переживает тест детерминизма.
 */
function loadByBiome(json: Record<string, number>, what: string): Record<string, number> {
  const out: Record<string, number> = {};
  const keys = Object.keys(tuningBranch(json, what));
  keys.sort(compareCodeUnits);
  if (keys.length === 0) throw new Error(`content: ветка ${what} в tuning.json пуста`);
  for (const key of keys) {
    if (!BIOME_ID.test(key)) {
      throw new Error(`content: ключ «${key}» ветки ${what} в tuning.json — не полный id биома (D37)`);
    }
    out[key] = tuningPositive(json[key], `${what}[${key}]`);
  }
  return out;
}

/** Профиль сложности §24.3 действующими именами ключей (D213). */
function loadDifficulty(json: TuningDifficulty, id: DifficultyId): TuningDifficulty {
  const what = `difficulty.${id}`;
  tuningBranch(json, what);
  return {
    biomassMultPermille: tuningPositive(json.biomassMultPermille, `${what}.biomassMultPermille`),
    mutationGenes: tuningPositive(json.mutationGenes, `${what}.mutationGenes`),
    mutationAmplitudePermille: tuningPositive(json.mutationAmplitudePermille, `${what}.mutationAmplitudePermille`),
    niches: tuningPositive(json.niches, `${what}.niches`),
    leakTargetPermille: tuningInt(json.leakTargetPermille, `${what}.leakTargetPermille`),
  };
}

/**
 * JSON ручек → `Tuning`. Поле в поле; типы и обязательность ключей проверяет схема
 * `tuning.schema.json` в `packages/content`, а связи между ветками — этот загрузчик.
 *
 * Разделение работы: в схему уходит всё, что выразимо в JSON Schema draft-07 — обязательность
 * ключей, закрытый перечень свойств, длина набора долей у известных ключей, положительные
 * знаменатели, форма ключей по биому. Сюда — то, чего черновик 07 не умеет: сумма элементов
 * массива, равенство длины набора его ключу и связь `difficulty[id].niches` с ключами
 * `nicheShares`. И это не дублирование ради надёжности: ядро схемы не видит (§17.1), а
 * `apps/game` грузит контент через `fetch` без `ajv` вовсе — значит защита рантайма здесь одна.
 */
export function loadTuning(json: TuningJson): Tuning {
  if (json === null || typeof json !== 'object') throw new Error('content: tuning.json — не объект');
  const economyJson = tuningBranch(json.economy, 'economy');
  const economy: TuningEconomy = {
    startAtp: tuningInt(economyJson.startAtp, 'economy.startAtp'),
    incomeBase: tuningInt(economyJson.incomeBase, 'economy.incomeBase'),
    incomeSlope: tuningInt(economyJson.incomeSlope, 'economy.incomeSlope'),
    killDivisor: tuningPositive(economyJson.killDivisor, 'economy.killDivisor'),
    noLeakBase: tuningInt(economyJson.noLeakBase, 'economy.noLeakBase'),
    noLeakSlope: tuningInt(economyJson.noLeakSlope, 'economy.noLeakSlope'),
    sellRefundPermille: tuningInt(economyJson.sellRefundPermille, 'economy.sellRefundPermille'),
    relocateFeePermille: tuningInt(economyJson.relocateFeePermille, 'economy.relocateFeePermille'),
  };

  const biomassJson = tuningBranch(json.biomass, 'biomass');
  const bossWaves: number[] = [];
  if (!Array.isArray(biomassJson.bossWaves)) throw new Error('content: biomass.bossWaves в tuning.json — не массив');
  for (let i = 0; i < biomassJson.bossWaves.length; i++) {
    bossWaves.push(tuningPositive(biomassJson.bossWaves[i], `biomass.bossWaves[${i}]`));
  }
  const biomass: TuningBiomass = {
    b0: tuningInt(biomassJson.b0, 'biomass.b0'),
    a: tuningInt(biomassJson.a, 'biomass.a'),
    b: tuningInt(biomassJson.b, 'biomass.b'),
    bossMultPermille: tuningPositive(biomassJson.bossMultPermille, 'biomass.bossMultPermille'),
    bossWaves,
  };

  const evolutionJson = tuningBranch(json.evolution, 'evolution');
  const degradeJson = tuningBranch(evolutionJson.degradeMs, 'evolution.degradeMs');
  const spawnJson = tuningBranch(evolutionJson.spawnInterval, 'evolution.spawnInterval');
  const spawnInterval: TuningSpawnInterval = {
    min: tuningPositive(spawnJson.min, 'evolution.spawnInterval.min'),
    max: tuningPositive(spawnJson.max, 'evolution.spawnInterval.max'),
    total: tuningPositive(spawnJson.total, 'evolution.spawnInterval.total'),
  };
  if (spawnInterval.max < spawnInterval.min) {
    throw new Error(
      `content: evolution.spawnInterval в tuning.json: max ${spawnInterval.max} меньше min ${spawnInterval.min}`,
    );
  }
  const evolution: TuningEvolution = {
    population: tuningPositive(evolutionJson.population, 'evolution.population'),
    mu: tuningPositive(evolutionJson.mu, 'evolution.mu'),
    lambda: tuningPositive(evolutionJson.lambda, 'evolution.lambda'),
    runsPerGeneration: tuningPositive(evolutionJson.runsPerGeneration, 'evolution.runsPerGeneration'),
    seedsPerGenome: tuningPositive(evolutionJson.seedsPerGenome, 'evolution.seedsPerGenome'),
    nicheShares: loadNicheShares(evolutionJson.nicheShares),
    immigrants: tuningInt(evolutionJson.immigrants, 'evolution.immigrants'),
    evalBudgetMin: tuningPositive(evolutionJson.evalBudgetMin, 'evolution.evalBudgetMin'),
    entropyThresholdRel: tuningInt(evolutionJson.entropyThresholdRel, 'evolution.entropyThresholdRel'),
    // Оба гистерезиса — множители порога, а не его слагаемые: ноль снимал бы меру мгновенно,
    // отрицательный переворачивал бы сравнение. Что множитель вдобавок не ослабляет порог
    // (≥ 1000 ‰), держит схема — это выразимо в JSON Schema, а здесь стоит защита рантайма.
    entropyHysteresisPermille: tuningPositive(
      evolutionJson.entropyHysteresisPermille,
      'evolution.entropyHysteresisPermille',
    ),
    // Ноль поколений означал бы мягкие меры без единого поколения давления: включены с самого начала.
    entropyGenerations: tuningPositive(evolutionJson.entropyGenerations, 'evolution.entropyGenerations'),
    phenoEntropyThreshold: tuningInt(evolutionJson.phenoEntropyThreshold, 'evolution.phenoEntropyThreshold'),
    degenerateK: tuningPositive(evolutionJson.degenerateK, 'evolution.degenerateK'),
    degenerateArmGen: tuningPositive(evolutionJson.degenerateArmGen, 'evolution.degenerateArmGen'),
    degenerateHysteresisPermille: tuningPositive(
      evolutionJson.degenerateHysteresisPermille,
      'evolution.degenerateHysteresisPermille',
    ),
    degradeMs: {
      full: tuningPositive(degradeJson.full, 'evolution.degradeMs.full'),
      half: tuningPositive(degradeJson.half, 'evolution.degradeMs.half'),
      lambda: tuningPositive(degradeJson.lambda, 'evolution.degradeMs.lambda'),
    },
    ceilingA: tuningInt(evolutionJson.ceilingA, 'evolution.ceilingA'),
    ceilingB: tuningInt(evolutionJson.ceilingB, 'evolution.ceilingB'),
    ceilingMaxPermille: tuningPositive(evolutionJson.ceilingMaxPermille, 'evolution.ceilingMaxPermille'),
    kmeansIterations: tuningPositive(evolutionJson.kmeansIterations, 'evolution.kmeansIterations'),
    spawnInterval,
  };
  // Иммигрантами заменяются последние места списка элиты (мера (в) §8.10, D27, D336): мест не больше μ.
  // Отказ на загрузке, а не на первом включении мер, которое может случиться на 2-й волне забега.
  if (evolution.immigrants > evolution.mu) {
    throw new Error(
      `content: evolution.immigrants в tuning.json: ${evolution.immigrants} больше evolution.mu ${evolution.mu}`,
    );
  }

  const difficultyJson = tuningBranch(json.difficulty, 'difficulty');
  const difficulty = {} as Record<DifficultyId, TuningDifficulty>;
  for (const id of DIFFICULTY_IDS) {
    difficulty[id] = loadDifficulty(difficultyJson[id], id);
    // Связь между ветками: состав волны берёт `nicheShares[nicheCount]` (§8.17), и число ниш без
    // своего набора долей означало бы `undefined` в делении бюджета волны — молча, на первой же
    // волне выбранной сложности.
    if (evolution.nicheShares[difficulty[id].niches] === undefined) {
      throw new Error(
        `content: difficulty.${id}.niches = ${difficulty[id].niches}, а набора evolution.nicheShares с таким ключом в tuning.json нет`,
      );
    }
  }

  const runJson = tuningBranch(json.run, 'run');
  const scoreJson = tuningBranch(runJson.scoreMultPermille, 'run.scoreMultPermille');
  const scoreMultPermille = {} as Record<DifficultyId, number>;
  for (const id of DIFFICULTY_IDS) {
    scoreMultPermille[id] = tuningPositive(scoreJson[id], `run.scoreMultPermille.${id}`);
  }
  const run: TuningRun = {
    waves: tuningPositive(runJson.waves, 'run.waves'),
    // HP ядра — знаменатель поражения и первое слово `hashState` (§17.4): ноль означал бы волну,
    // проигранную до первого тика, и молча сломал бы каждый прогон.
    coreHp: tuningPositive(runJson.coreHp, 'run.coreHp'),
    coreHpRestore: tuningBool(runJson.coreHpRestore, 'run.coreHpRestore'),
    // Делитель — знаменатель урона ядру (D199): ноль дал бы деление на ноль посреди волны, а
    // отрицательный — лечение ядра утечкой. Схема держит ту же границу (`minimum: 1`).
    leakDamageDivisor: tuningPositive(runJson.leakDamageDivisor, 'run.leakDamageDivisor'),
    // Правило D132 (D335): порог — доля, число волн — счётчик серии. Ноль волн означал бы ступень
    // без единой плохой волны, то есть бюджет, понижённый с первого отчёта.
    stepDownLeakPermille: tuningPermille(runJson.stepDownLeakPermille, 'run.stepDownLeakPermille'),
    stepDownWaves: tuningPositive(runJson.stepDownWaves, 'run.stepDownWaves'),
    scoreMultPermille,
  };

  const timersJson = tuningBranch(json.timers, 'timers');
  const timers: TuningTimers = {
    buildTicks: tuningPositive(timersJson.buildTicks, 'timers.buildTicks'),
    buildBossTicks: tuningPositive(timersJson.buildBossTicks, 'timers.buildBossTicks'),
  };

  const weightsJson = tuningBranch(json.fitnessWeights, 'fitnessWeights');
  const fitnessWeights: TuningFitnessWeights = {
    coreDamage: tuningInt(weightsJson.coreDamage, 'fitnessWeights.coreDamage'),
    progress: tuningInt(weightsJson.progress, 'fitnessWeights.progress'),
    lifetime: tuningInt(weightsJson.lifetime, 'fitnessWeights.lifetime'),
    absorbed: tuningInt(weightsJson.absorbed, 'fitnessWeights.absorbed'),
    stuckPenalty: tuningInt(weightsJson.stuckPenalty, 'fitnessWeights.stuckPenalty'),
    capPenalty: tuningInt(weightsJson.capPenalty, 'fitnessWeights.capPenalty'),
    lifetimeNormTicks: loadByBiome(weightsJson.lifetimeNormTicks, 'fitnessWeights.lifetimeNormTicks'),
  };

  const workerJson = tuningBranch(json.worker, 'worker');
  const worker: TuningWorker = {
    deadlineMs: tuningPositive(workerJson.deadlineMs, 'worker.deadlineMs'),
    stepBudgetMs: tuningPositive(workerJson.stepBudgetMs, 'worker.stepBudgetMs'),
  };

  const movementJson = tuningBranch(json.movement, 'movement');
  const movement: TuningMovement = {
    stromaPathPreferencePermille: tuningPermille(
      movementJson.stromaPathPreferencePermille,
      'movement.stromaPathPreferencePermille',
    ),
  };

  return {
    version: tuningInt(json.version, 'version'),
    economy,
    biomass,
    evolution,
    difficulty,
    run,
    timers,
    fitnessWeights,
    worker,
    movement,
  };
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
    checkRouteLandmarks(biomes[id]);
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
  // Пути по сосудам проверяются после ручек: порог стромы D309 — в `tuning.movement`.
  const tuning = loadTuning(files.tuning);
  for (const id of biomeIds) checkVesselPaths(biomes[id], tuning.movement.stromaPathPreferencePermille);

  return {
    biomes,
    distBase,
    towers,
    genes,
    tuning,
    ...buildGeneTables(genes),
    contentHash: hashContentFiles(files),
  };
}

/**
 * Проверка соответствия «тег маршрута → ориентир» при загрузке (D233): у тега КАЖДОГО входа биома
 * обязан найтись ровно один ориентир вида `route`, все клетки которого несут этот тег.
 *
 * Стоит она здесь, а не в `loadBiome`, ровно по букве решения: «`loadContent` падает, если для тега
 * какого-нибудь входа биома такого ориентира нет или их больше одного». Смысл — снять у карт
 * `T_ROUTE` ветку «имени не нашлось»: ошибка в геометрии биома обязана быть громким отказом
 * загрузки, а не безликой картой у игрока.
 *
 * Область определения — теги клеток ВХОДОВ, и это не сужение проверки, а её предмет: `leakByRoute`
 * индексируется тегом клетки входа, поэтому теги, которых нет ни у одного входа (на `bloodstream`
 * это 0 и 3), в атрибуции не появляются никогда и имени не требуют.
 */
function checkRouteLandmarks(biome: BiomeData): void {
  for (let i = 0; i < biome.spawns.length; i++) {
    const spawn = biome.spawns[i];
    routeLandmark(biome, biome.routeTag[spawn.y * biome.width + spawn.x]);
  }
}

/**
 * Проверка при загрузке (D309): от каждого входа биома до ядра доходит класс без генов маршрута —
 * так, как ходит дикий тип первой волны. Проходимость — та же норма, что у поля направлений
 * (`passableFor` с классом `routelessClass` и порогом стромы из контента): при пороге 500 это путь
 * только по сосудам, при законном пороге 0 строма открыта, и проверка это видит.
 *
 * Биом без такого пути оставил бы дикий тип на входе с `dir = −1` до потолка волны (D102), молча и с
 * этим в хэше. Постройки путь не рвут: они ставятся только на строму (`canPlace`), а барьеров в карте
 * биома нет. Поэтому ошибка в геометрии обязана быть отказом загрузки, как у ориентиров маршрута
 * (D233), а не волной, в которой никто не вышел.
 *
 * Обход — в ширину от клеток ядра (`coreCells`), как Дейкстра `buildFlowField`, по четырём соседям.
 * Этого достаточно: диагональ правило углов (§5.2) пускает, только если обе ортогональные клетки угла
 * проходимы, то есть есть и прямой путь из двух шагов. Считается один раз на биом при загрузке,
 * поэтому аллокация здесь допустима.
 *
 * @param biome биом
 * @param stromaPathPreferencePermille порог стромы `tuning.movement`
 */
function checkVesselPaths(biome: BiomeData, stromaPathPreferencePermille: number): void {
  const grid = makeGrid(biome);
  const routeless = routelessClass(stromaPathPreferencePermille);
  const width = biome.width;
  const reached = new Uint8Array(biome.cells.length);
  const queue = new Int32Array(biome.cells.length);
  let head = 0;
  let tail = 0;
  const sources = coreCells(grid);
  for (let s = 0; s < sources.length; s++) {
    const i = sources[s];
    if (reached[i] === 1) continue;
    reached[i] = 1;
    queue[tail++] = i;
  }
  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const y = Math.trunc(i / width);
    // Соседи по возрастанию индекса: север, запад, восток, юг.
    const next = [
      y > 0 ? i - width : -1,
      x > 0 ? i - 1 : -1,
      x < width - 1 ? i + 1 : -1,
      y < biome.height - 1 ? i + width : -1,
    ];
    for (const j of next) {
      if (j < 0 || reached[j] === 1 || !passableFor(grid, j, routeless)) continue;
      reached[j] = 1;
      queue[tail++] = j;
    }
  }
  for (let s = 0; s < biome.spawns.length; s++) {
    const spawn = biome.spawns[s];
    if (reached[spawn.y * width + spawn.x] === 1) continue;
    throw new Error(
      `content: у биома ${biome.id} от входа (${spawn.x}, ${spawn.y}) до ядра нет пути по сосудам, минуя строму (D309): враг без генов маршрута не выйдет со входа`,
    );
  }
}
