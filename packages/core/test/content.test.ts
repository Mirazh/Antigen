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

import type { BiomeJson } from '../src/content/biome';
import { loadBiome } from '../src/content/biome';
import type { RawContentFiles } from '../src/content/index';
import { canonicalJson, loadContent } from '../src/content/index';

const bloodstreamJson: BiomeJson = biomesJson['biome:bloodstream'];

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
  return loadContent({ biomes: { [biome.id]: biome } });
}

/** Хэш контента из одного биома с внесённой правкой. */
function hashWith(mutate: (biome: MutableBiomeJson) => void): string {
  const biome = cloneBloodstream();
  mutate(biome);
  return indexFrom(biome).contentHash;
}

const baseFiles: RawContentFiles = { biomes: { 'biome:bloodstream': bloodstreamJson } };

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
  const straight = loadContent({ biomes: { 'biome:bloodstream': bloodstreamJson, 'biome:test_second': other } });
  const reversed = loadContent({ biomes: { 'biome:test_second': other, 'biome:bloodstream': bloodstreamJson } });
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

  it('раскладывает ключи биомов в один и тот же порядок независимо от порядка файла', () => {
    const other = cloneBloodstream();
    other.id = 'biome:aaa';
    const straight = loadContent({ biomes: { 'biome:aaa': other, 'biome:bloodstream': bloodstreamJson } });
    const reversed = loadContent({ biomes: { 'biome:bloodstream': bloodstreamJson, 'biome:aaa': other } });
    expect(Object.keys(straight.biomes)).toEqual(['biome:aaa', 'biome:bloodstream']);
    expect(Object.keys(reversed.biomes)).toEqual(['biome:aaa', 'biome:bloodstream']);
  });

  it('отклоняет запись, ключ которой не совпадает с её id', () => {
    // Раскладка агрегата держится на равенстве ключа и `id`; расхождение — испорченный контент,
    // а не повод молча выбрать одно из двух (P2 «движок владеет состоянием», §24.3).
    expect(() => loadContent({ biomes: { 'biome:typo': bloodstreamJson } })).toThrow(/biome:typo/);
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
