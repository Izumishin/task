// kiyo_nagashikomi.jsx
// 紀要論文の自動組版スクリプト (Word 原稿 → 前回号の InDesign テンプレート)
//
// 使い方:
//   1. 前回号の InDesign ファイルのコピーを開く
//   2. 本文のテキストボックスを選択ツール(黒矢印)で選ぶ
//   3. このスクリプトを実行し、今回の Word 原稿(.docx)を選ぶ
//   4. 確認画面で見出しなどの判定を確かめて「流し込む」
//
// 前回号の紙面から、段落の種類ごとのスタイル・注番号の書き方・表の体裁などを
// 学習して、同じ体裁で今回の原稿を組みます。詳しくは README.md を参照。
// 対応: InDesign CS6〜2025 (Windows / Mac)

// スクリプトの版 (確認画面の題に出す。どの版で流し込んだかを確かめるため)
var SCRIPT_VERSION = "2026-12-17 見出し修正版5";

// ===== CORE BEGIN =====
// このセクションは InDesign に依存しない処理。Node.js のテスト (test/kiyo_tests.js) からも読み込む。
// bin: 1文字=1バイトのバイナリ文字列
function bcc(bin, i) { return bin.charCodeAt(i) & 0xFF; }
function u16at(bin, i) { return bcc(bin, i) | (bcc(bin, i + 1) << 8); }
function u32at(bin, i) {
  return (bcc(bin, i) | (bcc(bin, i + 1) << 8) | (bcc(bin, i + 2) << 16)) + bcc(bin, i + 3) * 16777216;
}

// --- DEFLATE 展開 (Mark Adler の puff アルゴリズムの移植) ---
function _infBits(st, n) {
  while (st.bitcnt < n) {
    // データ末尾を超えたら止める (壊れたファイルで無限ループにならないように)
    if (st.pos >= st.data.length) throw new Error("inflate: データが途中で終わっています");
    st.bitbuf |= bcc(st.data, st.pos++) << st.bitcnt;
    st.bitcnt += 8;
  }
  var val = st.bitbuf & ((1 << n) - 1);
  st.bitbuf >>>= n;
  st.bitcnt -= n;
  return val;
}

function _infConstruct(lengths, n) {
  var count = [], offs = [], symbol = [], i, len;
  for (len = 0; len <= 15; len++) count[len] = 0;
  for (i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  offs[1] = 0;
  for (len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
  for (i = 0; i < n; i++) if (lengths[i]) symbol[offs[lengths[i]]++] = i;
  // 9ビット以内の符号は表引きで一度に読めるようにする (1ビットずつ読むより大幅に速い)
  // fast[下位9ビット] = 記号 * 16 + 符号の長さ (0 は長い符号なので1ビットずつ読む)
  var fast = [], next = [], code = 0, bits, sym, L, c, r, b, k;
  for (k = 0; k < 512; k++) fast[k] = 0;
  count[0] = 0;
  for (bits = 1; bits <= 15; bits++) { code = (code + count[bits - 1]) << 1; next[bits] = code; }
  for (sym = 0; sym < n; sym++) {
    L = lengths[sym];
    if (!L) continue;
    c = next[L]++;
    if (L > 9) continue;
    r = 0;
    for (b = 0; b < L; b++) { r = (r << 1) | (c & 1); c >>= 1; }
    for (k = r; k < 512; k += (1 << L)) fast[k] = sym * 16 + L;
  }
  return { count: count, symbol: symbol, fast: fast };
}

// 表引きで1記号読む (読めなければ1ビットずつ)
function _infDecodeFast(st, h) {
  var data = st.data, e;
  while (st.bitcnt < 9 && st.pos < data.length) {
    st.bitbuf |= (data.charCodeAt(st.pos++) & 0xFF) << st.bitcnt;
    st.bitcnt += 8;
  }
  if (st.bitcnt >= 9) {
    e = h.fast[st.bitbuf & 511];
    if (e) { st.bitbuf >>>= (e & 15); st.bitcnt -= (e & 15); return e >> 4; }
  }
  return _infDecode(st, h);
}

function _infDecode(st, h) {
  var code = 0, first = 0, index = 0, len, count;
  for (len = 1; len <= 15; len++) {
    code |= _infBits(st, 1);
    count = h.count[len];
    if (code - first < count) return h.symbol[index + (code - first)];
    index += count;
    first += count;
    first <<= 1;
    code <<= 1;
  }
  throw new Error("inflate: 不正な符号");
}

var _LBASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
var _LEXT  = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
var _DBASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
var _DEXT  = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];

function _infCodes(st, lencode, distcode, out) {
  var sym, len, dist, from, k, e, n = out.length, data = st.data, dlen = data.length, lf = lencode.fast;
  for (;;) {
    // 文字/長さの記号 (よく出る短い符号はその場で表引き)
    while (st.bitcnt < 9 && st.pos < dlen) {
      st.bitbuf |= (data.charCodeAt(st.pos++) & 0xFF) << st.bitcnt;
      st.bitcnt += 8;
    }
    e = st.bitcnt >= 9 ? lf[st.bitbuf & 511] : 0;
    if (e) { st.bitbuf >>>= (e & 15); st.bitcnt -= (e & 15); sym = e >> 4; }
    else sym = _infDecode(st, lencode);
    if (sym < 256) { out[n++] = sym; }
    else if (sym === 256) return;
    else {
      sym -= 257;
      len = _LBASE[sym] + (_LEXT[sym] ? _infBits(st, _LEXT[sym]) : 0);
      sym = _infDecodeFast(st, distcode);
      dist = _DBASE[sym] + (_DEXT[sym] ? _infBits(st, _DEXT[sym]) : 0);
      from = n - dist;
      if (from < 0) throw new Error("inflate: 距離が範囲外");
      if (n > 50000000) throw new Error("inflate: 展開サイズが大きすぎます");
      for (k = 0; k < len; k++) out[n++] = out[from + k];
    }
  }
}

var _infFixedCache = null;
function _infFixedTrees() {
  if (_infFixedCache !== null) return _infFixedCache;
  var lengths = [], i;
  for (i = 0; i < 144; i++) lengths[i] = 8;
  for (; i < 256; i++) lengths[i] = 9;
  for (; i < 280; i++) lengths[i] = 7;
  for (; i < 288; i++) lengths[i] = 8;
  var lencode = _infConstruct(lengths, 288);
  lengths = [];
  for (i = 0; i < 30; i++) lengths[i] = 5;
  _infFixedCache = { lencode: lencode, distcode: _infConstruct(lengths, 30) };
  return _infFixedCache;
}

var _CLORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function _infDynamicTrees(st) {
  var hlit = _infBits(st, 5) + 257;
  var hdist = _infBits(st, 5) + 1;
  var hclen = _infBits(st, 4) + 4;
  var lengths = [], i, sym, prev, rep;
  for (i = 0; i < 19; i++) lengths[i] = 0;
  for (i = 0; i < hclen; i++) lengths[_CLORDER[i]] = _infBits(st, 3);
  var lencode = _infConstruct(lengths, 19);
  lengths = [];
  while (lengths.length < hlit + hdist) {
    sym = _infDecodeFast(st, lencode);
    if (sym < 16) lengths[lengths.length] = sym;
    else {
      prev = 0; rep = 0;
      if (sym === 16) { prev = lengths[lengths.length - 1]; rep = 3 + _infBits(st, 2); }
      else if (sym === 17) rep = 3 + _infBits(st, 3);
      else rep = 11 + _infBits(st, 7);
      while (rep--) lengths[lengths.length] = prev;
    }
  }
  var lit = lengths.slice(0, hlit);
  var dst = lengths.slice(hlit);
  return { lencode: _infConstruct(lit, hlit), distcode: _infConstruct(dst, hdist) };
}

// DEFLATE ストリーム(バイナリ文字列)を展開してバイト値の配列を返す
function inflateRaw(data) {
  var st = { data: data, pos: 0, bitbuf: 0, bitcnt: 0 };
  var out = [], bfinal, btype, len, i, trees;
  do {
    bfinal = _infBits(st, 1);
    btype = _infBits(st, 2);
    if (btype === 0) {
      // 先読みしたバイトを戻し、途中のビットは捨てる
      st.pos -= Math.floor(st.bitcnt / 8);
      st.bitbuf = 0; st.bitcnt = 0;
      len = u16at(st.data, st.pos); st.pos += 4; // len + nlen
      for (i = 0; i < len; i++) out[out.length] = bcc(st.data, st.pos++);
    } else if (btype === 1) {
      trees = _infFixedTrees();
      _infCodes(st, trees.lencode, trees.distcode, out);
    } else if (btype === 2) {
      trees = _infDynamicTrees(st);
      _infCodes(st, trees.lencode, trees.distcode, out);
    } else {
      throw new Error("inflate: 不正なブロック種別");
    }
  } while (!bfinal);
  return out;
}


// --- 文字コード変換 ---

// バイト配列を UTF-8 として厳密にデコード。不正なら null
function utf8DecodeBytes(bytes) {
  var units = [], i = 0, n = bytes.length, b, cp, extra, k;
  while (i < n) {
    b = bytes[i++];
    if (b < 0x80) { units[units.length] = b; continue; }
    if (b >= 0xC2 && b <= 0xDF) { extra = 1; cp = b & 0x1F; }
    else if (b >= 0xE0 && b <= 0xEF) { extra = 2; cp = b & 0x0F; }
    else if (b >= 0xF0 && b <= 0xF4) { extra = 3; cp = b & 0x07; }
    else return null;
    for (k = 0; k < extra; k++) {
      if (i >= n) return null;
      b = bytes[i++];
      if ((b & 0xC0) !== 0x80) return null;
      cp = (cp << 6) | (b & 0x3F);
    }
    if (cp > 0xFFFF) {
      cp -= 0x10000;
      units[units.length] = 0xD800 + (cp >> 10);
      units[units.length] = 0xDC00 + (cp & 0x3FF);
    } else units[units.length] = cp;
  }
  return unitsToString(units);
}

function unitsToString(units) {
  var parts = [], i, j, chunk = 1024, piece;
  for (i = 0; i < units.length; i += chunk) {
    try {
      parts[parts.length] = String.fromCharCode.apply(null, units.slice(i, i + chunk));
    } catch (e) {
      // apply の引数数に制限がある環境向けに1文字ずつ組み立てる
      piece = [];
      for (j = i; j < units.length && j < i + chunk; j++) piece[piece.length] = String.fromCharCode(units[j]);
      parts[parts.length] = piece.join("");
    }
  }
  return parts.join("");
}

function decodeXmlEntities(s) {
  if (s.indexOf("&") < 0) return s;
  s = s.replace(/&#x[0-9A-Fa-f]+;/g, function (m0) { return String.fromCharCode(parseInt(m0.substring(3, m0.length - 1), 16)); });
  s = s.replace(/&#[0-9]+;/g, function (m0) { return String.fromCharCode(parseInt(m0.substring(2, m0.length - 1), 10)); });
  s = s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  return s;
}


// ------------------------------------------------------------
// .docx の読み取り (本文・表・図・文末脚注/脚注・Word の見出しスタイル)
// ------------------------------------------------------------

// ZIP の中央ディレクトリを読んで、名前 → エントリ情報 の表を作る
function zipIndex(bin) {
  var i = bin.length - 22, eocd = -1;
  var stop = bin.length - 22 - 65558; if (stop < 0) stop = 0;
  for (; i >= stop; i--) {
    if (bcc(bin, i) === 0x50 && bcc(bin, i + 1) === 0x4B && bcc(bin, i + 2) === 0x05 && bcc(bin, i + 3) === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Word(.docx)ファイルではないようです (ZIP形式ではありません)");
  var n = u16at(bin, eocd + 10), ofs = u32at(bin, eocd + 16), e, idx = {};
  var method, csize, usize, nameLen, extraLen, cmtLen, localOfs, name, dataOfs;
  for (e = 0; e < n; e++) {
    if (u32at(bin, ofs) !== 0x02014B50) throw new Error("docx の中身が壊れています");
    method = u16at(bin, ofs + 10);
    csize = u32at(bin, ofs + 20);
    usize = u32at(bin, ofs + 24);
    nameLen = u16at(bin, ofs + 28);
    extraLen = u16at(bin, ofs + 30);
    cmtLen = u16at(bin, ofs + 32);
    localOfs = u32at(bin, ofs + 42);
    name = bin.substring(ofs + 46, ofs + 46 + nameLen);
    dataOfs = localOfs + 30 + u16at(bin, localOfs + 26) + u16at(bin, localOfs + 28);
    name = name.replace(/\\/g, "/").replace(/^\//, "");
    idx[name] = { method: method, csize: csize, usize: usize, dataOfs: dataOfs };
    if (!idx["\u0001" + name.toLowerCase()]) idx["\u0001" + name.toLowerCase()] = idx[name];
    ofs += 46 + nameLen + extraLen + cmtLen;
  }
  return idx;
}

// エントリをバイナリ文字列 (1文字=1バイト) で取り出す
function zipEntryBinary(bin, idx, name) {
  var ent = idx[name] || idx["\u0001" + name.toLowerCase()];
  if (!ent) return null;
  var raw = bin.substring(ent.dataOfs, ent.dataOfs + ent.csize);
  if (ent.method === 0) return raw;
  if (ent.method !== 8) throw new Error("未対応の圧縮方式: " + ent.method);
  var bytes = inflateRaw(raw), parts = [], i, j, piece, chunk = 1024;
  for (i = 0; i < bytes.length; i += chunk) {
    piece = [];
    for (j = i; j < bytes.length && j < i + chunk; j++) piece[piece.length] = String.fromCharCode(bytes[j]);
    parts[parts.length] = piece.join("");
  }
  return parts.join("");
}

// エントリを UTF-8 テキストとして取り出す
function zipEntryText(bin, idx, name) {
  var ent = idx[name] || idx["\u0001" + name.toLowerCase()];
  if (!ent) return null;
  var raw = bin.substring(ent.dataOfs, ent.dataOfs + ent.csize), bytes, k;
  if (ent.method === 8) bytes = inflateRaw(raw);
  else if (ent.method === 0) { bytes = []; for (k = 0; k < raw.length; k++) bytes[k] = bcc(raw, k); }
  else throw new Error("未対応の圧縮方式: " + ent.method);
  var s = utf8DecodeBytes(bytes);
  if (s === null) throw new Error(name + " の文字コードが不正です");
  return s;
}

function xmlAttr(tag, name) {
  var key = name + "=\"", i = tag.indexOf(key);
  if (i < 0) return null;
  var j = tag.indexOf("\"", i + key.length);
  return j < 0 ? null : decodeXmlEntities(tag.substring(i + key.length, j));
}

function _tagName(tag) {
  var end = tag.length, i = tag.indexOf(" "), j = tag.indexOf("/");
  if (i >= 0) end = i;
  if (j > 0 && j < end) end = j;
  i = tag.indexOf("\n"); if (i >= 0 && i < end) end = i;
  i = tag.indexOf("\r"); if (i >= 0 && i < end) end = i;
  i = tag.indexOf("\t"); if (i >= 0 && i < end) end = i;
  return tag.substring(0, end);
}

function _isTagEnd(ch) {
  return ch === ">" || ch === " " || ch === "/" || ch === "\t" || ch === "\r" || ch === "\n";
}

// styles.xml → { styleId: { name, basedOn, outline } }
function parseDocxStyles(xml) {
  var styles = {}, pos = 0, lt, gt, tag, name, cur = null, inRPr = 0, inPBdr = 0, inDefaults = 0;
  // 文書全体の既定 (w:docDefaults) と、既定の段落スタイル (ふつうは「標準」)
  styles.__docDefaults = { id: "__docDefaults", type: "", name: "", basedOn: null, outline: null, fmt: {}, numId: null, ilvl: null, pBdr: {} };
  styles.__defaultPara = null;
  if (!xml) return styles;
  while (true) {
    lt = xml.indexOf("<", pos); if (lt < 0) break;
    gt = xml.indexOf(">", lt); if (gt < 0) break;
    tag = xml.substring(lt + 1, gt); pos = gt + 1;
    if (tag.charAt(0) === "/") {
      if (tag === "/w:style") cur = null;
      else if (tag === "/w:rPr" && inRPr > 0) inRPr--;
      else if (tag === "/w:pBdr") inPBdr = 0;
      else if (tag === "/w:rPrDefault") { inDefaults = 0; cur = null; }
      continue;
    }
    name = _tagName(tag);
    if (name === "w:rPrDefault" && tag.charAt(tag.length - 1) !== "/") { inDefaults = 1; cur = styles.__docDefaults; continue; }
    if (name === "w:style") {
      cur = { id: xmlAttr(tag, "w:styleId") || "", type: xmlAttr(tag, "w:type") || "", name: "", basedOn: null, outline: null, fmt: {},
              numId: null, ilvl: null, pBdr: {} };
      styles[cur.id] = cur;
      if (cur.type === "paragraph" && (xmlAttr(tag, "w:default") === "1" || xmlAttr(tag, "w:default") === "true")) styles.__defaultPara = cur.id;
    } else if (cur !== null) {
      if (name === "w:name") cur.name = xmlAttr(tag, "w:val") || "";
      else if (name === "w:basedOn") cur.basedOn = xmlAttr(tag, "w:val");
      else if (name === "w:outlineLvl") cur.outline = parseInt(xmlAttr(tag, "w:val"), 10);
      else if (name === "w:numId") cur.numId = xmlAttr(tag, "w:val");
      else if (name === "w:ilvl") cur.ilvl = xmlAttr(tag, "w:val");
      else if (name === "w:rPr" && tag.charAt(tag.length - 1) !== "/") inRPr++;
      else if (inRPr > 0 || inDefaults) readRunProp(name, tag, cur.fmt);
      else if (name === "w:pBdr" && tag.charAt(tag.length - 1) !== "/") inPBdr = 1;
      else if (inPBdr && (name === "w:top" || name === "w:left" || name === "w:bottom" || name === "w:right")) {
        var bv = xmlAttr(tag, "w:val");
        cur.pBdr[name] = !!bv && bv !== "none" && bv !== "nil";
      }
    }
  }
  return styles;
}

// ---- Word の自動の箇条書き・段落番号 ----
// Word の「・」や「1.」は本文の文字ではなく、番号の設定 (numbering.xml) から Word が表示している。
// その設定を読んで、Word と同じ記号・番号を文字として段落の頭に入れる。

// numbering.xml → { abs: { 抽象番号ID: { lvls: { 段: 設定 } } }, nums: { 番号ID: { abs, ov: { 段: { start, lvl } } } } }
function parseNumbering(xml) {
  var res = { abs: {}, nums: {} }, pos = 0, lt, gt, tag, name, curAbs = null, curLvl = null, curNum = null, curOv = null, fallback = 0;
  if (!xml) return res;
  while (true) {
    lt = xml.indexOf("<", pos); if (lt < 0) break;
    gt = xml.indexOf(">", lt); if (gt < 0) break;
    tag = xml.substring(lt + 1, gt); pos = gt + 1;
    if (tag.charAt(0) === "/") {
      name = tag.substring(1);
      if (name === "w:abstractNum") curAbs = null;
      else if (name === "w:lvl") curLvl = null;
      else if (name === "w:num") curNum = null;
      else if (name === "w:lvlOverride") curOv = null;
      else if (name === "mc:Fallback") { if (fallback > 0) fallback--; }
      continue;
    }
    if (tag.charAt(0) === "?" || tag.charAt(0) === "!") continue;
    name = _tagName(tag);
    // Word 2010 以降の独自形式 (mc:Choice) と、その代わりの形式 (mc:Fallback) がある場合は、代わりの形式を使う
    if (name === "mc:Fallback") { if (tag.charAt(tag.length - 1) !== "/") fallback++; continue; }
    if (name === "w:abstractNum") { curAbs = { lvls: {} }; res.abs[xmlAttr(tag, "w:abstractNumId")] = curAbs; }
    else if (name === "w:num") { curNum = { abs: null, ov: {} }; res.nums[xmlAttr(tag, "w:numId")] = curNum; }
    else if (name === "w:abstractNumId" && curNum !== null) curNum.abs = xmlAttr(tag, "w:val");
    else if (name === "w:lvlOverride" && curNum !== null) { curOv = { start: null, lvl: null }; curNum.ov[xmlAttr(tag, "w:ilvl")] = curOv; }
    else if (name === "w:startOverride" && curOv !== null) curOv.start = parseInt(xmlAttr(tag, "w:val"), 10);
    else if (name === "w:lvl") {
      curLvl = { start: 1, fmt: "decimal", text: "", suff: "tab", restart: null, isLgl: false };
      if (curOv !== null) curOv.lvl = curLvl;
      else if (curAbs !== null) curAbs.lvls[xmlAttr(tag, "w:ilvl")] = curLvl;
    } else if (curLvl !== null) {
      if (name === "w:start") curLvl.start = parseInt(xmlAttr(tag, "w:val"), 10) || 0;
      else if (name === "w:numFmt") {
        var nf = xmlAttr(tag, "w:val");
        if (nf && (nf !== "custom" || fallback > 0)) curLvl.fmt = nf;
      }
      else if (name === "w:lvlText") curLvl.text = xmlAttr(tag, "w:val") || "";
      else if (name === "w:suff") curLvl.suff = xmlAttr(tag, "w:val") || "tab";
      else if (name === "w:lvlRestart") curLvl.restart = parseInt(xmlAttr(tag, "w:val"), 10);
      else if (name === "w:isLgl") curLvl.isLgl = _isOn(tag);
    }
  }
  return res;
}

var KANA_AIUEO = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン";
var KANA_IROHA = "イロハニホヘトチリヌルヲワカヨタレソツネナラムウヰノオクヤマケフコエテアサキユメミシヱヒモセス";
var KANJI_DIGITS = "〇一二三四五六七八九";

function _roman(n) {
  var vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
  var syms = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"], out = "", i;
  for (i = 0; i < vals.length; i++) while (n >= vals[i]) { out += syms[i]; n -= vals[i]; }
  return out;
}

function _kanjiCount(n) {
  if (n <= 0) return String(n);
  if (n >= 10000) return String(n);
  var units = ["", "十", "百", "千"], out = "", i, d, s = String(n);
  for (i = 0; i < s.length; i++) {
    d = parseInt(s.charAt(i), 10);
    var u = units[s.length - 1 - i];
    if (d === 0) continue;
    out += (d === 1 && u !== "" ? "" : KANJI_DIGITS.charAt(d)) + u;
  }
  return out;
}

// Word の番号の形式 (numFmt) で数を文字にする
function formatListNumber(n, fmt) {
  var s, i;
  if (fmt === "none" || fmt === "bullet") return "";
  if (fmt === "decimalFullWidth" || fmt === "decimalFullWidth2") return toZenDigits(String(n));
  if (fmt === "decimalZero") return n < 10 ? "0" + n : String(n);
  if (fmt === "upperLetter" || fmt === "lowerLetter") {
    var ch = String.fromCharCode(65 + ((n - 1) % 26)), rep2 = Math.floor((n - 1) / 26) + 1;
    s = ""; for (i = 0; i < rep2; i++) s += ch;
    return fmt === "lowerLetter" ? s.toLowerCase() : s;
  }
  if (fmt === "upperRoman") return _roman(n);
  if (fmt === "lowerRoman") return _roman(n).toLowerCase();
  if (fmt === "decimalEnclosedCircle" || fmt === "decimalEnclosedCircleChinese" || fmt === "ideographEnclosedCircle") {
    if (n >= 1 && n <= 20) return String.fromCharCode(0x2460 + n - 1);
    if (n >= 21 && n <= 35) return String.fromCharCode(0x3251 + n - 21);
    if (n >= 36 && n <= 50) return String.fromCharCode(0x32B1 + n - 36);
    return "(" + n + ")";
  }
  if (fmt === "decimalEnclosedParen") return n >= 1 && n <= 20 ? String.fromCharCode(0x2474 + n - 1) : "(" + n + ")";
  if (fmt === "decimalEnclosedFullstop") return n >= 1 && n <= 20 ? String.fromCharCode(0x2488 + n - 1) : n + ".";
  if (fmt === "aiueo" || fmt === "aiueoFullWidth") return KANA_AIUEO.charAt((n - 1) % KANA_AIUEO.length);
  if (fmt === "iroha" || fmt === "irohaFullWidth") return KANA_IROHA.charAt((n - 1) % KANA_IROHA.length);
  if (fmt === "ideographTraditional") return "甲乙丙丁戊己庚辛壬癸".charAt((n - 1) % 10);
  if (fmt === "ideographZodiac") return "子丑寅卯辰巳午未申酉戌亥".charAt((n - 1) % 12);
  if (fmt === "japaneseCounting" || fmt === "chineseCounting" || fmt === "chineseCountingThousand" ||
      fmt === "taiwaneseCounting" || fmt === "taiwaneseCountingThousand" || fmt === "koreanCounting") return _kanjiCount(n);
  if (fmt === "japaneseLegal") return _kanjiCount(n).split("一").join("壱").split("二").join("弐").split("三").join("参").split("十").join("拾");
  if (fmt === "ideographDigital" || fmt === "japaneseDigitalTenThousand" || fmt === "taiwaneseDigital") {
    s = String(n); var out = "";
    for (i = 0; i < s.length; i++) out += KANJI_DIGITS.charAt(parseInt(s.charAt(i), 10));
    return out;
  }
  if (fmt === "ordinal") {
    var t = n % 100, e = n % 10;
    return n + (t >= 11 && t <= 13 ? "th" : (e === 1 ? "st" : (e === 2 ? "nd" : (e === 3 ? "rd" : "th"))));
  }
  return String(n);
}

// Word の記号の箇条書きは Symbol / Wingdings 書体の特別な文字コードのことが多いので、ふつうの記号にする
var BULLET_MAP = {
  "\uF0B7": "•", "\uF06C": "●", "\uF0A7": "▪", "\uF06E": "■", "\uF0A8": "□", "\uF06F": "□", "\uF071": "❑",
  "\uF076": "◆", "\uF075": "◆", "\uF0D8": "➢", "\uF0FC": "✓", "\uF0E0": "→", "\uF0DC": "▶", "\uF0B2": "◇",
  "\uF09F": "•", "\uF0A1": "○", "\uF0FB": "✗"
};
function _mapBulletChars(t) {
  var out = "", i, ch;
  for (i = 0; i < t.length; i++) {
    ch = t.charAt(i);
    if (BULLET_MAP.hasOwnProperty(ch)) out += BULLET_MAP[ch];
    else if (ch >= "\uF000" && ch <= "\uF0FF") out += "・";
    else out += ch;
  }
  return out;
}

function createNumState(numbering) { return { nb: numbering, counters: {}, used: {} }; }

// 段落の番号・記号を1つ進めて、表示する文字を返す。番号がない段落は null
function nextListLabel(state, numId, ilvl) {
  if (!state || numId === null || numId === undefined || numId === "0") return null;
  var nb = state.nb, num = nb.nums[numId];
  if (!num) return null;
  var abs = nb.abs[num.abs];
  if (!abs) return null;
  function lvlDef(L) {
    var ov = num.ov[String(L)];
    if (ov && ov.lvl) return ov.lvl;
    return abs.lvls[String(L)] || null;
  }
  var L = parseInt(ilvl, 10) || 0, def = lvlDef(L), d;
  if (def === null) return null;
  // 番号は、同じ抽象番号を使う段落どうしで続く (Word の「番号を振り直す」は開始番号の上書きになる)
  var c = state.counters[num.abs];
  if (!c) { c = {}; state.counters[num.abs] = c; }
  var ov = num.ov[String(L)], ukey = numId + ":" + L;
  if (ov && ov.start !== null && !isNaN(ov.start) && !state.used[ukey]) c[L] = ov.start;
  else if (c[L] === undefined) c[L] = def.start;
  else c[L] = c[L] + 1;
  state.used[ukey] = true;
  // 下の段の番号は、上の段が進んだら振り直す (「振り直さない」設定の段は除く)
  for (d = L + 1; d < 9; d++) {
    var dd = lvlDef(d);
    if (dd && dd.restart === 0) continue;
    if (dd && dd.restart !== null && !isNaN(dd.restart) && L > dd.restart - 1) continue;
    c[d] = undefined;
  }
  // 番号の文字 (%1 など) を、各段の番号に置き換える (正規表現を使わずに1文字ずつ)
  var text = def.text, out = "", i, ch, lv, ldef, val;
  if (def.fmt === "bullet") return { label: _mapBulletChars(text), suff: def.suff, bullet: true };
  for (i = 0; i < text.length; i++) {
    ch = text.charAt(i);
    if (ch === "%" && i + 1 < text.length && text.charAt(i + 1) >= "1" && text.charAt(i + 1) <= "9") {
      lv = parseInt(text.charAt(i + 1), 10) - 1;
      ldef = lvlDef(lv) || def;
      val = c[lv] !== undefined ? c[lv] : ldef.start;
      out += formatListNumber(val, def.isLgl ? "decimal" : ldef.fmt);
      i++;
    } else out += ch;
  }
  return { label: out, suff: def.suff, bullet: false };
}

// 番号と本文の間: Word の「タブ」「スペース」は、全角の記号・番号の後なら詰め、半角の後なら半角スペース
function listSeparator(label, suff) {
  if (suff === "nothing" || label === "") return "";
  var last = label.charCodeAt(label.length - 1);
  return last >= 0x2460 ? "" : " ";
}

// ---- 文字の飾り (イタリック・太字・下線・上付き・下付き・圏点・取り消し線・ルビ) ----

var FMT_KINDS = [
  ["italic", "イタリック"], ["bold", "太字"], ["underline", "下線"],
  ["uDouble", "下二重線"], ["uThick", "太い下線"], ["uDotted", "下点線"], ["uDash", "下破線"],
  ["uDotDash", "下一点鎖線"], ["uDotDotDash", "下二点鎖線"], ["uWave", "下波線"], ["uWavyDouble", "下二重波線"],
  ["sup", "上付き"], ["sub", "下付き"],
  ["kenten", "圏点"], ["strike", "取り消し線"], ["dstrike", "二重取り消し線"], ["highlight", "蛍光ペン"], ["ruby", "ルビ"],
  ["small", "小さくした文字"], ["border", "囲み線 (文字)"], ["zhHans", "簡体字のフォント"], ["zhHant", "繁体字のフォント"],
  ["tcy", "縦中横"], ["ko", "ハングル (韓国語)"], ["gothic", "ゴシック体"]
];

// 中国語のフォント (日本語の原稿に混ざっていると、InDesign で字形が変わったり欠けたりするので見つけて知らせる)
var ZH_HANS_FONTS = /^(SimSun|NSimSun|SimSun-ExtB|SimHei|SimKai|SimFang|KaiTi|KaiTi_GB2312|FangSong|FangSong_GB2312|Microsoft YaHei|Microsoft YaHei UI|DengXian|STSong|STHeiti|STKaiti|STFangsong|STXihei|STZhongsong|STXinwei|STLiti|STCaiyun|STXingkai|STHupo|YouYuan|LiSu|Noto (Sans|Serif) (CJK )?SC|Source Han (Sans|Serif) (CN|SC)|Adobe (Song|Heiti|Kaiti|Fangsong) Std|\u5b8b\u4f53|\u65b0\u5b8b\u4f53|\u9ed1\u4f53|\u6977\u4f53|\u4eff\u5b8b|\u5fae\u8f6f\u96c5\u9ed1|\u7b49\u7ebf|\u534e\u6587.*)$/i;
var ZH_HANT_FONTS = /^(PMingLiU|MingLiU|PMingLiU-ExtB|MingLiU-ExtB|MingLiU_HKSCS|MingLiU_HKSCS-ExtB|DFKai-SB|Microsoft JhengHei|Microsoft JhengHei UI|Noto (Sans|Serif) (CJK )?(TC|HK)|Source Han (Sans|Serif) (TW|HK|TC)|Adobe Ming Std|\u65b0\u7d30\u660e\u9ad4|\u7d30\u660e\u9ad4|\u6a19\u6977\u9ad4|\u5fae\u8edf\u6b63\u9ed1\u9ad4)$/i;
// 韓国語のフォント
var KO_FONTS = /^(Batang|BatangChe|Gungsuh|GungsuhChe|Gulim|GulimChe|Dotum|DotumChe|Malgun Gothic|Malgun Gothic Semilight|New Gulim|Nanum.*|NanumGothic.*|NanumMyeongjo.*|Noto (Sans|Serif) (CJK )?KR|Source Han (Sans|Serif) (K|KR)|Adobe (Myungjo|Gothic) Std|Apple ?SD ?Gothic ?Neo|AppleMyungjo|AppleGothic|Un(Batang|Dotum).*|HY.*|Hancom.*|\ubc14\ud0d5.*|\uad74\ub9bc.*|\ub3cb\uc6c0.*|\uad81\uc11c.*|\ub9d1\uc740 \uace0\ub515|\ub098\ub214.*|\ud568\ucd08\ub86c.*|\ud55c\ucef4.*)$/i;
// フォント名 → "zhHans" (簡体字) / "zhHant" (繁体字) / "ko" (韓国語) / null
function zhFontKind(name) {
  var n = String(name || "").replace(/^\s+|\s+$/g, "");
  if (n === "") return null;
  if (ZH_HANT_FONTS.test(n)) return "zhHant";
  if (ZH_HANS_FONTS.test(n)) return "zhHans";
  if (KO_FONTS.test(n)) return "ko";
  return null;
}
// 日本語のゴシック体のフォント (明朝の本文の中で、ゴシックにした部分を見つける)
var GOTHIC_FONTS = /(ゴシック|ｺﾞｼｯｸ|角ゴ|丸ゴ|Gothic|メイリオ|Meiryo|Sans (CJK )?JP|Source Han Sans|源ノ角|Hiragino Kaku|Hiragino Maru|UD ?デジタル 教科書体 N-B)/i;
function isGothicFont(name) {
  var n = String(name || "");
  return n !== "" && zhFontKind(n) === null && GOTHIC_FONTS.test(n);
}

// ハングルの文字 (音節・字母)
var RE_HANGUL = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]/;
function _clearPrefix(fmt, prefix) { var k; for (k in fmt) if (fmt.hasOwnProperty(k) && k.indexOf(prefix) === 0) delete fmt[k]; }

// 下線の線種 (1つの文字に付く下線は1種類なので、付け替えるときは他の線種を消す)
var UNDERLINE_KINDS = ["underline", "uDouble", "uThick", "uDotted", "uDash", "uDotDash", "uDotDotDash", "uWave", "uWavyDouble"];
var STRIKE_KINDS = ["strike", "dstrike"];

// Word の下線の線種 (w:u の値) → 下線の種類。太さ違いは同じ種類にまとめる
// (「double」などは InDesign の古い JavaScript の予約語なので、名前はすべて引用符で囲む)
var WORD_UNDERLINE = {
  "single": "underline", "words": "underline", "double": "uDouble", "thick": "uThick",
  "dotted": "uDotted", "dottedHeavy": "uDotted",
  "dash": "uDash", "dashedHeavy": "uDash", "dashLong": "uDash", "dashLongHeavy": "uDash",
  "dotDash": "uDotDash", "dashDotHeavy": "uDotDash", "dotDotDash": "uDotDotDash", "dashDotDotHeavy": "uDotDotDash",
  "wave": "uWave", "wavyHeavy": "uWave", "wavyDouble": "uWavyDouble"
};

// その線種の文字スタイルがないときの代わり (線が消えるよりは、ふつうの下線・取り消し線にする)
var FMT_FALLBACK = {
  uDouble: "underline", uThick: "underline", uDotted: "underline", uDash: "underline", uDotDash: "underline",
  uDotDotDash: "uDotDash", uWave: "underline", uWavyDouble: "underline", dstrike: "strike"
};

function _clearKinds(fmt, kinds) { var i; for (i = 0; i < kinds.length; i++) delete fmt[kinds[i]]; }

function fmtLabel(kind) {
  var i;
  for (i = 0; i < FMT_KINDS.length; i++) if (FMT_KINDS[i][0] === kind) return FMT_KINDS[i][1];
  return kind;
}

function _isOn(tag) {
  var v = xmlAttr(tag, "w:val");
  return v === null || !(v === "0" || v === "false" || v === "off" || v === "none");
}

// <w:rPr> の中の1つのタグを読んで fmt に反映する
function readRunProp(name, tag, fmt) {
  var v;
  if (name === "w:i") { if (_isOn(tag)) fmt.italic = true; else delete fmt.italic; }
  else if (name === "w:b") { if (_isOn(tag)) fmt.bold = true; else delete fmt.bold; }
  else if (name === "w:u") {
    // 下線は1種類。「なし」はスタイルから受け継いだ下線も消す (_uOff は受け継ぎ用の目印)
    _clearKinds(fmt, UNDERLINE_KINDS);
    v = xmlAttr(tag, "w:val");
    if (_isOn(tag)) { fmt[WORD_UNDERLINE.hasOwnProperty(v) ? WORD_UNDERLINE[v] : "underline"] = true; delete fmt._uOff; }
    else fmt._uOff = 1;
  }
  else if (name === "w:strike" || name === "w:dstrike") {
    var sk = name === "w:dstrike" ? "dstrike" : "strike";
    if (_isOn(tag)) { _clearKinds(fmt, STRIKE_KINDS); fmt[sk] = true; delete fmt._sOff; }
    else { delete fmt[sk]; fmt._sOff = 1; }
  }
  else if (name === "w:em") { if (_isOn(tag)) fmt.kenten = true; else delete fmt.kenten; }
  else if (name === "w:highlight") { if (_isOn(tag)) fmt.highlight = true; else delete fmt.highlight; }
  else if (name === "w:sz") {
    // 文字の大きさ (半ポイント)。段落の中で小さくした部分を見つけるため、一時的な目印 "sz21" などで持つ
    v = parseInt(xmlAttr(tag, "w:val"), 10);
    _clearPrefix(fmt, "sz");
    if (!isNaN(v) && v > 0) fmt["sz" + v] = true;
    fmt._szSet = 1;
  }
  else if (name === "w:rFonts") {
    // 和文 (漢字・かな) に使われるフォント。w:hint="eastAsia" のときは ascii のフォントも和文に使われる
    var ea = xmlAttr(tag, "w:eastAsia");
    if (ea === null && xmlAttr(tag, "w:hint") === "eastAsia") ea = xmlAttr(tag, "w:ascii") || xmlAttr(tag, "w:hAnsi");
    if (ea !== null) {
      delete fmt.zhHans; delete fmt.zhHant; delete fmt.ko; delete fmt.gothic;
      var zk = zhFontKind(ea);
      if (zk) fmt[zk] = true;
      else if (isGothicFont(ea)) fmt.gothic = true;
      fmt._fontSet = 1;
    }
  }
  else if (name === "w:bdr") {
    // 文字の囲み線
    v = xmlAttr(tag, "w:val");
    if (v && v !== "none" && v !== "nil") fmt.border = true; else delete fmt.border;
  }
  else if (name === "w:vertAlign") {
    v = xmlAttr(tag, "w:val");
    delete fmt.sup; delete fmt.sub; delete fmt._refSup;
    if (v === "superscript") fmt.sup = true;
    else if (v === "subscript") fmt.sub = true;
  }
}

// 段落スタイルに付いた番号の設定 (基にしたスタイルも含む) → { numId, ilvl } / なければ null
function docxStyleNum(styles, id) {
  var s = styles[id], guard = 0, numId = null, ilvl = null;
  while (s && guard++ < 10) {
    if (numId === null && s.numId !== null) numId = s.numId;
    if (ilvl === null && s.ilvl !== null) ilvl = s.ilvl;
    s = s.basedOn ? styles[s.basedOn] : null;
  }
  return numId === null ? null : { numId: numId, ilvl: ilvl };
}

// Word の文字スタイル (基にしたスタイルも含む) の飾り。リンクや注番号のスタイルは飾りとして扱わない
function docxStyleFmt(styles, id) {
  var chain = [], s = styles[id], guard = 0, out = {}, i, k;
  while (s && guard++ < 10) { chain.unshift(s); s = s.basedOn ? styles[s.basedOn] : null; }
  if (chain.length === 0) return out;
  if (/hyperlink|ハイパーリンク|footnote|endnote|脚注|文末/i.test(chain[chain.length - 1].name)) return out;
  for (i = 0; i < chain.length; i++) {
    var f = chain[i].fmt, hasU = !!f._uOff, hasS = !!f._sOff, q;
    // 基にしたスタイルの大きさ・フォントは、後のスタイルで指定があれば置き換わる
    if (f._szSet) _clearPrefix(out, "sz");
    if (f._fontSet) { delete out.zhHans; delete out.zhHant; delete out.ko; delete out.gothic; out._fontSet = 1; }   // 1 (true ではない) は飾りの名前に入らない
    for (q = 0; q < UNDERLINE_KINDS.length; q++) if (f[UNDERLINE_KINDS[q]]) hasU = true;
    for (q = 0; q < STRIKE_KINDS.length; q++) if (f[STRIKE_KINDS[q]]) hasS = true;
    // 基にしたスタイルの線種は、後のスタイルの線種で置き換わる
    if (hasU) _clearKinds(out, UNDERLINE_KINDS);
    if (hasS) _clearKinds(out, STRIKE_KINDS);
    for (k in f) if (f.hasOwnProperty(k) && f[k] === true) out[k] = true;
  }
  return out;
}

// 段落スタイル (基にしたスタイルも) を順に並べる。スタイルの指定がなければ既定の段落スタイル
function _paraStyleChain(styles, id) {
  var out = [], s = (id && styles[id]) ? styles[id] : (styles.__defaultPara ? styles[styles.__defaultPara] : null), guard = 0;
  while (s && guard++ < 12) { out.push(s); s = s.basedOn ? styles[s.basedOn] : null; }
  return out;
}
function _szOf(f) {
  var k;
  for (k in f) if (f.hasOwnProperty(k) && k.indexOf("sz") === 0 && f[k] === true) return parseInt(k.substring(2), 10);
  return 0;
}
// 段落の基本の文字の大きさ (半ポイント)
function docxParaSize(styles, id) {
  var ch = _paraStyleChain(styles, id), i, v;
  for (i = 0; i < ch.length; i++) { v = _szOf(ch[i].fmt); if (v) return v; }
  v = styles.__docDefaults ? _szOf(styles.__docDefaults.fmt) : 0;
  return v || 21;
}
// 段落スタイルで指定された中国語のフォント (既定の段落スタイル「標準」と文書の既定から来るものは数えない。
// 中国語版の Word のひな形では、文書全体の既定が SimSun になっていることがあるため)
function docxParaZh(styles, id) {
  var ch = _paraStyleChain(styles, id), i, f;
  for (i = 0; i < ch.length; i++) {
    if (ch[i].id === styles.__defaultPara) return null;
    f = ch[i].fmt;
    if (f._fontSet) return f.zhHant ? "zhHant" : (f.zhHans ? "zhHans" : (f.ko ? "ko" : null));
  }
  return null;
}
// 段落の囲み罫の辺の数 (段落スタイルから)
function docxParaBorderSides(styles, id) {
  var ch = _paraStyleChain(styles, id), i, k, n;
  for (i = 0; i < ch.length; i++) {
    n = 0; var any = false;
    for (k in ch[i].pBdr) if (ch[i].pBdr.hasOwnProperty(k)) { any = true; if (ch[i].pBdr[k]) n++; }
    if (any) return n;
  }
  return 0;
}
// 文字に当てる飾り: 大きさの指定がなければ段落の基本の大きさ、フォントの指定がなければ段落スタイルの中国語のフォント
function _effRunFmt(rf, pa) {
  var o = {}, k, has = false;
  for (k in rf) if (rf.hasOwnProperty(k) && rf[k] === true) { o[k] = true; if (k.indexOf("sz") === 0) has = true; }
  if (!has && pa._baseSz) o["sz" + pa._baseSz] = true;
  if (!rf._fontSet && pa._zh) o[pa._zh] = true;
  return o;
}
// 段落の中でいちばん多い大きさより小さくした部分に「小さくした文字」の印を付け、大きさの目印は外す。
// (段落全体を小さくした注などは、注の大きさが基準になるので印は付かない。注の中でさらに小さくした部分には付く)
function _normSizeFlags(pa) {
  var list = pa.fmt, t = pa.text, cnt = {}, i, sp, k, sz, best = 0, bestN = 0, out = [];
  function spSz(x) { return _szOf(x); }
  for (i = 0; i < list.length; i++) {
    sp = list[i];
    if (sp.ruby) continue;
    sz = spSz(sp);
    if (sz) cnt[sz] = (cnt[sz] || 0) + t.substring(sp.start, sp.end).replace(/[\s　]/g, "").length;
  }
  // いちばん多い大きさ。同じ数なら段落スタイルの大きさ、それもなければ大きいほう
  var base = pa._baseSz || 0;
  for (k in cnt) if (cnt.hasOwnProperty(k)) {
    var kv = parseInt(k, 10);
    if (cnt[k] > bestN || (cnt[k] === bestN && best !== base && (kv === base || kv > best))) { bestN = cnt[k]; best = kv; }
  }
  for (i = 0; i < list.length; i++) {
    sp = list[i];
    if (sp.ruby) { out.push(sp); continue; }
    sz = spSz(sp);
    _clearPrefix(sp, "sz");
    if (sz && best && best - sz >= 1 && !sp.sup && !sp.sub && /[^\s　]/.test(t.substring(sp.start, sp.end))) sp.small = true;
    sp.key = _fmtKey(sp);
    if (sp.key === "") continue;
    var last = out.length > 0 ? out[out.length - 1] : null;
    if (last && !last.ruby && last.key === sp.key && last.end === sp.start) { last.end = sp.end; continue; }
    out.push(sp);
  }
  pa.fmt = out;
  // ハングルの文字は、フォントにかかわらず「ハングル」の印を付ける (日本語のフォントにはハングルがないことが多い)
  if (RE_HANGUL.test(t)) pa.fmt = _flagRanges(pa.fmt, hangulRanges(t), "ko");
}

// ハングルが続いている範囲 (ハングルの間の空白・記号も含める) → [{ start, end }]
function hangulRanges(t) {
  var out = [], i, st = -1, lastH = -1, c;
  for (i = 0; i <= t.length; i++) {
    c = i < t.length ? t.charAt(i) : "";
    if (c !== "" && RE_HANGUL.test(c)) { if (st < 0) st = i; lastH = i; continue; }
    // ハングルの後ろの空白・中黒・コンマなどは、次もハングルならつなげる
    if (st >= 0 && c !== "" && /[\s\u3000\u30FB\u00B7,.\-]/.test(c)) continue;
    if (st >= 0) { out.push({ start: st, end: lastH + 1 }); st = -1; }
  }
  return out;
}

// 飾りの区間の並び (重ならない) の、ranges の部分に flag を足す (区間を分けて足し、ない所は新しく作る)
function _flagRanges(list, ranges, flag) {
  var cuts = [], i, j, segs = [], rubies = [], plain = [];
  for (i = 0; i < list.length; i++) { if (list[i].ruby) rubies.push(list[i]); else plain.push(list[i]); }
  for (i = 0; i < plain.length; i++) cuts.push(plain[i].start, plain[i].end);
  for (i = 0; i < ranges.length; i++) cuts.push(ranges[i].start, ranges[i].end);
  cuts.sort(function (a, b) { return a - b; });
  var out = [];
  for (i = 0; i + 1 < cuts.length; i++) {
    var a = cuts[i], b = cuts[i + 1];
    if (b <= a) continue;
    var base = null, inR = false, sp = {}, k;
    for (j = 0; j < plain.length; j++) if (plain[j].start <= a && plain[j].end >= b) { base = plain[j]; break; }
    for (j = 0; j < ranges.length; j++) if (ranges[j].start <= a && ranges[j].end >= b) { inR = true; break; }
    if (base) for (k in base) if (base.hasOwnProperty(k) && base[k] === true) sp[k] = true;
    if (inR) sp[flag] = true;
    var key = _fmtKey(sp);
    if (key === "") continue;
    var last = out.length > 0 ? out[out.length - 1] : null;
    if (last && last.key === key && last.end === a) { last.end = b; continue; }
    sp.start = a; sp.end = b; sp.key = key;
    out.push(sp);
  }
  return out.concat(rubies);
}

// 文字スタイル (基にしたスタイルも) が上付きか
function _styleChainSup(styles, id) {
  var s = styles[id], guard = 0;
  while (s && guard++ < 10) {
    if (s.fmt.sup) return true;
    if (s.fmt.sub) return false;
    s = s.basedOn ? styles[s.basedOn] : null;
  }
  return false;
}

function _fmtKey(f) {
  var k, keys = [];
  for (k in f) if (f.hasOwnProperty(k) && f[k] === true) keys.push(k);
  keys.sort();
  return keys.join("+");
}

// 1つの区間に当てる文字スタイル (飾りが重なっているときは、上付き・下付き → 斜体 → 太字 … の順で1つ)
var FMT_PRIORITY = ["sup", "sub", "zhHans", "zhHant", "ko", "gothic", "italic", "bold", "underline", "uDouble", "uThick", "uDotted", "uDash", "uDotDash",
                    "uDotDotDash", "uWave", "uWavyDouble", "kenten", "strike", "dstrike", "highlight", "small", "border", "tcy"];

// InDesign の線の種類の名前 (日本語版・英語版) と太さから、線種を決める
function strokeKindOf(typeName, weight) {
  var t = String(typeName || "");
  if (/二重波|Double\s*Wav/i.test(t)) return "wavyDouble";
  if (/波|Wav/i.test(t)) return "wave";
  if (/二点鎖線|Dash\s*-?\s*Dot\s*-?\s*Dot|Dot\s*-?\s*Dot\s*-?\s*Dash/i.test(t)) return "dotDotDash";
  if (/鎖線|Dot\s*-?\s*Dash|Dash\s*-?\s*Dot/i.test(t)) return "dotDash";
  if (/点線|Dotted|Dots|ドット/i.test(t)) return "dotted";
  if (/破線|Dash/i.test(t)) return "dash";
  if (/二重|細\s*-\s*細|太\s*-\s*太|太\s*-\s*細|細\s*-\s*太|Thin\s*-\s*Thin|Thick\s*-\s*Thick|Thick\s*-\s*Thin|Thin\s*-\s*Thick|Double/i.test(t)) return "double";
  if (typeof weight === "number" && weight >= 1.5) return "thick";
  return "single";
}

var UNDERLINE_STROKE = { underline: "single", uDouble: "double", uThick: "thick", uDotted: "dotted", uDash: "dash",
                         uDotDash: "dotDash", uDotDotDash: "dotDotDash", uWave: "wave", uWavyDouble: "wavyDouble" };
var UNDERLINE_NAME = { uDouble: /下二重線|二重下線/, uThick: /太い?下線|下太線/, uDotted: /下点線|点線/, uDash: /下破線|破線/,
                       uDotDash: /一点鎖線/, uDotDotDash: /二点鎖線/, uWave: /下波線|波線/, uWavyDouble: /二重波/ };

// 和文の文字 (かな・漢字・全角の記号)
var RE_JA_CHAR = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

// 斜体の区間を、和文の部分と欧文の部分に分ける (和文の部分には ja を付ける)。
// 和文の書体にはイタリックがないので、和文は「和文の斜体」用の文字スタイルを当てるため
function splitJaItalic(spans, text) {
  var out = [], i, j, sp, cur, segStart, ch, cls;
  function push(a, b, c) {
    if (b <= a) return;
    var seg = _copySpan(sp);
    seg.start = a; seg.end = b;
    if (c === "ja") seg.ja = true; else delete seg.ja;
    seg.key = comboKey(seg);
    out.push(seg);
  }
  for (i = 0; i < spans.length; i++) {
    sp = spans[i];
    if (!sp.italic || sp.ruby) { out.push(sp); continue; }
    cur = null; segStart = sp.start;
    for (j = sp.start; j < sp.end; j++) {
      ch = text.charAt(j);
      cls = RE_JA_CHAR.test(ch) && ch !== "\u3000" ? "ja" : (/\s/.test(ch) || ch === "\u3000" ? null : "lat");
      if (cls === null) continue;          // 空白は前の部分に含める
      if (cur === null) cur = cls;
      else if (cls !== cur) { push(segStart, j, cur); segStart = j; cur = cls; }
    }
    push(segStart, sp.end, cur || "lat");
  }
  return out;
}

// 飾りの組み合わせの名前 ("italic+bold" / "italic+ja" / "ruby" など)。対応表の見出しになる
function comboKey(sp) {
  if (sp.ruby) return "ruby";
  var parts = [], i;
  for (i = 0; i < FMT_PRIORITY.length; i++) if (sp[FMT_PRIORITY[i]]) parts.push(FMT_PRIORITY[i]);
  if (sp.ja && sp.italic) parts.push("ja");
  return parts.join("+");
}

function comboLabel(key) {
  if (key === "ruby") return "ルビ";
  var parts = key.split("+"), out = [], i, ja = false;
  for (i = 0; i < parts.length; i++) if (parts[i] === "ja") ja = true;
  for (i = 0; i < parts.length; i++) {
    if (parts[i] === "ja") continue;
    out.push(parts[i] === "italic" && ja ? "和文の斜体" : fmtLabel(parts[i]));
  }
  return out.join("＋");
}

// 表のセルの中の飾り → [行][列] の区間の配列。
// 斜体は和文・欧文に分ける。1行目のセル全体の太字は見出し行の書式なので、表の体裁に任せて外す
// (それ以外のセル全体の下線などは、意味を持つことがあるのでそのまま残す)
function tableCellFmt(tb) {
  var out = [], r, c, list, sp, i, row, text, core;
  if (!tb.fmts) return out;
  for (r = 0; r < tb.rows.length; r++) {
    row = [];
    for (c = 0; c < tb.rows[r].length; c++) {
      text = tb.rows[r][c];
      list = [];
      var src = tb.fmts[r] && tb.fmts[r][c] ? tb.fmts[r][c] : [];
      for (i = 0; i < src.length; i++) list.push(_copySpan(src[i]));
      list = fitSpans(list, text.length);
      if (r === 0) {
        core = text.replace(/[\s　\t\r]/g, "").length;
        var kept = [];
        for (i = 0; i < list.length; i++) {
          sp = list[i];
          if (sp.bold && core > 0 && text.substring(sp.start, sp.end).replace(/[\s　\t\r]/g, "").length / core >= 0.9) {
            delete sp.bold; sp.key = _fmtKey(sp);
            if (sp.key === "") continue;
          }
          kept.push(sp);
        }
        list = kept;
      }
      row.push(splitJaItalic(list, text));
    }
    out.push(row);
  }
  return out;
}

// 組み合わせごとの数 → 飾りの種類ごとの数 (「small+bold」は small にも bold にも数える)
function kindCounts(counts) {
  var out = {}, k, parts, i;
  for (k in counts) if (counts.hasOwnProperty(k)) {
    parts = k.split("+");
    for (i = 0; i < parts.length; i++) out[parts[i]] = (out[parts[i]] || 0) + counts[k];
  }
  return out;
}

// 原稿に出てくる組み合わせごとの数 (本文・注・脚注・表の中)
function countFmtCombos(built) {
  var cnt = {}, i, j, list = [], k, r, c;
  for (i = 0; i < built.items.length; i++) {
    if (built.items[i].fmt) list = list.concat(built.items[i].fmt);
    var cf = built.items[i].cellFmt;
    if (cf) for (r = 0; r < cf.length; r++) for (c = 0; c < cf[r].length; c++) list = list.concat(cf[r][c]);
  }
  if (built.footnotes) for (i = 0; i < built.footnotes.length; i++) if (built.footnotes[i].fmt) list = list.concat(built.footnotes[i].fmt);
  for (j = 0; j < list.length; j++) { k = comboKey(list[j]); if (k !== "") cnt[k] = (cnt[k] || 0) + 1; }
  return cnt;
}

// 組み合わせに合う文字スタイルを、文字スタイルの設定から選ぶ。
// 組み合わせのすべてを満たすスタイルだけが候補。余分な設定が少ないものを優先する
function guessComboStyleNames(keys, descs) {
  var out = {}, i, j, d, key, parts, ja, ok, sc, best, bestSc;
  function has(dd, part, isJa) {
    if (part === "italic") {
      if (isJa) return (dd.skew ? 2 : 0) + (/斜体/.test(dd.name) && !/イタリック|italic/i.test(dd.name) ? 1 : 0);
      return (/Italic|Oblique/i.test(dd.fontStyle) ? 2 : 0) + (/イタリック|italic/i.test(dd.name) ? 1 : 0);
    }
    if (part === "bold") return (/Bold|Heavy|Black/i.test(dd.fontStyle) ? 2 : 0) + (/太字|ボールド|bold/i.test(dd.name) ? 1 : 0);
    if (UNDERLINE_STROKE.hasOwnProperty(part)) {
      var uk = dd.underline ? strokeKindOf(dd.uTypeName, dd.uWeight) : null;
      if (part === "underline") {
        return (uk === "single" ? 2 : 0) +
               (/下線|アンダー|underline/i.test(dd.name) && !/点線|破線|波線|二重|鎖線|太/.test(dd.name) ? 1 : 0);
      }
      return (uk === UNDERLINE_STROKE[part] ? 2 : 0) + (UNDERLINE_NAME[part].test(dd.name) ? 1 : 0);
    }
    if (part === "dstrike") {
      return (dd.strike && strokeKindOf(dd.sTypeName) === "double" ? 2 : 0) + (/二重取り?消し|二重打ち?消し/.test(dd.name) ? 1 : 0);
    }
    if (part === "sup") return (dd.position === "sup" ? 2 : 0) + (/上付/.test(dd.name) ? 1 : 0);
    if (part === "sub") return (dd.position === "sub" ? 2 : 0) + (/下付/.test(dd.name) ? 1 : 0);
    if (part === "kenten") return (dd.kenten ? 2 : 0) + (/圏点|傍点/.test(dd.name) ? 1 : 0);
    if (part === "strike") {
      return (dd.strike && strokeKindOf(dd.sTypeName) !== "double" ? 2 : 0) +
             (/取り?消し|打ち?消し|strike/i.test(dd.name) && !/二重/.test(dd.name) ? 1 : 0);
    }
    if (part === "ruby") return (dd.ruby ? 2 : 0) + (/ルビ|ruby/i.test(dd.name) ? 1 : 0);
    // 小さくした文字・囲み線は名前で選ぶ。中国語のフォントは、文字スタイルのフォントと名前で選ぶ
    if (part === "small") return (/小文字|小さ|縮小|スモール|small/i.test(dd.name) && !/上付|下付/.test(dd.name)) ? 1 : 0;
    if (part === "border") return /囲み|かこみ|枠|ボックス|border|box/i.test(dd.name) ? 1 : 0;
    if (part === "tcy") return (dd.tcy ? 2 : 0) + (/縦中横|たてちゅうよこ|tcy|tatechuyoko/i.test(dd.name) ? 1 : 0);
    if (part === "zhHans" || part === "zhHant") {
      var fk = dd.font ? zhFontKind(dd.font) : null;
      if (fk === null && dd.font) {
        if (/(Adobe Song|Adobe Heiti|Adobe Kaiti|Adobe Fangsong|Source Han (Sans|Serif) (SC|CN)|Noto (Sans|Serif) (CJK )?SC|SimSun|SimHei)/i.test(dd.font)) fk = "zhHans";
        else if (/(Adobe Ming|Source Han (Sans|Serif) (TC|TW|HK)|Noto (Sans|Serif) (CJK )?(TC|HK)|MingLiU)/i.test(dd.font)) fk = "zhHant";
      }
      var nm = part === "zhHans" ? /簡体|简体|中国語|中文|SimSun|SimHei|宋体|黑体/i : /繁体|繁體|台湾|香港|PMingLiU|MingLiU|明體/i;
      return (fk === part ? 2 : 0) + (nm.test(dd.name) ? 1 : 0);
    }
    if (part === "gothic") {
      var gf = dd.font && zhFontKind(dd.font) === null && /(ゴシック|ｺﾞｼｯｸ|角ゴ|丸ゴ|Gothic|ゴシ|メイリオ|Meiryo|Sans|源ノ角|Hiragino Kaku|Shin Go|新ゴ|見出ゴ|中ゴ|太ゴ|ゴチ)/i.test(dd.font);
      return (gf ? 2 : 0) + (/ゴシック|ゴチ|ｺﾞｼｯｸ|角ゴ|gothic/i.test(dd.name) ? 1 : 0);
    }
    if (part === "ko") {
      var kk = dd.font ? zhFontKind(dd.font) : null;
      if (kk !== "ko" && dd.font && /(Adobe Myungjo|Adobe Gothic Std|Source Han (Sans|Serif) (K|KR)|Noto (Sans|Serif) (CJK )?KR|Batang|Gulim|Dotum|Malgun|Nanum)/i.test(dd.font)) kk = "ko";
      return (kk === "ko" ? 2 : 0) + (/韓国|ハングル|朝鮮|\uD55C\uAD6D|\uD55C\uAE00|korean|Batang|Malgun|Gulim|Dotum/i.test(dd.name) ? 1 : 0);
    }
    return 0;
  }
  var ALL = FMT_PRIORITY;
  for (i = 0; i < keys.length; i++) {
    key = keys[i]; parts = key.split("+"); ja = false; best = null; bestSc = 0;
    for (j = 0; j < parts.length; j++) if (parts[j] === "ja") ja = true;
    for (var n = 0; n < descs.length; n++) {
      d = descs[n];
      if (!d.name || d.name.charAt(0) === "[") continue;
      ok = true; sc = 0;
      for (j = 0; j < parts.length; j++) {
        if (parts[j] === "ja") continue;
        var h = has(d, parts[j], ja);
        if (h === 0) { ok = false; break; }
        sc += h;
      }
      if (!ok) continue;
      // 組み合わせにない飾りを持つスタイルは減点 (イタリックに「太字のイタリック」を選ばないように)
      for (j = 0; j < ALL.length; j++) {
        if (("+" + key + "+").indexOf("+" + ALL[j] + "+") >= 0) continue;
        // 太字の文字スタイルがゴシック体のフォントで作られていることはよくあるので、ゴシックでは減点しない
        if (ALL[j] === "gothic") continue;
        if (has(d, ALL[j], false) >= 2 || (ALL[j] === "italic" && d.skew)) sc -= 2;
      }
      if (sc > bestSc) { bestSc = sc; best = d.name; }
    }
    if (best !== null) out[key] = best;
  }
  return out;
}

// 1つの区間に使う対応表の見出し。組み合わせの指定がなければ、欧文は単独の飾りで代用する
// (和文の斜体は、欧文のイタリックで代用すると字形がなくなることがあるので代用しない)
function pickFmtStyleKey(span, map) {
  var key = comboKey(span), i;
  if (map[key]) return key;
  if (span.ja && span.italic) return map["italic+ja"] ? "italic+ja" : null;
  for (i = 0; i < FMT_PRIORITY.length; i++) {
    var kd = FMT_PRIORITY[i];
    if (!span[kd]) continue;
    if (map[kd]) return kd;
    var fb = FMT_FALLBACK[kd], hop = 0;
    while (fb && hop++ < 4) { if (map[fb]) return fb; fb = FMT_FALLBACK[fb]; }
  }
  return null;
}

// 組み合わせの名前 ("uDotted+italic" など) → 区間の形 (確認画面で、代わりに使うスタイルを示すため)
function spanFromKey(key) {
  var sp = {}, parts = key.split("+"), i;
  if (key === "ruby") { sp.ruby = "x"; return sp; }
  for (i = 0; i < parts.length; i++) sp[parts[i]] = true;
  return sp;
}

// ---- 飾りの区間の位置合わせ (文字の差し込み・削除に合わせてずらす) ----

function _copySpan(sp) { var o = {}, k; for (k in sp) if (sp.hasOwnProperty(k)) o[k] = sp[k]; return o; }

// [from, to) の部分だけを取り出し、offset を引いた位置にする
function clipSpans(list, from, to, offset) {
  var out = [], i, sp;
  if (!list) return out;
  for (i = 0; i < list.length; i++) {
    if (list[i].end <= from || list[i].start >= to) continue;
    sp = _copySpan(list[i]);
    sp.start = Math.max(sp.start, from) - offset;
    sp.end = Math.min(sp.end, to) - offset;
    if (sp.end > sp.start) out.push(sp);
  }
  return out;
}

// 注番号などを差し込んだぶんずらす。marks: [{ pos (差し込む前の位置), len }]
// 区間の始まりと同じ位置に差し込んだ文字は区間の前、終わりと同じ位置なら区間の後ろに来る
function shiftSpansForMarks(list, marks) {
  var i, j, sp, a, b;
  for (i = 0; i < list.length; i++) {
    sp = list[i]; a = 0; b = 0;
    for (j = 0; j < marks.length; j++) {
      if (marks[j].pos <= sp.start) a += marks[j].len;
      if (marks[j].pos < sp.end) b += marks[j].len;
    }
    sp.start += a; sp.end += b;
  }
}

function moveSpans(list, delta) {
  var i;
  if (!list || !delta) return;
  for (i = 0; i < list.length; i++) { list[i].start += delta; list[i].end += delta; }
}

// 文字数の範囲に収め、空になった区間を除く
function fitSpans(list, len) {
  var out = [], i;
  for (i = 0; i < list.length; i++) {
    if (list[i].start < 0) list[i].start = 0;
    if (list[i].end > len) list[i].end = len;
    if (list[i].end > list[i].start) out.push(list[i]);
  }
  return out;
}

// 見出しなどの段落全体にかかった太字・斜体・下線は、段落スタイルの役目なので外す
function dropWholeParaEmphasis(list, text) {
  var out = [], i, sp, core = text.replace(/[\s　\t]/g, "").length, gcov = 0;
  // 段落のほとんど (9割以上) がゴシック体なら、見出しなどの段落スタイルの役目なので外す
  for (i = 0; i < list.length; i++) if (list[i].gothic) gcov += text.substring(list[i].start, list[i].end).replace(/[\s　\t]/g, "").length;
  if (core > 0 && gcov / core >= 0.9) {
    for (i = 0; i < list.length; i++) if (list[i].gothic) { delete list[i].gothic; list[i].key = _fmtKey(list[i]); }
  }
  for (i = 0; i < list.length; i++) {
    sp = list[i];
    if (!sp.ruby && core > 0) {
      var covered = text.substring(sp.start, sp.end).replace(/[\s　\t]/g, "").length;
      if (covered / core >= 0.9) {
        delete sp.bold; delete sp.italic; delete sp.gothic; _clearKinds(sp, UNDERLINE_KINDS);
        sp.key = _fmtKey(sp);
        if (sp.key === "") continue;
      }
    }
    if (!sp.ruby && sp.key === "") continue;
    out.push(sp);
  }
  return out;
}

// 飾りの区間を足す (直前と同じ飾りで続いていればつなげる)
function addFmtSpan(list, start, end, f) {
  if (end <= start) return;
  var key = _fmtKey(f);
  if (key === "") return;
  var last = list.length > 0 ? list[list.length - 1] : null;
  if (last && !last.ruby && last.key === key && last.end === start) { last.end = end; return; }
  var span = { start: start, end: end, key: key }, k;
  for (k in f) if (f.hasOwnProperty(k) && f[k] === true) span[k] = true;
  list.push(span);
}

// 脚注の欄から本文や表にコピーされた「番号だけの記号」の番号を決める関数 (InDesign では
// 読み込みのときに番号を聞く)。(前後の文字, "footnote"|"endnote") → 番号の文字 / null
var ORPHAN_MARK_HOOK = null;

// ---- Word の数式 (挿入 > 数式 で作ったもの = OMML) を文字にする ----
// InDesign には数式の機能がないので、1行の文字にして、下付き・上付き・イタリックは
// 文字の飾りとして当てる。縦に組んだ分数・Σ の上下の範囲・行列など、1行では
// 元の形にならない式は complex として知らせる (手で仕上げる目印)

// 数式の XML を簡単な木にする
function _ommlTree(xml) {
  var root = { name: "#root", tag: "", kids: [] }, stack = [root], pos = 0, lt, gt, tag, nm, node, cur;
  while (true) {
    lt = xml.indexOf("<", pos); if (lt < 0) break;
    gt = xml.indexOf(">", lt); if (gt < 0) break;
    cur = stack[stack.length - 1];
    if (lt > pos && (cur.name === "m:t" || cur.name === "w:t")) cur.kids.push({ name: "#text", text: decodeXmlEntities(xml.substring(pos, lt)), kids: [] });
    tag = xml.substring(lt + 1, gt); pos = gt + 1;
    if (tag.charAt(0) === "?" || tag.charAt(0) === "!") continue;
    if (tag.charAt(0) === "/") {
      nm = tag.substring(1);
      var d = stack.length - 1;
      while (d > 0 && stack[d].name !== nm) d--;
      if (d > 0) _truncArr(stack, d);
      continue;
    }
    nm = _tagName(tag);
    node = { name: nm, tag: tag, kids: [] };
    cur.kids.push(node);
    if (tag.charAt(tag.length - 1) !== "/") stack.push(node);
  }
  return root;
}

function _omKid(node, name) {
  var i;
  if (!node) return null;
  for (i = 0; i < node.kids.length; i++) if (node.kids[i].name === name) return node.kids[i];
  return null;
}
function _omKids(node, name) {
  var out = [], i;
  for (i = 0; i < node.kids.length; i++) if (node.kids[i].name === name) out.push(node.kids[i]);
  return out;
}
function _omVal(e) { return e ? xmlAttr(e.tag, "m:val") : null; }
// <m:xxxPr> の中の <m:yyy m:val="..."/> の値 (なければ null)
function _omPrVal(node, prName, name) { return _omVal(_omKid(_omKid(node, prName), name)); }
function _omText(node) {
  var s = "", i;
  if (node.name === "#text") return node.text;
  for (i = 0; i < node.kids.length; i++) s += _omText(node.kids[i]);
  return s;
}

// 二項演算子・関係記号 (前後を少し空ける)
var OM_BINOPS = "=+\u2212<>\u2264\u2265\u2260\u00D7\u00B1\u2213\u2248\u2261\u2192\u2190\u221D\u2208\u2282\u2286\u00F7\u22C5";
var OM_OPENERS = "([{\u27E8|,\u2061";
var OM_SPACE = "\u2005";   // 四分アキ (幅が固定の空き)
var OM_THIN = "\u2006";    // 六分アキ (関数名と引数の間)

// 白抜きの文字 (𝔼 など)。InDesign の書体によっては表示できないので special として知らせる
var OM_DOUBLE_STRUCK = { C: "\u2102", H: "\u210D", N: "\u2115", P: "\u2119", Q: "\u211A", R: "\u211D", Z: "\u2124" };
function _omDoubleStruck(s) {
  var out = "", i, c, cp;
  for (i = 0; i < s.length; i++) {
    c = s.charAt(i);
    if (OM_DOUBLE_STRUCK.hasOwnProperty(c)) { out += OM_DOUBLE_STRUCK[c]; continue; }
    if (c >= "A" && c <= "Z") cp = 0x1D538 + (s.charCodeAt(i) - 65);
    else if (c >= "a" && c <= "z") cp = 0x1D552 + (s.charCodeAt(i) - 97);
    else if (c >= "0" && c <= "9") cp = 0x1D7D8 + (s.charCodeAt(i) - 48);
    else { out += c; continue; }
    cp -= 0x10000;
    out += String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF));
  }
  return out;
}

// アクセント (ハットなど): 合成済みの文字があればそれを使う
var OM_ACCENT_COMBINING = { "^": "\u0302", "\u02C6": "\u0302", "~": "\u0303", "\u02DC": "\u0303", "\u00AF": "\u0304",
                            "\u02D9": "\u0307", "\u00A8": "\u0308", "\u2192": "\u20D7", "\u02C7": "\u030C" };
var OM_PRECOMPOSED = {
  "\u0302": { A: "\u00C2", E: "\u00CA", I: "\u00CE", O: "\u00D4", U: "\u00DB", a: "\u00E2", e: "\u00EA", i: "\u00EE", o: "\u00F4", u: "\u00FB",
              C: "\u0108", G: "\u011C", H: "\u0124", J: "\u0134", S: "\u015C", W: "\u0174", Y: "\u0176", Z: "\u1E90",
              c: "\u0109", g: "\u011D", h: "\u0125", j: "\u0135", s: "\u015D", w: "\u0175", y: "\u0177", z: "\u1E91" },
  "\u0303": { A: "\u00C3", N: "\u00D1", O: "\u00D5", a: "\u00E3", n: "\u00F1", o: "\u00F5", E: "\u1EBC", e: "\u1EBD", Y: "\u1EF8", y: "\u1EF9" },
  "\u0304": { A: "\u0100", E: "\u0112", I: "\u012A", O: "\u014C", U: "\u016A", a: "\u0101", e: "\u0113", i: "\u012B", o: "\u014D", u: "\u016B",
              X: "X\u0304", x: "x\u0304", Y: "\u0232", y: "\u0233" },
  "\u0307": { x: "\u1E8B", X: "\u1E8A", y: "\u1E8F", Y: "\u1E8E" },
  "\u0308": { A: "\u00C4", E: "\u00CB", I: "\u00CF", O: "\u00D6", U: "\u00DC", a: "\u00E4", e: "\u00EB", i: "\u00EF", o: "\u00F6", u: "\u00FC", y: "\u00FF", x: "\u1E8D", X: "\u1E8C" }
};

function _omNewOut() { return { text: "", spans: [], ops: 0, paren: 0, complex: false, special: false }; }

// 数式の中の括弧は、「半角括弧を全角に」の置き換えで変わらないよう、流し込む直前まで
// 別の文字 (私用領域) にしておく。unprotectMath で元に戻す
var OM_PROTECT = { "(": "\uE100", ")": "\uE101", "[": "\uE102", "]": "\uE103", "{": "\uE104", "}": "\uE105" };
var OM_UNPROTECT = { "\uE100": "(", "\uE101": ")", "\uE102": "[", "\uE103": "]", "\uE104": "{", "\uE105": "}" };
function protectMath(t) { return t.replace(/[()\[\]{}]/g, function (c) { return OM_PROTECT[c]; }); }
function unprotectMath(t) { return String(t).replace(/[\uE100-\uE105]/g, function (c) { return OM_UNPROTECT[c]; }); }

// 文字を足す (f: { italic, bold, sub, sup })
function _omEmit(out, s, f) {
  if (s === "") return;
  s = protectMath(s);
  var st = out.text.length;
  out.text += s;
  addFmtSpan(out.spans, st, out.text.length, f);
}
function _omFmt(st, italic, bold) {
  var f = {};
  if (italic) f.italic = true;
  if (bold) f.bold = true;
  if (st.script === "sub") f.sub = true;
  if (st.script === "sup") f.sup = true;
  return f;
}
// 別に作った部分 (分母など) をつなげる
function _omAppend(out, part) {
  var base = out.text.length, i, sp;
  out.text += part.text;
  for (i = 0; i < part.spans.length; i++) {
    sp = _copySpan(part.spans[i]);
    sp.start += base; sp.end += base;
    addFmtSpan(out.spans, sp.start, sp.end, sp);
  }
  if (part.complex) out.complex = true;
  if (part.special) out.special = true;
}
function _omLast(out) { return out.text.length > 0 ? out.text.charAt(out.text.length - 1) : ""; }
function _omIsSpace(c) { return c === " " || (c >= "\u2000" && c <= "\u200B"); }
// 前後の空きを除く
function _omTrim(p) {
  while (p.text.length > 0 && _omIsSpace(_omLast(p))) p.text = p.text.substring(0, p.text.length - 1);
  while (p.text.length > 0 && _omIsSpace(p.text.charAt(0))) { p.text = p.text.substring(1); moveSpans(p.spans, -1); }
  p.spans = fitSpans(p.spans, p.text.length);
}
function _omSpace(out, st) {
  var l = _omLast(out);
  if (l !== "" && !_omIsSpace(l)) _omEmit(out, OM_SPACE, _omFmt(st, false, false));
}
// 関数名 (max・log など)。前の文字との間を少し空ける
// (先読み「(?!…)」を使わない。関数名の直後が英字でないことは別に確かめる)
var RE_OM_FUNC_HEAD = /^(max|min|sup|inf|lim|log|ln|exp|sin|cos|tan|det|arg|Pr|var|Var|Cov|corr|plim)/;
var RE_OM_FUNC = { test: function (t) {
  var m = RE_OM_FUNC_HEAD.exec(t), k, len = -1;
  if (!m) return false;
  // 一致した長さは、取り出し (m[1]) を使わずに m[0] から (InDesign では取り出しが空になることがある)
  len = String(m[0]).length;
  for (k = len; k >= 2; k--) {
    if (/^(max|min|sup|inf|lim|log|ln|exp|sin|cos|tan|det|arg|Pr|var|Var|Cov|corr|plim)$/.test(t.substring(0, k)) && !/[A-Za-z]/.test(t.charAt(k))) return true;
  }
  return false;
} };

// <m:r> (数式の中の文字)
function _omRun(node, out, st) {
  var rPr = _omKid(node, "m:rPr"), wPr = _omKid(node, "w:rPr");
  var sty = _omVal(_omKid(rPr, "m:sty")), scr = _omVal(_omKid(rPr, "m:scr")), nor = !!_omKid(rPr, "m:nor");
  var txt = "", i, ts = _omKids(node, "m:t");
  for (i = 0; i < ts.length; i++) txt += _omText(ts[i]);
  if (txt === "") return;
  var italic, bold;
  if (nor) {
    // ふつうの文字として書かれた部分 (「Allowance asset」など): Word の文字の書式に従う
    var wf = {};
    if (wPr) for (i = 0; i < wPr.kids.length; i++) readRunProp(wPr.kids[i].name, wPr.kids[i].tag, wf);
    _omEmit(out, txt, _omFmt(st, !!wf.italic, !!wf.bold));
    return;
  }
  if (scr === "double-struck") { txt = _omDoubleStruck(txt); out.special = true; }
  bold = sty === "b" || sty === "bi";
  if (!st.script && RE_OM_FUNC.test(txt) && /[A-Za-z0-9\u0391-\u03C9)\]}\uE101\uE103\uE105]$/.test(_omLast(out))) {
    _omEmit(out, OM_THIN, _omFmt(st, false, false));
  }
  for (i = 0; i < txt.length; i++) {
    var c = txt.charAt(i);
    if (c === "-") c = "\u2212";   // 数式のハイフンはマイナス記号
    if (c === " ") { _omSpace(out, st); continue; }
    // 原稿で入れた細い空き (ヘアスペースなど): 空きが続くときは1つにする
    if (c >= "\u2000" && c <= "\u200B") {
      var lw = _omLast(out);
      if (lw !== "" && lw !== " " && !(lw >= "\u2000" && lw <= "\u200B")) _omEmit(out, c, _omFmt(st, false, false));
      continue;
    }
    // 文字で書かれた括弧の中の演算子は、分数の括弧を付けるかどうかの判断に数えない
    if (c === "(" || c === "[" || c === "{") out.paren++;
    else if ((c === ")" || c === "]" || c === "}") && out.paren > 0) out.paren--;
    if (c === "," && !st.script) {
      _omEmit(out, c, _omFmt(st, false, bold));
      _omEmit(out, OM_THIN, _omFmt(st, false, false));
      continue;
    }
    if (OM_BINOPS.indexOf(c) >= 0) {
      var l = _omLast(out);
      var binary = l !== "" && OM_OPENERS.indexOf(l) < 0 && OM_BINOPS.indexOf(l) < 0 && !(l === OM_SPACE && OM_BINOPS.indexOf(out.text.charAt(out.text.length - 2)) >= 0);
      if (binary && !st.script) {
        _omSpace(out, st);
        _omEmit(out, c, _omFmt(st, false, bold));
        _omEmit(out, OM_SPACE, _omFmt(st, false, false));
        if (st.level === 0 && out.paren === 0) out.ops++;
        continue;
      }
      if (binary && st.level === 0 && out.paren === 0) out.ops++;
      _omEmit(out, c, _omFmt(st, false, bold));
      continue;
    }
    // 書体: 原稿どおり。指定がなければ Word と同じく文字 (欧文・ギリシャ文字) だけイタリック
    if (sty === "p" || sty === "b" || st.upright) italic = false;
    else italic = /[A-Za-z\u0391-\u03C9]/.test(c);
    if (c >= "\uD800" && c <= "\uDBFF" && i + 1 < txt.length) { c += txt.charAt(i + 1); i++; }
    _omEmit(out, c, _omFmt(st, italic, bold));
  }
}

function _omChild(node, name, out, st) {
  var k = _omKid(node, name);
  if (k) _omNode(k, out, st);
}
function _omWith(st, changes) {
  var o = {}, k;
  for (k in st) if (st.hasOwnProperty(k)) o[k] = st[k];
  for (k in changes) if (changes.hasOwnProperty(k)) o[k] = changes[k];
  return o;
}
// 一部分を別に作る (括弧を付けるかどうかを、中に演算子があるかで決めるため)
function _omPart(node, st) {
  var p = _omNewOut();
  if (node) _omNode(node, p, _omWith(st, { level: 0 }));
  _omTrim(p);
  return p;
}
function _omWrapped(out, part, st) {
  if (part.ops === 0) { _omAppend(out, part); return; }
  _omEmit(out, "(", _omFmt(st, false, false));
  _omAppend(out, part);
  _omEmit(out, ")", _omFmt(st, false, false));
}

function _omNode(node, out, st) {
  var nm = node.name, i, k;
  if (nm === "#text") return;
  if (nm === "m:r") { _omRun(node, out, st); return; }
  if (/Pr$/.test(nm) || nm === "m:ctrlPr" || nm === "w:rPr") return;
  if (nm === "m:sSub" || nm === "m:sSup" || nm === "m:sSubSup") {
    _omChild(node, "m:e", out, st);
    if (nm !== "m:sSup") _omChild(node, "m:sub", out, _omWith(st, { script: "sub", level: st.level + 1 }));
    if (nm !== "m:sSub") _omChild(node, "m:sup", out, _omWith(st, { script: "sup", level: st.level + 1 }));
    return;
  }
  if (nm === "m:sPre") {
    _omChild(node, "m:sub", out, _omWith(st, { script: "sub", level: st.level + 1 }));
    _omChild(node, "m:sup", out, _omWith(st, { script: "sup", level: st.level + 1 }));
    _omChild(node, "m:e", out, st);
    return;
  }
  if (nm === "m:f") {
    // 分数 → 「分子/分母」。縦に組む分数は1行では元の形にならないので、別行の式なら目印を付ける
    var ftype = _omPrVal(node, "m:fPr", "m:type");
    var num = _omPart(_omKid(node, "m:num"), st), den = _omPart(_omKid(node, "m:den"), st);
    if (ftype === "noBar") { out.complex = true; }
    if (ftype !== "lin" && st.display) out.complex = true;
    _omWrapped(out, num, st);
    _omEmit(out, "/", _omFmt(st, false, false));
    _omWrapped(out, den, st);
    if (st.level === 0) out.ops++;
    return;
  }
  if (nm === "m:d") {
    // 括弧。m:val="" は「括弧なし」
    var beg = _omPrVal(node, "m:dPr", "m:begChr"), end = _omPrVal(node, "m:dPr", "m:endChr"), sep = _omPrVal(node, "m:dPr", "m:sepChr");
    if (beg === null) beg = "("; if (end === null) end = ")"; if (sep === null) sep = "|";
    var es = _omKids(node, "m:e"), inner = _omWith(st, { level: st.level + 1 });
    _omEmit(out, beg, _omFmt(st, false, false));
    for (i = 0; i < es.length; i++) {
      if (i > 0) _omEmit(out, sep, _omFmt(st, false, false));
      _omNode(es[i], out, inner);
    }
    _omEmit(out, end, _omFmt(st, false, false));
    return;
  }
  if (nm === "m:rad") {
    var deg = _omPart(_omKid(node, "m:deg"), _omWith(st, { script: "sup" }));
    if (deg.text !== "") _omAppend(out, deg);
    _omEmit(out, "\u221A", _omFmt(st, false, false));
    var rad = _omPart(_omKid(node, "m:e"), st);
    if (rad.text.length > 1) { _omEmit(out, "(", _omFmt(st, false, false)); _omAppend(out, rad); _omEmit(out, ")", _omFmt(st, false, false)); }
    else _omAppend(out, rad);
    return;
  }
  if (nm === "m:nary") {
    // Σ・∫ など。範囲は下付き・上付きにする (別行の式で上下に置く形は目印を付ける)
    var chr = _omPrVal(node, "m:naryPr", "m:chr");
    if (chr === null || chr === "") chr = "\u222B";
    var loc = _omPrVal(node, "m:naryPr", "m:limLoc");
    if (st.display && loc !== "subSup") out.complex = true;
    _omEmit(out, chr, _omFmt(st, false, false));
    _omChild(node, "m:sub", out, _omWith(st, { script: "sub", level: st.level + 1 }));
    _omChild(node, "m:sup", out, _omWith(st, { script: "sup", level: st.level + 1 }));
    var body = _omPart(_omKid(node, "m:e"), st);
    // Σ の後ろは少し空ける (Word では、Σ の対象を Σ の外に続けて書くこともある)
    _omEmit(out, OM_THIN, _omFmt(st, false, false));
    _omAppend(out, body);
    if (body.ops > 0 && st.level === 0) out.ops++;
    return;
  }
  if (nm === "m:acc") {
    var ac = _omPrVal(node, "m:accPr", "m:chr");
    if (ac === null || ac === "") ac = "\u0302";
    if (OM_ACCENT_COMBINING.hasOwnProperty(ac)) ac = OM_ACCENT_COMBINING[ac];
    var base = _omPart(_omKid(node, "m:e"), st);
    var pre = OM_PRECOMPOSED[ac];
    if (base.text.length === 1 && pre && pre.hasOwnProperty(base.text)) {
      var f0 = base.spans.length > 0 ? base.spans[0] : _omFmt(st, false, false);
      _omEmit(out, pre[base.text], f0);
    } else {
      // 合成済みの文字がないときは、組み合わせ用の記号を後ろに付ける
      _omAppend(out, base);
      _omEmit(out, ac, base.spans.length > 0 ? base.spans[base.spans.length - 1] : _omFmt(st, false, false));
      out.special = true;
      if (base.text.length > 1) out.complex = true;
    }
    return;
  }
  if (nm === "m:bar" || nm === "m:groupChr" || nm === "m:borderBox") {
    _omChild(node, "m:e", out, st);
    out.complex = true;
    return;
  }
  if (nm === "m:func") {
    _omChild(node, "m:fName", out, _omWith(st, { upright: true }));
    var arg = _omPart(_omKid(node, "m:e"), st), a0 = arg.text.charAt(0);
    if (arg.text !== "" && "([{".indexOf(a0) < 0) _omEmit(out, OM_THIN, _omFmt(st, false, false));
    _omAppend(out, arg);
    return;
  }
  if (nm === "m:limLow" || nm === "m:limUpp") {
    _omChild(node, "m:e", out, st);
    _omChild(node, "m:lim", out, _omWith(st, { script: nm === "m:limLow" ? "sub" : "sup", level: st.level + 1 }));
    if (st.display) out.complex = true;
    return;
  }
  if (nm === "m:eqArr") {
    var rows = _omKids(node, "m:e");
    for (i = 0; i < rows.length; i++) {
      if (i > 0) _omEmit(out, "\n", {});
      _omNode(rows[i], out, st);
    }
    out.complex = true;
    return;
  }
  if (nm === "m:m") {
    var mrs = _omKids(node, "m:mr"), cells;
    _omEmit(out, "[", _omFmt(st, false, false));
    for (i = 0; i < mrs.length; i++) {
      if (i > 0) _omEmit(out, ";" + OM_SPACE, _omFmt(st, false, false));
      cells = _omKids(mrs[i], "m:e");
      for (k = 0; k < cells.length; k++) {
        if (k > 0) _omEmit(out, "," + OM_SPACE, _omFmt(st, false, false));
        _omNode(cells[k], out, st);
      }
    }
    _omEmit(out, "]", _omFmt(st, false, false));
    out.complex = true;
    return;
  }
  // そのほか (m:e, m:box, m:phant など): 中身をそのまま
  for (i = 0; i < node.kids.length; i++) _omNode(node.kids[i], out, st);
}

// ---- Word の EQ フィールド (一太郎などから変換した原稿のルビ・縦中横) ----
// 一太郎の原稿を docx にすると、ルビは「eq \o\al(\s\up 9(ルビ),親文字)」、
// 縦組みの縦中横の2桁の数字は「eq \o(\s\do5(４),\s\do-5(９))」のような Word のフィールドの命令になる。
// Word は命令から文字を組み立てて表示するので、ファイルには表示される文字が入っていない。
// 命令を読んで、文字とルビ・縦中横を取り出す。
// 戻り値: { text, ruby: [{ start, end, text }], tcy: [{ start, end }], other: 読み方の分からない命令の数 }
function parseEqField(instr) {
  var s = String(instr), i = 0, n;
  s = s.replace(/^\s*eq\s*/i, "");
  // 書式の指定 (\* jc2 \* "Font:…" \* hps10 など) は文字ではないので除く
  s = s.replace(/\\\*\s*("[^"]*"|[^\s\\(]+)\s*/g, "");
  n = s.length;
  function readText(stops) {
    var out = "", c, d;
    while (i < n) {
      c = s.charAt(i);
      if (c === "\\") {
        d = s.charAt(i + 1);
        if (d === "(" || d === ")" || d === "," || d === "\\") { out += d; i += 2; continue; }
        return out;
      }
      if (stops.indexOf(c) >= 0) return out;
      out += c; i++;
    }
    return out;
  }
  function parseItems(stops) {
    var items = [], t, c;
    while (i < n) {
      c = s.charAt(i);
      if (stops.indexOf(c) >= 0) break;
      if (c === "\\" && /[A-Za-z]/.test(s.charAt(i + 1))) { items.push(parseCmd()); continue; }
      t = readText(stops);
      if (t !== "") items.push({ text: t });
      else i++;   // 読めない記号は飛ばす
    }
    return items;
  }
  function parseCmd() {
    var name = s.charAt(i + 1).toLowerCase(), sw = [], args = [], j, nm, num;
    i += 2;
    while (i < n) {
      while (i < n && s.charAt(i) === " ") i++;
      if (s.charAt(i) === "\\" && /[A-Za-z]/.test(s.charAt(i + 1))) {
        j = i + 1; nm = "";
        while (j < n && /[A-Za-z]/.test(s.charAt(j))) { nm += s.charAt(j); j++; }
        while (j < n && s.charAt(j) === " ") j++;
        num = "";
        while (j < n && /[\-0-9]/.test(s.charAt(j))) { num += s.charAt(j); j++; }
        sw.push({ name: nm.toLowerCase(), num: num === "" ? null : parseInt(num, 10) });
        i = j;
        continue;
      }
      break;
    }
    if (s.charAt(i) === "(") {
      i++;
      while (i < n) {
        args.push(parseItems(",)"));
        if (s.charAt(i) === ",") { i++; continue; }
        if (s.charAt(i) === ")") i++;
        break;
      }
    }
    return { cmd: name, sw: sw, args: args };
  }
  var items = parseItems(""), out = { text: "", ruby: [], tcy: [], other: 0 };
  function textOf(list) {
    var t = "", k;
    for (k = 0; k < list.length; k++) {
      if (list[k].text !== undefined) t += list[k].text;
      else { var a; for (a = 0; a < list[k].args.length; a++) t += textOf(list[k].args[a]); }
    }
    return t;
  }
  function isShift(node, dir) {
    var k;
    if (!node || node.cmd !== "s") return false;
    for (k = 0; k < node.sw.length; k++) if (node.sw[k].name === dir || (!dir && (node.sw[k].name === "up" || node.sw[k].name === "do"))) return true;
    return false;
  }
  function walk(list) {
    var k, nd, a, st;
    for (k = 0; k < list.length; k++) {
      nd = list[k];
      if (nd.text !== undefined) { out.text += nd.text; continue; }
      if (nd.cmd === "o" && nd.args.length === 2 && nd.args[0].length === 1 && isShift(nd.args[0][0], "up")) {
        // ルビ: \o\al(\s\up 9(ルビ),親文字)
        st = out.text.length;
        walk(nd.args[1]);
        var rt = textOf(nd.args[0][0].args.length > 0 ? nd.args[0][0].args[0] : []);
        if (out.text.length > st && rt !== "") out.ruby.push({ start: st, end: out.text.length, text: rt });
        continue;
      }
      if (nd.cmd === "o" && nd.args.length >= 2) {
        var allShift = true;
        for (a = 0; a < nd.args.length; a++) if (!(nd.args[a].length === 1 && isShift(nd.args[a][0], null))) allShift = false;
        if (allShift) {
          // 2つの文字を上下に重ねたもの (縦組みの縦中横の数字): 並べて縦中横にする
          st = out.text.length;
          for (a = 0; a < nd.args.length; a++) walk(nd.args[a]);
          if (out.text.length > st) out.tcy.push({ start: st, end: out.text.length });
          continue;
        }
      }
      if (nd.cmd !== "s" && nd.cmd !== "o") out.other++;
      // そのほか: 文字だけは残す
      for (a = 0; a < nd.args.length; a++) walk(nd.args[a]);
    }
  }
  walk(items);
  return out;
}

// <m:oMath> の中身 → { text, spans, complex, special }
function ommlToText(xml, display) {
  var out = _omNewOut();
  _omNode(_ommlTree(xml), out, { script: null, level: 0, display: !!display, upright: false });
  _omTrim(out);
  return out;
}

// Word スタイルから見出しレベル (1〜) を求める。見出しでなければ 0
function docxHeadingLevel(styles, styleId) {
  var guard = 0, s = styles[styleId], m;
  while (s && guard++ < 10) {
    var nm = String(s.name), rest = null;
    if (nm.toLowerCase().indexOf("heading") === 0) rest = nm.substring(7);
    else if (nm.indexOf("見出し") === 0) rest = nm.substring(3);
    if (rest !== null) {
      rest = rest.replace(/^\s+/, "");
      if (/^[0-9]+$/.test(rest)) return parseInt(rest, 10);
    }
    if (s.outline !== null && !isNaN(s.outline) && s.outline < 9) return s.outline + 1;
    s = s.basedOn ? styles[s.basedOn] : null;
  }
  return 0;
}

// セルの最初と最後の空の段落を除く (一太郎などから変換した原稿では、セルの頭に空の段落が入っていることがある)
function _trimCellParas(cell) {
  var lead = 0, off = 0, k;
  while (lead < cell.paras.length - 1 && trimWS(cell.paras[lead]) === "") { off += cell.paras[lead].length + 1; lead++; }
  if (lead > 0) {
    cell.paras = cell.paras.slice(lead);
    moveSpans(cell.fmt, -off);
    cell.fmt = fitSpans(cell.fmt, 1000000);
    var keep = [];
    for (k = 0; k < cell.refs.length; k++) { cell.refs[k].pos -= off; if (cell.refs[k].pos >= 0) keep.push(cell.refs[k]); }
    cell.refs = keep;
  }
  while (cell.paras.length > 1 && trimWS(cell.paras[cell.paras.length - 1]) === "") cell.paras.pop();
}

// Word の表 (行ごとにセルの数が違う。結合したセルは1つ) → 列のそろった格子と、結合の一覧
// 戻り値: { rows, fmts, refs (行×列), merges: [{ r, c, rs (縦の数), cs (横の数) }] }
function _gridTable(t) {
  var C = t.widths.length, r, i, k, col, rows = [], fmts = [], refs = [], merges = [], openV = {}, R, F, X;
  var pad = function (n) { var q; for (q = 0; q < n; q++) { R.push(""); F.push([]); X.push([]); } };
  for (r = 0; r < t.rows.length; r++) {
    var sum = t.gridBefore[r] || 0, meta = t.metas[r] || [];
    for (i = 0; i < t.rows[r].length; i++) sum += (meta[i] && meta[i].span) || 1;
    if (sum > C) C = sum;
  }
  for (r = 0; r < t.rows.length; r++) {
    R = []; F = []; X = [];
    var gb = t.gridBefore[r] || 0, mt = t.metas[r] || [];
    pad(gb);
    col = gb;
    for (i = 0; i < t.rows[r].length; i++) {
      var m = mt[i] || { span: 1, vm: null }, sp = m.span || 1, text = t.rows[r][i];
      // 縦に結合した続きのセル (中身はふつう空): 上のセルの結合を1行のばす
      if (m.vm === "continue" && openV[col] && trimWS(text) === "") {
        openV[col].rs++;
        pad(sp);
        col += sp;
        continue;
      }
      R.push(text); F.push((t.fmts[r] && t.fmts[r][i]) || []); X.push((t.refs[r] && t.refs[r][i]) || []);
      pad(sp - 1);
      var mg = { r: r, c: col, rs: 1, cs: sp };
      for (k = col; k < col + sp; k++) openV[k] = null;
      if (m.vm === "restart" || m.vm === "continue") openV[col] = mg;
      if (sp > 1 || m.vm === "restart" || m.vm === "continue") merges.push(mg);
      col += sp;
    }
    pad(C - R.length);
    for (k = col; k < C; k++) openV[k] = null;
    rows.push(R); fmts.push(F); refs.push(X);
  }
  var out = [];
  for (k = 0; k < merges.length; k++) if (merges[k].rs > 1 || merges[k].cs > 1) out.push(merges[k]);
  return { rows: rows, fmts: fmts, refs: refs, merges: out };
}

// 本文 XML をブロック列に変換する。
// 段落: { type:"p", text, styleId, level, refs:[{pos, kind, id}], image:rId|null }
// 表  : { type:"table", rows:[[cellText, ...]], widths:[twips...] }
// 注の本文 XML (endnotes/footnotes) にも使う (collectNotes)
function parseDocxBody(xml, styles, collectNotes, onProgress, numbering) {
  var blocks = [], pos = 0, n = xml.length, lt, gt, tag, name, selfClose, closeIdx;
  var para = null, skip = 0, inTabs = 0, fallback = 0, txbx = 0;
  // 本文の段落に置いた文字ボックス (テキストボックス) の中身: 読んでいる間は、付いている段落を
  // boxSave にしまっておき、中身の段落は boxBlocks にためる。付いている段落の直後に入れる
  var boxSave = null, boxBlocks = null, boxNo = 0, pendingBoxes = [];
  // 文字ボックスと画像をまとめた図形 (表題の文字ボックス＋表・図の画像)。画像は表題の後ろに入れる
  var drawCtx = null;
  // 段落の囲み罫 (罫線で囲んだ段落)。続いている囲みの段落は1つのボックスにまとめる
  var inPBdr = 0, pBoxNo = 0, lastPBox = 0, rprChange = 0;
  // フィールド (w:fldChar の begin〜end)。EQ フィールドは命令を読んで、ルビ・縦中横の文字を取り出す
  var fieldStack = [], eqStat = { ruby: 0, tcy: 0, other: 0 };
  function addEqField(pa, f) {
    var r = parseEqField(f.instr), k, start = pa.text.length, j;
    if (r.text === "") return;
    // 文字の飾りは、その文字が書かれていた命令の部分 (w:instrText) の飾りを使う
    function fmtFor(seg) {
      for (j = 0; j < f.pieces.length; j++) if (f.pieces[j].text.indexOf(seg) >= 0) return f.pieces[j].fmt;
      return f.pieces.length > 0 ? f.pieces[f.pieces.length - 1].fmt : {};
    }
    // 区切り: ルビ・縦中横の範囲とそれ以外
    var cuts = [0, r.text.length];
    for (k = 0; k < r.ruby.length; k++) cuts.push(r.ruby[k].start, r.ruby[k].end);
    for (k = 0; k < r.tcy.length; k++) cuts.push(r.tcy[k].start, r.tcy[k].end);
    cuts.sort(function (a, b) { return a - b; });
    pa.text += r.text;
    if (/[^\s\u3000]/.test(r.text)) pa.hasText = true;
    for (k = 0; k + 1 < cuts.length; k++) {
      if (cuts[k + 1] <= cuts[k]) continue;
      var seg = r.text.substring(cuts[k], cuts[k + 1]), base = fmtFor(seg), fo = {}, kk, q, isT = false;
      for (kk in base) if (base.hasOwnProperty(kk) && base[kk] === true) fo[kk] = true;
      for (q = 0; q < r.tcy.length; q++) if (cuts[k] >= r.tcy[q].start && cuts[k + 1] <= r.tcy[q].end) isT = true;
      if (isT) fo.tcy = true;
      addFmtSpan(pa.fmt, start + cuts[k], start + cuts[k + 1], fo);
    }
    for (k = 0; k < r.ruby.length; k++) pa.fmt.push({ start: start + r.ruby[k].start, end: start + r.ruby[k].end, key: "ruby", ruby: r.ruby[k].text });
    eqStat.ruby += r.ruby.length; eqStat.tcy += r.tcy.length; eqStat.other += r.other;
  }
  var inPPr = 0, runFmt = null, inRPr = false, ruby = null, inRt = 0, pprChange = 0, mathPara = 0, mathCount = 0, orphanMarks = [];
  var numState = numbering ? createNumState(numbering) : null;

  // 自動の番号・記号を段落の頭に文字として入れ、注番号・飾りの位置をずらす
  function addListLabel(pa) {
    var numId = pa.numId, ilvl = pa.ilvl;
    if (numId === null || numId === undefined) {
      var sn = docxStyleNum(styles, pa.styleId);
      if (sn === null) return;
      numId = sn.numId;
      if (ilvl === null || ilvl === undefined) ilvl = sn.ilvl;
    }
    var lab = nextListLabel(numState, numId, ilvl === null || ilvl === undefined ? "0" : ilvl);
    if (lab === null || lab.label === "") return;
    var pre = lab.label + listSeparator(lab.label, lab.suff), k;
    pa.text = pre + pa.text;
    for (k = 0; k < pa.refs.length; k++) pa.refs[k].pos += pre.length;
    for (k = 0; k < pa.fmt.length; k++) { pa.fmt[k].start += pre.length; pa.fmt[k].end += pre.length; }
    pa.listLabel = lab.label;
    pa.isList = true;
  }
  // Word の数式を文字にして段落に足す (display = 別の行に立てた式)
  // idx: 本文の中で何番目の数式か (Word の OMaths の番号。PDF にするときに使う)
  function addMath(pa, mxml, display, idx) {
    var r = ommlToText(mxml, display), base, k, sp;
    if (idx) { if (!pa.mathIdx) pa.mathIdx = []; pa.mathIdx.push(idx); }
    if (r.text === "") return;
    if (display && pa.mathDisplay && pa.text !== "" && pa.text.charAt(pa.text.length - 1) !== "\n") pa.text += "\n";
    base = pa.text.length;
    pa.text += r.text;
    for (k = 0; k < r.spans.length; k++) { sp = r.spans[k]; addFmtSpan(pa.fmt, sp.start + base, sp.end + base, sp); }
    pa.math = (pa.math || 0) + 1;
    if (display) pa.mathDisplay = true;
    if (r.complex) { if (!pa.mathComplex) pa.mathComplex = []; pa.mathComplex.push(unprotectMath(r.text)); }
    if (r.special) pa.mathSpecial = true;
  }
  var tblStack = [], tbl = null, row = null, rowFmt = null, rowRefs = null, rowMeta = null, cell = null, grid = null;
  var notes = {}, noteId = null, noteParas = null;

  function flushPara() {
    if (para === null) return;
    _normSizeFlags(para);
    if (numState !== null) addListLabel(para);
    if (cell !== null) {
      // セルの中の段落は "\r" でつなぐので、飾りの位置もそのぶんずらして覚える
      var cellOff = 0, cq;
      for (cq = 0; cq < cell.paras.length; cq++) cellOff += cell.paras[cq].length + 1;
      for (cq = 0; cq < para.fmt.length; cq++) {
        var csp = _copySpan(para.fmt[cq]);
        csp.start += cellOff; csp.end += cellOff;
        cell.fmt.push(csp);
      }
      // 注番号の位置も、セルの文字の中の位置にして覚える
      for (cq = 0; cq < para.refs.length; cq++) {
        cell.refs.push({ pos: para.refs[cq].pos + cellOff, kind: para.refs[cq].kind, id: para.refs[cq].id, sup: para.refs[cq].sup });
      }
      cell.paras.push(para.text);
    } else if (collectNotes) {
      if (noteParas !== null) { noteParas.push(para.text); noteParas.fmt.push(para.fmt); }
    } else {
      para.level = docxHeadingLevel(styles, para.styleId);
      // 罫線で囲んだ段落 (3辺以上) は文字ボックスと同じに扱う。見出しスタイルの段落は除く
      var sides = 0, sk2;
      if (para.pBdr) { for (sk2 in para.pBdr) if (para.pBdr.hasOwnProperty(sk2) && para.pBdr[sk2]) sides++; }
      else sides = docxParaBorderSides(styles, para.styleId);
      var prevB = blocks.length > 0 ? blocks[blocks.length - 1] : null;
      if (boxBlocks === null && sides >= 3 && para.level === 0) {
        if (!(prevB && prevB.pBox && prevB.box === lastPBox)) { pBoxNo++; lastPBox = 1000 + pBoxNo; }
        para.box = lastPBox;
        para.pBox = true;
      }
      if (boxBlocks !== null) {
        para.box = boxNo;
        boxBlocks.push(para);
      } else {
        var aImgs = para.anchorImgs || [], aq;
        if (aImgs.length > 0 && !para.image && trimWS(para.text) === "") para.image = aImgs.shift();
        blocks.push(para);
        for (aq = 0; aq < aImgs.length; aq++) {
          blocks.push({ type: "p", text: "", styleId: "", level: 0, refs: [], image: aImgs[aq], fmt: [], numId: null, ilvl: null });
        }
        // この段落に付いていた文字ボックスの中身を、段落の直後に入れる
        var pb;
        for (pb = 0; pb < pendingBoxes.length; pb++) blocks.push(pendingBoxes[pb]);
        pendingBoxes = [];
      }
    }
    para = null;
  }

  var tagCount = 0;
  while (pos < n) {
    lt = xml.indexOf("<", pos); if (lt < 0) break;
    gt = xml.indexOf(">", lt); if (gt < 0) break;
    tag = xml.substring(lt + 1, gt);
    pos = gt + 1;
    if (onProgress && (++tagCount % 5000) === 0) onProgress(pos / n);
    if (tag.charAt(0) === "?" || tag.charAt(0) === "!") continue;
    if (tag.charAt(0) === "/") {
      name = tag.substring(1);
      if (name === "w:delText") { if (skip > 0) skip--; }
      else if (name === "w:tabs") { if (inTabs > 0) inTabs--; }
      else if (name === "w:pPrChange") { if (pprChange > 0) pprChange--; }
      else if (name === "w:pPr") { if (inPPr > 0) inPPr--; }
      else if (name === "w:pBdr") { inPBdr = 0; }
      else if (name === "w:rPrChange") { if (rprChange > 0) rprChange--; }
      else if (name === "w:rPr") { inRPr = false; }
      else if (name === "w:r") { runFmt = null; }
      else if (name === "w:rt") { if (inRt > 0) inRt--; }
      else if (name === "m:oMathPara") { if (mathPara > 0) mathPara--; }
      else if (name === "w:rubyBase") { if (ruby !== null && para !== null) ruby.end = para.text.length; }
      else if (name === "w:ruby") {
        if (ruby !== null && para !== null && ruby.start >= 0 && ruby.end > ruby.start && ruby.text !== "") {
          para.fmt.push({ start: ruby.start, end: ruby.end, key: "ruby", ruby: ruby.text });
        }
        ruby = null;
      }
      else if (name === "mc:Fallback") { if (fallback > 0) fallback--; }
      else if (name === "w:txbxContent") {
        if (txbx > 0) txbx--;
        else if (boxSave !== null) {
          flushPara();
          var bk;
          for (bk = 0; bk < boxBlocks.length; bk++) pendingBoxes.push(boxBlocks[bk]);
          para = boxSave.para; runFmt = boxSave.runFmt; inRPr = boxSave.inRPr; ruby = boxSave.ruby; inRt = boxSave.inRt; inPPr = boxSave.inPPr;
          boxSave = null; boxBlocks = null;
        }
      }
      else if (name === "w:drawing" && drawCtx !== null && fallback === 0 && txbx === 0) {
        drawCtx.depth--;
        if (drawCtx.depth === 0) {
          if (boxNo > drawCtx.box0 && drawCtx.imgs.length > 0) {
            var gi;
            for (gi = 0; gi < drawCtx.imgs.length; gi++) {
              pendingBoxes.push({ type: "p", text: "", styleId: "", level: 0, refs: [], image: drawCtx.imgs[gi], fmt: [], numId: null, ilvl: null, box: boxNo, groupImg: true });
            }
            if (para !== null) para.image = drawCtx.img0;
          } else if (drawCtx.anchor && drawCtx.imgs.length > 0 && para !== null) {
            // 文字のある段落に置いた (浮かせた) 画像: 段落の直後に図として入れる (flushPara で)
            if (!para.anchorImgs) para.anchorImgs = [];
            var ai;
            for (ai = 0; ai < drawCtx.imgs.length; ai++) para.anchorImgs.push(drawCtx.imgs[ai]);
            para.image = drawCtx.img0;
          }
          drawCtx = null;
        }
      }
      else if (fallback > 0 || txbx > 0) continue;
      else if (name === "w:p") flushPara();
      else if (name === "w:tc") {
        if (row !== null && cell !== null) {
          _trimCellParas(cell);
          row.push(cell.paras.join("\r"));
          if (rowFmt !== null) rowFmt.push(cell.fmt);
          if (rowRefs !== null) rowRefs.push(cell.refs);
          if (rowMeta !== null) rowMeta.push({ span: cell.span || 1, vm: cell.vm || null });
        }
        cell = null;
      }
      else if (name === "w:tr") {
        if (tbl !== null && row !== null) {
          tbl.rows.push(row); tbl.fmts.push(rowFmt || []); tbl.refs.push(rowRefs || []);
          tbl.metas.push(rowMeta || []); tbl.gridBefore.push(row.gridBefore || 0);
        }
        row = null; rowFmt = null; rowRefs = null; rowMeta = null;
      }
      else if (name === "w:tbl") {
        var done = tbl;
        // 表の中の表が終わったら、外の表の読みかけの行・セルに戻る
        if (tblStack.length > 0) {
          var outer = tblStack.pop();
          tbl = outer.tbl; row = outer.row; rowFmt = outer.rowFmt; rowRefs = outer.rowRefs; rowMeta = outer.rowMeta; cell = outer.cell; grid = outer.grid;
        } else {
          tbl = null;
        }
        if (tbl === null) {
          // 結合したセル (横・縦) を、列のそろった格子に並べ直す
          var gt = _gridTable(done);
          (boxBlocks !== null ? boxBlocks : blocks).push({ type: "table", rows: gt.rows, fmts: gt.fmts, widths: done.widths, refs: gt.refs, merges: gt.merges,
                                                          lostRefs: done.lostRefs || 0, box: boxBlocks !== null ? boxNo : 0 });
        } else {
          // 表の中の表の注は取り込めない (文字だけ親のセルに入れる)
          var lr = 0, r2, c2;
          for (r2 = 0; r2 < done.refs.length; r2++) for (c2 = 0; c2 < done.refs[r2].length; c2++) lr += done.refs[r2][c2].length;
          if (lr > 0) tbl.lostRefs = (tbl.lostRefs || 0) + lr + (done.lostRefs || 0);
        }
        if (tbl !== null && cell !== null) {
          // 表の中の表は、文字だけ親のセルに入れる
          var k, flat = [];
          for (k = 0; k < done.rows.length; k++) flat.push(done.rows[k].join("　"));
          cell.paras.push(flat.join("\r"));
        }
      }
      else if (name === "w:endnote" || name === "w:footnote") {
        if (collectNotes && noteId !== null && noteParas !== null) notes[noteId] = noteParas;
        noteId = null; noteParas = null;
      }
      continue;
    }
    name = _tagName(tag);
    selfClose = tag.charAt(tag.length - 1) === "/";
    // Word の互換用の重複データ (mc:Fallback) は読まない。
    // 本文の段落に置いた文字ボックスの中身は読む (表の中・注の中・ボックスの中のボックスは読まない)
    if (name === "mc:Fallback") { if (!selfClose) fallback++; continue; }
    if (name === "w:txbxContent") {
      if (selfClose) continue;
      if (fallback === 0 && txbx === 0 && boxSave === null && !collectNotes && tbl === null && cell === null && para !== null) {
        boxNo++;
        boxSave = { para: para, runFmt: runFmt, inRPr: inRPr, ruby: ruby, inRt: inRt, inPPr: inPPr };
        para = null; runFmt = null; inRPr = false; ruby = null; inRt = 0; inPPr = 0;
        boxBlocks = [];
      } else {
        txbx++;
      }
      continue;
    }
    if (fallback > 0 || txbx > 0) continue;
    if (name === "wp:anchor") { if (drawCtx !== null && boxSave === null) drawCtx.anchor = true; continue; }
    if (name === "w:drawing") {
      if (!selfClose) {
        if (drawCtx !== null) drawCtx.depth++;
        else if (boxSave === null && para !== null && cell === null && tbl === null && !collectNotes) drawCtx = { depth: 1, box0: boxNo, imgs: [], img0: para.image };
      }
      continue;
    }
    // フィールドの命令の文字 (EQ フィールドのルビなど)。開いているフィールドの命令につなげる
    if (name === "w:instrText") {
      if (selfClose) continue;
      closeIdx = xml.indexOf("</w:instrText>", pos);
      if (closeIdx < 0) break;
      if (fieldStack.length > 0 && para !== null) {
        var itx = decodeXmlEntities(xml.substring(pos, closeIdx)), top = fieldStack[fieldStack.length - 1];
        if (para._baseSz === undefined) { para._baseSz = docxParaSize(styles, para.styleId); para._zh = docxParaZh(styles, para.styleId); }
        top.instr += itx;
        top.pieces.push({ text: itx, fmt: runFmt !== null ? _effRunFmt(runFmt, para) : {} });
      }
      pos = closeIdx + 14;
      continue;
    }
    if (name === "w:fldChar") {
      var ftype = xmlAttr(tag, "w:fldCharType");
      if (ftype === "begin") fieldStack.push({ instr: "", pieces: [], sep: false, para: para, lenAtSep: -1 });
      else if (ftype === "separate" && fieldStack.length > 0) {
        fieldStack[fieldStack.length - 1].sep = true;
        fieldStack[fieldStack.length - 1].lenAtSep = para !== null ? para.text.length : -1;
      } else if (ftype === "end" && fieldStack.length > 0) {
        var fd = fieldStack.pop();
        // 表示される文字 (フィールドの結果) が入っていない EQ フィールドだけ、命令から文字を作る
        if (para !== null && fd.para === para && /^\s*eq\b/i.test(fd.instr) && (!fd.sep || para.text.length === fd.lenAtSep)) addEqField(para, fd);
      }
      if (!selfClose) { /* 中身はない */ }
      continue;
    }
    if (name === "w:delText") { if (!selfClose) skip++; continue; }
    if (name === "w:tabs") { if (!selfClose) inTabs++; continue; }

    if (name === "w:endnote" || name === "w:footnote") {
      var tp = xmlAttr(tag, "w:type");
      noteId = xmlAttr(tag, "w:id");
      noteParas = (tp === "separator" || tp === "continuationSeparator" || tp === "continuationNotice") ? null : [];
      if (noteParas !== null) noteParas.fmt = [];
      continue;
    }
    if (name === "w:tbl") {
      if (tbl !== null) tblStack.push({ tbl: tbl, row: row, rowFmt: rowFmt, rowRefs: rowRefs, rowMeta: rowMeta, cell: cell, grid: grid });
      tbl = { rows: [], fmts: [], widths: [], refs: [], metas: [], gridBefore: [] }; grid = tbl.widths;
      continue;
    }
    if (name === "w:gridCol") { if (grid !== null) grid.push(parseInt(xmlAttr(tag, "w:w"), 10) || 0); continue; }
    if (name === "w:tr") { row = []; rowFmt = []; rowRefs = []; rowMeta = []; continue; }
    if (name === "w:tc") { cell = { paras: [], fmt: [], refs: [], span: 1, vm: null }; continue; }
    // セルの結合 (横: w:gridSpan、縦: w:vMerge) と、行の前の空き (w:gridBefore)
    if (para === null && cell !== null && name === "w:gridSpan") { cell.span = parseInt(xmlAttr(tag, "w:val"), 10) || 1; continue; }
    if (para === null && cell !== null && name === "w:vMerge") { cell.vm = xmlAttr(tag, "w:val") === "restart" ? "restart" : "continue"; continue; }
    if (para === null && cell === null && row !== null && name === "w:gridBefore") { row.gridBefore = parseInt(xmlAttr(tag, "w:val"), 10) || 0; continue; }
    if (name === "w:p") {
      para = { type: "p", text: "", styleId: "", level: 0, refs: [], image: null, fmt: [], numId: null, ilvl: null };
      if (selfClose) flushPara();
      continue;
    }
    if (para === null) continue;
    // Word の数式 (別の行に立てた式は m:oMathPara で囲まれている)
    if (name === "m:oMathPara") { if (!selfClose) mathPara++; continue; }
    if (name === "m:oMath") {
      if (selfClose) continue;
      closeIdx = xml.indexOf("</m:oMath>", pos);
      if (closeIdx < 0) break;
      // Word の本文の数式の番号 (文字ボックスの中の数式は Word では別に数えるので、番号を付けない)
      var inMain = !collectNotes && boxSave === null;
      if (inMain) mathCount++;
      if (skip === 0) addMath(para, xml.substring(pos, closeIdx), mathPara > 0, inMain ? mathCount : 0);
      pos = closeIdx + 10;
      continue;
    }
    // 段落記号の書式 (<w:pPr> の中の <w:rPr>) は文字の飾りではない
    if (name === "w:pPr") { if (!selfClose) inPPr++; continue; }
    if (inPPr > 0) {
      // 変更履歴の「変更前の書式」(w:pPrChange) は読まない
      if (name === "w:pPrChange") { if (!selfClose) pprChange++; continue; }
      if (pprChange > 0) continue;
      if (name === "w:pStyle") para.styleId = xmlAttr(tag, "w:val") || "";
      else if (name === "w:pBdr") { para.pBdr = {}; if (!selfClose) inPBdr = 1; }
      else if (inPBdr && (name === "w:top" || name === "w:left" || name === "w:bottom" || name === "w:right")) {
        var pbv = xmlAttr(tag, "w:val");
        para.pBdr[name] = !!pbv && pbv !== "none" && pbv !== "nil";
      }
      else if (name === "w:numId") para.numId = xmlAttr(tag, "w:val");
      else if (name === "w:ilvl") para.ilvl = xmlAttr(tag, "w:val");
      continue;
    }
    if (name === "w:r") { runFmt = {}; continue; }
    if (name === "w:rPr") { inRPr = !selfClose; continue; }
    // 変更履歴の「変更前の書式」(w:rPrChange) は読まない
    if (name === "w:rPrChange") { if (!selfClose) rprChange++; continue; }
    if (rprChange > 0) continue;
    if (inRPr && runFmt !== null) {
      if (name === "w:rStyle") {
        var rsid = xmlAttr(tag, "w:val"), sf = docxStyleFmt(styles, rsid), sk;
        for (sk in sf) if (sf.hasOwnProperty(sk)) runFmt[sk] = sf[sk];
        // 注番号の文字スタイルは飾りとしては使わないが、上付きかどうかは覚えておく
        if (_styleChainSup(styles, rsid)) runFmt._refSup = 1;
      } else {
        readRunProp(name, tag, runFmt);
      }
      continue;
    }
    if (name === "w:ruby") { ruby = { text: "", start: -1, end: -1 }; continue; }
    if (name === "w:rt") { if (!selfClose) inRt++; continue; }
    if (name === "w:rubyBase") { if (ruby !== null) ruby.start = para.text.length; continue; }
    if (name === "w:t" && !selfClose) {
      closeIdx = xml.indexOf("</w:t>", pos);
      if (closeIdx < 0) break;
      if (skip === 0) {
        var tt = decodeXmlEntities(xml.substring(pos, closeIdx));
        if (inRt > 0) { if (ruby !== null) ruby.text += tt; }
        else {
          var t0 = para.text.length;
          para.text += tt;
          if (/[^\s\u3000]/.test(tt)) para.hasText = true;
          if (para._baseSz === undefined) { para._baseSz = docxParaSize(styles, para.styleId); para._zh = docxParaZh(styles, para.styleId); }
          if (runFmt !== null) addFmtSpan(para.fmt, t0, para.text.length, _effRunFmt(runFmt, para));
        }
      }
      pos = closeIdx + 6;
      continue;
    }
    if (skip > 0) continue;
    if (name === "w:tab" && selfClose) { if (inTabs === 0) para.text += "\t"; continue; }
    if ((name === "w:br" || name === "w:cr") && selfClose) {
      var bt = xmlAttr(tag, "w:type");
      if (bt !== "page" && bt !== "column") para.text += "\n";
      continue;
    }
    // 脚注の欄から本文や表にコピーされた「番号だけの記号」(対応する脚注の文がない)。
    // Word では上付きの数字に見えるので、その番号を聞いて上付きの文字として入れる
    if ((name === "w:footnoteRef" || name === "w:endnoteRef") && !collectNotes) {
      var ctxText = para.text.length > 20 ? para.text.substring(para.text.length - 20) : para.text;
      if (cell !== null && cell.paras.length > 0 && ctxText.length < 6) ctxText = cell.paras[cell.paras.length - 1] + " " + ctxText;
      var onum = typeof ORPHAN_MARK_HOOK === "function" ? ORPHAN_MARK_HOOK(ctxText, name === "w:endnoteRef" ? "endnote" : "footnote") : null;
      if (onum === null || onum === undefined || String(onum) === "") onum = "*";
      onum = String(onum);
      var of = {}, ok2;
      if (runFmt !== null) for (ok2 in runFmt) if (runFmt.hasOwnProperty(ok2) && runFmt[ok2] === true) of[ok2] = true;
      delete of.sub; of.sup = true;
      var o0 = para.text.length;
      para.text += onum;
      addFmtSpan(para.fmt, o0, para.text.length, of);
      orphanMarks.push({ context: ctxText, number: onum });
      continue;
    }
    if (name === "w:endnoteReference" || name === "w:footnoteReference") {
      // Word で注番号が上付きか (ふつうは「脚注参照」「文末脚注参照」の文字スタイルで上付き)
      var rsup = !!(runFmt !== null && (runFmt.sup || runFmt._refSup));
      para.refs.push({ pos: para.text.length, kind: name === "w:endnoteReference" ? "endnote" : "footnote", id: xmlAttr(tag, "w:id"), sup: rsup });
      continue;
    }
    if (name === "a:blip") {
      if (drawCtx !== null && boxSave === null) drawCtx.imgs.push(xmlAttr(tag, "r:embed"));
      para.image = xmlAttr(tag, "r:embed");
      continue;
    }
    if (name === "v:imagedata") { para.image = xmlAttr(tag, "r:id"); continue; }
  }
  flushPara();
  if (collectNotes) return notes;
  // 付いている段落が見つからなかった文字ボックスの中身も、最後に入れる (消さない)
  var lp;
  for (lp = 0; lp < pendingBoxes.length; lp++) blocks.push(pendingBoxes[lp]);
  blocks.mathCount = mathCount;
  blocks.boxCount = boxNo;
  blocks.eqStat = eqStat;
  blocks.pBoxCount = pBoxNo;
  blocks.orphanMarks = orphanMarks;
  return blocks;
}

// docx の中身を読む。getText(名前) は docx 内のファイルを文字列で返す関数
// (展開済みのフォルダから読む場合と、スクリプト内蔵の展開で読む場合で共通)
// docx 内のパスをつなぐ ("word" と "../media/a.png" → "media/a.png")
function joinZipPath(dir, target) {
  if (!target) return "";
  if (target.charAt(0) === "/") return target.substring(1);
  var parts = dir ? dir.split("/") : [], t = target.split("/"), i;
  for (i = 0; i < t.length; i++) {
    if (t[i] === "..") parts.pop();
    else if (t[i] !== "." && t[i] !== "") parts.push(t[i]);
  }
  return parts.join("/");
}

// .rels → [{ id, type, target }]
function parseRelsTyped(xml) {
  var out = [], pos = 0, lt, gt, tag;
  if (!xml) return out;
  while (true) {
    lt = xml.indexOf("<Relationship ", pos); if (lt < 0) break;
    gt = xml.indexOf(">", lt); if (gt < 0) break;
    tag = xml.substring(lt + 1, gt); pos = gt + 1;
    out.push({ id: xmlAttr(tag, "Id"), type: xmlAttr(tag, "Type") || "", target: xmlAttr(tag, "Target") || "" });
  }
  return out;
}

function _relOfType(list, suffix) {
  var i;
  for (i = 0; i < list.length; i++) if (list[i].type.length >= suffix.length &&
      list[i].type.substring(list[i].type.length - suffix.length) === suffix) return list[i];
  return null;
}

// ------------------------------------------------------------
// 表を「図 (EMF)」として貼った原稿 (Excel の表を図として貼り付けたものなど) から、表を組み立てる。
// EMF の中には、文字とその位置 (とセルの範囲) が残っているので、位置から行と列を割り出す
// ------------------------------------------------------------
function _u32(s, o) {
  return (s.charCodeAt(o) & 255) + (s.charCodeAt(o + 1) & 255) * 256 + (s.charCodeAt(o + 2) & 255) * 65536 + (s.charCodeAt(o + 3) & 255) * 16777216;
}
function _i32(s, o) { var v = _u32(s, o); return v >= 2147483648 ? v - 4294967296 : v; }

// EMF の文字の一覧: [{ x0, y0, x1, y1, s, clip:[l,t,r,b]|null, idx }] / EMF でなければ null
function emfTextRuns(bin) {
  var n = bin ? bin.length : 0, runs = [], off = 0, t, sz, clip = null, stack = [], k;
  var align = 0, fonts = {}, fontH = 0, guard = 0;
  if (n < 88 || _u32(bin, 0) !== 1 || bin.substring(40, 44) !== " EMF") return null;
  while (off + 8 <= n && guard++ < 2000000) {
    t = _u32(bin, off); sz = _u32(bin, off + 4);
    if (sz < 8 || off + sz > n) break;
    if (t === 14) break;                                   // EOF
    if (t === 33) stack.push(clip);                        // SAVEDC
    else if (t === 34) {                                   // RESTOREDC
      var rel = _i32(bin, off + 8), cnt = rel < 0 ? -rel : 1;
      for (k = 0; k < cnt && stack.length > 0; k++) clip = stack.pop();
    } else if (t === 30 && sz >= 24) {                     // INTERSECTCLIPRECT
      var c = [_i32(bin, off + 8), _i32(bin, off + 12), _i32(bin, off + 16), _i32(bin, off + 20)];
      clip = clip === null ? c : [Math.max(clip[0], c[0]), Math.max(clip[1], c[1]), Math.min(clip[2], c[2]), Math.min(clip[3], c[3])];
    } else if (t === 75 && sz >= 16) {                     // EXTSELECTCLIPRGN (RGN_COPY で空 = 切り抜きを外す)
      if (_u32(bin, off + 8) === 0 && _u32(bin, off + 12) === 5) clip = null;
    } else if (t === 22) align = _u32(bin, off + 8);       // SETTEXTALIGN
    else if (t === 82 && sz >= 16) fonts["f" + _u32(bin, off + 8)] = Math.abs(_i32(bin, off + 12));   // EXTCREATEFONTINDIRECTW
    else if (t === 37) { var fh = fonts["f" + _u32(bin, off + 8)]; if (fh !== undefined) fontH = fh; }  // SELECTOBJECT
    else if (t === 84 && sz >= 76) {                       // EXTTEXTOUTW
      var nc = _u32(bin, off + 44), os = _u32(bin, off + 48), s = "", q, ch;
      if (os + nc * 2 > sz) { off += sz; continue; }
      for (q = 0; q < nc; q++) {
        ch = (bin.charCodeAt(off + os + q * 2) & 255) + (bin.charCodeAt(off + os + q * 2 + 1) & 255) * 256;
        if (ch >= 32) s += String.fromCharCode(ch);
      }
      if (s.replace(/[\s　]/g, "") !== "") {
        var b0 = _i32(bin, off + 8), b1 = _i32(bin, off + 12), b2 = _i32(bin, off + 16), b3 = _i32(bin, off + 20);
        if (b2 < b0 || b3 < b1) {
          // 文字の範囲が記録されていない: 基準点と文字送りから見積もる
          var x = _i32(bin, off + 36), y = _i32(bin, off + 40), odx = _u32(bin, off + 72), w = 0, h = fontH || 10;
          if (odx > 0 && odx + nc * 4 <= sz) { for (q = 0; q < nc; q++) w += _i32(bin, off + odx + q * 4); }
          else w = nc * h;
          if ((align & 6) === 6) x -= w / 2; else if (align & 2) x -= w;
          if ((align & 24) === 24) y -= h * 0.8; else if (align & 8) y -= h;
          b0 = x; b1 = y; b2 = x + w; b3 = y + h;
        }
        runs.push({ x0: b0, y0: b1, x1: b2, y1: b3, s: s, clip: clip, idx: runs.length });
      }
    }
    off += sz;
  }
  return runs;
}

// Word (Mac) が EMF の中に入れている PDF (GDIC のコメント) を取り出す。なければ null。
// Mac の InDesign は EMF を配置できないので、PDF があればそちらを配置する (線や文字もきれいなまま)
function emfEmbeddedPdf(bin) {
  var n = bin ? bin.length : 0, off = 0, t, sz, guard = 0;
  if (n < 88 || _u32(bin, 0) !== 1 || bin.substring(40, 44) !== " EMF") return null;
  while (off + 8 <= n && guard++ < 2000000) {
    t = _u32(bin, off); sz = _u32(bin, off + 4);
    if (sz < 8 || off + sz > n) break;
    if (t === 70 && sz >= 16 && bin.substring(off + 12, off + 16) === "GDIC") {
      var dl = Math.min(_u32(bin, off + 8), sz - 12), seg = bin.substring(off + 12, off + 12 + dl);
      var a = seg.indexOf("%PDF-"), e = seg.lastIndexOf("%%EOF");
      if (a >= 0 && e > a) {
        e += 5;
        while (e < seg.length && (seg.charAt(e) === "\r" || seg.charAt(e) === "\n")) e++;
        return seg.substring(a, e);
      }
    }
    if (t === 14) break;
    off += sz;
  }
  return null;
}

function _sqEdges(list, tol) {
  list.sort(function (a, b) { return a - b; });
  var out = [], i;
  for (i = 0; i < list.length; i++) if (out.length === 0 || list[i] - out[out.length - 1] > tol) out.push(list[i]);
  return out;
}
function _bandOf(edges, y) {
  var i;
  for (i = edges.length - 2; i >= 0; i--) if (y >= edges[i]) return i;
  return 0;
}
var RE_EMF_NUMLINE = /^[\s　\d０-９.．,，%％()（）\-－−+＋<>＜＞≦≧±=＝]+$/;
var RE_EMF_NOTE = /^(注|※|＊|\*|†|‡|[¹²³⁰-⁹]|出典|出所|資料|備考|Note|Source|（注|\(注)/;

// EMF から表を作る。戻り値: { rows:[[文字]], merges:[{r,c,rs,cs}], widths:[], unit:"", notes:[] } / 表でなければ null
function emfToTable(bin) {
  var runs = emfTextRuns(bin), i, j, k, r;
  if (!runs || runs.length < 4) return null;
  var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, hs = [];
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (r.x0 < minX) minX = r.x0; if (r.x1 > maxX) maxX = r.x1;
    if (r.y0 < minY) minY = r.y0; if (r.y1 > maxY) maxY = r.y1;
    hs.push(r.y1 - r.y0);
  }
  hs.sort(function (a, b) { return a - b; });
  var H = Math.max(1, hs[Math.floor(hs.length / 2)]), W = maxX - minX, TH = maxY - minY, tol = Math.max(1, H * 0.15);
  if (W <= 0 || TH <= 0) return null;
  // 1) 行: セルの切り抜きの上下 (あれば) か、文字の行の上下
  function useClip(rr) {
    var c = rr.clip;
    if (!c) return false;
    var cy = (rr.y0 + rr.y1) / 2;
    return c[3] - c[1] < TH * 0.6 && cy >= c[1] - tol && cy <= c[3] + tol;
  }
  var ys = [];
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (useClip(r)) { ys.push(r.clip[1]); ys.push(r.clip[3] + 1); }
  }
  // 切り抜きのない文字は、行ごとに帯を作る
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (useClip(r)) continue;
    var inside = false;
    for (j = 0; j + 1 < ys.length; j += 2) if ((r.y0 + r.y1) / 2 >= ys[j] && (r.y0 + r.y1) / 2 < ys[j + 1]) { inside = true; break; }
    if (!inside) { ys.push(r.y0 - tol); ys.push(r.y1 + tol); }
  }
  var yE = _sqEdges(ys, Math.max(2, H * 0.2));
  if (yE.length < 2) return null;
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (useClip(r)) {
      r.row = _bandOf(yE, r.clip[1] + tol);
      r.rs = Math.max(1, _bandOf(yE, r.clip[3] - tol) - r.row + 1);
    } else { r.row = _bandOf(yE, (r.y0 + r.y1) / 2); r.rs = 1; }
  }
  // 2) 行の中の文字の並び (上下に重なる文字) と、ひとかたまりの文字 (間が空いていない文字)
  var segs = [], byRow = {};
  for (i = 0; i < runs.length; i++) { k = "r" + runs[i].row; if (!byRow[k]) byRow[k] = []; byRow[k].push(runs[i]); }
  var gapT = Math.max(3, H * 0.4);
  for (k in byRow) if (byRow.hasOwnProperty(k)) {
    var list = byRow[k], lines = [];
    for (i = 0; i < list.length; i++) {
      r = list[i];
      // 同じ行の文字: 行の最初の文字と、高さの半分以上重なる (広げた範囲で比べると、上下の段がつながってしまう)
      var L = null;
      for (j = 0; j < lines.length; j++) {
        var ov = Math.min(r.y1, lines[j].s1) - Math.max(r.y0, lines[j].s0);
        if (ov >= 0.5 * Math.min(r.y1 - r.y0, lines[j].s1 - lines[j].s0)) { L = lines[j]; break; }
      }
      if (L === null) { L = { y0: r.y0, y1: r.y1, s0: r.y0, s1: r.y1, runs: [] }; lines.push(L); }
      L.runs.push(r);
      if (r.y0 < L.y0) L.y0 = r.y0; if (r.y1 > L.y1) L.y1 = r.y1;
    }
    for (j = 0; j < lines.length; j++) {
      var lr = lines[j].runs;
      lr.sort(function (a, b) { return (a.x0 - b.x0) || (a.idx - b.idx); });
      var sg = null;
      for (i = 0; i < lr.length; i++) {
        if (sg !== null && lr[i].x0 - sg.x1 <= gapT && lr[i].rs === sg.rs) {
          sg.s += lr[i].s; if (lr[i].x1 > sg.x1) sg.x1 = lr[i].x1;
        } else {
          sg = { x0: lr[i].x0, x1: lr[i].x1, s: lr[i].s, row: lr[i].row, rs: lr[i].rs, top: lines[j].y0, clip: lr[i].clip };
          segs.push(sg);
        }
      }
    }
  }
  // 3) 列: 文字のかたまりが重ならない所 (ほとんどの行で空いている所) を列の区切りにする
  var ev = [], nLines = 0, rowsSeen = {};
  for (i = 0; i < segs.length; i++) {
    if (segs[i].x1 - segs[i].x0 > W * 0.45) continue;       // 段抜きの文字 (注など) は数えない
    ev.push([segs[i].x0, 1]); ev.push([segs[i].x1, -1]);
    rowsSeen["r" + segs[i].row + ":" + segs[i].top] = 1;
  }
  for (k in rowsSeen) if (rowsSeen.hasOwnProperty(k)) nLines++;
  var thr = Math.floor(nLines / 15);
  ev.sort(function (a, b) { return (a[0] - b[0]) || (a[1] - b[1]); });
  var bounds = [], cov = 0, gapStart = null, first = true;
  for (i = 0; i < ev.length; i++) {
    var before = cov;
    cov += ev[i][1];
    if (first) { first = false; continue; }
    if (before > thr && cov <= thr) gapStart = ev[i][0];
    else if (before <= thr && cov > thr && gapStart !== null) { if (ev[i][0] - gapStart >= 1) bounds.push((gapStart + ev[i][0]) / 2); gapStart = null; }
  }
  // 幅の狭いセルの切り抜きの左右も、列の区切り
  for (i = 0; i < runs.length; i++) {
    var cl = runs[i].clip;
    if (!cl || cl[2] - cl[0] > W * 0.45) continue;
    var cand = [cl[0], cl[2] + 1], q;
    for (q = 0; q < 2; q++) {
      if (cand[q] <= minX + tol || cand[q] >= maxX - tol) continue;
      var near = false;
      for (j = 0; j < bounds.length; j++) if (Math.abs(bounds[j] - cand[q]) <= Math.max(3, H * 0.5)) { near = true; break; }
      // 文字の真ん中を切る区切りは使わない
      for (j = 0; j < segs.length && !near; j++) if (segs[j].x1 - segs[j].x0 <= W * 0.45 && cand[q] > segs[j].x0 + tol && cand[q] < segs[j].x1 - tol && segs[j].clip === cl) near = true;
      if (!near) bounds.push(cand[q]);
    }
  }
  bounds = _sqEdges(bounds, Math.max(3, H * 0.5));
  var xE = [-1e9].concat(bounds).concat([1e9]);
  function colOf(x) { return _bandOf(xE, x); }
  // 4) セルに入れる
  var cells = {}, maxRow = yE.length - 2, nCols = xE.length - 1;
  for (i = 0; i < segs.length; i++) {
    var sgm = segs[i], c0 = colOf(sgm.x0 + tol), c1 = colOf(sgm.x1 - tol);
    if (c1 < c0) c1 = c0;
    k = sgm.row + ":" + c0;
    if (!cells[k]) cells[k] = { row: sgm.row, col: c0, cs: 1, rs: 1, parts: [] };
    cells[k].parts.push(sgm);
    if (c1 - c0 + 1 > cells[k].cs) cells[k].cs = c1 - c0 + 1;
    if (sgm.rs > cells[k].rs) cells[k].rs = sgm.rs;
  }
  var usedR = {}, usedC = {};
  for (k in cells) if (cells.hasOwnProperty(k)) {
    var ce = cells[k], ps = ce.parts, txt = "", prev = null;
    ps.sort(function (a, b) { return (a.top - b.top) || (a.x0 - b.x0); });
    for (i = 0; i < ps.length; i++) {
      var s2 = ps[i].s.replace(/^[\s　]+|[\s　]+$/g, "");
      if (prev === null) txt = s2;
      else if (Math.abs(ps[i].top - prev.top) < H * 0.5) txt += (/[A-Za-z0-9]$/.test(txt) && /^[A-Za-z0-9]/.test(s2) ? " " : "") + s2;
      else {
        var pn = RE_EMF_NUMLINE.test(prevLine(txt)), nn = RE_EMF_NUMLINE.test(s2);
        if (pn && nn) txt += s2;
        else if (!pn && (nn || /^[NnＮｎ][\s]*[=＝]/.test(s2))) txt += "\r" + s2;
        else txt += (/[A-Za-z0-9,.]$/.test(txt) && /^[A-Za-z0-9]/.test(s2) ? " " : "") + s2;
      }
      prev = ps[i];
    }
    ce.text = txt;
    usedR["r" + ce.row] = 1; usedC["c" + ce.col] = 1;
  }
  function prevLine(t) { var p = t.lastIndexOf("\r"); return p >= 0 ? t.substring(p + 1) : t; }
  // 空の行・列を除く
  var rMap = {}, cMap = {}, R = 0, C = 0, widths = [];
  for (i = 0; i <= maxRow; i++) if (usedR["r" + i]) rMap["r" + i] = R++;
  for (i = 0; i < nCols; i++) if (usedC["c" + i]) {
    cMap["c" + i] = C++;
    var lft = xE[i] < minX ? minX : xE[i], j2 = i + 1;
    while (j2 < nCols && !usedC["c" + j2]) j2++;
    var rgt = j2 >= nCols ? maxX : xE[j2];
    widths.push(Math.max(1, rgt - lft));
  }
  if (R < 2 || C < 2) return null;
  var rows = [], merges = [], owner = [];
  for (i = 0; i < R; i++) { rows.push([]); owner.push([]); for (j = 0; j < C; j++) { rows[i].push(""); owner[i].push(null); } }
  function mapSpan(start, len, used, map, pfx, lim) {
    var a = map[pfx + start], b = a, z;
    for (z = start; z < start + len && z <= lim; z++) if (used[pfx + z]) b = map[pfx + z];
    return b - a + 1;
  }
  for (k in cells) if (cells.hasOwnProperty(k)) {
    var cc = cells[k], rr2 = rMap["r" + cc.row], c2 = cMap["c" + cc.col];
    rows[rr2][c2] = rows[rr2][c2] ? rows[rr2][c2] + "\r" + cc.text : cc.text;
    var rs = mapSpan(cc.row, cc.rs, usedR, rMap, "r", maxRow), cs = mapSpan(cc.col, cc.cs, usedC, cMap, "c", nCols - 1);
    if (rs > 1 || cs > 1) merges.push({ r: rr2, c: c2, rs: rs, cs: cs });
  }
  // 結合の範囲にほかの文字があれば、その結合はやめる
  var okM = [];
  merges.sort(function (a, b) { return (a.r - b.r) || (a.c - b.c); });
  for (i = 0; i < merges.length; i++) {
    var m = merges[i], clash = false, y2, x2;
    for (y2 = m.r; y2 < m.r + m.rs && !clash; y2++) for (x2 = m.c; x2 < m.c + m.cs; x2++) {
      if ((y2 !== m.r || x2 !== m.c) && (rows[y2][x2] !== "" || owner[y2][x2] !== null)) { clash = true; break; }
    }
    if (clash) continue;
    for (y2 = m.r; y2 < m.r + m.rs; y2++) for (x2 = m.c; x2 < m.c + m.cs; x2++) owner[y2][x2] = i;
    okM.push(m);
  }
  merges = okM;
  function filled(row) { var z, nn = 0; for (z = 0; z < row.length; z++) if (row[z] !== "") nn++; return nn; }
  // 5) 表の上の単位 (「人数（％）」など) と、表の下の注
  var unit = "", notes = [], top = 0, bottom = R;
  if (filled(rows[0]) === 1 && rows[0][0] === "" && rows[0].join("").length <= 15) { unit = rows[0].join(""); top = 1; }
  var cut = -1;
  for (i = R - 1; i > top; i--) {
    if (filled(rows[i]) !== 1) break;
    if (RE_EMF_NOTE.test(rows[i].join(""))) cut = i;
  }
  if (cut > top) {
    for (i = cut; i < R; i++) notes.push(rows[i].join("").replace(/[\r\n]/g, ""));
    bottom = cut;
  }
  var many = 0;
  for (i = top; i < bottom; i++) if (filled(rows[i]) >= 2) many++;
  if (many < 2) return null;
  var outRows = rows.slice(top, bottom), outM = [];
  for (i = 0; i < merges.length; i++) {
    m = merges[i];
    if (m.r < top || m.r >= bottom) continue;
    var rs3 = Math.min(m.rs, bottom - m.r);
    if (rs3 > 1 || m.cs > 1) outM.push({ r: m.r - top, c: m.c, rs: rs3, cs: m.cs });
  }
  return { rows: outRows, merges: outM, widths: widths, unit: unit, notes: notes };
}

// 文字ボックスと図をまとめたもの (表題の文字ボックス＋表・図の画像) を、ふつうの表題と表・図にする。
// 画像が EMF で表の形なら表に組み直す。戻り値: { tables, figures, boxes (やめた文字ボックスの数) }
function convertFigureBoxes(blocks, rels, dir, getBin) {
  var out = [], i = 0, st = { tables: 0, figures: 0, boxes: 0, failed: 0 };
  while (i < blocks.length) {
    var b = blocks[i];
    if (!(b.type === "p" && b.box > 0 && b.box < 1000)) { out.push(b); i++; continue; }
    var j = i, grp = [];
    while (j < blocks.length && blocks[j].type === "p" && blocks[j].box === b.box) { grp.push(blocks[j]); j++; }
    i = j;
    var imgs = [], texts = [], k;
    for (k = 0; k < grp.length; k++) {
      if (grp[k].groupImg) imgs.push(grp[k]);
      else if (trimWS(grp[k].text) !== "") texts.push(grp[k]);
    }
    if (imgs.length === 0) { for (k = 0; k < grp.length; k++) out.push(grp[k]); continue; }
    // 表題だけの文字ボックス (1〜2段落で「表1」「図1」などで始まる) なら、文字ボックスをやめる
    var cap = texts.length >= 1 && texts.length <= 2 && RE_FIG_CAPTION.test(trimWS(texts[0].text));
    var isFig = cap && /^(図|写真|Fig)/i.test(trimWS(texts[0].text));
    var parts = [], tables = [];
    for (k = 0; k < imgs.length; k++) {
      var target = rels[imgs[k].image], tb = null;
      if (target && /\.emf$/i.test(target) && getBin && !isFig) {
        try { tb = emfToTable(getBin(joinZipPath(dir, target))); } catch (eT) { tb = null; st.failed++; }
      }
      if (tb !== null) {
        var empt = [], fm = [], r2, c2;
        for (r2 = 0; r2 < tb.rows.length; r2++) { empt.push([]); fm.push([]); for (c2 = 0; c2 < tb.rows[r2].length; c2++) { empt[r2].push([]); fm[r2].push([]); } }
        var mk = function (text) { return { type: "p", text: text, styleId: "", level: 0, refs: [], image: null, fmt: [], forceRole: "figSource" }; };
        if (tb.unit) parts.push(mk(tb.unit));
        parts.push({ type: "table", rows: tb.rows, fmts: fm, refs: empt, widths: tb.widths, merges: tb.merges, lostRefs: 0, box: 0, fromEmf: true });
        for (r2 = 0; r2 < tb.notes.length; r2++) parts.push(mk(tb.notes[r2]));
        tables.push(1); st.tables++;
      } else {
        imgs[k].box = 0;
        parts.push(imgs[k]);
        st.figures++;
      }
    }
    if (cap) {
      st.boxes++;
      for (k = 0; k < texts.length; k++) { texts[k].box = 0; texts[k].forceRole = "figCaption"; }
      // 図の表題は図の下、表の表題は表の上
      if (isFig) { for (k = 0; k < parts.length; k++) out.push(parts[k]); for (k = 0; k < texts.length; k++) out.push(texts[k]); }
      else { for (k = 0; k < texts.length; k++) out.push(texts[k]); for (k = 0; k < parts.length; k++) out.push(parts[k]); }
    } else {
      for (k = 0; k < grp.length; k++) if (!grp[k].groupImg) out.push(grp[k]);
      for (k = 0; k < parts.length; k++) out.push(parts[k]);
    }
  }
  _truncArr(blocks, 0);
  for (i = 0; i < out.length; i++) blocks.push(out[i]);
  return st;
}

function readDocxParts(getText, onProgress, getBin) {
  // 本文のファイル名は docx の目次 (_rels/.rels) で決まる。ふつうは word/document.xml だが、
  // 作ったソフトによっては word/document2.xml などになる
  var mainPath = "word/document.xml";
  var office = _relOfType(parseRelsTyped(getText("_rels/.rels")), "/officeDocument");
  if (office) mainPath = joinZipPath("", office.target);
  var docXml = getText(mainPath);
  if (docXml === null && mainPath !== "word/document.xml") { mainPath = "word/document.xml"; docXml = getText(mainPath); }
  if (docXml === null) throw new Error("docx の中に本文 (" + mainPath + ") が見つかりません");
  var cut = mainPath.lastIndexOf("/");
  var dir = cut >= 0 ? mainPath.substring(0, cut) : "";
  var relsPath = (dir ? dir + "/" : "") + "_rels/" + mainPath.substring(cut + 1) + ".rels";
  var relList = parseRelsTyped(getText(relsPath)), rels = {}, r;
  for (r = 0; r < relList.length; r++) rels[relList[r].id] = relList[r].target;
  function partOf(suffix, fallback) {
    var rel = _relOfType(relList, suffix);
    return rel ? joinZipPath(dir, rel.target) : joinZipPath(dir, fallback);
  }
  var styles = parseDocxStyles(getText(partOf("/styles", "styles.xml")));
  var endXml = getText(partOf("/endnotes", "endnotes.xml"));
  var footXml = getText(partOf("/footnotes", "footnotes.xml"));
  var numbering = parseNumbering(getText(partOf("/numbering", "numbering.xml")));
  var bodyBlocks = parseDocxBody(docXml, styles, false, onProgress, numbering);
  var noteParts = { end: endXml ? parseDocxBody(endXml, styles, true, null, numbering) : {}, foot: footXml ? parseDocxBody(footXml, styles, true, null, numbering) : {} };
  // 表題の文字ボックス＋画像 → 表題と表 (EMF の表は組み直す)・図
  var figBox = convertFigureBoxes(bodyBlocks, rels, dir, getBin);
  // 原稿全体がゴシック体なら、ゴシックはふつうの本文なので印を外す
  if (gothicShare(bodyBlocks) > 0.5) stripFlag(bodyBlocks, noteParts, "gothic");
  return {
    blocks: bodyBlocks,
    mathCount: bodyBlocks.mathCount || 0,
    orphanMarks: bodyBlocks.orphanMarks || [],
    boxCount: Math.max(0, (bodyBlocks.boxCount || 0) - figBox.boxes),
    emfTables: figBox.tables,
    boxFigures: figBox.figures,
    pBoxCount: bodyBlocks.pBoxCount || 0,
    eqStat: bodyBlocks.eqStat || { ruby: 0, tcy: 0, other: 0 },
    endnotes: noteParts.end,
    footnotes: noteParts.foot,
    rels: rels,
    docDir: dir,
    styles: styles
  };
}

// 本文の文字のうち、ゴシック体の印が付いた文字の割合
function gothicShare(blocks) {
  var total = 0, g = 0, i, k, b, n;
  for (i = 0; i < blocks.length; i++) {
    b = blocks[i];
    if (b.type !== "p" || !b.text) continue;
    total += b.text.replace(/[\s\u3000]/g, "").length;
    for (k = 0; k < b.fmt.length; k++) {
      if (!b.fmt[k].gothic) continue;
      n = b.text.substring(b.fmt[k].start, b.fmt[k].end).replace(/[\s\u3000]/g, "").length;
      g += n;
    }
  }
  return total > 0 ? g / total : 0;
}

// 飾りの区間の並びから、ある飾りを外す (外して飾りがなくなった区間は除く)
function _stripFlagList(list, flag) {
  var out = [], i, sp;
  if (!list) return list;
  for (i = 0; i < list.length; i++) {
    sp = list[i];
    if (sp[flag]) { delete sp[flag]; if (!sp.ruby) sp.key = _fmtKey(sp); }
    if (!sp.ruby && sp.key === "") continue;
    out.push(sp);
  }
  return out;
}
// 本文 (段落・表)・注のすべての飾りから外す
function stripFlag(blocks, noteParts, flag) {
  var i, r, c, id, q, b, src;
  for (i = 0; i < blocks.length; i++) {
    b = blocks[i];
    if (b.type === "table") {
      if (b.fmts) for (r = 0; r < b.fmts.length; r++) for (c = 0; c < b.fmts[r].length; c++) b.fmts[r][c] = _stripFlagList(b.fmts[r][c], flag);
    } else if (b.fmt) b.fmt = _stripFlagList(b.fmt, flag);
  }
  for (q = 0; q < 2; q++) {
    src = q === 0 ? noteParts.end : noteParts.foot;
    for (id in src) if (src.hasOwnProperty(id) && src[id] && src[id].fmt) {
      for (r = 0; r < src[id].fmt.length; r++) src[id].fmt[r] = _stripFlagList(src[id].fmt[r], flag);
    }
  }
}

// docx をスクリプト内蔵の展開で読む
function readDocxManuscript(bin, onProgress) {
  var idx = zipIndex(bin);
  var ms = readDocxParts(function (name) { return zipEntryText(bin, idx, name); }, onProgress,
                        function (name) { return zipEntryBinary(bin, idx, name); });
  ms.zipIndex = idx;
  return ms;
}

// ------------------------------------------------------------
// 段落の種類 (役割) の判定
// ------------------------------------------------------------

var ROLES = [
  ["title", "題目"], ["subtitle", "副題"], ["author", "著者名"], ["affiliation", "所属"],
  ["abstractTitle", "要旨の見出し"], ["abstract", "要旨"], ["keywords", "キーワード"],
  ["h1", "大見出し"], ["h2", "中見出し"], ["h3", "小見出し"], ["body", "本文"], ["list", "箇条書き"], ["math", "数式 (別行)"], ["box", "文字ボックス"],
  ["figCaption", "図表のタイトル"], ["table", "表"], ["figure", "図(画像)"], ["figSource", "図表の出典・注"],
  ["noteTitle", "注の見出し"], ["note", "注"],
  ["refTitle", "参考文献の見出し"], ["refSub", "参考文献の小見出し"], ["ref", "参考文献"]
];

// 原稿の空行を残さない種類 (見出し・前付け。前後のアキは段落スタイルで決まるため)
var NO_WORD_BLANK = { title: 1, subtitle: 1, author: 1, affiliation: 1, abstractTitle: 1, keywords: 1, h1: 1, h2: 1, h3: 1,
                      noteTitle: 1, refTitle: 1, refSub: 1 };

// 見出しに近い種類 (この直後には空行を入れない)
var HEADINGISH = { title: 1, subtitle: 1, author: 1, affiliation: 1, h1: 1, h2: 1, h3: 1, noteTitle: 1, refTitle: 1, refSub: 1, abstractTitle: 1, figCaption: 1 };

function roleLabel(role) {
  var i;
  for (i = 0; i < ROLES.length; i++) if (ROLES[i][0] === role) return ROLES[i][1];
  return role;
}

function trimWS(s) {
  if (s === null || s === undefined) return "";
  // ゼロ幅スペースなど見えない文字も除く (Word の原稿に「Abstract」+ゼロ幅スペース、などがある)
  return String(s).replace(/^[\s　\u200B-\u200D\uFEFF]+/, "").replace(/[\s　\u200B-\u200D\uFEFF]+$/, "");
}

function toHanDigits(s) {
  var out = "", i, c;
  if (s === null || s === undefined) return "";
  s = String(s);
  for (i = 0; i < s.length; i++) {
    c = s.charCodeAt(i);
    out += (c >= 0xFF10 && c <= 0xFF19) ? String.fromCharCode(c - 0xFF10 + 0x30) : s.charAt(i);
  }
  return out;
}

function toZenDigits(s) {
  var out = "", i, c;
  if (s === null || s === undefined) return "";
  s = String(s);
  for (i = 0; i < s.length; i++) {
    c = s.charCodeAt(i);
    out += (c >= 0x30 && c <= 0x39) ? String.fromCharCode(c - 0x30 + 0xFF10) : s.charAt(i);
  }
  return out;
}

var RE_H_NUM = /^[0-9０-９]+[\s　]*[．.、][\s　]*\S|^[0-9０-９]+[\s　]+\S/;
// 「2.1」「2.1.3」のような番号 (いくつ数字が並ぶか)。InDesign の正規表現は先読み「(?!…)」を正しく扱えないことが
// あり、「2.1」が「2．」と同じ大見出しの形と判定されていたので、正規表現を使わずに数える
function headingNumDepth(t) {
  var i = 0, n = t.length, groups = 0;
  while (true) {
    var st = i;
    while (i < n && _isDigitChar(t.charAt(i))) i++;
    if (i === st) break;
    groups++;
    if (i + 1 < n && (t.charAt(i) === "." || t.charAt(i) === "\uFF0E") && _isDigitChar(t.charAt(i + 1))) { i++; continue; }
    break;
  }
  return groups;
}
var RE_H_SUB = { test: function (t) { return headingNumDepth(t) === 2; } };
var RE_H_SUB2 = { test: function (t) { return headingNumDepth(t) >= 3; } };
var RE_H_WORDS = /^(はじめに|序論|序章|序|おわりに|結論|結語|まとめ|むすび|むすびにかえて|謝辞|付記|補論)$/;
var RE_REF_TITLE = /^([0-9０-９]+[．.\s　]*)?(参考文献|引用文献|参考・引用文献|引用・参考文献|注・参考文献|注および参考文献|注と参考文献|参考文献・注|参考文献および注|文献|文献一覧|文献リスト|References?|Bibliography)$/i;
var RE_NOTE_TITLE = /^[《〈【［\[(（]?[\s　]*(注|註|注釈|脚注|Notes?)[\s　]*[》〉】］\])）]?$/i;
var RE_NOTE_ITEM = /^[（(][\s　\u2002-\u200A]*[0-9０-９]+[\s　\u2002-\u200A]*[）)]/;
var RE_ABS_TITLE = /^(要[\s　]*旨|概[\s　]*要|抄[\s　]*録|Abstract|ABSTRACT|Summary)$/;
var RE_KEYWORDS = /^(キーワード|キー・ワード|Key[\s　]*words?)[\s　]*[：:]/i;
var RE_FIG_CAPTION = /^(表|図|写真|Table|Fig\.?|Figure)[\s　]*[0-9０-９]+/;
// 「表 1 から次に指摘できるのは…」「表1のとおり」のような、表・図を指す本文の文
var RE_FIG_IN_SENTENCE = /^(表|図|写真)[\s　]*[0-9０-９]+[\s　]*(から|の|に|で|を|は|が|と|や|へ|も|より|まで)/;
var RE_FIG_SOURCE = /^(出典|出所|資料|注|備考|Source|Note)[\s　]*[：:]/;
var RE_REF_SUB = /^[（(〔［【<＜][^）)〕］】>＞]{1,20}[）)〕］】>＞]$/;
var RE_AFFIL = /(大学|大学院|研究科|学部|学科|研究所|研究センター|センター|機構|株式会社|有限会社|教授|准教授|講師|助教|研究員|博士|修士|院生|課程|学会|病院|省|庁|法人|University|College|Institute)/;
var RE_SUBTITLE = /^[―—－‐\-〜～─━].*[―—－‐\-〜～─━]$/;

// 見出しの深さ (番号の付き方から)。見出しらしくなければ 0
var RE_H_CHAPTER = /^第[0-9０-９一二三四五六七八九十百]+章/;
var RE_H_SECTION = /^第[0-9０-９一二三四五六七八九十]+節/;
var RE_H_ROMAN = /^([ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩⅪⅫ]+[\s　]*[．.、]?|(?:XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)[.．])[\s　]*\S/;
// 「1-2　方法」「1-2．方法」「2 -3　統計解析」(間に空白があっても)
var RE_H_HYPHEN = /^[0-9０-９]+[\s　]*[-－‐−][\s　]*[0-9０-９]+[\s　]*[．.]?[\s　]*[^\s　0-9０-９]/;
var RE_RANGE_COUNTER = /^[0-9０-９]+[\s　]*[-－‐−~～][\s　]*[0-9０-９]+[\s　]*(年|月|日|名|人|歳|回|件|本|%|％|頁|ページ|p\.?|pp)/;

// ---- 番号の形による見出しの階層 ----
// 原稿の見出しの番号の形 (「1．」「1-2」「（1）」「①」「ア．」など) を、出てきた順に階層にする。
// 例: 「1．」の下に「（1）」が出てきたら、「（1）」は1つ下の階層 (中見出し)。番号の形を返す / 見出しの番号でなければ null
var RE_HK_PAREN = /^[（(][\s　]*([0-9０-９]+|[一二三四五六七八九十]+)[\s　]*[）)][\s　]*[^\s　]/;
var RE_HK_CIRCLED = /^[①-⑳][\s　]*[^\s　]/;
var RE_HK_KANA = /^([アイウエオカキクケコサシスセソタチツテト][．.、]|[（(][アイウエオカキクケコサシスセソタチツテト][）)])[\s　]*[^\s　]/;
var RE_HK_ALPHA = /^([A-HJ-Za-hj-zＡ-Ｚａ-ｚ][．.)）]|[（(][A-Za-zＡ-Ｚａ-ｚ][）)])[\s　]*[^\s　]/;
var RE_HK_KANJI = /^[一二三四五六七八九十]+[、．.][\s　]*[^\s　]/;
// 本文の中の列挙にも使われる形 (見出しかどうかを慎重に決める)
var NEW_HKEYS = { par: 1, cir: 1, kana: 1, alp: 1, kan: 1 };
function headingKey(t) {
  if (RE_H_SUB2.test(t)) return "d3";
  if (RE_H_SUB.test(t)) return "d2";
  if (RE_H_HYPHEN.test(t) && !RE_RANGE_COUNTER.test(t)) return "hy";
  if (RE_H_SECTION.test(t)) return "sec";
  if (RE_H_CHAPTER.test(t)) return "chap";
  if (RE_H_ROMAN.test(t)) return "rom";
  if (RE_H_NUM.test(t)) return "num";
  if (RE_H_WORDS.test(t)) return "words";
  if (RE_HK_PAREN.test(t)) return "par";
  if (RE_HK_CIRCLED.test(t)) return "cir";
  if (RE_HK_KANA.test(t)) return "kana";
  if (RE_HK_ALPHA.test(t)) return "alp";
  if (RE_HK_KANJI.test(t)) return "kan";
  return null;
}
// 本文の中の列挙にも使われる形の見出しの候補か (短く、文の終わりの記号で終わらない)
function _newKeyCandidate(it, t) {
  if (!it || !it.block || it.isList || it.isTable || it.isBox || it.level > 0) return null;
  if (t.length > 40 || /[。．、，,：:]$/.test(t)) return null;
  if (it.text.charAt(0) === "　" && t.length > 15) return null;
  var k = headingKey(t);
  return k !== null && NEW_HKEYS[k] ? k : null;
}
// 見出しの番号の値 (列挙の「1．」「2．」と続いているかを見るため) / 分からなければ null
var HK_KANA_ORDER = "アイウエオカキクケコサシスセソタチツテト", HK_KANJI_ORDER = "一二三四五六七八九十";
var HK_ROMAN_ORDER = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ", "Ⅸ", "Ⅹ", "Ⅺ", "Ⅻ"];
function headingNumValue(t, key) {
  var i = 0, c;
  if (key === "cir") return t.charCodeAt(0) - 0x2460 + 1;
  if (key === "rom") { for (i = 0; i < HK_ROMAN_ORDER.length; i++) if (t.charAt(0) === HK_ROMAN_ORDER[i]) return i + 1; return null; }
  if (key === "par" || key === "kana" || key === "alp") {
    i = /^[（(]/.test(t) ? 1 : 0;
    while (i < t.length && /[\s　]/.test(t.charAt(i))) i++;
    c = t.charAt(i);
    if (key === "kana") { var kk = HK_KANA_ORDER.indexOf(c); return kk >= 0 ? kk + 1 : null; }
    if (key === "alp") { var cc = toHanDigits(c).toLowerCase().charCodeAt(0); if (cc >= 0xFF41) cc -= 0xFF41 - 97; return cc >= 97 && cc <= 122 ? cc - 96 : null; }
    if (HK_KANJI_ORDER.indexOf(c) >= 0) return HK_KANJI_ORDER.indexOf(c) + 1;
  }
  if (key === "kan") { var kj = HK_KANJI_ORDER.indexOf(t.charAt(0)); return kj >= 0 ? kj + 1 : null; }
  // 数字: 最後のまとまり (「1-2」「1.2」「2 -3」なら最後の数)
  var m = t.match(/^[（(]?[\s　]*[0-9０-９]+([\s　]*[-－‐−.．][\s　]*[0-9０-９]+)*/);
  if (!m) return null;
  var parts = toHanDigits(m[0]).split(/[^0-9]+/), q;
  for (q = parts.length - 1; q >= 0; q--) if (parts[q] !== "") return parseInt(parts[q], 10);
  return null;
}

// 番号で見出しと判定できる行の番号の形 (Word の見出しスタイルがない原稿の段落だけ) / なければ null
function _textHeadKey(it, t) {
  if (!it || !it.block || it.isList || it.isTable || it.isBox || it.level > 0) return null;
  if (headingDepthByText(t) === 0) return null;
  var k = headingKey(t);
  return k === "words" || k === "chap" || k === "sec" ? null : k;
}
// 見出しの番号の形の並び (stack) から深さを決める。stack は書き換える
// 配列を n 個に切り詰める。「配列.length = n」は InDesign の JavaScript で正しく動かないことがあるので、pop で減らす
function _truncArr(a, n) {
  var guard = 0;
  while (a.length > n && guard++ < 100000) a.pop();
  return a;
}
function _stackDepth(stack, key) {
  var i;
  if (key === "words") { _truncArr(stack, 0); stack.push("words"); return 1; }
  for (i = 0; i < stack.length; i++) if (stack[i] === key) { _truncArr(stack, i + 1); return Math.min(i + 1, 3); }
  // 「はじめに」の次の「1．」は同じ階層
  if (stack.length === 1 && stack[0] === "words" && !NEW_HKEYS[key] && key !== "d2" && key !== "d3" && key !== "hy" && key !== "sec") { stack[0] = key; return 1; }
  stack.push(key);
  return Math.min(stack.length, 3);
}

// 「1969 年から…」「3 名が…」のような、数と単位で始まる文 (見出しの番号ではない)
var RE_NUM_COUNTER = /^[0-9０-９]+[\s　]*(年|月|日|名|人|本|件|歳|回|個|か所|ヶ|カ|%|％)/;
function headingDepthByText(t) {
  if (t.length > 60) return 0;
  if (RE_NUM_COUNTER.test(t)) return 0;
  // 「。」で終わるものは文 (見出しではない)
  if (/[。．]$/.test(t) && !/^[0-9０-９]+[．.]$/.test(t)) return 0;
  if (RE_H_SUB2.test(t)) return 3;
  if (RE_H_SUB.test(t)) return 2;
  if (RE_H_HYPHEN.test(t) && !RE_RANGE_COUNTER.test(t)) return 2;
  if (RE_H_SECTION.test(t)) return 2;
  if (RE_H_CHAPTER.test(t)) return 1;
  if (RE_H_ROMAN.test(t) && t.length <= 50) return 1;
  if (RE_H_NUM.test(t) && t.length <= 50) return 1;
  if (RE_H_WORDS.test(t)) return 1;
  return 0;
}

// Word の原稿の段落全体 (9割以上) が太字か
function _wholeBold(it) {
  var b = it.block, t, core, cov = 0, i;
  if (!b || !b.fmt || !b.text) return false;
  t = b.text; core = t.replace(/[\s　]/g, "").length;
  if (core === 0) return false;
  for (i = 0; i < b.fmt.length; i++) if (b.fmt[i].bold) cov += t.substring(b.fmt[i].start, b.fmt[i].end).replace(/[\s　]/g, "").length;
  return cov / core >= 0.9;
}

// 前回号の段落スタイル名から見出しの深さを読む (大見出し/中見出し/小見出し)。見出しでなければ 0
function headingDepthByStyle(name) {
  if (!name || /Abstract|注|要旨|表|図/i.test(name)) return 0;
  if (/大見出し|章見出し|見出し\s*[1１]/.test(name)) return 1;
  if (/中見出し|節見出し|見出し\s*[2２]/.test(name)) return 2;
  if (/小見出し|見出し\s*[3３]/.test(name)) return 3;
  return 0;
}

// items: [{ text, level (Word の見出しレベル, 不明なら 0), isTable, isImage }]
// 戻り値: 役割の配列
function classifySequence(items) {
  var roles = [], i, it, t, st = "front", mode = "body", haveTitle = false, depth, lastFig = -10, styleHinted = false;
  // 番号の形による見出しの階層 (原稿の段落だけ)。「（1）」「①」などが続けて並ぶ所は列挙なので見出しにしない
  var hkStack = [], notHead = {}, cand = [], ci, cj;
  // 「1．」の形でも、本文をはさまずに同じ形の行が続く所 (「1．○○」「2．○○」と並べた列挙) は見出しにしない
  var tkey = [];
  for (i = 0; i < items.length; i++) {
    var tt = trimWS(items[i].text);
    cand.push(_newKeyCandidate(items[i], tt));
    tkey.push(cand[i] !== null ? cand[i] : _textHeadKey(items[i], tt));
  }
  for (i = 0; i < items.length; i++) {
    if (tkey[i] === null) continue;
    for (ci = i - 1; ci >= 0 && trimWS(items[ci].text) === "" && !items[ci].isTable && !items[ci].isImage; ci--) {}
    for (cj = i + 1; cj < items.length && trimWS(items[cj].text) === "" && !items[cj].isTable && !items[cj].isImage; cj++) {}
    var vi = headingNumValue(trimWS(items[i].text), tkey[i]);
    if (vi === null) continue;
    if (ci >= 0 && tkey[ci] === tkey[i] && headingNumValue(trimWS(items[ci].text), tkey[ci]) === vi - 1) notHead[i] = true;
    if (cj < items.length && tkey[cj] === tkey[i] && headingNumValue(trimWS(items[cj].text), tkey[cj]) === vi + 1) notHead[i] = true;
  }
  for (i = 0; i < items.length; i++) {
    it = items[i];
    t = trimWS(it.text);
    if (it.isTable) { roles.push("table"); lastFig = i; if (st === "front") st = "body"; continue; }
    if (it.isImage && t === "") { roles.push("figure"); lastFig = i; if (st === "front") st = "body"; continue; }
    if (t === "") { roles.push("empty"); continue; }
    // 文字ボックスの中身 (前付け・本文の判定の流れには影響させない)
    if (it.isBox) { roles.push("box"); continue; }
    // 別の行に立てた数式
    if (it.isMath && (haveTitle || st === "body")) { roles.push("math"); continue; }
    depth = headingDepthByText(t);
    // 長い見出し (50字を超える) でも、番号で始まり段落全体が太字なら見出し (Word の原稿)
    if (depth === 0 && t.length > 50 && t.length <= 120 && !/[。．]$/.test(t) && _wholeBold(it)) depth = headingDepthByText(t.substring(0, 50));
    // 全角スペースで字下げした長めの段落は本文
    // (「第三節　…」「第四章　…」のように、全角スペースで中央に寄せた章・節の見出しは除く)
    if (depth > 0 && it.text.charAt(0) === "　" && t.length > 15 &&
        !((RE_H_CHAPTER.test(t) || RE_H_SECTION.test(t)) && t.length <= 50 && !/[。．]$/.test(t))) depth = 0;
    // Word の箇条書き (「1. データの収集」など) は、見出しスタイルでなければ見出しにしない
    if (it.isList && !(it.level > 0)) depth = 0;
    if (it.level > 0 && t.length <= 80) depth = depth > 0 ? depth : Math.min(it.level, 3);
    // 前回号の段落はスタイル名 (大見出し・中見出し…) をいちばん信用する
    var sd = headingDepthByStyle(it.style);
    if (sd > 0 && t.length <= 80) { depth = sd; styleHinted = true; }
    // 番号の形による階層 (Word の見出しスタイル・前回号のスタイル名がないとき)
    var hk = it.block && sd === 0 ? headingKey(t) : null, byLevel = it.level > 0 && depth > 0;
    if (depth === 0 && cand[i] !== null && !notHead[i] && (hkStack.length > 0 || _wholeBold(it))) depth = -1;
    if (depth > 0 && notHead[i] && sd === 0 && !(it.level > 0)) depth = 0;

    if (st !== "body" && st !== "done") {
      // 最初の段落が見出しなら、題目などの前付けはこのテキストに含まれていない
      if (!haveTitle && depth > 0) { st = "body"; }
      // 「Abstract」「キーワード：」から始まるテキストは、題目が別の枠にある (英文の論文の紙面など)
      else if (!haveTitle && RE_ABS_TITLE.test(t)) { roles.push("abstractTitle"); st = "abstract"; haveTitle = true; continue; }
      else if (!haveTitle && RE_KEYWORDS.test(t)) { roles.push("keywords"); st = "afterKeywords"; haveTitle = true; continue; }
      else if (!haveTitle) { roles.push("title"); haveTitle = true; continue; }
      else if (depth > 0 && !RE_ABS_TITLE.test(t)) { st = "body"; }
      else if (RE_ABS_TITLE.test(t)) { roles.push("abstractTitle"); st = "abstract"; continue; }
      else if (RE_KEYWORDS.test(t)) { roles.push("keywords"); st = "afterKeywords"; continue; }
      else if (st === "abstract") { roles.push("abstract"); continue; }
      else if (st === "afterKeywords") { st = "body"; }
      else if (roles[roles.length - 1] === "title" && RE_SUBTITLE.test(t)) { roles.push("subtitle"); continue; }
      // 題目の直後の、ひらがなを含む長めの1行 (「1969 年から 2025 年までの論文を対象として」など) は副題 (人名ではない)
      else if (roles[roles.length - 1] === "title" && t.length >= 10 && t.length <= 60 && /[ぁ-ん].*[ぁ-ん].*[ぁ-ん]/.test(t) && !RE_AFFIL.test(t) && !/[。．]$/.test(t)) { roles.push("subtitle"); continue; }
      else if (t.length > 80) { st = "body"; }
      else { roles.push(RE_AFFIL.test(t) ? "affiliation" : "author"); continue; }
    }

    // ---- 本文以降 ----
    if (RE_REF_TITLE.test(t)) { roles.push("refTitle"); mode = "ref"; continue; }
    if (RE_NOTE_TITLE.test(t)) { roles.push("noteTitle"); mode = "note"; continue; }
    if (depth < 0 && mode !== "body") depth = 0;
    if (mode === "ref" && depth > 0 && !/^([0-9０-９]|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]|第|付録|補論|Appendix)/i.test(t) && !RE_H_WORDS.test(t)) {
      roles.push("refSub"); continue;
    }
    if (depth !== 0 && it.block && !(mode === "note" && RE_NOTE_ITEM.test(t)) && !(mode === "ref" && !(it.level > 0))) {
      // 番号の付いた見出しは、Word の見出しスタイルより番号の形を優先する
      // (「1．」「2.1」のどちらにも「見出し 1」を付けた原稿があるため)。番号のない見出しは Word のスタイルの階層
      if (sd > 0 || (byLevel && hk === null)) {
        // Word の見出しスタイル (か前回号のスタイル名) で決まった見出し: その階層を覚えておく
        _truncArr(hkStack, Math.min(hkStack.length, depth - 1));
        while (hkStack.length < depth - 1) hkStack.push("L" + (hkStack.length + 1));
        hkStack.push(hk !== null ? hk : "L" + depth);
      } else if (hk !== null) depth = _stackDepth(hkStack, hk);
      else if (depth < 0) depth = 0;
    }
    if (_hTrace !== null) _hTrace.push(t.substring(0, 6) + ":" + hk + ">" + depth + "[" + hkStack.join("|") + "]");
    if (depth < 0) depth = 0;
    if (depth > 0 && !(mode === "note" && RE_NOTE_ITEM.test(t))) {
      // 参考文献の欄の「1 Smith (2000)…」のような数字始まりの行は文献。
      // Word の見出しスタイルが付いているか、付録・章などで始まるときだけ見出しに戻す
      if (mode === "ref" && !(it.level > 0) && !RE_H_WORDS.test(t) && !/^[0-9０-９]+[．.]/.test(t) &&
          !/^(付録|補論|Appendix|第)/i.test(t) && !RE_H_ROMAN.test(t)) { /* 文献 */ }
      else { roles.push(depth === 1 ? "h1" : (depth === 2 ? "h2" : "h3")); mode = "body"; continue; }
    }
    if (mode === "ref") { roles.push(RE_REF_SUB.test(t) ? "refSub" : "ref"); continue; }
    if (mode === "note") { roles.push("note"); continue; }
    if (it.isList) { roles.push("list"); continue; }
    if (RE_FIG_CAPTION.test(t) && t.length < 100 && !RE_FIG_IN_SENTENCE.test(t) && !(/。$/.test(t) && t.length > 40)) { roles.push("figCaption"); lastFig = i; continue; }
    if (RE_FIG_SOURCE.test(t) && (i - lastFig <= 3 || /^(出典|出所)/.test(t))) { roles.push("figSource"); lastFig = i; continue; }
    roles.push("body");
  }
  // 原稿に最上位の見出しがなく、2段目以下だけのときは繰り上げる
  // (Word で「見出し 2」を最上位に使っている場合など)
  if (!styleHinted) {
    var minD = 9, j, dd;
    for (j = 0; j < roles.length; j++) {
      dd = roles[j] === "h1" ? 1 : (roles[j] === "h2" ? 2 : (roles[j] === "h3" ? 3 : 0));
      if (dd > 0 && dd < minD) minD = dd;
    }
    if (minD > 1 && minD < 9) {
      for (j = 0; j < roles.length; j++) {
        dd = roles[j] === "h1" ? 1 : (roles[j] === "h2" ? 2 : (roles[j] === "h3" ? 3 : 0));
        if (dd > 0) roles[j] = "h" + Math.max(1, dd - (minD - 1));
      }
    }
  }
  return roles;
}

// 別のテキストボックスが「題目〜キーワード」の枠らしいかの点数 (-1 = 違う)。
// classifySequence は最初の段落をいつも題目とみなすので、それだけでは決めない。
// 図の説明や囲み記事などの小さな枠を取り違えないよう、要旨・キーワードの有無と
// 段落スタイル名 (題目・著者名など) で確かめる
var FRONT_STYLE_ROLES = { title: 1, subtitle: 1, author: 1, affiliation: 1, abstractTitle: 1, "abstract": 1, keywords: 1 };
function styleFitsRole(name, role) {
  var g = STYLE_GUESS[role], j;
  if (!g || !name) return false;
  if (g[1].test(name)) return false;
  for (j = 0; j < g[0].length; j++) if (g[0][j].test(name)) return true;
  return false;
}
function frontScore(paras) {
  if (!paras || paras.length === 0 || paras.length > 40) return -1;
  var roles = classifySequence(paras), i, has = {}, styleHits = 0, sc = 0, nText = 0;
  var first = -1;
  for (i = 0; i < paras.length; i++) if (trimWS(paras[i].text) !== "") { first = i; break; }
  if (first < 0 || roles[first] !== "title") return -1;
  var t0 = trimWS(paras[first].text), s0 = paras[first].style || "";
  // 図表の題・出典・柱・ノンブル・キャプションの枠は違う
  if (RE_FIG_CAPTION.test(t0) || RE_FIG_SOURCE.test(t0)) return -1;
  if (/柱|ノンブル|キャプション|図表|写真|running|folio|caption/i.test(s0)) return -1;
  for (i = 0; i < paras.length; i++) {
    if (roles[i] === "empty") continue;
    nText++;
    has[roles[i]] = true;
    if (FRONT_STYLE_ROLES[roles[i]] && styleFitsRole(paras[i].style, roles[i])) styleHits++;
  }
  if (nText < 2) return -1;   // 1行だけの枠 (見出し・小さなメモなど) は違う
  if (has.abstractTitle) sc += 3;
  if (has.keywords) sc += 3;
  if (has["abstract"]) sc += 2;
  if (has.author) sc += 1;
  if (has.affiliation) sc += 1;
  if (has.subtitle) sc += 1;
  sc += 2 * styleHits;
  // 見出し・注・文献があるのは本文側の枠
  if (has.h1 || has.h2 || has.h3 || has.noteTitle || has.refTitle) sc -= 3;
  return sc;
}
var FRONT_MIN_SCORE = 3;

// 英文要旨など、前回号のまま残しておく部分の開始段落 (なければ -1)。
// 本文 (見出し・参考文献) の後ろにある「Abstract」のスタイルの段落から後ろを残す。
// 英文の論文の紙面のように、テキストの最初にある Abstract は論文の要旨なので残さない
function preserveStart(paras) {
  var i, t, seenBody = false;
  for (i = 0; i < paras.length; i++) {
    t = trimWS(paras[i].text);
    if (/Abstract|英文要旨/i.test(paras[i].style || "")) {
      if (seenBody) return i;
      continue;
    }
    if (t !== "" && (headingDepthByStyle(paras[i].style) > 0 || headingDepthByText(t) > 0 || RE_REF_TITLE.test(t))) seenBody = true;
  }
  return -1;
}

// 前回号で題目などの枠に入っていた種類 (題目・副題・著者・所属はいつも。要旨・キーワードは
// 前回号でその枠に入っていたときだけ。英文の論文の紙面では要旨が本文の枠にある)
function frontRoleSet(frontParas) {
  var set = { title: 1, subtitle: 1, author: 1, affiliation: 1 }, roles = classifySequence(frontParas), i;
  for (i = 0; i < roles.length; i++) {
    if (roles[i] === "abstractTitle" || roles[i] === "abstract" || roles[i] === "keywords") set[roles[i]] = 1;
  }
  return set;
}

// 原稿の段落を、題目などの枠に入れる分と本文の枠に入れる分に分ける
function splitFrontItems(built, set) {
  var fi = [], bi = [], x, inFront = true, ro;
  for (x = 0; x < built.items.length; x++) {
    ro = built.items[x].role === "blank" ? built.items[x].forRole : built.items[x].role;
    if (inFront && !set[ro]) inFront = false;
    (inFront ? fi : bi).push(built.items[x]);
  }
  while (fi.length > 0 && fi[fi.length - 1].role === "blank") fi.pop();
  while (bi.length > 0 && bi[0].role === "blank") bi.shift();
  return { front: { items: fi, notes: 0, footnotes: built.footnotes },
           body: { items: bi, notes: built.notes, footnotes: built.footnotes, warnings: built.warnings } };
}

// ------------------------------------------------------------
// 前回号の紙面から体裁を学習する
// ------------------------------------------------------------

function defaultProfile() {
  return {
    styles: {}, variants: {}, ctxSeen: {},
    bodyIndent: true, abstractIndent: true,
    headingDigits: "han",
    h1Sep: "．", h2Sep: "　",
    noteRefOpen: "（", noteRefClose: "）", noteRefPad: "",
    noteNumPad: " ", noteNumSep: "\t", noteCont: "\t",
    refUrlTab: true,
    labels: { abstractTitle: null, noteTitle: "《注》", refTitle: null, keywords: null },
    charStyles: { noteRef: null, dash: null, keywordsLabel: null, figSourceLabel: null, speaker: null },
    // 座談会などの話し手の名前 (段落の頭の「石井　」): 文字スタイルがなければ書体、名前の後ろの区切り、字下げ
    speakerFont: null, speakerSep: null, speakerIndent: false,
    blankBefore: {}, blankStyle: {},
    learnedFrom: 0
  };
}

function _mostCommon(counter) {
  var k, best = null, bn = 0, total = 0;
  for (k in counter) {
    if (!counter.hasOwnProperty(k)) continue;
    total += counter[k];
    if (counter[k] > bn) { bn = counter[k]; best = k; }
  }
  return { key: best, count: bn, total: total };
}

function _inc(obj, key) { obj[key] = (obj[key] || 0) + 1; }

// 文字スタイルの区間のうち、[start, end) と重なるものの名前
function _runAt(runs, start, end) {
  var i;
  if (!runs) return null;
  for (i = 0; i < runs.length; i++) {
    if (runs[i].start < end && runs[i].end > start) return runs[i].name;
  }
  return null;
}

// [start, end) をちょうど覆う文字スタイル (後ろの区切りまでは含んでよい) の名前 / null
function _runCovering(runs, start, end, slack) {
  var i;
  if (!runs) return null;
  for (i = 0; i < runs.length; i++) {
    if (runs[i].start <= start && runs[i].end >= end && runs[i].end <= end + slack) return runs[i].name;
  }
  return null;
}

// oldParas: [{ text, style, level, isTable, isImage, runs:[{start,end,name}] }]
function learnProfile(oldParas) {
  var p = defaultProfile();
  var roles = classifySequence(oldParas), i, r, t, style, raw;
  var styleCount = {}, ctxCount = {}, bodyN = 0, bodyIndented = 0;
  var noteRefCs = {}, dashCs = {}, kwCs = {}, srcCs = {}, contPrefix = {}, urlTab = 0, urlN = 0;
  var roleN = {}, blankN = {}, blankSt = {}, numPad = {}, refPad = {}, absN = 0, absIndented = 0;
  var spkCs = {}, spkFont = {}, spkSep = {}, spkN = 0, spkInd = 0;
  var m, re;
  for (i = 0; i < oldParas.length; i++) {
    r = roles[i];
    if (r === "empty") continue;
    // この種類の段落の前に空行があるか
    _inc(roleN, r);
    var pj = i - 1; while (pj >= 0 && roles[pj] === "empty") pj--;
    var prevHeadingish = pj >= 0 && HEADINGISH[roles[pj]];
    if (prevHeadingish) { roleN[r]--; }
    else if (i > 0 && roles[i - 1] === "empty") {
      _inc(blankN, r);
      if (!blankSt[r]) blankSt[r] = {};
      if (oldParas[i - 1].style) _inc(blankSt[r], oldParas[i - 1].style);
    }
    raw = oldParas[i].text;
    t = trimWS(raw);
    style = oldParas[i].style;
    if (!styleCount[r]) styleCount[r] = {};
    if (style) _inc(styleCount[r], style);
    // 前後の役割ごとの変化形 (例: 中見出しの直前の大見出し、表の直後の本文)
    var prev = i > 0 ? roles[i - 1] : "", next = i + 1 < roles.length ? roles[i + 1] : "";
    var j = i - 1; while (j >= 0 && roles[j] === "empty") j--; prev = j >= 0 ? roles[j] : "";
    j = i + 1; while (j < roles.length && roles[j] === "empty") j++; next = j < roles.length ? roles[j] : "";
    if (style) {
      if (!ctxCount[r + ">" + next]) ctxCount[r + ">" + next] = {};
      _inc(ctxCount[r + ">" + next], style);
      if (!ctxCount[r + "<" + prev]) ctxCount[r + "<" + prev] = {};
      _inc(ctxCount[r + "<" + prev], style);
    }
    // 座談会などの話し手の名前: 段落の頭の短い名前に文字スタイル (か、ほかと違う書体) が当たっているか
    var spk = r !== "h1" && r !== "h2" && r !== "h3" && r !== "title" ? matchSpeaker(raw) : null, spkHit = false;
    if (spk && !RE_NOT_SPEAKER.test(spk.name)) {
      var scs0 = _runCovering(oldParas[i].runs, spk.indent.length, spk.indent.length + spk.name.length, spk.sep.length);
      if (scs0) { _inc(spkCs, scs0); spkHit = true; }
      else if (oldParas[i].leadFont && oldParas[i].leadFont.font && oldParas[i].leadFont.font !== oldParas[i].leadFont.rest &&
               oldParas[i].leadFont.len === spk.indent.length + spk.name.length) { _inc(spkFont, oldParas[i].leadFont.font); spkHit = true; }
      if (spkHit) { spkN++; if (spk.indent !== "") spkInd++; _inc(spkSep, spk.sep); }
    }
    // 本文の字下げは、話し手の名前で始まる段落を除いて数える (名前の段落は字下げしないことが多い)
    if (r === "body" && !spkHit) { bodyN++; if (raw.charAt(0) === "　") bodyIndented++; }
    if (r === "abstract") { absN++; if (raw.charAt(0) === "　") absIndented++; }
    if (r === "h1") {
      var hn1 = readHeadingNumber(t);
      if (hn1 !== null && hn1.nums.length === 1 && hn1.sep !== "") {
        p.headingDigits = /[０-９]/.test(hn1.numText) ? "zen" : "han";
        p.h1Sep = hn1.sep;
      }
    }
    if (r === "h2") {
      var hn2 = readHeadingNumber(t);
      if (hn2 !== null && hn2.nums.length >= 2 && hn2.sep !== "") p.h2Sep = hn2.sep;
    }
    if (r === "abstractTitle") p.labels.abstractTitle = t;
    if (r === "noteTitle") p.labels.noteTitle = t;
    if (r === "refTitle") p.labels.refTitle = t;
    if (r === "keywords") {
      m = RE_KEYWORDS.exec(t);
      if (m) {
        p.labels.keywords = m[0];
        var kcs = _runAt(oldParas[i].runs, raw.indexOf(m[0]), raw.indexOf(m[0]) + m[0].length);
        if (kcs) _inc(kwCs, kcs);
      }
    }
    if (r === "figSource") {
      m = RE_FIG_SOURCE.exec(t);
      if (m) { var scs = _runAt(oldParas[i].runs, raw.indexOf(m[0]), raw.indexOf(m[0]) + m[0].length); if (scs) _inc(srcCs, scs); }
    }
    if (r === "note") {
      var pn = readParenNumber(raw, 0);
      if (pn !== null) {
        // 「（ 1 ）＋タブ」の番号の行: 1桁の番号の空白と、番号の後ろの区切りを覚える
        if (pn.digits.length === 1) _inc(numPad, pn.pad === "" ? "none" : pn.pad);
        if (pn.after !== "") p.noteNumSep = pn.after;
      } else {
        // 番号のない行は、前の注の続きの行 (先頭の字下げを覚える)
        m = /^[\t 　]*/.exec(raw);
        _inc(contPrefix, m[0]);
      }
    }
    if (r === "ref" && /^[\s　]*https?:/.test(raw)) { urlN++; if (raw.charAt(0) === "\t") urlTab++; }
    // 本文中の注番号の書き方と文字スタイル
    if (r === "body" || r === "title" || r === "h1" || r === "h2") {
      re = /[（(]([\s　\u2002-\u200A]*)[0-9０-９]{1,3}([\s　\u2002-\u200A]*)[）)]/g;
      while ((m = re.exec(raw)) !== null) {
        var ncs = _runAt(oldParas[i].runs, m.index, m.index + m[0].length);
        if (ncs) {
          _inc(noteRefCs, ncs);
          var rp = readParenNumber(m[0], 0);
          if (rp !== null && rp.digits.length === 1) _inc(refPad, rp.pad === "" ? "none" : rp.pad);
        }
      }
    }
    if (r === "subtitle" || r === "title") {
      re = /[―—─]+/g;
      while ((m = re.exec(raw)) !== null) {
        var dcs = _runAt(oldParas[i].runs, m.index, m.index + m[0].length);
        if (dcs) _inc(dashCs, dcs);
      }
    }
  }
  var k, mc;
  for (k in styleCount) {
    if (!styleCount.hasOwnProperty(k)) continue;
    mc = _mostCommon(styleCount[k]);
    if (mc.key) p.styles[k] = mc.key;
  }
  for (k in ctxCount) {
    if (!ctxCount.hasOwnProperty(k)) continue;
    p.ctxSeen[k] = true;
    var base = p.styles[k.split(/[<>]/)[0]];
    mc = _mostCommon(ctxCount[k]);
    if (mc.key && mc.key !== base && mc.count / mc.total >= 0.6 && (mc.total === 1 || mc.count >= 2)) p.variants[k] = mc.key;
  }
  if (bodyN > 0) p.bodyIndent = bodyIndented / bodyN >= 0.5;
  p.abstractIndent = absN > 0 ? absIndented / absN >= 0.5 : p.bodyIndent;
  mc = _mostCommon(numPad); if (mc.key !== null) p.noteNumPad = mc.key === "none" ? "" : mc.key;
  mc = _mostCommon(refPad); if (mc.key !== null) p.noteRefPad = mc.key === "none" ? "" : mc.key;
  if (urlN > 0) p.refUrlTab = urlTab / urlN >= 0.5;
  mc = _mostCommon(contPrefix); if (mc.key !== null) p.noteCont = mc.key;
  p.charStyles.noteRef = _mostCommon(noteRefCs).key;
  p.charStyles.dash = _mostCommon(dashCs).key;
  p.charStyles.keywordsLabel = _mostCommon(kwCs).key;
  p.charStyles.figSourceLabel = _mostCommon(srcCs).key;
  // 話し手の名前は、3か所以上あれば座談会などの形式とみなす
  if (spkN >= 3) {
    p.charStyles.speaker = _mostCommon(spkCs).key;
    if (!p.charStyles.speaker) p.speakerFont = _mostCommon(spkFont).key;
    p.speakerSep = _mostCommon(spkSep).key;
    p.speakerIndent = spkInd / spkN >= 0.5;
  }
  for (k in roleN) {
    if (!roleN.hasOwnProperty(k)) continue;
    if (blankN[k] && blankN[k] / roleN[k] >= 0.5) {
      p.blankBefore[k] = true;
      if (blankSt[k]) p.blankStyle[k] = _mostCommon(blankSt[k]).key;
    }
  }
  // 句読点 (「、」か「，」か、「。」か「．」か)
  var pc = { "、": 0, "，": 0, "。": 0, "．": 0 }, pk;
  for (i = 0; i < oldParas.length; i++) {
    r = roles[i];
    if (r !== "body" && r !== "abstract" && r !== "note") continue;
    countPunctInto(oldParas[i].text, pc);
  }
  p.punct = { counts: pc, comma: _dominant(pc["、"], pc["，"], "、", "，"), period: _dominant(pc["。"], pc["．"], "。", "．") };
  // 英数字 (全角か半角か)・括弧 (全角か半角か)
  var cc = { zenAlnum: 0, hanAlnum: 0, hanBracket: 0, zenBracket: 0, ja: 0 };
  for (i = 0; i < oldParas.length; i++) {
    r = roles[i];
    if (r !== "body" && r !== "abstract" && r !== "note" && r !== "ref") continue;
    countCharClassesInto(oldParas[i].text, cc);
  }
  p.charPref = {
    alnum: _dominant(cc.hanAlnum, cc.zenAlnum, "han", "zen"),
    bracket: _dominant(cc.zenBracket, cc.hanBracket, "full", "half"),
    counts: cc
  };
  p.learnedFrom = oldParas.length;
  p.oldRoles = roles;
  return p;
}

// ------------------------------------------------------------
// 原稿 → 流し込み用の段落列
// ------------------------------------------------------------

function _noteNum(n, p) {
  var s = String(n);
  if (p.noteNumPad && s.length === 1) return "（" + p.noteNumPad + s + p.noteNumPad + "）";
  return "（" + s + "）";
}

function _noteRef(n, p) {
  var s = String(n);
  return p.noteRefOpen + (p.noteRefPad && s.length === 1 ? p.noteRefPad + s + p.noteRefPad : s) + p.noteRefClose;
}

// 「（ 1 ）」のような括弧付きの番号を pos から読む
// 戻り値: { pad: 括弧と数字の間の空白, digits: "1", after: 括弧の後ろの空白・タブ, end } / なければ null
function readParenNumber(t, pos) {
  var i = pos, n = t.length, pad = "", digits = "", after = "", ch = t.charAt(i);
  if (ch !== "\uFF08" && ch !== "(") return null;
  i++;
  while (i < n && _isSpaceChar(t.charAt(i))) { pad += t.charAt(i); i++; }
  while (i < n && _isDigitChar(t.charAt(i))) { digits += t.charAt(i); i++; }
  if (digits === "") return null;
  while (i < n && _isSpaceChar(t.charAt(i))) i++;
  ch = t.charAt(i);
  if (ch !== "\uFF09" && ch !== ")") return null;
  i++;
  while (i < n && (_isSpaceChar(t.charAt(i)) || t.charAt(i) === "\t")) { after += t.charAt(i); i++; }
  return { pad: pad, digits: digits, after: after, end: i };
}

// ---- 見出しの先頭の番号を1文字ずつ読む ----
// InDesign の JavaScript は、正規表現の「( )」で取り出した部分が空になる不具合があるため、
// 番号の取り出しには正規表現を使わない。
function _isDigitChar(ch) { return (ch >= "0" && ch <= "9") || (ch >= "\uFF10" && ch <= "\uFF19"); }
function _isSpaceChar(ch) { return ch === " " || ch === "\t" || ch === "\u3000" || (ch >= "\u2002" && ch <= "\u200A"); }

// 戻り値: { nums: ["2","1"], numText: "2.1", sep: 番号の後ろの区切り (空白・「．」など), punct: 区切りの記号, end: 本文の始まり }
// 番号で始まらなければ null
function readHeadingNumber(t) {
  var i = 0, n = t.length, nums = [], cur = "", ch;
  while (i < n && _isDigitChar(t.charAt(i))) { cur += t.charAt(i); i++; }
  if (cur === "") return null;
  nums.push(cur);
  while (i + 1 < n && (t.charAt(i) === "." || t.charAt(i) === "\uFF0E") && _isDigitChar(t.charAt(i + 1))) {
    i++; cur = "";
    while (i < n && _isDigitChar(t.charAt(i))) { cur += t.charAt(i); i++; }
    nums.push(cur);
  }
  var numEnd = i, j = i, punct = "";
  while (j < n && _isSpaceChar(t.charAt(j))) j++;
  ch = j < n ? t.charAt(j) : "";
  if (ch === "\uFF0E" || ch === "." || ch === "\u3001") { punct = ch; j++; }
  while (j < n && _isSpaceChar(t.charAt(j))) j++;
  return { nums: nums, numText: t.substring(0, numEnd), sep: t.substring(numEnd, j), punct: punct, end: j };
}

function _normHeading(t, role, p) {
  var h = readHeadingNumber(t), num;
  if (h === null) return t;
  // 「2 -3　統計解析」「1-2．方法」のような番号は変えない
  if (/^[-－‐−]/.test(t.substring(h.end)) || /^[\s　]*[-－‐−]/.test(t.substring(h.numText.length))) return t;
  // 番号の形 (「1．」か「1.1」か) で整える。種類 (大見出し/中見出し) とは限らず一致しないため
  if (h.nums.length === 1) {
    // 「1．はじめに」「1 はじめに」の形だけ (「2020年…」のような数字始まりの文は変えない)
    if (h.punct === "" && h.sep === "") return t;
    num = p.headingDigits === "zen" ? toZenDigits(h.numText) : toHanDigits(h.numText);
    return num + p.h1Sep + t.substring(h.end);
  }
  num = h.nums.join(p.headingDigits === "zen" ? "\uFF0E" : ".");
  num = p.headingDigits === "zen" ? toZenDigits(num) : toHanDigits(num);
  return num + p.h2Sep + t.substring(h.end);
}

// 原稿 (readDocxManuscript の結果) を役割付きの段落列にする
// 戻り値: { items:[{role, text, refs:[{start,len}], dash:[], label:{start,len}, table, image}], notes:n, warnings:[] }
function buildItems(ms, p) {
  var blocks = ms.blocks, seq = [], i, b;
  for (i = 0; i < blocks.length; i++) {
    b = blocks[i];
    if (b.type === "table") seq.push({ text: "", level: 0, isTable: true, isImage: false, block: b });
    else seq.push({ text: b.text, level: b.level, isTable: false, isImage: !!b.image, isList: !!b.isList, isMath: !!b.mathDisplay, isBox: !!b.box, block: b, forceRole: b.forceRole });
  }
  // 題目の段落に改行があれば、題目と副題に分ける
  var firstIdx = -1;
  for (i = 0; i < seq.length; i++) if (!seq[i].isTable && trimWS(seq[i].text) !== "") { firstIdx = i; break; }
  if (firstIdx >= 0 && seq[firstIdx].text.indexOf("\n") > 0) {
    var tb = seq[firstIdx].block, cut = tb.text.indexOf("\n");
    var head = { type: "p", text: tb.text.substring(0, cut), styleId: tb.styleId, level: 0, refs: [], image: null,
                 fmt: clipSpans(tb.fmt, 0, cut, 0) };
    var tail = { type: "p", text: tb.text.substring(cut + 1).replace(/\n/g, ""), styleId: tb.styleId, level: 0, refs: [], image: null,
                 fmt: clipSpans(tb.fmt, cut + 1, tb.text.length, cut + 1) };
    var r;
    for (r = 0; r < tb.refs.length; r++) {
      if (tb.refs[r].pos <= cut) head.refs.push(tb.refs[r]);
      else tail.refs.push({ pos: tb.refs[r].pos - cut - 1, kind: tb.refs[r].kind, id: tb.refs[r].id, sup: tb.refs[r].sup });
    }
    seq.splice(firstIdx, 1,
      { text: head.text, level: 0, isTable: false, isImage: false, block: head },
      { text: tail.text, level: 0, isTable: false, isImage: false, block: tail, forceRole: "subtitle" });
  }
  var roles = classifySequence(seq);
  for (i = 0; i < seq.length; i++) if (seq[i].forceRole && roles[i] !== "empty") roles[i] = seq[i].forceRole;

  // 座談会などの話し手の名前 (前回号で名前に文字スタイルか書体が当たっていたときだけ)
  var speakers = (p.charStyles.speaker || p.speakerFont) ? findSpeakers(seq, roles) : null;
  if (speakers) {
    // 話し手の名前で始まる最初の段落から後ろは本文 (短い段落が著者名・所属と判定されないように)
    var firstSpk = -1, si;
    for (si = 0; si < seq.length; si++) if (_speakerAt(seq[si].text || "", speakers)) { firstSpk = si; break; }
    if (firstSpk >= 0) {
      for (si = firstSpk; si < seq.length; si++) {
        if (roles[si] === "author" || roles[si] === "affiliation" || roles[si] === "subtitle" || roles[si] === "abstract") roles[si] = "body";
      }
    }
  }
  // 手で打った注 (「註」の見出しの後ろに「1)…」と並べ、本文に上付きの「1)」を打ったもの) があるか
  var manualNotes = false, mi;
  for (mi = 0; mi < roles.length; mi++) {
    if (roles[mi] === "note" && RE_MANUAL_NOTE_NUM.test(trimWS(seq[mi].text))) { manualNotes = true; break; }
  }
  // 注番号は本文中に出てきた順。Word の脚注は InDesign の脚注にするので別に数える
  var noteOrder = [], noteNo = {}, items = [], warnings = [], footnotes = [], fnNo = {};
  for (i = 0; i < seq.length; i++) {
    b = seq[i].block;
    if (!b.refs) continue;
    // 表の中の注番号も、表の中の順 (行ごとに左から) に数える
    var brefs = b.type === "table" ? _flatTableRefs(b) : b.refs, q;
    for (q = 0; q < brefs.length; q++) {
      var key = brefs[q].kind + ":" + brefs[q].id;
      if (brefs[q].kind === "footnote") {
        if (fnNo[key] === undefined) {
          var fpar = ms.footnotes[brefs[q].id], ftxt = [], fq, ffmt = [], flen = 0;
          if (!fpar) { warnings.push("脚注 " + (footnotes.length + 1) + " の本文が見つかりませんでした"); fpar = [""]; }
          for (fq = 0; fq < fpar.length; fq++) {
            var ft = trimWS(fpar[fq]);
            if (ft === "" && fq !== 0) continue;
            if (ftxt.length > 0) flen += 1;   // 段落の区切り "\r"
            var fl = /^[\s　]*/.exec(fpar[fq])[0].length;
            var fsp = fpar.fmt && fpar.fmt[fq] ? clipSpans(fpar.fmt[fq], fl, fl + ft.length, fl) : [];
            moveSpans(fsp, flen);
            ffmt = ffmt.concat(fsp);
            ftxt.push(ft);
            flen += ft.length;
          }
          fnNo[key] = footnotes.length;
          footnotes.push({ text: ftxt.join("\r"), fmt: splitJaItalic(ffmt, ftxt.join("\r")) });
        }
      } else if (!noteNo[key]) { noteOrder.push(brefs[q]); noteNo[key] = noteOrder.length; }
    }
  }

  var noteInsertAt = -1, emptyAt = -1;
  for (i = 0; i < seq.length; i++) {
    var role = roles[i];
    b = seq[i].block;
    // 原稿の空行 (空の段落): 次に入る段落に印を付けておく (後ろで空行にする)
    if (emptyAt >= 0 && items.length > emptyAt) { items[emptyAt]._wordBlank = true; emptyAt = -1; }
    if (role === "empty") { if (emptyAt < 0) emptyAt = -2; continue; }
    if (emptyAt === -2) emptyAt = items.length;
    if (role === "refTitle" && noteInsertAt < 0) noteInsertAt = items.length;
    if (role === "table") {
      if (b.lostRefs) warnings.push("表の中の表にある注 " + b.lostRefs + " 件は取り込めませんでした (表の中の注番号を確認してください)");
      var tr2 = _tableWithRefs(b, fnNo, noteNo, p);
      var titem = { role: "table", text: "■表■", table: tr2.table, cellFmt: tableCellFmt(tr2.table) };
      if (tr2.cellRefs) titem.cellRefs = tr2.cellRefs;
      items.push(titem);
      continue;
    }
    if (role === "figure") { items.push({ role: "figure", text: "■図■", image: b.image }); continue; }
    var text = b.text.replace(/\n/g, "\n"), refs = [], k, off = 0, sorted = b.refs.slice(0);
    var srcFmt = b.fmt;
    // 手で打った上付きの注番号 (「1)」「(1)」など) は、前回号の注番号の書き方に置き換える
    if (manualNotes && role !== "note" && b.fmt && b.fmt.length > 0) {
      var mc = _cutManualNoteRefs(text, b.fmt, sorted);
      if (mc !== null) { text = mc.text; srcFmt = mc.fmt; sorted = mc.refs; }
    }
    sorted.sort(function (x, y) { return x.pos - y.pos; });
    // 注番号を差し込む
    var out = "";
    var last = 0, marks = [], fm = [], fi, supMarks = [];
    if (srcFmt) for (fi = 0; fi < srcFmt.length; fi++) fm.push(_copySpan(srcFmt[fi]));
    for (k = 0; k < sorted.length; k++) {
      out += text.substring(last, sorted[k].pos);
      last = sorted[k].pos;
      if (sorted[k].kind === "footnote") {
        // 脚注は位置だけ覚えておき、流し込むときに InDesign の脚注を入れる
        refs.push({ start: out.length, len: 0, footnote: fnNo[sorted[k].kind + ":" + sorted[k].id] });
        continue;
      }
      var n = sorted[k].kind === "manual" ? sorted[k].n : noteNo[sorted[k].kind + ":" + sorted[k].id];
      var mark = _noteRef(n, p);
      refs.push({ start: out.length, len: mark.length });
      marks.push({ pos: sorted[k].pos, len: mark.length });
      if (sorted[k].sup) supMarks.push({ start: out.length, end: out.length + mark.length });
      out += mark;
    }
    out += text.substring(last);
    shiftSpansForMarks(fm, marks);
    // Word で上付きだった注番号は、入れた注番号の文字も上付きにする
    // (前回号に注番号の文字スタイルがあれば、流し込むときにそちらを当てる)
    if (supMarks.length > 0) fm = _flagRanges(fm, supMarks, "sup");
    // 体裁の調整
    var lead = /^[ \t]*/.exec(out)[0].length;
    if (lead > 0) { out = out.substring(lead); for (k = 0; k < refs.length; k++) refs[k].start = Math.max(0, refs[k].start - lead); moveSpans(fm, -lead); }
    var tr = /[\s　\u200B-\u200D\uFEFF]+$/.exec(out); if (tr) out = out.substring(0, out.length - tr[0].length);
    for (k = 0; k < refs.length; k++) if (refs[k].start > out.length) refs[k].start = out.length;
    fm = fitSpans(fm, out.length);
    var shift = 0, speakerSpan = null;
    if (role === "h1" || role === "h2" || role === "h3") {
      var before = out;
      out = _normHeading(trimWS(out), role, p);
      if (out.length !== before.length) {
        // 見出しの番号の書き方を変えたぶん、後ろの注番号・飾りの位置をずらす
        for (k = 0; k < refs.length; k++) refs[k].start += out.length - before.length;
        moveSpans(fm, out.length - before.length);
      }
    } else if (role === "body" && speakers && _speakerAt(out, speakers)) {
      // 話し手の名前で始まる段落: 前回号と同じ字下げ・区切りにして、名前に印を付ける
      var sm = _speakerAt(out, speakers), sOld = sm.all.length, sNew = (p.speakerIndent ? "\u3000" : "") + sm.name + (p.speakerSep || sm.sep);
      out = sNew + out.substring(sOld);
      for (k = 0; k < refs.length; k++) refs[k].start += sNew.length - sOld;
      moveSpans(fm, sNew.length - sOld);
      speakerSpan = { start: p.speakerIndent ? 1 : 0, len: sm.name.length };
    } else if (role === "body") {
      if (p.bodyIndent && out.charAt(0) !== "　") { out = "　" + out; shift = 1; }
    } else if (role === "abstract") {
      if (p.abstractIndent && out.charAt(0) !== "　") { out = "　" + out; shift = 1; }
    } else if (role === "abstractTitle" && p.labels.abstractTitle) {
      out = p.labels.abstractTitle; fm = [];
    } else if (role === "refTitle" && p.labels.refTitle && !/注/.test(out) && !/注/.test(p.labels.refTitle)) {
      // 「引用文献」「文献」などの言い換えは前回号の表記にそろえる (「注・参考文献」はそのまま)
      out = p.labels.refTitle; fm = [];
    } else if (role === "noteTitle" && p.labels.noteTitle) {
      out = p.labels.noteTitle; fm = [];
    } else if (role === "keywords" && p.labels.keywords) {
      var kb = out.length;
      out = out.replace(RE_KEYWORDS, p.labels.keywords);
      moveSpans(fm, out.length - kb);
    } else if (role === "note" && RE_MANUAL_NOTE_NUM.test(out)) {
      // 手で打った注の番号 (「1)」「（1）」など) は、前回号の注の番号の書き方 (「（ 1 ）＋タブ」など) にする
      var nm0 = RE_MANUAL_NOTE_NUM.exec(out), nn0 = parseInt(toHanDigits(nm0[0]).replace(/[^0-9]/g, ""), 10);
      var npre = _noteNum(nn0, p) + p.noteNumSep, olen = nm0[0].length;
      out = npre + out.substring(olen);
      moveSpans(fm, npre.length - olen);
      for (k = 0; k < refs.length; k++) refs[k].start += npre.length - olen;
      fm = fitSpans(fm, out.length);
      var keepF = [];
      for (k = 0; k < fm.length; k++) if (fm[k].start >= npre.length) keepF.push(fm[k]);
      fm = keepF;
    } else if (role === "ref" && p.refUrlTab && /^https?:/.test(out)) {
      out = "\t" + out; shift = 1;
    } else {
      var ob = out.length;
      out = out.replace(/^[　]+/, "");
      moveSpans(fm, out.length - ob);
    }
    if (shift) { for (k = 0; k < refs.length; k++) refs[k].start += shift; moveSpans(fm, shift); }
    fm = fitSpans(fm, out.length);
    if (HEADINGISH[role] || role === "keywords") fm = dropWholeParaEmphasis(fm, out);
    fm = splitJaItalic(fm, out);
    var item = { role: role, text: out, refs: refs, fmt: fm };
    if (speakerSpan) item.speaker = speakerSpan;
    if (b.math) item.math = b.math;
    // 縦の分数などがある別行の式で、式だけの段落なら、Word で PDF にして配置できる
    if (role === "math" && b.mathComplex && b.mathIdx && !b.hasText && refs.length === 0) item.mathPdfIdx = b.mathIdx;
    if (b.mathComplex) item.mathComplex = b.mathComplex;
    if (b.mathSpecial) item.mathSpecial = true;
    if (role === "keywords") { var km = RE_KEYWORDS.exec(out); if (km) item.label = { start: 0, len: km[0].length }; }
    if (role === "figSource") { var sm = RE_FIG_SOURCE.exec(out); if (sm) item.label = { start: 0, len: sm[0].length }; }
    if (role === "box") {
      // 別々の文字ボックスが続くときは、空行で区切る (段落の囲み罫などが1つにつながらないように)
      item.box = b.box;
      var pvb = items.length > 0 ? items[items.length - 1] : null;
      if (pvb && pvb.role === "box" && pvb.box !== b.box) items.push({ role: "blank", forRole: "box", text: "", refs: [] });
    }
    if (role === "title" || role === "subtitle") {
      var dre = /[―—─]+/g, dm; item.dash = [];
      while ((dm = dre.exec(out)) !== null) item.dash.push({ start: dm.index, len: dm[0].length });
    }
    items.push(item);
  }

  // 文末脚注・脚注を「注」としてまとめる (参考文献の前。なければ末尾)
  if (noteOrder.length > 0) {
    var noteItems = [{ role: "noteTitle", text: p.labels.noteTitle || "《注》", refs: [] }], nn;
    for (nn = 0; nn < noteOrder.length; nn++) {
      var src = noteOrder[nn].kind === "endnote" ? ms.endnotes : ms.footnotes;
      var paras = src[noteOrder[nn].id];
      if (!paras) { warnings.push("注" + (nn + 1) + " の本文が見つかりませんでした"); paras = [""]; }
      var first = true, pi;
      for (pi = 0; pi < paras.length; pi++) {
        var nt = trimWS(paras[pi]);
        if (nt === "" && !first) continue;
        var pre = first ? _noteNum(nn + 1, p) + p.noteNumSep : p.noteCont;
        var nl = /^[\s　]*/.exec(paras[pi])[0].length;
        var nfm = paras.fmt && paras.fmt[pi] ? clipSpans(paras.fmt[pi], nl, nl + nt.length, nl) : [];
        moveSpans(nfm, pre.length);
        noteItems.push({ role: "note", text: pre + nt, refs: [], fmt: splitJaItalic(nfm, pre + nt) });
        first = false;
      }
    }
    if (noteInsertAt < 0) noteInsertAt = items.length;
    items = items.slice(0, noteInsertAt).concat(noteItems, items.slice(noteInsertAt));
  }
  if (emptyAt >= 0 && items.length > emptyAt) items[emptyAt]._wordBlank = true;
  // 前回号で空行が入っていた種類の段落の前に空行を入れる。
  // 原稿で空行を入れてある所 (本文の流れの中。見出しの前後・前付けは段落スタイルに任せる) にも空行を入れる
  var withBlanks = [], w, wordBlanks = 0;
  for (w = 0; w < items.length; w++) {
    var prevItem = withBlanks.length > 0 ? withBlanks[withBlanks.length - 1] : null;
    if (p.blankBefore[items[w].role] && prevItem !== null && prevItem.role !== "blank" && !HEADINGISH[prevItem.role]) {
      withBlanks.push({ role: "blank", forRole: items[w].role, text: "", refs: [] });
    } else if (items[w]._wordBlank && items[w].role !== "blank" && prevItem !== null && prevItem.role !== "blank" && !HEADINGISH[prevItem.role] &&
               !NO_WORD_BLANK[items[w].role] && !NO_WORD_BLANK[prevItem.role]) {
      withBlanks.push({ role: "blank", forRole: items[w].role, text: "", refs: [], wordBlank: true });
      wordBlanks++;
    }
    withBlanks.push(items[w]);
  }
  return { items: withBlanks, notes: noteOrder.length, footnotes: footnotes, warnings: warnings, wordBlanks: wordBlanks };
}

// 表の中の注番号を、表の中の順 (行ごとに左から) に並べる
function _flatTableRefs(tb) {
  var out = [], r, c, k, list;
  if (!tb.refs) return out;
  for (r = 0; r < tb.refs.length; r++) for (c = 0; c < tb.refs[r].length; c++) {
    list = tb.refs[r][c].slice(0);
    list.sort(function (x, y) { return x.pos - y.pos; });
    for (k = 0; k < list.length; k++) out.push(list[k]);
  }
  return out;
}

// 表のセルの注番号: 文末脚注は本文と同じく番号の文字 (「（1）」など) をセルに入れ、
// 脚注は位置だけ覚える (流し込むときにセルの中に InDesign の脚注を入れる)
// 戻り値: { table: 注番号を入れた表, cellRefs: [行][列] → [{ start, len, footnote? }] (注がなければ null) }
function _tableWithRefs(b, fnNo, noteNo, p) {
  var rows = [], fmts = [], cellRefs = [], has = false, r, c, k;
  for (r = 0; r < b.rows.length; r++) {
    rows.push([]); fmts.push([]); cellRefs.push([]);
    for (c = 0; c < b.rows[r].length; c++) {
      var text = b.rows[r][c], fm = [], src = b.fmts && b.fmts[r] && b.fmts[r][c] ? b.fmts[r][c] : [];
      for (k = 0; k < src.length; k++) fm.push(_copySpan(src[k]));
      var refs = b.refs && b.refs[r] && b.refs[r][c] ? b.refs[r][c].slice(0) : [];
      if (refs.length === 0) { rows[r].push(text); fmts[r].push(fm); cellRefs[r].push([]); continue; }
      refs.sort(function (x, y) { return x.pos - y.pos; });
      var out = "", last = 0, marks = [], cr = [], supM = [];
      for (k = 0; k < refs.length; k++) {
        out += text.substring(last, refs[k].pos);
        last = refs[k].pos;
        var key = refs[k].kind + ":" + refs[k].id;
        if (refs[k].kind === "footnote") { cr.push({ start: out.length, len: 0, footnote: fnNo[key] }); continue; }
        var mark = _noteRef(noteNo[key], p);
        cr.push({ start: out.length, len: mark.length });
        marks.push({ pos: refs[k].pos, len: mark.length });
        if (refs[k].sup) supM.push({ start: out.length, end: out.length + mark.length });
        out += mark;
      }
      out += text.substring(last);
      shiftSpansForMarks(fm, marks);
      if (supM.length > 0) fm = _flagRanges(fm, supM, "sup");
      rows[r].push(out); fmts[r].push(fm); cellRefs[r].push(cr);
      has = true;
    }
  }
  return { table: { type: "table", rows: rows, fmts: fmts, widths: b.widths, merges: b.merges || [], lostRefs: b.lostRefs || 0 }, cellRefs: has ? cellRefs : null };
}

// 注番号の範囲にある「上付き」の飾りを外す (注番号の文字スタイルを当てるとき用)
function dropNoteRefSup(spans, chars) {
  var refs = [], i, j, sp, out = [];
  for (i = 0; i < chars.length; i++) if (chars[i].kind === "noteRef" && chars[i].len > 0) refs.push({ start: chars[i].start, end: chars[i].start + chars[i].len });
  for (i = 0; i < spans.length; i++) {
    sp = spans[i];
    if (sp.sup && !sp.ruby) {
      for (j = 0; j < refs.length; j++) {
        if (sp.start >= refs[j].start && sp.end <= refs[j].end) {
          sp = _copySpan(sp); delete sp.sup; sp.key = _fmtKey(sp);
          break;
        }
      }
      if (!sp.ruby && sp.key === "") continue;
    }
    out.push(sp);
  }
  return out;
}

// 座談会などの話し手の名前 (段落の頭) → { all: 字下げ＋名前＋区切り, indent, name (8字まで), sep (全角の空白・タブ・「：」) } / null
// (古い InDesign の正規表現の不具合を避けるため、括弧で取り出さずに1文字ずつ読む)
var RE_SPEAKER_CH = /[^\s\u3000、。，．,.「」『』（）()：:・…―\-0-9０-９]/;
function matchSpeaker(text) {
  var t = String(text || ""), i = 0, indent = "", name = "", sep = "", c;
  if (t.charAt(0) === "\u3000") { indent = "\u3000"; i = 1; }
  while (i < t.length && name.length <= 8 && RE_SPEAKER_CH.test(t.charAt(i))) { name += t.charAt(i); i++; }
  if (name.length === 0 || name.length > 8) return null;
  // 記号だけのもの (◆・①など) は名前ではない
  if (!/[A-Za-z\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF21-\uFF3A\uFF41-\uFF5A]/.test(name)) return null;
  c = t.charAt(i);
  if (c === "\u3000") { while (t.charAt(i) === "\u3000") { sep += "\u3000"; i++; } }
  else if (c === "\t") { sep = "\t"; i++; }
  else if (c === "\uFF1A" || c === ":") { sep = c; i++; if (t.charAt(i) === "\u3000") { sep += "\u3000"; i++; } }
  else if (c === " ") { while (t.charAt(i) === " ") { sep += " "; i++; } }
  else return null;
  // 区切りの後ろに本文が続かないもの (名前だけの行) は話し手ではない
  if (i >= t.length) return null;
  return { all: indent + name + sep, indent: indent, name: name, sep: sep };
}
// 名前ではないもの (見出しの言葉・ラベルなど)
var RE_NOT_SPEAKER = /^(第|注|註|表|図|出典|資料|備考|写真|キーワード|はじめに|おわりに|まとめ|参考|文献|要旨|概要|Abstract|Keywords?)$/i;

// 原稿の中の話し手の名前: 段落の頭に「名前＋空白」が2回以上出てくるもの → { 名前: 回数 }
function findSpeakers(seq, roles) {
  var cnt = {}, out = {}, i, m, k, n = 0;
  for (i = 0; i < seq.length; i++) {
    if (roles[i] === "h1" || roles[i] === "h2" || roles[i] === "h3" || roles[i] === "title" || roles[i] === "table" || roles[i] === "figure") continue;
    m = matchSpeaker(seq[i].text);
    if (m && !RE_NOT_SPEAKER.test(m.name)) cnt[m.name] = (cnt[m.name] || 0) + 1;
  }
  for (k in cnt) if (cnt.hasOwnProperty(k) && cnt[k] >= 2) { out[k] = cnt[k]; n++; }
  return n > 0 ? out : null;
}

// 段落の頭が話し手の名前なら、その一致 (matchSpeaker の結果)。違えば null
function _speakerAt(text, speakers) {
  var m = matchSpeaker(text);
  return (m && speakers.hasOwnProperty(m.name)) ? m : null;
}

// 手で打った注の番号 (段落の頭): 「1)」「1）」「(1)」「（１）」など
var RE_MANUAL_NOTE_NUM = /^[\s　]*[（(]?[\s　]*[0-9０-９]{1,3}[\s　]*[）)][\s　\t]*/;
// 本文の中の、手で打った上付きの注番号 (括弧が付いているもの。指数などの上付きの数字は除く)
var RE_MANUAL_NOTE_REF = /^([（(][0-9０-９]{1,3}[）)]?|[0-9０-９]{1,3}[）)])$/;

// 上付きの「1)」などを本文から抜き出し、その位置に注番号を入れる目印 (kind "manual") にする
// 戻り値: { text, fmt, refs } / 抜き出すものがなければ null
function _cutManualNoteRefs(text, fmt, refs) {
  var cuts = [], i, sp, t;
  for (i = 0; i < fmt.length; i++) {
    sp = fmt[i];
    if (!sp.sup || sp.ruby) continue;
    t = text.substring(sp.start, sp.end);
    if (RE_MANUAL_NOTE_REF.test(t)) cuts.push({ start: sp.start, end: sp.end, n: parseInt(toHanDigits(t).replace(/[^0-9]/g, ""), 10) });
  }
  if (cuts.length === 0) return null;
  cuts.sort(function (a, b) { return a.start - b.start; });
  function mapPos(pos) { var d = 0, q; for (q = 0; q < cuts.length; q++) if (cuts[q].end <= pos) d += cuts[q].end - cuts[q].start; return pos - d; }
  var out = "", last = 0;
  for (i = 0; i < cuts.length; i++) { out += text.substring(last, cuts[i].start); last = cuts[i].end; }
  out += text.substring(last);
  var nf = [], nr = [];
  for (i = 0; i < fmt.length; i++) {
    sp = fmt[i];
    var inCut = false, q;
    for (q = 0; q < cuts.length; q++) if (sp.start >= cuts[q].start && sp.end <= cuts[q].end) inCut = true;
    if (inCut) continue;
    var ns = _copySpan(sp);
    ns.start = mapPos(sp.start); ns.end = mapPos(sp.end);
    if (ns.end > ns.start) nf.push(ns);
  }
  for (i = 0; i < refs.length; i++) { var r0 = _copySpan(refs[i]); r0.pos = mapPos(refs[i].pos); nr.push(r0); }
  for (i = 0; i < cuts.length; i++) nr.push({ pos: mapPos(cuts[i].start), kind: "manual", n: cuts[i].n, sup: true });
  return { text: out, fmt: nf, refs: nr };
}

// 段落列 → 1つの文字列と、段落・文字スタイルの位置
function buildStoryText(items) {
  var parts = [], paras = [], chars = [], pos = 0, i, it, k;
  for (i = 0; i < items.length; i++) {
    it = items[i];
    paras.push({ role: it.role, start: pos, len: it.text.length, index: i });
    if (it.refs) for (k = 0; k < it.refs.length; k++) {
      if (it.refs[k].footnote !== undefined) chars.push({ kind: "footnote", start: pos + it.refs[k].start, len: 0, footnote: it.refs[k].footnote });
      else chars.push({ kind: "noteRef", start: pos + it.refs[k].start, len: it.refs[k].len });
    }
    if (it.dash) for (k = 0; k < it.dash.length; k++) chars.push({ kind: "dash", start: pos + it.dash[k].start, len: it.dash[k].len });
    if (it.label) chars.push({ kind: it.role === "keywords" ? "keywordsLabel" : "figSourceLabel", start: pos + it.label.start, len: it.label.len });
    if (it.speaker) chars.push({ kind: "speaker", start: pos + it.speaker.start, len: it.speaker.len });
    if (it.fmt) for (k = 0; k < it.fmt.length; k++) {
      chars.push({ kind: "fmt", start: pos + it.fmt[k].start, len: it.fmt[k].end - it.fmt[k].start, span: it.fmt[k] });
    }
    // 段落の中に段落の区切りの文字が混じっていると段落の数がずれるので、段落内の改行にしておく
    parts.push(unprotectMath(it.text).replace(/[\r\u2029]/g, "\n"));
    pos += it.text.length + 1;
  }
  return { text: parts.join("\r"), paras: paras, chars: chars };
}

// スタイル名からの推測 (前回号で見つからなかった種類用)
var STYLE_GUESS = {
  title: [[/タイトル|題目|表題/], /要旨|注|Abstract|図|表スタイル|英文|文献/i],
  subtitle: [[/副題|サブタイトル|副タイトル/], /Abstract/i],
  author: [[/著者名|氏名|執筆者/, /著者/], /Abstract/i],
  affiliation: [[/所属/], /Abstract/i],
  abstractTitle: [[/要旨.*(タイトル|見出し)/], /英文|Abstract/i],
  "abstract": [[/要旨|概要|抄録/], /タイトル|見出し|英文|Abstract/i],
  keywords: [[/キーワード/], /英文|Abstract/i],
  h1: [[/大見出し|見出し\s*[1１]/], /Abstract/i],
  h2: [[/中見出し|見出し\s*[2２]/], /Abstract|大見出し|下中見出し/i],
  h3: [[/小見出し|見出し\s*[3３]/], /Abstract|中見出し|大見出し/i],
  body: [[/本文/], /Abstract|注|要旨|表/i],
  list: [[/箇条|リスト|list/i], /Abstract/i],
  math: [[/数式/, /^式$|式[（(]?別行|ディスプレイ|display/i], /Abstract/i],
  box: [[/囲み|コラム|ボックス|BOX|枠/i, /引用/], /Abstract|表|図|見出し|タイトル/i],
  figCaption: [[/図表タイトル|表タイトル|図タイトル|キャプション/], /Abstract/i],
  figSource: [[/図表注|出典|図注|表注/], /Abstract/i],
  table: [[/^図表$/, /図表[^タ注]*$/], /Abstract/i],
  figure: [[/^図表$/, /図表[^タ注]*$/], /Abstract/i],
  noteTitle: [[/注タイトル|注見出し|注の見出し/], /Abstract/i],
  note: [[/注本文/, /^注$|後注/, /脚注/], /Abstract|タイトル|見出し/i],
  refTitle: [[/文献.*(タイトル|見出し)/], /Abstract/i],
  refSub: [[/文献.*小見出し/], /Abstract/i],
  ref: [[/文献|参考/], /タイトル|見出し|Abstract/i]
};
var STYLE_FALLBACK = {
  subtitle: "title", affiliation: "author", abstractTitle: "abstract", keywords: "abstract",
  h3: "h2", figSource: "note", table: "figCaption", figure: "table", refTitle: "noteTitle",
  refSub: "ref", ref: "note", noteTitle: "h2", note: "body", figCaption: "body", list: "body", math: "body", box: "body"
};

function guessStyleName(role, names) {
  var g = STYLE_GUESS[role], i, j;
  if (!g) return null;
  for (j = 0; j < g[0].length; j++) {
    for (i = 0; i < names.length; i++) {
      if (g[0][j].test(names[i]) && !g[1].test(names[i])) return names[i];
    }
  }
  return null;
}

// 役割 → 段落スタイル名 の初期値: 前回号で学習したもの → 名前から推測 → 近い役割 → 本文
function initialStyleMap(p, names) {
  var map = {}, i, r, exists = {}, pass;
  for (i = 0; i < names.length; i++) exists[names[i]] = true;
  for (i = 0; i < ROLES.length; i++) {
    r = ROLES[i][0];
    if (p.styles[r] && exists[p.styles[r]]) map[r] = p.styles[r];
    else map[r] = guessStyleName(r, names);
  }
  for (pass = 0; pass < 4; pass++) {
    for (i = 0; i < ROLES.length; i++) {
      r = ROLES[i][0];
      if (!map[r] && STYLE_FALLBACK[r] && map[STYLE_FALLBACK[r]]) map[r] = map[STYLE_FALLBACK[r]];
    }
  }
  for (i = 0; i < ROLES.length; i++) { r = ROLES[i][0]; if (!map[r]) map[r] = map.body || null; }
  // 中見出し・小見出しが大見出しと同じスタイルになったら、名前から別のスタイルを探す
  var sub = ["h2", "h3"], g2;
  for (i = 0; i < sub.length; i++) {
    if (map[sub[i]] === map.h1) { g2 = guessStyleName(sub[i], names); if (g2 && g2 !== map.h1) map[sub[i]] = g2; }
  }
  return map;
}

// 確認ダイアログで種類を変えたときに、段落頭の字下げなどを付け直す
function changeRole(item, role, p) {
  var old = item.role, t = item.text, k, before = t.length;
  if (old === role || role === "table" || role === "figure" || old === "table" || old === "figure") { item.role = role; return; }
  t = t.replace(/^[\t　]+/, "");
  if ((role === "body" && p.bodyIndent) || (role === "abstract" && p.abstractIndent)) t = "　" + t;
  if (role === "h1" || role === "h2" || role === "h3") t = _normHeading(t, role, p);
  if (item.refs) for (k = 0; k < item.refs.length; k++) item.refs[k].start += t.length - before;
  if (item.fmt) { moveSpans(item.fmt, t.length - before); item.fmt = fitSpans(item.fmt, t.length); }
  if (item.dash) item.dash = [];
  item.label = null;
  if (role === "keywords") { var km = RE_KEYWORDS.exec(t); if (km) item.label = { start: 0, len: km[0].length }; }
  if (role === "figSource") { var sm = RE_FIG_SOURCE.exec(t); if (sm) item.label = { start: 0, len: sm[0].length }; }
  item.text = t;
  item.role = role;
}

// ---- 句読点の統一 ----

// 日本語の文の終わりの「．」(見出し番号「1．」や「M．J．」などは数えない)
var RE_JP_PERIOD = /([ぁ-んァ-ヶー一-龠々〆〇」』）\)])．/g;

function countPunctInto(text, pc) {
  var m;
  pc["、"] += (text.match(/、/g) || []).length;
  pc["，"] += (text.match(/，/g) || []).length;
  pc["。"] += (text.match(/。/g) || []).length;
  RE_JP_PERIOD.lastIndex = 0;
  while ((m = RE_JP_PERIOD.exec(text)) !== null) pc["．"]++;
}

// どちらかが9割以上 (かつ5回以上) 使われていれば、それが前回号の書き方
function _dominant(a, b, ca, cb) {
  if (a + b < 5) return null;
  if (a / (a + b) >= 0.9) return ca;
  if (b / (a + b) >= 0.9) return cb;
  return null;
}

// Word の数式の数 (全部・別の行の式・1行では元の形にならない式)
function countMath(built) {
  var r = { total: 0, display: 0, complex: 0 }, i, it;
  for (i = 0; i < built.items.length; i++) {
    it = built.items[i];
    if (it.math) r.total += it.math;
    if (it.role === "math") r.display++;
    if (it.mathComplex) r.complex += it.mathComplex.length;
  }
  return r;
}

function _eachBuiltText(built, fn) {
  var i, it, r, c;
  for (i = 0; i < built.items.length; i++) {
    it = built.items[i];
    if (it.role === "table" && it.table) {
      for (r = 0; r < it.table.rows.length; r++) for (c = 0; c < it.table.rows[r].length; c++) {
        it.table.rows[r][c] = fn(it.table.rows[r][c], "table");
      }
    } else if (it.role !== "figure") {
      it.text = fn(it.text, it.role);
    }
  }
  if (built.footnotes) for (i = 0; i < built.footnotes.length; i++) built.footnotes[i].text = fn(built.footnotes[i].text, "footnote");
}

// ---- 全角英数字 → 半角、半角括弧 → 全角 ----

var RE_URLISH = /(https?:\/\/|www\.|doi:)[^\s　、。，．「」『』]+|[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g;
var HAN_TO_ZEN_BRACKET = { "(": "（", ")": "）", "[": "［", "]": "］", "{": "｛", "}": "｝", "\uFF62": "「", "\uFF63": "」" };

// URL・メールアドレスの部分は変えずに、それ以外に fn を当てる
function _outsideUrls(text, fn) {
  var out = "", last = 0, m;
  RE_URLISH.lastIndex = 0;
  while ((m = RE_URLISH.exec(text)) !== null) {
    out += fn(text.substring(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  return out + fn(text.substring(last));
}

function _zenAlnumToHan(t) {
  return t.replace(/[Ａ-Ｚａ-ｚ０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
}
function _hanBracketToZen(t) {
  return t.replace(/[()\[\]{}\uFF62\uFF63]/g, function (c) { return HAN_TO_ZEN_BRACKET[c]; });
}

function countCharClassesInto(text, cc) {
  _outsideUrls(text, function (t) {
    cc.zenAlnum += (t.match(/[Ａ-Ｚａ-ｚ０-９]/g) || []).length;
    cc.hanAlnum += (t.match(/[A-Za-z0-9]/g) || []).length;
    cc.hanBracket += (t.match(/[()\[\]{}\uFF62\uFF63]/g) || []).length;
    cc.zenBracket += (t.match(/[（）［］｛｝]/g) || []).length;
    cc.ja += (t.match(/[ぁ-んァ-ヶ一-龠々]/g) || []).length;
    return t;
  });
}

// 見出し番号を全角で書く紀要 (前回号が「１．」など) では、見出しの番号は変えない
function _convZenAlnum(t, role, p) {
  if ((role === "h1" || role === "h2" || role === "h3") && p.headingDigits === "zen") {
    // 番号の部分は段ごとに決める (大見出し「１．」・中見出し「１．２」・小見出し「１．２．３」)
    var m = (role === "h1" ? /^[０-９]+[．.]/ : (role === "h2" ? /^[０-９]+[．.][０-９]+/ : /^[０-９]+[．.][０-９]+[．.][０-９]+/)).exec(t);
    if (m) return m[0] + _outsideUrls(t.substring(m[0].length), _zenAlnumToHan);
  }
  return _outsideUrls(t, _zenAlnumToHan);
}

// 流し込むときに聞く文字の統一 (前回号の書き方を初期値にする)
function textConversions(built, p) {
  var cc = { zenAlnum: 0, hanAlnum: 0, hanBracket: 0, zenBracket: 0, ja: 0 }, out = [], pref = p.charPref || {};
  _eachBuiltText(built, function (t) { countCharClassesInto(t, cc); return t; });
  if (cc.zenAlnum > 0) {
    out.push({ kind: "zenAlnum", label: "全角英数字を半角にする", count: cc.zenAlnum, apply: pref.alnum !== "zen" });
  }
  if (cc.hanBracket > 0) {
    // 英文の原稿 (日本語の文字がごく少ない) では、括弧は半角のままが正しいので初期値はオフ
    var english = cc.ja < cc.hanAlnum * 0.05;
    out.push({ kind: "hanBracket", label: "半角括弧 ( ) [ ] { } を全角にする (URL・数式の中は変えません)", count: cc.hanBracket,
               apply: pref.bracket !== "half" && !english });
  }
  return out;
}

// 1文字を1文字に置き換えるので、注番号・飾りの位置はずれない
function applyTextConversion(built, conv, p) {
  if (conv.kind === "zenAlnum") _eachBuiltText(built, function (t, role) { return _convZenAlnum(t, role, p); });
  else if (conv.kind === "hanBracket") _eachBuiltText(built, function (t) { return _outsideUrls(t, _hanBracketToZen); });
}

// 原稿のうち、前回号と違う句読点の数 → [{ kind, from, to, count }]
function punctMismatches(built, p) {
  var pc = { "、": 0, "，": 0, "。": 0, "．": 0 }, out = [];
  if (!p.punct) return out;
  _eachBuiltText(built, function (t) { countPunctInto(t, pc); return t; });
  if (p.punct.comma) {
    var oc = p.punct.comma === "，" ? "、" : "，";
    if (pc[oc] > 0) out.push({ kind: "comma", from: oc, to: p.punct.comma, count: pc[oc] });
  }
  if (p.punct.period) {
    var op = p.punct.period === "．" ? "。" : "．";
    if (pc[op] > 0) out.push({ kind: "period", from: op, to: p.punct.period, count: pc[op] });
  }
  return out;
}

// 句読点を置き換える (1文字を1文字に置き換えるので、注番号などの位置はずれない)
function unifyPunct(built, change) {
  _eachBuiltText(built, function (t) {
    if (change.kind === "comma") return t.split(change.from).join(change.to);
    if (change.to === "．") return t.split("。").join("．");
    RE_JP_PERIOD.lastIndex = 0;
    return t.replace(RE_JP_PERIOD, function (all) { return all.charAt(0) + "。"; });
  });
}

// 段落ごとのスタイル名を決める (前後の種類による変化形も考慮)
// styleMap: 役割 → スタイル名 (ダイアログで変更後のもの)
function resolveStyleNames(items, p, styleMap) {
  var out = [], i, r, prev, next, j, key, name;
  function nonBlank(k, dir) {
    while (k >= 0 && k < items.length && items[k].role === "blank") k += dir;
    return (k >= 0 && k < items.length) ? items[k].role : "";
  }
  for (i = 0; i < items.length; i++) {
    r = items[i].role;
    if (r === "blank") { out.push(p.blankStyle[items[i].forRole] || styleMap.body || null); continue; }
    if (items[i].styleOverride) { out.push(items[i].styleOverride); continue; }
    name = styleMap[r] || null;
    next = nonBlank(i + 1, 1);
    prev = nonBlank(i - 1, -1);
    // 変化形は、学習した役割のスタイルがそのまま使われているときだけ当てる。
    // 見出しの類は「次の段落」(下のアキ)、本文の類は「前の段落」(上のアキ) で決める
    if (name !== null && name === p.styles[r]) {
      key = HEADINGISH[r] ? r + ">" + next : r + "<" + prev;
      if (p.ctxSeen[key] && p.variants[key]) name = p.variants[key];
    }
    out.push(name);
  }
  return out;
}

// JS の文字位置 → InDesign の文字位置 (サロゲートペアは InDesign では1文字)
function makeIndexMapper(text) {
  var pre = [], i, c = 0, has = false;
  for (i = 0; i < text.length; i++) {
    pre[i] = c;
    var code = text.charCodeAt(i);
    if (code >= 0xDC00 && code <= 0xDFFF && i > 0) { var h = text.charCodeAt(i - 1); if (h >= 0xD800 && h <= 0xDBFF) { c++; has = true; } }
  }
  pre[text.length] = c;
  if (!has) return function (x) { return x; };
  return function (x) { return x - pre[x]; };
}

// 自己診断: この JavaScript の環境で、見出しの判定が正しく動くか (InDesign でだけ違う動きをすることがあるため)
// 戻り値: うまくいかなかった項目の説明の配列 (空なら問題なし)
var _hTrace = null;
function selfCheckHeadings() {
  var out = [];
  try {
    if (headingDepthByText("2.1　対象と資料") !== 2) out.push("2.1→" + headingDepthByText("2.1　対象と資料"));
    if (headingDepthByText("2.1.　対象と資料") !== 2) out.push("2.1.→" + headingDepthByText("2.1.　対象と資料"));
    if (headingKey("2.1　対象と資料") !== "d2") out.push("key=" + headingKey("2.1　対象と資料"));
    var items = [], tx = ["ある論文", "山田太郎", "1．はじめに", "　本文です。", "2．方法", "　本文です。", "2.1　対象", "　本文です。"], k;
    for (k = 0; k < tx.length; k++) items.push({ text: tx[k], level: 0, isTable: false, isImage: false, block: { type: "p", text: tx[k] } });
    _hTrace = [];
    var rr = classifySequence(items).join(",");
    if (rr.indexOf("h1,body,h1,body,h2") < 0) out.push("roles=" + rr + " trace=" + _hTrace.join(" "));
    var ta = ["a", "b", "c"]; _truncArr(ta, 1);
    if (ta.length !== 1) out.push("trunc=" + ta.length);
  } catch (e) { out.push("error=" + e.message); }
  _hTrace = null;
  return out;
}

// ===== CORE END =====

// ============================================================
// ここから InDesign 依存部
// ============================================================

var _prog = null;
function showProgress(msg) {
  try {
    if (_prog === null) {
      _prog = new Window("palette", "紀要の流し込み");
      _prog.msg = _prog.add("statictext", undefined, msg);
      _prog.msg.preferredSize = [420, 24];
      _prog.center();
      _prog.show();
    } else {
      _prog.msg.text = msg;
    }
    _prog.update();
  } catch (e) { _prog = null; }
}
function hideProgress() {
  if (_prog !== null) { try { _prog.close(); } catch (e) {} }
  _prog = null;
}

function isNoneStyleName(n) { return !n || n.charAt(0) === "["; }

function selectedFrame() {
  var i, it;
  try {
    for (i = 0; i < app.selection.length; i++) {
      it = app.selection[i];
      if (it.constructor.name === "TextFrame") return it;
      if (it.hasOwnProperty("parentTextFrames") && it.parentTextFrames.length > 0) return it.parentTextFrames[0];
    }
  } catch (e) {}
  return null;
}

// ストーリーの段落を一括で読む (1段落ずつ読むより速い)
function readStoryParas(story, withRuns) {
  var out = [], i, n, contents, styles, t, pr;
  n = story.paragraphs.length;
  if (n === 0) return out;
  contents = story.paragraphs.everyItem().contents;
  styles = story.paragraphs.everyItem().appliedParagraphStyle;
  if (!(contents instanceof Array)) contents = [contents];
  if (!(styles instanceof Array)) styles = [styles];
  for (i = 0; i < n; i++) {
    t = typeof contents[i] === "string" ? contents[i] : "";
    t = t.replace(/\r$/, "");
    pr = { text: t, style: "", level: 0, isTable: false, isImage: false, runs: null, index: i };
    try { pr.style = styles[i].name; } catch (e) {}
    if (t.indexOf("\u0016") >= 0) { pr.isTable = true; pr.text = t.replace(/\u0016/g, ""); }
    if (t.indexOf("￼") >= 0) { pr.isImage = true; pr.text = t.replace(/￼/g, ""); }
    out.push(pr);
  }
  if (withRuns) {
    // 文字スタイルは、注番号・ダーシ・「キーワード：」「出典：」がある段落だけ調べる
    var re = /[（(][\s　\u2002-\u200A]*[0-9０-９]{1,3}|[―—─]|^(キーワード|出典)/;
    var paras = story.paragraphs.everyItem().getElements();
    for (i = 0; i < out.length; i++) {
      // 座談会などの話し手の名前で始まる段落: 名前の部分の書体と、続きの書体を覚える (文字スタイルでなく書体を変えている場合のため)
      var spk = matchSpeaker(out[i].text);
      if (spk) {
        try {
          var sp0 = paras[i], nlen = spk.indent.length + spk.name.length;
          var f1 = sp0.characters.item(nlen - 1).appliedFont, f2 = sp0.characters.item(spk.all.length).appliedFont;
          var fs1 = String(sp0.characters.item(nlen - 1).fontStyle), fs2 = String(sp0.characters.item(spk.all.length).fontStyle);
          out[i].leadFont = { font: (f1 && f1.fontFamily ? f1.fontFamily : String(f1)) + "\t" + fs1,
                              rest: (f2 && f2.fontFamily ? f2.fontFamily : String(f2)) + "\t" + fs2, len: nlen };
        } catch (eF) {}
      }
      if (!re.test(out[i].text) && !spk) continue;
      try {
        var p = paras[i], base = p.insertionPoints[0].index, rs = p.textStyleRanges.everyItem().getElements(), k, runs = [];
        for (k = 0; k < rs.length; k++) {
          var cs = rs[k].appliedCharacterStyle, nm = cs ? cs.name : "";
          if (isNoneStyleName(nm)) continue;
          var st = rs[k].insertionPoints[0].index - base;
          runs.push({ start: st, end: st + rs[k].characters.length, name: nm });
        }
        out[i].runs = runs;
      } catch (e2) {}
    }
  }
  return out;
}

function findStylesByName(doc) {
  var all = doc.allParagraphStyles, map = {}, names = [], i, nm;
  for (i = 0; i < all.length; i++) {
    nm = all[i].name;
    if (map[nm]) continue;
    map[nm] = all[i];
    names.push(nm);
  }
  return { map: map, names: names };
}

// 文字の飾りの対応表をファイルに記録するためのラベル名と、読み書き
var FMT_LABEL = "kiyo_nagashikomi_fmt";
function parseSavedMap(s) {
  var out = {}, lines = String(s || "").split("\n"), i, t;
  for (i = 0; i < lines.length; i++) {
    t = lines[i].split("\t");
    if (t.length === 2 && t[0] !== "") out[t[0]] = t[1];
  }
  return out;
}
function serializeSavedMap(saved, map, counts) {
  var merged = {}, k, lines = [];
  for (k in saved) if (saved.hasOwnProperty(k)) merged[k] = saved[k];
  for (k in counts) if (counts.hasOwnProperty(k)) merged[k] = map[k] || "";
  for (k in merged) if (merged.hasOwnProperty(k)) lines.push(k + "\t" + merged[k]);
  return lines.join("\n");
}

// 文字スタイルの設定を、推測用の単純な値にする
function describeCharStyles(doc) {
  var all = doc.allCharacterStyles, out = [], i, cs, d, v;
  for (i = 0; i < all.length; i++) {
    cs = all[i];
    d = { name: cs.name, fontStyle: "", underline: false, position: "", kenten: false, strike: false, ruby: false, skew: 0,
          uTypeName: "", uWeight: -1, sTypeName: "", font: "" };
    // 文字スタイルに設定されたフォント (中国語のフォントの文字スタイルを見つけるため)
    try {
      v = cs.appliedFont;
      if (typeof v === "string") d.font = v;
      else if (v && v.fontFamily !== undefined) d.font = String(v.fontFamily);
      else if (v && v.name !== undefined) d.font = String(v.name).replace(/\t.*$/, "");
    } catch (eF) {}
    // 下線・取り消し線の線の種類 (点線・波線・二重線など) と太さ
    try { v = cs.underlineType; if (v && v.name !== undefined) d.uTypeName = String(v.name); } catch (e7) {}
    try { v = cs.underlineWeight; if (typeof v === "number") d.uWeight = v; } catch (e8) {}
    try { v = cs.strikeThroughType; if (v && v.name !== undefined) d.sTypeName = String(v.name); } catch (e9) {}
    try { v = cs.skew; if (typeof v === "number") d.skew = v; } catch (e0) {}
    try { v = cs.fontStyle; if (typeof v === "string") d.fontStyle = v; } catch (e1) {}
    try { d.underline = cs.underline === true; } catch (e2) {}
    try {
      v = cs.position;
      if (v === Position.SUPERSCRIPT || v === Position.OT_SUPERSCRIPT) d.position = "sup";
      else if (v === Position.SUBSCRIPT || v === Position.OT_SUBSCRIPT) d.position = "sub";
    } catch (e3) {}
    try { v = cs.kentenKind; d.kenten = !!v && v !== KentenCharacter.NONE && v !== NothingEnum.NOTHING; } catch (e4) {}
    try { d.strike = cs.strikeThru === true; } catch (e5) {}
    try { d.ruby = cs.rubyFlag === true; } catch (e6) {}
    try { d.tcy = cs.tatechuyoko === true; } catch (eTc) {}
    out.push(d);
  }
  return out;
}

// 飾りの区間を当てる (文字スタイル + ルビ)。base は区間の位置に足す値、target は文字を持つもの (ストーリーや脚注)
function applyFmtSpans(target, spans, base, mapIdx, fmtStyles, stat) {
  var i, sp, s0, s1, rng, kind, tlen = -1;
  // 文字の範囲がはみ出していると InDesign がエラーを出すので、先に文字数で確かめる
  try { tlen = target.characters.length; } catch (eL) { return; }
  for (i = 0; i < spans.length; i++) {
    sp = spans[i];
    s0 = base + mapIdx(sp.start); s1 = base + mapIdx(sp.end) - 1;
    if (s1 < s0 || s0 < 0) continue;
    if (s1 >= tlen) { stat.failed = (stat.failed || 0) + 1; continue; }
    try { rng = target.characters.itemByRange(s0, s1).texts[0]; if (!rng.isValid) continue; } catch (e0) { continue; }
    if (sp.ruby) {
      try {
        if (fmtStyles.ruby) rng.appliedCharacterStyle = fmtStyles.ruby;
        rng.rubyFlag = true;
        rng.rubyString = sp.ruby;
        try { rng.rubyType = RubyTypes.GROUP_RUBY; } catch (e1) {}
        stat.ruby = (stat.ruby || 0) + 1;
      } catch (e2) { stat.failed = (stat.failed || 0) + 1; }
      continue;
    }
    kind = pickFmtStyleKey(sp, fmtStyles);
    // 上付き・下付きは、消えると意味が変わる (数式の添字など) ので、文字スタイルで
    // 当てられないときは文字に直接「上付き・下付き」を設定する
    var direct = false;
    if ((sp.sub || sp.sup) && (kind === null || !/(^|\+)(sub|sup)(\+|$)/.test(kind))) {
      try { rng.position = sp.sup ? Position.SUPERSCRIPT : Position.SUBSCRIPT; direct = true; stat.directPos = (stat.directPos || 0) + 1; } catch (eP) {}
    }
    // 縦中横も、文字スタイルで当てられないときは文字に直接設定する (縦組みの紙面で効く)
    var directT = false;
    if (sp.tcy && (kind === null || !/(^|\+)tcy(\+|$)/.test(kind))) {
      try { rng.tatechuyoko = true; directT = true; stat.directTcy = (stat.directTcy || 0) + 1; } catch (eT) {}
    }
    if (kind === null) {
      if (directT && comboKey(sp) === "tcy") continue;
      if (!direct || comboKey(sp) !== (sp.sup ? "sup" : "sub")) {
        var sk = "skip_" + comboKey(sp);
        stat[sk] = (stat[sk] || 0) + 1;
      }
      continue;
    }
    try { rng.appliedCharacterStyle = fmtStyles[kind]; stat[comboKey(sp)] = (stat[comboKey(sp)] || 0) + 1; }
    catch (e3) { stat.failed = (stat.failed || 0) + 1; }
    // 文字スタイルを当てると直接の設定が消えることがあるので、もう一度
    if (direct) { try { rng.position = sp.sup ? Position.SUPERSCRIPT : Position.SUBSCRIPT; } catch (eP2) {} }
    if (directT) { try { rng.tatechuyoko = true; } catch (eT2) {} }
  }
}

function findCharStyle(doc, name) {
  if (!name) return null;
  var all = doc.allCharacterStyles, i;
  for (i = 0; i < all.length; i++) if (all[i].name === name) return all[i];
  return null;
}

// 前付け (題目〜キーワード) が別のテキストに入っている場合に、その候補のストーリーを探す。
// 点数の高い順に返す。本文の途中のページにある枠・本文に埋め込まれた枠 (アンカー付き)・
// 図の説明などの小さな枠は候補にしない
function pageOffsetOf(item) {
  try { var pg = item.parentPage; if (pg && pg.isValid) return pg.documentOffset; } catch (e) {}
  return -1;
}
function isAnchoredFrame(tf) {
  try {
    var par = tf.parent, guard = 0;
    while (par && guard++ < 10) {
      var cn = par.constructor.name;
      if (cn === "Character") return true;
      if (cn !== "Group") return false;
      par = par.parent;
    }
  } catch (e) {}
  return false;
}
function findFrontCandidates(doc, bodyStory) {
  var out = [], i, s, paras, sc;
  var bodyOff = -1;
  try { bodyOff = pageOffsetOf(bodyStory.textContainers[0]); } catch (e0) {}
  for (i = 0; i < doc.stories.length; i++) {
    s = doc.stories[i];
    if (s.id === bodyStory.id) continue;
    try {
      if (s.paragraphs.length === 0 || s.paragraphs.length > 40) continue;
      if (s.textContainers.length === 0) continue;
      var tf = s.textContainers[0], pg = tf.parentPage;
      if (!pg || pg.parent.constructor.name === "MasterSpread") continue;
      if (isAnchoredFrame(tf)) continue;
      // 題目などは論文の最初 (本文が始まるページか、その前のページ) にある
      var off = pg.documentOffset;
      if (bodyOff >= 0 && (off > bodyOff || off < bodyOff - 1)) continue;
      paras = readStoryParas(s, true);
      sc = frontScore(paras);
      if (sc < 1) continue;
      var top = 0;
      try { top = tf.geometricBounds[0]; } catch (e1) {}
      out.push({ story: s, paras: paras, score: sc, frame: tf, page: pg, offset: off, top: top });
    } catch (e) {}
  }
  out.sort(function (x, y) { return (y.score - x.score) || (x.offset - y.offset) || (x.top - y.top); });
  // はっきりした候補があれば、あいまいな候補は出さない
  if (out.length > 0 && out[0].score >= FRONT_MIN_SCORE) {
    var strong = [], q;
    for (q = 0; q < out.length; q++) if (out[q].score >= FRONT_MIN_SCORE) strong.push(out[q]);
    out = strong;
  }
  return out;
}

// 候補の枠を画面に出して、題目などを入れてよいか聞く。断られたら次の候補へ。
// どれも違うときは null (題目なども本文のテキストの先頭に入れる)
function chooseFrontStory(doc, cands) {
  var i, c, head;
  for (i = 0; i < cands.length && i < 3; i++) {
    c = cands[i];
    try { app.activeWindow.activePage = c.page; } catch (e0) {}
    try { app.select(c.frame); } catch (e1) {}
    head = "";
    var k;
    for (k = 0; k < c.paras.length && head === ""; k++) head = trimWS(c.paras[k].text);
    if (head.length > 30) head = head.substring(0, 30) + "…";
    if (confirm("題目・著者名・要旨などを入れるテキストボックスはこれでよいですか?\n\n" +
                (c.page.name ? c.page.name + " ページ" : "") + "の枠 (いま選択しています)\n" +
                "先頭の行: 「" + head + "」\n\n" +
                "「はい」→ この枠に入れます\n「いいえ」→ " + (i + 1 < cands.length && i < 2 ? "ほかの枠を探します" : "本文のテキストの先頭に入れます"))) {
      return c;
    }
  }
  return null;
}


function oldTitleText(paras, roles) {
  var i;
  for (i = 0; i < paras.length; i++) {
    if (roles[i] === "title") {
      var t = trimWS(paras[i].text.replace(/[（(][\s　\u2002-\u200A]*[0-9０-９]{1,3}[\s　\u2002-\u200A]*[）)]/g, ""));
      return t.length >= 6 ? t : null;
    }
  }
  return null;
}

// ---- 確認ダイアログ (紙面には触れない) ----

var MAIN_ROLES = { body: 0, note: 0, ref: 0, blank: 0 };

function countRoles(items) {
  var cnt = {}, i;
  for (i = 0; i < items.length; i++) cnt[items[i].role] = (cnt[items[i].role] || 0) + 1;
  return cnt;
}

function confirmDialog(built, p, styleMap, styleNames, info) {
  var items = built.items, i, w;
  var nFoot = built.footnotes ? built.footnotes.length : 0;
  function summaryText() {
    var cnt = countRoles(items);
    return "原稿: " + info.docxName + "\n" +
      "大見出し " + (cnt.h1 || 0) + " / 中見出し " + (cnt.h2 || 0) + " / 小見出し " + (cnt.h3 || 0) +
      " / 表 " + (cnt.table || 0) + " / 図 " + (cnt.figure || 0) + " / 脚注 " + nFoot + " 件 / 文末脚注 " + built.notes +
      " 件 / 本文 " + (cnt.body || 0) + " 段落";
  }

  w = new Window("dialog", "紀要の流し込み — 内容の確認 (" + SCRIPT_VERSION + ")");
  w.orientation = "column";
  w.alignChildren = "fill";
  var sumText = w.add("statictext", undefined, summaryText(), { multiline: true });
  sumText.preferredSize = [760, 36];
  if (built.warnings && built.warnings.length > 0) {
    w.add("statictext", undefined, "［注意］" + built.warnings.join(" / "), { multiline: true }).preferredSize = [760, 32];
  }
  if (info.notes.length > 0) {
    w.add("statictext", undefined, info.notes.join("\n"), { multiline: true }).preferredSize = [760, 16 * info.notes.length + 4];
  }

  // 文字の統一 (句読点・全角英数字・半角括弧)。初期値は前回号の書き方に合わせてある
  var punctBoxes = [], pq;
  var nPunct = info.punct ? info.punct.length : 0, nConv = info.conv ? info.conv.length : 0;
  if (nPunct + nConv > 0) {
    var pp = w.add("panel", undefined, "文字の統一 (チェックしたものだけ置き換えます)");
    pp.alignChildren = "left";
    for (pq = 0; pq < nPunct; pq++) {
      var pm = info.punct[pq];
      var cb = pp.add("checkbox", undefined, "前回号に合わせて「" + pm.to + "」に統一する (原稿の「" + pm.from + "」" + pm.count + " か所を置き換え)");
      cb.value = true;
      punctBoxes.push({ box: cb, change: pm });
    }
    for (pq = 0; pq < nConv; pq++) {
      var cv = info.conv[pq];
      var cb2 = pp.add("checkbox", undefined, cv.label + " (原稿に " + cv.count + " か所)");
      cb2.value = cv.apply;
      punctBoxes.push({ box: cb2, change: cv });
    }
  }
  // 文字の飾り (イタリック・ルビなど) → 文字スタイル
  var fmtText = null;
  function fmtSummary() {
    var f = info.fmt, parts = [], kd;
    for (kd in f.counts) {
      if (!f.counts.hasOwnProperty(kd)) continue;
      var use = f.map[kd] ? f.map[kd] : null;
      if (use === null && kd !== "ruby") {
        // その組み合わせ用のスタイルがなければ、代わりに使うスタイル (ふつうの下線など) を示す
        var alt = pickFmtStyleKey(spanFromKey(kd), f.map);
        if (alt !== null) use = f.map[alt] + " で代用";
      }
      parts.push(comboLabel(kd) + " " + f.counts[kd] + "か所→" +
                 (use !== null ? use : (kd === "ruby" ? "(ルビだけ付ける)" : "(当てない)")));
    }
    return parts.join(" / ");
  }
  if (info.fmt && fmtSummary() !== "") {
    var fp = w.add("panel", undefined, "文字の飾り (Word のイタリック・ルビなど → InDesign の文字スタイル)");
    fp.alignChildren = "fill";
    fmtText = fp.add("statictext", undefined, fmtSummary(), { multiline: true });
    fmtText.preferredSize = [740, 32];
    var bFmt = fp.add("button", undefined, "文字の飾りに使う文字スタイルを確認・変更…");
    bFmt.alignment = "left";
    bFmt.onClick = function () { if (fmtMapDialog(info.fmt)) fmtText.text = fmtSummary(); };
  }
  var blankBox = null;
  if (built.wordBlanks > 0) {
    blankBox = w.add("checkbox", undefined, "原稿の空行 (Word で1行空けてある所) " + built.wordBlanks + " か所を、空行として残す");
    blankBox.value = true;
  }
  var showAll = w.add("checkbox", undefined, "本文・注・参考文献の段落もすべて表示する");
  var lb = w.add("listbox", undefined, undefined, {
    numberOfColumns: 3, showHeaders: true,
    columnTitles: ["種類", "内容", "段落スタイル"], columnWidths: [120, 420, 210], multiselect: true
  });
  lb.preferredSize = [760, 360];

  var rowMap = [];
  function fill() {
    lb.removeAll();
    rowMap = [];
    var names = resolveStyleNames(items, p, styleMap), k, it, li, txt;
    for (k = 0; k < items.length; k++) {
      it = items[k];
      if (it.role === "blank") continue;
      if (!showAll.value && MAIN_ROLES.hasOwnProperty(it.role)) continue;
      txt = it.role === "table" ? "［表 " + it.table.rows.length + "行×" + (it.table.rows[0] ? it.table.rows[0].length : 0) + "列］" :
            (it.role === "figure" ? "［図の画像］" : trimWS(unprotectMath(it.text)).substring(0, 60));
      if (it.mathComplex) txt = "【要仕上げ】" + txt;
      li = lb.add("item", roleLabel(it.role));
      li.subItems[0].text = txt;
      li.subItems[1].text = names[k] || "(なし)";
      rowMap.push(k);
    }
  }
  showAll.onClick = fill;

  var g = w.add("group");
  g.add("statictext", undefined, "選んだ段落 (Shift / Ctrl で複数可) の種類を変更:");
  var labels = [], codes = [], r;
  for (r = 0; r < ROLES.length; r++) {
    if (ROLES[r][0] === "table" || ROLES[r][0] === "figure") continue;
    labels.push(ROLES[r][1]); codes.push(ROLES[r][0]);
  }
  var dd = g.add("dropdownlist", undefined, labels);
  dd.preferredSize = [180, 24];

  // 選んだ段落にだけ、別の段落スタイルを使う
  var g2 = w.add("group");
  g2.add("statictext", undefined, "選んだ段落の段落スタイルを個別に指定:");
  var styleChoices = ["(種類ごとの設定に従う)"].concat(styleNames);
  var ddStyle = g2.add("dropdownlist", undefined, styleChoices);
  ddStyle.preferredSize = [300, 24];
  var bStyles = g2.add("button", undefined, "種類ごとの段落スタイルを確認・変更…");

  function refreshStyles() {
    var names = resolveStyleNames(items, p, styleMap), q;
    for (q = 0; q < rowMap.length; q++) lb.items[q].subItems[1].text = names[rowMap[q]] || "(なし)";
    sumText.text = summaryText();
  }

  // 複数選択のときは配列、1つのときは項目1つが返るので、配列にそろえる
  function selectedRows() {
    var sel = lb.selection, out = [], q;
    if (!sel) return out;
    if (!(sel instanceof Array)) sel = [sel];
    for (q = 0; q < sel.length; q++) out.push(sel[q].index);
    return out;
  }
  var updating = false;
  lb.onChange = function () {
    var rows = selectedRows(), c, role0 = null, same = true, q;
    if (rows.length === 0) return;
    for (q = 0; q < rows.length; q++) {
      var ro = items[rowMap[rows[q]]].role;
      if (role0 === null) role0 = ro; else if (ro !== role0) same = false;
    }
    updating = true;
    dd.selection = null;
    if (same) for (c = 0; c < codes.length; c++) if (codes[c] === role0) { dd.selection = c; break; }
    // 個別に指定したスタイルがあれば表示する
    var ov = items[rowMap[rows[0]]].styleOverride || null, sameOv = true;
    for (q = 1; q < rows.length; q++) if ((items[rowMap[rows[q]]].styleOverride || null) !== ov) sameOv = false;
    ddStyle.selection = null;
    if (sameOv) {
      if (ov === null) ddStyle.selection = 0;
      else for (c = 0; c < styleNames.length; c++) if (styleNames[c] === ov) { ddStyle.selection = c + 1; break; }
    }
    updating = false;
  };
  ddStyle.onChange = function () {
    if (updating || !ddStyle.selection) return;
    var rows = selectedRows(), q, it, sel = ddStyle.selection.index;
    for (q = 0; q < rows.length; q++) {
      it = items[rowMap[rows[q]]];
      if (sel === 0) delete it.styleOverride; else it.styleOverride = styleNames[sel - 1];
    }
    refreshStyles();
  };
  dd.onChange = function () {
    if (updating || !dd.selection) return;
    var rows = selectedRows(), nr = codes[dd.selection.index], q, idx, it;
    for (q = 0; q < rows.length; q++) {
      idx = rows[q]; it = items[rowMap[idx]];
      if (it.role === "table" || it.role === "figure" || it.role === nr) continue;
      changeRole(it, nr, p);
      delete it.styleOverride;
      lb.items[idx].text = roleLabel(nr);
    }
    // 見出しの種類が変わると前後の段落のスタイル(変化形)も変わるので、全行の表示を更新する
    updating = true; ddStyle.selection = 0; updating = false;
    refreshStyles();
  };
  bStyles.onClick = function () {
    if (styleMapDialog(styleMap, styleNames, countRoles(items))) refreshStyles();
  };

  var btns = w.add("group");
  btns.alignment = "right";
  var ok = btns.add("button", undefined, "流し込む", { name: "ok" });
  var cancel = btns.add("button", undefined, "キャンセル", { name: "cancel" });
  ok.onClick = function () {
    var q;
    for (q = 0; q < punctBoxes.length; q++) punctBoxes[q].change.apply = punctBoxes[q].box.value;
    built.keepWordBlanks = blankBox === null || blankBox.value;
    w.close(1);
  };
  cancel.onClick = function () { w.close(2); };
  fill();
  w.center();
  return w.show() === 1;
}

function fmtMapDialog(f) {
  var w = new Window("dialog", "文字の飾りに使う文字スタイル");
  w.orientation = "column";
  w.alignChildren = "fill";
  w.add("statictext", undefined, "文字スタイルの設定 (書体・下線・圏点など) から自動で選んであります。違うものだけ直してください。");
  var pnl = w.add("panel");
  pnl.alignChildren = "left";
  var list = ["(当てない)"].concat(f.names), dds = [], kd, row, dd, k, i;
  for (kd in f.counts) {
    if (!f.counts.hasOwnProperty(kd)) continue;
    row = pnl.add("group");
    row.add("statictext", undefined, comboLabel(kd) + " (" + f.counts[kd] + "か所)").preferredSize = [190, 20];
    dd = row.add("dropdownlist", undefined, list);
    dd.preferredSize = [320, 22];
    dd.selection = 0;
    for (k = 0; k < f.names.length; k++) if (f.names[k] === f.map[kd]) { dd.selection = k + 1; break; }
    dds.push({ kind: kd, dd: dd });
  }
  w.add("statictext", undefined, "※ 組み合わせ (イタリック＋太字 など) は、原稿に出てきたものだけ表示しています。", { multiline: true });
  w.add("statictext", undefined, "※ 和文の斜体は、欧文のイタリックでは代用しません (和文の書体にイタリックがないため)。");
  w.add("statictext", undefined, "※ 下点線・下波線などの線種で「(当てない)」を選んだ場合は、ふつうの下線のスタイルで代用します。");
  if (f.counts.ruby) w.add("statictext", undefined, "※ ルビの文字は、文字スタイルを当てなくても付きます。");
  w.add("statictext", undefined, "※ ここで選んだ内容はこの InDesign ファイルに記録され、次号でも使われます。");
  var btns = w.add("group");
  btns.alignment = "right";
  btns.add("button", undefined, "OK", { name: "ok" });
  btns.add("button", undefined, "キャンセル", { name: "cancel" });
  if (w.show() !== 1) return false;
  for (i = 0; i < dds.length; i++) {
    var sel = dds[i].dd.selection ? dds[i].dd.selection.index : 0;
    f.map[dds[i].kind] = sel === 0 ? null : f.names[sel - 1];
  }
  return true;
}

function styleMapDialog(styleMap, styleNames, cnt) {
  var w = new Window("dialog", "種類ごとの段落スタイル");
  w.orientation = "column";
  w.alignChildren = "fill";
  w.add("statictext", undefined, "前回号の紙面から自動で選んであります。違うものだけ直してください。");
  var pnl = w.add("panel");
  pnl.alignChildren = "left";
  var dds = [], i, r, row, dd, k;
  var list = ["(本文と同じ)"].concat(styleNames);
  var ALWAYS = { h1: 1, h2: 1, h3: 1, body: 1 };
  for (i = 0; i < ROLES.length; i++) {
    r = ROLES[i][0];
    if (!cnt[r] && !ALWAYS[r]) continue;
    row = pnl.add("group");
    row.add("statictext", undefined, ROLES[i][1] + (cnt[r] ? " (" + cnt[r] + ")" : "")).preferredSize = [150, 20];
    dd = row.add("dropdownlist", undefined, list);
    dd.preferredSize = [320, 22];
    dd.selection = 0;
    for (k = 0; k < styleNames.length; k++) if (styleNames[k] === styleMap[r]) { dd.selection = k + 1; break; }
    dds.push({ role: r, dd: dd });
  }
  // 表の中の文字 (見出し行・本文の行) の段落スタイル
  var tdds = [];
  if (cnt.table) {
    var tp = w.add("panel", undefined, "表の中の文字 (前回号の表で多く使われているものを選んであります)");
    tp.alignChildren = "left";
    var tlist = ["(前回号の表のまま)"].concat(styleNames), TR = [["tableHead", "表の見出し行"], ["tableBody", "表の中の文字"]], ti;
    for (ti = 0; ti < TR.length; ti++) {
      row = tp.add("group");
      row.add("statictext", undefined, TR[ti][1]).preferredSize = [150, 20];
      dd = row.add("dropdownlist", undefined, tlist);
      dd.preferredSize = [320, 22];
      dd.selection = 0;
      for (k = 0; k < styleNames.length; k++) if (styleNames[k] === styleMap[TR[ti][0]]) { dd.selection = k + 1; break; }
      tdds.push({ key: TR[ti][0], dd: dd });
    }
  }
  var btns = w.add("group");
  btns.alignment = "right";
  btns.add("button", undefined, "OK", { name: "ok" });
  btns.add("button", undefined, "キャンセル", { name: "cancel" });
  if (w.show() !== 1) return false;
  for (i = 0; i < dds.length; i++) {
    var sel = dds[i].dd.selection ? dds[i].dd.selection.index : 0;
    styleMap[dds[i].role] = sel === 0 ? styleMap.body : styleNames[sel - 1];
  }
  for (i = 0; i < tdds.length; i++) {
    var tsel = tdds[i].dd.selection ? tdds[i].dd.selection.index : 0;
    styleMap[tdds[i].key] = tsel === 0 ? null : styleNames[tsel - 1];
  }
  return true;
}

// ---- 画像 ----

function readBinaryFile(path) {
  var f = new File(path), s = null;
  if (!f.exists) return null;
  f.encoding = "BINARY";
  if (!f.open("r")) return null;
  try { s = f.read(); } finally { f.close(); }
  return s;
}

function writeBinary(file, s) {
  file.encoding = "BINARY";
  if (!file.open("w")) return false;
  file.write(s);
  file.close();
  return true;
}

// ---- docx の展開 (パソコンに入っている展開機能を使うと、内蔵の展開よりずっと速い) ----

function _vbsStr(s) { return String(s).replace(/"/g, '""'); }

// docx を一時フォルダに展開する。展開できなければ null
function unzipDocxWithOS(src) {
  var dest = new Folder(Folder.temp + "/kiyo_docx_" + (new Date()).getTime());
  if (!dest.create()) return null;
  var check = new File(dest.fsName + "/word/document.xml");
  try {
    if (File.fs === "Windows") {
      // 1) PowerShell (Windows 標準) で展開
      var ps = "Add-Type -AssemblyName System.IO.Compression.FileSystem; " +
               "[System.IO.Compression.ZipFile]::ExtractToDirectory('" + src.fsName.replace(/'/g, "''") + "','" +
               dest.fsName.replace(/'/g, "''") + "')";
      var vbs = 'Set sh = CreateObject("WScript.Shell")\r\n' +
                'sh.Run "powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command ""' + _vbsStr(ps) + '""", 0, True\r\n';
      try { app.doScript(vbs, ScriptLanguage.VISUAL_BASIC); } catch (e1) {}
      // 2) PowerShell が使えない環境では、エクスプローラーの ZIP 展開を使う
      if (!check.exists) {
        var zipPath = dest.fsName + "\\genko.zip";
        var vbs2 = 'Set fso = CreateObject("Scripting.FileSystemObject")\r\n' +
                   'fso.CopyFile "' + _vbsStr(src.fsName) + '", "' + _vbsStr(zipPath) + '"\r\n' +
                   'Set sa = CreateObject("Shell.Application")\r\n' +
                   'sa.NameSpace("' + _vbsStr(dest.fsName) + '").CopyHere sa.NameSpace("' + _vbsStr(zipPath) + '").Items, 20\r\n';
        try { app.doScript(vbs2, ScriptLanguage.VISUAL_BASIC); } catch (e2) {}
        // この方法は裏で続くことがあるので、ファイルができるまで少し待つ
        var t, lastSize = -1;
        for (t = 0; t < 60; t++) {
          if (check.exists) {
            var sz = check.length;
            if (sz > 0 && sz === lastSize) break;
            lastSize = sz;
          }
          $.sleep(250);
        }
      }
    } else {
      var q = function (x) { return String(x).replace(/\\/g, "\\\\").replace(/"/g, '\\"'); };
      app.doScript('do shell script "/usr/bin/unzip -o -q " & quoted form of "' + q(src.fsName) +
                   '" & " -d " & quoted form of "' + q(dest.fsName) + '"', ScriptLanguage.APPLESCRIPT_LANGUAGE);
    }
  } catch (e) {}
  if (!check.exists) { removeFolder(dest); return null; }
  return dest;
}

// ---- Word の数式を PDF にする (Windows のみ。Word を裏で動かす) ----
// jobs: [{ idx: Word の何番目の数式か, file: 書き出す PDF }]
// 戻り値: { ok: 書き出せた数, count: Word が数えた数式の数 (-1 = 不明), error: 文字列 }
function exportMathPdfs(docxFile, jobs, pointSize) {
  var res = { ok: 0, count: -1, error: "" };
  if (File.fs !== "Windows") { res.error = "Mac では未対応"; return res; }
  // Word で開いている原稿でも使えるよう、コピーを開く
  var tmp = new File(Folder.temp + "/kiyo_math_" + (new Date()).getTime() + ".docx");
  if (!docxFile.copy(tmp)) tmp = docxFile;
  var logFile = new File(Folder.temp + "/kiyo_math_" + (new Date()).getTime() + ".txt");
  var ks = [], ps = [], i;
  for (i = 0; i < jobs.length; i++) { ks.push(jobs[i].idx); ps.push('"' + _vbsStr(jobs[i].file.fsName) + '"'); }
  var size = (typeof pointSize === "number" && pointSize > 0) ? Math.round(pointSize * 10) / 10 : 10;
  var vbs = [
    'Sub KiyoMathPdf()',
    '  On Error Resume Next',
    '  Dim fso, lg, wd, doc, nd, ks, ps, i, own',
    '  Set fso = CreateObject("Scripting.FileSystemObject")',
    '  Set lg = fso.CreateTextFile("' + _vbsStr(logFile.fsName) + '", True, False)',
    '  Set wd = CreateObject("Word.Application")',
    '  If Err.Number <> 0 Then',
    '    lg.WriteLine "NOWORD"',
    '    lg.Close',
    '    Exit Sub',
    '  End If',
    // すでに開いていた Word につながった場合は、最後に Word を終了しない
    '  own = (wd.Documents.Count = 0)',
    '  wd.DisplayAlerts = 0',
    '  Err.Clear',
    '  Set doc = wd.Documents.Open("' + _vbsStr(tmp.fsName) + '", False, True, False)',
    '  If Err.Number <> 0 Then',
    '    lg.WriteLine "NOOPEN"',
    '    lg.Close',
    '    If own Then wd.Quit 0',
    '    Exit Sub',
    '  End If',
    '  lg.WriteLine "COUNT" & vbTab & doc.OMaths.Count',
    '  Set nd = wd.Documents.Add',
    '  nd.PageSetup.PageWidth = 1500',
    '  nd.PageSetup.PageHeight = 600',
    '  nd.PageSetup.TopMargin = 36',
    '  nd.PageSetup.BottomMargin = 36',
    '  nd.PageSetup.LeftMargin = 36',
    '  nd.PageSetup.RightMargin = 36',
    '  ks = Array(' + ks.join(", ") + ')',
    '  ps = Array(' + ps.join(", ") + ')',
    '  For i = 0 To UBound(ks)',
    '    Err.Clear',
    '    nd.Content.Delete',
    '    nd.Content.FormattedText = doc.OMaths(ks(i)).Range.FormattedText',
    '    If nd.OMaths.Count > 0 Then nd.OMaths(1).Type = 0',
    '    nd.Content.Font.Size = ' + size,
    '    nd.ExportAsFixedFormat ps(i), 17, False',
    '    If Err.Number = 0 Then',
    '      lg.WriteLine "OK" & vbTab & ks(i)',
    '    Else',
    '      lg.WriteLine "ERR" & vbTab & ks(i)',
    '    End If',
    '  Next',
    '  nd.Close 0',
    '  doc.Close 0',
    '  If own Then wd.Quit 0',
    '  lg.Close',
    'End Sub',
    'KiyoMathPdf'
  ].join("\r\n");
  try { app.doScript(vbs, ScriptLanguage.VISUAL_BASIC); } catch (e) { res.error = e.message; }
  var log = readUtf8File(logFile.fsName) || "", lines = log.split(/\r?\n/), parts;
  for (i = 0; i < lines.length; i++) {
    parts = lines[i].split("\t");
    if (parts[0] === "COUNT") res.count = parseInt(parts[1], 10);
    else if (parts[0] === "NOWORD") res.error = "Word を起動できませんでした";
    else if (parts[0] === "NOOPEN") res.error = "Word で原稿を開けませんでした";
  }
  for (i = 0; i < jobs.length; i++) if (jobs[i].file.exists) res.ok++;
  try { logFile.remove(); } catch (e2) {}
  if (tmp !== docxFile) { try { tmp.remove(); } catch (e3) {} }
  return res;
}

// PDF を配置するとき、余白を除いた中身の大きさで切り抜く
function setPdfCropToContent() {
  var old = null;
  try { old = app.pdfPlacePreferences.pdfCrop; } catch (e0) { return null; }
  var names = ["CROP_CONTENT_VISIBLE_LAYERS", "CROP_CONTENT_ALL_LAYERS", "CROP_CONTENT"], i;
  for (i = 0; i < names.length; i++) {
    try { if (PDFCrop[names[i]] !== undefined) { app.pdfPlacePreferences.pdfCrop = PDFCrop[names[i]]; break; } } catch (e1) {}
  }
  try { app.pdfPlacePreferences.pageNumber = 1; } catch (e2) {}
  return old;
}

function readUtf8File(path) {
  var f = new File(path);
  if (!f.exists) return null;
  f.encoding = "UTF-8";
  if (!f.open("r")) return null;
  var s = f.read();
  f.close();
  if (s.length > 0 && s.charCodeAt(0) === 0xFEFF) s = s.substring(1);
  return s;
}

function removeFolder(folder) {
  try {
    var items = folder.getFiles(), i;
    for (i = 0; i < items.length; i++) {
      if (items[i] instanceof Folder) removeFolder(items[i]);
      else items[i].remove();
    }
    folder.remove();
  } catch (e) {}
}

// Word 原稿を読む。まずパソコンの展開機能、だめなら内蔵の展開
var _loadStep = "";

// 読み込めなかった理由を、原因ごとの対処と一緒に伝える
function explainLoadError(e, docxName) {
  var m = String(e.message || e), hint;
  if (/ZIP|壊れて|docx ファイルではない|Word\(\.docx\)ファイルではない/.test(m)) {
    hint = "ファイルが .docx の形式になっていないようです。\n" +
           "・パスワード (保護) が付いた原稿は読めません。Word で保護を外して保存してください。\n" +
           "・Word で開き、「名前を付けて保存」で「Word 文書 (*.docx)」を選んで保存し直すと直ることがあります。";
  } else if (/開けません|コピー|見つかりません: /.test(m)) {
    hint = "・原稿を Word で開いたままの場合は、Word を閉じてからもう一度実行してください。\n" +
           "・OneDrive などにある原稿は、パソコンにダウンロードされているか確認してください。";
  } else {
    hint = "スクリプトの不具合の可能性があります。お手数ですが、この画面の内容を知らせてください。";
  }
  return "Word 原稿を読み込めませんでした。\n\n" +
         "原稿: " + docxName + "\n" +
         "止まった所: " + (_loadStep || "不明") + "\n" +
         "原因: " + m + (e.line ? " (スクリプトの " + e.line + " 行目)" : "") + "\n\n" + hint;
}

function loadDocx(src0, docxName) {
  var onProgress = function (r) { showProgress("Word 原稿を解析しています… " + Math.round(r * 100) + "%"); };
  // Word で開いたままの原稿でも読めるよう、まず一時フォルダにコピーしてから読む
  _loadStep = "原稿ファイルのコピー";
  var src = new File(Folder.temp + "/kiyo_genko_" + (new Date()).getTime() + ".docx");
  if (!src0.exists) throw new Error("原稿ファイルが見つかりません: " + src0.fsName);
  if (!src0.copy(src)) {
    src = src0;   // コピーできなければ元のファイルを直接読む
  }
  try {
    return loadDocxFrom(src, docxName, onProgress);
  } finally {
    if (src !== src0) { try { src.remove(); } catch (e) {} }
  }
}

function loadDocxFrom(src, docxName, onProgress) {
  _loadStep = "原稿の展開";
  showProgress("Word 原稿を展開しています… (" + docxName + ")");
  var folder = unzipDocxWithOS(src), ms;
  if (folder !== null) {
    _loadStep = "原稿の解析";
    showProgress("Word 原稿を解析しています…");
    try {
      ms = readDocxParts(function (name) { return readUtf8File(folder.fsName + "/" + name); }, onProgress,
                         function (name) { return readBinaryFile(folder.fsName + "/" + name); });
      ms.folder = folder;
      return ms;
    } catch (e) {
      removeFolder(folder);
      throw e;
    }
  }
  showProgress("Word 原稿を展開しています… (内蔵の方法のため、数分かかることがあります)");
  src.encoding = "BINARY";
  if (!src.open("r")) throw new Error("原稿ファイルを開けませんでした");
  var bin = src.read();
  src.close();
  _loadStep = "原稿の解析";
  ms = readDocxManuscript(bin, onProgress);
  ms.bin = bin;
  return ms;
}

// docx 内の画像を、InDesign ファイルと同じ場所の「Links」フォルダに書き出す
function extractImages(doc, ms, items, docxName) {
  var folder, out = {}, i, rid, target, data, f;
  try { folder = new Folder(doc.filePath + "/Links"); } catch (e) { folder = new Folder(Folder.myDocuments + "/Links"); }
  if (!folder.exists) folder.create();
  var base = docxName.replace(/\.docx$/i, "").replace(/[\\\/:*?"<>|]/g, "_");
  for (i = 0; i < items.length; i++) {
    if (items[i].role !== "figure" || !items[i].image) continue;
    rid = items[i].image;
    if (out[rid]) continue;
    target = ms.rels[rid];
    if (!target) continue;
    var path = joinZipPath(ms.docDir === undefined ? "word" : ms.docDir, target);
    try {
      f = new File(folder + "/" + base + "_" + target.replace(/^.*\//, ""));
      // EMF の中に PDF が入っていれば、PDF を書き出して配置する (Mac の InDesign は EMF を配置できない)
      if (/\.emf$/i.test(target)) {
        var emf = ms.folder ? readBinaryFile(ms.folder.fsName + "/" + path) : zipEntryBinary(ms.bin, ms.zipIndex, path);
        var pdf = emf ? emfEmbeddedPdf(emf) : null;
        if (pdf !== null) {
          var pf = new File(folder + "/" + base + "_" + target.replace(/^.*\//, "").replace(/\.emf$/i, ".pdf"));
          if (writeBinary(pf, pdf)) { out[rid] = pf; ms.emfPdf = (ms.emfPdf || 0) + 1; continue; }
        }
      }
      if (ms.folder) {
        var img = new File(ms.folder.fsName + "/" + path);
        if (img.exists && img.copy(f)) out[rid] = f;
      } else {
        data = zipEntryBinary(ms.bin, ms.zipIndex, path);
        if (data !== null && writeBinary(f, data)) out[rid] = f;
      }
    } catch (e2) {}
  }
  return out;
}

// その段落がある枠の、1段の幅 (横組のとき)。分からなければ 0
function columnWidthAt(para) {
  try {
    var tf = para.parentTextFrames[0];
    if (!tf || !tf.isValid) return 0;
    if (tf.parentStory.storyPreferences.storyOrientation === StoryHorizontalOrVertical.VERTICAL) return 0;
    var fb = tf.geometricBounds, pr = tf.textFramePreferences;
    var cols = pr.textColumnCount || 1, gut = pr.textColumnGutter || 0, ins = pr.insetSpacing, il = 0, ir = 0;
    if (ins instanceof Array) { il = ins[1]; ir = ins[3]; }
    return ((fb[3] - fb[1]) - il - ir - gut * (cols - 1)) / cols;
  } catch (e) { return 0; }
}

// 画像の枠を段の幅(と枠の高さの6割)に収める
function fitInlineGraphic(rect, ip) {
  try {
    var tf = ip.parentTextFrames[0];
    var fb = tf.geometricBounds, pr = tf.textFramePreferences;
    var cols = pr.textColumnCount || 1, gut = pr.textColumnGutter || 0;
    var ins = pr.insetSpacing, il = 0, ir = 0, it = 0, ib = 0;
    if (ins instanceof Array) { it = ins[0]; il = ins[1]; ib = ins[2]; ir = ins[3]; }
    var vert = false;
    try { vert = tf.parentStory.storyPreferences.storyOrientation === StoryHorizontalOrVertical.VERTICAL; } catch (eV) {}
    var maxW, maxH;
    if (vert) {
      // 縦組: 段は上下に並ぶ。図の高さは1段の高さ (行の長さ) に、幅は枠の幅の6割に収める
      maxH = ((fb[2] - fb[0]) - it - ib - gut * (cols - 1)) / cols;
      maxW = (fb[3] - fb[1]) * 0.6;
    } else {
      maxW = ((fb[3] - fb[1]) - il - ir - gut * (cols - 1)) / cols;
      maxH = (fb[2] - fb[0]) * 0.6;
    }
    var gb = rect.geometricBounds, w = gb[3] - gb[1], h = gb[2] - gb[0];
    var s = Math.min(1, maxW / w, maxH / h);
    if (s < 1) {
      rect.geometricBounds = [gb[0], gb[1], gb[0] + h * s, gb[1] + w * s];
      rect.fit(FitOptions.CONTENT_TO_FRAME);
    }
  } catch (e) {}
}

// ---- 表 ----

// 前回号の最初の表をひな形として、貼り込み作業用の枠(ページの外)に複製しておく
function makeTableTemplate(doc, story) {
  try {
    if (story.tables.length === 0) return null;
    var t = story.tables[0], ix = t.storyOffset.index;
    var pg = doc.pages[0], pb = pg.bounds, W = pb[3] - pb[1], H = pb[2] - pb[0];
    var tf = pg.parent.textFrames.add({ geometricBounds: [pb[0], pb[1] - W - 30, pb[0] + H, pb[1] - 30] });
    story.characters.item(ix).duplicate(LocationOptions.AT_BEGINNING, tf.parentStory);
    var tt = tf.parentStory.tables[0], width = 0, c;
    try { tt.cells.everyItem().unmerge(); } catch (e1) {}
    for (c = 0; c < tt.columns.length; c++) width += tt.columns[c].width;
    return { frame: tf, table: tt, width: width };
  } catch (e) {
    return null;
  }
}

// 行数・列数を合わせる。増減は中ほどで行い、最初と最後の行(列)は残す。
// (最後の行だけ下罫線が太いなど、端の行・列のセルスタイルを保つため。
//  最後の行を写して増やすと、太い罫線の行が増えてしまう)
function resizeKeepingEnds(tbl, bodyRows, cols) {
  var guard = 0, n;
  while (tbl.bodyRowCount < bodyRows && guard++ < 1000) {
    n = tbl.rows.length;
    // 最後から2番目の行の後ろに足す = ふつうの行の書式を写す
    if (tbl.bodyRowCount >= 2) tbl.rows.add(LocationOptions.AFTER, tbl.rows[n - 2]);
    else tbl.bodyRowCount = tbl.bodyRowCount + 1;
  }
  while (tbl.bodyRowCount > bodyRows && tbl.bodyRowCount >= 2 && guard++ < 2000) {
    n = tbl.rows.length;
    tbl.rows[n - 2].remove();   // 本文の行が2行以上あるので、最後から2番目は本文の行
  }
  while (tbl.columnCount < cols && guard++ < 3000) {
    n = tbl.columns.length;
    if (n >= 2) tbl.columns.add(LocationOptions.AFTER, tbl.columns[n - 2]);
    else tbl.columnCount = tbl.columnCount + 1;
  }
  while (tbl.columnCount > cols && tbl.columnCount >= 2 && guard++ < 4000) {
    n = tbl.columns.length;
    tbl.columns[n - 2].remove();
  }
  // 念のため、合わなかったときは数で合わせる
  if (tbl.bodyRowCount !== bodyRows) tbl.bodyRowCount = bodyRows;
  if (tbl.columnCount !== cols) tbl.columnCount = cols;
}

function fillTable(tbl, rows, widths, targetWidth, merges) {
  var R = rows.length, C = 0, r, c, flat = [], k;
  for (r = 0; r < R; r++) if (rows[r].length > C) C = rows[r].length;
  if (R === 0 || C === 0) return;
  var h = tbl.headerRowCount > 0 ? 1 : 0;
  // 1行目から縦に結合したセルがあれば、その行まで見出し行にする (見出し行と本文の行にまたがる結合はできないため)
  if (h > 0 && merges) for (k = 0; k < merges.length; k++) if (merges[k].r === 0 && merges[k].rs > h) h = merges[k].rs;
  if (R - h < 1) h = R > 1 ? 1 : 0;
  tbl.headerRowCount = h;
  resizeKeepingEnds(tbl, R - h, C);
  for (r = 0; r < R; r++) for (c = 0; c < C; c++) flat.push(rows[r][c] !== undefined ? rows[r][c] : "");
  try { tbl.contents = flat; }
  catch (e) {
    for (r = 0; r < R; r++) for (c = 0; c < C; c++) { try { tbl.rows[r].cells[c].contents = flat[r * C + c]; } catch (e2) {} }
  }
  // Word の列幅の比率に合わせる (表全体の幅はひな形のまま)
  if (widths && widths.length === C) {
    var total = 0, sum = 0;
    for (c = 0; c < C; c++) { total += tbl.columns[c].width; sum += widths[c]; }
    if (targetWidth) total = targetWidth;
    if (sum > 0) for (c = 0; c < C; c++) { try { tbl.columns[c].width = total * widths[c] / sum; } catch (e3) {} }
  }
}

// Word の原稿どおりにセルを結合する (後ろの結合から行う)
function mergeTableCells(tbl, merges) {
  var res = { ok: 0, failed: 0 }, i, m, a, b;
  for (i = merges.length - 1; i >= 0; i--) {
    m = merges[i];
    try {
      a = tbl.cells.itemByName(m.c + ":" + m.r);
      b = tbl.cells.itemByName((m.c + m.cs - 1) + ":" + (m.r + m.rs - 1));
      a.merge(b);
      res.ok++;
    } catch (e) { res.failed++; }
  }
  return res;
}

// 表の見出し行・本文の行のセルに段落スタイルを当てる
function applyTableParaStyles(tbl, ctx) {
  var r, c, h = 0, row, st;
  try { h = tbl.headerRowCount; } catch (e0) {}
  for (r = 0; r < tbl.rows.length; r++) {
    st = r < h ? (ctx.tableHeadPS || ctx.tableBodyPS) : ctx.tableBodyPS;
    if (!st) continue;
    row = tbl.rows[r];
    for (c = 0; c < row.cells.length; c++) {
      try { row.cells[c].texts[0].applyParagraphStyle(st, true); } catch (e1) {}
    }
  }
}

// 前回号の表のセルでいちばん多く使われている段落スタイルの名前 (見出し行・本文の行) → { head, body }
function learnTableParaStyles(story) {
  var head = {}, body = {}, t, r, c, h, rows, cells, k, nm, out = { head: null, body: null };
  try {
    for (t = 0; t < story.tables.length && t < 12; t++) {
      var tb = story.tables[t];
      h = tb.headerRowCount;
      rows = tb.rows;
      for (r = 0; r < rows.length && r < 40; r++) {
        cells = rows[r].cells;
        for (c = 0; c < cells.length; c++) {
          var ps = cells[c].paragraphs;
          for (k = 0; k < ps.length && k < 3; k++) {
            try { nm = ps[k].appliedParagraphStyle.name; } catch (e1) { continue; }
            if (!nm || nm.charAt(0) === "[") continue;
            var bag = (r < h || (h === 0 && r === 0 && rows.length > 1)) ? head : body;
            bag[nm] = (bag[nm] || 0) + 1;
          }
        }
      }
    }
  } catch (e) {}
  function top(bag) { var best = null, n = 0, q; for (q in bag) if (bag.hasOwnProperty(q) && bag[q] > n) { n = bag[q]; best = q; } return best; }
  out.head = top(head); out.body = top(body);
  return out;
}

// ---- ページの追加・削除 ----

function lastContainer(story) {
  var c = story.textContainers;
  return c[c.length - 1];
}

// 本文の枠があるページのうち、いちばん後ろのページ (ページの順で)
function lastStoryPage(story) {
  var conts = story.textContainers, best = null, bestOff = -1, k, pg;
  for (k = 0; k < conts.length; k++) {
    try { pg = conts[k].parentPage; } catch (e) { pg = null; }
    if (pg && pg.isValid && pg.parent.constructor.name !== "MasterSpread" && pg.documentOffset > bestOff) { best = pg; bestOff = pg.documentOffset; }
  }
  return best;
}

// そのページにある、このストーリーの枠 (InDesign が自動でつないだ枠) / なければ null
function storyFrameOnPage(page, story) {
  var tfs, k;
  try { tfs = page.textFrames; } catch (e) { return null; }
  for (k = 0; k < tfs.length; k++) {
    try { if (tfs[k].parentStory.id === story.id) return tfs[k]; } catch (e2) {}
  }
  return null;
}

function addPageForOverflow(doc, story) {
  var last = lastContainer(story);
  if (!last || !last.isValid) return false;
  // 新しいページは、本文の最後のページ (ページの順で) の直後に入れる。
  // 本文の後ろにある独立したページ (英文要旨など) の前に入る
  var page = lastStoryPage(story);
  if (!page) { page = last.parentPage; }
  if (!page || !page.isValid) return false;
  var np = doc.pages.add(LocationOptions.AFTER, page);
  try { np.appliedMaster = page.appliedMaster; } catch (e0) {}
  // マスターの主テキストフレームなどで、InDesign が自動で枠をつないだときは、それを使う
  try { story.recompose(); } catch (eR) {}
  var auto = storyFrameOnPage(np, story);
  if (auto !== null) {
    // マスターの枠が前回号の本文の枠と違う (1段のマスターに2段組の本文、など) ときは、前回号の枠にそろえる
    var extra = conformAutoFrame(auto, story, np);
    if (extra !== null) { _frameConformed++; try { story.recompose(); } catch (eR2) {} }
    try {
      var autoEmpty = !frameHasContent(auto), x;
      if (extra) for (x = 0; x < extra.length; x++) if (frameHasContent(extra[x])) autoEmpty = false;
      if (autoEmpty && lastContainer(story).overflows) { np.remove(); return "stuck"; }
    } catch (eA) {}
    return true;
  }
  // 前回号の本文がいっぱいに入っていたページ (同じ側) の枠を、つながりの順にすべて写す。
  // 2段組で枠が左右2つに分かれている紙面でも、1つの枠が2段の紙面でも、同じ形になる
  var layout = pickLayoutPage(story, np), refs = layout ? layout.frames : [last], k;
  var npb = np.bounds, rpb = layout ? layout.page.bounds : last.parentPage.bounds, made = [], prev = last;
  for (k = 0; k < refs.length; k++) {
    var nf = copyFrameTo(refs[k], np, rpb, npb, story);
    if (nf === null) continue;
    try {
      prev.nextTextFrame = nf;
      made.push(nf);
      prev = nf;
    } catch (e6) {
      try { nf.remove(); } catch (e7) {}
    }
  }
  if (made.length === 0) { try { np.remove(); } catch (e8) {} return false; }
  // 枠に入りきらない大きな表・図があると、ページを足しても何も流れ込まない。
  // そのときは足したページを消して止める (空のページが延々と増えないように)
  try { story.recompose(); } catch (e9) {}
  try {
    var empty = true;
    for (k = 0; k < made.length; k++) if (frameHasContent(made[k])) empty = false;
    if (empty && lastContainer(story).overflows) {
      try { last.nextTextFrame = NothingEnum.NOTHING; } catch (e10) {}
      np.remove();
      return "stuck";
    }
  } catch (e11) {}
  return true;
}

// 新しいページに写す枠の見本にするページ。本文の枠があるページのうち、枠の面積がいちばん大きい
// (本文がいっぱいに入っていた) ページを選ぶ。題目のある最初のページや、本文の最後で枠を短くした
// ページは選ばれにくい。できるだけ新しいページと同じ側 (左・右) のページから選ぶ
// 戻り値: { page, frames (つながりの順) } / null
function pickLayoutPage(story, np) {
  var conts = story.textContainers, pages = {}, keys = [], k, f, pg, gb, key;
  for (k = 0; k < conts.length; k++) {
    f = conts[k];
    try {
      if (f.constructor.name !== "TextFrame") continue;
      pg = f.parentPage;
      if (!pg || !pg.isValid || pg.id === np.id || pg.parent.constructor.name === "MasterSpread") continue;
      key = "p" + pg.id;
      if (!pages[key]) { pages[key] = { page: pg, frames: [], area: 0, off: pg.documentOffset, same: pg.side === np.side }; keys.push(key); }
      gb = f.geometricBounds;
      pages[key].area += Math.abs((gb[2] - gb[0]) * (gb[3] - gb[1]));
      pages[key].frames.push(f);
    } catch (e) {}
  }
  if (keys.length === 0) return null;
  function best(onlySame) {
    var max = 0, out = null, i, c;
    for (i = 0; i < keys.length; i++) { c = pages[keys[i]]; if ((!onlySame || c.same) && c.area > max) max = c.area; }
    // 面積がほぼ同じ (97% 以上) なら、後ろのほうのページ
    for (i = 0; i < keys.length; i++) {
      c = pages[keys[i]];
      if ((!onlySame || c.same) && c.area >= max * 0.97 && (out === null || c.off > out.off)) out = c;
    }
    return out;
  }
  return best(true) || best(false);
}

// 前回号の本文の最後のページで、枠が短くしてあることがある (段の高さをそろえるためなど)。
// 今回の本文がそのページより後ろへ続くときは、見本のページと同じ高さに伸ばす。
// 伸ばす所にほかのもの (図など) があるときは伸ばさない。戻り値: 伸ばした枠の数
function extendShortFrames(story) {
  var page = lastStoryPage(story);
  if (!page) return 0;
  var layout = pickLayoutPage(story, page);
  if (!layout) return 0;
  var mine = [], conts = story.textContainers, k, j, n = 0;
  for (k = 0; k < conts.length; k++) {
    try { if (conts[k].parentPage && conts[k].parentPage.id === page.id) mine.push(conts[k]); } catch (e) {}
  }
  if (mine.length !== layout.frames.length) return 0;
  var pb = page.bounds, lb = layout.page.bounds, others = [];
  try { others = page.allPageItems; } catch (e0) {}
  for (k = 0; k < mine.length; k++) {
    var gb = mine[k].geometricBounds, rb = layout.frames[k].geometricBounds;
    var top = pb[0] + (rb[0] - lb[0]), left = pb[1] + (rb[1] - lb[1]), bottom = pb[0] + (rb[2] - lb[0]), right = pb[1] + (rb[3] - lb[1]);
    // 同じ段の枠 (上と左右がほぼ同じ) で、下だけが短いときだけ
    if (Math.abs(gb[1] - left) > 2 || Math.abs(gb[3] - right) > 2 || gb[0] < top - 2 || bottom - gb[2] < 5) continue;
    var blocked = false;
    for (j = 0; j < others.length; j++) {
      try {
        var o = others[j];
        if (o.id === mine[k].id || o.parent.constructor.name === "Character") continue;
        var isMine = false, q;
        for (q = 0; q < mine.length; q++) if (mine[q].id === o.id) isMine = true;
        if (isMine) continue;
        var ob = o.geometricBounds;
        if (ob[0] < bottom && ob[2] > gb[2] && ob[1] < gb[3] && ob[3] > gb[1]) { blocked = true; break; }
      } catch (e1) {}
    }
    if (blocked) continue;
    try { mine[k].geometricBounds = [gb[0], gb[1], bottom, gb[3]]; n++; } catch (e2) {}
  }
  return n;
}

// 見本の枠を新しいページの同じ位置に写す (段組・グリッド・オブジェクトスタイルなどを引き継ぐ)。
// 写した枠は空にして返す。写せなければ新しく作る
function copyFrameTo(ref, np, rpb, npb, story) {
  var rb, nb, nf = null, dupOK = false;
  try { rb = ref.geometricBounds; } catch (e0) { return null; }
  nb = [npb[0] + (rb[0] - rpb[0]), npb[1] + (rb[1] - rpb[1]), npb[0] + (rb[2] - rpb[0]), npb[1] + (rb[3] - rpb[1])];
  try {
    nf = ref.duplicate(np);
    if (nf && nf.isValid && nf.parentStory.id !== story.id) {
      nf.parentStory.contents = "";
      nf.geometricBounds = nb;
      dupOK = true;
    }
  } catch (e1) {}
  if (dupOK) return nf;
  try { if (nf && nf.isValid) nf.remove(); } catch (e2) {}
  try {
    nf = np.textFrames.add({ geometricBounds: nb });
    try { nf.appliedObjectStyle = ref.appliedObjectStyle; } catch (e3) {}
    matchFramePrefs(nf, ref);
    return nf;
  } catch (e6) {
    return null;
  }
}

// 枠の段数 (取れなければ 1)
function frameCols(f) {
  try { return Math.max(1, f.textFramePreferences.textColumnCount || 1); } catch (e) { return 1; }
}

// 値を比べるための文字列 (フォントなどのオブジェクトは名前で)
function _prefKey(v) {
  try { if (v !== null && typeof v === "object" && !(v instanceof Array) && v.name !== undefined) return "N:" + v.name; } catch (e) {}
  return String(v);
}

// 段組・余白・グリッド (字数・行数・文字の大きさなど) を見本の枠と同じにする。戻り値: 変えた項目の数
var FRAME_PREF_KEYS = ["textColumnCount", "useFixedColumnWidth", "textColumnGutter", "textColumnFixedWidth", "insetSpacing",
  "verticalJustification", "firstBaselineOffset", "minimumFirstBaselineOffset", "ignoreWrap"];
var GRID_SKIP = { parent: 1, isValid: 1, index: 1, id: 1, properties: 1, reflect: 1, eventListeners: 1, events: 1 };
function matchFramePrefs(nf, ref) {
  var n = 0, k, key, rp, tp;
  try { rp = ref.textFramePreferences; tp = nf.textFramePreferences; } catch (e0) { return 0; }
  for (k = 0; k < FRAME_PREF_KEYS.length; k++) {
    key = FRAME_PREF_KEYS[k];
    try { if (_prefKey(tp[key]) !== _prefKey(rp[key])) { tp[key] = rp[key]; n++; } } catch (e1) {}
  }
  // フレームグリッドの設定
  try {
    var rg = ref.gridData, ng = nf.gridData, props = rg.properties, p;
    for (p in props) {
      if (GRID_SKIP[p]) continue;
      try { if (_prefKey(ng[p]) !== _prefKey(props[p])) { ng[p] = props[p]; n++; } } catch (e2) {}
    }
  } catch (e3) {}
  return n;
}

// 新しいページで InDesign が自動でつないだ枠 (マスターの主テキストフレーム) が、前回号の本文の枠と
// 段組・枠の数が違うとき (1段のマスターに2段組の本文、など)、前回号の本文の枠にそろえる。
// 戻り値: そろえなかったら null / そろえたら、写して足した枠の配列 (足さなければ空の配列)
var _frameConformed = 0;
function conformAutoFrame(auto, story, np) {
  var layout = pickLayoutPage(story, np);
  if (!layout || layout.frames.length === 0) return null;
  var refs = layout.frames, k, refCols = 0, autos = [], tfs, autoCols = 0;
  for (k = 0; k < refs.length; k++) refCols += frameCols(refs[k]);
  // そのページにある、この本文の枠 (マスターから来た枠が2つのこともある)
  try { tfs = np.textFrames; } catch (e0) { tfs = []; }
  for (k = 0; k < tfs.length; k++) {
    try { if (tfs[k].parentStory.id === story.id) { autos.push(tfs[k]); autoCols += frameCols(tfs[k]); } } catch (e1) {}
  }
  if (autos.length === 0) { autos = [auto]; autoCols = frameCols(auto); }
  // 段の数の合計が同じなら、マスターの作りのままにする
  if (autoCols === refCols) return null;
  if (autos.length !== 1) return null;
  var rpb = layout.page.bounds, npb = np.bounds, rb = refs[0].geometricBounds;
  try { auto.geometricBounds = [npb[0] + (rb[0] - rpb[0]), npb[1] + (rb[1] - rpb[1]), npb[0] + (rb[2] - rpb[0]), npb[1] + (rb[3] - rpb[1])]; } catch (e2) {}
  matchFramePrefs(auto, refs[0]);
  // 前回号では段ごとに枠が分かれていた → 残りの枠を写して、つなぐ
  var made = [], prev = auto, nf;
  for (k = 1; k < refs.length; k++) {
    nf = copyFrameTo(refs[k], np, rpb, npb, story);
    if (nf === null) continue;
    try { prev.nextTextFrame = nf; made.push(nf); prev = nf; }
    catch (e3) { try { nf.remove(); } catch (e4) {} }
  }
  return made;
}

// 段組の枠に流し込むとき、本文や注の段落スタイルが「段抜き」の設定になっていると、
// 紙面が1段に見えてしまう。本文などの段落は段抜きにしない。戻り値: 直した段落の数
var NO_SPAN_ROLES = { body: 1, list: 1, math: 1, h2: 1, h3: 1, note: 1, ref: 1, refSub: 1 };
function fixSpanColumns(story, items, styleNames, styleObjs, ctx, report) {
  var multi = false, conts, k, i, n = 0, bad = {}, badNames = [];
  try { conts = story.textContainers; } catch (e0) { return 0; }
  for (k = 0; k < conts.length; k++) if (frameCols(conts[k]) >= 2) { multi = true; break; }
  if (!multi) return 0;
  var single, span;
  try { single = SpanColumnTypeOptions.SINGLE_COLUMN; span = SpanColumnTypeOptions.SPAN_COLUMNS; } catch (e1) { return 0; }
  for (i = 0; i < items.length; i++) {
    if (!NO_SPAN_ROLES[items[i].role]) continue;
    var nm = styleNames[i] || "", st = styleObjs[nm] || ctx.defaultStyle;
    if (!st) continue;
    var key = "s" + nm;
    if (bad[key] === undefined) {
      bad[key] = false;
      try { bad[key] = st.spanColumnType === span; } catch (e2) {}
      if (bad[key]) badNames.push(nm || "(本文)");
    }
    if (!bad[key]) continue;
    try { story.paragraphs[i].spanColumnType = single; n++; } catch (e3) {}
  }
  if (n > 0) report.push("[修正] 段落スタイル「" + badNames.join("」「") + "」が段抜きの設定になっていたため、本文などの段落 " + n + " 個を段抜きなしにしました (段組の紙面が1段に見えないように)。段落スタイルの「段抜き」の設定も確認してください。");
  return n;
}

// 本文のつながりがページの順になっているか確かめ、なっていなければページの順につなぎ直す。
// (前回号の作りや InDesign の自動の処理で、p.29 → p.32 → p.30 のようになることがある)
// 戻り値: つなぎ直した枠の数
function fixThreadOrder(story) {
  var conts = story.textContainers, frames = [], i, k0 = -1;
  for (i = 0; i < conts.length; i++) {
    if (conts[i].constructor.name !== "TextFrame") return 0;   // パスの上の文字などがあるときは触らない
    var off = -1;
    try { var pg = conts[i].parentPage; if (pg && pg.isValid) off = pg.documentOffset; } catch (e) {}
    var top = 0, left = 0;
    try { top = conts[i].geometricBounds[0]; left = conts[i].geometricBounds[1]; } catch (e1) {}
    frames.push({ f: conts[i], off: off, top: top, left: left, idx: i });
  }
  // ページの外 (ペーストボード) の枠があるときは、順番を決められないので触らない
  for (i = 0; i < frames.length; i++) if (frames[i].off < 0) return 0;
  // 並べ替えるのはページの順だけ (同じページの中の枠の順は、元のつながりのまま)
  var sorted = frames.slice(0);
  sorted.sort(function (a, b) { return (a.off - b.off) || (a.idx - b.idx); });
  for (i = 0; i < frames.length; i++) if (sorted[i].idx !== frames[i].idx) { k0 = i; break; }
  if (k0 < 1) return 0;
  // k0 から後ろのつながりを切ってから (後ろから切ると、それぞれ空の枠になる)、ページの順につなぐ
  for (i = frames.length - 1; i >= k0; i--) {
    try { frames[i - 1].f.nextTextFrame = NothingEnum.NOTHING; } catch (e2) {}
  }
  for (i = k0; i < sorted.length; i++) {
    try { sorted[i - 1].f.nextTextFrame = sorted[i].f; } catch (e3) { return -1; }
  }
  return frames.length - k0;
}

function flowOverflow(doc, story, report) {
  var added = 0, guard = 0, r = true;
  _frameConformed = 0;
  // InDesign の「スマートテキストのリフロー処理」が自動でページを足すと、つながりの順が乱れるので止めておく
  var oldReflow = null;
  try { oldReflow = doc.textPreferences.smartTextReflow; doc.textPreferences.smartTextReflow = false; } catch (eS) {}
  try {
    var fixed = fixThreadOrder(story);
    if (fixed > 0) report.push("[修正] 本文のつながりがページの順になっていなかったため、ページの順につなぎ直しました (" + fixed + " 個の枠)。");
    if (lastContainer(story).overflows) {
      var ext = extendShortFrames(story);
      if (ext > 0) report.push("[調整] 前回号の本文の最後のページで短くなっていた枠 " + ext + " 個を、ほかのページと同じ高さに伸ばしました。");
    }
    while (lastContainer(story).overflows && guard++ < 300) {
      r = addPageForOverflow(doc, story);
      if (r !== true) break;
      added++;
    }
    fixed = fixThreadOrder(story);
    if (fixed > 0) report.push("[修正] ページを足したあと、本文のつながりをページの順につなぎ直しました (" + fixed + " 個の枠)。");
    else if (fixed < 0) report.push("[注意] 本文のつながりの順番を直せませんでした。最後のほうのページの順番を確認してください。");
  } finally {
    if (oldReflow !== null) { try { doc.textPreferences.smartTextReflow = oldReflow; } catch (eS2) {} }
  }
  if (added > 0) report.push("文字があふれたため " + added + " ページ追加しました。");
  if (_frameConformed > 0) report.push("[調整] 足したページのうち " + _frameConformed + " ページは、マスターの枠の段組が前回号の本文と違ったため、前回号の本文の枠 (段組・グリッド) にそろえました。");
  if (r === "stuck") report.push("[注意] 枠に入りきらない大きな表か図があるため、ページの追加を途中で止めました。表・図の大きさを直してからページを追加してください。");
  else if (lastContainer(story).overflows) report.push("[注意] まだ文字があふれています。ページを追加してください。");
}

// 本文が短くなって空いた最後のほうの枠のページ (枠しかないページ) を探す
// 枠に何か入っているか。何ページにもまたがる表の続きの枠には「文字」がなく、表の行だけが入るので、
// 表の行も調べる (文字だけで調べると空の枠と間違えて、ページの追加を止めたり、ページを消したりしてしまう)
function frameHasContent(f) {
  try { if (f.characters.length > 0) return true; } catch (e0) {}
  return frameHasTableRows(f);
}
function frameHasTableRows(f) {
  var tbs, t, r, rows, fr;
  try { tbs = f.parentStory.tables; } catch (e) { return false; }
  for (t = 0; t < tbs.length; t++) {
    try { rows = tbs[t].rows; } catch (e1) { continue; }
    for (r = rows.length - 1; r >= 0; r--) {
      try {
        fr = rows[r].cells[0].insertionPoints[0].parentTextFrames;
        if (fr.length > 0 && fr[0].id === f.id) return true;
      } catch (e2) {}
    }
  }
  return false;
}

function emptyTrailingPages(story) {
  var conts = story.textContainers, out = [], k, f, pg;
  for (k = conts.length - 1; k >= 1; k--) {
    f = conts[k];
    if (frameHasContent(f)) break;
    pg = f.parentPage;
    if (pg && pg.pageItems.length === 1) out.push(pg);
    else break;
  }
  return out;
}

// ---- 流し込み本体 ----

function applyToStory(doc, story, tailStart, built, styleNames, styleObjs, ctx, report) {
  var sb = buildStoryText(built.items), text = sb.text, mapIdx = makeIndexMapper(text), i;
  // 1) 文字を入れる
  setStep("文字の流し込み");
  if (tailStart < 0) {
    story.contents = text;
  } else {
    var tailIdx = story.paragraphs[tailStart].insertionPoints[0].index;
    if (tailIdx > 0) story.characters.itemByRange(0, tailIdx - 1).texts[0].contents = text + "\r";
    else story.insertionPoints[0].contents = text + "\r";
  }
  var total = mapIdx(text.length);
  var none = doc.characterStyles.item(0);
  try { story.characters.itemByRange(0, total - 1).texts[0].appliedCharacterStyle = none; } catch (e0) {}

  // 1') Word の段落の中の改行は、InDesign では段落の区切りになってしまうことがあるので、
  //     「強制改行」に置き換える (段落の数がずれると、段落スタイルや表の位置がずれるため)
  setStep("段落の中の改行の処理");
  var brs = [], bp = text.indexOf("\n");
  while (bp >= 0) { brs.push(bp); bp = text.indexOf("\n", bp + 1); }
  for (i = brs.length - 1; i >= 0; i--) {
    try { story.characters.item(mapIdx(brs[i])).contents = SpecialCharacters.FORCED_LINE_BREAK; } catch (eb) {}
  }

  // 2) 段落スタイル (同じスタイルが続く所はまとめて当てる)
  setStep("段落スタイルの適用");
  var n = sb.paras.length, a = 0;
  while (a < n) {
    var b = a;
    while (b + 1 < n && styleNames[b + 1] === styleNames[a]) b++;
    var st = styleObjs[styleNames[a]] || ctx.defaultStyle;
    if (st) {
      try { story.paragraphs.itemByRange(a, b).applyParagraphStyle(st, true); }
      catch (e1) { var q; for (q = a; q <= b; q++) { try { story.paragraphs[q].applyParagraphStyle(st, true); } catch (e2) {} } }
    }
    a = b + 1;
  }

  // 2-1) 段組の枠なのに本文などの段落スタイルが段抜きだと1段に見えるので、段抜きをやめる
  setStep("段抜きの確認");
  try { fixSpanColumns(story, built.items, styleNames, styleObjs, ctx, report); } catch (eSp) {}

  // 2') 別の行の数式: 数式用の段落スタイルを使っていなければ、中央揃えにする
  setStep("数式の段落の体裁");
  for (i = 0; i < n; i++) {
    if (built.items[i].role !== "math" || /式/.test(styleNames[i] || "")) continue;
    try {
      var mp = story.paragraphs[i];
      mp.justification = Justification.CENTER_ALIGN;
      mp.firstLineIndent = 0; mp.leftIndent = 0;
    } catch (eM) {}
  }

  // 3) 文字の飾り (イタリック・ルビなど)。注番号などの文字スタイルはこのあとで当てる
  setStep("文字の飾りの適用");
  var fmtSpans = [];
  for (i = 0; i < sb.chars.length; i++) {
    if (sb.chars[i].kind !== "fmt") continue;
    var sp0 = _copySpan(sb.chars[i].span);
    sp0.start = sb.chars[i].start; sp0.end = sb.chars[i].start + sb.chars[i].len;
    fmtSpans.push(sp0);
  }
  // 前回号に注番号の文字スタイルがあるときは、注番号の上付きはその文字スタイルに任せる (号の体裁を優先)
  if (ctx.charStyles.noteRef) fmtSpans = dropNoteRefSup(fmtSpans, sb.chars);
  applyFmtSpans(story, fmtSpans, 0, mapIdx, ctx.fmtStyles, ctx.fmtStat);

  // 3') 文字スタイル (注番号・ダーシ・「キーワード：」「出典：」)
  setStep("注番号などの文字スタイルの適用");
  var cs, c, miss = {};
  for (i = 0; i < sb.chars.length; i++) {
    c = sb.chars[i];
    if (c.kind === "footnote" || c.kind === "fmt") continue;
    cs = ctx.charStyles[c.kind];
    if (!cs && c.kind === "speaker" && ctx.speakerFont) {
      // 前回号で話し手の名前の書体を直接変えていた場合は、同じ書体にする
      try {
        var fparts = String(ctx.speakerFont).split("\t"), srng = story.characters.itemByRange(mapIdx(c.start), mapIdx(c.start + c.len) - 1).texts[0];
        srng.appliedFont = fparts[0];
        if (fparts[1]) srng.fontStyle = fparts[1];
      } catch (eSF) {}
      continue;
    }
    if (!cs) { miss[c.kind] = true; continue; }
    var s0 = mapIdx(c.start), s1 = mapIdx(c.start + c.len) - 1;
    try { story.characters.itemByRange(s0, s1).texts[0].appliedCharacterStyle = cs; } catch (e3) {}
  }

  // 4) Word の脚注を InDesign の脚注として入れる (後ろから入れると、前の位置がずれない)
  //    番号の書式と脚注本文のスタイルは、InDesign の「脚注オプション」の設定に従う
  setStep("脚注の挿入");
  var fns = [], nFn = 0, fnFail = 0;
  for (i = 0; i < sb.chars.length; i++) if (sb.chars[i].kind === "footnote") fns.push(sb.chars[i]);
  for (i = fns.length - 1; i >= 0; i--) {
    try {
      var fn = story.insertionPoints.item(mapIdx(fns[i].start)).footnotes.add();
      fillFootnote(fn, built.footnotes && built.footnotes[fns[i].footnote] ? built.footnotes[fns[i].footnote] : null, ctx);
      nFn++;
    } catch (e6) { fnFail++; }
  }
  if (nFn > 0) report.push("脚注 " + nFn + " 件を InDesign の脚注として入れました。");
  if (fnFail > 0) report.push("[注意] 脚注 " + fnFail + " 件を入れられませんでした。");

  // 5) 図と表 (後ろから入れると、前の段落の位置がずれない)
  //    段落の番号がずれていても正しい所に入るよう、目印 (■表■・■図■・■式■) の段落を順に対応させる
  //    (■式■ は Word で PDF にした数式)
  setStep("図と表の位置の確認");
  var nFig = 0, nTbl = 0, nPdf = 0, it, para, ftIdx = [], marks = [], pcont;
  var tblNotes = { fn: 0, moved: 0, failed: 0 }, tblMerge = { ok: 0, failed: 0 };
  for (i = 0; i < n; i++) {
    it = built.items[i];
    if (it.role === "figure" || it.role === "table" || (it.role === "math" && it.mathPdfFiles)) ftIdx.push(i);
  }
  if (ftIdx.length > 0) {
    pcont = story.paragraphs.everyItem().contents;
    if (!(pcont instanceof Array)) pcont = [pcont];
    for (i = 0; i < pcont.length; i++) {
      if (typeof pcont[i] === "string" && /^■[表図式]■\r?$/.test(pcont[i])) marks.push(i);
    }
  }
  var j, pi, lbl;
  for (j = ftIdx.length - 1; j >= 0; j--) {
    it = built.items[ftIdx[j]];
    lbl = it.role === "table" ? "表" : (it.role === "math" ? "数式" : "図");
    setStep(lbl + "の作成 (後ろから " + (ftIdx.length - j) + " 個目)");
    pi = marks.length === ftIdx.length ? marks[j] : ftIdx[j];
    if (pi >= pcont.length || typeof pcont[pi] !== "string" || pcont[pi].replace(/\r$/, "") !== it.text) {
      report.push("[注意] " + lbl + "を入れる位置が見つからなかったため、" + lbl + "を1つ入れられませんでした。");
      continue;
    }
    try {
      para = story.paragraphs[pi];
      // 目印の段落を空にする。本文の最後の段落 (後ろに改行がない) のときも改行を残す。
      // (最後の段落を空にすると InDesign では段落として数えられなくなり、表・図を入れる所がなくなる。
      //  巻末の表が消えていたのはこのため)
      para.contents = "\r";
      para = story.paragraphs[pi];
      if (it.role === "math") {
        if (placeMathPdfs(para, it, ctx)) { nPdf++; it.mathPlaced = true; }
        else {
          // 配置できなければ、文字の式に戻して付箋を付ける (6 で)
          restoreMathText(story.paragraphs[pi], it, ctx);
          report.push("[注意] 数式の PDF を配置できなかったため、文字の式で入れました。");
        }
      } else if (it.role === "figure") {
        var f = ctx.images[it.image];
        if (f) {
          try {
            var isPdf = /\.pdf$/i.test(f.name), oldCrop = isPdf ? setPdfCropToContent() : null, placed;
            try { placed = para.insertionPoints[0].place(f); }
            finally { if (isPdf && oldCrop !== null) { try { app.pdfPlacePreferences.pdfCrop = oldCrop; } catch (eCr) {} } }
            var g = placed instanceof Array ? placed[0] : placed;
            fitInlineGraphic(g.parent, para.insertionPoints[0]);
            nFig++;
          } catch (e4) {
            para.insertionPoints[0].contents = "［図をここに配置してください］";
            report.push("[注意] 図を配置できませんでした: " + e4.message +
              (/\.(emf|wmf)$/i.test(f.name) ? " (EMF・WMF 形式の図は Mac の InDesign では配置できません。Links フォルダの " + decodeURI(f.name) + " を Windows で PNG か PDF にして配置してください)" : ""));
          }
        } else {
          para.insertionPoints[0].contents = "［図をここに配置してください］";
          report.push("[注意] 図の画像を取り出せなかったため、目印の文字を入れました。");
        }
      } else {
        try {
          var tbl;
          if (ctx.tableTemplate) {
            ctx.tableTemplate.frame.parentStory.characters.item(ctx.tableTemplate.table.storyOffset.index)
              .duplicate(LocationOptions.AT_BEGINNING, para);
            tbl = story.paragraphs[pi].tables[0];
          } else {
            tbl = para.insertionPoints[0].tables.add({ headerRowCount: 1, bodyRowCount: 1, columnCount: 2 });
          }
          // 表の幅は前回号の表の幅。ただし段の幅より広ければ段の幅にする (2段組の紙面など)
          var tW = ctx.tableTemplate ? ctx.tableTemplate.width : 0, colW = columnWidthAt(story.paragraphs[pi]);
          if (tW > 0 && colW > 0 && tW > colW) tW = colW;
          fillTable(tbl, it.table.rows, it.table.widths, tW, it.table.merges);
          if (!(it.table.widths && it.table.widths.length === tbl.columns.length) && tW > 0) {
            var tw0 = 0, tc;
            for (tc = 0; tc < tbl.columns.length; tc++) tw0 += tbl.columns[tc].width;
            if (tw0 > tW) for (tc = 0; tc < tbl.columns.length; tc++) { try { tbl.columns[tc].width = tbl.columns[tc].width * tW / tw0; } catch (eW) {} }
          }
          // 表の見出し行・表の中の文字の段落スタイル (選んであれば。前回号の表の文字の書体などの上書きも消える)
          if (ctx.tableHeadPS || ctx.tableBodyPS) applyTableParaStyles(tbl, ctx);
          else if (!ctx.tableTemplate) styleNewTable(tbl, ctx);
          if (it.cellFmt) { setStep("表の中の文字の飾り (後ろから " + (ftIdx.length - j) + " 個目の表)"); applyCellFmt(tbl, it.table.rows, it.cellFmt, ctx); }
          if (it.cellRefs) {
            setStep("表の中の注番号 (後ろから " + (ftIdx.length - j) + " 個目の表)");
            applyCellRefs(story, tbl, it, built.footnotes, ctx, tblNotes);
          }
          // セルの結合は、文字と飾りを入れたあとで行う (結合すると行の中のセルの数え方が変わるため)
          if (it.table.merges && it.table.merges.length > 0) {
            setStep("表のセルの結合 (後ろから " + (ftIdx.length - j) + " 個目の表)");
            var mres = mergeTableCells(tbl, it.table.merges);
            tblMerge.ok += mres.ok; tblMerge.failed += mres.failed;
          }
          nTbl++;
        } catch (e5) {
          report.push("[注意] 表を作れませんでした (" + e5.message + (e5.line ? "、" + e5.line + " 行目" : "") + ")。目印の文字を入れました。");
          try { story.paragraphs[pi].insertionPoints[0].contents = "［表をここに入れてください］"; } catch (e5b) {}
        }
      }
    } catch (eFT) {
      stepNote(report, eFT);
    }
  }
  if (nTbl > 0) report.push("表 " + nTbl + " 個を作成しました" + (ctx.tableTemplate ? " (前回号の表の体裁を使用)。" : "。"));
  if (tblMerge.ok > 0) report.push("表のセルの結合 " + tblMerge.ok + " か所を Word の原稿どおりに行いました。");
  if (tblMerge.failed > 0) report.push("[注意] 表のセルの結合 " + tblMerge.failed + " か所ができませんでした (見出し行と本文の行にまたがる結合など)。表を確認してください。");
  if (tblNotes.fn > 0) report.push("表の中の脚注 " + tblNotes.fn + " 件を、表のセルの中に InDesign の脚注として入れました。");
  if (tblNotes.moved > 0) report.push("[注意] 表の中の脚注 " + tblNotes.moved + " 件はセルの中に入れられなかったため、表の直後に入れました。表の中の注番号を確認してください。");
  if (tblNotes.failed > 0) report.push("[注意] 表の中の脚注 " + tblNotes.failed + " 件を入れられませんでした。");

  // 6) 数式。1行では元の形にならない式には付箋 (印刷されないメモ) を付けて知らせる
  setStep("数式の確認の付箋");
  var mInfo = countMath(built), mList = [], special = false;
  for (i = 0; i < n; i++) {
    it = built.items[i];
    if (it.mathSpecial && !it.mathPlaced) special = true;
    if (!it.mathComplex || it.mathPlaced) continue;
    var q2;
    for (q2 = 0; q2 < it.mathComplex.length; q2++) mList.push(it.mathComplex[q2].replace(/[\u2005\u2006]/g, " "));
    try {
      var nt = story.paragraphs[i].insertionPoints[0].notes.add();
      nt.insertionPoints.item(-1).contents = "【要仕上げ】Word の数式を1行の文字にしました。縦の分数や Σ の上下の範囲など、元の形に組み直してください。";
    } catch (eN) {}
  }
  if (mInfo.total > 0) report.push("Word の数式 " + mInfo.total + " 個を入れました (別の行の式 " + mInfo.display + " 個)。");
  if (nPdf > 0) {
    report.push("縦の分数などがある式 " + nPdf + " 個は、Word で PDF にして配置しました (Links フォルダの「…_数式01.pdf」など)。");
    report.push("　PDF を自分で作り直すときは、同じ名前で上書き保存して、リンクパネルで「リンクを更新」してください。");
  }
  if (mList.length > 0) {
    report.push("[要仕上げ] 1行では元の形にならない式 " + mList.length + " 個 (紙面に付箋を付けました):");
    for (i = 0; i < mList.length && i < 5; i++) report.push("　・" + (mList[i].length > 50 ? mList[i].substring(0, 50) + "…" : mList[i]));
  }
  if (special) report.push("[注意] 数式に \uD835\uDD3C などの特別な文字があります。書体に文字がないと □ になるので、確認してください。");
  if (nFig > 0) report.push("図 " + nFig + " 個を配置しました (画像は Links フォルダに保存)。");
  var k2;
  for (k2 in miss) if (miss.hasOwnProperty(k2)) {
    report.push("[注意] " + { noteRef: "本文中の注番号", dash: "副題のダーシ", keywordsLabel: "「キーワード：」", figSourceLabel: "「出典：」", speaker: "話し手の名前" }[k2] +
                "の文字スタイルが前回号から見つからなかったため、段落スタイルのままです。");
  }
}

// Word で PDF にした数式を、空にした段落に配置する (式が複数あれば強制改行で区切る)
function placeMathPdfs(para, it, ctx) {
  var files = it.mathPdfFiles, q, ok = 0, old = setPdfCropToContent();
  try {
    for (q = files.length - 1; q >= 0; q--) {
      if (!files[q] || !files[q].exists) continue;
      var placed = para.insertionPoints[0].place(files[q]);
      var g = placed instanceof Array ? placed[0] : placed;
      try { fitInlineGraphic(g.parent, para.insertionPoints[0]); } catch (eF) {}
      if (q > 0) para.insertionPoints[0].contents = SpecialCharacters.FORCED_LINE_BREAK;
      ok++;
    }
    // 式の画像が行送りより高いと上の行に重なるので、この段落の行送りは「自動」にする
    if (ok > 0) { try { para.leading = Leading.AUTO; } catch (eL) {} }
  } catch (e) {
    ok = 0;
  }
  if (old !== null) { try { app.pdfPlacePreferences.pdfCrop = old; } catch (e2) {} }
  if (ok === 0) { try { para.contents = para.contents.charAt(para.contents.length - 1) === "\r" ? "\r" : ""; } catch (e3) {} }
  return ok > 0;
}

// PDF にできなかった数式を、文字の式に戻す
function restoreMathText(para, it, ctx) {
  try {
    var t = it.mathText;
    para.insertionPoints[0].contents = t;
    if (it.mathFmt && it.mathFmt.length > 0) applyFmtSpans(para, it.mathFmt, 0, makeIndexMapper(t), ctx.fmtStyles, ctx.fmtStat);
    it.mathPdfFiles = null;
  } catch (e) {}
}

// InDesign の脚注に、Word の脚注の文字と飾りを入れる
function fillFootnote(fn, fobj, ctx) {
  var ftx = fobj ? fobj.text : "";
  if (ftx === "") return;
  var fbase = fn.characters.length;
  fn.insertionPoints.item(-1).contents = ftx;
  if (fobj.fmt && fobj.fmt.length > 0) applyFmtSpans(fn, fobj.fmt, fbase, makeIndexMapper(ftx), ctx.fmtStyles, ctx.fmtStat);
}

// 表のセルの中の注番号: 文末脚注の番号の文字に文字スタイルを当て、脚注はセルの中に InDesign の脚注を入れる。
// (古い InDesign などでセルの中に脚注を入れられないときは、表の直後に入れる)
function applyCellRefs(story, tbl, it, footnotes, ctx, stat) {
  var r, c, k, refs, cell, mapIdx, nR = tbl.rows.length, row, nC, after = [];
  for (r = 0; r < it.cellRefs.length && r < nR; r++) {
    row = tbl.rows[r]; nC = row.cells.length;
    for (c = 0; c < it.cellRefs[r].length && c < nC; c++) {
      refs = it.cellRefs[r][c];
      if (!refs || refs.length === 0) continue;
      cell = row.cells[c];
      mapIdx = makeIndexMapper(it.table.rows[r][c]);
      // 注番号の文字 (文末脚注) の文字スタイル
      for (k = 0; k < refs.length; k++) {
        if (refs[k].footnote !== undefined || !refs[k].len || !ctx.charStyles.noteRef) continue;
        try { cell.characters.itemByRange(mapIdx(refs[k].start), mapIdx(refs[k].start + refs[k].len) - 1).texts[0].appliedCharacterStyle = ctx.charStyles.noteRef; } catch (eS) {}
      }
      // 脚注 (後ろから入れると、前の位置がずれない)
      var cellAfter = [];
      for (k = refs.length - 1; k >= 0; k--) {
        if (refs[k].footnote === undefined) continue;
        var fobj = footnotes && footnotes[refs[k].footnote] ? footnotes[refs[k].footnote] : null;
        try {
          var fn = cell.insertionPoints.item(mapIdx(refs[k].start)).footnotes.add();
          fillFootnote(fn, fobj, ctx);
          stat.fn++;
        } catch (eF) {
          cellAfter.unshift(fobj);
        }
      }
      after = after.concat(cellAfter);
    }
  }
  // セルの中に入れられなかった脚注は、表の直後にまとめて入れる (同じ位置に後ろから入れて、順番を保つ)
  for (k = after.length - 1; k >= 0; k--) {
    try {
      var ip = story.insertionPoints.item(tbl.storyOffset.index + 1);
      fillFootnote(ip.footnotes.add(), after[k], ctx);
      stat.moved++;
    } catch (eA) { stat.failed++; }
  }
}

// 表のセルの中の飾り (下線の線種・イタリックなど) を当てる
function applyCellFmt(tbl, rows, cellFmt, ctx) {
  var r, c, spans, nR = tbl.rows.length, row, nC;
  for (r = 0; r < cellFmt.length && r < nR; r++) {
    row = tbl.rows[r]; nC = row.cells.length;
    for (c = 0; c < cellFmt[r].length && c < nC; c++) {
      spans = cellFmt[r][c];
      if (!spans || spans.length === 0) continue;
      try {
        applyFmtSpans(row.cells[c], spans, 0, makeIndexMapper(rows[r][c]), ctx.fmtStyles, ctx.fmtStat);
      } catch (e) {
        ctx.fmtStat.failed = (ctx.fmtStat.failed || 0) + spans.length;
      }
    }
  }
}

// 前回号に表がなかったときの表の体裁 (名前から推測した段落スタイルを当てる)
function styleNewTable(tbl, ctx) {
  var hs = ctx.tableHeadStyle, bs = ctx.tableBodyStyle, r, c;
  for (r = 0; r < tbl.rows.length; r++) {
    for (c = 0; c < tbl.rows[r].cells.length; c++) {
      var st = (r === 0) ? (hs || bs) : bs;
      if (st) { try { tbl.rows[r].cells[c].texts[0].applyParagraphStyle(st, true); } catch (e) {} }
    }
  }
}

// 流し込みのどの段階か (エラーのときに表示する)。
// doScript の中で起きたエラーは行番号が doScript を呼んだ行になってしまうため、ここで覚えておく
var _applyWhere = "", _applyStep = "", _applyErr = null, _applyDone = false;
function setStep(s) { _applyStep = (_applyWhere ? _applyWhere + " / " : "") + s; }

// 一部だけの失敗は、流し込み全体を止めずに完了画面で知らせる
function stepNote(report, e) {
  report.push("[注意] 「" + _applyStep + "」でエラーが出たため、そこは飛ばしました (" +
              e.message + (e.line ? "、" + e.line + " 行目" : "") + ")。");
}

// Word で PDF にする数式を選び、書き出して、その段落を目印 (■式■) に置き換える
function prepareMathPdfs(doc, src, docxName, built, ms, profile, styleMap, sty, report) {
  var items = built.items, targets = [], i, k;
  for (i = 0; i < items.length; i++) if (items[i].role === "math" && items[i].mathPdfIdx) targets.push(i);
  if (targets.length === 0) return;
  if (File.fs !== "Windows") {
    report.push("[注意] 縦の分数などがある式を PDF にする機能は Windows 専用のため、文字の式で入れます。");
    return;
  }
  if (!confirm("縦の分数や Σ などがある式が " + targets.length + " 個あります。\n" +
               "Word で PDF にして、紙面に配置しますか?\n\n" +
               "「はい」→ Word を裏で起動して PDF にします (少し時間がかかります)\n" +
               "「いいえ」→ 1行の文字の式で入れ、付箋を付けます")) return;
  var folder;
  try { folder = new Folder(doc.filePath + "/Links"); } catch (e) { folder = new Folder(Folder.myDocuments + "/Links"); }
  if (!folder.exists) folder.create();
  var base = docxName.replace(/\.docx$/i, "").replace(/[\\\/:*?"<>|]/g, "_");
  var jobs = [], seq = 0, existing = 0;
  for (i = 0; i < targets.length; i++) {
    var it = items[targets[i]], files = [];
    for (k = 0; k < it.mathPdfIdx.length; k++) {
      seq++;
      var f = new File(folder.fsName + "/" + base + "_数式" + (seq < 10 ? "0" : "") + seq + ".pdf");
      files.push(f);
      if (f.exists) existing++;
      jobs.push({ idx: it.mathPdfIdx[k], file: f });
    }
    it.mathPdfFiles = files;
  }
  // 前に作った (または自分で作り直した) PDF があれば、使うか作り直すかを聞く
  var reuse = false;
  if (existing > 0) {
    reuse = confirm("Links フォルダに、前に作った数式の PDF が " + existing + " 個あります。\n\n" +
                    "「はい」→ そのまま使う (自分で作り直した PDF を残す)\n「いいえ」→ Word で作り直して上書きする");
  }
  var todo = [];
  for (i = 0; i < jobs.length; i++) {
    if (reuse && jobs[i].file.exists) continue;
    if (jobs[i].file.exists) { try { jobs[i].file.remove(); } catch (eR) {} }
    todo.push(jobs[i]);
  }
  // 数式の大きさは、数式の段落スタイルの文字の大きさに合わせる
  var names2 = resolveStyleNames(items, profile, styleMap), ptSize = 10;
  try { var mst = sty.map[names2[targets[0]]]; if (mst && typeof mst.pointSize === "number") ptSize = mst.pointSize; } catch (eS) {}
  if (todo.length > 0) {
    showProgress("Word で数式を PDF にしています… (" + todo.length + " 個)");
    var res = exportMathPdfs(src, todo, ptSize);
    hideProgress();
    if (res.error) report.push("[注意] " + res.error + "。");
    // Word が数えた数式の数とスクリプトが数えた数が違うと、別の式を PDF にしてしまうおそれがある
    if (res.count >= 0 && ms.mathCount && res.count !== ms.mathCount) {
      report.push("[注意] Word とスクリプトで数式の数が合わなかったため (" + res.count + " 個と " + ms.mathCount + " 個)、PDF は使わず文字の式で入れます。");
      for (i = 0; i < jobs.length; i++) { try { if (jobs[i].file.exists) jobs[i].file.remove(); } catch (eD) {} }
    }
  }
  // PDF ができた式だけ、段落を目印にする (できなかった式は文字のまま)
  var nOK = 0;
  for (i = 0; i < targets.length; i++) {
    var it2 = items[targets[i]], all = true;
    for (k = 0; k < it2.mathPdfFiles.length; k++) if (!it2.mathPdfFiles[k].exists) all = false;
    if (!all) { it2.mathPdfFiles = null; continue; }
    it2.mathText = unprotectMath(it2.text).replace(/\n/g, " ");
    it2.mathFmt = it2.fmt;
    it2.text = "■式■";
    it2.fmt = [];
    nOK++;
  }
  if (nOK < targets.length) report.push("[注意] " + (targets.length - nOK) + " 個の式は PDF にできなかったため、文字の式で入れます。");
}

var _ctx = null;
function runApply() {
  _applyErr = null; _applyWhere = ""; _applyStep = ""; _applyDone = false;
  try {
    runApplyBody(_ctx);
    _applyDone = true;
  } catch (e) {
    _applyErr = { message: e.message, line: e.line, step: _applyStep };
    throw e;
  }
}

function runApplyBody(c) {
  setStep("前回号の表のひな形の準備");
  c.tableTemplate = makeTableTemplate(c.doc, c.story);
  if (c.front) {
    _applyWhere = "題目などの枠";
    applyToStory(c.doc, c.front.story, -1, c.front.built, c.front.styleNames, c.styleObjs, c, c.report);
  }
  _applyWhere = "本文";
  applyToStory(c.doc, c.story, c.tailStart, c.built, c.styleNames, c.styleObjs, c, c.report);
  _applyWhere = "";
  setStep("あふれた分のページの追加");
  try { flowOverflow(c.doc, c.story, c.report); } catch (eOv) { stepNote(c.report, eOv); }
  setStep("柱の題目の置き換え");
  // 柱などに入っている前回号の題目を新しい題目に置き換える
  if (c.oldTitle && c.newTitle && c.oldTitle !== c.newTitle) {
    try {
      app.findTextPreferences = NothingEnum.NOTHING;
      app.changeTextPreferences = NothingEnum.NOTHING;
      app.findTextPreferences.findWhat = c.oldTitle;
      var found = c.doc.findText(), k, nR = 0;
      for (k = found.length - 1; k >= 0; k--) {
        var ps = found[k].parentStory;
        if (ps.id === c.story.id || (c.front && ps.id === c.front.story.id)) continue;
        found[k].contents = c.newTitle; nR++;
      }
      app.findTextPreferences = NothingEnum.NOTHING;
      if (nR > 0) c.report.push("柱などの題目を " + nR + " か所、新しい題目に置き換えました。");
    } catch (e) {}
  }
  if (c.tableTemplate) { try { c.tableTemplate.frame.remove(); } catch (e2) {} }
  // 文字の飾りに選んだ文字スタイルを、次号のためにファイルに記録する
  try { c.doc.insertLabel(FMT_LABEL, c.fmtSave); } catch (e3) {}
}

function main() {
  if (app.documents.length === 0) { alert("先に前回号の InDesign ファイル(のコピー)を開いてください。"); return; }
  var doc = app.activeDocument;
  var frame = selectedFrame();
  if (frame === null) {
    alert("本文のテキストボックスを選択ツール(黒矢印)で選んでから実行してください。\n(本文が流れているボックスならどのページのものでも構いません)");
    return;
  }
  var story = frame.parentStory;

  showProgress("前回号の紙面を調べています…");
  var bodyParas, front = null;
  try {
    bodyParas = readStoryParas(story, true);
  } catch (e) { hideProgress(); alert("選んだテキストを読めませんでした: " + e.message); return; }
  var tailStart = preserveStart(bodyParas);
  var learnParas = tailStart >= 0 ? bodyParas.slice(0, tailStart) : bodyParas;
  var bodyRoles = classifySequence(learnParas), hasTitle = false, hasHeading = false, k;
  for (k = 0; k < bodyRoles.length; k++) {
    if (bodyRoles[k] === "title") hasTitle = true;
    if (bodyRoles[k] === "h1" || bodyRoles[k] === "h2") hasHeading = true;
  }
  if (!hasHeading && learnParas.length < 15) {
    hideProgress();
    if (!confirm("選んだテキストには見出しが見当たりません。本文のテキストボックスを選んでいますか?\n\nこのまま続けますか?")) return;
  }
  if (!hasTitle) {
    showProgress("題目・要旨のテキストを探しています…");
    var fcands = [];
    try { fcands = findFrontCandidates(doc, story); } catch (eF) {}
    hideProgress();
    if (fcands.length > 0) {
      front = chooseFrontStory(doc, fcands);
      try { app.select(frame); } catch (eS) {}
    }
  }
  var profile = learnProfile(front ? front.paras.concat(learnParas) : learnParas);
  var oldTitle = oldTitleText(front ? front.paras : learnParas, classifySequence(front ? front.paras : learnParas));
  hideProgress();

  var src = File.openDialog("今回の Word 原稿(.docx)を選んでください", "*.docx");
  if (!src) return;
  var docxName = decodeURI(src.name);
  var ms, built;
  // 脚注ではない上付きの注番号 (脚注の欄からコピーされた番号の記号) は、Word での番号を聞く
  ORPHAN_MARK_HOOK = function (context, kind) {
    hideProgress();
    var v = prompt("Word 原稿の「…" + context + "」の後ろに、" + (kind === "endnote" ? "文末脚注" : "脚注") +
                   "ではない上付きの注番号があります\n(脚注の欄から番号だけがコピーされたもので、対応する注の文がありません)。\n\n" +
                   "Word の画面で表示されている番号を入力してください (空のままなら「*」を入れます):", "");
    showProgress("Word 原稿を解析しています…");
    return v === null ? "" : String(v).replace(/^\s+|\s+$/g, "");
  };
  try {
    ms = loadDocx(src, docxName);
    _loadStep = "段落の種類の判定";
    showProgress("段落の種類を判定しています…");
    built = buildItems(ms, profile);
  } catch (e2) {
    hideProgress();
    ORPHAN_MARK_HOOK = null;
    if (ms && ms.folder) removeFolder(ms.folder);
    alert(explainLoadError(e2, docxName));
    return;
  }
  hideProgress();

  var sty = findStylesByName(doc);
  var styleMap = initialStyleMap(profile, sty.names);
  // 表の見出し行・表の中の文字の段落スタイル: 前回号の表で多く使われているもの。なければ名前から
  var tps = learnTableParaStyles(story), tn0;
  styleMap.tableHead = tps.head; styleMap.tableBody = tps.body;
  for (tn0 = 0; tn0 < sty.names.length; tn0++) {
    if (!styleMap.tableHead && /表.*(ゴチ|見出し|ヘッダ)/.test(sty.names[tn0])) styleMap.tableHead = sty.names[tn0];
    if (!styleMap.tableBody && /表.*(明朝|本文)/.test(sty.names[tn0])) styleMap.tableBody = sty.names[tn0];
  }
  var notes = [];
  var sc = selfCheckHeadings();
  if (sc.length > 0) notes.push("※ 自己診断で見出しの判定の問題が見つかりました (この画面を送ってください): " + sc.join(" / "));
  if (profile.learnedFrom === 0) notes.push("※ 前回号の体裁を学習できなかったため、スタイル名から推測しています。");
  if (front) notes.push("※ 題目〜キーワードは、別のテキストボックス(前回号で題目があった所)に入れます。");
  if (tailStart >= 0) notes.push("※ 英文要旨の部分は原稿にないため、前回号のまま残します。");
  ORPHAN_MARK_HOOK = null;
  var orphanReport = [], om;
  for (om = 0; om < (ms.orphanMarks || []).length; om++) {
    orphanReport.push("「…" + ms.orphanMarks[om].context + "」の後ろ: " + ms.orphanMarks[om].number);
  }
  if (orphanReport.length > 0) notes.push("※ 脚注ではない上付きの注番号 " + orphanReport.length + " 個を、上付きの数字で入れます。");
  if (ms.emfTables > 0) notes.push("※ 図 (EMF) として貼られていた表 " + ms.emfTables + " 個を、図の中の文字と位置から表に組み直します。数字・結合・列の分かれ方を原稿と見比べてください。");
  if (ms.boxCount > 0) notes.push("※ Word の文字ボックス " + ms.boxCount + " 個の中身を、ボックスが付いている段落の後ろに「文字ボックス」の種類で入れます。");
  var mathInfo = countMath(built);
  if (mathInfo.total > 0) {
    notes.push("※ Word の数式 " + mathInfo.total + " 個を文字にして入れます (別の行の式 " + mathInfo.display + " 個は「数式 (別行)」)。" +
               (mathInfo.complex > 0 ? "縦の分数や Σ の上下の範囲など、1行では元の形にならない式 " + mathInfo.complex +
                " 個は【要仕上げ】と表示します (Windows では、流し込む前に Word で PDF にして配置するか聞きます。" +
                "PDF にしない式は、紙面に付箋を付けます)。" : ""));
  }
  var punct = punctMismatches(built, profile);
  var charNames = [], cdescs = describeCharStyles(doc), cd;
  for (cd = 0; cd < cdescs.length; cd++) if (cdescs[cd].name && cdescs[cd].name.charAt(0) !== "[") charNames.push(cdescs[cd].name);
  var fcounts = countFmtCombos(built), fkeys = [], fkk;
  for (fkk in fcounts) if (fcounts.hasOwnProperty(fkk)) fkeys.push(fkk);
  // 見落としやすい飾り (小さくした文字・囲み線・中国語のフォント) は、確認画面で数を知らせる
  var watch = kindCounts(fcounts), wparts = [];
  if (watch.small) wparts.push("小さくした文字 " + watch.small + " か所");
  if (watch.border) wparts.push("囲み線 " + watch.border + " か所");
  if (watch.zhHans) wparts.push("簡体字のフォント (SimSun など) " + watch.zhHans + " か所");
  if (watch.zhHant) wparts.push("繁体字のフォント (PMingLiU など) " + watch.zhHant + " か所");
  if (watch.ko) wparts.push("ハングル (韓国語) " + watch.ko + " か所");
  if (watch.gothic) wparts.push("ゴシック体 " + watch.gothic + " か所");
  if (wparts.length > 0) notes.push("※ 見落としやすい文字の飾り: " + wparts.join("、") + "。「文字の飾りに使う文字スタイル」で文字スタイルを選んでください。");
  if (ms.eqStat && (ms.eqStat.ruby > 0 || ms.eqStat.tcy > 0)) {
    notes.push("※ 一太郎などから変換した原稿の書き方 (Word の EQ フィールド) で書かれたルビ " + ms.eqStat.ruby + " か所・縦中横 " +
               ms.eqStat.tcy + " か所を読み取りました" + (ms.eqStat.other > 0 ? " (読み方の分からない命令 " + ms.eqStat.other + " か所は文字だけ入れます)" : "") + "。");
  }
  var nSpk = 0, sq;
  for (sq = 0; sq < built.items.length; sq++) if (built.items[sq].speaker) nSpk++;
  if (nSpk > 0) {
    notes.push("※ 座談会などの話し手の名前 " + nSpk + " か所に、前回号と同じ" +
               (profile.charStyles.speaker ? "文字スタイル「" + profile.charStyles.speaker + "」" : "書体") + "を当てます。");
  }
  var nTables = 0, tq;
  for (tq = 0; tq < built.items.length; tq++) if (built.items[tq].role === "table") nTables++;
  if (nTables > 0) {
    notes.push("※ 表の中の文字には段落スタイル「" + (styleMap.tableBody || "前回号の表のまま") + "」(見出し行は「" +
               (styleMap.tableHead || styleMap.tableBody || "前回号の表のまま") + "」) を当てます。違うときは「種類ごとの段落スタイル」で変えてください。");
  }
  if (ms.pBoxCount > 0) notes.push("※ 罫線で囲んだ段落 " + ms.pBoxCount + " か所を「文字ボックス」の種類で入れます。");
  var fmtInfo = { counts: fcounts, map: guessComboStyleNames(fkeys, cdescs), names: charNames };
  // 前回までに選んだ文字スタイルがファイルに記録されていれば、それを優先する
  var saved = parseSavedMap(doc.extractLabel(FMT_LABEL)), sk2, known = {};
  for (cd = 0; cd < charNames.length; cd++) known[charNames[cd]] = true;
  for (sk2 in saved) {
    if (!saved.hasOwnProperty(sk2) || !fcounts[sk2]) continue;
    if (saved[sk2] === "") fmtInfo.map[sk2] = null;
    else if (known[saved[sk2]]) fmtInfo.map[sk2] = saved[sk2];
  }
  var convs = textConversions(built, profile);
  if (!confirmDialog(built, profile, styleMap, sty.names, { docxName: docxName, notes: notes, punct: punct, conv: convs, fmt: fmtInfo })) {
    if (ms.folder) removeFolder(ms.folder);
    return;
  }
  var pu, punctReport = [];
  // 原稿の空行を残さないときは、空行を除く
  if (built.keepWordBlanks === false) {
    var kb = [], kq;
    for (kq = 0; kq < built.items.length; kq++) if (!built.items[kq].wordBlank) kb.push(built.items[kq]);
    built.items = kb;
  } else if (built.wordBlanks > 0) punctReport.push("原稿の空行 " + built.wordBlanks + " か所を空行として入れました。");
  for (pu = 0; pu < punct.length; pu++) {
    if (!punct[pu].apply) continue;
    unifyPunct(built, punct[pu]);
    punctReport.push("「" + punct[pu].from + "」→「" + punct[pu].to + "」を " + punct[pu].count + " か所置き換えました。");
  }
  for (pu = 0; pu < convs.length; pu++) {
    if (!convs[pu].apply) continue;
    applyTextConversion(built, convs[pu], profile);
    punctReport.push(convs[pu].label.replace(/ \(.*\)$/, "") + ": " + convs[pu].count + " か所を置き換えました。");
  }
  // 数式の中の括弧を元に戻す (置き換えの対象から外すため、ここまで別の文字にしていた)
  _eachBuiltText(built, function (t) { return unprotectMath(t); });

  // 前付けを別ストーリーに分ける
  var frontBuilt = null;
  if (front) {
    var parts = splitFrontItems(built, frontRoleSet(front.paras));
    frontBuilt = parts.front;
    built = parts.body;
  }

  var newTitle = null;
  for (k = 0; k < (frontBuilt ? frontBuilt.items : built.items).length; k++) {
    var itx = (frontBuilt ? frontBuilt.items : built.items)[k];
    if (itx.role === "title") { newTitle = trimWS(itx.text.replace(/[（(][\s　\u2002-\u200A]*[0-9０-９]{1,3}[\s　\u2002-\u200A]*[）)]/g, "")); break; }
  }

  showProgress("図の画像を取り出しています…");
  var images = {};
  try { images = extractImages(doc, ms, built.items, docxName); } catch (e3) {}
  if (ms.folder) removeFolder(ms.folder);
  hideProgress();

  // 縦の分数などがある別行の式は、Word で PDF にして配置する (Windows のみ)
  var mathReport = [];
  try { prepareMathPdfs(doc, src, docxName, built, ms, profile, styleMap, sty, mathReport); }
  catch (eMP) { hideProgress(); mathReport.push("[注意] 数式の PDF を作れませんでした (" + eMP.message + ")。文字の式で入れます。"); }

  var report = punctReport.concat(mathReport);
  if (ms.emfPdf > 0) report.push("Word の図 (EMF) " + ms.emfPdf + " 個は、中に入っていた PDF を取り出して配置しました (Links フォルダの「…_image1.pdf」など)。");
  if (orphanReport.length > 0) {
    report.push("[確認] 脚注ではない上付きの注番号 " + orphanReport.length + " 個を、上付きの数字で入れました (どの注を指すか校正で確認してください):");
    for (om = 0; om < orphanReport.length && om < 5; om++) report.push("　・" + orphanReport[om]);
  }
  _ctx = {
    doc: doc, story: story, tailStart: tailStart, built: built,
    styleNames: resolveStyleNames(built.items, profile, styleMap),
    styleObjs: sty.map, defaultStyle: sty.map[styleMap.body] || null, images: images, report: report,
    oldTitle: oldTitle, newTitle: newTitle,
    charStyles: {
      noteRef: findCharStyle(doc, profile.charStyles.noteRef),
      dash: findCharStyle(doc, profile.charStyles.dash),
      keywordsLabel: findCharStyle(doc, profile.charStyles.keywordsLabel),
      figSourceLabel: findCharStyle(doc, profile.charStyles.figSourceLabel),
      speaker: findCharStyle(doc, profile.charStyles.speaker)
    },
    speakerFont: profile.speakerFont || null,
    fmtStyles: {}, fmtStat: {},
    tableTemplate: null, tableHeadStyle: null, tableBodyStyle: null,
    tableHeadPS: styleMap.tableHead ? sty.map[styleMap.tableHead] || null : null,
    tableBodyPS: styleMap.tableBody ? sty.map[styleMap.tableBody] || null : null,
    front: front ? { story: front.story, built: frontBuilt, styleNames: resolveStyleNames(frontBuilt.items, profile, styleMap) } : null
  };
  var fk;
  for (fk in fmtInfo.map) if (fmtInfo.map.hasOwnProperty(fk) && fmtInfo.map[fk]) _ctx.fmtStyles[fk] = findCharStyle(doc, fmtInfo.map[fk]);
  _ctx.fmtSave = serializeSavedMap(saved, fmtInfo.map, fcounts);
  var tn;
  for (tn = 0; tn < sty.names.length; tn++) {
    if (!_ctx.tableHeadStyle && /表.*(ゴチ|見出し|ヘッダ)/.test(sty.names[tn])) _ctx.tableHeadStyle = sty.map[sty.names[tn]];
    if (!_ctx.tableBodyStyle && /表.*(明朝|本文)/.test(sty.names[tn])) _ctx.tableBodyStyle = sty.map[sty.names[tn]];
  }

  showProgress("流し込んでいます… (しばらくかかります)");
  var oldUIL = app.scriptPreferences.userInteractionLevel, outerErr = null;
  try {
    app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
    app.doScript(runApply, ScriptLanguage.JAVASCRIPT, [], UndoModes.ENTIRE_SCRIPT, "紀要の流し込み");
  } catch (e4) {
    outerErr = e4;
    // 流し込みは最後まで終わっているのに、途中で(スクリプトが対処済みの)エラーがあったことを
    // InDesign が後から知らせてくることがある。その場合は結果を表示して続ける
    if (_applyDone) {
      report.push("[注意] InDesign から次のエラーの知らせがありましたが、流し込みは最後まで行いました: " +
                  e4.message + "。紙面を確認してください。");
    }
  }
  if (!_applyDone) {
    hideProgress();
    app.scriptPreferences.userInteractionLevel = oldUIL;
    var ae = _applyErr || { message: outerErr ? outerErr.message : "(不明)", line: 0, step: _applyStep };
    alert("流し込みの途中でエラーが発生しました:\n" + ae.message + (ae.line ? " (" + ae.line + " 行目)" : "") +
          "\n止まった所: " + (ae.step || "不明") +
          "\n\n「編集 > 取り消し」で元に戻せます。\nこの画面をそのまま送っていただければ、原因を調べます。");
    return;
  }
  app.scriptPreferences.userInteractionLevel = oldUIL;
  hideProgress();

  // 文字の飾りの結果
  var st = _ctx.fmtStat, fq2, fparts = [], fskip = [];
  for (fq2 in st) {
    if (!st.hasOwnProperty(fq2) || fq2 === "failed" || fq2 === "directPos" || fq2 === "directTcy") continue;
    if (fq2.indexOf("skip_") === 0) fskip.push(comboLabel(fq2.substring(5)) + " " + st[fq2] + "か所");
    else fparts.push(comboLabel(fq2) + " " + st[fq2] + "か所");
  }
  if (fparts.length > 0) report.push("文字の飾りを当てました: " + fparts.join(" / "));
  if (fskip.length > 0) report.push("[注意] 文字スタイルを選んでいないため当てなかった飾り: " + fskip.join(" / "));
  if (st.failed) report.push("[注意] 文字の飾り " + st.failed + " か所を当てられませんでした。");
  if (st.directTcy) report.push("縦中横の文字スタイルがない所 " + st.directTcy + " か所は、文字に直接「縦中横」を設定しました。");
  if (st.directPos) report.push("上付き・下付きの文字スタイルがない所 " + st.directPos + " か所は、文字に直接「上付き・下付き」を設定しました。");

  // 空いたページの削除 (確認してから)
  var empties = emptyTrailingPages(story), undoCount = 1;
  if (empties.length > 0 && confirm("本文が前回より短くなったため、空のページが " + empties.length + " ページあります。削除しますか?")) {
    _emptyPages = empties;
    app.doScript(removeEmptyPages, ScriptLanguage.JAVASCRIPT, [], UndoModes.ENTIRE_SCRIPT, "空きページの削除");
    report.push("空のページを " + empties.length + " ページ削除しました。");
    undoCount = 2;
  }

  report.push("");
  report.push("仕上げに確認してください:");
  report.push("・見出し・表・図の位置と体裁");
  report.push("・偶数ページの柱 (号数など) と開始ページ番号");
  report.push("・文字の飾り (イタリック・下線の線種など)");
  report.push("・英文要旨のページ (Word 原稿に含まれていなければ前回号のままです)");
  alert("流し込みが終わりました。\n\n" + report.join("\n") +
        "\n\n元に戻すときは「編集 > 取り消し」を " + undoCount + " 回。");
}

var _emptyPages = null;
function removeEmptyPages() {
  var k;
  for (k = 0; k < _emptyPages.length; k++) { try { _emptyPages[k].remove(); } catch (e) {} }
}

if (typeof app !== "undefined" && app.name && /InDesign/i.test(app.name)) {
  try {
    main();
  } catch (e) {
    hideProgress();
    alert("エラーが発生しました:\n" + e.message + (e.line ? "\n(スクリプトの " + e.line + " 行目)" : ""));
  }
}
