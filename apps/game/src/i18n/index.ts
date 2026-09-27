/**
 * Подстановка строк — единственное место, где ключ превращается в текст (GDD §14.6).
 *
 * Граница §17.1 проходит ровно здесь: ядро языка не знает и отдаёт наружу `{ template, params }`,
 * где `params` — только id с префиксом (D128) и числа. Всё остальное — словарь: и сама строка, и
 * падежная форма имени, и знак числа. Собранной строки в ядре не появляется ни при каких
 * обстоятельствах, иначе паритет `ru`/`en` перестаёт существовать.
 *
 * Три обязательства §14.6, которые несёт этот файл:
 *
 * 1. **Плюрализация** — `Intl.PluralRules(locale).select(n)` даёт суффикс ключа (`ui.report.killed`
 *    → `ui.report.killed_few`). Русских форм три, английских две, и выбирать их кодом нельзя.
 * 2. **Числа** — `Intl.NumberFormat(locale)`; плейсхолдер с суффиксом `_signed` печатается с
 *    `signDisplay: 'always'`, потому что знак принадлежит показу, а не ядру (D238).
 * 3. **Падеж имени** — таблица D247, заданная ПАРАМИ (ключ, плейсхолдер). Форма, не названная
 *    таблицей, — `.name`, поэтому `{tower_name}` в ключе `ui.*` печатается именительным, а в
 *    шаблоне `card.T_HP` — родительным. Выбор формы принадлежит этому слою, а не ядру.
 *
 * Конкатенации здесь нет и в вызывающем коде её нет тоже: порядок слов задаёт шаблон, а правило
 * линтера на `apps/game/**` роняет и склейку двух `t()`, и подстановку имени в текстовый узел JSX
 * (§14.6 в редакции D249).
 */

/** Язык интерфейса: RU — источник истины, EN — перевод (§14.6, D240). */
export type Locale = 'ru' | 'en';

/**
 * Таблица D247: какой падежной формой печатается имя в конкретном плейсхолдере конкретного ключа.
 *
 * Каждая строка вычитана из управления в самом шаблоне §8.14 («меньше урона от…», «залп…», «перед…»,
 * «предпочитают…»), а не выбрана по вкусу. Пары, которых в таблице нет, печатаются `.name` — в том
 * числе все `{counter_name}`, `{niche_name}`, `{behavior_name}` и весь `ui.*`.
 */
const CASE_FORMS: Record<string, Record<string, string>> = {
  // Родительный: имя стоит после «от», «залп», «зону», «поле», «удары», «переключений цели у».
  'card.T_RESIST': { tower_name: 'gen', landmark: 'gen', damage_type_ru: 'gen' },
  'card.T_RESIST_SIGNAL': { tower_name: 'gen' },
  'card.T_SPEED': { tower_name: 'gen', landmark: 'gen' },
  'card.T_HP': { tower_name: 'gen' },
  'card.T_FEAR': { tower_name: 'gen' },
  'card.T_ARMOR': { tower_name: 'gen' },
  'card.T_GROUP': { tower_name: 'gen' },
  // Творительный: «ждут друг друга перед {choke_name}».
  'card.T_CHOKE': { choke_name: 'ins' },
  // Винительный: «предпочитают {route_name}», «закрепила {gene_name}».
  'card.T_ROUTE': { route_name: 'acc' },
  'card.T_CONSOLIDATE': { gene_name: 'acc' },
};

/** Форма имени по умолчанию — именительный падеж (D239, D247). */
const DEFAULT_FORM = 'name';

/** Суффикс плейсхолдера, которому знак рисует показ, а не ядро (D238). */
const SIGNED_SUFFIX = '_signed';

/** Плейсхолдер шаблона — `{имя}` (§14.6). */
const PLACEHOLDER = /\{([A-Za-z0-9_]+)\}/g;

/**
 * Id контента — `пространство:сущность` (D37). Ключ локализации получается заменой двоеточия точкой
 * и дописыванием формы: `tower:macrophage` → `tower.macrophage.name`, `upgrade:b_cell.a1` →
 * `upgrade.b_cell.a1.name`.
 */
const CONTENT_ID = /^[a-z][a-z0-9_]*:[A-Za-z0-9_.]+$/;

let locale: Locale = 'ru';
// Имя модульной переменной — не `bundle`: этим именем контракт §14.6 зовёт ПАРАМЕТР `setLocale`,
// и тень над ним читалась бы как опечатка.
let current: Record<string, string> = {};

