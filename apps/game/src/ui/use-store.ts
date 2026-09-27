/**
 * Подписка компонента на стор без полей, которые он не рисует (D249): живое HP ядра меняется на
 * каждой утечке, клетка под курсором — на каждом переходе мыши, и перерисовывать ради них HUD и
 * панель целиком незачем — HP пишется в узел через `ref`, клетку читает поле.
 *
 * Снимок остаётся ПРЕЖНИМ объектом, пока не изменилось ни одно из остальных полей, поэтому
 * `useSyncExternalStore` не коммитит. Читать пропущенные поля из такого снимка нельзя — они могут
 * быть устаревшими; компонент берёт их у стора сам.
 */
import { useCallback, useRef, useSyncExternalStore } from 'react';

import type { Store } from '../state/store';

/**
 * Снимок стора без перерисовки по пропущенным полям.
 *
 * @param store стор
 * @param ignore поля, смена которых компонент не перерисовывает
 */
export function useStoreExcept<S extends object>(store: Store<S>, ignore: readonly (keyof S)[]): Readonly<S> {
  const cache = useRef<Readonly<S> | null>(null);
  const get = useCallback((): Readonly<S> => {
    const next = store.get();
    const prev = cache.current;
    if (prev !== null && prev !== next && sameExcept(prev, next, ignore)) return prev;
    cache.current = next;
    return next;
    // `ignore` — константа места вызова; пересоздавать чтение из-за нового массива незачем.
  }, [store]);
  return useSyncExternalStore(store.subscribe, get);
}

/**
 * Совпадают ли два снимка во всех полях, кроме пропущенных.
 *
 * @param a первый
 * @param b второй
 * @param ignore пропущенные поля
 */
function sameExcept<S extends object>(a: Readonly<S>, b: Readonly<S>, ignore: readonly (keyof S)[]): boolean {
  for (const k of Object.keys(b) as (keyof S)[]) {
    if (ignore.includes(k)) continue;
    if (a[k] !== b[k]) return false;
  }
  return true;
}
