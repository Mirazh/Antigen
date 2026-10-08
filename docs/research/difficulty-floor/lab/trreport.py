#!/usr/bin/env python3
"""Отчёт по трассе волны: карта, башни (покрывают ли реальный путь), существа (утёкшие/убитые)."""
import json, sys, math
from collections import Counter, defaultdict
tr = json.load(open(sys.argv[1]))
waves = [int(x) for x in sys.argv[2].split(',')] if len(sys.argv) > 2 else None
import os
def _find_biomes():
    d=os.path.dirname(os.path.abspath(__file__))
    for _ in range(8):
        p=os.path.join(d,'packages','content','data','biomes.json')
        if os.path.exists(p): return p
        d=os.path.dirname(d)
    raise SystemExit('не найден packages/content/data/biomes.json')
biome = json.load(open(_find_biomes()))['biome:bloodstream']
W, H = biome['width'], biome['height']
terrain = [list(r) for r in biome['map']]
TOWER = {'tower:macrophage': 'M', 'tower:neutrophil': 'N', 'tower:complement': 'C', 'tower:mast_cell': 'S'}
RAD = {'tower:macrophage': 2.5, 'tower:neutrophil': 1.75, 'tower:complement': 4.0, 'tower:mast_cell': 2.0}
GN = ['speed','hp','rk','ro','re','group','path','choke']

def spec_genome(spec, g):
    gen = spec['groups'][g]['genome']
    return [gen[str(i)] for i in range(len(gen))] if isinstance(gen, dict) else gen

for t in tr['traces']:
    w = t['wave']
    if waves and w not in waves: continue
    layout = tr['layouts'][str(w)]
    spec = tr['specs'][str(w)]
    cs = t['creatures']
    occ = t['occupancy']
    print(f"\n=== волна {w}: существ {len(cs)}, тиков {t['ticks']}{' ЖУРНАЛ ОБРЕЗАН' if t['truncated'] else ''}")
    # --- карта занятости (log-шкала 0-9), башни буквами
    tw = {(x['x'], x['y']): TOWER[x['type']] for x in layout['towers']}
    mx = max(occ) or 1
    print("карта: цифры — существо-тики (шкала 0–9 от максимума), буквы — башни")
    for y in range(H):
        line = ''
        for x in range(W):
            if (x, y) in tw: line += tw[(x, y)]; continue
            o = occ[y * W + x]
            if o > 0: line += str(min(9, int(9 * math.log1p(o) / math.log1p(mx))))
            else: line += terrain[y][x] if terrain[y][x] != '+' else ' '
        print('  ' + line)
    # --- башни
    cells_walked = {i for i, o in enumerate(occ) if o > 0}
    print("башни: тип (x,y) | в радиусе клеток, где враги ходили | доступных тиков | выстрелов | загрузка | урон")
    for tt in t['towers']:
        r = RAD[tt['type']]
        near = sum(1 for c in cells_walked if (((c % W) - tt['x']) ** 2 + ((c // W) - tt['y']) ** 2) <= r * r)
        print(f"  {TOWER[tt['type']]} ({tt['x']:2d},{tt['y']:2d}) | {near:2d} | {tt['availTicks']:5d} | {tt['shots']:4d} | {tt['utilization']:.2f} | {tt['hitDamage']}")
    dead_towers = [tt for tt in t['towers'] if tt['availTicks'] == 0]
    print(f"  башен, ни разу не видевших цель: {len(dead_towers)} из {len(t['towers'])}")
    # --- существа
    for fate in ('leaked', 'killed', 'alive'):
        sel = [c for c in cs if c['fate'] == fate]
        if not sel: continue
        uf = [c['underFire'] for c in sel]; al = [c['aliveTicks'] for c in sel]
        dm = [c['damage'] for c in sel]
        print(f"{fate:7s}: n={len(sel):3d} биомасса={sum(c['cost'] for c in sel):5d} под огнём: средн {sum(uf)/len(uf):.0f} тиков (мин {min(uf)}, макс {max(uf)}), жизнь {sum(al)/len(al):.0f}, урон ср. {sum(dm)/len(dm):.0f} (HP {sel[0]['maxHp']}..{max(c['maxHp'] for c in sel)})")
    leaked = [c for c in cs if c['fate'] == 'leaked']
    if leaked:
        by_e = Counter(c['entrance'] for c in leaked); tot_e = Counter(c['entrance'] for c in cs)
        print('утечка по входам (утекло/всего):', {e: f"{by_e[e]}/{tot_e[e]}" for e in sorted(tot_e)})
        by_g = defaultdict(lambda: [0, 0])
        for c in cs:
            by_g[c['group']][1] += 1
            if c['fate'] == 'leaked': by_g[c['group']][0] += 1
        bad = sorted(by_g.items(), key=lambda kv: -kv[1][0])[:6]
        print('группы с наибольшей утечкой:', [(g, f"{a}/{b}", dict(zip(GN, spec_genome(spec, g)[:8]))) for g, (a, b) in bad[:3]])
        # покрытие k башнями у утёкших vs убитых
        def cover_profile(sel):
            tot = [0] * (len(t['towers']) + 1)
            for c in sel:
                for k, v in enumerate(c['byCover']): tot[k] += v
            s = sum(tot) or 1
            return [round(100 * v / s) for v in tot[:8]]
        print('доля тиков под k башнями (k=0..7), утёкшие:', cover_profile(leaked), ' убитые:', cover_profile([c for c in cs if c['fate'] == 'killed']))
        # по какой клетке путь у утёкших проходил (ряд)
        rows = Counter()
        for c in leaked:
            for cell in c['path']: rows[(cell // W)] += 1
        print('клеток пути утёкших по рядам:', dict(sorted(rows.items())))
