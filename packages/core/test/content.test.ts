/**
 * T-0.1.10 · индекс контента: `canonicalJson`, `contentHash`, `loadContent`.
 *
 * Три имени проверяются по-разному, и путать их нельзя.
 *
 * `canonicalJson` — это JSON-сериализация с одним изменением: ключи объекта отсортированы на всех
 * уровнях вложенности (§17.1). Всё остальное — экранирование строк, порядок элементов массива,
 * запись чисел — совпадает с `JSON.stringify`, поэтому часть эталонов ниже прямо сравнивается с
 * ним. Сортировка сравнивает строки оператором `<`, то есть по кодовым единицам UTF-16, а не
 * `localeCompare`: локаль машины не должна попадать в `contentHash`.
 *
 * `contentHash` — поле `ContentIndex`, а не функция (канон C13), и считается оно по
 * канонизированному JSON **прочитанных файлов**, а не по собранному индексу (§17.1, C13: «FNV по
 * канонизированному JSON контента»). Разница наблюдаема: `unlock` объявлен обязательным полем схемы
 * биома и лежит в `biomes.json`, но `loadBiome` его в `BiomeData` не переносит. Хэш по индексу такую
 * правку не заметил бы, и смена условий разблокировки не пометила бы реплеи несовместимыми (§17.6).
 * Поэтому `unlock` стоит отдельной строкой в тесте чувствительности ниже.
 *
 * Эталонных значений самого хэша в тесте нет намеренно: ветки `towers`, `genes` и `tuning`
 * допишут дни 2 и 3, и золотое число сломалось бы на первой же из них, ничего не поймав.
 * Проверяются свойства, названные критерием: устойчивость, чувствительность и ширина.
 *
 * Данные биома берутся по имени пакета — `@antigen/content/data/biomes.json`, как в `grid.test.ts`:
 * контент лежит агрегатом, ключ объекта совпадает с `id` записи.
 */
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';

import type { BiomeJson } from '../src/content/biome';
import { GENE_COUNT, GENE_IDS, loadBiome } from '../src/content/biome';
import type { GeneJson, RawContentFiles, TowerJson, TuningJson } from '../src/content/index';
import { canonicalJson, loadContent } from '../src/content/index';
import { buildDistBase } from '../src/flowfield/flowfield';

const bloodstreamJson: BiomeJson = biomesJson['biome:bloodstream'];

/**
 * Ветки `towers` и `genes` пришли с T-0.2.1, ветка `tuning` — с T-0.2.3 (раздел `run`, D179), и в
 * `RawContentFiles` все они обязательны: `contentHash` считается по прочитанным файлам (D159), и
 * необязательное поле означало бы контент, молча выпавший из хэша. Тесты биома их не трогают,
 * поэтому здесь они стоят одной константой — важно только, что во всех сравнениях ниже они
 * одинаковы.
 */
const otherFiles = {
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
};

/**
 * Изменяемая копия `BiomeJson`: сам тип объявлен через `readonly`, а тестам нужно трогать
 * отдельные значения. Копия делается кругом через JSON — глубокая, без общих ссылок с оригиналом.
 */
interface MutableBiomeJson {
  id: string;
  width: number;
  height: number;
  map: string[];
  spawns: { x: number; y: number }[];
  core: { x: number; y: number };
  routeTagRules: { tag: number; rows?: number[]; cols?: number[] }[];
  waveCapTicks: number;
  lockedGenes: string[];
  landmarks: { id: string; kind: string; cells: { x0: number; y0: number; x1: number; y1: number }[] }[];
  /** В `BiomeData` не переносится, но в файле есть — и в `contentHash` входить обязано. */
  unlock: { rp: number };
}

function cloneBloodstream(): MutableBiomeJson {
  return JSON.parse(JSON.stringify(bloodstreamJson)) as MutableBiomeJson;
}

/** Индекс из одного биома; ключ берётся из `id`, чтобы правку `id` тоже можно было проверить. */
function indexFrom(biome: MutableBiomeJson): ReturnType<typeof loadContent> {
  return loadContent({ biomes: { [biome.id]: biome }, ...otherFiles });
}

/** Хэш контента из одного биома с внесённой правкой. */
function hashWith(mutate: (biome: MutableBiomeJson) => void): string {
  const biome = cloneBloodstream();
  mutate(biome);
  return indexFrom(biome).contentHash;
}

const baseFiles: RawContentFiles = { biomes: { 'biome:bloodstream': bloodstreamJson }, ...otherFiles };

