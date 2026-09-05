## 17. Техническая архитектура

### 17.1 Монорепо и границы пакетов

Зависимости идут только вниз — `content → core → sim-cli | apps/game`. `packages/core` не импортирует ничего, кроме собственных модулей (ни DOM, ни Pixi, ни Node API), поэтому один код исполняется в браузере, в Web Worker и в Node (Атлас, §1, P1; столп P-C). Инструменты: pnpm workspaces (⚠ допущение, D10), Vite, TypeScript strict, Vitest, ESLint/Prettier, PixiJS 8.

```
antigen/
├─ packages/
│  ├─ core/            # симуляция, эволюция, ГСЧ, хэш, реплеи — без DOM/рендера
│  │  ├─ src/{grid,flowfield,sim,genome,evolve,compose,explain,rng,hash,replay,worker-protocol}/
│  │  └─ test/
│  ├─ content/         # JSON-схемы и данные: towers, genes, biomes, vaccines, waves-fallback, tuning
│  │  ├─ schema/  └─ data/
│  └─ sim-cli/         # Node-раннер: batch, fuzz, bots, nightly, report
│     └─ src/{batch,fuzz,bots,metrics,report}/
├─ apps/
│  └─ game/            # Vite + PixiJS 8 + DOM-оверлей UI + Worker-обёртка ядра
│     ├─ src/{render,ui,worker,state,audio,i18n,storage}/
│     └─ public/
├─ docs/
└─ pnpm-workspace.yaml, tsconfig.base.json, .eslintrc, .prettierrc, vitest.workspace.ts
```

`packages/content`: JSON Schema + данные; при загрузке собирается `ContentIndex` (см. §8), `contentHash` = FNV-1a по канонизированному JSON (ключи отсортированы, без пробелов). Внешние id — с префиксом пространства: `tower:macrophage`, `gene:burrow`, `upgrade:complement.a1`, `damage:interferon`. `packages/sim-cli`: команды `bench`, `fuzz`, `bots`, `nightly`, `report`, `replay verify` (⚠ допущение — имя команды); забег на воркер `worker_threads` (см. §18).

Отклонения от Атласа: TypeScript + PixiJS 8 вместо C#/Unity — Атлас считает их эквивалентными (Атлас, §5, «Инструменты»); sfc32 вместо xorshift (Атлас, §4, карточка 01, п. 7) — те же свойства, проще в 32-битном JS; Vitest и Node-раннер вместо xUnit и .NET; Web Worker вместо «срезов по 4 мс» (Атлас, §5, слой 3) — срезы остаются fallback (17.7).

```mermaid
flowchart LR
  subgraph content["packages/content"]
    JSON["JSON и schema: towers, genes, biomes, vaccines, waves-fallback, tuning"]
  end
  subgraph core["packages/core — без зависимостей"]
    SIM["sim: grid, flowfield, startWave / stepWave"]
    EVO["evolve: evaluate, kmeans, select, explain, evolve, composeWave"]
    RNG["rng: потоки sfc32"]
    HASH["hash: FNV-1a"]
    REP["replay: журнал, миграции"]
  end
  subgraph cli["packages/sim-cli — Node"]
    BATCH["bench, fuzz, bots, nightly, report"]
  end
  subgraph game["apps/game — Vite"]
    WRK["Web Worker: evo и sim"]
    PIXI["PixiJS 8: поле, патогены, LOD"]
    DOM["DOM-UI: HUD, карты, отчёт, лаборатория"]
    STORE["state, storage, i18n"]
  end
  JSON -->|"ContentIndex, contentHash"| SIM
  SIM <--> EVO
  SIM --> RNG
  EVO --> RNG
  SIM --> HASH
  SIM --> BATCH
  SIM --> WRK
  WRK -->|"events, evolved — transfer"| PIXI
  WRK -->|"cards, waveSpec, stats"| DOM
  DOM -->|"actions"| STORE
  STORE -->|"stepWave, evolve"| WRK
  STORE -->|"ReplayFile"| REP
  BATCH -->|"reports → tuning.json через PR"| JSON
```

### 17.2 Правила детерминизма в JavaScript

