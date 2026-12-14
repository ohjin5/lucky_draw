import type {
  DrawHistoryItem,
  DrawMetrics,
  DrawPhase,
  DrawSpeedSeconds,
  OperationMode,
  Participant,
  Prize,
  PrizeStatus,
  WinnerRecord,
  WinnerSlotCount,
  WinnerSlotState,
} from '../types/luckyDraw.ts';

export interface RegistrationValidationResult {
  valid: boolean;
  department: string;
  name: string;
  error?: string;
}

export interface SingleCardShufflePlan {
  sequence: Participant[];
  totalCandidates: number;
  winner: Participant;
}

export interface SingleCardTimelineState {
  phase: DrawPhase;
  progress: number;
  stepIndex: number;
  isFinalTwoSeconds: boolean;
}

export interface SlotReelPlan {
  items: Participant[];
  startIndex: number;
  targetIndex: number;
  totalCandidates: number;
  winner: Participant;
}

export interface SlotReelState {
  phase: DrawPhase;
  progress: number;
  position: number;
  centerIndex: number;
  velocityItemsPerSec: number;
  motionBlurPx: number;
  isFinalSlowdown: boolean;
}

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F<>]/g;

export function sanitizeField(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim();
}

export function validateRegistrationInput(input: {
  department: unknown;
  name: unknown;
  agreed: unknown;
}): RegistrationValidationResult {
  const department = sanitizeField(input.department);
  const name = sanitizeField(input.name);

  if (!department) {
    return { valid: false, department, name, error: '소속 부서를 입력해 주세요.' };
  }
  if (department.length < 2 || department.length > 60) {
    return {
      valid: false,
      department,
      name,
      error: '소속 부서는 2자 이상 60자 이하로 입력해 주세요.',
    };
  }
  if (!name) {
    return { valid: false, department, name, error: '이름을 입력해 주세요.' };
  }
  if (name.length < 2 || name.length > 40) {
    return {
      valid: false,
      department,
      name,
      error: '이름은 2자 이상 40자 이하로 입력해 주세요.',
    };
  }
  if (input.agreed !== true) {
    return {
      valid: false,
      department,
      name,
      error: '개인정보 수집 및 이용에 동의해 주셔야 등록할 수 있습니다.',
    };
  }

  return { valid: true, department, name };
}

/**
 * Normalizes raw participant payloads (from Apps Script or local test generator),
 * validating required fields and guaranteeing unique string IDs so homonyms
 * remain distinct entries.
 */
export function normalizeParticipants(rawList: unknown): Participant[] {
  if (!Array.isArray(rawList)) return [];

  const normalized: Participant[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;

    const department = sanitizeField(
      typeof raw.department === 'string'
        ? raw.department
        : raw.department != null
          ? String(raw.department)
          : ''
    );
    const name = sanitizeField(
      typeof raw.name === 'string' ? raw.name : raw.name != null ? String(raw.name) : ''
    );

    if (!department || !name) continue;

    const rawNum = Number(raw.number);
    const number = Number.isFinite(rawNum) && rawNum > 0 ? Math.floor(rawNum) : normalized.length + 1;

    const rawIdCandidate = raw.id ?? raw.participantId ?? raw.responseId ?? raw.rowId;
    const baseId =
      rawIdCandidate !== undefined && rawIdCandidate !== null && String(rawIdCandidate).trim() !== ''
        ? String(rawIdCandidate).trim()
        : `P-${number}`;

    let uniqueId = baseId;
    let suffix = 2;
    while (usedIds.has(uniqueId)) {
      uniqueId = `${baseId}-${suffix}`;
      suffix++;
    }
    usedIds.add(uniqueId);

    const timestamp =
      typeof raw.timestamp === 'string'
        ? raw.timestamp.trim()
        : raw.timestamp != null
          ? String(raw.timestamp).trim()
          : '';

    normalized.push({
      id: uniqueId,
      number,
      department,
      name,
      timestamp,
      excluded: raw.excluded === true,
    });
  }

  return normalized;
}

export function normalizePrizeStatus(
  rawStatus: unknown,
  drawnCount: number,
  quantity: number
): PrizeStatus {
  const upper = typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (upper === 'INACTIVE' || upper === 'DISABLED' || upper === 'CLOSED') {
    return 'INACTIVE';
  }
  if (drawnCount >= quantity || upper === 'COMPLETED') {
    return 'COMPLETED';
  }
  if (upper === 'ACTIVE') {
    return 'ACTIVE';
  }
  if (drawnCount > 0 || upper === 'IN_PROGRESS') {
    return 'IN_PROGRESS';
  }
  return 'PENDING';
}

