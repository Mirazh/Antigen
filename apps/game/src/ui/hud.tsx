/**
 * HUD забега — раскладка «Препарата» v3 (D288, GDD §14.2, §14.3): верхняя полоса, нижняя полоса и то,
 * что лежит на поле поверх канваса, — подписи слоёв, подпись выбранной башни, карточка врага и
 * сообщения.
 *
 * **Разметка — компонент, значения — через `ref` (D249).** Скелет рисует React, а числа, меняющиеся по
 * ходу волны, — АТФ, HP ядра с полосой и меткой состояния, номер волны, время волны, прогресс,
 * поколение и сид — пишет `writeValues` (подписка на стор) и `frame` (кадр приложения) прямо в узлы.
 * Коммита React на кадр нет.
 *
 * **Строки — только `t()`.** Подпись и значение — два узла и два ключа (`ui.hud.label.*`,
 * `ui.hud.value.*`): число не приклеивается к слову в коде (§14.6).
 *
 * **Чисел игры здесь нет** (§18.5): число волн и стартовое HP ядра — из ручек, пороги состояний
 * ядра — из `presentation.json` (D286).
 */
import type { BiomeData, ContentIndex, Layout } from '@antigen/core';
import { CellType } from '@antigen/core';
import type { CSSProperties, ReactElement, RefObject } from 'react';
import { createRef, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { t } from '../i18n/index';
import { CELL_PX } from '../render/app';
import type { CreatureInfo, CreatureRegistry } from '../render/creatures';
import type { OrganState } from '../render/preparat/bodies';
import { organState } from '../render/preparat/bodies';
import type { Store, UiState } from '../state/store';
import { affordableTower } from './build-panel';
import type { Rect, UiLayout } from './layout';
import { selectCreature, toggleBuild, toggleRoutes, unwind } from './selection';
import { statusLine } from './status';
import { creatureKind, geneLines, nicheOf } from './threats';
import { useStoreExcept } from './use-store';

/** Пороги состояний ядра в промилле от стартового HP (D286). */
export interface CoreThresholds {
  damagedBelowPermille: number;
  criticalAtOrBelowPermille: number;
}

/** Всё, что HUD берёт снаружи. */
export interface HudDeps {
  store: Store<UiState>;
  content: ContentIndex;
  registry: CreatureRegistry;
  /** Расстановка игрока: подпись выбранной башни стоит над её башнями на поле. */
  layout: Layout;
  /** Биом: карточка врага не встаёт на сосуды и башни (исследование v2-34). */
  biome: BiomeData;
  /** Секунд идущей волны по тикам лок-степа: журнал молчит, пока на поле никого нет. */
  waveSeconds(): number;
  thresholds: CoreThresholds;
  /** Слой тостов (§14.3, слой 5): сообщения на поле живут там и кликов не ловят. */
  toastRoot: HTMLElement;
  /** «Готов» — единственный выход из фазы строительства (§4.2). */
  onReady(): void;
  /**
   * Плашка HP и числа выбранного врага на поле (D325), прямоугольники в px окна `[x, y, w, h]`:
   * карточка врага их не закрывает. Без мира поля — пусто.
   */
  fieldLabels?(): readonly (readonly [number, number, number, number])[];
}

/** Поднятый HUD. */
export interface MountedHud {
  /** Кадр: время и прогресс волны, место карточки врага, снятие ушедшего с поля врага. */
  frame(): void;
  /** Видна ли подсказка «i»: шаг «назад» прячет сначала её (D288, D293). */
  infoVisible(): boolean;
  /** Спрятать подсказку «i». */
  closeInfo(): void;
  /** Снять HUD. */
  unmount(): void;
}

/** Узлы значений, которые пишет `writeValues` и `frame`. */
interface HudRefs {
  atpStat: RefObject<HTMLDivElement | null>;
  coreStat: RefObject<HTMLDivElement | null>;
  waveStat: RefObject<HTMLDivElement | null>;
  closeInfo: RefObject<(() => void) | null>;
  atp: RefObject<HTMLElement | null>;
  income: RefObject<HTMLElement | null>;
  core: RefObject<HTMLElement | null>;
  coreMax: RefObject<HTMLElement | null>;
  coreBar: RefObject<HTMLDivElement | null>;
  coreFill: RefObject<HTMLElement | null>;
  coreLoss: RefObject<HTMLElement | null>;
  coreState: RefObject<HTMLElement | null>;
  wave: RefObject<HTMLElement | null>;
  time: RefObject<HTMLElement | null>;
  progress: RefObject<HTMLDivElement | null>;
  progressFill: RefObject<HTMLElement | null>;
  seed: RefObject<HTMLParagraphElement | null>;
  generation: RefObject<HTMLParagraphElement | null>;
  info: RefObject<HTMLDivElement | null>;
  tip: RefObject<HTMLDivElement | null>;
  ctip: RefObject<HTMLDivElement | null>;
}

/** Промилле: доли HP и засечки полосы (D286). */
const PERMILLE = 1000;

/** Сколько живёт сообщение на поле, мс реального времени (исследование v3). */
const NOTE_MS = 2600;

/** Сколько видна карточка погибшего или прорвавшегося выбранного врага, мс: время остатка гибели (D290). */
const GONE_MS = 1200;

/** Сколько видна последняя потеря на полосе ядра, мс. */
const LOSS_MS = 600;

/** Знаков в записи сида (§12.6): восемь hex. */
const SEED_DIGITS = 8;

/**
 * Сид на экране — восемь hex в верхнем регистре (§12.6, §14.2), беззнаково и с ведущими нулями:
 * `masterSeed` — Int32 (§17.3), и знак минус дал бы сид, который не повторить челленджем.
 *
 * @param seed сид забега
 */
export function seedHex(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(SEED_DIGITS, '0');
}

/**
 * Время волны «м:сс» — две половины плейсхолдерами, секунды двумя знаками.
 *
 * @param seconds секунд волны
 */
export function waveTime(seconds: number): { minutes: string; seconds: string } {
  const s = Math.max(0, Math.floor(seconds));
  return { minutes: String(Math.floor(s / 60)), seconds: String(s % 60).padStart(2, '0') };
}

/**
 * Идёт ли размещение: фаза строительства и выбранная башня по карману (D253, D257).
 *
 * @param s снимок стора
 * @param content индекс контента
 */
export function placingTower(s: Readonly<UiState>, content: ContentIndex): string | null {
  const build = s.run === null || s.run.state === 'build';
  return build ? (affordableTower(s.selectedTower, s.atp, content)?.id ?? null) : null;
}

/** Где был последний клик по полю, CSS px окна: у этой точки встаёт отказ постройки. */
let lastPoint: { x: number; y: number } | null = null;

/**
 * Запомнить точку клика по полю: отказ постройки встанет у неё.
 *
 * @param x по горизонтали, CSS px окна
 * @param y по вертикали, CSS px окна
 */
export function rememberPoint(x: number, y: number): void {
  lastPoint = { x, y };
}

/**
 * Шаг «назад» — правая кнопка мыши по полю (D293): сначала подсказка «i», затем выбранное — последнее
 * включённое. Прежде его делал Escape (D288); теперь Esc — пауза.
 *
 * @param store стор интерфейса
 * @param hud поднятый HUD
 */
export function unwindSelection(store: Store<UiState>, hud: Pick<MountedHud, 'infoVisible' | 'closeInfo'>): void {
  if (hud.infoVisible()) {
    hud.closeInfo();
    return;
  }
  const patch = unwind(store.get());
  if (patch !== null) store.set(patch);
}

/**
 * Поднять HUD в его слое.
 *
 * @param root корень слоя HUD (`#hud`, слой 1 §14.3)
 * @param deps стор, контент, реестр существ, расстановка, пороги ядра
 */
export function mountHud(root: HTMLElement, deps: HudDeps): MountedHud {
  const refs: HudRefs = {
    atpStat: createRef(),
    coreStat: createRef(),
    waveStat: createRef(),
    closeInfo: createRef(),
    atp: createRef(),
    income: createRef(),
    core: createRef(),
    coreMax: createRef(),
    coreBar: createRef(),
    coreFill: createRef(),
    coreLoss: createRef(),
    coreState: createRef(),
    wave: createRef(),
    time: createRef(),
    progress: createRef(),
    progressFill: createRef(),
    seed: createRef(),
    generation: createRef(),
    info: createRef(),
    tip: createRef(),
    ctip: createRef(),
  };
  const gone = new GoneTracker(deps);
  // Клик мышью фокус в кнопке не держит: иначе следующий Enter нажал бы её снова, а не «Готов» (D294).
  const blur = (e: MouseEvent): void => {
    const b = (e.target as Element | null)?.closest('button');
    if (b !== null && b !== undefined && e.detail > 0) b.blur();
  };
  root.addEventListener('click', blur);
  const reactRoot = createRoot(root);
  // Синхронный коммит: `writeValues` зовут сразу за монтированием, и узлы обязаны уже существовать.
  flushSync(() => {
    reactRoot.render(<Hud deps={deps} refs={refs} gone={gone} />);
  });

  const last = new Map<string, string>();
  const put = (ref: RefObject<HTMLElement | null>, key: string, text: string): void => {
    const el = ref.current;
    if (el === null || last.get(key) === text) return;
    last.set(key, text);
    el.textContent = text;
  };
  const label = (ref: RefObject<HTMLElement | null>, key: string, text: string): void => {
    const el = ref.current;
    if (el === null || last.get(key) === text) return;
    last.set(key, text);
    el.setAttribute('aria-label', text);
  };
  const tip = (ref: RefObject<HTMLElement | null>, key: string, text: string | null): void => {
    const el = ref.current;
    if (el === null || last.get(key) === (text ?? '')) return;
    last.set(key, text ?? '');
    if (text === null) el.removeAttribute('title');
    else el.title = text;
  };
  let lossUntil = 0;
  let lastLive: number | null = null;

  const writeValues = (s: Readonly<UiState>): void => {
    const run = s.run;
    if (run === null) return;
    const max = deps.content.tuning.run.coreHp;
    const hp = s.coreHpLive ?? run.coreHp;
    put(refs.atp, 'atp', t('ui.hud.value.atp', { atp: s.atp }));
    // Доход прошлой волны (D321): «+N» за числом, разбивка — подсказкой браузера (`title`), а не
    // своей всплывающей: её пришлось бы закрывать Esc, а Esc — пауза (D307, D293).
    // Только в фазе строительства: в отчёте (после последней волны он висит до дедлайна) и после
    // победы тратить некуда. Сумма — `total` ядра, а не своё сложение слагаемых.
    const inc = run.state === 'build' ? s.income : null;
    put(refs.income, 'income', inc === null ? '' : t('ui.hud.value.income', { income: inc.total }));
    tip(refs.income, 'incomeTitle', inc === null ? null : t('ui.hud.income_title', { ...inc }));
    put(refs.core, 'core', t('ui.hud.value.core', { hp }));
    put(refs.coreMax, 'coreMax', t('ui.hud.value.core_max', { max }));
    put(refs.wave, 'wave', t('ui.hud.value.wave', { wave: run.wave, waves: deps.content.tuning.run.waves }));
    // Подписи для экранного чтеца — прежними ключами полосы §14.2: «АТФ 118», «Волна 7/20», «Ядро 840»;
    // в фазе строительства после волны подпись АТФ несёт и разбивку дохода (`ui.hud.atp_income`, D321).
    label(
      refs.atpStat,
      'atpLabel',
      inc === null
        ? t('ui.hud.atp', { atp: s.atp })
        : t('ui.hud.atp_income', { atp: s.atp, ...inc, income: inc.total }),
    );
    label(refs.waveStat, 'waveLabel', t('ui.hud.wave', { wave: run.wave, waves: deps.content.tuning.run.waves }));
    label(refs.coreStat, 'coreLabel', t('ui.hud.core', { hp }));
    put(refs.seed, 'seed', t('ui.hud.seed', { seed: seedHex(run.masterSeed) }));
    put(refs.generation, 'generation', t('ui.hud.generation', { generation: run.generation }));
    const permille = max > 0 ? Math.trunc((Math.max(0, hp) * PERMILLE) / max) : 0;
    const state: OrganState = organState(
      permille,
      deps.thresholds.damagedBelowPermille,
      deps.thresholds.criticalAtOrBelowPermille,
    );
    put(refs.coreState, 'state', t(`ui.core.state.${state}`));
    const bar = refs.coreBar.current;
    const fill = refs.coreFill.current;
    const loss = refs.coreLoss.current;
    const pill = refs.coreState.current;
    if (bar !== null && fill !== null && loss !== null && pill !== null) {
      bar.dataset.state = state;
      pill.dataset.state = state;
      bar.setAttribute('aria-label', t('ui.hud.core_aria', { hp, max }));
      fill.style.width = `${permille / 10}%`;
      // Последняя потеря — светлый отрезок справа от заливки, пока горит вспышка прорыва (D286). Только
      // между двумя живыми числами волны: конец волны возвращает полосу к модели забега, и её скачок
      // вверх и обратно потерей не является.
      const live = s.coreHpLive;
      if (live !== null && lastLive !== null && live < lastLive && max > 0) {
        loss.style.left = `${permille / 10}%`;
        loss.style.width = `${((lastLive - live) * 100) / max}%`;
        lossUntil = performance.now() + LOSS_MS;
      }
      if (live === null) loss.style.width = '0%';
      lastLive = live;
    }
  };
  writeValues(deps.store.get());
  const unsubscribe = deps.store.subscribe(writeValues);

  const frame = (): void => {
    const s = deps.store.get();
    const run = s.run;
    const inWave = run !== null && run.state === 'wave';
    put(refs.time, 'time', t('ui.hud.value.time', waveTime(inWave ? deps.waveSeconds() : 0)));
    const p = deps.registry.progress();
    const pct = run === null || run.state === 'build' ? 0 : p.total > 0 ? Math.round((p.resolved * 100) / p.total) : 0;
    const pf = refs.progressFill.current;
    const pb = refs.progress.current;
    if (pf !== null && pb !== null && last.get('progress') !== String(pct)) {
      last.set('progress', String(pct));
      pf.style.width = `${pct}%`;
      pb.setAttribute('aria-valuenow', String(pct));
    }
    const loss = refs.coreLoss.current;
    if (loss !== null && lossUntil > 0 && performance.now() > lossUntil) {
      loss.style.width = '0%';
      lossUntil = 0;
    }
    gone.frame(s);
    // Враг под курсором ушёл с поля — карточка по наведению гаснет, а не висит над пустым местом.
    if (s.peek !== null && !deps.registry.byId.has(s.peek)) deps.store.set({ peek: null });
    placeCreatureCard(refs.ctip.current, s, deps, gone);
  };
  frame();

  return {
    frame,
    // Видна ли подсказка — по тому же условию, что и в CSS: открыта нажатием (D307). Вычисленный стиль
    // спрашивать нельзя: без таблицы стилей он всегда «виден».
    infoVisible: (): boolean => refs.info.current?.dataset.open === 'true',
    closeInfo: (): void => {
      // Через состояние компонента, а не мимо него: иначе React и DOM расходятся, и следующее нажатие
      // на «i» ничего не открывает.
      flushSync(() => refs.closeInfo.current?.());
    },
    unmount: (): void => {
      unsubscribe();
      gone.dispose();
      root.removeEventListener('click', blur);
      reactRoot.unmount();
    },
  };
}

/** Ушедший с поля выбранный враг: кто, что с ним стало и когда снять выбор. */
interface GoneInfo {
  c: CreatureInfo;
  how: 'died' | 'leaked';
  until: number;
}

/**
 * Выбранный враг ушёл с поля: погиб или прорвался в ядро (D288). Его карточка ещё `GONE_MS` говорит,
 * что с ним стало, а потом выбор снимается сам — сообщением у места, где его видели.
 */
class GoneTracker {
  private info: GoneInfo | null = null;
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  /** Время прошлого кадра: на паузе срок снятия стоит, как и остаток гибели (решение 28 журнала). */
  private lastFrame = 0;

  constructor(private readonly deps: HudDeps) {
    deps.registry.listen({
      death: (c): void => this.gone(c, 'died'),
      leak: (c): void => this.gone(c, 'leaked'),
    });
  }

  /**
   * Подписка компонента карточки: снимок сменился.
   *
   * @param fn слушатель
   */
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return (): void => {
      this.listeners.delete(fn);
    };
  };

  /** Снимок для `useSyncExternalStore`: объект меняется только при смене ушедшего. */
  get = (): GoneInfo | null => this.info;

  private gone(c: CreatureInfo, how: 'died' | 'leaked'): void {
    if (this.deps.store.get().creature !== c.id) return;
    this.info = { c, how, until: performance.now() + GONE_MS };
    for (const fn of this.listeners) fn();
  }

  /**
   * Кадр: срок вышел — снять выбор и сказать почему.
   *
   * @param s снимок стора
   */
  frame(s: Readonly<UiState>): void {
    const now = performance.now();
    const dt = this.lastFrame > 0 ? now - this.lastFrame : 0;
    this.lastFrame = now;
    const info = this.info;
    if (info === null) return;
    if (s.paused) info.until += dt;
    if (s.creature !== info.c.id) {
      this.clear();
      return;
    }
    if (performance.now() < info.until) return;
    const L = s.layout;
    const x = L === null ? 0 : L.field.x + info.c.px * L.field.s;
    const y = L === null ? 0 : L.field.y + info.c.py * L.field.s;
    this.clear();
    this.deps.store.set({
      ...selectCreature(s, null),
      note: {
        key: info.how === 'died' ? 'ui.toast.selected_died' : 'ui.toast.selected_leaked',
        x,
        y,
        seq: ++this.seq,
      },
    });
  }

  private clear(): void {
    this.info = null;
    for (const fn of this.listeners) fn();
  }

  /** Отписать компоненты. */
  dispose(): void {
    this.listeners.clear();
  }
}

