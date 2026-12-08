// 서울·경기·인천 시내버스 노선과 정류소 → data/bus.json (+ 실시간 조회용 data/bus-ids.json)
// usage: node --max-old-space-size=4096 tools/build-bus.js
const fs = require('fs'), path = require('path');
const { table } = require('./lib-csv');
const ROOT = path.join(__dirname, '..'), DL = path.join(ROOT, 'data', 'dl');
const P = (...a) => path.join(DL, ...a);

const rad = d => d * Math.PI / 180;
const dist = (la1, ln1, la2, ln2) => { const a = Math.sin(rad(la2 - la1) / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(rad(ln2 - ln1) / 2) ** 2; return 2 * 6371000 * Math.asin(Math.sqrt(a)); };
const nname = s => (s || '').replace(/\s+/g, '').replace(/[().·,\-]/g, '');
const inBox = (la, ln) => la > 36.85 && la < 38.3 && ln > 126.3 && ln < 127.85;
const problems = [];

/* ───────── 정류소 ───────── */
// 서울과 경기(GBIS)는 같은 9자리 정류소 ID 체계를 쓴다
const stops = new Map(); // key -> {name, lat, lng, src:{seoulArs, gbisId, incheonId}}
function putStop(key, name, lat, lng, extra) {
  if (!(lat > 0 && lng > 0) || !inBox(lat, lng)) return null;
  let s = stops.get(key);
  if (!s) { s = { key, name, lat, lng, ids: {} }; stops.set(key, s); }
  Object.assign(s.ids, extra);
  return s;
}
const sRS = table(P('seoul_bus_route_stops', 'seoul_bus_route_stops.csv'));
for (const r of sRS) putStop(r.NODE_ID, r['정류소명'], +r['Y좌표'], +r['X좌표'], { ars: r.ARS_ID, sid: r.NODE_ID });
const gS = table(P('gbis_station', 'gbis_station.csv'));
for (const r of gS) { const s = stops.get(r.STATION_ID); if (s) { s.ids.gid = r.STATION_ID; continue; } putStop(r.STATION_ID, r.STATION_NM, +r.Y, +r.X, { gid: r.STATION_ID, mob: r.MOBILE_NO }); }
// 전국 정류장(국토교통부): 모바일 단축번호로 찾는다 (인천 BMS ID는 다른 체계)
const nat = table(P('national_stops', 'national_stops_20261109.csv'), 'euc-kr');
const natBy = {}; // city -> mob -> row
for (const r of nat) { const c = r['관리도시명']; if (!/인천|경기|서울|TS/.test(c)) continue; (natBy[c] = natBy[c] || new Map()).set(r['모바일단축번호'], r); }

/* ───────── 노선 ───────── */
const routes = []; // {name, type, region, hw:[rh,nh], hwSrc, first, last, keys:[stopKey...]}
const hm = s => { s = String(s || '').replace(/\D/g, ''); if (!s) return null; s = s.padStart(4, '0'); return +s.slice(0, 2) * 60 + +s.slice(2, 4); };

// 서울: 인가현황(TOPIS)에서 유형·배차·첫차·막차
const lic = table(P('topis_bus_license', 'bus_license.csv'));
const LK = k => Object.keys(lic[0]).find(x => x.replace(/\s/g, '') === k);
const licBy = new Map();
const nz = s => s.replace(/\s/g, '').replace(/^0+(?=\d)/, '');
for (const r of lic) licBy.set(nz(r[LK('노선번호')]), r);
const seoulType = (name, l) => {
  if (l) return { 간선: 'trunk', 지선: 'branch', 광역: 'express', 순환: 'circle', 심야: 'night', 맞춤: 'custom' }[l[LK('유형')]] || 'branch';
  if (/^N\d/.test(name)) return 'night';
  if (/^6\d{3}/.test(name)) return 'airport';
  if (/^[가-힣]+\d/.test(name)) return 'village';
  if (/퇴근|출근|새벽|맞춤|동행/.test(name)) return 'custom';
  return 'branch';
};
const EST_HW = { village: [8, 12], airport: [20, 30], night: [25, 35], custom: [15, 20], branch: [9, 13], trunk: [7, 10], express: [10, 15], circle: [8, 12], general: [12, 16] };
{
  const by = new Map();
  for (const r of sRS) { if (/한강버스/.test(r['노선명'])) continue; (by.get(r.ROUTE_ID) || by.set(r.ROUTE_ID, []).get(r.ROUTE_ID)).push(r); }
  let lm = 0;
  for (const [id, rs] of by) {
    rs.sort((a, b) => a['순번'] - b['순번']);
    const name = rs[0]['노선명'], l = licBy.get(nz(name)); if (l) lm++;
    const type = seoulType(name, l);
    let hw, hwSrc;
    if (l && +l[LK('최소')] > 0) { const mn = +l[LK('최소')], mx = +l[LK('최대')] || mn; hw = [mn, Math.round((mn + mx) / 2)]; hwSrc = 0; } else { hw = EST_HW[type]; hwSrc = 1; }
    routes.push({ id, name, type, region: 'S', hw, hwSrc, first: l ? hm(l[LK('첫차시간')]) : null, last: l ? hm(l[LK('막차시간')]) : null, keys: rs.map(r => r.NODE_ID),
      lic: l ? { km: +l[LK('인가거리')], min: +l[LK('운행시간')] } : null });
  }
  console.log(`서울 노선 ${by.size} (인가현황 일치 ${lm})`);
}

// 경기: GBIS
{
  const info = new Map(table(P('gbis_route', 'gbis_route.csv')).map(r => [r['노선ID'], r]));
  const gRS = table(P('gbis_route_station', 'gbis_route_station.csv'));
  const by = new Map();
  for (const r of gRS) (by.get(r.ROUTE_ID) || by.set(r.ROUTE_ID, []).get(r.ROUTE_ID)).push(r);
  const sIdx = new Map(sRS.map(r => [r.NODE_ID, r]));
  let fill = 0, miss = 0, hwOff = 0;
  for (const [id, rs] of by) {
    rs.sort((a, b) => a.STA_ORDER - b.STA_ORDER);
    // 좌표 없는 정류소 메우기: 서울 파일 → 전국 파일(모바일 번호)
    for (const r of rs) {
      if (stops.has(r.STATION_ID)) continue;
      const s = sIdx.get(r.STATION_ID);
      if (s && putStop(r.STATION_ID, s['정류소명'], +s['Y좌표'], +s['X좌표'], { sid: r.STATION_ID, gid: r.STATION_ID })) { fill++; continue; }
      let hit = null;
      for (const c of ['경기BIS', '서울BIS', '인천BIS', 'TSBIS']) { const n = natBy[c] && natBy[c].get(r.MOBILE_NO); if (n && nname(n['정류장명']) === nname(r.STATION_NM)) { hit = n; break; } }
      if (hit && putStop(r.STATION_ID, r.STATION_NM, +hit['위도'], +hit['경도'], { gid: r.STATION_ID })) fill++; else miss++;
    }
    const name = rs[0].ROUTE_NM, inf = info.get(id);
    const m = inf && /(\d+)\s*분(?:\s*~\s*(\d+)\s*분)?/.exec(inf['주중배차간격']);
    let hw, hwSrc;
    const type = /^[MGP]\d/i.test(name) || /^\d{4}(-\d+)?$/.test(name) ? 'express' : 'general';
    if (m) { const mn = +m[1], mx = +(m[2] || m[1]); hw = [mn, Math.round((mn + mx) / 2)]; hwSrc = 0; hwOff++; } else { hw = EST_HW[type]; hwSrc = 1; }
    const fl = inf ? [hm(inf['상행첫차']), hm(inf['하행첫차'])].filter(v => v != null) : [];
    const ll = inf ? [hm(inf['상행막차']), hm(inf['하행막차'])].filter(v => v != null) : [];
    routes.push({ id, name, type, region: 'G', hw, hwSrc, first: fl.length ? Math.min(...fl) : null, last: ll.length ? Math.max(...ll.map(v => v < 180 ? v + 1440 : v)) % 1440 : null, keys: rs.map(r => r.STATION_ID) });
  }
  console.log(`경기 노선 ${by.size} (배차 공식값 ${hwOff}), 좌표 보충 ${fill}, 좌표 없음 ${miss}`);
}

// 인천
{
  const info = new Map(table(P('incheon_route_info', 'incheon_route_info_20261017.csv')).map(r => [r['노선ID'], r]));
  const iRS = table(P('incheon_route_stops', 'incheon_route_stops_20260630.csv'));
  const by = new Map();
  for (const r of iRS) (by.get(r['노선아이디']) || by.set(r['노선아이디'], []).get(r['노선아이디'])).push(r);
  let viaG = 0, viaN = 0, miss = 0, dropped = 0;
  const detour = [];
  for (const [id, rs] of by) {
    const inf = info.get(id);
    if (inf && /^Y/.test(inf['노선폐지여부'])) { dropped++; continue; }
    rs.sort((a, b) => a['순번'] - b['순번']);
    const keys = [];
    for (const r of rs) {
      const bid = r['정류소아이디'];
      if (stops.has(bid)) { keys.push(bid); viaG++; continue; }
      const key = 'I' + bid;
      if (!stops.has(key)) {
        const n = natBy['인천BIS'] && natBy['인천BIS'].get(r['정류소번호']);
        if (n) { putStop(key, r['정류소명'], +n['위도'], +n['경도'], { iid: bid, mob: r['정류소번호'] }); viaN++; } else { miss++; continue; }
      }
      if (stops.has(key)) keys.push(key);
    }
    // 실제 구간거리로 직선 대비 우회율 표본
    for (let i = 1; i < rs.length; i++) { const a = stops.get(stops.has(rs[i - 1]['정류소아이디']) ? rs[i - 1]['정류소아이디'] : 'I' + rs[i - 1]['정류소아이디']), b = stops.get(stops.has(rs[i]['정류소아이디']) ? rs[i]['정류소아이디'] : 'I' + rs[i]['정류소아이디']); const real = +rs[i]['정류소구간거리']; if (a && b && real > 150 && real < 3000) { const d = dist(a.lat, a.lng, b.lat, b.lng); if (d > 100) detour.push(real / d); } }
    const name = rs[0]['노선번호'];
    const type = /^\d{4}/.test(name) ? 'express' : 'general';
    let hw = EST_HW[type], hwSrc = 1;
    if (inf && +inf['면허댓수'] > 0 && +inf['운행시간'] > 0) { const nh = Math.max(4, Math.min(60, Math.round(+inf['운행시간'] / +inf['면허댓수']))); hw = [Math.max(3, Math.round(nh * 0.8)), nh]; hwSrc = 2; }
    routes.push({ id, name, type, region: 'I', hw, hwSrc, first: null, last: null, keys });
  }
  detour.sort((a, b) => a - b);
  console.log(`인천 노선 ${by.size - dropped} (폐지 제외 ${dropped}), 정류소 경기ID ${viaG} 전국 ${viaN} 없음 ${miss}, 도로/직선 비율 중앙값 ${detour[detour.length >> 1].toFixed(3)} (n=${detour.length})`);
}

/* ───────── 같은 자리 같은 이름 정류소 합치기 (25m 안) ───────── */
const all = [...stops.values()];
{
  const grid = new Map(), cell = s => `${Math.floor(s.lat * 400)}|${Math.floor(s.lng * 320)}`;
  let merged = 0;
  for (const s of all) {
    const [cy, cx] = cell(s).split('|').map(Number); let into = null;
    for (let dy = -1; dy <= 1 && !into; dy++) for (let dx = -1; dx <= 1 && !into; dx++) for (const t of grid.get(`${cy + dy}|${cx + dx}`) || []) if (nname(t.name) === nname(s.name) && dist(t.lat, t.lng, s.lat, s.lng) < 25) { into = t; break; }
    if (into) { s.alias = into; Object.assign(into.ids, Object.fromEntries(Object.entries(s.ids).filter(([k]) => !into.ids[k]))); merged++; continue; }
    const k = cell(s); (grid.get(k) || grid.set(k, []).get(k)).push(s);
  }
  console.log('합친 정류소', merged);
}
const real = s => { while (s.alias) s = s.alias; return s; };

/* ───────── 노선을 정류소 순서로 정리 ───────── */
let usedStops = new Set(), segs = 0, longSeg = 0, routesOut = [];
for (const r of routes) {
  const seq = [];
  for (const k of r.keys) { const s = stops.get(k); if (!s) continue; const t = real(s); if (seq.length && seq[seq.length - 1] === t) continue; seq.push(t); }
  // 정류소 사이가 40km를 넘으면 자료 오류로 보고 그 자리에서 끊는다
  const parts = [[]];
  for (const s of seq) { const cur = parts[parts.length - 1], p = cur[cur.length - 1]; if (p && dist(p.lat, p.lng, s.lat, s.lng) > 40000) { longSeg++; parts.push([]); } parts[parts.length - 1].push(s); }
  parts.filter(p => p.length >= 2).forEach((p, i) => { p.forEach(s => usedStops.add(s)); segs += p.length - 1; routesOut.push({ ...r, part: i, seq: p }); });
}
console.log(`노선 ${routesOut.length}, 구간 ${segs}, 40km 넘어 끊은 곳 ${longSeg}, 쓰인 정류소 ${usedStops.size}`);

/* ───────── 서울 구간 ↔ TOPIS 도로 링크 연결 ───────── */
const traffic = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'traffic.json'), 'utf8'));
const linkSamples = new Map(); // grid -> [{li, lat, lng, brg}]
const KX = 88200, KY = 111000, bearing = (la1, ln1, la2, ln2) => Math.atan2((ln2 - ln1) * KX, (la2 - la1) * KY);
traffic.links.forEach((l, li) => {
  const pts = []; let la = 0, ln = 0; for (let i = 0; i < l[2].length; i += 2) { la += l[2][i]; ln += l[2][i + 1]; pts.push([la / 1e5, ln / 1e5]); }
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]], d = dist(a[0], a[1], b[0], b[1]), n = Math.max(1, Math.ceil(d / 25)), brg = bearing(a[0], a[1], b[0], b[1]);
    for (let k = 0; k <= n; k++) { const lat = a[0] + (b[0] - a[0]) * k / n, lng = a[1] + (b[1] - a[1]) * k / n, g = `${Math.floor(lat * 1100)}|${Math.floor(lng * 880)}`; (linkSamples.get(g) || linkSamples.set(g, []).get(g)).push({ li, lat, lng, brg }); }
  }
});
function matchLink(a, b) {
  const lat = (a.lat + b.lat) / 2, lng = (a.lng + b.lng) / 2, brg = bearing(a.lat, a.lng, b.lat, b.lng);
  const gy = Math.floor(lat * 1100), gx = Math.floor(lng * 880); let best = null, bd = 45;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) for (const s of linkSamples.get(`${gy + dy}|${gx + dx}`) || []) {
    let db = Math.abs(s.brg - brg); if (db > Math.PI) db = 2 * Math.PI - db; if (db > Math.PI / 4) continue;
    const d = Math.hypot((s.lat - lat) * KY, (s.lng - lng) * KX); if (d < bd) { bd = d; best = s.li; }
  }
  return best;
}
// 링크 번호를 두 글자로 (0 = 없음)
const ALPHA = []; for (let c = 35; c <= 126; c++) if (c !== 92) ALPHA.push(String.fromCharCode(c));
const enc2 = n => ALPHA[Math.floor(n / ALPHA.length)] + ALPHA[n % ALPHA.length];
let matched = 0, seoulSegs = 0;
for (const r of routesOut) {
  let s = '', any = false;
  for (let i = 1; i < r.seq.length; i++) {
    const a = r.seq[i - 1], b = r.seq[i];
    let li = null;
    if (a.lat > 37.42 && a.lat < 37.72 && a.lng > 126.76 && a.lng < 127.19) { seoulSegs++; li = matchLink(a, b); if (li != null) { matched++; any = true; } }
    s += enc2(li == null ? 0 : li + 1);
  }
  r.lk = any ? s : null;
}
console.log(`서울 안 구간 ${seoulSegs} 중 도로 링크 연결 ${matched} (${(matched / seoulSegs * 100).toFixed(0)}%)`);

