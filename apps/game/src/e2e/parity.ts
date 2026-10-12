/**
 * Браузерный хук `window.__antigen` и страница сверки «кадр в кадр» (T-0.5.8).
 *
 * Критерий дня 5 меряется в браузере: волна обязана воспроизводиться представлением тем же кодом,
 * каким её поведёт игра, и давать тот же `hashWaveEnd` и тот же поток `events`, что раннер в Node
 * (D129). Поэтому здесь нет ни своей симуляции, ни своей арифметики — только связка
 * `createRenderApp` → `createPlayback` → `createWaveLoop`: тот же лок-степ `state/wave-loop.ts`
 * (T-0.5.5) и то же воспроизведение `render/playback.ts` (T-0.5.4), которыми волну поведёт игра
 * начиная с дня 6 (T-0.6.2, T-0.6.4). Сегодняшний `bootstrap` зовёт из них только
 * `createRenderApp` — волны в игре ещё нет вовсе, и первой её крутит эта страница. Волна
 * докручивается `runWaveToEnd`, то есть без стенных часов: сверка не должна зависеть ни от частоты
 * кадров headless-браузера, ни от длины кадра (D109).
 *
 * **Страница отдаёт не только итог волны, но и следы своего пути** (`ParityRenderTrace`). Без них
 * сверка доказывала бы только то, что ядро одинаково считает в V8 и в JSC, — а это день 1
 * (`e2e/hash-webkit.spec.ts`). Критерий дня 5 звучит иначе: волна воспроизводится В ПРЕДСТАВЛЕНИИ.
 * Поэтому наружу уходят числа, которые рождаются ТОЛЬКО на пути «журнал → `Playback` → сцена
 * Pixi», и спек сверяет каждое из них с журналом эталона. Подмени тело `run()` вызовом
 * `simulateWave` — хэш и поток `events` остались бы теми же, а этих чисел не стало бы вовсе.
 *
 * **Хук один на весь проект.** Имя `window.__antigen` объявлено здесь и только пополняется: T-0.6.6
 * добавила в тот же объект `frameStats` и `run`, которые публикует боевая страница (`main.ts`).
 * Второго глобала (`__antigenParity` и подобных) не существует — спеки фазы 0 ищут состояние в
 * одном месте, поэтому и объявление у него одно, хотя публикуют его две страницы.
 *
 * **Почему `run()` асинхронный и ничего не делает на загрузке страницы.** Хук публикуется сразу, а
 * работа начинается по вызову: спек ждёт появления `window.__antigen` и только потом просит прогон,
 * — так падение прогона видно сообщением, а не таймаутом загрузки.
 *
 * Вход сверки (расстановка, состав волны, сид) собирает `parity-case.ts`, общий с Node-стороной
 * спека; здесь его не повторяют даже частично.
 */

import biomesUrl from '@antigen/content/data/biomes.json?url';
import genesUrl from '@antigen/content/data/genes.json?url';
import paletteUrl from '@antigen/content/data/palette.json?url';
import towersUrl from '@antigen/content/data/towers.json?url';
import tuningUrl from '@antigen/content/data/tuning.json?url';
import type {
  BiomeJson,
  BuildAction,
  ContentIndex,
  GeneJson,
  RawContentFiles,
  TowerJson,
  TuningJson,
} from '@antigen/core';
import { loadContent } from '@antigen/core';

import { createRenderApp } from '../render/app';
import type { FrameStats } from '../render/frame-stats';
import type { Palette } from '../render/palette';
import { loadPalette } from '../render/palette';
import { createPlayback } from '../render/playback';
import type { RunState } from '../state/run';
import type { WaveLoop, WaveOutcome } from '../state/wave-loop';
import { createWaveLoop, runWaveToEnd } from '../state/wave-loop';
import type { CoreClient } from '../worker/client';
import { createClient } from '../worker/client';
import { attachDispatcher } from '../worker/dispatch';
import type { CoreMode } from '../worker/fallback';

import { buildParityCase } from './parity-case';

/** Итог прогона сверки — то, что спек сравнивает с прогоном раннера в Node. */
export interface ParityRun {
  /** `hashWaveEnd` волны: 16 hex нижнего регистра (§17.4, D107). */
  hashWaveEnd: string;
  /** Исполнено тиков волны. */
  ticks: number;
  /**
   * Журнал волны целиком в base64.
   *
   * Base64, а не массив чисел: через границу `page.evaluate` журнал в десятки тысяч слов уезжает
   * строкой дешевле, чем разобранным JSON. Подрезан он уже на выходе из ядра — `WaveOutcome.events`
   * несёт значимые слова и ничего сверх них (с дня 6 — склейкой кусков на приёмной стороне, D266),
   * поэтому отдельного поля с числом записей здесь нет и сверка сравнивает массивы целиком.
   */
  eventsB64: string;
  /** Следы представления: чем доказано, что волну крутило оно, а не раннер. */
  render: ParityRenderTrace;
}

