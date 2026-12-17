// InDesign の JavaScript (ExtendScript) は、括弧のない入れ子の条件演算子 (a ? b : c ? d : e) を
// ふつうの JavaScript と違う順番で解釈する (中見出しがすべて大見出しになっていた)。
// そのような書き方がないかを、文字列・正規表現・コメントを除いて調べる。戻り値: 見つかった行番号の配列
module.exports = function findNestedTernary(src) {
  const hits = [];
  let i = 0, line = 1, depth = 0, prevSig = '';
  const state = {};               // 括弧の深さごと: 0 = なし, 1 = 「?」のあと, 2 = 「:」のあと
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; } i += 2; continue; }
    if (c === '"' || c === "'") { const q = c; i++; while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; } i++; prevSig = 'x'; continue; }
    if (c === '/' && /[=(,:!&|?{};\[]|^$|return$/.test(prevSig)) {
      // 正規表現の文字
      i++; let inCls = false;
      while (i < n && (inCls || src[i] !== '/')) { if (src[i] === '\\') i++; else if (src[i] === '[') inCls = true; else if (src[i] === ']') inCls = false; i++; }
      i++; while (/[a-z]/.test(src[i])) i++;
      prevSig = 'x'; continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '(' || c === '[' || c === '{') { depth++; state[depth] = 0; }
    else if (c === ')' || c === ']' || c === '}') { state[depth] = 0; depth--; }
    else if (c === ';' || c === ',') state[depth] = 0;
    else if (c === '?') { if (state[depth] === 1 || state[depth] === 2) hits.push(line); state[depth] = 1; }
    else if (c === ':' && state[depth] === 1) state[depth] = 2;
    if (/[A-Za-z_$]/.test(c)) { let w = ''; while (i < n && /[A-Za-z0-9_$]/.test(src[i])) w += src[i++]; prevSig = w === 'return' ? 'return' : 'x'; continue; }
    prevSig = c; i++;
  }
  return hits;
};
