/**
 * Проверки контракта T-0.1.1. Манифест и tsconfig ядра читаются импортом JSON, а не через `node:fs`:
 * блок ESLint T-0.1.2 запрещает `node:*` во всём `packages/core/**`, включая тесты.
 *
 * Читаются только собственные файлы пакета: §17.1 — «`packages/core` не импортирует ничего, кроме
 * собственных модулей», и между пакетами импорт идёт только по имени пакета («Умолчания по
 * инструментам»). Поэтому имена соседних пакетов здесь не проверяются: относительный путь
 * `../../content/package.json` был бы межпакетным импортом мимо имени пакета.
 */
import { describe, expect, it } from 'vitest';

import coreManifest from '../package.json';
import coreTsconfig from '../tsconfig.json';
import * as core from '../src/index';

/** Типы нарочно шире выведенных из JSON: иначе `lib` нечем проверить, пока ключа в файле нет. */
const coreCompilerOptions: { lib?: string[]; outDir?: string; types?: string[] } = coreTsconfig.compilerOptions;
const coreInclude: string[] = coreTsconfig.include;
const coreDependencies: Record<string, string> = coreManifest.dependencies;

describe('T-0.1.1 · монорепо', () => {
  it('воркспейс собирается', () => {
    expect(coreManifest.name).toBe('@antigen/core');
    expect(coreManifest.type).toBe('module');

    // Публичная бочка ядра существует и является модулем: её дописывает каждая следующая задача.
    expect(typeof core).toBe('object');

    // §17.1: ядро исполняется в браузере, в Worker и в Node, поэтому ни внешних зависимостей,
    // ни библиотек DOM у него нет. Оба пункта проверяются здесь, а не всплывают на дне 5.
    expect(Object.keys(coreDependencies)).toEqual([]);
    expect(coreCompilerOptions.lib ?? []).not.toContain('DOM');
  });

  it('ядро не объявляет внешних зависимостей', () => {
    expect(Object.keys(coreDependencies)).toEqual([]);
  });

  it('ядро не подключает библиотеки DOM', () => {
    expect(coreCompilerOptions.lib ?? []).not.toContain('DOM');
  });

  it('ядро не типизирует глобалы Node', () => {
    // §17.1: «`packages/core` не импортирует ничего, кроме собственных модулей (ни DOM, ни Pixi, ни
    // Node API)». До дня 2 это держалось само собой — пакетов `@types` в воркспейсе не было вовсе.
    // T-0.2.7 завела `@types/node` (без него не типизируется `sim-cli`), и одна общая программа
    // `tsc` раздала глобалы Node всем пакетам сразу: `process`, `Buffer` и таймеры Node стали
    // компилироваться в ядре без единой ошибки. ESLint T-0.1.2 их не ловит — его список запретов
    // (строка «Правило ядра в ESLint» таблицы «Умолчания по инструментам») знает `Date` и
    // `performance`, но не `process`, и расширять его по вкусу нельзя.
    //
    // Забор восстановлен отдельной программой для ядра, и держится он на двух половинах:
    //   1. `types: []` — ни один пакет `@types` не подключается автоматически;
    //   2. `include` без `test/**` — типы vitest тянут `@types/node` в любую программу, где лежат
    //      тесты ядра, и `types: []` там уже ничего не решает (проверено `tsc --explainFiles`).
    // Тесты ядра остаются в корневой программе — её проходит второй `tsc` скрипта `typecheck`.
    // Поведение (а не форма конфига) проверяется тестом «программа ядра не знает process и Buffer»
    // в `packages/sim-cli/test/core-type-fence.test.ts`: там `tsc` зовут на пробном файле.
    expect(coreCompilerOptions.types).toEqual([]);
    expect(coreInclude.filter((glob) => glob.startsWith('test'))).toEqual([]);
  });

  it('единственный вход ядра — публичная бочка', () => {
    // `exports` описывает ровно одну точку входа: внутренности ядра снаружи не адресуются
    // (контракт T-0.1.1, «единственная публичная бочка»; таблица «Скелет репозитория»).
    expect(Object.keys(coreManifest.exports)).toEqual(['.']);
    expect(coreManifest.exports['.']).toBe('./src/index.ts');
  });
});
