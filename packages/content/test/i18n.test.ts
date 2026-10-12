/**
 * T-0.4.5 · паритет `ru.json` и `en.json`, инвентарь ключей и закреплённые значения.
 *
 * §14.6 требует от локализации две вещи, и обе проверяются здесь: наборы ключей двух языков
 * совпадают, и у каждого ключа совпадают ПЛЕЙСХОЛДЕРЫ. Второе не следует из первого: строка
 * перевода живёт своей жизнью, и потерянный в ней `{sec}` даст игроку «held the strain back s
 * less» — ключ на месте, текст сломан.
 *
 * Паритета мало, и это главное про этот файл. Сравнение «ru против en» симметрично: ключ, удалённый
 * из ОБОИХ файлов, паритет не нарушает вовсе, и словарь, потерявший `counter.locked` или все
 * пространства `landmark.*`, `tower.*`, `niche.*`, остаётся зелёным. Поэтому здесь три слоя:
 *
 * 1. **Инвентарь** — какие ключи обязаны существовать. Он выведен из данных, а не выписан второй
 *    копией: id башен и генов приходят из `data/towers.json` и `data/genes.json`, ориентиры — из
 *    `landmarks` биомов, типы урона — из перечисления `schema/tower.schema.json`, шаблоны карт — из
 *    поля `gene.template`, имена контрмер — из `requiresAny` генов прототипа (D243). Руками выписан
 *    только тот хвост, которого в данных нет вовсе, и каждая его строка объяснена ниже. Сравнение
 *    строгое в обе стороны: пропавший ключ и лишний ключ вне инвентаря падают одинаково.
 * 2. **Формы** — падежные ключи D239: в `ru.json` формы одной сущности обязаны различаться (кроме
 *    единственной пары, которой русский язык разрешает совпадение), в `en.json` — наоборот,
 *    повторять `.name` (D240).
 * 3. **Значения** — снапшот обоих словарей целиком. Единицы («п. п.» против «%», D238; `{sec}`
 *    целыми десятыми, D236), падежи («меньше урона от огня», §8.14) и ПОРЯДОК плейсхолдеров внутри
 *    строки не выводятся ни из чего: перестановка `{n}` и `{retargets}` в `card.T_GROUP` оставляет
 *    и паритет, и сверку с таблицей §8.14 зелёными, а игрок читает вывернутую наизнанку правду.
 *    Снапшот делает любую правку текста видимой в ревью.
 *
 * Сверка с таблицей шаблонов §8.14 живёт не здесь, а в `packages/core/test/i18n.test.ts`: список
 * плейсхолдеров каждого шаблона объявлен в `TEMPLATE_PLACEHOLDERS` ядра, а пакет `content` ядра не
 * видит (§17.1 задаёт направление зависимостей «content → core», и dev-зависимость его тоже
 * инвертирует). Здесь — только то, что пакет проверяет сам про себя: два файла друг против друга и
 * оба против собственных данных.
 *
 * Проверки чувствительности (удалённый ключ, разошедшийся плейсхолдер) работают на КОПИЯХ в
 * памяти: критерий карточки требует, чтобы удаление ключа из `en.json` роняло сверку, а портить
 * файл ради этого нельзя. Поэтому сравнения вынесены в `parityErrors` и `inventoryErrors`, и тесты
 * зовут одни и те же функции — на настоящих данных и на подпорченных.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import enJson from '@antigen/content/i18n/en.json';
import ruJson from '@antigen/content/i18n/ru.json';
import towerSchema from '@antigen/content/schema/tower.schema.json';

/** Словарь локали: плоские ключи `namespace.entity.field` → готовая строка (§14.6). */
type Bundle = Record<string, string>;

/**
 * Поля записей, которые читает этот тест. Полные типы объявлены схемами `schema/*.json`, а в ядре —
 * `TowerData`, `GeneData` и `BiomeData`; импортировать их пакету `content` нельзя (§17.1).
 */
interface TowerRow {
  id: string;
  prototype: boolean;
}

interface GeneRow {
  id: string;
  kind: string;
  prototype: boolean;
  phenotypeFeature: boolean;
  template: string;
  requiresAny: string[];
}

interface BiomeRow {
  landmarks: { id: string }[];
}

const ru = ruJson as Bundle;
const en = enJson as Bundle;
const towers = towersJson as unknown as Record<string, TowerRow>;
const genes = genesJson as unknown as Record<string, GeneRow>;
const biomes = biomesJson as unknown as Record<string, BiomeRow>;