export function normalizePrizes(rawList: unknown): Prize[] {
  if (!Array.isArray(rawList)) return [];
  const normalized: Prize[] = [];

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;

    const id = String(raw.id ?? raw.prizeId ?? `PRIZE-${i + 1}`).trim();
    const rank = sanitizeField(String(raw.rank ?? raw.prizeRank ?? `${i + 1}등`)) || `${i + 1}등`;
    const name = sanitizeField(String(raw.name ?? raw.prizeName ?? ''));
    if (!id || !name) continue;

    const rawQty = Number(raw.quantity ?? raw.totalQuantity ?? raw.quota ?? 1);
    const quantity = Number.isFinite(rawQty) && rawQty >= 1 ? Math.floor(rawQty) : 1;

    const rawRemaining =
      raw.remainingCount ?? raw.remainingQuantity ?? raw.remaining ?? undefined;
    const rawDrawn = raw.drawnCount ?? raw.winnerCount ?? undefined;

    let drawnCount = 0;
    if (rawDrawn !== undefined && Number.isFinite(Number(rawDrawn))) {
      drawnCount = Math.max(0, Math.floor(Number(rawDrawn)));
    } else if (rawRemaining !== undefined && Number.isFinite(Number(rawRemaining))) {
      drawnCount = Math.max(0, quantity - Math.max(0, Math.floor(Number(rawRemaining))));
    }

    const remainingCount =
      rawRemaining !== undefined && Number.isFinite(Number(rawRemaining))
        ? Math.max(0, Math.floor(Number(rawRemaining)))
        : Math.max(0, quantity - drawnCount);

    const rawOrder = Number(raw.order ?? i + 1);
    const order = Number.isFinite(rawOrder) && rawOrder > 0 ? Math.floor(rawOrder) : i + 1;

    normalized.push({
      id,
      rank,
      name,
      quantity,
      order,
      drawnCount,
      remainingCount,
      status: normalizePrizeStatus(raw.status, drawnCount, quantity),
      isGrandPrize: Boolean(raw.isGrandPrize),
    });
  }

  return normalized.sort((a, b) => a.order - b.order);
}

export function isPrizeActive(prize: Prize | null): boolean {
  if (!prize) return false;
  return prize.status !== 'INACTIVE' && prize.status !== 'COMPLETED';
}

export function getEligibleCandidates(
  participants: Participant[],
  winners: WinnerRecord[],
  excludedIds: Set<string>,
  allowDuplicateWinners: boolean
): Participant[] {
  const participantIdSet = new Set(participants.map((p) => String(p.id).trim()));
  const confirmedWinnerIds = new Set<string>();
  const confirmedWinnerNameKeys = new Set<string>();

  for (const w of winners) {
    if (w.status !== 'CONFIRMED') continue;
    const wid = String(w.participantId || '').trim();
    if (wid && participantIdSet.has(wid)) {
      confirmedWinnerIds.add(wid);
    } else {
      // Fallback match by department + name only when participantId is absent/differently keyed
      const dept = sanitizeField(w.department);
      const name = sanitizeField(w.name);
      if (dept && name) {
        confirmedWinnerNameKeys.add(`${dept}||${name}`);
      }
    }
  }

  return participants.filter((p) => {
    const pid = String(p.id).trim();
    if (!pid) return false;
    if (p.excluded || excludedIds.has(pid)) return false;
    if (!allowDuplicateWinners) {
      if (confirmedWinnerIds.has(pid)) return false;
      if (confirmedWinnerNameKeys.has(`${p.department}||${p.name}`)) return false;
    }
    return true;
  });
}

export function reconcilePrizesWithWinners(prizes: Prize[], winners: WinnerRecord[]): Prize[] {
  const confirmedCountsByPrizeId = new Map<string, number>();
  for (const w of winners) {
    if (w.status !== 'CONFIRMED') {
      if (!confirmedCountsByPrizeId.has(w.prizeId)) confirmedCountsByPrizeId.set(w.prizeId, 0);
      continue;
    }
    confirmedCountsByPrizeId.set(w.prizeId, (confirmedCountsByPrizeId.get(w.prizeId) || 0) + 1);
  }

  return prizes.map((p) => {
    const winnerCount = confirmedCountsByPrizeId.get(p.id);
    const baseDrawn = Number.isFinite(p.drawnCount) ? Math.max(0, p.drawnCount) : 0;
    const drawnCount = winnerCount !== undefined ? winnerCount : baseDrawn;
    const remainingCount = Math.max(0, p.quantity - drawnCount);
    const status = normalizePrizeStatus(
      winnerCount !== undefined && p.status === 'COMPLETED' && remainingCount > 0 ? 'ACTIVE' : p.status,
      drawnCount, p.quantity
    );
    return {
      ...p,
      drawnCount,
      remainingCount,
      status,
    };
  });
}

