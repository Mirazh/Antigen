# Стенд и данные исследования «пол утечки»

Отчёт — [`../difficulty-floor.md`](../difficulty-floor.md). Здесь — то, чем он получен и что нужно, чтобы повторить опыты. Каталог лежит в `docs/research/`, поэтому ESLint, Prettier и `tsc` его не читают (`eslint.config.js`, `.prettierignore`, `tsconfig.json`), а игровой код проекта он не меняет: стенд только **читает** `packages/core` и `packages/sim-cli`. Правила игры, канон и существующий бот `dense` стенд не трогает — все изменения опытов (`spawnInterval.max`, амплитуды, режимы контроля, варианты бота) живут в накладках параметров и в клоне бота.

## Что здесь

| Путь | Что |
|---|---|
| `lab/lib.ts` | контент с накладкой параметров (файлы дерева не правятся), медиана, интервалы, парная разность |
| `lab/runner.ts` | форк `runBotRun` с режимами контроля эволюции (`normal`, `wild`, `freeze`, `neutral`), экспериментальными трактовками D132, крючками трассировки |
| `lab/bots.ts` | клон бота `dense` с переключаемыми принципами (трата АТФ, маржинальное покрытие, маршрут, выбор типа башни); `labDense({})` — канонический `dense` |
| `lab/cell.ts`, `lab/drive.mjs` | одна ячейка (конфигурация × сложность × срез забегов) и пул процессов |
| `lab/check-parity.ts`, `lab/check-measure.ts` | сверка стенда с каноническим раннером и проверка формул измерителя |
| `lab/trace.ts`, `lab/trreport.py`, `lab/entr.py`, `lab/maps.ts`, `lab/geometry2.ts` | трассировщик волны по журналу событий, покрытие входов, схема маршрутов, геометрия размещения бота |
| `lab/fitscan.ts`, `lab/fitana.py` | разбор функции приспособленности: оценка против реальной опасности |
| `lab/oracle.ts`, `lab/manual.ts`, `lab/gate-probe.ts` | диагностика остановимости волны (знание будущего; **не баланс**), пробы клеточных карт |
| `lab/devsum.ts`, `lab/errprobe.ts` | потолок адаптации по трассе забега; проба отказов конвейера при амплитуде 1 |
| `lab/ana.py`, `lab/summ.mjs`, `lab/report-table.py`, `lab/make-curves.py` | сводки по сериям: кривые, парные разности, CSV и JSON данных |
| `lab/criteria.py`, `lab/emit-crit.py`, `lab/emit-md.py`, `lab/emit-curves.py`, `lab/emit-grid.py`, `lab/conc.py` | три критерия раздельно, строки Markdown для таблиц отчёта, концентрация утечки по входам |
| `lab/fit-rows.py`, `lab/fitlib.py`, `lab/make-val.py` | подбор амплитуды по сетке для пакета (пул сидов, изотоническая и линейная аппроксимации); матрица проверки |
| `lab/variant.py`, `lab/emit-variant.py`, `lab/emit-compare.py` | то же для вариантов «только темп» (T) и «только бот v2» (B): сетка, аппроксимация, матрица проверки, таблицы; сводка проверки и адаптации по трём вариантам |
| `matrices/*.json` | матрицы конфигураций каждой серии опытов |
| `data/results.csv` | сводка всех серий: медианы 12-й и 15-й волны, квартили, интервалы, погибшие, ошибки, запасные составы, аномалии, `H`, состав обороны, `contentHash` |
| `data/curves.json` | медианы утечки по волнам и значения 15-й волны по забегам |
| `data/fit-rows.json` | результат подбора амплитуды (раздел 9.2 отчёта) |

## Сиды

| Сид | Мастер-сид | Роль |
|---|---|---|
| A | `0x1b2c3d4e` | разведка и первый подбор (30 забегов в контролях, 20 в сравнениях); сиды забегов — `streamSeed(master, "bots", i)`, как у команды `bots` |
| B | `0x7c3a91e5` | отложенный: проверка строк раунда 1, затем вторая выборка для пересчёта |
| C | `0x5d1e7a93` | сетка амплитуд раунда 2, 100 забегов на точку |
| D | `0x2f6b8d41` | репликация механизма «пола» на диком типе и проверка раунда 2 (300 забегов на сложность); со строками кандидата не соприкасался до проверки |

