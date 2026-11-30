"""Сглобява index.html от src/ (template.html + engine.js + app.js).
Пускане: python3 build.py
"""
from pathlib import Path

root = Path(__file__).resolve().parent
src = root / "src"
template = (src / "template.html").read_text(encoding="utf-8")
engine = (src / "engine.js").read_text(encoding="utf-8").split("if (typeof module")[0]
app = (src / "app.js").read_text(encoding="utf-8")
assert "/*ENGINE*/" in template and "/*APP*/" in template, "липсват маркерите в template.html"
html = template.replace("/*ENGINE*/", engine).replace("/*APP*/", app)
(root / "index.html").write_text(html, encoding="utf-8")
print(f"index.html: {len(html.encode('utf-8')):,} байта")
