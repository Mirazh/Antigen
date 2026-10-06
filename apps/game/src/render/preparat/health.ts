/**
 * HP существ глазами поля «Препарата» — по ленте фактов Worker-а (D325, `worker/facts.ts`).
 *
 * Журнал ядра несёт назначенный урон без клампа и не несёт урона горения, поэтому полоса HP и числа
 * выбранного врага берутся не из него, а из фактов: появление с запасом HP, фактически снятое ударом
 * и горением в порядке ядра (удары по слоту, затем периодика), прочая смена HP. Здесь — только память
 * и время показа: формул боя нет, HP после каждой записи приходит готовым.
 */
import { FACT_STRIDE, FactKind } from '../../worker/facts';

/** Потеря HP одним воздействием — то, что показывает число. */
export interface LossRec {
  /** Устойчивый ключ: тик и номер записи в тике. */
  key: string;
  id: number;
  kind: 'strike' | 'burn';
  /** Слот башни удара; у горения −1. */
  slot: number;
  /** Снято HP — после защит и не больше оставшегося. */
  taken: number;
  hpBefore: number;
  hpAfter: number;
  /** Это воздействие обнулило HP. */
  fatal: boolean;
  /** Время показа среза, в котором пришла запись, с. */
  t0: number;
  tick: number;
}

/** HP существа сейчас. */
export interface Health {
  hp: number;
  max: number;
}

/** Сколько живёт запись потери в памяти: дольше самого долгого показа (числа — 0,75 с). */
const KEEP_S = 2;

/** HP живых существ и недавние потери. */
export class HealthLog {
  private readonly hp = new Map<number, Health>();
  readonly losses: LossRec[] = [];
  private seq = 0;
  private lastTick = -1;

  /**
   * Факты среза: записи по `FACT_STRIDE` слов.
   *
   * @param facts лента фактов среза
   * @param t0 время показа среза, с
   */
  onFacts(facts: Int32Array, t0: number): void {
    for (let at = 0; at + FACT_STRIDE <= facts.length; at += FACT_STRIDE) {
      const tick = facts[at];
      const kind = facts[at + 1];
      const id = facts[at + 2];
      if (tick !== this.lastTick) {
        this.lastTick = tick;
        this.seq = 0;
      }
      const n = this.seq++;
      if (kind === FactKind.born) this.hp.set(id, { hp: facts[at + 3], max: facts[at + 4] });
      else if (kind === FactKind.strike || kind === FactKind.burn) {
        const h = this.hp.get(id);
        const taken = facts[at + 4];
        const after = facts[at + 5];
        this.losses.push({
          key: `${tick}:${n}`,
          id,
          kind: kind === FactKind.strike ? 'strike' : 'burn',
          slot: kind === FactKind.strike ? facts[at + 3] : -1,
          taken,
          hpBefore: after + taken,
          hpAfter: after,
          fatal: after === 0 && after + taken > 0,
          t0,
          tick,
        });
        if (h !== undefined) h.hp = after;
      } else if (kind === FactKind.set) {
        const h = this.hp.get(id);
        if (h === undefined) this.hp.set(id, { hp: facts[at + 4], max: facts[at + 5] });
        else {
          h.hp = facts[at + 4];
          h.max = facts[at + 5];
        }
      }
    }
  }

  /**
   * HP существа сейчас; `undefined` — его нет (не появлялось, погибло или утекло).
   *
   * @param id id существа
   */
  of(id: number): Health | undefined {
    return this.hp.get(id);
  }

  /**
   * Существо ушло с поля (гибель или прорыв): его HP больше не нужно, потери ещё доигрывают.
   *
   * @param id id существа
   */
  forget(id: number): void {
    this.hp.delete(id);
  }

  /** Новая волна: id существ начинаются заново (D288). */
  waveStart(): void {
    this.hp.clear();
    this.losses.length = 0;
    this.lastTick = -1;
  }

  /**
   * Забыть давние потери.
   *
   * @param now время показа, с
   */
  prune(now: number): void {
    let k = 0;
    while (k < this.losses.length && now - this.losses[k].t0 > KEEP_S) k++;
    if (k > 0) this.losses.splice(0, k);
  }
}
