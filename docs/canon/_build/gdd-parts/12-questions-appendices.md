## 23. Открытые вопросы и журнал решений

> Дублируется в `ANTIGEN_OPEN_QUESTIONS.md`. Единственный источник правды по числам и именам — канон (C1–C26); любое изменение решения D проходит через этот журнал, а не через правку раздела. Столп P-C (честность): каждое допущение названо, у каждого есть «как изменить».

### 23.1 Открытые вопросы (Q)

Вопросы упорядочены по срочности; колонка «Что блокирует» — веха или эпик плана (см. §19), который нельзя закрыть без ответа. Все вопросы — к Денису; документ не делает допущений там, где стоит «не предполагается».

| id | Вопрос | Рекомендация | Что блокирует |
|---|---|---|---|
| Q14 | Занятость: полная (32 ч/нед) или частичная | Подтвердить до дня 1; при частичной — те же 743 ч, календарь 12 месяцев (Атлас, §5, «Сроки») | Фазу 0 целиком (модель времени §19) |
| Q1 | Юрисдикция, юридическое лицо, налоги, способ выплат Steam и itch | Выяснить до дня 5 фазы 0: без анкеты Steamworks нет страницы «coming soon» в день 13; варианты — ИП/самозанятость, компания в другой юрисдикции, издатель за долю; документ допущений не делает | День 13 фазы 0 (страница «coming soon»), E4.5, региональные цены (§21) |
| Q7 | Название EN «Antigen»: домен, бренд, совпадения в поиске Steam/itch | Проверить до дня 13; при конфликте — подзаголовок («Antigen: Selection Pressure», ⚠ допущение PD14) | День 13 фазы 0 |
| Q8 | Язык первичного сообщества: RU или EN | EN-first (Reddit/Steam), RU параллельно с тем же GIF | День 13 фазы 0, E4.6, региональная цена |
| Q6 | Телеметрия: простой endpoint или только экспорт JSON | (а) экспорт JSON вручную в фазе 0; (б) endpoint без PII к фазе 4; формат — §17 | День 12 фазы 0, E4.1–E4.2 |
| Q11 | Арт-направление: подтвердить `infographic` (или `bauhaus` по итогу GIF-теста) | `infographic`; A/B с `bauhaus` в дни 11–13 — переключение одним `palette.json` (~3 ч) | E1.6 (визуал v1), весь UI |
| Q10 | Использовать ли генерацию изображений для концептов | (а) нет — SVG-мокапы и Pixi-прототипы как концепты; при (б) — только референсы вне сборки и раскрытие по §20 | E1.6 |
| Q4 | Правило продажи 70 % и перестановки 15 % | Оставить 70/15 (D1, D2); проверить 60 и 80 % ботами в E2.9 | E2.9 (конвейер §18) |
| Q2 | Обёртка Steam: Electron или Tauri | Electron (D3); Tauri — только если размер сборки или безопасность станут требованием; ядро не меняется | E3.6 |
| Q3 | Цена раннего доступа и релиза 1.0 | $12,99 EA → $14,99 релиз (⚠ допущение PD5); верхняя полка $19,99 не обоснована без кампании (анти-цели §2) | E3.5 (страница), E4.5 |
| Q12 | Музыка: CC0-лупы, свой синтез или заказ 4 стемов | (а) CC0/CC-BY в фазе 3; (б) заказ — только при прохождении порога 3 000 вишлистов | E3.1 |
| Q5 | Сервер лидербордов: нужен ли, где хостить, стоимость | (а) только локальные в EA; (б) после EA минимальный endpoint с валидацией реплеев на том же ядре (D14); стоимость зависит от Q1 | После EA (бэклог), E4.5 |
| Q13 | Какой Steam Next Fest (окно месяца 5) и правило «один раз» | Регистрироваться сразу после открытия страницы; идти только с демо, прошедшим E4.1 | M4 (E4.1) |
| Q15 | Состав демо — утвердить, включая биом дня в демо | Таблица §21: все 22 гена, 6 башен, 20 волн, `daily` на биоме дня (`masterSeed % 3`, PD15) | E4.1 |
| Q9 | Объём мобильной версии | (б) минимум `bloodstream` + сид дня после стабилизации EA; в фазе 3 закладывать только тач-схему | После EA (Capacitor, D24) |

### 23.2 Журнал решений по умолчанию (D)

Решения приняты вместо вопросов; каждое можно откатить указанным способом. Колонка «Как изменить» — ручка в `tuning.json` или раздел GDD.

