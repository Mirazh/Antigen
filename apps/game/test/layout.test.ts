/**
 * T-0.5.1 · раскладка §14.3: шесть элементов `index.html` и шесть строк таблицы слоёв в `layout.css`.
 *
 * Разметка и CSS читаются файлами и разбираются здесь же: Vite не поднимается, Pixi не поднимается —
 * `Application.init()` под jsdom падает («Грабли» T-0.5.3), а таблица слоёв к рендереру отношения не
 * имеет. Проверяется ровно то, что задано документом: колонки `z` и `pointer-events` §14.3 и состав
 * элементов, на которые дни 6+ монтируют корни React.
 *
 * Цена ошибки в этой таблице не видна ни на одном другом тесте: `#hud` растянут на `inset: 0` поверх
 * всего поля, и `pointer-events: auto` на его корне съедает клики по канвасу целиком — постройка
 * T-0.5.7 перестаёт работать, а падает при этом ноль тестов.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const gameRoot = join(here, '..');
const repoRoot = join(gameRoot, '..', '..');
const markup = readFileSync(join(gameRoot, 'index.html'), 'utf8');
const stylesheet = readFileSync(join(gameRoot, 'src', 'ui', 'layout.css'), 'utf8');
/**
 * Стили без комментариев: запреты ART §2.1 проверяются по объявлениям, а не по прозе рядом с ними —
 * сам запрет в `layout.css` записан комментарием и назван в нём поимённо.
 */
