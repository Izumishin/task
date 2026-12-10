/*
 * 封筒宛名流し込み.jsx
 *
 * Excel（.xlsx / .xls）または CSV / TXT の宛名リストから、
 * 封筒テンプレートの宛名フレームに「郵便番号・住所・氏名＋敬称」を横組みで流し込み、
 * 1件につき1ページを生成します。
 *
 * 対応する原稿（見出し行から列を自動判定します）
 *   ・会員様用リスト : 氏名 / 敬称 / 〒 / 住所
 *   ・献本用リスト   : 宛名1 / 宛名2 / 宛名3 / 敬称 / 〒 / 住所1 / 住所2
 *     → 宛名は空でない行だけを改行して並べ、敬称は最後の宛名行の末尾に付けます
 *     → 住所2（建物名）は住所1の次の行に出します
 *
 * 使い方
 *   1. 封筒テンプレートの .indd を開く（1ページ目がテンプレート）
 *   2. 宛名用のテキストフレームを選択する
 *      （またはスクリプトラベル「宛名」を付けておく／データ結合の <<〒>> 等が入っていれば自動検出）
 *   3. スクリプトパネルからこのスクリプトをダブルクリック
 *   4. ダイアログで Excel を選んで OK
 *   ※ 取り消しは Ctrl+Z（Mac: ⌘+Z）1回で全体が元に戻ります
 *
 * Excel（.xlsx）はスクリプトが直接読むため、
 * CSV 経由で番地が日付に化ける問題は起きません。
 */

#target indesign

