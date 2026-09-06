#!/usr/bin/env python3
"""Rebuild only the '## Оглавление' block of docs/ANTIGEN_GDD.md in place.

Use this after editing the assembled GDD directly (the assembled file is
authoritative; _build/gdd-parts/ are historical build inputs).
"""
import os, re, sys

_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
DOC = os.path.join(_ROOT, "docs", "ANTIGEN_GDD.md")


def slug(text, seen):
    s = re.sub(r"[`*_~]", "", text.strip().lower())
    s = re.sub(r"[^\w\s-]", "", s, flags=re.UNICODE)
    s = re.sub(r"\s+", "-", s.strip())
    n = seen.get(s, 0)
    seen[s] = n + 1
    return s if n == 0 else f"{s}-{n}"


def main(path=DOC):
    text = open(path, encoding="utf-8").read()
    lines = text.split("\n")

    start = next(i for i, l in enumerate(lines) if l.strip() == "## Оглавление")
    body_start = next(i for i, l in enumerate(lines) if i > start and re.match(r"^## \d+\.", l))
    # the '---' separator immediately before the first numbered section stays
    sep = body_start - 1
    while sep > start and lines[sep].strip() == "":
        sep -= 1

    toc, seen, in_code = [], {}, False
    for l in lines[body_start:]:
        if l.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = re.match(r"^(##|###)\s+(.*)$", l)
        if m:
            level, title = m.group(1), m.group(2).strip()
            indent = "" if level == "##" else "  "
            toc.append(f"{indent}- [{title}](#{slug(title, seen)})")

    tail = lines[sep:] if lines[sep].strip() == "---" else ["---"] + lines[sep:]
    new = lines[: start + 1] + [""] + toc + [""] + tail
    open(path, "w", encoding="utf-8").write("\n".join(new))
    print(f"TOC rebuilt: {len(toc)} entries")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else DOC)
