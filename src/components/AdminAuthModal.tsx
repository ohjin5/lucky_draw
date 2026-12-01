import { useEffect, useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import { adminFetch, readSafeJsonResponse } from '../utils/adminApi';
import type { AuthSessionState } from '../types/luckyDraw';

interface AdminAuthModalProps {
  open: boolean;
  authState: AuthSessionState;
  onClose: () => void;
  onSuccess: (sessionToken?: string) => Promise<void>;
  onRefreshAuth?: () => Promise<AuthSessionState | void>;
  onSwitchToLogin?: () => void;
  onOpenDevHashTool?: () => void;
}

export function AdminAuthModal({
  open,
  authState,
  onClose,
  onSuccess,
  onRefreshAuth,
  onSwitchToLogin,
  onOpenDevHashTool,
}: AdminAuthModalProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) {
      setPassword('');
      setConfirmPassword('');
      setError('');
      setNotice('');
      return;
    }
    void onRefreshAuth?.();
  }, [open, onRefreshAuth]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isFirstRun =
    authState.needsFirstRunSetup &&
    !authState.envRequired &&
    authState.authSource === 'unconfigured';

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    if (!password) {
      setError('비밀번호를 입력해 주세요.');
      return;
    }

    if (isFirstRun) {
      if (password.length < 6) {
        setError('초기 관리자 비밀번호는 6자 이상으로 설정해 주세요.');
        return;
      }
      if (password !== confirmPassword) {
        setError('비밀번호 확인이 일치하지 않습니다.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = isFirstRun ? '/api/admin/auth/claim' : '/api/admin/auth/login';
      const res = await adminFetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ password }),
      });
      const parsed = await readSafeJsonResponse<{
        success?: boolean;
        authenticated?: boolean;
        needsFirstRunSetup?: boolean;
        code?: string;
        message?: string;
        sessionToken?: string;
      }>(res);

      if (!parsed.isJson || !parsed.data) {
        setError('관리자 인증 서버에 연결할 수 없습니다.');
        return;
      }

      if (
        isFirstRun &&
        (parsed.data.code === 'ALREADY_CONFIGURED' ||
          parsed.data.code === 'SERVER_ENV_REQUIRED' ||
          parsed.data.needsFirstRunSetup === false ||
          res.status === 409)
      ) {
        setConfirmPassword('');
        onSwitchToLogin?.();
        void onRefreshAuth?.();
        setNotice(
          parsed.data.message ||
            '이미 관리자 비밀번호가 설정되어 있어 일반 로그인 화면으로 전환했습니다.'
        );
        return;
      }

      if (!res.ok || !parsed.data.success) {
        setError(parsed.data.message || '관리자 인증에 실패했습니다.');
        return;
      }

      await onSuccess(parsed.data.sessionToken);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : '관리자 인증 서버에 연결할 수 없습니다.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-auth-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#020A18]/88 p-4"
    >
      <div className="glass-panel relative w-full max-w-md rounded-2xl p-6 sm:p-8">
        <button
          type="button"
          onClick={onClose}
          aria-label="관리자 로그인 닫기"
          className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-xl text-[#B7E5FF]/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-[#39A5FF]"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-[#246BFD]/20 text-[#39A5FF]">
          {isFirstRun ? <ShieldCheck className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
        </div>

        <h2 id="admin-auth-title" className="text-xl font-bold text-white">
          {isFirstRun ? '초기 관리자 비밀번호 설정' : '관리자 추첨 모드 로그인'}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#B7E5FF]/80">
          {isFirstRun
            ? '서버 환경변수에 관리자 비밀번호가 설정되지 않았습니다. 운영에 사용할 초기 비밀번호를 설정하면 안전하게 해시 처리되어 즉시 활성화됩니다.'
            : '행운권 추첨 및 참가자 명단 관리를 위해 관리자 비밀번호를 입력해 주세요.'}
        </p>

        {!isFirstRun && authState.authSource === 'invalid_config' && (
          <div
            role="alert"
            data-testid="auth-invalid-config-banner"
            className="mt-4 rounded-xl border border-rose-400/40 bg-rose-950/55 px-4 py-3 text-xs leading-relaxed text-rose-100"
          >
            <strong className="font-semibold text-white">해시 설정 확인 필요:</strong>{' '}
            현재 <code className="font-mono">ADMIN_PASSWORD_HASH</code>에 해시 형식이 아닌 값이 들어 있어 로그인할 수 없습니다.
          </div>
        )}

        {!isFirstRun && authState.envRequired && (
          <div
            role="status"
            className="mt-4 rounded-xl border border-amber-400/35 bg-amber-950/45 px-4 py-3 text-xs leading-relaxed text-amber-100"
          >
            Vercel 서버 환경변수(<code className="font-mono">ADMIN_PASSWORD_HASH</code> 또는{' '}
            <code className="font-mono">ADMIN_PASSCODE</code>)가 아직 등록되지 않았습니다.
            Vercel Dashboard → Settings → Environment Variables에 등록 후 재배포해 주세요.
          </div>
        )}

        {!isFirstRun && authState.authMethod === 'passcode' && (
          <div
            role="status"
            data-testid="auth-passcode-fallback-notice"
            className="mt-4 rounded-xl border border-[#39A5FF]/30 bg-[#0A2345]/75 px-4 py-2.5 text-xs leading-relaxed text-[#B7E5FF]/90"
          >
            현재 임시 호환 방식(<code className="font-mono">ADMIN_PASSCODE</code>)으로 인증 중입니다.
            해시 전환이 완료되면 <code className="font-mono">ADMIN_PASSWORD_HASH</code>가 우선 적용됩니다.
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="admin-password-input" className="mb-1.5 block text-sm font-medium text-[#B7E5FF]">
              {isFirstRun ? '새 관리자 비밀번호 (6자 이상)' : '관리자 비밀번호'}
            </label>
            <input
              id="admin-password-input"
              type="password"
              autoFocus
              autoComplete={isFirstRun ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호 입력"
              className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/80 px-4 text-base text-white placeholder:text-slate-400 transition-all focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/30"
            />
          </div>

          {isFirstRun && (
            <div>
              <label
                htmlFor="admin-password-confirm"
                className="mb-1.5 block text-sm font-medium text-[#B7E5FF]"
              >
                비밀번호 확인
              </label>
              <input
                id="admin-password-confirm"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="비밀번호 다시 입력"
                className="w-full min-h-[48px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E]/80 px-4 text-base text-white placeholder:text-slate-400 transition-all focus:border-[#39A5FF] focus:outline-none focus:ring-2 focus:ring-[#39A5FF]/30"
              />
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="rounded-xl border border-[#39A5FF]/40 bg-[#246BFD]/20 px-4 py-3 text-sm text-[#B7E5FF]"
            >
              {notice}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-400/30 bg-rose-950/50 px-4 py-3 text-sm text-rose-200"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="mt-2 flex w-full min-h-[48px] items-center justify-center rounded-xl bg-[#246BFD] px-5 py-3 text-sm font-semibold text-white transition-all hover:bg-[#39A5FF] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-white"
          >
            {loading
              ? '인증 확인 중...'
              : isFirstRun
                ? '관리자 비밀번호 설정 후 입장'
                : '관리자 모드 입장'}
          </button>
        </form>

        {import.meta.env.DEV && __IS_DEV_SERVER__ && onOpenDevHashTool && (
          <div className="mt-5 border-t border-white/10 pt-4 text-center">
            <button
              type="button"
              onClick={onOpenDevHashTool}
              data-testid="open-dev-hash-tool-btn"
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-amber-400/35 bg-amber-950/35 px-3.5 py-2 text-xs font-medium text-amber-200 transition-colors hover:border-amber-300/60 hover:bg-amber-900/45 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-300"
            >
              개발 환경 전용: ADMIN_PASSWORD_HASH 해시 생성기 열기 →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
