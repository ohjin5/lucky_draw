export type DrawPhase =
  | 'READY'
  | 'ACTIVATION'
  | 'SHUFFLE'
  | 'DECELERATION'
  | 'WINNER';

export type DrawSpeedSeconds = 10 | 15 | 20 | 30;

export type DrawGapSeconds = 0.5 | 1 | 2 | 3;

export type WinnerSlotCount = 1 | 2 | 3 | 4 | 5;

export type WinnerSlotStatus = 'EMPTY' | 'SHUFFLING' | 'CONFIRMED';

export interface WinnerSlotState {
  slotIndex: number;
  status: WinnerSlotStatus;
  winner: WinnerRecord | null;
}

export type AppViewMode = 'register' | 'draw' | 'admin';

export type OperationMode = 'live' | 'simulation';

export interface Participant {
  id: string;
  number: number;
  department: string;
  name: string;
  timestamp: string;
  excluded?: boolean;
}

export interface ParticipantsResponse {
  success: boolean;
  mode: OperationMode;
  totalResponses: number;
  validCount: number;
  duplicateCount: number;
  participantCount: number;
  participants: Participant[];
  message?: string;
}

export type PrizeStatus = 'ACTIVE' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'INACTIVE';

export interface Prize {
  id: string;
  rank: string;
  name: string;
  quantity: number;
  order: number;
  drawnCount: number;
  remainingCount?: number;
  status: PrizeStatus;
  isGrandPrize?: boolean;
}

export interface WinnerRecord {
  roundId: string;
  requestId: string;
  prizeId: string;
  prizeName: string;
  prizeRank: string;
  participantId: string;
  participantNumber: number;
  department: string;
  name: string;
  drawnAt: string;
  status: 'CONFIRMED' | 'INVALIDATED';
  source: OperationMode;
  invalidatedAt?: string;
  invalidateReason?: string;
}

export interface DrawHistoryItem {
  requestId: string;
  roundId: string;
  prizeId: string;
  prizeName: string;
  startedAt: string;
  participantId: string;
  department: string;
  name: string;
  result: 'WON' | 'INVALIDATED';
  invalidated: boolean;
  processedAt: string;
  source: OperationMode;
}

export interface EventSettings {
  registrationClosed: boolean;
  allowDuplicateWinners: boolean;
  retentionPeriodText: string;
  consentPurposeText: string;
  consentItemsText: string;
  consentRefusalNotice: string;
}

export interface SystemCapabilities {
  appsScriptUrlConfigured: boolean;
  appsScriptSecretConfigured: boolean;
  appsScriptReachable: boolean;
  appsScriptDrawSupported: boolean;
  appsScriptStatusText: string;
  authConfigured: boolean;
  needsFirstRunSetup: boolean;
  mode: OperationMode;
}

export interface AuthSessionState {
  authenticated: boolean;
  needsFirstRunSetup: boolean;
  authSource: 'env' | 'claimed' | 'unconfigured' | 'invalid_config';
  authMethod?: 'bcrypt' | 'scrypt' | 'passcode' | 'claimed' | 'unconfigured' | 'invalid_config';
  envRequired?: boolean;
}

export interface DrawStatusResponse {
  success: boolean;
  drawStatusSupported?: boolean;
  registrationClosed?: boolean;
  totalParticipants?: number;
  validCount?: number;
  availableCount?: number;
  eligibleCount?: number;
  activeWinners?: number;
  activeWinnerCount?: number;
  duplicateCount?: number;
  prizes?: Prize[];
  winners?: WinnerRecord[];
  message?: string;
}

export interface DrawMetrics {
  totalParticipants: number;
  eligibleParticipants: Participant[];
  eligibleCount: number;
  activeWinnerCount: number;
  selectedPrize: Prize | null;
  isPrizeActive: boolean;
  prizeDrawnCount: number;
  prizeRemainingCount: number;
  canStartDraw: boolean;
  disabledReason: string;
}
