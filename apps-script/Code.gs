/**
 * 2026 정보보호 페스타 — Google Apps Script 확장 백엔드 코드 (Code.gs)
 *
 * 기존 설문지 응답 시트를 변경하지 않고,
 * 동일한 스프레드시트에 [당첨자 명단], [추첨 이력], [경품 목록], [행사 설정] 시트를 자동 생성하여
 * 서버 측 공정 추첨(CSPRNG/LockService) 및 영구 저장을 처리합니다.
 *
 * 배포 방법:
 * 1. 연결된 Google Sheets -> [확장 프로그램] -> [Apps Script] 열기
 * 2. 기존 register / participants / count 로직 아래 또는 전체를 이 스크립트로 업데이트
 * 3. 스크립트 속성(Script Properties)에 API_SECRET 설정
 * 4. [배포] -> [배포 관리] -> 새 버전으로 웹 앱 배포 (실행 주체: 나, 액세스 권한: 모든 사용자)
 */

var SHEET_NAMES = {
  RESPONSES: '설문지 응답',
  WINNERS: '당첨자 명단',
  HISTORY: '추첨 이력',
  PRIZES: '경품 목록',
  SETTINGS: '행사 설정',
  ABSENT_EXCLUDED: '불참 제외',
};

function getApiSecret_() {
  return PropertiesService.getScriptProperties().getProperty('API_SECRET') || '';
}

function verifyToken_(token) {
  var expected = String(getApiSecret_()).trim();
  return Boolean(expected) && token === expected;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length > 0) {
      sheet.appendRow(headers);
    }
  }
  return sheet;
}

function getSetting_(key, defaultValue) {
  var sheet = getOrCreateSheet_(SHEET_NAMES.SETTINGS, ['키', '값', '수정시각']);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === key) {
      return String(rows[i][1]);
    }
  }
  return defaultValue;
}

function setSetting_(key, value) {
  var sheet = getOrCreateSheet_(SHEET_NAMES.SETTINGS, ['키', '값', '수정시각']);
  var rows = sheet.getDataRange().getValues();
  var now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === key) {
      sheet.getRange(i + 1, 2, 1, 2).setValues([[String(value), now]]);
      return;
    }
  }
  sheet.appendRow([key, String(value), now]);
}

function readValidParticipants_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var responseSheet = ss.getSheetByName(SHEET_NAMES.RESPONSES) || sheets[0];
  var values = responseSheet.getDataRange().getValues();
  var seen = {};
  var participants = [];
  var totalResponses = Math.max(0, values.length - 1);
  var duplicateCount = 0;

  for (var i = 1; i < values.length; i++) {
    var row = values[i];
    var stamp = row[0] ? new Date(row[0]) : null;
    var ts = stamp && !isNaN(stamp.getTime()) ? Utilities.formatDate(stamp, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss') : '';
    var dept = String(row[1] || '').trim();
    var name = String(row[2] || '').trim();
    if (!dept || !name) continue;

    var dedupeKey = dept + '||' + name;
    if (seen[dedupeKey]) {
      duplicateCount++;
      continue;
    }
    seen[dedupeKey] = true;
    participants.push({
      id: 'RESP-' + (i + 1),
      number: participants.length + 1,
      department: dept,
      name: name,
      timestamp: ts,
    });
  }

  return {
    totalResponses: totalResponses,
    validCount: participants.length,
    duplicateCount: duplicateCount,
    participantCount: participants.length,
    participants: participants,
  };
}

