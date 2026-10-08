#!/usr/bin/env python3
import json, sys, random, statistics as st
import os
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'out')+'/'
DIFFS=['carrier','outbreak','pandemic']
GN=['speed','hp','rk','ro','re','group','path','choke']
def load(tag,d): return json.load(open(f'{OUT}{tag}-{d}.json'))['runs']
def med(v): return st.median(v) if v else float('nan')
def curve(runs,key='leak'): return [med([r['waves'][w][key] for r in runs]) for w in range(len(runs[0]['waves']))]
def align(a,b):
    ia={r['index']:r for r in a}; ib={r['index']:r for r in b}
    common=sorted(set(ia)&set(ib)); return [ia[i] for i in common],[ib[i] for i in common]
def paired(a,b,w=14,B=2000,seed=1):
    a,b=align(a,b)
    rnd=random.Random(seed); xa=[r['waves'][w]['leak'] for r in a]; xb=[r['waves'][w]['leak'] for r in b]
    n=len(xa); ds=[]
    for _ in range(B):
        idx=[rnd.randrange(n) for _ in range(n)]
        ds.append(med([xa[i] for i in idx])-med([xb[i] for i in idx]))
    ds.sort(); return med(xa)-med(xb), ds[int(.025*B)], ds[int(.975*B)]
if __name__=='__main__':
    cmd=sys.argv[1]
    if cmd=='curve':
        for tag in sys.argv[2:]:
            for d in DIFFS:
                try: runs=load(tag,d)
                except Exception: continue
                print(f'{tag:24s}{d:9s}', [round(x) for x in curve(runs)])
    if cmd=='genome':
        for tag in sys.argv[2:]:
            for d in DIFFS:
                try: runs=load(tag,d)
                except Exception: continue
                row=[]
                for gi,gn in enumerate(GN):
                    if gn in ('speed','hp','group','path'):
                        row.append(f"{gn}:{round(st.mean([r['waves'][14]['meanGenome'][gi] for r in runs]))}")
                print(f'{tag:24s}{d:9s}', 'w15 mean', ' '.join(row), 'creatures', round(st.mean([r['waves'][14]['creatures'] for r in runs])), 'cost', round(st.mean([r['waves'][14]['meanCost'] for r in runs]),1))
    if cmd=='paired':
        ta,tb=sys.argv[2],sys.argv[3]
        w=int(sys.argv[4])-1 if len(sys.argv)>4 else 14
        for d in DIFFS:
            a,b=load(ta,d),load(tb,d); df,lo,hi=paired(a,b,w)
            print(f'{ta} − {tb} {d:9s} w{w+1}: Δмедиан {df:7.1f}  95% [{lo:7.1f}; {hi:7.1f}]')

    if cmd=='table':
        # table <d> <ref> tag1 tag2 ... : кривая и парная разность к ref
        d=sys.argv[2]; ref=sys.argv[3]
        refruns=load(ref,d)
        print(f"{'конфигурация':26s} n   w1   w4   w8  w12  w15 | Δw12 к {ref}        | Δw15 к {ref}         | погиб  бащни15 сущ15 АТФ15 err")
        for tag in [ref]+sys.argv[4:]:
            try: runs=load(tag,d)
            except Exception: print(tag,'—'); continue
            ra,_=align(runs,refruns)
            c=lambda w: med([r['waves'][w-1]['leak'] for r in runs])
            if tag!=ref:
                d12=paired(runs,refruns,11); d15=paired(runs,refruns,14)
                s12=f"{d12[0]:+6.0f} [{d12[1]:+5.0f};{d12[2]:+5.0f}]"; s15=f"{d15[0]:+6.0f} [{d15[1]:+5.0f};{d15[2]:+5.0f}]"
            else: s12=s15=' '*20
            dead=sum(1 for r in runs if r['defeatWave']>=0)
            tw=med([sum(r['waves'][14]['towers'].values()) for r in runs]); cr=med([r['waves'][14]['creatures'] for r in runs]); atp=med([r['waves'][14]['atpStart'] for r in runs])
            err=sum(r['pipelineErrors'] for r in runs)
            print(f"{tag:26s}{len(runs):3d} {c(1):4.0f} {c(4):4.0f} {c(8):4.0f} {c(12):4.0f} {c(15):4.0f} | {s12} | {s15} | {dead:3d}  {tw:5.0f} {cr:5.0f} {atp:5.0f} {err:3d}")