export function computeDrawMetrics(params: {
  participants: Participant[];
  winners: WinnerRecord[];
  prizes: Prize[];
  selectedPrizeId: string;
  allowDuplicateWinners: boolean;
  dataConnectionError?: string;
  startingDraw?: boolean;
  loadingData?: boolean;
  authenticated?: boolean;
  serverHealthy?: boolean;
  mode?: OperationMode;
  batchCount?: WinnerSlotCount;
  serverTotalParticipants?: number | null;
  serverAvailableCount?: number | null;
  serverActiveWinners?: number | null;
}): DrawMetrics {
  const excludedIds = new Set(
    params.participants.filter((p) => p.excluded).map((p) => String(p.id).trim())
  );
  const eligibleParticipants = getEligibleCandidates(
    params.participants,
    params.winners,
    excludedIds,
    params.allowDuplicateWinners
  );

  const computedActiveWinners = params.winners.filter((w) => w.status === 'CONFIRMED').length;
  const activeWinnerCount =
    typeof params.serverActiveWinners === 'number' && Number.isFinite(params.serverActiveWinners)
      ? Math.max(0, Math.floor(params.serverActiveWinners))
      : computedActiveWinners;

  const totalParticipants =
    typeof params.serverTotalParticipants === 'number' &&
    Number.isFinite(params.serverTotalParticipants)
      ? Math.max(0, Math.floor(params.serverTotalParticipants))
      : params.participants.length;

  let eligibleCount: number;
  if (
    typeof params.serverAvailableCount === 'number' &&
    Number.isFinite(params.serverAvailableCount)
  ) {
    eligibleCount = Math.max(0, Math.floor(params.serverAvailableCount));
  } else if (params.participants.length > 0) {
    eligibleCount = eligibleParticipants.length;
  } else if (totalParticipants > 0) {
    eligibleCount = Math.max(0, totalParticipants - activeWinnerCount);
  } else {
    eligibleCount = 0;
  }

  const selectedPrize =
    params.prizes.find((p) => p.id === params.selectedPrizeId) || params.prizes[0] || null;

  const prizeDrawnCount = selectedPrize
    ? Number.isFinite(selectedPrize.drawnCount)
      ? Math.max(0, selectedPrize.drawnCount)
      : 0
    : 0;
  const prizeRemainingCount = selectedPrize
    ? typeof selectedPrize.remainingCount === 'number' &&
      Number.isFinite(selectedPrize.remainingCount)
      ? Math.max(0, selectedPrize.remainingCount)
      : Math.max(0, selectedPrize.quantity - prizeDrawnCount)
    : 0;

  const prizeActive = isPrizeActive(selectedPrize);
  const isAuthenticated = params.authenticated !== false;
  const isServerHealthy = params.serverHealthy !== false && !params.dataConnectionError;
  const isNotLoading = !params.loadingData;
  const isNotBusy = !params.startingDraw;
  const batchCount = clampWinnerSlotCount(params.batchCount ?? 1);

  let disabledReason = '';
  if (!isAuthenticated) {
    disabledReason = '관리자 인증이 필요합니다.';
  } else if (!isNotBusy) {
    disabledReason = '추첨이 이미 진행 중입니다.';
  } else if (!isNotLoading) {
    disabledReason = '참가자 명단을 불러오는 중입니다.';
  } else if (!isServerHealthy) {
    disabledReason = '추첨 서버 연결이 필요합니다.';
  } else if (!selectedPrize) {
    disabledReason = '경품이 선택되지 않았습니다.';
  } else if (!prizeActive) {
    disabledReason =
      selectedPrize.status === 'COMPLETED' || prizeRemainingCount <= 0
        ? '당첨 인원이 모두 채워졌습니다.'
        : '선택한 경품이 활성 상태가 아닙니다.';
  } else if (prizeRemainingCount < 1) {
    disabledReason = '당첨 인원이 모두 채워졌습니다.';
  } else if (prizeRemainingCount < batchCount) {
    disabledReason = `남은 경품 수량(${prizeRemainingCount}명)이 추첨 인원(${batchCount}명)보다 적습니다.`;
  } else if (eligibleCount < 1) {
    disabledReason =
      params.mode === 'simulation'
        ? '추첨 가능한 참가자가 없습니다. 테스트 초기화를 눌러 주세요.'
        : '추첨 가능한 참가자가 없습니다.';
  } else if (!params.allowDuplicateWinners && eligibleCount < batchCount) {
    disabledReason = `추첨 가능 인원(${eligibleCount}명)이 설정된 추첨 인원(${batchCount}명)보다 적습니다.`;
  }

  const canStartDraw = disabledReason === '';

  return {
    totalParticipants,
    eligibleParticipants,
    eligibleCount,
    activeWinnerCount,
    selectedPrize,
    isPrizeActive: prizeActive,
    prizeDrawnCount,
    prizeRemainingCount,
    canStartDraw,
    disabledReason,
  };
}