// ── Критерий карточки ────────────────────────────────────────────────────────────────────────

it('canonicalJson даёт одну и ту же строку для двух объектов, различающихся только порядком ключей', () => {
  const first = { b: 1, a: 2 };
  const second = { a: 2, b: 1 };
  expect(canonicalJson(first)).toBe(canonicalJson(second));
  expect(canonicalJson(first)).toBe('{"a":2,"b":1}');

  // «Грабли» карточки: сортировка обязана работать на всех уровнях вложенности, иначе хэш
  // разъедется между машинами. Порядок ключей различается здесь на трёх уровнях сразу.
  const deepFirst = { z: { y: 1, x: { n: 1, m: 2 } }, a: [{ q: 1, p: 2 }] };
  const deepSecond = { a: [{ p: 2, q: 1 }], z: { x: { m: 2, n: 1 }, y: 1 } };
  expect(canonicalJson(deepFirst)).toBe(canonicalJson(deepSecond));
  expect(canonicalJson(deepFirst)).toBe('{"a":[{"p":2,"q":1}],"z":{"x":{"m":2,"n":1},"y":1}}');

  // И то же самое на настоящем контенте: два набора файлов с одинаковыми биомами в разном
  // порядке ключей дают одну строку, а значит один `contentHash`.
  const other = cloneBloodstream();
  other.id = 'biome:test_second';
  const straight = loadContent({
    biomes: { 'biome:bloodstream': bloodstreamJson, 'biome:test_second': other },
    ...otherFiles,
  });
  const reversed = loadContent({
    biomes: { 'biome:test_second': other, 'biome:bloodstream': bloodstreamJson },
    ...otherFiles,
  });
  expect(canonicalJson(straight)).toBe(canonicalJson(reversed));
  expect(straight.contentHash).toBe(reversed.contentHash);
});

it('contentHash от одного индекса устойчив между вызовами', () => {
  const first = loadContent(baseFiles).contentHash;

  // Устойчив между сборками одного и того же входа: индекс — чистая функция от файлов, и хэш
  // считается на каждой сборке заново, а не читается из кэша.
  expect(loadContent(baseFiles).contentHash).toBe(first);
  expect(loadContent(baseFiles).contentHash).toBe(first);
});

it('contentHash меняется при изменении любого значения биома', () => {
  const base = loadContent(baseFiles).contentHash;

  // По правке на каждое поле `BiomeData`: id, карта, входы, ядро, routeTag, потолок волны,
  // замороженные гены и все три части ориентира.
  const changed: { what: string; hash: string }[] = [
    { what: 'id', hash: hashWith((b) => (b.id = 'biome:other')) },
    // Ряд 1 — `##++…`; правка третьего символа меняет одну клетку и не трогает длину ряда.
    { what: 'map', hash: hashWith((b) => (b.map[1] = `###${b.map[1].slice(3)}`)) },
    { what: 'spawns', hash: hashWith((b) => (b.spawns[0].y = 3)) },
    { what: 'core', hash: hashWith((b) => (b.core.x = 20)) },
    { what: 'routeTagRules', hash: hashWith((b) => (b.routeTagRules[0].tag = 4)) },
    { what: 'waveCapTicks', hash: hashWith((b) => (b.waveCapTicks = 2401)) },
    { what: 'lockedGenes', hash: hashWith((b) => b.lockedGenes.push('gene:speed')) },
    { what: 'landmarks[].id', hash: hashWith((b) => (b.landmarks[0].id = 'north_channel_2')) },
    { what: 'landmarks[].kind', hash: hashWith((b) => (b.landmarks[0].kind = 'choke')) },
    { what: 'landmarks[].cells', hash: hashWith((b) => (b.landmarks[0].cells[0].x1 = 21)) },
    // Поле файла, которого нет в `BiomeData`: ловит хэш, посчитанный по индексу вместо файлов.
    { what: 'unlock (нет в BiomeData)', hash: hashWith((b) => (b.unlock.rp = 99999)) },
  ];

  for (const one of changed) {
    expect(one.hash, `правка «${one.what}» не изменила contentHash`).not.toBe(base);
  }

  // Правки не должны совпадать и между собой: одинаковый хэш у двух разных биомов означал бы,
  // что часть данных до канонизации не доезжает.
  for (let i = 0; i < changed.length; i++) {
    for (let j = i + 1; j < changed.length; j++) {
      expect(changed[i].hash, `«${changed[i].what}» и «${changed[j].what}» дали один хэш`).not.toBe(changed[j].hash);
    }
  }
});

