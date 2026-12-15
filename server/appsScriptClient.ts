import { URL } from 'node:url';

const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbyXsZBK8Bp-rPB0acOoZsT_-xo180_6QVWCmX7IHo4bAFWjiif8FKKpBMx4o6xP8fHpdA/exec';

const hosts = new Set(['script.google.com', 'script.googleusercontent.com']);
const readActions = new Set(['participants', 'drawHistory', 'drawStatus']);

function env(name: string): string {
  return (process.env[name] || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
}
export function getAppsScriptSecret() {
  return env('LUCKY_DRAW_API_SECRET');
}

class UpstreamError extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, status?: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
export function getAppsScriptUrl(): string {
  let u: URL;
  try {
    u = new URL(env('LUCKY_DRAW_API_URL') || DEFAULT_APPS_SCRIPT_URL);
  } catch {
    throw new UpstreamError('INVALID_API_URL');
  }
  if (
    u.origin !== 'https://script.google.com' ||
    u.username ||
    u.password ||
    !/^\/macros\/(?:s|a\/[^/]+\/s)\/[\w-]+\/exec\/?$/.test(u.pathname)
  ) {
    throw new UpstreamError('INVALID_API_URL');
  }
  u.pathname = u.pathname.replace(/\/$/, '');
  return u.href;
}

export function connectionFlags() {
  let urlValid = true;
  try {
    getAppsScriptUrl();
  } catch {
    urlValid = false;
  }
  return {
    urlValid,
    urlSource: env('LUCKY_DRAW_API_URL') ? 'environment' : 'default',
    secretConfigured: !!getAppsScriptSecret(),
    passcodeConfigured: !!env('ADMIN_PASSCODE'),
    adminHashConfigured: !!env('ADMIN_PASSWORD_HASH'),
  };
}

async function request(body?: string, timeout = 14000) {
  let url = getAppsScriptUrl();
  const signal = AbortSignal.timeout(timeout);
  for (let hop = 0; hop < 5; hop++) {
    const res = await fetch(url, {
      signal,
      redirect: 'manual',
      method: body ? 'POST' : 'GET',
      headers: body
        ? { 'Content-Type': 'application/json', Accept: 'application/json' }
        : { Accept: 'application/json, text/plain' },
      body,
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      await res.body?.cancel();
      const location = res.headers.get('location');
      if (!location) throw new UpstreamError('MISSING_REDIRECT', res.status);
      const target = new URL(location, url);
      if (target.hostname === 'accounts.google.com')
        throw new UpstreamError('LOGIN_REQUIRED', res.status);
      if (
        target.protocol !== 'https:' ||
        target.port ||
        target.username ||
        target.password ||
        !hosts.has(target.hostname)
      )
        throw new UpstreamError('BLOCKED_REDIRECT', res.status);
      // Apps Script ContentService redirects to a single-use URL. Never forward the token.
      if (body && [307, 308].includes(res.status) && target.hostname !== 'script.googleusercontent.com')
        throw new UpstreamError('BLOCKED_REDIRECT', res.status);
      body = undefined;
      url = target.href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new UpstreamError(
        [401, 403].includes(res.status)
          ? 'LOGIN_REQUIRED'
          : res.status === 404
            ? 'DEPLOYMENT_NOT_FOUND'
            : res.status === 429
              ? 'QUOTA'
              : 'UPSTREAM_HTTP',
        res.status,
      );
    }
    const raw = (await res.text()).trim();
    if (raw.startsWith('<'))
      throw new UpstreamError(
        /accounts\.google\.com|ServiceLogin/i.test(raw) ? 'LOGIN_REQUIRED' : 'HTML_RESPONSE',
        res.status,
      );
    return raw;
  }
  throw new UpstreamError('REDIRECT_LIMIT');
}

function classify(err: unknown) {
  if (err instanceof UpstreamError) return err;
  return new UpstreamError(
    err instanceof Error && ['AbortError', 'TimeoutError'].includes(err.name)
      ? 'TIMEOUT'
      : 'NETWORK_ERROR',
  );
}
export async function checkAppsScriptHealth() {
  try {
    const reachable = (await request(undefined, 6000)) === 'API_RUNNING';
    return { reachable, statusText: reachable ? 'API_RUNNING' : 'UNEXPECTED_HEALTH_RESPONSE' };
  } catch (err) {
    return { reachable: false, statusText: classify(err).code };
  }
}
export interface AppsScriptResult<T = Record<string, unknown>> {
  ok: boolean;
  code: string;
  message: string;
  data?: T;
}
const messages: Record<string, string> = {
  API_SECRET_NOT_CONFIGURED: '서버의 LUCKY_DRAW_API_SECRET 설정을 확인하세요.',
  INVALID_API_URL: 'LUCKY_DRAW_API_URL에 웹 앱의 /exec 주소를 지정하세요.',
  UNAUTHORIZED: 'Apps Script API_SECRET과 서버 비밀키가 일치하는지 확인하세요.',
  LOGIN_REQUIRED: 'Apps Script 웹 앱 접근 권한과 실행 계정을 확인하세요.',
  DEPLOYMENT_NOT_FOUND: 'Apps Script 배포 주소를 확인하세요.',
  UNKNOWN_ACTION: 'Apps Script 배포 버전에서 이 요청을 지원하지 않습니다.',
  INVALID_JSON_RESPONSE: 'Apps Script 응답이 JSON 형식이 아닙니다.',
  INVALID_RESPONSE: 'Apps Script 응답에 필요한 데이터가 없습니다.',
  HTML_RESPONSE: 'Apps Script가 HTML을 반환했습니다. 실행 기록과 배포 권한을 확인하세요.',
  TIMEOUT: 'Apps Script 응답 시간이 초과되었습니다.',
  NETWORK_ERROR: 'Apps Script 네트워크 연결에 실패했습니다.',
  QUOTA: 'Apps Script 호출 한도를 확인하세요.',
  SHEET_ERROR: '연결된 스프레드시트와 실행 계정 권한을 확인하세요.',
  SCRIPT_ERROR: 'Apps Script 실행 중 오류가 발생했습니다.',
  DUPLICATE: '이미 등록된 참가자입니다.',
  CLOSED: '접수가 마감되었습니다.',
  PRIZE_FULL: '경품 정원이 찼습니다.',
  NO_ELIGIBLE_CANDIDATES: '추첨 가능한 대상자가 없습니다.',
  NOT_FOUND: '해당 기록을 찾을 수 없습니다.',
  INVALID_PARAMS: '요청 내용을 확인하세요.',
};
function validate(action: string, data: Record<string, unknown>) {
  const rows = (v: unknown) =>
    Array.isArray(v) && v.every((item) => item && typeof item === 'object' && !Array.isArray(item));
  if (
    (action === 'participants' && !rows(data.participants)) ||
    (action === 'drawHistory' && (!rows(data.winners) || !rows(data.history))) ||
    (action === 'drawStatus' &&
      ![data.validCount, data.totalParticipants, data.participantCount].some(Number.isFinite))
  )
    throw new UpstreamError('INVALID_RESPONSE', 200);
}
export async function callAppsScriptPost<T extends Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<AppsScriptResult<T>> {
  const start = Date.now();
  try {
    const token = getAppsScriptSecret();
    if (!token) throw new UpstreamError('API_SECRET_NOT_CONFIGURED');
    const body = JSON.stringify({ ...payload, action, token });
    let raw: string;
    try {
      raw = await request(body);
    } catch (err) {
      const e = classify(err);
      if (
        !readActions.has(action) ||
        !(e.code === 'NETWORK_ERROR' || [502, 503, 504].includes(e.status || 0))
      )
        throw e;
      raw = await request(body, 6000);
    }
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new UpstreamError('INVALID_JSON_RESPONSE', 200);
    }
    if (!data || typeof data.success !== 'boolean') throw new UpstreamError('INVALID_RESPONSE', 200);
    if (!data.success) {
      const code =
        typeof data.code === 'string' && Object.hasOwn(messages, data.code) ? data.code : 'API_ERROR';
      throw new UpstreamError(code, 200);
    }
    validate(action, data);
    return {
      ok: true,
      code: typeof data.code === 'string' ? data.code : 'OK',
      message: '',
      data: data as T,
    };
  } catch (err) {
    const { code, status } = classify(err);
    console.warn('apps_script_failure', {
      action,
      code,
      httpStatus: status,
      elapsedMs: Date.now() - start,
      ...connectionFlags(),
    });
    return {
      ok: false,
      code,
      message: (messages[code] || 'Google Apps Script 요청 실패') + ' [' + code + ']',
    };
  }
}
