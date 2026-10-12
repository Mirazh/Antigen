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
import paletteStainUrl from '@antigen/content/data/palette-stain.json?url';
import paletteUrl from '@antigen/content/data/palette.json?url';
import presentationUrl from '@antigen/content/data/presentation.json?url';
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
  DifficultyId,
  GeneJson,
  Layout,
  RawContentFiles,
  TowerJson,
  TuningJson,
} from '@antigen/core';
import { MS_PER_TICK, applyBuildAction, loadContent } from '@antigen/core';
import { Container, Graphics, UPDATE_PRIORITY } from 'pixi.js';
// Тикер — типом: волну ведёт кадр приложения (§17.8, D109), и его длина приходит сюда полем
// `deltaMS`. Своих часов у страницы нет ни одних.

// Объявление хука оснастки — ТИПОМ и только типом. Модуль страницы сверки публикует свой
// `window.__antigen` прямо на загрузке, и значимый импорт отсюда утащил бы в бандл игры и вторую
// сцену Pixi, и второй прогон волны. `import type` стирается компилятором целиком
// (`verbatimModuleSyntax`), поэтому в графе модулей страницы его нет вовсе.
import type { AntigenRunHook, AntigenUiHook, RunRenderTrace } from './e2e/parity';
import { setLocale, t } from './i18n/index';
import type { RenderApp } from './render/app';
import { CELL_PX, createRenderApp } from './render/app';
import { CreatureRegistry } from './render/creatures';
import { drawField, drawTowers } from './render/field';
import type { FrameStats, FrameTicker } from './render/frame-stats';
import { coreHpFromJournal } from './state/core-hp';
import { startFrameStats } from './render/frame-stats';
import { fpsRequested, mountFpsOverlay } from './render/fps-overlay';
import type { Palette } from './render/palette';
import { loadPalette } from './render/palette';
import type { Playback } from './render/playback';
import { createPlayback } from './render/playback';
import type { TissueFeed } from './render/preparat/tissue-client';
import { startTissue, textureDensity } from './render/preparat/tissue-client';
import { StainWorld } from './render/preparat/world';
import type { FieldRect, WorldUi } from './render/preparat/world';
import type { PlayWave, RunMachine, RunModel } from './state/run';
import { createRunMachine } from './state/run';
import type { Store, UiState } from './state/store';
import { UI_DEFAULTS, createStore } from './state/store';
import type { WaveLoop } from './state/wave-loop';
import { createWaveLoop } from './state/wave-loop';
import type { CoreClients } from './worker/fallback';
import { createCoreClients } from './worker/fallback';
import { affordableTower, drawBuildGhost, mountBuildPanel } from './ui/build-panel';
import { mountHud, placingTower } from './ui/hud';
import { panelPainters } from './ui/icons';
import { attachInput } from './ui/input';
import type { UiLayout } from './ui/layout';
import { computeLayout, immersiveLayout, isShrunk } from './ui/layout';
import type { Loader } from './ui/loader';
import { mountLoader } from './ui/loader';
import { applyPaletteVars, cssColor } from './ui/palette-css';
import { detailTop, dropStale, selectTower } from './ui/selection';
import { vsTower } from './ui/threats';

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

/**
 * Имя параметра адреса, которым задаётся сид забега: `?seed=<8 hex>`.
 *
 * В документах имя не задано — описаны только `?record=1` (§20.2) и челлендж-строка
 * `antigen://seed/<hex>` (§12.6); взята форма, совпадающая с челленджем (умолчание инструмента дня
 * 6). Разбирается ровно восемь знаков: столько их в челлендже и столько печатает HUD (§12.6).
 */
const SEED_PARAM = 'seed';

/** Запись сида: восемь hex, регистр любой (§12.6). */
const SEED_HEX = /^[0-9a-fA-F]{8}$/;

/** Основание записи сида (§12.6). */
const SEED_RADIX = 16;

/**
 * Вид поля (D281): «Препарат» по умолчанию, `?look=infographic` — эталон сравнения и откат на плейтесте.
 * Интерфейс от вида поля не зависит.
 *
 * @param search строка запроса страницы
 */
export function resolveLook(search: string): 'stain' | 'infographic' {
  return new URLSearchParams(search).get('look') === 'infographic' ? 'infographic' : 'stain';
}

/**
 * Флаги поля «Препарата»: строение оболочки (D298), режим «меньше движения» (D291), композиция (D322)
 * и ручной ход кадров для снимков и замеров (`?frames=manual`: тикер стоит, кадры даёт оснастка).
 */
export interface FieldFlags {
  layers: boolean;
  rigid: boolean;
  reduced: boolean;
  manual: boolean;
  /** Погружённая композиция (D322): ткань на всё окно; `?comp=original` — прежняя, поле на фоне. */
  immersive: boolean;
}

/**
 * Флаги поля из адреса и системной настройки. Оболочка по умолчанию — «Слои» (D298); `?shell=plain` —
 * прежний вид без слоёв, для сравнения; `?shell=rigid` — отладочная «Жёсткость» (стенка не уступает
 * удару) поверх слоёв. `?reduced=1|0` — режим «меньше движения» поверх `prefers-reduced-motion`.
 * `?comp=original` — прежняя композиция, поле прямоугольником на фоне: для сравнения и отката (D322).
 *
 * @param search строка запроса страницы
 * @param prefersReduced системная настройка «меньше движения»
 */
export function resolveFlags(search: string, prefersReduced: boolean): FieldFlags {
  const q = new URLSearchParams(search);
  const shell = q.get('shell');
  const reduced = q.has('reduced') ? q.get('reduced') === '1' : prefersReduced;
  return {
    layers: shell !== 'plain',
    rigid: shell === 'rigid',
    reduced,
    manual: q.get('frames') === 'manual',
    immersive: q.get('comp') !== 'original',
  };
}

/** Сложность прототипа: фаза 0 идёт на `outbreak`, и запуск передаёт её ЯВНО (D213). */
const RUN_DIFFICULTY: DifficultyId = 'outbreak';

