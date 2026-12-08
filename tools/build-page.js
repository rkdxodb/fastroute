// app.html의 자리표시(/*__NET__*/null, /*__BUS__*/, /*__TRAFFIC__*/)에 data/*.json을 넣어 한 파일짜리 index.html을 만든다.
// usage: node tools/build-page.js [app.html] [index.html]
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const [src = path.join(root, 'app.html'), out = path.join(root, 'index.html')] = process.argv.slice(2);

const slots = [
  ['/*__NET__*/null', 'network.json'],
  ['/*__BUS__*/', 'bus.json'],
  ['/*__TRAFFIC__*/', 'traffic.json'],
  ['/*__CONG__*/', 'congestion.json'],
];
let page = fs.readFileSync(src, 'utf8');
for (const [marker, file] of slots) {
  const json = fs.readFileSync(path.join(root, 'data', file), 'utf8').trim();
  JSON.parse(json); // 깨진 JSON이면 여기서 멈춘다
  if (page.split(marker).length !== 2) throw new Error(`app.html에 ${marker} 자리가 정확히 한 번 있어야 해요`);
  // </script 가 섞여 있어도 스크립트가 끊기지 않게 (JSON에서 \/ 는 / 와 같다)
  page = page.replace(marker, () => json.replace(/<\//g, '<\\/'));
}
fs.writeFileSync(out, page, 'utf8');
console.log(`${path.relative(root, out)} ${(Buffer.byteLength(page) / 1024).toFixed(1)} KB`);
