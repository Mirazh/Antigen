/**
 * Выбранный враг на поле «Препарата»: плашка HP и табло чисел урона — вид E исследования «Башни и
 * бой» (`proto/src/paint-e.ts`, `drawHud`; README, «Числа урона в E», D325).
 *
 * Выбор — прежний (клик по врагу, `ui.creature`, рамка-прицел мира): здесь только то, что выбор
 * показывает рядом с телом.
 * - Плашка: «HP / максимум» точным числом и полоса. Значение — HP ядра показанного тика из ленты фактов
 *   (D325), а не сумма чисел; без сглаживания; снятая часть 0,35 с видна светлым хвостом (в «меньше
 *   движения» — без хвоста). Рядом — действующие статусы: знак горения и фактическое замедление после
 *   стойкости.
 * - Табло: числа фактически снятого HP с мига выбора (`numbers.ts`).
 * - Подписи — поперёк хода тела: в потоке соседи идут спереди и сзади. Ось хода — по месту ядра за
 *   0,6 с (12 тиков), без блуждания рисунка; у края окна подписи переходят на другую сторону по месту
 *   ядра с запасом. Размер растёт с масштабом поля, но не больше ×1,35.
 * - Гибель и прорыв снимают плашку; последнее число доигрывает в месте конца. Ручное снятие выбора
 *   снимает всё сразу.
 * Рисуется в пикселях экрана: контейнер с обратным преобразованием сцены, текст — разрешения рендерера.
 */
import type { Container } from 'pixi.js';
import { Graphics, Text } from 'pixi.js';

import { t } from '../../i18n';
import type { Palette } from '../palette';
import type { BodySpec } from './bodies';
import type { CombatLog } from './combat';
import { extent } from './combat-fx';
import type { HealthLog } from './health';
import type { Lane } from './numbers';
import { LIFE_E, NumberBoard, STRIKE_CAP } from './numbers';

/** Хвост снятой части полосы, с. */
const TAIL_S = 0.35;
/** Тиков в оси хода (0,6 с при 20 Гц). */
const AXIS_TICKS = 12;

/** Тело на поле: нарисованное место и форма. */
export interface SelBody {
  x: number;
  y: number;
  r: number;
  h: number;
  spec: BodySpec;
}

interface Selection {
  id: number;
  /** Время показа выбора, с. */
  since: number;
  /** Время показа гибели или прорыва; `null` — жив. */
  ended: number | null;
  /** Тело в миг конца — там доигрывает последнее число. */
  endBody: SelBody | null;
}

/** Что нужно плашке от мира. */
export interface SelectedDeps {
  pal: Palette;
  health: HealthLog;
  log: CombatLog;
  /** Контейнер подписей (в сцене, над всеми слоями). */
  hud: Container;
  /** Сцена: угол поля в окне и масштаб. */
  stage: () => { x: number; y: number; s: number };
  /** Размер окна, CSS px. */
  screen: () => { w: number; h: number };
  /** Разрешение рендерера. */
  resolution: () => number;
}

/** Что выбранный показывает сейчас — для проверок и оснастки. */
export interface SelectedLog {
  id: number;
  alive: boolean;
  hp: number;
  max: number;
  /** Видимые числа: сумма и полоса (`burn`/`strike`, `+` — сумма группы). */
  numbers: [number, string][];
  /** Плашка: x, y, ширина, высота в px окна; `null` — плашки нет. */
  plate: [number, number, number, number] | null;
  /** Плашки чисел, px окна. */
  boxes: [number, number, number, number][];
}

/** Плашка и табло выбранного врага. */
export class SelectedHud {
  private readonly d: SelectedDeps;
  private readonly g = new Graphics();
  private readonly texts: Text[] = [];
  private readonly textKeys: string[] = [];
  private nText = 0;
  private sel: Selection | null = null;
  private board: NumberBoard | null = null;
  /** Место ядра выбранного по тикам — для оси хода: `[tick, x, y]`. */
  private trail: number[] = [];
  /** Последний кадр — для проверок. */
  last: SelectedLog | null = null;