/**
 * Следы пути представления — свидетельство, которого у раннера нет и быть не может.
 *
 * Каждое число здесь рождается ВНЕ ядра: кадры считает лок-степ (`WaveLoop.advance`), тик разбора —
 * `Playback`, виды патогенов — сцена Pixi, сообщающая о каждом ребёнке слоя `creatures` событиями
 * контейнера. `simulateWave` не производит ни одного из них, а спек сверяет их не сами с собой, а с
 * журналом эталона: видов заведено ровно столько, сколько в журнале записей `SPAWN`, снято —
 * столько, сколько `DEATH` и `LEAK`, кадров — столько, сколько тиков. Подделать такую связку, не
 * прокрутив волну через `Playback` и сцену, нечем.
 */
export interface ParityRenderTrace {
  /** Кадров лок-степа: вызовов `WaveLoop.advance` за прогон. */
  frames: number;
  /** `Playback.tick` на конец прогона — тик последней записи, которую разобрало воспроизведение. */
  playbackTick: number;
  /** Видов патогенов, легших в слой `creatures` сцены (событие `childAdded`). */
  viewsAdded: number;
  /** Видов, снятых со слоя (`childRemoved`): записи `DEATH` и `LEAK`. */
  viewsRemoved: number;
  /** Детей слоя `creatures` на конец волны — существа, дожившие до `WAVE_END`. */
  liveViews: number;
  /** Наибольшее число детей слоя за прогон: поле не было пустым ни одного кадра подряд. */
  peakViews: number;
  /** Контейнеров слоёв на сцене Pixi — `FIELD_LAYERS` (§14.3, ART §4.3). */
  stageLayers: number;
  /** Место слоя `creatures` среди детей сцены, снизу вверх. */
  creaturesDepth: number;
}

/**
 * След представления боевой страницы — то же свидетельство, что `ParityRenderTrace` у сверки, но
 * снятое за целый забег (T-0.6.6).
 *
 * Число рождается ТОЛЬКО на пути «журнал → `Playback` → сцена Pixi»: кадр волны смотрит на слой
 * `creatures` снаружи и запоминает, сколько видов на нём стояло. Сборка, в которой журнал не доехал
 * до представления (пустой `count`, оборванный `events`, подменённый `simulateWave`-ом путь),
 * оставляет здесь ноль, а забег при этом доигрывается до конца как ни в чём не бывало — без этого
 * поля спек полного забега такую подмену не видит вовсе.
 *
 * Объект ЖИВОЙ: кадр правит его на месте, поэтому спек читает актуальное значение когда угодно.
 */
export interface RunRenderTrace {
  /** Наибольшее число видов патогенов на слое `creatures` за забег. */
  peakViews: number;
  /**
   * Наименьшее HP ядра, которое показал HUD за забег (D280).
   *
   * Живое число существует только В РАЗГАР волны — тот же довод, что и у `peakViews`: между
   * волнами `coreHpRestore` возвращает полное HP (D22), и спек, спрашивающий состояние после
   * волны, увидит его целым. Приходит оно по третьему независимому пути — из записей `LEAK`
   * журнала, — и сборка, в которой этот путь оборван, оставляет здесь стартовое HP, доигрывая
   * забег как ни в чём не бывало.
   */
  minCoreHp: number;
}

/**
 * Забег боевой страницы глазами оснастки (T-0.6.6).
 *
 * Хук и наблюдает, и ведёт. Наблюдает потому, что ждать в спеке по стенным часам запрещает D109:
 * просадка кадра растягивает волну, и таймаут поймал бы исправную сборку, — ждать надо по
 * состоянию. Ведёт потому, что вести забег кнопкой спек не вправе: «Готов» на странице есть и
 * работает (T-0.6.5), но вход через неё сделал бы прогон зависимым от раскладки HUD, а фикстура
 * ведёт забег тем же каналом, которым применяет действия строительства. Проводку самой кнопки
 * держит юнит-тест точки входа, от узла до перехода автомата.
 *
 * Своей логики забега здесь нет ни строки: `build` — тот же `dispatch` точки входа, которым
 * действует панель, `ready` — тот же `RunMachine.ready`, который позовёт кнопка. Подмени их, и
 * забег пошёл бы не тем путём, который проверяется.
 */