| id | Решение | Обоснование | Как изменить |
|---|---|---|---|
| D1 | Продажа возвращает 70 % | Стандарт жанра; оставляет цену ошибке, но позволяет пересобрать оборону под новый тип урона за 1–2 волны | `economy.sellRefund`; см. §11 |
| D2 | Перестановка стоит 15 % вложенного | Дешевле продажи, чтобы ответ «сдвинуть башню» был реальной опцией против `tower_fear`/`path_preference` | `economy.relocateFee` |
| D3 | Steam-обёртка — Electron (открытый вопрос Q2) | Один движок JS на всех платформах → один хэш; зрелый `steamworks.js`; надёжный Linux/Steam Deck | Переключить на Tauri в фазе 3; ядро не меняется |
| D4 | Арифметика — целочисленный fixed-point Int32, 1 клетка = 1024 | Точный хэш, нет NaN, одинаково во всех движках | Переход на float64 возможен до конца фазы 0; после — дорого |
| D5 | μ = 16, λ = 48 при популяции 64 | `floor(16/k)` = 5/4/3 элит на нишу при k = 3/4/5; 3 потомка на родителя; давление умеренное | `evolution.mu/lambda`; тесты свойств эволюции |
| D6 | Ниш 4 (3/5 по сложности), k-means по 17 признакам, стабильные id ниш | Атлас §5 фиксирует 4 кластера; k-means даёт дискретные линии для квот, карт и индикатора | `evolution.nicheCount/nicheShares`; `phenotypeFeature` в `genes.json` |
| D7 | 256 прогонов на поколение (64 × 4 сида), 1 поколение на волну | Попадает в 200–400 Атласа и в ≤3 с на M2 | `evolution.seeds`; лаборатория до 3 поколений |
| D8 | Стандартный забег 20 волн, боссы на 5/10/15/20 | Середина диапазона 15–25; 30–48 мин при досрочном «Готов». ⚠ Выше коридора 25–40 мин Атласа; рычаг — 16 волн (боссы 4/8/12/16) или `report` 8 с + потолок волны 90 с | `run.waves` |
| D9 | Стартовый капитал 300 АТФ | Две башни прототипа + резерв 80 | `economy.startAtp` |
| D10 | pnpm workspaces | Быстрые установки, строгие зависимости между пакетами | Любой менеджер; структура каталогов не меняется |
| D11 | Бюджет биомассы `B(w) = 100 + 25w + 2w²` | Полином, ×11 за 20 волн, сходится с экономикой | `biomass.b0/a/b` |
| D12 | Доход `40 + 8w` + убийства `trunc(Σ cost_killed / (8 × difficultyMult))` суммой за волну + бонус `15 + 2w` | ≥1 ответ на карту за волну с волны 7; резерв к в. 20 ≈ 2.9 ответа (1.8 при целевой утечке); делитель растёт с множителем биомассы — доход одинаков на всех сложностях | `economy.*` |
| D13 | Нет кроссовера в игре | Атрибуция требует одного родителя и ≤ `budget.genes` изменённых генов | Флаг `crossover` в лаборатории |
| D14 | Лидерборд по сиду — локальный; сервер — открытый вопрос (Q5) | Нет облачных зависимостей; сервер — только валидация реплеев | Endpoint в фазе 3 при наличии бюджета |
| D15 | Названия сложностей: Носитель / Вспышка / Пандемия | Биологическая эскалация без слов «лёгкий/сложный» | Строки локализации |
| D16 | Стартовый арсенал: 4 прототипных + `dendritic` + `fibroblast` | Детектор и стена нужны для чтения и ответа на обход с первого забега | `meta.unlockedByDefault` |
| D17 | Потолок адаптации `1.0 + 0.15w` (макс. 6.0) | Ранние волны мягкие; к в. 20 — до 4 нормированных единиц | `evolution.ceilingA/B` |
| D18 | Порог кластерной энтропии 0.6 от максимума с гистерезисом 1.15; вырождение — `H_pheno < 1.5` бита (из 6) или слияние центроидов < 150 ‰ четыре поколения подряд, детектор с поколения 6, гистерезис 1.2 | Атлас §5: «энтропия ≥ порога, иначе усиливается давление ниш»; детектор — по энтропии фенотипов (карточка 01, п. 18), не по балансу кластеров | `evolution.entropyThresholdRel/…/degenerateK` |
| D19 | Потолок волны 120 с (`bloodstream`, `mucosa`), 180 с (`lymph_node`); живые по потолку — «выжившие»; спавн входа ≤30 с | Ограничивает время забега; не наказывает утечкой за медленных; путь 76 клеток `lymph_node` помещается | `biomes[id].waveCapTicks`, `evolution.spawnInterval` |
| D20 | Код линии `AG1-` + base64url(53 байта) = 75 символов | Помещается в твит/чат; Int16 достаточно для промилле | Версия в первом байте |
| D21 | Веб-сборка ≤ 8 МБ gzip без аудио | Первый кадр ≤ 3 с на 4G для itch-демо | `size-limit` в CI |
| D22 | HP ядра 1000, восстанавливается до 1000 при входе в каждый `build`; урон утечки = `biomassCost` (делитель 1) | Летальная утечка за волну = ровно `1000 / B_eff` (121 % на в. 10, 72 % на в. 15, 48 % на в. 20 «Вспышки»); целевые утечки достижимы, поражение на поздних волнах возможно; без округления дешёвые штаммы не бьют больнее на единицу биомассы | `run.coreHp`, `run.coreHpRestore`, `economy.leakDamageDivisor` |
| D23 | Таймер строительства 60 с (75 с перед боссом), волны 1–2 без таймера; старт — после показа карт | Атлас §5: 60–90 с; игрок никогда не строит «вслепую» | `timers.build/buildBoss` |
| D24 | Срез объёма для EA: зоны (`fever_zone`, `inflammation`, `edema`), Capacitor, серверный лидерборд — после EA; `mutability` только в `evolve`; `latency` — кандидат на срез в фазе 2 | Атлас §5: EA 5–6 месяцев; «режь объём, а не качество ядра»; у каждого гена остаётся ≥1 контрмера | Вернуть в бэклог «После EA» |
| D25 | Пороги go/no-go после фазы 0: ≥70 % описывают адаптацию; ≥50 % второй забег; ≥2 % кликов или ≥300 вишлистов за 2 недели; 3 000 за 8 недель | Атлас §5 «Проверка интереса», §6 «Пороги после 14 дней» | Пересмотр только по итогам плейтестов №1–2 |
| D26 | `MutationCard.id` = `w{wave}-e{eliteIndex}`, поле `eliteIndex` 0–15 | Иначе `composeWave` не найдёт слот генома карты («карта = обещание») | §8 |
| D27 | 4 иммигранта при падении энтропии заменяют 4 худших среди 16 элит | Детерминированность и одинаковый хэш у всех реализаций | §8 |
| D28 | Порядок внутри тика: КА → движение → башни → смерти (осколки, затем спора) → утечка → хэш | От порядка зависит побитовый хэш и реплеи | §7, §17 |
| D29 | Fallback-триггер: аномалия ×3 за забег | Единый порог для §8, R1, дня 9 и E1.10 | §8, §22 |
| D30 | `B_eval` минимум 60 действует только при w ≤ 3 | Арифметика формулы `B(w)` | §8 |
| D31 | `select` возвращает элиту по убыванию приспособленности; эталон сопровождения для `decoy` — лучший геном той же ниши с `decoy = 0` из прошлой элиты | Сохраняет сигнатуры и делает правило 11 вычислимым | §8 |
| D32 | В `evaluate` входы групп назначаются из `rng.sim`; `rng.compose` — только для реальной волны | В оценке нет сида волны | §8 |
| D33 | `{sec}` в `T_SPEED`/`T_RESIST_SIGNAL` нормируется как в `T_CHOKE`: Δ`zoneTicksByTower` / (20 × count × seeds) | Единая нормировка телеметрии | §8 |
| D34 | `burrow`: существо, которому зарываться нельзя (метка, поле `interferon.b2`), ведёт flow-field «без барьера» | Иначе застревание перед `barrier` = аномалия | §5, §7 |
| D35 | `split_on_death` и `spores` у одного родителя — оба эффекта, порядок по D28 | Определённость обработки смерти | §7 |
| D36 | Два квантования фенотипа: `quantizeForNiche` (17 × 8 корзин, ядро) и `quantizeForVisual` (таблица §16, рендер) | Одно имя для двух функций расходилось бы по хэшу | §7, §9 |
| D37 | Внешние идентификаторы — с двоеточием: `tower:macrophage`, `upgrade:complement.a1`, `damage:interferon` | Единый формат в реплее, телеметрии, i18n, JSON контента | §6, §17, §24.3 |
| D38 | «Фаза 3» в таблицах башен/генов/вакцин = после раннего доступа; в тексте писать «после EA» | Убирает коллизию с плановой фазой 3 «полировка» | §6, §7, §10, §19 |

**Допущения производства (PD)** — приняты в §14–§21; откат — правкой соответствующего раздела.

| id | Допущение | Раздел |
|---|---|---|
| PD1 | Аудио-движок Howler.js за интерфейсом `AudioBus` | §15 |
| PD2 | Рекомендованное направление `infographic`, резерв `bauhaus` | §16 |
| PD3 | 32 продуктивных ч/нед; день фазы 0 = 6 ч | §19 |
| PD4 | Минимальный экран 960×540 CSS px | §14 |
| PD5 | Цена $12,99 EA → $14,99 релиз | §21 |
| PD6 | Состав демо по таблице §21 | §21 |
| PD7 | Плюрализация через `Intl.PluralRules`, суффиксы `_one/_few/_many/_other` | §14 |
| PD8 | В SVG-мокапах нет `<filter>`; свечение — обводками | §16 |
| PD9 | DOM-UI без фреймворка (vanilla TS + `<template>`) ради бюджета 8 МБ | §14 |
| PD10 | Форма Steam: «нет генеративного ИИ»; алгоритм описан открыто в описании и devlog | §20 |
| PD11 | Ценовая полка инди-TD/roguelite $9,99–$19,99 — наблюдение по витрине Steam, не данные Атласа | §21 |
| PD12 | Музыка: 90 BPM, ре минор, лупы по 8 тактов | §15 |
| PD13 | Мобильная цена $4,99–$6,99 | §21 |
| PD14 | Подзаголовок «Antigen: Selection Pressure» при конфликте имени | Q7 |
| PD15 | Демо содержит данные всех трёх биомов только для режима `daily` | §21 |
| PD16 | Порог go/no-go после Next Fest: ≥ 5 000 вишлистов суммарно или прирост ≥ ×1,5 за неделю фестиваля | §19 |
| PD17 | Матрицы Machado для симуляции дальтонизма в dev-сборке | §14 |

### 23.3 Процедура изменения

1. Новое решение получает следующий номер D (или PD) и строку с обоснованием и способом отката; старое не удаляется, а помечается «заменено Dn».
2. Число меняется в `tuning.json` → меняется `contentHash` → старые реплеи помечаются версией (см. §17). Изменение без прогона ночного конвейера (см. §18) не принимается.
3. Ответ на вопрос Q переносится в журнал как D с пометкой «ответ Дениса, дата».

---

## 24. Приложения

### 24.1 Глоссарий

Правило терминов для игрока: **штамм** — вся популяция патогенов текущего забега; **линия** — кластер/ниша (слово «ниша» — только в §8, лаборатории и коде); **чемпион** — одно существо («чемпион штамма», не «штамм-чемпион»); **ядро** — только орган игрока, ядро патогена — **сердцевина**; в описаниях улучшений и на картах используются только названия генов («оболочка», «стойкость», «живучесть»).