/**
 * Сид забега (§17.3): из адреса страницы, иначе выбранный при загрузке.
 *
 * Выбор живёт ЗДЕСЬ, а не в ядре: `Math.random` и `Date` §17.2 запрещает всему `packages/core`
 * целиком, поэтому случайность принадлежит точке входа — ровно как чтение файлов (§17.1). Негодная
 * запись (не восемь hex) равна её отсутствию: сид, который игрок не сможет ни повторить, ни
 * передать челленджем, забегу не годится.
 *
 * @param search строка запроса страницы (`location.search`)
 */
export function resolveSeed(search: string): number {
  const raw = new URLSearchParams(search).get(SEED_PARAM);
  // `| 0` — приведение к Int32: восемь hex дают до 2³²−1, а сид забега целый со знаком (§17.3).
  if (raw !== null && SEED_HEX.test(raw)) return parseInt(raw, SEED_RADIX) | 0;
  const words = new Uint32Array(1);
  crypto.getRandomValues(words);
  return words[0] | 0;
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
 * и вся его проводка — какая раскладка уезжает в `resize`, подписан ли пересчёт на `resize` окна —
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
  /** Забег страницы (T-0.6.4): его снимок и есть то, что печатает HUD. */
  run: RunMachine;
}

/**
 * Ключ отказа «Только в фазе строительства» (§14.4): действие строительства вне фазы `build`.
 *
 * Строка лежит в словаре с T-0.4.5 и до сих пор не печаталась ничем — её ждал автомат забега,
 * которого не было до T-0.6.4. Ключ, а не текст: собранную строку запрещает §14.6.
 */
const BUILD_PHASE_ONLY = 'ui.toast.build_phase_only';

/**
 * Код отказа хука оснастки: постройке не хватает АТФ. Ключом словаря он не является и игроку не
 * показывается — интерфейс такой постройки не предлагает (панель проверяет бюджет, D253, D257), а
 * `dispatch` её молча не принимает. Хук отдаёт код, чтобы сценарий не строил в долг незаметно.
 */
const HOOK_UNAFFORDABLE = 'hook.unaffordable';

/**
 * Сколько живёт тост отказа, мс. Число не выдумано и не настраивается: §14.2 пишет «отказ — красная
 * подсветка разорванного пути 1,5 с и тост «Путь перекрыт»», и вайрфрейм фазы строительства
 * повторяет ту же полторы секунды. Ручки с таким смыслом нет ни в `tuning.json`, ни в перечне
 * §18.5, — это число интерфейса, а не игры, и живёт оно там же, где читается.
 *
 * Без срока тост не гас вовсе: снимал его только успешное действие или выбор башни в магазине, и на
 * плейтесте «Путь перекрыт» простоял двенадцать волн поверх заголовков панели.
 */
const REFUSAL_MS = 1500;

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
  // Снятые дети уничтожаются: перерисовка идёт на каждое изменение статики, и без этого `Graphics`
  // прошлых кадров копились бы в памяти.
  for (const child of field.removeChildren()) child.destroy({ children: true });

  // Плитки поля — одной графикой на весь биом.
  const tiles = new Graphics();
  drawField(tiles, biome, pal);
  field.addChild(tiles);
  drawTowers(field, layout, content, pal);
  drawBuildGhost(field, biome, state, content, pal);
}

/**
 * Крутить волну КАДРАМИ приложения — §17.8 («кадр меряется тикером Pixi»), §4.2 и D109.
 *
 * Волна идёт по стенным часам игрока, а не так быстро, как ядро успевает считать: §4.2 отводит ей
 * 45–90 с при потолке `waveCapTicks`, и это единственная причина, по которой лок-степ (T-0.5.5)
 * вообще принимает длину кадра. `runWaveToEnd` соседнего модуля — оснастка сверки и тестов, он
 * докручивает волну без часов; на боевой странице он сыграл бы весь забег за секунды, и ни игрок
 * (плейтест дня 7), ни счётчик кадров (§17.8) не увидели бы ни одной волны.
 *
 * **Ровно один шаг за кадр.** Тик отмеряет сам лок-степ накопителем `deltaMS`; просадка кадра не
 * догоняется (D109), поэтому длинный кадр растягивает волну — и именно поэтому спек полного забега
 * ждёт по состоянию, а не по часам.
 *
 * **Пока ответ шага не пришёл, кадр пропускается.** Шаг за Worker-ом асинхронный, и второй `advance`
 * поверх незакрытого первого перепутал бы порядок тиков; кадр, на котором ответа ещё нет, — это та
 * же просадка, и по D109 она не отыгрывается пачкой.
 *
 * **Следы представления снимаются здесь же.** Кадр видит слой `creatures` снаружи: число его детей
 * рождается только на пути «журнал → `Playback` → сцена», и подменённый путь (например, журнал,
 * доехавший пустым) произвести его не может — на это и смотрит свидетельство рендера в спеке
 * полного забега (T-0.6.6).
 *
 * @param ticker тикер приложения Pixi — место, где меряется кадр (§17.8)
 * @param loop лок-степ волны, заведённый `createWaveLoop`
 * @param layers слои сцены: с них снимается число живых видов
 * @param trace следы представления забега — общий на весь забег
 * @param clock пауза и скорость волны (D288): на паузе шага нет, скорость ускоряет накопитель
 */
export function advanceOnFrames(
  ticker: FrameTicker,
  loop: WaveLoop,
  layers: FrameLayers,
  trace: RunRenderTrace,
  clock: WaveClock = STEADY_CLOCK,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let stepping = false;
    const onFrame = (frame: { deltaMS: number }): void => {
      const live = layers.creatures.children.length;
      if (live > trace.peakViews) trace.peakViews = live;
      if (stepping) return;
      if (loop.done) {
        ticker.remove(onFrame);
        resolve();
        return;
      }
      // Пауза (D288): тик не идёт, и время кадра не копится — после паузы волна не прыгает вперёд.
      if (clock.paused()) return;
      stepping = true;
      const step = loop.advance(frame.deltaMS, clock.speed());
      clock.onStep?.(step);
      void step.then(
        () => {
          stepping = false;
        },
        (failure: unknown) => {
          ticker.remove(onFrame);
          reject(failure instanceof Error ? failure : new Error(String(failure)));
        },
      );
    };
    ticker.add(onFrame);
  });
}

