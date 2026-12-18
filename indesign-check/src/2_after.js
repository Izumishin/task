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
