## 8. Эволюция — центральная система

### 8.1 Почему эволюция с симуляцией, а не авторские волны и таблицы контрмер

Служит столпам P-A («враг — производная от игрока») и P-C («честность»); ядро системы — фаза 0, день 3 (см. §19).

Авторская таблица волн одинакова для всех игроков. Таблица контрмер в духе MGSV («игрок делает X — враг получает Y») работает, пока список X короток: MGSV покрывает около десятка тактик (Атлас, §2, таблица E; §4, карточка 01, п. 4). Пространство «Антигена» — **расстановка × типы урона × пути × тайминги** (Атлас, §4, карточка 01, п. 4): даже в `bloodstream` 156 строимых клеток, 12 башен × 2 ветки × 2 уровня × 8 приоритетов, два канала с перемычками и порядок покупок по 20 волнам. Таблица по «доминирующему типу урона» выдала бы всем владельцам нейтрофила одну стойкость к огню и не заметила бы, что нейтрофил стоит у северной перемычки, а южная открыта.

Эволюция заменяет таблицу измерением: 256 детерминированных прогонов против *именно этой* расстановки, в бой идёт то, что реально её пробивает. Это даёт: (1) ответ на любую расстановку, включая неожиданные для автора — приманить башни, разделиться перед узким местом, идти за «щитом» (Атлас, §4, карточка 01, п. 4); (2) причину из той же телеметрии, что и приспособленность, — «62% смертей линии были от нейтрофила у северной перемычки»; (3) проверяемую честность: смените расстановку в лаборатории при том же сиде — состав волны изменится предсказуемо (тест P-A, см. §2). Цена — детерминизм, бюджет вычислений, защита от вырождения и эксплойтов (§8.10–8.16). В системе нет моделей, весов, обучения и облака (анти-цель 1; Атлас, §1, P8); для игрока штамм «эволюционирует», слово «ИИ» в текстах не используется (Атлас, §3). Авторские волны — только запасной режим (см. §8.16).

### 8.2 Конвейер поколения между волнами

Столп P-C (порядок шагов детерминирован и виден в лаборатории); фаза 0, день 6 (см. §19). Порядок фиксирован — от него зависят сигнатуры §8.17: (1) `evaluate`; (2) `kmeans`; (3) `select`; (4) `explain`; (5) `evolve`; (6) `composeWave`. В игре — одно поколение на волну, в лаборатории — до 3 или без ограничений (см. §12). Всё считается в Web Worker с момента входа в `report` (флаг `evolving`, см. §4); второго `evaluate` в поколении нет — приспособленность потомков появляется в `report` следующей волны.

```mermaid
flowchart TD
  A["Конец волны w: WaveResult, вход в report"] --> B["evaluate: 64 генома × 4 сида = 256 прогонов против текущей расстановки"]
  B --> C["kmeans: k ниш по 17 признакам фенотипа, стабильные id"]
  C --> M{"H кластеров ниже порога два поколения подряд?"}
  M -- "да" --> S["мягкие меры для select и evolve: жёсткие квоты, +1 ген у малой ниши, 4 иммигранта"]
  M -- "нет" --> D["select: μ = 16 по квотам ниш, perNiche = floor(16 / k)"]
  S --> D
  D --> E["explain: прирост по генам → 3 карты мутаций"]
  E --> F["evolve: элита в слоты 0–15, 48 потомков, нормализация мутации"]
  F --> G["composeWave: обещания карт, доли ниш, бюджет B(w+1)"]
  G --> H["evolved → build w+1: карты показаны, таймер стартует"]
  B -. "аномалия ×3 / дедлайн 5 с ×2 / вырождение / сбой Worker" .-> X["fallback: waves-fallback.json + mutationPool"]
  X --> H
```

### 8.3 Представление генома и популяции

Столп P-C (всё видно в лаборатории и коде линии); фаза 0, день 3.

`Genome = Int32Array(22)`, порядок индексов — порядок таблицы генов §7; непрерывные гены — в промилле, целочисленные (`group_size`, `armor_shell`, `split_on_death`) — как есть. Дикий тип — значения «по умолчанию»: HP 40, скорость 1.2 кл/с (61 ед./тик), стоимость 10; стоимость существа `cost = max(4, round(10 + Σ cost_i))`. Популяция — 64 генома плоским массивом плюс журнал происхождения, без которого невозможны атрибуция и карты:

```ts
export interface Population {
  genomes: Int32Array;      // 64 × 22
  size: number;             // 64
  eliteCount: number;       // 16: слоты 0–15 — элита прошлого отбора, 16–63 — потомки
  generation: number;
  niches: Uint8Array;       // 64, стабильные id ниш
  parentIndex: Int16Array;  // 64, −1 = иммигрант/дикий тип, иначе слот 0–15
  mutatedGenes: Int8Array;  // 64 × 3, индексы мутировавших генов, −1 = нет
}
export interface MutationBudget { genes: number /* 1–3 */; amplitude: number /* 0..1 */; nicheCount: number;
  lockedGenes: Uint8Array /* 22, 1 = заморожен */; crossover?: boolean; }
```

Нормализация генома (правила 1–11, см. §7) применяется в двух формах: *нормализация мутации* после оператора трогает только мутировавшие гены (`delta` масштабируется к нулю, начиная с большего |delta|, пока не выполнены «Σ стойкостей ≤ 1.6», «hp × size ≤ 6.0», «стоимость ≤ floor(B_eval/2)» и потолок адаптации; если нарушение остаётся при `delta = 0` — потомок = родитель); *полная нормализация* — при импорте кода линии, инициализации и пересеве. Следствие: потомок отличается от родителя не более чем `budget.genes` генами — на этом стоят атрибуция и телеграфирование (D13).

### 8.4 Инициализация и первая волна

