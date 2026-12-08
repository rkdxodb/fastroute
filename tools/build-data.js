// 공공데이터 CSV → 앱용 노선망(network.json) 변환
// usage: node tools/build-data.js <dataDir> <out.json>
// 입력: krna_station_info_std.csv (국가철도공단 레일포털 역사정보 표준데이터, 좌표)
//       seoul_metro_interstation_240810.csv (서울교통공사 역간거리·소요시간)
//       seoul_metro_transfer_walk_20260831.csv (서울교통공사 환승역 거리·소요시간)
//       seoul_metro_operation_20240331.csv (서울교통공사 열차운행현황: 운행시격)
const fs = require('fs'), path = require('path');
const dataDir = process.argv[2], outFile = process.argv[3];
const cp949 = new TextDecoder('euc-kr');
const readText = (f, enc) => { const b = fs.readFileSync(path.join(dataDir, f)); return (enc === 'cp949' ? cp949.decode(b) : b.toString('utf8')).replace(/^﻿/, ''); };
function parseCSV(t) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.length > 1);
}
const norm = s => s.replace(/\(.*?\)/g, '').replace(/\s+/g, '').replace(/역$/, '');
const R = 6371000, rad = d => d * Math.PI / 180;
const dist = (a, b) => { const dLat = rad(b[0] - a[0]), dLng = rad(b[1] - a[1]); const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };

/* ───── 노선 정의 (운행 순서) ───── */
// hw: [출퇴근, 평시] 분. src 'seoul' = 서울교통공사 열차운행현황 공식값, 'est' = 공개 운행 정보 기반 추정
// v: 역간 시간이 공식 자료에 없는 구간을 좌표 거리로 추정할 때 쓰는 표정속도(km/h)
const L = (id, name, short, color, text) => ({ id, name, short, color, text: text || '#fff' });
const LINES = [
  L('1', '1호선', '1', '#0052A4'), L('2', '2호선', '2', '#00A84D'), L('3', '3호선', '3', '#EF7C1C'), L('4', '4호선', '4', '#00A5DE'),
  L('5', '5호선', '5', '#996CAC'), L('6', '6호선', '6', '#CD7C2F'), L('7', '7호선', '7', '#747F00'), L('8', '8호선', '8', '#E6186C'),
  L('9', '9호선', '9', '#BDB092', '#2B2410'), L('SBD', '신분당선', '신분당', '#D4003B'), L('SIB', '수인분당선', '수인분당', '#F5A200', '#2E2100'),
  L('GJ', '경의중앙선', '경의중앙', '#77C4A3', '#0D3324'), L('AR', '공항철도', '공항', '#0090D2'), L('GC', '경춘선', '경춘', '#0C8E72'),
  L('GG', '경강선', '경강', '#003DA5'), L('WS', '서해선', '서해', '#8FC31F', '#1F2E00'), L('SL', '신림선', '신림', '#6789CA'),
  L('UI', '우이신설선', '우이', '#B0CE18', '#263000'), L('EV', '용인에버라인', '에버', '#56AD2D'), L('UJ', '의정부경전철', '의정부', '#FDA600', '#2E1F00'),
  L('GM', '김포골드라인', '김포', '#AD8605'), L('I1', '인천1호선', '인천1', '#7CA8D5', '#0E2540'), L('I2', '인천2호선', '인천2', '#ED8B00', '#2E1A00'),
];
const S = (id, line, names, hw, src, v, extra) => ({ id, line, names: names.trim().split(/\s+/), hw, hwSrc: src, v, ...extra });
const SEQS = [
  S('1-yc', '1', '연천 전곡 청산 소요산', [30, 40], 'est', 45),
  S('1-uj', '1', '소요산 동두천 보산 동두천중앙 지행 덕정 덕계 양주 녹양 가능 의정부 회룡 망월사 도봉산 도봉 방학 창동 녹천 월계 광운대', [6, 10], 'est', 45),
  S('1-tr', '1', '광운대 석계 신이문 외대앞 회기 청량리 제기동 신설동 동묘앞 동대문 종로5가 종로3가 종각 시청 서울 남영 용산 노량진 대방 신길 영등포 신도림 구로', [3, 5], 'seoul', 40),
  S('1-gi', '1', '구로 구일 개봉 오류동 온수 역곡 소사 부천 중동 송내 부개 부평 백운 동암 간석 주안 도화 제물포 도원 동인천 인천', [4, 8], 'est', 42),
  S('1-gb', '1', '구로 가산디지털단지 독산 금천구청 석수 관악 안양 명학 금정 군포 당정 의왕 성균관대 화서 수원 세류 병점 세마 오산대 오산 진위 송탄 서정리 평택지제 평택 성환 직산 두정 천안', [6, 10], 'est', 48),
  S('1-as', '1', '천안 봉명 쌍용 아산 탕정 배방 온양온천 신창', [20, 40], 'est', 48),
  S('1-sd', '1', '병점 서동탄', [30, 40], 'est', 40),
  S('1-gm', '1', '금천구청 광명', [30, 50], 'est', 40),
  S('2-lp', '2', '시청 을지로입구 을지로3가 을지로4가 동대문역사문화공원 신당 상왕십리 왕십리 한양대 뚝섬 성수 건대입구 구의 강변 잠실나루 잠실 잠실새내 종합운동장 삼성 선릉 역삼 강남 교대 서초 방배 사당 낙성대 서울대입구 봉천 신림 신대방 구로디지털단지 대림 신도림 문래 영등포구청 당산 합정 홍대입구 신촌 이대 아현 충정로 시청', [2.5, 5.5], 'seoul', 32.5),
  S('2-ss', '2', '성수 용답 신답 용두 신설동', [7, 10], 'seoul', 36),
  S('2-sj', '2', '신도림 도림천 양천구청 신정네거리 까치산', [10, 10], 'seoul', 32.7),
  S('3', '3', '대화 주엽 정발산 마두 백석 대곡 화정 원당 원흥 삼송 지축 구파발 연신내 불광 녹번 홍제 무악재 독립문 경복궁 안국 종로3가 을지로3가 충무로 동대입구 약수 금호 옥수 압구정 신사 잠원 고속터미널 교대 남부터미널 양재 매봉 도곡 대치 학여울 대청 일원 수서 가락시장 경찰병원 오금', [3, 6.5], 'seoul', 34),
  S('4-sl', '4', '진접 오남 별내별가람 불암산 상계 노원 창동 쌍문 수유 미아 미아사거리 길음 성신여대입구 한성대입구 혜화 동대문 동대문역사문화공원 충무로 명동 회현 서울 숙대입구 삼각지 신용산 이촌 동작 총신대입구 사당 남태령', [2.5, 5.5], 'seoul', 40.1),
  S('4-as', '4', '남태령 선바위 경마공원 대공원 과천 정부과천청사 인덕원 평촌 범계 금정 산본 수리산 대야미 반월 상록수 한대앞 중앙 고잔 초지 안산 능길 정왕 오이도', [5, 10], 'est', 40),
  S('5-mn', '5', '방화 개화산 김포공항 송정 마곡 발산 우장산 화곡 까치산 신정 목동 오목교 양평 영등포구청 영등포시장 신길 여의도 여의나루 마포 공덕 애오개 충정로 서대문 광화문 종로3가 을지로4가 동대문역사문화공원 청구 신금호 행당 왕십리 마장 답십리 장한평 군자 아차산 광나루 천호 강동 길동 굽은다리 명일 고덕 상일동 강일 미사 하남풍산 하남시청 하남검단산', [2.5, 6.5], 'seoul', 33.1),
  S('5-mc', '5', '강동 둔촌동 올림픽공원 방이 오금 개롱 거여 마천', [5, 13], 'seoul', 33.1),
  S('6-lp', '6', '응암 역촌 불광 독바위 연신내 구산 응암', [4, 8], 'seoul', 29, { oneway: true }),
  S('6', '6', '응암 새절 증산 디지털미디어시티 월드컵경기장 마포구청 망원 합정 상수 광흥창 대흥 공덕 효창공원앞 삼각지 녹사평 이태원 한강진 버티고개 약수 청구 신당 동묘앞 창신 보문 안암 고려대 월곡 상월곡 돌곶이 석계 태릉입구 화랑대 봉화산 신내', [4, 8], 'seoul', 29),
  S('7', '7', '장암 도봉산 수락산 마들 노원 중계 하계 공릉 태릉입구 먹골 중화 상봉 면목 사가정 용마산 중곡 군자 어린이대공원 건대입구 자양 청담 강남구청 학동 논현 반포 고속터미널 내방 이수 남성 숭실대입구 상도 장승배기 신대방삼거리 보라매 신풍 대림 남구로 가산디지털단지 철산 광명사거리 천왕 온수 까치울 부천종합운동장 춘의 신중동 부천시청 상동 삼산체육관 굴포천 부평구청 산곡 석남', [2.5, 6], 'seoul', 32.3),
  S('8', '8', '별내 다산 동구릉 구리 장자호수공원 암사역사공원 암사 천호 강동구청 몽촌토성 잠실 석촌 송파 가락시장 문정 장지 복정 남위례 산성 남한산성입구 단대오거리 신흥 수진 모란', [4.5, 8.5], 'seoul', 32.7),
  S('9', '9', '개화 김포공항 공항시장 신방화 마곡나루 양천향교 가양 증미 등촌 염창 신목동 선유도 당산 국회의사당 여의도 샛강 노량진 노들 흑석 동작 구반포 신반포 고속터미널 사평 신논현 언주 선정릉 삼성중앙 봉은사 종합운동장 삼전 석촌고분 석촌 송파나루 한성백제 올림픽공원 둔촌오륜 중앙보훈병원', [4, 7], 'est', 33),
  S('SBD', 'SBD', '신사 논현 신논현 강남 양재 양재시민의숲 청계산입구 판교 정자 미금 동천 수지구청 성복 상현 광교중앙 광교', [5, 8], 'est', 50),
  S('SIB-n', 'SIB', '청량리 왕십리 서울숲 압구정로데오 강남구청 선정릉 선릉 한티 도곡 구룡 개포동 대모산입구 수서 복정 가천대 태평 모란 야탑 이매 서현 수내 정자 미금 오리 죽전 보정 구성 신갈 기흥 상갈 청명 영통 망포 매탄권선 수원시청 매교 수원', [5, 10], 'est', 36),
  S('SIB-s', 'SIB', '수원 고색 오목천 어천 야목 사리 한대앞 중앙 고잔 초지 안산 능길 정왕 오이도 달월 월곶 소래포구 인천논현 호구포 남동인더스파크 원인재 연수 송도 인하대 숭의 신포 인천', [10, 15], 'est', 40),
  S('GJ', 'GJ', '문산 파주 월롱 금촌 금릉 운정 야당 탄현 일산 풍산 백마 곡산 대곡 능곡 행신 강매 한국항공대 수색 디지털미디어시티 가좌 홍대입구 서강대 공덕 효창공원앞 용산 이촌 서빙고 한남 옥수 응봉 왕십리 청량리 회기 중랑 상봉 망우 양원 구리 도농 양정 덕소 도심 팔당 운길산 양수 신원 국수 아신 오빈 양평@GJ 원덕 용문', [8, 15], 'est', 45),
  S('GJ-sl', 'GJ', '가좌 신촌@GJ 서울', [25, 30], 'est', 35),
  S('GJ-jp', 'GJ', '용문 지평', [40, 60], 'est', 50),
  S('GC', 'GC', '청량리 회기 중랑 상봉 망우 신내 갈매 별내 퇴계원 사릉 금곡 평내호평 천마산 마석 대성리 청평 상천 가평 굴봉산 백양리 강촌 김유정 남춘천 춘천', [12, 20], 'est', 55),
  S('AR', 'AR', '서울 공덕 홍대입구 디지털미디어시티 마곡나루 김포공항 계양 검암 청라국제도시 영종 운서 공항화물청사 인천공항1터미널 인천공항2터미널', [6, 10], 'est', 55),
  S('GG', 'GG', '판교 성남 이매 삼동 경기광주 초월 곤지암 신둔도예촌 이천 부발 세종대왕릉 여주', [10, 15], 'est', 55),
  S('WS', 'WS', '일산 풍산 백마 곡산 대곡 능곡 김포공항 원종 부천종합운동장 소사 소새울 시흥대야 신천 신현 시흥시청 시흥능곡 달미 선부 초지 시우 원시', [15, 20], 'est', 50),
  S('SL', 'SL', '샛강 대방 서울지방병무청 보라매 보라매공원 보라매병원 당곡 신림 서원 서울대벤처타운 관악산', [3.5, 5], 'est', 28),
  S('UI', 'UI', '북한산우이 솔밭공원 4.19민주묘지 가오리 화계 삼양 삼양사거리 솔샘 북한산보국문 정릉 성신여대입구 보문 신설동', [4, 6], 'est', 28),
  S('EV', 'EV', '기흥 강남대 지석 어정 동백 초당 삼가 시청·용인대 명지대 김량장 용인중앙시장 고진 보평 둔전 전대·에버랜드', [3, 6], 'est', 32),
  S('UJ', 'UJ', '발곡 회룡 범골 경전철의정부 의정부시청 흥선 의정부중앙 동오 새말 경기도청북부청사 효자 곤제 어룡 송산 탑석', [4, 6], 'est', 30),
  S('GM', 'GM', '양촌 구래 마산 장기 운양 걸포북변 사우 풍무 고촌 김포공항', [3, 6], 'est', 38),
  S('I1', 'I1', '검단호수공원 신검단중앙 아라 계양 귤현 박촌 임학 계산 경인교대입구 작전 갈산 부평구청 부평시장 부평 동수 부평삼거리 간석오거리 인천시청 예술회관 인천터미널 문학경기장 선학 신연수 원인재 동춘 동막 캠퍼스타운 테크노파크 지식정보단지 인천대입구 센트럴파크 국제업무지구 송도달빛축제공원', [4, 7], 'est', 32),
  S('I2', 'I2', '검단오류 왕길 검단사거리 마전 완정 독정 검암 검바위 아시아드경기장 서구청 가정 가정중앙시장 석남 서부여성회관 인천가좌 가재울 주안국가산단 주안 시민공원 석바위시장 인천시청 석천사거리 모래내시장 만수 남동구청 인천대공원 운연', [3, 6], 'est', 32),
];
// 같은 노선 안에서 갈아타지 않고 이어 달리는 구간
const THROUGH = [['1-uj', '1-tr'], ['1-tr', '1-gi'], ['1-tr', '1-gb'], ['1-gb', '1-as'], ['1-gb', '1-sd'], ['4-sl', '4-as'], ['5-mn', '5-mc'], ['6-lp', '6'], ['SIB-n', 'SIB-s'], ['GJ', 'GJ-jp']];
// 이름이 같아도 서로 다른 역 (노선별로 분리)
const SPLIT_BY_LINE = { '신촌': ['GJ'], '양평': ['GJ'] };
const ALIAS = { '이수': '총신대입구', '당고개': '불암산' };
// 원본 좌표가 이웃 역과 겹치는 등 명백히 잘못된 역 → 앞뒤 역 중간점으로 보정 (마곡: 발산과 6m 차이로 기재됨)
const FIX_INTERP = ['마곡'];

