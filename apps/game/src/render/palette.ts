/**
 * Палитра направления `infographic`: `palette.json` → числа `0xRRGGBB` (D139, ART §2.1).
 *
 * Файл живёт в `packages/content`, а загрузчик — здесь, а не в `ContentIndex`: `contentHash`
 * считается по всему `RawContentFiles` (D159), и цвет, попавший в этот список, сдвинул бы хэш
 * контента и обесценил реплеи, ничего не изменив в симуляции. Чисел цвета в ядре нет вовсе
 * (§17.1, §18.5), поэтому палитра приезжает в представление своей дорогой.
 *
 * Ролей ровно одиннадцать — семь свотчей направления плюс четыре цвета типов урона (D139).
 * Сверх ролей палитра несёт два необязательных объекта (D282): `interface` — тона интерфейса вне ролей,
 * одинаковые у всех направлений, и `living` — тона живого поля «Препарата» (D281): ткань, кровь, орган,
 * микроб, клетки союзников. Поле `infographic` их не читает.
 * Производных тонов два, и ролями они не являются (ART §2.1): стенка лежит в файле объектом
 * `derived`, а тёмный контур врага `enemyDark`, который зовёт `drawStatic` (ART §4.3), — это тон
 * роли «UI / текст», и двенадцатого поля в файле под него не заводится.
 */

/**
 * Палитра в форме, которую понимает Pixi: `0xRRGGBB`, а не строка.
 *
 * Имена полей — контракт на весь проект: `enemy`, `enemyDark`, `kinetic`, `oxidative` и
 * `enzymatic` зовёт псевдокод `drawStatic` (ART §4.3), и T-0.11.1 переименовывать их не станет.
 */
export interface Palette {
  /** Фон: канвас, экраны. */
  bg: number;
  /** Ткань: `tissue` полным тоном, `buildable` — тот же тон бледнее (ART §2.1). */
  tissue: number;
  /** Союзник: контур башен, сосуды-входы. */
  ally: number;
  /** Враг: тело патогена (D250). */
  enemy: number;
  /** Опасность: HP ядра, утечка. */
  danger: number;
  /** UI / текст: текст и контуры 1,5–2 px. */
  ui: number;
  /** Акцент: выбор, «Готов», кнопки карт. */
  accent: number;
  /** Тип урона `kinetic`: сектор `resist_kinetic` и эффект кинетического урона. */
  kinetic: number;
  /** Тип урона `oxidative`: сектор `resist_oxidative` и эффект огня — янтарный, а не тон врага (D250). */
  oxidative: number;
  /** Тип урона `enzymatic`: сектор `resist_enzymatic` и эффект кислоты. */
  enzymatic: number;
  /** Тип урона `signal`: поле замедления, `toxin`. */
  signal: number;
  /** Производный тон стенки — `derived.wall` файла; им же красятся барьеры (ART §1, §2.1). */
  wall: number;
  /** Производный тёмный контур врага: тон роли «UI / текст», а не поле файла (ART §2.1, §4.3). */
  enemyDark: number;
  /**
   * Производная подложка панели — `derived.panel` файла. У `infographic` её нет и не нужно: панель
   * стоит на роли «Фон» (ART §2.1), поэтому поле необязательное, а не подставленное молча.
   */
  panel?: number;
  /**
   * Тона интерфейса вне ролей (D282): приглушённый текст, фокус, полоса и состояния ядра, слои
   * «Кратчайшие пути» и «Где строить». Одинаковы у всех направлений — интерфейс один на любое поле.
   * Необязательны, потому что палитру без них собирает только тест загрузчика.
   */
  iface?: InterfaceTones;
  /** Тона живого поля «Препарата» (D281, D282); у `infographic` их нет, и поле рисуется плитками. */
  living?: LivingTones;
}

/** Имена тонов интерфейса — список полей объекта `interface` схемы палитры (D282). */
export const INTERFACE_TONES = [
  'muted',
  'warn',
  'focus',
  'surface',
  'disabledBg',
  'disabledText',
  'openBg',
  'hoverBg',
  'ink',
  'coreBar',
  'coreLoss',
  'stateHealthy',
  'stateDamaged',
  'stateCritical',
  'towerTag',
  'routeMain',
  'routeSide',
  'routeCell',
  'buildOk',
  'buildOkEdge',
  'buildBlock',
  'buildBlockEdge',
  'pathHatch',
  'gridLine',
] as const;

/** Тона интерфейса числами `0xRRGGBB`. */
export type InterfaceTones = Record<(typeof INTERFACE_TONES)[number], number>;

/**
 * Группы тонов живого поля — объект `living` схемы палитры (D282). Порядок групп и имён — порядок
 * схемы; список один на проверку и на сборку, как `ROLES`.
 */
const LIVING_GROUPS = {
  field: [
    'lumen',
    'plasma2',
    'stroma',
    'stroma2',
    'fiber',
    'wall',
    'wall2',
    'membrane',
    'nucleus',
    'chromatin',
    'endoNucleus',
    'edge',
    'shade',
  ],
  microbe: ['body', 'membrane', 'nucleoid', 'granule', 'flag', 'capsule', 'dead', 'ribShadow', 'bumpEdge'],
  cell: ['fill', 'edge', 'nucleus', 'granule', 'vacuole', 'protein', 'plinth'],
  organ: ['base', 'rim', 'lobule', 'damage', 'follicle', 'inflamed', 'necrosis', 'critical'],
  blood: ['rbcFill', 'rbcCenter', 'rbcEdge', 'plateletFill', 'plateletEdge'],
  effect: ['ash', 'breach', 'breachDark', 'dropletEdge'],
} as const;

