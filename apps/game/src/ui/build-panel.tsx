/**
 * Панель строительства: магазин, выбранная башня и тост отказа (GDD §14.2, §14.3, §14.4).
 *
 * Граница слоёв — D249. Панель, экраны, модалки и тосты рисует React; поле остаётся за Pixi; клик по
 * клетке приходит из Pixi через `worldTransform` контейнера поля, а не из DOM-hit-теста поверх
 * канваса — иначе масштаб и `resolution` дали бы смещение на дробных DPR. Императивная граница
 * сохранена намеренно: корень React заводит и снимает сама `mountBuildPanel`, поэтому ни стор, ни
 * `RenderApp`, ни Pixi о React не знают.
 *
 * Разделение обязанностей с точкой входа: панель ДЕЙСТВУЕТ (что выбрано, куда ставим, хватает ли
 * АТФ) и ЧИТАЕТ стор, а применяет действие к расстановке и пишет результат в стор `dispatch` —
 * он объявлен возвращающим `void`, потому что вердикт ядра принадлежит владельцу расстановки, а не
 * кнопке.
 *
 * Фаза строительства — это не только DOM: призрак постройки принадлежит ей же и потому живёт здесь
 * (`drawBuildGhost`), а не в точке входа. Палитра при этом приходит параметром: контракт
 * `mountBuildPanel` объявлен дословно и цвета в нём нет, а ввод-вывод живёт в `main.ts` (§17.1) —
 * значит, `bootstrap` подаёт цвет так же, как он подаёт его `drawField` и `drawTowers`.
 *
 * Бюджет проверяется одним выражением на три места (`affordable`): кнопка магазина гаснет (D253),
 * тап не строит, призрак не рисуется (D257). Выбор, переставший быть по карману, владелец
 * расстановки снимает той же функцией в момент списания — обещать постройку, которой клик не
 * сделает, панели нечем.
 *
 * Текст собирает только `t()`: конкатенация запрещена §14.6, порядок слов задаёт шаблон. Строки
 * пространства `ui.*` транскрибированы из §14.2, §14.4 и §5.2 (D252) — сочинять их нельзя, и
 * недостающая подпись правится в GDD, а не в `ru.json`.
 */
import type { BiomeData, BuildAction, ContentIndex, MutationCard, TowerData } from '@antigen/core';
import { PROTO_TOWER_IDS } from '@antigen/core';
import type { FederatedPointerEvent } from 'pixi.js';
import { Container, Rectangle } from 'pixi.js';
import type { ReactElement } from 'react';
import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { t } from '../i18n/index';
import { CELL_PX } from '../render/app';
import type { RenderApp } from '../render/app';
import { drawTowers } from '../render/field';
import type { Palette } from '../render/palette';
import type { Store, UiState } from '../state/store';
import { renderCards } from './cards';

/** Слой 5 §14.3: уведомления живут над всем остальным и кликов не ловят. */
const TOAST_SELECTOR = '#toast';

/** `UiState.hoverCell`, когда курсор вне поля: плоских индексов клеток отрицательных не бывает (C3). */
const NO_CELL = -1;

/**
 * Прозрачность призрака постройки: силуэт под курсором обязан читаться как намерение, а не как уже
 * стоящая башня.
 *
 * Числа у призрака нет ни в ART, ни в GDD: мокап рисует поставленные башни, а не превью. Половина —
 * решение про визуал прототипа, а не про игру: на симуляцию, детерминизм и баланс оно не влияет
 * ничем, и заменить его точным значением можно в любой день, не тронув ни одного числа контента.
 */
const GHOST_ALPHA = 0.5;

/** Всё, что панель берёт снаружи, — контракт T-0.5.7 дословно. */
export interface BuildPanelDeps {
  /** Стор интерфейса: панель пишет выбор и наведение, читает отказ и остаток АТФ. */
  store: Store<UiState>;
  /** Индекс контента: из него берутся арсенал магазина и цены. */
  content: ContentIndex;
  /** Слои представления: панель слушает поле, но ничего на нём не рисует. */
  app: RenderApp;
  /**
   * Отправить действие фазы строительства владельцу расстановки.
   *
   * @param a действие §17.5
   */
  dispatch(a: BuildAction): void;
}