const stylesheetCode = stylesheet.replace(/\/\*[\s\S]*?\*\//g, '');

/**
 * Каталоги бинарных ассетов репозитория: каталог, расширение и путь, по которому файл виден
 * странице. Проверка идёт от каталога, а не от списка имён, поэтому звуки T-0.11.2 добавляются сюда
 * одной строкой и получают ту же проверку лицензий работающей.
 */
const ASSET_DIRS = [{ dir: join(gameRoot, 'public', 'fonts'), ext: '.woff2', url: '/fonts/' }];

/** Имена всех бинарных ассетов репозитория — как они лежат на диске. */
function assetFiles(): string[] {
  return ASSET_DIRS.flatMap(({ dir, ext }) => readdirSync(dir).filter((name) => name.endsWith(ext)));
}

/** Привести список селекторов к одной строке: перенос строки в CSS и пробел — одно и то же. */
function normalizeSelector(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Разобрать CSS в «селектор → объявления». Своя разборка, а не CSSOM jsdom: jsdom молча выбрасывает
 * правила, которых не понимает, и тест на пропаже свойства зеленел бы вместо того, чтобы падать.
 *
 * Блоки с одним селектором сливаются в порядке появления (в `layout.css` `#app` задан двумя блоками:
 * дословный из §14.3 и `position: relative` сверх него).
 *
 * @param css текст файла стилей
 */
function parseCss(css: string): Map<string, Map<string, string>> {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = new Map<string, Map<string, string>>();
  const block = /([^{}]+)\{([^{}]*)\}/g;
  let match = block.exec(withoutComments);
  while (match !== null) {
    const selector = normalizeSelector(match[1]);
    const declarations = rules.get(selector) ?? new Map<string, string>();
    for (const line of match[2].split(';')) {
      const colon = line.indexOf(':');
      if (colon !== -1) {
        declarations.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
      }
    }
    rules.set(selector, declarations);
    match = block.exec(withoutComments);
  }
  return rules;
}

const rules = parseCss(stylesheet);

/**
 * Объявления одного селектора.
 *
 * @param selector селектор так, как он записан в таблице §14.3
 */
function declarations(selector: string): Map<string, string> {
  const found = rules.get(selector);
  expect(found, `в layout.css нет правила ${selector}`).toBeDefined();
  return found ?? new Map<string, string>();
}

describe('раскладка оверлея', () => {
  it('разметка несёт шесть элементов раскладки, и поле — это канвас', () => {
    const doc = new DOMParser().parseFromString(markup, 'text/html');

    for (const id of ['app', 'field', 'hud', 'panel', 'screen', 'modal', 'toast']) {
      expect(doc.getElementById(id), `в index.html нет #${id}`).not.toBeNull();
    }

    // Слой 0 — именно `<canvas>`: Pixi получает его готовым из разметки (`createRenderApp`).
    expect(doc.getElementById('field')?.tagName).toBe('CANVAS');

    // Порядок в разметке — порядок слоёв снизу вверх: канвас, панель, HUD, экраны, модалки, тосты.
    const children = [...(doc.getElementById('app')?.children ?? [])].map((el) => el.id);
    expect(children).toEqual(['field', 'panel', 'hud', 'screen', 'modal', 'toast']);

    // Два подключения страницы. Ни одно из них не проверяется больше нигде: `layout.css` читается
    // этим файлом с диска, `main.ts` импортируется `bootstrap.test.ts` напрямую — то есть оба файла
    // проверены по отдельности, а страница без `<link>` открывается вовсе без стилей и с чистой
    // консолью, без `<script>` — вообще ничего не запускает. Дни 6+ монтируют сюда корни React.
    expect(doc.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe('/src/ui/layout.css');
    expect(doc.querySelector('script[type="module"]')?.getAttribute('src')).toBe('/src/main.ts');
  });

  it('дословные блоки §14.3 стоят в layout.css как в документе (D288)', () => {
    // §14.3 в редакции D288: группу «поле + панель» ставит раскладка по размеру окна, а не CSS grid,
    // поэтому у `#app` осталось два объявления — точка отсчёта слоёв и высота окна.
    const app = declarations('#app');
    expect(app.get('position')).toBe('relative');
    expect(app.get('height')).toBe('100dvh');
    expect(app.get('display'), 'сетки колонок больше нет').toBeUndefined();

    // Канвас — во всё окно от левого верхнего угла: сцену в прямоугольник поля ставит `RenderApp`.
    const field = declarations('#field');
    expect([field.get('position'), field.get('left'), field.get('top')]).toEqual(['absolute', '0', '0']);

    // Базовый кегль §14.3: множитель `--ui-scale` и 14px, а не 16px.
    const root = declarations(':root');
    expect(root.get('--ui-scale')).toBe('1');
    expect(root.get('font-size')).toBe('calc(14px * var(--ui-scale))');
  });

  it('масштаб интерфейса: коробки растут от угла, полоса предупреждения — 14 px вне масштаба (D302, D303)', () => {
    // Раскладка ставит коробке место в окне, размер в пикселях раскладки и `scale(ui)`: рост от левого
    // верхнего угла — условие того, что прямоугольник на экране совпадает с посчитанным.
    expect(declarations('#panel, .bar, .chips, .ttag, .ctip, .note').get('transform-origin')).toBe('0 0');
    // Минимум страницы — 960×540 в масштабе 0,75: меньше него окно прокручивается (D302).
    const app = declarations('#app');
    expect([app.get('min-width'), app.get('min-height')]).toEqual(['720px', '405px']);
    // Полоса предупреждения масштаба не несёт: её текст — 14 px на экране и в окне 0,75.
    const note = declarations('.winnote');
    expect(note.get('font-size')).toBe('14px');
    expect(note.get('transform')).toBeUndefined();
  });

  it('слои оверлея стоят по таблице §14.3', () => {
    // Таблица §14.3 построчно: слои 1–5. Слой 0 (канвас) в ней — `z` 0 и `auto`, то есть умолчания
    // браузера, и правилом не задаётся.
    //
    // Колонка `box` — не из таблицы, а решение этого дня («остальной CSS оверлеев пишет этот день»),
    // и проверяется как контракт раскладки: четыре слоя растянуты поверх `#app` (`absolute` +
    // `inset: 0`), а панель стоит своей колонкой grid и поле не перекрывает. Цена ошибки та же, что у
    // `pointer-events`: панель в первой колонке ложится прямо на канвас и убивает постройку T-0.5.7,
    // тост без `absolute` выпадает в поток grid и перекраивает раскладку, экран без `inset`
    // схлопывается в нулевой размер — и ни одного падения.
    const layers = [
      { selector: '#hud', z: '10', pointerEvents: 'none', box: 'overlay' },
      { selector: '#panel', z: '20', pointerEvents: 'auto', box: 'placed' },
      { selector: '#screen', z: '30', pointerEvents: 'auto', box: 'overlay' },
      { selector: '#modal', z: '40', pointerEvents: 'auto', box: 'overlay' },
      { selector: '#toast', z: '50', pointerEvents: 'none', box: 'overlay' },
    ];

    for (const layer of layers) {
      const rule = declarations(layer.selector);
      expect(rule.get('z-index'), `${layer.selector}: z-index`).toBe(layer.z);
      expect(rule.get('pointer-events'), `${layer.selector}: pointer-events`).toBe(layer.pointerEvents);
      if (layer.box === 'overlay') {
        expect(rule.get('position'), `${layer.selector}: position`).toBe('absolute');
        expect(rule.get('inset'), `${layer.selector}: inset`).toBe('0');
      } else {
        // Панель ставит раскладка (D288): абсолютно и без `inset` — её прямоугольник пишет
        // `computeLayout`, растянутая на всё окно она легла бы на поле.
        expect(rule.get('position'), `${layer.selector}: position`).toBe('absolute');
        expect(rule.get('inset'), `${layer.selector}: inset`).toBeUndefined();
      }
    }

    // «`none` на корне; `auto` только на кнопках и полосах» — вторая половина строки слоя 1.
    expect(declarations('#hud button, #hud .bar').get('pointer-events')).toBe('auto');

    // Пустые экран и модалка пропускают клики насквозь: оба растянуты на `inset: 0`, и до появления
    // содержимого они блокировали бы постройку так же, как `#hud` с `auto`.
    expect(declarations('#screen:empty, #modal:empty').get('pointer-events')).toBe('none');
  });

  it('шрифты подключены локально и все три файла на месте', () => {
    // ART §2.1: subset «латиница + кириллица» лежит в репозитории, обращений к CDN нет. Сетевой
    // вызов ломает обещание «работает офлайн после загрузки», и на машине с сетью он не виден ни
    // тестом, ни глазом: страница выглядит ровно так же.
    expect(stylesheetCode).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    expect(stylesheetCode).not.toMatch(/url\(\s*'https?:/);

    const faces = [...stylesheetCode.matchAll(/@font-face\s*\{[^}]*\}/g)].map((match) => match[0]);
    // Три начертания ART §2.1: Inter 600, Inter 700, IBM Plex Mono 400.
    expect(faces).toHaveLength(3);

    // Привязка «начертание → файл», а не множество имён: ровный обмен `src` между блоками Inter 600
    // и 700 оставляет множество тем же, а полужирный интерфейс начинает рисоваться файлом Bold и
    // наоборот. Тот же класс — `font-weight: 700` у моноширинного: начертания с таким весом в файле
    // нет, и браузер молча подставляет синтетический жирный.
    const bound = Object.fromEntries(
      faces.map((face) => {
        const family = /font-family:\s*'([^']+)'/.exec(face);
        const weight = /font-weight:\s*(\d+)/.exec(face);
        const url = /url\('([^']+)'\)/.exec(face);
        expect(family, `у @font-face нет font-family: ${face}`).not.toBeNull();
        expect(weight, `у @font-face нет font-weight: ${face}`).not.toBeNull();
        expect(url, `у @font-face нет src: ${face}`).not.toBeNull();
        return [`${family?.[1] ?? ''} ${weight?.[1] ?? ''}`, url?.[1] ?? ''];
      }),
    );

    expect(bound).toEqual({
      'Inter 600': '/fonts/inter-semibold-latin-cyrillic.woff2',
      'Inter 700': '/fonts/inter-bold-latin-cyrillic.woff2',
      'IBM Plex Mono 400': '/fonts/ibm-plex-mono-regular-latin-cyrillic.woff2',
    });

    const used = Object.values(bound);

    for (const url of used) {
      // Опечатка в имени файла не видна ничем: `@font-face` с несуществующим `src` молча
      // откатывается на запасной стек.
      expect(url.startsWith('/fonts/'), `${url}: шрифт не из public/fonts`).toBe(true);
      expect(existsSync(join(gameRoot, 'public', url)), `${url}: файла нет на диске`).toBe(true);
    }

    // Обратная сторона: в каталоге не лежит ни одного шрифта, которого не подключает CSS, — иначе
    // в репозиторий незаметно въезжает бинарник без применения и без лицензии.
    expect([...assetFiles()].sort()).toEqual([...used.map((url) => url.slice('/fonts/'.length))].sort());
  });

  it('каждый бинарный ассет назван строкой в CREDITS.md', () => {
    // Правило карточки: файл без строки в `CREDITS.md` в репозиторий не кладётся. Цена ошибки
    // лицензионная, а не техническая, — ни один другой тест её не видит.
    const credits = readFileSync(join(repoRoot, 'CREDITS.md'), 'utf8');
    const files = assetFiles();
    expect(files.length, 'в каталогах ассетов нет ни одного файла').toBeGreaterThan(0);

    for (const name of files) {
      expect(credits.includes(name), `${name}: нет строки в CREDITS.md`).toBe(true);
    }

    // И обратно: строка таблицы, потерявшая свой файл, — такая же ошибка.
    const extensions = ASSET_DIRS.map(({ ext }) => ext);
    for (const [, named] of credits.matchAll(/`([^`\s]+)`/g)) {
      if (extensions.some((ext) => named.endsWith(ext))) {
        expect(files.includes(named), `${named}: строка CREDITS.md без файла`).toBe(true);
      }
    }
  });
});
