/**
 * Панель забега — раскладка «Препарата» v3 (D288, GDD §14.2, §14.3): три карточки угроз постоянной
 * высоты, нижняя зона с подробностями и магазин.
 *
 * Граница слоёв — D249. Панель рисует React; поле остаётся за Pixi, и клики по нему разбирает
 * `ui/input.ts`. Панель ничего не строит сама: кнопки магазина, «Показать» и клик по башне на поле
 * выбирают башню (`selectTower`), а постройку клетке отдаёт ввод поля через `dispatch` точки входа.
 *
 * **Нижняя зона — по месту** (D288): «stack» — магазин целиком и подробности над ним; «compact» —
 * магазин полосой значков; «tight» (малое окно) — подробности на месте полосы, и в подробностях
 * башни свой переключатель башен. Режим зависит только от размера окна, а не от того, что открыто:
 * при выборе ничего не перестраивается.
 *
 * **Счётчики носителей меняются по ходу волны** и потому пишутся в узлы из `frame`, а не
 * перерисовкой (D249). Строки — только `t()`; числа игры — из контента (§18.5).
 */
import type { BiomeData, ContentIndex, Genome, Layout, MutationCard, TowerData } from '@antigen/core';
import { PROTO_TOWER_IDS } from '@antigen/core';
import { Container } from 'pixi.js';
import type { ReactElement } from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { formatNumber, t } from '../i18n/index';
import type { CreatureRegistry } from '../render/creatures';
import { carrierMap } from '../render/creatures';
import { drawTowers } from '../render/field';
import type { Palette } from '../render/palette';
import type { Store, UiState } from '../state/store';
import type { PanelPainters } from './icons';
import { useStoreExcept } from './use-store';
import { closeDetail, detailTop, selectTower, toggleDetail, toggleFind } from './selection';
import {
  answerLine,
  answerText,
  answerTower,
  cardCount,
  carrierGenome,
  changeText,
  countText,
  dangerText,
  lookText,
  nicheOf,
} from './threats';

/** Прозрачность призрака постройки на поле `infographic`: намерение, а не стоящая башня. */
const GHOST_ALPHA = 0.5;

/** Подробностям нужно не меньше стольких пикселей высоты, иначе режим нижней зоны мельче (D288). */
const DETAIL_MIN_STACK = 150;
const DETAIL_MIN_COMPACT = 130;

/** Поля стора, которых панель не рисует: их смена её не перерисовывает (D249). */
const PANEL_IGNORE = ['coreHpLive', 'hoverCell', 'hoverOut', 'loading', 'peek', 'note'] as const;

/** Режим нижней зоны панели (D288). */
export type LowerMode = 'stack' | 'compact' | 'tight';

/** Всё, что панель берёт снаружи. */
export interface BuildPanelDeps {
  /** Стор интерфейса: панель читает выбор и пишет выбор. */
  store: Store<UiState>;
  /** Индекс контента: арсенал магазина, цены, гены. */
  content: ContentIndex;
  /** Реестр существ: счётчики носителей. */
  registry: CreatureRegistry;
  /** Расстановка игрока: есть ли башня этого типа на поле. */
  layout: Layout;
  /** Картинки панели; `null` — без картинок (`?look=infographic`, jsdom). */
  painters: PanelPainters | null;
}

/** Поднятая панель. */
export interface MountedPanel {
  /** Кадр: счётчики носителей по журналу волны. */
  frame(): void;
  /** Снять панель. */
  unmount(): void;
}

/**
 * Арсенал магазина — четыре прототипные башни в порядке колонки «Прото» таблицы §6.2 (C4). Список
 * берётся у ядра (`PROTO_TOWER_IDS`): там он заморожен порядком слотов и хэшем волны (T-0.2.6).
 *
 * @param content индекс контента
 */
export function shopTowers(content: ContentIndex): TowerData[] {
  return PROTO_TOWER_IDS.map((id) => {
    const tower = content.towers[id];
    if (tower === undefined) {
      throw new Error(`build-panel: арсенал C4 называет башню ${id}, которой нет в контенте`);
    }
    return tower;
  });
}

/**
 * Выбор, который фаза строительства ещё может исполнить: башня выбрана и по карману (D253, D257).
 *
 * @param selected id выбранной башни или `null`
 * @param atp остаток АТФ
 * @param content индекс контента
 */