/** Место прошлого кадра и время переезда карточки: карточка не прыгает туда-обратно. */
const cardPlace = { at: -1, moved: 0, id: -1 };

/** Прежнее место держится, пока не хуже лучшего больше чем на столько (исследование v3). */
const CARD_HOLD_COST = 6;
/** И не меньше стольких мс после переезда (исследование v3). */
const CARD_HOLD_MS = 1200;
/** Цена закрытой карточкой башни или клетки ядра — против единицы за клетку сосуда (исследование v3). */
const COVER_TOWER = 50;

/**
 * Сколько клеток сосуда (по одной) и башен с ядром (по `COVER_TOWER`) закрывает прямоугольник окна.
 *
 * @param x левый край, CSS px окна
 * @param y верхний край
 * @param w ширина
 * @param h высота
 * @param F поле в окне
 * @param biome биом
 * @param layout расстановка
 */
function coverCost(
  x: number,
  y: number,
  w: number,
  h: number,
  F: { x: number; y: number; s: number },
  biome: BiomeData,
  layout: Layout,
): number {
  const cell = CELL_PX * F.s;
  let n = 0;
  for (let r = Math.floor((y - F.y) / cell); r <= Math.floor((y + h - 1 - F.y) / cell); r++) {
    for (let c = Math.floor((x - F.x) / cell); c <= Math.floor((x + w - 1 - F.x) / cell); c++) {
      if (c < 0 || r < 0 || c >= biome.width || r >= biome.height) continue;
      const v = biome.cells[r * biome.width + c];
      if (v === CellType.tissue || v === CellType.spawn_vessel) n += 1;
      else if (v === CellType.core_organ) n += COVER_TOWER;
      if (layout.towers.some((tw) => tw.x === c && tw.y === r)) n += COVER_TOWER;
    }
  }
  return n;
}

