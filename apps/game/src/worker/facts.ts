/**
 * Лента фактов HP существ — то, чего нет в журнале ядра, но видно в его состоянии между тиками.
 *
 * Журнал (§17.5) несёт `HIT` с назначенным уроном после стойкостей — без клампа по оставшемуся HP, —
 * а урона горения не несёт вовсе: смерть от горения видна только записью `DEATH` с причиной. Полосе HP
 * и числам выбранного врага нужно другое — фактически снятое HP каждого воздействия. Состояние ядра
 * за Worker-ом главному потоку не видно, поэтому факты снимает диспетчер, шагая волну по одному тику
 * и читая колонки состояния между тиками. Чтение состояние не меняет: журнал, хэш и реплеи те же.
 *
 * Порядок внутри тика — порядок ядра (§17.2): удары башен по возрастанию слота (записи `HIT` идут в
 * нём же, HP клампится в ноль), затем — раз в `PERIODIC_INTERVAL_TICKS` тиков — начисление горения.
 * Отсюда удар снимает `min(HIT.a, оставшееся)`, горение — `periodicScratch[slot]` ядра: поглощённое
 * начислением этого тика HP. Буфер заполняется только в тиках начисления и при освобождении слота не
 * чистится, поэтому снятое горением видно и у тела, которое в этом же тике утекло (слот берётся из
 * снимка прошлого тика). Всё, что ударами и горением не объяснено (`regen` фазы 1), уходит записью
 * `set` с точным HP — полоса не расходится с ядром ни в каком тике.
 *
 * Запись — шесть слов: `[tick, kind, id, a, b, c]`:
 * - `born` — появилось: `a` — HP, `b` — максимум;
 * - `strike` — удар: `a` — слот башни, `b` — снято, `c` — HP после;
 * - `burn` — горение: `a` — −1, `b` — снято, `c` — HP после;
 * - `set` — HP изменилось иначе: `a` — 0, `b` — HP, `c` — максимум.
 * Удар, не снявший HP (по уже обнулённой цели), записи не даёт: снятого нет.
 */
import type { SimState } from '@antigen/core';
import {
  CreatureColumn,
  EVENT_STRIDE,
  EventType,
  PERIODIC_INTERVAL_TICKS,
  SPAWN_STRIDE,
  SpawnColumn,
} from '@antigen/core';

/** Слов на запись ленты фактов. */
export const FACT_STRIDE = 6;

/** Виды записей ленты фактов. */
export const FactKind = { born: 0, strike: 1, burn: 2, set: 3 } as const;

/**
 * Регистратор фактов одной волны: помнит HP и слоты существ после прошлого тика и копит записи шага
 * до отправки.
 */
export class FactRecorder {
  private prevHp = new Map<number, number>();
  private prevSlot = new Map<number, number>();
  private out: number[] = [];

  /**
   * Тик исполнен: разобрать его записи журнала и состояние после него.
   *
   * @param state состояние волны после тика
   * @param from первая запись журнала этого тика
   * @param to запись за последней
   */
  afterTick(state: SimState, from: number, to: number): void {
    // `state.tick` растёт в конце тика (D189): исполненный тик — на единицу меньше
    const tick = state.tick - 1;
    const ev = state.events;
    const cur = new Map<number, number>();
    for (let i = from; i < to; i++) {
      const at = i * EVENT_STRIDE;
      const type = ev[at + 1];
      const id = ev[at + 2];
      if (type === EventType.SPAWN) {
        // запас HP при появлении — максимум фенотипа (`spawnOne` ядра ставит обе колонки из него)
        const cls = state.spawnQueue[ev[at + 4] * SPAWN_STRIDE + SpawnColumn.classIndex];
        const max = state.phenotypes[cls].maxHp;
        cur.set(id, max);
        this.push(tick, FactKind.born, id, max, max, 0);
      } else if (type === EventType.HIT) {
        const before = cur.get(id) ?? this.prevHp.get(id) ?? 0;
        const taken = Math.min(ev[at + 4], before);
        cur.set(id, before - taken);
        if (taken > 0) this.push(tick, FactKind.strike, id, ev[at + 3], taken, before - taken);
      }
    }
    const cols = state.creatures.columns;
    const idCol = cols[CreatureColumn.id];
    const hpCol = cols[CreatureColumn.hp];
    const maxCol = cols[CreatureColumn.maxHp];
    const nowHp = new Map<number, number>();
    const nowSlot = new Map<number, number>();
    for (let slot = 0; slot < state.creatures.count; slot++) {
      if (state.occupied[slot] !== 1) continue;
      nowHp.set(idCol[slot], hpCol[slot]);
      nowSlot.set(idCol[slot], slot);
    }
    if (tick % PERIODIC_INTERVAL_TICKS === 0) {
      // по возрастанию id: порядок записей — функция состояния, а не обхода словаря
      const ids = [...new Set([...this.prevHp.keys(), ...cur.keys()])].sort((a, b) => a - b);
      for (const id of ids) {
        const slot = nowSlot.get(id) ?? this.prevSlot.get(id);
        if (slot === undefined) continue;
        const burn = state.periodicScratch[slot];
        if (burn <= 0) continue;
        const before = cur.get(id) ?? this.prevHp.get(id) ?? 0;
        cur.set(id, before - burn);
        this.push(tick, FactKind.burn, id, -1, burn, before - burn);
      }
    }
    for (const [id, hp] of nowHp) {
      const expect = cur.get(id) ?? this.prevHp.get(id);
      if (expect !== hp) this.push(tick, FactKind.set, id, 0, hp, maxCol[nowSlot.get(id) ?? 0]);
    }
    this.prevHp = nowHp;
    this.prevSlot = nowSlot;
  }

  /** Записи, накопленные с прошлой отправки, — буфером для переноса; память шага очищается. */
  flush(): Int32Array {
    const out = Int32Array.from(this.out);
    this.out = [];
    return out;
  }

  private push(tick: number, kind: number, id: number, a: number, b: number, c: number): void {
    this.out.push(tick, kind, id, a, b, c);
  }
}
