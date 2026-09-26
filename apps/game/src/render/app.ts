/**
 * Приложение PixiJS 8 и слой 0 раскладки §14.3: канвас поля и четыре контейнера над ним.
 *
 * Здесь проходит граница §17.1: Pixi живёт только в `apps/game`, а `packages/core` про него не
 * знает — оттуда сюда приезжает `BiomeData` и больше ничего. Обратной дороги нет вовсе.
 *
 * Арифметика канваса вынесена в две чистые функции, и это не стиль. `Application.init()` не
 * поднимается под jsdom («CanvasRenderer is not yet implemented»), поэтому единственный способ
 * проверить масштаб и разрешение тестом — считать их отдельно от рендерера и отдавать ему готовое
 * число.
 *
 * Чистых функций для этого мало: вся проводка между ними (какие стороны биома уезжают в формулу, что
 * именно приезжает в `init`, в каком порядке ложатся слои) не видна ни одной из них, а ошибка в ней
 * стоит ровно столько же. Поэтому конструктор `Application` приходит параметром `RenderHost` со
 * значением по умолчанию — настоящим: страница зовёт `createRenderApp(canvas, biome)` как прежде, а
 * тест подставляет стуб и наблюдает тело функции целиком.
 */
import type { BiomeData } from '@antigen/core';
import type { ApplicationOptions, EventMode } from 'pixi.js';
import { Application, Container } from 'pixi.js';

/**
 * Базовый размер клетки в CSS-пикселях при масштабе 1,0 (§14.3): `bloodstream` 24×16 клеток — это
 * 768×512 px.
 *
 * Выведен наружу ради `field.ts` (T-0.5.2): в этих же единицах считает координаты всё, что ложится
 * на слои поля, а вторая копия числа разъехалась бы с размером канваса молча — поле осталось бы
 * правильного размера, а плитки уехали бы за его край.
 */
export const CELL_PX = 32;

/**
 * Потолок `renderer.resolution` (§14.3). Выше него растёт только счёт пикселей: на экране с dpr 3
 * поле рисовалось бы вдевятеро против логического размера, а бюджет кадра §17.8 один и тот же.
 */
const MAX_RESOLUTION = 2;

/**
 * Слои поля снизу вверх — порядок `ANTIGEN_ART.md`, раздел 4.3: шлейф идёт под существами, чтобы не
 * перекрывать соседей, иконки поведения — над всеми существами сразу, а не внутри своего существа.
 * Слой `effects` между существами и иконками — эффекты поля «Препарата» (D281, D290): контуры взрывов,
 * попадания, гибель и остатки, дуга прорыва, отметки выбора. Они обязаны лежать над телами: цель
 * взрыва по определению в скоплении, и тела закрывали бы круг.
 *
 * Порядок живёт константой, а не порядком аргументов `addChild`: константа проверяется тестом сама
 * по себе, её обход (`attachLayers`) — на стубе сцены, а сборка целиком — на стубе `Application`
 * (`RenderHost`). Три проверки на один порядок, потому что портится он в трёх разных местах.
 * T-0.5.2 и T-0.5.3 берут отсюда же имя слоя.
 */
export const FIELD_LAYERS = ['field', 'trails', 'creatures', 'effects', 'icons'] as const;

/** Имя слоя поля — одно из `FIELD_LAYERS`. */
export type FieldLayer = (typeof FIELD_LAYERS)[number];

/** Размер канваса поля под доступную область: масштаб сцены и размер рендерера в CSS-пикселях. */
export interface FieldCanvasSize {
  /** Масштаб сцены — `fieldScale` той же доступной области. */
  scale: number;
  /** Ширина канваса в CSS-пикселях: логическая ширина поля, уменьшенная масштабом. */
  width: number;
  /** Высота канваса в CSS-пикселях: логическая высота поля, уменьшенная масштабом. */
  height: number;
}

export interface RenderApp {
  /** Само приложение Pixi: рендерер, сцена и тикер. */
  app: Application;
  /** Плитки поля, башни и барьеры (T-0.5.2). */
  field: Container;
  /** Шлейфы существ, под слоем существ (ART §4.3). */
  trails: Container;
  /** Спрайты патогенов (T-0.5.3). */
  creatures: Container;
  /** Эффекты над телами: взрывы, попадания, гибель, прорыв, отметки выбора (D290, D288). */
  effects: Container;
  /** Иконки поведения над всеми существами (ART §4.3). */
  icons: Container;
  /**
   * Уложить поле в доступную область: пересчитать масштаб и размер канваса.
   *
   * @param availW доступная ширина в CSS-пикселях — окно за вычетом колонки панели §14.3
   * @param availH доступная высота в CSS-пикселях
   */
  resize(availW: number, availH: number): void;
}

