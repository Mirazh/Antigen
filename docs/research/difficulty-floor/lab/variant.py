#!/usr/bin/env python3
"""Пересчёт строк для вариантов починки: T — только темп (потолок интервала 100, бот `dense` как есть), B — только бот v2 (темп 30).
Сетка амплитуд на сиде C, аппроксимация с пулом точек сида A, матрица проверки на сиде D.
Запуск: variant.py grid           → mTB_grid.json (оба варианта)
        variant.py fit T|B        → пул сидов, наклон и пересечение цели по каждой сложности
        variant.py val T|B a b c  → valT.json / valB.json (проверка на сиде D, 300 забегов)"""
import json, os, statistics as st, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ana import load
from fitlib import ci, pav, cross, wls

S_C, S_D = '0x5d1e7a93', '0x2f6b8d41'
TARGET = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}
V2 = {'spend': 'all', 'route': 'observed'}
VARIANT = {'T': dict(base={'evolution.spawnInterval.max': 100}, bot=None), 'B': dict(base={}, bot=V2)}
GRID = {
    'T': {'carrier': [100, 115, 130], 'outbreak': [115, 130, 145], 'pandemic': [160, 180, 200]},
    'B': {'carrier': [210, 235, 260], 'outbreak': [160, 185, 210, 220, 235], 'pandemic': [180, 205, 230, 250, 275, 300]},
}
# точки разведки на сиде A (те же конфигурации, 20…30 забегов)
POOL = {
    'T': {
        'carrier': {100: [('TB_amp100', 'carrier')], 125: [('TX_half', 'carrier')], 150: [('CB0_si100', 'carrier')]},
        'outbreak': {100: [('TB_amp100', 'outbreak')], 175: [('TX_half', 'outbreak')], 250: [('CB0_si100', 'outbreak')]},
        'pandemic': {100: [('TB_amp100', 'pandemic')], 250: [('TX_half', 'pandemic')], 350: [('CB0_si100', 'pandemic')]},
    },
    'B': {
        'carrier': {100: [('BB_amp100', 'carrier')], 150: [('BX_can', 'carrier')], 250: [('BX_up', 'carrier')]},
        'outbreak': {100: [('BB_amp100', 'outbreak')], 250: [('BX_can', 'outbreak'), ('K4_si30', 'outbreak')], 350: [('BX_up', 'outbreak')]},
        'pandemic': {100: [('BB_amp100', 'pandemic')], 350: [('BX_can', 'pandemic')], 450: [('BX_up', 'pandemic')]},
    },
}


def gtag(v, d, a):
    return f'G{v}_{d[0]}{a}'


def cfg(tag, v, d, amps, seed, runs):
    t = dict(VARIANT[v]['base'])
    for dd, a in amps.items():
        t[f'difficulty.{dd}.mutationAmplitudePermille'] = a
    c = {'tag': tag, 'masterSeed': seed, 'runs': runs, 'waves': 15, 'overlay': {'tuning': t}}
    if d:
        c['diffs'] = [d]
    if VARIANT[v]['bot']:
        c['bot'] = VARIANT[v]['bot']
    return c


def f1(x):
    return (f'{x:.1f}'.rstrip('0').rstrip('.') if x != int(x) else f'{int(x)}').replace('.', ',')


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'grid':
        m = []
        for v in ('T', 'B'):
            for d, amps in GRID[v].items():
                for a in amps:
                    m.append(cfg(gtag(v, d, a), v, d, {d: a}, S_C, 100))
        json.dump(m, open('mTB_grid.json', 'w'), ensure_ascii=False, indent=1)
        print(len(m), 'конфигураций')
    elif cmd == 'grid2':
        m = []
        for d, amps in (('outbreak', [220, 235]), ('pandemic', [180, 205, 230])):
            for a in amps:
                m.append(cfg(gtag('B', d, a), 'B', d, {d: a}, S_C, 100))
        json.dump(m, open('mB_grid2.json', 'w'), ensure_ascii=False, indent=1)
        print(len(m), 'конфигураций')
    elif cmd == 'fit':
        v = sys.argv[2]
        res = {}
        for d in ('carrier', 'outbreak', 'pandemic'):
            pts = {a: list(l) for a, l in POOL[v][d].items()}
            for a in GRID[v][d]:
                pts.setdefault(a, []).append((gtag(v, d, a), d))
            xs, ys, ns = [], [], []
            print(f'\n== {v}, {d}: цель {TARGET[d]} ==')
            for a in sorted(pts):
                vals = []
                for tag, diff in pts[a]:
                    try:
                        vals += [r['waves'][14]['leak'] for r in load(tag, diff)]
                    except Exception:
                        pass
                if not vals:
                    continue
                m = st.median(vals); lo, hi = ci(vals)
                xs.append(a); ys.append(m); ns.append(len(vals))
                print(f'  амплитуда {a:4d}: n={len(vals):4d}  медиана {m:6.1f}  [{lo:4.0f}; {hi:4.0f}]  среднее {st.mean(vals):6.1f}')
            iso = pav(xs, ys, ns)
            a_, b_ = wls(xs, ys, ns)
            print(f'  изотоническая: {[round(x) for x in iso]} → пересечение {cross(xs, iso, TARGET[d])}')
            print(f'  линейная: наклон {b_:.2f}, пересечение {(TARGET[d] - a_) / b_:.1f}')
            res[d] = dict(x=xs, y=ys, n=ns, iso=iso, slope=b_, cross_iso=cross(xs, iso, TARGET[d]), cross_lin=(TARGET[d] - a_) / b_)
        json.dump(res, open(f'fit-{v}.json', 'w'), ensure_ascii=False, indent=1)
    elif cmd == 'val':
        v = sys.argv[2]
        a = [int(x) for x in sys.argv[3:6]]
        amps = dict(zip(('carrier', 'outbreak', 'pandemic'), a))
        c = cfg(f'VAL{v}', v, None, amps, S_D, 300)
        for kv in sys.argv[6:]:  # дополнительные накладки вида путь=значение, например difficulty.carrier.biomassMultPermille=750
            k, val = kv.split('=')
            c['overlay']['tuning'][k] = int(val)
        json.dump([c], open(f'val{v}.json', 'w'), ensure_ascii=False, indent=1)
        print(json.dumps(c, ensure_ascii=False))