/**
 * Поставить карточку врага рядом с ним: одно из четырёх мест вокруг, не на нём и не на соседях, в
 * пределах поля (исследование v2-34). Прежнее место держится, пока оно не хуже лучшего заметно, и не
 * меньше 1,2 с после переезда.
 *
 * @param card карточка
 * @param s снимок стора
 * @param deps реестр существ, биом, расстановка
 * @param gone ушедший выбранный враг
 */
function placeCreatureCard(card: HTMLDivElement | null, s: Readonly<UiState>, deps: HudDeps, gone: GoneTracker): void {
  const { registry, biome } = deps;
  const L = s.layout;
  if (card === null || L === null || card.hidden) return;
  const id = s.creature ?? s.peek;
  const g0 = gone.get();
  const c = id === null ? undefined : (registry.byId.get(id) ?? (g0?.c.id === id ? g0.c : undefined));
  if (c === undefined) return;
  const F = L.field;
  const px = F.x + c.px * F.s;
  const py = F.y + c.py * F.s;
  // Карточка меряется в пикселях раскладки, а на экране она в `ui` раз больше (D303).
  const w = card.offsetWidth * L.ui;
  const h = card.offsetHeight * L.ui;
  const gap = 22 * F.s;
  const dy = 16 * F.s;
  const m = 16 * F.s;
  // Плашка HP и числа выбранного (D325) стоят под телом и над ним: нижние места карточки встают под
  // подписи, верхние — над ними, иначе карточка и подписи делили бы одну полосу у тела.
  const labels = deps.fieldLabels?.() ?? [];
  let below = py + dy;
  let above = py - dy;
  for (const [bx, by, bw, bh] of labels) {
    if (bx > px + gap + w || bx + bw < px - gap - w) continue;
    if (by >= py) below = Math.max(below, by + bh + 4);
    else above = Math.min(above, by - 4);
  }
  const spots = [
    [px + gap, below],
    [px - w - gap, below],
    [px + gap, above - h],
    [px - w - gap, above - h],
  ].map(([x, y]) => {
    const cx = Math.max(F.x + 4, Math.min(x, F.x + F.w - w - 4));
    const cy = Math.max(F.y + 4, Math.min(y, F.y + F.h - h - 4));
    // Клетки сосуда под карточкой — по одной, башни и ядро — дороже: их закрывать нельзя (v2-34).
    let cost = coverCost(cx, cy, w, h, F, biome, deps.layout);
    if (px > cx - m && px < cx + w + m && py > cy - m && py < cy + h + m) cost += 100;
    // плашку HP и числа выбранного (D325) карточка не закрывает: это тот же выбор, что и она
    for (const [bx, by, bw, bh] of labels) {
      if (bx < cx + w && bx + bw > cx && by < cy + h && by + bh > cy) cost += 100;
    }
    for (const o of registry.live()) {
      if (o.id === c.id || !o.placed) continue;
      const ox = F.x + o.px * F.s;
      const oy = F.y + o.py * F.s;
      if (ox > cx - 8 && ox < cx + w + 8 && oy > cy - 8 && oy < cy + h + 8) cost += 1;
    }
    return { x: cx, y: cy, cost };
  });
  let k = spots.reduce((b, q, i) => (q.cost < spots[b].cost ? i : b), 0);
  const now = performance.now();
  if (cardPlace.id === c.id && cardPlace.at >= 0 && spots[cardPlace.at].cost < 100) {
    if (spots[cardPlace.at].cost <= spots[k].cost + CARD_HOLD_COST || now - cardPlace.moved < CARD_HOLD_MS) {
      k = cardPlace.at;
    } else cardPlace.moved = now;
  }
  cardPlace.at = k;
  cardPlace.id = c.id;
  card.style.left = `${Math.round(spots[k].x)}px`;
  card.style.top = `${Math.round(spots[k].y)}px`;
}

