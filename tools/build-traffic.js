// TOPIS 서비스링크 좌표 + 월간 차량통행속도 → data/traffic.json
// 링크별로 평일·주말 시간대(0~23시) 평균 속도를 구해 지도 색칠과 버스 소요시간에 쓴다.
// usage: node tools/build-traffic.js
const fs = require('fs'), path = require('path');
const { table } = require('./lib-csv');
const DL = path.join(__dirname, '..', 'data', 'dl');
const OUT = path.join(__dirname, '..', 'data', 'traffic.json');

/* ── GRS80 TM 중부원점(EPSG:5181: 위도 38°, 경도 127°, 가산 200000/500000) → WGS84 ── */
function tmToWgs(x, y) {
  const a = 6378137, f = 1 / 298.257222101, k0 = 1, lat0 = 38 * Math.PI / 180, lon0 = 127 * Math.PI / 180, FE = 200000, FN = 500000;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2);
  const M = p => a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p) + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p) - (35 * e2 ** 3 / 3072) * Math.sin(6 * p));
  const m = M(lat0) + (y - FN) / k0;
  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const mu = m / (a * (1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu) + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
  const C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / Math.pow(1 - e2 * s * s, 1.5);
  const D = (x - FE) / (N1 * k0);
  const lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
  return [lat * 180 / Math.PI, lon * 180 / Math.PI];
}

/* ── 링크 모양 ── */
const vert = table(path.join(DL, 'topis_link_vertex', 'link_vertex.csv'));
const shape = new Map();
for (const v of vert) { const id = v.LINK_ID; if (!shape.has(id)) shape.set(id, []); shape.get(id).push([+v.VER_SEQ, ...tmToWgs(+v.GRS80TM_X, +v.GRS80TM_Y)]); }
for (const pts of shape.values()) pts.sort((a, b) => a[0] - b[0]);
const info = new Map(table(path.join(DL, 'topis_service_link', 'service_link.csv')).map(r => [r['서비스링크'], r]));

