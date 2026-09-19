/**
 * T-0.5.1 · точка входа: доступная область поля, выбор биома, чтение контента и сборка `bootstrap`.
 *
 * `Application` под jsdom не встаёт, но это не повод оставлять `bootstrap` непроверенным: поднимать
 * его приходит `BootstrapHost` — параметр со значением по умолчанию, на месте которого тест держит
 * стуб. Разметку при этом подменять нечем и незачем: `index.html` читается с диска и кладётся в
 * документ как есть, а размеры проставляются вручную (jsdom не раскладывает элементы, и все `client*`
 * у него нули).
 *
 * До этого шва зелёными оставались обе ошибки проводки: чтение высоты панели вместо её ширины (полю
 * достаётся 560 вместо 800) и пропажа подписки на `resize` (поле уложено один раз при загрузке).
 * Чистые функции под ними считали правильно.
 *
 * Отдельно — соответствие «файл → поле `RawContentFiles`»: `readJson` возвращает `unknown`,
 * приведение типов идёт ниже по коду, и перепутанные местами `towers` и `genes` проходят и
 * `pnpm typecheck`, и весь `pnpm test`.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { BiomeData } from '@antigen/core';
import { Container, Graphics } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import type { RenderApp } from '../src/render/app';
import { CELL_PX } from '../src/render/app';
import { availableField, bootstrap, fetchContent, pickBiome } from '../src/main';

const here = dirname(fileURLToPath(import.meta.url));
const gameRoot = join(here, '..');
const stylesheet = readFileSync(join(gameRoot, 'src', 'ui', 'layout.css'), 'utf8');
const markup = readFileSync(join(gameRoot, 'index.html'), 'utf8');
const contentData = join(gameRoot, '..', '..', 'packages', 'content', 'data');

/**
 * Ширина колонки панели — умолчание `--panel-w` из `layout.css`, а не литерал рядом с проверкой.
 *
 * Без этого чтения тест доступной области зелен при любой ширине панели в CSS: число 480 §14.7 живёт
 * в двух местах, и расходятся они молча.
 */
function panelWidthFromCss(): number {
  const match = /--panel-w,\s*(\d+)px\)/.exec(stylesheet);
  expect(match, 'в layout.css нет умолчания --panel-w').not.toBeNull();
  return Number(match?.[1]);
}

/**
 * Биом-заглушка: `pickBiome` смотрит только на ключи записи, остальные поля `BiomeData` ему не нужны.
 *
 * @param id id биома
 */
function biomeStub(id: string): BiomeData {
  return { id } as BiomeData;
}

/**
 * Найти обязательный элемент раскладки в документе теста.
 *
 * @param selector селектор §14.3
 */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  expect(found, `в документе теста нет ${selector}`).not.toBeNull();
  return found as HTMLElement;
}

/**
 * Проставить элементу размеры раскладки: в jsdom нет вёрстки, и `clientWidth`/`clientHeight` у него
 * нули у всех элементов сразу.
 *
 * Ширина и высота задаются РАЗНЫМИ числами намеренно: одинаковые прячут чтение не того свойства.
 *
 * @param el элемент раскладки
 * @param width ширина в CSS-пикселях
 * @param height высота в CSS-пикселях
 */
function sizeOf(el: HTMLElement, width: number, height: number): void {
  Object.defineProperty(el, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(el, 'clientHeight', { value: height, configurable: true });
}

/**
 * Отдавать `fetch` настоящие файлы `packages/content/data` по имени из адреса.
 *
 * Контент настоящий, а не заглушка: `bootstrap` прогоняет его через `loadContent`, и подмена одного
 * файла другим роняет загрузку — то есть проверка «каждый файл в своё поле» работает и здесь.
 */
function stubContentFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const file = url.slice(url.lastIndexOf('/') + 1);
      const json = JSON.parse(readFileSync(join(contentData, file), 'utf8')) as unknown;
      return Promise.resolve({ ok: true, json: () => Promise.resolve(json) });
    }),
  );
}

