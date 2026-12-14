import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Download,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { adminFetch, readSafeJsonResponse } from '../utils/adminApi';
import { formatWinnersCsv } from '../utils/drawLogic';
import type {
  DrawHistoryItem,
  EventSettings,
  OperationMode,
  Participant,
  Prize,
  SystemCapabilities,
  WinnerRecord,
} from '../types/luckyDraw';

export type AdminTab = 'participants' | 'prizes' | 'history' | 'settings';

interface AdminDashboardViewProps {
  mode: OperationMode;
  onChangeMode: (mode: OperationMode) => void;
  capabilities: SystemCapabilities;
  participants: Participant[];
  stats: {
    totalResponses: number;
    validCount: number;
    duplicateCount: number;
  };
  prizes: Prize[];
  winners: WinnerRecord[];
  history: DrawHistoryItem[];
  settings: EventSettings;
  loadingData: boolean;
  dataConnectionError?: string;
  initialTab?: AdminTab;
  simParticipantCount?: number;
  onSimSetCount?: (count: number) => void;
  onRefreshData: () => Promise<void>;
  onSimToggleExclude?: (participantId: string) => void;
  onSimAddPrize?: (input: {
    rank: string;
    name: string;
    quantity: number;
    order: number;
    isGrandPrize: boolean;
  }) => void;
  onSimDeletePrize?: (id: string) => void;
  onSimInvalidateWinner?: (roundId: string, reason: string) => void;
  onSimSaveSettings?: (next: EventSettings) => void;
  onSimReset?: () => void;
  onNavigateLotto: () => void;
  onNavigateDraw: () => void;
  onNavigateRegister: () => void;
  onOpenQr: () => void;
  onLogout: () => Promise<void>;
}