16 экземпляров дикого типа (слоты 0–15, `parentIndex = −1`) + 48 потомков (слоты 16–63), полученных из дикого типа **штатным оператором мутации** (`k = 1 + rng.evo.int(budget.genes)`, амплитуда `budget.amplitude`, только незамороженные гены, `parentIndex = j mod 16`), затем нормализация мутации. Потомки оцениваются уже в `report` волны 1, лучшие входят в элиту и дают атрибутируемые карты для волны 2 с дельтой до 25% диапазона — обещание первых пяти минут (см. §4, 1:45); «шумовая» инициализация дала бы на волне 2 только `T_CONSOLIDATE`. **Волна 1:** `composeWave` игнорирует популяцию и выдаёт `B(1) = 127` биомассы дикого типа группами по 2; «Поколение 1 → 2» — после первого `evaluate`. Иммигранты (мягкие меры, пересев) генерируются тем же оператором от дикого типа, не шумом.

### 8.5 Функция приспособленности

Столп P-A: измеряется только то, что существо сделало против обороны, — ни смерти, ни деньги игрока в формулу не входят (Атлас, §1, P4). Фаза 0, день 3; веса — день 8 и E4.2.

Целое в [0, 10000] («промилле × 10»); все числа стартовые, настраиваются симуляцией (см. §18):

```
fitness = clamp(4500·coreDamage_n + 2500·progress_n + 1500·lifetime_n + 1500·absorbed_n − penalty, 0, 10000)
coreDamage_n = min(1, damageToCore / (count × leakDamage(genome)))   // leakDamage = biomassCost (см. §5)
progress_n   = mean(maxPathFraction_i)                                 // доля пути до ядра, 0..1
lifetime_n   = mean(min(activeTicks_i, T_norm) / T_norm)              // activeTicks — тики в moving/underground
                                                                       // T_norm = waveCapTicks(biome)/2 = 1200 (bloodstream, mucosa) / 1800 (lymph_node)
absorbed_n   = min(1, damageTaken / (count × HP(genome) × 2))
penalty      = 3000 при «застрял» (нет прогресса 200 тиков у ≥20% существ)
             + 3000 при «выжившие на потолке» (живых на потолке времени > 50% И progress_n < 0.5)
             + 10000 при аномалии детектора вырожденных стратегий
```

Смысл весов: утечка — главное; `progress_n` даёт градиент поколениям, которые ещё гибнут у первой башни; `lifetime_n` поощряет «время под огнём без смерти» (оболочка, живучесть, зарывание); `absorbed_n` — поглощение урона (приманки, щиты). `count = n` исходной группы; осколки и споры не входят в средние по `i`, но их `damageToCore` и `damageTaken` суммируются в числители. `penalty` хранится отдельно (`Fitness.penalty`); сумма слагаемых **до** штрафа > 10000 — аномалия «переполнение». `activeTicks` исключает `dormant` и `waiting`: иначе `latency` 5 с давала бы +125 приспособленности за 1 биомассу без риска (простой пишется в `idleTicks`). `T_norm` = половина потолка волны: в `lymph_node` при норме 1200 любой переживший первый коридор получал бы 1.0. «Застрял» и «выжившие на потолке» — штрафы, а не аномалии: медленный танковый штамм в `lymph_node` — честная стратегия.

### 8.6 Оценка через симуляцию

Столп P-C: оценка идёт против той же расстановки тем же ядром, что и бой. Фаза 0, дни 2–3.

Геном оценивается однородной группой `n = max(1, floor(B_eval / cost))`, `B_eval = max(60, floor(B(w+1)/4))`, где `w+1` — **следующая** волна: потомство оценивается против бюджета той волны, куда пойдёт; минимум 60 действует только при w ≤ 3 (B(4) = 232 → 58 → 60; с B(5) = 275 → 68 работает формула; D30) и даёт ≥6 диких существ — оценка по 1–3 существам слишком шумная. Спавн по `group_size`, вход по `path_preference`, `seeds = 4`, `fitness = mean по сидам` (целочисленное), телеметрия суммируется. Итого **256 прогонов на поколение**; на волне 20 группа ≈ 15–20 существ. Сиды: `seed = hash(masterSeed, "sim", wave, generation, j)`, `j = 0..3`; боевая волна — `generation = 0`, `j = 0`. Родители переоцениваются вместе с потомками — расстановка могла измениться. Четырёх сидов достаточно: при фиксированной расстановке `rng.sim` влияет только на споры, порядок при равенстве и назначение входов групп оценки по `path_preference` (⚠ допущение: в `evaluate` поток `rng.compose` не используется, входы берутся из `rng.sim` прогона); при деградации — 2 (см. §8.12).

Исключение — `decoy` (правило 11, §7): геном с `decoy > 0` прогоняется **смешанной группой** — `n_decoy = max(1, floor(n·0.4))` приманок + `n − n_decoy` копий «эталона сопровождения» (лучший по прошлой приспособленности геном той же ниши с `decoy = 0`), `count = n`. Иначе однородная группа приманок ничего не «оттягивает», `gain(decoy) = 0` при стоимости `6·v`, и ген выбраковывается — нарушение теста P-A. Во всём остальном геном оценивается как есть: приспособленность и карта совпадают с тем, что выйдет на поле.

### 8.7 Отбор μ+λ и квоты ниш

Столп P-A (отбор — единственный источник «памяти» штамма об обороне); фаза 0, день 3.

**μ = 16, λ = 48** (⚠ допущение, D5): 64 — популяция по Атласу (§5); 1:3 даёт достаточное давление (три потомка на родителя) при 16 элитах с гарантированными местами для каждой ниши. `perNiche = floor(μ / nicheCount)` = 5 / 4 / 3 лучших из каждой ниши при k = 3 / 4 / 5 (гарантировано 15 / 16 / 15 мест); остаток `μ − perNiche·k` = 1 / 0 / 1 и недобор ниш добираются лучшими глобально среди невыбранных (вне мягких мер — при них иммигрантами, см. §8.10). Элиты копируются в слоты 0–15 с переупорядоченной приспособленностью, потомки — в 16–63 с `fitness.value = −1`.

### 8.8 Операторы мутации, бюджет и отказ от кроссовера

