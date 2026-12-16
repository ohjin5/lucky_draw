import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, RotateCcw, Settings } from 'lucide-react';
import { DigitalLever } from './DigitalLever';
import { PresenterControlDrawer } from './PresenterControlDrawer';
import { SlotMachineReel, type SlotMachineReelHandle } from './SlotMachineReel';
import {
  areAllWinnerSlotsConfirmed,
  buildSlotReelPlan,
  canChangeWinnerSlotCount,
  clampWinnerSlotCount,
  computeDrawMetrics,
  computeSlotReelState,
  createEmptyWinnerSlots,
  formatSlotNumber,
  getEligibleCandidates,
  normalizeParticipants,
  hasConfirmedWinnerSlots,
  type SlotReelPlan,
} from '../utils/drawLogic';
import { shuffleAudio } from '../utils/shuffleAudio';
import { adminFetch } from '../utils/adminApi';
import type { DrawExecutionResult } from '../App';
import type {
  DrawGapSeconds,
  DrawPhase,
  DrawSpeedSeconds,
  EventSettings,
  OperationMode,
  Participant,
  Prize,
  SystemCapabilities,
  WinnerRecord,
  WinnerSlotCount,
  WinnerSlotState,
} from '../types/luckyDraw';

interface DigitalNameShuffleArenaProps {
  initialPrizeId: string;
  onLotto: (id: string) => void;
  mode: OperationMode;
  onChangeMode: (mode: OperationMode) => void;
  authenticated: boolean;
  capabilities: SystemCapabilities;
  participants: Participant[];
  totalRegisteredCount: number;
  serverTotalParticipants?: number | null;
  serverAvailableCount?: number | null;
  serverActiveWinners?: number | null;
  serverHealthy?: boolean;
  prizes: Prize[];
  winners: WinnerRecord[];
  settings: EventSettings;
  loadingData: boolean;
  dataConnectionError?: string;
  simParticipantCount: number;
  onSetSimulationCount: (count: number) => void;
  onResetSimulation: () => void;
  onExecuteDraw: (
    prizeId: string,
    requestId: string,
    selectedPrize: Prize | null,
    extraExcludedIds?: string[]
  ) => Promise<DrawExecutionResult>;
  onInvalidateWinner: (
    roundId: string,
    reason: string,
    options?: { participantId?: string; markAbsent?: boolean; skipRefresh?: boolean }
  ) => Promise<{ ok: boolean; message?: string }>;
  onRefreshData: () => Promise<void>;
  onDrawCompleted: () => Promise<void>;
  onToggleRegistrationClosed: () => Promise<void>;
  onOpenQr: () => void;
  onNavigateAdmin: (tab?: 'participants' | 'prizes' | 'history' | 'settings') => void;
  onNavigateRegister: () => void;
  onLogout: () => Promise<void>;
  restoredWinner?: WinnerRecord | null;
  onWinnerConfirmed?: (winner: WinnerRecord) => void;
  onClearRestoredWinner?: () => void;
}

const FAST_REEL_MS = 3000;
const FAST_STAGGER_MS = 250;
const FAST_LOCK_MS = 240;
// Only fifth prize uses the shorter presentation timing.
const FIFTH_REEL_MS = 3500;
const FIFTH_REVEAL_GAP_MS = 500;
const FIFTH_DECEL_MS = 650;
const FIFTH_FOLLOWUP_DECEL_MS = 350;
const FIFTH_FOLLOWUP_REEL_MS = 1200;
const FIFTH_STAGGER_MS = 50;
const FIFTH_LOCK_MS = 120;
const isFifthPrize = (rank: string) => /^5\s*(?:위|등)?$/.test(rank.trim());

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vRot: number;
  w: number;
  h: number;
  color: string;
}

function getSingleWinnerDeptSizeClass(dept: string): string {
  const len = dept.trim().length;
  if (len >= 18) return 'text-lg sm:text-xl xl:text-2xl';
  if (len >= 12) return 'text-xl sm:text-2xl xl:text-3xl';
  return 'text-2xl sm:text-3xl xl:text-4xl';
}

// Match the reward headline size; fit unusually long names inside the available row.
function getMultiSlotFontSize(department: string, name: string): string {
  const measure = (value: string) => Array.from(value.trim()).reduce(
    (width, char) => width + (/^[\x00-\x7F]$/.test(char) ? 0.65 : 1), 0
  );
  const units = Math.max(1, measure(department) + measure(name) + 0.8);
  return `max(0.85rem, min(clamp(1.65rem, 2.65vw, 2.9rem), ${Math.min(100, 96 / units).toFixed(3)}cqi))`;
}