/* ───── 역 좌표 ───── */
const st = parseCSV(readText('krna_station_info_std.csv'));
const H = st[0], ix = n => H.indexOf(n);
const rowsByName = {};
for (const r of st.slice(1)) {
  const lat = +r[ix('역위도')], lng = +r[ix('역경도')];
  if (!lat || !lng) continue;
  let nm = norm(r[ix('역사명')]); nm = ALIAS[nm] || nm;
  (rowsByName[nm] = rowsByName[nm] || []).push({ lat, lng, line: r[ix('노선명')], op: r[ix('운영기관명')] });
}
// 수도권 범위(위도 36.7~38.2, 경도 126.4~127.9) 밖 행 제외
for (const k in rowsByName) { rowsByName[k] = rowsByName[k].filter(p => p.lat > 36.7 && p.lat < 38.2 && p.lng > 126.4 && p.lng < 127.9); if (!rowsByName[k].length) delete rowsByName[k]; }

/* ───── 역(환승 단위) 만들기 ───── */
const complexes = [], cIndex = {};
const problems = [];
function complexFor(rawName, lineId) {
  let [nm, tag] = rawName.split('@'); nm = ALIAS[nm] || nm;
  const split = SPLIT_BY_LINE[nm] && SPLIT_BY_LINE[nm].includes(lineId);
  const key = split ? nm + '@' + lineId : nm;
  if (cIndex[key] != null) return cIndex[key];
  const cands = FIX_INTERP.includes(nm) ? null : rowsByName[nm];
  if (!cands) {   // 좌표가 없거나 수도권 밖으로 잘못 들어간 역: 노선 앞뒤 역의 중간점으로 보정
    problems.push('좌표 보정(앞뒤 역 중간점): ' + nm + ' (' + lineId + ')');
    cIndex[key] = complexes.length;
    complexes.push({ name: nm, key, lat: null, lng: null, lines: [], fixed: true });
    return cIndex[key];
  }
  // 분리 대상이면 해당 노선명 행을 고른다
  let pts = cands;
  if (nm === '신촌') pts = cands.filter(p => split ? /경의/.test(p.line) : !/경의/.test(p.line));
  if (nm === '양평') pts = cands.filter(p => split ? /경의/.test(p.line) : /5호선/.test(p.line));
  if (!pts.length) { problems.push('분리 실패: ' + nm); pts = cands; }
  const lat = pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng = pts.reduce((a, p) => a + p.lng, 0) / pts.length;
  const spread = Math.max(...pts.map(p => dist([lat, lng], [p.lat, p.lng])));
  if (spread > 700) problems.push(`좌표 편차 ${Math.round(spread)}m: ${nm}`);
  cIndex[key] = complexes.length;
  complexes.push({ name: nm, key, lat: +lat.toFixed(6), lng: +lng.toFixed(6), lines: [] });
  return cIndex[key];
}

