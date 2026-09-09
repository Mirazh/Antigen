#!/usr/bin/env python3
"""Тест проверки документации: подсаживает дефекты и требует, чтобы их поймали.

Проверка, которая никогда не срабатывает, бесполезна. Этот тест на каждый
инвариант делает изолированную копию `docs/` во временном каталоге, вносит туда
ровно один дефект и требует, чтобы сработала именно ожидаемая проверка.

    python3 docs/canon/_build/test_check_docs.py          # все случаи
    python3 docs/canon/_build/test_check_docs.py -k HP    # только подходящие по имени

Код возврата 1, если хоть один дефект прошёл незамеченным или чистая копия
дала нарушение.
"""
from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", "..", ".."))
DOCS = os.path.join(ROOT, "docs")


def sub(rel: str, old: str, new: str, count: int = 1):
    """Дефект как замена подстроки в файле копии."""
    def apply(root: str):
        p = os.path.join(root, "docs", rel)
        s = open(p, encoding="utf-8").read()
        if old not in s:
            raise AssertionError(f"в {rel} не найдено: {old[:70]!r}")
        open(p, "w", encoding="utf-8").write(s.replace(old, new, count))
    return apply


def append(rel: str, text: str):
    def apply(root: str):
        p = os.path.join(root, "docs", rel)
        with open(p, "a", encoding="utf-8") as f:
            f.write("\n" + text + "\n")
    return apply


def regex_sub(rel: str, pattern: str, repl: str, count: int = 1, flags: int = 0):
    def apply(root: str):
        p = os.path.join(root, "docs", rel)
        s = open(p, encoding="utf-8").read()
        s2, n = re.subn(pattern, repl, s, count=count, flags=flags)
        if not n:
            raise AssertionError(f"в {rel} не совпало: {pattern[:70]}")
        open(p, "w", encoding="utf-8").write(s2)
    return apply


# (имя случая, ожидаемый id проверки, что ломаем)
CASES = [
    ("HP ядра 1000 → 100 в каноне", "N3",
     sub("canon/canon-systems.md", "HP ядра 1000", "HP ядра 100")),

    ("бюджет биомассы в таблице 20 волн", "N1",
     sub("ANTIGEN_GDD.md", "| 7 | 373 | 373 |", "| 7 | 999 | 373 |")),

    ("сумма часов фазы 3", "N2",
     sub("ANTIGEN_PLAN.md", "**Сумма фазы 3: 126 ч**", "**Сумма фазы 3: 200 ч**")),

    ("закрытый вопрос снова назван открытым", "P2",
     append("ANTIGEN_PLAN.md", "Обёртка Steam пока не выбрана — открытый вопрос Q2.")),

    ("число внутри решения разошлось между журналами", "P4",
     sub("ANTIGEN_OPEN_QUESTIONS.md", "| D9 | Старт 300 АТФ", "| D9 | Старт 500 АТФ")),

    ("ручная правка зеркала C26.2", "R1",
     regex_sub("canon/canon-production.md", r"(### C26\.2.*?\n\| D1 \| )[^|]+",
               r"\g<1>Продажа возвращает 55% ", 1, re.S)),

    ("копия таблицы в приложении §24.4 разошлась", "R2",
     regex_sub("ANTIGEN_GDD.md", r"(### 24\.4.*?\n(?:.*\n)*?\| `macrophage` \| [^|]*\| [^|]*\| )([\d.]+)",
               r"\g<1>9.9", 1)),

    ("неэкранированная | в ячейке таблицы", "M1",
     sub("canon/canon-systems.md", r"штраф 6·\|v\| на клетках", "штраф 6·|v| на клетках")),

    ("ген без контрмеры", "C1",
     regex_sub("ANTIGEN_GDD.md", r"(\| 21 \| `mutability` \|.*?\| )[^|]+( \| [^|]*\|[^|]*\|\s*(?:да|нет|\*\*да\*\*))",
               r"\g<1>—\g<2>", 1)),

    ("слово «ИИ» в тексте для магазина", "T1",
     regex_sub("ANTIGEN_GDD.md", r"(### 3\.3[^\n]*\n)", r"\g<1>\nНаш умный ИИ-противник учится на ваших ошибках.\n", 1)),

    ("растровая вставка в мокапе", "S1",
     sub("art/mockups/mockup-infographic.svg", "<defs>", '<image href="x.png"/><defs>')),

    ("значение в JSON-примере разошлось с каноном", "N3",
     sub("ANTIGEN_GDD.md", '"startAtp": 300', '"startAtp": 350')),

    # Пара якорей, переякоренная D195: листинг §24.3 несёт значения прототипа фазы 0
    # (667 и 15), и возврат к числам полной игры обязан ловиться так же, как ловился
    # уход от них до D195. Возвращать 1000 и 20 разрешено только E1.2, вместе с чемпионом.
    ("coreHp прототипа в JSON вернулся к 1000 мимо D195", "N3",
     sub("ANTIGEN_GDD.md", '"coreHp": 667', '"coreHp": 1000')),

    ("waves прототипа в JSON вернулись к 20 мимо D195", "N3",
     sub("ANTIGEN_GDD.md", '"waves": 15', '"waves": 20')),

    ("шапка GDD заявляет открытые вопросы, которых нет", "P6",
     sub("ANTIGEN_GDD.md", "все пятнадцать вопросов Q1–Q15 закрыты",
         "восемь открытых вопросов; остальные закрыты")),

    # верхняя граница подставляется регуляркой: журнал растёт, тест не должен от этого ломаться
    ("преамбула обрывает диапазон журнала", "P6",
     regex_sub("ANTIGEN_OPEN_QUESTIONS.md", r"(журнал решений D1[–-]D)\d+", r"\g<1>57", 1)),

    ("преамбула заявляет несуществующие открытые вопросы", "P6",
     sub("ANTIGEN_OPEN_QUESTIONS.md", "Часть 1 — открытых вопросов не осталось",
         "Часть 1 — восемь открытых вопросов, остальные закрыты")),

    ("строка журнала указывает на закрытый вопрос", "P2",
     regex_sub("ANTIGEN_GDD.md", r"(\| D43 \|[^\n]*\| )Подтверждено D66( \|)", r"\g<1>Q3\g<2>", 1)),

    ("ссылка на несуществующее решение", "L2",
     # D999 — заведомо за пределами журнала
     append("ANTIGEN_PLAN.md", "Подробности см. в решении D999.")),

    ("ссылка на несуществующий раздел в списке задач фазы 0", "L1",
     sub("ANTIGEN_PHASE0_TASKS.md", "GDD §17.1", "GDD §99.7")),

    ("ссылка на несуществующее решение в списке задач фазы 0", "L2",
     append("ANTIGEN_PHASE0_TASKS.md", "Подробности — решение D999.")),

    ("оглавление отстало от заголовков", "M6",
     regex_sub("ANTIGEN_GDD.md", r"^## 24\. Приложения$", "## 24. Приложения и справочники", 1, re.M)),
]


