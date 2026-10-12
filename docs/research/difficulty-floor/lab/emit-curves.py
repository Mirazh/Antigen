#!/usr/bin/env python3
"""Кривые утечки по волнам (медианы), Markdown: emit-curves.py <сложность> тег:описание … ; волны 1, 2, 3, 5, 8, 10, 12, 15 и центр коридора D331."""
import sys, statistics as st
from ana import load
T = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}
d = sys.argv[1]
W = [1, 2, 3, 5, 8, 10, 12, 15]
def f(x):
    return (f"{x:.1f}".rstrip('0').rstrip('.') if x != int(x) else f"{int(x)}").replace('.', ',')
print(f"| Конфигурация | Забегов | " + " | ".join(f"w{w}" for w in W) + " |")
print("|---|---|" + "---|" * len(W))
print(f"| центр коридора D331 | — | " + " | ".join(f(round(T[d] * (w - 1) / 14)) for w in W) + " |")
for item in sys.argv[2:]:
    tag, desc = item.split(':', 1)
    try:
        runs = load(tag, d)
    except Exception:
        continue
    print(f"| {desc} (`{tag}`) | {len(runs)} | " + " | ".join(f(st.median(r['waves'][w - 1]['leak'] for r in runs)) for w in W) + " |")