/** Пауза и скорость волны по стенным часам (D288): их читает кадровый цикл. */
export interface WaveClock {
  paused(): boolean;
  speed(): number;
  /** Шаг волны ушёл в ядро: ручной ход кадров дожидается ответа, прежде чем дать следующий кадр. */
  onStep?(step: Promise<void>): void;
}

/** Без интерфейса — ×1 и без паузы: так волну крутят оснастка и тесты. */
const STEADY_CLOCK: WaveClock = { paused: () => false, speed: () => 1 };

/**
 * Что кадровый цикл читает у сцены: только слой существ, и только его длину.
 *
 * Структурный срез, а не `RenderApp`: цикл проверяется тестом, а поднять настоящее приложение Pixi
 * под jsdom нельзя («CanvasRenderer is not yet implemented») — тот же шов, что у `RenderHost` и
 * `TickerHost`.
 */
export interface FrameLayers {
  /** Слой `creatures` сцены: число его детей и есть след представления (§17.8, T-0.6.6). */
  readonly creatures: { readonly children: readonly unknown[] };
}

/** Идущая волна глазами кадра: лок-степ (время волны) и воспроизведение (нарисованные позиции). */
interface CurrentWave {
  loop: WaveLoop | null;
  pb: Playback | null;
  /** Шаг волны в полёте — для ручного хода кадров. */
  step: Promise<void> | null;
}

/**
 * Чем забег играет одну волну: лок-степ T-0.5.5 поверх настоящего воспроизведения.
 *
 * Собрано замыканием над слоями сцены, потому что `PlayWave` их не принимает: клиент, расстановка,
 * состав, сид и остаток HP ядра приходят от забега (D260), а слои принадлежат странице.
 *
 * Своих чисел у раннера нет и быть не может: длину кадра отмеряет тикер приложения (один шаг на
 * кадр, D109), итог волны считает ядро (`finishWave`, D251).
 *
 * @param layers слои сцены, на которых идёт волна
 * @param pal палитра направления
 * @param trace следы представления для оснастки (T-0.6.6)
 */
function playWaveWith(
  layers: RenderApp,
  pal: Palette,
  trace: RunRenderTrace,
  store: Store<UiState>,
  registry: CreatureRegistry,
  world: StainWorld | null,
  current: CurrentWave,
): PlayWave {
  return async (client, waveLayout, spec, seed, coreHp) => {
    // Id существ каждая волна начинает заново: выбранный и наведённый враг прошлой волны указал бы
    // на случайного врага этой (D288).
    const stale = dropStale(store.get(), { creature: true });
    if (stale !== null) store.set(stale);
    // Реестр существ (D288, D289) и вид поля «Препарата» (D281) читают тот же журнал, что и
    // воспроизведение: реестр — счётчики и выбор, мир — эффекты выстрелов, гибели и прорыва.
    registry.begin(spec);
    const pb = createPlayback({ spec, layers, pal, views: world ? (g, id) => world.view(g, id) : undefined });
    current.pb = pb;
    // Живое HP ядра (D280): запись `LEAK` журнала несёт остаток после утечки, и это единственный
    // канал, по которому число вообще доходит до главного потока — `SimState` за Worker-ом ему не
    // виден. Снимок ставится только на утечках: между ними HP ядра не меняется по построению.
    const loop = createWaveLoop(client, waveLayout, spec, seed, pb, coreHp, (events, count, facts) => {
      registry.apply(events, count, facts);
      const hp = coreHpFromJournal(events, count);
      if (hp === null) return;
      store.set({ coreHpLive: hp });
      // След для оснастки, по тому же правилу, что и `peakViews`: живое число существует только в
      // разгар волны, а спек спрашивает состояние после неё, когда HP уже восстановлено (D22).
      if (hp < trace.minCoreHp) trace.minCoreHp = hp;
    });
    current.loop = loop;
    // Итог берётся у клиента, а не у цикла: забегу нужен `WaveResult` целиком — урон ядру, утечка
    // и хэш, — а `WaveOutcome` несёт только то, что нужно кадру.
    //
    // Спрашивается он ЗАРАНЕЕ, одной парой с прокруткой, и это не стиль: `finish()` отдаёт промись
    // идущей волны, а пришедший `waveResult` её у клиента забывает (`waving = null`, §17.7).
    // Второй `finish()` после конца волны падает «волна не начата» — первый же забег на настоящем
    // Worker-е умирал на первой волне. Обе промиси ждутся вместе, чтобы отказ волны не остался
    // непойманным у второй.
    try {
      const clock: WaveClock = {
        paused: () => store.get().paused,
        speed: () => store.get().speed,
        onStep: (step) => {
          current.step = step;
        },
      };
      const [, result] = await Promise.all([
        advanceOnFrames(layers.app.ticker, loop, layers, trace, clock),
        client.finish(),
      ]);
      return result;
    } finally {
      // Волна кончилась — живого числа больше нет, и HUD возвращается к модели забега. В `finally`,
      // а не после `await`: волна вправе кончиться отказом (D269), и оставленное число показывало бы
      // HP посреди боя, которого уже нет.
      store.set({ coreHpLive: null });
    }
  };
}

/**
 * Слушать сбои ядра, не изменив ни одного пути (T-0.6.6, §17.7).
 *
 * Сбой внутри Worker-а не бросает исключение в страницу: диспетчер ловит его и отвечает сообщением
 * `error`. Отказ конвейера забег переживает нарочно (D268: отчёт отпускает собственный дедлайн и
 * забег доигрывается до конечного состояния) — то есть в исправном на вид забеге сбой ядра не виден
 * НИГДЕ: ни в консоли страницы, ни в `pageerror`, ни в состоянии автомата. Этот список —
 * единственное место, где он остаётся наблюдаемым; его читает спек полного забега.
 *
 * Слушается САМО сообщение (`onError`), а не отказ промиси, который оно вызывает. Разница не
 * академическая: `acceptError` роняет только то, что сейчас в полёте, поэтому `error`, пришедший,
 * когда в полёте нет ничего, не наблюдался бы вовсе — а это ровно тот случай, ради которого
 * «Грабли» карточки и требуют проверять сообщение. Прежняя обёртка-посредник вдобавок повторяла
 * весь интерфейс клиента и отставала бы от него на каждом новом методе: `onError` она уже пропустила.
 *
 * @param clients пара клиентов и выбранная среда (T-0.6.3)
 * @param record куда писать сообщения сбоев
 */
