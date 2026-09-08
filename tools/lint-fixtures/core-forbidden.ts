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
import { join } from 'path'; // no-restricted-imports: голое имя встроенного модуля — та же дыра, что node:*, §17.1
export const log2 = Math.log2(64); // no-restricted-properties: log2 энтропии — таблица 64 значений, §17.2
export const log10 = Math.log10(100); // no-restricted-properties: трансцендентная функция расходит движки, §17.2
export const hypot = Math.hypot(3, 4); // no-restricted-properties: расстояния сравниваются квадратами, §17.2
export const cbrt = Math.cbrt(8); // no-restricted-properties: трансцендентная функция расходит движки, §17.2
export const atan2 = Math.atan2(1, 1); // no-restricted-properties: тригонометрии в ядре нет, §17.2
export const round = Math.round(0.5); // no-restricted-properties: вторая функция округления — D81
export const power = 1024 ** -0.35; // no-restricted-syntax: ** при дробной степени — это Math.pow, §17.2 и §7.6
export const dyn = import('pixi.js'); // no-restricted-syntax: динамический import обходит no-restricted-imports
export const req = require('howler'); // no-restricted-syntax: require обходит no-restricted-imports
import { pipeline } from 'stream/promises'; // no-restricted-imports: подпуть встроенного модуля ловится тем же якорем
export const piped = pipeline;
export const proc = process.argv; // no-restricted-globals: ядро не знает Node — §17.1, тот же код идёт в браузер
export const buf = Buffer.alloc(1); // no-restricted-globals: типизированные массивы вместо Buffer, §17.1
