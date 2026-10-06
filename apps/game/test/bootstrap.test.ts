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
 *
 * Он же проверяет D257: выбор, переставший быть по карману после списания, снимается тем же снимком.
 * Проверка идёт обеими половинами — выбор, оставшийся по карману, покупку переживает, — иначе
 * зелёным осталось бы и «снимать выбор с каждой покупки».
 *
 * Вторым швом того же `BootstrapHost` (`onWired`) проверяется `dispatch` — единственное место, где
 * разбирается вердикт ядра и тратится АТФ (T-0.5.7, D253). Наружу он не отдаётся ничем другим:
 * контракт T-0.5.1 объявляет `bootstrap(): Promise<void>`, поэтому без шва перевёрнутый знак
 * списания (постройка ПРИБАВЛЯЕТ капитал) и потерянный ключ отказа остаются зелёными.
 *
 * Третье, что живёт только здесь, — пара «язык + словарь» (§14.6). Её задаёт одна строка
 * `setLocale('ru', ruBundle)`, а разъезжаются половины независимо: словарь виден в разметке панели,
 * язык — только в записи числа, и проверяются обе.
 *
 * Четвёртое пришло с днём 6 (T-0.6.5): проводка HUD и сид забега. `hud.test.tsx` монтирует HUD сам
 * и про `bootstrap` не знает ничего, поэтому без проверки здесь зелёными остаются обе крайности
 * разом — HUD, не поднятый вовсе, и подписка, печатающая снимок забега только в одной фазе. Сид
 * тем более: он приходит из адреса страницы (`?seed=`), а увидеть его можно только в HUD.
 *
 * Пятое — проводка оснастки T-0.6.6: окно счётчика кадров и выбранная среда ядра. Оба поля читает
 * спек полного забега, и оба он сверить не может — ненулевая сводка кадров получается при ЛЮБОЙ
 * проводке флага (перепутанное окно, инвертированное, открытое на весь забег), а `mode` спек
 * сравнивает с литералом, то есть с самим собой. Проверяется здесь именно ПРОВОДКА: что `bootstrap`
 * подаёт счётчику `run.evolving` снимка, а хуку — `run.mode` снимка, оба неизменными.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import ruJson from '@antigen/content/i18n/ru.json';