it('contentHash имеет ширину, названную §17.1', () => {
  // §17.1: FNV-1a 32 по канонизированному JSON, то есть ровно 8 шестнадцатеричных цифр.
  const hash = loadContent(baseFiles).contentHash;
  expect(hash).toHaveLength(8);
  expect(hash).toMatch(/^[0-9a-f]{8}$/);

  // Ведущие нули не срезаются: 8 цифр — это ширина, а не «до восьми». Шестьдесят четыре разных
  // индекса — достаточная выборка, чтобы поймать `toString(16)` без `padStart`.
  for (let i = 0; i < 64; i++) {
    const probe = cloneBloodstream();
    probe.id = `biome:p${i}`;
    expect(indexFrom(probe).contentHash).toMatch(/^[0-9a-f]{8}$/);
  }
});

// ── canonicalJson ────────────────────────────────────────────────────────────────────────────

describe('canonicalJson', () => {
  it('пишет без пробелов', () => {
    expect(canonicalJson({ b: [1, 2], a: { c: true } })).toBe('{"a":{"c":true},"b":[1,2]}');
    expect(canonicalJson({ b: [1, 2], a: { c: true } })).not.toContain(' ');
  });

  it('сохраняет порядок элементов массива', () => {
    expect(canonicalJson([3, 1, 2])).toBe('[3,1,2]');
    expect(canonicalJson([3, 1, 2])).not.toBe(canonicalJson([1, 2, 3]));
    expect(canonicalJson({ a: ['b', 'a'] })).toBe('{"a":["b","a"]}');
  });

  it('на скалярах совпадает с JSON.stringify', () => {
    expect(canonicalJson(null)).toBe('null');
    expect(canonicalJson(true)).toBe('true');
    expect(canonicalJson(false)).toBe('false');
    expect(canonicalJson(0)).toBe('0');
    expect(canonicalJson(-17)).toBe('-17');
    expect(canonicalJson('bloodstream')).toBe('"bloodstream"');
  });

  it('экранирует строки так же, как JSON.stringify', () => {
    const value = { a: 'кавычка " и слэш \\ и перевод\n и таб\t' };
    expect(canonicalJson(value)).toBe(JSON.stringify(value));
  });

  it('сортирует ключи по кодовым единицам UTF-16, а не по локали', () => {
    // localeCompare в ru-RU поставил бы «a» перед «Z»; кодовая единица «Z» (0x5A) меньше «a» (0x61).
    expect(canonicalJson({ a: 1, Z: 2 })).toBe('{"Z":2,"a":1}');
    expect(canonicalJson({ ёж: 1, ель: 2 })).toBe('{"ель":2,"ёж":1}');
  });

  it('роняет undefined и функции там же, где их роняет JSON', () => {
    expect(canonicalJson({ b: undefined, a: 1 })).toBe('{"a":1}');
    expect(canonicalJson([undefined, 1])).toBe('[null,1]');
    expect(canonicalJson(undefined)).toBe('null');
  });

  it('видит типизированный массив объектом с индексами-ключами', () => {
    // `BiomeData.cells` и `routeTag` — `Uint8Array`, и в канонизацию они попадают как есть.
    // Ключи у него — индексы, то есть строки, и сортируются они как строки: «10» раньше «2».
    expect(canonicalJson(new Uint8Array([1, 2, 3]))).toBe('{"0":1,"1":2,"2":3}');
    expect(canonicalJson(new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]))).toBe(
      '{"0":0,"1":1,"10":10,"2":2,"3":3,"4":4,"5":5,"6":6,"7":7,"8":8,"9":9}',
    );
    // Главное свойство сохраняется: правка любого элемента меняет строку.
    expect(canonicalJson(new Uint8Array([1, 2, 3]))).not.toBe(canonicalJson(new Uint8Array([1, 2, 4])));
  });
});

// ── loadContent ──────────────────────────────────────────────────────────────────────────────

