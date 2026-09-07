import tsParser from '@typescript-eslint/parser';

/**
 * Плоский конфиг ESLint (T-0.1.2). GDD §17.1 называет файл `.eslintrc`; плоский `eslint.config.js`
 * вместо него — строка «ESLint и формат его конфига» таблицы «Умолчания по инструментам».
 *
 * Здесь живёт режим детерминизма ядра из GDD §17.2: каждая запрещённая функция — это расхождение
 * хэша между V8 и JSC, то есть провал сверки Node ↔ WebKit (T-0.1.8) и всех реплеев. Ловить это
 * ревью нельзя, поэтому запреты стоят правилами.
 *
 * Состав трёх списков взят из строки «Правило ядра в ESLint» таблицы «Умолчания по инструментам»
 * дословно и не расширяется по вкусу: список — часть контракта, а не гигиена.
 */

/** Файлы, на которые действует режим детерминизма ядра. */
const CORE_FILES = [
  // §17.2 и контракт T-0.1.2: блок покрывает и `test/**` — запрещённая функция в тесте ядра ломает
  // паритет так же, как в исходнике, поэтому эталонные значения в тестах выписываются числами.
  'packages/core/**/*.ts',
  // Файл-фикстура T-0.1.2: линтуется теми же правилами, но только скриптом `lint:rules` (см. ignores).
  'tools/lint-fixtures/**/*.ts',
];

/**
 * Запрещённые свойства. Разрешёнными остаются `Math.trunc` (единственное деление, §17.2),
 * `Math.imul` (умножение в хэшах), `Math.min`/`Math.max`/`Math.abs`/`Math.floor` — они целочисленны
 * и одинаковы во всех движках.
 */
const RESTRICTED_PROPERTIES = [
  {
    object: 'Math',
    property: 'sin',
    message: 'В ядре нет тригонометрии: направления заданы таблицей из восьми векторов (§17.2).',
  },
  {
    object: 'Math',
    property: 'cos',
    message: 'В ядре нет тригонометрии: направления заданы таблицей из восьми векторов (§17.2).',
  },
  {
    object: 'Math',
    property: 'tan',
    message: 'В ядре нет тригонометрии: направления заданы таблицей из восьми векторов (§17.2).',
  },
  {
    object: 'Math',
    property: 'exp',
    message: 'Трансцендентная функция расходится между движками: замена — таблица (§17.2).',
  },
  {
    object: 'Math',
    property: 'pow',
    message: 'Степень size^-0.35 — таблица из 14 значений в промилле, а не Math.pow (§17.2, C13).',
  },
  {
    object: 'Math',
    property: 'sqrt',
    message: 'Корень — целочисленный isqrt Ньютоном; расстояния сравниваются квадратами (§17.2).',
  },
  { object: 'Math', property: 'log', message: 'log2 для энтропии — таблица из 64 значений, а не Math.log (§17.2).' },
  { object: 'Math', property: 'random', message: 'Случайность в ядре — только именованные потоки sfc32 (§17.3).' },
  // Ближайшие эквиваленты запрещённых выше. Перечень §17.2 называет семейство, а не десять имён:
  // `Math.log` под запретом, а `Math.log2` — ровно та функция, взамен которой §17.2 требует таблицу.
  // Все они трансцендентны и расходятся в последнем бите между V8 и JSC (D157 — тот же класс риска).
  ...['log2', 'log10', 'log1p', 'expm1', 'cbrt', 'hypot', 'fround'].map((property) => ({
    object: 'Math',
    property,
    message: `Math.${property} трансцендентна и расходится между движками: замена — таблица в промилле (§17.2).`,
  })),
  ...['asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh'].map((property) => ({
    object: 'Math',
    property,
    message: 'В ядре нет тригонометрии: направления заданы таблицей из восьми векторов (§17.2).',
  })),
  {
    object: 'Math',
    property: 'round',
    message: 'D81: округление в ядре — единственная функция roundHalfUp. Math.round трактует половину иначе.',
  },
  {
    object: 'Date',
    property: 'now',
    message: 'Времени в ядре нет: тик считает симуляция, снаружи время меряет вызывающая сторона (§17.2, §8.12).',
  },
  {
    object: 'performance',
    property: 'now',
    message: 'performance в ядре запрещён: msPerRun меряет обёртка Worker или sim-cli (§17.2, §8.12).',
  },
];

