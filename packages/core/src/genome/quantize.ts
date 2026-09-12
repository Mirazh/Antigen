/**
 * Квантование генома для внешности: 22 корзины таблицы ART §4.1 (= канон C21.1) и ключ кэша
 * спрайта `visualKey` (§7.6, D36).
 *
 * Зачем корзина, а не сырое значение. Ключ живёт кэшем `GraphicsContext` в `apps/game`
 * (ART §4.3): собственный хэш от сырого генома дал бы новый ключ на каждую мутацию и обнулил бы
 * кэш внешности, хотя картинка не изменилась. Пороги выбраны так, чтобы дельта одного поколения
 * (≤25 % диапазона) почти всегда меняла корзину — тогда карта «до/после» отличима (ART §4).
 *
 * Почему таблица здесь, а не в контенте. Подпись `quantizeForVisual(g: Genome)` (карточка T-0.2.2,
 * ART §4.3, C21.3) контента не принимает, поэтому и пороги, и знание о том, какие гены целые,
 * лежат в этом файле. Это не числа игры из §18.5: таблица корзин — правило рендера, она живёт в
 * `ANTIGEN_ART.md` и в C21.1, а не в `genes.json`, и меняется вместе с языком визуала.
 *
 * Единицы. Пороги записаны в **единицах хранения** `Genome`: непрерывные гены — промилле,
 * `group_size`, `armor_shell`, `split_on_death` — целые как есть (C5, §7.2).
 *
 * ⚠ Три места, где таблица ART §4.1 корзин не задаёт, и что здесь сделано (все три вынесены наверх
 * отчётом задачи, ни одно не является решением про игру, принятым молча):
 *
 * 1. **Границы, поделённые двумя строками** («0,9–1,2» и «1,2–1,6»). Читаются по крайним записям
 *    самой строки: у `speed` и стойкостей это «<0,9» и «≥1,6», то есть интервалы полуоткрыты
 *    снизу; у `hp` — «≤0,8» и «>2,5», то есть полуоткрыты сверху. Другое чтение кладёт граничное
 *    значение сразу в две корзины, то есть перестаёт быть функцией.
 * 2. **Непрерывные каналы** (`size` «r = 10·size (7–20 px)», `path_preference` «наклон жгутиков
 *    15°·v»). Корзина — сама нарисованная величина, округлённая до целой единицы, которую называет
 *    таблица: пиксель радиуса и градус наклона. Ни одного порога здесь не выдумано; у `size` это
 *    вдобавок совпадает с шагом 0,1, по которому §7.6 индексирует `sizeMul`.
 * 3. **Строки, где названы состояния, но не пороги между ними** (`regen`, `decoy`, `tower_fear`,
 *    `spores`, `toxin`: «<0,15 нет · 1 капля/300 мс · 1/200 · 2/200»). Здесь стоит только тот
 *    порог, который таблица называет, — «нет» против «есть». Достроить остальные значило бы
 *    придумать числа игры; и ровно эту работу карточка отдаёт T-1.12 («расширение таблицы корзин
 *    на 13 генов фаз 1–2»). Все пять генов заперты в фазе 0 и стоят на умолчании, поэтому
 *    сегодня разница ненаблюдаема, а ключи фазы 0 T-1.12 не сдвинет.
 *
 * У иконочных генов (`choke_pause`, `latency`) таблица показывает иконку «только в состоянии
 * `waiting`/`dormant`», а порог включения гена задан C5 («1 при v ≥ 0.3 с», «при v ≥ 0.5 с») и
 * D163 — он и стоит границей корзины.
 *
 * Что кладётся в слоты запертых генов — сама корзина их значения, а не постоянный ноль: карточка
 * требует «22 корзины по таблице», а запертый ген просто всегда стоит на умолчании (§7.7), и его
 * корзина постоянна как следствие, а не как отдельное правило.
 */

