#!/usr/bin/env python3
"""Проверка целостности документации «Антиген».

Один прогон — все механически проверяемые инварианты пакета: канон
(`canon-systems.md`, `canon-production.md`), четыре документа в `docs/` и
SVG-мокапы. Код возврата 1, если найдено хотя бы одно нарушение.

    python3 docs/canon/_build/check_docs.py            # отчёт
    python3 docs/canon/_build/check_docs.py --fix      # + починить оглавление и зеркало C26.2
    python3 docs/canon/_build/check_docs.py --group numbers,parity

Новый инвариант добавляется одной функцией с декоратором @check(group, id, title).
Внешние утилиты (xmllint) не обязательны: без них проверка печатает пропуск.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", ".."))
DOCS = os.path.join(ROOT, "docs")
CANON = os.path.join(DOCS, "canon")
BUILD = os.path.join(CANON, "_build")
MOCKUPS = os.path.join(DOCS, "art", "mockups")

GDD = os.path.join(DOCS, "ANTIGEN_GDD.md")
PLAN = os.path.join(DOCS, "ANTIGEN_PLAN.md")
ART = os.path.join(DOCS, "ANTIGEN_ART.md")
OQ = os.path.join(DOCS, "ANTIGEN_OPEN_QUESTIONS.md")
C_SYS = os.path.join(CANON, "canon-systems.md")
C_PROD = os.path.join(CANON, "canon-production.md")
ATLAS = os.path.join(DOCS, "research", "atlas.md")

DOC_FILES = [GDD, PLAN, ART, OQ]
ALL_MD = DOC_FILES + [C_SYS, C_PROD]

# Разбиение фазы 0 на задачи — производный документ, живущий целиком на ссылках
# «§N» и «D<n>». В ALL_MD он не входит: остальные инварианты (паритет журналов,
# зеркала, копии таблиц) писались не про него. Но ссылки в нём проверяются наравне
# со всеми: без этого он разойдётся с GDD первым и молча.
TASKS = os.path.join(DOCS, "ANTIGEN_PHASE0_TASKS.md")
LINK_MD = ALL_MD + [TASKS]

# ── ожидаемые значения ──────────────────────────────────────────────────────
# Меняются только вместе с каноном: канон — источник правды, здесь его слепок
# для перекрёстной сверки. Если правите число тут и нигде больше — вы обманываете
# проверку, а не чините документацию.
EXPECT = {
    "gdd_sections": 24,
    "genes": 22,
    "towers": 12,
    "vaccines": 7,
    "biomes": 3,
    "mockups": 11,
    "waves": 20,
    "biomass": (100, 25, 2),        # B(w) = b0 + a·w + b·w²
    "boss_waves": (5, 10, 15, 20),
    "boss_mult": 1.5,
    "plan_total_hours": 752,
    "plan_limit_hours": 832,
    "weekly_hours": 32,             # 40 × 0.8
}

# Константы канона: (имя, обязано встречаться, не должно встречаться).
# Проверяется определение величины, а не каждое упоминание цифры: диапазоны
# пользовательского режима и счётчики других сущностей — не нарушение.
CONSTANTS = [
    ("шаг симуляции 50 мс", r"шаг\s+50\s*мс", r"шаг\s+(?!50\b)\d+\s*мс"),
    ("частота тика 20 Гц", r"\b20\s*Гц", None),
    ("популяция 64", r"популяци\w*\s+64\b", r"популяци\w*\s+(?:16|32|128|256)\b"),
    ("256 прогонов на поколение", r"256\s+прогонов на поколение", r"(?<!\d)(?!256\b)\d{1,4}\s+прогонов на поколение"),
    ("HP ядра 1000", r"HP ядра\s+1000", r"HP ядра\s+(?!1000\b)\d+\b(?!\s*[–—-])"),
    ("1 клетка = 1024", r"1 клетка = 1024", r"1 клетка = (?!1024\b)\d+"),
    # формула пишется и как «25w», и как «25·w» — обе записи канонические
    ("B(w) = 100 + 25·w + 2·w²", r"B\(w\)\s*=\s*100\s*\+\s*25·?w\s*\+\s*2·?w²",
     r"B\(w\)\s*=\s*(?!100\s*\+\s*25·?w\s*\+\s*2·?w²)\S+"),
    ("μ = 16, λ = 48", r"μ\s*=\s*16.{0,12}λ\s*=\s*48", None),
    # значения из JSON-примеров легко разъезжаются с прозой: ловим по ключу
    ("startAtp 300", r'"startAtp":\s*300', r'"startAtp":\s*(?!300\b)\d+'),
    # Пара переякорена решением D195: пока чемпион в фазе 0 выключен (D149) и босс-волн в
    # забеге нет, стартовый `tuning.json` несёт значения прототипа — 667 и 15. Проза полной
    # игры («HP ядра 1000», строка выше) не меняется: якорь смотрит на JSON, а не на прозу.
    # E1.2 включает чемпиона и тем же изменением возвращает сюда 1000 и 20.
    ("coreHp 667 в JSON", r'"coreHp":\s*667', r'"coreHp":\s*(?!667\b)\d+'),
    ("waves 15 в JSON", r'"waves":\s*15', r'"waves":\s*(?!15\b)\d+'),
    ("population 64 в JSON", r'"population":\s*64', r'"population":\s*(?!64\b)\d+'),
    ("sellRefund 700 промилле", r'"sellRefundPermille":\s*700', r'"sellRefundPermille":\s*(?!700\b)\d+'),
]

# Запрещённые слова в текстах для игроков: (регулярка, пояснение).
FORBIDDEN = [
    (r"\bИИ\b", "«ИИ»"),
    (r"\bAI\b", "«AI»"),
    (r"нейросет", "«нейросеть»"),
    (r"машинн\w+ обучени", "«машинное обучение»"),
    (r"самообучающ", "«самообучающийся»"),
]
# Разделы GDD с текстами, которые видит игрок. Технические разделы сюда не входят:
# там слово «ИИ» допустимо с пояснением.
# Подразделы с текстом, который читает игрок. Разделы целиком брать нельзя: рядом
# лежат сам список запретов и честное раскрытие для Steam, где эти слова обязаны быть.
PLAYER_TEXT_SECTIONS = ["3.3", "9.1", "20.1", "20.2"]
# Строки, где упоминание запрещённого слова — это правило или раскрытие, а не реклама.
META_MARKERS = ("Не говорить", "Запрещено", "раскрыт", "Раскрыт", "форм", "FAQ",
                "честно", "стигма", "Атлас", "disclosure")


@dataclass
class Problem:
    file: str
    line: int
    message: str
    expected: str = ""

    def __str__(self) -> str:
        loc = f"{os.path.relpath(self.file, ROOT)}:{self.line}" if self.line else os.path.relpath(self.file, ROOT)
        tail = f"  → {self.expected}" if self.expected else ""
        return f"    {loc}  {self.message}{tail}"


@dataclass
class Check:
    group: str
    cid: str
    title: str
    fn: object
    problems: list = field(default_factory=list)
    skipped: str = ""


CHECKS: list[Check] = []


def check(group: str, cid: str, title: str):
    def deco(fn):
        CHECKS.append(Check(group, cid, title, fn))
        return fn
    return deco


# ── разбор markdown ─────────────────────────────────────────────────────────
def read(path: str) -> str:
    return open(path, encoding="utf-8").read()


def lines(path: str) -> list[str]:
    return read(path).split("\n")


def cells(line: str) -> list[str]:
    return [c.strip() for c in re.split(r"(?<!\\)\|", line.strip().strip("|"))]


def tables(path: str):
    """(header_line_no, header_cells, [(line_no, cells)]) для каждой таблицы вне ``` блоков."""
    ls = lines(path)
    i, in_code = 0, False
    while i < len(ls):
        if ls[i].strip().startswith("```"):
            in_code = not in_code
            i += 1
            continue
        if (not in_code and ls[i].lstrip().startswith("|") and i + 1 < len(ls)
                and re.match(r"^\s*\|?\s*:?-{2,}", ls[i + 1])):
            head, rows, j = cells(ls[i]), [], i + 2
            while j < len(ls) and ls[j].lstrip().startswith("|"):
                rows.append((j + 1, cells(ls[j])))
                j += 1
            yield i + 1, head, rows
            i = j
            continue
        i += 1