/**
 * Масштаб канваса поля — формула §14.3 вместе с потолком 1,0.
 *
 * Потолок обязателен: без него раскладка §14.7 не сходится с формулой — при ширине окна 1280 и
 * панели 480 px полю остаётся 800 px, и `800 / 768` дало бы 1,0417 против объявленного таблицей
 * 1,0. Лишняя ширина остаётся полями вокруг поля, а не растягивает клетку сверх 32 px.
 *
 * @param availW доступная ширина в CSS-пикселях
 * @param availH доступная высота в CSS-пикселях
 * @param cellsW ширина биома в клетках
 * @param cellsH высота биома в клетках
 */
export function fieldScale(availW: number, availH: number, cellsW: number, cellsH: number): number {
  return Math.min(1, Math.min(availW / (cellsW * CELL_PX), availH / (cellsH * CELL_PX)));
}

/**
 * Разрешение рендерера — `min(devicePixelRatio, 2)` того же §14.3.
 *
 * Голый `devicePixelRatio` сюда не подставляется ни в одном месте приложения: на экранах с dpr 3
 * он стоит кадрового бюджета и ничего не добавляет глазу.
 *
 * @param dpr плотность пикселей устройства
 */
export function fieldResolution(dpr: number): number {
  return Math.min(dpr, MAX_RESOLUTION);
}

/**
 * Масштаб и размер канваса под доступную область — вся арифметика `resize` в одном чистом месте.
 *
 * Канвас ужимается вместе со сценой, а не остаётся во весь логический размер: при масштабе < 1 поле
 * иначе вылезает за свою колонку grid и обрезается, а пустое место вокруг него забирает клики.
 *
 * @param availW доступная ширина в CSS-пикселях
 * @param availH доступная высота в CSS-пикселях
 * @param cellsW ширина биома в клетках
 * @param cellsH высота биома в клетках
 */
export function fieldCanvasSize(availW: number, availH: number, cellsW: number, cellsH: number): FieldCanvasSize {
  const scale = fieldScale(availW, availH, cellsW, cellsH);
  return { scale, width: cellsW * CELL_PX * scale, height: cellsH * CELL_PX * scale };
}

/**
 * Опции `Application.init` — отдельно от самого вызова: под jsdom рендерер не поднимается, а опции
 * проверяются как значение, целиком. Что именно из них доезжает до `init`, проверяет отдельный тест
 * на стубе `RenderHost`: второй `resolution` поверх результата этой функции виден только там.
 *
 * @param canvas канвас `#field` из `index.html`
 * @param biome размер поля в клетках
 * @param dpr плотность пикселей устройства (`globalThis.devicePixelRatio`)
 */
export function buildAppOptions(
  canvas: HTMLCanvasElement,
  biome: Pick<BiomeData, 'width' | 'height'>,
  dpr: number,
): Partial<ApplicationOptions> {
  return {
    canvas,
    width: biome.width * CELL_PX,
    height: biome.height * CELL_PX,
    resolution: fieldResolution(dpr),
    // Пересчёт CSS-размера канваса под `resolution` — иначе поле на dpr 2 занимало бы вдвое больше
    // места, чем ему отвели в раскладке.
    autoDensity: true,
    antialias: true,
    backgroundAlpha: 0,
  };
}

/**
 * Всё, что `attachLayers` спрашивает у сцены. Тип структурный, а не `Container`: `Application` под
 * jsdom не поднимается, а со стубом этой формы и перестановка слоёв, и потерянный `eventMode` видны
 * без него.
 */
export interface LayerHost {
  /**
   * Режим событий сцены — §14.3, слой 0. Свойство необязательное — не по вкусу: `Container`
   * наследует его от `FederatedOptions`, где оно объявлено через `?`, и при обязательном поле
   * `app.stage` в эту форму не подходит.
   */
  eventMode?: EventMode;
  /**
   * Положить контейнер слоя на сцену поверх уже положенных.
   *
   * @param child контейнер слоя
   */
  addChild(child: unknown): void;
}

/** Всё, что `applyFieldSize` спрашивает у сцены: масштаб. */
export interface ScalableStage {
  /** Масштаб сцены; `set` одним аргументом ставит его по обеим осям. */
  scale: {
    /**
     * Поставить масштаб по обеим осям.
     *
     * @param value масштаб §14.3
     */
    set(value: number): void;
  };
}

/** Всё, что `applyFieldSize` спрашивает у рендерера: размер канваса. */
export interface ResizableRenderer {
  /**
   * Поставить размер канваса в CSS-пикселях.
   *
   * @param width ширина
   * @param height высота
   */
  resize(width: number, height: number): void;
}