export function watchCoreErrors(clients: CoreClients, record: (message: string) => void): CoreClients {
  clients.evo.onError(record);
  clients.sim.onError(record);
  return clients;
}

/**
 * Снимок забега для оснастки — ровно те поля, которые читает спек полного забега (T-0.6.6).
 *
 * Поколения считаются, а не нумеруются: у стартовой популяции номер 1, а посчитано ноль поколений
 * (§8.4). Критерий дня сверяет это число с числом волн, за которыми шёл отчёт, поэтому сдвиг на
 * единицу здесь сделал бы зелёной сборку, где эволюция не считала ни разу.
 *
 * @param model снимок забега из стора (T-0.6.4)
 */
function hookRunView(
  model: RunModel,
): Pick<AntigenRunHook, 'wave' | 'state' | 'evolving' | 'generations' | 'missedDeadlines' | 'mode'> {
  return {
    wave: model.wave,
    state: model.state,
    evolving: model.evolving,
    generations: model.generation - 1,
    missedDeadlines: model.missedDeadlines,
    mode: model.mode,
  };
}

/**
 * Опубликовать хук оснастки боевой страницы: `window.__antigen` полями `frameStats` и `run`
 * (T-0.6.6).
 *
 * Хук один на проект и объявлен в `e2e/parity.ts`; здесь он только пополняется — расстелить второй
 * глобал значило бы развести спеки фазы 0 по двум именам. Существующие поля не затираются: страницы
 * две, и каждая публикует своё.
 *
 * Поля снимка живут на одном объекте и переписываются подпиской на стор: спек читает их когда
 * захочет, а ссылка у него всегда та же. Своего состояния забега хук не держит ни одного поля — всё
 * приходит из модели (T-0.6.4).
 *
 * @param deps забег страницы, счётчик кадров, список сбоев ядра, стор и приёмник действий
 */
