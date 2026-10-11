/**
 * T-0.2.1 · контент прототипа: четыре башни и 22 гена против своих схем.
 *
 * Пакет `content` не содержит кода — только JSON, — поэтому его единственный тест проверяет
 * данные, а не поведение. Проверок здесь два рода, и путать их нельзя.
 *
 * 1. **Схема.** Каждая запись каждого файла `data/` валидна по своей схеме `schema/` через `ajv`,
 *    черновик draft-07 (§24.3 задаёт версию черновика, таблица «Умолчания по инструментам» —
 *    версию ajv). Схемы валидируют **одну запись**, а файлы — агрегаты `{ id: запись }` (решение
 *    дня 1 №10), поэтому валидатор применяется к значениям, а не к файлу целиком.
 * 2. **Инвариант D112.** Ведущие поля башни — `hitDamage` и `hitTicks`, `dps` производное, и
 *    «согласованность проверяется инвариантом в CI». Инвариант этот — вот он, и считается он в
 *    целых: `dps × hitTicks === hitDamage × 20` (из `dpsEffective` D88 при нулевых стойкостях и
 *    оболочке). Форма с делением `dps === hitDamage × 20 / hitTicks` на других числах даст дробь
 *    и молча сравнит float, а у `mast_cell` разделит на ноль. Нулевой случай при этом форма
 *    произведения не проверяет вовсе — обе стороны тождественно нули, — поэтому он стоит здесь
 *    отдельной ветвью: при `hitTicks = 0` («удара нет») нулями обязаны быть и `dps`, и
 *    `hitDamage`.
 *
 * **Чего здесь нет и не будет: импортов `@antigen/core`.** §17.1 задаёт направление зависимостей
 * дословно — «content → core → sim-cli | apps/game», — и dev-зависимость его тоже инвертирует:
 * `pnpm install` печатал «cyclic workspace dependencies: packages/content, packages/core». Всё,
 * что требует ядра, живёт в `packages/core/test/content.test.ts`: поимённая сверка порядка
 * `genes.json` с `GENE_IDS` (долг дня 1) и сборка веток `towers`/`genes` через `loadContent`.
 * Здесь остаётся то, что пакет проверяет сам про себя: данные против схем и ссылочная целостность
 * внутри `data/`.
 */
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteStainJson from '@antigen/content/data/palette-stain.json';
import paletteJson from '@antigen/content/data/palette.json';
import presentationJson from '@antigen/content/data/presentation.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import biomeSchema from '@antigen/content/schema/biome.schema.json';
import geneSchema from '@antigen/content/schema/gene.schema.json';
import paletteSchema from '@antigen/content/schema/palette.schema.json';
import presentationSchema from '@antigen/content/schema/presentation.schema.json';
import towerSchema from '@antigen/content/schema/tower.schema.json';
import tuningSchema from '@antigen/content/schema/tuning.schema.json';

/**
 * Число генов — 22 (канон C5, раскладка `Genome = Int32Array(22)`, §7.2). Здесь это литерал, а не
 * импорт из ядра: пакет `content` ядра не видит. Что литерал не разъехался с таблицей ядра,
 * проверяет поимённая сверка в `packages/core/test/content.test.ts`.
 */
const GENE_COUNT = 22;

/**
 * Поля записей, которые читает этот тест. Полные типы записей объявлены схемами `schema/*.json`, а
 * в ядре — `TowerData` и `GeneData`; здесь перечислено ровно то, что нужно проверкам, потому что
 * импортировать типы ядра пакету `content` нельзя (§17.1).
 */
interface TowerRow {
  id: string;
  dps: number;
  hitTicks: number;
  hitDamage: number;
  hp: number;
  prototype: boolean;
  phase: number;
  counters: string[];
  counteredBy: string[];
  upgrades: { a1: { id: string }; a2: { id: string }; b1: { id: string }; b2: { id: string } };
}

interface GeneRow {
  id: string;
  index: number;
  prototype: boolean;
  phase: number;
  phenotypeFeature: boolean;
  cost: { k: number; flat: number; onlyAbove: number };
  flagThreshold?: number;
  sumConstraint?: { group: string; max: number };
  lockedByDefault?: boolean;
}

const biomes = biomesJson as unknown as Record<string, { id: string }>;
const towers = towersJson as unknown as Record<string, TowerRow>;
const genes = genesJson as unknown as Record<string, GeneRow>;

/**
 * `tuning.json` — единственный файл-объект, а не агрегат записей: ручки настройки существуют в
 * одном экземпляре (§18.5), поэтому схема применяется к файлу целиком, а не к его значениям.
 * Раздел `run` перенесён в день 2 (D179), остальные восемь заводит T-0.3.1 по листингам §24.3 в
 * редакции D201.
 *
 * Перечислены поля, которые читают проверки ниже; полный перечень объявлен схемой и в ядре —
 * `Tuning` (импортировать его пакету `content` нельзя, §17.1).
 */
const tuning = tuningJson as unknown as {
  version: number;
  economy: { killDivisor: number };
  evolution: {
    nicheShares: Record<string, number[]>;
    evalBudgetMin: number;
    seedsPerGenome: number;
    kmeansIterations: number;
    ceilingMaxPermille: number;
    spawnInterval: { min: number; max: number; total: number };
    phenoEntropyThreshold: number;
    entropyGenerations: number;
    degenerateK: number;
    degenerateArmGen: number;
    degenerateHysteresisPermille: number;
  };
  difficulty: Record<string, { niches: number }>;
  run: {
    coreHp: number;
    coreHpRestore: boolean;
    leakDamageDivisor: number;
    stepDownLeakPermille: number;
    stepDownWaves: number;
    scoreMultPermille: Record<string, number>;
  };
  timers: Record<string, unknown>;
  fitnessWeights: {
    coreDamage: number;
    progress: number;
    lifetime: number;
    absorbed: number;
    stuckPenalty: number;
    capPenalty: number;
    lifetimeNormTicks: Record<string, number>;
  };
  worker: { deadlineMs: number; stepBudgetMs: number };
  movement: { stromaPathPreferencePermille: number };
};

/**
 * `palette.json` — второй файл-объект: палитра существует в одном экземпляре на направление (D139),
 * поэтому схема применяется к файлу целиком, а не к его значениям. Вторую палитру `bauhaus` заводит
 * день 11 (T-0.11.1) — она встанет сюда же вторым файлом против той же схемы.
 *
 * Перечислены поля, которые читают проверки ниже; полный перечень объявлен схемой, а в
 * представлении — `Palette` (`apps/game/src/render/palette.ts`; импортировать его пакету `content`
 * нельзя, §17.1).
 */
const palette = paletteJson as unknown as Record<string, unknown> & { derived: Record<string, unknown> };

/**
 * Палитра живого поля «Препарат» (D281, D282): те же одиннадцать ролей D139 против той же схемы, плюс объект
 * `living` — тона ткани, крови, органа и микроба, которых среди ролей нет.
 */
const paletteStain = paletteStainJson as unknown as Record<string, unknown> & { derived: Record<string, unknown> };

/** Числа представления вне `contentHash` (D286, D159): пороги состояний органа-ядра. */
const presentation = presentationJson as unknown as {
  coreStates: { damagedBelowPermille: number; criticalAtOrBelowPermille: number };
};

/**
 * Одиннадцать ролей D139 в порядке таблицы ART §2.1. Список выписан здесь, а не взят из ключей
 * файла: сверять файл с ним же самим бессмысленно, а роль, удалённая из `palette.json`, обязана
 * ронять этот тест.
 */