`MutationBudget { genes: 2, amplitude: 0.25, nicheCount: 4, lockedGenes }` — это и есть ползунок сложности: 1 / 15% / 3 ниши на «Носителе», 2 / 25% / 4 на «Вспышке», 3 / 35% / 5 на «Пандемии» (см. §12; Атлас, §5). Столп P-C: сложность — «тело, а не мозг», без множителей HP. Фаза 0, день 3; ползунок — день 8.

Оператор для каждого потомка: (1) `k = 1 + rng.evo.int(budget.genes)` (`mutagen_block` даёт `max(1, genes − 1)`); (2) индексы без повторов, равномерно по 22 генам, кроме замороженных (`lockedGenes` = гены, не открытые в фазе контента, запертые биомом — `path_preference` в `lymph_node` — или без доступной контрмеры по `requiresAny`, см. §7); (3) `delta_i = U(−1, 1) × amplitude × range_i × clamp(mutability_parent, 0.5, 2.0)`, но `|delta_i| ≤ amplitude × range_i × 1.0` — изменчивость ускоряет внутри бюджета, не сверх него; для стойкостей это +0.20 за поколение на «Вспышке», +0.12 на «Носителе», +0.28 на «Пандемии»; (4) целочисленные гены: округление, минимум ±1; (5) нормализация мутации; индексы — в `mutatedGenes`, родитель — в `parentIndex`. Поэтому на карте не бывает дельты больше 25% диапазона (35% на «Пандемии») — правило примеров §9 и снапшот-тестов §17.

**Кроссовера в игре нет** (D13): (1) бюджет «≤ `budget.genes` генов от одного родителя» — основа атрибуции, потомок с двумя родителями рвёт связь «родитель → карта»; (2) при 22 генах и мутации с бюджетом пространство исследуется достаточно; (3) один родитель = одна линия в кодексе. В лаборатории — флаг `crossover: true` (фаза 2, E2.6).

### 8.9 Ниши: k-means по фенотипу

Столпы P-A и P-B: ниши — это «линии» на картах и в индикаторе разнообразия. Фаза 0, день 3.

**Решение: k-means, `k = budget.nicheCount`** (Атлас, §5 — 4 кластера). 17 признаков, нормированных в [0, 1]: `speed`, `hp·size/6`, три стойкости, `armor_shell/30`, `regen/4`, `resist_signal`, `tower_fear`, `decoy`, `swarm`, `burrow`, `split/3`, `camouflage`, `spores`, `toxin`, `latency/5`. Не входят `group_size`, `path_preference`, `choke_pause`, `mutability` — они не «тело». Реализация: k-means++ от `rng.evo`, 8 итераций, расстояние — сумма квадратов в целых (×1000), при равенстве — меньший индекс; пустой кластер получает самую дальнюю от своего центроида точку. **Стабильные id ниш:** кластеры сопоставляются с прошлым поколением жадно по минимальному расстоянию центроидов, id наследуется; несопоставленный кластер получает свободный id и статус «новая линия» — это нужно `T_CONSOLIDATE`, досье и правилу «не более одной карты на нишу». Имена линий («Бегуны», «Панцирные», «Норные») привязаны к стабильному id (см. §9).

**Почему не fitness sharing.** Sharing требует ядра расстояния и σ и даёт гладкое давление, но не даёт дискретных «видов», нужных сразу трём потребителям: квотам состава волны, индикатору разнообразия и картам («северная линия научилась…»). Кластеры дают всё три при ~40 строках кода; при k ≤ 5 и N = 64 стоимость — микросекунды на фоне 256 симуляций.

### 8.10 Давление на разнообразие и детектор вырождения

Столп P-A (схлопнувшийся штамм сводит игру к одной контрмере); риск R2. Фаза 0, день 8 (мягкие меры); фаза 1, E1.10 (детектор как триггер fallback).

**Кластерная энтропия** `H = −Σ_c p_c·log2 p_c` (промилле битов, таблица log2 по 64 значениям; максимум `log2(k)`). Порог `entropyThreshold = round(600 · log2(k))` ‰ = 951 / 1200 / 1393 при k = 3 / 4 / 5. Мягкие меры включаются при `H < порога` два поколения подряд и выключаются только при `H ≥ 1.15 × порога` (1380 при k = 4) — гистерезис против «дёргания»: (а) квоты жёсткие — недобор ниши добирается иммигрантами, отнесёнными к этой нише; (б) потомки самой малой ниши мутируют по `k = min(3, budget.genes + 1)` генам при том же потолке амплитуды; (в) 4 «иммигранта» (дикий тип + штатная мутация) заменяют 4 худших **среди 16 элит** — по возрастанию приспособленности, при равенстве по индексу слота (D27); иммигрант получает `parentIndex = −1`, `fitness.value = −1` и до первой оценки в состав волны не попадает.

**Детектор вырождения популяции** считается иначе (D18): не по кластерной `H` (k-means делит даже вырожденную популяцию на k кластеров) и не по средней энтропии признаков (у стартовой популяции 13 поведенческих признаков равны 0 у всех 64 — средняя ≈ 60 ‰ при любом здоровье), а по **распределению по квантованным фенотипам** (Атлас, §4, карточка 01, п. 18): ключ «17 признаков × 8 корзин», `H_pheno = −Σ_key p_key·log2 p_key` (максимум `log2(64) = 6` бит = 6000 ‰). Вырождение = `H_pheno < 1500 ‰` **или** средняя попарная дистанция центроидов `isqrt(Σ_f (c_a − c_b)²) / isqrt(17) < 150 ‰` — **K = 4** поколения подряд → fallback. Детектор активен с поколения ≥ 6 и после пересева вооружается через 6 поколений (иначе fallback на волне 5 в каждом забеге); тревога снимается при `H_pheno ≥ 1800 ‰` (гистерезис 1.2). Кластерная `H` — только для индикатора (см. §9) и мягких мер. Цели ночных прогонов: `H ≥ 0.6·log2(k)` в ≥90% забегов, `H_pheno ≥ 1500 ‰` в ≥90% волн с поколения 6 (см. §18).

