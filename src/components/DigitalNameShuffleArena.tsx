import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, Settings } from 'lucide-react';
import { DigitalLever } from './DigitalLever';
import { PresenterControlDrawer } from './PresenterControlDrawer';
import { SlotMachineReel, type SlotMachineReelHandle } from './SlotMachineReel';
import {
  buildSlotReelPlan,
  computeDrawMetrics,
  computeSlotReelState,
  type SlotReelPlan,
} from '../utils/drawLogic';
import { shuffleAudio } from '../utils/shuffleAudio';
import type { DrawExecutionResult } from '../App';
import type {
  DrawPhase,
  DrawSpeedSeconds,
  EventSettings,
  OperationMode,
  Participant,
  Prize,
  SystemCapabilities,
  WinnerRecord,
} from '../types/luckyDraw';

interface DigitalNameShuffleArenaProps {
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
    selectedPrize: Prize | null
  ) => Promise<DrawExecutionResult>;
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

function getDepartmentSizeClass(dept: string): string {
  const len = dept.trim().length;
  if (len >= 18) return 'text-lg sm:text-xl xl:text-2xl';
  if (len >= 12) return 'text-xl sm:text-2xl xl:text-3xl';
  return 'text-2xl sm:text-3xl xl:text-4xl';
}

export function DigitalNameShuffleArena({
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
  const reelRef = useRef<SlotMachineReelHandle | null>(null);

  const [panelOpen, setPanelOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [speedSeconds, setSpeedSeconds] = useState<DrawSpeedSeconds>(15);
  const [selectedPrizeId, setSelectedPrizeId] = useState<string>('');
  const [togglingRegClosed, setTogglingRegClosed] = useState(false);

  const [soundMuted, setSoundMuted] = useState(false);
  const [soundVolume, setSoundVolume] = useState(65);

  const [phase, setPhase] = useState<DrawPhase>(() => (restoredWinner ? 'WINNER' : 'READY'));
  const [isFinalSlowdown, setIsFinalSlowdown] = useState(false);
  const [startingDraw, setStartingDraw] = useState(false);
  const [drawError, setDrawError] = useState('');
  const [activeWinner, setActiveWinner] = useState<WinnerRecord | null>(restoredWinner);

  const animRef = useRef<{
    running: boolean;
    elapsedMs: number;
    durationSec: DrawSpeedSeconds;
    plan: SlotReelPlan | null;
    winnerRecord: WinnerRecord | null;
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
    winnerRecord: restoredWinner,
    rafId: 0,
    confettiRafId: 0,
    confetti: [],
    lastCenterIndex: -1,
    lastPhase: restoredWinner ? 'WINNER' : 'READY',
    lastFinalSlowdown: false,
    lockTriggered: false,
  });

  useEffect(() => {
    if (restoredWinner && !animRef.current.running) {
      animRef.current.winnerRecord = restoredWinner;
      animRef.current.lastPhase = 'WINNER';
      setActiveWinner(restoredWinner);
      setPhase('WINNER');
    }
  }, [restoredWinner]);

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
  }, [selectedPrizeId, mode]);

  // Auto-select first active incomplete prize
  useEffect(() => {
    if (prizes.length === 0) return;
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
      if (nextPending.isGrandPrize) {
        setSpeedSeconds(30);
      }
    }
  }, [prizes, selectedPrizeId]);

  const metrics = useMemo(
    () =>
      computeDrawMetrics({
        participants,
        winners,
        prizes,
        selectedPrizeId,
        allowDuplicateWinners: settings.allowDuplicateWinners,
        dataConnectionError,
        startingDraw,
        loadingData: mode === 'live' ? loadingData : false,
        authenticated,
        serverHealthy: mode === 'live' ? serverHealthy : true,
        mode,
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
      mode,
      loadingData,
      authenticated,
      serverHealthy,
      serverTotalParticipants,
      serverAvailableCount,
      serverActiveWinners,
    ]
  );

  // Sync fullscreen status (ESC exits fullscreen automatically via browser API, preserving all state)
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

  // Blue light & silver confetti burst on WINNER reveal (runs 3.8s, then holds clean result screen)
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
    s.confetti = Array.from({ length: 72 }, (_, idx) => ({
      x: (idx / 72) * w + (Math.random() - 0.5) * 36,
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

  const resetToReady = useCallback(
    (clearRestored = true) => {
      const s = animRef.current;
      if (s.rafId) {
        cancelAnimationFrame(s.rafId);
        s.rafId = 0;
      }
      stopConfetti();
      s.running = false;
      s.elapsedMs = 0;
      s.plan = null;
      s.winnerRecord = null;
      s.lastCenterIndex = -1;
      s.lastPhase = 'READY';
      s.lastFinalSlowdown = false;
      s.lockTriggered = false;

      setActiveWinner(null);
      setIsFinalSlowdown(false);
      setPhase('READY');
      reelRef.current?.reset();

      if (clearRestored) {
        onClearRestoredWinner?.();
      }
    },
    [onClearRestoredWinner, stopConfetti]
  );

  useEffect(() => {
    return () => {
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

  const startSlotReelShuffle = (
    drawCandidates: Participant[],
    winnerRecord: WinnerRecord
  ) => {
    const s = animRef.current;
    if (s.rafId) cancelAnimationFrame(s.rafId);
    stopConfetti();

    // Match confirmed winner strictly by unique participantId (supports homonyms)
    const winnerParticipant: Participant =
      drawCandidates.find((c) => c.id === winnerRecord.participantId) || {
        id: winnerRecord.participantId || `WIN-${winnerRecord.roundId}`,
        number: winnerRecord.participantNumber || 0,
        department: winnerRecord.department,
        name: winnerRecord.name,
        timestamp: winnerRecord.drawnAt,
      };

    const plan = buildSlotReelPlan(drawCandidates, winnerParticipant, speedSeconds);

    s.running = true;
    s.elapsedMs = 0;
    s.durationSec = speedSeconds;
    s.plan = plan;
    s.winnerRecord = winnerRecord;
    s.lastCenterIndex = plan.startIndex;
    s.lastPhase = 'ACTIVATION';
    s.lastFinalSlowdown = false;
    s.lockTriggered = false;

    setActiveWinner(null);
    setIsFinalSlowdown(false);
    setPhase('ACTIVATION');
    shuffleAudio.playActivation();

    const initialState = computeSlotReelState(16, speedSeconds, plan);
    reelRef.current?.renderFrame(plan, initialState);

    const totalMs = speedSeconds * 1000;
    const lockHoldMs = 240;
    const startTime = performance.now();

    const stepLoop = (now: number) => {
      s.elapsedMs = Math.max(0, now - startTime);

      // Clamp reel physics at totalMs while holding brief 240ms lock beat on winner
      const reelState = computeSlotReelState(
        Math.min(s.elapsedMs, totalMs),
        s.durationSec,
        plan
      );

      reelRef.current?.renderFrame(plan, reelState);

      if (reelState.centerIndex !== s.lastCenterIndex) {
        s.lastCenterIndex = reelState.centerIndex;
        if (reelState.phase === 'SHUFFLE') {
          const speedNorm = Math.min(1, reelState.velocityItemsPerSec / 18);
          shuffleAudio.playShuffleTick(speedNorm);
        } else if (reelState.phase === 'DECELERATION') {
          shuffleAudio.playFinalStep(reelState.isFinalSlowdown);
        }
      }

      if (s.elapsedMs < totalMs && reelState.phase !== s.lastPhase) {
        s.lastPhase = reelState.phase;
        setPhase(reelState.phase);
      }

      if (reelState.isFinalSlowdown !== s.lastFinalSlowdown) {
        s.lastFinalSlowdown = reelState.isFinalSlowdown;
        setIsFinalSlowdown(reelState.isFinalSlowdown);
      }

      if (s.elapsedMs >= totalMs && !s.lockTriggered) {
        s.lockTriggered = true;
        shuffleAudio.playFinalLock();
      }

      if (s.elapsedMs >= totalMs + lockHoldMs) {
        s.running = false;
        s.rafId = 0;
        setActiveWinner(winnerRecord);
        setIsFinalSlowdown(false);
        setPhase('WINNER');
        shuffleAudio.playWinnerFanfare();
        triggerWinnerConfetti();
        onWinnerConfirmed?.(winnerRecord);
        void onDrawCompleted();
        return;
      }

      s.rafId = requestAnimationFrame(stepLoop);
    };

    s.rafId = requestAnimationFrame(stepLoop);
  };

  const handleStartDraw = useCallback(async () => {
    shuffleAudio.unlock();
    // Immediately close presenter panel if open when a draw begins
    setPanelOpen(false);

    if (startingDraw || animRef.current.running || phase !== 'READY' || !metrics.canStartDraw) {
      if (metrics.disabledReason && !startingDraw && !animRef.current.running && phase === 'READY') {
        setDrawError(metrics.disabledReason);
      }
      return;
    }
    setDrawError('');

    const targetPrize = metrics.selectedPrize!;
    const drawPoolSnapshot = [...metrics.eligibleParticipants];

    if (
      !pendingRequestRef.current ||
      pendingRequestRef.current.prizeId !== targetPrize.id ||
      pendingRequestRef.current.mode !== mode
    ) {
      const generatedId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      pendingRequestRef.current = {
        requestId: generatedId,
        prizeId: targetPrize.id,
        mode,
      };
    }
    const { requestId } = pendingRequestRef.current;

    setStartingDraw(true);
    try {
      const result = await onExecuteDraw(targetPrize.id, requestId, targetPrize);
      if (!result.ok || !result.winnerRecord) {
        setDrawError(result.message || '당첨자를 선정하지 못해 추첨을 시작하지 않았습니다.');
        return;
      }

      pendingRequestRef.current = null;
      const pool =
        Array.isArray(result.candidates) && result.candidates.length > 0
          ? result.candidates
          : drawPoolSnapshot;

      startSlotReelShuffle(pool, result.winnerRecord);
    } catch {
      setDrawError('추첨 실행 중 오류가 발생했습니다. 다시 시도해 주세요.');
    } finally {
      setStartingDraw(false);
    }
  }, [metrics, mode, onExecuteDraw, phase, startingDraw]);

  // Keyboard Space/Enter trigger on READY stage when panel and dialogs are closed
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (panelOpen || document.querySelector('[role="dialog"]')) return;
      if (e.key !== ' ' && e.key !== 'Enter') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A')
      ) {
        return;
      }
      if (phase === 'READY' && metrics.canStartDraw && !startingDraw) {
        e.preventDefault();
        void handleStartDraw();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStartDraw, metrics.canStartDraw, panelOpen, phase, startingDraw]);

  const handleToggleRegClosed = async () => {
    if (togglingRegClosed) return;
    setTogglingRegClosed(true);
    try {
      await onToggleRegistrationClosed();
    } finally {
      setTogglingRegClosed(false);
    }
  };

  const isArenaActive = phase !== 'READY' && phase !== 'WINNER';

  // Displayed Prize Rank & Reward stay locked to the confirmed winner's prize during WINNER phase
  const displayRank =
    phase === 'WINNER' && activeWinner
      ? activeWinner.prizeRank
      : metrics.selectedPrize?.rank || '미설정';
  const displayReward =
    phase === 'WINNER' && activeWinner
      ? activeWinner.prizeName
      : metrics.selectedPrize?.name || '경품을 선택해 주세요';

  return (
    <div
      ref={containerRef}
      data-draw-phase={phase}
      data-alive-count={metrics.eligibleCount}
      data-operation-mode={mode}
      onPointerDown={() => shuffleAudio.unlock()}
      className="relative z-10 flex min-h-screen w-full flex-col overflow-hidden bg-gradient-to-br from-[#0B2450]/90 via-[#123E80]/84 to-[#0B2450]/92 text-white"
    >
      {/* Subtle Top-Right Admin Settings Trigger (hidden during fullscreen or unauthenticated; disabled during draw) */}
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
          className="fixed right-3.5 top-3.5 z-40 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#B7E5FF]/25 bg-[#123E80]/80 px-3 py-1.5 text-xs font-medium text-[#B7E5FF]/85 opacity-70 transition-all hover:border-[#39A5FF] hover:bg-[#1A52A6] hover:text-white hover:opacity-100 disabled:pointer-events-none disabled:opacity-25 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[#39A5FF] sm:right-5 sm:top-5"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>설정</span>
        </button>
      )}

      {/* Audience-Only 16:9 Stage Viewport (20% Top Title / 60% 3-Card Stage / 20% Bottom Lever) */}
      <main
        ref={stageAreaRef}
        className="relative mx-auto flex min-h-screen w-full max-w-[1720px] flex-1 flex-col justify-between px-5 py-3 sm:px-10 lg:px-14 lg:py-4 2xl:py-6"
      >
        {/* Brightened Royal & Cobalt Center Light Bloom + Soft Card Backdrop Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 transition-opacity duration-700"
          style={{
            background:
              phase === 'WINNER'
                ? 'radial-gradient(circle at 66% 48%, rgba(57, 165, 255, 0.44), rgba(36, 107, 253, 0.24) 46%, transparent 74%)'
                : isArenaActive
                  ? 'radial-gradient(circle at 64% 48%, rgba(57, 165, 255, 0.36), rgba(36, 107, 253, 0.2) 45%, transparent 72%)'
                  : 'radial-gradient(circle at 50% 44%, rgba(36, 107, 253, 0.34), rgba(18, 62, 128, 0.16) 48%, transparent 74%)',
          }}
        />
        <div
          aria-hidden="true"
          className="animate-light-drift pointer-events-none fixed inset-0 z-0"
          style={{
            background:
              'radial-gradient(ellipse 52% 38% at 52% 48%, rgba(183, 229, 255, 0.14), transparent 72%)',
          }}
        />

        {/* Silver & Blue Confetti Burst Layer (WINNER reveal 3.8s) */}
        <canvas
          ref={confettiCanvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-20 h-full w-full"
        />

        {/* TOP (~20%): Event Name + Main Title */}
        <header className="relative z-10 flex min-h-[11vh] flex-col items-center justify-center pt-14 text-center sm:pt-0">
          <div className="font-display text-xs font-semibold tracking-[0.24em] text-[#B7E5FF] sm:text-base sm:tracking-[0.28em] lg:text-lg">
            2026 INFORMATION SECURITY FESTA
          </div>
          <h1
            className="font-display mt-1.5 font-extrabold tracking-tight text-white text-balance drop-shadow-[0_4px_20px_rgba(36,107,253,0.45)]"
            style={{ fontSize: 'clamp(2.15rem, 4.3vw, 4.65rem)', lineHeight: 1.06 }}
          >
            DIGITAL NAME SHUFFLE
          </h1>
          <p className="mt-1.5 text-base font-medium text-[#E0F2FF] sm:text-lg lg:text-xl xl:text-2xl">
            &ldquo;행운의 주인공은 누구일까요?&rdquo;
          </p>
        </header>

        {/* CENTER (~60%): Horizontal 3-Card Stage (25% / 35% / 40% Widths, Equal Height) */}
        <section className="relative z-10 my-2.5 flex flex-1 items-center justify-center">
          {/* Soft blue glow behind the 3 cards */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-1/2 h-[72%] -translate-y-1/2 rounded-full opacity-75"
            style={{
              background:
                'radial-gradient(ellipse at 60% 50%, rgba(57, 165, 255, 0.24), rgba(36, 107, 253, 0.12) 55%, transparent 78%)',
            }}
          />

          <div
            data-testid="three-card-stage"
            className="relative z-10 grid w-full grid-cols-1 items-stretch gap-5 md:grid-cols-[25fr_35fr_40fr] xl:gap-8"
          >
            {/* Card 1: PRIZE RANK (25%) */}
            <div
              data-testid="card-prize-rank"
              className="flex min-h-[210px] flex-col justify-between rounded-3xl border border-[#B7E5FF]/30 bg-gradient-to-b from-[#174BA0]/92 to-[#0E306B]/95 p-5 shadow-[0_24px_56px_-18px_rgba(5,18,48,0.68),inset_0_1px_0_rgba(255,255,255,0.22)] md:min-h-[clamp(275px,46vh,450px)] xl:p-7 2xl:p-8"
            >
              <div className="border-b border-[#B7E5FF]/20 pb-2.5 text-center">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#B7E5FF] sm:text-sm">
                  PRIZE RANK
                </span>
              </div>

              <div className="flex flex-1 items-center justify-center py-3 text-center">
                <div
                  data-testid="card-prize-rank-value"
                  className="font-display font-extrabold tracking-tight text-white drop-shadow-[0_4px_18px_rgba(57,165,255,0.35)]"
                  style={{ fontSize: 'clamp(3.25rem, 5.2vw, 6.25rem)', lineHeight: 1.05 }}
                >
                  {displayRank}
                </div>
              </div>

              <div className="h-2" aria-hidden="true" />
            </div>

            {/* Card 2: REWARD (35%) */}
            <div
              data-testid="card-reward"
              className="flex min-h-[210px] flex-col justify-between rounded-3xl border border-[#B7E5FF]/30 bg-gradient-to-b from-[#174BA0]/92 to-[#0E306B]/95 p-5 shadow-[0_24px_56px_-18px_rgba(5,18,48,0.68),inset_0_1px_0_rgba(255,255,255,0.22)] md:min-h-[clamp(275px,46vh,450px)] xl:p-7 2xl:p-8"
            >
              <div className="border-b border-[#B7E5FF]/20 pb-2.5 text-center">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#B7E5FF] sm:text-sm">
                  REWARD
                </span>
              </div>

              <div className="flex flex-1 items-center justify-center px-2 py-3 text-center">
                <div
                  data-testid="card-reward-value"
                  className="text-balance break-words font-extrabold leading-snug text-white drop-shadow-[0_2px_14px_rgba(57,165,255,0.28)]"
                  style={{ fontSize: 'clamp(1.75rem, 2.75vw, 3rem)' }}
                >
                  {displayReward}
                </div>
              </div>

              <div className="h-2" aria-hidden="true" />
            </div>

            {/* Card 3: WINNER (40% - Slot-Machine Vertical Reel Display & Highest Emphasis) */}
            <div
              data-testid="card-winner"
              className={`relative flex min-h-[260px] flex-col justify-between overflow-hidden rounded-3xl border-2 p-5 transition-all duration-500 md:min-h-[clamp(275px,46vh,450px)] xl:p-7 2xl:p-8 ${
                phase === 'WINNER'
                  ? 'scale-[1.02] border-[#FFFFFF] bg-gradient-to-b from-[#1E5EC2]/98 via-[#154596]/98 to-[#0E316D]/98 shadow-[0_0_54px_rgba(57,165,255,0.78),inset_0_1px_0_rgba(255,255,255,0.6)]'
                  : isFinalSlowdown
                    ? 'border-[#E0F2FF] bg-gradient-to-b from-[#1C57B4]/96 via-[#14418C]/98 to-[#0D2E66]/98 shadow-[0_0_50px_rgba(57,165,255,0.72),inset_0_1px_0_rgba(183,229,255,0.4)]'
                    : isArenaActive
                      ? 'border-[#39A5FF] bg-gradient-to-b from-[#1A50A8]/96 via-[#123D84]/98 to-[#0D2B60]/98 shadow-[0_0_40px_rgba(36,107,253,0.58),inset_0_1px_0_rgba(183,229,255,0.3)]'
                      : 'border-[#39A5FF]/75 bg-gradient-to-b from-[#194C9E]/94 via-[#123B7D]/96 to-[#0D2B5E]/98 shadow-[0_0_32px_rgba(36,107,253,0.42),inset_0_1px_0_rgba(183,229,255,0.28)]'
              }`}
            >
              <div className="relative z-10 border-b border-[#B7E5FF]/25 pb-3 text-center">
                <span className="font-display text-xs font-bold tracking-[0.26em] text-[#E0F2FF] sm:text-sm">
                  WINNER
                </span>
              </div>

              <div className="relative z-10 flex flex-1 flex-col items-center justify-center py-4 text-center">
                {/* Slot Reel stays mounted so RAF updates 5 recycled DOM rows with zero React re-renders */}
                <div
                  className={`w-full transition-opacity duration-300 ${
                    isArenaActive ? 'opacity-100' : 'pointer-events-none absolute inset-x-0 opacity-0'
                  }`}
                >
                  <SlotMachineReel
                    ref={reelRef}
                    phase={phase}
                    isFinalSlowdown={isFinalSlowdown}
                  />
                </div>

                {/* READY Placeholder ("???") */}
                {phase === 'READY' && (
                  <div className="flex w-full flex-col items-center justify-center space-y-3">
                    <div
                      data-testid="card-winner-name"
                      className="font-display font-extrabold tracking-tight text-[#E0F2FF] drop-shadow-[0_0_24px_rgba(57,165,255,0.45)]"
                      style={{ fontSize: 'clamp(3.25rem, 5.5vw, 6.5rem)', lineHeight: 1.06 }}
                    >
                      ???
                    </div>
                  </div>
                )}

                {/* WINNER Reveal Stage (Surrounding names hidden, winner displayed cleanly) */}
                {phase === 'WINNER' && activeWinner && (
                  <div
                    data-testid="winner-reveal-stage"
                    className="flex w-full flex-col items-center justify-center space-y-4"
                  >
                    <div className="font-display text-lg font-extrabold tracking-[0.2em] text-[#B7E5FF] sm:text-xl lg:text-2xl">
                      CONGRATULATIONS!
                    </div>
                    <div
                      data-testid="winner-department"
                      className={`max-w-full text-balance break-words font-bold text-[#E0F2FF] ${getDepartmentSizeClass(
                        activeWinner.department
                      )}`}
                    >
                      {activeWinner.department}
                    </div>
                    <div
                      data-testid="winner-name"
                      className="max-w-full break-words font-extrabold tracking-tight text-white drop-shadow-[0_4px_24px_rgba(57,165,255,0.55)]"
                      style={{ fontSize: 'clamp(3.25rem, 5.5vw, 6.5rem)', lineHeight: 1.06 }}
                    >
                      {activeWinner.name}
                    </div>
                  </div>
                )}
              </div>

              <div className="relative z-10 h-4" aria-hidden="true" />
            </div>
          </div>
        </section>

        {/* BOTTOM (~20%): Draw Lever & Subtle Next Draw Action */}
        <footer className="relative z-10 flex min-h-[14vh] flex-col items-center justify-center gap-2 pb-1">
          {phase === 'WINNER' ? (
            <button
              type="button"
              data-testid="next-draw-button"
              onClick={() => resetToReady(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#B7E5FF]/35 bg-[#246BFD] px-7 py-2.5 text-sm font-bold text-white shadow-[0_10px_28px_-8px_rgba(36,107,253,0.9)] transition-all hover:bg-[#39A5FF] focus-visible:outline-2 focus-visible:outline-white"
            >
              <RotateCcw className="h-4 w-4" />
              <span>다음 추첨</span>
            </button>
          ) : (
            <DigitalLever
              phase={phase}
              disabled={!metrics.canStartDraw}
              startingDraw={startingDraw}
              onPullTrigger={() => void handleStartDraw()}
              onChargeFeedback={(ratio) => shuffleAudio.playLeverCharge(ratio)}
            />
          )}

          {drawError && (
            <p role="alert" className="text-center text-xs font-medium text-amber-300">
              {drawError}
            </p>
          )}
        </footer>
      </main>

      {/* Slide-Over Presenter Control Drawer (closed by default, hidden from projector unless Settings clicked) */}
      <PresenterControlDrawer
        open={panelOpen}
        onClose={() => setPanelOpen(false)}
        mode={mode}
        onChangeMode={onChangeMode}
        phase={phase}
        startingDraw={startingDraw}
        isFullscreen={isFullscreen}
        onToggleFullscreen={() => void toggleFullscreen()}
        capabilities={capabilities}
        metrics={metrics}
        totalRegisteredCount={totalRegisteredCount}
        prizes={prizes}
        selectedPrizeId={selectedPrizeId}
        onSelectPrize={setSelectedPrizeId}
        winners={winners}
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
    </div>
  );
}
