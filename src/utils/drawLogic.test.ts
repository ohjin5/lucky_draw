import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areAllWinnerSlotsConfirmed,
  buildSingleCardShufflePlan,
  buildSlotReelPlan,
  canChangeWinnerSlotCount,
  clampWinnerSlotCount,
  computeDrawMetrics,
  computeSingleCardTimeline,
  computeSlotReelState,
  createDefaultSimulationPrizes,
  createEmptyWinnerSlots,
  executeBrowserSimulationDraw,
  formatSlotNumber,
  formatWinnersCsv,
  generateSimulationParticipants,
  getEligibleCandidates,
  hasConfirmedWinnerSlots,
  normalizeParticipants,
  normalizePrizes,
  reconcilePrizesWithWinners,
  resolveShufflePhase,
  validateRegistrationInput,
} from './drawLogic.ts';
import type { DrawSpeedSeconds, Participant, WinnerRecord } from '../types/luckyDraw.ts';

test('validateRegistrationInput rejects missing fields and unagreed consent', () => {
  assert.equal(
    validateRegistrationInput({ department: '', name: '홍길동', agreed: true }).valid,
    false
  );
  assert.equal(
    validateRegistrationInput({ department: '정보보호팀', name: '홍', agreed: true }).valid,
    false
  );
  assert.equal(
    validateRegistrationInput({ department: '정보보호팀', name: '홍길동', agreed: false }).valid,
    false
  );
  const ok = validateRegistrationInput({
    department: '  정보보호팀  ',
    name: '홍길동<script>',
    agreed: true,
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.department, '정보보호팀');
  assert.equal(ok.name, '홍길동script');
});

test('getEligibleCandidates excludes confirmed winners by ID or fallback department+name', () => {
  const participants: Participant[] = [
    { id: 'p1', number: 1, department: '보안팀', name: '김철수', timestamp: '2026-11-25' },
    { id: 'p2', number: 2, department: '간호부', name: '이영희', timestamp: '2026-11-25' },
    { id: 'p3', number: 3, department: '진료부', name: '박민수', timestamp: '2026-11-25', excluded: true },
  ];
  const winners: WinnerRecord[] = [
    {
      roundId: 'R1',
      requestId: 'req1',
      prizeId: 'pr1',
      prizeName: '아이패드',
      prizeRank: '1등',
      participantId: 'p1',
      participantNumber: 1,
      department: '보안팀',
      name: '김철수',
      drawnAt: '2026-11-25',
      status: 'CONFIRMED',
      source: 'simulation',
    },
  ];

  const eligible = getEligibleCandidates(participants, winners, new Set(), false);
  assert.deepEqual(
    eligible.map((p) => p.id),
    ['p2']
  );

  // Even when Apps Script winner row uses a different participantId key, dept+name fallback excludes winner
  const winnersWithAltKey: WinnerRecord[] = [
    { ...winners[0], participantId: 'ALT-ROW-99' },
  ];
  const eligibleAlt = getEligibleCandidates(participants, winnersWithAltKey, new Set(), false);
  assert.deepEqual(
    eligibleAlt.map((p) => p.id),
    ['p2']
  );

  const eligibleDup = getEligibleCandidates(participants, winners, new Set(), true);
  assert.deepEqual(
    eligibleDup.map((p) => p.id),
    ['p1', 'p2']
  );
});

test('buildSingleCardShufflePlan ends strictly on winner with no consecutive duplicates', () => {
  const candidates: Participant[] = Array.from({ length: 40 }, (_, idx) => ({
    id: `p-${idx + 1}`,
    number: idx + 1,
    department: `부서${(idx % 5) + 1}`,
    name: `참가자${idx + 1}`,
    timestamp: '2026-11-25',
  }));
  const winner = candidates[29];

  const plan = buildSingleCardShufflePlan(candidates, winner, 15);
  assert.equal(plan.totalCandidates, 40);
  assert.equal(plan.sequence[plan.sequence.length - 1].id, winner.id);
  for (let i = 1; i < plan.sequence.length; i++) {
    assert.notEqual(plan.sequence[i].id, plan.sequence[i - 1].id);
  }
});

test('resolveShufflePhase and computeSingleCardTimeline decelerate across final 2 seconds to winner', () => {
  assert.equal(resolveShufflePhase(0, 15), 'READY');
  assert.equal(resolveShufflePhase(300, 15), 'ACTIVATION');
  assert.equal(resolveShufflePhase(3500, 15), 'SHUFFLE');
  assert.equal(resolveShufflePhase(9000, 15), 'DECELERATION');
  assert.equal(resolveShufflePhase(15000, 15), 'WINNER');

  const early = computeSingleCardTimeline(2000, 15, 88);
  const mid = computeSingleCardTimeline(9000, 15, 88);
  const tailStart = computeSingleCardTimeline(13200, 15, 88);
  const done = computeSingleCardTimeline(15000, 15, 88);
  assert.ok(mid.stepIndex > early.stepIndex);
  assert.equal(tailStart.isFinalTwoSeconds, true);
  assert.ok(tailStart.stepIndex < 87);
  assert.equal(done.phase, 'WINNER');
  assert.equal(done.stepIndex, 87);
});

test('formatWinnersCsv emits UTF-8 BOM and neutralizes formula injection', () => {
  const csv = formatWinnersCsv([
    {
      roundId: 'R-100',
      requestId: 'req-1',
      prizeId: 'pz-1',
      prizeName: '1등 경품',
      prizeRank: '1등',
      participantId: 'p1',
      participantNumber: 1,
      department: '=SUM(A1:A2)',
      name: '홍길동',
      drawnAt: '2026-11-25 10:00:00',
      status: 'CONFIRMED',
      source: 'live',
    },
  ]);

  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes("'=SUM(A1:A2)"));
  assert.ok(csv.includes('Google Sheets'));
});