| Игровой термин (RU) | Биологический прототип | EN id |
|---|---|---|
| Ядро | орган (сердце/печень) | `core_organ` |
| Сосуд-вход | кровеносный/лимфатический сосуд | `spawn_vessel` |
| Ткань | паренхима | `tissue` |
| Стенка | соединительная ткань, кость | `wall` |
| Барьер (фибриновая стенка) | фибрин, коллаген | `barrier` / `fibroblast` |
| АТФ | аденозинтрифосфат, энергия клетки | `atp` |
| Биомасса | масса патогенной популяции | `biomass` |
| Штамм | вся популяция патогенов забега | `population` |
| Линия | клональная линия, кластер по фенотипу | `niche` |
| Ниша (только §8/лаборатория/код) | экологическая ниша, видообразование | `niche` |
| Чемпион | доминирующий клон | `champion` |
| Дикий тип | исходный генотип | `wild_type` |
| Поколение | поколение популяции | `generation` |
| Геном | набор из 22 генов | `genome` |
| Ген | наследуемый признак | `gene` |
| Фенотип | наблюдаемый облик и поведение | `phenotype` |
| Мутация | случайное изменение гена | `mutation` |
| Карта мутации | мутация, зафиксированная отбором | `mutation_card` |
| Разнообразие | генетическое разнообразие | `entropy` |
| Утечка | существо, дошедшее до ядра | `leak` |
| Стойкость (к фагоцитозу / огню / кислоте / замедлению) | устойчивость к типу воздействия | `resist_kinetic` / `resist_oxidative` / `resist_enzymatic` / `resist_signal` |
| Живучесть | запас прочности клетки | `hp` |
| Оболочка | капсула бактерии | `armor_shell` |
| Регенерация | восстановление | `regen` |
| Сердцевина | ядро/нуклеоид патогена | `nucleus` |
| Осколок | часть разделившегося патогена | `fragment` |
| Дробление | бинарное деление | `split_on_death` |
| Приманка | антигенная мимикрия | `decoy` |
| Маскировка | антигенное сокрытие | `camouflage` |
| Роение | коллективная миграция | `swarm` |
| Зарывание | инвазия в ткань | `burrow` |
| Обход зон | хемотаксис от угрозы | `tower_fear` |
| Пауза перед узким местом | накопление перед барьером | `choke_pause` |
| Предпочтение пути | тропизм | `path_preference` |
| Засада | латентная фаза, дремлющая инфекция | `latency` |
| Споры | эндоспоры (бактериальные) | `spores` |
| Токсин | экзотоксин | `toxin` |
| Изменчивость | мутагенез, скорость мутаций | `mutability` |
| Макрофаг | макрофаг, фагоцитоз | `macrophage` / `kinetic` |
| Нейтрофил | нейтрофил, окислительный взрыв | `neutrophil` / `oxidative` |
| Комплемент | система комплемента, МАК | `complement` / `enzymatic` |
| Тучная клетка | гистамин, воспаление | `mast_cell` / `signal` |
| NK-клетка | естественный киллер (перфорин) | `nk_cell` |
| Т-киллер | цитотоксический Т-лимфоцит (гранзимы) | `t_killer` |
| B-клетка | плазматическая клетка, антитела | `b_cell` / `marker` |
| Дендритная клетка | презентация антигена | `dendritic` |
| Интерферон | интерферон I типа | `interferon` |
| Эозинофил | эозинофил, антипаразитарный ответ | `eosinophil` |
| Т-хелпер | Т-хелпер, активация иммунных клеток | `t_helper` |
| Метка | опсонизация антителами | `marked` |
| Вакцина | вакцина/сыворотка | `vaccine` |
| Биопсия | взятие пробы ткани | `biopsy` |
| Лихорадка / Воспаление / Отёк (зоны) | системные реакции | `fever_zone` / `inflammation` / `edema` |
| Зона | зональный эффект 3×3 | `zone` |
| Аура | усиление соседних клеток | `aura` |
| Перестановка | перемещение башни | `relocate` |
| Стабилизация | авторские волны при сбое эволюции | `fallback` |
| Досье штамма | память об обороне игрока | `dossier` |
| Сид | начальное число ГСЧ | `seed` |
| Реплей | побитовое воспроизведение забега | `replay` |
| Ориентир | именованное место карты | `landmark` |
| Очки исследований | научные данные | `rp` |
| Кодекс линий | архив изолятов | `codex` |
| Код линии | сериализованный геном | `strain_code` |
| Лаборатория | наблюдение культуры | `lab` |

### 24.2 Формулы

Все числа стартовые, настраиваются симуляцией (см. §18). Все величины целые (Int32, промилле для долей), деление — `Math.trunc`; подробности и обоснования — в указанных разделах.

| Величина | Формула | Где |
|---|---|---|
| Бюджет биомассы волны | `B(w) = 100 + 25·w + 2·w²`; множитель сложности ×0.85 / ×1.0 / ×1.2 (`custom` 0.7–1.5) | §11 |
| Босс-волна (5, 10, 15, 20, …) | `B_eff = floor(1.5·B(w))` = `B(w)` популяции + чемпион `B_champ = floor(0.5·B(w))` = 137 / 275 / 462 / 700 | §12 |
| Чемпион | геном-лидер ниши-лидера; докупка `size → 2.0`, `armor_shell → 30`, остаток в `hp = 1 + (B_champ − cost)/8` (вниз до 0.1); потолок `hp×size` не действует | §12 |
| Стоимость существа | `cost = max(4, round(10 + Σ cost_i))`; осколок и спора — 4; урон ядру при утечке = `cost` | §7, §11 |
| Стоимость гена (обобщённая) | `cost_i = flat·[v > onlyAbove] + k·(v − offset)^pow` (`flat = 1, k = 0` для флаговых генов); частные случаи — таблица §24.4 | §7, §18 |
| Бюджет оценки | `B_eval = max(60, floor(B(w+1)/4))` (минимум действует при w ≤ 3); `n = max(1, floor(B_eval / cost))`; `cost ≤ floor(B_eval/2)` | §8 |
| Приспособленность | `fitness = clamp(4500·coreDamage_n + 2500·progress_n + 1500·lifetime_n + 1500·absorbed_n − penalty, 0, 10000)`; `coreDamage_n = min(1, damageToCore / (count × leakDamage))`, `progress_n = mean(maxPathFraction)`, `lifetime_n = mean(min(activeTicks, T_norm)/T_norm)`, `T_norm = waveCapTicks/2`, `absorbed_n = min(1, damageTaken / (count × HP × 2))`; `penalty` = 3000 «застрял» + 3000 «выжившие на потолке» + 10000 аномалия | §8 |
| Мутация | `k = 1 + rng.evo.int(budget.genes)`; `delta_i = U(−1,1) × amplitude × range_i × clamp(mutability, 0.5, 2.0)`, `\|delta_i\| ≤ amplitude × range_i` | §8 |
| Потолок адаптации | `Σ_i \|v_i − d_i\| / range_i ≤ ceiling(w) = min(6.0, 1.0 + 0.15·w)` | §8 |
| Энтропия кластеров | `H = −Σ_c p_c·log2 p_c` (‰ бит); порог `round(600·log2(k))` = 951 / 1200 / 1393 при k = 3 / 4 / 5; выход из мягких мер при `H ≥ 1.15 × порога` | §8, §9 |
| Энтропия фенотипов (вырождение) | `H_pheno = −Σ_key p_key·log2 p_key`, ключ = 17 признаков × 8 корзин, максимум 6000 ‰; вырождение при `H_pheno < 1500 ‰` или дистанция центроидов `< 150 ‰` четыре поколения подряд (с поколения 6); снятие при `≥ 1800 ‰` | §8 |
| Атрибуция карты | `score = gain × nicheShare × (1 + 0.5·isBehavior)`, `gain = fitness(child) − fitness(parent)` | §8, §9 |
| Доли ниш в волне | k = 3 → 45/33/22 %; k = 4 → 40/25/20/15 %; k = 5 → 35/25/18/12/10 %; `decoy` ≤ 40 % бюджета | §8 |
| Интервал спавна | `spawnIntervalTicks = clamp(600 / groupsOnEntrance, 10, 30)` | §8 |
| Урон удара | `hitDamage = max(1, trunc(base × mult_permille / 1000 × (1000 − resist_eff) / 1000) − armor_eff)`; `resist_eff = clamp(resist − markPenalty, 0, 800)`; `armor_eff = armor_shell` (kinetic/oxidative), `trunc(armor_shell/2)` (enzymatic), 0 при `complement.a1` | §6 |
| Периодический урон | `periodic = max(1, trunc(dps / 2 × mult_permille / 1000 × (1000 − resist_eff) / 1000))` раз в 10 тиков, без `armor_eff` | §6 |
| Цена клетки flow-field | `cost_k = base + slow_penalty + fear_penalty + route_penalty + edema_penalty`; `fear_penalty = trunc(tower_fear × expectedDamage / 4000)`, `route_penalty = trunc(6 × \|path_preference\| / 1000)` | §5 |
| Доход за волну | `base = 40 + 8·w`; `killReward = trunc((Σ cost_killed + trunc(0.15 × Σ cost_killed_in_aura)) × 1000 / (8 × difficultyMult_permille))`; бонус за 0 утечки `15 + 2·w` | §11 |
| Продажа / перестановка | продажа = `floor(0.70 × (cost + Σ upgrades))`; перестановка = `15 %` вложенного, улучшения сохраняются | §11 |
| Цена улучшений | значения — таблица §24.4; наблюдаемое правило: `ур.1 ≈ round10(0.55 × cost башни)` (не ниже 30), `ур.2 = 2 × ур.1`, ур. 2 требует ур. 1 той же ветки (⚠ допущение — описание таблицы, не генератор; исключения `fibroblast` 30/60, `t_helper` 100/200) | §6, §11 |
| Очки | `score = Σ_w floor(B_eff(w) × (1000 − leak_permille(w)) / 1000) × M + 20 × wavesCleared + coreHpLeft`, `M` = 0.8 / 1.0 / 1.3; `leak_permille = leakedBiomass × 1000 / spawnedBiomass` | §12 |
| Ежедневный сид | `masterSeed = FNV1a32("antigen-daily-" + YYYY-MM-DD)` (UTC); биом дня `masterSeed % 3`; сложность `outbreak` | §12 |
| Потоки ГСЧ | `sim = hash(master, "sim", wave, generation, j)`, `evo = hash(master, "evo", generation)`, `compose = hash(master, "compose", wave)` | §8, §17 |
| Очки исследований | +1 за 2 волны, +2 за убитого чемпиона, +3 за победу, +1 за новый фенотип (≤5), ×1.5 в `daily` | §13 |
| Деградация эволюции | `msPerRun = wallMs / runs`; `256 × msPerRun > 2500` → 128 прогонов; `128 × msPerRun > 3000` → 96; `96 × msPerRun > 4000` → fallback до конца забега | §8, §17 |