/**
 * Ключи, которых в данных нет вовсе, — единственный участок инвентаря, выписанный руками.
 *
 * `card.header` и `card.counter.one`/`.two` D230 отделил от шаблона: заголовок и блок «Чем
 * ответить» панель собирает сама, поэтому в `genes.json` они не отражены ничем. `counter.locked` и
 * `counter.placed` — две причины недоступности контрмеры (D232), то есть значения поля
 * `CounterHint.reason`, которое живёт в ядре, а не в контенте.
 */
const KEYS_OUTSIDE_DATA: readonly string[] = [
  'card.header',
  'card.counter.one',
  'card.counter.two',
  'counter.locked',
  'counter.placed',
];

/**
 * Шаблоны, которых не называет ни одна запись `genes.json`, — вторая и последняя рукописная часть
 * инвентаря. `T_BEHAVIOR_MORE` выбирает ветка маски `seenBehaviors` (D126), `T_CONSOLIDATE` —
 * карта закрепления при нехватке кандидатов (D125, D227), `T_CHAMPION` — карта чемпиона (D149);
 * ни один из трёх не стоит в поле `gene.template`, и вывести их из данных нечем.
 */
const TEMPLATES_OUTSIDE_GENES: readonly string[] = ['T_BEHAVIOR_MORE', 'T_CONSOLIDATE', 'T_CHAMPION'];

/**
 * Пространство `ui.*` фазы 0 — третья и последняя рукописная часть инвентаря (D252, T-0.5.7).
 *
 * Выводить его не из чего: интерфейс не описан ни одним файлом `data/`, он описан вайрфреймами
 * §14.2, правилами ввода §14.4 и текстом отказа §5.2. Отсюда и состав: набор D252 — отказ
 * постройки, заголовки панели, кнопки, подписи HUD и тост — транскрибирован, а не сочинён, и строки,
 * которой нет в этих трёх разделах, здесь нет тоже. Недостающая подпись правится в GDD, а не
 * дописывается в `ru.json`.
 *
 * `ui.build.unavailable` — отказ четырёх ветвей `BuildAction`, которые фаза 0 не исполняет (`sell`,
 * `relocate`, `upgrade`, `priority`): интерфейс их не предлагает, но ядро отвечает этим ключом любому,
 * кто их подаст, и `t()` без значения ронял HUD. Строка стоит в §14.2 по D326 (уточняет D256).
 */