const PALETTE_ROLES = [
  'bg',
  'tissue',
  'ally',
  'enemy',
  'danger',
  'ui',
  'accent',
  'kinetic',
  'oxidative',
  'enzymatic',
  'signal',
];

/** Ключи агрегата в стабильном порядке: обход объекта в тесте не должен зависеть от порядка файла. */
function sortedKeys(aggregate: Record<string, unknown>): string[] {
  return Object.keys(aggregate).sort();
}

/**
 * Один валидатор на все схемы. `allErrors` — чтобы отчёт называл все нарушения записи сразу, а не
 * первое: чинить контент по одному сообщению за прогон дороже, чем по списку.
 */
function makeAjv(): Ajv {
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  return ajv;
}

// ── Критерий карточки ────────────────────────────────────────────────────────────────────────

it('каждый файл data проходит свою схему', () => {
  const ajv = makeAjv();
  const validators = [
    { file: 'biomes.json', validate: ajv.compile(biomeSchema), records: biomes as Record<string, unknown> },
    { file: 'towers.json', validate: ajv.compile(towerSchema), records: towers as Record<string, unknown> },
    { file: 'genes.json', validate: ajv.compile(geneSchema), records: genes as Record<string, unknown> },
  ];

  for (const one of validators) {
    const ids = sortedKeys(one.records);
    expect(ids.length, `${one.file}: файл пуст`).toBeGreaterThan(0);
    for (const id of ids) {
      const ok = one.validate(one.records[id]);
      const errors = ok ? '' : ajv.errorsText(one.validate.errors, { separator: '\n' });
      expect(ok, `${one.file} · ${id}:\n${errors}`).toBe(true);
      // Раскладка агрегата держится на равенстве ключа и `id`; `loadContent` на расхождении падает.
      expect((one.records[id] as { id: string }).id, `${one.file}: ключ «${id}» не равен id записи`).toBe(id);
    }
  }

  // `tuning.json` — файл-объект: валидируется целиком (см. комментарий у константы `tuning`).
  const validateTuning = ajv.compile(tuningSchema);
  const tuningOk = validateTuning(tuning);
  expect(tuningOk, `tuning.json:\n${tuningOk ? '' : ajv.errorsText(validateTuning.errors, { separator: '\n' })}`).toBe(
    true,
  );
  // HP ядра прототипа — 667 (D195): пока чемпион в фазе 0 выключен (D149), стартовый файл
  // несёт значения прототипа, а не полной игры; именно их `startWave` берёт из ветки `run` (D179).
  expect(tuning.run.coreHp).toBe(667);
  // D198: `coreHpRestore` — настоящее поле схемы и файла, а не подразумеваемая правда кода;
  // исполняет его автомат забега дня 6 (T-0.6.4). D199: делитель урона утечки лежит в `run`,
  // а не в `economy`, и штатное его значение — 1 (деления нет вовсе).
  expect(tuning.run.coreHpRestore).toBe(true);
  expect(tuning.run.leakDamageDivisor).toBe(1);

  // Палитры — файлы-объекты (см. комментарий у константы `palette`). Ветка дописана T-0.5.2: список
  // `validators` выше обходит агрегаты `{ id: запись }`, а палитра — не агрегат. Палитр две: эталон
  // `infographic` и живое поле «Препарат» (D281); обе идут против одной схемы.
  const validatePalette = ajv.compile(paletteSchema);
  for (const [name, file] of [
    ['palette.json', palette],
    ['palette-stain.json', paletteStain],
  ] as const) {
    const ok = validatePalette(file);
    expect(ok, `${name}:\n${ok ? '' : ajv.errorsText(validatePalette.errors, { separator: '\n' })}`).toBe(true);
    // D139: одиннадцать ролей. Схема ловит и лишнюю роль (`additionalProperties: false`), и
    // потерянную (`required`), — здесь то же сказано поимённо, чтобы отчёт называл виновную роль, а не
    // «файл не прошёл схему».
    for (const role of PALETTE_ROLES) {
      expect(file[role], `${name}: нет роли «${role}» (D139)`).toBeTypeOf('string');
    }
    // Производный тон стенки обязателен (ART §2.1): он есть у всех направлений, и барьеры красятся им
    // же. `panel` необязателен, и у `infographic` его нет. Тона интерфейса вне ролей (D282) нужны обеим
    // палитрам: интерфейс один на любое поле.
    expect(file.derived.wall, `${name}: нет производного тона derived.wall`).toBeTypeOf('string');
    expect(file.interface, `${name}: нет объекта interface (D282)`).toBeTypeOf('object');
  }
  // Сверх ролей — ровно объекты D282: `derived`, `interface`, а у живого поля ещё `living`.
  expect(sortedKeys(palette), 'palette.json: роли D139, derived и interface').toHaveLength(PALETTE_ROLES.length + 2);
  expect(sortedKeys(paletteStain), 'palette-stain.json: роли D139, derived, interface и living').toHaveLength(
    PALETTE_ROLES.length + 3,
  );
  // Тона интерфейса одинаковы у обеих палитр (D282): интерфейс не меняется вместе с полем.
  expect(paletteStain.interface).toEqual(palette.interface);

  // Числа представления (D286): пороги состояний ядра — промилле, критическое строго ниже повреждения.
  const validatePresentation = ajv.compile(presentationSchema);
  const presentationOk = validatePresentation(presentation);
  expect(
    presentationOk,
    `presentation.json:\n${presentationOk ? '' : ajv.errorsText(validatePresentation.errors, { separator: '\n' })}`,
  ).toBe(true);
  expect(presentation.coreStates).toEqual({ damagedBelowPermille: 700, criticalAtOrBelowPermille: 250 });

  // Индексы генов образуют 0–21 без пропусков и дублей.
  expect(sortedKeys(genes)).toHaveLength(GENE_COUNT);
  const indices = sortedKeys(genes).map((id) => genes[id].index);
  indices.sort((a, b) => a - b);
  const expected: number[] = [];
  for (let i = 0; i < GENE_COUNT; i++) expected.push(i);
  expect(indices).toEqual(expected);

  // Инвариант D112: `dps` производно от `hitDamage` и `hitTicks`. В целых — и в двух ветвях, а не
  // в одной. Произведение проверяет только башни с ударом; у башни без удара (`hitTicks: 0` —
  // «поле, аура, стена», §24.3) обе его стороны тождественно нули, и любой `dps` прошёл бы молча.
  for (const id of sortedKeys(towers)) {
    const tower = towers[id];
    if (tower.hitTicks === 0) {
      // `mast_cell`: «0; поле −35% скорости» (C4, §6.2, §24.4). Урон такой башни — не удар, а
      // эффект, и в `dps`/`hitDamage` ему места нет: из ненулевого `dps` при `hitTicks = 0`
      // `dpsEffective` (D88) вывел бы деление на ноль.
      expect(tower.dps, `${id}: башня без удара (hitTicks = 0) обязана иметь dps = 0`).toBe(0);
      expect(tower.hitDamage, `${id}: башня без удара (hitTicks = 0) обязана иметь hitDamage = 0`).toBe(0);
      continue;
    }
    expect(
      tower.dps * tower.hitTicks,
      `${id}: dps ${tower.dps} не сходится с hitDamage ${tower.hitDamage} и hitTicks ${tower.hitTicks}`,
    ).toBe(tower.hitDamage * 20);
  }
});

