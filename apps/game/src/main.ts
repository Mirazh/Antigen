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
import type { BiomeData, BiomeJson, GeneJson, RawContentFiles, TowerJson, TuningJson } from '@antigen/core';
import { loadContent, protoLayout } from '@antigen/core';
import { Graphics } from 'pixi.js';

import type { RenderApp } from './render/app';
import { createRenderApp } from './render/app';
import { drawField, drawTowers } from './render/field';
import { loadPalette } from './render/palette';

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
}

/** Настоящая среда: `createRenderApp` из `render/app.ts`. Умолчание параметра `bootstrap`. */
export const DEFAULT_BOOTSTRAP_HOST: BootstrapHost = {
  createRender: createRenderApp,
};

/**
 * Поднять приложение: контент → биом → канвас поля → слои оверлея.
 *
 * Третий шаг контракта — монтирование UI — отложен до панели строительства T-0.5.7: её контракт
 * требует, чтобы корень React заводила и снимала сама `mountBuildPanel`, и до первого компонента
 * монтировать здесь нечего. Вызов панели из этой функции придёт вместе с ней.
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

  const app = required<HTMLElement>('#app');
  const panel = required<HTMLElement>('#panel');
  const render = await host.createRender(required<HTMLCanvasElement>('#field'), biome);

  // Плитки поля — одной графикой на весь биом: статика перерисовывается только при постройке.
  const tiles = new Graphics();
  drawField(tiles, biome, pal);
  render.field.addChild(tiles);
  // Расстановка своя появится вместе с панелью строительства (T-0.5.7); до неё на поле стоит
  // эталонная расстановка прототипа — та же, которую меряет `bench` и сверяет паритет (T-0.2.6).
  drawTowers(render.field, protoLayout(content, biome), content, pal);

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
