/**
 * Бой глазами поля «Препарата»: записи выстрелов, попаданий и гибели и статусы существ — из журнала
 * ядра (§17.5), без копии формул боя (вид E исследования «Башни и бой»).
 *
 * Модель не знает ни Pixi, ни кадра: её кормит мир на записях журнала и в конце каждого среза, а
 * рисовальщик (`combat-fx.ts`) читает её записи. Позы тел снимает мир в миг события — поэтому
 * гибель и попадание стоят там, где игрок видел тело, даже если тело в этом же тике снято с поля.
 *
 * **Итог попадания — по фактическому результату, а не по тому, кто записан убийцей** (исправление E).
 * Ядро исполняет удары башен по возрастанию слота, урон снимает сразу и клампит HP в ноль, а тело
 * снимает только на шаге смертей (`step.ts`). Запись `DEATH` несёт первую башню, доведшую HP до нуля
 * (`killerTower`), или −1 — горение. Отсюда, без ленты HP: удар по цели, погибшей от удара в этом же
 * тике, снял HP, если его башня шла не позже убийцы (`слот ≤ убийцы`); удары после убийцы пришли по
 * обнулённой цели и ничего не сняли. Если цель добило горение или она пережила тик — сняли все удары
 * (у живой цели удар всегда снимает хотя бы 1: `HIT.a ≥ 1`). Два удара 20 + 20 по цели с 25 HP — оба
 * сняли; 16 и горение 2 — удар снял. Разрешается это в конце среза: `DEATH` идёт после всех `HIT`.
 *
 * **Статусы** — тоже из журнала и данных ядра, а не таймером после выстрела:
 * - горение — правило ядра D185 дословно: попадание башни с `burn` даёт `burnTicks = max(текущий,
 *   ticks)`; периодика на тиках `tick % 10 = 0` снимает по 10 (`applyPeriodic`) — после ударов тика;
 * - замедление — шаг этого тика сделан из клетки поля тучной (`slowPermilleAt` той же запечённой
 *   расстановки), сила — после `resist_signal` фенотипа, как в `effectiveSpeed` ядра.
 * Сверка с колонками ядра на настоящей волне — `apps/game/test/combat.test.ts`.
 */
import type { ContentIndex, Genome } from '@antigen/core';
import { DAMAGE_TYPES, PERIODIC_INTERVAL_TICKS, derivePhenotype } from '@antigen/core';

import type { BodySpec } from './bodies';

/** Тип воздействия — короткое имя. */
export type Dmg = 'kinetic' | 'oxidative' | 'enzymatic' | 'signal';

/** Семейство гибели по убийце (E): макрофаг — фагоцитоз, комплемент — разрушение оболочки, иначе — разрыв. */
export type Family = 'phago' | 'rupture' | 'shell';

/** Где и каким было тело в миг события — как его видел игрок. */
export interface Pose {
  x: number;
  y: number;
  /** Курс рисунка. */
  h: number;
  /** Полуширина тела, px. */
  r: number;
  spec: BodySpec;
  /** Ключ текстуры тела. */
  key: number;
  /** Тело не успело появиться на поле: событие пришло в тик его появления — место ядра. */
  born: boolean;
}

/** Башня для боя: слот расстановки, место, тип воздействия и горение. */
export interface CombatTower {
  slot: number;
  x: number;
  y: number;
  dmg: Dmg;
  /** Площадь удара вокруг цели, клетки. */
  splash: number;
  /** Тиков горения от попадания (`burn.ticks`), 0 — не поджигает. */
  burnTicks: number;
}

/** Попадание выстрела по существу. */
export interface HitRec {
  id: number;
  /** Назначенный урон — поле `a` записи `HIT` (не меньше 1). */
  dmg: number;
  pose: Pose | null;
  /** Снял ли удар HP: цель не была обнулена раньше в этом тике (см. шапку). */
  landed: boolean;
  /** Убит этим ударом: `DEATH` того же тика с этой башней. */
  killed: boolean;
}

/** Выстрел: одно действие источника на одну запись `TOWER_SHOT`. */
export interface ShotRec {
  n: number;
  slot: number;
  dmg: Dmg;
  target: number;
  tick: number;
  /** Реальное время мира в миг прихода записи, с. */
  t0: number;
  /** Вспышка источника показана ограничителем (D290, не чаще 2 Гц). */
  shown: boolean;
  /** Где был центр башни и цель в миг выстрела. */
  tower: { x: number; y: number };
  at: Pose | null;
  hits: HitRec[];
  /** Итоги попаданий разрешены (конец среза журнала). */
  resolved: boolean;
}

/** Гибель: одна запись на одну запись `DEATH`. */
export interface DeathRec {
  id: number;
  tick: number;
  t0: number;
  pose: Pose | null;
  /** Слот башни-убийцы или −1 (горение). */
  killer: number;
  cause: 'strike' | 'periodic';
  family: Family;
  /** Центр башни-убийцы в миг гибели (у горения — нет). */
  from: { x: number; y: number } | null;
  /** Угасание остатка уже записано в следы проверок. */
  residueNoted?: boolean;
}

