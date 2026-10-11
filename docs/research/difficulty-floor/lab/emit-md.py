#!/usr/bin/env python3
"""Строки Markdown для таблицы экспериментов: emit-md.py диф тег:описание … (диф: all или имя сложности)."""
import sys, math, statistics as st
from ana import load
def med(v): return st.median(v)
def ci(v,z=1.96):
    n=len(v); s=sorted(v); lo=max(1,math.floor((n-z*math.sqrt(n))/2)); hi=min(n,math.ceil(1+(n+z*math.sqrt(n))/2)); return s[lo-1],s[hi-1]
def f(x): return f"{x:.1f}".rstrip('0').rstrip('.').replace('.',',') if x!=int(x) else f"{int(x)}"
diffs=['carrier','outbreak','pandemic'] if sys.argv[1]=='all' else [sys.argv[1]]
for item in sys.argv[2:]:
    tag,desc=item.split(':',1)
    cells=[]
    n=None; hashv=None
    for d in diffs:
        try: runs=load(tag,d)
        except Exception: cells.append('—'); continue
        n=len(runs); L15=[r['waves'][14]['leak'] for r in runs]; L12=[r['waves'][11]['leak'] for r in runs]
        lo,hi=ci(L15); dead=sum(1 for r in runs if r['defeatWave']>=0)
        err=sum(r['pipelineErrors'] for r in runs)
        cells.append(f"{f(med(L15))} [{f(lo)}; {f(hi)}] / {f(med(L12))}" + (f" · погиб {dead}" if dead else "") + (f" · ошибок {err}" if err else ""))
    print(f"| `{tag}` | {desc} | {n} | " + " | ".join(cells) + " |")
