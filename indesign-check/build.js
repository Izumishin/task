// src/ の部品から、配布用の .jsx（共通処理を埋め込んだ1ファイル）を作る
//   使い方：node build.js
const fs = require('fs');
const path = require('path');
const src = p => fs.readFileSync(path.join(__dirname, 'src', p), 'utf8');
const common = src('common.js');
const targets = [
  { out: '1_作業前チェック.jsx', main: '1_before.js',
    head: '作業を始める前に実行します。今の状態を before.pdf と before.txt に記録します。' },
  { out: '2_作業後チェック.jsx', main: '2_after.js',
    head: 'ノンブル入れ（下版前）のあとに実行します。ノンブル以外が変わっていないかを判定し、after.pdf を書き出します。' },
  { out: '2_修正箇所一覧.jsx', main: '2_list.js',
    head: '赤字修正（初校・再校など）のあとに実行します。変わった箇所をページ順の一覧（HTML）にして、ブラウザで開きます。' },
];
for (const t of targets) {
  const body = '\uFEFF#target indesign\n/*\n  ' + t.out + '\n  ' + t.head +
    '\n  ※このファイルは build.js で自動生成しています。直すときは src/ を編集してください。\n*/\n\n' +
    '(function () {\n\n' + common + '\n' + src(t.main) + '\n})();\n';
  fs.writeFileSync(path.join(__dirname, t.out), body);
  console.log('built', t.out);
}