- **Шаг 50 мс (20 Гц)**; потолок `waveCapTicks` 2400/3600 тиков по биому (см. §4). Представление интерполирует между тиками и никогда не пишет в состояние; скорость ×2/×3 — два/три тика на одно сообщение `stepWave`, сами тики не меняются.
- **Арифметика — целочисленный fixed-point Int32** (D4): 1 клетка = 1024 единиц; позиции, скорости (ед./тик), HP, урон, стоимости, приспособленность — целые, доли — промилле. Обоснование: float64 без трансцендентных функций тоже детерминирован (IEEE-754 `+ − × ÷ √` одинаковы во всех движках), но целые дают точный хэш типизированного массива без канонизации, отсутствие NaN и денормалов, одинаковое поведение V8/JSC/SpiderMonkey (Electron, Tauri, Safari, Capacitor) и прямую сериализацию в `Int32Array`. Промежуточные произведения — в `Number` (точны до 2⁵³), результат — `| 0` после проверки диапазона; деление — только `Math.trunc(a / b)`; умножение в хэшах — `Math.imul`.
- **Запрещены в ядре** `Math.sin/cos/tan/exp/pow/sqrt/log/random`, `Date`, `performance`, обход `Map`/`Set` без сортировки — ESLint `no-restricted-properties` и `no-restricted-globals` для `packages/core`, без `eslint-disable`. Замены: 8 табличных направлений (1024; диагонали 724); расстояния — сравнение квадратов (≤1.1·10⁹ < 2³¹ для 28×16 клеток по 1024); `isqrt` Ньютоном в целых, где корень нужен (слияние центроидов, см. §8); `size^−0.35` — таблица 14 значений в промилле; `log2` для энтропии — таблица 64 значений.
- **Стабильный порядок**: любая сортировка — с вторичным ключом `id` существа/башни или индексом слота генома (`Array.prototype.sort` стабилен с ES2019, ключ всё равно обязателен); обход существ — по возрастанию `id`.
- **Порядок внутри тика** (D28): переходы КА → движение по flow-field → башни (выбор цели → урон) → смерти и побочные эффекты (осколки, затем спора) → утечка → хэш.
- **Без аллокаций в тике**: состояние — Structure-of-Arrays в типизированных массивах, ёмкость выделяется в `startWave`; события — в `Int32Array`-журнал.

### 17.3 ГСЧ: sfc32 и деривация потоков

```ts
// packages/core/src/rng/sfc32.ts
export class Sfc32 implements Rng {
  readonly s = new Int32Array(4);                 // a, b, c, d — входит в снимок и хэш
  constructor(a: number, b: number, c: number, d: number) {
    this.s.set([a, b, c, d]);
    for (let i = 0; i < 12; i++) this.next();     // прогрев
  }
  next(): number {                                 // u32
    const s = this.s;
    const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
    s[3] = (s[3] + 1) | 0;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = (s[2] + (s[2] << 3)) | 0;
    s[2] = (((s[2] << 21) | (s[2] >>> 11)) + t) | 0;
    return t >>> 0;
  }
  int(n: number): number { if (n < 1) throw new RangeError('n >= 1'); return this.next() % n; } // смещение < n/2^32
  permille(): number { return this.next() % 1000; }
  chance(pPermille: number): boolean { return this.permille() < pPermille; }
}
/** Поток = sfc32(splitmix32(FNV-1a(master, name, ...idx))); splitmix32 — константы 0x9e3779b9, 0x21f0aaad, 0x735a2d97. */
export function stream(master: number, name: string, ...idx: number[]): Sfc32 {
  const sm = splitmix32(fnv1a32Words(Int32Array.of(master, ...idx), fnv1a32Str(name)));
  return new Sfc32(sm(), sm(), sm(), sm());
}
```

| Поток | Назначение | Сид |
|---|---|---|
| `rng.sim` | всё внутри симуляции волны: споры, порядок при равенстве | `hash(masterSeed, "sim", wave, generation, j)`; боевая волна: `generation = 0`, `j = 0`; оценка: `generation` ≥ 1, `j` = 0..3 |
| `rng.evo` | мутации, k-means++, иммигранты | `hash(masterSeed, "evo", generation)` |
| `rng.compose` | выборка состава волны, назначение входов | `hash(masterSeed, "compose", wave)` |
| `rng.present` | частицы, дрожание, мерцание — **никогда не влияет на состояние** | `Date.now()` допустим |
| `rng.daily` | получение `masterSeed` ежедневного забега из даты UTC (см. §12) | `FNV1a32("antigen-daily-" + YYYY-MM-DD)` |

