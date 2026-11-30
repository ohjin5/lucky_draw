import { useCallback, useEffect, useRef, useState } from 'react';
import type { DrawPhase } from '../types/luckyDraw';

interface DigitalLeverProps {
  phase: DrawPhase;
  disabled: boolean;
  startingDraw: boolean;
  onPullTrigger: () => void;
  onChargeFeedback?: (pullRatio: number) => void;
}

const TRACK_TRAVEL_PX = 58;

export function DigitalLever({
  phase,
  disabled,
  startingDraw,
  onPullTrigger,
  onChargeFeedback,
}: DigitalLeverProps) {
  const [pullRatio, setPullRatio] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [autoPulling, setAutoPulling] = useState(false);

  const dragStateRef = useRef<{
    active: boolean;
    pointerId: number;
    startY: number;
    maxMove: number;
    ratio: number;
  }>({
    active: false,
    pointerId: -1,
    startY: 0,
    maxMove: 0,
    ratio: 0,
  });

  const isLocked = disabled || startingDraw || phase !== 'READY';

  useEffect(() => {
    if (phase === 'READY' && !dragging && !autoPulling) {
      setPullRatio(0);
    }
  }, [phase, dragging, autoPulling]);

  const fireLeverSequence = useCallback(() => {
    if (isLocked) return;
    setAutoPulling(true);
    setPullRatio(1);
    onChargeFeedback?.(1);
    onPullTrigger();
    window.setTimeout(() => {
      setAutoPulling(false);
      setPullRatio(0);
    }, 520);
  }, [isLocked, onChargeFeedback, onPullTrigger]);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (isLocked) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      active: true,
      pointerId: e.pointerId,
      startY: e.clientY,
      maxMove: 0,
      ratio: 0,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    const deltaY = e.clientY - st.startY;
    st.maxMove = Math.max(st.maxMove, Math.abs(deltaY));
    const ratio = Math.max(0, Math.min(1, deltaY / TRACK_TRAVEL_PX));
    st.ratio = ratio;
    setPullRatio(ratio);
    if (ratio > 0.1) {
      onChargeFeedback?.(ratio);
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const st = dragStateRef.current;
    if (!st.active || st.pointerId !== e.pointerId) return;
    st.active = false;
    setDragging(false);

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if already released
      }
    }

    if (cancelled || isLocked) {
      setPullRatio(0);
      return;
    }

    // Trigger on deliberate pull (>= 40%) or clean click/tap (< 8px movement)
    if (st.ratio >= 0.4 || st.maxMove < 8) {
      fireLeverSequence();
    } else {
      setPullRatio(0);
    }
  };

  const effectiveRatio =
    phase === 'ACTIVATION' ? 1 : phase !== 'READY' ? 0 : pullRatio;
  const handleOffsetY = Math.round(effectiveRatio * TRACK_TRAVEL_PX);

  return (
    <div
      data-testid="digital-lever-panel"
      className="flex flex-col items-center justify-center gap-2 select-none"
    >
      {/* Brightened Metallic & Electric-Blue Neon Lever Housing */}
      <div className="relative flex items-center gap-4 rounded-2xl border border-[#B7E5FF]/35 bg-gradient-to-b from-[#1A52A6]/95 via-[#123E80]/95 to-[#0B2450]/98 px-5 py-2.5 shadow-[0_16px_42px_-10px_rgba(36,107,253,0.65),inset_0_1px_0_rgba(255,255,255,0.28)]">
        {/* Left Charge Bar */}
        <div className="relative h-[92px] w-2 overflow-hidden rounded-full border border-[#39A5FF]/25 bg-[#071A3C]">
          <div
            className="absolute inset-x-0 top-0 rounded-full bg-gradient-to-b from-[#39A5FF] via-[#78C7FF] to-white shadow-[0_0_10px_#39A5FF]"
            style={{
              height: `${Math.max(16, Math.round(effectiveRatio * 100))}%`,
              transition: dragging ? 'none' : 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        </div>

        {/* Lever Track + Chrome Grip Handle */}
        <div className="relative flex h-[96px] w-21 flex-col items-center justify-start rounded-xl border border-[#B7E5FF]/30 bg-gradient-to-b from-[#0A224D] to-[#0D2E66] py-1.5 shadow-[inset_0_3px_12px_rgba(4,14,36,0.75)]">
          {/* Precision Tick Marks */}
          <div className="pointer-events-none absolute inset-y-2.5 left-2 flex flex-col justify-between">
            {[0, 1, 2, 3].map((tick) => (
              <span
                key={tick}
                className={`h-[2px] w-2.5 rounded-full transition-colors ${
                  effectiveRatio >= tick / 3 && effectiveRatio > 0
                    ? 'bg-[#B7E5FF] shadow-[0_0_6px_#39A5FF]'
                    : 'bg-[#B7E5FF]/30'
                }`}
              />
            ))}
          </div>
          <div className="pointer-events-none absolute inset-y-2.5 right-2 flex flex-col justify-between">
            {[0, 1, 2, 3].map((tick) => (
              <span
                key={tick}
                className={`h-[2px] w-2.5 rounded-full transition-colors ${
                  effectiveRatio >= tick / 3 && effectiveRatio > 0
                    ? 'bg-[#B7E5FF] shadow-[0_0_6px_#39A5FF]'
                    : 'bg-[#B7E5FF]/30'
                }`}
              />
            ))}
          </div>

          {/* Center Chrome Track Groove */}
          <div className="relative h-full w-3.5 rounded-full border border-[#B7E5FF]/20 bg-[#061636]">
            <div
              className="absolute inset-x-0.5 top-0.5 rounded-full bg-gradient-to-b from-[#246BFD] via-[#39A5FF] to-[#B7E5FF]"
              style={{
                height: `${Math.max(12, 14 + effectiveRatio * 66)}px`,
                opacity: effectiveRatio > 0.05 ? 1 : 0.45,
                transition: dragging ? 'none' : 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            />
          </div>

          {/* Interactive Chrome + Neon Handle Knob */}
          <button
            type="button"
            data-testid="digital-lever-handle"
            aria-label="PULL TO DRAW 추첨 레버 당기기"
            disabled={isLocked}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => finishDrag(e, false)}
            onPointerCancel={(e) => finishDrag(e, true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fireLeverSequence();
              }
            }}
            style={{
              transform: `translate3d(0, ${handleOffsetY}px, 0)`,
              transition: dragging ? 'none' : 'transform 380ms cubic-bezier(0.22, 1, 0.36, 1)',
              touchAction: 'none',
            }}
            className={`absolute top-1.5 flex h-10 w-16 flex-col items-center justify-center rounded-xl border transition-shadow focus-visible:outline-2 focus-visible:outline-white ${
              isLocked
                ? 'cursor-not-allowed border-slate-300/25 bg-gradient-to-b from-slate-500/75 to-slate-700/85 opacity-55'
                : 'cursor-grab active:cursor-grabbing border-white/85 bg-gradient-to-b from-[#F4F8FF] via-[#9ACEFF] to-[#246BFD] shadow-[0_6px_26px_rgba(57,165,255,0.82),inset_0_2px_3px_rgba(255,255,255,0.95)] hover:shadow-[0_6px_34px_rgba(183,229,255,0.95)]'
            }`}
          >
            <span className="h-[2px] w-8 rounded-full bg-[#0B2450]/50" />
            <span className="my-1 h-[3px] w-9 rounded-full bg-[#246BFD] shadow-[0_0_8px_#39A5FF]" />
            <span className="h-[2px] w-8 rounded-full bg-[#0B2450]/50" />
          </button>
        </div>

        {/* Right Charge Bar */}
        <div className="relative h-[92px] w-2 overflow-hidden rounded-full border border-[#39A5FF]/25 bg-[#071A3C]">
          <div
            className="absolute inset-x-0 top-0 rounded-full bg-gradient-to-b from-[#39A5FF] via-[#78C7FF] to-white shadow-[0_0_10px_#39A5FF]"
            style={{
              height: `${Math.max(16, Math.round(effectiveRatio * 100))}%`,
              transition: dragging ? 'none' : 'height 320ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        </div>
      </div>

      {/* Accessible Click/Tap Button with "PULL TO DRAW" Label Below Lever */}
      <button
        type="button"
        data-testid="start-draw-button"
        disabled={isLocked}
        onClick={fireLeverSequence}
        className="font-display inline-flex min-h-[38px] items-center justify-center rounded-xl border border-[#B7E5FF]/25 bg-[#1A52A6]/70 px-5 py-1.5 text-xs font-bold tracking-[0.26em] text-white shadow-[0_6px_20px_-6px_rgba(36,107,253,0.75)] transition-all hover:border-[#B7E5FF]/60 hover:bg-[#246BFD] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-white whitespace-nowrap"
      >
        {startingDraw ? 'DRAWING...' : 'PULL TO DRAW'}
      </button>
    </div>
  );
}