const UI_KEYS: readonly string[] = [
  // §5.2: «Отказ — красная подсветка разорванного пути 1,5 с и тост „Путь перекрыт“». Имя ключа
  // задано ядром (`sim/build-actions.ts`, T-0.5.6): оно возвращает его полем `reason`.
  'ui.build.path_blocked',
  // §14.2 (D326): отказ ветвей, которых фаза 0 не исполняет, — ядро возвращает его полем `reason`.
  'ui.build.unavailable',
  // §14.2, вайрфрейм `build_phase`: заголовок магазина — теперь подпись группы кнопок для чтения
  // экрана. «ВЫБРАНО» и «ПРЕВЬЮ МУТАЦИЙ» ушли вместе со старой панелью (D288): их место заняли строка
  // состояния и заголовок карточек угроз.
  'ui.panel.shop',
  // §14.2, строка магазина «[Макрофаг 100]»: имя и цена одной строкой, потому что §14.6 запрещает
  // склейку — порядок слов задаёт шаблон, а не код кнопки.
  'ui.shop.item',
  // §14.2 и §14.4: кнопки «Готов», «Поставить» (двухшаговая постановка тачем), «Досье». Четвёртая —
  // «[ Дальше ]» нижней строки отчёта §14.2 (T-0.6.5): экрана `wave_report` в фазе 0 нет (D261), а
  // кнопка готовности штамма есть, и живёт она нижней полосой HUD.
  'ui.button.ready',
  'ui.button.place',
  'ui.button.dossier',
  'ui.button.next',
  // §14.2, вайрфрейм `run_hud`: «АТФ 118 | Волна 7/20 | Поколение 7 | Ядро [##########] 1000 |
  // #3A7F19C2». Значение стоит В САМОЙ подписи, поэтому у всех пяти ключей шаблон с
  // плейсхолдером, а не голое слово: §14.6 запрещает дописывать число к подписи в коде, и
  // «Волна» + « » + «7/20» не переводится ни на один второй язык. Остаток АТФ живёт в сторе
  // интерфейса, а не в снимке забега, и приходит в `renderHud` отдельным аргументом (T-0.6.5).
  // Сид — `#` и восемь hex (§12.6).
  'ui.hud.atp',
  'ui.hud.wave',
  'ui.hud.generation',
  'ui.hud.core',
  'ui.hud.seed',
  'ui.hud.defeat',
  'ui.hud.victory',
  // §14.2, нижняя строка вайрфрейма `wave_report`: «⟳ Штамм готовится…». Сам экран отчёта остаётся
  // фазе 1 (D261), а эта строка — то единственное, что день 6 из него берёт.
  'ui.report.strain_pending',
  // §14.4: «постановка — только в `build` (в `wave` — тост „Только в фазе строительства“)».
  'ui.toast.build_phase_only',
  // §14.2, вайрфреймы `run_hud`, `build_phase` и `mutation_preview` в раскладке D288: таблица «Строки
  // вайрфреймов» раздела перечисляет каждую строку ниже, и ключ законен ровно потому, что стоит там
  // (D252, D256). Верхняя полоса, карточки угроз, подробности, магазин, нижняя полоса и то, что на поле.
  'ui.hud.label.atp',
  'ui.hud.label.core',
  'ui.hud.label.wave',
  'ui.hud.label.time',
  'ui.hud.value.atp',
  'ui.hud.value.income',
  'ui.hud.income_title',
  'ui.hud.atp_income',
  'ui.hud.value.core',
  'ui.hud.value.core_max',
  'ui.hud.value.wave',
  'ui.hud.value.time',
  'ui.hud.core_aria',
  'ui.core.state.healthy',
  'ui.core.state.damaged',
  'ui.core.state.critical',
  'ui.layer.routes',
  'ui.layer.routes_key',
  'ui.layer.routes_title',
  'ui.layer.build',
  'ui.layer.build_key',
  'ui.layer.build_title',
  'ui.info.aria',
  'ui.info.button',
  'ui.info.keys',
  'ui.panel.threats',
  'ui.panel.no_cards',
  'ui.card.count.in_wave',
  'ui.card.count.on_field',
  'ui.card.count.not_out',
  'ui.card.count.not_out_short',
  'ui.card.count.leaked',
  'ui.card.count.died',
  'ui.card.count.gone',
  'ui.card.count.gone_short',
  'ui.card.count.none',
  'ui.card.find',
  'ui.card.find_aria',
  'ui.card.change.pp',
  'ui.card.change.plain',
  'ui.card.change.gen',
  'ui.card.danger.speed',
  'ui.card.danger.hp',
  'ui.card.danger.resist_kinetic',
  'ui.card.danger.resist_oxidative',
  'ui.card.danger.resist_enzymatic',
  'ui.card.danger.group_size',
  'ui.card.danger.path_preference',
  'ui.card.danger.choke_pause',
  'ui.card.danger.generic',
  'ui.card.more',
  'ui.card.more_aria',
  'ui.card.show',
  'ui.card.show_aria',
  'ui.detail.title',
  'ui.detail.close_aria',
  'ui.button.close',
  'ui.detail.look.speed',
  'ui.detail.look.hp',
  'ui.detail.look.resist_kinetic',
  'ui.detail.look.resist_oxidative',
  'ui.detail.look.resist_enzymatic',
  'ui.detail.look.hidden',
  'ui.detail.tower_title',
  'ui.detail.tower_type',
  'ui.detail.tower_place',
  'ui.detail.tower_on_field',
  'ui.detail.tower_wait',
  'ui.detail.hint',
  'ui.detail.more_below',
  'ui.detail.switch_aria',
  'ui.shop.role.macrophage',
  'ui.shop.role.neutrophil',
  'ui.shop.role.complement',
  'ui.shop.role.mast_cell',
  'ui.shop.item_title',
  'ui.hud.progress_aria',
  'ui.button.play',
  'ui.button.pause',
  'ui.button.play_aria',
  'ui.button.pause_aria',
  'ui.button.speed',
  'ui.button.speed_aria',
  'ui.ready.sub.build',
  'ui.ready.sub.wave',
  'ui.ready.sub.over',
  'ui.status.paused',
  'ui.status.idle',
  'ui.status.creature',
  'ui.status.creature_wild',
  'ui.status.creature_other',
  'ui.status.placing',
  'ui.status.tower',
  'ui.status.detail',
  'ui.status.card',
  'ui.status.routes',
  'ui.status.build',
  'ui.chip.routes',
  'ui.chip.build_title',
  'ui.chip.build_ok',
  'ui.chip.build_busy',
  'ui.chip.build_path',
  'ui.cell.buildable',
  'ui.cell.blocked',
  'ui.cell.tower',
  'ui.cell.wall',
  'ui.cell.core',
  'ui.cell.vessel',
  'ui.creature.aria',
  'ui.creature.close_aria',
  'ui.creature.carrier',
  'ui.creature.carrier_sub',
  'ui.creature.wild',
  'ui.creature.other',
  'ui.creature.other_sub',
  'ui.creature.gene.pct',
  'ui.creature.gene.plain',
  'ui.creature.gene.sec',
  'ui.creature.dying',
  'ui.creature.leaking',
  'ui.toast.selected_leaked',
  'ui.toast.selected_died',
  // §14.7 (D302): окно меньше 960×540 — полоса предупреждения над интерфейсом, уменьшенным до 0,75.
  'ui.window.small',
  // D323: экран загрузки — клетка делится, пока считается ткань «Препарата».
  'ui.loading',
  // §14.2 (D325): у выбранного врага на поле — плашка «HP / максимум» с фактическим замедлением и
  // табло чисел фактически снятого HP (одно воздействие и сумма группы «Σ»).
  'ui.selected.hp',
  'ui.selected.slow',
  'ui.selected.loss',
  'ui.selected.sum',
];

