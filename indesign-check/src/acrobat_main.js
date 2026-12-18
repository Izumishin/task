    // ================================================================
    //  Acrobat用：赤字チェック（src/acrobat_main.js）
    //  メニュー「編集 ＞ 赤字チェック」に3つの機能を追加します。
    // ================================================================

    var AK_TOL = 0.3;   // 位置ずれとみなす量（ポイント）

    function akPad(n) { return (n < 10 ? "0" : "") + n; }
    function akNow() {
        var d = new Date();
        return d.getFullYear() + "/" + akPad(d.getMonth() + 1) + "/" + akPad(d.getDate()) +
            " " + akPad(d.getHours()) + ":" + akPad(d.getMinutes());
    }
    function akStamp() {
        var d = new Date();
        return "" + d.getFullYear() + akPad(d.getMonth() + 1) + akPad(d.getDate()) + "-" + akPad(d.getHours()) + akPad(d.getMinutes());
    }

    function akAlert(msg, icon) { app.alert({ cMsg: msg, cTitle: "赤字チェック", nIcon: icon === undefined ? 3 : icon }); }

    // ---------- PDFから文字を取り出す ----------
    function akQuadBox(q) {
        var minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
        for (var i = 0; i < q.length; i++) {
            var a = q[i];
            for (var j = 0; j < a.length; j += 2) {
                if (a[j] < minX) { minX = a[j]; }
                if (a[j] > maxX) { maxX = a[j]; }
                if (a[j + 1] < minY) { minY = a[j + 1]; }
                if (a[j + 1] > maxY) { maxY = a[j + 1]; }
            }
        }
        return { x0: minX, y0: minY, x1: maxX, y1: maxY };
    }

    // 1文字ずつの配列（akNorm 済み）。withBoxes=true なら位置も持つ
    //   { c, p（0始まりのページ）, x0, y0, x1, y1, h（横組みなら true）}
    function akDocChars(doc, withBoxes) {
        var chars = [];
        var n = doc.numPages;
        var thermo = app.thermometer;
        thermo.duration = n;
        thermo.begin();
        try {
            for (var p = 0; p < n; p++) {
                thermo.value = p;
                thermo.text = doc.documentFileName + "：" + (p + 1) + " / " + n + " ページを読み込み中";
                var nw = doc.getPageNumWords(p);
                for (var i = 0; i < nw; i++) {
                    var raw = String(doc.getPageNthWord(p, i, false));
                    if (raw === "") { continue; }
                    var b = null, horiz = true, bw = 0, bh = 0;
                    if (withBoxes) {
                        b = akQuadBox(doc.getPageNthWordQuads(p, i));
                        bw = b.x1 - b.x0; bh = b.y1 - b.y0;
                        horiz = raw.length < 2 || bw >= bh;
                    }
                    var len = raw.length;
                    for (var k = 0; k < len; k++) {
                        var c = akNorm(raw.charAt(k));
                        if (c === "") { continue; }
                        var ch = { c: c, p: p };
                        if (withBoxes) {
                            ch.h = horiz;
                            if (horiz) {
                                ch.x0 = b.x0 + bw * k / len; ch.x1 = b.x0 + bw * (k + 1) / len; ch.y0 = b.y0; ch.y1 = b.y1;
                            } else {
                                ch.y1 = b.y1 - bh * k / len; ch.y0 = b.y1 - bh * (k + 1) / len; ch.x0 = b.x0; ch.x1 = b.x1;
                            }
                        }
                        chars.push(ch);
                    }
                }
            }
        } finally {
            thermo.end();
        }
        return chars;
    }

    function akJoin(chars, from, to) {
        var s = "";
        from = Math.max(0, from); to = Math.min(chars.length - 1, to);
        for (var i = from; i <= to; i++) { s += chars[i].c; }
        return s;
    }

    // 下版チェック用：単語ごと（数字を除いた文字と、左上の位置）
    function akDocWords(doc) {
        var words = [];
        for (var p = 0; p < doc.numPages; p++) {
            var nw = doc.getPageNumWords(p);
            for (var i = 0; i < nw; i++) {
                var t = akNorm(doc.getPageNthWord(p, i, false)).replace(/[0-9]/g, "");
                if (t === "") { continue; }
                var b = akQuadBox(doc.getPageNthWordQuads(p, i));
                words.push({ t: t, p: p, x: b.x0, y: b.y1 });
            }
        }
        return words;
    }

    // ---------- 注釈（赤字）を読み取る ----------
    function akCharsInQuads(chars, page, quads) {
        var first = -1, last = -1;
        for (var q = 0; q < quads.length; q++) {
            var bx = akQuadBox([quads[q]]);
            for (var i = 0; i < chars.length; i++) {
                var c = chars[i];
                if (c.p !== page) { continue; }
                var cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
                if (cx >= bx.x0 - 1 && cx <= bx.x1 + 1 && cy >= bx.y0 - 1 && cy <= bx.y1 + 1) {
                    if (first < 0 || i < first) { first = i; }
                    if (i > last) { last = i; }
                }
            }
        }
        return first < 0 ? null : [first, last];
    }

    // キャレット（挿入の印）の位置 → 何文字目の前に入るか
    function akCaretPos(chars, page, rect) {
        var cx = (rect[0] + rect[2]) / 2, cy = (rect[1] + rect[3]) / 2;
        var best = -1, bestD = 1e9;
        for (var i = 0; i < chars.length; i++) {
            var c = chars[i];
            if (c.p !== page) { continue; }
            var mx = (c.x0 + c.x1) / 2, my = (c.y0 + c.y1) / 2;
            var d = (mx - cx) * (mx - cx) + (my - cy) * (my - cy);
            if (d < bestD) { bestD = d; best = i; }
        }
        if (best < 0) { return -1; }
        var b = chars[best];
        if (b.h) { return cx < (b.x0 + b.x1) / 2 ? best : best + 1; }
        return cy > (b.y0 + b.y1) / 2 ? best : best + 1;
    }

    function akRectDist(r1, r2) {
        var dx = Math.max(0, Math.max(r1[0], r2[0]) - Math.min(r1[2], r2[2]));
        var dy = Math.max(0, Math.max(r1[1], r2[1]) - Math.min(r1[3], r2[3]));
        return Math.sqrt(dx * dx + dy * dy);
    }

    function akNormRect(r) {
        return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
    }

    // 赤字の一覧を作る（chars は赤字PDFの文字・位置つき）
    function akReadInstructions(doc, chars) {
        doc.syncAnnotScan();
        var all = doc.getAnnots() || [];
        var annots = [], byName = {}, i, a;
        for (i = 0; i < all.length; i++) {
            a = all[i];
            if (a.type === "Popup") { continue; }
            annots.push(a);
            if (a.name) { byName[a.name] = a; }
        }
        var used = {};
        var list = [];
        var replies = {};

        function str(v) { return v === undefined || v === null ? "" : String(v); }
        function ctxL(pos) { return akJoin(chars, pos - AK_CTX, pos - 1); }
        function ctxR(pos) { return akJoin(chars, pos, pos + AK_CTX - 1); }

        function addRange(kind, a1, range, N, memo, author) {
            var ins = { kind: kind, page: a1.page + 1, O: "", N: N || "", L: "", R: "", memo: memo || "",
                        author: author || "", s: -1, e: -1, y: 0 };
            if (range) {
                ins.O = akJoin(chars, range[0], range[1]);
                ins.L = ctxL(range[0]);
                ins.R = ctxR(range[1] + 1);
                ins.s = range[0]; ins.e = range[1];
            }
            list.push(ins);
            return ins;
        }

        // 返信（コメントへの返事）は、元の赤字のメモとしてまとめる
        for (i = 0; i < annots.length; i++) {
            a = annots[i];
            var irt = str(a.inReplyTo);
            if (irt && byName[irt] && a.type === "Text" && str(a.intent) !== "Replace") {
                replies[irt] = (replies[irt] ? replies[irt] + " / " : "") + str(a.contents);
                used[a.name] = true;
            }
        }

        // 置換（取り消し線＋キャレットの組）
        for (i = 0; i < annots.length; i++) {
            var c = annots[i];
            if (c.type !== "Caret" || used[c.name]) { continue; }
            var s = null, j;
            for (j = 0; j < annots.length; j++) {
                var x = annots[j];
                if (x.type !== "StrikeOut" || used[x.name] || x.page !== c.page) { continue; }
                if (str(x.inReplyTo) === c.name || str(c.inReplyTo) === x.name) { s = x; break; }
            }
            if (!s && str(c.intent) === "Replace") {
                var bestD = 30;
                for (j = 0; j < annots.length; j++) {
                    var y = annots[j];
                    if (y.type !== "StrikeOut" || used[y.name] || y.page !== c.page) { continue; }
                    var dd = akRectDist(akNormRect(c.rect), akNormRect(y.rect));
                    if (dd < bestD) { bestD = dd; s = y; }
                }
            }
            if (!s) { continue; }
            used[c.name] = true; used[s.name] = true;
            var range = akCharsInQuads(chars, s.page, s.quads || []);
            var O = range ? akJoin(chars, range[0], range[1]) : "";
            var N = str(c.contents);
            var sc = str(s.contents);
            if (N === "" && sc !== "" && akNorm(sc) !== O) { N = sc; }
            var memo = replies[c.name] || replies[s.name] || "";
            addRange("replace", s, range, N, memo, str(c.author || s.author));
        }

        for (i = 0; i < annots.length; i++) {
            a = annots[i];
            if (used[a.name]) { continue; }
            var t = a.type, cont = str(a.contents), memo2 = replies[a.name] || "";
            if (t === "StrikeOut") {
                var r = akCharsInQuads(chars, a.page, a.quads || []);
                var O2 = r ? akJoin(chars, r[0], r[1]) : "";
                if (cont !== "" && akNorm(cont) !== O2 && !akIsDeleteWord(cont)) {
                    addRange("replace", a, r, cont, "取り消し線のメモ欄の文字を「入れる文字」として判定" + (memo2 ? " / " + memo2 : ""), str(a.author));
                } else {
                    addRange("delete", a, r, "", memo2, str(a.author));
                }
            } else if (t === "Caret") {
                var pos = akCaretPos(chars, a.page, akNormRect(a.rect));
                var ins = { kind: "insert", page: a.page + 1, O: "", N: cont, L: "", R: "", memo: memo2,
                            author: str(a.author), s: pos, e: pos - 1 };
                if (pos >= 0) { ins.L = ctxL(pos); ins.R = ctxR(pos); }
                list.push(ins);
            } else if (t === "Highlight" || t === "Underline" || t === "Squiggly") {
                var r3 = akCharsInQuads(chars, a.page, a.quads || []);
                addRange("comment", a, r3, "", cont + (memo2 ? " / " + memo2 : ""), str(a.author));
            } else {
                var oth = { kind: "other", page: a.page + 1, O: "", N: "", L: "", R: "",
                            memo: (t === "Ink" ? "（手書き）" : "") + cont + (memo2 ? " / " + memo2 : ""),
                            author: str(a.author), s: -1, e: -1 };
                list.push(oth);
            }
        }

        // ページ順・位置順に並べる
        for (i = 0; i < list.length; i++) { list[i].seq = i; }
        list.sort(function (p, q) {
            if (p.page !== q.page) { return p.page - q.page; }
            var ps = p.s < 0 ? 1e9 : p.s, qs = q.s < 0 ? 1e9 : q.s;
            return (ps - qs) || (p.seq - q.seq);
        });
        for (i = 0; i < list.length; i++) { list[i].no = i + 1; }
        return list;
    }

    // ---------- HTML（日本語は文字参照にして文字化けを防ぐ） ----------
    function akEsc(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function akAscii(s) {
        return String(s).replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\x00-\x7F]/g, function (c) {
            if (c.length === 2) {
                return "&#" + ((c.charCodeAt(0) - 0xD800) * 0x400 + (c.charCodeAt(1) - 0xDC00) + 0x10000) + ";";
            }
            return "&#" + c.charCodeAt(0) + ";";
        });
    }

    var AK_CSS =
        'body{font-family:"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif;color:#1f2937;margin:0;padding:24px 28px;font-size:14px;line-height:1.6}' +
        'h1{font-size:20px;margin:0 0 4px;color:#1e3a5f}h2{font-size:16px;color:#1e3a5f;margin:22px 0 8px}' +
        '.meta{color:#5b6472;font-size:12.5px;margin-bottom:14px}' +
        '.sum{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}.card{background:#f4f6f9;border-radius:6px;padding:8px 14px}.card b{font-size:18px;margin-left:6px}' +
        '.card.ok{background:#e8f4ec;color:#2f7d4f}.card.ng{background:#fbe9e7;color:#b42318}.card.chk{background:#fbf2dc;color:#8a5800}' +
        '.big{font-size:22px;font-weight:800;padding:12px 16px;border-radius:6px;margin-bottom:12px}.big.ok{background:#e8f4ec;color:#2f7d4f}.big.ng{background:#fbe9e7;color:#b42318}' +
        '.howto{font-size:12.5px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:8px 12px;margin-bottom:12px}' +
        'table{width:100%;border-collapse:collapse}th{background:#1e3a5f;color:#fff;font-weight:600;font-size:12.5px;text-align:left;padding:6px 8px}' +
        'td{border-bottom:1px solid #e5e7eb;padding:7px 8px;vertical-align:top}td.no{width:32px;color:#6b7280;font-size:12px}td.pg{width:44px;font-weight:700}' +
        'td.st{width:96px;font-weight:800;white-space:nowrap}.st-ok{color:#2f7d4f}.st-ng{color:#b42318}.st-chk{color:#a15c00}' +
        'tr.ng td{background:#fff5f4}tr.chk td{background:#fffaf0}' +
        '.k{display:inline-block;font-size:11.5px;font-weight:700;border-radius:3px;padding:0 6px;color:#fff;background:#1e3a5f}' +
        '.note{font-size:12px;color:#5b6472}.ctx{color:#6b7280}' +
        'del{background:#fde2e0;color:#b42318;text-decoration:line-through;text-decoration-thickness:2px}' +
        'ins{background:#dcebfb;color:#0b4f96;text-decoration:none;font-weight:700;border-bottom:2px solid #1d6fb8}' +
        '.empty{padding:16px;text-align:center;color:#2f7d4f;font-weight:700;background:#e8f4ec;border-radius:6px}' +
        '@media print{body{padding:0}}';

    function akHtml(title, body) {
        return akAscii('<!DOCTYPE html>\n<html lang="ja"><head><meta charset="utf-8"><title>' + akEsc(title) +
            '</title><style>' + AK_CSS + '</style></head><body>' + body + '</body></html>');
    }

    var AK_ST = { ok: "○ 反映済み", ng: "× 未反映", chk: "△ 要確認" };

    function akInstrCell(a) {
        var h = "";
        if (a.kind === "replace") {
            h = '<span class="ctx">' + akEsc(a.L) + '</span><del>' + akEsc(a.O) + '</del><ins>' + akEsc(a.N) + '</ins><span class="ctx">' + akEsc(a.R) + '</span>';
        } else if (a.kind === "insert") {
            h = '<span class="ctx">' + akEsc(a.L) + '</span><ins>' + akEsc(a.N) + '</ins><span class="ctx">' + akEsc(a.R) + '</span>';
        } else if (a.kind === "delete") {
            h = '<span class="ctx">' + akEsc(a.L) + '</span><del>' + akEsc(a.O) + '</del><span class="ctx">' + akEsc(a.R) + '</span>';
        } else if (a.O) {
            h = '<span class="ctx">' + akEsc(a.L) + '</span><b>' + akEsc(a.O) + '</b><span class="ctx">' + akEsc(a.R) + '</span>';
        }
        if (a.memo) { h += (h ? '<br>' : '') + '<span class="note">メモ：' + akEsc(a.memo) + '</span>'; }
        return h || '<span class="note">（文字の指定なし）</span>';
    }

    function akInstrTable(list) {
        if (!list.length) { return '<div class="empty">赤字（注釈）はありません</div>'; }
        var rows = [];
        for (var i = 0; i < list.length; i++) {
            var a = list[i], j = a.judge;
            rows.push('<tr class="' + j.st + '"><td class="no">' + a.no + '</td><td class="pg">' + a.page + '</td>' +
                '<td><span class="k">' + akEsc(AK_KIND[a.kind] || a.kind) + '</span></td><td>' + akInstrCell(a) + '</td>' +
                '<td class="st st-' + j.st + '">' + AK_ST[j.st] + (j.note ? '<div class="note">' + akEsc(j.note) + '</div>' : '') + '</td></tr>');
        }
        return '<table><thead><tr><th>No.</th><th>頁</th><th>種類</th><th>赤字の内容（<del>消す</del> <ins>入れる</ins>）</th><th>判定</th></tr></thead><tbody>' +
            rows.join("") + '</tbody></table>';
    }

    // ---------- ファイルの保存・ほかのPDFを開く（特権が必要な処理） ----------
    var akSaveAndOpen = app.trustedFunction(function (fileName, content, launch) {
        app.beginPriv();
        var carrier = app.newDoc();
        try {
            carrier.createDataObject({ cName: fileName, cValue: content, cMIMEType: launch ? "text/html" : "text/plain" });
            carrier.exportDataObject({ cName: fileName, nLaunch: launch ? 1 : 0 });
        } finally {
            carrier.dirty = false;
            carrier.closeDoc(true);
            app.endPriv();
        }
    });

    var akBrowseOpen = app.trustedFunction(function () {
        app.beginPriv();
        try {
            var r = app.browseForDoc({ bSave: false });
            if (!r || !r.cPath) { return null; }
            var d = app.openDoc({ cPath: r.cPath, cFS: r.cFS, bHidden: true });
            return d || null;
        } finally {
            app.endPriv();
        }
    });

    var akCloseDoc = app.trustedFunction(function (d) {
        app.beginPriv();
        try { d.closeDoc(true); } catch (e) {} finally { app.endPriv(); }
    });

    // ================================================================
    //  機能1：赤字の反映チェック（編集側）
    //  赤字PDFを開いた状態で実行 → 再校PDFを選ぶ
    // ================================================================
    var AkajiCheck_reflect = app.trustedFunction(function (doc) {
        app.beginPriv();
        try {
            if (!doc) { akAlert("赤字の入ったPDFを開いてから実行してください。"); return; }
            var chars = akDocChars(doc, true);
            var list = akReadInstructions(doc, chars);
            if (!list.length) { akAlert("このPDFには赤字（注釈）がありません。\n赤字の入ったPDFを開いてから実行してください。"); return; }

            akAlert("次の画面で、修正後のPDF（再校PDFなど）を選んでください。", 3);
            var after = akBrowseOpen();
            if (!after) { return; }
            var afterName = after.documentFileName;
            var aChars = akDocChars(after, false);
            akCloseDoc(after);

            var T = akJoin(aChars, 0, aChars.length - 1);
            var cnt = { ok: 0, ng: 0, chk: 0 }, i;
            for (i = 0; i < list.length; i++) {
                list[i].judge = akJudge(list[i], T);
                cnt[list[i].judge.st]++;
            }

            // 指示にない変更：前後の版の文字を比べ、どの赤字の位置にも当たらない変更
            var bStr = akJoin(chars, 0, chars.length - 1);
            var bt = tokensWithPos(bStr), at = tokensWithPos(T);
            var hs = hunks(bt.t, at.t);
            var extra = [];
            for (i = 0; i < hs.length; i++) {
                var h = hs[i];
                var bs = h.dels.length ? bt.pos[h.dels[0]] : (h.aPos < bt.pos.length ? bt.pos[h.aPos] : bStr.length);
                var be = h.dels.length ? bt.pos[h.dels[h.dels.length - 1]] + bt.t[h.dels[h.dels.length - 1]].length - 1 : bs - 1;
                var hit = false;
                for (var j = 0; j < list.length && !hit; j++) {
                    var a = list[j];
                    if (a.s < 0) { continue; }
                    if (a.s - 3 <= be + 1 && bs - 1 <= a.e + 3) { hit = true; }
                }
                if (hit) { continue; }
                var dTxt = "", iTxt = "", k;
                for (k = 0; k < h.dels.length; k++) { dTxt += bt.t[h.dels[k]]; }
                for (k = 0; k < h.ins.length; k++) { iTxt += at.t[h.ins[k]]; }
                var pg = chars.length ? chars[Math.min(Math.max(bs, 0), chars.length - 1)].p + 1 : 0;
                extra.push({ page: pg, L: akJoin(chars, bs - 10, bs - 1), D: dTxt, I: iTxt, R: akJoin(chars, be + 1, be + 10) });
            }

            var exRows = [];
            for (i = 0; i < extra.length; i++) {
                var x = extra[i];
                exRows.push('<tr class="chk"><td class="no">' + (i + 1) + '</td><td class="pg">' + x.page + '</td><td>' +
                    '<span class="ctx">' + akEsc(x.L) + '</span>' + (x.D ? '<del>' + akEsc(x.D) + '</del>' : '') +
                    (x.I ? '<ins>' + akEsc(x.I) + '</ins>' : '') + '<span class="ctx">' + akEsc(x.R) + '</span></td></tr>');
            }

            var body = '<h1>赤字の反映チェック</h1>' +
                '<div class="meta">赤字PDF：' + akEsc(doc.documentFileName) + '　｜　修正後PDF：' + akEsc(afterName) + '　｜　作成：' + akNow() + '</div>' +
                '<div class="sum"><div class="card">赤字<b>' + list.length + '</b> 件</div>' +
                '<div class="card ok">○ 反映済み<b>' + cnt.ok + '</b></div><div class="card ng">× 未反映<b>' + cnt.ng + '</b></div>' +
                '<div class="card chk">△ 要確認<b>' + cnt.chk + '</b></div><div class="card chk">指示にない変更<b>' + extra.length + '</b></div></div>' +
                '<div class="howto">・<b>× 未反映</b>：修正後のPDFに、直す前の文字が残っています。<br>' +
                '・<b>△ 要確認</b>：手書き・コメント・指示語（トル、改行など）や、まわりも変わった箇所です。目で確認してください。<br>' +
                '・<b>指示にない変更</b>：どの赤字の位置にも当たらない変更です。誤操作や、ノンブル・柱の変化の可能性があります。</div>' +
                '<h2>赤字ごとの判定</h2>' + akInstrTable(list) +
                '<h2>指示にない変更（要確認）</h2>' +
                (extra.length ? '<table><thead><tr><th>No.</th><th>頁</th><th>内容（<del>消えた</del> <ins>増えた</ins>）　※頁は赤字PDFのページ</th></tr></thead><tbody>' +
                    exRows.join("") + '</tbody></table>' : '<div class="empty">指示にない変更は見つかりませんでした</div>');

            akAlert("判定が終わりました。\n\n" +
                "○ 反映済み：" + cnt.ok + "件\n× 未反映：" + cnt.ng + "件\n△ 要確認：" + cnt.chk + "件\n" +
                "指示にない変更：" + extra.length + "件\n\n" +
                "次の画面で結果（HTML）の保存場所を選ぶと、ブラウザで開きます。", 3);
            akSaveAndOpen("akaji_check_" + akStamp() + ".html", akHtml("赤字の反映チェック", body), true);
        } catch (e) {
            akAlert("エラーが発生しました。\n" + e + (e.lineNumber ? "（" + e.lineNumber + "行目）" : ""), 0);
        } finally {
            app.endPriv();
        }
    });

    // ================================================================
    //  機能2：下版前チェック（編集側）
    //  責了PDFを開いた状態で実行 → 下版PDFを選ぶ
    // ================================================================
    var AkajiCheck_kahan = app.trustedFunction(function (doc) {
        app.beginPriv();
        try {
            if (!doc) { akAlert("責了PDFを開いてから実行してください。"); return; }
            akAlert("次の画面で、下版PDF（ノンブルを入れた後のPDF）を選んでください。", 3);
            var after = akBrowseOpen();
            if (!after) { return; }
            var afterName = after.documentFileName;
            var bPages = doc.numPages, aPages = after.numPages;
            var bw = akDocWords(doc), aw = akDocWords(after);
            akCloseDoc(after);

            var bT = [], aT = [], i;
            for (i = 0; i < bw.length; i++) { bT.push(bw[i].t); }
            for (i = 0; i < aw.length; i++) { aT.push(aw[i].t); }
            var ops = diffOps(bT, aT);
            var moved = {}, movedPages = [], textRows = [];
            for (i = 0; i < ops.length; i++) {
                var o = ops[i];
                if (o[0] !== "=") { continue; }
                var b = bw[o[1]], a = aw[o[2]];
                if (b.p !== a.p || Math.abs(b.x - a.x) > AK_TOL || Math.abs(b.y - a.y) > AK_TOL) {
                    if (!moved[b.p]) { moved[b.p] = { n: 0, words: [], dy: (a.y - b.y), dx: (a.x - b.x) }; movedPages.push(b.p); }
                    moved[b.p].n++;
                    if (moved[b.p].words.length < 6) { moved[b.p].words.push(b.t); }
                }
            }
            var hs = hunks(bT, aT);
            for (i = 0; i < hs.length; i++) {
                var h = hs[i], d = [], s = [], k;
                for (k = 0; k < h.dels.length; k++) { d.push(bT[h.dels[k]]); }
                for (k = 0; k < h.ins.length; k++) { s.push(aT[h.ins[k]]); }
                var pi = h.dels.length ? bw[h.dels[0]].p : (h.aPos < bw.length ? bw[h.aPos].p : bPages - 1);
                var lc = h.aPos > 0 ? bT[h.aPos - 1] : "";
                textRows.push('<tr class="ng"><td class="pg">' + (pi + 1) + '</td><td><span class="ctx">' + akEsc(lc) + '</span>' +
                    (d.length ? '<del>' + akEsc(d.join(" ")) + '</del>' : '') + (s.length ? '<ins>' + akEsc(s.join(" ")) + '</ins>' : '') + '</td></tr>');
            }
            var mvRows = [];
            for (i = 0; i < movedPages.length; i++) {
                var m = moved[movedPages[i]];
                mvRows.push('<tr class="ng"><td class="pg">' + (movedPages[i] + 1) + '</td><td>' + m.n + ' 語の位置がずれています（例：' +
                    akEsc(m.words.join("、")) + '）<div class="note">ずれ：横 ' + m.dx.toFixed(1) + 'pt ／ 縦 ' + m.dy.toFixed(1) + 'pt</div></td></tr>');
            }
            var ng = textRows.length + mvRows.length + (bPages !== aPages ? 1 : 0);
            var body = '<h1>下版前チェック</h1>' +
                '<div class="meta">責了PDF：' + akEsc(doc.documentFileName) + '　｜　下版PDF：' + akEsc(afterName) + '　｜　作成：' + akNow() + '</div>' +
                (ng ? '<div class="big ng">× NG：ノンブル以外の変化があります</div>' : '<div class="big ok">○ OK：数字以外の文字と位置は責了PDFと同じです</div>') +
                (bPages !== aPages ? '<div class="big ng">ページ数が変わっています：' + bPages + ' → ' + aPages + '</div>' : '') +
                '<div class="howto">数字（ノンブル）はわざと比較から外しています。ノンブルの正しさは台割と照合してください。<br>' +
                '書式だけの変化（フォント・色など）は、Acrobatの「ファイルを比較」で確認してください。</div>' +
                '<h2>文字の変化</h2>' + (textRows.length ? '<table><thead><tr><th>頁</th><th>内容（<del>消えた</del> <ins>増えた</ins>）</th></tr></thead><tbody>' + textRows.join("") + '</tbody></table>' : '<div class="empty">数字以外の文字の変化はありません</div>') +
                '<h2>位置のずれ（改行の増減・行のずれなど）</h2>' + (mvRows.length ? '<table><thead><tr><th>頁</th><th>内容</th></tr></thead><tbody>' + mvRows.join("") + '</tbody></table>' : '<div class="empty">位置のずれはありません</div>');

            akAlert((ng ? "× NG：ノンブル以外の変化があります。\n\n文字の変化：" + textRows.length + "件\n位置のずれ：" + mvRows.length + "ページ"
                        : "○ OK：数字以外の文字と位置は同じです。") +
                "\n\n次の画面で結果（HTML）の保存場所を選ぶと、ブラウザで開きます。", ng ? 1 : 3);
            akSaveAndOpen("kahan_check_" + akStamp() + ".html", akHtml("下版前チェック", body), true);
        } catch (e) {
            akAlert("エラーが発生しました。\n" + e + (e.lineNumber ? "（" + e.lineNumber + "行目）" : ""), 0);
        } finally {
            app.endPriv();
        }
    });

    // ================================================================
    //  機能3：赤字リストを書き出す（DTP側：InDesignの「2_修正箇所一覧」で読み込む）
    // ================================================================
    var AkajiCheck_export = app.trustedFunction(function (doc) {
        app.beginPriv();
        try {
            if (!doc) { akAlert("赤字の入ったPDFを開いてから実行してください。"); return; }
            var chars = akDocChars(doc, true);
            var list = akReadInstructions(doc, chars);
            if (!list.length) { akAlert("このPDFには赤字（注釈）がありません。"); return; }
            var cnt = {}, i;
            for (i = 0; i < list.length; i++) { cnt[list[i].kind] = (cnt[list[i].kind] || 0) + 1; }
            var detail = [];
            for (var k in AK_KIND) { if (cnt[k]) { detail.push(AK_KIND[k] + "：" + cnt[k] + "件"); } }
            akAlert("赤字を " + list.length + " 件読み取りました。\n" + detail.join("　") + "\n\n" +
                "次の画面で、InDesignファイルの「(ファイル名)_check」フォルダに保存してください。\n" +
                "（ファイル名は akaji_list で始まる名前のままにしてください）", 3);
            akSaveAndOpen("akaji_list_" + akStamp() + ".txt", akSerialize(list, doc.documentFileName, akNow()), false);
        } catch (e) {
            akAlert("エラーが発生しました。\n" + e + (e.lineNumber ? "（" + e.lineNumber + "行目）" : ""), 0);
        } finally {
            app.endPriv();
        }
    });

    // ---------- メニューとボタン ----------
    var akMenuError = "";
    try {
        app.addSubMenu({ cName: "AkajiCheckMenu", cUser: "赤字チェック", cParent: "Edit" });
        app.addMenuItem({ cName: "AkajiCheckReflect", cUser: "赤字の反映チェック（赤字PDFを開いて実行）", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_reflect(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addMenuItem({ cName: "AkajiCheckKahan", cUser: "下版前チェック（責了PDFを開いて実行）", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_kahan(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addMenuItem({ cName: "AkajiCheckExport", cUser: "赤字リストを書き出す（DTP用）", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_export(event.target);", cEnable: "event.rc = (event.target != null);" });
    } catch (e) {
        akMenuError = String(e);
    }
    try {
        app.addToolButton({ cName: "AkajiCheckReflectBtn", cLabel: "赤字反映チェック", cTooltext: "赤字の反映チェック（赤字PDFを開いて実行）",
            cExec: "AkajiCheck_reflect(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addToolButton({ cName: "AkajiCheckKahanBtn", cLabel: "下版前チェック", cTooltext: "下版前チェック（責了PDFを開いて実行）",
            cExec: "AkajiCheck_kahan(event.target);", cEnable: "event.rc = (event.target != null);" });
    } catch (e2) {}
    if (akMenuError) {
        app.alert({ cTitle: "赤字チェック", nIcon: 0,
            cMsg: "AkajiCheck.js は読み込まれましたが、メニューを追加できませんでした。\n担当者にこの文面を伝えてください。\n\n" + akMenuError });
    }
    try { console.println("AkajiCheck.js loaded" + (akMenuError ? " (menu error: " + akMenuError + ")" : "")); } catch (e3) {}
