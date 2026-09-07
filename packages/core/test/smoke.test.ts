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
const coreCompilerOptions: { lib?: string[]; outDir?: string } = coreTsconfig.compilerOptions;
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

  it('единственный вход ядра — публичная бочка', () => {
    // `exports` описывает ровно одну точку входа: внутренности ядра снаружи не адресуются
    // (контракт T-0.1.1, «единственная публичная бочка»; таблица «Скелет репозитория»).
    expect(Object.keys(coreManifest.exports)).toEqual(['.']);
    expect(coreManifest.exports['.']).toBe('./src/index.ts');
  });
});