/** Падежные поля ключа по D239 и §14.6: `.name` именительный, остальные — формы, которых требуют шаблоны. */
const TOWER_FORMS: readonly string[] = ['name', 'gen'];
const GENE_FORMS: readonly string[] = ['name', 'acc'];
const DAMAGE_FORMS: readonly string[] = ['name', 'gen'];
const LANDMARK_FORMS: readonly string[] = ['name', 'gen', 'ins', 'acc'];
const NICHE_FORMS: readonly string[] = ['name'];
/** `behavior.<ген>.hint` — не падеж, а колонка «Подсказка игроку» канона C5 (D128, D166). */
const BEHAVIOR_FORMS: readonly string[] = ['hint'];
/**
 * У имени контрмеры падежных форм нет (D243): подстановка идёт только в `{counter_name}` и
 * `{counter_name_2}` ключей `card.counter.one` и `card.counter.two`, где имя стоит именительным.
 * Четыре башни прототипа получают `.gen` не как контрмеры, а как `{tower_name}` шаблонов §8.14, и
 * формы двух групп складываются: пространство ключей у сущности одно.
 */
const COUNTER_FORMS: readonly string[] = ['name'];

/**
 * Единственная пара форм, которой русский язык разрешает совпадение: винительный неодушевлённого
 * существительного равен именительному («северный канал» — и `.name`, и `.acc»). Все прочие пары
 * обязаны различаться, иначе это копипаста — ровно тот дефект, ради которого формы и разведены по
 * ключам (§14.6 запрещает конкатенацию, то есть чинить падеж в коде будет нечем).
 */
const RU_FORMS_MAY_MATCH: readonly string[] = ['name', 'acc'];

/** Запасное имя линии, у которой ни один признак не поднялся над порогом (D115, D229): гена у неё нет. */
const NICHE_GENERIC = 'generic';

/** Сущность ключа — id без префикса пространства: `tower:macrophage` → `macrophage` (§14.6). */
function entityOf(id: string): string {
  return id.slice(id.indexOf(':') + 1);
}

/** Записи агрегата в стабильном порядке: порядок ключей файла инвентарю не принадлежит. */
function rowsOf<T>(aggregate: Record<string, T>): T[] {
  return Object.keys(aggregate)
    .sort()
    .map((key) => aggregate[key]);
}

/** Сущности прототипа — четыре башни и восемь генов фазы 0 (§6.2, C5, поле `prototype`). */
function prototypeTowers(): string[] {
  return rowsOf(towers)
    .filter((tower) => tower.prototype)
    .map((tower) => entityOf(tower.id));
}

function prototypeGenes(): GeneRow[] {
  return rowsOf(genes).filter((gene) => gene.prototype);
}

/** Типы урона — перечисление схемы башни (§24.3): их семь, а башни прототипа занимают четыре. */
function damageTypes(): string[] {
  return [...towerSchema.properties.damageType.enum].sort().map(entityOf);
}

/** Ориентиры — из `landmarks` каждого биома (C3, D148). В фазе 0 биом один, но список не сужается. */
function landmarkIds(): string[] {
  const ids: string[] = [];
  for (const biome of rowsOf(biomes)) {
    for (const landmark of biome.landmarks) ids.push(landmark.id);
  }
  return [...new Set(ids)].sort();
}

