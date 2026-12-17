#!/usr/bin/env node
// kiyo_nagashikomi.jsx の CORE 部分(InDesign 非依存)のテスト。
// 実行: node indesign-automation/test/kiyo_tests.js
// 実際の原稿でも確かめたいとき: KIYO_DOCX=原稿.docx node indesign-automation/test/kiyo_tests.js

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const src = fs.readFileSync(path.join(__dirname, '..', 'kiyo_nagashikomi.jsx'), 'utf8');
const core = src.split('// ===== CORE BEGIN =====')[1].split('// ===== CORE END =====')[0];
eval(core);

let failures = 0;
function check(name, cond, detail) {
  if (cond) console.log('  ok  ' + name);
  else { failures++; console.log('  FAIL ' + name + (detail !== undefined ? ' — ' + detail : '')); }
}

// ---- テスト用の架空の Word 原稿を組み立てる (未発表原稿をリポジトリに入れないため) ----
function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content, store] of files) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const comp = store ? data : zlib.deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(store ? 0 : 8, 8); lh.writeUInt32LE(crc32(data), 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(store ? 0 : 8, 10); ch.writeUInt32LE(crc32(data), 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="r" xmlns:a="a" xmlns:mc="mc"';
const P = (t, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const EN = id => `<w:r><w:rPr><w:rStyle w:val="EndnoteReference"/></w:rPr><w:endnoteReference w:id="${id}"/></w:r>`;
const docXml = `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>
<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t>サンプル論文の題目</w:t></w:r>${EN(1)}<w:r><w:br/></w:r><w:r><w:t>―副題の例―</w:t></w:r></w:p>
${P('')}${P('山田　　太郎')}${P('サンプル大学　経済学部　教授')}${P('')}${P('要旨')}${P('')}
${P('要旨の本文です。制度と産業の関係を論じる。')}${P('')}${P('キーワード：制度、産業')}${P('')}
${P('１．はじめに', 'Heading1')}
${P('1.1　 小節の見出し', 'Heading2')}
<w:p><w:pPr><w:pStyle w:val="NoSpacing"/></w:pPr><w:r><w:t>本文の最初の段落です</w:t></w:r>${EN(2)}<w:r><w:t>。続きの文です。</w:t></w:r></w:p>
<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="840"/></w:tabs></w:pPr><w:r><w:t>　すでに字下げのある段落</w:t></w:r><w:r><w:tab/><w:t>タブあり</w:t></w:r></w:p>
${P('表1　サンプルの表')}
<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="3000"/></w:tblGrid>
<w:tr><w:tc><w:p><w:r><w:t>年</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>内容</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>2020年</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>一行目</w:t></w:r></w:p><w:p><w:r><w:t>二行目</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>${P('出典：筆者作成')}${P('')}
${P('図1　サンプルの図')}
<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><a:blip r:embed="rId9"/></w:drawing></mc:Choice><mc:Fallback><w:pict><w:t>重複</w:t></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>
${P('出典：筆者作成')}
${P('本文の続き。図の後の段落。')}
${P('おわりに', 'Custom1')}
${P('まとめの段落。')}
${P('参考文献', 'Heading1')}${P('（和文文献）')}${P('山田太郎（2020）『サンプルの本』')}${P('https://example.com/a')}${P('')}
${P('（英文文献）')}${P('Smith, J. (2019). Sample.')}
<w:sectPr/></w:body></w:document>`;
const endXml = `<?xml version="1.0"?><w:endnotes ${W}>
<w:endnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:endnote>
<w:endnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:endnote>
<w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t xml:space="preserve"> 題目に付けた注。</w:t></w:r></w:p></w:endnote>
<w:endnote w:id="2"><w:p><w:r><w:endnoteRef/></w:r><w:r><w:t xml:space="preserve"> 本文の注。</w:t></w:r></w:p><w:p><w:r><w:t>https://example.org/note</w:t></w:r></w:p></w:endnote>
</w:endnotes>`;
const stylesXml = `<?xml version="1.0"?><w:styles ${W}>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
<w:style w:type="paragraph" w:styleId="NoSpacing"><w:name w:val="No Spacing"/></w:style>
<w:style w:type="paragraph" w:styleId="Custom1"><w:name w:val="論文の見出し"/><w:basedOn w:val="Heading1"/></w:style>
</w:styles>`;
const relsXml = `<?xml version="1.0"?><Relationships xmlns="x"><Relationship Id="rId9" Type="image" Target="media/image1.png"/></Relationships>`;
const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001', 'hex');
const docxBuf = makeZip([
  ['word/document.xml', docXml], ['word/endnotes.xml', endXml], ['word/styles.xml', stylesXml],
  ['word/_rels/document.xml.rels', relsXml], ['word/media/image1.png', png, true]
]);
const docxBin = docxBuf.toString('latin1');

// ---- docx の読み取り ----
console.log('readDocxManuscript:');
const ms = readDocxManuscript(docxBin);
const paras = ms.blocks.filter(b => b.type === 'p');
check('表を1つ読み取る', ms.blocks.filter(b => b.type === 'table').length === 1);
const tbl = ms.blocks.find(b => b.type === 'table');
check('表のセル (セル内の改行も保つ)', JSON.stringify(tbl.rows) === JSON.stringify([['年', '内容'], ['2020年', '一行目\r二行目']]), JSON.stringify(tbl.rows));
check('表の列幅', JSON.stringify(tbl.widths) === '[1000,3000]', JSON.stringify(tbl.widths));
check('文末脚注 2件 (区切り線は除く)', Object.keys(ms.endnotes).length === 2, Object.keys(ms.endnotes));
check('題目の注は題目の直後', paras[0].refs.length === 1 && paras[0].refs[0].pos === 'サンプル論文の題目'.length, JSON.stringify(paras[0].refs));
check('見出しレベル (heading 1 / heading 2 / heading 1 を元にした独自スタイル)',
      paras.find(p => p.text === '１．はじめに').level === 1 && paras.find(p => p.text.indexOf('1.1') === 0).level === 2 &&
      paras.find(p => p.text === 'おわりに').level === 1);
check('タブ位置の設定は無視し、本文のタブは残す', paras.some(p => p.text === '　すでに字下げのある段落\tタブあり'));
check('図の画像の参照', paras.some(p => p.image === 'rId9') && ms.rels.rId9 === 'media/image1.png');
check('互換用の重複データ(Fallback)は読まない', !paras.some(p => p.text.indexOf('重複') >= 0));
check('画像を取り出せる (無圧縮)', zipEntryBinary(docxBin, ms.zipIndex, 'word/media/image1.png') === png.toString('latin1'));

// 展開済みのフォルダから読む場合 (パソコンの展開機能を使う経路) も同じ結果になるか
const files = {
  'word/document.xml': docXml, 'word/endnotes.xml': endXml, 'word/styles.xml': stylesXml,
  'word/_rels/document.xml.rels': relsXml
};
const progress = [];
const msFolder = readDocxParts(name => (files[name] !== undefined ? files[name] : null), r => progress.push(r));
check('展開済みフォルダから読んでも同じ結果', JSON.stringify(msFolder.blocks) === JSON.stringify(ms.blocks) &&
      JSON.stringify(msFolder.endnotes) === JSON.stringify(ms.endnotes));
const bigXml = docXml.replace('<w:sectPr/>', new Array(3000).fill(P('進み具合の表示用の段落です。')).join('') + '<w:sectPr/>');
const prog2 = [];
readDocxParts(name => (name === 'word/document.xml' ? bigXml : files[name] !== undefined ? files[name] : null), r => prog2.push(r));
check('解析の進み具合を知らせる', prog2.length > 0 && prog2.every((r, i) => r > 0 && r <= 1 && (i === 0 || r >= prog2[i - 1])), prog2.length);

// ---- 前回号の紙面から体裁を学習する ----
console.log('learnProfile:');
const THIN = ' ';
const oldTexts = [
  ['前回の論文の題目（1）', '【01_タイトル】20pt', [[6, 9, '【注】相互参照（1桁）']]],
  ['―前回の副題―', '【02_副題】10.5pt', [[0, 1, '【全角ダーシ】'], [6, 7, '【全角ダーシ】']]],
  ['鈴木　　花子', '【03_著者名】12pt'], ['サンプル大学　法学部　准教授', '【03_著者名】12pt'],
  ['要　　旨', '【04_要旨タイトル】'], ['　前回の要旨の本文。', '【04_要旨】8pt'], ['', '【00_本文】9pt'],
  ['キーワード：前回、要旨', '【04_要旨】8pt', [[0, 6, '【太ゴB101】']]], ['', '【00_本文】9pt'],
  ['1．はじめに', '【06_大見出し】10.5pt'],
  ['　前回の本文です（2）。', '【00_本文】9pt', [[8, 11, '【注】相互参照（1桁）']]],
  ['　前回の本文の2段落目です。', '【00_本文】9pt'], ['', '【00_本文】9pt'],
  ['2．現状', '【06_大見出し】10.5pt_下中見出し'], ['2.1　概観', '【07_中見出し】9pt'],
  ['　2.1 の本文です。', '【00_本文】9pt'],
  ['表1　前回の表', '図表タイトル'], ['\u0016', '図表', null, true], ['出典：前回の出典', '図表注', [[0, 3, '【太ゴB101】']]],
  ['　表の後の本文。', '【00_本文】9pt_上アキ'], ['　普通の本文。', '【00_本文】9pt'], ['', '【00_本文】9pt'],
  ['3．おわりに', '【06_大見出し】10.5pt'], ['　最後の段落。', '【00_本文】9pt'], ['', '【00_本文】9pt'],
  ['《注》', '【09_注タイトル】8pt'],
  ['（' + THIN + '1' + THIN + '）\t前回の注1。', '【10_注本文】8pt'],
  ['（' + THIN + '2' + THIN + '）\t前回の注2。', '【10_注本文】8pt'],
  ['\t\t注2の続きの行', '【10_注本文】8pt'],
  ['（10）\t前回の注10。', '【10_注本文】8pt'], ['', '【00_本文】9pt'],
  ['参考文献', '【09_注タイトル】8pt'], ['（和文）', '【10_注本文】8pt'], ['前回の文献A', '【10_注本文】8pt'],
  ['\thttps://example.jp/a', '【10_注本文】8pt'], ['', '【10_注本文】8pt'],
  ['（英文）', '【10_注本文】8pt'], ['Old, R. (2000). Title.', '【10_注本文】8pt'], ['\thttps://example.jp/b', '【10_注本文】8pt']
];
const oldParas = oldTexts.map(([t, s, runs, isTable]) => ({
  text: isTable ? '' : t, style: s, level: 0, isTable: !!isTable, isImage: false,
  runs: runs ? runs.map(([a, b, n]) => ({ start: a, end: b, name: n })) : null
}));
const prof = learnProfile(oldParas);
check('本文のスタイル', prof.styles.body === '【00_本文】9pt', prof.styles.body);
check('題目・大見出し・中見出し・注のスタイル',
      prof.styles.title === '【01_タイトル】20pt' && prof.styles.h1 === '【06_大見出し】10.5pt' &&
      prof.styles.h2 === '【07_中見出し】9pt' && prof.styles.note === '【10_注本文】8pt', JSON.stringify(prof.styles));
check('要旨の見出しスタイル', prof.styles.abstractTitle === '【04_要旨タイトル】', prof.styles.abstractTitle);
check('図表のスタイル', prof.styles.figCaption === '図表タイトル' && prof.styles.table === '図表' && prof.styles.figSource === '図表注',
      JSON.stringify([prof.styles.figCaption, prof.styles.table, prof.styles.figSource]));
check('中見出しが続く大見出しの変化形', prof.variants['h1>h2'] === '【06_大見出し】10.5pt_下中見出し', JSON.stringify(prof.variants));
check('表の出典の後の本文の変化形', prof.variants['body<figSource'] === '【00_本文】9pt_上アキ', JSON.stringify(prof.variants));
check('段落頭の全角スペース', prof.bodyIndent === true && prof.abstractIndent === true);
check('見出しの番号は半角・区切りは「．」', prof.headingDigits === 'han' && prof.h1Sep === '．' && prof.h2Sep === '　');
check('注番号の空白は細い空白 (U+2005)', prof.noteNumPad === THIN, JSON.stringify(prof.noteNumPad));
check('注の続きの行は タブ2つ', prof.noteCont === '\t\t', JSON.stringify(prof.noteCont));
check('参考文献のURL行はタブ始まり', prof.refUrlTab === true);
check('見出しの表記', prof.labels.abstractTitle === '要　　旨' && prof.labels.noteTitle === '《注》' &&
      prof.labels.refTitle === '参考文献' && prof.labels.keywords === 'キーワード：', JSON.stringify(prof.labels));
check('文字スタイル (注番号・ダーシ・キーワード・出典)',
      prof.charStyles.noteRef === '【注】相互参照（1桁）' && prof.charStyles.dash === '【全角ダーシ】' &&
      prof.charStyles.keywordsLabel === '【太ゴB101】' && prof.charStyles.figSourceLabel === '【太ゴB101】', JSON.stringify(prof.charStyles));
check('空行の入れ方 (キーワード・大見出し・《注》・参考文献の前)',
      prof.blankBefore.keywords && prof.blankBefore.h1 && prof.blankBefore.noteTitle && prof.blankBefore.refTitle, JSON.stringify(prof.blankBefore));
check('（英文）の前の空行を学習 (見出し直後の（和文）は数えない)', prof.blankBefore.refSub === true);

// ---- 原稿を前回号の体裁で組み立てる ----
console.log('buildItems:');
const built = buildItems(ms, prof);
const its = built.items;
const byRole = r => its.filter(x => x.role === r);
const roleSeq = its.map(x => x.role).join(',');
check('題目と副題に分かれる', its[0].role === 'title' && its[1].role === 'subtitle' && its[1].text === '―副題の例―', roleSeq);
check('題目に注番号 (1)', its[0].text === 'サンプル論文の題目（1）', its[0].text);
check('著者名・所属', its[2].role === 'author' && its[3].role === 'affiliation');
check('要旨の見出しは前回号の表記', byRole('abstractTitle')[0].text === '要　　旨');
check('要旨の本文は字下げ', byRole('abstract')[0].text.charAt(0) === '　');
check('キーワードの前に空行', its[its.indexOf(byRole('keywords')[0]) - 1].role === 'blank');
check('大見出しの番号を半角に', byRole('h1')[0].text === '1．はじめに', byRole('h1')[0].text);
check('中見出しの区切りを「　」1つに', byRole('h2')[0].text === '1.1　小節の見出し', byRole('h2')[0].text);
check('本文に字下げと注番号 (2)', byRole('body')[0].text === '　本文の最初の段落です（2）。続きの文です。', byRole('body')[0].text);
check('もとから字下げのある段落は二重にしない', byRole('body')[1].text === '　すでに字下げのある段落\tタブあり', byRole('body')[1].text);
check('表・図・出典', byRole('table').length === 1 && byRole('figure').length === 1 && byRole('figSource').length === 2 && byRole('figCaption').length === 2);
check('独自の見出しスタイル「おわりに」も大見出し', byRole('h1').some(x => x.text === 'おわりに'));
const noteTitleIdx = its.indexOf(byRole('noteTitle')[0]), refTitleIdx = its.indexOf(byRole('refTitle')[0]);
check('注は参考文献の前にまとめる', noteTitleIdx >= 0 && noteTitleIdx < refTitleIdx);
check('注の番号の書き方', byRole('note')[0].text === '（' + THIN + '1' + THIN + '）\t題目に付けた注。', JSON.stringify(byRole('note')[0].text));
check('注の2段落目は続きの行として', byRole('note')[2].text === '\t\thttps://example.org/note', JSON.stringify(byRole('note')[2].text));
check('参考文献のURL行にタブ', byRole('ref').some(x => x.text === '\thttps://example.com/a'));
check('参考文献の小見出し', byRole('refSub').length === 2);
check('「参考文献」の直後には空行を入れない', its[refTitleIdx + 1].role === 'refSub');
check('（英文文献）の前には空行', its[its.indexOf(byRole('refSub')[1]) - 1].role === 'blank');

// ---- スタイルの決定 ----
console.log('styles:');
const names = ['［基本段落］', '【00_本文】9pt', '【00_本文】9pt_上アキ', '【01_タイトル】20pt', '【02_副題】10.5pt', '【03_著者名】12pt',
  '【04_要旨】8pt', '【04_要旨タイトル】', '【05_脚注】9pt', '【06_大見出し】10.5pt', '【06_大見出し】10.5pt_下中見出し', '【07_中見出し】9pt',
  '【08_小見出し】9pt', '【09_注タイトル】8pt', '【10_注本文】8pt', '図表タイトル', '図表注', '図表', '【00_Abstract_本文】10pt'];
const smap = initialStyleMap(prof, names);
check('学習したスタイルが優先', smap.body === '【00_本文】9pt' && smap.h2 === '【07_中見出し】9pt');
check('前回号になかった種類は名前から推測 (小見出し)', smap.h3 === '【08_小見出し】9pt', smap.h3);
check('図(画像)の段落は図表スタイル', smap.figure === '図表', smap.figure);
const empty = defaultProfile();
const guessMap = initialStyleMap(empty, names);
check('学習なしでも名前から推測', guessMap.title === '【01_タイトル】20pt' && guessMap.h1 === '【06_大見出し】10.5pt' &&
      guessMap.note === '【10_注本文】8pt' && guessMap.body === '【00_本文】9pt' && guessMap.abstract === '【04_要旨】8pt',
      JSON.stringify(guessMap));
const sn = resolveStyleNames(its, prof, smap);
const h1Idx = its.indexOf(byRole('h1')[0]);
check('中見出しが続く大見出しは変化形', sn[h1Idx] === '【06_大見出し】10.5pt_下中見出し', sn[h1Idx]);
const endingH1 = its.findIndex(x => x.text === 'おわりに');
check('本文が続く大見出しは通常のスタイル', sn[endingH1] === '【06_大見出し】10.5pt', sn[endingH1]);
const afterSrc = its.findIndex(x => x.text.indexOf('図の後の段落') >= 0);
check('出典の直後の本文は上アキの変化形', sn[afterSrc] === '【00_本文】9pt_上アキ', sn[afterSrc]);

// ---- 種類の変更 ----
const cp = JSON.parse(JSON.stringify(byRole('body')[0]));
changeRole(cp, 'h2', prof);
check('本文→中見出しで字下げを外す', cp.text.charAt(0) !== '　' && cp.role === 'h2', cp.text);
changeRole(cp, 'body', prof);
check('中見出し→本文で字下げを付ける', cp.text.charAt(0) === '　', cp.text);

// ---- 流し込み用テキスト ----
console.log('buildStoryText:');
const sb = buildStoryText(its);
check('段落数が一致', sb.text.split('\r').length === its.length);
check('注番号の位置が正しい', sb.chars.filter(c => c.kind === 'noteRef').every(c => /^（[0-9]+）$/.test(sb.text.substr(c.start, c.len))));
check('ダーシの位置が正しい', sb.chars.filter(c => c.kind === 'dash').every(c => sb.text.substr(c.start, c.len) === '―'));
check('「キーワード：」の位置が正しい', sb.chars.some(c => c.kind === 'keywordsLabel' && sb.text.substr(c.start, c.len) === 'キーワード：'));
const mapper = makeIndexMapper('a𠮷b（1）');
check('サロゲートペアの文字位置の補正', mapper(0) === 0 && mapper(3) === 2 && mapper(4) === 3);

// ---- 実際の原稿での確認 (任意) ----
if (process.env.KIYO_DOCX) {
  console.log('real manuscript:');
  const real = readDocxManuscript(fs.readFileSync(process.env.KIYO_DOCX).toString('latin1'));
  const rb = buildItems(real, prof), cnt = {};
  rb.items.forEach(x => { cnt[x.role] = (cnt[x.role] || 0) + 1; });
  console.log('   ', JSON.stringify(cnt), 'notes', rb.notes);
  check('実原稿: 注番号の位置', buildStoryText(rb.items).chars.filter(c => c.kind === 'noteRef').length === rb.notes);
}

// ---- 見出しの判定 (前回号のスタイル名・番号の形・段の繰り上げ) ----
console.log('headings:');
const romanOld = [
  { text: '前回の題目', style: '【01_タイトル】20pt' }, { text: '鈴木　花子', style: '【03_著者名】12pt' },
  { text: 'Ⅰ．序論', style: '【06_大見出し】12pt' }, { text: '　本文。', style: '【00_本文】10pt' },
  { text: '1.　問題の所在', style: '【07_中見出し】10pt' }, { text: '　本文。', style: '【00_本文】10pt' },
  { text: 'Ⅱ．分析', style: '【06_大見出し】12pt' }, { text: '　本文。', style: '【00_本文】10pt' }
].map(x => Object.assign({ level: 0, runs: null }, x));
const romanProf = learnProfile(romanOld);
check('前回号の見出しはスタイル名で判定 (大見出し→大見出し)', romanProf.styles.h1 === '【06_大見出し】12pt' && romanProf.styles.h2 === '【07_中見出し】10pt',
      JSON.stringify(romanProf.styles));
check('「Ⅰ．」「第1章」「第2節」「1-1」の形も見出し', headingDepthByText('Ⅰ．序論') === 1 && headingDepthByText('II. Method') === 1 &&
      headingDepthByText('第1章　背景') === 1 && headingDepthByText('第2節　方法') === 2 && headingDepthByText('1-1　対象') === 2);
check('ローマ数字で始まる英文は見出しにしない', headingDepthByText('It is known that.') === 0 && headingDepthByText('In this paper we') === 0);
// Word の「見出し 2」を最上位に使っている原稿
const h2only = [{ text: '題目', level: 0 }, { text: 'はじめにの前の本文ではない長い段落です。'.repeat(5), level: 0 },
  { text: '背景', level: 2 }, { text: '本文です。', level: 0 }, { text: '研究の方法', level: 2 }, { text: '対象', level: 3 }, { text: '本文です。', level: 0 }];
const h2roles = classifySequence(h2only);
check('最上位が「見出し 2」でも大見出しに繰り上げる', h2roles[2] === 'h1' && h2roles[4] === 'h1' && h2roles[5] === 'h2', h2roles.join(','));
check('繰り上げても「1.1」の番号の形は崩さない', _normHeading('1.1　 対象', 'h1', prof) === '1.1　対象', _normHeading('1.1　 対象', 'h1', prof));

// ---- Word の脚注 → InDesign の脚注 ----
console.log('footnotes:');
const FN = id => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;
const fnDoc = `<?xml version="1.0"?><w:document ${W}><w:body>
${P('脚注のある論文')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>本文の一文目</w:t></w:r>${FN(2)}<w:r><w:t>。二文目</w:t></w:r>${FN(3)}</w:p>
<w:tbl><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc><w:p><w:r><w:t>表の中</w:t></w:r>${FN(4)}</w:p></w:tc></w:tr></w:tbl>
${P('注・参考文献', 'Heading1')}${P('理論・方法・関連研究', 'Heading2')}${P('文献A（2020）')}${P('付録A：分析の手順', 'Heading1')}${P('付録の本文。')}
<w:sectPr/></w:body></w:document>`;
const fnXml = `<?xml version="1.0"?><w:footnotes ${W}>
<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>
<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>
<w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> 一つ目の脚注。</w:t></w:r></w:p></w:footnote>
<w:footnote w:id="3"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> 二つ目の脚注</w:t></w:r></w:p><w:p><w:r><w:t>二段落目</w:t></w:r></w:p></w:footnote>
<w:footnote w:id="4"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> 表の中の脚注</w:t></w:r></w:p></w:footnote>
</w:footnotes>`;
const fnFiles = { 'word/document.xml': fnDoc, 'word/footnotes.xml': fnXml, 'word/styles.xml': stylesXml };
const fnMs = readDocxParts(n => (fnFiles[n] !== undefined ? fnFiles[n] : null));
const fnBuilt = buildItems(fnMs, prof);
const fnBody = fnBuilt.items.find(x => x.role === 'body');
check('脚注は文字にせず位置だけ残す (注の欄も作らない)', fnBody.text === '　本文の一文目。二文目' && !fnBuilt.items.some(x => x.role === 'note' || x.role === 'noteTitle'),
      JSON.stringify(fnBuilt.items.map(x => x.role + ':' + x.text)));
check('脚注の本文 (2段落目も・表の中の脚注も)', fnBuilt.footnotes.length === 3 && fnBuilt.footnotes[0].text === '一つ目の脚注。' && fnBuilt.footnotes[1].text === '二つ目の脚注\r二段落目' &&
      fnBuilt.footnotes[2].text === '表の中の脚注',
      JSON.stringify(fnBuilt.footnotes));
const fnSb = buildStoryText(fnBuilt.items);
const fnPos = fnSb.chars.filter(c => c.kind === 'footnote');
check('脚注の位置 (字下げの分もずらす)', fnPos.length === 2 && fnSb.text.substring(fnPos[0].start - 6, fnPos[0].start) === '本文の一文目' &&
      fnSb.text.substring(fnPos[1].start - 3, fnPos[1].start) === '二文目' && fnPos[0].footnote === 0 && fnPos[1].footnote === 1,
      JSON.stringify(fnPos));
const fnTbl = fnBuilt.items.find(x => x.role === 'table');
check('表の中の脚注は、セルの中の位置と脚注の番号を覚える (消さない)', fnTbl && fnTbl.cellRefs && fnTbl.table.rows[0][0] === '表の中' &&
      JSON.stringify(fnTbl.cellRefs[0][0]) === JSON.stringify([{ start: 3, len: 0, footnote: 2 }]) && !fnBuilt.warnings.some(w => w.indexOf('表の中') >= 0),
      JSON.stringify(fnTbl && { refs: fnTbl.cellRefs, rows: fnTbl.table.rows, w: fnBuilt.warnings }));
// 表の中の文末脚注 (《注》にまとめる形) と、本文・表の中の注番号の順番、表の中の表
const tnDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>本文</w:t></w:r>${EN(1)}${FN(2)}</w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>セルA</w:t></w:r>${EN(3)}</w:p></w:tc><w:tc><w:p><w:r><w:rPr><w:i/></w:rPr><w:t>斜体</w:t></w:r>${FN(3)}<w:r><w:rPr><w:i/></w:rPr><w:t>続き</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:tbl><w:tr><w:tc><w:p><w:r><w:t>内側</w:t></w:r>${FN(4)}</w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>外の続き</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>表の後</w:t></w:r>${FN(5)}</w:p>${P('参考文献', 'Heading1')}${P('文献A')}<w:sectPr/></w:body></w:document>`;
const tnEnd = `<?xml version="1.0"?><w:endnotes ${W}><w:endnote w:id="1"><w:p><w:r><w:t>文末1</w:t></w:r></w:p></w:endnote><w:endnote w:id="3"><w:p><w:r><w:t>文末3</w:t></w:r></w:p></w:endnote></w:endnotes>`;
const tnFoot = `<?xml version="1.0"?><w:footnotes ${W}>${[2, 3, 4, 5].map(i => `<w:footnote w:id="${i}"><w:p><w:r><w:t>脚注${i}</w:t></w:r></w:p></w:footnote>`).join('')}</w:footnotes>`;
const tnBuilt = buildItems(readDocxManuscript(makeZip([['word/document.xml', tnDoc], ['word/endnotes.xml', tnEnd], ['word/footnotes.xml', tnFoot]]).toString('latin1')), prof);
const tnTbl = tnBuilt.items.find(x => x.role === 'table');
check('脚注の番号は本文・表の中を通して出てきた順', tnBuilt.footnotes.map(f => f.text).join(',') === '脚注2,脚注3,脚注5', tnBuilt.footnotes.map(f => f.text).join(','));
check('表の中の文末脚注は、本文と同じ書き方の注番号をセルに入れる', tnTbl && tnTbl.table.rows[0][0] === 'セルA' + _noteRef(2, prof) &&
      tnTbl.cellRefs[0][0][0].len === _noteRef(2, prof).length, JSON.stringify(tnTbl && tnTbl.table.rows));
check('表の中の脚注の位置と番号 (セルの中の飾りの位置はそのまま)', tnTbl && JSON.stringify(tnTbl.cellRefs[0][1]) === JSON.stringify([{ start: 2, len: 0, footnote: 1 }]) &&
      tnTbl.cellFmt[0][1].some(f => f.italic && f.start === 0 && f.end === 4), JSON.stringify(tnTbl && [tnTbl.cellRefs, tnTbl.cellFmt]));
check('表の中の表があっても、外の表の行・セルは崩れない', tnTbl && tnTbl.table.rows.length === 2 && tnTbl.table.rows[1][0] === '内側\r外の続き' && tnTbl.table.rows[1][1] === 'B',
      JSON.stringify(tnTbl && tnTbl.table.rows));
check('表の中の表の注は警告に出す', tnBuilt.warnings.some(w => w.indexOf('表の中の表') >= 0), JSON.stringify(tnBuilt.warnings));
check('表の中の文末脚注も《注》に入る', tnBuilt.items.filter(x => x.role === 'note').map(x => x.text.replace(/^.*?[\t　]/, '')).join(',').indexOf('文末3') >= 0,
      JSON.stringify(tnBuilt.items.filter(x => x.role === 'note').map(x => x.text)));
// 脚注の欄から番号の記号だけがコピーされたもの (w:footnoteRef が本文・表にある) は、番号を聞いて上付きの文字にする
const orDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>境界年収</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/><w:b/><w:highlight w:val="yellow"/></w:rPr><w:footnoteRef/></w:r></w:p><w:p><w:r><w:t>（DM）</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>58,000</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>本文の記号</w:t></w:r><w:r><w:footnoteRef/></w:r><w:r><w:t>です。</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`;
const orZip = makeZip([['word/document.xml', orDoc]]).toString('latin1');
const asked = [];
ORPHAN_MARK_HOOK = (ctx, kind) => { asked.push(ctx); return asked.length === 1 ? '12' : null; };
const orMs = readDocxManuscript(orZip);
ORPHAN_MARK_HOOK = null;
const orBuilt = buildItems(orMs, prof);
const orTbl = orBuilt.items.find(x => x.role === 'table');
check('脚注ではない上付きの注番号は、前後の文字を示して番号を聞く', asked.length === 2 && asked[0] === '境界年収' && /本文の記号$/.test(asked[1]), JSON.stringify(asked));
check('聞いた番号を上付きの文字で入れる (表の中)', orTbl && orTbl.table.rows[0][0] === '境界年収12\r（DM）' &&
      orTbl.cellFmt[0][0].some(f => f.sup && f.start === 4 && f.end === 6), JSON.stringify(orTbl && [orTbl.table.rows[0], orTbl.cellFmt[0]]));
const orBody = orBuilt.items.find(x => /本文の記号/.test(x.text));
check('番号が分からないときは「*」を上付きで入れる (本文)', orBody && /本文の記号\*です。$/.test(orBody.text) && orBody.fmt.some(f => f.sup && orBody.text.substring(f.start, f.end) === '*'),
      JSON.stringify(orBody && [orBody.text, orBody.fmt]));
check('注番号の記号は脚注として数えない', orBuilt.footnotes.length === 0 && orMs.orphanMarks.length === 2);
const fnRoles = fnBuilt.items.map(x => x.role);
check('「注・参考文献」は参考文献の見出し、その中の見出しは小見出し、付録は大見出し',
      fnBuilt.items.find(x => x.text === '注・参考文献').role === 'refTitle' &&
      fnBuilt.items.find(x => x.text === '理論・方法・関連研究').role === 'refSub' &&
      fnBuilt.items.find(x => x.text === '文献A（2020）').role === 'ref' &&
      fnBuilt.items.find(x => x.text.indexOf('付録A') === 0).role === 'h1', fnRoles.join(','));

// ---- 段落スタイルの個別指定・大見出しと同じスタイルの防止 ----
const ovItems = JSON.parse(JSON.stringify(its));
ovItems[h1Idx].styleOverride = '【08_小見出し】9pt';
check('段落ごとに個別指定したスタイルを優先', resolveStyleNames(ovItems, prof, smap)[h1Idx] === '【08_小見出し】9pt');
const sameProf = defaultProfile(); sameProf.styles.h1 = '【06_大見出し】10.5pt'; sameProf.styles.h2 = '【06_大見出し】10.5pt';
check('中見出しが大見出しと同じスタイルなら、名前から中見出しのスタイルを探す', initialStyleMap(sameProf, names).h2 === '【07_中見出し】9pt',
      initialStyleMap(sameProf, names).h2);

// ---- 句読点の統一 ----
console.log('punctuation:');
const commaOld = [{ text: '前回の題目', style: 'T' }, { text: '1．はじめに', style: '【06_大見出し】' },
  { text: '　本研究は，制度と産業の関係を，三つの層から論じる．先行研究は，技術の面を，主に扱ってきた．', style: 'B' },
  { text: '　さらに，第2章では，事例を，検討する．M．J．Evans（1981）は，これを示した．', style: 'B' },
  { text: '　最後に，結論を述べる．', style: 'B' }
].map(x => Object.assign({ level: 0, runs: null }, x));
const commaProf = learnProfile(commaOld);
check('前回号は「，」と「．」', commaProf.punct.comma === '，' && commaProf.punct.period === '．', JSON.stringify(commaProf.punct));
const pBuilt = buildItems(readDocxParts(n => (files[n] !== undefined ? files[n] : null)), commaProf);
pBuilt.items.find(x => x.role === 'body').text = '　制度、産業、技術を論じる。1．5倍になった。';
pBuilt.items.find(x => x.role === 'table').table.rows[1][1] = '一、二。';
const mism = punctMismatches(pBuilt, commaProf);
check('原稿の「、」「。」を数える', mism.length === 2 && mism[0].from === '、' && mism[0].to === '，' && mism[1].from === '。' && mism[1].to === '．',
      JSON.stringify(mism));
const beforeRefs = JSON.stringify(buildStoryText(pBuilt.items).chars);
mism.forEach(m => unifyPunct(pBuilt, m));
check('本文・表のセルの句読点を置き換える', pBuilt.items.find(x => x.role === 'body').text === '　制度，産業，技術を論じる．1．5倍になった．' &&
      pBuilt.items.find(x => x.role === 'table').table.rows[1][1] === '一，二．', pBuilt.items.find(x => x.role === 'body').text);
check('置き換えても注番号などの位置はずれない', JSON.stringify(buildStoryText(pBuilt.items).chars) === beforeRefs);
// 逆向き (「．」→「。」) は日本語の文の終わりだけ
const toMaru = { kind: 'period', from: '．', to: '。' };
const bk = { items: [{ role: 'body', text: '1．はじめに。M．J．Evansは示した．数値は3．5である．' }], footnotes: [{ text: '脚注です．' }] };
unifyPunct(bk, toMaru);
check('「．」→「。」は文の終わりだけ (見出し番号・略称・小数はそのまま)', bk.items[0].text === '1．はじめに。M．J．Evansは示した。数値は3．5である。' && bk.footnotes[0].text === '脚注です。',
      bk.items[0].text);
check('前回号がどちらとも言えないときは聞かない', _dominant(10, 5, '、', '，') === null && _dominant(2, 0, '、', '，') === null);

// ---- 表の行数・列数の合わせ方 (端の行・列のセルスタイルを残す) ----
console.log('table resize:');
const resizeSrc = src.match(/function resizeKeepingEnds[\s\S]*?\n}\n/)[0];
const LocationOptions = { AFTER: 'after', BEFORE: 'before' };
eval(resizeSrc);
function mockTable(rowStyles, header, colStyles) {
  const t = { rows: [], columns: [], headerRowCount: header };
  rowStyles.forEach(st => t.rows.push({ style: st }));
  colStyles.forEach(st => t.columns.push({ style: st }));
  const wrap = (arr, key) => {
    arr.add = (loc, ref) => { const i = arr.indexOf(ref); arr.splice(loc === 'after' ? i + 1 : i, 0, { style: ref.style }); };
    arr.forEach(x => { x.remove = () => arr.splice(arr.indexOf(x), 1); });
    const origAdd = arr.add;
    arr.add = (loc, ref) => { origAdd(loc, ref); arr.forEach(x => { x.remove = () => arr.splice(arr.indexOf(x), 1); }); };
  };
  wrap(t.rows); wrap(t.columns);
  Object.defineProperty(t, 'bodyRowCount', {
    get() { return t.rows.length - t.headerRowCount; },
    set(v) { while (t.rows.length - t.headerRowCount < v) { t.rows.push({ style: t.rows[t.rows.length - 1].style }); } while (t.rows.length - t.headerRowCount > v) t.rows.pop(); t.rows.forEach(x => { x.remove = () => t.rows.splice(t.rows.indexOf(x), 1); }); }
  });
  Object.defineProperty(t, 'columnCount', {
    get() { return t.columns.length; },
    set(v) { while (t.columns.length < v) t.columns.push({ style: t.columns[t.columns.length - 1].style }); while (t.columns.length > v) t.columns.pop(); }
  });
  return t;
}
let mt = mockTable(['見出し行', '本文行', '本文行', '最終行'], 1, ['1列目', '列', '最終列']);
resizeKeepingEnds(mt, 6, 5);
check('行・列を増やしても最初と最後は残る', mt.rows.map(r => r.style).join(',') === '見出し行,本文行,本文行,本文行,本文行,本文行,最終行' &&
      mt.columns.map(c => c.style).join(',') === '1列目,列,列,列,最終列', mt.rows.map(r => r.style).join(',') + ' / ' + mt.columns.map(c => c.style).join(','));
mt = mockTable(['見出し行', '本文行', '本文行', '最終行'], 1, ['1列目', '列', '最終列']);
resizeKeepingEnds(mt, 1, 2);
check('行・列を減らしても最後の行・列は残る', mt.rows.map(r => r.style).join(',') === '見出し行,最終行' &&
      mt.columns.map(c => c.style).join(',') === '1列目,最終列', mt.rows.map(r => r.style).join(',') + ' / ' + mt.columns.map(c => c.style).join(','));

// ---- 文字の飾り (イタリック・ルビなど) ----
console.log('character formatting:');
const R = (t, rpr) => `<w:r><w:rPr>${rpr}</w:rPr><w:t xml:space="preserve">${t}</w:t></w:r>`;
const T = t => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
const fmtStyles = `<?xml version="1.0"?><w:styles ${W}>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="character" w:styleId="Emph"><w:name w:val="Emphasis"/><w:rPr><w:i/></w:rPr></w:style>
<w:style w:type="character" w:styleId="MyEmph"><w:name w:val="独自の強調"/><w:basedOn w:val="Emph"/></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="EndnoteReference"><w:name w:val="endnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>
</w:styles>`;
const fmtDoc = `<?xml version="1.0"?><w:document ${W}><w:body>
<w:p><w:pPr><w:rPr><w:b/></w:rPr></w:pPr>${R('飾りの題目', '<w:b/>')}</w:p>
${P('１．はじめに', 'Heading1')}
<w:p>${T('雑誌')}${R('Nature', '<w:i/>')}${R(' Medicine', '<w:i/><w:b w:val="0"/>')}${EN(1)}${T('と')}${R('強調', '<w:rStyle w:val="MyEmph"/>')}${T('、')}${R('https://x.jp', '<w:rStyle w:val="Hyperlink"/>')}${T('、H')}${R('2', '<w:vertAlign w:val="subscript"/>')}${T('O、')}${R('大事', '<w:em w:val="dot"/>')}${T('、')}${R('下線', '<w:u w:val="single"/>')}${T('、')}<w:r><w:ruby><w:rubyPr/><w:rt>${T('けいざい')}</w:rt><w:rubyBase>${T('経済')}</w:rubyBase></w:ruby></w:r>${T('。')}</w:p>
<w:p>${T('本文')}${FN(5)}${T('。')}</w:p>
<w:sectPr/></w:body></w:document>`;
const fmtEnd = `<?xml version="1.0"?><w:endnotes ${W}><w:endnote w:id="1"><w:p><w:r><w:endnoteRef/></w:r>${T(' 注の中の')}${R('Cell', '<w:i/>')}${T('誌。')}</w:p></w:endnote></w:endnotes>`;
const fmtFoot = `<?xml version="1.0"?><w:footnotes ${W}><w:footnote w:id="5"><w:p><w:r><w:footnoteRef/></w:r>${T(' 一段落目')}</w:p><w:p>${R('Science', '<w:i/>')}${T('を参照。')}</w:p></w:footnote></w:footnotes>`;
const fmtFiles = { 'word/document.xml': fmtDoc, 'word/styles.xml': fmtStyles, 'word/endnotes.xml': fmtEnd, 'word/footnotes.xml': fmtFoot };
const fmtMs = readDocxParts(n => (fmtFiles[n] !== undefined ? fmtFiles[n] : null));
const fb = fmtMs.blocks.find(b => b.text.indexOf('雑誌') === 0);
const seg = f => fb.text.substring(f.start, f.end);
const got = fb.fmt.map(f => f.key + ':' + seg(f) + (f.ruby ? '(' + f.ruby + ')' : ''));
check('直接の書式・Word の文字スタイル・ルビを読む',
      JSON.stringify(got) === JSON.stringify(['italic:Nature Medicine', 'italic:強調', 'sub:2', 'kenten:大事', 'underline:下線', 'ruby:経済(けいざい)']),
      JSON.stringify(got));
check('ルビの文字は本文に入れない', fb.text.indexOf('けいざい') < 0 && fb.text.indexOf('経済') > 0, fb.text);
check('リンクの下線・段落記号の書式は飾りにしない', !got.some(g => g.indexOf('https') >= 0) && fmtMs.blocks[0].fmt.length === 1);

const fmtBuilt = buildItems(fmtMs, prof);
const fbody = fmtBuilt.items.find(x => x.role === 'body' && x.text.indexOf('雑誌') >= 0);
const segB = f => fbody.text.substring(f.start, f.end);
check('字下げ・注番号を入れても飾りの位置が合う (Word で上付きの注番号は上付き)', segB(fbody.fmt[0]) === 'Nature Medicine' && segB(fbody.fmt[1]) === '（1）' &&
      fbody.fmt[1].sup && !fbody.fmt[1].italic && segB(fbody.fmt[2]) === '強調' &&
      fbody.text.indexOf('Nature Medicine（1）と') > 0 && segB(fbody.fmt[6]) === '経済', fbody.fmt.map(segB).join(','));
check('題目全体の太字は段落スタイルに任せて外す', (fmtBuilt.items.find(x => x.role === 'title').fmt || []).length === 0);
const fnote = fmtBuilt.items.find(x => x.role === 'note');
check('文末脚注の中のイタリックも位置が合う', fnote.text.substring(fnote.fmt[0].start, fnote.fmt[0].end) === 'Cell', JSON.stringify(fnote));
const ff = fmtBuilt.footnotes[0];
check('脚注の中のイタリック (2段落目) も位置が合う', ff.text === '一段落目\rScienceを参照。' && ff.text.substring(ff.fmt[0].start, ff.fmt[0].end) === 'Science',
      JSON.stringify(ff));
const fsb = buildStoryText(fmtBuilt.items);
check('流し込み用テキストでも飾りの位置が合う', fsb.chars.filter(c => c.kind === 'fmt').map(c => fsb.text.substr(c.start, c.len)).join(',') ===
      'Nature Medicine,（1）,強調,2,大事,下線,経済,Cell', fsb.chars.filter(c => c.kind === 'fmt').map(c => fsb.text.substr(c.start, c.len)).join(','));
// 注番号の上付き: 表の中も上付き、Word で並字に戻した注番号は並字、前回号の注番号の文字スタイルがあればそちらを優先
const supStyles = `<?xml version="1.0"?><w:styles ${W}><w:style w:type="character" w:styleId="EnRef"><w:name w:val="endnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style></w:styles>`;
const ENS = (id, extra) => `<w:r><w:rPr><w:rStyle w:val="EnRef"/><w:highlight w:val="yellow"/>${extra || ''}</w:rPr><w:endnoteReference w:id="${id}"/></w:r>`;
const supDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>負担している</w:t></w:r>${ENS(1)}<w:r><w:t>。並字の注</w:t></w:r>${ENS(2, '<w:vertAlign w:val="baseline"/>')}<w:r><w:t>。</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表の中</w:t></w:r>${ENS(3)}</w:p></w:tc></w:tr></w:tbl>${P('参考文献', 'Heading1')}${P('文献A')}<w:sectPr/></w:body></w:document>`;
const supEnd = `<?xml version="1.0"?><w:endnotes ${W}>${[1, 2, 3].map(i => `<w:endnote w:id="${i}"><w:p><w:r><w:t>注${i}</w:t></w:r></w:p></w:endnote>`).join('')}</w:endnotes>`;
const supB = buildItems(readDocxManuscript(makeZip([['word/document.xml', supDoc], ['word/styles.xml', supStyles], ['word/endnotes.xml', supEnd]]).toString('latin1')), prof);
const supP = supB.items.find(x => /負担している/.test(x.text));
const m1 = _noteRef(1, prof), m2 = _noteRef(2, prof);
check('Word で上付きの注番号 (蛍光ペン付きでも) は、入れた注番号も上付き', supP.fmt.some(f => f.sup && supP.text.substring(f.start, f.end) === m1), JSON.stringify(supP.fmt));
check('Word で並字に戻した注番号は並字のまま', !supP.fmt.some(f => f.sup && supP.text.substring(f.start, f.end) === m2), JSON.stringify(supP.fmt));
const supT = supB.items.find(x => x.role === 'table');
check('表の中の注番号も上付き', supT && supT.cellFmt[0][0].some(f => f.sup && supT.table.rows[0][0].substring(f.start, f.end) === _noteRef(3, prof)), JSON.stringify(supT && supT.cellFmt));
const supSb = buildStoryText(supB.items);
const supSpans = supSb.chars.filter(c => c.kind === 'fmt').map(c => Object.assign(_copySpan(c.span), { start: c.start, end: c.start + c.len }));
check('前回号に注番号の文字スタイルがあるときは、注番号の上付きはその文字スタイルに任せる', supSpans.some(f => f.sup) && !dropNoteRefSup(supSpans, supSb.chars).some(f => f.sup));
const fcnt = countFmtCombos(fmtBuilt);
check('飾りの数 (本文・注・脚注)', fcnt.italic === 3 && fcnt['italic+ja'] === 1 && fcnt.ruby === 1 && fcnt.sub === 1 && fcnt.kenten === 1 && fcnt.underline === 1,
      JSON.stringify(fcnt));
const descs = [
  { name: '[なし]' }, { name: '【太ゴB101】', fontStyle: 'B101' }, { name: '欧文イタリック', fontStyle: 'Italic' },
  { name: '欧文ボールドイタリック', fontStyle: 'Bold Italic' }, { name: 'イタリック下線', fontStyle: 'Italic', underline: true },
  { name: '和文斜体', skew: 12 }, { name: '上付き', position: 'sup' }, { name: '圏点', kenten: true }, { name: '【ルビ】', ruby: true },
  { name: 'アンダーライン', underline: true }, { name: 'Bold', fontStyle: 'Bold' }
].map(d => Object.assign({ fontStyle: '', underline: false, position: '', kenten: false, strike: false, ruby: false, skew: 0 }, d));
const gm = guessComboStyleNames(['italic', 'italic+bold', 'italic+underline', 'italic+ja', 'sup', 'kenten', 'ruby', 'underline', 'bold', 'sub', 'italic+bold+ja'], descs);
check('組み合わせに合う文字スタイルを選ぶ', gm.italic === '欧文イタリック' && gm['italic+bold'] === '欧文ボールドイタリック' &&
      gm['italic+underline'] === 'イタリック下線' && gm['italic+ja'] === '和文斜体' && gm.sup === '上付き' && gm.kenten === '圏点' &&
      gm.ruby === '【ルビ】' && gm.underline === 'アンダーライン' && gm.bold === 'Bold', JSON.stringify(gm));
check('合うスタイルがない組み合わせは選ばない (和文の斜体＋太字・下付き)', !gm.sub && !gm['italic+bold+ja'], JSON.stringify(gm));
check('組み合わせの指定がなければ単独の飾りで代用 (上付き・下付き → 斜体 → 太字の順)',
      pickFmtStyleKey({ italic: true, bold: true }, { italic: 'x', bold: 'y' }) === 'italic' &&
      pickFmtStyleKey({ italic: true, sup: true }, { italic: 'x', sup: 'z' }) === 'sup' &&
      pickFmtStyleKey({ italic: true }, { bold: 'y' }) === null);
check('組み合わせの指定があればそれを使う', pickFmtStyleKey({ italic: true, bold: true }, { italic: 'x', 'italic+bold': 'xb' }) === 'italic+bold');
check('和文の斜体は欧文のイタリックで代用しない', pickFmtStyleKey({ italic: true, ja: true }, { italic: 'x' }) === null &&
      pickFmtStyleKey({ italic: true, bold: true, ja: true }, { 'italic+ja': 'ja' }) === 'italic+ja');

// ---- 斜体の和文・欧文の分け方 ----
console.log('japanese italic:');
const jt = 'Journal of 日本経済 Studies と';
const js = splitJaItalic([{ start: 0, end: jt.length - 2, italic: true, key: 'italic' }], jt);
check('斜体を欧文と和文に分ける (空白は前の部分に含める)',
      js.map(x => (x.ja ? 'ja:' : 'lat:') + jt.substring(x.start, x.end)).join('|') === 'lat:Journal of |ja:日本経済 |lat:Studies',
      js.map(x => (x.ja ? 'ja:' : 'lat:') + jt.substring(x.start, x.end)).join('|'));
check('和文の斜体の組み合わせ名', comboKey(js[1]) === 'italic+ja' && comboLabel('italic+ja') === '和文の斜体' &&
      comboLabel('italic+bold+ja') === '和文の斜体＋太字' && comboLabel('italic+underline') === 'イタリック＋下線');
check('斜体でない飾りは分けない', splitJaItalic([{ start: 0, end: 5, bold: true, key: 'bold' }], 'ab日本c').length === 1);

// ---- 全角英数字 → 半角、半角括弧 → 全角 ----
console.log('character conversions:');
const cvBuilt = { items: [
  { role: 'body', text: '　ＡＢＣ社の２０２０年(令和2年)[注]の報告 https://x.jp/a(1)b と mail@ex.jp(担当)' },
  { role: 'h1', text: '１．はじめに' },
  { role: 'table', table: { rows: [['Ｈ２Ｏ(水)']] } }
], footnotes: [{ text: '脚注の２件目(参考)' }] };
const hanProf = defaultProfile(); hanProf.charPref = { alnum: 'han', bracket: 'full' };
const convs0 = textConversions(cvBuilt, hanProf);
check('原稿の全角英数字・半角括弧を数える (URL・メールの中は数えない)',
      convs0.length === 2 && convs0[0].kind === 'zenAlnum' && convs0[0].count === 12 && convs0[1].kind === 'hanBracket' && convs0[1].count === 10 &&
      convs0[0].apply === true && convs0[1].apply === true, JSON.stringify(convs0));
convs0.forEach(c => applyTextConversion(cvBuilt, c, hanProf));
check('本文の置き換え (URL・メールアドレスの中はそのまま)',
      cvBuilt.items[0].text === '　ABC社の2020年（令和2年）［注］の報告 https://x.jp/a(1)b と mail@ex.jp（担当）', cvBuilt.items[0].text);
check('表のセル・脚注・見出しも置き換える', cvBuilt.items[2].table.rows[0][0] === 'H2O（水）' && cvBuilt.footnotes[0].text === '脚注の2件目（参考）' &&
      cvBuilt.items[1].text === '1．はじめに', JSON.stringify([cvBuilt.items[2].table.rows[0][0], cvBuilt.footnotes[0].text, cvBuilt.items[1].text]));
const zenProf = defaultProfile(); zenProf.headingDigits = 'zen'; zenProf.charPref = { alnum: 'zen', bracket: 'half' };
const zb = { items: [{ role: 'h1', text: '１．２０２０年の状況' }, { role: 'body', text: '２０２０年(x)' }], footnotes: [] };
const zc = textConversions(zb, zenProf);
check('前回号が全角英数字・半角括弧なら、初期値はチェックなし', zc.every(c => c.apply === false), JSON.stringify(zc));
applyTextConversion(zb, { kind: 'zenAlnum' }, zenProf);
check('見出し番号を全角で書く紀要では、見出しの番号は変えない', zb.items[0].text === '１．2020年の状況', zb.items[0].text);
const learnC = learnProfile([{ text: '題目' }, { text: '1．はじめに' }, { text: '　本文（注）はABCの2020年（x）と［y］である。https://a.jp/(1)' }]
  .map(x => Object.assign({ level: 0, style: 'S', runs: null }, x)));
check('前回号の英数字・括弧の書き方を学習する', learnC.charPref.alnum === 'han' && learnC.charPref.bracket === 'full', JSON.stringify(learnC.charPref));

// ---- 文字の飾りの対応表の記録 (次号のために InDesign ファイルに保存) ----
eval(src.match(/var FMT_LABEL[\s\S]*?\nfunction serializeSavedMap[\s\S]*?\n}\n/)[0]);
const savedStr = serializeSavedMap(parseSavedMap('italic\t欧文イタリック\nbold\t太字'), { italic: 'イタリック2', 'italic+ja': null }, { italic: 3, 'italic+ja': 1 });
const savedBack = parseSavedMap(savedStr);
check('選んだ内容を記録し、今回出なかった組み合わせの記録も残す', savedBack.italic === 'イタリック2' && savedBack['italic+ja'] === '' && savedBack.bold === '太字',
      JSON.stringify(savedBack));

// ---- 本文のファイル名が document.xml でない docx ----
console.log('docx variants:');
const rootRels = `<?xml version="1.0"?><Relationships xmlns="x"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document2.xml"/></Relationships>`;
const doc2Rels = `<?xml version="1.0"?><Relationships xmlns="x"><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles2.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/endnotes" Target="endnotes.xml"/><Relationship Id="rId9" Type="image" Target="../media/pic.png"/></Relationships>`;
const v2 = makeZip([
  ['_rels/.rels', rootRels], ['word\\document2.xml', docXml], ['word/_rels/document2.xml.rels', doc2Rels],
  ['word/styles2.xml', stylesXml], ['word/endnotes.xml', endXml], ['media/pic.png', png, true]
]);
let v2ms = null;
try { v2ms = readDocxManuscript(v2.toString('latin1')); } catch (e) { check('本文が document2.xml の docx を読む', false, e.message); }
if (v2ms) {
  check('本文が document2.xml の docx を読む (目次 _rels/.rels から探す)', v2ms.blocks.length === ms.blocks.length && Object.keys(v2ms.endnotes).length === 2);
  check('見出しスタイル (styles2.xml) も読む', v2ms.blocks.find(b => b.text === '１．はじめに').level === 1);
  check('画像の場所を本文からの相対パスで求める', joinZipPath(v2ms.docDir, v2ms.rels.rId9) === 'media/pic.png' &&
        zipEntryBinary(v2.toString('latin1'), v2ms.zipIndex, joinZipPath(v2ms.docDir, v2ms.rels.rId9)) === png.toString('latin1'));
}
check('パスのつなぎ方', joinZipPath('word', 'media/a.png') === 'word/media/a.png' && joinZipPath('word', '/x/y.png') === 'x/y.png' &&
      joinZipPath('', 'word/document.xml') === 'word/document.xml');
const upper = makeZip([['WORD/DOCUMENT.XML', docXml], ['word/styles.xml', stylesXml]]);
let upOk = false;
try { upOk = readDocxManuscript(upper.toString('latin1')).blocks.length === ms.blocks.length; } catch (e) {}
check('ファイル名の大文字・小文字の違いにも対応', upOk);
let notZip = '';
try { readDocxManuscript('これは docx ではありません'.repeat(10)); } catch (e) { notZip = e.message; }
check('docx でないファイルは分かるエラーにする', /ZIP|docx/.test(notZip), notZip);

// ---- Word の自動の箇条書き・段落番号 ----
console.log('word lists:');
const LV = (ilvl, fmt, text, extra) => `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/>${extra || ''}</w:lvl>`;
const numXml = `<?xml version="1.0"?><w:numbering ${W} xmlns:mc="mc">
<w:abstractNum w:abstractNumId="0">${LV(0, 'bullet', '\uF0B7')}${LV(1, 'bullet', 'o')}</w:abstractNum>
<w:abstractNum w:abstractNumId="1">${LV(0, 'decimal', '%1.')}${LV(1, 'decimal', '%1.%2', '<w:suff w:val="space"/>')}${LV(2, 'decimalFullWidth', '（%3）')}</w:abstractNum>
<w:abstractNum w:abstractNumId="2">${LV(0, 'aiueoFullWidth', '%1．')}</w:abstractNum>
<w:abstractNum w:abstractNumId="3">${LV(0, 'decimalEnclosedCircle', '%1', '<w:suff w:val="nothing"/>')}</w:abstractNum>
<w:abstractNum w:abstractNumId="4"><w:lvl w:ilvl="0"><w:start w:val="1"/><mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt w:val="custom" w:format="001"/></mc:Choice><mc:Fallback><w:numFmt w:val="decimal"/></mc:Fallback></mc:AlternateContent><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
<w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>
<w:num w:numId="4"><w:abstractNumId w:val="2"/></w:num>
<w:num w:numId="5"><w:abstractNumId w:val="4"/></w:num>
<w:num w:numId="6"><w:abstractNumId w:val="3"/></w:num>
<w:num w:numId="7"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
const listStyles = `<?xml version="1.0"?><w:styles ${W}>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:numPr><w:numId w:val="5"/></w:numPr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="ListP"><w:name w:val="List Paragraph"/></w:style>
</w:styles>`;
const LI = (numId, ilvl, body) => `<w:p><w:pPr><w:pStyle w:val="ListP"/><w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr></w:pPr>${body}</w:p>`;
const listDoc = `<?xml version="1.0"?><w:document ${W}><w:body>
${P('箇条書きのある論文')}${P('はじめに', 'Heading1')}${P('本文です。')}
${LI(1, 0, T('りんご'))}${LI(1, 0, T('みかん'))}${LI(1, 1, T('品種'))}
${LI(2, 0, T('データの収集'))}${LI(2, 0, T('分析') + R('手法', '<w:i/>') + EN(1))}${LI(2, 1, T('前処理'))}${LI(2, 2, T('詳細'))}
${LI(2, 0, T('考察'))}${LI(2, 1, T('要点'))}
${LI(3, 0, T('再開'))}${LI(7, 0, T('続き'))}
${LI(4, 0, T('一つ目'))}${LI(4, 0, T('二つ目'))}
${LI(6, 0, T('項目'))}${LI(6, 0, T('項目'))}
<w:p><w:pPr><w:pPrChange><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="6"/></w:numPr></w:pPr></w:pPrChange></w:pPr>${T('変更履歴の中の番号は付けない段落。')}</w:p>
<w:tbl><w:tblGrid><w:gridCol w:w="1000"/></w:tblGrid><w:tr><w:tc>${LI(6, 0, T('セル'))}</w:tc></w:tr></w:tbl>
${P('結論', 'Heading1')}${P('まとめです。')}
<w:sectPr/></w:body></w:document>`;
const listFiles = { 'word/document.xml': listDoc, 'word/styles.xml': listStyles, 'word/numbering.xml': numXml, 'word/endnotes.xml': fmtEnd };
const listMs = readDocxParts(n => (listFiles[n] !== undefined ? listFiles[n] : null));
const lb = listMs.blocks.filter(b => b.type === 'p').map(b => b.text);
const expectLabels = ['• りんご', '• みかん', 'o 品種', '1. データの収集', '2. 分析手法', '2.1 前処理', '（１）詳細', '3. 考察', '3.1 要点',
  '1. 再開', '2. 続き', 'ア．一つ目', 'イ．二つ目', '①項目', '②項目', '変更履歴の中の番号は付けない段落。'];
check('記号・番号を文字として入れる (入れ子・振り直し・続き・カナ・丸数字・記号の置き換え)',
      JSON.stringify(lb.slice(3, 3 + expectLabels.length)) === JSON.stringify(expectLabels), JSON.stringify(lb.slice(3, 3 + expectLabels.length)));
check('見出しスタイルに付いた自動番号も入れる', lb[1] === '1. はじめに' && lb.indexOf('2. 結論') >= 0, JSON.stringify([lb[1], lb[lb.length - 2]]));
check('表の中の番号も続きで入れる', JSON.stringify(listMs.blocks.find(b => b.type === 'table').rows) === JSON.stringify([['③セル']]),
      JSON.stringify(listMs.blocks.find(b => b.type === 'table').rows));
const bunseki = listMs.blocks.find(b => b.text === '2. 分析手法');
check('番号を入れても注番号・飾りの位置が合う', bunseki.refs[0].pos === '2. 分析手法'.length && bunseki.text.substring(bunseki.fmt[0].start, bunseki.fmt[0].end) === '手法',
      JSON.stringify([bunseki.refs, bunseki.fmt]));
const listBuilt = buildItems(listMs, prof);
const lr = x => listBuilt.items.find(it => it.text.indexOf(x) >= 0);
check('箇条書きは「箇条書き」の種類 (番号付きでも見出しにしない)', lr('データの収集').role === 'list' && lr('りんご').role === 'list' && lr('①項目').role === 'list',
      JSON.stringify(listBuilt.items.map(it => it.role + ':' + it.text)));
check('箇条書きには段落頭の全角スペースを付けない', lr('りんご').text === '• りんご' && lr('データの収集').text === '1. データの収集');
check('番号付きの見出しは見出しとして整える', lr('はじめに').role === 'h1' && lr('はじめに').text === '1．はじめに' && lr('結論').text === '2．結論',
      JSON.stringify([lr('はじめに'), lr('結論')].map(x => x.role + ':' + x.text)));
check('箇条書きのスタイルは名前から推測、なければ本文', initialStyleMap(prof, names.concat(['【11_箇条書き】9pt'])).list === '【11_箇条書き】9pt' &&
      initialStyleMap(prof, names).list === initialStyleMap(prof, names).body);
check('番号の形式', formatListNumber(3, 'upperRoman') === 'III' && formatListNumber(28, 'lowerLetter') === 'bb' && formatListNumber(21, 'decimalEnclosedCircle') === '㉑' &&
      formatListNumber(12, 'japaneseCounting') === '十二' && formatListNumber(2, 'iroha') === 'ロ' && formatListNumber(5, 'decimalZero') === '05' &&
      formatListNumber(3, 'ideographTraditional') === '丙' && formatListNumber(102, 'ideographDigital') === '一〇二' && formatListNumber(22, 'ordinal') === '22nd');

// ---- 下線・取り消し線の線種 ----
console.log('underline types:');
const uStyles = `<?xml version="1.0"?><w:styles ${W}>
<w:style w:type="character" w:styleId="U1"><w:name w:val="一重下線"/><w:rPr><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="U2"><w:name w:val="点線に変更"/><w:basedOn w:val="U1"/><w:rPr><w:u w:val="dotted"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="U3"><w:name w:val="下線なしに変更"/><w:basedOn w:val="U1"/><w:rPr><w:u w:val="none"/></w:rPr></w:style>
</w:styles>`;
const uTypes = ['single', 'words', 'double', 'thick', 'dotted', 'dottedHeavy', 'dash', 'dashLongHeavy', 'dotDash', 'dashDotDotHeavy', 'wave', 'wavyHeavy', 'wavyDouble'];
const uDoc = `<?xml version="1.0"?><w:document ${W}><w:body><w:p>` +
  uTypes.map((u, i) => T('＿') + R('線' + i, `<w:u w:val="${u}"/>`)).join('') +
  T('＿') + R('取消', '<w:strike/>') + T('＿') + R('二重取消', '<w:dstrike/>') +
  T('＿') + R('継承', '<w:rStyle w:val="U2"/>') + T('＿') + R('消去', '<w:rStyle w:val="U3"/>') +
  T('＿') + R('直接で消す', '<w:rStyle w:val="U1"/><w:u w:val="none"/>') +
  `</w:p><w:sectPr/></w:body></w:document>`;
const uMs = readDocxParts(n => (n === 'word/document.xml' ? uDoc : n === 'word/styles.xml' ? uStyles : null));
const ub = uMs.blocks[0], ugot = {};
ub.fmt.forEach(f => { ugot[ub.text.substring(f.start, f.end)] = f.key; });
const uWant = { '線0': 'underline', '線1': 'underline', '線2': 'uDouble', '線3': 'uThick', '線4': 'uDotted', '線5': 'uDotted', '線6': 'uDash',
  '線7': 'uDash', '線8': 'uDotDash', '線9': 'uDotDotDash', '線10': 'uWave', '線11': 'uWave', '線12': 'uWavyDouble',
  '取消': 'strike', '二重取消': 'dstrike', '継承': 'uDotted' };
check('Word の下線の線種・取り消し線を読み分ける (太さ違いは同じ種類)', Object.keys(uWant).every(k => ugot[k] === uWant[k]), JSON.stringify(ugot));
check('スタイルの受け継ぎ: 後で指定した線種・「下線なし」で置き換わる', ugot['継承'] === 'uDotted' && ugot['消去'] === undefined && ugot['直接で消す'] === undefined,
      JSON.stringify(ugot));
check('線種の名前', comboLabel('uDotted') === '下点線' && comboLabel('italic+uWave') === 'イタリック＋下波線' && comboKey({ italic: true, uWave: true }) === 'italic+uWave' &&
      comboLabel('dstrike') === '二重取り消し線' && comboLabel('italic+uDouble') === 'イタリック＋下二重線', comboLabel('italic+uDouble'));
check('InDesign の線の種類の名前 (日本語版・英語版) から線種を決める',
      strokeKindOf('点線') === 'dotted' && strokeKindOf('日本式点線') === 'dotted' && strokeKindOf('Dotted') === 'dotted' &&
      strokeKindOf('破線 (3 と 2)') === 'dash' && strokeKindOf('Dashed (4 and 4)') === 'dash' && strokeKindOf('波線') === 'wave' &&
      strokeKindOf('Wavy') === 'wave' && strokeKindOf('細-細') === 'double' && strokeKindOf('Thin - Thin') === 'double' &&
      strokeKindOf('実線', 2) === 'thick' && strokeKindOf('実線', 0.5) === 'single' && strokeKindOf('Solid') === 'single' && strokeKindOf('') === 'single');
const uDescs = [
  { name: '下線', underline: true, uTypeName: '実線', uWeight: 0.5 },
  { name: '下点線', underline: true, uTypeName: '点線' },
  { name: 'アンダーライン波', underline: true, uTypeName: 'Wavy' },
  { name: '二重', underline: true, uTypeName: '細-細' },
  { name: '太線', underline: true, uTypeName: '実線', uWeight: 2 },
  { name: '取り消し', strike: true, sTypeName: '実線' },
  { name: '二重取り消し', strike: true, sTypeName: '細-細' },
  { name: '点線イタリック', underline: true, uTypeName: 'Dotted', fontStyle: 'Italic' }
].map(d => Object.assign({ fontStyle: '', underline: false, position: '', kenten: false, strike: false, ruby: false, skew: 0, uTypeName: '', uWeight: -1, sTypeName: '' }, d));
const ug = guessComboStyleNames(['underline', 'uDotted', 'uWave', 'uDouble', 'uThick', 'strike', 'dstrike', 'italic+uDotted', 'uDash'], uDescs);
check('線種ごとに文字スタイルを選ぶ (ふつうの下線に点線のスタイルを選ばない)',
      ug.underline === '下線' && ug.uDotted === '下点線' && ug.uWave === 'アンダーライン波' && ug.uDouble === '二重' && ug.uThick === '太線' &&
      ug.strike === '取り消し' && ug.dstrike === '二重取り消し' && ug['italic+uDotted'] === '点線イタリック' && !ug.uDash, JSON.stringify(ug));
check('その線種のスタイルがなければ、ふつうの下線・取り消し線のスタイルで代用',
      pickFmtStyleKey({ uDash: true }, { underline: 'x' }) === 'underline' && pickFmtStyleKey({ dstrike: true }, { strike: 's' }) === 'strike' &&
      pickFmtStyleKey({ uDash: true }, { uDash: 'd', underline: 'x' }) === 'uDash' && pickFmtStyleKey(spanFromKey('uWave'), { underline: 'x' }) === 'underline');

// ---- 表の中の飾り・二点鎖線・蛍光ペン ----
console.log('table formatting:');
const TC = body => `<w:tc>${body}</w:tc>`;
const tDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('表のある論文')}${P('１．はじめに', 'Heading1')}
<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/></w:tblGrid>
<w:tr>${TC('<w:p>' + R('場面', '<w:b/>') + '</w:p>')}${TC('<w:p>' + R('子どもの', '<w:b/>') + T('様子') + '</w:p>')}</w:tr>
<w:tr>${TC('<w:p>' + T('ユウキ：') + R('両手を', '<w:u w:val="single"/>') + T('上げる') + '</w:p><w:p>' + R('二段落目の点線', '<w:u w:val="dotted"/>') + '</w:p>')}
${TC('<w:p>' + R('跳びはねる', '<w:u w:val="dotDotDash"/>') + T('と') + R('寝そべる', '<w:u w:val="dotDash"/>') + R('Study 研究', '<w:i/>') + '</w:p>')}</w:tr>
</w:tbl>
<w:p>${T('本文の注')}${R('1)', '<w:vertAlign w:val="superscript"/><w:highlight w:val="yellow"/>')}${T('と')}${R('強調', '<w:highlight w:val="none"/>')}</w:p>
<w:sectPr/></w:body></w:document>`;
const tFiles = { 'word/document.xml': tDoc, 'word/styles.xml': stylesXml };
const tBuilt = buildItems(readDocxParts(n => (tFiles[n] !== undefined ? tFiles[n] : null)), prof);
const tItem = tBuilt.items.find(x => x.role === 'table');
const cellSeg = (r, c) => tItem.cellFmt[r][c].map(sp => comboKey(sp) + ':' + tItem.table.rows[r][c].substring(sp.start, sp.end));
check('表のセルの中の下線の線種 (二点鎖線・一点鎖線も区別)',
      JSON.stringify(cellSeg(1, 1)) === JSON.stringify(['uDotDotDash:跳びはねる', 'uDotDash:寝そべる', 'italic:Study ', 'italic+ja:研究']), JSON.stringify(cellSeg(1, 1)));
check('セルの中の2段落目の飾りも位置が合う', JSON.stringify(cellSeg(1, 0)) === JSON.stringify(['underline:両手を', 'uDotted:二段落目の点線']), JSON.stringify(cellSeg(1, 0)));
check('1行目のセル全体の太字は表の体裁に任せる (一部だけの太字は残す)', cellSeg(0, 0).length === 0 && JSON.stringify(cellSeg(0, 1)) === JSON.stringify(['bold:子どもの']),
      JSON.stringify([cellSeg(0, 0), cellSeg(0, 1)]));
const tCnt = countFmtCombos(tBuilt);
check('表の中の飾りも数に入れる', tCnt.uDotDotDash === 1 && tCnt.uDotDash === 1 && tCnt.uDotted === 1 && tCnt['sup+highlight'] === 1, JSON.stringify(tCnt));
check('蛍光ペン (「なし」は蛍光ペンにしない)', comboLabel('sup+highlight') === '上付き＋蛍光ペン' &&
      !tBuilt.items.find(x => x.role === 'body').fmt.some(f => f.highlight && !f.sup));
check('二点鎖線の線の名前', strokeKindOf('二点鎖線') === 'dotDotDash' && strokeKindOf('Dash Dot Dot') === 'dotDotDash' && strokeKindOf('一点鎖線') === 'dotDash' &&
      strokeKindOf('Dash Dot') === 'dotDash');
check('二点鎖線のスタイルがなければ 一点鎖線 → 下線 の順で代用',
      pickFmtStyleKey({ uDotDotDash: true }, { uDotDash: 'a', underline: 'b' }) === 'uDotDash' &&
      pickFmtStyleKey({ uDotDotDash: true }, { underline: 'b' }) === 'underline' && pickFmtStyleKey({ uDotDotDash: true }, { uDotDotDash: 'c', uDotDash: 'a' }) === 'uDotDotDash');

// ---- InDesign の正規表現の不具合 (「( )」で取り出した部分が空になる) でも動くか ----
console.log('regexp capture bug:');
function runPipeline() {
  const out = {};
  const m1 = readDocxParts(n => (files[n] !== undefined ? files[n] : null));
  const pr = learnProfile(oldParas);
  const b1 = buildItems(m1, pr);
  const fm = buildItems(readDocxParts(n => (fmtFiles[n] !== undefined ? fmtFiles[n] : null)), pr);
  const fnb = buildItems(readDocxParts(n => (fnFiles[n] !== undefined ? fnFiles[n] : null)), pr);
  textConversions(b1, pr).forEach(c => applyTextConversion(b1, c, pr));
  punctMismatches(b1, commaProf).forEach(c => unifyPunct(b1, c));
  out.profile = JSON.stringify([pr.styles, pr.variants, pr.headingDigits, pr.h1Sep, pr.h2Sep, pr.noteNumPad, pr.noteNumSep, pr.noteCont, pr.labels, pr.charPref]);
  out.items = JSON.stringify(b1.items.map(x => [x.role, x.text]));
  out.fmt = JSON.stringify(fm.items.map(x => [x.role, x.text, x.fmt]));
  out.fn = JSON.stringify([fnb.items.map(x => [x.role, x.text]), fnb.footnotes]);
  out.levels = JSON.stringify(m1.blocks.map(b => b.level));
  out.tables = JSON.stringify(buildItems(readDocxParts(n => (tFiles[n] !== undefined ? tFiles[n] : null)), pr).items.filter(x => x.role === 'table').map(x => x.cellFmt));
  out.lists = JSON.stringify(buildItems(readDocxParts(n => (listFiles[n] !== undefined ? listFiles[n] : null)), pr).items.map(x => [x.role, x.text]));
  if (process.env.KIYO_DOCX) out.real = JSON.stringify(buildItems(readDocxManuscript(fs.readFileSync(process.env.KIYO_DOCX).toString('latin1')), pr).items.map(x => [x.role, x.text]));
  return out;
}
const normalRun = runPipeline();
const origExec = RegExp.prototype.exec;
let buggyRun = null, buggyErr = null;
RegExp.prototype.exec = function (str) {
  const m = origExec.call(this, str);
  if (m) for (let q = 1; q < m.length; q++) m[q] = undefined;   // 取り出した部分をわざと空にする
  return m;
};
try { buggyRun = runPipeline(); } catch (e) { buggyErr = e; } finally { RegExp.prototype.exec = origExec; }
check('不具合のある環境でも止まらない', buggyErr === null, buggyErr && (buggyErr.stack || buggyErr.message));
if (buggyRun) {
  Object.keys(normalRun).forEach(k => check('不具合のある環境でも同じ結果: ' + k, buggyRun[k] === normalRun[k],
    k + ' が違う: ' + String(buggyRun[k]).slice(0, 200)));
}
check('見出しの番号の読み取り', JSON.stringify(readHeadingNumber('２．１　概観')) === JSON.stringify({ nums: ['２', '１'], numText: '２．１', sep: '　', punct: '', end: 4 }) &&
      readHeadingNumber('2020年の状況').sep === '' && readHeadingNumber('はじめに') === null && readHeadingNumber('1 . はじめに').end === 4,
      JSON.stringify(readHeadingNumber('２．１　概観')));
check('「2020年…」のような数字始まりの文は見出し番号として変えない', _normHeading('2020年の状況', 'h1', prof) === '2020年の状況');
check('括弧付きの番号の読み取り', JSON.stringify(readParenNumber('（\u20051\u2005）\t注', 0)) === JSON.stringify({ pad: '\u2005', digits: '1', after: '\t', end: 6 }) &&
      readParenNumber('（注）', 0) === null);

// ---- Word の数式 (OMML) ----
console.log('equations:');
const MR = (t, sty) => `<m:r>${sty ? `<m:rPr><m:sty m:val="${sty}"/></m:rPr>` : ''}<w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>${t}</m:t></m:r>`;
const SSUB = (e, s, sty) => `<m:sSub><m:sSubPr><m:ctrlPr/></m:sSubPr><m:e>${MR(e, sty)}</m:e><m:sub>${MR(s, sty)}</m:sub></m:sSub>`;
const OM = x => `<m:oMath>${x}</m:oMath>`;
const MW = W + ' xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const mathDoc = `<?xml version="1.0"?><w:document ${MW}><w:body>
${P('数式のある論文')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t xml:space="preserve">Let </w:t></w:r>${OM(SSUB('A', 'i0', 'p'))}<w:r><w:t xml:space="preserve"> be (the) allowances and </w:t></w:r>${OM(MR('λ', 'p') + MR('&gt;0', 'p'))}<w:r><w:t>.</w:t></w:r></w:p>
<w:p><m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>${OM(SSUB('A', 'i1', 'p') + MR('=', 'p') + SSUB('A', 'i0', 'p') + MR('-', 'p') + SSUB('E', 'i', 'p'))}</m:oMathPara></w:p>
<w:p><m:oMathPara>${OM(MR('x') + MR('=') + '<m:f><m:num>' + MR('a+b') + '</m:num><m:den>' + MR('c') + '</m:den></m:f>')}</m:oMathPara></w:p>
<w:p><m:oMathPara>${OM('<m:sSubSup><m:e>' + MR('L', 'p') + '</m:e><m:sub>' + MR('i', 'p') + '</m:sub><m:sup>' + MR('N', 'p') + '</m:sup></m:sSubSup>' +
  MR('=', 'p') + SSUB('p', 't', 'p') + MR('max{0,', 'p') + '<m:acc><m:accPr><m:chr m:val="̂"/></m:accPr><m:e>' + MR('E', 'p') + '</m:e></m:acc>' + MR('-', 'p') + MR('1}', 'p'))}</m:oMathPara></w:p>
<w:p><m:oMathPara>${OM('<m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr><m:sub>' + MR('t=1') + '</m:sub><m:sup>' + MR('T') + '</m:sup><m:e>' + MR('x') + '</m:e></m:nary>' +
  '<m:r><m:rPr><m:scr m:val="double-struck"/><m:sty m:val="p"/></m:rPr><m:t>E</m:t></m:r>' +
  '<m:r><m:rPr><m:nor/></m:rPr><m:t>Expected value</m:t></m:r>')}</m:oMathPara></w:p>
${P('本文の続きです。')}
<w:sectPr/></w:body></w:document>`;
const mathMs = readDocxManuscript(makeZip([['word/document.xml', mathDoc]]).toString('latin1'));
const mathBuilt = buildItems(mathMs, defaultProfile());
const mItems = mathBuilt.items;
const mText = it => unprotectMath(it.text);
const SP = ' ';
const inlineIt = mItems.find(it => /^Let /.test(mText(it)) || /Let /.test(mText(it)));
check('文中の数式が消えない', inlineIt && mText(inlineIt).indexOf('Let Ai0 be (the) allowances and λ' + SP + '>' + SP + '0.') >= 0, inlineIt && JSON.stringify(mText(inlineIt)));
const subSpan = inlineIt && inlineIt.fmt.find(f => f.sub);
const letIdx = inlineIt ? mText(inlineIt).indexOf('Ai0') : -1;
check('添字は下付き', subSpan && subSpan.start === letIdx + 1 && subSpan.end === letIdx + 3, JSON.stringify(inlineIt && inlineIt.fmt));
check('原稿で立体 (sty=p) の記号はイタリックにしない', inlineIt && !inlineIt.fmt.some(f => f.italic));
const mathRoles = mItems.filter(it => it.role === 'math');
check('別の行の数式は「数式 (別行)」', mathRoles.length === 4, mItems.map(i => i.role).join(','));
check('演算子の前後を四分アキにして、ハイフンはマイナスに', mathRoles[0] && mText(mathRoles[0]) === 'Ai1' + SP + '=' + SP + 'Ai0' + SP + '−' + SP + 'Ei', mathRoles[0] && JSON.stringify(mText(mathRoles[0])));
check('指定のない記号は Word と同じくイタリック', mathRoles[1] && mathRoles[1].fmt.some(f => f.italic && mText(mathRoles[1]).substring(f.start, f.end) === 'x'));
check('分数は「(分子)/分母」にして要仕上げ', mathRoles[1] && /\(a \+ b\)\/c$/.test(mText(mathRoles[1])) && mathRoles[1].mathComplex && mathRoles[1].mathComplex.length === 1,
      mathRoles[1] && JSON.stringify(mText(mathRoles[1])));
check('上付きと下付きが両方ある記号・ハット・max の前の空き', mathRoles[2] && mText(mathRoles[2]) === 'LiN' + SP + '=' + SP + 'pt max{0, Ê' + SP + '−' + SP + '1}',
      mathRoles[2] && JSON.stringify(mText(mathRoles[2])));
check('L の添字 i は下付き・N は上付き', mathRoles[2] && mathRoles[2].fmt.some(f => f.sub && f.start === 1 && f.end === 2) && mathRoles[2].fmt.some(f => f.sup && f.start === 2 && f.end === 3));
check('Σ の範囲は下付き・上付きで、別行なら要仕上げ。白抜きの E は 𝔼', mathRoles[3] && mText(mathRoles[3]).indexOf('∑t=1T x') === 0 &&
      mText(mathRoles[3]).indexOf('𝔼Expected value') > 0 && mathRoles[3].mathComplex && mathRoles[3].mathSpecial, mathRoles[3] && JSON.stringify(mText(mathRoles[3])));
const mc = countMath(mathBuilt);
check('数式の数を数える', mc.total === 6 && mc.display === 4 && mc.complex === 2, JSON.stringify(mc));
// 「半角括弧を全角に」でも数式の中の括弧は変えない
const convB = textConversions(mathBuilt, Object.assign(defaultProfile(), { charPref: { bracket: 'full' } })).find(c => c.kind === 'hanBracket');
check('数式の括弧は「半角括弧を全角に」の数に入れない', convB && convB.count === 2, JSON.stringify(convB));
applyTextConversion(mathBuilt, convB, defaultProfile());
check('数式の括弧は全角にならない (本文の括弧は全角になる)', /be （the） allowances/.test(mText(inlineIt)) && /\(a/.test(mText(mathRoles[1])) && /max\{0/.test(mText(mathRoles[2])));
const mSb = buildStoryText(mItems);
check('流し込む文字では数式の括弧が元に戻る', mSb.text.indexOf('') < 0 && mSb.text.indexOf('max{0,') > 0);
// Word で PDF にする式 (縦の分数・Σ のある別行の式) と、Word の数式の番号
check('本文の数式の数を数える (Word の OMaths と照らし合わせる)', mathMs.mathCount === 6, mathMs.mathCount);
check('PDF にする式は、縦の分数・Σ のある別行の式だけ (番号は本文の中の順番)',
      JSON.stringify(mItems.filter(it => it.mathPdfIdx).map(it => it.mathPdfIdx)) === JSON.stringify([[4], [6]]),
      JSON.stringify(mItems.filter(it => it.mathPdfIdx).map(it => it.mathPdfIdx)));
const numDoc = `<?xml version="1.0"?><w:document ${MW}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><m:oMathPara>${OM('<m:f><m:num>' + MR('a') + '</m:num><m:den>' + MR('b') + '</m:den></m:f>')}</m:oMathPara><w:r><w:tab/><w:t>(1)</w:t></w:r></w:p>
<w:p><w:r><w:t>本文</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`;
const numItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', numDoc]]).toString('latin1')), defaultProfile()).items;
check('式番号などの文字がある段落は PDF にしない (文字の式＋付箋)', !numItems.some(it => it.mathPdfIdx) && numItems.some(it => it.mathComplex));
const enConv = textConversions({ items: [{ role: 'body', text: 'This is an English paper (2020) with brackets [1].', refs: [] }] }, Object.assign(defaultProfile(), { charPref: { bracket: 'full' } }));
check('英文の原稿では「半角括弧を全角に」の初期値はオフ', enConv.find(c => c.kind === 'hanBracket').apply === false);

// ---- 題目などを入れる別の枠の見分け ----
console.log('front box:');
const FP = arr => arr.map(x => Object.assign({ level: 0, runs: null, style: '' }, typeof x === 'string' ? { text: x } : x));
const realFront = FP([{ text: '幼児期の遊びに関する研究', style: '01_タイトル' }, { text: '―保育者の関わりから―', style: '02_副題' },
  { text: '山田　花子', style: '03_著者名' }, { text: '要　　旨', style: '04_要旨見出し' },
  { text: '　本研究は幼児期の遊びについて調べたものである。', style: '05_要旨' }, { text: 'キーワード：遊び，保育者', style: '06_キーワード' }]);
const genericFront = FP(['幼児期の遊びに関する研究', '―保育者の関わりから―', '山田　花子', '○○大学教育学部']);
const captionBox = FP(['図1　調査の流れ', '出典：筆者作成']);
const sideBox = FP(['コラム', '短いメモ書きです', 'もう一行']);
const memoBox = FP(['注意書き']);
const bodyLike = FP(['論文の題目', '1．はじめに', '　本文です。']);
check('題目・要旨・キーワードのある枠は題目の枠', frontScore(realFront) >= FRONT_MIN_SCORE, frontScore(realFront));
check('スタイル名がふつうでも題目・副題・著者・所属がそろえば題目の枠', frontScore(genericFront) >= FRONT_MIN_SCORE, frontScore(genericFront));
check('図の題・出典の枠は題目の枠にしない', frontScore(captionBox) < 0, frontScore(captionBox));
check('短い囲み記事の枠は題目の枠にしない', frontScore(sideBox) < FRONT_MIN_SCORE, frontScore(sideBox));
check('1行だけの枠は題目の枠にしない', frontScore(memoBox) < 0, frontScore(memoBox));
check('見出しのある枠は題目の枠にしない', frontScore(bodyLike) < FRONT_MIN_SCORE, frontScore(bodyLike));
check('柱・キャプションのスタイルの枠は題目の枠にしない', frontScore(FP([{ text: '幼児期の遊び', style: '柱' }, '山田'])) < 0);

// ---- 見落としやすい飾り: 小さくした文字・囲み線・中国語のフォント・罫線で囲んだ段落 ----
console.log('small text / chinese fonts / borders:');
const WS = W;
const SR = (t, rpr) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const SPP = (runs, ppr) => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${runs}</w:p>`;
const BOX4 = '<w:pBdr><w:top w:val="single"/><w:left w:val="single"/><w:bottom w:val="single"/><w:right w:val="single"/></w:pBdr>';
const swStyles = `<?xml version="1.0"?><w:styles ${WS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:eastAsia="SimSun"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:rPr><w:sz w:val="28"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ZhQuote"><w:name w:val="中国語引用"/><w:basedOn w:val="a"/><w:rPr><w:rFonts w:eastAsia="PMingLiU"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="BoxPara"><w:name w:val="囲み段落"/><w:basedOn w:val="a"/><w:pPr>${BOX4}</w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="a"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Small"><w:name w:val="小さめ"/><w:rPr><w:sz w:val="16"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="HeiChar"><w:name w:val="黒体"/><w:rPr><w:rFonts w:eastAsia="SimHei"/></w:rPr></w:style>
</w:styles>`;
const swDoc = `<?xml version="1.0"?><w:document ${WS}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
${SPP(SR('本文の文字で、') + SR('ここだけ小さく', '<w:sz w:val="18"/>') + SR('した。') + SR('文字スタイルでも小さく', '<w:rStyle w:val="Small"/>') + SR('する。注', '') +
  '<w:r><w:rPr><w:vertAlign w:val="superscript"/><w:sz w:val="16"/></w:rPr><w:t>1</w:t></w:r>')}
${SPP(SR('全体を九ポイントにした段落です。', '<w:sz w:val="18"/>') + SR('そのなかの', '<w:sz w:val="18"/>'))}
${SPP(SR('簡体字の') + SR('们这个', '<w:rFonts w:ascii="SimSun" w:eastAsia="SimSun"/>') + SR('と、繁体字の') + SR('臺灣', '<w:rFonts w:eastAsia="PMingLiU"/>') +
  SR('と、文字スタイルの') + SR('黑体', '<w:rStyle w:val="HeiChar"/>') + SR('と、日本語の') + SR('明朝', '<w:rStyle w:val="HeiChar"/><w:rFonts w:eastAsia="ＭＳ 明朝"/>') + SR('です。'))}
${SPP(SR('段落スタイルが中国語のフォントの引用。'), '<w:pStyle w:val="ZhQuote"/>')}
${SPP(SR('囲み線の') + SR('文字', '<w:bdr w:val="single" w:sz="4"/>') + SR('です。'))}
${SPP(SR('変更履歴で大きさを変えた') + SR('文字', '<w:sz w:val="21"/><w:rPrChange w:id="1"><w:rPr><w:sz w:val="16"/></w:rPr></w:rPrChange>') + SR('です。'))}
${SPP(SR('罫線で囲んだ一段落目。'), BOX4)}${SPP(SR('罫線で囲んだ二段落目。'), '<w:pStyle w:val="BoxPara"/>')}
${SPP(SR('囲みの後の本文。'))}${SPP(SR('二つ目の囲み。'), BOX4)}
${SPP(SR('囲んだ見出し'), '<w:pStyle w:val="Heading1"/>' + BOX4)}
${SPP(SR('下の罫線だけの段落。'), '<w:pBdr><w:bottom w:val="single"/></w:pBdr>')}
<w:p><w:r><w:t>脚注付き</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>
<w:sectPr/></w:body></w:document>`;
const swFoot = `<?xml version="1.0"?><w:footnotes ${WS}><w:footnote w:id="2"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${SR('注の本文で、')}${SR('注の中で更に小さく', '<w:sz w:val="14"/>')}${SR('した。')}</w:p></w:footnote></w:footnotes>`;
const swMs = readDocxManuscript(makeZip([['word/document.xml', swDoc], ['word/styles.xml', swStyles], ['word/footnotes.xml', swFoot]]).toString('latin1'));
const swB = buildItems(swMs, prof);
const fx = (re) => swB.items.find(x => re.test(x.text));
const spansOf = (it, flag) => (it ? it.fmt : []).filter(f => f[flag]).map(f => it.text.substring(f.start, f.end));
const p1 = fx(/ここだけ小さく/);
check('段落の中で小さくした部分に「小さくした文字」(直接の指定・文字スタイルの指定)', JSON.stringify(spansOf(p1, 'small')) === JSON.stringify(['ここだけ小さく', '文字スタイルでも小さく']),
      JSON.stringify(p1 && p1.fmt));
check('上付きの注番号は「小さくした文字」にしない', !p1.fmt.some(f => f.small && f.sup));
check('段落全体を小さくした段落には印を付けない', spansOf(fx(/全体を九ポイント/), 'small').length === 0);
const fnS = swB.footnotes[0];
check('注は注の大きさが基準。注の中でさらに小さくした部分には印を付ける', fnS && JSON.stringify(fnS.fmt.filter(f => f.small).map(f => fnS.text.substring(f.start, f.end))) === JSON.stringify(['注の中で更に小さく']),
      JSON.stringify(fnS));
const zh = fx(/簡体字の/);
check('SimSun は簡体字、PMingLiU は繁体字、文字スタイルの SimHei も簡体字', JSON.stringify(spansOf(zh, 'zhHans')) === JSON.stringify(['们这个', '黑体']) &&
      JSON.stringify(spansOf(zh, 'zhHant')) === JSON.stringify(['臺灣']), JSON.stringify(zh && zh.fmt));
check('文字スタイルが中国語でも、直接 日本語のフォントにした所は印を付けない', !zh.fmt.some(f => (f.zhHans || f.zhHant) && zh.text.substring(f.start, f.end) === '明朝'));
check('文書の既定・標準のスタイルの SimSun (中国語版の Word のひな形) は数えない', spansOf(p1, 'zhHans').length === 0 && spansOf(zh, 'zhHans').indexOf('簡体字の') < 0);
check('段落スタイルが中国語のフォントなら、その段落に印を付ける', spansOf(fx(/段落スタイルが中国語/), 'zhHant').length === 1);
check('文字の囲み線', JSON.stringify(spansOf(fx(/囲み線の/), 'border')) === JSON.stringify(['文字']));
check('変更履歴の「変更前の書式」は読まない', spansOf(fx(/変更履歴で/), 'small').length === 0, JSON.stringify(fx(/変更履歴で/).fmt));
const bx = swB.items.map(x => x.role + (x.box ? '#' + x.box : '') + ':' + x.text);
const bxi = s => bx.findIndex(x => x.indexOf(s) >= 0);
check('罫線で囲んだ段落は「文字ボックス」。続いている囲みは1つ、離れた囲みは別', /^box#(\d+):/.test(bx[bxi('一段落目')]) &&
      bx[bxi('一段落目')].split(':')[0] === bx[bxi('二段落目')].split(':')[0] && bx[bxi('二つ目の囲み')].indexOf('box#') === 0 &&
      bx[bxi('二つ目の囲み')].split(':')[0] !== bx[bxi('一段落目')].split(':')[0] && swMs.pBoxCount === 2, bx.join(' / '));
check('見出しスタイルの段落・下の罫線だけの段落は囲みにしない', bx[bxi('囲んだ見出し')].indexOf('h1') === 0 && bx[bxi('下の罫線だけ')].indexOf('box') !== 0, bx.join(' / '));
const kc = kindCounts(countFmtCombos(swB));
check('見落としやすい飾りの数を数える', kc.small === 3 && kc.zhHans === 2 && kc.zhHant === 2 && kc.border === 1, JSON.stringify(kc));
const gs = guessComboStyleNames(['small', 'zhHans', 'zhHant', 'border'], [
  { name: '小文字', fontStyle: '', font: '' }, { name: '中国語（簡体）', fontStyle: '', font: 'Adobe Song Std' },
  { name: 'C_繁体', fontStyle: '', font: 'Adobe Ming Std' }, { name: '囲み文字', fontStyle: '', font: '' }, { name: 'イタリック', fontStyle: 'Italic', font: '' }]);
check('文字スタイルの名前・フォントから選ぶ', gs.small === '小文字' && gs.zhHans === '中国語（簡体）' && gs.zhHant === 'C_繁体' && gs.border === '囲み文字', JSON.stringify(gs));

// ---- ハングル (韓国語) ----
console.log('hangul:');
const koDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>対聯（</w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="Batang"/></w:rPr><w:t>대련</w:t></w:r><w:r><w:t>・テ）と、日本語のフォントのままの韓国 전통 가옥（</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>한옥</w:t></w:r><w:r><w:t>）。</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:rFonts w:eastAsia="Malgun Gothic"/></w:rPr><w:t>韓国語のフォントの漢字</w:t></w:r><w:r><w:t>です。</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>表の中の 서원 です</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:t>脚注</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p><w:sectPr/></w:body></w:document>`;
const koFoot = `<?xml version="1.0"?><w:footnotes ${W}><w:footnote w:id="2"><w:p><w:r><w:t>注の中の 종묘 も。</w:t></w:r></w:p></w:footnote></w:footnotes>`;
const koB = buildItems(readDocxManuscript(makeZip([['word/document.xml', koDoc], ['word/footnotes.xml', koFoot]]).toString('latin1')), prof);
const koP = koB.items.find(x => /対聯/.test(x.text));
const koSp = (text, fmt) => fmt.filter(f => f.ko).map(f => text.substring(f.start, f.end));
check('ハングルの文字には、フォントにかかわらず「ハングル」の印 (空白でつながった語はまとめて)', koP && JSON.stringify(koSp(koP.text, koP.fmt)) === JSON.stringify(['대련', '전통 가옥', '한옥']),
      JSON.stringify(koP && koP.fmt));
check('ハングルの太字は「ハングル＋太字」', koP.fmt.some(f => f.ko && f.bold && koP.text.substring(f.start, f.end) === '한옥'));
check('ハングルの前後の日本語・括弧には印を付けない', !koP.fmt.some(f => f.ko && /[（）・テ韓国]/.test(koP.text.substring(f.start, f.end))));
const koF = koB.items.find(x => /韓国語のフォント/.test(x.text));
check('韓国語のフォント (Malgun Gothic など) の部分にも印', koF && JSON.stringify(koSp(koF.text, koF.fmt)) === JSON.stringify(['韓国語のフォントの漢字']), JSON.stringify(koF && koF.fmt));
const koT = koB.items.find(x => x.role === 'table');
check('表の中・注の中のハングルにも印', koT && JSON.stringify(koSp(koT.table.rows[0][0], koT.cellFmt[0][0])) === JSON.stringify(['서원']) &&
      JSON.stringify(koSp(koB.footnotes[0].text, koB.footnotes[0].fmt)) === JSON.stringify(['종묘']), JSON.stringify([koT && koT.cellFmt, koB.footnotes]));
check('韓国語のフォントの名前', zhFontKind('Batang') === 'ko' && zhFontKind('맑은 고딕') === 'ko' && zhFontKind('ＭＳ 明朝') === null && zhFontKind('SimSun') === 'zhHans');
const koG = guessComboStyleNames(['ko'], [{ name: '欧文', fontStyle: '', font: 'Times New Roman' }, { name: 'C_韓国語', fontStyle: '', font: 'Adobe Myungjo Std' }]);
check('ハングル用の文字スタイルを、フォント・名前から選ぶ', koG.ko === 'C_韓国語', JSON.stringify(koG));

// ---- 明朝の本文の中のゴシック体 ----
console.log('gothic:');
const GR = (t, font) => `<w:r>${font ? `<w:rPr><w:rFonts w:eastAsia="${font}"/></w:rPr>` : ''}<w:t xml:space="preserve">${t}</w:t></w:r>`;
const gStyles = `<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="character" w:styleId="Goth"><w:name w:val="ゴシック強調"/><w:rPr><w:rFonts w:eastAsia="ＭＳ ゴシック"/></w:rPr></w:style></w:styles>`;
const gDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${GR('１．はじめに', 'BIZ UDPゴシック')}</w:p>
<w:p>${GR('第１条', 'BIZ UDPゴシック')}${GR('　この規程は、紀要に関して定める。本文の明朝の部分です。', 'BIZ UDP明朝 Medium')}</w:p>
<w:p>${GR('本文の中の', 'ＭＳ 明朝')}<w:r><w:rPr><w:rStyle w:val="Goth"/></w:rPr><w:t>文字スタイルのゴシック</w:t></w:r>${GR('と、', 'ＭＳ 明朝')}${GR('韓国語の文字', 'Malgun Gothic')}${GR('と、', 'ＭＳ 明朝')}${GR('メイリオ', 'メイリオ')}${GR('の部分。長い明朝の文章をここに続けます。', 'ＭＳ 明朝')}</w:p>
<w:sectPr/></w:body></w:document>`;
const gB = buildItems(readDocxManuscript(makeZip([['word/document.xml', gDoc], ['word/styles.xml', gStyles]]).toString('latin1')), prof);
const gSp = it => (it ? it.fmt : []).filter(f => f.gothic).map(f => it.text.substring(f.start, f.end));
const g1 = gB.items.find(x => /第１条/.test(x.text));
check('明朝の本文の中のゴシック体の部分に「ゴシック体」の印', JSON.stringify(gSp(g1)) === JSON.stringify(['第１条']), JSON.stringify(g1 && g1.fmt));
const g2 = gB.items.find(x => /本文の中の/.test(x.text));
check('文字スタイルのゴシック・メイリオにも印。韓国語のフォント (Malgun Gothic) はハングル扱い', JSON.stringify(gSp(g2)) === JSON.stringify(['文字スタイルのゴシック', 'メイリオ']) &&
      g2.fmt.some(f => f.ko && g2.text.substring(f.start, f.end) === '韓国語の文字'), JSON.stringify(g2 && g2.fmt));
check('見出し全体のゴシックは段落スタイルの役目なので印を付けない', gSp(gB.items.find(x => /はじめに/.test(x.text))).length === 0);
const allGothDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}<w:p>${GR('原稿全体がゴシック体の本文です。', 'ＭＳ Ｐゴシック')}</w:p><w:p>${GR('第１条', 'ＭＳ ゴシック')}${GR('　これもゴシック体の本文。', 'ＭＳ Ｐゴシック')}</w:p><w:sectPr/></w:body></w:document>`;
const agB = buildItems(readDocxManuscript(makeZip([['word/document.xml', allGothDoc]]).toString('latin1')), prof);
check('原稿全体がゴシック体なら、ゴシックはふつうの本文なので印を付けない', !agB.items.some(x => (x.fmt || []).some(f => f.gothic)), JSON.stringify(agB.items.map(x => x.fmt)));
const gG = guessComboStyleNames(['gothic', 'bold', 'gothic+bold'], [{ name: '太字', fontStyle: 'Regular', font: 'A-OTF 中ゴシックBBB Pr6N' }, { name: 'ゴチ', fontStyle: '', font: '小塚ゴシック Pr6N' }]);
check('ゴシック体の文字スタイルを、フォント・名前から選ぶ (ゴシックで作った「太字」も太字に選ばれる)', gG.gothic === 'ゴチ' && gG.bold === '太字', JSON.stringify(gG));

// ---- 結合したセルのある表・セルの頭の空の段落 ----
console.log('merged cells:');
const MTC = (t, pr) => `<w:tc>${pr ? `<w:tcPr>${pr}</w:tcPr>` : ''}<w:p></w:p>${t.split('|').map(x => `<w:p><w:r><w:t>${x}</w:t></w:r></w:p>`).join('')}</w:tc>`;
const mgDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:tbl><w:tblGrid><w:gridCol w:w="1000"/><w:gridCol w:w="1000"/><w:gridCol w:w="2000"/></w:tblGrid>
<w:tr>${MTC('経済活動', '<w:gridSpan w:val="2"/>')}${MTC('具体例')}</w:tr>
<w:tr>${MTC('Ⅰ', '<w:vMerge w:val="restart"/>')}${MTC('新田')}${MTC('商人の力')}</w:tr>
<w:tr>${MTC('', '<w:vMerge/>')}${MTC('株仲間')}${MTC('営業税|運上')}</w:tr>
<w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${MTC('右の二つ', '<w:gridSpan w:val="2"/>')}</w:tr>
</w:tbl><w:sectPr/></w:body></w:document>`;
const mgT = buildItems(readDocxManuscript(makeZip([['word/document.xml', mgDoc]]).toString('latin1')), prof).items.find(x => x.role === 'table');
check('結合したセルのある表も、列のそろった格子にする', mgT && mgT.table.rows.every(r => r.length === 3) &&
      JSON.stringify(mgT.table.rows) === JSON.stringify([['経済活動', '', '具体例'], ['Ⅰ', '新田', '商人の力'], ['', '株仲間', '営業税\r運上'], ['', '右の二つ', '']]),
      JSON.stringify(mgT && mgT.table.rows));
check('結合の一覧 (横・縦・行の前の空き)', mgT && JSON.stringify(mgT.table.merges) === JSON.stringify([{ r: 0, c: 0, rs: 1, cs: 2 }, { r: 1, c: 0, rs: 2, cs: 1 }, { r: 3, c: 1, rs: 1, cs: 2 }]),
      JSON.stringify(mgT && mgT.table.merges));
check('セルの頭の空の段落は除く', mgT && mgT.table.rows[0][0] === '経済活動');

// ---- 手で打った注 (本文の上付きの「1)」と「註」の欄) ----
console.log('manual notes:');
const mnDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>教科指導法</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>1)</w:t></w:r><w:r><w:t>では，面積は10m</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r><w:r><w:t>である</w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>と</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2)</w:t></w:r><w:r><w:t>。</w:t></w:r></w:p>
${P('1)意次の登用')}${P('註')}${P('1)社会科・公民科指導法')}${P('2)『べらぼう』NHK出版，2025年。')}<w:sectPr/></w:body></w:document>`;
const mnB = buildItems(readDocxManuscript(makeZip([['word/document.xml', mnDoc]]).toString('latin1')), prof);
const mnP = mnB.items.find(x => /教科指導法/.test(x.text));
const r1 = _noteRef(1, prof), r2 = _noteRef(2, prof);
check('本文の上付きの「1)」は、前回号の注番号の書き方 (両パーレンなど) にして上付き', mnP && mnP.text.indexOf('教科指導法' + r1 + 'では') >= 0 && mnP.text.indexOf('と' + r2 + '。') >= 0 &&
      mnP.fmt.some(f => f.sup && mnP.text.substring(f.start, f.end) === r1), JSON.stringify(mnP && [mnP.text, mnP.fmt]));
check('括弧のない上付きの数字 (m² など) はそのまま', mnP.text.indexOf('10m2') >= 0 && mnP.fmt.some(f => f.sup && mnP.text.substring(f.start, f.end) === '2'));
check('注番号の前後の飾りの位置もずれない', mnP.fmt.some(f => f.italic && mnP.text.substring(f.start, f.end) === 'と'), JSON.stringify(mnP.fmt));
check('本文の注番号として数える', mnP.refs.length === 2);
const mnNotes = mnB.items.filter(x => x.role === 'note').map(x => x.text);
check('「註」の欄の「1)」も、前回号の注の番号の書き方にする', mnNotes[0] === _noteNum(1, prof) + prof.noteNumSep + '社会科・公民科指導法' &&
      mnNotes[1].indexOf(_noteNum(2, prof) + prof.noteNumSep + '『べらぼう』') === 0, JSON.stringify(mnNotes));
check('上付きでない「1)意次の登用」(小見出しの番号) は変えない', mnB.items.some(x => x.text.indexOf('1)意次の登用') >= 0));

// ---- 座談会などの話し手の名前 ----
console.log('speakers:');
const spOld = [
  { text: '座談会　ベネズエラと日本', style: '題目' }, { text: '◆はじめに', style: '中見出し' },
  { text: '石井　こんばんは、皆様。今日はお集まりいただいて、ありがとうございます。', style: '本文', runs: [{ start: 0, end: 2, name: '話者' }] },
  { text: '　新開編集委員会の委員長を引き継がせていただきました石井と申します。', style: '本文' },
  { text: '宇野　中野区医師会会長をしています宇野です。', style: '本文', runs: [{ start: 0, end: 2, name: '話者' }] },
  { text: '　また、本日の座談会の手配をしてくださった板谷先生にも感謝申し上げます。', style: '本文' },
  { text: '板谷　よろしくお願いいたします。', style: '本文', runs: [{ start: 0, end: 2, name: '話者' }] },
  { text: '　ここからは板谷先生に司会をお願いしたいと思いますので、お願いします。', style: '本文' }
].map(x => Object.assign({ level: 0, runs: null }, x));
const spProf = learnProfile(spOld);
check('前回号の話し手の名前の文字スタイル・区切りを覚える (3か所以上)', spProf.charStyles.speaker === '話者' && spProf.speakerSep === '　' && spProf.speakerIndent === false,
      JSON.stringify([spProf.charStyles.speaker, spProf.speakerSep, spProf.speakerIndent]));
check('話し手の名前の段落を除いて本文の字下げを覚える', spProf.bodyIndent === true);
const spOldFont = spOld.map(x => x.runs ? Object.assign({}, x, { runs: null, leadFont: { font: 'A-OTF 中ゴシックBBB Pr6N\tMedium', rest: 'A-OTF リュウミン Pr6N\tR-KL', len: 2 } }) : x);
const spProf2 = learnProfile(spOldFont);
check('文字スタイルでなく書体を変えていた場合は、その書体を覚える', spProf2.charStyles.speaker === null && spProf2.speakerFont === 'A-OTF 中ゴシックBBB Pr6N\tMedium', JSON.stringify([spProf2.charStyles.speaker, spProf2.speakerFont]));
const spDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('ベネズエラ大使を迎えて')}${P('◆はじめに')}
${P('石井：こんばんは、皆様。今日はお集まりいただいて、ありがとうございます。')}${P('新開編集委員会の委員長を引き継がせていただきました石井と申します。')}
${P('宇野　中野区医師会会長をしています宇野です。本日はイシカワ大使に中野区医師会館までお越しいただき誠に光栄に存じます。')}
${P('石井　大使をお招きしてくださる手はずを整えてくれたのは板谷先生です。')}${P('宇野　よろしくお願いします。')}
${P('本研究は、日本の医療について述べる。')}<w:sectPr/></w:body></w:document>`;
const spItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', spDoc]]).toString('latin1')), spProf).items;
const spOf = s => spItems.find(x => x.text.indexOf(s) >= 0);
const spA = spOf('こんばんは'), spB = spOf('中野区医師会会長'), spC = spOf('引き継がせて');
check('話し手の名前に印を付け、区切りを前回号と同じ (「：」→全角の空白) にする', spA && spA.text.indexOf('石井　こんばんは') === 0 && JSON.stringify(spA.speaker) === JSON.stringify({ start: 0, len: 2 }) &&
      spB && spB.text.indexOf('宇野　') === 0 && spB.speaker, JSON.stringify([spA && spA.text.slice(0, 8), spA && spA.speaker, spB && spB.speaker]));