// ── Состав контента прототипа ────────────────────────────────────────────────────────────────

describe('towers.json', () => {
  it('содержит четыре прототипные башни C4 и только их', () => {
    expect(sortedKeys(towers)).toEqual(['tower:complement', 'tower:macrophage', 'tower:mast_cell', 'tower:neutrophil']);
    for (const id of sortedKeys(towers)) {
      expect(towers[id].prototype, `${id}: прототипная башня`).toBe(true);
      expect(towers[id].phase, `${id}: фаза 0`).toBe(0);
      // HP башен — 300 (C4, «HP башен: 300 (для гена toxin)»).
      expect(towers[id].hp, `${id}: HP башни`).toBe(300);
    }
  });

  it('ссылается только на существующие гены в counters и counteredBy', () => {
    const known = sortedKeys(genes);
    for (const id of sortedKeys(towers)) {
      for (const gene of [...towers[id].counters, ...towers[id].counteredBy]) {
        expect(known, `${id}: неизвестный ген «${gene}»`).toContain(gene);
      }
    }
  });

  it('держит id улучшений в форме <tower>.<a|b><1|2> (D37)', () => {
    for (const id of sortedKeys(towers)) {
      const short = id.slice('tower:'.length);
      const upgrades = towers[id].upgrades;
      expect([upgrades.a1.id, upgrades.a2.id, upgrades.b1.id, upgrades.b2.id]).toEqual([
        `upgrade:${short}.a1`,
        `upgrade:${short}.a2`,
        `upgrade:${short}.b1`,
        `upgrade:${short}.b2`,
      ]);
    }
  });
});

describe('genes.json', () => {
  /** Порядок таблицы C5 — по полю `index`; критерий выше уже проверил, что это 0–21 без дыр. */
  function byIndex(): string[] {
    const ids: string[] = [];
    for (const id of sortedKeys(genes)) ids[genes[id].index] = genes[id].id;
    return ids;
  }

  it('помечает прототипными ровно восемь генов — индексы 0–7', () => {
    const prototypes: number[] = [];
    for (const id of sortedKeys(genes)) if (genes[id].prototype) prototypes.push(genes[id].index);
    prototypes.sort((a, b) => a - b);
    expect(prototypes).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const ids = byIndex();
    for (const index of prototypes) {
      expect(genes[ids[index]].phase, `${ids[index]}: прототипный ген — фаза 0`).toBe(0);
    }
  });

  it('даёт порог флаговым генам и только им (C5, правило 9)', () => {
    const withThreshold: string[] = [];
    for (const id of sortedKeys(genes)) if (genes[id].flagThreshold !== undefined) withThreshold.push(id);
    expect(withThreshold).toEqual(['gene:choke_pause', 'gene:latency', 'gene:tower_fear']);

    // D163: порог нестрогий, и обе записи означают одно — `flagThreshold` равен `cost.onlyAbove`,
    // а стоимость флагового гена — `flat = 1, k = 0` (§24.2).
    for (const id of withThreshold) {
      expect(genes[id].cost.onlyAbove, `${id}: onlyAbove против flagThreshold`).toBe(genes[id].flagThreshold);
      expect(genes[id].cost.flat, `${id}: flat флагового гена`).toBe(1);
      expect(genes[id].cost.k, `${id}: k флагового гена`).toBe(0);
    }
  });

  it('ставит sumConstraint трём стойкостям (C5, правило 2)', () => {
    const constrained: string[] = [];
    for (const id of sortedKeys(genes)) if (genes[id].sumConstraint !== undefined) constrained.push(id);
    expect(constrained).toEqual(['gene:resist_enzymatic', 'gene:resist_kinetic', 'gene:resist_oxidative']);
    for (const id of constrained) {
      expect(genes[id].sumConstraint).toEqual({ group: 'resist', max: 1.6 });
    }
  });

  it('не входит в 17 признаков ниш ровно четырьмя генами (§8.9)', () => {
    // §8.9 дословно: «Не входят group_size, path_preference, choke_pause, mutability — они не
    // «тело»». Какие ровно гены дают семнадцать признаков k-means — задача T-0.3.5 (D165).
    const outside: string[] = [];
    for (const id of sortedKeys(genes)) if (!genes[id].phenotypeFeature) outside.push(id);
    expect(outside).toEqual(['gene:choke_pause', 'gene:group_size', 'gene:mutability', 'gene:path_preference']);
  });

  it('не запирает ни одного гена по умолчанию (D135, D167)', () => {
    for (const id of sortedKeys(genes)) expect(genes[id].lockedByDefault, `${id}`).toBeUndefined();
  });
});

it('counters каждой башни называют существующие гены', () => {
  // D172: `counters` — гены, которые башня контрит без улучшений. Проверяется целостность
  // ссылки, и только она. Обратной проверки здесь нет и быть не может: `requiresAny` гена —
  // это гейт («ген в пуле мутаций, только если открыта ≥1 контрмера», §7.2), а не зеркало
  // `counters`, и он законно ссылается на башни фаз 1–2, зоны и действия, которых в контенте
  // фазы 0 ещё нет. Симметрии между двумя полями документы не требуют: `speed` и `decoy`
  // доступны с начала и ни от чего не гейтятся, хотя макрофаг их контрит.
  const dangling: string[] = [];
  for (const [towerId, tower] of Object.entries(towers)) {
    for (const geneId of tower.counters) {
      if (!(geneId in genes)) dangling.push(`${towerId}.counters → несуществующий ${geneId}`);
    }
  }
  expect(dangling, dangling.join('; ')).toEqual([]);
});

// ── Ручки настройки: связи, а не только типы (T-0.3.1, D201) ─────────────────────────────────

/**
 * Проверки этого блока делят работу со схемой ровно так, как решено картой T-0.3.1: в
 * `tuning.schema.json` живёт всё, что выразимо в JSON Schema draft-07 (обязательность ключей,
 * закрытый перечень свойств, длина набора долей, положительные знаменатели, форма ключей по биому),
 * а сюда и в загрузчик ядра вынесено то, что черновик 07 посчитать не умеет: сумма элементов
 * массива, связь `difficulty[id].niches` с ключами `nicheShares` и сверка с другим файлом данных
 * (`biomes.json`). Схема, принимающая контент, который алгоритм исполнить не может, бесполезна
 * (D201) — поэтому обе половины проверяются, а не одна.
 */