describe('точка входа', () => {
  it('доступная область поля — окно за вычетом колонки панели', () => {
    const panelW = panelWidthFromCss();
    // §14.7, строка «≥ 1280»: панель 480 px справа — ровно то умолчание, которое стоит в `layout.css`.
    expect(panelW).toBe(480);

    // Полю остаётся 800 — та ширина, на которой §14.3 даёт масштаб 1,0 для поля 24×16.
    expect(availableField(1280, 720, panelW)).toEqual({ width: 800, height: 720 });
    // Та же таблица, строка «1024–1279»: панель 360 px.
    expect(availableField(1024, 640, 360)).toEqual({ width: 664, height: 640 });
  });

  it('биом забега выбран по алфавиту id, а не по порядку ключей в JSON', () => {
    // Ключи заданы в обратном алфавитном порядке: без сортировки (и при взятии последнего ключа
    // вместо первого) выбор даёт `mucosa`. На единственном биоме фазы 0 обе ошибки немы.
    const biomes: Record<string, BiomeData> = {
      mucosa: biomeStub('biome:mucosa'),
      bloodstream: biomeStub('biome:bloodstream'),
    };

    expect(pickBiome(biomes).id).toBe('biome:bloodstream');

    // Пустой индекс — поломка контента, а не `undefined` дальше по коду.
    expect(() => pickBiome({})).toThrow('нет ни одного биома');
  });

  it('файлы контента приезжают каждый в своё поле', async () => {
    // Подмена `fetch`: каждый файл отвечает своим именем, и перестановка двух чтений местами сразу
    // видна по содержимому поля.
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        const file = url.slice(url.lastIndexOf('/') + 1);
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ file }) });
      }),
    );

    const files = await fetchContent();

    expect(files.biomes).toEqual({ file: 'biomes.json' });
    expect(files.towers).toEqual({ file: 'towers.json' });
    expect(files.genes).toEqual({ file: 'genes.json' });
    expect(files.tuning).toEqual({ file: 'tuning.json' });

    vi.unstubAllGlobals();
  });

  it('нечитаемый файл контента роняет загрузку, а не рисует половину поля', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 404 })),
    );

    await expect(fetchContent()).rejects.toThrow('HTTP 404');

    vi.unstubAllGlobals();
  });

  it('отказ всех четырёх файлов не оставляет необработанных отклонений', async () => {
    // Про `Promise.all` в `fetchContent`: без него отказ первого файла возвращается наружу, а три
    // остальных остаются непойманными — в консоли страницы четыре ошибки вместо одной понятной, и
    // предыдущий тест этого не видит (он падает на первом же `await`).
    const unhandled: unknown[] = [];
    const collect = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', collect);

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: false, status: 503 })),
    );

    await expect(fetchContent()).rejects.toThrow('HTTP 503');
    // Непойманное отклонение всплывает не раньше конца текущей очереди микрозадач.
    await new Promise((resolve) => setTimeout(resolve, 10));

    process.off('unhandledRejection', collect);
    vi.unstubAllGlobals();

    expect(unhandled).toEqual([]);
  });

  it('bootstrap отдаёт полю канвас разметки, биом контента и первую колонку grid', async () => {
    // Разметка настоящая, из `index.html`: свой DOM рядом с проверкой означал бы, что тест проверяет
    // сам себя, а `bootstrap` ищет элементы селекторами именно этого файла.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    // §14.7, строка «≥ 1280»: окно 1280×720 при панели 480 px. Высота панели равна высоте окна —
    // и на ней видно чтение `clientHeight` вместо `clientWidth`: полю достаётся 560 вместо 800.
    sizeOf(element('#app'), 1280, 720);
    sizeOf(element('#panel'), 480, 720);
    stubContentFetch();

    const resizes: number[][] = [];
    let seenCanvas: HTMLCanvasElement | undefined;
    let seenBiome: BiomeData | undefined;
    // Слой поля настоящий: `Container` живёт без рендерера, и на нём видно, что статика T-0.5.2
    // доехала до сцены, а не осталась в локальной переменной.
    const field = new Container();

    await bootstrap({
      createRender: (canvas: HTMLCanvasElement, biome: BiomeData): Promise<RenderApp> => {
        seenCanvas = canvas;
        seenBiome = biome;
        return Promise.resolve({
          field,
          resize: (availW: number, availH: number): void => {
            resizes.push([availW, availH]);
          },
        } as RenderApp);
      },
    });

    // Канвас — тот самый `#field` из разметки, а не любой `<canvas>`.
    expect(seenCanvas).toBe(element('#field'));
    expect(seenBiome?.id).toBe('biome:bloodstream');
    // На слое поля — одна графика плиток и по силуэту на каждую башню эталонной расстановки
    // прототипа (T-0.2.6, четыре прототипные башни C4): пустой слой означал бы поле без карты.
    expect(field.children).toHaveLength(1 + 4);
    // Порядок детей — контракт перекрытия, а не деталь раскладки: плитки ложатся первыми, силуэты
    // башен поверх них. Перенос `addChild(tiles)` под `drawTowers` длины слоя не меняет, а на
    // экране прячет все четыре башни под картой поля.
    const [tiles, ...silhouettes] = field.children;
    expect(
      (tiles as Graphics).context.instructions,
      'первый ребёнок слоя `field` — графика плиток: по заливке на каждую клетку биома',
    ).toHaveLength((seenBiome?.width ?? 0) * (seenBiome?.height ?? 0));
    expect([tiles.position.x, tiles.position.y], 'плитки лежат в начале координат поля').toEqual([0, 0]);
    for (const silhouette of silhouettes) {
      // Силуэты идут после плиток и стоят в центрах своих клеток — полклетки в обеих координатах.
      expect(silhouette.position.x % CELL_PX, 'силуэт башни не в центре клетки').toBe(CELL_PX / 2);
      expect(silhouette.position.y % CELL_PX, 'силуэт башни не в центре клетки').toBe(CELL_PX / 2);
    }
    // Поле уложено сразу при загрузке, а не только по первому изменению окна.
    expect(resizes).toEqual([[800, 720]]);

    // …и пересчитывается дальше: без подписки канвас остаётся в старом масштабе навсегда.
    window.dispatchEvent(new Event('resize'));
    expect(resizes).toEqual([
      [800, 720],
      [800, 720],
    ]);

    vi.unstubAllGlobals();
  });

  it('импорт точки входа не запускает bootstrap', async () => {
    // Автостарт отсечён проверкой `import.meta.env.TEST`, и ошибиться в ней легко: Vitest
    // подставляет в модули `src` строку `'true'`, поэтому `!== true` пропускает запуск, а прогон
    // остаётся зелёным по счётчику тестов — видно только по баннеру «Unhandled Errors».
    const fetchStub = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
    vi.stubGlobal('fetch', fetchStub);

    // Свежее вычисление модуля: статический импорт наверху файла уже в кэше, и повторный `import`
    // без сброса реестра ничего бы не исполнил.
    vi.resetModules();
    await import('../src/main');

    expect(fetchStub).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
