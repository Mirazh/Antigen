#!/usr/bin/env python3
"""Куда шлёт враг свою биомассу и откуда течёт: вход vs прикрытие входа башнями (по клеткам пути дикого типа)."""
import json, sys, statistics as st
from ana import load
W=24
# маршруты дикого типа (ряды сосудов + столбец x=20)
N=[(x,2) for x in range(0,21)]+[(20,y) for y in range(3,8)]
S=[(x,13) for x in range(0,21)]+[(20,y) for y in range(12,7,-1)]
RAD={'tower:macrophage':2.5,'tower:neutrophil':1.75,'tower:complement':4.0,'tower:mast_cell':2.0}
def cov(towers,route):
    n=0
    for (x,y) in route:
        for (t,tx,ty) in towers:
            if t=='tower:mast_cell': continue
            if (x-tx)**2+(y-ty)**2<=RAD[t]**2: n+=1
    return n
def run(tag,diff='outbreak'):
    rs=load(tag,diff)
    rows=[]
    for r in rs:
        towers=[]
        for w in r['waves']:
            if 'builtCells' not in w: return None
            for t,c in zip(w['built'],w['builtCells']): towers.append((t,c%W,c//W))
            cn,cs=cov(towers,N),cov(towers,S)
            sp=w['spawnedByEntrance']; lk=w['leakedByEntrance']
            rows.append((w['w'],cn,cs,sp[0],sp[1],lk[0],lk[1]))
    return rows
for tag in sys.argv[1:]:
    rows=run(tag)
    if rows is None: print(tag,'нет полей по входам (старый формат)'); continue
    print(f"== {tag} (outbreak): по волнам медианы по забегам: покрытие N / S (клеток пути × башен), доля биомассы, посланной на S, доля утечки через S")
    for w in (1,2,4,6,8,10,12,15):
        sel=[x for x in rows if x[0]==w]
        cn=st.median(x[1] for x in sel); cs=st.median(x[2] for x in sel)
        spS=st.median((x[4]/(x[3]+x[4]) if x[3]+x[4] else .5) for x in sel)
        lkS=st.median((x[6]/(x[5]+x[6]) if x[5]+x[6] else .5) for x in sel)
        lkTot=st.median((x[5]+x[6]) / (x[3]+x[4]) if x[3]+x[4] else 0 for x in sel)
        print(f"  w{w:2d}: покрытие N {cn:4.0f} / S {cs:4.0f} (S/(N+S) = {cs/(cn+cs) if cn+cs else 0:.2f}); на S послано {spS:.2f}; через S течёт {lkS:.2f} от утечки; утечка {1000*lkTot:.0f}")
