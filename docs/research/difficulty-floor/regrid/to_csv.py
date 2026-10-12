#!/usr/bin/env python3
"""to_csv.py OUT.csv — сводка всех ячеек перемера в один CSV (по одной строке на ячейку)."""
import csv, glob, json, math, os, statistics as st, sys
HERE = os.path.dirname(os.path.abspath(__file__))

def q(xs, p):
    s = sorted(xs); pos = (len(s) - 1) * p; lo = math.floor(pos); hi = math.ceil(pos)
    return s[lo] + (s[hi] - s[lo]) * (pos - lo)

def ci(v, z=1.96):
    n = len(v); s = sorted(v)
    lo = max(1, math.floor((n - z * math.sqrt(n)) / 2)); hi = min(n, math.ceil(1 + (n + z * math.sqrt(n)) / 2))
    return s[lo - 1], s[hi - 1]

rows = []
for path in sorted(glob.glob(os.path.join(HERE, "out", "res", "*.json"))):
    d = json.load(open(path, encoding="utf-8")); cfg = d["cfg"]; runs = d["runs"]; n = len(runs)
    w15 = [r["leak"][14] for r in runs]; w12 = [r["leak"][11] for r in runs]
    lo, hi = ci(w15)
    rows.append({
        "tag": cfg["tag"], "difficulty": cfg["difficulty"], "master": cfg["masterSeed"], "n": n,
        "overlay": json.dumps(cfg.get("overlay", {}).get("tuning", {}), ensure_ascii=False, sort_keys=True),
        "contentHash": d["contentHash"],
        "w12": st.median(w12), "w15": st.median(w15), "ci_lo": lo, "ci_hi": hi, "q1": q(w15, .25), "q3": q(w15, .75),
        "mean15": round(st.mean(w15), 1),
        "defeated": sum(1 for r in runs if r["defeat"] >= 0),
        "stepped": sum(1 for r in runs if r["step"]),
        "soft": sum(1 for r in runs if any(f is True for f in r["soft"])),
        "pipelineErrors": sum(r["pe"] for r in runs), "fallbackWaves": sum(r["fb"] for r in runs), "anomalies": sum(r["an"] for r in runs),
    })
out = sys.argv[1]
with open(out, "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=list(rows[0].keys())); w.writeheader(); w.writerows(rows)
print(len(rows), "ячеек →", out)