import { GENE_COUNT } from '../content/biome';
import type { ContentIndex } from '../content/index';
import { fnv1a32Words } from '../hash/fnv';
import { clamp, roundHalfUp } from '../math/int';

import { GENE, type Genome, HP_SIZE_MAX, toStorage } from './genome';

/**
 * Номер корзины при интервалах, полуоткрытых снизу (`[lo, hi)`): корзина растёт, когда значение
 * **достигло** порога. Пороги идут по возрастанию.
 */
function bucketFrom(v: number, edges: readonly number[]): number {
  let bucket = 0;
  for (let i = 0; i < edges.length; i++) if (v >= edges[i]) bucket = i + 1;
  return bucket;
}

/**
 * Номер корзины при интервалах, полуоткрытых сверху (`(lo, hi]`): корзина растёт, когда значение
 * **превысило** порог. Такова строка `hp` («≤0,8 … >2,5»), `armor_shell` (целые отрезки 0–2, 3–9,
 * 10–19, 20–30), `group_size` («1 нет · 2–8») и `mutability` («≤1,2 … >1,6»).
 */
function bucketAbove(v: number, edges: readonly number[]): number {
  let bucket = 0;
  for (let i = 0; i < edges.length; i++) if (v > edges[i]) bucket = i + 1;
  return bucket;
}

// Пороги строк ART §4.1 / C21.1 в единицах хранения `Genome`.
const SPEED_EDGES = [900, 1200, 1600]; //           жгутики: 1 · 2 · 3 · 4
const HP_EDGES = [800, 1500, 2500]; //              внутренний диск: 0,30r · 0,45r · 0,60r · 0,75r
const RESIST_EDGES = [100, 300, 550]; //            сектор кольца: пусто · 1/3 · 2/3 · весь
const GROUP_SIZE_EDGES = [1]; //                    линии-связи при спавне: нет · есть
const ARMOR_SHELL_EDGES = [2, 9, 19]; //            толщина кольца: 1 · 2 · 3,5 · 5 px
const RESIST_SIGNAL_EDGES = [300, 700]; //          контур: нет · 2 px · 3 px
const CAMOUFLAGE_EDGES = [100, 400, 700]; //        alpha: 1,0 · 0,8 · 0,6 · 0,5
const MUTABILITY_EDGES = [1200, 1600]; //           мерцание: нет · ±10 % · ±20 %
const SWARM_EDGES = [300]; //                       линии-связи к соседям: нет · есть
const REGEN_EDGES = [500]; //                       пульс сердцевины: нет · есть (амплитуды — T-1.12)
const DECOY_EDGES = [100]; //                       гало и шипы: нет · есть (размеры — T-1.12)
const SPORES_EDGES = [150]; //                      пятна: нет · есть (число — T-1.12)
const TOXIN_EDGES = [150]; //                       капли: нет · есть (частота — T-1.12)
const TOWER_FEAR_EDGES = [150]; //                  пунктир и глазок: нет · есть (ступени — T-1.12)
const BURROW_EDGES = [150]; //                      иконка «↓»: нет · есть
// Пороги `tower_fear` и `burrow` выше — это 0,15 самой таблицы ART §4.1, а НЕ `flagThreshold`
// гена (у `tower_fear` он 0,1): подгонять их под контент нельзя, это разные величины.
//
// А вот у двух строк ниже таблица ART порога не называет вовсе («только в состоянии `waiting`» и
// «только в состоянии `dormant`»), поэтому корзина взята от порога гена C5 — и это единственные
// два числа файла, у которых есть первый экземпляр в `genes.json` (`flagThreshold` 0,3 и 0,5).
// Подпись `quantizeForVisual(g: Genome)` контента не принимает, убрать копию отсюда нельзя,
// поэтому обе экспортируются и сверяются с контентом тестом «держит пороги иконок «⏸» и «⏱»
// равными flagThreshold контента» (`packages/core/test/phenotype.test.ts`) — тем же приёмом,
// каким T-0.2.1 закрыла сверку порядка генов, а этот день — сверку `GENE` с `GENE_IDS`.
export const CHOKE_PAUSE_EDGES: readonly number[] = [300]; // иконка «⏸»: порог гена C5 и D163
export const LATENCY_EDGES: readonly number[] = [500]; //    иконка «⏱»: порог гена C5 и D163
const SPLIT_MAX = 3; //                             доли тела: круг · 2 · 3 · 4 — значение гена как есть

