/**
 * T-0.4.5 · сверка строк `card.T_*` с таблицей шаблонов §8.14.
 *
 * Тест живёт в проекте `core`, а не в `content`, по одной причине: список плейсхолдеров каждого
 * шаблона объявлен в `TEMPLATE_PLACEHOLDERS` ядра (T-0.4.3) — это единственное место, где он живёт
 * в коде, — а пакет `content` ядра не видит (§17.1). Паритет двух языков между собой проверяет
 * `packages/content/test/i18n.test.ts`; здесь оба языка сверяются с ОДНОЙ таблицей, то есть
 * согласованные, но одинаково неверные строки тоже падают.
 *
 * Что именно ловится (§14.6: «ключ `card.T_*` обязан содержать ровно те плейсхолдеры, что заданы
 * шаблоном»): имя, которого нет в таблице, — строка просит у панели данных, которых `buildParams`
 * не вернёт; пропущенное имя — число посчитано и потеряно; шестнадцатый ключ `card.T_*` — шаблон,
 * которого не выбирает `pickTemplate`.
 *
 * **Ключи вне таблицы пятнадцати проверяются тем же способом и тем же строгим равенством.**
 * `card.header`, `card.counter.one`/`.two` и `behavior.<ген>.hint` шаблонами §8.14 не покрыты, а
 * плейсхолдеры у них есть, и `buildParams` их не возвращает: заголовок и блок «Чем ответить»
 * панель собирает сама (D230). Их эталон выписан ниже списком `NON_TEMPLATE_PLACEHOLDERS`, и
 * умолчание у него строгое: ключ, которого в списке нет, обязан быть без плейсхолдеров вовсе.
 * Иначе `{price}`, переименованный в `{cost}`, остаётся зелёным в обоих языках сразу и печатает
 * игроку «Ответ: Нейтрофил ({cost} АТФ)».
 *
 * **Повторы имён считаются отдельно.** Состав плейсхолдеров схлопывает `Set`, поэтому вторая
 * контрмера D232, выродившаяся в повтор первой («Ответ: X (30 АТФ) или X»), по составу
 * неотличима от правильной строки: `{counter_name_2}` → `{counter_name}` меняет только КРАТНОСТЬ.
 * Её и сравнивает отдельная проверка по списку с повторами.
 *
 * Режим ядра (§17.2) действует и на этот файл: чисел ИГРЫ здесь нет, `Math.*` не участвует, обход
 * `Set` идёт только через явную сортировку, а эталон шаблонов берётся из таблицы ядра, а не
 * выписывается второй копией — второй список плейсхолдеров разъехался бы с первым молча.
 *
 * Сами тексты строк — единицы («п. п.» против «%»), падежи и ПОРЯДОК плейсхолдеров внутри строки —
 * закреплены снапшотом словарей в `packages/content/test/i18n.test.ts`: состав имён перестановку
 * `{n}` и `{retargets}` не видит принципиально, а второму снапшоту тех же строк здесь было бы
 * нечего добавить.
 *
 * **Почему в имени теста `card.T_`, а не `card.T_*`.** Критерий карточки зовёт эти тесты фильтром
 * `-t "плейсхолдеры card.T_* совпадают с таблицей"`, а `-t` у Vitest — это РЕГУЛЯРНОЕ выражение, где
 * `_*` читается как «ноль или больше подчёркиваний». Имени со звёздочкой такой шаблон не находит
 * вовсе: прогон молча пропускает ВСЕ тесты файла и выходит с кодом 0, то есть критерий зеленел бы
 * вхолостую. Имя выбрано так, чтобы команда карточки находила его дословно и исполняла: против
 * имени без звёздочки шаблон `card.T_*` совпадает как регэксп, и критерий карточки исполняется
 * буква в букву. `card.T_` — настоящий префикс всех пятнадцати ключей, а не усечение.
 */
import { describe, expect, it } from 'vitest';

import enJson from '@antigen/content/i18n/en.json';
import ruJson from '@antigen/content/i18n/ru.json';

import { CARD_HEADER_PLACEHOLDERS, TEMPLATE_IDS, TEMPLATE_PLACEHOLDERS } from '../src/explain/templates';

