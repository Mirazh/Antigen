#!/usr/bin/env python3
"""Три критерия раздельно: цель w15 ±50, якорь w12, коридор D331. Использование: criteria.py тег [тег…] (тег = имя серии; для кандидата тег-с-сидом: tag@file)"""
import sys, statistics as st
from ana import load
T={'carrier':100,'outbreak':250,'pandemic':450}; A={'carrier':150,'outbreak':300,'pandemic':500}
def row(tag,d):
    try: runs=load(tag,d)
    except Exception: return None
    L=lambda w: st.median(r['waves'][w-1]['leak'] for r in runs)
    w15,w12=L(15),L(12)
    med=[L(w) for w in range(1,16)]
    above=sum(1 for w,m in enumerate(med) if m>T[d]*w/14+50); below=sum(1 for w,m in enumerate(med) if m<T[d]*w/14-50)
    dead=sum(1 for r in runs if r['defeatWave']>=0)
    ok15='✓' if abs(w15-T[d])<=50 else '✗'; ok12='✓' if w12<=A[d] else '✗'
    return f"{w15:6.1f} {ok15} | {w12:6.1f} {ok12} | выше {above:2d} / ниже {below:2d} | погиб {dead}/{len(runs)}"
if __name__=='__main__':
    print("тег | сложность | w15 (цель ±50) | w12 (якорь) | коридор (волн вне) | погибло")
    for tag in sys.argv[1:]:
        for d in ('carrier','outbreak','pandemic'):
            r=row(tag,d)
            if r: print(f"{tag:26s} {d:9s} | {r}")
