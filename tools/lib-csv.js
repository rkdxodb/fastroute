// 작은 CSV 도우미 (따옴표·줄바꿈 처리, cp949/utf-8)
const fs = require('fs');
function readText(file, enc) {
  const raw = fs.readFileSync(file);
  return (enc ? new TextDecoder(enc).decode(raw) : raw.toString('utf8')).replace(/^﻿/, '');
}
function parseCSV(t) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = ''; }
    else if (c === '\n') { r.push(f.replace(/\r$/, '')); rows.push(r); r = []; f = ''; }
    else f += c;
  }
  if (f !== '' || r.length) { r.push(f.replace(/\r$/, '')); rows.push(r); }
  return rows;
}
// 머리글 행으로 객체 배열을 만든다 (머리글 앞뒤 공백 제거)
function table(file, enc) {
  const rows = parseCSV(readText(file, enc));
  const h = rows[0].map(s => s.trim());
  return rows.slice(1).filter(r => r.length > 1).map(r => { const o = {}; h.forEach((k, i) => { o[k] = (r[i] || '').trim(); }); return o; });
}
module.exports = { readText, parseCSV, table };
