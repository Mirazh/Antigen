/**
 * Целочисленная минимальная куча с ключом `(dist, index)` — очередь Дейкстры из GDD §5.3.
 *
 * Ключ двойной, и вторая его половина не украшение. §5.3 требует дословно: «при равной цене —
 * меньший `index`». Цены клеток целые и почти всегда равны (базовая цена ткани одна на всё поле,
 * см. C3), поэтому ничьи в этой очереди — правило, а не исключение: без явного тай-брейка порядок
 * снятия задаёт реализация кучи, а вместе с ним — какое из двух равных направлений попадёт в
 * `dir`. Два прогона одного сида дали бы разные поля, разное движение и разный хэш волны (§17.2).
 *
 * Хранение — два `Int32Array` (цена и индекс клетки) вместо массива пар: пара — это объект на
 * каждое обновление клетки, а очередь Дейкстры с ленивым удалением видит их тысячами. Ёмкость
 * растёт удвоением, потому что одна клетка попадает в очередь столько раз, сколько её улучшили,
 * и числом клеток сверху не ограничена.
 */

/** Начальная ёмкость: 448 клеток `bloodstream` с запасом на повторные вставки (§5.3). */
const INITIAL_CAPACITY = 512;

/** Минимальная куча по ключу `(dist, index)`: сначала меньшая цена, при равной — меньший индекс. */
export class IntMinHeap {
  /** Цены элементов кучи в порядке двоичной кучи. */
  private dist: Int32Array;
  /** Индексы клеток, параллельно `dist`. */
  private cell: Int32Array;
  /** Число занятых элементов; `size` — только чтение наружу. */
  private count = 0;

  constructor(capacity: number = INITIAL_CAPACITY) {
    // Ёмкость меньше единицы себя не защищает: `grow` удваивает длину, а удвоение нуля — ноль.
    // Запись за границу `Int32Array` не бросает, а молча пропадает, поэтому такая куча приняла бы
    // `push`, доложила бы размер и потеряла бы элемент; в поле это выглядело бы недостижимой
    // клеткой, то есть ошибкой карты, а не очереди. Отрицательную и дробную ёмкость `Int32Array`
    // отвергает сам, ноль — нет, и проверка ловит все три на строке вызывающего.
    if (capacity < 1) throw new RangeError('IntMinHeap: ёмкость меньше единицы');
    this.dist = new Int32Array(capacity);
    this.cell = new Int32Array(capacity);
  }

  /** Число элементов в очереди. Форма обращения — из §5.3: `while (heap.size > 0)`. */
  get size(): number {
    return this.count;
  }

  /** Положить клетку `i` с ценой `d`. Повторная вставка той же клетки разрешена (ленивое удаление). */
  push(d: number, i: number): void {
    if (this.count === this.dist.length) this.grow();
    let c = this.count;
    this.dist[c] = d;
    this.cell[c] = i;
    this.count = c + 1;
    // Всплытие: `c - 1 >> 1` — родитель в двоичной куче. Сдвиг, а не деление: он целочислен по
    // определению, тогда как `/` дал бы дробь и потребовал `Math.trunc` (§17.2).
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (!this.less(c, p)) break;
      this.swap(c, p);
      c = p;
    }
  }

  /**
   * Снять минимальный элемент — пару `[dist, index]`.
   *
   * Форма возврата задана §5.3 дословно (`const [d, i] = heap.pop()`). Пустая куча — ошибка, а не
   * `undefined`: §5.3 зовёт `pop` только под `size > 0`, и молчаливый `undefined` превратил бы
   * ошибку в цикле обхода в тихо испорченное поле.
   */
  pop(): [number, number] {
    if (this.count === 0) throw new RangeError('IntMinHeap: pop из пустой очереди');
    const d = this.dist[0];
    const i = this.cell[0];
    this.count -= 1;
    if (this.count > 0) {
      this.dist[0] = this.dist[this.count];
      this.cell[0] = this.cell[this.count];
      this.sink(0);
    }
    return [d, i];
  }

  /** Ключ `a` меньше ключа `b`: сначала цена, при равной цене — меньший индекс клетки (§5.3). */
  private less(a: number, b: number): boolean {
    if (this.dist[a] !== this.dist[b]) return this.dist[a] < this.dist[b];
    return this.cell[a] < this.cell[b];
  }

  private swap(a: number, b: number): void {
    const d = this.dist[a];
    const c = this.cell[a];
    this.dist[a] = this.dist[b];
    this.cell[a] = this.cell[b];
    this.dist[b] = d;
    this.cell[b] = c;
  }

  /** Погружение корня после снятия минимума. */
  private sink(from: number): void {
    let p = from;
    for (;;) {
      const left = (p << 1) + 1;
      if (left >= this.count) break;
      const right = left + 1;
      const child = right < this.count && this.less(right, left) ? right : left;
      if (!this.less(child, p)) break;
      this.swap(p, child);
      p = child;
    }
  }

  /** Удвоение ёмкости с сохранением порядка; длина ≥ 1 по проверке конструктора, так что растёт. */
  private grow(): void {
    const dist = new Int32Array(this.dist.length * 2);
    const cell = new Int32Array(this.cell.length * 2);
    dist.set(this.dist);
    cell.set(this.cell);
    this.dist = dist;
    this.cell = cell;
  }
}