function publishHook(deps: {
  run: RunMachine;
  frameStats: FrameStats;
  errors: string[];
  render: RunRenderTrace;
  store: Store<UiState>;
  dispatch(a: BuildAction): void;
  /** Хватает ли АТФ на действие — та же проверка, что у панели и `dispatch` (D253). */
  affordable(a: BuildAction): boolean;
  registry: CreatureRegistry;
  layout: Layout;
  stage(): { x: number; y: number; s: number };
  pixi: RenderApp;
  world: StainWorld | null;
  tissue: TissueFeed | null;
  current: CurrentWave;
  manual: boolean;
}): void {
  const hook: AntigenRunHook = {
    ...hookRunView(deps.run.model),
    errors: deps.errors,
    // Тот же объект, который правит кадр волны, а не его снимок: спек читает следы после забега, а
    // число живых видов существует только в разгар волны.
    render: deps.render,
    // Тот же `dispatch`, которым действует панель: он проверяет расстановку ядром, списывает АТФ и
    // кладёт в стор ключ отказа. Ключ и возвращается наружу — иначе отвергнутое действие сценария
    // прошло бы молча, и спек играл бы забег на пустой расстановке.
    build: (action) => {
      // бюджет — тот же, что у панели: постройка в долг не проходит и через хук (D253)
      if (!deps.affordable(action)) return HOOK_UNAFFORDABLE;
      deps.dispatch(action);
      return deps.store.get().refusal;
    },
    ready: () => deps.run.ready(),
  };
  deps.store.subscribe((state) => {
    if (state.run !== null) Object.assign(hook, hookRunView(state.run));
  });
  const ui: AntigenUiHook = {
    state: () => {
      const s = deps.store.get();
      return {
        creature: s.creature,
        find: s.find,
        detail: s.detail,
        selectedTower: s.selectedTower,
        routes: s.routes,
        buildLayer: s.buildLayer,
        paused: s.paused,
        speed: s.speed,
        stack: s.stack,
        hoverOut: s.hoverOut,
        loading: s.loading,
      };
    },
    creatures: () => {
      const L = deps.store.get().layout;
      if (L === null) return [];
      return [...deps.registry.live()]
        .filter((c) => c.placed)
        .map((c) => ({ id: c.id, x: L.field.x + c.px * L.field.s, y: L.field.y + c.py * L.field.s }));
    },
    field: () => deps.stage(),
    towers: () => {
      const f = deps.stage();
      return deps.layout.towers.map((tw) => ({
        type: tw.type,
        x: f.x + (tw.x + 0.5) * CELL_PX * f.s,
        y: f.y + (tw.y + 0.5) * CELL_PX * f.s,
      }));
    },
    advance: async (frames, dtMs) => {
      if (!deps.manual) throw new Error('advance: ручной ход кадров — только с `?frames=manual`');
      const tk = deps.pixi.app.ticker;
      for (let i = 0; i < frames; i++) {
        manualNow += dtMs;
        tk.update(manualNow);
        // Шаг волны, ушедший в этом кадре, дожидается ответа: иначе следующий кадр его пропустил бы,
        // и два прогона разошлись бы по тому, как быстро ответил Worker.
        const step = deps.current.step;
        deps.current.step = null;
        if (step !== null) await step;
      }
    },
    snapshot: () => deps.pixi.app.renderer.extract.base64(deps.pixi.app.stage),
    poses: () => {
      const pb = deps.current.pb;
      if (pb === null) return [];
      return [...deps.registry.live()]
        .filter((c) => c.placed)
        .map((c) => {
          const v = pb.view(c.id) as unknown as { sx?: number; sy?: number; lead?: number; fade?: number } | undefined;
          return {
            id: c.id,
            px: c.px,
            py: c.py,
            sx: v?.sx ?? c.x,
            sy: v?.sy ?? c.y,
            lead: v?.lead ?? 0,
            fade: v?.fade ?? 1,
          };
        });
    },
    worldStats: () =>
      deps.world === null
        ? null
        : {
            flashes: deps.world.stats.flashes,
            residues: deps.world.stats.residues,
            tissueK: deps.world.tissueK,
            // Плотность, которую ткань догоняет при нынешнем окне: снимок сравним, когда она пришла.
            tissueTarget: deps.tissue?.target() ?? 1,
            tissueRect: deps.world.tissueRect(),
          },
  };
  let manualNow = deps.pixi.app.ticker.lastTime > 0 ? deps.pixi.app.ticker.lastTime : 0;
  window.__antigen = { ...window.__antigen, frameStats: deps.frameStats, run: hook, ui };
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
  // Четыре файла нужны дважды: разобранными — игре, сырыми — обоим клиентам ядра, которым `init`
  // отдаёт именно их (§17.7). Второго чтения не заводится: `ContentIndex` собирает каждый у себя.
  const files = await fetchContent();
  const content = loadContent(files);
  const biome = pickBiome(content.biomes);

  // Поле «Препарата» рисуется Canvas2D (ткань, тела): среда без него — jsdom тестов — получает эталон
  // `infographic`. Проверка — наличием `OffscreenCanvas`: она молчит, а пробный `getContext` под jsdom
  // пишет в консоль «Not implemented».
  const look = typeof OffscreenCanvas === 'undefined' ? 'infographic' : resolveLook(location.search);
  const reducedQuery = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const flags = resolveFlags(location.search, reducedQuery?.matches ?? false);
  const pal = loadPalette(await readJson(look === 'stain' ? paletteStainUrl : paletteUrl));
  // Числа представления вне хэша контента (D286, D159): пороги состояний органа-ядра.
  const presentation = (await readJson(presentationUrl)) as {
    coreStates: { damagedBelowPermille: number; criticalAtOrBelowPermille: number };
  };
  // Язык ставится до первого компонента: `t()` роняет вызов на пустом словаре, и это правильно —
  // ключ вместо текста игроку показывать нечего (§14.6).
  setLocale('ru', ruBundle as Record<string, string>);
  // Цвета DOM-слоёв — из той же палитры, что поле (D282): стили читают `var(--c-*)`.
  applyPaletteVars(document.documentElement, pal);

  const app = required<HTMLElement>('#app');
  const panel = required<HTMLElement>('#panel');
  const hud = required<HTMLElement>('#hud');
  const toast = required<HTMLElement>('#toast');
  // Экран загрузки (D323): растр ткани «Препарата» считается секунды — пока его нет, клетка делится.
  // Ставится до Pixi и мира: и их подъём игрок видит уже на нём. У `infographic` грузить нечего.
  const fieldTones = look === 'stain' ? pal.living?.field : undefined;
  if (fieldTones !== undefined && flags.immersive) {
    document.documentElement.style.setProperty('--c-far', cssColor(fieldTones.wall2));
  }
  let loader: Loader | null =
    fieldTones !== undefined
      ? mountLoader(required<HTMLElement>('#screen'), { pal, reduced: flags.reduced, label: t('ui.loading') })
      : null;
  const render = await host.createRender(required<HTMLCanvasElement>('#field'), biome);
  // Ручной ход кадров: тикер стоит, кадры даёт оснастка (`window.__antigen.ui.advance`).
  if (flags.manual) render.app.ticker.stop();

  // Поле на старте пустое: расстановку собирает сам игрок панелью строительства, тратя стартовый
  // капитал `tuning.economy.startAtp` (D9) и зарабатывая между волнами по формуле §11.2 (D278). Эталонная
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
    coreHpLive: null,
    // Снимок забега кладёт сюда автомат T-0.6.4 — он заводится ниже, когда есть куда писать.
    run: null,
    ...UI_DEFAULTS,
    loading: loader !== null,
  });

  // Реестр существ — общий для обоих видов поля (D288). Мир «Препарата» — только при этом виде поля.
  const registry = new CreatureRegistry();
  // Идущая волна для кадра (время волны, нарисованные позиции) и перезапрос растра ткани под окно.
  const current: CurrentWave = { loop: null, pb: null, step: null };
  let tissue: TissueFeed | null = null;
  // Погружённая композиция (D322) — у поля «Препарата»: эталон `infographic` остаётся полем на фоне.
  const immersive = look === 'stain' && flags.immersive;
  const world =
    look === 'stain'
      ? new StainWorld({
          app: render,
          biome,
          content,
          pal,
          registry,
          thresholds: presentation.coreStates,
          // Сид косметики — постоянный, как в исследовании: ткань одна и та же в каждом забеге (журнал, этап 2).
          seed: 1,
          flags,
          ui: (): WorldUi => worldUi(store.get(), content),
        })
      : null;
  if (world !== null) {
    // Мир рисует кадр ПОСЛЕ шага волны (интерполяция уже поставила существа в позиции кадра, D130) и
    // ДО отрисовки Pixi (она стоит на `LOW`): иначе кадр показывал бы позы прошлого.
    render.app.ticker.add((tk) => world.frame(tk.deltaMS), undefined, UPDATE_PRIORITY.LOW + 1);
    // Первый растр ткани лёг — или Worker ткани упал, и поле остаётся на заглушке: экран загрузки уходит.
    const loaded = (): void => {
      if (loader === null) return;
      loader.done();
      loader = null;
      store.set({ loading: false });
    };
    world.onTissue = loaded;
    tissue = startTissue(world, render, loaded);
    // Тон дальней периферии — фоном страницы, пока растр ткани догоняет выросшее окно (D322).
    world.onFar = (rgb): void =>
      document.documentElement.style.setProperty('--c-far', `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`);
    // Системная настройка «меньше движения» сменилась во время игры — поле следует ей, если адрес
    // не задал режим явно (`?reduced=`).
    if (!new URLSearchParams(location.search).has('reduced')) {
      reducedQuery?.addEventListener('change', (e) => world.setReduced(e.matches));
    }
  }

  // Статика поля перерисовывается, когда меняется то, что на ней нарисовано, а не на каждый снимок
  // стора: у «Препарата» — только расстановка (призрак и слои мир рисует в кадре), у `infographic` —
  // ещё призрак постройки.
  let staticsKey = '';
  const redraw = (): void => {
    const st = store.get();
    const towers = layout.towers.map((tw) => `${tw.type}@${tw.x},${tw.y}`).join(';');
    const key =
      world !== null ? towers : `${towers}|${st.selectedTower}|${st.hoverCell}|${st.atp}|${st.run?.state ?? ''}`;
    if (key === staticsKey) return;
    staticsKey = key;
    if (world !== null) world.redrawStatics(layout);
    else drawStatics(render.field, biome, layout, st, content, pal);
  };
  redraw();
  store.subscribe(redraw);

  // Выбор, переживший своё поколение или свою фазу, сбрасывается (D288, D289): карты нового
  // поколения — новые id, а башня, выбранная в бою ради сведений, в строительстве стала бы размещением.
  let prevState = store.get().run?.state ?? null;
  let prevCards = store.get().run?.cards ?? null;
  store.subscribe((st) => {
    const run = st.run;
    if (run === null) return;
    const entered = prevState !== null && prevState !== 'build' && run.state === 'build';
    const cardsChanged = prevCards !== run.cards;
    prevState = run.state;
    prevCards = run.cards;
    if (!entered && !cardsChanged) return;
    const patch = dropStale(st, {
      cards: cardsChanged ? run.cards.map((c) => c.id) : undefined,
      tower: entered,
    });
    if (patch !== null) store.set(patch);
  });

  // HUD поднимается до забега и ждёт первый снимок: значения он пишет сам, подпиской на стор (D249).
  //
  // «Готов» — единственный выход из фазы строительства (§4.2), и нажимает его игрок. Забег заводится
  // НИЖЕ этой строки, и обращение к нему из замыкания безопасно: тело исполняет событие DOM, а клик
  // не может прийти посреди синхронного блока, в котором `run` присваивается.
  const onReady = (): void => {
    // Сообщение о сбое уже объявил `onError` пары клиентов, и второй обработчик превратил бы
    // одно сообщение в два. Но промись, отпущенную в `void`, отказ D269 роняет без единого
    // ожидающего, и страница получает `unhandledrejection` на каждом сбое ядра посреди волны.
    // Пустой `catch` ничего к сообщению не добавляет — он снимает ровно этот ярлык.
    void run.ready().catch(() => undefined);
  };
  const hudView = mountHud(hud, {
    store,
    content,
    registry,
    layout,
    biome,
    waveSeconds: () => ((current.loop?.tick ?? 0) * MS_PER_TICK) / 1000,
    thresholds: presentation.coreStates,
    toastRoot: toast,
    onReady,
    fieldLabels: () => world?.selectedLabels() ?? [],
  });

  // Счётчик кадров §17.8 на тикере Pixi. Окно замера — флаг `evolving` снимка забега: он поднят
  // входом в `report` и снят приходом поколения (§4.2, §4.4), то есть окно и есть ФОНОВАЯ эволюция,
  // про которую говорит критерий дня. Не состояние `report`: промах дедлайна выпускает забег в
  // `build` с поднятым флагом (§8.12), и кадры, которые эволюция делит с игроком, — как раз те,
  // ради которых счётчик заведён.
  const frameStats = startFrameStats(render.app);

  // Экранный счётчик кадров — только по `?fps=1` и только разработчику: вайрфрейм §14.2 его не
  // содержит, в ссылке тестеру параметра нет. Счётчик окна эволюции выше меряет ДРУГОЕ — 100–300 мс
  // между волнами, — и по нему о плавности боя судить нельзя.
  if (fpsRequested(location.search)) mountFpsOverlay(render.app, app);

  store.subscribe((state) => {
    if (state.run !== null) frameStats.markEvolving(state.run.evolving);
  });

  // Сбои ядра приходят сообщением `error` (§17.7) и превращаются в отказ промиси, который забег
  // переживает нарочно (D268). Список — единственное место, где они остаются наблюдаемыми.
  const coreErrors: string[] = [];

  // Следы представления: их копит кадр волны, а читает оснастка (`window.__antigen.run.render`).
  // Объект заводится до забега и живёт весь забег — волн в нём много, а слой существ один.
  const renderTrace: RunRenderTrace = { peakViews: 0, minCoreHp: content.tuning.run.coreHp };

  // Забег страницы: сид, пара клиентов ядра и автомат T-0.6.4. Заводится ПОСЛЕ подписки — свой
  // первый снимок он кладёт в стор прямо из конструктора, и подписка, поставленная следом, его бы
  // не увидела.
  const run = createRunMachine({
    content,
    files,
    layout,
    store,
    clients: watchCoreErrors(createCoreClients(), (message) => coreErrors.push(message)),
    masterSeed: resolveSeed(location.search),
    difficulty: RUN_DIFFICULTY,
    // Волну играет лок-степ дня 5 на настоящем воспроизведении, шагом на КАДР тикера Pixi (§17.8,
    // D109): волна идёт по часам игрока, а не так быстро, как ядро успевает считать.
    playWave: playWaveWith(render, pal, renderTrace, store, registry, world, current),
  });

  // Срок жизни тоста §14.2 держится здесь, в воронке, а не в самом тосте: ключ отказа кладёт в стор
  // `dispatch`, и только он знает, что отказ НОВЫЙ. Реакт-эффект по значению ключа этого не знает —
  // два одинаковых отказа подряд дают ему один и тот же пропс, и второй тост гас бы по таймеру
  // первого.
  let refusalTimer: ReturnType<typeof setTimeout> | null = null;
  const clearRefusal = (): void => {
    if (refusalTimer !== null) clearTimeout(refusalTimer);
    refusalTimer = null;
  };
  const refuse = (reason: string | null): void => {
    clearRefusal();
    store.set({ refusal: reason });
    if (reason === null) return;
    refusalTimer = setTimeout(() => {
      refusalTimer = null;
      store.set({ refusal: null });
    }, REFUSAL_MS);
  };

  /**
   * Хватает ли АТФ на действие. Цену списывает только постройка; бюджет проверяет та же функция, что и
   * панель (`affordableTower`, D253): интерфейс дорогой башни не предлагает, а воронка не примет её
   * и от любого другого вызывающего — хука оснастки, будущих горячих клавиш.
   */
  const affordable = (a: BuildAction): boolean =>
    a.type !== 'build' || affordableTower(a.tower, store.get().atp, content) !== null;

  const dispatch = (a: BuildAction): void => {
    // «Готов» замораживает расстановку (столп P-A, контракт T-0.6.4): с этого момента и волна, и
    // оценка идут против неё. Охрана стоит здесь, а не в панели, потому что `dispatch` — единственная
    // воронка действий строительства: её зовут и тап по полю, и кнопки, и оснастка спека.
    //
    // Без неё расстановка расходилась НАДВОЕ и молча: `startWave` уносит `layout` в Worker копией,
    // поэтому построенная во время волны башня в бой не попадает, — а в сообщение `evolve` уезжает
    // живой `layout`, и эволюция оценивает расстановку, которой бой не видел. Игрок при этом платит.
    const phase = store.get().run;
    if (phase !== null && phase.state !== 'build') {
      refuse(BUILD_PHASE_ONLY);
      return;
    }
    // постройка в долг: интерфейс её не предлагает, тоста для неё нет — воронка её молча не принимает
    if (!affordable(a)) return;
    const before = layout.towers.length;
    const verdict = applyBuildAction(content, layout, a);
    if (!verdict.ok) {
      // Ключ, а не текст: строку по нему соберёт `t()` в тосте (§14.6, D252).
      refuse(verdict.reason ?? null);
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
    // Таймер снимается до снимка, а не после: успешное действие гасит тост само, и оставленный
    // таймер погасил бы СЛЕДУЮЩИЙ отказ раньше срока.
    clearRefusal();
    const now = store.get();
    store.set({
      ...(kept === null ? selectTower(now, null) : {}),
      refusal: null,
      atp,
      selectedTower: kept?.id ?? null,
    });
  };

  host.onWired?.({ store, dispatch, layout, run });

  // Хук оснастки — последним: он отдаёт наружу уже собранную проводку (забег, счётчик кадров,
  // список сбоев ядра и тот же `dispatch`, которым действует панель). Публикуется он на ЛЮБОЙ
  // сборке, а не под флагом: гейта сборки в фазе 0 нет, зато спек полного забега обязан видеть
  // ровно ту страницу, которую видит разработчик (T-0.6.6).
  publishHook({
    run,
    frameStats,
    errors: coreErrors,
    render: renderTrace,
    store,
    dispatch,
    affordable,
    registry,
    layout,
    stage: () => {
      const st = render.app.stage;
      return { x: st.position.x, y: st.position.y, s: st.scale.x };
    },
    pixi: render,
    world,
    tissue,
    current,
    manual: flags.manual,
  });

  const panelView = mountBuildPanel(panel, {
    store,
    content,
    registry,
    layout,
    painters: panelPainters(pal, flags.layers),
  });

  const input = attachInput({
    store,
    content,
    biome,
    app: render,
    registry,
    hud: hudView,
    dispatch,
    ready: onReady,
    layout,
    towerAt: (x, y) => (world !== null ? world.pickTower(x, y) : towerInCell(layout, x, y)),
    immersive,
  });

  // Листки интерфейса поверх ткани (D322): под каждым — пятно покоя. Листки меняются чаще раскладки —
  // приходят карты, открываются подробности, меняется режим нижней зоны, — поэтому их прямоугольники
  // переснимаются на любую перемену полос и панели, раз в кадр.
  const root = document.documentElement;
  let sheetsKey = '';
  let sheetsQueued = false;
  const refreshSheets = (): void => {
    if (!immersive || world === null || sheetsQueued) return;
    sheetsQueued = true;
    requestAnimationFrame(() => {
      sheetsQueued = false;
      const L = store.get().layout;
      if (L === null) return;
      const rects: FieldRect[] = [...document.querySelectorAll<HTMLElement>(SHEETS)]
        .map(visibleRect)
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({
          x: (r.left + globalThis.scrollX - L.field.x) / L.field.s,
          y: (r.top + globalThis.scrollY - L.field.y) / L.field.s,
          w: r.width / L.field.s,
          h: r.height / L.field.s,
        }));
      const key = rects
        .map((r) => `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}`)
        .join(';');
      if (key === sheetsKey) return;
      sheetsKey = key;
      world.setSheets(rects);
    });
  };
  if (immersive) {
    root.dataset.comp = 'immersive';
    const sizes = new ResizeObserver(refreshSheets);
    const watch = (): void => {
      sizes.disconnect();
      for (const el of document.querySelectorAll<HTMLElement>(SHEETS)) sizes.observe(el);
      refreshSheets();
    };
    // Значения HUD переписываются каждый кадр — это замена текстовых узлов, листков она не меняет:
    // пересъёмка — только когда пришёл или ушёл элемент.
    const structural = (ms: MutationRecord[]): boolean =>
      ms.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === Node.ELEMENT_NODE));
    new MutationObserver((ms) => {
      if (structural(ms)) watch();
    }).observe(app, { childList: true, subtree: true });
    // Прокрутка зоны подробностей двигает листки без смены их размера.
    panel.addEventListener('scroll', refreshSheets, { capture: true, passive: true });
    watch();
  } else root.dataset.comp = 'original';

  // Значения, меняющиеся каждый кадр, — после мира: он уже поставил тела и записал их нарисованные
  // места в реестр (D291), и карточка врага встаёт рядом с тем, что видно (D249, D288).
  render.app.ticker.add(
    () => {
      if (world === null) {
        // Поле `infographic` рисует тела видами воспроизведения: выбор и карточка берут те же места.
        for (const c of registry.live()) {
          const root = current.pb?.view(c.id)?.root;
          c.px = root?.x ?? c.x;
          c.py = root?.y ?? c.y;
        }
      }
      // След нарисованных мест — для выбора с поправкой на движение: держится чуть дольше упреждения.
      registry.sample(performance.now(), PICK_TRAIL_MS);
      input.frame();
      hudView.frame();
      panelView.frame();
    },
    undefined,
    UPDATE_PRIORITY.LOW - 1,
  );

  // Полоса предупреждения малого окна (D302): в слое тостов, вне масштаба интерфейса — её текст и в
  // окне 0,75 не мельче 14 px. Раскладка встаёт под неё, поэтому её высоту меряют до раскладки.
  const winNote = document.createElement('p');
  winNote.className = 'winnote';
  winNote.dataset.hud = 'window-small';
  winNote.setAttribute('role', 'status');
  winNote.textContent = t('ui.window.small');
  winNote.hidden = true;
  toast.append(winNote);

  // Раскладка окна (D288): поле и панель одной группой по центру, канвас — во всё окно. Коробки
  // интерфейса масштабируются в `ui` раз (D302, D303): размер — в пикселях раскладки, место — в окне.
  const fit = (): void => {
    const winW = globalThis.innerWidth;
    const winH = globalThis.innerHeight;
    const shrunk = isShrunk(winW, winH);
    winNote.hidden = !shrunk;
    const noteH = shrunk ? winNote.offsetHeight : 0;
    // Погружённая композиция (D322): те же размеры, полосы у краёв страницы, ткань вокруг карты.
    const IL = immersive ? immersiveLayout(winW, winH, biome.width, biome.height, noteH) : null;
    const L: UiLayout = IL ?? computeLayout(winW, winH, biome.width, biome.height, noteH);
    render.resize({ W: L.W, H: L.H, x: L.field.x, y: L.field.y, s: L.field.s });
    Object.assign(panel.style, {
      left: `${L.panel.x}px`,
      top: `${L.panel.y}px`,
      width: `${L.panel.w / L.ui}px`,
      height: `${L.panel.h / L.ui}px`,
      transform: `scale(${L.ui})`,
    });
    // Страница меньше 720×405 с полосой предупреждения прокручивается, а не ужимается (D302).
    Object.assign(app.style, { minWidth: L.shrunk ? `${L.W}px` : '', minHeight: L.shrunk ? `${L.H}px` : '' });
    root.classList.toggle('small', !L.big);
    root.classList.toggle('roomy', L.panel.h / L.ui >= ROOMY_PANEL_H);
    store.set({ layout: L });
    world?.setDensity(textureDensity(L.field.s, globalThis.devicePixelRatio || 1));
    if (IL !== null) {
      const s = L.field.s;
      // сколько поля видно за краями карты — столько сосуда видно за входом (D322)
      world?.setInlet({
        l: L.field.x / s,
        t: L.field.y / s,
        r: (L.W - L.field.x - L.field.w) / s,
        b: (L.H - L.field.y - L.field.h) / s,
      });
      tissue?.refit(IL.margins);
    } else tissue?.refit(null);
    refreshSheets();
  };
  fit();
  window.addEventListener('resize', fit);
  // Полоса предупреждения меряется до раскладки, а шрифт интерфейса приходит позже (`font-display:
  // swap`) и может перенести её текст на вторую строку — раскладка пересчитывается и тогда (D302).
  void document.fonts?.ready.then(fit);
  // Плотность экрана меняется и без смены размера окна: окно перенесли на другой монитор.
  const watchDpr = (): void => {
    const mq = globalThis.matchMedia?.(`(resolution: ${globalThis.devicePixelRatio || 1}dppx)`);
    mq?.addEventListener(
      'change',
      () => {
        fit();
        watchDpr();
      },
      { once: true },
    );
  };
  watchDpr();
}

