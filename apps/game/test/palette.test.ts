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
import paletteStainJson from '@antigen/content/data/palette-stain.json';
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
    const { iface, ...pal } = loadPalette(paletteJson);
    // Тона интерфейса вне ролей (D282) — отдельной проверкой ниже: здесь сверяются роли D139.
    expect(iface?.muted).toBe(0x4c515b);
    expect(iface?.focus).toBe(0x0b57d0);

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

describe('палитра «Препарата» (D281, D282)', () => {
  it('роли D139 со своими значениями, тона интерфейса как у infographic и тона живого поля', () => {
    const stain = loadPalette(paletteStainJson);
    const info = loadPalette(paletteJson);
    // Роли — свои: тело врага и акцент «Препарата» (D282).
    expect(stain.enemy).toBe(0xb8124a);
    expect(stain.accent).toBe(0x0e786e);
    expect(stain.oxidative).toBe(0xe08a00);
    // Интерфейс один на любое поле (D282).
    expect(stain.iface).toEqual(info.iface);
    // У живого поля — все шесть групп и метка; у infographic их нет вовсе.
    expect(Object.keys(stain.living ?? {}).sort()).toEqual([
      'blood',
      'cell',
      'effect',
      'field',
      'marker',
      'microbe',
      'organ',
    ]);
    expect(stain.living?.field.lumen).toBe(0xfffcfd);
    expect(stain.living?.organ.base).toBe(0x7a67b8);
    expect(info.living).toBeUndefined();
  });

  it('потерянный тон живого поля и лишний тон интерфейса роняют загрузку с именем поля', () => {
    const raw = paletteStainJson as unknown as Record<string, Record<string, Record<string, unknown>>>;
    const noLumen = { ...raw, living: { ...raw.living, field: { ...raw.living.field, lumen: undefined } } };
    expect(() => loadPalette(noLumen)).toThrow(/living\.field\.lumen/);
    const extra = { ...raw, interface: { ...raw.interface, glow: '#FFFFFF' } };
    expect(() => loadPalette(extra)).toThrow(/interface\. — лишние тона glow/);
  });
});
