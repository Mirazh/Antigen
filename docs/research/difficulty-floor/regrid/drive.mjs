#!/usr/bin/env node
/**
 * Драйвер перемера: матрица [{tag, difficulty, overlay, masterSeed, runs, waves}] → срезы по 10 забегов → пул процессов
 * → regrid/out/res/<tag>.json = {cfg, contentHash, runs[...]}.
 * Использование: node docs/research/difficulty-floor/regrid/drive.mjs matrix.json [--procs 7] [--force]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const args = process.argv.slice(2);
const flag = (name, def) => {
  const i = args.indexOf('--' + name);
  return i < 0 ? def : args[i + 1];
};
const procs = Number(flag('procs', Math.max(1, cpus().length - 1)));
const sliceSize = Number(flag('slice', 10));
const matrix = JSON.parse(readFileSync(args[0], 'utf8'));
const tmp = join(here, 'out', 'tmp');
const resDir = join(here, 'out', 'res');
mkdirSync(tmp, { recursive: true });
mkdirSync(resDir, { recursive: true });

const tasks = [];
for (const cfg of matrix) {
  const cfgFile = join(tmp, `${cfg.tag}.cfg.json`);
  writeFileSync(cfgFile, JSON.stringify(cfg));
  if (!args.includes('--force') && existsSync(join(resDir, `${cfg.tag}.json`))) continue;
  for (let s = 0; s < cfg.runs; s += sliceSize) {
    tasks.push({ cfg, cfgFile, s, e: Math.min(cfg.runs, s + sliceSize), out: join(tmp, `${cfg.tag}.${s}.json`) });
  }
}
console.error(`задач: ${tasks.length}, процессов: ${procs}`);
let next = 0, running = 0, done = 0, failed = 0;
const t0 = Date.now();
function launch() {
  while (running < procs && next < tasks.length) {
    const t = tasks[next++];
    running++;
    const p = spawn(join(root, 'node_modules/.bin/tsx'), ['docs/research/difficulty-floor/regrid/cell.ts', t.cfgFile, t.cfg.difficulty, String(t.s), String(t.e), t.out], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => {
      running--; done++;
      if (code !== 0) { failed++; console.error(`СБОЙ ${t.cfg.tag} ${t.s}: ${err.slice(0, 600)}`); }
      if (done % 10 === 0 || done === tasks.length) console.error(`  ${done}/${tasks.length} · ${((Date.now() - t0) / 1000).toFixed(0)} с`);
      if (done === tasks.length) finish(); else launch();
    });
  }
}
function finish() {
  const byTag = new Map();
  for (const t of tasks) {
    if (!existsSync(t.out)) continue;
    const j = JSON.parse(readFileSync(t.out, 'utf8'));
    const e = byTag.get(t.cfg.tag) ?? { cfg: t.cfg, contentHash: j.contentHash, runs: [] };
    e.runs.push(...j.runs);
    byTag.set(t.cfg.tag, e);
  }
  for (const [tag, e] of byTag) {
    e.runs.sort((a, b) => a.i - b.i);
    if (e.runs.length !== e.cfg.runs) { console.error(`НЕПОЛНО ${tag}: ${e.runs.length} из ${e.cfg.runs}`); continue; }
    writeFileSync(join(resDir, `${tag}.json`), JSON.stringify(e));
  }
  console.error(`готово: ${failed} сбоев, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
}
if (tasks.length === 0) console.error('нечего считать'); else launch();