/* ───── 공식 역간 소요시간 ───── */
const inter = parseCSV(readText('seoul_metro_interstation_240810.csv', 'cp949'));
const official = {}; // `${line}|${a}|${b}` → 분
const branchPrev = { '2|용답': '성수', '2|도림천': '신도림', '5|둔촌동': '강동' };
let prevName = null, prevLine = null;
for (const r of inter.slice(1)) {
  const line = r[1].trim(); let nm = norm(r[2]); nm = ALIAS[nm] || nm;
  const [mm, ss] = r[3].split(':').map(Number); const min = mm + ss / 60;
  if (line !== prevLine) { prevLine = line; prevName = nm; continue; }
  const p = branchPrev[line + '|' + nm] || prevName;
  if (min > 0) { official[`${line}|${p}|${nm}`] = min; official[`${line}|${nm}|${p}`] = min; }
  prevName = nm;
}

/* ───── 노선 구간 ───── */
const seqOut = [];
const calib = [];
// 서울교통공사 역간 소요시간은 달리는 시간만 담겨 있다 (2호선 순환 합계 65분 vs 실제 한 바퀴 약 88분).
// 역마다 문 여닫는 정차시간 30초를 더해 실제 운행시간에 맞춘다. 추정값은 정차를 포함한 표정속도로 계산하므로 그대로 둔다.
const DWELL = 0.5;
for (const s of SEQS) {
  const ids = s.names.map(n => complexFor(n, s.line));
  ids.forEach((c, i) => {
    const x = complexes[c]; if (x.lat != null) return;
    const a = complexes[ids[i - 1]], b = complexes[ids[i + 1]];
    if (a && b && a.lat != null && b.lat != null) { x.lat = +((a.lat + b.lat) / 2).toFixed(6); x.lng = +((a.lng + b.lng) / 2).toFixed(6); }
  });
  ids.forEach(c => { if (!complexes[c].lines.includes(s.line)) complexes[c].lines.push(s.line); });
  const times = [], srcs = [];
  for (let i = 1; i < ids.length; i++) {
    const a = complexes[ids[i - 1]], b = complexes[ids[i]];
    const d = dist([a.lat, a.lng], [b.lat, b.lng]);
    const est = Math.max(1, d * 1.12 / 1000 / s.v * 60);
    const raw = official[`${s.line}|${a.name}|${b.name}`];
    const off = raw ? raw + DWELL : 0;
    if (off) calib.push([off, est, s.line]);
    times.push(+(off || est).toFixed(1)); srcs.push(off ? 1 : 0);
    if (d < 150) problems.push(`이웃 역 좌표가 ${Math.round(d)}m로 겹침: ${a.name}→${b.name} (${s.id})`);
    if (d > 9000) problems.push(`역간 ${Math.round(d / 100) / 10}km: ${a.name}→${b.name} (${s.id})`);
  }
  seqOut.push({ id: s.id, line: s.line, st: ids, t: times, off: srcs, hw: s.hw, hwSrc: s.hwSrc, oneway: !!s.oneway });
}
const mae = calib.reduce((a, c) => a + Math.abs(c[0] - c[1]), 0) / calib.length;

