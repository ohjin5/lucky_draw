import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { randomUUID, createHash } from 'node:crypto';
import {
  createDefaultSimulationPrizes,
  reconcilePrizesWithWinners,
  isPrizeActive,
} from '../src/utils/drawLogic.ts';

test('a sold-out prize reopens for one or all absences', () => {
  const prizes = createDefaultSimulationPrizes();
  const completed = { ...prizes[0], drawnCount: 5, remainingCount: 0, status: 'COMPLETED' };
  for (const count of [1, 2, 5]) {
    const winners = Array.from({ length: 5 }, (_, i) => ({
      prizeId: completed.id,
      status: i < count ? 'INVALIDATED' : 'CONFIRMED',
    }));
    const [p] = reconcilePrizesWithWinners([completed], winners);
    assert.equal(p.remainingCount, count);
    assert.ok(isPrizeActive(p));
  }
});

test('Apps Script registration, five awards, partial and full replacement with no absent repeats', () => {
  const sheets = new Map();
  const book = {
    getSheetByName: (name) => sheets.get(name),
    getSheets: () => Array.from(sheets.values()),
    insertSheet(name) {
      const rows = [];
      const sheet = {
        getName: () => name,
        getLastRow: () => rows.length,
        appendRow: (row) => rows.push(row),
        getDataRange: () => ({ getValues: () => rows }),
        getRange: (row, col) => ({
          setValues: ([values]) => rows[row - 1].splice(col - 1, values.length, ...values),
        }),
      };
      sheets.set(name, sheet);
      return sheet;
    },
  };
  book.insertSheet('설문지 응답');
  const ctx = {
    SpreadsheetApp: { getActiveSpreadsheet: () => book, flush() {} },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'test' }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }),
    },
    Utilities: {
      getUuid: randomUUID,
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (algo, data) => createHash(algo).update(data).digest(),
      formatString: (_, n) => String(n),
      formatDate: (d) => d.toISOString(),
    },
  };
  vm.runInNewContext(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = (action, data = {}) =>
    ctx.doPost({ postData: { contents: JSON.stringify({ token: 'test', action, ...data }) } });
  const add = (i) => post('register', { department: '테스트', name: '참가자' + i, agreed: true });
  for (let i = 0; i < 20; i++) assert.equal(add(i).success, true);
  assert.equal(add(1).code, 'DUPLICATE');
  assert.equal(post('participants').validCount, 20);
  const draw = (requestId = randomUUID()) =>
    post('draw', { requestId, prizeId: 'PRIZE-5', prizeName: '핸드크림', prizeQuantity: 5 });
  const first = Array.from({ length: 5 }, () => draw().winner);
  assert.equal(draw(first[0].requestId).winner.roundId, first[0].roundId);
  assert.equal(draw().code, 'PRIZE_FULL');
  function replace(w) {
    assert.ok(post('invalidateWinner', { roundId: w.roundId, markAbsent: true }).success);
    return draw().winner;
  }
  const pair = [first[1], first[3]].map(replace);
  const last = [first[0], first[2], first[4], ...pair].map(replace);
  assert.equal(new Set([...first, ...pair, ...last].map((w) => w.participantId)).size, 12);
  assert.equal(post('participants').participants.filter((p) => p.excluded).length, 7);
  assert.equal(post('drawHistory').winners.filter((w) => w.status === 'CONFIRMED').length, 5);
});