export function affordableTower(selected: string | null, atp: number, content: ContentIndex): TowerData | null {
  if (selected === null) return null;
  const tower = content.towers[selected];
  if (tower === undefined || tower.cost > atp) return null;
  return tower;
}

/**
 * Призрак постройки под курсором на поле `infographic` (T-0.5.7): силуэт выбранной башни в клетке
 * под курсором, пока идёт размещение. Поле «Препарата» рисует свой призрак само (`world.ts`).
 *
 * @param field слой поля
 * @param biome биом забега
 * @param state снимок интерфейса
 * @param content индекс контента
 * @param pal палитра
 */
export function drawBuildGhost(
  field: Container,
  biome: BiomeData,
  state: Readonly<UiState>,
  content: ContentIndex,
  pal: Palette,
): void {
  if (state.run !== null && state.run.state !== 'build') return;
  const data = affordableTower(state.selectedTower, state.atp, content);
  if (data === null || state.hoverCell < 0) return;
  const x = state.hoverCell % biome.width;
  const y = Math.trunc(state.hoverCell / biome.width);
  const ghost = new Container();
  ghost.alpha = GHOST_ALPHA;
  drawTowers(
    ghost,
    {
      biome: biome.id,
      towers: [
        {
          id: -1,
          type: data.id,
          x,
          y,
          a: 0,
          b: 0,
          priority: data.priority,
          hp: data.hp,
          disabledTicks: 0,
          invested: data.cost,
        },
      ],
      barriers: [],
      zones: [],
    },
    content,
    pal,
  );
  field.addChild(ghost);
}

/**
 * Режим нижней зоны по высотам: подробностям нужно место над магазином целиком, иначе — над полосой
 * значков, иначе — место самой полосы (D288). В малом окне магазин целиком не ставится.
 *
 * @param big большое окно
 * @param lowerH высота нижней зоны
 * @param fullShop высота магазина целиком
 * @param stripShop высота полосы значков
 * @param gap промежуток
 */
export function lowerMode(big: boolean, lowerH: number, fullShop: number, stripShop: number, gap: number): LowerMode {
  if (big && lowerH - fullShop - gap >= DETAIL_MIN_STACK) return 'stack';
  return lowerH - stripShop - gap >= DETAIL_MIN_COMPACT ? 'compact' : 'tight';
}

/** Узлы счётчика карточки: пишет `frame`. */
interface CountNodes {
  full: HTMLElement;
  short: HTMLElement;
  find: HTMLButtonElement;
  last: string;
}

/**
 * Полный счётчик или короткий: короткий — только когда полный не влезает в строку карточки. Порог
 * по ширине карточки не годится: место под счётчик оставляют название линии и «Найти», а их ширина
 * от линии к линии разная.
 *
 * @param nodes узлы счётчика
 */
function fitCount(nodes: CountNodes): void {
  const box = nodes.full.parentElement;
  if (box === null) return;
  box.dataset.short = 'false';
  box.dataset.short = String(box.scrollWidth > box.clientWidth);
}

/**
 * Поднять панель в её слое.
 *
 * @param root корень панели (`#panel`, слой 2 §14.3)
 * @param deps стор, контент, реестр, расстановка, картинки
 */
export function mountBuildPanel(root: HTMLElement, deps: BuildPanelDeps): MountedPanel {
  const counts = new Map<string, CountNodes>();
  // Клик мышью фокус в кнопке не держит: иначе следующий Enter нажал бы её снова, а не «Готов» (D294).
  const blur = (e: MouseEvent): void => {
    const b = (e.target as Element | null)?.closest('button');
    if (b !== null && b !== undefined && e.detail > 0) b.blur();
  };
  root.addEventListener('click', blur);
  const reactRoot = createRoot(root);
  flushSync(() => {
    reactRoot.render(<Panel deps={deps} counts={counts} />);
  });
  const frame = (): void => {
    const s = deps.store.get();
    const run = s.run;
    if (run === null) return;
    const build = run.state === 'build';
    for (const card of run.cards) {
      const nodes = counts.get(card.id);
      if (nodes === undefined) continue;
      const c = cardCount(card, run.cards, build, run.waveSpec, deps.registry);
      // Ширина панели — в ключе: от неё зависит, влезает ли полный счётчик.
      const key = `${c.kind}|${c.n}|${s.find === card.id}|${s.layout?.panel.w ?? 0}`;
      if (nodes.last === key) continue;
      nodes.last = key;
      const text = countText(c);
      nodes.full.textContent = text.full;
      nodes.short.textContent = text.short;
      fitCount(nodes);
      // «Найти» нажата — остаётся доступной: снять выбор можно и тогда, когда носителей не осталось.
      const off = c.kind !== 'on_field' && s.find !== card.id;
      // Запираемая кнопка в фокусе отдала бы его странице — он переезжает на «Подробнее» той же карты.
      if (off && document.activeElement === nodes.find) {
        nodes.find.closest('.card')?.querySelector<HTMLElement>('.card__more')?.focus();
      }
      nodes.find.disabled = off;
    }
  };
  frame();
  // Ширина текста зависит от шрифта: после его загрузки счётчики меряются заново.
  void document.fonts?.ready.then(() => {
    for (const nodes of counts.values()) nodes.last = '';
    frame();
  });
  const unsubscribe = deps.store.subscribe(frame);
  return {
    frame,
    unmount: (): void => {
      unsubscribe();
      root.removeEventListener('click', blur);
      reactRoot.unmount();
    },
  };
}