export interface AntigenRunHook {
  /** Номер идущей волны, с 1 (C2). */
  wave: number;
  /** Где забег сейчас (§4.4). */
  state: RunState;
  /** Флаг фоновой эволюции (§4.4): поднят входом в `report`, снят приходом поколения. */
  evolving: boolean;
  /**
   * Завершённых поколений конвейера (§8.2).
   *
   * Не номер поколения, а счёт: у стартовой популяции номер 1, а посчитано ещё ноль поколений.
   * Критерий T-0.6.6 сверяет это число с числом волн, за которыми шёл отчёт.
   */
  generations: number;
  /**
   * Промахов дедлайна эволюции за забег (§8.12).
   *
   * Нужен рядом с `generations`: отчёт, отпущенный дедлайном, поколения НЕ применяет — оно придёт
   * позже и уже в `build`, — поэтому равенство «поколений столько же, сколько отчётов» законно
   * нарушается ровно на одно, если промах случился на ПОСЛЕДНЕМ отчёте забега. Без этого числа
   * критерий T-0.6.6 пришлось бы или ослабить неравенством, или оставить красным на исправной
   * сборке.
   */
  missedDeadlines: number;
  /** Чем считается ядро в этом запуске (T-0.6.3): выбор сделал `createCoreClients`. */
  mode: CoreMode;
  /**
   * Сообщения `error` протокола §17.7, которые страница видела за забег.
   *
   * Список нужен потому, что «консоль пуста» слепа ко всему, что происходит ВНУТРИ воркеров: сбой
   * там не бросает исключение в страницу, а приходит сообщением, и клиент превращает его в отказ
   * промиси. Отказ конвейера забег переживает по D268 — и без этого списка переживал бы молча.
   */
  errors: string[];
  /** Следы представления за забег: чем доказано, что волну рисовало оно (`RunRenderTrace`). */
  render: RunRenderTrace;
  /**
   * Применить действие фазы строительства — тот же путь, которым действует панель.
   *
   * @param action действие §17.5
   * @returns `null`, если расстановка его приняла, иначе ключ отказа `ui.*`
   */
  build(action: BuildAction): string | null;
  /** «Готов»: волна играется целиком, промись разрешается её концом. */
  ready(): Promise<void>;
}

/**
 * Браузерный хук фазы 0 — единственный глобал, которым спеки видят состояние страницы.
 *
 * Объявлен один на проект и пополняется, а не размножается: у T-0.5.8 в нём была одна `parity`,
 * T-0.6.6 добавила `frameStats` и `run`. Второго глобала (`__antigenParity` и подобных) не
 * существует.
 *
 * Все три поля необязательны, потому что страниц две и каждая публикует своё: `parity.html` —
 * прогон сверки, `index.html` — забег и счётчик кадров. Обязательное поле здесь означало бы, что
 * одна из страниц лжёт о другой.
 */
export interface AntigenHook {
  /** Сверка «кадр в кадр»: прогон волны представлением (`parity.html`, T-0.5.8). */
  parity?: {
    /** Докрутить волну сверки до конца и отдать её итог. */
    run(): Promise<ParityRun>;
  };
  /** Сводка счётчика кадров окна фоновой эволюции (`index.html`, T-0.6.6, §17.8). */
  frameStats?: FrameStats;
  /** Забег боевой страницы (`index.html`, T-0.6.6). */
  run?: AntigenRunHook;
  /** Интерфейс боевой страницы (D288): проверки раскладки и выбора врага на ×3. */
  ui?: AntigenUiHook;
}

