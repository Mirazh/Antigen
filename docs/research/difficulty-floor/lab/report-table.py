#!/usr/bin/env python3
"""Сводная таблица всех серий: out/*.json → CSV и Markdown. Запуск: python3 report-table.py [tag-префиксы…]"""
import glob, json, math, os, statistics as st, sys, csv
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'out')
def med(v): return st.median(v) if v else float('nan')
def q(v,p):
    s=sorted(v); x=(len(s)-1)*p; l=math.floor(x); h=math.ceil(x); return s[l]+(s[h]-s[l])*(x-l)
def medci(v,z=1.96):
    n=len(v); s=sorted(v); lo=max(1,math.floor((n-z*math.sqrt(n))/2)); hi=min(n,math.ceil(1+(n+z*math.sqrt(n))/2)); return s[lo-1],s[hi-1]
import re
HERE=os.path.dirname(os.path.abspath(__file__))
SKIP={'m3.json','m13.json','m19.json'}
def matrices():
    out={}
    for d in (os.path.join(HERE,'..','matrices'),HERE):
        for f in sorted(glob.glob(os.path.join(d,'*.json'))):
            b=os.path.basename(f)
            if b in SKIP or b in ('valT.json','valB.json') or not (re.match(r'^(m\d+[a-z]*|final|val[A-Za-z]*|mTB_grid|mB_grid2)\.json$',b)): continue
            try: m=json.load(open(f))
            except Exception: continue
            if isinstance(m,list):
                for c in m:
                    if isinstance(c,dict) and 'tag' in c: out.setdefault(c['tag'],b)
    return out
MATRIX=matrices()
rows=[]
pref=sys.argv[1:]
for f in sorted(glob.glob(os.path.join(OUT,'*-*.json'))):
    base=os.path.basename(f)[:-5]
    if base.startswith('_'): continue
    tag,diff=base.rsplit('-',1)
    if diff not in ('carrier','outbreak','pandemic'): continue
    if pref and not any(tag.startswith(p) for p in pref): continue
    j=json.load(open(f)); runs=j['runs']; n=len(runs)
    L=lambda w:[r['waves'][w-1]['leak'] for r in runs]
    l15,l12,l1=L(15),L(12),L(1)
    lo,hi=medci(l15)
    dead=[r['defeatWave'] for r in runs if r['defeatWave']>=0]
    H=[w['H'] for r in runs for w in r['waves'] if w['H'] is not None]
    rows.append(dict(tag=tag,difficulty=diff,n=n,tree=('b65a6d4 + RULE_ORDER_MUTATION=[2,3,7,8]' if tag.startswith('R8_') else 'b65a6d4'),matrix=MATRIX.get(tag,''),contentHash=j['contentHash'],master=j['cfg'].get('masterSeed'),mode=j['cfg'].get('mode','normal'),
        overlay=json.dumps(j['cfg'].get('overlay',{}),ensure_ascii=False,separators=(',',':')),bot=json.dumps(j['cfg'].get('bot',{}),ensure_ascii=False,separators=(',',':')),
        w1=med(l1),w12=med(l12),w15=med(l15),q1=q(l15,.25),q3=q(l15,.75),ci_lo=lo,ci_hi=hi,defeated=len(dead),first_defeat=(min(dead) if dead else ''),
        pipelineErrors=sum(r['pipelineErrors'] for r in runs),fallbackWaves=sum(r['fallbackWaves'] for r in runs),anomalies=sum(r['anomalies'] for r in runs),
        H_med=med(H) if H else '',towers15=med([sum(r['waves'][14]['towers'].values()) for r in runs]),atp15=med([r['waves'][14]['atpStart'] for r in runs]),
        creatures15=med([r['waves'][14]['creatures'] for r in runs]),
        leak15_mean=round(st.mean(l15),1),
        towerMix15=';'.join(f"{k.split(':')[-1]}={sum(r['waves'][14]['towers'].get(k,0) for r in runs)/n:.1f}" for k in sorted({k for r in runs for k in r['waves'][14]['towers']}))))
w=csv.DictWriter(sys.stdout,fieldnames=list(rows[0].keys())); w.writeheader(); [w.writerow(r) for r in rows]