/* ───────── 출력 (정류소는 공간 순서로 정렬해 번호 차이를 작게) ───────── */
const used = [...usedStops].sort((a, b) => Math.floor(a.lat * 50) - Math.floor(b.lat * 50) || a.lng - b.lng);
used.forEach((s, i) => { s.idx = i; });
const names = [], nameIdx = new Map();
const nm = n => { if (!nameIdx.has(n)) { nameIdx.set(n, names.length); names.push(n); } return nameIdx.get(n); };
const sc = [], sn = []; let pla = 0, pln = 0;
for (const s of used) { const la = Math.round(s.lat * 1e5), ln = Math.round(s.lng * 1e5); sc.push(la - pla, ln - pln); pla = la; pln = ln; sn.push(nm(s.name)); }
const TYPES = ['trunk', 'branch', 'express', 'circle', 'night', 'custom', 'village', 'airport', 'general'];
const RG = { S: 0, G: 1, I: 2 };
const ro = routesOut.map(r => {
  const d = []; let p = 0; for (const s of r.seq) { d.push(s.idx - p); p = s.idx; }
  return [r.name, TYPES.indexOf(r.type), RG[r.region], r.hw[0], r.hw[1], r.hwSrc, r.first == null ? -1 : r.first, r.last == null ? -1 : r.last, d, r.lk || ''];
});
const meta = { routes: { S: ro.filter(r => r[2] === 0).length, G: ro.filter(r => r[2] === 1).length, I: ro.filter(r => r[2] === 2).length }, hwOff: ro.filter(r => r[5] === 0).length, stops: used.length, linkShare: Math.round(matched / seoulSegs * 100) };
const doc = { built: new Date().toISOString().slice(0, 10), meta, types: TYPES, names, stopName: sn, stopCoord: sc, routes: ro };
const writeBus = () => fs.writeFileSync(path.join(ROOT, 'data', 'bus.json'), JSON.stringify(doc));
writeBus();
// 실시간 조회용 (페이지에는 넣지 않음): 정류소 번호 → 서울 ARS / 경기 정류소ID / 인천 정류소ID
fs.writeFileSync(path.join(ROOT, 'data', 'bus-ids.json'), JSON.stringify(used.map(s => [s.ids.ars || '', s.ids.gid || (s.ids.sid && !s.ids.ars ? s.ids.sid : '') || '', s.ids.iid || ''])));
// 노선 순번 → [권역, 원래 노선ID] (서울 busRouteId, 경기 routeId, 인천 ROUTEID)
fs.writeFileSync(path.join(ROOT, 'data', 'bus-route-ids.json'), JSON.stringify(routesOut.map(r => [r.region, r.id])));
console.log(`bus.json ${(fs.statSync(path.join(ROOT, 'data', 'bus.json')).size / 1024).toFixed(0)} KB, 정류소 ${used.length}, 이름 ${names.length}`);