function handleDraw_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    var requestId = String(body.requestId || '').trim();
    var prizeId = String(body.prizeId || '').trim();
    var prizeRank = String(body.prizeRank || '').trim();
    var prizeName = String(body.prizeName || '').trim();
    var allowDuplicates = body.allowDuplicates === true;
    var excludedIds = Array.isArray(body.excludedIds) ? body.excludedIds : [];
    var excludedMap = readAbsentExcludedMap_();
    for (var e = 0; e < excludedIds.length; e++) excludedMap[String(excludedIds[e])] = true;

    if (!requestId || !prizeName) {
      return jsonResponse_({ success: false, code: 'INVALID_PARAMS', message: '추첨 요청 정보가 올바르지 않습니다.' });
    }

    var winnersSheet = getOrCreateSheet_(SHEET_NAMES.WINNERS, [
      '추첨 회차 ID', '요청 ID', '경품 ID', '경품 등급', '경품명', '당첨자 응답 ID', '참가번호', '소속', '이름', '당첨 일시', '상태', '무효 사유'
    ]);
    var historySheet = getOrCreateSheet_(SHEET_NAMES.HISTORY, [
      '추첨 요청 ID', '회차 ID', '경품명', '추첨 시작 시각', '당첨자 ID', '소속', '이름', '추첨 결과', '무효화 여부', '처리 시각'
    ]);

    // 멱등성 체크: 동일 requestId 재전송 시 기존 결과 반환
    var existingWinners = winnersSheet.getDataRange().getValues();
    var confirmedWinnerIds = {};
    var awarded = 0;
    for (var i = 1; i < existingWinners.length; i++) {
      var wRow = existingWinners[i];
      if (String(wRow[1]) === requestId) {
        return jsonResponse_({
          success: true,
          code: 'DRAW_IDEMPOTENT',
          winner: {
            roundId: String(wRow[0]),
            requestId: String(wRow[1]),
            prizeId: String(wRow[2]),
            prizeRank: String(wRow[3]),
            prizeName: String(wRow[4]),
            participantId: String(wRow[5]),
            participantNumber: Number(wRow[6]),
            department: String(wRow[7]),
            name: String(wRow[8]),
            drawnAt: String(wRow[9]),
            status: String(wRow[10]),
          },
        });
      }
      if (String(wRow[10]) === 'CONFIRMED') {
        if (String(wRow[2]) === prizeId) awarded++;
        confirmedWinnerIds[String(wRow[5])] = true;
      }
    }

    if (Number(body.prizeQuantity) > 0 && awarded >= Number(body.prizeQuantity)) {
      return jsonResponse_({success:false, code:'PRIZE_FULL', message:'이미 정원이 찬 경품입니다. 이력을 확인하세요.'});
    }
    var allData = readValidParticipants_();
    var candidates = [];
    for (var j = 0; j < allData.participants.length; j++) {
      var p = allData.participants[j];
      if (excludedMap[p.id]) continue;
      if (!allowDuplicates && confirmedWinnerIds[p.id]) continue;
      candidates.push(p);
    }

    if (candidates.length === 0) {
      return jsonResponse_({ success: false, code: 'NO_ELIGIBLE_CANDIDATES', message: '추첨 가능한 대상자가 없습니다.' });
    }

    // 암호학적 난수 시드 기반 균등 선정
    var uuidBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + ':' + requestId + ':' + Date.now());
    var randInt = ((uuidBytes[0] & 0xff) << 24) | ((uuidBytes[1] & 0xff) << 16) | ((uuidBytes[2] & 0xff) << 8) | (uuidBytes[3] & 0xff);
    var pickedIndex = Math.abs(randInt) % candidates.length;
    var winner = candidates[pickedIndex];

    var nowStr = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    var roundId = 'ROUND-' + Utilities.formatString('%03d', existingWinners.length);

    winnersSheet.appendRow([
      roundId, requestId, prizeId, prizeRank, prizeName,
      winner.id, winner.number, winner.department, winner.name, nowStr, 'CONFIRMED', ''
    ]);
    historySheet.appendRow([
      requestId, roundId, prizeRank + ' ' + prizeName, nowStr,
      winner.id, winner.department, winner.name, 'WON', false, nowStr
    ]);

    return jsonResponse_({
      success: true,
      code: 'DRAW_CONFIRMED',
      candidateCount: candidates.length,
      winner: {
        roundId: roundId,
        requestId: requestId,
        prizeId: prizeId,
        prizeRank: prizeRank,
        prizeName: prizeName,
        participantId: winner.id,
        participantNumber: winner.number,
        department: winner.department,
        name: winner.name,
        drawnAt: nowStr,
        status: 'CONFIRMED',
      },
    });
  } finally {
    lock.releaseLock();
  }
}

