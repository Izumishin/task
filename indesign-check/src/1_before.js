    // ================================================================
    //  1_作業前チェック：作業を始める前の状態を記録する
    // ================================================================

    var doc = openDocOrAlert();
    if (!doc) { return; }

    var folder = checkFolder(doc);
    var snapFile = new File(folder.fsName + "/before.txt");
    var pdfFile = new File(folder.fsName + "/before.pdf");

    if (snapFile.exists) {
        var ok = confirm("作業前の記録がすでにあります。上書きしますか？\n\n" +
            "・新しい作業（次の校正の修正など）を始める → 「はい」\n" +
            "・今の作業をもう始めている → 「いいえ」\n" +
            "（作業途中の状態が「作業前」として記録されてしまいます）");
        if (!ok) { return; }
    }

    try {
        writeText(snapFile, snapshotText(doc));
        exportPdf(doc, pdfFile);
    } catch (e) {
        alert("エラーが発生しました。\n" + e);
        return;
    }

    var storyCount = doc.stories.length;
    var paraTotal = 0;
    for (var i = 0; i < storyCount; i++) { paraTotal += doc.stories[i].paragraphs.length; }

    appendLog(folder, "作業前", "記録");

    alert("作業前の記録が完了しました。\n\n" +
        "・テキスト：" + storyCount + "件（段落数 合計 " + paraTotal + "）\n" +
        "・オブジェクト：" + doc.allPageItems.length + "件\n" +
        "・保存先：" + folder.fsName + "\n\n" +
        "作業が終わったら、次のどちらかを実行してください。\n" +
        "・ノンブル入れ（下版前）→「2_作業後チェック」\n" +
        "・赤字修正（初校・再校など）→「2_修正箇所一覧」");