// Test A: Simulation 2 participants -> draw -> 1 winner
test('Test A: browser simulation with 2 participants selects 1 winner and leaves 1 eligible', () => {
  const participants = generateSimulationParticipants(2);
  const prizes = createDefaultSimulationPrizes();
  const res = executeBrowserSimulationDraw({
    requestId: 'sim-req-a1',
    prizeId: prizes[0].id,
    participants,
    prizes,
    winners: [],
    history: [],
    allowDuplicateWinners: false,
  });

  assert.equal(res.ok, true);
  assert.ok(res.winnerRecord);
  assert.equal(res.winnerRecord.source, 'simulation');
  assert.equal(res.nextWinners.length, 1);

  const metricsAfter = computeDrawMetrics({
    participants,
    winners: res.nextWinners,
    prizes: res.nextPrizes,
    selectedPrizeId: prizes[0].id,
    allowDuplicateWinners: false,
    mode: 'simulation',
  });
  assert.equal(metricsAfter.totalParticipants, 2);
  assert.equal(metricsAfter.eligibleCount, 1);
  assert.equal(metricsAfter.activeWinnerCount, 1);
  assert.equal(metricsAfter.canStartDraw, true);
});

// Test B: Simulation 30 participants -> 30 candidate sequence -> draw completes
test('Test B: browser simulation with 30 participants builds single-card sequence ending on winner', () => {
  const participants = generateSimulationParticipants(30);
  const prizes = createDefaultSimulationPrizes();
  const res = executeBrowserSimulationDraw({
    requestId: 'sim-req-b1',
    prizeId: prizes[0].id,
    participants,
    prizes,
    winners: [],
    history: [],
    allowDuplicateWinners: false,
  });
  assert.equal(res.ok, true);
  assert.ok(res.winnerRecord);

  const winnerParticipant = participants.find((p) => p.id === res.winnerRecord!.participantId)!;
  const plan = buildSingleCardShufflePlan(res.candidates, winnerParticipant, 15);
  assert.equal(plan.totalCandidates, 30);
  assert.equal(plan.sequence[plan.sequence.length - 1].id, winnerParticipant.id);
});

// Test C: normalizeParticipants handles 24 raw participants, numeric IDs, whitespace, and homonyms
test('Test C: normalizeParticipants handles 24 raw participants, numeric IDs, whitespace, and homonyms', () => {
  const raw = Array.from({ length: 24 }, (_, idx) => ({
    id: idx < 22 ? idx + 1 : 'DUP-ID',
    number: idx + 1,
    department: idx >= 20 ? '  정보보호팀  ' : `부서${idx + 1}`,
    name: idx >= 20 ? '홍길동' : `참가자${idx + 1}`,
    timestamp: '2026-11-25 10:00:00',
  }));

  const normalized = normalizeParticipants(raw);
  assert.equal(normalized.length, 24);
  assert.equal(new Set(normalized.map((p) => p.id)).size, 24);
  assert.equal(normalized[20].department, '정보보호팀');
  assert.equal(normalized[0].id, '1');
});