  constructor(d: SelectedDeps) {
    this.d = d;
    d.hud.addChild(this.g);
  }

  /**
   * Выбор интерфейса на этот кадр.
   *
   * @param id выбранный враг (`ui.creature`)
   * @param P время показа, с
   */
  update(id: number | null, P: number): void {
    const s = this.sel;
    if (id !== null && (s === null || s.id !== id)) {
      this.sel = { id, since: P, ended: null, endBody: null };
      this.board = new NumberBoard();
      this.trail = [];
      return;
    }
    if (s === null) return;
    // выбор снят: после конца тела — доигрывают числа, иначе (снят рукой) — всё сразу
    if (id === null && s.ended === null) this.drop();
    else if (s.ended !== null && P - s.ended >= LIFE_E) this.drop();
  }

  /**
   * Тело ушло с поля: гибель или прорыв.
   *
   * @param id id существа
   * @param body тело в миг конца
   * @param P время показа, с
   */
  onEnd(id: number, body: SelBody | null, P: number): void {
    const s = this.sel;
    if (s === null || s.id !== id || s.ended !== null) return;
    s.ended = P;
    s.endBody = body;
  }

  /**
   * Место ядра выбранного после среза — для оси хода.
   *
   * @param id id существа
   * @param tick тик
   * @param x место ядра, px поля
   * @param y место ядра, px поля
   */
  track(id: number, tick: number, x: number, y: number): void {
    if (this.sel === null || this.sel.id !== id || this.sel.ended !== null) return;
    const n = this.trail.length;
    if (n >= 3 && this.trail[n - 3] === tick) return;
    this.trail.push(tick, x, y);
    if (this.trail.length > 3 * (AXIS_TICKS + 2)) this.trail.splice(0, 3);
  }

  /** Новая волна: id существ начинаются заново (D288). */
  waveStart(): void {
    this.drop();
  }

  /** Выбранный id или `null`. */
  get id(): number | null {
    return this.sel?.id ?? null;
  }

  private drop(): void {
    this.sel = null;
    this.board = null;
    this.trail = [];
  }

  /** Ось хода по месту ядра за 0,6 с: по большей составляющей смещения. */
  private axis(): 'h' | 'v' {
    const n = this.trail.length / 3;
    if (n < 2) return 'h';
    const k1 = n - 1;
    const k0 = Math.max(0, k1 - AXIS_TICKS);
    const dx = this.trail[3 * k1 + 1] - this.trail[3 * k0 + 1];
    const dy = this.trail[3 * k1 + 2] - this.trail[3 * k0 + 2];
    return Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v';
  }

  private text(s: string, size: number, color: number, italic = false): Text {
    let tx = this.texts[this.nText];
    if (tx === undefined) {
      tx = new Text({
        text: s,
        style: { fontFamily: 'Inter, system-ui, sans-serif', fontSize: size, fill: color, fontWeight: '700' },
      });
      this.d.hud.addChild(tx);
      this.texts.push(tx);
    }
    this.nText++;
    tx.visible = true;
    if (tx.text !== s) tx.text = s;
    // стиль — только при изменении: присваивание того же значения заново растрирует текст
    const res = this.d.resolution();
    const key = `${size}|${color}|${italic ? 1 : 0}|${res}`;
    if (this.textKeys[this.nText - 1] !== key) {
      this.textKeys[this.nText - 1] = key;
      tx.style.fontSize = size;
      tx.style.fill = color;
      tx.style.fontStyle = italic ? 'italic' : 'normal';
      tx.resolution = res;
    }
    tx.alpha = 1;
    return tx;
  }

