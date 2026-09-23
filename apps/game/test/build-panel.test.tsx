/**
 * T-0.5.7 · стор, подстановка строк и DOM-панель строительства.
 *
 * Проверки закрывают стыки дня, и ни одна не поднимает Pixi: `Application.init()` под jsdom не
 * встаёт («CanvasRenderer is not yet implemented», те же «Грабли», что у T-0.5.1 и T-0.5.4),
 * поэтому слой поля — `Container` без рендерера, а панель проверяется как DOM. Событие указателя при
 * этом настоящее: `Container.emit` работает и без приложения, то есть ввод поля проверяется тем же
 * путём, которым он приходит от игрока.
 *
 * - **Отказ — ключ, а не текст.** `applyBuildAction` (T-0.5.6) возвращает `reason` ключом
 *   пространства `ui.*`, панель кладёт его в стор и печатает через `t()`. Проверяется вся цепочка
 *   целиком: если ядро начнёт возвращать готовую строку, паритет ru/en сломается молча, а если
 *   панель напечатает ключ — игрок увидит `ui.build.path_blocked` вместо «Путь перекрыт».
 * - **`get()` отдаёт ту же ссылку.** `useSyncExternalStore` сравнивает снимки по ссылке, и
 *   очевидная при типе `Readonly<S>` реализация `get(){ return { ...state }; }` вешает React
 *   бесконечным циклом. Тестом это видно сразу, в браузере — только предупреждением «The result of
 *   getSnapshot should be cached».
 * - **Падеж имени в ключе `ui.*`.** Таблица D247 задана ПАРАМИ (ключ, плейсхолдер), и форма, не
 *   названная ею, — именительный. Без второй половины проверки («а там, где таблица велит
 *   родительный, он и печатается») тест остался бы зелёным и на реализации «всегда `.name`».
 * - **`t()` падает, а не печатает заглушку.** Пропавший ключ и непереданный плейсхолдер — поломка
 *   сборки строки, и §14.6 требует отказа: «ВЫБРАНО:  (,)» на экране игрока хуже упавшего вызова.
 * - **Ввод поля.** Наведение даёт плоский индекс клетки (C3), тап — действие §17.5 с ней же, точка
 *   за краем биома не даёт ни того ни другого, а снятая панель отпускает контейнер поля. Это
 *   единственный путь, которым игрок вообще строит башню, и без проверки транспонированный индекс,
 *   потерянный `off` и промах мимо границы проходят молча.
 * - **Магазин и бюджет (D253, D257).** В строке магазина стоит ЦЕНА из `towers.json`, а башня дороже
 *   остатка АТФ недоступна и кнопкой, и тапом — отдельного текста отказа у этого случая нет ни в
 *   одном документе, поэтому состояние кнопки и есть сам механизм правила. Призрак спрашивает о том
 *   же и о том же самом выражении: до D257 он знал только «выбрана башня и курсор на поле» и
 *   продолжал обещать постройку, которой тап уже не делал. Граница берётся ровно на цене — там
 *   видно подмену `>` на `>=`, и там же кнопка с призраком разошлись бы первыми.
 */
import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import paletteJson from '@antigen/content/data/palette.json';
import towersJson from '@antigen/content/data/towers.json';
import tuningJson from '@antigen/content/data/tuning.json';
import enJson from '@antigen/content/i18n/en.json';
import ruJson from '@antigen/content/i18n/ru.json';
import type { BiomeJson, BuildAction, GeneJson, Layout, TowerJson, TuningJson } from '@antigen/core';
import { CellType, PROTO_TOWER_IDS, applyBuildAction, loadContent } from '@antigen/core';
import type { FederatedPointerEvent, Graphics } from 'pixi.js';
import { Container, Rectangle } from 'pixi.js';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { setLocale, t } from '../src/i18n/index';
import type { RenderApp } from '../src/render/app';
import { CELL_PX } from '../src/render/app';
import { drawTowers } from '../src/render/field';
import { loadPalette } from '../src/render/palette';
import type { Store, UiState } from '../src/state/store';
import { createStore } from '../src/state/store';
import { drawBuildGhost, mountBuildPanel } from '../src/ui/build-panel';

const content = loadContent({
  biomes: biomesJson as unknown as Record<string, BiomeJson>,
  towers: towersJson as unknown as Record<string, TowerJson>,
  genes: genesJson as unknown as Record<string, GeneJson>,
  tuning: tuningJson as unknown as TuningJson,
});

const biome = content.biomes['biome:bloodstream'];