### 24.3 JSON-схемы контента

Схемы лежат в `packages/content/schema/`, данные — в `packages/content/data/`; проверка — Vitest с `ajv` на каждом PR (см. §17). Идентификаторы во всех JSON — с префиксом пространства (D37); человекочитаемые имена в JSON не хранятся — только ключи i18n (`tower.macrophage.name`, см. §14). Числовые эффекты записаны в промилле там, где в игре они проценты. Поля `effects[].kind` — открытый перечень строк, который ядро валидирует при загрузке (P2: «движок владеет состоянием» — неизвестный `kind` роняет загрузку контента, а не молча игнорируется).

#### tower.schema.json

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "antigen://schema/tower.schema.json",
  "title": "TowerData",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "damageType", "radius", "dps", "hitTicks", "hitDamage", "cost", "hp",
               "priority", "upgrades", "counters", "counteredBy", "prototype", "phase"],
  "properties": {
    "id": { "type": "string", "pattern": "^tower:[a-z][a-z0-9_]*$" },
    "damageType": { "type": "string", "enum": ["damage:kinetic", "damage:oxidative", "damage:enzymatic",
                    "damage:signal", "damage:interferon", "damage:barrier", "damage:marker"] },
    "radius": { "type": "number", "minimum": 0, "maximum": 8, "description": "клетки; 0 — стена" },
    "dps": { "type": "integer", "minimum": 0 },
    "hitTicks": { "type": "integer", "minimum": 0, "description": "тиков между ударами; 0 — удара нет (поле, аура, стена)" },
    "hitDamage": { "type": "integer", "minimum": 0 },
    "cost": { "type": "integer", "minimum": 1 },
    "hp": { "type": "integer", "minimum": 1, "description": "300 для башен; для fibroblast — HP барьера" },
    "priority": { "type": "string", "enum": ["first", "last", "highest_hp", "lowest_hp", "fastest",
                  "most_grouped", "marked_first", "unmarked_first", "none"] },
    "effects": { "$ref": "#/definitions/effects" },
    "upgrades": {
      "type": "object", "additionalProperties": false, "required": ["a1", "a2", "b1", "b2"],
      "properties": { "a1": { "$ref": "#/definitions/upgrade" }, "a2": { "$ref": "#/definitions/upgrade" },
                      "b1": { "$ref": "#/definitions/upgrade" }, "b2": { "$ref": "#/definitions/upgrade" } }
    },
    "counters": { "type": "array", "items": { "$ref": "#/definitions/geneId" }, "uniqueItems": true },
    "counteredBy": { "type": "array", "items": { "$ref": "#/definitions/geneId" }, "uniqueItems": true },
    "prototype": { "type": "boolean" },
    "phase": { "type": "integer", "enum": [0, 1, 2, 3], "description": "3 = после EA (D38)" }
  },
  "definitions": {
    "geneId": { "type": "string", "pattern": "^gene:[a-z][a-z0-9_]*$" },
    "effects": { "type": "array", "items": { "type": "object", "required": ["kind"],
                 "properties": { "kind": { "type": "string" } }, "additionalProperties": true } },
    "upgrade": { "type": "object", "additionalProperties": false, "required": ["id", "cost", "effects"],
                 "properties": { "id": { "type": "string", "pattern": "^upgrade:[a-z][a-z0-9_]*\\.(a|b)[12]$" },
                                 "cost": { "type": "integer", "minimum": 1 },
                                 "effects": { "$ref": "#/definitions/effects" } } }
  }
}
```

Пример `data/towers/macrophage.json` (значения из таблицы §24.4):

```json
{
  "id": "tower:macrophage",
  "damageType": "damage:kinetic",
  "radius": 2.5, "dps": 20, "hitTicks": 20, "hitDamage": 20, "cost": 100, "hp": 300,
  "priority": "first",
  "effects": [],
  "upgrades": {
    "a1": { "id": "upgrade:macrophage.a1", "cost": 60,  "effects": [{ "kind": "damage_mult_permille", "value": 500 }] },
    "a2": { "id": "upgrade:macrophage.a2", "cost": 120, "effects": [{ "kind": "chain_hit", "extraTargets": 1, "rangeCells": 0.5 }] },
    "b1": { "id": "upgrade:macrophage.b1", "cost": 60,  "effects": [{ "kind": "fire_rate_permille", "value": 400 }] },
    "b2": { "id": "upgrade:macrophage.b2", "cost": 120, "effects": [{ "kind": "radius_add", "value": 1 },
                                                                     { "kind": "damage_mult_vs_marked_permille", "value": 300 }] }
  },
  "counters": ["gene:speed", "gene:decoy"],
  "counteredBy": ["gene:resist_kinetic", "gene:armor_shell", "gene:swarm", "gene:camouflage"],
  "prototype": true, "phase": 0
}
```

#### gene.schema.json

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "antigen://schema/gene.schema.json",
  "title": "GeneData",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "index", "kind", "scale", "min", "max", "default", "cost",
               "phenotypeFeature", "requiresAny", "template", "visual", "prototype", "phase"],
  "properties": {
    "id": { "type": "string", "pattern": "^gene:[a-z][a-z0-9_]*$" },
    "index": { "type": "integer", "minimum": 0, "maximum": 21, "description": "позиция в Int32Array(22)" },
    "kind": { "type": "string", "enum": ["stat", "behavior", "meta"] },
    "scale": { "type": "integer", "enum": [1, 1000], "description": "1000 = промилле в Genome" },
    "min": { "type": "number" }, "max": { "type": "number" }, "default": { "type": "number" },
    "flagThreshold": { "type": "number", "description": "ниже — ген считается 0 (choke_pause, tower_fear, latency)" },
    "cost": {
      "type": "object", "additionalProperties": false, "required": ["k", "pow", "offset", "flat", "onlyAbove"],
      "properties": { "k": { "type": "number" }, "pow": { "type": "number" }, "offset": { "type": "number" },
                      "flat": { "type": "number" }, "onlyAbove": { "type": "number" },
                      "floor": { "type": "number", "description": "нижний предел возврата при v < default" } }
    },
    "sumConstraint": { "type": "object", "required": ["group", "max"],
                       "properties": { "group": { "type": "string" }, "max": { "type": "number" } } },
    "phenotypeFeature": { "type": "boolean", "description": "входит в 17 признаков k-means (D6)" },
    "requiresAny": { "type": "array", "minItems": 1, "uniqueItems": true,
                     "items": { "type": "string", "pattern": "^(tower|upgrade|vaccine|zone|action|biopsy):?[a-z0-9_.]*$" } },
    "template": { "type": "string", "enum": ["T_RESIST", "T_RESIST_SIGNAL", "T_SPEED", "T_HP", "T_STAT", "T_ROUTE",
                  "T_FEAR", "T_CHOKE", "T_BEHAVIOR_NEW", "T_ARMOR", "T_GROUP", "T_DECOY"] },
    "visual": { "type": "object", "required": ["layer", "priority"],
                "properties": { "layer": { "type": "string" }, "priority": { "type": "integer", "minimum": 1, "maximum": 5 } },
                "additionalProperties": true },
    "prototype": { "type": "boolean" },
    "phase": { "type": "integer", "enum": [0, 1, 2, 3] }
  }
}
```

Пример `data/genes/resist_oxidative.json` (`25·v²` → `k = 25, pow = 2`):