/**
 * Положить четыре слоя на сцену снизу вверх и открыть сцену для кликов.
 *
 * Отдельной функцией, потому что обход константы ошибается молча: `.reverse()` переворачивает
 * `FIELD_LAYERS` (иконки уезжают под поле, а константа при этом остаётся правильной и её тест
 * зелёный), а `eventMode` не `'static'` тихо отключает клики по полю и вместе с ними всю постройку
 * T-0.5.7. Со стороны CSS от того же отказа §14.3 защищает `pointer-events` на `#hud`, со стороны
 * Pixi — эта строка.
 *
 * @param stage сцена приложения (`app.stage`)
 * @param layers контейнеры слоёв по именам `FIELD_LAYERS`
 */
export function attachLayers(stage: LayerHost, layers: Record<FieldLayer, unknown>): void {
  // §14.3, слой 0: клики по полю получает канвас, а координаты Pixi считает сам через
  // `worldTransform` контейнера поля — DOM в этом не участвует.
  stage.eventMode = 'static';
  // Порядок сцены задаёт константа, а не порядок аргументов: см. `FIELD_LAYERS` и ART §4.3.
  for (const layer of FIELD_LAYERS) {
    stage.addChild(layers[layer]);
  }
}

/**
 * Отдать посчитанный размер сцене и рендереру.
 *
 * Тоже шов, а не украшение: перепутанные местами ширина и высота дают канвас 512×768 вместо 768×512,
 * а забытый `scale.set` — поле в логическом размере внутри ужатого канваса. Обе ошибки не роняют ни
 * одного из трёх тестов `fieldCanvasSize`, потому что считает он правильно, а портится передача.
 *
 * @param stage сцена приложения (`app.stage`)
 * @param renderer рендерер приложения (`app.renderer`)
 * @param size масштаб и размер канваса — `fieldCanvasSize`
 */
export function applyFieldSize(stage: ScalableStage, renderer: ResizableRenderer, size: FieldCanvasSize): void {
  // Масштаб живёт на сцене, а не на каждом контейнере: всё, что рисуется дальше, считает
  // координаты в клетках биома и о размере окна не знает.
  stage.scale.set(size.scale);
  renderer.resize(size.width, size.height);
}

/**
 * Всё, что `createRenderApp` берёт у среды, — один конструктор.
 *
 * Шов существует ради тестов, и это не оговорка в его пользу: без него `createRenderApp` под jsdom не
 * исполняется ни разу (`Application.init()` падает на `CanvasRenderer`), и вся проводка между
 * проверенными чистыми функциями остаётся непокрытой.
 */
export interface RenderHost {
  /** Создать приложение Pixi. */
  createApp(): Application;
}

/** Настоящая среда: конструктор `Application` из `pixi.js`. Умолчание третьего параметра. */
export const DEFAULT_RENDER_HOST: RenderHost = {
  createApp: (): Application => new Application(),
};

/**
 * Поднять приложение Pixi на готовом канвасе `#field` и завести четыре контейнера слоёв.
 *
 * Фон канваса остаётся прозрачным: цвет роли «Фон» приходит с палитрой (T-0.5.2), и второго
 * экземпляра HEX в этом файле не заводится.
 *
 * Своей логики здесь не осталось: всё, что можно проверить без `Application`, вынесено в
 * `buildAppOptions`, `attachLayers`, `fieldCanvasSize` и `applyFieldSize`, а эта функция их
 * складывает — но сама сборка тоже проверяется, через `host`.
 *
 * @param canvas канвас `#field` из `index.html`
 * @param biome биом, чьи клетки определяют логический размер сцены
 * @param host среда: конструктор `Application`. Параметр необязательный — контракт карточки требует
 *   вызова двумя аргументами, и страница так его и зовёт
 */
export async function createRenderApp(
  canvas: HTMLCanvasElement,
  biome: BiomeData,
  host: RenderHost = DEFAULT_RENDER_HOST,
): Promise<RenderApp> {
  const app = host.createApp();
  await app.init(buildAppOptions(canvas, biome, globalThis.devicePixelRatio));

  const layers: Record<FieldLayer, Container> = {
    field: new Container(),
    trails: new Container(),
    creatures: new Container(),
    effects: new Container(),
    icons: new Container(),
  };
  attachLayers(app.stage, layers);

  const resize = (availW: number, availH: number): void => {
    applyFieldSize(app.stage, app.renderer, fieldCanvasSize(availW, availH, biome.width, biome.height));
  };

  return { app, ...layers, resize };
}