/** Что проверки интерфейса видят у страницы забега (D288): снимок выбора и где нарисованы враги. */
export interface AntigenUiHook {
  /** Снимок выбора: враг, «Найти», подробности, башня, слои, пауза, скорость, стек шага «назад» (D293). */
  state(): {
    creature: number | null;
    find: string | null;
    detail: string | null;
    selectedTower: string | null;
    routes: boolean;
    buildLayer: boolean;
    paused: boolean;
    speed: number;
    stack: readonly string[];
    /** Клетка за краем карты под курсором при размещении или в «Где строить» (D322). */
    hoverOut: { x: number; y: number } | null;
    /** Экран загрузки на месте (D323): клавиши игры не принимаются. */
    loading: boolean;
  };
  /** Враги на поле: id и точка окна, где нарисовано тело, CSS px. */
  creatures(): { id: number; x: number; y: number }[];
  /** Где сцена Pixi на самом деле: угол и масштаб поля по трансформации сцены, CSS px. */
  field(): { x: number; y: number; s: number };
  /** Башни на поле: тип и центр в точке окна, CSS px. */
  towers(): { type: string; x: number; y: number }[];
  /**
   * Ручной ход кадров (`?frames=manual`): `frames` кадров по `dtMs`, каждый шаг волны дожидается
   * ответа ядра. Без флага — отказ.
   */
  advance(frames: number, dtMs: number): Promise<void>;
  /** Снимок сцены Pixi — base64 PNG: для сверки двух прогонов побайтно. */
  snapshot(): Promise<string>;
  /**
   * Позы тел «Препарата»: нарисованное место и место симуляции того же кадра, px поля, и сдвиг
   * рисунка подводом ко входу (D322), px поля: 0 — тело не на подводе, — и его проявление 0…1.
   */
  poses(): { id: number; px: number; py: number; sx: number; sy: number; lead: number; fade: number }[];
  /** Следы мира «Препарата»: вспышки и остатки гибели (D290); `null` у `infographic`. */
  worldStats(): {
    flashes: [string, number][];
    residues: [number, number][];
    tissueK: number;
    tissueTarget: number;
    /** Где растр ткани на странице, CSS px (D322: закрывает окно). */
    tissueRect: { x: number; y: number; w: number; h: number };
  } | null;
}

declare global {
  interface Window {
    /**
     * Хук оснастки. Публикуют его обе страницы: страница сверки (`parity.html`, T-0.5.8) — полем
     * `parity`, страница забега (`index.html`, T-0.6.6) — полями `frameStats` и `run`.
     */
    __antigen?: AntigenHook;
  }
}

/**
 * Прочитать один файл контента. Ошибка не глушится: испорченный контент обязан ронять прогон, а не
 * сверять половину волны (P2).
 */
async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`parity: не читается ${url}: HTTP ${response.status}`);
  return (await response.json()) as unknown;
}

/**
 * Прочитать четыре файла `packages/content/data` — перечень `RawContentFiles`.
 *
 * Своё чтение, а не импорт из `src/main.ts`: модуль точки входа поднимает всю игру на импорте
 * (`void bootstrap()`), и страница сверки получила бы вторую сцену на том же канвасе. Состав файлов
 * при этом не разъедется: он задан типом `RawContentFiles` в ядре, и пятый файл контента не
 * соберётся ни здесь, ни там.
 */
async function fetchContent(): Promise<RawContentFiles> {
  const biomes = readJson(biomesUrl);
  const towers = readJson(towersUrl);
  const genes = readJson(genesUrl);
  const tuning = readJson(tuningUrl);
  await Promise.all([biomes, towers, genes, tuning]);
  return {
    biomes: (await biomes) as Record<string, BiomeJson>,
    towers: (await towers) as Record<string, TowerJson>,
    genes: (await genes) as Record<string, GeneJson>,
    tuning: (await tuning) as TuningJson,
  };
}

/** Найти канвас поля страницы сверки. Его отсутствие — поломка страницы, а не ветка логики. */
function fieldCanvas(): HTMLCanvasElement {
  const canvas = document.querySelector<HTMLCanvasElement>('#field');
  if (canvas === null) throw new Error('parity: в parity.html нет элемента #field');
  return canvas;
}

/**
 * Журнал волны в base64.
 *
 * Слова кладутся байтами платформы (little-endian и в V8, и в JSC на всех поддерживаемых машинах);
 * разбирает их обратно спек тем же порядком. Строка собирается кусками по `CHUNK`: `String.
 * fromCharCode(...bytes)` на журнале в десятки тысяч слов переполняет стек аргументов.
 *
 * @param words журнал волны — `WaveOutcome.events`, уже подрезанный ядром
 */
function toBase64(words: Int32Array): string {
  const bytes = new Uint8Array(words.buffer, words.byteOffset, words.byteLength);
  const CHUNK = 0x8000;
  let binary = '';
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return btoa(binary);
}

/** Контент и палитра страницы: читаются один раз на страницу, а не на прогон. */
let loaded: Promise<{ raw: RawContentFiles; content: ContentIndex; pal: Palette }> | undefined;

function page(): Promise<{ raw: RawContentFiles; content: ContentIndex; pal: Palette }> {
  loaded ??= (async () => {
    const raw = await fetchContent();
    return { raw, content: loadContent(raw), pal: loadPalette(await readJson(paletteUrl)) };
  })();
  return loaded;
}

