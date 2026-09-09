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
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import biomeSchema from '@antigen/content/schema/biome.schema.json';
import geneSchema from '@antigen/content/schema/gene.schema.json';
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
 * В фазе 0 здесь один раздел — `run` (D179), остальные семь заводит T-0.3.1.
 */
const tuning = tuningJson as unknown as {
  version: number;
  run: { coreHp: number; coreHpRestore: boolean; leakDamageDivisor: number };
};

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