/**
 * Поднять панель строительства в её колонке и подписаться на поле.
 *
 * @param root корень колонки панели (`#panel`, слой 2 §14.3)
 * @param deps стор, контент, слои представления и приёмник действий
 * @returns снять панель: отписаться от поля и убрать корень React вместе с тостом
 */
export function mountBuildPanel(root: HTMLElement, deps: BuildPanelDeps): () => void {
  const toastRoot = document.querySelector<HTMLElement>(TOAST_SELECTOR);
  if (toastRoot === null) {
    throw new Error(`build-panel: в разметке нет слоя тостов ${TOAST_SELECTOR} (§14.3)`);
  }

  const biome = runBiome(deps.content);
  const detach = attachFieldInput(deps, biome);
  const reactRoot = createRoot(root);
  reactRoot.render(<BuildPanel deps={deps} biome={biome} toastRoot={toastRoot} />);

  return (): void => {
    detach();
    reactRoot.unmount();
  };
}

/**
 * Биом забега.
 *
 * Фаза 0 везёт ровно один биом, и панель берёт его без выбора: выбор биома — задача забега (T-0.6),
 * а второй экземпляр правила «первый id по алфавиту» из `bootstrap` разошёлся бы с оригиналом молча.
 * Пока биом один, брать нечего, кроме него; когда появится второй, эта строка упадёт громко, и биом
 * приедет сюда из забега, а не будет угадан здесь.
 *
 * @param content индекс контента
 */
function runBiome(content: ContentIndex): BiomeData {
  const ids = Object.keys(content.biomes).sort();
  if (ids.length !== 1) {
    throw new Error(`build-panel: биом забега приходит из забега (T-0.6), а в контенте биомов ${ids.length}`);
  }
  return content.biomes[ids[0]];
}

/**
 * Арсенал магазина — четыре прототипные башни в порядке колонки «Прото» таблицы §6.2 (C4).
 *
 * Состав задан документами, а не выведен из контента, и берётся он именно из колонки «Прото»
 * («четыре башни прототипа»), а НЕ из стартового арсенала: тот в §6.2 называет шесть башен
 * (`dendritic` и `fibroblast` сверх этих четырёх), и вайрфрейм §14.2 печатает их третьей строкой
 * магазина — «[Дендрит 130][Фибробл 40]». Две недостающие приедут со своей фазой.
 *
 * Порядок ряда читается из первых двух строк того же вайрфрейма — «[Макрофаг 100][Нейтроф 120]»,
 * «[Комплем 140][Тучная 90]». Сортировка ключей дала бы `complement, macrophage, mast_cell,
 * neutrophil` — алфавит вместо таблицы, а порядок записей `towers.json` данными не является.
 *
 * Список берётся у ядра (`PROTO_TOWER_IDS`), а не выписывается здесь вторым экземпляром: там он уже
 * заморожен порядком слотов `SimState.towers` и хэшем волны (T-0.2.6), и две копии одного ряда
 * разошлись бы молча — на экране один арсенал, в эталонной расстановке другой.
 *
 * @param content индекс контента
 */
function shopTowers(content: ContentIndex): TowerData[] {
  return PROTO_TOWER_IDS.map((id) => {
    const tower = content.towers[id];
    if (tower === undefined) {
      throw new Error(`build-panel: арсенал C4 называет башню ${id}, которой нет в контенте`);
    }
    return tower;
  });
}

/**
 * Забег стоит в фазе строительства — единственной, где расстановку можно менять (§4.2).
 *
 * Снимок забега `null` до первого перехода автомата: страница поднялась, забег ещё не собран, и
 * запирать нечего. Все остальные фазы — `wave`, `report`, `victory`, `defeat` — расстановку не
 * меняют: «Готов» её замораживает (столп P-A).
 *
 * @param state снимок интерфейса
 */