  /**
   * Кадр плашки и табло.
   *
   * @param P время показа, с
   * @param reduced «меньше движения»
   * @param body нарисованное тело выбранного (`null` — тела нет: конец или ещё не поставлено)
   * @param core место ядра выбранного, px поля (`null` — нет)
   * @param pinUp высота флажка «Найти» над телом, px поля (0 — флажка нет)
   */
  draw(P: number, reduced: boolean, body: SelBody | null, core: { x: number; y: number } | null, pinUp: number): void {
    const G = this.g;
    G.clear();
    this.nText = 0;
    const st = this.d.stage();
    const s = st.s;
    this.d.hud.position.set(-st.x / s, -st.y / s);
    this.d.hud.scale.set(1 / s);
    const sel = this.sel;
    const board = this.board;
    const { pal } = this.d;
    const iface = pal.iface;
    this.last = null;
    if (sel === null || board === null || iface === undefined) return this.hideRest();
    this.feed(P);
    const alive = sel.ended === null && body !== null;
    const anchor = alive ? body : sel.endBody;
    if (anchor === null) return this.hideRest();
    const scr = (x: number, y: number): [number, number] => [st.x + x * s, st.y + y * s];
    const [sx, sy] = scr(anchor.x, anchor.y);
    const ext = (th: number): number => extent(anchor, th) * s;
    const { w: W, h: Hh } = this.d.screen();
    // размер подписей: от масштаба поля, в пределах 1…1,35 — крупнее подписи закрывают соседей
    const u = Math.max(1, Math.min(1.35, s / 1.25));
    const ink = iface.ink;
    const white = iface.surface;
    // опорная точка правил размещения — место ядра (без блуждания рисунка), иначе — нарисованное
    const [cx0, cy0] = alive && core !== null ? scr(core.x, core.y) : [sx, sy];
    const status = alive ? this.d.log.status(sel.id) : null;
    const burning = status?.burning === true;
    const health = alive ? this.d.health.of(sel.id) : undefined;
    const axis = this.axis();
    const rowH = Math.round(15 * u);
    const numH = 3 * rowH;
    const topGap = ext(-Math.PI / 2) + 6 + (burning ? 9 * s : 0) + pinUp * s;
    const botGap = ext(Math.PI / 2) + 6;
    const numsUp = cy0 - topGap - numH - 4 >= 0;
    const flip = cx0 + ext(0) + 110 * u > W;
    let plate: [number, number, number, number] | null = null;
    let plateAbove = false;
    const boxes: [number, number, number, number][] = [];
    if (alive && health !== undefined) {
      const bw = Math.round(36 * u);
      const bh = Math.round(4.5 * u);
      const fs = Math.round(11 * u);
      const plateH = bh + fs + 9;
      const frac = health.max > 0 ? Math.max(0, Math.min(1, health.hp / health.max)) : 0;
      const tx = this.text(t('ui.selected.hp', { hp: health.hp, max: health.max }), fs, ink);
      const slowEff = status?.slowEff ?? 0;
      const sl =
        slowEff > 0
          ? this.text(t('ui.selected.slow', { pct: Math.round(slowEff / 10) }), Math.round(10 * u), pal.signal)
          : null;
      const inner = Math.max(bw, tx.width + (burning ? 11 * u : 0) + (sl !== null ? sl.width + 4 : 0));
      const pw = inner + 6;
      const underY = Math.round(sy + botGap);
      const overY = Math.round(sy - topGap - plateH);
      const roomBelow = cy0 + botGap + plateH + 14 < Hh;
      const roomAbove = cy0 - topGap - plateH - 4 >= 0;
      let px = Math.round(sx - pw / 2);
      let py: number;
      // ход по вертикали: плашка сбоку, со стороны, противоположной числам
      const sideX = flip ? Math.round(sx + ext(0) + 8) : Math.round(sx - ext(Math.PI) - 8 - pw);
      if (axis === 'v' && sideX >= 4 && sideX + pw <= W - 4) {
        px = sideX;
        py = Math.round(sy - plateH / 2);
      } else if (axis === 'v' || !numsUp) {
        plateAbove = axis === 'h' ? roomAbove : !roomBelow;
        py = plateAbove ? overY : underY;
      } else if (roomBelow) py = underY;
      else {
        // числа над телом и снизу нет места — плашка над числами
        plateAbove = true;
        py = Math.round(sy - topGap - numH - 4 - plateH);
      }
      px = Math.max(4, Math.min(W - pw - 4, px));
      G.roundRect(px, py, pw, plateH, 4)
        .fill({ color: white, alpha: 0.93 })
        .stroke({ width: 1, color: ink, alpha: 0.35 });
      plate = [px, py, pw, plateH];
      G.rect(px + 3, py + 3, bw, bh).fill({ color: mix(pal.enemy, white, 0.78) });
      // хвост: последняя потеря моложе 0,35 с — светлее, на месте снятой части
      if (!reduced) {
        let last: { hpBefore: number; t0: number } | null = null;
        for (let i = this.d.health.losses.length - 1; i >= 0; i--) {
          const l = this.d.health.losses[i];
          if (P - l.t0 >= TAIL_S) break;
          if (l.id === sel.id && l.taken > 0 && l.t0 > sel.since + 1e-9) {
            last = l;
            break;
          }
        }
        if (last !== null) {
          const f0 = Math.min(1, last.hpBefore / Math.max(1, health.max));
          G.rect(px + 3 + bw * frac, py + 3, bw * Math.max(0, f0 - frac), bh).fill({
            color: mix(pal.enemy, white, 0.45),
            alpha: 1 - (P - last.t0) / TAIL_S,
          });
        }
      }
      G.rect(px + 3, py + 3, bw * frac, bh).fill({ color: pal.enemy });
      G.rect(px + 3, py + 3, bw, bh).stroke({ width: 0.8, color: ink, alpha: 0.6 });
      tx.anchor.set(0, 0);
      tx.position.set(px + 3, py + bh + 5);
      let cx = px + 3 + tx.width + 3;
      if (burning) {
        flame(G, cx + 4 * u, py + bh + 5 + fs * 0.9, 9 * u, pal.oxidative, white);
        cx += 11 * u;
      }
      if (sl !== null) {
        sl.anchor.set(0, 0);
        sl.position.set(cx + 1, py + bh + 6);
      }
    }
    // числа табло. Ход по горизонтали: столбик над телом (у верхнего края — под ним), ближе к телу —
    // ряды ударов, дальше — ряд горения; ход по вертикали: сбоку — справа (у правого края — слева),
    // удары рядами вверх от середины, горение — ряд ниже. Ряд закреплён за группой
    const nums: [number, string][] = [];
    const fs = Math.round(12 * u);
    const downFrom = plate !== null && !plateAbove && plate[1] > sy ? plate[1] + plate[3] + 4 - sy : botGap;
    for (const gr of board.visible(P)) {
      const k = gr.age / LIFE_E;
      const alpha = reduced ? 1 : (0.7 + 0.3 * Math.min(1, (P - gr.t0) / 0.06)) * (1 - smooth((k - 0.72) / 0.28));
      const lift = reduced ? 0 : 3 * k;
      const sum = gr.count > 1;
      const label = sum ? t('ui.selected.sum', { n: gr.sum }) : t('ui.selected.loss', { n: gr.sum });
      const tx = this.text(label, fs, ink, gr.lane === 'burn');
      tx.anchor.set(0, 0.5);
      const icon = gr.lane === 'burn' ? 10 * u : 4 + 3.2 * gr.types.length;
      const w = tx.width + icon + 7;
      let x: number;
      let y: number;
      if (axis === 'h') {
        const level = laneLevel(gr.lane, gr.row);
        x = Math.max(4, Math.min(W - w - 4, Math.round(sx - w / 2)));
        y = numsUp ? sy - topGap - rowH / 2 - level * rowH - lift : sy + downFrom + rowH / 2 + level * rowH - lift;
      } else {
        x = flip ? sx - ext(Math.PI) - 8 - w : sx + ext(0) + 8;
        y = gr.lane === 'burn' ? sy + 8 * u + gr.row * rowH - lift : sy - 7 * u - gr.row * rowH - lift;
      }
      G.roundRect(x, y - rowH / 2 + 0.5, w, rowH - 1, 3).fill({ color: white, alpha: 0.9 * alpha });
      boxes.push([x, y - rowH / 2 + 0.5, w, rowH - 1]);
      if (gr.lane === 'burn') flame(G, x + 5.5 * u, y + 4.5 * u, 9.5 * u, pal.oxidative, white, alpha);
      else
        gr.types.forEach((dm, i) =>
          G.rect(x + 2 + i * 3.2, y - rowH / 2 + 3, 2.2, rowH - 7).fill({ color: pal[dm], alpha }),
        );
      tx.position.set(x + icon + 2, y);
      tx.alpha = alpha;
      nums.push([gr.sum, `${gr.lane}${sum ? '+' : ''}`]);
    }
    this.last = {
      id: sel.id,
      alive,
      hp: health?.hp ?? 0,
      max: health?.max ?? 0,
      numbers: nums,
      plate,
      boxes,
    };
    this.hideRest();
  }

