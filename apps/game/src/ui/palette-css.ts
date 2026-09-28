/**
 * Палитра интерфейса в CSS-переменных (D282, D288): цвета DOM-слоёв приходят из файла контента, а не
 * из `layout.css`. Стили ссылаются на `var(--c-*)`, значения ставит точка входа из палитры вида поля.
 *
 * HEX здесь не записан ни один: строка `#RRGGBB` собирается из числа роли палитры.
 */
import type { InterfaceTones, Palette } from '../render/palette';

/** Роли основы палитры, которые читает интерфейс. */
const BASE_ROLES = [
  'bg',
  'ui',
  'accent',
  'ally',
  'danger',
  'enemy',
  'kinetic',
  'oxidative',
  'enzymatic',
  'signal',
] as const;

/**
 * Цвет числом `0xRRGGBB` → запись CSS.
 *
 * @param n цвет
 */
export function cssColor(n: number): string {
  return `#${(n & 0xffffff).toString(16).padStart(6, '0')}`;
}

/**
 * Имя переменной из имени роли: `disabledBg` → `--c-disabled-bg`.
 *
 * @param role имя роли
 */
function varName(role: string): string {
  return `--c-${role.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`;
}

/**
 * Переменные палитры: роли основы, тона интерфейса и у поля «Препарата» — тень листка над тканью.
 *
 * @param pal палитра вида поля
 */
export function paletteVars(pal: Palette): Record<string, string> {
  const out: Record<string, string> = {};
  for (const role of BASE_ROLES) out[varName(role)] = cssColor(pal[role]);
  const iface: InterfaceTones | undefined = pal.iface;
  if (iface !== undefined) {
    for (const [role, value] of Object.entries(iface)) out[varName(role)] = cssColor(value);
  }
  // Тень листка интерфейса над тканью «Препарата» (D322): тон ткани, а не интерфейса.
  const field = pal.living?.field;
  if (field !== undefined) out['--c-tissue-shade'] = cssColor(field.shade);
  return out;
}

/**
 * Поставить переменные палитры на корень документа.
 *
 * @param root корень (`document.documentElement`)
 * @param pal палитра вида поля
 */
export function applyPaletteVars(root: HTMLElement, pal: Palette): void {
  for (const [name, value] of Object.entries(paletteVars(pal))) root.style.setProperty(name, value);
}