describe('loadContent', () => {
  it('собирает ветку biomes через loadBiome', () => {
    const content = loadContent(baseFiles);
    const direct = loadBiome(bloodstreamJson);
    const biome = content.biomes['biome:bloodstream'];

    expect(Object.keys(content.biomes)).toEqual(['biome:bloodstream']);
    expect(biome.id).toBe('biome:bloodstream');
    expect(biome.width).toBe(24);
    expect(biome.height).toBe(16);
    expect(biome.cells).toEqual(direct.cells);
    expect(biome.routeTag).toEqual(direct.routeTag);
    expect(biome.lockedGenes).toEqual(direct.lockedGenes);
    expect(biome.landmarks).toEqual(direct.landmarks);
    expect(biome.waveCapTicks).toBe(direct.waveCapTicks);
  });

  it('строит distBase один раз на биом при загрузке (D77)', () => {
    const content = loadContent(baseFiles);
    // Ветка заведена по биому и ровно по тем же ключам: `startWave` берёт её готовой и Дейкстру на
    // старте волны не гоняет (D77 — «одно на биом, строится при загрузке»).
    expect(Object.keys(content.distBase)).toEqual(Object.keys(content.biomes));

    const biome = content.biomes['biome:bloodstream'];
    expect(content.distBase[biome.id]).toHaveLength(biome.width * biome.height);
    expect(Array.from(content.distBase[biome.id])).toEqual(Array.from(buildDistBase(biome)));
    // Ссылка одна на весь индекс: второе чтение той же ветки — тот же буфер, а не копия.
    expect(content.distBase[biome.id]).toBe(content.distBase[biome.id]);
  });

  it('раскладывает ключи биомов в один и тот же порядок независимо от порядка файла', () => {
    const other = cloneBloodstream();
    other.id = 'biome:aaa';
    const straight = loadContent({
      biomes: { 'biome:aaa': other, 'biome:bloodstream': bloodstreamJson },
      ...otherFiles,
    });
    const reversed = loadContent({
      biomes: { 'biome:bloodstream': bloodstreamJson, 'biome:aaa': other },
      ...otherFiles,
    });
    expect(Object.keys(straight.biomes)).toEqual(['biome:aaa', 'biome:bloodstream']);
    expect(Object.keys(reversed.biomes)).toEqual(['biome:aaa', 'biome:bloodstream']);
  });

  it('отклоняет запись, ключ которой не совпадает с её id', () => {
    // Раскладка агрегата держится на равенстве ключа и `id`; расхождение — испорченный контент,
    // а не повод молча выбрать одно из двух (P2 «движок владеет состоянием», §24.3).
    expect(() => loadContent({ biomes: { 'biome:typo': bloodstreamJson }, ...otherFiles })).toThrow(/biome:typo/);
  });

  it('роняет загрузку на испорченной карте биома', () => {
    // Проверка того, что индекс не глотает отказ `loadBiome`.
    const broken = cloneBloodstream();
    broken.map[1] = broken.map[1].replace('+', '?');
    expect(() => indexFrom(broken)).toThrow(/неизвестный символ/);
  });

  it('не держит ссылок на исходный JSON', () => {
    const source = cloneBloodstream();
    const content = indexFrom(source);
    const biome = content.biomes[source.id];
    const capBefore = biome.waveCapTicks;
    const landmarkBefore = biome.landmarks[0].id;

    source.waveCapTicks = 9999;
    source.landmarks[0].id = 'изменено после загрузки';

    // Сверять здесь `contentHash` больше нечего: он поле, посчитанное на сборке, и остался бы
    // прежним даже при общей ссылке. Отсутствие ссылок видно только по самим данным индекса.
    expect(biome.waveCapTicks).toBe(capBefore);
    expect(biome.landmarks[0].id).toBe(landmarkBefore);

    // И правка источника значимая: пересборка из него даёт уже другой хэш.
    expect(indexFrom(source).contentHash).not.toBe(content.contentHash);
  });
});

// ── Долг дня 1: `lockedGenes` с непустым списком (закрывает T-0.2.1) ─────────────────────────

