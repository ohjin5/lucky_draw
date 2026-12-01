import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Gift,
  History,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  DrawGapSeconds,
  DrawMetrics,
  DrawPhase,
  DrawSpeedSeconds,
  EventSettings,
  OperationMode,
  Prize,
  SystemCapabilities,
  WinnerRecord,
  WinnerSlotCount,
  WinnerSlotState,
} from '../types/luckyDraw';
import { formatSlotNumber } from '../utils/drawLogic';

interface PresenterControlDrawerProps {
  open: boolean;
  onClose: () => void;
  mode: OperationMode;
  onChangeMode: (mode: OperationMode) => void;
  phase: DrawPhase;
  startingDraw: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  capabilities: SystemCapabilities;
  metrics: DrawMetrics;
  totalRegisteredCount: number;
  prizes: Prize[];
  selectedPrizeId: string;
  onSelectPrize: (prizeId: string) => void;
  winners: WinnerRecord[];
  winnerSlots: WinnerSlotState[];
  batchCount: WinnerSlotCount;
  canChangeBatchCount: boolean;
  onSelectBatchCount: (count: WinnerSlotCount) => void;
  drawGapSeconds: DrawGapSeconds;
  onSelectDrawGap: (sec: DrawGapSeconds) => void;
  onRequestSlotRedraw: (slotIndex: number) => void;
  redrawingSlotIndex: number | null;
  settings: EventSettings;
  loadingData: boolean;
  dataConnectionError?: string;
  drawError?: string;
  onClearDrawError: () => void;
  speedSeconds: DrawSpeedSeconds;
  onSelectSpeed: (sec: DrawSpeedSeconds) => void;
  soundMuted: boolean;
  onToggleMute: () => void;
  soundVolume: number;
  onChangeVolume: (vol: number) => void;
  simParticipantCount: number;
  onSetSimulationCount: (count: number) => void;
  onResetSimulation: () => void;
  onResetToReady: () => void;
  onStartDraw: () => void;
  onRefreshData: () => Promise<void>;
  onToggleRegistrationClosed: () => Promise<void>;
  togglingRegClosed: boolean;
  onOpenQr: () => void;
  onNavigateAdmin: (tab?: 'participants' | 'prizes' | 'history' | 'settings') => void;
  onNavigateRegister: () => void;
  onLogout: () => Promise<void>;
}

const SPEED_OPTIONS: { value: DrawSpeedSeconds; label: string }[] = [
  { value: 10, label: '빠르게: 10초' },
  { value: 15, label: '기본: 15초' },
  { value: 20, label: '긴장감: 20초' },
  { value: 30, label: '특별 추첨: 30초' },
];

const BATCH_COUNT_OPTIONS: WinnerSlotCount[] = [1, 2, 3, 4, 5];

const DRAW_GAP_OPTIONS: { value: DrawGapSeconds; label: string }[] = [
  { value: 0.5, label: '0.5초' },
  { value: 1, label: '1초' },
  { value: 2, label: '2초' },
  { value: 3, label: '3초' },
];

const SIM_PRESETS = [2, 10, 30, 100];
const INACTIVITY_TIMEOUT_MS = 30000;

