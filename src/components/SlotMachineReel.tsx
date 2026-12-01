import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { DrawPhase, Participant, WinnerSlotCount } from '../types/luckyDraw';
import type { SlotReelPlan, SlotReelState } from '../utils/drawLogic';

export interface SlotMachineReelHandle {
  reset: () => void;
  renderFrame: (plan: SlotReelPlan, state: SlotReelState) => void;
}

interface SlotMachineReelProps {
  phase: DrawPhase;
  isFinalSlowdown: boolean;
  slotCount?: WinnerSlotCount;
}

const POOL_OFFSETS = [-2, -1, 0, 1, 2] as const;

function getRowDeptClass(dept: string, slotCount: WinnerSlotCount): string {
  const len = dept.trim().length;
  if (slotCount >= 4) {
    if (len >= 16) return 'text-[10px] lg:text-[11px] leading-tight';
    return 'text-[11px] lg:text-xs leading-tight';
  }
  if (slotCount === 3) {
    if (len >= 16) return 'text-[11px] sm:text-xs leading-tight';
    return 'text-xs sm:text-sm leading-tight';
  }
  if (slotCount === 2) {
    if (len >= 16) return 'text-xs sm:text-sm';
    return 'text-xs sm:text-sm lg:text-base';
  }
  if (len >= 16) return 'text-xs sm:text-sm lg:text-base';
  if (len >= 11) return 'text-sm sm:text-base lg:text-lg';
  return 'text-base sm:text-lg lg:text-xl';
}

function getRowNameClass(name: string, slotCount: WinnerSlotCount): string {
  const len = name.trim().length;
  if (slotCount >= 4) {
    if (len >= 8) return 'text-sm sm:text-base lg:text-lg';
    return 'text-base sm:text-lg lg:text-xl';
  }
  if (slotCount === 3) {
    if (len >= 8) return 'text-base sm:text-lg lg:text-xl';
    return 'text-lg sm:text-xl lg:text-2xl';
  }
  if (slotCount === 2) {
    if (len >= 8) return 'text-lg sm:text-xl lg:text-2xl';
    return 'text-xl sm:text-2xl lg:text-[1.85rem]';
  }
  if (len >= 9) return 'text-xl sm:text-2xl lg:text-3xl';
  if (len >= 6) return 'text-2xl sm:text-3xl lg:text-4xl';
  return 'text-3xl sm:text-4xl lg:text-[2.85rem]';
}