/**
 * Скелет HUD: полосы, подписи на поле, карточка врага, сообщения.
 *
 * @param props зависимости, узлы значений, ушедший выбранный враг
 */
function Hud(props: { deps: HudDeps; refs: HudRefs; gone: GoneTracker }): ReactElement {
  const { deps, refs, gone } = props;
  const s = useStoreExcept(deps.store, HUD_IGNORE);
  return (
    <>
      <TopBar deps={deps} refs={refs} s={s} />
      <BottomBar deps={deps} refs={refs} s={s} />
      <FieldChips deps={deps} s={s} />
      <TowerTags deps={deps} s={s} />
      <CreatureCard deps={deps} refs={refs} s={s} gone={gone} />
      <FieldNote s={s} deps={deps} />
    </>
  );
}

/** Поля стора, которых разметка HUD не рисует: HP ядра пишет `writeValues`, клетку читает поле (D249). */
const HUD_IGNORE = ['coreHpLive', 'hoverCell', 'hoverOut', 'loading'] as const;

/**
 * Прямоугольник полосы — стилем из раскладки: место в CSS px окна, размер в пикселях раскладки и
 * масштаб интерфейса (D303), так что на экране полоса ложится ровно в посчитанный прямоугольник.
 *
 * @param L раскладка или `null` до первой подгонки
 * @param r прямоугольник раскладки
 */