/**
 * Поставить язык и его словарь — §14.6 дословно.
 *
 * Словарь приходит целиком и готовым: читает файл вызывающая сторона (`bootstrap`), потому что
 * ввод-вывод живёт в точке входа (§17.1). Смена языка на лету — T-1.10.
 *
 * @param l язык интерфейса
 * @param bundle плоский словарь `namespace.entity.field` → строка
 */
export function setLocale(l: Locale, bundle: Record<string, string>): void {
  locale = l;
  current = bundle;
}

/**
 * Собрать видимую игроку строку по ключу — §14.6 дословно.
 *
 * Пропавший ключ и непереданный плейсхолдер роняют вызов, а не печатают заглушку: строка, которую
 * видит игрок, приходит ключом, и молчаливый `undefined` в интерфейсе означал бы ключ вместо текста
 * на экране — ровно ту поломку, ради которой §14.6 и запрещает сборку в коде.
 *
 * @param key ключ словаря
 * @param params числа и id с префиксом — то, что отдаёт ядро
 */
export function t(key: string, params?: Record<string, string | number>): string {
  const template = template_(key, params);
  return template.replace(PLACEHOLDER, (_whole: string, name: string) => value_(key, name, params));
}

/**
 * Строка ключа с учётом плюрализации.
 *
 * Форма числа выбирается ДО поиска точного ключа: семейство `_one`/`_few`/`_many` и одиночный ключ
 * не пересекаются, а `Intl.PluralRules` — единственное место, где решается, какая из трёх русских
 * форм подходит числу (§14.6).
 *
 * @param key ключ словаря
 * @param params параметры вызова: `n` выбирает форму
 */
function template_(key: string, params?: Record<string, string | number>): string {
  const n = params?.n;
  if (typeof n === 'number') {
    const plural = `${key}_${new Intl.PluralRules(locale).select(n)}`;
    if (has(plural)) return current[plural];
  }
  if (!has(key)) throw new Error(`i18n: ключа «${key}» нет в словаре ${locale}`);
  return current[key];
}

/**
 * Значение одного плейсхолдера: число, имя сущности или готовая строка.
 *
 * @param key ключ шаблона — по нему таблица D247 выбирает падеж
 * @param name имя плейсхолдера
 * @param params параметры вызова
 */
function value_(key: string, name: string, params?: Record<string, string | number>): string {
  const value = params?.[name];
  if (value === undefined) throw new Error(`i18n: ключу «${key}» не передан плейсхолдер {${name}}`);
  if (typeof value === 'number') return number_(name, value);
  return CONTENT_ID.test(value) ? entityName(key, name, value) : value;
}

/**
 * Число в записи языка. Суффикс `_signed` добавляет знак у положительных: ядро отдаёт целое со
 * своим знаком и второй раз его не рисует (D238).
 *
 * @param name имя плейсхолдера
 * @param value целое из ядра
 */
function number_(name: string, value: number): string {
  const options: Intl.NumberFormatOptions = name.endsWith(SIGNED_SUFFIX) ? { signDisplay: 'always' } : {};
  return new Intl.NumberFormat(locale, options).format(value);
}

/**
 * Голое число в записи языка — цена в строке магазина, где имя и цена стоят в разных ячейках (D288).
 * Слов здесь нет, поэтому и ключа нет: запись та же, что `t()` даёт числовому плейсхолдеру.
 *
 * @param value число
 */
export function formatNumber(value: number): string {
  return number_('', value);
}

/**
 * Имя сущности в форме, которой требует шаблон (D247, D239).
 *
 * @param key ключ шаблона
 * @param name имя плейсхолдера
 * @param id id контента с префиксом пространства
 */
function entityName(key: string, name: string, id: string): string {
  const form = CASE_FORMS[key]?.[name] ?? DEFAULT_FORM;
  const nameKey = `${id.replace(':', '.')}.${form}`;
  if (!has(nameKey)) throw new Error(`i18n: имени «${nameKey}» нет в словаре ${locale}`);
  return current[nameKey];
}

/**
 * Есть ли у словаря СОБСТВЕННЫЙ такой ключ.
 *
 * Спрашивается собственный, а не `undefined` значения: словарь — обычный объект разобранного JSON,
 * поэтому `current['constructor']` вернул бы функцию из `Object.prototype`, и ключ-опечатка вида
 * `toString` проехал бы в разметку функцией.
 *
 * @param key ключ словаря
 */
function has(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(current, key);
}
