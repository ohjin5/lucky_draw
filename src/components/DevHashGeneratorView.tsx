import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  generateBcrypt12Hash,
  validateNewAdminPassword,
  verifyBcryptHashMatch,
} from '../utils/devHashTool';

interface DevHashGeneratorViewProps {
  onBack: () => void;
}

export function DevHashGeneratorView({ onBack }: DevHashGeneratorViewProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [generatedHash, setGeneratedHash] = useState('');
  const [verifiedLocally, setVerifiedLocally] = useState(false);
  const [copied, setCopied] = useState(false);

  // Clear sensitive input state on unmount
  useEffect(() => {
    return () => {
      setPassword('');
      setConfirmPassword('');
      setGeneratedHash('');
      setVerifiedLocally(false);
    };
  }, []);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (generating) return;

    setError('');
    setCopied(false);
    setVerifiedLocally(false);

    const check = validateNewAdminPassword(password, confirmPassword);
    if (!check.valid) {
      setError(check.error || '비밀번호를 확인해 주세요.');
      return;
    }

    setGenerating(true);
    try {
      const hash = await generateBcrypt12Hash(password);
      const matched = await verifyBcryptHashMatch(password, hash);
      if (!matched) {
        setError('생성된 해시 검증에 실패했습니다. 다시 시도해 주세요.');
        setGeneratedHash('');
        return;
      }
      setGeneratedHash(hash);
      setVerifiedLocally(true);
    } catch {
      setError('브라우저에서 해시를 생성하는 중 오류가 발생했습니다.');
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!generatedHash) return;
    setError('');

    let succeeded = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(generatedHash);
        succeeded = true;
      } catch {
        succeeded = false;
      }
    }

    if (!succeeded) {
      const inputEl = document.getElementById('generated-hash-output') as HTMLInputElement | null;
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
        inputEl.setSelectionRange(0, generatedHash.length);
      }
      try {
        succeeded = document.execCommand('copy');
      } catch {
        succeeded = false;
      }
    }

    if (!succeeded) {
      const el = document.createElement('textarea');
      el.value = generatedHash;
      el.setAttribute('readonly', 'true');
      el.style.position = 'fixed';
      el.style.left = '0';
      el.style.top = '0';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.focus();
      el.select();
      try {
        succeeded = document.execCommand('copy');
      } catch {
        succeeded = false;
      } finally {
        document.body.removeChild(el);
      }
    }

    if (succeeded) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } else {
      setError('클립보드 자동 복사가 제한되었습니다. 선택된 해시값을 Ctrl+C로 복사해 주세요.');
    }
  };

  const handleReset = () => {
    setPassword('');
    setConfirmPassword('');
    setGeneratedHash('');
    setVerifiedLocally(false);
    setCopied(false);
    setError('');
  };

  return (
    <div className="relative z-10 flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[#39A5FF]/30 bg-[#0A2345]/80 px-4 py-2 text-sm font-semibold text-[#B7E5FF] transition-colors hover:border-[#39A5FF] hover:bg-[#246BFD]/25 hover:text-white focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
        >
          <ArrowLeft className="h-4 w-4 text-[#39A5FF]" />
          <span>돌아가기</span>
        </button>

        <span className="rounded-lg border border-amber-400/35 bg-amber-950/45 px-3 py-1.5 text-xs font-semibold text-amber-200">
          AI Studio 개발 환경 전용 (운영 빌드 미포함)
        </span>
      </header>

      <main className="mx-auto flex w-full max-w-4xl flex-1 items-center px-5 pb-12 pt-2 sm:px-8">
        <div className="glass-panel w-full rounded-2xl p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#246BFD]/20 text-[#39A5FF]">
              <KeyRound className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white sm:text-2xl">
                일회용 관리자 비밀번호 해시 생성기
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[#B7E5FF]/85">
                서버(<code className="font-mono text-[#7CCBFF]">server/auth.ts</code>)와 동일한{' '}
                <strong className="text-white">bcrypt (cost 12, $2b$12$...)</strong> 알고리즘으로
                브라우저 내부에서만 해시값을 생성합니다. 입력값과 생성된 해시는 외부 서버나 Google
                Sheets로 전송되지 않습니다.
              </p>
            </div>
          </div>

          <form onSubmit={handleGenerate} className="mt-6 space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="dev-new-admin-password"
                  className="mb-1.5 block text-sm font-medium text-[#B7E5FF]"
                >
                  새 관리자 비밀번호 (6~100자)
                </label>
                <div className="relative">
                  <input
                    id="dev-new-admin-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="새 비밀번호 입력"
                    className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/85 pl-4 pr-11 text-base text-white placeholder:text-slate-400 focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/30"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? '비밀번호 숨기기' : '비밀번호 보기'}
                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#B7E5FF]/75 hover:bg-white/10 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="dev-confirm-admin-password"
                  className="mb-1.5 block text-sm font-medium text-[#B7E5FF]"
                >
                  새 관리자 비밀번호 확인
                </label>
                <input
                  id="dev-confirm-admin-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="비밀번호 다시 입력"
                  className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/85 px-4 text-base text-white placeholder:text-slate-400 focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/30"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-400/35 bg-rose-950/55 px-4 py-3 text-sm text-rose-100"
              >
                {error}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="submit"
                disabled={generating}
                data-testid="dev-generate-hash-btn"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl bg-[#246BFD] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#39A5FF] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-white"
              >
                {generating ? '해시 생성 중...' : 'ADMIN_PASSWORD_HASH 생성하기'}
              </button>

              {(password || confirmPassword || generatedHash) && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 py-3 text-sm font-medium text-[#B7E5FF] transition-colors hover:bg-white/10 hover:text-white"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>입력 지우기</span>
                </button>
              )}
            </div>
          </form>

          {generatedHash && (
            <section
              aria-live="polite"
              data-testid="dev-hash-result"
              className="mt-6 rounded-2xl border border-emerald-400/35 bg-[#061A33]/90 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                  <ShieldCheck className="h-4 w-4" />
                  <span>
                    {verifiedLocally
                      ? '해시 생성 및 서버 형식($2b$12$...) 일치 검증 완료'
                      : '해시 생성 완료'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleCopy}
                  data-testid="dev-copy-hash-btn"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#39A5FF]/40 bg-[#246BFD]/25 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#246BFD]/45 focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-300" />
                      <span>복사 완료</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-[#7CCBFF]" />
                      <span>해시값 복사</span>
                    </>
                  )}
                </button>
              </div>

              <label htmlFor="generated-hash-output" className="sr-only">
                생성된 ADMIN_PASSWORD_HASH 값
              </label>
              <input
                id="generated-hash-output"
                data-testid="dev-generated-hash-input"
                type="text"
                readOnly
                value={generatedHash}
                onFocus={(e) => e.currentTarget.select()}
                className="mt-3 w-full rounded-xl border border-[#39A5FF]/30 bg-[#030D1E] px-4 py-3 font-mono text-xs text-emerald-200 select-all focus:border-[#39A5FF] focus:outline-none sm:text-sm"
              />

              <ol className="mt-4 space-y-1.5 text-xs leading-relaxed text-[#B7E5FF]/85">
                <li>
                  1. 위 <strong className="text-white">해시값 복사</strong> 버튼을 눌러{' '}
                  <code className="font-mono text-emerald-200">$2b$12$...</code> 전체를 복사합니다
                  (앞뒤 따옴표 제외).
                </li>
                <li>
                  2. AI Studio의 <strong className="text-white">Secrets (환경변수)</strong>에서{' '}
                  <code className="font-mono text-white">ADMIN_PASSWORD_HASH</code> 항목을 찾아
                  기존 평문 대신 복사한 해시값으로 교체 저장합니다.
                </li>
                <li>
                  3. Preview를 새로고침한 뒤{' '}
                  <strong className="text-white">[관리자 추첨 모드]</strong>에서 방금 입력한 새
                  비밀번호로 로그인합니다.
                </li>
              </ol>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