/** Словарь RU — тот же файл, что грузит игра: строки в тест не выписываются вторым экземпляром. */
const ru = ruJson as Record<string, string>;

/** Словарь EN — тот же файл: на нём видно, что запись числа приходит от языка, а не прибита к одному. */
const en = enJson as Record<string, string>;

/** Палитра направления — тот же файл, что грузит игра (T-0.5.2). */
const palette = loadPalette(paletteJson);

/**
 * Слои представления — стуб из контейнеров.
 *
 * Поле `app` отсутствует физически, а не заполнено заглушкой: `Application.init()` под jsdom не
 * встаёт, и обращение панели к приложению обязано падать тестом, а не проходить молча.
 */
function layersStub(field: Container = new Container()): RenderApp {
  const stub = {
    field,
    trails: new Container(),
    creatures: new Container(),
    icons: new Container(),
    resize: (): void => {},
  };
  return stub as unknown as RenderApp;
}

/** Разметка §14.3, которую панель ищет селекторами: своя колонка и слой тостов. */
function markup(): HTMLElement {
  document.body.innerHTML = '<div id="app"><div id="panel"></div><div id="toast"></div></div>';
  return element('#panel');
}

/**
 * Найти элемент разметки теста.
 *
 * @param selector селектор §14.3
 */
function element(selector: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(selector);
  expect(found, `в разметке теста нет ${selector}`).not.toBeNull();
  return found as HTMLElement;
}

/** Состояние UI фазы 0 на старте: капитал — `tuning.economy.startAtp` (D9, D253). */
function freshState(): UiState {
  return {
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: content.tuning.economy.startAtp,
    coreHpLive: null,
    run: null,
  };
}

/** Пустая расстановка игрока в биоме забега. */
function freshLayout(): Layout {
  return { biome: biome.id, towers: [], barriers: [], zones: [] };
}

/**
 * Первая клетка-стена биома: на неё `canPlace` не пустит ни одну башню (§5.2).
 *
 * Индекс ищется по карте, а не выписан числом: число разъехалось бы с `biomes.json` молча, и тест
 * начал бы строить башню на законной клетке, продолжая называться отказом.
 */
function firstWallCell(): number {
  for (let i = 0; i < biome.cells.length; i++) {
    if (biome.cells[i] === CellType.wall) return i;
  }
  throw new Error('в биоме забега нет ни одной стены');
}

/**
 * Арсенал магазина — четыре прототипные башни в порядке колонки «Прото» таблицы §6.2 (C4).
 *
 * Колонка «Прото», а не стартовый арсенал: тот в §6.2 называет шесть башен, и третья строка
 * магазина вайрфрейма §14.2 — «[Дендрит 130][Фибробл 40]» — их и печатает. Фаза 0 везёт четыре.
 *
 * Ожидание берётся у ядра (`PROTO_TOWER_IDS`), а не собирается здесь сортировкой ключей контента:
 * сортировка — это ровно та ошибка, которую тест обязан ловить (она даёт алфавитный `complement,
 * macrophage, mast_cell, neutrophil` вместо ряда «Макрофаг, Нейтроф, Комплем, Тучная» первых двух
 * строк вайрфрейма §14.2), и повторив её, тест сверял бы реализацию с самой собой.
 */
function prototypeIds(): string[] {
  return [...PROTO_TOWER_IDS];
}

/** Смонтированная панель со всем, что нужно тесту ввода: слой поля, стор и перехваченные действия. */
interface Mounted {
  /** Слой поля: тот самый контейнер, на который панель вешает слушателей. */
  field: Container;
  /** Стор панели. */
  store: Store<UiState>;
  /** Действия, дошедшие до `dispatch`, в порядке отправки. */
  dispatched: BuildAction[];
  /** Снять панель. */
  unmount: () => void;
}

/**
 * Поднять панель на стубе слоёв.
 *
 * Слой поля — настоящий `Container`: `Application.init()` под jsdom не встаёт, а `Container` живёт
 * без рендерера, и события на нём приходят тем же `emit`, каким их шлёт Pixi.
 *
 * @param initial поля состояния сверх стартового снимка
 */
async function mountPanel(initial: Partial<UiState> = {}): Promise<Mounted> {
  const field = new Container();
  const store = createStore<UiState>({ ...freshState(), ...initial });
  const dispatched: BuildAction[] = [];
  const root = markup();

  let unmount = (): void => {};
  await act(async () => {
    unmount = mountBuildPanel(root, {
      store,
      content,
      app: layersStub(field),
      dispatch: (a: BuildAction): void => {
        dispatched.push(a);
      },
    });
  });

  return { field, store, dispatched, unmount };
}