/* ───── 환승 도보 시간 ───── */
const tr = parseCSV(readText('seoul_metro_transfer_walk_20260831.csv', 'cp949'));
const lineByName = n => {
  n = n.replace(/\s/g, '');
  const m = n.match(/^(\d)호선?$/); if (m) return m[1];
  const map = { 공항철도: 'AR', 경의중앙선: 'GJ', 우이신설선: 'UI', 수인분당선: 'SIB', 분당선: 'SIB', 신분당선: 'SBD', 경춘선: 'GC', 경강선: 'GG', 서해선: 'WS', 신림선: 'SL', 의정부경전철: 'UJ', 김포골드라인: 'GM', 인천1호선: 'I1', 인천2호선: 'I2', 에버라인: 'EV' };
  return map[n] || null;
};
const transfers = {}; let trUsed = 0;
for (const r of tr.slice(1)) {
  const from = r[1].trim().replace(/호선$/, ''), to = lineByName(r[3]);
  let nm = norm(r[2]); nm = ALIAS[nm] || nm;
  if (!to) continue;
  const c = cIndex[nm]; if (c == null) continue;
  const [mm, ss] = r[5].split(':').map(Number);
  transfers[`${c}|${from}|${to}`] = [+(mm + ss / 60).toFixed(2), +r[4]];
  trUsed++;
}