// Test D & E: Live drawStatus counts (24 total, 2 active winners -> 22 eligible), ACTIVE prize status, and 7-gate canStartDraw
test('Test D & E: computeDrawMetrics respects server drawStatus counts, ACTIVE prizes, and all 7 button conditions', () => {
  const raw = Array.from({ length: 24 }, (_, idx) => ({
    id: `RESP-${idx + 2}`,
    number: idx + 1,
    department: `부서${(idx % 4) + 1}`,
    name: `직원${idx + 1}`,
    timestamp: '2026-11-25 09:00:00',
  }));
  const participants = normalizeParticipants(raw);
  const prizes = normalizePrizes([
    {
      prizeId: 'PRIZE-3',
      prizeRank: '3등',
      prizeName: '스타벅스 기프트카드 3만원권',
      totalQuantity: 10,
      winnerCount: 2,
      status: 'ACTIVE',
    },
  ]);
  const winners: WinnerRecord[] = [
    {
      roundId: 'ROUND-001',
      requestId: 'req-1',
      prizeId: 'PRIZE-3',
      prizeName: '스타벅스 기프트카드 3만원권',
      prizeRank: '3등',
      participantId: 'RESP-2',
      participantNumber: 1,
      department: '부서1',
      name: '직원1',
      drawnAt: '2026-11-25 10:00:00',
      status: 'CONFIRMED',
      source: 'live',
    },
    {
      roundId: 'ROUND-002',
      requestId: 'req-2',
      prizeId: 'PRIZE-3',
      prizeName: '스타벅스 기프트카드 3만원권',
      prizeRank: '3등',
      participantId: 'RESP-3',
      participantNumber: 2,
      department: '부서2',
      name: '직원2',
      drawnAt: '2026-11-25 10:01:00',
      status: 'CONFIRMED',
      source: 'live',
    },
  ];

  const reconciled = reconcilePrizesWithWinners(prizes, winners);
  const metrics = computeDrawMetrics({
    participants,
    winners,
    prizes: reconciled,
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
    authenticated: true,
    serverHealthy: true,
    serverTotalParticipants: 24,
    serverAvailableCount: 22,
    serverActiveWinners: 2,
    mode: 'live',
  });

  assert.equal(metrics.totalParticipants, 24);
  assert.equal(metrics.eligibleCount, 22);
  assert.equal(metrics.activeWinnerCount, 2);
  assert.equal(metrics.prizeDrawnCount, 2);
  assert.equal(metrics.prizeRemainingCount, 8);
  assert.equal(metrics.isPrizeActive, true);
  assert.equal(metrics.canStartDraw, true);

  // Even if client participants array is temporarily empty, server drawStatus availableCount=22 enables start!
  const metricsEmptyClientList = computeDrawMetrics({
    participants: [],
    winners,
    prizes: reconciled,
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
    authenticated: true,
    serverHealthy: true,
    serverTotalParticipants: 24,
    serverAvailableCount: 22,
    serverActiveWinners: 2,
    mode: 'live',
  });
  assert.equal(metricsEmptyClientList.eligibleCount, 22);
  assert.equal(metricsEmptyClientList.canStartDraw, true);

  // INACTIVE prize disables button
  const inactiveMetrics = computeDrawMetrics({
    participants,
    winners,
    prizes: [{ ...reconciled[0], status: 'INACTIVE' }],
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
  });
  assert.equal(inactiveMetrics.isPrizeActive, false);
  assert.equal(inactiveMetrics.canStartDraw, false);

  // Unauthenticated disables button
  const unauthMetrics = computeDrawMetrics({
    participants,
    winners,
    prizes: reconciled,
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
    authenticated: false,
  });
  assert.equal(unauthMetrics.canStartDraw, false);

  // Exhausted prize quantity disables canStartDraw
  const exhaustedPrizeMetrics = computeDrawMetrics({
    participants,
    winners,
    prizes: [{ ...reconciled[0], drawnCount: 10, remainingCount: 0, status: 'COMPLETED' }],
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
  });
  assert.equal(exhaustedPrizeMetrics.prizeRemainingCount, 0);
  assert.equal(exhaustedPrizeMetrics.canStartDraw, false);

  // Connection error disables canStartDraw
  const errorMetrics = computeDrawMetrics({
    participants,
    winners,
    prizes: reconciled,
    selectedPrizeId: 'PRIZE-3',
    allowDuplicateWinners: false,
    dataConnectionError: 'Sheets 연결 오류',
  });
  assert.equal(errorMetrics.canStartDraw, false);
});

