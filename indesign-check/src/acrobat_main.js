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
        var thermo = app.thermometer;
        thermo.duration = n;
        thermo.begin();
        try {
            for (var p = 0; p < n; p++) {
                thermo.value = p;
                thermo.text = doc.documentFileName + "：" + (p + 1) + " / " + n + " ページを読み込み中";
                var nw = doc.getPageNumWords(p);
                var trim = akTrimBox(doc, p);
                for (var i = 0; i < nw; i++) {
                    var raw = String(doc.getPageNthWord(p, i, false));
                    if (raw === "") { continue; }
                    var w = { p: p, raw: raw };
                    if (withBoxes || trim) {
                        var qb = akQuadBox(doc.getPageNthWordQuads(p, i));
                        // 仕上がりの外（スラグの日時など）は本文として見ない。
                        // ただし余白に書き込まれた指示文を探すため、位置つきのときは残しておく
                        if (akOutside(qb, trim)) {
                            if (!withBoxes) { continue; }
                            w.out = true;
                        }
                        if (withBoxes) { w.b = qb; }
                    }
                    words.push(w);
                }
            }
        } finally {
            thermo.end();
        }
        return words;
    }

    // 単語から1文字ずつの配列を作る（akNorm 済み）。skip[単語番号] の単語は除く（ページに書き込まれた指示文）
    //   { c, p（0始まりのページ）, x0, y0, x1, y1, h（横組みなら true）}
    function akBuildChars(words, skip) {
        var chars = [];
        for (var wi = 0; wi < words.length; wi++) {
            if ((skip && skip[wi]) || words[wi].out) { continue; }
            var w = words[wi], raw = w.raw, len = raw.length, b = w.b;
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
                var ch = { c: c, p: w.p };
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
        return chars;
    }

    function akDocChars(doc, withBoxes) { return akBuildChars(akReadWords(doc, withBoxes), null); }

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
        for (var i = 0; i < chars.length; i++) {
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
        for (var i = 0; i < chars.length; i++) {
            var c = chars[i];
            if (c.p !== page) { continue; }
            var d = akPtRectDist(pt, [c.x0, c.y0, c.x1, c.y1]);
            if (d < bestD) { bestD = d; best = i; }
        }
        return best;
    }

    function akReadProof(doc) {
        var words = akReadWords(doc, true);
        doc.syncAnnotScan();
        var all = doc.getAnnots() || [];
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
        // 手書きが印に重なっていれば同じグループ
        for (i = 0; i < n; i++) {
            if (A[i].type !== "Ink") { continue; }
            for (j = 0; j < n; j++) {
                if (AK_MARKS[A[j].type] && A[j].page === A[i].page && akRectDist(rects[i], rects[j]) <= AK_TOUCH) { union(i, j); }
            }
        }

        // ---- 線の先にある指示文（ページに書き込まれた文字）を探す
        var pageExt = {};
        for (i = 0; i < words.length; i++) {
            var w0 = words[i], pe = pageExt[w0.p];
            if (!pe) { pe = pageExt[w0.p] = { x0: 1e9, x1: -1e9 }; }
            if (w0.b.x0 < pe.x0) { pe.x0 = w0.b.x0; }
            if (w0.b.x1 > pe.x1) { pe.x1 = w0.b.x1; }
        }
        function nearestWord(page, pt) {
            var best = -1, bestD = AK_LABEL;
            for (var wi = 0; wi < words.length; wi++) {
                var w = words[wi];
                if (w.p !== page) { continue; }
                var d = akPtRectDist(pt, akBoxRect(w.b));
                if (d < bestD) { bestD = d; best = wi; }
            }
            return best;
        }
        function insideMark(wi) {
            var w = words[wi];
            for (var m = 0; m < n; m++) {
                if (AK_MARKS[A[m].type] && A[m].page === w.p && akRectDist(akBoxRect(w.b), rects[m]) <= 1) { return true; }
            }
            return false;
        }
        function sideDist(wi) {
            var w = words[wi], pe = pageExt[w.p];
            return Math.min(w.b.x0 - pe.x0, pe.x1 - w.b.x1);
        }
        // 本文の段落から離れて、ぽつんと置かれた行か（書き込まれた指示文らしさ）
        function isolated(wi) {
            var w = words[wi], h = w.b.y1 - w.b.y0;
            for (var x = 0; x < words.length; x++) {
                var v = words[x];
                if (x === wi || v.p !== w.p) { continue; }
                var xov = Math.min(v.b.x1, w.b.x1) - Math.max(v.b.x0, w.b.x0);
                if (xov < 0.5 * Math.min(v.b.x1 - v.b.x0, w.b.x1 - w.b.x0)) { continue; }
                var gap = Math.max(v.b.y0 - w.b.y1, w.b.y0 - v.b.y1);
                if (gap >= 0 && gap < 0.8 * h) { return false; }
            }
            return true;
        }
        var skip = {}, labelOf = {}, pointersOf = {};
        function takeRow(wi) {
            var w = words[wi], h = w.b.y1 - w.b.y0, row = [wi], changed = true;
            var minX = w.b.x0, maxX = w.b.x1;
            while (changed) {
                changed = false;
                for (var x = 0; x < words.length; x++) {
                    var v = words[x];
                    if (v.p !== w.p || skip[x] || row.indexOf(x) >= 0) { continue; }
                    var ov = Math.min(v.b.y1, w.b.y1) - Math.max(v.b.y0, w.b.y0);
                    if (ov < 0.5 * Math.min(h, v.b.y1 - v.b.y0)) { continue; }
                    if (v.b.x0 <= maxX + 1.2 * h && v.b.x1 >= minX - 1.2 * h) {
                        row.push(x); changed = true;
                        if (v.b.x0 < minX) { minX = v.b.x0; }
                        if (v.b.x1 > maxX) { maxX = v.b.x1; }
                    }
                }
            }
            row.sort(function (p, q) { return words[p].b.x0 - words[q].b.x0; });
            var t = "";
            for (var r = 0; r < row.length; r++) { skip[row[r]] = true; t += words[row[r]].raw; }
            return t;
        }
        var order = [];
        for (i = 0; i < n; i++) { if (ends[i] && free[i].length === 1) { order.push(i); } }
        for (i = 0; i < n; i++) { if (ends[i] && free[i].length === 2) { order.push(i); } }
        for (var oi = 0; oi < order.length; oi++) {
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
                isLab[k] = cw >= 0 && (cand.length === 1 || skip[cw] || isolated(cw));
            }
            if (cand.length === 2 && !isLab[0] && !isLab[1] && cand[0].w >= 0 && cand[1].w >= 0) {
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
                        var before = {};
                        for (var s0 in skip) { before[s0] = true; }
                        var txt = takeRow(cand[k].w);
                        labelOf[root].push(txt);
                        if (!labelOf[root].wordSet) { labelOf[root].wordSet = {}; }
                        for (var s1 in skip) { if (!before[s1]) { labelOf[root].wordSet[s1] = true; } }
                    }
                } else {
                    if (!pointersOf[root]) { pointersOf[root] = []; }
                    pointersOf[root].push({ page: A[i].page, pt: cand[k].pt });
                }
            }
        }

        // ---- 本文の文字（指示文を除く）
        var chars = akBuildChars(words, skip);
        var list = [];
        function ctxL(pos) { return akJoin(chars, pos - AK_CTX, pos - 1); }
        function ctxR(pos) { return akJoin(chars, pos, pos + AK_CTX - 1); }
        function groupMemo(idx) {
            var root = find(idx), parts = [], m;
            var labs = labelOf[root] || [];
            for (m = 0; m < labs.length; m++) { parts.push("指示「" + labs[m] + "」"); }
            for (m = 0; m < n; m++) {
                if (find(m) !== root) { continue; }
                if (A[m].type === "FreeText" && akStr(A[m].contents)) { parts.push("指示「" + akStr(A[m].contents) + "」"); }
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
                    if (akStr(A[j].contents)) { memo.push((A[j].type === "FreeText" ? "指示「" : "メモ「") + akStr(A[j].contents) + "」"); }
                    if (replies[A[j].name]) { memo.push(replies[A[j].name]); }
                }
            }
            var labs2 = labelOf[root2] || [];
            for (j = 0; j < labs2.length; j++) { memo.unshift("指示「" + labs2[j] + "」"); hasAny = true; }
            if (hasInk) { memo.push("（手書き）"); }
            seen[root2] = true;
            if (!hasAny) { continue; }   // 線だけのものは出さない
            var oth = { kind: "other", page: page + 1, O: "", N: "", L: "", R: "", memo: memo.join(" "),
                        author: akStr(A[i].author), s: -1, e: -1 };
            var ptrs = pointersOf[root2] || [];
            for (j = 0; j < ptrs.length && oth.s < 0; j++) {
                var ci = akNearestChar(chars, ptrs[j].page, ptrs[j].pt, 15);
                if (ci >= 0) { oth.s = ci; oth.e = ci; oth.L = ctxL(ci); oth.R = ctxR(ci); oth.page = ptrs[j].page + 1; }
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
        return { chars: chars, list: list, words: words };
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
            var rd = akReadProof(doc);
            var chars = rd.chars, list = rd.list;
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
                '・<b>指示にない変更</b>：どの赤字の位置にも当たらない変更です。誤操作や、ノンブル・柱の変化の可能性があります。<br>' +
                '　※赤字PDFに直接書き込まれた指示文のうち、引き出し線でつながっていないものも「消えた文字」としてここに出ます。<br>' +
                '・<b>修正後</b>：修正後のPDFで、赤字の場所が今どうなっているかです。上付きなどの書式は文字では分からないので、目で確認してください。</div>' +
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
            var rd = akReadProof(doc);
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