/** Запрещённые глобальные имена: время и DOM. Ядро исполняется в браузере, в Worker и в Node (§17.1). */
const RESTRICTED_GLOBALS = [
  { name: 'Date', message: 'Date в ядре запрещён целиком (§17.2). В слое представления он разрешён (§17.3).' },
  {
    name: 'performance',
    message: 'performance в ядре запрещён целиком: время меряет вызывающая сторона (§17.2, §8.12).',
  },
  { name: 'window', message: 'Ядро не знает DOM: один и тот же код идёт в браузер, в Worker и в Node (§17.1).' },
  { name: 'document', message: 'Ядро не знает DOM: один и тот же код идёт в браузер, в Worker и в Node (§17.1).' },
  { name: 'navigator', message: 'Ядро не знает DOM: один и тот же код идёт в браузер, в Worker и в Node (§17.1).' },
];

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      // Фикстура исключена из основного `lint` (контракт T-0.1.2): её ошибки — ожидаемый результат,
      // а не поломка. Скрипт `lint:rules` снимает исключение флагом `--no-ignore`.
      'tools/lint-fixtures/**',
      // `docs/` — документация, а не код воркспейса: два скрипта конвейера документов там написаны
      // не как ES-модули (верхнеуровневый `return`) и правке не подлежат. Решение записано в отчёте.
      'docs/**',
    ],
  },
  {
    files: ['**/*.ts'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
    },
  },
  {
    files: CORE_FILES,
    // §17.2: «без eslint-disable». Конфиг не читает инлайновые комментарии вовсе, поэтому отключить
    // правило из файла ядра нельзя — ни строкой, ни блоком.
    linterOptions: { noInlineConfig: true },
    rules: {
      'no-restricted-properties': ['error', ...RESTRICTED_PROPERTIES],
      'no-restricted-globals': ['error', ...RESTRICTED_GLOBALS],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'pixi.js', message: 'Рендер живёт в apps/game: ядро не импортирует Pixi (§17.1).' },
            { name: 'howler', message: 'Звук живёт в apps/game: ядро не импортирует howler (§17.1).' },
          ],
          patterns: [
            {
              group: ['node:*'],
              message: 'Ядро не импортирует Node API: тот же код исполняется в браузере и в Worker (§17.1).',
            },
            {
              // Голое имя встроенного модуля работает в Node и падает в браузере, а шаблон `node:*`
              // его не ловит: в ядре запрещены обе формы записи.
              group: [
                'assert',
                'buffer',
                'child_process',
                'crypto',
                'events',
                'fs',
                'fs/promises',
                'http',
                'https',
                'os',
                'path',
                'perf_hooks',
                'process',
                'stream',
                'timers',
                'url',
                'util',
                'worker_threads',
                'zlib',
              ],
              message: 'Ядро не импортирует Node API ни с префиксом node:, ни без него (§17.1).',
            },
          ],
        },
      ],
      // Формы, которых перечислительные правила не видят вовсе. Оператор `**` — это буквально
      // формула size^-0.35 из §7.6, то есть тот же Math.pow с тем же расхождением между движками;
      // динамический `import()` и `require()` обходят no-restricted-imports, который читает только
      // статические формы.
      'no-restricted-syntax': [
        'error',
        {
          selector: "BinaryExpression[operator='**']",
          message: 'Оператор ** в ядре запрещён: при дробной степени это Math.pow. Замена — таблица (§17.2, §7.6).',
        },
        {
          selector: "AssignmentExpression[operator='**=']",
          message: 'Оператор **= в ядре запрещён: при дробной степени это Math.pow. Замена — таблица (§17.2, §7.6).',
        },
        {
          selector: 'ImportExpression',
          message: 'Динамический import() в ядре запрещён: запреты §17.1 читаются только на статических импортах.',
        },
        {
          selector: "CallExpression[callee.name='require']",
          message: 'require() в ядре запрещён: пакеты воркспейса — ESM, а Node API ядру недоступен (§17.1).',
        },
      ],
    },
  },
];