describe('tuning.json', () => {
  /** Глубокая копия файла ручек: проверки портят её намеренно, оригинал остаётся целым. */
  function cloneTuning(): Record<string, unknown> {
    return JSON.parse(JSON.stringify(tuningJson)) as Record<string, unknown>;
  }

  /** Все пути к ключам объектов файла, сверху вниз; элементы массивов ключами не считаются. */
  function keyPaths(value: unknown, prefix: readonly string[] = []): string[][] {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
    const out: string[][] = [];
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const path = [...prefix, key];
      out.push(path);
      out.push(...keyPaths((value as Record<string, unknown>)[key], path));
    }
    return out;
  }

  /** Узел копии файла по пути; индекс массива тоже путь, потому что в JS ключ массива — строка. */
  function nodeAt(root: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
    let node = root;
    for (const key of path) node = node[key] as Record<string, unknown>;
    return node;
  }

  /** Удалить ключ по пути. Возвращает изуродованную копию файла. */
  function withoutKey(path: readonly string[]): Record<string, unknown> {
    const root = cloneTuning();
    delete nodeAt(root, path.slice(0, -1))[path[path.length - 1]];
    return root;
  }

  /** Подставить значение по пути. */
  function withValue(path: readonly string[], value: unknown): Record<string, unknown> {
    const root = cloneTuning();
    nodeAt(root, path.slice(0, -1))[path[path.length - 1]] = value;
    return root;
  }

  /** Дописать ключ в узел-объект по пути; пустой путь — корень файла. */
  function withExtraKey(path: readonly string[], key: string, value: unknown = 1): Record<string, unknown> {
    const root = cloneTuning();
    nodeAt(root, path)[key] = value;
    return root;
  }

  /** Пути ко всем узлам-объектам файла, включая корень (пустой путь); массив узлом не считается. */
  function objectPaths(value: unknown, prefix: readonly string[] = []): string[][] {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return [];
    const out: string[][] = [[...prefix]];
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out.push(...objectPaths((value as Record<string, unknown>)[key], [...prefix, key]));
    }
    return out;
  }

  /** Пути ко всем числам файла, включая элементы массивов: элемент — такая же ручка, как поле. */
  function numberPaths(value: unknown, prefix: readonly string[] = []): string[][] {
    if (typeof value === 'number') return [[...prefix]];
    if (value === null || typeof value !== 'object') return [];
    const out: string[][] = [];
    const keys = Array.isArray(value)
      ? value.map((_, i) => String(i))
      : Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      out.push(...numberPaths((value as Record<string, unknown>)[key], [...prefix, key]));
    }
    return out;
  }

  /**
   * Поля, где ноль — законное значение: множитель, вес или доля, а не счётчик и не знаменатель.
   *
   * Список ведётся руками, а перебираются все числа файла: новая ручка без нижней границы попадёт
   * в отчёт проверки ниже, а не пройдёт молча. Обоснование каждой строки — в комментарии.
   */
  function zeroIsLegal(path: readonly string[]): boolean {
    const key = path.join('.');
    // Доля ниши 0 % — ниша, которую волна не набирает вовсе (§8.11).
    if (key.startsWith('evolution.nicheShares.')) return true;
    return [
      // Экономика: капитал, коэффициенты дохода и доли возврата — ноль означает «нет выплаты».
      'economy.startAtp',
      'economy.incomeBase',
      'economy.incomeSlope',
      'economy.noLeakBase',
      'economy.noLeakSlope',
      'economy.sellRefundPermille',
      'economy.relocateFeePermille',
      // Бюджет волны: свободный член и коэффициенты полинома `B(w)` (§11.4) плюс множитель
      // чемпиона — множитель, а не знаменатель; его ноль — вопрос баланса, а не схемы.
      'biomass.b0',
      'biomass.a',
      'biomass.b',
      'biomass.bossMultPermille',
      // Пороги и веса: ноль выключает меру, и это законная настройка (§8.10, §8.18).
      'evolution.entropyThresholdRel',
      'evolution.phenoEntropyThreshold',
      'evolution.immigrants',
      'evolution.ceilingA',
      'evolution.ceilingB',
      'fitnessWeights.coreDamage',
      'fitnessWeights.progress',
      'fitnessWeights.lifetime',
      'fitnessWeights.absorbed',
      'fitnessWeights.stuckPenalty',
      'fitnessWeights.capPenalty',
      // Цель утечки 0 ‰ — «ни одной утечки», законная цель калибровки (§12.3).
      'difficulty.carrier.leakTargetPermille',
      'difficulty.outbreak.leakTargetPermille',
      'difficulty.pandemic.leakTargetPermille',
      // Порог стромы 0 ‰ — строма открыта каждому классу, как до D309: порог, а не знаменатель.
      'movement.stromaPathPreferencePermille',
      // Порог плохой волны D132 0 ‰ — плохой считается любая утечка: порог, а не знаменатель (D335).
      'run.stepDownLeakPermille',
    ].includes(key);
  }

  it('схема требует каждый ключ стартового файла', () => {
    // D201: «Поля, которые день 3 читает безусловно, объявляются ОБЯЗАТЕЛЬНЫМИ». Проверка идёт
    // не по списку `required` схемы (его легко забыть дополнить), а по самому файлу: удаление
    // любого его ключа обязано ронять валидацию. Необязательная ручка — это `undefined` посреди
    // целочисленного ядра, то есть `NaN` в приспособленности вместо внятной ошибки загрузки.
    const ajv = makeAjv();
    const validate = ajv.compile(tuningSchema);
    const paths = keyPaths(tuningJson);
    expect(paths.length).toBeGreaterThan(50);
    const optional: string[] = [];
    for (const path of paths) {
      if (validate(withoutKey(path))) optional.push(path.join('.'));
    }
    expect(optional, `схема принимает файл без ключей: ${optional.join(', ')}`).toEqual([]);
  });

  it('схема отвергает незнакомый ключ в любом узле файла', () => {
    // `additionalProperties: false` — на каждом уровне, а не на двух из девяти: опечатка в имени
    // ручки обязана быть отказом, а не молча незамеченной ручкой, которую никто не читает.
    // Проверка идёт не по перечню разделов (его легко не дополнить), а обходом всех узлов файла.
    const validate = makeAjv().compile(tuningSchema);
    const accepted: string[] = [];
    for (const path of objectPaths(tuningJson)) {
      if (validate(withExtraKey(path, 'mysteryKnob'))) accepted.push(path.join('.') || '(корень)');
    }
    expect(accepted, `узлы, принявшие незнакомый ключ: ${accepted.join(', ')}`).toEqual([]);
  });

  it('схема отвергает дробь на месте любого числа файла', () => {
    // §17.2: «арифметика целочисленная». Дробная ручка — это `Math.trunc` в неожиданном месте
    // или расхождение хэша между машинами; поймать её обязана схема, а не тест дня 8.
    const validate = makeAjv().compile(tuningSchema);
    const source = tuningJson as unknown as Record<string, unknown>;
    const accepted: string[] = [];
    for (const path of numberPaths(tuningJson)) {
      const value = nodeAt(source, path.slice(0, -1))[path[path.length - 1]] as number;
      if (validate(withValue(path, value + 0.5))) accepted.push(path.join('.'));
    }
    expect(accepted, `поля, принявшие дробь: ${accepted.join(', ')}`).toEqual([]);
  });

  it('схема отвергает ноль в каждом счётчике и знаменателе', () => {
    // D201: «знаменатели положительны». Перебираются ВСЕ числа файла, а руками ведётся список
    // исключений (`zeroIsLegal`), а не список проверяемых полей: ручка, добавленная завтра без
    // нижней границы, попадёт в отчёт этой проверки.
    const validate = makeAjv().compile(tuningSchema);
    const accepted: string[] = [];
    for (const path of numberPaths(tuningJson)) {
      if (zeroIsLegal(path)) continue;
      if (validate(withValue(path, 0))) accepted.push(path.join('.'));
    }
    expect(accepted, `счётчики и знаменатели, принявшие ноль: ${accepted.join(', ')}`).toEqual([]);
  });

  it('схема держит длину набора долей по числу ниш', () => {
    // D201: «длина набора долей равна числу ниш». Набор из трёх долей под ключом «4» — это
    // четвёртая ниша, которой волна не досталась вовсе, то есть `undefined` в §8.17.
    const validate = makeAjv().compile(tuningSchema);
    for (const key of Object.keys(tuning.evolution.nicheShares).sort()) {
      const set = tuning.evolution.nicheShares[key];
      expect(validate(withValue(['evolution', 'nicheShares', key], set.slice(1))), `${key}: набор короче`).toBe(false);
      expect(validate(withValue(['evolution', 'nicheShares', key], [...set, 0])), `${key}: набор длиннее`).toBe(false);
    }
  });

  it('схема держит форму ключей, ключуемых биомом', () => {
    // D201 и D37: «ключи, ключуемые биомом, несут полные идентификаторы `biome:*`». Ключ без
    // префикса схема обязана отвергать, а новый биом с префиксом — принимать: закрытый перечень
    // биомов здесь был бы третьим местом, где живёт их список.
    const validate = makeAjv().compile(tuningSchema);
    const path = ['fitnessWeights', 'lifetimeNormTicks'];
    expect(validate(withExtraKey(path, 'bloodstream', 1200)), 'ключ без пространства').toBe(false);
    expect(validate(withExtraKey(path, 'Biome:Gut', 1200)), 'пространство не в нижнем регистре').toBe(false);
    expect(validate(withExtraKey(path, 'biome:gut', 1200)), 'новый биом с полным id').toBe(true);
  });

  it('схема отвергает каждый способ ослабить образец ключа, ключуемого биомом', () => {
    // Проверка выше берёт две записи, которые не проходят даже через огрызок образца: ни в
    // «bloodstream», ни в «Biome:Gut» подстроки `biome:` в нижнем регистре нет вовсе. То есть
    // образец, ослабленный с любого конца или в середине, остаётся с ней зелёным, а принимать
    // начинает ключи, каких не носит ни один `BiomeData.id` (D37).
    //
    // Здесь каждая проба нарушает ровно одну часть `^biome:[a-z][a-z0-9_]*$`, и цена пропуска у
    // всех одна: `lifetimeNormTicks[biome.id] === undefined`, то есть NaN в знаменателе
    // `lifetime_n` (§8.5), молча — `noUncheckedIndexedAccess` в проекте выключен.
    const validate = makeAjv().compile(tuningSchema);
    const path = ['fitnessWeights', 'lifetimeNormTicks'];
    const weakened = [
      { key: 'biome:', why: 'пустое тело: `[a-z]` требует хотя бы один символ' },
      { key: 'biome:GUT', why: 'тело в верхнем регистре' },
      { key: 'biome:9x', why: 'тело начинается с цифры, а не с буквы' },
      { key: 'biome:gut!!', why: 'хвост после тела — якорь `$`' },
      { key: 'my:biome:gut', why: 'приставка перед пространством — якорь `^`' },
    ];
    for (const one of weakened) {
      expect(validate(withExtraKey(path, one.key, 1200)), `«${one.key}»: ${one.why}`).toBe(false);
    }
    // Обратная сторона: тело из букв, цифр и подчёркиваний — законный id, и его схема принимает.
    // Без этой строки все пробы выше прошли бы и на схеме, отвергающей ветку целиком.
    expect(validate(withExtraKey(path, 'biome:gut_2', 1200)), 'полный id с цифрой и подчёркиванием').toBe(true);
  });

  it('схема держит границы доли ниши: не меньше нуля и не больше ста', () => {
    // Ни сумма набора, ни его длина этих границ не ловят: [-10, 40, 40, 30] даёт ровно 100 и длину
    // 4, то есть проходит обе связи, которые считает загрузчик ядра. А доля вне 0…100 — это доля
    // бюджета волны (§8.11, §8.17): отрицательная отнимает биомассу у остальных ниш, доля больше
    // ста забирает больше целого бюджета, и обе дают состав волны, которого §8.17 не описывает.
    const validate = makeAjv().compile(tuningSchema);
    const path = ['evolution', 'nicheShares', '4'];
    expect(validate(withValue(path, [-10, 40, 40, 30])), 'доля меньше нуля').toBe(false);
    expect(validate(withValue(path, [101, 40, 40, 30])), 'доля больше ста').toBe(false);
    // Обе границы включительны: 0 % — ниша, которую волна не набирает вовсе, 100 % — ниша, взявшая
    // весь бюджет. Сумму набора схема не считает вовсе (её держат загрузчик и проверка ниже),
    // поэтому обе пробы для неё законны.
    expect(validate(withValue(path, [0, 40, 40, 30])), 'ровно ноль').toBe(true);
    expect(validate(withValue(path, [100, 40, 40, 30])), 'ровно сто').toBe(true);
  });

  it('схема держит тип переключателя coreHpRestore', () => {
    // D198: восстановление HP ядра между волнами — настоящее поле файла, а не подразумеваемая
    // правда кода. Тип у него логический, и это не придирка: `1` и `"true"` — истина в JS, то есть
    // переключатель, который никогда не выключается, выглядел бы исправным. Ту же границу держит
    // загрузчик ядра (`tuningBool`) и по той же причине: `apps/game` грузит контент без `ajv`.
    const validate = makeAjv().compile(tuningSchema);
    expect(validate(withValue(['run', 'coreHpRestore'], 1)), 'число на месте логического').toBe(false);
    expect(validate(withValue(['run', 'coreHpRestore'], 'true')), 'строка на месте логического').toBe(false);
    // И выключенный переключатель — законное значение: без этой строки обе пробы выше прошли бы и
    // на схеме, которая отвергает поле при любом значении.
    expect(validate(withValue(['run', 'coreHpRestore'], false)), 'выключенный переключатель').toBe(true);
  });

  it('схема держит нижнюю границу обоих гистерезисов', () => {
    // §8.10 и D18: гистерезис — МНОЖИТЕЛЬ порога (1.15 и 1.2), поэтому значение ниже 1000 ‰
    // означало бы снятие меры ниже порога её постановки: давление включалось бы и снималось на
    // одной и той же энтропии, то есть каждое поколение. Загрузчик ядра эту границу не держит и
    // держать не должен — `tuningPositive` требует лишь ≥ 1, — значит она вся здесь.
    const validate = makeAjv().compile(tuningSchema);
    for (const key of ['degenerateHysteresisPermille', 'entropyHysteresisPermille']) {
      expect(validate(withValue(['evolution', key], 999)), `${key}: ниже 1000 ‰`).toBe(false);
      expect(validate(withValue(['evolution', key], 1000)), `${key}: ровно 1000 ‰`).toBe(true);
    }
  });

  it('схема держит верхнюю границу долей в промилле', () => {
    // §11.3: возврат при продаже (700 ‰) и штраф за перестановку (150 ‰) — доли ЦЕНЫ башни, а не
    // множители. Возврат 1001 ‰ — это АТФ из воздуха: продал дороже, чем построил, и цикл
    // «построил — продал» стал бы источником дохода. Верхней границы у долей загрузчик ядра не
    // проверяет вовсе — обе разбираются через `tuningInt`.
    const validate = makeAjv().compile(tuningSchema);
    for (const key of ['sellRefundPermille', 'relocateFeePermille']) {
      expect(validate(withValue(['economy', key], 1001)), `${key}: больше 1000 ‰`).toBe(false);
      expect(validate(withValue(['economy', key], 1000)), `${key}: ровно 1000 ‰`).toBe(true);
    }
  });

  it('схема держит порог стромы в границах 0…1000 ‰ (D309)', () => {
    // Порог сравнивается с |path_preference| в промилле (C5: −1…+1 = ±1000): отрицательный открыл бы
    // строму всем молча, больше 1000 ‰ — не открыл бы никому. Границы включительны.
    const validate = makeAjv().compile(tuningSchema);
    const path = ['movement', 'stromaPathPreferencePermille'];
    expect(tuning.movement.stromaPathPreferencePermille).toBe(500);
    expect(validate(withValue(path, -1)), 'меньше нуля').toBe(false);
    expect(validate(withValue(path, 1001)), 'больше 1000 ‰').toBe(false);
    expect(validate(withValue(path, 0)), 'ровно ноль').toBe(true);
    expect(validate(withValue(path, 1000)), 'ровно 1000 ‰').toBe(true);
  });

  it('схема держит порог правила D132 в границах 0…1000 ‰ и серию не короче одной волны (D335)', () => {
    // Порог — доля утечки волны, промилле: отрицательный сделал бы плохой каждую волну, больше
    // 1000 ‰ — ни одну, и ни то ни другое не читается как настройка. Серия в ноль волн означала
    // бы ступень без единой плохой волны, то есть бюджет, понижённый с первого отчёта.
    const validate = makeAjv().compile(tuningSchema);
    const threshold = ['run', 'stepDownLeakPermille'];
    expect(tuning.run.stepDownLeakPermille).toBe(600);
    expect(validate(withValue(threshold, -1)), 'порог меньше нуля').toBe(false);
    expect(validate(withValue(threshold, 1001)), 'порог больше 1000 ‰').toBe(false);
    expect(validate(withValue(threshold, 0)), 'порог ровно ноль').toBe(true);
    expect(validate(withValue(threshold, 1000)), 'порог ровно 1000 ‰').toBe(true);
    expect(validate(withValue(threshold, 600.5)), 'дробный порог').toBe(false);

    const waves = ['run', 'stepDownWaves'];
    expect(tuning.run.stepDownWaves).toBe(2);
    expect(validate(withValue(waves, 0)), 'серия в ноль волн').toBe(false);
    expect(validate(withValue(waves, 1)), 'серия в одну волну').toBe(true);
    expect(validate(withValue(waves, 2.5)), 'дробная серия').toBe(false);
  });

  it('схема держит серию мягкого давления не короче одного поколения (D18)', () => {
    const validate = makeAjv().compile(tuningSchema);
    const path = ['evolution', 'entropyGenerations'];
    expect(tuning.evolution.entropyGenerations).toBe(2);
    expect(validate(withValue(path, 0)), 'ноль поколений').toBe(false);
    expect(validate(withValue(path, 1)), 'одно поколение').toBe(true);
    expect(validate(withValue(path, 1.5)), 'дробное число поколений').toBe(false);
  });

  it('схема держит диапазон числа ниш 3–5', () => {
    // §8.18: `nicheCount` 4, диапазон 3–5. Ниш вне диапазона — набор долей, которого в файле нет
    // (проверку связи с ним держат загрузчик ядра и проверка ниже), и k-means на двух кластерах.
    const validate = makeAjv().compile(tuningSchema);
    for (const id of Object.keys(tuning.difficulty).sort()) {
      expect(validate(withValue(['difficulty', id, 'niches'], 2)), `${id}: ниш меньше трёх`).toBe(false);
      expect(validate(withValue(['difficulty', id, 'niches'], 6)), `${id}: ниш больше пяти`).toBe(false);
    }
  });

  it('доли ниш дают сто процентов и длину по числу ниш', () => {
    // §8.11 — таблица долей по рангу ниши; D201 — объект по числу ниш и ПРОЦЕНТЫ, потому что
    // §8.17 делит на 100. Сумму элементов массива JSON Schema draft-07 не считает, поэтому
    // проверка живёт здесь и в загрузчике ядра.
    const shares = tuning.evolution.nicheShares;
    expect(Object.keys(shares).sort()).toEqual(['3', '4', '5']);
    expect(shares['3']).toEqual([45, 33, 22]);
    expect(shares['4']).toEqual([40, 25, 20, 15]);
    expect(shares['5']).toEqual([35, 25, 18, 12, 10]);
    for (const key of Object.keys(shares).sort()) {
      const set = shares[key];
      expect(set, `nicheShares[${key}]: длина по числу ниш`).toHaveLength(Number(key));
      let sum = 0;
      for (const share of set) sum += share;
      expect(sum, `nicheShares[${key}]: сумма долей`).toBe(100);
    }
    // Связь с числом ниш сложности: у каждой сложности есть свой набор долей (D201, D213).
    for (const id of Object.keys(tuning.difficulty).sort()) {
      const niches = tuning.difficulty[id].niches;
      expect(shares[String(niches)], `difficulty.${id}.niches = ${niches} без набора долей`).toBeDefined();
    }
  });

  it('ветки, ключуемые биомом, несут полные идентификаторы biome:*', () => {
    // D201 и D37: ключ ветки — это `BiomeData.id`, а он с префиксом пространства. Ключ без
    // префикса дал бы `lifetimeNormTicks[biome.id] === undefined`, то есть NaN в знаменателе
    // `lifetime_n` — молча, потому что `noUncheckedIndexedAccess` выключен.
    const norms = tuning.fitnessWeights.lifetimeNormTicks;
    for (const key of Object.keys(norms).sort()) {
      expect(key, `lifetimeNormTicks: ключ «${key}»`).toMatch(/^biome:[a-z][a-z0-9_]*$/);
    }
  });

  it('каждый биом data/biomes.json имеет свой набор параметров', () => {
    // Связь между двумя файлами данных: ни одна JSON-схема её не видит, потому что валидирует
    // один файл. Пропущенный биом — это NaN в приспособленности на нём и только на нём.
    for (const id of sortedKeys(biomes as unknown as Record<string, unknown>)) {
      expect(tuning.fitnessWeights.lifetimeNormTicks[id], `биом ${id} без lifetimeNormTicks`).toBeGreaterThan(0);
    }
  });

  it('потолок длительности волны живёт только в biomes.json', () => {
    // D201: «Потолок длительности волны — только `biomes[id].waveCapTicks`». Копия в `timers`
    // валидировалась бы и входила в `contentHash`, но не читалась бы ни одной строкой: правка
    // потолка через неё не меняла бы ничего, а калибровка дня 8 объясняла бы расхождение чем
    // угодно. C14 и §18.5 держат в `timers` ровно две ручки.
    expect(Object.keys(tuning.timers).sort()).toEqual(['buildBossTicks', 'buildTicks']);
    for (const id of sortedKeys(biomes as unknown as Record<string, unknown>)) {
      expect((biomes as unknown as Record<string, { waveCapTicks: number }>)[id].waveCapTicks).toBeGreaterThan(0);
    }
  });

  it('знаменатели ручек положительны', () => {
    // Каждое из этих чисел стоит знаменателем в целочисленном ядре: ноль даёт деление на ноль
    // посреди волны, отрицательное — перевёрнутый смысл ручки (D201, «знаменатели положительны»).
    expect(tuning.economy.killDivisor).toBeGreaterThan(0); // доход за убийство, §11.2
    expect(tuning.run.leakDamageDivisor).toBeGreaterThan(0); // урон ядру при утечке, D199
    expect(tuning.evolution.seedsPerGenome).toBeGreaterThan(0); // усреднение по сидам, D206
    expect(tuning.evolution.evalBudgetMin).toBeGreaterThan(0); // минимум бюджета оценки, D30
    expect(tuning.evolution.kmeansIterations).toBeGreaterThan(0); // итераций k-means, §8.9
    expect(tuning.evolution.ceilingMaxPermille).toBeGreaterThan(0); // максимум потолка адаптации, §8.15
    expect(tuning.evolution.spawnInterval.min).toBeGreaterThan(0); // clamp(600 / групп, 10, 100), §8.11, D332
    expect(tuning.evolution.spawnInterval.max).toBeGreaterThanOrEqual(tuning.evolution.spawnInterval.min);
    expect(tuning.evolution.spawnInterval.total).toBeGreaterThan(0);
    for (const id of Object.keys(tuning.fitnessWeights.lifetimeNormTicks).sort()) {
      expect(tuning.fitnessWeights.lifetimeNormTicks[id], `lifetimeNormTicks[${id}]`).toBeGreaterThan(0);
    }
  });

  it('несёт числа §8.18, которых схема §24.3 не знала (дефект Y04)', () => {
    // Штрафы «застрял» и «выжившие на потолке» (3000 / 3000), итерации k-means (8), интервал
    // спавна (10 / 100 / 600 тиков, D332) и максимум потолка адаптации (6000 ‰) — таблица §8.18. Без них
    // день 3 писал бы литералы в ядре против §18.5.
    expect(tuning.fitnessWeights.stuckPenalty).toBe(3000);
    expect(tuning.fitnessWeights.capPenalty).toBe(3000);
    expect(tuning.evolution.kmeansIterations).toBe(8);
    expect(tuning.evolution.spawnInterval).toEqual({ min: 10, max: 100, total: 600 });
    expect(tuning.evolution.ceilingMaxPermille).toBe(6000);
    // D201: множитель очков — объект по сложностям (§12.5), а не скаляр.
    expect(tuning.run.scoreMultPermille).toEqual({ carrier: 800, outbreak: 1000, pandemic: 1300 });
    // D201: бюджет среза главного потока — 4 мс, дедлайн — 5 с; пороги ступеней деградации живут
    // отдельным ключом `evolution.degradeMs` и с бюджетом среза не путаются.
    expect(tuning.worker.stepBudgetMs).toBe(4);
    expect(tuning.worker.deadlineMs).toBe(5000);
    // D201: параметры детектора вырождения (§8.10) получают места с явно названными единицами —
    // все три, а не два из трёх. Гистерезис 1.2 снимает тревогу при `H_pheno ≥ 1800 ‰`.
    expect(tuning.evolution.phenoEntropyThreshold).toBe(1500);
    expect(tuning.evolution.degenerateK).toBe(4);
    expect(tuning.evolution.degenerateArmGen).toBe(6);
    expect(tuning.evolution.degenerateHysteresisPermille).toBe(1200);
  });

  it('держит суммы, названные документами: веса 10000 и доли 100', () => {
    // §8.18: «веса `core / progress / lifetime / absorbed` | 4500 / 2500 / 1500 / 1500 | Σ = 10000».
    // Инвариант парный к «Σ долей ниш = 100» и такой же немой при нарушении: сумма 9900 не роняет
    // ни одного деления, она просто занижает всю приспособленность на процент — и калибровка дня 8
    // объясняет это чем угодно. Штрафы в сумму не входят: у них своя строка таблицы.
    const w = tuning.fitnessWeights;
    expect(w.coreDamage + w.progress + w.lifetime + w.absorbed).toBe(10000);
    for (const key of Object.keys(tuning.evolution.nicheShares).sort()) {
      let sum = 0;
      for (const share of tuning.evolution.nicheShares[key]) sum += share;
      expect(sum, `nicheShares[${key}]`).toBe(100);
    }
  });

  it('стартовый файл несёт ровно числа документов, ключ в ключ', () => {
    // Замок на значения целиком, а не на два десятка из шести десятков: без него правка любой
    // неназванной ручки — 256 прогонов вместо 64, ×2 к бюджету оценки, сдвиг единицы порога —
    // проходит все три ворот молча. Числа двигает только T-0.8.7, и двигает вместе с этим
    // эталоном; источник каждой ветки назван в комментарии.
    expect(tuningJson).toEqual({
      version: 1,
      // §11.1 D9 (капитал 300), §11.2 D12 (доход 40 + 8w, убийства ÷8, бонус 15 + 2w),
      // §11.3 D1/D59 (продажа 70 %) и D2 (перестановка 15 %).
      economy: {
        startAtp: 300,
        incomeBase: 40,
        incomeSlope: 8,
        killDivisor: 8,
        noLeakBase: 15,
        noLeakSlope: 2,
        sellRefundPermille: 700,
        relocateFeePermille: 150,
      },
      // §11.4 D11: `B(w) = 100 + 25w + 2w²`; `B_eff = 1.5·B(w)` на босс-волнах 5/10/15/20.
      biomass: { b0: 100, a: 25, b: 2, bossMultPermille: 1500, bossWaves: [5, 10, 15, 20] },
      // §8.18 целиком: мю/лямбда 16/48, популяция 64, сиды 4, пороги и гистерезисы §8.10 (D18),
      // потолок адаптации §8.15 (D17), доли ниш §8.11, ступени деградации §8.12 (D201), потолок
      // межгруппового интервала 100 (D332).
      evolution: {
        population: 64,
        mu: 16,
        lambda: 48,
        runsPerGeneration: 256,
        seedsPerGenome: 4,
        entropyThresholdRel: 600,
        entropyHysteresisPermille: 1150,
        // §8.10, D18: мягкие меры включаются при H ниже порога два поколения подряд.
        entropyGenerations: 2,
        degenerateK: 4,
        ceilingA: 1000,
        ceilingB: 150,
        ceilingMaxPermille: 6000,
        kmeansIterations: 8,
        spawnInterval: { min: 10, max: 100, total: 600 },
        nicheShares: { 3: [45, 33, 22], 4: [40, 25, 20, 15], 5: [35, 25, 18, 12, 10] },
        phenoEntropyThreshold: 1500,
        degenerateArmGen: 6,
        degenerateHysteresisPermille: 1200,
        degradeMs: { full: 2500, half: 3000, lambda: 4000 },
        immigrants: 4,
        evalBudgetMin: 60,
      },
      // §12.3: таблица профилей сложности; фаза 0 идёт на `outbreak` (D213). Амплитуды 285 / 420 / 500 (D337;
      // по D334 были 285 / 280 / 300) и множитель `pandemic` 1100 — стартовые строки D334 (были 150 / 250 / 350 и 1200).
      difficulty: {
        carrier: {
          biomassMultPermille: 850,
          mutationGenes: 1,
          mutationAmplitudePermille: 285,
          niches: 3,
          leakTargetPermille: 100,
        },
        outbreak: {
          biomassMultPermille: 1000,
          mutationGenes: 2,
          mutationAmplitudePermille: 420,
          niches: 4,
          leakTargetPermille: 250,
        },
        pandemic: {
          biomassMultPermille: 1100,
          mutationGenes: 3,
          mutationAmplitudePermille: 500,
          niches: 5,
          leakTargetPermille: 450,
        },
      },
      // D195 (667 HP и 15 волн в прототипе), D198 (восстановление), D199 (делитель утечки),
      // §12.5 и D201 (множитель очков — объект по сложностям).
      run: {
        waves: 15,
        coreHp: 667,
        coreHpRestore: true,
        leakDamageDivisor: 1,
        // D132 в редакции D335: плохая волна — утечка выше 60 %, ступень после двух подряд.
        stepDownLeakPermille: 600,
        stepDownWaves: 2,
        scoreMultPermille: { carrier: 800, outbreak: 1000, pandemic: 1300 },
      },
      // D23: 60 с и 75 с перед боссом, 20 тиков в секунду (§17.2).
      timers: { buildTicks: 1200, buildBossTicks: 1500 },
      // §8.5 и §8.18: веса 4500/2500/1500/1500 при Σ = 10000, штрафы 3000/3000,
      // `T_norm = waveCapTicks / 2` по каждому биому `biomes.json`.
      fitnessWeights: {
        coreDamage: 4500,
        progress: 2500,
        lifetime: 1500,
        absorbed: 1500,
        stuckPenalty: 3000,
        capPenalty: 3000,
        lifetimeNormTicks: { 'biome:bloodstream': 1200, 'biome:lymph_node': 1800, 'biome:mucosa': 1200 },
      },
      // C2 и §8.12: дедлайн 5 с от входа в `report`, срез главного потока 4 мс (D201).
      worker: { deadlineMs: 5000, stepBudgetMs: 4 },
      // D309: строму проходит класс с |path_preference| ≥ 0,5 (или `tower_fear` > 0).
      movement: { stromaPathPreferencePermille: 500 },
    });
  });
});