// Test F: Idempotent retry with same requestId returns existing winner without duplicating
test('Test F: executeBrowserSimulationDraw is idempotent on identical requestId', () => {
  const participants = generateSimulationParticipants(10);
  const prizes = createDefaultSimulationPrizes();

  const first = executeBrowserSimulationDraw({
    requestId: 'req-same-123',
    prizeId: prizes[0].id,
    participants,
    prizes,
    winners: [],
    history: [],
    allowDuplicateWinners: false,
  });
  assert.equal(first.ok, true);
  assert.ok(first.winnerRecord);

  const retry = executeBrowserSimulationDraw({
    requestId: 'req-same-123',
    prizeId: prizes[0].id,
    participants,
    prizes: first.nextPrizes,
    winners: first.nextWinners,
    history: first.nextHistory,
    allowDuplicateWinners: false,
  });
  assert.equal(retry.ok, true);
  assert.equal(retry.winnerRecord?.participantId, first.winnerRecord.participantId);
  assert.equal(retry.nextWinners.length, 1);
  assert.equal(retry.nextPrizes[0].drawnCount, 1);
});

// Test G: Simulation state and Live state remain completely isolated
test('Test G: simulation prizes and winners stay tagged simulation and do not mutate live state', () => {
  const simParticipants = generateSimulationParticipants(30);
  const simPrizes = createDefaultSimulationPrizes();
  const livePrizes = [
    {
      id: 'LIVE-PRIZE-1',
      rank: '1등',
      name: '실제 태블릿',
      quantity: 1,
      order: 1,
      drawnCount: 0,
      status: 'PENDING' as const,
    },
  ];

  const simDraw = executeBrowserSimulationDraw({
    requestId: 'sim-iso-1',
    prizeId: simPrizes[0].id,
    participants: simParticipants,
    prizes: simPrizes,
    winners: [],
    history: [],
    allowDuplicateWinners: false,
  });

  assert.equal(simDraw.ok, true);
  assert.equal(simDraw.winnerRecord?.source, 'simulation');
  const liveReconciled = reconcilePrizesWithWinners(livePrizes, []);
  assert.equal(liveReconciled[0].drawnCount, 0);
  assert.equal(liveReconciled[0].status, 'PENDING');
});

test('buildSlotReelPlan locks exact winner by ID (even with homonyms) and populates neighbors', () => {
  const candidates: Participant[] = [
    { id: 'ID-101', number: 1, department: '정보보호팀', name: '홍길동', timestamp: '2026-11-29' },
    { id: 'ID-102', number: 2, department: '간호본부', name: '홍길동', timestamp: '2026-11-29' },
    { id: 'ID-103', number: 3, department: '의료정보실', name: '김보안', timestamp: '2026-11-29' },
    { id: 'ID-104', number: 4, department: '총무팀', name: '이데이터', timestamp: '2026-11-29' },
  ];
  const winner = candidates[1]; // ID-102 (homonym)
  const plan = buildSlotReelPlan(candidates, winner, 15);

  assert.equal(plan.startIndex, 1);
  assert.equal(plan.items[plan.targetIndex].id, 'ID-102');
  assert.equal(plan.items[plan.targetIndex].department, '간호본부');
  assert.ok(plan.items.length > plan.targetIndex + 1, 'trailing neighbors exist after winner');
  for (let i = 1; i < plan.items.length; i++) {
    assert.notEqual(plan.items[i].id, plan.items[i - 1].id);
  }
});

