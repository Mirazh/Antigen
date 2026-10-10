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
import { canonicalJson, DIFFICULTY_IDS, loadContent } from '../src/content/index';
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
    // Вход сдвигается по своему сосуду на клетку (0, 2) → (1, 2): вход в стене роняет загрузку —
    // у него нет пути к ядру по сосудам (D309), — и сравнивать было бы нечего.
    { what: 'spawns', hash: hashWith((b) => (b.spawns[0].x = 1)) },
    { what: 'core', hash: hashWith((b) => (b.core.x = 20)) },
    { what: 'routeTagRules', hash: hashWith((b) => (b.routeTagRules[0].tag = 4)) },
    { what: 'waveCapTicks', hash: hashWith((b) => (b.waveCapTicks = 2401)) },
    { what: 'lockedGenes', hash: hashWith((b) => b.lockedGenes.push('gene:speed')) },
    { what: 'landmarks[].id', hash: hashWith((b) => (b.landmarks[0].id = 'north_channel_2')) },
    // Вид меняется у ТРЕТЬЕГО ориентира (`north_bridge`), а не у первого, и это не косметика:
    // D233 выводит имя маршрута из геометрии и требует у тега каждого входа ровно один ориентир
    // вида `route`, а `north_channel` — единственный такой у тега 1. Сняв с него вид, проверка
    // роняла бы загрузку вместо сравнения хэшей. `north_bridge` целиком лежит на теге 0, которого
    // нет ни у одного входа, поэтому его вид на правило не влияет.
    { what: 'landmarks[].kind', hash: hashWith((b) => (b.landmarks[2].kind = 'chamber')) },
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

  it('раскладывает ключи агрегатов по кодовым единицам, а не по локали', () => {
    // Проверка выше берёт пару «biome:aaa» / «biome:bloodstream», а на такой паре любой компаратор
    // отвечает одинаково — и `compareCodeUnits`, и `localeCompare`. Здесь пара подобрана так, что
    // ответы РАЗНЫЕ: подчёркивание U+005F по кодовым единицам стоит ПОСЛЕ цифр (U+0030…U+0039), а
    // в сортировке по локали пунктуация идёт перед цифрами. То есть по §17.2 порядок обязан быть
    // «biome:a0x», «biome:a_x», а сортировка по локали дала бы обратный.
    //
    // Цена расхождения — не косметика: порядок ключей уходит в `canonicalJson`, а из него в
    // `contentHash` (§17.1). Компаратор, зависящий от локали и версии ICU, дал бы разный хэш на
    // машине разработчика и в CI — то есть реплей, не открывающийся на соседней машине.
    const zero = cloneBloodstream();
    zero.id = 'biome:a0x';
    const under = cloneBloodstream();
    under.id = 'biome:a_x';

    const straight = loadContent({ biomes: { 'biome:a0x': zero, 'biome:a_x': under }, ...otherFiles });
    const reversed = loadContent({ biomes: { 'biome:a_x': under, 'biome:a0x': zero }, ...otherFiles });
    expect(Object.keys(straight.biomes)).toEqual(['biome:a0x', 'biome:a_x']);
    expect(Object.keys(reversed.biomes)).toEqual(['biome:a0x', 'biome:a_x']);
    expect(Object.keys(straight.distBase)).toEqual(['biome:a0x', 'biome:a_x']);

    // Ветка башен сортируется своим вызовом и ослабнуть может отдельно — значит и проверяется
    // отдельно, той же парой.
    const towerZero = JSON.parse(JSON.stringify(otherFiles.towers['tower:macrophage'])) as TowerJson;
    towerZero.id = 'tower:a0x';
    const towerUnder = JSON.parse(JSON.stringify(otherFiles.towers['tower:macrophage'])) as TowerJson;
    towerUnder.id = 'tower:a_x';
    const towersStraight = loadContent({ ...baseFiles, towers: { 'tower:a0x': towerZero, 'tower:a_x': towerUnder } });
    const towersReversed = loadContent({ ...baseFiles, towers: { 'tower:a_x': towerUnder, 'tower:a0x': towerZero } });
    expect(Object.keys(towersStraight.towers)).toEqual(['tower:a0x', 'tower:a_x']);
    expect(Object.keys(towersReversed.towers)).toEqual(['tower:a0x', 'tower:a_x']);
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

  it('роняет биом, у которого от входа до ядра нет пути по сосудам без стромы (D309)', () => {
    // D309: враг без генов маршрута ходит только по `tissue`, `spawn_vessel` и ядру. Если сосуды не
    // доводят вход до ядра, дикий тип молча стоит на входе с `dir = −1` до потолка волны (D102), и
    // это попадает в хэш. Такой биом — испорченный контент, а не игровое правило: отказ загрузки.
    //
    // Клетка (10, 2) сосуда северного входа становится стромой: путь от (0, 2) к ядру по-прежнему
    // есть — через строму рядов 1 и 3, — но только по ней. Южный вход не тронут, и отказ называет
    // именно северный.
    const cut = cloneBloodstream();
    cut.map[2] = `${cut.map[2].slice(0, 10)}+${cut.map[2].slice(11)}`;
    expect(cut.map[2]).toBe('S.........+............#');
    expect(() => indexFrom(cut)).toThrow(
      new Error(
        'content: у биома biome:bloodstream от входа (0, 2) до ядра нет пути по сосудам, минуя строму (D309): враг без генов маршрута не выйдет со входа',
      ),
    );

    // Путь по строме при этом есть: проверка — про сосуды, а не про связность карты вообще.
    const loaded = loadBiome(cut as unknown as BiomeJson);
    expect(buildDistBase(loaded)[2 * loaded.width]).toBeLessThan(0x7fffffff);

    // Обратная сторона: данные пакета проходят, и вход, поставленный в другую клетку сосуда, — тоже.
    expect(() => loadContent(baseFiles)).not.toThrow();
    const moved = cloneBloodstream();
    moved.spawns[0].x = 1;
    expect(() => indexFrom(moved)).not.toThrow();

    // Порог стромы 0 законен — строма открыта каждому классу, и путь через неё проверку проходит:
    // проверка берёт ту же норму и тот же порог, что и поле направлений.
    const open = { ...otherFiles, tuning: { ...otherFiles.tuning, movement: { stromaPathPreferencePermille: 0 } } };
    expect(() => loadContent({ biomes: { [cut.id]: cut }, ...open })).not.toThrow();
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

  it('роняет tuning.json, который не объект, назвав файл', () => {
    // Верхняя строка `loadTuning` — единственная проверка, отделяющая испорченный файл от разбора
    // его полей. Без неё строка или число уходят в `tuningBranch` и дают сырой TypeError вместо
    // названного отказа: имени файла в сообщении не окажется, и виноватым будет выглядеть первый
    // же раздел. Найдено мутационной проверкой T-0.3.1: подмена условия на `false` оставляла всю
    // сюиту зелёной.
    for (const bad of ['строка', 7, null, true, []]) {
      expect(() => loadContent({ ...baseFiles, tuning: bad as unknown as TuningJson })).toThrow(/tuning\.json/);
    }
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

  /** Изменяемая копия агрегата генов: проверки ниже портят в ней по одной записи. */
  function cloneGenes(): Record<string, GeneJson> {
    return JSON.parse(JSON.stringify(otherFiles.genes)) as Record<string, GeneJson>;
  }

  /**
   * Агрегат генов с ДВАДЦАТЬ ТРЕТЬЕЙ записью — копией `gene:speed` под своим id и своим `index`.
   *
   * Лишняя запись, а не подменённая, — условие проверок ниже, а не украшение. Запись, занявшая
   * место одной из двадцати двух, оставила бы в раскладке пропуск, и загрузку уронил бы замыкающий
   * проход «в genes.json нет записи с index i» — то есть проверка была бы зелёной и с выключенной
   * веткой, которую она ставит. С двадцатью тремя записями пропуска нет: все 22 слота заняты
   * настоящими генами, и наблюдаема остаётся ровно испорченная запись.
   */
  function genesWithExtra(id: string, index: number): Record<string, GeneJson> {
    const genes = cloneGenes();
    const extra = JSON.parse(JSON.stringify(genes['gene:speed'])) as GeneJson;
    extra.id = id;
    extra.index = index;
    genes[id] = extra;
    return genes;
  }

  it('отклоняет запись towers, ключ которой не совпадает с её id', () => {
    // Сверка ключа с `id` записи в загрузчике не одна: биомы, башни и гены проверяются тремя
    // отдельными ветками, а проверка стояла только на биомах («отклоняет запись, ключ которой не
    // совпадает с её id»). Ослабленная ветка `towers` положила бы в индекс `towers['tower:typo']` с
    // `TowerData.id` «tower:macrophage»: ключ, по которому `TowerInstance.type` (T-0.2.3) башню не
    // найдёт, притом что файл на вид цел и `contentHash` от него честный.
    //
    // Сверяется текст отказа целиком: он обязан назвать ОБЕ стороны расхождения — и ключ, и id, —
    // иначе испорченный агрегат придётся искать глазами.
    const broken = JSON.parse(JSON.stringify(otherFiles.towers)) as Record<string, TowerJson>;
    broken['tower:typo'] = broken['tower:macrophage'];
    delete broken['tower:macrophage'];
    expect(() => loadContent({ ...baseFiles, towers: broken })).toThrow(
      new Error('content: ключ «tower:typo» в towers.json не совпадает с id записи «tower:macrophage»'),
    );
  });

  it('отклоняет запись genes, ключ которой не совпадает с её id', () => {
    // Третья копия той же сверки. У генов цена расхождения выше, чем у башен: запись под чужим
    // ключом всё равно ложится в слот по своему полю `index`, то есть в раскладку
    // `Genome = Int32Array(22)`, и агрегат с опечаткой в ключе выглядел бы загруженным целиком.
    const broken = cloneGenes();
    broken['gene:typo'] = broken['gene:speed'];
    delete broken['gene:speed'];
    expect(() => loadContent({ ...baseFiles, genes: broken })).toThrow(
      new Error('content: ключ «gene:typo» в genes.json не совпадает с id записи «gene:speed»'),
    );
  });

  it('отклоняет второй ген с уже занятым index — на 23 записях, где пропуска нет', () => {
    // Слот гена — это раскладка `Genome = Int32Array(22)`, то есть форма хэшируемого состояния
    // (§17.4). Молча перезаписанный слот означал бы два разных гена в одном слове генома: разошлись
    // бы и баланс, и `hashState`, а файл выглядел бы загруженным без единой жалобы.
    //
    // Занятые слоты берутся с обоих концов таблицы C5 и из середины: ветка, стерегущая только
    // нулевой слот, прошла бы на одной пробе.
    const cases = [
      { index: 0, occupied: 'gene:speed' },
      { index: 11, occupied: 'gene:resist_signal' },
      { index: 21, occupied: 'gene:mutability' },
    ];
    for (const one of cases) {
      const genes = genesWithExtra('gene:test_dup', one.index);
      expect(() => loadContent({ ...baseFiles, genes }), `index ${one.index}`).toThrow(
        new Error(`content: index ${one.index} занят дважды — «${one.occupied}» и «gene:test_dup»`),
      );
    }
  });

  it('отклоняет ген с index вне раскладки Genome — на 23 записях, где пропуска нет', () => {
    // Границы наблюдаемы только на лишней записи. При двадцати двух записях выход за границу
    // оставляет пропуск, и загрузку роняет замыкающий проход по слотам — без всякой проверки
    // границы. С двадцатью тремя пропуска нет: `index: 25` растянул бы `content.genes` до 26
    // элементов при объявленных `GENE_COUNT` = 22, а `buildGeneTables` собрал бы таблицы по первым
    // 22 и лишней записи не заметил. Отрицательный и дробный индекс так же не попадают ни в один из
    // 22 слотов: `genes[-1]` и `genes[0.5]` — это свойства массива, а не его элементы.
    const cases = [
      { id: 'gene:test_high', index: 25 },
      { id: 'gene:test_low', index: -1 },
      { id: 'gene:test_fraction', index: 0.5 },
    ];
    for (const one of cases) {
      const genes = genesWithExtra(one.id, one.index);
      expect(() => loadContent({ ...baseFiles, genes }), one.id).toThrow(
        new Error(`content: index гена «${one.id}» равен ${one.index}, а должен быть 0…21`),
      );
    }
  });
});

// ── Ручки настройки целиком: девять разделов и связи между ними (T-0.3.1, D201) ──────────────

/**
 * Ветку `tuning` день 2 завёл одним разделом `run` (D179), остальные восемь пришли сюда с
 * T-0.3.1 по листингам §24.3 в редакции D201. Проверяется не «поле доехало» — это делает
 * компилятор, — а то, что загрузчик держит связи, которых JSON Schema draft-07 выразить не
 * может: сумму долей ниш, соответствие числа ниш сложности набору долей, положительность
 * знаменателей и форму ключей, ключуемых биомом.
 *
 * Схема из `packages/content` тут не участвует намеренно: ядро её не видит и видеть не должно
 * (§17.1). `apps/game` грузит контент через `fetch` без `ajv` вовсе — значит единственная защита
 * рантайма от испорченного файла ручек и есть загрузчик.
 */
describe('ветка tuning целиком', () => {
  /** Изменяемая копия файла ручек: каждая проверка ниже портит своё поле. */
  function cloneTuning(): TuningJson {
    return JSON.parse(JSON.stringify(otherFiles.tuning)) as TuningJson;
  }

  it('доводит до индекса все разделы §24.3 и раздел movement (D309)', () => {
    const tuning = loadContent(baseFiles).tuning;

    expect(tuning.version).toBe(1);
    expect(tuning.economy.startAtp).toBe(300);
    expect(tuning.economy.killDivisor).toBe(8);
    expect(tuning.biomass.b0).toBe(100);
    expect(tuning.biomass.bossWaves).toEqual([5, 10, 15, 20]);
    expect(tuning.evolution.population).toBe(64);
    expect(tuning.evolution.mu).toBe(16);
    expect(tuning.evolution.lambda).toBe(48);
    expect(tuning.evolution.seedsPerGenome).toBe(4);
    expect(tuning.evolution.evalBudgetMin).toBe(60);
    expect(tuning.evolution.kmeansIterations).toBe(8);
    expect(tuning.evolution.ceilingA).toBe(1000);
    expect(tuning.evolution.ceilingB).toBe(150);
    expect(tuning.evolution.ceilingMaxPermille).toBe(6000);
    // D332: потолок межгруппового интервала — 100 (был 30); `min` и `total` прежние.
    expect(tuning.evolution.spawnInterval).toEqual({ min: 10, max: 100, total: 600 });
    // D201: пороги ступеней деградации — отдельный ключ, а не бюджет среза главного потока.
    expect(tuning.evolution.degradeMs).toEqual({ full: 2500, half: 3000, lambda: 4000 });
    expect(tuning.worker.stepBudgetMs).toBe(4);
    expect(tuning.worker.deadlineMs).toBe(5000);
    // Доли ниш — проценты (D201), набор по числу ниш; §8.17 делит на 100.
    expect(Array.from(tuning.evolution.nicheShares[4])).toEqual([40, 25, 20, 15]);
    // D213: профиль фазы 0 читается из `difficulty.outbreak` действующими именами ключей.
    expect(tuning.difficulty.outbreak.niches).toBe(4);
    expect(tuning.difficulty.outbreak.mutationGenes).toBe(2);
    // D334, D337: стартовые строки C9 пересчитаны (было 250, затем 280); лесенка амплитуд 285 / 420 / 500.
    expect(tuning.difficulty.outbreak.mutationAmplitudePermille).toBe(420);
    expect(tuning.difficulty.outbreak.biomassMultPermille).toBe(1000);
    // D201: множитель очков — объект по сложностям, а не скаляр.
    expect(tuning.run.scoreMultPermille.outbreak).toBe(1000);
    expect(tuning.run.scoreMultPermille.carrier).toBe(800);
    expect(tuning.run.scoreMultPermille.pandemic).toBe(1300);
    expect(tuning.timers.buildTicks).toBe(1200);
    expect(tuning.timers.buildBossTicks).toBe(1500);
    expect(tuning.fitnessWeights.coreDamage).toBe(4500);
    expect(tuning.fitnessWeights.stuckPenalty).toBe(3000);
    expect(tuning.fitnessWeights.capPenalty).toBe(3000);
    // D309: строму проходит класс с |path_preference| ≥ 0,5 — порог в промилле живёт в контенте, а
    // не литералом в `passableFor` (§18.5).
    expect(tuning.movement.stromaPathPreferencePermille).toBe(500);
    // D132 в редакции D335: порог плохой волны и длина серии живут в ручках, а не литералами ядра.
    expect(tuning.run.stepDownLeakPermille).toBe(600);
    expect(tuning.run.stepDownWaves).toBe(2);
  });

  it('держит порог стромы в границах 0…1000 ‰ (D309)', () => {
    // Порог сравнивается с |path_preference| в промилле (C5: −1…+1 = ±1000). Отрицательный порог и
    // порог выше 1000 ‰ — одно и то же молча: первый открывает строму всем, второй — никому, и ни
    // один не читается как настройка. Границы включительны: 0 — строма открыта каждому классу (как
    // до D309), 1000 — только гену на пределе. Схема держит те же границы, но `apps/game` грузит
    // контент без `ajv`, поэтому защита рантайма — здесь.
    const what = 'movement.stromaPathPreferencePermille';
    for (const value of [-1, 1001]) {
      const broken = cloneTuning();
      broken.movement.stromaPathPreferencePermille = value;
      expect(() => loadContent({ ...baseFiles, tuning: broken }), String(value)).toThrow(
        new Error(`content: ${what} в tuning.json должен быть 0…1000 ‰, а равен ${value}`),
      );
    }
    const fraction = cloneTuning();
    fraction.movement.stromaPathPreferencePermille = 500.5;
    expect(() => loadContent({ ...baseFiles, tuning: fraction })).toThrow(
      new Error(`content: ${what} в tuning.json — не целое: 500.5`),
    );
    for (const value of [0, 1000]) {
      const edge = cloneTuning();
      edge.movement.stromaPathPreferencePermille = value;
      expect(loadContent({ ...baseFiles, tuning: edge }).tuning.movement.stromaPathPreferencePermille).toBe(value);
    }
  });

  it('держит порог правила D132 в границах 0…1000 ‰ и серию не короче одной волны (D335)', () => {
    // Порог — доля утечки волны, промилле: отрицательный сделал бы плохой каждую волну, больше
    // 1000 ‰ — ни одну; серия в ноль волн — ступень без единой плохой волны. Границы порога
    // включительны. Схема держит те же границы, но `apps/game` грузит контент без `ajv`.
    const threshold = 'run.stepDownLeakPermille';
    for (const value of [-1, 1001]) {
      const broken = cloneTuning();
      broken.run.stepDownLeakPermille = value;
      expect(() => loadContent({ ...baseFiles, tuning: broken }), String(value)).toThrow(
        new Error(`content: ${threshold} в tuning.json должен быть 0…1000 ‰, а равен ${value}`),
      );
    }
    const fraction = cloneTuning();
    fraction.run.stepDownLeakPermille = 600.5;
    expect(() => loadContent({ ...baseFiles, tuning: fraction })).toThrow(
      new Error(`content: ${threshold} в tuning.json — не целое: 600.5`),
    );
    for (const value of [0, 1000]) {
      const edge = cloneTuning();
      edge.run.stepDownLeakPermille = value;
      expect(loadContent({ ...baseFiles, tuning: edge }).tuning.run.stepDownLeakPermille).toBe(value);
    }

    const waves = 'run.stepDownWaves';
    for (const value of [0, -1]) {
      const broken = cloneTuning();
      broken.run.stepDownWaves = value;
      expect(() => loadContent({ ...baseFiles, tuning: broken }), String(value)).toThrow(
        new Error(`content: ${waves} в tuning.json должен быть ≥ 1, а равен ${value}`),
      );
    }
  });

  it('не теряет, не переименовывает и не досочиняет ни одной ручки файла', () => {
    // Поимённая сверка выше называет два десятка чисел из шести десятков, и ручка, потерянная
    // загрузчиком, в неё не попала бы. Здесь проверяется свойство целиком: `loadTuning` — «поле в
    // поле», то есть индекс обязан совпадать с файлом ключ в ключ и значение в значение.
    //
    // Сравниваются канонизированные строки: `canonicalJson` сортирует ключи на всех уровнях
    // (§17.1), поэтому порядок ключей файла в сравнение не входит — только состав и значения.
    // Числовые ключи `nicheShares` в обеих сторонах строковые: ключей другого рода в JS нет.
    const content = loadContent(baseFiles);
    expect(canonicalJson(content.tuning)).toBe(canonicalJson(otherFiles.tuning));
  });

  /**
   * Обход чисел файла ручек сверху вниз, по отсортированным ключам; `visit` получает узел, ключ и
   * значение, поэтому одним обходом и правят копию, и снимают с неё срез.
   *
   * Две ветки пропускаются целиком: доли ниш и число ниш сложности. Их значения связаны проверками
   * самого загрузчика — сумма 100, длина набора по ключу, наличие набора под числом ниш, — и
   * различными их не сделать. Перестановку долей внутри набора ловит замок «поле в поле» и без
   * этого: доли одного набора и так различны (§8.11).
   */
  function walkFreeNumbers(
    node: Record<string, unknown>,
    path: readonly string[],
    visit: (owner: Record<string, unknown>, key: string, value: number) => void,
  ): void {
    for (const key of Object.keys(node).sort()) {
      const childPath = [...path, key];
      if (childPath[0] === 'evolution' && childPath[1] === 'nicheShares') continue;
      if (childPath.length === 3 && childPath[0] === 'difficulty' && childPath[2] === 'niches') continue;
      const child = node[key];
      if (typeof child === 'number') {
        visit(node, key, child);
      } else if (child !== null && typeof child === 'object') {
        walkFreeNumbers(child as Record<string, unknown>, childPath, visit);
      }
    }
  }

  it('читает каждую ручку из своего места файла, а не из соседней с тем же значением', () => {
    // Замок «поле в поле» выше сравнивает канонизированные строки и потому слеп к перестановке
    // двух ручек с ОДИНАКОВЫМ значением: `fitnessWeights.stuckPenalty` и `capPenalty` обе равны
    // 3000 (§8.18), `economy.incomeSlope` и `killDivisor` — обе 8. Сегодня такая перестановка не
    // меняет ничего, а калибровка T-0.8.7 разведёт значения — и день 3 разъедется задним числом,
    // уже написанным и принятым.
    //
    // Поэтому тот же замок ставится на копию файла, в которой все свободные числа различны:
    // значения раздаются обходом сверху вниз по убыванию от 9000. Убыванием, а не возрастанием,
    // ради `spawnInterval`: ключ «max» стоит раньше «min», и растущие значения дали бы max < min —
    // законный отказ загрузчика вместо проверки. Заодно это единственное место, где сверяется
    // `version`: в самом файле он равен 1, и литерал `1` на его месте виден только здесь.
    const distinct = cloneTuning();
    const root = distinct as unknown as Record<string, unknown>;
    let next = 9000;
    walkFreeNumbers(root, [], (owner, key) => {
      owner[key] = next--;
    });
    // Порог стромы (D309) загрузчик держит в 0…1000 ‰, и число из девятой тысячи он законно
    // отвергнет. Ему достаётся своё различимое значение в границах — ниже всех прочих.
    distinct.movement.stromaPathPreferencePermille = 999;
    // Порог правила D132 (D335) — тоже доля 0…1000 ‰, и ему достаётся своё различимое значение.
    distinct.run.stepDownLeakPermille = 998;
    // Иммигрантов не больше μ (D336): загрузчик отвергает число из девятой тысячи при μ чуть меньше него.
    // Ему тоже достаётся своё различимое значение, ниже всех прочих.
    distinct.evolution.immigrants = 997;

    // Свойство копии, ради которого она и делается: одинаковых чисел в ней не осталось. Без этой
    // сверки сломанный обход дал бы зелёную проверку, ничего не проверяющую.
    const values: number[] = [];
    walkFreeNumbers(root, [], (_owner, _key, value) => {
      values.push(value);
    });
    expect(values.length).toBeGreaterThan(50);
    expect(new Set(values).size, 'в копии остались одинаковые числа').toBe(values.length);
    expect(distinct.fitnessWeights.stuckPenalty).not.toBe(distinct.fitnessWeights.capPenalty);
    expect(distinct.version).not.toBe(1);

    const content = loadContent({ ...baseFiles, tuning: distinct });
    expect(canonicalJson(content.tuning)).toBe(canonicalJson(distinct));
  });

  it('находит T_norm по id биома, а не по имени без пространства (D37, D201)', () => {
    // Ровно тот доступ, который делает `evaluate` (§8.17): `lifetimeNormTicks[biome.id]`. Ключ без
    // префикса дал бы `undefined` молча — `noUncheckedIndexedAccess` выключен, — и всё значение
    // приспособленности стало бы NaN, воспроизводимым и потому незаметным для теста детерминизма.
    const content = loadContent(baseFiles);
    const biome = content.biomes['biome:bloodstream'];
    expect(biome.id).toBe('biome:bloodstream');
    expect(content.tuning.fitnessWeights.lifetimeNormTicks[biome.id]).toBe(1200);
    // Тождество §8.18: T_norm = waveCapTicks / 2. Копии потолка волны в ручках при этом нет (D201).
    expect(content.tuning.fitnessWeights.lifetimeNormTicks[biome.id]).toBe(Math.trunc(biome.waveCapTicks / 2));
  });

  it('роняет ключ ветки по биому, который не полный id биома (D37)', () => {
    // Проверяется форма целиком, а не один префикс: `«biome:»` без тела и `«biome:GUT»` — такие же
    // записи, каких не носит ни один `BiomeData.id`, то есть тот же `undefined` в знаменателе
    // `lifetime_n`, что и ключ без пространства. Схема отвергает все три (`propertyNames.pattern`),
    // но `apps/game` грузит контент через `fetch` без `ajv`, поэтому образец стоит и в загрузчике.
    for (const key of ['bloodstream', 'biome:', 'biome:GUT']) {
      const broken = cloneTuning();
      broken.fitnessWeights.lifetimeNormTicks = { [key]: 1200 };
      expect(() => loadContent({ ...baseFiles, tuning: broken }), `ключ «${key}»`).toThrow(/lifetimeNormTicks/);
    }
  });

  it('роняет ключ ветки по биому, ослабляющий любой из двух якорей образца (D37)', () => {
    // Все три записи проверки выше не проходят и через огрызок образца: подстроки `biome:` в
    // нижнем регистре нет ни в «bloodstream», ни в «biome:GUT» после префикса, а «biome:» без тела
    // отвергает любая форма `[a-z]`. То есть якоря `^` и `$` образца `^biome:[a-z][a-z0-9_]*$` она
    // не проверяет ни с одного конца, и потеря каждого из них прошла бы молча.
    //
    // Эти две пробы ловят их по отдельности: «my:biome:gut» проходит образец без `^`, а
    // «biome:gut!!» — образец без `$`. Пропущенный ключ стоит того же, что и ключ без
    // пространства: `lifetimeNormTicks[biome.id] === undefined` и NaN во всей приспособленности,
    // молча — `noUncheckedIndexedAccess` в проекте выключен.
    for (const key of ['my:biome:gut', 'biome:gut!!']) {
      const broken = cloneTuning();
      broken.fitnessWeights.lifetimeNormTicks = { [key]: 1200 };
      expect(() => loadContent({ ...baseFiles, tuning: broken }), `ключ «${key}»`).toThrow(
        new RegExp(`ключ «${key}» ветки fitnessWeights\\.lifetimeNormTicks`),
      );
    }
    // И обратная сторона: тело из букв, цифр и подчёркиваний — законный id, ветка его принимает.
    // Без этой строки обе пробы прошли бы и на образце, отвергающем любой ключ вовсе.
    const good = cloneTuning();
    good.fitnessWeights.lifetimeNormTicks = { 'biome:gut_2': 1200 };
    expect(loadContent({ ...baseFiles, tuning: good }).tuning.fitnessWeights.lifetimeNormTicks['biome:gut_2']).toBe(
      1200,
    );
  });

  it('раскладывает ключи ветки, ключуемой биомом, в один и тот же порядок независимо от порядка файла', () => {
    // §17.2: обход ключей — только отсортированный. У ветки `biomes` такая проверка стоит выше, и
    // ветка ручек ничем от неё не отличается: порядок ключей файла иначе доезжает до индекса, а из
    // индекса — в любой обход ветки, где он станет порядком слагаемых целочисленной суммы.
    const sorted = ['biome:bloodstream', 'biome:lymph_node', 'biome:mucosa'];
    const straight = cloneTuning();
    straight.fitnessWeights.lifetimeNormTicks = {
      'biome:bloodstream': 1200,
      'biome:lymph_node': 1800,
      'biome:mucosa': 1200,
    };
    const reversed = cloneTuning();
    reversed.fitnessWeights.lifetimeNormTicks = {
      'biome:mucosa': 1200,
      'biome:lymph_node': 1800,
      'biome:bloodstream': 1200,
    };
    const fromStraight = loadContent({ ...baseFiles, tuning: straight }).tuning;
    const fromReversed = loadContent({ ...baseFiles, tuning: reversed }).tuning;
    expect(Object.keys(fromStraight.fitnessWeights.lifetimeNormTicks)).toEqual(sorted);
    expect(Object.keys(fromReversed.fitnessWeights.lifetimeNormTicks)).toEqual(sorted);
  });

  it('сортирует ключи ветки по кодовым единицам, а не по локали', () => {
    // Тройка «bloodstream / lymph_node / mucosa» выше сортируется одинаково любым компаратором,
    // поэтому проверка порядка сама по себе не отличает `compareCodeUnits` от `localeCompare`.
    // Здесь пара подобрана так, что ответы РАЗНЫЕ: подчёркивание U+005F по кодовым единицам стоит
    // ПОСЛЕ цифр (U+0030…U+0039), а в сортировке по локали пунктуация идёт перед ними. Обе записи
    // — законные id биома по D37, то есть ключи, какие ветка обязана принимать.
    //
    // Локале-зависимый компаратор — это порядок ключей, разный на разных машинах и версиях ICU:
    // он уходит в `canonicalJson`, а из него в `contentHash` (§17.1, §17.2), и реплей с машины
    // разработчика перестал бы открываться в CI.
    const straight = cloneTuning();
    straight.fitnessWeights.lifetimeNormTicks = { 'biome:a0x': 1200, 'biome:a_x': 1800 };
    const reversed = cloneTuning();
    reversed.fitnessWeights.lifetimeNormTicks = { 'biome:a_x': 1800, 'biome:a0x': 1200 };
    const fromStraight = loadContent({ ...baseFiles, tuning: straight }).tuning;
    const fromReversed = loadContent({ ...baseFiles, tuning: reversed }).tuning;
    expect(Object.keys(fromStraight.fitnessWeights.lifetimeNormTicks)).toEqual(['biome:a0x', 'biome:a_x']);
    expect(Object.keys(fromReversed.fitnessWeights.lifetimeNormTicks)).toEqual(['biome:a0x', 'biome:a_x']);
    // Значения не перепутаны местами: порядок ключей проверяется на разложенной ветке, а не на
    // пустой.
    expect(fromReversed.fitnessWeights.lifetimeNormTicks['biome:a0x']).toBe(1200);
    expect(fromReversed.fitnessWeights.lifetimeNormTicks['biome:a_x']).toBe(1800);

    // Доли ниш сортируются своим вызовом, и наблюдаем он только в диагностике — какой из двух
    // негодных ключей загрузчик назовёт первым (см. проверку с ключами «3» и «10»). По кодовым
    // единицам «Z» (U+005A) идёт раньше «a» (U+0061), по локали — наоборот.
    const shares = cloneTuning();
    shares.evolution.nicheShares = { ...shares.evolution.nicheShares, a: [100], Z: [100] };
    expect(() => loadContent({ ...baseFiles, tuning: shares })).toThrow(/ключ «Z»/);
  });

  it('обходит доли ниш по отсортированным ключам, а не в порядке файла', () => {
    // Ключи этой ветки — числа, а числовые ключи объекта JS перечисляет по возрастанию значения
    // независимо от порядка записи: разложить их «не в том порядке» нельзя, и потому обход виден
    // только в диагностике — какой из двух испорченных наборов загрузчик назовёт первым. По
    // кодовым единицам (§17.2) «10» идёт раньше «3», по возрастанию числа — наоборот, и это
    // единственное наблюдаемое следствие сортировки ключей в `loadNicheShares`.
    const broken = cloneTuning();
    broken.evolution.nicheShares = {
      ...broken.evolution.nicheShares,
      '3': [45, 33, 21],
      '10': [10, 10, 10, 10, 10, 10, 10, 10, 10, 9],
    };
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/nicheShares\[10\]/);
  });

  it('раскладывает ветки по сложности в порядке DIFFICULTY_IDS, а не в порядке файла', () => {
    // Перечень сложностей — контракт обхода (§17.2, D213): по нему день 3 обходит `difficulty` и
    // `run.scoreMultPermille`, и порядок его — тот же, что у любой сортировки ядра, по кодовым
    // единицам. Порядок ключей файла в индекс не попадает: обе ветки собираются перечнем.
    expect([...DIFFICULTY_IDS]).toEqual(['carrier', 'outbreak', 'pandemic']);

    const reversed = cloneTuning();
    reversed.difficulty = {
      pandemic: reversed.difficulty.pandemic,
      outbreak: reversed.difficulty.outbreak,
      carrier: reversed.difficulty.carrier,
    };
    reversed.run.scoreMultPermille = {
      pandemic: reversed.run.scoreMultPermille.pandemic,
      outbreak: reversed.run.scoreMultPermille.outbreak,
      carrier: reversed.run.scoreMultPermille.carrier,
    };
    const tuning = loadContent({ ...baseFiles, tuning: reversed }).tuning;
    expect(Object.keys(tuning.difficulty)).toEqual(['carrier', 'outbreak', 'pandemic']);
    expect(Object.keys(tuning.run.scoreMultPermille)).toEqual(['carrier', 'outbreak', 'pandemic']);
  });

  it('роняет доли ниш, которые не дают сто процентов, — в каждом наборе файла', () => {
    // Портится каждый набор, а не набор «4»: сумма проверяется у всех, потому что сложности
    // `carrier` и `pandemic` берут наборы «3» и «5» (D201, D213), и недобор процента в них так же
    // молча занижает бюджет ниши в §8.17.
    for (const key of Object.keys(otherFiles.tuning.evolution.nicheShares).sort()) {
      const broken = cloneTuning();
      const set = [...broken.evolution.nicheShares[key]];
      set[0] -= 1;
      broken.evolution.nicheShares[key] = set;
      expect(() => loadContent({ ...baseFiles, tuning: broken }), `nicheShares[${key}]`).toThrow(
        new RegExp(`nicheShares\\[${key}\\]`),
      );
    }
  });

  it('роняет набор долей, длина которого не равна числу ниш', () => {
    const broken = cloneTuning();
    broken.evolution.nicheShares['4'] = [50, 30, 20];
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/nicheShares\[4\]/);
  });

  it('роняет число ниш сложности, у которого нет набора долей, — у каждой сложности', () => {
    // Связь между двумя ветками файла: `composeWave` берёт `nicheShares[nicheCount]` (§8.17), и
    // отсутствующий набор означал бы `undefined` в делении бюджета волны.
    //
    // Проверяются все три сложности, а не одна: у `carrier` ниш 3, у `pandemic` 5 (§12.3), и связь
    // выключенная для них выглядела бы исправной ровно до первого запуска не на `outbreak`.
    for (const id of DIFFICULTY_IDS) {
      const broken = cloneTuning();
      broken.difficulty[id].niches = 6;
      expect(() => loadContent({ ...baseFiles, tuning: broken }), `difficulty.${id}`).toThrow(
        new RegExp(`difficulty\\.${id}\\.niches`),
      );
    }
  });

  it('роняет неположительный знаменатель ручек', () => {
    const kill = cloneTuning();
    kill.economy.killDivisor = 0;
    expect(() => loadContent({ ...baseFiles, tuning: kill })).toThrow(/economy\.killDivisor/);

    const seeds = cloneTuning();
    seeds.evolution.seedsPerGenome = 0;
    expect(() => loadContent({ ...baseFiles, tuning: seeds })).toThrow(/evolution\.seedsPerGenome/);

    const norm = cloneTuning();
    norm.fitnessWeights.lifetimeNormTicks['biome:bloodstream'] = 0;
    expect(() => loadContent({ ...baseFiles, tuning: norm })).toThrow(/lifetimeNormTicks/);

    const iterations = cloneTuning();
    iterations.evolution.kmeansIterations = 0;
    expect(() => loadContent({ ...baseFiles, tuning: iterations })).toThrow(/evolution\.kmeansIterations/);
  });

  /** Ручка файла: имя, которым её называет загрузчик в тексте отказа, и путь к ней в JSON. */
  interface Knob {
    what: string;
    path: readonly string[];
  }

  /**
   * Все числа файла ручек: поля разделов, элементы массивов и значения веток, ключуемых числом ниш
   * и биомом. Имя строится по правилам самого загрузчика — точка для поля раздела, скобки для
   * элемента массива и для ключа ветки-записи (`biomass.bossWaves[0]`, `evolution.nicheShares[4][0]`,
   * `fitnessWeights.lifetimeNormTicks[biome:bloodstream]`), поэтому текст отказа сверяется дословно.
   */
  function tuningKnobs(): Knob[] {
    const out: Knob[] = [];

    function walk(node: Record<string, unknown>, path: readonly string[], prefix: string): void {
      const array = Array.isArray(node);
      const keys = array ? (node as unknown[]).map((_, i) => String(i)) : Object.keys(node).sort();
      // Ключ ветки-записи загрузчик пишет в скобках так же, как индекс массива.
      const brackets = array || prefix === 'evolution.nicheShares' || prefix === 'fitnessWeights.lifetimeNormTicks';
      for (const key of keys) {
        const what = brackets ? `${prefix}[${key}]` : prefix === '' ? key : `${prefix}.${key}`;
        const childPath = [...path, key];
        const child = node[key];
        if (typeof child === 'number') out.push({ what, path: childPath });
        else if (child !== null && typeof child === 'object') walk(child as Record<string, unknown>, childPath, what);
      }
    }

    walk(otherFiles.tuning as unknown as Record<string, unknown>, [], '');
    return out;
  }

  /** Загрузка контента с одной подменённой ручкой: текст отказа или `null`, если отказа не было. */
  function failureWith(knob: Knob, value: number): string | null {
    const broken = cloneTuning();
    let node = broken as unknown as Record<string, unknown>;
    for (let i = 0; i < knob.path.length - 1; i++) node = node[knob.path[i]] as Record<string, unknown>;
    node[knob.path[knob.path.length - 1]] = value;
    try {
      loadContent({ ...baseFiles, tuning: broken });
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  }

  /**
   * Ручки, которые загрузчик обязан читать через проверку положительности (D201, «знаменатели
   * положительны»): счётчики поколений и прогонов, знаменатели делений и множители, у которых ноль
   * означает выключенную формулу, а не выключенную меру.
   *
   * Список ведётся руками, а перебираются ВСЕ числа файла — как в `zeroIsLegal` пакета `content`:
   * ручка, добавленная завтра без нижней границы, попадёт в отчёт проверки, а не пройдёт молча.
   */
  const POSITIVE_KNOBS: readonly string[] = [
    // Бюджет волны: множитель босс-волны и номера самих босс-волн — волна номер 0 не существует
    // (§11.4).
    'biomass.bossMultPermille',
    'biomass.bossWaves[0]',
    'biomass.bossWaves[1]',
    'biomass.bossWaves[2]',
    'biomass.bossWaves[3]',
    // Профиль сложности (§12.3, D213): множитель биомассы, число мутируемых генов и амплитуда
    // мутации — множители и счётчики, число ниш — ключ набора долей и k для k-means.
    'difficulty.carrier.biomassMultPermille',
    'difficulty.carrier.mutationAmplitudePermille',
    'difficulty.carrier.mutationGenes',
    'difficulty.carrier.niches',
    'difficulty.outbreak.biomassMultPermille',
    'difficulty.outbreak.mutationAmplitudePermille',
    'difficulty.outbreak.mutationGenes',
    'difficulty.outbreak.niches',
    'difficulty.pandemic.biomassMultPermille',
    'difficulty.pandemic.mutationAmplitudePermille',
    'difficulty.pandemic.mutationGenes',
    'difficulty.pandemic.niches',
    // Знаменатель дохода за убийство (§11.2).
    'economy.killDivisor',
    // Эволюция (§8.6, §8.9, §8.10, §8.12, §8.15): потолок адаптации, счётчики поколений и
    // прогонов, пороги ступеней деградации, оба гистерезиса-множителя и интервал спавна.
    'evolution.ceilingMaxPermille',
    'evolution.degenerateArmGen',
    'evolution.degenerateHysteresisPermille',
    'evolution.degenerateK',
    'evolution.degradeMs.full',
    'evolution.degradeMs.half',
    'evolution.degradeMs.lambda',
    'evolution.entropyGenerations',
    'evolution.entropyHysteresisPermille',
    'evolution.evalBudgetMin',
    'evolution.kmeansIterations',
    'evolution.lambda',
    'evolution.mu',
    'evolution.population',
    'evolution.runsPerGeneration',
    'evolution.seedsPerGenome',
    'evolution.spawnInterval.max',
    'evolution.spawnInterval.min',
    'evolution.spawnInterval.total',
    // T_norm по биому — знаменатель `lifetime_n` (§8.5); ключей столько, сколько биомов в файле.
    'fitnessWeights.lifetimeNormTicks[biome:bloodstream]',
    'fitnessWeights.lifetimeNormTicks[biome:lymph_node]',
    'fitnessWeights.lifetimeNormTicks[biome:mucosa]',
    // Забег: HP ядра — знаменатель поражения и первое слово `hashState` (§17.4), делитель урона
    // утечки (D199), множители очков (§12.5) и число волн.
    'run.coreHp',
    'run.leakDamageDivisor',
    'run.scoreMultPermille.carrier',
    'run.scoreMultPermille.outbreak',
    'run.scoreMultPermille.pandemic',
    // Длина серии правила D132 (D335): ноль волн — ступень без единой плохой волны.
    'run.stepDownWaves',
    'run.waves',
    // Длительность фазы строительства (D23) и бюджеты Worker (C2, §8.12) — тики и миллисекунды.
    'timers.buildBossTicks',
    'timers.buildTicks',
    'worker.deadlineMs',
    'worker.stepBudgetMs',
  ];

  /**
   * Остальные числа файла: смещения, веса, пороги и доли, где ноль и отрицательное — законная
   * настройка, а не испорченный контент. Список нужен ровно затем, чтобы новая ручка не попала
   * сюда молча: перечислены обе половины файла, а не одна.
   */
  const INT_KNOBS: readonly string[] = [
    // Коэффициенты полинома бюджета волны `B(w) = b0 + a·w + b·w²` (§11.4): ноль у любого из трёх —
    // вопрос баланса, а не испорченный контент.
    'biomass.a',
    'biomass.b',
    'biomass.b0',
    // Цель утечки 0 ‰ — «ни одной утечки», законная цель калибровки (§12.3).
    'difficulty.carrier.leakTargetPermille',
    'difficulty.outbreak.leakTargetPermille',
    'difficulty.pandemic.leakTargetPermille',
    // Экономика: капитал, коэффициенты дохода и доли возврата — ноль означает «нет выплаты»
    // (§11.1, §11.2, §11.3). Верхнюю границу долей держит схема, а не загрузчик.
    'economy.incomeBase',
    'economy.incomeSlope',
    'economy.noLeakBase',
    'economy.noLeakSlope',
    'economy.relocateFeePermille',
    'economy.sellRefundPermille',
    'economy.startAtp',
    // Пороги и слагаемые потолка адаптации (§8.10, §8.15): ноль выключает меру, и это настройка.
    'evolution.ceilingA',
    'evolution.ceilingB',
    'evolution.entropyThresholdRel',
    'evolution.immigrants',
    // Доля ниши 0 % — ниша, которую волна не набирает вовсе (§8.11). Знак и сумму набора держат
    // отдельные проверки загрузчика, границу 0…100 — схема пакета `content`.
    'evolution.nicheShares[3][0]',
    'evolution.nicheShares[3][1]',
    'evolution.nicheShares[3][2]',
    'evolution.nicheShares[4][0]',
    'evolution.nicheShares[4][1]',
    'evolution.nicheShares[4][2]',
    'evolution.nicheShares[4][3]',
    'evolution.nicheShares[5][0]',
    'evolution.nicheShares[5][1]',
    'evolution.nicheShares[5][2]',
    'evolution.nicheShares[5][3]',
    'evolution.nicheShares[5][4]',
    'evolution.phenoEntropyThreshold',
    // Веса и штрафы приспособленности (§8.5, §8.18): ноль выключает слагаемое.
    'fitnessWeights.absorbed',
    'fitnessWeights.capPenalty',
    'fitnessWeights.coreDamage',
    'fitnessWeights.lifetime',
    'fitnessWeights.progress',
    'fitnessWeights.stuckPenalty',
    // Порог стромы (D309): ноль — строма открыта каждому классу, законная настройка; границу
    // 0…1000 ‰ держит своя проверка загрузчика, и её отказ звучит иначе, чем «≥ 1».
    'movement.stromaPathPreferencePermille',
    // Порог плохой волны правила D132 (D335): ноль — плохая любая утечка, законная настройка; границу
    // 0…1000 ‰ держит своя проверка загрузчика, и её отказ звучит иначе, чем «≥ 1».
    'run.stepDownLeakPermille',
    // Версия файла ручек: её сверяет ключ кэша (§17.11), а не арифметика ядра.
    'version',
  ];

  it('роняет ноль и отрицательное в каждой ручке, объявленной положительной (D201)', () => {
    // Проверка выше называет четыре знаменателя из пяти десятков — и подмена проверки
    // положительности на проверку целости прошла бы в остальных молча. Здесь перебирается весь
    // файл: каждая ручка подставляется нулём и −1, и загрузчик обязан ответить на них ровно тем
    // отказом, который называет саму ручку, а не соседнюю связь.
    const knobs = tuningKnobs();
    expect(knobs.length, 'обход не нашёл чисел файла').toBeGreaterThan(50);

    const positive: string[] = [];
    const rest: string[] = [];
    for (const knob of knobs) {
      const zero = failureWith(knob, 0) === `content: ${knob.what} в tuning.json должен быть ≥ 1, а равен 0`;
      const negative = failureWith(knob, -1) === `content: ${knob.what} в tuning.json должен быть ≥ 1, а равен -1`;
      // Ноль и отрицательное — одна граница: ручка, отвергающая ноль и принимающая −1, читалась бы
      // через проверку, которой в загрузчике нет вовсе.
      expect(zero, `${knob.what}: ноль и −1 отвергаются по-разному`).toBe(negative);
      (zero ? positive : rest).push(knob.what);
    }

    expect(positive).toEqual([...POSITIVE_KNOBS]);
    expect(rest).toEqual([...INT_KNOBS]);
  });

  it('роняет отрицательную долю ниши, которую сумма не ловит', () => {
    // Набор [-10, 40, 40, 30] даёт ровно 100 и длину 4: обе связи, которые считает загрузчик,
    // проходят. Ловит его только проверка знака — а отрицательная доля в §8.17 означает бюджет
    // ниши, отнимающий биомассу у остальных, то есть состав волны с отрицательным числом существ.
    const broken = cloneTuning();
    broken.evolution.nicheShares['4'] = [-10, 40, 40, 30];
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/nicheShares\[4\]\[0\]/);
  });

  it('роняет ключ долей ниш, который не число ниш', () => {
    // Ключ ветки — само число ниш (D201): по нему считается требуемая длина набора, и по нему же
    // набор кладётся в индекс. Ключ «four» дал бы `nicheShares[NaN]` — набор, которого не найдёт
    // ни одна сложность.
    //
    // Сверяется текст ошибки, а не только её факт: без проверки ключа падение всё равно было бы —
    // соседней проверкой длины, — но звучало бы «длина набора 4, а ниш NaN», то есть обвиняло бы
    // исправный набор вместо испорченного ключа.
    const broken = cloneTuning();
    broken.evolution.nicheShares = { ...broken.evolution.nicheShares, four: [40, 25, 20, 15] };
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/не число ниш/);
  });

  it('роняет ключ долей ниш, равный нулю или отрицательный', () => {
    // Проверка выше берёт ключ «four», и его отвергает уже `Number.isInteger(NaN)` — нижней границы
    // ключа она не касается вовсе. А «0» и «-2» целые: без сравнения с единицей они проходят за
    // число ниш. Ниши номер ноль не существует (§8.11: доли идут по РАНГУ ниши, длина набора равна
    // их числу), и `nicheShares[0]` — пустой набор, которого не выберет ни одна сложность.
    //
    // Сверяется текст, а не факт отказа: без нижней границы падение всё равно было бы — пустой
    // набор не даёт ста процентов, а длина набора не равна −2, — но обвиняло бы исправный набор
    // вместо испорченного ключа. Та же причина, что и в проверке выше.
    const zero = cloneTuning();
    zero.evolution.nicheShares = { ...zero.evolution.nicheShares, '0': [] };
    expect(() => loadContent({ ...baseFiles, tuning: zero })).toThrow(
      new Error('content: ключ «0» ветки evolution.nicheShares в tuning.json — не число ниш'),
    );

    const negative = cloneTuning();
    negative.evolution.nicheShares = { ...negative.evolution.nicheShares, '-2': [50, 50] };
    expect(() => loadContent({ ...baseFiles, tuning: negative })).toThrow(
      new Error('content: ключ «-2» ветки evolution.nicheShares в tuning.json — не число ниш'),
    );

    // И обратная сторона: ключ, который числом ниш быть может, ветка обязана принять. Без этой
    // строки обе пробы прошли бы и на проверке, отвергающей любой ключ вовсе. Шесть ниш — ровно тот
    // случай, ради которого длина набора считается от самого ключа, а не берётся из схемы.
    const sixth = cloneTuning();
    sixth.evolution.nicheShares = { ...sixth.evolution.nicheShares, '6': [30, 25, 20, 15, 6, 4] };
    const tuning = loadContent({ ...baseFiles, tuning: sixth }).tuning;
    expect(Array.from(tuning.evolution.nicheShares[6])).toEqual([30, 25, 20, 15, 6, 4]);
  });

  it('роняет пустую ветку, ключуемую числом ниш или биомом', () => {
    // Пустой объект — это валидный JSON и невалидный контент: ни одного набора долей и ни одного
    // T_norm. Схема пустую ветку тоже отвергает (`required`), но ядро схемы не видит (§17.1), а
    // `apps/game` грузит контент без `ajv` вовсе.
    //
    // И снова сверяется текст: пустую `nicheShares` заметила бы и связь с `difficulty[id].niches`,
    // но назвала бы виноватой сложность — ту ветку файла, в которой всё цело.
    const shares = cloneTuning();
    shares.evolution.nicheShares = {};
    expect(() => loadContent({ ...baseFiles, tuning: shares })).toThrow(/evolution\.nicheShares в tuning\.json пуста/);

    const norms = cloneTuning();
    norms.fitnessWeights.lifetimeNormTicks = {};
    expect(() => loadContent({ ...baseFiles, tuning: norms })).toThrow(/lifetimeNormTicks в tuning\.json пуста/);
  });

  /**
   * Все места, где загрузчик зовёт `tuningBranch`: разделы §24.3, раздел `movement` (D309) и
   * вложенные ветки внутри них. `what` — имя, которым отказ обязан назвать раздел.
   *
   * Перечислены все до одного, а не пример-другой: ветка `tuningBranch` — общая, но зовут её на
   * каждом разделе, и пропущенный вызов виден только на своём разделе.
   */
  const TUNING_BRANCHES: readonly { what: string; path: readonly string[] }[] = [
    { what: 'economy', path: ['economy'] },
    { what: 'biomass', path: ['biomass'] },
    { what: 'evolution', path: ['evolution'] },
    { what: 'evolution.degradeMs', path: ['evolution', 'degradeMs'] },
    { what: 'evolution.nicheShares', path: ['evolution', 'nicheShares'] },
    { what: 'evolution.spawnInterval', path: ['evolution', 'spawnInterval'] },
    { what: 'difficulty', path: ['difficulty'] },
    { what: 'difficulty.carrier', path: ['difficulty', 'carrier'] },
    { what: 'difficulty.outbreak', path: ['difficulty', 'outbreak'] },
    { what: 'difficulty.pandemic', path: ['difficulty', 'pandemic'] },
    { what: 'run', path: ['run'] },
    { what: 'run.scoreMultPermille', path: ['run', 'scoreMultPermille'] },
    { what: 'timers', path: ['timers'] },
    { what: 'fitnessWeights', path: ['fitnessWeights'] },
    { what: 'fitnessWeights.lifetimeNormTicks', path: ['fitnessWeights', 'lifetimeNormTicks'] },
    { what: 'movement', path: ['movement'] },
    { what: 'worker', path: ['worker'] },
  ];

  /** Копия файла ручек с одним подменённым разделом; `undefined` означает «раздела в файле нет». */
  function tuningWithBranch(path: readonly string[], value: unknown): TuningJson {
    const broken = cloneTuning();
    let node = broken as unknown as Record<string, unknown>;
    for (let i = 0; i < path.length - 1; i++) node = node[path[i]] as Record<string, unknown>;
    const key = path[path.length - 1];
    if (value === undefined) delete node[key];
    else node[key] = value;
    return broken;
  }

  it('называет раздел, а не поле внутри него, когда раздела нет или он не объект', () => {
    // Это дословное обещание `tuningBranch`: «отсутствие раздела обязано называться разделом, а не
    // падать чтением поля у `undefined`». Обещание не косметическое — испорченный файл ручек
    // диагностируют по одной строке отказа, а `apps/game` грузит контент через `fetch` без `ajv`,
    // то есть другого сообщения о нём не будет вовсе.
    //
    // Четыре пробы на раздел, и три из них проверяют РАЗНОЕ. Раздела нет — без проверки типа это
    // сырой TypeError «Cannot read properties of undefined», то самое падение чтением поля.
    // Раздел строкой и раздел числом — отказ есть, но приходит он от первой же ручки внутри
    // («economy.startAtp — не целое: undefined»), то есть обвиняет поле, а не раздел. Раздел `null`
    // держит вторую половину условия: `typeof null` — это «object», и одной проверкой типа он
    // проходит насквозь.
    const probes: readonly { name: string; value: unknown }[] = [
      { name: 'раздела нет', value: undefined },
      { name: 'раздел строкой', value: 'нет' },
      { name: 'раздел числом', value: 7 },
      { name: 'раздел null', value: null },
    ];
    for (const branch of TUNING_BRANCHES) {
      for (const probe of probes) {
        const tuning = tuningWithBranch(branch.path, probe.value);
        expect(() => loadContent({ ...baseFiles, tuning }), `${branch.what}: ${probe.name}`).toThrow(
          new Error(`content: раздела ${branch.what} нет в tuning.json`),
        );
      }
    }
  });

  it('роняет интервал спавна, у которого max меньше min', () => {
    // `clamp(total / groups, min, max)` при max < min возвращает min (§8.11) — то есть интервал
    // молча перестаёт зависеть от числа групп, и волна ставится одной длиной на любой карте.
    const broken = cloneTuning();
    broken.evolution.spawnInterval = { min: 30, max: 10, total: 600 };
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/spawnInterval/);
  });

  it('роняет серию мягкого давления в ноль поколений: меры без единого поколения давления (D18)', () => {
    const broken = cloneTuning();
    broken.evolution.entropyGenerations = 0;
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(
      new Error('content: evolution.entropyGenerations в tuning.json должен быть ≥ 1, а равен 0'),
    );
    expect(loadContent(baseFiles).tuning.evolution.entropyGenerations).toBe(2);
  });

  it('роняет число иммигрантов больше числа мест элиты: заменить больше, чем есть мест, нельзя (D27, D336)', () => {
    const broken = cloneTuning();
    broken.evolution.immigrants = broken.evolution.mu + 1;
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(
      new Error(
        `content: evolution.immigrants в tuning.json: ${broken.evolution.mu + 1} больше evolution.mu ${broken.evolution.mu}`,
      ),
    );
    // Граница включена: все места элиты можно отдать иммигрантам (лаборатория ограничивает 2…8 отдельно).
    const edge = cloneTuning();
    edge.evolution.immigrants = edge.evolution.mu;
    expect(() => loadContent({ ...baseFiles, tuning: edge })).not.toThrow();
  });

  it('роняет неположительный гистерезис', () => {
    // Оба гистерезиса — множители порога (§8.10): ноль снимал бы меру мгновенно при любой
    // энтропии, отрицательный переворачивал бы сравнение.
    const soft = cloneTuning();
    soft.evolution.entropyHysteresisPermille = 0;
    expect(() => loadContent({ ...baseFiles, tuning: soft })).toThrow(/entropyHysteresisPermille/);

    const degenerate = cloneTuning();
    degenerate.evolution.degenerateHysteresisPermille = 0;
    expect(() => loadContent({ ...baseFiles, tuning: degenerate })).toThrow(/degenerateHysteresisPermille/);
  });

  it('роняет дробную ручку любого раздела', () => {
    const broken = cloneTuning();
    broken.evolution.ceilingB = 150.5;
    expect(() => loadContent({ ...baseFiles, tuning: broken })).toThrow(/evolution\.ceilingB/);

    const shares = cloneTuning();
    shares.evolution.nicheShares['3'] = [45.5, 32.5, 22];
    expect(() => loadContent({ ...baseFiles, tuning: shares })).toThrow(/nicheShares\[3\]/);
  });

  it('копирует доли ниш и потолки биомов, а не ссылается на JSON', () => {
    // Тот же приём, что у `counters`/`counteredBy` башни: правка исходного JSON после загрузки не
    // должна доезжать до индекса, иначе `contentHash` перестаёт описывать то, что исполняется.
    //
    // Портится именно ЭЛЕМЕНТ массива и ЗНАЧЕНИЕ ключа, а не свойство целиком: переприсваивание
    // `source.evolution.nicheShares['4'] = […]` алиас пережил бы — старый массив остался бы
    // ссылкой индекса, — и проверка была бы зелёной на загрузчике, который массив не копирует.
    const source = cloneTuning();
    const content = loadContent({ ...baseFiles, tuning: source });
    const shares = content.tuning.evolution.nicheShares[4];
    (source.evolution.nicheShares['4'] as number[])[0] = 999;
    (source.evolution.nicheShares['3'] as number[])[2] = 999;
    source.fitnessWeights.lifetimeNormTicks['biome:bloodstream'] = 9999;
    (source.biomass.bossWaves as number[])[0] = 999;
    expect(Array.from(content.tuning.evolution.nicheShares[4])).toEqual([40, 25, 20, 15]);
    expect(Array.from(content.tuning.evolution.nicheShares[3])).toEqual([45, 33, 22]);
    expect(Array.from(shares)).toEqual([40, 25, 20, 15]);
    expect(content.tuning.fitnessWeights.lifetimeNormTicks['biome:bloodstream']).toBe(1200);
    expect(content.tuning.biomass.bossWaves).toEqual([5, 10, 15, 20]);
    // И обратное направление: индекс не должен править файл, из которого посчитан `contentHash`.
    expect(source.evolution.nicheShares['4'][1]).toBe(25);
  });
});
