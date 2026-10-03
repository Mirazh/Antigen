/**
 * Орган-ядро F по данным игры (D325) — чистая логика без Pixi: что рисовать при этом HP ядра и этих
 * прорывах. Рисует мир (`world.ts`) по ответу `frame`, рисунок — `organ-art.ts`.
 *
 * - Уровень — пороги игры по HP ядра (`organState`, D286); уничтоженный — HP ровно 0, а не округлённая
 *   полоса. Переход в уничтоженный вид — за 0,6 с, один раз; в «меньше движения» — сразу.
 * - Урон долей — от прорывов с последнего полного HP (`lobeDamage`): угол входа — место ядра тела тиком
 *   раньше прорыва. Восстановление HP (`coreHpRestore`) очаги убирает, перенос — сохраняет.
 * - Реакция на прорыв — 0,4 с: вдавливание капсулы у участка контакта ряда тела (`contactAngleF`);
 *   яркий серп — только у прорыва, прошедшего ограничитель (не чаще 2 Гц на сторону, D290). Урон
 *   копится всегда.
 * - Жизнь — фаза дыхания долей; у уничтоженного и в «меньше движения» её нет.
 * Жизнь и реакции — поза сетки органа (`OrganRig`), а не перерисовка: канвы рисуются по состоянию без
 * них (`paint`), и ключ перерисовки — только уровень, урон долей, оседание и плотность растра.
 */
import { organState } from './bodies';
import type { OrganLevel, OrganPaint } from './organ-art';
import { contactAngleF, lobeDamage } from './organ-art';

/** Реакция органа живёт, с. */
export const REACT_S = 0.4;
/** Переход в уничтоженный вид, с. */
export const FALL_S = 0.6;
/** Период жизни органа, с. */
const LIFE_T = 5.3;
/** Урон долей — с шагом 0,01: мельче рисунок не меняется, а перерисовка стоит дорого. */
const LOBE_STEP = 100;

/** Пороги уровней — `presentation.json` (D286). */
export interface OrganThresholds {
  damagedBelowPermille: number;
  criticalAtOrBelowPermille: number;
}

/** Кадр органа: состояние мига, состояние рисунка канв, серпы реакций и ключ перерисовки. */
export interface OrganFrame {
  /** Состояние мига — с жизнью и реакциями: по нему ставится поза сетки. */
  st: OrganPaint;
  /** Состояние рисунка канв — то же без жизни и реакций. */
  paint: OrganPaint;
  /** Яркие серпы: угол участка контакта и сила 0…1. */
  sickles: { a: number; k: number }[];
  /** Ключ рисунка канв: перерисовка — только при его смене. */
  key: string;
}

/** Сторона прорыва для ограничителя: север, юг или восток органа. */
export function breachSide(dx: number, dy: number): 'n' | 's' | 'e' {
  const a = Math.atan2(dy, dx);
  return a < Math.PI / 2 && a > -Math.PI / 2 ? 'e' : a < 0 ? 'n' : 's';
}

/** Орган по данным игры. */
export class OrganModel {
  /** Прорывы с последнего полного HP: угол входа и урон ядру. */
  private log: { a: number; damage: number }[] = [];
  private readonly reactions: { a: number; t0: number; bright: boolean }[] = [];
  private zeroAt: number | null = null;

  /**
   * Прорыв: тело вошло в ядро.
   *
   * @param dx место ядра тела тиком раньше прорыва минус центр органа, px
   * @param dy то же по y
   * @param damage урон ядру
   * @param t0 время показа, с
   * @param bright прорыв прошёл ограничитель вспышек — яркий серп
   */
  onLeak(dx: number, dy: number, damage: number, t0: number, bright: boolean): void {
    if (damage > 0) this.log.push({ a: Math.atan2(dy, dx), damage });
    this.reactions.push({ a: contactAngleF(dx, dy), t0, bright });
  }

  /**
   * Кадр органа.
   *
   * @param hp HP ядра сейчас
   * @param max максимум HP ядра
   * @param th пороги уровней
   * @param P время показа, с
   * @param reduced «меньше движения»
   * @param K плотность растра — входит в ключ перерисовки
   */
  frame(hp: number, max: number, th: OrganThresholds, P: number, reduced: boolean, K: number): OrganFrame {
    const h = Math.max(0, hp);
    const permille = Math.trunc((h * 1000) / max);
    const level: OrganLevel =
      h === 0 ? 'destroyed' : organState(permille, th.damagedBelowPermille, th.criticalAtOrBelowPermille);
    if (h >= max) this.log = [];
    if (h > 0) this.zeroAt = null;
    else if (this.zeroAt === null) this.zeroAt = P;
    const lobes = lobeDamage(this.log, max - h, max).map((x) => Math.round(x * LOBE_STEP) / LOBE_STEP);
    const fall =
      level !== 'destroyed' ? 0 : reduced || this.zeroAt === null ? 1 : Math.min(1, (P - this.zeroAt) / FALL_S);
    const fallQ = Math.round(fall * 20) / 20;
    const hits: { a: number; k: number }[] = [];
    const sickles: { a: number; k: number }[] = [];
    for (let i = this.reactions.length - 1; i >= 0; i--) {
      const r = this.reactions[i];
      const age = P - r.t0;
      if (age > REACT_S) {
        this.reactions.splice(i, 1);
        continue;
      }
      if (age < 0) continue;
      const k = reduced ? 1 : 1 - age / REACT_S;
      hits.push({ a: r.a, k });
      if (r.bright) sickles.push({ a: r.a, k });
    }
    const live = level !== 'destroyed' && !reduced;
    const life = live ? (P / LIFE_T) % 1 : null;
    const amp = level === 'healthy' ? 1 : level === 'damaged' ? 0.6 : 0.3;
    const st: OrganPaint = { level, lobes, life, amp, hits, fall: fallQ };
    const paint: OrganPaint = { level, lobes, life: null, amp, hits: [], fall: fallQ };
    const key = `${level}|${lobes.join(',')}|${fallQ}|${K}`;
    return { st, paint, sickles, key };
  }
}