/**
 * Событие указателя в центре клетки — вход `attachFieldInput` в том же виде, в каком его шлёт Pixi.
 *
 * Панель читает только `global` и переводит точку в локальные координаты слоя (`toLocal`, §14.3),
 * поэтому остальных полей `FederatedPointerEvent` ей не нужно.
 *
 * @param x колонка клетки
 * @param y строка клетки
 */
function pointerAtCell(x: number, y: number): FederatedPointerEvent {
  return pointerAt((x + 0.5) * CELL_PX, (y + 0.5) * CELL_PX);
}

/**
 * Событие указателя в точке сцены.
 *
 * @param x координата в пикселях слоя поля
 * @param y координата в пикселях слоя поля
 */
function pointerAt(x: number, y: number): FederatedPointerEvent {
  return { global: { x, y } } as unknown as FederatedPointerEvent;
}

/**
 * Команды рисования силуэта: действие, стиль и путь каждой инструкции `GraphicsContext`.
 *
 * Проекция без потерь — тем же доводом, что и в `field.test.ts` (T-0.5.2): выборочное поле
 * оставляет зелёными подмены, которых на глаз не заметить. Здесь такая подмена одна и стоит дорого
 * — чужая фигура под курсором.
 *
 * @param g графика силуэта
 */
function shape(g: Graphics): unknown[] {
  return g.context.instructions.map((one) => {
    const data = one.data as unknown as {
      style: { color: number; alpha: number; width?: number };
      path: { instructions: unknown[] };
    };
    return {
      action: one.action,
      color: data.style.color,
      alpha: data.style.alpha,
      width: data.style.width,
      path: data.path.instructions,
    };
  });
}

/**
 * Эталонный силуэт башни: тот же `drawTowers`, которым рисуются настоящие башни на поле.
 *
 * Ожидание берётся у него, а не выписывается командами рядом: своя копия геометрии разошлась бы с
 * оригиналом на первой же правке, и тест перестал бы отличать призрак выбранной башни от чужого.
 *
 * @param type id башни с префиксом пространства
 */