test('computeSlotReelState progresses monotonically through all 5 phases across 10/15/20/30s', () => {
  const candidates = generateSimulationParticipants(30);
  const winner = candidates[17];

  for (const duration of [10, 15, 20, 30] as DrawSpeedSeconds[]) {
    const plan = buildSlotReelPlan(candidates, winner, duration);
    const totalMs = duration * 1000;

    const s0 = computeSlotReelState(0, duration, plan);
    assert.equal(s0.phase, 'READY');
    assert.equal(s0.position, plan.startIndex);

    const s1 = computeSlotReelState(totalMs * 0.03, duration, plan);
    assert.equal(s1.phase, 'ACTIVATION');

    const s2 = computeSlotReelState(totalMs * 0.25, duration, plan);
    assert.equal(s2.phase, 'SHUFFLE');
    assert.ok(s2.velocityItemsPerSec > 8, `high speed expected at 25% (${duration}s)`);
    assert.ok(s2.motionBlurPx > 0.5, `motion blur expected at peak speed (${duration}s)`);

    const s3 = computeSlotReelState(totalMs * 0.65, duration, plan);
    assert.equal(s3.phase, 'DECELERATION');
    assert.ok(s3.velocityItemsPerSec < s2.velocityItemsPerSec);

    const s4 = computeSlotReelState(totalMs * 0.92, duration, plan);
    assert.equal(s4.phase, 'DECELERATION');
    assert.equal(s4.isFinalSlowdown, true);
    assert.equal(s4.motionBlurPx, 0);

    const s5 = computeSlotReelState(totalMs, duration, plan);
    assert.equal(s5.phase, 'WINNER');
    assert.equal(s5.position, plan.targetIndex);
    assert.equal(plan.items[s5.centerIndex].id, winner.id);

    // Strictly monotonic sampling across 50 points
    let prevPos = -Infinity;
    for (let i = 0; i <= 50; i++) {
      const st = computeSlotReelState((totalMs * i) / 50, duration, plan);
      assert.ok(st.position >= prevPos, `monotonic violation at step ${i} for ${duration}s`);
      prevPos = st.position;
    }
  }
});

test('multi-slot helpers create 1..5 slots, lock count changes during/after draws, and format slot numbers', () => {
  assert.equal(clampWinnerSlotCount(0), 1);
  assert.equal(clampWinnerSlotCount(3), 3);
  assert.equal(clampWinnerSlotCount(9), 5);
  assert.equal(formatSlotNumber(0), '01');
  assert.equal(formatSlotNumber(4), '05');

  const slots3 = createEmptyWinnerSlots(3);
  assert.equal(slots3.length, 3);
  assert.equal(hasConfirmedWinnerSlots(slots3), false);
  assert.equal(areAllWinnerSlotsConfirmed(slots3), false);
  assert.equal(canChangeWinnerSlotCount('READY', slots3), true);
  assert.equal(canChangeWinnerSlotCount('SHUFFLE', slots3), false);

  const partialSlots = slots3.map((s, idx) =>
    idx === 0
      ? {
          slotIndex: 0,
          status: 'CONFIRMED' as const,
          winner: {
            roundId: 'SIM-R001',
            requestId: 'req-1',
            prizeId: 'SIM-PRIZE-3',
            prizeName: '3등 경품',
            prizeRank: '3등',
            participantId: 'SIM-001',
            participantNumber: 1,
            department: '정보보호팀',
            name: '김보안',
            drawnAt: '2026-11-30 10:00:00',
            status: 'CONFIRMED' as const,
            source: 'simulation' as const,
          },
        }
      : s
  );
  assert.equal(hasConfirmedWinnerSlots(partialSlots), true);
  assert.equal(areAllWinnerSlotsConfirmed(partialSlots), false);
  assert.equal(canChangeWinnerSlotCount('READY', partialSlots), false);
});

test('computeDrawMetrics validates batchCount against remaining prize quantity and eligible pool', () => {
  const participants = generateSimulationParticipants(4);
  const prizes = createDefaultSimulationPrizes(); // SIM-PRIZE-3 qty=10, SIM-PRIZE-2 qty=5, SIM-PRIZE-1 qty=1

  const tooManyForPrize = computeDrawMetrics({
    participants,
    winners: [],
    prizes,
    selectedPrizeId: 'SIM-PRIZE-1', // remaining 1
    allowDuplicateWinners: false,
    batchCount: 3,
    mode: 'simulation',
  });
  assert.equal(tooManyForPrize.canStartDraw, false);
  assert.ok(tooManyForPrize.disabledReason.includes('남은 경품 수량'));

  const tooManyForEligible = computeDrawMetrics({
    participants, // 4 eligible
    winners: [],
    prizes,
    selectedPrizeId: 'SIM-PRIZE-3', // remaining 10
    allowDuplicateWinners: false,
    batchCount: 5,
    mode: 'simulation',
  });
  assert.equal(tooManyForEligible.canStartDraw, false);
  assert.ok(tooManyForEligible.disabledReason.includes('추첨 가능 인원'));

  const okBatch3 = computeDrawMetrics({
    participants, // 4 eligible
    winners: [],
    prizes,
    selectedPrizeId: 'SIM-PRIZE-3',
    allowDuplicateWinners: false,
    batchCount: 3,
    mode: 'simulation',
  });
  assert.equal(okBatch3.canStartDraw, true);
});