## Серии и матрицы

| Матрица | Что | Теги |
|---|---|---|
| `matrices/m1.json` | опорные точки preflight (канон, нижний угол, нулевые веса) | `A0_base`, `A1_floorCanon`, `A2_cornerZeroW` |
| `matrices/m2.json` | режимы контроля эволюции: дикий тип, нейтральный дрейф, амплитуда 1, заморозка, нулевые веса со своими бюджетами | `C1_wild`, `C2_neutral`, `C3_amp1only`, `C4_freeze1`, `C5_freeze5`, `C6_zeroW_ownBudget` |
| `matrices/m3s.json` | варианты бота против канонической эволюции, 20 забегов (первоначальный план на 30 забегов урезан из-за нагрузки машины) | `B1_routeWild`, `B2_routeBoth`, `B3_routeObserved`, `B4_marginal`, `B5_marginalWild`, `B6_spendAll`, `B7_spendAllWild`, `B8_spendAllMarginalWild`, `B9_leakHeat` |
| `matrices/m4.json` | правило D132: четыре трактовки | `D132_genes_w1in`, `D132_genes_w1out`, `D132_all_w1in`, `D132_all_w1out` |
| `matrices/m5.json` | сетка весов приспособленности | `W1_core3000`, `W2_core2000_prog2000`, `W3_core1000_prog1000`, `W6_prog5000`, `W7_core5000`, `W8_noAbsorbed`, `W10_lifeOnly`, `W11_absOnly`, `W12_coreOnly` |
| `matrices/m6.json` | блокировка генов G1–G7 под канонической эволюцией; `G7_lock_all_but_group` не посчитана — ошибка конфигурации (число мутируемых генов больше числа свободных) | `G1_lock_group`, `G2_lock_path`, `G3_lock_group_path`, `G4_lock_resists`, `G5_lock_hp`, `G6_lock_speed`, `G7_lock_all_but_group` |
| `matrices/m7.json` | дикий тип с фиксированным размером группы (механизм «пола») | `W2_wild_g2`, `W4_wild_g4`, `W6_wild_g6`, `W8_wild_g8` |
| `matrices/m8.json` | варианты бота против неподвижного врага (дикий тип, группы по 6 и 8) | `S6_base`, `S6_routeWild`, `S6_routeBoth`, `S6_routeObs`, `S6_marginal`, `S6_marginalWild`, `S6_spendAll`, `S6_spendAllWild`, `S6_spendAllMarWild`, `S6_leak`, `S6_spendAllMarObs`, `S6_marObs`, `S8_base`, `S8_routeWild`, `S8_routeBoth`, `S8_routeObs`, `S8_marginal`, `S8_marginalWild`, `S8_spendAll`, `S8_spendAllWild`, `S8_spendAllMarWild`, `S8_leak`, `S8_spendAllMarObs`, `S8_marObs` |
| `matrices/m9.json` | варианты «ворот» против неподвижного врага | `S6_gate`, `S6_gateMar`, `S6_gateMarAll`, `S6_gateAll`, `S8_gate`, `S8_gateMar`, `S8_gateMarAll`, `S8_gateAll` |
| `matrices/m10.json` | комбинации принципов бота против эволюции | `E_gateMar`, `E_gateMarAll`, `E_allMarBoth`, `E_allMarObs`, `E_marBoth` |
| `matrices/m11.json` | потолок интервала выпуска у дикого типа | `SI6_max60`, `SI6_max100`, `SI6_max300`, `SI8_max60`, `SI8_max100`, `SI8_max300` |
| `matrices/m12.json` | потолок интервала выпуска `V_si60`, `V_si100`, `V_si100_noGroupLock` (блокировки G1–G7 из `m6` повторно не пересчитывались) | `G1_lock_group`, `G2_lock_path`, `G3_lock_group_path`, `G4_lock_resists`, `G5_lock_hp`, `G6_lock_speed`, `G7_lock_all_but_group`, `V_si60`, `V_si100`, `V_si100_noGroupLock` |
| `matrices/m14.json` | правило 8 (копия дерева с `RULE_ORDER_MUTATION = [2, 3, 7, 8]`) | `R8_ceilB150`, `R8_ceilB100`, `R8_ceilB60` |
| `matrices/m15.json` | репликация механизма «пола» на сиде D `0x2f6b8d41` | `RW2_wild`, `RW4_wild`, `RW6_wild`, `RW6_wild_si100`, `RW8_wild`, `RW8_wild_si100` |
| `matrices/m16.json` | выбор типа башни по составу прошлой волны | `E_allMarObsMix`, `E_oneMarObsMix`, `E_oneMix` |
| `matrices/m17.json` | темп × бот: три конфигурации | `CB0_si100`, `CB1_si100_botv2`, `CB2_botv2` |
| `matrices/m18.json` | состав бота v2 при темпе 100 (K1–K6) | `SI_K1_obs`, `SI_K2_marObs`, `SI_K3_all`, `SI_K4_allObs`, `SI_K5_allMar`, `SI_K6_marWild` |
| `matrices/m20.json` | пакет «темп 100 + бот v2» на канонических строках | `SI_K4_allObs` |
| `matrices/m21.json` | бот v2 при темпе 30 и 60 | `K4_si30`, `K4_si60` |
| `matrices/m22c.json` | подбор строки `carrier` (обзор по ручкам) | `KC_mult1000`, `KC_amp250`, `KC_genes2`, `KC_mult1000_amp250` |
| `matrices/m22o.json` | подбор строки `outbreak` | `KO_mult1050`, `KO_amp300` |
| `matrices/m22p.json` | подбор строки `pandemic` | `KP_mult1100`, `KP_amp300`, `KP_genes2` |
| `matrices/m23.json` | подбор `carrier`: амплитуда 300 и 350 | `KC_amp300`, `KC_amp350`, `KC_amp350_genes2` |
| `matrices/m24.json` | подбор `pandemic`: множитель и амплитуда | `KP_mult1100_amp300`, `KP_mult1100_amp250`, `KP_mult1000_amp300` |
| `matrices/m25c.json` | подбор `carrier`: амплитуда 270 и 280 | `KC_amp270`, `KC_amp280` |
| `matrices/m25o.json` | подбор `outbreak`: амплитуда 275 и множитель | `KO_amp275`, `KO_amp275_mult1050` |
| `matrices/final.json` | раунд 1: проверка строк на отложенном сиде B `0x7c3a91e5`, 100 забегов | `FIN` |
| `matrices/m26.json` | раунд 2: сетка амплитуд на сиде C `0x5d1e7a93`, 100 забегов на точку | `CAL_c270`, `CAL_c285`, `CAL_c300`, `CAL_c315`, `CAL_o275`, `CAL_o290`, `CAL_o305`, `CAL_o320`, `CAL_p270`, `CAL_p285`, `CAL_p300`, `CAL_p315` |
| `matrices/m27.json` | раунд 2: уточняющие точки сетки (`carrier` 290, `outbreak` 280 и 285, `pandemic` 295) | `CAL_c290`, `CAL_o280`, `CAL_o285`, `CAL_p295` |
| `matrices/m28.json` | проба множителя при канонической амплитуде, сид C, 40 забегов | `CM_c1200`, `CM_c1500`, `CM_o1300`, `CM_o1500` |
| `matrices/val.json` | раунд 2: проверка строк 285 / 280 / 300 на независимом сиде D `0x2f6b8d41`, 300 забегов на сложность | `VAL` |
| `matrices/m29.json` | контроли под строками раунда 2: нейтральный дрейф и дикий тип, сид D, 100 забегов | `VALN`, `VALW` |
| `matrices/m30.json` | нижний угол допустимой области (гены 1, амплитуда 100, ниши 3, множитель 700): только темп, только бот v2, оба | `TC_lo`, `BC_lo`, `PC_lo` |
| `matrices/m31.json` | разведка вариантов: угол игры без починки, только темп при половинных амплитудах, только бот v2 на канонических и повышенных строках | `CC_lo`, `TX_half`, `BX_can`, `BX_up` |
| `matrices/m32.json` | амплитуда 100 на всех сложностях: только темп и только бот v2 | `TB_amp100`, `BB_amp100` |
| `matrices/m33.json` | игра без починки при сниженной амплитуде (`UX_*`) | `UX_p150`, `UX_p250`, `UX_o100`, `UX_c100` |
| `matrices/m34.json` | вариант T: `carrier` при амплитуде 100 и множителях 700 / 775 | `GT_c100m700`, `GT_c100m775` |
| `matrices/mTB_grid.json` | раунд 2 для вариантов T и B: сетка амплитуд на сиде C, 100 забегов на точку | `GT_c100`, `GT_c115`, `GT_c130`, `GT_o115`, `GT_o130`, `GT_o145`, `GT_p160`, `GT_p180`, `GT_p200`, `GB_c210`, `GB_c235`, `GB_c260`, `GB_o160`, `GB_o185`, `GB_o210`, `GB_p250`, `GB_p275`, `GB_p300` |
| `matrices/mB_grid2.json` | вариант B: уточняющие точки (`outbreak` 220 и 235, `pandemic` 180 / 205 / 230) | `GB_o220`, `GB_o235`, `GB_p180`, `GB_p205`, `GB_p230` |
| `matrices/valTB.json` | раунд 2 для вариантов T и B: проверка на независимом сиде D, 300 забегов на сложность | `VALT`, `VALB` |
| `matrices/m35.json` | контроли под строками T и B: нейтральный дрейф, сид D, 100 забегов | `VALTN`, `VALBN` |

