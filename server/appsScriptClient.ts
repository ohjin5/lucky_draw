import { URL } from 'node:url';

const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbyXsZBK8Bp-rPB0acOoZsT_-xo180_6QVWCmX7IHo4bAFWjiif8FKKpBMx4o6xP8fHpdA/exec';

const ALLOWED_REDIRECT_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
]);

export function getAppsScriptUrl(): string {
  const raw = (process.env.LUCKY_DRAW_API_URL || DEFAULT_APPS_SCRIPT_URL).trim();
  const parsed = new URL(raw);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'script.google.com') {
    throw new Error('Invalid LUCKY_DRAW_API_URL: must be an https://script.google.com URL');
  }
  return parsed.toString();
}

export function getAppsScriptSecret(): string {
  return (process.env.LUCKY_DRAW_API_SECRET || '').trim();
}

function validateRedirectTarget(locationHeader: string, baseUrl: string): string {
  const target = new URL(locationHeader, baseUrl);
  if (target.protocol !== 'https:') {
    throw new Error(`Blocked insecure redirect protocol: ${target.protocol}`);
  }
  if (!ALLOWED_REDIRECT_HOSTS.has(target.hostname)) {
    throw new Error(`Blocked untrusted redirect host: ${target.hostname}`);
  }
  return target.toString();
}

async function fetchWithValidatedRedirects(
  initialUrl: string,
  init: RequestInit,
  timeoutMs = 12000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let currentUrl = initialUrl;
    let currentInit: RequestInit = {
      ...init,
      redirect: 'manual',
      signal: controller.signal,
    };

    for (let hop = 0; hop < 5; hop++) {
      const response = await fetch(currentUrl, currentInit);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect (${response.status}) missing Location header`);
        }
        currentUrl = validateRedirectTarget(location, currentUrl);
        // Never resend secret POST payload to redirect echo URL
        currentInit = {
          method: 'GET',
          headers: { Accept: 'application/json, text/plain, */*' },
          redirect: 'manual',
          signal: controller.signal,
        };
        continue;
      }
      return response;
    }

    throw new Error('Too many redirects from Google Apps Script');
  } finally {
    clearTimeout(timer);
  }
}

export async function checkAppsScriptHealth(): Promise<{
  reachable: boolean;
  statusText: string;
}> {
  try {
    const url = getAppsScriptUrl();
    const res = await fetchWithValidatedRedirects(url, { method: 'GET' }, 3500);
    const text = (await res.text()).trim();
    if (res.ok && text.includes('API_RUNNING')) {
      return { reachable: true, statusText: 'API_RUNNING' };
    }
    return {
      reachable: false,
      statusText: `HTTP ${res.status}: ${text.slice(0, 80)}`,
    };
  } catch (err) {
    return {
      reachable: false,
      statusText: err instanceof Error ? err.message : '연결 실패',
    };
  }
}

export interface AppsScriptResult<T = Record<string, unknown>> {
  ok: boolean;
  code: string;
  message: string;
  data?: T;
}

export async function callAppsScriptPost<T extends Record<string, unknown>>(
  action: string,
  payload: Record<string, unknown> = {}
): Promise<AppsScriptResult<T>> {
  const secret = getAppsScriptSecret();
  if (!secret) {
    return {
      ok: false,
      code: 'API_SECRET_NOT_CONFIGURED',
      message: '서버에 LUCKY_DRAW_API_SECRET 환경변수가 설정되지 않았습니다.',
    };
  }

  let url: string;
  try {
    url = getAppsScriptUrl();
  } catch (err) {
    return {
      ok: false,
      code: 'INVALID_API_URL',
      message: err instanceof Error ? err.message : '잘못된 Apps Script URL입니다.',
    };
  }

  try {
    const response = await fetchWithValidatedRedirects(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          ...payload,
          action,
          token: secret,
        }),
      },
      14000
    );

    const rawText = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        code: 'INVALID_JSON_RESPONSE',
        message: 'Google Apps Script가 올바른 JSON 응답을 반환하지 않았습니다.',
      };
    }

    const success = parsed.success === true;
    const code = typeof parsed.code === 'string' ? parsed.code : success ? 'OK' : 'API_ERROR';
    const message =
      typeof parsed.message === 'string'
        ? parsed.message
        : success
          ? '성공'
          : 'Google Apps Script 요청이 실패했습니다.';

    return {
      ok: success,
      code,
      message,
      data: parsed as T,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      code: isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isAbort
        ? 'Google Apps Script 응답 시간이 초과되었습니다.'
        : err instanceof Error
          ? err.message
          : 'Google Apps Script 연결 중 네트워크 오류가 발생했습니다.',
    };
  }
}
