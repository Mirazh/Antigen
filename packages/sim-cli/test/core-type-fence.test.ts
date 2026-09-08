/**
 * Забор типов ядра: `packages/core` компилируется программой, которая не знает глобалов Node.
 *
 * Почему тест лежит здесь, а не в `packages/core/test`. Проверка зовёт `tsc` подпроцессом, то есть
 * `node:child_process`, а блок ESLint T-0.1.2 запрещает `node:*` во всём `packages/core/**`, включая
 * тесты. Заодно это правильный адрес по существу: `@types/node` в воркспейс завела эта карточка
 * (T-0.2.7) ради `sim-cli`, значит здесь же лежит доказательство, что в ядро типы Node не протекли.
 *
 * Что именно проверяется. GDD §17.1: «`packages/core` не импортирует ничего, кроме собственных
 * модулей (ни DOM, ни Pixi, ни Node API)». До дня 2 забор держался сам собой — пакетов `@types` в
 * репозитории не было, и `process` в ядре давал `TS2591`. С появлением `@types/node` одна общая
 * программа `tsc` раздала глобалы Node всем пакетам сразу, а ESLint их не ловит: в списке запретов
 * (строка «Правило ядра в ESLint» таблицы «Умолчания по инструментам») есть `Date` и `performance`,
 * но нет `process`, и расширять список по вкусу нельзя — это правка контракта T-0.1.2.
 *
 * Форму конфига (`types: []` и `include` без `test/**`) проверяет тест «ядро не типизирует глобалы
 * Node» в `packages/core/test/smoke.test.ts`. Здесь проверяется поведение: та же самая программа,
 * которой `pnpm typecheck` проверяет `packages/core/src`, на пробном файле с `process` и `Buffer`
 * обязана падать. Пробный файл живёт во временном каталоге и в дерево ядра не попадает.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const require_ = createRequire(import.meta.url);

/** Корень репозитория: `packages/sim-cli/test` → три уровня вверх. Не `process.cwd()` — cwd у прогона свой. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CORE_TSCONFIG = join(REPO_ROOT, 'packages', 'core', 'tsconfig.json');
const TSC = require_.resolve('typescript/bin/tsc');

/**
 * Скомпилировать один файл программой ядра и вернуть код возврата с выводом.
 *
 * Конфиг пробы наследует `packages/core/tsconfig.json` целиком (`extends`), поэтому проверяются
 * настоящие настройки ядра, а не их копия: правка `types` в конфиге ядра меняет исход этого теста.
 *
 * @param source текст пробного файла
 */
function typecheckAsCore(source: string): { status: number; output: string } {
  const dir = mkdtempSync(join(tmpdir(), 'antigen-core-fence-'));
  const probe = join(dir, 'probe.ts');
  const config = join(dir, 'tsconfig.json');
  writeFileSync(probe, source, 'utf8');
  writeFileSync(config, JSON.stringify({ extends: CORE_TSCONFIG, compilerOptions: { noEmit: true }, files: [probe] }));
  const run = spawnSync(process.execPath, [TSC, '--noEmit', '-p', config], { encoding: 'utf8' });
  return { status: run.status ?? -1, output: `${run.stdout}${run.stderr}` };
}

describe('T-0.2.7 · забор типов ядра', () => {
  it('программа ядра не знает process и Buffer', () => {
    const run = typecheckAsCore(
      [
        'export const hr = (): number => (process.hrtime.bigint() > 0n ? 1 : 0);',
        'export const env = (): string | undefined => process.env.HOME;',
        'export const buf = (): number => Buffer.from("x").length;',
        '',
      ].join('\n'),
    );
    expect(run.status).not.toBe(0);
    // TS2591 — «Cannot find name … Do you need to install type definitions for node?». Именно эту
    // ошибку день 1 получал даром, и именно её вернул отдельный проект ядра.
    expect(run.output).toContain('TS2591');
    expect(run.output).toContain('process');
    expect(run.output).toContain('Buffer');
  });

  it('проба сама по себе компилируется', () => {
    // Контроль: без глобалов Node тот же конфиг и тот же вызов дают ноль. Без него тест выше был бы
    // зелёным и от опечатки в пути к `tsc`, и от испорченного конфига пробы.
    const run = typecheckAsCore('export const one = (): number => 1;\n');
    expect(run.output).toBe('');
    expect(run.status).toBe(0);
  });

  it('typecheck проверяет ядро отдельной программой', () => {
    // Забор работает только пока `pnpm typecheck` действительно зовёт проект ядра: корневая
    // программа знает глобалы Node (их требует `sim-cli`), и одного прохода по ней мало.
    // Контракт T-0.1.1 оставляет реализацию скрипта на усмотрение («лишь бы она покрывала все три
    // пакета»), поэтому проходов два: сначала проект ядра, затем корневой проект.
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(manifest.scripts.typecheck).toContain('-p packages/core/tsconfig.json');
    expect(manifest.scripts.typecheck).toContain('-p tsconfig.json');
  });
});
