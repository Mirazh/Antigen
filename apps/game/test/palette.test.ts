/**
 * T-0.5.2 · палитра `infographic`: одиннадцать ролей D139 и два производных тона.
 *
 * Эталонные HEX выписаны числами и взяты из `ANTIGEN_ART.md`, раздел 2.1 — той самой таблицы,
 * которую канон C22 объявляет сверенной с `docs/art/mockups/palette-infographic.svg`. Пересчитывать
 * их здесь из `palette.json` нельзя: тест, читающий ответ у проверяемого файла, зелен при любой
 * правке файла, а именно цвет тела врага и цвет янтарного сектора разводит D250.
 *
 * Проверяется загрузчик, а не рендер: `Application.init()` под jsdom не поднимается («Грабли»
 * T-0.5.3), поэтому Pixi этот файл не трогает вовсе — `loadPalette` чистая.
 */
import paletteJson from '@antigen/content/data/palette.json';
import { describe, expect, it } from 'vitest';

import { loadPalette } from '../src/render/palette';

/** Файл палитры как словарь: тесты отказа подменяют в нём отдельные ключи. */
const raw = paletteJson as unknown as Record<string, unknown>;

/** Копия файла без одного ключа верхнего уровня. */
function without(key: string): Record<string, unknown> {
  const copy = { ...raw };
  delete copy[key];
  return copy;
}

describe('палитра infographic', () => {
  it('loadPalette отдаёт все одиннадцать ролей числами 0xRRGGBB и оба производных тона', () => {
    const pal = loadPalette(paletteJson);

    // Полное равенство объекту, а не одиннадцать отдельных `expect`: так проверка ловит и
    // двенадцатую роль, появившуюся сверх D139, и потерянный производный тон.
    expect(pal).toEqual({
      // Семь свотчей направления — порядок таблицы ART §2.1 и C22.4.
      bg: 0xf7f4ee,
      tissue: 0xe4dccb,
      ally: 0x1f6fb2,
      enemy: 0xd9532b,
      danger: 0xb3261e,
      ui: 0x1e2430,
      accent: 0x159a8e,
      // Четыре цвета семантического слоя «цвет = тип урона» (GDD §16).
      kinetic: 0x6b7a8c,
      oxidative: 0xe39b1b,
      enzymatic: 0x3f9a4a,
      signal: 0x8e6bc1,
      // Производные тоны, ролями НЕ являющиеся (ART §2.1): стенка из `derived`, тёмный контур
      // врага — тоном роли «UI / текст», а не двенадцатым полем файла.
      wall: 0xb9ae9b,
      enemyDark: 0x1e2430,
    });

    // D250: тело врага и янтарный сектор `oxidative` — разные тона, иначе сектор на теле не
    // читается и семантический слой рушится.
    expect(pal.enemy).not.toBe(pal.oxidative);
    // Подложки панели у `infographic` нет (ART §2.1): поле остаётся пустым, а не молча красится.
    expect(pal.panel).toBeUndefined();

    // Обратная ветка того же поля: у `infographic` её не исполняет ни один файл, поэтому направление
    // с подложкой собирается руками. Без этой пробы ветка ляжет в основание T-0.11.1 непроверенной, а
    // «панель есть» — единственное, чем microscope и pixel-lab отличаются от infographic по палитре.
    const withPanel = { ...raw, derived: { ...(raw.derived as Record<string, unknown>), panel: '#0A1B2C' } };
    // Тон берётся из `derived`, а не из корня файла: поля верхнего уровня — это одиннадцать ролей
    // D139 и ничего больше.
    expect(loadPalette(withPanel).panel).toBe(0x0a1b2c);
    expect(loadPalette(withPanel).wall).toBe(0xb9ae9b);
    expect(loadPalette({ ...raw, panel: '#0A1B2C' }).panel, 'подложка прочитана из корня файла').toBeUndefined();
  });

  it('файл без обязательной роли не грузится', () => {
    for (const role of [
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
    ]) {
      expect(() => loadPalette(without(role)), `роль «${role}» потеряна молча`).toThrow(role);
    }

    // `derived.wall` обязателен так же, как роль: тон стенки есть у всех пяти направлений (ART §2.1).
    expect(() => loadPalette(without('derived'))).toThrow('derived');
    expect(() => loadPalette({ ...raw, derived: {} })).toThrow('wall');

    // Не-HEX проходит мимо схемы только в рукописном объекте, но `loadPalette` обязан падать сам:
    // `parseInt` вернул бы `NaN`, и поле уехало бы в Pixi чёрным цветом без единого сообщения.
    expect(() => loadPalette({ ...raw, accent: 'teal' })).toThrow('accent');
    expect(() => loadPalette({ ...raw, accent: '#159a8e' })).toThrow('accent');
    expect(() => loadPalette(null)).toThrow();

    // Необязательный тон обязателен по форме: раз он в файле есть, он HEX. Иначе `panel: "teal"`
    // доехал бы до Pixi значением `NaN` — чёрной подложкой панели без единого сообщения.
    expect(() => loadPalette({ ...raw, derived: { wall: '#B9AE9B', panel: 'teal' } })).toThrow('panel');
  });
});