Не включены: `m13` (пустая), `m19` (запланированный обзор по ручкам, не запускался), `cfg-*.json` (рабочие конфигурации трассировщика). `G7_lock_all_but_group` не посчитана. Первоначальный план варианта бота на 30 забегов (`m3`) заменён урезанной версией `m3s`.

## Состояние после D333

Опыты сняты на коммите `b65a6d4`, где `dense` — прежний бот (D120 в редакции D329). «Бот v2» отчёта перенесён в продакшен коммитом `3cc1b33` (`packages/sim-cli/src/bots/dense.ts`, D333) и совпадает с `labDense({ spend: 'all', route: 'observed' })` побитово на девяти забегах по 15 волн (журнал дня 8, `docs/agents/phase0-day8-log.md`). Вместе с этим из `dense.ts` удалён `routeCells` (маршрут по `distBase`), поэтому `lab/bots.ts` — режимы `distBase` и `both` — в основном дереве больше не загрузится. Стенд запускается из рабочей копии на `b65a6d4`, как описано ниже; файлы здесь не правились, чтобы данные и скрипты остались теми, на которых получен отчёт. Результаты воспроизведения, двух приёмок и сетки по амплитуде на продакшен-боте, а также поправка «отклик на амплитуду не гладок» — раздел 13 отчёта.