Потоки независимы: вызовы `rng.present` в рендере или лишний сид в `evaluate` не сдвигают `rng.sim` боевой волны — иначе реплей ломался бы от смены LOD.

### 17.4 Хэш состояния FNV-1a

```ts
// packages/core/src/hash/fnv.ts
export const FNV_OFFSET = 0x811c9dc5, FNV_PRIME = 0x01000193, FNV_OFFSET_B = 0x9747b28c;
export function fnv1a32Str(s: string, h = FNV_OFFSET): number {       // байтовый, ASCII: rng.daily, contentHash
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), FNV_PRIME);
  return h >>> 0;
}
export function fnv1a32Words(a: Int32Array, h = FNV_OFFSET): number { // по 32-битным словам: не зависит от порядка байтов
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], FNV_PRIME);
  return h >>> 0;
}
export function hashState(s: SimState, basis = FNV_OFFSET): number {
  let h = fnv1a32Words(Int32Array.of(s.tick, s.coreHp, s.creatures.count), basis);
  for (const col of s.creatures.columns) h = fnv1a32Words(col.subarray(0, s.creatures.count), h);
  for (const col of s.towers.columns) h = fnv1a32Words(col, h);
  return fnv1a32Words(s.rng.s, fnv1a32Words(s.barrierHp, h));
}
```

«FNV-1a 64-lite» для реплеев и лидербордов — `hashState(s)` и `hashState(s, FNV_OFFSET_B)` (второй offset basis — ⚠ допущение), 16 hex. Хэш каждого тика (шаг 6 порядка D28) включается флагом `hashEveryTick` в тестах, `sim-cli` и верификации реплеев; в игре и `evaluate` — в конце волны и на чекпоинтах (⚠ допущение; состояние от флага не зависит).

### 17.5 Ключевые типы ядра

```ts
export type Genome = Int32Array;   // 22, порядок таблицы генов (см. §7)
export type Lvl = 0|1|2;
export interface Layout { biome: string; towers: TowerInstance[]; barriers: BarrierInstance[]; zones: ZoneInstance[]; }
export interface TowerInstance { id: number; type: string /* tower id */; x: number; y: number; a: Lvl; b: Lvl;
  priority: TargetPriority; hp: number /* 300, см. §6 */; disabledTicks: number /* 200 = 10 с после 0 HP от toxin */;
  invested: number /* АТФ для продажи 70% и перестановки 15% */; }
export interface BarrierInstance { id: number; x: number; y: number; hp: number /* 400 / 800 / 1600 по ветке A */; a: Lvl; b: Lvl; }
export interface ZoneInstance { id: string; x: number; y: number; wavesLeft: number; }   // зоны — после EA (D24), тип заведён заранее

export interface Creature {        // запись-представление для инспектора и событий; в ядре — SoA (ниже)
  id: number; groupIndex: number; genome: Genome; x: number; y: number /* мировые ед., 1024 = клетка */;
  hp: number; maxHp: number; speed: number; state: 'moving'|'waiting'|'dormant'|'underground';
  marked: boolean; champion: boolean; kind: 'normal'|'fragment'|'spore'; biomassCost: number; pathFraction: number; }
export interface SimState {
  tick: number; coreHp: number; rng: Sfc32; biome: BiomeData;
  genomes: Int32Array /* K уникальных геномов волны × 22 */; flow: Int32Array /* K × 2 поля × cells, направления 0..7 */;
  creatures: { count: number; columns: Int32Array[] };   // SoA; ёмкость = floor(B(w) / 4) × 4 (минимальная стоимость 4, до 3 осколков + спора;
                                                          // слоты умерших переиспользуются): 1400 → 2048 на в. 20, в бесконечном режиме растёт с B(w) (⚠ допущение).
                                                          // Колонки: id, groupIndex, x, y, hp, maxHp, speed, state, stateTicks, cell, lastSurfaceCell,
                                                          // markedTicks, burrowCd, regenAcc (промилле HP), pathFrac, flags
  towers: { columns: Int32Array[] };                      // radius², dps, hitTicks, target, cooldown, hp, priority
  barrierHp: Int32Array; spawnQueue: Int32Array; deathHeat: Int32Array; leakHeat: Int32Array;
  telemetry: GroupTelemetry[]; events: Int32Array; eventCount: number; }
export type WaveState = SimState;  // имя в сигнатурах §8

export interface WaveSpec { wave: number; biomassBudget: number;
  groups: { genome: Genome; count: number; spawnIndex: number; delayTicks: number }[];
  champion?: { genome: Genome; budget: number }; fallback: boolean; }
export interface WaveResult { hash: number; ticks: number; leakedBiomass: number; spawnedBiomass: number;
  coreDamage: number; killed: number; leaked: number; survived: number;
  deathHeat: Int32Array; leakHeat: Int32Array;
  telemetry: GroupTelemetry[]; total: GroupTelemetry; events: Int32Array; }

export interface ReplayFile { version: number; seed: number; contentHash: string; difficulty: string; biome: string;
  createdAt: string; mode: 'free'|'daily'|'challenge'|'custom'; lockedGenes: string[]; vaccineSlots: string[];
  actions: { t: number; w: number; type: 'build'|'sell'|'relocate'|'upgrade'|'priority'|'ready'|'vaccine'|'zone'|'biopsy';
             [k: string]: unknown }[];
  checkpoints: { w: number; hash: string; population: string }[]; score: number;
  snapshot?: { w: number; atp: number; rp: number; generation: number; cooldowns: Record<string, number> }; } // только у сохранения
```

