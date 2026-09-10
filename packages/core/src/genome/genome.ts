/**
 * Геном: `Int32Array(22)`, имена генов в индексы, диапазоны и дикий тип (GDD §7.2, §7.7, C5).
 *
 * Что здесь есть и чего нет. В файле нет ни одного числа игры: диапазоны, умолчания и стоимости
 * лежат в `packages/content/data/genes.json` и приезжают сюда через `ContentIndex` (§18.5,
 * контракт T-0.2.2 — «`GENE_RANGE[i]` и `GENE_INT[i]` собираются из `genes.json` при загрузке
 * контента, а не пишутся в коде»). Единственное, что ядро держит своим, — **порядок** генов
 * (`GENE_IDS` в `content/biome.ts`): индекс гена — это раскладка хэшируемого состояния, а не
 * настроечное число.
 *
 * Обе таблицы генов объявлены здесь интерфейсом `GeneTables` и собираются здесь же
 * (`buildGeneTables`), а **живут** полями `ContentIndex`: `loadContent` зовёт сборку один раз на
 * прочитанный контент, и читатель пишет `GENE_RANGE[i]` — дословно форму §8.17 и контракта
 * карточки. Прецедент поля-производной в индексе — `contentHash` (D159).
 *
 * Единицы. `Genome` хранит непрерывные гены в промилле (`scale = 1000`), а `group_size`,
 * `armor_shell` и `split_on_death` — как есть (`scale = 1`, C5, §7.2). Всё, что здесь считается
 * из контента, переводится в эти же единицы хранения, поэтому `GENE_RANGE[speed]` равен 1400, а
 * `GENE_RANGE[group_size]` — 7.
 *
 * Дробные числа контента (`0.6`, `−2.4`, `1.4`) переводятся в целые через `roundHalfUp` — единственную
 * функцию округления ядра (D81). `Math.trunc(0.6 * 1000)` дал бы верный ответ на этих данных, но
 * на первом же коэффициенте, у которого двоичное представление лежит чуть ниже цели, молча
 * потерял бы единицу; `roundHalfUp` этого класса ошибок не имеет.
 */

import { GENE_COUNT } from '../content/biome';
import type { ContentIndex, GeneData } from '../content/index';
import { roundHalfUp } from '../math/int';

/** `Genome = Int32Array(22)`, порядок индексов — порядок таблицы C5 (§7.2, §17.5). */
export type Genome = Int32Array;

/**
 * Имена генов в индексы — форма, которой пользуется псевдокод §8.17 (`GENE.mutability`,
 * `GENE.group_size`, `GENE.decoy`). Имя — id без префикса пространства: `gene:speed` → `speed`.
 *
 * Таблица записана литералом, а не выведена из `GENE_IDS`, ради типа: `GENE.speed` проверяется
 * компилятором, а `Record<string, number>` пропустил бы опечатку и вернул `undefined` — то есть
 * ген номер «не число» в горячем цикле. Цена — вторая копия порядка внутри ядра, и она
 * закрыта тестом «`GENE` совпадает с `GENE_IDS` поимённо» (`packages/core/test/phenotype.test.ts`),
 * тем же приёмом, каким T-0.2.1 закрыла сверку `genes.json` с `GENE_IDS`.
 */
export const GENE = {
  speed: 0,
  hp: 1,
  resist_kinetic: 2,
  resist_oxidative: 3,
  resist_enzymatic: 4,
  group_size: 5,
  path_preference: 6,
  choke_pause: 7,
  armor_shell: 8,
  size: 9,
  regen: 10,
  resist_signal: 11,
  tower_fear: 12,
  decoy: 13,
  swarm: 14,
  burrow: 15,
  split_on_death: 16,
  camouflage: 17,
  spores: 18,
  toxin: 19,
  latency: 20,
  mutability: 21,
} as const;

/** Имя гена без префикса пространства — ключ `GENE`. */
export type GeneName = keyof typeof GENE;

/**
 * Число контента (единицы игрока) в единицы хранения `Genome`.
 *
 * `roundHalfUp` работает с милли-единицами, поэтому вход умножается на 1000 сверх `scale`:
 * `toStorage(0.6, 1000)` = `roundHalfUp(600000)` = 600.
 *
 * Экспортируется с T-0.3.2: границы диапазона (`gene.min`, `gene.max`) нужны правилу 1
 * нормализации в тех же единицах, в каких лежит геном, и вторая копия перевода разошлась бы с
 * этой на первом же коэффициенте, у которого двоичное представление лежит чуть ниже цели.
 */
export function toStorage(value: number, scale: number): number {
  return roundHalfUp(value * scale * 1000);
}