### 8.11 Формирование состава волны

Столп P-B: карта — обещание, волна его выполняет. Фаза 0, день 6; чемпион — фаза 1, E1.2.

Все числа стартовые, настраиваются симуляцией (см. §18).

| k | Доли ниш по рангу средней приспособленности (`nicheShares[k]`, % бюджета) |
|---|---|
| 3 | 45 / 33 / 22 |
| 4 | 40 / 25 / 20 / 15 |
| 5 | 35 / 25 / 18 / 12 / 10 |

Порядок: (1) **сначала** для каждого генома из `cards` (кроме `T_CONSOLIDATE` / `T_CHAMPION`) берётся одна группа за счёт доли его ниши — карта никогда не обещает мутацию, которой нет в волне; (2) внутри ниши — взвешенная по приспособленности выборка (`rng.compose`) только из μ-элиты (слоты `0 … eliteCount−1`); группа = `group_size` существ стоимостью `cost × group_size`; если она больше остатка доли, группа урезается до `max(1, floor(остаток / cost))`, а не пропускается (иначе элита стоимостью 25–30 с `group_size` 6–8 никогда не попадала бы в долю 15%); при `остаток < cost` — следующая ниша; (3) жадно до `budget − minCost`, остаток — дикому типу; (4) «доля геномов с `decoy > 0` ≤ 40%» применяется **до** выборки. Спавн: входы по `path_preference` (`rng.compose`; 2 входа — `P(A) = (1−v)/2`, `P(B) = (1+v)/2`); интервал между группами на одном входе `spawnIntervalTicks = clamp(600 / groupsOnEntrance, 10, 30)` — все группы входа стартуют за ≤30 с. На босс-волнах добавляется чемпион с бюджетом `B_champ = floor(0.5·B(w))` (см. §12). Инвариант с тестом (см. §17): геном из карты всегда присутствует в `WaveSpec.groups`.

### 8.12 Бюджет вычислений, Web Worker и деградация

Столп P-C (если считать не успевает — честная «стабилизация», а не тишина); риск R6. Фаза 0, день 6; деградация — фаза 1, E1.10.

256 прогонов при ≥300 сим/с на M2 (эталон: 30 существ × 60 с = 1200 тиков; Атлас, §6, день 2) — 0.85 с. Но `evaluate` гоняет волну до опустошения или до `waveCapTicks` (2400 тиков в `bloodstream`/`mucosa`, 3600 в `lymph_node`), поэтому прогон с выжившими на потолке в `lymph_node` втрое длиннее: 256 таких ≈ 2.6 с — ещё в цели ≤3 с (Атлас, §4, карточка 01: 200–400 симуляций — 2–6 с). Дедлайн — **5 с от входа в `report`**; до `evolved` (или до дедлайна) кнопка «Пропустить отчёт» неактивна, индикатор «Штамм готовится…» (см. §4). Всё в Web Worker (`init → evolve → progress → evolved`, буферы через `transfer`, см. §17); без Worker — главный поток срезами по 4 мс (Атлас, §5, слой 3). Деградация — по **измеренному времени на прогон фактической длины**, не по сим/с эталона: `msPerRun = wallMs / runs`, обновляется каждым поколением.

Все числа стартовые, настраиваются симуляцией (см. §18).

| Ступень | Условие | Что считаем | Прогонов |
|---|---|---|---|
| полная | `256 × msPerRun ≤ 2500` | 64 генома × 4 сида | 256 |
| половина сидов | `256 × msPerRun > 2500` | 64 генома × 2 сида | 128 |
| только потомки | `128 × msPerRun > 3000` | λ = 48 × 2 сида; родители сохраняют прошлую оценку, если расстановка не менялась | 96 |
| fallback по производительности | `96 × msPerRun > 4000` или дедлайн пропущен дважды подряд | авторские волны до конца забега; повтор попытки — если первое поколение следующего забега даёт `96 × msPerRun ≤ 2000` | 0 |

Эквивалент в сим/с: 120 / 60 / 25, умноженные на `waveCapTicks / 1200`. Один пропущенный дедлайн: ближайшая волна получает fallback-состав (`WaveSpec.fallback = true`, карты из `mutationPool`), эволюция досчитывает в фоне, результат применяется к следующему поколению.

### 8.13 Детерминизм: потоки ГСЧ

Столп P-C; фаза 0, день 1.

| Поток | Назначение | Сид |
|---|---|---|
| `rng.sim` | всё внутри симуляции волны: споры, порядок при равенстве | `hash(masterSeed, "sim", wave, generation, j)`; боевая волна: `generation = 0`, `j = 0`; оценка: `generation ≥ 1`, `j = 0..3` |
| `rng.evo` | мутации, k-means++, иммигранты | `hash(masterSeed, "evo", generation)` |
| `rng.compose` | выборка состава волны, назначение входов | `hash(masterSeed, "compose", wave)` |
| `rng.present` | частицы, дрожание, мерцание — **никогда не влияет на состояние** | `Date.now()` допустим |
| `rng.daily` | `masterSeed` ежедневного забега из даты UTC | `FNV1a32("antigen-daily-" + YYYY-MM-DD)` |

Разделение потоков даёт свойство, на котором стоит лаборатория: смена расстановки меняет результаты `evaluate`, но не последовательность `rng.evo` того же поколения — различие волн объясняется только расстановкой. Остальное — общие правила ядра (см. §17): sfc32, целочисленный fixed-point, фиксированный порядок операций, стабильная сортировка с ключом `id`; реплей хранит снимок популяции на границе каждой волны, хэш чекпоинта сверяется при воспроизведении.

### 8.14 Генерация объяснений

Столп P-B: каждая мутация объявлена картой с причиной и ответом (Атлас, §1, P4; §6, день 4). Фаза 0, день 4. Ядро возвращает `{ template, params }`, текст собирается в `apps/game/src/i18n` (см. §14).

