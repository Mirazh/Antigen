/**
 * T-0.5.1 · каркас `apps/game`: арифметика канваса §14.3 и проводка `createRenderApp`.
 *
 * Настоящий `Application` здесь не поднимается ни разу: под jsdom `Application.init()` падает с
 * «CanvasRenderer is not yet implemented» («Грабли» T-0.5.3). Но не поднимать его и не исполнять
 * `createRenderApp` — разные вещи: на месте конструктора стоит стуб (`RenderHost`), и тело функции
 * проходит целиком. Без него зелёными оставались перестановка сторон биома в `resize` и второй
 * `resolution` поверх `buildAppOptions` — обе чистые функции при этом считали правильно, а портилась
 * передача.
 *
 * Эталонные значения взяты из документов, а не посчитаны рядом с проверкой: размеры поля — §14.3
 * (24×16 и 28×16 клеток при базовых 32 px/клетка), доступные ширины — §14.7 (панель 480 px при
 * ширине окна 1280 и 1408).
 */
import type { BiomeData } from '@antigen/core';
import type { Application, ApplicationOptions } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import type { LayerHost, ResizableRenderer, ScalableStage } from '../src/render/app';
import {
  applyFieldSize,
  attachLayers,
  buildAppOptions,
  createRenderApp,
  fieldCanvasSize,
  FIELD_LAYERS,
  fieldResolution,
  fieldScale,
} from '../src/render/app';

/** Биом прототипа: `createRenderApp` смотрит только на стороны поля в клетках. */
const BLOODSTREAM = { id: 'biome:bloodstream', width: 24, height: 16 } as BiomeData;

/**
 * Стуб `Application` со списком вызовов в порядке их поступления.
 *
 * Порядок здесь и есть проверяемое: `init` до слоёв (иначе `app.stage` ещё не существует), слои — в
 * порядке `FIELD_LAYERS`, размер — масштабом на сцену и шириной вперёд в рендерер.
 */
function applicationStub(): { app: Application; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const app = {
    stage: {
      eventMode: 'none',
      addChild(child: unknown): void {
        calls.push(['addChild', child]);
      },
      scale: {
        set(value: number): void {
          calls.push(['scale', value]);
        },
      },
    },
    renderer: {
      resize(width: number, height: number): void {
        calls.push(['resize', width, height]);
      },
    },
    init(options: Partial<ApplicationOptions>): Promise<void> {
      calls.push(['init', options]);
      return Promise.resolve();
    },
  };
  return { app: app as unknown as Application, calls };
}