## Как повторить

Опыты сняты на коммите `b65a6d4` (голова `phase0/day-8`, чистое дерево). Стенд ищет исходники проекта на четыре каталога выше своих файлов, поэтому его нужно положить на то же место в дереве нужного коммита:

```bash
git worktree add --detach ../antigen-lab b65a6d4
cd ../antigen-lab && pnpm install --offline --frozen-lockfile
cp -R <основной каталог>/docs/research/difficulty-floor docs/research/
# сверка стенда с каноническим раннером (девять забегов, около минуты)
node_modules/.bin/tsx docs/research/difficulty-floor/lab/check-parity.ts
# серия опытов; результат — docs/research/difficulty-floor/lab/out/<тег>-<сложность>.json
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/m1.json --procs 4
node docs/research/difficulty-floor/lab/summ.mjs A0_base A1_floorCanon A2_cornerZeroW
```

Раунд 2 подбора строк (раздел 9.2 отчёта) — после серий `m22c`…`m25o` и `final`, на которые опирается аппроксимация:

```bash
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/m26.json --procs 6   # сетка, около 17 минут
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/m27.json --procs 6   # уточняющие точки
python3 docs/research/difficulty-floor/lab/fit-rows.py                                                         # амплитуды пересечения целей
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/val.json --procs 6   # проверка на независимом сиде, около 13 минут
python3 docs/research/difficulty-floor/lab/criteria.py VAL                                                     # цель, якорь, коридор — раздельно
```

