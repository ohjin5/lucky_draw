import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const SESSION_COOKIE_NAME = 'lucky_draw_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;

const ephemSessionSecret = crypto.randomBytes(32);
let claimedPasscodeHash: string | null = null;

function normalizeEnvValue(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (trimmed === '""' || trimmed === "''") return '';
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function isVercelRuntime(): boolean {
  return process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV);
}

function getSessionSecret(): Buffer {
  const configured = normalizeEnvValue(process.env.ADMIN_SESSION_SECRET);
  if (configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  const envCredential =
    normalizeEnvValue(process.env.ADMIN_PASSWORD_HASH) ||
    normalizeEnvValue(process.env.ADMIN_PASSCODE);
  if (envCredential.length > 0 && (isVercelRuntime() || process.env.NODE_ENV === 'production')) {
    return crypto
      .createHash('sha256')
      .update(`lucky-draw-session-v1:${envCredential}`)
      .digest();
  }
  return ephemSessionSecret;
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function getConfiguredAuthState(): {
  source: 'env' | 'claimed' | 'unconfigured' | 'invalid_config';
  verify: (password: string) => boolean;
} {
  const envHash = normalizeEnvValue(process.env.ADMIN_PASSWORD_HASH);
  if (envHash.length > 0) {
    const parts = envHash.split(':');
    const validScryptFormat =
      parts.length === 3 &&
      parts[0] === 'scrypt' &&
      parts[1].length >= 8 &&
      /^[0-9a-f]+$/i.test(parts[2]) &&
      parts[2].length === 128;
    if (validScryptFormat) {
      return {
        source: 'env',
        verify: (pw) => {
          try {
            if (verifyPasswordScrypt(pw, envHash)) return true;
            const trimmed = pw.trim();
            return trimmed !== pw && trimmed.length > 0 && verifyPasswordScrypt(trimmed, envHash);
          } catch {
            return false;
          }
        },
      };
    }
    return {
      source: 'invalid_config',
      verify: () => false,
    };
  }

  const envPasscode = normalizeEnvValue(process.env.ADMIN_PASSCODE);
  if (envPasscode.length > 0) {
    const expectedDigest = crypto.createHash('sha256').update(envPasscode).digest();
    return {
      source: 'env',
      verify: (pw) => {
        const trimmed = pw.trim();
        if (!trimmed) return false;
        const rawDigest = crypto.createHash('sha256').update(pw).digest();
        if (crypto.timingSafeEqual(rawDigest, expectedDigest)) return true;
        const trimmedDigest = crypto.createHash('sha256').update(trimmed).digest();
        return crypto.timingSafeEqual(trimmedDigest, expectedDigest);
      },
    };
  }

  if (claimedPasscodeHash) {
    const hashRef = claimedPasscodeHash;
    return {
      source: 'claimed',
      verify: (pw) => verifyPasswordScrypt(pw, hashRef),
    };
  }

  return {
    source: 'unconfigured',
    verify: () => false,
  };
}

export function getAuthStatus(): {
  needsFirstRunSetup: boolean;
  authSource: 'env' | 'claimed' | 'unconfigured' | 'invalid_config';
  envRequired: boolean;
} {
  const state = getConfiguredAuthState();
  const isVercelServerless = isVercelRuntime();
  const envRequired = state.source === 'unconfigured' && isVercelServerless;
  return {
    needsFirstRunSetup: state.source === 'unconfigured' && !isVercelServerless,
    authSource: state.source,
    envRequired,
  };
}

export function claimInitialAdminPassword(password: string): {
  ok: boolean;
  code?: 'ALREADY_CONFIGURED' | 'SERVER_ENV_REQUIRED' | 'INVALID_PASSWORD_FORMAT';
  error?: string;
} {
  const state = getConfiguredAuthState();
  if (state.source !== 'unconfigured') {
    return {
      ok: false,
      code: 'ALREADY_CONFIGURED',
      error: '관리자 비밀번호가 이미 설정되어 있습니다. 일반 로그인 화면에서 비밀번호를 입력해 주세요.',
    };
  }
  if (isVercelRuntime()) {
    return {
      ok: false,
      code: 'SERVER_ENV_REQUIRED',
      error:
        'Vercel 서버리스 환경에서는 환경변수(ADMIN_PASSWORD_HASH 또는 ADMIN_PASSCODE)로 관리자 비밀번호를 설정해야 합니다.',
    };
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 100) {
    return {
      ok: false,
      code: 'INVALID_PASSWORD_FORMAT',
      error: '관리자 비밀번호는 6자 이상 100자 이하로 설정해 주세요.',
    };
  }
  claimedPasscodeHash = hashPasswordScrypt(password);
  return { ok: true };
}

export function verifyAdminPassword(password: string): boolean {
  if (typeof password !== 'string' || !password) return false;
  return getConfiguredAuthState().verify(password);
}

export function signSessionToken(): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'admin',
      iat: Date.now(),
      exp: Date.now() + SESSION_TTL_MS,
      nonce: crypto.randomBytes(8).toString('hex'),
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return false;
  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!payload || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length) return false;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
    };
    return parsed.sub === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string') return undefined;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : undefined;
}

export function isRequestAuthenticated(req: Request): boolean {
  const cookies = parseCookies(req.headers.cookie);
  if (verifySessionToken(cookies[SESSION_COOKIE_NAME])) {
    return true;
  }
  const bearerToken = extractBearerToken(req);
  return verifySessionToken(bearerToken);
}

function isHttpsRequest(req: Request): boolean {
  const fwdProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const origin = String(req.headers.origin || '').toLowerCase();
  return (
    req.secure ||
    fwdProto === 'https' ||
    isVercelRuntime() ||
    host.includes('.run.app') ||
    host.includes('.vercel.app') ||
    origin.startsWith('https://') ||
    req.headers['sec-fetch-dest'] === 'iframe'
  );
}

export function setAdminSessionCookie(req: Request, res: Response): string {
  const token = signSessionToken();
  const isHttps = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
  return token;
}

export function clearAdminSessionCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function verifyCsrfAndOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }

  const origin = req.headers.origin;
  const rawHost = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host || '';
  const host = rawHost.split(',')[0].trim();
  const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';

  if (origin && host) {
    try {
      const originHost = new URL(origin).host.replace(/:(80|443)$/, '');
      const normalizedHost = host.replace(/:(80|443)$/, '');
      if (originHost !== normalizedHost) {
        res.status(403).json({ success: false, message: '허용되지 않은 Origin 요청입니다.' });
        return;
      }
    } catch {
      res.status(403).json({ success: false, message: '유효하지 않은 Origin 헤더입니다.' });
      return;
    }
  } else if (!hasCustomHeader) {
    res.status(403).json({ success: false, message: '보안 검증 헤더가 누락되었습니다.' });
    return;
  }

  next();
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  if (!isRequestAuthenticated(req)) {
    res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: '관리자 인증이 필요합니다.',
    });
    return;
  }
  next();
}