import type { BiomeData, BiomeJson, ContentIndex, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { CellType, loadContent } from '@antigen/core';
import { Container, Graphics } from 'pixi.js';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { t } from '../src/i18n/index';
import type { RenderApp } from '../src/render/app';
import { CELL_PX } from '../src/render/app';
import type { RunModel } from '../src/state/run';
import type { BootstrapWiring } from '../src/main';
import { bootstrap, fetchContent, pickBiome, resolveFlags, resolveSeed, watchCoreErrors } from '../src/main';
import { computeLayout } from '../src/ui/layout';

import { createFakeClient } from './fake-client';

const here = dirname(fileURLToPath(import.meta.url));
const gameRoot = join(here, '..');
const markup = readFileSync(join(gameRoot, 'index.html'), 'utf8');
const contentData = join(gameRoot, '..', '..', 'packages', 'content', 'data');

/**
 * Тикер Pixi для стуба приложения (T-0.6.6).
 *
 * `bootstrap` вешает на него счётчик кадров окна эволюции (§17.8), а настоящий `Application` под
 * jsdom не поднимается вовсе. Подписка никого не зовёт: кадров в тесте нет, и считать нечего —
 * поведение самого счётчика проверяет `frame-stats.test.ts` на своём стубе.
 */
function tickerStub(): RenderApp['app'] {
  return { ticker: { add: (): void => {} } } as unknown as RenderApp['app'];
}

/**
 * Тот же тикер, но кадры ему подаёт сам тест (T-0.6.6).
 *
 * Нужен там, где проверяется ПРОВОДКА счётчика: считать ему нечего, пока кадра нет, а `Application`
 * под jsdom не поднимается и настоящих кадров не даёт ни одного. Длина кадра приходит числом, а не
 * от часов, — иначе тест мерил бы машину.
 */
function drivenTicker(): { app: RenderApp['app']; frame(deltaMS: number): void } {
  const callbacks: ((ticker: { deltaMS: number }) => void)[] = [];
  return {
    app: {
      ticker: {
        add(fn: (ticker: { deltaMS: number }) => void): void {
          callbacks.push(fn);
        },
      },
    } as unknown as RenderApp['app'],
    frame(deltaMS: number): void {
      for (const fn of callbacks) fn({ deltaMS });
    },
  };
}

/** Словарь RU — тот же файл, что грузит страница: строки в тест вторым экземпляром не выписываются. */
const ru = ruJson as Record<string, string>;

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
 * Текст одного значения HUD (§14.2).
 *
 * @param name имя значения в атрибуте `data-hud`
 */
function hudText(name: string): string {
  return element(`#hud [data-hud="${name}"]`).textContent ?? '';
}

/**
 * Тот же контент, что уезжает в `bootstrap` через подменённый `fetch`, но разобранный ядром.
 *
 * Нужен ровно для ожиданий: цена башни и стартовый капитал берутся из `packages/content`, а не
 * выписываются числами рядом с проверкой — число в тесте разошлось бы с `tuning.json` молча.
 */
function diskContent(): ContentIndex {
  const read = (file: string): unknown => JSON.parse(readFileSync(join(contentData, file), 'utf8')) as unknown;
  return loadContent({
    biomes: read('biomes.json') as Record<string, BiomeJson>,
    towers: read('towers.json') as Record<string, TowerJson>,
    genes: read('genes.json') as Record<string, GeneJson>,
    tuning: read('tuning.json') as TuningJson,
  });
}

/**
 * Первые строимые клетки биома — те, на которые игрок и ставит свои башни.
 *
 * Ищутся по карте, а не выписываются числами: индекс разъехался бы с `biomes.json` при первой правке
 * карты, и тест продолжал бы называться постройкой, строя на стене. Расстановка на старте пуста
 * (D253), поэтому занятых клеток нет и исключать нечего. Коридор `bloodstream` — `tissue`, то есть
 * не строим вовсе (§5.2), и постройка на любой строимой клетке путь не рвёт.
 *
 * @param biome биом забега
 * @param count сколько клеток нужно
 */
function buildableCells(biome: BiomeData, count: number): number[] {
  const cells: number[] = [];
  for (let cell = 0; cell < biome.cells.length && cells.length < count; cell++) {
    if (biome.cells[cell] === CellType.buildable) cells.push(cell);
  }
  if (cells.length < count) {
    throw new Error(`в биоме забега меньше ${count} строимых клеток`);
  }
  return cells;
}

/**
 * Первая клетка-стена: на неё `canPlace` не пустит ни одну башню (§5.2), и это единственный отказ,
 * который фаза 0 умеет показать игроку.
 *
 * @param biome биом забега
 */
function firstWallCell(biome: BiomeData): number {
  for (let cell = 0; cell < biome.cells.length; cell++) {
    if (biome.cells[cell] === CellType.wall) return cell;
  }
  throw new Error('в биоме забега нет ни одной стены');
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

  it('bootstrap отдаёт полю канвас разметки, биом контента и прямоугольник раскладки окна (D288)', async () => {
    // Разметка настоящая, из `index.html`: свой DOM рядом с проверкой означал бы, что тест проверяет
    // сам себя, а `bootstrap` ищет элементы селекторами именно этого файла.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    // Раскладка D288 считается от окна, а не от колонок grid: поле и панель — одна группа по центру.
    stubContentFetch();

    const resizes: unknown[] = [];
    let seenCanvas: HTMLCanvasElement | undefined;
    let seenBiome: BiomeData | undefined;
    // Слой поля настоящий: `Container` живёт без рендерера, и на нём видно, что статика T-0.5.2
    // доехала до сцены, а не осталась в локальной переменной.
    const field = new Container();

    // `act` — потому что с T-0.5.7 `bootstrap` монтирует панель строительства, то есть заводит
    // корень React: без обёртки React 19 печатает «An update to Root inside a test was not wrapped
    // in act(...)» в каждом прогоне. Проверки ниже это не трогает — они про Pixi и раскладку.
    await act(async () => {
      await bootstrap({
        createRender: (canvas: HTMLCanvasElement, biome: BiomeData): Promise<RenderApp> => {
          seenCanvas = canvas;
          seenBiome = biome;
          return Promise.resolve({
            app: tickerStub(),
            field,
            resize: (at: unknown): void => {
              resizes.push(at);
            },
          } as unknown as RenderApp);
        },
      });
    });

    // Канвас — тот самый `#field` из разметки, а не любой `<canvas>`.
    expect(seenCanvas).toBe(element('#field'));
    expect(seenBiome?.id).toBe('biome:bloodstream');
    // На слое поля — одна графика плиток и ни одного силуэта: расстановку игрок собирает сам
    // (D253), а пустой слой означал бы поле без карты. Силуэт проверяется там, где он и появляется,
    // — в прогоне `dispatch` ниже.
    expect(field.children).toHaveLength(1);
    const [tiles] = field.children;
    expect(
      (tiles as Graphics).context.instructions,
      'первый ребёнок слоя `field` — графика плиток: по заливке на каждую клетку биома',
    ).toHaveLength((seenBiome?.width ?? 0) * (seenBiome?.height ?? 0));
    expect([tiles.position.x, tiles.position.y], 'плитки лежат в начале координат поля').toEqual([0, 0]);
    // Поле уложено сразу при загрузке — канвас во всё окно, сцена в прямоугольник поля раскладки.
    const L = computeLayout(window.innerWidth, window.innerHeight, 24, 16);
    const placed = { W: L.W, H: L.H, x: L.field.x, y: L.field.y, s: L.field.s };
    expect(resizes).toEqual([placed]);
    // Панель стоит рядом с полем, там, где её поставила раскладка. Окно jsdom — 1024×768: масштаб
    // интерфейса 1 (D303), размер в пикселях раскладки совпадает с экранным.
    expect(L.ui).toBe(1);
    const panel = element('#panel');
    expect([panel.style.left, panel.style.top, panel.style.width, panel.style.height, panel.style.transform]).toEqual([
      `${L.panel.x}px`,
      `${L.panel.y}px`,
      `${L.panel.w}px`,
      `${L.panel.h}px`,
      'scale(1)',
    ]);
    const note = element('#toast [data-hud="window-small"]');
    expect(note.hidden, 'окно от минимума — без предупреждения').toBe(true);

    // …и пересчитывается дальше: без подписки канвас остаётся в старом масштабе навсегда. `act` —
    // потому что новая раскладка уходит в стор, и HUD с панелью перерисовываются.
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(resizes).toEqual([placed, placed]);

    // Окно меньше 960×540 (D302): полоса предупреждения видна, интерфейс и поле — в 0,75. Высоту
    // полосы jsdom не меряет (ноль), поэтому раскладка — та же, что без неё.
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 500);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    const S = computeLayout(800, 500, 24, 16);
    expect(S.ui).toBe(0.75);
    expect(resizes.at(-1)).toEqual({ W: 800, H: 500, x: S.field.x, y: S.field.y, s: S.field.s });
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(ru['ui.window.small']);
    expect([panel.style.width, panel.style.transform]).toEqual([`${S.panel.w / 0.75}px`, 'scale(0.75)']);
    expect([element('#app').style.minWidth, element('#app').style.minHeight]).toEqual(['800px', '500px']);

    vi.unstubAllGlobals();
  });

  it('bootstrap ставит язык и его словарь одной парой: панель печатает русский текст', async () => {
    // Пара (язык, словарь) задана одной строкой `setLocale('ru', ruBundle)`, и разъехаться её
    // половинам ничего не мешает: `setLocale('en', ruBundle)` — законный вызов. Проверок на видимую
    // строку у точки входа не было вовсе, поэтому подмена языка оставалась зелёной, а §14.6 она
    // ломает дважды: `Intl.NumberFormat('en')` печатает «1,000» в русском интерфейсе, а первый же
    // плюрализованный ключ T-0.6.5 роняет `t()` — `Intl.PluralRules('en')` спросит суффикс `_other`,
    // которого в RU-словаре не будет никогда.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const field = new Container();
    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
      });
    });

    // Половина первая — СЛОВАРЬ: строка смонтированной панели пришла из `ru.json`, а не осталась
    // ключом и не приехала английской. Ожидание берётся из самого файла, иначе проверка разойдётся
    // с ним молча.
    expect(element('#panel').textContent, 'подсказка нижней зоны §14.2 по-русски').toContain(ru['ui.detail.hint']);

    // Половина вторая — сам ЯЗЫК, и в разметке панели его не видно: цены прототипов трёхзначные, а
    // до тысячи записи RU и EN совпадают. Спрашивается он тем же `t()`, которым панель и набрана:
    // модуль подстановки один на приложение, и язык в нём — тот, что поставил `bootstrap`.
    expect(t('ui.shop.item', { tower_name: 'tower:macrophage', price: 1000 }), 'русская запись тысяч').toContain(
      '1\u00A0000',
    );

    vi.unstubAllGlobals();
  });

  it('постройка списывает цену башни, отказ кладёт в стор ключ, «Готов» остаток не трогает', async () => {
    // Всё это делает `dispatch` точки входа — единственный, кто разбирает вердикт ядра и владеет
    // расстановкой. Без прогона перевёрнутый знак списания (постройка ПРИБАВЛЯЕТ капитал), цена не
    // той башни и потерянный `verdict.reason` оставляют прогон зелёным целиком.
    //
    // Башен строится ДВЕ и разной цены. На единственной постройке единственной башни зелёной
    // остаётся любая привязка списания к одной записи арсенала (`towers['tower:macrophage'].cost`
    // вместо `towers[a.tower].cost`): цены прототипов разные — 100, 120, 140 и 90 при капитале 300
    // (D9, D253), — и в игре такой дефект молча берёт за тучную клетку цену макрофага. Вторая
    // постройка закрывает заодно и накопительность остатка: списания обязаны складываться.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const content = diskContent();
    const biome = pickBiome(content.biomes);
    const field = new Container();
    let wiring: BootstrapWiring | undefined;

    await act(async () => {
      await bootstrap({
        // Стуб той же формы, что и в проверке раскладки выше: `resize` объявлен с параметрами, иначе
        // приведение к `RenderApp` не проходит по арности.
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    expect(wiring, 'проводка фазы строительства собрана до монтирования панели').toBeDefined();
    const { store, dispatch, layout } = wiring as BootstrapWiring;

    // Старт — капитал D9 целиком и ПУСТОЕ поле: башен игроку не дарят, он покупает их сам (D253).
    expect(store.get().atp).toBe(content.tuning.economy.startAtp);
    expect(layout.towers, 'на старте расстановка пуста').toHaveLength(0);
    const towersBefore = layout.towers.length;

    // 1. Успешная постройка: башня встала, и остаток АТФ УМЕНЬШИЛСЯ ровно на её цену.
    const tower = 'tower:macrophage';
    const [cell, secondCell, thirdCell] = buildableCells(biome, 3);
    await act(async () => {
      dispatch({ type: 'build', tower, cell });
    });

    expect(layout.towers, 'башня добавлена в расстановку').toHaveLength(towersBefore + 1);
    expect(store.get().atp, 'списана цена именно этой башни').toBe(
      content.tuning.economy.startAtp - content.towers[tower].cost,
    );
    expect(store.get().refusal, 'успешная постройка тоста не оставляет').toBeNull();
    // Новая башня доехала до сцены: слой перерисован, силуэтов на один больше.
    expect(field.children).toHaveLength(1 + towersBefore + 1);
    // Порядок детей — контракт перекрытия, а не деталь раскладки: плитки ложатся первыми, силуэт
    // башни поверх них. Перенос `addChild(tiles)` под `drawTowers` длины слоя не меняет, а на экране
    // прячет башню под картой поля. Стоит силуэт в центре своей клетки — полклетки в обеих
    // координатах от её угла.
    const silhouette = field.children[field.children.length - 1];
    expect(
      [silhouette.position.x, silhouette.position.y],
      'силуэт башни — в центре той клетки, куда пришло действие',
    ).toEqual([((cell % biome.width) + 0.5) * CELL_PX, (Math.floor(cell / biome.width) + 0.5) * CELL_PX]);

    // 2. Вторая постройка ДРУГОЙ ценой: списывается цена построенной башни, а не одна и та же на
    // весь арсенал, и остатки складываются.
    const second = 'tower:mast_cell';
    expect(content.towers[second].cost, 'вторая башня стоит иначе — иначе подмена ненаблюдаема').not.toBe(
      content.towers[tower].cost,
    );
    // Выбор перед покупкой: D257 снимает его не со всякой покупки, а только с той, после которой
    // выбранная башня перестала быть по карману. Здесь тучная клетка (90) остаётся по карману и
    // после списания, и выбор обязан уцелеть — без этой половины зелёным осталось бы «снимать
    // выбор всегда».
    await act(async () => {
      store.set({ selectedTower: second });
    });

    await act(async () => {
      dispatch({ type: 'build', tower: second, cell: secondCell });
    });

    expect(layout.towers, 'вторая башня добавлена в расстановку').toHaveLength(towersBefore + 2);
    expect(store.get().selectedTower, 'выбор, оставшийся по карману, покупку переживает').toBe(second);
    expect(layout.towers[towersBefore + 1].type, 'встала именно та башня, которую просили').toBe(second);
    expect(store.get().atp, 'списаны обе цены, каждая своя').toBe(
      content.tuning.economy.startAtp - content.towers[tower].cost - content.towers[second].cost,
    );

    // 3. Отказ ядра: в сторе КЛЮЧ §5.2, расстановка и остаток не тронуты (D253 — дохода нет, но и
    // списания за отвергнутую постройку тоже).
    const spent = store.get().atp;
    await act(async () => {
      dispatch({ type: 'build', tower, cell: firstWallCell(biome) });
    });

    expect(store.get().refusal, 'ключ пространства ui.*, а не текст').toBe('ui.build.path_blocked');
    expect(store.get().atp, 'отвергнутая постройка остаток не трогает').toBe(spent);
    expect(layout.towers, 'отвергнутая постройка расстановку не меняет').toHaveLength(towersBefore + 2);

    // 4. «Готов»: ветвь расстановку не меняет, значит и списывать ей нечего.
    await act(async () => {
      dispatch({ type: 'ready' });
    });

    expect(store.get().atp, 'ready остаток не трогает').toBe(spent);
    expect(store.get().refusal, 'ready снимает прошлый отказ').toBeNull();
    expect(layout.towers).toHaveLength(towersBefore + 2);

    // 5. D257: выбор, переставший быть по карману, снимается ТЕМ ЖЕ `set`, что списывает цену.
    // Остаток здесь 110 (300 − 100 − 90): макрофаг за 100 ещё по карману, а после покупки тучной
    // клетки за 90 — уже нет. Проверяется один снимок: промежуточного состояния «денег меньше цены,
    // а выбор ещё стоит» не существует, иначе призрак успел бы нарисоваться поверх него.
    const lost = 'tower:macrophage';
    expect(content.towers[lost].cost, 'выбранная башня по карману ДО покупки').toBeLessThanOrEqual(spent);
    await act(async () => {
      store.set({ selectedTower: lost });
    });

    await act(async () => {
      dispatch({ type: 'build', tower: second, cell: thirdCell });
    });

    expect(store.get().atp, 'списана цена третьей башни').toBe(spent - content.towers[second].cost);
    expect(content.towers[lost].cost, 'и выбранная башня стала дороже остатка').toBeGreaterThan(store.get().atp);
    expect(store.get().selectedTower, 'выбор дороже нового остатка снят').toBeNull();

    vi.unstubAllGlobals();
  });

  it('тост отказа гаснет через полторы секунды §14.2, и новый отказ берёт свой срок', async () => {
    // На плейтесте «Путь перекрыт» провисел двенадцать волн: снимало отказ только успешное
    // действие или выбор башни в магазине, а §14.2 даёт ему полторы секунды. День 6 положил над
    // той же точкой экрана заголовки «МАГАЗИН» и «ПРЕВЬЮ МУТАЦИЙ», и чёрный текст лёг прямо на них.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const content = diskContent();
    const biome = pickBiome(content.biomes);
    let wiring: BootstrapWiring | undefined;
    vi.useFakeTimers();
    try {
      await act(async () => {
        await bootstrap({
          createRender: (): Promise<RenderApp> =>
            Promise.resolve({
              app: tickerStub(),
              field: new Container(),
              resize: (): void => {},
            } as unknown as RenderApp),
          onWired: (w: BootstrapWiring): void => {
            wiring = w;
          },
        });
      });
      const { store, dispatch } = wiring as BootstrapWiring;
      const wall = firstWallCell(biome);
      // Число взято из §14.2 («отказ — красная подсветка разорванного пути 1,5 с и тост «Путь
      // перекрыт»»), а НЕ импортировано из `main.ts`: общая константа двигалась бы вместе с кодом,
      // и подсадка «срок в ноль» осталась бы зелёной.
      const REFUSAL_MS = 1500;

      await act(async () => {
        dispatch({ type: 'build', tower: 'tower:macrophage', cell: wall });
      });
      expect(store.get().refusal, 'отказ показан').toBe('ui.build.path_blocked');

      // За миг до срока тост ещё стоит: без этой половины проверка зелена и на таймере в ноль
      // миллисекунд, то есть на тосте, которого игрок не успевает прочитать.
      await act(async () => {
        vi.advanceTimersByTime(REFUSAL_MS - 1);
      });
      expect(store.get().refusal, 'до срока §14.2 тост стоит').toBe('ui.build.path_blocked');

      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(store.get().refusal, 'на сроке §14.2 тост снят').toBeNull();

      // Второй отказ берёт СВОЙ срок, а не доживает чужой: таймер перезаводится, иначе два
      // одинаковых отказа подряд гасли бы по часам первого.
      await act(async () => {
        dispatch({ type: 'build', tower: 'tower:macrophage', cell: wall });
        vi.advanceTimersByTime(REFUSAL_MS - 1);
        dispatch({ type: 'build', tower: 'tower:macrophage', cell: wall });
        vi.advanceTimersByTime(REFUSAL_MS - 1);
      });
      expect(store.get().refusal, 'новый отказ отсчитывает полторы секунды заново').toBe('ui.build.path_blocked');
    } finally {
      vi.useRealTimers();
    }
  });

  it('вне фазы строительства расстановка заморожена: отказ тостом, остаток цел, магазин только показывает', async () => {
    // «Готов» замораживает расстановку — столп P-A и контракт T-0.6.4. Без охраны расстановка
    // расходится НАДВОЕ и молча: `startWave` уносит `layout` в Worker копией, поэтому построенная
    // во время волны башня в бой не попадает, а в сообщение `evolve` уезжает ЖИВОЙ `layout` — и
    // эволюция оценивает расстановку, которой бой не видел. Игрок при этом платит.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const content = diskContent();
    const field = new Container();
    let wiring: BootstrapWiring | undefined;
    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    const { store, dispatch, layout, run } = wiring as BootstrapWiring;
    const [cell, otherCell] = buildableCells(pickBiome(content.biomes), 2);
    const atpBefore = store.get().atp;
    const towersBefore = layout.towers.length;

    // Все четыре фазы, кроме `build`: волна, отчёт и оба конечных состояния. Поражение здесь не
    // формальность — именно в нём магазин оставался рабочим и АТФ списывался у мёртвого забега.
    for (const state of ['wave', 'report', 'victory', 'defeat'] as const) {
      await act(async () => {
        store.set({ run: { ...run.model, state }, refusal: null });
      });

      await act(async () => {
        dispatch({ type: 'build', tower: 'tower:macrophage', cell });
      });

      expect(store.get().refusal, `фаза ${state}: отказ назван ключом словаря`).toBe('ui.toast.build_phase_only');
      expect(layout.towers, `фаза ${state}: расстановка не тронута`).toHaveLength(towersBefore);
      expect(store.get().atp, `фаза ${state}: остаток цел`).toBe(atpBefore);

      // Магазин вне строительства открывает сведения башни (D288), но размещения нет: подробности
      // говорят «Строить можно между волнами», а строка состояния не обещает постройки.
      const shop = [...document.querySelectorAll<HTMLButtonElement>('#panel .shop__item')];
      expect(shop.length, `фаза ${state}: магазин на месте`).toBe(4);
      act(() => {
        shop[0].click();
      });
      expect(element('#panel').textContent, `фаза ${state}: сведения башни без размещения`).toContain(
        ru['ui.detail.tower_wait'],
      );
      expect(element('#hud [data-hud="status"]').textContent, `фаза ${state}: размещения нет`).not.toContain(
        t('ui.status.placing', { tower_name: 'tower:macrophage' }),
      );
      act(() => {
        shop[0].click();
      });
    }

    // И обратно: в фазе строительства всё работает, иначе охрана заперла бы игру целиком.
    await act(async () => {
      store.set({ run: { ...run.model, state: 'build' }, refusal: null });
    });
    await act(async () => {
      dispatch({ type: 'build', tower: 'tower:macrophage', cell: otherCell });
    });
    expect(store.get().refusal, 'в фазе строительства отказа нет').toBeNull();
    expect(layout.towers, 'башня встала').toHaveLength(towersBefore + 1);
  });

  it('оболочка по умолчанию — «Слои» (D298); `?shell=plain` — без слоёв, `?shell=rigid` — отладка', () => {
    const flags = (search: string): [boolean, boolean] => {
      const f = resolveFlags(search, false);
      return [f.layers, f.rigid];
    };
    expect(flags(''), 'без флага — «Слои»').toEqual([true, false]);
    expect(flags('?shell=layers'), 'прежний флаг слоёв — то же умолчание').toEqual([true, false]);
    expect(flags('?shell=plain'), 'прежний вид без слоёв — для сравнения').toEqual([false, false]);
    expect(flags('?shell=rigid'), '«Жёсткость» — поверх слоёв').toEqual([true, true]);
    // «Меньше движения»: адрес сильнее системной настройки.
    expect(resolveFlags('?reduced=0', true).reduced).toBe(false);
    expect(resolveFlags('', true).reduced).toBe(true);
  });

  it('сид забега приходит из адреса страницы, а негодная запись заменяется выбранным', () => {
    // §12.6: сид записывается восемью hex — той же записью, что челлендж `antigen://seed/<hex>`,
    // и `?seed=` дня 6 повторяет её знак в знак. Разбор идёт в Int32 (§17.3): старший бит
    // поднимается на каждом втором сиде, и `parseInt` без приведения отдал бы число за пределами
    // диапазона — сид, которого ядро не примет.
    expect(resolveSeed('?seed=0A7F19C2')).toBe(0x0a7f19c2);
    expect(resolveSeed('?seed=ffffffff'), 'регистр записи любой, результат — Int32').toBe(-1);

    // Негодная запись равна её отсутствию: сид, который игрок не повторит, забегу не годится.
    // Выбор при этом идёт ВНЕ ядра — `Math.random` и `Date` §17.2 запрещает всему `packages/core`.
    const chosen = 0xdeadbeef;
    vi.stubGlobal('crypto', {
      getRandomValues: (words: Uint32Array): Uint32Array => {
        words[0] = chosen;
        return words;
      },
    });

    // Список закрыт с ОБЕИХ сторон: записи короче восьми знаков ловят потерянный `^`-якорь,
    // длиннее — потерянный `$`. Без последних `?seed=0A7F19C2FF` проходил бы разбор, а
    // `parseInt(…) | 0` молча срезал бы старшие разряды: забег шёл бы на другом сиде, HUD печатал
    // бы усечённый, и челлендж-ссылка воспроизводила бы не тот забег (§12.6).
    for (const search of [
      '',
      '?record=1',
      '?seed=',
      '?seed=xyz',
      '?seed=0A7F19',
      '?seed=0A7F19C2FF',
      '?seed=zz0A7F19C2',
    ]) {
      expect(resolveSeed(search), `негодный адрес «${search}» — сид выбирается при загрузке`).toBe(chosen | 0);
    }

    vi.unstubAllGlobals();
  });

  it('bootstrap поднимает HUD и печатает в нём каждый снимок забега', async () => {
    // Без этой проверки проводка HUD не держится ничем: `hud.test.tsx` монтирует его сам и про
    // точку входа не знает, поэтому и непоставленный `mountHud`, и подписка, печатающая снимок
    // только в фазе `build`, остаются зелёными на всём наборе.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    // Сид задаётся адресом страницы — тем самым способом, которым его задаёт спек T-0.6.6.
    const search = window.location.search;
    window.history.replaceState(null, '', '?seed=0A7F19C2');

    const content = diskContent();
    const field = new Container();
    let wiring: BootstrapWiring | undefined;

    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    // Полосы D288 подняты целиком: недостающий узел означает значение, которого игрок не увидит
    // никогда, а найти его больше негде — разметку HUD собирает только `mountHud`.
    for (const name of ['atp', 'wave', 'generation', 'core', 'seed', 'time', 'status', 'ready']) {
      expect(document.querySelector(`#hud [data-hud="${name}"]`), `в слое #hud нет узла ${name}`).not.toBeNull();
    }

    // Снимок забега доехал до полосы: номер волны — первый, число волн — из ручек (§18.5), остаток
    // АТФ — стартовый капитал (D9), сид — тот, что стоял в адресе.
    expect(hudText('wave')).toBe(t('ui.hud.value.wave', { wave: 1, waves: content.tuning.run.waves }));
    expect(hudText('core')).toBe(t('ui.hud.value.core', { hp: content.tuning.run.coreHp }));
    expect(hudText('atp')).toBe(t('ui.hud.value.atp', { atp: content.tuning.economy.startAtp }));
    expect(hudText('seed'), 'сид забега — из `?seed=` адреса страницы').toBe(t('ui.hud.seed', { seed: '0A7F19C2' }));

    const { store, run, dispatch } = wiring as BootstrapWiring;
    expect(run.model.masterSeed, 'тот же сид лежит в снимке забега').toBe(0x0a7f19c2);
    expect(store.get().run, 'снимок забега уехал в стор').not.toBeNull();

    // Остаток АТФ на полосе — ЖИВОЕ значение из стора, а не стартовый капитал из ручек. На старте
    // эти два источника совпадают, поэтому сверка выше одна зелена и у подписки, печатающей
    // `tuning.economy.startAtp`: «АТФ 118» вайрфрейма §14.2 при таком дефекте застывает и не
    // меняется ни от покупки, ни от отказа. Тратится настоящей проводкой (D253), а не `set` в
    // стор: платит за башню именно `dispatch`.
    const tower = 'tower:macrophage';
    const [cell] = buildableCells(pickBiome(content.biomes), 1);
    await act(async () => {
      dispatch({ type: 'build', tower, cell });
    });
    const left = store.get().atp;
    expect(left, 'покупка изменила остаток — иначе источники по-прежнему неразличимы').not.toBe(
      content.tuning.economy.startAtp,
    );
    expect(hudText('atp'), 'остаток АТФ на полосе — из стора').toBe(t('ui.hud.value.atp', { atp: left }));

    // Отчёт: «⟳ Штамм готовится…» — в строке состояния нижней полосы (D288). Подписка, печатающая
    // только фазу `build`, не покажет её игроку ни разу.
    const report: RunModel = { ...run.model, state: 'report', evolving: true };
    await act(async () => {
      store.set({ run: report });
    });
    expect(hudText('status')).toContain(t('ui.report.strain_pending'));
    // «Готов» в отчёте заперт, в строительстве живой.
    expect((element('#hud [data-hud="ready"]') as HTMLButtonElement).disabled, 'в отчёте «Готов» заперт').toBe(true);

    // И обратно в `build`: строка гаснет, «Готов» отпирается.
    await act(async () => {
      store.set({ run: { ...report, state: 'build', evolving: false } });
    });
    expect(hudText('status')).not.toContain(t('ui.report.strain_pending'));
    expect((element('#hud [data-hud="ready"]') as HTMLButtonElement).disabled, 'в строительстве «Готов» живой').toBe(
      false,
    );

    window.history.replaceState(null, '', search === '' ? '/' : search);
    vi.unstubAllGlobals();
  });

  it('bootstrap подаёт счётчику кадров окно фоновой эволюции, а не соседнее', async () => {
    // Счётчик сам по себе проверен (`frame-stats.test.ts`), но его ПРОВОДКА — нет, и спек полного
    // забега её не видит: свидетельство (4) критерия T-0.6.6 читает «кадров больше нуля», а
    // ненулевая сводка получается при любом окне — при перепутанном, при инвертированном
    // (`markEvolving(!evolving)`) и при открытом на весь забег. Здесь окно проверяется с обеих
    // сторон: кадры фазы `build` в сводку не идут, кадры отчёта идут, после прихода поколения счёт
    // снова стоит.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const ticker = drivenTicker();
    const field = new Container();
    let wiring: BootstrapWiring | undefined;

    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: ticker.app,
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    const stats = window.__antigen?.frameStats;
    expect(stats, 'точка входа публикует сводку счётчика кадров').toBeDefined();
    const { store, run } = wiring as BootstrapWiring;

    // Забег начинается фазой `build` (§4.2): окно закрыто, и кадры игрока счётчику не принадлежат.
    expect(store.get().run?.evolving, 'на старте фоновой эволюции нет').toBe(false);
    ticker.frame(20);
    ticker.frame(50);
    expect(stats?.frames, 'кадры вне окна эволюции не считаются').toBe(0);

    // Отчёт поднимает флаг (§4.4) — и ровно это значение обязано доехать до счётчика.
    await act(async () => {
      store.set({ run: { ...run.model, state: 'report', evolving: true } });
    });
    ticker.frame(20);
    ticker.frame(10);
    expect(stats?.frames, 'кадры окна фоновой эволюции посчитаны').toBe(2);
    expect(stats?.worstMs, 'самый долгий кадр окна измерен').toBe(20);

    // Промах дедлайна выпускает забег в `build` с ПОДНЯТЫМ флагом (§8.12) — и это единственный
    // случай, который отличает окно от состояния `report`. Без него подсадка «мерить по состоянию»
    // проходит весь пакет зелёной: во всех прочих снимках флаг и состояние совпадают, а кадры,
    // которые эволюция делит с игроком, — как раз те, ради которых счётчик и заведён.
    await act(async () => {
      store.set({ run: { ...run.model, state: 'build', evolving: true } });
    });
    ticker.frame(30);
    expect(stats?.frames, 'счёт идёт по флагу, а не по состоянию отчёта').toBe(3);
    expect(stats?.worstMs, 'и худший кадр обновился в том же окне').toBe(30);

    // Поколение пришло, окно закрылось: накопленное цело, новые кадры в сводку не идут.
    await act(async () => {
      store.set({ run: { ...run.model, state: 'build', evolving: false } });
    });
    ticker.frame(50);
    expect(stats?.frames, 'после окна счёт стоит').toBe(3);
    expect(stats?.worstMs, 'кадр вне окна в сводку не попал').toBe(30);

    // Свидетельство (3) критерия дня: хук печатает число ПОСЧИТАННЫХ поколений, а не номер
    // текущего. Сдвиг на единицу сделал бы зелёной сборку, где эволюция не считала ни разу.
    await act(async () => {
      store.set({ run: { ...run.model, generation: 7 } });
    });
    expect(window.__antigen?.run?.generations, 'поколений посчитано на одно меньше номера').toBe(6);
    await act(async () => {
      store.set({ run: { ...run.model, generation: 1 } });
    });
    expect(window.__antigen?.run?.generations, 'у стартовой популяции посчитано ноль').toBe(0);

    vi.unstubAllGlobals();
  });

  it('постройка в долг не проходит: воронка молча её не принимает, хук отвечает своим кодом (D253)', async () => {
    // Бюджет проверяла только панель: хук оснастки звал `dispatch` напрямую, и сценарий строил в долг
    // (АТФ уходил в минус). Теперь бюджет держит сама воронка, а хук отдаёт код, по которому сценарий
    // видит отказ. Тоста нет: интерфейс такой постройки не предлагает, и строки для неё в §14 нет.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const content = diskContent();
    const biome = pickBiome(content.biomes);
    let wiring: BootstrapWiring | undefined;
    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field: new Container(),
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });
    const { store, dispatch, layout } = wiring as BootstrapWiring;
    const cells = buildableCells(biome, 4);
    // 300 АТФ: макрофаг (100) — через хук, как строит сценарий, нейтрофил (120) — воронкой; остаётся 80
    let verdict: string | null = 'не звали';
    await act(async () => {
      verdict = window.__antigen?.run?.build({ type: 'build', tower: 'tower:macrophage', cell: cells[0] }) ?? null;
    });
    expect(verdict, 'доступная постройка через хук проходит, как прежде').toBeNull();
    await act(async () => {
      dispatch({ type: 'build', tower: 'tower:neutrophil', cell: cells[1] });
    });
    const atp = store.get().atp;
    expect(atp).toBe(content.tuning.economy.startAtp - 220);
    expect(content.towers['tower:complement'].cost, 'проверке нужна башня дороже остатка').toBeGreaterThan(atp);
    expect(layout.towers).toHaveLength(2);

    // воронка: в долг — ни башни, ни списания, ни тоста
    await act(async () => {
      dispatch({ type: 'build', tower: 'tower:complement', cell: cells[2] });
    });
    expect(layout.towers, 'постройка в долг расстановку не меняет').toHaveLength(2);
    expect(store.get().atp, 'остаток цел').toBe(atp);
    expect(store.get().refusal, 'тоста для недоступной постройки нет').toBeNull();

    // хук: тот же отказ, но с кодом — сценарий его видит
    await act(async () => {
      verdict = window.__antigen?.run?.build({ type: 'build', tower: 'tower:complement', cell: cells[3] }) ?? null;
    });
    expect(verdict, 'хук отвечает кодом отказа оснастки').toBe('hook.unaffordable');
    expect(layout.towers).toHaveLength(2);
    expect(store.get().atp).toBe(atp);
    vi.unstubAllGlobals();
  });

  it('bootstrap доносит выбранную среду ядра до хука неизменной', async () => {
    // Свидетельство (2) критерия T-0.6.6 («`run.mode` равен `worker`») в спеке самоподтверждающееся:
    // он сравнивает поле хука с литералом, а не с наблюдаемой величиной. Проводку держит эта
    // проверка: хук обязан печатать `mode` СНИМКА забега, а не своё решение о среде. Под jsdom
    // глобала `Worker` нет вовсе, поэтому `createCoreClients()` выбирает `fallback` — это и есть
    // независимая величина, с которой сверяется хук.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const field = new Container();
    let wiring: BootstrapWiring | undefined;

    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    const { store, run } = wiring as BootstrapWiring;
    expect(typeof Worker, 'под jsdom глобала Worker нет — забег считает срезами главного потока').toBe('undefined');
    expect(store.get().run?.mode, 'выбор среды сделал createCoreClients').toBe('fallback');
    expect(window.__antigen?.run?.mode, 'хук печатает mode снимка забега, а не свой литерал').toBe(
      store.get().run?.mode,
    );

    // Второе значение приезжает снимком: подмена, всегда печатающая `fallback`, краснеет здесь.
    await act(async () => {
      store.set({ run: { ...run.model, mode: 'worker' } });
    });
    expect(window.__antigen?.run?.mode, 'снимок со средой worker доехал до хука неизменным').toBe('worker');

    vi.unstubAllGlobals();
  });

  it('сообщение error обоих клиентов доезжает до списка сбоев неизменным', () => {
    // Свидетельство «ошибок протокола §17.7 за забег нет» самоподтверждающееся: спек сравнивает
    // пустой список с пустым, и одинаково зелен при рабочей записи и при наблюдателе, который не
    // пишет ничего. Проводку держит эта проверка.
    //
    // Слушается САМО сообщение, а не отказ промиси: `acceptError` роняет только то, что сейчас в
    // полёте, поэтому `error`, пришедший, когда в полёте нет ничего, отказом не наблюдается вовсе —
    // а «Грабли» карточки требуют проверять именно сообщение, потому что консоль страницы слепа ко
    // всему, что случилось внутри воркера.
    const evo = createFakeClient();
    const sim = createFakeClient();
    const seen: string[] = [];
    const clients = watchCoreErrors({ evo, sim, mode: 'fallback' }, (message) => seen.push(message));

    expect(clients.evo, 'наблюдатель не подменяет клиента — он только подписывается').toBe(evo);
    expect(clients.sim).toBe(sim);
    expect(clients.mode, 'выбор среды сквозь наблюдателя проходит неизменным').toBe('fallback');

    // Оба клиента пары, а не только `evo`: сбой лок-степа теряется так же тихо.
    evo.fireError('evolve: конвейер упал');
    sim.fireError('stepWave: волна не начата');
    expect(seen, 'оба сообщения записаны дословно и в порядке прихода').toEqual([
      'evolve: конвейер упал',
      'stepWave: волна не начата',
    ]);
  });

  it('нажатие «Готов» в HUD доходит до забега — провод целиком, а не половина', async () => {
    // Единственное, ради чего кнопка и заведена. Половина провода — «`mountHud` зовёт `onReady`» —
    // проверена в hud.test.tsx со своим спаем; вторая, «`onReady` точки входа зовёт `run.ready()`»,
    // не проверялась ничем: пустое тело обработчика проходило и `typecheck`, и весь набор, и спек
    // полного забега (он заказывает волны хуком, а по узлу кнопки не кликает ни разу).
    //
    // Ждать волну не нужно: `ready()` применяет переход СИНХРОННО, до первого `await`, — значит
    // состояние `wave` в сторе и есть доказательство того, что нажатие дошло.
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    stubContentFetch();

    const field = new Container();
    let wiring: BootstrapWiring | undefined;
    await act(async () => {
      await bootstrap({
        createRender: (): Promise<RenderApp> =>
          Promise.resolve({
            app: tickerStub(),
            field,
            resize: (): void => {},
          } as unknown as RenderApp),
        onWired: (w: BootstrapWiring): void => {
          wiring = w;
        },
      });
    });

    const { store } = wiring as BootstrapWiring;
    const button = element('#hud [data-hud="ready"]') as HTMLButtonElement;
    expect(store.get().run?.state, 'забег ждёт игрока в фазе строительства').toBe('build');
    expect(button.disabled, 'и кнопка живая').toBe(false);

    act(() => {
      button.click();
    });

    expect(store.get().run?.state, 'нажатие дошло до забега: волна началась').toBe('wave');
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
