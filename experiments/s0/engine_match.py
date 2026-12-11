# Usage: [LOOSE=1] python3 engine_match.py <formulas-csv> <engine-markdown> <misses-json>
# Formulas of normalized length >= 4 count as "long"; LOOSE=1 also ignores braces.
"""Align Word-route formulas (ground truth, doc order) against engine markdown output."""
import csv, re, sys, json, os
LOOSE = os.environ.get('LOOSE') == '1'
def norm(s):
    s = s.replace("$", "")
    s = re.sub(r"\\(left|right|big|Big|bigg|Bigg)\b\s*", "", s)
    s = re.sub(r"\\mathrm\{([^{}]*)\}", r"\1", s)
    s = re.sub(r"\\(text|mathbf|boldsymbol|mathit)\{([^{}]*)\}", r"\2", s)
    rep = {"\\leq": "\\le", "\\geq": "\\ge", "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "\\neq": "\\ne",
           "×": "\\times", "÷": "\\div", "−": "-", "－": "-", "（": "(", "）": ")", "，": ",", "：": ":",
           "\\{": "{", "\\}": "}", "\\lvert": "|", "\\rvert": "|", "\\vert": "|", "\\mid": "|",
           "\\cdot": "·", "\\dfrac": "\\frac", "\\tfrac": "\\frac", "\\_": "_", "\\%": "%", "\\,": "", "\\;": "", "\\!": "", "\\ ": "", "~": ""}
    s = re.sub(r"\\textcircled\{(\d)\}", lambda m: "①②③④⑤⑥⑦⑧⑨"[int(m.group(1))-1], s)
    extra = {"\\leqslant": "\\le", "\\geqslant": "\\ge", "\\ldots": "…", "\\cdots": "…", "\\dots": "…", "...": "…",
             "\\ast": "*", "\\pm": "±", "\\text{，}": ",", "\\text{、}": "、", "\\circ": "°"}
    for a, b in extra.items():
        s = s.replace(a, b)
    for a, b in rep.items():
        s = s.replace(a, b)
    s = re.sub(r"\\text\{([^{}]*)\}", r"\1", s)
    s = re.sub(r"…+", "…", s)
    s = re.sub(r"\s+", "", s)
    for _ in range(3):
        s = re.sub(r"([\^_])\{([^{}])\}", r"\1\2", s)   # ^{2} -> ^2
        s = re.sub(r"\{\{([^{}]*)\}\}", r"{\1}", s)
    if LOOSE: s = s.replace('{','').replace('}','')
    return s
truth = [(r["id"], r["latex"]) for r in csv.DictReader(open(sys.argv[1], encoding="utf-8")) if r["status"] == "ok"]
text = norm(open(sys.argv[2], encoding="utf-8").read())
res = {"long": [0, 0], "short": [0, 0]}
cur, misses = 0, []
for fid, lx in truth:
    n = norm(lx)
    bucket = "long" if len(n) >= 4 else "short"
    res[bucket][1] += 1
    i = len(res['long'][1:]) and (res['long'][1] + res['short'][1])
    L = len(text); c = int(i / len(truth) * L); w = int(0.12 * L)
    pos = text.find(n, max(0, c - w), c + w)
    if pos >= 0:
        res[bucket][0] += 1
    elif bucket == "long":
        misses.append((fid, lx))
for k, (a, b) in res.items():
    print(f"{k:5s} (norm len {'>=4' if k=='long' else '<4'}): {a}/{b} = {a/b:.1%}")
json.dump(misses, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print("misses saved:", len(misses))
