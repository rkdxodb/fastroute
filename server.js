// 빠른길 로컬 서버: 정적 파일 + 실시간 정보 중계 (지하철 도착, 버스 도착, 서울 도로 속도)
// 인증키는 브라우저로 보내지 않고 이 서버에만 둔다. 이 폴더의 .env 나 환경변수에 넣는다.
//   SEOUL_API_KEY   서울 열린데이터광장 '실시간 지하철 인증키'      → 지하철 도착
//   SEOUL_OPEN_KEY  서울 열린데이터광장 일반 인증키(실시간 도로 소통) → 경로 위 도로 속도
//   DATA_GO_KR_KEY  공공데이터포털 인증키(서울·경기·인천 버스 도착 정보 활용 신청) → 버스 도착
// 실행: node server.js  →  http://localhost:5179
const http = require('http'), fs = require('fs'), path = require('path');

const ROOT = __dirname;
const PORT = +(process.env.PORT || process.argv[2] || 5179);
let envText = '';
try { envText = fs.readFileSync(path.join(ROOT, '.env'), 'utf8'); } catch (e) {}
function readKey(name) {
  if (process.env[name]) return process.env[name].trim();
  const m = envText.match(new RegExp('^\\s*' + name + '\\s*=\\s*["\']?([^"\'\\r\\n]+)', 'm'));
  return m ? m[1].trim() : '';
}
const KEY = readKey('SEOUL_API_KEY'), OPEN_KEY = readKey('SEOUL_OPEN_KEY'), GO_KEY = readKey('DATA_GO_KR_KEY');
// 공공데이터포털 키는 '인코딩' 키(%가 들어 있음)를 그대로 붙여도, '디코딩' 키를 붙여도 되게 한다
const goKey = () => /%[0-9A-F]{2}/i.test(GO_KEY) ? GO_KEY : encodeURIComponent(GO_KEY);

