#!/usr/bin/env python3
"""Assemble docs/ANTIGEN_GDD.md from build/gdd/*.md parts: header + TOC + parts."""
import re, sys, glob, os, datetime

BUILD = os.path.dirname(os.path.abspath(__file__))
PARTS_DIR = os.path.join(BUILD, "gdd")
OUT = "/Users/denissidorenko/WebstormProjects/Antigen/docs/ANTIGEN_GDD.md"

def slug(text, seen):
    s = text.strip().lower()
    s = re.sub(r"[`*_~]", "", s)
    s = re.sub(r"[^\w\s-]", "", s, flags=re.UNICODE)
    s = re.sub(r"\s+", "-", s.strip())
    base = s
    n = seen.get(base, 0)
    seen[base] = n + 1
    return base if n == 0 else f"{base}-{n}"

parts = sorted(glob.glob(os.path.join(PARTS_DIR, "*.md")))
if not parts:
    sys.exit("no parts found")

body_chunks = []
for p in parts:
    txt = open(p, encoding="utf-8").read().strip("\n")
    # drop accidental H1 lines and 'Оглавление' blocks inside parts
    lines = txt.split("\n")
    cleaned = []
    in_code = False
    for ln in lines:
        if ln.strip().startswith("```"):
            in_code = not in_code
        if not in_code and re.match(r"^#\s+", ln):
            continue
        cleaned.append(ln)
    body_chunks.append("\n".join(cleaned).strip("\n"))

body = "\n\n---\n\n".join(body_chunks) + "\n"

# TOC from ## and ### headers (outside code fences)
toc = []
seen = {}
in_code = False
for ln in body.split("\n"):
    if ln.strip().startswith("```"):
        in_code = not in_code
        continue
    if in_code:
        continue
    m = re.match(r"^(##|###)\s+(.*)$", ln)
    if m:
        level, title = m.group(1), m.group(2).strip()
        anchor = slug(title, seen)
        indent = "" if level == "##" else "  "
        toc.append(f"{indent}- [{title}](#{anchor})")

today = datetime.date(2026, 9, 4).isoformat()
header = f"""# Дизайн-документ игры «Антиген» (Antigen GDD)

**Версия:** 0.1 (черновик для обсуждения) · **Дата:** {today} · **Автор:** Денис Сидоренко (при участии Claude) · **Статус:** до принятия решений по открытым вопросам

**Одна фраза:** tower defense, в котором патогены эволюционируют против вашей обороны — между волнами игра прогоняет сотни симуляций и выпускает то, что реально её пробивает.

**Связанные документы:** [План реализации](ANTIGEN_PLAN.md) · [Арт-направления](ANTIGEN_ART.md) · [Открытые вопросы и журнал решений](ANTIGEN_OPEN_QUESTIONS.md) · [Атлас ИИ-ниш](research/atlas.md) · [Исходное задание](prompts/ANTIGEN_GDD_PROMPT.md)

**Соглашения документа:** русский язык, идентификаторы и код — английские. Все числовые значения — стартовые и подлежат настройке симуляцией (см. §18 «Балансировочный конвейер»). Ссылки на Атлас — «(Атлас, §N)». Собственные допущения помечены «⚠ допущение». В текстах для игроков эволюционный алгоритм никогда не называется «ИИ».

## Оглавление

{chr(10).join(toc)}

---

"""

open(OUT, "w", encoding="utf-8").write(header + body)
words = len(re.findall(r"\S+", header + body))
print(f"assembled {len(parts)} parts -> {OUT}: {words} words, {len(toc)} TOC entries")
