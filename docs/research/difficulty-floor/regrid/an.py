#!/usr/bin/env python3
"""an.py TAG [TAG ...] — сводка ячеек перемера: медиана 15-й волны с 95 %-м интервалом, средняя, 12-я волна, исходы, ступень, меры."""
import json, math, sys, os
HERE = os.path.dirname(os.path.abspath(__file__))
TARGET = {"carrier": 100, "outbreak": 250, "pandemic": 450}

def median(xs):
    s = sorted(xs); n = len(s)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2

def ci(xs, z=1.96):
    s = sorted(xs); n = len(s)
    lo = max(1, math.floor((n - z * math.sqrt(n)) / 2)); hi = min(n, math.ceil(1 + (n + z * math.sqrt(n)) / 2))
    return s[lo - 1], s[hi - 1]

def load(tag):
    return json.load(open(os.path.join(HERE, "out", "res", tag + ".json"), encoding="utf-8"))

def row(tag):
    d = load(tag); cfg = d["cfg"]; runs = d["runs"]; n = len(runs)
    diff = cfg["difficulty"]; tgt = TARGET[diff]
    w15 = [r["leak"][14] for r in runs]
    w12 = [r["leak"][11] for r in runs]
    m = median(w15); lo, hi = ci(w15)
    dead = sum(1 for r in runs if r["defeat"] >= 0)
    step = sum(1 for r in runs if r["step"])
    soft = sum(1 for r in runs if any(f is True for f in r["soft"]))
    pe = sum(r["pe"] for r in runs); an = sum(r["an"] for r in runs); fb = sum(r["fb"] for r in runs)
    ok = "в допуске" if abs(m - tgt) <= 50 else ("НИЖЕ" if m < tgt else "ВЫШЕ")
    ov = cfg.get("overlay", {}).get("tuning", {})
    ov_s = ", ".join(f"{k.split('.', 1)[1] if k.startswith('difficulty.') else k}={v}" for k, v in ov.items()) or "база"
    return (f"{tag:<14} {diff:<9} n={n:<4} w15 мед {m:>6.1f} [{lo:g}; {hi:g}] (цель {tgt}, {ok}, {m - tgt:+.1f}) "
            f"ср {sum(w15) / n:>6.1f} | w12 мед {median(w12):>6.1f} | погибло {dead:>2} | ступень {step:>3} | меры {soft:>3} "
            f"| ошибок {pe} зап.волн {fb} аном. {an} | {ov_s} | {d['contentHash']}")

for tag in sys.argv[1:]:
    try:
        print(row(tag))
    except FileNotFoundError:
        print(f"{tag}: нет файла")
