/*
 * Excelからデータ結合.jsx
 *
 * データ結合用に作られたテンプレート（<<郵便番号>> <<住所>> <<名前>> などの
 * フィールドが、郵便番号枠・住所・氏名など別々のテキストフレームに入っているもの）に、
 * Excel（.xlsx）や CSV のデータを InDesign 本来の「データ結合」で流し込みます。
 *
 *   ・Excel のシートを直接読むので、CSV 経由で番地が日付に化ける問題は起きません
 *   ・テンプレートのフィールドと Excel の列を見出しから自動で対応づけ、画面で確認・変更できます
 *   ・全角英数字の半角化、ハイフンの統一、郵便番号の形式をそろえてから結合します
 *   ・都道府県名＋住所1行目＋住所2行目＋住所3行目 を1つの <<住所>> にまとめることもできます
 *   ・結合後、文字があふれた枠だけ、長体 → 文字サイズの順で自動調整します
 *
 * 使い方
 *   1. データ結合のテンプレート（.indd）を開く
 *   2. スクリプトパネルからこのスクリプトをダブルクリック
 *   3. Excel を選び、シートと対応を確認して［差し込みを実行］
 *   → 結合結果は新しいドキュメントとして作られます（テンプレートは残ります）
 *
 * 封筒のように、1つの枠に〒・住所・氏名をまとめて入れるテンプレートは
 * 「封筒宛名流し込み.jsx」を使ってください。
 */

#target indesign

