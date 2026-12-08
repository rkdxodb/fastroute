// 압축을 푼 XLSX 폴더(xl/sharedStrings.xml + xl/worksheets/sheetN.xml)를 UTF-8 CSV로 바꾼다.
// usage: node xlsx2csv.js <unzippedDir> <out.csv> [--all]
//   --all : 모든 시트를 차례로 이어 붙인다 (2번째 시트부터 첫 시트와 같은 머리글 행은 건너뜀)
const fs = require('fs'), path = require('path');
const [dir, out, flag] = process.argv.slice(2);
const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
const ssPath = path.join(dir, 'xl', 'sharedStrings.xml');
// 일부 파일은 태그에 x: 같은 네임스페이스 접두어가 붙어 있어 떼고 읽는다
const unNs = s => s.replace(/<(\/?)[A-Za-z]+:/g, '<$1');
const ssXml = fs.existsSync(ssPath) ? unNs(fs.readFileSync(ssPath, 'utf8')) : '';
const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
const colIdx = ref => { let n = 0; for (const ch of ref) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const esc = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };

const wsDir = path.join(dir, 'xl', 'worksheets');
const sheets = fs.readdirSync(wsDir).filter(f => /^sheet\d+\.xml$/.test(f)).sort((a, b) => parseInt(a.slice(5)) - parseInt(b.slice(5)));
const use = flag === '--all' ? sheets : sheets.slice(0, 1);
const fd = fs.openSync(out, 'w');
fs.writeSync(fd, '﻿');
let header = null, total = 0, maxCols = 0;
for (const sf of use) {
  const sh = unNs(fs.readFileSync(path.join(wsDir, sf), 'utf8'));
  let first = true, buf = [];
  for (const rm of sh.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const cm of rm[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[2], inner = cm[3] || '';
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const is = (inner.match(/<is>([\s\S]*?)<\/is>/) || [])[1];
      let val = '';
      if (/t="s"/.test(attrs) && v != null) val = ss[+v];
      else if (is) val = dec([...is.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join(''));
      else if (v != null) val = dec(v);
      row[colIdx(cm[1])] = val;
    }
    const line = Array.from(row, esc).join(',');
    if (first) { first = false; if (header === null) header = line; else if (line === header) continue; }
    buf.push(line); total++; maxCols = Math.max(maxCols, row.length);
    if (buf.length >= 5000) { fs.writeSync(fd, (total > buf.length ? '\n' : '') + buf.join('\n')); buf = []; }
  }
  if (buf.length) fs.writeSync(fd, (total > buf.length ? '\n' : '') + buf.join('\n'));
  console.log(`${sf}: rows so far ${total}`);
}
fs.closeSync(fd);
console.log('rows', total, 'cols', maxCols);