export function PresenterControlDrawer({
  open,
  onClose,
  mode,
  onChangeMode,
  phase,
  startingDraw,
  isFullscreen,
  onToggleFullscreen,
  capabilities,
  metrics,
  totalRegisteredCount,
  prizes,
  selectedPrizeId,
  onSelectPrize,
  winners,
  winnerSlots,
  batchCount,
  canChangeBatchCount,
  onSelectBatchCount,
  drawGapSeconds,
  onSelectDrawGap,
  onRequestSlotRedraw,
  redrawingSlotIndex,
  settings,
  loadingData,
  dataConnectionError,
  drawError,
  onClearDrawError,
  speedSeconds,
  onSelectSpeed,
  soundMuted,
  onToggleMute,
  soundVolume,
  onChangeVolume,
  simParticipantCount,
  onSetSimulationCount,
  onResetSimulation,
  onResetToReady,
  onStartDraw,
  onRefreshData,
  onToggleRegistrationClosed,
  togglingRegClosed,
  onOpenQr,
  onNavigateAdmin,
  onNavigateRegister,
  onLogout,
}: PresenterControlDrawerProps) {
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const [customCountInput, setCustomCountInput] = useState<string>(String(simParticipantCount));
  const [customCountError, setCustomCountError] = useState('');
  const [showInlineHistory, setShowInlineHistory] = useState(false);

  useEffect(() => {
    setCustomCountInput(String(simParticipantCount));
  }, [simParticipantCount]);

  // Reset activity timestamp when opened
  useEffect(() => {
    if (open) {
      lastActivityRef.current = Date.now();
    }
  }, [open]);

  // ESC key to close drawer
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // 30-second inactivity auto-close (paused while typing/editing inside panel or viewing inline history)
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      const activeEl = document.activeElement;
      const isEditingInput =
        activeEl &&
        drawerRef.current?.contains(activeEl) &&
        (activeEl.tagName === 'INPUT' ||
          activeEl.tagName === 'SELECT' ||
          activeEl.tagName === 'TEXTAREA');

      if (isEditingInput || showInlineHistory) {
        lastActivityRef.current = Date.now();
        return;
      }

      if (Date.now() - lastActivityRef.current >= INACTIVITY_TIMEOUT_MS) {
        onClose();
      }
    }, 1000);

    return () => window.clearInterval(timer);
  }, [open, onClose, showInlineHistory]);

  const markActivity = () => {
    lastActivityRef.current = Date.now();
  };

  const isArenaActive = phase !== 'READY' && phase !== 'WINNER';
  const simExhausted =
    mode === 'simulation' && (metrics.eligibleCount === 0 || metrics.prizeRemainingCount === 0);

  const handleApplyCustomCount = () => {
    markActivity();
    const parsed = Number(customCountInput);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
      setCustomCountError('1명 이상 500명 이하로 입력해 주세요.');
      return;
    }
    setCustomCountError('');
    onClearDrawError();
    onResetToReady();
    onSetSimulationCount(Math.floor(parsed));
  };

  return (
    <div
      aria-hidden={!open}
      className={`fixed inset-0 z-50 transition-[opacity,visibility] duration-200 ${
        open ? 'pointer-events-auto visible opacity-100' : 'pointer-events-none invisible opacity-0'
      }`}
    >
      {/* Dark Semi-Transparent Backdrop */}
      <div
        data-testid="presenter-drawer-backdrop"
        onClick={onClose}
        className="absolute inset-0 bg-[#020A18]/76"
      />

      {/* Slide-Over Panel (420-480px) */}
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="진행자 제어 패널"
        data-testid="presenter-control-panel"
        onMouseMove={markActivity}
        onPointerDown={markActivity}
        onKeyDown={markActivity}
        onScroll={markActivity}
        className={`absolute right-0 top-0 flex h-full w-full max-w-[460px] flex-col border-l border-[#39A5FF]/25 bg-[#06152E]/98 text-white shadow-[-20px_0_60px_rgba(2,10,26,0.85)] transition-transform duration-200 ease-out sm:w-[450px] ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Panel Top Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#39A5FF]/20 px-6 py-4">
          <div>
            <h2 className="text-base font-bold tracking-tight text-white">진행자 제어 패널</h2>
            <p className="mt-0.5 text-xs text-[#B7E5FF]/65">
              30초 미조작 또는 추첨 시작 시 자동으로 닫힙니다.
            </p>
          </div>
          <button
            type="button"
            data-testid="close-presenter-panel"
            aria-label="진행자 제어 패널 닫기"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-[#B7E5FF] transition-colors hover:border-[#39A5FF]/50 hover:bg-[#246BFD]/20 hover:text-white focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Panel Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Connection / Draw Error Banner inside Admin Panel */}
          {(dataConnectionError || drawError) && (
            <div
              role="alert"
              data-testid="data-connection-error"
              className="rounded-xl border border-rose-400/45 bg-rose-950/70 p-3.5 text-xs text-rose-100"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                <div className="flex-1 space-y-2">
                  <p className="font-semibold">{dataConnectionError || drawError}</p>
                  <div className="flex flex-wrap gap-2">
                    {dataConnectionError && (
                      <button
                        type="button"
                        disabled={loadingData}
                        onClick={() => void onRefreshData()}
                        className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-white/25 disabled:opacity-50"
                      >
                        다시 연결 시도
                      </button>
                    )}
                    {mode === 'live' && !capabilities.appsScriptDrawSupported && (
                      <button
                        type="button"
                        onClick={() => {
                          onClearDrawError();
                          onChangeMode('simulation');
                        }}
                        className="rounded-lg bg-[#246BFD] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#39A5FF]"
                      >
                        시뮬레이션 테스트 전환
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* A. 운영 모드 */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">A. 운영 모드</h3>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#39A5FF]/20 bg-[#0A2345]/80 p-1">
              <button
                type="button"
                data-testid="mode-switch-live"
                disabled={isArenaActive}
                onClick={() => {
                  onClearDrawError();
                  onChangeMode('live');
                }}
                className={`min-h-[40px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  mode === 'live'
                    ? 'bg-[#246BFD] text-white shadow-[0_6px_18px_-6px_rgba(36,107,253,0.9)]'
                    : 'text-[#B7E5FF]/75 hover:bg-white/5 hover:text-white'
                }`}
              >
                실제 운영 (Sheets)
              </button>
              <button
                type="button"
                data-testid="mode-switch-simulation"
                disabled={isArenaActive}
                onClick={() => {
                  onClearDrawError();
                  onChangeMode('simulation');
                }}
                className={`min-h-[40px] rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  mode === 'simulation'
                    ? 'bg-[#246BFD] text-white shadow-[0_6px_18px_-6px_rgba(36,107,253,0.9)]'
                    : 'text-[#B7E5FF]/75 hover:bg-white/5 hover:text-white'
                }`}
              >
                시뮬레이션 테스트
              </button>
            </div>
            <p className="text-[11px] text-[#B7E5FF]/65">
              {mode === 'live'
                ? 'Google Sheets 실제 참가자 및 경품 데이터와 연동됩니다.'
                : '브라우저 메모리에서만 실행되며 Google Sheets에 저장되지 않습니다.'}
            </p>
          </section>

          {/* B. 참가자 현황 */}
          <section className="space-y-3 border-t border-[#39A5FF]/15 pt-5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">B. 참가자 현황</h3>
              <button
                type="button"
                disabled={loadingData || isArenaActive || mode === 'simulation'}
                onClick={() => void onRefreshData()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#39A5FF]/25 bg-[#0A2345] px-2.5 py-1 text-[11px] font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:text-white disabled:opacity-45"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingData ? 'animate-spin' : ''}`} />
                <span>참가자 명단 새로고침</span>
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[#39A5FF]/18 bg-[#0A2345]/60 px-3 py-2.5">
                <div className="text-[11px] text-[#B7E5FF]/70">전체 등록</div>
                <div
                  data-testid="metric-total-participants"
                  className="font-mono-num mt-1 text-lg font-bold text-white"
                >
                  {(metrics.totalParticipants || totalRegisteredCount).toLocaleString()}명
                </div>
              </div>
              <div className="rounded-xl border border-[#39A5FF]/18 bg-[#0A2345]/60 px-3 py-2.5">
                <div className="text-[11px] text-[#B7E5FF]/70">추첨 가능</div>
                <div
                  data-testid="metric-eligible-count"
                  className="font-mono-num mt-1 text-lg font-bold text-[#39A5FF]"
                >
                  {metrics.eligibleCount.toLocaleString()}명
                </div>
              </div>
              <div className="rounded-xl border border-[#39A5FF]/18 bg-[#0A2345]/60 px-3 py-2.5">
                <div className="text-[11px] text-[#B7E5FF]/70">당첨 완료</div>
                <div
                  data-testid="metric-winner-count"
                  className="font-mono-num mt-1 text-lg font-bold text-white"
                >
                  {metrics.activeWinnerCount.toLocaleString()}명
                </div>
              </div>
            </div>
          </section>

          {/* C. 경품 선택 */}
          <section className="space-y-3 border-t border-[#39A5FF]/15 pt-5">
            <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">C. 경품 선택</h3>
            <div>
              <label htmlFor="presenter-prize-select" className="sr-only">
                추첨 경품 선택
              </label>
              <select
                id="presenter-prize-select"
                data-testid="prize-select"
                disabled={isArenaActive}
                value={selectedPrizeId}
                onChange={(e) => onSelectPrize(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] px-3.5 text-sm text-white focus:border-[#39A5FF] focus:outline-none disabled:cursor-not-allowed disabled:opacity-55"
              >
                {prizes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.rank} · {p.name} ({p.drawnCount}/{p.quantity})
                  </option>
                ))}
              </select>
            </div>

            {metrics.selectedPrize && (
              <div className="rounded-xl border border-[#39A5FF]/18 bg-[#0A2345]/55 px-3.5 py-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">{metrics.selectedPrize.rank}</span>
                  <span
                    data-testid="metric-prize-progress"
                    className="font-mono-num text-[#B7E5FF]"
                  >
                    정원 {metrics.selectedPrize.quantity}명 · 당첨 {metrics.prizeDrawnCount}명 ·
                    남은 수량 {metrics.prizeRemainingCount}명
                  </span>
                </div>
                <div className="mt-1 truncate text-[#B7E5FF]/85">{metrics.selectedPrize.name}</div>
              </div>
            )}

            {metrics.disabledReason && phase === 'READY' && (
              <p
                data-testid="draw-disabled-reason"
                className="rounded-lg border border-amber-400/30 bg-amber-950/40 px-3 py-2 text-xs font-medium text-amber-200"
              >
                {metrics.disabledReason}
              </p>
            )}
          </section>

          {/* D. 추첨 설정 */}
          <section className="space-y-3.5 border-t border-[#39A5FF]/15 pt-5">
            <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">D. 추첨 설정</h3>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-[#B7E5FF]">한 번에 추첨할 인원</span>
                <span className="font-mono-num text-[11px] font-semibold text-[#39A5FF]">
                  {batchCount}명
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {BATCH_COUNT_OPTIONS.map((countOpt) => (
                  <button
                    key={countOpt}
                    type="button"
                    data-testid={`batch-count-${countOpt}`}
                    disabled={!canChangeBatchCount}
                    onClick={() => onSelectBatchCount(countOpt)}
                    className={`min-h-[38px] rounded-xl border text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      batchCount === countOpt
                        ? 'border-[#39A5FF] bg-[#246BFD] text-white shadow-[0_6px_16px_-6px_rgba(36,107,253,0.9)]'
                        : 'border-[#39A5FF]/20 bg-[#0A2345]/60 text-[#B7E5FF]/85 hover:border-[#39A5FF]/50'
                    }`}
                  >
                    {countOpt}명
                  </button>
                ))}
              </div>
              {!canChangeBatchCount && (
                <p
                  data-testid="batch-count-locked-hint"
                  className="mt-1.5 text-[11px] leading-relaxed text-amber-200/90"
                >
                  당첨자가 확정된 상태에서는 인원 수를 변경할 수 없습니다. &lsquo;다음 추첨 준비&rsquo; 후 변경해 주세요.
                </p>
              )}
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#B7E5FF]">네임 셔플 시간</span>
              <div className="grid grid-cols-2 gap-1.5">
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    disabled={isArenaActive}
                    onClick={() => onSelectSpeed(opt.value)}
                    className={`min-h-[40px] rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      speedSeconds === opt.value
                        ? 'border-[#39A5FF] bg-[#246BFD]/30 text-white'
                        : 'border-[#39A5FF]/20 bg-[#0A2345]/60 text-[#B7E5FF]/80 hover:border-[#39A5FF]/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#B7E5FF]">순차 추첨 간격</span>
              <div className="grid grid-cols-4 gap-1.5">
                {DRAW_GAP_OPTIONS.map((gapOpt) => (
                  <button
                    key={gapOpt.value}
                    type="button"
                    data-testid={`draw-gap-${gapOpt.value}`}
                    disabled={isArenaActive}
                    onClick={() => onSelectDrawGap(gapOpt.value)}
                    className={`min-h-[38px] rounded-xl border px-2 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                      drawGapSeconds === gapOpt.value
                        ? 'border-[#39A5FF] bg-[#246BFD]/30 text-white'
                        : 'border-[#39A5FF]/20 bg-[#0A2345]/60 text-[#B7E5FF]/80 hover:border-[#39A5FF]/50'
                    }`}
                  >
                    {gapOpt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-[#39A5FF]/18 bg-[#0A2345]/55 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#B7E5FF]">사운드 효과</span>
                <button
                  type="button"
                  data-testid="sound-toggle-panel"
                  onClick={onToggleMute}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-semibold transition-colors ${
                    soundMuted
                      ? 'border-white/15 bg-[#06152E] text-slate-300'
                      : 'border-[#39A5FF]/40 bg-[#246BFD]/25 text-white'
                  }`}
                >
                  {soundMuted ? (
                    <>
                      <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                      <span>OFF</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="h-3.5 w-3.5 text-[#39A5FF]" />
                      <span>ON</span>
                    </>
                  )}
                </button>
              </div>
              <div className="flex items-center gap-3">
                <label htmlFor="presenter-sound-volume" className="text-[11px] text-[#B7E5FF]/70">
                  볼륨
                </label>
                <input
                  id="presenter-sound-volume"
                  type="range"
                  min={0}
                  max={100}
                  value={soundMuted ? 0 : soundVolume}
                  onChange={(e) => onChangeVolume(Number(e.target.value))}
                  className="h-1.5 w-full cursor-pointer accent-[#39A5FF]"
                />
                <span className="font-mono-num w-9 text-right text-xs text-[#B7E5FF]">
                  {soundMuted ? 0 : soundVolume}%
                </span>
              </div>
            </div>
          </section>

          {/* 당첨자 개별 재추첨 관리 (확정된 당첨자가 있을 때 표시) */}
          {winnerSlots.some((s) => s.status === 'CONFIRMED' && s.winner) && (
            <section
              data-testid="slot-redraw-section"
              className="space-y-2.5 border-t border-[#39A5FF]/15 pt-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">
                  당첨자 개별 재추첨
                </h3>
                <span className="text-[11px] text-[#B7E5FF]/70">
                  무효화 확인 후 해당 영역만 재추첨
                </span>
              </div>
              <div className="space-y-2">
                {winnerSlots.map((slot) => {
                  if (slot.status !== 'CONFIRMED' || !slot.winner) return null;
                  const labelNum = formatSlotNumber(slot.slotIndex);
                  const isBusy = isArenaActive || redrawingSlotIndex !== null;
                  return (
                    <div
                      key={slot.slotIndex}
                      data-testid={`slot-manage-row-${slot.slotIndex}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#39A5FF]/22 bg-[#0A2345]/75 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-white">
                          <span className="font-mono-num mr-1.5 text-[#39A5FF]">
                            당첨자 {labelNum}
                          </span>
                          <span>— {slot.winner.name}</span>
                        </div>
                        <div className="truncate text-[11px] text-[#B7E5FF]/70">
                          {slot.winner.department} · {slot.winner.prizeRank}
                        </div>
                      </div>
                      <button
                        type="button"
                        data-testid={`redraw-slot-${slot.slotIndex}`}
                        disabled={isBusy}
                        onClick={() => onRequestSlotRedraw(slot.slotIndex)}
                        className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-amber-300/35 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>재추첨</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* E. 행사 운영 */}
          <section className="space-y-3 border-t border-[#39A5FF]/15 pt-5">
            <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">E. 행사 운영</h3>

            <div className="grid grid-cols-2 gap-2">
              {phase === 'READY' ? (
                <button
                  type="button"
                  data-testid="panel-start-draw-button"
                  disabled={!metrics.canStartDraw}
                  onClick={onStartDraw}
                  className="col-span-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-[#39A5FF] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play className="h-4 w-4 fill-current" />
                  <span>{startingDraw ? '추첨 준비 중...' : '추첨 시작'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isArenaActive}
                  onClick={onResetToReady}
                  className="col-span-2 flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-[#39A5FF] disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>다음 추첨 준비</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenQr}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#39A5FF]/25 bg-[#0A2345]/75 px-3 py-2 text-xs font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:text-white"
              >
                <QrCode className="h-4 w-4 text-[#39A5FF]" />
                <span>참가 QR 표시</span>
              </button>

              <button
                type="button"
                disabled={togglingRegClosed}
                onClick={() => void onToggleRegistrationClosed()}
                className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  settings.registrationClosed
                    ? 'border-amber-400/45 bg-amber-950/50 text-amber-200 hover:bg-amber-900/60'
                    : 'border-[#39A5FF]/25 bg-[#0A2345]/75 text-[#B7E5FF] hover:border-[#39A5FF] hover:text-white'
                }`}
              >
                {settings.registrationClosed ? (
                  <>
                    <Unlock className="h-4 w-4 text-amber-300" />
                    <span>등록 재개</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4 text-[#39A5FF]" />
                    <span>등록 마감</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowInlineHistory((v) => !v)}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#39A5FF]/25 bg-[#0A2345]/75 px-3 py-2 text-xs font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:text-white"
              >
                <History className="h-4 w-4 text-[#39A5FF]" />
                <span>당첨 이력 ({metrics.activeWinnerCount}명)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateAdmin('prizes');
                }}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#39A5FF]/25 bg-[#0A2345]/75 px-3 py-2 text-xs font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:text-white"
              >
                <Gift className="h-4 w-4 text-[#39A5FF]" />
                <span>경품 관리</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleFullscreen();
                  if (!isFullscreen) onClose();
                }}
                className="col-span-2 flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[#39A5FF]/25 bg-[#0A2345]/75 px-3 py-2 text-xs font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:text-white"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="h-4 w-4 text-[#39A5FF]" />
                    <span>전체화면 종료</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-4 w-4 text-[#39A5FF]" />
                    <span>전체화면 전환</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onNavigateRegister();
                }}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
              >
                <span>등록 화면으로 돌아가기</span>
              </button>

              <button
                type="button"
                onClick={() => void onLogout()}
                className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-900/50"
              >
                <LogOut className="h-4 w-4" />
                <span>로그아웃</span>
              </button>
            </div>

            {/* Expandable Inline Recent Winners List + Link to Full Admin History */}
            {showInlineHistory && (
              <div className="space-y-2 rounded-xl border border-[#39A5FF]/20 bg-[#040E22] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-white">최근 당첨 이력</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigateAdmin('history');
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#39A5FF] hover:underline"
                  >
                    <span>상세 관리</span>
                    <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
                {winners.length === 0 ? (
                  <p className="text-xs text-slate-400">아직 당첨 내역이 없습니다.</p>
                ) : (
                  <ul className="max-h-44 space-y-2 overflow-y-auto pr-1">
                    {winners.slice(0, 12).map((w) => (
                      <li
                        key={w.roundId}
                        className="flex items-center justify-between gap-2 border-b border-white/5 pb-1.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-white">
                            {w.department} · {w.name}
                          </div>
                          <div className="truncate text-[11px] text-[#B7E5FF]/70">
                            {w.prizeRank} {w.prizeName}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-[11px] font-semibold ${
                            w.status === 'CONFIRMED' ? 'text-[#39A5FF]' : 'text-rose-300'
                          }`}
                        >
                          {w.status === 'CONFIRMED' ? '확정' : '무효'}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* F. 시뮬레이션 설정 (Only shown in simulation mode) */}
          {mode === 'simulation' && (
            <section
              data-testid="simulation-settings-section"
              className="space-y-3 border-t border-[#39A5FF]/15 pt-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold tracking-wide text-[#39A5FF]">F. 시뮬레이션 설정</h3>
                <span className="font-mono-num text-[11px] text-[#B7E5FF]/75">
                  현재 {simParticipantCount}명
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {SIM_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    disabled={isArenaActive}
                    onClick={() => {
                      setCustomCountError('');
                      onClearDrawError();
                      onResetToReady();
                      onSetSimulationCount(preset);
                    }}
                    className={`min-h-[38px] rounded-xl border text-xs font-semibold transition-colors disabled:opacity-50 ${
                      simParticipantCount === preset
                        ? 'border-[#39A5FF] bg-[#246BFD] text-white'
                        : 'border-[#39A5FF]/25 bg-[#0A2345] text-[#B7E5FF] hover:border-[#39A5FF]'
                    }`}
                  >
                    {preset}명
                  </button>
                ))}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={500}
                    data-testid="sim-custom-count-input"
                    aria-label="테스트 참가자 수 직접 입력"
                    disabled={isArenaActive}
                    value={customCountInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomCountInput(val);
                      const parsed = Number(val);
                      if (
                        val.trim() !== '' &&
                        Number.isFinite(parsed) &&
                        parsed >= 1 &&
                        parsed <= 500
                      ) {
                        const nextCount = Math.floor(parsed);
                        setCustomCountError('');
                        if (nextCount !== simParticipantCount) {
                          onClearDrawError();
                          onResetToReady();
                          onSetSimulationCount(nextCount);
                        }
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleApplyCustomCount();
                      }
                    }}
                    className="min-h-[40px] w-full rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] px-3 text-xs text-white focus:border-[#39A5FF] focus:outline-none"
                  />
                  <button
                    type="button"
                    data-testid="sim-custom-count-apply"
                    disabled={isArenaActive}
                    onClick={handleApplyCustomCount}
                    className="min-h-[40px] shrink-0 rounded-xl border border-[#39A5FF]/35 bg-[#246BFD]/30 px-4 text-xs font-semibold text-white hover:bg-[#246BFD]/50 disabled:opacity-50"
                  >
                    적용
                  </button>
                </div>
                {customCountError && <p className="text-[11px] text-rose-300">{customCountError}</p>}
              </div>

              <button
                type="button"
                disabled={isArenaActive}
                onClick={() => {
                  onClearDrawError();
                  onResetToReady();
                  onResetSimulation();
                }}
                className={`flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-50 ${
                  simExhausted
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                    : 'border-[#39A5FF]/30 bg-[#0A2345] text-[#B7E5FF] hover:border-[#39A5FF] hover:text-white'
                }`}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>테스트 초기화</span>
              </button>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
