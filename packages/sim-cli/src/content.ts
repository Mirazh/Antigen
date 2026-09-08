/**
 * Чтение контента с диска — та половина загрузки, которой в ядре быть не может (T-0.2.7).
 *
 * `loadContent(files: RawContentFiles)` — чистая функция от **уже прочитанного** JSON: `packages/core`
 * не импортирует ни Node API, ни `fetch` (§17.1), поэтому файлы читает вызывающая сторона —
 * `apps/game` через `fetch` (T-0.5.1), `sim-cli` через `fs` (шапка `core/src/content/index.ts`
 * назначает читателем именно эту карточку). Здесь живёт ровно это чтение и больше ничего: сборка
 * индекса, проверка ключей и `contentHash` остаются в ядре.
 *
 * Модуль лежит в `src/`, а не в `src/batch/`, потому что контент нужен всем командам фазы 0 —
 * `bench` (день 2), `bots` (день 8), `fuzz` (день 9), `record` и `replay verify` (день 10), — а
 * второй экземпляр чтения означал бы второй перечень файлов и второй `contentHash`.
 *
 * **Путь не берётся от рабочего каталога.** `pnpm sim-cli` запускается из корня, `node_modules/.bin`
 * — откуда угодно, а фаззинг дня 9 поднимает шарды `worker_threads` со своим cwd. Поэтому файл
 * ищется разрешением имени пакета (`@antigen/content/data/…` — ветка `exports` его манифеста), а не
 * `path.join(process.cwd(), …)`: разрешение идёт от этого модуля и от воркспейса, а не от того, кто
 * команду набрал.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import type { BiomeJson, ContentIndex, GeneJson, RawContentFiles, TowerJson, TuningJson } from '@antigen/core';
import { loadContent } from '@antigen/core';

/**
 * Файлы `packages/content/data`, из которых собирается индекс, — перечень `RawContentFiles`.
 *
 * Список фиксирован и одинаков у всех читателей контента: `contentHash` считается по всему
 * `RawContentFiles` (D159), и файл, выпавший из списка, выпал бы из хэша молча. Новый файл контента
 * добавляется одновременно сюда и в `RawContentFiles` ядра — иначе не соберётся тип.
 */
export const CONTENT_FILES = ['biomes', 'towers', 'genes', 'tuning'] as const;

const require_ = createRequire(import.meta.url);

/**
 * Абсолютный путь к файлу `packages/content/data/<name>.json`.
 *
 * @param name имя файла без расширения — элемент `CONTENT_FILES`
 */
export function contentPath(name: string): string {
  return require_.resolve(`@antigen/content/data/${name}.json`);
}

/** Прочитать и разобрать один файл данных. Ошибка чтения и разбора не глушится: испорченный контент обязан ронять команду (P2). */
function readJson(name: string): unknown {
  const path = contentPath(name);
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (cause) {
    throw new Error(`sim-cli: не читается ${path}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

/**
 * Собрать `ContentIndex` из файлов пакета `content` на диске.
 *
 * Приведения типов здесь неизбежны и безобидны: `JSON.parse` возвращает `unknown`, а проверяет
 * структуру не система типов, а сам `loadContent` — он роняет загрузку на расхождении ключа и `id`,
 * на неизвестном символе карты, на неизвестном `effects[].kind` и на дыре в индексах генов.
 */
export function loadContentFromDisk(): ContentIndex {
  const files: RawContentFiles = {
    biomes: readJson('biomes') as Record<string, BiomeJson>,
    towers: readJson('towers') as Record<string, TowerJson>,
    genes: readJson('genes') as Record<string, GeneJson>,
    tuning: readJson('tuning') as TuningJson,
  };
  return loadContent(files);
}
