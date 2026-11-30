import crypto from 'node:crypto';
import type {
  DrawHistoryItem,
  EventSettings,
  Participant,
  Prize,
  WinnerRecord,
} from '../src/types/luckyDraw.ts';

const DEMO_PARTICIPANTS: Participant[] = [
  { id: 'DEMO-001', number: 1, department: '정보보호팀', name: '김보안', timestamp: '2026-11-25 09:05:12' },
  { id: 'DEMO-002', number: 2, department: '의료정보실', name: '이데이터', timestamp: '2026-11-25 09:06:40' },
  { id: 'DEMO-003', number: 3, department: '간호본부', name: '박수진', timestamp: '2026-11-25 09:08:11' },
  { id: 'DEMO-004', number: 4, department: '진료지원팀', name: '최민준', timestamp: '2026-11-25 09:10:03' },
  { id: 'DEMO-005', number: 5, department: '원무팀', name: '정하은', timestamp: '2026-11-25 09:12:19' },
  { id: 'DEMO-006', number: 6, department: '약제부', name: '강도윤', timestamp: '2026-11-25 09:14:27' },
  { id: 'DEMO-007', number: 7, department: '영상의학과', name: '윤서연', timestamp: '2026-11-25 09:16:08' },
  { id: 'DEMO-008', number: 8, department: '진단검사의학과', name: '임재현', timestamp: '2026-11-25 09:17:55' },
  { id: 'DEMO-009', number: 9, department: '응급의료센터', name: '한지우', timestamp: '2026-11-25 09:19:41' },
  { id: 'DEMO-010', number: 10, department: '총무팀', name: '송예준', timestamp: '2026-11-25 09:21:14' },
  { id: 'DEMO-011', number: 11, department: '인사팀', name: '오채원', timestamp: '2026-11-25 09:23:02' },
  { id: 'DEMO-012', number: 12, department: '기획조정실', name: '서지호', timestamp: '2026-11-25 09:24:46' },
  { id: 'DEMO-013', number: 13, department: '병동간호1팀', name: '권나연', timestamp: '2026-11-25 09:26:19' },
  { id: 'DEMO-014', number: 14, department: '병동간호2팀', name: '신우진', timestamp: '2026-11-25 09:28:35' },
  { id: 'DEMO-015', number: 15, department: '수술실', name: '황다은', timestamp: '2026-11-25 09:30:11' },
  { id: 'DEMO-016', number: 16, department: '중환자실', name: '안태양', timestamp: '2026-11-25 09:31:50' },
  { id: 'DEMO-017', number: 17, department: '시설관리팀', name: '류현우', timestamp: '2026-11-25 09:33:22' },
  { id: 'DEMO-018', number: 18, department: '감염관리실', name: '백소율', timestamp: '2026-11-25 09:35:09' },
  { id: 'DEMO-019', number: 19, department: '재활의학과', name: '문준서', timestamp: '2026-11-25 09:36:44' },
  { id: 'DEMO-020', number: 20, department: '디지털헬스케어팀', name: '배유진', timestamp: '2026-11-25 09:38:15' },
  { id: 'DEMO-021', number: 21, department: '의료질향상팀', name: '조성민', timestamp: '2026-11-25 09:40:02' },
  { id: 'DEMO-022', number: 22, department: '구매물류팀', name: '노하린', timestamp: '2026-11-25 09:41:37' },
  { id: 'DEMO-023', number: 23, department: '교육수련부', name: '하승호', timestamp: '2026-11-25 09:43:29' },
  { id: 'DEMO-024', number: 24, department: '외래간호팀', name: '유지민', timestamp: '2026-11-25 09:45:10' },
];

const DEFAULT_PRIZES: Prize[] = [
  {
    id: 'PRIZE-3',
    rank: '3등',
    name: '스타벅스 기프트카드 3만원권',
    quantity: 10,
    order: 1,
    drawnCount: 0,
    status: 'PENDING',
  },
  {
    id: 'PRIZE-2',
    rank: '2등',
    name: '백화점 상품권 10만원권',
    quantity: 5,
    order: 2,
    drawnCount: 0,
    status: 'PENDING',
  },
  {
    id: 'PRIZE-1',
    rank: '1등',
    name: '최신형 태블릿 PC',
    quantity: 1,
    order: 3,
    drawnCount: 0,
    status: 'PENDING',
    isGrandPrize: true,
  },
];