const SIM_DEPARTMENTS = [
  '정보보호팀',
  '의료정보실',
  '간호본부',
  '진료지원팀',
  '원무팀',
  '약제부',
  '영상의학과',
  '진단검사의학과',
  '응급의료센터',
  '총무팀',
  '인사팀',
  '기획조정실',
  '병동간호1팀',
  '병동간호2팀',
  '수술실',
  '중환자실',
  '시설관리팀',
  '감염관리실',
  '재활의학과',
  '디지털헬스케어팀',
];

const SIM_SURNAMES = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권', '황', '안', '송', '류', '홍'];
const SIM_GIVEN_NAMES = [
  '보안', '데이터', '수진', '민준', '하은', '도윤', '서연', '재현', '지우', '예준',
  '채원', '지호', '나연', '우진', '다은', '태양', '현우', '소율', '준서', '유진',
  '성민', '하린', '승호', '지민', '은우', '시우', '수아', '서준', '아린', '건우',
];

export function generateSimulationParticipants(count: number): Participant[] {
  const safeCount = Math.max(1, Math.min(500, Math.floor(count)));
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

  return Array.from({ length: safeCount }, (_, idx) => {
    const num = idx + 1;
    const dept = SIM_DEPARTMENTS[idx % SIM_DEPARTMENTS.length];
    const surname = SIM_SURNAMES[idx % SIM_SURNAMES.length];
    const given = SIM_GIVEN_NAMES[Math.floor(idx / SIM_SURNAMES.length) % SIM_GIVEN_NAMES.length];
    const cycle = Math.floor(idx / (SIM_SURNAMES.length * SIM_GIVEN_NAMES.length));
    const name = cycle > 0 ? `${surname}${given}${cycle + 1}` : `${surname}${given}`;

    return {
      id: `SIM-${String(num).padStart(3, '0')}`,
      number: num,
      department: dept,
      name,
      timestamp: nowStr,
      excluded: false,
    };
  });
}

export function createDefaultPrizes(mode: OperationMode): Prize[] {
  const simulation = mode === 'simulation';
  // Draw fifth place first and save the grand prize for last.
  return [
    { place: 5, name: '핸드크림', quantity: 5 },
    { place: 4, name: '손난로', quantity: 2 },
    { place: 3, name: '스벅 5만원', quantity: 1 },
    { place: 2, name: '라벨 프린터', quantity: 1 },
    { place: 1, name: '헤어드라이어', quantity: 1 },
  ].map<Prize>(({ place, name, quantity }, index) => ({
    id: `${simulation ? 'SIM-' : ''}PRIZE-${place}`,
    rank: `${place}위`,
    name,
    quantity,
    order: index + 1,
    drawnCount: 0,
    ...(simulation ? { remainingCount: quantity } : {}),
    status: simulation ? 'ACTIVE' : 'PENDING',
    isGrandPrize: place === 1,
  }));
}

export function createDefaultSimulationPrizes(): Prize[] {
  return createDefaultPrizes('simulation');
}

function getCryptoRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const limit = Math.floor(0xffffffff / maxExclusive) * maxExclusive;
    const buf = new Uint32Array(1);
    while (true) {
      cryptoObj.getRandomValues(buf);
      if (buf[0] < limit) {
        return buf[0] % maxExclusive;
      }
    }
  }
  return Math.floor(Math.random() * maxExclusive);
}

