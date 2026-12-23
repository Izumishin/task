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

    // 処理中の表示（読み込みのあとの計算中も、止まっていないことが分かるように）
    // 診断モード：段階ごとにかかった時間を表示する
    var akDiag = false, akDiagT = 0, akDiagLog = [], akDiagSum = 0, akDiagT0 = 0;
    // 段階ごとの時間は記録だけしておき、最後にまとめて表示する（途中で止まったときのためにコンソールにも出す）
    function akLap(label) {
        if (!akDiag) { return; }
        var now = new Date().getTime();
        if (!akDiagT) { akDiagT = now; }
        if (!akDiagT0) { akDiagT0 = akDiagT; }
        var sec = ((now - akDiagT) / 1000).toFixed(1);
        akDiagT = now;
        akDiagSum += (now - (akDiagT0 || now)); akDiagT0 = now;
        akDiagLog.push(label + "：" + sec + "秒");
        akTick("段階の区切り：" + label);
        try { console.println("[赤字チェック診断] " + label + " " + sec + "s"); } catch (ec) {}
    }
    // 途中で止まっている時間（いちばん長いすき間）を調べる
    var akTickLast = 0, akTickMax = 0, akTickWhere = "";
    function akTick(where) {
        if (!akDiag) { return; }
        var now = new Date().getTime();
        if (akTickLast && now - akTickLast > akTickMax) { akTickMax = now - akTickLast; akTickWhere = where; }
        akTickLast = now;
    }
    function akDiagShow() {
        if (!akDiag || !akDiagLog.length) { return; }
        var tot = (akDiagSum / 1000).toFixed(1);
        app.alert({ cTitle: "赤字チェック（診断）", nIcon: 3, cMsg: "かかった時間（版 " + AK_VER + "）\n\n" +
            akDiagLog.join("\n") + "\n\n合計：" + tot + "秒\nいちばん長い停止：" + (akTickMax / 1000).toFixed(1) + "秒（" + akTickWhere + "）\n\nこの画面のスクリーンショットを送ってください。" });
    }

    var akBusyOn = false;
    function akBusy(text) {
        try {
            var th = app.thermometer;
            if (!akBusyOn) { th.duration = 0; th.begin(); akBusyOn = true; }
            th.text = text;
        } catch (e) {}
    }
    function akIdle() {
        if (!akBusyOn) { return; }
        akBusyOn = false;
        try { app.thermometer.end(); } catch (e) {}
    }
    function akAlert(msg, icon) { app.alert({ cMsg: msg, cTitle: "赤字チェック", nIcon: icon === undefined ? 3 : icon }); }

    var AK_VER = "12/21-18";

    // Acrobat から受け取ったデータ（単語・位置）は、ためてから一度に片付けると、とても長く止まる
    // （量の2乗くらいで時間が増える）。ページごとに使い捨てのデータを作って、こまめに片付けさせる
    var AK_NUDGE = 500000;
    function akGcNudge(size) {
        var junk = [], nn = size || AK_NUDGE;
        for (var i = 0; i < nn; i++) { junk.push({ a: i }); }
        junk = null;
    }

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

    // 仕上がりサイズ（トリムボックス）。トンボ付きPDFでなければ null
    function akTrimBox(doc, p) {
        try {
            var t = akNormRect(doc.getPageBox("Trim", p));
            var m = akNormRect(doc.getPageBox("Media", p));
            if (t[2] - t[0] < 10 || t[3] - t[1] < 10) { return null; }
            if (Math.abs(t[0] - m[0]) < 1 && Math.abs(t[1] - m[1]) < 1 && Math.abs(t[2] - m[2]) < 1 && Math.abs(t[3] - m[3]) < 1) { return null; }
            return t;
        } catch (e) {}
        return null;
    }

    function akOutside(b, t) {
        if (!t) { return false; }
        var cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        return cx < t[0] || cx > t[2] || cy < t[1] || cy > t[3];
    }

    // 単語を読み込む（ページ・文字・位置）
    function akReadWords(doc, withBoxes) {
        var words = [];
        var n = doc.numPages;
        akIdle();
        var thermo = app.thermometer;
        thermo.duration = n;
        thermo.begin();
        try {
            for (var p = 0; p < n; p++) {
                if (p > 0) { akGcNudge(); akTick("ページの区切り " + p); }
                thermo.value = p;
                thermo.text = doc.documentFileName + "：" + (p + 1) + " / " + n + " ページを読み込み中";
                var nw = doc.getPageNumWords(p);
                var trim = akTrimBox(doc, p);
                for (var i = 0; i < nw; i++) {
                    var raw = String(doc.getPageNthWord(p, i, false));
                    if (raw === "") { continue; }
                    var w = { p: p, raw: raw };
                    if (!(withBoxes || trim)) { words.push(w); continue; }
                    var qq = doc.getPageNthWordQuads(p, i);
                    w.b = akQuadBox(qq);
                    // 四角が複数ある単語（行をまたぐ単語や、離れた書き込みとつながった単語）は、
                    // 四角ごとの別の単語に分ける
                    var parts = [w];
                    if (qq && qq.length > 1) {
                        w.qs = [];
                        for (var qi = 0; qi < qq.length; qi++) { w.qs.push(akQuadBox([qq[qi]])); }
                        parts = akSplitQuads(w);
                    }
                    for (var pi = 0; pi < parts.length; pi++) {
                        var wp = { p: p, raw: parts[pi].raw, b: parts[pi].b };
                        // 仕上がりの外（スラグの日時など）は本文として見ない。
                        // ただし余白に書き込まれた指示文を探すため、位置つきのときは残しておく
                        if (akOutside(wp.b, trim)) {
                            if (!withBoxes) { continue; }
                            wp.out = true;
                        }
                        if (!withBoxes) { delete wp.b; }
                        words.push(wp);
                    }
                }
            }
        } finally {
            thermo.end();
        }
        akGcNudge();
        return words;
    }

    // 単語から1文字ずつの配列を作る（akNorm 済み）。skip[単語番号] の単語は除く（ページに書き込まれた指示文）
    //   { c, p（0始まりのページ）, x0, y0, x1, y1, h（横組みなら true）}
    // 行をまたぐ単語（四角が複数）を、行ごとの部分に分ける
    function akSplitQuads(w) {
        var qs = w.qs, raw = w.raw, len = raw.length, i;
        if (!qs || qs.length < 2 || len < 2) { return [w]; }
        // 四角ごとのおよその文字数（長い辺 ÷ 短い辺）。端数は一番大きい四角で調整する
        // 横組みか縦組みかは、いちばん長い四角で決める（1文字だけの四角では決められないため）
        var est = [], tot = 0, big = 0, horiz = true, longest = -1;
        for (i = 0; i < qs.length; i++) {
            var lw = qs[i].x1 - qs[i].x0, lh = qs[i].y1 - qs[i].y0, ll = Math.max(lw, lh);
            if (ll > longest) { longest = ll; horiz = lw >= lh; }
        }
        for (i = 0; i < qs.length; i++) {
            var bw = qs[i].x1 - qs[i].x0, bh = qs[i].y1 - qs[i].y0;
            var c = Math.max(0.5, horiz ? bw / Math.max(1, bh) : bh / Math.max(1, bw));
            est.push(c); tot += c;
            if (c > est[big]) { big = i; }
        }
        var cnt = [], used = 0;
        for (i = 0; i < qs.length; i++) {
            if (i === big) { cnt.push(0); continue; }
            var k = Math.max(1, Math.round(est[i] * len / tot));
            cnt.push(k); used += k;
        }
        cnt[big] = len - used;
        if (cnt[big] < 1) { return [w]; }
        var out = [], pos = 0;
        for (i = 0; i < qs.length; i++) {
            out.push({ p: w.p, raw: raw.substr(pos, cnt[i]), b: qs[i] });
            pos += cnt[i];
        }
        return out;
    }

    function akBuildChars(words, skip) {
        var chars = [];
        for (var wi = 0; wi < words.length; wi++) {
            if ((wi & 255) === 0) { akTick("文字の準備 " + wi); }
            if ((skip && skip[wi]) || words[wi].out) { continue; }
            var parts = akSplitQuads(words[wi]);
            for (var pi = 0; pi < parts.length; pi++) { akPushChars(chars, parts[pi], wi); }
        }
        return chars;
    }

    function akPushChars(chars, w, wi) {
        {
            var raw = w.raw, len = raw.length, b = w.b;
            var bw = b ? b.x1 - b.x0 : 0, bh = b ? b.y1 - b.y0 : 0;
            var horiz = !b || len < 2 || bw >= bh;
            // 半角文字は全角の半分の幅として、単語の幅を文字に割り振る
            var wts = [], tot = 0, acc = 0;
            for (var m = 0; m < len; m++) {
                var cc = raw.charCodeAt(m);
                var wt = (cc < 0x80 || (cc >= 0xFF61 && cc <= 0xFF9F)) ? 0.5 : 1;
                wts.push(wt); tot += wt;
            }
            for (var k = 0; k < len; k++) {
                var f0 = acc / tot, f1 = (acc + wts[k]) / tot;
                acc += wts[k];
                var c = akNorm(raw.charAt(k));
                if (c === "") { continue; }
                var ch = { c: c, p: w.p, w: wi };
                if (b) {
                    ch.h = horiz;
                    if (horiz) {
                        ch.x0 = b.x0 + bw * f0; ch.x1 = b.x0 + bw * f1; ch.y0 = b.y0; ch.y1 = b.y1;
                    } else {
                        ch.y1 = b.y1 - bh * f0; ch.y0 = b.y1 - bh * f1; ch.x0 = b.x0; ch.x1 = b.x1;
                    }
                }
                chars.push(ch);
            }
        }
    }

    function akDocChars(doc, withBoxes) { return akBuildChars(akReadWords(doc, withBoxes), null); }

    function akJoin(chars, from, to) {
        // 1文字ずつ += でつなぐと、長い文字列では Acrobat の中で深い入れ子になって重くなるため、配列にまとめてから join する
        from = Math.max(0, from); to = Math.min(chars.length - 1, to);
        if (to < from) { return ""; }
        var parts = [];
        for (var i = from; i <= to; i++) { parts.push(chars[i].c); }
        return parts.join("");
    }

    // 下版チェック用：単語ごと（数字を除いた文字と、左上の位置）
    function akDocWords(doc) {
        var words = [];
        for (var p = 0; p < doc.numPages; p++) {
            if (p > 0) { akGcNudge(); }
            var nw = doc.getPageNumWords(p);
            var trim = akTrimBox(doc, p);
            for (var i = 0; i < nw; i++) {
                var t = akNorm(doc.getPageNthWord(p, i, false)).replace(/[0-9]/g, "");
                if (t === "") { continue; }
                var b = akQuadBox(doc.getPageNthWordQuads(p, i));
                if (akOutside(b, trim)) { continue; }
                words.push({ t: t, p: p, x: b.x0, y: b.y1 });
            }
        }
        return words;
    }

    // ---------- 注釈（赤字）を読み取る ----------
    // そのページの文字の範囲 [最初, 最後+1]（文字はページ順に並んでいる）。一度求めたら覚えておく
    function akPageRange(chars, page) {
        if (!chars.akPR) {
            var pr = {};
            for (var i = 0; i < chars.length; i++) {
                var p = chars[i].p;
                if (!pr[p]) { pr[p] = [i, i + 1]; } else { pr[p][1] = i + 1; }
            }
            chars.akPR = pr;
        }
        return chars.akPR[page] || [0, 0];
    }

    function akCharsInQuads(chars, page, quads) {
        var first = -1, last = -1;
        for (var q = 0; q < quads.length; q++) {
            var bx = akQuadBox([quads[q]]);
            for (var i = akPageRange(chars, page)[0], iE = akPageRange(chars, page)[1]; i < iE; i++) {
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
        for (var i = akPageRange(chars, page)[0], iE = akPageRange(chars, page)[1]; i < iE; i++) {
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

    // ---------- 赤字PDFを読む ----------
    // 注釈の種類ごとの役割
    //   印（対象の文字）   : Highlight / Underline / Squiggly / Square / Circle
    //   置換・削除・挿入   : StrikeOut / Caret
    //   引き出し線         : Line / PolyLine（印・手書き・指示文をつなぐ）
    //   指示文             : FreeText の文字、またはページに直接書き込まれた文字（引き出し線の先）
    //   手書き             : Ink
    var AK_TOUCH = 10;     // 線の端が注釈に「ふれている」とみなす距離（pt）
    var AK_LABEL = 28;     // 線の端から指示文を探す距離（pt）
    var AK_MARKS = { Highlight: 1, Underline: 1, Squiggly: 1, Square: 1, Circle: 1 };
    var AK_LEADERS = { Line: 1, PolyLine: 1 };

    function akStr(v) { return v === undefined || v === null ? "" : String(v); }

    function akPtRectDist(pt, r) {
        var dx = Math.max(r[0] - pt[0], 0, pt[0] - r[2]);
        var dy = Math.max(r[1] - pt[1], 0, pt[1] - r[3]);
        return Math.sqrt(dx * dx + dy * dy);
    }

    function akBoxRect(b) { return [b.x0, b.y0, b.x1, b.y1]; }

    function akSnapAnnot(a) {
        var o = { type: akStr(a.type), page: a.page, rect: a.rect };
        var keys = ["contents", "name", "inReplyTo", "intent", "author", "quads", "points", "vertices"];
        for (var k = 0; k < keys.length; k++) {
            try { o[keys[k]] = a[keys[k]]; } catch (e) { o[keys[k]] = undefined; }
        }
        return o;
    }

    function akEnds(a) {
        try {
            if (a.type === "Line" && a.points && a.points.length >= 2) { return [a.points[0], a.points[1]]; }
            var v = a.vertices;
            if (v && v.length >= 2) { return [v[0], v[v.length - 1]]; }
        } catch (e) {}
        var r = akNormRect(a.rect);
        return [[r[0], r[1]], [r[2], r[3]]];
    }

    function akCharsInRect(chars, page, rect) {
        var r = akNormRect(rect), first = -1, last = -1;
        for (var i = akPageRange(chars, page)[0], iE = akPageRange(chars, page)[1]; i < iE; i++) {
            var c = chars[i];
            if (c.p !== page) { continue; }
            var cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2;
            if (cx >= r[0] && cx <= r[2] && cy >= r[1] && cy <= r[3]) {
                if (first < 0) { first = i; }
                last = i;
            }
        }
        return first < 0 ? null : [first, last];
    }

    function akNearestChar(chars, page, pt, maxD) {
        var best = -1, bestD = maxD;
        for (var i = akPageRange(chars, page)[0], iE = akPageRange(chars, page)[1]; i < iE; i++) {
            var c = chars[i];
            if (c.p !== page) { continue; }
            var d = akPtRectDist(pt, [c.x0, c.y0, c.x1, c.y1]);
            if (d < bestD) { bestD = d; best = i; }
        }
        return best;
    }

    // afterT：修正後PDFの文字（akNorm 済み）。あれば「修正後にもある行＝本文」「ない行＝書き込まれた指示文」で見分ける
    // 同じ行の文字か（横組み・縦組み）
    function akSameLine(a, b) {
        if (!a || !b || a.p !== b.p || a.x0 === undefined || b.x0 === undefined) { return false; }
        if (a.h !== false) {
            var ov = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
            return ov >= 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);
        }
        var ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        return ox >= 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0);
    }

    // テキストボックス・スタンプの中の文字は、Acrobat ではページの単語としても読めてしまう。
    // 本文ではないので取り除く（指示文は注釈の内容から読む）
    function akDropAnnotWords(words, annots) {
        var boxes = {}, any = false, i;
        for (i = 0; i < annots.length; i++) {
            var t = annots[i].type;
            if (t !== "FreeText" && t !== "Stamp") { continue; }
            var r = akNormRect(annots[i].rect);
            (boxes[annots[i].page] = boxes[annots[i].page] || []).push(r);
            any = true;
        }
        if (!any) { return words; }
        var out = [];
        for (i = 0; i < words.length; i++) {
            var w = words[i], bl = boxes[w.p], inside = false;
            if (bl && w.b) {
                var cx = (w.b.x0 + w.b.x1) / 2, cy = (w.b.y0 + w.b.y1) / 2;
                for (var j = 0; j < bl.length; j++) {
                    var r2 = bl[j];
                    if (cx >= r2[0] - 2 && cx <= r2[2] + 2 && cy >= r2[1] - 2 && cy <= r2[3] + 2) { inside = true; break; }
                }
            }
            if (!inside) { out.push(w); }
        }
        return out;
    }

    //   aChars：修正後PDFの文字（あれば、同じ場所に残っているかで見分ける）
    function akReadProof(doc, afterT, aChars) {
        var words = akReadWords(doc, true);
        doc.syncAnnotScan();
        // 注釈の情報は最初に一度だけ読んで、ふつうのオブジェクトに写しておく
        // （Acrobat の注釈オブジェクトは、読むたびに時間がかかるため）
        var all0 = doc.getAnnots() || [], all = [];
        for (var ai0 = 0; ai0 < all0.length; ai0++) { all.push(akSnapAnnot(all0[ai0])); }
        words = akDropAnnotWords(words, all);
        akLap("2. 赤字PDFの読み込み（単語 " + words.length + "）");
        akBusy("赤字（注釈と書き込み）を読み取っています…");
        // 単語ごとに、修正後PDFの同じ場所に残っている文字の割合
        var keep = null, pre = null, pmap = null;
        if (aChars) {
            pre = akBuildChars(words, null);
            akLap("3a. 比較の準備（文字にする）");
            pmap = akCharMap(pre, aChars);
            var tot = [], kept = [];
            keep = [];
            for (var pc = 0; pc < pre.length; pc++) {
                var wk = pre[pc].w;
                tot[wk] = (tot[wk] || 0) + 1;
                if (pmap[pc] >= 0) { kept[wk] = (kept[wk] || 0) + 1; }
            }
            for (var wk2 = 0; wk2 < tot.length; wk2++) { if (tot[wk2]) { keep[wk2] = { t: tot[wk2], k: kept[wk2] || 0 }; } }
            akLap("3. 2つのPDFの比較（文字 " + pre.length + " / " + aChars.length + "）");
        }
        var A = [], byName = {}, i, j, k, a;
        for (i = 0; i < all.length; i++) {
            if (all[i].type === "Popup") { continue; }
            A.push(all[i]);
            if (all[i].name) { byName[all[i].name] = all[i]; }
        }
        var n = A.length;
        var rects = [];
        for (i = 0; i < n; i++) { rects.push(akNormRect(A[i].rect)); }

        // 返信（コメントへの返事）
        var isReply = [], replies = {};
        for (i = 0; i < n; i++) {
            a = A[i];
            var irt = akStr(a.inReplyTo);
            isReply[i] = !!(irt && byName[irt] && a.type === "Text" && akStr(a.intent) !== "Replace");
            if (isReply[i]) { replies[irt] = (replies[irt] ? replies[irt] + " / " : "") + akStr(a.contents); }
        }

        akLap("4-0. 注釈の整理");
        // ---- 引き出し線でつながっているものをまとめる（グループ分け）
        var parent = [];
        for (i = 0; i < n; i++) { parent[i] = i; }
        function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
        function union(x, y) { x = find(x); y = find(y); if (x !== y) { parent[y] = x; } }

        var ends = [], free = [];
        for (i = 0; i < n; i++) { ends[i] = AK_LEADERS[A[i].type] ? akEnds(A[i]) : null; }
        for (i = 0; i < n; i++) {
            if (!ends[i]) { continue; }
            free[i] = [];
            for (var e = 0; e < 2; e++) {
                var pt = ends[i][e], touched = false;
                for (j = 0; j < n; j++) {
                    if (j === i || A[j].page !== A[i].page || isReply[j]) { continue; }
                    if (ends[j]) {
                        for (k = 0; k < 2; k++) {
                            var q = ends[j][k];
                            if (Math.abs(q[0] - pt[0]) <= AK_TOUCH && Math.abs(q[1] - pt[1]) <= AK_TOUCH) { union(i, j); touched = true; }
                        }
                    } else if (A[j].type !== "Text" && akPtRectDist(pt, rects[j]) <= AK_TOUCH) {
                        union(i, j); touched = true;
                    }
                }
                if (!touched) { free[i].push(pt); }
            }
        }
        akLap("4a. グループ分け");
        // 線のないテキストボックス（補足の書き込み）は、すぐそばの注釈と同じグループ
        for (i = 0; i < n; i++) {
            if (A[i].type !== "FreeText" || isReply[i]) { continue; }
            var alone = true;
            for (j = 0; j < n; j++) { if (j !== i && find(j) === find(i)) { alone = false; break; } }
            if (!alone) { continue; }
            var bj = -1, bd0 = AK_LABEL;
            for (j = 0; j < n; j++) {
                if (j === i || A[j].page !== A[i].page || isReply[j] || A[j].type === "Popup") { continue; }
                var dj = akRectDist(rects[i], rects[j]);
                if (dj < bd0) { bd0 = dj; bj = j; }
            }
            if (bj >= 0) { union(bj, i); }
        }
        akLap("4b. 線のないテキストボックス");
        // 手書きが印に重なっていれば同じグループ
        for (i = 0; i < n; i++) {
            if (A[i].type !== "Ink") { continue; }
            for (j = 0; j < n; j++) {
                if (AK_MARKS[A[j].type] && A[j].page === A[i].page && akRectDist(rects[i], rects[j]) <= AK_TOUCH) { union(i, j); }
            }
        }

        akLap("4c. 手書きと印");
        // ---- 線の先にある指示文（ページに書き込まれた文字）を探す
        var pageExt = {}, byPage = {}, annByPage = {};
        for (i = 0; i < n; i++) {
            if (A[i].type === "Popup" || isReply[i]) { continue; }
            if (!annByPage[A[i].page]) { annByPage[A[i].page] = []; }
            annByPage[A[i].page].push(i);
        }
        for (i = 0; i < words.length; i++) {
            var w0 = words[i], pe = pageExt[w0.p];
            if (!byPage[w0.p]) { byPage[w0.p] = []; }
            byPage[w0.p].push(i);
            if (!pe) { pe = pageExt[w0.p] = { x0: 1e9, x1: -1e9 }; }
            if (w0.b.x0 < pe.x0) { pe.x0 = w0.b.x0; }
            if (w0.b.x1 > pe.x1) { pe.x1 = w0.b.x1; }
        }
        function nearestWord(page, pt) {
            var best = -1, bestD = AK_LABEL, pl = byPage[page] || [];
            for (var pi = 0; pi < pl.length; pi++) {
                var wi = pl[pi], w = words[wi];
                var d = akPtRectDist(pt, akBoxRect(w.b));
                if (d < bestD) { bestD = d; best = wi; }
            }
            return best;
        }
        function insideMark(wi) {
            var w = words[wi], al = annByPage[w.p] || [];
            for (var mi = 0; mi < al.length; mi++) {
                var m = al[mi];
                if (AK_MARKS[A[m].type] && akRectDist(akBoxRect(w.b), rects[m]) <= 1) { return true; }
            }
            return false;
        }
        function sideDist(wi) {
            var w = words[wi], pe = pageExt[w.p];
            return Math.min(w.b.x0 - pe.x0, pe.x1 - w.b.x1);
        }
        // 本文の段落から離れて、ぽつんと置かれた行か（書き込まれた指示文らしさ）
        function isolated(wi) {
            akTick("ぽつんとした行か " + wi);
            var w = words[wi], h = w.b.y1 - w.b.y0, pl = byPage[w.p];
            for (var pi = 0; pi < pl.length; pi++) {
                var x = pl[pi], v = words[x];
                if (x === wi) { continue; }
                var xov = Math.min(v.b.x1, w.b.x1) - Math.max(v.b.x0, w.b.x0);
                if (xov < 0.5 * Math.min(v.b.x1 - v.b.x0, w.b.x1 - w.b.x0)) { continue; }
                var gap = Math.max(v.b.y0 - w.b.y1, w.b.y0 - v.b.y1);
                if (gap >= 0 && gap < 0.8 * h) { return false; }
            }
            return true;
        }
        var skip = {}, labelOf = {}, pointersOf = {};
        var rowCache = [];
        function peekRow(wi) {
            if (rowCache[wi]) { return rowCache[wi]; }
            return peekRow0(wi);
        }
        function peekRow0(wi) {
            akTick("行の判定 " + wi);
            var w = words[wi], h = w.b.y1 - w.b.y0, row = [wi], changed = true;
            var minX = w.b.x0, maxX = w.b.x1, pl = byPage[w.p], cands = [], pi, ci;
            // 同じ高さにある単語だけを候補にしてから、横につながるものを集める
            for (pi = 0; pi < pl.length; pi++) {
                var x0 = pl[pi], v0 = words[x0];
                if (x0 === wi) { continue; }
                var vh = v0.b.y1 - v0.b.y0;
                var ov = Math.min(v0.b.y1, w.b.y1) - Math.max(v0.b.y0, w.b.y0);
                // 文字の大きさがはっきり違うもの（本文の横の小さな書き込み）は同じ行にしない
                if (Math.abs(vh - h) > 0.25 * Math.max(vh, h)) { continue; }
                if (ov >= 0.5 * Math.min(h, vh)) { cands.push(x0); }
            }
            // 左から順に並べ、起点から右へ・左へと、すき間が小さいあいだだけつなげる
            cands.push(wi);
            cands.sort(function (p, q) { return words[p].b.x0 - words[q].b.x0; });
            var si0 = 0;
            for (ci = 0; ci < cands.length; ci++) { if (cands[ci] === wi) { si0 = ci; break; } }
            for (ci = si0 + 1; ci < cands.length; ci++) {
                var vr = words[cands[ci]], ghr = 1.2 * Math.min(h, vr.b.y1 - vr.b.y0);
                if (vr.b.x0 > maxX + ghr) { break; }
                row.push(cands[ci]);
                if (vr.b.x1 > maxX) { maxX = vr.b.x1; }
            }
            for (ci = si0 - 1; ci >= 0; ci--) {
                var vl = words[cands[ci]], ghl = 1.2 * Math.min(h, vl.b.y1 - vl.b.y0);
                if (vl.b.x1 < minX - ghl) { continue; }
                row.push(cands[ci]);
                if (vl.b.x0 < minX) { minX = vl.b.x0; }
            }
            row.sort(function (p, q) { return words[p].b.x0 - words[q].b.x0; });
            // 本文の行の横に、すき間をあけて書き込まれたメモ（余白の指示文）は別の行にする。
            //   すき間で区切り、修正後PDFに残る部分と残らない部分が分かれるときだけ分ける
            var segs = [[row[0]]];
            for (ci = 1; ci < row.length; ci++) {
                var pw0 = words[row[ci - 1]], cw0 = words[row[ci]];
                var hh = Math.min(pw0.b.y1 - pw0.b.y0, cw0.b.y1 - cw0.b.y0);
                if (keep && cw0.b.x0 - pw0.b.x1 > 0.6 * hh) { segs.push([]); }
                segs[segs.length - 1].push(row[ci]);
            }
            if (segs.length > 1) {
                var cls = function (sg) {
                    var kt = 0, kk = 0;
                    for (var si = 0; si < sg.length; si++) { var kw = keep[sg[si]]; if (kw) { kt += kw.t; kk += kw.k; } }
                    if (kt < 2) { return "?"; }
                    return kk >= 0.6 * kt ? "k" : (kk <= 0.3 * kt ? "n" : "?");
                };
                var out = [segs[0]], oc = cls(segs[0]);
                for (ci = 1; ci < segs.length; ci++) {
                    var c2 = cls(segs[ci]);
                    if ((oc === "k" && c2 === "n") || (oc === "n" && c2 === "k")) { out.push(segs[ci]); oc = c2; }
                    else { out[out.length - 1] = out[out.length - 1].concat(segs[ci]); if (oc === "?") { oc = c2; } }
                }
                for (ci = 0; ci < out.length; ci++) {
                    for (var cj = 0; cj < out[ci].length; cj++) { rowCache[out[ci][cj]] = out[ci]; }
                }
                return rowCache[wi];
            }
            for (ci = 0; ci < row.length; ci++) { rowCache[row[ci]] = row; }
            return row;
        }
        function takeRow(wi) {
            var row = peekRow(wi), t = "";
            for (var r = 0; r < row.length; r++) {
                if (skip[row[r]] && row[r] !== wi) { continue; }   // すでに別の指示文として読んだ単語
                skip[row[r]] = true; t += words[row[r]].raw;
            }
            return t;
        }
        // 修正後PDFにも同じ行があるか（true＝本文、false＝指示文、null＝分からない）
        function inAfter(wi) {
            if (!afterT) { return null; }
            var row = peekRow(wi);
            if (row.akIn === undefined) { row.akIn = inAfterRow(row); }
            return row.akIn;
        }
        function inAfterRow(row) {
            akTick("行が修正後にあるか");
            var t = "", r;
            if (keep) {
                var kt = 0, kk = 0;
                for (r = 0; r < row.length; r++) { var kw = keep[row[r]]; if (kw) { kt += kw.t; kk += kw.k; } }
                if (kt >= 2) { return kk >= 0.6 * kt; }
            }
            for (r = 0; r < row.length; r++) { t += words[row[r]].raw; }
            t = akNorm(t);
            if (t.length < 4) { return null; }
            if (afterT.indexOf(t) >= 0) { return true; }
            // 一部が直された本文の行もあるので、4文字ずつに区切って半分以上が修正後にあれば本文
            var hit = 0, all = 0;
            for (var c = 0; c + 4 <= t.length; c += 2) { all++; if (afterT.indexOf(t.substr(c, 4)) >= 0) { hit++; } }
            return hit * 2 >= all;
        }
        function looksLabel(wi, alone) {
            if (skip[wi]) { return true; }
            var ia = inAfter(wi);
            if (ia !== null) { return !ia; }
            return alone || isolated(wi);
        }
        function addLabel(root, wi) {
            akTick("指示文に加える " + wi);
            var before = {};
            for (var s0 in skip) { before[s0] = true; }
            var txt = takeRow(wi);
            if (!labelOf[root]) { labelOf[root] = []; }
            labelOf[root].push(txt);
            if (!labelOf[root].wordSet) { labelOf[root].wordSet = {}; }
            for (var s1 in skip) { if (!before[s1]) { labelOf[root].wordSet[s1] = true; } }
        }
        akLap("4d. 指示文さがしの準備");
        // 指示文が注釈（テキストボックス）で書かれているグループでは、線の空いた端は対象を指している
        var hasFT = {};
        for (i = 0; i < n; i++) { if (A[i].type === "FreeText" && akStr(A[i].contents)) { hasFT[find(i)] = true; } }
        var order = [];
        for (i = 0; i < n; i++) { if (ends[i] && free[i].length === 1) { order.push(i); } }
        for (i = 0; i < n; i++) { if (ends[i] && free[i].length === 2) { order.push(i); } }
        for (var oi = 0; oi < order.length; oi++) {
            akTick("線の先の指示文 " + oi);
            i = order[oi];
            var root = find(i);
            var cand = [];
            for (k = 0; k < free[i].length; k++) {
                var wi2 = nearestWord(A[i].page, free[i][k]);
                cand.push({ pt: free[i][k], w: (wi2 >= 0 && !insideMark(wi2)) ? wi2 : -1 });
            }
            // どちらの端が指示文か：線の片方が注釈にふれていれば、もう片方が指示文。
            // 両端とも空いていれば、ぽつんと置かれた行（またはすでに読んだ指示文）の側を指示文とする
            var isLab = [];
            for (k = 0; k < cand.length; k++) {
                var cw = cand[k].w;
                isLab[k] = cw >= 0 && !hasFT[root] && looksLabel(cw, cand.length === 1);
            }
            if (!afterT && cand.length === 2 && !isLab[0] && !isLab[1] && cand[0].w >= 0 && cand[1].w >= 0) {
                isLab[sideDist(cand[0].w) <= sideDist(cand[1].w) ? 0 : 1] = true;
            }
            var hasNew = false;
            for (k = 0; k < cand.length; k++) { if (isLab[k] && !skip[cand[k].w]) { hasNew = true; } }
            for (k = 0; k < cand.length; k++) {
                if (isLab[k]) {
                    if (!labelOf[root]) { labelOf[root] = []; }
                    if (skip[cand[k].w] && hasNew) { continue; }   // 別の指示文につながっている線
                    if (skip[cand[k].w]) {
                        // すでに別の線で読んだ指示文
                        for (var r0 in labelOf) {
                            if (labelOf[r0].wordSet && labelOf[r0].wordSet[cand[k].w]) {
                                for (var t0 = 0; t0 < labelOf[r0].length; t0++) {
                                    if (labelOf[root].join("\u0001").indexOf(labelOf[r0][t0]) < 0) { labelOf[root].push(labelOf[r0][t0]); }
                                }
                            }
                        }
                    } else {
                        addLabel(root, cand[k].w);
                    }
                } else {
                    if (!pointersOf[root]) { pointersOf[root] = []; }
                    pointersOf[root].push({ page: A[i].page, pt: cand[k].pt });
                }
            }
        }

        akLap("4e. 線の先の指示文");
        // 手書き（引き出し線がわり）の先にある指示文
        for (i = 0; i < n; i++) {
            if (A[i].type !== "Ink") { continue; }
            var rootI = find(i);
            if (labelOf[rootI] && labelOf[rootI].length) { continue; }
            var bw = -1, bd = AK_LABEL, pl3 = byPage[A[i].page] || [];
            for (var pi3 = 0; pi3 < pl3.length; pi3++) {
                var wi3 = pl3[pi3], w3 = words[wi3];
                if (skip[wi3]) { continue; }
                var d3 = akRectDist(akBoxRect(w3.b), rects[i]);
                if (d3 < bd && !insideMark(wi3) && looksLabel(wi3, false)) { bd = d3; bw = wi3; }
            }
            if (bw >= 0) { addLabel(rootI, bw); }
        }
        akLap("4f. 手書きの先の指示文");
        // 線でつながっていない書き込み（注釈のそばにあって、修正後PDFにない、ぽつんとした行）
        //   同じ行の余白に書かれた短いメモ（直した後の文字など）は、その行の印のグループに加える
        if (afterT) {
            for (var wi4 = 0; wi4 < words.length; wi4++) {
                akTick("余白の書き込み 単語" + wi4);
                var w4 = words[wi4];
                if (skip[wi4] || w4.out) { continue; }
                var wr = akBoxRect(w4.b), nearJ = -1, nearD = 1e9, al4 = annByPage[w4.p] || [];
                var short4 = akNorm(w4.raw).length <= 12;
                for (var ai4 = 0; ai4 < al4.length; ai4++) {
                    j = al4[ai4];
                    var rj = rects[j];
                    // 明らかに遠いもの（上下にずれていて、近くもない）は計算しない
                    if ((wr[1] - rj[3] > AK_LABEL || rj[1] - wr[3] > AK_LABEL) || wr[0] - rj[2] > 120 || rj[0] - wr[2] > 120) { continue; }
                    var dd4 = akRectDist(wr, rj);
                    var band = Math.min(wr[3], rects[j][3]) - Math.max(wr[1], rects[j][1]) > 0 &&
                               short4 && dd4 <= 120 && AK_MARKS[A[j].type];
                    if ((dd4 <= AK_LABEL || band) && dd4 < nearD) { nearD = dd4; nearJ = j; }
                }
                akTick("余白の書き込み 判定 " + wi4);
                if (nearJ < 0 || inAfter(wi4) !== false || insideMark(wi4) || !isolated(wi4)) { continue; }
                addLabel(find(nearJ), wi4);
            }
        }

        akLap("4g. 余白の書き込み（注釈 " + n + "）");
        // ---- 本文の文字（指示文を除く）
        var chars = akBuildChars(words, skip);
        // 本文の文字 → 修正後PDFの文字番号（比較は上の1回だけで済ませる）
        var cmap = null;
        if (pmap) {
            cmap = [];
            for (var pc2 = 0; pc2 < pre.length; pc2++) { if (!skip[pre[pc2].w]) { cmap.push(pmap[pc2]); } }
            if (cmap.length !== chars.length) { cmap = null; }
        }
        var list = [];
        function ctxL(pos) { return akJoin(chars, pos - AK_CTX, pos - 1); }
        function ctxR(pos) { return akJoin(chars, pos, pos + AK_CTX - 1); }
        function groupLabels(idx) {
            var root = find(idx), r = [], m;
            var labs = labelOf[root] || [];
            for (m = 0; m < labs.length; m++) { r.push(labs[m]); }
            for (m = 0; m < n; m++) {
                if (find(m) === root && A[m].type === "FreeText" && akStr(A[m].contents)) { r.push(akStr(A[m].contents).replace(/[\r\n]+/g, " ").replace(/\s+$/, "")); }
            }
            return r;
        }
        function groupMemo(idx) {
            var root = find(idx), parts = [], m;
            var labs = labelOf[root] || [];
            for (m = 0; m < labs.length; m++) { parts.push("指示「" + labs[m] + "」"); }
            for (m = 0; m < n; m++) {
                if (find(m) !== root) { continue; }
                if (A[m].type === "FreeText" && akStr(A[m].contents)) { parts.push("指示「" + akStr(A[m].contents).replace(/[\r\n]+/g, " ").replace(/\s+$/, "") + "」"); }
            }
            for (m = 0; m < n; m++) {
                if (find(m) === root && A[m].type === "Ink") { parts.push("（手書きあり）"); break; }
            }
            return parts.join(" ");
        }
        function joinMemo() {
            var r = [];
            for (var m = 0; m < arguments.length; m++) { if (arguments[m]) { r.push(arguments[m]); } }
            return r.join(" / ");
        }
        function addRange(kind, a1, range, N, memo) {
            var ins = { kind: kind, page: a1.page + 1, O: "", N: N || "", L: "", R: "", memo: memo || "",
                        author: akStr(a1.author), s: -1, e: -1 };
            if (range) {
                ins.O = akJoin(chars, range[0], range[1]);
                ins.L = ctxL(range[0]);
                ins.R = ctxR(range[1] + 1);
                ins.s = range[0]; ins.e = range[1];
            }
            list.push(ins);
            return ins;
        }
        var used = [];
        var groupDone = {};

        // 置換（取り消し線＋キャレットの組）
        for (i = 0; i < n; i++) {
            var c = A[i];
            if (c.type !== "Caret" || used[i]) { continue; }
            var si = -1;
            for (j = 0; j < n; j++) {
                var x2 = A[j];
                if (x2.type !== "StrikeOut" || used[j] || x2.page !== c.page) { continue; }
                if (akStr(x2.inReplyTo) === akStr(c.name) || akStr(c.inReplyTo) === akStr(x2.name)) { si = j; break; }
            }
            if (si < 0 && akStr(c.intent) === "Replace") {
                var bestD = 30;
                for (j = 0; j < n; j++) {
                    if (A[j].type !== "StrikeOut" || used[j] || A[j].page !== c.page) { continue; }
                    var dd = akRectDist(rects[i], rects[j]);
                    if (dd < bestD) { bestD = dd; si = j; }
                }
            }
            if (si < 0) { continue; }
            var s = A[si];
            used[i] = true; used[si] = true;
            var range = akCharsInQuads(chars, s.page, s.quads || []);
            var O = range ? akJoin(chars, range[0], range[1]) : "";
            var N = akStr(c.contents), sc = akStr(s.contents);
            if (N === "" && sc !== "" && akNorm(sc) !== O) { N = sc; }
            addRange("replace", s, range, N, joinMemo(replies[c.name] || replies[s.name], groupMemo(si)));
            groupDone[find(si)] = true; groupDone[find(i)] = true;
        }

        for (i = 0; i < n; i++) {
            a = A[i];
            if (used[i] || isReply[i] || AK_LEADERS[a.type]) { continue; }
            var t = a.type, cont = akStr(a.contents), rep = replies[a.name] || "", gm = groupMemo(i);
            if (t === "StrikeOut") {
                used[i] = true; groupDone[find(i)] = true;
                var r1 = akCharsInQuads(chars, a.page, a.quads || []);
                var O2 = r1 ? akJoin(chars, r1[0], r1[1]) : "";
                if (cont !== "" && akNorm(cont) !== O2 && !akIsDeleteWord(cont)) {
                    addRange("replace", a, r1, cont, joinMemo("取り消し線のメモ欄の文字を「入れる文字」として判定", rep, gm));
                } else {
                    addRange("delete", a, r1, "", joinMemo(rep, gm));
                }
            } else if (t === "Caret") {
                used[i] = true; groupDone[find(i)] = true;
                var pos = akCaretPos(chars, a.page, rects[i]);
                var ins = { kind: "insert", page: a.page + 1, O: "", N: cont, L: "", R: "", memo: joinMemo(rep, gm),
                            author: akStr(a.author), s: pos, e: pos - 1 };
                if (pos >= 0) { ins.L = ctxL(pos); ins.R = ctxR(pos); }
                list.push(ins);
            } else if (AK_MARKS[t]) {
                used[i] = true; groupDone[find(i)] = true;
                var r3 = (t === "Square" || t === "Circle") ? akCharsInRect(chars, a.page, a.rect)
                                                            : akCharsInQuads(chars, a.page, a.quads || []);
                var cm = addRange("comment", a, r3, "", joinMemo(cont, rep, gm));
                cm.labels = groupLabels(i);
                if (!r3) {
                    // 文字のない所（アキなど）への印：その位置の前後の文字を手がかりにする
                    var p3 = akCaretPos(chars, a.page, rects[i]);
                    if (p3 >= 0) { cm.L = ctxL(p3); cm.R = ctxR(p3); cm.s = p3; cm.e = p3 - 1; cm.space = true; }
                }
            }
        }

        // 印のないグループ（指示文・手書き・ノートだけ）
        var seen = {};
        for (i = 0; i < n; i++) {
            if (used[i] || isReply[i]) { continue; }
            var root2 = find(i);
            if (groupDone[root2] || seen[root2]) { continue; }
            var memo = [], page = -1, hasInk = false, hasAny = false;
            for (j = 0; j < n; j++) {
                if (find(j) !== root2 || isReply[j]) { continue; }
                if (page < 0 || !AK_LEADERS[A[j].type]) { if (page < 0 || A[j].page < page) { page = A[j].page; } }
                if (A[j].type === "Ink") { hasInk = true; hasAny = true; }
                else if (!AK_LEADERS[A[j].type]) {
                    hasAny = true;
                    if (akStr(A[j].contents)) { memo.push((A[j].type === "FreeText" ? "指示「" : "メモ「") + akStr(A[j].contents).replace(/[\r\n]+/g, " ").replace(/\s+$/, "") + "」"); }
                    if (replies[A[j].name]) { memo.push(replies[A[j].name]); }
                }
            }
            var labs2 = labelOf[root2] || [];
            for (j = 0; j < labs2.length; j++) { memo.unshift("指示「" + labs2[j] + "」"); hasAny = true; }
            if (hasInk) { memo.push("（手書き）"); }
            seen[root2] = true;
            if (!hasAny) { continue; }   // 線だけのものは出さない
            var oth = { kind: "other", page: page + 1, O: "", N: "", L: "", R: "", memo: memo.join(" "),
                        author: akStr(A[i].author), s: -1, e: -1, labels: groupLabels(i) };
            var ptrs = pointersOf[root2] || [];
            for (j = 0; j < ptrs.length && oth.s < 0; j++) {
                var ci = akNearestChar(chars, ptrs[j].page, ptrs[j].pt, 15);
                if (ci >= 0) {
                    // 線の先の1行を対象にする
                    var rs = ci, re = ci;
                    while (rs > 0 && akSameLine(chars[rs - 1], chars[ci])) { rs--; }
                    while (re < chars.length - 1 && akSameLine(chars[re + 1], chars[ci])) { re++; }
                    oth.s = rs; oth.e = re; oth.O = akJoin(chars, rs, re); oth.L = ctxL(rs); oth.R = ctxR(re + 1);
                    oth.page = ptrs[j].page + 1; oth.line = true;
                }
            }
            list.push(oth);
        }

        // ページ順・位置順に並べる
        for (i = 0; i < list.length; i++) { list[i].seq = i; }
        list.sort(function (p, q) {
            if (p.page !== q.page) { return p.page - q.page; }
            var ps = p.s < 0 ? 1e9 : p.s, qs = q.s < 0 ? 1e9 : q.s;
            return (ps - qs) || (p.seq - q.seq);
        });
        for (i = 0; i < list.length; i++) { list[i].no = i + 1; }
        akLap("5. 赤字の一覧づくり");
        return { chars: chars, list: list, words: words, cmap: cmap };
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
        'td{border-bottom:1px solid #e5e7eb;padding:7px 8px;vertical-align:top}.k{white-space:nowrap}td.no{width:32px;color:#6b7280;font-size:12px}td.pg{width:44px;font-weight:700}' +
        'td.st{width:96px;font-weight:800;white-space:nowrap}.st-ok{color:#2f7d4f}.st-ng{color:#b42318}.st-chk{color:#a15c00}' +
        'tr.ng td{background:#fff5f4}tr.chk td{background:#fffaf0}' +
        '.k{display:inline-block;font-size:11.5px;font-weight:700;border-radius:3px;padding:0 6px;color:#fff;background:#1e3a5f}' +
        '.note{font-size:12px;color:#5b6472}.ctx{color:#6b7280}td.af{width:150px;word-break:break-all}' +
        'del{background:#fde2e0;color:#b42318;text-decoration:line-through;text-decoration-thickness:2px}' +
        'ins{background:#dcebfb;color:#0b4f96;text-decoration:none;font-weight:700;border-bottom:2px solid #1d6fb8}' +
        '.empty{padding:16px;text-align:center;color:#2f7d4f;font-weight:700;background:#e8f4ec;border-radius:6px}' +
        'details{margin-top:20px}summary{cursor:pointer;font-weight:700;color:#1e3a5f;margin-bottom:8px}' +
        '@media print{body{padding:0}}';

    function akHtml(title, body) {
        return akAscii('<!DOCTYPE html>\n<html lang="ja"><head><meta charset="utf-8"><title>' + akEsc(title) +
            '</title><style>' + AK_CSS + '</style></head><body>' + body + '</body></html>');
    }

    var AK_ST = { ok: "○ 反映済み", ng: "× 未反映", chk: "△ 要確認", skip: "－ 判定しない" };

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

    function akAfterCell(t, a) {
        if (t === null || t === undefined) { return '<span class="note">（場所が見つからない）</span>'; }
        if (t === "") { return '<span class="note">' + (a && !a.O && !a.N ? '（間に文字なし）' : '（消えた）') + '</span>'; }
        return '<b>' + akEsc(t.length > 60 ? t.substr(0, 60) + "…" : t) + '</b>';
    }

    function akInstrTable(list) {
        if (!list.length) { return '<div class="empty">赤字（注釈）はありません</div>'; }
        var rows = [];
        for (var i = 0; i < list.length; i++) {
            var a = list[i], j = a.judge;
            rows.push('<tr class="' + j.st + '"><td class="no">' + a.no + '</td><td class="pg">' + a.page + '</td>' +
                '<td><span class="k">' + akEsc(AK_KIND[a.kind] || a.kind) + '</span></td><td>' + akInstrCell(a) + '</td>' +
                '<td class="af">' + akAfterCell(j.after, a) + '</td>' +
                '<td class="st st-' + j.st + '">' + AK_ST[j.st] + (j.note ? '<div class="note">' + akEsc(j.note) + '</div>' : '') + '</td></tr>');
        }
        return '<table><thead><tr><th>No.</th><th>頁</th><th>種類</th><th>赤字の内容（<del>消す</del> <ins>入れる</ins>）</th><th>修正後</th><th>判定</th></tr></thead><tbody>' +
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

    var akBrowseOpen = app.trustedFunction(function (visible) {
        app.beginPriv();
        try {
            var r = app.browseForDoc({ bSave: false });
            if (!r || !r.cPath) { return null; }
            akLastPath = { cPath: r.cPath, cFS: r.cFS };
            akDiagT = new Date().getTime(); akDiagT0 = akDiagT;
            var d = app.openDoc({ cPath: r.cPath, cFS: r.cFS, bHidden: !visible });
            akLap("0. 修正後PDFを開いた");
            return d || null;
        } finally {
            app.endPriv();
        }
    });
    var akLastPath = null;

    // 最後に選んだPDFを画面に開く（読み込みは見えない状態で済ませ、枠を付けるときだけ開く）
    var akOpenVisible = app.trustedFunction(function () {
        app.beginPriv();
        try {
            if (!akLastPath) { return null; }
            return app.openDoc({ cPath: akLastPath.cPath, cFS: akLastPath.cFS }) || null;
        } catch (e) {
            return null;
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
    //  → 再校PDFの「漏れ」「指示にない変更」の場所に赤枠を付ける
    // ================================================================
    var AK_AUTHOR = "赤字チェック";

    function akBox(cs, s, e) {
        var r = null;
        for (var i = Math.max(0, s); i <= e && i < cs.length; i++) {
            var c = cs[i];
            if (c.x0 === undefined) { continue; }
            if (r && c.p !== r.p) { break; }
            if (!r) { r = { p: c.p, x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1 }; continue; }
            if (c.x0 < r.x0) { r.x0 = c.x0; }
            if (c.y0 < r.y0) { r.y0 = c.y0; }
            if (c.x1 > r.x1) { r.x1 = c.x1; }
            if (c.y1 > r.y1) { r.y1 = c.y1; }
        }
        return r;
    }
    // 文字と文字の間（何もない所）を示す枠
    function akGapBox(cs, i) {
        var a = cs[i - 1], b = cs[i];
        if (a && b && akSameLine(a, b)) {
            if (a.h !== false) { return { p: a.p, x0: a.x1 - 3, x1: b.x0 + 3, y0: Math.min(a.y0, b.y0), y1: Math.max(a.y1, b.y1) }; }
            return { p: a.p, x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), y0: b.y1 - 3, y1: a.y0 + 3 };
        }
        var c = b || a;
        if (!c || c.x0 === undefined) { return null; }
        return { p: c.p, x0: c.x0 - 3, x1: c.x1 + 3, y0: c.y0 - 2, y1: c.y1 + 2 };
    }
    function akGap(a, b) {
        if (!a || !b || !akSameLine(a, b)) { return null; }
        return a.h !== false ? b.x0 - a.x1 : a.y0 - b.y1;
    }
    function akInner(cs, s, e) {
        var t = 0;
        for (var i = s; i <= e; i++) { t += cs[i].h !== false ? cs[i].x1 - cs[i].x0 : cs[i].y1 - cs[i].y0; }
        return t;
    }

    // 位置で確かめる判定（上付き・アキ・改行など）
    function akMakeGeo(bChars, aChars) {
        return function (name, ins, loc) {
            if (!loc) { return null; }
            var aL = aChars[loc.s - 1], aR = aChars[loc.e];
            if (name === "sup" || name === "sub") {
                if (loc.e <= loc.s || !aL || aL.x0 === undefined || aL.h === false) { return null; }
                var hs = 0, cy = 0, cnt = 0;
                for (var i = loc.s; i < loc.e; i++) {
                    var c = aChars[i];
                    if (c.w === aL.w) { return null; }   // 同じ単語の中では大きさが分からない
                    hs += c.y1 - c.y0; cy += (c.y0 + c.y1) / 2; cnt++;
                }
                hs /= cnt; cy /= cnt;
                var rh = aL.y1 - aL.y0, rc = (aL.y0 + aL.y1) / 2;
                var small = hs < 0.85 * rh;
                if (name === "sup") { return small && cy > rc + 0.1 * rh; }
                return small && cy < rc - 0.1 * rh;
            }
            if (name === "kaigyo" || name === "oikomi") {
                if (!aL || !aR || aL.x0 === undefined) { return null; }
                var same = akSameLine(aL, aR);
                return name === "kaigyo" ? !same : same;
            }
            // すき間
            if (ins.s < 1 || ins.e + 1 >= bChars.length || !aL || !aR) { return null; }
            var gb = akGap(bChars[ins.s - 1], bChars[ins.e + 1]);
            var ga = akGap(aL, aR);
            if (gb === null || ga === null) { return null; }
            if (ins.e >= ins.s) { gb -= akInner(bChars, ins.s, ins.e); }
            if (loc.e > loc.s) { ga -= akInner(aChars, loc.s, loc.e - 1); }
            if (name === "tsume") { return gb - ga > 1 ? true : (ga >= gb - 0.5 ? false : null); }
            if (name === "ake") { return ga - gb > 1; }
            return Math.abs(ga - gb) > 1;   // gap：すき間が変わったか
        };
    }

    // 赤字PDFの文字番号 → 修正後PDFの文字番号（変わらなかった文字だけ。変わった所は -1）
    //   長い文書でも重くならないように、両方に1回ずつしか出てこない8文字を「目印」にして先に対応づけ、
    //   目印と目印の間だけを細かく比べる
    var AK_GRAM = 8;
    function akCharMap(chars, aChars) {
        var bs = akJoin(chars, 0, chars.length - 1), as = akJoin(aChars, 0, aChars.length - 1);
        var n = bs.length, m = as.length, map = [], i;
        for (i = 0; i < n; i++) { map.push(-1); }
        var stM = 0, stArea = 0, stMax = 0, stAnc = 0;
        akLap("3b. 文字をつなげる");
        // 範囲 [i0,i1) と [j0,j1) で、両方に1回ずつしか出てこない g 文字の並びを目印にして対応づける
        // 文字を数（文字コード）の配列にしておく（長い文字列から何度も取り出すと Acrobat では遅いため）
        var cB = [], cA = [];
        for (i = 0; i < n; i++) { cB.push(bs.charCodeAt(i)); }
        for (i = 0; i < m; i++) { cA.push(as.charCodeAt(i)); }
        akLap("3c-1. 文字を数にする");
        function anchors(i0, i1, j0, j1, g) {
            var x, y, t, NB = 65536, top = (stAnc === 0);
            // 並びごとのハッシュと、ハッシュの下16ビットで引く「バケツ」（数の配列だけで作る）
            function build(codes, s0, s1) {
                var hs = [], head = [], next = [], q, h;
                for (q = 0; q < NB; q++) { head.push(-1); }
                for (q = s0; q + g <= s1; q++) {
                    h = 0;
                    for (t = 0; t < g; t++) { h = (h * 31 + codes[q + t]) % 1000003; }
                    hs.push(h);
                    var bk = h % NB;
                    next.push(head[bk]); head[bk] = q - s0;
                }
                return { hs: hs, head: head, next: next, s0: s0 };
            }
            function same(c1, p1, c2, p2) {
                for (var u = 0; u < g; u++) { if (c1[p1 + u] !== c2[p2 + u]) { return false; } }
                return true;
            }
            // codes の位置 p の並びが、表 T の中にいくつあるか（2つ目が見つかったら止める）。1つなら位置を返す
            function findOnce(T, codes, p, h, tc) {
                var found = -1, k = T.head[h % NB];
                while (k >= 0) {
                    if (T.hs[k] === h && same(tc, T.s0 + k, codes, p)) {
                        if (found >= 0) { return -2; }
                        found = T.s0 + k;
                    }
                    k = T.next[k];
                }
                return found;
            }
            var TB = build(cB, i0, i1), TA = build(cA, j0, j1);
            if (top) { akLap("3c-2. 目印の表づくり"); }
            var pi = [], pj = [];
            for (x = i0; x + g <= i1; x++) {
                var hx = TB.hs[x - i0];
                if (findOnce(TB, cB, x, hx, cB) !== x) { continue; }   // 赤字PDFの中で1回だけか
                y = findOnce(TA, cB, x, hx, cA);                          // 修正後PDFの中でも1回だけか
                if (y >= 0) { pi.push(x); pj.push(y); }
            }
            if (top) { akLap("3c-3. 目印の組み合わせ（" + pi.length + "組）"); }
            // 順番が入れ替わらない最長の並び（最長増加部分列）
            var tails = [], tIdx = [], prev = [], k;
            for (k = 0; k < pj.length; k++) {
                var lo = 0, hi = tails.length;
                while (lo < hi) { var mid = (lo + hi) >> 1; if (tails[mid] < pj[k]) { lo = mid + 1; } else { hi = mid; } }
                tails[lo] = pj[k]; tIdx[lo] = k; prev[k] = lo > 0 ? tIdx[lo - 1] : -1;
            }
            var chain = [];
            for (k = tails.length ? tIdx[tails.length - 1] : -1; k >= 0; k = prev[k]) { chain.push(k); }
            chain.reverse();
            var lastI = i0 - 1, lastJ = j0 - 1, got = 0;
            for (var c = 0; c < chain.length; c++) {
                var ii = pi[chain[c]], jj = pj[chain[c]];
                for (var t = 0; t < g; t++) {
                    x = ii + t; y = jj + t;
                    if (x > lastI && y > lastJ && x < i1 && y < j1) { map[x] = y; lastI = x; lastJ = y; got++; }
                }
            }
            return got;
        }
        // 対応づいた文字の間（まだ対応していない所）ごとに fn を呼ぶ
        function eachGap(i0, i1, j0, j1, fn) {
            var bi = i0, aj = j0;
            for (var x = i0; x <= i1; x++) {
                if (x < i1 && map[x] < 0) { continue; }
                var mj = x < i1 ? map[x] : j1;
                if (x > bi && mj > aj) { fn(bi, x, aj, mj); }
                bi = x + 1; aj = mj + 1;
            }
        }
        // 小さい範囲は1文字ずつ細かく比べる。大きい範囲は短い目印で区切り直してから比べる
        var GRAMS = [8, 5, 3];
        function align(i0, i1, j0, j1, level) {
            if (i1 <= i0 || j1 <= j0) { return; }
            var area = (i1 - i0) * (j1 - j0);
            if (area <= 160000) {
                stM++; stArea += area; if (area > stMax) { stMax = area; }
                var ops = myers(bs.substring(i0, i1).split(""), as.substring(j0, j1).split(""), 200);
                if (ops) {
                    for (var q = 0; q < ops.length; q++) { if (ops[q][0] === "=") { map[i0 + ops[q][1]] = j0 + ops[q][2]; } }
                }
                return;
            }
            if (level >= GRAMS.length) { return; }   // 目印も見つからない大きな所は「変わった」とする
            var got = anchors(i0, i1, j0, j1, GRAMS[level]);
            stAnc++;
            if (level === 0) { akLap("3c-4. 目印の並びの確定（目印の文字 " + got + "）"); }
            if (!got) { align(i0, i1, j0, j1, level + 1); return; }
            eachGap(i0, i1, j0, j1, function (a0, a1, b0, b1) { align(a0, a1, b0, b1, level + 1); });
        }
        align(0, n, 0, m, 0);
        akLap("3d. 細かい比較（" + stM + "回・合計 " + stArea + "・最大 " + stMax + "・目印さがし " + stAnc + "回）");
        return map;
    }

    // 赤字の場所を、前後の変わらなかった文字から求める
    function akMapLoc(map, ins, aLen) {
        if (ins.s < 0) { return null; }
        var i = ins.s - 1, j = Math.max(ins.e, ins.s - 1) + 1;
        while (i >= 0 && map[i] < 0) { i--; }
        while (j < map.length && map[j] < 0) { j++; }
        var s = i >= 0 ? map[i] + 1 : 0, e = j < map.length ? map[j] : aLen;
        if (e < s || e - s > 400) { return null; }
        return { s: s, e: e };
    }

    // 指示にない変更：前後の版の文字を比べ、どの赤字の位置にも当たらない変更（ページ送りで移っただけのものは除く）
    //   map：赤字PDFの文字番号 → 修正後PDFの文字番号（akCharMap）
    function akExtraChanges(chars, aChars, list, map) {
        var xs = [], lastB = -1, lastA = -1, i, k;
        for (i = 0; i <= chars.length; i++) {
            var mi = i < chars.length ? map[i] : aChars.length;
            if (mi < 0 || mi <= lastA) { continue; }
            if (i > lastB + 1 || mi > lastA + 1) {
                var bs = lastB + 1, be = i - 1, as = lastA + 1, ae = mi - 1;
                xs.push({ d: be >= bs ? akJoin(chars, bs, be) : "", t: ae >= as ? akJoin(aChars, as, ae) : "", bs: bs, be: be, as: as, ae: ae });
            }
            lastB = i; lastA = mi;
        }
        // ページ送り：ある所で消えた文字が、別の所にそのまま増えている
        for (i = 0; i < xs.length; i++) {
            if (xs[i].d === "") { continue; }
            for (k = 0; k < xs.length; k++) {
                if (k === i || xs[k].t === "" || xs[k].tMoved) { continue; }
                // 1文字だけのものは、すぐ近く（ページの変わり目など）に移ったときだけ
                if (xs[i].d.length < 2 && Math.abs(xs[k].as - xs[i].as) > 80) { continue; }
                // ノンブル（数字）の位置だけ違うものも、移っただけとみなす
                if (xs[k].t === xs[i].d || xs[k].t.replace(/[0-9]/g, "") === xs[i].d.replace(/[0-9]/g, "")) {
                    xs[i].dMoved = true; xs[k].tMoved = true; break;
                }
            }
        }
        var extra = [];
        for (i = 0; i < xs.length; i++) {
            var x = xs[i];
            var D = x.dMoved ? "" : x.d, I = x.tMoved ? "" : x.t;
            if (D === "" && I === "") { continue; }
            var hit = false;
            for (var j = 0; j < list.length && !hit; j++) {
                var a = list[j];
                if (a.s < 0) { continue; }
                if (a.s - 3 <= x.be + 1 && x.bs - 1 <= a.e + 3) { hit = true; }
            }
            if (hit) { continue; }
            var pg = chars.length ? chars[Math.min(Math.max(x.bs, 0), chars.length - 1)].p + 1 : 0;
            extra.push({ page: pg, L: akJoin(chars, x.bs - 10, x.bs - 1), D: D, I: I, R: akJoin(chars, x.be + 1, x.be + 10),
                         box: I !== "" ? akBox(aChars, x.as, x.ae) : akGapBox(aChars, x.as) });
        }
        return extra;
    }

    function akClip(t, n) { t = String(t); return t.length > n ? t.substr(0, n) + "…" : t; }

    // 修正後PDFに赤枠を付ける（前回の赤枠は消してから）
    function akMark(after, items) {
        var old = null;
        try { after.syncAnnotScan(); old = after.getAnnots(); } catch (e) {}
        if (old) { for (var i = 0; i < old.length; i++) { try { if (old[i].author === AK_AUTHOR) { old[i].destroy(); } } catch (e2) {} } }
        var made = 0;
        for (var j = 0; j < items.length; j++) {
            var it = items[j], b = it.box;
            if (!b) { continue; }
            try {
                after.addAnnot({ type: "Square", page: b.p, rect: [b.x0 - 2, b.y0 - 2, b.x1 + 2, b.y1 + 2], width: 1.5,
                    strokeColor: it.red ? color.red : ["RGB", 1, 0.55, 0], author: AK_AUTHOR, subject: it.subject,
                    contents: it.text });
                made++;
            } catch (e3) {}
        }
        return made;
    }

    var AkajiCheck_reflect = app.trustedFunction(function (doc) {
        app.beginPriv();
        try {
            if (!doc) { akAlert("赤字の入ったPDFを開いてから実行してください。"); return; }
            doc.syncAnnotScan();
            if (!doc.getAnnots()) { akAlert("このPDFには赤字（注釈）がありません。\n赤字の入ったPDFを開いてから実行してください。"); return; }

            akAlert("次の画面で、修正後のPDF（再校PDFなど）を選んでください。", 3);
            // 修正後PDFは見えない状態で開いて読む（画面に出しながら読むと、Acrobatが応答しなくなることがある）
            var after = akBrowseOpen(false);
            if (!after) { return; }
            var afterName = after.documentFileName, afterPages = after.numPages;
            var t0 = new Date().getTime();
            var aWords = akReadWords(after, true);
            // 読み終えたらすぐ閉じる（開いたままだと、Acrobat が裏でその文書の処理をして長く止まることがあるため）
            akCloseDoc(after);
            after = null;
            akLap("1. 修正後PDFの読み込み（単語 " + aWords.length + "）");
            var aChars = akBuildChars(aWords, null);
            var T = akJoin(aChars, 0, aChars.length - 1);

            var rd = akReadProof(doc, T, aChars);
            akBusy("赤字を判定しています…");
            var chars = rd.chars, list = rd.list, i;
            var geo = akMakeGeo(chars, aChars);
            var cmap = rd.cmap || akCharMap(chars, aChars);
            akLap("6. 判定の準備（赤字 " + list.length + " 件）");
            var cnt = { ok: 0, ng: 0, chk: 0, skip: 0 };
            var marks = [], bad = [], good = [];
            for (i = 0; i < list.length; i++) {
                var a = list[i], j = akJudge(a, T, geo, akMapLoc(cmap, a, aChars.length));
                a.judge = j;
                cnt[j.st]++;
                if (j.st === "ok") { good.push(a); }
                if (j.st !== "ng" && j.st !== "chk") { continue; }
                bad.push(a);
                var box = null;
                if (j.loc) { box = j.loc.e > j.loc.s ? akBox(aChars, j.loc.s, j.loc.e - 1) : akGapBox(aChars, j.loc.s); }
                if (!box && a.s >= 0) {   // 場所が見つからないときは、赤字PDFと同じページ・位置に
                    box = a.e >= a.s ? akBox(chars, a.s, a.e) : akGapBox(chars, a.s);
                    if (box && box.p >= afterPages) { box = null; }
                }
                var what = a.O ? "「" + akClip(a.O, 20) + "」" : "";
                marks.push({ box: box, red: j.st === "ng", subject: j.st === "ng" ? "未反映" : "要確認",
                    text: (j.st === "ng" ? "× " : "△ ") + "赤字No." + a.no + "（赤字PDF " + a.page + "頁）" + what + "\n" +
                          j.note + (a.memo ? "\n" + akClip(a.memo, 80) : "") });
            }
            akBusy("指示にない変更を探しています…");
            akLap("7. 赤字の判定");
            var extra = akExtraChanges(chars, aChars, list, cmap);
            akLap("8. 指示にない変更の確認（" + extra.length + "件）");
            akBusy("修正後のPDFに枠を付けています…");
            for (i = 0; i < extra.length; i++) {
                var x = extra[i];
                marks.push({ box: x.box, red: false, subject: "指示にない変更",
                    text: "指示にない変更" + (x.D ? "\n消えた：" + akClip(x.D, 40) : "") + (x.I ? "\n増えた：" + akClip(x.I, 40) : "") });
            }
            var shown = akOpenVisible(), made = 0;
            if (shown) { made = akMark(shown, marks); after = shown; }
            akIdle();
            akLap("10. 修正後PDFを開いて枠を付ける（" + made + "個）");
            try { after.bringToFront(); } catch (eb) {}
            var sec = Math.round((new Date().getTime() - t0) / 1000);

            var problems = cnt.ng + cnt.chk + extra.length;
            var ans = app.alert({ cTitle: "赤字チェック", nIcon: problems ? 1 : 3, nType: 2, cMsg:
                (problems ? "" : "○ 漏れは見つかりませんでした。\n\n") +
                "○ 反映済み：" + cnt.ok + "件\n× 未反映：" + cnt.ng + "件\n△ 要確認：" + cnt.chk + "件\n" +
                "指示にない変更：" + extra.length + "件\n（著者への質問など、判定しないもの：" + cnt.skip + "件）\n\n" +
                (made ? "修正後のPDFの該当箇所に枠を付けました（赤＝未反映、オレンジ＝要確認・指示にない変更）。\n" +
                        "注釈の一覧（コメント）にも内容が出ます。\n\n" : "") +
                "（処理時間：" + sec + "秒）\n\n一覧（HTML）も保存しますか？" });
            if (ans !== 4) { return; }

            var exRows = [];
            for (i = 0; i < extra.length; i++) {
                var y = extra[i];
                exRows.push('<tr class="chk"><td class="no">' + (i + 1) + '</td><td class="pg">' + y.page + '</td><td>' +
                    '<span class="ctx">' + akEsc(y.L) + '</span>' + (y.D ? '<del>' + akEsc(y.D) + '</del>' : '') +
                    (y.I ? '<ins>' + akEsc(y.I) + '</ins>' : '') + '<span class="ctx">' + akEsc(y.R) + '</span></td></tr>');
            }
            var body = '<h1>赤字の反映チェック</h1>' +
                '<div class="meta">赤字PDF：' + akEsc(doc.documentFileName) + '　｜　修正後PDF：' + akEsc(afterName) + '　｜　作成：' + akNow() + '　｜　ツールの版：' + AK_VER + '</div>' +
                '<div class="sum"><div class="card ok">○ 反映済み<b>' + cnt.ok + '</b></div><div class="card ng">× 未反映<b>' + cnt.ng + '</b></div>' +
                '<div class="card chk">△ 要確認<b>' + cnt.chk + '</b></div><div class="card chk">指示にない変更<b>' + extra.length + '</b></div>' +
                '<div class="card">判定しない（質問など）<b>' + cnt.skip + '</b></div></div>' +
                '<h2>漏れ・要確認</h2>' + (bad.length ? akInstrTable(bad) : '<div class="empty">漏れはありません</div>') +
                '<h2>指示にない変更</h2>' +
                (extra.length ? '<table><thead><tr><th>No.</th><th>頁</th><th>内容（<del>消えた</del> <ins>増えた</ins>）　※頁は赤字PDFのページ</th></tr></thead><tbody>' +
                    exRows.join("") + '</tbody></table>' : '<div class="empty">指示にない変更は見つかりませんでした</div>') +
                (good.length ? '<details><summary>反映済みの赤字（' + good.length + '件）</summary>' + akInstrTable(good) + '</details>' : '');
            akSaveAndOpen("akaji_check_" + akStamp() + ".html", akHtml("赤字の反映チェック", body), true);
        } catch (e) {
            akIdle();
            akAlert("エラーが発生しました。\n" + e + (e.lineNumber ? "（" + e.lineNumber + "行目）" : ""), 0);
        } finally {
            app.endPriv();
        }
    });

    // 診断モード（段階ごとにかかった時間を表示）
    function AkajiCheck_reflectDiag(doc) {
        akDiag = true; akDiagT = 0; akDiagLog = []; akDiagSum = 0; akDiagT0 = 0; akTickLast = 0; akTickMax = 0; akTickWhere = "";
        try { AkajiCheck_reflect(doc); } finally { try { akDiagShow(); } catch (e) {} akDiag = false; }
    }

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
                '<div class="meta">責了PDF：' + akEsc(doc.documentFileName) + '　｜　下版PDF：' + akEsc(afterName) + '　｜　作成：' + akNow() + '　｜　ツールの版：' + AK_VER + '</div>' +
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
            var rd = akReadProof(doc);
            akIdle();
            var list = rd.list;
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

    // ---------- 調査用：Acrobat が読んだ単語と注釈を書き出す ----------
    function AkajiCheck_dumpWords(doc) {
        if (!doc) { akAlert("PDFを開いてから実行してください。"); return; }
        var ans = app.response({ cQuestion: "書き出すページ番号を入れてください（例：6,15）", cTitle: "赤字チェック（調査用）", cDefault: "6,15" });
        if (ans === null || ans === undefined) { return; }
        var pages = String(ans).split(/[^0-9]+/), lines = [];
        lines.push("file\t" + doc.documentFileName + "\tver\t" + AK_VER);
        var annots = [];
        try { doc.syncAnnotScan(); annots = doc.getAnnots() || []; } catch (e0) { }
        for (var pi = 0; pi < pages.length; pi++) {
            if (pages[pi] === "") { continue; }
            var p = parseInt(pages[pi], 10) - 1;
            if (p < 0 || p >= doc.numPages) { continue; }
            lines.push("== page " + (p + 1) + " words " + doc.getPageNumWords(p));
            for (var i = 0; i < doc.getPageNumWords(p); i++) {
                var qq = doc.getPageNthWordQuads(p, i), qs = [];
                for (var k = 0; k < qq.length; k++) {
                    var b = akQuadBox([qq[k]]);
                    qs.push([Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)].join(","));
                }
                lines.push(i + "\t" + String(doc.getPageNthWord(p, i, false)) + "\t" + qq.length + "\t" + qs.join(" | "));
            }
            for (var a = 0; a < annots.length; a++) {
                var an = annots[a];
                if (an.page !== p || an.type === "Popup") { continue; }
                var r = akNormRect(an.rect);
                lines.push("annot\t" + an.type + "\t" + [Math.round(r[0]), Math.round(r[1]), Math.round(r[2]), Math.round(r[3])].join(",") +
                    "\t" + akStr(an.contents).replace(/[\r\n]+/g, " / "));
            }
        }
        akSaveAndOpen("akaji_words_" + akStamp() + ".txt", lines.join("\r\n"), false);
    }

    // ---------- 調査用：Acrobat が長く止まる原因を調べるテスト ----------
    function AkajiCheck_stallTest(doc) {
        if (!doc) { akAlert("PDF（朱書きPDF）を開いてから実行してください。"); return; }
        var res = [];
        function run(name, fn) {
            var t0 = new Date().getTime(), last = t0, maxGap = 0;
            function tick() {
                var now = new Date().getTime();
                if (now - last > maxGap) { maxGap = now - last; }
                last = now;
            }
            var info = fn(tick);
            tick();
            res.push(name + "：" + ((new Date().getTime() - t0) / 1000).toFixed(1) + "秒（いちばん長い停止 " + (maxGap / 1000).toFixed(1) + "秒）" + (info ? " " + info : ""));
            try { console.println("[止まる原因のテスト] " + res[res.length - 1]); } catch (e) {}
        }
        var keepObjs = [];
        // A：計算だけ（データを作らない）
        run("A. 計算だけ", function (tick) {
            var x = 0;
            for (var i = 0; i < 3000000; i++) { x = (x * 31 + i) % 1000003; if ((i & 1023) === 0) { tick(); } }
            return "";
        });
        // B：小さなデータをたくさん作る（30万個）
        run("B. データを30万個作る", function (tick) {
            for (var i = 0; i < 300000; i++) { keepObjs.push({ a: i, b: [i, i + 1] }); if ((i & 1023) === 0) { tick(); } }
            return "";
        });
        // C：進み具合のバーを出したまま計算
        run("C. 進み具合のバーを出して計算", function (tick) {
            var th = app.thermometer, x = 0;
            th.duration = 0; th.begin(); th.text = "テスト中…";
            try {
                for (var i = 0; i < 3000000; i++) { x = (x * 31 + i) % 1000003; if ((i & 1023) === 0) { tick(); } }
            } finally { th.end(); }
            return "";
        });
        function alloc(tick) {
            var tmp = [];
            for (var i = 0; i < 300000; i++) { tmp.push({ a: i, b: [i, i + 1] }); if ((i & 1023) === 0) { tick(); } }
            return "";
        }
        function readAll(tick, words, quads, step) {
            var nw = 0;
            for (var p = 0; p < doc.numPages; p++) {
                var n = doc.getPageNumWords(p);
                for (var i = 0; i < n; i += step) {
                    if (words) { doc.getPageNthWord(p, i, false); }
                    if (quads) { doc.getPageNthWordQuads(p, i); }
                    nw++; if ((nw & 63) === 0) { tick(); }
                }
            }
            return "回数 " + nw;
        }
        // D：単語の文字だけを読む → そのあとデータを作る
        run("D1. 文字だけ読む", function (tick) { return readAll(tick, true, false, 1); });
        run("D2. そのあとデータを作る", alloc);
        // E：位置だけを読む → そのあとデータを作る
        run("E1. 位置だけ読む", function (tick) { return readAll(tick, false, true, 1); });
        run("E2. そのあとデータを作る", alloc);
        // F：位置を10単語に1つだけ読む → そのあとデータを作る
        run("F1. 位置を10単語に1つだけ読む", function (tick) { return readAll(tick, false, true, 10); });
        run("F2. そのあとデータを作る", alloc);
        // G〜I：文字と位置を全部読み、こまめに片付けさせる（片付けのさせ方を変えて比べる）
        function readNudge(tick, size, every) {
            var nw = 0;
            for (var p = 0; p < doc.numPages; p++) {
                var n = doc.getPageNumWords(p);
                for (var i = 0; i < n; i++) {
                    doc.getPageNthWord(p, i, false); doc.getPageNthWordQuads(p, i); nw++;
                    if ((nw & 63) === 0) { tick(); }
                    if (every && nw % every === 0) { akGcNudge(size); }
                }
                if (!every) { akGcNudge(size); }
            }
            return "回数 " + nw;
        }
        run("G1. 全部読む（ページごと・15万）", function (tick) { return readNudge(tick, 150000, 0); });
        run("G2. そのあとデータを作る", alloc);
        run("H1. 全部読む（ページごと・50万）", function (tick) { return readNudge(tick, 500000, 0); });
        run("H2. そのあとデータを作る", alloc);
        run("I1. 全部読む（300単語ごと・15万）", function (tick) { return readNudge(tick, 150000, 300); });
        run("I2. そのあとデータを作る", alloc);
        keepObjs = null;
        app.alert({ cTitle: "赤字チェック（止まる原因のテスト）", nIcon: 3, cMsg: "版 " + AK_VER + "\n\n" + res.join("\n") + "\n\nこの画面のスクリーンショットを送ってください。" });
    }

    // ---------- メニューとボタン ----------
    var akMenuError = "";
    try {
        app.addSubMenu({ cName: "AkajiCheckMenu", cUser: "赤字チェック", cParent: "Edit" });
        app.addMenuItem({ cName: "AkajiCheckReflect", cUser: "赤字の反映チェック（赤字PDFを開いて実行）", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_reflect(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addMenuItem({ cName: "AkajiCheckReflectDiag", cUser: "赤字の反映チェック（診断モード：時間を表示）", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_reflectDiag(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addMenuItem({ cName: "AkajiCheckStall", cUser: "調査用：止まる原因のテスト", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_stallTest(event.target);", cEnable: "event.rc = (event.target != null);" });
        app.addMenuItem({ cName: "AkajiCheckDump", cUser: "調査用：単語と注釈を書き出す", cParent: "AkajiCheckMenu",
            cExec: "AkajiCheck_dumpWords(event.target);", cEnable: "event.rc = (event.target != null);" });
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
