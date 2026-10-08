#!/usr/bin/env python3
import json, sys, statistics as st
def rank(v):
    s=sorted(range(len(v)),key=lambda i:v[i]); r=[0]*len(v); i=0
    while i<len(s):
        j=i
        while j+1<len(s) and v[s[j+1]]==v[s[i]]: j+=1
        for k in range(i,j+1): r[s[k]]=(i+j)/2
        i=j+1
    return r
def spearman(a,b):
    if len(set(a))<2 or len(set(b))<2: return float('nan')
    ra,rb=rank(a),rank(b); ma,mb=st.mean(ra),st.mean(rb)
    num=sum((x-ma)*(y-mb) for x,y in zip(ra,rb)); den=(sum((x-ma)**2 for x in ra)*sum((y-mb)**2 for y in rb))**.5
    return num/den if den else float('nan')
GN=['speed','hp','rk','ro','re','group','path','choke']
for path in sys.argv[1:]:
    d=json.load(open(path)); print('==',path.split('/')[-1], d['difficulty'])
    for sc in d['scans']:
        g=sc['genomes']; val=[x['value'] for x in g]; rl=[x['realLeak'] for x in g]
        print(f"волна {sc['wave']+1} (поколение {sc['generation']}): башен {sc['towers']}, B_eval {sc['bEval']}, B_real {sc['bReal']}; реальная утечка 64 геномов: медиана {st.median(rl)}, min {min(rl)}, max {max(rl)}")
        print('  Spearman(value, realLeak) =', round(spearman(val,rl),2), '| по компонентам:',
              {k: round(spearman([x[k] for x in g],rl),2) for k in ['core','prog','life','abs']})
        print('  значения компонент (медианы): core', st.median([x['core'] for x in g]), 'prog', st.median([x['prog'] for x in g]), 'life', st.median([x['life'] for x in g]), 'abs', st.median([x['abs'] for x in g]), 'penalty>0:', sum(1 for x in g if x['penalty']>0), '/64; value median', st.median(val))
        print('  Spearman(value, ген):', {GN[i]: round(spearman(val,[x['genome'][i] for x in g]),2) for i in range(8)})
        print('  Spearman(realLeak, ген):', {GN[i]: round(spearman(rl,[x['genome'][i] for x in g]),2) for i in range(8)})
        # топ-16 по value vs топ-16 по realLeak
        top=set(sorted(range(64),key=lambda i:(-val[i],i))[:16]); topr=set(sorted(range(64),key=lambda i:(-rl[i],i))[:16])
        print('  пересечение элиты по value и 16 самых опасных по realLeak:', len(top&topr),'/16; средняя realLeak элиты', round(st.mean(rl[i] for i in top)), 'против среднего по популяции', round(st.mean(rl)))