/**
 * Признаки ниш фазы 0 — гены прототипа, которые являются признаками фенотипа (§8.9), плюс
 * безымянная `generic`. Имя линии пишется идентификатором ПРИЗНАКА (D229), а признаки — это ровно
 * те гены: `speed`, `hp` и три стойкости. Ниши фаз 1–2 имён не получают до своего контента
 * («Грабли» карточки), и здесь они не появляются потому, что их гены не `prototype`.
 */
function nicheTraits(): string[] {
  const traits = prototypeGenes()
    .filter((gene) => gene.phenotypeFeature)
    .map((gene) => entityOf(gene.id));
  return [...traits, NICHE_GENERIC].sort();
}

/** Поведенческие гены прототипа: у каждого есть подсказка игроку (C5, D128). */
function behaviorGenes(): string[] {
  return prototypeGenes()
    .filter((gene) => gene.kind === 'behavior')
    .map((gene) => entityOf(gene.id));
}

/** Пятнадцать шаблонов §8.14: двенадцать названы полем `gene.template`, три — только решениями. */
function templateIds(): string[] {
  const named = rowsOf(genes).map((gene) => gene.template);
  return [...new Set([...named, ...TEMPLATES_OUTSIDE_GENES])].sort();
}

/**
 * Контрмеры, которые `counterHints` способен назвать в фазе 0, — объединение `requiresAny` восьми
 * генов прототипа (D243): пятнадцать id, из них восемь башен, три вакцины, одно улучшение, одно
 * действие и две зоны.
 *
 * Выводится ИЗ ДАННЫХ, а не выписывается списком, и это требование самого решения: `counterHints`
 * берёт id из колонки C5 своего гена и расстановкой не ограничен — ген открывается контрмерой,
 * которой в расстановке может не быть вовсе. Список руками разошёлся бы с `genes.json` на первом
 * же новом гене, а инвентарь роняет сверку на ключе вне себя, то есть дописать строку позже было
 * бы нельзя, не тронув тест.
 */
function counterIds(): string[] {
  const ids: string[] = [];
  for (const gene of prototypeGenes()) {
    for (const id of gene.requiresAny) ids.push(id);
  }
  return [...new Set(ids)].sort();
}

/**
 * Пространство ключей контрмеры: `tower:mast_cell` → `tower.mast_cell`, `upgrade:b_cell.a1` →
 * `upgrade.b_cell.a1` (D243, §14.6).
 *
 * `biopsy` идёт без префикса (C5, §7.3) и контрмерой прототипного гена в фазе 0 не бывает; появись
 * он здесь — инвентарь обязан упасть, а не угадать пространство за данные.
 */
function counterPrefix(id: string): string {
  const colon = id.indexOf(':');
  if (colon < 0) throw new Error(`инвентарь: у контрмеры «${id}» нет пространства id (D37, D243)`);
  return `${id.slice(0, colon)}.${id.slice(colon + 1)}`;
}

/** Пространство ключей одной сущности: общий префикс и список полей (§14.6). */
interface KeyGroup {
  prefix: string;
  forms: readonly string[];
}

/**
 * Все сущности, у которых есть строки, — выведены из данных и схем, в стабильном порядке.
 *
 * Пространства двух групп пересекаются: четыре башни прототипа стоят и в расстановке (`{tower_name}`
 * с родительным падежом), и в колонке контрмер (`{counter_name}` именительным). Формы такой
 * сущности СКЛАДЫВАЮТСЯ — `add` дописывает недостающие к уже заведённой группе, — потому что ключи
 * у неё одни: две записи с одним префиксом дали бы по две строки отчёта на каждом расхождении.
 */
function keyGroups(): KeyGroup[] {
  const groups: KeyGroup[] = [];
  const add = (prefix: string, forms: readonly string[]): void => {
    let at = -1;
    for (let i = 0; i < groups.length; i++) if (groups[i].prefix === prefix) at = i;
    if (at < 0) {
      groups.push({ prefix, forms: [...forms] });
      return;
    }
    const merged = [...groups[at].forms];
    for (const form of forms) if (!merged.includes(form)) merged.push(form);
    groups[at] = { prefix, forms: merged };
  };

  for (const tower of prototypeTowers()) add(`tower.${tower}`, TOWER_FORMS);
  for (const id of counterIds()) add(counterPrefix(id), COUNTER_FORMS);
  for (const gene of prototypeGenes()) add(`gene.${entityOf(gene.id)}`, GENE_FORMS);
  for (const type of damageTypes()) add(`damage.${type}`, DAMAGE_FORMS);
  for (const landmark of landmarkIds()) add(`landmark.${landmark}`, LANDMARK_FORMS);
  for (const trait of nicheTraits()) add(`niche.${trait}`, NICHE_FORMS);
  for (const gene of behaviorGenes()) add(`behavior.${gene}`, BEHAVIOR_FORMS);
  return groups;
}