/** Радиус тела в целых пикселях: `r = 10·size` (ART §4.1), 7…20 на диапазоне `size` 0,7–2,0. */
function bodyRadiusPx(sizePermille: number): number {
  return roundHalfUp(10 * sizePermille);
}

/** Наклон жгутиков в целых градусах: `15°·v` (ART §4.1), −15…+15 на диапазоне −1…+1. */
function flagellaTiltDeg(pathPreferencePermille: number): number {
  return roundHalfUp(15 * pathPreferencePermille);
}

/**
 * Геном → 22 корзины внешности (ART §4.1, C21.1, D36).
 *
 * Возвращается `Int32Array`, а не `Uint8Array` подписи C21.3, и это осознанное расхождение
 * (вынесено в отчёт задачи): ключ считается `fnv1a32Words` — пословным проходом, который §17.4
 * требует ради независимости от порядка байтов, а байтовый проход по тому же ряду дал бы другое
 * число. К тому же наклон жгутиков отрицателен, и в `Uint8Array` он не помещается вовсе.
 * Подпись C21.3 писалась для `apps/game/src/render/pathogen.ts`, тогда как D36 и ART §4.1 объявляют
 * функцию чистой функцией ядра.
 */
export function quantizeForVisual(g: Genome): Int32Array {
  const q = new Int32Array(GENE_COUNT);
  q[GENE.speed] = bucketFrom(g[GENE.speed], SPEED_EDGES);
  q[GENE.hp] = bucketAbove(g[GENE.hp], HP_EDGES);
  q[GENE.resist_kinetic] = bucketFrom(g[GENE.resist_kinetic], RESIST_EDGES);
  q[GENE.resist_oxidative] = bucketFrom(g[GENE.resist_oxidative], RESIST_EDGES);
  q[GENE.resist_enzymatic] = bucketFrom(g[GENE.resist_enzymatic], RESIST_EDGES);
  q[GENE.group_size] = bucketAbove(g[GENE.group_size], GROUP_SIZE_EDGES);
  q[GENE.path_preference] = flagellaTiltDeg(g[GENE.path_preference]);
  q[GENE.choke_pause] = bucketFrom(g[GENE.choke_pause], CHOKE_PAUSE_EDGES);
  q[GENE.armor_shell] = bucketAbove(g[GENE.armor_shell], ARMOR_SHELL_EDGES);
  q[GENE.size] = bodyRadiusPx(g[GENE.size]);
  q[GENE.regen] = bucketFrom(g[GENE.regen], REGEN_EDGES);
  q[GENE.resist_signal] = bucketFrom(g[GENE.resist_signal], RESIST_SIGNAL_EDGES);
  q[GENE.tower_fear] = bucketFrom(g[GENE.tower_fear], TOWER_FEAR_EDGES);
  q[GENE.decoy] = bucketFrom(g[GENE.decoy], DECOY_EDGES);
  q[GENE.swarm] = bucketFrom(g[GENE.swarm], SWARM_EDGES);
  q[GENE.burrow] = bucketFrom(g[GENE.burrow], BURROW_EDGES);
  q[GENE.split_on_death] = clamp(g[GENE.split_on_death], 0, SPLIT_MAX);
  q[GENE.camouflage] = bucketFrom(g[GENE.camouflage], CAMOUFLAGE_EDGES);
  q[GENE.spores] = bucketFrom(g[GENE.spores], SPORES_EDGES);
  q[GENE.toxin] = bucketFrom(g[GENE.toxin], TOXIN_EDGES);
  q[GENE.latency] = bucketFrom(g[GENE.latency], LATENCY_EDGES);
  q[GENE.mutability] = bucketAbove(g[GENE.mutability], MUTABILITY_EDGES);
  return q;
}

