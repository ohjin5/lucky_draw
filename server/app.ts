import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  callAppsScriptPost,
  checkAppsScriptHealth,
  getAppsScriptSecret,
} from './appsScriptClient.ts';
import {
  claimInitialAdminPassword,
  clearAdminSessionCookie,
  getAuthStatus,
  isRequestAuthenticated,
  requireAdminAuth,
  setAdminSessionCookie,
  verifyAdminPassword,
  verifyCsrfAndOrigin,
} from './auth.ts';
import { DuplicateSubmissionGuard, SlidingWindowRateLimiter } from './rateLimit.ts';
import {
  addDemoParticipant,
  deletePrize,
  executeSimulationDraw,
  getDemoParticipantsPayload,
  getExcludedIds,
  getPrizes,
  getSettings,
  getWinnersAndHistory,
  invalidateSimulationWinner,
  resetSimulationData,
  toggleExcludedId,
  updateSettings,
  upsertPrize,
} from './rehearsalStore.ts';
import {
  getEligibleCandidates,
  normalizeParticipants,
  normalizePrizes,
  sanitizeField,
  validateRegistrationInput,
} from '../src/utils/drawLogic.ts';
import type { OperationMode, Participant, WinnerRecord } from '../src/types/luckyDraw.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApiApp(): express.Express {
  const app = express();

  app.set('trust proxy', 1);

  // Guard for serverless runtimes (such as Vercel) that pre-consume the stream and populate req.body
  // without setting Express's internal req._body flag.
  app.use((req, _res, next) => {
    const rawBody = req.body as unknown;
    if (rawBody !== undefined && rawBody !== null) {
      let textBody: string | null = null;
      if (Buffer.isBuffer(rawBody)) {
        textBody = rawBody.toString('utf8');
      } else if (typeof rawBody === 'string') {
        textBody = rawBody;
      }

      if (textBody !== null) {
        const trimmed = textBody.trim();
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');
        if (contentType.includes('application/json') || contentType.includes('+json') || looksLikeJson) {
          if (!trimmed) {
            req.body = {};
          } else {
            try {
              req.body = JSON.parse(trimmed);
            } catch {
              const err = new Error('Invalid JSON body') as Error & { status?: number };
              err.status = 400;
              next(err);
              return;
            }
          }
        }
        (req as express.Request & { _body?: boolean })._body = true;
      } else if (typeof rawBody === 'object') {
        const hasKeys = Object.keys(rawBody as Record<string, unknown>).length > 0;
        if (hasKeys || req.readableEnded || !req.readable) {
          (req as express.Request & { _body?: boolean })._body = true;
        }
      }
    }
    next();
  });

  app.use(express.json({ limit: '100kb' }));

  const registerIpLimiter = new SlidingWindowRateLimiter(12, 60_000);
  const loginIpLimiter = new SlidingWindowRateLimiter(10, 60_000);
  const duplicateClickGuard = new DuplicateSubmissionGuard(4_500);
  const liveDrawIdempotencyCache = new Map<string, WinnerRecord>();

  function getClientIp(req: express.Request): string {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) {
      return fwd.split(',')[0].trim();
    }
    return req.ip || req.socket?.remoteAddress || 'unknown';
  }

  // Public health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: '2026-infosec-festa-lucky-draw' });
  });

  // Public registration configuration (never exposes secrets, Forms URL, or participant list)
  app.get('/api/config/public', (_req, res) => {
    const settings = getSettings();
    const secretConfigured = getAppsScriptSecret().length > 0;
    res.json({
      registrationClosed: settings.registrationClosed,
      retentionPeriodText: settings.retentionPeriodText,
      consentPurposeText: settings.consentPurposeText,
      consentItemsText: settings.consentItemsText,
      consentRefusalNotice: settings.consentRefusalNotice,
      appsScriptSecretConfigured: secretConfigured,
    });
  });

  // Public participant registration endpoint
  app.post('/api/register', verifyCsrfAndOrigin, async (req, res) => {
    const settings = getSettings();
    if (settings.registrationClosed) {
      res.status(403).json({
        success: false,
        code: 'REGISTRATION_CLOSED',
        message: '참가자 등록이 마감되었습니다.',
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;

    // Honeypot anti-bot check
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      res.status(400).json({
        success: false,
        code: 'INVALID_REQUEST',
        message: '잘못된 요청입니다.',
      });
      return;
    }

    const clientIp = getClientIp(req);
    const rateCheck = registerIpLimiter.check(clientIp);
    if (!rateCheck.allowed) {
      res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: `요청이 너무 많습니다. ${rateCheck.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
      return;
    }

    const validation = validateRegistrationInput({
      department: body.department,
      name: body.name,
      agreed: body.agreed,
    });

    if (!validation.valid) {
      res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: validation.error,
      });
      return;
    }

    const dedupeKey = `${validation.department}:${validation.name}`;
    if (!duplicateClickGuard.acquire(dedupeKey)) {
      res.status(429).json({
        success: false,
        code: 'RAPID_DUPLICATE',
        message: '이미 등록 요청이 처리 중입니다. 잠시만 기다려 주세요.',
      });
      return;
    }

    const isSimulationOnly = body.simulationMode === true && getAppsScriptSecret().length === 0;

    if (isSimulationOnly) {
      const simResult = addDemoParticipant(validation.department, validation.name);
      if (!simResult.ok) {
        res.status(simResult.code === 'DUPLICATE' ? 409 : 400).json({
          success: false,
          code: simResult.code,
          message: simResult.message,
        });
        return;
      }
      res.json({
        success: true,
        code: 'REGISTERED_SIMULATION',
        mode: 'simulation',
        message: simResult.message,
        participant: simResult.participant,
      });
      return;
    }

    const apiResult = await callAppsScriptPost<{
      success?: boolean;
      code?: string;
      message?: string;
      participant?: Participant;
    }>('register', {
      department: validation.department,
      name: validation.name,
      agreed: true,
    });

    if (!apiResult.ok) {
      const isDuplicate = apiResult.code === 'DUPLICATE';
      const isMissingSecret = apiResult.code === 'API_SECRET_NOT_CONFIGURED';
      res.status(isDuplicate ? 409 : isMissingSecret ? 503 : 502).json({
        success: false,
        code: apiResult.code,
        message: isDuplicate
          ? '이미 등록된 참가자입니다.'
          : isMissingSecret
            ? 'Google Apps Script API 비밀키가 설정되지 않아 실제 등록을 진행할 수 없습니다.'
            : apiResult.message || '등록 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.',
      });
      return;
    }

    res.json({
      success: true,
      code: apiResult.code || 'REGISTERED',
      mode: 'live',
      message: apiResult.message || '행운권 등록이 완료되었습니다!',
      participant: apiResult.data?.participant || {
        id: 'LIVE',
        number: 0,
        department: validation.department,
        name: validation.name,
        timestamp: new Date().toISOString(),
      },
    });
  });

  // Admin Auth Status
  const handleAdminAuthStatus: express.RequestHandler = (req, res) => {
    const authStatus = getAuthStatus();
    res.json({
      authenticated: isRequestAuthenticated(req),
      needsFirstRunSetup: authStatus.needsFirstRunSetup,
      authSource: authStatus.authSource,
      authMethod: authStatus.authMethod,
      envRequired: authStatus.envRequired,
    });
  };
  app.get('/api/admin/auth/status', handleAdminAuthStatus);
  app.get('/api/admin/auth-status', handleAdminAuthStatus);

  // First-run Admin Passcode Setup (only when env passcode/hash is unset)
  const handleAdminAuthClaim: express.RequestHandler = (req, res) => {
    const password = String((req.body as { password?: unknown })?.password || '');
    const claim = claimInitialAdminPassword(password);
    if (!claim.ok) {
      const status =
        claim.code === 'ALREADY_CONFIGURED'
          ? 409
          : claim.code === 'SERVER_ENV_REQUIRED'
            ? 503
            : 400;
      res.status(status).json({
        success: false,
        code: claim.code || 'CLAIM_FAILED',
        needsFirstRunSetup: false,
        message: claim.error,
      });
      return;
    }
    const sessionToken = setAdminSessionCookie(req, res);
    res.json({ success: true, authenticated: true, sessionToken });
  };
  app.post('/api/admin/auth/claim', verifyCsrfAndOrigin, handleAdminAuthClaim);
  app.post('/api/admin/claim', verifyCsrfAndOrigin, handleAdminAuthClaim);

  // Admin Login (handled strictly on Node server, never forwarded to Apps Script or SPA HTML)
  const handleAdminLogin: express.RequestHandler = (req, res) => {
    const rate = loginIpLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: `로그인 시도가 너무 많습니다. ${rate.retryAfterSec}초 후 다시 시도해 주세요.`,
      });
      return;
    }

    const authStatus = getAuthStatus();
    if (authStatus.authSource === 'invalid_config') {
      res.status(500).json({
        success: false,
        code: 'INVALID_AUTH_CONFIG',
        message:
          'ADMIN_PASSWORD_HASH 값이 올바른 해시 형식($2b$... 또는 scrypt:...)이 아닙니다. 평문 비밀번호 대신 해시값을 등록하거나, 임시로 ADMIN_PASSCODE만 사용하려면 ADMIN_PASSWORD_HASH를 비워 주세요.',
      });
      return;
    }

    if (authStatus.envRequired) {
      res.status(503).json({
        success: false,
        code: 'AUTH_NOT_CONFIGURED',
        message:
          '서버 환경변수(ADMIN_PASSWORD_HASH 또는 ADMIN_PASSCODE)가 설정되지 않았습니다. Vercel Settings → Environment Variables에 등록 후 재배포해 주세요.',
      });
      return;
    }

    if (authStatus.needsFirstRunSetup) {
      res.status(400).json({
        success: false,
        code: 'FIRST_RUN_SETUP_REQUIRED',
        message: '초기 관리자 비밀번호를 먼저 설정해 주세요.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as {
      password?: unknown;
      passcode?: unknown;
    };
    const password =
      typeof body.password === 'string'
        ? body.password
        : typeof body.passcode === 'string'
          ? body.passcode
          : '';

    if (!password.trim()) {
      res.status(400).json({
        success: false,
        code: 'PASSWORD_REQUIRED',
        message: '관리자 비밀번호를 입력해 주세요.',
      });
      return;
    }

    if (!verifyAdminPassword(password)) {
      res.status(401).json({
        success: false,
        code: 'INVALID_PASSWORD',
        message: '관리자 비밀번호가 올바르지 않습니다.',
      });
      return;
    }

    const sessionToken = setAdminSessionCookie(req, res);
    res.json({ success: true, authenticated: true, sessionToken });
  };
  app.post('/api/admin/auth/login', verifyCsrfAndOrigin, handleAdminLogin);
  app.post('/api/admin/login', verifyCsrfAndOrigin, handleAdminLogin);

  // Admin Logout
  const handleAdminLogout: express.RequestHandler = (req, res) => {
    clearAdminSessionCookie(req, res);
    res.json({ success: true });
  };
  app.post('/api/admin/auth/logout', verifyCsrfAndOrigin, handleAdminLogout);
  app.post('/api/admin/logout', verifyCsrfAndOrigin, handleAdminLogout);

  // Protected Admin Routes
  app.get('/api/admin/status', requireAdminAuth, async (_req, res) => {
    const secretConfigured = getAppsScriptSecret().length > 0;
    const health = await checkAppsScriptHealth();
    let drawSupported = false;

    if (secretConfigured && health.reachable) {
      const probe = await callAppsScriptPost('drawStatus', {});
      drawSupported = probe.ok;
    }

    const authStatus = getAuthStatus();
    res.json({
      appsScriptUrlConfigured: true,
      appsScriptSecretConfigured: secretConfigured,
      appsScriptReachable: health.reachable,
      appsScriptDrawSupported: drawSupported,
      appsScriptStatusText: health.statusText,
      authConfigured: !authStatus.needsFirstRunSetup,
      needsFirstRunSetup: authStatus.needsFirstRunSetup,
      mode: secretConfigured && health.reachable ? 'live' : 'simulation',
    });
  });

  app.get('/api/admin/participants', requireAdminAuth, async (req, res) => {
    const requestedMode = (req.query.mode as OperationMode) || 'live';
    const secretConfigured = getAppsScriptSecret().length > 0;
    const excludedIds = getExcludedIds();

    if (requestedMode === 'simulation') {
      const demo = getDemoParticipantsPayload();
      res.json({
        success: true,
        mode: 'simulation',
        ...demo,
      });
      return;
    }

    if (!secretConfigured) {
      res.status(503).json({
        success: false,
        mode: 'live',
        code: 'API_SECRET_NOT_CONFIGURED',
        message: 'Google Apps Script API 비밀키(LUCKY_DRAW_API_SECRET)가 설정되지 않았습니다.',
        totalResponses: 0,
        validCount: 0,
        duplicateCount: 0,
        participantCount: 0,
        participants: [],
      });
      return;
    }

    const apiRes = await callAppsScriptPost<{
      totalResponses?: number;
      validCount?: number;
      duplicateCount?: number;
      participantCount?: number;
      participants?: Participant[];
    }>('participants', {});

    if (!apiRes.ok) {
      res.status(502).json({
        success: false,
        mode: 'live',
        code: apiRes.code,
        message: apiRes.message,
        totalResponses: 0,
        validCount: 0,
        duplicateCount: 0,
        participantCount: 0,
        participants: [],
      });
      return;
    }

    const normalized = normalizeParticipants(apiRes.data?.participants || []);
    const participants = normalized.map((p) => ({
      ...p,
      excluded: p.excluded || excludedIds.has(p.id),
    }));

    res.json({
      success: true,
      mode: 'live',
      totalResponses: Number(apiRes.data?.totalResponses ?? participants.length),
      validCount: Number(apiRes.data?.validCount ?? participants.length),
      duplicateCount: Number(apiRes.data?.duplicateCount ?? 0),
      participantCount: participants.length,
      participants,
    });
  });

  app.get('/api/admin/draw/status', requireAdminAuth, async (req, res) => {
    const requestedMode = (req.query.mode as OperationMode) || 'live';
    if (requestedMode === 'simulation') {
      const sim = getWinnersAndHistory();
      const demo = getDemoParticipantsPayload();
      const activeWinners = sim.winners.filter((w) => w.status === 'CONFIRMED').length;
      res.json({
        success: true,
        mode: 'simulation',
        drawStatusSupported: true,
        registrationClosed: getSettings().registrationClosed,
        totalParticipants: demo.validCount,
        validCount: demo.validCount,
        availableCount: Math.max(0, demo.validCount - activeWinners),
        eligibleCount: Math.max(0, demo.validCount - activeWinners),
        activeWinners,
        activeWinnerCount: activeWinners,
        prizes: getPrizes(),
        winners: sim.winners,
      });
      return;
    }

    if (!getAppsScriptSecret()) {
      res.status(503).json({
        success: false,
        mode: 'live',
        code: 'API_SECRET_NOT_CONFIGURED',
        message: 'Google Apps Script API 비밀키(LUCKY_DRAW_API_SECRET)가 설정되지 않았습니다.',
      });
      return;
    }

    const statusRes = await callAppsScriptPost<{
      registrationClosed?: boolean;
      totalParticipants?: number;
      validCount?: number;
      participantCount?: number;
      duplicateCount?: number;
      availableCount?: number;
      eligibleCount?: number;
      remainingCandidates?: number;
      candidateCount?: number;
      activeWinners?: number;
      activeWinnerCount?: number;
      winnerCount?: number;
      prizes?: unknown[];
      winners?: unknown[];
    }>('drawStatus', {});

    if (!statusRes.ok) {
      if (statusRes.code === 'UNKNOWN_ACTION' || statusRes.code === 'INVALID_JSON_RESPONSE') {
        res.json({
          success: true,
          mode: 'live',
          drawStatusSupported: false,
          registrationClosed: getSettings().registrationClosed,
        });
        return;
      }
      res.status(502).json({
        success: false,
        mode: 'live',
        code: statusRes.code,
        message: statusRes.message || 'Apps Script 추첨 상태(drawStatus) 조회에 실패했습니다.',
      });
      return;
    }

    const rawData = statusRes.data || {};
    const normalizedWinners: WinnerRecord[] | undefined = Array.isArray(rawData.winners)
      ? rawData.winners.map((raw) => {
          const w = (raw || {}) as Record<string, unknown>;
          const isInvalid = w.status === 'INVALIDATED' || w.invalidated === true;
          return {
            roundId: String(w.roundId ?? '').trim(),
            requestId: String(w.requestId ?? '').trim(),
            prizeId: String(w.prizeId ?? '').trim(),
            prizeName: sanitizeField(String(w.prizeName ?? '')),
            prizeRank: sanitizeField(String(w.prizeRank ?? '')),
            participantId: String(w.participantId ?? w.id ?? '').trim(),
            participantNumber: Number(w.participantNumber ?? w.number ?? 0),
            department: sanitizeField(String(w.department ?? '')),
            name: sanitizeField(String(w.name ?? '')),
            drawnAt: String(w.drawnAt ?? ''),
            status: isInvalid ? 'INVALIDATED' : 'CONFIRMED',
            source: 'live',
          };
        })
      : undefined;

    const normalizedPrizes = Array.isArray(rawData.prizes)
      ? normalizePrizes(rawData.prizes)
      : undefined;

    const rawTotal =
      rawData.totalParticipants ?? rawData.validCount ?? rawData.participantCount;
    const totalParticipants =
      typeof rawTotal === 'number' && Number.isFinite(rawTotal) ? Math.max(0, rawTotal) : undefined;

    const rawActiveWinners =
      rawData.activeWinners ?? rawData.activeWinnerCount ?? rawData.winnerCount;
    const activeWinnerCount =
      typeof rawActiveWinners === 'number' && Number.isFinite(rawActiveWinners)
        ? Math.max(0, rawActiveWinners)
        : normalizedWinners
          ? normalizedWinners.filter((w) => w.status === 'CONFIRMED').length
          : undefined;

    const rawAvailable =
      rawData.availableCount ??
      rawData.eligibleCount ??
      rawData.remainingCandidates ??
      rawData.candidateCount;
    const availableCount =
      typeof rawAvailable === 'number' && Number.isFinite(rawAvailable)
        ? Math.max(0, rawAvailable)
        : undefined;

    res.json({
      success: true,
      mode: 'live',
      drawStatusSupported: true,
      registrationClosed: Boolean(rawData.registrationClosed),
      totalParticipants,
      validCount:
        typeof rawData.validCount === 'number' ? rawData.validCount : totalParticipants,
      availableCount,
      eligibleCount: availableCount,
      activeWinners: activeWinnerCount,
      activeWinnerCount,
      duplicateCount: rawData.duplicateCount,
      prizes: normalizedPrizes,
      winners: normalizedWinners,
    });
  });

  app.post('/api/admin/participants/exclude', requireAdminAuth, verifyCsrfAndOrigin, (req, res) => {
    const body = (req.body || {}) as { participantId?: unknown; excluded?: unknown };
    const participantId = String(body.participantId || '').trim();
    if (!participantId) {
      res.status(400).json({ success: false, message: '참가자 ID가 필요합니다.' });
      return;
    }
    toggleExcludedId(participantId, body.excluded === true);
    res.json({ success: true, participantId, excluded: body.excluded === true });
  });

  app.get('/api/admin/prizes', requireAdminAuth, (_req, res) => {
    res.json({ success: true, prizes: getPrizes() });
  });

  app.post('/api/admin/prizes', requireAdminAuth, verifyCsrfAndOrigin, (req, res) => {
    const body = (req.body || {}) as {
      id?: string;
      rank?: string;
      name?: string;
      quantity?: number;
      order?: number;
      isGrandPrize?: boolean;
    };
    const rank = String(body.rank || '').trim();
    const name = String(body.name || '').trim();
    if (!rank || !name) {
      res.status(400).json({ success: false, message: '경품 등급과 경품명을 입력해 주세요.' });
      return;
    }
    const prize = upsertPrize({
      id: body.id,
      rank: rank.slice(0, 20),
      name: name.slice(0, 80),
      quantity: Math.min(500, Math.max(1, Number(body.quantity) || 1)),
      order: Number(body.order) || 1,
      isGrandPrize: Boolean(body.isGrandPrize),
    });
    res.json({ success: true, prize, prizes: getPrizes() });
  });

  app.delete('/api/admin/prizes/:id', requireAdminAuth, verifyCsrfAndOrigin, (req, res) => {
    const deleted = deletePrize(String(req.params.id || ''));
    if (!deleted) {
      res.status(404).json({ success: false, message: '경품을 찾을 수 없습니다.' });
      return;
    }
    res.json({ success: true, prizes: getPrizes() });
  });

  app.get('/api/admin/draw/history', requireAdminAuth, async (req, res) => {
    const mode = (req.query.mode as OperationMode) || 'live';
    if (mode === 'live' && getAppsScriptSecret().length > 0) {
      const apiRes = await callAppsScriptPost<{
        winners?: unknown[];
        history?: unknown[];
      }>('drawHistory', {});
      if (apiRes.ok) {
        const normalizedWinners = Array.isArray(apiRes.data?.winners)
          ? apiRes.data.winners.map((raw) => {
              const w = (raw || {}) as Record<string, unknown>;
              const isInvalid = w.status === 'INVALIDATED' || w.invalidated === true;
              return {
                ...w,
                roundId: String(w.roundId ?? ''),
                requestId: String(w.requestId ?? ''),
                prizeId: String(w.prizeId ?? ''),
                prizeName: sanitizeField(String(w.prizeName ?? '')),
                prizeRank: sanitizeField(String(w.prizeRank ?? '')),
                participantId: String(w.participantId ?? w.id ?? '').trim(),
                participantNumber: Number(w.participantNumber ?? w.number ?? 0),
                department: sanitizeField(String(w.department ?? '')),
                name: sanitizeField(String(w.name ?? '')),
                drawnAt: String(w.drawnAt ?? ''),
                status: isInvalid ? 'INVALIDATED' : 'CONFIRMED',
                source: 'live',
              } as WinnerRecord;
            })
          : [];
        res.json({
          success: true,
          mode: 'live',
          sheetsConnected: true,
          winners: normalizedWinners,
          history: apiRes.data?.history || [],
        });
        return;
      }
      res.json({
        success: true,
        mode: 'live',
        sheetsConnected: false,
        code: apiRes.code,
        message: 'Apps Script에 drawHistory 액션이 아직 배포되지 않았습니다.',
        winners: [],
        history: [],
      });
      return;
    }

    const sim = getWinnersAndHistory();
    res.json({
      success: true,
      mode: 'simulation',
      sheetsConnected: false,
      winners: sim.winners,
      history: sim.history,
    });
  });

  app.post('/api/admin/draw/execute', requireAdminAuth, verifyCsrfAndOrigin, async (req, res) => {
    const body = (req.body || {}) as {
      requestId?: string;
      prizeId?: string;
      prizeRank?: string;
      prizeName?: string;
      mode?: OperationMode;
      excludedIds?: unknown[];
    };
    const requestId = String(body.requestId || '').trim();
    const prizeId = String(body.prizeId || '').trim();
    const mode: OperationMode = body.mode === 'simulation' ? 'simulation' : 'live';

    if (!requestId || !prizeId) {
      res.status(400).json({ success: false, message: '추첨 요청 ID와 경품 ID가 필요합니다.' });
      return;
    }

    const prizes = getPrizes();
    const storedPrize = prizes.find((p) => p.id === prizeId);
    const prizeRank = storedPrize?.rank || sanitizeField(body.prizeRank) || '경품';
    const prizeName = storedPrize?.name || sanitizeField(body.prizeName) || '';

    if (mode === 'simulation' && !storedPrize) {
      res.status(404).json({ success: false, message: '선택한 경품을 찾을 수 없습니다.' });
      return;
    }

    const settings = getSettings();
    const bodyExcluded = Array.isArray(body.excludedIds)
      ? body.excludedIds.map((id) => String(id || '').trim()).filter(Boolean)
      : [];
    const excludedIds = Array.from(new Set([...getExcludedIds(), ...bodyExcluded]));

    if (mode === 'live') {
      const cached = liveDrawIdempotencyCache.get(requestId);
      if (cached) {
        res.json({
          success: true,
          mode: 'live',
          idempotent: true,
          winnerRecord: cached,
        });
        return;
      }

      if (!getAppsScriptSecret()) {
        res.status(503).json({
          success: false,
          code: 'API_SECRET_NOT_CONFIGURED',
          message:
            'LUCKY_DRAW_API_SECRET이 설정되지 않아 실제 추첨을 실행할 수 없습니다. 시뮬레이션 모드를 사용하거나 비밀키를 설정해 주세요.',
        });
        return;
      }

      const drawRes = await callAppsScriptPost<{
        winner?: Record<string, unknown>;
        department?: string;
        name?: string;
        participantId?: string;
        prizeName?: string;
        candidateCount?: number;
      }>('draw', {
        requestId,
        prizeId,
        prizeRank,
        prizeName,
        prizeQuantity: storedPrize?.quantity,
        allowDuplicates: settings.allowDuplicateWinners,
        excludedIds,
      });

      const rawWinnerObj =
        drawRes.data?.winner && typeof drawRes.data.winner === 'object'
          ? drawRes.data.winner
          : drawRes.data && typeof drawRes.data.name === 'string'
            ? (drawRes.data as Record<string, unknown>)
            : null;

      if (!drawRes.ok || !rawWinnerObj) {
        const notImplemented =
          drawRes.code === 'UNKNOWN_ACTION' || drawRes.code === 'INVALID_JSON_RESPONSE';
        res.status(notImplemented ? 501 : 502).json({
          success: false,
          code: notImplemented ? 'APPS_SCRIPT_DRAW_NOT_IMPLEMENTED' : drawRes.code,
          message: notImplemented
            ? '현재 배포된 Apps Script(Code.gs)에 draw 추첨 API가 아직 구현되지 않았습니다. [관리자 설정 -> Apps Script 연동 가이드]의 확장 코드를 배포하거나 리허설(시뮬레이션) 모드로 테스트하세요.'
            : drawRes.message || 'Google Sheets 당첨자 저장에 실패하여 추첨을 시작하지 않았습니다.',
        });
        return;
      }

      const rawW = rawWinnerObj;
      const isInvalid = rawW.status === 'INVALIDATED' || rawW.invalidated === true;
      const winnerRecord: WinnerRecord = {
        roundId: String(rawW.roundId ?? `ROUND-${Date.now()}`).trim(),
        requestId: String(rawW.requestId ?? requestId).trim(),
        prizeId: String(rawW.prizeId ?? prizeId).trim(),
        prizeRank: sanitizeField(String(rawW.prizeRank ?? prizeRank)) || prizeRank,
        prizeName: sanitizeField(String(rawW.prizeName ?? prizeName)) || prizeName,
        participantId: String(rawW.participantId ?? rawW.id ?? '').trim(),
        participantNumber: Number(rawW.participantNumber ?? rawW.number ?? 0),
        department: sanitizeField(String(rawW.department ?? '')),
        name: sanitizeField(String(rawW.name ?? '')),
        drawnAt: String(
          rawW.drawnAt ?? new Date().toISOString().replace('T', ' ').slice(0, 19)
        ).trim(),
        status: isInvalid ? 'INVALIDATED' : 'CONFIRMED',
        source: 'live',
      };

      liveDrawIdempotencyCache.set(requestId, winnerRecord);

      res.json({
        success: true,
        mode: 'live',
        idempotent: drawRes.code === 'DRAW_IDEMPOTENT',
        winnerRecord,
        candidateCount: drawRes.data?.candidateCount,
      });
      return;
    }

    // Simulation / Rehearsal mode: strictly isolated from live Apps Script participants
    const allParticipants = normalizeParticipants(getDemoParticipantsPayload().participants);
    const { winners } = getWinnersAndHistory();
    const candidates = getEligibleCandidates(
      allParticipants,
      winners,
      getExcludedIds(),
      settings.allowDuplicateWinners
    );

    const simDraw = executeSimulationDraw({
      requestId,
      prizeId,
      candidates,
    });

    if (!simDraw.ok || !simDraw.winnerRecord) {
      res.status(400).json({
        success: false,
        code: 'DRAW_FAILED',
        message: simDraw.message || '시뮬레이션 추첨 실행에 실패했습니다.',
      });
      return;
    }

    res.json({
      success: true,
      mode: 'simulation',
      winnerRecord: simDraw.winnerRecord,
      candidateCount: simDraw.candidateCount,
      candidates,
    });
  });

  app.post('/api/admin/draw/invalidate', requireAdminAuth, verifyCsrfAndOrigin, async (req, res) => {
    const body = (req.body || {}) as {
      roundId?: string;
      reason?: string;
      mode?: OperationMode;
      participantId?: string;
      markAbsent?: boolean;
    };
    const roundId = String(body.roundId || '').trim();
    const reason = String(body.reason || '관리자 무효 처리').trim().slice(0, 120);
    const participantId = String(body.participantId || '').trim();
    const markAbsent = body.markAbsent === true;
    const mode: OperationMode = body.mode === 'simulation' ? 'simulation' : 'live';

    if (!roundId) {
      res.status(400).json({ success: false, message: '회차 ID가 필요합니다.' });
      return;
    }

    if (mode === 'live') {
      const apiRes = await callAppsScriptPost('invalidateWinner', {
        roundId,
        reason,
        participantId,
        markAbsent,
      });
      if (!apiRes.ok) {
        res.status(apiRes.code === 'UNKNOWN_ACTION' ? 501 : 502).json({
          success: false,
          code: apiRes.code,
          message: apiRes.message,
        });
        return;
      }
      if (markAbsent && participantId) {
        toggleExcludedId(participantId, true);
      }
      res.json({ success: true, mode: 'live' });
      return;
    }

    const simRes = invalidateSimulationWinner(roundId, reason);
    if (!simRes.ok) {
      res.status(400).json({ success: false, message: simRes.message });
      return;
    }
    res.json({ success: true, mode: 'simulation' });
  });

  app.get('/api/admin/settings', requireAdminAuth, (_req, res) => {
    res.json({ success: true, settings: getSettings() });
  });

  app.post('/api/admin/settings', requireAdminAuth, verifyCsrfAndOrigin, async (req, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};

    if (typeof body.registrationClosed === 'boolean') {
      patch.registrationClosed = body.registrationClosed;
      if (getAppsScriptSecret() && body.syncToAppsScript === true) {
        await callAppsScriptPost('closeRegistration', { closed: body.registrationClosed });
      }
    }
    if (typeof body.allowDuplicateWinners === 'boolean') {
      patch.allowDuplicateWinners = body.allowDuplicateWinners;
    }
    if (typeof body.retentionPeriodText === 'string' && body.retentionPeriodText.trim()) {
      patch.retentionPeriodText = body.retentionPeriodText.trim().slice(0, 200);
    }
    if (typeof body.consentPurposeText === 'string' && body.consentPurposeText.trim()) {
      patch.consentPurposeText = body.consentPurposeText.trim().slice(0, 200);
    }
    if (typeof body.consentItemsText === 'string' && body.consentItemsText.trim()) {
      patch.consentItemsText = body.consentItemsText.trim().slice(0, 120);
    }
    if (typeof body.consentRefusalNotice === 'string' && body.consentRefusalNotice.trim()) {
      patch.consentRefusalNotice = body.consentRefusalNotice.trim().slice(0, 250);
    }

    const updated = updateSettings(patch);
    res.json({ success: true, settings: updated });
  });

  app.post('/api/admin/simulation/reset', requireAdminAuth, verifyCsrfAndOrigin, (_req, res) => {
    resetSimulationData();
    res.json({ success: true });
  });

  app.get('/api/admin/apps-script-code', requireAdminAuth, (_req, res) => {
    const candidatePaths = [
      path.resolve(process.cwd(), 'apps-script', 'Code.gs'),
      path.resolve(__dirname, '..', 'apps-script', 'Code.gs'),
      path.resolve(__dirname, 'apps-script', 'Code.gs'),
    ];
    for (const codePath of candidatePaths) {
      try {
        if (fs.existsSync(codePath)) {
          const code = fs.readFileSync(codePath, 'utf8');
          res.json({ success: true, code });
          return;
        }
      } catch {
        // try next path
      }
    }
    res.status(404).json({ success: false, message: 'Code.gs 파일을 읽을 수 없습니다.' });
  });

  // Guarantee all unknown /api/* routes and /api/* errors return JSON (never HTML)
  app.all('/api/*', (_req, res) => {
    res.status(404).json({
      success: false,
      code: 'API_NOT_FOUND',
      message: '요청한 API 경로를 찾을 수 없습니다.',
    });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ): void => {
      if (!req.path.startsWith('/api/')) {
        next(err);
        return;
      }
      const status =
        typeof (err as { status?: unknown })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        success: false,
        code: status === 400 ? 'INVALID_REQUEST_BODY' : 'INTERNAL_SERVER_ERROR',
        message:
          status === 400
            ? '잘못된 JSON 요청 본문입니다.'
            : '서버 요청 처리 중 오류가 발생했습니다.',
      });
    }
  );

  return app;
}

export const apiApp = createApiApp();
