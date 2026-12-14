/*
  封筒宛名_自動組版.jsx   (InDesign / Windows)
  ------------------------------------------------------------
  ・Excel(.xlsx)を直接読み込み（裏でExcelがUnicodeテキストに変換 → 文字化けしない）
  ・シートが複数あるときは、実行時に使うシートを選べる（列が足りないシートは空欄扱い）
  ・縦組み用の置き換え（漢数字・全角化など）を自動で行う
  ・テンプレート1ページを件数分複製して流し込み
  ・氏名は7字取り（姓3字＋間1字＋名3字）。カタカナ・英字の名前は字取りしない
  ・はみ出し／2行になった行を自動で詰める（行方向に詰める → 文字サイズ縮小）
  ・直しきれないページは赤枠（印刷されないレイヤー）＋チェックリストで知らせる
  ・流し込み後、各ページに Excel の値がそのまま入っているかを照合（食い違いは赤枠＋チェックリスト）
  ・住所の中の全角スペースで改行（番地まで／建物名・会社名・気付…）。2行目以降は字下げし、入るなら1行にまとめる
  ・郵便番号が7桁でない行（シート下の集計表・メモなど）は宛名にしない（飛ばした行はチェックリストに記録）

  【テンプレートの準備】
  1ページだけのドキュメントにして、各テキストフレームに
  <<氏名>> のようにExcelの見出しと同じ名前を「普通の文字」で入れておく。
  例) <<郵便番号>> / <<住所1>> / <<住所2>> / <<会社名>> / <<部署役職名>> / <<氏名>>　様
  ※ <<住所2>> を置かない場合は、住所1の次の行に字下げして自動で入れます。
*/

// ================= 設定 =================
var CONFIG = {
    scaleStep: 5,           // 詰めるときの刻み(%)
    minScale: 70,           // 行方向に詰める下限(%)
    warnScale: 80,          // これより強く詰めたら「要確認」に入れる(%)
    sizeStep: 0.5,          // 文字サイズを下げる刻み(pt)
    minSizeRatio: 0.8,      // 文字サイズの下限（元のサイズに対する比率）
    addr2IndentChars: 2,    // 住所2・2行目以降の住所の字下げ（文字数）
    splitAddress: true,     // 住所の中の全角スペースで改行する（番地までが1行目。2行目以降は、つなげて1行に入るならつなげる）
    skipNoZip: true,        // 郵便番号が7桁でない行は宛名ではない（集計表・メモなど）として飛ばす
    removeTemplatePage: true
};

// ================= 文字変換 =================
var HK = "｡｢｣､･ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ";
var FK = "。「」、・ヲァィゥェォャュョッーアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン゛゜";
var KANJI_NUM = "〇一二三四五六七八九";

function hanKanaToZen(s) {
    var out = "";
    for (var i = 0; i < s.length; i++) {
        var c = s.charAt(i), idx = HK.indexOf(c);
        if (idx < 0) { out += c; continue; }
        var z = FK.charAt(idx), n = s.charAt(i + 1);
        if (n == "ﾞ") {
            if ("カキクケコサシスセソタチツテトハヒフヘホ".indexOf(z) >= 0) { out += String.fromCharCode(z.charCodeAt(0) + 1); i++; continue; }
            if (z == "ウ") { out += "ヴ"; i++; continue; }
        }
        if (n == "ﾟ" && "ハヒフヘホ".indexOf(z) >= 0) { out += String.fromCharCode(z.charCodeAt(0) + 2); i++; continue; }
        out += z;
    }
    return out;
}
function zenAsciiToHan(s) {
    return s.replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
}
function hanAsciiToZen(s) {
    return s.replace(/[!-~]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 0xFEE0); });
}
function digitsToKanji(s) {
    return s.replace(/[0-9]/g, function (d) { return KANJI_NUM.charAt(+d); });
}
function normalizeCommon(s) {
    s = s.replace(/[\r\n]+/g, "");
    s = s.replace(/㈱/g, "（株）").replace(/㈲/g, "（有）").replace(/㈹/g, "（代）");
    s = hanKanaToZen(s);
    s = zenAsciiToHan(s);
    // 大文字だけの英単語 → 全角（小文字が混じる単語は半角のまま）
    s = s.replace(/[A-Za-z]+/g, function (w) { return (w === w.toUpperCase()) ? hanAsciiToZen(w) : w; });
    s = s.replace(/&/g, "＆").replace(/\(/g, "（").replace(/\)/g, "）");
    s = s.replace(/^[\s　]+|[\s　]+$/g, "");
    // スペースは1つにまとめ、半角英字どうしの間以外は全角スペースに
    s = s.replace(/[ 　]+/g, function (m, pos, str) {
        var a = str.charAt(pos - 1), b = str.charAt(pos + m.length);
        return (/[A-Za-z.,]/.test(a) && /[A-Za-z]/.test(b)) ? " " : "　";
    });
    return s;
}
function convAddress(s) {
    s = digitsToKanji(normalizeCommon(s));
    s = s.replace(/([〇一二三四五六七八九])[\-‐‑‒–—―−－ー]+(?=[〇一二三四五六七八九])/g, "$1―");
    // 残った半角ハイフン（「二一－Ｋ」など）は縦組みで小さく横向きになるので「―」に（小文字の英単語の中は除く）
    s = s.replace(/-+/g, function (m, pos, str) {
        return (/[a-z]/.test(str.charAt(pos - 1)) && /[a-z]/.test(str.charAt(pos + m.length))) ? m : "―";
    });
    return s;
}
function convText(s) { return digitsToKanji(normalizeCommon(s)); }
function convZip(s) { return zenAsciiToHan(s).replace(/[^0-9]/g, ""); }