/** Словарь локали: плоские ключи `namespace.entity.field` → готовая строка (§14.6). */
type Bundle = Record<string, string>;

const ru = ruJson as Bundle;
const en = enJson as Bundle;

/** Пространство ключа шаблона: `card.<id шаблона>` (§14.6, D230). */
const CARD_PREFIX = 'card.';

/** Начало имени плейсхолдера контрмеры: `{counter_name}` и `{counter_name_2}` блока «Чем ответить» (D232). */
const COUNTER_NAME_PREFIX = 'counter_name';

/**
 * Плейсхолдеры ключей, которых таблица пятнадцати не покрывает. Эталон выписан здесь для тех из
 * них, которых в коде нет нигде: эти строки наполняет панель карт (T-0.6.5), а не `buildParams`.
 *
 * Исключение одно — заголовок. Его плейсхолдеры в коде ЕСТЬ (D244: `params` несёт плейсхолдеры
 * шаблона и заголовка сразу), поэтому эталоном ему служит `CARD_HEADER_PLACEHOLDERS` ядра, а не
 * список, выписанный рядом: второй список разъехался бы с первым молча, и строка заголовка просила
 * бы у панели значение, которого `buildParams` не кладёт.
 *
 * - `card.header` — «Поколение {gen} · линия „{niche_name}“»: заголовок отделён от шаблона D230, но
 *   значения обоих его плейсхолдеров кладёт ядро (D244) — имя линии считается по центроидам
 *   предэволюционной популяции, которой у панели уже нет.
 * - `card.counter.one`/`.two` — блок «Чем ответить», собираемый из `counterHints[]` (D230); вторая
 *   контрмера названа своим именем, потому что их ровно две и они разные (D232).
 * - `behavior.<ген>.hint` — колонка «Подсказка игроку» канона C5 дословно: у `path_preference` там
 *   `{route_name}`, у `choke_pause` — текст без единого плейсхолдера. Вторая запись стоит списком
 *   явно, хотя совпадает с умолчанием: ключ назван карточкой, и молчание о нём читалось бы как
 *   «про него забыли».
 * - `ui.shop.item` — строка магазина с подстановкой (D252, T-0.5.7): «{tower_name} {price}»
 *   вайрфрейма §14.2. `{tower_name}` в ней печатается именительным — форма, не названная таблицей
 *   D247. «ВЫБРАНО: …» ушло вместе со старой панелью (D288).
 * - `ui.hud.atp`, `ui.hud.wave`, `ui.hud.generation`, `ui.hud.core` и `ui.hud.seed` — верхняя
 *   полоса HUD (D252, T-0.6.5): «АТФ 118», «Волна 7/20», «Поколение 7», «Ядро 1000» и сид
 *   «#3A7F19C2». Значение стоит В САМОЙ подписи, поэтому у них шаблон, а не голое слово: §14.6
 *   запрещает дописывать число к подписи в коде. Наполняет их `renderHud` из снимка забега,
 *   `tuning.run.waves` и остатка АТФ из стора интерфейса.
 *
 * Прочие ключи `ui.*` фазы 0 подстановки не ведут вовсе и идут умолчанием.
 *
 * Умолчание для всех прочих ключей — ПУСТОЙ набор: имя собственное (`tower.*`, `gene.*`,
 * `damage.*`, `niche.*`, `landmark.*`) и причина недоступности (`counter.locked`, `counter.placed`)
 * подстановки не ведут вовсе.
 */
