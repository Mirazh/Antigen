#!/usr/bin/env python3
"""Подбор амплитуды по сетке: для каждой сложности собирает выборки 15-й волны по точкам (амплитуда) из разных сидов,
считает пул-медиану с 95 %-м интервалом, монотонную (изотоническую) и линейную аппроксимации и амплитуду пересечения с целью.
Запуск: python3 fit-rows.py"""
import json, math, os, random, statistics as st, sys
from ana import load

T = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}

# (сложность, амплитуда) → список (тег, сложность): конфигурации идентичны (темп 100, бот «трата всего + наблюдаемый», строки ладдера 1/2/3, 3/4/5, 850/1000/1100)
POINTS = {
    'carrier': {
        250: [('KC_amp250', 'carrier')], 270: [('KC_amp270', 'carrier'), ('FIN', 'carrier'), ('CAL_c270', 'carrier')],
        280: [('KC_amp280', 'carrier')], 285: [('CAL_c285', 'carrier')], 290: [('CAL_c290', 'carrier')], 300: [('KC_amp300', 'carrier'), ('CAL_c300', 'carrier')],
        315: [('CAL_c315', 'carrier')],
    },
    'outbreak': {
        250: [('SI_K4_allObs', 'outbreak')], 275: [('KO_amp275', 'outbreak'), ('FIN', 'outbreak'), ('CAL_o275', 'outbreak')],
        280: [('CAL_o280', 'outbreak')], 285: [('CAL_o285', 'outbreak')], 290: [('CAL_o290', 'outbreak')], 300: [('KO_amp300', 'outbreak')], 305: [('CAL_o305', 'outbreak')], 320: [('CAL_o320', 'outbreak')],
    },
    'pandemic': {
        250: [('KP_mult1100_amp250', 'pandemic')], 270: [('CAL_p270', 'pandemic')], 285: [('CAL_p285', 'pandemic')], 295: [('CAL_p295', 'pandemic')],
        300: [('KP_mult1100_amp300', 'pandemic'), ('FIN', 'pandemic'), ('CAL_p300', 'pandemic')], 315: [('CAL_p315', 'pandemic')],
    },
}


from fitlib import ci, pav, cross, wls


rows = {}
for d, pts in POINTS.items():
    xs, ys, ns, lo, hi = [], [], [], [], []
    print(f"\n== {d}: цель {T[d]} ==")
    for amp in sorted(pts):
        vals = []
        for tag, diff in pts[amp]:
            try:
                runs = load(tag, diff)
            except Exception:
                continue
            vals += [r['waves'][14]['leak'] for r in runs]
        if not vals:
            continue
        m = st.median(vals); l, h = ci(vals)
        xs.append(amp); ys.append(m); ns.append(len(vals)); lo.append(l); hi.append(h)
        print(f"  амплитуда {amp:4d}: n={len(vals):4d}  медиана {m:6.1f}  [{l:4.0f}; {h:4.0f}]  среднее {st.mean(vals):6.1f}")
    iso = pav(xs, ys, ns)
    a, b = wls(xs, ys, ns)
    xc_iso = cross(xs, iso, T[d]); xc_lin = (T[d] - a) / b if b else None
    print(f"  изотоническая: {[round(v) for v in iso]} → пересечение цели при амплитуде {xc_iso and round(xc_iso, 1)}")
    print(f"  линейная (взвешенная): наклон {b:.2f} ‰ на единицу, пересечение {xc_lin and round(xc_lin, 1)}")
    rows[d] = dict(x=xs, y=ys, n=ns, iso=iso, slope=b, cross_iso=xc_iso, cross_lin=xc_lin)
json.dump(rows, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fit-rows.json'), 'w'), ensure_ascii=False, indent=1)