/** Статус существа в последнем разобранном тике. */
export interface CreatureStatus {
  burning: boolean;
  /** Замедление, с которым сделан шаг этого тика, ‰ (0 — шло своей скоростью). */
  slowEff: number;
}

/** Окно гибели и жизнь остатка, с реального времени (ART, раздел 4.5; D290). */
export const DYING = 0.9;
export const RESIDUE = 1.2;
/** Сколько после `t0` запись ещё может быть видна: самая долгая — гибель с остатком. */
const KEEP = DYING + RESIDUE + 0.25;

/** Горение существа: остаток тиков после ударов тика `k`, до периодики этого тика. */
interface Burn {
  mid: number;
  k: number;
}

/**
 * Сколько тиков горения осталось после тика `T` (после его периодики).
 *
 * @param b горение после ударов тика `b.k`
 * @param T тик, `T ≥ b.k`
 */
export function burnAfter(b: Burn, T: number): number {
  const I = PERIODIC_INTERVAL_TICKS;
  const n = Math.floor(T / I) - Math.floor((b.k - 1) / I);
  return Math.max(0, b.mid - I * Math.max(0, n));
}

/** Существо глазами статуса: место ядра на этом и прошлом тике и геном. */
export interface StatusSource {
  id: number;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  genome: Genome;
}

/**
 * Записи боя.
 */
export class CombatLog {
  readonly shots: ShotRec[] = [];
  readonly deaths: DeathRec[] = [];
  private readonly content: ContentIndex;
  private towers: CombatTower[] = [];
  private shotN = 0;
  /** Срез журнала ещё разбирается: выстрелы и гибели среза ждут его конца. */
  private readonly sliceShots: ShotRec[] = [];
  private readonly sliceDeaths = new Map<number, { tick: number; killer: number }>();
  private readonly burns = new Map<number, Burn>();
  private readonly slows = new Map<number, number>();
  private readonly resist = new WeakMap<Genome, number>();
  /** Сильнейшее замедление на клетке карты по нынешней расстановке (запечённое ядром поле). */
  private slowCell: Int32Array = new Int32Array(0);
  private width = 1;
  /** Последний разобранный тик. */
  tick = -1;

  constructor(content: ContentIndex) {
    this.content = content;
  }

  /**
   * Новая расстановка: башни боя и поле замедления. Выстрелы прошлой расстановки снимаются — слоты
   * могли сменить владельца.
   *
   * @param towers башни по слоту
   * @param slowCell замедление по клетке карты, ‰
   * @param width ширина карты, клетки
   */
  setTowers(towers: CombatTower[], slowCell: Int32Array, width: number): void {
    this.towers = towers;
    this.slowCell = slowCell;
    this.width = width;
    this.shots.length = 0;
    for (const d of this.deaths) d.from = null;
  }

  /** Башня боя по слоту. */
  tower(slot: number): CombatTower | undefined {
    return this.towers[slot];
  }

  /**
   * Запись `TOWER_SHOT`.
   *
   * @param tick тик записи
   * @param slot слот башни
   * @param target id цели
   * @param typeCode тип урона (индекс `DAMAGE_TYPES`)
   * @param t0 реальное время мира, с
   * @param shown вспышка источника пропущена ограничителем
   * @param at поза цели
   */
  onShot(
    tick: number,
    slot: number,
    target: number,
    typeCode: number,
    t0: number,
    shown: boolean,
    at: Pose | null,
  ): void {
    this.tick = tick;
    const tw = this.towers[slot];
    if (tw === undefined) return;
    const name = DAMAGE_TYPES[typeCode];
    const dmg = (name === undefined ? tw.dmg : name.slice('damage:'.length)) as Dmg;
    const s: ShotRec = {
      n: this.shotN++,
      slot,
      dmg,
      target,
      tick,
      t0,
      shown,
      tower: { x: tw.x, y: tw.y },
      at,
      hits: [],
      resolved: false,
    };
    this.shots.push(s);
    this.sliceShots.push(s);
  }

  /**
   * Запись `HIT`: идёт сразу за своим `TOWER_SHOT` (`fire` ядра) — один выстрел нейтрофила даёт
   * несколько попаданий.
   *
   * @param tick тик записи
   * @param id id задетого
   * @param slot слот башни
   * @param damage назначенный урон
   * @param pose поза задетого
   */
  onHit(tick: number, id: number, slot: number, damage: number, pose: Pose | null): void {
    this.tick = tick;
    const s = this.sliceShots[this.sliceShots.length - 1];
    if (s !== undefined && s.slot === slot && s.tick === tick) {
      s.hits.push({ id, dmg: damage, pose, landed: true, killed: false });
    }
    // горение: D185 — `burnTicks = max(текущий, ticks)`, периодика этого тика — после ударов
    const tw = this.towers[slot];
    if (tw !== undefined && tw.burnTicks > 0) {
      const b = this.burns.get(id);
      const before = b === undefined ? 0 : tick === b.k ? b.mid : burnAfter(b, tick - 1);
      this.burns.set(id, { mid: Math.max(before, tw.burnTicks), k: tick });
    }
  }

