/**
 * Реестр существ волны глазами интерфейса: кто на поле, где он НАРИСОВАН, кто носитель какой
 * карты, сколько вышло, погибло и дошло до ядра (D288, D289).
 *
 * Реестр кормится тем же журналом, что и воспроизведение (§17.5): записи `SPAWN`, `MOVE`, `DEATH`,
 * `LEAK`, `WAVE_START`. Он общий для обоих видов поля (D281): «Препарат» пишет сюда нарисованную
 * позицию тела с блужданием (D291), `infographic` — позицию ядра. Выбор врага, карточка существа,
 * флажки и счётчики карточек угроз читают только его — представление ядро не видит вовсе.
 *
 * Числа игры здесь нет: длина тика — `MS_PER_TICK` ядра, единица координат — 1024 на клетку (§17.2).
 */
import type { Genome, MutationCard, WaveSpec } from '@antigen/core';
import { EVENT_STRIDE, EventType, MS_PER_TICK } from '@antigen/core';

import { CELL_PX } from './app';

/** Единиц ядра в пикселе поля (§17.2: 1 клетка = 1024). */
const UNITS_PER_PX = 1024 / CELL_PX;

/** Что реестр знает о существе. */
export interface CreatureInfo {
  id: number;
  /** Индекс группы в `WaveSpec.groups` — из записи `SPAWN` (§17.5). */
  groupIndex: number;
  /** Индекс входа — поле `b` записи `SPAWN`. */
  entrance: number;
  genome: Genome;
  /** Позиция ядра на последнем тике, px поля. */
  x: number;
  y: number;
  /** Позиция ядра на тике раньше, px поля: из разницы — скорость для выбора с упреждением. */
  prevX: number;
  prevY: number;
  /** Где тело нарисовано сейчас, px поля: пишет вид поля каждый кадр. */
  px: number;
  py: number;
  /** Радиус тела для выбора, px. */
  r: number;
  placed: boolean;
  alive: boolean;
  /** Погибло: слот башни-добивателя или −1, причина (`DeathCause`). */
  death: { tower: number; cause: number } | null;
  leaked: boolean;
}

/** Счётчик группы волны. */
export interface GroupCount {
  /** Существ в группе по спеке волны. */
  total: number;
  spawned: number;
  died: number;
  leaked: number;
}

/** Слушатель событий журнала, которым вид поля отвечает эффектами. */
export interface JournalListener {
  shot?(towerSlot: number, targetId: number, typeCode: number): void;
  hit?(creatureId: number, towerSlot: number, damage: number, typeCode: number): void;
  death?(c: CreatureInfo): void;
  leak?(c: CreatureInfo, damage: number, hpLeft: number): void;
  waveStart?(): void;
}

/**
 * Реестр существ волны.
 */
export class CreatureRegistry {
  readonly byId = new Map<number, CreatureInfo>();
  private waveSpec: WaveSpec | null = null;
  private counts: GroupCount[] = [];
  /** Тиков волны: из них — время волны на верхней полосе (D288). */
  ticks = 0;
  private lastTick = -1;
  private readonly listeners: JournalListener[] = [];
  /** Радиус тела по геному — задаёт вид поля. */
  radiusOf: (g: Genome) => number = () => 10;

  /**
   * Подписать вид поля на события журнала.
   *
   * @param l слушатель
   */
  listen(l: JournalListener): void {
    this.listeners.push(l);
  }

  /**
   * Новая волна: спека для геномов групп и счётчиков.
   *
   * @param spec спека волны
   */
  begin(spec: WaveSpec): void {
    this.waveSpec = spec;
    this.byId.clear();
    this.counts = spec.groups.map((g) => ({ total: g.count, spawned: 0, died: 0, leaked: 0 }));
    this.ticks = 0;
    this.lastTick = -1;
  }

