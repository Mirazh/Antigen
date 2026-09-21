/**
 * Точка входа приложения: контент с диска — в ядро, биом — в Pixi, дальше слои §14.3.
 *
 * Ввод-вывод живёт здесь и только здесь (§17.1): `loadContent` — чистая функция от уже прочитанного
 * JSON, потому что один и тот же код ядра идёт в браузер, в Worker и в Node. В Node те же четыре
 * файла читает `packages/sim-cli/src/content.ts` через `fs`; здесь — `fetch`.
 *
 * Адрес файла берётся у сборщика (`?url`), а не собирается строкой: контент лежит в соседнем пакете
 * воркспейса, вне корня Vite, и путь к нему в dev и в собранной странице разный. Импорт по имени
 * пакета — то же правило, по которому контент берут ядро и `sim-cli`.
 */
import biomesUrl from '@antigen/content/data/biomes.json?url';
import genesUrl from '@antigen/content/data/genes.json?url';
import paletteUrl from '@antigen/content/data/palette.json?url';
import towersUrl from '@antigen/content/data/towers.json?url';
import tuningUrl from '@antigen/content/data/tuning.json?url';
// Словарь приезжает импортом, а не пятым `fetch`: файлов контента фиксированное число (`?url` +
// `fetch` выше), а локализация грузится своим способом и меняется на лету только с T-1.10 (§14.6).
import ruBundle from '@antigen/content/i18n/ru.json';
import type {
  BiomeData,
  BiomeJson,
  BuildAction,
  ContentIndex,
  GeneJson,
  Layout,
  RawContentFiles,
  TowerJson,
  TuningJson,
} from '@antigen/core';
import { applyBuildAction, loadContent } from '@antigen/core';
import { Container, Graphics } from 'pixi.js';

import { setLocale } from './i18n/index';
import type { RenderApp } from './render/app';
import { createRenderApp } from './render/app';
import { drawField, drawTowers } from './render/field';
import type { Palette } from './render/palette';
import { loadPalette } from './render/palette';
import type { Store, UiState } from './state/store';
import { createStore } from './state/store';
import { affordableTower, drawBuildGhost, mountBuildPanel } from './ui/build-panel';

/**
 * Прочитать один файл контента.
 *
 * Ошибка не глушится: испорченный контент обязан ронять загрузку, а не рисовать половину поля
 * (P2). Структуру проверяет не `JSON.parse`, а `loadContent` — он падает на расхождении ключа и
 * `id`, на неизвестном символе карты и на дыре в индексах генов.
 *
 * @param url адрес файла, выданный сборщиком
 */
async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`game: не читается ${url}: HTTP ${response.status}`);
  }
  return (await response.json()) as unknown;
}

/**
 * Прочитать четыре файла `packages/content/data`. Перечень полей — `RawContentFiles`.
 *
 * Чтения не разбираются по позициям массива, и это не вкус: `readJson` возвращает `unknown`,
 * приведение типов стоит ниже, поэтому перепутанные местами `towers` и `genes` проходят и компилятор,
 * и весь `pnpm test`, а всплывают падением `loadContent` в рантайме. Имя файла стоит в одной строке
 * с именем поля, и параллельность чтений при этом сохраняется: промисы заводятся до первого `await`.
 */
export async function fetchContent(): Promise<RawContentFiles> {
  const biomes = readJson(biomesUrl);
  const towers = readJson(towersUrl);
  const genes = readJson(genesUrl);
  const tuning = readJson(tuningUrl);
  // Подписка сразу на все четыре: без неё отказ первого файла оставляет отказы остальных
  // непойманными, и вместо одной понятной ошибки страница получает четыре в консоли.
  await Promise.all([biomes, towers, genes, tuning]);
  return {
    biomes: (await biomes) as Record<string, BiomeJson>,
    towers: (await towers) as Record<string, TowerJson>,
    genes: (await genes) as Record<string, GeneJson>,
    tuning: (await tuning) as TuningJson,
  };
}

/** Доступная полю область: первая колонка grid §14.3 — окно за вычетом колонки панели. */
export interface AvailableField {
  /** Ширина в CSS-пикселях. */
  width: number;
  /** Высота в CSS-пикселях. */
  height: number;
}

/**
 * Посчитать доступную полю область — §14.3, первая колонка grid.
 *
 * Отдельной функцией, потому что ошибка в одном знаке здесь не видна ничем: поле раздувается и
 * заезжает под панель, а падений нет. Числа §14.7: окно 1280 при панели 480 — полю 800.
 *
 * @param appW ширина `#app` в CSS-пикселях
 * @param appH высота `#app` в CSS-пикселях
 * @param panelW ширина колонки панели в CSS-пикселях (`--panel-w`)
 */
export function availableField(appW: number, appH: number, panelW: number): AvailableField {
  return { width: appW - panelW, height: appH };
}