function inBuildPhase(state: Readonly<UiState>): boolean {
  return state.run === null || state.run.state === 'build';
}

/**
 * Башня по карману — единственное место, где цена сравнивается с остатком.
 *
 * Сравнение живёт в трёх местах: кнопка магазина (D253), тап по полю и призрак (D257). Разойтись им
 * нельзя даже на границе: кнопка, погасшая на `>`, и призрак, погасший на `>=`, дали бы игроку
 * доступную кнопку без силуэта ровно на цене.
 *
 * @param tower данные башни
 * @param atp остаток АТФ
 */
function affordable(tower: TowerData, atp: number): boolean {
  return tower.cost <= atp;
}

/**
 * Выбранная башня, пока она по карману, и `null`, когда перестала (D257).
 *
 * Отвечает на один вопрос — «что сейчас поставит клик» — и отвечает одинаково всем троим: владельцу
 * расстановки, который этой же функцией снимает выбор в момент списания, тапу по полю и призраку.
 * Выбор, ставший недоступным, в сторе не задерживается, поэтому два последних вызова — вторая
 * линия; разойтись с первой они не умеют по построению.
 *
 * @param selected id выбранной в магазине башни (D37) или `null`
 * @param atp остаток АТФ
 * @param content индекс контента
 */
export function affordableTower(selected: string | null, atp: number, content: ContentIndex): TowerData | null {
  if (selected === null) return null;
  const tower = content.towers[selected];
  if (tower === undefined || !affordable(tower, atp)) return null;
  return tower;
}

/**
 * Подписать панель на поле Pixi: наведение даёт клетку призрака, тап — постройку.
 *
 * Координаты считает Pixi (`toLocal`, то есть тот же `worldTransform` §14.3), а не DOM: канвас
 * ужимается вместе со сценой, и hit-тест поверх него разъехался бы с полем на дробных DPR.
 *
 * @param deps зависимости панели
 * @param biome биом забега: его ширина превращает пару координат в плоский индекс клетки (C3)
 * @returns отписка
 */
function attachFieldInput(deps: BuildPanelDeps, biome: BiomeData): () => void {
  const field: Container = deps.app.field;
  field.eventMode = 'static';
  // Контейнер поля пуст ровно до первой отрисовки, а его собственные границы растут по детям:
  // прямоугольник биома делает наведение предсказуемым, включая клетки без плитки.
  field.hitArea = new Rectangle(0, 0, biome.width * CELL_PX, biome.height * CELL_PX);

  const cellAt = (e: FederatedPointerEvent): number => {
    const local = field.toLocal(e.global);
    const x = Math.floor(local.x / CELL_PX);
    const y = Math.floor(local.y / CELL_PX);
    if (x < 0 || y < 0 || x >= biome.width || y >= biome.height) return NO_CELL;
    return y * biome.width + x;
  };

  const onMove = (e: FederatedPointerEvent): void => {
    const cell = cellAt(e);
    // Сравнение до записи: `set` рождает новый снимок, а тот перерисовывает и панель, и призрак —
    // писать его на каждый пиксель движения мыши незачем.
    if (deps.store.get().hoverCell !== cell) deps.store.set({ hoverCell: cell });
  };

  const onTap = (e: FederatedPointerEvent): void => {
    const state = deps.store.get();
    // D253: башня дороже остатка не ставится вовсе. Текста отказа у этого случая нет ни в одном
    // документе, поэтому он показан ценой и состоянием кнопки, а не тостом. После D257 такой выбор
    // в сторе не задерживается — и эта ветвь остаётся второй линией того же правила.
    const tower = affordableTower(state.selectedTower, state.atp, deps.content);
    if (tower === null) return;
    const cell = cellAt(e);
    if (cell < 0) return;
    deps.dispatch({ type: 'build', tower: tower.id, cell });
  };

  /**
   * Курсор ушёл с поля — клетки под ним больше нет, и −1 говорит об этом обеим ветвям (D257).
   *
   * Без этой подписки `hoverCell` остаётся на последней клетке НАВСЕГДА: `pointermove` за пределами
   * `hitArea` не приходит вовсе, потому что прямоугольник биома — и есть вся область наведения.
   * Силуэт башни при этом продолжает стоять на поле, пока игрок читает карты или жмёт кнопки, а
   * строка «ВЫБРАНО: Макрофаг (15,8)» называет клетку, из которой курсор давно ушёл.
   */
  const onLeave = (): void => {
    if (deps.store.get().hoverCell !== NO_CELL) deps.store.set({ hoverCell: NO_CELL });
  };

  field.on('pointermove', onMove);
  field.on('pointertap', onTap);
  field.on('pointerleave', onLeave);

  return (): void => {
    field.off('pointermove', onMove);
    field.off('pointertap', onTap);
    field.off('pointerleave', onLeave);
  };
}