```json
{
  "id": "gene:resist_oxidative", "index": 3, "kind": "stat", "scale": 1000,
  "min": 0, "max": 0.8, "default": 0,
  "cost": { "k": 25, "pow": 2, "offset": 0, "flat": 0, "onlyAbove": 0 },
  "sumConstraint": { "group": "resist", "max": 1.6 },
  "phenotypeFeature": true,
  "requiresAny": ["tower:macrophage", "tower:complement", "vaccine:memory_serum", "upgrade:b_cell.a1"],
  "template": "T_RESIST",
  "visual": { "layer": "ring_sector", "sectorDeg": [120, 240], "pattern": "ribs", "priority": 2 },
  "prototype": true, "phase": 0
}
```

#### biome.schema.json

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "antigen://schema/biome.schema.json",
  "title": "BiomeData",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "width", "height", "map", "spawns", "core", "routeTagRules", "waveCapTicks", "lockedGenes", "landmarks", "unlock"],
  "properties": {
    "id": { "type": "string", "pattern": "^biome:[a-z][a-z0-9_]*$" },
    "width": { "type": "integer", "minimum": 16, "maximum": 32 },
    "height": { "type": "integer", "minimum": 12, "maximum": 24 },
    "map": { "type": "array", "items": { "type": "string", "pattern": "^[#.+SC]+$" },
             "description": "height строк по width символов: # wall, . tissue, + buildable, S spawn_vessel, C core_organ" },
    "spawns": { "type": "array", "minItems": 1, "maxItems": 3, "items": { "$ref": "#/definitions/cell" } },
    "core": { "type": "object", "required": ["x", "y"], "properties": { "x": { "type": "integer" }, "y": { "type": "integer" } },
              "description": "левый верхний угол блока 2×2" },
    "routeTagRules": { "type": "array", "items": { "type": "object", "required": ["tag"], "additionalProperties": false,
                       "properties": { "tag": { "type": "integer", "enum": [1, 2, 3] },
                                       "rows": { "$ref": "#/definitions/range" }, "cols": { "$ref": "#/definitions/range" } } } },
    "waveCapTicks": { "type": "integer", "enum": [2400, 3600] },
    "lockedGenes": { "type": "array", "items": { "type": "string", "pattern": "^gene:" }, "uniqueItems": true },
    "landmarks": { "type": "array", "items": { "type": "object", "required": ["id", "kind", "cells"], "additionalProperties": false,
                   "properties": { "id": { "type": "string", "pattern": "^[a-z][a-z0-9_]*$" },
                                   "kind": { "type": "string", "enum": ["route", "choke", "chamber"] },
                                   "cells": { "type": "array", "minItems": 1, "items": { "$ref": "#/definitions/rect" } } } } },
    "unlock": { "type": "object", "required": ["rp"], "properties": { "rp": { "type": "integer", "minimum": 0 },
                "requires": { "type": "string" } } }
  },
  "definitions": {
    "cell": { "type": "object", "required": ["x", "y"], "properties": { "x": { "type": "integer" }, "y": { "type": "integer" } } },
    "range": { "type": "array", "items": { "type": "integer" }, "minItems": 2, "maxItems": 2 },
    "rect": { "type": "object", "required": ["x0", "y0", "x1", "y1"], "additionalProperties": false,
              "properties": { "x0": { "type": "integer" }, "y0": { "type": "integer" }, "x1": { "type": "integer" }, "y1": { "type": "integer" } } }
  }
}
```

Пример `data/biomes/bloodstream.json` (карта и ориентиры — дословно из §5):

```json
{
  "id": "biome:bloodstream", "width": 24, "height": 16,
  "map": [
    "########################",
    "##++++++++++++++++++####",
    "S......................#",
    "##++++++++++++++++++.+##",
    "########+#######+###.###",
    "########+#######+###.###",
    "##++++++++++++++++++.+##",
    "#++++++++++++++++++..CC#",
    "#++++++++++++++++++..CC#",
    "##++++++++++++++++++.+##",
    "########+#######+###.###",
    "########+#######+###.###",
    "##++++++++++++++++++.+##",
    "S......................#",
    "##++++++++++++++++++####",
    "########################"
  ],
  "spawns": [{ "x": 0, "y": 2 }, { "x": 0, "y": 13 }],
  "core": { "x": 21, "y": 7 },
  "routeTagRules": [{ "tag": 1, "rows": [1, 3] }, { "tag": 2, "rows": [12, 14] }, { "tag": 3, "rows": [6, 9] }],
  "waveCapTicks": 2400,
  "lockedGenes": [],
  "landmarks": [
    { "id": "north_channel", "kind": "route",   "cells": [{ "x0": 1, "y0": 2, "x1": 22, "y1": 2 }] },
    { "id": "south_channel", "kind": "route",   "cells": [{ "x0": 1, "y0": 13, "x1": 22, "y1": 13 }] },
    { "id": "north_bridge",  "kind": "choke",   "cells": [{ "x0": 8, "y0": 4, "x1": 8, "y1": 5 }, { "x0": 16, "y0": 4, "x1": 16, "y1": 5 }] },
    { "id": "south_bridge",  "kind": "choke",   "cells": [{ "x0": 8, "y0": 10, "x1": 8, "y1": 11 }, { "x0": 16, "y0": 10, "x1": 16, "y1": 11 }] },
    { "id": "center_chamber","kind": "chamber", "cells": [{ "x0": 1, "y0": 6, "x1": 19, "y1": 9 }] },
    { "id": "core_gate",     "kind": "choke",   "cells": [{ "x0": 20, "y0": 2, "x1": 20, "y1": 13 }] }
  ],
  "unlock": { "rp": 0 }
}
```

#### vaccine.schema.json

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "antigen://schema/vaccine.schema.json",
  "title": "VaccineData",
  "type": "object",
  "additionalProperties": false,
  "required": ["id", "cost", "cooldownWaves", "durationWaves", "usableDuringWave", "effect", "answers", "unlock", "phase"],
  "properties": {
    "id": { "type": "string", "pattern": "^vaccine:[a-z][a-z0-9_]*$" },
    "cost": { "type": "integer", "minimum": 1 },
    "cooldownWaves": { "type": "integer", "minimum": 1, "maximum": 9 },
    "durationWaves": { "type": "integer", "minimum": 1, "maximum": 3 },
    "usableDuringWave": { "type": "boolean" },
    "effect": { "type": "object", "required": ["kind"], "properties": { "kind": { "type": "string" } }, "additionalProperties": true },
    "answers": { "type": "array", "minItems": 1, "items": { "type": "string", "pattern": "^gene:" }, "uniqueItems": true },
    "unlock": { "type": "object", "required": ["rp"], "properties": { "rp": { "type": "integer", "minimum": 0 }, "requires": { "type": "string" } } },
    "phase": { "type": "integer", "enum": [0, 1, 2, 3] }
  }
}
```

Пример `data/vaccines/opsonin_serum.json`:

```json
{
  "id": "vaccine:opsonin_serum",
  "cost": 140, "cooldownWaves": 3, "durationWaves": 1, "usableDuringWave": true,
  "effect": { "kind": "mark_all_on_spawn", "removesDecoy": true },
  "answers": ["gene:camouflage", "gene:decoy", "gene:resist_kinetic", "gene:resist_oxidative", "gene:resist_enzymatic"],
  "unlock": { "rp": 4 },
  "phase": 1
}
```

