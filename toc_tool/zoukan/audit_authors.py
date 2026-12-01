"""増刊号の講演著者を点検する：抄録から著者を読み直して行データと比較し、
巻末人名索引の演者（索引は演者のみ）とも双方向に照合する。
使い方: ZK_PDF_DIR=... ZK_PDF_GLOB=... python audit_authors.py rows.json"""
import pickle, re, json, sys
sys.path.insert(0,"/home/user/task/toc_tool/zoukan"); sys.path.insert(0,"/home/user/task/toc_tool")
from abst import excel_name, nospace, ORG
import os
SP=os.environ.get("ZK_WORK","./work/")
from load import load_pages
P=load_pages()
IDX=[]; _h=None; _c=None
for _p in range(404,411):
    for _raw in P.get(_p,"").split("\n"):
        _s=re.sub(r"[\x00-\x1f]","",_raw).strip()
        if not _s or ".indb" in _s or re.fullmatch(r"\d{1,3}",_s) or _s.startswith("老年精神医学雑誌") or re.match(r"\d{4}/\d\d/\d\d",_s): continue
        if re.fullmatch(r"[あ-んA-Z]",_s): _h=_s; _c=None; continue
        if re.fullmatch(r"[A-Z0-9\-‐, 学]+,?",_s) or _s=="認":
            if _c: _c["codes"]+=[x.strip() for x in _s.replace("‐","-").split(",") if x.strip()]
            continue
        _c=dict(name=_s,codes=[],head=_h); IDX.append(_c)
R=json.load(open(sys.argv[1],encoding="utf-8"))
norm=lambda s: re.sub(r"[ 　 ]","",s or "")
SUP=re.compile(r"\d+(?:[，,]\d+)*）")
def is_name_line(s):
    core=SUP.sub("",s); core=re.sub(r"[＊\*]\d*","",core)
    toks=[t for t in re.split(r"[，,、]",core) if t.strip()]
    return (not toks) or all(len(nospace(t))<=24 and not ORG.search(t) and not re.search(r"[．。：:（）()「」]",t) for t in toks)
def authors_from(lines, start):
    """lines[start] から人名行を読み進め、所属行の手前までの著者一覧。"""
    buf=""
    for s in lines[start:]:
        s=s.strip()
        if not s: continue
        if not is_name_line(s): break
        buf+=s
    buf=SUP.sub("，",buf); buf=re.sub(r"[＊\*]\d*","",buf)
    return [excel_name(x) for x in re.split(r"[，,、]",buf) if x.strip()]
def extract(code, page, presenter):
    """抄録頁で演者名の位置を探し、そこから著者を読む。演題番号が下にある頁にも対応。"""
    lines=[l for l in P[page].replace("‐","-").split("\n")]
    key=norm(presenter)
    # 演題番号の行
    ci=[i for i,l in enumerate(lines) if re.fullmatch(rf"\s*{re.escape(code)}(\s.*)?",l)]
    cand=[i for i,l in enumerate(lines) if key and norm(l).startswith(key)]
    if not cand:   # 名前が2行に割れている場合
        cand=[i for i in range(len(lines)-1) if key and norm(lines[i]+lines[i+1]).startswith(key)]
    if not cand: return None
    c0=ci[0] if ci else 0
    i=min(cand,key=lambda j: abs(j-c0))     # 演題番号に最も近い位置の演者名
    return authors_from(lines,i)
# 演題ごとに現在の著者
from collections import OrderedDict
cur=OrderedDict()
for r in R:
    m=re.match(r"　([A-Z]+\d*(?:-\d+)?)　",r["title"])
    code=m.group(1) if m else ("AWARD" if "学会賞受賞講演" in r["title"] else None)
    if code and r["author"]: cur.setdefault(code,dict(page=r["page"],authors=[]))["authors"].append(r["author"])
diffs=[]; fails=[]
for code,v in cur.items():
    pres=v["authors"][0]
    a=extract("細胞外タウ" if code=="AWARD" else code, v["page"], pres)
    if a is None: fails.append((code,v["page"],pres)); continue
    if [norm(x) for x in a]!=[norm(x) for x in v["authors"]]: diffs.append((code,v["page"],v["authors"],a))
print("演題数:",len(cur),"／ 抽出できなかった:",fails)
print("著者が食い違う演題:",len(diffs))
for code,p,old,new in diffs: print(f"  {code} p{p}\n     現在: {old}\n     抄録: {new}")

# 索引での演者照合
code2names={}
for e in IDX:
    for c in e["codes"]: code2names.setdefault(c,[]).append(e["name"])
def latin_norm(n):  # 索引の「姓, 名」を「名 姓」へ
    if "," in n: a,b=n.split(",",1); return norm(b+a).lower()
    return norm(n).lower()
miss=[]
for code,v in cur.items():
    if code=="AWARD": continue
    pres=v["authors"][0]; names=code2names.get(code,[])
    ok=any((latin_norm(x)==norm(pres).lower()) or norm(x)==norm(pres) for x in names)
    if not ok: miss.append((code,pres,names))
print("\n索引の演者と一致しない演題:",len(miss))
for m in miss: print("  ",m)

print("\n=== 索引の山田薫 ===")
for e in IDX:
    if norm(e["name"])=="山田薫": print("  ",e)
# 逆方向：索引で講演番号を持つ人が、その演題の著者に入っているか
print("\n=== 索引にあるのに、その演題の著者に入っていない人 ===")
LECT=re.compile(r"^(CL|SL|SP-\d|IL\d|PLL\d|EL\d+|SY\d+-\d+)$")
for e in IDX:
    for c in e["codes"]:
        if LECT.match(c) and c in cur:
            nm=e["name"]; ok=any(latin_norm(nm)==norm(a).lower() or norm(nm)==norm(a) for a in cur[c]["authors"])
            if not ok: print(f"  {c}: 索引={nm} ／ 総目次={cur[c]['authors']}")
# 著者欄の読み取りが「所属以外」で止まっていないか
print("\n=== 著者欄の直後が所属らしくない演題（読み取り途中で止まった疑い）===")
for code,v in cur.items():
    page=v["page"]; lines=P[page].replace("‐","-").split("\n"); key=norm(v["authors"][0])
    cand=[i for i,l in enumerate(lines) if norm(l).startswith(key)]
    if not cand: continue
    ci=[i for i,l in enumerate(lines) if re.fullmatch(rf"\s*{re.escape(code)}(\s.*)?",l)] if code!="AWARD" else [0]
    i=min(cand,key=lambda j: abs(j-(ci[0] if ci else 0)))
    for s in lines[i:]:
        s=s.strip()
        if not s: continue
        if not is_name_line(s):
            looks_aff = bool(ORG.search(s)) or bool(re.match(r"^\d+）",s)) or s==code
            if not looks_aff: print(f"  {code} p{page}: 止まった行 → {s[:60]!r}")
            break
