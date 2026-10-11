#!/usr/bin/env node
/** Сводка: node docs/research/difficulty-floor/lab/summ.mjs tag1 tag2 ... — медианы w12/w15, квартили, погибшие, башни, cr. */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const med = (v) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const q = (v, p) => { const s = [...v].sort((a, b) => a - b); const x = (s.length - 1) * p; const l = Math.floor(x), h = Math.ceil(x); return s[l] + (s[h] - s[l]) * (x - l); };
for (const tag of process.argv.slice(2)) {
  const parts = [];
  for (const d of ['carrier', 'outbreak', 'pandemic']) {
    const f = join(here, 'out', `${tag}-${d}.json`);
    if (!existsSync(f)) { parts.push(`${d}: —`); continue; }
    const j = JSON.parse(readFileSync(f, 'utf8'));
    const runs = j.runs;
    const L = (w) => runs.map((r) => r.waves[w - 1]?.leak).filter((x) => x !== undefined);
    const dead = runs.filter((r) => r.defeatWave >= 0).length;
    const m15 = L(15).length ? med(L(15)) : NaN;
    parts.push(`${d}: m15=${m15} (q1 ${q(L(15), 0.25)}, q3 ${q(L(15), 0.75)}) m12=${med(L(12))} m1=${med(L(1))} dead=${dead}/${runs.length} err=${runs.reduce((a, r) => a + r.pipelineErrors, 0)} fb=${runs.reduce((a, r) => a + r.fallbackWaves, 0)} an=${runs.reduce((a, r) => a + r.anomalies, 0)}`);
  }
  console.log(`[${tag}] ` + parts.join(' | '));
}
