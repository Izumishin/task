#target indesign
/*
  2_作業後チェック.jsx
  ノンブルを入れ終わったら実行します。
  - 「1_作業前チェック」で記録した before.txt と今の状態を比べる
    ・段落数が変わっていないか（改行を消した/増やした）
    ・数字以外の文字が変わっていないか
    ・オブジェクトが動いたり消えたりしていないか
  - 今の状態を after.pdf として書き出す（Acrobatでの比較用）
  - 結果を check_log.txt に記録する
*/

(function () {

    // ===== 共通処理 =====

    function stripDigits(s) {
        return String(s).replace(/[0-9\uFF10-\uFF19]/g, "");
    }

    function storyText(story) {
        var t = String(story.contents);
        try {
            var tbls = story.tables;
            for (var i = 0; i < tbls.length; i++) {
                var cells = tbls[i].cells;
                for (var j = 0; j < cells.length; j++) {
                    t += "\u0001" + String(cells[j].contents);
                }
            }
        } catch (e) {}
        return t;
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

    function takeSnapshot(doc) {
        var lines = [];
        var i;
        var stories = doc.stories;
        for (i = 0; i < stories.length; i++) {
            var s = stories[i];
            lines.push(["STORY", s.id, s.paragraphs.length,
                enc(stripDigits(storyText(s)))].join("\t"));
        }
        var items = doc.allPageItems;
        for (i = 0; i < items.length; i++) {
            var it = items[i];
            var b;
            try { b = it.geometricBounds; } catch (e) { continue; }
            var pg = "";
            try { if (it.parentPage) { pg = it.parentPage.name; } } catch (e2) {}
            lines.push(["ITEM", it.id, roundBounds(b), enc(pg), enc(itemLabel(it))].join("\t"));
        }
        return lines.join("\n");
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

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    function nowText() {
        var d = new Date();
        return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) +
            " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }

    function userName() {
        return $.getenv("USER") || $.getenv("USERNAME") || "";
    }

    function checkFolder(doc) {
        var base = doc.name.replace(/\.indd$/i, "");
        var f = new Folder(doc.filePath.fsName + "/" + base + "_check");
        if (!f.exists) { f.create(); }
        return f;
    }

    // ===== 比較処理 =====

    function parseSnapshot(str) {
        var res = { stories: {}, storyIds: [], items: {}, itemIds: [], meta: null };
        var lines = String(str).split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var c = lines[i].split("\t");
            if (c[0] === "STORY") {
                res.stories[c[1]] = { paras: Number(c[2]), text: dec(c[3] || "") };
                res.storyIds.push(c[1]);
            } else if (c[0] === "ITEM") {
                res.items[c[1]] = { bounds: c[2], page: dec(c[3] || ""), label: dec(c[4] || "") };
                res.itemIds.push(c[1]);
            } else if (c[0] === "META") {
                res.meta = { name: dec(c[1] || ""), date: dec(c[2] || "") };
            }
        }
        return res;
    }

    function visible(s) {
        return String(s).replace(/\r/g, "¶").replace(/\n/g, "¶")
            .replace(/\t/g, "→").replace(/\u0001/g, "｜");
    }

    // 最初に違う場所の前後を見せる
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

    function pageText(p) {
        return p ? "（" + p + "ページ）" : "（ページ外/マスター）";
    }

    function compare(before, after) {
        var ng = [];
        var info = [];
        var i, id, b, a;

        for (i = 0; i < before.storyIds.length; i++) {
            id = before.storyIds[i];
            b = before.stories[id];
            a = after.stories[id];
            if (!a) {
                ng.push("・テキストが削除されています：「" + headOf(b.text) + "」");
            } else if (a.paras !== b.paras) {
                var kind = a.paras < b.paras ? "改行が消えた" : "改行が増えた";
                ng.push("・段落数が変わっています：" + b.paras + " → " + a.paras +
                    "（" + kind + "可能性）\n" + diffContext(b.text, a.text));
            } else if (a.text !== b.text) {
                ng.push("・数字以外の文字が変わっています\n" + diffContext(b.text, a.text));
            }
        }
        for (i = 0; i < after.storyIds.length; i++) {
            id = after.storyIds[i];
            if (!before.stories[id]) {
                info.push("・新しいテキストが追加されています：「" + headOf(after.stories[id].text) + "」");
            }
        }

        for (i = 0; i < before.itemIds.length; i++) {
            id = before.itemIds[i];
            b = before.items[id];
            a = after.items[id];
            if (!a) {
                ng.push("・オブジェクトが削除されています：" + b.label + pageText(b.page));
            } else if (a.bounds !== b.bounds) {
                ng.push("・オブジェクトの位置かサイズが変わっています：" + b.label + pageText(b.page));
            }
        }
        for (i = 0; i < after.itemIds.length; i++) {
            id = after.itemIds[i];
            if (!before.items[id]) {
                a = after.items[id];
                info.push("・オブジェクトが追加されています：" + a.label + pageText(a.page));
            }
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

    // ===== 作業後の処理 =====

    if (app.documents.length === 0) {
        alert("ドキュメントが開かれていません。表紙のINDDファイルを開いてから実行してください。");
        return;
    }
    var doc = app.activeDocument;
    if (!doc.saved) {
        alert("このドキュメントはまだ保存されていません。\n一度保存してから実行してください。");
        return;
    }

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
        after = parseSnapshot(takeSnapshot(doc));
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

    writeText(new File(folder.fsName + "/check_log.txt"),
        nowText() + "\t作業後\t" + userName() + "\t" + logResult + "\n", "a");

    showResult(status, body, folder);

})();