**Кандидаты** — потомки в `elite` (`parentIndex ≥ 0`): `Δgenes` — из `mutatedGenes` (побочных изменений нормализации нет по построению); `gain = fitness(child) − fitness(parent)` на тех же сидах (родитель — слот 0–15 той же популяции, переоценённый в том же `evaluate`); телеметрия потомка и родителя — `GroupTelemetry` (`deathsByTower`, `leakByRoute`, `zoneTicksByTower`, `hitsByTower`, `hitByTowerSurvived`, `shotsAtDecoyByTower`, `retargetsByTower`, `cloakedTicksByTower`, `chokeWaitTicksByLandmark`, `undergroundTicks`, `idleTicks`; полный список — см. §17). Карта несёт `gene`, `delta`, `template`, `params`, `attribution {tower, route, share}`, `counterHints[]` и `eliteIndex` (D26). **Атрибуция:** `score = gain × nicheShare × (1 + 0.5·isBehavior)`, `nicheShare = p_c` — доля ниши после отбора (промилле). **Правило трёх карт:** сортировать по `score`; не более одной карты на ген; не более одной на нишу; поведенческий ген с `gain > 300` обязан войти; если кандидатов < 3 — добить «закреплением» (лучший ген элиты без изменения). Карты детерминированы: те же сид и действия — те же карты.

Шаблоны (RU; `{delta_signed}` всегда с явным знаком):

| id | Текст | Когда |
|---|---|---|
| `T_RESIST` | «Поколение {gen}: {gene_name} — теперь получают на {value_pct}% меньше урона от {damage_type_ru} ({delta_signed} п. п.); {death_share}% смертей были от {tower_name}» | `resist_kinetic/oxidative/enzymatic` |
| `T_RESIST_SIGNAL` | «Поколение {gen}: стойкость к замедлению {delta_signed}% — поле {tower_name} задерживало линию на {sec} с меньше» | `resist_signal` |
| `T_SPEED` | «Поколение {gen}: скорость {delta_signed}% — линия проходила {zone_name} на {sec} с быстрее» | `speed` |
| `T_HP` | «Поколение {gen}: живучесть {delta_signed}% — {survive_share}% линии выдерживали залп {tower_name}» | `hp` |
| `T_STAT` | «Поколение {gen}: {gene_name} {delta_signed} — {attribution}» | `size`, `regen`, `mutability` |
| `T_ROUTE` | «Поколение {gen}: предпочитают {route_name} — там утекало {leak_share}%» | `path_preference` |
| `T_FEAR` | «Поколение {gen}: научились огибать зону {tower_name} — потери в ней упали на {delta_pct}%» | `tower_fear` |
| `T_CHOKE` | «Поколение {gen}: ждут друг друга перед {choke_name} {sec} с — прорываются группой» | `choke_pause` |
| `T_BEHAVIOR_NEW` | «Поколение {gen}: новое поведение — {behavior_name}. {behavior_hint}» | поведенческий ген впервые в забеге |
| `T_BEHAVIOR_MORE` | «Поколение {gen}: {behavior_name} усилилось ({param_before} → {param_after}) — {attribution}» | рост уже открытого поведения |
| `T_ARMOR` | «Поколение {gen}: оболочка {delta_signed} — удары {tower_name} стали на {delta_pct}% слабее» | `armor_shell` |
| `T_GROUP` | «Поколение {gen}: идут группами по {n} — {tower_name} переключалась {retargets} раз» | `group_size` |
| `T_DECOY` | «Поколение {gen}: {share}% линии — приманки; башни тратили на них {waste_pct}% выстрелов» | `decoy` (`{share}` = 40%) |
| `T_CONSOLIDATE` | «Поколение {gen}: без новых мутаций — линия «{niche_name}» закрепила {gene_name}» | кандидатов < 3 |
| `T_CHAMPION` | «Чемпион штамма: линия {niche_name}, {top_gene_1}, {top_gene_2} — биомасса ×{cost_mult}» | босс-волна, первая карта |

Плейсхолдеры — целочисленные доли из `GroupTelemetry`: `T_HP` `{survive_share} = hitByTowerSurvived[t] / hitsByTower[t]` (попадания, не выстрелы); `{sec}` в `T_SPEED`/`T_RESIST_SIGNAL` — разница `zoneTicksByTower` до/после; `T_CHOKE` `{choke_name}` — ориентир с максимумом `chokeWaitTicksByLandmark`; `T_BEHAVIOR_MORE` для `burrow` — «{pct}% времени под огнём {tower_name} провели под тканью», для `camouflage` — «{tower_name} теряла {sec} с на захват»; полный список формул — см. §24. `{zone_name}`, `{choke_name}`, `{route_name}` — из `landmarks` биома (см. §5). `counterHints` (1–2 на карту): первая контрмера из колонки §7, которая есть в арсенале забега и ещё не куплена / не стоит на этом маршруте; иначе первая по списку с `available = false` («откроется в исследованиях»). Готовая карта: «Поколение 3 · линия „Огнестойкие“. Стойкость к огню — теперь получают на 20% меньше урона от огня (+20 п. п.). 62% смертей линии были от нейтрофила у северной перемычки. Ответ: комплемент (140 АТФ) или сыворотка памяти» (см. §9).

### 8.15 Защитные механизмы

Риски R1–R3 (см. §22).

