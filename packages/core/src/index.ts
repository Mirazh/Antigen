/**
 * Единственная публичная поверхность `@antigen/core` (GDD §17.1).
 *
 * Каждая следующая задача фазы 0 дописывает сюда реэкспорт своего модуля:
 * grid, flowfield, sim, genome, evolve, compose, explain, rng, hash, replay, worker-protocol.
 */

// hash — T-0.1.3; `hashState` и `hashWaveEnd` дописала T-0.2.5, `hashLayout` придёт на дне 9.
export {
  FNV_OFFSET,
  FNV_PRIME,
  FNV_OFFSET_B,
  fnv1a32Str,
  fnv1a32Words,
  hash64lite,
  hashState,
  hashWaveEnd,
} from './hash/fnv';

// rng — T-0.1.4. `weightedPick` дописала T-0.3.5 в тот же `rng/helpers`: весь контракт числа
// розыгрышей D79 лежит в одном месте, и T-0.3.7 зовёт ту же функцию. `streamSeed` и
// `seedStream` — две половины `stream()`, разведённые T-0.3.4: числовой сид потока считается в
// одном месте (D207), а генератор из готового сида собирается в одном месте (D174).
export type { Rng } from './rng/sfc32';
export { Sfc32, seedStream, splitmix32, stream, streamSeed } from './rng/sfc32';
export { pickDistinct, signedPermille, weightedPick } from './rng/helpers';

// math — T-0.1.9. Единственная функция округления ядра и таблицы взамен запрещённых §17.2
// `Math.pow` и `Math.log`; второй функции округления в фазе 0 не заводится ни в одном пакете.
export { LOG2_PERMILLE, SIZE_MUL_PERMILLE, clamp, isqrt, roundHalfUp } from './math/int';
// math/time — T-0.5.5. Фиксированный шаг §17.2 одним местом: до неё 20 Гц стояли тремя приватными
// копиями, а в миллисекундах шага не существовало вовсе. Наружу выходит только `MS_PER_TICK` —
// им лок-степ представления (T-0.5.5) и клиент Worker (T-0.6.2) меряют накопитель кадра.
export { MS_PER_TICK } from './math/time';

// grid — T-0.1.5; наложение `Layout` на `cells` (клетки `tower` и `barrier`) — `applyLayout`,
// T-0.2.3: его зовёт `startWave` до того, как печётся первое поле класса.
export type { Grid } from './grid/grid';
export {
  CellType,
  DIRS8,
  DIR_VECTORS,
  OPPOSITE,
  applyLayout,
  coreCells,
  cutsCorner,
  makeGrid,
  neighbor,
  shift,
  walkable,
  walksStroma,
} from './grid/grid';
export { canPlace } from './grid/can-place';

// content — T-0.1.5 (биом), T-0.1.10 (индекс), T-0.2.1 (башни и гены), T-0.2.3 (раздел `run`
// ветки `tuning`, D179: оттуда `startWave` берёт начальное HP ядра) и T-0.3.1 (остальные восемь
// разделов ручек, §24.3 в редакции D201). Палитру дописывает T-0.5.2, fallback-волны — T-0.9.4;
// `contentHash` — поле `ContentIndex` (C13), а не функция: реплей T-0.10.1 читает его из индекса.
export type { BiomeData, BiomeJson, Landmark } from './content/biome';
export { GENE_COUNT, GENE_IDS, loadBiome } from './content/biome';
export type {
  ContentIndex,
  DamageType,
  DifficultyId,
  GeneCost,
  GeneData,
  GeneJson,
  GeneKind,
  GeneSumConstraint,
  GeneTemplate,
  GeneVisual,
  RawContentFiles,
  TowerData,
  TowerEffect,
  TowerEffectJson,
  TowerEffectKind,
  TowerJson,
  TowerUpgrade,
  TowerUpgradeJson,
  TowerUpgrades,
  Tuning,
  TuningBiomass,
  TuningDegradeMs,
  TuningDifficulty,
  TuningEconomy,
  TuningEvolution,
  TuningFitnessWeights,
  TuningJson,
  TuningMovement,
  TuningRun,
  TuningSpawnInterval,
  TuningTimers,
  TuningWorker,
} from './content/index';
export {
  DAMAGE_TYPES,
  DIFFICULTY_IDS,
  canonicalJson,
  loadContent,
  loadGene,
  loadTower,
  loadTuning,
} from './content/index';