def run_checker(root: str) -> tuple[int, str]:
    p = os.path.join(root, "docs", "canon", "_build", "check_docs.py")
    r = subprocess.run([sys.executable, p, "--quiet"], capture_output=True, text=True)
    return r.returncode, r.stdout + r.stderr


def fresh_copy(tmp: str, n: int) -> str:
    root = os.path.join(tmp, f"case{n}")
    os.makedirs(root)
    shutil.copytree(DOCS, os.path.join(root, "docs"),
                    ignore=shutil.ignore_patterns("mermaid", "gdd-parts", "*.png"))
    return root


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("-k", help="запустить только случаи, чьё имя содержит эту строку")
    args = ap.parse_args()

    cases = [c for c in CASES if not args.k or args.k.lower() in c[0].lower()]
    failures = []

    with tempfile.TemporaryDirectory(prefix="antigen-check-") as tmp:
        # чистая копия должна проходить проверку
        base = fresh_copy(tmp, 0)
        code, out = run_checker(base)
        if code != 0:
            print("✗ чистая копия документов не проходит проверку:")
            print(out)
            return 1
        print("✓ чистая копия документов проходит проверку\n")

        for i, (name, expect_id, break_it) in enumerate(cases, 1):
            root = fresh_copy(tmp, i)
            try:
                break_it(root)
            except AssertionError as e:
                failures.append((name, expect_id, f"не удалось подсадить дефект: {e}"))
                print(f"✗ {name}: {e}")
                continue
            code, out = run_checker(root)
            fired = set(re.findall(r"✗ ([A-Z]\d+) ", out))
            if expect_id in fired:
                extra = fired - {expect_id}
                note = f" (заодно сработали {sorted(extra)})" if extra else ""
                print(f"✓ {name} → поймано {expect_id}{note}")
            else:
                failures.append((name, expect_id, f"сработали {sorted(fired) or 'ничего'}"))
                print(f"✗ {name} → ожидалось {expect_id}, {f'сработали {sorted(fired)}' if fired else 'НИЧЕГО НЕ СРАБОТАЛО'}")

    print()
    if failures:
        print(f"Провалено {len(failures)} из {len(cases)}:")
        for name, exp, why in failures:
            print(f"  {name}: ожидали {exp}, {why}")
        return 1
    print(f"Все {len(cases)} подсаженных дефектов пойманы.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