/**
 * Ключ внешности штамма: `fnv1a32Words(quantizeForVisual(g))` (§7.6, ART §4.3).
 *
 * Второй offset basis не передаётся: ключ обязан совпасть у кэша `buildPathogenView` дня 5 и у
 * мини-фенотипа карты дня 4, а `h` по умолчанию — единственное, о чём договорены оба.
 */
export function visualKey(g: Genome): number {
  return fnv1a32Words(quantizeForVisual(g));
}

/**
 * Второе квантование — для НИШ: 17 признаков «тела» и 8 корзин на признак (§8.9, §8.10, D36, D95,
 * D212, D165). Живёт в одном файле с `quantizeForVisual` по требованию D36 и контракта T-0.3.5, но
 * общего у двух квантований только слово «корзина»: у внешности 22 гена и пороги таблицы ART §4.1,
 * здесь 17 признаков и равные восьмые доли нормированного диапазона. Одно имя на две функции
 * разошлось бы по хэшу — поэтому имена разные.
 *
 * **Какой ген «лишний» (ответ D165).** `phenotypeFeature: true` стоит у ВОСЕМНАДЦАТИ генов, а
 * признаков семнадцать, и лишнего гена нет: `hp` и `size` дают ОДИН составной признак `hp·size/6` —
 * ровно то произведение, которым §7.6 считает `maxHp`. Остальные шестнадцать признаков — по гену на
 * признак. Ни один ген с `phenotypeFeature: false` (`group_size`, `path_preference`, `choke_pause`,
 * `mutability`) в вектор не входит: они не «тело» (§8.9).
 *
 * **Нормировка — полный диапазон гена (D212), и в коде она ОДНА на все шестнадцать одиночных
 * признаков:** `(v − min) × 1000 / (max − min)` в единицах хранения. Это не обобщение по вкусу, а
 * дословное совпадение с каждой формулой канона: у всех признаковых генов, кроме `speed`, `hp` и
 * `size`, минимум равен нулю, поэтому правило вырождается в «делить на максимум» — `armor_shell/30`,
 * `regen/4`, `split/3`, `latency/5` и `v` как есть у семи генов с диапазоном 0–1; у трёх стойкостей
 * и `resist_signal` (диапазон 0–0,8) оно даёт `trunc(v × 1000 / 800)` — якорь D212 (400 → 500,
 * 800 → 1000); у `speed` — `(v − 600) × 1000 / 1400`, то есть формулу D95 буква в букву. Числа при
 * этом приходят из `genes.json` (§18.5), а не пишутся здесь делителями: копия диапазона в исходнике
 * разошлась бы с контентом на первой же правке баланса.
 *
 * **Весов у признаков нет (D212).** Расстояние — сумма квадратов без множителей; вектор весов не
 * заводится, пока баланс его не потребует. Именно поэтому стойкости РАСТЯГИВАЮТСЯ на свой
 * диапазон: оставить их сырыми значило бы назначить им вес 0,64 через масштаб координаты.
 *
 * **Семнадцатый признак нормируется не диапазоном гена, а потолком правила 3 — и в [0, 1] он
 * попадает.** Делитель формулы §8.9 `hp·size/6` — это и есть «свой максимум» по правилу D212:
 * правило 3 C5 (`hp × size ≤ 6.0`) держит произведение под шестёркой на КАЖДОМ геноме, который
 * доходит до k-means. Держит буквально: правило 3 стоит в обоих списках нормализации
 * (`RULE_ORDER_FULL` и `RULE_ORDER_MUTATION`), а `mutateInto` зовёт нормализацию мутации шагом (5),
 * то есть и родитель стартовой популяции, и любой потомок приходят в `assignNiches` уже под
 * потолком. Верх нормированного признака — ровно 1000 ‰ (геном `hp = 4,0`, `size = 2,0` после
 * нормализации становится `hp = 4000`, `size = 1500`, произведение 6 000 000, признак 1000), низ —
 * 58 ‰ (`hp = 0,5`, `size = 0,7`); в фазе 0 `size` заперт фазой контента, и признак живёт в
 * 83…666 ‰. Ось этого признака не длиннее осей остальных шестнадцати, поэтому неявного веса
 * МАСШТАБОМ координаты, который запрещает D212, здесь нет.
 *
 * Минимум составной признак не вычитает — нуля у него нет, произведение не бывает меньше 0,35, — и
 * это тоже канон, а не выбор реализации: D212 требует у признака с явным делителем делить на свой
 * максимум, и §8.9 делит ровно на него. Вычитание минимума (как у `speed` по D95) сдвинуло бы
 * разбиение на ниши, имена линий (D115) и карты мутаций — то есть было бы правилом ПРО ИГРУ, а не
 * правкой формулы.
 */