// genome — T-0.2.2; нормализацию дописала T-0.3.2, квантование ниш (`nicheFeatures`,
// `quantizeForNiche`) дописала T-0.3.5 в тот же `quantize.ts` (D36: два квантования с разными
// именами, потому что одно имя на две функции разошлось бы по хэшу).
export type { GeneName, GeneTables, Genome } from './genome/genome';
// `GENE_RANGE` и `GENE_INT` отдельными именами не экспортируются: это поля `ContentIndex`
// (`GeneTables`), собранные `loadContent`, — форма §8.17 и контракта T-0.2.2.
export { GENE, buildGeneTables, genomeAt, toStorage, wildTypeGenome } from './genome/genome';
export type { Phenotype } from './genome/phenotype';
export {
  creatureCost,
  derivePhenotype,
  effectiveGeneValue,
  flowFieldClass,
  genomeCost,
  leakDamage,
} from './genome/phenotype';
export { NICHE_FEATURE_COUNT, nicheFeatures, quantizeForNiche, quantizeForVisual, visualKey } from './genome/quantize';
// genome/normalize — T-0.3.2. Имени `normalizeGenome` не существует: план и §7.5 называют так пару
// `normalizeMutation` + `normalizeFull`, а не отдельную функцию. Из дня 8 в день 3 решением D203
// вернулся шаг починки D131; правило 8 день 3 подключил только к `normalizeFull` (так его называет
// D203), а в `normalizeMutation` его подключил T-0.8.2 вместе с тестом на 1 000 поколений
// (`ceiling.test.ts`). `GenomeLimits` — уже вычисленные ограничения вместо номера волны (D202).
export type { GenomeLimits } from './genome/normalize';
export { ceiling, deviationSumPermille, normalizeFull, normalizeMutation } from './genome/normalize';

