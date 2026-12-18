#target indesign
/*
  2_作業後チェック.jsx
  ノンブル入れ（下版前）のあとに実行します。ノンブル以外が変わっていないかを判定し、after.pdf を書き出します。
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
    //  2_作業後チェック：ノンブル以外が変わっていないかを判定する（下版前用）
    // ================================================================

    function visible(s) {
        return String(s).replace(/\r/g, "¶").replace(/\n/g, "¶")
            .replace(/\t/g, "→").replace(/[\u0001\u0002]/g, "｜");
    }

    function diffContext(a, b) {
        var n = Math.min(a.length, b.length);
        var i = 0;
        while (i < n && a.charAt(i) === b.charAt(i)) { i++; }
        var from = Math.max(0, i - 12);
        return "      前：…" + visible(a.substr(from, 30)) + "…\n" +
               "      後：…" + visible(b.substr(from, 30)) + "…";
    }

    function headOf(text) {
        var h = visible(text);
        return h.length > 20 ? h.substr(0, 20) + "…" : h;
    }

    function compare(before, after) {
        var ng = [];
        var info = [];
        var i, id, b, a, bt, at;
        var withFn = before.version === SNAP_VERSION;

        for (i = 0; i < before.storyIds.length; i++) {
            id = before.storyIds[i];
            b = before.stories[id];
            a = after.stories[id];
            bt = compareText(b, withFn);
            if (!a) {
                ng.push("・テキストが削除されています：「" + headOf(bt) + "」");
                continue;
            }
            at = compareText(a, withFn);
            if (a.paras !== b.paras) {
                var kind = a.paras < b.paras ? "改行が消えた" : "改行が増えた";
                ng.push("・段落数が変わっています：" + b.paras + " → " + a.paras +
                    "（" + kind + "可能性）\n" + diffContext(bt, at));
            } else if (at !== bt) {
                ng.push("・数字以外の文字が変わっています\n" + diffContext(bt, at));
            }
        }
        for (i = 0; i < after.storyIds.length; i++) {
            id = after.storyIds[i];
            if (!before.stories[id]) {
                info.push("・新しいテキストが追加されています：「" +
                    headOf(compareText(after.stories[id], true)) + "」");
            }
        }

        var items = compareItems(before, after);
        for (i = 0; i < items.removed.length; i++) {
            ng.push("・オブジェクトが削除されています：" + items.removed[i].label + pageText(items.removed[i].page));
        }
        for (i = 0; i < items.moved.length; i++) {
            ng.push("・オブジェクトの位置かサイズが変わっています：" + items.moved[i].label + pageText(items.moved[i].page));
        }
        for (i = 0; i < items.added.length; i++) {
            info.push("・オブジェクトが追加されています：" + items.added[i].label + pageText(items.added[i].page));
        }
        return { ng: ng, info: info };
    }

    function showResult(status, body, folder) {
        var w = new Window("dialog", "作業後チェックの結果");
        w.orientation = "column";
        w.alignChildren = "fill";
        var st = w.add("statictext", undefined, status);
        try { st.graphics.font = ScriptUI.newFont("dialog", "BOLD", 16); } catch (e) {}
        var et = w.add("edittext", undefined, body, { multiline: true, readonly: true, scrolling: true });
        et.preferredSize = [620, 320];
        var g = w.add("group");
        g.alignment = "right";
        var openBtn = g.add("button", undefined, "checkフォルダを開く");
        g.add("button", undefined, "閉じる", { name: "ok" });
        openBtn.onClick = function () { folder.execute(); };
        w.show();
    }

    var doc = openDocOrAlert();
    if (!doc) { return; }

    var folder = checkFolder(doc);
    var snapFile = new File(folder.fsName + "/before.txt");
    if (!snapFile.exists) {
        alert("作業前の記録（before.txt）が見つかりません。\n\n" +
            "「1_作業前チェック」を実行していない可能性があります。\n" +
            "この場合は自動比較ができないので、責任者に相談してください。\n\n" +
            "探した場所：" + folder.fsName);
        return;
    }

    var before, after, result;
    try {
        before = parseSnapshot(readText(snapFile));
        after = liveState(doc);
        result = compare(before, after);
        exportPdf(doc, new File(folder.fsName + "/after.pdf"));
    } catch (e) {
        alert("エラーが発生しました。\n" + e);
        return;
    }

    var status, logResult;
    var body = "";
    if (result.ng.length > 0) {
        status = "× NG：ノンブル以外の変更が見つかりました（" + result.ng.length + "件）";
        logResult = "NG(" + result.ng.length + ")";
        body += "【NG：意図しない変更の可能性】\n" + result.ng.join("\n") + "\n\n";
    } else if (result.info.length > 0) {
        status = "△ 要確認：追加されたものがあります";
        logResult = "要確認(" + result.info.length + ")";
    } else {
        status = "○ OK：数字以外の変更はありません";
        logResult = "OK";
    }
    if (result.info.length > 0) {
        body += "【要確認：追加されたもの（意図したものならOK）】\n" + result.info.join("\n") + "\n\n";
    }
    if (result.ng.length === 0 && result.info.length === 0) {
        body += "段落数・文字（数字以外）・オブジェクトの位置は、作業前と同じです。\n\n";
    }
    body += "────────────────\n" +
        "作業前の記録：" + (before.meta ? before.meta.date : "不明") + "\n" +
        "保存先：" + folder.fsName + "\n\n" +
        "【このあと人の目で確認すること】\n" +
        "1. Acrobat Proの「ファイルを比較」で before.pdf と after.pdf を比べる\n" +
        "2. ノンブルが台割と合っているか照合する\n\n" +
        "※このチェックでは数字の変化は見ていません（ノンブルを入れるため）。\n" +
        "　ノンブルの正しさは2.で確認してください。";

    appendLog(folder, "作業後", logResult);

    showResult(status, body, folder);

})();
