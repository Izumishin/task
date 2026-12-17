// 組版チェック (1つの HTML ファイル) を作る
//   node checker/build.js <pdfjs-dist@3.11.174 を展開したフォルダ (package)>
//   (npm pack pdfjs-dist@3.11.174 && tar xzf pdfjs-dist-3.11.174.tgz で package フォルダができる)
// できたファイル: checker/組版チェック.html (インターネットにつながなくても動く)
"use strict";
const fs = require("fs");
const path = require("path");

const pkg = process.argv[2];
if (!pkg) { console.error("使い方: node checker/build.js <pdfjs-dist の package フォルダ>"); process.exit(1); }
const ver = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8")).version;
if (ver !== "3.11.174") console.warn("注意: pdfjs-dist " + ver + " (確かめてあるのは 3.11.174)");

const src = fs.readFileSync(path.join(__dirname, "src", "app.html"), "utf8");
const pdfjs = fs.readFileSync(path.join(pkg, "build", "pdf.min.js"), "utf8");
const worker = fs.readFileSync(path.join(pkg, "build", "pdf.worker.min.js"), "utf8");
for (const [n, s] of [["pdf.min.js", pdfjs], ["pdf.worker.min.js", worker]]) {
  if (/<\/script|<!--/i.test(s)) throw new Error(n + " に HTML の中に入れられない文字列があります");
}
// 日本語の PDF で使う文字コード表 (CMap)
const cmapDir = path.join(pkg, "cmaps");
const cmaps = {};
for (const f of fs.readdirSync(cmapDir)) {
  if (!/\.bcmap$/.test(f)) continue;
  if (!/JIS|RKSJ|^78-EUC|^EUC-[HV]|Japan1|^[HV]\.bcmap$|^Identity/.test(f)) continue;
  cmaps[f.replace(/\.bcmap$/, "")] = fs.readFileSync(path.join(cmapDir, f)).toString("base64");
}
const out = src
  .replace("/*@@PDFJS@@*/", () => pdfjs)
  .replace("/*@@WORKER@@*/", () => worker)
  .replace("/*@@CMAPS@@*/", () => JSON.stringify(cmaps));
const dest = path.join(__dirname, "組版チェック.html");
fs.writeFileSync(dest, out);
console.log("作成: " + dest + " (" + Math.round(out.length / 1024) + " KB, CMap " + Object.keys(cmaps).length + " 個)");