/**
 * Панель: заголовок, карточки угроз, нижняя зона.
 *
 * @param props зависимости и узлы счётчиков
 */
function Panel(props: { deps: BuildPanelDeps; counts: Map<string, CountNodes> }): ReactElement {
  const { deps, counts } = props;
  const s = useStoreExcept(deps.store, PANEL_IGNORE);
  const run = s.run;
  const cards = run?.cards ?? [];
  const L = s.layout;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const lowerRef = useRef<HTMLDivElement | null>(null);
  const shopRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<LowerMode>('stack');
  // Последняя кнопка панели в фокусе: когда она исчезает, фокус переносится туда, где продолжать.
  const lastFocus = useRef<HTMLElement | null>(null);
  const top = detailTop(s);
  const card = top === 'detail' ? cards.find((c) => c.id === s.detail) : undefined;
  const tower = top === 'tower' && s.selectedTower !== null ? deps.content.towers[s.selectedTower] : undefined;

  // Режим нижней зоны — по размеру окна, замером (D288): панель ставится в каждый режим и меряется.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const lower = lowerRef.current;
    const shop = shopRef.current;
    if (panel === null || lower === null || shop === null || L === null) return;
    panel.dataset.mode = 'stack';
    const full = shop.offsetHeight;
    panel.dataset.mode = 'compact';
    const strip = shop.offsetHeight;
    const next = lowerMode(L.big, lower.clientHeight, full, strip, L.big ? 6 : 5);
    panel.dataset.mode = next;
    setMode(next);
  }, [L, cards.length]);

  // Фокус с клавиатуры оказался на скрытой или удалённой кнопке (закрыли подробности, магазин ушёл под
  // подробности в малом окне) — переносится туда, где продолжать: в подробности (кнопка выбранной
  // башни или «закрыть»), на «Найти» выбранной карточки, на паузу. Пользователя мыши это не касается:
  // клик мышью фокус в кнопке не держит.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const was = lastFocus.current;
    if (panel === null || was === null) return;
    const active = document.activeElement;
    const lost = active === null || active === document.body || !visible(active as HTMLElement);
    if (!lost || visible(was)) return;
    const next = [
      panel.querySelector<HTMLElement>('.dsw [aria-pressed="true"]'),
      panel.querySelector<HTMLElement>('.detail__x'),
      panel.querySelector<HTMLElement>('.card[data-active="true"] .card__r1 button'),
      panel.querySelector<HTMLElement>('.card__more'),
      document.querySelector<HTMLElement>('[data-hud="play"]'),
    ].find((e): e is HTMLElement => e !== null && visible(e));
    if (next !== undefined) {
      next.focus();
      lastFocus.current = next;
    }
  });

  const gen = cards[0]?.gen ?? run?.generation ?? 1;
  return (
    <div
      className="panel"
      ref={panelRef}
      data-mode={mode}
      data-detail={card !== undefined || tower !== undefined}
      onFocus={(e): void => {
        lastFocus.current = e.target as HTMLElement;
      }}
      onMouseDown={(): void => {
        lastFocus.current = null;
      }}
    >
      {cards.length > 0 ? (
        <>
          <h2 className="panel__head">{t('ui.panel.threats', { gen })}</h2>
          <ul className="cards">
            {cards.map((c) => (
              <ThreatCard key={c.id} deps={deps} s={s} card={c} counts={counts} />
            ))}
          </ul>
        </>
      ) : (
        <p className="panel__empty">{t('ui.panel.no_cards')}</p>
      )}
      <div className="lower" ref={lowerRef}>
        <DetailZone deps={deps} s={s} card={card} tower={tower} mode={mode} />
        <div className="shop" role="group" aria-label={t('ui.panel.shop')} ref={shopRef}>
          {shopTowers(deps.content).map((tw) => (
            <ShopItem key={tw.id} deps={deps} s={s} tower={tw} />
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Видна ли кнопка: в документе, не скрыта стилем и не заперта.
 *
 * @param e элемент
 */
function visible(e: HTMLElement): boolean {
  return e.isConnected && e.offsetParent !== null && !(e as HTMLButtonElement).disabled;
}

/**
 * Значок башни в холсте.
 *
 * @param props рисовальщики, башня, размер
 */
function TowerIcon(props: { painters: PanelPainters | null; id: string; px: number }): ReactElement {
  const { painters, id, px } = props;
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (ref.current !== null && painters !== null) painters.tower(ref.current, id, px);
  }, [painters, id, px]);
  // Без картинок место значка остаётся пустым: сетка строки магазина держит колонку значка.
  if (painters === null) return <span className="ticon" aria-hidden="true" />;
  return <canvas className="ticon" ref={ref} aria-hidden="true" />;
}

/**
 * Карточка угрозы: три строки постоянной высоты (D288, исследование v3-3).
 *
 * @param props зависимости, снимок, карта, узлы счётчиков
 */
function ThreatCard(props: {
  deps: BuildPanelDeps;
  s: Readonly<UiState>;
  card: MutationCard;
  counts: Map<string, CountNodes>;
}): ReactElement {
  const { deps, s, card, counts } = props;
  const niche = nicheOf(card);
  const answer = answerTower(card, deps.content);
  const cards = s.run?.cards ?? [];
  // Выбранный враг — носитель этой карты: пунктир вокруг карточки (связь «враг → угроза»).
  const selected = s.creature === null ? undefined : deps.registry.byId.get(s.creature);
  const spec = deps.registry.spec();
  // Носитель для последствия (D309) — та же спека, что у подробностей карты: в фазе строительства —
  // следующей волны, в бою — идущей.
  const carrierSpec = s.run === null ? null : s.run.state === 'build' ? s.run.waveSpec : spec;
  const linked =
    selected !== undefined &&
    spec !== null &&
    (carrierMap(cards, spec).get(card.id)?.includes(selected.groupIndex) ?? false);
  const full = useRef<HTMLSpanElement | null>(null);
  const short = useRef<HTMLSpanElement | null>(null);
  const find = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (full.current !== null && short.current !== null && find.current !== null) {
      counts.set(card.id, { full: full.current, short: short.current, find: find.current, last: '' });
    }
    return (): void => {
      counts.delete(card.id);
    };
  }, [card.id, counts]);
  const open = detailTop(s) === 'detail' && s.detail === card.id;
  return (
    <li
      className="card"
      data-card={card.id}
      data-active={s.find === card.id}
      data-open={open}
      data-linked={linked && s.find !== card.id}
    >
      <div className="card__r1">
        <b className="card__title">{t(`${niche.replace(':', '.')}.name`)}</b>
        <span className="card__count" data-card-count={card.id}>
          <span className="card__count-full" ref={full} />
          <span className="card__count-short" ref={short} />
        </span>
        <button
          type="button"
          tabIndex={0}
          ref={find}
          aria-pressed={s.find === card.id}
          aria-label={t('ui.card.find_aria', { niche_name: niche })}
          onClick={(): void => deps.store.set(toggleFind(deps.store.get(), card.id, answer))}
        >
          {t('ui.card.find')}
        </button>
      </div>
      <div className="card__r2">
        <div className="card__change">
          <b>{changeText(card, deps.content)}</b>
          <span className="card__gen">{t('ui.card.change.gen', { gen: card.gen })}</span>
        </div>
        <div className="card__danger">{dangerText(card, deps.content, carrierGenome(card, cards, carrierSpec))}</div>
        <button
          type="button"
          tabIndex={0}
          className="card__more"
          aria-expanded={open}
          aria-controls="panel-detail"
          aria-label={t('ui.card.more_aria', { niche_name: niche })}
          onClick={(): void => deps.store.set(toggleDetail(deps.store.get(), card.id))}
        >
          {t('ui.card.more')}
        </button>
      </div>
      <div className="card__r3">
        {answer !== null && <TowerIcon painters={deps.painters} id={answer} px={22} />}
        <span className="card__answer">{answerLine(card.counterHints, deps.content)}</span>
        {answer !== null && (
          <button
            type="button"
            tabIndex={0}
            aria-pressed={s.selectedTower === answer}
            aria-label={t('ui.card.show_aria', { tower_name: answer })}
            onClick={(): void => deps.store.set(selectTower(deps.store.get(), answer))}
          >
            {t('ui.card.show')}
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Нижняя зона: подробности карты или башни, а пока их нет — подсказка, где они появятся.
 *
 * @param props зависимости, снимок, видимые подробности, режим зоны
 */
function DetailZone(props: {
  deps: BuildPanelDeps;
  s: Readonly<UiState>;
  card: MutationCard | undefined;
  tower: TowerData | undefined;
  mode: LowerMode;
}): ReactElement {
  const { deps, s, card, tower, mode } = props;
  const dz = useRef<HTMLDivElement | null>(null);
  const [below, setBelow] = useState(false);
  const key = card?.id ?? tower?.id ?? '';
  const check = (): void => {
    const el = dz.current;
    if (el !== null) setBelow(el.scrollHeight - el.clientHeight - el.scrollTop > 2);
  };
  useLayoutEffect(() => {
    if (dz.current !== null) dz.current.scrollTop = 0;
    check();
  }, [key, mode]);
  return (
    <div className="dz" ref={dz} onScroll={check}>
      {card !== undefined && <CardDetail deps={deps} s={s} card={card} />}
      {card === undefined && tower !== undefined && <TowerDetail deps={deps} s={s} tower={tower} mode={mode} />}
      {card === undefined && tower === undefined && <p className="hint">{t('ui.detail.hint')}</p>}
      {below && (
        <div className="dz__below" aria-hidden="true">
          {t('ui.detail.more_below')}
        </div>
      )}
    </div>
  );
}

/**
 * Кнопка «закрыть подробности».
 *
 * @param props зависимости
 */
function CloseDetail(props: { deps: BuildPanelDeps }): ReactElement {
  const { deps } = props;
  return (
    <button
      type="button"
      tabIndex={0}
      className="detail__x"
      aria-label={t('ui.detail.close_aria')}
      onClick={(): void => deps.store.set(closeDetail(deps.store.get()))}
    >
      {t('ui.button.close')}
    </button>
  );
}

/**
 * Тело врага «до» или «после» в холсте.
 *
 * @param props рисовальщики, геном
 */
function BodyMini(props: { painters: PanelPainters; genome: Genome }): ReactElement {
  const { painters, genome } = props;
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (ref.current !== null) painters.body(ref.current, genome);
  }, [painters, genome]);
  return <canvas ref={ref} aria-hidden="true" />;
}

/**
 * Подробности карты — карта мутации целиком (C12): облик «до → после», заголовок поколения, текст
 * карты и ответ (§14.2).
 *
 * @param props зависимости, снимок, карта
 */
function CardDetail(props: { deps: BuildPanelDeps; s: Readonly<UiState>; card: MutationCard }): ReactElement {
  const { deps, s, card } = props;
  const run = s.run;
  const spec = run === null ? null : run.state === 'build' ? run.waveSpec : deps.registry.spec();
  const after = carrierGenome(card, run?.cards ?? [], spec);
  const before = after === null ? null : Int32Array.from(after);
  if (before !== null) before[card.gene] -= card.delta;
  return (
    <div
      className="detail"
      id="panel-detail"
      role="region"
      aria-label={t('ui.detail.title', { niche_name: nicheOf(card) })}
    >
      <CloseDetail deps={deps} />
      <p className="detail__title">{t('ui.detail.title', { niche_name: nicheOf(card) })}</p>
      <div className="pair">
        {deps.painters !== null && before !== null && after !== null && (
          <>
            <BodyMini painters={deps.painters} genome={before} />
            <svg className="pair__arrow" width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
              <path d="M0 6h14M9 1l6 5-6 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            <BodyMini painters={deps.painters} genome={after} />
          </>
        )}
        <span className="pair__look">{lookText(card, before, after)}</span>
      </div>
      <p>{t('card.header', card.params)}</p>
      <p>{t(`card.${card.template}`, card.params)}</p>
      <p>{answerText(card.counterHints, deps.content)}</p>
    </div>
  );
}

/**
 * Подробности башни: цена, тип урона, дальность, роль и что сделает клик по полю (§14.2).
 *
 * @param props зависимости, снимок, башня, режим зоны
 */
function TowerDetail(props: {
  deps: BuildPanelDeps;
  s: Readonly<UiState>;
  tower: TowerData;
  mode: LowerMode;
}): ReactElement {
  const { deps, s, tower, mode } = props;
  const build = s.run === null || s.run.state === 'build';
  const placing = build && affordableTower(tower.id, s.atp, deps.content) !== null;
  const onField = deps.layout.towers.some((tw) => tw.type === tower.id);
  const bare = tower.id.replace(/^tower:/u, '');
  return (
    <div
      className="detail"
      id="panel-detail"
      role="region"
      aria-label={t('ui.detail.tower_title', { tower_name: tower.id, price: tower.cost })}
    >
      <CloseDetail deps={deps} />
      {mode === 'tight' && (
        <div className="dsw" role="group" aria-label={t('ui.detail.switch_aria')}>
          {shopTowers(deps.content).map((tw) => (
            <button
              key={tw.id}
              type="button"
              tabIndex={0}
              aria-pressed={tw.id === tower.id}
              aria-label={itemTitle(tw)}
              title={itemTitle(tw)}
              onClick={(): void => deps.store.set(selectTower(deps.store.get(), tw.id))}
            >
              {deps.painters !== null ? (
                <TowerIcon painters={deps.painters} id={tw.id} px={22} />
              ) : (
                <span>{formatNumber(tw.cost)}</span>
              )}
            </button>
          ))}
        </div>
      )}
      <p className="detail__title">{t('ui.detail.tower_title', { tower_name: tower.id, price: tower.cost })}</p>
      <p>{t('ui.detail.tower_type', { damage_name: tower.damageType, range: tower.radius })}</p>
      <p>{t(`ui.shop.role.${bare}`)}</p>
      {onField && <p>{t('ui.detail.tower_on_field')}</p>}
      {placing && <p className="detail__note">{t('ui.detail.tower_place')}</p>}
      {!build && <p className="detail__note">{t('ui.detail.tower_wait')}</p>}
    </div>
  );
}

/**
 * Подпись башни для всплывающей подсказки и чтения экрана: имя, роль, цена.
 *
 * @param tw башня
 */
function itemTitle(tw: TowerData): string {
  return t('ui.shop.item_title', {
    tower_name: tw.id,
    role: t(`ui.shop.role.${tw.id.replace(/^tower:/u, '')}`),
    price: tw.cost,
  });
}

/**
 * Строка магазина: значок, имя, цена и роль (D288). Башня дороже остатка показана недоступной и
 * по клику не ставится (D253), но подробности свои открывает.
 *
 * @param props зависимости, снимок, башня
 */
function ShopItem(props: { deps: BuildPanelDeps; s: Readonly<UiState>; tower: TowerData }): ReactElement {
  const { deps, s, tower } = props;
  const build = s.run === null || s.run.state === 'build';
  const short = build && tower.cost > s.atp;
  return (
    <button
      type="button"
      tabIndex={0}
      className="shop__item"
      data-tower={tower.id}
      data-name={t('ui.shop.item', { tower_name: tower.id, price: tower.cost })}
      aria-pressed={s.selectedTower === tower.id}
      aria-disabled={short}
      aria-label={itemTitle(tower)}
      title={itemTitle(tower)}
      onClick={(): void => deps.store.set(selectTower(deps.store.get(), tower.id))}
    >
      <TowerIcon painters={deps.painters} id={tower.id} px={26} />
      {/* Имя с ценой — одной строкой словаря (D256, §14.2 «[Макрофаг 100]»); голая цена — только в
          полосе значков под значком, где имени нет. */}
      <span className="shop__name">{t('ui.shop.item', { tower_name: tower.id, price: tower.cost })}</span>
      <span className="shop__price" aria-hidden="true">
        {formatNumber(tower.cost)}
      </span>
      <span className="shop__role">{t(`ui.shop.role.${tower.id.replace(/^tower:/u, '')}`)}</span>
    </button>
  );
}