/**
 * Признаков ниши — 17 (§8.9). Это раскладка вектора, как `GENE_COUNT` — раскладка генома, а не
 * число игры: порядок и длина вектора входят в разбиение на ниши и меняются только вместе с §8.9
 * (расширение на гены фаз 1–2 — T-1.12).
 */
export const NICHE_FEATURE_COUNT = 17;

/** Единица нормированного признака — 1000 промилле (§8.9: признаки нормированы в [0,1]). */
const PERMILLE = 1000;

/**
 * Делитель составного признака `hp·size/6` (§8.9) в единицах хранения: потолок правила 3 C5,
 * приведённый к промилле-результату.
 *
 * Второй копии шестёрки здесь нет намеренно. То же число ограничивает произведение в нормализаторе
 * (`HP_SIZE_MAX`, правило 3), и читатели обязаны ехать вместе: сдвинутый потолок при неподвижном
 * делителе не даёт ошибки — он тихо расширяет ось составного признака, то есть назначает ему вес
 * масштабом координаты вопреки D212. Разбор — в шапке блока выше.
 *
 * `hp` и `size` хранятся в промилле, поэтому произведение приходит в промилле², и потолок делится
 * на 1000 здесь, а не умножается на 1000 числитель: числитель доходит до 6 млн, и умножение его на
 * тысячу вышло бы за Int32 (§17.2).
 */
const HP_SIZE_DIVISOR = Math.trunc(HP_SIZE_MAX / PERMILLE);

/** Корзин на признак — 8 (§8.10 «17 признаков × 8 корзин», D95). */
const NICHE_BUCKETS = 8;

/**
 * Ген, нормированный на свой полный диапазон, в промилле (D212, D95).
 *
 * Единственное усечение стоит после умножения на 1000 — так записаны обе формулы канона
 * (`(v − 600) × 1000 / 1400` у D95 и `v × 1000 / 800` у D212); деление до умножения потеряло бы
 * три знака и дало бы другие корзины.
 *
 * Значение берётся из генома как есть; про правило 9 C5 — разбор в шапке `nicheFeatures`.
 */
function normalizedGene(content: ContentIndex, gene: number, g: Genome): number {
  const data = content.genes[gene];
  const lo = toStorage(data.min, data.scale);
  return Math.trunc(((g[gene] - lo) * PERMILLE) / content.GENE_RANGE[gene]);
}

