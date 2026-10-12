#!/usr/bin/env node
/**
 * Драйвер серий: читает матрицу конфигураций (JSON-массив CellCfg), раскладывает на ячейки
 * (конфигурация × сложность × срез) и гонит пул процессов. Результат — out/<tag>-<diff>.json.
 * Использование: node docs/research/difficulty-floor/lab/drive.mjs matrix.json [--procs 7] [--diffs carrier,outbreak,pandemic]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const args = process.argv.slice(2);
const matrixPath = args[0];
const flag = (name, def) => { const i = args.indexOf('--' + name); return i < 0 ? def : args[i + 1]; };
const procs = Number(flag('procs', Math.max(1, cpus().length - 1)));
const diffs = flag('diffs', 'carrier,outbreak,pandemic').split(',');
const sliceSize = Number(flag('slice', 5));
const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
const outDir = join(here, 'out');
mkdirSync(outDir, { recursive: true });
const tmp = join(outDir, '_tmp');
mkdirSync(tmp, { recursive: true });

const tasks = [];
for (const cfg of matrix) {
  const cfgFile = join(tmp, `${cfg.tag}.cfg.json`);
  writeFileSync(cfgFile, JSON.stringify(cfg));
  for (const d of cfg.diffs ?? diffs) {
    if (!flag('force', false) && existsSync(join(outDir, `${cfg.tag}-${d}.json`))) continue;
    for (let s = 0; s < cfg.runs; s += sliceSize) {
      tasks.push({ cfg, cfgFile, d, s, e: Math.min(cfg.runs, s + sliceSize), out: join(tmp, `${cfg.tag}-${d}.${s}.json`) });
    }
  }
}
console.error(`задач: ${tasks.length}, процессов: ${procs}`);
let next = 0, running = 0, done = 0, failed = 0;
const t0 = Date.now();
function launch() {
  while (running < procs && next < tasks.length) {
    const t = tasks[next++];
    running++;
    const p = spawn(join(root, 'node_modules/.bin/tsx'), ['docs/research/difficulty-floor/lab/cell.ts', t.cfgFile, t.d, String(t.s), String(t.e), t.out], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (c) => (err += c));
    p.on('close', (code) => {
      running--; done++;
      if (code !== 0) { failed++; console.error(`СБОЙ ${t.cfg.tag} ${t.d} ${t.s}: ${err.slice(0, 400)}`); }
      if (done % 10 === 0 || done === tasks.length) console.error(`  ${done}/${tasks.length} · ${((Date.now() - t0) / 1000).toFixed(0)} с`);
      if (done === tasks.length) finish(); else launch();
    });
  }
}
function finish() {
  const byKey = new Map();
  for (const t of tasks) {
    if (!existsSync(t.out)) continue;
    const j = JSON.parse(readFileSync(t.out, 'utf8'));
    const key = `${t.cfg.tag}-${t.d}`;
    if (!byKey.has(key)) byKey.set(key, { tag: t.cfg.tag, difficulty: t.d, contentHash: j.contentHash, cfg: t.cfg, runs: [] });
    byKey.get(key).runs.push(...j.runs);
    unlinkSync(t.out);
  }
  for (const [key, v] of byKey) {
    v.runs.sort((a, b) => a.index - b.index);
    writeFileSync(join(outDir, `${key}.json`), JSON.stringify(v));
  }
  console.error(`готово: ${failed} сбоев, ${((Date.now() - t0) / 1000).toFixed(0)} с`);
}
if (tasks.length === 0) { console.error('нечего считать (все ячейки уже есть; --force пересчитать)'); } else launch();
