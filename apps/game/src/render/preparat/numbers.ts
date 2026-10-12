/**
 * Табло чисел урона выбранного врага — вид E исследования «Башни и бой» (`proto/src/numbers-e.ts`,
 * README, «Числа урона в E»). Чистая логика без Pixi.
 *
 * - Число — фактически снятое HP одним воздействием (лента фактов D325): после защит, не больше
 *   оставшегося. По добивающему числу силу башни не сравнить — это и есть смысл «снято».
 * - Две полосы: удары и горение не складываются никогда. Горение группируется в окне `BURN_WINDOW` от
 *   первого события группы (на ×1 начисления раз в 0,5 с — каждое своим числом, на ×3 — по два-три).
 *   Удары группируются, только когда обе строки полосы заняты: новое событие входит в новейшую
 *   группу, если её размах не больше `MAX_SPAN`; иначе новая группа занимает ряд старейшей, и та уходит
 *   раньше срока. Сумма помечается «Σ».
 * - Ряд назначается группе при рождении и не меняется до её ухода: уход соседа никого не двигает.
 * - Табло копит события само, по одному, в порядке ленты, с мига выбора.
 */
import type { Dmg } from './combat';

/** Жизнь числа после последнего вошедшего события, с реального времени показа. */
export const LIFE_E = 0.75;
/** Окно группы горения от её первого события, с. */
export const BURN_WINDOW = 0.45;
/** Наибольший размах группы ударов (первое → последнее событие), с. */
export const MAX_SPAN = 0.6;
/** Рядов в полосе ударов и в полосе горения. */
export const STRIKE_CAP = 2;
export const BURN_CAP = 1;

export type Lane = 'strike' | 'burn';

/** Событие потери HP выбранного (снято больше нуля). */
export interface LossEvent {
  /** Устойчивый ключ: тик и номер записи в тике. */
  key: string;
  t0: number;
  kind: 'strike' | 'burn';
  /** Тип урона удара; у горения — `null` (источник горения ядро не хранит). */
  dmg: Dmg | null;
  taken: number;
  fatal: boolean;
}

/** Группа на табло. */
export interface Group {
  /** Ключ первого события — устойчивая идентичность подписи. */
  key: string;
  lane: Lane;
  row: number;
  t0: number;
  tLast: number;
  /** Ушла раньше срока (ряд занят новой группой) в этот миг; иначе `null`. */
  cut: number | null;
  sum: number;
  count: number;
  /** Типы урона ударов группы, по порядку появления, без повторов. */
  types: Dmg[];
  fatal: boolean;
}

/** Табло одного выбранного врага. */
export class NumberBoard {
  readonly groups: Group[] = [];
  /** Ключи принятых событий — ни одно не принимается дважды. */
  private readonly accepted = new Set<string>();

  private live(lane: Lane, P: number): Group[] {
    return this.groups.filter((g) => g.lane === lane && g.cut === null && P - g.tLast < LIFE_E - 1e-9);
  }

  /**
   * Принять событие.
   *
   * @param e событие (снято больше нуля)
   */
  add(e: LossEvent): void {
    if (e.taken <= 0 || this.accepted.has(e.key)) return;
    this.accepted.add(e.key);
    const lane: Lane = e.kind;
    const P = e.t0;
    const live = this.live(lane, P);
    const newest = live.length > 0 ? live.reduce((a, b) => (b.t0 > a.t0 ? b : a)) : null;
    const cap = lane === 'burn' ? BURN_CAP : STRIKE_CAP;
    let join: Group | null = null;
    if (newest !== null) {
      if (lane === 'burn' && P - newest.t0 <= BURN_WINDOW + 1e-9) join = newest;
      else if (lane === 'strike' && live.length >= cap && P - newest.t0 <= MAX_SPAN + 1e-9) join = newest;
    }
    if (join !== null) {
      join.sum += e.taken;
      join.count++;
      join.tLast = P;
      join.fatal = join.fatal || e.fatal;
      if (e.dmg !== null && !join.types.includes(e.dmg)) join.types.push(e.dmg);
      return;
    }
    // новая группа: наименьший свободный ряд; полоса занята — ряд старейшей, она уходит раньше срока
    let row = 0;
    while (live.some((g) => g.row === row)) row++;
    if (row >= cap) {
      const oldest = live.reduce((a, b) => (b.t0 < a.t0 ? b : a));
      oldest.cut = P;
      row = oldest.row;
    }
    this.groups.push({
      key: e.key,
      lane,
      row,
      t0: P,
      tLast: P,
      cut: null,
      sum: e.taken,
      count: 1,
      types: e.dmg === null ? [] : [e.dmg],
      fatal: e.fatal,
    });
  }

  /**
   * Видимые группы в миг `P` с возрастом от последнего события.
   *
   * @param P время показа
   */
  visible(P: number): (Group & { age: number })[] {
    return this.groups
      .filter((g) => (g.cut === null || g.cut > P) && P - g.tLast < LIFE_E - 1e-9 && P >= g.t0 - 1e-9)
      .map((g) => ({ ...g, age: P - g.tLast }));
  }

  /** Ничего не видно и не будет — табло можно выбросить. */
  idle(P: number): boolean {
    return this.visible(P).length === 0;
  }

  /**
   * Забыть ушедшие группы: на ряды и показ они уже не влияют.
   *
   * @param P время показа
   */
  prune(P: number): void {
    for (let i = this.groups.length - 1; i >= 0; i--) {
      const g = this.groups[i];
      if ((g.cut !== null && g.cut <= P) || P - g.tLast >= LIFE_E) this.groups.splice(i, 1);
    }
    if (this.accepted.size > 4096) this.accepted.clear();
  }
}
