#!/usr/bin/env python3
"""Концентрация утечки на одном входе: conc.py тег:описание … Для каждой сложности и забега суммируются волны 10–15; «слабый» вход — тот, через который утекло больше.
Выводит медианы по забегам с утечкой: доля утечки через слабый вход и доля выпущенной биомассы, посланной на него."""
import sys, statistics as st
from ana import load
def f(x): return f"{x:.2f}".replace('.', ',')
print('| Конфигурация | Забегов с утечкой в волнах 10–15 | Доля утечки через слабый вход | Доля биомассы, посланной на слабый вход |')
print('|---|---|---|---|')
for d in ('carrier', 'outbreak', 'pandemic'):
    for item in sys.argv[1:]:
        tag, desc = item.split(':', 1)
        try:
            runs = load(tag, d)
        except Exception:
            continue
        a, b = [], []
        for r in runs:
            L = [0, 0]; S = [0, 0]
            for w in r['waves'][9:15]:
                if 'leakedByEntrance' not in w:
                    break
                for i in (0, 1):
                    L[i] += w['leakedByEntrance'][i]; S[i] += w['spawnedByEntrance'][i]
            if sum(L) > 0 and sum(S) > 0:
                k = 0 if L[0] >= L[1] else 1
                a.append(L[k] / sum(L)); b.append(S[k] / sum(S))
        if a:
            print(f"| `{d}`: {desc} (`{tag}`) | {len(a)} из {len(runs)} | {f(st.median(a))} | {f(st.median(b))} |")