export const DEFAULT_SETTINGS: EventSettings = {
  registrationClosed: false,
  allowDuplicateWinners: false,
  retentionPeriodText: '행사 종료 및 경품 수령 확인 완료 후 30일 이내 파기',
  consentPurposeText: '2026 정보보호 페스타 행운권 추첨 진행 및 경품 지급 대상자 확인',
  consentItemsText: '소속 부서, 성명',
  consentRefusalNotice:
    '개인정보 수집·이용에 동의하지 않으실 수 있으나, 미동의 시 행운권 추첨 참여가 제한됩니다.',
};

interface RehearsalState {
  demoParticipants: Participant[];
  excludedIds: Set<string>;
  prizes: Prize[];
  winners: WinnerRecord[];
  history: DrawHistoryItem[];
  settings: EventSettings;
  idempotencyCache: Map<string, WinnerRecord>;
  drawLock: boolean;
}

const state: RehearsalState = {
  demoParticipants: DEMO_PARTICIPANTS.map((p) => ({ ...p })),
  excludedIds: new Set<string>(),
  prizes: DEFAULT_PRIZES.map((p) => ({ ...p })),
  winners: [],
  history: [],
  settings: { ...DEFAULT_SETTINGS },
  idempotencyCache: new Map<string, WinnerRecord>(),
  drawLock: false,
};

export function getDemoParticipantsPayload() {
  const list = state.demoParticipants.map((p) => ({
    ...p,
    excluded: state.excludedIds.has(p.id),
  }));
  return {
    totalResponses: list.length,
    validCount: list.length,
    duplicateCount: 0,
    participantCount: list.length,
    participants: list,
  };
}

export function addDemoParticipant(department: string, name: string): {
  ok: boolean;
  code: string;
  message: string;
  participant?: Participant;
} {
  const dup = state.demoParticipants.find(
    (p) => p.department === department && p.name === name
  );
  if (dup) {
    return {
      ok: false,
      code: 'DUPLICATE',
      message: '이미 등록된 참가자입니다.',
    };
  }
  const num = state.demoParticipants.length + 1;
  const participant: Participant = {
    id: `DEMO-${String(num).padStart(3, '0')}`,
    number: num,
    department,
    name,
    timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };
  state.demoParticipants.push(participant);
  return {
    ok: true,
    code: 'REGISTERED',
    message: '행운권 등록 완료! (시뮬레이션 데이터)',
    participant,
  };
}

export function getExcludedIds(): Set<string> {
  return state.excludedIds;
}

export function toggleExcludedId(participantId: string, excluded: boolean): void {
  if (excluded) {
    state.excludedIds.add(participantId);
  } else {
    state.excludedIds.delete(participantId);
  }
}

export function getPrizes(): Prize[] {
  return [...state.prizes].sort((a, b) => a.order - b.order);
}