def sections(path: str, level: str = "##"):
    """{номер или заголовок: (line_no, title)} для заголовков нужного уровня."""
    out = {}
    for n, l in enumerate(lines(path), 1):
        m = re.match(rf"^{level} (.+)$", l)
        if m:
            out[m.group(1).strip()] = n
    return out


def section_text(path: str, prefix: str) -> tuple[str, int]:
    """Текст раздела «## prefix.» или «### prefix» до следующего заголовка того же уровня."""
    ls = lines(path)
    lvl = "##" if "." not in prefix.rstrip(".") or prefix.count(".") == 0 else "###"
    start = None
    for i, l in enumerate(ls):
        if re.match(rf"^{lvl} {re.escape(prefix)}[.\s]", l):
            start = i
            break
    if start is None:
        return "", 0
    for j in range(start + 1, len(ls)):
        if re.match(rf"^{lvl} ", ls[j]):
            return "\n".join(ls[start:j]), start + 1
    return "\n".join(ls[start:]), start + 1


def journal_rows(path: str, only_prefix: str = "D") -> dict:
    """{id: (line_no, decision_text)} для строк журналов; колонка PD пропускается."""
    out = {}
    for n, l in enumerate(lines(path), 1):
        m = re.match(rf"^\|\s*({only_prefix}\d+)\s*\|(.*)$", l)
        if not m:
            continue
        cs = [c for c in (x.strip() for x in re.split(r"(?<!\\)\|", m.group(2))) if c]
        if cs and re.fullmatch(r"PD\d+", cs[0]):
            cs = cs[1:]
        if cs:
            out[m.group(1)] = (n, cs[0])
    return out


WORD_NUMS = {"два": "2", "две": "2", "три": "3", "четыре": "4", "пять": "5",
             "шесть": "6", "семь": "7", "восемь": "8", "девять": "9", "десять": "10"}


def nums(text: str) -> set:
    """Числа-данные из ячейки: без перекрёстных ссылок (§N, C21.1, D5, T-1.2) и с
    развёрнутыми числительными («четыре поколения» = «4 поколения»)."""
    t = text
    for w, d in WORD_NUMS.items():
        t = re.sub(rf"\b{w}\b", d, t, flags=re.I)
    t = re.sub(r"§\s?\d+(?:\.\d+)?", " ", t)
    t = re.sub(r"\b(?:C|D|Q|PD|R|M|P|E)\d+(?:\.\d+)?\b", " ", t)
    t = re.sub(r"\b[TE]-?\d+\.\d+\b", " ", t)
    return set(re.findall(r"\d+(?:[.,]\d+)?", t.replace(" ", "").replace(" ", "")))


