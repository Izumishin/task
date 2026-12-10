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
 * Excel は InDesign の Excel 読み込み機能で直接読むため、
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
        return s.replace(/^[\s　﻿]+/, "").replace(/[\s　]+$/, "");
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
        return s.replace(/[０-９Ａ-Ｚａ-ｚ]/g, function (m) {
            return String.fromCharCode(m.charCodeAt(0) - 0xFEE0);
        });
    }

    // ハイフンに見える文字を半角ハイフンに統一する。
    // 長音符「ー」は数字・英字に挟まれているときだけ変換し、「コーポ」などのカタカナ語は残す。
    function unifyHyphens(s) {
        s = s.replace(/[－―‐‑‒–—−﹣]/g, "-");
        s = s.replace(/([0-9A-Za-z])[ーｰ](?=[0-9A-Za-z])/g, "$1-");
        return s;
    }

    function normalizeText(v, opt, isAddress) {
        var s = str(v).replace(/[\r\n\t]+/g, " ");
        if (opt.toHankaku) s = toHankakuAlnum(s);
        if (opt.unifyHyphen && isAddress) s = unifyHyphens(s);
        s = trimJ(s);
        s = s.replace(/　{2,}/g, "　").replace(/ {2,}/g, " ");
        return s;
    }

    // 郵便番号を NNN-NNNN に整える。7桁にならないものは元の文字列のまま返して警告対象にする
    function formatZip(v) {
        var s = trimJ(toHankakuAlnum(str(v)));
        s = trimJ(s.replace(/^〒/, ""));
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
    var LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
    var LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
    var DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
    var DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
    var CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

    function huffman(lengths, n) {
        var count = [], symbol = [], offs = [], len, sym;
        for (len = 0; len < 16; len++) count[len] = 0;
        for (sym = 0; sym < n; sym++) count[lengths[sym] || 0]++;
        offs[1] = 0;
        for (len = 1; len < 15; len++) offs[len + 1] = offs[len] + count[len];
        for (sym = 0; sym < n; sym++) if (lengths[sym]) symbol[offs[lengths[sym]]++] = sym;
        return { count: count, symbol: symbol };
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
        var out = [], bitbuf = 0, bitcnt = 0;
        function bits(need) {
            while (bitcnt < need) {
                if (pos >= end) throw new Error("xlsx の圧縮データが途中で切れています。");
                bitbuf |= (src.charCodeAt(pos++) & 255) << bitcnt;
                bitcnt += 8;
            }
            var v = bitbuf & ((1 << need) - 1);
            bitbuf >>>= need;
            bitcnt -= need;
            return v;
        }
        function decode(h) {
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
        var last, type, i, lcode, dcode;
        do {
            last = bits(1);
            type = bits(2);
            if (type === 0) {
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
                var sym = decode(lcode);
                if (sym < 256) { out.push(sym); continue; }
                if (sym === 256) break;
                sym -= 257;
                if (sym >= 29) throw new Error("xlsx の圧縮データが壊れています。");
                var L = LBASE[sym] + bits(LEXT[sym]);
                var ds = decode(dcode);
                if (ds >= 30) throw new Error("xlsx の圧縮データが壊れています。");
                var from = out.length - (DBASE[ds] + bits(DEXT[ds]));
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
            if (chunk.length >= 256) { parts.push(String.fromCharCode.apply(null, chunk)); chunk = []; }
        }
        if (chunk.length) parts.push(String.fromCharCode.apply(null, chunk));
        return parts.join("");
    }

    // ---- XML（シート・共有文字列）の読み取り
    function charFromCode(cp) {
        if (cp > 0xFFFF) { cp -= 0x10000; return String.fromCharCode(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF)); }
        return String.fromCharCode(cp);
    }

    function xmlUnescape(s) {
        return s.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|lt|gt|amp|quot|apos);/g, function (m, e) {
            if (e === "lt") return "<";
            if (e === "gt") return ">";
            if (e === "amp") return "&";
            if (e === "quot") return '"';
            if (e === "apos") return "'";
            if (e.charAt(1) === "x") return charFromCode(parseInt(e.substr(2), 16));
            return charFromCode(parseInt(e.substr(1), 10));
        }).replace(/_x([0-9A-Fa-f]{4})_/g, function (m, h) {
            return String.fromCharCode(parseInt(h, 16));
        });
    }

    // <x:row> のような名前空間の接頭辞を外す
    function stripPrefixes(xml) {
        return xml.replace(/<(\/?)[A-Za-z][A-Za-z0-9]*:/g, "<$1");
    }

    function getAttr(attrs, name) {
        var m = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')").exec(attrs);
        if (!m) return null;
        return xmlUnescape(m[1] !== undefined && m[1] !== "" ? m[1] : (m[2] || ""));
    }

    // <si> や <is> の中の文字列。ふりがな（<rPh>）は除く
    function richText(inner) {
        inner = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
        var t = "", re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m;
        while ((m = re.exec(inner)) !== null) t += m[1];
        return xmlUnescape(t);
    }

    function parseSharedStrings(xml) {
        var list = [];
        if (!xml) return list;
        xml = stripPrefixes(xml);
        var re = /<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g, m;
        while ((m = re.exec(xml)) !== null) list.push(richText(m[1] || ""));
        return list;
    }

    function colIndex(ref) {
        var m = /^\$?([A-Za-z]+)/.exec(ref), n = 0;
        if (!m) return -1;
        var s = m[1].toUpperCase();
        for (var i = 0; i < s.length; i++) n = n * 26 + (s.charCodeAt(i) - 64);
        return n - 1;
    }

    function parseSheet(xml, shared) {
        xml = stripPrefixes(xml);
        var rows = [], rre = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm, nextRow = 0;
        while ((rm = rre.exec(xml)) !== null) {
            var rAttr = getAttr(rm[1], "r");
            var ri = rAttr ? parseInt(rAttr, 10) - 1 : nextRow;
            nextRow = ri + 1;
            var row = [], cre = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, nextCol = 0;
            var body = rm[2] || "";
            while ((cm = cre.exec(body)) !== null) {
                var ref = getAttr(cm[1], "r");
                var ci = ref ? colIndex(ref) : nextCol;
                if (ci < 0) ci = nextCol;
                nextCol = ci + 1;
                var t = getAttr(cm[1], "t") || "", inner = cm[2] || "", val = "";
                if (t === "inlineStr") {
                    var im = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
                    val = im ? richText(im[1]) : "";
                } else {
                    var vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
                    var raw = vm ? xmlUnescape(vm[1]) : "";
                    if (t === "s") { var k = parseInt(raw, 10); val = (k >= 0 && k < shared.length) ? shared[k] : ""; }
                    else if (t === "b") val = (raw === "1") ? "TRUE" : (raw === "0" ? "FALSE" : raw);
                    else val = raw;
                }
                while (row.length < ci) row.push("");
                row[ci] = val;
            }
            rows[ri] = row;
        }
        for (var i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
        return rows;
    }

    function listSheets(bin, entries) {
        var sheets = [];
        var wb = zipReadText(bin, entries, "xl/workbook.xml");
        var rels = zipReadText(bin, entries, "xl/_rels/workbook.xml.rels");
        if (wb && rels) {
            wb = stripPrefixes(wb);
            rels = stripPrefixes(rels);
            var targets = {}, m, re = /<Relationship\b([^>]*?)\/?>/g;
            while ((m = re.exec(rels)) !== null) targets[getAttr(m[1], "Id")] = getAttr(m[1], "Target");
            re = /<sheet\b([^>]*?)\/?>/g;
            while ((m = re.exec(wb)) !== null) {
                var idm = /\s[A-Za-z0-9]+:id\s*=\s*"([^"]*)"/.exec(m[1]);
                var target = idm ? targets[idm[1]] : null;
                if (!target) continue;
                target = target.replace(/\\/g, "/");
                var path = (target.charAt(0) === "/") ? target.substr(1) : "xl/" + target.replace(/^\.\//, "");
                var state = getAttr(m[1], "state") || "visible";
                if (!entries[path.toLowerCase()]) continue;
                sheets.push({ name: getAttr(m[1], "name") || path, path: path, hidden: state !== "visible" });
            }
        }
        if (sheets.length === 0 && entries["xl/worksheets/sheet1.xml"]) {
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

    // chooseSheet(シート一覧) → 選んだシート（表示中のシートが複数あるときだけ呼ぶ）
    function readXlsx(file, chooseSheet) {
        var bin = readBinaryFile(file);
        if (bin.length < 22 || bin.substr(0, 2) !== "PK") {
            throw new Error("xlsx ファイルとして読み取れませんでした。\n" +
                "パスワードで保護されたブックは読めません。保護を解除して保存し直してください。");
        }
        var entries = zipEntries(bin);
        var sheets = listSheets(bin, entries), visible = [];
        for (var i = 0; i < sheets.length; i++) if (!sheets[i].hidden) visible.push(sheets[i]);
        if (visible.length === 0) visible = sheets;
        if (visible.length === 0) throw new Error("ブックにシートが見つかりません。");

        var sheet = visible[0];
        if (visible.length > 1 && chooseSheet) {
            sheet = chooseSheet(visible);
            if (!sheet) throw new Error("シートの選択がキャンセルされました。");
        }
        var shared = parseSharedStrings(zipReadText(bin, entries, "xl/sharedStrings.xml"));
        return parseSheet(zipReadText(bin, entries, sheet.path), shared);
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
        return toHankakuAlnum(trimJ(str(h))).replace(/[\s　]/g, "");
    }

    function detectColumns(header) {
        var cols = { name: [], honor: -1, zip: -1, addr: [] };
        for (var i = 0; i < header.length; i++) {
            var h = normHeader(header[i]);
            if (h === "") continue;
            if (/^(宛名|氏名|名前|会社名|団体名|部署|部署名)[0-9]*$/.test(h)) cols.name.push(i);
            else if (/^敬称$/.test(h)) { if (cols.honor < 0) cols.honor = i; }
            else if (/^(〒|郵便番号|郵便No\.?|ZIP)$/i.test(h)) { if (cols.zip < 0) cols.zip = i; }
            else if (/^(住所|所在地)[0-9]*(行目)?$/.test(h)) cols.addr.push(i);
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
        return /<<[^>]+>>|«[^»]+»|《[^》]+》/.test(s);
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
    function fillFrame(frame, lines, styles, opt) {
        var story = frame.parentStory;
        if (opt.forceHorizontal) {
            try { story.storyPreferences.storyOrientation = StoryHorizontalOrVertical.HORIZONTAL; } catch (e) {}
        }

        var texts = [];
        for (var i = 0; i < lines.length; i++) texts.push(lines[i].text);
        story.contents = texts.join("\r");

        var paras = story.paragraphs;
        var n = Math.min(paras.length, lines.length);
        for (i = 0; i < n; i++) {
            var st = styles[lines[i].style];
            if (st) paras[i].applyParagraphStyle(st, true);
        }

        var shrunk = false;
        if (opt.autoShrink && frame.overflows) shrunk = shrinkToFit(frame, opt);
        return { shrunk: shrunk, overflow: frame.overflows };
    }

    function shrinkToFit(frame, opt) {
        var story = frame.parentStory, changedAny = false;
        for (var guard = 0; guard < 400 && frame.overflows; guard++) {
            var changed = false;
            for (var i = 0; i < story.paragraphs.length; i++) {
                var p = story.paragraphs[i];
                var sz = p.pointSize;
                if (typeof sz !== "number" || !isFinite(sz)) continue;
                var next = Math.round((sz - opt.shrinkStep) * 100) / 100;
                if (next >= opt.minPoint) { p.pointSize = next; changed = true; }
            }
            if (!changed) break;
            changedAny = true;
        }
        return changedAny;
    }

    function generate(doc, tmplPage, tmplFrame, records, cols, opt, log) {
        var styles = {};
        styles[opt.styleZip] = findParagraphStyle(doc, opt.styleZip);
        styles[opt.styleAddr] = findParagraphStyle(doc, opt.styleAddr);
        styles[opt.styleName] = findParagraphStyle(doc, opt.styleName);

        tmplFrame.label = opt.frameLabel;

        // 再実行用：テンプレートページ以外を削除
        if (opt.clearPages) {
            for (var d = doc.pages.length - 1; d >= 0; d--) {
                if (doc.pages[d].id !== tmplPage.id) doc.pages[d].remove();
            }
        }

        // 先にテンプレートを必要数だけ複製してから、まとめて流し込む
        var pages = [tmplPage];
        for (var i = 1; i < records.length; i++) {
            pages.push(tmplPage.duplicate(LocationOptions.AT_END, doc));
        }

        var stat = { done: 0, shrunk: 0, overflow: 0 };
        for (i = 0; i < records.length; i++) {
            var rec = records[i];
            var where = "Excel " + rec.rowNo + "行目（" + (i + 1) + "ページ）";
            var warn = function (msg) { log.push(where + " : " + msg); };

            var frame = (i === 0) ? tmplFrame : findLabeledFrame(pages[i], opt.frameLabel);
            if (!frame) { warn("宛名フレームが見つかりません"); continue; }

            var lines = buildLines(rec.cells, cols, opt, warn);
            var r = fillFrame(frame, lines, styles, opt);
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
            var f = new File(dataFile.parent.fsName + "/" + base + "_流し込みログ.txt");
            f.encoding = "UTF-8";
            f.lineFeed = (File.fs === "Windows") ? "Windows" : "Unix";
            f.open("w");
            f.write("﻿");
            for (var i = 0; i < lines.length; i++) f.writeln(lines[i]);
            f.close();
            return f;
        } catch (e) {
            return null;
        }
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
            alert("データを読み込めませんでした。\n\n" + e.message, SCRIPT_NAME);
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
        var stat;
        var t0 = new Date().getTime();
        try {
            app.doScript(function () {
                stat = generate(doc, tmplPage, tmplFrame, records, cols, opt, log);
            }, ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, SCRIPT_NAME);
        } catch (e) {
            alert("処理中にエラーが発生しました。\n\n" + e.message + (e.line ? "（" + e.line + "行目）" : ""), SCRIPT_NAME);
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