/* ───────── 속도 모형 점검: 앱과 같은 식으로 공식 왕복 운행시간과 비교 ───────── */
// 앱(app.html busSegMin)과 같은 상수
const M = { DETOUR: 1.1, DWELL: 0.35, CAR2BUS: 0.8, VMIN: 8, VMAX: 50, HWY_M: 2500, HWY_V: 40 };
const H = 11; // 평일 11시 (평시)
const sp = traffic.links.map(l => l[3].charCodeAt(H) - 48);
const local = traffic.links.filter(l => l[1] >= 2).map(l => l[3].charCodeAt(H) - 48).filter(v => v > 0).sort((a, b) => a - b);
const baseV = local[local.length >> 1] * M.CAR2BUS;
const segMin = (d, li) => { let v; if (li >= 0 && sp[li] > 0) v = Math.min(M.VMAX, Math.max(M.VMIN, sp[li] * M.CAR2BUS)); else { v = baseV; if (d > M.HWY_M) v = Math.max(v, M.HWY_V); } return d * M.DETOUR / 1000 / v * 60 + M.DWELL; };
const linkOf = (r, i) => r.lk ? ALPHA.indexOf(r.lk[i * 2]) * ALPHA.length + ALPHA.indexOf(r.lk[i * 2 + 1]) - 1 : -1;
const roundTrip = r => { let km = 0, t = 0; for (let i = 1; i < r.seq.length; i++) { const a = r.seq[i - 1], b = r.seq[i], d = dist(a.lat, a.lng, b.lat, b.lng); km += d * M.DETOUR / 1000; t += segMin(d, linkOf(r, i - 1)); } return { km, t }; };
const med = a => { a = a.slice().sort((x, y) => x - y); return a[a.length >> 1]; };
const cmpS = routesOut.filter(r => r.lic && r.lic.min && !r.part).map(r => ({ name: r.name, ...roundTrip(r), lkm: r.lic.km, lt: r.lic.min }));
console.log(`기본 버스 속도(평일 11시, 보조간선 이하 중앙값 × ${M.CAR2BUS}) ${baseV.toFixed(1)}km/h`);
console.log(`서울 ${cmpS.length}개 노선: 거리 비 ${med(cmpS.map(c => c.km / c.lkm)).toFixed(2)}, 시간 비(모형/공식) ${med(cmpS.map(c => c.t / c.lt)).toFixed(2)}, 시간 오차 중앙값 ${med(cmpS.map(c => Math.abs(c.t - c.lt) / c.lt * 100)).toFixed(0)}%`);
const iInfo = new Map(table(P('incheon_route_info', 'incheon_route_info_20261017.csv')).map(r => [r['노선ID'], r]));
const cmpI = routesOut.filter(r => r.region === 'I' && !r.part && iInfo.has(r.id) && +iInfo.get(r.id)['운행시간'] > 0).map(r => ({ ...roundTrip(r), lt: +iInfo.get(r.id)['운행시간'] }));
console.log(`인천 ${cmpI.length}개 노선: 시간 비(모형/공식) ${med(cmpI.map(c => c.t / c.lt)).toFixed(2)}, 시간 오차 중앙값 ${med(cmpI.map(c => Math.abs(c.t - c.lt) / c.lt * 100)).toFixed(0)}%`);
doc.meta.calib = { model: M, seoul: { n: cmpS.length, ratio: +med(cmpS.map(c => c.t / c.lt)).toFixed(2), err: +med(cmpS.map(c => Math.abs(c.t - c.lt) / c.lt * 100)).toFixed(0) }, incheon: { n: cmpI.length, ratio: +med(cmpI.map(c => c.t / c.lt)).toFixed(2), err: +med(cmpI.map(c => Math.abs(c.t - c.lt) / c.lt * 100)).toFixed(0) } };
writeBus();
console.log('meta', JSON.stringify(doc.meta));
if (problems.length) console.log(problems.join('\n'));