### 17.6 Формат реплея и сохранения

```json
{ "version": 3, "seed": 305419896, "contentHash": "9f1c…", "difficulty": "outbreak", "biome": "bloodstream",
  "createdAt": "2026-09-04T10:00:00Z", "mode": "daily",
  "lockedGenes": ["gene:latency"], "vaccineSlots": ["vaccine:opsonin_serum", "vaccine:antitoxin"],
  "actions": [ { "t": 0, "w": 1, "type": "build", "tower": "tower:macrophage", "x": 5, "y": 2 },
               { "t": 0, "w": 1, "type": "ready" }, { "t": 412, "w": 3, "type": "vaccine", "id": "vaccine:antitoxin" } ],
  "checkpoints": [ { "w": 1, "hash": "a1b2c3d4e5f60718", "population": "<base64 Int32Array>" } ],
  "score": 12345 }
```

Реплей = сид + журнал решений (Атлас, §1, P7): `build`/`sell`/`relocate`/`upgrade` применяются к расстановке, действия внутри волны (`priority`, `vaccine`, `zone`) привязаны к тику `t` и подаются в `stepWave` на том же тике. `lockedGenes` (⚠ допущение) обязательны: пул мутаций зависит от открытых контрмер игрока (`requiresAny`, см. §7), иначе чужой профиль даст другую эволюцию. Сохранение = тот же файл + `snapshot` на границе `build` (экономика, кулдауны, rp; популяция — из чекпоинта); продолжение — прогон журнала до `w` и сверка хэша. Версионирование: `version` — целое; загрузка прогоняет цепочку `migrate_vN_to_vN+1`; файл более новой версии отклоняется; несовпадение `contentHash` — предупреждение «реплей от другой версии контента»: просмотр разрешён, очки в лидерборд не идут. `fixtures/replays` держит по файлу каждой версии.

### 17.7 Web Worker

Два экземпляра одного скрипта `apps/game/src/worker/core.worker.ts`: `evo` (эволюция, лаборатория) и `sim` (лок-степ боевой волны) — ⚠ допущение: при пропуске дедлайна эволюция досчитывает в фоне (см. §4), а следующую волну надо шагать без задержек; главный поток только рендерит.

Все числа стартовые, настраиваются симуляцией (см. §18)