/**
 * Листки интерфейса над тканью (D322): под ними ткань получает пятна покоя. Это коробки со своим фоном —
 * группы значений и слоёв верхней полосы, нижняя полоса, шапка панели, карты, подсказка, подробности
 * и башни магазина.
 */
const SHEETS = '.top > *, .bottom, .panel__head, .card, .hint, .panel__empty, .detail, .shop__item';

/**
 * Видимая часть листка: прямоугольник, обрезанный зоной прокрутки подробностей, — ушедшее за её край
 * пятна покоя не получает.
 *
 * @param el листок
 */
function visibleRect(el: HTMLElement): { left: number; top: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  const box = el.parentElement?.closest('.dz');
  if (box === null || box === undefined) return r;
  const c = box.getBoundingClientRect();
  const left = Math.max(r.left, c.left);
  const top = Math.max(r.top, c.top);
  return {
    left,
    top,
    width: Math.max(0, Math.min(r.right, c.right) - left),
    height: Math.max(0, Math.min(r.bottom, c.bottom) - top),
  };
}

/** Сколько мс следа тела держит реестр: упреждение выбора 0,18 с с запасом на дрожь кадров. */
const PICK_TRAIL_MS = 300;

/** Панель выше этого в пикселях раскладки — просторная: в строке магазина видна роль башни (D288). */
const ROOMY_PANEL_H = 760;

