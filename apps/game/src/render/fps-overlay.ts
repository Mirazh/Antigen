/**
 * Экранный счётчик кадров — инструмент разработчика, а не элемент интерфейса игрока.
 *
 * Появился по итогу первого живого прогона: «непонятно, нужен счётчик кадров на экране; вроде бы
 * всё хорошо, лагов не заметил». Оба утверждения были верны, и в этом и дело — счётчик окна
 * фоновой эволюции (`frame-stats.ts`, §17.8) меряет ДРУГОЕ: он открывает окно только между входом
 * в отчёт и приходом поколения, то есть 100–300 мс между волнами, и за пятнадцатиминутный забег
 * видит десятки кадров из десятков тысяч. Судить по нему о плавности боя нельзя, а больше судить
 * было нечем.
 *
 * **Почему это не элемент §14.2 и почему без ключа словаря.** Вайрфрейм HUD счётчика кадров не
 * содержит, а D256 разрешает ключ `ui.*` тогда и только тогда, когда строка стоит в §14.2, §14.4
 * или §5.2. Поэтому оверлей и не заводит ключей: он показывает ЧИСЛА и включается параметром
 * адреса `?fps=1`, которого у тестера в ссылке нет. Игрок его не видит никогда.
 *
 * Счёта чужой работы здесь нет: оверлей считает кадры тикера и только их, а окно эволюции остаётся
 * за `frame-stats.ts`. Два счётчика на одном тикере не мешают друг другу — оба только читают
 * `deltaMS`.
 */

import type { FrameTicker, TickerHost } from './frame-stats';

/** Имя параметра адреса, включающего оверлей. Умолчание инструмента, как и `?seed=` (день 6). */
const FPS_PARAM = 'fps';

/** Значение, при котором оверлей включается: ровно `1`, чтобы `?fps=0` выключал, а не включал. */
const FPS_ON = '1';

/** Как часто переписывается строка, мс: чаще — мелькание цифр, реже — незаметен провал. */
const REDRAW_MS = 500;

/** Бюджет кадра при 60 FPS, мс: кадр длиннее — просадка (§17.8, та же граница, что у `frame-stats`). */
const FRAME_BUDGET_MS = 1000 / 60;

/** Миллисекунд в секунде — для перевода накопленного времени в кадры в секунду. */
const MS_PER_SEC = 1000;

/** Оверлей: живёт до конца страницы, снимается только `stop()` (нужен тестам). */
export interface FpsOverlay {
  /** Отписаться от тикера и убрать узел со страницы. */
  stop(): void;
}

/**
 * Включён ли оверлей адресом страницы (`?fps=1`).
 *
 * Отдельной функцией, потому что её же зовёт точка входа: решение «показывать или нет» принимается
 * один раз и по одному правилу.
 *
 * @param search строка запроса (`location.search`)
 */
export function fpsRequested(search: string): boolean {
  return new URLSearchParams(search).get(FPS_PARAM) === FPS_ON;
}

/**
 * Повесить счётчик на тикер и показать его строкой поверх страницы.
 *
 * Строка показывает три числа: текущие кадры в секунду за последнее окно, самый долгий кадр окна и
 * число просадок в нём. Одного FPS мало — средние кадры в секунду прячут одиночный кадр на 50 мс,
 * а именно он виден глазу как рывок.
 *
 * @param app приложение Pixi или его стуб: нужен только тикер
 * @param root узел, в который вставляется строка (обычно `document.body`)
 */
export function mountFpsOverlay(app: TickerHost, root: HTMLElement): FpsOverlay {
  const node = root.ownerDocument.createElement('div');
  node.dataset.fps = '';
  node.style.cssText =
    'position:absolute;top:0;right:0;z-index:100;padding:2px 6px;' +
    'font:14px/1.4 ui-monospace,monospace;background:var(--c-ink);color:var(--c-surface);pointer-events:none';
  root.appendChild(node);

  let frames = 0;
  let elapsed = 0;
  let worst = 0;
  let slow = 0;

  const ticker: FrameTicker = app.ticker;
  const onFrame = (tick: { deltaMS: number }): void => {
    frames++;
    elapsed += tick.deltaMS;
    if (tick.deltaMS > worst) worst = tick.deltaMS;
    if (tick.deltaMS > FRAME_BUDGET_MS) slow++;
    if (elapsed < REDRAW_MS) return;

    const fps = Math.round((frames * MS_PER_SEC) / elapsed);
    node.textContent = `${fps} FPS · худший ${Math.round(worst)} мс · просадок ${slow}`;
    frames = 0;
    elapsed = 0;
    worst = 0;
    slow = 0;
  };

  ticker.add(onFrame);
  return {
    stop(): void {
      ticker.remove(onFrame);
      node.remove();
    },
  };
}
