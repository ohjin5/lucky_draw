import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AmbientParticles } from './components/AmbientParticles';
import type { AdminTab } from './components/AdminDashboardView';
import { RegistrationView } from './components/RegistrationView';

const AdminAuthModal = lazy(() =>
  import('./components/AdminAuthModal').then((m) => ({ default: m.AdminAuthModal }))
);
const AdminDashboardView = lazy(() =>
  import('./components/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }))
);
const DigitalNameShuffleArena = lazy(() =>
  import('./components/DigitalNameShuffleArena').then((m) => ({
    default: m.DigitalNameShuffleArena,
  }))
);
const LottoArena = lazy(() => import('./components/LottoArena'));
const QrCodeModal = lazy(() =>
  import('./components/QrCodeModal').then((m) => ({ default: m.QrCodeModal }))
);
const DevHashGeneratorView =
  import.meta.env.DEV && __IS_DEV_SERVER__
    ? lazy(() =>
        import('./components/DevHashGeneratorView').then((m) => ({
          default: m.DevHashGeneratorView,
        }))
      )
    : null;
import { adminFetch, readSafeJsonResponse, setAdminSessionToken } from './utils/adminApi';
import { DEFAULT_SETTINGS } from './utils/defaults';
import {
  createDefaultSimulationPrizes,
  executeBrowserSimulationDraw,
  generateSimulationParticipants,
  normalizeParticipants,
  normalizePrizes,
  reconcilePrizesWithWinners,
} from './utils/drawLogic';
import type {
  AppViewMode,
  AuthSessionState,
  DrawHistoryItem,
  DrawStatusResponse,
  EventSettings,
  OperationMode,
  Participant,
  ParticipantsResponse,
  Prize,
  SystemCapabilities,
  WinnerRecord,
} from './types/luckyDraw';

function resolvePathToView(pathname: string): AppViewMode {
  if (pathname.startsWith('/draw')) return 'draw';
  if (pathname.startsWith('/admin')) return 'admin';
  return 'register';
}

function isDevHashPathname(pathname: string): boolean {
  return import.meta.env.DEV && __IS_DEV_SERVER__ && pathname.startsWith('/dev/hash');
}

export interface DrawExecutionResult {
  ok: boolean;
  message?: string;
  winnerRecord?: WinnerRecord;
  candidates?: Participant[];
}

export default function App() {
  const [requestedView, setRequestedView] = useState<AppViewMode>(() =>
    resolvePathToView(window.location.pathname)
  );
  const [adminTab, setAdminTab] = useState<AdminTab>('participants');
  const [authState, setAuthState] = useState<AuthSessionState>({
    authenticated: false,
    needsFirstRunSetup: false,
    authSource: 'unconfigured',
  });
  const [authChecked, setAuthChecked] = useState(false);
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [pendingTargetView, setPendingTargetView] = useState<AppViewMode>('draw');
  const [showQrModal, setShowQrModal] = useState(false);
  const [showDevHashTool, setShowDevHashTool] = useState<boolean>(() =>
    isDevHashPathname(window.location.pathname)
  );

  const [lotto, setLotto] = useState(false);
  const [mode, setMode] = useState<OperationMode>('simulation');
  const [modeInitialized, setModeInitialized] = useState(false);
  const [showLiveConfirmModal, setShowLiveConfirmModal] = useState(false);
  const [capabilities, setCapabilities] = useState<SystemCapabilities>({
    appsScriptUrlConfigured: true,
    appsScriptSecretConfigured: false,
    appsScriptReachable: false,
    appsScriptDrawSupported: false,
    appsScriptStatusText: '확인 중',
    authConfigured: false,
    needsFirstRunSetup: false,
    mode: 'simulation',
  });

  // Live Mode State (Google Sheets / Apps Script only)
  const [liveParticipants, setLiveParticipants] = useState<Participant[]>([]);
  const [liveStats, setLiveStats] = useState({
    totalResponses: 0,
    validCount: 0,
    duplicateCount: 0,
  });
  const [livePrizes, setLivePrizes] = useState<Prize[]>([]);
  const [liveWinners, setLiveWinners] = useState<WinnerRecord[]>([]);
  const [liveHistory, setLiveHistory] = useState<DrawHistoryItem[]>([]);
  const [liveSettings, setLiveSettings] = useState<EventSettings>(DEFAULT_SETTINGS);
  const [loadingLiveData, setLoadingLiveData] = useState(false);
  const [liveConnectionError, setLiveConnectionError] = useState('');
  const [liveDrawCounts, setLiveDrawCounts] = useState<{
    totalParticipants: number | null;
    availableCount: number | null;
    activeWinners: number | null;
    serverHealthy: boolean;
  }>({
    totalParticipants: null,
    availableCount: null,
    activeWinners: null,
    serverHealthy: true,
  });

  // Simulation Mode State (100% browser memory isolated — zero Apps Script / Sheets calls)
  const [simParticipantCount, setSimParticipantCount] = useState<number>(30);
  const [simParticipants, setSimParticipants] = useState<Participant[]>(() =>
    generateSimulationParticipants(30)
  );
  const [simPrizes, setSimPrizes] = useState<Prize[]>(() => createDefaultSimulationPrizes());
  const [simWinners, setSimWinners] = useState<WinnerRecord[]>([]);
  const [simHistory, setSimHistory] = useState<DrawHistoryItem[]>([]);
  const [simSettings, setSimSettings] = useState<EventSettings>(() => ({ ...DEFAULT_SETTINGS }));
  const simStateRef = useRef<{
    participants: Participant[];
    prizes: Prize[];
    winners: WinnerRecord[];
    history: DrawHistoryItem[];
    allowDuplicateWinners: boolean;
  }>({
    participants: simParticipants,
    prizes: simPrizes,
    winners: simWinners,
    history: simHistory,
    allowDuplicateWinners: simSettings.allowDuplicateWinners,
  });
  simStateRef.current = {
    participants: simParticipants,
    prizes: simPrizes,
    winners: simWinners,
    history: simHistory,
    allowDuplicateWinners: simSettings.allowDuplicateWinners,
  };
  const liveAbsentExcludedIdsRef = useRef<Set<string>>(new Set());

  // Ignore any legacy persisted operation mode in localStorage/sessionStorage on startup
  useEffect(() => {
    try {
      const legacyKeys = ['operationMode', 'luckyDrawMode', 'festa_operation_mode'];
      for (const key of legacyKeys) {
        window.localStorage.removeItem(key);
        window.sessionStorage.removeItem(key);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  // Persist confirmed live winner reveal only during active live session
  const [restoredWinner, setRestoredWinner] = useState<WinnerRecord | null>(() => {
    try {
      const raw = window.sessionStorage.getItem('festa_active_winner_reveal');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { mode?: OperationMode; winnerRecord?: WinnerRecord };
      if (parsed?.mode === 'live' && parsed.winnerRecord?.status === 'CONFIRMED') {
        return parsed.winnerRecord;
      }
    } catch {
      // Ignore storage errors
    }
    return null;
  });

  const persistActiveWinner = useCallback((targetMode: OperationMode, winner: WinnerRecord) => {
    if (targetMode !== 'live') return;
    try {
      window.sessionStorage.setItem(
        'festa_active_winner_reveal',
        JSON.stringify({ mode: targetMode, winnerRecord: winner })
      );
      setRestoredWinner(winner);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const clearPersistedWinner = useCallback(() => {
    try {
      window.sessionStorage.removeItem('festa_active_winner_reveal');
    } catch {
      // Ignore storage errors
    }
    setRestoredWinner(null);
  }, []);

  const navigate = useCallback((view: AppViewMode) => {
    const targetPath = view === 'draw' ? '/draw' : view === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setRequestedView(view);
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (import.meta.env.DEV && __IS_DEV_SERVER__) {
        setShowDevHashTool(isDevHashPathname(window.location.pathname));
      }
      setRequestedView(resolvePathToView(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const handleOpenDevHashTool = useCallback(() => {
    if (!import.meta.env.DEV || !__IS_DEV_SERVER__) return;
    setShowAuthModal(false);
    if (!window.location.pathname.startsWith('/dev/hash')) {
      window.history.pushState({}, '', '/dev/hash');
    }
    setShowDevHashTool(true);
  }, []);

  const handleCloseDevHashTool = useCallback(() => {
    if (!import.meta.env.DEV || !__IS_DEV_SERVER__) return;
    setShowDevHashTool(false);
    if (window.location.pathname.startsWith('/dev/hash')) {
      window.history.pushState({}, '', '/');
    }
    setRequestedView('register');
  }, []);

  const checkAuthStatus = useCallback(async (): Promise<
    AuthSessionState & { reachable?: boolean }
  > => {
    try {
      const res = await adminFetch('/api/admin/auth/status');
      const parsed = await readSafeJsonResponse<AuthSessionState>(res);
      if (!res.ok || !parsed.isJson || !parsed.data) {
        const fallback: AuthSessionState = {
          authenticated: false,
          needsFirstRunSetup: false,
          authSource: 'unconfigured',
        };
        setAuthState(fallback);
        return { ...fallback, reachable: false };
      }
      setAuthState(parsed.data);
      return { ...parsed.data, reachable: true };
    } catch {
      const fallback: AuthSessionState = {
        authenticated: false,
        needsFirstRunSetup: false,
        authSource: 'unconfigured',
      };
      setAuthState(fallback);
      return { ...fallback, reachable: false };
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

  // Prompt admin login automatically if user directly opens /draw or /admin while unauthenticated
  useEffect(() => {
    if (authChecked && (requestedView === 'draw' || requestedView === 'admin') && !authState.authenticated) {
      setPendingTargetView(requestedView);
      setShowAuthModal(true);
    }
  }, [authChecked, requestedView, authState.authenticated]);

  const loadLiveData = useCallback(async () => {
    if (!authState.authenticated) return;
    setLoadingLiveData(true);
    try {
      void adminFetch('/api/admin/status')
        .then(async (statusRes) => {
          const capParsed = await readSafeJsonResponse<SystemCapabilities>(statusRes);
          if (statusRes.ok && capParsed.isJson && capParsed.data) {
            setCapabilities(capParsed.data);
          }
        })
        .catch(() => {
          // ignore non-blocking status probe failure
        });

      const [pRes, dsRes, prRes, hRes, sRes] = await Promise.all([
        adminFetch('/api/admin/participants?mode=live'),
        adminFetch('/api/admin/draw/status?mode=live'),
        adminFetch('/api/admin/prizes'),
        adminFetch('/api/admin/draw/history?mode=live'),
        adminFetch('/api/admin/settings'),
      ]);

      if ([pRes, dsRes, prRes, hRes, sRes].some((r) => r.status === 401)) {
        setAdminSessionToken(null);
        setAuthState((s) => ({ ...s, authenticated: false }));
        setShowAuthModal(true);
        return;
      }

      const [pParsed, dsParsed, prParsed, hParsed, sParsed] = await Promise.all([
        readSafeJsonResponse<ParticipantsResponse>(pRes),
        readSafeJsonResponse<DrawStatusResponse>(dsRes),
        readSafeJsonResponse<{ prizes?: Prize[] }>(prRes),
        readSafeJsonResponse<{ winners?: WinnerRecord[]; history?: DrawHistoryItem[]; sheetsConnected?: boolean }>(hRes),
        readSafeJsonResponse<{ settings?: EventSettings }>(sRes),
      ]);

      let participantsFetchError = '';
      let fetchedParticipantsCount = 0;
      if (pRes.ok && pParsed.isJson && pParsed.data) {
        const pData = pParsed.data;
        if (pData.success === false) {
          setLiveParticipants([]);
          setLiveStats({ totalResponses: 0, validCount: 0, duplicateCount: 0 });
          participantsFetchError = pData.message || '참가자 데이터를 불러오지 못했습니다.';
        } else {
          const normalized = normalizeParticipants(pData.participants || []);
          fetchedParticipantsCount = pData.validCount || normalized.length;
          setLiveParticipants(normalized);
          setLiveStats({
            totalResponses: pData.totalResponses || normalized.length,
            validCount: fetchedParticipantsCount,
            duplicateCount: pData.duplicateCount || 0,
          });
        }
      } else {
        participantsFetchError =
          (pParsed.isJson && pParsed.data?.message) ||
          'Google Apps Script 참가자 명단 조회에 실패했습니다.';
        setLiveParticipants([]);
        setLiveStats({ totalResponses: 0, validCount: 0, duplicateCount: 0 });
      }

      let dsData: DrawStatusResponse | null = null;
      let dsError = '';
      if (dsRes.ok && dsParsed.isJson && dsParsed.data) {
        dsData = dsParsed.data;
        if (dsData.success === false) {
          dsError = dsData.message || '추첨 상태(drawStatus) 조회에 실패했습니다.';
        }
      } else {
        dsError =
          (dsParsed.isJson && dsParsed.data?.message) ||
          '추첨 서버(drawStatus)와 연결할 수 없습니다.';
      }

      let nextWinners: WinnerRecord[] = [];
      if (hRes.ok && hParsed.isJson && hParsed.data) {
        nextWinners = Array.isArray(hParsed.data.winners) ? hParsed.data.winners : [];
        setLiveHistory(Array.isArray(hParsed.data.history) ? hParsed.data.history : []);
      }

      if (dsData && Array.isArray(dsData.winners) && dsData.winners.length > 0) {
        nextWinners = dsData.winners;
      }
      setLiveWinners(nextWinners);
      setRestoredWinner((prev) => {
        if (!prev) return null;
        const matched = nextWinners.find(
          (w) => w.roundId === prev.roundId || (prev.requestId && w.requestId === prev.requestId)
        );
        if (matched && matched.status === 'INVALIDATED') {
          try {
            window.sessionStorage.removeItem('festa_active_winner_reveal');
          } catch {
            // ignore
          }
          return null;
        }
        return matched || prev;
      });

      if (dsData && Array.isArray(dsData.prizes) && dsData.prizes.length > 0) {
        setLivePrizes(reconcilePrizesWithWinners(normalizePrizes(dsData.prizes), nextWinners));
      } else if (prRes.ok && prParsed.isJson && prParsed.data) {
        setLivePrizes(
          reconcilePrizesWithWinners(normalizePrizes(prParsed.data.prizes || []), nextWinners)
        );
      }

      const serverTotal =
        typeof dsData?.totalParticipants === 'number'
          ? dsData.totalParticipants
          : typeof dsData?.validCount === 'number'
            ? dsData.validCount
            : fetchedParticipantsCount > 0
              ? fetchedParticipantsCount
              : null;

      const serverActive =
        typeof dsData?.activeWinners === 'number'
          ? dsData.activeWinners
          : typeof dsData?.activeWinnerCount === 'number'
            ? dsData.activeWinnerCount
            : nextWinners.filter((w) => w.status === 'CONFIRMED').length;

      const serverAvail =
        typeof dsData?.availableCount === 'number'
          ? dsData.availableCount
          : typeof dsData?.eligibleCount === 'number'
            ? dsData.eligibleCount
            : null;

      const hasServerStatus = Boolean(dsRes.ok && dsData?.success !== false);
      const effectiveError =
        dsError ||
        (!hRes.ok || !hParsed.data || hParsed.data.sheetsConnected === false ? '당첨 이력을 확인할 수 없습니다.' : '') ||
        (participantsFetchError && serverAvail === null ? participantsFetchError : '');

      setLiveConnectionError(effectiveError);
      setLiveDrawCounts({
        totalParticipants: serverTotal,
        availableCount: serverAvail,
        activeWinners: serverActive,
        serverHealthy: hasServerStatus && !effectiveError,
      });

      if (sRes.ok && sParsed.isJson && sParsed.data?.settings) {
        setLiveSettings({
          ...sParsed.data.settings,
          registrationClosed:
            typeof dsData?.registrationClosed === 'boolean'
              ? dsData.registrationClosed
              : sParsed.data.settings.registrationClosed,
        });
      }
    } catch {
      setLiveConnectionError('참가자 명단 서버와 연결할 수 없습니다.');
      setLiveDrawCounts((prev) => ({ ...prev, serverHealthy: false }));
    } finally {
      setLoadingLiveData(false);
    }
  }, [authState.authenticated]);

  // Always initialize in 'simulation' mode on first load, refresh, and re-login
  useEffect(() => {
    if (!authState.authenticated || modeInitialized) return;
    let cancelled = false;
    setMode('simulation');
    setModeInitialized(true);
    void adminFetch('/api/admin/status')
      .then(async (statusRes) => {
        const capParsed = await readSafeJsonResponse<SystemCapabilities>(statusRes);
        if (statusRes.ok && !cancelled && capParsed.isJson && capParsed.data) {
          setCapabilities(capParsed.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authState.authenticated, modeInitialized]);

  const handleOpenAdminFromRegister = () => {
    if (authState.authenticated) {
      navigate('draw');
    } else {
      setPendingTargetView('draw');
      setShowAuthModal(true);
    }
  };

  const handleAuthSuccess = async (sessionToken?: string) => {
    if (sessionToken) {
      setAdminSessionToken(sessionToken);
    }
    const verified = await checkAuthStatus();
    if (!verified.reachable) {
      setAdminSessionToken(null);
      throw new Error('관리자 인증 서버에 연결할 수 없습니다.');
    }
    if (!verified.authenticated) {
      setAdminSessionToken(null);
      throw new Error('서버 세션 인증 확인에 실패했습니다. 다시 로그인해 주세요.');
    }
    setAuthState(verified);
    setShowAuthModal(false);
    navigate(pendingTargetView);
  };

  const handleLogout = async () => {
    try {
      await adminFetch('/api/admin/auth/logout', {
        method: 'POST',
      });
    } finally {
      setAdminSessionToken(null);
      liveAbsentExcludedIdsRef.current.clear();
      setLiveConnectionError('');
      clearPersistedWinner();
      setShowLiveConfirmModal(false);
      setMode('simulation');
      setModeInitialized(false);
      setAuthState((s) => ({ ...s, authenticated: false }));
      navigate('register');
    }
  };

  const handleModeChange = (nextMode: OperationMode) => {
    if (nextMode === mode) return;
    if (nextMode === 'live') {
      setShowLiveConfirmModal(true);
      return;
    }
    setShowLiveConfirmModal(false);
    clearPersistedWinner();
    setLiveConnectionError('');
    setMode('simulation');
    setModeInitialized(true);
  };

  const handleConfirmLiveMode = useCallback(() => {
    setShowLiveConfirmModal(false);
    clearPersistedWinner();
    setLiveConnectionError('');
    setMode('live');
    setModeInitialized(true);
    void loadLiveData();
  }, [clearPersistedWinner, loadLiveData]);

  const handleCancelLiveMode = useCallback(() => {
    setShowLiveConfirmModal(false);
  }, []);

  useEffect(() => {
    if (!showLiveConfirmModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleCancelLiveMode();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showLiveConfirmModal, handleCancelLiveMode]);

  const handleRefreshData = async () => {
    if (mode === 'live') {
      await loadLiveData();
    }
  };

  const handleToggleRegistrationClosed = async () => {
    if (mode === 'simulation') {
      setSimSettings((prev) => ({
        ...prev,
        registrationClosed: !prev.registrationClosed,
      }));
      return;
    }
    const nextClosed = !liveSettings.registrationClosed;
    const res = await adminFetch('/api/admin/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registrationClosed: nextClosed,
        syncToAppsScript: true,
      }),
    });
    const parsed = await readSafeJsonResponse<{ settings?: EventSettings }>(res);
    if (res.ok && parsed.isJson && parsed.data?.settings) {
      setLiveSettings(parsed.data.settings);
    }
  };

  // Simulation-only browser actions (zero network calls)
  const handleSetSimulationCount = useCallback((count: number) => {
    const safeCount = Math.max(1, Math.min(500, Math.floor(count) || 30));
    const nextParticipants = generateSimulationParticipants(safeCount);
    const nextPrizes = createDefaultSimulationPrizes();
    setSimParticipantCount(safeCount);
    setSimParticipants(nextParticipants);
    setSimPrizes(nextPrizes);
    setSimWinners([]);
    setSimHistory([]);
    simStateRef.current = {
      ...simStateRef.current,
      participants: nextParticipants,
      prizes: nextPrizes,
      winners: [],
      history: [],
    };
  }, []);

  const handleResetSimulation = useCallback(() => {
    const nextParticipants = generateSimulationParticipants(simParticipantCount);
    const nextPrizes = createDefaultSimulationPrizes();
    setSimParticipants(nextParticipants);
    setSimPrizes(nextPrizes);
    setSimWinners([]);
    setSimHistory([]);
    simStateRef.current = {
      ...simStateRef.current,
      participants: nextParticipants,
      prizes: nextPrizes,
      winners: [],
      history: [],
    };
  }, [simParticipantCount]);

  const handleExecuteDraw = useCallback(
    async (
      prizeId: string,
      requestId: string,
      selectedPrize: Prize | null,
      extraExcludedIds?: string[]
    ): Promise<DrawExecutionResult> => {
      if (mode === 'simulation') {
        const snap = simStateRef.current;
        const result = executeBrowserSimulationDraw({
          requestId,
          prizeId,
          participants: extraExcludedIds?.length
            ? snap.participants.filter(p => !extraExcludedIds.includes(p.id))
            : snap.participants,
          prizes: snap.prizes,
          winners: snap.winners,
          history: snap.history,
          allowDuplicateWinners: snap.allowDuplicateWinners,
        });
        if (!result.ok || !result.winnerRecord) {
          return {
            ok: false,
            message: result.message || '시뮬레이션 추첨 실행에 실패했습니다.',
          };
        }
        simStateRef.current = {
          ...snap,
          prizes: result.nextPrizes,
          winners: result.nextWinners,
          history: result.nextHistory,
        };
        setSimPrizes(result.nextPrizes);
        setSimWinners(result.nextWinners);
        setSimHistory(result.nextHistory);
        return {
          ok: true,
          winnerRecord: result.winnerRecord,
          candidates: result.candidates,
        };
      }

      // Live mode: POST to server -> Google Apps Script
      try {
        const combinedExcludedIds = Array.from(
          new Set([
            ...Array.from(liveAbsentExcludedIdsRef.current),
            ...(extraExcludedIds || []),
          ])
        );
        const res = await adminFetch('/api/admin/draw/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId,
            prizeId,
            prizeRank: selectedPrize?.rank,
            prizeName: selectedPrize?.name,
            mode: 'live',
            excludedIds: combinedExcludedIds,
          }),
        });

        const parsed = await readSafeJsonResponse<{
          success?: boolean;
          message?: string;
          winnerRecord?: WinnerRecord;
        }>(res);

        const winnerRecord = parsed.data?.winnerRecord;
        if (!res.ok || !parsed.isJson || !parsed.data?.success || !winnerRecord) {
          return {
            ok: false,
            message:
              (parsed.isJson && parsed.data?.message) ||
              '서버에서 당첨자를 선정 및 저장하지 못해 추첨을 시작하지 않았습니다.',
          };
        }

        persistActiveWinner('live', winnerRecord);
        return {
          ok: true,
          winnerRecord,
        };
      } catch {
        return {
          ok: false,
          message: '추첨 서버 통신 중 오류가 발생했습니다.',
        };
      }
    },
    [mode, persistActiveWinner]
  );

  const handleInvalidateWinner = useCallback(
    async (
      roundId: string,
      reason: string,
      options?: { participantId?: string; markAbsent?: boolean; skipRefresh?: boolean }
    ): Promise<{ ok: boolean; message?: string }> => {
      if (mode === 'simulation') {
        const snap = simStateRef.current;
        const target = snap.winners.find((w) => w.roundId === roundId);
        if (!target) {
          return { ok: false, message: '무효화할 테스트 당첨 기록을 찾을 수 없습니다.' };
        }
        const absentId = options?.markAbsent
          ? options.participantId || target.participantId
          : '';
        const nextParticipants = absentId
          ? snap.participants.map((p) => (p.id === absentId ? { ...p, excluded: true } : p))
          : snap.participants;

        if (target.status !== 'INVALIDATED') {
          const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
          const nextWinners = snap.winners.map((w) =>
            w.roundId === roundId
              ? { ...w, status: 'INVALIDATED' as const, invalidatedAt: now, invalidateReason: reason }
              : w
          );
          const nextHistory = snap.history.map((h) =>
            h.roundId === roundId
              ? { ...h, result: 'INVALIDATED' as const, invalidated: true, processedAt: now }
              : h
          );
          const nextPrizes = reconcilePrizesWithWinners(snap.prizes, nextWinners);
          simStateRef.current = {
            ...snap,
            participants: nextParticipants,
            winners: nextWinners,
            history: nextHistory,
            prizes: nextPrizes,
          };
          setSimParticipants(nextParticipants);
          setSimWinners(nextWinners);
          setSimHistory(nextHistory);
          setSimPrizes(nextPrizes);
        } else if (absentId) {
          simStateRef.current = {
            ...snap,
            participants: nextParticipants,
          };
          setSimParticipants(nextParticipants);
        }
        return { ok: true };
      }

      // Live mode: save invalidation to Google Apps Script before allowing redraw
      try {
        const res = await adminFetch('/api/admin/draw/invalidate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roundId,
            reason,
            mode: 'live',
            participantId: options?.participantId,
            markAbsent: options?.markAbsent === true,
          }),
        });
        const parsed = await readSafeJsonResponse<{ success?: boolean; message?: string }>(res);
        if (!res.ok || !parsed.isJson || !parsed.data?.success) {
          return {
            ok: false,
            message:
              (parsed.isJson && parsed.data?.message) ||
              'Google Sheets 당첨 무효화 저장에 실패하여 재추첨할 수 없습니다.',
          };
        }
        if (options?.markAbsent && options?.participantId) {
          liveAbsentExcludedIdsRef.current.add(options.participantId);
        }
        clearPersistedWinner();
        if (!options?.skipRefresh) {
          await loadLiveData();
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          message: '당첨 무효화 요청 중 서버와 통신할 수 없습니다.',
        };
      }
    },
    [mode, clearPersistedWinner, loadLiveData]
  );

  // Simulation mutations for AdminDashboardView
  const handleSimToggleExclude = (participantId: string) => {
    setSimParticipants((prev) =>
      prev.map((p) => (p.id === participantId ? { ...p, excluded: !p.excluded } : p))
    );
  };

  const handleSimAddPrize = (input: {
    rank: string;
    name: string;
    quantity: number;
    order: number;
    isGrandPrize: boolean;
  }) => {
    const newPrize: Prize = {
      id: `SIM-PRIZE-${Date.now().toString(36).toUpperCase()}`,
      rank: input.rank,
      name: input.name,
      quantity: Math.max(1, input.quantity || 1),
      order: input.order || simPrizes.length + 1,
      drawnCount: 0,
      status: 'PENDING',
      isGrandPrize: input.isGrandPrize,
    };
    setSimPrizes((prev) => [...prev, newPrize].sort((a, b) => a.order - b.order));
  };

  const handleSimDeletePrize = (id: string) => {
    setSimPrizes((prev) => prev.filter((p) => p.id !== id));
  };

  const handleSimInvalidateWinner = (roundId: string, reason: string) => {
    const target = simWinners.find((w) => w.roundId === roundId);
    if (!target || target.status === 'INVALIDATED') return;
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const nextWinners = simWinners.map((w) =>
      w.roundId === roundId
        ? { ...w, status: 'INVALIDATED' as const, invalidatedAt: now, invalidateReason: reason }
        : w
    );
    setSimWinners(nextWinners);
    setSimHistory((prev) =>
      prev.map((h) =>
        h.roundId === roundId ? { ...h, result: 'INVALIDATED', invalidated: true, processedAt: now } : h
      )
    );
    setSimPrizes((prev) => reconcilePrizesWithWinners(prev, nextWinners));
  };

  const handleSimSaveSettings = (next: EventSettings) => {
    setSimSettings({ ...next });
  };

  const activeParticipants = mode === 'simulation' ? simParticipants : liveParticipants;
  const activeStats =
    mode === 'simulation'
      ? {
          totalResponses: simParticipants.length,
          validCount: simParticipants.length,
          duplicateCount: 0,
        }
      : liveStats;
  const activePrizes = mode === 'simulation' ? simPrizes : livePrizes;
  const activeWinners = mode === 'simulation' ? simWinners : liveWinners;
  const activeHistory = mode === 'simulation' ? simHistory : liveHistory;
  const activeSettings = mode === 'simulation' ? simSettings : liveSettings;
  const activeConnectionError = mode === 'simulation' ? '' : liveConnectionError;

  const effectiveView: AppViewMode =
    (requestedView === 'draw' || requestedView === 'admin') && !authState.authenticated
      ? 'register'
      : requestedView;

  return (
    <div className="festival-bg relative min-h-screen text-white">
      <AmbientParticles />

      {import.meta.env.DEV && __IS_DEV_SERVER__ && DevHashGeneratorView && showDevHashTool ? (
        <Suspense fallback={null}>
          <DevHashGeneratorView onBack={handleCloseDevHashTool} />
        </Suspense>
      ) : (
        <>
          {effectiveView === 'register' && (
            <RegistrationView onOpenAdmin={handleOpenAdminFromRegister} />
          )}

      {effectiveView === 'draw' && lotto && (
        <Suspense fallback={null}>
          <LottoArena key={mode} mode={mode} participants={activeParticipants}
            prizes={activePrizes} winners={activeWinners} settings={activeSettings}
            loading={mode === 'live' && loadingLiveData} error={activeConnectionError}
            draw={handleExecuteDraw} invalidate={handleInvalidateWinner}
            refresh={handleRefreshData} clear={clearPersistedWinner}
            admin={() => navigate('admin')} shuffle={() => setLotto(false)}
            qr={() => setShowQrModal(true)} />
        </Suspense>
      )}
      {effectiveView === 'draw' && !lotto && (
        <Suspense fallback={null}>
          <DigitalNameShuffleArena
            mode={mode}
            onChangeMode={handleModeChange}
            authenticated={authState.authenticated}
            capabilities={capabilities}
            participants={activeParticipants}
            totalRegisteredCount={
              mode === 'simulation'
                ? simParticipants.length
                : liveDrawCounts.totalParticipants ?? (liveStats.validCount || liveParticipants.length)
            }
            serverTotalParticipants={mode === 'simulation' ? null : liveDrawCounts.totalParticipants}
            serverAvailableCount={mode === 'simulation' ? null : liveDrawCounts.availableCount}
            serverActiveWinners={mode === 'simulation' ? null : liveDrawCounts.activeWinners}
            serverHealthy={mode === 'simulation' ? true : liveDrawCounts.serverHealthy}
            prizes={activePrizes}
            winners={activeWinners}
            settings={activeSettings}
            loadingData={mode === 'simulation' ? false : loadingLiveData}
            dataConnectionError={activeConnectionError}
            simParticipantCount={simParticipantCount}
            onSetSimulationCount={handleSetSimulationCount}
            onResetSimulation={handleResetSimulation}
            onExecuteDraw={handleExecuteDraw}
            onInvalidateWinner={handleInvalidateWinner}
            onRefreshData={handleRefreshData}
            onDrawCompleted={handleRefreshData}
            onToggleRegistrationClosed={handleToggleRegistrationClosed}
            onOpenQr={() => setShowQrModal(true)}
            onNavigateAdmin={(tab) => {
              if (tab) setAdminTab(tab);
              navigate('admin');
            }}
            onNavigateRegister={() => navigate('register')}
            onLogout={handleLogout}
            restoredWinner={mode === 'live' ? restoredWinner : null}
            onWinnerConfirmed={(winner) => persistActiveWinner(mode, winner)}
            onClearRestoredWinner={clearPersistedWinner}
          />
        </Suspense>
      )}

      {effectiveView === 'admin' && (
        <Suspense fallback={null}>
          <AdminDashboardView
            mode={mode}
            onChangeMode={handleModeChange}
            capabilities={capabilities}
            participants={activeParticipants}
            stats={activeStats}
            prizes={activePrizes}
            winners={activeWinners}
            history={activeHistory}
            settings={activeSettings}
            loadingData={mode === 'simulation' ? false : loadingLiveData}
            dataConnectionError={activeConnectionError}
            initialTab={adminTab}
            simParticipantCount={simParticipantCount}
            onSimSetCount={handleSetSimulationCount}
            onRefreshData={handleRefreshData}
            onSimToggleExclude={handleSimToggleExclude}
            onSimAddPrize={handleSimAddPrize}
            onSimDeletePrize={handleSimDeletePrize}
            onSimInvalidateWinner={handleSimInvalidateWinner}
            onSimSaveSettings={handleSimSaveSettings}
            onSimReset={handleResetSimulation}
            onNavigateDraw={() => { setLotto(false); navigate('draw'); }}
            onNavigateLotto={() => { setLotto(true); navigate('draw'); }}
            onNavigateRegister={() => navigate('register')}
            onOpenQr={() => setShowQrModal(true)}
            onLogout={handleLogout}
          />
        </Suspense>
      )}

      {showAuthModal && (
        <Suspense fallback={null}>
          <AdminAuthModal
            open={showAuthModal}
            authState={authState}
            onClose={() => {
              setShowAuthModal(false);
              if (requestedView !== 'register' && !authState.authenticated) {
                navigate('register');
              }
            }}
            onSuccess={handleAuthSuccess}
            onRefreshAuth={checkAuthStatus}
            onOpenDevHashTool={
              import.meta.env.DEV && __IS_DEV_SERVER__ ? handleOpenDevHashTool : undefined
            }
            onSwitchToLogin={() =>
              setAuthState((prev) => ({
                ...prev,
                needsFirstRunSetup: false,
                authSource: prev.authSource === 'unconfigured' ? 'claimed' : prev.authSource,
              }))
            }
          />
        </Suspense>
      )}

      {showQrModal && (
        <Suspense fallback={null}>
          <QrCodeModal open={showQrModal} onClose={() => setShowQrModal(false)} />
        </Suspense>
      )}

      {showLiveConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="live-mode-confirm-title"
          data-testid="live-mode-confirm-modal"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-[#020A18]/80 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#39A5FF]/40 bg-[#0A1E40] p-6 text-white shadow-[0_24px_60px_rgba(2,10,26,0.9)]">
            <h2 id="live-mode-confirm-title" className="text-base font-bold text-white">
              실제 운영 모드 전환 확인
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#E0F2FF]">
              실제 운영 모드로 전환하시겠습니까? 실제 추첨 결과는 Google Sheets에 저장됩니다.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                data-testid="cancel-live-mode-button"
                onClick={handleCancelLiveMode}
                className="min-h-[40px] rounded-xl border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10"
              >
                취소
              </button>
              <button
                type="button"
                data-testid="confirm-live-mode-button"
                onClick={handleConfirmLiveMode}
                className="min-h-[40px] rounded-xl bg-[#246BFD] px-5 py-2 text-xs font-bold text-white shadow-[0_8px_20px_-6px_rgba(36,107,253,0.9)] transition-colors hover:bg-[#39A5FF]"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}