/**
 * Башня в клетке под точкой поля — для поля `infographic`, где мир «Препарата» не заведён.
 *
 * @param layout расстановка
 * @param x точка, px поля
 * @param y точка, px поля
 */
function towerInCell(layout: Layout, x: number, y: number): string | null {
  const cx = Math.floor(x / CELL_PX);
  const cy = Math.floor(y / CELL_PX);
  return layout.towers.find((tw) => tw.x === cx && tw.y === cy)?.type ?? null;
}

/**
 * Что мир «Препарата» читает у интерфейса каждый кадр (D288–D291): пауза и скорость, выбранный враг,
 * флажки «Найти», башня в подробностях или размещении, пунктир «отбора в зоне» открытой карты, слои.
 *
 * @param s снимок стора
 * @param content индекс контента
 */
export function worldUi(s: Readonly<UiState>, content: ContentIndex): WorldUi {
  const run = s.run;
  const placing = placingTower(s, content);
  const hp = s.coreHpLive ?? run?.coreHp ?? content.tuning.run.coreHp;
  const card = detailTop(s) === 'detail' ? run?.cards.find((c) => c.id === s.detail) : undefined;
  return {
    paused: s.paused,
    speed: s.speed,
    creature: s.creature,
    find: s.find,
    show: s.selectedTower,
    vs: card === undefined ? null : vsTower(card),
    routes: s.routes,
    build: s.buildLayer || placing !== null,
    hoverCell: s.hoverCell,
    hoverOut: s.hoverOut,
    placing,
    cards: run?.cards ?? [],
    hpPermille: Math.trunc((hp * 1000) / content.tuning.run.coreHp),
    coreHp: hp,
  };
}

// Автостарт — только у страницы. В тестах этот модуль импортируют ради чистых функций и
// `fetchContent`, и запуск `bootstrap` на импорте ронял бы их непойманным отказом `fetch`: ни `#app`,
// ни сервера контента там нет. Флаг ставит Vitest, у Vite (`dev` и `build`) его нет вовсе, поэтому
// страница стартует как прежде. Проверка на истинность, а не на `=== true`: в модулях `src` Vitest
// подставляет строку `'true'`, и сравнение с булевым значением молча пропускало бы запуск.
if (!import.meta.env.TEST) {
  void bootstrap();
}
