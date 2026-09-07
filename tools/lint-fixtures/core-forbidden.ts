import { Application } from 'pixi.js'; // no-restricted-imports: рендера в ядре нет — §17.1, ядро без DOM и Pixi
import { Howl } from 'howler'; // no-restricted-imports: звук живёт в apps/game — §17.1
import { readFileSync } from 'node:fs'; // no-restricted-imports: node:* — ядро исполняется и в браузере, §17.1
export const sin = Math.sin(1); // no-restricted-properties: тригонометрии нет — восемь табличных направлений, §17.2
export const cos = Math.cos(1); // no-restricted-properties: то же — направления таблицей, §17.2
export const tan = Math.tan(1); // no-restricted-properties: то же — направления таблицей, §17.2
export const exp = Math.exp(1); // no-restricted-properties: трансцендентная функция расходит движки, §17.2
export const pow = Math.pow(2, 3); // no-restricted-properties: степень size^-0.35 — таблица 14 значений, §17.2
export const sqrt = Math.sqrt(2); // no-restricted-properties: корень — целочисленный isqrt Ньютоном, §17.2
export const log = Math.log(2); // no-restricted-properties: log2 энтропии — таблица 64 значений, §17.2
export const random = Math.random(); // no-restricted-properties: случайность только из потоков sfc32, §17.3
export const dateNow = Date.now(); // no-restricted-properties: времени в ядре нет, тик считает симуляция, §17.2
export const perfNow = performance.now(); // no-restricted-properties: замер времени — вызывающая сторона, §8.12
export const date = new Date(); // no-restricted-globals: Date в ядре запрещён целиком, §17.2
export const perf = performance; // no-restricted-globals: performance в ядре запрещён целиком, §17.2
export const win = window; // no-restricted-globals: DOM в ядро не импортируется, §17.1
export const doc = document; // no-restricted-globals: DOM в ядро не импортируется, §17.1
export const nav = navigator; // no-restricted-globals: DOM в ядро не импортируется, §17.1