  /**
   * Запись `DEATH`.
   *
   * @param tick тик записи
   * @param id id погибшего
   * @param killer слот башни-убийцы или −1
   * @param cause код причины: 0 — удар, 1 — горение
   * @param t0 реальное время мира, с
   * @param pose поза погибшего
   */
  onDeath(tick: number, id: number, killer: number, cause: number, t0: number, pose: Pose | null): DeathRec {
    this.tick = tick;
    const tw = killer >= 0 ? this.towers[killer] : undefined;
    const family: Family =
      tw === undefined ? 'rupture' : tw.dmg === 'kinetic' ? 'phago' : tw.dmg === 'enzymatic' ? 'shell' : 'rupture';
    const d: DeathRec = {
      id,
      tick,
      t0,
      pose,
      killer,
      cause: cause === 1 ? 'periodic' : 'strike',
      family,
      from: tw === undefined ? null : { x: tw.x, y: tw.y },
    };
    this.deaths.push(d);
    this.sliceDeaths.set(id, { tick, killer });
    this.forget(id);
    return d;
  }

  /**
   * Запись `LEAK`: статусов у ушедшего больше нет.
   *
   * @param tick тик записи
   * @param id id прорвавшегося
   */
  onLeak(tick: number, id: number): void {
    this.tick = tick;
    this.forget(id);
  }

  private forget(id: number): void {
    this.burns.delete(id);
    this.slows.delete(id);
  }

  /**
   * Конец среза журнала: итоги попаданий (кто снял HP, кто убил) и замедление шагов последнего тика.
   *
   * @param live существа на поле после среза
   * @param tick последний тик среза: по нему горение — и в тиках без единой боевой записи
   * @returns выстрелы среза с разрешёнными итогами
   */
  endSlice(live: Iterable<StatusSource>, tick: number): ShotRec[] {
    this.tick = Math.max(this.tick, tick);
    const done = this.sliceShots.slice();
    for (const s of this.sliceShots) {
      for (const h of s.hits) {
        const d = this.sliceDeaths.get(h.id);
        if (d === undefined || d.tick !== s.tick || d.killer < 0) continue;
        // удары по возрастанию слота: позже убийцы — по обнулённой цели
        h.landed = s.slot <= d.killer;
        h.killed = s.slot === d.killer;
      }
      s.resolved = true;
    }
    this.sliceShots.length = 0;
    this.sliceDeaths.clear();
    // замедление шага последнего тика: клетка до шага — место прошлого тика (как `moveStep` ядра)
    this.slows.clear();
    for (const c of live) {
      if (c.x === c.prevX && c.y === c.prevY) continue;
      const cx = Math.floor(c.prevX / 32);
      const cy = Math.floor(c.prevY / 32);
      const slow = cx < 0 || cy < 0 || cx >= this.width ? 0 : (this.slowCell[cy * this.width + cx] ?? 0);
      if (slow <= 0) continue;
      const eff = Math.trunc((slow * (1000 - this.resistSignal(c.genome))) / 1000);
      if (eff > 0) this.slows.set(c.id, eff);
    }
    return done;
  }

  private resistSignal(g: Genome): number {
    let r = this.resist.get(g);
    if (r === undefined) {
      r = derivePhenotype(g, this.content).resist[3];
      this.resist.set(g, r);
    }
    return r;
  }

  /**
   * Статус существа в последнем разобранном тике.
   *
   * @param id id существа
   */
  status(id: number): CreatureStatus {
    const b = this.burns.get(id);
    return { burning: b !== undefined && burnAfter(b, this.tick) > 0, slowEff: this.slows.get(id) ?? 0 };
  }

  /** Новая волна: id существ начинаются заново — записи и статусы прошлой волны не переходят на новых. */
  waveStart(): void {
    this.shots.length = 0;
    this.sliceShots.length = 0;
    this.sliceDeaths.clear();
    this.burns.clear();
    this.slows.clear();
    this.tick = -1;
  }

  /**
   * Старые записи уходят — по реальному времени мира.
   *
   * @param now реальное время мира, с
   */
  prune(now: number): void {
    let i = 0;
    while (i < this.shots.length && now - this.shots[i].t0 > KEEP && this.shots[i].resolved) i++;
    if (i > 0) this.shots.splice(0, i);
    let j = 0;
    while (j < this.deaths.length && now - this.deaths[j].t0 > KEEP) j++;
    if (j > 0) this.deaths.splice(0, j);
  }
}
