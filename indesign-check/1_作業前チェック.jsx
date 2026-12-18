#target indesign
/*
  1_作業前チェック.jsx
  ノンブルを入れる前に実行します。
  - INDDと同じ場所に「(ファイル名)_check」フォルダを作る
  - 今の状態を before.pdf として書き出す
  - 全テキストの段落数・文字（数字を除く）と、全オブジェクトの位置を before.txt に記録する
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

    // ===== 作業前の処理 =====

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
    var pdfFile = new File(folder.fsName + "/before.pdf");

    if (snapFile.exists) {
        var ok = confirm("作業前の記録がすでにあります。上書きしますか？\n\n" +
            "※ノンブルの入力をもう始めている場合は「いいえ」を選んでください。\n" +
            "（入力後の状態が「作業前」として記録されてしまいます）");
        if (!ok) { return; }
    }

    try {
        var snap = takeSnapshot(doc);
        writeText(snapFile, "META\t" + enc(doc.name) + "\t" + enc(nowText()) + "\n" + snap);
        exportPdf(doc, pdfFile);
    } catch (e) {
        alert("エラーが発生しました。\n" + e);
        return;
    }

    var storyCount = doc.stories.length;
    var paraTotal = 0;
    for (var i = 0; i < storyCount; i++) { paraTotal += doc.stories[i].paragraphs.length; }

    writeText(new File(folder.fsName + "/check_log.txt"),
        nowText() + "\t作業前\t" + userName() + "\t記録\n", "a");

    alert("作業前の記録が完了しました。\n\n" +
        "・テキスト：" + storyCount + "件（段落数 合計 " + paraTotal + "）\n" +
        "・オブジェクト：" + doc.allPageItems.length + "件\n" +
        "・保存先：" + folder.fsName + "\n\n" +
        "ノンブルを入れ終わったら「2_作業後チェック」を実行してください。");

})();