#### fallback-wave.schema.json

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "antigen://schema/fallback-wave.schema.json",
  "title": "FallbackWaves",
  "type": "object",
  "additionalProperties": false,
  "required": ["version", "presets", "waves"],
  "properties": {
    "version": { "type": "integer", "minimum": 1 },
    "presets": {
      "type": "object",
      "description": "имя пресета → отклонения генов от дикого типа (в единицах гена)",
      "propertyNames": { "enum": ["wild_type", "runner", "tank", "acid", "burrower", "swarm", "decoy"] },
      "additionalProperties": { "type": "object", "additionalProperties": { "type": "number" },
                                "propertyNames": { "pattern": "^gene:[a-z][a-z0-9_]*$" } }
    },
    "waves": {
      "type": "array", "minItems": 1,
      "items": {
        "type": "object", "additionalProperties": false,
        "required": ["wave", "groups", "mutationPool", "cardsFrom"],
        "properties": {
          "wave": { "type": "integer", "minimum": 1 },
          "groups": { "type": "array", "minItems": 1, "items": { "type": "object", "additionalProperties": false,
                      "required": ["preset", "count"],
                      "properties": { "preset": { "type": "string", "enum": ["wild_type", "runner", "tank", "acid", "burrower", "swarm", "decoy"] },
                                      "count": { "type": "integer", "minimum": 1 } } } },
          "mutationPool": { "type": "array", "minItems": 1, "items": { "type": "string", "pattern": "^gene:" }, "uniqueItems": true },
          "cardsFrom": { "type": "string", "const": "pool" }
        }
      }
    }
  }
}
```

Пример `data/waves-fallback.json` (фрагмент; значения пресетов — ⚠ допущение, сумма биомассы волны 7 = 12×15 + 8×10 + 3×24 = 332 ≤ B(7) = 373):

```json
{
  "version": 1,
  "presets": {
    "wild_type": {},
    "runner":    { "gene:speed": 1.3 },
    "tank":      { "gene:hp": 2.0, "gene:armor_shell": 10 },
    "acid":      { "gene:resist_enzymatic": 0.6 },
    "burrower":  { "gene:burrow": 0.6 },
    "swarm":     { "gene:swarm": 0.8, "gene:group_size": 6 },
    "decoy":     { "gene:decoy": 0.7 }
  },
  "waves": [
    { "wave": 7,
      "groups": [{ "preset": "runner", "count": 12 }, { "preset": "wild_type", "count": 8 }, { "preset": "tank", "count": 3 }],
      "mutationPool": ["gene:speed", "gene:resist_oxidative", "gene:tower_fear"],
      "cardsFrom": "pool" }
  ]
}
```

### 24.4 Полные таблицы башен и генов

Точная копия канона; служебные пояснения (типы урона, приоритеты, конвейер урона, нормализация генома) — в §6 и §7. Колонка «Фаза»: 0 — прототип, 1 — вертикальный срез, 2 — контент, 3 — после EA (D38). Id улучшений — `<tower>.<a|b><1|2>` (во внешних форматах — `upgrade:<tower>.<a|b><1|2>`, D37).

#### Башни (12)

Все числа стартовые, настраиваются симуляцией (см. §18).

| id | RU · прототип | Урон | R | DPS | Цена | Ветка A (ур.1 / ур.2, цена) | Ветка B (ур.1 / ур.2, цена) | Приоритет | Контрит гены | Контрится генами | Прото | Фаза |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `macrophage` | Макрофаг · фагоцит | `kinetic` | 2.5 | 20 (1 удар/с) | 100 | «Гигантская клетка»: +50% урона (60) / удар задевает 2-ю цель в 0.5 кл. (120) | «Быстрый фагоцитоз»: +40% скорострельности (60) / +1 R, +30% по меченым (120) | `first` | `speed`, `decoy` (дёшев, много) | `resist_kinetic`, `armor_shell`, `swarm`, `camouflage` | **да** | 0 |
| `neutrophil` | Нейтрофил · окислительный взрыв | `oxidative` | 1.75 | 12 DPS площадью R 0.75 (удар 12 раз в 20 тиков) + горение 4 DPS 3 с | 120 | «Дегрануляция»: горение 8 DPS (70) / R +0.5, игнорирует 20% стойкости (140) | «NET-ловушка»: при убийстве липкое пятно −30% скорости 3 с (тип `signal`) (70) / пятно наносит 5 DPS (140) | `most_grouped` | `group_size`, `swarm`, `split_on_death`, `spores` (добивает споры 20 HP на месте смерти), `choke_pause` | `resist_oxidative`, `tower_fear`, `speed`, `size` | **да** | 0 |
| `complement` | Комплемент · белковый каскад | `enzymatic` | 4.0 | 16 (снаряд раз в 20 тиков) | 140 | «МАК»: пробитие оболочки 100% (80) / +50% урона по `armor_shell` > 0 (160) | «Опсонизация»: попадание метит на 2 с (80) / снаряд перескакивает на 2-ю цель (160) | `highest_hp` | `armor_shell`, `burrow`, `hp`, `latency` (дальнобойность), `regen` (залповый урон 16 против ≤4 HP/с) | `resist_enzymatic`, `swarm`, `decoy` | **да** | 0 |
| `mast_cell` | Тучная клетка · гистамин | `signal` | 2.0 | 0; поле −35% скорости | 90 | «Гистаминовый шторм»: −50% (50) / R +1 (100) | «Лейкотриены»: в поле +10% получаемого урона (50) / поле 3 DPS `oxidative` (100) | — | `speed`, `group_size` (сбивает в кучу под AoE), `size`, `regen` (B1: +10% урона) | `resist_signal`, `tower_fear`, `burrow` | **да** | 0 |
| `nk_cell` | NK-клетка · естественный киллер | `kinetic` (залп) | 4.0 | 30 (90 урона одним ударом раз в 3 с) | 180 | «Перфорин»: пробивает поры — +60% урона (100) / добивает цель ≤15% HP (200) | «Патруль»: R +1.5 (100) / игнорирует `camouflage` (200) | `highest_hp` | `hp`, `size`, `regen`, `armor_shell` (большой удар) | `swarm`, `group_size`, `decoy`, `camouflage`, `resist_kinetic` | нет | 1 |
| `t_killer` | Т-киллер · цитотоксический лимфоцит | `enzymatic` | 3.0 | 22 (удар раз в 20 тиков); ×2 по меченым | 200 | «Гранзимы»: ×2.5 по меченым (110) / убийство меченого метит 2 соседей (220) | «Клональная экспансия»: +15% скорострельности за 5 убийств в волне, до +90% (110) / R +1 (220) | `marked_first` | `decoy`, `camouflage` (с меткой), `hp` | `resist_enzymatic`, немеченый `swarm` | нет | 2 |
| `b_cell` | B-клетка · антитела | `marker` | 3.5 | 4; метка 1 цель/0.5 с на 4 с | 150 | «Аффинное созревание»: метка −25% всех стойкостей (80) / метка до конца волны (160) | «Нейтрализация»: меченые теряют `toxin` и `spores` (80) / меченые `decoy` теряют приманку (160) | `unmarked_first` | `camouflage`, `decoy` (B2), `resist_*` (A1), `toxin` (B1), `spores` (B1), `burrow` (меченые не зарываются) | `swarm`, `speed` (меток не хватает) | нет | 1 |
| `dendritic` | Дендритная клетка · детектор | `marker` | 3.0 | 2; метка 1 цель/с | 130 | «Презентация антигена»: раскрывает геном 2 линий (70) / всех линий + число существ (140) | «Миграция»: R 3.0 → 3.5, метка 1 цель/0.5 с (как у B-клетки) (70) / показывает дополнительную карту мутации (5-я на босс-волнах) (140) | `unmarked_first` | `camouflage`, `mutability` (информация), `latency`, `decoy` (метка + приоритет `marked_first` у соседней башни), `path_preference` (информация) | `toxin`, `swarm` | нет | 1 |
| `interferon` | Интерферон · противовирусное поле | `interferon` | 2.5 | 0; в поле `regen` = 0, +15% получаемого урона | 140 | «Противовирусное состояние»: в поле нет `split_on_death` и `spores` (80) / +25% уязвимость (160) | «Широкое поле»: R +1 (80) / в поле нельзя зарыться; зарывшееся существо, вошедшее в поле, всплывает на следующем тике и не может зарыться следующие 12 клеток (160) | — | `regen`, `split_on_death`, `spores`, `burrow` (B2) | `speed`, `latency`, `toxin` | нет | 2 |
| `fibroblast` | Фибробласт · фибриновая стенка | `barrier` | — | 0; HP 400 | 40 | «Коллаген»: HP 800 (30) / HP 1600, иммунитет к `toxin` (60) | «Рубец»: касающиеся −30% скорости (тип `signal`) (30) / 5 DPS `kinetic` касающимся (удар раз в 20 тиков) (60) | — | `speed`, `path_preference`, `tower_fear` (формирует коридоры), `resist_signal` (удлиняет путь без замедления) | `toxin`, `burrow` | нет | 1 |
| `eosinophil` | Эозинофил · антипаразитарный ответ | `oxidative` | 3.0 | лужа R 1.0, 10 DPS 4 с, раз в 4 с; +60% по `size` ≥ 1.4 | 160 | «Пероксидаза»: +50% урона лужи (90) / лужа 8 с (180) | «Главный основной белок»: в луже `regen` = 0 на 4 с (90) / в луже −30% скорости (тип `signal`) (180) | `highest_hp` | `size`, `hp`, `regen`, `choke_pause` (стоящие в луже) | `resist_oxidative`, `speed`, `tower_fear` | нет | 2 |
| `t_helper` | Т-хелпер · центр активации | `signal` (аура) | 2.5 | 0; башни в ауре +20% урона, +10% скорострельности | 170 | «Герминативный центр»: +35% урона (100) / башни в ауре +1 R (200) | «Рекрутирование»: +15% АТФ за убийства в ауре (100) / башни в ауре игнорируют `camouflage` (200) | — | усиливает всё; `hp`, `armor_shell` через урон | `toxin` (узел — цель), `tower_fear` (обход кластера) | нет | 2 |

#### Гены (22)

Все числа стартовые, настраиваются симуляцией (см. §18). `Genome = Int32Array(22)`, порядок индексов = порядок таблицы; непрерывные гены — в промилле, целочисленные — как есть. Дикий тип: HP 40, скорость 1.2 кл/с (61 ед./тик), стоимость 10 биомассы. Стоимость существа `cost = max(4, round(10 + Σ cost_i))`; `v` — значение гена, `d` — умолчание.

| # | id | RU | Тип | Диапазон · по умолчанию | Стоимость (биомасса) | Эффект в симуляции | Визуальное проявление | Контрмера (id) | Взаимодействия | Подсказка игроку | Прото | Фаза |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | `speed` | Скорость | stat | 0.6–2.0 · 1.0 | `15·(v−1)` (при v<1 — возврат до −6) | скорость = 61·v ед./тик | Длина и число жгутиков (1–4), длина шлейфа | `mast_cell`, `fibroblast` (удлинить путь), `edema` | ×`size^−0.35`; в поле `mast_cell` ×(1−0.35·(1−resist_signal)) | — | **да** | 0 |
| 1 | `hp` | Живучесть | stat | 0.5–4.0 · 1.0 | `8·(v−1)` (при v<1 — возврат до −4) | HP = 40·v·size | Толщина внутреннего диска | `nk_cell`, `complement`, `eosinophil`, `adjuvant` | умножается на `size`; `regen` абсолютный, не масштабируется hp/size | — | **да** | 0 |
| 2 | `resist_kinetic` | Стойкость к фагоцитозу | stat | 0–0.8 · 0 | `25·v²` | урон kinetic ×(1−v) | Сектор кольца 0–120°: серо-синие шестиугольники, заполнение сектора = v | `neutrophil`/`complement` (сменить тип), `memory_serum`, `b_cell.a1` | Σ трёх стойкостей ≤ 1.6 | — | **да** | 0 |
| 3 | `resist_oxidative` | Стойкость к огню | stat | 0–0.8 · 0 | `25·v²` | урон oxidative ×(1−v); горение ×(1−v) | Сектор кольца 120–240°: оранжево-красные рёбра, заполнение = v | `macrophage`/`complement`, `memory_serum`, `b_cell.a1` | Σ стойкостей ≤ 1.6 | — | **да** | 0 |
| 4 | `resist_enzymatic` | Стойкость к кислоте | stat | 0–0.8 · 0 | `25·v²` | урон enzymatic ×(1−v) | Сектор кольца 240–360°: зелёные точки, заполнение = v | `macrophage`/`neutrophil`, `memory_serum`, `b_cell.a1` | Σ стойкостей ≤ 1.6 | — | **да** | 0 |
| 5 | `group_size` | Группировка | stat | 1–8 · 2 (целое) | 0 | группа из `v` существ спавнится с интервалом 0.25 с (0.15 с при `swarm` > 0.5) | Линии-связи между членами группы в момент спавна (гаснут через 1 с); на теле нет | `neutrophil`, `mast_cell`, `eosinophil` | со `swarm` держит строй; с `choke_pause` собирается у узкого места | — | **да** | 0 |
| 6 | `path_preference` | Предпочтение пути | behavior | −1–+1 · 0 | 0 | вход группы при спавне (`rng.compose`): 2 входа — P(A) = (1−v)/2, P(B) = (1+v)/2; 3 входа — P(A) = (1−v)/3, P(C, центр) = 1/3, P(B) = (1+v)/3; штраф 6·\|v\| на клетках с тегом противоположного маршрута (v<0 → тег 2, v>0 → тег 1); теги 0 и 3 без штрафа; при 1 входе ген в `lockedGenes` биома (не мутирует, не стоит) | Стрелка-указатель маршрута у входа в превью; жгутики смещены к предпочитаемой стороне (наклон 15°·v) | `action.relocate` (перестроить нужный маршрут), `chemokine_gradient`, `dendritic` (информация) | с `tower_fear` — обход | «Предпочитают {route_name}: там утекало больше» | **да** | 0 |
| 7 | `choke_pause` | Пауза перед узким местом | behavior | 0–3.0 с · 0 | 1 при v ≥ 0.3 с (ниже — ген считается 0) | КА: `moving → waiting` при входе в клетку, у которой следующая по полю клетка имеет ≤2 проходимых соседей (8-связность) и <3 союзниками в 1.5 кл.; `waiting → moving` через v с или при ≥3 союзниках; `waiting` не чаще 1 раза на 6 клеток | Иконка «пауза» над телом, лёгкое покачивание на месте (без пульса) | `eosinophil` (лужа в узком месте), `neutrophil`, `fever_zone` | с `group_size` и `swarm` синхронный прорыв | «Ждут друг друга перед узким местом и прорываются группой — площадной урон у прохода» | **да** | 0 |
| 8 | `armor_shell` | Оболочка | stat | 0–30 · 0 (целое) | `0.6·v` | урон за удар −v (мин. 1) — только прямые попадания (C4); периодический урон оболочку игнорирует; enzymatic игнорирует 50% оболочки (100% с `complement.a1`) | Толщина базового кольца: 1 px + v/6 px (форма) | `complement`, `nk_cell` (крупный удар), `t_killer`, `neutrophil` (горение игнорирует оболочку) | сильна против частых слабых ударов (`macrophage` B) | — | нет | 1 |
| 9 | `size` | Размер | stat | 0.7–2.0 · 1.0 | `8·(v−1)` (при v<1 — возврат до −2.4) | HP ×v; скорость ×v^−0.35 (таблица из 14 множителей в промилле; v округляется к ближайшему 0.1: индекс = round((v − 0.7)/0.1)); радиус попадания под AoE +0.25·(v−1) | Масштаб спрайта (форма, приоритет 1) | `eosinophil` (+60% по `size` ≥ 1.4), `nk_cell`, `mast_cell` | с `hp` — потолок hp×size ≤ 6.0 (чемпион — без потолка, C7) | — | нет | 1 |
| 10 | `regen` | Регенерация | stat | 0–4 HP/с · 0 | `3·v` | +v HP каждые 20 тиков вне поля `interferon` (v в промилле → накапливать в промилле HP, начислять целую часть); абсолют, не масштабируется hp/size | Пульсация сердцевины | `interferon`, `nk_cell` (залп), `complement` (залп 16), `mast_cell.b1`, `eosinophil.b1`, `fever_zone` | обнуляется `interferon`; не действует у осколков | — | нет | 1 |
| 11 | `resist_signal` | Стойкость к замедлению | stat | 0–0.8 · 0 | `10·v` | все эффекты скорости типа `signal` ×(1−v): поле `mast_cell`, NET, «Рубец» B1, лужа `eosinophil.b2`, `fever_zone`, `edema` (только компонент скорости; +10 к цене клеток не режется); `slow_penalty` ×(1−v) | Тёмный сплошной контур (приоритет контура 3) | `mast_cell.b1`/`mast_cell.b2` (урон в поле), `fibroblast` (удлинение пути), `edema` (цена клеток) | — | — | нет | 1 |
| 12 | `tower_fear` | Обход зон | behavior | 0–1.0 · 0 | 1 при v ≥ 0.1 | `fear_penalty` в flow-field (C3) | Пунктирный шлейф + иконка «обход» | `fibroblast` (закрыть обход), `chemokine_gradient`, `interferon`+`t_killer` (поле без урона не пугает) | с `path_preference`; в `lymph_node` бесполезен | «Огибают зоны огня: закройте обход стеной или поставьте башню там, где они идут» | нет | 1 |
| 13 | `decoy` | Приманка | behavior | 0–1.0 · 0 | `6·v` | utility: `score += 100·v` у башен, у которых приманка в радиусе и другая кандидатка не далее 2·v кл. от приманки (иначе 0); слагаемое = 0 **только** у башни с приоритетом `marked_first`, у которой в радиусе есть ≥1 меченая цель (без меченых целей приманка действует на любой приоритет — иначе бесплатный `unmarked_first` контрил бы ген без единой метящей башни) | Белое гало 2 px за контуром + удлинённые шипы (свет/форма, приоритет 3) | `dendritic` + `action.priority_marked_first`, `b_cell.b2`, `t_killer`, `opsonin_serum` | доля бюджета волны у геномов с `decoy` > 0 ≤ 40% (`composeWave`); обычная метка приманку не снимает — снимают `b_cell.b2` и `opsonin_serum`; башни с `marked_first` при наличии меченых целей в радиусе приманку игнорируют; в `evaluate` оценивается смешанной группой (правило 11) | «Приманки оттягивают выстрелы: метьте цели и ставьте приоритет «Сначала меченые»» | нет | 2 |
| 14 | `swarm` | Роение | behavior | 0–1.0 · 0 | `2·v` | utility: скорость ×(1+0.1·v) при ≥3 союзниках в 1.5 кл.; сдвиг к центроиду группы ≤ speed/2 ед./тик, только по компоненте, перпендикулярной направлению поля, и только если целевая клетка проходима для класса (иначе 0); интервал спавна 0.15 с при v > 0.5 | Плотный строй, тонкие линии-связи между членами группы | `neutrophil`, `mast_cell.b2`, `inflammation` | с `group_size`; штрафуется у синусов `lymph_node` | «Идут плотным строем и быстрее: площадной огонь бьёт всех сразу» | нет | 2 |
| 15 | `burrow` | Зарывание | behavior | 0–1.0 · 0 | `8·v` | КА: `surface → underground`, если (следующая клетка имеет `expectedDamage` > 30 **или** следующая клетка по полю = `barrier`) **и** кулдаун готов (макс. 1 раз/12 клеток) **и** существо не помечено **и** не в поле `interferon.b2`; под землёй max(3·v с, время прохода 1 клетки на ×0.6): kinetic/oxidative не попадают и не выбирают цель, enzymatic ×1, скорость ×0.6, проходит `barrier`, **не** `wall`/`tower`; `→ surface` по таймеру (если таймер истёк в клетке `barrier` — остаётся `underground` до входа в первую клетку, не являющуюся `barrier`; у существа хранится `lastSurfaceCell` — последняя клетка поверхности) или при входе в поле `interferon.b2` (затем запрет зарываться 12 клеток); поле «с барьером» используется только пока кулдаун готов (C3) | Пунктирный контур (приоритет контура 1), тело «уходит» под ткань, след-борозда + иконка | `complement`, `interferon.b2`, `b_cell` (меченые не зарываются) | с `latency`: действует только после выхода из `dormant` (переход `dormant → moving` сбрасывает счётчик 12 клеток) | «Ныряют под ткань, когда впереди много урона: кинетика и огонь не достают, кислота — да» | нет | 2 |
| 16 | `split_on_death` | Дробление | behavior | 0–3 · 0 (целое) | `5·v` | при смерти вне поля `interferon.a1` спавнит v осколков: `hp_frag = max(1, trunc(maxHp_parent / 4))` (без повторного умножения на size), `speed_frag = trunc(speed_parent × 1300 / 1000)` (без множителя size), `size_frag = 0.7` (нижняя граница таблицы C13 — только масштаб спрайта и радиус под AoE); наследуют `resist_*`, `armor_shell`, `resist_signal`; поведенческие гены, `regen`, `spores`, `toxin`, `mutability` = 0; не делятся; `biomassCost` осколка = 4, урон ядру 4; при смерти родителя в `underground` осколки появляются в его `lastSurfaceCell` (если её нет — не появляются) | Тело из 2–4 долей (форма) | `neutrophil`, `interferon.a1`, `sporicide` | осколки не наследуют `spores`, `toxin`, `regen` | «При смерти распадаются на осколки: добивайте площадным огнём» | нет | 2 |
| 17 | `camouflage` | Маскировка | behavior | 0–1.0 · 0 | `6·v` | башня захватывает цель с задержкой 1.5·v с (30·v тиков); таймер захвата ведётся per (башня, существо) и не сбрасывается при временном переключении на другую цель; истёкший таймер сохраняется до конца волны; метка снимает; `nk_cell.b2`/`t_helper.b2` игнорируют | Полупрозрачность (alpha 0.5), мягкий контур (приоритет контура 2) | `b_cell`, `dendritic`, `opsonin_serum`, `inflammation` | с `decoy` — приманка видна всегда | «Башни замечают их с задержкой: метка снимает маскировку» | нет | 2 |
| 18 | `spores` | Споры | behavior | 0–1.0 · 0 | `5·v` | при смерти с вероятностью v (`rng.sim`) остаётся спора: 20 HP, неподвижна, `biomassCost` 4, урон ядру 4 (при смерти в `underground` — в `lastSurfaceCell`, если её нет — не остаётся); через 6 с вылупляется существо с 30% HP без `spores`; в поле `interferon.a1` не остаётся | Пятна на теле (паттерн) | `neutrophil` (добивает 20 HP на месте смерти), `b_cell.b1`, `interferon.a1`, `sporicide` | не с осколками | «Оставляют споры, из которых вылупляются новые: добивайте огнём на месте смерти» | нет | 2 |
| 19 | `toxin` | Токсин | behavior | 0–1.0 · 0 | `7·v` | башне/стене в соседней клетке 8·v DPS; башня при 0 HP отключена 10 с; `barrier` при 0 HP разрушается → клетка становится `buildable` (АТФ не возвращается), поле пересчитывается в следующем `build` | Фиолетовые капли-шлейф | `antitoxin`, `fibroblast.a2`, `b_cell.b1`, `action.spacing` (дистанция постановки) | снимается меткой `b_cell.b1` | «Разъедают башни рядом с путём: отодвиньте башни от края или поставьте стену-«жертву»» | нет | 2 |
| 20 | `latency` | Засада | behavior | 0–5 с · 0 | 1 при v ≥ 0.5 с | КА: `dormant` в клетке входа v с, затем `moving`; спавн следующей группы не ждёт | Иконка «часы» у входа; тело свёрнуто | `complement` (достаёт у входа), `eosinophil`, `dendritic` | с `burrow` — см. `burrow` | «Дремлют у входа {sec} с, затем идут — комплемент достаёт их у сосуда» | нет | 2 (кандидат на срез, D24) |
| 21 | `mutability` | Изменчивость | meta | 0.5–2.0 · 1.0 | `3·(v−1)` при v>1 | только в `evolve`: амплитуда мутаций линии ×v (в пределах бюджета); в симуляции не проявляется (D24) | Мерцание яркости сердцевины + волнистый контур сердцевины (present-only) | `mutagen_block`, `biopsy` (информация), `dendritic` (информация) | не наследуется осколками | «Линия мутирует быстрее: биопсия покажет, куда» | нет | 2 |

### 24.5 Перечень mermaid-диаграмм документа

Диаграммы живут в своих разделах и здесь не повторяются; перечень нужен, чтобы при правке канона проверить все места, где нарисован порядок или состояние.

| № | Раздел | Тип | Что показывает | Зависит от |
|---|---|---|---|---|
| 1 | §4.2 Мезо: одна волна | `flowchart LR` | `run_setup → build → wave → report → build`; фоновый `evolve` в Worker с дедлайном 5 с; выходы в `victory`/`defeat` | C2, D23 |
| 2 | §4.4 Автомат состояний забега | `stateDiagram-v2` | `RunState`: 14 состояний (`boot … codex`), переходы по «Готов»/таймеру, `evolved`/дедлайну, HP ядра = 0; `evolving` как параллельный флаг | C2 |
| 3 | §7.4 Поведенческие гены | `stateDiagram-v2` | Конечный автомат существа: `dormant → moving ↔ waiting`, `moving ↔ underground`, `dead`, `leaked`; условия из `latency`, `choke_pause`, `burrow` | C5, D28, D34 |
| 4 | §7.4 Поведенческие гены | `stateDiagram-v2` | Автомат `burrow` отдельно: кулдаун 12 клеток, поле «с барьером/без», всплытие в `interferon.b2`, `lastSurfaceCell` | C3, C5, D34 |
| 5 | §7.4 Поведенческие гены | `stateDiagram-v2` | Конвейер смерти: осколки `split_on_death` → бросок споры `spores` → поле `interferon.a1` как запрет | D28, D35 |
| 6 | §8.2 Конвейер поколения | `flowchart TD` | `evaluate → kmeans → (мягкие меры) → select → explain → evolve → composeWave`; ветка энтропии и детектора вырождения → fallback | C6, D5–D7, D18, D26–D27 |
| 7 | §15.2 Музыка | `stateDiagram-v2` | Переключение стемов `mus_calm / tension / boss / resolve` по фазам `build / wave / босс / report`, кроссфейд на границе такта | C19 |
| 8 | §17.1 Монорепо | `flowchart LR` | Пакеты `core`, `content`, `sim-cli`, `apps/game` (Pixi, DOM-UI, Worker), направление зависимостей; ядро без DOM/рендера | C13, D10 |
| 9 | §18.6 Обратная запись | `flowchart LR` | Ночной прогон → `reports/<date>.json` → предложения → PR в `tuning.json` → новый `contentHash` → пометка старых реплеев | C14 |
| 10 | §21.2 Демо как воронка | `flowchart LR` | itch/веб-демо и Steam-демо → сид дня → список желаемого → EA; что входит и не входит в демо | C25, PD15 |

Разделы §23–§24 собственных диаграмм не содержат; при добавлении новой диаграммы в любой раздел строка добавляется сюда с указанием зависимых пунктов канона.