// ---- 氏名（7字取り：姓3字＋間1字＋名3字） ----
var JIDORI = 7, PART = 3, SP = "　";
function splitChars(s) { return s.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\s\S]/g) || []; }
function padPart(cs) {                 // 1字→「□林□」（中央） 2字→「山□田」 3字→そのまま
    if (cs.length == 1) return SP + cs[0] + SP;
    if (cs.length == 2) return cs[0] + SP + cs[1];
    return cs.join("");
}
// 戻り値 { text, note }
function convName(raw) {
    var s = raw.replace(/[\r\n]+/g, "");
    // 英字の名前：字取りしない・半角のまま（横倒し）
    if (/[A-Za-zＡ-Ｚａ-ｚ]/.test(s)) {
        s = zenAsciiToHan(hanKanaToZen(s)).replace(/^[\s　]+|[\s　]+$/g, "").replace(/[ 　]+/g, " ");
        return { text: s, note: null };
    }
    s = hanKanaToZen(zenAsciiToHan(s)).replace(/^[\s　]+|[\s　]+$/g, "");
    var parts = s.split(/[ 　]+/);
    // カタカナの名前：字取りしない
    if (/^[゠-ヿ＝=　 ]+$/.test(s)) return { text: parts.join(SP), note: null };
    if (parts.length != 2) {
        return { text: parts.join(SP), note: (parts.length == 1 ? "氏名：姓と名の間にスペースがないため字取りしていません" : "氏名：スペースが2か所以上あるため字取りしていません") };
    }
    var a = splitChars(parts[0]), b = splitChars(parts[1]);
    if (a.length <= PART && b.length <= PART) return { text: padPart(a) + SP + padPart(b), note: null };
    var gap = JIDORI - a.length - b.length;
    if (gap >= 1) return { text: parts[0] + new Array(gap + 1).join(SP) + parts[1], note: null };
    return { text: parts[0] + SP + parts[1], note: "氏名：7字を超えるため字取りしていません（「様」と重なっていないか確認）" };
}

// ---- 住所の改行 ----
// 全角スペースの位置で改行する。番地（数字）が出てくるまでは1行目につなげておく
// （「東京都　千代田区…」のように県と市の間に空白があっても1行目が県名だけにならないように）
function splitAddressLines(v) {
    var segs = v.split("　"), out = [], first = "", i = 0;
    for (var k = segs.length - 1; k >= 0; k--) if (segs[k] === "") segs.splice(k, 1);
    if (segs.length <= 1) return segs.join("");
    first = segs[0];
    while (!/[〇一二三四五六七八九―]/.test(first) && i + 1 < segs.length) { i++; first += "　" + segs[i]; }
    out.push(first);
    for (i = i + 1; i < segs.length; i++) out.push(segs[i]);
    return out.join("\r");
}

// 宛名ではない行の理由（宛名なら ""）
function notAddressRow(rec, tplKeys) {
    if (!CONFIG.skipNoZip) return "";
    var zipKey = null, addr = "", k;
    for (k = 0; k < tplKeys.length; k++) {
        var role = roleOf(tplKeys[k]), v = rec.val[tplKeys[k]];
        if (role == "zip" && !zipKey) zipKey = tplKeys[k];
        if ((role == "addr1" || role == "addr2") && v) addr += v;
    }
    if (zipKey) {
        var z = rec.val[zipKey] || "";
        if (z.length != 7) return "郵便番号が7桁ではない（" + (z === "" ? "空" : z) + "）ため飛ばしました";
        return "";
    }
    return addr === "" ? "住所が空のため飛ばしました" : "";
}