/**
 * Развернуть плоский индекс клетки обратно в пару координат (C3).
 *
 * Одним местом на весь файл, потому что копий было две и записаны они были ПО-РАЗНОМУ: призрак
 * делил `Math.trunc`, строка «ВЫБРАНО» — `Math.floor`. Сегодня обе ветви закрыты проверкой
 * `hoverCell < 0` и расхождения нет, но на отрицательном индексе эти двое разойдутся на единицу — и
 * призрак встанет не в ту клетку, которую назвала строка панели. Расхождение тихое: видно его
 * только на экране.
 *
 * @param cell плоский индекс клетки
 * @param width ширина биома в клетках
 */
function cellXY(cell: number, width: number): { x: number; y: number } {
  return { x: cell % width, y: Math.trunc(cell / width) };
}

/**
 * Нарисовать призрак постройки: силуэт выбранной башни в клетке под курсором.
 *
 * Зовёт её тот, кто владеет слоем поля и перерисовывает его статику (`bootstrap`), — поэтому
 * призрак ложится последним, поверх плиток и уже стоящих башен, и исчезает вместе с ними при
 * следующей перерисовке. Своего слоя он не заводит: слои перечислены §14.3 и ART §4.3, и шестого
 * там нет.
 *
 * Силуэт рисует тот же `drawTowers`, что и настоящие башни: своя копия геометрии разошлась бы с
 * оригиналом на первой же правке, и игрок ставил бы одну фигуру, а видел другую.
 *
 * @param field слой поля (`RenderApp.field`)
 * @param biome биом забега: его ширина превращает плоский индекс клетки обратно в пару координат
 * @param state снимок интерфейса: из него берутся выбор и клетка под курсором
 * @param content индекс контента
 * @param pal палитра направления
 */