let calls = 0;
const getJson = async url => { calls++; const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); const t = await r.text(); try { return JSON.parse(t); } catch (e) { throw new Error(apiError(t) || `응답을 읽지 못했어요 (HTTP ${r.status})`); } };
const getText = async url => { calls++; const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); return r.text(); };
// 공공데이터포털은 키 오류를 XML로 돌려준다
const apiError = t => { const m = /<returnAuthMsg>([^<]+)<\/returnAuthMsg>|<errMsg>([^<]+)<\/errMsg>|<resultMsg>([^<]+)<\/resultMsg>/.exec(t || ''); return m ? (m[1] || m[2] || m[3]).trim() : ''; };
const lazyJson = file => { let v = null; return () => v || (v = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', file), 'utf8'))); };
function cached(map, ttl, key, fn) {
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.p;
  const p = fn(); map.set(key, { at: Date.now(), p });
  p.catch(() => map.delete(key));
  return p;
}

/* ───────── 지하철 도착 (서울 열린데이터광장) ───────── */
// 서울 API subwayId → 앱 노선 id
const LINE_OF = { 1001: '1', 1002: '2', 1003: '3', 1004: '4', 1005: '5', 1006: '6', 1007: '7', 1008: '8', 1009: '9',
  1063: 'GJ', 1065: 'AR', 1067: 'GC', 1075: 'SIB', 1077: 'SBD', 1081: 'GG', 1092: 'UI', 1093: 'WS', 1094: 'SL' };
// arvlCd: 0 진입, 1 도착, 2 출발, 3 전역출발, 4 전역진입, 5 전역도착, 99 운행중
const SEC_BY_CODE = { 0: 0, 1: 0, 2: 0, 3: 90, 4: 60, 5: 120 };
const TTL = 20000;
const subCache = new Map();

function parseArrivals(j) {
  const now = Date.now();
  return (j.realtimeArrivalList || []).map(a => {
    const line = LINE_OF[a.subwayId];
    const m = /-\s*(.+?)방면/.exec(a.trainLineNm || '');
    let sec = +a.barvlDt || 0;
    if (!sec) {
      const t = /(\d+)분(?:\s*(\d+)초)?/.exec(a.arvlMsg2 || '');
      const n = /\[(\d+)\]번째 전역/.exec(a.arvlMsg2 || '');
      if (t) sec = +t[1] * 60 + (+t[2] || 0);
      else if (a.arvlCd in SEC_BY_CODE) sec = SEC_BY_CODE[a.arvlCd];
      else if (n) sec = +n[1] * 120; // 'n번째 전역'만 있을 때는 역당 2분으로 어림
      else sec = null;
    }
    if (sec != null && a.recptnDt) {
      const at = new Date(a.recptnDt.replace(' ', 'T') + '+09:00').getTime();
      if (!isNaN(at)) sec = Math.max(0, sec - Math.max(0, (now - at) / 1000));
    }
    return { line, next: m ? m[1].trim() : '', dest: (a.bstatnNm || '').trim(), sec, msg: a.arvlMsg2, express: a.btrainSttus === '급행' || a.btrainSttus === 'ITX' };
  }).filter(a => a.line && a.sec != null && !a.express);
}
const arrivals = station => cached(subCache, TTL, station, async () => {
  const j = await getJson(`http://swopenapi.seoul.go.kr/api/subway/${encodeURIComponent(KEY)}/json/realtimeStationArrival/0/40/${encodeURIComponent(station)}`);
  const err = j.errorMessage;
  if (err && err.code !== 'INFO-000') {
    if (err.code === 'INFO-200') return []; // 해당 역 데이터 없음
    throw new Error(`${err.code} ${err.message}`);
  }
  if (j.code && j.code !== 'INFO-000') throw new Error(`${j.code} ${j.message}`);
  return parseArrivals(j);
});

/* ───────── 버스 도착 (공공데이터포털: 서울·경기·인천) ───────── */
const busIds = lazyJson('bus-ids.json');          // 정류장 번호 → [서울 ARS, 경기 정류소ID, 인천 정류소ID]
const routeIds = lazyJson('bus-route-ids.json');  // 노선 번호 → [권역 S/G/I, 원래 노선ID]
const busCache = new Map();
const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];
const msgSec = s => { s = s || ''; if (/곧 도착/.test(s)) return 30; const m = /(\d+)분(?:\s*(\d+)초)?/.exec(s); return m ? +m[1] * 60 + (+m[2] || 0) : null; };

// 서울: 정류소 고유번호(ARS)로 그 정류소의 모든 노선 도착 예정
const seoulStop = ars => cached(busCache, TTL, 'S' + ars, async () => {
  const j = await getJson(`http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?serviceKey=${goKey()}&arsId=${encodeURIComponent(ars)}&resultType=json`);
  const h = j.msgHeader || {};
  if (h.headerCd && h.headerCd !== '0' && h.headerCd !== '4') throw new Error(`서울 버스 ${h.headerCd} ${h.headerMsg || ''}`.trim());
  const out = [];
  for (const it of arr(j.msgBody && j.msgBody.itemList)) for (const n of [1, 2]) {
    if (/운행종료|출발대기/.test(it['arrmsg' + n] || '')) continue;
    const sec = [it['exps' + n], it['kals' + n], it['neus' + n], it['traTime' + n]].map(Number).find(v => v > 0) || msgSec(it['arrmsg' + n]);
    if (sec != null) out.push({ rid: String(it.busRouteId), sec });
  }
  return out;
});
// 경기: 정류소ID로 도착 예정 (v2)
const gbisStop = id => cached(busCache, TTL, 'G' + id, async () => {
  const j = await getJson(`https://apis.data.go.kr/6410000/busarrivalservice/v2/getBusArrivalListv2?serviceKey=${goKey()}&stationId=${encodeURIComponent(id)}&format=json`);
  const r = j.response || j;
  const h = r.msgHeader || {};
  if (h.resultCode != null && +h.resultCode !== 0 && +h.resultCode !== 4) throw new Error(`경기 버스 ${h.resultCode} ${h.resultMessage || ''}`.trim());
  const out = [];
  for (const it of arr(r.msgBody && r.msgBody.busArrivalList)) for (const n of [1, 2]) {
    const sec = +it['predictTimeSec' + n] || (+it['predictTime' + n] > 0 ? +it['predictTime' + n] * 60 : null);
    if (sec) out.push({ rid: String(it.routeId), sec });
  }
  return out;
});
// 인천: 정류소ID로 모든 노선 도착 예정 (XML)
const incheonStop = id => cached(busCache, TTL, 'I' + id, async () => {
  const t = await getText(`https://apis.data.go.kr/6280000/busArrivalService/getAllRouteBusArrivalList?serviceKey=${goKey()}&pageNo=1&numOfRows=100&bstopId=${encodeURIComponent(id)}`);
  const items = [...t.matchAll(/<itemList>([\s\S]*?)<\/itemList>/g)].map(m => m[1]);
  if (!items.length && apiError(t) && !/NORMAL|정상/.test(apiError(t))) throw new Error('인천 버스 ' + apiError(t));
  const tag = (x, k) => ((new RegExp(`<${k}>([^<]*)</${k}>`).exec(x) || [])[1] || '').trim();
  return items.map(x => ({ rid: tag(x, 'ROUTEID'), sec: +tag(x, 'ARRIVALESTIMATETIME') })).filter(a => a.sec > 0);
});
async function busArrival(stop, route) {
  const ids = busIds()[stop], rr = routeIds()[route];
  if (!ids || !rr) throw new Error('정류장이나 노선 번호가 맞지 않아요');
  const [ars, gid, iid] = ids, [rg, rid] = rr;
  let list;
  if (rg === 'S') { if (!ars) return []; list = await seoulStop(ars); }
  else if (rg === 'G') { if (!gid) return []; list = await gbisStop(gid); }
  else { const id = iid || gid; if (!id) return []; list = await incheonStop(id); }
  return list.filter(a => a.rid === String(rid)).map(a => Math.round(a.sec)).sort((a, b) => a - b);
}

/* ───────── 서울 도로 실시간 속도 (열린데이터광장 TrafficInfo, 링크마다 한 번 호출) ───────── */
const linkIds = lazyJson('traffic-ids.json');     // 링크 번호 → TOPIS 서비스링크 ID
const T_TTL = 5 * 60000;
const tCache = new Map();
const linkSpeed = id => cached(tCache, T_TTL, id, async () => {
  const j = await getJson(`http://openapi.seoul.go.kr:8088/${encodeURIComponent(OPEN_KEY)}/json/TrafficInfo/1/1/${encodeURIComponent(id)}`);
  const body = j.TrafficInfo;
  if (!body) { const r = j.RESULT || {}; if (r.CODE === 'INFO-200') return null; throw new Error(`${r.CODE || ''} ${r.MESSAGE || '도로 소통 응답 형식이 달라요'}`.trim()); }
  const row = arr(body.row)[0];
  const v = row ? +(row.prcs_spd != null ? row.prcs_spd : row.PRCS_SPD) : NaN;
  return v > 0 ? v : null;
});
async function linkSpeeds(idx) {
  const ids = linkIds(), out = {}, todo = idx.filter(i => ids[i] != null);
  let err = null;
  // 한꺼번에 몰리지 않게 6개씩
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async li => { try { const v = await linkSpeed(ids[li]); if (v) out[li] = v; } catch (e) { err = err || e; } }));
    if (err && !Object.keys(out).length) throw err;
  }
  return out;
}