/**
 * Геном → 17 признаков ниши в промилле, в порядке §8.9 (`speed`, `hp·size/6`, три стойкости,
 * `armor_shell/30`, `regen/4`, `resist_signal`, `tower_fear`, `decoy`, `swarm`, `burrow`, `split/3`,
 * `camouflage`, `spores`, `toxin`, `latency/5`).
 *
 * Порядок — часть контракта: он задаёт раскладку точки k-means, а вместе с ней разбиение на ниши,
 * имена линий (D115) и ключ детектора вырождения (§8.10). Перестановка двух признаков между собой
 * ничего не ломает в арифметике и меняет всё в фикстурах.
 *
 * **Правило 9 C5 здесь НЕ применяется, и это названное прочтение, а не недосмотр.** D204
 * перечисляет три места закрытым списком — после мутации, после каждого сокращения дельты и в
 * `derivePhenotype`, — а признаков ниш на момент решения ещё не существовало. Наблюдаемой разницы у
 * обоих прочтений нет ни на одном геноме, который доходит до `assignNiches`: нормализация мутации
 * обнуляет подпороговые `tower_fear` и `latency` раньше (D204), и сырое значение уже равно
 * эффективному; разойтись они могли бы только на геноме, собранном руками мимо нормализации.
 * Поэтому взято то прочтение, которое не тянет `genome/quantize` в круговой импорт с
 * `genome/phenotype` (`effectiveGeneValue` живёт там, а `visualKey` импортируется оттуда сюда).
 * Вопрос вынесен владельцу отчётом задачи: обратный ответ меняет здесь одну строку и ни одной
 * фикстуры.
 *
 * Аллокация вектора на вызов допустима: ниши размечаются раз в поколение, а запрет §17.2 — про тик.
 */
export function nicheFeatures(content: ContentIndex, g: Genome): Int32Array {
  const f = new Int32Array(NICHE_FEATURE_COUNT);
  f[0] = normalizedGene(content, GENE.speed, g);
  // `hp·size/6` — единственный составной признак, и делится он на потолок правила 3 (C5), то есть
  // на свой максимум по D212: у генома под потолком признак не выходит за 1000 ‰.
  f[1] = Math.trunc((g[GENE.hp] * g[GENE.size]) / HP_SIZE_DIVISOR);
  f[2] = normalizedGene(content, GENE.resist_kinetic, g);
  f[3] = normalizedGene(content, GENE.resist_oxidative, g);
  f[4] = normalizedGene(content, GENE.resist_enzymatic, g);
  f[5] = normalizedGene(content, GENE.armor_shell, g);
  f[6] = normalizedGene(content, GENE.regen, g);
  f[7] = normalizedGene(content, GENE.resist_signal, g);
  f[8] = normalizedGene(content, GENE.tower_fear, g);
  f[9] = normalizedGene(content, GENE.decoy, g);
  f[10] = normalizedGene(content, GENE.swarm, g);
  f[11] = normalizedGene(content, GENE.burrow, g);
  f[12] = normalizedGene(content, GENE.split_on_death, g);
  f[13] = normalizedGene(content, GENE.camouflage, g);
  f[14] = normalizedGene(content, GENE.spores, g);
  f[15] = normalizedGene(content, GENE.toxin, g);
  f[16] = normalizedGene(content, GENE.latency, g);
  return f;
}

/**
 * 17 признаков → 17 корзин: `min(7, trunc(x_n × 8 / 1000))` (D95, §8.10).
 *
 * `min` здесь не украшение: при `x_n = 1000` — а это законное значение нормированного признака,
 * например `speed = 2.0` — корзина без него была бы восьмой, то есть вне ряда из восьми.
 *
 * Вход — уже нормированные признаки, а не геном: ключ вырождения (`H_pheno`, T-0.8.3) считается по
 * тому же вектору, которым размечаются ниши, и второй счёт признаков разошёлся бы с первым.
 */
export function quantizeForNiche(features: Int32Array): Int32Array {
  if (features.length !== NICHE_FEATURE_COUNT) {
    throw new RangeError(`quantizeForNiche: ${features.length} признаков вместо ${NICHE_FEATURE_COUNT} (§8.9)`);
  }
  const q = new Int32Array(NICHE_FEATURE_COUNT);
  for (let i = 0; i < NICHE_FEATURE_COUNT; i++) {
    q[i] = Math.min(NICHE_BUCKETS - 1, Math.trunc((features[i] * NICHE_BUCKETS) / PERMILLE));
  }
  return q;
}