export const SlotMachineReel = forwardRef<SlotMachineReelHandle, SlotMachineReelProps>(
  function SlotMachineReel({ phase, isFinalSlowdown, slotCount = 1 }, ref) {
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
    const deptRefs = useRef<(HTMLDivElement | null)[]>([]);
    const nameRefs = useRef<(HTMLDivElement | null)[]>([]);
    const lastSlotItemIdxRef = useRef<number[]>([-1, -1, -1, -1, -1]);
    const lastSlotFilterRef = useRef<string[]>(['', '', '', '', '']);
    const lastCenterIdRef = useRef<string>('');
    const slotCountRef = useRef<WinnerSlotCount>(slotCount);
    slotCountRef.current = slotCount;

    useImperativeHandle(
      ref,
      () => ({
        reset: () => {
          lastSlotItemIdxRef.current = [-1, -1, -1, -1, -1];
          lastSlotFilterRef.current = ['', '', '', '', ''];
          lastCenterIdRef.current = '';
          if (viewportRef.current) {
            viewportRef.current.removeAttribute('data-center-id');
            viewportRef.current.removeAttribute('data-center-name');
          }
          for (let i = 0; i < POOL_OFFSETS.length; i++) {
            const rowEl = rowRefs.current[i];
            const deptEl = deptRefs.current[i];
            const nameEl = nameRefs.current[i];
            if (rowEl) {
              rowEl.style.transform = 'translate3d(0, 0px, 0) scale(1)';
              rowEl.style.opacity = '0';
              rowEl.style.filter = 'none';
            }
            if (deptEl) deptEl.textContent = '';
            if (nameEl) nameEl.textContent = '';
          }
        },
        renderFrame: (plan: SlotReelPlan, state: SlotReelState) => {
          const viewport = viewportRef.current;
          if (!viewport) return;

          const count = slotCountRef.current;
          const fallbackHeight = count === 1 ? 312 : count === 2 ? 172 : count === 3 ? 124 : 92;
          const height = viewport.clientHeight || fallbackHeight;
          const stepPx =
            count === 1
              ? Math.max(82, Math.round(height * 0.34))
              : count === 2
                ? Math.max(52, Math.round(height * 0.35))
                : count === 3
                  ? Math.max(40, Math.round(height * 0.36))
                  : Math.max(30, Math.round(height * 0.38));
          const baseIndex = Math.floor(state.position);
          const frac = state.position - baseIndex;

          const centerCandidate = plan.items[state.centerIndex];
          if (centerCandidate && centerCandidate.id !== lastCenterIdRef.current) {
            lastCenterIdRef.current = centerCandidate.id;
            viewport.setAttribute('data-center-id', centerCandidate.id);
            viewport.setAttribute(
              'data-center-name',
              `${centerCandidate.department} / ${centerCandidate.name}`
            );
          }

          // Adjacent candidate exposure scales cleanly for compact multi-slot heights
          const neighborOpacity =
            count >= 4
              ? state.isFinalSlowdown || state.phase === 'DECELERATION'
                ? 0.42
                : 0.32
              : state.isFinalSlowdown || state.phase === 'DECELERATION'
                ? 0.38
                : 0.28;

          for (let slotIdx = 0; slotIdx < POOL_OFFSETS.length; slotIdx++) {
            const offset = POOL_OFFSETS[slotIdx];
            const rowEl = rowRefs.current[slotIdx];
            if (!rowEl) continue;

            const itemIdx = baseIndex + offset;
            const item: Participant | undefined = plan.items[itemIdx];

            if (!item) {
              rowEl.style.opacity = '0';
              continue;
            }

            if (lastSlotItemIdxRef.current[slotIdx] !== itemIdx) {
              lastSlotItemIdxRef.current[slotIdx] = itemIdx;
              const deptEl = deptRefs.current[slotIdx];
              const nameEl = nameRefs.current[slotIdx];
              if (deptEl) {
                deptEl.textContent = item.department;
                deptEl.className = `max-w-full truncate font-semibold tracking-tight text-[#B7E5FF] ${getRowDeptClass(
                  item.department,
                  count
                )}`;
              }
              if (nameEl) {
                nameEl.textContent = item.name;
                nameEl.className = `max-w-full break-words font-extrabold leading-[1.06] tracking-tight text-white ${getRowNameClass(
                  item.name,
                  count
                )}`;
              }
            }

            const distSteps = offset - frac;
            const absDist = Math.abs(distSteps);
            const yPx = distSteps * stepPx;
            const scale = Math.max(0.78, 1 - absDist * (count >= 4 ? 0.16 : 0.14));

            let opacity: number;
            if (absDist >= 1.65) {
              opacity = 0;
            } else if (absDist <= 0.12) {
              opacity = 1;
            } else if (absDist <= 1) {
              const t = (absDist - 0.12) / 0.88;
              opacity = 1 - t * (1 - neighborOpacity);
            } else {
              const t = (absDist - 1) / 0.65;
              opacity = neighborOpacity * Math.max(0, 1 - t);
            }

            const centerMotionBlur = state.motionBlurPx * 0.35;
            const neighborBlur =
              Math.min(1, absDist) * (count >= 4 ? 1.15 : 1.55) + state.motionBlurPx * 0.65;
            const rawBlurPx = absDist >= 1.45 ? 0 : absDist < 0.24 ? centerMotionBlur : neighborBlur;
            const quantizedBlur = Math.round(rawBlurPx * 4) / 4;
            const nextFilter = quantizedBlur > 0.1 ? `blur(${quantizedBlur.toFixed(2)}px)` : 'none';

            rowEl.setAttribute(
              'data-reel-role',
              absDist < 0.45 ? 'center' : distSteps < 0 ? 'prev' : 'next'
            );
            rowEl.style.transform = `translate3d(0, ${yPx.toFixed(2)}px, 0) scale(${scale.toFixed(
              3
            )})`;
            rowEl.style.opacity = opacity.toFixed(3);
            if (lastSlotFilterRef.current[slotIdx] !== nextFilter) {
              lastSlotFilterRef.current[slotIdx] = nextFilter;
              rowEl.style.filter = nextFilter;
            }
          }
        },
      }),
      []
    );

    const isSpinning = phase === 'ACTIVATION' || phase === 'SHUFFLE' || phase === 'DECELERATION';
    const strongRails = isFinalSlowdown || phase === 'DECELERATION';

    const containerHeightClass =
      slotCount === 1
        ? 'h-[232px] sm:h-[252px] md:h-[clamp(228px,34vh,330px)] rounded-2xl'
        : 'h-full w-full rounded-xl';

    const centerFrameSizeClass =
      slotCount === 1
        ? 'inset-x-3 h-[104px] sm:inset-x-4 sm:h-[114px] lg:h-[124px]'
        : slotCount === 2
          ? 'inset-x-3 h-[66px] sm:h-[74px] lg:h-[82px]'
          : slotCount === 3
            ? 'inset-x-3 h-[54px] sm:h-[58px] lg:h-[64px]'
            : 'inset-x-2.5 h-[44px] sm:h-[48px] lg:h-[52px]';

    const rowSizeClass =
      slotCount === 1
        ? 'inset-x-8 -mt-[50px] h-[100px] sm:inset-x-10 sm:-mt-[55px] sm:h-[110px] lg:-mt-[60px] lg:h-[120px]'
        : slotCount === 2
          ? 'inset-x-7 -mt-[34px] h-[68px] lg:-mt-[38px] lg:h-[76px]'
          : slotCount === 3
            ? 'inset-x-7 -mt-[28px] h-[56px] lg:-mt-[30px] lg:h-[60px]'
            : 'inset-x-6 -mt-[22px] h-[44px] lg:-mt-[24px] lg:h-[48px]';

    const maskGradient =
      slotCount >= 3
        ? 'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 12%, black 28%, black 72%, rgba(0,0,0,0.45) 88%, transparent 100%)'
        : 'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.45) 16%, black 32%, black 68%, rgba(0,0,0,0.45) 84%, transparent 100%)';

    return (
      <div
        ref={viewportRef}
        data-testid="winner-slot-reel"
        className={`relative mx-auto w-full overflow-hidden border border-[#39A5FF]/40 bg-gradient-to-b from-[#09214D]/92 via-[#123E80]/75 to-[#09214D]/92 shadow-[inset_0_0_28px_rgba(6,22,58,0.82)] ${containerHeightClass}`}
      >
        {/* Subtle vertical light flow sheen during active scroll */}
        {isSpinning && (
          <div
            aria-hidden="true"
            className="animate-light-drift pointer-events-none absolute inset-0 z-0"
            style={{
              background:
                'radial-gradient(ellipse 75% 42% at 50% 50%, rgba(57, 165, 255, 0.28), transparent 72%)',
            }}
          />
        )}

        {/* Center Selection Frame with Blue Neon Rails & Side Indicators */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 z-20 -translate-y-1/2 rounded-xl border transition-all duration-300 ${centerFrameSizeClass} ${
            strongRails
              ? 'border-[#B7E5FF]/85 bg-gradient-to-r from-[#246BFD]/16 via-[#39A5FF]/28 to-[#246BFD]/16 shadow-[0_0_28px_rgba(57,165,255,0.52),inset_0_0_16px_rgba(183,229,255,0.2)]'
              : 'border-[#39A5FF]/60 bg-gradient-to-r from-[#246BFD]/10 via-[#39A5FF]/18 to-[#246BFD]/10 shadow-[0_0_18px_rgba(36,107,253,0.34)]'
          }`}
        >
          <div className="absolute inset-x-4 top-0 h-[2px] bg-gradient-to-r from-transparent via-[#B7E5FF] to-transparent opacity-90" />
          <div className="absolute inset-x-4 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-[#B7E5FF] to-transparent opacity-90" />

          <div
            className={`absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold transition-colors sm:left-3 sm:text-xs ${
              strongRails ? 'text-[#B7E5FF]' : 'text-[#39A5FF]'
            }`}
          >
            ▶
          </div>
          <div
            className={`absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold transition-colors sm:right-3 sm:text-xs ${
              strongRails ? 'text-[#B7E5FF]' : 'text-[#39A5FF]'
            }`}
          >
            ◀
          </div>
        </div>

        {/* Masked Continuous Vertical Reel Track (5 recycled GPU-accelerated rows) */}
        <div
          className="relative z-10 h-full w-full"
          style={{
            WebkitMaskImage: maskGradient,
            maskImage: maskGradient,
          }}
        >
          {POOL_OFFSETS.map((offset, idx) => (
            <div
              key={offset}
              ref={(el) => {
                rowRefs.current[idx] = el;
              }}
              data-testid={`slot-reel-row-${idx}`}
              style={{
                opacity: 0,
                willChange: 'transform, opacity',
              }}
              className={`absolute top-1/2 flex flex-col items-center justify-center px-2 text-center ${rowSizeClass}`}
            >
              <div
                ref={(el) => {
                  deptRefs.current[idx] = el;
                }}
                className="max-w-full truncate text-xs font-semibold text-[#B7E5FF]"
              />
              <div
                ref={(el) => {
                  nameRefs.current[idx] = el;
                }}
                className="max-w-full break-words text-xl font-extrabold leading-[1.06] tracking-tight text-white"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }
);