Варианты «только темп» и «только бот v2» (раздел 9.3) — тот же протокол, скрипты `variant.py` и `emit-variant.py`:

```bash
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/mTB_grid.json --procs 6   # сетка, около получаса
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/mB_grid2.json --procs 6   # уточняющие точки B
python3 docs/research/difficulty-floor/lab/variant.py fit T && python3 docs/research/difficulty-floor/lab/variant.py fit B
node docs/research/difficulty-floor/lab/drive.mjs docs/research/difficulty-floor/matrices/valTB.json --procs 6      # проверка на сиде D
```

Один забег — 2…6 секунд на ядро (Node как ESM; CommonJS в шесть раз медленнее), серия из 90 забегов — несколько минут на четырёх процессах; на машине с 16 ГБ памяти шесть процессов — предел, больше уходит в своп. Опыт с правилом 8 требует копии дерева, где в `packages/core/src/genome/normalize.ts` строка `RULE_ORDER_MUTATION` равна `[2, 3, 7, 8]`; других правок в ядре стенду не нужно.

## Что сохранено про каждый опыт

Матрица конфигураций (накладка параметров, режим, бот, число забегов и волн, мастер-сид) — в `matrices/`; `contentHash` результата, медианы 12-й и 15-й волны, квартили, интервал медианы, число погибших и первая волна гибели, ошибки конвейера, волны с запасным составом, аномалии, медиана `H`, число башен и остаток АТФ, состав обороны на 15-й волне — в `data/results.csv`; кривые по волнам и значения 15-й волны по забегам — в `data/curves.json`. Журналы событий и необработанные выборки в репозиторий не входят: они воспроизводятся командами выше (`lab/out/` и `lab/traces/` игнорируются).

## Перемер строк после T-0.8.1–T-0.8.3 (`regrid/`)

Отдельный каталог [`regrid/`](regrid/): тот же `lab/lib.ts` для накладки ручек, но **канонический** раннер (`runBotRun`, бот `dense` из `packages/sim-cli`), а не форк `lab/runner.ts`, который остался на прежних правилах и в основном дереве не загрузится. Первые четыре забега совпадают с отчётом команды `bots` побитово. Результаты — раздел 13.9 отчёта.

| Путь | Что |
|---|---|
| `regrid/cell.ts`, `regrid/drive.mjs` | одна ячейка (накладка × сложность × срез забегов) и пул процессов; результат — `regrid/out/res/<тег>.json` (в git не входит) |
| `regrid/an.py`, `regrid/fit.py`, `regrid/to_csv.py` | сводка ячеек, подбор значения ручки по точкам (изотоническая и линейная, `lab/fitlib.py`), сводка всех ячеек в CSV |
| `regrid/matrices/r1.json` … `r5.json` | матрицы: r1–r3 — сетка на сиде C (200 забегов на точку), r4 — проверка на сидах D и E (300), r5 — кандидат на сиде A (300) |
| `regrid/data/regrid.csv` | сводка всех ячеек: медианы 12-й и 15-й волны, квартили, интервал, погибшие, ступень, меры, ошибки, `contentHash` |

Сиды: C `0x5d1e7a93` — подбор, D `0x2f6b8d41` и E `0x3c9f61d8` — проверка, A `0x4c8e1a7d` — только сравнение с прежними таблицами. Запуск из корня проекта. Ячейки без накладки сняты на строках D334 (коммит `a347aa5`): после D337 (`bc55d47`) пустая накладка даёт уже новые строки, поэтому базу воспроизводят на `a347aa5` либо накладкой `difficulty.outbreak.mutationAmplitudePermille` 280 и `difficulty.pandemic.mutationAmplitudePermille` 300:

```bash
node docs/research/difficulty-floor/regrid/drive.mjs docs/research/difficulty-floor/regrid/matrices/r4.json --procs 7   # около 40 минут
python3 docs/research/difficulty-floor/regrid/an.py V_P1_D V_P1_E
```
