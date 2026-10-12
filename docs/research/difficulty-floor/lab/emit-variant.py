#!/usr/bin/env python3
"""Таблица сетки амплитуд вариантов T / B (Markdown): emit-variant.py T|B"""
import math, statistics as st, sys
from ana import load
from fitlib import ci
from variant import GRID, TARGET, gtag
def f(x): return (f"{x:.1f}".rstrip('0').rstrip('.') if x != int(x) else f"{int(x)}").replace('.', ',')
v = sys.argv[1]
print('| Сложность (цель) | Амплитуда | Тег | Забегов | Медиана 15-й волны [95 %] | Среднее 15-й | Медиана 12-й | Погибло |')
print('|---|---|---|---|---|---|---|---|')
for d, amps in GRID[v].items():
    for a in amps:
        tag = gtag(v, d, a)
        try: runs = load(tag, d)
        except Exception: continue
        x = [r['waves'][14]['leak'] for r in runs]
        lo, hi = ci(x)
        dead = sum(1 for r in runs if r['defeatWave'] >= 0)
        print(f"| `{d}` ({TARGET[d]}) | {a} | `{tag}` | {len(x)} | {f(st.median(x))} [{f(lo)}; {f(hi)}] | {f(st.mean(x))} | {f(st.median(r['waves'][11]['leak'] for r in runs))} | {dead} |")