const NON_TEMPLATE_PLACEHOLDERS: Record<string, readonly string[]> = {
  'card.header': CARD_HEADER_PLACEHOLDERS,
  'card.counter.one': ['counter_name', 'price'],
  'card.counter.two': ['counter_name', 'price', 'counter_name_2'],
  'behavior.path_preference.hint': ['route_name'],
  'behavior.choke_pause.hint': [],
  'ui.shop.item': ['tower_name', 'price'],
  'ui.hud.atp': ['atp'],
  'ui.hud.wave': ['wave', 'waves'],
  'ui.hud.generation': ['generation'],
  'ui.hud.core': ['hp'],
  // D325: плашка и табло выбранного врага — HP точным числом, замедление, снятое HP и сумма группы
  'ui.selected.hp': ['hp', 'max'],
  'ui.selected.slow': ['pct'],
  'ui.selected.loss': ['n'],
  'ui.selected.sum': ['n'],
  'ui.hud.seed': ['seed'],
  'ui.hud.defeat': ['wave', 'waves'],
  'ui.hud.victory': ['waves'],
  // Строки интерфейса D288 с подстановкой (§14.2, таблица строк вайрфреймов): их наполняет интерфейс
  // забега из снимка, стора и контента; имена сущностей — id с префиксом, печатаются именительным.
  'ui.hud.value.atp': ['atp'],
  'ui.hud.value.income': ['income'],
  'ui.hud.income_title': ['base', 'kills', 'leaked', 'perfect', 'wave'],
  'ui.hud.atp_income': ['atp', 'base', 'income', 'kills', 'leaked', 'perfect', 'wave'],
  'ui.hud.value.core': ['hp'],
  'ui.hud.value.core_max': ['max'],
  'ui.hud.value.wave': ['wave', 'waves'],
  'ui.hud.value.time': ['minutes', 'seconds'],
  'ui.hud.core_aria': ['hp', 'max'],
  'ui.panel.threats': ['gen'],
  'ui.card.count.in_wave': ['n'],
  'ui.card.count.on_field': ['n'],
  'ui.card.find_aria': ['niche_name'],
  'ui.card.change.pp': ['gene_name', 'delta_signed'],
  'ui.card.change.plain': ['gene_name', 'delta_signed'],
  'ui.card.change.gen': ['gen'],
  'ui.card.more_aria': ['niche_name'],
  'ui.card.show_aria': ['tower_name'],
  'ui.detail.title': ['niche_name'],
  'ui.detail.tower_title': ['tower_name', 'price'],
  'ui.detail.tower_type': ['damage_name', 'range'],
  'ui.shop.item_title': ['tower_name', 'role', 'price'],
  'ui.hud.progress_aria': ['wave'],
  'ui.button.speed': ['k'],
  'ui.button.speed_aria': ['k'],
  'ui.status.creature': ['niche_name'],
  'ui.status.placing': ['tower_name'],
  'ui.status.tower': ['tower_name'],
  'ui.status.detail': ['niche_name'],
  'ui.status.card': ['niche_name'],
  'ui.creature.carrier': ['niche_name'],
  'ui.creature.carrier_sub': ['gen'],
  'ui.creature.other_sub': ['gen'],
  'ui.creature.gene.pct': ['gene_name', 'value'],
  'ui.creature.gene.plain': ['gene_name', 'value'],
  'ui.creature.gene.sec': ['gene_name', 'value'],
};

/** Ключ строки шаблона по его id из `TEMPLATE_IDS`. */
function cardKey(template: string): string {
  return `${CARD_PREFIX}${template}`;
}

/**
 * Имена плейсхолдеров строки — `{имя}`, отсортированные и без повторов. Порядок имён в строке
 * задаёт язык, а не таблица (§14.6 отдаёт порядок слов шаблону), поэтому сравнивается состав.
 */
function placeholdersOf(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) names.add(match[1]);
  return [...names].sort();
}

/**
 * Имена плейсхолдеров строки С ПОВТОРАМИ, отсортированные. Отличие от `placeholdersOf` несущее:
 * `Set` схлопывает кратность, а подмена одного имени другим, УЖЕ присутствующим в строке, меняет
 * только её (D232).
 */
function placeholderList(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/\{([A-Za-z0-9_]+)\}/g)) names.push(match[1]);
  return names.sort();
}

/** Имена контрмер строки с повторами: `{counter_name}` и `{counter_name_2}` (D232). */
function counterNames(text: string): string[] {
  return placeholderList(text).filter((name) => name.startsWith(COUNTER_NAME_PREFIX));
}

/** Ожидаемый состав плейсхолдеров шаблона — из таблицы ядра, отсортированный тем же ключом. */
function expectedOf(template: string): string[] {
  const list = TEMPLATE_PLACEHOLDERS[template];
  if (list === undefined) throw new RangeError(`у шаблона «${template}» нет строки в TEMPLATE_PLACEHOLDERS`);
  return [...list].sort();
}