type LivingGroups = typeof LIVING_GROUPS;

/** Тона живого поля числами `0xRRGGBB`: группы схемы и цвет метки. */
export type LivingTones = { [G in keyof LivingGroups]: Record<LivingGroups[G][number], number> } & { marker: number };

/**
 * Одиннадцать ролей D139 в порядке таблицы ART §2.1: семь свотчей направления, затем четыре цвета
 * типов урона. Список один на проверку и на сборку — две копии разъехались бы молча, и роль,
 * выпавшая из проверки, приехала бы в Pixi значением `NaN`, то есть чёрным цветом.
 */
const ROLES = [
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
] as const;

/** Имя роли палитры — одно из одиннадцати D139. */
type Role = (typeof ROLES)[number];

/**
 * Форма HEX: решётка и шесть цифр в верхнем регистре — тот же `pattern`, что у
 * `palette.schema.json`. Регистр закреплён потому, что все HEX документов и мокапов записаны
 * прописными, и второй регистр в файле — это разночтение, а не вкус.
 */
const HEX = /^#[0-9A-F]{6}$/;

/**
 * Прочитать один HEX и превратить его в число.
 *
 * Отказ громкий и с именем поля: `parseInt` от мусора возвращает `NaN`, а `NaN` в Pixi — чёрная
 * заливка без единого сообщения в консоли. Тот же принцип, что у загрузчиков ядра (P2): испорченный
 * контент роняет загрузку, а не рисует половину поля.
 *
 * @param source объект палитры или его `derived`
 * @param key имя поля
 * @param where подпись места для сообщения об ошибке
 */
function hex(source: Record<string, unknown>, key: string, where: string): number {
  const value = source[key];
  if (typeof value !== 'string' || !HEX.test(value)) {
    throw new Error(`palette: ${where}${key} — не HEX вида #RRGGBB в верхнем регистре (получено ${String(value)})`);
  }
  return parseInt(value.slice(1), 16);
}

/**
 * Разобрать `palette.json` в `Palette`.
 *
 * Чистая функция от уже прочитанного JSON: файл читает вызывающая сторона (`main.ts` через `fetch`,
 * тест — импортом), ровно как `loadContent` в ядре. Выбор файла по слагу — не её дело: T-0.11.1
 * добавит его отдельной функцией `selectPalette`, а эта сигнатура не меняется.
 *
 * Имена файлов палитр несимметричны, и это записано здесь, чтобы T-0.11.1 не переоткрывала вопрос:
 * имя `palette.json` канонизировано D139 и не переименовывается, поэтому у `selectPalette` останется
 * особый случай — `infographic` → `palette.json`, прочие слаги → `palette-<slug>.json`.
 *
 * @param json разобранный JSON палитры
 * @throws если нет роли D139, нет `derived.wall` или значение не HEX
 */
export function loadPalette(json: unknown): Palette {
  if (typeof json !== 'object' || json === null) {
    throw new Error('palette: ожидался объект палитры');
  }
  const raw = json as Record<string, unknown>;

  const derived = raw.derived;
  if (typeof derived !== 'object' || derived === null) {
    throw new Error('palette: нет объекта derived с производными тонами');
  }

  const roles = {} as Record<Role, number>;
  for (const role of ROLES) {
    roles[role] = hex(raw, role, '');
  }

  const pal: Palette = {
    ...roles,
    // Тон стенки — единственный обязательный производный: он есть у всех пяти направлений (ART §2.1).
    wall: hex(derived as Record<string, unknown>, 'wall', 'derived.'),
    // Двенадцатого поля в файле нет: тёмный контур врага — это тон роли «UI / текст» (ART §2.1).
    enemyDark: roles.ui,
  };

  if ((derived as Record<string, unknown>).panel !== undefined) {
    pal.panel = hex(derived as Record<string, unknown>, 'panel', 'derived.');
  }
  if (raw.interface !== undefined) pal.iface = tones(raw.interface, INTERFACE_TONES, 'interface.') as InterfaceTones;
  if (raw.living !== undefined) pal.living = living(raw.living);
  return pal;
}

/**
 * Прочитать группу тонов: каждый — HEX, лишних и потерянных нет. Отказ громкий и с именем поля, по
 * той же причине, что у ролей: `NaN` в Pixi — чёрная заливка без единого сообщения.
 *
 * @param source объект группы из файла
 * @param names имена тонов группы
 * @param where подпись места для сообщения об ошибке
 */
function tones(source: unknown, names: readonly string[], where: string): Record<string, number> {
  if (typeof source !== 'object' || source === null) throw new Error(`palette: ${where} — ожидался объект`);
  const src = source as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const name of names) out[name] = hex(src, name, where);
  const extra = Object.keys(src).filter((k) => !names.includes(k));
  if (extra.length > 0) throw new Error(`palette: ${where} — лишние тона ${extra.join(', ')}`);
  return out;
}

/**
 * Прочитать объект `living` (D282): шесть групп и цвет метки.
 *
 * @param source объект из файла
 */
function living(source: unknown): LivingTones {
  if (typeof source !== 'object' || source === null) throw new Error('palette: living — ожидался объект');
  const src = source as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const group of Object.keys(LIVING_GROUPS) as (keyof LivingGroups)[]) {
    out[group] = tones(src[group], LIVING_GROUPS[group], `living.${group}.`);
  }
  out.marker = hex(src, 'marker', 'living.');
  return out as LivingTones;
}