/**
 * Выбрать биом забега.
 *
 * Фаза 0 везёт один биом (`bloodstream`), и его id здесь не выписан: выбор биома — задача забега
 * (день 6), а до неё берётся первый id по алфавиту. Сортировка — чтобы выбор не зависел от порядка
 * ключей в JSON; вынесено в отдельную функцию, потому что на одном биоме и потеря сортировки, и
 * взятие последнего ключа вместо первого дают тот же самый результат и всплывут только в тот день,
 * когда биомов станет два.
 *
 * @param biomes индекс биомов — ветка `biomes` `ContentIndex`
 */
export function pickBiome(biomes: Record<string, BiomeData>): BiomeData {
  const biomeIds = Object.keys(biomes).sort();
  const biome = biomes[biomeIds[0]];
  if (biome === undefined) {
    throw new Error('game: в biomes.json нет ни одного биома');
  }
  return biome;
}

/** Найти обязательный элемент раскладки `index.html`. Его отсутствие — поломка сборки, а не ветка логики. */
function required<T extends Element>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (el === null) {
    throw new Error(`game: в index.html нет элемента ${selector}`);
  }
  return el;
}

/**
 * Всё, что `bootstrap` берёт у среды: способ поднять приложение Pixi.
 *
 * Шов существует ради тестов, и это не оговорка в его пользу: `Application.init()` под jsdom падает
 * («CanvasRenderer is not yet implemented»), поэтому без подмены `bootstrap` не исполняется ни разу
 * и вся его проводка — какие размеры уезжают в `availableField`, подписан ли пересчёт на `resize` —
 * остаётся непокрытой. Остальное среды тесту доступно и так: разметку кладёт jsdom, `fetch`
 * подменяется глобалом.
 */
export interface BootstrapHost {
  /**
   * Поднять приложение Pixi на канвасе поля.
   *
   * @param canvas канвас `#field` из `index.html`
   * @param biome биом забега
   */
  createRender(canvas: HTMLCanvasElement, biome: BiomeData): Promise<RenderApp>;
  /**
   * Получить проводку фазы строительства, когда она собрана.
   *
   * Необязателен, и странице не нужен вовсе: `bootstrap` ничего не возвращает по контракту T-0.5.1
   * (`bootstrap(): Promise<void>`), а стор и `dispatch` остаются её внутренностями. Тесту они нужны
   * снаружи, и повод тот же, что у `createRender`: без них не исполняется ни одна ветвь `dispatch`
   * — ни списание цены, ни запись ключа отказа, ни «Готов», который расстановку не трогает, — а
   * перевёрнутый знак списания или потерянный `verdict.reason` не ловятся ничем.
   *
   * @param wiring стор интерфейса и приёмник действий фазы строительства
   */
  onWired?(wiring: BootstrapWiring): void;
}

/** Проводка фазы строительства: то, что `bootstrap` собирает и отдаёт панели. */
export interface BootstrapWiring {
  /** Стор интерфейса — тот же, что читает панель. */
  store: Store<UiState>;
  /** Приёмник действий: зовёт ядро, списывает АТФ и пишет в стор ключ отказа. */
  dispatch(a: BuildAction): void;
  /** Расстановка игрока: `applyBuildAction` меняет её на месте. */
  layout: Layout;
}

/** Настоящая среда: `createRenderApp` из `render/app.ts`. Умолчание параметра `bootstrap`. */
export const DEFAULT_BOOTSTRAP_HOST: BootstrapHost = {
  createRender: createRenderApp,
};

/**
 * Перерисовать статику поля: плитки, расстановка, призрак под курсором.
 *
 * Слой чистится целиком и собирается заново, а не правится точечно: перерисовка идёт только на
 * действие игрока (выбор башни, переход курсора в соседнюю клетку, постройка), а не в тике, и
 * инкрементальная правка слоя стоила бы дороже, чем экономит. Всё, что меняется в тике, живёт на
 * слоях `creatures` и `icons` (ART §4.3).
 *
 * Сам призрак рисует панель (`drawBuildGhost`): он принадлежит фазе строительства, а не точке
 * входа. Здесь только порядок — плитки, расстановка, призрак поверх.
 *
 * @param field слой поля (`RenderApp.field`)
 * @param biome биом забега
 * @param layout расстановка игрока
 * @param state снимок интерфейса: из него берутся выбор и клетка под курсором
 * @param content индекс контента
 * @param pal палитра направления
 */
function drawStatics(
  field: Container,
  biome: BiomeData,
  layout: Layout,
  state: Readonly<UiState>,
  content: ContentIndex,
  pal: Palette,
): void {
  field.removeChildren();

  // Плитки поля — одной графикой на весь биом.
  const tiles = new Graphics();
  drawField(tiles, biome, pal);
  field.addChild(tiles);
  drawTowers(field, layout, content, pal);
  drawBuildGhost(field, biome, state, content, pal);
}