describe('loadBiome с непустым lockedGenes', () => {
  /**
   * Журнал дня 1 оставил это открытым: «`loadBiome` на непустом списке падает — таблицы «id гена →
   * индекс» до `genes.json` нет». Таблица `GENE_IDS` в ядре появилась там же, поэтому загрузка
   * работает; чего не было — проверки. Биом синтетический: в `bloodstream` список пуст (§24.3), а
   * непустой — только у `lymph_node`, биома фазы 2 (C3, C5).
   */
  function withLockedGenes(ids: string[]): ReturnType<typeof loadBiome> {
    const biome = cloneBloodstream();
    biome.id = 'biome:test_locked';
    biome.lockedGenes = ids;
    return loadBiome(biome);
  }

  it('переводит список id в 22 флага по порядку GENE_IDS', () => {
    // `lymph_node` запирает `path_preference`, потому что вход там один (C3, C5); второй id взят
    // из другого конца таблицы, чтобы поймать перепутанный порядок.
    const locked = withLockedGenes(['gene:path_preference', 'gene:mutability']).lockedGenes;
    expect(locked).toHaveLength(22);
    expect(locked[GENE_IDS.indexOf('gene:path_preference')]).toBe(1);
    expect(locked[GENE_IDS.indexOf('gene:mutability')]).toBe(1);

    let raised = 0;
    for (let i = 0; i < locked.length; i++) raised += locked[i];
    expect(raised, 'подняты только два флага').toBe(2);
  });

  it('роняет загрузку на неизвестном гене', () => {
    expect(() => withLockedGenes(['gene:no_such_gene'])).toThrow(/gene:no_such_gene/);
  });

  it('доходит до индекса через loadContent', () => {
    const biome = cloneBloodstream();
    biome.id = 'biome:test_locked';
    biome.lockedGenes = ['gene:path_preference'];
    const content = loadContent({ biomes: { 'biome:test_locked': biome }, ...otherFiles });
    const flags = content.biomes['biome:test_locked'].lockedGenes;
    expect(flags[GENE_IDS.indexOf('gene:path_preference')]).toBe(1);
    // И тот же ген есть в `genes.json`: раньше эти две таблицы существовали порознь.
    expect(content.genes[GENE_IDS.indexOf('gene:path_preference')].id).toBe('gene:path_preference');
  });
});

// ── T-0.2.1: ветки `towers` и `genes` индекса ────────────────────────────────────────────────

/**
 * Проверки ниже пришли из `packages/content/test/schema.test.ts`, и переезд у них не косметический.
 * §17.1 задаёт направление зависимостей дословно — «content → core → sim-cli | apps/game», — а
 * `@antigen/core` в `devDependencies` пакета `content` эту стрелку разворачивал: `pnpm install`
 * печатал «WARN There are cyclic workspace dependencies: packages/content, packages/core». Всё,
 * чему нужно ядро, живёт здесь; в пакете `content` осталось то, что он проверяет сам про себя —
 * данные против схем.
 *
 * `@antigen/content/data/*.json` в эту сторону импортируется свободно: ядро уже зависит от
 * контента, и файлы биома читаются так же с дня 1.
 */

/** Ключи агрегата в стабильном порядке: обход объекта не должен зависеть от порядка файла. */
function sortedKeys(aggregate: Record<string, unknown>): string[] {
  return Object.keys(aggregate).sort();
}

// ── Долг дня 1: две копии порядка генов ──────────────────────────────────────────────────────

it('порядок genes.json совпадает с GENE_IDS ядра поимённо', () => {
  // Критерий T-0.2.1 сверяет `genes.json` сам с собой — «индексы образуют 0–21 без пропусков и
  // дублей». Здесь — вторая копия того же порядка: таблица ядра, по которой `loadBiome` переводит
  // `lockedGenes` биома в 22 флага, а `Genome = Int32Array(22)` раскладывает гены по слотам.
  // Сверка поимённая и по обеим сторонам: «столько же» и «те же имена в тех же местах».
  expect(GENE_IDS).toHaveLength(GENE_COUNT);
  expect(sortedKeys(otherFiles.genes)).toHaveLength(GENE_COUNT);

  const byIndex: string[] = [];
  for (const id of sortedKeys(otherFiles.genes)) {
    const gene = otherFiles.genes[id];
    byIndex[gene.index] = gene.id;
  }
  expect(byIndex).toEqual(GENE_IDS.slice());

  for (let i = 0; i < GENE_COUNT; i++) {
    expect(byIndex[i], `index ${i}: genes.json даёт «${byIndex[i]}», GENE_IDS — «${GENE_IDS[i]}»`).toBe(GENE_IDS[i]);
  }
});

// ── Стык с контентом: ветки индекса и contentHash ────────────────────────────────────────────