check('名前の段落は字下げせず、続きの段落は字下げする', spC && spC.text.charAt(0) === '　' && !spC.speaker && spA.text.charAt(0) !== '　', JSON.stringify(spC && spC.text.slice(0, 6)));
check('名前ではない段落・見出しには印を付けない', !spOf('本研究は').speaker && !spOf('はじめに').speaker);
const spSb = buildStoryText(spItems);
check('流し込むときに話し手の名前の文字スタイルを当てる', spSb.chars.filter(c => c.kind === 'speaker').map(c => spSb.text.substr(c.start, c.len)).join(',') === '石井,宇野,石井,宇野',
      spSb.chars.filter(c => c.kind === 'speaker').map(c => spSb.text.substr(c.start, c.len)).join(','));
const noSpItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', spDoc]]).toString('latin1')), prof).items;
check('前回号が座談会の形でなければ、名前の印は付けない', !noSpItems.some(x => x.speaker));
check('記号だけ・数字だけは名前にしない', matchSpeaker('◆　はじめに') === null && matchSpeaker('①　最初に') === null && matchSpeaker('石井') === null && matchSpeaker('石井　話す').name === '石井');

// ---- 一太郎などから変換した原稿の EQ フィールド (ルビ・縦中横) ----
console.log('EQ fields (ruby / tate-chu-yoko):');
const eq1 = parseEqField(' eq \\o\\al(\\s\\up 9(せつしよう),殺生)');
check('EQ のルビ (\\o\\al): 親文字とルビ', eq1.text === '殺生' && JSON.stringify(eq1.ruby) === JSON.stringify([{ start: 0, end: 2, text: 'せつしよう' }]), JSON.stringify(eq1));
const eq2 = parseEqField('EQ \\* jc2 \\* "Font:ＭＳ 明朝" \\* hps10 \\o\\ad(\\s\\up 9(かん),漢)');
check('Word のルビの形 (書式の指定付き・\\o\\ad) も読む', eq2.text === '漢' && eq2.ruby.length === 1 && eq2.ruby[0].text === 'かん', JSON.stringify(eq2));
const eq3 = parseEqField(' eq \\o(\\s\\do5(４),\\s\\do-5(９))');
check('上下に重ねた2桁の数字は、並べて縦中横', eq3.text === '４９' && JSON.stringify(eq3.tcy) === JSON.stringify([{ start: 0, end: 2 }]) && eq3.ruby.length === 0, JSON.stringify(eq3));
const eq4 = parseEqField(' eq \\o\\ac(\\s\\up 9(かっこ),\\(括弧\\))');
check('命令の中の \\( \\) は文字の括弧', eq4.text === '(括弧)' && eq4.ruby[0].text === 'かっこ', JSON.stringify(eq4));
const eq5 = parseEqField(' eq \\f(1,2)');
check('読み方の分からない命令でも文字は残す', eq5.text === '12' && eq5.other === 1, JSON.stringify(eq5));
const IT = (t, rpr) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}<w:instrText xml:space="preserve">${t}</w:instrText></w:r>`;
const FC = t => `<w:r><w:fldChar w:fldCharType="${t}"/></w:r>`;
const eqDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}
<w:p><w:r><w:t>馬琴の『</w:t></w:r>${FC('begin')}${IT(' eq \\o\\al(\\s\\up 9(')}${IT('せつしよう')}${IT('),')}${IT('殺生', '<w:b/>')}${IT(')')}${FC('end')}<w:r><w:t>石』は昭和</w:t></w:r>${FC('begin')}${IT(' eq \\o(\\s\\do5(４),\\s\\do-5(９))')}${FC('end')}<w:r><w:t>年。</w:t></w:r></w:p>
<w:p><w:r><w:t>結果のある</w:t></w:r>${FC('begin')}${IT(' EQ \\o\\ad(\\s\\up 9(かん),漢)')}${FC('separate')}<w:r><w:t>漢</w:t></w:r>${FC('end')}<w:r><w:t>字。</w:t></w:r></w:p>
<w:p><w:r><w:t>リンクの</w:t></w:r>${FC('begin')}${IT(' HYPERLINK "https://example.com" ')}${FC('separate')}<w:r><w:t>表示文字</w:t></w:r>${FC('end')}<w:r><w:t>です。</w:t></w:r></w:p>
<w:sectPr/></w:body></w:document>`;
const eqMs = readDocxManuscript(makeZip([['word/document.xml', eqDoc]]).toString('latin1'));
const eqItems = buildItems(eqMs, prof).items;
const eqP = eqItems.find(x => /馬琴/.test(x.text));
check('EQ のルビの親文字が消えない (命令が分かれていても)', eqP && /馬琴の『殺生石』は昭和４９年。$/.test(eqP.text), eqP && eqP.text);
const rb = eqP.fmt.find(f => f.ruby);
check('親文字にルビが付き、親文字の飾り (太字) も残る', rb && eqP.text.substring(rb.start, rb.end) === '殺生' && rb.ruby === 'せつしよう' &&
      eqP.fmt.some(f => f.bold && eqP.text.substring(f.start, f.end) === '殺生'), JSON.stringify(eqP.fmt));
