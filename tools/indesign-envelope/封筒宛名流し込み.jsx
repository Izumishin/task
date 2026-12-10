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
        if (ext === "xlsx" || ext === "xlsm" || ext === "xls") return readExcel(file);
        if (ext === "csv" || ext === "txt" || ext === "tsv") return readDelimited(file, ENCODINGS[opt.encoding]);
        throw new Error("対応していないファイル形式です: ." + ext + "\n（.xlsx / .xls / .csv / .txt を選んでください）");
    }

    function isUserCancel(e) {
        var m = str(e && e.message);
        return /キャンセル|cancel/i.test(m);
    }

    // Excel を開いていると作られるロックファイル（~$ファイル名）があるか
    function excelSeemsOpen(file) {
        var dir = file.parent.fsName + "/", n = file.name;
        try {
            if (new File(dir + "~$" + n).exists) return true;
            if (n.length > 2 && new File(dir + "~$" + n.substr(2)).exists) return true;
        } catch (e) {}
        return false;
    }

    // InDesign の Excel 読み込みで一時ドキュメントに配置し、セルの文字列を取り出す。
    // シート名や範囲をスクリプトから決め打ちすると、合わないときに InDesign が
    // 「ユーザーによってキャンセルされました」で止まるため、
    // 手動で配置するときと同じ「Microsoft Excel 読み込みオプション」を表示して選んでもらう。
    function readExcel(file) {
        var ui = app.scriptPreferences.userInteractionLevel;
        var p = app.excelImportPreferences;
        var keys = ["tableFormatting", "decimalPlaces", "useTypographersQuotes", "preserveGraphics"];
        var saved = {};
        for (var k = 0; k < keys.length; k++) {
            try { saved[keys[k]] = p[keys[k]]; } catch (e) {}
        }
        var tmp = null;
        try {
            // ダイアログの初期値：フォーマットなしテーブル／小数をそのまま／引用符を変換しない
            setPref(p, "tableFormatting", TableFormattingOptions.EXCEL_UNFORMATTED_TABLE);
            setPref(p, "decimalPlaces", 9);
            setPref(p, "useTypographersQuotes", false);
            setPref(p, "preserveGraphics", false);

            app.scriptPreferences.userInteractionLevel = UserInteractionLevels.INTERACT_WITH_ALL;
            tmp = app.documents.add(true);
            var story = tmp.pages[0].textFrames.add({ geometricBounds: [0, 0, 200, 200] }).parentStory;
            try {
                story.insertionPoints[0].place(file, true);
            } catch (e) {
                if (isUserCancel(e)) {
                    var why = excelSeemsOpen(file)
                        ? "\n\nこの Excel ファイルは Excel で開いたままのようです。\nExcel を閉じてから、もう一度実行してください。"
                        : "\n\n読み込みオプションで［キャンセル］を押した場合はこのメッセージが出ます。\n" +
                          "そうでない場合は、Excel でファイルを閉じてから再度お試しいただくか、\n" +
                          "Excel で［名前を付けて保存］→「Unicode テキスト (*.txt)」で保存した\nファイルを選んでください。";
                    throw new Error("Excel の読み込みが中止されました。" + why);
                }
                throw e;
            }
            return storyToRows(story);
        } finally {
            if (tmp) { try { tmp.close(SaveOptions.NO); } catch (e) {} }
            for (var key in saved) setPref(p, key, saved[key]);
            app.scriptPreferences.userInteractionLevel = ui;
        }
    }

    // 配置結果（表 または タブ区切りテキスト）を行×列の配列にする
    function storyToRows(story) {
        var rows = [], r, c;
        if (story.tables.length > 0) {
            var tbl = story.tables[0];
            var nC = tbl.columns.length;
            for (r = 0; r < tbl.rows.length; r++) {
                var cells = tbl.rows[r].cells;
                var row = [];
                for (c = 0; c < nC; c++) {
                    var v = (c < cells.length) ? cells[c].contents : "";
                    row.push(typeof v === "string" ? v : "");
                }
                rows.push(row);
            }
            return rows;
        }
        // 読み込みオプションで「フォーマットなしのタブ区切りテキスト」を選んだ場合
        var txt = str(story.contents);
        if (trimJ(txt) === "") throw new Error("Excel から読み取れたデータが空でした。シートと範囲を確認してください。");
        var lines = txt.split(/\r\n|\r|\n/);
        for (r = 0; r < lines.length; r++) rows.push(lines[r].split("\t"));
        return rows;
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

        p1.add("statictext", undefined,
            "※ Excel の場合は、このあと InDesign の「Microsoft Excel 読み込みオプション」が出ます。\n" +
            "    シートを選び、表は「フォーマットなしテーブル」のまま OK を押してください。",
            { multiline: true });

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