// evolve — T-0.3.3: популяция 64, штатный оператор мутации и стартовая популяция. `Fitness` и
// `UNEVALUATED` объявлены здесь же, а считает приспособленность T-0.3.4 (`scoreFitness`); отбор,
// ниши и шаг поколения дописывают T-0.3.5 и T-0.3.6 в соседние файлы того же каталога.
// `mutateInto` и `initialPopulation` принимают `GenomeLimits`, а не номер волны (D202): предел
// стоимости считает `evaluate`, и второй счёт разошёлся бы с первым на ±1.
export type { Fitness } from './evolve/fitness';
export { UNEVALUATED, fitnessScale, scoreFitness } from './evolve/fitness';
export type { MutationBudget, Population } from './evolve/population';
export { budgetFromTuning, copyGenome, emptyPopulation, initialPopulation, mutateInto } from './evolve/population';
// evolve/kmeans — T-0.3.5: ниши, k-means++ и стабильные id линий. `populationFeatures` наружу
// выведена ради граблей карточки: прошлые центроиды не хранит ни `Population`, ни реплей, и
// восстанавливаются они как `centroidsOf(populationFeatures(content, prev), prev.niches, k)` —
// второй такой цикл у вызывающей стороны был бы второй копией раскладки точки. `nicheCount` —
// наблюдение о разметке: число ниш отбора берётся из `budget.nicheCount` (D209).
export { assignNiches, centroidsOf, kmeans, matchNiches, nicheCount, populationFeatures } from './evolve/kmeans';
// evolve/evaluate — T-0.3.4: оценка популяции симуляцией. `evalBiomass` и `evalMaxCost` наружу
// выведены потому, что `B_eval` нужен и оценке, и пределу стоимости нормализации (D202), а второй
// счёт того же числа разошёлся бы с первым. `restoreEvalBudget` (T-0.10.1) зовёт `evalSeeds`.
export type { EvalBudget } from './evolve/evaluate';
export { evalBiomass, evalMaxCost, evalSeeds, evaluate, evaluateIter, homogeneousGroup } from './evolve/evaluate';
// evolve/select, evolve/evolve, evolve/generation, evolve/diversity — T-0.3.6: отбор μ+λ, шаг
// поколения и порядок шести шагов §8.2 одним местом на трёх вызывающих (тест дня 3, `sim-cli`,
// Worker дня 6). `DiversityState` стоит последним параметром `evolve` и `stepGeneration` с дня 3
// (C6, контракт T-0.8.3); `select` объявлен без него — тела мягких мер дописывает T-0.8.3 и
// сигнатур не трогает. `evolve` получает `content` и `GenomeLimits` вместо номера волны (D202) —
// разбор при самой функции. `generationLimits` — вся арифметика волны D202 одним именем.
export type { DiversityState } from './evolve/diversity';
export {
  advanceDiversity,
  degenerateArmed,
  emptyDiversity,
  entropyPermille,
  entropyThreshold,
  entropyThresholdOf,
  phenoEntropyPermille,
  smallestNiche,
  softPressureActive,
} from './evolve/diversity';
export { select } from './evolve/select';
export { evolve } from './evolve/evolve';
// `stepGenerationIter` и его пара «сделано / всего» — T-0.6.3 (D265): генераторная форма нужна
// диспетчеру Worker, то есть `apps/game`, и без строки бочки её оттуда не достать. `stepGeneration`
// остаётся публичной подписью §8.2 и становится её блокирующей обёрткой.
export type { GenerationProgress, GenerationResult } from './evolve/generation';
export { generationLimits, stepGeneration, stepGenerationIter } from './evolve/generation';

// compose — файлы заводит T-0.3.4, их первый пользователь: бюджет оценки считается от `B(w+1)`, а
// сценарий прогона назначает входы и задержки прежде, чем волна пойдёт в симуляцию (D207).
// `biomassDiff`, `composeWave`, `wildTypeWave` и `buildChampion` дописала T-0.3.7: состав волны
// живёт в тех же двух файлах. `composeWave` получает восьмым параметром `MutationBudget` — число
// ниш берётся из него и только из него (D209), разбор в шапке функции.
export { biomass, biomassDiff } from './compose/biomass';
export { assignDelays, assignEntrances, buildChampion, composeWave, wildTypeWave } from './compose/compose';

// Доход за волну — §11.2 и D12, включённые в фазе 0 решением D278. Живёт в ядре, а не в `apps/game`:
// число уезжает в снапшот забега и в отчёт бота дня 8, и второй его счёт на стороне представления
// разошёлся бы с первым молча.
export { waveIncome, waveIncomeParts } from './economy';
export type { WaveIncomeParts } from './economy';

// Вход конвейера забега — общий для автомата забега `apps/game` и раннера ботов `sim-cli` (T-0.8.4):
// две копии сборки разошлись бы молча, и автономные забеги мерили бы не ту игру.
export {
  COMPOSE_STREAM,
  EVO_STREAM,
  SIM_STREAM,
  battleSeed,
  evalBudgetOf,
  evolutionStream,
  fallbackWaveSpec,
  firstWaveSpec,
  lockedGenes,
  runArsenal,
  runBudget,
  startPopulation,
} from './run/inputs';

// Правило D132 в редакции D335 — одна функция на троих: автомат забега, раннер ботов и (с дня 10)
// проверка реплея. Ступень в файл реплея не пишется, а выводится из утечек проверенных волн.
export type { StepDownState } from './run/step-down';
export { initialStepDown, lowerDifficulty, runBudgetAt, stepDownAfterWave, stepDownBudget } from './run/step-down';

