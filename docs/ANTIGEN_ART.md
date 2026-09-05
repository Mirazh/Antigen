# Арт-направления «Антиген»

Документ дополняет `ANTIGEN_GDD.md` §16 и является источником правды по визуалу: пять направлений, рекомендация, правила процедурного визуала патогенов, промпты для концепт-референсов и спецификация SVG-мокапов. Все названия башен, генов, вакцин и числа — из канона систем (GDD §6, §7, §9) и не меняются здесь.

**Оглавление**

1. [Ограничения](#1-ограничения)
2. [Пять направлений](#2-пять-направлений)
   - 2.1 `infographic` · 2.2 `microscope` · 2.3 `sketchbook` · 2.4 `bauhaus` · 2.5 `pixel-lab`
3. [Рекомендация](#3-рекомендация)
4. [Правила процедурного визуала патогенов](#4-правила-процедурного-визуала-патогенов)
5. [Промпты для генерации концептов](#5-промпты-для-генерации-концептов)
6. [SVG-мокапы](#6-svg-мокапы)

---

## 1. Ограничения

Столп P-D («простая графика, глубина из поведения») и столп P-B («всё читаемо и обыгрываемо») задают рамку, в которой оценивается каждое направление. Любой стиль, не проходящий пункты ниже, отбрасывается независимо от красоты.

| # | Ограничение | Проверка |
|---|---|---|
| 1 | **Один разработчик без художника.** Весь визуал производится кодом: примитивы `Graphics` (PixiJS 8), процедурная сборка из частей, простые спрайты ≤64 px, шейдеры-градиенты. Никакого реалистичного 3D и покадровой рисованной анимации | Оценка часов направления ≤ бюджета E1.6 + E2.10 + E3.4 плана (14 + 16 + 22 = 52 ч на визуал в фазах 1–3, см. GDD §19); всё, что дороже, режется |
| 2 | **Визуал патогена кодирует гены.** 22 гена → 22 канала фенотипа (§4); ни один ген не существует без визуального проявления | Тест E1.6: 13 генов читаются на скриншоте 1280×720 без тултипов тремя людьми |
| 3 | **Стиль помогает читать мутации, а не мешает.** Карта «до → после» должна быть различима при дельте одного поколения (≤25 % диапазона гена) — поэтому квантование в §4 подобрано так, чтобы дельта почти всегда меняла корзину | Снапшот-тест мини-фенотипов на шести примерах карт (GDD §9) |
| 4 | **Дальтоник-безопасность.** Цвет никогда не единственный канал: три стойкости различаются формой паттерна и положением сектора кольца (0–120° / 120–240° / 240–360°), типы урона — формой эффекта, союзник/враг — формой (башни многоугольные и статичны, патогены круглые и движутся). Настройка «паттерн усиленный»: толщина ×1,5, насыщенность тела −40 % | Скриншоты в симуляции deuteranopia/protanopia (E3.3) различают три стойкости |
| 5 | **500 спрайтов при 60 FPS на интегрированной графике** (GDD §17). Целевой бюджет: 500 существ LOD2 + 40 башен + эффекты ≤ 4 мс кадра | Профиль на волне 20 бота `dense`; LOD по §4.4 |
| 6 | **Никакого генеративного ИИ в игре.** Концепт-референсы (§5) в сборку не попадают; весь арт в игре — код и примитивы | Аудит ассетов перед заполнением формы Steam (GDD §20) |

**Семантический слой, общий для всех направлений** (меняется только светлота под фон). Тип урона ↔ цвет ↔ форма эффекта: `kinetic` — стально-серый, короткая линия удара + кольцо попадания; `oxidative` — янтарный, заполненный диск R 0,75 кл. с 3–5 «язычками» и тонированием горящего существа; `enzymatic` — зелёный, капля-снаряд + брызги + «разъеденное» кольцо на цели; поле `signal` (замедление) — лиловое, полупрозрачный круг R башни с пунктирной кромкой и медленно расходящимися дугами; поле `interferon` — бирюзовое, сплошная кромка; `marker` — жёлтый ярлычок над существом; `barrier` — цвет стенки биома. Паттерны стойкостей берут цвет соответствующего типа урона: шестиугольники — стальные, рёбра — янтарные, точки — зелёные. Игрок учит одну ассоциацию: «цвет = тип урона = что резистится».

---

## 2. Пять направлений

Все пять делят один конвейер: поле из типов клеток (GDD §5), 12 силуэтов башен (GDD §6), сборщик патогенов (§4), семантический слой эффектов. Различаются палитра, контур, типографика и «материал». Часы ниже — только стилевая надстройка; сборщик патогенов (§4) считается отдельно в E1.6/E2.10. Столпы: P-D для всех; P-B — критерий сравнения в §3. Фазы плана: палитра и переключатель — фаза 0 (день 11), визуал v1 — фаза 1 (E1.6), LOD2 и 7 типов урона — фаза 2 (E2.10), арт-пасс — фаза 3 (E3.4).

### 2.1 `infographic` — «Научный плакат, который двигается»

Чистая научная инфографика на тёплом светлом фоне: тонкие контуры, плоские заливки, подписи с выносками, как в хорошей иллюстрации к статье об иммунитете.

**Референсы:** Mini Metro — минимализм и читаемость на расстоянии; интерфейс Into the Breach — всё телеграфировано; видеоинфографика Kurzgesagt об иммунной системе и книга Филиппа Деттмера «Immune» — плоские клетки с характером; иллюстрации Nature/Science — выноски и легенды.

**Палитра:**

| Роль | HEX | Где используется |
|---|---|---|
| Фон | `#F7F4EE` | канвас, экраны |
| Ткань | `#E4DCCB` | `tissue`, `buildable` |
| Союзник | `#1F6FB2` | контур башен, сосуды |
| Враг | `#D9532B` | тело патогена |
| Опасность | `#B3261E` | HP ядра, утечка |
| UI / текст | `#1E2430` | текст, контуры 1,5–2 px |
| Акцент | `#159A8E` | выбор, «Готов», кнопки карт |

Производный тон: стенка `#B9AE9B`.

**Типографика:** Inter 600/700 (заголовки, UI), IBM Plex Mono (числа, сиды, id); fallback `system-ui, Arial, sans-serif` / `ui-monospace, Menlo, monospace`. Обе покрывают кириллицу.

**Как выглядит.** Поле — плитки без линий сетки; ткань — бежевый с едва заметной точечной текстурой (2 px точки, один раз в `RenderTexture`); стенки — плотная заливка; сосуды-входы — синие «трубки» с тонкой стрелкой; ядро — розово-красный орган 2×2 с контуром и подписью «Ядро · 840». Башни — многоугольники 24–28 px с контуром 2 px в цвете союзника и выноской при наведении: `macrophage` — круг с тремя «ложноножками»; `neutrophil` — трёхдольчатое ядро в круге; `complement` — цепочка из 3 колец; `mast_cell` — круг с гранулами-точками; `dendritic` — звезда с 6 лучами; `fibroblast` — веретенообразный сегмент; `nk_cell` — круг с зубцами; `t_killer` — круг с ромбом; `b_cell` — круг с Y-антителами по кромке; `interferon` — концентрические кольца; `eosinophil` — двудольное ядро с крупными гранулами; `t_helper` — овал с сеткой. Радиус — пунктирное кольцо при выборе. Патогены — по §4, контур 1,5 px тёмный, заливка «враг» с внутренним диском. Эффекты трёх типов урона и поле замедления — семантический слой, плоские, без свечения.

**Производство:** всё — `Graphics`: башни 12 × 1 ч, поле и типы клеток 6 ч, эффекты 8 ч, HUD/панели в CSS 10 ч, микроанимации (отдача, смерть) 6 ч = **~42 ч**.

**Читаемость генов:** максимальная — тёмные паттерны на светлом теле дают наибольший контраст; пунктир, alpha 0,5 и иконки видны без свечения; светлый фон печатается в скриншоты и GIF без бандинга.

**Риски:** «выглядит как техдемо» — снимается типографикой, выносками и анимацией карт; сходство с Mini Metro — тема и патогены переворачивают ассоциацию; светлый фон в тёмных лентах соцсетей — контрастная рамка кадра.

**Пример карты (GDD §9, пример 1):** «Поколение 3 · линия „Огнестойкие“. Стойкость к огню — теперь получают на 20% меньше урона от огня (+20 п. п.). 62% смертей линии были от нейтрофила у северной перемычки. Ответ: комплемент (140 АТФ) или сыворотка памяти». Оформление: белая карточка с тенью 0 2 px; заголовок Inter 600 16 px с иконкой гена (янтарные рёбра); два мини-фенотипа «до → после» (у второго заполнен сектор рёбер); строка «Почему» с мини-гистограммой «нейтрофил 62 %»; кнопка-контур «Показать комплемент · 140» в акцентном цвете.

### 2.2 `microscope` — «Тёмное поле, биолюминесценция»

Микроскоп тёмного поля: всё живое светится изнутри, оборона холодная, патогены горячие.

**Референсы:** Osmos и flOw — светящиеся организмы в темноте; клеточная стадия Spore; Geometry Wars — неон на чёрном; микроскопия тёмного поля и флуоресцентная (GFP-зелёный, DAPI-синий).

**Палитра:**

| Роль | HEX | Где используется |
|---|---|---|
| Фон | `#070B12` | канвас |
| Ткань | `#13202C` | `tissue`, `buildable` |
| Союзник | `#3FC8FF` | светящийся контур башен |
| Враг | `#FF6A3D` | тело патогена |
| Опасность | `#FF2E5B` | HP ядра, утечка |
| UI / текст | `#DCE8F0` | текст |
| Акцент | `#B8FF57` | выбор, кнопки |

Производные тона: стенка `#0B1118`, панель `#0F1720`.

**Типографика:** IBM Plex Sans (UI) + JetBrains Mono (числа, сиды); fallback `system-ui, sans-serif` / `ui-monospace, monospace`.

**Как выглядит.** Поле — почти чёрная ткань с редкими полупрозрачными «клетками» фона (эллипсы alpha 0,06); стенки — тёмные с тонкой светлой кромкой; сосуды — голубые светящиеся каналы; ядро — тёплый пульсирующий орган с ореолом. Башни — те же силуэты, что в `infographic`, но заливка тёмная, контур светится (2–3 концентрические обводки с падающей alpha, без фильтров; `GlowFilter` из `pixi-filters` — опция «качество: высокое»). Патогены — горячие оранжевые тела с тёмной сердцевиной; паттерны стойкостей светятся собственным цветом. Эффекты: `kinetic` — белая вспышка-линия; `oxidative` — янтарное пятно с ореолом; `enzymatic` — зелёная «флуоресцентная» капля; замедление — лиловая туманность с пульсирующей кромкой.

**Производство:** примитивы + свечение обводками 30 ч, поле по биомам 8 ч, эффекты 10 ч, UI (тёмная тема, стеклянные панели) 10 ч, настройка производительности свечения на интегрированной графике 6 ч = **~64 ч**.

**Читаемость генов:** хорошая для формы, цвета и шлейфов; хуже для мелких паттернов (рёбра и точки «съедаются» свечением — толщина ×1,5 по умолчанию) и для `camouflage` (alpha 0,5 на чёрном почти невидима — заменяется на «тусклое свечение + пунктир»).

**Риски:** «ещё одна неоновая игра» (Geometry Wars, Infinitode 2); свечение дорого на мобильных; градиенты дают бандинг при сжатии GIF; сходство с клеточной стадией Spore.

**Пример карты (тот же текст):** тёмно-синяя стеклянная карточка с тонкой светлой рамкой; заголовок Plex Sans 600, иконка гена светится янтарным; мини-фенотипы на чёрных кружках; «Почему» — полоса 62 % в цвете нейтрофила; кнопка «Показать комплемент · 140» — зелёный акцент с внешним свечением.

### 2.3 `sketchbook` — «Тетрадь биолога»

Бумага в клетку, чернила и цветной карандаш: разворот учебника, в котором кто-то рисует эксперимент от руки.

**Референсы:** Crayon Physics Deluxe — карандаш на бумаге как механика; Don't Starve — уверенный чернильный контур; таблицы Геккеля «Kunstformen der Natur»; гравюры анатомических атласов и зарисовки Левенгука.

**Палитра:**

| Роль | HEX | Где используется |
|---|---|---|
| Фон (бумага) | `#F4ECD8` | канвас |
| Ткань | `#EADFC4` | лёгкая штриховка |
| Союзник (чернила) | `#2B4C8C` | контур башен |
| Враг (красный карандаш) | `#C4432B` | тело патогена |
| Опасность | `#9C1C1C` | HP ядра |
| UI / текст (графит) | `#2B2B2B` | текст |
| Акцент (маркер) | `#E0A100` | выделение контрмеры |

Производный тон: штриховка стенки `#8C7B5E`.

**Типографика:** Caveat (заголовки, «рукописные» подписи; есть кириллица) + Atkinson Hyperlegible для основного текста (латиница; для RU — fallback IBM Plex Sans ⚠); моно — JetBrains Mono.

**Как выглядит.** Поле — бумага с бледной клеткой 32 px (линии alpha 0,15); ткань — карандашная штриховка; стенки — перекрёстная штриховка; сосуды — двойная линия «трубки»; ядро — заштрихованный овал с подписью. Башни — контурные рисунки с неровной линией (сегменты со смещением ±1 px, зафиксированным по id башни — детерминированно), заливка «недокрашенным» карандашом (штрих 45°, alpha 0,6). Патогены — чернильный контур, паттерны как карандашные штрихи. Эффекты: `kinetic` — «звёздочка» удара как в комиксе; `oxidative` — оранжевая маркер-клякса; `enzymatic` — зелёная клякса с потёками; замедление — лиловая штриховка кругом.

**Производство:** «неровная линия» и штриховка как утилиты над `Graphics` 14 ч, башни 12 × 1,5 ч, поле 10 ч, эффекты 10 ч, бумажная текстура (шум в шейдере) 4 ч, UI «тетрадь» 14 ч = **~70 ч**; главный расход — штриховка на сотнях существ (LOD2 всегда при >200).

**Читаемость генов:** средняя — контур и форма отлично, паттерны конкурируют со штриховкой фона; `camouflage` хорошо (бледный карандаш), шлейфы — как росчерки.

**Риски:** самая дорогая из пяти после `pixel-lab`; «рукописность» без художника легко выглядит небрежно; мелкие штрихи мерцают при движении (стабилизация к сетке пикселей); Caveat не для длинного текста.

**Пример карты:** «стикер» на полях тетради с загнутым уголком; заголовок Caveat 22 px, текст Atkinson/Plex 14 px; мини-фенотипы — два чернильных кружка со стрелкой от руки «до / после»; контрмера обведена жёлтым маркером; кнопка — «скрепка» с текстом «Показать комплемент · 140».

### 2.4 `bauhaus` — «Бактериальный нео-баухаус»

Плоская геометрия без контуров: круг, треугольник, квадрат и три первичных цвета; клетки и патогены — композиции из простых фигур, как на плакате 1920-х.

**Референсы:** Thomas Was Alone — характер из прямоугольников; Monument Valley — плоские заливки; Hexcells — геометрия как интерфейс; плакаты Баухауса (Байер, Шмидт) и пиктограммы Isotype Нейрата.

**Палитра:**

| Роль | HEX | Где используется |
|---|---|---|
| Фон | `#EDEAE3` | канвас |
| Ткань | `#D8D3C8` | плитки |
| Союзник (синий) | `#1E4FD8` | башни |
| Враг (красный) | `#E63B1F` | патогены |
| Опасность | паттерн полос `#141414` / `#F2B01E` | HP ядра — **опасность = паттерн, а не цвет** (уникальных HEX 6) |
| UI / текст | `#141414` | текст, стенки-блоки |
| Акцент (жёлтый) | `#F2B01E` | кнопки, `oxidative` |

Производный тон: стенка `#2A2A2A`.

**Типографика:** Space Grotesk (заголовки; латиница — для RU fallback Inter ⚠) + IBM Plex Mono для чисел; fallback `Inter, system-ui, sans-serif`.

**Как выглядит.** Поле — крупные плоские плитки без текстуры; стенки — чёрные блоки; сосуды — синие полукруги на кромке; ядро — красно-чёрный квадрат с кругом внутри. Башни — композиции из 2–3 фигур: `macrophage` — круг с вырезанным сектором; `neutrophil` — треугольник на круге; `complement` — три квадрата по диагонали; `mast_cell` — круг с кольцом точек; `dendritic` — звезда из полос; `fibroblast` — длинный прямоугольник; `nk_cell` — круг с зубчатым краем; `t_killer` — ромб; `b_cell` — круг с «Y»; `interferon` — концентрические квадраты; `eosinophil` — два перекрывающихся круга; `t_helper` — сетка 3×3. Без контуров, тени — «плоские смещённые» 2 px чёрным. Патогены — красные фигуры по §4, паттерны чёрно-белые в трёх секторах (шестиугольники чёрные, рёбра — чёрные штрихи, точки — белые). Эффекты: `kinetic` — чёрный клин; `oxidative` — жёлтый диск; `enzymatic` — чёрно-зелёная капля (единственный вторичный цвет); замедление — серый круг с чёрным пунктиром.

**Производство:** самое дешёвое — только заливки: башни 12 × 0,75 ч, поле 4 ч, эффекты 6 ч, UI 10 ч, анимации «щелчком» (шаг 2–3 кадра) 4 ч = **~33 ч**.

**Читаемость генов:** высокая по форме и размеру; чёрно-белые паттерны даже лучше для дальтоников; `camouflage` через alpha работает; свечение и шлейфы стилю чужды — `decoy` и `toxin` кодируются штрихами, а не светом (потеря «яркости» приманки).

**Риски:** сходство с Infinitode 2 и Mini Motorways в кадре без подписи; холодность может отбить «биологичность», на которой держится тема (Атлас, §6: «биология делает эволюцию буквальной»); ограниченная цветовая вокабула затрудняет 7 типов урона.

**Пример карты:** белый прямоугольник без скруглений с чёрной полосой сверху; заголовок Space Grotesk 700 прописными «ПОКОЛЕНИЕ 3 · ОГНЕСТОЙКИЕ»; тот же текст; мини-фенотипы — два красных круга, у второго чёрные штрихи в секторе 120–240°; «Почему» — Isotype-ряд из 10 фигурок, 6 зачёркнуты; кнопка — жёлтый прямоугольник «ПОКАЗАТЬ КОМПЛЕМЕНТ · 140».

### 2.5 `pixel-lab` — «Ретро-пиксельная лаборатория»

Спрайты 32–64 px с ограниченной палитрой, лаборатория 16-битной эпохи: тёмный стол, светящиеся чашки Петри, чёткие пиксели.

**Референсы:** Vampire Survivors — сотни пиксельных спрайтов; Loop Hero и Dome Keeper — плотный пиксель-арт малой команды; Kingdom Two Crowns — читаемые силуэты; вирусы Dr. Mario (1990) — патоген в 16 пикселях; палитра Sweetie 16 как ориентир.

**Палитра:**

| Роль | HEX | Где используется |
|---|---|---|
| Фон | `#1A1C2C` | канвас |
| Ткань | `#3B3A56` | тайлы с дизерингом |
| Союзник | `#41A6F6` | башни |
| Враг | `#EF7D57` | патогены |
| Опасность | `#B13E53` | HP ядра |
| UI / текст | `#F4F4F4` | текст |
| Акцент | `#A7F070` | кнопки |

Производные тона: стенка `#262B44`, панель `#333C57`.

**Типографика:** Press Start 2P (заголовки, HUD; есть кириллица) + JetBrains Mono для длинного текста карт (пиксельный шрифт нечитаем в абзацах); fallback `monospace`.

**Как выглядит.** Поле — тайлы 32 px с дизерингом в 2 тона; стенки — «кость» с пиксельной кромкой; сосуды — трубки в 3 кадра; ядро — орган 64×64 в 4 кадра. Башни — спрайты 32×32 в Aseprite, 2 кадра «выстрел», без поворота. Патогены — процедурная сборка из пиксельных частей (тело 5 размеров × доли 4 × кольцо 4 × наборы паттернов) в `RenderTexture` c `scaleMode: 'nearest'`; жгутики — 2-кадровые хвосты. Эффекты — 4-кадровые спрайты: искра, взрыв радиусом 5 пикселей, зелёная лужа; замедление — мигающий (1 Гц) пунктирный круг.

**Производство:** башни 12 × 3 ч, тайлы 3 биомов 12 ч, части патогенов 16 ч, эффекты 10 ч, UI-рамки и шрифт 10 ч, сборщик пиксельных частей 12 ч = **~96 ч**; нужен целочисленный зум (1×/2×/3×), что ломает правило «поле всегда влезает» на промежуточных размерах окна.

**Читаемость генов:** самая низкая — на 32 px помещаются 2–3 канала; 22 гена не влезают, часть уходит в иконки над спрайтом и засоряет экран при 300+ существах.

**Риски:** пиксель-арт — самый насыщенный сегмент инди; без художника выглядит «программистским» заметнее других стилей; конфликт с процедурным фенотипом — центральным требованием P-D.

**Пример карты:** тёмная панель с 2-px пиксельной рамкой; заголовок Press Start 2P 10 px «ПОКОЛЕНИЕ 3 · ОГНЕСТОЙКИЕ»; текст JetBrains Mono 13 px; мини-фенотипы — два спрайта 32 px в масштабе 2×; кнопка — зелёная пиксельная плашка «> КОМПЛЕМЕНТ 140».

---

## 3. Рекомендация

Оценки 1–5 (5 — лучше). Читаемость — столп P-B, поэтому учитывается с весом ×2.

| Направление | Читаемость | Стоимость производства | Отличие от конкурентов | GIF/трейлер | Мобильные | Итог (читаемость ×2) |
|---|---|---|---|---|---|---|
| `infographic` | 5 | 5 (~42 ч) | 3 | 4 | 5 | **27** |
| `bauhaus` | 4 | 5 (~33 ч) | 4 | 4 | 5 | 26 |
| `microscope` | 4 | 3 (~64 ч) | 4 | 5 | 3 | 23 |
| `sketchbook` | 3 | 2 (~70 ч) | 5 | 4 | 3 | 20 |
| `pixel-lab` | 2 | 2 (~96 ч) | 2 | 4 | 4 | 16 |

**Рекомендация: `infographic`** (⚠ допущение PD2, подтверждение — открытый вопрос Q11). Единственное направление, в котором все 22 канала фенотипа читаются без компромиссов: тёмный паттерн на светлом теле, пунктир, полупрозрачность и иконки видны при 32 px без свечения и без толщины ×1,5; тепловые карты отчёта и три цвета урона на светлом фоне не требуют дополнительной легенды. Оно самое дешёвое наравне с `bauhaus`, целиком делается примитивами `Graphics` (P-D), даёт стабильные скриншоты и GIF без бандинга, масштабируется на мобильные без фильтров, а тема «научная иллюстрация иммунной системы» оправдывает простоту графики буквально (Атлас, §5, USP: «простая графика оправдана темой»). Отличие от Plague Inc. (тёмная карта мира) и Infinitode 2 (тёмный неон) заложено самим светлым фоном.

**Второй кандидат — `bauhaus`:** делит с `infographic` 80 % конвейера (те же примитивы, тот же сборщик патогенов); различие — палитра, отсутствие контуров и язык форм башен. Проверка дешёвая: в день 11 фазы 0 записать трёхволновый GIF в обеих палитрах (переключение — один файл `palette.json`, ~3 ч) и выбрать по реакции в r/TowerDefense на день 13. `microscope` остаётся резервом для трейлера (тёмная версия кадров), но не для игры: цена свечения на интегрированной графике и потеря мелких паттернов противоречат бюджетам производительности и столпу P-B.

---

## 4. Правила процедурного визуала патогенов

Детализация схемы GDD §9. Базовые величины при 32 px/клетка: радиус тела `r = 10 px × size`; все размеры ниже — в px при `size = 1.0` и масштабируются с `r`. Пороги квантования выбраны так, чтобы дельта одного поколения (≤25 % диапазона) почти всегда меняла корзину — тогда карта «до/после» отличима. Столп P-B; фазы: 13 генов — E1.6, остальные 9 и LOD2 — E2.10.

### 4.1 Ген → канал: диапазоны, корзины, приоритеты

Все числа стартовые, настраиваются симуляцией (см. §18).

| Ген | Канал (класс) | Корзины значения → признак | Приоритет |
|---|---|---|---|
| `size` 0,7–2,0 | масштаб (форма) | непрерывно: `r = 10·size` (7–20 px); чемпион ≥1,6 + двойной ахроматический контур (белый + тёмный) и флаг `champion` | 1 |
| `split_on_death` 0–3 | доли тела (форма) | 0 круг · 1 две доли (два круга, перекрытие 40 %) · 2 трилистник · 3 четырёхлистник | 1 |
| `armor_shell` 0–30 | базовое кольцо (форма) | толщина кольца 1 px + v/6 px (корзины 0–2: 1 px · 3–9: 2 px · 10–19: 3,5 px · 20–30: 5 px); кольцо есть всегда; цвет — тёмный тон врага | 1 |
| `hp` 0,5–4,0 | внутренний диск (форма-2) | радиус диска `0,30r` (≤0,8) · `0,45r` (0,8–1,5) · `0,60r` (1,5–2,5) · `0,75r` (>2,5); насыщенность заливки +0/10/20/30 % | 2 |
| `resist_kinetic` 0–0,8 | сектор кольца 0–120°: шестиугольники (паттерн) | заполнение сектора = v: <0,1 пусто · 0,1–0,3: 1/3 сектора · 0,3–0,55: 2/3 · ≥0,55: весь сектор; цвет стальной | 2 |
| `resist_oxidative` 0–0,8 | сектор кольца 120–240°: рёбра (паттерн) | заполнение сектора = v: <0,1 пусто · 0,1–0,3: 1/3 сектора · 0,3–0,55: 2/3 · ≥0,55: весь сектор; радиальные штрихи 3 px, цвет янтарный | 2 |
| `resist_enzymatic` 0–0,8 | сектор кольца 240–360°: точки (паттерн) | заполнение сектора = v: <0,1 пусто · 0,1–0,3: 1/3 сектора · 0,3–0,55: 2/3 · ≥0,55: весь сектор; точки 1,5 px, цвет зелёный | 2 |
| `spores` 0–1 | пятна (паттерн, внутри диска) | <0,15 нет · 2 · 4 · 6 тёмных пятен 2 px | 2 |
| `camouflage` 0–1 | alpha (цвет) | <0,1: 1,0 · 0,1–0,4: 0,8 · 0,4–0,7: 0,6 · ≥0,7: 0,5; контур светлеет | 3 |
| `decoy` 0–1 | гало + шипы (цвет + форма-2) | <0,1 нет · кольцо `r+4` alpha 0,25, 6 шипов 4 px · `r+6`, 9 шипов 6 px · `r+8`, 12 шипов 8 px | 3 |
| `resist_signal` 0–0,8 | тёмный сплошной контур (контур, приоритет контура 3 после `burrow` и `camouflage`) | <0,3: — · ≥0,3: тёмный сплошной контур 2 px · ≥0,7: контур 3 px; жгутики сохраняются (канал `speed` не теряется) | 3 |
| `group_size` 1–8 | линии-связи при спавне (движение, present-only) | 1 нет · 2–8: линии-связи 1 px между членами группы в первые 20 тиков после спавна (1 с); на теле — ничего | 4 |
| `speed` 0,6–2,0 | жгутики + шлейф (движение) | <0,9: 1 жгутик · 0,9–1,2: 2 · 1,2–1,6: 3 · ≥1,6: 4; длина `6 + 6·(v−0,6)` px; шлейф 0 (v<1) → 16 px (v=2), 3 сегмента с падающей alpha | 4 |
| `regen` 0–4 | пульс сердцевины (движение) | <0,5 нет · амплитуда ±10 % · ±18 % · ±25 % радиуса диска, 1 Гц синус в `present` | 4 |
| `mutability` 0,5–2,0 | мерцание яркости сердцевины + волнистый контур сердцевины (движение, present-only) | ≤1,2 нет · 1,2–1,6: мерцание яркости ±10 % при 1,5 Гц + волнистый контур амплитудой 1 px · >1,6: ±20 % + 2 px (оттенок не меняется) | 4 |
| `toxin` 0–1 | фиолетовые капли (движение) | <0,15 нет · 1 капля/300 мс · 1/200 · 2/200; капля 2 px живёт 600 мс | 4 |
| `swarm` 0–1 | линии-связи (движение) | <0,3 нет · ≥0,3: линии 1 px alpha 0,4 к ≤3 соседям в 1,5 кл. (рисует только лидер группы) | 4 |
| `tower_fear` 0–1 | пунктирный шлейф + «глазок» (движение + иконка) | <0,15 нет · пунктир 3/3 px · + глазок на сердцевине · иконка «обход» | 4/5 |
| `burrow` 0–1 | пунктирный контур (приоритет контура 1), борозда (контур + иконка) | на поверхности: иконка «↓» при v ≥0,15; под землёй: контур пунктир, alpha 0,4, борозда 12 px тёмная позади | 3/5 |
| `choke_pause` 0–3 с | иконка «⏸» + покачивание ±2 px без пульса (пульс занят `regen`) | только в состоянии `waiting` | 5 |
| `latency` 0–5 с | иконка «⏱» + свёрнутое тело `0,7r` | только в состоянии `dormant` у входа | 5 |
| `path_preference` −1–+1 | наклон жгутиков (движение) | наклон жгутиков 15°·v к предпочитаемой стороне; стрелка у входа в превью `build` | 4 |

**Права на каналы** (чтобы при 22 генах картинка не превращалась в кашу): **форму** (масштаб, доли, кольцо) меняют только `size`, `split_on_death`, `armor_shell`, `hp`; **паттерн** — только четыре гена с собственной зоной каждый (три фиксированных сектора одного базового кольца и диск для спор), поэтому три стойкости и споры сосуществуют без наложения, а положение сектора — второй канал дальтоник-дублирования; **контур** — один стиль по приоритету `burrow` > `camouflage` > `resist_signal`; **цвет/alpha/свет** — `camouflage`, `decoy` (белое гало — ахроматика); **движение** — `speed`, `path_preference`, `regen`, `mutability`, `toxin`, `swarm`, `tower_fear`, `group_size` (только 1 с после спавна); **иконки** — только `tower_fear`, `burrow`, `choke_pause`, `latency`, не более 2 (два с наибольшим v/range; при равенстве — меньший индекс гена). Палитра тела — четыре семантических цвета (стальной, янтарный, зелёный, фиолетовый) + ахроматика; цвет линии на теле не рисуется никогда (только UI и превью).

### 4.2 Правило нагрузки: ≤4 телесных канала + ≤2 иконки

Базовое тело (круг + внутренний диск + кольцо 1 px + 1 жгутик) — бесплатно. Сверх него рисуются не более 4 «телесных» каналов (слои 1–7) + не более 2 иконок; кандидаты — гены со значением выше порога «нет». Отбор детерминированный, по убыванию нормированного отклонения от дикого типа `|v − d| / range` внутри классов в порядке: (1) иконки; (2) форма (кольцо, доли, масштаб); (3) паттерны; (4) цвет/alpha и контур; (5) движение. Не вошедшее не рисуется, но остаётся в тултипе и в мини-фенотипе карты (там лимит не действует: карта показывает только ген карты). Проверка — тест на 64 геномах волны 20: медиана телесных каналов ≤3.

### 4.3 Порядок слоёв и сборка в PixiJS

Порядок детей контейнера существа: **тело → оболочка (кольцо) → паттерн → отростки → сердцевина (`nucleus`) → иконки поведения**. **Шлейф** живёт в отдельном контейнере `trails` под слоем существ, чтобы не перекрывать соседей; иконки — в контейнере `icons` над всеми существами (не масштабируются при зуме < 1,0).

```ts
// apps/game/src/render/pathogen.ts
export interface PathogenView { root: Container; key: number; lod: 0|1|2; tick(dtMs: number, s: CreatureState): void; }

const ctxCache = new Map<number, GraphicsContext>();      // LRU, cap 512
// quantizeForVisual — чистая функция ядра (packages/core), 22 корзины по таблице 4.1
export function buildPathogenView(g: Genome, pal: Palette, lod: 0|1|2): PathogenView {
  const q = quantizeForVisual(g);
  const key = fnv1a32(q);                                  // хэш квантованного генома
  let ctx = ctxCache.get(key);
  if (!ctx) { ctx = drawStatic(q, pal); ctxCache.set(key, ctx); }   // тело, кольцо, паттерны, доли, сердцевина
  const root = new Container();
  const body = new Graphics(ctx);                          // GraphicsContext разделяется между экземплярами
  root.addChild(body);
  const parts = lod < 2 ? buildDynamic(q, pal) : null;     // жгутики, пульс, гало — на экземпляр
  if (parts) root.addChild(parts.appendages, parts.nucleus);
  const icons = pickIcons(q, 2); iconLayer.attach(root, icons);
  return { root, key, lod, tick: (dt, s) => animate(parts, s, dt, lod) };
}
```

Псевдокод `drawStatic(q, pal)` в порядке слоёв:

```
drawStatic(q, pal):
  r = 10 * size(q)
  lobes = q.split_on_death == 0 ? [center] : lobeOffsets(q.split_on_death, r)   // 2–4 круга, перекрытие 40 %
  for each lobe: fillCircle(lobe, r, pal.enemy, alpha(q.camouflage))          // тело
  strokeRing(r, width(q.armor_shell), pal.enemyDark)                            // базовое кольцо
  fillSector(0–120°,   hexPattern,  fill(q.resist_kinetic),   pal.kinetic)     // паттерны
  fillSector(120–240°, ribPattern,  fill(q.resist_oxidative), pal.oxidative)
  fillSector(240–360°, dotPattern,  fill(q.resist_enzymatic), pal.enzymatic)
  fillCircle(center, diskRadius(q.hp) * r, saturate(pal.enemy, q.hp))          // внутренний диск
  drawSpots(q.spores)                                                            // пятна внутри диска
  outline = q.burrow ? dashed : q.camouflage ? soft : q.resist_signal ? darkSolid : thin
  strokeOutline(r, outline)
  if q.decoy: strokeHalo(r + haloOffset(q.decoy), alpha 0.25); drawSpikes(q.decoy)
  if q.champion: strokeOutline(r + 1, white); strokeOutline(r + 3, dark)
```

Кэш: за волну появляется ≤64 новых квантованных геномов + осколки/споры (фиксированные ключи) — промахов мало; `drawStatic` стоит ~0,2 мс. Мини-фенотипы карт используют тот же `GraphicsContext` в масштабе 2×.

### 4.4 LOD при 500 спрайтах

| LOD | Условие | Что рисуется |
|---|---|---|
| 0 | ≤120 существ на экране и зум ≥1,0 | всё: динамические части, пульс, капли, связи, шлейфы |
| 1 | 121–300 или зум 0,75–1,0 | статичный контекст + жгутики в 3 ключевых кадрах, без капель/пульса/связей; шлейф 1 сегмент |
| 2 | >300 или зум <0,75 | текстура из `RenderTexture`-атласа 2048² (ячейки 64 px, 1024 слота), `ParticleContainer` на нишу; иконки — отдельные частицы в `icons` |

Иконки поведения не отключаются ни на одном LOD (P-B). Атлас пересобирается только при появлении нового ключа; смена LOD — по гистерезису (±20 существ) раз в 500 мс, чтобы не мерцать. Целевой бюджет: 500 существ LOD2 + 40 башен + эффекты ≤ 4 мс кадра на интегрированной графике.

---

## 5. Промпты для генерации концептов

> **Только для концептинга и референсов.** Изображения из этого раздела служат для сверки палитры и языка форм до написания `Graphics`-кода. **В игру они не попадают**, в сборке их нет, хранятся вне репозитория игры (`docs/art/concepts/` в `.gitignore` сборки). В форме раскрытия ИИ Steam указывается «нет генеративного ИИ в рантайме» и «нет предгенерированного ИИ-контента в игре»; факт генерации концепт-референсов честно упоминается в devlog (GDD §20; ⚠ допущение PD10; решение об использовании генерации вообще — Q10, рекомендация «нет»).

Каждый промпт = `[STYLE-*]` (замороженный блок направления, копируется дословно) + `[PALETTE-*]` (HEX-роли) + предмет + `[NEG-ALL]`. Ракурс везде — **строго top-down 2D**; сетка 24×16; 16:9 для кадра поля, 1:1 для листов, 3:4 для карточки. Текст на изображении запрещён — подписи накладываются в SVG/CSS.

**NEGATIVE BLOCK `[NEG-ALL]`:** `no text, no letters, no watermark, no photorealism, no 3D render, no isometric, no perspective, no humans, no faces, no gore, no medical photography, no lens flare, no depth of field`

### 5.1 `infographic`

- **STYLE BLOCK `[STYLE-INFO]`:** `flat scientific infographic, warm off-white background #F7F4EE, tissue tiles #E4DCCB, thin 2px dark outlines #1E2430, flat fills, no gradients, no glow, top-down 2D, palette #1F6FB2 ally / #D9532B enemy / #159A8E accent / #B3261E danger, Kurzgesagt-like immune cells, Mini Metro clarity, clean vector look`
- **PALETTE BLOCK `[PALETTE-INFO]`:** `background #F7F4EE, tissue #E4DCCB, ally #1F6FB2, enemy #D9532B, danger #B3261E, ui #1E2430, accent #159A8E; damage colors: steel grey kinetic, amber oxidative, green enzymatic, violet slow field`

1. Ключевой кадр поля: `[STYLE-INFO] [PALETTE-INFO] top-down 2D tower defense game field on a 24x16 tile grid, a winding blood-vessel channel through beige tissue, two vessel entrances on the left, a pink 2x2 organ on the right, six polygonal blue immune-cell towers with thin dotted range rings, a swarm of small round orange pathogens with flagella moving along the channel, amber burst and green droplet effects, flat colors, 16:9 [NEG-ALL] no grid lines, no shadows`
2. Лист патогенов: `[STYLE-INFO] [PALETTE-INFO] reference sheet of 16 round orange pathogen variants on off-white, each a circle with an inner disk and a thin base ring divided into three sectors filled with hexagons, ribs or dots, some with two to four lobes, dashed or soft outlines, 1–4 flagella, white halo or purple droplet trail, arranged in a 4x4 grid, 1:1 [NEG-ALL] no labels, no arrows`
3. Лист башен: `[STYLE-INFO] [PALETTE-INFO] reference sheet of 12 blue immune-cell towers as simple polygons 24–28px style: circle with pseudopods, trilobed nucleus in circle, chain of three rings, circle with granules, six-ray star, spindle, toothed circle, circle with rhombus, circle with Y-shaped antibodies, concentric rings, bilobed nucleus with large granules, oval with a grid, 3x4 grid on off-white, 1:1 [NEG-ALL] no labels`
4. Карточка мутации: `[STYLE-INFO] [PALETTE-INFO] UI mockup of a single white card with a 2px soft shadow on off-white, a small amber gene icon at the top left, two small pathogen sprites side by side with a thin arrow between them where the right one has an amber-filled ring sector, a small horizontal bar chart below, a teal outlined button at the bottom, empty text placeholders as grey bars, 3:4 [NEG-ALL] no readable text`

### 5.2 `microscope`

- **STYLE BLOCK `[STYLE-MICRO]`:** `dark-field microscopy look, near-black background #070B12, bioluminescent organisms glowing from inside, cool cyan #3FC8FF allies, hot orange #FF6A3D pathogens, lime #B8FF57 accent, soft glow as 2–3 concentric strokes not blur, top-down 2D, Osmos and flOw mood, fluorescent GFP-green and DAPI-blue hints`
- **PALETTE BLOCK `[PALETTE-MICRO]`:** `background #070B12, tissue #13202C, ally #3FC8FF, enemy #FF6A3D, danger #FF2E5B, ui #DCE8F0, accent #B8FF57; damage: white-steel kinetic flash, amber oxidative halo, green enzymatic drop, violet slow nebula`

1. Поле: `[STYLE-MICRO] [PALETTE-MICRO] top-down 2D tower defense field on a 24x16 grid in dark-field microscopy: faint translucent background cells, a glowing blue vessel channel, dark tissue with a thin bright edge, a warm pulsing organ on the right, six glowing-outline immune towers, a swarm of hot orange pathogens with dark cores and glowing ring patterns, white kinetic flash lines, amber halos, green fluorescent droplets, a violet slow-field nebula, 16:9 [NEG-ALL] no bloom filter look, no stars`
2. Лист патогенов: `[STYLE-MICRO] [PALETTE-MICRO] reference sheet of 16 glowing orange pathogen variants on near-black, dark cores, thin glowing base ring with three sectors of hexagons, ribs or dots in steel, amber and green, lobed bodies, dashed outlines, flagella and short trails, 4x4 grid, 1:1 [NEG-ALL]`
3. Лист башен: `[STYLE-MICRO] [PALETTE-MICRO] reference sheet of 12 immune-cell towers as dark filled polygons with glowing cyan outlines: circle with pseudopods, trilobed nucleus, chain of three rings, granule circle, six-ray star, spindle, toothed circle, circle with rhombus, circle with Y antibodies, concentric rings, bilobed nucleus with granules, oval with a grid, 3x4 grid on near-black, 1:1 [NEG-ALL]`
4. Карточка: `[STYLE-MICRO] [PALETTE-MICRO] UI mockup of a dark blue glass card with a thin light border on near-black, a glowing amber gene icon, two pathogen sprites on black circles with an arrow, a single glowing amber progress bar, a lime outlined button with outer glow, grey placeholder bars for text, 3:4 [NEG-ALL] no readable text`

### 5.3 `sketchbook`

- **STYLE BLOCK `[STYLE-SKETCH]`:** `biologist's notebook, cream graph paper #F4ECD8 with faint 32px squares, ink outlines #2B4C8C for allies, red pencil #C4432B for pathogens, graphite #2B2B2B notes, yellow marker #E0A100 highlights, hand-drawn wobbly lines, pencil hatching fills at 45 degrees, Haeckel plate and Leeuwenhoek sketch mood, top-down 2D`
- **PALETTE BLOCK `[PALETTE-SKETCH]`:** `paper #F4ECD8, tissue #EADFC4, ink ally #2B4C8C, red pencil enemy #C4432B, danger #9C1C1C, graphite ui #2B2B2B, marker accent #E0A100; damage: comic hit star kinetic, orange marker blot oxidative, green ink blot enzymatic, violet hatched slow circle`

1. Поле: `[STYLE-SKETCH] [PALETTE-SKETCH] top-down 2D tower defense field drawn on graph paper 24x16 squares: a vessel channel as a double ink line, tissue as light pencil hatching, walls as dense cross-hatching, a hatched oval organ on the right, six ink-outlined immune cells with undercolored pencil fills, a swarm of red-pencil round pathogens with flagella, comic-style hit stars, orange marker blots, green ink blots, a violet hatched slow circle, 16:9 [NEG-ALL] no handwriting`
2. Лист патогенов: `[STYLE-SKETCH] [PALETTE-SKETCH] notebook plate of 16 red-pencil pathogen variants, ink outlines, base ring with three hatched sectors of hexagons, ribs or dots, lobed bodies, dashed outlines, flagella as pen strokes, small purple droplet trails, 4x4 grid on graph paper, 1:1 [NEG-ALL] no handwriting`
3. Лист башен: `[STYLE-SKETCH] [PALETTE-SKETCH] notebook plate of 12 immune-cell towers as ink contour drawings with pencil fills: circle with pseudopods, trilobed nucleus, chain of three rings, granule circle, six-ray star, spindle, toothed circle, circle with rhombus, circle with Y antibodies, concentric rings, bilobed nucleus with granules, oval with a grid, 3x4 grid on graph paper, 1:1 [NEG-ALL] no handwriting`
4. Карточка: `[STYLE-SKETCH] [PALETTE-SKETCH] UI mockup of a paper sticker with a folded corner on graph paper, a small ink gene icon, two ink pathogen circles with a hand-drawn arrow, one line highlighted with yellow marker, a paperclip-shaped button, grey placeholder bars for text, 3:4 [NEG-ALL] no readable text`

### 5.4 `bauhaus`

- **STYLE BLOCK `[STYLE-BAUHAUS]`:** `flat Bauhaus poster geometry, background #EDEAE3, tiles #D8D3C8, black blocks #141414, primary blue #1E4FD8 allies, primary red #E63B1F pathogens, yellow #F2B01E accent, circles triangles squares only, no outlines, flat offset shadows 2px black, Isotype pictogram feel, Herbert Bayer poster mood, top-down 2D`
- **PALETTE BLOCK `[PALETTE-BAUHAUS]`:** `background #EDEAE3, tissue #D8D3C8, ally #1E4FD8, enemy #E63B1F, ui and walls #141414, accent #F2B01E, danger = black-and-yellow stripe pattern (no extra color); damage: black wedge kinetic, yellow disc oxidative, black-green drop enzymatic, grey dotted slow circle`

1. Поле: `[STYLE-BAUHAUS] [PALETTE-BAUHAUS] top-down 2D tower defense field of large flat tiles on a 24x16 grid, black block walls, blue half-circle vessel entrances on the left edge, a red-and-black square organ with a circle inside on the right, six blue towers built from 2–3 primitive shapes, a swarm of red circles with black or white ring patterns, black wedge hits, yellow discs, black-green drops, a grey dotted slow circle, 16:9 [NEG-ALL] no outlines, no gradients, no texture`
2. Лист патогенов: `[STYLE-BAUHAUS] [PALETTE-BAUHAUS] poster sheet of 16 red circular pathogen figures on #EDEAE3, base ring divided into three sectors with black hexagons, black strokes or white dots, bodies of 2–4 overlapping circles, dashed black outlines on some, short black flagella strokes, 4x4 grid, 1:1 [NEG-ALL] no outlines on bodies, no gradients`
3. Лист башен: `[STYLE-BAUHAUS] [PALETTE-BAUHAUS] poster sheet of 12 blue tower compositions: circle with a cut-out sector, triangle on a circle, three squares on a diagonal, circle with a ring of dots, star of bars, long rectangle, toothed circle, rhombus, circle with a Y, concentric squares, two overlapping circles, a 3x3 grid, flat offset black shadows, 3x4 grid on #EDEAE3, 1:1 [NEG-ALL] no gradients`
4. Карточка: `[STYLE-BAUHAUS] [PALETTE-BAUHAUS] UI mockup of a white rectangular card with sharp corners and a black bar on top, a black gene pictogram, two red circles with an arrow where the right one has black strokes on one ring sector, a row of ten small Isotype figures with six crossed out, a yellow rectangular button, grey placeholder bars for text, 3:4 [NEG-ALL] no readable text, no rounded corners`

### 5.5 `pixel-lab`

- **STYLE BLOCK `[STYLE-PIXEL]`:** `16-bit pixel art, 32px sprites, limited 16-color palette in the spirit of Sweetie 16, background #1A1C2C, tiles #3B3A56 with 2-tone dithering, ally blue #41A6F6, pathogen orange #EF7D57, accent green #A7F070, crisp pixels, no anti-aliasing, Dr. Mario virus and Loop Hero density, top-down 2D`
- **PALETTE BLOCK `[PALETTE-PIXEL]`:** `background #1A1C2C, tissue #3B3A56, ally #41A6F6, enemy #EF7D57, danger #B13E53, ui #F4F4F4, accent #A7F070, wall #262B44, panel #333C57; damage: spark kinetic, 5-pixel explosion oxidative, green puddle enzymatic, blinking dotted slow circle`

1. Поле: `[STYLE-PIXEL] [PALETTE-PIXEL] top-down 2D pixel-art tower defense field on a 24x16 grid of 32px tiles, dithered tissue, bone-colored walls with pixel edges, animated-looking tube entrances on the left, a 64x64 pulsing organ on the right, six 32x32 blue tower sprites, a swarm of small orange pixel pathogens with 2-frame tails, spark hits, 5-pixel explosions, green puddles, a blinking dotted slow circle, 16:9 [NEG-ALL] no smooth shading, no blur`
2. Лист патогенов: `[STYLE-PIXEL] [PALETTE-PIXEL] pixel-art sprite sheet of 16 orange pathogens at 32x32 shown at 4x scale, body sizes 5 steps, 2–4 lobes, base ring of 1–5 pixels split into three sectors of hexagon, rib and dot patterns, dashed outlines, 1–4 pixel flagella, 4x4 grid on #1A1C2C, 1:1 [NEG-ALL] no anti-aliasing`
3. Лист башен: `[STYLE-PIXEL] [PALETTE-PIXEL] pixel-art sprite sheet of 12 blue immune towers at 32x32 shown at 4x: circle with pseudopods, trilobed nucleus, three rings, granule circle, six-ray star, spindle, toothed circle, circle with rhombus, circle with Y, concentric rings, bilobed with granules, oval with grid, each with a 2-frame shooting pose, 3x4 grid on #1A1C2C, 1:1 [NEG-ALL] no anti-aliasing`
4. Карточка: `[STYLE-PIXEL] [PALETTE-PIXEL] UI mockup of a dark panel with a 2px pixel border, a small pixel gene icon, two 32px pathogen sprites at 2x with a pixel arrow, a pixel bar chart, a green pixel button plate, grey placeholder bars instead of text, 3:4 [NEG-ALL] no readable text, no anti-aliasing`

**Проверка промпта перед запуском:** содержит ракурс `top-down 2D`, HEX палитры направления, замороженный блок стиля и `[NEG-ALL]`; результат сохраняется вне сборки и помечается в devlog как сгенерированный референс.

---

## 6. SVG-мокапы

Кодовые мокапы (только векторные примитивы и текст, без `<image>`, `<filter>`, `<script>` и внешних ссылок; ≤200 КБ на файл; проверка `xmllint --noout` в `scripts/check-svg.sh`). Все пять `mockup-*` используют одну раскладку `viewBox 0 0 1280 720`: верхний HUD («АТФ 162», «Волна 9/20», «Поколение 9», «Ядро 840/1000», «Сид #3A7F19C2», индикатор разнообразия 4 сегмента «H = 1,6 / 2,0»), поле 768×512 (`x 16–784, y 96–608`, 32 px/клетка), правая панель 464 px, нижняя полоса с таймером волны, «Готов», «×1 ×2», «⏸», «Досье». Композиция условна: панель карт показана как в `build`, поле — как в `wave`.

| Файл | Что показано |
|---|---|
| [`art/mockups/mockup-infographic.svg`](art/mockups/mockup-infographic.svg) | Биом `bloodstream` 24×16 по ASCII-карте GDD §5 (входы `(0,2)` и `(0,13)`, ядро 2×2 на `(21–22, 7–8)`, перемычки в столбцах 8 и 16); 4 прототипные башни: «Макрофаг» `macrophage` на `(4,1)`, «Нейтрофил» `neutrophil` на `(8,3)` с радиусом 1,75 кл., «Комплемент» `complement` на `(16,6)`, «Тучная клетка» `mast_cell` на `(6,12)` с полем R 2,0; рой из 16 патогенов по §4 (4 дикого типа, 3 «Огнестойкие», 3 «Бегуны», 2 «Панцирные», 2 «Роевые», 1 «Обходящий», 1 «Норный», 1 утечка в ядре); эффекты `kinetic`/`oxidative`/`enzymatic` и поле `signal`; легенда типов урона; панель трёх карт мутаций (GDD §9, примеры 1, 3, 4: «Огнестойкие», «Обходящие», «Панцирные») с мини-фенотипами «до → после»; полоса магазина из 6 башен стартового арсенала с ценами 100/120/140/90/130/40. Стиль: без сетки, выноски-подписи |
| [`art/mockups/mockup-microscope.svg`](art/mockups/mockup-microscope.svg) | То же содержимое; фон `#070B12`, свечение = 3 обводки alpha 0,35/0,2/0,1, панели `#0F1720` |
| [`art/mockups/mockup-sketchbook.svg`](art/mockups/mockup-sketchbook.svg) | То же; `<pattern>` штриховки для стенок и ткани, бледная клетка 32 px alpha 0,15, `stroke-linecap="round"`, подписи Caveat, углы карт «загнуты» |
| [`art/mockups/mockup-bauhaus.svg`](art/mockups/mockup-bauhaus.svg) | То же; без `stroke`, плоские смещённые тени 2 px, заголовки прописными, опасность — чёрно-жёлтые полосы на полосе HP |
| [`art/mockups/mockup-pixel-lab.svg`](art/mockups/mockup-pixel-lab.svg) | То же; `shape-rendering="crispEdges"`, фигуры на сетке 4 px (клетка = 8×8 «пикселей»), 16 цветов, Press Start 2P 10 px, пиксельный пунктирный круг замедления |
| [`art/mockups/phenotype-encoding.svg`](art/mockups/phenotype-encoding.svg) | Один патоген в масштабе 6× в четырёх наборах генов: A «Дикий тип» `wild_type`; B «Огнестойкие бегуны» `runner_fireproof` (`speed` 1,5, `resist_oxidative` 0,5, `group_size` 4); C «Панцирные» `armored_tank` (`armor_shell` 18, `hp` 2,2, `size` 1,4, `resist_kinetic` 0,45, `speed` 0,8); D «Норные роевые» `burrowing_swarm` (`burrow` 0,7, `swarm` 0,8, `split_on_death` 3, `toxin` 0,4, `camouflage` 0,3 — пятый канал не рисуется по правилу §4.2). Под каждым — таблица «ген = значение → что изменилось»; стрелки между колонками подписаны изменившимся каналом; внизу легенда «ген → канал → приоритет» из 22 строк. Стиль `infographic` |
| [`art/mockups/palette-infographic.svg`](art/mockups/palette-infographic.svg) | 7 свотчей 100×120 с HEX и ролью + 4 малых свотча семантического слоя (kinetic / oxidative / enzymatic / signal) + строка типографики: заголовок «Поколение 7 · линия „Обходящие“», текст «Патогены эволюционируют против вашей обороны / Pathogens evolve against your defense», моно «0123456789 АТФ 162 #3A7F19C2» |
| [`art/mockups/palette-microscope.svg`](art/mockups/palette-microscope.svg) | То же для `microscope` |
| [`art/mockups/palette-sketchbook.svg`](art/mockups/palette-sketchbook.svg) | То же для `sketchbook` |
| [`art/mockups/palette-bauhaus.svg`](art/mockups/palette-bauhaus.svg) | То же для `bauhaus`; свотч опасности — полосатый `<pattern>` |
| [`art/mockups/palette-pixel-lab.svg`](art/mockups/palette-pixel-lab.svg) | То же для `pixel-lab`; `crispEdges` |

Правило соответствия: любое изменение имени башни, текста карты или клетки биома в GDD требует правки мокапов в том же коммите — мокапы являются визуальной фикстурой канона, а не иллюстрацией.
