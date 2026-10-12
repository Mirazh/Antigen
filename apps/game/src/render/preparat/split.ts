/**
 * Распад дробящегося на виду (D285; ART, раздел 4.5): что показывать через `age` секунд после записи
 * `DEATH`. Одна функция на поле и на страницу фенотипов, чтобы тайминг не разошёлся.
 *
 * Демо играло расхождение долей ДО гибели — сцена знала момент смерти заранее. Игра узнаёт его
 * записью `DEATH` (D130), поэтому весь распад идёт после неё:
 * 1. 0–0,55 с — доли расходятся до касания (расстояние центров 1,2a → 2a), перемычка сужается в точку;
 * 2. дальше передняя доля уходит осколком, задняя за 0,3 с теряет окраску, за 0,5 с сминается и с 0,25 с
 *    за 0,65 с гаснет, без частиц.
 */
import { smooth01 } from './motion';

/** Сколько длится расхождение долей, с. */
export const SEPARATE = 0.55;
/** Сколько гаснет погибшая доля после расхождения, с. */
export const LOBE_FADE = 0.9;

/** Кадр распада. */
export type SplitFrame =
  | { phase: 'separate'; d: number; k: number }
  | { phase: 'lobe'; pale: number; crumple: number; halo: number; fade: number }
  | { phase: 'done' };

/**
 * Кадр распада через `age` секунд после гибели.
 *
 * @param age секунды после записи `DEATH`
 * @param a радиус доли
 * @param k0 доля перемычки у живого тела
 */
export function splitFrame(age: number, a: number, k0: number): SplitFrame {
  if (age < SEPARATE) {
    const q = age / SEPARATE;
    return { phase: 'separate', d: a * (1.2 + 0.8 * smooth01(q)), k: k0 * (1 - smooth01((q - 0.4) / 0.6)) };
  }
  const ts = age - SEPARATE;
  if (ts > LOBE_FADE) return { phase: 'done' };
  const e1 = (v: number, T: number): number => smooth01(v / T);
  return {
    phase: 'lobe',
    pale: 0.8 * e1(ts, 0.3),
    crumple: e1(ts, 0.5),
    halo: 1 - e1(ts, 0.3),
    fade: e1(ts - 0.25, 0.65),
  };
}
