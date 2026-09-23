/**
 * Живое HP ядра во время волны (D280): чтение остатка из журнала.
 *
 * Эталон здесь — таблица §17.5: запись журнала это шесть слов `[tick, type, subject, object, a, b]`,
 * и у `LEAK` в поле `b` лежит остаток HP ядра ПОСЛЕ этой утечки. Буфер собирается тестом по этой
 * таблице, а не снимается с ядра: снятое с ядра подтвердило бы любую перестановку полей.
 */

import { describe, expect, it } from 'vitest';

import { EVENT_STRIDE, EventType } from '@antigen/core';

import { coreHpFromJournal } from '../src/state/core-hp';

/** Собрать срез журнала из записей `[type, b]`: прочие поля значения не имеют. */
function journal(records: readonly (readonly [EventType, number])[]): Int32Array {
  const events = new Int32Array(records.length * EVENT_STRIDE);
  records.forEach(([type, b], i) => {
    const at = i * EVENT_STRIDE;
    events[at] = i; // tick
    events[at + 1] = type;
    events[at + 5] = b;
  });
  return events;
}

describe('T-0.6 · живое HP ядра из журнала (D280)', () => {
  it('берётся ПОСЛЕДНЯЯ запись LEAK среза', () => {
    // В одном срезе утечек может быть несколько, и каждая следующая несёт остаток после предыдущей.
    // Первая ответила бы числом, устаревшим внутри того же тика.
    const events = journal([
      [EventType.LEAK, 600],
      [EventType.MOVE, 999],
      [EventType.LEAK, 540],
    ]);
    expect(coreHpFromJournal(events, 3)).toBe(540);
  });

  it('срез без утечек не двигает число вовсе', () => {
    const events = journal([
      [EventType.MOVE, 111],
      [EventType.HIT, 222],
      [EventType.DEATH, 333],
    ]);
    // `null`, а не ноль и не прошлое значение: «показывать нечего» — это не «ядро на нуле».
    expect(coreHpFromJournal(events, 3)).toBeNull();
  });

  it('читаются ровно `count` записей, а не весь буфер', () => {
    // Буфер предвыделен на всю волну (§17.2 запрещает аллокации в тике), и его хвост — мусор
    // прошлого среза. Чтение за `count` вернуло бы HP из будущего или из прошлой волны.
    const events = journal([
      [EventType.LEAK, 500],
      [EventType.LEAK, 400],
    ]);
    expect(coreHpFromJournal(events, 1), 'вторая запись в срез не входит').toBe(500);
    expect(coreHpFromJournal(events, 0), 'пустой срез').toBeNull();
  });

  it('ноль — законное значение, а не признак отсутствия', () => {
    // Волна доигрывается и при нулевом HP (D97), и записи `LEAK` в ней продолжают идти.
    expect(coreHpFromJournal(journal([[EventType.LEAK, 0]]), 1)).toBe(0);
  });
});