(function () {

    var SCRIPT_NAME = "封筒 宛名流し込み";

    // ============================================================
    // 既定値（ダイアログの初期値になります）
    // ============================================================
    var DEFAULTS = {
        styleZip:  "郵便番号",   // 段落スタイル名
        styleAddr: "住所",
        styleName: "氏名",
        frameLabel: "宛名",      // 宛名フレームのスクリプトラベル

        zipMark: "〒",
        zipGap: 0,               // 〒と番号の間   0:なし 1:半角スペース 2:全角スペース
        nameGap: 2,              // 氏名と敬称の間 0:なし 1:半角スペース 2:全角スペース
        blankBeforeName: true,   // 住所と氏名の間に空行を1行入れる（テンプレートと同じ形）

        toHankaku: true,         // 全角英数字 → 半角
        unifyHyphen: true,       // 住所・郵便番号のハイフン類（－ ― ‐ – 数字間の ー）→ 半角 -
        forceHorizontal: true,   // 宛名フレームの組み方向を横組みにする

        autoShrink: true,        // あふれたら文字サイズを自動で下げる
        minPoint: 7,
        shrinkStep: 0.25,

        clearPages: true,        // 生成前に2ページ目以降を削除する（再実行用）
        headerRow: 1,
        encoding: 0              // CSV/TXTの文字コード 0:自動 1:UTF-8 2:Shift_JIS 3:UTF-16
    };

    var GAP_CHARS = ["", " ", "　"];
    var ENCODINGS = ["auto", "UTF-8", "Shift_JIS", "UTF-16"];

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
    // データ読み込み
    // ============================================================
    function readDataFile(file, opt) {
        var ext = (file.name.match(/\.([^.]+)$/) || ["", ""])[1].toLowerCase();
        if (ext === "xlsx" || ext === "xlsm") return readXlsx(file, chooseSheetDialog);
        if (ext === "xls") throw new Error("古い形式の .xls は読めません。\nExcel で［名前を付けて保存］→「Excel ブック (*.xlsx)」で保存し直してください。");
        if (ext === "csv" || ext === "txt" || ext === "tsv") return readDelimited(file, ENCODINGS[opt.encoding]);
        throw new Error("対応していないファイル形式です: ." + ext + "\n（.xlsx / .csv / .txt を選んでください）");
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

    // chooseSheet(シート一覧) → 選んだシート（表示中のシートが複数あるときだけ呼ぶ）
    function readXlsx(file, chooseSheet) {
        var stage = "ファイルの展開", rd = null;
        try {
            rd = openXlsx(file);
            stage = "シート一覧";
            var sheets = listSheets(rd), visible = [];
            for (var i = 0; i < sheets.length; i++) if (!sheets[i].hidden) visible.push(sheets[i]);
            if (visible.length === 0) visible = sheets;
            if (visible.length === 0) throw new Error("ブックにシートが見つかりません。");

            var sheet = visible[0];
            if (visible.length > 1 && chooseSheet) {
                stage = "シートの選択";
                sheet = chooseSheet(visible);
                if (!sheet) throw new Error("シートの選択がキャンセルされました。");
            }
            stage = "共有文字列";
            var shared = parseSharedStrings(rd.read("xl/sharedStrings.xml"));
            stage = "シート「" + sheet.name + "」";
            return parseSheet(rd.read(sheet.path), shared, 0);
        } catch (e) {
            if (!e.stage) { try { e.stage = stage; } catch (e2) {} }
            throw e;
        } finally {
            if (rd) rd.close();
        }
    }

    function chooseSheetDialog(sheets) {
        var w = new Window("dialog", SCRIPT_NAME + " - シートの選択");
        w.alignChildren = ["fill", "top"];
        w.add("statictext", undefined, "このブックにはシートが複数あります。宛名のシートを選んでください。");
        var names = [];
        for (var i = 0; i < sheets.length; i++) names.push(sheets[i].name);
        var dd = w.add("dropdownlist", undefined, names);
        dd.selection = 0;
        var g = w.add("group"); g.alignment = "right";
        g.add("button", undefined, "キャンセル", { name: "cancel" });
        g.add("button", undefined, "OK", { name: "ok" });
        if (w.show() !== 1 || !dd.selection) return null;
        return sheets[dd.selection.index];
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

    // ============================================================
    // 列の判定
    // ============================================================
    function normHeader(h) {
        return toHankakuAlnum(trimJ(str(h))).replace(/[\s\u3000]/g, "");
    }

    function detectColumns(header) {
        var cols = { name: [], honor: -1, zip: -1, addr: [] };
        for (var i = 0; i < header.length; i++) {
            var h = normHeader(header[i]);
            if (h === "") continue;
            if (/^(\u5B9B\u540D|\u6C0F\u540D|\u540D\u524D|\u4F1A\u793E\u540D|\u56E3\u4F53\u540D|\u90E8\u7F72|\u90E8\u7F72\u540D)[0-9]*$/.test(h)) cols.name.push(i);
            else if (/^\u656C\u79F0$/.test(h)) { if (cols.honor < 0) cols.honor = i; }
            else if (/^(\u3012|\u90F5\u4FBF\u756A\u53F7|\u90F5\u4FBFNo\.?|ZIP)$/i.test(h)) { if (cols.zip < 0) cols.zip = i; }
            else if (/^(\u4F4F\u6240|\u6240\u5728\u5730)[0-9]*(\u884C\u76EE)?$/.test(h)) cols.addr.push(i);
        }
        return cols;
    }

    function describeColumns(header, cols) {
        function names(list) {
            var a = [];
            for (var i = 0; i < list.length; i++) a.push("「" + trimJ(str(header[list[i]])) + "」");
            return a.length ? a.join(" ") : "（なし）";
        }
        return "宛名 : " + names(cols.name) + "\n" +
               "敬称 : " + (cols.honor >= 0 ? "「" + trimJ(str(header[cols.honor])) + "」" : "（なし）") + "\n" +
               "郵便番号 : " + (cols.zip >= 0 ? "「" + trimJ(str(header[cols.zip])) + "」" : "（なし）") + "\n" +
               "住所 : " + names(cols.addr);
    }

    // ============================================================
    // 1件分の行を組み立てる
    // ============================================================
    function buildLines(rec, cols, opt, warn) {
        var lines = [];

        if (cols.zip >= 0) {
            var z = formatZip(rec[cols.zip]);
            if (!z.ok) warn("郵便番号が7桁ではありません: " + z.text);
            if (z.text === "") warn("郵便番号が空欄です");
            else lines.push({ text: opt.zipMark + GAP_CHARS[opt.zipGap] + z.text, style: opt.styleZip });
        }

        var addrCount = 0;
        for (var i = 0; i < cols.addr.length; i++) {
            var a = normalizeText(rec[cols.addr[i]], opt, true);
            if (a !== "") { lines.push({ text: a, style: opt.styleAddr }); addrCount++; }
        }
        if (addrCount === 0) warn("住所が空欄です");

        if (opt.blankBeforeName) lines.push({ text: "", style: opt.styleAddr });

        var names = [];
        for (var j = 0; j < cols.name.length; j++) {
            var n = normalizeText(rec[cols.name[j]], opt, false);
            if (n !== "") names.push(n);
        }
        if (names.length === 0) warn("宛名が空欄です");

        var honor = (cols.honor >= 0) ? normalizeText(rec[cols.honor], opt, false) : "";
        if (honor !== "" && names.length > 0) {
            names[names.length - 1] += GAP_CHARS[opt.nameGap] + honor;
        }
        for (var k = 0; k < names.length; k++) lines.push({ text: names[k], style: opt.styleName });

        return lines;
    }

    // ============================================================
    // 宛名フレームの検出
    // ============================================================
    function isMergePlaceholder(s) {
        return /<<[^>]+>>|\u00AB[^\u00BB]+\u00BB|\u300A[^\u300B]+\u300B/.test(s);
    }

    // データ結合のフィールドが入っているテキストフレームの数（はがきのように枠が分かれたテンプレートの判定用）
    function countMergeFrames(page) {
        var n = 0, frames = textFramesOf(page);
        for (var i = 0; i < frames.length; i++) {
            try { if (isMergePlaceholder(frames[i].parentStory.contents)) n++; } catch (e) {}
        }
        return n;
    }

    function textFramesOf(page) {
        var out = [], items = page.allPageItems;
        for (var i = 0; i < items.length; i++) if (items[i] instanceof TextFrame) out.push(items[i]);
        return out;
    }

    function frameUsesStyle(tf, styleNames) {
        try {
            var paras = tf.parentStory.paragraphs;
            for (var i = 0; i < paras.length; i++) {
                if (indexOfArr(styleNames, paras[i].appliedParagraphStyle.name) >= 0) return true;
            }
        } catch (e) {}
        return false;
    }

    function findTemplateFrame(page, opt) {
        // 1) 選択中のテキストフレーム（またはその中の文字）
        var sel = app.selection;
        if (sel && sel.length === 1) {
            var s = sel[0];
            if (s instanceof TextFrame && s.parentPage && s.parentPage.id === page.id) return s;
            try {
                if (s.parentTextFrames && s.parentTextFrames.length &&
                    s.parentTextFrames[0].parentPage.id === page.id) return s.parentTextFrames[0];
            } catch (e) {}
        }

        var frames = textFramesOf(page);
        var i;
        // 2) スクリプトラベル
        for (i = 0; i < frames.length; i++) if (frames[i].label === opt.frameLabel) return frames[i];
        // 3) データ結合のプレースホルダ（<<〒>> など）が入っているフレーム
        for (i = 0; i < frames.length; i++) if (isMergePlaceholder(str(frames[i].contents))) return frames[i];
        // 4) 郵便番号・住所・氏名の段落スタイルを使っているフレーム
        var styleNames = [opt.styleZip, opt.styleAddr, opt.styleName];
        for (i = 0; i < frames.length; i++) if (frameUsesStyle(frames[i], styleNames)) return frames[i];
        // 5) 親ページ上にある場合はページ上にオーバーライドして使う
        try {
            var mitems = page.appliedMaster ? page.appliedMaster.allPageItems : [];
            for (var m = 0; m < mitems.length; m++) {
                var mi = mitems[m];
                if (mi instanceof TextFrame && (mi.label === opt.frameLabel || isMergePlaceholder(str(mi.contents)))) {
                    return mi.override(page);
                }
            }
        } catch (e) {}
        // 6) 見つからなければ選んでもらう
        return pickFrameDialog(frames);
    }

    function pickFrameDialog(frames) {
        if (frames.length === 0) return null;
        var w = new Window("dialog", SCRIPT_NAME + " - 宛名フレームの選択");
        w.alignChildren = ["fill", "top"];
        w.add("statictext", undefined, "宛名を入れるテキストフレームを選んでください。");
        var list = w.add("listbox", undefined, []);
        list.preferredSize = [420, 180];
        for (var i = 0; i < frames.length; i++) {
            var c = str(frames[i].contents).replace(/[\r\n]+/g, " / ");
            if (c.length > 40) c = c.substr(0, 40) + "…";
            list.add("item", (i + 1) + ". " + (c === "" ? "（空のフレーム）" : c));
        }
        list.selection = 0;
        var g = w.add("group"); g.alignment = "right";
        g.add("button", undefined, "キャンセル", { name: "cancel" });
        g.add("button", undefined, "OK", { name: "ok" });
        if (w.show() !== 1 || !list.selection) return null;
        return frames[list.selection.index];
    }

    function findLabeledFrame(page, label) {
        var frames = textFramesOf(page);
        for (var i = 0; i < frames.length; i++) if (frames[i].label === label) return frames[i];
        return null;
    }

    // ============================================================
    // 段落スタイル
    // ============================================================
    function findParagraphStyle(doc, name) {
        if (!name) return null;
        var all = doc.allParagraphStyles;
        for (var i = 0; i < all.length; i++) if (all[i].name === name) return all[i];
        return null;
    }

    function listParagraphStyleNames(doc) {
        var out = [], all = doc.allParagraphStyles;
        for (var i = 0; i < all.length; i++) out.push(all[i].name);
        return out;
    }

    // ============================================================
    // 流し込み
    // ============================================================
    function fillFrame(frame, lines, styles, noCharStyle, opt) {
        var story = frame.parentStory;
        if (opt.forceHorizontal) {
            try { story.storyPreferences.storyOrientation = StoryHorizontalOrVertical.HORIZONTAL; } catch (e) {}
        }

        var texts = [];
        for (var i = 0; i < lines.length; i++) texts.push(lines[i].text);
        story.contents = texts.join("\r");

        // テンプレートに残っていた文字単位の書式（文字スタイル・手で変えたサイズなど）を外す
        var whole = story.texts[0];
        if (noCharStyle) { try { whole.applyCharacterStyle(noCharStyle); } catch (e) {} }

        var paras = story.paragraphs;
        var n = Math.min(paras.length, lines.length);
        for (i = 0; i < n; i++) {
            var st = styles[lines[i].style];
            if (st) paras[i].applyParagraphStyle(st, true);
        }
        try { whole.clearOverrides(OverrideType.ALL); } catch (e) {}

        var shrunk = false;
        if (opt.autoShrink && frame.overflows) shrunk = shrinkToFit(frame, lines, styles, opt);
        return { shrunk: shrunk, overflow: frame.overflows };
    }

    // あふれたときは、各段落スタイル本来のサイズを基準に全体を同じ比率で小さくする。
    // 段落の中でサイズがばらつかず、郵便番号・住所・氏名の大小関係も保たれる。
    function shrinkToFit(frame, lines, styles, opt) {
        var paras = frame.parentStory.paragraphs;
        var n = Math.min(paras.length, lines.length), base = [], maxB = 0, minB = 9999, i, b;
        for (i = 0; i < n; i++) {
            var st = styles[lines[i].style];
            b = st ? st.pointSize : paras[i].pointSize;
            if (typeof b !== "number" || !isFinite(b) || b <= 0) b = 10;
            base.push(b);
            if (b > maxB) maxB = b;
            if (b < minB) minB = b;
        }
        if (n === 0) return false;
        var ratio = 1, step = opt.shrinkStep / maxB, changed = false;
        for (var guard = 0; guard < 400 && frame.overflows; guard++) {
            var next = ratio - step;
            if (minB * next < opt.minPoint) break;
            ratio = next;
            for (i = 0; i < n; i++) paras[i].pointSize = Math.round(base[i] * ratio * 100) / 100;
            changed = true;
        }
        return changed;
    }

    function generate(doc, tmplPage, tmplFrame, records, cols, opt, log, where) {
        where.stage = "準備";
        var styles = {};
        styles[opt.styleZip] = findParagraphStyle(doc, opt.styleZip);
        styles[opt.styleAddr] = findParagraphStyle(doc, opt.styleAddr);
        styles[opt.styleName] = findParagraphStyle(doc, opt.styleName);
        var noCharStyle = null;   // 文字スタイル［なし］
        try { noCharStyle = doc.characterStyles[0]; } catch (e) {}

        tmplFrame.label = opt.frameLabel;

        where.stage = "既存ページの削除";
        // 再実行用：テンプレートページ以外を削除
        if (opt.clearPages) {
            for (var d = doc.pages.length - 1; d >= 0; d--) {
                if (doc.pages[d].id !== tmplPage.id) doc.pages[d].remove();
            }
        }

        // 先にテンプレートを必要数だけ複製してから、まとめて流し込む
        // ページ単体ではなく、テンプレートページのスプレッドを最後のスプレッドの後ろへ複製する
        // （Page.duplicate の基準には Page か Spread しか指定できないため）
        where.stage = "ページの複製";
        var tmplSpread = tmplPage.parent;
        if (tmplSpread.pages.length > 1) {
            throw new Error("1ページ目が見開き（2ページ1組）になっています。\n" +
                "［ファイル］→［ドキュメント設定］で「見開きページ」をオフにしてから実行してください。");
        }
        var pages = [tmplPage];
        for (var i = 1; i < records.length; i++) {
            var sp = tmplSpread.duplicate(LocationOptions.AFTER, doc.spreads.lastItem());
            pages.push(sp.pages[0]);
        }

        var stat = { done: 0, shrunk: 0, overflow: 0 };
        for (i = 0; i < records.length; i++) {
            var rec = records[i];
            var place = "Excel " + rec.rowNo + "行目（" + (i + 1) + "ページ）";
            where.stage = "流し込み " + place;
            var warn = function (msg) { log.push(place + " : " + msg); };

            var frame = (i === 0) ? tmplFrame : findLabeledFrame(pages[i], opt.frameLabel);
            if (!frame) { warn("宛名フレームが見つかりません"); continue; }

            var lines = buildLines(rec.cells, cols, opt, warn);
            var r = fillFrame(frame, lines, styles, noCharStyle, opt);
            if (r.shrunk) { stat.shrunk++; warn("長いため文字サイズを縮小しました"); }
            if (r.overflow) { stat.overflow++; warn("文字があふれています（フレームを広げるか手で調整してください）"); }
            stat.done++;
        }
        return stat;
    }

    // ============================================================
    // ダイアログ
    // ============================================================
    function showDialog(opt) {
        var w = new Window("dialog", SCRIPT_NAME);
        w.orientation = "column";
        w.alignChildren = ["fill", "top"];
        w.spacing = 10;
        w.margins = 16;

        // --- 1. データ
        var p1 = w.add("panel", undefined, "1. 宛名データ");
        p1.alignChildren = ["fill", "top"];
        p1.margins = [12, 18, 12, 10];

        var gF = p1.add("group");
        gF.add("statictext", undefined, "ファイル:");
        var etFile = gF.add("edittext", undefined, "");
        etFile.characters = 40;
        var btBrowse = gF.add("button", undefined, "参照...");

        p1.add("statictext", undefined, "※ Excel は .xlsx をそのまま読みます。Excel で編集中の場合は保存してから実行してください。");

        var gH = p1.add("group");
        gH.add("statictext", undefined, "見出し行:");
        var etHeader = gH.add("edittext", undefined, String(opt.headerRow));
        etHeader.characters = 4;
        gH.add("statictext", undefined, "   CSV/TXTの文字コード:");
        var ddEnc = gH.add("dropdownlist", undefined, ["自動判定", "UTF-8", "Shift_JIS", "UTF-16"]);
        ddEnc.selection = opt.encoding;

        btBrowse.onClick = function () {
            var f = (File.fs === "Windows")
                ? File.openDialog("宛名データを選択", "宛名データ:*.xlsx;*.xlsm;*.xls;*.csv;*.txt;*.tsv,すべてのファイル:*.*")
                : File.openDialog("宛名データを選択");
            if (f) etFile.text = f.fsName;
        };

        // --- 2. 段落スタイル
        var p2 = w.add("panel", undefined, "2. 段落スタイル");
        p2.orientation = "row";
        p2.margins = [12, 18, 12, 10];
        p2.add("statictext", undefined, "郵便番号:");
        var etZ = p2.add("edittext", undefined, opt.styleZip);  etZ.characters = 8;
        p2.add("statictext", undefined, "住所:");
        var etA = p2.add("edittext", undefined, opt.styleAddr); etA.characters = 8;
        p2.add("statictext", undefined, "氏名:");
        var etN = p2.add("edittext", undefined, opt.styleName); etN.characters = 8;

        // --- 3. 組み方
        var p3 = w.add("panel", undefined, "3. 組み方");
        p3.alignChildren = ["left", "top"];
        p3.margins = [12, 18, 12, 10];

        var gZ = p3.add("group");
        gZ.add("statictext", undefined, "郵便番号の前:");
        var etMark = gZ.add("edittext", undefined, opt.zipMark); etMark.characters = 3;
        gZ.add("statictext", undefined, "  〒と番号の間:");
        var ddZipGap = gZ.add("dropdownlist", undefined, ["なし", "半角スペース", "全角スペース"]);
        ddZipGap.selection = opt.zipGap;

        var gN = p3.add("group");
        gN.add("statictext", undefined, "氏名と敬称の間:");
        var ddNameGap = gN.add("dropdownlist", undefined, ["なし", "半角スペース", "全角スペース"]);
        ddNameGap.selection = opt.nameGap;

        var cbBlank = p3.add("checkbox", undefined, "住所と氏名の間に空行を入れる");
        cbBlank.value = opt.blankBeforeName;
        var cbHan = p3.add("checkbox", undefined, "全角英数字を半角にする");
        cbHan.value = opt.toHankaku;
        var cbHy = p3.add("checkbox", undefined, "住所・郵便番号のハイフン類を半角 - に統一する");
        cbHy.value = opt.unifyHyphen;
        var cbHor = p3.add("checkbox", undefined, "宛名フレームを横組みにする");
        cbHor.value = opt.forceHorizontal;

        var gSh = p3.add("group");
        var cbShrink = gSh.add("checkbox", undefined, "あふれたら文字サイズを縮小（最小");
        cbShrink.value = opt.autoShrink;
        var etMin = gSh.add("edittext", undefined, String(opt.minPoint)); etMin.characters = 4;
        gSh.add("statictext", undefined, "pt）");

        // --- 4. ページ
        var p4 = w.add("panel", undefined, "4. ページ");
        p4.alignChildren = ["left", "top"];
        p4.margins = [12, 18, 12, 10];
        var cbClear = p4.add("checkbox", undefined, "生成前に2ページ目以降を削除する（1ページ目をテンプレートとして使用）");
        cbClear.value = opt.clearPages;

        var gB = w.add("group");
        gB.alignment = "right";
        gB.add("button", undefined, "キャンセル", { name: "cancel" });
        gB.add("button", undefined, "流し込み", { name: "ok" });

        if (w.show() !== 1) return null;

        return {
            file: etFile.text,
            headerRow: parseInt(etHeader.text, 10) || 1,
            encoding: ddEnc.selection.index,
            styleZip: trimJ(etZ.text), styleAddr: trimJ(etA.text), styleName: trimJ(etN.text),
            frameLabel: opt.frameLabel,
            zipMark: etMark.text,
            zipGap: ddZipGap.selection.index,
            nameGap: ddNameGap.selection.index,
            blankBeforeName: cbBlank.value,
            toHankaku: cbHan.value,
            unifyHyphen: cbHy.value,
            forceHorizontal: cbHor.value,
            autoShrink: cbShrink.value,
            minPoint: parseFloat(etMin.text) || opt.minPoint,
            shrinkStep: opt.shrinkStep,
            clearPages: cbClear.value
        };
    }

    // ============================================================
    // ログ
    // ============================================================
    function writeLog(dataFile, lines) {
        try {
            var base = dataFile.name.replace(/\.[^.]+$/, "");
            try { base = decodeURI(base); } catch (e0) {}
            var f = new File(dataFile.parent.fsName + "/" + base + "_流し込みログ.txt");
            f.encoding = "UTF-8";
            f.lineFeed = (File.fs === "Windows") ? "Windows" : "Unix";
            f.open("w");
            f.write("\uFEFF");
            for (var i = 0; i < lines.length; i++) f.writeln(lines[i]);
            f.close();
            return f;
        } catch (e) {
            return null;
        }
    }

    // エラーがスクリプトの何行目で起きたか（問い合わせ用）
    function errorWhere(e) {
        var w = [];
        if (e && e.stage) w.push("処理: " + e.stage);
        if (e && e.line) w.push("スクリプト " + e.line + " 行目");
        return w.length ? "\n\n（" + w.join(" / ") + "）" : "";
    }

    // ============================================================
    // メイン
    // ============================================================
    function main() {
        if (app.documents.length === 0) {
            alert("封筒テンプレートのドキュメントを開いてから実行してください。", SCRIPT_NAME);
            return;
        }
        var doc = app.activeDocument;

        if (countMergeFrames(doc.pages[0]) >= 2) {
            alert("このテンプレートは、郵便番号・住所・氏名などのフィールド（<<〜>>）が別々の枠に分かれています。\n\n" +
                  "このスクリプトは1つの宛名枠にまとめて流し込む封筒用です。\n" +
                  "このテンプレートには「Excelからデータ結合.jsx」を使ってください。", SCRIPT_NAME);
            return;
        }

        var opt = showDialog(DEFAULTS);
        if (!opt) return;

        var dataFile = new File(opt.file);
        if (!opt.file || !dataFile.exists) {
            alert("宛名データのファイルが見つかりません。\n" + opt.file, SCRIPT_NAME);
            return;
        }

        // 段落スタイルの存在チェック
        var missing = [];
        var need = [opt.styleZip, opt.styleAddr, opt.styleName];
        for (var s = 0; s < need.length; s++) if (!findParagraphStyle(doc, need[s])) missing.push("「" + need[s] + "」");
        if (missing.length) {
            alert("段落スタイル " + missing.join("・") + " がドキュメントにありません。\n\n" +
                  "ドキュメントにある段落スタイル:\n" + listParagraphStyleNames(doc).join(" / "), SCRIPT_NAME);
            return;
        }

        // テンプレート（1ページ目）と宛名フレーム
        var tmplPage = doc.pages[0];
        var tmplFrame = findTemplateFrame(tmplPage, opt);
        if (!tmplFrame) {
            alert("1ページ目に宛名用のテキストフレームが見つかりません。\n\n" +
                  "宛名フレームを選択してから実行するか、\n" +
                  "スクリプトラベルに「" + opt.frameLabel + "」と入れてください。", SCRIPT_NAME);
            return;
        }
        if (tmplFrame.parentStory.textContainers.length > 1) {
            alert("宛名フレームが他のフレームとスレッドでつながっています。\nスレッドを解除してから実行してください。", SCRIPT_NAME);
            return;
        }

        // データ読み込み
        var rows;
        try {
            rows = readDataFile(dataFile, opt);
        } catch (e) {
            alert("データを読み込めませんでした。\n\n" + e.message + errorWhere(e), SCRIPT_NAME);
            return;
        }
        var hIdx = opt.headerRow - 1;
        if (rows.length <= hIdx) { alert("見出し行が見つかりません。", SCRIPT_NAME); return; }

        var header = rows[hIdx];
        var cols = detectColumns(header);
        if (cols.name.length === 0 || cols.addr.length === 0) {
            alert("見出し行から列を判定できませんでした。\n\n" +
                  "見出し: " + header.join(" | ") + "\n\n" +
                  "氏名（または宛名1〜3）・敬称・〒（郵便番号）・住所（または住所1〜2）\nの見出しが必要です。", SCRIPT_NAME);
            return;
        }

        var records = [];
        for (var r = hIdx + 1; r < rows.length; r++) {
            if (isBlankRow(rows[r])) continue;
            records.push({ rowNo: r + 1, cells: rows[r] });
        }
        if (records.length === 0) { alert("宛名データが0件です。", SCRIPT_NAME); return; }

        var facing = false;
        try { facing = doc.documentPreferences.facingPages; } catch (e) {}

        var msg = "読み込んだ件数 : " + records.length + " 件\n\n" +
                  describeColumns(header, cols) + "\n\n" +
                  records.length + " ページを生成します。よろしいですか？" +
                  (facing ? "\n\n※ 見開きページがオンになっています。封筒では「見開きページ」をオフにすることをおすすめします。" : "");
        if (!confirm(msg, false, SCRIPT_NAME)) return;

        var log = [];
        var stat, where = { stage: "" }, inner = null;
        var t0 = new Date().getTime();
        try {
            app.doScript(function () {
                try {
                    stat = generate(doc, tmplPage, tmplFrame, records, cols, opt, log, where);
                } catch (e1) {
                    // doScript の外では行番号が doScript の行になるため、ここで控えておく
                    inner = { message: e1.message, line: e1.line, stage: where.stage };
                    throw e1;
                }
            }, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, SCRIPT_NAME);
        } catch (e) {
            var shown = inner || e;
            alert("処理中にエラーが発生しました。\n\n" + shown.message + errorWhere(shown) +
                  "\n\n途中まで作られたページは、Ctrl+Z（Mac: ⌘+Z）1回で元に戻せます。", SCRIPT_NAME);
            return;
        }
        var sec = Math.round((new Date().getTime() - t0) / 100) / 10;

        var summary = "完了しました（" + sec + " 秒）\n\n" +
                      "生成 : " + stat.done + " ページ\n" +
                      "文字サイズを縮小 : " + stat.shrunk + " 件\n" +
                      "あふれ : " + stat.overflow + " 件\n" +
                      "要確認 : " + log.length + " 件";
        if (log.length) {
            var lf = writeLog(dataFile, [SCRIPT_NAME + " ログ", "データ: " + dataFile.fsName, "ドキュメント: " + doc.name, ""].concat(log));
            var head = log.slice(0, 12).join("\n") + (log.length > 12 ? "\n…ほか " + (log.length - 12) + " 件" : "");
            summary += "\n\n" + head + (lf ? "\n\nすべての内容はログに保存しました:\n" + lf.fsName : "");
        }
        alert(summary, SCRIPT_NAME);
    }

    main();

})();