check('2桁の数字に縦中横の飾り', eqP.fmt.some(f => f.tcy && eqP.text.substring(f.start, f.end) === '４９'), JSON.stringify(eqP.fmt));
const eqR = eqItems.find(x => /結果のある/.test(x.text));
check('表示される文字が入っている EQ フィールドは、二重にしない', eqR && /結果のある漢字。$/.test(eqR.text), eqR && eqR.text);
const lnk = eqItems.find(x => /リンクの/.test(x.text));
check('EQ 以外のフィールド (リンクなど) は、これまでどおり表示される文字だけ', lnk && /リンクの表示文字です。$/.test(lnk.text) && lnk.text.indexOf('HYPERLINK') < 0, lnk && lnk.text);
check('EQ のルビ・縦中横の数を数える', eqMs.eqStat.ruby === 1 && eqMs.eqStat.tcy === 1, JSON.stringify(eqMs.eqStat));
check('縦中横の文字スタイルを選ぶ', guessComboStyleNames(['tcy'], [{ name: '縦中横', fontStyle: '', font: '', tcy: true }, { name: '太字', fontStyle: 'Bold' }]).tcy === '縦中横');

// ---- 本文の段落に置いた文字ボックス (テキストボックス) ----
console.log('text boxes:');
const BOXW = W + ' xmlns:wps="wps" xmlns:wp="wp" xmlns:v="v" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
const boxRun = (paras) => {
  const inner = paras.map(t => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('');
  // Word は新しい形 (mc:Choice) と古い形 (mc:Fallback) の両方に同じ中身を入れる
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="1800000" cy="1800000"/><wps:wsp><wps:txbx><w:txbxContent>${inner}</w:txbxContent></wps:txbx></wps:wsp></wp:anchor></w:drawing></mc:Choice>` +
         `<mc:Fallback><w:pict><v:rect><v:textbox><w:txbxContent>${inner}</w:txbxContent></v:textbox></v:rect></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
};
const boxDoc = `<?xml version="1.0"?><w:document ${BOXW}><w:body>${P('ボックスのある論文')}${P('１．はじめに', 'Heading1')}
<w:p>${boxRun(['引用の一段落目。', '引用の二段落目。'])}<w:r><w:t>１、サバアの洪水の物語</w:t></w:r></w:p>
${P('　本文の段落です。')}
<w:p>${boxRun(['二つ目のボックス。'])}</w:p><w:p>${boxRun(['三つ目のボックス。'])}</w:p>
<w:p><w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r><w:t>古い形だけのボックス。</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r><w:r><w:t>　ボックスのある本文。</w:t></w:r></w:p>
<w:p><m:oMathPara><m:oMath><m:r><m:t>x=1</m:t></m:r></m:oMath></m:oMathPara></w:p>
${P('本文の続き。')}<w:sectPr/></w:body></w:document>`;
const boxMs = readDocxManuscript(makeZip([['word/document.xml', boxDoc]]).toString('latin1'));
const boxItems = buildItems(boxMs, prof).items;
const bseq = boxItems.map(x => x.role + (x.box ? '#' + x.box : '') + ':' + x.text.replace(/^　/, '')).filter(x => !/^blank:$/.test(x) || true);
const bi = s => bseq.findIndex(x => x.indexOf(s) >= 0);
check('文字ボックスの中身が消えない (互換用の重複は1回だけ)', bseq.filter(x => x.indexOf('引用の一段落目') >= 0).length === 1 && bi('二つ目のボックス') >= 0 &&
      bi('三つ目のボックス') >= 0 && bi('古い形だけのボックス') >= 0, bseq.join(' / '));
check('ボックスの中身は、付いている段落の直後に「文字ボックス」として入る', bi('サバアの洪水') >= 0 && bi('引用の一段落目') === bi('サバアの洪水') + 1 &&
      bseq[bi('引用の一段落目')].indexOf('box#1') === 0 && bseq[bi('引用の二段落目')].indexOf('box#1') === 0 && bi('ボックスのある本文') + 1 === bi('古い形だけのボックス'),
      bseq.join(' / '));
check('別々のボックスが続くときは空行で区切る', bseq[bi('二つ目のボックス') + 1] === 'blank:' && bi('三つ目のボックス') === bi('二つ目のボックス') + 2, bseq.join(' / '));
check('ボックスの数を数える', boxMs.boxCount === 4, boxMs.boxCount);
check('ボックスがあっても本文の数式の番号はずれない', boxMs.mathCount === 1);
check('ボックスの中身は前付けの判定を乱さない (題目・見出し)', boxItems[0].role === 'title' && boxItems.find(x => x.text.indexOf('はじめに') >= 0).role === 'h1');
// 番号で始まり段落全体が太字の長い見出し
const longH = `<?xml version="1.0"?><w:document ${W}><w:body>${P('題目')}${P('１．はじめに', 'Heading1')}${P('　本文です。')}
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>４、多神教徒によるクルアーンの否定と、審判の日に迷える者たちと彼らを迷わせた者たちとの間の対話（31−33）</w:t></w:r></w:p>
<w:p><w:r><w:t>４、ここは太字ではない長い段落なので見出しにはしない。番号で始まるが本文として扱うべき段落の例で、六十字を超える長さにしてあります</w:t></w:r></w:p><w:sectPr/></w:body></w:document>`;
const longItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', longH]]).toString('latin1')), prof).items;
check('番号で始まり段落全体が太字なら、長くても見出し (太字でなければ本文)', longItems.find(x => /多神教徒/.test(x.text)).role === 'h1' &&
      longItems.find(x => /太字ではない/.test(x.text)).role !== 'h1', longItems.map(x => x.role).join(','));

// ---- 英文の論文の紙面 (本文の枠が Abstract から始まる) ----
console.log('english layout:');
const enBody = FP([{ text: 'Abstract', style: 'Abstract' }, { text: 'This study reviews the system.', style: 'Abstract' },
  { text: 'Keywords: Emissions, Allowances', style: 'Abstract' }, { text: '1. Introduction', style: '大見出し' },
  { text: 'An emissions trading system places a price on emissions.', style: '本文' }, { text: '2. Method', style: '大見出し' },
  { text: 'Body text.', style: '本文' }, { text: 'References', style: '大見出し' }, { text: 'Smith (2020).', style: '文献本文' }]);
check('最初にある Abstract は「残す部分」にしない', preserveStart(enBody) === -1, preserveStart(enBody));
const jaBody = FP([{ text: '１．はじめに', style: '大見出し' }, { text: '　本文です。', style: '本文' }, { text: '参考文献', style: '文献見出し' },
  { text: '山田（2020）', style: '文献本文' }, { text: 'Abstract', style: '英文要旨タイトル' }, { text: 'This paper...', style: 'Abstract本文' }]);
check('本文の後ろにある英文要旨は、これまでどおり残す', preserveStart(jaBody) === 4, preserveStart(jaBody));
const enRoles = classifySequence(enBody);
check('Abstract から始まるテキストは、要旨の見出し・要旨・キーワード・見出しと判定 (題目にしない)',
      enRoles.slice(0, 4).join(',') === 'abstractTitle,abstract,keywords,h1', enRoles.join(','));
check('ゼロ幅スペース付きの「Abstract」も要旨の見出し', RE_ABS_TITLE.test(trimWS('Abstract​')));
const enFront = FP([{ text: 'Accounting and Disclosure', style: 'タイトル' }, { text: 'Beyond the Net Liability Approach', style: 'サブタイトル' }, { text: 'Haku Ryu', style: '著者名' }]);
const fset = frontRoleSet(enFront);
check('題目の枠に要旨がない紙面では、要旨・キーワードは本文の枠に入れる', fset.title && fset.author && !fset['abstract'] && !fset.keywords && !fset.abstractTitle, JSON.stringify(fset));
const enSplit = splitFrontItems({ items: [{ role: 'title', text: 'T' }, { role: 'author', text: 'A' }, { role: 'blank', forRole: 'abstractTitle', text: '' },
  { role: 'abstractTitle', text: 'Abstract' }, { role: 'abstract', text: 'x' }, { role: 'keywords', text: 'Keywords: y' }, { role: 'h1', text: '1. I' }] }, fset);
check('題目と著者だけ題目の枠へ、Abstract からは本文の枠へ', enSplit.front.items.map(i => i.role).join(',') === 'title,author' &&
      enSplit.body.items.map(i => i.role).join(',') === 'abstractTitle,abstract,keywords,h1',
      enSplit.front.items.map(i => i.role).join(',') + ' / ' + enSplit.body.items.map(i => i.role).join(','));
const jaFrontSet = frontRoleSet(realFront);
check('題目の枠に要旨・キーワードがある紙面では、これまでどおり題目の枠に入れる', jaFrontSet['abstract'] && jaFrontSet.keywords && jaFrontSet.abstractTitle, JSON.stringify(jaFrontSet));
const zwDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('An English Title')}${P('Haku Ryu')}${P('Abstract​')}${P('This study reviews the development.')}
${P('Keywords: Emissions, Allowances')}${P('')}${P('1. Introduction')}${P('An emissions trading system places a price.')}<w:sectPr/></w:body></w:document>`;
const zwItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', zwDoc]]).toString('latin1')), defaultProfile()).items.filter(i => i.role !== 'blank');
check('原稿の「Abstract」+ゼロ幅スペースも要旨の見出しと判定し、要旨・キーワードも正しく判定',
      zwItems.map(i => i.role).slice(0, 6).join(',') === 'title,author,abstractTitle,abstract,keywords,h1', zwItems.map(i => i.role).join(','));

// ---- 縦2段組: 足したページの枠 (マスターの1段の枠) を前回号の本文の枠にそろえる ----
console.log('columns:');
{
  const grab = name => src.match(new RegExp('(?:var [A-Z_]+ = [^;]*;\\n)*function ' + name + '\\([\\s\\S]*?\\n}\\n'))[0];
  const fnSrc = ['pickLayoutPage', 'copyFrameTo', 'frameCols', '_prefKey', 'matchFramePrefs', 'conformAutoFrame', 'fixSpanColumns', 'fitInlineGraphic'].map(grab).join('\n')
    + '\nvar FRAME_PREF_KEYS = ' + src.match(/var FRAME_PREF_KEYS = (\[[\s\S]*?\]);/)[1] + ';'
    + '\nvar GRID_SKIP = ' + src.match(/var GRID_SKIP = (\{[^}]*\});/)[1] + ';'
    + '\nvar NO_SPAN_ROLES = ' + src.match(/var NO_SPAN_ROLES = (\{[^}]*\});/)[1] + ';'
    + '\nvar _frameConformed = 0;';
  const CF = new Function('SpanColumnTypeOptions', 'StoryHorizontalOrVertical', 'FitOptions', fnSrc +
    '\nreturn { pickLayoutPage: pickLayoutPage, conformAutoFrame: conformAutoFrame, fixSpanColumns: fixSpanColumns, matchFramePrefs: matchFramePrefs, fitInlineGraphic: fitInlineGraphic };')(
    { SINGLE_COLUMN: 'single', SPAN_COLUMNS: 'span' }, { VERTICAL: 'v', HORIZONTAL: 'h' }, { CONTENT_TO_FRAME: 'c2f' });
  const story = { id: 1, containers: [] };
  Object.defineProperty(story, 'textContainers', { get: () => story.containers });
  let fid = 100;
  const mkPage = (id, off, side) => ({ id, documentOffset: off, side, isValid: true, parent: { constructor: { name: 'Spread' } }, bounds: [0, 0, 297, 210], frames: [],
    get textFrames() { return this.frames; } });
  const mkFrame = (page, gb, cols, st, grid) => {
    const f = { id: fid++, constructor: { name: 'TextFrame' }, parentPage: page, geometricBounds: gb, isValid: true, characters: { length: 0 },
      textFramePreferences: { textColumnCount: cols, textColumnGutter: 8, insetSpacing: [0, 0, 0, 0], verticalJustification: 'top' },
      gridData: Object.assign({ pointSize: 9, characterAki: 0 }, grid || {}),
      parentStory: st, nextTextFrame: null };
    Object.defineProperty(f.gridData, 'properties', { get() { const o = {}; for (const k in this) if (k !== 'properties') o[k] = this[k]; return o; }, enumerable: false });
    f.duplicate = (np) => { const g = mkFrame(np, f.geometricBounds.slice(), f.textFramePreferences.textColumnCount, { id: fid++, contents: 'x' }, f.gridData); np.frames.push(g); return g; };
    f.remove = () => {};
    page.frames.push(f);
    return f;
  };
  // 前回号: 1つの枠が2段 (縦組のフレームグリッド 2C)
  const p1 = mkPage(1, 0, 'right'), p2 = mkPage(2, 1, 'left'), p3 = mkPage(3, 2, 'right');
  const f1 = mkFrame(p1, [20, 15, 280, 195], 2, story, { pointSize: 9.5 }), f2 = mkFrame(p2, [20, 15, 280, 195], 2, story, { pointSize: 9.5 });
  story.containers.push(f1, f2);
  // 足したページ: マスターの主テキストフレームは1段 (グリッドも違う)
  const auto = mkFrame(p3, [25, 20, 270, 190], 1, story, { pointSize: 9 });
  story.containers.push(auto);
  const r1 = CF.conformAutoFrame(auto, story, p3);
  check('マスターの1段の枠を、前回号の本文の2段の枠にそろえる', r1 !== null && r1.length === 0 && auto.textFramePreferences.textColumnCount === 2 &&
        auto.gridData.pointSize === 9.5 && auto.geometricBounds.join(',') === '20,15,280,195', JSON.stringify([r1, auto.textFramePreferences, auto.gridData.pointSize, auto.geometricBounds]));
  check('段組が同じならマスターの枠のまま', CF.conformAutoFrame(auto, story, p3) === null);
  // 前回号では段ごとに枠が分かれている (上段・下段) → マスターの1つの枠を上段にして、下段を写してつなぐ
  const st2 = { id: 2, containers: [] };
  Object.defineProperty(st2, 'textContainers', { get: () => st2.containers });
  const q1 = mkPage(11, 0, 'right'), q2 = mkPage(12, 1, 'left');
  const up = mkFrame(q1, [20, 15, 145, 195], 1, st2), lo = mkFrame(q1, [155, 15, 280, 195], 1, st2);
  st2.containers.push(up, lo);
  const a2 = mkFrame(q2, [20, 15, 280, 195], 1, st2);
  st2.containers.push(a2);
  const r2 = CF.conformAutoFrame(a2, st2, q2);
  check('前回号が段ごとの枠なら、マスターの枠を上段にし、下段の枠を写してつなぐ', r2 && r2.length === 1 && a2.geometricBounds.join(',') === '20,15,145,195' &&
        a2.nextTextFrame === r2[0] && r2[0].geometricBounds.join(',') === '155,15,280,195', JSON.stringify([a2.geometricBounds, r2 && r2.map(f => f.geometricBounds)]));
  // 段抜きの本文スタイル
  const paras = [{}, {}, {}, {}];
  const sStory = { textContainers: [f1], paragraphs: paras };
  const rep = [];
  const nFix = CF.fixSpanColumns(sStory, [{ role: 'title' }, { role: 'body' }, { role: 'body' }, { role: 'note' }], ['題目', '本文', '本文', '注'],
    { '題目': { spanColumnType: 'span' }, '本文': { spanColumnType: 'span' }, '注': { spanColumnType: 'single' } }, { defaultStyle: null }, rep);
  check('段組の枠で本文のスタイルが段抜きなら、本文の段落だけ段抜きをやめる (題目はそのまま)', nFix === 2 && paras[0].spanColumnType === undefined &&
        paras[1].spanColumnType === 'single' && paras[3].spanColumnType === undefined && rep.length === 1 && /本文/.test(rep[0]), JSON.stringify([nFix, paras, rep]));
  const n1 = CF.fixSpanColumns({ textContainers: [{ textFramePreferences: { textColumnCount: 1 } }], paragraphs: [{}] }, [{ role: 'body' }], ['本文'], { '本文': { spanColumnType: 'span' } }, {}, []);
  check('1段の枠では何もしない', n1 === 0);
  // 縦組の図は1段の高さに収める
  let fitted = null;
  const vtf = { geometricBounds: [0, 0, 260, 180], textFramePreferences: { textColumnCount: 2, textColumnGutter: 10, insetSpacing: [0, 0, 0, 0] },
    parentStory: { storyPreferences: { storyOrientation: 'v' } } };
  const rect = { geometricBounds: [0, 0, 200, 100], fit: () => { fitted = rect.geometricBounds; } };
  CF.fitInlineGraphic(rect, { parentTextFrames: [vtf] });
  check('縦組2段の図は、1段の高さ (行の長さ) に収める', fitted && Math.abs((fitted[2] - fitted[0]) - 125) < 0.01, JSON.stringify(fitted));
}

// ---- 図 (EMF) として貼られた表を、表に組み直す ----
console.log('EMF tables:');
{
  // 架空の EMF を作る: cells = [[x0, y0, x1, y1, '文字', clip|null]]。clip があれば SAVEDC→切り抜き→文字→RESTOREDC
  const rec = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32LE(type, 0); b.writeUInt32LE(8 + body.length, 4); body.copy(b, 8); return b; };
  const i32 = (...v) => { const b = Buffer.alloc(4 * v.length); v.forEach((x, k) => b.writeInt32LE(x, 4 * k)); return b; };
  const textRec = (x0, y0, x1, y1, s) => {
    const str = Buffer.from(s, 'utf16le'), pad = Buffer.alloc((4 - str.length % 4) % 4);
    const body = Buffer.concat([i32(x0, y0, x1, y1), i32(1, 0, 0), i32(x0, y0), i32(s.length, 76, 0), i32(x0, y0, x1, y1), i32(0), str, pad]);
    return rec(84, body);
  };
  const makeEmf = (cells) => {
    const hdr = Buffer.alloc(88); hdr.writeUInt32LE(1, 0); hdr.writeUInt32LE(88, 4); hdr.write(' EMF', 40, 'latin1');
    const parts = [hdr];
    for (const [x0, y0, x1, y1, s, clip] of cells) {
      if (clip) parts.push(rec(33, Buffer.alloc(0)), rec(30, i32(...clip)));
      parts.push(textRec(x0, y0, x1, y1, s));
      if (clip) parts.push(rec(34, i32(-1)));
    }
    parts.push(rec(14, i32(0, 0, 0)));
    return Buffer.concat(parts);
  };
  // Excel から図として貼った表 (セルごとに切り抜きがある)。1列目の「関心」は縦に3行の結合。上に単位、下に注
  const C = (x0, x1, y0, y1, s, cl) => [x0, y0, x1, y1, s, cl];
  const xl = makeEmf([
    C(300, 360, 2, 16, '人数（％）', [1, 1, 400, 18]),
    C(5, 40, 22, 36, '要因', [1, 20, 80, 40]), C(110, 150, 22, 36, '回答', [81, 20, 200, 40]), C(230, 260, 22, 36, '全体', [201, 20, 300, 40]), C(320, 350, 22, 36, '男性', [301, 20, 400, 40]),
    C(5, 40, 82, 96, '関心', [1, 41, 80, 139]),
    C(90, 170, 42, 56, 'まったくない', [81, 41, 200, 72]), C(230, 250, 42, 56, '12', [201, 41, 300, 72]), C(225, 260, 57, 71, '（4.0）', [201, 41, 300, 72]), C(320, 340, 42, 56, '5', [301, 41, 400, 72]),
    C(90, 170, 74, 88, 'ややある', [81, 73, 200, 105]), C(230, 250, 74, 88, '30', [201, 73, 300, 105]), C(320, 340, 74, 88, '15', [301, 73, 400, 105]),
    C(90, 170, 107, 121, '非常にある', [81, 106, 200, 139]), C(230, 250, 107, 121, '8', [201, 106, 300, 139]), C(320, 340, 107, 121, '3', [301, 106, 400, 139]),
    C(5, 300, 142, 156, '注：架空の数字。', [1, 140, 400, 158]), C(5, 200, 160, 174, '複数回答。', [1, 159, 400, 176]),
  ]);
  const t1 = emfToTable(xl.toString('latin1'));
  check('セルの切り抜きから行・列を割り出す (2行に分かれた数字はつなぐ)', t1 && t1.rows.length === 4 && t1.rows[0].join('|') === '要因|回答|全体|男性' &&
        t1.rows[1].join('|') === '関心|まったくない|12（4.0）|5' && t1.rows[3].join('|') === '|非常にある|8|3', JSON.stringify(t1 && t1.rows));
  check('縦に結合したセル (関心) を結合にする', t1 && JSON.stringify(t1.merges) === '[{"r":1,"c":0,"rs":3,"cs":1}]', JSON.stringify(t1 && t1.merges));
  check('表の上の単位と表の下の注は、表から出す', t1 && t1.unit === '人数（％）' && t1.notes.join('/') === '注：架空の数字。/複数回答。', JSON.stringify(t1 && [t1.unit, t1.notes]));
  // 切り抜きのない EMF (文字の位置だけ): 文字の並びから列を割り出す
  const plain = makeEmf([
    C(5, 60, 5, 19, 'カテゴリー', null), C(150, 180, 5, 19, '人数', null), C(220, 235, 5, 19, '％', null),
    C(5, 120, 25, 39, 'デザイン・色', null), C(160, 180, 25, 39, '87', null), C(215, 240, 25, 39, '44.2', null),
    C(5, 140, 45, 59, 'サイズ・ゆとり', null), C(160, 180, 45, 59, '69', null), C(220, 240, 45, 59, '35', null),
    C(5, 90, 65, 79, '価格', null), C(165, 180, 65, 79, '3', null), C(220, 240, 65, 79, '1.5', null),
  ]);
  const t2 = emfToTable(plain.toString('latin1'));
  check('切り抜きのない EMF でも、文字の位置から列を割り出す', t2 && t2.rows.map(r => r.join('|')).join('/') === 'カテゴリー|人数|％/デザイン・色|87|44.2/サイズ・ゆとり|69|35/価格|3|1.5',
        JSON.stringify(t2 && t2.rows));
  check('表の形でない EMF (文字が1列だけ) は表にしない', emfToTable(makeEmf([C(5, 60, 5, 19, 'グラフの題', null), C(5, 60, 25, 39, '凡例', null), C(5, 60, 45, 59, 'メモ', null), C(5, 60, 65, 79, '軸', null)]).toString('latin1')) === null);
  check('EMF でないものは表にしない', emfToTable('GIF89a' + 'x'.repeat(200)) === null);
  // 表題の文字ボックスと EMF の画像をまとめた図形 (Word の「グループ化」)
  const GW = W + ' xmlns:wps="wps" xmlns:wp="wp" xmlns:wpg="wpg" xmlns:pic="pic" xmlns:v="v"';
  const group = (cap, rid) => `<w:r><mc:AlternateContent><mc:Choice Requires="wpg"><w:drawing><wp:anchor><wpg:wgp><wps:wsp><wps:txbx><w:txbxContent><w:p><w:r><w:t>${cap}</w:t></w:r></w:p></w:txbxContent></wps:txbx></wps:wsp>` +
    `<pic:pic><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></wpg:wgp></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:group><v:shape><v:imagedata r:id="${rid}"/></v:shape></v:group></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
  const gDoc = `<?xml version="1.0"?><w:document ${GW}><w:body>${P('表のある論文')}${P('１．結果', 'Heading1')}
<w:p><w:r><w:t>　結果は表1のとおりである。</w:t></w:r>${group('表１　関心の分布', 'rId5')}${group('図１　グラフ', 'rId6')}</w:p>${P('　本文の続き。')}<w:sectPr/></w:body></w:document>`;
  const gRels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.emf"/><Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.emf"/></Relationships>`;
  const gMs = readDocxManuscript(makeZip([['word/document.xml', gDoc], ['word/_rels/document.xml.rels', gRels], ['word/media/image1.emf', xl], ['word/media/image2.emf', plain]]).toString('latin1'));
  const gItems = buildItems(gMs, defaultProfile()).items.filter(i => i.role !== 'blank');
  const gseq = gItems.map(i => i.role + ':' + (i.role === 'table' ? i.table.rows.length + 'x' + i.table.rows[0].length : i.role === 'figure' ? i.image : i.text.replace(/^　/, '')));
  check('表題の文字ボックス＋EMF の表 → 表題・単位・表・注になる (文字ボックスにしない)', gseq.join(' / ').indexOf('body:結果は表1のとおりである。 / figCaption:表１　関心の分布 / figSource:人数（％） / table:4x4 / figSource:注：架空の数字。 / figSource:複数回答。') >= 0, gseq.join(' / '));
  check('「図」の表題の図形は、画像を図として入れ、表題は図の下', gseq.join(' / ').indexOf('figure:rId6 / figCaption:図１　グラフ / body:本文の続き。') >= 0, gseq.join(' / '));
  check('表に組み直した数を数え、文字ボックスとしては数えない', gMs.emfTables === 1 && gMs.boxCount === 0, JSON.stringify([gMs.emfTables, gMs.boxCount]));
  const gTab = gItems.find(i => i.role === 'table').table;
  check('組み直した表は結合と列幅の比率も持つ', gTab.merges.length === 1 && gTab.widths.length === 4, JSON.stringify([gTab.merges, gTab.widths]));
}

// ---- Mac の Word の図 (EMF の中の PDF)・文字のある段落に浮かせた画像・巻末の長い表 ----
console.log('EMF pdf / anchored images / long tables:');
{
  const rec = (type, body) => { const b = Buffer.alloc(8 + body.length); b.writeUInt32LE(type, 0); b.writeUInt32LE(8 + body.length, 4); body.copy(b, 8); return b; };
  const hdr = Buffer.alloc(88); hdr.writeUInt32LE(1, 0); hdr.writeUInt32LE(88, 4); hdr.write(' EMF', 40, 'latin1');
  const pdfText = '%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n';
  let payload = Buffer.concat([Buffer.from('GDIC', 'latin1'), Buffer.alloc(40), Buffer.from(pdfText, 'latin1')]);
  payload = Buffer.concat([payload, Buffer.alloc((4 - payload.length % 4) % 4)]);
  const lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(payload.length, 0);
  const emfPdf = Buffer.concat([hdr, rec(70, Buffer.concat([lenBuf, payload])), rec(14, Buffer.alloc(12))]);
  const got = emfEmbeddedPdf(emfPdf.toString('latin1'));
  check('EMF の中に入っている PDF を取り出す (Mac の Word の図)', got === pdfText, JSON.stringify(got));
  check('PDF の入っていない EMF では null', emfEmbeddedPdf(Buffer.concat([hdr, rec(14, Buffer.alloc(12))]).toString('latin1')) === null);
  // 表題の段落に浮かせて置いた画像 (wp:anchor) → 表題の直後に図として入る。文字のない段落の画像はこれまでどおり
  const AW = W + ' xmlns:wp="wp" xmlns:pic="pic"';
  const pic = (rid, anchor) => `<w:r><w:drawing><wp:${anchor ? 'anchor' : 'inline'}><pic:pic><pic:blipFill><a:blip r:embed="${rid}"/></pic:blipFill></pic:pic></wp:${anchor ? 'anchor' : 'inline'}></w:drawing></w:r>`;
  const aDoc = `<?xml version="1.0"?><w:document ${AW}><w:body>${P('和製英語の研究動向')}${P('1969 年から 2025 年までの論文を対象として')}${P('山田太郎')}${P('１．序論', 'Heading1')}${P('　本文です。')}