// ── Палитра направления (T-0.5.2) ────────────────────────────────────────────────────────────

describe('palette.json', () => {
  /**
   * Глубокая копия палитры: пробы портят её намеренно, оригинал остаётся целым.
   *
   * Схема — деливерабл дня 5, и на T-0.11.1 она останется единственной защитой второго файла
   * `palette-bauhaus.json`: `loadPalette` того файла не грузит ни один тест дня 5, поэтому мусорный
   * HEX уехал бы в Pixi значением `NaN`, то есть чёрным цветом, без единого сообщения.
   */
  function clonePalette(): Record<string, unknown> {
    return JSON.parse(JSON.stringify(paletteJson)) as Record<string, unknown>;
  }

  /** Копия без ключа верхнего уровня. */
  function without(key: string): Record<string, unknown> {
    const copy = clonePalette();
    delete copy[key];
    return copy;
  }

  /** Копия без ключа внутри `derived`. */
  function withoutDerived(key: string): Record<string, unknown> {
    const copy = clonePalette();
    delete (copy.derived as Record<string, unknown>)[key];
    return copy;
  }

  /** Копия с подставленным значением роли верхнего уровня. */
  function withRole(key: string, value: unknown): Record<string, unknown> {
    const copy = clonePalette();
    copy[key] = value;
    return copy;
  }

  /** Копия с подставленным значением производного тона. */
  function withDerived(key: string, value: unknown): Record<string, unknown> {
    const copy = clonePalette();
    (copy.derived as Record<string, unknown>)[key] = value;
    return copy;
  }

  it('схема требует каждую роль D139 и объект производных тонов', () => {
    // Наблюдаемое поведение «роль удалена из palette.json → критерий карточки красный» держит
    // рукописный список `PALETTE_ROLES` выше, а не схема: без этих проб схема может сгнить молча —
    // потерять `required` целиком — и двенадцатая роль сверх D139 уедет в файл дня 11 без единого
    // сообщения.
    const validate = makeAjv().compile(paletteSchema);

    // Контрольное утверждение: без него все пробы ниже зелены и на схеме, отвергающей файл целиком.
    expect(validate(palette), 'нетронутая палитра проходит свою схему').toBe(true);

    // Тип файла целиком: `required` и `additionalProperties` в JSON Schema применяются только к
    // объектам, поэтому схема, потерявшая `"type": "object"` в корне, пропускает и строку, и число,
    // и массив — а все пробы с ключами при этом остаются зелёными.
    for (const bad of ['#F7F4EE', 42, null, [], true]) {
      expect(validate(bad), `схема принимает ${JSON.stringify(bad)} вместо объекта палитры`).toBe(false);
    }

    for (const role of PALETTE_ROLES) {
      expect(validate(without(role)), `схема принимает палитру без роли «${role}» (D139)`).toBe(false);
    }
    // Производные тоны — отдельный объект, и он обязателен: тон стенки есть у всех пяти направлений
    // (ART §2.1), и им же красятся барьеры.
    expect(validate(without('derived')), 'схема принимает палитру без derived').toBe(false);
    expect(validate(withoutDerived('wall')), 'схема принимает derived без тона стенки').toBe(false);
    // А `panel` необязателен: у `infographic` его нет вовсе, у microscope и pixel-lab он есть.
    expect(validate(withDerived('panel', '#123ABC')), 'подложка панели — необязательный тон').toBe(true);
  });

  it('схема отвергает незнакомый ключ и в палитре, и в производных тонах', () => {
    // H27 просил добавить роли `interferon`, `marker` и объект `fonts`, но закрывшее его решение
    // D139 их не включило: перечень ролей фиксирован, и лишний ключ — это опечатка или самоволие,
    // а не расширение. `additionalProperties: false` обязан стоять на обоих уровнях, а не на одном.
    const validate = makeAjv().compile(paletteSchema);

    expect(validate(withRole('interferon', '#1AA7A0')), 'схема принимает двенадцатую роль сверх D139').toBe(false);
    expect(validate(withRole('fonts', { ui: 'Inter' })), 'схема принимает объект сверх ролей').toBe(false);
    expect(validate(withDerived('shadow', '#0A0A0A')), 'схема принимает лишний производный тон').toBe(false);
  });

  it('схема держит форму HEX: решётка, шесть цифр, верхний регистр', () => {
    // Образец `^#[0-9A-F]{6}$` — единственное, что стоит между файлом и `parseInt`, а `NaN` в Pixi
    // рисуется чёрным без сообщения. Регистр закреплён потому, что все HEX документов и мокапов
    // записаны прописными: нижний в файле — разночтение, а не вкус (тот же образец у `loadPalette`).
    const validate = makeAjv().compile(paletteSchema);

    const bad: { value: unknown; why: string }[] = [
      { value: 'teal', why: 'имя цвета вместо HEX' },
      { value: '#159a8e', why: 'нижний регистр' },
      { value: '#FFF', why: 'три цифры вместо шести' },
      { value: '#1234567', why: 'семь цифр' },
      { value: '159A8E', why: 'без решётки' },
      { value: 0x159a8e, why: 'число вместо строки' },
      { value: null, why: 'null вместо строки' },
    ];
    for (const one of bad) {
      expect(validate(withRole('accent', one.value)), `accent: ${one.why}`).toBe(false);
      expect(validate(withDerived('wall', one.value)), `derived.wall: ${one.why}`).toBe(false);
      // Третьим адресом — необязательная подложка панели. «Схема его принимает» формы значения не
      // держит вовсе, а второй линии обороны у поля нет ни одной: у `infographic` `panel` не
      // заведён, поэтому ветку `loadPalette` он не проходит, и мусор уехал бы в Pixi значением
      // `NaN`, то есть чёрным цветом, — ровно в те файлы T-0.11.1, где `panel` и есть.
      expect(validate(withDerived('panel', one.value)), `derived.panel: ${one.why}`).toBe(false);
    }

    // Обратная сторона: законный HEX верхнего регистра схема принимает — иначе все пробы выше
    // прошли бы и на схеме, отвергающей поле при любом значении.
    expect(validate(withRole('accent', '#0A1B2C')), 'законный HEX').toBe(true);
    expect(validate(withDerived('wall', '#0A1B2C')), 'законный HEX производного тона').toBe(true);
    expect(validate(withDerived('panel', '#0A1B2C')), 'законный HEX подложки панели').toBe(true);
  });
});