export function executeBrowserSimulationDraw(params: {
  requestId: string;
  prizeId: string;
  participants: Participant[];
  prizes: Prize[];
  winners: WinnerRecord[];
  history: DrawHistoryItem[];
  allowDuplicateWinners: boolean;
}): {
  ok: boolean;
  message?: string;
  winnerRecord?: WinnerRecord;
  candidates: Participant[];
  nextPrizes: Prize[];
  nextWinners: WinnerRecord[];
  nextHistory: DrawHistoryItem[];
} {
  // Idempotent lookup
  const existing = params.winners.find((w) => w.requestId === params.requestId);
  if (existing) {
    return {
      ok: true,
      winnerRecord: existing,
      candidates: params.participants,
      nextPrizes: params.prizes,
      nextWinners: params.winners,
      nextHistory: params.history,
    };
  }

  const metrics = computeDrawMetrics({
    participants: params.participants,
    winners: params.winners,
    prizes: params.prizes,
    selectedPrizeId: params.prizeId,
    allowDuplicateWinners: params.allowDuplicateWinners,
    mode: 'simulation',
  });

  if (!metrics.selectedPrize) {
    return {
      ok: false,
      message: '선택한 테스트 경품을 찾을 수 없습니다.',
      candidates: metrics.eligibleParticipants,
      nextPrizes: params.prizes,
      nextWinners: params.winners,
      nextHistory: params.history,
    };
  }
  if (!metrics.isPrizeActive || metrics.prizeRemainingCount <= 0) {
    return {
      ok: false,
      message: '해당 테스트 경품의 추첨 수량이 모두 완료되었습니다.',
      candidates: metrics.eligibleParticipants,
      nextPrizes: params.prizes,
      nextWinners: params.winners,
      nextHistory: params.history,
    };
  }
  if (metrics.eligibleParticipants.length === 0) {
    return {
      ok: false,
      message: '추첨 가능한 테스트 참가자가 없습니다. 테스트 초기화를 실행해 주세요.',
      candidates: [],
      nextPrizes: params.prizes,
      nextWinners: params.winners,
      nextHistory: params.history,
    };
  }

  const pickedIndex = getCryptoRandomInt(metrics.eligibleParticipants.length);
  const chosen = metrics.eligibleParticipants[pickedIndex];
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const roundId = `SIM-R${String(params.winners.length + 1).padStart(3, '0')}`;

  const winnerRecord: WinnerRecord = {
    roundId,
    requestId: params.requestId,
    prizeId: metrics.selectedPrize.id,
    prizeName: metrics.selectedPrize.name,
    prizeRank: metrics.selectedPrize.rank,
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
    prizeId: metrics.selectedPrize.id,
    prizeName: `${metrics.selectedPrize.rank} ${metrics.selectedPrize.name}`,
    startedAt: now,
    participantId: chosen.id,
    department: chosen.department,
    name: chosen.name,
    result: 'WON',
    invalidated: false,
    processedAt: now,
    source: 'simulation',
  };

  const nextPrizes = params.prizes.map((p) => {
    if (p.id !== metrics.selectedPrize!.id) return p;
    const nextDrawn = p.drawnCount + 1;
    const nextRem = Math.max(0, p.quantity - nextDrawn);
    return {
      ...p,
      drawnCount: nextDrawn,
      remainingCount: nextRem,
      status: nextDrawn >= p.quantity ? ('COMPLETED' as const) : ('ACTIVE' as const),
    };
  });

  return {
    ok: true,
    winnerRecord,
    candidates: metrics.eligibleParticipants,
    nextPrizes,
    nextWinners: [winnerRecord, ...params.winners],
    nextHistory: [historyItem, ...params.history],
  };
}

/**
 * Builds a single-card shuffle sequence whose final step is guaranteed to be
 * the server/simulation-confirmed winner. Never renders multiple simultaneous names.
 */