test('sequential 3-winner simulation draw picks 3 distinct winners and supports single-slot redraw', () => {
  const participants = generateSimulationParticipants(10);
  let prizes = createDefaultSimulationPrizes();
  let winners: WinnerRecord[] = [];
  let history: ReturnType<typeof executeBrowserSimulationDraw>['nextHistory'] = [];

  for (let i = 0; i < 3; i++) {
    const res = executeBrowserSimulationDraw({
      requestId: `seq-${i}`,
      prizeId: 'SIM-PRIZE-3',
      participants,
      prizes,
      winners,
      history,
      allowDuplicateWinners: false,
    });
    assert.equal(res.ok, true);
    assert.ok(res.winnerRecord);
    prizes = res.nextPrizes;
    winners = res.nextWinners;
    history = res.nextHistory;
  }

  const confirmedIds = winners.filter((w) => w.status === 'CONFIRMED').map((w) => w.participantId);
  assert.equal(confirmedIds.length, 3);
  assert.equal(new Set(confirmedIds).size, 3);

  // Invalidate middle winner (index 1 in chronological order) and redraw one replacement
  const middleWinner = winners[1];
  const invalidatedWinners = winners.map((w) =>
    w.roundId === middleWinner.roundId ? { ...w, status: 'INVALIDATED' as const } : w
  );
  const reconciledPrizes = reconcilePrizesWithWinners(prizes, invalidatedWinners);
  assert.equal(reconciledPrizes.find((p) => p.id === 'SIM-PRIZE-3')?.drawnCount, 2);

  const redrawRes = executeBrowserSimulationDraw({
    requestId: 'seq-redraw-1',
    prizeId: 'SIM-PRIZE-3',
    participants,
    prizes: reconciledPrizes,
    winners: invalidatedWinners,
    history,
    allowDuplicateWinners: false,
  });
  assert.equal(redrawRes.ok, true);
  assert.ok(redrawRes.winnerRecord);
  const finalConfirmedIds = redrawRes.nextWinners
    .filter((w) => w.status === 'CONFIRMED')
    .map((w) => w.participantId);
  assert.equal(finalConfirmedIds.length, 3);
  assert.equal(new Set(finalConfirmedIds).size, 3);
});

test('absentee exclusion prevents invalidated winner from being redrawn in single-slot simulation redraw', () => {
  const participants = generateSimulationParticipants(4); // SIM-001..SIM-004
  let prizes = createDefaultSimulationPrizes();
  let winners: WinnerRecord[] = [];
  let history: ReturnType<typeof executeBrowserSimulationDraw>['nextHistory'] = [];

  for (let i = 0; i < 3; i++) {
    const res = executeBrowserSimulationDraw({
      requestId: `absent-seq-${i}`,
      prizeId: 'SIM-PRIZE-3',
      participants,
      prizes,
      winners,
      history,
      allowDuplicateWinners: false,
    });
    assert.equal(res.ok, true);
    prizes = res.nextPrizes;
    winners = res.nextWinners;
    history = res.nextHistory;
  }

  // Mark slot 03 (chronologically third, index 0 in reverse-prepended array) as absent + invalidated
  const absentWinner = winners[0];
  const updatedParticipants = participants.map((p) =>
    p.id === absentWinner.participantId ? { ...p, excluded: true } : p
  );
  const invalidatedWinners = winners.map((w) =>
    w.roundId === absentWinner.roundId ? { ...w, status: 'INVALIDATED' as const } : w
  );
  const reconciledPrizes = reconcilePrizesWithWinners(prizes, invalidatedWinners);

  const redrawRes = executeBrowserSimulationDraw({
    requestId: 'absent-redraw-1',
    prizeId: 'SIM-PRIZE-3',
    participants: updatedParticipants,
    prizes: reconciledPrizes,
    winners: invalidatedWinners,
    history,
    allowDuplicateWinners: false,
  });

  assert.equal(redrawRes.ok, true);
  assert.ok(redrawRes.winnerRecord);
  // Only 1 participant remained eligible; must NOT be the absent winner or existing 2 confirmed winners
  assert.notEqual(redrawRes.winnerRecord.participantId, absentWinner.participantId);
  const finalConfirmed = redrawRes.nextWinners.filter((w) => w.status === 'CONFIRMED');
  assert.equal(finalConfirmed.length, 3);
  assert.equal(new Set(finalConfirmed.map((w) => w.participantId)).size, 3);
});