/** Ключи `card.T_*` словаря в стабильном порядке. */
function cardTemplateKeys(bundle: Bundle): string[] {
  return Object.keys(bundle)
    .filter((key) => key.startsWith(`${CARD_PREFIX}T_`))
    .sort();
}

/**
 * Расхождения словаря с таблицей — пустой список означает совпадение. Список читаемый: при падении
 * CI обязан назвать ключ и разницу, а не «false !== true» (§14.6).
 */
function templateErrors(bundle: Bundle): string[] {
  const errors: string[] = [];
  for (const template of TEMPLATE_IDS) {
    const key = cardKey(template);
    const text = bundle[key];
    if (text === undefined) {
      errors.push(`строки «${key}» нет в словаре`);
      continue;
    }
    const actual = placeholdersOf(text).join(',');
    const expected = expectedOf(template).join(',');
    if (actual !== expected) errors.push(`у строки «${key}» плейсхолдеры «${actual}» против таблицы «${expected}»`);
  }
  const extra = cardTemplateKeys(bundle).filter((key) => !TEMPLATE_IDS.includes(key.slice(CARD_PREFIX.length)));
  for (const key of extra) errors.push(`ключ «${key}» не назван таблицей пятнадцати`);
  return errors;
}

/**
 * Расхождения словаря с эталоном по ключам ВНЕ таблицы пятнадцати — пустой список означает
 * совпадение. Ключ, которого нет в `NON_TEMPLATE_PLACEHOLDERS`, обязан быть без плейсхолдеров:
 * новый плейсхолдер — это новое поле, которое кто-то обязан положить в `params`, и его появление
 * не бывает молчаливым.
 */
function otherKeyErrors(bundle: Bundle): string[] {
  const errors: string[] = [];
  for (const key of Object.keys(bundle).sort()) {
    if (key.startsWith(`${CARD_PREFIX}T_`)) continue;
    const actual = placeholdersOf(bundle[key]).join(',');
    const expected = [...(NON_TEMPLATE_PLACEHOLDERS[key] ?? [])].sort().join(',');
    if (actual !== expected) errors.push(`у строки «${key}» плейсхолдеры «${actual}» против эталона «${expected}»`);
  }
  return errors;
}