export function drawBuildGhost(
  field: Container,
  biome: BiomeData,
  state: Readonly<UiState>,
  content: ContentIndex,
  pal: Palette,
): void {
  // D257: призрак обещает ровно то, что сделает клик, — поэтому оба спрашивают одну функцию. До
  // этого решения здесь стояло условие «выбрана башня и курсор на поле», цены не знавшее вовсе:
  // остаток падал ниже цены, кнопка магазина гасла, а силуэт под курсором продолжал обещать
  // постройку, которой тап уже не делал.
  // Вне фазы строительства призрак не рисуется вовсе: клик по полю отвергнут воронкой, и силуэт
  // под курсором обещал бы постройку, которой не будет, — та же болезнь, что закрыл D257.
  if (state.run !== null && state.run.state !== 'build') return;
  const data = affordableTower(state.selectedTower, state.atp, content);
  if (data === null || state.hoverCell < 0) return;

  const { x, y } = cellXY(state.hoverCell, biome.width);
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
 * Панель целиком: магазин, строка выбора и тост отказа.
 *
 * Состояние читается `useSyncExternalStore` — той самой парой `get` + `subscribe`, ради которой стор
 * и держит стабильную ссылку снимка.
 *
 * @param props стор и контент панели, биом забега и корень слоя тостов
 */
function BuildPanel(props: { deps: BuildPanelDeps; biome: BiomeData; toastRoot: HTMLElement }): ReactElement {
  const { deps, biome, toastRoot } = props;
  const state = useSyncExternalStore(deps.store.subscribe, deps.store.get);

  return (
    <div className="build-panel">
      {renderCards(previewCards(state), deps.content)}
      <h2 className="build-panel__title">{t('ui.panel.shop')}</h2>
      <ul className="build-panel__shop">
        {shopTowers(deps.content).map((tower) => (
          <li key={tower.id}>
            <button
              type="button"
              className="build-panel__tower"
              aria-pressed={state.selectedTower === tower.id}
              disabled={!affordable(tower, state.atp) || !inBuildPhase(state)}
              onClick={(): void => {
                deps.store.set({ selectedTower: tower.id, refusal: null });
              }}
            >
              {t('ui.shop.item', { tower_name: tower.id, price: tower.cost })}
            </button>
          </li>
        ))}
      </ul>
      <Selected state={state} biome={biome} />
      <Toast refusal={state.refusal} toastRoot={toastRoot} />
    </div>
  );
}

/**
 * Карты, которые колонка показывает сейчас (T-0.6.5).
 *
 * Превью мутаций — панель фазы `build` (§14.1: `mutation_preview` — «панель в `build`»), и
 * показывается она при ВХОДЕ в build (§4.2), до таймера фазы: порядок закреплён здесь, чтобы
 * таймер T-1.3 просто встал рядом. Вне `build` карты не печатаются вовсе — волна идёт против
 * состава, который они обещали, и превью поверх боя обещало бы его второй раз.
 *
 * Решает это панель, а не `renderCards`: стор читает она, а карты приходят функции готовым списком
 * (контракт T-0.6.5).
 *
 * @param state снимок интерфейса со снимком забега
 */
function previewCards(state: Readonly<UiState>): MutationCard[] {
  const run = state.run;
  if (run === null || run.state !== 'build') return [];
  return run.cards;
}

/**
 * Строка «ВЫБРАНО: Макрофаг (8,2)» — вайрфрейм §14.2 целиком одним ключом.
 *
 * Координаты берутся у клетки под курсором: в вайрфрейме они стоят в самой строке, и печатать её без
 * них означало бы завести вторую строку, которой в §14.2 нет (D252). До первого наведения строки
 * нет, а сам выбор виден состоянием кнопки магазина.
 *
 * @param props снимок состояния и биом забега
 */
function Selected(props: { state: Readonly<UiState>; biome: BiomeData }): ReactElement | null {
  const { state, biome } = props;
  if (state.selectedTower === null || state.hoverCell < 0) return null;
  const { x, y } = cellXY(state.hoverCell, biome.width);
  return <p className="build-panel__selected">{t('ui.panel.selected', { tower_name: state.selectedTower, x, y })}</p>;
}

/**
 * Тост отказа — слой 5 §14.3, поэтому он уезжает порталом в `#toast`, а не остаётся в колонке
 * панели: уведомление обязано лежать над полем и не ловить клики.
 *
 * В сторе лежит КЛЮЧ (`ui.build.path_blocked`), текст собирает `t()` — ядро отдаёт ключ, потому что
 * готовая строка в нём сломала бы паритет ru/en (§14.6, D252).
 *
 * @param props ключ отказа и корень слоя тостов
 */
function Toast(props: { refusal: string | null; toastRoot: HTMLElement }): ReactElement | null {
  const { refusal, toastRoot } = props;
  if (refusal === null) return null;
  return createPortal(
    <p className="toast__message" role="status">
      {t(refusal)}
    </p>,
    toastRoot,
  );
}