# ── 1. разметка ─────────────────────────────────────────────────────────────
@check("markup", "M1", "Таблицы: одинаковое число колонок")
def _m1():
    out = []
    for p in ALL_MD:
        for hline, head, rows in tables(p):
            for n, cs in rows:
                if len(cs) != len(head):
                    out.append(Problem(p, n, f"{len(cs)} колонок вместо {len(head)} (шапка в строке {hline})",
                                       "экранируйте | внутри ячейки как \\|"))
    return out


@check("markup", "M2", "Ограждённые блоки закрыты")
def _m2():
    out = []
    for p in ALL_MD:
        c = sum(1 for l in lines(p) if l.strip().startswith("```"))
        if c % 2:
            out.append(Problem(p, 0, f"нечётное число строк с ``` ({c})", "закройте блок"))
    return out


@check("markup", "M3", "JSON-блоки валидны")
def _m3():
    out = []
    for p in ALL_MD:
        t = read(p)
        for m in re.finditer(r"```json\n(.*?)```", t, flags=re.S):
            try:
                json.loads(m.group(1))
            except Exception as e:
                out.append(Problem(p, t[:m.start()].count("\n") + 1, f"невалидный JSON: {e}"))
    return out


@check("markup", "M4", "Ровно один заголовок первого уровня")
def _m4():
    out = []
    for p in DOC_FILES:
        c = len(re.findall(r"^# ", read(p), flags=re.M))
        if c != 1:
            out.append(Problem(p, 0, f"{c} заголовков H1", "ровно 1"))
    return out


@check("markup", "M5", "Разделы GDD идут 1–24 без пропусков")
def _m5():
    got = [int(m.group(1)) for m in re.finditer(r"^## (\d+)\.", read(GDD), flags=re.M)]
    exp = list(range(1, EXPECT["gdd_sections"] + 1))
    return [] if got == exp else [Problem(GDD, 0, f"порядок разделов {got}", f"{exp}")]


@check("markup", "M6", "Оглавление GDD совпадает с заголовками")
def _m6():
    t = read(GDD)
    body = t[t.index("\n## 1."):]
    seen, heads = {}, []
    in_code = False
    for l in body.split("\n"):
        if l.strip().startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        m = re.match(r"^(##|###)\s+(.*)$", l)
        if m:
            heads.append(m.group(2).strip())
    toc = re.findall(r"^\s*- \[([^\]]+)\]\(#", t, flags=re.M)
    if toc == heads:
        return []
    extra = [x for x in toc if x not in heads][:3]
    missing = [x for x in heads if x not in toc][:3]
    return [Problem(GDD, 0, f"оглавление ({len(toc)}) не совпадает с заголовками ({len(heads)}); "
                            f"лишние: {extra}; отсутствуют: {missing}",
                    "python3 docs/canon/_build/retoc.py")]


