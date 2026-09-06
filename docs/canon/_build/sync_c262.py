#!/usr/bin/env python3
"""Regenerate section C26.2 of canon-production.md from C17 of canon-systems.md.

C26.2 is a mirror, not a source: every decision statement is copied verbatim
from the C17 table. Run this after adding or editing any D-row in C17, so the
two never drift apart again.

    python3 docs/canon/_build/sync_c262.py
"""
import os
import re
import sys

_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
CANON = os.path.join(_ROOT, "docs", "canon")
SRC = f"{CANON}/canon-systems.md"
DST = f"{CANON}/canon-production.md"

HEADER = "### C26.2 Журнал решений C17 (зеркало `canon-systems.md`)"
NOTE = (
    "Формулировки скопированы дословно из таблицы C17 и обновляются скриптом "
    "`_build/sync_c262.py` — правьте C17, а не эту таблицу. Обоснования и колонка "
    "«Как изменить» — только в C17. Допущения производства PD1–PD17 (= D39–D55) — в C26.1; "
    "решения сборки документов D56–D57 — только в `ANTIGEN_OPEN_QUESTIONS.md` 2.3 и GDD §23.2 "
    "(в канон не входят); ответы Дениса D58–D72 входят в C17 и потому в это зеркало, "
    "их обоснования и закрываемые Q — в C26.3."
)


def c17_rows(text):
    """Yield (id, decision) for every D-row of the C17 table."""
    start = text.index("## C17.")
    end = len(text)
    for m in re.finditer(r"^## ", text[start + 5 :], flags=re.M):
        end = start + 5 + m.start()
        break
    for line in text[start:end].split("\n"):
        if not re.match(r"^\|\s*D\d+\s*\|", line):
            continue
        cells = re.split(r"(?<!\\)\|", line.strip().strip("|"))
        yield cells[0].strip(), cells[1].strip()


def main():
    src = open(SRC, encoding="utf-8").read()
    rows = list(c17_rows(src))
    if not rows:
        sys.exit("no D-rows found in C17")

    block = [HEADER, "", NOTE, "", "| id | Решение |", "|---|---|"]
    block += [f"| {i} | {d} |" for i, d in rows]

    dst = open(DST, encoding="utf-8").read()
    lines = dst.split("\n")
    start = next(i for i, l in enumerate(lines) if l.startswith("### C26.2"))
    end = len(lines)
    for i in range(start + 1, len(lines)):
        if lines[i].startswith("## ") or lines[i].startswith("### "):
            end = i
            break
    if end < len(lines):
        block = block + [""]  # ровно одна пустая строка перед следующим заголовком

    lines[start:end] = block
    open(DST, "w", encoding="utf-8").write("\n".join(lines).rstrip("\n") + "\n")
    print(f"C26.2 regenerated from C17: {len(rows)} decisions ({rows[0][0]}…{rows[-1][0]})")


if __name__ == "__main__":
    main()
