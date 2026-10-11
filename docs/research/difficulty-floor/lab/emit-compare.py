#!/usr/bin/env python3
"""Сводные таблицы сравнения вариантов P (темп + бот v2), T (только темп), B (только бот v2): проверка на сиде D и адаптация.
Запуск: emit-compare.py val | adapt"""
import statistics as st, sys
from ana import load, paired
from fitlib import ci

def f(x):
    return (f'{x:.1f}'.rstrip('0').rstrip('.') if x != int(x) else f'{int(x)}').replace('.', ',')

TARGET = {'carrier': 100, 'outbreak': 250, 'pandemic': 450}
ANCHOR = {'carrier': 150, 'outbreak': 300, 'pandemic': 500}
VAR = [('P', 'VAL', 'темп + бот v2'), ('T', 'VALT', 'только темп'), ('B', 'VALB', 'только бот v2')]
ROWS = {
    'P': {'carrier': '1 / 285 / 3 / 850', 'outbreak': '2 / 280 / 4 / 1000', 'pandemic': '3 / 300 / 5 / 1100'},
    'T': {'carrier': '1 / 100 / 3 / 750', 'outbreak': '2 / 115 / 4 / 1000', 'pandemic': '3 / 185 / 5 / 1200'},
    'B': {'carrier': '1 / 210 / 3 / 850', 'outbreak': '2 / 220 / 4 / 1000', 'pandemic': '3 / 220 / 5 / 1200'},
}

if sys.argv[1] == 'val':
    print('| Вариант | Сложность | Строка (гены / амплитуда / ниши / множитель) | Забегов | Медиана 15-й [95 %] | Допуск ±50 | Среднее 15-й | Медиана 12-й | Якорь | Погибло | Ошибки / запасные составы / аномалии |')
    print('|---|---|---|---|---|---|---|---|---|---|---|')
    for v, tag, name in VAR:
        for d in ('carrier', 'outbreak', 'pandemic'):
            try:
                runs = load(tag, d)
            except Exception:
                continue
            x = [r['waves'][14]['leak'] for r in runs]
            w12 = st.median(r['waves'][11]['leak'] for r in runs)
            lo, hi = ci(x)
            m = st.median(x)
            ok = '✓' if abs(m - TARGET[d]) <= 50 else '✗'
            ok12 = '✓' if w12 <= ANCHOR[d] else '✗'
            dead = sum(1 for r in runs if r['defeatWave'] >= 0)
            first = min((r['defeatWave'] for r in runs if r['defeatWave'] >= 0), default=None)
            err = sum(r['pipelineErrors'] for r in runs); fb = sum(r['fallbackWaves'] for r in runs); an = sum(r['anomalies'] for r in runs)
            dtxt = f'{dead}' + (f' (с {first}-й волны)' if dead else '')
            print(f'| {v}: {name} | `{d}` ({TARGET[d]}) | {ROWS[v][d]} | {len(x)} | **{f(m)}** [{f(lo)}; {f(hi)}] | {ok} | {f(st.mean(x))} | {f(w12)} | {ok12} | {dtxt} | {err} / {fb} / {an} |')
elif sys.argv[1] == 'adapt':
    print('| Вариант | Сложность | Эволюция (первые 100), медиана 15-й | Нейтральный дрейф, медиана / среднее 15-й | Эволюция − дрейф, медиана (парная) [95 %] | HP, ‰ от дикого | Скорость, ‰ | Размер группы | Существ в волне (эволюция / дрейф) | Доля биомассы на слабый вход |')
    print('|---|---|---|---|---|---|---|---|---|---|')
    for v, tag, name in VAR:
        for d in ('carrier', 'outbreak', 'pandemic'):
            try:
                ev = [r for r in load(tag, d) if r['index'] < 100]
                dr = load(tag + 'N', d)
            except Exception:
                continue
            df, lo, hi = paired(ev, dr, 14)
            evm = st.median(r['waves'][14]['leak'] for r in ev)
            drl = [r['waves'][14]['leak'] for r in dr]
            g = lambda rs, i: st.mean(r['waves'][14]['meanGenome'][i] for r in rs)
            L = [0, 0]; S = [0, 0]; shares = []
            for r in ev:
                Lr = [0, 0]; Sr = [0, 0]
                for w in r['waves'][9:15]:
                    for i in (0, 1):
                        Lr[i] += w['leakedByEntrance'][i]; Sr[i] += w['spawnedByEntrance'][i]
                if sum(Lr) > 0 and sum(Sr) > 0:
                    k = 0 if Lr[0] >= Lr[1] else 1
                    shares.append(Sr[k] / sum(Sr))
            sh = f'{st.median(shares):.2f}'.replace('.', ',') if shares else '—'
            print(f'| {v}: {name} | `{d}` | {f(evm)} | {f(st.median(drl))} / {f(st.mean(drl))} | {df:+.0f} [{lo:+.0f}; {hi:+.0f}] | {g(ev, 1):.0f} (дрейф {g(dr, 1):.0f}) | {g(ev, 0):.0f} (дрейф {g(dr, 0):.0f}) | {str(round(g(ev, 5), 1)).replace('.', ',')} (дрейф {str(round(g(dr, 5), 1)).replace('.', ',')}) | {st.mean(r["waves"][14]["creatures"] for r in ev):.0f} / {st.mean(r["waves"][14]["creatures"] for r in dr):.0f} | {sh} |')