export function buildSingleCardShufflePlan(
  candidates: Participant[],
  winner: Participant,
  durationSeconds: DrawSpeedSeconds = 15
): SingleCardShufflePlan {
  const pool = candidates.length > 0 ? [...candidates] : [winner];
  const totalSteps =
    durationSeconds >= 30 ? 148 : durationSeconds >= 20 ? 112 : durationSeconds >= 15 ? 88 : 64;

  // Seeded pseudo-random shuffle based on winner ID so transitions feel organic yet deterministic in tests
  const shuffled = [...pool];
  let seed = 0;
  for (let i = 0; i < winner.id.length; i++) {
    seed = (seed * 31 + winner.id.charCodeAt(i)) >>> 0;
  }
  for (let i = shuffled.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  const sequence: Participant[] = [];
  for (let i = 0; i < totalSteps - 1; i++) {
    let pick = shuffled[i % shuffled.length];
    if (shuffled.length >= 2 && sequence.length > 0 && pick.id === sequence[sequence.length - 1].id) {
      pick = shuffled[(i + 1) % shuffled.length];
    }
    sequence.push(pick);
  }

  // Ensure the penultimate entry differs from the final winner when possible
  if (shuffled.length >= 2 && sequence.length > 0 && sequence[sequence.length - 1].id === winner.id) {
    const alt = shuffled.find((p) => p.id !== winner.id);
    if (alt) sequence[sequence.length - 1] = alt;
  }

  sequence.push(winner);

  return {
    sequence,
    totalCandidates: pool.length,
    winner,
  };
}

export function resolveShufflePhase(
  elapsedMs: number,
  durationSeconds: DrawSpeedSeconds
): DrawPhase {
  if (elapsedMs <= 0) return 'READY';
  const totalMs = durationSeconds * 1000;
  const progress = elapsedMs / totalMs;

  if (progress >= 1) return 'WINNER';
  if (progress >= 0.45) return 'DECELERATION';
  if (progress >= 0.05) return 'SHUFFLE';
  return 'ACTIVATION';
}

export function computeSingleCardTimeline(
  elapsedMs: number,
  durationSeconds: DrawSpeedSeconds,
  totalSteps: number
): SingleCardTimelineState {
  if (elapsedMs <= 0 || totalSteps <= 1) {
    return {
      phase: elapsedMs <= 0 ? 'READY' : 'WINNER',
      progress: elapsedMs <= 0 ? 0 : 1,
      stepIndex: elapsedMs <= 0 ? 0 : Math.max(0, totalSteps - 1),
      isFinalTwoSeconds: false,
    };
  }

  const totalMs = durationSeconds * 1000;
  const clampedElapsed = Math.min(totalMs, Math.max(0, elapsedMs));
  const progress = clampedElapsed / totalMs;
  const phase = resolveShufflePhase(clampedElapsed, durationSeconds);

  if (clampedElapsed >= totalMs) {
    return {
      phase: 'WINNER',
      progress: 1,
      stepIndex: totalSteps - 1,
      isFinalTwoSeconds: true,
    };
  }

  const tailWindowMs = Math.min(2000, totalMs * 0.25);
  const mainEndMs = totalMs - tailWindowMs;
  const tailSteps = Math.min(4, Math.max(1, totalSteps - 2));
  const mainSteps = Math.max(1, totalSteps - 1 - tailSteps);

  let stepIndex = 0;
  let isFinalTwoSeconds = false;

  if (clampedElapsed < mainEndMs) {
    const u = clampedElapsed / mainEndMs;
    // Fast initial flip rate across first 45%, progressively easing down into the final 2s tail
    const eased =
      u < 0.45
        ? (u / 0.45) * 0.62
        : 0.62 + (1 - Math.pow(1 - (u - 0.45) / 0.55, 2.3)) * 0.38;
    stepIndex = Math.min(mainSteps - 1, Math.floor(eased * mainSteps));
  } else {
    isFinalTwoSeconds = true;
    const tailU = (clampedElapsed - mainEndMs) / tailWindowMs;
    // Deliberate slow flips (~400-500ms each) across the final 2 seconds before locking on winner
    const tailOffset = Math.min(tailSteps - 1, Math.floor(tailU * tailSteps));
    stepIndex = mainSteps + tailOffset;
  }

  return {
    phase,
    progress,
    stepIndex: Math.min(totalSteps - 1, Math.max(0, stepIndex)),
    isFinalTwoSeconds,
  };
}

/**
 * Builds a vertical slot-machine reel strip with lead-in and trailing neighbor
 * entries around the exact targetIndex where winner sits (matched by winner.id).
 */
export function buildSlotReelPlan(
  candidates: Participant[],
  winner: Participant,
  durationSeconds: DrawSpeedSeconds = 15
): SlotReelPlan {
  const pool = candidates.length > 0 ? [...candidates] : [winner];
  const travelSteps =
    durationSeconds >= 30
      ? 290
      : durationSeconds >= 20
        ? 206
        : durationSeconds >= 15
          ? 160
          : 112;

  const shuffled = [...pool];
  let seed = 0;
  for (let i = 0; i < winner.id.length; i++) {
    seed = (seed * 31 + winner.id.charCodeAt(i)) >>> 0;
  }
  for (let i = shuffled.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = tmp;
  }

  const pickDistinctFrom = (cursor: number, forbiddenIds: Set<string>): Participant => {
    if (shuffled.length === 1) return shuffled[0];
    for (let offset = 0; offset < shuffled.length; offset++) {
      const candidate = shuffled[(cursor + offset) % shuffled.length];
      if (!forbiddenIds.has(candidate.id)) return candidate;
    }
    return shuffled[cursor % shuffled.length];
  };

  const startIndex = 1;
  const targetIndex = startIndex + travelSteps;
  const items: Participant[] = [];

  // Lead-in item (index 0, visible above startIndex when reel begins)
  items.push(shuffled[0]);

  // Rolled items 1 .. targetIndex - 1
  for (let idx = 1; idx < targetIndex; idx++) {
    const prev = items[idx - 1];
    const forbidden = new Set<string>([prev.id]);
    // Guarantee penultimate item differs from winner when pool has >= 2 participants
    if (idx === targetIndex - 1 && shuffled.length >= 2) {
      forbidden.add(winner.id);
    }
    items.push(pickDistinctFrom(idx, forbidden));
  }

  // Exact winner locked at targetIndex
  items.push(winner);

  // Trailing neighbor items (targetIndex + 1, targetIndex + 2) so lower reel rows remain populated
  for (let tail = 0; tail < 2; tail++) {
    const prev = items[items.length - 1];
    const nextNeighbor = pickDistinctFrom(targetIndex + tail + 1, new Set([prev.id]));
    items.push(nextNeighbor);
  }

  return {
    items,
    startIndex,
    targetIndex,
    totalCandidates: pool.length,
    winner,
  };
}

/**
 * Evaluates continuous vertical reel position, velocity, motion blur, and phase
 * across 5 dramatic stages:
 *   1) START (0-6%): acceleration from rest
 *   2) HIGH SPEED (6-44%): fast unreadable blur
 *   3) DECELERATION (44% - tailStart): smooth cosine slowdown, names become readable
 *   4) FINAL SLOWDOWN (final ~2.6-3.3s): 3-step detent hesitation before settling
 *   5) WINNER (100%): exact lock on plan.targetIndex
 */
export function computeSlotReelState(
  elapsedMs: number,
  durationSeconds: DrawSpeedSeconds,
  plan: SlotReelPlan
): SlotReelState {
  const { startIndex, targetIndex } = plan;
  const totalMs = Math.max(1000, durationSeconds * 1000);

  if (elapsedMs <= 0) {
    return {
      phase: 'READY',
      progress: 0,
      position: startIndex,
      centerIndex: startIndex,
      velocityItemsPerSec: 0,
      motionBlurPx: 0,
      isFinalSlowdown: false,
    };
  }

  if (elapsedMs >= totalMs) {
    return {
      phase: 'WINNER',
      progress: 1,
      position: targetIndex,
      centerIndex: targetIndex,
      velocityItemsPerSec: 0,
      motionBlurPx: 0,
      isFinalSlowdown: true,
    };
  }

  const u = Math.min(1, Math.max(0, elapsedMs / totalMs));
  const totalTravel = Math.max(1, targetIndex - startIndex);
  const tailSteps = Math.min(3, Math.max(1, totalTravel - 2));
  const mainSteps = totalTravel - tailSteps;

  const tailRatio =
    durationSeconds <= 10
      ? 0.26
      : durationSeconds <= 15
        ? 0.2
        : durationSeconds <= 20
          ? 0.15
          : 0.11;
  const uTail = 1 - tailRatio;
  const uAccel = 0.06;
  const uCruiseEnd = 0.44;
  const rEnd = 0.08;

  const phase: DrawPhase =
    u >= uCruiseEnd ? 'DECELERATION' : u >= uAccel ? 'SHUFFLE' : 'ACTIVATION';

  // Integral normalization so velocity curve integrates cleanly to mainSteps on [0, uTail]
  const decelSpan = Math.max(0.01, uTail - uCruiseEnd);
  const cruiseSpan = Math.max(0.01, uCruiseEnd - uAccel);
  const areaCoeff = 0.5 * uAccel + cruiseSpan + 0.5 * decelSpan * (1 + rEnd);
  const vPeakPerU = mainSteps / areaCoeff;
  const vEndPerU = rEnd * vPeakPerU;

  let position = startIndex;
  let velocityPerU = 0;
  let isFinalSlowdown = false;

  if (u < uTail) {
    if (u <= uAccel) {
      const s = u / uAccel;
      position = startIndex + 0.5 * vPeakPerU * uAccel * s * s;
      velocityPerU = vPeakPerU * s;
    } else if (u <= uCruiseEnd) {
      const baseArea = 0.5 * vPeakPerU * uAccel;
      position = startIndex + baseArea + vPeakPerU * (u - uAccel);
      velocityPerU = vPeakPerU;
    } else {
      const baseArea = vPeakPerU * (0.5 * uAccel + cruiseSpan);
      const w = (u - uCruiseEnd) / decelSpan;
      const cosIntegral = 0.5 * (w + Math.sin(Math.PI * w) / Math.PI);
      const decelArea =
        decelSpan * (vEndPerU * w + (vPeakPerU - vEndPerU) * cosIntegral);
      position = startIndex + baseArea + decelArea;
      velocityPerU =
        vEndPerU + (vPeakPerU - vEndPerU) * 0.5 * (1 + Math.cos(Math.PI * w));
    }
  } else {
    isFinalSlowdown = true;
    const w = Math.min(1, Math.max(0, (u - uTail) / Math.max(0.001, 1 - uTail)));
    const rawTail = w * tailSteps;
    const k = Math.min(tailSteps - 1, Math.floor(rawTail));
    const r = rawTail - k;

    let localProg: number;
    let localDeriv: number;
    if (k < tailSteps - 1) {
      // Magnetic detent hesitation: pauses momentarily near each centered name
      localProg = r - 0.125 * Math.sin(2 * Math.PI * r);
      localDeriv = 1 - 0.25 * Math.PI * Math.cos(2 * Math.PI * r);
    } else {
      // Smooth decisive ease-out locking onto the final winner
      localProg = 1 - Math.pow(1 - r, 2.2);
      localDeriv = 2.2 * Math.pow(1 - r, 1.2);
    }

    position = startIndex + mainSteps + k + localProg;
    velocityPerU = (tailSteps / Math.max(0.001, 1 - uTail)) * localDeriv;
  }

  const clampedPos = Math.min(targetIndex, Math.max(startIndex, position));
  const velocityItemsPerSec = velocityPerU / durationSeconds;
  // Motion blur scales smoothly with scroll speed and drops to 0 during readable slowdown
  const speedRatio = Math.min(1, Math.max(0, (velocityItemsPerSec - 4.5) / 14));
  const motionBlurPx = isFinalSlowdown ? 0 : Number((speedRatio * 4.2).toFixed(2));

  return {
    phase,
    progress: u,
    position: clampedPos,
    centerIndex: Math.min(targetIndex, Math.max(startIndex, Math.floor(clampedPos + 0.02))),
    velocityItemsPerSec,
    motionBlurPx,
    isFinalSlowdown,
  };
}

export function escapeCsvCell(value: string | number | boolean | undefined): string {
  const str = value === undefined || value === null ? '' : String(value);
  const safe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatWinnersCsv(winners: WinnerRecord[]): string {
  const headers = [
    '회차 ID',
    '경품 등급',
    '경품명',
    '참가번호',
    '소속 부서',
    '이름',
    '당첨 일시',
    '상태',
    '출처',
    '무효 사유',
  ];

  const rows = winners.map((w) => [
    escapeCsvCell(w.roundId),
    escapeCsvCell(w.prizeRank),
    escapeCsvCell(w.prizeName),
    escapeCsvCell(w.participantNumber),
    escapeCsvCell(w.department),
    escapeCsvCell(w.name),
    escapeCsvCell(w.drawnAt),
    escapeCsvCell(w.status === 'CONFIRMED' ? '확정' : '무효'),
    escapeCsvCell(w.source === 'live' ? 'Google Sheets' : '시뮬레이션'),
    escapeCsvCell(w.invalidateReason || ''),
  ]);

  return '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
}

export function clampWinnerSlotCount(count: number): WinnerSlotCount {
  const n = Math.floor(Number.isFinite(count) ? count : 1);
  if (n <= 1) return 1;
  if (n === 2) return 2;
  if (n === 3) return 3;
  if (n === 4) return 4;
  return 5;
}

export function createEmptyWinnerSlots(count: WinnerSlotCount): WinnerSlotState[] {
  const safeCount = clampWinnerSlotCount(count);
  return Array.from({ length: safeCount }, (_, slotIndex) => ({
    slotIndex,
    status: 'EMPTY' as const,
    winner: null,
  }));
}

export function hasConfirmedWinnerSlots(slots: WinnerSlotState[]): boolean {
  return slots.some((s) => s.status === 'CONFIRMED' && Boolean(s.winner));
}

export function areAllWinnerSlotsConfirmed(slots: WinnerSlotState[]): boolean {
  return slots.length > 0 && slots.every((s) => s.status === 'CONFIRMED' && Boolean(s.winner));
}

export function canChangeWinnerSlotCount(phase: DrawPhase, slots: WinnerSlotState[]): boolean {
  const isShuffling =
    phase === 'ACTIVATION' ||
    phase === 'SHUFFLE' ||
    phase === 'DECELERATION' ||
    slots.some((s) => s.status === 'SHUFFLING');
  if (isShuffling) return false;
  return !hasConfirmedWinnerSlots(slots);
}

export function formatSlotNumber(slotIndex: number): string {
  return String(slotIndex + 1).padStart(2, '0');
}