<w:p><w:r><w:t>表 1：年代別の論文数</w:t></w:r></w:p><w:p>${pic('rId1', false)}</w:p>${P('表 1 から次に指摘できるのは、紀要の論文が多いことである。')}
<w:p>${pic('rId2', true)}<w:r><w:t>表 2：内容別の論文数</w:t></w:r></w:p>${P('　本文の続き。')}<w:sectPr/></w:body></w:document>`;
  const aRels = `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.emf"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.emf"/></Relationships>`;
  const aItems = buildItems(readDocxManuscript(makeZip([['word/document.xml', aDoc], ['word/_rels/document.xml.rels', aRels]]).toString('latin1')), defaultProfile()).items.filter(i => i.role !== 'blank');
  const aseq = aItems.map(i => i.role + ':' + (i.role === 'figure' ? i.image : i.text.replace(/^　/, '')));
  check('文字のある段落に浮かせて置いた画像も、その段落の直後に図として入る', aseq.join(' / ').indexOf('figCaption:表 2：内容別の論文数 / figure:rId2 / body:本文の続き。') >= 0 &&
        aseq.join(' / ').indexOf('figCaption:表 1：年代別の論文数 / figure:rId1') >= 0, aseq.join(' / '));
  check('「表 1 から次に指摘できるのは…」は表題ではなく本文', aseq.indexOf('body:表 1 から次に指摘できるのは、紀要の論文が多いことである。') >= 0, aseq.join(' / '));
  check('題目の次の「1969 年から…」は副題 (見出しにせず、「1969．年」にも変えない)', aseq[1] === 'subtitle:1969 年から 2025 年までの論文を対象として' && aseq[2] === 'author:山田太郎', aseq.join(' / '));
  check('「1969 年から」「3 名が」のような数と単位で始まる行は見出しにしない', headingDepthByText('1969 年から 2025 年まで') === 0 && headingDepthByText('3 名が回答した') === 0 && headingDepthByText('2　方法') === 1);
  // 何ページにもまたがる表の続きの枠: 文字はなくても表の行が入っていれば「空」ではない
  const fhSrc = ['frameHasContent', 'frameHasTableRows'].map(n => src.match(new RegExp('function ' + n + '\\([\\s\\S]*?\\n}\\n'))[0]).join('\n');
  const FH = new Function(fhSrc + '\nreturn { frameHasContent: frameHasContent };')();
  const frA = { id: 1 }, frB = { id: 2 }, frC = { id: 3 };
  const row = fr => ({ cells: [{ insertionPoints: [{ parentTextFrames: fr ? [fr] : [] }] }] });
  const stT = { tables: [{ rows: [row(frA), row(frA), row(frB), row(null)] }] };
  [frA, frB, frC].forEach(f => { f.parentStory = stT; f.characters = { length: f === frA ? 5 : 0 }; });
  check('表の続きだけが入った枠は空とみなさない (ページの追加を止めない・ページを消さない)', FH.frameHasContent(frA) && FH.frameHasContent(frB) && !FH.frameHasContent(frC));
}

// ---- 番号の形による見出しの階層・原稿の空行 ----
console.log('heading levels by numbering / blank lines:');
{
  const hDoc = `<?xml version="1.0"?><w:document ${W}><w:body>${P('見出しの階層の論文')}${P('山田太郎')}
