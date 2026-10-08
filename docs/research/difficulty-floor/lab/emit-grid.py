#!/usr/bin/env python3
"""Таблица сетки амплитуд раунда 2 (Markdown): emit-grid.py → по строке на точку (сложность, амплитуда):
выборки, медиана 15-й волны с 95 %-м интервалом, медиана 12-й, среднее, погибшие, и пул-значения по всем сидам из fit-rows.json."""
import json, math, os, statistics as st
from ana import load


def ci(v, z=1.96):
    n = len(v); s = sorted(v)
    lo = max(1, math.floor((n - z * math.sqrt(n)) / 2)); hi = min(n, math.ceil(1 + (n + z * math.sqrt(n)) / 2))
    return s[lo - 1], s[hi - 1]


def f(x):
    return (f"{x:.1f}".rstrip('0').rstrip('.') if x != int(x) else f"{int(x)}").replace('.', ',')


GRID = {
    'carrier': [(270, 'CAL_c270'), (285, 'CAL_c285'), (290, 'CAL_c290'), (300, 'CAL_c300'), (315, 'CAL_c315')],
    'outbreak': [(275, 'CAL_o275'), (280, 'CAL_o280'), (285, 'CAL_o285'), (290, 'CAL_o290'), (305, 'CAL_o305'), (320, 'CAL_o320')],
    'pandemic': [(270, 'CAL_p270'), (285, 'CAL_p285'), (295, 'CAL_p295'), (300, 'CAL_p300'), (315, 'CAL_p315')],
}
TARGET = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}
print('| Сложность (цель) | Амплитуда | Тег | Забегов | Медиана 15-й волны [95 %] | Среднее 15-й | Медиана 12-й | Погибло |')
print('|---|---|---|---|---|---|---|---|')
for d, pts in GRID.items():
    for amp, tag in pts:
        try:
            runs = load(tag, d)
        except Exception:
            continue
        v = [r['waves'][14]['leak'] for r in runs]
        w12 = st.median(r['waves'][11]['leak'] for r in runs)
        lo, hi = ci(v)
        dead = sum(1 for r in runs if r['defeatWave'] >= 0)
        print(f"| `{d}` ({TARGET[d]}) | {amp} | `{tag}` | {len(v)} | {f(st.median(v))} [{f(lo)}; {f(hi)}] | {f(st.mean(v))} | {f(w12)} | {dead} |")