// explain — T-0.4.4, последний шаг дня 4. Наружу уходят два имени: сама функция и `Arsenal`, без
// которого её не вызвать (D114). Третье имя контракта карточки — `MutationCard` — стоит в бочке с
// дня 2 (T-0.2.3 объявила его рядом с `WaveSpec`, блок `sim` ниже) и здесь не повторяется.
// `attribute`, `nicheName`, `nearestLandmark`, `counterHints` (T-0.4.1) и `pickTemplate`,
// `buildParams`, `TEMPLATE_IDS`, `TEMPLATE_PLACEHOLDERS` (T-0.4.3) наружу не выводятся: их
// единственный потребитель — сам `explain`, а первый внешний придёт с i18n-тестом T-0.4.5 и панелью
// T-0.6.5, которые и допишут свои имена. `consolidation` — деталь правила трёх карт (D227), её зовёт
// только `explain`.
export type { Arsenal } from './explain/attribution';
export { explain } from './explain/explain';

// sim — T-0.2.1 открыла `sim/layout.ts` одним именем `TargetPriority`; остальные пять имён файла
// дописала T-0.2.3 вместе с состоянием волны. Публичные имена дня 2 добирает T-0.2.6
// (`simulateWave`, `WaveResult`, `protoLayout`, `hashWaveEnd`) — она же закрывает бочку дня.
export type { BarrierInstance, Layout, Lvl, TargetPriority, TowerInstance, ZoneInstance } from './sim/layout';
export { TARGET_PRIORITIES, targetPriorityCode } from './sim/layout';
export type { Action } from './sim/actions';
// sim/build-actions — T-0.5.6. Действия фазы строительства и их применение к `Layout` (D119):
// отказ «путь перекрыт» живёт здесь, а не в кнопке, поэтому его повторяют и панель T-0.5.7, и
// реплей T-0.10.4. Ключи отказа наружу не выводятся: это строки-ключи `ui.*`, которые читатель
// получает полем `reason` и отдаёт в `t()`, а не сверяет с константой.
export type { BuildAction } from './sim/build-actions';
export { applyBuildAction } from './sim/build-actions';
export type { Attribution, CounterHint, MutationCard, WaveGroup, WaveSpec } from './sim/wave-spec';
export type { EventsBuffer } from './sim/events';
// `detachEvents` и `returnEvents` дописала T-0.6.1: двойная буферизация журнала D118 живёт в том же
// файле, что и запись события, — иначе владение буфером пришлось бы читать в двух местах.
export { EVENT_STRIDE, EventType, detachEvents, pushEvent, returnEvents } from './sim/events';
export type { GroupTelemetry } from './sim/telemetry';
export { accumulate, collectTelemetry, emptyTelemetry, emptyTelemetryLike, sumTelemetry } from './sim/telemetry';
// sim/towers — T-0.2.4. Выбор цели, конвейер урона, периодика и запекание расстановки в сетку;
// `expectedDamage` живёт рядом с `costK` в `flowfield` и экспортирован ниже.
export type { TowerField } from './sim/towers';
export {
  PERIODIC_INTERVAL_TICKS,
  PERIODIC_UNITS_PER_HP,
  RETARGET_INTERVAL_TICKS,
  aoeTargets,
  applyDamage,
  applyPeriodic,
  bakeTowerField,
  dpsEffective,
  hitTicksEff,
  periodicUnits,
  priorityKey,
  selectTarget,
  slowPermilleAt,
  strikeDamage,
  targetValid,
  towerRadiusUnits,
  towerSlowPermille,
} from './sim/towers';
export type { SimState, WaveState } from './sim/state';
export {
  CREATURE_COLUMN_COUNT,
  CreatureColumn,
  CreatureState,
  FLOW_VARIANT,
  FLOW_VARIANTS,
  SPAWN_STRIDE,
  SpawnColumn,
  TOWER_COLUMN_COUNT,
  TowerColumn,
  allocSlot,
  flowDir,
  freeSlot,
  startWave,
} from './sim/state';
// sim/step — T-0.2.5. Один тик 50 мс в порядке §17.2; `DeathCause` — коды поля `a` записи `DEATH`.
export { DeathCause, stepWave, waveOver } from './sim/step';
// sim/simulate и sim/proto-layout — T-0.2.6, последние публичные имена дня 2. `WaveResult.hash` —
// это `hashWaveEnd` (D107, D164: строка 16 hex), поле `anomalyFlags` допишет T-0.9.1.
// `protoLayout` — единственный алгоритм эталонной расстановки прототипа: `benchLayout` (T-0.2.7),
// `buildExplainInput` (T-0.4.2) и `buildParityCase` (T-0.5.8) берут расстановку отсюда.
// `finishWave` дописала T-0.5.5 (D251): конец волны — хэш, запись `WAVE_END` и сборка
// `WaveResult` — пишется одним слоем, и зовут его оба пути, раннер и лок-степ представления.
export type { WaveResult } from './sim/simulate';
export { finishWave, leakPermille, simulateWave } from './sim/simulate';
export { PROTO_TOWER_IDS, protoLayout } from './sim/proto-layout';

