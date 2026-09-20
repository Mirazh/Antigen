/**
 * T-0.5.7 · правило линтера §14.6 в редакции D249 проверяется тем же способом, что правило ядра:
 * файлом, на котором оно обязано упасть.
 *
 * Приём дня 1 взят не буквально, и это важно. T-0.1.2 гоняет фикстуру ядра скриптом `lint:rules`,
 * который по контракту обязан ВЕРНУТЬ НЕНОЛЬ, — поэтому в CI его нет, и проверка держится на том,
 * что кто-то запустит её руками. Скопировав приём, день 5 получил бы правило, которое никто не
 * проверяет. Здесь фикстуру гоняет обычный тест: ESLint зовётся программно, ожидание — ровно два
 * сообщения, и красным оно становится и от снятого правила, и от правила, поймавшего лишнее.
 *
 * `ignore: false` — тот же флаг, что `--no-ignore` у скрипта: фикстура исключена из основного
 * прогона `lint` (её ошибки ожидаемы), и без снятия исключения ESLint вернул бы пустой отчёт с
 * предупреждением «File ignored because of a matching ignore pattern».
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const fixture = join(repoRoot, 'tools', 'lint-fixtures', 'ui-concat.tsx');

/**
 * Вторая фикстура — третья форма того же запрета: шаблонная строка вокруг `t()`.
 *
 * Своим файлом, потому что ожидание первой фикстуры («ровно два сообщения») стоит в «Готово, когда»
 * карточки, и третий случай внутри неё сломал бы сам критерий.
 */
const templateFixture = join(repoRoot, 'tools', 'lint-fixtures', 'ui-template.tsx');

/** Панель строительства — файл, который этим правилом и живёт: на нём оно обязано молчать. */
const panel = join(repoRoot, 'apps', 'game', 'src', 'ui', 'build-panel.tsx');

/**
 * Точка входа приложения — тот же запрет на модуле БЕЗ разметки.
 *
 * Глоб блока перечисляет расширения по отдельности, и потерять из него `*.ts` ничего не стоит:
 * фикстура и панель — обе `.tsx`, обе остались бы покрытыми. А запрет §14.6 перестал бы действовать
 * на все не-JSX модули приложения — включая те, что по D249 пишут значения HUD через `ref`, то есть
 * ровно там, где склейка `t()` появляется естественнее всего.
 */
const entry = join(repoRoot, 'apps', 'game', 'src', 'main.ts');

/**
 * Модуль ядра и его же гипотетический `.tsx`-сосед.
 *
 * Файла с таким именем нет и быть не должно: `calculateConfigForFile` отвечает по глобам конфига, а
 * не по содержимому диска, поэтому заводить `.tsx` в ядре ради проверки не нужно.
 */
const coreTs = join(repoRoot, 'packages', 'core', 'src', 'index.ts');
const coreTsx = join(repoRoot, 'packages', 'core', 'src', 'hypothetical.tsx');

/**
 * Прогнать корневой конфиг по файлу.
 *
 * Конфиг берётся настоящий (`eslint.config.js` репозитория), а не собранный рядом: собранный
 * проверял бы тест сам себя и остался бы зелёным при правиле, не доехавшем до конфига.
 *
 * @param file абсолютный путь файла
 */
async function lint(file: string): Promise<ESLint.LintResult> {
  const eslint = new ESLint({ cwd: repoRoot, ignore: false });
  const [result] = await eslint.lintFiles([file]);
  return result;
}

/**
 * Спросить у ESLint итоговый конфиг файла — то, что он реально применит.
 *
 * Прогон линтера этого не заменяет: «сообщений ноль» одинаково читается и как «правило применилось и
 * промолчало», и как «файл этим блоком не покрыт вовсе». Первое — работа правила, второе — его
 * отсутствие, и различает их только сам конфиг.
 *
 * @param file абсолютный путь файла
 */
async function configFor(file: string): Promise<Record<string, unknown>> {
  const eslint = new ESLint({ cwd: repoRoot, ignore: false });
  const config = (await eslint.calculateConfigForFile(file)) as { rules: Record<string, unknown> };
  return config.rules;
}

/**
 * Читает ли ESLint инлайновые комментарии в этом файле.
 *
 * §17.2 держится не только списком запретов, но и тем, что отключить их из файла ядра нельзя:
 * `noInlineConfig` живёт рядом с правилами, в `linterOptions`, и выпадает из конфига вместе с ними.
 *
 * @param file абсолютный путь файла
 */
async function noInlineConfigFor(file: string): Promise<boolean | undefined> {
  const eslint = new ESLint({ cwd: repoRoot, ignore: false });
  const config = (await eslint.calculateConfigForFile(file)) as {
    linterOptions?: { noInlineConfig?: boolean };
  };
  return config.linterOptions?.noInlineConfig;
}

