import { readFileSync } from 'node:fs';
import { ceiling, deviationSumPermille } from '@antigen/core';
import { contentWith } from './lib';
const c = contentWith();
const tr = JSON.parse(readFileSync('docs/research/difficulty-floor/lab/traces/base-outbreak-0.json', 'utf8'));
for (const w of [4, 8, 12, 15]) {
  const spec = tr.specs[String(w)];
  const sums: number[] = spec.groups.map((g: { genome: Record<string, number> }) => {
    const gen = Int32Array.from({ length: 22 }, (_, i) => g.genome[String(i)] ?? 0);
    return deviationSumPermille(c, gen);
  });
  console.log(`волна ${w}: сумма нормированных отклонений групп, ‰: max ${Math.max(...sums)}, медиана ${[...sums].sort((a, b) => a - b)[sums.length >> 1]}; потолок ceiling(tuning, ${w - 1}) = ${ceiling(c.tuning, w - 1)}`);
}