function handleDrawHistory_() {
  var winnersSheet = getOrCreateSheet_(SHEET_NAMES.WINNERS, [
    '추첨 회차 ID', '요청 ID', '경품 ID', '경품 등급', '경품명', '당첨자 응답 ID', '참가번호', '소속', '이름', '당첨 일시', '상태', '무효 사유'
  ]);
  var historySheet = getOrCreateSheet_(SHEET_NAMES.HISTORY, [
    '추첨 요청 ID', '회차 ID', '경품명', '추첨 시작 시각', '당첨자 ID', '소속', '이름', '추첨 결과', '무효화 여부', '처리 시각'
  ]);

  var wRows = winnersSheet.getDataRange().getValues();
  var winners = [];
  for (var i = wRows.length - 1; i >= 1; i--) {
    var r = wRows[i];
    winners.push({
      roundId: String(r[0]),
      requestId: String(r[1]),
      prizeId: String(r[2]),
      prizeRank: String(r[3]),
      prizeName: String(r[4]),
      participantId: String(r[5]),
      participantNumber: Number(r[6]),
      department: String(r[7]),
      name: String(r[8]),
      drawnAt: String(r[9]),
      status: String(r[10]),
      invalidateReason: String(r[11] || ''),
    });
  }

  var hRows = historySheet.getDataRange().getValues();
  var history = [];
  for (var j = hRows.length - 1; j >= 1; j--) {
    var h = hRows[j];
    history.push({
      requestId: String(h[0]),
      roundId: String(h[1]),
      prizeName: String(h[2]),
      startedAt: String(h[3]),
      participantId: String(h[4]),
      department: String(h[5]),
      name: String(h[6]),
      result: String(h[7]),
      invalidated: h[8] === true || String(h[8]).toUpperCase() === 'TRUE',
      processedAt: String(h[9]),
    });
  }

  return jsonResponse_({ success: true, winners: winners, history: history });
}

function readAbsentExcludedMap_() {
  var map = {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAMES.ABSENT_EXCLUDED);
  if (!sheet) return map;
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    var pid = String(rows[i][0] || '').trim();
    if (pid) map[pid] = true;
  }
  return map;
}

function recordAbsentExcluded_(participantId, roundId, reason) {
  var pid = String(participantId || '').trim();
  if (!pid) return;
  var sheet = getOrCreateSheet_(SHEET_NAMES.ABSENT_EXCLUDED, [
    '참가자 ID', '취소 회차 ID', '사유', '처리 시각'
  ]);
  var rows = sheet.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) {
    if (String(rows[i][0] || '').trim() === pid) return;
  }
  var nowStr = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  sheet.appendRow([pid, String(roundId || ''), String(reason || '현장 불참'), nowStr]);
}

function handleInvalidateWinner_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var roundId = String(body.roundId || '').trim();
    var reason = String(body.reason || '관리자 무효 처리').trim();
    var participantId = String(body.participantId || '').trim();
    var markAbsent = body.markAbsent === true;
    var winnersSheet = getOrCreateSheet_(SHEET_NAMES.WINNERS, []);
    var historySheet = getOrCreateSheet_(SHEET_NAMES.HISTORY, []);
    var nowStr = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');

    var wRows = winnersSheet.getDataRange().getValues();
    var updated = false;
    for (var i = 1; i < wRows.length; i++) {
      if (String(wRows[i][0]) === roundId) {
        winnersSheet.getRange(i + 1, 11, 1, 2).setValues([['INVALIDATED', reason]]);
        if (!participantId) {
          participantId = String(wRows[i][5] || '').trim();
        }
        updated = true;
        break;
      }
    }

    var hRows = historySheet.getDataRange().getValues();
    for (var j = 1; j < hRows.length; j++) {
      if (String(hRows[j][1]) === roundId) {
        historySheet.getRange(j + 1, 8, 1, 3).setValues([['INVALIDATED', true, nowStr]]);
        break;
      }
    }

    if (updated && markAbsent && participantId) {
      recordAbsentExcluded_(participantId, roundId, reason);
    }

    return jsonResponse_({
      success: updated,
      code: updated ? 'INVALIDATED' : 'NOT_FOUND',
      message: updated ? '당첨이 무효 처리되었습니다.' : '해당 회차를 찾을 수 없습니다.',
    });
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return ContentService.createTextOutput('API_RUNNING').setMimeType(ContentService.MimeType.TEXT);
}