@check("markup", "M7", "Относительные ссылки ведут на существующие файлы")
def _m7():
    out = []
    for p in ALL_MD:
        base = os.path.dirname(p)
        for m in re.finditer(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", read(p)):
            href = m.group(1)
            if href.startswith(("http", "mailto")):
                continue
            if not os.path.exists(os.path.join(base, href)):
                out.append(Problem(p, read(p)[:m.start()].count("\n") + 1, f"нет файла «{href}»"))
    return out


# ── 2. ссылки ───────────────────────────────────────────────────────────────
@check("links", "L1", "Ссылки §N и §N.M разрешаются в разделы GDD")
def _l1():
    t = read(GDD)
    secs = {m.group(1) for m in re.finditer(r"^## (\d+)\.", t, flags=re.M)}
    subs = {m.group(1) for m in re.finditer(r"^### (\d+\.\d+)", t, flags=re.M)}
    out = []
    for p in LINK_MD:
        txt = read(p)
        for m in re.finditer(r"§\s?(\d+(?:\.\d+)?)", txt):
            ref = m.group(1)
            ok = ref in subs if "." in ref else ref in secs
            if not ok:
                out.append(Problem(p, txt[:m.start()].count("\n") + 1, f"ссылка §{ref} не разрешается"))
    return out


@check("links", "L2", "Ссылки D<n> и Q<n> разрешаются в строки журналов")
def _l2():
    known_d = set(journal_rows(GDD)) | set(journal_rows(OQ)) | set(journal_rows(C_SYS))
    known_q = set()
    for p in (OQ, GDD, C_PROD):
        known_q |= {m.group(1) for m in re.finditer(r"^\|\s*~?~?(Q\d+)~?~?\s*\|", read(p), flags=re.M)}
    out = []
    for p in LINK_MD:
        txt = read(p)
        for m in re.finditer(r"\b(D\d+|Q\d+)\b", txt):
            ref = m.group(1)
            pool = known_d if ref[0] == "D" else known_q
            if ref not in pool:
                out.append(Problem(p, txt[:m.start()].count("\n") + 1, f"ссылка {ref} не существует"))
    return out


@check("links", "L3", "Ссылки на Атлас указывают на существующие разделы")
def _l3():
    if not os.path.exists(ATLAS):
        return [Problem(ATLAS, 0, "нет файла Атласа")]
    have = {m.group(1) for m in re.finditer(r"^## (\d+)\.", read(ATLAS), flags=re.M)}
    out = []
    for p in ALL_MD:
        txt = read(p)
        for m in re.finditer(r"Атлас[,\s]+§\s?(\d+)", txt):
            if m.group(1) not in have:
                out.append(Problem(p, txt[:m.start()].count("\n") + 1,
                                   f"(Атлас, §{m.group(1)}) — такого раздела нет", f"есть {sorted(have)}"))
    return out


# ── 3. паритет вопросов и решений ───────────────────────────────────────────
def open_questions():
    """Открытые вопросы по каждому из трёх источников."""
    oq = {m.group(1) for m in re.finditer(r"^\|\s*(Q\d+)\s*\|", read(OQ), flags=re.M)}
    gdd_t, _ = section_text(GDD, "23")
    gdd = {m.group(1) for m in re.finditer(r"^\|\s*(Q\d+)\s*\|", gdd_t, flags=re.M)}
    canon = {m.group(1) for m in re.finditer(r"^\|\s*(Q\d+)\s*\|", read(C_PROD), flags=re.M)}
    return oq, gdd, canon


@check("parity", "P1", "Списки открытых вопросов совпадают в трёх местах")
def _p1():
    oq, gdd, canon = open_questions()
    if oq == gdd == canon:
        return []
    out = []
    for name, path, s in (("ANTIGEN_OPEN_QUESTIONS.md", OQ, oq), ("GDD §23.1", GDD, gdd), ("канон C26", C_PROD, canon)):
        diff = s ^ (oq & gdd & canon)
        if diff:
            out.append(Problem(path, 0, f"{name}: расхождение по {sorted(diff)}",
                               f"общий набор {sorted(oq & gdd & canon)}"))
    return out


@check("parity", "P2", "Закрытые вопросы не упоминаются как открытые")
def _p2():
    open_q, _, _ = open_questions()
    all_q = {f"Q{i}" for i in range(1, 16)}
    closed = all_q - open_q
    allow = ("закрыт", "ЗАКРЫТ", "закрывает", "Закрывает", "заменено", "подтверждено", "уточнено")
    out = []
    for p in ALL_MD:
        for n, l in enumerate(lines(p), 1):
            for q in sorted(closed):
                if not re.search(rf"\b{q}\b", l):
                    continue
                # упоминание рядом с номером решения — это уже пометка «закрыт».
                # Собственный id строки журнала («| D43 | … | Q3 |») не считается:
                # иначе послабление обесценивается и указатели на закрытые вопросы
                # в самих журналах проходят незамеченными.
                # «| D65 | Q1 | …» — таблица ответов: вторая колонка и есть закрываемый вопрос
                body = re.sub(r"^\|\s*D\d+\s*\|\s*Q\d+\s*\|", "| закрывает |", l)
                body = re.sub(r"^\|\s*D\d+\s*\|", "|", body)
                if re.search(r"\bD\d+\b", body) or any(a in body for a in allow):
                    continue
                if True:
                    out.append(Problem(p, n, f"{q} закрыт, но упомянут без пометки",
                                       "укажите закрывающее решение D<n>"))
    return out


@check("parity", "P3", "Наборы id решений совпадают между журналами")
def _p3():
    g, o, c = set(journal_rows(GDD)), set(journal_rows(OQ)), set(journal_rows(C_SYS))
    out = []
    if g != o:
        out.append(Problem(OQ, 0, f"журналы GDD §23.2 и часть 2 расходятся: только в GDD {sorted(g - o)}, "
                                  f"только в вопросах {sorted(o - g)}"))
    if not c <= g:
        out.append(Problem(C_SYS, 0, f"в C17 есть решения, которых нет в GDD: {sorted(c - g)}"))
    return out


@check("parity", "P4", "Числа в одноимённых решениях не противоречат друг другу")
def _p4():
    g, o, c = journal_rows(GDD), journal_rows(OQ), journal_rows(C_SYS)
    out = []
    for a, b, pa, pb in ((g, o, GDD, OQ), (g, c, GDD, C_SYS)):
        for k in sorted(set(a) & set(b), key=lambda x: int(x[1:])):
            na, nb = nums(a[k][1]), nums(b[k][1])
            norm = lambda s: {x.replace(",", ".") for x in s}
            na, nb = norm(na), norm(nb)
            if not (na <= nb or nb <= na):
                out.append(Problem(pb, b[k][0], f"{k}: числа расходятся с {os.path.basename(pa)} — {sorted(na ^ nb)}",
                                   "формулировку можно сокращать, числа — нет"))
    return out


@check("parity", "P5", "Ответы на вопросы указывают закрытый Q и дату")
def _p5():
    out = []
    t = read(OQ)
    block = t[t.index("### 2.3"):] if "### 2.3" in t else ""
    for n, l in enumerate(block.split("\n"), t[:t.index("### 2.3")].count("\n") + 1 if block else 1):
        m = re.match(r"^\|\s*(D\d+)\s*\|", l)
        if not m:
            continue
        if "ответ Дениса".lower() not in l.lower():
            continue
        if not re.search(r"закрывает Q\d+", l):
            out.append(Problem(OQ, n, f"{m.group(1)}: не указано, какой вопрос закрыт", "«закрывает Q<n>»"))
        if not re.search(r"\d{4}-\d{2}-\d{2}", l):
            out.append(Problem(OQ, n, f"{m.group(1)}: нет даты ответа", "формат ГГГГ-ММ-ДД"))
    return out


@check("parity", "P6", "Диапазоны и счётчики в преамбулах совпадают с таблицами")
def _p6():
    """Шапки и вводные абзацы — то место, куда правки доходят в последнюю очередь.
    Проверяются два утверждения: объявленный диапазон решений «Da–Db» и заявленное
    число открытых вопросов."""
    known = set(journal_rows(GDD)) | set(journal_rows(OQ)) | set(journal_rows(C_SYS))
    top = max(int(d[1:]) for d in known) if known else 0
    open_q, _, _ = open_questions()
    words = {"один": 1, "одного": 1, "два": 2, "три": 3, "четыре": 4, "пять": 5, "шесть": 6,
             "семь": 7, "восемь": 8, "девять": 9, "десять": 10, "одиннадцать": 11,
             "двенадцать": 12, "тринадцать": 13, "четырнадцать": 14, "пятнадцать": 15}
    out = []
    for p_ in ALL_MD + [os.path.join(CANON, "README.md")]:
        if not os.path.exists(p_):
            continue
        for n, l in enumerate(lines(p_), 1):
            # (а) диапазон решений: концы должны существовать, а диапазон,
            # объявленный как «журнал решений», — доходить до последнего решения.
            # «D1–D38 из C17» и подобные описания подмножеств под второе правило
            # не попадают, поэтому проверяется только фраза про журнал целиком.
            for m in re.finditer(r"\bD(\d+)\s*[–—-]\s*D(\d+)\b", l):
                for x in (int(m.group(1)), int(m.group(2))):
                    if f"D{x}" not in known:
                        out.append(Problem(p_, n, f"диапазон {m.group(0)}: решения D{x} не существует"))
            # Диапазон сразу после слов «журнал решений» — это заявка на весь журнал
            # и обязан доходить до последнего решения. Если он помечен как подгруппа
            # («умолчания D1–D38 и ответы D58–D72»), проверяется максимум по строке.
            m = re.search(r"[Жж]урнал\w*\s+решени\w+[^D\n]{0,30}?(умолчани\w+\s+)?D(\d+)\s*[–—-]\s*D(\d+)", l)
            if m:
                if m.group(1):
                    ends = [int(x) for x in re.findall(r"\bD\d+\s*[–—-]\s*D(\d+)", l)]
                    bad = max(ends) != top if ends else False
                    got = max(ends) if ends else 0
                else:
                    bad, got = int(m.group(3)) != top, int(m.group(3))
                if bad:
                    out.append(Problem(p_, n, f"журнал решений объявлен по D{got}",
                                       f"последнее решение — D{top}"))
            # (б) счётчик открытых вопросов
            # P6 — про преамбулы и шапки. Строки таблиц пропускаем: «один открытый
            # вопрос» в тексте решения — это вопрос анкеты, а не открытый вопрос проекта.
            # P6 смотрит только на преамбулы: начало файла или строка, где счёт
            # вопросов идёт рядом со ссылкой на сам реестр (Q<n>). «Один открытый
            # вопрос после забега» в анкете плейтеста — не про реестр.
            if l.lstrip().startswith("|"):
                continue
            if n > 30 and not re.search(r"\bQ\d+\b", l):
                continue
            # Оба правила независимы: строка может утверждать и «открытых нет»,
            # и число одновременно — тогда проверяются оба утверждения.
            if re.search(r"открыт\w*\s+вопрос\w*\s+(?:не осталось|нет)|вопросов не осталось", l, flags=re.I):
                if open_q:
                    out.append(Problem(p_, n, f"сказано, что открытых вопросов нет, а их {len(open_q)}",
                                       f"открыты {sorted(open_q)}"))
            # только явные утверждения про ОТКРЫТЫЕ вопросы: «восемь открытых вопросов»,
            # «открытых вопросов: 3». Фразы вроде «ответить на один вопрос» — не в счёт.
            m = (re.search(r"(?<![\d.,])\b(\d+|" + "|".join(words) + r")\s+открыт\w+\s+вопрос", l, flags=re.I)
                 or re.search(r"открыт\w+\s+вопрос\w*\s*[:—–-]\s*(\d+)", l, flags=re.I))
            if m:
                tok = m.group(1).lower()
                claimed = int(tok) if tok.isdigit() else words[tok]
                if claimed != len(open_q):
                    out.append(Problem(p_, n, f"заявлено открытых вопросов: {claimed}", f"фактически {len(open_q)}"))
    return out


# ── 4. зеркала и копии ──────────────────────────────────────────────────────
@check("mirrors", "R1", "C26.2 — точное зеркало C17")
def _r1():
    src = journal_rows(C_SYS)
    dst = {}
    t = read(C_PROD)
    if "### C26.2" not in t:
        return [Problem(C_PROD, 0, "нет раздела C26.2")]
    block = t[t.index("### C26.2"):]
    nxt = re.search(r"\n###? ", block[1:])
    block = block[:nxt.start() + 1] if nxt else block
    base = t[:t.index("### C26.2")].count("\n") + 1
    for i, l in enumerate(block.split("\n"), base):
        m = re.match(r"^\|\s*(D\d+)\s*\|\s*(.*?)\s*\|\s*$", l)
        if m:
            dst[m.group(1)] = (i, m.group(2))
    out = []
    if set(src) != set(dst):
        out.append(Problem(C_PROD, base, f"состав строк отличается от C17: нет {sorted(set(src) - set(dst))}, "
                                         f"лишние {sorted(set(dst) - set(src))}",
                           "python3 docs/canon/_build/sync_c262.py"))
    for k in sorted(set(src) & set(dst), key=lambda x: int(x[1:])):
        if src[k][1] != dst[k][1]:
            out.append(Problem(C_PROD, dst[k][0], f"{k}: текст разошёлся с C17",
                               "python3 docs/canon/_build/sync_c262.py"))
    return out


def _table_by_id(path: str, header_startswith: str, occurrence: int = 0):
    found = 0
    for hline, head, rows in tables(path):
        if head and head[0] == header_startswith.split("|")[0].strip() and len(head) > 5:
            if found == occurrence:
                return hline, head, rows
            found += 1
    return None, None, None


@check("mirrors", "R2", "Приложение §24.4 совпадает с таблицами §6.2 и §7.3")
def _r2():
    out = []
    t = read(GDD)

    def rows_of(sec_prefix, key_col):
        txt, base = section_text(GDD, sec_prefix)
        res = {}
        for hline, head, rows in tables_from_text(txt, base):
            if key_col in head:
                ki = head.index(key_col)
                for n, cs in rows:
                    if len(cs) > ki:
                        res[cs[ki]] = (n, head, cs)
                break
        return res

    for sec, app_idx, key in (("6.2", 0, "id"), ("7.3", 1, "id")):
        main = rows_of(sec, key)
        app_txt, app_base = section_text(GDD, "24.4")
        copies = []
        for hline, head, rows in tables_from_text(app_txt, app_base):
            if key in head:
                copies.append((head, rows))
        if not copies:
            out.append(Problem(GDD, 0, "в §24.4 не найдены таблицы-копии"))
            continue
        head, rows = copies[0] if sec == "6.2" else (copies[-1] if len(copies) > 1 else copies[0])
        ki = head.index(key)
        app = {cs[ki]: (n, head, cs) for n, cs in rows if len(cs) > ki}
        if set(main) != set(app):
            out.append(Problem(GDD, 0, f"§{sec} и §24.4: разный состав строк — "
                                       f"нет в приложении {sorted(set(main) - set(app))[:4]}, "
                                       f"лишние {sorted(set(app) - set(main))[:4]}"))
            continue
        shared = [c for c in head if c in main[next(iter(main))][1]]
        for k in main:
            mh, mc = main[k][1], main[k][2]
            ah, ac = app[k][1], app[k][2]
            for col in shared:
                if col not in mh or col not in ah:
                    continue
                a, b = mc[mh.index(col)], ac[ah.index(col)]
                if a != b:
                    out.append(Problem(GDD, app[k][0], f"{k}, колонка «{col}»: «{b}» вместо «{a}» из §{sec}"))
    return out


def tables_from_text(text: str, base_line: int):
    ls = text.split("\n")
    i, in_code = 0, False
    while i < len(ls):
        if ls[i].strip().startswith("```"):
            in_code = not in_code
            i += 1
            continue
        if (not in_code and ls[i].lstrip().startswith("|") and i + 1 < len(ls)
                and re.match(r"^\s*\|?\s*:?-{2,}", ls[i + 1])):
            head, rows, j = cells(ls[i]), [], i + 2
            while j < len(ls) and ls[j].lstrip().startswith("|"):
                rows.append((base_line + j, cells(ls[j])))
                j += 1
            yield base_line + i, head, rows
            i = j
            continue
        i += 1


# ── 5. числа ────────────────────────────────────────────────────────────────
@check("numbers", "N1", "Таблица бюджета биомассы пересчитывается из формулы")
def _n1():
    b0, a, b = EXPECT["biomass"]
    out = []
    txt, base = section_text(GDD, "11")
    for hline, head, rows in tables_from_text(txt, base):
        if not head or head[0] != "Волна" or "B(w)" not in head:
            continue
        wi, bi = head.index("Волна"), head.index("B(w)")
        ei = head.index("B_eff") if "B_eff" in head else None
        seen = 0
        for n, cs in rows:
            m = re.match(r"^\*?\*?(\d+)", cs[wi])
            if not m:
                continue
            w = int(m.group(1))
            seen += 1
            exp = b0 + a * w + b * w * w
            got = re.sub(r"[^\d]", "", cs[bi])
            if got and int(got) != exp:
                out.append(Problem(GDD, n, f"волна {w}: B(w) = {got}", f"{exp} по B(w) = {b0} + {a}w + {b}w²"))
            if ei is not None and len(cs) > ei:
                ge = re.sub(r"[^\d]", "", cs[ei].split()[0]) if cs[ei] else ""
                if ge:
                    exp_eff = int(exp * EXPECT["boss_mult"]) if w in EXPECT["boss_waves"] else exp
                    if int(ge) != exp_eff:
                        out.append(Problem(GDD, n, f"волна {w}: B_eff = {ge}", f"{exp_eff}"))
        if seen and seen != EXPECT["waves"]:
            out.append(Problem(GDD, hline, f"в таблице {seen} волн", f"{EXPECT['waves']}"))
        break
    return out


@check("numbers", "N2", "Часы плана сходятся по задачам, фазам и лимитам")
def _n2():
    out = []
    ls = lines(PLAN)
    phase_sums, task_sums = {}, {}
    cur_phase = None
    for n, l in enumerate(ls, 1):
        m = re.match(r"^##\s+Фаза\s+(\d+)", l) or re.match(r"^###\s+Фаза\s+(\d+)", l)
        if m:
            cur_phase = m.group(1)
        m = re.match(r"^\*\*Сумма фазы (\d+): (\d+)\s*ч\*\*", l)
        if m:
            phase_sums[m.group(1)] = (n, int(m.group(2)))
            cur_phase = m.group(1)
        m = re.match(r"^\|\s*T-(\d+)\.\d+\s*\|", l)
        if m:
            cs = cells(l)
            hrs = [c for c in cs if re.fullmatch(r"\d+(?:[.,]\d+)?", c)]
            if hrs:
                task_sums.setdefault(m.group(1), 0)
                task_sums[m.group(1)] += float(hrs[-1].replace(",", "."))
    for ph, (n, declared) in sorted(phase_sums.items()):
        got = task_sums.get(ph)
        if got is None:
            continue
        if abs(got - declared) > 0.5:
            out.append(Problem(PLAN, n, f"фаза {ph}: сумма задач {got:g} ч, заявлено {declared} ч",
                               "приведите в соответствие"))
    total = sum(v for _, v in phase_sums.values())
    if phase_sums and total != EXPECT["plan_total_hours"]:
        out.append(Problem(PLAN, 0, f"сумма фаз {total} ч", f"{EXPECT['plan_total_hours']} ч"))
    # то же число в GDD §19 и в каноне C23
    for path, label in ((GDD, "GDD §19"), (C_PROD, "канон C23")):
        t = read(path)
        if str(EXPECT["plan_total_hours"]) not in t:
            out.append(Problem(path, 0, f"{label}: нет итога {EXPECT['plan_total_hours']} ч",
                               "итог часов должен совпадать с планом"))
    return out


@check("numbers", "N3", "Константы канона определены одинаково и без противоречий")
def _n3():
    out = []
    for name, must, must_not in CONSTANTS:
        seen = False
        for p in ALL_MD:
            for n, l in enumerate(lines(p), 1):
                if re.search(must, l):
                    seen = True
                if must_not:
                    for m in re.finditer(must_not, l):
                        out.append(Problem(p, n, f"{name}: противоречащее значение «{m.group(0).strip()}»", name))
        if not seen:
            out.append(Problem(C_SYS, 0, f"{name}: определение не найдено ни в одном документе",
                               "канон должен задавать величину явно"))
    return out


# ── 6. содержательные инварианты ────────────────────────────────────────────
def gene_table():
    txt, base = section_text(GDD, "7.3")
    for hline, head, rows in tables_from_text(txt, base):
        if "Визуальное проявление" in head:
            return head, rows
    return None, []


def tower_table():
    txt, base = section_text(GDD, "6.2")
    for hline, head, rows in tables_from_text(txt, base):
        if "Контрит гены" in head:
            return head, rows
    return None, []


@check("content", "C1", "У каждого гена есть визуал и контрмера")
def _c1():
    head, rows = gene_table()
    if not head:
        return [Problem(GDD, 0, "не найдена таблица генов §7.3")]
    out = []
    vi, ci, ii = head.index("Визуальное проявление"), head.index("Контрмера (id)"), head.index("id")
    real = [(n, cs) for n, cs in rows if len(cs) > max(vi, ci) and re.search(r"`\w+`", cs[ii])]
    if len(real) != EXPECT["genes"]:
        out.append(Problem(GDD, 0, f"{len(real)} генов в таблице", f"{EXPECT['genes']}"))
    for n, cs in real:
        gid = cs[ii]
        if not cs[vi] or cs[vi] in "—-":
            out.append(Problem(GDD, n, f"{gid}: пустое визуальное проявление"))
        if not cs[ci] or cs[ci] in "—-":
            out.append(Problem(GDD, n, f"{gid}: пустая контрмера"))
    return out


@check("content", "C2", "Контрмеры ссылаются на существующие башни и вакцины")
def _c2():
    head, rows = gene_table()
    if not head:
        return []
    thead, trows = tower_table()
    tower_ids = {re.sub(r"[`*]", "", cs[thead.index("id")]).strip() for _, cs in trows} if thead else set()
    vac_ids = set(re.findall(r"`([a-z_]+)`", section_text(GDD, "10")[0]))
    known = tower_ids | vac_ids | {"biopsy"}
    ci, ii = head.index("Контрмера (id)"), head.index("id")
    out = []
    for n, cs in rows:
        if len(cs) <= ci:
            continue
        for ref in re.findall(r"`([a-z_]+)(?:\.[a-z0-9]+)?`", cs[ci]):
            if ref.startswith(("action", "mode", "upgrade")):
                continue
            if ref not in known:
                out.append(Problem(GDD, n, f"{cs[ii]}: контрмера `{ref}` не существует",
                                   "башня, вакцина или действие из §6/§10"))
    return out


@check("content", "C3", "Каждый ген присутствует в арт-таблице и легенде мокапа")
def _c3():
    head, rows = gene_table()
    if not head:
        return []
    ii = head.index("id")
    gene_ids = [re.sub(r"[`*]", "", cs[ii]).strip() for _, cs in rows if len(cs) > ii]
    gene_ids = [g for g in gene_ids if re.fullmatch(r"[a-z_]+", g)]
    art, svg = read(ART), ""
    pe = os.path.join(MOCKUPS, "phenotype-encoding.svg")
    if os.path.exists(pe):
        svg = read(pe)
    out = []
    for g in gene_ids:
        if g not in art:
            out.append(Problem(ART, 0, f"ген {g} отсутствует в ANTIGEN_ART.md"))
        if svg and g not in svg:
            out.append(Problem(pe, 0, f"ген {g} отсутствует в легенде phenotype-encoding.svg"))
    return out


@check("content", "C4", "У каждой башни заполнены «контрит» и «контрится»")
def _c4():
    head, rows = tower_table()
    if not head:
        return [Problem(GDD, 0, "не найдена таблица башен §6.2")]
    out = []
    ai, bi, ii = head.index("Контрит гены"), head.index("Контрится генами"), head.index("id")
    real = [(n, cs) for n, cs in rows if len(cs) > max(ai, bi) and re.search(r"`\w+`", cs[ii])]
    if len(real) != EXPECT["towers"]:
        out.append(Problem(GDD, 0, f"{len(real)} башен в таблице", f"{EXPECT['towers']}"))
    for n, cs in real:
        for col, idx in (("контрит", ai), ("контрится", bi)):
            if not cs[idx] or cs[idx] in "—-":
                out.append(Problem(GDD, n, f"{cs[ii]}: пустое «{col}»"))
    return out


# ── 7. тексты для игроков ───────────────────────────────────────────────────
@check("player-text", "T1", "Нет слов «ИИ», «нейросеть» и т. п. в текстах для игроков")
def _t1():
    out = []
    for sec in PLAYER_TEXT_SECTIONS:
        txt, base = section_text(GDD, sec)
        for i, l in enumerate(txt.split("\n"), base):
            if any(mk in l for mk in META_MARKERS):
                continue
            for pat, human in FORBIDDEN:
                if re.search(pat, l):
                    out.append(Problem(GDD, i, f"§{sec}: {human} в тексте для игроков",
                                       "продаём глагол: «патогены эволюционируют»"))
    return out


# ── 8. мокапы ───────────────────────────────────────────────────────────────
@check("svg", "S1", "SVG-мокапы валидны и без внешних ссылок")
def _s1():
    if not os.path.isdir(MOCKUPS):
        return [Problem(MOCKUPS, 0, "нет каталога мокапов")]
    files = sorted(f for f in os.listdir(MOCKUPS) if f.endswith(".svg"))
    out = []
    if len(files) != EXPECT["mockups"]:
        out.append(Problem(MOCKUPS, 0, f"{len(files)} SVG", f"{EXPECT['mockups']}"))
    have_xmllint = shutil.which("xmllint") is not None
    for f in files:
        p = os.path.join(MOCKUPS, f)
        t = read(p)
        size = os.path.getsize(p)
        if size > 200 * 1024:
            out.append(Problem(p, 0, f"{size // 1024} КБ", "не больше 200 КБ"))
        if "xmlns=" not in t:
            out.append(Problem(p, 0, "нет xmlns"))
        if "viewBox" not in t:
            out.append(Problem(p, 0, "нет viewBox"))
        for bad, why in (("<image", "растровая вставка"), ("<script", "скрипт"), ('href="http', "внешняя ссылка")):
            if bad in t:
                out.append(Problem(p, t[:t.index(bad)].count("\n") + 1, f"{why} ({bad})", "только векторные примитивы"))
        if have_xmllint:
            r = subprocess.run(["xmllint", "--noout", p], capture_output=True, text=True)
            if r.returncode:
                out.append(Problem(p, 0, f"невалидный XML: {r.stderr.strip().splitlines()[0][:80]}"))
    if not have_xmllint:
        raise SkipCheck("xmllint не установлен — проверка XML пропущена")
    return out


@check("svg", "S2", "Подписи башен в мокапах совпадают с §6")
def _s2():
    thead, trows = tower_table()
    if not thead:
        return []
    ri = thead.index("RU · прототип")
    proto = []
    for _, cs in trows:
        if len(cs) > ri and "**" in cs[ri]:
            proto.append(re.sub(r"[*`]", "", cs[ri]).split("·")[0].strip())
    out = []
    for f in sorted(f for f in os.listdir(MOCKUPS) if f.startswith("mockup-")):
        t = read(os.path.join(MOCKUPS, f))
        for name in proto:
            if name and name.split()[0] not in t:
                out.append(Problem(os.path.join(MOCKUPS, f), 0, f"нет подписи башни «{name}»"))
    return out


class SkipCheck(Exception):
    pass


# ── починка ─────────────────────────────────────────────────────────────────
def do_fix():
    done = []
    for script in ("retoc.py", "sync_c262.py"):
        p = os.path.join(BUILD, script)
        if os.path.exists(p):
            r = subprocess.run([sys.executable, p], capture_output=True, text=True)
            done.append(f"{script}: {(r.stdout or r.stderr).strip().splitlines()[-1] if (r.stdout or r.stderr) else 'ок'}")
    return done


# ── запуск ──────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="Проверка целостности документации «Антиген»")
    ap.add_argument("--fix", action="store_true", help="пересобрать оглавление и зеркало C26.2 перед проверкой")
    ap.add_argument("--group", help="только эти группы через запятую")
    ap.add_argument("--quiet", action="store_true", help="только итог")
    args = ap.parse_args()

    if args.fix:
        print("Починка:")
        for line in do_fix():
            print("   ", line)
        print()

    groups = set(args.group.split(",")) if args.group else None
    total, ran = 0, 0
    by_group: dict[str, list[Check]] = {}
    for c in CHECKS:
        if groups and c.group not in groups:
            continue
        try:
            c.problems = c.fn() or []
        except SkipCheck as e:
            c.skipped = str(e)
        except Exception as e:  # проверка не должна ронять прогон целиком
            c.problems = [Problem(ROOT, 0, f"проверка {c.cid} упала: {type(e).__name__}: {e}")]
        by_group.setdefault(c.group, []).append(c)
        total += len(c.problems)
        ran += 1

    for group, checks in by_group.items():
        bad = [c for c in checks if c.problems or c.skipped]
        head = f"[{group}]"
        if not args.quiet or bad:
            print(f"{head} {len(checks)} проверок, нарушений: {sum(len(c.problems) for c in checks)}")
        for c in checks:
            if c.skipped:
                print(f"  ○ {c.cid} {c.title} — пропущено: {c.skipped}")
            elif c.problems:
                print(f"  ✗ {c.cid} {c.title}")
                for p in c.problems[:12]:
                    print(p)
                if len(c.problems) > 12:
                    print(f"      … ещё {len(c.problems) - 12}")
            elif not args.quiet:
                print(f"  ✓ {c.cid} {c.title}")

    print()
    print(f"Итог: {ran} проверок, {total} нарушений.")
    print("Не проверяется автоматически: синтаксис mermaid (extract_mermaid.py + браузер), "
          "читаемость мокапов (render-svg.sh + просмотр PNG), смысловые расхождения "
          "(verify-changes-workflow.js).")
    return 1 if total else 0


if __name__ == "__main__":
    sys.exit(main())