describe('T-0.4.5 · локализация RU/EN', () => {
  it('плейсхолдеры card.T_ совпадают с таблицей', () => {
    expect(templateErrors(ru)).toEqual([]);
    expect(templateErrors(en)).toEqual([]);
    for (const template of TEMPLATE_IDS) {
      expect(placeholdersOf(ru[cardKey(template)]), `ru ${template}`).toEqual(expectedOf(template));
      expect(placeholdersOf(en[cardKey(template)]), `en ${template}`).toEqual(expectedOf(template));
    }
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: ключей card.T_* ровно столько, сколько шаблонов', () => {
    const expected = [...TEMPLATE_IDS].map(cardKey).sort();
    expect(cardTemplateKeys(ru)).toEqual(expected);
    expect(cardTemplateKeys(en)).toEqual(expected);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: лишний плейсхолдер в ru.json роняет сверку', () => {
    const victim = cardKey('T_ROUTE');
    const broken: Bundle = { ...ru, [victim]: `${ru[victim]} {counter}` };
    expect(templateErrors(broken)).toEqual([
      `у строки «${victim}» плейсхолдеры «counter,leak_share,route_name» против таблицы «leak_share,route_name»`,
    ]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: пропущенный плейсхолдер в ru.json роняет сверку', () => {
    const victim = cardKey('T_CONSOLIDATE');
    const broken: Bundle = { ...ru, [victim]: ru[victim].replace('{gene_name}', 'ген') };
    expect(templateErrors(broken)).toEqual([`у строки «${victim}» плейсхолдеры «» против таблицы «gene_name»`]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: шестнадцатый ключ card.T_* роняет сверку', () => {
    const broken: Bundle = { ...ru, [cardKey('T_NOPE')]: 'Поколение {gen}: шестнадцатый шаблон' };
    expect(templateErrors(broken)).toEqual([`ключ «${cardKey('T_NOPE')}» не назван таблицей пятнадцати`]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: у ключей вне таблицы плейсхолдеры заданы эталоном', () => {
    expect(otherKeyErrors(ru)).toEqual([]);
    expect(otherKeyErrors(en)).toEqual([]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: card.header просит ровно то, что кладёт ядро (D244)', () => {
    // Заголовок таблицей пятнадцати не покрыт (D230), но его значения кладёт `buildParams` — у
    // КАЖДОЙ карты, независимо от шаблона (D244). Значит у строки заголовка и у ядра один эталон:
    // разойдись они, панель напечатала бы игроку «линия „{niche_name}“» с именем плейсхолдера
    // вместо имени линии, а паритет ru/en этого не увидел бы — переименование симметрично.
    for (const [language, bundle] of [
      ['ru', ru],
      ['en', en],
    ] as const) {
      expect(placeholdersOf(bundle['card.header']), `${language} card.header`).toEqual(
        [...CARD_HEADER_PLACEHOLDERS].sort(),
      );
    }

    // Плейсхолдер, который заголовок просит, а ядро не кладёт, роняет сверку.
    const broken: Bundle = { ...ru, 'card.header': `${ru['card.header']} ({niche})` };
    expect(otherKeyErrors(broken)).toEqual([
      'у строки «card.header» плейсхолдеры «gen,niche,niche_name» против эталона «gen,niche_name»',
    ]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: переименованный {price} в card.counter.one роняет сверку', () => {
    // Панель кладёт в `params` цену под именем `price` (C6, блок «Чем ответить»); строка, просящая
    // `{cost}`, напечатает игроку имя плейсхолдера вместо числа, а паритет ru/en этого не увидит:
    // переименование в обоих языках симметрично.
    const victim = 'card.counter.one';
    const broken: Bundle = { ...ru, [victim]: ru[victim].replace('{price}', '{cost}') };
    expect(otherKeyErrors(broken)).toEqual([
      `у строки «${victim}» плейсхолдеры «cost,counter_name» против эталона «counter_name,price»`,
    ]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: card.counter.two называет две РАЗНЫЕ контрмеры', () => {
    // D232: контрмер ровно две, и вторая — другая. Проверка идёт по списку с повторами: состав
    // имён вырождение «X или X» не видит, потому что `Set` схлопывает кратность.
    const expected = [COUNTER_NAME_PREFIX, `${COUNTER_NAME_PREFIX}_2`].sort();
    for (const [language, bundle] of [
      ['ru', ru],
      ['en', en],
    ] as const) {
      expect(counterNames(bundle['card.counter.two']), `${language} card.counter.two`).toEqual(expected);
      expect(counterNames(bundle['card.counter.one']), `${language} card.counter.one`).toEqual([COUNTER_NAME_PREFIX]);
    }
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: вторая контрмера, ставшая повтором первой, роняет сверку', () => {
    const victim = 'card.counter.two';
    const text = ru[victim].replace('{counter_name_2}', '{counter_name}');
    expect(counterNames(text)).toEqual([COUNTER_NAME_PREFIX, COUNTER_NAME_PREFIX]);
    expect(otherKeyErrors({ ...ru, [victim]: text })).toEqual([
      `у строки «${victim}» плейсхолдеры «counter_name,price» против эталона «counter_name,counter_name_2,price»`,
    ]);
  });

  it('плейсхолдеры card.T_ совпадают с таблицей: плейсхолдеров {counter} и {zone_name} нет ни в одной строке', () => {
    // D230 снял `{counter}` (блок «Чем ответить» панель собирает из `counterHints[]` своими
    // ключами), D242 — `{zone_name}` (зону называют `{tower_name}` и `{landmark}`). Ни один из них
    // не вправе вернуться ни в одну строку словаря — включая `card.header` и `card.counter.*`,
    // которых таблица пятнадцати не покрывает.
    for (const bundle of [ru, en]) {
      for (const key of Object.keys(bundle).sort()) {
        expect(placeholdersOf(bundle[key]), `плейсхолдеры ключа «${key}»`).not.toContain('counter');
        expect(placeholdersOf(bundle[key]), `плейсхолдеры ключа «${key}»`).not.toContain('zone_name');
      }
    }
  });
});