function towerShape(type: string): unknown[] {
  const data = content.towers[type];
  const ref = new Container();
  drawTowers(
    ref,
    {
      biome: biome.id,
      towers: [
        {
          id: 1,
          type,
          x: 0,
          y: 0,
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
    palette,
  );
  return shape(ref.children[0] as Graphics);
}

/** Кнопки магазина в порядке разметки. */
function shopButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('#panel button.build-panel__tower')];
}

/**
 * Кнопка магазина конкретной башни.
 *
 * Ищется по тексту, а не по позиции: позиция кнопки — это порядок арсенала, и проверять по ней
 * значило бы считать тот же порядок дважды.
 *
 * @param id id башни с префиксом пространства
 */
function shopButton(id: string): HTMLButtonElement {
  const label = t('ui.shop.item', { tower_name: id, price: content.towers[id].cost });
  const found = shopButtons().find((b) => b.textContent === label);
  expect(found, `в магазине нет кнопки «${label}»`).toBeDefined();
  return found as HTMLButtonElement;
}

describe('T-0.5.7 · панель строительства', () => {
  beforeEach(() => {
    setLocale('ru', ru);
  });

  it('отказ кладёт в стор ключ, а текст собирает подстановка', async () => {
    const store = createStore<UiState>(freshState());
    const layout = freshLayout();
    const panel = markup();

    // Ядро отказывает КЛЮЧОМ пространства `ui.*` (§14.6, D252), а не готовой строкой.
    const verdict = applyBuildAction(content, layout, {
      type: 'build',
      tower: 'tower:macrophage',
      cell: firstWallCell(),
    });
    expect(verdict.ok, 'постановка на стену обязана быть отвергнута (§5.2)').toBe(false);
    expect(verdict.reason).toBe('ui.build.path_blocked');
    expect(layout.towers, 'отвергнутая постановка не меняет расстановку').toHaveLength(0);

    let unmount = (): void => {};
    await act(async () => {
      unmount = mountBuildPanel(panel, {
        store,
        content,
        app: layersStub(),
        dispatch: (): void => {},
      });
    });
    expect(document.body.textContent, 'до отказа тоста нет').not.toContain(ru['ui.build.path_blocked']);

    // Ключ кладёт в стор тот, кто позвал ядро (в игре — `dispatch` точки входа); панель его читает.
    await act(async () => {
      store.set({ refusal: verdict.reason ?? null });
    });

    expect(store.get().refusal, 'в сторе лежит ключ, а не текст').toBe('ui.build.path_blocked');
    expect(element('#toast').textContent, 'тост — слой 5 §14.3').toBe(ru['ui.build.path_blocked']);
    expect(element('#toast').textContent, 'текст §5.2 дословно').toBe('Путь перекрыт');
    expect(document.body.textContent, 'ключ игроку не показывается').not.toContain('ui.build.path_blocked');

    await act(async () => {
      unmount();
    });
    expect(element('#toast').textContent, 'снятая панель убирает за собой и тост').toBe('');
  });

  it('get() дважды подряд без set даёт ту же ссылку', () => {
    const store = createStore<UiState>(freshState());

    expect(store.get()).toBe(store.get());

    const before = store.get();
    const seen: Readonly<UiState>[] = [];
    const off = store.subscribe((s) => seen.push(s));

    store.set({ atp: before.atp - 100 });

    expect(store.get(), 'после `set` ссылка новая').not.toBe(before);
    expect(store.get(), 'и снова стабильна до следующего `set`').toBe(store.get());
    expect(before.atp, 'старый снимок не мутирован на месте').toBe(content.tuning.economy.startAtp);
    expect(store.get().atp).toBe(content.tuning.economy.startAtp - 100);
    expect(seen, 'подписчик получил ровно один новый снимок').toHaveLength(1);
    // Именно ТОТ ЖЕ объект, а не равный ему: структурное сравнение оставляет зелёной раздачу копий
    // (`fn({ ...state })`), то есть второй расходящийся снимок — ровно то, ради чего день и держит
    // стабильность ссылки.
    expect(seen[0], 'подписчику уходит тот же объект, что отдаёт `get`').toBe(store.get());

    off();
    store.set({ atp: 1 });
    expect(seen, 'отписка снимает подписчика').toHaveLength(1);
  });

  it('{tower_name} в ключе ui.* печатается именительным', () => {
    // Вайрфрейм §14.2: «ВЫБРАНО: Макрофаг (8,2)» — именительный, а не «Макрофага».
    expect(t('ui.panel.selected', { tower_name: 'tower:macrophage', x: 8, y: 2 })).toBe('ВЫБРАНО: Макрофаг (8,2)');
    expect(t('ui.panel.selected', { tower_name: 'tower:macrophage', x: 8, y: 2 })).toContain(
      ru['tower.macrophage.name'],
    );

    // …а там, где таблица D247 велит родительный, он и печатается: без этой половины проверка выше
    // остаётся зелёной и на реализации «всегда .name».
    const card = t('card.T_HP', { gen: 7, delta_signed: 12, survive_share: 40, tower_name: 'tower:macrophage' });
    expect(card).toContain(ru['tower.macrophage.gen']);
    expect(card).not.toContain(ru['tower.macrophage.name']);
    // D238: знак принадлежит показу, ядро отдаёт целое со своим знаком и второй раз его не рисует.
    expect(card).toContain('+12');
  });

  it('пропавший ключ и непереданный плейсхолдер роняют t(), а не печатают заглушку', () => {
    // §14.6: молчаливый `undefined` в интерфейсе означал бы ключ вместо текста на экране, а
    // пропущенный плейсхолдер — «ВЫБРАНО:  (,)». Обе половины проверки обязательны: без второй
    // зелёной осталась бы и реализация «бросать всегда».
    expect(() => t('ui.нет.такого')).toThrow();
    expect(() => t('ui.panel.shop')).not.toThrow();

    // Ключ из прототипа `Object` — тот же «ключа нет в словаре», и спрашивать его надо СОБСТВЕННЫМ
    // (`hasOwnProperty`): проверка по `undefined` вернула бы функцию прототипа, и вызов упал бы
    // внутри `.replace` сообщением «template.replace is not a function» вместо внятного отказа.
    expect(() => t('toString'), 'ключ из Object.prototype словарём не является').toThrow(/нет в словаре/);

    expect(() => t('ui.panel.selected', { tower_name: 'tower:macrophage' })).toThrow();
    expect(() => t('ui.panel.selected', { tower_name: 'tower:macrophage', x: 8, y: 2 })).not.toThrow();
  });

  it('магазин печатает цену башни из контента, а не другое её поле', async () => {
    const ids = prototypeIds();
    expect(ids.length, 'в контенте нет ни одной прототипной башни').toBeGreaterThan(0);
    // Арсенал ряда C4 — это ровно прототипные башни контента, без пятой и без потерянной: иначе
    // магазин молча разошёлся бы с `towers.json`, показывая не тот набор, что помечен `prototype`.
    expect([...ids].sort(), 'ряд C4 и `prototype` в контенте — один и тот же набор').toEqual(
      Object.keys(content.towers)
        .filter((id) => content.towers[id].prototype)
        .sort(),
    );
    // …а порядок в нём — колонки «Прото» §6.2 (C4), а не алфавита id: вайрфрейм §14.2 ставит «[Макрофаг 100]
    // [Нейтроф 120]» в первую строку и «[Комплем 140][Тучная 90]» во вторую, тогда как сортировка
    // ключей дала бы `complement, macrophage, mast_cell, neutrophil`.
    expect(ids, 'порядок арсенала — не алфавит id').not.toEqual([...ids].sort());
    expect(ids[0], 'первым в арсенале стоит макрофаг (C4, колонка «Прото» §6.2)').toBe('tower:macrophage');

    const mounted = await mountPanel();

    // Заголовок панели — «МАГАЗИН» §14.2, транскрибированный D252. Подмена ключа на любой другой из
    // того же пространства (`ui.panel.mutations`) молча показывает игроку «ПРЕВЬЮ МУТАЦИЙ», и по
    // тексту это не ловит ни одна проверка ниже. Ожидание берётся из словаря, а не литералом.
    expect(
      element('#panel').querySelector('.build-panel__title')?.textContent,
      'заголовок панели — ключ магазина, а не сосед по пространству',
    ).toBe(ru['ui.panel.shop']);

    // Вайрфрейм §14.2: «[Макрофаг 100]» — имя и ЦЕНА. Сверка идёт с `towers.json`, а не с любым
    // числом: у всех четырёх прототипных башен `hp` одинаков, и подстановка `price: tower.hp`
    // дала бы четыре одинаковых хвоста, ни одним ассертом «в строке есть число» не пойманных.
    expect(shopButtons().map((b) => b.textContent)).toEqual(
      ids.map((id) => t('ui.shop.item', { tower_name: id, price: content.towers[id].cost })),
    );
    for (const id of ids) {
      expect(shopButton(id).textContent, `в строке магазина стоит цена ${id}`).toContain(
        String(content.towers[id].cost),
      );
    }

    await act(async () => {
      mounted.unmount();
    });
  });

  it('клик по кнопке магазина кладёт в стор её id и снимает прошлый отказ', async () => {
    // Единственный путь, которым игрок вообще выбирает башню. Без прогона самого обработчика
    // «кнопка пишет только `refusal: null`» — то есть выбор не работает вовсе — остаётся зелёным:
    // остальные проверки кладут выбор в стор напрямую и по кнопке ни разу не кликают.
    const mounted = await mountPanel({ refusal: 'ui.build.path_blocked' });
    expect(mounted.store.get().selectedTower, 'до клика выбора нет').toBeNull();
    expect(element('#toast').textContent, 'прошлый отказ висит тостом').toBe(ru['ui.build.path_blocked']);

    await act(async () => {
      shopButton('tower:macrophage').click();
    });

    expect(mounted.store.get().selectedTower, 'в сторе — id нажатой башни').toBe('tower:macrophage');
    expect(mounted.store.get().refusal, 'новый выбор снимает прошлый отказ').toBeNull();
    expect(element('#toast').textContent, 'и убирает его тост').toBe('');

    // До первого наведения состояние кнопки — единственный признак выбора (строки «ВЫБРАНО» ещё
    // нет: §14.2 печатает её вместе с координатами клетки). Инверсия `aria-pressed` показала бы
    // нажатыми все башни, кроме выбранной, и ни один ассерт по тексту этого не видит.
    expect(shopButton('tower:macrophage').getAttribute('aria-pressed'), 'выбранная башня нажата').toBe('true');
    for (const id of prototypeIds().filter((id) => id !== 'tower:macrophage')) {
      expect(shopButton(id).getAttribute('aria-pressed'), `не выбранная ${id} не нажата`).toBe('false');
    }

    // Это единственное место набора, где выбор есть, а наведения ещё нет, — и потому единственное,
    // где видна половина охраны `Selected`. Без проверки `hoverCell < 0` арифметика проходит молча
    // (`−1 % width === −1`), и панель печатает «ВЫБРАНО: Макрофаг (-1,-1)» с момента выбора.
    expect(
      element('#panel').querySelector('.build-panel__selected'),
      'до первого наведения строки «ВЫБРАНО» нет вовсе',
    ).toBeNull();

    // Вторая половина обязательна: без неё зелёной осталась бы и реализация «строки нет никогда».
    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(8, 2));
    });
    expect(
      element('#panel').querySelector('.build-panel__selected')?.textContent,
      'с наведением строка появляется — вайрфрейм §14.2',
    ).toBe('ВЫБРАНО: Макрофаг (8,2)');

    // Второй клик переносит выбор, а не добавляет второй: нажатой остаётся ровно одна кнопка.
    await act(async () => {
      shopButton('tower:mast_cell').click();
    });
    expect(mounted.store.get().selectedTower).toBe('tower:mast_cell');
    expect(
      shopButtons().filter((b) => b.getAttribute('aria-pressed') === 'true').length,
      'нажата ровно одна кнопка магазина',
    ).toBe(1);

    await act(async () => {
      mounted.unmount();
    });
  });

  it('форму числа выбирает Intl.PluralRules языка, а не суффикс в коде', () => {
    // §14.6 приводит ровно этот пример (`ui.report.killed_one/_few/_many`). Словарь свой, а не из
    // `ru.json`: инвентарь дня 4 закрыт в обе стороны, ключей отчёта фаза 0 не заводит (D252), и
    // проверяется здесь слой `t()`, а не содержимое файла контента.
    setLocale('ru', {
      'ui.report.killed_one': '{n} патоген убит',
      'ui.report.killed_few': '{n} патогена убито',
      'ui.report.killed_many': '{n} патогенов убито',
    });

    expect(t('ui.report.killed', { n: 1 }), 'одна форма').toBe('1 патоген убит');
    expect(t('ui.report.killed', { n: 3 }), 'вторая форма').toBe('3 патогена убито');
    expect(t('ui.report.killed', { n: 5 }), 'третья форма').toBe('5 патогенов убито');

    // Английских форм две, и `_many` у него не выбирается никогда: суффикс приходит от языка, а не
    // от кода — иначе `_few` искался бы и в EN, где такого ключа нет вовсе.
    setLocale('en', {
      'ui.report.killed_one': '{n} pathogen killed',
      'ui.report.killed_other': '{n} pathogens killed',
    });

    expect(t('ui.report.killed', { n: 1 })).toBe('1 pathogen killed');
    expect(t('ui.report.killed', { n: 3 })).toBe('3 pathogens killed');
  });

  it('число печатается записью своего языка, а не одной на оба', () => {
    // Проверка четырёхзначная намеренно: до тысячи записи RU и EN совпадают, и `Intl.NumberFormat`
    // с прибитым языком остаётся невидимым на всех числах панели (цены 90–140, координаты клетки).
    // В игре это «1,000» в русском интерфейсе, тогда как §14.6 требует `Intl.NumberFormat(locale)`.
    const price = { tower_name: 'tower:macrophage', price: 1000 };

    const ruLine = t('ui.shop.item', price);
    expect(ruLine, 'в русской записи тысячи разделяет неразрывный пробел').toContain('1\u00A0000');
    expect(ruLine, 'и не запятая').not.toContain('1,000');

    setLocale('en', en);
    const enLine = t('ui.shop.item', price);
    expect(enLine, 'в английской — запятая').toContain('1,000');
    expect(enLine, 'и не неразрывный пробел').not.toContain('1\u00A0000');
  });

  it('строка ВЫБРАНО печатает клетку под курсором, а не её транспонированную пару', async () => {
    const mounted = await mountPanel();

    // Клетка с несовпадающими координатами: на квадратном индексе перестановка x и y незаметна.
    await act(async () => {
      mounted.store.set({ selectedTower: 'tower:macrophage', hoverCell: 2 * biome.width + 8 });
    });

    expect(element('#panel').querySelector('.build-panel__selected')?.textContent, 'вайрфрейм §14.2').toBe(
      'ВЫБРАНО: Макрофаг (8,2)',
    );

    await act(async () => {
      mounted.unmount();
    });
  });

  it('наведение по полю даёт клетку C3, тап — действие постройки, снятие панели — тишину', async () => {
    const mounted = await mountPanel({ selectedTower: 'tower:macrophage' });
    const x = 8;
    const y = 2;
    const cell = y * biome.width + x;

    // Сама проводка ввода, которой эмуляция `emit` не касается принципиально: без `eventMode` Pixi
    // не доставит полю ни `pointermove`, ни `pointertap`, и в живой игре нет ни призрака, ни
    // постройки, — а все проверки ниже остаются зелёными.
    expect(mounted.field.eventMode, 'поле слушает указатель (§14.3)').toBe('static');
    // Прямоугольник наведения — размеры биома, а не их перестановка: `bloodstream` неквадратный,
    // и переставленные стороны отняли бы у поля часть клеток, добавив полосу за его краем.
    const hit = mounted.field.hitArea as Rectangle;
    expect([hit.x, hit.y, hit.width, hit.height], 'область наведения — прямоугольник биома').toEqual([
      0,
      0,
      biome.width * CELL_PX,
      biome.height * CELL_PX,
    ]);

    // Снимок рождается на входе в клетку и на переходе в соседнюю — и больше ни разу. `set` на
    // каждое движение мыши означает новый снимок, перерисовку React и ПОЛНУЮ пересборку слоя поля
    // (`drawStatics` точки входа: `removeChildren` + плитки + башни + призрак) на каждый пиксель;
    // иначе это всплывёт только дедлайном кадра дня 6.
    const seen: number[] = [];
    const off = mounted.store.subscribe((state) => seen.push(state.hoverCell));
    await act(async () => {
      mounted.field.emit('pointermove', pointerAt((x + 0.25) * CELL_PX, (y + 0.25) * CELL_PX));
      mounted.field.emit('pointermove', pointerAt((x + 0.75) * CELL_PX, (y + 0.75) * CELL_PX));
      mounted.field.emit('pointermove', pointerAtCell(x + 1, y));
    });
    off();
    expect(seen, 'два движения в одной клетке — один снимок, переход в соседнюю — второй').toEqual([cell, cell + 1]);

    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(x, y));
    });

    expect(mounted.store.get().hoverCell, 'плоский индекс C3 — y × width + x').toBe(cell);
    // Транспонированный индекс (`x × height + y`) на этой клетке другой, и ошибку видно здесь, а
    // не в виде башни, построенной в зеркальной клетке.
    expect(mounted.store.get().hoverCell).not.toBe(x * biome.height + y);

    await act(async () => {
      mounted.field.emit('pointertap', pointerAtCell(x, y));
    });

    expect(mounted.dispatched, 'тап отправляет действие §17.5 с той же клеткой').toEqual([
      { type: 'build', tower: 'tower:macrophage', cell },
    ]);

    // За краем биома клетки нет: ни призрака, ни постройки. Обе границы — правая и левая.
    await act(async () => {
      mounted.field.emit('pointermove', pointerAt(biome.width * CELL_PX + 1, CELL_PX / 2));
    });
    expect(mounted.store.get().hoverCell, 'справа за краем клетки нет').toBe(-1);

    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(x, y));
      mounted.field.emit('pointermove', pointerAt(-1, -1));
    });
    expect(mounted.store.get().hoverCell, 'слева за краем клетки нет').toBe(-1);

    await act(async () => {
      mounted.field.emit('pointertap', pointerAt(-1, -1));
    });
    expect(mounted.dispatched, 'тап мимо поля не строит').toHaveLength(1);

    // Курсор УШЁЛ с поля: `pointermove` за пределами `hitArea` не приходит вовсе — прямоугольник
    // биома и есть вся область наведения, — поэтому без подписки на уход клетка остаётся под
    // курсором навсегда. На плейтесте это читалось так: силуэт башни стоит на поле, пока игрок
    // читает карты, а строка «ВЫБРАНО: Макрофаг (15,8)» называет клетку, из которой курсор ушёл.
    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(x, y));
    });
    expect(mounted.store.get().hoverCell, 'курсор на поле — клетка есть').toBe(cell);

    await act(async () => {
      mounted.field.emit('pointerleave', pointerAtCell(x, y));
    });
    expect(mounted.store.get().hoverCell, 'курсор ушёл с поля — клетки нет').toBe(-1);

    // Снятая панель отпускает поле: без `field.off(...)` слушатели живут на контейнере и дальше,
    // а стор продолжает меняться из панели, которой уже нет.
    await act(async () => {
      mounted.unmount();
    });
    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(x, y));
      mounted.field.emit('pointertap', pointerAtCell(x, y));
    });

    expect(mounted.store.get().hoverCell, 'снятая панель поле не слушает').toBe(-1);
    expect(mounted.dispatched, 'снятая панель не строит').toHaveLength(1);
  });

  it('призрак постройки стоит в клетке под курсором и только при выборе', () => {
    const field = new Container();
    // Выбрана НЕ та башня, которой пользуются остальные случаи файла: на макрофаге подмена
    // `state.selectedTower` фиксированным `tower:macrophage` невидима, а силуэты у прототипов разные
    // — игрок ставил бы одну фигуру, а видел другую.
    const selected = 'tower:mast_cell';

    // Клетка с несовпадающими координатами: на квадратном индексе перестановка x и y незаметна.
    drawBuildGhost(
      field,
      biome,
      { ...freshState(), selectedTower: selected, hoverCell: 2 * biome.width + 8 },
      content,
      palette,
    );

    expect(field.children, 'призрак — один объект поверх статики').toHaveLength(1);
    const ghost = field.children[0];
    expect(ghost.alpha, 'силуэт читается как намерение, а не как стоящая башня').toBeLessThan(1);
    // Силуэт стоит в центре своей клетки — тем же правилом, что и настоящие башни.
    expect([ghost.children[0].position.x, ghost.children[0].position.y]).toEqual([8.5 * CELL_PX, 2.5 * CELL_PX]);

    // Чья это фигура: под курсором — силуэт ВЫБРАННОЙ башни, нарисованный тем же `drawTowers`, что
    // и настоящие башни. Вторая сверка — с силуэтом чужой башни — держит первую честной: без неё
    // зелёным оставалось бы и «все призраки одинаковые».
    const drawn = shape(ghost.children[0] as Graphics);
    expect(drawn, 'силуэт призрака — выбранная башня').toEqual(towerShape(selected));
    expect(drawn, 'и не другая башня арсенала').not.toEqual(towerShape('tower:macrophage'));

    // Без выбора и без курсора призрака нет вовсе: пустой слой, а не силуэт в клетке −1.
    const idle = new Container();
    drawBuildGhost(idle, biome, freshState(), content, palette);
    drawBuildGhost(idle, biome, { ...freshState(), selectedTower: 'tower:macrophage' }, content, palette);
    expect(idle.children).toHaveLength(0);

    // D257: призрак не обещает того, чего клик уже не сделает. До этого решения условие было
    // «выбрана башня и курсор на поле» и цены не знало вовсе, поэтому силуэт продолжал стоять в
    // клетке, когда остаток упал ниже цены, а тап молча не делал ничего.
    const hovered = { ...freshState(), selectedTower: selected, hoverCell: 2 * biome.width + 8 };
    const price = content.towers[selected].cost;

    const broke = new Container();
    drawBuildGhost(broke, biome, { ...hovered, atp: price - 1 }, content, palette);
    expect(broke.children, 'выбор дороже остатка призрака не даёт').toHaveLength(0);

    // Граница берётся РОВНО равной цене, как и у кнопки магазина: на ней видно подмену `>` на `>=`.
    const exact = new Container();
    drawBuildGhost(exact, biome, { ...hovered, atp: price }, content, palette);
    expect(exact.children, 'ровно на цене призрак есть').toHaveLength(1);
  });

  it('башня дороже остатка АТФ недоступна кнопкой и не ставится тапом', async () => {
    // D253: единственный вид отказа по бюджету — недоступная кнопка. Текста «не хватает АТФ» нет
    // ни в §14.2, ни в §14.4, ни в §5.2, и сочинять его запрещает D252.
    const ids = prototypeIds();
    const cheapest = ids.reduce((a, b) => (content.towers[a].cost <= content.towers[b].cost ? a : b));
    const price = content.towers[cheapest].cost;

    const mounted = await mountPanel({ atp: price - 1, selectedTower: cheapest });

    expect(shopButton(cheapest).disabled, 'на рубль дешевле цены — кнопка недоступна').toBe(true);

    await act(async () => {
      mounted.field.emit('pointermove', pointerAtCell(6, 1));
      mounted.field.emit('pointertap', pointerAtCell(6, 1));
    });
    expect(mounted.dispatched, 'и тапом такая башня тоже не ставится').toEqual([]);

    // Граница берётся РОВНО равной цене: на ней видно подмену `>` на `>=`.
    await act(async () => {
      mounted.store.set({ atp: price });
    });
    expect(shopButton(cheapest).disabled, 'ровно на цене башня доступна').toBe(false);

    await act(async () => {
      mounted.field.emit('pointertap', pointerAtCell(6, 1));
    });
    expect(mounted.dispatched, 'ровно на цене башня ставится').toEqual([
      { type: 'build', tower: cheapest, cell: 1 * biome.width + 6 },
    ]);

    await act(async () => {
      mounted.unmount();
    });
  });
});