/** Обязательный инвентарь ключей словаря в стабильном порядке. */
function requiredKeys(): string[] {
  const keys: string[] = [...KEYS_OUTSIDE_DATA, ...UI_KEYS, ...templateIds().map((template) => `card.${template}`)];
  for (const group of keyGroups()) {
    for (const form of group.forms) keys.push(`${group.prefix}.${form}`);
  }
  return keys.sort();
}

/**
 * Имена плейсхолдеров строки — `{имя}`, отсортированные и без повторов.
 *
 * Порядок слов задаёт шаблон (§14.6), и у перевода он свой: «поле {tower_name} задерживало линию на
 * {sec} с» против «held the strain back {sec} s». Сравнивать позиции нельзя, сравнивается состав.
 * Повторы схлопываются по той же причине — `{counter_name}` встречается в `card.counter.two` один
 * раз, а `{price}` там же один, но ничто не мешает переводу повторить имя. Кратность имён при этом
 * не бесхозна: `card.counter.two` сверяет с ней `packages/core/test/i18n.test.ts`.
 */
function placeholdersOf(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) names.add(match[1]);
  return [...names].sort();
}

/** Ключи словаря в стабильном порядке: порядок записи в файле сверке не принадлежит. */
function keysOf(bundle: Bundle): string[] {
  return Object.keys(bundle).sort();
}

/**
 * Расхождения двух словарей — пустой список означает паритет. Строки списка читаемы намеренно: при
 * падении CI должен показывать ключ, а не «false !== true» (§14.6: расхождение валит CI).
 */
function parityErrors(source: Bundle, target: Bundle): string[] {
  const errors: string[] = [];
  for (const key of keysOf(source)) {
    if (!(key in target)) errors.push(`ключа «${key}» нет во втором словаре`);
  }
  for (const key of keysOf(target)) {
    if (!(key in source)) errors.push(`ключ «${key}» есть только во втором словаре`);
  }
  for (const key of keysOf(source)) {
    if (!(key in target)) continue;
    const a = placeholdersOf(source[key]).join(',');
    const b = placeholdersOf(target[key]).join(',');
    if (a !== b) errors.push(`у ключа «${key}» плейсхолдеры «${a}» против «${b}»`);
  }
  return errors;
}

/**
 * Расхождения словаря с инвентарём — пустой список означает совпадение. Проверяются обе стороны:
 * ключ инвентаря, которого нет в словаре, и ключ словаря, которого нет в инвентаре. Вторая сторона
 * не педантизм: ключ, который не читает никто, — это либо опечатка в имени (а настоящий ключ тогда
 * потерян), либо строка, оставшаяся от снятого решения.
 */
function inventoryErrors(bundle: Bundle): string[] {
  const errors: string[] = [];
  const required = requiredKeys();
  const present = new Set(keysOf(bundle));
  for (const key of required) {
    if (!present.has(key)) errors.push(`ключа «${key}» нет в словаре`);
  }
  const known = new Set(required);
  for (const key of keysOf(bundle)) {
    if (!known.has(key)) errors.push(`ключ «${key}» не назван инвентарём`);
  }
  return errors;
}

/**
 * Расхождения падежных форм с D239 и D240 — пустой список означает совпадение.
 *
 * В `ru.json` формы одной сущности обязаны различаться: совпадение — это копипаста, из-за которой
 * шаблон напечатает «меньше урона от Огонь». Исключение одно и оно грамматическое — пара
 * `.name`/`.acc` (`RU_FORMS_MAY_MATCH`). В `en.json` правило обратное: у английского имени падежей
 * нет, и форма обязана ПОВТОРЯТЬ `.name` дословно — иначе в словаре заведётся второе английское
 * имя той же сущности, и они разъедутся.
 */
function formErrors(bundle: Bundle, language: 'ru' | 'en'): string[] {
  const errors: string[] = [];
  for (const group of keyGroups()) {
    if (!group.forms.includes('name')) continue;
    const name = bundle[`${group.prefix}.name`];
    if (name === undefined) continue;
    if (language === 'en') {
      for (const form of group.forms) {
        const value = bundle[`${group.prefix}.${form}`];
        if (value === undefined || form === 'name' || value === name) continue;
        errors.push(`en: «${group.prefix}.${form}» = «${value}» не повторяет «${name}» (D240)`);
      }
      continue;
    }
    // Русские формы сравниваются ПОПАРНО, включая пару с `.name`: правило одно для всех форм, и
    // отдельная ветка «форма повторяет именительный» дала бы на одном дефекте две строки отчёта.
    for (const form of group.forms) {
      for (const other of group.forms) {
        if (form >= other) continue;
        const a = bundle[`${group.prefix}.${form}`];
        const b = bundle[`${group.prefix}.${other}`];
        if (a === undefined || b === undefined || a !== b) continue;
        if (RU_FORMS_MAY_MATCH.includes(form) && RU_FORMS_MAY_MATCH.includes(other)) continue;
        errors.push(`ru: «${group.prefix}.${form}» и «${group.prefix}.${other}» — одна строка «${a}»`);
      }
    }
  }
  return errors;
}