${P('1．はじめに')}${P('　本文。')}${P('')}${P('　空行のあとの本文。')}
${P('2．方法')}${P('')}${P('　見出しの直後の空行は入れない。')}${P('2 -1　対象者')}${P('　本文。')}${P('（1）調査の手順')}${P('　本文。')}${P('（2）分析')}${P('　本文。')}
${P('　次の3つである。')}${P('1．デザイン')}${P('2．サイズ')}${P('3．価格')}${P('　以上である。')}
${P('（1）東京')}${P('（2）大阪')}${P('　本文。')}
${P('3．結果')}${P('　本文。')}${P('①まとめ')}${P('　本文。')}${P('ア．補足')}${P('　本文。')}<w:sectPr/></w:body></w:document>`;
  const hb = buildItems(readDocxManuscript(makeZip([['word/document.xml', hDoc]]).toString('latin1')), defaultProfile());
  const hs = hb.items.filter(i => i.role !== 'blank' || i.wordBlank).map(i => i.role + ':' + i.text.replace(/^　/, ''));
  const R = t => (hs.find(x => x.indexOf(':' + t) >= 0) || '').split(':')[0];
  check('「1．」の下の「2 -1」は中見出し、その下の「（1）」は小見出し', R('1．はじめに') === 'h1' && R('2 -1　対象者') === 'h2' && R('（1）調査の手順') === 'h3' && R('（2）分析') === 'h3', hs.join(' / '));
  check('「2 -1」の番号は書き換えない (「2．-1」にしない)', hs.indexOf('h2:2 -1　対象者') >= 0, hs.join(' / '));
  check('次の大見出しのあとの「①」は、そのすぐ下の階層 (中見出し)、「ア．」はその下', R('3．結果') === 'h1' && R('①まとめ') === 'h2' && R('ア．補足') === 'h3', hs.join(' / '));
  check('「1．」「2．」「3．」と本文をはさまずに並べた列挙は見出しにしない', R('1．デザイン') === 'body' && R('2．サイズ') === 'body' && R('3．価格') === 'body', hs.join(' / '));
  check('「（1）」「（2）」と並べた列挙も見出しにしない', R('（1）東京') === 'body' && R('（2）大阪') === 'body', hs.join(' / '));
  check('本文の中の原稿の空行は空行として入れる (見出しの直後の空行は入れない)', hs.join(' / ').indexOf('body:本文。 / blank: / body:空行のあとの本文。') >= 0 &&
        hs.join(' / ').indexOf('h1:2．方法 / body:見出しの直後の空行は入れない。') >= 0 && hb.wordBlanks === 1, hs.join(' / ') + ' / ' + hb.wordBlanks);
  check('見出しの番号の値を読む', headingNumValue('2 -3　統計', 'hy') === 3 && headingNumValue('（12）x', 'par') === 12 && headingNumValue('③東京', 'cir') === 3 &&
        headingNumValue('イ．方法', 'kana') === 2 && headingNumValue('Ⅳ．考察', 'rom') === 4);
  check('「10-20 名」のような範囲は見出しにしない', headingDepthByText('10-20 名が回答') === 0 && headingDepthByText('1-2．方法') === 2);
}

// ---- すべての見出しに Word の「見出し 1」が付いた原稿 ----
console.log('headings all styled Heading 1:');
{
  const H1S = `<?xml version="1.0"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`;
  const hd = `<?xml version="1.0"?><w:document ${W}><w:body>${P('ある町の死亡統計')}${P('山田太郎')}
