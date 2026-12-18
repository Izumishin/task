    // ================================================================
    //  差分計算の共通部品（src/diff_core.js）
    //  InDesign用・Acrobat用の両方に埋め込まれます。
    // ================================================================

    var MAX_D = 1500;   // 差分計算の上限（超えたら大まかな表示に切り替える）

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

    // 変更のかたまりを作る
    //   dels：消えた要素の位置（前）、ins：増えた要素の位置（後）
    //   aPos：かたまりが始まる位置（前）、bPos：かたまりが始まる位置（後）
    function hunks(a, b) {
        var ops = diffOps(a, b);
        var res = [];
        var cur = null;
        var x = 0, y = 0;
        for (var i = 0; i < ops.length; i++) {
            var o = ops[i];
            if (o[0] === "=") {
                if (cur) { res.push(cur); cur = null; }
                x = o[1] + 1; y = o[2] + 1;
            } else {
                if (!cur) { cur = { dels: [], ins: [], aPos: x, bPos: y }; }
                if (o[0] === "-") { cur.dels.push(o[1]); x = o[1] + 1; }
                else { cur.ins.push(o[1]); y = o[1] + 1; }
            }
        }
        if (cur) { res.push(cur); }
        return res;
    }

    // 数字のかたまり・英単語は1単位、それ以外は1文字ずつに分ける
    function tokens(s) {
        return String(s).match(/[0-9\uFF10-\uFF19.,]+|[A-Za-z\uFF21-\uFF3A\uFF41-\uFF5A]+|[\s\S]/g) || [];
    }


    // 文字列を単位に分け、それぞれの開始位置も返す
    function tokensWithPos(s) {
        var re = /[0-9\uFF10-\uFF19.,]+|[A-Za-z\uFF21-\uFF3A\uFF41-\uFF5A]+|[\s\S]/g;
        var t = [], pos = [], m;
        s = String(s);
        while ((m = re.exec(s)) !== null) { t.push(m[0]); pos.push(m.index); }
        return { t: t, pos: pos };
    }
