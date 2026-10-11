#!/usr/bin/env python3
"""Строки Markdown таблицы трёх критериев: emit-crit.py тег:описание … Ячейка: «w15 ✓/✗ · w12 ✓/✗ · волн выше/ниже коридора · погибло»."""
import sys, statistics as st
from ana import load
T = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}
A = {'carrier': 150, 'outbreak': 300, 'pandemic': 500}
def f(x):
    return (f"{x:.1f}".rstrip('0').rstrip('.') if x != int(x) else f"{int(x)}").replace('.', ',')
for item in sys.argv[1:]:
    tag, desc = item.split(':', 1)
    cells = []
    n = None
    for d in ('carrier', 'outbreak', 'pandemic'):
        try:
            runs = load(tag, d)
        except Exception:
            cells.append('—'); continue
        n = len(runs)
        L = lambda w: st.median(r['waves'][w - 1]['leak'] for r in runs)
        w15, w12 = L(15), L(12)
        med = [L(w) for w in range(1, 16)]
        above = sum(1 for w, m in enumerate(med) if m > T[d] * w / 14 + 50)
        below = sum(1 for w, m in enumerate(med) if m < T[d] * w / 14 - 50)
        dead = sum(1 for r in runs if r['defeatWave'] >= 0)
        c15 = '✓' if abs(w15 - T[d]) <= 50 else '✗'
        c12 = '✓' if w12 <= A[d] else '✗'
        cells.append(f"{f(w15)} {c15} · {f(w12)} {c12} · {above}↑ {below}↓" + (f" · погиб {dead}" if dead else ''))
    print(f"| `{tag}` | {desc} | {n} | " + " | ".join(cells) + " |")
