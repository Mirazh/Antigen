/**
 * Выбор на поле и в панели — D288, решение исследования v3-5: что выбрано, в каком порядке и что
 * снимет шаг «назад» — правая кнопка мыши по полю (D293).
 *
 * Выбранное лежит стеком в порядке включения: враг, башня (магазин, «Показать», клик по башне),
 * подробности карты, «Найти», слой путей, справка «Где строить». Шаг «назад» снимает последнее, клик
 * по пустому месту поля — всё, кроме слоёв (D327). Какие
 * подробности видны в нижней зоне панели — решает тот же стек: последнее открытое из подробностей
 * карты и башни.
 *
 * Функции чистые: снимок стора → правка. Их зовут кнопки, клавиши и клики по полю, а проверяет тест.
 */
import type { SelKey, UiState } from '../state/store';

type Sel = Pick<
  UiState,
  'stack' | 'creature' | 'selectedTower' | 'detail' | 'find' | 'routes' | 'buildLayer' | 'refusal'
>;

/**
 * Поднять ключ наверх стека.
 *
 * @param stack стек
 * @param k ключ
 */
function push(stack: readonly SelKey[], k: SelKey): SelKey[] {
  return [...stack.filter((x) => x !== k), k];
}

/**
 * Убрать ключ из стека.
 *
 * @param stack стек
 * @param k ключ
 */
function drop(stack: readonly SelKey[], k: SelKey): SelKey[] {
  return stack.filter((x) => x !== k);
}

/**
 * Какие подробности видны: последнее открытое из подробностей карты и башни.
 *
 * @param s снимок
 */
export function detailTop(s: Pick<UiState, 'stack'>): 'detail' | 'tower' | null {
  for (let i = s.stack.length - 1; i >= 0; i--) {
    const k = s.stack[i];
    if (k === 'detail' || k === 'tower') return k;
  }
  return null;
}

/**
 * Башня из магазина, «Показать» или клика по башне на поле. Та же башня, чьи подробности сейчас
 * закрыты подробностями карты, поднимается наверх, а не снимается; иначе повторный выбор снимает.
 *
 * @param s снимок
 * @param id башня с префиксом (`tower:macrophage`) или `null` — снять
 */
export function selectTower(s: Sel, id: string | null): Partial<UiState> {
  if (id !== null && s.selectedTower === id && detailTop(s) !== 'tower') {
    return { stack: push(s.stack, 'tower'), refusal: null };
  }
  const next = id !== null && s.selectedTower === id ? null : id;
  return {
    selectedTower: next,
    stack: next === null ? drop(s.stack, 'tower') : push(s.stack, 'tower'),
    refusal: null,
  };
}

/**
 * Клик по башне на поле: её сведения наверх, без снятия выбора — повторный клик по той же башне
 * ничего не прячет, что бы ни включали между кликами.
 *
 * @param s снимок
 * @param id башня с префиксом
 */
export function showTower(s: Sel, id: string): Partial<UiState> {
  return { selectedTower: id, stack: push(s.stack, 'tower'), refusal: null };
}

/**
 * Сбросить выбор, который пережил свою волну или своё поколение (D288, D289): id существ каждая
 * волна начинает заново, id карт — `w{волна}-e{i}`. Башня в размещении сбрасывается при входе в
 * строительство: выбранная в бою ради сведений, она иначе стала бы размещением и первый же клик по
 * строме потратил бы АТФ.
 *
 * @param s снимок
 * @param opts что сбросить: враг, карты, которых больше нет, башня
 */
export function dropStale(
  s: Sel & Pick<UiState, 'peek'>,
  opts: { creature?: boolean; cards?: readonly string[]; tower?: boolean },
): Partial<UiState> | null {
  const patch: Partial<UiState> = {};
  let stack = s.stack;
  if (opts.creature === true && (s.creature !== null || s.peek !== null)) {
    patch.creature = null;
    patch.peek = null;
    stack = drop(stack, 'creature');
  }
  if (opts.cards !== undefined) {
    if (s.find !== null && !opts.cards.includes(s.find)) {
      patch.find = null;
      stack = drop(stack, 'find');
    }
    if (s.detail !== null && !opts.cards.includes(s.detail)) {
      patch.detail = null;
      stack = drop(stack, 'detail');
    }
  }
  if (opts.tower === true && s.selectedTower !== null) {
    patch.selectedTower = null;
    stack = drop(stack, 'tower');
  }
  if (Object.keys(patch).length === 0) return null;
  return { ...patch, stack };
}

