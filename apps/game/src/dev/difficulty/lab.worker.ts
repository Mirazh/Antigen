/**
 * Worker страницы «Лаборатория сложности»: один забег бота за сообщение, на ручках профиля.
 *
 * Забег — `runBotRun` раннера `sim-cli` (T-0.8.4) с ботом `dense` (T-0.8.5): тот же код, что у команды
 * `sim-cli bots`, поэтому выборка страницы и выборка файла меряют одно и то же. Ядро детерминировано
 * побитово в Node и в браузере (паритет хэша — e2e дня 5), так что забег с тем же сидом и ручками
 * даёт здесь ту же последовательность `hashWaveEnd`, что и в CLI.
 *
 * Карта, башни и гены приходят импортом контента, а ручки — сообщением: профиль меняет только
 * `tuning.json` (ответ владельца (в)). Собранный контент кэшируется по ручкам, потому что выборка —
 * это десятки забегов на одном профиле подряд.
 */

import biomesJson from '@antigen/content/data/biomes.json';
import genesJson from '@antigen/content/data/genes.json';
import towersJson from '@antigen/content/data/towers.json';
import type { BiomeJson, ContentIndex, DifficultyId, GeneJson, TowerJson, TuningJson } from '@antigen/core';
import { loadContent } from '@antigen/core';

import type { BotRunResult } from './runner';
import { denseBot, runBotRun } from './runner';

/** Задание: один забег. */
export interface LabJob {
  id: number;
  /** Ключ ручек — их JSON: по нему Worker узнаёт уже собранный контент. */
  tuningKey: string;
  tuning: TuningJson;
  difficulty: DifficultyId;
  biome: string;
  seed: number;
  waves: number;
}

export type ToLab = { type: 'run'; job: LabJob };

export type FromLab =
  | { type: 'done'; id: number; result: BotRunResult; ms: number; contentHash: string }
  | { type: 'error'; id: number; message: string };

/** Сколько собранных контентов держать: профилей в одной пачке обычно единицы. */
const CACHE_LIMIT = 8;
const cache = new Map<string, ContentIndex>();

function contentFor(job: LabJob): ContentIndex {
  const cached = cache.get(job.tuningKey);
  if (cached !== undefined) return cached;
  const content = loadContent({
    biomes: biomesJson as unknown as Record<string, BiomeJson>,
    towers: towersJson as unknown as Record<string, TowerJson>,
    genes: genesJson as unknown as Record<string, GeneJson>,
    tuning: job.tuning,
  });
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(job.tuningKey, content);
  return content;
}

self.onmessage = (event: MessageEvent<ToLab>): void => {
  const { job } = event.data;
  try {
    const content = contentFor(job);
    const started = performance.now();
    const result = runBotRun(content, {
      seed: job.seed,
      difficulty: job.difficulty,
      biome: job.biome,
      waves: job.waves,
      builder: denseBot(),
    });
    const reply: FromLab = {
      type: 'done',
      id: job.id,
      result,
      ms: performance.now() - started,
      contentHash: content.contentHash,
    };
    self.postMessage(reply);
  } catch (failure) {
    const reply: FromLab = {
      type: 'error',
      id: job.id,
      message: failure instanceof Error ? failure.message : String(failure),
    };
    self.postMessage(reply);
  }
};