describe('канвас поля', () => {
  it('масштаб канваса укладывает поле биома в доступную область', () => {
    // Узкая сторона — ширина: 384 / (24 · 32) = 0,5, по высоте влезало бы целиком.
    expect(fieldScale(384, 512, 24, 16)).toBe(0.5);
    // Узкая сторона — высота: 256 / (16 · 32) = 0,5, по ширине влезало бы целиком.
    expect(fieldScale(768, 256, 24, 16)).toBe(0.5);

    // §14.7, строка «≥ 1280»: панель 480 px, полю остаётся 800×512.
    // Без потолка было бы 800 / 768 = 1,0417 — таблица объявляет 1,0.
    expect(fieldScale(800, 512, 24, 16)).toBe(1);
    // Та же строка про `mucosa` (28×16): при 1280 — 0,89, ровно 800 / 896.
    expect(fieldScale(800, 512, 28, 16)).toBeCloseTo(0.89, 2);
    // …и «при ≥ 1408 — 1,0»: 928 / 896 = 1,0357 срезано потолком.
    expect(fieldScale(928, 512, 28, 16)).toBe(1);

    // Потолок держится и на заведомо большом окне: поле не растёт сверх 32 px на клетку.
    expect(fieldScale(4000, 4000, 24, 16)).toBe(1);
  });

  it('разрешение канваса не превышает двух', () => {
    expect(fieldResolution(1)).toBe(1);
    expect(fieldResolution(1.5)).toBe(1.5);
    expect(fieldResolution(2)).toBe(2);
    expect(fieldResolution(3)).toBe(2);
  });

  it('размер канваса равен логическому размеру биома, умноженному на масштаб', () => {
    // Масштаб уезжает на сцену, а канвас обязан ужаться вместе с ней: иначе при масштабе < 1 поле
    // вылезает за свою колонку grid, обрезается, а пустое место вокруг него забирает клики.
    expect(fieldCanvasSize(384, 512, 24, 16)).toEqual({ scale: 0.5, width: 384, height: 256 });
    // Узкая сторона — высота, и ширина канваса считается от того же масштаба.
    expect(fieldCanvasSize(768, 256, 24, 16)).toEqual({ scale: 0.5, width: 384, height: 256 });
    // §14.7, «≥ 1280»: полю остаётся 800×512, масштаб срезан потолком 1,0 — канвас ровно 768×512.
    expect(fieldCanvasSize(800, 512, 24, 16)).toEqual({ scale: 1, width: 768, height: 512 });
    // `mucosa` (28×16) при той же ширине: 800 / 896, канвас — логические 896×512 в том же масштабе.
    const mucosa = fieldCanvasSize(800, 512, 28, 16);
    expect(mucosa.width).toBeCloseTo(28 * 32 * mucosa.scale, 6);
    expect(mucosa.height).toBeCloseTo(16 * 32 * mucosa.scale, 6);
  });

  it('опции приложения берут разрешение у fieldResolution, а не у devicePixelRatio', () => {
    const canvas = document.createElement('canvas');
    const biome = { width: 24, height: 16 };

    // Логический размер сцены от dpr не зависит: 24×16 клеток по 32 px — это 768×512 при любом экране.
    for (const dpr of [1, 2, 3]) {
      const options = buildAppOptions(canvas, biome, dpr);
      expect(options.canvas).toBe(canvas);
      expect(options.width).toBe(768);
      expect(options.height).toBe(512);
    }

    expect(buildAppOptions(canvas, biome, 1).resolution).toBe(1);
    expect(buildAppOptions(canvas, biome, 2).resolution).toBe(2);
    // Голый dpr дал бы 3: на таком экране поле рисуется вдевятеро против логического размера, а
    // бюджет кадра §17.8 тот же самый.
    expect(buildAppOptions(canvas, biome, 3).resolution).toBe(2);

    // Объект целиком, а не четыре выбранных поля: остальные три молчаливы поодиночке. Без
    // `autoDensity` канвас 768×512 при `resolution: 2` получает CSS-размер 1536×1024 и вылезает из
    // своей колонки grid; `backgroundAlpha: 1` закрашивает его чёрным поверх палитры T-0.5.2.
    expect(buildAppOptions(canvas, biome, 2)).toEqual({
      canvas,
      width: 768,
      height: 512,
      resolution: 2,
      autoDensity: true,
      antialias: true,
      backgroundAlpha: 0,
    });
  });

  it('слои поля перечислены снизу вверх', () => {
    // `ANTIGEN_ART.md`, раздел 4.3: шлейф — в отдельном контейнере ПОД слоем существ, чтобы не
    // перекрывать соседей; иконки — над всеми существами сразу.
    expect([...FIELD_LAYERS]).toEqual(['field', 'trails', 'creatures', 'effects', 'icons']);
    // Эффекты «Препарата» — над телами, под иконками (D290): контур взрыва не закрыт скоплением.
    expect(FIELD_LAYERS.indexOf('effects')).toBeGreaterThan(FIELD_LAYERS.indexOf('creatures'));
    expect(FIELD_LAYERS.indexOf('trails')).toBeLessThan(FIELD_LAYERS.indexOf('creatures'));
    expect(FIELD_LAYERS.indexOf('icons')).toBe(FIELD_LAYERS.length - 1);
  });

  it('слои ложатся на сцену в порядке константы, а сцена принимает клики', () => {
    // Стуб вместо `Application`: сама сцена под jsdom не поднимается, а всё, что от неё нужно
    // `attachLayers`, — это `addChild` и `eventMode`. Порядок вызовов и есть порядок отрисовки.
    const added: unknown[] = [];
    const stage: LayerHost = {
      eventMode: 'none',
      addChild(child: unknown): void {
        added.push(child);
      },
    };

    attachLayers(stage, {
      field: 'field',
      trails: 'trails',
      creatures: 'creatures',
      effects: 'effects',
      icons: 'icons',
    });

    // Обход константы в обратную сторону кладёт иконки под поле, а саму константу не трогает.
    expect(added).toEqual(['field', 'trails', 'creatures', 'effects', 'icons']);
    // §14.3, слой 0: без `static` канвас перестаёт получать клики, и постройка T-0.5.7 не работает.
    expect(stage.eventMode).toBe('static');
  });

  it('приложение поднимается на опциях buildAppOptions, и второго разрешения поверх них нет', async () => {
    // dpr 3 — тот экран, на котором голый `devicePixelRatio` и формула §14.3 расходятся: 3 против 2.
    vi.stubGlobal('devicePixelRatio', 3);
    const canvas = document.createElement('canvas');
    const { app, calls } = applicationStub();

    const render = await createRenderApp(canvas, BLOODSTREAM, { createApp: () => app });

    expect(render.app).toBe(app);
    // Опции доезжают до рендерера неизменными: `resolution` поверх результата `buildAppOptions`
    // ловится только сверкой объекта целиком.
    expect(calls[0]).toEqual(['init', buildAppOptions(canvas, BLOODSTREAM, 3)]);
    expect((calls[0][1] as Partial<ApplicationOptions>).resolution).toBe(2);

    vi.unstubAllGlobals();
  });

  it('слои createRenderApp ложатся на сцену теми же контейнерами, что уехали наружу', async () => {
    const { app, calls } = applicationStub();

    const render = await createRenderApp(document.createElement('canvas'), BLOODSTREAM, { createApp: () => app });

    // Сцена собирается после `init` — до него `app.stage` не существует.
    expect(calls.map(([kind]) => kind)).toEqual(['init', 'addChild', 'addChild', 'addChild', 'addChild', 'addChild']);
    // Контейнеры сверяются по ссылке: перестановка полей в возвращаемом объекте кладёт иконки под
    // поле, а `FIELD_LAYERS` при этом остаётся правильной и её тест зелёный.
    expect(calls.slice(1)).toEqual([
      ['addChild', render.field],
      ['addChild', render.trails],
      ['addChild', render.creatures],
      ['addChild', render.effects],
      ['addChild', render.icons],
    ]);
    expect(app.stage.eventMode).toBe('static');
  });

  it('resize createRenderApp считает размер по сторонам своего биома', async () => {
    const { app, calls } = applicationStub();
    const render = await createRenderApp(document.createElement('canvas'), BLOODSTREAM, { createApp: () => app });
    calls.length = 0;

    // Прямоугольны и поле (24×16), и доступная область (384×512): любая перестановка сторон —
    // биома в вызове `fieldCanvasSize` или доступных ширины и высоты в самой стрелке — даёт другой
    // масштаб и другой канвас.
    render.resize(384, 512);

    expect(calls).toEqual([
      ['scale', 0.5],
      ['resize', 384, 256],
    ]);
  });

  it('посчитанный размер уезжает в рендерер шириной вперёд, а масштаб — на сцену', () => {
    const calls: unknown[] = [];
    const stage: ScalableStage = {
      scale: {
        set(value: number): void {
          calls.push(['scale', value]);
        },
      },
    };
    const renderer: ResizableRenderer = {
      resize(width: number, height: number): void {
        calls.push(['resize', width, height]);
      },
    };

    // Прямоугольник, а не квадрат: перепутанные местами стороны дают 256×384 вместо 384×256.
    applyFieldSize(stage, renderer, { scale: 0.5, width: 384, height: 256 });

    expect(calls).toEqual([
      ['scale', 0.5],
      ['resize', 384, 256],
    ]);
  });
});
