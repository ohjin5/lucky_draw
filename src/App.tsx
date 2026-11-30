import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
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
const QrCodeModal = lazy(() =>
  import('./components/QrCodeModal').then((m) => ({ default: m.QrCodeModal }))
);
import { adminFetch, setAdminSessionToken } from './utils/adminApi';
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

  const [mode, setMode] = useState<OperationMode>('simulation');
  const [modeInitialized, setModeInitialized] = useState(false);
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

  // Persist confirmed live winner reveal across browser refreshes until [다음 추첨] is clicked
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
      setRequestedView(resolvePathToView(window.location.pathname));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const checkAuthStatus = useCallback(async (): Promise<AuthSessionState> => {
    try {
      const res = await adminFetch('/api/admin/auth/status');
      const data = (await res.json()) as AuthSessionState;
      setAuthState(data);
      return data;
    } catch {
      const fallback: AuthSessionState = {
        authenticated: false,
        needsFirstRunSetup: false,
        authSource: 'unconfigured',
      };
      setAuthState(fallback);
      return fallback;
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
          if (statusRes.ok) {
            const cap = (await statusRes.json()) as SystemCapabilities;
            setCapabilities(cap);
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

      let participantsFetchError = '';
      let fetchedParticipantsCount = 0;
      if (pRes.ok) {
        const pData = (await pRes.json()) as ParticipantsResponse;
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
        participantsFetchError = 'Google Apps Script 참가자 명단 조회에 실패했습니다.';
        try {
          const errJson = (await pRes.json()) as { message?: string };
          if (errJson.message) participantsFetchError = errJson.message;
        } catch {
          // keep default error message
        }
        setLiveParticipants([]);
        setLiveStats({ totalResponses: 0, validCount: 0, duplicateCount: 0 });
      }

      let dsData: DrawStatusResponse | null = null;
      let dsError = '';
      if (dsRes.ok) {
        dsData = (await dsRes.json()) as DrawStatusResponse;
        if (dsData.success === false) {
          dsError = dsData.message || '추첨 상태(drawStatus) 조회에 실패했습니다.';
        }
      } else {
        dsError = '추첨 서버(drawStatus)와 연결할 수 없습니다.';
        try {
          const errJson = (await dsRes.json()) as { message?: string };
          if (errJson.message) dsError = errJson.message;
        } catch {
          // keep default error message
        }
      }

      let nextWinners: WinnerRecord[] = [];
      if (hRes.ok) {
        const hData = (await hRes.json()) as {
          winners?: WinnerRecord[];
          history?: DrawHistoryItem[];
        };
        nextWinners = Array.isArray(hData.winners) ? hData.winners : [];
        setLiveHistory(Array.isArray(hData.history) ? hData.history : []);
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
      } else if (prRes.ok) {
        const prData = (await prRes.json()) as { prizes?: Prize[] };
        setLivePrizes(reconcilePrizesWithWinners(normalizePrizes(prData.prizes || []), nextWinners));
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
        (participantsFetchError && serverAvail === null ? participantsFetchError : '');

      setLiveConnectionError(effectiveError);
      setLiveDrawCounts({
        totalParticipants: serverTotal,
        availableCount: serverAvail,
        activeWinners: serverActive,
        serverHealthy: hasServerStatus && !effectiveError,
      });

      if (sRes.ok) {
        const sData = (await sRes.json()) as { settings?: EventSettings };
        if (sData.settings) {
          setLiveSettings({
            ...sData.settings,
            registrationClosed:
              typeof dsData?.registrationClosed === 'boolean'
                ? dsData.registrationClosed
                : sData.settings.registrationClosed,
          });
        }
      }
    } catch {
      setLiveConnectionError('참가자 명단 서버와 연결할 수 없습니다.');
      setLiveDrawCounts((prev) => ({ ...prev, serverHealthy: false }));
    } finally {
      setLoadingLiveData(false);
    }
  }, [authState.authenticated]);

  // Initial mode detection on first login
  useEffect(() => {
    if (!authState.authenticated || modeInitialized) return;
    let cancelled = false;
    (async () => {
      let initialMode: OperationMode = 'simulation';
      try {
        const cfgRes = await adminFetch('/api/config/public');
        if (cfgRes.ok) {
          const cfg = (await cfgRes.json()) as { appsScriptSecretConfigured?: boolean };
          initialMode = cfg.appsScriptSecretConfigured ? 'live' : 'simulation';
        }
      } catch {
        initialMode = 'simulation';
      }
      if (cancelled) return;
      setMode(initialMode);
      setModeInitialized(true);
      if (initialMode === 'live') {
        void loadLiveData();
      } else {
        void adminFetch('/api/admin/status')
          .then(async (statusRes) => {
            if (statusRes.ok && !cancelled) {
              const cap = (await statusRes.json()) as SystemCapabilities;
              setCapabilities(cap);
            }
          })
          .catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authState.authenticated, modeInitialized, loadLiveData]);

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
      setLiveConnectionError('');
      setAuthState((s) => ({ ...s, authenticated: false }));
      navigate('register');
    }
  };

  const handleModeChange = (nextMode: OperationMode) => {
    clearPersistedWinner();
    setMode(nextMode);
    setModeInitialized(true);
    if (nextMode === 'live') {
      setLiveConnectionError('');
      void loadLiveData();
    }
  };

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
    if (res.ok) {
      const data = (await res.json()) as { settings?: EventSettings };
      if (data.settings) setLiveSettings(data.settings);
    }
  };

  // Simulation-only browser actions (zero network calls)
  const handleSetSimulationCount = useCallback((count: number) => {
    const safeCount = Math.max(1, Math.min(500, Math.floor(count) || 30));
    setSimParticipantCount(safeCount);
    setSimParticipants(generateSimulationParticipants(safeCount));
    setSimPrizes(createDefaultSimulationPrizes());
    setSimWinners([]);
    setSimHistory([]);
  }, []);

  const handleResetSimulation = useCallback(() => {
    setSimParticipants(generateSimulationParticipants(simParticipantCount));
    setSimPrizes(createDefaultSimulationPrizes());
    setSimWinners([]);
    setSimHistory([]);
  }, [simParticipantCount]);

  const handleExecuteDraw = useCallback(
    async (
      prizeId: string,
      requestId: string,
      selectedPrize: Prize | null
    ): Promise<DrawExecutionResult> => {
      if (mode === 'simulation') {
        const result = executeBrowserSimulationDraw({
          requestId,
          prizeId,
          participants: simParticipants,
          prizes: simPrizes,
          winners: simWinners,
          history: simHistory,
          allowDuplicateWinners: simSettings.allowDuplicateWinners,
        });
        if (!result.ok || !result.winnerRecord) {
          return {
            ok: false,
            message: result.message || '시뮬레이션 추첨 실행에 실패했습니다.',
          };
        }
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
        const res = await adminFetch('/api/admin/draw/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requestId,
            prizeId,
            prizeRank: selectedPrize?.rank,
            prizeName: selectedPrize?.name,
            mode: 'live',
          }),
        });

        const data = (await res.json()) as {
          success?: boolean;
          message?: string;
          winnerRecord?: WinnerRecord;
        };

        if (!res.ok || !data.success || !data.winnerRecord) {
          return {
            ok: false,
            message:
              data.message ||
              '서버에서 당첨자를 선정 및 저장하지 못해 추첨을 시작하지 않았습니다.',
          };
        }

        persistActiveWinner('live', data.winnerRecord);
        return {
          ok: true,
          winnerRecord: data.winnerRecord,
        };
      } catch {
        return {
          ok: false,
          message: '추첨 서버 통신 중 오류가 발생했습니다.',
        };
      }
    },
    [mode, simParticipants, simPrizes, simWinners, simHistory, simSettings.allowDuplicateWinners]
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

      {effectiveView === 'register' && (
        <RegistrationView onOpenAdmin={handleOpenAdminFromRegister} />
      )}

      {effectiveView === 'draw' && (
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
            onRefreshData={handleRefreshData}
            onSimToggleExclude={handleSimToggleExclude}
            onSimAddPrize={handleSimAddPrize}
            onSimDeletePrize={handleSimDeletePrize}
            onSimInvalidateWinner={handleSimInvalidateWinner}
            onSimSaveSettings={handleSimSaveSettings}
            onSimReset={handleResetSimulation}
            onNavigateDraw={() => navigate('draw')}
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
          />
        </Suspense>
      )}

      {showQrModal && (
        <Suspense fallback={null}>
          <QrCodeModal open={showQrModal} onClose={() => setShowQrModal(false)} />
        </Suspense>
      )}
    </div>
  );
}

