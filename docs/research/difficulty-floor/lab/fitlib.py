"""Общие функции аппроксимации: интервал медианы, изотоническая регрессия, пересечение цели, взвешенная линейная."""
import math


def ci(v, z=1.96):
    n = len(v); s = sorted(v)
    lo = max(1, math.floor((n - z * math.sqrt(n)) / 2)); hi = min(n, math.ceil(1 + (n + z * math.sqrt(n)) / 2))
    return s[lo - 1], s[hi - 1]


def pav(xs, ys, ws):
    """Изотоническая (неубывающая) регрессия, взвешенная; возвращает значения в точках xs."""
    blocks = [[y, w, 1] for y, w in zip(ys, ws)]
    i = 0
    while i < len(blocks) - 1:
        if blocks[i][0] > blocks[i + 1][0]:
            y1, w1, c1 = blocks[i]; y2, w2, c2 = blocks[i + 1]
            blocks[i] = [(y1 * w1 + y2 * w2) / (w1 + w2), w1 + w2, c1 + c2]
            del blocks[i + 1]
            i = max(0, i - 1)
        else:
            i += 1
    out = []
    for y, w, c in blocks:
        out += [y] * c
    return out


def cross(xs, fs, target):
    """Амплитуда, при которой кусочно-линейная кривая (xs, fs) пересекает target (первое пересечение)."""
    for i in range(len(xs) - 1):
        a, b = fs[i], fs[i + 1]
        if (a - target) * (b - target) <= 0 and a != b:
            return xs[i] + (target - a) * (xs[i + 1] - xs[i]) / (b - a)
    return None


def wls(xs, ys, ws):
    sw = sum(ws); mx = sum(w * x for w, x in zip(ws, xs)) / sw; my = sum(w * y for w, y in zip(ws, ys)) / sw
    sxx = sum(w * (x - mx) ** 2 for w, x in zip(ws, xs)); sxy = sum(w * (x - mx) * (y - my) for w, x, y in zip(ws, xs, ys))
    b = sxy / sxx; a = my - b * mx
    return a, b
