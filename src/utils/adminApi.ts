let inMemorySessionToken: string | null = null;

export function setAdminSessionToken(token: string | null): void {
  inMemorySessionToken = token && token.trim() ? token.trim() : null;
}

export function getAdminSessionToken(): string | null {
  return inMemorySessionToken;
}

export interface SafeJsonResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  isJson: boolean;
  data: T | null;
  rawText: string;
}

export async function readSafeJsonResponse<T = Record<string, unknown>>(
  res: Response
): Promise<SafeJsonResult<T>> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();
  const hasJsonHeader =
    contentType.includes('application/json') || contentType.includes('+json');
  const looksLikeJson = trimmed.startsWith('{') || trimmed.startsWith('[');

  if (!trimmed || (!hasJsonHeader && !looksLikeJson)) {
    return {
      ok: res.ok,
      status: res.status,
      isJson: false,
      data: null,
      rawText,
    };
  }

  try {
    const parsed = JSON.parse(trimmed) as T;
    return {
      ok: res.ok,
      status: res.status,
      isJson: true,
      data: parsed,
      rawText,
    };
  } catch {
    return {
      ok: res.ok,
      status: res.status,
      isJson: false,
      data: null,
      rawText,
    };
  }
}

export async function adminFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (inMemorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${inMemorySessionToken}`);
  }

  return fetch(input, {
    ...init,
    credentials: 'include',
    headers,
  });
}