describe('loadContent на данных пакета', () => {
  it('собирает ветки towers и genes', () => {
    const content = loadContent(baseFiles);
    expect(Object.keys(content.towers)).toEqual(sortedKeys(otherFiles.towers));
    expect(content.genes).toHaveLength(GENE_COUNT);
    for (let i = 0; i < GENE_COUNT; i++) {
      expect(content.genes[i].index, `слот ${i}`).toBe(i);
      expect(content.genes[i].id, `слот ${i}`).toBe(GENE_IDS[i]);
    }
    // Числа прототипа доезжают до индекса без потерь: D162 (поле замедления mast_cell 350 ‰,
    // D105) и D112 (ведущий `hitDamage` нейтрофила).
    expect(content.towers['tower:mast_cell'].effects).toEqual([{ kind: 'slow_field_permille', value: 350 }]);
    expect(content.towers['tower:neutrophil'].hitDamage).toBe(12);
  });

  it('считает contentHash с учётом towers, genes и tuning (D159)', () => {
    const base = loadContent(baseFiles).contentHash;
    expect(base).toMatch(/^[0-9a-f]{8}$/);

    // Ветки, добавленные T-0.2.1, обязаны входить в хэш: иначе правка числа башни не пометила бы
    // реплеи несовместимыми (§17.6) и не сбросила бы кэш (§17.11).
    const towersEdited = JSON.parse(JSON.stringify(otherFiles.towers)) as Record<string, TowerJson>;
    towersEdited['tower:macrophage'].cost = 101;
    expect(loadContent({ ...baseFiles, towers: towersEdited }).contentHash).not.toBe(base);

    const genesEdited = JSON.parse(JSON.stringify(otherFiles.genes)) as Record<string, GeneJson>;
    genesEdited['gene:speed'].max = 2.1;
    expect(loadContent({ ...baseFiles, genes: genesEdited }).contentHash).not.toBe(base);

    // И ветка `tuning`, добавленная T-0.2.3 (D179): правка ручки — это правка контента, а `run`
    // прямо задаёт HP ядра, то есть исход волны.
    const tuningEdited = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    tuningEdited.run.coreHp = 900;
    expect(loadContent({ ...baseFiles, tuning: tuningEdited }).contentHash).not.toBe(base);
  });

  it('доводит ветку tuning до индекса и роняет дробную ручку (D179)', () => {
    const content = loadContent(baseFiles);
    expect(content.tuning.version).toBe(1);
    expect(content.tuning.run.coreHp).toBe(667);
    expect(content.tuning.run.waves).toBe(15);
    expect(content.tuning.run.leakDamageDivisor).toBe(1);

    const broken = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    broken.run.coreHp = 999.5;
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/run\.coreHp/);

    const zero = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    zero.run.coreHp = 0;
    expect(() => loadContent({ ...baseFiles, tuning: zero })).toThrow(/run\.coreHp/);
  });

  it('доводит до индекса переключатель coreHpRestore и роняет нелогическое значение (D198)', () => {
    // D198: ручка названа каноном C14 и колонкой «Как изменить» D22, поэтому она обязана быть
    // настоящим полем индекса, а не подразумеваемой правдой. Исполняет флаг день 6 (T-0.6.4):
    // забега как последовательности волн в фазе 0 ещё нет.
    expect(loadContent(baseFiles).tuning.run.coreHpRestore).toBe(true);

    const broken = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    (broken.run as { coreHpRestore: unknown }).coreHpRestore = 1;
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/run\.coreHpRestore/);
  });

  it('роняет делитель урона утечки меньше единицы (D199)', () => {
    // Делитель — знаменатель урона ядру (`trunc(biomassCost / divisor)`): ноль дал бы деление на
    // ноль посреди волны, отрицательный — лечение ядра утечкой.
    const zero = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    zero.run.leakDamageDivisor = 0;
    expect(() => loadContent({ ...baseFiles, tuning: zero })).toThrow(/run\.leakDamageDivisor/);

    const fraction = JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
    fraction.run.leakDamageDivisor = 1.5;
    expect(() => loadContent({ ...baseFiles, tuning: fraction })).toThrow(/run\.leakDamageDivisor/);
  });

  it('роняет загрузку на неизвестном kind эффекта (§24.3, D162)', () => {
    const broken = JSON.parse(JSON.stringify(otherFiles.towers)) as Record<string, TowerJson>;
    broken['tower:mast_cell'].effects = [{ kind: 'slow_field_percent', value: 35 }];
    expect(() => loadContent({ ...baseFiles, towers: broken })).toThrow(/slow_field_percent/);
  });

  it('роняет загрузку на пропуске гена', () => {
    const broken = JSON.parse(JSON.stringify(otherFiles.genes)) as Record<string, GeneJson>;
    delete broken['gene:mutability'];
    expect(() => loadContent({ ...baseFiles, genes: broken })).toThrow(/index 21/);
  });
});