/** Копия словаря без одного ключа — вход проверки чувствительности. */
function without(bundle: Bundle, key: string): Bundle {
  const copy: Bundle = { ...bundle };
  delete copy[key];
  return copy;
}

/** Копия словаря без целого пространства ключей — вход проверки чувствительности. */
function withoutNamespace(bundle: Bundle, namespace: string): Bundle {
  const copy: Bundle = { ...bundle };
  for (const key of keysOf(copy)) {
    if (key.startsWith(`${namespace}.`)) delete copy[key];
  }
  return copy;
}

/** Словарь строками «ключ = значение» в стабильном порядке — вид, в котором его закрепляет снапшот. */
function bundleLines(bundle: Bundle): string[] {
  return keysOf(bundle).map((key) => `${key} = ${bundle[key]}`);
}

describe('T-0.4.5 · локализация RU/EN', () => {
  it('наборы ключей ru и en совпадают', () => {
    expect(keysOf(en)).toEqual(keysOf(ru));
    expect(keysOf(ru).length).toBeGreaterThan(0);
    expect(parityErrors(ru, en)).toEqual([]);
  });

  it('наборы ключей ru и en совпадают: у каждого ключа совпадают и плейсхолдеры', () => {
    for (const key of keysOf(ru)) {
      expect(placeholdersOf(en[key]), `плейсхолдеры ключа «${key}»`).toEqual(placeholdersOf(ru[key]));
    }
  });

  it('наборы ключей ru и en совпадают: удаление ключа из en.json роняет сверку', () => {
    const victim = 'card.T_RESIST';
    expect(ru[victim]).toBeTypeOf('string');
    expect(parityErrors(ru, without(en, victim))).toEqual([`ключа «${victim}» нет во втором словаре`]);
  });

  it('наборы ключей ru и en совпадают: лишний ключ в en.json роняет сверку', () => {
    const extra: Bundle = { ...en, 'card.T_NOPE': 'Nope' };
    expect(parityErrors(ru, extra)).toEqual(['ключ «card.T_NOPE» есть только во втором словаре']);
  });

  it('наборы ключей ru и en совпадают: потерянный в переводе плейсхолдер роняет сверку', () => {
    const victim = 'card.T_ROUTE';
    const broken: Bundle = { ...en, [victim]: en[victim].replace('{leak_share}', 'more') };
    expect(parityErrors(ru, broken)).toEqual([
      `у ключа «${victim}» плейсхолдеры «leak_share,route_name» против «route_name»`,
    ]);
  });

  it('наборы ключей ru и en совпадают: ключ — плоский путь через точки, значение — готовая строка', () => {
    // §14.6: `namespace.entity.field` через точки, не через двоеточие (двоеточие — формат внешних
    // id контента, D37), значение — готовая строка без сборки в коде.
    for (const key of keysOf(ru)) {
      expect(key, `форма ключа «${key}»`).toMatch(/^[a-z][a-z0-9_]*(\.[A-Za-z0-9_]+)+$/);
      expect(ru[key], `значение ключа «${key}»`).toBeTypeOf('string');
      expect(en[key], `значение ключа «${key}»`).toBeTypeOf('string');
      expect(ru[key].length, `пустое значение ключа «${key}»`).toBeGreaterThan(0);
      expect(en[key].length, `пустое значение ключа «${key}»`).toBeGreaterThan(0);
    }
  });

  it('наборы ключей ru и en совпадают: оба словаря держат инвентарь, выведенный из данных', () => {
    expect(inventoryErrors(ru)).toEqual([]);
    expect(inventoryErrors(en)).toEqual([]);
  });

  it('наборы ключей ru и en совпадают: ключ, пропавший из обоих словарей сразу, роняет инвентарь', () => {
    // Паритет такого не видит вовсе: он сравнивает словари только друг с другом.
    const victim = 'counter.placed';
    expect(parityErrors(without(ru, victim), without(en, victim))).toEqual([]);
    expect(inventoryErrors(without(ru, victim))).toEqual([`ключа «${victim}» нет в словаре`]);
  });

  it('наборы ключей ru и en совпадают: целое пространство, пропавшее из обоих словарей, роняет инвентарь', () => {
    const expected: string[] = [];
    for (const landmark of landmarkIds()) {
      for (const form of LANDMARK_FORMS) expected.push(`landmark.${landmark}.${form}`);
    }
    const stripped = withoutNamespace(ru, 'landmark');
    expect(parityErrors(stripped, withoutNamespace(en, 'landmark'))).toEqual([]);
    expect(inventoryErrors(stripped)).toEqual(expected.sort().map((key) => `ключа «${key}» нет в словаре`));
  });

  it('наборы ключей ru и en совпадают: ключ вне инвентаря роняет сверку', () => {
    // Т-киллер не стоит ни в расстановке прототипа, ни в `requiresAny` ни одного гена фазы 0, то
    // есть назвать его `counterHints` не может ничем: перевода у него в фазе 0 нет и быть не должно.
    const extra: Bundle = { ...ru, 'tower.t_killer.name': 'Т-киллер' };
    expect(inventoryErrors(extra)).toEqual(['ключ «tower.t_killer.name» не назван инвентарём']);
  });

  it('наборы ключей ru и en совпадают: имя есть у каждой контрмеры, которую называет фаза 0 (D243)', () => {
    // Пятнадцать id объединения `requiresAny` — восемь башен, три вакцины, одно улучшение, одно
    // действие, две зоны (D243). Число выписано намеренно: без него «все контрмеры» удержалось бы и
    // на пустом объединении, то есть на потерянном поле `requiresAny`.
    const ids = counterIds();
    expect(ids).toHaveLength(15);
    for (const id of ids) {
      const key = `${counterPrefix(id)}.name`;
      expect(ru[key], `RU-имя контрмеры «${id}»`).toBeTypeOf('string');
      expect(en[key], `EN-имя контрмеры «${id}»`).toBeTypeOf('string');
    }
    // И обратная сторона: имя ровно одной из них, пропавшее из ОБОИХ словарей, роняет инвентарь —
    // паритет такого не видит вовсе. Без вывода группы из данных здесь пришлось бы править список
    // руками, и блок «Чем ответить» напечатал бы игроку сырой id.
    const victim = 'action.relocate.name';
    expect(parityErrors(without(ru, victim), without(en, victim))).toEqual([]);
    expect(inventoryErrors(without(ru, victim))).toEqual([`ключа «${victim}» нет в словаре`]);
  });

  it('наборы ключей ru и en совпадают: падежные формы ru различны, а en повторяет .name', () => {
    expect(formErrors(ru, 'ru')).toEqual([]);
    expect(formErrors(en, 'en')).toEqual([]);
  });

  it('наборы ключей ru и en совпадают: именительный падеж вместо родительного роняет формы', () => {
    // «Грабли» карточки: §8.14 печатает «меньше урона от огня», а §6.1 даёт «Огонь». Подмена формы
    // именительным падежом и есть та ошибка, ради которой заведён отдельный ключ.
    const broken: Bundle = { ...ru, 'damage.oxidative.gen': ru['damage.oxidative.name'] };
    expect(formErrors(broken, 'ru')).toEqual([
      `ru: «damage.oxidative.gen» и «damage.oxidative.name» — одна строка «${ru['damage.oxidative.name']}»`,
    ]);
  });

  it('наборы ключей ru и en совпадают: английская форма, разошедшаяся с .name, роняет формы', () => {
    const broken: Bundle = { ...en, 'landmark.north_channel.gen': 'of the North Channel' };
    expect(formErrors(broken, 'en')).toEqual([
      `en: «landmark.north_channel.gen» = «of the North Channel» не повторяет «${en['landmark.north_channel.name']}» (D240)`,
    ]);
  });

  it('наборы ключей ru и en совпадают: значения обоих словарей закреплены снапшотом', () => {
    // Состав плейсхолдеров не видит ни перестановки имён внутри строки («идут группами по
    // {retargets} — переключений цели у {tower_name}: {n}»), ни подменённой единицы («п. п.» → «%»,
    // D238; « с» → « мс» при `{sec}` целыми десятыми, D236), ни переименованного ориентира.
    // Снапшот видит всё это и делает правку текста осознанной: она приезжает в ревью диффом.
    expect(bundleLines(ru)).toMatchSnapshot('ru');
    expect(bundleLines(en)).toMatchSnapshot('en');
  });
});