| Сообщение | Направление | Поля | `transfer` |
|---|---|---|---|
| `init` | main → W | `content`, `contentHash` | — |
| `evolve` | main → evo | `layout`, `population`, `wave`, `budget`, `seeds`, `deadlineMs` | `population` |
| `progress` | evo → main | `done`, `total` — каждые 16 прогонов (⚠ допущение) | — |
| `evolved` | evo → main | `population`, `fitnessValues` (Int32Array 64: 0–15 элита, 16–63 = −1), `telemetry` (64 записей `GroupTelemetry` плоско), `cards`, `waveSpec`, `stats { simsPerSec, msPerRun, H, H_pheno }` | `population`, `fitnessValues`, `telemetry` |
| `startWave` | main → sim | `layout`, `waveSpec`, `seed` | — |
| `stepWave` | main → sim | `ticks` (1–3: ×1, ×2, ×3 после победы), `actions[]` | — |
| `events` | sim → main | `events`, 20 Гц | `events` |
| `simulate` | main → W | `layout`, `waveSpec`, `seed`, `actions[]` — реплеи, лаборатория | — |
| `waveResult` | W → main | `WaveResult` | `deathHeat`, `leakHeat`, `events` |
| `lab` | main → evo | `generations`, `layout` → поток `generation` | — |
| `abort` | main → W | — | — |
| `error` (⚠ допущение) | W → main | `code`, `message` → триггер fallback «сбой Worker» | — |

Буферы уходят через `postMessage(msg, [buffer])` без копий (популяция 64×22 Int32 = 5.6 КБ). Тайм-слайсинг внутри Worker не нужен: `evaluate` — генератор `function* evaluateIter()`, уступающий после каждого прогона; Worker выбирает его подряд, а **fallback без Worker** (R14) — срезами по 4 мс через `MessageChannel` в главном потоке (Атлас, §5, слой 3), приоритет — у `stepWave`. Деградация — по измеренному `msPerRun` (см. §8): `256 × msPerRun > 2500` → 2 сида (128 прогонов); `128 × msPerRun > 3000` → только λ = 48 с 2 сидами (96); `96 × msPerRun > 4000` или дедлайн 5 с пропущен дважды подряд → fallback-волны до конца забега; повторная попытка — со следующего забега при `96 × msPerRun ≤ 2000`.

### 17.8 Бюджеты производительности

Все числа стартовые, настраиваются симуляцией (см. §18)

| Метрика | Цель | Где измеряется |
|---|---|---|
| Симуляций волны 30×60 с в секунду, один поток | ≥300 на M2 (Атлас, §6, день 2) | `sim-cli bench`; CI — порог мс/прогон с допуском |
| Поколение (256 прогонов) | ≤3 с в Worker, цель 1 с на M2; дедлайн 5 с | `stats.msPerRun` |
| Кадр | 60 FPS при 500 спрайтах на интегрированной графике; ≤4 мс на 500 существ LOD2 + 40 башен + эффекты | Pixi ticker; `ParticleContainer`, один `GraphicsContext` на класс фенотипа (см. §16) |
| Веб-сборка | ≤8 МБ gzip без аудио, ≤20 МБ с аудио (⚠ допущение, D21); первый кадр ≤3 с на 4G | `size-limit` в CI |
| Electron-пакет | ≤250 МБ | сборка E3.6 |

Следствие первой строки: 300 × 1200 = 360 000 тиков/с → ≈2.8 мкс на тик из 30 существ, ≈90 нс на существо-тик. Отсюда SoA, flow-field «запекается» на старт волны (см. §5), периодический урон — раз в 10 тиков (см. §6), utility-выбор цели — раз в 5 тиков (см. §7; башня, потерявшая цель из-за зарывания, перевыбирает на том же тике), никаких объектов и замыканий в горячем цикле.

### 17.9 Тестирование

Все числа стартовые, настраиваются симуляцией (см. §18)

| Класс | Что проверяется | Фаза |
|---|---|---|
| Детерминизм | два прогона одного сида — один хэш на 1000 и 2400 тиков; смена сида меняет хэш; Node (V8) и WebKit (Playwright, ⚠ допущение) дают одинаковый `hash64lite` — ответ на R11 | 0 (день 1) |
| Фаззинг | 50 тыс. случайных расстановок × геномов на `worker_threads`; аномалии = 0; обязательный кейс «двойная стена + норный штамм + комплемент»: осколки и споры не появляются внутри `barrier`, всплытие только в проходимой клетке | 0 (день 9), 2 (E2.2) |
| Регрессия реплеев | `fixtures/replays`: хэши чекпоинтов совпадают; миграции всех версий | 1 (E1.1), 4 (E4.3) |
| Свойства эволюции | против статичной обороны утечка растёт с ≤5% до ≥40% за 12 поколений (день 3 фазы 0 принимает ≥30%); против бота `dense`: `carrier` ≤15% к 12-му поколению, `outbreak` ≤30%; `latency`/`choke_pause` без смены расстановки не дают `gain > 0`; геном из карты всегда есть в `WaveSpec.groups` | 0 (день 3), 2 (E2.11) |
| Геном и контент | нормализация (см. §7): мутация меняет только мутировавшие гены; `requiresAny`: у каждого разморожённого гена есть контрмера при любом профиле; JSON против схем; ключи и плейсхолдеры `ru`/`en` совпадают | 1–2 |
| Снапшоты и перф | формулировки карт `T_*`; `bench` в CI; `size-limit` | 0 (день 4), 2 |

