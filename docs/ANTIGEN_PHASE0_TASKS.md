# Фаза 0 «Антигена»: задачи для программиста

> Разбиение по промпту [`docs/prompts/ANTIGEN_PHASE0_TASKS_PROMPT.md`](prompts/ANTIGEN_PHASE0_TASKS_PROMPT.md). Четырнадцать строк раздела 2 плана разложены на задачи, каждую из которых можно взять и выполнить. Код по этому файлу ещё не написан: это вход в разработку, а не отчёт о ней.

## Как читать и как обновлять

**Файл производный.** Источник правды — канон (`canon/canon-systems.md` C1–C17 и журнал решений, `canon/canon-production.md` C18–C26), затем `ANTIGEN_GDD.md`, затем `ANTIGEN_PLAN.md`. Расхождение между карточкой и каноном всегда решается в пользу канона, а карточка перегенерируется. Порядок правки — тот же, что в `.claude/skills/antigen-docs/SKILL.md`: `решение D → канон → GDD → план и вопросы → этот файл`.

**Здесь нет ни одного числа, кроме часов.** Карточка ссылается на раздел и на решение, но не переписывает их содержимое: копия числа в карточке была бы пятым местом, где оно живёт, и первым, которое отстанет. Числа, стоящие в критериях приёмки, перенесены из плана дословно и меняются только вместе с планом.

**Идентификаторы.** `T-0.<день>.<номер>` — расширение id плана, а не замена: `T-0.4` остаётся задачей плана, `T-0.4.1` … `T-0.4.3` — её части. Годятся для веток и коммитов.

**Поле «Ядро».** «Да» означает, что код идёт в `packages/core` и подчиняется режиму детерминизма GDD §17.2: целочисленная арифметика, `Math.trunc` вместо округления, стабильные ключи сортировки, запрет `Math.random`, `Date`, `performance` и трансцендентных функций, обход без неупорядоченных `Map`/`Set`. Правило ESLint для этих файлов работает без исключений — `eslint-disable` в ядре не ставится.

**Что делать, если карточка не сходится с документами.** Не править карточку. Открыть канон, найти решение, и если расхождение настоящее — оно правится по протоколу скилла, начиная с канона. Карточка — последняя в цепочке, а не первая.

## Скелет репозитория

Раскладка задана GDD §17.1: зависимости идут только вниз, `content → core → sim-cli \| apps/game`, и `packages/core` не импортирует ни DOM, ни Pixi, ни Node API. Таблица достраивает дерево до файлов и закрепляет каждый за одним днём — чтобы карточки разных дней не изобрели разные раскладки. Колонка «День» означает, кто файл **создаёт**; дополнять его может кто угодно позже.

| Файл | Назначение | День | Ключевые имена |
|---|---|---:|---|
| `.github/workflows/ci.yml` | CI: lint, typecheck, unit-тесты, e2e в WebKit, bench с относительным порогом | 1 | `jobs.lint`, `jobs.typecheck`, `jobs.test`, `jobs.e2e`, `jobs.bench` |
| `.gitignore` | Исключения: node_modules, dist, reports (кроме зафиксированных), артефакты Playwright | 1 | `node_modules`, `dist`, `reports`, `.playwright` |
| `.nvmrc` | Закреплённая версия Node для разработчика и CI | 1 | `одна строка с версией Node` |
| `.prettierrc` | Единое форматирование во всех пакетах | 1 | `printWidth`, `singleQuote`, `semi`, `trailingComma` |
| `e2e/hash-webkit.spec.ts` | Прогоняет ядро в WebKit и сверяет hash64lite с эталоном, посчитанным в Node | 1 | `тест «Node и WebKit дают одинаковый hash64lite»` |
| `eslint.config.js` | Плоский конфиг ESLint; отдельный блок для packages/core с запретами §17.2 и noInlineConfig | 1 | `default (массив конфигов)`, `overrides для packages/core/**`, `no-restricted-properties`, `no-restricted-globals`, `no-restricted-imports`, `linterOptions.noInlineConfig` |
| `package.json` | Корневой манифест воркспейса: скрипты, закреплённые версии инструментов, engines и packageManager | 1 | `name`, `private`, `type=module`, `packageManager`, `engines.node`, `scripts.lint` … |
| `packages/content/data/biomes.json` | Данные биомов; в фазе 0 заполнен только bloodstream 24x16 | 1 | `biome:bloodstream`, `map`, `spawns`, `core`, `routeTagRules`, `waveCapTicks` … |
| `packages/content/package.json` | Манифест пакета контента: JSON-схемы, данные, i18n | 1 | `name=@antigen/content`, `exports ./data/*`, `exports ./schema/*`, `exports ./i18n/*` |
| `packages/content/schema/biome.schema.json` | Схема биома: карта ASCII, входы, ядро, routeTagRules, waveCapTicks, lockedGenes, landmarks | 1 | `$id=antigen://schema/biome.schema.json`, `id`, `width`, `height`, `map`, `spawns` … |
| `packages/core/package.json` | Манифест ядра: ноль внешних зависимостей, ESM, единственный вход index.ts | 1 | `name=@antigen/core`, `exports`, `dependencies (пустой)` |
| `packages/core/src/content/biome.ts` | Загрузка биома из JSON в BiomeData: карта в cells, routeTagRules, lockedGenes, ориентиры | 1 | `BiomeData`, `BiomeJson`, `Landmark`, `loadBiome` |
| `packages/core/src/content/index.ts` | Сборка ContentIndex из JSON пакета content; на дне 1 только биомы, дальше дополняется башнями, генами, настройкой и палитрой | 1 | `ContentIndex`, `loadContent`, `BiomeData`, `TowerData`, `GeneData`, `TuningData` |
| `packages/core/src/flowfield/flowfield.ts` | Дейкстра с целыми ценами: поле направлений на класс генома и базовое поле расстояния distBase | 1 | `FlowField`, `buildFlowField`, `costK`, `buildDistBase`, `passableFor` |
| `packages/core/src/flowfield/heap.ts` | Целочисленная минимальная куча с тай-брейком по меньшему индексу | 1 | `IntMinHeap` |
| `packages/core/src/grid/can-place.ts` | Правило «нельзя перекрыть путь»: BFS от ядра, все входы достижимы | 1 | `canPlace` |
| `packages/core/src/grid/grid.ts` | Сетка 24x16, типы клеток, соседство и восемь табличных направлений | 1 | `Grid`, `CellType`, `walkable`, `coreCells`, `shift`, `neighbor` … |
| `packages/core/src/hash/fnv.ts` | FNV-1a: строковый и пословный проходы, hash64lite; hashState и hashWaveEnd дописываются на дне 2, когда появляется SimState | 1 | `FNV_OFFSET`, `FNV_PRIME`, `FNV_OFFSET_B`, `fnv1a32Str`, `fnv1a32Words`, `hash64lite` … |
| `packages/core/src/index.ts` | Единственная публичная поверхность ядра — реэкспорт имён всех модулей; дополняется каждым днём фазы 0 | 1 | `реэкспорт публичных имён grid, flowfield, sim, genome, evolve, compose, explain, rng, hash, replay, worker-protocol` |
| `packages/core/src/math/time.ts` | Шаг тика: `TICKS_PER_SECOND` и `MS_PER_TICK`; листовой модуль, чтобы константу видели и `flowfield`, и `sim` (T-0.5.5) | 5 | `MS_PER_TICK` |
| `packages/core/src/math/int.ts` | Целочисленные помощники и таблицы взамен запрещённых Math.*; таблица log2 начинает использоваться с дня 3 | 1 | `roundHalfUp`, `isqrt`, `clamp`, `SIZE_MUL_PERMILLE`, `LOG2_PERMILLE` |
| `packages/core/src/rng/helpers.ts` | Помощники с зафиксированным числом и порядком розыгрышей | 1 | `signedPermille`, `pickDistinct`, `weightedPick` |
| `packages/core/src/rng/sfc32.ts` | ГСЧ sfc32 и деривация именованных потоков через splitmix32 | 1 | `Rng`, `Sfc32`, `stream`, `splitmix32` |
| `packages/core/test/determinism.test.ts` | Главный тест дня 1 и точка роста: два прогона одного сида дают один хэш, смена сида его меняет; на дне 2 переигрывается на 1000 и 2400 тиках с существами | 1 | `тест «Два прогона с одним сидом дают одинаковый хэш на 1 000 шагов»`, `тест «смена сида меняет хэш»` |
| `packages/core/test/flowfield.test.ts` | Flow-field и куча: диагональ дороже прямой, перекрытая перемычка делает клетки недостижимыми | 1 | `тест «диагональ дороже прямой»`, `тест «перекрытая перемычка делает клетки недостижимыми»` |
| `packages/core/test/grid.test.ts` | Загрузка биома и canPlace: карта и ориентиры §24.3 на месте, перекрытие пути отклоняется | 1 | `тест «постройка, разрывающая путь от входа, отклонена»`, `тест «оба входа и блок ядра 2×2 стоят на клетках §24.3»` |
| `packages/core/test/hash.test.ts` | Векторы FNV-1a и независимость пословного хэша от порядка байтов | 1 | `тесты fnv1a32Str`, `тесты fnv1a32Words`, `тесты hash64lite` |
| `packages/core/test/rng.test.ts` | Проверяет sfc32, деривацию потоков и число розыгрышей у помощников | 1 | `тест «поток от одного сида повторяется»`, `тест «pickDistinct делает ровно k вызовов int»` |
| `packages/core/tsconfig.json` | Наследник tsconfig.base.json для ядра | 1 | `extends`, `include`, `compilerOptions.outDir` |
| `packages/sim-cli/src/content.ts` | Чтение JSON контента с диска: ядро ввода-вывода не имеет (§17.1), читатель файлов — sim-cli | 2 | `loadContentFromDisk`, `CONTENT_FILES`, `contentPath` |
| `packages/sim-cli/src/batch/fixture.ts` | Фикстура замера: волна 30 существ пятнадцатью группами по два, расстановка protoLayout | 2 | `benchWaveSpec`, `benchLayout`, `benchBiome`, `BENCH_CREATURES`, `REFERENCE_WAVE_TICKS` |
| `packages/sim-cli/package.json` | Манифест Node-раннера; сам код появляется на дне 2 | 1 | `name=@antigen/sim-cli`, `bin.sim-cli`, `dependencies @antigen/core`, `dependencies @antigen/content` |
| `playwright.config.ts` | Конфиг Playwright с единственным проектом webkit — для сверки hash64lite Node и WebKit и для критерия дня 5 | 1 | `default (projects: [webkit], testDir: e2e)` |
| `pnpm-workspace.yaml` | Перечень пакетов воркспейса | 1 | `packages: [packages/*, apps/*]` |
| `tsconfig.base.json` | Базовые строгие настройки TypeScript, от которых наследуются все пакеты | 1 | `compilerOptions.strict`, `compilerOptions.target`, `compilerOptions.module`, `compilerOptions.moduleResolution`, `compilerOptions.isolatedModules`, `compilerOptions.verbatimModuleSyntax` … |
| `tsconfig.json` | Корневой проект одного прохода `tsc --noEmit`: покрывает src и test всех пакетов | 1 | `extends`, `include` |
| `vitest.config.ts` | Корневые опции Vitest, которых нет у записи проекта: `passWithNoTests` | 1 | `default (config)`, `test.passWithNoTests` |
| `vitest.workspace.ts` | Проекты Vitest: core, content, sim-cli, game | 1 | `default (массив проектов)` |
| `vitest.slow.config.ts` | Отдельный прогон медленных проверок (`test/**/*.slow.ts`), которым не место в `pnpm test` | 3 | `default (config)`, проект `core-slow` |
| `fixtures/layouts/static-bloodstream.json` | Замороженная неизменная расстановка критерия дня 3 (D211); читает только медленная проверка | 3 | `Layout` §17.5: `biome`, `towers[]`, `barriers[]`, `zones[]` |
| `packages/core/test/fixtures/evolution-line.ts` | Оснастка линии поколений: прогон, заморозка снимка D214, наборы сидов, медиана и парный эффект | 3 | `evolutionLine`, `freezeGeneration`, `checkFrozen`, `median`, `meanPaired` |
| `packages/core/test/evolution-property.slow.ts` | Две проверки критерия приёмки дня 3 (D211) | 3 | оба теста «Готово, когда» T-0.3.9 |
| `packages/content/data/genes.json` | Данные генов; в фазе 0 заполнены 8 генов прототипа, остальные помечены фазой | 2 | `gene:speed`, `gene:hp`, `gene:resist_kinetic`, `gene:resist_oxidative`, `gene:resist_enzymatic`, `gene:group_size` … |
| `packages/content/data/towers.json` | Данные башен; в фазе 0 четыре башни прототипа | 2 | `tower:macrophage`, `tower:neutrophil`, `tower:complement`, `tower:mast_cell` |
| `packages/content/schema/gene.schema.json` | Схема гена: min, max, default, параметры стоимости, requiresAny, phase | 2 | `$id=antigen://schema/gene.schema.json`, `min`, `max`, `default`, `cost`, `requiresAny` … |
| `packages/content/schema/tower.schema.json` | Схема башни: радиус, hitDamage и hitTicks, цена, ветки улучшений | 2 | `$id=antigen://schema/tower.schema.json`, `radius`, `hitDamage`, `hitTicks`, `cost`, `upgrades` |
| `packages/content/test/schema.test.ts` | Валидация всех JSON данных против своих схем через ajv | 2 | `тест «каждый файл data проходит свою схему»` |
| `packages/core/src/genome/genome.ts` | Геном Int32Array(22), индексы генов, диапазоны и дикий тип; на дне 2 заполнены 8 генов прототипа | 2 | `Genome`, `GENE`, `GENE_RANGE`, `GENE_INT`, `wildTypeGenome`, `genomeAt` |
| `packages/core/src/genome/phenotype.ts` | Геном в фенотип существа и целочисленная стоимость биомассы | 2 | `Phenotype`, `toPhenotype`, `creatureCost`, `genomeCost`, `sizeMul`, `flowFieldClass` … |
| `packages/core/src/sim/events.ts` | Журнал событий: запись из шести Int32 и перечень типов | 2 | `EventType`, `EVENT_STRIDE`, `pushEvent`, `EventsBuffer`, `detachEvents` (день 6), `returnEvents` (день 6) |
| `packages/core/src/sim/layout.ts` | Расстановка игрока и её элементы | 2 | `Layout`, `TowerInstance`, `BarrierInstance`, `ZoneInstance`, `Lvl`, `TargetPriority` |
| `packages/core/src/sim/simulate.ts` | Обёртка simulateWave над startWave и stepWave и тип результата волны | 2 | `simulateWave`, `WaveResult` |
| `packages/core/src/sim/state.ts` | SoA-состояние волны, выделение ёмкости, free-list слотов и startWave | 2 | `SimState`, `WaveState`, `startWave`, `CreatureColumn`, `TowerColumn` |
| `packages/core/src/sim/step.ts` | Один тик 50 мс в зафиксированном порядке шагов | 2 | `stepWave`, `waveOver` (день 6) |
| `packages/core/src/sim/telemetry.ts` | GroupTelemetry из 26 полей (D216) и её накопление по группам волны | 2 | `GroupTelemetry`, `emptyTelemetry`, `accumulate`, `collectTelemetry`, `sumTelemetry` |
| `packages/core/src/sim/towers.ts` | Башни: перевыбор цели раз в 5 тиков, приоритеты, конвейер урона и dpsEffective | 2 | `selectTarget`, `applyDamage`, `dpsEffective`, `priorityKey` |
| `packages/core/test/sim.test.ts` | Порядок тика, конвейер урона на проверочном примере, тай-брейки выбора цели | 2 | `тест «20 kinetic против стойкости 0.5 и оболочки 10 дают 1»`, `тест «спавн — шаг 0 тика»` |
| `packages/sim-cli/src/batch/bench.ts` | Команда bench: замер симуляций волны в секунду и мс на прогон | 2 | `bench`, `BenchResult`, `simsPerSec`, `msPerRun` |
| `packages/sim-cli/src/index.ts` | Точка входа CLI и диспетчер команд; в фазе 0 подключаются bench (д2), bots (д8), fuzz (д9), record и replay verify (д10) | 2 | `main`, `COMMANDS` |
| `packages/content/data/tuning.json` | Единственный файл параметров игры; значения калибруются на дне 8 | 3 | `biomass`, `economy`, `run`, `evolution`, `fitnessWeights`, `timers` … |
| `packages/content/schema/tuning.schema.json` | Схема единственного файла ручек настройки | 3 | `$id=antigen://schema/tuning.schema.json`, `biomass`, `economy`, `run`, `evolution`, `fitnessWeights` … |
| `packages/core/src/compose/biomass.ts` | Бюджет биомассы волны из настройки; полная таблица на 20 волн и боссы — T-1.4 | 3 | `biomass` |
| `packages/core/src/economy.ts` | Доход за волну §11.2: база по номеру волны, убийства суммой за волну с делителем сложности, бонус за нулевую утечку | 6 | `waveIncome` |
| `packages/core/src/compose/compose.ts` | Состав волны: обещания карт, выборка по нишам, добор диким типом, входы и задержки | 3 | `composeWave`, `WaveSpec`, `wildTypeWave`, `assignEntrances`, `assignDelays`, `buildChampion` |
| `packages/core/src/evolve/evaluate.ts` | Оценка популяции симуляцией на нескольких сидах и ступени бюджета; вызов isAnomaly подключается на дне 9 | 3 | `evaluate`, `evaluateIter`, `EvalBudget`, `homogeneousGroup`, `mixedDecoyGroup` |
| `packages/core/src/evolve/evolve.ts` | Шаг поколения: элита в слоты 0-15, три потомка на родителя, мутация в бюджете | 3 | `evolve` |
| `packages/core/src/evolve/fitness.ts` | Функция приспособленности: четыре слагаемых и два штрафа | 3 | `Fitness`, `scoreFitness` |
| `packages/core/src/evolve/kmeans.ts` | Ниши: k-means++ по 17 признакам фенотипа со стабильными id | 3 | `kmeans`, `assignNiches`, `nicheCount`, `mergeCentroids` |
| `packages/core/src/evolve/population.ts` | Популяция 64 генома с журналом происхождения и бюджет мутаций | 3 | `Population`, `MutationBudget`, `emptyPopulation`, `initialPopulation`, `copyGenome`, `UNEVALUATED` |
| `packages/core/src/evolve/select.ts` | Отбор mu+lambda 16+48 с квотами ниш и тай-брейком по меньшему слоту | 3 | `select` |
| `packages/core/src/genome/normalize.ts` | Нормализация мутации и полная нормализация генома; клампинг по потолку адаптации подключается на дне 8 | 3 | `normalizeMutation`, `normalizeGenome`, `ceiling` |
| `packages/core/src/genome/quantize.ts` | Два квантования фенотипа: для ниш и для визуала | 3 | `quantizeForNiche`, `quantizeForVisual` |
| `packages/core/test/evolution.test.ts` | Свойство эволюции — главный критерий дня 3 | 3 | `тест «Против статичной расстановки утечка растёт с ≤5 % до ≥30 % за 12 поколений»` |
| `packages/core/test/genome.test.ts` | Нормализация трогает только мутировавшие гены, ограничения канона соблюдены, стоимость целочисленна | 3 | `тест «потомок отличается не более чем budget.genes генами»`, `тест «сумма стойкостей не выше 1.6»` |
| `packages/content/i18n/en.json` | Английские строки с теми же ключами и плейсхолдерами | 4 | `те же ключи, что в ru.json` |
| `packages/content/i18n/ru.json` | Русские строки — источник истины: карты card.T_*, имена сущностей, ориентиры, ниши, типы урона, поведения | 4 | `card.T_*`, `tower.*`, `gene.*`, `niche.*`, `landmark.*`, `damage.*` … |
| `packages/content/test/i18n.test.ts` | Паритет ключей и плейсхолдеров ru и en | 4 | `тест «наборы ключей ru и en совпадают»` |
| `packages/content/test/__snapshots__/i18n.test.ts.snap` | Снапшот значений обоих словарей: состав плейсхолдеров не видит ни перестановки внутри строки, ни подмены единицы — снапшот видит | 4 | — |
| `packages/core/test/i18n.test.ts` | Сверка плейсхолдеров `card.T_*` с `TEMPLATE_PLACEHOLDERS`; живёт в `core`, потому что §17.1 запрещает зависимость `content → core` (`pnpm install` печатал «cyclic workspace dependencies») | 4 | `тест «плейсхолдеры card.T_* совпадают с таблицей §8.14»` |
| `packages/core/src/explain/attribution.ts` | Атрибуция по телеметрии: башня, маршрут, доля, ориентир, имя ниши и подсказки контрмер | 4 | `attribute`, `nicheName`, `nearestLandmark`, `counterHints` |
| `packages/core/src/explain/explain.ts` | Отбор трёх карт мутаций и их сборка | 4 | `explain`, `MutationCard`, `consolidation` |
| `packages/core/src/explain/templates.ts` | Идентификаторы 15 шаблонов T_*, правило выбора шаблона по гену и формулы плейсхолдеров | 4 | `TEMPLATE_IDS`, `pickTemplate`, `buildParams`, `seenBehaviors` |
| `packages/core/test/explain.test.ts` | Снапшоты карт: детерминированный набор template и params из одной и той же телеметрии | 4 | `тест «Карты детерминированы из телеметрии»`, `снапшоты MutationCard[]` |
| `packages/core/test/fixtures/explain-input.ts` | Фикстура входа карт: сид → воспроизводимые `population`, `fitness`, `elite`, расстановка и арсенал | 4 | `ExplainInput`, `buildExplainInput` |
| `packages/core/test/__snapshots__/explain.test.ts.snap` | Снапшот `MutationCard[]` — он и есть критерий приёмки дня; переснимается после калибровки T-0.8.7 | 4 | — |
| `CREDITS.md` | Лицензии ассетов: строка на файл с именем, источником, лицензией и автором; заводится первыми бинарными файлами репозитория — тремя `woff2` дня 5, звуки дня 11 дописывают свои строки | 5 | `по строке на файл ассета` |
| `apps/game/index.html` | Корневой документ: `#app` с grid-раскладкой §14.3, канвас поля и пять DOM-слоёв оверлея | 5 | `#app`, `#field`, `#hud`, `#panel`, `#screen`, `#modal`, `#toast` |
| `apps/game/package.json` | Манифест приложения: Vite, PixiJS 8, зависимости от core и content | 5 | `name=@antigen/game`, `scripts.dev`, `scripts.build`, `scripts.preview`, `dependencies` |
| `apps/game/src/i18n/index.ts` | Подстановка строк: t(key, params) с Intl-плюрализацией и без конкатенации | 5 | `t`, `setLocale`, `Locale` |
| `apps/game/src/main.ts` | Точка входа: загрузка контента, инициализация Pixi и стора, монтирование UI | 5 | `bootstrap` |
| `apps/game/src/render/app.ts` | Приложение PixiJS 8: контейнеры слоёв, масштаб канваса и resolution | 5 | `createRenderApp`, `RenderApp` |
| `apps/game/src/render/field.ts` | Отрисовка поля, башен и барьеров примитивами | 5 | `drawField`, `drawTowers` |
| `apps/game/src/render/palette.ts` | Загрузка палитры и типизированный доступ к ролям цвета | 5 | `Palette`, `loadPalette` |
| `apps/game/src/render/pathogen.ts` | Процедурная сборка спрайта патогена с кэшем GraphicsContext; LOD — фаза 1 | 5 | `PathogenView`, `CreatureViewState` (D254), `buildPathogenView` |
| `apps/game/src/render/playback.ts` | Воспроизведение потока events: позиции из MOVE, привязка к геному через SPAWN, линейная интерполяция с задержкой в один тик | 5 | `Playback`, `applyEvents`, `interpolate` |
| `apps/game/parity.html` | Вторая точка входа: страница сверки «кадр в кадр», только канвас поля и хук оснастки | 5 | — |
| `apps/game/src/e2e/parity.ts` | Хук `window.__antigen.parity.run`: поднимает представление, крутит волну лок-степом и отдаёт хэш, журнал и следы сцены | 5 | `AntigenHook`, `ParityRun`, `RunRenderTrace` (`peakViews`, `minCoreHp` — D280) |
| `apps/game/src/e2e/parity-case.ts` | Вход сверки: расстановка, состав волны и сид — одинаковые для Node и для браузера | 5 | `buildParityCase` |
| `apps/game/src/state/wave-loop.ts` | Лок-степ боевой волны в главном потоке: накопитель кадров, `stepWave`, `finishWave`; день 6 меняет транспорт, а не форму цикла | 5 | `WaveLoop`, `createWaveLoop`, `runWaveToEnd`, `JournalWatcher` (D280) |
| `apps/game/src/state/store.ts` | Плоский стор UI: пара `get` + `subscribe`, которую читает `useSyncExternalStore` (D249) | 5 | `createStore`, `Store` |
| `apps/game/src/ui/build-panel.tsx` | Компоненты React фазы строительства: магазин, призрак постройки, отказ «Путь перекрыт»; корень React заводит и снимает `mountBuildPanel` (D249) | 5 | `mountBuildPanel` |
| `apps/game/src/ui/layout.css` | CSS grid оверлея, z-индексы, pointer-events и переменные панели и масштаба UI | 5 | `#app`, `#hud`, `#panel`, `#screen`, `#modal`, `#toast` … |
| `apps/game/tsconfig.json` | Наследник tsconfig.base.json для приложения с DOM-библиотеками | 5 | `extends`, `compilerOptions.lib` |
| `apps/game/vite.config.ts` | Сборка приложения и подключение Worker как модуля | 5 | `default (config)` |
| `e2e/frame-parity.spec.ts` | Критерий дня 5 в WebKit: совпадение hashWaveEnd раннера и представления плюс побайтовое равенство потока events | 5 | `тест «Волна из раннера воспроизводится в представлении кадр в кадр (сравнение хэшей)»` |
| `packages/content/data/palette.json` | Палитра infographic: одиннадцать ролей D139 и объект производных тонов; вторая палитра bauhaus добавляется на дне 11 | 5 | `семь свотчей направления`, `kinetic`, `oxidative`, `enzymatic`, `signal`, `derived` |
| `packages/content/schema/palette.schema.json` | Схема палитры: фиксированный перечень ролей D139 и объект производных тонов (пункт 13 раздела «Требует решения до начала») | 5 | `$id=antigen://schema/palette.schema.json`, `семь свотчей направления`, `kinetic`, `oxidative`, `enzymatic`, `signal`, `derived` |
| `packages/core/src/sim/build-actions.ts` | Размеченное объединение действий строительства и их применение к расстановке с проверкой пути | 5 | `BuildAction`, `applyBuildAction` |
| `apps/game/src/state/run.ts` | Автомат состояний забега с флагом evolving и дедлайном эволюции | 6 | `RunState`, `RunMachine`, `transition` |
| `apps/game/src/ui/cards.tsx` | Панель mutation_preview: три карты из ядра, текст через t(); анимация появления — день 11 | 6 | `renderCards` |
| `apps/game/src/ui/hud.tsx` | Оверлей run_hud: волна, поколение, HP ядра и сид на экране; разметка компонентом, значения каждого тика — через `ref`, без перерисовки (D249) | 6 | `mountHud`, `renderHud` |
| `apps/game/src/ui/run-end.tsx` | Панель с кнопкой выгрузки реплея в конце забега; экраном итогов `run_summary` не является (D261) и заводится только когда кнопке есть что выгружать; на дне 11 получает «Скачать данные» | 10 | `mountRunEnd` |
| `apps/game/src/worker/client.ts` | Обёртка над Worker в главном потоке: меряет wallMs и msPerRun, держит дедлайн и возвращает буферы. Выбор ступени деградации — T-1.17, fallback срезами — свой файл `fallback.ts` (T-0.6.3) | 6 | `CoreClient`, `createClient`, `createWorkers`, `measureMsPerRun` |
| `apps/game/src/render/frame-stats.ts` | Счётчик кадров окна фоновой эволюции: `frames`, `worstMs` и кадры длиннее 1000/60 мс, только между `markEvolving(true)` и `markEvolving(false)` | 6 | `FrameStats`, `startFrameStats`, `markEvolving`, `FrameTicker`, `TickerHost` |
| `apps/game/src/render/fps-overlay.ts` | Экранный счётчик кадров по `?fps=1`: средний, худший кадр окна и число просадок. Инструмент разработчика, вайрфрейма §14.2 у него нет и ключей словаря он не заводит | 7 | `fpsRequested`, `mountFpsOverlay` |
| `apps/game/src/state/core-hp.ts` | Живое HP ядра во время волны: остаток из пятого поля записи `LEAK` журнала (D280) | 7 | `coreHpFromJournal` |
| `e2e/full-run.spec.ts` | Критерий дня 6 в WebKit: забег доигрывается до конечного состояния, и четыре независимых свидетельства того, что его вели Worker, эволюция и представление | 6 | `тест «Полный забег доигрывается до конечного состояния без вылетов»` |
| `fixtures/runs/bloodstream-run.json` | Действия игрока по волнам для спека полного забега: тестовая фикстура, а не правило игры; заменяется ботом `dense` в T-0.8.5 | 6 | — |
| `apps/game/src/worker/dispatch.ts` | Разбор сообщений §17.7 по обе стороны канала: конвейер поколения срезами или подряд, лок-степ волны, владение парой буферов журнала (D266) | 6 | `createDispatcher`, `attachDispatcher`, `GenerationRunner` |
| `apps/game/src/worker/fallback.ts` | Среда без Worker: тот же диспетчер срезами по 4 мс в главном потоке, и выбор реализации по наличию глобала | 6 | `createCoreClients`, `createFallbackClients`, `isWorkerAvailable` |
| `apps/game/src/worker/core.worker.ts` | Один скрипт Worker в двух экземплярах — evo и sim | 6 | `обработчик onmessage протокола` |
| `packages/core/src/worker-protocol/codec.ts` | Проводной формат плоских буферов `evolved`: упаковка и распаковка `fitnessValues` и телеметрии в порядке полей C6 (D216, D264) | 6 | `packFitness`, `unpackFitness`, `packTelemetry`, `unpackTelemetry` |
| `packages/core/src/worker-protocol/messages.ts` | Типы сообщений между главным потоком и Worker в обе стороны и правила transfer | 6 | `InitMsg`, `EvolveMsg`, `ProgressMsg`, `EvolvedMsg`, `StartWaveMsg`, `StepWaveMsg` … |
| `docs/playtests/playtest-1.md` | Заполненные бланки плейтеста №1 и список наблюдений | 7 | `три вопроса бланка`, `определение наблюдения`, `строка согласия`, `наблюдения по тестерам` |
| `packages/core/src/evolve/diversity.ts` | Энтропии кластерная и фенотипическая, мягкие меры давления на разнообразие, детектор вырождения и иммигранты | 8 | `entropy`, `phenoEntropy`, `softPressureActive`, `smallestNiche`, `replaceWorstWithImmigrants`, `degenerateArmed` |
| `packages/core/test/ceiling.test.ts` | Вторая половина критерия дня 8: клампинг суммы нормированных отклонений | 8 | `тест «сумма нормированных отклонений любого генома ≤ 1,75 на волне 5 и ≤ 4,0 на волне 20 (тест на 1 000 поколений)»` |
| `packages/sim-cli/src/bots/dense.ts` | Бот-строитель dense по шагам: покрытие маршрута врага, порядок перебора клеток, покупки, пока хватает АТФ (D333) | 8 | `denseBot` |
| `packages/sim-cli/src/bots/index.ts` | Команда bots: прогон забегов ботом от сида и сводка по волнам; spread и lazy — T-2.22 | 8 | `runBots`, `BotRunResult` |
| `packages/sim-cli/src/metrics/metrics.ts` | Метрики забега, считаемые ядром: кривая утечки, энтропии, время до убийства, fallback и аномалии | 8 | `leakPermille`, `entropyPerWave`, `ttkTicks`, `fallbackRate`, `anomalies` |
| `packages/content/data/waves-fallback.json` | Ряды авторских волн; в фазе 0 минимум — пресеты wild_type и runner | 9 | `ряды по волнам`, `groups`, `mutationPool`, `cardsFrom` |
| `packages/content/schema/fallback-wave.schema.json` | Схема ряда авторской волны | 9 | `$id=antigen://schema/fallback-wave.schema.json`, `wave`, `groups`, `mutationPool`, `cardsFrom` |
| `packages/core/src/compose/fallback.ts` | Волна из пресета waves-fallback.json при срабатывании триггера и карты из mutationPool | 9 | `fallbackWave`, `FALLBACK_TRIGGERS`, `shouldFallback` |
| `packages/core/src/sim/anomaly.ts` | Шесть детекторов вырожденных стратегий и журнал инцидентов; подключается в evaluate | 9 | `isAnomaly`, `AnomalyKind`, `recordAnomaly`, `AnomalyRecord` |
| `packages/core/test/anomaly.test.ts` | Обязательный кейс фаззинга и реакция на повтор аномалии | 9 | `тест «двойная стена + норный штамм + комплемент: осколки и споры не появляются внутри barrier»`, `тест «аномалия ×3 даёт волну из пресета»` |
| `packages/sim-cli/src/fuzz/fuzz.ts` | Команда fuzz: корпус из 50 тыс. сидов, шардирование и сбор инцидентов | 9 | `fuzz`, `buildCorpus` |
| `packages/sim-cli/src/fuzz/shard.worker.ts` | Шард фаззинга на worker_threads | 9 | `обработчик сообщений шарда` |
| `packages/sim-cli/src/report/fuzz-report.ts` | Отчёт фаззинга — список эксплойтов с сидом, расстановкой, геномом и детектором | 9 | `writeFuzzReport`, `FuzzRecord` |
| `apps/game/src/state/recorder.ts` | Запись забега: журнал действий с тиками и волнами плюс чекпоинт на границе build | 10 | `Recorder`, `recordAction`, `snapshotCheckpoint` |
| `apps/game/src/storage/replay-file.ts` | Сохранение и загрузка реплея файлом через Blob и ссылку на скачивание; IndexedDB — E2.7 | 10 | `downloadReplay`, `openReplayFile` |
| `apps/game/src/ui/lab.ts` | Минимальная лаборатория: поколения без игрока, пауза между поколениями по speed, номер волны растёт с поколением | 10 | `mountLab` |
| `fixtures/replays/v1-bloodstream-outbreak.json` | Первая эталонная фикстура реплея для регрессии хэшей | 10 | `version`, `seed`, `contentHash`, `checkpoints[].hash`, `fitnessValues` |
| `packages/core/src/replay/migrate.ts` | Цепочка миграций версий реплея; в фазе 0 только реестр и отказ от файла более новой версии | 10 | `MIGRATIONS`, `migrate`, `REPLAY_VERSION` |
| `packages/core/src/replay/replay.ts` | Формат реплея v1: журнал действий, чекпоинты и кодирование популяции в base64 | 10 | `ReplayFile`, `writeReplay`, `readReplay`, `encodePopulation`, `decodePopulation`, `verifyReplay` |
| `packages/core/src/rng/daily.ts` | Сид дня из даты UTC чистой функцией — сама дата приходит из приложения, потому что Date в ядре запрещён | 10 | `dailySeed` |
| `packages/core/test/replay.test.ts` | Критерий дня 10 по реплеям | 10 | `тест «Реплей совпадает по хэшу»` |
| `packages/sim-cli/src/batch/record.ts` | Команда record --golden: порождение эталонной фикстуры реплея; перезапись только с --bless | 10 | `recordGolden` |
| `packages/sim-cli/src/batch/verify.ts` | Команда replay verify: прогон файла на ядре и сверка хэшей чекпоинтов со ступенью из файла | 10 | `verifyReplayFile` |
| `apps/game/public/audio/sfx/` | Четыре звука фазы 0 в двух форматах; каждый файл получает строку в CREDITS.md | 11 | `sfx_ui_card_reveal`, `sfx_tower_place`, `sfx_shot_kinetic`, `sfx_creature_death_s` |
| `apps/game/src/audio/bus.ts` | Шина звука над Howler за интерфейсом AudioBus; в фазе 0 играет четыре звука по событиям | 11 | `AudioBus`, `createAudioBus`, `SfxId` |
| `apps/game/src/ui/feel.css` | Ощущения дня 11: отдача, анимация смерти, въезд карты — всё вне хэша | 11 | `класс отдачи`, `класс смерти`, `transition карты` |
| `marketing/` | Материалы фазы 0: трёхволновый GIF (день 11), четыре обязательных скриншота и 40-секундный ролик (день 13) | 11 | `трёхволновый GIF`, `скриншот «поле в бою»`, `скриншот «карты мутаций»`, `скриншот «индикатор поколения с сидом»`, `скриншот «панель строительства»`, `ролик 40 с` |
| `tools/capture/gif.sh` | Кадрирование записи экрана и сборка GIF и 40-секундного ролика через ffmpeg | 11 | `команда сборки GIF (день 11)`, `команда сборки ролика (день 13)` |
| `apps/game/src/state/telemetry.ts` | Сбор полей телеметрии забега и экспорт массива записей файлом по однострочному согласию | 12 | `TelemetryRecord`, `collectRunTelemetry`, `exportTelemetry`, `sessionId`, `runIndex`, `runsInSession` |
| `docs/playtests/playtest-2.md` | Ответы анкеты плейтеста №2, кодирование по рубрике и посчитанные две метрики | 12 | `открытый вопрос`, `рубрика из трёх признаков`, `доля заметивших адаптацию`, `доля начавших второй забег` |
| `docs/marketing/phase0-launch.md` | Что опубликовано на дне 13: ссылки на страницу itch и посты, UTM-метка ролика и снятые значения | 13 | `ссылки`, `UTM-метка`, `тексты трёх постов`, `отметка о заполнении Steamworks` |
| `docs/ANTIGEN_GO_NOGO.md` | Письменное решение go/no-go по таблице на восемь комбинаций и бэклог недель 3-8 | 14 | `три метрики со снятыми значениями`, `комбинация из таблицы`, `решение`, `бэклог` |

## Порядок работ

Восемьдесят восемь задач в порядке исполнения. Порядок исполним с чистого репозитория: первая задача выполняется там, где нет ничего, кроме `docs/`. Ни одна задача не зависит от того, что делается позже — проверено по всему графу из 40 межсуточных связей.

Граф — по дням. Сплошная стрелка означает, что работа одного дня опирается на код другого; пунктир — календарный порядок без зависимости по коду.

```mermaid
flowchart LR
  D1["д1 · ядро, поле, детерминизм"]
  D2["д2 · симуляция волны"]
  D3["д3 · эволюция"]
  D4["д4 · карты и i18n"]
  D5["д5 · представление"]
  D6["д6 · забег в Worker"]
  D7["д7 · плейтест №1"]
  D8["д8 · настройка и боты"]
  D9["д9 · фаззинг"]
  D10["д10 · реплеи и лаборатория"]
  D11["д11 · ощущения и запись"]
  D12["д12 · плейтест №2"]
  D13["д13 · публикация"]
  D14["д14 · go/no-go"]
  D1 --> D2
  D1 --> D3
  D1 --> D5
  D1 --> D6
  D1 --> D8
  D1 --> D9
  D1 --> D10
  D2 --> D3
  D2 --> D4
  D2 --> D5
  D2 --> D6
  D2 --> D8
  D2 --> D9
  D2 --> D10
  D2 --> D11
  D3 --> D4
  D3 --> D6
  D3 --> D8
  D3 --> D9
  D3 --> D10
  D4 --> D5
  D4 --> D6
  D4 --> D8
  D4 --> D10
  D5 --> D6
  D5 --> D8
  D5 --> D10
  D5 --> D11
  D6 --> D7
  D6 --> D10
  D6 --> D11
  D7 --> D14
  D8 --> D10
  D9 --> D10
  D9 --> D11
  D10 --> D11
  D11 --> D12
  D11 --> D13
  D12 --> D14
  D13 --> D14
  D7 -.-> D8
  D12 -.-> D13
```

### Линейная последовательность

| id | Задача | ч | Ядро | После |
|---|---|---:|:-:|---|
| T-0.1.1 | Монорепо, TypeScript strict, Vitest | 1 | — | — |
| T-0.1.2 | ESLint: режим детерминизма ядра | 1 | да | T-0.1.1 |
| T-0.1.3 | FNV-1a и hash64lite | 0,5 | да | T-0.1.2 |
| T-0.1.4 | sfc32 и именованные потоки | 1 | да | T-0.1.3 |
| T-0.1.5 | Сетка, биом bloodstream, canPlace | 1,5 | да | T-0.1.2 |
| T-0.1.6 | Flow-field, distBase, целочисленная куча | 1,5 | да | T-0.1.5 |
| T-0.1.7 | Проба на 1 000 шагов — критерий дня | 1 | да | T-0.1.3, T-0.1.4, T-0.1.6 |
| T-0.1.8 | CI и паритет хэша Node ↔ WebKit | 1 | — | T-0.1.7 |
| T-0.1.9 | Целочисленная математика ядра: округление и таблицы | 0,5 | да | T-0.1.2 |
| T-0.1.10 | Индекс контента: ContentIndex, loadContent, canonicalJson, contentHash | 1 | да | T-0.1.5, T-0.1.3 |
| T-0.2.1 | Контент прототипа: четыре башни и восемь генов | 1,5 | — | T-0.1.10, T-0.1.1 |
| T-0.2.2 | Геном, фенотип и квантование визуала | 1,75 | да | T-0.2.1, T-0.1.9 |
| T-0.2.3 | Состояние волны: колонки, слоты, журнал событий, телеметрия | 2 | да | T-0.2.2, T-0.1.5, T-0.1.6, T-0.1.4 |
| T-0.2.4 | Башни: выбор цели, конвейер урона, периодика, поле замедления и полная цена клетки | 2,5 | да | T-0.2.3 |
| T-0.2.5 | Тик волны: спавн, состояния, движение, смерти, утечка, хэш | 2,5 | да | T-0.2.4 |
| T-0.2.6 | simulateWave, WaveResult, хэш конца волны и эталонная расстановка | 1,75 | да | T-0.2.5 |
| T-0.2.7 | sim-cli bench и фикстура волны 30 существ × 60 с | 1,25 | — | T-0.2.6, T-0.1.8 |
| T-0.2.8 | Профиль горячего цикла до порога | 1 | да | T-0.2.7 |
| T-0.3.0 | Долги дней 1–2 под решения дня 3 | 1,25 | да | T-0.2.6 |
| T-0.3.1 | Ручки настройки: tuning.json и его схема | 1 | да | T-0.1.10, T-0.2 |
| T-0.3.2 | Нормализация генома и потолок адаптации | 1,5 | да | T-0.3.1, T-0.1.9, T-0.2 |
| T-0.3.3 | Популяция, оператор мутации, стартовая популяция | 1,25 | да | T-0.3.2, T-0.1 |
| T-0.3.4 | Приспособленность и оценка популяции | 1,5 | да | T-0.3.3, T-0.2 |
| T-0.3.5 | Ниши: признаки фенотипа, k-means++, стабильные id | 1,5 | да | T-0.3.3, T-0.2.2, T-0.2 |
| T-0.3.6 | Отбор μ+λ, шаг поколения, общий конвейер | 1,75 | да | T-0.3.4, T-0.3.5 |
| T-0.3.7 | Бюджет биомассы и состав волны | 1,5 | да | T-0.3.6, T-0.2.3, T-0.2 |
| T-0.3.9 | Тест свойства эволюции: первая половина критерия | 1,5 | да | T-0.3.7 |
| T-0.4.1 | Атрибуция, имя линии, ориентир, контрмеры | 1,5 | да | T-0.2.3, T-0.2, T-0.3.3, T-0.3.5 |
| T-0.4.2 | Оснастка: фикстура входа карт | 0,75 | да | T-0.4.1, T-0.2.6, T-0.3 |
| T-0.4.3 | Шаблоны T_* и плейсхолдеры | 1,5 | да | T-0.4.1 |
| T-0.4.4 | explain: три карты, закрепление, снапшоты | 1 | да | T-0.4.2, T-0.4.3 |
| T-0.4.5 | i18n RU/EN и тест паритета | 1 | — | T-0.4.3 |
| T-0.5.1 | Каркас apps/game: Vite, PixiJS 8, React, слои оверлея | 2,5 | — | T-0.1.1, T-0.1.10 |
| T-0.5.2 | Палитра infographic, поле, башни, барьеры | 1,75 | — | T-0.5.1, T-0.1.10, T-0.2.1 |
| T-0.5.3 | Спрайт патогена примитивами и кэш GraphicsContext | 1,5 | — | T-0.5.2, T-0.2.2 |
| T-0.5.4 | Воспроизведение events: Playback и линейная интерполяция | 1,5 | — | T-0.5.3, T-0.2.3, T-0.2.5 |
| T-0.5.5 | Лок-степ волны в главном потоке | 1,5 | да | T-0.5.4, T-0.2.5, T-0.2.6 |
| T-0.5.6 | BuildAction и проверка пути в ядре | 0,5 | да | T-0.1.6, T-0.1.10, T-0.2.1 |
| T-0.5.7 | Стор, подстановка строк и DOM-панель строительства | 2 | — | T-0.5.6, T-0.5.1, T-0.4 |
| T-0.5.8 | Оснастка «кадр в кадр»: страница сверки и e2e в WebKit | 1 | — | T-0.5.5, T-0.5.6, T-0.1.8, T-0.2.6 |
| T-0.6.1 | Протокол Worker и владение буферами журнала | 2 | да | T-0.2.3, T-0.3, T-0.4, T-0.5.4 |
| T-0.6.2 | Worker и его клиент: два экземпляра, замер, дедлайн | 2 | — | T-0.6.1, T-0.1.10, T-0.3.6, T-0.5.5 |
| T-0.6.3 | Fallback без Worker: срезы по 4 мс | 1,5 | да | T-0.6.2, T-0.3.4 |
| T-0.6.4 | Автомат забега: evolving, дедлайн, конец забега | 1 | — | T-0.6.2, T-0.6.3 |
| T-0.6.5 | HUD с сидом, три карты, минимальный report | 1 | — | T-0.6.4, T-0.4, T-0.5.7 |
| T-0.6.6 | Оснастка: счётчик кадров и e2e полного забега | 1,5 | — | T-0.6.5, T-0.1.8, T-0.5.8 |
| T-0.7.1 | Развернуть площадку плейтеста №1: сборка дня 6, доставка по D155, бланки §24.6, проба рекордера | 0,5 | — | T-0.6 |
| T-0.7.2 | Сессии с 3–5 тестерами по бланку §24.6 (D141): вступительная фраза, три вопроса, запись экрана | 2 | — | T-0.7.1 |
| T-0.7.3 | Свести наблюдения в один нумерованный список и проверить порог «≥10 наблюдений» | 1 | — | T-0.7.2 |
| T-0.7.4 | Выписать «моменты непонимания карт» отдельным списком и завести карточки бэклога | 0,5 | — | T-0.7.3 |
| T-0.8.1 | Сложность и ручки настройки | 0,75 | да | T-0.3.1, T-0.3.3, T-0.3.7 |
| T-0.8.2 | Потолок адаптации и клампинг суммы отклонений | 1,5 | да | T-0.3.2, T-0.3.6, T-0.8.1 |
| T-0.8.3 | Мягкие меры на разнообразие и иммигранты | 1,5 | да | T-0.3.6, T-0.1.9, T-0.8.1 |
| T-0.8.4 | Доход волны и headless-раннер забега (оснастка) | 1,75 | да | T-0.2.6, T-0.3.6, T-0.3.7, T-0.4.4, T-0.5.6, T-0.8.1 |
| T-0.8.5 | Бот-строитель dense | 1 | — | T-0.8.4 |
| T-0.8.6 | Метрики и команда sim-cli bots (оснастка) | 1 | — | T-0.8.3, T-0.8.5 |
| T-0.8.7 | Калибровка трёх сложностей | 1,25 | — | T-0.8.2, T-0.8.6 |
| T-0.9.1 | Детекторы аномалий | 2 | да | T-0.2.6, T-0.3.4 |
| T-0.9.2 | Корпус фаззинга, hashLayout и шарды на worker_threads | 1,75 | — | T-0.9.1, T-0.1.4, T-0.2.7, T-0.3.2 |
| T-0.9.3 | Отчёт фаззинга, прогон 50 тыс. и запрет ломающих генов | 0,75 | — | T-0.9.2 |
| T-0.9.4 | Fallback-волна из пресета по «аномалия ×3» | 1,5 | да | T-0.9.1, T-0.3.7, T-0.1.10 |
| T-0.10.1 | Формат реплея v1: типы, кодек популяции, миграции | 1,5 | да | T-0.1.10, T-0.3.4, T-0.5.6 |
| T-0.10.2 | Сид дня из даты UTC | 0,5 | да | T-0.1.3 |
| T-0.10.3 | sim-cli record --golden: эталонная фикстура (оснастка) | 1 | — | T-0.10.1, T-0.2.7, T-0.8.4, T-0.8.5 |
| T-0.10.4 | verifyReplay, replay verify и тест «Реплей совпадает по хэшу» | 2 | да | T-0.10.1, T-0.10.3, T-0.2, T-0.3, T-0.4, T-0.5.6, T-0.9 |
| T-0.10.5 | Рекордер забега и выгрузка реплея файлом | 1 | — | T-0.10.1, T-0.10.2, T-0.5.6, T-0.6.4 |
| T-0.10.6 | Лаборатория: поколения без игрока | 1,5 | — | T-0.3, T-0.6.1, T-0.6.2 |
| T-0.10.7 | Замер лаборатории: индикатор «поколений/мин» и критерий дня (оснастка) | 0,5 | — | T-0.10.6 |
| T-0.11.1 | Палитра: вторая раскраска bauhaus и переключение | 0,75 | — | T-0.5.2, T-0.2.1 |
| T-0.11.2 | Четыре звука фазы 0: файлы и CREDITS.md | 0,5 | — | — |
| T-0.11.3 | Шина звука и маршрут событий | 1,5 | — | T-0.11.2, T-0.5.4, T-0.5.7, T-0.6.5 |
| T-0.11.4 | Ощущения: отдача, смерть, въезд карты, счётчик поколений | 1,5 | — | T-0.5.3, T-0.5.4, T-0.6.5, T-0.9.4 |
| T-0.11.5 | Оснастка съёмки: gif.sh и материал прогона | 0,5 | — | T-0.10.5 |
| T-0.11.6 | Трёхволновый GIF | 1 | — | T-0.11.1, T-0.11.3, T-0.11.4, T-0.11.5, T-0.6.6, T-0.10.5 |
| T-0.11.7 | Телеметрия забега и кнопка «Скачать данные» | 1 | — | T-0.6.4, T-0.10.5 |
| T-0.12.1 | Проверить закрытую сборку itch и приём телеметрии: кнопка «Скачать данные» (D143), runIndex/runsInSession (D123) | 0,5 | — | T-0.11 |
| T-0.12.2 | Сессии с 5–8 тестерами: забег без подсказок и без просьбы играть второй раз, один открытый вопрос §24.6 | 2,5 | — | T-0.12.1 |
| T-0.12.3 | Закодировать ответы по рубрике §24.6 (D142) и посчитать долю описавших адаптацию | 1 | — | T-0.12.2 |
| T-0.12.4 | Свести JSON-экспорты и посчитать долю сессий со вторым переходом run_setup → build (§17.10, D123) | 0,5 | — | T-0.12.2 |
| T-0.12.5 | Записать обе метрики, разметку по тестерам и замечания; замечания — карточками в бэклог | 0,5 | — | T-0.12.3, T-0.12.4 |
| T-0.13.1 | Смонтировать 40-секундный ролик по раскадровке §24.6 (D145) и собрать GIF в пределах §20.2 | 1,5 | — | T-0.11 |
| T-0.13.2 | Опубликовать страницу itch по блокам §20.3 в редакции D144 (скриншоты) и D156 (без пункта офлайна) | 1,5 | — | T-0.13.1 |
| T-0.13.3 | Открыть Steam «coming soon» на готовом аккаунте Steamworks (D65), тексты §3, ответы формы §20.7 | 1 | — | T-0.13.2 |
| T-0.13.4 | Опубликовать три поста §24.6 (D153) по площадкам §20.5 со ссылкой с UTM (D154) и снять стартовые показания | 1 | — | T-0.13.1, T-0.13.2 |
| T-0.14.1 | Свести две решающие метрики из файла дня 12 и перепроверить округление и число участников | 1 | — | T-0.12.5 |
| T-0.14.2 | Зафиксировать третью метрику как наблюдение (D154) и назначить отдельную запись на неделе 5 (D124) | 0,5 | — | T-0.13.3, T-0.13.4 |
| T-0.14.3 | Принять решение по таблице §24.6 (D124) и оформить письменное решение — веха M0 | 1 | — | T-0.14.1, T-0.14.2 |
| T-0.14.4 | Собрать бэклог недель 3–8: задачи плана §3 карточками по правилам §11 плюс карточки дней 7 и 12 | 1,5 | — | T-0.14.3, T-0.7.4, T-0.12.5 |

## День 1 — Ядро: репозиторий, поле, детерминизм (T-0.1, 6 ч)

> **Часы дня не сошлись с планом: 10,0 ч разбиения против 6 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


Единственный день фазы 0, который начинается на пустом репозитории: кроме `docs/` в нём нет ничего, поэтому первая половина дня — раскладка воркспейса и режим детерминизма ядра, а вторая — шесть кирпичей, на которых стоят остальные тринадцать дней: хэш, ГСЧ, целочисленная математика, сетка с биомом, flow-field и индекс контента. Критерий дня измеряется пробой на 1 000 шагов; существ ещё нет, поэтому проба покрывает только тик и состояние ГСЧ, и настоящая проверка переигрывается на дне 2 — ANTIGEN_READINESS.md §4 предупреждает об этом дословно. Сумма карточек дня — 10 ч против 6 ч плана: две последние задачи (T-0.1.9 и T-0.1.10) заведены сверкой стыков, потому что на их результат ссылались как на готовый дни 2, 3, 4, 5, 6, 8 и 10. Расхождение с планом разбирается в разделе «Сверка часов» общей части и сокращением объёма не закрывается.

### T-0.1.1 · Монорепо, TypeScript strict, Vitest
**Ядро:** нет (корневая конфигурация; режим детерминизма включает T-0.1.2) · **ч:** 1 · **После:** — · **Открывает:** T-0.1.2 … T-0.1.10, T-0.2.1, T-0.5.1

Что и зачем. Появляется воркспейс из трёх пакетов и запускаемые `pnpm typecheck` и `pnpm test`: без них ни один критерий фазы 0 нечем измерить, а границы пакетов из GDD §17.1 перестают быть декларацией.

Спецификация. GDD §17.1 — дерево репозитория и корневые файлы названы дословно, правило «core не импортирует ничего, кроме собственных модулей»; C13 — тот же список плюс «TypeScript strict»; ANTIGEN_READINESS.md §6 п.1 — требование закрепить версии (`.nvmrc`, `packageManager`, коммит lock-файла); таблица «Умолчания по инструментам» общей части — конкретные версии Node, pnpm, TypeScript, Vitest, Prettier и состав `devDependencies`, без которых `pnpm install && pnpm typecheck` не проходит.

В репозитории появится. `package.json` (скрипты `typecheck` и `test`; `lint` и `lint:rules` заводит T-0.1.2, `sim-cli` — T-0.2.7), `pnpm-workspace.yaml`, `tsconfig.base.json`, корневой `tsconfig.json`, `.prettierrc`, `.nvmrc`, дополнение существующего `.gitignore`, `vitest.workspace.ts`, `vitest.config.ts`, `packages/core/{package.json,tsconfig.json,src/index.ts}`, `packages/content/{package.json,tsconfig.json}`, `packages/sim-cli/{package.json,tsconfig.json}`, `packages/core/test/smoke.test.ts`.

Контракт. Имена пакетов `@antigen/core`, `@antigen/content`, `@antigen/sim-cli`, все `"type": "module"`; `packages/core/package.json` — пустой `dependencies`; `packages/core/tsconfig.json` — без `"lib": ["DOM"]`; связывание пакетов — через `paths` в `tsconfig.base.json` (таблица «Умолчания по инструментам»), `typecheck` — один проход `tsc --noEmit` по корневому проекту (реализация скрипта выбрана мной, лишь бы она покрывала все три пакета); `packages/core/src/index.ts` — единственная публичная бочка, каждая следующая задача дописывает в неё реэкспорт; проекты Vitest — `core`, `content`, `sim-cli` (проект `game` заводит T-0.5.1), и `passWithNoTests: true` ставится в корневом `vitest.config.ts`, а не в записи проекта: на закреплённом vitest@3.0.5 `passWithNoTests` входит в `NonProjectOptions` и внутри `ProjectConfig` роняет `tsc` (TS2353), а код возврата решается один раз по всему воркспейсу. Без этого флага падает не общий `pnpm test` (он на пустых `content` и `sim-cli` даёт 0), а прогон, суженный до пустого проекта: `vitest run --project content` возвращает 1.

Готово, когда. `pnpm install && pnpm typecheck` без ошибок и `pnpm vitest run packages/core/test/smoke.test.ts -t "воркспейс собирается"` зелёный; там же тест читает `packages/core/package.json` и `packages/core/tsconfig.json` и падает при непустом `dependencies` или при `lib: ["DOM"]` — иначе оба пункта контракта всплывут только на дне 5, когда ядро уедет в Worker.

Не входит. `apps/game` и проект Vitest `game` — T-0.5.1. `packages/sim-cli/src`, поле `bin` и скрипт `sim-cli` — T-0.2.7. `eslint.config.js` и скрипты `lint`, `lint:rules` — T-0.1.2. CI — T-0.1.8. `ContentIndex` и `loadContent` — T-0.1.10.

Грабли. `.gitignore` в репозитории уже есть — его надо дополнять, а не создавать: перезапись снесёт правила для `docs/art/mockups` и `docs/canon/_build/mermaid`. Пустой `dependencies` у ядра и отсутствие DOM-библиотек — не гигиена, а требование §17.1: один и тот же код исполняется в браузере, в Worker и в Node.

### T-0.1.2 · ESLint: режим детерминизма ядра
**Ядро:** да (правило действует на `packages/core/**`) · **ч:** 1 · **После:** T-0.1.1 · **Открывает:** T-0.1.3, T-0.1.4, T-0.1.5, T-0.1.9, все задачи ядра дней 2–11

Что и зачем. Плоский конфиг ESLint с отдельным блоком для ядра: запреты §17.2 должны ловиться на `pnpm lint`, а не на ревью, потому что каждая запрещённая функция — это расхождение хэша между движками.

Спецификация. GDD §17.2 — перечень запрещённого в ядре (`Math.sin/cos/tan/exp/pow/sqrt/log/random`, `Date`, `performance`, обход `Map`/`Set` без сортировки) и оговорка «без `eslint-disable`»; §17.1 — конфиг в корне (там он назван `.eslintrc`); C13 — то же правило `no-restricted-properties` для `packages/core`; таблица «Умолчания по инструментам» — плоский `eslint.config.js` вместо `.eslintrc` и точный состав трёх списков.

В репозитории появится. `eslint.config.js`, `tools/lint-fixtures/core-forbidden.ts`, скрипты `lint` и `lint:rules` в корневом `package.json`.

Контракт. Блок для `packages/core/**`: `no-restricted-properties`, `no-restricted-globals`, `no-restricted-imports` (`pixi.js`, `howler`, `node:*`), `linterOptions.noInlineConfig: true`. Файл-фикстура исключён из основного `lint` и линтуется только скриптом `lint:rules`. Блок покрывает и `packages/core/test/**`: запрещённая функция в тесте ядра так же ломает паритет, как и в исходнике, поэтому эталонные значения в тестах выписываются числами, а не считаются `Math.*`.

Готово, когда. `pnpm lint` зелёный на всём репозитории; `pnpm lint:rules` печатает ошибку на каждую строку файла-фикстуры и завершается ненулевым кодом.

Не входит. Аудит правила на обход через переменную и собственный плагин `antigen/no-float-math` — T-1.1 (по таблице «Умолчания по инструментам»). Таблицы, заменяющие `Math.pow` и `Math.log`, — T-0.1.9.

Грабли. `no-restricted-properties` не ловит обращение через переменную (`const m = Math; m.random()`) — таблица «Умолчания по инструментам» прямо называет это причиной будущей замены на собственный плагин. Фикстура фиксирует текущий охват, а не доказывает полноту.

### T-0.1.3 · FNV-1a и hash64lite
**Ядро:** да · **ч:** 0,5 · **После:** T-0.1.2 · **Открывает:** T-0.1.4, T-0.1.7, T-0.1.10 (`contentHash`), T-0.2.5 (`hashState`, `hashWaveEnd`), T-0.9.2 (`hashLayout`), T-0.10 (чекпоинты)

Что и зачем. Хэш нужен раньше ГСЧ, потому что `stream()` сидируется через FNV-1a; он же — измерительный прибор критерия дня.

Спецификация. GDD §17.4 — код `fnv1a32Str` и `fnv1a32Words`, константы `FNV_OFFSET`, `FNV_PRIME`, `FNV_OFFSET_B` даны дословно, и правило «64-lite — два прохода с разными offset basis, 16 hex»; D107 — почему хэшей два и что `hashWaveEnd` шире потикового; C13 — «хэш по конкатенации типизированных массивов».

В репозитории появится. `packages/core/src/hash/fnv.ts`, `packages/core/test/hash.test.ts`, реэкспорт в `packages/core/src/index.ts`.

Контракт. `fnv1a32Str(s: string, h?: number): number`, `fnv1a32Words(a: Int32Array, h?: number): number` — оба возвращают u32; `hash64lite(a: Int32Array): string` — 16 hex, два прохода с `FNV_OFFSET` и `FNV_OFFSET_B`. Арность `hash64lite` над `Int32Array` выбрана мной: §17.4 определяет её через `hashState`, а `SimState` появляется только на дне 2, который и добавит `hashState`/`hashWaveEnd` поверх этой же пары basis.

Готово, когда. `pnpm vitest run packages/core/test/hash.test.ts` зелёный: `hash64lite` от одного массива устойчив между вызовами и меняется при изменении любого одного слова.

Не входит. `hashState` и `hashWaveEnd` — T-0.2.5 (нет `SimState`), тип и имя поля фиксирует T-0.2.6. `contentHash` и `canonicalJson` — T-0.1.10. `hashLayout` — T-0.9.2.

Грабли. `fnv1a32Words` намеренно идёт по 32-битным словам, а не по байтам: §17.4 объясняет это независимостью от порядка байтов. Побайтовый вариант даст другое значение и развалит сверку Node ↔ WebKit из T-0.1.8.

### T-0.1.4 · sfc32 и именованные потоки
**Ядро:** да · **ч:** 1 · **После:** T-0.1.3 · **Открывает:** T-0.1.7, T-0.2.3 (`rng.sim`), T-0.3 (`rng.evo`, `rng.compose`), T-0.9.2 (корпус фаззинга), T-0.10 (`rng.daily`)

Что и зачем. Единственный источник случайности ядра и деривация потоков: от числа и порядка обращений к потоку зависит вся последующая последовательность, поэтому помощники фиксируются здесь, а не по месту вызова.

Спецификация. GDD §17.3 — класс `Sfc32` дан кодом дословно (состояние `Int32Array(4)`, 12 тиков прогрева, `int`, `permille`, `chance`), `stream(master, name, ...idx)` через `splitmix32(FNV-1a)` с тремя константами, таблица пяти потоков и их сидов; D79 — контракт розыгрышей помощников; §17.2 — состояние ГСЧ входит в снимок и хэш.

В репозитории появится. `packages/core/src/rng/sfc32.ts` (`Rng`, `Sfc32`, `splitmix32`, `stream`), `packages/core/src/rng/helpers.ts` (`signedPermille`, `pickDistinct`), `packages/core/test/rng.test.ts`.

Контракт. `stream(master: number, name: string, ...idx: number[]): Sfc32`; имена потоков — строки `"sim"`, `"evo"`, `"compose"` из таблицы §17.3; поле `Sfc32.s` публично, потому что его хэширует `hashState`; `signedPermille(rng)` — ровно один `int(2001) − 1000`; `pickDistinct(rng, k, unlocked)` — частичный Фишер–Йетс по копии `unlocked`, ровно `k` вызовов `int()`.

Готово, когда. `pnpm vitest run packages/core/test/rng.test.ts -t "поток от одного сида повторяется"` и `-t "pickDistinct делает ровно k вызовов int"` зелёные.

Не входит. `weightedPick` — T-0.3.5: она дописывается в тот же `packages/core/src/rng/helpers.ts`, а её первый пользователь — розыгрыш k-means++. `rng.present` — T-0.5, живёт в `apps/game/src/render` и ядром не импортируется. `dailySeed` — T-0.10.

Грабли. 12 тиков прогрева — часть конструктора; пропустить их значит получить другую последовательность при том же сиде. Число и порядок вызовов `int()` в помощниках — часть контракта D79: «эквивалентная» переделка помощника расходит популяцию со второго поколения.

### T-0.1.5 · Сетка, биом `bloodstream`, `canPlace`
**Ядро:** да · **ч:** 1,5 · **После:** T-0.1.2 · **Открывает:** T-0.1.6, T-0.1.10, T-0.2.3 (существа и башни), T-0.5.2 (отрисовка поля), T-0.5.6 (`applyBuildAction`)

Что и зачем. Появляются типы клеток, загрузка биома из JSON в `BiomeData` и правило «нельзя перекрыть путь» — то, на чём стоит и flow-field, и вся фаза строительства.

Спецификация. C3 и GDD §5.1 — семь `CellType` и базовые цены; C6 — объявление `BiomeData` дословно (`cells`, `routeTag`, `spawns`, `core`, `waveCapTicks`, `lockedGenes`, `landmarks`); GDD §24.3 — `biome.schema.json` и пример `data/biomes/bloodstream.json` даны дословно; §5.2 — `canPlace` кодом, `walkable`, `DIRS8`, запрет срезания углов; §5.4 — карта и ориентиры `bloodstream`.

В репозитории появится. `packages/content/schema/biome.schema.json`, `packages/content/data/biomes.json` (объект по ключу `biome:bloodstream`; запись — пример §24.3 дословно), `packages/core/src/grid/grid.ts`, `packages/core/src/content/biome.ts`, `packages/core/src/grid/can-place.ts`, `packages/core/test/grid.test.ts`.

Контракт. `CellType` — числовые коды в порядке таблицы C3; `loadBiome(json): BiomeData` — строки карты в `cells: Uint8Array`, `routeTagRules` в `routeTag`, список `lockedGenes` в `Uint8Array(22)`; `Grid { width, height, cells (рабочая копия), routeTag, spawns: { x, y, index }[], coreIndices }` и `makeGrid(biome): Grid`; `walkable`, `coreCells`, `shift`, `neighbor`, `cutsCorner`, `DIRS8`, `DIR_VECTORS`, `OPPOSITE` — индексы 0–3 ортогональные, 4–7 диагональные (этого требует ветка `o < 4` в коде §5.3); `canPlace(grid, i): boolean` — дословно §5.2.

Готово, когда. `pnpm vitest run packages/core/test/grid.test.ts -t "постройка, разрывающая путь от входа, отклонена"` зелёный; там же тест загрузки проверяет, что оба входа и блок ядра 2×2 стоят на клетках, названных в §24.3.

Не входит. `ContentIndex` и `loadContent`, которые соберут `loadBiome` в индекс, — T-0.1.10. Наложение `Layout` на `cells` (клетки `tower` и `barrier`) — T-0.2.3. Валидация данных против схемы через ajv — T-0.2.1, `packages/content/test/schema.test.ts`. Биомы `lymph_node` и `mucosa` — фаза 2 (E2.3).

Грабли. §5.2 читает у входа поле `s.index`, а C6 хранит вход как `{ x, y }`: индекс считает загрузчик, и перепутанные `x` и `y` в `y * width + x` — самая дешёвая ошибка дня. Её ловит именно тест загрузки, а не `canPlace`.

### T-0.1.6 · Flow-field, `distBase`, целочисленная куча
**Ядро:** да · **ч:** 1,5 · **После:** T-0.1.5 · **Открывает:** T-0.2.3 (движение D74, приоритет `first` D77), T-0.2.4 (слагаемые `cost_k`), T-0.5.6 (призрак постройки)

Что и зачем. Дейкстра с целыми ценами даёт поле направлений, по которому на дне 2 поедут существа, и базовое поле расстояния `distBase`, на котором держатся приоритет `first` и метрика прогресса.

Спецификация. GDD §5.3 и C3 — `buildFlowField` дан кодом дословно, формула `cost_k` из пяти слагаемых, диагональ ×1448/1024, правило «во время волны поле не меняется»; D77 — `distBase`: одно поле на биом, цены только `base(cell)`; D102 — клетка с `dir = −1` означает «стоит на месте»; §5.2 — `cutsCorner`.

В репозитории появится. `packages/core/src/flowfield/heap.ts`, `packages/core/src/flowfield/flowfield.ts`, `packages/core/test/flowfield.test.ts`.

Контракт. `IntMinHeap` с ключом `(dist, index)`, при равной цене — меньший `index`; `FlowField { dist: Int32Array; dir: Int8Array }`; `buildFlowField(grid: Grid, k: ClassParams, out: FlowField): void` — дословно §5.3, недостижимая клетка получает `INF` и `dir = −1`; `costK(grid, cell, k): number` — на дне 1 возвращает только `base(cell)`, до полной формулы её доводит T-0.2.4 одной правкой этого же файла; `passableFor(grid, cell, k)` — `barrier` проходим только при `burrow > 0`; `buildDistBase(biome: BiomeData): Int32Array` — считается один раз при загрузке биома и башен не видит (D77). Тип `ClassParams` §5.3 называет, но не объявляет: поля читаются с формулы `cost_k` — `burrowPermille`, `resistSignalPermille`, `towerFearPermille`, `pathPreferencePermille` (имена выбраны мной).

Готово, когда. `pnpm vitest run packages/core/test/flowfield.test.ts -t "диагональ дороже прямой"` зелёный; там же «перекрытая перемычка делает клетки недостижимыми» проверяет `dir = −1`.

Не входит. Все слагаемые `cost_k` кроме `edema_penalty` и функция `expectedDamage` — T-0.2.4 (нужны башни и `dpsEffective`, а прототипный ген `path_preference` появляется вместе с `genes.json` того же дня 2); `edema_penalty` — после EA (D24). Перезапекание поля на старт волны по классу генома — T-0.2.3 (`startWave`).

Грабли. Очередь при равных ценах обязана разрешать ничью по меньшему индексу клетки (§5.3): без этого два прогона дают разные поля и разный хэш. И ещё: §5.3 объявляет `dir` как `Int8Array`, а §17.5 хранит поля волны в `Int32Array` — упаковка в `SimState.flow` остаётся за T-0.2.3, здесь работает форма из §5.3.

### T-0.1.7 · Проба на 1 000 шагов — критерий дня
**Ядро:** да · **ч:** 1 · **После:** T-0.1.3, T-0.1.4, T-0.1.6 · **Открывает:** T-0.1.8, T-0.2.6 (переигровка критерия с существами), T-0.10 (сверка чекпоинтов)

Что и зачем. Носитель критерия приёмки дня: то, что шагает 1 000 раз, когда существ ещё нет. Проба временная и намеренно узкая — день 2 заменяет её на `simulateWave` и `hashWaveEnd`.

Спецификация. ANTIGEN_PLAN.md §2, строка T-0.1 — критерий приёмки дословно; GDD §17.2 — шаг 50 мс и «хэш» шестым шагом тика; §17.4 — что входит в хэш, и D107 — почему сравнение прогонов ведётся по `hashWaveEnd`, которого на дне 1 ещё нет; ANTIGEN_READINESS.md §4, строка дня 1 — прямое предупреждение, что без существ хэш покрывает только тик и состояние ГСЧ.

В репозитории появится. `packages/core/src/sim/probe.ts` (`runDeterminismProbe`), `packages/core/test/determinism.test.ts`.

Контракт. `runDeterminismProbe(biome: BiomeData, seed: number, ticks: number): string` — заводит поток `stream(seed, "sim", ...)`, на каждом тике увеличивает счётчик тика, делает одну выборку `permille()` и досчитывает хэш от `Int32Array.of(tick)` и `rng.s`; возвращает `hash64lite`. Состав пробы выбран мной как оснастка и в контракт игры не входит.

Готово, когда. `pnpm vitest run packages/core/test/determinism.test.ts -t "Два прогона с одним сидом дают одинаковый хэш на 1 000 шагов"` и `-t "смена сида меняет хэш"` зелёные.

Не входит. Прогон на 2 400 тиках с существами и `hashWaveEnd` — T-0.2.6 (тот же файл теста дополняется, а не переписывается). Чекпоинты и регрессия золотых фикстур — день 10.

Грабли. ANTIGEN_READINESS.md §4 говорит прямо: на дне 1 этот критерий пройдёт, ничего не доказав. Тест не удалять при переигровке на дне 2, а расширять — иначе исчезнет единственная проверка, которая ловит расхождение самого ГСЧ.

### T-0.1.8 · CI и паритет хэша Node ↔ WebKit
**Ядро:** нет (оснастка вокруг ядра) · **ч:** 1 · **После:** T-0.1.7 · **Открывает:** T-0.2.7 (job `bench`), T-0.5.8 (`e2e/frame-parity.spec.ts`), любой PR фазы 0

Что и зачем. Три задания CI и первый браузерный тест: GDD §17.9 относит сверку `hash64lite` между Node и WebKit именно к дню 1 — это ответ на риск R11, и позже её негде поставить дешевле.

Спецификация. GDD §17.9, строка «Детерминизм», фаза 0 (день 1) — «Node (V8) и WebKit (Playwright) дают одинаковый `hash64lite`»; C15/§22.2 R11 — тот же риск и место его проверки; ANTIGEN_READINESS.md §6 п.2 — воркфлоу, платформа и установка WebKit нужны до дня 1; таблица «Умолчания по инструментам» — GitHub Actions, `ubuntu-latest`, единственный проект `webkit`.

В репозитории появится. `.github/workflows/ci.yml`, `playwright.config.ts`, `e2e/hash-webkit.spec.ts`.

Контракт. Задания `lint`, `typecheck`, `test` на скриптах из T-0.1.1 и T-0.1.2; задание `e2e` ставит браузер шагом `npx playwright install --with-deps webkit`; `playwright.config.ts` — единственный проект `webkit`, `testDir: e2e`; spec грузит собранное ядро в браузере и сверяет `hash64lite` пробы с эталоном, посчитанным в Node на том же сиде в том же прогоне.

Готово, когда. `pnpm exec playwright test e2e/hash-webkit.spec.ts` зелёный локально и то же задание зелёное в CI на push в `main`.

Не входит. Задание `bench` с относительным порогом — T-0.2.7. `size-limit` — фаза 2. Золотые фикстуры и `--bless` — T-0.10.

Грабли. Chromium заменой не годится: там тот же V8, что и в Node, и проверка ничего не показывает — таблица «Умолчания по инструментам» говорит это прямо. Эталон считается в том же прогоне и не коммитится: первый золотой файл появляется только на дне 10. Строки «Playwright с WebKit» и «CI: платформа и матрица прогонов» таблицы внешних зависимостей нужны именно к этому дню: их потребитель — эта задача, а не день 5.

### T-0.1.9 · Целочисленная математика ядра: округление и таблицы
**Ядро:** да · **ч:** 0,5 · **После:** T-0.1.2 · **Открывает:** T-0.2.2, T-0.3.2, T-0.4.3, T-0.8.2, T-0.8.3

Что и зачем. Четыре карточки ссылаются на `roundHalfUp` и на таблицы как на «заведённые T-0.1», а создателя у них не было. §17.2 запрещает ядру `Math.pow` и `Math.log` и прямо называет обе таблицы их заменой — значит таблицы обязаны появиться раньше первого пользователя, иначе каждый день заведёт свою.

Спецификация. D80 и D81 — единственная функция округления и её поведение на половине, дословно; GDD §17.2 — запрет трансцендентных функций, таблицы как их замена и целочисленный корень; §7.6 — ряд `sizeMul` дан в документе значениями.

В репозитории появится. `packages/core/src/math/int.ts` (`roundHalfUp`, `isqrt`, `LOG2_PERMILLE`, `SIZE_MUL_PERMILLE`), `packages/core/test/int.test.ts`, реэкспорт в `packages/core/src/index.ts`.

Контракт. `roundHalfUp(xMilli: number): number` — дословно D80 и D81; `isqrt(n: number): number` — Ньютон в целых (§17.2); `LOG2_PERMILLE` — таблица 64 значений для энтропии (§17.2); `SIZE_MUL_PERMILLE` — таблица 14 значений §7.6, ряд переносится дословно. Оба ряда лежат готовыми и в рантайме не вычисляются. Размещение таблиц в ядре — раскладка кода (выбрано мной): §17.2 прямо называет обе таблицы заменой запрещённых `Math.pow` и `Math.log`, §7.6 «вычислена в контенте, в ядре — только чтение» читается как «значения посчитаны заранее, ядро их не вычисляет»; прецедент — `DIR_VECTORS` из T-0.1.5, которые тоже лежат в ядре. Второй функции округления в фазе 0 не появляется ни в одном пакете.

Готово, когда. `pnpm vitest run packages/core/test/int.test.ts` зелёный: `roundHalfUp` на ровной половине даёт значение, названное D81, в обе стороны знака; `isqrt` совпадает с эталонными парами, выписанными в теле теста (`Math.sqrt` запрещён и в тестах ядра); длины `LOG2_PERMILLE` и `SIZE_MUL_PERMILLE` равны длинам рядов §17.2 и §7.6.

Не входит. `entropyPermille` и `phenoEntropyPermille`, которым нужна `LOG2_PERMILLE`, — T-0.8.3. `ceiling` и `deviationSumPermille` — T-0.3.2. Применение `SIZE_MUL_PERMILLE` в `derivePhenotype` — T-0.2.2. Плагин, ловящий обход запрета через переменную, — T-1.1.

Грабли. Таблица здесь — не оптимизация, а условие детерминизма: `Math.log` и `Math.pow` дают разный последний бит в V8 и JavaScriptCore, и ломается на этом именно паритет T-0.1.8. Таблица, посчитанная на старте через ту же запрещённую функцию, пройдёт все тесты дня и уронит паритет.

### T-0.1.10 · Индекс контента: `ContentIndex`, `loadContent`, `canonicalJson`, `contentHash`
**Ядро:** да · **ч:** 1 · **После:** T-0.1.5, T-0.1.3 (`fnv1a32Str` для `contentHash`) · **Открывает:** T-0.2.1, T-0.3.1, T-0.5.1, T-0.6.2, T-0.10.1

Что и зачем. `ContentIndex` — вход почти каждой функции ядра, а `contentHash` — то, чем реплей и чекпоинт узнают, что контент сменился. На них стоят тринадцать карточек фазы 0, включая `init(content, contentHash)` дня 6, а файла до этой задачи не создавал никто.

Спецификация. GDD §17.1 — `packages/core/src/content/index.ts` в дереве репозитория, правило «ядро не импортирует ничего», канонизация JSON с сортировкой ключей и `contentHash` в 8 hex; §17.4 — `fnv1a32Str` как основа; §24.3 — состав файлов `data/`, которые индекс собирает; §18.5 — «ядро чисел не содержит», поэтому всё, что читается из JSON, обязано жить в индексе.

В репозитории появится. `packages/core/src/content/index.ts` (`ContentIndex` с полем `contentHash`, `RawContentFiles`, `loadContent`, `canonicalJson`), `packages/core/test/content.test.ts`, реэкспорт в `packages/core/src/index.ts`.

Контракт. `interface ContentIndex` — на дне 1 в нём только ветка `biomes`, собранная `loadBiome` из T-0.1.5; ветки `towers` и `genes` дописывает T-0.2.1, `tuning` — T-0.3.1, палитры среди них нет: `palette.json` живёт своим загрузчиком представления и в `ContentIndex` не входит (иначе сдвинется `contentHash`, D159), fallback-волны — T-0.9.4, и ни одна из них файла заново не создаёт. `loadContent(files: RawContentFiles): ContentIndex` — чистая функция от уже прочитанных JSON: ввода-вывода в ядре нет, файлы читает `apps/game` через `fetch`, а `sim-cli` через `fs` (раскладка кода, выбрано мной, следует §17.1 «ядро не импортирует ничего»). `canonicalJson(v: unknown): string` — ключи отсортированы на всех уровнях, без пробелов (§17.1). `contentHash` — **поле** `ContentIndex`, как объявляет C13, а не отдельная функция: `loadContent` заполняет его `fnv1a32Str` по `canonicalJson` **прочитанных файлов**, 8 hex (§17.1, C13 — «FNV по канонизированному JSON контента»). Считать по собранному индексу нельзя: загрузчики переносят в него не всё — `unlock` объявлен обязательным полем схемы биома, но в `BiomeData` не попадает, и такая правка хэш бы не сдвинула (D159).

Готово, когда. `pnpm vitest run packages/core/test/content.test.ts` зелёный: `canonicalJson` даёт одну и ту же строку для двух объектов, различающихся только порядком ключей; `contentHash` от одного индекса устойчив между вызовами, меняется при изменении любого значения биома и имеет ширину, названную §17.1.

Не входит. Ветки `towers` и `genes` — T-0.2.1, `tuning` — T-0.3.1, палитра — T-0.5.2, fallback-волны — T-0.9.4. Чтение файлов с диска и по сети — `sim-cli` (T-0.2.7) и `apps/game` (T-0.5.1). Пометка старых реплеев несовместимыми при смене `contentHash` — T-1.2.

Грабли. Индекс не читает файлы сам — это единственный способ удержать §17.1: функция, которая внутри зовёт `fs`, ломает и Worker дня 6, и браузерную сборку дня 5. Канонизация обязана сортировать ключи на всех уровнях вложенности: `contentHash`, посчитанный по `JSON.stringify` как есть, разъедется между машинами и обесценит проверку `contentMismatch` дня 10.

## День 2 — Сущности, башни, симуляция волны (T-0.2, 6 ч)

> **Часы дня не сошлись с планом: 14,25 ч разбиения против 6 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


День превращает пустое детерминированное ядро дня 1 в работающую волну: числа четырёх прототипных башен и восьми генов переезжают в JSON, состояние волны раскладывается в типизированные массивы, тик исполняется в зафиксированном порядке, и `simulateWave` становится той функцией, которую дальше зовут все дни фазы 0 — эволюция, представление, фаззинг, реплеи. Критерий дня — производительность, поэтому мерять её обязана команда `sim-cli bench`, а не глаз. Сумма карточек дня — 14,25 ч против 6 ч плана: сверка стыков добавила сюда объявления, на которые ссылались более поздние дни (полная формула `cost_k`, `quantizeForVisual`, `MutationCard` и `GroupTelemetry`, эталонная расстановка `protoLayout`). Расхождение с планом разбирается в разделе «Сверка часов» общей части.

### T-0.2.1 · Контент прототипа: четыре башни и восемь генов
**Ядро:** нет · **ч:** 1,5 · **После:** T-0.1.10 (`ContentIndex`, `loadContent`), T-0.1.1 (проект `content` в Vitest) · **Открывает:** T-0.2.2, T-0.2.3, T-0.3.1

Что и зачем. Числа башен и генов переезжают из GDD в JSON, чтобы ни одна константа игры не попала в исходники ядра; `ContentIndex` получает ветки `towers` и `genes`, без которых не собрать ни фенотип, ни башню.

Спецификация. GDD §24.3 — тексты `tower.schema.json` и `gene.schema.json` даны дословно, вместе с примерами `macrophage` и `resist_oxidative`; §24.4 — значения строк четырёх прототипных башен и всех 22 генов; §6.2 + D112 — ведущие поля `hitDamage` и `hitTicks`, `dps` производное; C4 — разделение «удар» и «периодический урон» по башням; D37 — id с префиксом пространства во всех JSON.

В репозитории появится. `packages/content/schema/tower.schema.json`, `packages/content/schema/gene.schema.json`, `packages/content/data/towers.json` (`tower:macrophage`, `tower:neutrophil`, `tower:complement`, `tower:mast_cell`), `packages/content/data/genes.json` (22 записи, `prototype: true` у индексов 0–7), `packages/content/test/schema.test.ts`; дополнение `packages/core/src/content/index.ts` (файл заводит T-0.1.10) — типы `TowerData`, `GeneData` и ветки `towers`, `genes` в `ContentIndex`.

Контракт. `ContentIndex.towers: Record<string, TowerData>` — ключ равен полю `id` файла целиком, вместе с префиксом (`"tower:macrophage"`), и он же лежит в `TowerInstance.type`. `ContentIndex.genes: GeneData[]` длиной 22, индекс массива равен полю `index` записи (порядок таблицы §7.3). Поля обоих типов — один в один свойства схем §24.3, без переименований. Ни `ContentIndex`, ни `loadContent` здесь не объявляются заново: задача дописывает ветки в готовый файл дня 1.

Готово, когда. `pnpm vitest run packages/content/test/schema.test.ts -t "каждый файл data проходит свою схему"` зелёный: все записи валидны по draft-07 через ajv, индексы генов образуют 0–21 без пропусков и дублей, и выполняется инвариант согласованности `dps` с `hitDamage` и `hitTicks` (D112).

Не входит. `tuning.json` и `tuning.schema.json` — T-0.3.1; `biome.schema.json` и `bloodstream.json` — T-0.1.5; `palette.json` и его схема — T-0.5.2; `waves-fallback.json` — T-0.9.4; `ContentIndex` и `loadContent` как таковые — T-0.1.10; восемь башен фаз 1–2 — фаза 1; человекочитаемые имена: в JSON их нет, только ключи i18n (день 4, `ru.json` и `en.json`).

Грабли. Схема `gene.schema.json` не знает заглушек: у всех 22 генов, включая непрототипные, заполняются обязательные поля, иначе `ajv` роняет загрузку контента (это и есть правило P2 из §24.3). §24.3 показывает пример пути `data/towers/macrophage.json`, а C13, §13 (вводный абзац) и скелет репозитория — единый `towers.json`; выбирается это один раз, дальше на файл ссылается `contentHash`.

### T-0.2.2 · Геном, фенотип и квантование визуала
**Ядро:** да · **ч:** 1,75 · **После:** T-0.2.1, T-0.1.9 (`roundHalfUp`, `SIZE_MUL_PERMILLE`) · **Открывает:** T-0.2.3, T-0.2.4, T-0.3.2, T-0.3.5, T-0.5.3

Что и зачем. Тик не читает геном напрямую: при спавне из него один раз выводится фенотип — HP, скорость в единицах на тик, стойкости в промилле, стоимость биомассы (она же урон ядру при утечке). Тот же модуль даёт стоимость, на которой день 3 строит состав волны, и `visualKey` — ключ, по которому день 5 кэширует внешность штамма.

Спецификация. GDD §7.2 — `Genome = Int32Array(22)`, промилле и `scale`; §7.6 — таблица `Phenotype` формулами, объявление `derivePhenotype`, ряд `sizeMul` и определение `Phenotype.visualKey = fnv1a32(quantizeForVisual(g))`; §17.2 + D80 + D81 — целочисленный порядок `genomeCost` и единственная функция округления `roundHalfUp` (заведена T-0.1.9); §7.7 — дикий тип и `lockedGenes` прототипа (мутируют индексы 0–7); ART §4.1 и канон C21.1 — таблица корзин квантования внешности.

В репозитории появится. `packages/core/src/genome/genome.ts` (`Genome`, `GENE`, `GENE_RANGE`, `GENE_INT`, `wildTypeGenome`, `genomeAt`), `packages/core/src/genome/phenotype.ts` (`Phenotype`, `derivePhenotype`, `genomeCost`, `creatureCost`, `flowFieldClass`), `packages/core/src/genome/quantize.ts` (`quantizeForVisual`, `visualKey`), `packages/core/test/phenotype.test.ts`.

Контракт. `derivePhenotype(g: Genome, content: ContentIndex): Phenotype` — поля один в один объявление §7.6. `genomeCost(g, content): number` — формула D80; `creatureCost(content, g): number` — та же величина в том порядке аргументов, каким её зовёт псевдокод §8.17. `GENE` — имена генов в индексы; `GENE_RANGE[i]` и `GENE_INT[i]` собираются из `genes.json` при загрузке контента, а не пишутся в коде. `quantizeForVisual(g: Genome): Int32Array` — 22 корзины по таблице ART §4.1 и C21.1 (в фазе 0 меняются только гены 0–7, остальные заперты и дают постоянную корзину), `visualKey(g): number` — `fnv1a32Words(quantizeForVisual(g))`; файл `quantize.ts` заводится здесь, потому что `Phenotype.visualKey` объявлен §7.6 и собирается вместе с фенотипом, а день 3 дописывает в тот же файл квантование для ниш.

Готово, когда. `pnpm vitest run packages/core/test/phenotype.test.ts -t "проверочный пример «Панцирные» из §7.6 сходится"` — стоимость, `maxHp` и скорость примера совпадают с таблицей §7.6, а дикий тип даёт значения колонки «Дикий тип»; второй тест: два генома, различающиеся только внутри одной корзины таблицы ART §4.1, дают один `visualKey`, а переход через границу корзины его меняет.

Не входит. Мутация, `normalizeMutation` и `normalizeGenome` — T-0.3.2; `nicheFeatures` и `quantizeForNiche` — T-0.3.5 (дополнение того же `quantize.ts`); расширение таблицы корзин на 13 генов фаз 1–2 — T-1.12; исполнение генов фаз 1–2 в тике — фазы 1–2 (поля фенотипа считаются, но гены заперты, §7.7).

Грабли. §8.17 зовёт `creatureCost(content, genome)`, а §7.6 и §8.3 объявляют `genomeCost(g, content)`: одна величина под двумя именами и с разным порядком аргументов — обе формы обязаны существовать, иначе день 3 не соберётся. Скелет репозитория называет функцию вывода фенотипа `toPhenotype`, документ — `derivePhenotype`; прав документ. `visualKey` считается только через `quantizeForVisual`: собственный хэш от сырого генома в `apps/game` (соблазн дня 5) даст новый ключ на каждую мутацию и обнулит кэш внешности.

### T-0.2.3 · Состояние волны: колонки, слоты, журнал событий, телеметрия
**Ядро:** да · **ч:** 2 · **После:** T-0.2.2, T-0.1.5 (`grid`), T-0.1.6 (`buildFlowField`, `distBase`), T-0.1.4 (`Sfc32`) · **Открывает:** T-0.2.4, T-0.3.4, T-0.4.1, T-0.5.4, T-0.6.1, T-0.9.1

Что и зачем. Состояние волны — Structure-of-Arrays: вся ёмкость выделяется в `startWave`, дальше тик не аллоцирует. Здесь же журнал событий, из которого день 5 восстанавливает картинку, и телеметрия, из которой день 3 считает приспособленность, а день 4 — карты мутаций. И здесь же объявляются три типа, которыми пользуются более поздние дни: `WaveSpec`, `MutationCard` и `GroupTelemetry`.

Спецификация. GDD §17.5 — `SimState`, перечень колонок существ и башен, `Layout`, `TowerInstance`, `WaveSpec` (вместе с полем `fallback`), `WaveResult`; D75 — слоты, free-list и обход по возрастанию слота; D101 — счётчики волны и что в потиковый хэш не входит; D94, D116, D117 — запись события из шести Int32 и перечень типов; D113 — три поля сверх объявления канона; канон C6 — объявления `GroupTelemetry`, `MutationCard`, `CounterHint`; §8.17 — `startWave` и `collectTelemetry`.

В репозитории появится. `packages/core/src/sim/layout.ts` (`Layout`, `TowerInstance`, `BarrierInstance`, `ZoneInstance`, `Lvl`, `TargetPriority`), `packages/core/src/sim/wave-spec.ts` (`WaveSpec`, `MutationCard`, `Attribution`, `CounterHint`), `packages/core/src/sim/actions.ts` (`Action` — внутриволновые действия), `packages/core/src/sim/state.ts` (`SimState`, `WaveState`, `CreatureColumn`, `TowerColumn`, `startWave`, `allocSlot`, `freeSlot`), `packages/core/src/sim/events.ts` (`EventType`, `EVENT_STRIDE`, `EventsBuffer`, `pushEvent`), `packages/core/src/sim/telemetry.ts` (`GroupTelemetry`, `emptyTelemetry`, `accumulate`, `collectTelemetry`, `sumTelemetry`), `packages/core/test/state.test.ts`.

Контракт. `startWave(content, layout, wave: WaveSpec, seed: number): SimState` — печёт по полю на класс генома, заводит `rng.sim = sfc32(seed)`, выделяет колонки существ, очередь спавна и журнал и после возврата не аллоцирует. `CreatureColumn` и `TowerColumn` — перечисления индексов колонок: доступ к состоянию только через них, чтобы порядок колонок в хэше был одним для всех. `pushEvent(state, type, subjectId, objectId, a, b)` — ровно шесть Int32 на запись. `WaveSpec` объявляется здесь целиком, вместе с полем `fallback: boolean` (§17.5 даёт его дословно): `composeWave` дня 3 ставит в него `false`, `fallbackWave` дня 9 — `true`, и ни одна задача поля не «добавляет». `MutationCard` объявляется по канону C6 — с `delta`, `attribution` и `counterHints[]`, а не по §17.5 (там `counterHint: string` без `delta` и `attribution`; канон старше, расхождение записано в разделе «Требует решения до начала» общей части); рядом объявляются `Attribution { tower?: string; route?: number; share: number }` и `CounterHint { id: string; kind: 'tower' \| 'upgrade' \| 'vaccine' \| 'zone' \| 'action'; available: boolean }`. Размещение обоих типов в `wave-spec.ts` выбрано мной: и `WaveSpec`, и `MutationCard` — входы `composeWave` и объявлены в источниках одним блоком; день 4 их только наполняет. `GroupTelemetry` — единый тип из 26 полей (D216): объявление канона C6 плюс три поля D113 (`damageTaken`, `sumActiveTicks`, `sumMaxPathFracPermille`); вариант §17.5 не берётся (в нём нет `deathsByTower` и `leakByRoute`, а `killed` и `leaked` объявлены дважды, то есть тип не компилируется) — это дефект GDD, он в «Открытых вопросах» и правится в документе, а не в коде. Счётчики волны (`alive`, `spawned`, `killed`, `leaked`, `pendingGroups`) — поля `SimState` и `WaveResult`, в `GroupTelemetry` они не входят. `eventCount` считается в ЗАПИСЯХ по шесть Int32 (§17.5), поле `count` сообщения `events` (§17.7) — то же число, значимы первые `eventCount × 6` слов буфера; ёмкость журнала документами не задана и выбрана здесь как оснастка (выбрано мной, записано в «Открытые вопросы»). В записи события `WAVE_END` поле `b` — один Int32, и 16 hex туда не помещаются: в него идёт первый из двух проходов 64-lite (с `FNV_OFFSET`), то есть первые 8 hex строки; форма записи выбрана мной, а расхождение §17.5 (`WaveResult.hash: number`) с §17.4 — дефект документа из «Открытых вопросов».

Готово, когда. `pnpm vitest run packages/core/test/state.test.ts -t "освобождённый слот переиспользуется минимальным индексом"` — слот обнуляется целиком перед переиспользованием, следующий спавн берёт минимальный свободный, `id` продолжает расти (D75); второй тест: `emptyTelemetry()` даёт ровно 26 полей, все нулевые.

Не входит. `stepWave` — T-0.2.5; `simulateWave` и `WaveResult` — T-0.2.6; двойная буферизация журнала и `eventsReturn` — T-0.6.1 (D118); наполнение `MutationCard` текстом и контрмерами — T-0.4.4; поля телеметрии, зависящие от генов фазы 2, остаются нулями (D113).

Грабли. §17.2 велит обходить существ по возрастанию `id`, D75 — по возрастанию слота; прав журнал, и хэш идёт по слоту. Раскладка `spawnQueue` в документах не задана, а она входит в `hashWaveEnd` (D107) — зафиксировать её комментарием сразу: после дня 10 её смена перепишет все золотые фикстуры. `GroupTelemetry` объявляется один раз и здесь: день 4 её не переобъявляет и не дополняет, иначе два разных типа с одним именем разъедутся в `explain`.

### T-0.2.4 · Башни: выбор цели, конвейер урона, периодика, поле замедления и полная цена клетки
**Ядро:** да · **ч:** 2,5 · **После:** T-0.2.3 · **Открывает:** T-0.2.5, T-0.8.5

Что и зачем. Четыре прототипные башни — это четыре вопроса, которые игрок задаёт популяции; здесь появляется механика ответа: кого башня выбирает, сколько снимает после стойкостей и оболочки и что делает башня, у которой урона нет вовсе. И здесь же `cost_k` дня 1 дорастает до полной формулы: все её слагаемые, кроме `edema_penalty`, зависят от башен и от прототипного гена `path_preference`, а оба появляются именно сегодня.

Спецификация. GDD §6.1 + C4 — конвейер удара с проверочным примером и правило периодического урона; §6.3 — восемь приоритетов и utility-правило выбора цели; §5.3 + C3 — формула `cost_k` из пяти слагаемых и место `expectedDamage` в ней; D77 — метрика `first` по базовому полю `distBase`; D78 — глобальные часы перевыбора и периодики, персональный кулдаун удара; D84, D85, D86, D87, D88, D106 — центр площадного удара и одно попадание на цель, мгновенность выстрела, немедленный перевыбор, аддитивная скорострельность, `dpsEffective`, включительный радиус; D82 — из нескольких замедлений действует сильнейшее; D24 — `edema_penalty` появляется только после EA.

В репозитории появится. `packages/core/src/sim/towers.ts` (`selectTarget`, `priorityKey`, `applyDamage`, `applyPeriodic`, `slowPermilleAt`, `dpsEffective`), дополнение `packages/core/src/flowfield/flowfield.ts` (файл заводит T-0.1.6): `costK` доводится до полной формулы §5.3 и C3, добавляется `expectedDamage(grid, cell, k)`; первые два теста в `packages/core/test/sim.test.ts` и тест слагаемых в `packages/core/test/flowfield.test.ts`.

Контракт. `selectTarget(state, towerSlot): number` — слот цели или −1. `applyDamage(state, towerSlot, creatureSlot, base, damageType): number` — возвращает урон после стойкостей и оболочки, он же поле `a` события `HIT`. `dpsEffective(content, tower, g: Genome): number` (D88) живёт здесь, а не в `flowfield`, потому что это оценка башни; `buildFlowField` зовёт её через `expectedDamage`. Все слагаемые `cost_k` — `slow_penalty`, `fear_penalty`, `route_penalty` — подключаются одной правкой этого файла: `path_preference` доступен с сегодняшнего дня (прототипный ген, индекс 6, приезжает вместе с `genes.json` T-0.2.1 и `flowFieldClass` T-0.2.2), ждать дня 3 нечего. Ни одна задача дня 3 `flowfield.ts` больше не трогает.

Готово, когда. `pnpm vitest run packages/core/test/sim.test.ts -t "20 kinetic против стойкости 0.5 и оболочки 10 дают 1"` — проверочный пример §6.1; второй тест: при равном `distBase` приоритет `first` берёт меньший `id`; `pnpm vitest run packages/core/test/flowfield.test.ts -t "клетка под башней дороже пустой"` — включённые слагаемые меняют поле, а класс с нулевыми `path_preference` и `tower_fear` на расстановке без источников замедления даёт поле дня 1 без изменений (D181: `slow_penalty` зависит только от `resist_signal`).

Не входит. `edema_penalty` — после EA (D24). Улучшения ветвей A и B и бонусы `mult_permille` от башен фаз 1–2 — фаза 1; метки, приманка и маскировка в utility-формуле — фазы 1–2 (гены заперты, §7.7); NET-пятно, лужа, ауры — фазы 1–2.

Грабли. Стойкость применяется до оболочки, оболочка вычитается последней, результат клампится снизу (§6.1): обратный порядок даёт правдоподобные числа и ломает всю контр-логику. Тучная клетка не бьёт: у неё нет цели, а поле применяется к скорости существа, и по D82 из нескольких замедлений действует сильнейшее, а не произведение. Поле во время волны не пересчитывается (§5.3) — полная `cost_k` работает на запекании в `startWave`, и правка её слагаемых меняет хэш каждой волны.

### T-0.2.5 · Тик волны: спавн, состояния, движение, смерти, утечка, хэш
**Ядро:** да · **ч:** 2,5 · **После:** T-0.2.4 · **Открывает:** T-0.2.6

Что и зачем. Один тик 50 мс в жёстко зафиксированном порядке шагов — единственное место, где меняется состояние волны. От порядка зависит побитовый хэш, поэтому два прочтения здесь дороже, чем где бы то ни было.

Спецификация. GDD §17.2 — порядок шагов тика, запрет аллокаций, стабильные ключи; D73 — спавн групп шагом 0, существо на своём тике спавна проходит все остальные шаги; D74 — целочисленный сдвиг и пересчёт клетки после сдвига; §7.4 — автомат состояний и правило `choke_pause`; D97, D100, D102 — волна доигрывается при нуле HP ядра, столкновений нет, поведение на клетке с `dir = −1`; §17.4 + D101 — `hashState` тика.

В репозитории появится. `packages/core/src/sim/step.ts` (`stepWave`), `hashState` и `hashWaveEnd` в `packages/core/src/hash/fnv.ts` (файл заведён T-0.1.3), тесты порядка тика в `packages/core/test/sim.test.ts`.

Контракт. `stepWave(state: SimState, actions: Action[], ticks: 1 или 2 или 3): Int32Array` — исполняет `ticks` тиков, применяет поданные на этот тик действия и возвращает срез журнала событий за них. Порядок внутри тика: спавн и вылупление → переходы КА → движение по полю класса → башни (выбор цели, удары, периодика) → смерти и побочные эффекты → утечка → хэш. `hashWaveEnd` возвращает строку 16 hex — ту же форму, что и `hash64lite` (§17.4); тип и имя поля в `WaveResult` фиксирует T-0.2.6.

Готово, когда. `pnpm vitest run packages/core/test/sim.test.ts -t "спавн — шаг 0 тика"` — существо, заспавненное на тике t, на том же тике двигается и может быть обстреляно (D73); второй тест: существо на клетке с `dir = −1` стоит на месте и не срывает тик.

Не входит. Осколки, споры, зарывание, засада, регенерация — фазы 1–2, их гены заперты; действия внутри волны, кроме смены приоритета, — дни 5–6; `applyBuildAction` — T-0.5.6 (D119); флаги аномалий и колонка `stallTicks` — T-0.9.1.

Грабли. Часы перевыбора цели и периодики глобальные, от тика 0 волны, а кулдаун удара — персональный счётчик башни, стартующий с нуля (D78): смешать их — разъехаться на первом же выстреле. Перелёт через клетку не корректируется, клетка пересчитывается после сдвига (D74). Урон применяется сразу, удаление тела откладывается до шага смертей, поэтому выстрелы по уже нулевому HP в том же тике пропадают (§17.2, разбор H1 отчёта готовности).

### T-0.2.6 · simulateWave, WaveResult, хэш конца волны и эталонная расстановка
**Ядро:** да · **ч:** 1,75 · **После:** T-0.2.5 · **Открывает:** T-0.2.7, T-0.3.4, T-0.4.2, T-0.5.5, T-0.5.8, T-0.6.2, T-0.9.1, T-0.10.3

Что и зачем. Обёртка, которую дальше зовут все: оценка популяции дня 3, лаборатория и реплеи дня 10, сообщение `simulate` дня 6. Здесь же появляется хэш конца волны — то единственное число, которым сравниваются два прогона, — и эталонная расстановка прототипа, которую до этой сверки четыре задачи собирали вручную каждая по-своему.

Спецификация. GDD §8.17 — псевдокод `simulateWave` дословно, включая условие цикла и определение «выживших» на потолке; §17.5 — поля `WaveResult`; §17.4 — «64-lite … 16 hex»; D107 — `hashWaveEnd` шире потикового `hashState` и именно он идёт в сравнение прогонов и чекпоинты; §4.2 — потолок `waveCapTicks` биома; §17.9 — что проверяет тест детерминизма.

В репозитории появится. `packages/core/src/sim/simulate.ts` (`simulateWave`, `WaveResult`), `packages/core/src/sim/proto-layout.ts` (`protoLayout`), дополнение `packages/core/src/index.ts` публичными именами дня 2, дополнение `packages/core/test/determinism.test.ts` прогонами с существами, фикстура `packages/core/test/fixtures/wave.ts` (`testLayout` — вызов `protoLayout`, `testWaveSpec`).

Контракт. `simulateWave(content, layout, wave: WaveSpec, seed: number, actions?: Action[]): WaveResult` — сигнатура §8.17 без изменений. `WaveResult.hash` — это `hashWaveEnd`, а не потиковый `hashState`; тип у него один во всех днях фазы 0: `string`, 16 hex (§17.4, D107). Имя поля различается только в `WaveResult` (там оно `hash`, имя из §17.5), во всех остальных структурах — `hashWaveEnd`; это одна величина, и здесь это фиксируется. `telemetry` — по группам `WaveSpec.groups` в порядке массива, `total` — их сумма. `protoLayout(content: ContentIndex, biome: BiomeData): Layout` — по одной башне каждого из четырёх прототипных типов на первых клетках `buildable` в порядке возрастания индекса клетки; состав расстановки выбран мной, документами он не задан, зато он один для всех, кто её просит: `benchLayout` (T-0.2.7), вход `buildExplainInput` (T-0.4.2) и `buildParityCase` (T-0.5.8) берут её отсюда и своих копий не строят.

Готово, когда. `pnpm vitest run packages/core/test/determinism.test.ts -t "Два прогона с одним сидом дают одинаковый хэш"` — критерий дня 1, переигранный с существами на 1000 и 2400 тиках (§17.9); смена сида меняет хэш; `WaveResult.hash` — строка ширины §17.4.

Не входит. `evaluate` и оценка на нескольких сидах — T-0.3.4; воспроизведение потока `events` в представлении — T-0.5.4; чекпоинты, `record --golden` и `replay verify` — день 10; расстановка `fixtures/layouts/static-bloodstream.json` — T-0.3.9: какая расстановка держит утечку у нижней границы, вопрос баланса, и к `protoLayout` он не сводится.

Грабли. Волна не обрывается при нуле HP ядра: она доигрывается до конца, `coreHp` клампится в 0 (D97) — обрыв сделал бы длину волны зависимой от урона и сломал сравнение прогонов. Счётчики волны в потиковый `hashState` не входят (D101), а в `hashWaveEnd` входят (D107): это разные функции, и путать их нельзя.

### T-0.2.7 · sim-cli bench и фикстура волны 30 существ × 60 с
**Ядро:** нет · **ч:** 1,25 · **После:** T-0.2.6, T-0.1.8 (файл `.github/workflows/ci.yml`) · **Открывает:** T-0.2.8, T-0.8.6, T-0.9.2, T-0.10.3

Что и зачем. Критерий дня — измерение, значит его надо уметь запустить командой. `bench` прогоняет фиксированную волну и печатает симуляции в секунду и мс на прогон — те же две величины день 6 показывает в `stats`, а CI сравнивает с базовой линией раннера.

Спецификация. План T-0.2 — критерий «≥300 симуляций волны (30 существ × 60 с) в секунду на M2 в одном потоке (Node)»; GDD §17.8 — та же строка бюджета и её следствие в тиках в секунду, из которого выведены SoA, запекание поля и периодика раз в 10 тиков; §17.1 — перечень команд `sim-cli`; §17.7 — имена `simsPerSec` и `msPerRun` в `stats`; таблица «Умолчания по инструментам» — `pnpm sim-cli` равно запуску `packages/sim-cli/src/index.ts` через tsx.

В репозитории появится. `packages/sim-cli/src/index.ts` (`main`, `COMMANDS`), `packages/sim-cli/src/batch/bench.ts` (`bench`, `BenchResult`), `packages/sim-cli/src/batch/fixture.ts` (`benchWaveSpec`), поле `bin` в `packages/sim-cli/package.json` и скрипт `sim-cli` в корневом `package.json` (T-0.1.1 его намеренно не заводила: без этого файла команда сломана), задание `bench` в `.github/workflows/ci.yml` с относительным порогом по `--baseline`; отчёт прогона пишется в `reports/` и не коммитится.

Контракт. `bench(content, opts): BenchResult` → `{ simsPerSec, msPerRun, runs, ticksPerRun }`. Фикстура: `benchWaveSpec` — дикий тип, 30 существ (выбрана мной, документами не задана); `benchLayout` не пишется заново — это вызов `protoLayout` из T-0.2.6. `ticksPerRun` печатается всегда: если волна кончилась раньше потолка, сравнивать с критерием можно только через тики в секунду (§17.8).

Готово, когда. `pnpm sim-cli bench` печатает `simsPerSec` и `msPerRun`; на M2 в одном потоке (Node) значение — ≥300 симуляций волны (30 существ × 60 с) в секунду.

Не входит. Команда `bots` и её флаги — T-0.8.6; `fuzz` — T-0.9.2; `record`, `record --golden` и `replay verify` — день 10; `nightly` и `report` — E2.9; замена фикстуры на `wildTypeWave` — T-0.3.7, когда появится `composeWave`.

Грабли. Фикстура — часть измерения: два разных набора башен дают два разных «≥300», поэтому расстановка берётся из одного места (`protoLayout`) и меняется только вместе с записью в отчёте. Ядру `performance` запрещён (§17.2), время меряет обёртка в `sim-cli`, как и в дне 6 меряет обёртка Worker (§17.7).

### T-0.2.8 · Профиль горячего цикла до порога
**Ядро:** да · **ч:** 1 · **После:** T-0.2.7 · **Открывает:** T-0.6.2, T-0.9.2

Что и зачем. Задача существует потому, что критерий дня — число, а не факт запуска: если первый замер ниже порога, день не закрыт. Здесь чинится ровно то, что показал профиль, и не больше.

Спецификация. GDD §17.8 — бюджет и его следствия: SoA, запекание поля на старт волны, периодика раз в 10 тиков, перевыбор цели раз в 5 тиков, никаких объектов и замыканий в горячем цикле; §17.2 — «без аллокаций в тике»; план T-0.2 — сам порог.

В репозитории появится. Новых файлов нет: правки в `packages/core/src/sim/step.ts`, `towers.ts`, `state.ts` и снятый замер в `reports/bench-<дата>.json` (не коммитится, число уходит в описание PR).

Контракт. Ни одна сигнатура дня 2 не меняется: `simulateWave`, `stepWave`, `startWave` и колонки состояния остаются теми же, иначе дни 3–6 переписываются вслед. Если для порога понадобится сменить раскладку колонок или очереди спавна — это меняет хэш, и правку надо делать до первой золотой фикстуры дня 10.

Готово, когда. `pnpm sim-cli bench` на M2 в одном потоке (Node) даёт ≥300 симуляций волны (30 существ × 60 с) в секунду, а `pnpm vitest run packages/core/test` остаётся зелёным — в том числе тест детерминизма.

Не входит. Оптимизация эволюции и `evaluate` — день 3 и день 8; ступени деградации по `msPerRun` — день 6 (§8.12); LOD и бюджеты кадра — день 5 и фаза 1.

Грабли. Профиль снимается до правок, а не после: §17.8 прямо называет виновников (аллокации в тике, объекты в горячем цикле, поле, не запечённое на старт волны), и правка «наугад» в целочисленном ядре обычно меняет хэш, а не время.

## День 3 — Геном, мутация, отбор, ниши (T-0.3, 8 ч)

> **Часы дня не сошлись с планом: 12,75 ч разбиения против 8 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».
>
> День вырос с 9,0 ч после решений D201–D217, и рост честный, а не оценочный. Появилась карточка T-0.3.0 (1,25 ч): порог флаговых генов в `derivePhenotype` и двадцать шестое поле телеметрии — это правки кода дней 1–2, без которых день 3 не стартует. Шаг починки D131 вернулся в T-0.3.2 из дня 8 (+0,5 ч). Приёмка T-0.3.9 стала двумя проверками вместо одной, с контрольной веткой и калибровкой расстановки (+0,75 ч). Остальное — по четверти часа на карточку: проверки связей в схеме, подсчёт приспособленности по прогонам, глобальное сопоставление центроидов, хранение предыдущего поколения и заполнение ниши среди помещающихся геномов.


День, ради которого написаны дни 1 и 2: популяция геномов начинает отвечать на расстановку игрока — оценка симуляцией, отбор μ+λ, ниши, мутация в бюджете и состав следующей волны. Критерий приёмки — измерение, а не свойство кода, но здесь снимается только первая его половина: тест против неизменной расстановки, который гоняет `stepGeneration` напрямую и бота не требует. Вторая половина (пороги по боту `dense` на `outbreak` и `carrier`) снимается на дне 8 (T-0.8.7) — там живут доход, бот и команда прогона; перенос требует одной строки правки плана §2 по протоколу `antigen-docs`, иначе день 3 формально не закрывается.

### T-0.3.0 · Долги дней 1–2 под решения дня 3
**Ядро:** да · **ч:** 1,25 · **После:** T-0.2.6 · **Открывает:** T-0.3.2, T-0.3.4

Что и зачем. Три решения дня 3 меняют код, написанный днями 1–2, и без них день не стартует: приспособленность T-0.3.4 читает поле телеметрии, которого ещё нет, а нормализация T-0.3.2 обязана применять порог, о котором `derivePhenotype` не знает. Карточка идёт первой и ничего нового не проектирует — она вносит уже принятые решения в существующий код.

Спецификация. **D204** — правило 9 C5 применяется в трёх местах, включая `derivePhenotype`. **D205** и **D216** — `lifetime_n` с поштучным пределом и двадцать шестое поле `GroupTelemetry`, дописанное после трёх полей D76. **D215** — порядок работы: сперва правка, затем перепроверка существующих эталонов, затем обновление только затронутых с объяснённой причиной, затем повторный замер скорости. C5 правило 9 — сама норма; C6 — объявление телеметрии в редакции D216.

В репозитории появится. Правки `packages/core/src/genome/phenotype.ts` (порог флаговых генов), `packages/core/src/sim/telemetry.ts` (поле и четыре функции над ним), `packages/core/src/sim/state.ts` (массив поштучного активного времени вне колонок, обнуляемый при переиспользовании слота), `packages/core/src/sim/step.ts` (свёртка на шагах смертей и утечки); дополнения `packages/core/test/phenotype.test.ts` и `packages/core/test/state.test.ts`.

Контракт. `GroupTelemetry` получает `sumLifetimeCappedTicks: number` двадцать шестым полем, строго после трёх полей D76 — порядок полей есть проводной контракт протокола Worker (C13, §17.7). Поштучные счётчики живут ВНЕ `creatures.columns`: они не решают будущих переходов, и в хэше им места нет (D186, D191). Свёртка идёт в трёх точках — шаг смертей, шаг утечки и сбор телеметрии по живым на потолке волны.

Готово, когда. `pnpm vitest run packages/core/test/phenotype.test.ts -t "флаговый ген ниже порога не даёт поведения"` зелёный на пробах ниже границы, на самой границе и выше неё; `pnpm vitest run packages/core/test/state.test.ts -t "поштучное время сворачивается в трёх точках"` — убитое, утёкшее и дожившее до потолка существо дают вклад каждое; `pnpm test` зелёный целиком, пройденных не меньше 290.

Не входит. Сама формула приспособленности — T-0.3.4. Версия исполняемых правил (D215) — отдельное решение до дня 10. Кодек популяции — T-0.10.1.

Грабли. Фикстура замера собрана из дикого типа, у которого все три флаговых гена равны нулю при порогах 0,3, 0,1 и 0,5, — её хэш меняться НЕ должен. Изменился — значит правка задела больше, чем должна была. Тесты ядра ставят `choke_pause` в 1000 и 1500, то есть заведомо выше порога, и их эталоны тоже целы. Пропуск третьей точки свёртки занижает ровно тех существ, которые прожили дольше всех, — то есть систематически портит именно то слагаемое, ради которого правка и делается.

### T-0.3.1 · Ручки настройки: `tuning.json` и его схема
**Ядро:** да (тип в ядре, значения в контенте) · **ч:** 1 · **После:** T-0.1.10 (`ContentIndex`, `loadContent`), T-0.2 · **Открывает:** T-0.3.2 … T-0.3.7, T-0.8.1

Что и зачем. Единственный файл параметров игры и его схема; без него весь код дня 3 пишется с числовыми литералами, которые день 8 будет вынимать обратно.

Спецификация. GDD §24.3 — схема `tuning.schema.json` и стартовое содержимое даны дословно, копировать оттуда. §18.5 — правило «ядро чисел не содержит». §8.18 — перечень ручек эволюции и приспособленности; ключи, которых нет в §24.3, берутся отсюда. D96 — файл собран из принятых решений; D121 — какие ветки уже добавлены. **Решения владельца 2026-09-10: D201** — итоговый контракт ручек. Где §24.3 расходится с D201, прав D201: `scoreMultPermille` — объект по сложностям, пороги деградации живут в `evolution.degradeMs`, `worker.stepBudgetMs` = 4 и `worker.deadlineMs` = 5000, число ниш и множитель биомассы — только в `difficulty[id]`, `waveCapTicks` — только в `biomes[id]`, ключи по биомам несут префикс `biome:`. Поля, которые день 3 читает безусловно, объявляются обязательными, и схема проверяет связи (сумма долей 100, длина по числу ниш, положительные знаменатели). Утверждение, что D121 перечисляет всё недостающее, неверно — перечень в D201.

В репозитории появится. `packages/content/schema/tuning.schema.json` (вместе с починкой по D121, см. «Грабли»), `packages/content/data/tuning.json`; дополнение `packages/core/src/content/index.ts` (`TuningData`, ветка `tuning` в `ContentIndex`, чтение файла в `loadContent`) — сам файл заводит T-0.1.10, здесь он только дополняется.

Контракт. `ContentIndex.tuning: TuningData` с ветками `version`, `economy`, `biomass`, `evolution`, `difficulty`, `run`, `timers`, `fitnessWeights`, `worker` (§24.3). Все значения — целые; доли — в промилле, кроме `evolution.nicheShares`, которые в процентах, потому что §8.17 делит на 100.

Готово, когда. `pnpm vitest run packages/content/test/schema.test.ts -t "каждый файл data проходит свою схему"` зелёный и `tuning.json` в нём участвует.

Не входит. Калибровка значений и ползунок сложности — T-0.8. Ветки под вакцины и улучшения — фаза 1.

Грабли. Схема §24.3 объявлена `additionalProperties: false` и не содержит ключей, которые день 3 читает по §8.18: штрафы «застрял» и «выжившие на потолке», число итераций k-means, `spawnInterval`, максимум потолка адаптации. Их надо добавить в схему и в файл — значения уже стоят в §8.18, придумывать нечего. Эта починка (дефект Y04, список ключей — D121) делается один раз и только здесь: из объёма T-0.8.1 она снята, потому что без валидной схемы день 3 не проходит собственный критерий. Второе: `evolution.nicheShares` в стартовом файле §24.3 — плоский массив, не совпадающий ни с одной строкой таблицы долей §8.11 и не совпадающий по единицам с §8.17; истина — таблица §8.11 (и подтверждение в §8.18), форма — по числу ниш.

### T-0.3.2 · Нормализация генома и потолок адаптации
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.1, T-0.1.9 (`roundHalfUp`), T-0.2 · **Открывает:** T-0.3.3, T-0.8.2

Что и зачем. Единственное место, где ядро зажимает предложение эволюции; без него мутация выдаёт геномы вне диапазонов и дороже половины бюджета оценки.

Спецификация. GDD §7.5 — правила 1–3 и 7–10 (в фазе 0 действуют они; подключение правила 8 в `normalizeMutation` — T-0.8.2, а шаг починки D131 вернулся сюда решением D203), обе формы нормализации и правило «потомок = родитель». §8.15 + D17 — потолок адаптации как формула от номера волны. §17.2 + D80 — `roundHalfUp` (заведена T-0.1.9) и целочисленная форма стоимости, от которой зависит правило 7. **Решения владельца 2026-09-10: D203** (формула запаса, порядок операций, сертификат завершения) и **D204** (правило 9 применяется после мутации, после каждого сокращения дельты и в `derivePhenotype`).

В репозитории появится. `packages/core/src/genome/normalize.ts`: `normalizeMutation`, `normalizeFull`, `ceiling`, `deviationSumPermille`; `packages/core/test/genome.test.ts` — файл заводит эта задача (первый пользователь), T-0.3.3 его дополняет.

Контракт. `normalizeMutation(content, pop: Population, slot: number, mutated: Int8Array, wave: number): void` — правит геном слота на месте и трогает только индексы из `mutated`. `normalizeFull(content, g: Genome, wave: number): void`. `ceiling(tuning: TuningData, wave: number): number` — промилле, `tuning.evolution.ceilingA + ceilingB × wave`, потолок 6000 (§8.15, D17). `deviationSumPermille(content: ContentIndex, g: Genome): number` — сумма нормированных отклонений в промилле по всем 22 генам (§7.5, правило 8); `content` первым, как во всех функциях ядра. Имени `deviationSum` не существует: обе функции объявляются и реализуются здесь, T-0.8.2 их сигнатуры не меняет.

Готово, когда. `pnpm vitest run packages/core/test/genome.test.ts -t "сумма стойкостей не выше 1.6"` зелёный, и в том же файле проходит проверка «стоимость генома после нормализации не выше половины бюджета оценки».

Не входит. Правило 8 — T-0.8.2 (шаг починки D131 вернулся сюда решением D203) (там же тест на 1 000 поколений). Клампинг генов фаз 1–2 — по мере их появления (§7.5). Проверка «`normalizeFull(preset)` равен `preset`» для fallback-пресетов — T-0.9.4.

Грабли. `normalizeMutation` объявлена в документах дважды с разными сигнатурами — `(child, parent, mutated, wave, content)` в §7.5 и `(next, slot, idx, wave)` в псевдокоде §8.17 (дефект Y08 отчёта готовности фазы 0). Берём форму §8.17: единственный вызывающий — `evolve`, а ядро не аллоцирует внутри шага. Имя `normalizeGenome` из плана T-0.8 и T-1.9 — зонтичное для этой пары, отдельной функции с таким именем нет.

### T-0.3.3 · Популяция, оператор мутации, стартовая популяция
**Ядро:** да · **ч:** 1,25 · **После:** T-0.3.2, T-0.1 · **Открывает:** T-0.3.4, T-0.3.5, T-0.10

Что и зачем. Популяция 64 с журналом происхождения и один штатный оператор мутации, которым пользуются три места: инициализация, шаг поколения и иммигранты дня 8. Здесь же объявляется `Fitness` — тип, на который ссылается контракт этой задачи (`UNEVALUATED`) и который наполняет T-0.3.4.

Спецификация. GDD §8.3 — `Population` и `MutationBudget` объявлены дословно; те же объявления есть в каноне C6 (отчёт готовности в Y05 называет их «C13» — ошибка ссылки, чинится в отчёте по протоколу `antigen-docs`; расхождение канона с §8.3 из Y05 остаётся). §8.4 и §7.7 — стартовая популяция: элита из дикого типа плюс потомки штатным оператором, `parentIndex` по остатку. §8.8 — оператор по шагам (1)–(5), запрет кроссовера. D79 — контракт розыгрышей `pickDistinct` и `signedPermille`. D111 — амплитуда хранится целой в промилле. Канон C6 и §17.5 — поля `Fitness` дословно. **Решения владельца 2026-09-10: D202** (в нормализатор идут готовые ограничения, а не номер волны), **D204** (порог флагового гена проверяется против амплитуды) и **D207** (формула сида потока — в одном месте).

В репозитории появится. `packages/core/src/evolve/population.ts`: `Population`, `MutationBudget`, `emptyPopulation`, `copyGenome`, `mutateInto`, `initialPopulation`, `budgetFromTuning`; `packages/core/src/evolve/fitness.ts` — файл заводит эта задача и кладёт в него только `interface Fitness` (поля дословно по канону C6 и §17.5) и константу `UNEVALUATED`; дополнение `packages/core/test/genome.test.ts` (файл заводит T-0.3.2).

Контракт. `emptyPopulation(generation: number): Population`; `copyGenome(src: Population, from: number, dst: Population, to: number): void`; `mutateInto(content, pop: Population, slot: number, parentSlot: number, genes: number, budget: MutationBudget, wave: number, rng: Rng): Int8Array` — возвращает индексы мутировавших генов и сам зовёт `normalizeMutation`; `initialPopulation(content, budget, rng): Population`; `budgetFromTuning(tuning, difficulty: 'carrier' | 'outbreak' | 'pandemic', lockedGenes: Uint8Array): MutationBudget`. `UNEVALUATED` — ЗНАЧЕНИЕ `Fitness.value`, означающее «не оценён» (канон C6: «−1 = не оценён»), а не готовая запись: общий замороженный экземпляр запрещает D208, и полноценной константой он быть не может — `telemetry` размеряется по числу башен и ориентиров. Запись собирает вызывающая сторона: `{ value: UNEVALUATED, …, telemetry: emptyTelemetry(layout, biome) }`. Тело `scoreFitness` в этот файл дописывает T-0.3.4 и объявление `Fitness` не трогает.

Готово, когда. `pnpm vitest run packages/core/test/genome.test.ts -t "потомок отличается не более чем budget.genes генами"` зелёный на всех потомках стартовой популяции.

Не входит. Иммигранты и мягкие меры разнообразия — T-0.8. Кроссовер в лаборатории — фаза 2. Кодирование популяции в реплей — T-0.10.

Грабли. D79 задаёт не результат, а число и порядок розыгрышей: `pickDistinct` — частичный Фишер–Йетс по копии массива незамороженных генов, ровно `k` вызовов `int()`; `signedPermille` — один вызов `int()` со сдвигом. Лишний или пропущенный розыгрыш расходит популяцию начиная со второго поколения, а тест детерминизма дня 1 этого не поймает.

### T-0.3.4 · Приспособленность и оценка популяции
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.3, T-0.2 · **Открывает:** T-0.3.6, T-0.4, T-0.6.3 (`evaluateIter`), T-0.10.1 (`evalSeeds`)

Что и зачем. Число, ради которого существует день: во что превращается прогон волны против текущей расстановки. Всё остальное — отбор, ниши, карты — читает это число.

Спецификация. GDD §8.5 — формула, четыре слагаемых, два штрафа; D91 — значение уже после вычитания штрафа, штраф дублируется отдельным полем; D92 — четыре компоненты в промилле, усреднённые по сидам. §8.6 — размер группы оценки, бюджет оценки, число сидов, D30 про минимум. §8.17 — псевдокод `evaluate` целиком. §17.7 — `evaluate` объявлена генератором (`evaluateIter`), уступающим после каждого прогона. D93 — сигнатура с `EvalBudget`. Канон C6 + D113 — поля `GroupTelemetry`, из которых берутся слагаемые; тип объявлен T-0.2.3 и здесь не переобъявляется (вариант §17.5 не используется: он расходится с C6 и не компилируется — дефект документа). **Решения владельца 2026-09-10: D205** (`lifetime_n` с поштучным пределом, `GroupTelemetry` получает поле), **D206** (считать каждый прогон, потом усреднять; одно усечение на слагаемое; делитель утечки поддерживается) и **D208** (инвариант `EvalBudget`, без общего `UNEVALUATED`).

В репозитории появится. Дополнение `packages/core/src/evolve/fitness.ts` (`scoreFitness`; сам файл и `Fitness` заводит T-0.3.3), `packages/core/src/evolve/evaluate.ts` (`EvalBudget`, `evaluate`, `evaluateIter`, `homogeneousGroup`, `evalSeeds`); `packages/core/test/evolution.test.ts` — файл заводит эта задача (первый пользователь), T-0.3.5, T-0.3.6, T-0.3.7 и T-0.3.9 его дополняют. Здесь же заводятся два файла T-0.3.7 и три её функции — `compose/biomass.ts` (`biomass`) и `compose/compose.ts` (`assignEntrances`, `assignDelays`): `B_eval = max(60, floor(B(w+1)/4))` без `biomass` не считается, а D207 требует назначать входы и задержки в сценарии каждого сида. Подписи — контракта T-0.3.7 дословно; вторая копия формул была бы хуже расхождения карточек.

Контракт. `scoreFitness(content, r: WaveResult, genome: Genome, n: number, tNorm: number): Fitness`; `homogeneousGroup(content, genome: Genome, n: number, biome: BiomeData, wave: number, rng: Rng): WaveSpec` — поток прогона в аргументах по D207: сценарий каждого сида назначает входы и задержки тем же генератором, который дальше работает в симуляции, и разыгрывать их обязан тот, кто строит сценарий; `evalSeeds(masterSeed: number, wave: number, generation: number, count: number): number[]` — сиды по формуле потока `rng.sim` из §8.13 (эту же функцию зовёт `restoreEvalBudget` из T-0.10.1); `function* evaluateIter(content, population, layout, wave, budget: EvalBudget): Generator<void, Fitness[], void>` — уступает после каждого прогона, времени не спрашивает (§17.2): решение «пора уступить» принимает вызывающий цикл; `evaluate(content, population, layout, wave, budget: EvalBudget): Fitness[]` — полный прогон этого генератора, публичная сигнатура §8.17; `EvalBudget { runs; seeds: number[]; only: 'all' | 'lambda' }`. Порядок аргументов `scoreFitness` — от псевдокода §8.17 плюс `content` первым, как во всех функциях ядра (умолчание, выбрано мной).

Готово, когда. `pnpm vitest run packages/core/test/evolution.test.ts -t "оценка детерминирована"` — два вызова `evaluate` с одним набором сидов дают побайтово равные `Fitness[]`, а геном с штрафом аномалии получает нулевое значение.

Не входит. Вызов `isAnomaly` и запись инцидентов — T-0.9.1. Ступень `only: 'lambda'` и правило D90 при изменившейся расстановке — T-1.17; там же открытый хвост: ступень 64 прогона (D90) не помещается в `EvalBudget.runs` (256, 128, 96) и в `checkpoints[].runs` (отчёт готовности фазы 0, §6, «Одна строка про фазу 1»). Смешанная группа для гена приманки — фаза 2: ген заперт в прототипе (§7.7), ветка недостижима.

Грабли. Заголовок `evaluate` в §8.17 стоял со старым параметром `seeds` при теле, принимающем `budget` (дефект Y03); спор решал журнал — D93, — и подписи приведены к нему проходом 2026-09-16 в §8.17 и в прозе конвейера канона C6. Второе: D91 — не вычитать штраф второй раз, значение уже с ним. Третье: §8.6 прямо оговаривает, что в оценке поток `rng.compose` не используется — входы групп берутся из потока прогона.

### T-0.3.5 · Ниши: признаки фенотипа, k-means++, стабильные id
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.3, T-0.2.2 (`quantize.ts`), T-0.2 · **Открывает:** T-0.3.6, T-0.3.7 (`weightedPick`), T-0.4

Что и зачем. Ниши — это «линии» штамма: от них зависят квоты отбора, доли состава волны и правило «не более одной карты на нишу». Id ниши обязан пережить поколение, иначе линия в досье и на картах меняет имя каждую волну.

Спецификация. GDD §8.9 — 17 признаков, k-means++, число итераций, расстояние в целых, тай-брейк, пустой кластер, жадное сопоставление id. D95 — нормировка признака скорости и формула корзины. D79 — сколько вызовов ГСЧ тратит k-means++ и в каком порядке. §7.6 — фенотип как вход. D36 — почему квантований два и почему у них разные имена. **Решение владельца 2026-09-10: D209** — глобальный жадный выбор пар при сопоставлении центроидов, пустой кластер получает членство точки, `weightedPick` сравнивает строго, число ниш из `budget.nicheCount`, малая ниша считается по всей популяции до отбора.

В репозитории появится. Дополнение `packages/core/src/genome/quantize.ts` (`nicheFeatures`, `quantizeForNiche`; сам файл вместе с `quantizeForVisual` и `visualKey` заводит T-0.2.2), `packages/core/src/evolve/kmeans.ts` (`kmeans`, `centroidsOf`, `matchNiches`, `assignNiches`, `nicheCount`); дополнение `packages/core/src/rng/helpers.ts` (`weightedPick` — первый пользователь здесь); дополнение `packages/core/test/evolution.test.ts` (файл заводит T-0.3.4).

Контракт. `nicheFeatures(content, g: Genome): Int32Array` — 17 признаков в промилле в порядке §8.9; `quantizeForNiche(features: Int32Array): Int32Array` — корзины по D95; `weightedPick(rng: Rng, cum: Int32Array, n: number): number` — ровно один вызов `int()` по кумулятивной сумме, тай-брейк при равных границах — меньший индекс; живёт рядом с `signedPermille` и `pickDistinct`, чтобы весь контракт числа розыгрышей D79 лежал в одном месте (T-0.3.7 зовёт эту же функцию и своей копии не заводит); `kmeans(features: Int32Array, k: number, iterations: number, rng: Rng): { assign: Uint8Array; centroids: Int32Array }`; `centroidsOf(features, assign, k): Int32Array`; `matchNiches(next: Int32Array, prev: Int32Array | null): Uint8Array`; `assignNiches(content, pop: Population, prevCentroids: Int32Array | null, budget, rng): { centroids: Int32Array; newNiches: number[] }` — пишет `pop.niches`; `nicheCount(pop): number`.

Готово, когда. `pnpm vitest run packages/core/test/evolution.test.ts -t "ниши детерминированы"` — два прогона одного сида дают одинаковые `niches` и одинаковые центроиды; популяция из двух явно разных штаммов даёт два непустых кластера.

Не входит. Кластерная и фенотипическая энтропии, мягкие меры, слияние центроидов и детектор вырождения — T-0.8.3. Имя ниши по D115 — T-0.4.1. Расширение таблицы корзин на 13 генов фаз 1–2 — T-1.12; сама функция `quantizeForVisual` — T-0.2.2 (§7.6 объявляет `Phenotype.visualKey` через неё, поэтому она стоит вместе с фенотипом на дне 2).

Грабли. Центроиды прошлого поколения не хранит ни `Population`, ни формат реплея, а стабильные id требуют сопоставления с ними. Выход без нового поля: цикл k-means обязан заканчиваться пересчётом центроидов — тогда прошлые точно восстанавливаются из `genomes` и `niches` прошлой популяции, и реплей остаётся воспроизводимым. Второе: D79 — первый центроид берётся одним розыгрышем по размеру популяции, каждый следующий — одним розыгрышем по кумулятивной сумме квадратов расстояний (через `weightedPick`). Третье — открытый вопрос, который эта задача решить не может и не имеет права: §8.9 задаёт нормировку только для шести признаков из семнадцати (остальные одиннадцать — три стойкости, `resist_signal`, `tower_fear`, `decoy`, `swarm`, `burrow`, `camouflage`, `spores`, `toxin`), и не задан тай-брейк жадного сопоставления `matchNiches` при равных расстояниях центроидов. Делитель — правило про игру: до ответа его выбирать нельзя, вопрос стоит в разделе «Требует решения до начала» общей части.

### T-0.3.6 · Отбор μ+λ, шаг поколения, общий конвейер
**Ядро:** да · **ч:** 1,75 · **После:** T-0.3.4, T-0.3.5 · **Открывает:** T-0.3.7, T-0.4, T-0.6, T-0.8.3

Что и зачем. Отбор — единственное место, где штамм «помнит» оборону; шаг поколения связывает пять готовых кусков в тот порядок, от которого зависит хэш. Здесь же объявляется `DiversityState`, чтобы день 8 наполнял его телами, не меняя ни одной сигнатуры задним числом.

Спецификация. GDD §8.7 — квоты ниш, добор лучшими глобально, куда ложатся элита и потомки. D89 — тай-брейк во всех сортировках отбора. §8.8 и §8.17 — псевдокод `evolve` дословно, включая правило «`elite[i]` кладётся в слот `i`». §8.2 — порядок шести шагов конвейера поколения. D26 — зачем это правило слотов нужно картам. §8.10 — что за состояние держит `DiversityState` (двухпоколенная память мягкого давления); тела мер — T-0.8.3. **Решения владельца 2026-09-10: D202** (`completedWave` против `targetWave`), **D208** (инвариант бюджета оценки) и **D210** (план замещения иммигрантами вычисляется до шага объяснения). `GenerationResult` несёт `waveSpec`, шестой шаг конвейера вызывается уже на дне 3, карты до дня 4 пусты.

В репозитории появится. `packages/core/src/evolve/select.ts` (`select`), `packages/core/src/evolve/evolve.ts` (`evolve`), `packages/core/src/evolve/generation.ts` (`stepGeneration`, `GenerationResult`), `packages/core/src/evolve/diversity.ts` — файл заводит эта задача и кладёт в него только `DiversityState` и `emptyDiversity()`; дополнение `packages/core/test/evolution.test.ts` (файл заводит T-0.3.4).

Контракт. `select(population, fitness: Fitness[], niches: Uint8Array, budget): Int16Array` — 16 слотов; `evolve(population, fitness, elite: Int16Array, budget, wave, rng, diversity: DiversityState): { population: Population; fitness: Fitness[] }`; `stepGeneration(content, layout, arsenal: Arsenal, pop, prevCentroids, wave, budget, difficulty: DifficultyId, evalBudget, rng, masterSeed, generation, diversity: DiversityState): GenerationResult` с полями `population`, `fitness`, `elite`, `centroids`, `cards`, `waveSpec`. `diversity` стоит последним параметром обеих функций с дня 3: в фазе дня 3 состояние пустое (`emptyDiversity()`), мягкое давление выключено, а T-0.8.3 дописывает тела и сигнатур не трогает; модульная переменная сломала бы параллельные забеги и реплей. `generation.ts` — файл сверх дерева GDD §17.1: конвейер §8.2 нужен трём вызывающим (тест дня 3, `sim-cli`, Worker дня 6), и три копии порядка шагов разойдутся. Параметр `difficulty` вписан сюда задачей T-0.3.7: шестой шаг умножает бюджет волны на множитель сложности (§11.4), а D213 запрещает скрытое умолчание сложности в ядре. Стоит он в середине подписи, и это безопасно только потому, что соседние типы разнородны — перестановку ловит компилятор.

Готово, когда. `pnpm vitest run packages/core/test/evolution.test.ts -t "элита занимает слоты 0-15"` — после `evolve` первые слоты заняты элитой с сохранённой оценкой, остальные — потомками с пометкой «не оценён», по три потомка на родителя, `parentIndex` указывает на слот родителя.

Не входит. Шаг `explain` внутри `stepGeneration` — T-0.4.4, до него список карт пуст. Тела мягких мер (`entropyPermille`, `phenoEntropyPermille`, `softPressureActive`, `smallestNiche`, `degenerateArmed`) и иммигранты — T-0.8.3: здесь заводится только тип состояния и его пустое значение. Триггеры fallback — T-0.9.4.

Грабли. D89 — во всех сортировках отбора вторичный ключ обязателен: при равных оценках берётся меньший индекс слота. И правило §8.17 «`evolve` кладёт `elite[i]` в слот `i`» ломать нельзя: `composeWave` находит геном карты по этому слоту без поиска (D26), а карт на дне 3 ещё нет — значит нарушение всплывёт только на дне 4.

### T-0.3.7 · Бюджет биомассы и состав волны
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.6, T-0.2.3 (`WaveSpec`, `MutationCard`), T-0.2 · **Открывает:** T-0.3.9, T-0.6, T-0.8.4

Что и зачем. Превращает популяцию в волну, которую можно прогнать и измерить: без `composeWave` кривая утечки из критерия приёмки не строится.

Спецификация. GDD §11.4 — формула бюджета волны и множитель сложности. §8.11 — доли ниш по рангу, порядок четырёх шагов, правило «группу урезать, а не пропускать». §8.17 — псевдокод `composeWave` дословно, **в редакции D200** (обязательная группа карты не обнуляется, обе выборки ограничены общим бюджетом). D98 — `delayTicks` абсолютен от начала волны, порядок обхода групп. §7.7 — волна 1 не зависит от популяции. D149 — в фазе 0 чемпион не выпускается. **Решения: D200** (обязательная группа карты не обнуляется) и **D210** от 2026-09-10 (заполнение ниши выбирает среди помещающихся геномов; `wildTypeWave` получает генератор; `spent` считает и обещанные группы; хвост дикого типа разрешён).

В репозитории появится. `packages/core/src/compose/biomass.ts` (`biomass`, `biomassDiff`), `packages/core/src/compose/compose.ts` (`composeWave`, `wildTypeWave`, `assignEntrances`, `assignDelays`, `buildChampion`); дополнение `packages/core/test/evolution.test.ts` (файл заводит T-0.3.4). Оба файла и три функции — `biomass`, `assignEntrances`, `assignDelays` — уже написаны T-0.3.4: её вынудили к этому `B_eval` и D207. Эта задача их не переписывает, а дополняет остальными именами.

Контракт. `biomass(tuning, wave): number` — базовый бюджет волны, ровно в той форме, в какой его зовёт §8.17; `biomassDiff(tuning, wave, difficulty): number` — он же с множителем сложности (§11.4); объявляются обе здесь, T-0.8.1 их не заводит. `composeWave(content, population, fitness, cards: MutationCard[], wave, biome, biomassBudget, budget: MutationBudget, rng): WaveSpec` — ставит `fallback: false` (§8.17); восьмым параметром идёт бюджет мутаций, потому что доли ниш ключуются числом ниш, а D209 запрещает выводить его из разметки популяции — брать `k` больше неоткуда; канон C6 и §8.17 объявляли подпись без него, потому что написаны до D209; все четыре объявления приведены к D209 проходом 2026-09-16. `wildTypeWave(content, biome, biomassBudget, rng): WaveSpec` — генератор четвёртым по D210 («`wildTypeWave` получает генератор и пользуется общими функциями назначения входов и задержек»), §8.17 его уже даёт; `assignEntrances(groups, biome, rng): void`; `assignDelays(groups, biome, tuning): void`; `buildChampion(...): undefined` — заглушка по D149. Взвешенная по приспособленности выборка из μ-элиты (§8.11) зовёт `weightedPick` из T-0.3.5 и своей копии не заводит. Типы `WaveSpec` (вместе с полем `fallback`, §17.5) и `MutationCard` объявлены T-0.2.3, здесь не объявляются.

Готово, когда. `pnpm vitest run packages/core/test/evolution.test.ts -t "волна 1 не зависит от популяции"` — состав первой волны совпадает с §7.7 при любой популяции; и в том же файле «сумма стоимостей групп не превышает бюджет волны» и «геном из карты всегда присутствует в `WaveSpec.groups`» — инвариант C13 и §17.9, который день 3 и закрывает (D200).

Не входит. Чемпион и босс-волны — T-1.4. Ограничение доли приманок — фаза 2 (ген заперт). Fallback-состав из пресетов и `fallback: true` — T-0.9.4. Полная таблица бюджетов на 20 волн — T-1.4.

Грабли. Доли ниш живут в таблице §8.11 (подтверждены §8.18) и в процентах, потому что §8.17 делит на сто; в стартовом `tuning.json` §24.3 на их месте плоский массив, не совпадающий ни с одной строкой таблицы — верить таблице. Второе: группа, не влезающая в остаток доли ниши, урезается до целого числа существ, а не пропускается (§8.11, шаг 2) — иначе дорогая элита никогда не попадает в младшие доли. Третье и самое дорогое (D200): у **обязательной** группы генома карты пол равен единице после обоих ограничений — и доли ниши, и потолка приманок, — потому что C5 правило 5 говорит «не пропускается и не обнуляется». Такая группа вправе превысить долю своей ниши, но не бюджет волны, и обе выборки ограничены `min(остаток доли, бюджет − потрачено)`. Псевдокод до D200 ронял `max(1, …)` и игнорировал возврат `false` у цикла обещаний; на «Пандемии» (k = 5) доля младшей ниши меньше потолка стоимости существа на **каждой** волне 2–20, так что старое прочтение ломало обещание карты не в углу, а в норме.

### T-0.3.9 · Тест свойства эволюции: первая половина критерия
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.7 · **Открывает:** T-0.4, T-0.6

Что и зачем. Главная проверка дня: эволюция обязана пробивать неизменную оборону. Она снимается тестом на `stepGeneration` и бота не требует; вторая половина критерия («не обязана пробивать меняющуюся») снимается на дне 8 (T-0.8.7), где есть бот, доход и команда прогона.

Спецификация. `ANTIGEN_PLAN.md` §2, строка T-0.3 — критерий приёмки дословно; его вторая половина по решению о стыках переносится в «Готово, когда» T-0.8.7 и требует одной строки правки плана §2 по протоколу `antigen-docs`. GDD §19.2 — та же пара порогов с пояснением, что «конфигурация дня 3» — это `outbreak`, а второй порог берётся на `carrier`. §17.9, строка «Свойства эволюции» — полная цель и оговорка, что день 3 принимает смягчённый порог. §18.2 — чем считается утечка. **Решение владельца 2026-09-10: D211** — критерий состоит из двух проверок, контрольная ветка сравнивает эволюционировавший состав с замороженным на held-out сидах, расстановка калибруется после сборки исполнителя.

В репозитории появится. `packages/core/test/evolution-property.slow.ts` — обе проверки критерия; `packages/core/test/fixtures/evolution-line.ts` — оснастка линии (`evolutionLine`, `freezeGeneration`, `checkFrozen`, наборы сидов, медиана и парный эффект); `vitest.slow.config.ts` и скрипт `test:slow` в корневом `package.json`; `fixtures/layouts/static-bloodstream.json` — та самая неизменная расстановка; дополнение `packages/core/test/evolution.test.ts` — быстрые тесты самой оснастки (единица утечки, заморозка, медиана, наборы сидов, содержимое расстановки). Критерийные проверки лежат ОТДЕЛЬНЫМ файлом, а не в `evolution.test.ts`, потому что «Грабли» ниже требуют держать их вне обычного `pnpm test`, а через одну конфигурацию это несовместимо: `passWithNoTests: true` в `vitest.config.ts` (несущий флаг, без него падает любой прогон одного файла) заставил бы фильтр по имени молча выбрать ноль тестов и выйти с кодом 0.

Контракт. Фикстура — `Layout` на биоме `bloodstream` в форме §17.5; читает её только этот тест. Отдельным файлом она остаётся сознательно: `protoLayout` из T-0.2.6 отвечает на вопрос «эталонная расстановка четырёх прототипных башен», а здесь нужна расстановка, держащая утечку в нижней границе, — это другой вопрос и он про баланс. Тест гоняет двенадцать поколений полного конвейера `stepGeneration` на одном сиде и сравнивает утечку первого и последнего поколения.

Готово, когда — **две проверки, а не одна** (D211), и обе снимаются одной командой `pnpm test:slow` (около трёх минут). Первая: тест «Против статичной расстановки утечка растёт с ≤5 % до ≥30 % за 12 поколений» зелёный — она показывает, что полный конвейер работает и достигает заявленной кривой давления. Вторая, без которой первая ничего не доказывает: `-t "Эволюционировавший состав бьёт замороженный на контрольных сидах"` — тот же бюджет, та же расстановка, сиды, не участвовавшие в отборе; наряду с медианами выписываются разброс и парная разница между ветками. Объём — тридцать два независимых запуска с заранее зафиксированными сидами. Порядок: сперва собран исполнитель, затем расстановка подобрана на калибровочных сидах, заморожена и проверена на контрольных; подбирать расстановку и контрольные сиды одновременно запрещено. Полученные значения выписываются в запись дня.

Не входит. Вторая половина критерия (`--difficulty outbreak` даёт ≤30 %, `--difficulty carrier` — ≤15 %) — T-0.8.7. Доход, бот `dense`, `runBots` и команда `sim-cli bots` — T-0.8.4, T-0.8.5, T-0.8.6; бота `static` не существует ни на одном дне. Полный порог ≥40 % и прогон на трёх биомах — T-2.27. Медиана по ста прогонам и три сложности разом — T-0.8.7 (метод задан D133). Постановка теста в CI — после T-0.8.7: пока он слишком долгий.

Грабли. Отсутствие готовой расстановки блокирует приёмку этой карточки, но **не** написание остальных систем дня 3 (D211). Расстановку не выбирают, а **калибруют**: D211 задаёт процедуру — сперва собран исполнитель, затем подбор на калибровочных сидах, заморозка, и только потом контрольный набор, — поэтому прежняя оговорка «до ответа владельца фикстура не заполняется» снята им же. Правило отбора расстановки и приметы замороженного файла записаны D219; координаты живут только в файле, и перекалибровка после смены ручек идёт по тому же правилу без нового решения. Второе: тест прогоняет двенадцать поколений полной оценки, это минуты — держать его вне обычного `pnpm test` по тегу, иначе день 4 будет ждать на каждом запуске.

## День 4 — Объяснения: атрибуция, карты, i18n (T-0.4, 5 ч)

> **Часы дня не сошлись с планом: 5,75 ч разбиения против 5 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


День превращает числа эволюции в то, ради чего затеян весь прототип: три карты «что изменилось, почему и чем ответить». Ядро отдаёт только `{ template, params }`, текст живёт в `packages/content/i18n` — поэтому день заканчивается не картинкой, а снапшот-тестом формулировок. Область трёх бывших блокеров H01–H03, закрытых D113 (единая `GroupTelemetry`, 26 полей после D216), D114 (сигнатура с `layout` и `arsenal`) и D115 (правило имени линии); проза §8.14 и псевдокод §8.17 читаются вместе с каноном C6 — это два описания одного алгоритма разной полноты. Ссылки «C13» в исходной редакции этих карточек (и в отчёте готовности фазы 0, H01 и Y05) указывали не туда: C13 — «Техническая архитектура», а объявления `MutationCard`, `CounterHint`, «Формулы плейсхолдеров» и «Выбор шаблона» живут в C6 «Эволюция».

### T-0.4.1 · Атрибуция, имя линии, ориентир, контрмеры
**Ядро:** да · **ч:** 1,5 · **После:** T-0.2.3 (`GroupTelemetry`, `MutationCard`), T-0.2 (`Layout`), T-0.3.3 (`Population`), T-0.3.5 (признаки ниш) · **Открывает:** T-0.4.2, T-0.4.3, T-0.8.5 (бот `dense` читает `counterHints`)

Что и зачем. Появляется слой «кто виноват»: из телеметрии группы вынимаются башня, маршрут и доля, номер ниши превращается в имя линии, а колонка контрмер §7.3 — в подсказки ответа. Без него шаблоны нечем заполнять, а карта остаётся числом.

Спецификация. Канон C6 «Формулы плейсхолдеров» — индексы массивов телеметрии (башни по `Layout.towers`, маршруты по `routeTag`, ориентиры по `landmarks` биома); C6 плюс D113 и D216 — единый тип `GroupTelemetry` из 26 полей, объявлен T-0.2.3 и здесь не переобъявляется (вариант §17.5 не используется: в нём нет `deathsByTower` и `leakByRoute`, а `killed` и `leaked` объявлены дважды — дефект документа); D115 — правило имени ниши: признак с максимальным нормированным отклонением центроида от дикого типа, при равенстве меньший индекс признака, при отклонении < 100 ‰ — `niche.generic.name`; D148 — ближайший ориентир по квадрату расстояния до прямоугольника, при равенстве — идущий раньше в `landmarks`; GDD §8.14 (абзац про `counterHints`) — правило выбора контрмеры; §8.9 — семнадцать признаков ниш и их нормировка.

В репозитории появится. `packages/core/src/explain/attribution.ts`: тип `Arsenal` и функции `attribute`, `nicheName`, `nearestLandmark`, `counterHints` (типы `Attribution` и `CounterHint` заводит T-0.2.3 рядом с `MutationCard`). Тесты — в новом `packages/core/test/explain.test.ts` (файл заводит эта задача, T-0.4.2, T-0.4.3 и T-0.4.4 его дополняют).

Контракт. `interface Arsenal { unlocked: readonly string[]; placed: readonly string[] }` — id с префиксом пространства (D37), состав задан D114, форма записи выбрана мной. `attribute(tel, layout, biome): Attribution` → `{ tower?: string; route?: number; share: number }`: башня с максимумом `deathsByTower`, маршрут с максимумом `leakByRoute`, ничья — меньший индекс; `share` — доля, единица в документах не задана, беру промилле, чтобы не терять точность до округления D127 в `buildParams` (умолчание). `nicheName(population, content, niche): string` → id вида `niche:<признак>` (D115); центроид ниши — среднее нормированных признаков её геномов в популяции (определение k-means, §8.9). `nearestLandmark(biome, x, y): string` → id ориентира. `counterHints(content, gene, attribution, layout, arsenal): CounterHint[]` (1–2); типы `Attribution` и `CounterHint` объявлены T-0.2.3 рядом с `MutationCard` (`CounterHint = { id: string; kind: 'tower' | 'upgrade' | 'vaccine' | 'zone' | 'action'; available: boolean; reason?: 'locked' | 'placed' }` — дословно из канона C6; `reason` есть тогда и только тогда, когда `available = false`, D232), здесь они только наполняются.

Готово, когда. `pnpm vitest run packages/core/test/explain.test.ts -t "Атрибуция и имена"` зелёный: популяция из одного дикого типа даёт `niche:generic` (отклонение центроида ниже порога D115), клетка внутри прямоугольника `north_channel` даёт этот ориентир, а `counterHints` для гена, чьи контрмеры все стоят на поле, возвращает запись с `available = false`.

Не входит. Заполнение плейсхолдеров — T-0.4.3; отбор трёх карт — T-0.4.4; контрмеры-вакцины и улучшения (в фазе 0 их нет) — T-1.14 и T-1.16.

Грабли. Канон C6 объявляет `MutationCard` с `counterHints[]`, `delta` и `attribution`, а GDD §17.5 — сокращённый тип с `counterHint: string`; по старшинству источников берётся канон, и тип объявляет T-0.2.3. Индекс башни в телеметрии — позиция в `Layout.towers`, а не слот в `SimState`. Признак «не стоит на этом маршруте» проверяем только у карт с `attribution.route`; у остальных остаётся условие «не куплена». Знаменатель `share` задан D231 — сумма того же массива. Одно правило про игру задачей не решается: что возвращает `attribute`, когда группа не утекла ни разу и телеметрия нулевая (пункт 33); арифметика при этом уже определена — нулевая сумма даёт долю 0. До ответа снапшоты дня 4 не фиксируются. Третья — источник точки для `{landmark}` — была заявлена этой карточкой как незаданная и СНЯТА разведкой дня 4: точка есть, это клетка башни, которую называет шаблон: атрибутированной у `T_RESIST`, башни зоны у `T_SPEED` (канон C3, примеры §9.1, разведено D242), и она лежит в `Layout`, который D114 в сигнатуру добавил; подробности — пункт 41. Правило второй контрмеры задано D232: следующая после первой, проходящая те же два условия, иначе просто следующая по списку, недоступной; недоступность несёт причину `locked` или `placed`. Знак отклонения в правиле имени линии задан D235: берётся разность, а не модуль, и признак, ушедший вниз от дикого типа, имени не даёт. Правило «`routeTag` → ориентир» задано D233 и проверяется при загрузке контента.

### T-0.4.2 · Оснастка: фикстура входа карт
**Ядро:** да (файл лежит в `packages/core/test` и подчиняется тем же запретам) · **ч:** 0,75 · **После:** T-0.4.1, T-0.2.6 (`protoLayout`), T-0.3 · **Открывает:** T-0.4.4

Что и зачем. Снапшоты формулировок нужно чем-то кормить: фикстура прогоняет сид через `evaluate` → ниши → `select` дня 3 и отдаёт готовый вход `explain`. Она же доказывает, что вход воспроизводим, иначе снапшот будет мигать не из-за карт.

Спецификация. GDD §8.2 — порядок конвейера `evaluate → kmeans → select → explain`; §8.17 — сигнатуры `evaluate` и `select`; §17.3 — именованные потоки `stream(master, ...)`; §5.4 и §24.3 — карта `bloodstream` и её `landmarks`; §6.2 — стартовый арсенал без меты; D114 — что `explain` принимает `layout` и `arsenal`; T-0.2.6 — `protoLayout`, единственный алгоритм эталонной расстановки прототипа.

В репозитории появится. `packages/core/test/fixtures/explain-input.ts` (`ExplainInput`, `buildExplainInput`); дополнение `packages/core/test/explain.test.ts` (файл заводит T-0.4.1) — тест воспроизводимости.

Контракт. `buildExplainInput(seed: number): ExplainInput`, где `ExplainInput = { content: ContentIndex; layout: Layout; arsenal: Arsenal; population: Population; fitness: Fitness[]; elite: Int16Array; wave: number }`. Расстановка берётся готовой из `protoLayout(content, biome)` (T-0.2.6) — своих клеток фикстура не прячет и второй копии алгоритма не заводит; `arsenal.unlocked` — стартовый арсенал §6.2, `placed` — id поставленных башен из того же `Layout`. Функция чистая: тот же сид — тот же вход.

Готово, когда. `pnpm vitest run packages/core/test/explain.test.ts -t "Вход карт воспроизводим"`: два вызова с одним сидом дают побайтово равные `genomes`, `niches`, `parentIndex`, `mutatedGenes` и `elite`, а также равные `fitness[i].value`.

Не входит. Бот-строитель `dense` как источник расстановки — T-0.8.5; полный забег и карты в UI — T-0.6.4 и T-0.6.5; фаззинг корпуса сидов — T-0.9.2.

Грабли. Фикстура берёт случайность только из потоков ядра (§17.3): `Math.random`, `Date` и `performance` запрещены ESLint на всём `packages/core/**`, включая тесты, и `eslint-disable` не действует. Сигнатура `evaluate` спора больше не составляет: дефект Y03 решён журналом (D93), T-0.3.4 принимает `budget: EvalBudget`, и фикстура зовёт именно эту форму. Значения `tuning.json` калибруются на дне 8 (T-0.8.7) — снапшоты придётся переснять, это ожидаемо.

### T-0.4.3 · Шаблоны `T_*` и плейсхолдеры
**Ядро:** да · **ч:** 1,5 · **После:** T-0.4.1 · **Открывает:** T-0.4.4, T-0.4.5

Что и зачем. Пятнадцать идентификаторов шаблонов, правило «ген → шаблон» и формулы плейсхолдеров. Это граница языка: дальше ядро не идёт, текст собирает `apps/game/src/i18n`.

Спецификация. GDD §8.14 — таблица пятнадцати шаблонов с их плейсхолдерами и абзац формул; канон C6 «Выбор шаблона» — отображение gene id → `T_*` и поведенческая ветка; C6 «Формулы плейсхолдеров» — `{survive_share}`, `{sec}`, `{choke_name}` и остальные, с указанием полей телеметрии (`GroupTelemetry` объявлена T-0.2.3); D127 — доли считаются целыми процентами через `roundHalfUp` (заведена T-0.1.9), `{sec}` — в десятых; D128 — в `params` кладутся только id с префиксом и числа; §24.3 `gene.schema.json` — поле `template` у гена.

В репозитории появится. `packages/core/src/explain/templates.ts`: `TEMPLATE_IDS`, `TEMPLATE_PLACEHOLDERS`, `pickTemplate`, `buildParams`; тесты — дополнение `packages/core/test/explain.test.ts` (файл заводит T-0.4.1).

Контракт. `TEMPLATE_IDS: readonly string[]` — пятнадцать идентификаторов в порядке таблицы §8.14. `TEMPLATE_PLACEHOLDERS: Record<string, readonly string[]>` — имена плейсхолдеров каждого шаблона; это единственное место, где список живёт в коде, и его сверяет тест T-0.4.5. `pickTemplate(content, gene: number, seenBehaviors: number): string` — по `content.genes[gene].template`, поведенческая ветка по маске `seenBehaviors` (D126). `buildParams(cand, population, fitness, attribution, biome, content, layout): Record<string, string | number>` — возвращает ровно набор `TEMPLATE_PLACEHOLDERS[template]`; `layout` обязателен: `{landmark}` считается от клетки той башни, которую называет карта — атрибутированной у `T_RESIST`, башни зоны у `T_SPEED` (канон C3, D148, D242), а координаты башен лежат только в `Layout.towers`. Арсенал не нужен: плейсхолдера `{counter}` не существует, блок «Чем ответить» панель собирает из `counterHints[]` (D230); строковые значения — только id с префиксом.

Готово, когда. `pnpm vitest run packages/core/test/explain.test.ts -t "Шаблоны"`: у каждого из восьми генов прототипа `pickTemplate` даёт шаблон из таблицы канона C6, а ключи `buildParams` совпадают с `TEMPLATE_PLACEHOLDERS[template]` без лишних и без пропусков.

Не входит. Параметры `T_ARMOR`, `T_STAT`, `T_RESIST_SIGNAL`, `T_FEAR` — T-1.9; `T_BEHAVIOR_NEW`, `T_BEHAVIOR_MORE`, `T_DECOY` — T-2.6; `T_CHAMPION` — в фазе 0 чемпион не выпускается (D149). Носитель маски `seenBehaviors` — состояние забега (T-0.6) и снапшот реплея (T-0.10).

Грабли. `gen` равен `population.generation + 1`: `explain` работает до `evolve`, а карта показывается в `build` следующей волны (§8.2 «одно поколение на волну», §8.4 «Поколение 1 → 2 — после первого `evaluate`», §9.3 анимация «Поколение N → N+1»); `MutationCard.id = w{wave}-e{eliteIndex}` (D26) берёт ту же волну. В фазе 0 `path_preference` и `choke_pause` — поведенческие гены, но берут свои шаблоны `T_ROUTE` и `T_CHOKE`: `T_BEHAVIOR_*` план относит к T-2.6. Шаблон — текст блоков «Что изменилось» и «Почему», а не вся карта: заголовок и «Ответ: …» собирает панель, плейсхолдера `{counter}` не существует (D230). Представление `{sec}` задано D236 (целые десятые из ядра, дробь печатает `t()`, знаменатель `20 × telemetry.count` и ни разу не `× seeds`), единицы `{value_pct}` и `{delta_signed}` — D238 (`pct(x) = roundHalfUp(x × 100)`; «п. п.» у изменения гена-доли, «%» у значения). `{route_name}` берётся по D233 — единственный ориентир вида `route`, все клетки которого несут этот тег; проверку соответствия при загрузке заводит эта же карточка в `loadContent`. До ответа снапшоты дня 4 не фиксируются.

### T-0.4.4 · `explain`: три карты, закрепление, снапшоты
**Ядро:** да · **ч:** 1 · **После:** T-0.4.2, T-0.4.3 · **Открывает:** T-0.6.5 (панель `mutation_preview`), T-0.8.4 и T-0.8.5 (раннер и бот читают карты), T-0.10.5 (реплей)

Что и зачем. Собирается сама функция дня и снапшот-тест, который и есть критерий приёмки: «Карты детерминированы из телеметрии; юнит-тесты формулировок (снапшоты)».

Спецификация. GDD §8.17 — псевдокод `explain` дословно: кандидаты по `parentIndex ≥ 0`, `score`, сортировка с тай-брейком, `must` для поведенческого гена, `usedGene` и `usedNiche`; §8.14 — правило трёх карт и формула атрибуции; D114 — сигнатура с `layout` и `arsenal`; D125 с уточнением D227 — что именно делает `consolidation` при нехватке кандидатов: ген берётся среди тех, кого нет в `usedGene`, ниша и ген дописываются каждый в свой набор, при исчерпании ниш берётся следующий по `value` элит той же ниши, а если не хватило и их — явная ошибка вместо укороченного массива; канон C6 — объявление `MutationCard` (тип заводит T-0.2.3, здесь он только наполняется); D26 — `id` карты и `eliteIndex`.

В репозитории появится. `packages/core/src/explain/explain.ts` (`explain`, `consolidation`); реэкспорт `explain`, `MutationCard`, `Arsenal` в `packages/core/src/index.ts`; `packages/core/test/__snapshots__/explain.test.ts.snap`; дополнение `packages/core/test/explain.test.ts` (файл заводит T-0.4.1).

Контракт. `explain(population: Population, fitness: Fitness[], elite: Int16Array, content: ContentIndex, layout: Layout, arsenal: Arsenal, wave: number): MutationCard[]` — ровно три карты. Седьмой параметр `wave` — целевая волна `w+1`, та же, что получает `composeWave`: без неё не собрать `MutationCard.id` по D26 (D228). `MutationCard` как в каноне C6: `{ id, eliteIndex, gen, niche, gene, delta, template, params, attribution, counterHints }` — объявлен T-0.2.3 рядом с `WaveSpec`, эта задача его не переобъявляет.

Готово, когда. `pnpm vitest run packages/core/test/explain.test.ts -t "Карты детерминированы из телеметрии"`: карты на фикстуре T-0.4.2 совпадают со снапшотом, повторный вызов с тем же входом даёт тот же массив, ни ген, ни ниша не повторяются между картами, вход с одним кандидатом даёт две карты `T_CONSOLIDATE` из разных ниш, а вход, где неиспользованных ниш и элит не осталось, роняет `explain` явной ошибкой, а не возвращает меньше трёх карт (D227).

Не входит. Показ карт и подсветка контрмеры в магазине — T-0.6.5 и E1.5; карта чемпиона — E1.2 (D149); карты из `mutationPool` при fallback — T-0.9.4; «обещание карты» в составе волны — T-0.3.7 (`composeWave`).

Грабли. Тай-брейк сортировки `b.score − a.score`, затем `a.gene − b.gene`, затем `a.child − b.child` обязателен: без него два прогона дают разные карты. `Set` из псевдокода нельзя обходить (§17.2) — только `has`. Снятие заглушки `const cards: MutationCard[] = []` в `stepGeneration` (T-0.3.6) требует, чтобы та получила `arsenal`: `explain` требует его по D114, а в сигнатуре шага поколения его нет — целевая волна там уже есть. То же у сообщения `evolve` протокола Worker (канон C13). `consolidation` вызывается в цикле и обязан дописывать нишу и ген в `usedNiche` и `usedGene`, иначе три вызова вернут одну и ту же карту (D125, уточнён D227: в исходной записи решения набор `usedGene` потерялся, и карточка была права, а канон — нет).

### T-0.4.5 · i18n RU/EN и тест паритета
**Ядро:** нет (кроме теста сверки, который живёт в проекте `core`) · **ч:** 1 · **После:** T-0.4.3 · **Открывает:** T-0.5.7 (`t(key, params)`), T-0.6.5 (панель карт), T-1.10 (загрузчик и смена языка)

Что и зачем. Строки, из которых собирается видимый текст карты, и тест, который валит CI при расхождении RU и EN или при плейсхолдере, которого нет в таблице §8.14.

Спецификация. GDD §14.6 — пути файлов, формат ключа `namespace.entity.field`, запрет конкатенации и точный список того, что сверяет Vitest; §8.14 — тексты пятнадцати шаблонов RU дословно; D146 — EN-строки `card.T_*` пишутся в тот же день, плейсхолдеры копируются механически; D128 — пространства `landmark.*`, `niche.*`, `damage.*`, `behavior.*`; §6.1, §6.2, §7.3 — RU-имена типов урона, башен и генов.

В репозитории появится. `packages/content/i18n/ru.json`, `packages/content/i18n/en.json`, `packages/content/test/i18n.test.ts` и снапшот значений `packages/content/test/__snapshots__/i18n.test.ts.snap` (паритет ключей и плейсхолдеров ru и en), `packages/core/test/i18n.test.ts` (сверка плейсхолдеров с `TEMPLATE_PLACEHOLDERS`).

Контракт. Ключи: `card.T_*` (пятнадцать), `card.header`, `card.counter.one`/`card.counter.two`, `counter.locked` («откроется в исследованиях») и `counter.placed` («уже стоит: ещё одну или перенесите») — две причины недоступности по D232; ключи формы по D239 — `tower.<id>.gen`, `landmark.<id>.gen`/`.ins`/`.acc`, `gene.<id>.acc`, `damage.<type>.gen`, у которых EN повторяет строку `.name`; — заголовок и блок «Чем ответить» панели, которые по D230 живут отдельными ключами именно затем, чтобы обратная смена решения была переносом строк, а не написанием новых; `tower.<id>.name` (четыре башни прототипа), `gene.<id>.name` (восемь генов прототипа), `damage.<type>.*`, `niche.<признак>.name`, `landmark.<id>.name` биома `bloodstream`, `behavior.<ген>.hint`. `ru.json` — источник истины; `en.json` держит те же ключи и те же плейсхолдеры. Значения — готовые строки без сборки в коде.

Готово, когда. Зелены оба: `pnpm vitest run packages/content/test/i18n.test.ts -t "наборы ключей ru и en совпадают"` и `pnpm vitest run packages/core/test/i18n.test.ts -t "плейсхолдеры card.T_ совпадают с таблицей"`; удаление одного ключа из `en.json` роняет первый, лишний плейсхолдер в `ru.json` — второй. Второй фильтр отбирает ВСЕ одиннадцать тестов своего файла — они названы одним префиксом и принадлежат этой же карточке; звёздочки в имени нет намеренно: `-t` у Vitest — регулярное выражение, и метасимвол в имени теста отбирает не то, что написано.

Не входит. Функция `t(key, params)`, `Intl.PluralRules` и `Intl.NumberFormat` — T-0.5.7 (§14.6); смена языка на лету и её тест — T-1.10; полный EN-проход — E3.2; строки генов, башен и вакцин фаз 1–2 — вместе с их контентом.

Грабли. `{damage_type_ru}` стоит в родительном падеже («меньше урона от огня», §8.14), а §6.1 даёт именительный («Огонь»): значение ключа `damage.*` для этого шаблона — форма родительного падежа, иначе понадобится конкатенация, запрещённая §14.6 (выбор ключа мой). Имена линий фазы 0 заданы D229, английские — D240, согласование в шаблонах — D239. Правил про игру, которых не хватало бы `ru.json`, не осталось: день 4 пишет обе раскладки целиком. Двух источников подсказки поведения больше нет: поле `hint { ru, en }` D166 убрал из схемы и из данных, подсказка живёт только ключом `behavior.<ген>.hint` (D128). Ориентиры `bloodstream` названы все шесть — таблица со столбцом RU лежит в каноне C3, и эти ключи пишутся сразу. Без имени остаются восемь признаков ниш фаз 1–2 — по D229 они получат имена вместе со своим контентом, и ключей `niche.*` для них в фазе 0 нет. EN-имена линий и ориентиров — пункт 40.

## День 5 — Представление: PixiJS, воспроизведение events (T-0.5, 8 ч)

> **Часы дня не сошлись с планом: 12,25 ч разбиения против 8 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


Первый стык ядра с внешним слоем: ядро остаётся без DOM и Pixi, а картинка целиком восстанавливается из потока `events` — единственного канала от симуляции к представлению (GDD §17.5 + D116, D117). День заканчивается браузерной проверкой того, что прогон волны в представлении даёт тот же `hashWaveEnd` и тот же поток событий, что и прогон в Node (D129), — то есть оснастка проверки сама является работой дня и в строке плана не заложена.

### T-0.5.1 · Каркас apps/game: Vite, PixiJS 8, React, слои оверлея

**Ядро:** нет · **ч:** 2,5 · **После:** T-0.1.1, T-0.1.10 (`loadContent`, `ContentIndex`) · **Открывает:** T-0.5.2, T-0.5.3, T-0.5.4, T-0.5.5, T-0.5.7, T-0.5.8, T-0.6

Что и зачем. Появляется четвёртый пакет воркспейса: канвас поля и пять DOM-слоёв поверх него. Здесь же воркспейс Vitest получает проект `game`: эта задача — первая, чей критерий его запускает. Всё остальное дня 5 рисует внутрь этих контейнеров, а день 6 вешает на те же слои HUD и карты.

Спецификация. GDD §17.1 — состав `apps/game` и правило «ядро не импортирует DOM и Pixi»; §14.3 — таблица слоёв с `z` и `pointer-events`, формула масштаба канваса вместе с потолком 1,0 и `renderer.resolution = min(devicePixelRatio, 2)`. CSS дан дословно тремя селекторами — `#app`, `#hud` с потомками и `:root`; у `#panel`, `#screen`, `#modal` и `#toast` заданы только колонки `z` и `pointer-events`, и остальной CSS оверлеев пишет этот день. `ANTIGEN_ART.md`, раздел 2.1 — типографика, три файла `woff2` (subset «латиница + кириллица», локально, без `fonts.googleapis.com`) и лицензия SIL OFL 1.1 обеих гарнитур. Таблица «Умолчания по инструментам» — закреплённые версии `vite`, `pixi.js`, React с плагином и `jsdom`, инструмент сабсеттинга, состав воркспейса Vitest (день 1 — три проекта `core`, `content`, `sim-cli`; `game` заводится здесь) и строка про `CREDITS.md`.

В репозитории появится. `apps/game/package.json` (`@antigen/game`; зависимости `pixi.js`, `react`, `react-dom`, D249), `tsconfig.json` (`"jsx": "react-jsx"` и `"lib": ["ES2022", "DOM"]` — корневой `tsconfig.base.json` даёт `lib` без DOM, и `HTMLCanvasElement` из контракта без этого не компилируется), `vite.config.ts` (плагин React), `index.html` (`#app`, `#field`, `#hud`, `#panel`, `#screen`, `#modal`, `#toast`), `src/main.ts` (`bootstrap`), `src/ui/layout.css`, `src/render/app.ts` (`createRenderApp`, `RenderApp`, `fieldScale`, `fieldResolution`), `public/fonts/` (три `woff2`), `test/render-app.test.ts`, `test/setup.ts` (`globalThis.IS_REACT_ACT_ENVIRONMENT = true`: без него React 19 печатает предупреждение про `act(...)` в каждом тесте T-0.5.7); `CREDITS.md` в корне — по строке на каждый `woff2`: имя файла, источник, SIL OFL 1.1, автор гарнитуры (шрифты — первые бинарные файлы репозитория, и строка лицензии заводится вместе с ними, а не на дне 11). Правки: `vitest.workspace.ts` — запись проекта `game` целиком (см. «Контракт»); корневой `package.json` — `jsdom` в `devDependencies` и третий проход скрипта `typecheck`, `tsc --noEmit -p apps/game/tsconfig.json`: корневой `tsconfig.json` включает только `packages/*` и `e2e`, а расширять его `include` каталогом `apps/game/src` нельзя — корневому проекту тогда понадобится DOM в `lib`, а он общий с ядром (один DOM-свободный файл в него всё же приедет: `parity-case.ts` у T-0.5.8).

Контракт. `createRenderApp(canvas: HTMLCanvasElement, biome: BiomeData): Promise<RenderApp>`; `interface RenderApp { app: Application; field: Container; trails: Container; creatures: Container; icons: Container; resize(availW: number, availH: number): void }` — контейнеры перечислены снизу вверх в порядке `ANTIGEN_ART.md`, раздел 4.3. Чистых функций две, и обе проверяются без `Application`: `fieldScale(availW, availH, cellsW, cellsH): number` — формула §14.3 вместе с потолком 1,0, её же зовёт `resize`; `fieldResolution(dpr: number): number` — `min(dpr, 2)` того же раздела. Само поле `renderer.resolution` тестом не проверяется: `Application.init()` под jsdom не поднимается (те же «Грабли», что у T-0.5.3), поэтому число приходит в него готовым из `fieldResolution`, а проверяется функция. `bootstrap(): Promise<void>`: чтение файлов контента через `fetch` и `loadContent` (T-0.1.10) → `createRenderApp` → монтирование UI; ввод-вывод живёт здесь, в ядре его нет (§17.1). Запись проекта `game` в `vitest.workspace.ts` — целиком, а не одним свойством: `{ name: 'game', root: './apps/game', include: ['test/**/*.test.{ts,tsx}'], environment: 'jsdom', pool: 'threads', setupFiles: ['./test/setup.ts'] }`. Окружение `jsdom` нужно сразу (его требуют T-0.5.3, T-0.5.4 и T-0.5.7), глоб с `tsx` — тоже: единственный тест T-0.5.7 лежит в `build-panel.test.tsx`, а при глобе только по `.ts` файл не собирается вовсе и прогон печатает «No test files found» с кодом возврата 0.

Готово, когда. `pnpm vitest run --project game` собирает тесты, и число собранных не ноль — читается строка «N passed», а не код возврата: `passWithNoTests: true` в `vitest.config.ts` отдаёт ноль и на пустом прогоне, поэтому «файл найден» ничего не подтверждает. Дальше `pnpm vitest run apps/game/test/render-app.test.ts -t "масштаб канваса укладывает поле биома в доступную область"` зелёный (проверяются обе ориентации прямоугольника и потолок 1,0), второй тест файла — «разрешение канваса не превышает двух» на `fieldResolution`. `pnpm typecheck` проходит все три прохода, третий — по `apps/game`. Вручную: `pnpm -F @antigen/game dev` открывает страницу без ошибок в консоли.

Не входит. Полосы HUD — T-0.6.5 (`ui/hud.tsx`); §14.1 относит `run_hud` к дням 5–6, но файл закреплён за днём 6. Узкие раскладки §14.7 — E1.5. Service Worker §17.11 — вне фазы 0 (D156).

Грабли. §14.3: на корне `#hud` — `pointer-events: none`, `auto` только на кнопках и полосах; иначе оверлей съедает клики по полю и постройка из T-0.5.7 не работает. `resolution` считается по формуле §14.3, а не берётся голым `devicePixelRatio`. Проект Vitest не откладывается на T-0.5.7: без него `pnpm vitest run apps/game/test/...` даёт «No test files found» уже у следующей задачи. Шрифт без строки в `CREDITS.md` в репозиторий не кладётся — то же правило, что у звуков T-0.11.2, и лицензия проверяется до сабсеттинга, а не после.

### T-0.5.2 · Палитра infographic, поле, башни, барьеры

**Ядро:** нет · **ч:** 1,75 · **После:** T-0.5.1, T-0.1.10, T-0.2.1 (тест схем контента) · **Открывает:** T-0.5.3, T-0.11.1

Что и зачем. Появляется единственный файл цветов игры и отрисовка статики поля: клетки, входы, ядро-орган, четыре силуэта башен прототипа. Дальше на этом фоне живут патогены и призрак постройки. Здесь же — владелец схемы палитры: файл данных и его схема появляются парой.

Спецификация. D139 — перечень ролей `palette.json` и требование схемы; D250 — тело патогена красится ролью «Враг» `#D9532B`, а `oxidative` остаётся янтарным `#E39B1B`; `ANTIGEN_ART.md`, раздел 2.1 — HEX одиннадцати ролей, производные тоны (стенка `#B9AE9B`; `enemyDark` — контур `#1E2430` роли «UI / текст»), силуэты `macrophage`, `neutrophil`, `complement`, `mast_cell` и вид входов и ядра; `docs/art/mockups/palette-infographic.svg` и `docs/art/mockups/mockup-infographic.svg` — фикстуры этих значений: канон C22 требует при расхождении файла и спецификации править файл, поэтому HEX сверяются с ними, а не с памятью; GDD §16 — семантический слой «цвет = тип урона»; §5.1 — типы клеток и их проходимость; §24.3 — форма схемы контента (`$id`, `additionalProperties: false`).

В репозитории появится. `packages/content/data/palette.json`, `packages/content/schema/palette.schema.json`, `apps/game/src/render/palette.ts` (`Palette`, `loadPalette`), `apps/game/src/render/field.ts` (`drawField`, `drawTowers`), `apps/game/test/palette.test.ts`; правка `packages/content/test/schema.test.ts` — новая ветка по образцу `tuning.json`: палитра тоже файл-объект, а не словарь id, и списком `validators` не обходится. Без этой правки критерий «каждый файл data проходит свою схему» зеленеет вхолостую: тест каталог `data/` не обходит, а валидирует три файла поимённо.

Контракт. `loadPalette(json: unknown): Palette` — чистая функция, hex-строки в числа `0xRRGGBB`. Файл несёт ровно одиннадцать ролей D139 плюс объект `derived` с производными тонами — `wall` (обязателен) и `panel` (необязателен, у `infographic` его нет): раскладка закрыта пунктом 13 раздела «Требует решения до начала» правкой `ANTIGEN_ART.md`, раздел 2.1. Двенадцатого поля в файле нет: `Palette.enemyDark`, который зовёт `drawStatic` (раздел 4.3), `loadPalette` берёт тоном роли «UI / текст». Сигнатура не меняется никем: выбор файла по слагу T-0.11.1 добавляет отдельной функцией `selectPalette` — имя `palette.json` канонизировано D139 и не переименовывается, поэтому у `selectPalette` останется особый случай «`infographic` → `palette.json`, прочее → `palette-<slug>.json`», и он пишется строкой с ссылкой на D139. `drawField(g: Graphics, biome: BiomeData, pal: Palette): void` — одна плоская заливка на клетку по `CellType`, без линий сетки. `drawTowers(c: Container, layout: Layout, content: ContentIndex, pal: Palette): void` — по силуэтам §2.1; барьеры — тоном стенки биома.

Готово, когда. `pnpm vitest run packages/content/test/schema.test.ts -t "каждый файл data проходит свою схему"` зелёный, и проверка не холостая: роль, удалённая из `palette.json`, роняет этот тест (ветка палитры в нём появляется этой же задачей). `pnpm vitest run apps/game/test/palette.test.ts` зелёный: `loadPalette` отдаёт все одиннадцать ролей числами `0xRRGGBB` и оба производных тона, а файл без обязательной роли не грузится. Вручную: `pnpm -F @antigen/game dev` показывает карту `bloodstream` с входами, ядром и поставленными башнями.

Не входит. Вторая палитра `bauhaus` и переключение по слагу — T-0.11.1; форма роли «Опасность» у `bauhaus` (`ANTIGEN_ART.md`, раздел 2.4, и C22.2 задают её паттерном полос, а не HEX) решается там же — схема дня 5 описывает роль строкой HEX, и расширять её под паттерн этому дню нечем и незачем. Эффекты типов урона и поле замедления — T-1.13/T-2.26. Ориентиры и подписи-выноски — E3.4. Тепловые карты — T-1.5.

Грабли. Схему пишет этот день, а не день 11 (владелец `palette.schema.json` — эта задача): файл данных и его схема появляются парой. Сам по себе тест дня 2 на новый файл не среагирует — он валидирует файлы поимённо и каталог `data/` не обходит, — поэтому ветка палитры дописывается в него руками, иначе `palette.json` уедет без единой проверки. Цвет линии (ниши) на теле не рисуется никогда — линия различима только в UI и превью карты (GDD §9.2, канон C12, ART §4.1). На теле работают базовый тон врага `#D9532B` (D250), четыре семантических цвета типов урона и ахроматика контура; башни и патогены различаются цветом ролей «Союзник» и «Враг» (ART §2.1).

### T-0.5.3 · Спрайт патогена примитивами и кэш GraphicsContext

**Ядро:** нет · **ч:** 1,5 · **После:** T-0.5.2, T-0.2.2 (`quantizeForVisual`, `visualKey`) · **Открывает:** T-0.5.4, T-0.11.4, T-1.12

Что и зачем. Процедурная сборка тела патогена из квантованного генома: то, ради чего фаза 0 вообще показывает существ, — мутация должна быть видна на теле, а не только в карте.

Спецификация. `ANTIGEN_ART.md`, раздел 4.3 — сигнатуры `PathogenView` и `buildPathogenView`, псевдокод `drawStatic` и кэш `GraphicsContext` даны дословно; §4.1 — корзины каналов для генов прототипа; GDD §9.2 — приоритеты слоёв; D117 с уточнением D254 — структурный тип состояния вида объявляется рядом с `PathogenView` и зовётся `CreatureViewState`; D250 — тело красится ролью «Враг» `#D9532B`, а сектор `resist_oxidative` остаётся янтарным `#E39B1B`, то есть на теле различим; §7.6 и T-0.2.2 — `quantizeForVisual` и `Phenotype.visualKey` как чистые функции ядра.

В репозитории появится. `apps/game/src/render/pathogen.ts` (`PathogenView`, `CreatureViewState`, `buildPathogenView`), `apps/game/test/pathogen.test.ts`.

Контракт. `interface PathogenView { root: Container; key: number; lod: 0|1|2; tick(dtMs: number, s: CreatureViewState): void }` и `buildPathogenView(g: Genome, pal: Palette, lod: 0|1|2): PathogenView` — дословно ART §4.3. `interface CreatureViewState { x: number; y: number; dirX: number; dirY: number; state: number; ageTicks: number }`, где `state` — числовой код колонки состояния ядра (T-0.2.3), `dirX/dirY` — из двух последних `MOVE`, `ageTicks` — тики с `SPAWN` (нужны связям группы); состав полей документами не задан (D117 требует только соседство с `PathogenView`) — выбрано мной. Имя `CreatureViewState`, а не `CreatureState` (D254): последнее занято перечислением состояний ядра §7.4 (`dormant`, `moving`, `waiting`, `underground`, `dead`, `leaked`), чьи коды закреплены D176 и входят в хэш. Начальное значение `state` представление проставляет само: на спавне ядро пишет колонку напрямую и эмитит только `SPAWN`, а §7.4 даёт `[*] → dormant` при `latency` не меньше 0,5 с и `[*] → moving` при нуле — ген `latency` в фазе 0 заперт (§7.7), значит на первом кадре существо всегда `moving`. Ключ кэша — готовый `Phenotype.visualKey` из ядра (T-0.2.2); своего `fnv1a32` представление не считает, `GraphicsContext` разделяется экземплярами с одним ключом.

Готово, когда. `pnpm vitest run apps/game/test/pathogen.test.ts -t "два генома одной корзины делят GraphicsContext"` зелёный; каналы генов прототипа проверяются двумя утверждениями, а не одним «присутствуют в дереве контейнера»: `drawStatic` запекает тело, кольцо, три сектора стойкостей и диск `hp` в один разделяемый `GraphicsContext` — это один ребёнок, а не пять узлов. Первое утверждение — запечённые каналы читаются по составу инструкций контекста (`hp` меняет радиус диска, каждая стойкость — заполнение своего сектора). Второе — `speed` и `path_preference` читаются по узлу `parts.appendages`: число и длина жгутиков и их наклон.

Не входит. Тринадцать генов, правило «≤4 телесных канала» и снапшот мини-фенотипов — T-1.12. LOD и атлас — T-1.13, T-2.26. Анимация смерти и отдачи — T-0.11.4. Два канала прототипа день 5 не рисует и в тест не берёт: `group_size` — это линии-связи между членами группы (`ANTIGEN_ART.md`, раздел 4.1: «на теле — ничего»), а соседей `buildPathogenView` не получает вовсе; `choke_pause` — иконка и покачивание только в состоянии `waiting`, которого в фазе 0 не наступает (пункт 42 раздела «Требует решения до начала»).

Грабли. Квантование — только `quantizeForVisual`/`visualKey` из ядра (ART §4.3, T-0.2.2): своя корзинарность в представлении разведёт ключ кэша с мини-фенотипами карт, и «до/после» на карте перестанет совпадать с телом на поле. Тесты не поднимают `Application` — сцена Pixi строится без GPU, инициализация рендерера в jsdom падает.

### T-0.5.4 · Воспроизведение events: Playback и линейная интерполяция

**Ядро:** нет · **ч:** 1,5 · **После:** T-0.5.3, T-0.2.3 (`EventType`, `eventCount`), T-0.2.5 (`stepWave`) · **Открывает:** T-0.5.5, T-0.6.1, T-0.11.3, T-0.11.4

Что и зачем. Единственный канал ядро → картинка: журнал событий разбирается в живые виды патогенов и их позиции. После этой задачи представление ничего не знает о `SimState`.

Спецификация. GDD §17.5 — таблица `EventType` с семантикой `subjectId`, `objectId`, `a`, `b` (закрывает H04) и D116; D94 — раскладка записи из шести Int32; D117 — `MOVE` даёт позиции, `SPAWN` связывает существо с геномом из `WaveSpec` через `groupIndex`; D130 — правило интерполяции; отчёт готовности фазы 0, H05 (вариант «а») — `MOVE` пишется на каждое живое существо каждый тик.

В репозитории появится. `apps/game/src/render/playback.ts` (`Playback`, `createPlayback`, `applyEvents`, `interpolate`), `apps/game/test/playback.test.ts`.

Контракт. `createPlayback(deps: { spec: WaveSpec; layers: RenderApp; pal: Palette }): Playback`; `interface Playback { readonly tick: number; view(creatureId: number): PathogenView | undefined }`; `applyEvents(pb: Playback, events: Int32Array, count: number): void` — `count` считается записями по шесть Int32, а не словами; имя и единица объявлены T-0.2.3 (`eventCount` §17.5), представление своих не вводит. Подаётся срез одного тика: лок-степ T-0.5.5 зовёт `applyEvents` сразу после тика (гранулярность вызова документами не задана — раскладка кода, выбрано мной). `interpolate(pb: Playback, alpha: number): void` — `alpha` от нуля до единицы между тиками N−1 и N (D130); позиции держит `Playback`, вид получает их в `tick(dtMs, s: CreatureViewState)` (T-0.5.3). Отрабатываются `WAVE_START`, `SPAWN`, `MOVE`, `STATE_CHANGE`, `DEATH`, `LEAK`, `WAVE_END`; `TOWER_SHOT` и `HIT` разбираются, но визуального отклика в этот день не получают. В `WAVE_END` поле `b` (один Int32) несёт первый из двух проходов 64-lite, то есть первые 8 hex строки; полную строку в 16 hex представление берёт из `WaveOutcome` (T-0.5.5), а не собирает из события.

Готово, когда. `pnpm vitest run apps/game/test/playback.test.ts -t "спавн показывается без интерполяции с позиции спавна"` зелёный; в файле ещё два теста — «позиция между двумя MOVE интерполируется по alpha» и «DEATH и LEAK снимают вид».

Не входит. Отдача, вспышка попадания и анимация смерти — T-0.11.4; звук по этим же событиям — T-0.11.3. Тепловые карты и «кем убит» — T-1.5. Возврат буфера сообщением `eventsReturn` — T-0.6.1.

Грабли. `stepWave` возвращает не копию, а вид (`subarray`) на буфер `state.events`: копия была бы аллокацией в тике (§17.2). Вид действителен, пока буфер не переиспользован, — `eventCount` только растёт, и ранее выданные окна не переписываются, так что в дне 5 опасности нет; недействительной ссылка станет на T-0.6.1, когда уходящий буфер отсоединяется `transfer`ом (D118). Своих копий среза в кадре всё равно не делать. `STATE_CHANGE` в фазе 0 не приходит ни разу: единственный его источник — `changeState`, состояние `waiting` недостижимо (пункт 42 раздела «Требует решения до начала»), а спавн пишет колонку состояния напрямую, — поэтому ветка разбирается синтетическим потоком, а начальный код существа представление проставляет само (см. «Контракт» T-0.5.3). Отсутствие `MOVE` не означает смерть — существо сохраняет прошлую позицию (следствие H05, вариант «а»), смерть приходит `DEATH`, утечка `LEAK`; иначе `underground` и `dormant` пропадут с экрана.

### T-0.5.5 · Лок-степ волны в главном потоке

**Ядро:** да · **ч:** 1,5 · **После:** T-0.5.4, T-0.2.5 (`stepWave`), T-0.2.6 (`hashWaveEnd`) · **Открывает:** T-0.5.8, T-0.6.1, T-0.6.2

Что и зачем. Кто-то должен вызывать `startWave`/`stepWave` и подавать журнал в `Playback`; в фазе 0 это главный поток, в день 6 те же вызовы уходят за `CoreClient` (T-0.6.2) — меняется транспорт, а не форма цикла. Здесь же правка ядра, без которой критерий дня недостижим: конец волны пишет ОДИН слой (D251).

Спецификация. Канон C6, абзац после блока сигнатур («в бою представление вызывает `stepWave` лок-степом») и GDD §8.17 — псевдокод `simulateWave` показывает тот же цикл и условие его продолжения; §17.2 — фиксированный шаг и запрет представлению писать в состояние; D109 — просадка кадра не догоняется; §17.4 + D107 — `hashWaveEnd` считается один раз после последнего тика; D251 — конец волны пишет единственная публичная функция ядра, её зовут и `simulateWave`, и этот лок-степ; §12.5 — формула утечки, которая из ядра не выходит.

В репозитории появится. `apps/game/src/state/wave-loop.ts` (`WaveLoop`, `WaveOutcome`, `createWaveLoop`, `runWaveToEnd`), `apps/game/test/wave-loop.test.ts`; в ядре (D251) — `finishWave` в `packages/core/src/sim/simulate.ts` и её реэкспорт в `packages/core/src/index.ts`, `MS_PER_TICK` (50 мс по §17.2) одним местом в ядре и правка трёх приватных копий `TICKS_PER_SECOND` (`flowfield/flowfield.ts`, `genome/phenotype.ts`, `sim/towers.ts`) на общий источник, плюс случай в тесте ядра на то, что вынос конца волны не тронул ни хэш, ни поток `events`.

Контракт. `createWaveLoop(content: ContentIndex, layout: Layout, spec: WaveSpec, seed: number, pb: Playback): WaveLoop`; `interface WaveLoop { readonly tick: number; readonly done: boolean; advance(dtMs: number): void; finish(): WaveOutcome }`; `interface WaveOutcome { ticks: number; hashWaveEnd: string; events: Int32Array }` — `hashWaveEnd` строка в 16 hex (§17.4, D107), объявление типа — T-0.2.6; `runWaveToEnd(loop: WaveLoop): WaveOutcome` — без стенных часов, для оснастки T-0.5.8. `advance` шагает не более одного тика за вызов и отбрасывает остаток накопителя (D109), после тика зовёт `applyEvents`, каждый кадр — `interpolate`; длительность тика — `MS_PER_TICK` из ядра. `done` повторяет условие продолжения §8.17 дословно — `state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)`, — и своей формулировки здесь нет: расхождение с ядром ломает паритет молча. `finish()` не считает ничего сам, а зовёт `finishWave(state): WaveResult` — публичную функцию ядра (D251), которая считает `hashWaveEnd`, пишет в журнал запись `WAVE_END` и которую точно так же зовёт `simulateWave`; `leakPermille` и `hashHead` остаются приватными внутри ядра, и второй копии формулы §12.5 в `apps/game` не появляется.

Готово, когда. `pnpm vitest run apps/game/test/wave-loop.test.ts -t "просадка кадра не догоняется"` зелёный: длинный `dtMs` даёт ровно один тик, число тиков волны не меняется. `pnpm vitest run --project core` зелёный без переснятых фикстур: вынос конца волны в `finishWave` не меняет ни `hashWaveEnd`, ни число и порядок записей журнала.

Не входит. Worker, двойная буферизация и `eventsReturn` — T-0.6.1 и T-0.6.2. Скорости ×2 и ×3 — E1.5 целиком: поле `ticks` 1–3 протокола §17.7 день 6 исполняет по обе стороны канала, но переключателя скорости не заводит ни одна его карточка, и `TICKS_PER_FRAME` остаётся единицей. Пауза и автомат `RunState` — T-0.6.4 и T-1.3.

Грабли. Длительность тика берётся из ядра (§17.2), своей копии константы представление не заводит — но и брать сегодня нечего: число живёт тремя приватными копиями `TICKS_PER_SECOND` и в миллисекундах не существует вовсе, поэтому `MS_PER_TICK` заводится этой задачей. В модуле не должно быть ничего, кроме вызовов ядра и `Playback`, — иначе перенос в Worker на дне 6 станет переписыванием, а не заменой транспорта. Порядок записей журнала — часть критерия дня (D129 требует побайтового равенства потока), поэтому `WAVE_END` пишется той же функцией ядра, что и у раннера, а не дописывается циклом.

### T-0.5.6 · BuildAction и проверка пути в ядре

**Ядро:** да · **ч:** 0,5 · **После:** T-0.1.6, T-0.1.10, T-0.2.1 · **Открывает:** T-0.5.7, T-0.5.8, T-0.10.1, T-0.10.4, T-0.10.5

Что и зачем. Действие фазы строительства объявляется и применяется в ядре, чтобы отказ «путь перекрыт» воспроизводился реплеем дня 10, а не жил в кнопке.

Спецификация. GDD §17.5 + D119 — тип `BuildAction` и сигнатура `applyBuildAction` даны дословно, функция живёт в `packages/core`; §5.2 — правило «нельзя перекрыть путь» и код `canPlace` дословно; §14.6 + D128 — отказ возвращается ключом локализации, а не текстом; отчёт готовности фазы 0, H07 — почему проверка не может жить в UI.

В репозитории появится. `packages/core/src/sim/build-actions.ts` (`BuildAction`, `applyBuildAction`), `packages/core/test/build-actions.test.ts`, строка реэкспорта в `packages/core/src/index.ts`.

Контракт. `type BuildAction` — размеченное объединение из §17.5 целиком (`build`, `sell`, `relocate`, `upgrade`, `priority`, `ready`); клетка адресуется единственным полем `cell` (D119), полей `x`/`y` в типе нет. `applyBuildAction(content: ContentIndex, layout: Layout, a: BuildAction): { ok: boolean; reason?: string }` — `reason` — ключ пространства `ui.*`. В фазе 0 исполняются ветви `build` и `ready`; остальные возвращают `ok: false` с ключом-заглушкой и достаются в T-1.11 и T-1.14. Само пространство `ui.*` заводит T-0.5.7 транскрипцией из §14.2, §14.4 и §5.2 (D252): ключ-заглушка тоже приходит словарём, собранной строки в ядре не появляется ни при каких обстоятельствах.

Готово, когда. `pnpm vitest run packages/core/test/build-actions.test.ts -t "постройка в единственный проход возвращает ok: false и ключ отказа"` зелёный; второй тест — успешная постройка добавляет `TowerInstance` в `layout.towers`.

Не входит. Продажа, перестановка и улучшения — T-1.14; смена приоритета — T-1.11; вакцины — T-1.16. Пересчёт flow-field — старт волны, T-0.2.4 (C3, §5.3). Форма записи действия в реплее (`{ t, w, ...BuildAction }`) — T-0.10.1.

Грабли. Функция подчиняется режиму детерминизма §17.2 (целые, `Math.trunc`, стабильные ключи сортировки, запрет `Math.random` и `Date`) — она в `packages/core`, ESLint это проверяет без права на `eslint-disable`. Отказ возвращается ключом: собранная строка в ядре нарушила бы §14.6 и сломала бы паритет ru/en. Поле `cell` — единственный адрес клетки во всей цепочке до файла реплея; пример §17.6 с `x`/`y` подлежит правке в GDD по протоколу antigen-docs, код на него не равняется.

### T-0.5.7 · Стор, подстановка строк и DOM-панель строительства

**Ядро:** нет · **ч:** 2 · **После:** T-0.5.6, T-0.5.1, T-0.4 · **Открывает:** T-0.6.5, T-0.10.5, T-0.11.3, T-0.12

Что и зачем. Игрок получает магазин, призрак постройки и внятный отказ. Здесь же появляется `t()` — единственное место, где ключ превращается в текст.

Спецификация. GDD §14.2 — вайрфрейм `build_phase`: «МАГАЗИН» с ценами, «ВЫБРАНО: Макрофаг (8,2)», отказ; §14.3 — плоский стор и React-оверлей: панель, экраны, модалки и тосты компонентами, значения HUD через `ref` без перерисовки, поле за Pixi (D249, заменил D47), клик по полю считает Pixi через `worldTransform`; §14.4 — правила ввода и тост «Только в фазе строительства»; §14.6 — сигнатура `t(key, params)`, плюрализация через `Intl.PluralRules`, запрет конкатенации и правило линтера (редакция D249); D247 вместе с D238 и D239 — падежные формы имени: таблица D247 задана ПАРАМИ (ключ, плейсхолдер), и форма, не названная ею, — `.name`, поэтому «ВЫБРАНО: Макрофаг» печатается именительным, а не родительным; §5.2 — текст отказа «Путь перекрыт»; D128 и D252 — пространства ключей и состав `ui.*` фазы 0; D253 — бюджет АТФ.

В репозитории появится. `apps/game/src/state/store.ts` (`Store`, `createStore` — `subscribe` объявлен методом интерфейса, а не отдельным экспортом), `apps/game/src/i18n/index.ts` (`Locale`, `setLocale`, `t`), `apps/game/src/ui/build-panel.tsx` (`mountBuildPanel`), `apps/game/test/build-panel.test.tsx`, `apps/game/test/lint-ui.test.ts` (запускает ESLint программно) и фикстуры `tools/lint-fixtures/ui-concat.tsx` и `tools/lint-fixtures/ui-template.tsx`, на которых линтер обязан упасть (три формы запрета D249). Правка `packages/core/test/i18n.test.ts`: ключи `ui.*` с плейсхолдерами попадают в перечень тех, кого сверка шаблонов не трогает. Ключ `ui.build.unavailable`, которым ядро отказывает четырём ветвям фаз 1 (T-0.5.6), в словари фазы 0 НЕ заводится и инвентарём не требуется: ветви недостижимы, строки для них нет ни в §14.2, ни в §14.4, ни в §5.2, а сочинять её запрещает D252 — значение придёт вместе с самими ветвями (T-1.11, T-1.14). Правки: `apps/game/src/main.ts` — `bootstrap` монтирует панель вызовом `mountBuildPanel` (шаг оставлен днём T-0.5.1 отложенным и до этой карточки ничей); `packages/content/i18n/ru.json` и `en.json` — пространство `ui.*` целиком (D252: строки берутся дословно из §14.2, §14.4 и §5.2, EN — переводом по D240), рукописная часть инвентаря и снапшот в `packages/content/test/i18n.test.ts` — инвентарь закрыт в обе стороны, и ключ, им не названный, роняет тест дня 4 в тот же день; `eslint.config.js` — блок парсера на `**/*.tsx` (сегодня единственный блок с парсером объявлен на `**/*.ts`, и `.tsx` не линтуется вовсе) и блок правил на `apps/game/**` с `no-restricted-syntax` по D249.

Контракт. `createStore<S extends object>(init: S): Store<S>`; `interface Store<S> { get(): Readonly<S>; set(patch: Partial<S>): void; subscribe(fn: (s: Readonly<S>) => void): () => void }`. `t(key: string, params?: Record<string, string | number>): string` и `setLocale(l: Locale, bundle: Record<string, string>): void` — дословно §14.6. `mountBuildPanel(root: HTMLElement, deps: { store: Store<UiState>; content: ContentIndex; app: RenderApp; dispatch(a: BuildAction): void }): () => void`, где `UiState` фазы 0 — `{ selectedTower: string | null; hoverCell: number; refusal: string | null; atp: number }`: поле `atp` заводится стартовым капиталом `tuning.economy.startAtp` (D9) и уменьшается на цену поставленной башни — бюджет фаза 0 проверяет, дохода между волнами не считает (D253). `get()` обязан отдавать ОДНУ и ту же ссылку, пока не было `set`: `useSyncExternalStore` сравнивает снимки по ссылке, и очевидная при типе `Readonly<S>` реализация `get(){ return { ...state }; }` вешает React бесконечным циклом («The result of getSnapshot should be cached»). Императивная граница сохранена намеренно (D249): `mountBuildPanel` заводит корень React внутри себя, а возвращённая функция его снимает, — так ни стор, ни `RenderApp`, ни Pixi о React не знают. Стор остаётся своим и в React-обёртку не превращается: пара `get` + `subscribe` — ровно то, что читает `useSyncExternalStore`, и второй источник состояния заводить нечем и незачем.

Готово, когда. `pnpm vitest run apps/game/test/build-panel.test.tsx -t "отказ кладёт в стор ключ, а текст собирает подстановка"` зелёный; в файле ещё два теста — «`get()` дважды подряд без `set` даёт ту же ссылку» и «`{tower_name}` в ключе `ui.*` печатается именительным» (D247). `pnpm vitest run packages/content/test/i18n.test.ts` зелёный с дописанным пространством `ui.*`: наборы ключей ru и en совпадают, инвентарь сходится в обе стороны, снапшот переснят. Правило ESLint для `apps/game/**` роняет и склейку двух вызовов `t()`, и подстановку имени сущности в текстовый узел JSX (§14.6 в редакции D249): приём дня 1 берётся не буквально — скрипт `lint:rules` по контракту T-0.1.2 обязан падать и потому в CI не заведён, а здесь фикстуру гоняет тест Vitest, запускающий ESLint программно и ждущий ровно двух сообщений. Вручную: выбор башни, призрак под курсором, постройка, тост при попытке перекрыть проход, недоступная кнопка башни дороже остатка АТФ.

Не входит. Улучшения, продажа, перестановка, приоритет — T-1.11 и T-1.14; вакцины — T-1.16; биопсия — E2.4; карты мутаций в правой колонке — T-0.6.5; доход между волнами и формула §11.2 — T-1.4 (D253: прототип живёт одним стартовым капиталом, и ключей дохода `tuning.json` этот день не трогает). Красная подсветка разорванного пути (§5.2, вайрфрейм §14.2) — не этим днём: клеток разрыва не отдаёт ни `applyBuildAction` (`{ ok, reason? }`), ни `canPlace` (`boolean`), и `UiState` места под них не имеет; отказ показывается тостом, и «Готово, когда» требует только его. Проект `game` и окружение `jsdom` в `vitest.workspace.ts` — T-0.5.1: к этой задаче они уже действуют.

Грабли. Клик по клетке приходит из Pixi (§14.3), не из DOM-hit-теста поверх канваса: иначе масштаб и `resolution` дадут смещение на дробных DPR. Текст собирается только `t()`; конкатенация запрещена §14.6, порядок слов задаёт шаблон. Строки `ui.*` транскрибируются, а не сочиняются (D252): чего нет в §14.2, §14.4 и §5.2 — того нет и в словаре, а недостающая подпись правится в GDD, а не дописывается в `ru.json`. Отсюда и вид проверки бюджета: строки «не хватает АТФ» ни один документ не содержит, поэтому башня дороже остатка показана недоступной ценой и состоянием кнопки, а не отдельным текстом отказа.

### T-0.5.8 · Оснастка «кадр в кадр»: страница сверки и e2e в WebKit

**Ядро:** нет · **ч:** 1 · **После:** T-0.5.5, T-0.5.6, T-0.1.8, T-0.2.6 (`protoLayout`) · **Открывает:** T-0.6.6, T-1.1

Что и зачем. Критерий приёмки дня: он измеряется в браузере, значит нужна страница, где ядро исполняется в WebKit тем же кодом, что и в игре, и спек, который сверяет её с прогоном в Node. Здесь же объявляется браузерный хук `window.__antigen`, которым дальше пользуются все спеки фазы 0.

Спецификация. План T-0.5 — критерий дословно: «Волна из раннера воспроизводится в представлении кадр в кадр (сравнение хэшей)»; D129 — сравниваются `hashWaveEnd` раннера и представления плюс побайтовое равенство потока `events` (закрывает H17); GDD §17.9, строка «Детерминизм» — почему именно WebKit; таблица «Умолчания по инструментам» — проект `webkit` и `playwright.config.ts` заведены днём 1 (T-0.1.8, там же зелёное задание CI).

В репозитории появится. `apps/game/parity.html`, `apps/game/src/e2e/parity.ts` (`AntigenHook`, публикация `window.__antigen`), `apps/game/src/e2e/parity-case.ts` (`buildParityCase`), `e2e/frame-parity.spec.ts`; правка `apps/game/vite.config.ts` (вторая точка входа — `rollupOptions.input` с `index.html` и `parity.html`), `playwright.config.ts` (`webServer` с командой `pnpm -F @antigen/game build && pnpm -F @antigen/game preview --port 4173 --strictPort` и `reuseExistingServer: !process.env.CI`: голый `preview` без каталога `dist` не стартует вовсе), корневого `tsconfig.json` (в `include` добавляется `apps/game/src/e2e/parity-case.ts` — спек исполняется в Node, а корневой проект `apps/**` не покрывает; `paths` с именем `@antigen/game` не заводится, спек берёт модуль относительным путём, и DOM в корневую `lib` не приезжает) и `.github/workflows/ci.yml` (задание `e2e` идёт `install → playwright install webkit → pnpm e2e` и сборки не делает: сборка приезжает вместе с `webServer`, и в шапке задания это записывается строкой — иначе первый же красный прогон читается как таймаут сервера).

Контракт. `buildParityCase(content: ContentIndex): { layout: Layout; spec: WaveSpec; seed: number }` — расстановка берётся из `protoLayout` (T-0.2.6) и прогоняется через `applyBuildAction` тем же списком клеток; своей копии алгоритма расстановки здесь нет. Волна — `wildTypeWave` (T-0.3); сид — константа модуля, обе стороны берут её отсюда. Браузерный хук один на весь проект: `interface AntigenHook { parity: { run(): Promise<{ hashWaveEnd: string; ticks: number; eventsB64: string }> } }`, публикуется как `window.__antigen` — имени `__antigenParity` не существует; T-0.6.6 дополняет тот же объект полями `frameStats` и `run`. `run()` крутит тот же `createWaveLoop` и `runWaveToEnd`, что и игра, с настоящим `Playback`. Node-сторона эталона считает `simulateWave` (она уже отдаёт и хэш, и подрезанный журнал): `createWaveLoop` там не годится — он требует `Playback`, а тот требует живой Pixi. `WaveOutcome.events` — уже подрезанная копия (`eventCount × 6` слов, как их режет `simulateWave`), `eventsB64` — её base64; отдельного поля `count` нет ни на одной стороне, и сверка сравнивает массивы целиком.

Готово, когда. `pnpm exec playwright test e2e/frame-parity.spec.ts` зелёный: тест «Волна из раннера воспроизводится в представлении кадр в кадр (сравнение хэшей)» сверяет строку `hashWaveEnd` из Node и из WebKit и байты `events`.

Не входит. Потиковые хэши (`hashEveryTick`, §17.4) и регрессия фикстур реплеев — T-0.10.4 и T-1.2. Замер FPS — T-0.6.6. Сверка `hash64lite` Node и WebKit — T-0.1.8.

Грабли. Chromium заменой не годится: он делит V8 с Node и ничего не доказывает (§17.9, ответ на R11). Сравнивать надо оба артефакта: `hashWaveEnd` покрывает состояние, но не порядок записей в журнале, а именно журналом живёт представление (D129); режет буфер до значимых `eventCount × 6` слов та сторона, которая его отдаёт (T-0.2.3, T-0.6.1), и сверка получает два готовых массива. Запись `WAVE_END` пишет обеим сторонам одна и та же функция ядра (D251, T-0.5.5) — без этого потоки расходятся последней записью, а `hashWaveEnd` при этом совпадает, и дефект читается как ошибка сверки. `webServer` в конфиге Playwright общий на все спеки, поэтому одну сборку начнёт ждать и спек дня 1, которому сервер не нужен: это цена, а не дефект.

## День 6 — Цикл забега в Web Worker (T-0.6, 7 ч)

> **Часы дня не сошлись с планом: 9,0 ч разбиения против 7 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».

День собирает из готовых кусков (ядро дней 1–3, карты дня 4, представление дня 5) один замкнутый забег: `build → wave → report → эволюция в фоне → build`, 15 волн, сид на экране. Главная работа — не UI, а стык «главный поток ↔ Worker»: протокол сообщений §17.7 читается вместе с запретом аллокаций в тике §17.2 и полем `SimState.events` §17.5, и противоречие между ними закрыто владением буферами по D118 (пробелы H05–H07).

### T-0.6.1 · Протокол Worker и владение буферами журнала
**Ядро:** да · **ч:** 2 · **После:** T-0.2.3 (`SimState.events`, `eventCount`), T-0.3, T-0.4, T-0.5.4 · **Открывает:** T-0.6.2, T-0.6.3, T-0.10.6

Что и зачем. Единственное место, где объявлены сообщения обоих направлений и правило `transfer`, плюс двойная буферизация журнала событий, без которой Worker после первого `transfer` остаётся без буфера.

Спецификация. GDD §17.7 — таблица сообщений, поля и колонка `transfer`; §17.5 — `SimState.events`, `eventCount`, `WaveResult`, `WaveSpec`, `MutationCard`, `EvalBudget`; §17.2 — «без аллокаций в тике»; D118 — два предвыделенных буфера и сообщение `eventsReturn`; D264 — состав сообщений и кодек плоских буферов; D266 — владелец пары буферов; C13 — имя модуля `worker-protocol.ts`. Числа сообщений здесь не называть: счётчик расходится первым.

В репозитории появится. `packages/core/src/worker-protocol/messages.ts` (`ToWorker`, `FromWorker`, `InitMsg`, `EvolveMsg`, `ProgressMsg`, `EvolvedMsg`, `StartWaveMsg`, `StepWaveMsg`, `EventsMsg`, `EventsReturnMsg`, `SimulateMsg`, `WaveResultMsg`, `LabMsg`, `AbortMsg`, `ErrorMsg`, `transfers`); `packages/core/src/worker-protocol/codec.ts` (`packFitness`, `unpackFitness`, `packTelemetry`, `unpackTelemetry` — D216, D264); дополнение `packages/core/src/sim/events.ts` (`detachEvents`, `returnEvents`); реэкспорт в `packages/core/src/index.ts`; `packages/core/test/worker-protocol.test.ts`, `packages/core/test/worker-codec.test.ts`.

Контракт. `transfers(msg) → ArrayBufferLike[]` — единственный источник колонки `transfer`, вызывается перед каждым `postMessage`. Тип возврата НЕ `Transferable`: он объявлен только в `lib.dom.d.ts`, у ядра `lib: ["ES2022"]` и `types: []`, а DOM в общий `lib` корневого проекта приезжать не должен — дословное `Transferable[]` роняет `pnpm typecheck` на первом шаге. Функция отдаёт БУФЕРЫ, а не поля (D264): `population` — это четыре типизированных массива, `fitnessValues` и плоская `telemetry` рождаются кодеком `codec.ts`, чей порядок объявлен явно по D216 и проверяется на нескольких последовательных записях. `detachEvents(state, spare: Int32Array | null) → Int32Array | null` отдаёт буфер целиком и переключает запись на `spare`; пару буферов держит диспетчер, а не состояние волны (D266), поэтому на первом отсоединении волны `spare` равен `null` и парный буфер заводится у вызывающего — один раз за волну и между тиками. Значимы первые `eventCount × 6` слов, а само число записей едет объявленным полем `count` сообщения `events` (D264) — это то же `eventCount` §17.5, имя и единицу (записи по шесть Int32, не слова) объявляет T-0.2.3. `returnEvents(state, buf)` принимает буфер из `eventsReturn`. Ёмкость журнала документами не задана и выбирается T-0.2.3 — здесь она только читается.

Готово, когда. `pnpm vitest run packages/core/test/worker-protocol.test.ts -t "Уходящий буфер журнала передаётся, запись идёт в свободный"` зелёный; там же тест «`transfers` перечисляет буферы каждой строки колонки `transfer` §17.7»; и `pnpm vitest run packages/core/test/worker-codec.test.ts -t "Телеметрия переживает упаковку и распаковку на нескольких записях подряд"` зелёный. Приёмка читает строку «N passed», а не код возврата: `passWithNoTests` красит нулевой отбор зелёным.

Не входит. Выбор ступени деградации `EvalBudget` — T-1.17 (E1.10); чтение ступени из реплея — T-0.10.1 (`restoreEvalBudget`); `lab` обрабатывается T-0.10.6.

Грабли. Это и есть противоречие H06: `transfer` из §17.7 отсоединяет буфер, а §17.2 запрещает выделять новый в тике. Единственный разрешённый выход — D118; кто напишет `events: new Int32Array(...)` внутри `stepWave`, сломает и §17.2, и побайтовое сравнение потока из D129. Сравнение D129 идёт по первым `eventCount × 6` словам, а не по всему буферу: хвост предвыделенного буфера не значим и в сверку не входит. Две тихие ловушки объявлены D266 и повторены здесь, потому что ни одна из них не бросает исключение. `stepWave` возвращает ВИД на буфер, а не копию: естественная запись «взять срез → отсоединить → отправить» молча обнуляет срез, поэтому срез отдаётся представлению ДО отсоединения. И `WaveResult.events` после первого отсоединения несёт только хвост — «журнал волны целиком» собирается склейкой на приёмной стороне, её же читает сверка D129.

### T-0.6.2 · Worker и его клиент: два экземпляра, замер, дедлайн
**Ядро:** нет · **ч:** 2 · **После:** T-0.6.1, T-0.1.10 (`ContentIndex`, `contentHash`), T-0.3.6 (`evolve`, `DiversityState`), T-0.5.5 · **Открывает:** T-0.6.3, T-0.6.4, T-0.9, T-0.10.6

Что и зачем. Скрипт Worker в двух экземплярах (`evo` — конвейер поколения, `sim` — лок-степ волны) и обёртка в главном потоке, которая меряет время, держит дедлайн и возвращает буферы. Отсюда цикл получает `evolved` с тремя картами и `WaveSpec`.

Спецификация. GDD §17.7 — два экземпляра одного скрипта, поля сообщений, «`wallMs` меряет Worker-обёртка в `apps/game`»; §8.12 — дедлайн от входа в `report`, `msPerRun = wallMs / runs`, ядру ступень приходит параметром; §8.2 — порядок шагов поколения `evaluate → kmeans → select → explain → evolve → composeWave`; §17.2 — `performance` в ядре запрещён.

В репозитории появится. `apps/game/src/worker/core.worker.ts` (тонкая оболочка над диспетчером), `apps/game/src/worker/dispatch.ts` (`createDispatcher`), `apps/game/src/worker/client.ts` (`CoreClient`, `createClient`, `createWorkers`, `measureMsPerRun`), `apps/game/test/worker-client.test.ts`. Правка: `apps/game/src/state/wave-loop.ts` — те же вызовы уходят за `CoreClient`, меняется транспорт, а не форма цикла (T-0.5.5).

Контракт. Имя интерфейса клиента — `CoreClient`, и другого нет: тип `WorkerClient` в проекте не существует (им ошибочно пользовалась T-0.10.6). `CoreClient`: `init(content, contentHash)`, `evolve(req, onProgress) → Promise<EvolvedResult>`, `onDeadline(cb)`, `onError(cb)`, `startWave(layout, spec, seed, coreHp?)` (четвёртый аргумент — перенос остатка HP ядра, D260), `stepWave(ticks, actions)`, `onEvents(cb)`, `finish() → Promise<WaveResult>`, `abort()`, поле `msPerRun`; `contentHash` приходит готовым из ядра (T-0.1.10), клиент его не считает. `createClient(port: MessageEndpoint)` — `MessageEndpoint` это `{ postMessage(m, transfer?), onmessage }`, чтобы клиент тестировался через `MessageChannel` в Node и переиспользовался задачей T-0.6.3. `createWorkers() → { evo, sim }` создаёт `new Worker(new URL('./core.worker.ts', import.meta.url), { type: 'module' })`. `createDispatcher(post)` — та же обработка сообщений вне Worker. Состояние забега едет в сообщении ЦЕЛИКОМ (D264): `evolve` несёт `prevCentroids`, `difficulty`, `evalBudget`, `masterSeed`, `generation` и `diversity` сверх прежних полей, а `evolved` возвращает `centroids` и `diversity` обратно — без первого рушится стабильность id ниш (D209), без второго мягкое давление теряется между поколениями молча, потому что `postMessage` уносит его копией. Поток `rng.evo` не передаётся никогда: диспетчер выводит его как `stream(masterSeed, 'evo', generation)` (§17.3). Тип `DiversityState` и `emptyDiversity()` — T-0.3.6, тела мягкого давления — T-0.8.3; сигнатура `stepGeneration` с дня 3 не меняется. Конец волны уходит за клиент вместе с остальным: `CoreClient` получает `finish() → Promise<WaveResult>`, потому что `WaveLoop.done` читал `SimState` напрямую, а за Worker его больше нет.

Готово, когда. `pnpm vitest run apps/game/test/worker-client.test.ts -t "Дедлайн не отменяет эволюцию"` зелёный: клиент сообщает о дедлайне, `evolved` приходит позже и принимается. Приёмка читает строку «N passed», а не код возврата: `passWithNoTests` красит нулевой отбор зелёным.

Не входит. Выбор ступени деградации — T-1.17; fallback без Worker — T-0.6.3; авторские волны при сбое Worker — T-0.9.4. Поле `stats` сообщения `evolved` объявлено §17.7 целиком и типом объявляется целиком (T-0.6.1), но день 6 заполняет только `simsPerSec` и `msPerRun`: меры разнообразия `H` и `H_pheno` пишет T-0.8.3, до неё они нули.

Грабли. Дедлайн не отменяет счёт: §8.12 требует, чтобы эволюция досчитала в фоне, а результат применился к следующему поколению, — `abort()` по дедлайну запрещён. `population` уходит через `transfer`, поэтому после `postMessage` ссылка в сторе отсоединена: держать её нельзя, обратно она приходит только в `evolved`. `wallMs` меряет только обёртка — `performance` в `packages/core` не появляется ни под каким предлогом (§17.2). Vite 6 расходится сам с собой: в `dev` воркер всегда отдаётся модулем, а `build` по умолчанию собирает его одним IIFE-файлом, инлайня весь граф импортов, — то есть `@antigen/core` уезжает во вторую копию, а `{ type: 'module' }` в исходнике остаётся ложью. Формат закрепляется явно (`worker.format: 'es'` в `apps/game/vite.config.ts`), иначе e2e T-0.6.6 проверяет не то, что видит разработчик. И отдельно: `runWaveToEnd` (T-0.5.5) синхронный, на нём стоит зелёный критерий дня 5 — страница сверки и `e2e/frame-parity.spec.ts`. Перевод `WaveLoop` за асинхронный `CoreClient` делает `done` и `advance` асинхронными и ломает сверку раньше, чем день 6 напишет первый тест: страница сверки правится тем же коммитом, что и цикл, а не после него.

### T-0.6.3 · Fallback без Worker: срезы по 4 мс
**Ядро:** да · **ч:** 1,5 · **После:** T-0.6.2, T-0.3.4 (`evaluateIter`) · **Открывает:** T-0.6.4

Что и зачем. Среда без `Worker` должна давать тот же забег, а не белый экран: тот же диспетчер крутится в главном потоке срезами, уступая между прогонами, приоритет — у `stepWave`.

Спецификация. GDD §17.7 — «fallback без Worker (R14) — срезами по 4 мс через `setTimeout(0)`/`MessageChannel` в главном потоке, приоритет у `stepWave`»; D265 — генераторная форма ШАГА ПОКОЛЕНИЯ в ядре, без которой уступать нечему: `stepGeneration` зовёт блокирующую `evaluate`, а единственный генератор ядра `evaluateIter` (T-0.3.4) покрывает только оценку и порядок шагов §8.2 не держит; C13 — «цикл с `yield` каждые 4 мс через `setTimeout(0)`/`MessageChannel`»; §17.1 — отклонение от Атласа, где срезы были основным вариантом. Ссылки на §8.6 и §8.17 как на источник «`evaluate` — генератор» здесь нет намеренно: ни один из двух разделов этого не говорит, §8.17 объявляет обычную функцию.

В репозитории появится. Дополнение `packages/core/src/evolve/generation.ts` (`stepGenerationIter` — генераторная форма, `stepGeneration` становится её блокирующей обёрткой, D265); `apps/game/src/worker/fallback.ts` (`createFallbackClients`, `isWorkerAvailable`); `packages/core/test/generation-iter.test.ts`, `apps/game/test/fallback-slices.test.ts`.

Контракт. `stepGenerationIter(...)` — те же аргументы, что у `stepGeneration`, но уступает управление между прогонами оценки и отдаёт наружу пару «сделано / всего» (её же везёт сообщение `progress`); `stepGeneration` остаётся и становится тонкой обёрткой над генератором, её подпись и порядок шагов §8.2 не меняются, а результаты обеих форм обязаны совпадать побитово — это и есть тест ядра. `createFallbackClients() → { evo: CoreClient; sim: CoreClient }` — тот же интерфейс `CoreClient`, что у T-0.6.2, вызывающая сторона о разнице не знает. Бюджет среза читается из `content.tuning.worker.stepBudgetMs` (это 4 мс; лестница деградации 2500/3000/4000 — ДРУГАЯ величина и лежит в `evolution.degradeMs`, D201), литерала в коде нет. `isWorkerAvailable()` выбирает реализацию при загрузке; выбор пишется в стор полем `mode: 'worker' | 'fallback'` и уезжает в `window.__antigen.run` — им же пользуется критерий T-0.6.6. В HUD признак среды НЕ показывается: строки для него нет ни в §14.2, ни в §14.4, ни в §5.2, а по D256 ключ `ui.*` без такой строки не заводится.

Готово, когда. `pnpm vitest run apps/game/test/fallback-slices.test.ts -t "Срез уступает управление и stepWave идёт вперёд"` зелёный: при запущенной эволюции очередь `stepWave` не простаивает дольше одного среза; и `pnpm vitest run packages/core/test/generation-iter.test.ts -t "Генератор и блокирующая форма дают побитово одинаковый результат"` зелёный. Приёмка читает строку «N passed», а не код возврата: `passWithNoTests` красит нулевой отбор зелёным.

Не входит. Авторские волны `waves-fallback.json` — T-0.9.4: это другой fallback, слово одно, механизмы разные. Ступень «96 прогонов» и уход в авторские волны по производительности — T-1.17.

Грабли. Уступать надо между прогонами генератора, а не внутри `simulateWave`: тик не делится. Таймер живёт снаружи ядра — ни `evaluateIter`, ни `stepGenerationIter` не имеют права спрашивать время (§17.2), поэтому решение «пора уступить» принимает только вызывающий цикл. И порядок шагов §8.2 переносить в `apps/game` нельзя ни при каких обстоятельствах: шаги 2 и 5 идут по одному потоку `rng.evo`, на разделении потоков стоит свойство «смена расстановки не двигает последовательность `rng.evo`», и вынос порядка из ядра сдвинул бы хэш.

### T-0.6.4 · Автомат забега: `evolving`, дедлайн, конец забега
**Ядро:** нет · **ч:** 1 · **После:** T-0.6.2, T-0.6.3 · **Открывает:** T-0.6.5, T-0.6.6, T-0.10.5, T-0.11.7, T-0.12

Что и зачем. Прототипное подмножество `RunState`, которое замыкает круг: «Готов» → волна → отчёт с фоновой эволюцией → следующий `build` по `evolved` или дедлайну, и конец забега после последней волны или при обнулении ядра. Здесь же впервые появляется забег как последовательность волн — и вместе с ним обязанность исполнять `run.coreHpRestore` (D198): до этой карточки `startWave` заводит состояние волны с нуля и HP на входе не принимает, поэтому флаг наблюдаемого эффекта не имеет.

Спецификация. GDD §4.4 — диаграмма состояний и `evolving` как флаг, а не состояние; §4.2 — «отчёт нельзя пропустить до `evolved` или дедлайна», один пропуск помечает волну `fallback = true`; §8.12 — дедлайн от входа в `report`, второй пропуск подряд; D97 — при нулевом HP ядра волна доигрывается, `defeat` показывается после неё; D198 — `run.coreHpRestore` как настоящий переключатель и эта карточка как его единственный исполнитель в фазе 0; C2 — список состояний EN-id.

В репозитории появится. `apps/game/src/state/run.ts` (`RunState`, `RunModel`, `RunEvent`, `transition`, `RunMachine`), `apps/game/test/run-machine.test.ts`, `apps/game/test/fake-client.ts`. Экрана конца забега здесь нет: D261 оставляет `run_summary` фазе 1, машина только поднимает состояние в стор и в `window.__antigen.run`.

Контракт. `RunState = 'build' | 'wave' | 'report' | 'victory' | 'defeat'` — подмножество §4.4 для прототипа. `transition(model, event, tuning) → RunModel` — чистая функция без таймеров и Worker; события `ready`, `waveEnded`, `evolved`, `deadline`, `coreDown`. `RunMachine` связывает её с `CoreClient` и стором дня 5, число волн берёт из `content.tuning.run.waves`, дедлайн — из `content.tuning.worker.deadlineMs`; литералов нет. HP ядра между волнами машина ведёт по `content.tuning.run.coreHpRestore` (D198): при `true` каждая волна начинается с полного `content.tuning.run.coreHp`, при `false` HP переносится из волны в волну — литерала здесь тоже нет. `fake-client.ts` — подставной `CoreClient`, который по команде молчит, отвечает поздно или шлёт `error`. Пару клиентов забег берёт у `createCoreClients()` (T-0.6.3): она же считает `isWorkerAvailable()` и отдаёт готовое поле `mode: 'worker' | 'fallback'` — машина кладёт его в стор и в `window.__antigen.run`, откуда его читает критерий T-0.6.6. Своего выбора реализации автомат не делает. Четыре поля модели приходят решениями разведки и литералами не задаются. HP переносится явным аргументом `startWave(..., coreHp)` (D260) — иначе передать остаток за Worker физически нечем. Ветвей отступления две, и обе названы D268. Промах дедлайна при живой популяции прошлого поколения собирает состав `composeWave` на ней; отказ конвейера (`error` §17.7, когда оценённого поколения нет вовсе) — правилом волны 1, диким типом §7.7. Обе ставят `WaveSpec.fallback = true` и обе берут ОДИН бюджет — `biomassDiff(tuning, wave, difficulty)`, то есть общее правило D202 со множителем сложности. Карты при входе в `build` показываются прошлые, и берутся они вместе с составом: карта обещает группу волны (§8.11, D26), и карты одного поколения при составе другого показывают игроку врага, которого в бою не будет. `mutationPool` заводит только T-0.9.4. `Arsenal` забега — четыре прототипные башни §6.2 в `unlocked` и типы из `Layout.towers` в `placed` (D262). Маска `seenBehaviors` — поле модели со значением ноль, в Worker не уезжает (D263).

Готово, когда. `pnpm vitest run apps/game/test/run-machine.test.ts -t "report → build только по evolved или дедлайну"` зелёный; там же «после последней волны — victory», «обнуление ядра даёт defeat после конца волны», «`run.coreHpRestore` решает, переносится ли HP ядра между волнами» (D198 и D260: при `true` волна начинается с полного `run.coreHp`, при `false` — с остатка предыдущей, переданного аргументом) и «промах дедлайна собирает волну на прошлом поколении и ставит fallback» (D258). Приёмка читает строку «N passed», а не код возврата.

Не входит. Полные 14 состояний, таймеры `build` 60/75 с и волны 1–2 без таймера — T-1.3; экран `run_summary` целиком, с очками, rp и экспортом реплея, — E1.5 и T-1.19 (в фазе 0 экрана нет вовсе, D261); кнопка «Скачать данные» и телеметрия забега — T-0.11.7, она же и заводит файл экрана, когда он появится.

Грабли. `defeat` не обрывает волну: D97 требует доиграть её до конца, иначе длина волны начинает зависеть от урона и прогоны перестают сравниваться. Дедлайн отсчитывается от входа в `report`, а не от конца волны, и промах не отменяет счёт (см. T-0.6.2). Число волн и дедлайн расхождений НЕ имеют: 15 и 5000 совпадают в плане, в `tuning.json`, в зеркале §24.3 и в каноне C2 — спор закрыт D195 и D201, пункт 16 реестра помечен закрытым. Читать оба значения из `tuning.json`, как требует «Контракт». Забег при этом кончается не обязательно победой: дохода между волнами в фазе 0 нет (D253, D259), и «полный забег» означает «цикл доигрывается до конечного состояния без вылетов». Стартовая популяция забега строится ОДИН раз, на потоке `rng.evo` с номером 0 (D218): шаги поколения нумеруются с единицы, и взять для неё `evo/1` значит прокрутить одну последовательность дважды — числа, выбравшие мутирующие гены, повторно выберут стартовые центроиды k-means++ шага 1. Индекс потока не совпадает с полем `generation` самой популяции, равным единице, и это нарочно: индекс — номер шага, породившего популяцию, а стартовую не породил ни один.

### T-0.6.5 · HUD с сидом, три карты, минимальный `report`
**Ядро:** нет · **ч:** 1 · **После:** T-0.6.4, T-0.4, T-0.5.7 · **Открывает:** T-0.6.6, T-0.7, T-0.11.3, T-0.11.4

Что и зачем. То, что игрок видит в цикле: волна, поколение, HP ядра и сид в HUD; три карты мутаций при входе в `build`; экран `report` с неактивной кнопкой «Дальше», пока штамм готовится.

Спецификация. GDD §14.1 — `run_hud` и `mutation_preview` как объём фазы 0, `wave_report` полностью — фаза 1; §14.2 — вайрфрейм HUD (`АТФ · Волна w/N · Поколение · Ядро · сид`) и нижняя строка отчёта «⟳ Штамм готовится… · [ Дальше ] (неакт.)» — из полосы `wave_report` берётся только то, что переживает отсутствие экрана отчёта (D272); §12.6 — сид на экране как `#` и 8 hex; §14.6 — текст только через `t(key, params)`, конкатенация запрещена; §14.3 — слои `#hud`, `#panel`, `#screen` и `pointer-events`.

В репозитории появится. `apps/game/src/ui/hud.tsx` (`mountHud`, `renderHud`), `apps/game/src/ui/cards.tsx` (`renderCards`, третий блок карты «ЧЕМ ОТВЕТИТЬ» §14.2 на ключах `card.counter.*`, `counter.locked`, `counter.placed` — они лежат в словарях с T-0.4.5), недостающие ключи `ui.*` дописываются в `packages/content/i18n/ru.json` и `en.json` парой И вносятся в инвентарь `UI_KEYS` теста дня 4. Экрана `wave_report` здесь нет: D261 оставляет его фазе 1.

Контракт. `renderHud(model: RunModel, atp: number)` пишет в `#hud`, `renderCards(cards: MutationCard[], content: ContentIndex)` — в правую колонку (индекс контента нужен третьему блоку карты: цена контрмеры живёт в `towers.json`); обе получают всё нужное аргументами и ничего не считают сами. Остаток АТФ идёт вторым аргументом, а не полем модели: он живёт в `UiState.atp` (D253), а `RunModel` — снимок ЗАБЕГА, и класть в него вторую копию остатка значило бы завести второй источник одного числа. Общее число волн подаётся `mountHud(root, { waves, coreHpMax, onReady })` из `tuning.run.waves`: модель несёт номер волны, а не их количество. Третье поле — `coreHpMax` из `tuning.run.coreHp`: знаменатель полосы ядра §14.2, которую D280 завёл вместе с живым HP волны (остаток приходит из записи `LEAK` журнала, §17.5). Второе поле — обработчик кнопки «Готов»: кнопка вешается нативным `addEventListener` по тому же `ref`, которым `renderHud` пишет `disabled`, потому что React не доставляет `onClick` узлу, который его же пропсы считают запертым. `#panel` уже занят корнем React панели строительства (T-0.5.7) и владеет узлом целиком — второго `createRoot` на том же узле React не разрешает, поэтому карты и магазин становятся ОДНИМ деревом, как они и нарисованы одной колонкой в §14.2. Карты показываются в момент входа в `build` (§4.2); на первой волне их не бывает вовсе — состав волны 1 собирает дикий тип и от популяции не зависит, а карты рождаются шагом конвейера, который впервые отработает в `report` первой волны. Конец забега объявляется СТРОКОЙ той же нижней полосы (D270): «Ядро пало на волне {wave} из {waves}» и «Забег пройден: {waves} волн из {waves}», обе транскрибированы из §14.2, куда D270 их дописал. Экрана итогов по-прежнему нет (D261). Кнопка «Дальше» заперта ВСЕГДА и действия не имеет: выходов из `report` ровно два — `evolved` и дедлайн (C2, §4.2), — и кнопка, двигающая отчёт, была бы третьим. §14.2 рисует её только в вайрфрейме `wave_report` и только неактивной, а самого экрана в фазе 0 нет (D261): она осталась указателем готовности штамма. Гаснет по выходу из отчёта СТРОКА «⟳ Штамм готовится…», и гаснет по состоянию, а не по флагу `evolving` — флаг снимается только по `evolved`, и буквальное чтение оставило бы строку висеть до конца забега после промаха дедлайна. Подписи HUD печатаются ключом С ПЛЕЙСХОЛДЕРАМИ: в словаре дня 5 лежат голые слова («Волна», «Ядро»), а вайрфрейм §14.2 требует «Волна 7/20» и «Ядро 1000» — склейку запрещает §14.6 и роняет правило линтера D249. Сид забега приходит из параметра `?seed=<hex>` (имя параметра — умолчание инструмента дня 6, в документах оно не задано: документированы только `?record=1` §20.2 и челлендж-строка `antigen://seed/…` §12.6), иначе выбирается при загрузке вне ядра и попадает в стор — ядро `Date` и `Math.random` не видит (§17.2).

Готово, когда. `pnpm vitest run apps/game/test/hud.test.tsx -t "HUD печатает волну, поколение, HP ядра и сид подстановкой, а не склейкой"` зелёный; там же «карты появляются при входе в build и на первой волне их нет» и «строка отчёта гаснет и по evolved, и по дедлайну, а Дальше заперта всегда». Критерий НЕ ставится на `packages/content/test/i18n.test.ts`: этот файл завела T-0.4.5, все его тесты названы одним префиксом, и команда с `-t "наборы ключей ru и en совпадают"` отбирает их все и проходит на чистом `main` ещё до первой строки кода дня 6. Паритет словарей проверяет тот же файл дня 4 в общем прогоне `pnpm test`. Приёмка читает строку «N passed», а не код возврата: `passWithNoTests` красит нулевой отбор зелёным.

Не входит. Индикатор разнообразия `H` — E2.8 (T-2.21); тепловые карты, «кем убит» и доход — T-1.5 и T-1.11; анимация появления карт и переход счётчика поколений — T-0.11.4. Строка «Поколение N → N+1» нижней полосы `wave_report` в фазу 0 не переносится по тому же решению — смена поколения здесь длится 100–300 мс.

Грабли. Ядро отдаёт только `{ template, params }` — собирать строку в UI руками запрещено (§14.6, §8.14). Тест дня 4 роняет ключ ТРЕМЯ способами, а не одним: добавленный только в `ru.json` — паритетом; добавленный в оба словаря, но не внесённый в белый список `UI_KEYS` того же файла, — проверкой «ключ вне инвентаря роняет сверку»; и пропавший из обоих сразу — проверкой инвентаря. Инвентарь закрыт в обе стороны, поэтому каждый новый ключ дня 6 правит и словари, и список. Карты обязаны появиться до старта таймера `build`, даже когда таймера ещё нет (§4.2): порядок закрепляется здесь, чтобы T-1.3 просто вставил таймер.

### T-0.6.6 · Оснастка: счётчик кадров и e2e полного забега
**Ядро:** нет · **ч:** 1,5 · **После:** T-0.6.5, T-0.1.8, T-0.5.8 (хук `window.__antigen`) · **Открывает:** T-0.7, T-0.12

Что и зачем. Критерий дня — измерение, и мерить нечем: нужен счётчик кадров, который считает только окно фоновой эволюции, сценарий действий на 15 волн и спек, прогоняющий забег в WebKit.

Спецификация. План T-0.6 — критерий «Полный забег без вылетов; фоновая эволюция не роняет FPS ниже 60»; GDD §17.8 — где меряется кадр (Pixi ticker); §4.2 — `evolving` поднимается при входе в `report`; D109 — представление не догоняет пропущенные тики; отчёт готовности фазы 0 §6 п. 6 — тот же приём для порогов дней 8 и 10; порог FPS дня 6 в документах к машине не привязан, привязка — умолчание по аналогии.

В репозитории появится. `apps/game/src/render/frame-stats.ts` (`FrameStats`, `startFrameStats`, `markEvolving`), `e2e/full-run.spec.ts`, `fixtures/runs/bloodstream-run.json`. Имя фикстуры без числа волн намеренно: забег кончается конечным состоянием автомата, а не обязательно пятнадцатой волной (D259), и счётчик в имени файла разошёлся бы с содержимым первым.

Контракт. `startFrameStats(app) → FrameStats` копит `frames`, `worstMs` и число кадров длиннее `1000 / 60` мс, но только между `markEvolving(true)` и `markEvolving(false)`. Сводка кладётся в `window.__antigen` — объект объявлен T-0.5.8 (`AntigenHook`), эта задача дополняет его полями `frameStats` (сводка счётчика) и `run` (номер волны, состояние автомата, флаг `evolving`, число завершённых поколений и `mode: 'worker' | 'fallback'` из T-0.6.3). Хук впервые попадает на БОЕВУЮ страницу: публикует его `main.ts`, а поле `parity` объявления становится необязательным — сегодня оно обязательное и живёт только в модуле страницы сверки. `index.html` получает метку `data-antigen-page="game"` — у `parity.html` такая метка есть, и заведена она ровно затем, чтобы спек не принял запасной ответ сервера за свою страницу. `fixtures/runs/bloodstream-run.json` — массив `BuildAction` по волнам, применяемый спеком через тот же хук; это тестовая фикстура, а не правило игры. Спек запускается с фиксированным `?seed=`.

Готово, когда. `pnpm exec playwright test e2e/full-run.spec.ts` зелёный. Одного «забег доигрался, консоль пуста» НЕ достаточно, и это не придирка: такой критерий проходит насквозь сборка, в которой нет ни Worker, ни эволюции, ни представления — ровно та дыра, которую день 5 нашёл у себя и закрыл следами, которые подменённый путь произвести не может. Поэтому спек сверяет НЕСКОЛЬКО независимых свидетельств, и каждое падает от своей подмены. (1) `page.workers()` Playwright содержит два воркера с адресом `core.worker` — единственное доказательство, что Worker вообще создан; `worker.on('close')` ловит его смерть. (2) `run.mode` равен `worker`: уход в fallback T-0.6.3 доигрывает забег неотличимо. (3) Число завершённых поколений равно числу волн, за которыми шёл `report`, — эволюция действительно считала, а не пропускалась. (4) Счётчик кадров окна эволюции ненулевой: `markEvolving` работает, и сводка меряет то самое окно. (5) Виды патогенов на слое `creatures` за первую волну — журнал доехал до представления. (6) Действия фикстуры сняли с остатка АТФ ровно цену построенного, а повторное действие на занятую клетку отвергнуто. (7) HP ядра, показанное игроку, за первую же волну опустилось ниже стартового, а у проигранного забега дошло до нуля (D280): спрашивать его ПОСЛЕ волны бесполезно — `coreHpRestore` возвращает полное (D22), — поэтому страница копит минимум сама, полем `render.minCoreHp` рядом с `peakViews`. Сборка, в которой живое HP не доехало до HUD, доигрывает забег как ни в чём не бывало: ровно то, что на прогоне читалось как «ядро не бьётся». Плюс автомат дошёл до `victory` или `defeat` (D259 — не обязательно до пятнадцатой волны), консоль и `pageerror` пусты. Абсолютный порог кадров проверяется локально на машине разработчика, в CI спек пишет сводку в `reports/` и падает только на вылетах (умолчание инструмента, как относительный порог `bench` дня 2).

Не входит. Бот-строитель `dense`, который заменит рукописную фикстуру, — T-0.8.5; фаззинг — T-0.9.3; запись реплея этого забега — T-0.10.5.

Грабли. Ждать в спеке по стенным часам нельзя: по D109 просадка кадра растягивает волну, и таймаут поймает исправную сборку. Ждать надо по полю `run` из `window.__antigen`. Потолок одного теста Playwright — 30 с по умолчанию, а полный забег идёт минуты: `test.setTimeout` поднимается явно, иначе критерий красный на исправной сборке. Умолчание параллельности — несколько воркеров Playwright на машине, поэтому абсолютный порог кадров в таком прогоне не меряется вовсе, и CI пишет сводку, а не сравнивает её с числом. «Консоль пуста» слепа ко всему, что происходит ВНУТРИ обоих воркеров: ошибки оттуда приходят сообщением `error` (§17.7), и спек обязан проверять именно его, а не только `pageerror` страницы. Каталог `reports/` в свежем клоне отсутствует — его создаёт сам спек. Фикстура расстановки подобрана вручную и может не пережить правку баланса дня 8 — тогда её чинит T-0.8.7, а не этот спек.

## День 7 — плейтест №1 (T-0.7, 4 ч)


План T-0.7: «Плейтест №1: 3–5 человек без объяснений; вопрос после 6-й волны „что изменилось у врагов?“; запись экрана». Критерий приёмки — «≥10 наблюдений; моменты непонимания карт».

Что говорить тестеру, какие три вопроса задавать и что считается **наблюдением** — GDD §24.6, блок «Бланк плейтеста №1» (D141). Доставка сборки и согласие на запись — D155. Единица счёта задана там же: порог дня проверяется по числу записей в бланках, а не «на глаз».

### Подготовить заранее

- **День 5 (за 2 дня).** Набрать 3–5 человек и раздать слоты на день 7. Лид в два дня — **умолчание**; в документах срока набора нет, но отчёт готовности фазы 0 §6 п. 3 прямо называет набор тестеров риском для M0, а день 7 стоит в середине недели 2 (план §7). Тестеру при приглашении не рассказывать, что игра про эволюцию: весь смысл дня — заметит ли он адаптацию без подсказки (план §1, цель фазы 0).
- **День 5.** Проверить, что вопрос дня «что изменилось у врагов?» вообще имеет шанс: карты мутаций собираются на дне 4 (T-0.4), показываются в цикле дня 6 (T-0.6).
- **День 6 (накануне).** Распечатать или скопировать бланк §24.6 по числу тестеров; в бланке уже предусмотрена строка согласия на запись экрана (D155).
- **День 6.** Зафиксировать способ доставки сборки — локальный запуск или временная ссылка (D155); прогнать её на чужой машине или в чужом браузере.
- **День 6.** Поставить и проверить внешний инструмент записи экрана пробной записью: в кадре должны быть поле, панель карт и HUD с сидом и счётчиком поколений (T-0.6 выводит сид на экран). Встроенной записи в фазе 0 нет — `?record=1` отнесён к фазе 2 (D140).
- **Замечание к ожиданиям.** Обучающий слой первых пяти минут — задача фазы 1 (план T-1.18), и её критерий ссылается на плейтест №1 как на проверку. На дне 7 этого слоя ещё нет, поэтому растерянность тестера в первые минуты — это наблюдение и материал, а не провал дня: критерий дня 7 — количество наблюдений, а не успех тестера.

### В день 7 по шагам

1. **0,5 ч — развернуть площадку.** Собрать сборку дня 6, открыть её тем способом, который проверен накануне (D155); разложить бланки; включить рекордер и убедиться на короткой пробе, что запись читается.
2. **2,0 ч — сессии с тестерами.** 3–5 человек подряд, каждому — вступительная фраза дословно из §24.6 и больше ничего. Три вопроса по бланку: после волны 6, НЕ ПОЗЖЕ волны 10 и в конце забега (§24.6, D141, уточнено D277). Второй вопрос задаётся в последней достигнутой фазе строительства, если до десятой волны забег не дожил, и спрашивает о СДЕЛАННОМ: доход между волнами включён (D278), и отвечать игроку есть чем — постройкой, единственной из пяти ветвей действий, которую исполняет прототип. Наблюдатель молчит и пишет; согласие на запись отмечается строкой в бланке до старта (D155).
3. **1,0 ч — свести наблюдения.** Перенести записи из бланков в один список, пронумеровать, у каждой указать тестера, момент и карту, к которой она относится. Проверить порог «≥10 наблюдений» (критерий плана) по числу строк списка; если строк меньше — добирается недостающий тестер в пределах вилки 3–5.
4. **0,5 ч — отделить непонимание карт.** Выписать вторым списком места, где тестер молчал или переспрашивал (третий вопрос бланка, §24.6) — это вторая половина критерия приёмки. Каждое повторившееся у двух и более тестеров превратить в карточку бэклога по правилам плана §11 (id, эпик, столп, «GDD §N», оценка ≤ 12 ч, критерий приёмки одной строкой).

Сумма: 0,5 + 2,0 + 1,0 + 0,5 = **4,0 ч** = часы плана.

### Артефакт

- Заполненные бланки (по одному на тестера) и сводный нумерованный список наблюдений — `docs/playtests/playtest-1.md` (**умолчание**: расположение в документах не задано).
- Отдельный список «моменты непонимания карт» в том же файле — вход для дня 8 и для карточек фазы 1.
- Записи экрана — вне репозитория (**умолчание**: размер и персональные данные в кадре; согласие покрывает запись, а не публикацию).
- Новые карточки в `docs/BACKLOG.md` (файл задан планом §11).

### Нужно извне

3–5 тестеров и их время; инструмент записи экрана; канал доставки сборки (локальный запуск или временная ссылка, D155); устное согласие на запись, зафиксированное в бланке.

---

## День 8 — Настройка: ручки, потолок адаптации, боты (T-0.8, 7 ч)

> **Часы дня не сошлись с планом: 8,75 ч разбиения против 7 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


День, в котором эволюция перестаёт быть свободной: три сложности становятся тремя наборами ручек `tuning.json`, потолок адаптации ограничивает сумму отклонений генома, а бот-строитель в `sim-cli` даёт первый воспроизводимый способ измерить утечку и подвинуть числа. Все игровые значения при этом остаются в `packages/content/data/tuning.json` — в коде дня 8 нет ни одного игрового литерала (§18.5). Здесь же снимается вторая половина критерия дня 3 (пороги по `dense` на `outbreak` и `carrier`, T-0.8.7): доход, бот и команда прогона существуют в единственном экземпляре и живут на этом дне.

### T-0.8.1 · Сложность и ручки настройки
**Ядро:** да · **ч:** 0,75 · **После:** T-0.3.1 (схема и файл `tuning.json`), T-0.3.3 (`MutationBudget`), T-0.3.7 (`biomass`) · **Открывает:** T-0.8.2, T-0.8.3, T-0.8.4, T-0.8.7
**Статус:** закрыта 2026-10-09 · [журнал дня 8, раздел «T-0.8.1»](agents/phase0-day8-log.md)

Что и зачем. Таблица трёх сложностей превращается в бюджет мутаций и множитель биомассы — это уже делают `runBudget` (`run/inputs.ts`) и `biomassDiff`, — а здесь добавляется то, чего не хватало: правило D132 «помощь отчаявшимся» в редакции D335 как чистая функция ядра и её ручки. Без неё ни бот, ни калибровка не знают, что именно меняет ползунок: часть забегов `outbreak` и `pandemic` играет бюджетом нижней сложности.

Спецификация. GDD §12.3 — таблица `carrier`/`outbreak`/`pandemic`: гены, амплитуда, множитель биомассы, число ниш, целевая утечка. §24.3 — ветка `difficulty` схемы и стартовый `tuning.json`; D201 — какие ключи обязаны быть в схеме и файле. §11.4 — `B_diff(w) = floor(B(w) × difficultyMult)`, реализована в `biomassDiff` T-0.3.7. §8.8 п. 2 — из чего складывается `lockedGenes`. D132, D197, D330, D335 — правило беспомощности: что такое ступень, считается ли волна 1, сколько раз оно срабатывает. §8.18 — абзац «Помощь отчаявшимся» и таблица ручек; §18.5 — раздел `run`.

В репозитории появится. `packages/core/src/run/step-down.ts` (`StepDownState`, `initialStepDown`, `lowerDifficulty`, `stepDownAfterWave`, `stepDownBudget`, `runBudgetAt`); публичный `leakPermille` в `packages/core/src/sim/simulate.ts` (формула утечки §12.5 была приватной, а правилу нужна именно она); ручки `run.stepDownLeakPermille` (600) и `run.stepDownWaves` (2) в `tuning.json`, `tuning.schema.json`, типах и загрузчике `content/index.ts`; `packages/core/test/step-down.test.ts`. Проводка: поля `difficulty` и `stepDown` в `RunModel` и утечка в событии `waveEnded` — `apps/game/src/state/run.ts` (файл T-0.6.4); состояние правила и `onGeneration` в строке волны и в итоге забега раннера — `packages/sim-cli/src/bots/index.ts`; `step_down_wave`, `stepDownRuns`, `stepDownWaves` и строка `step_down_runs` — `bots/report.ts` и команда `bots`; колонка «Ступень D132» на странице лаборатории. `DifficultyId` и `DIFFICULTY_IDS` уже стоят в `content/index.ts`, `resolveBudget` не заводится: это `runBudget` с другим порядком параметров.

Контракт. `lowerDifficulty(d: DifficultyId): DifficultyId | null` — сложность на позицию ниже в порядке `DIFFICULTY_IDS` (`pandemic` → `outbreak` → `carrier`), у `carrier` — `null`. `interface StepDownState { badWaves: number; steppedAfterWave: number }` — плохих волн подряд, считая со 2-й, и волна, после которой бюджет понижен (0 — не понижен). `stepDownAfterWave(tuning, d, wave, leakPermille, state): StepDownState` — чистая: плохая волна — утечка СТРОГО выше `run.stepDownLeakPermille`; серия в `run.stepDownWaves` плохих волн ставит ступень, если у `d` есть нижняя строка; хорошая волна обрывает серию; волна 1 и все волны после ступени состояния не меняют (D335); на `carrier` серия считается, флаг остаётся снятым (D330); без изменений возвращается та же ссылка. `stepDownBudget(tuning, d, b): MutationBudget` — заменяются только `genes` и `amplitudePermille` значениями нижней строки `tuning.difficulty`, а `nicheCount` и `lockedGenes` остаются от сложности запуска (D335); у `carrier` — тот же объект. `runBudgetAt(content, biome, d, state): MutationBudget` — бюджет забега В ДАННЫЙ МОМЕНТ: `runBudget` до ступени и `stepDownBudget` после; им живут и поколения, и запасной состав. Правило зовут автомат (в `transition` на событии `waveEnded`, до заказа поколения), раннер ботов и — с T-0.10.4 — `verifyReplay`: ступень в файл реплея не пишется, а выводится из утечек проверенных волн (§17.6). `biomass()` и `biomassDiff()` заведены T-0.3.7 и здесь не создаются и не меняются.

Готово, когда. `pnpm vitest run packages/core/test/step-down.test.ts` зелёный целиком — в нём тесты «две плохие волны подряд, начиная со второй, дают ступень на второй из них», «волна 1 в счёте не участвует: плохая первая волна серию не начинает (D335)», «ступень однократна: после неё состояние не меняется ни плохими, ни хорошими волнами (D335)», «на carrier ступени нет: серия считается, флаг «ступень понижена» остаётся снятым (D330)», «меняются только гены и амплитуда, взятые у нижней строки; ниши и запертые гены остаются (D335)»; `pnpm vitest run apps/game/test/run-machine.test.ts -t "D132"` — поколение, заказанное отчётом 3-й волны, живёт бюджетом нижней сложности; `pnpm vitest run packages/sim-cli/test/bot-run.test.ts -t "D132"` — то же в раннере, и мутаций в потомках после ступени меньше; `pnpm vitest run packages/content/test/schema.test.ts` проходит на стартовом `tuning.json` целиком, вместе с границами новых ручек.

Не входит. Починка `tuning.schema.json` по D121 — T-0.3.1 (день 3 не проходит собственный критерий без валидной схемы, поэтому чинит её первым и единственным). Экран выбора сложности `run_setup` и профиль `custom` — фаза 1 (E1.5, §14.1); для `custom` и правленых профилей лаборатории «нижняя строка» не определена (D335). Калибровка самих значений — T-0.8.7. Проверка реплея и поле ступени в нём — T-0.10.4: функцию она только зовёт. Третий источник `lockedGenes` — «открытые контрмеры» по `requiresAny` (§8.8) — вопрос реестра «Требует решения до начала», здесь не решается.

Грабли. (1) Волна 1 не в счёте, поэтому ступень наступает не раньше конца 3-й волны; тест, в котором плохи только 1-я и 2-я, обязан оставаться без ступени. (2) Ступень решается ДО заказа поколения: в `transition` на `waveEnded`, а не после `startEvolution` — иначе первое поколение после ступени пойдёт ещё старым бюджетом, и тест «поколение, заказанное отчётом 3-й волны» покраснеет. (3) Однократность: после ступени счётчик не ведётся, и «Пандемия» не доходит до бюджета «Носителя»; повторные плохие волны не должны даже менять ссылку состояния. (4) Утечку для правила берёт ядро (`leakPermille`), а не утёкшая биомасса как есть и не копия формулы в `sim-cli`: `metrics.ts` зовёт ту же функцию. (5) Порог и длина серии — ручки, литералы 600 и 2 в ядре недопустимы. (6) Профиль лаборатории правит `difficulty.{d}.*` только у своей базы, поэтому после ступени забег играет нетронутой нижней строкой и правка выпадает из него; страница обязана показывать ступень — колонка «Ступень D132». Значения ручек не трогать: их двигает только T-0.8.7.

### T-0.8.2 · Потолок адаптации и клампинг суммы отклонений
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.2 (`ceiling`, `deviationSumPermille`), T-0.3.6, T-0.8.1 · **Открывает:** T-0.8.7, T-1.9
**Статус:** закрыта 2026-10-09 · [журнал дня 8, раздел «T-0.8.2»](agents/phase0-day8-log.md)

Что и зачем. Вторая половина критерия дня: штамм не может «взорваться» — сумма нормированных отклонений от дикого типа зажимается потолком волны прямо в нормализации мутации.

Спецификация. GDD §8.15 + D17 — `ceiling(w) = ceilingA + ceilingB·w` (1.0 + 0.15·w, максимум 6.0) и что именно ограничивается: `Σ|v_i − d_i| / range_i`, для `speed`/`hp`/`size`/`mutability` — от 1.0 при `range` 1.4 / 3.5 / 1.3 / 1.5, для остальных `range = max − min`. §7.5 правило 8 и правило 10 (порядок фиксирован), плюс «если нарушение остаётся при `delta = 0` — потомок = родитель». D131 в редакции D203, D221 и D224 — шаг починки: он действует с дня 3 и здесь не пишется. §7.6 — проверочный пример «Панцирные» (1.11). §17.2 + D80 — целые и `roundHalfUp` (заведена T-0.1.9). D202 — потолок считается от ЗАВЕРШЁННОЙ волны и приходит в нормализатор готовым числом.

В репозитории появится. Одна запись в порядке правил `normalizeMutation`: `RULE_ORDER` (2, 3, 7, 8) в `packages/core/src/genome/normalize.ts` — один список на обе формы вместо двух, различавшихся ровно правилом 8; `packages/core/test/ceiling.test.ts` (тест на 1 000 поколений, проверка «потолок связывает», границы D203 с правилом 8, ранг D221). Охранный тест дня 3 в `packages/core/test/genome.test.ts` («потолок адаптации в нормализации мутации не действует: правило 8 — объём T-0.8.2») переписан на обратный, а не удалён: половина про мутацию инвертирована, половина про полную нормализацию оставлена. Ключ `evolution.ceilingB` переведён из закрытых ключей страницы лаборатории в её рычаги (`apps/game/src/dev/difficulty/levers.ts`, предел §8.18).

Контракт. `ceiling(tuning: Tuning, completedWave: number): number` и `deviationSumPermille(content: ContentIndex, g: Genome): number` объявлены и реализованы T-0.3.2, эта задача их не создаёт и сигнатур не меняет. `normalizeMutation(content, pop, slot, parentSlot, mutated, limits)` — сигнатура тоже T-0.3.2 (D202: в нормализатор приходят уже вычисленные `GenomeLimits`, номера волны в нём нет); с T-0.8.2 она применяет правило 8 после правил 2, 3 и 7. Шаг починки не меняется: запас считается относительно кандидата с возвращённым геном (D203), среди усугубляющих урезается ген с наибольшим вкладом, при равных — с меньшим индексом (D221), при неудаче поправки — двоичный поиск (D224); нарушение, принесённое родителем, оставляет потомка равным родителю. Тест гонит 1 000 поколений `evolve` от популяции, рождённой оператором из дикого типа, с приспособленностью из `rng` вместо `simulateWave` (потолок не зависит от отбора, а прогон на симуляции в тест не влезает); ограничения ставит `generationLimits(tuning, w, budget)`, потолок читается через `ceiling(tuning, w)`.

Готово, когда. `pnpm vitest run packages/core/test/ceiling.test.ts -t "сумма нормированных отклонений любого генома ≤ 1,75 на волне 5 и ≤ 4,0 на волне 20 (тест на 1 000 поколений)"` и `pnpm vitest run packages/core/test/genome.test.ts -t "потолок адаптации действует и в нормализации мутации"`; обе проверки красные, пока в `RULE_ORDER` нет 8.

Не входит. Расширение `normalizeFull` на гены фаз 1–2, импорт кода линии и пересев — T-1.9, где стоит зонтичное имя `normalizeGenome`; сама пара `normalizeMutation`/`normalizeFull` заведена T-0.3.2. Шаг починки D131 — день 3 (D203). Выбор значений `ceilingA`, `ceilingB` и `ceilingMaxPermille` — T-0.8.7.

Грабли. (1) Термины D131 закрыты решениями D203 (запас и вклад считаются от кандидата с возвращённым геном, в единицах хранения; `range` — `GENE_RANGE` из `genes.json`), D221 (ранг — вклад, тай-брейк — меньший индекс гена) и D224 (двоичный поиск); открытых вопросов про игру у карточки нет. (2) Три «естественные» реализации шага (пополам, на единицу, прямой пересчёт) одинаково соблюдают потолок и дают три разные популяции — H19, — поэтому шаг один, D224. (3) Имя теста перенесено из критерия приёмки плана дословно, но пара 1,75 и 4,0 верна только при `ceilingB = 0.15`, а §8.18 объявляет `ceilingB` ручкой с диапазоном 0,10–0,20, которую двигает T-0.8.7: числа тест берёт из `ceiling(tuning, w)`, а не литералами. (4) Правило сдвигает хэши волн только у забегов, где потолок связал мутацию, а не у всех; эталоны переснимаются по факту, не по карточке. (5) Охранный тест дня 3 — единственный, который обязан покраснеть от подключения: если красных больше, подключено что-то лишнее.

### T-0.8.3 · Мягкие меры на разнообразие и иммигранты
**Ядро:** да · **ч:** 1,5 · **После:** T-0.3.6 (`DiversityState`), T-0.1.9 (`LOG2_PERMILLE`), T-0.8.1 · **Открывает:** T-0.8.6, T-0.9
**Статус:** закрыта 2026-10-09 по своему критерию; порог «новой линии» (D225) вынесен из карточки и ждёт замера и числа владельца · [журнал дня 8, разделы «T-0.8.3»](agents/phase0-day8-log.md)

Что и зачем. Тела трёх вызовов, которые псевдокод `evolve` уже делает: включение мягкого давления, самая малая ниша и замена последних мест элиты иммигрантами. Без них популяция схлопывается (§8.10) и калибровать нечего. Фаза 0 работает на двух мерах из трёх — (б) и (в): мера (а), «жёсткие квоты», в неё не входит (D336).

Спецификация. GDD §8.10 — обе энтропии, пороги (951 / 1200 / 1393 ‰ при трёх, четырёх и пяти нишах), гистерезис 1,15, меры (а)/(б)/(в); D18 — почему детектор вырождения считается не по кластерной `H`. D336 — что такое мера в фазе 0: (а) исключена, (б) даёт самой малой нише `min(3, genes + 1)` генов, (в) ставит иммигрантов на последние места списка элиты. D27 — иммигрант: дикий тип и штатная мутация, `parentIndex = −1`, `fitness.value = −1`. D209 — малая ниша считается по распределению всей оценённой популяции до отбора. D210 — план замещения известен до шага объяснения. D26 — `MutationCard.eliteIndex` — место в списке элиты, по которому `composeWave` берёт геном без поиска. §8.17 — где в `evolve` стоят вызовы. §8.18 — ручки `entropyThresholdRel`, `entropyHysteresis`, `entropyGenerations`, `immigrants`. D126 — прецедент: состояние забега живёт в состоянии забега и восстанавливается прогоном с волны 1.

В репозитории появится. `packages/core/src/evolve/diversity.ts`: `entropyThreshold`, `entropyThresholdOf`, `softPressureActive`, `advanceDiversity`, `smallestNiche`, `immigrantSlots`, `phenoEntropyPermille`, `degenerateArmed` (`entropyPermille` пришла раньше, с раннером ботов T-0.8.4; тип `DiversityState` и `emptyDiversity()` заводит T-0.3.6). Тело `evolve` (`packages/core/src/evolve/evolve.ts`): мера (б) и замещение иммигрантами. Шаги (2а) и (3а) конвейера в `packages/core/src/evolve/generation.ts`: память продвигается по `H` ниш этой популяции, карты строятся для пережившей замещение части элиты. Ручка `evolution.entropyGenerations` (2) в `tuning.json`, `tuning.schema.json` и загрузчике `content/index.ts`. Проводка раннера и отчёта: поле `softPressure` в строке волны (`packages/sim-cli/src/bots/index.ts`), `softPressureRuns` и `softPressureWaves` в сводке и строка `soft_pressure_runs` в stdout. Ключи `entropyThresholdRel`, `entropyHysteresisPermille` и `immigrants` переведены из закрытых ключей страницы лаборатории в её рычаги (`apps/game/src/dev/difficulty/levers.ts`, пределы §8.18). Тесты: `packages/core/test/diversity.test.ts`, блок T-0.8.3 в `packages/core/test/evolution.test.ts`, `packages/sim-cli/test/soft-pressure-report.test.ts`.

Контракт. `entropyThreshold(tuning, k): number` — `roundHalfUp(entropyThresholdRel × LOG2_PERMILLE[k − 1])`, по таблице из T-0.1.9. `softPressureActive(st, hPermille, thresholdPermille, tuning): boolean` — включение, когда `H` ниже порога `evolution.entropyGenerations` поколений подряд, считая текущее; выключение при `H × 1000 ≥ порог × entropyHysteresisPermille` — сравнение целых без деления. `advanceDiversity(st, hPermille, k, tuning): DiversityState` — чистая, возвращает новое состояние. `smallestNiche(niches, k): number` — занятая ниша с наименьшим числом геномов, при равенстве меньший id; пустая не считается. `immigrantSlots(tuning, st, eliteCount): number[]` — последние `evolution.immigrants` мест списка элиты, пока меры включены; единственный источник плана для `evolve` и для конвейера. `phenoEntropyPermille(content, population)` и `degenerateArmed(st, generation, tuning)` — чистые функции детектора вырождения (D18); его проводка и триггер — E1.10. Ни одна сигнатура задним числом не меняется: `diversity: DiversityState` стоит последним параметром `evolve` и `stepGeneration` с дня 3 (T-0.3.6); шаг поколения возвращает в `GenerationResult.diversity` продвинутое состояние, а не эхо аргумента (D264), потому что `postMessage` уносит аргумент копией и памяти иначе негде жить. В сигнатуре §8.17 слота под двухпоколенную память нет, а модульная переменная сломала бы параллельные забеги и реплей. Мера (б): потомки самой малой ниши по `population.niches` входа мутируют `min(3, budget.genes + 1)` генами. Мера (в): после порождения потомков последние `immigrants` мест элиты занимают иммигранты — дикий тип и штатная мутация с `budget.genes` генами тем же оператором и теми же ограничениями, `parentIndex = −1`, `fitness.value = −1`, в состав волны они до первой оценки не попадают; потомки заменённых получают `parentIndex = −1` и пустой журнал; `explain` строит карты по `elite.subarray(0, μ − immigrants)`, а `GenerationResult.elite` остаётся полным.

Готово, когда. `pnpm vitest run packages/core/test/diversity.test.ts -t "мягкие меры включаются при H ниже порога два поколения подряд и выключаются при 1,15 × порога"` — критерий дня; `pnpm vitest run packages/core/test/diversity.test.ts -t "мера (в)"` — слоты иммигрантов, `parentIndex` и `value` равны −1, потомки порождены до замещения, иммигранты проходят нормализацию; `pnpm vitest run packages/core/test/evolution.test.ts -t "T-0.8.3"` — память шага и карты только для пережившей части элиты; `pnpm vitest run packages/sim-cli/test/soft-pressure-report.test.ts` — флаг в строке волны и сводка отчёта.

Не входит. Объявление `DiversityState` и `emptyDiversity()` — T-0.3.6. Мера (а), «жёсткие квоты» (D336): `select` остаётся функцией без состояния разнообразия, недобор ниши добирается лучшими глобально. Fallback по вырождению, его триггеры и проводка детектора — E1.10 и T-0.9.4 (§8.16). Индикатор разнообразия в HUD — фаза 1 (E1.5, §9.4). Порог «новой линии» (D225): нужны замер и число владельца, это отдельное решение D. Значения ручек — T-0.8.7.

Грабли. (1) Детектор вырождения считается **не** по кластерной `H` (D18): k-means делит на k кластеров даже вырожденную популяцию. Метрика — распределение по квантованным фенотипам, K = 4 поколения подряд, детектор активен с поколения ≥ 6, тревога снимается на гистерезисе 1,2. (2) Замещение идёт ПОСЛЕ порождения потомков (§8.17): иммигрант, порождающий потомков до первой оценки, был бы вторым отличием от псевдокода; тест сравнивает потомков при нуле и при четырёх иммигрантах. (3) Иммигрант строится в черновой популяции: оператор рождает потомка в соседнем слоте ТОЙ ЖЕ популяции и сравнивает его с родителем, а дикого типа в `next` нет; мутация «слот в слот» обнулила бы сертификат нормализации, и пределы потомка не проверялись бы — тест ставит предел стоимости, равный стоимости дикого типа. (4) Малая ниша берётся по `population.niches` входа, а не по нишам элиты нового поколения (D209): иначе меру получили бы потомки ниши, у которой родителей нет. (5) Карта хвостового места элиты указала бы на слот иммигранта и обещала бы группу чужого генома (D26), поэтому план замещения известен до `explain` (D210); карт при этом остаётся ровно три. (6) Выключение сравнивается без деления: «H ≥ 1,15 × порога» при трёх нишах — это H ≥ 1094, а не 1093. (7) Порог, гистерезис, длина серии и число иммигрантов — контент; литералов 600, 1150, 2 и 4 в ядре недопустимо. (8) Порог «новой линии», отложенный D225, здесь **не** закрыт: при неизменном числе ниш паросочетание всегда полное, поэтому статус сегодня выпадает только на первом поколении, и `T_CONSOLIDATE`, досье и правило «не более одной карты на нишу» опираются на стабильность id, но не на признак новизны. Замер дня 3 (`docs/agents/phase0-day3-log.md`): отношение квадрата смещения центра к квадрату радиуса кластера имеет медиану 0,45 при квартилях 0,2 и 1,29 и девяностом процентиле 2,74, то есть порог «дальше радиуса» даёт около трети кластеров и имена мельтешат. Множитель — число игры, его назначает владелец по замерам на трёх сложностях, а не проба дня 3 на одной расстановке.

### T-0.8.4 · Доход волны и headless-раннер забега (оснастка)
**Ядро:** частично (`economy.ts` — ядро, раннер — `sim-cli`) · **ч:** 1,75 · **После:** T-0.2.6 (`simulateWave`, `protoLayout`), T-0.3.6, T-0.3.7, T-0.4.4, T-0.5.6 (`applyBuildAction`), T-0.8.1 · **Открывает:** T-0.8.5, T-0.8.6
**Статус:** закрыта 2026-10-06 · PR #30 · [журнал дня 8](agents/phase0-day8-log.md)

Что и зачем. Чем будет запущен критерий дня: сам забег без представления — цикл «строительство ботом → волна → доход → оценка → поколение», повторённый заданное число волн от одного сида. Эта задача — единственный владелец `economy.ts` и файла `packages/sim-cli/src/bots/index.ts`: день 3 своей минимальной версии больше не пишет.

Спецификация. GDD §11.2 — `waveIncome` дана кодом дословно, вместе с путём `packages/core/src/economy.ts`; §11.1 — стартовый капитал. §4.2 и §8.2 — порядок `build → wave → report` и конвейер поколения. §8.17 — порядок вызовов `composeWave`, `evaluate`, `explain`, `evolve`. §17.4 и D107 — `hashWaveEnd` как строка 16 hex. D119 — проверка «нельзя перекрыть путь» живёт в `applyBuildAction`, а не в вызывающем коде. D132 (подтверждён D197) — где применяется понижение бюджета. D196 — забег, в котором ядро уничтожено раньше последней волны, доигрывается до конца и из выборки не выбрасывается. §18.5 — почему литералы дохода не остаются в коде.

В репозитории появится. `packages/core/src/economy.ts` (`waveIncome`, `killedCost`); `packages/sim-cli/src/bots/index.ts` (`Builder`, `BuildContext`, `runBotRun`, `BotRunResult`, `runBots`); `packages/sim-cli/test/bot-run.test.ts`.

Контракт. `waveIncome(tuning, w, killedCost, killedCostInAura, leakedBiomass, difficultyMultPermille): number` — тело §11.2; шестой параметр `tuning` добавлен мной (выбрано мной), чтобы литералы `40/8/15/2` уехали в `tuning` по §18.5 «ядро чисел не содержит». `killedCost(content, spec: WaveSpec, telemetry: GroupTelemetry[]): number` — сумма стоимостей убитых за волну; без неё `waveIncome` нечем вызвать. `interface Builder { build(ctx: BuildContext): BuildAction[] }` — вызывается один раз на фазу строительства, действия проходят через `applyBuildAction`. `runBotRun(content, opts: { seed, difficulty, biome, waves, builder }): BotRunResult`; `BotRunResult` хранит по волне `leakPermille`, `hashWaveEnd: string` (16 hex, §17.4 и D107 — одна величина с `WaveResult.hash`, объявлена T-0.2.6), `atp`, `entropyPermille`, число аномалий и флаг `fallback` (поле `WaveSpec.fallback` объявлено T-0.2.3, здесь только читается). `runBots(opts & { runs }): BotRunResult[]` — сиды прогонов от одного мастер-сида. Обнуление HP ядра забег **не** обрывает (D196): раннер доигрывает все `waves` волн так, как если бы ядро выдержало, а факт гибели несёт поле `defeatWave: number` результата — номер волны, на которой ядро уничтожено, и −1, если оно выстояло.

Готово, когда. `pnpm vitest run packages/sim-cli/test/bot-run.test.ts -t "Тот же сид → та же расстановка"` — два прогона одного сида дают одинаковую последовательность `hashWaveEnd` и одинаковую расстановку.

Не входит. Сам бот `dense` — T-0.8.5; команда `sim-cli bots` и метрики — T-0.8.6. Таблица §11.5 на 20 волн, боссы и чемпион — T-1.4 (в фазе 0 чемпион не выпускается, D149). Улучшения, продажа и перестановка — T-1.14.

Грабли. Доход по плану — задача T-1.4 (фаза 1), но критерий дня 8 без него не измеряется: 100 прогонов на одном стартовом капитале дают утечку, не связанную с ручками. Берётся только §11.2 без бонуса ауры `t_helper.b1` (башня фазы 1): вопрос, что делать с бонусом до появления башни, стоит в разделе «Требует решения до начала» общей части. Второе: путь `packages/core/src/economy.ts` назван в §11.2 дословно, но в дереве §17.1 его нет — файл заводится сверх дерева и берёт ровно две функции.

### T-0.8.5 · Бот-строитель `dense`
**Ядро:** нет (зовёт ядро, своих чисел не заводит) · **ч:** 1 · **После:** T-0.8.4 · **Открывает:** T-0.8.6, T-0.8.7, T-2.22
**Статус:** закрыта 2026-10-06 · PR #30; бот второй редакции — D333 · [журнал дня 8](agents/phase0-day8-log.md)

Что и зачем. Единственный игрок, который есть у дня 8: детерминированный от сида строитель, моделирующий опытного игрока. Он и даёт «100 прогонов бота» из критерия.

Спецификация. D120 — алгоритм по шагам (цель, порядок перебора, выбор башни, тай-брейк); D329 — геном, против которого считается `dpsEffective`; D333 — покупки, пока хватает АТФ, и маршрут врага вместо `distBase`. GDD §18.1 — строка `dense` в таблице ботов и «читают карты через `MutationCard.counterHints`». D77 — что такое `distBase` (базовое поле расстояния, одно на биом, цены только `base(cell)`). §6.2 + D112 — откуда берётся `dpsEffective`. §5.2 — `canPlace`.

В репозитории появится. `packages/sim-cli/src/bots/dense.ts` (`denseBot`); `packages/sim-cli/test/dense.test.ts`.

Контракт. `denseBot(opts): Builder`, где `Builder` и `BuildContext` объявлены T-0.8.4 (`Builder.build(ctx: BuildContext): BuildAction[]`) — единственная форма бота в фазе 0; функции `denseBot(content, layout, atp, distBase): BuildAction | null` не существует. Цель — строимая клетка с максимальным покрытием маршрута врага (D333: клетки, где существа прошли в прошлой волне, перед первой волной — пути дикого типа по сосудам; в `BuildContext` его несёт поле `lastResult`); клетки перебираются по возрастанию `(y, x)`; в фазе строительства бот покупает, пока `atp ≥ cost`; башня выбирается по `max(dpsEffective / cost)`, тай-брейк — меньший id. Если карта волны называет контрмеру с префиксом `tower:`, которой ещё нет на поле, покупается она; не хватает АТФ — бот копит и ничего другого не покупает. Подсказки не про башни в фазе 0 игнорируются: арсенал — четыре башни T-0.2.1.

Готово, когда. `pnpm vitest run packages/sim-cli/test/dense.test.ts -t "Тот же сид → та же расстановка"`; в том же файле кейс «бот не ставит башню, перекрывающую путь» — `applyBuildAction` отказывает, бот берёт следующую клетку.

Не входит. Продажа башни с долей убийств < 5 % две волны, боты `spread` и `lazy` — T-2.22. Бот `static` не заводится ни здесь, ни на дне 3: его в фазе 0 не существует. Улучшения — T-1.14. Подсказки-вакцины — фаза 1 (E1.9).

Грабли. D120 оставил два места незакрытыми: против какого генома считается `dpsEffective` (§18.1 говорит «с учётом стойкостей текущей элиты», не называя, какой) и что считать «покрытием пути». Оба закрыл D329 (пункт 19 раздела «Требует решения до начала»), а D333 заменил в нём «одну покупку за фазу» и маршрут по `distBase`; параметров у `denseBot` нет — выбор записан в решениях журнала. §18.1 и столп P-C: бот читает карты, а не геномы популяции, — игрок геномов тоже не видит.

### T-0.8.6 · Метрики и команда `sim-cli bots` (оснастка)
**Ядро:** нет · **ч:** 1 · **После:** T-0.8.3, T-0.8.5 · **Открывает:** T-0.8.7, T-2.23
**Статус:** закрыта 2026-10-06 · PR #30 · [журнал дня 8](agents/phase0-day8-log.md)

Что и зачем. Чем измеряется критерий: команда, которая гонит N забегов бота и сводит их в одно число — медиану утечки 15-й волны.

Спецификация. GDD §18.2 — определения метрик и их id (`leak_permille[w]`, `H[w]`, `ttk_ticks[w]`, `fallback_rate`, `anomalies`). §12.5 — `leak_permille = leakedBiomass × 1000 / spawnedBiomass`. D133 — что именно меряет критерий дня и с каким допуском. D196 — медиана считается по всей выборке, включая погибшие забеги, а `defeated_runs` и `defeat_wave` печатаются рядом с ней. §17.1 — команда `bots` в перечне `sim-cli`. D150 — образец записи прогонов в `reports/`. §17.5 — типы событий `SPAWN`/`DEATH`, из которых считается `ttk_ticks`.

В репозитории появится. `packages/sim-cli/src/metrics/metrics.ts` (`leakPermille`, `entropyPerWave`, `ttkTicks`, `fallbackRate`, `anomalies`); команда `bots` в `packages/sim-cli/src/index.ts` — единственный владелец этой команды в фазе 0; `packages/sim-cli/test/metrics.test.ts`.

Контракт. `pnpm sim-cli bots --bot dense --difficulty <id> --runs <n> --waves <n> --seed <hex> [--out reports/bots-<date>.json]` (имена флагов выбраны мной) — единственная форма команды: `--bot static` не существует, `--seed` принимает hex. В stdout — медиана `leak_permille[15]` и её разница с `tuning.difficulty[<id>].leakTargetPermille`, а рядом с ней две величины D196: `defeated_runs` — сколько забегов выборки погибло, и волны их гибели; в файл — по прогону кривая утечки, энтропия, `ttk`, аномалии, fallback и `defeat_wave` (−1 у выживших).

Готово, когда. `pnpm sim-cli bots --bot dense --difficulty outbreak --runs 2 --waves 15` печатает медиану, рядом с ней `defeated_runs` и волны гибели (D196), и пишет файл отчёта, в котором у каждого прогона есть `defeat_wave` (−1 у выжившего); `pnpm vitest run packages/sim-cli/test/metrics.test.ts -t "leak_permille считается по волне, а не накоплением"`.

Не входит. `surprise_share`, `answered_share`, `reserve_answers`, команды `nightly` и `report` — T-2.23, T-2.24. Шардирование по `worker_threads` — T-0.9 (фаззинг) и T-2.23.

Грабли. Критерий дня — медиана `leak_permille[15]`, то есть утечка 15-й волны, а не накопленная за забег и не среднее (план говорит «средняя», §18.4 — «медиана»; расхождение закрыто D133). Погибшие забеги из выборки медианы **не** выбрасываются и 1000 ‰ им не приписывается: они доигрываются и дают собственную утечку 15-й волны (D196) — выбраковка убрала бы ровно самые тяжёлые прогоны. §18.4 задаёт ту же тройку как медиану `dense` + `spread`, а день 8 строит только `dense`.

### T-0.8.7 · Калибровка трёх сложностей
**Ядро:** нет · **ч:** 1,25 · **После:** T-0.8.2, T-0.8.6 · **Открывает:** T-0.12, T-2.24
**Статус:** закрыта 2026-10-11 по решению владельца · строки приняты как D337, приёмка командой на итоговом `tuning.json` записана в [журнале дня 8, раздел «T-0.8.7»](agents/phase0-day8-log.md); буквально не выполнено одно: `carrier` на сиде карточки на полпромилле ниже нижней кромки допуска — известное свойство строки, которое владелец оставил 2026-10-09

Что и зачем. Собственно «настройка»: прогнать бота на трёх сложностях и подвинуть ручки `tuning.json` так, чтобы утечка встала на целевые значения. Это единственная задача дня, которая меняет числа. Здесь же снимается вторая половина критерия приёмки дня 3: те же прогоны на двенадцати волнах отвечают на вопрос «эволюция не обязана пробивать меняющуюся оборону».

Спецификация. D133 — метрика и допуск ±5 п. п. D196 — выборка медианы: погибшие забеги доигрываются и считаются наравне со всеми, а их число и волны гибели выписываются рядом. §18.4 — целевые значения по сложностям. §18.5 — перечень ручек и правило «единственный файл параметров — `tuning.json`, ядро чисел не содержит». §8.18 — диапазон настройки каждой ручки (за него не выходить). §18.6 — правки вносит человек через PR, автозапись — только в ветку `balance/nightly`. `ANTIGEN_PLAN.md` §2, строка T-0.3 — вторая половина её критерия приёмки, перенесённая сюда решением о стыках; перенос требует одной строки правки плана по протоколу `antigen-docs`.

В репозитории появится. Переснятый `packages/core/test/__snapshots__/explain.test.ts.snap` (снапшоты дня 4 стоят на тех же ручках). Изменённые значения в `packages/content/data/tuning.json` (`evolution.*`, `fitnessWeights.*`, `difficulty.*`); три файла `reports/bots-<date>.json` (в репозиторий не коммитятся); снятые медианы — строкой в описании PR.

Контракт. Меняются только значения и только внутри диапазонов §8.18; ключи и структура файла не трогаются; ни одно число не переезжает в исходники.

Готово, когда. `pnpm sim-cli bots --bot dense --difficulty <id> --runs 100 --waves 15` трижды, для `carrier`, `outbreak` и `pandemic`, даёт медиану `leak_permille[15]` ~10 %, ~25 % и ~45 % с допуском ±5 п. п.; вместе с медианой в запись дня выписываются `defeated_runs` и волны гибели каждой из трёх выборок (D196). Плюс два прогона за день 3 (его критерий приёмки дословно): `pnpm sim-cli bots --bot dense --difficulty outbreak --waves 12` даёт ≤30 %, `pnpm sim-cli bots --bot dense --difficulty carrier --waves 12` даёт ≤15 %; значения выписываются в запись дня и в описание PR.

Не входит. Первая половина критерия дня 3 (тест «утечка растёт с ≤5 % до ≥30 % за 12 поколений») — T-0.3.9, она бота не требует. Ночные прогоны и автоматические предложения по `tuning.json` — T-2.24. Цели по `H`, «сюрпризу» и резерву АТФ — T-2.23. Регрессия баланса по `sellRefund` — T-2.24.

Грабли. Калибровка начинается не с канонических строк C9 до 2026-10-08: потолок интервала выпуска (D332), бот `dense` (D333) и строки амплитуды и множителя (D334) — стартовые числа, снятые на игре без T-0.8.1–T-0.8.3; после этих карточек их надо перемерить (D211, D219): первый проход перемера сделан, амплитуды `outbreak` и `pandemic` — 420 и 500 ‰ (D337), остальное и закрытие карточки — за владельцем. Правка `tuning.json` меняет `contentHash`: записанные до неё реплеи и фикстуры помечаются несовместимыми (§18.6, D135) — калибровку заканчивать до эталонов дня 10. Прогон 3 × 100 забегов длинный, порог привязан к M2 (отчёт готовности фазы 0, §6 п. 6): в CI он не проверяется, снимается на машине разработчика. Числа дня 3 в калибровку НЕ переносятся (D219): статичная расстановка критерия дня 3 стоит 920 АТФ при 300 на старте и ≈361 к волне 2, то есть это оборона уровня волны 8 против волн 2–13, и в живом забеге её не бывает. Сверять с её кривой нельзя, брать 77,7 % как «худший случай» нельзя; бот меряется на обороне, которую действительно способен построить. Вместе с калибровкой переснимаются и снапшоты дня 4 (`packages/core/test/__snapshots__/explain.test.ts.snap`): они стоят на `evaluate`, а тот читает `fitnessWeights`, `evalBudgetMin`, `biomass` и `difficulty.<id>.niches` — после правки ручек `pnpm test` покраснеет снапшотом, и это не регрессия `explain`. Второе: после правки ручек (`mutationAmplitudePermille`, `niches`, веса приспособленности, коэффициенты `biomass`) калибровку дня 3 надо ПЕРЕСНЯТЬ целиком по порядку D211 — порог парного эффекта выведен из калибровочной медианы старых ручек и переживёт их правку только случайно; `pnpm test:slow` в CI не стоит, и напомнить об этом некому.

## День 9 — Фаззинг, аномалии, fallback (T-0.9, 6 ч)

День замыкает контур защиты от эксплойтов: `isAnomaly` объявляет, что именно считается вырожденной стратегией, `sim-cli fuzz` ищет такие стратегии снаружи на 50 тыс. пар «расстановка × геном», а `fallbackWave` подменяет эволюцию авторским пресетом, когда аномалия повторяется трижды за забег. Порядок карточек идёт от критерия назад: сначала детектор (измерять нечем, пока не сказано, что измеряется), затем оснастка фаззинга, затем отчёт, затем реакция. Сумма карточек дня — 6 ч, ровно цифра плана: сверка стыков перенесла `hashLayout` с T-0.9.3 на T-0.9.2 (её критерий — первый пользователь), и часы внутри дня сошлись в ноль.

### T-0.9.1 · Детекторы аномалий
**Ядро:** да · **ч:** 2 · **После:** T-0.2.6 (`WaveResult`, `simulateWave`), T-0.3.4 (`evaluate`, `scoreFitness`) · **Открывает:** T-0.9.2, T-0.9.4

Что и зачем. Появляется `isAnomaly` — единственная проверка, по которой день считает «ноль аномалий» и по которой копится счётчик «×3 за забег». Без неё ни фаззинг, ни fallback нечем измерить.

Спецификация. GDD §8.15 — перечень шести детекторов и реакция (`penalty = 10000`, инцидент в журнал). D108 — «нет прогресса» меряется ростом `maxPathFrac`: 200 тиков — штраф дня 3, 600 тиков — аномалия. GDD §8.17 — место вызова: внутри `evaluate`, до `scoreFitness`, с `break` по сидам (порядок менять нельзя: он определяет, какая телеметрия накопится). GDD §17.5 — объявления `WaveResult` и `SimState`; канон C6 и D113 — `GroupTelemetry`, объявленная T-0.2.3. D101 — образец: счётчики волны не входят в `hashState`.

В репозитории появится. `packages/core/src/sim/anomaly.ts` (`AnomalyKind`, `isAnomaly`, `AnomalyRecord`, `recordAnomaly`); дополнения `packages/core/src/sim/state.ts` (поле `anomalyFlags`, колонка `stallTicks`), `sim/step.ts` (взведение флагов в тике), `sim/simulate.ts` (`WaveResult.anomalyFlags`); вызов `isAnomaly` в `packages/core/src/evolve/evaluate.ts`; `packages/core/test/anomaly.test.ts` — файл заводит эта задача, T-0.9.4 в него дописывает.

Контракт. `isAnomaly(r: WaveResult, spec: WaveSpec, layout?: Layout): AnomalyKind` — `layout` необязателен, иначе вызов из §8.17 (`if (isAnomaly(r, spec))`) перестаёт быть дословным и не компилируется; `0` означает «аномалии нет». `AnomalyKind` — перечисление 1…6 в порядке §8.15, `0` — отсутствие аномалии; `WaveResult.anomalyFlags` — биты `1 << (kind − 1)`; при срабатывании нескольких детекторов возвращается меньший номер по порядку §8.15 (нумерация, кодировка битов и приоритет выбраны мной: документы задают перечень детекторов, но не форму его записи, и от неё зависит поле `FuzzRecord.detector` дня 9). Пять детекторов возвращает `isAnomaly`; шестой («сумма слагаемых до штрафа > 10000») живёт в `scoreFitness` дня 3 и приходит наружу как `Fitness.penalty >= 10000`. Часть детекторов считается в тике и приезжает битами `anomalyFlags`, часть — из `WaveResult` и `Layout` после волны; разделение выбрано мной, оно записано комментарием у объявления `AnomalyKind` и в разделе «Требует решения до начала» общей части.

Готово, когда. `pnpm vitest run packages/core/test/anomaly.test.ts` зелёный: шесть тестов, по одному на детектор, имена — формулировки §8.15 дословно; расстановка без башен даёт `AnomalyKind` детектора «утечка 100 % при нулевом уроне башен», она же с одной башней даёт `0`. Шестой детектор снимается через `Fitness.penalty` — тем же тестом `scoreFitness`, что и на дне 3.

Не входит. Журнал `anomalies[]` в игре, значок «стабилизация» и метрика `fallback_rate` — E1.10 и T-2.21. Обязательный кейс «двойная стена + норный штамм + комплемент» — T-2.5: он требует `burrow`, `toxin` и барьеров, которых в фазе 0 нет.

Грабли. `anomalyFlags` и `stallTicks` держать вне `hashState` по образцу D101 — иначе e2e-сверка дня 5 и все будущие фикстуры дня 10 получат другой хэш. `GroupTelemetry` зафиксирована 26 полями (канон C6 плюс три поля D113 и поле D216, объявление — T-0.2.3) и содержит единственный `stuck` на два порога (200 у ≥20 % — штраф, 600 у ≥50 % — аномалия): различить их нечем, пока не принято решение из раздела «Требует решения до начала».

### T-0.9.2 · Корпус фаззинга, `hashLayout` и шарды на worker_threads
**Ядро:** нет, кроме `hashLayout` (`sim-cli`, Node) · **ч:** 1,75 · **После:** T-0.9.1, T-0.1.4 (именованные потоки), T-0.2.7 (`sim-cli`), T-0.3.2 (`normalizeFull`) · **Открывает:** T-0.9.3

Что и зачем. Оснастка, которой измеряется критерий «ноль аномалий на 50 тыс.»: детерминированный корпус пар «расстановка × геном» и раскладка по воркерам Node. Хэш расстановки заводится здесь же — на нём стоит собственный критерий задачи «корпус воспроизводим».

Спецификация. D134 + GDD §18.1 — `seed_i = hash(fuzzSeed, "fuzz", i)` для `i = 0…49999`, шард `i mod workers`, расстановка — от 1 до 20 башен случайных типов на случайных строимых клетках. ANTIGEN_READINESS_PHASE0.md H22, колонка «рекомендация» — проверка `canPlace` и правило генома («полная нормализация случайного вектора в диапазонах»); D134 записал только половину про расстановку, вторая половина живёт только в H22. GDD §17.3 + D79 — из какого потока берутся розыгрыши и сколько их. §17.4 — `fnv1a32Words` как основа `hashLayout`. План T-0.9 — «на `worker_threads`».

В репозитории появится. `packages/sim-cli/src/fuzz/fuzz.ts` (`fuzz`, `buildCorpus`, `FuzzCase`), `packages/sim-cli/src/fuzz/shard.worker.ts`, `hashLayout` — дополнение `packages/core/src/hash/fnv.ts` (файл заводит T-0.1.3), запись `fuzz` в `COMMANDS` (`packages/sim-cli/src/index.ts`), `packages/sim-cli/test/fuzz.test.ts`.

Контракт. `FuzzCase = { i: number; seed: number; layout: Layout; genome: Genome; wave: number }`; `buildCorpus(content, fuzzSeed, from, to): FuzzCase[]` — чистая функция от `(fuzzSeed, i)`, вызываемая и главным процессом, и шардом. `fuzz(opts: { cases; workers; fuzzSeed; out }): Promise<FuzzRecord[]>` — шард `i mod workers` прогоняет `simulateWave` и `isAnomaly`, возвращает инциденты; код возврата процесса ненулевой, если инцидент хотя бы один. `hashLayout(layout: Layout): number` — `fnv1a32Words` по башням в порядке возрастания клетки (`y × width + x`), в записи башни `cell`, индекс типа, `a`, `b`; порядок полей выбран мной, в документах его нет. Функция заводится здесь, а не в отчёте: её первым зовёт критерий этой задачи.

Готово, когда. `pnpm vitest run packages/sim-cli/test/fuzz.test.ts -t "корпус воспроизводим"` — два вызова `buildCorpus` с одним `fuzzSeed` дают одинаковые `layoutHash` и геномы, а шарды `i mod workers` покрывают `0…49999` без пропусков и пересечений; там же `hashLayout` даёт одно значение для двух расстановок с теми же башнями, собранных в разном порядке.

Не входит. Отчёт и сам прогон 50 тыс. — T-0.9.3. Команды `nightly` и `report` — E2.9.

Грабли. Номер волны кейса в документах не задан: беру равномерно из 15 волн прототипа (план T-0.6) от того же `seed_i` — помечено как моё умолчание, от него зависит, что вообще покрыто критерием. Розыгрыш расстановки обязан идти через именованный поток (§17.3), а не через собственный счётчик шарда, иначе одно и то же `i` в шарде и в главном процессе даст разные расстановки. `hashLayout` идёт в ядро, а не в `sim-cli`: он попадает в отчёт, который переживает прогон, и обязан считаться одинаково в Node и в браузере.

### T-0.9.3 · Отчёт фаззинга, прогон 50 тыс. и запрет ломающих генов
**Ядро:** нет (`sim-cli`, Node) · **ч:** 0,75 · **После:** T-0.9.2 · **Открывает:** T-2.5, E1.10

Что и зачем. «Список эксплойтов» из критерия приёмки получает файл, формат и место; тем же шагом фиксируется процедура, которой найденный ломающий ген запирается.

Спецификация. D150 — `reports/fuzz-<date>.json` с записями `{ seed, layoutHash, genome, detector, ticks }`. D135 — «запрет ломающего гена» есть ручная правка `phase` или `lockedByDefault` в `genes.json` через PR со ссылкой на отчёт; `contentHash` меняется, старые реплеи помечаются несовместимыми. ANTIGEN_READINESS_PHASE0.md H23 — автоматической записи из `sim-cli fuzz` не делать. Раздел «Скелет репозитория» общей части — `reports/` не коммитится, кроме файлов, на которые ссылается критерий задачи.

В репозитории появится. `packages/sim-cli/src/report/fuzz-report.ts` (`FuzzRecord`, `writeFuzzReport`); зафиксированный `reports/fuzz-<date>.json` прогона — единственный файл из `reports/`, который коммитится, потому что на него ссылается критерий дня.

Контракт. `FuzzRecord = { seed: number; layoutHash: number; genome: number[]; detector: AnomalyKind; ticks: number }` — пять полей D150 дословно; `layoutHash` берётся вызовом `hashLayout` из T-0.9.2, своей функции задача не заводит. `writeFuzzReport(path, records, meta): void`.

Готово, когда. `pnpm sim-cli fuzz --cases 50000 --workers 8 --out reports/fuzz-<date>.json` завершается кодом 0 и печатает `anomalies=0`; `pnpm vitest run packages/sim-cli/test/fuzz.test.ts -t "запись эксплойта"` — на подставном детекторе, который всегда срабатывает, файл содержит запись со всеми пятью полями D150.

Не входит. `hashLayout` — T-0.9.2. Правка `genes.json` делается только при найденной аномалии, руками и отдельным PR (D135) — команда `fuzz` в контент не пишет ничего (H23). Изменение `contentHash` и пометка старых реплеев — T-1.2.

Грабли. `lockedByDefault` из D135 в `gene.schema.json` (§24.3) отсутствует, а схема стоит с `additionalProperties: false` — значит запрет идёт через `phase`, второй вариант того же решения; ввод поля потребует правки схемы отдельной задачей. Порядок обхода в `hashLayout` (T-0.9.2) — не деталь реализации, а условие этой задачи: если считать хэш по порядку массива `Layout.towers`, две одинаковые расстановки, собранные в разном порядке, дадут разные хэши и список эксплойтов перестанет схлопывать дубли.

### T-0.9.4 · Fallback-волна из пресета по «аномалия ×3»
**Ядро:** да · **ч:** 1,5 · **После:** T-0.9.1, T-0.3.7 (`composeWave`, бюджет биомассы), T-0.1.10 (индекс контента) · **Открывает:** T-0.10.1, E1.10

Что и зачем. Третья аномалия за забег перестаёт быть тихой поломкой: волна собирается из авторских пресетов, а `WaveSpec.fallback` уходит наверх как честный признак «эволюция не считалась».

Спецификация. GDD §8.16 — пресеты, пять триггеров, «повтор аномалии (×3)», восстановление. Канон C6.x + D29 — порог «×3 повторах за забег», единый для C6, R1, дня 9 и E1.10. D136 — ряды обязательны для волн 1–20, при отсутствии ряда берётся ближайший меньший с масштабированием числа существ по `B(w)`. H24 — в фазе 0 все ряды собраны только из `wild_type` и `runner`. GDD §24.3 — `fallback-wave.schema.json` и пример `data/waves-fallback.json` даны дословно. GDD §7.7 — пресеты обязаны проходить полную нормализацию (`normalizeFull(preset) === preset`). §17.5 — `WaveSpec.fallback` объявлен дословно, тип заводит T-0.2.3.

В репозитории появится. `packages/content/schema/fallback-wave.schema.json`, `packages/content/data/waves-fallback.json` (`version`, `presets`, `waves` — три обязательных ключа схемы), `packages/core/src/compose/fallback.ts` (`FALLBACK_TRIGGERS`, `FallbackTrigger`, `FallbackState`, `shouldFallback`, `fallbackWave`), дополнение `packages/core/src/content/index.ts` (ветка fallback-волн; файл заводит T-0.1.10), тест «аномалия ×3 даёт волну из пресета» в `packages/core/test/anomaly.test.ts` (файл заводит T-0.9.1), ряд для нового файла в `packages/content/test/schema.test.ts`.

Контракт. `shouldFallback(s: FallbackState): FallbackTrigger | null` — в фазе 0 отвечает `'anomaly'` при `s.anomalies >= 3`, иначе `null`; остальные четыре триггера §8.16 объявлены в `FALLBACK_TRIGGERS` и включаются в E1.10. `FallbackState.anomalies` наращивает вызывающий, считая после каждого `evaluate` записи с `Fitness.penalty >= 10000`: штрафы §8.5 дают максимум 3000 + 3000, поэтому 10000 однозначно означает аномалию, и отдельного канала в протоколе Worker не нужно (место счётчика выбрано мной). `fallbackWave(content, wave, biome, biomassBudget, rng): WaveSpec` — группы из ряда `waves`, `fallback: true`; поле уже объявлено в `WaveSpec` с дня 2 (T-0.2.3), задача его только ставит.

Готово, когда. `pnpm vitest run packages/core/test/anomaly.test.ts -t "аномалия ×3 даёт волну из пресета"` — третья аномалия за забег даёт `WaveSpec.fallback === true` и группы только из пресетов `wild_type` и `runner`; `pnpm vitest run packages/content/test/schema.test.ts` — файл проходит схему, у каждой волны 1–20 есть ряд, `normalizeGenome(preset)` не меняет ни одного пресета.

Не входит. Карты из `mutationPool`, значок «стабилизация», пересев 16 + 48 и повторное вооружение детектора через 6 поколений — E1.10. Пресеты `tank`, `acid`, `burrower`, `swarm`, `decoy` — E1.10: их гены в фазе 0 заморожены (§7.7, индексы 0–7). Чтение `WaveSpec.fallback` ботом и интерфейсом — T-0.8.4 и T-0.11.4.

Грабли. `count` в примере §24.3 помечен как допущение и подгоняется под `B(w)`: ряд обязан укладываться в бюджет волны так же, как в примере («сумма биомассы волны 7 = 12×15 + 8×10 + 3×24 = 332 ≤ B(7) = 373»), иначе «стабилизация» окажется тяжелее эволюции. Дикий тип из `presets.wild_type` — пустой объект отклонений, а не отдельный геном: любое значение в нём разъедется с `wildTypeGenome` дня 2.

## День 10 — Реплеи, сид дня, лаборатория (T-0.10, 7 ч)

> **Часы дня не сошлись с планом: 8,0 ч разбиения против 7 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


Третий стык фазы 0: ядро встречается с диском. Всё, что девять дней жило в типизированных массивах, впервые превращается в текст и обратно — и день считается сделанным, только когда обратное превращение даёт тот же `hashWaveEnd`, а лаборатория показывает, что поколения идут без игрока.

### T-0.10.1 · Формат реплея v1: типы, кодек популяции, миграции
**Ядро:** да · **ч:** 1.5 · **После:** T-0.1.10 (`contentHash`, `ContentIndex`), T-0.3.4 (`evalSeeds`), T-0.5.6 (`BuildAction`) · **Открывает:** T-0.10.3, T-0.10.4, T-0.10.5

Что и зачем. Появляется единственное место, где состояние забега становится текстом и возвращается обратно: типы файла, форма записи действия, кодирование популяции в base64, восстановление бюджета оценки из чекпоинта и реестр миграций. Всё остальное дня 10 стоит на этом кодеке.

Спецификация. GDD §17.5 — объявление `ReplayFile` дословно (поля, типы `runs` и `seeds`, необязательный `snapshot`), `BuildAction` с полем `cell` и `EvalBudget`; §17.6 — смысл каждого поля, поведение при чужом `contentHash`, цепочка `migrate_vN_to_vN+1` и отказ от файла более новой версии; §8.12 — ступени бюджета оценки, из которых выводится `only`; §17.3 — как из `masterSeed` выводятся сиды оценки; D122 — что именно кодируется в `population`, в каком порядке и с каким порядком байтов; D119 — `BuildAction` и его поле `cell`; §17.1 — определение `contentHash` (FNV-1a по канонизированному JSON), сама функция живёт в `packages/core/src/content/index.ts` (T-0.1.10); ANTIGEN_READINESS_PHASE0.md §2.1, H10 — почему порядок байтов здесь важнее, чем кажется.

В репозитории появится. `packages/core/src/replay/replay.ts` (`REPLAY_VERSION`, `ReplayFile`, `ReplayAction`, `encodePopulation`, `decodePopulation`, `encodeInt32`, `decodeInt32`, `restoreEvalBudget`, `writeReplay`, `readReplay`); `packages/core/src/replay/migrate.ts` (`MIGRATIONS`, `migrate`); `packages/core/test/replay.test.ts`; реэкспорт в `packages/core/src/index.ts` (`contentHash` реэкспортировать нечего: он поле `ContentIndex`, и реплей читает его из индекса — в `content/index.ts` эта задача ничего не пишет).

Контракт. `type ReplayAction = { t: number; w: number } & BuildAction` — элемент `ReplayFile.actions`: `{ t, w, type: 'build', tower: 'tower:macrophage', cell: 123 }`; полей `x` и `y` в файле нет (§17.5, D119), пример §17.6 с `x`/`y` подлежит правке в GDD по протоколу antigen-docs (имя типа `ReplayAction` выбрано мной, форма записи задана D119). `encodePopulation(p: Population): string` — base64 конкатенации `genomes`, `niches`, `parentIndex`, `mutatedGenes`, каждое значение записано как Int32 little-endian через `DataView.setInt32(off, v, true)`; длины берутся из `Population` (§8.3). `decodePopulation(b64: string, generation: number, eliteCount: number): Population` — два скаляра приходят отдельными полями JSON, а не из буфера (D122). `encodeInt32(a: Int32Array): string` и `decodeInt32(b64: string, length: number): Int32Array` — тем же кодеком, для `fitnessValues`. `restoreEvalBudget(cp: { runs: number; seeds: number; fallback: boolean }, masterSeed: number, wave: number, generation: number): EvalBudget` — список сидов восстанавливается уже существующей `evalSeeds(masterSeed, wave, generation, cp.seeds)` (T-0.3.4), `only` выводится из ступени §8.12: `runs === 96` даёт `'lambda'`, иначе `'all'`; в файле поля `only` нет и появляться не должно. `writeReplay(f: ReplayFile): string`, `readReplay(text: string): ReplayFile` (через `migrate`). `migrate(raw: unknown): ReplayFile` — прогон цепочки `MIGRATIONS`, в фазе 0 реестр пуст; `REPLAY_VERSION = 1` (v1 по строке плана T-0.10; пример §17.6 и канон C13 показывают `version: 3` — расхождение плана и GDD, берём план).

Готово, когда. `pnpm vitest run packages/core/test/replay.test.ts -t "Кодек популяции переживает круг"` зелёный: `decodePopulation(encodePopulation(p), p.generation, p.eliteCount)` совпадает с `p` по всем четырём массивам, а base64 фиксированной популяции совпадает строка в строку с эталонной строкой в теле теста — она и закрепляет little-endian вместо порядка байтов машины. Там же тест «Ступень 96 даёт only: lambda, остальные — all» на `restoreEvalBudget`.

Не входит. `contentHash` и `canonicalJson` — T-0.1.10 (файл `content/index.ts` создаёт она). Прогон журнала и сверка хэшей — T-0.10.4. Миграция v1 → v2 и регрессия `fixtures/replays` в CI — T-1.2. Поле `snapshot` (сохранение забега) — E2.7: в фазе 0 не пишется.

Грабли. `new Uint8Array(int32.buffer)` даёт порядок байтов машины; §17.4 выбрал пословный FNV-1a именно ради независимости от него, а base64 сырого буфера её теряет (H10) — байты писать явно. Эталонная строка base64 в тесте считается независимо, по таблице раскладки байтов, а не копируется из вывода собственной реализации: скопированная строка закрепляет любую ошибку, включая порядок байтов машины. Base64 — своей таблицей: `btoa` и `Buffer` суть API окружения, ядро их не импортирует (§17.1); алфавит стандартный с дополнением, base64url остаётся только за кодом линии (§13.3).

### T-0.10.2 · Сид дня из даты UTC
**Ядро:** да · **ч:** 0.5 · **После:** T-0.1.3 (`fnv1a32Str`) · **Открывает:** T-0.10.5

Что и зачем. Одна дата даёт всем игрокам один сид: это и витрина честности (сид уже висит на экране с дня 6), и режим `daily` в шапке реплея.

Спецификация. GDD §12.6 — формула `masterSeed = FNV1a32("antigen-daily-" + YYYY-MM-DD)` по UTC, биом дня и сложность режима `daily`; §17.3 — поток `rng.daily` и его сид; §17.2 — почему `Date` не может стоять в ядре.

В репозитории появится. `packages/core/src/rng/daily.ts` (`dailySeed`); тест дописывается в `packages/core/test/rng.test.ts` (файл дня 1); вызов — в `apps/game/src/main.ts` (файл T-0.5.1).

Контракт. `dailySeed(dateUtc: string): number` — `dateUtc` в форме `YYYY-MM-DD`, результат `fnv1a32Str('antigen-daily-' + dateUtc)` (§12.6). Дату формирует приложение и передаёт строкой: `Date` в ядре запрещён (§17.2). Забег дня в фазе 0 — `mode: 'daily'`, биом `biome:bloodstream`, сложность `outbreak` (§12.6).

Готово, когда. `pnpm vitest run packages/core/test/rng.test.ts -t "Сид дня выводится из даты UTC"` зелёный: фиксированная дата даёт фиксированное значение, соседняя дата — другое.

Не входит. Витрина сида дня в `main_menu` и челлендж-строка `antigen://seed/…` — E1.5 и E2.7. Локальный лидерборд по сиду — E2.7.

Грабли. Дата берётся по UTC, а не по локальной зоне (`toISOString`, а не `toLocaleDateString`): иначе игроки восточнее и западнее Гринвича получат разные «сегодня» и разные забеги (§12.6).

### T-0.10.3 · `sim-cli record --golden`: эталонная фикстура (оснастка)
**Ядро:** нет · **ч:** 1 · **После:** T-0.10.1, T-0.2.7 (`sim-cli`, `COMMANDS`), T-0.8.4 (`runBotRun`), T-0.8.5 (`denseBot`) · **Открывает:** T-0.10.4

Что и зачем. Критерий «реплей совпадает по хэшу» нечем запустить, пока нет реплея, записанного вне браузера и одинакового от прогона к прогону. Команда порождает первый файл в `fixtures/replays` — вход для T-0.10.4 и для регрессии T-1.2.

Спецификация. ANTIGEN_READINESS.md §6 п.3 — откуда берётся первый эталон и зачем `--bless`; GDD §17.6 — поля файла и что чекпоинт хранит `runs`, `seeds`, `fallback`, `fitnessValues`; §8.2 — порядок шагов поколения, который прогоняет забег; §18.1 — бот `dense` как источник журнала действий (сам бот — T-0.8.5, прогон — `runBotRun` из T-0.8.4).

В репозитории появится. `packages/sim-cli/src/batch/record.ts` (`recordGolden`); строка в `COMMANDS` (`packages/sim-cli/src/index.ts`, файл T-0.2.7); `fixtures/replays/v1-bloodstream-outbreak.json`.

Контракт. `recordGolden(opts: { seed: number; waves: number; bot: 'dense'; out: string; bless?: boolean }): ReplayFile` — прогоняет забег ботом `dense` (другого бота в фазе 0 нет), пишет в `actions` каждое действие в форме `ReplayAction` (T-0.10.1: `{ t, w, ...BuildAction }` с полем `cell`), на конце каждой волны добавляет чекпоинт `{ w, hash, population, runs, seeds, fallback, fitnessValues }`, шапку заполняет из аргументов и `contentHash`. `hash` — строка `hashWaveEnd` в 16 hex; `runs`, `seeds` (счётчик) и `fallback` пишутся как есть — их обратное превращение в `EvalBudget` делает `restoreEvalBudget` при проверке, здесь ничего не выводится. Существующий файл перезаписывается только при `bless: true`. CLI: `pnpm sim-cli record --golden --seed <hex> --waves <волн> --out fixtures/replays/<файл>.json [--bless]`.

Готово, когда. `pnpm sim-cli record --golden --seed <hex> --waves <волн> --out fixtures/replays/v1-bloodstream-outbreak.json` дважды подряд даёт побайтово одинаковый файл во всём, кроме `createdAt`; третий запуск без `--bless` завершается отказом и не трогает файл.

Не входит. Проверка хэшей записанного файла — T-0.10.4. Регрессия фикстур в CI и второй файл версии — T-1.2. Боты `spread` и `lazy` — T-2.22.

Грабли. Критерий этой задачи проверяет только повторяемость записи: что записанное вообще верно, доказывает T-0.10.4, прогоняя файл ядром заново, — до её зелёного теста фикстура эталоном не считается. `createdAt` — единственное поле, которому позволено меняться между двумя записями одного сида; всё остальное обязано совпасть побайтово, иначе фикстура не годится в эталон. `seeds` в чекпоинте — это счётчик (`4 | 2`, §17.6), а не сами сиды: сами выводятся из `masterSeed` по §17.3 функцией `evalSeeds` (T-0.3.4).

### T-0.10.4 · `verifyReplay`, `replay verify` и тест «Реплей совпадает по хэшу»
**Ядро:** да (`verifyReplay`; обёртка `sim-cli` — нет) · **ч:** 2 · **После:** T-0.10.1, T-0.10.3, T-0.2, T-0.3, T-0.4, T-0.5.6, T-0.9 · **Открывает:** T-1.2

Что и зачем. Главный критерий дня: файл прогоняется ядром заново, и хэш конца каждой волны совпадает с записанным. Та же функция — античит и вход в регрессию фикстур.

Спецификация. GDD §17.6 — реплей есть сид плюс журнал, и почему ступень деградации читается из файла, а не измеряется; §8.12 — та же мысль со стороны бюджета вычислений (ядро получает `EvalBudget` параметром); D107 — в чекпоинтах сравнивается `hashWaveEnd`, а не потиковый `hashState`; §17.4 — форма «FNV-1a 64-lite», два basis, 16 hex; §8.2 — порядок шагов поколения; D119 — `applyBuildAction` и проверка «нельзя перекрыть путь» при прогоне журнала; D126 — `seenBehaviors` восстанавливается прогоном с волны 1, а не хранится в файле.

В репозитории появится. `verifyReplay` в `packages/core/src/replay/replay.ts`; `packages/sim-cli/src/batch/verify.ts` (`verifyReplayFile`); строка `replay verify` в `COMMANDS` (файл T-0.2.7); тест «Реплей совпадает по хэшу» в `packages/core/test/replay.test.ts`.

Контракт. `verifyReplay(content: ContentIndex, file: ReplayFile): { ok: boolean; wavesChecked: number; contentMismatch: boolean; firstMismatch?: { w: number; expected: string; actual: string } }`. Прогон одной волны `w`: применить её `build`-действия через `applyBuildAction` в порядке журнала — элементы `actions` уже лежат в форме `ReplayAction` с полем `cell` и подаются без переупаковки → `composeWave` → `simulateWave` с внутриволновыми действиями на их тиках → строку `hashWaveEnd` в 16 hex сверить с `hash` чекпоинта → шаги §8.2 с `EvalBudget`, полученным от `restoreEvalBudget` (T-0.10.1) из `runs`, `seeds` и `fallback` файла; своей логики вывода ступени здесь нет → сверить `encodePopulation` и `fitnessValues`. Несовпадение `contentHash` даёт `contentMismatch: true`, проверка продолжается (§17.6). CLI: `pnpm sim-cli replay verify <файл>`; код возврата 0 при `ok`, 1 при `ok === false`; при `ok && contentMismatch` — тоже 0 плюс предупреждение в stderr (умолчание инструмента: §17.6 требует продолжать проверку и не называет её проваленной).

Готово, когда. `pnpm vitest run packages/core/test/replay.test.ts -t "Реплей совпадает по хэшу"` зелёный на `fixtures/replays/v1-bloodstream-outbreak.json`: `ok === true`; тест же портит один байт в `actions` и убеждается, что `firstMismatch` называет первую разошедшуюся волну.

Не входит. Пересчёт очков из реплея — T-1.19. Экран просмотра и перемотка по волнам — E2.7. Тест «записан на ступени 256 — воспроизведён при навязанной 96» — E1.1: ступеней в фазе 0 нет, деградация приходит с E1.10.

Грабли. Ступень читается из файла и не измеряется: секундомер в режиме `verify` делает один и тот же реплей разным на быстрой и на медленной машине (§8.12, §17.6). Волна 1 состав из популяции не берёт (§8.4) — сверка всё равно начинается с неё. `seenBehaviors` пересчитывается прогоном с волны 1, иначе карты волны `w` не воспроизводятся (D126).

### T-0.10.5 · Рекордер забега и выгрузка реплея файлом
**Ядро:** нет · **ч:** 1 · **После:** T-0.10.1, T-0.10.2, T-0.5.6, T-0.6.4 · **Открывает:** T-0.11.7, T-0.12

Что и зачем. Браузерный забег начинает писать тот же файл, который умеет проверять T-0.10.4: журнал действий с тиком и волной, чекпоинт на границе каждой волны и кнопка, отдающая файл игроку.

Спецификация. GDD §17.6 — состав файла и что чекпоинт снимается на границе волны; D151 — на дне 10 реплей сохраняется файлом через `Blob` и ссылку на скачивание, IndexedDB остаётся в E2.7; §17.7 — сообщение `evolved`, из которого берутся `population`, `fitnessValues` и `stats`; D119 — `BuildAction` и его поле `cell`; §12.7 — «запись каждого забега».

В репозитории появится. `apps/game/src/state/recorder.ts` (`Recorder`, `createRecorder`, `recordAction`, `snapshotCheckpoint`, `finishRecording`); `apps/game/src/storage/replay-file.ts` (`downloadReplay`, `openReplayFile`); кнопка выгрузки — в `apps/game/src/ui/run-end.tsx` (эта задача его и заводит, D261; файл T-0.6.4).

Контракт. `createRecorder(head: { seed: number; contentHash: string; difficulty: string; biome: string; mode: ReplayFile['mode']; lockedGenes: string[]; vaccineSlots: string[]; createdAt: string }): Recorder`; `recordAction(r: Recorder, a: BuildAction, tick: number, wave: number): void` — кладёт `ReplayAction` `{ t: tick, w: wave, ...a }` (T-0.10.1), то есть с полем `cell` и без `x`/`y`; внутриволновых `Action` в фазе 0 не бывает. `snapshotCheckpoint(r: Recorder, w: number, hashHex: string, population: Population, fitnessValues: Int32Array, runs: number, seeds: number, fallback: boolean): void` — `hashHex` строка в 16 hex, `runs`, `seeds` и `fallback` пишутся как есть. `finishRecording(r: Recorder, score: number): ReplayFile`; `downloadReplay(file: ReplayFile, name: string): void` — `Blob` и `<a download>` (D151); эту же выгрузку переиспользует кнопка «Скачать данные» T-0.11.7, второй схемы в проекте нет. `openReplayFile(f: File): Promise<ReplayFile>` — через `readReplay`.

Готово, когда. Забег, пройденный в браузере и скачанный кнопкой, принимается проверкой: `pnpm sim-cli replay verify <скачанный файл>` возвращает 0.

Не входит. Экран просмотра, перемотка по волнам и запись GIF из реплея — E2.7. Хранилище IndexedDB — E2.7 (D151). Телеметрия забега и кнопка «Скачать данные» той же схемой `Blob` — T-0.11.7 (D143).

Грабли. Действие несёт пару «тик и волна»: постройки стоят на тике 0 своей волны (пример журнала §17.6), и без номера волны прогон не знает, к какой волне их применять. Внутриволновых действий в фазе 0 не появляется вовсе: `priority` приходит с панелью башни T-1.11, `vaccine` — E1.9, `zone` — после EA (§17.5).

### T-0.10.6 · Лаборатория: поколения без игрока
**Ядро:** нет · **ч:** 1.5 · **После:** T-0.3, T-0.6.1 (`LabMsg`), T-0.6.2 (`CoreClient`) · **Открывает:** T-0.10.7

Что и зачем. Экран, где эволюция идёт без игрока: заданное число поколений подряд, номер поколения и скорость. Ответ на риск R4 и единственное место, где видно, что смена расстановки при том же сиде меняет состав волны.

Спецификация. GDD §9.6 — что показывает лаборатория и откуда цель «30 поколений за минуту»; §12.7 — набор ручек (`generations`, `speed`, `seeds`, `layoutPreset`, `crossover`) и деление «минимум в фазе 0 / полностью в E2.6»; §14.1 — экран `laboratory` и состояние `lab`; §14.2 — вайрфрейм лаборатории; §17.7 — сообщение `lab { generations, layout }` и поток `generation`; D137 — `speed` есть пауза `50 / speed` мс между поколениями, без отрисовки волны; D138 — номер волны растёт вместе с поколением, стартуя с 1, параметр экрана `startWave`.

В репозитории появится. `apps/game/src/ui/lab.ts` (`mountLab`, `LabParams`); ветка `lab` в `apps/game/src/worker/core.worker.ts` и метод `runLab` в `apps/game/src/worker/client.ts` (оба — файлы T-0.6.2); `GenerationMsg` в `packages/core/src/worker-protocol/messages.ts` (файл T-0.6.1); ключи `ui.lab.*` в `packages/content/i18n/ru.json` и `en.json` (файлы дня 4); `e2e/lab.spec.ts`.

Контракт. `mountLab(root: HTMLElement, deps: { content: ContentIndex; worker: CoreClient; seed: number }): void` — тип клиента `CoreClient` из T-0.6.2, имени `WorkerClient` в проекте нет; `LabParams { generations: number; speed: number; seeds: number; startWave: number; layout: Layout }`. Клиент шлёт `lab { generations, layout }` и получает поток `generation { generation, wave, stats }`, где `stats` — уже объявленный в `evolved` набор (§17.7; состав `generation` документами не задан, взят мной минимальным). Паузу `50 / speed` мс держит обёртка в `apps/game/src/worker`: `performance` в ядре запрещён (§17.2).

Готово, когда. `pnpm exec playwright test e2e/lab.spec.ts -t "Лаборатория проходит заданное число поколений"` зелёный: счётчик поколений растёт монотонно до заданного значения и останавливается, номер волны растёт вместе с поколением от 1 (D138), поле не перерисовывается ни разу (D137). Спек ждёт по наблюдаемому состоянию — счётчику поколений на экране или полю хука `window.__antigen` (объявлен T-0.5.8, дополнен T-0.6.6), — а не по стенным часам (D109).

Не входит. Графики `H` и лучшей приспособленности, состав линий, пауза на поколении, экспорт CSV, код линии и импорт — E2.6. Пресеты `dense`, `spread`, `lazy` — E2.6: бот живёт в `packages/sim-cli`, который `apps/game` не импортирует; в фазе 0 доступны «пусто» и расстановка текущего забега. Флаг `crossover` — E2.6 (D13). Замер «поколений в минуту» — T-0.10.7.

Грабли. Лаборатория не рисует волну: ускорять в ней нечего, `speed` управляет только паузой между поколениями (D137) — попытка показать бой съест ровно тот бюджет, который меряет критерий. Номер волны обязан расти, иначе популяция навсегда заперта под `ceiling(w)` и лаборатория несопоставима с забегом (D138, H26).

### T-0.10.7 · Замер лаборатории: индикатор «поколений/мин» и критерий дня (оснастка)
**Ядро:** нет · **ч:** 0.5 · **После:** T-0.10.6 · **Открывает:** E2.6 (полная лаборатория считает скорость тем же индикатором)

Что и зачем. Второй критерий дня — число, а не ощущение; чтобы его предъявить, лаборатории нужен видимый индикатор скорости и запускаемый замер.

Спецификация. План T-0.10 — критерий «лаборатория показывает 30 поколений за минуту» дословно; D137 — что замер идёт на `bloodstream` при полной популяции и что `speed` не рисует волну; GDD §17.8 — где вообще меряется время (обёртка Worker, не ядро); ANTIGEN_READINESS_PHASE0.md §6 п.6 — почему абсолютный порог привязан к машине и требует помеченного раннера.

В репозитории появится. Индикатор «поколений/мин» в `apps/game/src/ui/lab.ts`; тест «Лаборатория показывает 30 поколений за минуту» в `e2e/lab.spec.ts`; ключ `ui.lab.gensPerMin` в `ru.json` и `en.json`.

Контракт. Индикатор считает поколения по сообщениям `generation` и делит на прошедшее настенное время обёртки (`stats.msPerRun` остаётся отдельным числом и в индикатор не входит). Замер по D137: биом `bloodstream`, полная популяция; расстановка — пресет «пусто» (§12.7), выбрано мной: D137 задаёт только биом и полноту популяции.

Готово, когда. `pnpm exec playwright test e2e/lab.spec.ts -t "Лаборатория показывает 30 поколений за минуту"` зелёный на машине разработчика (M2): 30 поколений завершаются за минуту, индикатор показывает то же число.

Не входит. Порог в CI: там, как и у `bench`, остаётся относительное сравнение с базовой линией раннера — абсолютное число проверяется на M2 вручную (ANTIGEN_READINESS_PHASE0.md §6 п.6). График скорости по поколениям — E2.6.

Грабли. Считать надо завершённые поколения, а не отправленные сообщения: при `speed ×50` пауза меньше времени одного поколения, и очередь сообщений обгоняет расчёт, если индикатор верит отправке. Ускорять замер уменьшением числа сидов нельзя — D137 требует полной популяции.

## День 11 — Ощущения, звук, палитра, запись (T-0.11, 6 ч)

> **Часы дня не сошлись с планом: 6,75 ч разбиения против 6 ч плана.** Числа не подгонялись; разбор — в разделе «Сверка часов».


День превращает работающий прототип в снимаемый: палитра получает вторую раскраску, представление — четыре звука и три анимации из D152, HUD — доведённый счётчик поколений, забег — телеметрию и кнопку выгрузки данных, а репозиторий — скрипт кадрирования и сам трёхволновый GIF, из которого день 13 берёт страницу itch и ролик. Ничего из сделанного сегодня не входит в хэш (D152) и не может в него войти: звук и анимации живут только в слое представления (GDD §15.1, §14.3).

### T-0.11.1 · Палитра: вторая раскраска `bauhaus` и переключение
**Ядро:** нет · **ч:** 0,75 · **После:** T-0.5.2 (`palette.ts`, `palette.json`, `palette.schema.json`), T-0.2.1 (тест схем контента) · **Открывает:** T-0.11.6, T-0.13, T-1.13

Что и зачем. Палитра дня 5 получает вторую раскраску, чтобы смена арт-направления оставалась правкой одного файла данных, а материал дня 11 снимался в утверждённом `infographic`.

Спецификация. D139 — фиксированный перечень ролей: семь свотчей направления плюс `kinetic`, `oxidative`, `enzymatic`, `signal`. C22.4 — имена этих семи ролей (Фон / Ткань / Союзник / Враг / Опасность / UI / Акцент). `ANTIGEN_ART.md`, разделы 2.1 и 2.4 — значения HEX `infographic` и `bauhaus` и производный тон стенки. D70 + GDD §16 — направление выбрано, `bauhaus` остаётся резервом, A/B-съёмка GIF отменена. GDD §24.3 — общие правила схем: файл данных обязан проходить схему, саму `palette.schema.json` написала T-0.5.2.

В репозитории появится. `packages/content/data/palette-bauhaus.json`; правка `apps/game/src/render/palette.ts` (файл дня 5 — `PaletteSlug` и `selectPalette`).

Контракт. `type PaletteSlug = 'infographic' | 'bauhaus'`; `selectPalette(slug: PaletteSlug): Promise<Palette>` — выбирает файл данных по слагу и зовёт готовую `loadPalette(json)` из T-0.5.2 (имя `selectPalette` выбрано мной; одна функция не берёт две сигнатуры, поэтому `loadPalette` остаётся чистой и не меняется). Слаг читается из `?palette=` (умолчание: имя параметра в документах не задано; документированы только `?record=1` (§20.2) и челлендж-строка `antigen://seed/…` (§12.6)), по умолчанию `infographic`. Имена полей `Palette` не меняются: `enemy`, `enemyDark`, `kinetic`, `oxidative`, `enzymatic` уже вызывает `drawStatic` (`ANTIGEN_ART.md`, раздел 4.3).

Готово, когда. `pnpm vitest run packages/content/test/schema.test.ts -t "каждый файл data проходит свою схему"` зелёный на обоих файлах палитры (схема — T-0.5.2, эта задача добавляет к ней второй файл данных); `?palette=bauhaus` перекрашивает поле, башни и патогенов, и ни один другой файл при этом не правится.

Не входит. Сама `packages/content/schema/palette.schema.json` и приведение к ней `palette.json` — T-0.5.2: файл данных и его схема появляются парой в тот день, когда рождается файл. Шрифты, толщины и язык форм башен `bauhaus` — `ANTIGEN_ART.md`, раздел 2.4, фаза 1 (E1.6). Роли `interferon` и `marker` — их в D139 нет.

Грабли. H27 просил добавить в схему `interferon`, `marker` и поле `fonts`, но закрывшее его решение D139 их не включило: схема T-0.5.2 повторяет D139, а не рекомендацию отчёта готовности, — поэтому `palette-bauhaus.json` этих ролей не заводит и схему не расширяет.

### T-0.11.2 · Четыре звука фазы 0: файлы и `CREDITS.md`
**Ядро:** нет · **ч:** 0,5 · **После:** внешних задач нет; нужны источники звука (см. таблицу «Внешние зависимости») · **Открывает:** T-0.11.3

Что и зачем. Первые бинарные файлы репозитория: четыре звука, помеченные в §15.1 фазой «0», ложатся в бандл сразу со строкой лицензии на каждый — задача полного `CREDITS.md` стоит в T-3.1, но файл нужен с первого ассета.

Спецификация. GDD §15.1 — ровно четыре id с фазой «0» (`sfx_ui_card_reveal`, `sfx_tower_place`, `sfx_shot_kinetic`, `sfx_creature_death_s`) и характер каждого. §15.3 — формат (OGG Vorbis + AAC для Safari, 44,1 кГц, SFX моно) и разрешённые источники: CC0-фильтр freesound, OpenGameArt (CC0/CC-BY с `CREDITS.md`), паки Kenney, собственная запись, синтез в sfxr. C19.3 — бюджет фазы 0 на звук. `ANTIGEN_READINESS_PHASE0.md` §6 п.1 — требование `CREDITS.md` с первого файла.

В репозитории появится. `apps/game/public/audio/sfx/sfx_ui_card_reveal.ogg`, `sfx_tower_place.ogg`, `sfx_shot_kinetic.ogg`, `sfx_creature_death_s.ogg` и те же четыре `.m4a`; `CREDITS.md` в корне — строка на файл: id, имя файла, ссылка на источник, лицензия, автор.

Контракт. Имя файла равно `SfxId`: маршрут звука строит путь как `/audio/sfx/<id>.<ext>` и таблицы соответствия не заводит.

Готово, когда. `ls apps/game/public/audio/sfx` даёт восемь файлов; `ffprobe` показывает у каждого моно и 44,1 кГц; `grep -c "sfx_" CREDITS.md` даёт четыре строки.

Не входит. Остальные 31 звук, музыкальные стемы, шины и микс — T-3.1 (фаза 3); `sfx_zone_apply` — после EA (D24).

Грабли. §15.3 требует проверять лицензию на каждый пак отдельно; CC-BY без имени автора в строке `CREDITS.md` в репозиторий не кладётся.

### T-0.11.3 · Шина звука и маршрут событий
**Ядро:** нет · **ч:** 1,5 · **После:** T-0.11.2, T-0.5.4 (`playback`), T-0.5.7 (`build-panel`), T-0.6.5 (`cards`) · **Открывает:** T-0.11.6, T-3.1

Что и зачем. Представление начинает звучать: `AudioBus` над Howler и отдельная функция «поток событий волны → звуки», чтобы звук ни разу не мог тронуть состояние (P-C).

Спецификация. GDD §15.3 — интерфейс `AudioBus` дан дословно, библиотека Howler (D39), каталог `apps/game/src/audio`. §15.1 — «звук воспроизводится только слоем представления по событиям `WaveResult.events`», разброс высоты через `rng.present`, пул и минимальный интервал для `sfx_shot_kinetic`. GDD §17.5 + D116 и D117 — таблица `EventType` и семантика полей: `TOWER_SHOT` несёт тип урона в `a`, `DEATH` — причину. §17.3 — поток `rng.present` живёт в `apps/game/src/render` и в ядро не импортируется.

В репозитории появится. `apps/game/src/audio/bus.ts` (`AudioBus`, `createAudioBus`, `SfxId`), `apps/game/src/audio/sfx-router.ts` (`routeEvents`), `apps/game/test/audio-router.test.ts`; вызовы `play` дописываются в `apps/game/src/ui/build-panel.ts` (файл T-0.5.7) и `apps/game/src/ui/cards.ts` (файл T-0.6.5).

Контракт. `routeEvents(events: Int32Array, count: number, bus: AudioBus): void` — читает записи по шесть Int32 (`count` — число записей, имя и единица объявлены T-0.2.3) и вызывает только `bus.play`, ничего не возвращает и в ядро не пишет. `sfx_tower_place` и `sfx_ui_card_reveal` играет UI — на успешном `applyBuildAction` и на показе панели карт: событий постановки башни и показа карты в перечне `EventType` (D116) нет, а §15.1 требует играть только по `WaveResult.events`; отклонение осознанное (выбрано мной) — иначе два из четырёх звуков фазы 0 нечем запустить, и оно фиксируется в разделе «Требует решения до начала».

Готово, когда. `pnpm vitest run apps/game/test/audio-router.test.ts -t "Звук играется только из событий волны"` зелёный: поток из `TOWER_SHOT` и `DEATH` даёт ожидаемую последовательность `SfxId`, повторный `TOWER_SHOT` внутри заданного §15.1 окна подавляется, шина замокана.

Не входит. Три шины, дакинг `world`, лимит голосов, объединение смертей в LOD2 — T-3.1. `sfx_creature_death_l` — фаза 3.

Грабли. Вопрос R3 отчёта готовности фазы 0 (§3, блок R) и пробел H04: в записи `DEATH` нет `size`, поэтому `death_s` и `death_l` из события неразличимы — в фазе 0 играется только `death_s`, различение остаётся работой фазы 3.

### T-0.11.4 · Ощущения: отдача, смерть, въезд карты, счётчик поколений
**Ядро:** нет · **ч:** 1,5 · **После:** T-0.5.3 (`pathogen`), T-0.5.4 (`playback`), T-0.6.5 (`hud`, `cards`), T-0.9.4 (`fallbackWave` ставит `fallback: true`) · **Открывает:** T-0.11.6, T-0.12

Что и зачем. Три анимации из D152 и доведённый счётчик поколений — то, ради чего день назван «ощущениями»: без них снятый GIF показывает статичную инфографику, а не бой.

Спецификация. D152 — параметры дословно: отдача 80 мс, анимация смерти 200 мс, въезд карты 250 мс `ease-out`, всё вне хэша. GDD §14.3 — анимация карт делается CSS-transitions, тяжёлые эффекты только в Pixi. §9.4 — «Поколение N» постоянно в HUD, обновляется после `evolve`, значок «стабилизация» при fallback; там же прямо сказано, что счётчик поколений — день 11. §17.5 + D116 — `TOWER_SHOT` и `DEATH` как триггеры. §17.3 — время и дрожание берутся из слоя представления, где `performance` разрешён.

В репозитории появится. `apps/game/src/ui/feel.css` (класс въезда карты, смена счётчика), `apps/game/src/render/feel.ts` (`recoil`, `deathFade`), `apps/game/test/feel.test.ts`; правки `apps/game/src/ui/hud.ts` (файл T-0.6.5 — значок «стабилизация») и `apps/game/src/ui/cards.ts` (файл T-0.6.5 — класс въезда); ключ `ui.hud.stabilization` в `packages/content/i18n/ru.json` и `en.json` (файлы дня 4).

Контракт. `recoil(view: Container, targetX: number, targetY: number, nowMs: number): void` и `deathFade(view: PathogenView, nowMs: number): void` — обе только двигают и гасят уже созданные объекты представления, ничего не возвращают и не вызывают ядро; виды и их состояние приходят из `Playback` (T-0.5.4), структурный тип состояния называется `CreatureViewState` (T-0.5.3), а не `CreatureState` ядра; длительности лежат единственными константами в `feel.ts` и `feel.css`. Признак стабилизации читается из поля `WaveSpec.fallback` — оно объявлено T-0.2.3 вместе с самим типом и существует с дня 2, `true` его ставит `fallbackWave` (T-0.9.4); эта задача поле только читает.

Готово, когда. `pnpm vitest run apps/game/test/feel.test.ts -t "Ощущения укладываются в длительности D152"` зелёный (тест сверяет три константы с D152); в браузере после `evolved` номер поколения в HUD меняется с анимацией, а при `WaveSpec.fallback` рядом появляется значок «стабилизация».

Не входит. `sfx_generation_tick` — фаза 3 (§15.1). Анимация «Поколение N → N+1» на экране отчёта — E1.2 (§9.3). Индикатор разнообразия — фаза 2, T-2.21 (§9.4). `prefers-reduced-motion` — фаза 3 (§14.5).

Грабли. Показ «Поколение N» уже стоит в HUD дня 6, поэтому день 11 доделывает переход и значок fallback, а не заводит счётчик заново; отдача и смерть — не CSS: §14.3 оставляет CSS только картам, всё на канвасе рисует Pixi.

### T-0.11.5 · Оснастка съёмки: `gif.sh` и материал прогона
**Ядро:** нет · **ч:** 0,5 · **После:** T-0.10.5 (реплей и сид, из которых берётся материал) · **Открывает:** T-0.11.6, T-0.13

Что и зачем. Скрипт кадрирования и сборки GIF плюс зафиксированный источник материала — заводятся до того, как включена запись экрана, иначе съёмку придётся повторять из-за неподходящего кропа.

Спецификация. D140 — на дне 11 GIF записывается внешним инструментом записи экрана с последующим кадрированием, встроенный `?record=1` остаётся в фазе 2. GDD §20.2 — что в кадре, частота, длительность, зацикливание и потолок объёма для Reddit; там же сказано, что материал записывается в день 11. H28 в `ANTIGEN_READINESS_PHASE0.md` — расхождение раскладок, которое кадрирование и закрывает. Тот же отчёт §6 п.2 — ffmpeg как незаложенная внешняя зависимость дня.

В репозитории появится. `tools/capture/gif.sh` — принимает запись экрана, прямоугольник кадрирования и путь результата, собирает GIF через `palettegen` и `paletteuse` и печатает размер файла; пустой каталог `marketing/` с `.gitkeep`.

Контракт. `bash tools/capture/gif.sh <вход> <w:h:x:y> <выход.gif>`; частота, ширина и длительность заданы внутри скрипта по §20.2 и меняются только там; на дне 13 этот же файл получит вторую команду для 40-секундного ролика.

Готово, когда. `bash tools/capture/gif.sh <любая запись экрана> <кроп> /tmp/probe.gif` создаёт файл и печатает его размер; повторный запуск на том же входе даёт файл того же размера.

Не входит. Ролик 40 с и его раскадровка — день 13 (D145, §24.6). Встроенный режим `?record=1` — фаза 2, T-2.17 (D140).

Грабли. §20.2 описывает кадр из 28 px на клетку с полосой HUD 128 px справа, а игра рисует 32 px на клетку с панелью 480 px (§14.3): такой кадр кадрированием буквально не получить. D140 закрыл H28 в пользу кадрирования, поэтому геометрия GIF отличается от §20.2 — это ожидаемо, а не ошибка съёмки.

### T-0.11.6 · Трёхволновый GIF
**Ядро:** нет · **ч:** 1 · **После:** T-0.11.1, T-0.11.3, T-0.11.4, T-0.11.5, T-0.6.6 (полный забег), T-0.10.5 (реплей) · **Открывает:** T-0.13

Что и зачем. Критерий дня: снятый и собранный GIF на три волны с картами между ними — единственный материал, из которого день 13 делает шапку страницы itch и посты.

Спецификация. План T-0.11 — критерий приёмки дословно: «Трёхволновый GIF записан». GDD §20.2 — посекундный сценарий и что показывает каждый отрезок, а также частота 20 к/с, ширина и длительность: это заданные документом числа, а не выбор инструмента, и в таблице «Умолчания по инструментам» они не переопределяются. D140 — чем снимается и что кадрируется. §9.4 — счётчик поколений в кадре; §12.6 — сид на экране. D144 — из этого же материала день 13 берёт кадры «поле в бою» и «карты мутаций».

В репозитории появится. `marketing/three-waves.gif` — три волны, две интерлюдии `build` с картами, счётчик поколений и сид в кадре.

Контракт. Файл коммитится (исключение из правила «артефакты прогонов не коммитятся», раздел «Скелет репозитория»); сид забега и номера снятых волн пишутся в тело коммита `T-0.11: …`, чтобы день 13 снимал скриншоты из того же забега, а не из нового.

Готово, когда. Файл существует и зацикливается; `bash tools/capture/gif.sh` при сборке напечатал размер, укладывающийся в объявленный §20.2 бюджет для Reddit; на трёх кадрах подряд читается смена номера поколения.

Не входит. Четыре обязательных скриншота itch и ролик 40 с — день 13 (D144, D145). Вторая версия GIF в палитре `bauhaus` не снимается: A/B-съёмка отменена D70.

Грабли. Дефект Y10: сценарий §20.2 построен на `fibroblast` и гене `tower_fear`, а в прототипе четыре башни и восемь генов, среди которых `tower_fear` нет, — третья волна «обход с фланга» невоспроизводима. Что именно показывают три волны в фазе 0, решается до съёмки (раздел «Требует решения до начала»); придумывать замену на месте нельзя, иначе день 13 опишет несуществующую механику.

### T-0.11.7 · Телеметрия забега и кнопка «Скачать данные»
**Ядро:** нет · **ч:** 1 · **После:** T-0.6.4 (автомат забега), T-0.10.5 (`run-end.tsx`, `downloadReplay`, выгрузка `Blob`) · **Открывает:** T-0.12.1, T-0.12.4

Что и зачем. Обе решающие метрики вехи M0 считаются по полям телеметрии забега и счётчикам повторных запусков, но собирать их нечем: день 6 отправлял кнопку в день 12, а день 12 её только проверяет. Задача стоит на дне 11, потому что кнопка переиспользует Blob-выгрузку T-0.10.5, а закрытая сборка нужна накануне плейтеста дня 12.

Спецификация. GDD §17.10 — перечень полей телеметрии забега (список берётся оттуда дословно, ни одного нового поля не заводится); D123 — устойчивый `sessionId` в `localStorage` и счётчики `runIndex` и `runsInSession`; D143 — выгрузка по кнопке с однострочным согласием и перечнем выгружаемых полей; §12.7 — «запись каждого забега»; §14.6 — текст кнопки и согласия только через `t(key, params)`; §24.6 — какие метрики день 14 сводит по этим полям.

В репозитории появится. `apps/game/src/state/telemetry.ts` (`Telemetry`, `createTelemetry`, `snapshotTelemetry`), `apps/game/test/telemetry.test.ts`; правки `apps/game/src/ui/run-end.tsx` (файл T-0.10.5 — кнопка «Скачать данные» и строка согласия) и ключи `ui.*` в `packages/content/i18n/ru.json` и `en.json` (файлы дня 4).

Контракт. `createTelemetry(store): Telemetry` — заполняет поля §17.10 из стора дня 5 и автомата забега T-0.6.4 и ничего не считает сама; `sessionId` — устойчивый идентификатор в `localStorage`, `runIndex` — номер забега в сессии, `runsInSession` — их число (D123). `snapshotTelemetry(t: Telemetry): object` отдаёт готовую к выгрузке запись; сама выгрузка — тот же `Blob` и `<a download>` из `apps/game/src/storage/replay-file.ts` (T-0.10.5), второй схемы выгрузки в проекте не появляется. Кнопка показывает однострочное согласие с перечнем выгружаемых полей и без подтверждения не пишет ничего (D143). Ключ `localStorage` и имя файла выгрузки — оснастка, выбрано мной.

Готово, когда. `pnpm vitest run apps/game/test/telemetry.test.ts -t "второй забег в той же сессии увеличивает runIndex"` зелёный (`sessionId` при этом не меняется); вручную: кнопка «Скачать данные» на экране конца забега после согласия отдаёт файл с полями §17.10.

Не входит. Проверка телеметрии в закрытой сборке — T-0.12.1; доля начавших второй забег — T-0.12.4; сведение таблицы §24.6 — день 14. Отправка данных по сети: телеметрия остаётся локальной, наружу она попадает только файлом по кнопке (D143).

Грабли. `localStorage` может быть недоступен (приватное окно, запрет данных сайта): чтение и запись оборачиваются в try/catch, забег без него продолжается с `runIndex = 0` — иначе плейтест дня 12 упрётся в белый экран у первого же тестера. Согласие — часть кнопки, а не отдельный экран: D143 требует перечня полей рядом с самим действием.

## День 12 — плейтест №2 (T-0.12, 5 ч)


План T-0.12: «Плейтест №2: 5–8 человек, закрытая сборка itch с телеметрией (экспорт JSON, D67)». Критерий приёмки — «≥70 % замечают адаптацию; ≥50 % начинают второй забег».

Вопрос и рубрика кодирования ответа — GDD §24.6, блок «Анкета плейтеста №2» (D142): один открытый вопрос, три признака, засчитывается при двух из трёх, доля округляется вниз; там же прямо расписано, что порог значит при пяти, семи и восьми участниках. Вторая метрика считается не с бланка, а из телеметрии: «второй забег» = второй переход `run_setup → build` в одной сессии (§17.10 + D123). Экспорт — временная кнопка «Скачать данные» с однострочным согласием и перечнем полей (D143).

### Подготовить заранее

- **День 1.** Завести аккаунт itch.io: он нужен и под закрытую сборку дня 12, и под публичную страницу дня 13. В документах не упомянут вовсе (отчёт готовности фазы 0 §6 п. 4) — вынесен в таблицу внешних зависимостей.
- **День 10 (за 2 дня).** Набрать 5–8 человек. Лид в два дня — **умолчание** (та же логика, что и для дня 7). Порог 70 % — блокирующая метрика M0 (D124), и его арифметика зависит от того, сколько людей реально пришло (§24.6).
- **День 11 (накануне).** Собрать закрытую сборку и залить её в itch с ограниченным доступом (**умолчание**: режим доступа itch в документах не назван). Проверить в ней три вещи: сид на экране; кнопка «Скачать данные» с согласием и перечнем полей (D143); телеметрия пишет `runIndex`, `runsInSession` и устойчивый в `localStorage` `sessionId` (§17.10 + D123). Без последнего пункта вторая метрика дня не вычисляется в принципе.
- **День 11.** Подготовить анкету §24.6 (D142) и место для дословных ответов; подготовить канал, по которому тестер пришлёт файл экспорта (**умолчание**: канал в документах не задан).
- **День 11.** Ничего не обещать тестерам про второй забег: метрика §19.3 п. 2 звучит как «запускают второй забег **без просьбы**», и любая просьба её обнуляет.

### В день 12 по шагам

1. **0,5 ч — проверить сборку и приём данных.** Открыть закрытую ссылку как посторонний, пройти короткий отрезок, нажать «Скачать данные», убедиться, что в файле есть поля §17.10 и счётчики D123, и что второй запуск подряд увеличивает `runIndex`.
2. **2,5 ч — сессии с тестерами.** 5–8 человек; никаких подсказок и никакой просьбы играть второй раз. После забега — один открытый вопрос §24.6, ответ записывается дословно. Тестер жмёт «Скачать данные» и присылает файл.
3. **1,0 ч — закодировать ответы.** По рубрике §24.6 отметить у каждого ответа наличие каждого из трёх признаков, засчитать при двух из трёх, посчитать долю с округлением вниз (D142). Сверить результат с формулировкой порога из §24.6 для фактического числа участников.
4. **0,5 ч — свести телеметрию.** Собрать присланные JSON в одну таблицу, посчитать долю сессий, где произошёл второй переход `run_setup → build` (§17.10 + D123). Это вторая метрика.
5. **0,5 ч — записать результат.** Две доли, по одной строке на тестера с отметками рубрики, и отдельный список замечаний по игре — в файл дня; замечания перенести карточками в бэклог (план §11). Обе доли — прямой вход дня 14: без них таблица §24.6 не заполняется.

Сумма: 0,5 + 2,5 + 1,0 + 0,5 + 0,5 = **5,0 ч** = часы плана.

### Артефакт

- `docs/playtests/playtest-2.md` (**умолчание**): дословные ответы, разметка по трём признакам, обе посчитанные доли, число участников.
- Каталог присланных экспортов JSON рядом с ним (**умолчание**); PII в полях §17.10 нет по построению, но `sessionId` связывает записи одного тестера.
- Карточки замечаний в `docs/BACKLOG.md`.

### Нужно извне

5–8 тестеров; аккаунт itch и закрытая сборка на нём; канал приёма файлов; браузеры тестеров (поле `platform` §17.10 пишет, на чём играли).

---

## День 13 — страница itch, ролик, посты (T-0.13, 5 ч)


План T-0.13: «Публичная страница itch, 40-с видео, GIF; посты в r/TowerDefense, r/IndieGaming, Shorts; Steam „coming soon“ (требует готового аккаунта Steamworks — D65, анкету начать в день 1)». Критерий приёмки — «Опубликовано; сбор вишлистов».

Содержание готово: раскадровка ролика — §24.6 (D145); блоки страницы — §20.3 в редакции D144 (какие четыре скриншота обязательны на дне 13) и D156 (пункт «офлайн после загрузки» с этой версии страницы снят); крючки — §20.1; правила формулировок — §20.6; форма раскрытия — §20.7; площадки — §20.5; тексты постов — три заготовки по §24.6 (D153).

### Подготовить заранее

- **День 1 — жёсткий блокер.** Регистрация Steamworks, налоговая и банковская анкеты под ИП или самозанятость (D65; §20.4; C24.5: «одобрение занимает время»). Без готового аккаунта день 13 публикует только itch, а отсчёт двух недель под метрику вишлистов сдвигается.
- **День 1.** Аккаунт itch (см. день 12) и аккаунты площадок из §20.5 — сабреддиты и Shorts. Возраст аккаунта и правила самопиара — **умолчание** по срокам, но заводить в день 1, а не в день 13.
- **День 11.** Записать материал: GIF трёх волн — критерий приёмки дня 11 («Трёхволновый GIF записан»), внешним рекордером с кадрированием (D140), сценарий — §20.2.
- **День 12.** Снять недостающие куски ролика по раскадровке §24.6: отрезок лаборатории с ускоренными поколениями (лаборатория-минимум сделана на дне 10, T-0.10) и отрезок карт. Снять четыре обязательных скриншота страницы, названные D144.
- **День 12.** Написать три текста постов по §24.6 (D153) и прогнать их через список §20.6 — проверяются утверждения о продукте, а не вхождения слова. Собрать ссылку с UTM-меткой для описания ролика (D154) — иначе третью метрику нечем мерить ни на дне 14, ни на неделе 5.
- **День 12.** Свериться с §20.3 в актуальной редакции: блок скриншотов — по D144, пункт про офлайн — снят (D156).

### В день 13 по шагам

1. **1,5 ч — смонтировать ролик.** Четыре отрезка по раскадровке §24.6 (D145) из материала дней 11 и 12; экспорт mp4/webm для соцсетей и GIF в пределах ограничения §20.2 («≤ 8 МБ для Reddit»). Финальная плашка — по §20.2.
2. **1,5 ч — опубликовать страницу itch.** Пройти по блокам §20.3 сверху вниз: шапка с GIF и крючком №1 (§20.1), «Как это работает», числа, сид дня, четыре скриншота из D144, «Честность», FAQ, devlog, требования, кнопка Steam, уведомление о телеметрии, титры. Пункт офлайна не ставить (D156).
3. **1,0 ч — открыть Steam «coming soon».** Страница на готовом аккаунте Steamworks (D65, §20.4), тексты магазина — §3, ответы формы раскрытия — §20.7 дословно; со страницы itch поставить кнопку «В список желаемого» (§20.3, п. 10).
4. **1,0 ч — опубликовать посты.** Три текста по площадкам §20.5 с GIF; ссылка с UTM (D154); RU-площадки параллельно с EN тем же материалом (D61). После публикации записать, что и где вышло, и снять стартовые показания счётчиков — это вход дня 14.

Сумма: 1,5 + 1,5 + 1,0 + 1,0 = **5,0 ч** = часы плана.

### Артефакт

- Опубликованная страница itch и страница Steam «coming soon».
- Файлы ролика и GIF — `docs/marketing/` или хранилище вне репозитория (**умолчание**: место в документах не задано; ограничение размера — §20.2).
- Запись «что опубликовано, где, с какой UTM-меткой и с какими стартовыми показаниями» (D154 требует ручной фиксации значения в записи дня 14).

### Нужно извне

Аккаунт Steamworks с пройденными анкетами, банковские реквизиты и взнос Steam Direct; аккаунт itch; аккаунты сабреддитов и Shorts; ffmpeg и инструмент сборки GIF; доступ к статистике itch и Steam Partner.

### Чего в документах не нашёл

- Раскадровка §24.6 отводит третий отрезок отчёту волны с тепловой картой, а D144 переносит скриншот этого экрана на веху M1, потому что экрана в фазе 0 нет. Отрезок нечем заполнить содержимым фазы 0; вынесено в открытые решения.
- Сценарий GIF §20.2 опирается на `fibroblast` и `tower_fear`, которых в сборке фазы 0 нет (дефект Y10 отчёта готовности фазы 0, решением не закрыт).
- Блок чисел §20.3 описывает финальный состав игры, а не сборку дня 13 (дефект Y11, закрыт только в части скриншотов — D144).
- Момент заполнения формы §20.7: §20.4 ставит её на неделю 18 (M3), но страница «coming soon» отправляется на проверку днём 13.

---

## День 14 — разбор данных и go/no-go (T-0.14, 4 ч)


План T-0.14: «Разбор данных, go/no-go по трём метрикам; план недель 3–8». Критерий приёмки — «Письменное решение и бэклог».

Сведение трёх метрик задано таблицей решения в §24.6 (D124). Метрики названы в §19.3 и продублированы в §22.3 и разделе 8 плана.

### Как на самом деле оценивается третья метрика

Метрика M0 требует «≥2 % кликов или ≥300 вишлистов за первые две недели», но страница открыта днём 13 — накануне. Разрыв разобран решением **D124** и записан в §24.6 прямым текстом: **M3 в решении дня 14 не участвует** — двух недель ещё не прошло; она оценивается отдельной записью на неделе 5 и влияет на решение по Next Fest (D63), а не на старт контента. Тот же порог повторно стоит на вехе M1 недели 6 (план §8), где он уже измерим. Поэтому день 14 принимает решение по двум метрикам таблицы §24.6, а по третьей только фиксирует показания (D154) и назначает дату записи.

### Подготовить заранее

- **День 12.** Обе метрики решения посчитаны в тот же день (шаги 3 и 4 дня 12). Если день 12 не исполнен, у дня 14 нет входа — таблица §24.6 не заполняется.
- **День 13.** Зафиксированы UTM-метка и стартовые показания посещений itch и вишлистов (D154).
- **День 13.** Под рукой план недель 3–8: он уже написан — фаза 1 расписана задачами в плане §3, календарь в плане §7, порог вехи M1 в плане §8. Работа дня 14 — не сочинять его, а разложить в карточки.

### В день 14 по шагам

1. **1,0 ч — свести две решающие метрики.** Перенести из файла дня 12 долю описавших адаптацию (рубрика §24.6, D142) и долю начавших второй забег (§17.10 + D123); перепроверить округление вниз и число участников, от которого считалась доля.
2. **0,5 ч — зафиксировать третью метрику как наблюдение.** Снять клики по UTM и вишлисты (D154), записать значения и дату; пометить, что в решении дня они не участвуют, и назначить отдельную запись на неделе 5 (D124, §24.6).
3. **1,0 ч — принять решение и записать его.** Найти свою строку в таблице §24.6, записать ветку, значения обеих метрик, дату и обоснование. При провале первой метрики ветка одна — повтор плейтеста после усиления карт мутаций и визуальной дифференциации (§9, §16), контент не начинать. Это и есть «письменное решение» из критерия приёмки и веха M0.
4. **1,5 ч — собрать бэклог.** Разложить задачи фазы 1 из плана §3 в карточки `docs/BACKLOG.md` по правилам плана §11 (id, эпик, столп, «GDD §N», оценка ≤ 12 ч, критерий приёмки одной строкой, WIP-лимит 2), добавить карточки, накопленные днями 7 и 12, и упорядочить по календарю плана §7. Если решение — «продолжать, первой задачей недель 3–8 удержание» (вторая строка таблицы §24.6), этот порядок и меняется, а не набор задач.

Сумма: 1,0 + 0,5 + 1,0 + 1,5 = **4,0 ч** = часы плана.

### Артефакт

- Письменное решение — `docs/decisions/M0-go-no-go.md` (**умолчание**: форма и место записи в документах не заданы; содержание задано таблицей §24.6). В нём: две метрики со значениями, ветка таблицы, показания третьей метрики с датой и назначенной записью на неделе 5, подпись даты.
- `docs/BACKLOG.md` с карточками недель 3–8.
- Строка в журнале решений GDD §23, если день 14 меняет канон (процедура §23.3, правило пятничной сверки плана §11).

### Нужно извне

Доступ к статистике itch и Steam Partner (для шага 2); данные дня 12; ничего больше — день полностью внутренний.

---

## Внешние зависимости

Колонка «начать не позже дня N» посчитана назад от дня, где зависимость нужна. Где документы задают срок явно (Steamworks — день 1), он взят дословно; где не задают — лид помечен как **умолчание** и обоснован в примечании к строке. Источники: отчёт готовности дней 1–3 §6, отчёт готовности фазы 0 §6, план §2 и §7, GDD §20.4.

| Зависимость | Для чего | Нужна к дню | Начать не позже дня | Риск срыва |
|---|---|---|---|---|
| Анкета Steamworks под ИП или самозанятость, банковские реквизиты, взнос Steam Direct (D65) | Страница Steam «coming soon» шага 3 дня 13 | д13 | **д1** — задано планом §2 и §20.4/C24.5 | **Высокий.** Срок одобрения вне контроля; при срыве день 13 публикует только itch, отсчёт двух недель под метрику вишлистов сдвигается, запись недели 5 (D124) съезжает |
| Аккаунт itch.io | Закрытая сборка д12; публичная страница д13 | д12 | д10 (**умолчание**: лид на пробный залив HTML5-сборки) | Низкий по регистрации, средний по первой заливке; в документах не упомянут (отчёт фазы 0 §6 п. 4) |
| Закрытая сборка itch с телеметрией (D67, D143, D123) | Обе решающие метрики дня 12 | д12 | д11 | **Высокий.** Кнопка «Скачать данные» и счётчики `runIndex`/`runsInSession` в сборке дня 6 не предусмотрены; без них метрика второго забега не считается |
| Тестеры, 3–5 человек | Плейтест №1 | д7 | д5 (**умолчание**: два дня на набор) | Средний. День 7 в середине недели 2 (план §7); срыв двигает всю неделю и M0 (отчёт фазы 0 §6 п. 3) |
| Тестеры, 5–8 человек | Плейтест №2, блокирующая метрика M0 | д12 | д10 (**умолчание**) | **Высокий.** Порог считается от фактического числа участников (§24.6); недобор меняет арифметику решения дня 14 |
| Инструмент записи экрана, внешний (D140) | Записи сессий д7; исходный материал д11 и д13 | д7 | д6 | Низкий. Встроенного режима записи в фазе 0 нет — `?record=1` отнесён к фазе 2 |
| ffmpeg и сборка GIF/mp4 в пределах §20.2 | GIF дня 11, ролик дня 13 | д11 | д10 | Низкий. Отмечен отчётом фазы 0 §6 п. 2 как не заложенная в задачи зависимость |
| Источники звука CC0/CC-BY (§15.3) и строки `CREDITS.md` на каждый звук | Четыре звука дня 11; блок титров страницы itch (§20.3, п. 12) | д11 | д9 | Средний. Лицензия проверяется на каждый пак; сам `CREDITS.md` заводит день 5 вместе со шрифтами, задача полного файла формально остаётся T-3.1 (отчёт фазы 0 §6 п. 1) |
| Помеченная машина для замеров (M2) | Пороги дней 2, 8, 10 | д2 | д1 | Средний. Пороги привязаны к M2 в обоих отчётах §6; без помеченного раннера или относительного порога критерии не проверяются |
| Playwright с WebKit | Критерий «кадр в кадр» дня 5 (D129); паритет хэшей Node и WebKit в CI | д5 | д4 | Средний. Отмечен обоими отчётами; дню 5 нужен раньше остальных |
| Закреплённые версии тулчейна и лок-файл | Дни 1–14 целиком | д1 | д1 | Низкий по труду, блокирующий по старту (отчёт дней 1–3 §6 п. 1) |
| CI: платформа и матрица прогонов | Тесты детерминизма, паритет ключей i18n, ограничение размера сборки | д5 | д1 | Средний. Документы ссылаются на CI многократно, файла воркфлоу нет (отчёт дней 1–3 §6 п. 2) |
| Аккаунты площадок §20.5: r/TowerDefense, r/IndieGaming, Shorts, RU-площадки (D61), Discord | Посты шага 4 дня 13 | д13 | д1 (**умолчание**: возраст аккаунта и правила самопиара сабреддитов) | Средний. Конкретные Discord-серверы в документах помечены «подобрать ⚠» |
| Учёт маркетинговых метрик: UTM-метка (D154), статистика посещений itch, Steam Partner | Ручная фиксация третьей метрики на дне 14 и запись недели 5 (D124) | д13 | д12 | Средний. Без метки значение нечем подтвердить ни на дне 14, ни на неделе 5 (пробел H42) |
| Канал приёма JSON-экспортов от тестеров | Подсчёт метрики второго забега на дне 12 | д12 | д11 | Низкий. В документах не нашёл; годится любой, лишь бы файл дошёл целиком |

## Умолчания по инструментам

Ни одно из этих решений не взято из документов: канон и GDD сознательно не описывают среду разработки. Это решения про инструмент, а не про игру — принимать их можно, но каждое названо явно, чтобы никто не принял их за канон.

| Выбор | Значение | Где применяется | Чем заменяется |
|---|---|---|---|
| Версия Node | 22.14.0 | День 1: `.nvmrc`, `engines.node: ">=22.14 <23"` в корневом package.json, setup-node в .github/workflows/ci.yml | Следующий LTS (24.x), если зависимость его потребует; правится в одном месте — .nvmrc, CI читает его |
| Версия и способ закрепления pnpm | pnpm@10.4.1 в поле `packageManager`, `pnpm-lock.yaml` коммитится | День 1: корневой package.json, pnpm-workspace.yaml, CI через corepack | Любая 10.x при несовместимости плагина; при провале — pnpm 9.15.x с тем же форматом lock-файла |
| Версия TypeScript и уровень строгости | typescript@5.7.3; strict: true, noImplicitOverride: true, isolatedModules: true, verbatimModuleSyntax: true, noUncheckedIndexedAccess: false, target ES2022, module ESNext, moduleResolution bundler | День 1: tsconfig.base.json, наследуется всеми пакетами | Включить noUncheckedIndexedAccess, если SoA-код начнёт ронять индексы; цена — проход по горячим циклам, поэтому по умолчанию выключен |
| ESLint и формат его конфига | eslint@9.18.0, плоский конфиг в `eslint.config.js` вместо `.eslintrc`, названного в GDD §17.1 | День 1: eslint.config.js, скрипт `pnpm lint`, job lint в CI | eslint 8.57.1 с `.eslintrc.cjs` — точное имя из §17.1 — если понадобится плагин без поддержки плоского конфига |
| Правило ядра в ESLint | Блок для `packages/core/**`: no-restricted-properties (Math.sin, cos, tan, exp, pow, sqrt, log, random, Date.now, performance.now, плюс ближайшие эквиваленты — log2, log10, log1p, expm1, cbrt, hypot, fround, asin, acos, atan, atan2, sinh, cosh, tanh, asinh, acosh, atanh, и Math.round как вторая функция округления по D81), no-restricted-globals (Date, performance, window, document, navigator), no-restricted-imports (pixi.js, howler, `node:*` и те же встроенные модули голыми именами), no-restricted-syntax (оператор `**` и `**=`, динамический `import()`, `require()`), linterOptions.noInlineConfig: true — eslint-disable не действует | День 1: eslint.config.js; проверяется job lint, полнота охвата — фикстурой `tools/lint-fixtures/core-forbidden.ts` в `lint:rules`, аудит правила без исключений — T-1.1 | Собственный плагин `antigen/no-float-math`: перечислительные правила не ловят обход через переменную (`const m = Math; m.random()`) и не выражают запрет §17.2 на обход `Map`/`Set` без сортировки — оба пункта до T-1.1 держатся на ревью |
| Vitest и раскладка воркспейса | vitest@3.0.5; vitest.workspace.ts с проектами core, content, sim-cli — environment 'node', pool 'threads'. Проект game заводит день 5 вместе с `apps/game`, и заводит записью целиком: `{ name: 'game', root: './apps/game', include: ['test/**/*.test.{ts,tsx}'], environment: 'jsdom', pool: 'threads', setupFiles: ['./test/setup.ts'] }` (в `setup.ts` — `globalThis.IS_REACT_ACT_ENVIRONMENT = true` для React 19). Глоб с `tsx` обязателен: единственный тест T-0.5.7 лежит в `build-panel.test.tsx`, и при глобе только по `.ts` прогон печатает «No test files found» с кодом возврата 0. jsdom@26.0.0 в корневых devDependencies — современник закреплённого vitest@3.0.5, engines `node >= 18` | День 1: vitest.workspace.ts, скрипт `pnpm test`, job test в CI; день 5: запись проекта game, jsdom в devDependencies | pool 'forks', если тесты фаззинга на worker_threads (день 9) начнут конфликтовать с пулом Vitest |
| Платформа CI | GitHub Actions, `.github/workflows/ci.yml`, раннер ubuntu-latest, задания lint, typecheck, test, e2e-webkit, bench; триггеры push в main и pull_request; concurrency с cancel-in-progress | День 1: .github/workflows/ci.yml | Любой другой раннер — задания описаны скриптами package.json и от платформы не зависят |
| Playwright с WebKit | @playwright/test@1.50.1, единственный проект `webkit`, установка `npx playwright install --with-deps webkit` в CI | День 1: playwright.config.ts и e2e/hash-webkit.spec.ts (сверка hash64lite по GDD §17.9); день 5: e2e/frame-parity.spec.ts | Прогон WebKit только локально по расписанию, если установка браузера станет узким местом CI; Chromium заменой не годится — движок тот же V8, что и в Node |
| Как проверяются пороги производительности в CI | Относительный порог: `pnpm sim-cli bench --baseline reports/bench-baseline.json` — базовая линия снимается на самом раннере, порог задаётся допуском к ней; абсолютное «≥300 симуляций в секунду на M2» остаётся ручной проверкой на машине разработчика | Дни 2, 8, 10: packages/sim-cli/src/batch/bench.ts, job bench в CI | Помеченный self-hosted раннер на M2 — тогда абсолютный порог переезжает в CI как есть |
| Типы Node | `@types/node@22.10.7`, ставится в корень ради `sim-cli`. Ядро от них отгорожено: `packages/core/tsconfig.json` — `types: []`, и `process`/`Buffer` стоят в `no-restricted-globals` блока `packages/core/**` | День 2: корневой `package.json`, `packages/core/tsconfig.json`, `eslint.config.js` | Замена не предполагается: без типов Node не собирается `sim-cli`, а без забора глобалы Node видны и ядру |
| Запуск TypeScript в Node | tsx@4.19.2; `pnpm sim-cli` равно `tsx packages/sim-cli/src/index.ts` | Дни 2, 8, 9, 10: bin в packages/sim-cli/package.json, шарды worker_threads дня 9 | Предсборка в JS через esbuild, если стоимость старта tsx в каждом шарде фаззинга окажется заметной |
| Валидация JSON контента | ajv@8.17.1 и ajv-formats, draft-07 (версия задана GDD §24.3) | День 2: packages/content/test/schema.test.ts, дальше каждый новый файл data | Замена не предполагается: версия черновика схемы зафиксирована документом |
| React и его плагин Vite | react@19.3.0, react-dom@19.3.0, @types/react@19.3.0, @types/react-dom@19.3.0, @vitejs/plugin-react@4.7.0; `"jsx": "react-jsx"` в `apps/game/tsconfig.json`. Версия плагина взята 4.7.0, а не 6.x: у шестой ветки в peer стоит vite ^8, а воркспейс закреплён на vite@6.0.11; у 4.7.0 диапазон peer покрывает vite 4–7 — проверено `npm view` по обеим веткам | День 5: apps/game/package.json, apps/game/vite.config.ts, apps/game/tsconfig.json (D249) | Патч-версия React 19.x; мажорная — правка плагина и типов заодно |
| Сабсеттинг шрифтов | `pyftsubset` из fonttools: из полных гарнитур режется subset «латиница + кириллица», вывод `woff2`; три файла (Inter 600, Inter 700, Plex Mono 400) кладутся в `apps/game/public/fonts/` и подключаются `@font-face` локально — `fonts.googleapis.com` запрещён `ANTIGEN_ART.md`, раздел 2.1 | День 5: apps/game/public/fonts/, apps/game/src/ui/layout.css, CREDITS.md | Готовые subset-сборки npm-пакетов `@fontsource/*`, если ручной сабсеттинг начнёт расходиться с обновлениями гарнитур |
| Vite и PixiJS | vite@6.0.11, pixi.js@8.6.6 | День 5: apps/game/package.json, apps/game/vite.config.ts | Патч-версия Pixi 8.x; мажорная смена запрещена — GDD §17.1 фиксирует PixiJS 8 |
| Prettier | prettier@3.4.2; printWidth 120, singleQuote true, semi true, trailingComma all | День 1: .prettierrc, job lint | Замена не предполагается; при споре о ширине строки правится только printWidth |
| Имена пакетов и модульная система | Все пакеты `"type": "module"`; имена @antigen/core, @antigen/content, @antigen/sim-cli, @antigen/game; между пакетами импорт только по имени пакета | День 1 (core, content, sim-cli), день 5 (game): package.json каждого пакета, paths в tsconfig.base.json | Относительные пути, если Vite и Vitest разойдутся в разрешении workspace-имён |
| Хранение и формат звука | `apps/game/public/audio/sfx/<sfx_id>.ogg` и `.m4a` (OGG Vorbis плюс AAC по GDD §15.3), моно 44,1 кГц; конвертация ffmpeg | День 11: apps/game/public/audio/sfx/, apps/game/src/audio/bus.ts | Только .ogg, если сборка дня 12 заведомо не открывается в Safari — тогда AAC добавляется в E3.1 |
| Библиотека звука | howler@2.2.4 за интерфейсом AudioBus (GDD §15.3, D39) | День 11: apps/game/src/audio/bus.ts | @pixi/sound — GDD §15.3 оценивает замену в не более чем 4 ч, интерфейс AudioBus не меняется |
| Инструмент записи и кодеки GIF и ролика | Захват экрана — OBS Studio 31 (внешний инструмент по D140); сборка — ffmpeg 7.1: GIF через `fps=20,scale=800:-1:flags=lanczos` плюс palettegen и paletteuse (частота, ширина и длительность — не выбор, а требование §20.2); ролик — `libx264 -crf 18 -pix_fmt yuv420p` плюс AAC 128 kbps в mp4 | Дни 11 и 13: tools/capture/gif.sh, marketing/ | gifski вместо palettegen, если GIF не укладывается в объявленный GDD §20.2 бюджет для Reddit |
| Файл лицензий ассетов | `CREDITS.md` в корне репозитория, по строке на файл: имя файла (для звука — его id), ссылка на источник, лицензия, автор | День 5, первые бинарные файлы репозитория — три `woff2` гарнитур Inter и IBM Plex Mono под SIL OFL 1.1 (T-0.5.1); звуки дня 11 дописывают свои строки (ANTIGEN_READINESS_PHASE0.md §6 п.1); задача полного файла остаётся T-3.1 | Перенос под docs/, если список перерастёт одну страницу |
| Порождение и защита золотых эталонов | `pnpm sim-cli record --golden` пишет фикстуру в `fixtures/replays/`; перезапись существующей — только с `--bless` и упоминанием в описании PR | День 10: packages/sim-cli/src/batch/record.ts, fixtures/replays/ | Инлайновые снапшоты Vitest, если файлы фикстур станут неудобно большими |
| Хранилище прототипа | localStorage только для устойчивого `sessionId` телеметрии (D123); реплеи и экспорт телеметрии — файлом через Blob (D151, D143); IndexedDB в фазе 0 не заводится | Дни 10 и 12: apps/game/src/storage/replay-file.ts, apps/game/src/state/telemetry.ts | IndexedDB в E2.7 — там же появляется StorageAdapter |

## Требует решения до начала

Пункты этого реестра агенты дней объявили незаданными. Каждый проверен отдельным агентом, которому поручалось не подтвердить, а **опровергнуть** — найти в документах ответ. Часть опровергнута, часть закрыта решениями по ходу работы (пункт 9 — D211, 8 — D219, 10 — D229, 32 — D231, 11 — D232, 35 — D233, 33 — D234, 34 — D235, 36 — D236, 37 — D237, 38 — D238, 39 — D239, 40 — D240, 13 — правкой ART §2.1, 14 — D253); закрытые помечены прямо в своей строке. Остальные распадаются на группы разной природы: чинятся они по-разному, и смешивать их нельзя. Счётчиков здесь намеренно нет — они расходятся первыми, а состояние читается по самим строкам.

### Дефекты: объявление против объявления

Это не пробелы: в документах прямое противоречие, и лечится оно правкой, а не решением. Все пять всплыли при попытке написать конкретную карточку — то есть предыдущие проверки, включая два аудита готовности, их не увидели.

**13. день 5.** Входит ли роль «стенка» в palette.json? D139 фиксирует перечень ролей как «семь свотчей направления плюс kinetic, oxidative, enzymatic, signal», ANTIGEN_ART.md, раздел 2.1 даёт таблицу ровно из семи ролей и отдельной строкой «Производный тон: стенка», а мокап docs/art/mockups/palette-infographic.svg показывает восемь свотчей, включая «Стенка».

*Ответ:* Правка `ANTIGEN_ART.md`, раздел 2.1, от 2026-09-19 — решения журнала здесь не нужно, объявление против объявления чинится редактурой. Таблица раздела 2.1 дочитана до одиннадцати ролей D139: семь свотчей направления плюс `kinetic` `#6B7A8C`, `oxidative` `#E39B1B`, `enzymatic` `#3F9A4A` и `signal` `#8E6BC1` — четыре HEX перенесены из `docs/art/mockups/palette-infographic.svg`, который канон и объявляет фикстурой. Производные тоны названы там же и ролями НЕ объявлены: стенка `#B9AE9B` и тёмный тон врага (`enemyDark` псевдокода раздела 4.3), равный контуру `#1E2430` роли «UI / текст». Отсюда раскладка файла: `palette.json` несёт ровно одиннадцать ролей D139, а производные тоны лежат рядом объектом `derived` — `wall` (обязателен: он есть у всех пяти направлений) и `panel` (необязателен: он есть только у microscope и pixel-lab). Двенадцатого поля `enemyDark` в файле нет: `loadPalette` берёт его тоном роли «UI / текст».

**16. день 6.** Какое значение дедлайна эволюции берёт автомат забега: 5000 (`deadlineMs` в GDD §8.18, «дедлайн 5 с» в §4.2, §4.4, §8.12 и каноне C2) или 3000 (`worker.deadlineMs` стартового `tuning.json`, §24.3)?

*Ответ:* ЗАКРЫТ D201 и стартовым файлом. Расхождения больше нет ни в одном документе: `worker.deadlineMs` = 5000 в `tuning.json`, 5000 в зеркале §24.3, «дедлайн 5 с» в §4.2, §4.4, §8.12 и каноне C2. Проверено разведкой дня 6 от 2026-09-20; прежнее умолчание было оборвано на полуслове — незакрытая кавычка и несуществующая вторая строка.

**23. день 11.** Что показывают три волны GIF в фазе 0, если сценарий §20.2 (= C24.3) построен на fibroblast и гене tower_fear, которых в прототипе нет?

*Умолчание:* Минимальное умолчание — заменить содержание третьей волны на поведение фазы 0, а не тащить `tower_fear` и `fibroblast` в день 11 (это `fear_penalty` + `dpsEffective` + flow-field + новый визуальный канал + новая башня — многократно больше 6 ч дня 11). Предлагаемое умолчание (вариант A, сохраняет критерий «трёхволновый GIF»): третья волна…

**26. день процессные.** Чем заполняется отрезок 0:24–0:34 сорокасекундного ролика, если раскадровка §24.6 (D145) отводит его отчёту волны с тепловой картой, а D144 переносит скриншот этого экрана на веху M1, потому что экрана в фазе 0 нет?

*Умолчание:* Считать это дефектом D145 (правится редактурой одной строки), а не пробелом правил. Минимальное умолчание, с которого можно начать день 13, — переписать строку 0:24–0:34 так, чтобы она опиралась только на материал, разрешённый D144 и существующий в сборке дня 12: «| 0:24–0:34 | Панель карт мутаций крупным планом: заголовок, атрибуция…

**27. день процессные.** Что именно снимается на дне 11 и попадает в первые 12 секунд ролика дня 13, если сценарий GIF §20.2 требует fibroblast и tower_fear — башню и ген фазы 1?

*Умолчание:* Правка, а не исследование: §20.2 объявляет дату съёмки («день 11 фазы 0»), а §6/§7 и план объявляют нужный контент фазой 1 — объявление против объявления, чинится одной записью. Минимальное умолчание для карточки дня 11 (предлагаю принять как решение новым решением журнала): день 11 записывает «прототипную» версию ролика — кадры 1–4 сценария §20.2 без…

### Граница фаз 0 и 1

Ответ в документах есть, но относит работу к фазе 1, а задача фазы 0 без неё не выполняется. Вопрос не «что делать», а «что из фазы 1 придётся втащить в фазу 0». Отсюда же берётся половина перевеса по часам.

**3. скелет.** Какой минимум экранов `wave_report` и `run_summary` входит в фазу 0?

*Ответ:* D261 от 2026-09-21. Ни `wave_report`, ни `run_summary` в фазу 0 не входят: день 6 не рисует ни конец волны, ни конец забега, итоги живут в состоянии забега, в HUD слоя 1 и в трёх картах мутаций. Решающим оказалось то, что вайрфрейма `run_summary` в §14.2 нет ни одного, а по D256 ключ `ui.*` фазы 0 законен только со строкой из §14.2, §14.4 или §5.2, — то есть экран нечем подписать, не сочинив текст. Прежнее умолчание обрывалось на первом пункте списка и про `run_summary` молчало.

**14. день 5.** Проверяет ли панель строительства бюджет АТФ в фазе 0 и откуда берётся доход между волнами? D9 и tuning.economy.startAtp задают стартовый капитал, но доход по §11.2 план относит к T-1.4 (фаза 1).

*Ответ:* D253 от 2026-09-19. Панель бюджет ПРОВЕРЯЕТ, дохода между волнами в фазе 0 нет: игрок тратит стартовый капитал `tuning.economy.startAtp` (D9), формула §11.2 остаётся за T-1.4. Прежнее умолчание было оборвано на полуслове — оно объявляло «две строки правок» и не называло ни одной.

**17. день 6.** Что показывается игроку, если дедлайн пропущен раньше дня 9? §8.12 и C2 требуют, чтобы ближайшая волна получила fallback-состав с картами из `mutationPool`, но `waves-fallback.json` и `mutationPool` заводятся только задачей T-0.9.

*Ответ:* D258 от 2026-09-21. При промахе дедлайна состав ближайшей волны собирает `composeWave` на популяции ПРОШЛОГО поколения, волна помечается `WaveSpec.fallback = true`, а при входе в `build` показываются те же три карты, что и в прошлый раз. Бюджет — `biomassDiff(tuning, wave, difficulty)`, со множителем сложности (уточнено D268: D258 назвал голый `biomass` по недосмотру, и числа расходятся на «Носителе» и «Пандемии»). Там же названа вторая ветвь — отказ конвейера. `mutationPool` и `waves-fallback.json` в фазе 0 не участвуют — их заводит T-0.9.4. Прежнее умолчание было оборвано на полуслове («…состав набирается из 16…») — тот же дефект, что и у пункта 14.

**18. день 8.** Считает ли забег бота доход по §11.2 (waveIncome) уже в фазе 0, или бот играет на одном стартовом капитале 300, а доход появляется только в T-1.4?

*Ответ (половина про день 6):* D259 от 2026-09-21. Дохода между волнами в дне 6 нет: D253 действует на весь пятнадцативолновый забег, ключи `economy.incomeBase`, `incomeSlope`, `noLeakBase` и `noLeakSlope` лежат в `tuning.json` мёртвым грузом до T-1.4, а «полный забег» в критерии T-0.6 читается как «цикл доигрывается до конечного состояния автомата без вылетов». Замер разведки: на ровно 300 АТФ поволновой урон ядру растёт с 20 на первой волне до 680 на пятнадцатой при `run.coreHp` = 667, то есть поражение приходит ещё до включения эволюции.

*Остаётся открытым (половина про день 8):* считает ли доход забег БОТА в T-0.8.5 и T-0.8.7. D259 этой половины не касается намеренно: пороги калибровки дня 8 заданы в предположении, которое день 8 обязан назвать сам, и решать его за него разведкой дня 6 нельзя. Прежнее умолчание было оборвано на полуслове и вдобавок повторяло слова.

**22. день 10.** Что записывается в поле score файла реплея v1 на дне 10, если расчёт очков по GDD §12.5 отдан задаче T-1.19 фазы 1?

*Умолчание:* Втащить в фазу 0 не задачу T-1.19, а её ядерную часть — чистую функцию очков, без UI. Минимальное умолчание для карточки T-0.10: 1) На дне 10 в `score` пишется настоящее значение по §12.5, а не заглушка.

**29. день процессные.** На каком экране сборки дня 12 стоит временная кнопка «Скачать данные», если D143 называет run_summary, а §14.1 относит этот экран к фазе 1 (E1.5)?

*Умолчание:* Карточка задачи дня 12 ссылается на D143 и §17.10 (текст согласия и список полей — дословно оттуда), но должна нести явное умолчание по фазе, иначе исполнитель упрётся в §14.1. Минимальное умолчание, с которого можно начинать: в фазу 0 втаскивается только огрызок экрана — `<section data-screen="run_summary">`, появляющийся после 15-й…

**30. день процессные.** Заполняется ли форма раскрытия §20.7 уже при отправке страницы «coming soon» днём 13, или только к вехе M3, как ставит §20.4?

*Умолчание:* Умолчание, с которого можно начать (оно ничего не решает за автора, потому что ответы уже выбраны им в D69/PD10): в день 13 заполнять любое поле раскрытия, которое площадка показывает при отправке страницы — анкету контента Steam при отправке «coming soon» на проверку и тег gen-AI на itch — дословно ответами §20.7/C24.7, без изменений;…

### Пробелы: правила нет нигде

Правило игры не задано нигде. Их решает автор; до решения соответствующая карточка неполна, и в ней стоит пометка.

**6. день 2.** Что значит «больше соседей в 1 клетке» в приоритете `most_grouped`: соседи в той же клетке сетки или в радиусе одной клетки (1024 единиц)?

*Умолчание:* Принять умолчание по образцу D77 и записать его как новое решение новым решением журнала в журнал C17 (docs/canon/canon-systems.md), с зеркалом в GDD §23.2 (таблица решений) и в §17.2/§6.3, и заменой прозы C4:259 и GDD:666 на однозначную формулировку. Предлагаемый минимум: «`most_grouped` ранжирует по числу соседей — живых существ, кроме самого кандидата,…

**7. день 2.** Повторное попадание нейтрофила по уже горящему существу продлевает горение, обновляет таймер или добавляет второй независимый источник?

*Умолчание:* Принять умолчание по образцу D83 (единый источник, обновление таймера — самый дешёвый и не ломающий баланс вариант): при попадании нейтрофила по уже горящему существу второй источник не заводится, а поля горения обновляются как `burnTicks = max(текущий, 60)` (3 с × 20 Гц) и `burnDps = max(текущий, новый)` — так апгрейд «Дегрануляция» (8…

**8. день 3. ЗАКРЫТ D219.** Какая конкретная расстановка считается «статичной» в критерии дня 3 — сколько башен, каких типов и на каких клетках bloodstream, чтобы на первом поколении утечка была ≤5 %?

*Ответ:* D219 от 2026-09-15. Вопрос написан до D211 и просил ВЫБРАТЬ расстановку; D211 заменил выбор калибровкой, поэтому решением записано правило отбора, а не список клеток — правило переживает перекалибровку, координаты нет. Замороженный артефакт опознаётся приметами, которые держит тест: восемь башен без улучшений, все три вида урона, 920 АТФ, все клетки проходят `canPlace`. Там же зафиксировано, что расстановка намеренно сильнее достижимой в живом забеге, и что числа дня 3 не переносятся в калибровку дня 8. Номер пункта сохранён: на него ссылаются карточки.

**9. день 3. ЗАКРЫТ D211.** Чем усредняется порог дня 3 — одним фиксированным сидом или медианой N прогонов с допуском, как на дне 8?

*Ответ:* D211 от 2026-09-10 задал объём и способ прямо: тридцать два независимых запуска с заранее зафиксированными сидами, и кроме медиан показываются разброс и парная разница между адаптивной и контрольной ветками. Там же сказано, почему одной медианы мало: за двенадцать волн бюджет `B(w)` растёт сам по себе, и одна кривая не отделяет эволюцию от роста бюджета. Снято при закрытии дня 3; числа приёмки — в `docs/agents/phase0-day3-log.md`. Номер пункта сохранён: на него ссылаются карточки.

**10. день 4. ЗАКРЫТ D229.** Как называются линии, для которых имени нет ни в GDD, ни в каноне? Для фазы 0 не хватает RU-строк ключей niche.hp.name, niche.resist_kinetic.name и niche.generic.name. Половина про ориентиры СНЯТА разведкой дня 4 (2026-09-16): канон C3 «Поле» держит таблицу ориентиров bloodstream со столбцом RU для всех шести — «северный канал», «южный канал», «северная перемычка», «южная перемычка», «центральная камера», «вход в ядро»; автор пункта смотрел в GDD, где этой таблицы нет (§5.4 даёт карту и прозу, §24.3 — только id, §9.1 — три имени в примерах). EN-имена линий и ориентиров — отдельный пункт 40.

*Ответ:* D229 от 2026-09-16. Названы пять признаков фазы 0 и запасное имя: «Бегуны» (`speed`), «Живучие» (`hp`), «Фагостойкие» (`resist_kinetic`), «Огнестойкие» (`resist_oxidative`), «Кислотостойкие» (`resist_enzymatic`), «Безликие» (`generic`). Там же зафиксирована привязка четырёх имён, которые канон держал примерами без признака («Панцирные», «Роевые», «Обходящие», «Норные»), и спеллинг ключа — по идентификатору признака, а не по имени, чем снято расхождение с примером `niche.fireproof.name` канона C18.5. Оставшиеся восемь признаков имён не получили намеренно: они недостижимы в фазе 0 и получат имена вместе со своим контентом. EN-строки этим решением не заданы — пункт 40. Номер пункта сохранён: на него ссылаются карточки.

**11. день 4. ЗАКРЫТ D232.** По какому правилу выбирается вторая контрмера в counterHints?

*Умолчание:* Не тащить это в задачу дня 4 как «уточнить у дизайна», а принять минимальное умолчание одним решением новым решением журнала в docs/canon/canon-systems.md (C13, абзац строки 434) с зеркалом в docs/ANTIGEN_GDD.md §8.14 и строкой в §23.2/части 2.3 файла вопросов — правка одна и та же в двух местах, по правилам skill `antigen-docs`. Текст умолчания: «Колонка «Контрмера (id)» C5 упорядочена, и её порядок — норматив (`requiresAny` в genes.json совпадает с ней позиция в позицию по всем 22 генам). Первая контрмера выбирается правилом C6 без изменений. ВТОРАЯ — следующая по той же колонке после выбранной первой, независимо от того, доступна ли она: у неё свой флаг `available`, и именно он даёт пометку «откроется в исследованиях». Если после первой список кончился, `counterHints` возвращает одну запись». Выведено из готовой карты §9.1 («Ответ: комплемент (140 АТФ) или сыворотка памяти» для resist_oxidative при колонке C5 macrophage / complement, memory_serum, b_cell.a1): первой стоит complement, потому что macrophage уже на поле, второй — memory_serum, следующая по списку.

**19. день 8. ЗАКРЫТ D329.** Два места алгоритма бота dense, которые D120 не доопределил: (а) против какого генома считается dpsEffective при выборе башни; (б) что такое «покрытие пути по distBase» — число проходимых клеток в радиусе или клетки маршрута от входа к ядру?

*Умолчание:* Оба места дописать одной записью новым решением журнала в C17 (docs/canon/canon-systems.md, журнал решений) с пометкой «уточняет D120», затем по процедуре части 3 файла вопросов размножить в зеркала: docs/canon/canon-production.md (C26.2 — через `python3 docs/canon/_build/sync_c262.py`), docs/ANTIGEN_GDD.md §23.2 и абзац §18.1 (строка 2605),…

**20. день 8. ЗАКРЫТ D330.** Что делает правило D132 («две волны подряд с утечкой выше 60 % понижают бюджет мутаций на одну ступень до конца забега»), если забег уже идёт на carrier — самой нижней ступени таблицы §12.3?

*Умолчание:* Умолчание, с которого можно начать (минимальное и совместимое с текущим кодом): на `carrier` правило D132 — no-op, `stepDownBudget` возвращает бюджет без изменений, счётчик двух волн подряд продолжает работать (на случай, если сложность когда-нибудь станет изменяемой в забеге), флаг «ступень понижена» остаётся false. Обоснование для…

**25. день процессные.** Можно ли звать на плейтест №2 (день 12) тех же людей, что были на плейтесте №1 (день 7), или составы обязаны не пересекаться?

*Умолчание:* Завести новое решение новым решением журнала и записать его в трёх обязательных местах пакета: канон docs/canon/canon-systems.md C17 (журнал D), затем docs/ANTIGEN_GDD.md §23.2 и часть 2.3 docs/ANTIGEN_OPEN_QUESTIONS.md; плюс правка §24.6 (анкета плейтеста №2) и строки T-0.12 в docs/ANTIGEN_PLAN.md.

**28. день процессные.** Помечаются ли числа блока 3 страницы itch (§20.3) как состав финальной версии, раз сборка дня 13 их не содержит, или блок публикуется в другом виде?

*Умолчание:* Карточка дня 13 (T-0.13) должна ссылаться на GDD §20.3 блок 3 + §1.3 «Целевые числа» как на источник чисел и на дефект Y11 отчёта фазы 0 как на незакрытую часть. Минимальное умолчание, с которого можно начать (принять как новое решение, например новым решением журнала): числа блока 3 публикуются как ОБЪЯВЛЕННЫЙ ОБЪЁМ ПОЛНОЙ ВЕРСИИ и подписываются явно —…

**31. день процессные.** Какие именно RU-площадки и Discord-серверы используются на дне 13 помимо r/TowerDefense, r/IndieGaming и Shorts?

*Умолчание:* Карточка T-0.13 ссылается на D61 (язык и материалы), C24.5/§20.5 (площадки), D153+§24.6 (тексты), §20.6 (ревью) и D154 (UTM) — этого хватает, чтобы задачу выполнить; недостающий кусок — сам список, и его дешевле принять умолчанием, чем блокировать день.

**32. день 4. ЗАКРЫТ D231.** От чего считается доля в атрибуции — знаменатель `share`, он же `{death_share}` в `T_RESIST` и `{leak_share}` в `T_ROUTE`? Канон C6 объявляет поле `Attribution.share` и перечисляет формулы плейсхолдеров, но в перечне есть формулы только для `T_HP`, `T_STAT`, `T_CHOKE` и `T_BEHAVIOR_MORE`; §8.14 повторяет тот же неполный список. Число видит игрок на каждой карте.

*Ответ:* D231 от 2026-09-16 после замера. Доля считается от суммы того же массива: `deathsByTower[t] × 1000 / Σ deathsByTower` при атрибуции на башню, `leakByRoute[r] × 1000 / Σ leakByRoute` при атрибуции на маршрут, нулевая сумма даёт 0. Третий мыслимый знаменатель — «все смерти группы» — отпал по построению: `explain` получает `Fitness.telemetry`, а в `GroupTelemetry` после D113/D216 нет ни `killed`, ни `leaked`. Из двух оставшихся выбор решил текст шаблона: «{death_share}% смертей были от {tower_name}» — это доля смертей, и знаменатель `count` сделал бы фразу ложной. Там же записано ограничение, которое выбором не снимается: смерть от горения не приписывается никому, поэтому `Σ deathsByTower` — отнесённые смерти, а не все. Номер пункта сохранён: на него ссылаются карточки.

**33. день 4. ЗАКРЫТ D234.** Что возвращает `attribute`, когда группа не дошла и не утекла ни разу и вся телеметрия нулевая? У `GroupTelemetry` нет «пустого» кода: наивный argmax по массиву нулей вернёт `route = 0`, а тег 0 маршрутом не является — входы bloodstream имеют теги 1 и 2, и `leakByRoute[0]` не растёт никогда.

*Ответ:* D234 от 2026-09-17. Поля `tower` и `route` заполняются тогда и только тогда, когда в своём массиве есть положительный элемент, и условия проверяются НЕЗАВИСИМО. Замер переставил вопрос: на 576 записях элиты живого конвейера случай «обе нулевые» не встретился ни разу, а одиночный ноль — у половины записей, то есть настоящий вопрос был про независимость полей. Правило распространено на все argmax по телеметрии, включая `buildParams`; `route = 0` не выставляется никогда. Номер пункта сохранён: на него ссылаются карточки.

**34. день 4. ЗАКРЫТ D235.** Модуль или разность со знаком в правиле имени линии D115 («признак с максимальным нормированным отклонением центроида от дикого типа»)? У соседних правил — §8.15 и D125 — модуль, но `speed` может отклониться вниз на 285 ‰, и тогда медленная линия получит имя «Бегуны».

*Ответ:* D235 от 2026-09-17, и он ОПРОВЕРГ это умолчание. Берётся разность со знаком. Замер на 384 центроидах дал 54 расхождения между прочтениями, и все 54 — один дефект: модуль называет «Бегунами» линию медленнее дикого типа, вплоть до −285 ‰. Это больше половины всех выданных модулем имён «Бегуны», и держится оно по шесть поколений подряд, а не «раз в несколько поколений». Знак не теряет ни одного имени; плата — 27 лишних «Безликих» на 384, вся в поколениях 1–5. Номер пункта сохранён: на него ссылаются карточки.

**35. день 4. ЗАКРЫТ D233.** По какому правилу `routeTag` превращается в ориентир для `{route_name}` в `T_ROUTE`, и что показывается при теге 0? Соответствия нет ни в каноне, ни в схеме биома, ни в данных: `landmarks` поля `tag` не несут. Геометрически совпадение видно (1 ↔ north_channel, 2 ↔ south_channel, 3 ↔ center_chamber), но это вывод, а не правило; тег 0 — реальная корзина, в которую пишет `step.ts` при неразмеченной клетке входа.

*Ответ:* D233 от 2026-09-17 после замера. Ориентир маршрута — единственный ориентир ВИДА `route`, все клетки которого несут этот тег; соответствие выводится из геометрии, а не дублируется в данных, и проверяется при загрузке: `loadContent` падает, если для тега какого-нибудь входа биома такого ориентира нет или их больше одного. Запасного имени нет и ветки «не нашёлся» в коде нет. Оговорка про вид обязательна: замер показал, что `north_bridge` и `south_bridge` целиком лежат на теге 0, и правило без вида отдало бы тегу 0 перемычку. Теги 0 и 3 недостижимы: `leakByRoute` индексируется тегом клетки входа, а входов на `bloodstream` два — с тегами 1 и 2. Номер пункта сохранён: на него ссылаются карточки.

**36. день 4. ЗАКРЫТ D236.** Как показывается `{sec}` «в десятых», если арифметика ядра целочисленная? D127 пишет «`тики × 10 / 20`, затем `/10`», а §17.2 второе деление запрещает. Примеры §9.1 показывают и «0.7 с», и «0.75 с» — второе даже не десятые.

*Ответ:* D236 от 2026-09-17 после замера. Ядро отдаёт целые десятые, дробь печатает `t()`; счёт — одной функцией `secTenths(ticks, count) = roundHalfUp(trunc(ticks × 500 / count))`; знаменатель `20 × telemetry.count` и НИ РАЗУ не `× seeds` — запись D33 в этой части оказалась дефектом, который стирал плейсхолдер (25 значений из 27 печатались бы нулём). При ненулевом числителе `{sec} = max(1, …)`: карта, сказавшая «быстрее», не вправе назвать разницу нулевой. Номер пункта сохранён: на него ссылаются карточки.

**37. день 4. ЗАКРЫТ D237.** Что кладётся в `MutationCard.delta` у карты закрепления `T_CONSOLIDATE`? Шаблон плейсхолдера дельты не имеет — ген «закрепляется без изменения», — а поле типа обязательное, и в снапшот оно попадёт.

*Ответ:* D237 от 2026-09-17 после замера. Ноль — и это значение, а не заглушка. Отклонение от дикого типа туда класть нельзя: по замеру оно превышает потолок C12 «≤ 25 % диапазона» у 219 элит из 384, то есть запись в `delta` отменяла бы собственный инвариант канона. Дискриминатором карты закрепления служит `template`, и только он: у обычной карты нулевая дельта законна и встречается в 17,7 % записей журнала мутаций, потому что непрерывный ген не знает правила «минимум ±1». Попутно измерено, что `consolidation` в живом конвейере фазы 0 не вызывается ни разу. Номер пункта сохранён: на него ссылаются карточки.

**38. день 4. ЗАКРЫТ D238.** В каких единицах `{value_pct}` и `{delta_signed}`? Формулы `{value_pct}` нет нигде: в примере §9.1 он численно совпал с `{delta_signed}` только потому, что у дикого типа резист равен нулю. `MutationCard.delta` хранится «в единицах генома», то есть в промилле при `scale = 1000` и целым при `scale = 1`, а примеры §9.1 дают три разных перевода: «+20 п. п.», «+20%», «+8».

*Ответ:* D238 от 2026-09-17 после замера, и замер уточнил умолчание. Перевод — `pct(x) = roundHalfUp(x × 100)`; `{value_pct}` берётся от значения гена у потомка из `Genome`, а не из `Phenotype`. Главное, чего умолчание не видело: слово при числе определяется тем, ЧТО ген измеряет, а не его масштабом, и три шаблона — `T_SPEED`, `T_HP`, `T_RESIST_SIGNAL` — печатали «%» там, где верно «п. п.». Отвергнутая запись «процент от значения родителя» ошибается втрое по `hp` и переворачивает знак у `path_preference`, а на волнах 2–4 численно совпадает с верной — потому примеры §9.1 их и не различают. Номер пункта сохранён: на него ссылаются карточки.

**39. день 4. ЗАКРЫТ D239.** Как согласуется глагол в `T_GROUP` («{tower_name} переключалась {retargets} раз») и в `T_BEHAVIOR_MORE` («{behavior_name} усилилось»)? Одна строка шаблона не может обслужить и мужской род («макрофаг переключался»), и женский («тучная клетка переключалась»), а §14.6 запрещает конкатенацию. Падежи существительных лечатся отдельными ключами, род глагола — нет.

*Ответ:* D239 от 2026-09-17 после замера. Принято общее правило: подставляемое имя никогда не бывает подлежащим при согласуемом глаголе и число никогда не стоит перед согласуемым существительным; вместе с ним заведены ключи формы (`tower.<id>.gen`, `landmark.<id>.gen/.ins/.acc`, `gene.<id>.acc`, `damage.<type>.gen`). Замер переставил вопрос: дефект РОДА в фазе 0 недостижим — единственное женское имя, тучная клетка, в `T_GROUP` не подставляется никогда из-за `priority: "none"`, — а дефект ЧИСЛА реален сейчас, типичные значения `{retargets}` 1, 2, 6, 8, 9. Вторая половина умолчания («{behavior_name} — усиление») отвергнута: она убивает глагол и даёт канцелярит, которого нет ни в одной из остальных четырнадцати строк. Номер пункта сохранён: на него ссылаются карточки.

**40. день 4. ЗАКРЫТ D240.** Как линии и ориентиры называются по-английски? D146 требует EN-строки в тот же день, но говорит только про `card.T_*`; перевод клинических терминов («макрофаг» → macrophage) — работа исполнителя, а «Бегуны», «Кислотостойкие» и «вход в ядро» — придуманные ярлыки, и их английские версии придумать так же нельзя, как русские.

*Ответ:* D240 от 2026-09-17. Происхождение имени разделено надвое: ориентир — перевод (id в Title Case, без артикля), линия — сочинение от того же источника, что RU. Имена линий фазы 0: Runners, Tough, Phagoproof, Fireproof, Acidproof, Faceless; `gene.hp.name` в EN — «Toughness», чтобы имя линии не потеряло общий корень с именем гена. Названный риск — «Phagoproof» как самое учёное из шести; замена «Biteproof» готова и стоит одной строки. Номер пункта сохранён: на него ссылаются карточки.

**42. день 4.** Шаблон `T_CHOKE` в фазе 0 недостижим: состояние `waiting` не наступает ни разу, потому что `chokeAhead` требует у следующей клетки не больше двух проходимых соседей из восьми, а на `bloodstream` таких клеток ровно четыре — два входа и два тупиковых угла. У перемычек `north_bridge` и `south_bridge`, ради которых ген `choke_pause` и задуман, соседей четыре и больше. Нужно ли править геометрию биома, или ген и шаблон просто ждут фазы 1?

*Умолчание:* Ничего не править, а записать как известное ограничение фазы 0 и снять `T_CHOKE` со снапшотов дня 4. Замер: `chokeWaitTicksByLandmark` и `idleTicks` равны нулю во всех 1728 слотах полного конвейера И в направленном прогоне с `choke_pause` 0.5 / 1 / 3 с на волнах 2, 5 и 10. Цена бездействия видна и неприятна: `{choke_name}` — argmax по массиву нулей, то есть по D234 плейсхолдер не заполнится и шаблон не выберется; до D234 он дал бы ориентир с индексом 0, `north_channel`, у которого `kind = 'route'`, и карта прочиталась бы «ждут друг друга перед северным каналом 0 с». Правка геометрии `bloodstream` — это перекалибровка дня 3 (D211) и новые хэши, поэтому в фазе 0 она не окупается; решать до дня 8, когда биом всё равно трогают.

### Решения про инструмент

Решения про инструмент и раскладку кода — их можно принять самому. Названы здесь, чтобы никто не принял их за канон.

**4. скелет.** Где живут таблицы `size^-0.35` (14 значений) и `log2` (64 значения) — в `packages/core` или в `packages/content`?

*Умолчание:* Умолчание, с которого можно начать (оно же — то, что уже сделано, менять не надо): держать обе таблицы в `packages/core` как замороженные `readonly Int32Array` (`packages/core/src/math/int.ts`), вне `contentHash`. Обоснование, которое можно записать: (а) это чистая математика с фиксированными значениями, а не ручка настройки — §18.5 и её…

**5. день 1.** Кто и когда порождает таблицы `size^−0.35` (14 значений) и `log2` (64 значения) и в каком пакете они лежат — `packages/core` или `packages/content`?

*Умолчание:* Правило игры задано (значения `sizeMul`, индекс, `roundHalfUp` по D81); открыта только раскладка кода — её можно принять самому, одним решением.

**21. день 9.** Откуда isAnomaly берёт данные для трёх детекторов §8.15, невычислимых из объявленного WaveResult («существо в непроходимой клетке», «нет прогресса 600 тиков у ≥50 %», «переполнение Int32»), и как отличить порог 200 тиков (штраф ≥20 %, D108) от 600 тиков (аномалия ≥50 %), если GroupTelemetry содержит единственное поле stuck и зафиксирована ровно 26 полями (D216) (D113)?

*Умолчание:* Рабочее умолчание агента дня в целом верное, но его можно удешевить и записать точнее — переделки после дня 10 не будет. Минимальное умолчание (день 2, до появления фикстур): 1.

### Опровергнуты: ответ в документах есть

Агент дня не нашёл текст, который в документах есть. Карточки исправлены — ссылка проставлена.

**1. скелет.** Какая сигнатура `evaluate` каноническая: `evaluate(content, population, layout, wave, seeds: number[])` из GDD §8.17 или вариант с `budget: EvalBudget` из D93 и §17.5?

*Ответ:* Каноническая сигнатура — с `budget: EvalBudget`. Второго живого решения не было: D93 записан во всех четырёх журналах одинаково, §17.5 объявляет тип, тело псевдокода §8.17 написано под `budget`. Остававшиеся несинхронизированными подписи — блок сигнатур §8.17 и прозаический вызов в конвейере канона C6 — приведены к D93 проходом правок 2026-09-16.

**2. скелет.** Что записывает день 10 в поле `contentHash` реплея, если задача `contentHash` стоит в T-1.2 (фаза 1)?

*Ответ:* День 10 пишет в `contentHash` настоящее значение, а не заглушку. `contentHash` — не задача фазы 1, а свойство пакета контента, существующее с дня 1–2: он определён как FNV-1a по канонизированному JSON контента (ключи отсортированы, пробелов нет), считается один раз при загрузке контента и лежит полем в `ContentIndex`, который передаётся…

**12. день 4.** Нормируется ли {sec} в T_SPEED на число существ в группе, как это сделано в T_CHOKE?

*Ответ:* Да, нормируется — и не только на размер группы, но и на число сидов. Решение D33 задаёт формулу прямо: `{sec}` в `T_SPEED` и `T_RESIST_SIGNAL` = Δ`zoneTicksByTower` / (20 × count × seeds), где 20 — тиков в секунде, — множитель `seeds` здесь оказался дефектом записи D33, и D236 его убрал, а D245 заменил формулу целиком на разность подушевых времён; ниже — исходная редакция ответа: count — число существ в группе оценки (n = max(1, floor(B_eval / cost)), C6/§8.17), seeds = 4 (D7, телеметрия суммируется по…

**15. день 6.** Сколько волн в забеге прототипа: 15 (строка плана T-0.6 и GDD §19.2) или 20 (`run.waves` стартового `tuning.json`, §24.3 — так было до D195)? Автомат читает ключ, но значение в файле фазы 0 нужно знать до того, как написан тест «после последней волны — victory».

*Ответ:* Ответ в документах есть, и противоречия между 15 и 20 нет — это два разных случая, прямо разведённых одной фразой GDD. В прототипе фазы 0 забег — 15 волн; двадцать волн — полный забег с боссами на 5/10/15/20 (D8), которых в фазе 0 нет (D149). Расхождение с файлом закрыто D195 (2026-09-09): стартовый `tuning.json` несёт `run.waves` = 15 и `run.coreHp` = 667, а E1.2 возвращает 20 и 1000 тем же изменением, которым снимает заглушку `buildChampion`.

**24. день 11.** Есть ли в фазе 0 воспроизведение реплея в приложении, из которого снимается «материал из реплея» дня 11, — и если нет, снимается ли материал живым забегом по тому же сиду и журналу действий?

*Ответ:* Ответ в документах есть: воспроизведение реплея в приложении входит в фазу 0, день 10 — как минимум экрана `replay_viewer` (состояние `replay`). GDD §14.1 прямо ставит этому экрану фазу «0 (день 10) → 2 (E2.7)», а §12.7 — режиму «Реплеи (`replay`)» фазу «0 (день 10), 2 (E2.7)».

**41. день 4.** Откуда берётся точка, от которой считается ближайший ориентир `{landmark}`? В `GroupTelemetry` координат нет, а `deathHeat`/`leakHeat` в сигнатуру `explain` по D114 не входят — карточка T-0.4.1 называла это незаданным.

*Ответ (переписан после D242):* Точка задана прямым текстом и в трёх местах. Канон C3 — ориентир берётся ближайшим к башне, а саму башню называет шаблон: у `T_RESIST` это атрибутированная башня, у `T_SPEED` — argmax `zoneTicksByTower` (прежняя редакция C3 определяла собранную фразу `{zone_name}`, и D242 её отменил); готовые карты §9.1 — «от нейтрофила у северной перемычки» и «зону макрофага у северного канала»; и сама постановка H36 отчёта готовности, где сказано, что правило «ближайший ориентир к башне» задано, а не задана только метрика — на неё и отвечал D148. То есть точка — клетка атрибутированной башни, и она лежит в `Layout`, который D114 в сигнатуру как раз и добавил. Незаданным был не источник точки, а доступ к ней из сигнатуры `buildParams` карточки T-0.4.3 — и это дефект карточки, а не пробел правил: контракт T-0.4.3 теперь принимает `layout`.

## Сверка часов

| День | Задача плана | Подзадач | Часы разбиения | Часы плана | Расхождение |
|---:|---|---:|---:|---:|---:|
| 1 | T-0.1 | 10 | 10,0 | 6 | +4 |
| 2 | T-0.2 | 8 | 14,25 | 6 | +8,25 |
| 3 | T-0.3 | 9 | 12,75 | 8 | +4,75 |
| 4 | T-0.4 | 5 | 5,75 | 5 | +0,75 |
| 5 | T-0.5 | 8 | 12,25 | 8 | +4,25 |
| 6 | T-0.6 | 6 | 9,0 | 7 | +2 |
| 7 | T-0.7 | 4 | 4,0 | 4 | — |
| 8 | T-0.8 | 7 | 8,75 | 7 | +1,75 |
| 9 | T-0.9 | 4 | 6,0 | 6 | — |
| 10 | T-0.10 | 7 | 8,0 | 7 | +1 |
| 11 | T-0.11 | 7 | 6,75 | 6 | +0,75 |
| 12 | T-0.12 | 5 | 5,0 | 5 | — |
| 13 | T-0.13 | 4 | 5,0 | 5 | — |
| 14 | T-0.14 | 4 | 4,0 | 4 | — |
| **Итого** | | **88** | **111,5** | **84** | **+27,5** |
Разбиение не сошлось с планом: **111,5 часа против 84**, перевес 27,5 ч — треть фазы. Числа не подгонялись ни разу: одиннадцать агентов работали независимо, каждому был задан предел его дня и прямо запрещено сокращать оценки под цифру плана; ещё три прошли по стыкам и добавили то, чего не хватало. Одиннадцать дней из четырнадцати не уложились, и причина у них общая.

**План оплачивает функциональность и не оплачивает измерение.**

Почти каждый критерий приёмки фазы 0 — это число: «≥300 симуляций в секунду», «утечка растёт с ≤5 % до ≥30 % за 12 поколений», «волна воспроизводится кадр в кадр», «реплей совпадает по хэшу», «30 поколений за минуту». Чтобы такое число предъявить, нужен инструмент, которого в строке задачи нет. Четырнадцать задач разбиения — это инструмент и ничего кроме:

| Задача | ч | Что измеряет |
|---|---:|---|
| T-0.1.7 | 1 | детерминизм на 1 000 шагов — критерий дня 1 |
| T-0.1.8 | 1 | совпадение хэша в Node и WebKit |
| T-0.2.7 | 1,25 | `sim-cli bench` и эталонная волна — критерий дня 2 |
| T-0.2.8 | 1 | профиль горячего цикла до достижения порога |
| T-0.3.9 | 1,5 | первая половина критерия дня 3: штатные поколения плюс контрольная ветка |
| T-0.4.2 | 0,75 | фикстура входа `explain` для снапшотов |
| T-0.5.8 | 1 | сверка «кадр в кадр» в браузере |
| T-0.6.6 | 1,5 | счётчик кадров и полный забег в e2e |
| T-0.8.4 | 1,75 | headless-раннер забега и доход для ста прогонов бота |
| T-0.8.5 | 1 | бот-строитель `dense` |
| T-0.8.6 | 1 | сведение метрик ста прогонов |
| T-0.10.3 | 1 | запись золотого реплея |
| T-0.10.7 | 0,5 | замер «поколений в минуту» |
| T-0.11.5 | 0,5 | оснастка съёмки материала |
| **Итого** | **14,75** | |

Ещё **2,5 ч** — три задачи, которых не было ни у кого, пока три линзы не прошли по стыкам: `T-0.1.9` (округление и таблицы взамен запрещённых `Math.pow` и `Math.log`), `T-0.1.10` (`ContentIndex` и `loadContent` — от них зависят тринадцать карточек) и `T-0.11.7` (телеметрия забега и кнопка «Скачать данные»). Последняя — самая дорогая находка всего прогона: **по ней считаются обе решающие метрики вехи M0**, и в первой версии разбиения день 6 отправлял её в день 12, а день 12 только проверял её наличие. Замкнутая передача, при которой веха не закрывается.

Остаток перевеса — работа фазы 1, без которой критерий фазы 0 не берётся: доход волны по §11.2 (план держит его в T-1.4, но «100 прогонов бота» без дохода меряют стартовый капитал, а не настройку), `quantizeForVisual` и минимальные экраны отчёта.

**Что с этим делать — решать не разбиению.** Ходов три, и они не равноценны:

1. **Признать 109,5 ч фактическими.** Фаза 0 занимает не 14 дней по 6 ч, а около 18. Лимит фазы — 89,6 ч, то есть перевес не влезает и в него: M0 сдвигается примерно на неделю, и это давит на все последующие вехи.
2. **Оставить 84 ч и снять часть критериев.** Технически возможно, но убивает смысл фазы: она существует ради одного вопроса — замечают ли тестеры адаптацию, — и почти все её критерии измеримы только оснасткой.
3. **Вынести оснастку отдельным эпиком** и признать её работой, обслуживающей всю фазу, а не конкретный день. Тогда план перестаёт делать вид, что измерение бесплатно, а числа дней остаются честными.

**День 5 пересчитан после D249–D254.** Разбиение не сходилось с планом и до них: восемь карточек давали 9,75 ч против 8 ч. Решение D249 (React вместо ручного DOM) правило текст двух карточек по существу — плагин Vite, `jsx` в tsconfig, четыре новые зависимости, целое новое правило линтера с фикстурой в критерии — и не тронуло ни одной цифры; разведка перед днём (`docs/agents/phase0-day5-preflight.md`) назвала ещё и то, что карточки предполагали молча. Пересчёт поимённо: T-0.5.1 **+0,75** (запись проекта Vitest целиком и `jsdom`, третий проход `typecheck` со своим `tsconfig`, `CREDITS.md` и сабсеттинг трёх `woff2`, CSS четырёх слоёв оверлея сверх дословного блока §14.3, вторая чистая функция `fieldResolution`); T-0.5.2 **+0,25** (ветка палитры в `schema.test.ts` и свой тестовый файл — без них критерий зеленеет вхолостую); T-0.5.5 **+0,5** (правка ядра по D251: `finishWave`, `MS_PER_TICK` и сведение трёх приватных копий `TICKS_PER_SECOND`); T-0.5.7 **+0,75** (пространство `ui.*` в двух словарях с инвентарём и снапшотом по D252, проверка бюджета АТФ по D253, блок парсера `.tsx` и правило на `apps/game/**` с фикстурой и тестом); T-0.5.8 **+0,25** (`webServer` со сборкой, `tsconfig` под Node-сторону сверки, `eventsB64`). Вышло **12,25 ч против 8 ч плана, перевес 4,25 ч**. Числа не подгонялись: прибавка стоит только там, где прибавилась названная работа, и ни одна карточка не уменьшена.

**Дублирование дней 3 и 8 устранено.** Доход волны, бот `dense`, `runBots` и команда `sim-cli bots` были независимо запланированы обоими днями: критерий дня 3 требует «меняющегося бота `dense`», а задача бота стоит на дне 8 — отчёт готовности дней 1–3 отмечал это как дефект X4. Работа оставлена там, где для неё есть весь контракт, — на дне 8; версия дня 3 была заведомо выбрасываемой, потому что правила расстановку в обход `applyBuildAction`, которой до дня 5 не существует. Задача `T-0.3.8` удалена, день 3 потерял 1,5 ч. Следствие, которое нельзя замолчать: **вторая половина критерия приёмки дня 3 теперь снимается на дне 8**, и это требует одной строки правки в разделе 2 плана — по протоколу, начиная с канона.