export function upsertPrize(input: Omit<Prize, 'id' | 'drawnCount' | 'status'> & { id?: string }): Prize {
  const existing = input.id ? state.prizes.find((p) => p.id === input.id) : undefined;
  if (existing) {
    existing.rank = input.rank;
    existing.name = input.name;
    existing.quantity = Math.max(1, Number(input.quantity) || 1);
    existing.order = Number(input.order) || existing.order;
    existing.isGrandPrize = Boolean(input.isGrandPrize);
    existing.status =
      existing.drawnCount >= existing.quantity
        ? 'COMPLETED'
        : existing.drawnCount > 0
          ? 'IN_PROGRESS'
          : 'PENDING';
    return existing;
  }

  const created: Prize = {
    id: `PRIZE-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    rank: input.rank,
    name: input.name,
    quantity: Math.max(1, Number(input.quantity) || 1),
    order: Number(input.order) || state.prizes.length + 1,
    drawnCount: 0,
    status: 'PENDING',
    isGrandPrize: Boolean(input.isGrandPrize),
  };
  state.prizes.push(created);
  return created;
}

export function deletePrize(id: string): boolean {
  const idx = state.prizes.findIndex((p) => p.id === id);
  if (idx === -1) return false;
  state.prizes.splice(idx, 1);
  return true;
}

export function getSettings(): EventSettings {
  return { ...state.settings };
}

export function updateSettings(patch: Partial<EventSettings>): EventSettings {
  state.settings = {
    ...state.settings,
    ...patch,
  };
  return getSettings();
}

export function getWinnersAndHistory(): {
  winners: WinnerRecord[];
  history: DrawHistoryItem[];
} {
  return {
    winners: [...state.winners],
    history: [...state.history],
  };
}

export function executeSimulationDraw(params: {
  requestId: string;
  prizeId: string;
  candidates: Participant[];
}): { ok: boolean; message?: string; winnerRecord?: WinnerRecord; candidateCount?: number } {
  if (state.drawLock) {
    return { ok: false, message: '다른 추첨 요청이 처리 중입니다. 잠시 후 다시 시도해 주세요.' };
  }

  const cached = state.idempotencyCache.get(params.requestId);
  if (cached) {
    return { ok: true, winnerRecord: cached, candidateCount: params.candidates.length };
  }

  const prize = state.prizes.find((p) => p.id === params.prizeId);
  if (!prize) {
    return { ok: false, message: '선택한 경품을 찾을 수 없습니다.' };
  }
  if (prize.drawnCount >= prize.quantity) {
    return { ok: false, message: '해당 경품의 추첨 수량이 모두 완료되었습니다.' };
  }
  if (params.candidates.length === 0) {
    return { ok: false, message: '추첨 가능한 대상자가 없습니다.' };
  }

  state.drawLock = true;
  try {
    const pickedIndex = crypto.randomInt(0, params.candidates.length);
    const chosen = params.candidates[pickedIndex];
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const roundId = `ROUND-${String(state.winners.length + 1).padStart(3, '0')}`;

    const winnerRecord: WinnerRecord = {
      roundId,
      requestId: params.requestId,
      prizeId: prize.id,
      prizeName: prize.name,
      prizeRank: prize.rank,
      participantId: chosen.id,
      participantNumber: chosen.number,
      department: chosen.department,
      name: chosen.name,
      drawnAt: now,
      status: 'CONFIRMED',
      source: 'simulation',
    };

    const historyItem: DrawHistoryItem = {
      requestId: params.requestId,
      roundId,
      prizeId: prize.id,
      prizeName: `${prize.rank} ${prize.name}`,
      startedAt: now,
      participantId: chosen.id,
      department: chosen.department,
      name: chosen.name,
      result: 'WON',
      invalidated: false,
      processedAt: now,
      source: 'simulation',
    };

    state.winners.unshift(winnerRecord);
    state.history.unshift(historyItem);
    state.idempotencyCache.set(params.requestId, winnerRecord);

    prize.drawnCount += 1;
    prize.status = prize.drawnCount >= prize.quantity ? 'COMPLETED' : 'IN_PROGRESS';

    return {
      ok: true,
      winnerRecord,
      candidateCount: params.candidates.length,
    };
  } finally {
    state.drawLock = false;
  }
}

export function invalidateSimulationWinner(
  roundId: string,
  reason = '현장 부재 또는 관리자 무효 처리'
): { ok: boolean; message?: string } {
  const winner = state.winners.find((w) => w.roundId === roundId);
  if (!winner) {
    return { ok: false, message: '해당 회차 당첨 기록을 찾을 수 없습니다.' };
  }
  if (winner.status === 'INVALIDATED') {
    return { ok: false, message: '이미 무효 처리된 당첨 기록입니다.' };
  }

  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  winner.status = 'INVALIDATED';
  winner.invalidatedAt = now;
  winner.invalidateReason = reason;

  const hist = state.history.find((h) => h.roundId === roundId);
  if (hist) {
    hist.result = 'INVALIDATED';
    hist.invalidated = true;
    hist.processedAt = now;
  }

  const prize = state.prizes.find((p) => p.id === winner.prizeId);
  if (prize && prize.drawnCount > 0) {
    prize.drawnCount -= 1;
    prize.status = prize.drawnCount > 0 ? 'IN_PROGRESS' : 'PENDING';
  }

  return { ok: true };
}

export function resetSimulationData(): void {
  state.winners = [];
  state.history = [];
  state.idempotencyCache.clear();
  state.excludedIds.clear();
  state.prizes = DEFAULT_PRIZES.map((p) => ({ ...p }));
  state.demoParticipants = DEMO_PARTICIPANTS.map((p) => ({ ...p }));
}