### 17.10 Телеметрия

Только opt-in (переключатель «Настройки → Данные» с полным списком полей; Атлас, §3), без PII: `sessionId` (случайный), `version`, `contentHash`, `seed`, `difficulty`, `biome`, `wavesReached`, `leakPerWave[]`, `generationReached`, `H_perWave[]`, `actionsByType{}`, `cardsShown[gene]`, `cardsAnswered[gene]` (контрмера куплена в течение 2 волн), `fallbackTriggered`, `simsPerSec`, `platform { ua, cores, worker }`. Доставка: фаза 0 — экспорт JSON файлом из настроек (плейтест дня 12); фаза 4 — простой endpoint `POST /t` (⚠ допущение — путь) тем же JSON без cookies (Q6); сервер ничего не считает — данные читает `sim-cli report` (см. §18).

### 17.11 Обёртки: Steam и мобильные

Все числа стартовые, настраиваются симуляцией (см. §18)

| Критерий | Electron | Tauri |
|---|---|---|
| Размер | 150–250 МБ | 10–30 МБ |
| Steamworks | `steamworks.js` (зрелый N-API) | `steamworks-rs` + свои команды (больше работы) |
| Автообновление | не нужно — обновляет Steam | не нужно — обновляет Steam |
| Безопасность | шире поверхность, но игра офлайн | лучше изоляция |
| Сборка Mac/Win/Linux | electron-builder, предсказуемо | системные webview: WebKitGTK на Linux/Steam Deck слаб для WebGL |
| Движок JS | один (V8) на всех платформах → один хэш | JSC/V8/WebKitGTK — отличия сглаживает только целочисленное ядро |
| Выбор | **по умолчанию** (⚠ допущение, D3, открытый вопрос Q2) | альтернатива, если размер критичен |

**Steam (Electron, фаза 3, E3.6).** Меняется: оболочка (окно, полноэкранный режим, оверлей), достижения и Steam Cloud через `steamworks.js`, хранилище — адаптер `StorageAdapter { get, put, list, exportFile }` с файловой реализацией в `userData` вместо IndexedDB (⚠ допущение: файлы синхронизирует Steam Cloud). Не меняется: ядро, контент, Worker-протокол, DOM-UI, реплеи — реплей из браузера даёт в Steam-сборке тот же хэш.

**Мобильные (Capacitor, после раннего доступа, D24).** Меняется: ввод (тач-схема и шторка, см. §14), хранилище (`Filesystem` через тот же `StorageAdapter`). Не меняется: ядро, контент, реплеи (побитово совместимы благодаря целочисленной арифметике); Web Worker в WKWebView и Android WebView доступен без ограничений.

### 17.12 Фичи раздела: столпы и фазы

| Фича | Столп | Фаза |
|---|---|---|
| Ядро без зависимостей, fixed-point, sfc32, FNV-1a, порядок тика | P-C (один сид — один хэш), P-A (миллионы прогонов) | 0, дни 1–2 |
| Реплей и сид дня → миграции, `contentHash` → сохранения, `replay_viewer` | P-C | 0 (день 10) → 1 (E1.1) → 2 (E2.7) |
| Web Worker, генератор-срезы, деградация | P-A (эволюция успевает между волнами) | 0 (день 6) → 1 (E1.10) |
| `sim-cli`: bench, fuzz, bots, nightly, report | P-A, P-C | 0 (дни 2, 8, 9) → 2 (E2.9) |
| LOD и `ParticleContainer` при 500 спрайтах | P-D | 1 (E1.6) → 2 (E2.10) |
| Телеметрия opt-in | P-C | 0 (день 12) → 4 (E4.1) |
| Electron + `steamworks.js`; Capacitor | платформа, без столпа | 3 (E3.6); после EA |