/* ───── 가까운 역끼리 도보 연결 (다른 역, 직선 500m 이내) ───── */
const walks = [];
for (let i = 0; i < complexes.length; i++) for (let j = i + 1; j < complexes.length; j++) {
  const d = dist([complexes[i].lat, complexes[i].lng], [complexes[j].lat, complexes[j].lng]);
  if (d < 500) walks.push([i, j, Math.round(d)]);
}

const lineIds = LINES.map(l => l.id);
const segTotal = seqOut.reduce((a, s) => a + s.t.length, 0), segOff = seqOut.reduce((a, s) => a + s.off.filter(Boolean).length, 0);
const out = {
  built: new Date().toISOString().slice(0, 10),
  meta: { stations: complexes.length, segTotal, segOff, mae: +mae.toFixed(2), transfers: trUsed, fixed: complexes.filter(c => c.fixed).map(c => c.name) },
  lines: LINES,
  stations: complexes.map(c => { const r = [c.name, c.lat, c.lng, c.lines.sort((a, b) => lineIds.indexOf(a) - lineIds.indexOf(b))]; if (c.fixed) r.push(1); return r; }),
  seqs: seqOut,
  through: THROUGH,
  transfers,
  walks,
};
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`stations ${complexes.length}, seqs ${seqOut.length}, segments ${seqOut.reduce((a, s) => a + s.t.length, 0)} (official ${seqOut.reduce((a, s) => a + s.off.filter(Boolean).length, 0)}), transfers ${trUsed}, walks ${walks.length}`);
console.log(`estimate vs official MAE ${mae.toFixed(2)} min, bias ${(calib.reduce((a, c) => a + c[1] - c[0], 0) / calib.length).toFixed(2)} min over ${calib.length} segments`);
console.log(`size ${(fs.statSync(outFile).size / 1024).toFixed(1)} KB`);
if (problems.length) console.log('PROBLEMS:\n' + problems.join('\n'));
