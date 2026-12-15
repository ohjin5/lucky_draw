import { useEffect, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Lock, Shield, Sparkles } from 'lucide-react';
import { validateRegistrationInput } from '../utils/drawLogic';
import { readSafeJsonResponse } from '../utils/adminApi';
import type { Participant } from '../types/luckyDraw';

const SESSION_REGISTRATION_KEY = 'festa_2026_registration_completed';

function readSessionRegistration(): 'live' | 'simulation' | null {
  try {
    const value = window.sessionStorage.getItem(SESSION_REGISTRATION_KEY);
    return value === 'live' || value === 'simulation' ? value : null;
  } catch {
    return null;
  }
}

interface PublicConfig {
  registrationClosed: boolean;
  retentionPeriodText: string;
  consentPurposeText: string;
  consentItemsText: string;
  consentRefusalNotice: string;
  appsScriptSecretConfigured: boolean;
}

interface RegistrationViewProps {
  onOpenAdmin: () => void;
}

export function RegistrationView({ onOpenAdmin }: RegistrationViewProps) {
  const [config, setConfig] = useState<PublicConfig>({
    registrationClosed: false,
    retentionPeriodText: '행사 종료 및 경품 수령 확인 완료 후 30일 이내 파기',
    consentPurposeText: '2026 정보보호 페스타 행운권 추첨 진행 및 경품 지급 대상자 확인',
    consentItemsText: '소속 부서, 성명',
    consentRefusalNotice:
      '개인정보 수집·이용에 동의하지 않으실 수 있으나, 미동의 시 행운권 추첨 참여가 제한됩니다.',
    appsScriptSecretConfigured: true,
  });
  const [department, setDepartment] = useState('');
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [simulationPreview, setSimulationPreview] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const submitLock = useRef(false);
  const [sessionRegistration, setSessionRegistration] = useState(readSessionRegistration);
  const [errorMessage, setErrorMessage] = useState('');
  const [registeredInfo, setRegisteredInfo] = useState<{
    participant: Participant;
    isSimulation: boolean;
  } | null>(null);

  useEffect(() => {
    fetch('/api/config/public')
      .then((res) => readSafeJsonResponse<PublicConfig>(res))
      .then((parsed) => {
        if (!parsed.ok || !parsed.isJson || !parsed.data) return;
        setConfig(parsed.data);
        if (!parsed.data.appsScriptSecretConfigured) {
          setSimulationPreview(true);
        }
      })
      .catch(() => {
        // Keep default public text if config fetch fails briefly
      });
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || submitLock.current || registeredInfo || sessionRegistration) return;
    const previous = readSessionRegistration();
    if (previous) {
      setSessionRegistration(previous);
      return;
    }
    setErrorMessage('');

    const validation = validateRegistrationInput({
      department,
      name,
      agreed,
    });

    if (!validation.valid) {
      setErrorMessage(validation.error || '입력 정보를 확인해 주세요.');
      return;
    }

    submitLock.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({
          department: validation.department,
          name: validation.name,
          agreed: true,
          website: honeypot,
          simulationMode: !config.appsScriptSecretConfigured && simulationPreview,
        }),
      });

      const parsed = await readSafeJsonResponse<{
        success?: boolean;
        code?: string;
        mode?: string;
        message?: string;
        participant?: Participant;
      }>(res);
      const data = parsed.data;

      if (!res.ok || !parsed.isJson || !data || !data.success) {
        if (data?.code === 'DUPLICATE') {
          setErrorMessage('이미 등록된 참가자입니다.');
        } else {
          setErrorMessage(
            data?.message || '등록 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.'
          );
        }
        return;
      }

      const registrationMode = data.mode === 'simulation' ? 'simulation' : 'live';
      try {
        window.sessionStorage.setItem(SESSION_REGISTRATION_KEY, registrationMode);
      } catch {
        // Keep the current view locked even if browser storage is unavailable.
      }
      setSessionRegistration(registrationMode);
      setRegisteredInfo({
        participant: data.participant || {
          id: 'REG',
          number: 0,
          department: validation.department,
          name: validation.name,
          timestamp: new Date().toISOString(),
        },
        isSimulation: data.mode === 'simulation',
      });
    } catch {
      setErrorMessage('등록 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.');
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="relative z-10 flex min-h-screen flex-col">
      {/* Top Bar: Clean 2-zone alignment */}
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 py-4 sm:gap-6 sm:px-8 sm:py-5">
        <a
          href="/"
          className="font-display min-w-0 truncate text-[11px] font-bold tracking-wider text-white sm:text-base"
        >
          2026 INFORMATION SECURITY FESTA
        </a>

        <button
          type="button"
          onClick={onOpenAdmin}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#39A5FF]/30 bg-[#0A2345]/80 px-3 py-2 text-[11px] font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:bg-[#246BFD]/25 hover:text-white whitespace-nowrap shrink-0 sm:min-h-[44px] sm:gap-2 sm:px-4 sm:text-sm focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
        >
          <Lock className="h-3.5 w-3.5 text-[#39A5FF] sm:h-4 sm:w-4" />
          <span>관리자 추첨 모드</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-5 pb-12 pt-4 sm:px-8">
        <div className="grid w-full grid-cols-1 items-stretch gap-8 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
          {/* Left Hero Lockup */}
          <section className="flex flex-col justify-center text-center lg:text-left">
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-[#39A5FF]/30 bg-[#246BFD]/15 text-[#39A5FF] lg:mx-0">
              <Shield className="h-7 w-7" />
            </div>

            <h1 className="font-display text-balance text-5xl font-extrabold tracking-tight text-white sm:text-6xl lg:text-[68px] lg:leading-[1.05]">
              LUCKY DRAW
            </h1>

            <p className="mt-4 text-lg font-medium text-[#B7E5FF] sm:text-2xl">
              &ldquo;행운의 주인공이 되어보세요!&rdquo;
            </p>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-[#B7E5FF]/75 lg:justify-start">
              <span>2026 정보보호 페스타</span>
              <span aria-hidden="true">·</span>
              <span>임직원 현장 행운권 등록</span>
              <span aria-hidden="true">·</span>
              <span>실시간 DIGITAL NAME SHUFFLE 추첨</span>
            </div>

            <div className="mt-8 hidden border-t border-[#39A5FF]/15 pt-6 text-sm leading-relaxed text-slate-300/80 lg:block">
              <p>
                소속 부서와 성명을 입력하여 행운권 등록을 완료해 주세요. 등록된 정보는
                행사 종료 후 경품 지급 확인을 거쳐 안전하게 파기됩니다.
              </p>
            </div>
          </section>

          {/* Right Glassmorphic Registration Card */}
          <section className="flex items-center justify-center">
            <div className="glass-panel w-full max-w-lg rounded-2xl p-6 sm:p-8">
              {sessionRegistration && !registeredInfo ? (
                <div className="py-8 text-center" role="status">
                  <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#246BFD]/25 text-[#39A5FF] ring-1 ring-[#39A5FF]/50">
                    <CheckCircle2 className="h-9 w-9" />
                  </div>
                  <h2 className="text-2xl font-bold text-white">행운권 등록 완료!</h2>
                  <p className="mt-3 text-sm leading-relaxed text-[#B7E5FF]">
                    현재 브라우저 세션에서 이미 등록을 완료하셨습니다. 행운권은 세션당 한 번만 등록할 수 있습니다.
                  </p>
                  {sessionRegistration === 'simulation' && (
                    <p className="mt-3 text-xs text-amber-200/90">시뮬레이션 등록이며 실제 행운권 등록은 아닙니다.</p>
                  )}
                  <p className="mt-5 text-sm font-medium text-[#B7E5FF]">행운의 주인공이 되시길 바랍니다!</p>
                </div>
              ) : config.registrationClosed && !registeredInfo ? (
                <div className="py-8 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300">
                    <AlertCircle className="h-7 w-7" />
                  </div>
                  <h2 className="text-xl font-bold text-white">참가 등록이 마감되었습니다</h2>
                  <p className="mt-2 text-sm text-[#B7E5FF]/80">
                    잠시 후 진행되는 2026 정보보호 페스타 행운권 추첨을 기대해 주세요.
                  </p>
                </div>
              ) : registeredInfo ? (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.25 }}
                  className="relative overflow-hidden py-4 text-center"
                >
                  {/* Decorative confirmation particles */}
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                    {[...Array(10)].map((_, i) => (
                      <motion.span
                        key={i}
                        initial={{ opacity: 0, y: 12, scale: 0.5 }}
                        animate={{
                          opacity: [0, 0.9, 0],
                          y: [-10, -56 - (i % 3) * 18],
                          x: (i - 4.5) * 26,
                          scale: [0.6, 1.1, 0.4],
                        }}
                        transition={{ duration: 1.5, delay: i * 0.05 }}
                        className="absolute left-1/2 top-14 h-2 w-2 rounded-full bg-[#39A5FF]"
                      />
                    ))}
                  </div>

                  <motion.div
                    initial={{ scale: 0.6 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                    className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-[#246BFD]/25 text-[#39A5FF] ring-1 ring-[#39A5FF]/50"
                  >
                    <CheckCircle2 className="h-9 w-9" />
                  </motion.div>

                  <h2 className="text-2xl font-bold text-white">행운권 등록 완료!</h2>
                  <p className="mt-2 text-sm text-[#B7E5FF]">
                    2026 정보보호 페스타에 참여해 주셔서 감사합니다.
                  </p>

                  <div className="mt-6 rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/65 px-5 py-4">
                    <div className="text-xs text-[#B7E5FF]/70">등록 참가자 정보</div>
                    <div className="mt-1.5 text-lg font-bold text-white">
                      {registeredInfo.participant.department}{' '}
                      <span className="text-[#39A5FF]">·</span>{' '}
                      {registeredInfo.participant.name}
                    </div>
                  </div>

                  <p className="mt-5 flex items-center justify-center gap-1.5 text-sm font-medium text-[#B7E5FF]">
                    <Sparkles className="h-4 w-4 text-[#39A5FF]" />
                    <span>행운의 주인공이 되시길 바랍니다!</span>
                  </p>

                  {registeredInfo.isSimulation && (
                    <p className="mt-3 text-xs text-amber-200/90">
                      안내: 현재 시뮬레이션 체험 모드로 등록되었습니다 (Google Forms 미전송).
                    </p>
                  )}

                </motion.div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="space-y-5">
                  <div>
                    <h2 className="text-lg font-bold text-white">참가자 등록</h2>
                    <p className="mt-1 text-xs text-[#B7E5FF]/75">
                      소속 부서와 성명을 정확히 입력해 주세요.
                    </p>
                  </div>

                  {!config.appsScriptSecretConfigured && (
                    <div className="rounded-xl border border-amber-400/30 bg-amber-950/35 px-4 py-3 text-xs leading-relaxed text-amber-100">
                      <div className="font-semibold text-amber-200">
                        시뮬레이션 미리보기 모드 안내
                      </div>
                      <p className="mt-1">
                        서버에 <span className="font-mono">LUCKY_DRAW_API_SECRET</span>이 아직
                        설정되지 않아 Google Forms 실제 제출 대신 시뮬레이션 등록으로 동작합니다.
                      </p>
                    </div>
                  )}

                  {/* Honeypot field for automated bot protection */}
                  <div className="hidden" aria-hidden="true">
                    <label htmlFor="website-hp">Website</label>
                    <input
                      id="website-hp"
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={honeypot}
                      onChange={(e) => setHoneypot(e.target.value)}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="dept-input"
                      className="mb-1.5 block text-sm font-medium text-[#B7E5FF]"
                    >
                      소속 부서 <span className="text-[#39A5FF]">*</span>
                    </label>
                    <input
                      id="dept-input"
                      type="text"
                      required
                      maxLength={60}
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      placeholder="예: 정보보호팀, 인사팀, 간호행정교육팀"
                      className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/80 px-4 text-base text-white placeholder:text-slate-400/80 transition-all focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/35"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="name-input"
                      className="mb-1.5 block text-sm font-medium text-[#B7E5FF]"
                    >
                      이름 <span className="text-[#39A5FF]">*</span>
                    </label>
                    <input
                      id="name-input"
                      type="text"
                      required
                      maxLength={40}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="예: 홍길동"
                      className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/80 px-4 text-base text-white placeholder:text-slate-400/80 transition-all focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/35"
                    />
                  </div>

                  {/* Privacy Consent Box */}
                  <div className="rounded-xl border border-[#39A5FF]/18 bg-[#06152E]/55 p-4 text-xs leading-relaxed text-[#B7E5FF]/80">
                    <div className="font-semibold text-white">개인정보 수집·이용 안내</div>
                    <ul className="mt-2 space-y-1">
                      <li>· 수집 목적: {config.consentPurposeText}</li>
                      <li>· 수집 항목: {config.consentItemsText}</li>
                      <li>· 보유 기간: {config.retentionPeriodText}</li>
                    </ul>
                    <p className="mt-2 text-slate-300/80">{config.consentRefusalNotice}</p>

                    <label
                      htmlFor="agree-check"
                      className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-[#39A5FF]/20 bg-[#0A2345]/60 px-3 py-2 text-sm font-medium text-white transition-colors hover:border-[#39A5FF]/50"
                    >
                      <input
                        id="agree-check"
                        type="checkbox"
                        checked={agreed}
                        onChange={(e) => setAgreed(e.target.checked)}
                        className="h-5 w-5 rounded border-[#39A5FF]/50 bg-[#06152E] accent-[#246BFD]"
                      />
                      <span>개인정보 수집·이용에 동의합니다 (필수)</span>
                    </label>
                  </div>

                  {errorMessage && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-950/55 px-4 py-3 text-sm text-rose-100"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                      <span>{errorMessage}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex w-full min-h-[52px] items-center justify-center rounded-xl bg-[#246BFD] px-6 py-3.5 text-base font-bold text-white shadow-[0_12px_30px_-8px_rgba(36,107,253,0.75)] transition-all hover:bg-[#39A5FF] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-white"
                  >
                    {submitting ? '등록 처리 중...' : '행운권 등록하기'}
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
