/**
 * Индекс контента: сборка `ContentIndex` из уже прочитанных JSON и хэш контента (GDD §17.1, C13).
 *
 * Ввода-вывода здесь нет и быть не может: `packages/core` не импортирует ни Node API, ни `fetch`
 * (§17.1), поэтому файлы читает вызывающая сторона — `apps/game` через `fetch` (T-0.5.1), `sim-cli`
 * через `fs` (T-0.2.7), тесты через импорт JSON, — а `loadContent` остаётся чистой функцией от
 * разобранного JSON. Функция, которая внутри позвала бы `fs`, сломала бы и Worker дня 6, и
 * браузерную сборку дня 5.
 *
 * На дне 1 в индексе одна ветка — `biomes`. Остальные дописывают, не переписывая файл: `towers` и
 * `genes` — T-0.2.1, `tuning` — T-0.3.1, палитру — T-0.5.2, fallback-волны — T-0.9.4.
 */

import { fnv1a32Str } from '../hash/fnv';
import type { BiomeData, BiomeJson } from './biome';
import { loadBiome } from './biome';

/**
 * Прочитанные файлы пакета `content` — вход `loadContent`.
 *
 * Раскладка: контент лежит агрегатами, ключ записи совпадает с её `id` (`data/biomes.json` —
 * объект `{ "biome:bloodstream": { … } }`). Причина в §17.1: `apps/game` грузит контент через
 * `fetch` и каталог перечислить не может, а манифеста файлов ни один документ не описывает —
 * значит число файлов фиксировано, и поле здесь ровно одно на файл.
 *
 * Поля добавляются вместе с ветками индекса: `towers` и `genes` — T-0.2.1, `tuning` — T-0.3.1.
 */
export interface RawContentFiles {
  /** Содержимое `packages/content/data/biomes.json`. */
  biomes: Record<string, BiomeJson>;
}

/**
 * Индекс контента — объявление C13. На дне 1 заполнена одна ветка: остальные приходят с их
 * контентом, и каждая описана в карточке своего дня.
 */
export interface ContentIndex {
  /** Ключ — `id` биома с префиксом пространства (D37), значение — разобранный `BiomeData`. */
  biomes: Record<string, BiomeData>;
  /**
   * Хэш контента — поле индекса, как объявляет канон C13, а не отдельная функция: `init(content,
   * contentHash)` дня 6 и `contentMismatch` дня 10 берут его готовым и сами не считают.
   *
   * Самоссылочности здесь нет: хэш считается по `RawContentFiles`, то есть по прочитанным файлам,
   * а не по индексу, в котором он лежит.
   */
  contentHash: string;
}

/**
 * Сравнение строк по кодовым единицам UTF-16.
 *
 * Именно оператор `<`, а не `localeCompare`: порядок сортировки в локали зависит от машины и
 * версии ICU, и `contentHash`, посчитанный через него, разъехался бы между разработчиком и CI —
 * ровно та ошибка, от которой канонизация и защищает (§17.1, «Грабли» T-0.1.10).
 */
function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Канонизированный JSON: та же сериализация, что у `JSON.stringify`, но ключи каждого объекта
 * отсортированы, и это верно на всех уровнях вложенности (§17.1).
 *
 * Всё остальное совпадает с `JSON.stringify` намеренно: экранирование строк, запись чисел, порядок
 * элементов массива, пропуск `undefined` и функций в свойствах объекта и их замена на `null` в
 * массиве. `JSON.stringify` уже пишет без пробелов, поэтому «без пробелов» из §17.1 отдельного кода
 * не требует.
 *
 * Типизированные массивы (`BiomeData.cells`, `routeTag`, `lockedGenes`) — обычные объекты с
 * ключами-индексами, и сюда они попадают как объекты: `{"0":1,"1":2}`. Ключи у них строковые,
 * поэтому сортируются как строки («10» раньше «2»); на свойство «любая правка значения меняет
 * строку» это не влияет, а именно оно и нужно `contentHash`.
 *
 * Чего здесь нет: `toJSON`, циклических ссылок и `bigint` — в контенте их не бывает, а тихо
 * поддержать их значило бы завести второе, необъявленное правило канонизации.
 */