describe('T-0.5.7 · запрет конкатенации §14.6 держится правилом линтера', () => {
  it('фикстура даёт ровно два сообщения: склейка t() и подстановка имени в текстовый узел JSX', async () => {
    const result = await lint(fixture);
    const messages = result.messages;

    expect(
      messages.map((m) => m.ruleId),
      'обе ошибки ловит одно правило — no-restricted-syntax по D249',
    ).toEqual(['no-restricted-syntax', 'no-restricted-syntax']);
    expect(messages[0].message, 'первая — склейка двух вызовов t()').toContain('Склейка t()');
    expect(messages[1].message, 'вторая — текст рядом с подстановкой в JSX').toContain('Текст рядом с подстановкой');

    // Обе ошибки стоят в файле поимённо: строка сообщения без строки файла оставила бы тест зелёным
    // и в том случае, если бы правило поймало одно и то же место дважды.
    const lines = readFileSync(fixture, 'utf8').split('\n');
    expect(lines[messages[0].line - 1], 'сообщение 1 стоит на склейке').toContain("t('ui.panel.shop') +");
    expect(lines[messages[1].line - 1], 'сообщение 2 стоит на разметке').toContain('ВЫБРАНО: {props.name}');
  });

  it('шаблонная строка вокруг t() — та же склейка: одно сообщение на своей фикстуре', async () => {
    // Третий селектор: без своей фикстуры он снимается из конфига целиком, и обе проверки выше
    // остаются зелёными — в `ui-concat.tsx` шаблонной строки нет.
    const result = await lint(templateFixture);

    expect(
      result.messages.map((m) => m.ruleId),
      'шаблонную строку ловит то же правило D249',
    ).toEqual(['no-restricted-syntax']);
    expect(result.messages[0].message, 'сообщение — про шаблонную строку').toContain('Шаблонная строка вокруг t()');

    const lines = readFileSync(templateFixture, 'utf8').split('\n');
    expect(lines[result.messages[0].line - 1], 'сообщение стоит на самой шаблонной строке').toContain(
      "`${t('ui.panel.shop')} ${count}`",
    );
  });

  it('правило действует на apps/game/**, а не на одну фикстуру', async () => {
    // Чего не видит прогон линтера: сузить глоб блока до `tools/lint-fixtures/ui-*.tsx` — и обе
    // проверки выше остаются зелёными, потому что фикстура из глоба не выпала, а «ноль сообщений на
    // панели» одинаково читается и как молчание правила, и как его отсутствие. Спрашивается поэтому
    // итоговый конфиг ПРОДУКТОВОГО файла.
    const panelRules = await configFor(panel);
    const fixtureRules = await configFor(fixture);
    const entryRules = await configFor(entry);

    expect(panelRules['no-restricted-syntax'], 'панель получает то же правило, что и фикстура').toEqual(
      fixtureRules['no-restricted-syntax'],
    );
    expect(entryRules['no-restricted-syntax'], 'и `.ts`-модуль приложения — то же самое правило').toEqual(
      fixtureRules['no-restricted-syntax'],
    );

    const [severity, ...options] = panelRules['no-restricted-syntax'] as [number, ...{ selector: string }[]];
    expect(severity, 'правило включено ошибкой, а не предупреждением').toBe(2);

    // Все три формы одной ошибки §14.6 (D249): склейка оператором, шаблонная строка, текст рядом с
    // подстановкой в разметке. Пропажа любой из них оставляет соответствующую фикстуру без ловца.
    const selectors = options.map((o) => o.selector);
    expect(selectors, 'форм запрета три, и все три — на продуктовом файле').toHaveLength(3);
    expect(selectors.filter((s) => s.startsWith('BinaryExpression'))).toHaveLength(1);
    expect(selectors.filter((s) => s.startsWith('TemplateLiteral'))).toHaveLength(1);

    const jsx = selectors.filter((s) => s.startsWith('JSXElement'));
    expect(jsx).toHaveLength(1);
    // Селектор JSX спрашивает ПРЯМЫХ детей: при обходе всех потомков внешний элемент ловил бы чужой
    // текст из вложенных (случай `Ready` в фикстуре) и ронял бы каждую вторую панель.
    expect(jsx[0], 'текст — прямой ребёнок').toContain('> JSXText');
    expect(jsx[0], 'подстановка — прямой ребёнок').toContain('> JSXExpressionContainer');
  });

  it('расширение .tsx не выводит файл ядра из-под режима §17.2', async () => {
    // Дыру открыла эта же карточка, и закрывать её ей же: до T-0.5.7 `.tsx` не линтовался вовсе
    // (парсера на нём не стояло), а теперь линтуется — и глоб `CORE_FILES` про него не знал. Такой
    // файл получал конфиг БЕЗ `no-restricted-properties`, `no-restricted-globals` и
    // `no-restricted-imports` и с работающим `eslint-disable`, то есть расширение файла становилось
    // способом выйти из режима ядра. Сам `.tsx` в `packages/core` остаётся ошибкой раскладки (DOM
    // там запрещён §17.1) — но ловит её теперь линтер, а не ревью.
    const tsxRules = await configFor(coreTsx);
    const tsRules = await configFor(coreTs);

    for (const rule of ['no-restricted-properties', 'no-restricted-globals', 'no-restricted-imports']) {
      expect(tsRules[rule], `${rule} стоит на .ts ядра`).toBeDefined();
      expect(tsxRules[rule], `${rule} стоит на .tsx ядра тем же составом`).toEqual(tsRules[rule]);
    }

    // И вторая половина режима: «без eslint-disable» (§17.2).
    expect(await noInlineConfigFor(coreTsx), 'инлайновые комментарии в ядре не читаются и в .tsx').toBe(true);
  });

  it('на самой панели строительства правило молчит', async () => {
    // Обратная сторона: правило, которое роняет и законный код, не оставило бы дню ни одного файла.
    const result = await lint(panel);
    expect(result.messages).toEqual([]);
  });
});