- **Детектор вырожденных стратегий** (после каждой оценки; фаза 0, день 9): утечка 100% при нулевом уроне башен; существо в непроходимой клетке; нет прогресса 600 тиков у ≥50%; длина пути < 3 клеток; переполнение Int32; сумма слагаемых до штрафа > 10000. Реакция: геному `penalty = 10000`, инцидент в журнал `anomalies[]`; при повторе 3 раза в забеге — fallback волны и телеметрия (Атлас, §6, день 9). Снаружи — фаззинг 50 тыс. расстановок × геномов («ноль аномалий») и запрет ломающих генов (см. §17, §18).
- **Детектор вырождения популяции** — см. §8.10 (`H_pheno` / слияние центроидов, K = 4, активен с поколения ≥ 6); риск R2.
- **Потолок адаптации** (D17; фаза 0, день 8): `ceiling(w) = 1.0 + 0.15·w` (максимум 6.0) ограничивает сумму нормированных отклонений от дикого типа `Σ_i |v_i − d_i| / range_i` (для `speed`/`hp`/`size`/`mutability` — от 1.0 при `range` 1.4 / 3.5 / 1.3 / 1.5; для целочисленных `range = max − min`). До волны 5 штамм не может «взорваться» (потолок 1.75); к волне 20 — до 4.0: два резиста по 0.8 (2.0) + скорость 1.7 (0.5) + `burrow` 0.6 (0.6) + оболочка 27 (0.9). Вместе с ползунком бюджета мутаций и `mutagen_block` (см. §10) — ответ на риск R3.

### 8.16 Fallback на авторские волны

Столп P-C: значок «стабилизация» на счётчике поколений — сбой не маскируется под эволюцию. Фаза 0, день 9 (минимум); фаза 1, E1.10 (полностью).

`content/waves-fallback.json` (Атлас, §4, карточка 01, п. 18); `count` в примере — ⚠ допущение, подгоняется под `B(w)`:

```json
{ "wave": 9,
  "groups": [ { "preset": "runner", "count": 12 }, { "preset": "tank", "count": 4 }, { "preset": "wild_type", "count": 10 } ],
  "mutationPool": ["resist_oxidative", "speed", "armor_shell", "tower_fear"],
  "cardsFrom": "pool" }
```

Пресеты: `wild_type | runner | tank | acid | burrower | swarm | decoy`. При срабатывании выбираются 1–2 гена из `mutationPool` по `rng.compose` с амплитудой 25%, карты — теми же шаблонами. **Триггеры:** дедлайн пропущен дважды подряд; `96 × msPerRun > 4000` мс; вырождение популяции; повтор аномалии (×3); сбой Worker. **Для игрока:** карты выглядят так же; значок «стабилизация»; в досье — «штамм стабилизировался». **Восстановление:** после fallback по вырождению/аномалии популяция пересевается на следующей волне (16 элит + 48 иммигрантов штатным оператором); первая волна после пересева получает `B(w)` **текущей** волны из 16 элит с их последней приспособленностью (иммигранты — после первой оценки), карты — `T_CONSOLIDATE`; детектор вырождения вооружается через 6 поколений. После fallback по производительности — до конца забега.

### 8.17 Сигнатуры и псевдокод ключевых функций

Сигнатуры `packages/core` (типы — см. §17). Короткие формы `simulateWave(layout, wave, seed)`, `evaluate(population, layout, seeds)`, `evolve(population, fitness, budget, rng)`, `composeWave(population, biomassBudget, rng)`, `explain(prevPop, nextPop, results)` — те же функции: `content` передаётся явно, потому что `Layout` хранит только id биома, а `explain` работает по одной популяции с журналом `parentIndex`/`mutatedGenes` вместо пары «до/после».

```ts
export function simulateWave(content: ContentIndex, layout: Layout, wave: WaveSpec, seed: number, actions?: Action[]): WaveResult;
export function evaluate(content: ContentIndex, population: Population, layout: Layout, wave: number /* следующая */, seeds: number[]): Fitness[];
export function select(population: Population, fitness: Fitness[], niches: Uint8Array, budget: MutationBudget): Int16Array /* 16 */;
export function explain(population: Population, fitness: Fitness[], elite: Int16Array, content: ContentIndex): MutationCard[];
export function evolve(population: Population, fitness: Fitness[], elite: Int16Array, budget: MutationBudget, wave: number, rng: Rng)
  : { population: Population; fitness: Fitness[] };
export function composeWave(content: ContentIndex, population: Population, fitness: Fitness[], cards: MutationCard[], wave: number,
  biome: BiomeData, biomassBudget: number, rng: Rng): WaveSpec;
```

`simulateWave` — обёртка над `startWave`/`stepWave` (P1 «`step(state, action)`», Атлас, §1); в бою представление вызывает `stepWave` лок-степом 20 Гц и подаёт действия игрока на их тике:

```ts
export function simulateWave(content, layout, wave, seed, actions = []): WaveResult {
  const state = startWave(content, layout, wave, seed);     // flow-field на класс генома, rng.sim = sfc32(seed)
  const cap = content.biomes[layout.biome].waveCapTicks;    // 2400 / 3600
  const events: Int32Array[] = [];
  let cursor = 0;
  while (state.tick < cap && (state.alive > 0 || state.pendingGroups > 0)) {
    const due: Action[] = [];
    while (cursor < actions.length && actions[cursor].t === state.tick) due.push(actions[cursor++]);
    events.push(stepWave(state, due, 1));                   // один тик 50 мс: спавн → движение → цели (раз в 5 тиков)
  }                                                         //   → удары / периодический урон → смерти, осколки, споры → ядро
  const survived = state.alive;                             // живые на потолке — «выжившие»: не убиты, не утекли
  const hash = fnv1a32(state.buffers());                    // существа, башни, ядро, тик, состояние rng.sim
  const telemetry = collectTelemetry(state, wave.groups);   // по группам + чемпион, total — сумма
  return { hash, ticks: state.tick, leakedBiomass: state.leaked, spawnedBiomass: state.spawned,
    coreDamage: state.coreDamage, killed: state.killed, leaked: state.leakedCount, survived,
    deathHeat: state.deathHeat, leakHeat: state.leakHeat, telemetry, total: sum(telemetry), events: concat(events) };
}
```