/**
 * «Подробнее» у карты: открыть, закрыть или поднять над подробностями башни.
 *
 * @param s снимок
 * @param cardId `MutationCard.id`
 */
export function toggleDetail(s: Sel, cardId: string): Partial<UiState> {
  if (s.detail === cardId && detailTop(s) !== 'detail') return { stack: push(s.stack, 'detail') };
  const next = s.detail === cardId ? null : cardId;
  return { detail: next, stack: next === null ? drop(s.stack, 'detail') : push(s.stack, 'detail') };
}

/**
 * «Найти» у карты: флажки над носителями (D289). Выбранный враг при этом снимается.
 *
 * Показанная башня (магазин, «Показать», клик по башне) при переходе к другой угрозе остаётся, только
 * если она — ответ новой угрозы; другая башня или угроза без ответа её снимают (D296). Переход — это
 * смена одной выбранной угрозы на другую: первое «Найти», когда угроза не выбрана, и снятие «Найти» той
 * же карточки показ не трогают — иначе «Найти» снимало бы башню, выбранную в магазине для постройки.
 *
 * @param s снимок
 * @param cardId `MutationCard.id`
 * @param answer башня-ответ этой карты (`answerTower`) или `null` — ответа нет
 */
export function toggleFind(s: Sel, cardId: string, answer: string | null): Partial<UiState> {
  const next = s.find === cardId ? null : cardId;
  let stack = drop(s.stack, 'creature');
  const patch: Partial<UiState> = { find: next, creature: null };
  const switching = next !== null && s.find !== null;
  if (switching && s.selectedTower !== null && s.selectedTower !== answer) {
    patch.selectedTower = null;
    patch.refusal = null;
    stack = drop(stack, 'tower');
  }
  return { ...patch, stack: next === null ? drop(stack, 'find') : push(stack, 'find') };
}

/**
 * Выбрать врага или снять выбор.
 *
 * @param s снимок
 * @param id id существа или `null`
 */
export function selectCreature(s: Sel, id: number | null): Partial<UiState> {
  return { creature: id, stack: id === null ? drop(s.stack, 'creature') : push(s.stack, 'creature') };
}

/**
 * Слой «Кратчайшие пути» (M).
 *
 * @param s снимок
 */
export function toggleRoutes(s: Sel): Partial<UiState> {
  return { routes: !s.routes, stack: s.routes ? drop(s.stack, 'routes') : push(s.stack, 'routes') };
}

/**
 * Справка «Где строить» (G, D295).
 *
 * @param s снимок
 */
export function toggleBuild(s: Sel): Partial<UiState> {
  return { buildLayer: !s.buildLayer, stack: s.buildLayer ? drop(s.stack, 'build') : push(s.stack, 'build') };
}

/**
 * Закрыть подробности крестиком: карту или башню — ту, что видна.
 *
 * @param s снимок
 */
export function closeDetail(s: Sel): Partial<UiState> {
  return detailTop(s) === 'tower' ? selectTower(s, null) : { detail: null, stack: drop(s.stack, 'detail') };
}

/**
 * Клик по пустому месту поля (D327): снять всё выбранное — врага, башню (обводку, дальность и её
 * сведения), подробности карты и «Найти». Слои «Кратчайшие пути» и «Где строить» остаются: это
 * переключатели, а не выбор.
 *
 * @param s снимок
 * @returns правка или `null` — снимать нечего
 */
export function clearFocus(s: Sel): Partial<UiState> | null {
  if (s.creature === null && s.selectedTower === null && s.detail === null && s.find === null) return null;
  return {
    creature: null,
    selectedTower: null,
    detail: null,
    find: null,
    refusal: null,
    stack: s.stack.filter((k) => k === 'routes' || k === 'build'),
  };
}

/**
 * Шаг «назад» (D293): снять последнее включённое. `null` — снимать нечего. Зовёт его правая кнопка
 * мыши по полю; Esc теперь ставит паузу и выбора не трогает.
 *
 * @param s снимок
 */
export function unwind(s: Sel): Partial<UiState> | null {
  const k = s.stack[s.stack.length - 1];
  if (k === undefined) return null;
  const stack = s.stack.slice(0, -1);
  switch (k) {
    case 'creature':
      return { creature: null, stack };
    case 'tower':
      return { selectedTower: null, stack, refusal: null };
    case 'detail':
      return { detail: null, stack };
    case 'find':
      return { find: null, stack };
    case 'routes':
      return { routes: false, stack };
    case 'build':
      return { buildLayer: false, stack };
  }
}
