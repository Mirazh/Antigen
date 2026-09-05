#!/usr/bin/env python3
"""Extract all ```mermaid blocks from docs/*.md into build/mermaid/blocks.json for browser validation."""
import re, json, glob, os

DOCS = "/Users/denissidorenko/WebstormProjects/Antigen/docs"
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "mermaid")
os.makedirs(OUT_DIR, exist_ok=True)

blocks = []
for path in sorted(glob.glob(os.path.join(DOCS, "ANTIGEN_*.md"))):
    txt = open(path, encoding="utf-8").read()
    for m in re.finditer(r"```mermaid[^\n]*\n(.*?)```", txt, flags=re.S):
        line = txt[: m.start()].count("\n") + 1
        blocks.append({"file": os.path.basename(path), "line": line, "code": m.group(1)})

json.dump(blocks, open(os.path.join(OUT_DIR, "blocks.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"{len(blocks)} mermaid blocks extracted")

html = """<!doctype html><html><head><meta charset="utf-8"><title>mermaid check</title></head><body>
<pre id="out">loading…</pre>
<script type="module">
import mermaid from 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs';
mermaid.initialize({ startOnLoad: false, securityLevel: 'loose' });
const blocks = __BLOCKS__;
const results = [];
for (const b of blocks) {
  try { await mermaid.parse(b.code); results.push({file: b.file, line: b.line, ok: true}); }
  catch (e) { results.push({file: b.file, line: b.line, ok: false, error: String(e.message || e).slice(0, 400)}); }
}
window.__results = results;
document.getElementById('out').textContent = 'DONE ' + JSON.stringify(results, null, 1);
</script></body></html>"""
html = html.replace("__BLOCKS__", json.dumps(blocks, ensure_ascii=False).replace("</", "<\\/"))
open(os.path.join(OUT_DIR, "index.html"), "w", encoding="utf-8").write(html)
print("index.html written to", OUT_DIR)
