// 서울교통공사 지하철혼잡도정보(1~8호선, 역·방향별 30분 평균) → data/congestion.json
// network.json의 역 번호에 맞춰 '어느 역에서 어느 역으로 가는 열차'의 혼잡도로 바꿔 둔다.
// network.json을 다시 만들면 이것도 다시 돌려야 한다.
// usage: node tools/build-congestion.js
const fs = require('fs'), path = require('path');
const { table } = require('./lib-csv');
const ROOT = path.join(__dirname, '..');
const CSV = path.join(ROOT, 'data', 'dl', 'seoul_metro_congestion', 'congestion.csv');
const net = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'network.json'), 'utf8'));
const all = table(CSV);
const SLOTS = Object.keys(all[0]).filter(k => /^\d\d:\d\d~/.test(k));
// 시트 3개(평일·토요일·일요일)를 이어 붙인 파일이라 같은 역·방향이 세 번 나온다
const per = Math.round(all.length / 3);
const days = [all.slice(0, per), all.slice(per, per * 2), all.slice(per * 2)];
const norm = s => s.replace(/\(.*?\)/g, '').replace(/\s+/g, '').replace(/역$/, '');
const ALIAS = { '이수': '총신대입구', '성수E': '성수', '응암S': '응암' };

// 역(호선|이름) → { num, inc: 역번호가 커지는 방향 행, dec: 작아지는 방향 행 }
// 하선·내선 = 역번호가 커지는 방향, 상선·외선 = 작아지는 방향 (아침 출근 흐름으로 확인: 4호선 혜화 하선 08시 131%)
const INC = { 하선: 1, 내선: 1, 상선: 0, 외선: 0 };
const st = new Map(), rowsOut = [];
const enc = r => SLOTS.map(k => { const v = Math.round(+r[k] || 0); return String.fromCharCode(48 + Math.max(0, Math.min(250, v))); }).join('');
days[0].forEach((r, i) => {
  const line = r['호선'].replace('호선', ''), name = norm(ALIAS[r['역명']] || r['역명']);
  const key = line + '|' + name + (r['역명'] === '성수E' ? '|E' : '');
  const same = d => days[d].find(x => x['호선'] === r['호선'] && x['역명'] === r['역명'] && x['상하구분'] === r['상하구분']) || r;
  let s = st.get(key); if (!s) st.set(key, s = { num: +r['역번호'], name });
  s[INC[r['상하구분']] ? 'inc' : 'dec'] = rowsOut.length;
  rowsOut.push([line, r['역명'], r['상하구분'], enc(r), enc(same(1)), enc(same(2))]);
});

// 노선 순서(seq)의 이웃한 두 역마다 방향을 정한다
const ourName = i => norm(net.stations[i][0]);
const pair = {}; let hit = 0, miss = 0;
const numOf = (line, i, branch) => { const s = st.get(line + '|' + ourName(i) + (branch ? '|E' : '')) || st.get(line + '|' + ourName(i)); return s; };
for (const q of net.seqs) {
  const line = q.line; if (!/^[1-8]$/.test(line)) continue;
  const branch = q.id === '2-ss';
  const loop = q.st[0] === q.st[q.st.length - 1];
  const sts = loop ? q.st.slice(0, -1) : q.st;
  const n = sts.length;
  // 지선 번호(2111 = 211-1)는 본선 번호 뒤에 오도록 맞춘다
  const val = num => num > 1000 && line === '2' ? Math.floor(num / 10) + (num % 10) / 10 : num;
  for (let p = 0; p < n; p++) for (const dir of [1, -1]) {
    const pb = p + dir; if (!loop && (pb < 0 || pb >= n)) continue;
    const a = sts[p], b = sts[(pb + n) % n];
    const A = numOf(line, a, branch && p > 0); if (!A) { miss++; continue; }
    let B = numOf(line, b, branch && (pb + n) % n > 0), inc;
    if (B && B !== A) {
      const na = val(A.num), nb = val(B.num);
      inc = nb > na;
      if (loop && Math.abs(nb - na) > 20) inc = !inc; // 2호선 243(충정로) ↔ 201(시청) 이음매
    } else {
      // 다음 역이 자료 밖(예: 1호선 서울역 → 남영)이면 반대쪽 이웃으로 방향을 뒤집어 정한다
      const pc = p - dir; if (pc < 0 || pc >= n) { miss++; continue; }
      const C = numOf(line, sts[pc], branch); if (!C || C === A) { miss++; continue; }
      inc = !(val(C.num) > val(A.num));
    }
    const row = inc ? A.inc : A.dec;
    if (row == null) { miss++; continue; }
    pair[`${line}:${a}>${b}`] = row; hit++;
  }
}
const doc = { built: new Date().toISOString().slice(0, 10), src: '서울교통공사 지하철혼잡도정보 (2026-09-30 기준, 1~8호선)', start: 330, step: 30, n: SLOTS.length, days: ['평일', '토요일', '일요일'], rows: rowsOut.map(r => [r[0], r[1], r[2], r[3], r[4], r[5]]), pair };
fs.writeFileSync(path.join(ROOT, 'data', 'congestion.json'), JSON.stringify(doc));
console.log(`역·방향 ${rowsOut.length}, 구간 방향 연결 ${hit}, 못 맞춘 곳 ${miss}, 시간대 ${SLOTS.length} (${SLOTS[0]} ~ ${SLOTS[SLOTS.length - 1]}), ${(fs.statSync(path.join(ROOT, 'data', 'congestion.json')).size / 1024).toFixed(0)} KB`);
// 표본: 4호선 혜화 → 동대문 (하선, 역번호 커짐) 평일 08:00
const hy = net.stations.findIndex(s => norm(s[0]) === '혜화'), dd = net.stations.findIndex(s => norm(s[0]) === '동대문');
const k = `4:${hy}>${dd}`; console.log('표본', k, pair[k] != null ? rowsOut[pair[k]].slice(0, 3).join(' ') + ' 08:00 ' + (rowsOut[pair[k]][3].charCodeAt(5) - 48) + '%' : '없음');