/**
 * Ядро за каналом сообщений — то же, за чем волну ведёт игра (T-0.6.2).
 *
 * Диспетчер поднимается в ГЛАВНОМ потоке через `MessageChannel`, а не настоящим Worker-ом, и это
 * выбор сверки, а не упрощение: страница доказывает, что волну воспроизводит ПРЕДСТАВЛЕНИЕ
 * (D129, критерий T-0.5.8), и лишний поток добавил бы к доказательству транспорт, который
 * проверяет другой спек (T-0.6.6). Протокол при этом настоящий: те же сообщения, тот же перенос
 * буферов журнала, тот же `eventsReturn`.
 *
 * Клиент новый на каждый прогон: пара буферов журнала принадлежит волне (D266), и второй прогон на
 * буферах первого дочитывал бы чужой хвост.
 */
function connect(raw: RawContentFiles, contentHash: string): CoreClient {
  const channel = new MessageChannel();
  attachDispatcher(channel.port2);
  const client = createClient(channel.port1);
  client.init(raw, contentHash);
  return client;
}

/**
 * Обёртка лок-степа, считающая кадры.
 *
 * Счётчик живёт здесь, а не в `state/wave-loop.ts`: лок-степ — чужая карточка (T-0.5.5), и поле,
 * заведённое ради оснастки, уехало бы вместе с ним в Worker дня 6. `runWaveToEnd` принимает
 * `WaveLoop` интерфейсом и зовёт `advance` по разу на кадр — значит обёртке видно ровно то, что
 * нужно, и ни один вызов не проходит мимо настоящего цикла: обёртка ничего не считает сама и всё
 * делегирует.
 *
 * @param loop лок-степ, заведённый `createWaveLoop`
 * @param onFrame зовётся на каждый кадр, до самого шага
 */
function countingLoop(loop: WaveLoop, onFrame: () => void): WaveLoop {
  return {
    get tick(): number {
      return loop.tick;
    },
    get done(): boolean {
      return loop.done;
    },
    advance(dtMs: number): Promise<void> {
      onFrame();
      return loop.advance(dtMs);
    },
    finish(): Promise<WaveOutcome> {
      return loop.finish();
    },
  };
}

/**
 * Прогон сверки: та же связка, что поведёт волну в игре, докрученная до конца волны.
 *
 * Приложение Pixi поднимается на каждый прогон заново вместе со сценой: `Playback` заводится под
 * конкретный состав волны, и второй прогон на слоях первого досчитывал бы чужих существ.
 *
 * Попутно снимаются следы пути (`ParityRenderTrace`). Слой существ наблюдается СНАРУЖИ — событиями
 * контейнера Pixi, а не счётчиком внутри `Playback`: воспроизведение здесь проверяют, и спрашивать
 * у него же, сколько работы оно сделало, значило бы верить ему на слово. `childAdded` приходит на
 * каждый корень вида, положенный в слой записью `SPAWN`, `childRemoved` — на каждое снятие
 * (`DEATH`, `LEAK`), и оба числа спек сверяет с журналом эталона.
 */
async function run(): Promise<ParityRun> {
  const { raw, content, pal } = await page();
  const { layout, spec, seed } = buildParityCase(content);

  const render = await createRenderApp(fieldCanvas(), content.biomes[layout.biome]);
  const pb = createPlayback({ spec, layers: render, pal });

  const creatures = render.creatures;
  let viewsAdded = 0;
  let viewsRemoved = 0;
  let peakViews = 0;
  creatures.on('childAdded', () => {
    viewsAdded++;
    if (creatures.children.length > peakViews) peakViews = creatures.children.length;
  });
  creatures.on('childRemoved', () => {
    viewsRemoved++;
  });

  let frames = 0;
  const outcome = await runWaveToEnd(
    countingLoop(createWaveLoop(connect(raw, content.contentHash), layout, spec, seed, pb), () => {
      frames++;
    }),
  );

  return {
    hashWaveEnd: outcome.hashWaveEnd,
    ticks: outcome.ticks,
    eventsB64: toBase64(outcome.events),
    render: {
      frames,
      // `Playback.tick` — тик ПОСЛЕДНЕЙ разобранной записи. Записи `WAVE_END` он не видит:
      // её кладёт в журнал `finish()`, когда воспроизведению уже ничего не подают (T-0.5.5).
      playbackTick: pb.tick,
      viewsAdded,
      viewsRemoved,
      liveViews: creatures.children.length,
      peakViews,
      stageLayers: render.app.stage.children.length,
      creaturesDepth: render.app.stage.children.indexOf(creatures),
    },
  };
}

// Публикация хука — единственный побочный эффект модуля: страница загрузилась, значит спек может
// спрашивать прогон. Ничего тяжелее этого на загрузке не происходит.
window.__antigen = { ...window.__antigen, parity: { run } };