export function canonicalJson(v: unknown): string {
  if (v === null) return 'null';

  const kind = typeof v;
  if (kind === 'string' || kind === 'number' || kind === 'boolean') return JSON.stringify(v);
  // `undefined`, функция и символ: в свойстве объекта они отбрасываются (ниже), в массиве и на
  // верхнем уровне JSON пишет на их месте `null`.
  if (kind === 'undefined' || kind === 'function' || kind === 'symbol') return 'null';
  if (kind === 'bigint') throw new TypeError('canonicalJson: bigint не сериализуется в JSON');

  if (Array.isArray(v)) {
    const items: string[] = [];
    for (let i = 0; i < v.length; i++) items.push(canonicalJson(v[i]));
    return `[${items.join(',')}]`;
  }

  const obj = v as Record<string, unknown>;
  const keys = Object.keys(obj);
  keys.sort(compareCodeUnits);
  const entries: string[] = [];
  for (const key of keys) {
    const value = obj[key];
    const valueKind = typeof value;
    if (value === undefined || valueKind === 'function' || valueKind === 'symbol') continue;
    entries.push(`${JSON.stringify(key)}:${canonicalJson(value)}`);
  }
  return `{${entries.join(',')}}`;
}

/**
 * Хэш контента: FNV-1a 32 по канонизированному JSON **прочитанных файлов**, записанный восемью
 * hex-цифрами (§17.1, §17.4, C13 — «FNV по канонизированному JSON контента»). Это то значение, по
 * которому реплей и чекпоинт узнают, что контент сменился (C13, §17.6).
 *
 * Считается именно от `RawContentFiles`, а не от собранного индекса, и это не стилистика.
 * Загрузчики переносят в индекс не всё: `unlock` объявлен обязательным полем схемы биома и лежит в
 * `biomes.json`, но в `BiomeData` не попадает. Хэш по индексу такую правку не заметил бы —
 * проверено, — и смена условий разблокировки не пометила бы реплеи несовместимыми (§17.6) и не
 * сбросила бы кэш, где ключ — `version` + `contentHash` (§17.11).
 *
 * Ширина фиксирована: `padStart` дописывает ведущие нули, иначе хэш вроде `0x00abcdef` вышел бы
 * шестью цифрами и сравнение строк в реплее сломалось бы на одном забеге из 256.
 */
function hashContentFiles(files: RawContentFiles): string {
  return fnv1a32Str(canonicalJson(files)).toString(16).padStart(8, '0');
}

/**
 * Прочитанные JSON → `ContentIndex`. Чистая функция: ни файлов, ни времени, ни ГСЧ.
 *
 * Ключи биомов вставляются отсортированными — порядок ключей индекса не должен зависеть от порядка
 * записей в файле (§17.2 «стабильный порядок»). Для `contentHash` это ничего не меняет
 * (`canonicalJson` сортирует сам), но делает одинаковыми и обходы индекса.
 *
 * Расхождение ключа и `id` записи — отказ, а не выбор одного из двух: раскладка агрегата держится
 * на их равенстве, а испорченный контент обязан ронять загрузку (P2 «движок владеет состоянием»,
 * §24.3 — там же по этой причине падает неизвестный символ карты в `loadBiome`).
 */
export function loadContent(files: RawContentFiles): ContentIndex {
  const biomes: Record<string, BiomeData> = {};
  const ids = Object.keys(files.biomes);
  ids.sort(compareCodeUnits);
  for (const id of ids) {
    const json = files.biomes[id];
    if (json.id !== id) {
      throw new Error(`content: ключ «${id}» в biomes.json не совпадает с id записи «${json.id}»`);
    }
    biomes[id] = loadBiome(json);
  }
  return { biomes, contentHash: hashContentFiles(files) };
}