```ts
export function evaluate(content, population, layout, wave, seeds): Fitness[] {
  const biome = content.biomes[layout.biome];
  const bEval = Math.max(60, Math.trunc(biomass(content.tuning, wave) / 4));   // B(w+1)/4, минимум 60
  const tNorm = content.tuning.fitnessWeights.lifetimeNormTicks[biome.id];     // 1200 / 1800
  const out: Fitness[] = new Array(population.size);
  for (let g = 0; g < population.size; g++) {
    const genome = population.genomes.subarray(g * 22, (g + 1) * 22);
    const n = Math.max(1, Math.trunc(bEval / creatureCost(content, genome)));
    const spec = genome[GENE.decoy] > 0
      ? mixedDecoyGroup(genome, n, population)        // правило 11: 40 % приманок + 60 % эталона той же ниши (элита с наименьшим слотом 0–15, decoy = 0)
      : homogeneousGroup(genome, n, biome);           // группы по group_size, вход по path_preference
    let sum = 0, penalty = 0; const tel = emptyTelemetry(layout, biome);
    for (const seed of seeds) {                       // seeds[j] = hash(masterSeed, "sim", wave, generation, j)
      const r = simulateWave(content, layout, spec, seed);
      if (isAnomaly(r, spec)) { penalty = 10000; recordAnomaly(r, genome); break; }   // детектор вырожденных стратегий
      const f = scoreFitness(r, genome, n, tNorm);    // 4500/2500/1500/1500 − штрафы 3000/3000
      sum += f.value; penalty = Math.max(penalty, f.penalty); accumulate(tel, r.total);
    }
    out[g] = { ...parts(tel), value: penalty >= 10000 ? 0 : Math.trunc(sum / seeds.length), penalty, telemetry: tel };
  }
  return out;
}
```

```ts
export function evolve(population, fitness, elite, budget, wave, rng): { population; fitness } {
  const next = emptyPopulation(population.generation + 1);
  const f2: Fitness[] = new Array(64);
  for (let i = 0; i < 16; i++) {                                 // 1. элита → слоты 0–15
    copyGenome(population, elite[i], next, i);
    next.parentIndex[i] = -1; next.mutatedGenes.fill(-1, i * 3, i * 3 + 3);
    next.niches[i] = population.niches[elite[i]]; f2[i] = fitness[elite[i]];
  }
  const soft = softPressureActive();                             // H < порога два поколения подряд
  const small = soft ? smallestNiche(next) : -1;
  const unlocked = geneIndices().filter(i => budget.lockedGenes[i] === 0);
  for (let p = 0; p < 16; p++) for (let c = 0; c < 3; c++) {    // 2. каждый родитель → 3 потомка, слоты 16–63
    const slot = 16 + p * 3 + c;
    copyGenome(next, p, next, slot);
    const genes = soft && next.niches[p] === small ? Math.min(3, budget.genes + 1) : budget.genes;
    const idx = pickDistinct(rng, 1 + rng.int(genes), unlocked);
    const mut = clamp(next.genomes[p * 22 + GENE.mutability], 500, 2000);       // промилле
    for (const i of idx) {
      const cap = Math.trunc(budget.amplitude * GENE_RANGE[i]);                   // amplitude × range × 1.0
      let d = Math.trunc(signedPermille(rng) * cap * mut / 1_000_000);          // U(−1,1) × amplitude × range × mutability
      d = Math.max(-cap, Math.min(cap, d));
      if (GENE_INT[i] && d === 0) d = rng.chance(500) ? 1 : -1;                 // целые: минимум ±1
      next.genomes[slot * 22 + i] += d;
    }
    normalizeMutation(next, slot, idx, wave);   // только idx: клампинг, Σ стойкостей ≤ 1.6, hp×size ≤ 6.0, стоимость ≤ B_eval/2, потолок 1.0 + 0.15·w
    next.parentIndex[slot] = p; writeMutated(next, slot, idx); f2[slot] = UNEVALUATED;   // value −1
  }
  if (soft) replaceWorstWithImmigrants(next, f2, 4, budget, rng);   // 4 худших среди слотов 0–15 (D27) ← дикий тип + штатная мутация
  return { population: next, fitness: f2 };
}
```

```ts
export function composeWave(content, population, fitness, cards, wave, biome, biomassBudget, rng): WaveSpec {
  if (wave === 1) return wildTypeWave(content, biome, biomassBudget);      // B(1) дикого типа группами по 2
  const k = nicheCount(population); const shares = content.tuning.evolution.nicheShares[k];   // 40/25/20/15
  const elite = range(0, population.eliteCount).filter(i => fitness[i].value >= 0);
  const byNiche = groupBy(elite, i => population.niches[i]);
  const ranked = sortBy(Object.keys(byNiche), n => -meanFitness(byNiche[n], fitness));
  const left = new Map(ranked.map((n, r) => [n, Math.trunc(biomassBudget * shares[r] / 100)]));
  const decoyCap = Math.trunc(biomassBudget * 40 / 100); let decoySpent = 0;
  const groups: WaveSpec['groups'] = [];
  const take = (slot: number, niche: number): boolean => {
    const g = genomeAt(population, slot); const cost = creatureCost(content, g);
    let count = Math.min(g[GENE.group_size], Math.trunc(left.get(niche)! / cost));   // урезать, не пропускать
    if (g[GENE.decoy] > 0) count = Math.min(count, Math.trunc((decoyCap - decoySpent) / cost));
    if (count < 1) return false;
    groups.push({ genome: g, count, spawnIndex: -1, delayTicks: 0 });
    left.set(niche, left.get(niche)! - cost * count); if (g[GENE.decoy] > 0) decoySpent += cost * count;
    return true;
  };
  for (const c of cards) if (c.template !== 'T_CONSOLIDATE' && c.template !== 'T_CHAMPION') take(c.eliteIndex, c.niche);   // 1. обещания: evolve кладёт elite[i] в слот i (D26)
  for (const niche of ranked)                                                                       // 2. выборка по нишам
    while (left.get(niche)! >= minCost(byNiche[niche])) if (!take(weightedPick(byNiche[niche], fitness, rng), niche)) break;
  fillWildType(groups, biomassBudget - spent(groups), content);                                     // 3. остаток → дикий тип
  assignEntrances(groups, biome, rng);                 // 4. path_preference: P(A) = (1−v)/2, P(B) = (1+v)/2
  assignDelays(groups, biome);                         //    spawnIntervalTicks = clamp(600 / groupsOnEntrance, 10, 30)
  const champion = wave % 5 === 0
    ? buildChampion(content, population, fitness, ranked[0], Math.trunc(biomass(content.tuning, wave) / 2)) : undefined;
  return { wave, biomassBudget, groups, champion, fallback: false };
}
```