${P('1．緒言', '1')}${P('　本文。')}${P('2．方法', '1')}${P('　本文。')}${P('2.1　対象と資料', '1')}${P('　本文。')}${P('2.2　全国との比較', '1')}${P('　本文。')}
${P('3．結果', '1')}${P('　本文。')}${P('謝辞', '1')}${P('　本文。')}<w:sectPr/></w:body></w:document>`;
  const hi = buildItems(readDocxManuscript(makeZip([['word/document.xml', hd], ['word/styles.xml', H1S]]).toString('latin1')), defaultProfile()).items;
  const RL = t => (hi.find(i => i.text.indexOf(t) >= 0) || {}).role;
  check('「1．」「2.1」のどちらにも「見出し 1」が付いていても、「2.1」は中見出し', RL('緒言') === 'h1' && RL('方法') === 'h1' && RL('対象と資料') === 'h2' && RL('全国との比較') === 'h2' && RL('結果') === 'h1' && RL('謝辞') === 'h1',
        hi.filter(i => /^h/.test(i.role)).map(i => i.role + ':' + i.text).join(' / '));
}

// ---- InDesign の正規表現で正しく動かない書き方 (先読み・後読み) を使っていない ----
console.log('regexp lookahead:');
{
  const bad = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !/^\s*\/\//.test(l) && /\(\?[!=<]/.test(l.replace(/\/\/.*$/, '')));
  check('先読み「(?!…)」「(?=…)」を正規表現に使っていない (InDesign では「2.1」が大見出しになっていた)', bad.length === 0, bad.map(b => b[0]).join(','));
  check('「2.1」は中見出し・「2.1.3」は小見出し・「2．」は大見出しの番号', headingDepthByText('2.1　対象と資料') === 2 && headingDepthByText('２．１　対象') === 2 &&
        headingDepthByText('2.1.3　詳細') === 3 && headingDepthByText('2．方法') === 1 && headingKey('2.1　対象と資料') === 'd2');
  const lenAssign = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !/^\s*\/\//.test(l) && /\.length\s*=[^=]/.test(l.replace(/\/\/.*$/, '')));
  check('「配列.length = 数」で切り詰めていない (InDesign で正しく動かないことがある)', lenAssign.length === 0, lenAssign.map(b => b[0]).join(','));
  const nestedT = require('./es3_ternary')(src);
  check('括弧のない入れ子の条件演算子 (a ? b : c ? d : e) を使っていない (InDesign では違う順番で解釈され、中見出しが大見出しになっていた)', nestedT.length === 0, nestedT.join(','));
  check('自己診断 (見出しの判定) に問題がない', selfCheckHeadings().length === 0, JSON.stringify(selfCheckHeadings()));
  check('ローマ数字の見出し', headingDepthByText('Ⅱ．方法') === 1 && headingDepthByText('IV. Results') === 1 && headingDepthByText('Ideas and results') === 0);
}

// ---- InDesign の古い JavaScript で使えない予約語 ----
console.log('ExtendScript:');
const reservedHits = require('./es3_reserved')(src);
check('予約語 (abstract など) を名前に使っていない', reservedHits.length === 0, reservedHits.join(' / '));

// 開発用: テスト用の原稿を .docx として書き出す (別の JavaScript エンジンでの確認用)
if (process.env.KIYO_DUMP) {
  fs.writeFileSync(path.join(process.env.KIYO_DUMP, 'sample.docx'), docxBuf);
  fs.writeFileSync(path.join(process.env.KIYO_DUMP, 'fmt.docx'), makeZip(Object.keys(fmtFiles).map(n => [n, fmtFiles[n]])));
  fs.writeFileSync(path.join(process.env.KIYO_DUMP, 'footnote.docx'), makeZip(Object.keys(fnFiles).map(n => [n, fnFiles[n]])));
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : '\n' + failures + ' TEST(S) FAILED');
process.exit(failures === 0 ? 0 : 1);