// Douglas-Peucker (m 단위 근사)
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const kx = 88200, ky = 111000;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(); let md = 0, mi = -1;
    const ax = pts[i][1] * kx, ay = pts[i][0] * ky, bx = pts[j][1] * kx, by = pts[j][0] * ky, dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    for (let k = i + 1; k < j; k++) { const px = pts[k][1] * kx, py = pts[k][0] * ky; let u = ((px - ax) * dx + (py - ay) * dy) / L; u = Math.max(0, Math.min(1, u)); const d = Math.hypot(px - ax - u * dx, py - ay - u * dy); if (d > md) { md = d; mi = k; } }
    if (md > tol) { keep[mi] = 1; st.push([i, mi], [mi, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}

/* ── 월간 속도 (시트 XML을 조금씩 읽는다: 원본 185MB) ── */
const xdir = path.join(DL, 'topis_speed_202611', 'x_speed_202611', 'xl');
const ssXml = fs.readFileSync(path.join(xdir, 'sharedStrings.xml'), 'utf8');
const dec = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const ss = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => dec([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
const colIdx = ref => { let n = 0; for (const ch of ref) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

const agg = new Map(); // link -> {func, road, wd:[sum,cnt]*24, we:...}
let header = null, rows = 0;
function onRow(cells) {
  if (!header) { header = cells; return; }
  rows++;
  const day = cells[1], link = cells[3];
  if (!link) return;
  let a = agg.get(link);
  if (!a) { a = { road: cells[2], func: cells[9], dir: cells[6], from: cells[4], to: cells[5], wd: new Float64Array(48), we: new Float64Array(48) }; agg.set(link, a); }
  const arr = day === '토' || day === '일' ? a.we : a.wd;
  for (let h = 0; h < 24; h++) { const v = parseFloat(cells[12 + h]); if (v > 0 && v < 150) { arr[h * 2] += v; arr[h * 2 + 1]++; } }
}
function parseRowXml(x) {
  const cells = [];
  for (const cm of x.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const v = ((cm[3] || '').match(/<v>([\s\S]*?)<\/v>/) || [])[1];
    cells[colIdx(cm[1])] = v == null ? '' : /t="s"/.test(cm[2]) ? ss[+v] : v;
  }
  return cells;
}

(async () => {
  const rs = fs.createReadStream(path.join(xdir, 'worksheets', 'sheet1.xml'), { encoding: 'utf8', highWaterMark: 1 << 22 });
  let carry = '';
  for await (const chunk of rs) {
    carry += chunk;
    let i = 0;
    for (;;) {
      const s = carry.indexOf('<row', i); if (s < 0) { carry = carry.slice(i); break; }
      const e = carry.indexOf('</row>', s); if (e < 0) { carry = carry.slice(s); break; }
      onRow(parseRowXml(carry.slice(s, e))); i = e + 6;
    }
  }
  console.log('speed rows', rows, 'links with speed', agg.size, 'header', header.slice(0, 12).join('|'));

  // 출력: 링크별 [도로명, 기능, 좌표(정수, 앞 점과의 차이), 평일 24, 주말 24]
  const funcCode = { '도시고속도로': 0, '주간선도로': 1, '보조간선도로': 2, '집산도로': 3 };
  const out = [], funcSeen = {}, ids = [];
  let noShape = 0, pts = 0;
  for (const [id, a] of agg) {
    const sh = shape.get(id); if (!sh || sh.length < 2) { noShape++; continue; }
    const simp = simplify(sh, 6);
    const enc = []; let plat = 0, plng = 0;
    for (const p of simp) { const la = Math.round(p[1] * 1e5), ln = Math.round(p[2] * 1e5); enc.push(la - plat, ln - plng); plat = la; plng = ln; }
    pts += simp.length;
    const avg = (arr, h) => arr[h * 2 + 1] ? Math.round(arr[h * 2] / arr[h * 2 + 1]) : 0;
    const wd = [], we = [];
    for (let h = 0; h < 24; h++) { wd.push(avg(a.wd, h)); we.push(avg(a.we, h)); }
    // 빈 시간대는 같은 날 앞뒤 값으로 메움
    for (const arr of [wd, we]) for (let h = 0; h < 24; h++) if (!arr[h]) { let k = 1; while (k < 24 && !arr[(h + k) % 24] && !arr[(h + 24 - k) % 24]) k++; arr[h] = arr[(h + k) % 24] || arr[(h + 24 - k) % 24] || 0; }
    funcSeen[a.func] = (funcSeen[a.func] || 0) + 1;
    const f = funcCode[a.func] != null ? funcCode[a.func] : 3;
    // 속도(km/h, 최대 77)를 글자 하나로: '0'(48) + 속도
    const pack = arr => arr.map(v => String.fromCharCode(48 + Math.min(77, Math.max(0, v)))).join('');
    out.push([a.road, f, enc, pack(wd), pack(we)]); ids.push(id);
  }
  // 실시간 소통 조회(server.js)용: 링크 순번 → TOPIS 서비스링크 ID
  fs.writeFileSync(path.join(path.dirname(OUT), 'traffic-ids.json'), JSON.stringify(ids));
  const doc = { built: new Date().toISOString().slice(0, 10), month: '2026-11', src: 'TOPIS 서울시 차량통행속도(2026년 11월) + 서비스링크 보간점(2026년 3월)', speedEnc: 'charCode-48', links: out };
  fs.writeFileSync(OUT, JSON.stringify(doc));
  console.log('links out', out.length, 'no shape', noShape, 'points', pts, 'func', funcSeen, 'size', (fs.statSync(OUT).size / 1024).toFixed(0) + ' KB');
  // 표본: 강남대로 평일 8시
  const s = out.filter(l => l[0] === '강남대로').slice(0, 3).map(l => l[3].charCodeAt(8) - 48);
  console.log('강남대로 평일 08시 표본', s.join(','), '| 링크 정보와 맞는 수', [...agg.keys()].filter(id => info.has(id)).length);
})();
