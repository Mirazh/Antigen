#!/usr/bin/env python3
"""Матрица проверки раунда 2: make-val.py <амплитуда carrier> <амплитуда outbreak> <амплитуда pandemic> [сид] [забегов] → val.json (тег VAL)."""
import json, sys
c, o, p = (int(x) for x in sys.argv[1:4])
seed = sys.argv[4] if len(sys.argv) > 4 else '0x2f6b8d41'
runs = int(sys.argv[5]) if len(sys.argv) > 5 else 300
cfg = {
    'tag': 'VAL', 'masterSeed': seed, 'runs': runs, 'waves': 15,
    'overlay': {'tuning': {
        'evolution.spawnInterval.max': 100,
        'difficulty.carrier.mutationAmplitudePermille': c,
        'difficulty.outbreak.mutationAmplitudePermille': o,
        'difficulty.pandemic.mutationAmplitudePermille': p,
        'difficulty.pandemic.biomassMultPermille': 1100,
    }},
    'bot': {'spend': 'all', 'route': 'observed'},
}
json.dump([cfg], open('val.json', 'w'), ensure_ascii=False, indent=1)
print(json.dumps(cfg, ensure_ascii=False))