/**
 * Две таблицы генов, выведенные из `genes.json` при загрузке контента.
 *
 * Имена полей — это имена §8.17 (`GENE_RANGE[i]`, `GENE_INT[i]`) и контракта T-0.2.2, поэтому они
 * записаны как в документах, а не приведены к `camelCase` остальных полей `ContentIndex`:
 * читатель дня 3 пишет `const { GENE_RANGE, GENE_INT } = content;` и дальше — дословный псевдокод.
 *
 * Форма — индексируемая, а не вызов `GENE_RANGE(content)[i]`: контракт требует «собираются из
 * `genes.json` **при загрузке контента**», то есть один раз на индекс. Функция строила бы массивы
 * заново на каждый вызов — в цикле мутации это 48 потомков × до 3 генов аллокаций за поколение.
 *
 * Модульной константой они быть не могут (это была бы копия чисел контента в исходнике, §18.5,
 * либо глобальное состояние, зависящее от порядка загрузки), поэтому `ContentIndex` их наследует:
 * `interface ContentIndex extends GeneTables`.
 */
export interface GeneTables {
  /**
   * `GENE_RANGE[i]` — ширина диапазона гена `i` в единицах хранения: `(max − min) × scale`.
   *
   * Единиц документы не называют, и это выбор (записан в журнале дня): единицы хранения —
   * единственная трактовка, при которой сходятся оба потребителя. Оператор мутации §8.17 берёт
   * `cap = trunc(amplitudePermille × GENE_RANGE[i])` и прибавляет результат прямо к `genome[i]`, а
   * правило 8 нормализации (C5) называет для `speed`/`hp`/`size`/`mutability` ровно
   * 1.4 / 3.5 / 1.3 / 1.5, то есть те же числа в промилле, и «`range = max − min`» для
   * целочисленных генов.
   */
  readonly GENE_RANGE: Int32Array;
  /**
   * `GENE_INT[i]` — 1 у целочисленного гена (`scale = 1`), 0 у непрерывного.
   *
   * Читатель один и назван §8.17: «`if (GENE_INT[i] && d === 0) d = ±1`» — целому гену мутация не
   * имеет права дать нулевую дельту, иначе `group_size` и `armor_shell` не двигались бы вовсе.
   */
  readonly GENE_INT: Uint8Array;
}

/**
 * Сборка обеих таблиц по разобранным записям генов; единственный вызов — `loadContent`.
 *
 * Вход — готовый массив `GeneData` (индекс = индекс гена), а не `ContentIndex`: на момент вызова
 * индекса ещё нет, он этими таблицами и достраивается.
 */
export function buildGeneTables(genes: readonly GeneData[]): GeneTables {
  const range = new Int32Array(GENE_COUNT);
  const int = new Uint8Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    const gene = genes[i];
    range[i] = toStorage(gene.max - gene.min, gene.scale);
    int[i] = gene.scale === 1 ? 1 : 0;
  }
  return { GENE_RANGE: range, GENE_INT: int };
}

/**
 * Дикий тип — геном из колонки «по умолчанию» (§7.7): HP 40, скорость 1.2 кл/с, все стойкости 0,
 * `group_size` 2, все поведения 0, стоимость 10.
 *
 * Это **не** нулевой массив, и разница наблюдаема: у `new Int32Array(22)` `size` равен 0, а не
 * 1.0, и формула §7.6 даёт `maxHp = 0` и индекс таблицы `sizeMul` вне ряда. Умолчания берутся из
 * `genes.json` по всем 22 генам, включая запертые, — запертый ген хранится со значением по
 * умолчанию (§7.7).
 */
export function wildTypeGenome(content: ContentIndex): Genome {
  const g = new Int32Array(GENE_COUNT);
  for (let i = 0; i < GENE_COUNT; i++) {
    const gene = content.genes[i];
    g[i] = toStorage(gene.default, gene.scale);
  }
  return g;
}

/**
 * Геном слота популяции — вид на 22 слова плоского `Int32Array(64 × 22)` (§8.3).
 *
 * Аргумент объявлен структурно (`{ genomes }`), а не типом `Population`: сам тип заводит T-0.3.3, а
 * вызов §8.17 записан как `genomeAt(population, slot)` и обязан работать дословно. Структурная
 * форма даёт это без перегрузок и без зависимости дня 2 от дня 3 (решение про раскладку кода).
 *
 * Возвращается `subarray`, то есть **вид**, а не копия: популяция и есть плоский массив, копия на
 * каждый доступ была бы аллокацией в оценке 256 прогонов. Обратная сторона — запись в
 * возвращённый геном меняет популяцию; там, где нужна копия, §8.17 зовёт `copyGenome`.
 */
export function genomeAt(store: { readonly genomes: Int32Array }, slot: number): Genome {
  const at = slot * GENE_COUNT;
  return store.genomes.subarray(at, at + GENE_COUNT);
}