// ================= 見出しの扱い =================
function keyOf(name) { return zenAsciiToHan(String(name)).replace(/[\s　]/g, ""); }
function roleOf(key) {
    if (/郵便|〒/.test(key)) return "zip";
    if (/氏名|名前|宛名/.test(key)) return "name";
    if (/住所|建物/.test(key)) return isAddr2(key) ? "addr2" : "addr1";
    return "text";
}
function isAddr2(key) { return /建物|[2二]$/.test(key); }


// ================= Excel読み込み（全シートをUnicodeテキストに書き出し） =================
function exportAllSheets(xlsFile) {
    var dir = new Folder(Folder.temp + "/atena_" + (new Date().getTime()));
    dir.create();
    var list = new File(dir.fsName + "/_sheets.txt");
    var q = function (p) { return '"' + p.replace(/"/g, '""') + '"'; };
    var vbs = [
        'On Error Resume Next',
        'Dim fso, xl, wb, ws, nb, lst, i',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set xl = CreateObject("Excel.Application")',
        'xl.Visible = False',
        'xl.DisplayAlerts = False',
        'Set wb = xl.Workbooks.Open(' + q(xlsFile.fsName) + ', 0, True)',
        'If Not wb Is Nothing Then',
        '  Set lst = fso.CreateTextFile(' + q(list.fsName) + ', True, True)',
        '  For i = 1 To wb.Worksheets.Count',
        '    Set ws = wb.Worksheets(i)',
        '    Err.Clear',
        '    ws.Copy',
        '    If Err.Number = 0 Then',
        '      Set nb = xl.ActiveWorkbook',
        '      nb.SaveAs ' + q(dir.fsName + "\\s") + ' & i & ".txt", 42',
        '      nb.Close False',
        '      lst.WriteLine i & vbTab & ws.Visible & vbTab & ws.Name',
        '    Else',
        '      lst.WriteLine i & vbTab & "ERR" & vbTab & ws.Name',
        '    End If',
        '  Next',
        '  lst.Close',
        '  wb.Close False',
        'End If',
        'xl.Quit'
    ].join("\r");
    try {
        app.doScript(vbs, ScriptLanguage.VISUAL_BASIC);
    } catch (e) {
        alert("Excelの読み込みに失敗しました。\n" + e);
        return null;
    }
    if (!list.exists) { alert("Excelファイルを開けませんでした。"); return null; }

    var sheets = [], rows = parseTSV(readUnicodeText(list));
    for (var r = 0; r < rows.length; r++) {
        if (rows[r].length < 3) continue;
        var s = { index: +rows[r][0], name: rows[r][2], hidden: (rows[r][1] == "0" || rows[r][1] == "2"), error: rows[r][1] == "ERR", table: [] };
        var f = new File(dir.fsName + "/s" + s.index + ".txt");
        if (!s.error && f.exists) s.table = parseTSV(readUnicodeText(f));
        sheets.push(s);
    }
    // 一時ファイルの後始末
    var fl = dir.getFiles();
    for (var i = 0; i < fl.length; i++) try { fl[i].remove(); } catch (e) {}
    try { dir.remove(); } catch (e) {}
    return sheets;
}

// シートごとの情報（件数・足りない列）を調べる
function analyzeSheet(s, tplKeys) {
    var t = s.table;
    s.headers = []; s.count = 0; s.match = 0; s.missing = [];
    if (t.length) for (var h = 0; h < t[0].length; h++) s.headers.push(keyOf(t[0][h]));
    var has = {};
    for (h = 0; h < s.headers.length; h++) has[s.headers[h]] = true;
    for (var k = 0; k < tplKeys.length; k++) { if (has[tplKeys[k]]) s.match++; else s.missing.push(tplKeys[k]); }
    for (var r = 1; r < t.length; r++) if (!isEmptyRow(t[r])) s.count++;
    s.suggest = !s.hidden && !s.error && s.count > 0 && s.match >= Math.ceil(tplKeys.length / 2);

    if (s.error) s.info = "読み込めませんでした";
    else if (s.match === 0) s.info = "宛名の列が見つかりません（メモ・集計など？）";
    else if (s.missing.length) s.info = "ない列（空欄扱い）：" + s.missing.join("、");
    else s.info = "列はすべてそろっています";
    if (s.hidden) s.info = "［非表示シート］" + s.info;
}
function isEmptyRow(row) {
    for (var c = 0; c < row.length; c++) if (String(row[c]).replace(/[\s　]/g, "") !== "") return false;
    return true;
}

// シート選択ダイアログ
function chooseSheets(sheets) {
    var w = new Window("dialog", "使うシートを選んでください");
    w.alignChildren = "fill";
    var p = w.add("panel", undefined, "シート一覧（上から順に流し込みます）");
    p.alignChildren = "left"; p.margins = 14; p.spacing = 8;
    var cbs = [];
    for (var i = 0; i < sheets.length; i++) {
        var s = sheets[i], g = p.add("group");
        g.orientation = "column"; g.alignChildren = "left"; g.spacing = 0;
        var cb = g.add("checkbox", undefined, s.name + "（" + s.count + "件）");
        cb.value = s.suggest; cb.enabled = !s.error;
        var st = g.add("statictext", undefined, "　　" + s.info);
        try { st.graphics.foregroundColor = st.graphics.newPen(st.graphics.PenType.SOLID_COLOR, [0.45, 0.45, 0.45], 1); } catch (e) {}
        cbs.push(cb);
    }
    var b = w.add("group"); b.alignment = "right";
    b.add("button", undefined, "キャンセル", { name: "cancel" });
    b.add("button", undefined, "OK", { name: "ok" });
    if (w.show() != 1) return null;
    var out = [];
    for (i = 0; i < sheets.length; i++) if (cbs[i].value) out.push(sheets[i]);
    return out;
}

// ================= メイン =================
main();

function main() {
    if (app.documents.length === 0) { alert("テンプレートのドキュメントを開いてから実行してください。"); return; }
    var doc = app.activeDocument;
    if (doc.pages.length !== 1) { alert("テンプレートは1ページだけの状態で実行してください。"); return; }

    try {
        if (doc.dataMergeTextPlaceholders.length > 0) {
            if (!confirm("データ結合の設定が残っています。外して普通の文字（<<氏名>>など）に変換して続けますか？")) return;
            doc.dataMergeProperties.removeDataSource();
        }
    } catch (e) {}

    var tplKeys = scanTemplateKeys(doc.pages[0]);
    if (!tplKeys.length) {
        alert("テンプレートに <<氏名>> のような差し込み文字が見つかりません。\n各フレームに普通の文字で入力してください。");
        return;
    }
    var tplHasAddr2 = false;
    for (var t = 0; t < tplKeys.length; t++) if (roleOf(tplKeys[t]) == "addr2") tplHasAddr2 = true;

    var xls = File.openDialog("宛名のExcelファイルを選んでください", "Excel:*.xlsx;*.xlsm;*.xls");
    if (!xls) return;
    var sheets = exportAllSheets(xls);
    if (!sheets || !sheets.length) { alert("シートが見つかりません。"); return; }
    for (var i = 0; i < sheets.length; i++) analyzeSheet(sheets[i], tplKeys);

    var useSheets = (sheets.length == 1) ? sheets : chooseSheets(sheets);
    if (!useSheets) return;
    if (!useSheets.length) { alert("シートが選ばれていません。"); return; }

    // レコード作成（ここで置き換えを全部済ませる）
    var records = [], skipped = [];
    for (i = 0; i < useSheets.length; i++) {
        var sh = useSheets[i], headers = sh.headers, addr2Key = null;
        for (var h = 0; h < headers.length; h++) if (roleOf(headers[h]) == "addr2") addr2Key = headers[h];

        for (var r = 1; r < sh.table.length; r++) {
            var row = sh.table[r];
            if (isEmptyRow(row)) continue;
            var rec = { sheet: sh.name, row: r + 1, val: {}, notes: [], addr2Key: tplHasAddr2 ? null : addr2Key };
            var tplUse = {};
            for (var u = 0; u < tplKeys.length; u++) tplUse[tplKeys[u]] = true;
            if (rec.addr2Key) tplUse[rec.addr2Key] = true;
            for (var c = 0; c < headers.length; c++) {
                var raw = (row[c] === undefined) ? "" : row[c], key = headers[c], role = roleOf(key);
                // テンプレートで使っていない列（管理番号・電話番号など）は、要確認の対象にしない
                var used = !!tplUse[key];
                var before = rec.notes.length;
                rec.notes = rec.notes.concat(checkChars(raw, key));
                if (role == "zip") {
                    rec.val[key] = convZip(raw);
                    if (rec.val[key].length && rec.val[key].length != 7) rec.notes.push("郵便番号が7桁ではない（" + raw + "）");
                } else if (role == "name") {
                    var nm = convName(raw);
                    rec.val[key] = nm.text;
                    if (nm.note) rec.notes.push(nm.note);
                } else if (role == "addr1" || role == "addr2") {
                    rec.val[key] = CONFIG.splitAddress ? splitAddressLines(convAddress(raw)) : convAddress(raw);
                } else {
                    rec.val[key] = convText(raw);
                    if (/[0-9０-９]{2,}/.test(raw)) rec.notes.push(key + "：2桁以上の数字あり（「二一」→「二十一」などの確認）");
                }
                if (!used) rec.notes.length = before;
            }
            // 宛名ではない行（シートの下の集計表・メモなど）は飛ばす
            var why = notAddressRow(rec, tplKeys);
            if (why) { skipped.push("シート「" + sh.name + "」" + (r + 1) + " 行目：" + why); continue; }
            records.push(rec);
        }
    }
    if (!records.length) { alert("選んだシートにデータがありません。" + (skipped.length ? "\n（郵便番号が7桁でない行を " + skipped.length + " 行飛ばしました）" : "")); return; }

    // 要確認レイヤーと赤は、流し込みの前に用意しておく
    // （流し込みの処理の中で作ると、赤枠を作るときに「有効な親が見つかりません」になることがある）
    var layer = getCheckLayer(doc), red = getRed(doc);
    var result;
    try {
        app.doScript(function () { result = build(doc, records, layer, red); },
            ScriptLanguage.JAVASCRIPT, undefined, UndoModes.ENTIRE_SCRIPT, "封筒宛名 自動組版");
    } catch (e) {
        app.scriptPreferences.enableRedraw = true;
        alert("流し込みの途中でエラーが発生しました。\n\n" + e.message + "\n（" + (e.line ? e.line + " 行目・" : "") + buildStage + "）\n\n" +
              "Ctrl+Z（⌘+Z）1回で、流し込み前の状態に戻せます。");
        return;
    }

    // チェックリスト書き出し
    var names = [];
    for (i = 0; i < useSheets.length; i++) names.push(useSheets[i].name + "（" + useSheets[i].count + "件）");
    var lines = ["封筒宛名 チェックリスト", "Excel：" + xls.fsName, "シート：" + names.join("、"),
        "作成：" + records.length + "件 ／ 要確認：" + result.length + "ページ ／ Excel との照合で食い違い：" + mismatch + "ページ", ""];
    if (skipped.length) {
        lines.push("■ 宛名にしなかった行（" + skipped.length + " 行）");
        for (i = 0; i < skipped.length; i++) lines.push("　・" + skipped[i]);
        lines.push("");
    }
    for (i = 0; i < result.length; i++) {
        lines.push("■ " + result[i].page + "ページ（シート「" + result[i].sheet + "」" + result[i].row + "行目）");
        for (var n = 0; n < result[i].notes.length; n++) lines.push("　・" + result[i].notes[n]);
    }
    var rep = new File(xls.parent.fsName + "/" + xls.name.replace(/\.[^.]+$/, "") + "_チェックリスト.txt");
    rep.encoding = "UTF-8"; rep.lineFeed = "Windows";
    rep.open("w"); rep.write("﻿" + lines.join("\n")); rep.close();

    // 要確認の内訳（理由ごとのページ数）
    var kinds = [["収まりきらない", "枠に収まりきらない"], ["強めに詰め", "強めに詰めている"], ["文字サイズを下げ", "文字サイズを下げた"],
                 ["照合：", "Excel と食い違い"], ["氏名：", "氏名の字取りなし"], ["郵便番号", "郵便番号の桁"], ["2桁以上の数字", "2桁以上の数字"],
                 ["機種依存", "機種依存文字・外字"], ["「？」", "「？」あり"]];
    var bd = [];
    for (var kk = 0; kk < kinds.length; kk++) {
        var cnt = 0;
        for (i = 0; i < result.length; i++) {
            for (n = 0; n < result[i].notes.length; n++) if (result[i].notes[n].indexOf(kinds[kk][0]) >= 0) { cnt++; break; }
        }
        if (cnt) bd.push("　・" + kinds[kk][1] + "：" + cnt + "ページ");
    }
    alert("完了しました。\n作成：" + records.length + "件\n" +
        (mismatch ? "■ Excel と食い違うページ：" + mismatch + "ページ（必ず確認してください）\n" : "Excel との照合：すべて一致\n") +
        (skipped.length ? "宛名にしなかった行：" + skipped.length + " 行（郵便番号が7桁でない。集計表・メモなど。チェックリスト参照）\n" : "") +
        "要確認：" + result.length + "ページ（赤枠＋チェックリスト）\n" + (bd.length ? bd.join("\n") + "\n" : "") + "\n" + rep.fsName +
        "\n\n※ 名前を付けて保存してください（テンプレートを上書きしないよう注意）");
    rep.execute();
}

function readUnicodeText(f) {
    f.encoding = "UTF-16";
    f.open("r");
    var s = f.read();
    f.close();
    return s.replace(/^﻿/, "");
}
function parseTSV(s) {
    var rows = [], row = [], fld = "", q = false, i = 0, c;
    while (i < s.length) {
        c = s.charAt(i);
        if (q) {
            if (c == '"') { if (s.charAt(i + 1) == '"') { fld += '"'; i += 2; continue; } q = false; i++; continue; }
            fld += c; i++; continue;
        }
        if (c == '"' && fld === "") { q = true; i++; continue; }
        if (c == "\t") { row.push(fld); fld = ""; i++; continue; }
        if (c == "\r" || c == "\n") {
            row.push(fld); rows.push(row); row = []; fld = "";
            if (c == "\r" && s.charAt(i + 1) == "\n") i++;
            i++; continue;
        }
        fld += c; i++;
    }
    if (fld !== "" || row.length) { row.push(fld); rows.push(row); }
    return rows;
}

// ================= チェック =================
function checkChars(raw, colName) {
    var notes = [];
    if (/[?？]/.test(raw)) notes.push(colName + "：「？」あり（文字化けの疑い）");
    var m = raw.match(/[豈-﫿㐀-䶿\uD800-\uDBFF①-⓿㈀-㏿\uE000-\uF8FF]/g);
    if (m) notes.push(colName + "：機種依存文字・外字の可能性「" + m.join("") + "」");
    return notes;
}


// 差し込み文字 <<氏名>>（<<<氏名>>> のようにかっこが多くても可）。表のセルの中も検索で見つかる
// ※ main() がファイルの途中で呼ばれるので、定数ではなく関数にしておく（関数は先に使える）
function phGrep() { return "<{2,}[^<>\\r\\n]+>{2,}"; }
function phKey(t) { return keyOf(String(t).replace(/^<+/, "").replace(/>+$/, "")); }
function findPh(story) {
    app.findGrepPreferences = NothingEnum.NOTHING;
    app.findGrepPreferences.findWhat = phGrep();
    var f = story.findGrep();
    app.findGrepPreferences = NothingEnum.NOTHING;
    return f;
}

function scanTemplateKeys(page) {
    var keys = [], seen = {}, frames = textFramesOf(page), done = {};
    for (var i = 0; i < frames.length; i++) {
        var st = frames[i].parentStory;
        if (done["s" + st.id]) continue;
        done["s" + st.id] = true;
        var m = findPh(st);
        for (var j = 0; j < m.length; j++) {
            var k = phKey(m[j].contents);
            if (!seen[k]) { seen[k] = true; keys.push(k); }
        }
    }
    return keys;
}
function textFramesOf(page) {
    var a = page.allPageItems, out = [];
    for (var i = 0; i < a.length; i++) if (a[i].constructor.name == "TextFrame") out.push(a[i]);
    return out;
}

// ================= 組版 =================
var mismatch = 0;      // 照合で食い違ったページ数
var buildStage = "";   // エラー表示用：どこまで進んだか
function build(doc, records, layer, red) {
    app.scriptPreferences.enableRedraw = false;
    var tpl = doc.pages[0];
    var problems = [];
    mismatch = 0;

    for (var i = 0; i < records.length; i++) {
        var rec = records[i];
        buildStage = (i + 1) + " 件目（シート「" + rec.sheet + "」" + rec.row + " 行目）";
        var pg = tpl.duplicate(LocationOptions.AT_END);
        var frames = textFramesOf(pg);
        var notes = rec.notes.slice(0);
        var filled = [], usedKeys = [];
        for (var f = 0; f < frames.length; f++) {
            var fr = fillFrame(frames[f], rec);
            if (fr === null) continue;
            var label = fr.label;
            filled.push(frames[f]);
            usedKeys = usedKeys.concat(fr.keys);
            var res = fitFrame(frames[f]);
            if (!res.ok) notes.push(label + "：枠に収まりきらない");
            else if (res.minScale < CONFIG.warnScale) notes.push(label + "：強めに詰めています（" + res.minScale + "%）");
            if (res.sizeDown) notes.push(label + "：文字サイズを下げています");
            var nameWarn = false;      // 字取りできなかった氏名は、「様」と重なることがあるので赤枠を付ける
            for (var kk = 0; kk < fr.keys.length; kk++) if (roleOf(fr.keys[kk]) == "name") {
                for (var nn = 0; nn < rec.notes.length; nn++) if (rec.notes[nn].indexOf("氏名：") == 0) nameWarn = true;
            }
            if (!res.ok || res.minScale < CONFIG.warnScale || res.sizeDown || nameWarn) {
                if (!markFrame(pg, frames[f], layer, red)) notes.push(label + "：（赤枠を付けられませんでした）");
            }
        }
        var vn = verifyPage(pg, rec, usedKeys);
        if (vn.length) {
            notes = notes.concat(vn);
            mismatch++;
            for (f = 0; f < filled.length; f++) markFrame(pg, filled[f], layer, red);
        }
        if (notes.length) problems.push({ page: pg.name, sheet: rec.sheet, row: rec.row, notes: notes });
    }
    if (CONFIG.removeTemplatePage) tpl.remove();
    app.scriptPreferences.enableRedraw = true;
    return problems;
}

// 差し込み。差し込み文字がなかったフレームは null を返す
// 戻り値 { label, keys } （差し込み文字がなかったフレームは null）
//   後ろから1つずつ置き換える。InDesign では文字を書き換えると、先に検索しておいた
//   隣の <<〜>> の範囲が伸び縮みすることがあり、<<住所1>><<住所2>> のように続けて置くと
//   隣の値の先頭が消えることがある。そのため、1か所置き換えるたびに検索し直す。
function fillFrame(frame, rec) {
    var story = frame.parentStory;
    var found = findPh(story);
    if (!found.length) return null;

    var labels = [], keys = [];
    var i = found.length - 1;
    while (i >= 0) {
        var ph = found[i], key = phKey(ph.contents);
        var v = rec.val[key] === undefined ? "" : rec.val[key];
        var host = story;
        try { host = ph.parent || story; } catch (e) {}     // 表のセルの中なら Cell
        labels.unshift(key);
        keys.push(key);

        if (v === "") {
            removePlaceholder(host, ph);
        } else {
            var ins = v;
            // <<住所2>> がテンプレートにない場合：住所1の次の行に字下げで追加
            if (rec.addr2Key && roleOf(key) == "addr1" && rec.val[rec.addr2Key]) {
                ins = v + "\r" + rec.val[rec.addr2Key];
                keys.push(rec.addr2Key);
            }
            var start = ph.index;
            ph.contents = ins;
            if (ins.indexOf("\r") >= 0) layoutAddressLines(host, start, ins);
        }
        i--;
        if (i >= 0) { found = findPh(story); if (found.length <= i) break; }
    }
    return { label: labels.join("・"), keys: keys };
}
// 改行を含む住所：2行目以降を字下げし、2行目以降どうしは、つなげて1行に入るならつなげる
function indentPara(p) {
    p.firstLineIndent = 0;
    p.leftIndent = p.characters[0].pointSize * CONFIG.addr2IndentChars;
}
function layoutAddressLines(host, start, ins) {
    var brk = [], j, t;
    for (j = 0; j < ins.length; j++) if (ins.charAt(j) == "\r") brk.push(start + j);
    for (t = 0; t < brk.length; t++) indentPara(host.characters.item(brk[t] + 1).paragraphs[0]);
    // 1本目の改行（番地のあと）はそのまま。2本目以降は、全角スペースに戻しても1行に収まるなら戻す
    for (t = 1; t < brk.length; t++) {
        host.characters.item(brk[t]).contents = "　";          // 文字数は同じなので位置はずれない
        var para = host.characters.item(brk[t]).paragraphs[0], two = false;
        try { two = para.lines.length > 1; } catch (e) {}
        if (two) {
            host.characters.item(brk[t]).contents = "\r";
            indentPara(host.characters.item(brk[t] + 1).paragraphs[0]);
        }
    }
}

// 空欄のとき：その行が差し込み文字だけなら行ごと消す（host はストーリーか表のセル）
function removePlaceholder(host, ph) {
    var para = ph.paragraphs[0];
    var pc = para.contents.replace(/\r$/, "");
    if (pc !== ph.contents || host.paragraphs.length < 2) { ph.contents = ""; return; }
    if (/\r$/.test(para.contents)) { para.remove(); return; }
    var idx = para.index;          // 最終段落：前の改行ごと消す
    ph.contents = "";
    if (idx > 0) host.characters.item(idx - 1).remove();
}

// ================= 照合 =================
// ページの文字（表のセルも含む）に、差し込んだ値がそのまま入っているか
function pageText(pg) {
    var frames = textFramesOf(pg), out = [], done = {};
    for (var i = 0; i < frames.length; i++) {
        try {
            var st = frames[i].parentStory;
            if (done["s" + st.id]) continue;
            done["s" + st.id] = true;
            out.push(String(st.contents));
            var tb = st.tables.everyItem().getElements();
            for (var j = 0; j < tb.length; j++) {
                var cc = tb[j].cells.everyItem().contents;
                out.push((cc instanceof Array) ? cc.join("\n") : String(cc));
            }
        } catch (e) {}
    }
    return out.join("\n");
}
function squeeze(s) { return String(s).replace(/[\r\n\s　]/g, ""); }
function verifyPage(pg, rec, keys) {
    var text = pageText(pg), notes = [], seen = {};
    for (var i = 0; i < keys.length; i++) {
        var k = keys[i], v = rec.val[k];
        if (seen["k" + k] || v === undefined || v === "") continue;
        seen["k" + k] = true;
        // 住所1の次の行に住所2を足したときは、改行をはさんで入っている
        // 住所の改行は、1行にまとめたときに全角スペースに戻るので、改行・空白の違いは無視して比べる
        if (squeeze(text).indexOf(squeeze(v)) < 0) notes.push("照合：" + k + "「" + v.replace(/\r/g, "／") + "」がページにそのまま入っていません");
    }
    if (/<<|>>/.test(text)) notes.push("照合：<<〜>> が残っています");
    return notes;
}

// ================= はみ出し調整 =================
var SCALE_PROP = null;   // 行方向に詰めるプロパティ（自動判定）

function paraBad(para) {
    try {
        var n = para.characters.length;
        if (n === 0) return false;
        var last = para.characters.item(n - 1);
        if (last.contents == "\r" && n > 1) last = para.characters.item(n - 2);
        if (last.parentTextFrames.length === 0) return true;   // あふれ
        return para.lines.length > 1;                          // 2行になった
    } catch (e) { return true; }
}
function firstLineCount(para) {
    try { return para.lines.length ? para.lines[0].characters.length : 0; } catch (e) { return 0; }
}
function detectScaleProp(para) {
    var before = firstLineCount(para), props = ["verticalScale", "horizontalScale"];
    for (var i = 0; i < props.length; i++) {
        para[props[i]] = 80;
        var ok = firstLineCount(para) > before || !paraBad(para);
        para[props[i]] = 100;
        if (ok) return props[i];
    }
    return null;
}
function fitFrame(frame) {
    var res = { ok: true, minScale: 100, sizeDown: false };
    var story = frame.parentStory;
    for (var p = 0; p < story.paragraphs.length; p++) {
        var para = story.paragraphs[p];
        if (!paraBad(para)) continue;

        var prop = SCALE_PROP || detectScaleProp(para);
        if (!SCALE_PROP && prop) SCALE_PROP = prop;
        if (!prop) prop = (story.storyPreferences.storyOrientation == StoryHorizontalOrVertical.VERTICAL) ? "verticalScale" : "horizontalScale";

        // ① 行方向に詰める
        var s = 100;
        while (paraBad(para) && s - CONFIG.scaleStep >= CONFIG.minScale) {
            s -= CONFIG.scaleStep;
            para[prop] = s;
        }
        if (s < res.minScale) res.minScale = s;

        // ② 文字サイズを下げる
        if (paraBad(para)) {
            var size0 = para.characters[0].pointSize, size = size0, minSize = size0 * CONFIG.minSizeRatio;
            while (paraBad(para) && size - CONFIG.sizeStep >= minSize) {
                size -= CONFIG.sizeStep;
                para.pointSize = size;
                res.sizeDown = true;
            }
        }
        if (paraBad(para)) res.ok = false;
    }
    if (frame.overflows) res.ok = false;
    return res;
}

// ================= 要確認マーク =================
function getCheckLayer(doc) {
    var ly = doc.layers.itemByName("要確認（印刷されません）");
    if (!ly.isValid) ly = doc.layers.add({ name: "要確認（印刷されません）" });
    ly.printable = false; ly.visible = true; ly.locked = false;
    ly.move(LocationOptions.AT_BEGINNING);
    return ly;
}
function getRed(doc) {
    var c = doc.colors.itemByName("要確認_赤");
    if (!c.isValid) c = doc.colors.add({ name: "要確認_赤", model: ColorModel.PROCESS, space: ColorSpace.CMYK, colorValue: [0, 100, 100, 0] });
    return c;
}
// 赤枠を付ける。付けられなくても処理は止めない（false を返す）
function markFrame(pg, frame, layer, red) {
    var b = frame.geometricBounds, m = 1.5;
    var props = {
        geometricBounds: [b[0] - m, b[1] - m, b[2] + m, b[3] + m],
        strokeColor: red, strokeWeight: 2, fillColor: "None"
    };
    try {
        var r = pg.rectangles.add(layer);
        r.properties = props;
        return true;
    } catch (e) {}
    try {
        var r2 = pg.rectangles.add();      // 要確認レイヤーに作れないときは、今のレイヤーに作る
        r2.properties = props;
        try { r2.itemLayer = layer; } catch (e2) {}
        return true;
    } catch (e3) {}
    return false;
}