`MutationCard.eliteIndex` (0–15) — индекс генома карты в массиве `elite`; `evolve` кладёт `elite[i]` в слот `i`, поэтому `composeWave` находит геном карты без поиска; `MutationCard.id = w{wave}-e{eliteIndex}` (D26).

```ts
export function explain(population, fitness, elite, content): MutationCard[] {
  const share = nicheSharesAfterSelect(population, elite);            // p_c в промилле
  const cand: Cand[] = [];
  for (let e = 0; e < elite.length; e++) {
    const child = elite[e]; const parent = population.parentIndex[child];
    if (parent < 0) continue;                                          // дикий тип / иммигрант — нечего объяснять
    const gain = fitness[child].value - fitness[parent].value;         // те же сиды, тот же evaluate
    for (const gene of mutatedGenes(population, child)) {
      const behavior = content.genes[gene].kind === 'behavior';
      const base = Math.trunc(gain * share[population.niches[child]] / 1_000);           // gain × p_c, |base| ≤ 10 000 (в Int32)
      const score = Math.trunc(base * (behavior ? 15 : 10) / 10);                            // × (1 + 0.5·isBehavior), ≤ 15 000
      cand.push({ e, child, parent, gene, gain, score, behavior, niche: population.niches[child] });   // e → MutationCard.eliteIndex
    }
  }
  cand.sort((a, b) => b.score - a.score || a.gene - b.gene || a.child - b.child);   // детерминированный порядок
  const picked: Cand[] = []; const usedGene = new Set<number>(); const usedNiche = new Set<number>();
  const push = (c: Cand) => { picked.push(c); usedGene.add(c.gene); usedNiche.add(c.niche); };
  const must = cand.find(c => c.behavior && c.gain > 300);            // поведенческий ген с gain > 300 обязан войти
  if (must) push(must);
  for (const c of cand) {
    if (picked.length === 3) break;
    if (usedGene.has(c.gene) || usedNiche.has(c.niche)) continue;      // ≤1 карта на ген, ≤1 на нишу
    push(c);
  }
  while (picked.length < 3) picked.push(consolidation(population, fitness, elite, usedNiche));   // T_CONSOLIDATE
  return picked.map(c => renderCard(c, population, fitness, content));
  // renderCard: шаблон по gene id (новое поведение → T_BEHAVIOR_NEW), params из GroupTelemetry потомка и родителя,
  // landmarks биома, counterHints по колонке контрмер §7
}
```

### 8.18 Параметры эволюции

Все числа стартовые, настраиваются симуляцией (см. §18). Ключи — `content/data/tuning.json` (`evolution.*`, `fitnessWeights.*`); диапазоны без ссылки на канон — ⚠ допущение.

| Параметр | Значение | Диапазон настройки | Ползунок сложности? |
|---|---|---|---|
| `mu` / `lambda` | 16 / 48 | 8–24 / 24–56 при сумме 64 ⚠ | нет |
| размер популяции | 64 | 64–128 (Атлас, §4, карточка 01) | нет |
| `seeds` | 4 | 1–8 (лаборатория); деградация → 2 | нет |
| `budget.genes` | 2 | 1–3 | да: 1 / 2 / 3 |
| `budget.amplitude` | 0.25 | 0.10–0.50 (`custom`) | да: 0.15 / 0.25 / 0.35 |
| `nicheCount` | 4 | 3–5 | да: 3 / 4 / 5 |
| `nicheShares[4]` | 40 / 25 / 20 / 15 % | Σ = 100 | косвенно, через k |
| `entropyThresholdRel` | 0.6 (→ 951 / 1200 / 1393 ‰) | 0.4–0.8 ⚠ | нет |
| `entropyHysteresis` | 1.15 | 1.05–1.30 ⚠ | нет |
| `phenoEntropyThreshold` | 1500 ‰ | 1000–2500 ‰ ⚠ | нет |
| слияние центроидов | 150 ‰ | 100–250 ‰ ⚠ | нет |
| `degenerateK` / `degenerateArmGen` | 4 / 6 поколений | 3–6 / 4–8 ⚠ | нет |
| `degenerateHysteresis` | 1.2 (→ 1800 ‰) | 1.1–1.5 ⚠ | нет |
| `ceilingA` / `ceilingB` (макс.) | 1.0 / 0.15 (6.0) | `ceilingB` 0.10–0.20 ⚠ | нет (кандидат для `custom`) |
| `immigrants` | 4 | 2–8 ⚠ | нет |
| `evalBudgetMin` | 60 | 40–100 ⚠ | нет |
| `spawnInterval` {min, max, total} | 10 / 30 / 600 тиков | — | нет |
| `deadlineMs` | 5000 | — | нет |
| `stepBudgetMs` {full, half, lambda} | 2500 / 3000 / 4000 | — | нет |
| веса `core / progress / lifetime / absorbed` | 4500 / 2500 / 1500 / 1500 | Σ = 10000 | нет |
| `stuckPenalty` / `capPenalty` | 3000 / 3000 | 1000–5000 ⚠ | нет |
| `lifetimeNormTicks` | 1200 (`bloodstream`, `mucosa`) / 1800 (`lymph_node`) | = `waveCapTicks / 2` | нет |
| итераций k-means | 8 | 4–16 ⚠ | нет |
| поколений на волну | 1 | лаборатория: до 3 или без ограничений | нет |
| `crossover` | false | лаборатория: true | нет |
| `mutagen_block` (вакцина) | `genes = max(1, genes − 1)`, амплитуда ×0.5 на одно поколение | — | нет (инструмент игрока, см. §10) |