/**
 * Поднять приложение: контент → биом → канвас поля → слои оверлея → панель строительства.
 *
 * Здесь же проходит граница, которую держит контракт панели: `mountBuildPanel` умеет действовать и
 * читать стор, а расстановкой владеет эта функция — поэтому вердикт ядра (`{ ok, reason }`)
 * разбирает `dispatch`, он же списывает АТФ и он же кладёт в стор ключ отказа. Панель его только
 * печатает, и `dispatch` по контракту возвращает `void`.
 *
 * Палитра читается пятым файлом, но в `RawContentFiles` не входит и в `contentHash` не попадает
 * (D159): цвет симуляции не касается, а сдвинутый хэш контента обесценил бы реплеи.
 *
 * @param host среда: способ поднять приложение Pixi. Параметр необязательный — контракт карточки
 *   требует вызова без аргументов, и автостарт страницы так её и зовёт
 */
export async function bootstrap(host: BootstrapHost = DEFAULT_BOOTSTRAP_HOST): Promise<void> {
  const content = loadContent(await fetchContent());
  const biome = pickBiome(content.biomes);

  const pal = loadPalette(await readJson(paletteUrl));
  // Язык ставится до первого компонента: `t()` роняет вызов на пустом словаре, и это правильно —
  // ключ вместо текста игроку показывать нечего (§14.6).
  setLocale('ru', ruBundle as Record<string, string>);

  const app = required<HTMLElement>('#app');
  const panel = required<HTMLElement>('#panel');
  const render = await host.createRender(required<HTMLCanvasElement>('#field'), biome);

  // Поле на старте пустое: расстановку собирает сам игрок панелью строительства, тратя стартовый
  // капитал `tuning.economy.startAtp` и ничего не зарабатывая между волнами (D253, D9). Эталонная
  // расстановка прототипа (`protoLayout`, T-0.2.6) стояла здесь, пока панели не было, и уезжает
  // вместе с её появлением: четыре дарёные башни на 450 АТФ обесценивают и капитал 300 («две башни
  // прототипа + резерв 80», D9), и сам выбор «эта башня или две дешёвые», ради которого D253 и
  // вводит проверку бюджета. Мерить и сверять паритет `protoLayout` продолжает там, где он и живёт:
  // `bench` (T-0.2.7) и `buildParityCase` (T-0.5.8).
  const layout: Layout = { biome: biome.id, towers: [], barriers: [], zones: [] };
  const store = createStore<UiState>({
    selectedTower: null,
    hoverCell: -1,
    refusal: null,
    atp: content.tuning.economy.startAtp,
    // Забега ещё нет: автомат T-0.6.4 кладёт сюда свой снимок, а страницу к нему подключает T-0.6.6
    // вместе с кадровым циклом и хуком `window.__antigen.run`.
    run: null,
  });

  const redraw = (): void => {
    drawStatics(render.field, biome, layout, store.get(), content, pal);
  };
  redraw();
  store.subscribe(redraw);

  const dispatch = (a: BuildAction): void => {
    const before = layout.towers.length;
    const verdict = applyBuildAction(content, layout, a);
    if (!verdict.ok) {
      // Ключ, а не текст: строку по нему соберёт `t()` в тосте (§14.6, D252).
      store.set({ refusal: verdict.reason ?? null });
      return;
    }
    // Цена списывается только за башню, которая действительно встала: ветвь `ready` расстановку не
    // меняет вовсе, и остаток АТФ от неё уехать не может (D253).
    const spent = a.type === 'build' && layout.towers.length > before ? content.towers[a.tower].cost : 0;
    const atp = store.get().atp - spent;
    // D257: выбор, переставший быть по карману после списания, снимается ТЕМ ЖЕ снимком, что и
    // списывает цену. Двумя `set` подряд между ними появился бы кадр «денег меньше цены, а выбор
    // ещё стоит», и призрак успел бы нарисоваться именно в нём: `redraw` подписан на каждый снимок.
    const kept = affordableTower(store.get().selectedTower, atp, content);
    store.set({ refusal: null, atp, selectedTower: kept?.id ?? null });
  };

  host.onWired?.({ store, dispatch, layout });

  mountBuildPanel(panel, { store, content, app: render, dispatch });

  // Доступная область — первая колонка grid §14.3. Ширина колонки читается с самой панели, а не из
  // константы: `--panel-w` меняется в узких раскладках §14.7.
  const fit = (): void => {
    const avail = availableField(app.clientWidth, app.clientHeight, panel.clientWidth);
    render.resize(avail.width, avail.height);
  };
  fit();
  window.addEventListener('resize', fit);
}

// Автостарт — только у страницы. В тестах этот модуль импортируют ради чистых функций и
// `fetchContent`, и запуск `bootstrap` на импорте ронял бы их непойманным отказом `fetch`: ни `#app`,
// ни сервера контента там нет. Флаг ставит Vitest, у Vite (`dev` и `build`) его нет вовсе, поэтому
// страница стартует как прежде. Проверка на истинность, а не на `=== true`: в модулях `src` Vitest
// подставляет строку `'true'`, и сравнение с булевым значением молча пропускало бы запуск.
if (!import.meta.env.TEST) {
  void bootstrap();
}
