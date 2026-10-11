#!/usr/bin/env python3
"""fit.py DIFF NAME tag:x [tag:x ...] — медиана 15-й волны по точкам одной ручки, изотоническая и линейная аппроксимации, пересечение цели.
Использует fitlib стенда (read-only)."""
import json, os, sys, statistics as st
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "lab"))
from fitlib import ci, pav, cross, wls  # noqa: E402

TARGET = {"carrier": 100, "outbreak": 250, "pandemic": 450}
diff, name = sys.argv[1], sys.argv[2]
pts = []
for a in sys.argv[3:]:
    tag, x = a.split(":")
    d = json.load(open(os.path.join(HERE, "out", "res", tag + ".json")))
    w15 = [r["leak"][14] for r in d["runs"]]
    dead = sum(1 for r in d["runs"] if r["defeat"] >= 0)
    pts.append((float(x), tag, w15, dead, len(w15)))
pts.sort()
xs, ys, ns = [], [], []
print(f"== {diff}: цель {TARGET[diff]}, ручка {name} ==")
for x, tag, w15, dead, n in pts:
    m = st.median(w15); lo, hi = ci(w15)
    xs.append(x); ys.append(m); ns.append(n)
    print(f"  {name}={x:g}  [{tag}]  n={n}  медиана {m:6.1f} [{lo:g}; {hi:g}]  среднее {st.mean(w15):6.1f}  погибло {dead} ({100*dead/n:.0f} %)")
iso = pav(xs, ys, ns)
a, b = wls(xs, ys, ns)
t = TARGET[diff]
print(f"  изотоническая: {[round(v, 1) for v in iso]}; пересечение цели {cross(xs, iso, t)}")
print(f"  линейная: наклон {b:.3f} ‰ на единицу; цель {t} при {name} = {(t - a) / b:.1f}; 400/500-границы ({t-50}/{t+50}): {(t - 50 - a) / b:.1f} … {(t + 50 - a) / b:.1f}")
