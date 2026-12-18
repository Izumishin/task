#target indesign
/*
  2_修正箇所一覧.jsx
  赤字修正（初校・再校など）のあとに実行します。変わった箇所をページ順の一覧（HTML）にして、ブラウザで開きます。
  ※このファイルは build.js で自動生成しています。直すときは src/ を編集してください。
*/

(function () {

    // ================================================================
    //  共通処理（src/common.js）
    //  ※このブロックは build.js で各スクリプトに埋め込まれます。
    //    直接 .jsx を直さず、src/ を直して node build.js を実行してください。
    // ================================================================

    var SNAP_VERSION = "v2";

    function stripDigits(s) {
        return String(s).replace(/[0-9\uFF10-\uFF19]/g, "");
    }

    function enc(s) {
        try { return encodeURIComponent(s); } catch (e) { return ""; }
    }

    function dec(s) {
        try { return decodeURIComponent(s); } catch (e) { return ""; }
    }

    function roundBounds(b) {
        var r = [];
        for (var i = 0; i < b.length; i++) {
            r.push(Math.round(b[i] * 1000) / 1000);
        }
        return r.join(",");
    }

    function itemLabel(it) {
        var name = "";
        try { name = it.constructor.name; } catch (e) {}
        try {
            if (name === "TextFrame") {
                var c = String(it.contents).replace(/[\r\n\t]/g, " ");
                if (c.length > 15) { c = c.substr(0, 15) + "…"; }
                name += "「" + c + "」";
            }
        } catch (e2) {}
        return name;
    }

    function isAnchored(it) {
        try { return it.parent && it.parent.constructor.name === "Character"; } catch (e) {}
        return false;
    }

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function nowText() {
        var d = new Date();
        return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) +
            " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }

    function stampText() {
        var d = new Date();
        return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
            "-" + pad(d.getHours()) + pad(d.getMinutes());
    }

    function userName() {
        return $.getenv("USER") || $.getenv("USERNAME") || "";
    }

    function writeText(file, str, mode) {
        file.encoding = "UTF-8";
        file.open(mode || "w");
        file.write(str);
        file.close();
    }

    function readText(file) {
        file.encoding = "UTF-8";
        file.open("r");
        var s = file.read();
        file.close();
        return s;
    }

    function getPreset() {
        var names = ["[高品質印刷]", "[High Quality Print]"];
        for (var i = 0; i < names.length; i++) {
            var p = app.pdfExportPresets.itemByName(names[i]);
            if (p.isValid) { return p; }
        }
        return app.pdfExportPresets[0];
    }

    function exportPdf(doc, file) {
        var prefs = app.pdfExportPreferences;
        var oldView = prefs.viewPDF;
        var oldRange = prefs.pageRange;
        try {
            prefs.viewPDF = false;
            prefs.pageRange = PageRange.ALL_PAGES;
            doc.exportFile(ExportFormat.PDF_TYPE, file, false, getPreset());
        } finally {
            prefs.viewPDF = oldView;
            prefs.pageRange = oldRange;
        }
    }

    function checkFolder(doc) {
        var base = doc.name.replace(/\.indd$/i, "");
        var f = new Folder(doc.filePath.fsName + "/" + base + "_check");
        if (!f.exists) { f.create(); }
        return f;
    }

    function appendLog(folder, kind, result) {
        writeText(new File(folder.fsName + "/check_log.txt"),
            nowText() + "\t" + kind + "\t" + userName() + "\t" + result + "\n", "a");
    }

    function openDocOrAlert() {
        if (app.documents.length === 0) {
            alert("ドキュメントが開かれていません。INDDファイルを開いてから実行してください。");
            return null;
        }
        var doc = app.activeDocument;
        if (!doc.saved) {
            alert("このドキュメントはまだ保存されていません。\n一度保存してから実行してください。");
            return null;
        }
        return doc;
    }

    // ---------- テキストの取り出し ----------
    // main  : 本文テキスト（段落は \r 区切り）
    // cells : 表のセルの文字（1セル1要素）
    // fns   : 脚注の文字（1脚注1要素）
    // withRefs=true のときは、ページを調べるための参照も持たせる
    function collectStory(s, withRefs) {
        var r = { id: String(s.id), paras: s.paragraphs.length,
                  main: String(s.contents), cells: [], fns: [] };
        if (withRefs) { r.story = s; r.cellRefs = []; r.fnRefs = []; }
        var i, j;
        try {
            var tbls = s.tables;
            for (i = 0; i < tbls.length; i++) {
                var cells = tbls[i].cells;
                for (j = 0; j < cells.length; j++) {
                    r.cells.push(String(cells[j].contents));
                    if (withRefs) { r.cellRefs.push({ cell: cells[j], table: tbls[i] }); }
                }
            }
        } catch (e) {}
        try {
            var fns = s.footnotes;
            for (i = 0; i < fns.length; i++) {
                r.fns.push(String(fns[i].texts[0].contents));
                if (withRefs) { r.fnRefs.push(fns[i]); }
            }
        } catch (e2) {}
        return r;
    }

    function collectItem(it) {
        var b;
        try { b = it.geometricBounds; } catch (e) { return null; }
        var pg = "";
        try { if (it.parentPage) { pg = it.parentPage.name; } } catch (e2) {}
        return { id: String(it.id), bounds: roundBounds(b), page: pg,
                 label: itemLabel(it), anchored: isAnchored(it) };
    }

    function joinList(a) {
        var r = [];
        for (var i = 0; i < a.length; i++) { r.push(enc(a[i])); }
        return r.join(",");
    }

    function splitList(s, n) {
        var r = [];
        if (n === 0) { return r; }
        var p = String(s).split(",");
        for (var i = 0; i < p.length; i++) { r.push(dec(p[i])); }
        return r;
    }

    // ---------- スナップショット（記録ファイル） ----------
    function snapshotText(doc) {
        var lines = ["META\t" + SNAP_VERSION + "\t" + enc(doc.name) + "\t" + enc(nowText())];
        var i;
        var stories = doc.stories;
        for (i = 0; i < stories.length; i++) {
            var st = collectStory(stories[i], false);
            lines.push(["STORY", st.id, st.paras, st.cells.length, st.fns.length,
                enc(st.main), joinList(st.cells), joinList(st.fns)].join("\t"));
        }
        var items = doc.allPageItems;
        for (i = 0; i < items.length; i++) {
            var it = collectItem(items[i]);
            if (!it) { continue; }
            lines.push(["ITEM", it.id, it.bounds, enc(it.page), enc(it.label),
                it.anchored ? "1" : "0"].join("\t"));
        }
        return lines.join("\n");
    }

    function parseSnapshot(str) {
        var res = { version: "v1", stories: {}, storyIds: [], items: {}, itemIds: [], meta: null };
        var lines = String(str).split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var c = lines[i].split("\t");
            if (c[0] === "META") {
                if (c[1] === SNAP_VERSION) {
                    res.version = SNAP_VERSION;
                    res.meta = { name: dec(c[2] || ""), date: dec(c[3] || "") };
                } else {
                    res.meta = { name: dec(c[1] || ""), date: dec(c[2] || "") };
                }
            } else if (c[0] === "STORY") {
                if (res.version === SNAP_VERSION) {
                    var nc = Number(c[3]), nf = Number(c[4]);
                    res.stories[c[1]] = { id: c[1], paras: Number(c[2]), main: dec(c[5] || ""),
                        cells: splitList(c[6] || "", nc), fns: splitList(c[7] || "", nf) };
                } else {
                    // 旧形式：数字を抜いた文字だけを記録していた
                    res.stories[c[1]] = { id: c[1], paras: Number(c[2]), legacy: dec(c[3] || "") };
                }
                res.storyIds.push(c[1]);
            } else if (c[0] === "ITEM") {
                res.items[c[1]] = { id: c[1], bounds: c[2], page: dec(c[3] || ""),
                    label: dec(c[4] || ""), anchored: c[5] === "1" };
                res.itemIds.push(c[1]);
            }
        }
        return res;
    }

    function liveState(doc) {
        var res = { stories: {}, storyIds: [], items: {}, itemIds: [] };
        var i;
        var stories = doc.stories;
        for (i = 0; i < stories.length; i++) {
            var st = collectStory(stories[i], true);
            res.stories[st.id] = st;
            res.storyIds.push(st.id);
        }
        var items = doc.allPageItems;
        for (i = 0; i < items.length; i++) {
            var it = collectItem(items[i]);
            if (!it) { continue; }
            res.items[it.id] = it;
            res.itemIds.push(it.id);
        }
        return res;
    }

    // 数字を除いた比較用の文字列（旧形式の記録とも比べられる形）
    function compareText(st, withFootnotes) {
        if (st.legacy !== undefined) { return st.legacy; }
        var t = st.main;
        for (var i = 0; i < st.cells.length; i++) { t += "\u0001" + st.cells[i]; }
        if (withFootnotes) {
            for (var j = 0; j < st.fns.length; j++) { t += "\u0002" + st.fns[j]; }
        }
        return stripDigits(t);
    }

    // オブジェクトの変化（アンカー付きオブジェクトは文字と一緒に動くので位置は見ない）
    function compareItems(before, after) {
        var res = { removed: [], moved: [], added: [] };
        var i, id, b, a;
        for (i = 0; i < before.itemIds.length; i++) {
            id = before.itemIds[i];
            b = before.items[id];
            a = after.items[id];
            if (!a) {
                if (!b.anchored) { res.removed.push(b); }
            } else if (!b.anchored && !a.anchored && a.bounds !== b.bounds) {
                res.moved.push(b);
            }
        }
        for (i = 0; i < after.itemIds.length; i++) {
            id = after.itemIds[i];
            if (!before.items[id] && !after.items[id].anchored) { res.added.push(after.items[id]); }
        }
        return res;
    }

    function pageText(p) {
        return p ? "（" + p + "ページ）" : "（ページ外/マスター）";
    }

    // ================================================================
    //  2_修正箇所一覧：作業前と作業後で変わった箇所を一覧にする（赤字修正用）
    // ================================================================

    var MAX_D = 1500;   // 差分計算の上限（超えたら大まかな表示に切り替える）
    var CTX = 24;       // 変更箇所の前後に見せる文字数

    // ---------- 差分計算（Myers法） ----------
    // a, b：配列または文字列。戻り値：[['=',i,j] / ['-',i] / ['+',j] ...]（前から順）
    function myers(a, b, maxD) {
        var n = a.length, m = b.length, max = n + m;
        var v = { "1": 0 };
        var trace = [];
        var d, k, x, y, key;
        for (d = 0; d <= max; d++) {
            if (d > maxD) { return null; }
            var copy = {};
            for (key in v) { copy[key] = v[key]; }
            trace.push(copy);
            for (k = -d; k <= d; k += 2) {
                if (k === -d || (k !== d && v[k - 1] < v[k + 1])) { x = v[k + 1]; } else { x = v[k - 1] + 1; }
                y = x - k;
                while (x < n && y < m && a[x] === b[y]) { x++; y++; }
                v[k] = x;
                if (x >= n && y >= m) { return backtrack(trace, n, m, d); }
            }
        }
        return null;
    }

    function backtrack(trace, n, m, D) {
        var ops = [];
        var x = n, y = m;
        for (var d = D; d >= 0; d--) {
            var v = trace[d];
            var k = x - y;
            var pk = (k === -d || (k !== d && v[k - 1] < v[k + 1])) ? k + 1 : k - 1;
            var px = v[pk];
            var py = px - pk;
            while (x > px && y > py) { ops.push(["=", x - 1, y - 1]); x--; y--; }
            if (d > 0) {
                if (x === px) { ops.push(["+", y - 1]); } else { ops.push(["-", x - 1]); }
            }
            x = px; y = py;
        }
        ops.reverse();
        return ops;
    }

    function itemAt(a, i) { return typeof a === "string" ? a.charAt(i) : a[i]; }

    // 先頭と末尾の共通部分を除いてから差分を取る（速くするため）
    function diffOps(a, b) {
        var n = a.length, m = b.length;
        var s = 0;
        while (s < n && s < m && itemAt(a, s) === itemAt(b, s)) { s++; }
        var e = 0;
        while (e < n - s && e < m - s && itemAt(a, n - 1 - e) === itemAt(b, m - 1 - e)) { e++; }
        var am = typeof a === "string" ? a.substring(s, n - e) : a.slice(s, n - e);
        var bm = typeof b === "string" ? b.substring(s, m - e) : b.slice(s, m - e);
        if (typeof am === "string") { am = am.split(""); bm = bm.split(""); }
        var ops = myers(am, bm, MAX_D);
        var res = [], i;
        for (i = 0; i < s; i++) { res.push(["=", i, i]); }
        if (ops === null) {
            for (i = 0; i < am.length; i++) { res.push(["-", s + i]); }
            for (i = 0; i < bm.length; i++) { res.push(["+", s + i]); }
        } else {
            for (i = 0; i < ops.length; i++) {
                var o = ops[i];
                if (o[0] === "=") { res.push(["=", o[1] + s, o[2] + s]); }
                else if (o[0] === "-") { res.push(["-", o[1] + s]); }
                else { res.push(["+", o[1] + s]); }
            }
        }
        for (i = 0; i < e; i++) { res.push(["=", n - e + i, m - e + i]); }
        return res;
    }

    // 段落（またはセル・脚注）単位の変更のかたまりを作る
    function hunks(a, b) {
        var ops = diffOps(a, b);
        var res = [];
        var cur = null;
        var y = 0;
        for (var i = 0; i < ops.length; i++) {
            var o = ops[i];
            if (o[0] === "=") {
                if (cur) { res.push(cur); cur = null; }
                y = o[2] + 1;
            } else {
                if (!cur) { cur = { dels: [], ins: [], bPos: y }; }
                if (o[0] === "-") { cur.dels.push(o[1]); } else { cur.ins.push(o[1]); y = o[1] + 1; }
            }
        }
        if (cur) { res.push(cur); }
        return res;
    }

    // ---------- 表示用 HTML ----------
    function esc(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    function vis(s) {
        return esc(s)
            .replace(/\r/g, '<span class="pm">¶</span>')
            .replace(/\n/g, '<span class="pm">¶</span>')
            .replace(/\t/g, '<span class="pm">→</span>')
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFEFF]/g, '<span class="pm">◆</span>');
    }

    // 数字のかたまり・英単語は1単位、それ以外は1文字ずつに分ける
    function tokens(s) {
        return String(s).match(/[0-9\uFF10-\uFF19.,]+|[A-Za-z\uFF21-\uFF3A\uFF41-\uFF5A]+|[\s\S]/g) || [];
    }

    // 文字単位の差分を「前」「後」の2行のHTMLにする
    function charDiffHtml(s1, s2) {
        var t1 = tokens(s1), t2 = tokens(s2);
        var ops = diffOps(t1, t2);
        var raw = [];
        var i;
        for (i = 0; i < ops.length; i++) {
            var o = ops[i];
            var t = o[0];
            var ch = t === "+" ? t2[o[1]] : t1[o[1]];
            if (raw.length && raw[raw.length - 1].t === t) { raw[raw.length - 1].s += ch; }
            else { raw.push({ t: t, s: ch }); }
        }
        // 変更にはさまれた2文字以下の共通部分は、変更に含めて読みやすくする
        for (i = 1; i < raw.length - 1; i++) {
            if (raw[i].t === "=" && raw[i].s.length <= 2 && raw[i - 1].t !== "=" && raw[i + 1].t !== "=") {
                raw[i].t = "~";
            }
        }
        var segs = [];
        var dBuf = "", iBuf = "";
        function flush() {
            if (dBuf) { segs.push({ t: "-", s: dBuf }); }
            if (iBuf) { segs.push({ t: "+", s: iBuf }); }
            dBuf = ""; iBuf = "";
        }
        for (i = 0; i < raw.length; i++) {
            var r = raw[i];
            if (r.t === "=") { flush(); segs.push(r); }
            else if (r.t === "-") { dBuf += r.s; }
            else if (r.t === "+") { iBuf += r.s; }
            else { dBuf += r.s; iBuf += r.s; }
        }
        flush();
        var bh = "", ah = "";
        for (var j = 0; j < segs.length; j++) {
            var sg = segs[j];
            if (sg.t === "=") {
                var s = sg.s;
                var first = j === 0, last = j === segs.length - 1;
                if (first && last) {
                    // 変更なし（ここには来ない想定）
                } else if (first && s.length > CTX) {
                    s = "…" + s.substr(s.length - CTX);
                } else if (last && s.length > CTX) {
                    s = s.substr(0, CTX) + "…";
                } else if (!first && !last && s.length > CTX * 2 + 4) {
                    s = s.substr(0, CTX) + "　…　" + s.substr(s.length - CTX);
                }
                bh += vis(s); ah += vis(s);
            } else if (sg.t === "-") {
                bh += '<del>' + vis(sg.s) + '</del>';
            } else {
                ah += '<ins>' + vis(sg.s) + '</ins>';
            }
        }
        return { b: bh, a: ah };
    }

    function wholeHtml(s, tag) {
        var t = s.length > 200 ? s.substr(0, 200) + "…" : s;
        if (t === "") { return '<' + tag + '><span class="pm">（空の段落）</span></' + tag + '>'; }
        return '<' + tag + '>' + vis(t) + '</' + tag + '>';
    }

    // ---------- ページを調べる ----------
    function pageOf(textObj) {
        try {
            var tf = textObj.parentTextFrames;
            if (!tf || tf.length === 0) { return { name: "オーバーセット", off: 99990 }; }
            var pg = tf[0].parentPage;
            if (!pg) { return { name: "ページ外", off: 99980 }; }
            return { name: pg.name, off: pg.documentOffset };
        } catch (e) {}
        return { name: "?", off: 99999 };
    }

    function unitPage(live, kind, idx) {
        try {
            if (kind === "main") {
                var ps = live.story.paragraphs;
                if (idx >= ps.length) { idx = ps.length - 1; }
                if (idx < 0) { idx = 0; }
                return pageOf(ps[idx]);
            }
            if (kind === "cells") {
                var list = live.cellRefs;
                if (idx >= list.length) { idx = list.length - 1; }
                if (idx < 0) { return { name: "?", off: 99999 }; }
                var p = pageOf(list[idx].cell.texts[0]);
                if (p.name === "?" || p.name === "オーバーセット") { p = pageOf(list[idx].table.storyOffset); }
                return p;
            }
            if (kind === "fns") {
                var fl = live.fnRefs;
                if (idx >= fl.length) { idx = fl.length - 1; }
                if (idx < 0) { return { name: "?", off: 99999 }; }
                return pageOf(fl[idx].storyOffset);
            }
        } catch (e) {}
        return { name: "?", off: 99999 };
    }

    // ---------- 比較して一覧を作る ----------
    var KIND_LABEL = { main: "", cells: "表", fns: "脚注" };
    var BREAK_LABEL = { main: "改行の増減", cells: "セル数の増減", fns: "脚注数の増減" };

    function unitsOf(st, kind) {
        if (kind === "main") { return st.main.split("\r"); }
        return st[kind];
    }

    function diffStory(b, a, out) {
        var kinds = ["main", "cells", "fns"];
        for (var q = 0; q < kinds.length; q++) {
            var kind = kinds[q];
            var bu = unitsOf(b, kind), au = unitsOf(a, kind);
            if (bu.join("\r") === au.join("\r") && bu.length === au.length) { continue; }
            var hs = hunks(bu, au);
            for (var h = 0; h < hs.length; h++) {
                var hk = hs[h];
                var pg, html, i;
                if (hk.dels.length > 0 && hk.dels.length === hk.ins.length) {
                    for (i = 0; i < hk.dels.length; i++) {
                        html = charDiffHtml(bu[hk.dels[i]], au[hk.ins[i]]);
                        pg = unitPage(a, kind, hk.ins[i]);
                        out.push({ type: "修正", tag: KIND_LABEL[kind], warn: "", page: pg, b: html.b, a: html.a });
                    }
                } else if (hk.dels.length > 0 && hk.ins.length > 0) {
                    var bs = [], as = [];
                    for (i = 0; i < hk.dels.length; i++) { bs.push(bu[hk.dels[i]]); }
                    for (i = 0; i < hk.ins.length; i++) { as.push(au[hk.ins[i]]); }
                    html = charDiffHtml(bs.join("\r"), as.join("\r"));
                    pg = unitPage(a, kind, hk.ins[0]);
                    out.push({ type: "修正", tag: KIND_LABEL[kind],
                        warn: BREAK_LABEL[kind] + "（" + hk.dels.length + "→" + hk.ins.length + "）",
                        page: pg, b: html.b, a: html.a });
                } else if (hk.dels.length > 0) {
                    var ds = [];
                    for (i = 0; i < hk.dels.length; i++) { ds.push(bu[hk.dels[i]]); }
                    pg = unitPage(a, kind, hk.bPos);
                    out.push({ type: "削除", tag: KIND_LABEL[kind],
                        warn: BREAK_LABEL[kind] + "（" + hk.dels.length + "減）",
                        page: pg, b: wholeHtml(ds.join("\r"), "del"), a: '<span class="pm">（なし）</span>' });
                } else {
                    var is = [];
                    for (i = 0; i < hk.ins.length; i++) { is.push(au[hk.ins[i]]); }
                    pg = unitPage(a, kind, hk.ins[0]);
                    out.push({ type: "追加", tag: KIND_LABEL[kind],
                        warn: BREAK_LABEL[kind] + "（" + hk.ins.length + "増）",
                        page: pg, b: '<span class="pm">（なし）</span>', a: wholeHtml(is.join("\r"), "ins") });
                }
            }
        }
    }

    function buildEntries(before, after) {
        var out = [];
        var i, id;
        for (i = 0; i < before.storyIds.length; i++) {
            id = before.storyIds[i];
            var b = before.stories[id];
            var a = after.stories[id];
            if (!a) {
                out.push({ type: "削除", tag: "テキスト枠", warn: "テキストごと削除",
                    page: { name: "?", off: 99999 }, b: wholeHtml(b.main, "del"), a: '<span class="pm">（なし）</span>' });
                continue;
            }
            diffStory(b, a, out);
        }
        for (i = 0; i < after.storyIds.length; i++) {
            id = after.storyIds[i];
            if (!before.stories[id]) {
                var st = after.stories[id];
                out.push({ type: "追加", tag: "テキスト枠", warn: "",
                    page: pageOf(st.story.insertionPoints[0]),
                    b: '<span class="pm">（なし）</span>', a: wholeHtml(st.main, "ins") });
            }
        }
        for (i = 0; i < out.length; i++) { out[i].seq = i; }
        out.sort(function (x, y) { return (x.page.off - y.page.off) || (x.seq - y.seq); });
        return out;
    }

    function buildHtml(docName, beforeDate, entries, items) {
        var warnCount = 0, i;
        for (i = 0; i < entries.length; i++) { if (entries[i].warn) { warnCount++; } }
        var objCount = items.removed.length + items.moved.length + items.added.length;

        var rows = [];
        for (i = 0; i < entries.length; i++) {
            var e = entries[i];
            rows.push('<tr class="row' + (e.warn ? ' warn' : '') + '">' +
                '<td class="ck"><input type="checkbox" data-i="' + i + '"></td>' +
                '<td class="no">' + (i + 1) + '</td>' +
                '<td class="pg">' + esc(e.page.name) + '</td>' +
                '<td class="ty"><span class="t t-' + esc(e.type) + '">' + esc(e.type) + '</span>' +
                (e.tag ? '<span class="tag">' + esc(e.tag) + '</span>' : '') +
                (e.warn ? '<div class="w">⚠ ' + esc(e.warn) + '</div>' : '') + '</td>' +
                '<td class="tx"><div class="l"><span class="lb">前</span><span class="c">' + e.b + '</span></div>' +
                '<div class="l"><span class="lb">後</span><span class="c">' + e.a + '</span></div></td>' +
                '</tr>');
        }

        var objRows = [];
        function objRow(kind, it) {
            objRows.push('<li><b>' + kind + '</b>：' + esc(it.label) + ' ' + esc(pageText(it.page)) + '</li>');
        }
        for (i = 0; i < items.removed.length; i++) { objRow("削除", items.removed[i]); }
        for (i = 0; i < items.moved.length; i++) { objRow("位置・サイズの変化", items.moved[i]); }
        for (i = 0; i < items.added.length; i++) { objRow("追加", items.added[i]); }

        var key = "diffcheck:" + docName + ":" + beforeDate + ":" + nowText();

        return '<!DOCTYPE html>\n<html lang="ja"><head><meta charset="utf-8">' +
            '<title>修正箇所一覧 ' + esc(docName) + '</title>' +
            '<style>' +
            'body{font-family:"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo",sans-serif;color:#1f2937;margin:0;padding:24px 28px;font-size:14px;line-height:1.6}' +
            'h1{font-size:20px;margin:0 0 4px;color:#1e3a5f}' +
            '.meta{color:#5b6472;font-size:12.5px;margin-bottom:14px}' +
            '.sum{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px}' +
            '.card{background:#f4f6f9;border-radius:6px;padding:8px 14px}' +
            '.card b{font-size:18px;margin-left:6px}' +
            '.card.warn{background:#fbf2dc;color:#8a5800}' +
            '.card.prog{background:#e6edf5;color:#1e3a5f}' +
            '.howto{font-size:12.5px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:6px;padding:8px 12px;margin-bottom:12px}' +
            '.legend{font-size:12px;color:#5b6472;margin-bottom:10px}' +
            '.bar{margin-bottom:10px;font-size:13px}' +
            'table{width:100%;border-collapse:collapse}' +
            'th{background:#1e3a5f;color:#fff;font-weight:600;font-size:12.5px;text-align:left;padding:6px 8px;position:sticky;top:0}' +
            'td{border-bottom:1px solid #e5e7eb;padding:7px 8px;vertical-align:top}' +
            'tr.warn td{background:#fffaf0}' +
            'tr.done td{opacity:.45}' +
            'td.ck{width:26px;text-align:center}td.ck input{width:17px;height:17px}' +
            'td.no{width:32px;color:#6b7280;font-size:12px}' +
            'td.pg{width:46px;font-weight:700;white-space:nowrap}' +
            'td.ty{width:120px}' +
            '.t{display:inline-block;font-size:11.5px;font-weight:700;border-radius:3px;padding:0 6px;color:#fff}' +
            '.t-修正{background:#1e3a5f}.t-追加{background:#1d6fb8}.t-削除{background:#b42318}' +
            '.tag{display:inline-block;font-size:11px;border:1px solid #cbd2da;border-radius:3px;padding:0 5px;margin-left:4px;color:#5b6472}' +
            '.w{color:#a15c00;font-size:11.5px;font-weight:700;margin-top:3px}' +
            '.l{display:flex;gap:8px;margin:1px 0}.lb{flex:none;font-size:11px;color:#fff;background:#9aa3ae;border-radius:3px;padding:0 5px;height:18px;line-height:18px;margin-top:2px}' +
            '.l+.l .lb{background:#5b6472}' +
            '.c{word-break:break-all}' +
            'del{background:#fde2e0;color:#b42318;text-decoration:line-through;text-decoration-thickness:2px}' +
            'ins{background:#dcebfb;color:#0b4f96;text-decoration:none;font-weight:700;border-bottom:2px solid #1d6fb8}' +
            '.pm{color:#9aa3ae;font-weight:400}' +
            'del .pm{color:#b42318;font-weight:700}ins .pm{color:#0b4f96;font-weight:700}' +
            'h2{font-size:16px;color:#1e3a5f;margin:22px 0 6px}' +
            '.empty{padding:30px;text-align:center;color:#2f7d4f;font-weight:700;background:#e8f4ec;border-radius:6px}' +
            '@media print{.bar,.howto{display:none}th{position:static}body{padding:0}}' +
            '</style></head><body>' +
            '<h1>修正箇所一覧</h1>' +
            '<div class="meta">' + esc(docName) + '　｜　作業前の記録：' + esc(beforeDate) + '　｜　一覧の作成：' + esc(nowText()) + '</div>' +
            '<div class="sum">' +
            '<div class="card">変更箇所<b>' + entries.length + '</b> 件</div>' +
            '<div class="card warn">⚠ 改行・脚注・セル数の増減<b>' + warnCount + '</b> 件</div>' +
            '<div class="card">オブジェクトの変化<b>' + objCount + '</b> 件</div>' +
            '<div class="card prog">照合済み<b id="done">0</b> / ' + entries.length + '</div>' +
            '</div>' +
            '<div class="howto"><b>使い方：</b>赤字を見ながら、1件ずつ「指示どおりか」を確認してチェックを入れてください。' +
            '<br>・<b>一覧にあるのに赤字にない</b> → 指示にない変更（誤操作の可能性）　・<b>赤字にあるのに一覧にない</b> → 未修正' +
            '<br>・⚠のついた行は改行などが増減しています。赤字の指示どおりか特に注意してください。</div>' +
            '<div class="legend"><del>赤の取り消し線</del> = 消えた文字　<ins>青の太字</ins> = 増えた文字　' +
            '<span class="pm">¶</span> = 改行　<span class="pm">→</span> = タブ　<span class="pm">◆</span> = 特殊文字（アンカー・脚注番号など）</div>' +
            '<div class="bar"><label><input type="checkbox" id="onlyWarn"> ⚠の行だけ表示</label>　' +
            '<label><input type="checkbox" id="hideDone"> 照合済みを隠す</label>　' +
            '<button onclick="window.print()">印刷／PDF保存</button></div>' +
            (entries.length ?
                '<table><thead><tr><th>済</th><th>No.</th><th>ページ</th><th>種類</th><th>内容（前 → 後）</th></tr></thead><tbody>' +
                rows.join("") + '</tbody></table>' :
                '<div class="empty">文字の変更はありません</div>') +
            (objRows.length ? '<h2>オブジェクトの変化（文字以外）</h2><ul>' + objRows.join("") + '</ul>' : '') +
            '<script>(function(){var K=' + '"' + esc(key).replace(/\\/g, "\\\\") + '"' + ';var st={};try{st=JSON.parse(localStorage.getItem(K)||"{}")}catch(e){}' +
            'var cks=document.querySelectorAll("td.ck input");function upd(){var n=0;cks.forEach(function(c){var tr=c.closest("tr");tr.classList.toggle("done",c.checked);if(c.checked)n++;});' +
            'document.getElementById("done").textContent=n;var ow=document.getElementById("onlyWarn").checked,hd=document.getElementById("hideDone").checked;' +
            'document.querySelectorAll("tr.row").forEach(function(tr){var show=true;if(ow&&!tr.classList.contains("warn"))show=false;if(hd&&tr.classList.contains("done"))show=false;tr.style.display=show?"":"none";});}' +
            'cks.forEach(function(c){c.checked=!!st[c.dataset.i];c.addEventListener("change",function(){st[c.dataset.i]=c.checked;try{localStorage.setItem(K,JSON.stringify(st))}catch(e){}upd();});});' +
            'document.getElementById("onlyWarn").addEventListener("change",upd);document.getElementById("hideDone").addEventListener("change",upd);upd();})();</script>' +
            '</body></html>';
    }

    // ---------- 実行 ----------
    var doc = openDocOrAlert();
    if (!doc) { return; }

    var folder = checkFolder(doc);
    var snapFile = new File(folder.fsName + "/before.txt");
    if (!snapFile.exists) {
        alert("作業前の記録（before.txt）が見つかりません。\n\n" +
            "修正を始める前に「1_作業前チェック」を実行してください。\n\n" +
            "探した場所：" + folder.fsName);
        return;
    }

    var before = parseSnapshot(readText(snapFile));
    if (before.version !== SNAP_VERSION) {
        alert("作業前の記録が古い形式です。\n\n" +
            "修正箇所一覧には新しい形式の記録が必要です。\n" +
            "次回の修正からは、新しい「1_作業前チェック」で記録を取ってください。");
        return;
    }

    var entries, items, html, outFile;
    try {
        var after = liveState(doc);
        entries = buildEntries(before, after);
        items = compareItems(before, after);
        html = buildHtml(doc.name, before.meta ? before.meta.date : "不明", entries, items);
        outFile = new File(folder.fsName + "/修正箇所一覧_" + stampText() + ".html");
        writeText(outFile, html);
    } catch (e) {
        alert("エラーが発生しました。\n" + e + (e.line ? "（" + e.line + "行目）" : ""));
        return;
    }

    var warnN = 0;
    for (var wi = 0; wi < entries.length; wi++) { if (entries[wi].warn) { warnN++; } }
    appendLog(folder, "修正一覧", entries.length + "件(⚠" + warnN + ")");

    alert("修正箇所の一覧を作りました。\n\n" +
        "・変更箇所：" + entries.length + "件\n" +
        "・うち改行などの増減（⚠）：" + warnN + "件\n" +
        "・オブジェクトの変化：" + (items.removed.length + items.moved.length + items.added.length) + "件\n\n" +
        "ブラウザで一覧を開きます。赤字と照合してください。");
    outFile.execute();

})();