/* ───────── HTTP ───────── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const send = (res, code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const fail = (res, e, who) => send(res, 502, { ok: false, error: e.name === 'TimeoutError' ? `${who} 응답이 늦어요` : e.message });

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/status') return send(res, 200, { realtime: !!KEY, bus: !!GO_KEY, traffic: !!OPEN_KEY, calls, ttl: TTL / 1000 });
  if (u.pathname === '/api/arrival') {
    if (!KEY) return send(res, 503, { ok: false, error: '인증키가 없어요 (.env의 SEOUL_API_KEY)' });
    const st = (u.searchParams.get('station') || '').replace(/역$/, '').trim();
    if (!st || st.length > 30) return send(res, 400, { ok: false, error: '역 이름이 필요해요' });
    try { return send(res, 200, { ok: true, station: st, list: await arrivals(st) }); } catch (e) { return fail(res, e, '서울 지하철 API'); }
  }
  if (u.pathname === '/api/bus-arrival') {
    if (!GO_KEY) return send(res, 503, { ok: false, error: '인증키가 없어요 (.env의 DATA_GO_KR_KEY)' });
    const stop = +u.searchParams.get('stop'), route = +u.searchParams.get('route');
    if (!Number.isInteger(stop) || !Number.isInteger(route) || stop < 0 || route < 0) return send(res, 400, { ok: false, error: '정류장과 노선 번호가 필요해요' });
    try { return send(res, 200, { ok: true, list: await busArrival(stop, route) }); } catch (e) { return fail(res, e, '버스 도착 API'); }
  }
  if (u.pathname === '/api/traffic') {
    if (!OPEN_KEY) return send(res, 503, { ok: false, error: '인증키가 없어요 (.env의 SEOUL_OPEN_KEY)' });
    const idx = [...new Set((u.searchParams.get('links') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0))].slice(0, 60);
    if (!idx.length) return send(res, 400, { ok: false, error: '링크 번호가 필요해요' });
    try { return send(res, 200, { ok: true, speeds: await linkSpeeds(idx), ttl: T_TTL / 1000 }); } catch (e) { return fail(res, e, '서울 도로 소통 API'); }
  }
  // 정적 파일 (data/, tools/, .env 는 내보내지 않는다)
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT + path.sep) || /[\\/](data|tools)[\\/]|[\\/]\.|server\.js$/.test(file.slice(ROOT.length))) return send(res, 404, 'not found', 'text/plain; charset=utf-8');
  fs.readFile(file, (err, buf) => err ? send(res, 404, 'not found', 'text/plain; charset=utf-8') : send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream'));
}).listen(PORT, () => {
  const on = (k, what) => `${what}: ${k ? '켜짐' : '꺼짐'}`;
  console.log(`빠른길  http://localhost:${PORT}`);
  console.log([on(KEY, '지하철 도착(SEOUL_API_KEY)'), on(GO_KEY, '버스 도착(DATA_GO_KR_KEY)'), on(OPEN_KEY, '도로 소통(SEOUL_OPEN_KEY)')].join(' · '));
  if (!KEY && !GO_KEY && !OPEN_KEY) console.log('키가 없으면 시간표와 월평균 속도로만 계산해요. .env.example을 참고해 .env를 만들면 켜져요.');
});