function place(L: UiLayout | null, r: (L: UiLayout) => Rect): CSSProperties {
  if (L === null) return {};
  const q = r(L);
  return { left: q.x, top: q.y, width: q.w / L.ui, height: q.h / L.ui, transform: uiTransform(L) };
}

/**
 * Масштаб коробки интерфейса (D302, D303): её стили писаны в пикселях раскладки.
 *
 * @param L раскладка или `null` до первой подгонки
 */
function uiTransform(L: UiLayout | null): string {
  return `scale(${L?.ui ?? 1})`;
}

/**
 * Верхняя полоса: АТФ, ядро, волна, время волны; справа — слои и «i» (D288).
 *
 * @param props зависимости, узлы значений, снимок
 */
function TopBar(props: { deps: HudDeps; refs: HudRefs; s: Readonly<UiState> }): ReactElement {
  const { deps, refs, s } = props;
  // Подсказка «i» открывается и закрывается только нажатием — мышью или Enter (D307): всплывающее по
  // наведению или фокусу пришлось бы закрывать с клавиатуры (WCAG 1.4.13), а Esc — пауза (D293).
  const [open, setOpen] = useState(false);
  // Шаг «назад» (правая кнопка, D293) прячет подсказку через состояние компонента (`closeInfo` HUD).
  refs.closeInfo.current = (): void => setOpen(false);
  const ticks = [deps.thresholds.damagedBelowPermille, deps.thresholds.criticalAtOrBelowPermille];
  return (
    <div className="top bar" style={place(s.layout, (L) => L.top)} data-hud="top">
      <div className="stat" role="group" ref={refs.atpStat}>
        <span className="stat__k" aria-hidden="true">
          {t('ui.hud.label.atp')}
        </span>
        <span className="stat__v" aria-hidden="true">
          <span data-hud="atp" ref={refs.atp} />
          <small className="stat__gain" data-hud="atp-income" ref={refs.income} />
        </span>
      </div>
      <div className="stat core" role="group" ref={refs.coreStat}>
        <div className="stat">
          <span className="stat__k">{t('ui.hud.label.core')}</span>
          <span className="stat__v">
            <span data-hud="core" ref={refs.core} />
            <small ref={refs.coreMax} />
          </span>
        </div>
        <div className="corebar" role="img" data-hud="core-bar" ref={refs.coreBar}>
          <i className="corebar__fill" data-hud="core-bar-fill" ref={refs.coreFill} />
          <b className="corebar__loss" ref={refs.coreLoss} />
          {ticks.map((p) => (
            <u key={p} className="corebar__tick" style={{ left: `${p / 10}%` }} />
          ))}
        </div>
        <span className="state-pill" data-hud="core-state" ref={refs.coreState} />
      </div>
      <div className="stat" role="group" ref={refs.waveStat}>
        <span className="stat__k" aria-hidden="true">
          {t('ui.hud.label.wave')}
        </span>
        <span className="stat__v" data-hud="wave" ref={refs.wave} aria-hidden="true" />
      </div>
      <div className="stat">
        <span className="stat__k">{t('ui.hud.label.time')}</span>
        <span className="stat__v" data-hud="time" ref={refs.time} />
      </div>
      <div className="tools">
        <button
          type="button"
          tabIndex={0}
          data-hud="routes"
          aria-pressed={s.routes}
          aria-keyshortcuts="M"
          title={t('ui.layer.routes_title')}
          onClick={(): void => deps.store.set(toggleRoutes(deps.store.get()))}
        >
          <span>{t('ui.layer.routes')}</span> <span className="kbd">{t('ui.layer.routes_key')}</span>
        </button>
        <button
          type="button"
          tabIndex={0}
          data-hud="build"
          aria-pressed={s.buildLayer}
          aria-keyshortcuts="G"
          title={t('ui.layer.build_title')}
          onClick={(): void => deps.store.set(toggleBuild(deps.store.get()))}
        >
          <span>{t('ui.layer.build')}</span> <span className="kbd">{t('ui.layer.build_key')}</span>
        </button>
        <div className="info" ref={refs.info} data-open={open}>
          <button
            type="button"
            tabIndex={0}
            className="info__button"
            data-hud="info"
            aria-label={t('ui.info.aria')}
            aria-expanded={open}
            aria-controls="hud-info"
            onClick={(): void => setOpen(!open)}
          >
            {t('ui.info.button')}
          </button>
          <div className="info__tip" id="hud-info" role="note" ref={refs.tip}>
            <p data-hud="generation" ref={refs.generation} />
            <p className="info__seed" data-hud="seed" ref={refs.seed} />
            <p>{t('ui.info.keys')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Нижняя полоса: прогресс волны, строка состояния, пауза и скорость, «Готов» (D288).
 *
 * @param props зависимости, узлы значений, снимок
 */
function BottomBar(props: { deps: HudDeps; refs: HudRefs; s: Readonly<UiState> }): ReactElement {
  const { deps, refs, s } = props;
  const run = s.run;
  const status = statusLine(s, deps.content, deps.registry, deps.content.tuning.run.waves, (id) =>
    deps.layout.towers.some((tw) => tw.type === id),
  );
  const sub =
    run === null || run.state === 'build'
      ? 'ui.ready.sub.build'
      : run.state === 'victory' || run.state === 'defeat'
        ? 'ui.ready.sub.over'
        : 'ui.ready.sub.wave';
  return (
    <div className="bottom bar" style={place(s.layout, (L) => L.bottom)} data-hud="bottom">
      <div
        className="pbar"
        role="progressbar"
        aria-label={t('ui.hud.progress_aria', { wave: run?.wave ?? 1 })}
        aria-valuemin={0}
        aria-valuemax={100}
        ref={refs.progress}
      >
        <i className="pbar__fill" ref={refs.progressFill} />
      </div>
      <div className="status" role="status" aria-live="polite" data-hud="status">
        {status.paused && <span className="status__pause">{t('ui.status.paused')}</span>}
        <span>{status.text}</span>
      </div>
      <div className="speed">
        <button
          type="button"
          tabIndex={0}
          data-hud="play"
          aria-label={t(s.paused ? 'ui.button.play_aria' : 'ui.button.pause_aria')}
          aria-keyshortcuts="Space Escape"
          onClick={(): void => deps.store.set({ paused: !deps.store.get().paused })}
        >
          {t(s.paused ? 'ui.button.play' : 'ui.button.pause')}
        </button>
        {/* ×3 — с первой волны: C1 открывает его после победы, а мета-прогресса в фазе 0 нет (D292). */}
        {[1, 2, 3].map((k) => (
          <button
            key={k}
            type="button"
            tabIndex={0}
            data-hud={`speed-${k}`}
            aria-pressed={s.speed === k}
            aria-keyshortcuts="F"
            aria-label={t('ui.button.speed_aria', { k })}
            onClick={(): void => deps.store.set({ speed: k })}
          >
            {t('ui.button.speed', { k })}
          </button>
        ))}
      </div>
      <button
        type="button"
        tabIndex={0}
        className="ready"
        data-hud="ready"
        aria-keyshortcuts="Enter"
        disabled={run === null || run.state !== 'build'}
        onClick={deps.onReady}
      >
        <span>{t('ui.button.ready')}</span>
        <small>{t(sub)}</small>
      </button>
    </div>
  );
}

/**
 * Подписи слоёв на поле: «Кратчайшие пути» и легенда «Где строить» (D288). Легенда видна и при
 * размещении: слой «Где строить» включается выбором башни сам.
 *
 * @param props зависимости, снимок
 */
function FieldChips(props: { deps: HudDeps; s: Readonly<UiState> }): ReactElement | null {
  const { deps, s } = props;
  const L = s.layout;
  const buildShown = s.buildLayer || placingTower(s, deps.content) !== null;
  if (L === null || (!s.routes && !buildShown)) return null;
  return (
    <div
      className="chips"
      style={{
        left: L.field.x + 6 * L.ui,
        top: L.field.y + (L.big ? 5 : 3) * L.ui,
        width: (L.field.w - 12 * L.ui) / L.ui,
        transform: uiTransform(L),
      }}
      data-hud="chips"
    >
      {s.routes && (
        <div className="chip">
          <span className="chip__sw" data-kind="arrow" aria-hidden="true" />
          <span>{t('ui.chip.routes')}</span>
        </div>
      )}
      {buildShown && (
        <div className="chip">
          <b>{t('ui.chip.build_title')}</b>
          <span className="chip__sw" data-kind="ok" />
          <span>{t('ui.chip.build_ok')}</span>
          <span className="chip__sw" data-kind="busy" />
          <span>{t('ui.chip.build_busy')}</span>
          <span className="chip__sw" data-kind="path" />
          <span>{t('ui.chip.build_path')}</span>
        </div>
      )}
    </div>
  );
}

/**
 * Подпись выбранной башни над её башнями на поле (D288).
 *
 * @param props зависимости, снимок
 */
function TowerTags(props: { deps: HudDeps; s: Readonly<UiState> }): ReactElement | null {
  const { deps, s } = props;
  const L = s.layout;
  const type = s.selectedTower;
  if (L === null || type === null) return null;
  const F = L.field;
  return (
    <>
      {deps.layout.towers
        .filter((tw) => tw.type === type)
        .map((tw) => (
          <div
            key={tw.id}
            className="ttag"
            aria-hidden="true"
            data-hud="tower-tag"
            style={{
              left: F.x + (tw.x + 0.5) * CELL_PX * F.s,
              top: F.y + (tw.y * CELL_PX - 8) * F.s,
              // Подпись стоит серединой низа над башней и растёт вместе с интерфейсом (D303).
              transform: `${uiTransform(L)} translate(-50%, -100%)`,
            }}
          >
            {t(`${type.replace(':', '.')}.name`)}
          </div>
        ))}
    </>
  );
}

/**
 * Карточка врага: выбранного или того, что под курсором дольше 300 мс (D288). Место ставит `frame`.
 *
 * @param props зависимости, узлы, снимок, ушедший враг
 */
function CreatureCard(props: { deps: HudDeps; refs: HudRefs; s: Readonly<UiState>; gone: GoneTracker }): ReactElement {
  const { deps, refs, s, gone } = props;
  const goneInfo = useSyncExternalStore(gone.subscribe, gone.get);
  const id = s.creature ?? s.peek;
  const c = id === null ? undefined : (deps.registry.byId.get(id) ?? (goneInfo?.c.id === id ? goneInfo.c : undefined));
  const cards = s.run?.cards ?? [];
  const who = c === undefined ? null : creatureKind(c, cards, deps.registry.spec(), deps.content);
  const gen = cards[0]?.gen ?? s.run?.generation ?? 1;
  const lines = c === undefined ? [] : geneLines(c.genome, deps.content);
  const status = goneInfo !== null && goneInfo.c.id === id ? goneInfo.how : null;
  return (
    <div
      className="ctip"
      role="group"
      aria-label={t('ui.creature.aria')}
      hidden={c === undefined}
      ref={refs.ctip}
      style={{ transform: uiTransform(s.layout) }}
      data-hud="creature"
    >
      {s.creature !== null && (
        <button
          type="button"
          tabIndex={0}
          className="ctip__x"
          aria-label={t('ui.creature.close_aria')}
          onClick={(e): void => {
            deps.store.set(selectCreature(deps.store.get(), null));
            // С клавиатуры кнопка исчезает вместе с карточкой — фокус переезжает на паузу.
            if (e.detail === 0) document.querySelector<HTMLElement>('[data-hud="play"]')?.focus();
          }}
        >
          {t('ui.button.close')}
        </button>
      )}
      {who !== null && who.kind === 'carrier' && (
        <>
          <b className="ctip__head">{t('ui.creature.carrier', { niche_name: nicheOf(who.card) })}</b>
          <div className="ctip__sub">{t('ui.creature.carrier_sub', { gen: who.card.gen })}</div>
        </>
      )}
      {who !== null && who.kind === 'wild' && <b className="ctip__head">{t('ui.creature.wild')}</b>}
      {who !== null && who.kind === 'other' && (
        <>
          <b className="ctip__head">{t('ui.creature.other')}</b>
          <div className="ctip__sub">{t('ui.creature.other_sub', { gen })}</div>
        </>
      )}
      {status !== null && (
        <div className="ctip__sub">
          <b>{t(status === 'died' ? 'ui.creature.dying' : 'ui.creature.leaking')}</b>
        </div>
      )}
      {lines.length > 0 && (
        <ul>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Сообщение на поле рядом с точкой: справка по клетке, отказ постройки, снятый выбор (D288). Живёт
 * `NOTE_MS`; отказ постройки держит свой срок точка входа (§14.2, 1,5 с).
 *
 * @param props снимок, зависимости
 */
function FieldNote(props: { s: Readonly<UiState>; deps: HudDeps }): ReactElement | null {
  const { s, deps } = props;
  const note = s.note;
  const ref = useRef<HTMLParagraphElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (note === null) return;
    const timer = setTimeout(() => {
      if (deps.store.get().note?.seq === note.seq) deps.store.set({ note: null });
    }, NOTE_MS);
    return (): void => clearTimeout(timer);
  }, [note, deps.store]);
  const L = s.layout;
  useEffect(() => {
    const el = ref.current;
    if (el === null || L === null || (note === null && s.refusal === null)) {
      setPos(null);
      return;
    }
    const F = L.field;
    // Сообщение меряется в пикселях раскладки, а на экране оно в `ui` раз больше (D303).
    const w = el.offsetWidth * L.ui;
    const h = el.offsetHeight * L.ui;
    // Отказ без клика по полю (действие пришло не с поля) встаёт над серединой поля.
    const at = note ?? lastPoint ?? { x: F.x + F.w / 2, y: F.y + 60 };
    setPos({
      left: Math.max(F.x + 6, Math.min(at.x - w / 2, F.x + F.w - w - 6)),
      top: Math.max(F.y + 6, at.y - h - 14),
    });
  }, [note, s.refusal, L]);
  const text = note !== null ? t(note.key, note.params) : s.refusal !== null ? t(s.refusal) : null;
  if (text === null) return null;
  return createPortal(
    <p
      className="note"
      role="status"
      ref={ref}
      style={{ ...(pos ?? { left: 0, top: 0, visibility: 'hidden' }), transform: uiTransform(L) }}
      data-hud="note"
    >
      {text}
    </p>,
    deps.toastRoot,
  );
}
