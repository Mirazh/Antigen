/**
 * Пул Worker'ов страницы «Лаборатория сложности»: забеги выборки идут параллельно, по одному на
 * Worker (`docs/research/difficulty-review.md`, 7.2).
 *
 * Забег неделим: остановка пачки снимает очередь и пересоздаёт Worker'ы, а не обрывает забег
 * посередине — недоигранный забег дал бы утечку, которой у игры не бывает.
 */

import type { BotRunResult } from './runner';
import type { FromLab, LabJob, ToLab } from './lab.worker';

/** Итог задания. */
export interface JobDone {
  result: BotRunResult;
  ms: number;
  contentHash: string;
}

interface Pending {
  job: LabJob;
  resolve: (done: JobDone) => void;
  reject: (error: Error) => void;
}

export class LabPool {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: Pending[] = [];
  private running = new Map<Worker, Pending>();

  constructor(private readonly size: number) {
    this.spawn();
  }

  /** Поставить забег в очередь; промись разрешится его итогом. */
  run(job: Omit<LabJob, 'id'>, id: number): Promise<JobDone> {
    return new Promise((resolve, reject) => {
      this.queue.push({ job: { ...job, id }, resolve, reject });
      this.pump();
    });
  }

  /** Снять очередь и прервать идущие забеги: их промиси отклоняются, Worker'ы пересоздаются. */
  cancel(): void {
    const stopped = new Error('пачка остановлена');
    for (const pending of this.queue) pending.reject(stopped);
    for (const pending of this.running.values()) pending.reject(stopped);
    this.queue = [];
    this.running.clear();
    for (const worker of this.workers) worker.terminate();
    this.spawn();
  }

  dispose(): void {
    this.cancel();
    for (const worker of this.workers) worker.terminate();
    this.workers = [];
    this.idle = [];
  }

  private spawn(): void {
    this.workers = [];
    this.idle = [];
    for (let i = 0; i < this.size; i++) {
      const worker = new Worker(new URL('./lab.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<FromLab>) => this.settle(worker, event.data);
      worker.onerror = (event: ErrorEvent) => {
        const pending = this.running.get(worker);
        this.running.delete(worker);
        pending?.reject(new Error(event.message || 'Worker упал'));
        this.idle.push(worker);
        this.pump();
      };
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  private settle(worker: Worker, message: FromLab): void {
    const pending = this.running.get(worker);
    this.running.delete(worker);
    this.idle.push(worker);
    if (pending !== undefined && pending.job.id === message.id) {
      if (message.type === 'done') {
        pending.resolve({ result: message.result, ms: message.ms, contentHash: message.contentHash });
      } else {
        pending.reject(new Error(message.message));
      }
    }
    this.pump();
  }

  private pump(): void {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const worker = this.idle.shift() as Worker;
      const pending = this.queue.shift() as Pending;
      this.running.set(worker, pending);
      const message: ToLab = { type: 'run', job: pending.job };
      worker.postMessage(message);
    }
  }
}