function registerParticipant_(body) {
  var department = String(body.department || '').trim();
  var name = String(body.name || '').trim();
  if (!department || !name || body.agreed !== true) {
    return jsonResponse_({success:false, code:'INVALID_PARAMS', message:'신청 정보를 확인하세요.'});
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (getSetting_('registrationClosed', 'false') === 'true') {
      return jsonResponse_({success:false, code:'CLOSED', message:'접수가 마감되었습니다.'});
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName(SHEET_NAMES.RESPONSES) || ss.getSheets()[0];
    if (Object.keys(SHEET_NAMES).some(function(k) {
      return k !== 'RESPONSES' && SHEET_NAMES[k] === sheet.getName();
    })) return jsonResponse_({success:false, message:'설문지 응답 시트를 확인하세요.'});
    if (!sheet.getLastRow()) sheet.appendRow(['타임스탬프','소속','이름','동의']);
    var data = readValidParticipants_();
    if (data.participants.some(function(p) {return p.department === department && p.name === name;})) {
      return jsonResponse_({success:false, code:'DUPLICATE', message:'이미 신청했습니다.'});
    }
    var now = new Date();
    function literal(s) {return /^[=+@-]/.test(s) ? "'" + s : s;}
    sheet.appendRow([now, literal(department), literal(name), '동의']);
    SpreadsheetApp.flush();
    return jsonResponse_({success:true, code:'REGISTERED', participant:{
      id:'RESP-' + sheet.getLastRow(), number:data.validCount + 1, department:department,
      name:name, timestamp:Utilities.formatDate(now,'Asia/Seoul','yyyy-MM-dd HH:mm:ss')
    }});
  } finally { lock.releaseLock(); }
}

function doPost(e) {
  try {
    return dispatchPost_(e);
  } catch (err) {
    // No request bodies, field values, URLs or exception text in responses or logs.
    var message = String(err && err.message || '');
    var code = /quota|too many times/i.test(message) ? 'QUOTA' :
      /spreadsheet|sheet|permission/i.test(message) ? 'SHEET_ERROR' : 'SCRIPT_ERROR';
    console.warn('lucky_draw_failure ' + code);
    return jsonResponse_({success:false, code:code});
  }
}

function dispatchPost_(e) {
  var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  if (!verifyToken_(body.token)) {
    return jsonResponse_({ success: false, code: 'UNAUTHORIZED', message: 'Invalid API token' });
  }

  var action = String(body.action || '');
  if (action === 'register') return registerParticipant_(body);
  if (action === 'participants') {
    var data = readValidParticipants_();
    var absent = readAbsentExcludedMap_();
    data.participants.forEach(function(p) { p.excluded = !!absent[p.id]; });
    data.success = true;
    return jsonResponse_(data);
  }
  if (action === 'draw') return handleDraw_(body);
  if (action === 'drawHistory') return handleDrawHistory_();
  if (action === 'drawStatus') {
    var closed = getSetting_('registrationClosed', 'false') === 'true';
    var pData = readValidParticipants_();
    return jsonResponse_({
      success: true,
      registrationClosed: closed,
      validCount: pData.validCount,
      duplicateCount: pData.duplicateCount,
    });
  }
  if (action === 'invalidateWinner') return handleInvalidateWinner_(body);
  if (action === 'closeRegistration') {
    var nextClosed = body.closed === true ? 'true' : 'false';
    setSetting_('registrationClosed', nextClosed);
    return jsonResponse_({ success: true, registrationClosed: body.closed === true });
  }

  return jsonResponse_({ success: false, code: 'UNKNOWN_ACTION', message: 'Unsupported action: ' + action });
}
