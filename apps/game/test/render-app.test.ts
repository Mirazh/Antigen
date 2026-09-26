/**
 * T-0.5.1 · каркас `apps/game`: постановка поля в раскладку окна (D288) и проводка `createRenderApp`.
 *
 * Настоящий `Application` здесь не поднимается ни разу: под jsdom `Application.init()` падает с
 * «CanvasRenderer is not yet implemented» («Грабли» T-0.5.3). Но не поднимать его и не исполнять
 * `createRenderApp` — разные вещи: на месте конструктора стоит стуб (`RenderHost`), и тело функции
 * проходит целиком. Без него зелёными оставались перестановка сторон биома в `resize` и второй
 * `resolution` поверх `buildAppOptions` — обе чистые функции при этом считали правильно, а портилась
 * передача.
 *
 * Эталонные значения взяты из документов, а не посчитаны рядом с проверкой: размеры поля — §14.3
 * (24×16 и 28×16 клеток при базовых 32 px/клетка). Прямоугольник поля в окне считает раскладка D288
 * (`ui/layout.ts`), её числа проверяет `ui-state.test.ts`; здесь — только то, что сцена и рендерер
 * встают в этот прямоугольник.
 */
import type { BiomeData } from '@antigen/core';
import type { Application, ApplicationOptions } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';

import type { LayerHost, ResizableRenderer, ScalableStage } from '../src/render/app';
import {
  attachLayers,
  buildAppOptions,
  createRenderApp,
  FIELD_LAYERS,
  fieldResolution,
  placeField,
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
      position: {
        set(x: number, y: number): void {
          calls.push(['position', x, y]);
        },
      },
      scale: {
        set(value: number): void {
          calls.push(['scale', value]);
        },
      },
    },
    renderer: {
      resize(width: number, height: number, resolution?: number): void {
        calls.push(['resize', width, height, resolution]);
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
  it('разрешение канваса не превышает трёх (D288)', () => {
    // Поле растёт вместе с окном без потолка 1,0 (D288), и тонкие линии тел на экране с плотностью 3
    // при прежнем потолке 2 мылились. Выше трёх растёт только счёт пикселей.
    expect(fieldResolution(1)).toBe(1);
    expect(fieldResolution(1.5)).toBe(1.5);
    expect(fieldResolution(2)).toBe(2);
    expect(fieldResolution(3)).toBe(3);
    expect(fieldResolution(4)).toBe(3);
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
    expect(buildAppOptions(canvas, biome, 3).resolution).toBe(3);
    // Голый dpr дал бы 4: выше трёх растёт только счёт пикселей, а бюджет кадра §17.8 тот же (D288).
    expect(buildAppOptions(canvas, biome, 4).resolution).toBe(3);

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
    // dpr 4 — тот экран, на котором голый `devicePixelRatio` и формула §14.3 (D288) расходятся: 4 против 3.
    vi.stubGlobal('devicePixelRatio', 4);
    const canvas = document.createElement('canvas');
    const { app, calls } = applicationStub();

    const render = await createRenderApp(canvas, BLOODSTREAM, { createApp: () => app });

    expect(render.app).toBe(app);
    // Опции доезжают до рендерера неизменными: `resolution` поверх результата `buildAppOptions`
    // ловится только сверкой объекта целиком.
    expect(calls[0]).toEqual(['init', buildAppOptions(canvas, BLOODSTREAM, 4)]);
    expect((calls[0][1] as Partial<ApplicationOptions>).resolution).toBe(3);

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

  it('resize createRenderApp ставит канвас во всё окно, а сцену — в прямоугольник поля (D288)', async () => {
    const { app, calls } = applicationStub();
    const render = await createRenderApp(document.createElement('canvas'), BLOODSTREAM, { createApp: () => app });
    calls.length = 0;
    vi.stubGlobal('devicePixelRatio', 2);

    // Окно не квадратное и угол поля не на диагонали: перестановка ширины с высотой или x с y видна.
    render.resize({ W: 1280, H: 720, x: 60, y: 80, s: 1.5 });

    expect(calls).toEqual([
      ['position', 60, 80],
      ['scale', 1.5],
      ['resize', 1280, 720, 2],
    ]);
    vi.unstubAllGlobals();
  });

  it('плотность рендерера при постановке поля — та же, что у опций приложения', () => {
    const calls: unknown[] = [];
    const stage: ScalableStage = {
      position: {
        set(x: number, y: number): void {
          calls.push(['position', x, y]);
        },
      },
      scale: {
        set(value: number): void {
          calls.push(['scale', value]);
        },
      },
    };
    const renderer: ResizableRenderer = {
      resize(width: number, height: number, resolution?: number): void {
        calls.push(['resize', width, height, resolution]);
      },
    };

    placeField(stage, renderer, { W: 960, H: 540, x: 8, y: 62, s: 0.75 }, 4);

    expect(calls).toEqual([
      ['position', 8, 62],
      ['scale', 0.75],
      ['resize', 960, 540, 3],
    ]);
  });
});
