    // ================================================================
    //  赤字照合の共通部品（src/akaji_core.js）
    //  InDesign用・Acrobat用の両方に埋め込まれます。
    //
    //  赤字1件 = { no, page, kind, O, N, L, R, memo, author }
    //    kind : replace（置換）/ insert（挿入）/ delete（削除）
    //           comment（ハイライト等のコメント）/ other（メモ・手書き・図形）
    //    O    : 赤字で消す文字（取り消し線の下の文字）
    //    N    : 赤字で入れる文字
    //    L, R : 赤字の位置の前後の文字（照合の手がかり）
    // ================================================================

    var AK_CTX = 6;
    var AK_KIND = { replace: "置換", insert: "挿入", "delete": "削除", comment: "印＋指示", other: "指示・メモ" };

    // 照合用に文字をそろえる（全角英数→半角、空白・改行・制御文字を除く）
    // ※1文字 → 0か1文字 の変換だけにしてある（位置がずれないように）
    function akNorm(s) {
        return String(s)
            .replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
            .replace(/[\s\u3000\u00A0\u200B\u2028\u2029\uFEFF\u0000-\u001F]/g, "");
    }

    // 文字そのものではなく「指示」が書かれているもの（目視で確認する）
    var AK_WORDS = ["トル", "とる", "ママ", "改行", "改段", "追い込", "追込", "アキ", "空き", "ツメ", "詰め",
        "半角", "全角", "斜体", "イタリック", "太字", "ボールド", "ゴシック", "明朝", "ルビ", "上付", "下付",
        "右寄", "左寄", "中央", "センター", "字下げ", "字上げ", "入れ替え", "入替", "書体", "級数", "ポイント",
        "行間", "字間", "揃え", "そろえ", "イキ", "生かす", "生き", "トルツメ", "トルアキ"];

    function akHasWord(s) {
        for (var i = 0; i < AK_WORDS.length; i++) {
            if (String(s).indexOf(AK_WORDS[i]) >= 0) { return true; }
        }
        return false;
    }

    var AK_DELETE_WORDS = ["トル", "とる", "削除", "トルツメ", "トルアキ", "トル詰め", "トル空き"];

    function akIsDeleteWord(s) {
        var n = akNorm(s);
        for (var i = 0; i < AK_DELETE_WORDS.length; i++) {
            if (n === AK_DELETE_WORDS[i]) { return true; }
        }
        return false;
    }

    // 修正後の版で、赤字の場所を探す（前後の文字の間）
    //   戻り値：{ s, e }（T の中で、L の直後〜R の直前。s===e なら間に文字なし）／ null は見つからない
    function akLocate(ins, T) {
        var O = akNorm(ins.O || ""), N = akNorm(ins.N || ""), L = akNorm(ins.L || ""), R = akNorm(ins.R || "");
        var room = Math.max(O.length, N.length) + 40;
        function between(l, r) {
            if (l === "" || r === "") { return null; }
            var from = 0, guard = 0;
            while (guard++ < 200) {
                var i = T.indexOf(l, from);
                if (i < 0) { return null; }
                var j = T.indexOf(r, i + l.length);
                if (j >= 0 && j - (i + l.length) <= room) { return { s: i + l.length, e: j }; }
                from = i + 1;
            }
            return null;
        }
        var r1 = between(L, R);
        if (r1) { return r1; }
        return between(L.substr(Math.max(0, L.length - 3)), R.substr(0, 3));
    }

    //   戻り値：文字列（"" は消えた）／ null は場所が見つからない
    function akAfterText(ins, T) {
        var loc = akLocate(ins, T);
        return loc ? T.substring(loc.s, loc.e) : null;
    }

    function akIsQuestion(s) { return /[?\uFF1F]/.test(String(s)); }

    // 著者への質問・確認（判定しない）
    function akIsQuery(s) {
        s = String(s);
        return akIsQuestion(s) || /ようです|でしょうか|ませんか|ください|確認|ご検討|要検討/.test(s);
    }

    // 記号の呼び名 → 文字（akNorm 済みの文字で書く）
    var AK_SYMS = [
        ["カンマ", ","], ["コンマ", ","], ["読点", "、"], ["句点", "。"], ["ピリオド", "."], ["中黒", "・"], ["中点", "・"],
        ["ナカグロ", "・"], ["セミコロン", ";"], ["コロン", ":"], ["ハイフン", "-\u2010"], ["ダーシ", "\u2014\u2015"],
        ["ダッシュ", "\u2014\u2015"], ["波ダッシュ", "\u301C~"], ["スラッシュ", "/"]
    ];
    function akSymOf(name) {
        for (var i = 0; i < AK_SYMS.length; i++) { if (AK_SYMS[i][0] === name) { return AK_SYMS[i][1]; } }
        return null;
    }
    function akCountIn(t, set) {
        var n = 0;
        for (var i = 0; i < t.length; i++) { if (set.indexOf(t.charAt(i)) >= 0) { n++; } }
        return n;
    }

    // 説明の文（「p.13と同じように」など）で、入れる文字ではないもの
    function akIsExplain(s) {
        return /ように|同じ|合わせ|統一|参照|揃え|そろえ|p\.|ページ|とする|にする|して|なので|ので|なって|ため|入れる|変更|修正/.test(String(s));
    }

    // 指示文のうち「入れる文字（直した後の文字）」とみなせるもの。短い方が長い方に含まれるときは長い方だけ
    function akTokensOf(labels) {
        var c = [], i, j;
        for (i = 0; i < labels.length; i++) {
            var raw = String(labels[i]), t = akNorm(raw);
            if (t === "" || t.length > 12 || akIsQuery(raw) || akHasWord(raw) || akIsExplain(raw) || akIsDeleteWord(raw)) { continue; }
            if (/トル|削除/.test(raw)) { continue; }
            c.push(t);
        }
        var out = [];
        for (i = 0; i < c.length; i++) {
            var inner = false;
            for (j = 0; j < c.length; j++) { if (j !== i && c[j].length > c[i].length && c[j].indexOf(c[i]) >= 0) { inner = true; } }
            if (!inner && out.indexOf(c[i]) < 0) { out.push(c[i]); }
        }
        return out;
    }

    // メモから指示文を取り出す（赤字リストから読んだときなど labels がないとき）
    function akLabelsOf(ins) {
        if (ins.labels && ins.labels.length) { return ins.labels; }
        var r = [], re = /指示「([\s\S]*?)」(?=\s|$|　|\/)/g, m;
        while ((m = re.exec(String(ins.memo || ""))) !== null) { r.push(m[1]); }
        return r;
    }

    // 指示文（メモ）から、何を確かめればよいかを読み取る
    function akRuleOf(memo, labels) {
        var m = String(memo || "").replace(/（手書き[^）]*）/g, "");
        var q = akIsQuery(m);
        if (labels && labels.length) {
            q = true;
            for (var li = 0; li < labels.length; li++) { if (!akIsQuery(labels[li])) { q = false; } }
        }
        var r = { query: q, tokens: akTokensOf(labels || []), del: false, kata: false, maru: false, sup: false, sub: false,
                  swap: null, tsume: false, ake: false, kaigyo: false, oikomi: false, any: false };
        if (/トル|削除|とる/.test(m) && !/トルツメ.*\?/.test(m)) { r.del = true; }
        // 「。トル」「「　」はトル」：消す文字が書いてある
        var dm = m.match(/([^\s「」]{1,3}|「[^」]{0,3}」)は?トル/);
        if (dm) {
            var dt = akNorm(dm[1].replace(/^「(.*)」$/, function (x, y) { return /^[\s\u3000]*$/.test(y) ? "「」" : y; }));
            if (dt && !/[ぁ-んァ-ン一-龠]/.test(dt)) { r.delChars = dt; }
        }
        if (/片パーレン|片かっこ|片括弧/.test(m)) { r.kata = true; }
        else if (/パーレン|丸かっこ|丸括弧/.test(m)) { r.maru = true; }
        if (/上付/.test(m)) { r.sup = true; }
        if (/下付/.test(m)) { r.sub = true; }
        var names = [];
        for (var i = 0; i < AK_SYMS.length; i++) { names.push(AK_SYMS[i][0]); }
        names.sort(function (x, y) { return y.length - x.length; });
        var re = new RegExp("(" + names.join("|") + ")を(" + names.join("|") + ")に");
        var mm = m.match(re);
        if (mm) { r.swap = { from: akSymOf(mm[1]), to: akSymOf(mm[2]), fromName: mm[1], toName: mm[2] }; }
        else {
            // 「”となっているので“にする」「AをBにする」など、文字そのものの置き換え
            var lm = m.match(/([^\s「」、。]{1,3})(?:となっているので|となっているため|になっているので|を)[、，,]?([^\s「」、。]{1,3})に(?:する|変更|直す|統一|修正)/);
            if (lm && !/アキ|ツメ|トル/.test(lm[0])) {
                var f0 = akNorm(lm[1]), t0 = akNorm(lm[2]);
                if (f0 && t0 && f0 !== t0) { r.swap = { from: f0, to: t0, fromName: "「" + lm[1] + "」", toName: "「" + lm[2] + "」", lit: true }; }
            }
        }
        // 置き換え前の文字は「入れる文字」ではない
        if (r.swap) {
            var keep = [];
            for (var ti = 0; ti < r.tokens.length; ti++) { if (r.tokens[ti] !== r.swap.from) { keep.push(r.tokens[ti]); } }
            r.tokens = keep;
        }
        if (/ツメ|詰め|つめ|ベタ/.test(m) && !r.del) { r.tsume = true; }
        if (/アキを?入れ|アケ|空け|あけ/.test(m)) { r.ake = true; }
        if (/改行/.test(m) && !/改行しない|改行トル/.test(m)) { r.kaigyo = true; }
        if (/追い込|追込|改行トル/.test(m)) { r.oikomi = true; }
        r.any = r.del || r.kata || r.maru || r.sup || r.sub || !!r.swap || r.tsume || r.ake || r.kaigyo || r.oikomi || r.tokens.length > 0;
        return r;
    }

    // 判定：{ st: "ok" | "ng" | "chk" | "skip", note, after, loc }
    //   T  ：新しい版の文字（akNorm 済み）
    //   geo：位置で確かめる関数（Acrobat のみ）。geo(名前, ins, loc) → true / false / null（分からない）
    //        名前：sup, sub, tsume, ake, gap（すき間が変わったか）, kaigyo, oikomi
    //   hint：場所の候補（Acrobat では文書全体の比較から求めた場所）
    function akJudge(ins, T, geo, hint) {
        var loc = hint || ((ins.L || ins.R) ? akLocate(ins, T) : null);
        var res = akJudgeMain(ins, T, loc, geo || null);
        res.after = loc ? T.substring(loc.s, loc.e) : null;
        res.loc = loc;
        return res;
    }

    function akCountStr(t, w) {
        if (!w) { return 0; }
        var n = 0, i = t.indexOf(w);
        while (i >= 0) { n++; i = t.indexOf(w, i + w.length); }
        return n;
    }

    function akJudgeMain(ins, T, loc, geo) {
        var k = ins.kind;
        var O = akNorm(ins.O || ""), N = akNorm(ins.N || ""), L = akNorm(ins.L || ""), R = akNorm(ins.R || "");
        var L3 = L.substr(Math.max(0, L.length - 3)), R3 = R.substr(0, 3);
        function found(p) { return p !== "" && T.indexOf(p) >= 0; }

        // 印（ハイライト・囲みなど）＋指示文、指示文だけ：指示の中身を読んで判定
        if (k === "comment" || k === "other") {
            var rule = akRuleOf(ins.memo, akLabelsOf(ins));
            if (rule.query) { return { st: "skip", note: "著者への質問・確認（判定しない）" }; }
            if (!ins.L && !ins.R && !loc) {
                if (!ins.memo || ins.memo === "（手書き）") { return { st: "skip", note: "手書きだけ（判定しない）" }; }
                return { st: "chk", note: "指示の場所が分からない：目で確認" };
            }
            if (!loc) { return { st: "chk", note: "場所が見つからない（まわりの文字も変わった）：目で確認" }; }
            var after = T.substring(loc.s, loc.e);
            // 前後3文字ずつ広げた範囲（印の位置が少しずれていても数えられるように）
            var pw = L.substr(Math.max(0, L.length - 3)) + O + R.substr(0, 3);
            var aw = T.substring(Math.max(0, loc.s - 3), loc.e + 3);
            var fails = [], oks = [], unknown = [];
            function put(v, okText, ngText) {
                if (v === true) { oks.push(okText); } else if (v === false) { fails.push(ngText); } else { unknown.push(okText); }
            }
            function g(name) { return geo ? geo(name, ins, loc) : null; }
            if (rule.delChars) {
                var hb = akCountIn(pw, rule.delChars), ha = akCountIn(aw, rule.delChars);
                if (hb === 0) {
                    // 線の先が隣の行にずれていても見つかるよう、前後8文字まで広げる
                    hb = akCountIn(L.substr(Math.max(0, L.length - 8)) + O + R.substr(0, 8), rule.delChars);
                    ha = akCountIn(T.substring(Math.max(0, loc.s - 8), loc.e + 8), rule.delChars);
                }
                put(hb === 0 ? null : ha < hb, "トル", "「" + rule.delChars + "」が残っている");
            } else if (rule.del) { put(O === "" ? null : after.indexOf(O) < 0, "トル", "トルになっていない"); }
            if (rule.kata || rule.maru) {
                var d = O.replace(/[^0-9]/g, "");
                var want = rule.kata ? new RegExp("^" + d + "\\)$") : new RegExp("^\\(" + d + "\\)$");
                put(d === "" ? null : want.test(after), rule.kata ? "片パーレン" : "パーレン",
                    (rule.kata ? "片パーレン" : "パーレン") + "になっていない（今：" + after + "）");
            }
            if (rule.sup) { put(g("sup"), "上付き", "上付きになっていない"); }
            if (rule.sub) { put(g("sub"), "下付き", "下付きになっていない"); }
            if (rule.swap) {
                var cnt = rule.swap.lit ? akCountStr : akCountIn;
                var had = cnt(pw, rule.swap.from), left = cnt(aw, rule.swap.from);
                if (had === 0) { put(left > 0 ? false : null, rule.swap.toName + "に", rule.swap.fromName + "が残っている"); }
                else { put(left < had && cnt(aw, rule.swap.to) > cnt(pw, rule.swap.to), rule.swap.toName + "に", rule.swap.fromName + "が残っている"); }
            }
            for (var ti = 0; ti < rule.tokens.length; ti++) {
                var tk = rule.tokens[ti];
                put(akCountStr(aw, tk) > akCountStr(pw, tk) || (O !== "" && after === tk), "「" + tk + "」", "「" + tk + "」になっていない（今：" + (after.length < 4 ? aw : after.length > 20 ? after.substr(0, 20) + "…" : after) + "）");
            }
            if (rule.tsume) { put(g("tsume"), "ツメ", "アキが詰まっていない"); }
            if (rule.ake) { put(g("ake"), "アキ", "アキが入っていない"); }
            if (rule.kaigyo) { put(g("kaigyo"), "改行", "改行されていない"); }
            if (rule.oikomi) { put(g("oikomi"), "追い込み", "追い込まれていない"); }

            if (fails.length) { return { st: "ng", note: "未反映：" + fails.join("・") }; }
            if (oks.length && !unknown.length) { return { st: "ok", note: oks.join("・") }; }
            if (oks.length) { return { st: "chk", note: oks.join("・") + "はOK。" + unknown.join("・") + "は目で確認" }; }
            // 指示の中身が読めないときは、その場所が変わったかどうかで判定
            var changed;
            if (O !== "") { changed = after !== O; }
            else { changed = after !== "" ? true : g("gap"); }
            if (changed === true) { return { st: "ok", note: "変化あり" }; }
            if (changed === false) { return { st: "ng", note: "未反映：変化なし" }; }
            return { st: "chk", note: "目で確認" };
        }
        if ((k === "replace" || k === "insert") && N === "") { return { st: "chk", note: "入れる文字が空" }; }
        if ((k === "replace" || k === "insert") && akHasWord(ins.N)) { return { st: "chk", note: "指示語のため目視で確認" }; }
        if ((k === "replace" || k === "delete") && O === "") { return { st: "chk", note: "消す文字が読み取れない" }; }
        if (L === "" && R === "") { return { st: "chk", note: "前後の文字が読み取れない" }; }

        function test(l, r, note) {
            var good, bad;
            if (k === "replace") { good = l + N + r; bad = l + O + r; }
            else if (k === "insert") { good = l + N + r; bad = l + r; }
            else { good = l + r; bad = l + O + r; }
            if (found(good)) { return { st: "ok", note: note }; }
            if (found(bad)) { return { st: "ng", note: "未反映" + (note ? "（" + note + "）" : "") }; }
            return null;
        }
        var r1 = test(L, R, "");
        if (r1) { return r1; }
        var r2 = test(L3, R3, "前後3文字で判定");
        if (r2) { return r2; }
        if (loc) {
            var af = T.substring(loc.s, loc.e);
            if (k === "delete" && af.indexOf(O) < 0) { return { st: "ok", note: "まわりも変更あり" }; }
            if (k !== "delete" && af.indexOf(N) >= 0) { return { st: "ok", note: "まわりも変更あり" }; }
        }
        return { st: "chk", note: "まわりの文字も変わっているため目で確認" };
    }

    // 変更箇所（前の文字・後の文字）が、この赤字で説明できるか
    function akExplains(ins, bRawN, aRawN) {
        var O = akNorm(ins.O || ""), N = akNorm(ins.N || ""), L = akNorm(ins.L || ""), R = akNorm(ins.R || "");
        var L3 = L.substr(Math.max(0, L.length - 3)), R3 = R.substr(0, 3);
        function has(t, p, minLen) { return p.length >= minLen && t.indexOf(p) >= 0; }
        if (N !== "") {
            if (has(aRawN, L3 + N, 2) || has(aRawN, N + R3, 2) || has(aRawN, N, 4)) { return true; }
        }
        if (O !== "") {
            if (has(bRawN, L3 + O, 2) || has(bRawN, O + R3, 2) || has(bRawN, O, 4)) { return true; }
        }
        if (ins.kind === "delete" || ins.kind === "insert") {
            if (has(bRawN, L3 + R3, 4) && aRawN.indexOf(L3 + R3) < 0) { return true; }
        }
        return false;
    }

    // ---------- 赤字リストファイル ----------
    function akEnc(s) { try { return encodeURIComponent(s); } catch (e) { return ""; } }
    function akDec(s) { try { return decodeURIComponent(s); } catch (e) { return ""; } }

    function akSerialize(list, docName, dateText) {
        var lines = ["AKAJI\tv1\t" + akEnc(docName) + "\t" + akEnc(dateText)];
        for (var i = 0; i < list.length; i++) {
            var a = list[i];
            lines.push(["I", a.no, a.page, a.kind, akEnc(a.O || ""), akEnc(a.N || ""), akEnc(a.L || ""),
                akEnc(a.R || ""), akEnc(a.memo || ""), akEnc(a.author || "")].join("\t"));
        }
        return lines.join("\n");
    }

    function akParse(text) {
        var res = { ok: false, docName: "", date: "", list: [] };
        var lines = String(text).split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var c = lines[i].split("\t");
            if (c[0] === "AKAJI") { res.ok = true; res.docName = akDec(c[2] || ""); res.date = akDec(c[3] || ""); }
            else if (c[0] === "I") {
                res.list.push({ no: Number(c[1]), page: Number(c[2]), kind: c[3], O: akDec(c[4] || ""),
                    N: akDec(c[5] || ""), L: akDec(c[6] || ""), R: akDec(c[7] || ""),
                    memo: akDec(c[8] || ""), author: akDec(c[9] || "") });
            }
        }
        return res;
    }