// sim — T-0.1.7. Проба детерминизма: временная оснастка критерия дня 1, её место днём 2 занимают
// `startWave`, `stepWave` и `simulateWave`. В бочке она стоит потому, что бочка — единственная
// публичная поверхность ядра (§17.1, таблица «Скелет репозитория»), а первый внешний потребитель
// пробы — e2e-сверка Node ↔ WebKit T-0.1.8, которая грузит собранное ядро целиком.
export { runDeterminismProbe } from './sim/probe';

// worker-protocol — T-0.6.1. Таблица сообщений §17.7 и правило `transfer` одним местом на обе
// стороны, плюс кодек плоских буферов сообщения `evolved` (D216, D264). `transfers` отдаёт
// `ArrayBufferLike[]`, а не `Transferable[]`: последний объявлен только в `lib.dom.d.ts`, которого
// у ядра нет и быть не должно. Скрипт Worker и его клиент — T-0.6.2, они же первые потребители.
export type {
  AbortMsg,
  ErrorMsg,
  EventsMsg,
  EventsReturnMsg,
  EvolveMsg,
  EvolvedMsg,
  FromWorker,
  InitMsg,
  LabMsg,
  ProgressMsg,
  SimulateMsg,
  StartWaveMsg,
  StepWaveMsg,
  ToWorker,
  WaveResultMsg,
} from './worker-protocol/messages';
export { transfers } from './worker-protocol/messages';
export { packFitness, packTelemetry, unpackFitness, unpackTelemetry } from './worker-protocol/codec';

// flowfield — T-0.1.6; полные слагаемые `costK` и `expectedDamage` дописала T-0.2.4, упаковку
// полей волны в `SimState.flow` — T-0.2.3. Пятое слагаемое `cost_k` (`edema_penalty`) приходит
// вместе с зонами после раннего доступа (D24). `buildBaseField` — то же базовое поле с направлениями:
// по ним бот `dense` шёл кратчайшим маршрутом D329, не заводя своей копии цен клеток; с D333 бот ходит
// путями дикого типа (`flowFieldClass` + `buildFlowField`), а поле остаётся примитивом ядра.
export type { ClassParams, FlowField } from './flowfield/flowfield';
export {
  INF,
  buildBaseField,
  buildDistBase,
  buildFlowField,
  costK,
  expectedDamage,
  passableFor,
} from './flowfield/flowfield';
export { IntMinHeap } from './flowfield/heap';
