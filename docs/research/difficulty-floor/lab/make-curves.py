#!/usr/bin/env python3
"""Кривые утечки по волнам для всех серий: out/*.json → JSON {тег: {сложность: {n, median[15], w15: [по забегам], defeatWave: [..]}}}. Запуск: python3 make-curves.py > curves.json"""
import glob, json, os, statistics as st, sys
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out')
res = {}
for f in sorted(glob.glob(os.path.join(OUT, '*-*.json'))):
    base = os.path.basename(f)[:-5]
    if base.startswith('_'):
        continue
    tag, diff = base.rsplit('-', 1)
    if diff not in ('carrier', 'outbreak', 'pandemic'):
        continue
    runs = json.load(open(f))['runs']
    nw = len(runs[0]['waves'])
    res.setdefault(tag, {})[diff] = {
        'n': len(runs),
        'medianLeakByWave': [st.median(r['waves'][w]['leak'] for r in runs) for w in range(nw)],
        'leak15ByRun': [r['waves'][nw - 1]['leak'] for r in runs],
        'defeatWaveByRun': [r['defeatWave'] for r in runs],
    }
json.dump(res, sys.stdout, ensure_ascii=False, separators=(',', ':'))