export function DigitalNameShuffleArena({
  initialPrizeId,
  onLotto,
  mode,
  onChangeMode,
  authenticated,
  capabilities,
  participants,
  totalRegisteredCount,
  serverTotalParticipants = null,
  serverAvailableCount = null,
  serverActiveWinners = null,
  serverHealthy = true,
  prizes,
  winners,
  settings,
  loadingData,
  dataConnectionError,
  simParticipantCount,
  onSetSimulationCount,
  onResetSimulation,
  onExecuteDraw,
  onInvalidateWinner,
  onRefreshData,
  onDrawCompleted,
  onToggleRegistrationClosed,
  onOpenQr,
  onNavigateAdmin,
  onNavigateRegister,
  onLogout,
  restoredWinner = null,
  onWinnerConfirmed,
  onClearRestoredWinner,
}: DigitalNameShuffleArenaProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const confettiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const reelRefs = useRef<(SlotMachineReelHandle | null)[]>([]);

  const [panelOpen, setPanelOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [speedSeconds, setSpeedSeconds] = useState<DrawSpeedSeconds>(15);
  const [drawGapSeconds, setDrawGapSeconds] = useState<DrawGapSeconds>(1);
  const [batchCount, setBatchCount] = useState<WinnerSlotCount>(1);
  const [selectedPrizeId, setSelectedPrizeId] = useState<string>(initialPrizeId);
  const [togglingRegClosed, setTogglingRegClosed] = useState(false);

  const [soundMuted, setSoundMuted] = useState(false);
  const [soundVolume, setSoundVolume] = useState(65);

  const [phase, setPhase] = useState<DrawPhase>(() => (restoredWinner ? 'WINNER' : 'READY'));
  const [isFinalSlowdown, setIsFinalSlowdown] = useState(false);
  const [startingDraw, setStartingDraw] = useState(false);
  const [drawError, setDrawError] = useState('');
  const [activeSlotIndex, setActiveSlotIndex] = useState<number | null>(null);

  const [winnerSlots, setWinnerSlots] = useState<WinnerSlotState[]>(() => {
    if (restoredWinner) {
      return [{ slotIndex: 0, status: 'CONFIRMED', winner: restoredWinner }];
    }
    return createEmptyWinnerSlots(1);
  });

  const [redrawConfirmSlotIndex, setRedrawConfirmSlotIndex] = useState<number | null>(null);
  const [redrawingSlotIndex, setRedrawingSlotIndex] = useState<number | null>(null);

  // Latest callback & value refs for sequential async loops
  const onExecuteDrawRef = useRef(onExecuteDraw);
  onExecuteDrawRef.current = onExecuteDraw;
  const onInvalidateWinnerRef = useRef(onInvalidateWinner);
  onInvalidateWinnerRef.current = onInvalidateWinner;
  const onDrawCompletedRef = useRef(onDrawCompleted);
  onDrawCompletedRef.current = onDrawCompleted;
  const onWinnerConfirmedRef = useRef(onWinnerConfirmed);
  onWinnerConfirmedRef.current = onWinnerConfirmed;
  const speedSecondsRef = useRef(speedSeconds);
  speedSecondsRef.current = speedSeconds;
  const participantsRef = useRef(participants);
  participantsRef.current = participants;
  const winnersRef = useRef(winners);
  winnersRef.current = winners;
  const allowDupRef = useRef(settings.allowDuplicateWinners);
  allowDupRef.current = settings.allowDuplicateWinners;

  const runTokenRef = useRef(0);
  const gapTimerRef = useRef<number | null>(null);

  const animRef = useRef<{
    running: boolean;
    elapsedMs: number;
    durationSec: DrawSpeedSeconds;
    plan: SlotReelPlan | null;
    rafId: number;
    confettiRafId: number;
    confetti: ConfettiPiece[];
    lastCenterIndex: number;
    lastPhase: DrawPhase;
    lastFinalSlowdown: boolean;
    lockTriggered: boolean;
  }>({
    running: false,
    elapsedMs: 0,
    durationSec: 15,
    plan: null,
    rafId: 0,
    confettiRafId: 0,
    confetti: [],
    lastCenterIndex: -1,
    lastPhase: restoredWinner ? 'WINNER' : 'READY',
    lastFinalSlowdown: false,
    lockTriggered: false,
  });

  useEffect(() => {
    if (restoredWinner && batchCount === 1 && !animRef.current.running && runTokenRef.current === 0) {
      setWinnerSlots([{ slotIndex: 0, status: 'CONFIRMED', winner: restoredWinner }]);
      setPhase('WINNER');
    }
  }, [restoredWinner, batchCount]);

  useEffect(() => {
    shuffleAudio.setMuted(soundMuted);
  }, [soundMuted]);

  useEffect(() => {
    shuffleAudio.setVolume(soundVolume / 100);
  }, [soundVolume]);

  const pendingRequestRef = useRef<{ requestId: string; prizeId: string; mode: OperationMode } | null>(
    null
  );
  useEffect(() => {
    pendingRequestRef.current = null;
  }, [selectedPrizeId, mode, batchCount]);

  // Auto-select first active incomplete prize ONLY when no confirmed winners are displayed and no draw is running
  useEffect(() => {
    if (prizes.length === 0) return;
    if (
      startingDraw ||
      animRef.current.running ||
      redrawingSlotIndex !== null ||
      hasConfirmedWinnerSlots(winnerSlots)
    ) {
      return;
    }
    const currentValid = prizes.find(
      (p) =>
        p.id === selectedPrizeId &&
        p.status !== 'INACTIVE' &&
        p.status !== 'COMPLETED' &&
        p.drawnCount < p.quantity
    );
    if (currentValid) return;
    const nextPending =
      prizes.find(
        (p) => p.status !== 'INACTIVE' && p.status !== 'COMPLETED' && p.drawnCount < p.quantity
      ) || prizes[0];
    if (nextPending) {
      setSelectedPrizeId(nextPending.id);
    }
  }, [prizes, selectedPrizeId, winnerSlots, redrawingSlotIndex, startingDraw]);

  const metrics = useMemo(
    () =>
      computeDrawMetrics({
        participants,
        winners,
        prizes,
        selectedPrizeId,
        allowDuplicateWinners: settings.allowDuplicateWinners,
        dataConnectionError,
        startingDraw: startingDraw || activeSlotIndex !== null || redrawingSlotIndex !== null,
        loadingData: mode === 'live' ? loadingData : false,
        authenticated,
        serverHealthy: mode === 'live' ? serverHealthy : true,
        mode,
        batchCount,
        serverTotalParticipants: mode === 'live' ? serverTotalParticipants : null,
        serverAvailableCount: mode === 'live' ? serverAvailableCount : null,
        serverActiveWinners: mode === 'live' ? serverActiveWinners : null,
      }),
    [
      participants,
      winners,
      prizes,
      selectedPrizeId,
      settings.allowDuplicateWinners,
      dataConnectionError,
      startingDraw,
      activeSlotIndex,
      redrawingSlotIndex,
      mode,
      batchCount,
      loadingData,
      authenticated,
      serverHealthy,
      serverTotalParticipants,
      serverAvailableCount,
      serverActiveWinners,
    ]
  );

  // Sync fullscreen status
  useEffect(() => {
    const onFsChange = () => {
      const fs = Boolean(document.fullscreenElement);
      setIsFullscreen(fs);
      if (fs) {
        setPanelOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await (containerRef.current || document.documentElement).requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if blocked by iframe sandbox
    }
  };

  const stopConfetti = useCallback(() => {
    const s = animRef.current;
    if (s.confettiRafId) {
      cancelAnimationFrame(s.confettiRafId);
      s.confettiRafId = 0;
    }
    s.confetti = [];
    const canvas = confettiCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, []);

  const triggerWinnerConfetti = useCallback(() => {
    stopConfetti();
    const canvas = confettiCanvasRef.current;
    const host = stageAreaRef.current;
    if (!canvas || !host) return;

    const w = Math.max(640, host.clientWidth || 1280);
    const h = Math.max(400, host.clientHeight || 720);
    canvas.width = w;
    canvas.height = h;

    const colors = ['#FFFFFF', '#E2EEFF', '#B7E5FF', '#39A5FF', '#246BFD'];
    const s = animRef.current;
    s.confetti = Array.from({ length: 84 }, (_, idx) => ({
      x: (idx / 84) * w + (Math.random() - 0.5) * 36,
      y: -20 - Math.random() * 200,
      vx: (Math.random() - 0.5) * 2.6,
      vy: 2.0 + Math.random() * 2.6,
      rot: Math.random() * Math.PI * 2,
      vRot: (Math.random() - 0.5) * 0.14,
      w: 7 + (idx % 4) * 2,
      h: 4 + (idx % 3) * 2,
      color: colors[idx % colors.length],
    }));

    const startAt = performance.now();
    const stepConfetti = (now: number) => {
      const elapsed = now - startAt;
      const ctx = canvas.getContext('2d');
      if (!ctx || elapsed > 3800) {
        stopConfetti();
        return;
      }
      ctx.clearRect(0, 0, w, h);
      const fadeOut = elapsed > 2800 ? Math.max(0, 1 - (elapsed - 2800) / 1000) : 1;
      ctx.globalAlpha = fadeOut;

      for (const cf of s.confetti) {
        cf.x += cf.vx;
        cf.y += cf.vy;
        cf.vy += 0.045;
        cf.rot += cf.vRot;
        if (cf.y > h + 20) {
          cf.y = -15;
          cf.vy = 2 + Math.random() * 2;
        }
        ctx.save();
        ctx.translate(cf.x, cf.y);
        ctx.rotate(cf.rot);
        ctx.fillStyle = cf.color;
        ctx.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      s.confettiRafId = requestAnimationFrame(stepConfetti);
    };

    s.confettiRafId = requestAnimationFrame(stepConfetti);
  }, [stopConfetti]);

  const clearPendingTimers = useCallback(() => {
    if (gapTimerRef.current !== null) {
      window.clearTimeout(gapTimerRef.current);
      gapTimerRef.current = null;
    }
  }, []);

  const resetToReady = useCallback(
    (clearRestored = true, targetCount?: WinnerSlotCount) => {
      runTokenRef.current += 1;
      clearPendingTimers();

      const s = animRef.current;
      if (s.rafId) {
        cancelAnimationFrame(s.rafId);
        s.rafId = 0;
      }
      stopConfetti();
      s.running = false;
      s.elapsedMs = 0;
      s.plan = null;
      s.lastCenterIndex = -1;
      s.lastPhase = 'READY';
      s.lastFinalSlowdown = false;
      s.lockTriggered = false;

      const nextCount = targetCount ?? batchCount;
      setActiveSlotIndex(null);
      setRedrawingSlotIndex(null);
      setRedrawConfirmSlotIndex(null);
      setWinnerSlots(createEmptyWinnerSlots(nextCount));
      setIsFinalSlowdown(false);
      setStartingDraw(false);
      setPhase('READY');
      for (const reel of reelRefs.current) {
        reel?.reset();
      }

      if (clearRestored) {
        onClearRestoredWinner?.();
      }
    },
    [batchCount, clearPendingTimers, onClearRestoredWinner, stopConfetti]
  );

  useEffect(() => {
    return () => {
      runTokenRef.current += 1;
      if (gapTimerRef.current !== null) window.clearTimeout(gapTimerRef.current);
      if (animRef.current.rafId) cancelAnimationFrame(animRef.current.rafId);
      if (animRef.current.confettiRafId) cancelAnimationFrame(animRef.current.confettiRafId);
    };
  }, []);

  const prevModeRef = useRef<OperationMode>(mode);
  useEffect(() => {
    if (prevModeRef.current !== mode) {
      prevModeRef.current = mode;
      pendingRequestRef.current = null;
      setDrawError('');
      resetToReady(false);
    }
  }, [mode, resetToReady]);

  const canModifyBatchCount = canChangeWinnerSlotCount(phase, winnerSlots) && redrawingSlotIndex === null;

  const handleSelectBatchCount = useCallback(
    (nextCount: WinnerSlotCount) => {
      if (!canChangeWinnerSlotCount(phase, winnerSlots) || redrawingSlotIndex !== null) return;
      setBatchCount(nextCount);
      setDrawError('');
      setWinnerSlots(createEmptyWinnerSlots(nextCount));
      for (const reel of reelRefs.current) {
        reel?.reset();
      }
    },
    [phase, winnerSlots, redrawingSlotIndex]
  );

  // Apply the default once per selection, preserving manual changes on refresh.
  const configuredPrizeId = useRef('');
  useEffect(() => {
    const prize = prizes.find((p) => p.id === selectedPrizeId);
    if (!prize || configuredPrizeId.current === prize.id || !canModifyBatchCount) return;
    configuredPrizeId.current = prize.id;
    handleSelectBatchCount(clampWinnerSlotCount(prize.quantity - prize.drawnCount));
  }, [prizes, selectedPrizeId, canModifyBatchCount, handleSelectBatchCount]);

  // Keep the existing reel-plan time domain (compatible with drawLogic),
  // but play it on one shared, shorter real-time clock.
  const runBatchReelAnimation = useCallback((
    entries: { slotIdx: number; pool: Participant[]; winner: WinnerRecord }[],
    token: number
  ): Promise<boolean> => new Promise((resolve) => {
    if (runTokenRef.current !== token || !entries.length) { resolve(false); return; }
    const s = animRef.current;
    if (s.rafId) cancelAnimationFrame(s.rafId);
    const durationSec = speedSecondsRef.current;
    const fifth = isFifthPrize(entries[0].winner.prizeRank);
    const reelMs = fifth ? (entries[0].slotIdx === 0 ? FIFTH_REEL_MS : FIFTH_FOLLOWUP_REEL_MS) : FAST_REEL_MS;
    const gapMs = fifth ? FIFTH_STAGGER_MS : FAST_STAGGER_MS;
    const lockMs = fifth ? FIFTH_LOCK_MS : FAST_LOCK_MS;
    const virtualMs = durationSec * 1000;
    const reels = entries.map(({ slotIdx, pool, winner }, index) => {
      const participant: Participant = pool.find(p => p.id === winner.participantId) || {
        id: winner.participantId || `WIN-${winner.roundId}`,
        number: winner.participantNumber || 0,
        department: winner.department, name: winner.name, timestamp: winner.drawnAt,
      };
      const plan = buildSlotReelPlan(pool, participant, durationSec);
      return { slotIdx, plan, delay: index * gapMs, lastIndex: plan.startIndex };
    });
    s.running = true;
    s.elapsedMs = 0;
    s.durationSec = durationSec;
    s.plan = reels[0].plan;
    s.lastPhase = 'ACTIVATION';
    s.lastFinalSlowdown = false;
    s.lockTriggered = false;
    setPhase('ACTIVATION');
    setIsFinalSlowdown(false);
    shuffleAudio.playActivation();
    const startTime = performance.now();
    const endMs = reelMs + reels[reels.length - 1].delay;
    const stepLoop = (now: number) => {
      if (runTokenRef.current !== token) {
        s.running = false; s.rafId = 0; resolve(false); return;
      }
      const elapsed = Math.max(0, now - startTime);
      s.elapsedMs = elapsed;
      for (let i = 0; i < reels.length; i++) {
        const reel = reels[i];
        const t = Math.max(0, Math.min(1, (elapsed - reel.delay) / reelMs));
        const state = computeSlotReelState(t * virtualMs, durationSec, reel.plan);
        reelRefs.current[reel.slotIdx]?.renderFrame(reel.plan, state);
        // One audio/phase driver avoids five overlapping tick sounds.
        if (i === reels.length - 1) {
          if (state.centerIndex !== reel.lastIndex) {
            reel.lastIndex = state.centerIndex;
            if (state.phase === 'SHUFFLE') shuffleAudio.playShuffleTick(Math.min(1, state.velocityItemsPerSec / 18));
            else if (state.phase === 'DECELERATION') shuffleAudio.playFinalStep(state.isFinalSlowdown);
          }
          if (t < 1 && state.phase !== s.lastPhase) {
            s.lastPhase = state.phase; setPhase(state.phase);
          }
          if (state.isFinalSlowdown !== s.lastFinalSlowdown) {
            s.lastFinalSlowdown = state.isFinalSlowdown; setIsFinalSlowdown(state.isFinalSlowdown);
          }
        }
      }
      if (elapsed >= endMs && !s.lockTriggered) {
        s.lockTriggered = true; shuffleAudio.playFinalLock();
      }
      if (elapsed >= endMs + lockMs) {
        s.running = false; s.rafId = 0; setIsFinalSlowdown(false); resolve(true); return;
      }
      s.rafId = requestAnimationFrame(stepLoop);
    };
    s.rafId = requestAnimationFrame(stepLoop);
  }), []);

  const runSlotReelAnimation = useCallback((slotIdx: number, pool: Participant[], winner: WinnerRecord, token: number) =>
    runBatchReelAnimation([{ slotIdx, pool, winner }], token), [runBatchReelAnimation]);

  const resolveCandidatePool = useCallback(
    (resultCandidates: Participant[] | undefined, fallbackPool: Participant[], excludeIds: Set<string>) => {
      if (Array.isArray(resultCandidates) && resultCandidates.length > 0) {
        return resultCandidates;
      }
      if (fallbackPool.length > 0) {
        const filtered = allowDupRef.current
          ? fallbackPool
          : fallbackPool.filter((p) => !excludeIds.has(p.id));
        return filtered.length > 0 ? filtered : fallbackPool;
      }
      return [];
    },
    []
  );

  // The waiting reel is visual only. No local participant is ever selected as a winner.
  // Once the server confirms a winner, decelerate from the current reel position.
  const runLiveSlot = useCallback(async (
    slotIdx: number, pool: Participant[], token: number,
    request: () => Promise<DrawExecutionResult>,
    onSaved: (winner: WinnerRecord) => void,
    fifth: boolean,
  ): Promise<DrawExecutionResult> => {
    const s = animRef.current;
    if (s.rafId) cancelAnimationFrame(s.rafId);
    s.running = true;
    setPhase('ACTIVATION');
    setIsFinalSlowdown(false);
    shuffleAudio.playActivation();
    const started = performance.now();
    let result: DrawExecutionResult | undefined;
    let finishStart = 0;
    let finishPosition = 0;
    let finishTarget = 0;
    let finishMs = 0;
    let finalPlan: SlotReelPlan | null = null;
    let lastIndex = -1;
    let locked = false;
    const visualPool = pool.length ? pool : [];
    // Repeat the visual strip to keep the reel moving without a final lock.
    const cycle = Math.max(60, Math.ceil(60 / Math.max(1, visualPool.length)) * visualPool.length);
    const items = Array.from({ length: cycle * 2 + 80 }, (_, i) => visualPool[i % visualPool.length]);
    const speed = 24;
    const rampMs = 180;
    const reelMs = fifth ? (slotIdx === 0 ? FIFTH_REEL_MS : FIFTH_FOLLOWUP_REEL_MS) : FAST_REEL_MS;
    const minRollMs = fifth ? (slotIdx === 0 ? 1100 : 750) : 1950;
    const minFinishMs = fifth ? (slotIdx === 0 ? 550 : 450) : 900;
    const lockMs = fifth ? FIFTH_LOCK_MS : FAST_LOCK_MS;
    let frameResolve: (() => void) | undefined;
    const frames = new Promise<void>(resolve => { frameResolve = resolve; });
    const frame = (now: number) => {
      if (runTokenRef.current !== token || (result && (!result.ok || !result.winnerRecord))) {
        s.running = false; s.rafId = 0; frameResolve?.(); return;
      }
      try {
        const elapsed = Math.max(0, now - started);
        const travel = elapsed < rampMs ? speed * elapsed * elapsed / (2 * rampMs * 1000)
          : speed * (elapsed - rampMs / 2) / 1000;
        const position = cycle + (travel % cycle);
        // A slow server extends the rolling phase, never the final winner selection.
        if (!finalPlan && result?.ok && result.winnerRecord && elapsed >= minRollMs && visualPool.length) {
          const w = result.winnerRecord;
          const winner: Participant = { id: w.participantId, number: w.participantNumber || 0,
            department: w.department, name: w.name, timestamp: w.drawnAt };
          finishStart = now;
          finishPosition = position;
          finishMs = Math.max(minFinishMs, reelMs - elapsed);
          finishTarget = Math.ceil(position + speed * finishMs / 2000);
          const strip = [...items];
          strip[finishTarget] = winner;
          finalPlan = { items: strip, startIndex: Math.floor(position), targetIndex: finishTarget,
            totalCandidates: visualPool.length, winner };
          setPhase('DECELERATION');
          setIsFinalSlowdown(true);
        }
        if (finalPlan) {
          const t = Math.min(1, (now - finishStart) / finishMs);
          const pos = finishPosition + (finishTarget - finishPosition) * (1 - (1 - t) ** 2);
          const index = Math.round(pos);
          reelRefs.current[slotIdx]?.renderFrame(finalPlan, {
            phase: t === 1 ? 'WINNER' : 'DECELERATION', progress: t, position: pos,
            centerIndex: index, velocityItemsPerSec: 2 * (finishTarget - finishPosition) * (1 - t) * 1000 / finishMs,
            motionBlurPx: 2 * (1 - t), isFinalSlowdown: true,
          });
          if (index !== lastIndex && t < 1) shuffleAudio.playFinalStep(true);
          lastIndex = index;
          if (t === 1 && !locked) { locked = true; shuffleAudio.playFinalLock(); }
          if (now - finishStart >= finishMs + lockMs) {
            s.running = false; s.rafId = 0; frameResolve?.(); return;
          }
        } else if (visualPool.length) {
          const index = Math.round(position);
          const velocity = speed * Math.min(1, elapsed / rampMs);
          const plan: SlotReelPlan = { items, startIndex: cycle, targetIndex: cycle * 2,
            totalCandidates: visualPool.length, winner: visualPool[0] };
          reelRefs.current[slotIdx]?.renderFrame(plan, {
            phase: 'SHUFFLE', progress: 0.3, position, centerIndex: index,
            velocityItemsPerSec: velocity, motionBlurPx: 3, isFinalSlowdown: false,
          });
          if (elapsed >= rampMs && s.lastPhase !== 'SHUFFLE') {
            s.lastPhase = 'SHUFFLE'; setPhase('SHUFFLE');
          }
          if (index !== lastIndex) shuffleAudio.playShuffleTick(0.75);
          lastIndex = index;
        } else if (result?.ok && result.winnerRecord) {
          // An empty/stale local preview list must not prevent a saved result from being shown.
          s.running = false; s.rafId = 0; frameResolve?.(); return;
        }
        s.rafId = requestAnimationFrame(frame);
      } catch {
        // A rendering failure cannot cancel or repeat a server-side draw.
        s.running = false; s.rafId = 0; frameResolve?.();
      }
    };
    s.lastPhase = 'ACTIVATION';
    s.rafId = requestAnimationFrame(frame);
    try {
      result = await request();
      if (result.ok && result.winnerRecord) onSaved(result.winnerRecord);
    } catch {
      result = { ok: false, message: '추첨 요청 중 연결 오류가 발생했습니다. 관리자 이력을 확인해 주세요.' };
    }
    if (runTokenRef.current !== token) return result;
    await frames;
    setIsFinalSlowdown(false);
    return result;
  }, []);

  // Fifth prize only: all reels roll immediately; only server-confirmed results stop.
  const runFifthGroup = useCallback(async (
    count: number, pool: Participant[], token: number,
    request: (slotIdx: number) => Promise<DrawExecutionResult>,
    saved: Map<number, WinnerRecord>,
  ): Promise<string> => {
    const a = animRef.current;
    a.running = true;
    setPhase('SHUFFLE');
    setIsFinalSlowdown(false);
    setActiveSlotIndex(0);
    setWinnerSlots(prev => prev.map(slot => ({ ...slot, status: 'SHUFFLING', winner: null })));
    shuffleAudio.playActivation();
    const start = performance.now();
    const cycle = Math.max(60, Math.ceil(60 / Math.max(1, pool.length)) * pool.length);
    const items = pool.length ? Array.from({ length: cycle * 2 + 100 }, (_, i) => pool[i % pool.length]) : [];
    const preview: SlotReelPlan | null = pool.length ? {
      items, startIndex: cycle, targetIndex: cycle * 2, totalCandidates: pool.length, winner: pool[0],
    } : null;
    let next = 0;
    let earliest = start + FIFTH_REEL_MS;
    let finishing: { at: number; pos: number; target: number; plan: SlotReelPlan } | null = null;
    let requestsDone = false;
    let error = '';
    let renderFailed = false;
    let lastTick = -1;
    let resolveFrames: () => void = () => {};
    const frames = new Promise<void>(resolve => { resolveFrames = resolve; });
    const frame = (now: number) => {
      if (runTokenRef.current !== token) { resolveFrames(); return; }
      try {
        const elapsed = Math.max(0, now - start);
        const speed = 24;
        const travel = elapsed < 180 ? speed * elapsed * elapsed / 360000 : speed * (elapsed - 90) / 1000;
        const position = (idx: number) => cycle + ((travel + idx * 7) % cycle);
        const winner = saved.get(next);
        const decelMs = next === 0 ? FIFTH_DECEL_MS : FIFTH_FOLLOWUP_DECEL_MS;
        if (!finishing && winner && now >= earliest - decelMs && preview) {
          const pos = position(next);
          const target = Math.ceil(pos + speed * decelMs / 2000);
          const participant: Participant = { id: winner.participantId, number: winner.participantNumber || 0,
            department: winner.department, name: winner.name, timestamp: winner.drawnAt };
          const strip = [...items]; strip[target] = participant;
          finishing = { at: now, pos, target, plan: { items: strip, startIndex: Math.floor(pos),
            targetIndex: target, totalCandidates: pool.length, winner: participant } };
        }
        for (let idx = next; idx < count; idx++) {
          if (idx === next && finishing) {
            const t = Math.max(0, Math.min(1, (now - finishing.at) / decelMs));
            const pos = finishing.pos + (finishing.target - finishing.pos) * (1 - (1 - t) ** 2);
            reelRefs.current[idx]?.renderFrame(finishing.plan, { phase: 'DECELERATION', progress: t,
              position: pos, centerIndex: Math.round(pos), velocityItemsPerSec: 24 * (1 - t),
              motionBlurPx: 2 * (1 - t), isFinalSlowdown: true });
          } else if (preview) {
            const pos = position(idx);
            reelRefs.current[idx]?.renderFrame(preview, { phase: 'SHUFFLE', progress: 0.3,
              position: pos, centerIndex: Math.round(pos), velocityItemsPerSec: speed * Math.min(1, elapsed / 180),
              motionBlurPx: 3, isFinalSlowdown: false });
          }
        }
        const tick = Math.floor(travel);
        if (tick !== lastTick) { lastTick = tick; shuffleAudio.playShuffleTick(0.75); }
        if (winner && ((finishing && now >= finishing.at + decelMs) || (!preview && now >= earliest))) {
          const idx = next++;
          setWinnerSlots(prev => prev.map(slot => slot.slotIndex === idx
            ? { slotIndex: idx, status: 'CONFIRMED', winner } : slot));
          shuffleAudio.playFinalLock();
          earliest = now + FIFTH_REVEAL_GAP_MS;
          finishing = null;
          setActiveSlotIndex(next < count ? next : null);
        }
        if (requestsDone && next >= saved.size) { a.rafId = 0; resolveFrames(); return; }
        a.rafId = requestAnimationFrame(frame);
      } catch {
        renderFailed = true; a.rafId = 0; resolveFrames();
      }
    };
    a.rafId = requestAnimationFrame(frame);
    // Requests remain sequential: each confirmed ID is excluded from the next request.
    try {
      for (let idx = 0; idx < count; idx++) {
        if (runTokenRef.current !== token || renderFailed) break;
        const result = await request(idx);
        if (runTokenRef.current !== token) break;
        if (!result.ok || !result.winnerRecord) {
          error = result.message || '당첨자를 선정하지 못했습니다.'; break;
        }
        saved.set(idx, result.winnerRecord);
      }
    } catch { error = '추첨 요청 중 연결 오류가 발생했습니다.'; }
    finally { requestsDone = true; }
    if (runTokenRef.current !== token) return error;
    await frames;
    a.running = false;
    return error || (renderFailed ? '화면 연출 오류가 발생했습니다. 저장된 당첨 결과를 표시합니다.' : '');
  }, []);

  const handleStartDraw = useCallback(async () => {
    shuffleAudio.unlock();
    setPanelOpen(false);
    if (startingDraw || animRef.current.running || activeSlotIndex !== null ||
        redrawingSlotIndex !== null || phase !== 'READY' || !metrics.canStartDraw) {
      if (metrics.disabledReason && !startingDraw && !animRef.current.running && phase === 'READY') {
        setDrawError(metrics.disabledReason);
      }
      return;
    }
    setDrawError('');
    stopConfetti();
    const targetPrize = metrics.selectedPrize!;
    const fifth = isFifthPrize(targetPrize.rank);
    const initialPoolSnapshot = [...metrics.eligibleParticipants];
    const token = ++runTokenRef.current;
    const totalSlots = batchCount;
    const drawnWinnerIds = new Set<string>();
    const saved = new Map<number, WinnerRecord>();
    let batchError = '';
    setWinnerSlots(createEmptyWinnerSlots(totalSlots));
    setStartingDraw(true);
    try {
      if (fifth && totalSlots > 1) {
        batchError = await runFifthGroup(totalSlots, initialPoolSnapshot, token, async (idx) => {
          const requestId = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
            : `req-${Date.now()}-${idx}-${Math.random().toString(16).slice(2)}`;
          const excluded = Array.from(saved.values(), winner => winner.participantId);
          return onExecuteDrawRef.current(targetPrize.id, requestId, targetPrize, excluded);
        }, saved);
      } else for (let slotIdx = 0; slotIdx < totalSlots; slotIdx++) {
        if (runTokenRef.current !== token) return;
        const requestId = totalSlots === 1 && pendingRequestRef.current &&
          pendingRequestRef.current.prizeId === targetPrize.id && pendingRequestRef.current.mode === mode
          ? pendingRequestRef.current.requestId
          : typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID()
            : `req-${Date.now()}-${slotIdx}-${Math.random().toString(16).slice(2)}`;
        if (totalSlots === 1) pendingRequestRef.current = { requestId, prizeId: targetPrize.id, mode };
        const pool = initialPoolSnapshot.filter(p => !drawnWinnerIds.has(p.id));
        setActiveSlotIndex(slotIdx);
        setWinnerSlots(prev => prev.map(slot => slot.slotIndex === slotIdx
          ? { slotIndex: slotIdx, status: 'SHUFFLING', winner: null } : slot));
        const remember = (winner: WinnerRecord) => {
          saved.set(slotIdx, winner);
          drawnWinnerIds.add(winner.participantId);
          if (totalSlots === 1) pendingRequestRef.current = null;
        };
        const request = () => onExecuteDrawRef.current(targetPrize.id, requestId, targetPrize, [...drawnWinnerIds]);
        let result: DrawExecutionResult;
        if (mode === 'live') {
          result = await runLiveSlot(slotIdx, pool, token, request, remember, fifth);
        } else {
          result = await request();
          if (runTokenRef.current !== token) return;
          if (result.ok && result.winnerRecord) {
            const reelPool = resolveCandidatePool(result.candidates, pool, drawnWinnerIds);
            remember(result.winnerRecord);
            const finished = await runSlotReelAnimation(slotIdx, reelPool, result.winnerRecord, token);
            if (!finished || runTokenRef.current !== token) return;
          }
        }
        if (runTokenRef.current !== token) return;
        if (!result.ok || !result.winnerRecord) {
          batchError = result.message || '당첨자를 선정하지 못했습니다.';
          break;
        }
        const winner = result.winnerRecord;
        setWinnerSlots(prev => prev.map(slot => slot.slotIndex === slotIdx
          ? { slotIndex: slotIdx, status: 'CONFIRMED', winner } : slot));
        if (slotIdx + 1 < totalSlots) await new Promise<void>(resolve => window.setTimeout(resolve, fifth ? FIFTH_STAGGER_MS : FAST_STAGGER_MS));
      }
    } catch {
      batchError = '추첨 실행 중 오류가 발생했습니다. 관리자 이력을 확인해 주세요.';
    } finally {
      if (runTokenRef.current === token) {
        if (animRef.current.rafId) cancelAnimationFrame(animRef.current.rafId);
        animRef.current.rafId = 0;
        animRef.current.running = false;
        setIsFinalSlowdown(false);
        setActiveSlotIndex(null);
        setWinnerSlots(prev => prev.map(slot => {
          const winner = saved.get(slot.slotIndex);
          return winner ? { slotIndex: slot.slotIndex, status: 'CONFIRMED', winner }
            : { slotIndex: slot.slotIndex, status: 'EMPTY', winner: null };
        }));
        setPhase(saved.size ? 'WINNER' : 'READY');
        if (saved.size) {
          shuffleAudio.playWinnerFanfare();
          triggerWinnerConfetti();
          const winner = saved.get(0);
          if (totalSlots === 1 && winner) onWinnerConfirmedRef.current?.(winner);
        }
        if (batchError) setDrawError(batchError + (mode === 'live' ? ' 다시 추첨하기 전에 관리자 당첨 이력을 확인해 주세요.' : ''));
        // Refresh even after a failed live response, since a write may have succeeded upstream.
        if (mode === 'live' || saved.size) {
          try { await onDrawCompletedRef.current(); } catch { /* existing error UI handles refresh failures */ }
        }
        if (runTokenRef.current === token) setStartingDraw(false);
      }
    }
  }, [startingDraw, activeSlotIndex, redrawingSlotIndex, phase, metrics, stopConfetti,
    batchCount, mode, resolveCandidatePool, runSlotReelAnimation, runLiveSlot, runFifthGroup, triggerWinnerConfetti]);

  // Execute per-slot invalidation + single-slot redraw after modal confirmation
  const handleConfirmSlotRedraw = useCallback(async () => {
    const slotIdx = redrawConfirmSlotIndex;
    if (
      slotIdx === null ||
      redrawingSlotIndex !== null ||
      activeSlotIndex !== null ||
      startingDraw
    ) {
      return;
    }
    const targetSlot = winnerSlots[slotIdx];
    const existingWinner = targetSlot?.winner;
    if (!existingWinner) {
      setRedrawConfirmSlotIndex(null);
      return;
    }

    shuffleAudio.unlock();
    setRedrawConfirmSlotIndex(null);
    setPanelOpen(false);
    setDrawError('');
    stopConfetti();

    const token = ++runTokenRef.current;
    setRedrawingSlotIndex(slotIdx);

    try {
      // 1. Invalidate existing winner and mark absentee excluded
      const invRes = await onInvalidateWinnerRef.current(
        existingWinner.roundId,
        '현장 불참으로 당첨 취소 및 재추첨',
        {
          participantId: existingWinner.participantId,
          markAbsent: true,
          skipRefresh: true,
        }
      );
      if (runTokenRef.current !== token) return;

      if (!invRes.ok) {
        setDrawError(
          invRes.message || '기존 당첨 취소 처리에 실패하여 재추첨을 진행하지 않았습니다.'
        );
        setRedrawingSlotIndex(null);
        return;
      }

      const targetPrize =
        prizes.find((p) => p.id === existingWinner.prizeId) || metrics.selectedPrize || null;
      const prizeId = targetPrize?.id || existingWinner.prizeId;
      const requestId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `redraw-${Date.now()}-${slotIdx}-${Math.random().toString(16).slice(2)}`;

      // 2. Draw replacement winner for this slot before clearing the existing display
      const extraExcluded = existingWinner.participantId ? [existingWinner.participantId] : undefined;
      const drawRes = await onExecuteDrawRef.current(prizeId, requestId, targetPrize, extraExcluded);
      if (runTokenRef.current !== token) return;

      if (!drawRes.ok || !drawRes.winnerRecord) {
        setDrawError(
          drawRes.message || '새 당첨자를 선정하지 못해 기존 당첨 결과를 유지했습니다.'
        );
        setRedrawingSlotIndex(null);
        return;
      }

      const newWinner = drawRes.winnerRecord;
      const otherSlotWinnerIds = new Set(
        winnerSlots
          .filter((s) => s.slotIndex !== slotIdx && s.winner)
          .map((s) => s.winner!.participantId)
      );
      if (existingWinner.participantId) {
        otherSlotWinnerIds.add(existingWinner.participantId);
      }
      const liveFallback = participantsRef.current.filter(
        (p) =>
          !p.excluded &&
          p.id !== existingWinner.participantId &&
          (allowDupRef.current || !otherSlotWinnerIds.has(p.id))
      );
      const pool = resolveCandidatePool(drawRes.candidates, liveFallback, otherSlotWinnerIds);

      // 3. Shuffle ONLY inside this slot while all other rows remain completely untouched
      setActiveSlotIndex(slotIdx);
      setWinnerSlots((prev) =>
        prev.map((s) =>
          s.slotIndex === slotIdx ? { slotIndex: slotIdx, status: 'SHUFFLING', winner: null } : s
        )
      );

      const finished = await runSlotReelAnimation(slotIdx, pool, newWinner, token);
      if (!finished || runTokenRef.current !== token) return;

      setWinnerSlots((prev) =>
        prev.map((s) =>
          s.slotIndex === slotIdx
            ? { slotIndex: slotIdx, status: 'CONFIRMED', winner: newWinner }
            : s
        )
      );
      setActiveSlotIndex(null);
      setRedrawingSlotIndex(null);
      setPhase('WINNER');
      shuffleAudio.playWinnerFanfare();
      triggerWinnerConfetti();

      if (batchCount === 1) {
        onWinnerConfirmedRef.current?.(newWinner);
      }
      void onDrawCompletedRef.current();
    } catch {
      if (runTokenRef.current === token) {
        setActiveSlotIndex(null);
        setRedrawingSlotIndex(null);
        setDrawError('재추첨 처리 중 오류가 발생해 기존 당첨 결과를 유지했습니다.');
        setPhase(hasConfirmedWinnerSlots(winnerSlots) ? 'WINNER' : 'READY');
      }
    }
  }, [
    redrawConfirmSlotIndex,
    redrawingSlotIndex,
    activeSlotIndex,
    startingDraw,
    winnerSlots,
    prizes,
    metrics.selectedPrize,
    stopConfetti,
    resolveCandidatePool,
    runSlotReelAnimation,
    triggerWinnerConfetti,
    batchCount,
  ]);

  // Escape key closes redraw confirm modal
  useEffect(() => {
    if (redrawConfirmSlotIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setRedrawConfirmSlotIndex(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [redrawConfirmSlotIndex]);

  const lastPresenterActionRef = useRef(-Infinity);
  // Capture presenter input before child controls consume arrow keys.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const remoteNext = ['PageDown', 'ArrowRight'].includes(e.key) ||
        ['PageDown', 'ArrowRight'].includes(e.code) || e.keyCode === 34 || e.keyCode === 39;
      if (!remoteNext && e.key !== ' ' && e.key !== 'Enter') return;
      if (e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      if (panelOpen || redrawConfirmSlotIndex !== null) return;
      const dialogOpen = Array.from(document.querySelectorAll('[role="dialog"], dialog[open]')).some(el =>
        el instanceof HTMLElement && el.getClientRects().length > 0 &&
        !el.closest('[aria-hidden="true"], [hidden], [inert]') &&
        getComputedStyle(el).visibility !== 'hidden');
      if (dialogOpen) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target?.isContentEditable || target?.closest('input, select, textarea, [role="textbox"]')) return;
      if (!remoteNext && (e.defaultPrevented || target?.closest('button, a'))) return;
      if (remoteNext) { e.preventDefault(); e.stopPropagation(); }
      if (startingDraw || activeSlotIndex !== null || redrawingSlotIndex !== null || animRef.current.running) return;
      const now = performance.now();
      if (now - lastPresenterActionRef.current < 500) return;
      if (phase === 'WINNER' && remoteNext) {
        lastPresenterActionRef.current = now;
        resetToReady(true);
      } else if (phase === 'READY' && metrics.canStartDraw) {
        lastPresenterActionRef.current = now;
        e.preventDefault();
        void handleStartDraw();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [handleStartDraw, resetToReady, metrics.canStartDraw, panelOpen, redrawConfirmSlotIndex, phase, startingDraw, activeSlotIndex, redrawingSlotIndex]);

  const handleToggleRegClosed = async () => {
    if (togglingRegClosed) return;
    setTogglingRegClosed(true);
    try {
      await onToggleRegistrationClosed();
    } finally {
      setTogglingRegClosed(false);
    }
  };

  const isArenaActive =
    startingDraw ||
    (phase !== 'READY' && phase !== 'WINNER') ||
    activeSlotIndex !== null ||
    redrawingSlotIndex !== null;

  // Poll only the read-only status endpoint. Never invoke the parent's full
  // refresh from this timer: it sets loadingData and disables the draw lever.
  const refreshAllowed = mode === 'live' && authenticated && phase === 'READY' &&
    !startingDraw && !isArenaActive && !panelOpen && redrawConfirmSlotIndex === null &&
    !winnerSlots.some(slot => slot.status !== 'EMPTY') && !settings.registrationClosed;
  const [counterSnapshot, setCounterSnapshot] = useState<{
    total: number; eligible: number;
  } | null>(null);
  const [counterRefreshError, setCounterRefreshError] = useState(false);
  const counterRequestInFlight = useRef(false);
  const counterFailureCount = useRef(0);
  useEffect(() => {
    setCounterSnapshot(null);
    setCounterRefreshError(false);
    counterFailureCount.current = 0;
  }, [mode, authenticated, metrics.totalParticipants, metrics.eligibleCount, phase, startingDraw]);

  useEffect(() => {
    if (!refreshAllowed) return;
    let disposed = false;
    let timer: number;
    const tick = async () => {
      if (!disposed && !document.hidden && !counterRequestInFlight.current) {
        counterRequestInFlight.current = true;
        try {
          const response = await adminFetch('/api/admin/draw/status?mode=live', { cache: 'no-store' });
          if (response.status === 401 || response.status === 403) {
            if (!disposed) setCounterRefreshError(true);
            throw new Error('관리자 인증 확인 필요');
          }
          if (!response.ok) throw new Error('참가 현황 조회 실패');
          const data = await response.json();
          if (!data?.success) throw new Error('참가 현황 조회 실패');
          const validCount = (value: unknown): value is number =>
            typeof value === 'number' && Number.isFinite(value) && value >= 0;
          let total = data.totalParticipants ?? data.validCount;
          let eligible = data.availableCount ?? data.eligibleCount;

          // Older drawStatus responses omit eligibleCount. Reuse the same
          // participant/history eligibility rules as the main draw screen.
          if (!validCount(total) || !validCount(eligible)) {
            const [pRes, hRes] = await Promise.all([
              adminFetch('/api/admin/participants?mode=live', { cache: 'no-store' }),
              adminFetch('/api/admin/draw/history?mode=live', { cache: 'no-store' }),
            ]);
            if ([pRes, hRes].some(res => res.status === 401 || res.status === 403)) {
              if (!disposed) setCounterRefreshError(true);
              throw new Error('관리자 인증 확인 필요');
            }
            if (!pRes.ok || !hRes.ok) throw new Error('참가 명단 또는 당첨 이력 조회 실패');
            const [pData, hData] = await Promise.all([pRes.json(), hRes.json()]);
            if (!pData?.success || !Array.isArray(pData.participants) ||
                !hData?.success || hData.sheetsConnected !== true || !Array.isArray(hData.winners)) {
              throw new Error('참가 명단 또는 당첨 이력 응답 오류');
            }
            const freshParticipants = normalizeParticipants(pData.participants);
            total = validCount(pData.validCount) ? pData.validCount : freshParticipants.length;
            eligible = getEligibleCandidates(
              freshParticipants, hData.winners as WinnerRecord[],
              new Set<string>(), allowDupRef.current,
            ).length;
          }
          if (!validCount(total) || !validCount(eligible) || eligible > total) {
            throw new Error('참가 현황 데이터 오류');
          }
          if (!disposed) {
            counterFailureCount.current = 0;
            setCounterSnapshot({ total: Math.floor(total), eligible: Math.floor(eligible) });
            setCounterRefreshError(false);
          }
        } catch (error) {
          if (!disposed) {
            counterFailureCount.current += 1;
            if (counterFailureCount.current >= 3) setCounterRefreshError(true);
            console.warn('[참가 현황 자동 갱신]', error instanceof Error ? error.message : '조회 실패');
          }
        } finally {
          counterRequestInFlight.current = false;
        }
      }
      if (!disposed) timer = window.setTimeout(tick, 5000);
    };
    timer = window.setTimeout(tick, 5000);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [refreshAllowed]);

  const counterConnected = serverHealthy && !dataConnectionError && !counterRefreshError;
  const registeredCount = refreshAllowed && counterSnapshot ? counterSnapshot.total : metrics.totalParticipants;
  const eligibleCount = refreshAllowed && counterSnapshot ? counterSnapshot.eligible : metrics.eligibleCount;
  const counterNeedsSync = refreshAllowed && counterSnapshot !== null &&
    (registeredCount !== metrics.totalParticipants || eligibleCount !== metrics.eligibleCount);
  const counterStatus = mode === 'simulation' ? '시뮬레이션' :
    !counterConnected ? '연결 확인 필요' : loadingData ? '갱신 중' :
    settings.registrationClosed ? '등록 마감' : !refreshAllowed ? '갱신 대기' : 'LIVE · 자동 갱신';

  const firstConfirmedWinner = winnerSlots.find((s) => s.status === 'CONFIRMED' && s.winner)?.winner;
  const allConfirmed = areAllWinnerSlotsConfirmed(winnerSlots);

  const displayRank =
    firstConfirmedWinner?.prizeRank || metrics.selectedPrize?.rank || '미설정';
  const displayReward =
    firstConfirmedWinner?.prizeName || metrics.selectedPrize?.name || '경품을 선택해 주세요';

  // Responsive card height scales smoothly when 2-5 vertical slots are displayed on desktop/1080p
  const cardMinHeightClass =
    batchCount === 1
      ? 'md:min-h-[clamp(290px,46vh,460px)]'
      : batchCount === 2
        ? 'md:min-h-[clamp(340px,50vh,510px)]'
        : batchCount === 3
          ? 'md:min-h-[clamp(380px,54vh,550px)]'
          : batchCount === 4
            ? 'md:min-h-[clamp(420px,58vh,590px)]'
            : 'md:min-h-[clamp(460px,62vh,630px)]';

  const pendingRedrawSlot =
    redrawConfirmSlotIndex !== null ? winnerSlots[redrawConfirmSlotIndex] : null;

  return (
    <div
      ref={containerRef}
      data-draw-phase={phase}
      data-alive-count={metrics.eligibleCount}
      data-operation-mode={mode}
      data-slot-count={batchCount}
      data-active-slot-index={activeSlotIndex ?? ''}
      onPointerDown={() => shuffleAudio.unlock()}
      className="relative z-10 flex min-h-screen w-full flex-col overflow-hidden bg-gradient-to-br from-[#0F2E6A]/90 via-[#174CA6]/82 to-[#0D2B63]/92 text-white"
    >
      {authenticated && !isFullscreen && !panelOpen && (
        <button type="button" disabled={isArenaActive || hasConfirmedWinnerSlots(winnerSlots)}
          onClick={() => onLotto(selectedPrizeId)}
          className="fixed right-28 top-3.5 z-40 min-h-[38px] rounded-xl border border-[#B7E5FF]/35 bg-[#164A9E]/85 px-3 text-xs font-medium text-[#E0F2FF] disabled:opacity-25 sm:top-5">
          회전식 추첨
        </button>
      )}
      {authenticated && !isFullscreen && (
        <button
          type="button"
          data-testid="open-presenter-panel"
          aria-label="관리자 설정 열기"
          aria-expanded={panelOpen}
          disabled={isArenaActive}
          onClick={() => {
            if (isArenaActive) return;
            setPanelOpen((prev) => !prev);
          }}
          className="fixed right-3.5 top-3.5 z-40 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#B7E5FF]/35 bg-[#164A9E]/85 px-3 py-1.5 text-xs font-medium text-[#E0F2FF] opacity-80 transition-all hover:border-[#56B8FF] hover:bg-[#1E5EC5] hover:text-white hover:opacity-100 disabled:pointer-events-none disabled:opacity-25 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[#39A5FF] sm:right-5 sm:top-5"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>설정</span>
        </button>
      )}

      {/* Audience-Only 16:9 Stage Viewport */}
      <main
        ref={stageAreaRef}
        className="relative mx-auto flex min-h-screen w-full max-w-[1760px] flex-1 flex-col justify-between px-4 py-3 sm:px-8 lg:px-14 lg:py-4 2xl:py-6"
      >
        {/* Bright Royal & Cobalt Light Bloom */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 transition-opacity duration-700"
          style={{
            background:
              phase === 'WINNER'
                ? 'radial-gradient(circle at 66% 48%, rgba(86, 184, 255, 0.46), rgba(36, 107, 253, 0.28) 46%, transparent 74%)'
                : isArenaActive
                  ? 'radial-gradient(circle at 64% 48%, rgba(86, 184, 255, 0.4), rgba(36, 107, 253, 0.22) 45%, transparent 72%)'
                  : 'radial-gradient(circle at 50% 42%, rgba(57, 165, 255, 0.36), rgba(24, 78, 168, 0.2) 50%, transparent 76%)',
          }}
        />
        <div
          aria-hidden="true"
          className="animate-light-drift pointer-events-none fixed inset-0 z-0"
          style={{
            background:
              'radial-gradient(ellipse 56% 40% at 52% 48%, rgba(183, 229, 255, 0.18), transparent 72%)',
          }}
        />

        {/* Silver & Blue Confetti Burst Layer */}
        <canvas
          ref={confettiCanvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-20 h-full w-full"
        />

        {/* TOP: Event Name + Main Title */}
        <header className="relative z-10 flex min-h-[10vh] flex-col items-center justify-center pt-12 text-center sm:pt-0">
          {/* Audience-facing registration counters; no personal data is shown. */}
          <style>{`
            @keyframes festa-count-change {
              from { opacity: .55; transform: translateY(3px); color: #86efff; }
              to { opacity: 1; transform: translateY(0); }
            }
            .festa-count-change { animation: festa-count-change .45s ease-out both; }
            @media (prefers-reduced-motion: reduce) {
              .festa-count-change { animation: none; }
            }
          `}</style>
          <div data-testid="audience-participant-status"
            className="order-last mt-3 w-full max-w-[240px] rounded-2xl border border-[#8FD4FF]/40 bg-[#09285A]/80 px-4 py-3 text-left shadow-[0_8px_28px_rgba(6,24,64,0.35)] 2xl:absolute 2xl:left-0 2xl:top-0 2xl:mt-0">
            <div className="flex items-center gap-2 text-[11px] font-bold tracking-wide text-[#C4EAFF]">
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${mode === 'simulation' ? 'bg-sky-300' : !counterConnected ? 'bg-amber-300' : refreshAllowed && !settings.registrationClosed ? 'bg-emerald-300 motion-safe:animate-pulse' : 'bg-slate-300'}`} />
              <span>참가 현황</span>
              <span className="ml-auto text-[10px] font-medium tracking-normal">{counterStatus}</span>
            </div>
            <div className="mt-2 grid grid-cols-2 divide-x divide-[#B7E5FF]/20">
              <div className="pr-3">
                <div className="text-xs font-medium text-[#B7E5FF]">전체 등록</div>
                <div className="mt-1 flex items-baseline gap-1 whitespace-nowrap">
                  <span key={`registered-${registeredCount}`} data-testid="audience-total-participants" className="festa-count-change font-mono-num text-3xl font-extrabold tabular-nums leading-none text-white">{registeredCount.toLocaleString('ko-KR')}</span>
                  <span className="text-xs text-[#C4EAFF]">명</span>
                </div>
              </div>
              <div className="pl-3">
                <div className="text-xs font-medium text-[#B7E5FF]">추첨 가능</div>
                <div className="mt-1 flex items-baseline gap-1 whitespace-nowrap">
                  <span key={`eligible-${eligibleCount}`} data-testid="audience-eligible-participants" className="festa-count-change font-mono-num text-3xl font-extrabold tabular-nums leading-none text-[#86EFFF]">{eligibleCount.toLocaleString('ko-KR')}</span>
                  <span className="text-xs text-[#C4EAFF]">명</span>
                </div>
              </div>
            </div>
          </div>
          <div className="font-display text-xs font-semibold tracking-[0.24em] text-[#C4EAFF] sm:text-base sm:tracking-[0.28em] lg:text-lg">
            2026 INFORMATION SECURITY FESTA
          </div>
          <h1
            className="font-display mt-1 font-extrabold tracking-tight text-white text-balance drop-shadow-[0_4px_24px_rgba(57,165,255,0.52)]"
            style={{ fontSize: 'clamp(2rem, 4vw, 4.4rem)', lineHeight: 1.06 }}
          >
            DIGITAL NAME SHUFFLE
          </h1>
          <p className="mt-1 text-sm font-medium text-[#E6F4FF] sm:text-lg lg:text-xl">
            &ldquo;행운의 주인공은 누구일까요?&rdquo;
          </p>
        </header>

        {/* CENTER: Horizontal 3-Card Stage (25% / 35% / 40% Widths, Equal Height) */}
        <section className="relative z-10 my-2.5 flex flex-1 items-center justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-1/2 h-[74%] -translate-y-1/2 rounded-full opacity-80"
            style={{
              background:
                'radial-gradient(ellipse at 60% 50%, rgba(86, 184, 255, 0.28), rgba(36, 107, 253, 0.14) 55%, transparent 78%)',
            }}
          />

          <div
            data-testid="three-card-stage"
            className="relative z-10 grid w-full grid-cols-1 items-stretch gap-4 md:grid-cols-[25fr_35fr_40fr] xl:gap-7"
          >
            {/* Card 1: PRIZE RANK (25%) */}
            <div
              data-testid="card-prize-rank"
              className={`flex min-h-[180px] flex-col justify-between rounded-3xl border border-[#8FD4FF]/40 bg-gradient-to-b from-[#1D5BBF]/94 via-[#154596]/95 to-[#103472]/96 p-5 shadow-[0_24px_56px_-18px_rgba(6,24,64,0.65),0_0_24px_rgba(57,165,255,0.2),inset_0_1px_0_rgba(255,255,255,0.28)] xl:p-7 ${cardMinHeightClass}`}
            >
              <div className="border-b border-[#B7E5FF]/25 pb-2.5 text-center">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#C4EAFF] sm:text-sm">
                  PRIZE RANK
                </span>
              </div>

              <div className="flex flex-1 items-center justify-center py-3 text-center">
                <div
                  data-testid="card-prize-rank-value"
                  className="font-display font-extrabold tracking-tight text-white drop-shadow-[0_4px_20px_rgba(86,184,255,0.45)]"
                  style={{ fontSize: 'clamp(3rem, 5vw, 6rem)', lineHeight: 1.05 }}
                >
                  {displayRank}
                </div>
              </div>

              <div className="h-2" aria-hidden="true" />
            </div>

            {/* Card 2: REWARD (35%) */}
            <div
              data-testid="card-reward"
              className={`flex min-h-[180px] flex-col justify-between rounded-3xl border border-[#8FD4FF]/40 bg-gradient-to-b from-[#1D5BBF]/94 via-[#154596]/95 to-[#103472]/96 p-5 shadow-[0_24px_56px_-18px_rgba(6,24,64,0.65),0_0_24px_rgba(57,165,255,0.2),inset_0_1px_0_rgba(255,255,255,0.28)] xl:p-7 ${cardMinHeightClass}`}
            >
              <div className="border-b border-[#B7E5FF]/25 pb-2.5 text-center">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#C4EAFF] sm:text-sm">
                  REWARD
                </span>
              </div>

              <div className="flex flex-1 items-center justify-center px-2 py-3 text-center">
                <div
                  data-testid="card-reward-value"
                  className="text-balance break-words font-extrabold leading-snug text-white drop-shadow-[0_2px_16px_rgba(86,184,255,0.34)]"
                  style={{ fontSize: 'clamp(1.65rem, 2.65vw, 2.9rem)' }}
                >
                  {displayReward}
                </div>
              </div>

              <div className="h-2" aria-hidden="true" />
            </div>

            {/* Card 3: WINNER (40% — Internal vertical split 1-5 slots) */}
            <div
              data-testid="card-winner"
              className={`relative flex min-h-[260px] flex-col overflow-hidden rounded-3xl border-2 transition-all duration-500 ${cardMinHeightClass} ${
                allConfirmed
                  ? 'border-[#FFFFFF]/90 bg-gradient-to-b from-[#2367D1]/98 via-[#194CA6]/98 to-[#113677]/98 shadow-[0_0_56px_rgba(86,184,255,0.75),inset_0_1px_0_rgba(255,255,255,0.65)]'
                  : isFinalSlowdown
                    ? 'border-[#E0F2FF] bg-gradient-to-b from-[#2060C7]/96 via-[#17489C]/98 to-[#103371]/98 shadow-[0_0_50px_rgba(57,165,255,0.72),inset_0_1px_0_rgba(183,229,255,0.48)]'
                    : isArenaActive
                      ? 'border-[#56B8FF] bg-gradient-to-b from-[#1E59BA]/96 via-[#164493]/98 to-[#0F316B]/98 shadow-[0_0_42px_rgba(36,107,253,0.62),inset_0_1px_0_rgba(183,229,255,0.36)]'
                      : 'border-[#56B8FF]/80 bg-gradient-to-b from-[#1D57B5]/95 via-[#15428E]/96 to-[#0F3068]/98 shadow-[0_0_34px_rgba(36,107,253,0.45),inset_0_1px_0_rgba(183,229,255,0.32)]'
              }`}
            >
              {/* Single WINNER Title Header */}
              <div className="relative z-10 shrink-0 border-b border-[#B7E5FF]/28 px-5 pb-2.5 pt-4 text-center xl:px-7 xl:pt-6">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#E6F4FF] sm:text-sm">
                  WINNER
                </span>
              </div>

              {/* Vertically Split Winner Slots Container (1..5 rows) */}
              <div
                data-testid="winner-slots-container"
                className="relative z-10 flex flex-1 flex-col"
              >
                {winnerSlots.map((slot, idx) => {
                  const slotNumberLabel = formatSlotNumber(slot.slotIndex);
                  const isShufflingSlot = slot.status === 'SHUFFLING';
                  const isConfirmedSlot = slot.status === 'CONFIRMED' && Boolean(slot.winner);
                  const isRedrawingThisSlot = redrawingSlotIndex === slot.slotIndex;
                  const canShowRowRedrawButton = authenticated && isConfirmedSlot && Boolean(slot.winner);
                  const isRowRedrawDisabled =
                    isArenaActive ||
                    startingDraw ||
                    redrawingSlotIndex !== null ||
                    activeSlotIndex !== null;

                  if (batchCount === 1) {
                    return (
                      <div
                        key={slot.slotIndex}
                        data-testid={`winner-slot-${slot.slotIndex}`}
                        data-slot-status={slot.status}
                        data-slot-redrawing={isRedrawingThisSlot ? 'true' : 'false'}
                        className={`relative flex flex-1 flex-col items-center justify-center overflow-hidden px-5 py-4 text-center transition-all duration-300 xl:px-7 ${
                          isRedrawingThisSlot || isShufflingSlot
                            ? 'ring-2 ring-inset ring-[#7CCBFF]/85 shadow-[inset_0_0_26px_rgba(86,184,255,0.4)]'
                            : ''
                        }`}
                      >
                        {canShowRowRedrawButton && (
                          <button
                            type="button"
                            data-testid={`slot-redraw-button-${slot.slotIndex}`}
                            title="이 당첨자 재추첨"
                            aria-label={`WINNER ${slotNumberLabel} 이 당첨자 재추첨`}
                            disabled={isRowRedrawDisabled}
                            onClick={() => setRedrawConfirmSlotIndex(slot.slotIndex)}
                            className="group absolute right-4 top-4 z-30 flex h-8 w-8 items-center justify-center rounded-full border border-[#56B8FF]/65 bg-[#0D3370]/85 text-[#C4EAFF] shadow-[0_0_14px_rgba(57,165,255,0.4)] transition-all duration-200 hover:border-[#A8DEFF] hover:bg-[#246BFD] hover:text-white hover:shadow-[0_0_20px_rgba(86,184,255,0.85)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-white sm:right-5 sm:top-5 sm:h-9 sm:w-9"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 transition-transform duration-300 sm:h-4 sm:w-4 ${
                                isRedrawingThisSlot ? 'animate-spin' : 'group-hover:rotate-90'
                              }`}
                            />
                          </button>
                        )}

                        {/* Mounted Slot Reel */}
                        <div
                          className={`w-full transition-opacity duration-300 ${
                            isShufflingSlot
                              ? 'opacity-100'
                              : 'pointer-events-none absolute inset-x-5 opacity-0 xl:inset-x-7'
                          }`}
                        >
                          <SlotMachineReel
                            ref={(el) => {
                              reelRefs.current[slot.slotIndex] = el;
                            }}
                            phase={phase}
                            isFinalSlowdown={isFinalSlowdown}
                            slotCount={1}
                          />
                        </div>

                        {slot.status === 'EMPTY' && (
                          <div className="flex w-full flex-col items-center justify-center space-y-2">
                            <span className="font-mono-num text-xs font-bold tracking-[0.22em] text-[#9AD4FF]/85">
                              {slotNumberLabel}
                            </span>
                            <div
                              data-testid="card-winner-name"
                              className="font-display font-extrabold tracking-tight text-[#E6F4FF] drop-shadow-[0_0_24px_rgba(86,184,255,0.5)]"
                              style={{ fontSize: 'clamp(3.25rem, 5.5vw, 6.5rem)', lineHeight: 1.06 }}
                            >
                              ???
                            </div>
                          </div>
                        )}

                        {isConfirmedSlot && slot.winner && (
                          <div
                            data-testid="winner-reveal-stage"
                            className="flex w-full flex-col items-center justify-center space-y-3 px-6"
                          >
                            <div
                              data-testid="winner-department"
                              className={`max-w-full text-balance break-words font-bold text-[#E6F4FF] ${getSingleWinnerDeptSizeClass(
                                slot.winner.department
                              )}`}
                            >
                              {slot.winner.department}
                            </div>
                            <div
                              data-testid="winner-name"
                              className="max-w-full break-words font-extrabold tracking-tight text-white drop-shadow-[0_4px_24px_rgba(86,184,255,0.62)]"
                              style={{ fontSize: 'clamp(3.25rem, 5.5vw, 6.5rem)', lineHeight: 1.06 }}
                            >
                              {slot.winner.name}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  }

                  // 2..5 Split Rows inside the single WINNER card
                  const rowMinHeightClass =
                    batchCount <= 3 ? 'min-h-[104px] md:min-h-0' : 'min-h-[86px] md:min-h-0';

                  return (
                    <div
                      key={slot.slotIndex}
                      data-testid={`winner-slot-${slot.slotIndex}`}
                      data-slot-status={slot.status}
                      data-slot-redrawing={isRedrawingThisSlot ? 'true' : 'false'}
                      className={`relative flex flex-1 flex-col justify-center overflow-hidden transition-all duration-300 ${rowMinHeightClass} ${
                        isRedrawingThisSlot || isShufflingSlot
                          ? 'ring-2 ring-inset ring-[#7CCBFF]/90 shadow-[inset_0_0_24px_rgba(86,184,255,0.45)]'
                          : ''
                      }`}
                    >
                      {/* Thin Blue Neon Horizontal Divider Between Vertical Areas */}
                      {idx > 0 && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-4 top-0 z-30 h-[1px] bg-gradient-to-r from-transparent via-[#66C2FF]/90 to-transparent shadow-[0_0_10px_rgba(57,165,255,0.75)]"
                        />
                      )}

                      {/* Active Shuffling Glow */}
                      {(isShufflingSlot || isRedrawingThisSlot) && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 z-0"
                          style={{
                            background:
                              'radial-gradient(ellipse 85% 90% at 50% 50%, rgba(86, 184, 255, 0.32), rgba(36, 107, 253, 0.16) 60%, transparent 90%)',
                          }}
                        />
                      )}

                      {/* Confirmed Row Celebration Bloom */}
                      {isConfirmedSlot && !isRedrawingThisSlot && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 z-0"
                          style={{
                            background:
                              'radial-gradient(ellipse 75% 85% at 50% 50%, rgba(122, 204, 255, 0.22), transparent 76%)',
                          }}
                        />
                      )}

                      {/* Slot Order Index Numeral (01, 02, ...) */}
                      <div className="pointer-events-none absolute left-4 top-1/2 z-30 -translate-y-1/2 sm:left-5">
                        <span
                          className={`font-mono-num text-xs font-extrabold tracking-widest sm:text-sm ${
                            isShufflingSlot || isConfirmedSlot
                              ? 'text-[#9AD4FF]'
                              : 'text-[#9AD4FF]/65'
                          }`}
                        >
                          {slotNumberLabel}
                        </span>
                      </div>

                      {/* Inline Per-Row Blue Neon Circular Redraw Button (Confirmed rows only) */}
                      {canShowRowRedrawButton && (
                        <button
                          type="button"
                          data-testid={`slot-redraw-button-${slot.slotIndex}`}
                          title="이 당첨자 재추첨"
                          aria-label={`WINNER ${slotNumberLabel} 이 당첨자 재추첨`}
                          disabled={isRowRedrawDisabled}
                          onClick={() => setRedrawConfirmSlotIndex(slot.slotIndex)}
                          className="group absolute right-3.5 top-1/2 z-30 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-[#56B8FF]/65 bg-[#0D3370]/85 text-[#C4EAFF] shadow-[0_0_14px_rgba(57,165,255,0.4)] transition-all duration-200 hover:border-[#A8DEFF] hover:bg-[#246BFD] hover:text-white hover:shadow-[0_0_20px_rgba(86,184,255,0.85)] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-white sm:right-5 sm:h-9 sm:w-9"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 transition-transform duration-300 sm:h-4 sm:w-4 ${
                              isRedrawingThisSlot ? 'animate-spin' : 'group-hover:rotate-90'
                            }`}
                          />
                        </button>
                      )}

                      {/* Per-Row Slot Machine Reel (Strictly Contained with overflow-hidden) */}
                      <div
                        className={`h-full w-full overflow-hidden py-1.5 pl-12 pr-12 transition-opacity duration-200 sm:pl-14 sm:pr-14 ${
                          isShufflingSlot
                            ? 'relative z-20 opacity-100'
                            : 'pointer-events-none absolute inset-0 z-0 opacity-0'
                        }`}
                      >
                        <SlotMachineReel
                          ref={(el) => {
                            reelRefs.current[slot.slotIndex] = el;
                          }}
                          phase={phase}
                          isFinalSlowdown={isFinalSlowdown}
                          slotCount={batchCount}
                        />
                      </div>

                      {/* EMPTY Placeholder ("???") */}
                      {slot.status === 'EMPTY' && (
                        <div className="relative z-10 flex w-full items-center justify-center px-14 text-center sm:px-16">
                          <span
                            className={`font-display font-extrabold tracking-wider text-[#C4EAFF]/85 drop-shadow-[0_0_14px_rgba(86,184,255,0.35)] ${
                              batchCount === 2
                                ? 'text-3xl sm:text-4xl xl:text-5xl'
                                : batchCount === 3
                                  ? 'text-2xl sm:text-3xl xl:text-4xl'
                                  : 'text-xl sm:text-2xl xl:text-3xl'
                            }`}
                          >
                            ???
                          </span>
                        </div>
                      )}

                      {/* CONFIRMED Winner Display — department and name on one horizontal line */}
                      {isConfirmedSlot && slot.winner && (
                        <div
                          data-testid={`winner-slot-confirmed-${slot.slotIndex}`}
                          className="relative z-10 w-full px-12 py-1.5 text-center sm:px-14"
                          style={{ containerType: 'inline-size' }}
                        >
                          <div
                            className="flex w-full flex-wrap items-baseline justify-center font-extrabold leading-tight tracking-tight"
                            style={{ fontSize: getMultiSlotFontSize(slot.winner.department, slot.winner.name), columnGap: '0.35em', rowGap: '0.1em' }}
                          >
                            <span
                              data-testid={`winner-slot-department-${slot.slotIndex}`}
                              className="min-w-0 max-w-full break-all text-[#E6F4FF]"
                            >
                              {slot.winner.department}
                            </span>
                            <span
                              data-testid={`winner-slot-name-${slot.slotIndex}`}
                              className="min-w-0 max-w-full break-all text-white drop-shadow-[0_3px_16px_rgba(86,184,255,0.55)]"
                            >
                              {slot.winner.name}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* BOTTOM: Draw Lever & Next Draw Action */}
        <footer className="relative z-10 flex min-h-[12vh] flex-col items-center justify-center gap-2 pb-1">
          {phase === 'WINNER' ? (
            <button
              type="button"
              data-testid="next-draw-button"
              onClick={() => resetToReady(true)}
              disabled={startingDraw}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B7E5FF]/40 bg-[#246BFD] px-7 py-2.5 text-sm font-bold text-white shadow-[0_10px_28px_-8px_rgba(36,107,253,0.9)] transition-all hover:bg-[#39A5FF] focus-visible:outline-2 focus-visible:outline-white"
            >
              <RotateCcw className="h-4 w-4" />
              <span>다음 추첨</span>
            </button>
          ) : (
            <DigitalLever
              phase={phase}
              disabled={!metrics.canStartDraw || activeSlotIndex !== null || redrawingSlotIndex !== null}
              startingDraw={startingDraw}
              onPullTrigger={() => void handleStartDraw()}
              onChargeFeedback={(ratio) => shuffleAudio.playLeverCharge(ratio)}
            />
          )}

          {mode === 'live' && phase === 'READY' && !startingDraw && (
            <>
              {!metrics.canStartDraw && metrics.disabledReason && (
                <p className="text-center text-xs font-medium text-amber-200" role="status">
                  {metrics.disabledReason}
                </p>
              )}
              {(counterNeedsSync || (!metrics.canStartDraw && !loadingData)) && (
                <button type="button" disabled={loadingData || !authenticated}
                  onClick={() => void onRefreshData()}
                  className="rounded-lg border border-[#8FD4FF]/40 bg-[#0A2345]/80 px-3 py-1.5 text-xs text-[#B7E5FF] disabled:opacity-50">
                  {counterNeedsSync ? '참가자 변경 감지 · 추첨 명단 갱신' : '추첨 데이터 새로고침'}
                </button>
              )}
            </>
          )}

          {drawError && (
            <p role="alert" className="text-center text-xs font-medium text-amber-300">
              {drawError}
            </p>
          )}
        </footer>
      </main>

      {/* Slide-Over Presenter Control Drawer */}
      <PresenterControlDrawer
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        mode={mode}
        onChangeMode={onChangeMode}
        phase={phase}
        startingDraw={startingDraw || activeSlotIndex !== null || redrawingSlotIndex !== null}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        capabilities={capabilities}
        metrics={metrics}
        totalRegisteredCount={totalRegisteredCount}
        prizes={prizes}
        selectedPrizeId={selectedPrizeId}
        onSelectPrize={setSelectedPrizeId}
        winners={winners}
        winnerSlots={winnerSlots}
        batchCount={batchCount}
        canChangeBatchCount={canModifyBatchCount}
        onSelectBatchCount={handleSelectBatchCount}
        drawGapSeconds={drawGapSeconds}
        onSelectDrawGap={setDrawGapSeconds}
        onRequestSlotRedraw={(slotIdx) => setRedrawConfirmSlotIndex(slotIdx)}
        redrawingSlotIndex={redrawingSlotIndex}
        settings={settings}
        loadingData={loadingData}
        dataConnectionError={dataConnectionError}
        drawError={drawError}
        onClearDrawError={() => setDrawError('')}
        speedSeconds={speedSeconds}
        onSelectSpeed={setSpeedSeconds}
        soundMuted={soundMuted}
        onToggleMute={() => setSoundMuted((m) => !m)}
        soundVolume={soundVolume}
        onChangeVolume={(v) => {
          setSoundVolume(v);
          if (v > 0 && soundMuted) setSoundMuted(false);
        }}
        simParticipantCount={simParticipantCount}
        onSetSimulationCount={onSetSimulationCount}
        onResetSimulation={onResetSimulation}
        onResetToReady={() => resetToReady(true)}
        onStartDraw={() => void handleStartDraw()}
        onRefreshData={onRefreshData}
        onToggleRegistrationClosed={handleToggleRegClosed}
        togglingRegClosed={togglingRegClosed}
        onOpenQr={onOpenQr}
        onNavigateAdmin={onNavigateAdmin}
        onNavigateRegister={onNavigateRegister}
        onLogout={onLogout}
      />

      {/* Per-Slot Winner Invalidation & Redraw Confirmation Modal */}
      {pendingRedrawSlot?.winner && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-redraw-confirm-title"
          data-testid="slot-redraw-confirm-modal"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#020A18]/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#39A5FF]/40 bg-[#0A1E40] p-6 text-white shadow-[0_24px_60px_rgba(2,10,26,0.9)]">
            <h2 id="slot-redraw-confirm-title" className="text-base font-bold text-white">
              당첨 취소 및 개별 재추첨 확인
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#E0F2FF]">
              <strong className="font-mono-num text-[#56B8FF]">
                WINNER {formatSlotNumber(pendingRedrawSlot.slotIndex)}
              </strong>{' '}
              — {pendingRedrawSlot.winner.department} {pendingRedrawSlot.winner.name} 님이 현장에
              없어 해당 당첨을 취소하고 다시 추첨하시겠습니까?
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#B7E5FF]/80">
              {mode === 'live'
                ? '확인 시 Google Sheets에 기존 당첨 취소 및 불참 처리가 저장된 후, 해당 행에서만 재추첨이 진행됩니다. 다른 당첨자는 그대로 유지됩니다.'
                : '확인 시 시뮬레이션 데이터에서 기존 당첨을 취소·제외 처리한 후, 해당 행에서만 재추첨이 진행됩니다. 다른 당첨자는 그대로 유지됩니다.'}
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                data-testid="cancel-slot-redraw-button"
                onClick={() => setRedrawConfirmSlotIndex(null)}
                className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-slot-redraw-button"
                onClick={() => void handleConfirmSlotRedraw()}
                className="min-h-[40px] rounded-xl bg-[#246BFD] px-5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-6px_rgba(36,107,253,0.9)] transition-colors hover:bg-[#39A5FF]"
              >
                재추첨
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
