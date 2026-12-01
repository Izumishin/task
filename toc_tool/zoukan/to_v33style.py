"""増刊号の行データを先方指定の形（第33巻の合同大会版）に絞る。

- ポスター（一般演題）は個別の演題を入れず、見出し行だけ残す
- 講演はセッション見出し行を入れず、演題行を並べる。
  既定は共著者全員（1人1行）。--first-only を付けると演者（筆頭）のみ
- 演題行は『　番号　表題』（全角空白1つ）
使い方: python to_v33style.py 入力rows.json 出力rows.json [--first-only]
"""
import json, re, sys
src, dst = sys.argv[1], sys.argv[2]
FIRST_ONLY = "--first-only" in sys.argv
R = json.load(open(src, encoding="utf-8"))
CODE = re.compile(r"^　　([A-Z]+\d*(?:-\d+)?)　(.*)$", re.S)
out, seen = [], set()
for r in R:
    t = r["title"]
    if r.get("header"):
        out.append(r); continue
    m = CODE.match(t)
    if m:
        code = m.group(1)
        if re.fullmatch(r"P\d{3}", code) or (FIRST_ONLY and code in seen):
            continue
        seen.add(code); out.append(dict(r, title=f"　{code}　{m.group(2)}")); continue
    if t.startswith("　　細胞外タウ"):   # 2026年：番号のない学会賞受賞講演
        out.append(dict(r, title="　日本認知症学会　学会賞受賞講演　" + t.strip("　"))); continue
    if t.startswith("　") and not r["author"] and r["page"] and 112 <= r["page"] <= 212:
        continue                          # セッション見出し行
    if t == "　　索引":
        out.append(dict(r, title="索引")); continue
    out.append(r)
json.dump(out, open(dst, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"{len(out)} 行")