  /**
   * Покормить табло потерями выбранного: с мига выбора и до конца тела, по одной в порядке ленты.
   *
   * @param P время показа, с
   */
  feed(P: number): void {
    const sel = this.sel;
    const board = this.board;
    if (sel === null || board === null) return;
    for (const l of this.d.health.losses) {
      if (l.id !== sel.id || l.taken <= 0 || l.t0 <= sel.since + 1e-9) continue;
      if (sel.ended !== null && l.t0 > sel.ended + 1e-9) continue;
      const tw = l.slot >= 0 ? this.d.log.tower(l.slot) : undefined;
      board.add({ key: l.key, t0: l.t0, kind: l.kind, dmg: tw?.dmg ?? null, taken: l.taken, fatal: l.fatal });
    }
    board.prune(P);
  }

  /** Табло выбранного — для проверок; `null` — выбора нет. */
  get numbers(): NumberBoard | null {
    return this.board;
  }

  private hideRest(): void {
    for (let i = this.nText; i < this.texts.length; i++) this.texts[i].visible = false;
  }

  /** Разрушить подписи: смена сцены. */
  destroy(): void {
    this.g.destroy();
    for (const tx of this.texts) tx.destroy();
    this.texts.length = 0;
  }
}

/** Уровень ряда в столбике: удары ближе к телу, горение — дальше. */
function laneLevel(lane: Lane, row: number): number {
  return lane === 'burn' ? STRIKE_CAP + row : row;
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Смесь двух цветов `0xRRGGBB`. */
function mix(a: number, b: number, k: number): number {
  const ch = (sh: number): number => Math.round(((a >> sh) & 255) + (((b >> sh) & 255) - ((a >> sh) & 255)) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Знак горения E: пламя с двумя языками и светлой сердцевиной, основание — в (x, y), высота `h`. */
function flame(G: Graphics, x: number, y: number, h: number, color: number, under: number, alpha = 1): void {
  const OUT: [number, number][] = [
    [0, 0.1],
    [-0.3, 0.04],
    [-0.46, -0.18],
    [-0.43, -0.42],
    [-0.3, -0.63],
    [-0.2, -0.5],
    [-0.1, -0.74],
    [0.04, -1.0],
    [0.2, -0.74],
    [0.35, -0.53],
    [0.45, -0.3],
    [0.42, -0.08],
    [0.27, 0.05],
  ];
  const CORE: [number, number][] = [
    [0, 0.02],
    [-0.17, -0.1],
    [-0.15, -0.3],
    [0.01, -0.52],
    [0.14, -0.3],
    [0.16, -0.1],
  ];
  const pts = (list: [number, number][]): number[] => list.flatMap(([u, v]) => [x + u * h, y + v * h]);
  G.poly(pts(OUT))
    .fill({ color, alpha: 0.97 * alpha })
    .stroke({ width: 1, color: under, alpha: 0.9 * alpha, join: 'round' });
  G.poly(pts(CORE)).fill({ color: under, alpha: 0.72 * alpha });
}