(function () {

    var SCRIPT_NAME = "Excel からデータ結合";
    var LABEL_KEY = "ExcelDataMerge_lastFile";

    // ============================================================
    // 既定値（ダイアログの初期値になります）
    // ============================================================
    var DEFAULTS = {
        toHankaku: true,         // 全角英数字 → 半角
        unifyHyphen: true,       // 住所・郵便番号のハイフン類（－ ― ‐ 数字間の ー）→ 半角 -
        zipFormat: -1,           // 郵便番号 -1:自動 0:ハイフンなし7桁 1:123-4567 2:元のまま
        fitHScale: true,         // あふれた枠に長体をかける
        minHScale: 80,           //   最小 %
        fitShrink: true,         // それでも入らなければ文字サイズを下げる
        minPoint: 6,             //   最小 pt
        encoding: 0,             // CSV/TXT の文字コード 0:自動
        method: 0,               // 差し込み方法 0:スクリプトで差し込む（安定） 1:InDesign のデータ結合
        chunk: 50                // スクリプトで差し込むとき、この件数ごとに保存して開き直す（メモリ対策）
    };

    var ENCODINGS = ["auto", "UTF-8", "Shift_JIS", "UTF-16"];
    var ZIP_FORMATS = ["ハイフンなし 7桁（はがきの〒枠用）", "123-4567（ハイフンあり）", "元のまま（半角にするだけ）"];
    var ZEN_SPACE = String.fromCharCode(0x3000);

    // ============================================================
    // 汎用
    // ============================================================
    function str(v) {
        if (v === null || v === undefined) return "";
        return String(v);
    }

    function trimJ(s) {
        return s.replace(/^[\s\u3000\uFEFF]+/, "").replace(/[\s\u3000]+$/, "");
    }

    function indexOfArr(arr, v) {
        for (var i = 0; i < arr.length; i++) if (arr[i] === v) return i;
        return -1;
    }

    function isBlankRow(row) {
        for (var i = 0; i < row.length; i++) if (trimJ(str(row[i])) !== "") return false;
        return true;
    }

    function setPref(obj, key, val) {
        try { obj[key] = val; } catch (e) { /* 未対応のバージョンでは無視 */ }
    }

    // ============================================================
    // 文字列の整形
    // ============================================================
    function toHankakuAlnum(s) {
        return s.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, function (m) {
            return String.fromCharCode(m.charCodeAt(0) - 0xFEE0);
        });
    }

    // ハイフンに見える文字を半角ハイフンに統一する。
    // 長音符「ー」は数字・英字に挟まれているときだけ変換し、「コーポ」などのカタカナ語は残す。
    function isAlnum(c) {
        return (c >= "0" && c <= "9") || (c >= "A" && c <= "Z") || (c >= "a" && c <= "z");
    }

    function unifyHyphens(s) {
        s = s.replace(/[\uFF0D\u2015\u2010\u2011\u2012\u2013\u2014\u2212\uFE63]/g, "-");
        if (s.indexOf("\u30FC") < 0 && s.indexOf("\uFF70") < 0) return s;
        var out = [], c;
        for (var i = 0; i < s.length; i++) {
            c = s.charAt(i);
            if ((c === "\u30FC" || c === "\uFF70") && i > 0 && i < s.length - 1 &&
                isAlnum(s.charAt(i - 1)) && isAlnum(s.charAt(i + 1))) c = "-";
            out.push(c);
        }
        return out.join("");
    }

    function normalizeText(v, opt, isAddress) {
        var s = str(v).replace(/[\r\n\t]+/g, " ");
        if (opt.toHankaku) s = toHankakuAlnum(s);
        if (opt.unifyHyphen && isAddress) s = unifyHyphens(s);
        s = trimJ(s);
        s = s.replace(/\u3000{2,}/g, "　").replace(/ {2,}/g, " ");
        return s;
    }

    // 郵便番号を NNN-NNNN に整える。7桁にならないものは元の文字列のまま返して警告対象にする
    function formatZip(v) {
        var s = trimJ(toHankakuAlnum(str(v)));
        s = trimJ(s.replace(/^\u3012/, ""));
        if (s === "") return { text: "", ok: true };
        var d = s.replace(/[^0-9]/g, "");
        if (d.length === 7) return { text: d.substr(0, 3) + "-" + d.substr(3), ok: true };
        return { text: s, ok: false };
    }


    // ============================================================
    // .xlsx の直接読み込み
    //   .xlsx は ZIP で圧縮された XML の集まりなので、ZIP を展開して
    //   シートの XML から文字列を取り出す。InDesign の Excel 読み込み機能や
    //   Excel 本体は使わないため、読み込みオプションも一時ドキュメントも出ない。
    // ============================================================
    function u16(s, p) { return (s.charCodeAt(p) & 255) | ((s.charCodeAt(p + 1) & 255) << 8); }
    function u32(s, p) { return u16(s, p) + u16(s, p + 2) * 65536; }

    function zipEntries(bin) {
        var n = bin.length, eocd = -1, stop = Math.max(0, n - 65557), i;
        for (i = n - 22; i >= stop; i--) {
            if (bin.charCodeAt(i) === 0x50 && bin.charCodeAt(i + 1) === 0x4B &&
                bin.charCodeAt(i + 2) === 0x05 && bin.charCodeAt(i + 3) === 0x06) { eocd = i; break; }
        }
        if (eocd < 0) throw new Error("xlsx ファイルとして読み取れませんでした。\nファイルが壊れているか、パスワードで保護されている可能性があります。");
        var count = u16(bin, eocd + 10), p = u32(bin, eocd + 16), out = {};
        for (var e = 0; e < count; e++) {
            if (u32(bin, p) !== 0x02014B50) throw new Error("xlsx ファイルの目次が壊れています。");
            var nlen = u16(bin, p + 28), xlen = u16(bin, p + 30), clen = u16(bin, p + 32);
            var name = bin.substr(p + 46, nlen);
            out[name.toLowerCase()] = { method: u16(bin, p + 10), csize: u32(bin, p + 20), loff: u32(bin, p + 42) };
            p += 46 + nlen + xlen + clen;
        }
        return out;
    }

    function zipReadText(bin, entries, name) {
        var en = entries[name.toLowerCase()];
        if (!en) return null;
        var lo = en.loff;
        if (u32(bin, lo) !== 0x04034B50) throw new Error("xlsx ファイルの中身が壊れています: " + name);
        var start = lo + 30 + u16(bin, lo + 26) + u16(bin, lo + 28), bytes, i;
        if (en.method === 0) {
            bytes = [];
            for (i = 0; i < en.csize; i++) bytes.push(bin.charCodeAt(start + i) & 255);
        } else if (en.method === 8) {
            bytes = inflateRaw(bin, start, start + en.csize);
        } else {
            throw new Error("対応していない圧縮形式です（" + en.method + "）: " + name);
        }
        return utf8Decode(bytes);
    }

    // ---- Deflate 展開（RFC 1951）
    //   InDesign の展開機能が使えないときの予備。符号は表引きで読む（1ビットずつ読むより大幅に速い）
    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    var CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
    var FAST_BITS = 9;

    // fast[下位 FAST_BITS ビット] = 記号 * 16 + 符号長。これより長い符号は count / symbol で1ビットずつ読む
    function huffman(lengths, n) {
        var count = [], symbol = [], offs = [], next = [], fast = [], len, sym, code, rev, c, k, entry;
        for (len = 0; len < 16; len++) count[len] = 0;
        for (sym = 0; sym < n; sym++) count[lengths[sym] || 0]++;
        offs[1] = 0;
        for (len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
        for (sym = 0; sym < n; sym++) if (lengths[sym]) symbol[offs[lengths[sym]]++] = sym;
        code = 0;
        next[1] = 0;
        for (len = 2; len < 16; len++) { code = (code + count[len - 1]) << 1; next[len] = code; }
        for (sym = 0; sym < n; sym++) {
            len = lengths[sym] || 0;
            if (!len) continue;
            code = next[len]++;
            if (len > FAST_BITS) continue;
            rev = 0; c = code;
            for (k = 0; k < len; k++) { rev = (rev << 1) | (c & 1); c >>= 1; }
            entry = sym * 16 + len;
            for (k = rev; k < (1 << FAST_BITS); k += (1 << len)) fast[k] = entry;
        }
        return { count: count, symbol: symbol, fast: fast };
    }

    var FIXED_L = null, FIXED_D = null;
    function fixedTables() {
        if (FIXED_L) return;
        var l = [], d = [], i;
        for (i = 0; i < 144; i++) l[i] = 8;
        for (; i < 256; i++) l[i] = 9;
        for (; i < 280; i++) l[i] = 7;
        for (; i < 288; i++) l[i] = 8;
        for (i = 0; i < 30; i++) d[i] = 5;
        FIXED_L = huffman(l, 288);
        FIXED_D = huffman(d, 30);
    }

    function inflateRaw(src, pos, end) {
        var out = [], bitbuf = 0, bitcnt = 0, FMASK = (1 << FAST_BITS) - 1;
        function fill(n) {
            while (bitcnt < n && pos < end) {
                bitbuf |= (src.charCodeAt(pos++) & 255) << bitcnt;
                bitcnt += 8;
            }
        }
        function bits(n) {
            if (n === 0) return 0;
            fill(n);
            if (bitcnt < n) throw new Error("xlsx の圧縮データが途中で切れています。");
            var v = bitbuf & ((1 << n) - 1);
            bitbuf >>>= n;
            bitcnt -= n;
            return v;
        }
        function decode(h) {
            fill(15);
            var e = h.fast[bitbuf & FMASK];
            if (e !== undefined && (e & 15) <= bitcnt) {
                bitbuf >>>= (e & 15);
                bitcnt -= (e & 15);
                return e >> 4;
            }
            var code = 0, first = 0, index = 0, count;
            for (var len = 1; len < 16; len++) {
                code |= bits(1);
                count = h.count[len];
                if (code - count < first) return h.symbol[index + (code - first)];
                index += count;
                first = (first + count) << 1;
                code <<= 1;
            }
            throw new Error("xlsx の圧縮データが壊れています。");
        }
        var last, type, i, lcode, dcode, sym, L, ds, from;
        do {
            last = bits(1);
            type = bits(2);
            if (type === 0) {
                // 先読みした分のバイトを戻してから、バイト境界にそろえる
                pos -= bitcnt >> 3;
                bitbuf = 0; bitcnt = 0;
                var slen = u16(src, pos);
                pos += 4;
                for (i = 0; i < slen; i++) out.push(src.charCodeAt(pos++) & 255);
                continue;
            }
            if (type === 1) {
                fixedTables();
                lcode = FIXED_L; dcode = FIXED_D;
            } else if (type === 2) {
                var nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
                var lens = [];
                for (i = 0; i < 19; i++) lens[i] = 0;
                for (i = 0; i < ncode; i++) lens[CLORDER[i]] = bits(3);
                var clcode = huffman(lens, 19);
                var all = [], idx = 0;
                while (idx < nlen + ndist) {
                    var c = decode(clcode);
                    if (c < 16) { all[idx++] = c; continue; }
                    var val = 0, rep;
                    if (c === 16) {
                        if (idx === 0) throw new Error("xlsx の圧縮データが壊れています。");
                        val = all[idx - 1];
                        rep = 3 + bits(2);
                    } else if (c === 17) rep = 3 + bits(3);
                    else rep = 11 + bits(7);
                    while (rep-- > 0) all[idx++] = val;
                }
                lcode = huffman(all.slice(0, nlen), nlen);
                dcode = huffman(all.slice(nlen, nlen + ndist), ndist);
            } else {
                throw new Error("xlsx の圧縮データが壊れています。");
            }
            for (;;) {
                sym = decode(lcode);
                if (sym < 256) { out.push(sym); continue; }
                if (sym === 256) break;
                sym -= 257;
                if (sym >= 29) throw new Error("xlsx の圧縮データが壊れています。");
                L = LBASE[sym] + bits(LEXT[sym]);
                ds = decode(dcode);
                if (ds >= 30) throw new Error("xlsx の圧縮データが壊れています。");
                from = out.length - (DBASE[ds] + bits(DEXT[ds]));
                if (from < 0) throw new Error("xlsx の圧縮データが壊れています。");
                for (i = 0; i < L; i++) out.push(out[from + i]);
            }
        } while (!last);
        return out;
    }

    function utf8Decode(b) {
        var parts = [], chunk = [], i = 0, n = b.length, c, cp;
        if (n >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) i = 3;
        while (i < n) {
            c = b[i++];
            if (c < 0x80) cp = c;
            else if (c < 0xE0) cp = ((c & 0x1F) << 6) | (b[i++] & 0x3F);
            else if (c < 0xF0) { cp = (c & 0x0F) << 12; cp |= (b[i++] & 0x3F) << 6; cp |= b[i++] & 0x3F; }
            else { cp = (c & 0x07) << 18; cp |= (b[i++] & 0x3F) << 12; cp |= (b[i++] & 0x3F) << 6; cp |= b[i++] & 0x3F; }
            if (cp > 0xFFFF) { cp -= 0x10000; chunk.push(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF)); }
            else chunk.push(cp);
            if (chunk.length >= 1024) { parts.push(String.fromCharCode.apply(null, chunk)); chunk = []; }
        }
        if (chunk.length) parts.push(String.fromCharCode.apply(null, chunk));
        return parts.join("");
    }

    // ---- XML（シート・共有文字列）の読み取り
    //   InDesign の ExtendScript は正規表現の対応範囲が狭いため、
    //   ここでは正規表現を使わず indexOf と substring だけで読む。
    function charFromCode(cp) {
        if (cp > 0xFFFF) { cp -= 0x10000; return String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF)); }
        return String.fromCharCode(cp);
    }

    function isHex4(h) {
        if (h.length !== 4) return false;
        for (var i = 0; i < 4; i++) if ("0123456789abcdefABCDEF".indexOf(h.charAt(i)) < 0) return false;
        return true;
    }

    // &amp; などの実体参照と、Excel 独自の _x000D_ 形式を元の文字に戻す
    function xmlUnescape(s) {
        if (s.indexOf("&") < 0 && s.indexOf("_x") < 0) return s;
        var out = [], i = 0, n = s.length, ch;
        while (i < n) {
            ch = s.charAt(i);
            if (ch === "&") {
                var semi = s.indexOf(";", i);
                if (semi > i && semi - i <= 10) {
                    var ent = s.substring(i + 1, semi), rep = null;
                    if (ent === "lt") rep = "<";
                    else if (ent === "gt") rep = ">";
                    else if (ent === "amp") rep = "&";
                    else if (ent === "quot") rep = '"';
                    else if (ent === "apos") rep = "'";
                    else if (ent.charAt(0) === "#") {
                        var x = ent.charAt(1) === "x" || ent.charAt(1) === "X";
                        var code = x ? parseInt(ent.substr(2), 16) : parseInt(ent.substr(1), 10);
                        if (!isNaN(code)) rep = charFromCode(code);
                    }
                    if (rep !== null) { out.push(rep); i = semi + 1; continue; }
                }
            } else if (ch === "_" && s.charAt(i + 1) === "x" && s.charAt(i + 6) === "_" && isHex4(s.substr(i + 2, 4))) {
                out.push(String.fromCharCode(parseInt(s.substr(i + 2, 4), 16)));
                i += 7;
                continue;
            }
            out.push(ch);
            i++;
        }
        return out.join("");
    }

    function isNameChar(c) {
        return (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") ||
               c === "_" || c === "-" || c === ".";
    }

    function isTagEnd(c) {
        return c === ">" || c === "/" || c === " " || c === "\t" || c === "\r" || c === "\n";
    }

    // <x:row> のような名前空間の接頭辞を外す（付いていない普通の xlsx はそのまま返す）
    function stripPrefixes(xml) {
        var n = xml.length, pos = 0, lt, k, j, out = [];
        // 先頭の要素に接頭辞がなければ何もしない
        lt = xml.indexOf("<");
        while (lt >= 0 && (xml.charAt(lt + 1) === "?" || xml.charAt(lt + 1) === "!")) lt = xml.indexOf("<", lt + 1);
        if (lt < 0) return xml;
        j = lt + 1;
        while (j < n && isNameChar(xml.charAt(j))) j++;
        if (xml.charAt(j) !== ":") return xml;

        while (pos < n) {
            lt = xml.indexOf("<", pos);
            if (lt < 0) { out.push(xml.substring(pos)); break; }
            out.push(xml.substring(pos, lt + 1));
            k = lt + 1;
            if (xml.charAt(k) === "/") { out.push("/"); k++; }
            j = k;
            while (j < n && isNameChar(xml.charAt(j))) j++;
            pos = (j > k && xml.charAt(j) === ":") ? j + 1 : k;
        }
        return out.join("");
    }

    // tag 要素の開始位置を探す（<t を探して <table に当たらないよう、名前の直後を確認）
    function findTag(xml, tag, from) {
        var open = "<" + tag, i = from;
        while (true) {
            i = xml.indexOf(open, i);
            if (i < 0) return -1;
            if (isTagEnd(xml.charAt(i + open.length))) return i;
            i += open.length;
        }
    }

    // tag 要素を順に fn(属性文字列, 中身) へ渡す。fn が false を返したら止める
    function eachElement(xml, tag, fn) {
        var close = "</" + tag + ">", pos = 0, i, gt, self, attrs, inner, j;
        while (true) {
            i = findTag(xml, tag, pos);
            if (i < 0) return;
            gt = xml.indexOf(">", i);
            if (gt < 0) return;
            self = xml.charAt(gt - 1) === "/";
            attrs = xml.substring(i + tag.length + 1, self ? gt - 1 : gt);
            inner = "";
            pos = gt + 1;
            if (!self) {
                j = xml.indexOf(close, pos);
                if (j < 0) j = xml.length;
                inner = xml.substring(pos, j);
                pos = j + close.length;
            }
            if (fn(attrs, inner) === false) return;
        }
    }

    // 最初の tag 要素の中身（なければ null）
    function elementText(xml, tag) {
        var i = findTag(xml, tag, 0);
        if (i < 0) return null;
        var gt = xml.indexOf(">", i);
        if (gt < 0 || xml.charAt(gt - 1) === "/") return "";
        var j = xml.indexOf("</" + tag + ">", gt + 1);
        return xml.substring(gt + 1, j < 0 ? xml.length : j);
    }

    function removeElements(xml, tag) {
        if (findTag(xml, tag, 0) < 0) return xml;
        var close = "</" + tag + ">", out = [], pos = 0, i, gt, j;
        while (true) {
            i = findTag(xml, tag, pos);
            if (i < 0) { out.push(xml.substring(pos)); break; }
            out.push(xml.substring(pos, i));
            gt = xml.indexOf(">", i);
            if (gt < 0) break;
            if (xml.charAt(gt - 1) === "/") { pos = gt + 1; continue; }
            j = xml.indexOf(close, gt);
            pos = (j < 0) ? xml.length : j + close.length;
        }
        return out.join("");
    }

    // 属性文字列から1つの値だけを取り出す（セルごとに全部を解析するより速い）
    function attrOf(s, name) {
        var i = 0, k, j, q, e, b;
        while ((k = s.indexOf(name, i)) >= 0) {
            b = (k === 0) ? " " : s.charAt(k - 1);
            j = k + name.length;
            while (s.charAt(j) === " ") j++;
            if ((b === " " || b === "\t" || b === "\r" || b === "\n") && s.charAt(j) === "=") {
                j++;
                while (s.charAt(j) === " ") j++;
                q = s.charAt(j);
                if (q !== '"' && q !== "'") return null;
                e = s.indexOf(q, j + 1);
                return (e > j) ? xmlUnescape(s.substring(j + 1, e)) : null;
            }
            i = k + 1;
        }
        return null;
    }

    // 属性文字列 → { 名前: 値 }
    function parseAttrs(s) {
        var o = {}, i = 0, n = s.length, st, name, q, e, WS = " \t\r\n";
        while (i < n) {
            while (i < n && (WS + "/").indexOf(s.charAt(i)) >= 0) i++;
            st = i;
            while (i < n && s.charAt(i) !== "=" && WS.indexOf(s.charAt(i)) < 0) i++;
            name = s.substring(st, i);
            while (i < n && WS.indexOf(s.charAt(i)) >= 0) i++;
            if (s.charAt(i) !== "=") { if (name === "") break; continue; }
            i++;
            while (i < n && WS.indexOf(s.charAt(i)) >= 0) i++;
            q = s.charAt(i);
            if (q !== '"' && q !== "'") break;
            e = s.indexOf(q, i + 1);
            if (e < 0) break;
            o[name] = xmlUnescape(s.substring(i + 1, e));
            i = e + 1;
        }
        return o;
    }

    // <si> や <is> の中の文字列。ふりがな（<rPh>）は除く
    function richText(inner) {
        if (inner.indexOf("<r") < 0) {
            var t1 = elementText(inner, "t");
            return t1 === null ? "" : xmlUnescape(t1);
        }
        var t = [];
        eachElement(removeElements(inner, "rPh"), "t", function (a, txt) { t.push(txt); });
        return xmlUnescape(t.join(""));
    }

    function parseSharedStrings(xml) {
        var list = [];
        if (!xml) return list;
        eachElement(stripPrefixes(xml), "si", function (a, inner) { list.push(richText(inner)); });
        return list;
    }

    // "AB12" → 27（0 始まりの列番号）
    function colIndex(ref) {
        var n = 0, i = (ref.charAt(0) === "$") ? 1 : 0, c;
        for (; i < ref.length; i++) {
            c = ref.charCodeAt(i);
            if (c >= 97 && c <= 122) c -= 32;
            if (c < 65 || c > 90) break;
            n = n * 26 + (c - 64);
        }
        return n - 1;
    }

    // maxRows > 0 なら、その行数ぶんだけ読んで止める（見出しの判定用）。
    // 書式だけの空セル・空行は読み飛ばし、最後の値のある行で切る
    // （罫線や数式が下の方まで入っていても重くならないように）
    function parseSheet(xml, shared, maxRows) {
        var rows = [], nextRow = 0, last = -1;
        if (!xml) return rows;
        eachElement(stripPrefixes(xml), "row", function (rAttrs, body) {
            var rr = attrOf(rAttrs, "r");
            var ri = rr ? parseInt(rr, 10) - 1 : nextRow;
            if (isNaN(ri) || ri < 0) ri = nextRow;
            nextRow = ri + 1;
            if (maxRows && ri >= maxRows) return false;
            if (body === "") return;
            var row = [], nextCol = 0, any = false;
            eachElement(body, "c", function (cAttrs, inner) {
                var ref = attrOf(cAttrs, "r");
                var ci = ref ? colIndex(ref) : nextCol;
                if (ci < 0) ci = nextCol;
                nextCol = ci + 1;
                if (inner === "") return;
                var t = attrOf(cAttrs, "t") || "", val = "";
                if (t === "inlineStr") {
                    var is = elementText(inner, "is");
                    val = (is === null) ? "" : richText(is);
                } else {
                    var v = elementText(inner, "v");
                    var raw = (v === null) ? "" : xmlUnescape(v);
                    if (t === "s") {
                        var k = parseInt(raw, 10);
                        val = (k >= 0 && k < shared.length) ? shared[k] : "";
                    } else if (t === "b") {
                        val = (raw === "1") ? "TRUE" : (raw === "0" ? "FALSE" : raw);
                    } else {
                        val = raw;
                    }
                }
                if (val === "") return;
                while (row.length < ci) row.push("");
                row[ci] = val;
                any = true;
            });
            if (any) { rows[ri] = row; last = ri; }
        });
        rows.length = last + 1;
        for (var i = 0; i <= last; i++) if (!rows[i]) rows[i] = [];
        return rows;
    }

    function listSheets(rd) {
        var sheets = [];
        var wb = rd.read("xl/workbook.xml");
        var rels = rd.read("xl/_rels/workbook.xml.rels");
        if (wb && rels) {
            var targets = {};
            eachElement(stripPrefixes(rels), "Relationship", function (a) {
                var o = parseAttrs(a);
                if (o.Id) targets[o.Id] = o.Target;
            });
            eachElement(stripPrefixes(wb), "sheet", function (a) {
                var o = parseAttrs(a), rid = null, key;
                for (key in o) {
                    if (key.length > 3 && key.substr(key.length - 3) === ":id") { rid = o[key]; break; }
                }
                var target = rid ? targets[rid] : null;
                if (!target) return;
                target = target.split("\\").join("/");
                if (target.substr(0, 2) === "./") target = target.substr(2);
                var path = (target.charAt(0) === "/") ? target.substr(1) : "xl/" + target;
                if (!rd.exists(path)) return;
                sheets.push({ name: o.name || path, path: path, hidden: (o.state || "visible") !== "visible" });
            });
        }
        if (sheets.length === 0 && rd.exists("xl/worksheets/sheet1.xml")) {
            sheets.push({ name: "Sheet1", path: "xl/worksheets/sheet1.xml", hidden: false });
        }
        return sheets;
    }

    function readBinaryFile(file) {
        file.encoding = "BINARY";
        if (!file.open("r")) {
            throw new Error("ファイルを開けませんでした。" +
                (excelSeemsOpen(file) ? "\nExcel で開いたままのようです。Excel を閉じてから再度お試しください。" : ""));
        }
        var bin = file.read();
        file.close();
        return bin;
    }

    function removeFolder(dir) {
        try {
            var items = dir.getFiles();
            for (var i = 0; i < items.length; i++) {
                if (items[i] instanceof Folder) removeFolder(items[i]);
                else items[i].remove();
            }
            dir.remove();
        } catch (e) {}
    }

    // xlsx（中身は ZIP）を開く → { read(パス), exists(パス), close() }
    //   まず InDesign 自身の展開機能（app.unpackageUCF）で一時フォルダーに展開して読む（速い）。
    //   使えなかったときだけ、スクリプト内の展開処理で読む。
    function openXlsx(file) {
        var dir = null;
        try {
            dir = new Folder(Folder.temp.fsName + "/xlsx_" + new Date().getTime() + "_" + Math.floor(Math.random() * 100000));
            if (dir.create()) {
                app.unpackageUCF(file, dir);
                if (new File(dir.fsName + "/xl/workbook.xml").exists) {
                    var root = dir.fsName + "/";
                    return {
                        fromApp: true,
                        exists: function (name) { return new File(root + name).exists; },
                        read: function (name) {
                            var f = new File(root + name);
                            if (!f.exists) return null;
                            f.encoding = "UTF-8";
                            if (!f.open("r")) return null;
                            var t = f.read();
                            f.close();
                            if (t.charCodeAt(0) === 0xFEFF) t = t.substr(1);
                            return t;
                        },
                        close: function () { removeFolder(dir); }
                    };
                }
            }
        } catch (e) {}
        if (dir) removeFolder(dir);

        var bin = readBinaryFile(file);
        if (bin.length < 22 || bin.substr(0, 2) !== "PK") {
            throw new Error("xlsx ファイルとして読み取れませんでした。\n" +
                "パスワードで保護されたブックは読めません。保護を解除して保存し直してください。");
        }
        var entries = zipEntries(bin);
        return {
            fromApp: false,
            exists: function (name) { return !!entries[name.toLowerCase()]; },
            read: function (name) { return zipReadText(bin, entries, name); },
            close: function () {}
        };
    }

    // Excel が開いているときに作るロックファイル（~$ファイル名）があるか
    function excelSeemsOpen(file) {
        var dir = file.parent.fsName + "/", n = file.name;
        try {
            if (new File(dir + "~$" + n).exists) return true;
            if (n.length > 2 && new File(dir + "~$" + n.substr(2)).exists) return true;
        } catch (e) {}
        return false;
    }

    function detectEncoding(file) {
        file.encoding = "BINARY";
        file.open("r");
        var h = file.read(3);
        file.close();
        var b0 = h.charCodeAt(0), b1 = h.charCodeAt(1), b2 = h.charCodeAt(2);
        if ((b0 === 0xFF && b1 === 0xFE) || (b0 === 0xFE && b1 === 0xFF)) return "UTF-16";
        if (b0 === 0xEF && b1 === 0xBB && b2 === 0xBF) return "UTF-8";
        // BOM なし：UTF-8 として読んで文字化け記号（U+FFFD）が出なければ UTF-8
        file.encoding = "UTF-8";
        file.open("r");
        var t = file.read();
        file.close();
        return (t.indexOf("�") < 0) ? "UTF-8" : "Shift_JIS";
    }

    function readDelimited(file, enc) {
        if (enc === "auto") enc = detectEncoding(file);
        file.encoding = enc;
        file.open("r");
        var txt = file.read();
        file.close();
        if (txt.charCodeAt(0) === 0xFEFF) txt = txt.substr(1);
        var first = txt.split(/\r\n|\r|\n/)[0] || "";
        var tabs = first.split("\t").length, commas = first.split(",").length;
        return parseDelimited(txt, tabs >= commas ? "\t" : ",");
    }

    function parseDelimited(txt, d) {
        var rows = [], row = [], cur = "", inQ = false, i = 0, n = txt.length, ch;
        while (i < n) {
            ch = txt.charAt(i);
            if (inQ) {
                if (ch === '"') {
                    if (txt.charAt(i + 1) === '"') { cur += '"'; i += 2; continue; }
                    inQ = false; i++; continue;
                }
                cur += ch; i++; continue;
            }
            if (ch === '"' && cur === "") { inQ = true; i++; continue; }
            if (ch === d) { row.push(cur); cur = ""; i++; continue; }
            if (ch === "\r" || ch === "\n") {
                if (ch === "\r" && txt.charAt(i + 1) === "\n") i++;
                row.push(cur); rows.push(row); row = []; cur = ""; i++; continue;
            }
            cur += ch; i++;
        }
        if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
        return rows;
    }


    // 見出しの正規化（半角化・空白除去）
    function normHeader(h) {
        return toHankakuAlnum(trimJ(str(h))).replace(/[\s\u3000]/g, "");
    }

    // エラーがスクリプトの何行目で起きたか（問い合わせ用）
    function errorWhere(e) {
        var w = [];
        if (e && e.stage) w.push("処理: " + e.stage);
        if (e && e.line) w.push("スクリプト " + e.line + " 行目");
        return w.length ? "\n\n（" + w.join(" / ") + "）" : "";
    }

    // ============================================================
    // ブックの読み込み
    //   最初は各シートの先頭20行だけを読み（見出しの判定とシートの自動選択用）、
    //   シート全体は選ばれたときに読む。
    // ============================================================
    function readBook(file, opt, say) {
        var ext = (file.name.match(/\.([^.]+)$/) || ["", ""])[1].toLowerCase();
        if (ext === "xls") throw new Error("古い形式の .xls は読めません。\nExcel で［名前を付けて保存］→「Excel ブック (*.xlsx)」で保存し直してください。");
        if (ext === "csv" || ext === "txt" || ext === "tsv") {
            var rows = readDelimited(file, ENCODINGS[opt.encoding]);
            return [{ name: file.name, rows: rows, head: rows.slice(0, 20) }];
        }
        if (ext !== "xlsx" && ext !== "xlsm") throw new Error("対応していないファイル形式です: ." + ext + "\n（.xlsx / .csv / .txt を選んでください）");

        var stage = "ファイルの展開", rd = null;
        try {
            say("Excel ファイルを開いています…");
            rd = openXlsx(file);
            stage = "シート一覧";
            var sheets = listSheets(rd), visible = [], i;
            for (i = 0; i < sheets.length; i++) if (!sheets[i].hidden) visible.push(sheets[i]);
            if (visible.length === 0) visible = sheets;
            if (visible.length === 0) throw new Error("ブックにシートが見つかりません。");
            stage = "共有文字列";
            say("文字列を読み込んでいます…");
            var shared = parseSharedStrings(rd.read("xl/sharedStrings.xml"));
            var out = [];
            for (i = 0; i < visible.length; i++) {
                stage = "シート「" + visible[i].name + "」";
                say("シート「" + visible[i].name + "」を読み込んでいます…");
                var xml = rd.read(visible[i].path);
                out.push({ name: visible[i].name, xml: xml, shared: shared, rows: null, head: parseSheet(xml, shared, 20) });
            }
            return out;
        } catch (e) {
            if (!e.stage) { try { e.stage = stage; } catch (e2) {} }
            throw e;
        } finally {
            if (rd) rd.close();
        }
    }

    // シート全体の行（初回だけ読む）
    function sheetRows(sheet) {
        if (!sheet.rows) {
            sheet.rows = parseSheet(sheet.xml, sheet.shared, 0);
            sheet.xml = null;
        }
        return sheet.rows;
    }

    // ============================================================
    // テンプレートのフィールド
    // ============================================================
    // 文字列中の <<名前>> を順に取り出す
    // 山かっこの表記ゆれ（« » ≪ ≫ ＜＜ ＞＞）を << >> にそろえる
    function normalizeBrackets(s) {
        var F = String.fromCharCode;
        return s.split(F(0xAB)).join("<<").split(F(0xBB)).join(">>")
                .split(F(0x226A)).join("<<").split(F(0x226B)).join(">>")
                .split(F(0xFF1C) + F(0xFF1C)).join("<<").split(F(0xFF1E) + F(0xFF1E)).join(">>");
    }

    function scanPlaceholders(s) {
        var out = [], p = 0, a, b, name;
        s = normalizeBrackets(s);
        while ((a = s.indexOf("<<", p)) >= 0) {
            b = s.indexOf(">>", a + 2);
            if (b < 0) break;
            name = s.substring(a + 2, b);
            while (name.charAt(0) === "<") name = name.substr(1);           // <<<住所>>> のような打ち間違い
            p = b + 2;
            while (s.charAt(p) === ">") p++;
            if (name !== "" && name.length <= 64 && name.indexOf("<") < 0 && name.indexOf("\r") < 0 && name.indexOf("\n") < 0) out.push(name);
        }
        return out;
    }

    // { names: [フィールド名...], alone: { "k"+名前: そのフィールドだけの枠がある } }
    // プレースホルダーの集まり → [{ name, ph }]（1つずつ読むので、壊れたものがあっても他は読める）
    function placeholderNames(coll, diag) {
        var out = [], n = 0, i, ph, name, a, len, f;
        try { n = coll.length; } catch (e) { return out; }
        for (i = 0; i < n; i++) {
            name = "";
            try { ph = coll[i]; } catch (e) { continue; }
            if (diag) diag.ph++;
            try { name = str(ph.field.fieldName); } catch (e) {}
            if (name === "") {
                // フィールドを直接読めないときは、本文の <<〜>> の文字から読む
                try {
                    a = ph.storyOffset.index; len = ph.length;
                    f = scanPlaceholders(str(ph.parent.characters.itemByRange(a, a + len - 1).contents));
                    if (f.length) name = f[0];
                } catch (e) {}
            }
            if (name === "") continue;
            if (diag) diag.phRead++;
            out.push({ name: name, ph: ph });
        }
        return out;
    }

    // 今のデータソースのフィールド名
    function sourceFieldNames(doc) {
        var out = [], f, n = 0, i;
        try { f = doc.dataMergeProperties.dataMergeFields; n = f.length; } catch (e) { return out; }
        for (i = 0; i < n; i++) { try { out.push(str(f[i].fieldName)); } catch (e) {} }
        return out;
    }

    // フィールド名を、見えない文字も分かる形で表示する（エラーの説明用）
    function showName(n) {
        var out = "", c, i;
        for (i = 0; i < n.length; i++) {
            c = n.charCodeAt(i);
            if (c === 0x20) out += "［半角空白］";
            else if (c === 0x3000) out += "［全角空白］";
            else if (c === 0xFEFF) out += "［BOM］";
            else if (c < 0x20 || c === 0xA0 || (c >= 0x200B && c <= 0x200F)) out += "［U+" + ("000" + c.toString(16).toUpperCase()).slice(-4) + "］";
            else out += n.charAt(i);
        }
        return "<<" + out + ">>";
    }

    // このテンプレートで使ったことのあるフィールド名（テンプレートのラベルに保存）
    var HISTORY_KEY = "ExcelDataMerge_fields";
    function fieldHistory(doc) {
        var t = "";
        try { t = str(doc.extractLabel(HISTORY_KEY)); } catch (e) {}
        var out = [], a = t.split("\n");
        for (var i = 0; i < a.length; i++) if (a[i] !== "" && indexOfArr(out, a[i]) < 0) out.push(a[i]);
        return out;
    }
    function saveFieldHistory(doc, lists) {
        var all = fieldHistory(doc), i, j;
        for (i = 0; i < lists.length; i++) for (j = 0; j < lists[i].length; j++) {
            if (lists[i][j] !== "" && indexOfArr(all, lists[i][j]) < 0) all.push(lists[i][j]);
        }
        try { doc.insertLabel(HISTORY_KEY, all.join("\n")); } catch (e) {}
    }

    // マスターページにある <<〜>> の文字（エラーの説明用）
    function masterPlaceholderTexts(doc) {
        var out = [];
        try {
            var ms = doc.masterSpreads.everyItem().getElements();
            for (var i = 0; i < ms.length; i++) {
                var items = ms[i].allPageItems;
                for (var k = 0; k < items.length; k++) {
                    try {
                        if (items[k].constructor.name !== "TextFrame") continue;
                        var f = scanPlaceholders(str(items[k].parentStory.contents));
                        for (var m = 0; m < f.length; m++) out.push(ms[i].name + " に <<" + f[m] + ">>");
                    } catch (e) {}
                }
            }
        } catch (e) {}
        return out;
    }

    // { names: 画面で対応づけるフィールド, used: テンプレートで実際に使われているフィールド,
    //   extra: 今のデータソースにあるが使われていないフィールド（空欄の列として出す）, alone: 〒だけの枠 }
    function templateFields(doc) {
        var names = [], keyIdx = {}, fromText = [], alone = {}, used = [], usedSeen = {}, extra = [], i, k, c;
        var diag = { text: 0, ph: 0, phRead: 0, src: 0 };
        // auth: プレースホルダー・データソースの正式な名前。本文の文字（手入力の <<住所１>> など）は
        //       空白・全角半角の違いを無視して正式な名前に寄せる
        function add(n, auth) {
            n = str(n);
            if (n === "") return;
            var key = "k" + normHeader(n);
            if (keyIdx.hasOwnProperty(key)) {
                var j = keyIdx[key];
                if (names[j] === n || !auth) return;
                if (fromText[j]) { names[j] = n; fromText[j] = false; return; }
            } else {
                keyIdx[key] = names.length;
            }
            fromText.push(!auth);
            names.push(n);
        }
        function use(n) {
            if (n === "" || usedSeen["k" + n]) return;
            usedSeen["k" + n] = true;
            used.push(n);
        }
        // 文中に置かれた順に並べたいので、まずストーリーの文字から探す
        var stories = [];
        try { stories = doc.stories.everyItem().getElements(); } catch (e) {}
        for (i = 0; i < stories.length; i++) {
            var txt = "";
            try { txt = str(stories[i].contents); } catch (e) { continue; }
            var found = scanPlaceholders(txt);
            for (k = 0; k < found.length; k++) add(found[k], false);
            diag.text += found.length;
            if (found.length === 1 && trimJ(normalizeBrackets(txt)) === "<<" + found[0] + ">>") alone["k" + normHeader(found[0])] = true;
        }
        // 表のセルの中の文字は、ストーリーの文字には含まれないので、ドキュメント全体を検索して拾う
        var allHits = findGrepIn(doc);
        resetFind();
        for (i = 0; i < allHits.length; i++) {
            var hn = "";
            try { hn = scanPlaceholders(str(allHits[i].contents))[0] || ""; } catch (e) {}
            if (hn === "") continue;
            if (!keyIdx.hasOwnProperty("k" + normHeader(hn))) diag.text++;
            add(hn, false);
        }
        // データ結合のプレースホルダーとして登録されているもの（表の中・画像・QR コードも含む）
        var colls = [];
        try { colls.push(doc.dataMergeTextPlaceholders); } catch (e) {}
        try { colls.push(doc.dataMergeImagePlaceholders); } catch (e) {}
        try { colls.push(doc.dataMergeQrcodePlaceholders); } catch (e) {}
        for (c = 0; c < colls.length; c++) {
            var list = placeholderNames(colls[c], diag);
            for (i = 0; i < list.length; i++) {
                add(list[i].name, true);
                use(list[i].name);
                if (c !== 0) continue;
                try {
                    var st = list[i].ph.parent, len = list[i].ph.length;
                    if (st && len && st.characters.length <= len + 1) alone["k" + normHeader(list[i].name)] = true;
                } catch (e) {}
            }
        }
        // テンプレートに設定されているデータソースの項目（データ結合パネルに並ぶもの）も対応づけの対象にする
        var src = sourceFieldNames(doc);
        diag.src = src.length;
        for (i = 0; i < src.length; i++) add(src[i], true);
        return { names: names, used: used, extra: extra, src: src, alone: alone, diag: diag };
    }

    // ============================================================
    // 見出しの意味（役割）を読み取る
    // ============================================================
    // 保証人・保護者側の列か（"g"）、本人側か（""）
    function headerSide(h) {
        return /\u4FDD\u8A3C\u4EBA|\u4FDD\u8B77\u8005|\u7236\u6BCD/.test(h) ? "g" : "";
    }

    function headerRole(h) {
        if (h === "") return "";
        if (/\u7D50\u5408|\u9023\u7D50/.test(h)) return "combined";
        if (/\u30AB\u30CA|\u304B\u306A|\u30D5\u30EA\u30AC\u30CA|\u3075\u308A\u304C\u306A|\uFF8C\uFF98\uFF76\uFF9E\uFF85|\uFF76\uFF85/.test(h)) return "kana";
        if (/\u90F5\u4FBF|\u3012|ZIP|[Zz]ip/.test(h)) return "zip";
        if (/\u90FD\u9053\u5E9C\u770C/.test(h)) return "pref";
        var m = h.match(/(\u4F4F\u6240|\u6240\u5728\u5730)[^0-9]*([0-9])/);
        if (m) return "addr" + m[2];
        if (/\u4F4F\u6240|\u6240\u5728\u5730/.test(h)) return "addr";
        if (/\u656C\u79F0/.test(h)) return "honor";
        if (/\u6C0F\u540D|\u540D\u524D|\u672C\u4EBA|\u5B9B\u540D|\u5B66\u751F\u540D|[Nn]ame|NAME/.test(h)) return "name";
        return "";
    }

    function isAddrPart(r) {
        return r === "pref" || r === "addr" || (r.length === 5 && r.substr(0, 4) === "addr");
    }

    function isAddressRole(r) {
        return isAddrPart(r) || r === "combined";
    }

    // フィールド名と見出しの近さ（正規化済みの文字列どうし）
    function matchScore(f, h) {
        if (f === "" || h === "") return 0;
        if (f === h) return 100;
        var sideAdj = (headerSide(f) === headerSide(h)) ? 20 : -40;
        var fr = headerRole(f), s = 0;
        if (fr !== "" && fr === headerRole(h)) s = 50 + sideAdj;
        if (f.length >= 2 && h.length >= 2 && (f.indexOf(h) >= 0 || h.indexOf(f) >= 0)) s = Math.max(s, 30 + sideAdj);
        return s > 0 ? s : 0;
    }

    function roleOrder(r) {
        if (r === "pref") return 0;
        if (r === "addr") return 1;
        return 1 + parseInt(r.substr(4), 10);
    }

    // 住所を組み立てる部品（都道府県・住所1〜）を見出しから探す
    function compositeParts(header, side) {
        var same = [], any = [], seen = {}, seenAny = {}, j, h, r, o, hasAddr = false;
        for (j = 0; j < header.length; j++) {
            h = normHeader(header[j]);
            r = headerRole(h);
            if (!isAddrPart(r)) continue;
            o = { col: j, role: r, order: roleOrder(r) };
            if (!seenAny[r]) { seenAny[r] = true; any.push(o); }
            if (headerSide(h) === side && !seen[r]) { seen[r] = true; same.push(o); }
        }
        var list = same.length ? same : any;
        for (j = 0; j < list.length; j++) if (list[j].role !== "pref") hasAddr = true;
        if (!hasAddr) return [];
        list.sort(function (a, b) { return a.order - b.order; });
        // 番号のいちばん大きい住所（建物名の行）は全角スペースを空けて後ろに付ける
        var maxN = 0;
        for (j = 0; j < list.length; j++) if (list[j].order - 1 > maxN) maxN = list[j].order - 1;
        for (j = 0; j < list.length; j++) list[j].tail = (maxN >= 2 && list[j].order - 1 === maxN);
        return list;
    }

    function partsLabel(header, parts) {
        var s = "";
        for (var i = 0; i < parts.length; i++) {
            var n = trimJ(str(header[parts[i].col]));
            if (i === 0) s = n;
            else s += parts[i].tail ? "＋空白＋" + n : "＋" + n;
        }
        return s;
    }

    function composeAddress(cells, parts, opt) {
        var pref = "", main = "", tail = [], i, v;
        for (i = 0; i < parts.length; i++) {
            v = normalizeText(cells[parts[i].col], opt, true);
            if (v === "") continue;
            if (parts[i].role === "pref") pref = v;
            else if (parts[i].tail) tail.push(v);
            else main += v;
        }
        // 住所1行目が都道府県名から始まっていれば、都道府県名を重ねない
        if (pref !== "" && main.indexOf(pref) !== 0) main = pref + main;
        if (tail.length) main = (main === "") ? tail.join(ZEN_SPACE) : main + ZEN_SPACE + tail.join(ZEN_SPACE);
        return main;
    }

    // 1つのフィールドに合う列を推測する → { type: "col"|"comp"|"blank", col, parts, score }
    function guessField(field, header) {
        var f = normHeader(field), best = -1, bs = 0, j, sc;
        for (j = 0; j < header.length; j++) {
            sc = matchScore(f, normHeader(header[j]));
            if (sc > bs) { bs = sc; best = j; }
        }
        if (headerRole(f) === "addr" && !(bs >= 50 && headerRole(normHeader(header[best])) === "addr")) {
            // <<住所>> 1つに対して、Excel 側に住所をつないだ「結合」列があればそれを使う
            var side = headerSide(f), comb = -1, anyComb = -1;
            for (j = 0; j < header.length; j++) {
                var hn = normHeader(header[j]);
                if (headerRole(hn) !== "combined") continue;
                if (anyComb < 0) anyComb = j;
                if (headerSide(hn) === side && comb < 0) comb = j;
            }
            if (comb < 0) comb = anyComb;
            if (comb >= 0) return { type: "col", col: comb, score: 60 };
            // なければ 都道府県／住所1／住所2… から組み立てる
            var parts = compositeParts(header, side);
            if (parts.length) return { type: "comp", parts: parts, score: 60 };
        }
        if (best >= 0) return { type: "col", col: best, score: bs };
        return { type: "blank", score: 0 };
    }

    function guessHeaderRow(rows, fields) {
        var best = -1, bs = -1, lim = Math.min(rows.length, 20), r, k, sc;
        for (r = 0; r < lim; r++) {
            if (!rows[r] || isBlankRow(rows[r])) continue;
            sc = 0;
            for (k = 0; k < fields.length; k++) sc += guessField(fields[k], rows[r]).score;
            if (sc > bs) { bs = sc; best = r; }
        }
        return { row: best < 0 ? 0 : best, score: bs < 0 ? 0 : bs };
    }

    function colName(j) {
        var s = "", n = j + 1, m;
        while (n > 0) {
            m = (n - 1) % 26;
            s = String.fromCharCode(65 + m) + s;
            n = Math.floor((n - 1) / 26);
        }
        return s;
    }

    function mapLabel(m, header) {
        if (m.type === "col") return colName(m.col) + "列「" + trimJ(str(header[m.col])) + "」";
        if (m.type === "comp") return "【住所を組み立て】" + partsLabel(header, m.parts);
        return "（空欄）";
    }

    // ============================================================
    // 値の整形
    // ============================================================
    // fmt 0:ハイフンなし7桁 1:123-4567 2:元のまま
    function zipText(v, fmt) {
        var s = trimJ(toHankakuAlnum(str(v)).replace(/[\r\n\t]+/g, ""));
        var body = trimJ(s.replace(/^\u3012/, ""));
        if (body === "") return { text: "", ok: true, padded: false };
        var d = body.replace(/[^0-9]/g, ""), padded = false;
        // 数値として入力されたセルは先頭の 0 が落ちる（北海道 060-0001 → 600001）
        if (/^[0-9]{6}$/.test(body)) { d = "0" + d; padded = true; }
        if (d.length !== 7) return { text: unifyHyphens(s), ok: false, padded: false };
        if (fmt === 0) return { text: d, ok: true, padded: padded };
        if (fmt === 1) return { text: d.substr(0, 3) + "-" + d.substr(3), ok: true, padded: padded };
        return { text: padded ? d : unifyHyphens(s), ok: true, padded: padded };
    }

    function fieldInfo(fields, maps, header) {
        var info = [], k, fn, fr, hr;
        for (k = 0; k < fields.length; k++) {
            fn = normHeader(fields[k]);
            fr = headerRole(fn);
            hr = (maps[k].type === "col") ? headerRole(normHeader(header[maps[k].col])) : "";
            info.push({
                role: (maps[k].type === "comp") ? "addr" : (fr || hr),
                side: headerSide(fn),
                zip: maps[k].type === "col" && (fr === "zip" || hr === "zip"),
                addr: maps[k].type === "comp" || isAddressRole(fr) || isAddressRole(hr)
            });
        }
        return info;
    }

    // 件数だけを数える（画面の表示用。整形はしないので速い）
    function countRecords(rows, hIdx, maps) {
        var cols = [], n = 0, r, k, c;
        for (k = 0; k < maps.length; k++) {
            if (maps[k].type === "col") cols.push(maps[k].col);
            else if (maps[k].type === "comp") for (c = 0; c < maps[k].parts.length; c++) cols.push(maps[k].parts[c].col);
        }
        for (r = hIdx + 1; r < rows.length; r++) {
            if (!rows[r]) continue;
            for (k = 0; k < cols.length; k++) {
                if (trimJ(str(rows[r][cols[k]])) !== "") { n++; break; }
            }
        }
        return n;
    }

    // → { recs: [{ rowNo, values[] }], warns: ["12 行目: …"] }
    //   limit > 0 なら、その件数で止める（プレビュー用）
    function buildRecords(rows, hIdx, fields, maps, opt, header, limit) {
        var info = fieldInfo(fields, maps, header);
        var recs = [], warns = [], r, k, m, v, z, cells, vals, any, rw;

        // テンプレート側で 都道府県 と 住所1 が別フィールドのとき、重なりを外す組
        var pairs = [];
        for (k = 0; k < fields.length; k++) {
            if (info[k].role !== "pref") continue;
            for (m = 0; m < fields.length; m++) {
                if ((info[m].role === "addr1" || info[m].role === "addr") && info[m].side === info[k].side && maps[m].type === "col") {
                    pairs.push([k, m]);
                    break;
                }
            }
        }

        for (r = hIdx + 1; r < rows.length; r++) {
            if (limit && recs.length >= limit) break;
            cells = rows[r] || [];
            if (isBlankRow(cells)) continue;
            vals = []; any = false; rw = [];
            for (k = 0; k < fields.length; k++) {
                m = maps[k]; v = "";
                if (m.type === "col") {
                    if (info[k].zip) {
                        z = zipText(cells[m.col], opt.zipFormat);
                        v = z.text;
                        if (!z.ok) rw.push("郵便番号「" + v + "」が7桁ではありません");
                        else if (z.padded) rw.push("郵便番号の先頭に 0 を補いました（" + v + "）");
                    } else {
                        v = normalizeText(cells[m.col], opt, info[k].addr);
                    }
                } else if (m.type === "comp") {
                    v = composeAddress(cells, m.parts, opt);
                }
                if (v.indexOf('"') >= 0) {
                    v = v.split('"').join("＂");
                    rw.push("「" + fields[k] + "」の半角 \" を全角にしました");
                }
                vals.push(v);
                if (v !== "") any = true;
            }
            if (!any) continue;     // 対応づけた列がすべて空の行は飛ばす

            for (k = 0; k < pairs.length; k++) {
                var p = vals[pairs[k][0]], a = vals[pairs[k][1]];
                if (p !== "" && a.indexOf(p) === 0) {
                    vals[pairs[k][0]] = "";
                    rw.push("住所が都道府県名から始まっているため、<<" + fields[pairs[k][0]] + ">> を空にしました");
                }
            }
            for (k = 0; k < fields.length; k++) {
                if (vals[k] !== "" || maps[k].type === "blank") continue;     // 「空欄にする」を選んだものは対象外
                if (info[k].role === "name") rw.push("<<" + fields[k] + ">> が空です");
                else if (info[k].role === "addr" || info[k].role === "addr1" || info[k].zip) rw.push("<<" + fields[k] + ">> が空です");
            }
            recs.push({ rowNo: r + 1, values: vals });
            for (k = 0; k < rw.length; k++) warns.push((r + 1) + " 行目: " + rw[k]);
        }
        return { recs: recs, warns: warns };
    }

    // 郵便番号だけが入った枠（はがきの〒枠）があればハイフンなしを既定にする
    function autoZipFormat(tmpl) {
        for (var i = 0; i < tmpl.names.length; i++) {
            if (headerRole(normHeader(tmpl.names[i])) === "zip" && tmpl.alone["k" + normHeader(tmpl.names[i])]) return 0;
        }
        return 1;
    }

    // ============================================================
    // データ結合用ファイル（UTF-16 タブ区切り）
    // ============================================================
    function encodeUTF16LE(s) {
        var out = [], chunk = [], i, c;
        for (i = 0; i < s.length; i++) {
            c = s.charCodeAt(i);
            chunk.push(String.fromCharCode(c & 255, (c >> 8) & 255));
            if (chunk.length >= 4096) { out.push(chunk.join("")); chunk = []; }
        }
        out.push(chunk.join(""));
        return out.join("");
    }

    // fields の値は recs から、extra の列は空欄で書く
    function mergeFileText(fields, recs, extra) {
        var cols = fields.concat(extra || []), order = [], BOM = String.fromCharCode(0xFEFF), i, j, r;
        for (i = 0; i < cols.length; i++) order.push(i);
        // 先頭の列名が BOM で始まっていると、読み込むときにファイルの BOM と一緒に捨てられて
        // 名前が変わってしまうので、BOM で始まらない列を先頭にする
        if (cols.length && cols[0].charAt(0) === BOM) {
            for (j = 1; j < cols.length; j++) {
                if (cols[j].charAt(0) !== BOM) { order[0] = j; order[j] = 0; break; }
            }
        }
        var pad = [];
        for (i = fields.length; i < cols.length; i++) pad.push("");
        function line(vals) {
            var out = [];
            for (var k = 0; k < order.length; k++) out.push(vals[order[k]]);
            return out.join("\t");
        }
        var lines = [line(cols)];
        for (r = 0; r < recs.length; r++) lines.push(line(recs[r].values.concat(pad)));
        return lines.join("\r\n") + "\r\n";
    }

    function writeMergeFile(file, fields, recs, extra) {
        file.encoding = "BINARY";
        file.lineFeed = "Unix";     // 自前で CR LF を書くので変換させない
        if (!file.open("w")) throw new Error("書き込めませんでした: " + file.fsName);
        file.write(String.fromCharCode(0xFF, 0xFE) + encodeUTF16LE(mergeFileText(fields, recs, extra)));
        file.close();
    }

    // File.name は日本語が %E9%80… の形になることがあるので元に戻す
    function fileName(f) {
        try { return decodeURI(f.name); } catch (e) { return f.name; }
    }

    function safeFileName(s) {
        return str(s).replace(/[\\\/:*?"<>|]/g, "_");
    }

    // ============================================================
    // 手入力の <<〜>> の置き換え
    //   キーボードで打った <<住所1>>（全角の ＜＜住所１＞＞ なども）はただの文字なので、
    //   InDesign のデータ結合では置き換わらない。結合後のドキュメントで、ページごとに
    //   そのページのデータの値に置き換える（テンプレートは変更しない）。
    // ============================================================
    var GREP_TYPED = "(?:<{2,}|＜{2,}|≪|«)([^<>＜＞≪≫«»\\r\\n]+)(?:>{2,}|＞{2,}|≫|»)";

    function findGrepIn(target) {
        var hits = [];
        try {
            app.findGrepPreferences = NothingEnum.NOTHING;
            app.findGrepPreferences.findWhat = GREP_TYPED;
            hits = target.findGrep();
        } catch (e) {}
        return hits;
    }

    function resetFind() {
        try { app.findGrepPreferences = NothingEnum.NOTHING; } catch (e) {}
    }

    // テンプレートに、手入力の <<〜>>（またはそう見える文字）があるか
    function hasTypedPlaceholders(doc) {
        var n = findGrepIn(doc).length;
        resetFind();
        return n > 0;
    }

    function fieldKeyIndex(fields) {
        var keyIdx = {}, k, key;
        for (k = 0; k < fields.length; k++) {
            key = "k" + normHeader(fields[k]);
            if (!keyIdx.hasOwnProperty(key)) keyIdx[key] = k;
        }
        return keyIdx;
    }

    // 1ページ分：ページ上の <<〜>> を、そのデータの値に置き換える
    function substitutePage(page, rec, keyIdx, res, unknownSeen) {
        var items = page.allPageItems, seen = {};
        for (var i = 0; i < items.length; i++) {
            var tf = items[i], story;
            try {
                if (tf.constructor.name !== "TextFrame") continue;
                story = tf.parentStory;
                if (seen["s" + story.id]) continue;
                seen["s" + story.id] = true;
            } catch (e) { continue; }
            // 後ろから1つずつ置き換える。InDesign では、文字を書き換えると、先に検索しておいた
            // 隣の <<〜>> の範囲が伸び縮みすることがある（隣の値の先頭が消える原因になった）。
            // そのため、1か所置き換えるたびに検索し直し、古い検索結果は使わない
            var hits = findGrepIn(story), h = hits.length - 1;
            while (h >= 0) {
                var t = hits[h], nm = scanPlaceholders(str(t.contents))[0] || "";
                var idx = keyIdx["k" + normHeader(nm)];
                if (idx === undefined) {
                    if (!unknownSeen["k" + nm]) { unknownSeen["k" + nm] = true; res.unknown.push(nm); }
                    h--;                 // 書き換えていないので、検索結果はそのまま使える
                    continue;
                }
                var v = rec.values[idx];
                res.replaced++;
                h--;
                if (v !== "") {
                    t.contents = v;
                    if (h >= 0) { hits = findGrepIn(story); if (hits.length <= h) break; }
                    continue;
                }
                var ps = -1, host = story;
                try { host = t.parent || story; } catch (e) {}       // 表のセルの中なら Cell
                try { ps = t.paragraphs[0].characters.firstItem().index; } catch (e) {}
                t.remove();
                // 空になった行は消す（データ結合の「空のフィールドを含む空行を削除」と同じ）。
                // 同じ行の前にまだ <<〜>> が残っていれば空にならないので、その時点では消さない
                if (ps >= 0) try {
                    var pc = str(host.characters[ps].paragraphs[0].contents);
                    if (pc === "\r") host.characters[ps].paragraphs[0].remove();
                    else if (pc === "" && ps > 0) host.characters[ps - 1].remove();   // 最後の行が空：前の改行を消す
                } catch (e) {
                    if (ps > 0 && ps >= host.characters.length) { try { host.characters[ps - 1].remove(); } catch (e2) {} }
                }
                if (h >= 0) { hits = findGrepIn(story); if (hits.length <= h) break; }
            }
        }
    }

    // ============================================================
    // 差し込み結果の照合：各ページの文字に、その人の Excel の値がそのまま入っているかを確かめる
    //   ・レイアウトに使っていない項目は、ほとんどのページで見つからないので自動的に対象外にする
    //   ・<<〜>> が残っていないかも調べる
    // ============================================================
    function pageTextOf(page) {
        var items = page.allPageItems, seen = {}, out = [], i, st;
        for (i = 0; i < items.length; i++) {
            try {
                if (items[i].constructor.name !== "TextFrame") continue;
                st = items[i].parentStory;
                if (seen["s" + st.id]) continue;
                seen["s" + st.id] = true;
                out.push(str(st.contents));
                var tb = st.tables.everyItem().getElements();
                for (var j = 0; j < tb.length; j++) {
                    var cc = tb[j].cells.everyItem().contents;
                    out.push((cc instanceof Array) ? cc.join("\n") : str(cc));
                }
            } catch (e) {}
        }
        return out.join("\n");
    }

    function normCheck(s) {
        return str(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');
    }

    function verifyMerged(mdoc, recs, fields, tplPages, prog) {
        var res = { checked: 0, problems: [], fields: [], pagesOk: true };
        var pages = mdoc.pages.everyItem().getElements(), texts = [], r, k, p, t;
        if (pages.length !== recs.length * tplPages) {
            res.pagesOk = false;
            res.problems.push("ページ数（" + pages.length + "）が 件数×テンプレートのページ数（" + (recs.length * tplPages) + "）と合いません");
        }
        prog.setMax(recs.length);
        for (r = 0; r < recs.length; r++) {
            if (r % 20 === 0) prog.set(r, "Excel の値と照合しています " + (r + 1) + " / " + recs.length + " 件");
            t = [];
            for (p = r * tplPages; p < (r + 1) * tplPages && p < pages.length; p++) t.push(pageTextOf(pages[p]));
            texts.push(normCheck(t.join("\n")));
        }
        // レイアウトで使っている項目（値が入っている件の半分以上で見つかるもの）
        var use = [];
        for (k = 0; k < fields.length; k++) {
            var n = 0, f = 0;
            for (r = 0; r < recs.length; r++) {
                var v = normCheck(recs[r].values[k]);
                if (v === "") continue;
                n++;
                if (texts[r].indexOf(v) >= 0) f++;
            }
            use.push(n > 0 && f * 2 >= n);
            if (use[k]) res.fields.push(fields[k]);
        }
        for (r = 0; r < recs.length; r++) {
            var pg = pages[r * tplPages] ? pages[r * tplPages].name : "?";
            var head = (r + 1) + " 件目（Excel " + recs[r].rowNo + " 行目・p." + pg + "）: ";
            for (k = 0; k < fields.length; k++) {
                if (!use[k]) continue;
                var v2 = normCheck(recs[r].values[k]);
                if (v2 !== "" && texts[r].indexOf(v2) < 0) res.problems.push(head + "<<" + fields[k] + ">>「" + recs[r].values[k] + "」がページにありません");
            }
            if (/(<<|\uFF1C\uFF1C|\u226A|\u00AB)/.test(texts[r]) && /(>>|\uFF1E\uFF1E|\u226B|\u00BB)/.test(texts[r])) {
                res.problems.push(head + "<<〜>> が残っています");
            }
            res.checked++;
        }
        prog.set(recs.length, "");
        return res;
    }

    // InDesign のデータ結合の結果（全ページ）に対して、手入力の <<〜>> を置き換える
    function substituteTyped(mdoc, recs, fields, tplPages, prog) {
        var res = { replaced: 0, unknown: [], note: "" }, keyIdx = fieldKeyIndex(fields), unknownSeen = {};
        var pages = mdoc.pages.everyItem().getElements();
        if (pages.length !== recs.length * tplPages) {
            res.note = "結合後のページ数（" + pages.length + "）が 件数×テンプレートのページ数（" + (recs.length * tplPages) + "）と合いません。置き換えた値を確認してください";
        }
        prog.setMax(pages.length);
        try {
            for (var p = 0; p < pages.length; p++) {
                if (p % 5 === 0) prog.set(p, "手入力の <<〜>> を置き換えています " + (p + 1) + " / " + pages.length + " ページ");
                var rec = recs[Math.floor(p / tplPages)];
                if (!rec) break;
                substitutePage(pages[p], rec, keyIdx, res, unknownSeen);
            }
        } finally {
            resetFind();
        }
        return res;
    }

    // ============================================================
    // データ結合の実行
    // ============================================================
    function runMerge(doc, file, where, used) {
        var before = {}, i;
        for (i = 0; i < app.documents.length; i++) before["k" + app.documents[i].name] = true;

        var dmp = doc.dataMergeProperties;
        where.stage = "データソースの選択";
        dmp.selectDataSource(file);

        // テンプレートのフィールドがすべてデータ側にあるか、結合の前に確かめる
        where.stage = "フィールドの照合";
        var have = sourceFieldNames(doc), missing = [], shown = [];
        if (have.length) {
            for (i = 0; i < used.length; i++) if (indexOfArr(have, used[i]) < 0) missing.push(showName(used[i]));
            if (missing.length) {
                for (i = 0; i < have.length; i++) shown.push(showName(have[i]));
                throw new Error("テンプレートのフィールドのうち、次のものがデータ結合用ファイルの列に見つかりませんでした。\n  " +
                    missing.join("\n  ") + "\n\nデータ結合用ファイルの列（InDesign が読み取った名前）:\n  " + shown.join(" / "));
            }
        }

        where.stage = "データ結合の設定";
        var pr = dmp.dataMergePreferences;
        try { setPref(pr, "recordSelection", RecordSelection.ALL_RECORDS); } catch (e) {}
        try { setPref(pr, "recordsPerPage", RecordsPerPage.SINGLE_RECORD); } catch (e) {}
        setPref(pr, "removeBlankLines", true);

        where.stage = "データ結合の実行";
        var res = dmp.mergeRecords();
        try { if (res && res.constructor.name === "Document" && res.isValid) return res; } catch (e) {}
        for (i = 0; i < app.documents.length; i++) {
            if (!before["k" + app.documents[i].name]) return app.documents[i];
        }
        return null;
    }

    // ============================================================
    // スクリプトによる差し込み（InDesign のデータ結合が使えないときの代わり）
    //   テンプレートのコピーを作り、ページを件数分複製して、<<〜>> をページごとに置き換える。
    //   テンプレート自体は変更しない。
    // ============================================================
    function uniqueFile(dir, base, ext) {
        var f = new File(dir + "/" + base + ext), n = 2;
        while (f.exists) { f = new File(dir + "/" + base + "_" + n + ext); n++; }
        return f;
    }

    // 項目とのつながりが切れたデータ結合フィールド（データソースを削除した・以前の版で作られた など）。
    // これを含む文字を置き換えると InDesign が強制終了するので、事前に見つけて止める
    function brokenPlaceholders(d) {
        var out = [], list = [], i, seen = {};
        try { list = d.dataMergeTextPlaceholders.everyItem().getElements(); } catch (e) { return out; }
        for (i = 0; i < list.length; i++) {
            var ph = list[i], name = "", where = "場所不明", key = "?";
            try { name = str(ph.field.fieldName); } catch (e) {}
            if (name !== "") continue;
            try {
                var st = ph.parentStory, tf = st.textContainers[0], pg = null;
                try { pg = tf.parentPage; } catch (e) {}
                var t = str(st.contents).replace(/[\r\n]+/g, " ");
                key = "s" + st.id;
                where = (pg ? "p." + pg.name : "ページ外") + " の枠「" + (t.length > 24 ? t.substring(0, 24) + "…" : t) + "」";
            } catch (e) {}
            if (seen[key]) { seen[key].n++; continue; }
            seen[key] = { where: where, n: 1 };
            out.push(seen[key]);
        }
        return out;
    }

    // 本物のデータ結合フィールドを、ただの文字 <<名前>> に変える
    function placeholdersToText(m, note) {
        var out = { text: 0, failed: 0, image: 0 }, list = [], i;
        if (!note) note = function () {};
        try { list = m.dataMergeTextPlaceholders.everyItem().getElements(); } catch (e) {}
        note("  フィールド " + list.length + " 個");
        for (i = list.length - 1; i >= 0; i--) {
            var ph = list[i], name = "", a, len;
            try { name = str(ph.field.fieldName); } catch (e) {}
            if (name === "") { out.failed++; note("  （項目のないフィールドは変換しません）"); continue; }
            note("  <<" + name + ">> を文字に変換…");
            try {
                a = ph.storyOffset.index; len = ph.length;
                var st = null;
                try { st = ph.parentStory; } catch (e0) {}
                if (!st) st = ph.parent;
                var r = st.characters.itemByRange(a, a + len - 1);
                r.contents = "<<" + name + ">>";
                out.text++;
                note("  　→ 変換しました");
            } catch (e) { out.failed++; }
        }
        try { out.image = m.dataMergeImagePlaceholders.length; } catch (e) {}
        try { out.image += m.dataMergeQrcodePlaceholders.length; } catch (e) {}
        return out;
    }

    function openQuiet(file, show) {
        var uil = app.scriptPreferences.userInteractionLevel, m;
        try {
            app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
            m = app.open(file, show);
        } finally {
            app.scriptPreferences.userInteractionLevel = uil;
        }
        if (m && m.constructor.name === "Array") m = m[0];
        return m;
    }

    // テンプレートのコピーに、1件ずつページを複製して差し込む。
    //   ・複製したページはすぐに置き換える（元のページは最後に1件目で置き換える）
    //   ・chunk 件ごとに保存して開き直し、メモリと取り消し履歴をため込まない（InDesign が落ちないように）
    //   ・作業中はウィンドウを出さない
    function scriptMerge(doc, recs, fields, outFile, chunk, prog, note) {
        var res = { replaced: 0, unknown: [], note: "", info: null, doc: null }, unknownSeen = {};
        var keyIdx = fieldKeyIndex(fields), m, r, s2, q, pgs;
        note("テンプレートのコピーを作成: " + outFile.fsName);
        doc.saveACopy(outFile);
        note("コピーを開く（ウィンドウなし）");
        m = openQuiet(outFile, false);
        note("フィールドを文字に変換");
        res.info = placeholdersToText(m, note);
        if (res.info.failed) {
            try { m.close(SaveOptions.NO); } catch (e) {}
            try { outFile.remove(); } catch (e) {}
            throw new Error("テンプレートに、項目とのつながりが切れたデータ結合フィールドが " + res.info.failed + " 個あります。このまま差し込むと InDesign が落ちるため中止しました。");
        }
        var nTpl = m.spreads.length;
        note("保存（テンプレート " + nTpl + " 見開き / " + m.pages.length + " ページ）");
        m.save();
        prog.setMax(recs.length);
        try {
            for (r = 1; r < recs.length; r++) {
                if (r % 5 === 1) prog.set(r, "差し込んでいます " + (r + 1) + " / " + recs.length + " 件");
                var detail = (r === 1);      // 最初の1件は手順ごとに記録
                note((r + 1) + " 件目");
                for (s2 = 0; s2 < nTpl; s2++) {
                    if (detail) note("  ページを複製…");
                    var sp = m.spreads.item(s2).duplicate(LocationOptions.AT_END);
                    pgs = sp.pages.everyItem().getElements();
                    if (detail) note("  　→ 複製しました。置き換え…");
                    for (q = 0; q < pgs.length; q++) substitutePage(pgs[q], recs[r], keyIdx, res, unknownSeen);
                    if (detail) note("  　→ 置き換えました");
                }
                if (chunk > 0 && r % chunk === 0) {
                    m.save();
                    m.close(SaveOptions.NO);
                    note((r + 1) + " 件目まで保存");
                    m = openQuiet(outFile, false);
                }
            }
            // 最後に、元のページを1件目のデータで置き換える
            note("1 件目（元のページ）を置き換え");
            for (s2 = 0; s2 < nTpl; s2++) {
                pgs = m.spreads.item(s2).pages.everyItem().getElements();
                for (q = 0; q < pgs.length; q++) substitutePage(pgs[q], recs[0], keyIdx, res, unknownSeen);
            }
            m.save();
            note("差し込み完了: " + recs.length + " 件");
        } finally {
            resetFind();
        }
        prog.set(recs.length, "");
        res.doc = m;
        return res;
    }

    // ============================================================
    // あふれた枠の調整
    // ============================================================
    function round1(v) { return Math.round(v * 10) / 10; }

    function fitFrame(tf, opt) {
        var story = tf.parentStory;
        if (story.textContainers.length > 1) return { ok: false, desc: "スレッドでつながった枠のため調整していません" };

        var ranges = story.textStyleRanges.everyItem().getElements();
        var segs = [], maxSize = 0, i, r, lead, autoLead = null;
        try { autoLead = Leading.AUTO; } catch (e) {}
        for (i = 0; i < ranges.length; i++) {
            r = ranges[i];
            lead = null;
            try { lead = r.leading; } catch (e) {}
            if (lead === autoLead || typeof lead !== "number") lead = null;
            segs.push({
                a: r.characters.firstItem().index,
                b: r.characters.lastItem().index,
                size: r.pointSize, hs: r.horizontalScale, lead: lead
            });
            if (r.pointSize > maxSize) maxSize = r.pointSize;
        }

        function apply(h, s) {
            for (var k = 0; k < segs.length; k++) {
                var g = segs[k], t = story.characters.itemByRange(g.a, g.b);
                t.horizontalScale = (h === 1) ? g.hs : round1(g.hs * h);
                t.pointSize = (s === 1) ? g.size : round1(g.size * s);
                if (g.lead !== null) t.leading = (s === 1) ? g.lead : round1(g.lead * s);
            }
            return !tf.overflows;
        }
        // lo は入る、hi は入らない。入るなかでいちばん大きい値を探す
        function search(lo, hi, test, eps) {
            var mid;
            while (hi - lo > eps) {
                mid = (lo + hi) / 2;
                if (test(mid)) lo = mid; else hi = mid;
            }
            return lo;
        }

        var h = 1, s;
        if (opt.fitHScale && opt.minHScale < 100) {
            var hmin = opt.minHScale / 100;
            if (apply(hmin, 1)) {
                h = search(hmin, 1, function (x) { return apply(x, 1); }, 0.005);
                apply(h, 1);
                return { ok: true, desc: "長体 " + round1(h * 100) + "%" };
            }
            h = hmin;
        }
        if (opt.fitShrink && maxSize > opt.minPoint) {
            var smin = opt.minPoint / maxSize;
            if (apply(h, smin)) {
                s = search(smin, 1, function (x) { return apply(h, x); }, 0.1 / maxSize);
                apply(h, s);
                return { ok: true, desc: (h < 1 ? "長体 " + round1(h * 100) + "%、" : "") + "文字サイズ " + round1(maxSize * s) + "pt" };
            }
        }
        if (h !== 1 || opt.fitShrink) apply(1, 1);     // 入らないときは元に戻して、手で直してもらう
        return { ok: false, desc: (opt.fitHScale || opt.fitShrink) ? "最小の設定でも入りません" : "自動調整はオフです" };
    }

    function snippet(tf) {
        var s = "";
        try { s = str(tf.parentStory.contents); } catch (e) {}
        s = s.replace(/[\r\n]+/g, " ");
        return s.length > 24 ? s.substr(0, 24) + "…" : s;
    }

    // 文字があふれたストーリーだけを調べる（ドキュメント全体を1回の問い合わせで判定するので速い）
    function overflowingFrames(mdoc) {
        var stories = [], flags = [], out = [], i, tcs, tf, pg;
        try {
            stories = mdoc.stories.everyItem().getElements();
            if (stories.length === 0) return out;
            flags = mdoc.stories.everyItem().overflows;
            if (!(flags instanceof Array)) flags = [flags];
        } catch (e) {
            flags = [];
        }
        for (i = 0; i < stories.length; i++) {
            var over = (flags.length === stories.length) ? flags[i] : false;
            if (flags.length !== stories.length) { try { over = stories[i].overflows; } catch (e) { over = false; } }
            if (!over) continue;
            try {
                tcs = stories[i].textContainers;
                tf = tcs[tcs.length - 1];
                if (tf.constructor.name !== "TextFrame") continue;
                pg = tf.parentPage;
                if (!pg) continue;                                          // ペーストボード上
                if (pg.parent.constructor.name === "MasterSpread") continue; // マスターページ
                out.push({ frame: tf, page: pg.name, pageIndex: pg.documentOffset });
            } catch (e) {}
        }
        out.sort(function (a, b) { return a.pageIndex - b.pageIndex; });
        return out;
    }

    function fitOverflows(mdoc, opt, log, prog) {
        var st = { fitted: 0, over: 0, overPages: [] };
        prog.set(0, "文字のあふれを調べています…");
        var list = overflowingFrames(mdoc);
        prog.setMax(list.length);
        for (var i = 0; i < list.length; i++) {
            if (i % 3 === 0) prog.set(i, "あふれた枠を調整しています " + (i + 1) + " / " + list.length);
            var tf = list[i].frame, pname = list[i].page;
            var label = "p." + pname + "「" + snippet(tf) + "」";
            var res = (opt.fitHScale || opt.fitShrink) ? fitFrame(tf, opt) : { ok: false, desc: "自動調整はオフです" };
            if (res.ok) {
                st.fitted++;
                log.push(label + " → " + res.desc);
            } else {
                st.over++;
                if (indexOfArr(st.overPages, pname) < 0) st.overPages.push(pname);
                log.push(label + " → 入りきりません（" + res.desc + "）");
            }
        }
        prog.set(list.length, "");
        return st;
    }

    // ============================================================
    // 画面
    // ============================================================
    function progressWindow(title, max) {
        var w = null, pb, txt;
        try {
            w = new Window("palette", title);
            w.alignChildren = ["fill", "top"];
            txt = w.add("statictext", undefined, "");
            txt.characters = 40;
            pb = w.add("progressbar", undefined, 0, Math.max(1, max));
            pb.preferredSize.width = 340;
            w.show();
        } catch (e) { w = null; }
        return {
            set: function (v, t) {
                if (!w) return;
                try { pb.value = v; if (t) txt.text = t; w.update(); } catch (e) {}
            },
            setMax: function (m) {
                if (!w) return;
                try { pb.maxvalue = Math.max(1, m); } catch (e) {}
            },
            close: function () { if (w) { try { w.close(); } catch (e) {} } }
        };
    }

    function pickDataFile() {
        var prompt = "差し込むデータ（Excel / CSV）を選択";
        var filter = (File.fs === "Windows")
            ? "Excel / CSV:*.xlsx;*.xlsm;*.csv;*.txt;*.tsv,すべてのファイル:*.*"
            : function (f) { return (f instanceof Folder) || /\.(xlsx|xlsm|csv|txt|tsv)$/i.test(f.name); };
        var last = "", f = null;
        try { last = app.extractLabel(LABEL_KEY); } catch (e) {}
        try {
            var start = last ? new File(last) : null;
            f = (start && start.parent && start.parent.exists)
                ? start.openDlg(prompt, filter, false)
                : File.openDialog(prompt, filter, false);
        } catch (e) {
            f = File.openDialog(prompt);
        }
        if (f) { try { app.insertLabel(LABEL_KEY, f.fsName); } catch (e) {} }
        return f;
    }

    function mainDialog(tmpl, sheets, dataFile, opt) {
        var fields = tmpl.names, i, k;
        var st = { sheet: 0, hIdx: 0, header: [], recIdx: 0, count: 0, built: { recs: [], warns: [] }, busy: false, removed: [] };
        var PREVIEW = 200;      // プレビューで整形して見せる件数（全件の整形は実行時に行う）

        // 既定のシート：フィールドといちばんよく合うもの
        var hdr = [], bestSheet = 0, bestScore = -1;
        for (i = 0; i < sheets.length; i++) {
            var g0 = guessHeaderRow(sheets[i].head, fields);
            hdr.push(g0.row);
            if (g0.score > bestScore) { bestScore = g0.score; bestSheet = i; }
        }

        var w = new Window("dialog", SCRIPT_NAME);
        w.alignChildren = ["fill", "top"];
        w.spacing = 10;
        w.margins = 16;

        // --- 1. データ
        var p1 = w.add("panel", undefined, "1. データ");
        p1.alignChildren = ["left", "top"];
        p1.margins = [12, 18, 12, 10];
        var fname = fileName(dataFile);
        p1.add("statictext", undefined, "ファイル: " + (fname.length > 60 ? fname.substr(0, 58) + "…" : fname));
        var g1 = p1.add("group");
        g1.add("statictext", undefined, "シート:");
        var sheetNames = [];
        for (i = 0; i < sheets.length; i++) sheetNames.push(sheets[i].name);
        var ddSheet = g1.add("dropdownlist", undefined, sheetNames);
        ddSheet.preferredSize.width = 330;
        g1.add("statictext", undefined, "  見出し行:");
        var etH = g1.add("edittext", undefined, "1");
        etH.characters = 4;
        var stCount = p1.add("statictext", undefined, "");
        stCount.characters = 64;

        // --- 2. 対応
        var p2 = w.add("panel", undefined, "2. テンプレートのフィールド ← Excel の列");
        p2.alignChildren = ["fill", "top"];
        p2.margins = [12, 18, 12, 10];
        p2.add("statictext", undefined, "左がテンプレート（InDesign）の差し込み場所、右がそこに入れる Excel の列です。");
        var gRows = p2.add("group");
        gRows.orientation = "column";
        gRows.alignChildren = ["fill", "top"];
        var dds = [], choices = [];
        function addRow(name) {
            var gf = gRows.add("group");
            var lb = gf.add("statictext", undefined, showName(name));
            lb.preferredSize.width = 190;
            var dd = gf.add("dropdownlist", undefined, []);
            dd.preferredSize.width = 360;
            dds.push(dd);
            choices.push([]);
            // テンプレートで実際に使われているフィールドは消せない（消すと結合でエラーになる）
            if (indexOfArr(tmpl.used, name) < 0) {
                var bx = gf.add("button", undefined, "×");
                bx.preferredSize = [28, 24];
                bx.helpTip = "この行を一覧から外します";
                bx.onClick = function () { removeRow(gf, dd); };
            } else {
                gf.add("statictext", undefined, "").preferredSize.width = 28;
            }
            return dd;
        }
        function removeRow(gf, dd) {
            var j = indexOfArr(dds, dd);
            if (j < 0) return;
            st.removed.push(fields[j]);
            fields.splice(j, 1);
            dds.splice(j, 1);
            choices.splice(j, 1);
            gRows.remove(gf);
            w.layout.layout(true);
            rebuild();
        }
        for (k = 0; k < fields.length; k++) addRow(fields[k]);
        var gAdd = p2.add("group");
        gAdd.add("statictext", undefined, "フィールドが足りないとき：");
        var etNew = gAdd.add("edittext", undefined, "");
        etNew.characters = 14;
        var btAdd = gAdd.add("button", undefined, "追加");
        gAdd.add("statictext", undefined, "（<<〜>> の名前を入力）");
        var d0 = tmpl.diag || { text: 0, ph: 0, phRead: 0, src: 0 };
        var stDiag = p2.add("statictext", undefined, "読み取り: 本文 " + d0.text + " / プレースホルダー " + d0.phRead + "/" + d0.ph + " / データソースの項目 " + d0.src);
        try { stDiag.graphics.font = ScriptUI.newFont(stDiag.graphics.font.name, "REGULAR", 10); } catch (e) {}

        // --- 3. プレビュー
        var p3 = w.add("panel", undefined, "3. プレビュー（整形後の値）");
        p3.alignChildren = ["fill", "top"];
        p3.margins = [12, 18, 12, 10];
        var etPrev = p3.add("edittext", undefined, "", { multiline: true, readonly: true, scrolling: true });
        etPrev.preferredSize = [560, 120];
        var gNav = p3.add("group");
        var btPrev = gNav.add("button", undefined, "◀ 前");
        var stNav = gNav.add("statictext", undefined, "");
        stNav.characters = 24;
        var btNext = gNav.add("button", undefined, "次 ▶");

        // --- 4. 整形
        var p4 = w.add("panel", undefined, "4. 文字の整形");
        p4.alignChildren = ["left", "top"];
        p4.margins = [12, 18, 12, 10];
        var cbHan = p4.add("checkbox", undefined, "全角英数字を半角にする");
        cbHan.value = opt.toHankaku;
        var cbHy = p4.add("checkbox", undefined, "住所・郵便番号のハイフン類（－ ― ‐ 数字間の ー）を半角 - にそろえる");
        cbHy.value = opt.unifyHyphen;
        var gZ = p4.add("group");
        gZ.add("statictext", undefined, "郵便番号:");
        var ddZip = gZ.add("dropdownlist", undefined, ZIP_FORMATS);
        ddZip.selection = opt.zipFormat;
        if (opt.zipFormat === 0) p4.add("statictext", undefined, "※ 郵便番号だけの枠（〒枠）があるので「ハイフンなし」を選んでいます");

        // --- 5. あふれ
        var p5 = w.add("panel", undefined, "5. 文字があふれた枠（結合後に自動調整）");
        p5.alignChildren = ["left", "top"];
        p5.margins = [12, 18, 12, 10];
        var g5a = p5.add("group");
        var cbHS = g5a.add("checkbox", undefined, "まず長体をかける（最小");
        cbHS.value = opt.fitHScale;
        var etHS = g5a.add("edittext", undefined, String(opt.minHScale));
        etHS.characters = 4;
        g5a.add("statictext", undefined, "%）");
        var g5b = p5.add("group");
        var cbSh = g5b.add("checkbox", undefined, "それでも入らなければ文字サイズを下げる（最小");
        cbSh.value = opt.fitShrink;
        var etPt = g5b.add("edittext", undefined, String(opt.minPoint));
        etPt.characters = 4;
        g5b.add("statictext", undefined, "pt）");

        // --- 6. 差し込み方法
        var p6 = w.add("panel", undefined, "6. 差し込み方法");
        p6.alignChildren = ["left", "top"];
        p6.margins = [12, 18, 12, 10];
        var rbOwn = p6.add("radiobutton", undefined, "スクリプトで差し込む（おすすめ：手入力の <<〜>> も置き換え・少しずつ保存して InDesign が落ちにくい）");
        var rbNative = p6.add("radiobutton", undefined, "InDesign のデータ結合を使う（速いが、テンプレートによっては失敗・強制終了することがあります）");
        rbOwn.value = (opt.method !== 1);
        rbNative.value = (opt.method === 1);

        var gB = w.add("group");
        gB.alignment = "right";
        gB.add("button", undefined, "キャンセル", { name: "cancel" });
        var btOk = gB.add("button", undefined, "差し込みを実行", { name: "ok" });

        function curOpt() {
            return {
                toHankaku: cbHan.value,
                unifyHyphen: cbHy.value,
                zipFormat: ddZip.selection ? ddZip.selection.index : 1,
                fitHScale: cbHS.value,
                minHScale: Math.min(100, Math.max(1, parseFloat(etHS.text) || opt.minHScale)),
                fitShrink: cbSh.value,
                minPoint: Math.max(1, parseFloat(etPt.text) || opt.minPoint),
                encoding: opt.encoding,
                method: rbNative.value ? 1 : 0,
                chunk: opt.chunk
            };
        }

        function currentMaps() {
            var m = [];
            for (var j = 0; j < dds.length; j++) {
                m.push(dds[j].selection ? choices[j][dds[j].selection.index] : { type: "blank" });
            }
            return m;
        }

        function fillChoices() {
            st.busy = true;
            for (var j = 0; j < fields.length; j++) fillRow(j);
            st.busy = false;
        }

        function fillRow(j) {
            var header = st.header;
            {
                var d = dds[j], list = [], g = guessField(fields[j], header), sel = -1, c;
                d.removeAll();
                for (c = 0; c < header.length; c++) {
                    if (trimJ(str(header[c])) === "") continue;
                    list.push({ type: "col", col: c });
                    d.add("item", colName(c) + "列: " + trimJ(str(header[c])));
                    if (g.type === "col" && g.col === c) sel = list.length - 1;
                }
                var parts = compositeParts(header, headerSide(normHeader(fields[j])));
                if (parts.length) {
                    list.push({ type: "comp", parts: parts });
                    d.add("item", "【住所を組み立て】" + partsLabel(header, parts));
                    if (g.type === "comp") sel = list.length - 1;
                }
                list.push({ type: "blank" });
                d.add("item", "（空欄にする）");
                if (sel < 0) sel = list.length - 1;
                choices[j] = list;
                d.selection = sel;
            }
        }

        function show() {
            var b = st.built, n = b.recs.length;
            stCount.text = "データ: " + st.count + " 件";
            if (n === 0) {
                etPrev.text = "（データがありません。シートと見出し行を確認してください）";
                stNav.text = "";
                return;
            }
            if (st.recIdx >= n) st.recIdx = n - 1;
            if (st.recIdx < 0) st.recIdx = 0;
            var rec = b.recs[st.recIdx], lines = [];
            for (var j = 0; j < fields.length; j++) {
                lines.push("<<" + fields[j] + ">>  " + (rec.values[j] === "" ? "（空）" : rec.values[j]));
            }
            etPrev.text = lines.join("\n");
            stNav.text = (st.recIdx + 1) + " / " + st.count + " 件目（" + rec.rowNo + " 行目）";
        }

        function rebuild() {
            if (st.busy) return;
            var rows = sheetRows(sheets[st.sheet]), maps = currentMaps();
            st.count = countRecords(rows, st.hIdx, maps);
            st.built = buildRecords(rows, st.hIdx, fields, maps, curOpt(), st.header, PREVIEW);
            show();
        }

        function setHeaderRow(idx) {
            st.hIdx = idx;
            etH.text = String(idx + 1);
            st.header = sheetRows(sheets[st.sheet])[idx] || [];
            st.recIdx = 0;
            fillChoices();
            rebuild();
        }

        ddSheet.selection = bestSheet;
        st.sheet = bestSheet;
        setHeaderRow(hdr[bestSheet]);

        ddSheet.onChange = function () {
            if (!ddSheet.selection) return;
            st.sheet = ddSheet.selection.index;
            setHeaderRow(hdr[st.sheet]);
        };
        etH.onChange = function () {
            var v = parseInt(etH.text, 10);
            if (isNaN(v) || v < 1) v = 1;
            setHeaderRow(v - 1);
        };
        for (k = 0; k < dds.length; k++) dds[k].onChange = rebuild;
        btAdd.onClick = function () {
            var n = trimJ(etNew.text), f = scanPlaceholders(n);
            if (f.length) n = f[0];
            if (n === "") return;
            if (indexOfArr(fields, n) >= 0) { alert("<<" + n + ">> はすでにあります。", SCRIPT_NAME); return; }
            fields.push(n);
            var dd = addRow(n);
            st.busy = true;
            fillRow(fields.length - 1);
            st.busy = false;
            dd.onChange = rebuild;
            etNew.text = "";
            w.layout.layout(true);
            rebuild();
        };
        cbHan.onClick = rebuild;
        cbHy.onClick = rebuild;
        ddZip.onChange = rebuild;
        btPrev.onClick = function () { st.recIdx--; show(); };
        btNext.onClick = function () { st.recIdx++; show(); };
        btOk.onClick = function () {
            rebuild();
            if (st.count === 0) {
                alert("データが0件です。シートと見出し行を確認してください。", SCRIPT_NAME);
                return;
            }
            w.close(1);
        };

        if (w.show() !== 1) return null;
        return { sheet: st.sheet, hIdx: st.hIdx, header: st.header, maps: currentMaps(), opt: curOpt(), removed: st.removed };
    }

    // ============================================================
    // ログ
    // ============================================================
    function writeTextFile(file, lines) {
        try {
            file.encoding = "UTF-8";
            file.lineFeed = (File.fs === "Windows") ? "Windows" : "Unix";
            if (!file.open("w")) return null;
            file.write(String.fromCharCode(0xFEFF));
            for (var i = 0; i < lines.length; i++) file.writeln(lines[i]);
            file.close();
            return file;
        } catch (e) {
            return null;
        }
    }

    // ============================================================
    // メイン
    // ============================================================
    function main() {
        if (app.documents.length === 0) {
            alert("データ結合のテンプレート（.indd）を開いてから実行してください。", SCRIPT_NAME);
            return;
        }
        var doc = app.activeDocument;
        var tmpl = templateFields(doc);
        if (tmpl.names.length === 0) {
            alert("このドキュメントにデータ結合のフィールド（<<郵便番号>> など）が見つかりません。\n\n" +
                  "データ結合用のテンプレートを開いてから実行してください。", SCRIPT_NAME);
            return;
        }
        var broken = brokenPlaceholders(doc);
        if (broken.length) {
            var bl = [], bn = 0;
            for (var bi = 0; bi < broken.length; bi++) { bl.push("・" + broken[bi].where + "（" + broken[bi].n + " 個）"); bn += broken[bi].n; }
            alert("このテンプレートには、項目とのつながりが切れたデータ結合フィールドが " + bn + " 個あります。\n" +
                  "（データソースを削除した、以前の版のスクリプトで作られた などで起こります）\n" +
                  "このまま差し込むと InDesign が強制終了するため、中止します。\n\n" + bl.join("\n") + "\n\n" +
                  "直し方：上の枠の文字をすべて選択して削除し、<<郵便番号>> <<名前>> などをキーボードで打ち直してください。\n" +
                  "それでもこのメッセージが出る場合は、その枠ごと削除し、新しい枠を作って打ち直してください。\n" +
                  "（手で打った <<〜>> は、このスクリプトがそのまま置き換えます）", SCRIPT_NAME);
            return;
        }
        if (doc.pages.length > 2 &&
            !confirm("テンプレートが " + doc.pages.length + " ページあります。\n" +
                     "データ結合では、全ページが件数分複製されます。\n" +
                     "前回の流し込みで増えたページが残っていないか確認してください。\n\n続けますか？", true, SCRIPT_NAME)) return;

        var dataFile = pickDataFile();
        if (!dataFile) return;

        var sheets, rp = progressWindow(SCRIPT_NAME, 1);
        try {
            sheets = readBook(dataFile, DEFAULTS, function (t) { rp.set(0, t); });
        } catch (e) {
            rp.close();
            alert("データを読み込めませんでした。\n\n" + e.message + errorWhere(e), SCRIPT_NAME);
            return;
        }
        rp.close();

        var opt0 = {}, key;
        for (key in DEFAULTS) opt0[key] = DEFAULTS[key];
        if (opt0.zipFormat < 0) opt0.zipFormat = autoZipFormat(tmpl);

        var res = mainDialog(tmpl, sheets, dataFile, opt0);
        if (!res) return;
        var opt = res.opt, sheet = sheets[res.sheet];
        var t0 = new Date().getTime();

        // 全件を整形
        var bp = progressWindow(SCRIPT_NAME, 1);
        bp.set(0, "データを整形しています…");
        var built = buildRecords(sheetRows(sheet), res.hIdx, tmpl.names, res.maps, opt, res.header, 0);
        bp.close();
        var recs = built.recs;
        if (recs.length === 0) { alert("データが0件です。", SCRIPT_NAME); return; }

        // 画面で外した項目でも、テンプレートのデータソースにあったものは空欄の列として残す
        // （見えない場所に古いフィールドが残っていても、結合でエラーにならないように）
        tmpl.extra = [];
        var keep = (tmpl.src || []).concat(fieldHistory(doc));
        for (var x = 0; x < keep.length; x++) {
            if (indexOfArr(tmpl.names, keep[x]) < 0 && indexOfArr(tmpl.extra, keep[x]) < 0) tmpl.extra.push(keep[x]);
        }

        // データ結合用ファイルを Excel と同じフォルダに書き出す
        var base = fileName(dataFile).replace(/\.[^.]+$/, "");
        var stem = (sheets.length > 1) ? base + "_" + safeFileName(sheet.name) : base;
        var mergeFile = new File(dataFile.parent.fsName + "/" + stem + "_データ結合用.txt");
        try {
            writeMergeFile(mergeFile, tmpl.names, recs, tmpl.extra);
        } catch (e) {
            mergeFile = new File(Folder.temp.fsName + "/" + stem + "_データ結合用.txt");
            try {
                writeMergeFile(mergeFile, tmpl.names, recs, tmpl.extra);
            } catch (e2) {
                alert("データ結合用のファイルを書き出せませんでした。\n\n" + e2.message, SCRIPT_NAME);
                return;
            }
        }

        // 経過の記録（途中で InDesign が落ちても、どこまで進んだか分かるように1行ずつ書く）
        var noteFile = new File(mergeFile.parent.fsName + "/" + stem + "_経過.txt");
        try { noteFile.encoding = "UTF-8"; noteFile.open("w"); noteFile.write(String.fromCharCode(0xFEFF)); noteFile.close(); } catch (e) {}
        var note = function (t) {
            try {
                var d = new Date();
                noteFile.open("a");
                noteFile.writeln(("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2) + ":" + ("0" + d.getSeconds()).slice(-2) + " " + t);
                noteFile.close();
            } catch (e) {}
        };
        note("開始: " + doc.name + " / " + sheet.name + " / " + recs.length + " 件 / 方法 " + (opt.method === 1 ? "InDesign のデータ結合" : "スクリプト"));

        var where = { stage: "" }, mdoc = null, conv = { replaced: 0, unknown: [], note: "" };
        var typed = hasTypedPlaceholders(doc), tplPages = doc.pages.length;
        var noRealFields = !!(tmpl.diag && tmpl.diag.ph === 0);
        var useNative = (opt.method === 1) && !noRealFields;
        var nativeErr = null, own = null;

        // 1) InDesign のデータ結合（選んだときだけ。失敗しても同じ結合はやり直さない）
        if (useNative) {
            var oldUIL = app.scriptPreferences.userInteractionLevel;
            try {
                app.scriptPreferences.userInteractionLevel = UserInteractionLevels.INTERACT_WITH_ALL;
                note("InDesign のデータ結合を実行");
                mdoc = runMerge(doc, mergeFile, where, tmpl.used);
            } catch (e) {
                nativeErr = e;
            }
            app.scriptPreferences.userInteractionLevel = oldUIL;
            if (nativeErr && where.stage !== "データ結合の実行") {
                alert("データ結合でエラーが発生しました。\n\n" + nativeErr.message + errorWhere({ stage: where.stage, line: nativeErr.line }), SCRIPT_NAME);
                return;
            }
            if (nativeErr) note("InDesign のデータ結合が失敗: " + nativeErr.message + " → スクリプトで差し込みます");
            else if (!mdoc) {
                alert("データ結合は実行しましたが、結合後のドキュメントが見つかりませんでした。", SCRIPT_NAME);
                return;
            }
        }

        // 2) スクリプトで差し込む（既定。InDesign のデータ結合が失敗したときも）
        var prog = progressWindow(SCRIPT_NAME, recs.length);
        var redraw = app.scriptPreferences.enableRedraw;
        if (!useNative || nativeErr) {
            var outFile = uniqueFile(mergeFile.parent.fsName, stem + "_差し込み結果", ".indd");
            try {
                app.scriptPreferences.enableRedraw = false;
                try {
                    own = scriptMerge(doc, recs, tmpl.names, outFile, opt.chunk, prog, note);
                } catch (e3) {
                    if (outFile.exists) throw e3;
                    // 保存できない場所なら、デスクトップに作る
                    outFile = uniqueFile(Folder.desktop.fsName, stem + "_差し込み結果", ".indd");
                    own = scriptMerge(doc, recs, tmpl.names, outFile, opt.chunk, prog, note);
                }
                mdoc = own.doc;
                conv = { replaced: own.replaced, unknown: own.unknown, note: "" };
            } catch (e4) {
                app.scriptPreferences.enableRedraw = redraw;
                prog.close();
                note("エラー: " + e4.message);
                alert("差し込みでエラーが発生しました。\n\n" + e4.message + errorWhere({ stage: "スクリプトでの差し込み", line: e4.line }) +
                      (nativeErr ? "\n\n（その前に InDesign のデータ結合も失敗しています: " + nativeErr.message + "）" : "") +
                      "\n\n途中までの結果: " + outFile.fsName + "\n経過: " + noteFile.fsName, SCRIPT_NAME);
                return;
            }
        }
        // 次回のために、このテンプレートで使ったフィールド名を覚えておく
        saveFieldHistory(doc, [tmpl.names, tmpl.extra]);

        // 3) あふれた枠の調整
        var fit = { fitted: 0, over: 0, overPages: [] }, fitLog = [], inner = null, fitErr = null;
        try {
            app.scriptPreferences.enableRedraw = false;
            note("あふれた枠の調整");
            if (own) {
                // 保存済みのファイルなので取り消し履歴は使わない（調整後に保存）
                fit = fitOverflows(mdoc, opt, fitLog, prog);
            } else {
                // 取り消しは1回で戻せるようにまとめる（FAST：取り消し用の記録を軽くする）
                app.doScript(function () {
                    try {
                        if (typed) conv = substituteTyped(mdoc, recs, tmpl.names, tplPages, prog);
                        fit = fitOverflows(mdoc, opt, fitLog, prog);
                    } catch (e1) {
                        inner = { message: e1.message, line: e1.line, stage: "結合後の処理" };
                        throw e1;
                    }
                }, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.FAST_ENTIRE_SCRIPT, SCRIPT_NAME + "（あふれの調整）");
            }
        } catch (e) {
            fitErr = inner || e;
            note("あふれの調整でエラー: " + fitErr.message);
        }

        // 4) 照合：各ページに Excel の値がそのまま入っているか
        var ver = null, verErr = null;
        try {
            note("Excel の値と照合");
            ver = verifyMerged(mdoc, recs, tmpl.names, tplPages, prog);
        } catch (e) {
            verErr = e;
        }
        app.scriptPreferences.enableRedraw = redraw;
        prog.close();

        // スクリプトで差し込んだ結果は、保存してからウィンドウ付きで開き直して見せる
        var saved = false, outPath = null, resultName = "";
        if (own) {
            try { outPath = mdoc.fullName; } catch (e) {}
            try { mdoc.save(); saved = true; } catch (e) {}
            if (saved && outPath) {
                try { mdoc.close(SaveOptions.NO); openQuiet(outPath, true); } catch (e) {}
            } else {
                try { mdoc.windows.add(); } catch (e) {}
            }
            resultName = outPath ? fileName(outPath) : "";
        } else {
            resultName = mdoc.name;
        }
        note("完了");
        var sec = Math.round((new Date().getTime() - t0) / 100) / 10;

        // ログ
        var lines = [SCRIPT_NAME + " ログ", "",
            "テンプレート : " + doc.name,
            "データ       : " + dataFile.fsName,
            "シート       : " + sheet.name + "（見出し " + (res.hIdx + 1) + " 行目）",
            "結合用ファイル: " + mergeFile.fsName,
            "件数         : " + recs.length, "",
            "[フィールドの対応]"];
        for (var k = 0; k < tmpl.names.length; k++) lines.push(showName(tmpl.names[k]) + " ← " + mapLabel(res.maps[k], res.header));
        for (k = 0; k < tmpl.extra.length; k++) lines.push(showName(tmpl.extra[k]) + " ← （テンプレートで未使用のため空欄）");
        if (own) lines.push("", "[スクリプトで差し込み] テンプレートのコピーに直接差し込みました" + (nativeErr ? "（InDesign のデータ結合が失敗: " + nativeErr.message + "）" : "") + ": " + (outPath ? outPath.fsName : "") +
            "（フィールド " + own.info.text + " 個を文字に変換" + (own.info.failed ? "・変換できず " + own.info.failed + " 個" : "") + (own.info.image ? "・画像/QR は未対応 " + own.info.image + " 個" : "") + "）");
        lines.push("", "[手入力の <<〜>> の置き換え] " + conv.replaced + " か所" + (conv.note ? "（" + conv.note + "）" : ""));
        for (k = 0; k < conv.unknown.length; k++) lines.push("置き換えられず: <<" + conv.unknown[k] + ">>（同じ名前のフィールドが一覧にありません）");
        if (ver) {
            lines.push("", "[Excel との照合] " + ver.checked + " 件を照合 / 照合した項目: " + ver.fields.join("・") + " / 食い違い " + ver.problems.length + " 件");
            lines = lines.concat(ver.problems);
        } else if (verErr) {
            lines.push("", "[Excel との照合] できませんでした: " + verErr.message);
        }
        lines.push("", "[要確認のデータ] " + built.warns.length + " 件");
        lines = lines.concat(built.warns);
        lines.push("", "[文字があふれた枠] 自動調整 " + fit.fitted + " 枠 / 入りきらない " + fit.over + " 枠");
        lines = lines.concat(fitLog);
        var logFile = writeTextFile(new File(mergeFile.parent.fsName + "/" + stem + "_データ結合ログ.txt"), lines);

        var msg = "完了しました（" + sec + " 秒）\n\n";
        if (ver && ver.problems.length) {
            msg += "■ Excel と食い違うページがあります：" + ver.problems.length + " 件（必ず確認してください）\n" +
                   ver.problems.slice(0, 6).join("\n") + (ver.problems.length > 6 ? "\n…ほか " + (ver.problems.length - 6) + " 件（ログを参照）" : "") + "\n\n";
        } else if (ver) {
            msg += "■ Excel との照合：" + ver.checked + " 件すべて一致（" + ver.fields.join("・") + "）\n\n";
        } else if (verErr) {
            msg += "■ Excel との照合ができませんでした: " + verErr.message + "\n\n";
        }
        msg +=
                  "結合 : " + recs.length + " 件 → " + (own ? "スクリプトで差し込み「" : "新しいドキュメント「") + resultName + "」\n" +
                  "あふれを自動調整 : " + fit.fitted + " 枠\n";
        if (fit.over) {
            msg += "入りきらない枠 : " + fit.over + " 枠（ページ " +
                   fit.overPages.slice(0, 15).join(", ") + (fit.overPages.length > 15 ? " ほか" : "") + "）\n";
        }
        if (conv.replaced) msg += "手入力の <<〜>> を置き換え : " + conv.replaced + " か所\n";
        if (own) {
            if (nativeErr) msg += "※ InDesign のデータ結合がこのテンプレートを受け付けなかったため、スクリプトで差し込みました\n";
            if (own.info.image) msg += "※ 画像・QR コードのフィールド " + own.info.image + " 個は差し込めません\n";
        }
        if (conv.unknown.length) msg += "置き換えられなかった <<〜>> : " + conv.unknown.join("、") + "（一覧に同じ名前のフィールドがありません）\n";
        if (conv.note) msg += "※ " + conv.note + "\n";
        msg += "要確認のデータ : " + built.warns.length + " 件\n";
        if (built.warns.length) {
            msg += "\n" + built.warns.slice(0, 8).join("\n") + (built.warns.length > 8 ? "\n…ほか " + (built.warns.length - 8) + " 件" : "") + "\n";
        }
        if (fitErr) msg += "\n※ あふれの調整中にエラーが発生しました: " + fitErr.message + errorWhere(fitErr) + "\n";
        if (logFile) msg += "\nログ: " + logFile.fsName;
        try { if (noteFile.exists) noteFile.remove(); } catch (e) {}     // 最後まで終わったので経過の記録は消す
        if (own) msg += "\n\n結果は " + (saved ? "保存しました: " : "まだ保存されていません（保存先の予定: ") + (outPath ? outPath.fsName : "") + (saved ? "" : "）") +
                        "\n（中身を確認してから印刷してください）";
        else msg += "\n\n結合結果は保存されていません。確認して保存してください。" +
               "\n（あふれの自動調整は Ctrl+Z / ⌘+Z 1回で取り消せます）";
        alert(msg, SCRIPT_NAME);
    }

    main();

})();