export function AdminDashboardView({
  mode,
  onChangeMode,
  capabilities,
  participants,
  stats,
  prizes,
  winners,
  history,
  settings,
  loadingData,
  dataConnectionError,
  initialTab = 'participants',
  simParticipantCount = 30,
  onSimSetCount,
  onRefreshData,
  onSimToggleExclude,
  onSimAddPrize,
  onSimDeletePrize,
  onSimInvalidateWinner,
  onSimSaveSettings,
  onSimReset,
  onNavigateLotto,
  onNavigateDraw,
  onNavigateRegister,
  onOpenQr,
  onLogout,
}: AdminDashboardViewProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [actionMsg, setActionMsg] = useState('');
  const [actionError, setActionError] = useState('');
  const [customSimInput, setCustomSimInput] = useState(String(simParticipantCount));

  useEffect(() => {
    setCustomSimInput(String(simParticipantCount));
  }, [simParticipantCount]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Prize form state
  const [prizeRank, setPrizeRank] = useState('');
  const [prizeName, setPrizeName] = useState('');
  const [prizeQuantity, setPrizeQuantity] = useState(1);
  const [prizeOrder, setPrizeOrder] = useState(prizes.length + 1);
  const [prizeIsGrand, setPrizeIsGrand] = useState(false);

  // Settings form state
  const [draftSettings, setDraftSettings] = useState<EventSettings>(settings);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    setDraftSettings(settings);
  }, [settings]);

  // Apps Script Code.gs viewer modal
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [appsScriptCode, setAppsScriptCode] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  const departments = useMemo(() => {
    const set = new Set<string>();
    for (const p of participants) {
      if (p.department) set.add(p.department);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ko'));
  }, [participants]);

  const filteredParticipants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return participants.filter((p) => {
      if (deptFilter !== 'ALL' && p.department !== deptFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q) ||
        String(p.number).includes(q)
      );
    });
  }, [participants, searchQuery, deptFilter]);

  const excludedCount = useMemo(
    () => participants.filter((p) => p.excluded).length,
    [participants]
  );

  const showNotice = (msg: string) => {
    setActionError('');
    setActionMsg(msg);
    setTimeout(() => setActionMsg(''), 4000);
  };

  const showErr = (err: string) => {
    setActionMsg('');
    setActionError(err);
  };

  const handleToggleExclude = async (p: Participant) => {
    if (mode === 'simulation' && onSimToggleExclude) {
      onSimToggleExclude(p.id);
      showNotice(
        !p.excluded
          ? `${p.department} ${p.name} 님을 테스트 대상에서 제외했습니다.`
          : `${p.department} ${p.name} 님을 테스트 대상에 복원했습니다.`
      );
      return;
    }
    try {
      const res = await adminFetch('/api/admin/participants/exclude', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ participantId: p.id, excluded: !p.excluded }),
      });
      if (!res.ok) throw new Error();
      await onRefreshData();
      showNotice(
        !p.excluded
          ? `${p.department} ${p.name} 님을 추첨 대상에서 제외했습니다.`
          : `${p.department} ${p.name} 님을 추첨 대상에 복원했습니다.`
      );
    } catch {
      showErr('참가자 상태 변경에 실패했습니다.');
    }
  };

  const handleAddPrize = async (e: FormEvent) => {
    e.preventDefault();
    if (!prizeRank.trim() || !prizeName.trim()) {
      showErr('경품 등급과 경품명을 모두 입력해 주세요.');
      return;
    }
    if (mode === 'simulation' && onSimAddPrize) {
      onSimAddPrize({
        rank: prizeRank.trim(),
        name: prizeName.trim(),
        quantity: prizeQuantity,
        order: prizeOrder,
        isGrandPrize: prizeIsGrand,
      });
      setPrizeRank('');
      setPrizeName('');
      setPrizeQuantity(1);
      setPrizeOrder(prizes.length + 2);
      setPrizeIsGrand(false);
      showNotice('새 테스트 경품이 등록되었습니다.');
      return;
    }
    try {
      const res = await adminFetch('/api/admin/prizes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          rank: prizeRank.trim(),
          name: prizeName.trim(),
          quantity: prizeQuantity,
          order: prizeOrder,
          isGrandPrize: prizeIsGrand,
        }),
      });
      if (!res.ok) throw new Error();
      setPrizeRank('');
      setPrizeName('');
      setPrizeQuantity(1);
      setPrizeOrder(prizes.length + 2);
      setPrizeIsGrand(false);
      await onRefreshData();
      showNotice('새 경품이 등록되었습니다.');
    } catch {
      showErr('경품 등록에 실패했습니다.');
    }
  };

  const handleDeletePrize = async (id: string) => {
    if (mode === 'simulation' && onSimDeletePrize) {
      onSimDeletePrize(id);
      showNotice('테스트 경품이 삭제되었습니다.');
      return;
    }
    try {
      const res = await adminFetch(`/api/admin/prizes/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error();
      await onRefreshData();
      showNotice('경품이 삭제되었습니다.');
    } catch {
      showErr('경품 삭제에 실패했습니다.');
    }
  };

  const handleInvalidateWinner = async (roundId: string) => {
    if (mode === 'simulation' && onSimInvalidateWinner) {
      onSimInvalidateWinner(roundId, '현장 미응답 또는 관리자 무효 처리');
      showNotice(`${roundId} 테스트 당첨 기록을 무효 처리했습니다.`);
      return;
    }
    try {
      const res = await adminFetch('/api/admin/draw/invalidate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          roundId,
          reason: '현장 미응답 또는 관리자 무효 처리',
          mode,
        }),
      });
      const parsed = await readSafeJsonResponse<{ success?: boolean; message?: string }>(res);
      if (!res.ok || !parsed.isJson || !parsed.data?.success) {
        showErr(
          (parsed.isJson && parsed.data?.message) || '당첨 무효 처리에 실패했습니다.'
        );
        return;
      }
      await onRefreshData();
      showNotice(`${roundId} 당첨 기록을 무효 처리했습니다. 해당 경품을 재추첨할 수 있습니다.`);
    } catch {
      showErr('당첨 무효 처리 중 오류가 발생했습니다.');
    }
  };

  const handleDownloadCsv = () => {
    const csv = formatWinnersCsv(winners);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `2026-infosec-festa-winners-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'simulation' && onSimSaveSettings) {
      onSimSaveSettings(draftSettings);
      showNotice('시뮬레이션 설정이 반영되었습니다 (브라우저 메모리).');
      return;
    }
    setSavingSettings(true);
    try {
      const res = await adminFetch('/api/admin/settings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...draftSettings,
          syncToAppsScript: mode === 'live',
        }),
      });
      if (!res.ok) throw new Error();
      await onRefreshData();
      showNotice('행사 및 개인정보 설정이 저장되었습니다.');
    } catch {
      showErr('설정 저장에 실패했습니다.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleResetSimulation = async () => {
    if (onSimReset) {
      onSimReset();
      showNotice('시뮬레이션 테스트 참가자·경품·당첨 이력이 초기화되었습니다.');
      return;
    }
    try {
      const res = await adminFetch('/api/admin/simulation/reset', {
        method: 'POST',
      });
      if (!res.ok) throw new Error();
      await onRefreshData();
      showNotice('시뮬레이션 당첨 이력과 데모 데이터가 초기화되었습니다.');
    } catch {
      showErr('시뮬레이션 초기화에 실패했습니다.');
    }
  };

  const handleOpenCodeGuide = async () => {
    setShowCodeModal(true);
    if (!appsScriptCode) {
      try {
        const res = await adminFetch('/api/admin/apps-script-code');
        const parsed = await readSafeJsonResponse<{ success?: boolean; code?: string }>(res);
        if (parsed.isJson && parsed.data?.success && parsed.data.code) {
          setAppsScriptCode(parsed.data.code);
        }
      } catch {
        setAppsScriptCode('// Code.gs를 불러오지 못했습니다.');
      }
    }
  };

  const handleCopyCode = async () => {
    if (!appsScriptCode) return;
    await navigator.clipboard.writeText(appsScriptCode);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  return (
    <div className="relative z-10 min-h-screen bg-[#06152E] text-white">
      {/* Header */}
      <header className="border-b border-[#39A5FF]/15 bg-[#06152E]/95 px-5 py-4 sm:px-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="font-display text-base font-bold tracking-wider text-white whitespace-nowrap">
              2026 INFORMATION SECURITY FESTA
            </span>
            <span className="text-[#39A5FF]/50" aria-hidden="true">
              ·
            </span>
            <span className="text-sm font-semibold text-[#39A5FF] whitespace-nowrap">
              관리자 통합 콘솔
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onNavigateDraw}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#246BFD] px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-[#39A5FF] whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4" />
              <span>디지털 셔플</span>
            </button>
            <button type="button" onClick={onNavigateLotto}
              className="min-h-[42px] rounded-xl bg-cyan-300 px-4 text-sm font-bold text-slate-950">
              3D 로또
            </button>
            <button
              type="button"
              onClick={onOpenQr}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] px-3.5 py-2 text-xs font-semibold text-[#B7E5FF] hover:border-[#39A5FF] hover:text-white whitespace-nowrap"
            >
              <QrCode className="h-4 w-4 text-[#39A5FF]" />
              <span>참가 QR 표시</span>
            </button>
            <button
              type="button"
              onClick={onNavigateRegister}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-white/10 whitespace-nowrap"
            >
              <span>등록 화면 (/)</span>
            </button>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-rose-400/25 bg-rose-950/40 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 whitespace-nowrap"
            >
              <LogOut className="h-4 w-4" />
              <span>로그아웃</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-5 py-6 sm:px-8">
        {/* Apps Script Connection & Mode Diagnostics */}
        <section className="glass-panel rounded-2xl p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div>
              <h1 className="text-lg font-bold text-white">Google Apps Script 연동 및 운영 상태</h1>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#B7E5FF]/85">
                <span>
                  API 상태:{' '}
                  <strong className={capabilities.appsScriptReachable ? 'text-emerald-300' : 'text-amber-300'}>
                    {capabilities.appsScriptReachable ? '연결됨 (API_RUNNING)' : capabilities.appsScriptStatusText}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  비밀키(LUCKY_DRAW_API_SECRET):{' '}
                  <strong className={capabilities.appsScriptSecretConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                    {capabilities.appsScriptSecretConfigured ? '설정 완료' : '미설정'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Code.gs 추첨 API:{' '}
                  <strong className={capabilities.appsScriptDrawSupported ? 'text-emerald-300' : 'text-amber-300'}>
                    {capabilities.appsScriptDrawSupported ? '배포됨 (draw/drawHistory 지원)' : '미배포 (등록·조회만 지원)'}
                  </strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl bg-[#06152E] p-1">
                <button
                  type="button"
                  data-testid="admin-mode-switch-live"
                  onClick={() => onChangeMode('live')}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'live' ? 'bg-[#246BFD] text-white' : 'text-[#B7E5FF]/70 hover:text-white'
                  }`}
                >
                  실제 운영 (Google Sheets)
                </button>
                <button
                  type="button"
                  data-testid="admin-mode-switch-simulation"
                  onClick={() => onChangeMode('simulation')}
                  className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                    mode === 'simulation' ? 'bg-[#246BFD] text-white' : 'text-[#B7E5FF]/70 hover:text-white'
                  }`}
                >
                  시뮬레이션 테스트
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenCodeGuide}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#39A5FF]/35 bg-[#246BFD]/15 px-3.5 py-2 text-xs font-semibold text-[#B7E5FF] hover:bg-[#246BFD]/30"
              >
                <Code2 className="h-4 w-4 text-[#39A5FF]" />
                <span>Code.gs 확장 코드 및 배포 가이드</span>
              </button>
            </div>
          </div>
        </section>

        {dataConnectionError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/45 bg-rose-950/70 px-4 py-3 text-sm text-rose-100"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 shrink-0 text-rose-300" />
              <span>{dataConnectionError}</span>
            </div>
            <button
              type="button"
              onClick={() => void onRefreshData()}
              className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25"
            >
              다시 연결 시도
            </button>
          </div>
        )}

        {actionMsg && (
          <div className="rounded-xl border border-emerald-400/35 bg-emerald-950/50 px-4 py-3 text-sm text-emerald-100">
            {actionMsg}
          </div>
        )}
        {actionError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-400/35 bg-rose-950/50 px-4 py-3 text-sm text-rose-100"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Tabs */}
        <nav className="flex flex-wrap gap-2 border-b border-[#39A5FF]/15 pb-3" aria-label="관리자 메뉴">
          {(
            [
              { id: 'participants', label: `참가자 명단 (${participants.length})` },
              { id: 'prizes', label: `경품 관리 (${prizes.length})` },
              { id: 'history', label: `당첨 이력 및 CSV (${winners.length})` },
              { id: 'settings', label: '행사 및 개인정보 설정' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] rounded-xl px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-[#246BFD] text-white'
                  : 'bg-[#0A2345]/70 text-[#B7E5FF]/80 hover:bg-[#0A2345] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Tab 1: Participants */}
        {activeTab === 'participants' && (
          <section className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="glass-subtle rounded-xl p-4">
                <div className="text-xs text-[#B7E5FF]/70">전체 응답 수</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-white">
                  {stats.totalResponses.toLocaleString()}
                </div>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <div className="text-xs text-[#B7E5FF]/70">유효 참가자 수</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-[#39A5FF]">
                  {stats.validCount.toLocaleString()}
                </div>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <div className="text-xs text-[#B7E5FF]/70">중복 응답 수</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-amber-300">
                  {stats.duplicateCount.toLocaleString()}
                </div>
              </div>
              <div className="glass-subtle rounded-xl p-4">
                <div className="text-xs text-[#B7E5FF]/70">추첨 제외 지정</div>
                <div className="font-mono-num mt-1 text-2xl font-bold text-slate-200">
                  {excludedCount.toLocaleString()}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#39A5FF]/20 bg-[#0A2345]/55 px-4 py-3 text-xs leading-relaxed text-[#B7E5FF]/85">
              중복 처리 기준 안내: Google Apps Script에서는 <strong>소속 부서 + 이름</strong>이 모두 동일한 경우 중복 응답으로 집계합니다. 동명이인이 같은 부서에 존재하는 경우 부서 표기 구분 또는 Google Sheets 원본 확인이 필요합니다.
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#B7E5FF]/60" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="이름, 부서, 참가번호 검색"
                  className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] pl-10 pr-4 text-sm text-white placeholder:text-slate-400 focus:border-[#39A5FF] focus:outline-none"
                />
              </div>

              <select
                aria-label="소속 부서 필터"
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
              >
                <option value="ALL">전체 부서 ({departments.length})</option>
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>

              <button
                type="button"
                disabled={loadingData}
                onClick={() => void onRefreshData()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2 text-xs font-bold text-white hover:bg-[#39A5FF] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${loadingData ? 'animate-spin' : ''}`} />
                <span>명단 새로고침</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[#39A5FF]/20 bg-[#0A2345]/60">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#39A5FF]/15 text-xs text-[#B7E5FF]/75">
                    <th className="px-4 py-3 font-semibold">번호</th>
                    <th className="px-4 py-3 font-semibold">소속 부서</th>
                    <th className="px-4 py-3 font-semibold">이름</th>
                    <th className="px-4 py-3 font-semibold">등록 시각</th>
                    <th className="px-4 py-3 font-semibold">상태</th>
                    <th className="px-4 py-3 text-right font-semibold">추첨 관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {filteredParticipants.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-sm text-slate-400">
                        표시할 참가자가 없습니다.
                      </td>
                    </tr>
                  ) : (
                    filteredParticipants.map((p) => (
                      <tr key={p.id} className="hover:bg-white/[0.03]">
                        <td className="font-mono-num px-4 py-3 text-xs text-[#B7E5FF]">
                          #{p.number}
                        </td>
                        <td className="px-4 py-3 font-medium text-white">{p.department}</td>
                        <td className="px-4 py-3 font-semibold text-white">{p.name}</td>
                        <td className="font-mono-num px-4 py-3 text-xs text-slate-300">
                          {p.timestamp}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {p.excluded ? (
                            <span className="text-rose-300">추첨 제외</span>
                          ) : (
                            <span className="text-emerald-300">추첨 대상</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => void handleToggleExclude(p)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#39A5FF]/25 bg-[#06152E] px-3 py-1 text-xs font-medium text-[#B7E5FF] hover:border-[#39A5FF] hover:text-white"
                          >
                            {p.excluded ? (
                              <>
                                <UserCheck className="h-3.5 w-3.5 text-emerald-300" />
                                <span>복원</span>
                              </>
                            ) : (
                              <>
                                <UserX className="h-3.5 w-3.5 text-rose-300" />
                                <span>제외</span>
                              </>
                            )}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 2: Prizes */}
        {activeTab === 'prizes' && (
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.4fr]">
            <form onSubmit={handleAddPrize} className="glass-panel space-y-4 rounded-2xl p-5">
              <h2 className="text-base font-bold text-white">경품 추가</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prize-rank" className="mb-1 block text-xs text-[#B7E5FF]">
                    등수 / 등급
                  </label>
                  <input
                    id="prize-rank"
                    type="text"
                    value={prizeRank}
                    onChange={(e) => setPrizeRank(e.target.value)}
                    placeholder="예: 1등, 특별상"
                    className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="prize-qty" className="mb-1 block text-xs text-[#B7E5FF]">
                    추첨 수량
                  </label>
                  <input
                    id="prize-qty"
                    type="number"
                    min={1}
                    max={200}
                    value={prizeQuantity}
                    onChange={(e) => setPrizeQuantity(Number(e.target.value))}
                    className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="prize-name" className="mb-1 block text-xs text-[#B7E5FF]">
                  경품명
                </label>
                <input
                  id="prize-name"
                  type="text"
                  value={prizeName}
                  onChange={(e) => setPrizeName(e.target.value)}
                  placeholder="예: 최신형 태블릿 PC"
                  className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prize-order" className="mb-1 block text-xs text-[#B7E5FF]">
                    추첨 순서
                  </label>
                  <input
                    id="prize-order"
                    type="number"
                    min={1}
                    value={prizeOrder}
                    onChange={(e) => setPrizeOrder(Number(e.target.value))}
                    className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                  />
                </div>
                <label className="mt-5 flex cursor-pointer items-center gap-2 text-xs text-[#B7E5FF]">
                  <input
                    type="checkbox"
                    checked={prizeIsGrand}
                    onChange={(e) => setPrizeIsGrand(e.target.checked)}
                    className="h-4 w-4 accent-[#246BFD]"
                  />
                  <span>1등 특별 추첨 연출</span>
                </label>
              </div>

              <button
                type="submit"
                className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#39A5FF]"
              >
                <Plus className="h-4 w-4" />
                <span>경품 등록하기</span>
              </button>
            </form>

            <div className="space-y-3">
              {prizes.map((p) => (
                <div
                  key={p.id}
                  className="glass-subtle flex flex-wrap items-center justify-between gap-4 rounded-2xl p-4"
                >
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#B7E5FF]/80">
                      <span className="font-mono-num">순서 {p.order}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-bold text-[#39A5FF]">{p.rank}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {p.status === 'COMPLETED'
                          ? '추첨 완료'
                          : p.status === 'INACTIVE'
                            ? '비활성'
                            : p.status === 'ACTIVE'
                              ? '추첨 가능 (ACTIVE)'
                              : p.status === 'IN_PROGRESS'
                                ? '진행 중'
                                : '대기'}
                      </span>
                    </div>
                    <div className="mt-1 text-base font-bold text-white">{p.name}</div>
                    <div className="font-mono-num mt-1 text-xs text-slate-300">
                      진행 현황: {p.drawnCount} / {p.quantity}명
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onNavigateDraw}
                      className="min-h-[38px] rounded-xl bg-[#246BFD] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#39A5FF]"
                    >
                      추첨 화면 이동
                    </button>
                    <button
                      type="button"
                      aria-label={`${p.name} 삭제`}
                      onClick={() => void handleDeletePrize(p.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-rose-400/25 bg-rose-950/35 text-rose-200 hover:bg-rose-900/50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Tab 3: History & CSV */}
        {activeTab === 'history' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm text-[#B7E5FF]/80">
                총 {winners.length}건의 당첨 기록 ({history.length}회 추첨 이력)
              </div>
              <button
                type="button"
                disabled={winners.length === 0}
                onClick={handleDownloadCsv}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2 text-xs font-bold text-white hover:bg-[#39A5FF] disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                <span>추첨 결과 CSV 다운로드</span>
              </button>
            </div>

            <div className="overflow-x-auto rounded-2xl border border-[#39A5FF]/20 bg-[#0A2345]/60">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#39A5FF]/15 text-xs text-[#B7E5FF]/75">
                    <th className="px-4 py-3 font-semibold">회차 ID</th>
                    <th className="px-4 py-3 font-semibold">경품</th>
                    <th className="px-4 py-3 font-semibold">소속 · 이름</th>
                    <th className="px-4 py-3 font-semibold">당첨 일시</th>
                    <th className="px-4 py-3 font-semibold">저장 출처</th>
                    <th className="px-4 py-3 font-semibold">상태</th>
                    <th className="px-4 py-3 text-right font-semibold">관리</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {winners.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                        아직 진행된 추첨 결과가 없습니다.
                      </td>
                    </tr>
                  ) : (
                    winners.map((w) => (
                      <tr key={w.roundId} className="hover:bg-white/[0.03]">
                        <td className="font-mono-num px-4 py-3 text-xs text-[#B7E5FF]">
                          {w.roundId}
                        </td>
                        <td className="px-4 py-3 text-white">
                          {w.prizeRank} · {w.prizeName}
                        </td>
                        <td className="px-4 py-3 font-bold text-white">
                          {w.department} · {w.name}
                        </td>
                        <td className="font-mono-num px-4 py-3 text-xs text-slate-300">
                          {w.drawnAt}
                        </td>
                        <td className="px-4 py-3 text-xs text-[#B7E5FF]">
                          {w.source === 'live' ? 'Google Sheets' : '시뮬레이션'}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold">
                          {w.status === 'CONFIRMED' ? (
                            <span className="text-emerald-300">당첨 확정</span>
                          ) : (
                            <span className="text-rose-300">무효 처리됨</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {w.status === 'CONFIRMED' && (
                            <button
                              type="button"
                              onClick={() => void handleInvalidateWinner(w.roundId)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-950/40 px-3 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/60"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>당첨 무효 처리</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 4: Settings & Privacy */}
        {activeTab === 'settings' && (
          <section className="grid grid-cols-1 gap-6 lg:grid-cols-[1.3fr_1fr]">
            <form onSubmit={handleSaveSettings} className="glass-panel space-y-4 rounded-2xl p-6">
              <h2 className="text-base font-bold text-white">행사 운영 및 개인정보 정책 설정</h2>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#39A5FF]/20 bg-[#06152E]/70 px-4 py-3">
                <div>
                  <div className="text-sm font-semibold text-white">참가자 등록 마감</div>
                  <div className="text-xs text-[#B7E5FF]/70">
                    활성화하면 등록 화면에서 신규 참가자 접수가 즉시 차단됩니다.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draftSettings.registrationClosed}
                  onChange={(e) =>
                    setDraftSettings((s) => ({ ...s, registrationClosed: e.target.checked }))
                  }
                  className="h-5 w-5 accent-[#246BFD]"
                />
              </label>

              <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-[#39A5FF]/20 bg-[#06152E]/70 px-4 py-3">
                <div>
                  <div className="text-sm font-semibold text-white">중복 당첨 허용</div>
                  <div className="text-xs text-[#B7E5FF]/70">
                    기본값은 꺼짐(중복 당첨 금지)입니다. 1인 다회 당첨이 필요할 때만 켜세요.
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={draftSettings.allowDuplicateWinners}
                  onChange={(e) =>
                    setDraftSettings((s) => ({ ...s, allowDuplicateWinners: e.target.checked }))
                  }
                  className="h-5 w-5 accent-[#246BFD]"
                />
              </label>

              <div>
                <label htmlFor="set-purpose" className="mb-1 block text-xs text-[#B7E5FF]">
                  개인정보 수집 목적 문구
                </label>
                <input
                  id="set-purpose"
                  type="text"
                  value={draftSettings.consentPurposeText}
                  onChange={(e) =>
                    setDraftSettings((s) => ({ ...s, consentPurposeText: e.target.value }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="set-retention" className="mb-1 block text-xs text-[#B7E5FF]">
                  개인정보 보유 및 파기 기간 문구
                </label>
                <input
                  id="set-retention"
                  type="text"
                  value={draftSettings.retentionPeriodText}
                  onChange={(e) =>
                    setDraftSettings((s) => ({ ...s, retentionPeriodText: e.target.value }))
                  }
                  className="w-full min-h-[42px] rounded-xl border border-[#39A5FF]/25 bg-[#06152E] px-3 text-sm text-white focus:border-[#39A5FF] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={savingSettings}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#246BFD] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#39A5FF] disabled:opacity-50"
              >
                {savingSettings ? '저장 중...' : '설정 저장'}
              </button>
            </form>

            <div className="glass-subtle flex flex-col justify-between space-y-4 rounded-2xl p-6">
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold text-white">시뮬레이션 데이터 관리</h3>
                    {mode === 'simulation' && (
                      <span className="font-mono-num text-xs font-semibold text-[#39A5FF]">
                        현재 {simParticipantCount}명
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#B7E5FF]/80">
                    리허설(시뮬레이션) 모드에서 발생한 테스트 당첨 기록과 데모 참가자 데이터를 브라우저 메모리에서만 관리합니다. 실제 Google Sheets 데이터에는 영향을 주지 않습니다.
                  </p>
                </div>

                {mode === 'simulation' && onSimSetCount && (
                  <div className="space-y-2.5 rounded-xl border border-[#39A5FF]/20 bg-[#06152E]/70 p-4">
                    <div className="text-xs font-semibold text-[#B7E5FF]">테스트 참가자 수 설정</div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {[2, 10, 30, 100].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            onSimSetCount(preset);
                            showNotice(`시뮬레이션 참가자 ${preset}명을 즉시 생성했습니다.`);
                          }}
                          className={`min-h-[38px] rounded-xl border text-xs font-semibold transition-colors ${
                            simParticipantCount === preset
                              ? 'border-[#39A5FF] bg-[#246BFD] text-white'
                              : 'border-[#39A5FF]/25 bg-[#0A2345] text-[#B7E5FF] hover:border-[#39A5FF]'
                          }`}
                        >
                          {preset}명
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        max={500}
                        aria-label="시뮬레이션 테스트 참가자 수 직접 입력"
                        value={customSimInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomSimInput(val);
                          const parsed = Number(val);
                          if (
                            val.trim() !== '' &&
                            Number.isFinite(parsed) &&
                            parsed >= 1 &&
                            parsed <= 500
                          ) {
                            const nextCount = Math.floor(parsed);
                            if (nextCount !== simParticipantCount) {
                              onSimSetCount(nextCount);
                            }
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const parsed = Number(customSimInput);
                            if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
                              showErr('1명 이상 500명 이하로 입력해 주세요.');
                              return;
                            }
                            const nextCount = Math.floor(parsed);
                            onSimSetCount(nextCount);
                            showNotice(`시뮬레이션 참가자 ${nextCount}명을 생성했습니다.`);
                          }
                        }}
                        className="min-h-[40px] w-full rounded-xl border border-[#39A5FF]/25 bg-[#0A2345] px-3 text-xs text-white focus:border-[#39A5FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const parsed = Number(customSimInput);
                          if (!Number.isFinite(parsed) || parsed < 1 || parsed > 500) {
                            showErr('1명 이상 500명 이하로 입력해 주세요.');
                            return;
                          }
                          const nextCount = Math.floor(parsed);
                          onSimSetCount(nextCount);
                          showNotice(`시뮬레이션 참가자 ${nextCount}명을 생성했습니다.`);
                        }}
                        className="min-h-[40px] shrink-0 rounded-xl border border-[#39A5FF]/35 bg-[#246BFD]/30 px-4 text-xs font-semibold text-white hover:bg-[#246BFD]/50"
                      >
                        적용
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleResetSimulation()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-rose-400/35 bg-rose-950/45 px-4 py-2.5 text-sm font-semibold text-rose-100 hover:bg-rose-900/60"
              >
                <RotateCcw className="h-4 w-4" />
                <span>시뮬레이션 데이터 초기화</span>
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Code.gs Extension Guide Modal */}
      {showCodeModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="code-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#020A18]/85 p-4 backdrop-blur-md"
        >
          <div className="glass-panel flex max-h-[88vh] w-full max-w-3xl flex-col rounded-2xl p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="code-guide-title" className="text-lg font-bold text-white">
                  Google Apps Script (Code.gs) 추첨·저장 확장 가이드
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#B7E5FF]/80">
                  기존 Code.gs에 없는 <span className="font-mono">draw</span>,{' '}
                  <span className="font-mono">drawHistory</span>,{' '}
                  <span className="font-mono">drawStatus</span>,{' '}
                  <span className="font-mono">invalidateWinner</span>,{' '}
                  <span className="font-mono">closeRegistration</span> 기능을 추가하는 코드입니다.
                  기존 <span className="font-mono">register / participants / count</span> 로직과 함께 배포해 주세요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCodeModal(false)}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
              >
                닫기
              </button>
            </div>

            <div className="mt-4 flex-1 overflow-auto rounded-xl border border-[#39A5FF]/20 bg-[#040E22] p-4">
              <pre className="font-mono text-xs leading-relaxed text-[#B7E5FF]">
                {appsScriptCode || '불러오는 중...'}
              </pre>
            </div>

            <div className="mt-4 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#246BFD] px-4 py-2 text-xs font-bold text-white hover:bg-[#39A5FF]"
              >
                {copiedCode ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                <span>{copiedCode ? '복사되었습니다' : 'Code.gs 코드 복사'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