  /**
   * Разобрать срез журнала — тот же, что уходит в воспроизведение.
   *
   * @param events плоский журнал записями по `EVENT_STRIDE` Int32
   * @param count число записей
   */
  apply(events: Int32Array, count: number): void {
    for (let i = 0; i < count; i++) {
      const at = i * EVENT_STRIDE;
      const tick = events[at];
      if (tick !== this.lastTick) {
        this.lastTick = tick;
        this.ticks = tick;
        for (const c of this.byId.values()) {
          c.prevX = c.x;
          c.prevY = c.y;
        }
      }
      const id = events[at + 2];
      switch (events[at + 1]) {
        case EventType.WAVE_START:
          this.byId.clear();
          for (const l of this.listeners) l.waveStart?.();
          break;
        case EventType.SPAWN: {
          const groupIndex = events[at + 4];
          const group = this.waveSpec?.groups[groupIndex];
          if (group === undefined) break;
          const count = this.counts[groupIndex];
          if (count !== undefined) count.spawned++;
          this.byId.set(id, {
            id,
            groupIndex,
            entrance: events[at + 5],
            genome: group.genome,
            x: 0,
            y: 0,
            prevX: 0,
            prevY: 0,
            px: 0,
            py: 0,
            r: this.radiusOf(group.genome),
            placed: false,
            alive: true,
            death: null,
            leaked: false,
          });
          break;
        }
        case EventType.MOVE: {
          const c = this.byId.get(id);
          if (c === undefined) break;
          const x = events[at + 4] / UNITS_PER_PX;
          const y = events[at + 5] / UNITS_PER_PX;
          if (!c.placed) {
            c.prevX = x;
            c.prevY = y;
            c.px = x;
            c.py = y;
            c.placed = true;
          }
          c.x = x;
          c.y = y;
          break;
        }
        case EventType.TOWER_SHOT:
          for (const l of this.listeners) l.shot?.(id, events[at + 3], events[at + 4]);
          break;
        case EventType.HIT:
          for (const l of this.listeners) l.hit?.(id, events[at + 3], events[at + 4], events[at + 5]);
          break;
        case EventType.DEATH: {
          const c = this.byId.get(id);
          if (c === undefined) break;
          c.alive = false;
          c.death = { tower: events[at + 3], cause: events[at + 4] };
          const count = this.counts[c.groupIndex];
          if (count !== undefined) count.died++;
          for (const l of this.listeners) l.death?.(c);
          this.byId.delete(id);
          break;
        }
        case EventType.LEAK: {
          const c = this.byId.get(id);
          if (c === undefined) break;
          c.alive = false;
          c.leaked = true;
          const count = this.counts[c.groupIndex];
          if (count !== undefined) count.leaked++;
          for (const l of this.listeners) l.leak?.(c, events[at + 4], events[at + 5]);
          this.byId.delete(id);
          break;
        }
        default:
          break;
      }
    }
  }

  /** Спека идущей волны или `null` до первой волны. */
  spec(): WaveSpec | null {
    return this.waveSpec;
  }

  /** Живые существа на поле в порядке спавна. */
  live(): IterableIterator<CreatureInfo> {
    return this.byId.values();
  }

  /**
   * Счётчик группы.
   *
   * @param groupIndex индекс группы в спеке волны
   */
  group(groupIndex: number): GroupCount | undefined {
    return this.counts[groupIndex];
  }

  /** Существ в волне всего и уже решённых (погибших и дошедших): прогресс волны (D288). */
  progress(): { total: number; resolved: number } {
    let total = 0;
    let resolved = 0;
    for (const c of this.counts) {
      total += c.total;
      resolved += c.died + c.leaked;
    }
    return { total, resolved };
  }

  /** Секунд волны по тикам ядра. */
  seconds(): number {
    return (this.ticks * MS_PER_TICK) / 1000;
  }

  /**
   * Враг под точкой: по нарисованному телу, с поправкой на его движение (D288). Человек жмёт туда,
   * где видел врага мгновение назад: берётся ближайший к отрезку «где был `lead` секунд назад → где
   * сейчас».
   *
   * @param x точка, px поля
   * @param y точка, px поля
   * @param lead упреждение, с реального времени
   * @param speed скорость игры: ×1, ×2, ×3
   */
  pick(x: number, y: number, lead: number, speed: number): CreatureInfo | null {
    let best: CreatureInfo | null = null;
    let bd = 15;
    const ticksBack = (lead * 1000 * speed) / MS_PER_TICK;
    for (const c of this.byId.values()) {
      if (!c.placed) continue;
      const vx = c.x - c.prevX;
      const vy = c.y - c.prevY;
      const ax = c.px - vx * ticksBack;
      const ay = c.py - vy * ticksBack;
      const dx = c.px - ax;
      const dy = c.py - ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
      const d = Math.hypot(x - ax - t * dx, y - ay - t * dy) - Math.max(0, c.r - 10);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }
}

/**
 * Какие группы волны — носители каких карт (D289): обещанные группы идут в `WaveSpec.groups`
 * первыми и в порядке карт, кроме закрепления и чемпиона (§8.17, `composeWave`).
 *
 * @param cards карты поколения
 * @param spec спека волны
 * @returns id карты → индекс её группы
 */
export function carrierGroups(cards: readonly MutationCard[], spec: WaveSpec): Map<string, number> {
  const out = new Map<string, number>();
  let g = 0;
  for (const card of cards) {
    if (card.template === 'T_CONSOLIDATE' || card.template === 'T_CHAMPION') continue;
    if (g >= spec.groups.length) break;
    out.set(card.id, g);
    g++;
  }
  return out;
}
