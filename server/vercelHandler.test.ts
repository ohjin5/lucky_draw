import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import statusHandler from '../api/admin/auth/status.ts';
import loginHandler from '../api/admin/auth/login.ts';
import logoutHandler from '../api/admin/auth/logout.ts';
import catchAllHandler from '../api/[...route].ts';
import { hashPasswordScrypt } from './auth.ts';
import type { VercelRequestLike } from './vercelHandler.ts';

async function invokeOverHttp(
  handler: (req: VercelRequestLike, res: http.ServerResponse) => Promise<void>,
  opts: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    preParsedBody?: unknown;
    query?: Record<string, string | string[]>;
  }
): Promise<{
  status: number;
  setCookie: string[];
  text: string;
  json: Record<string, unknown> | null;
}> {
  const server = http.createServer((req, res) => {
    const vReq = req as VercelRequestLike;
    if (opts.preParsedBody !== undefined) {
      vReq.body = opts.preParsedBody;
    }
    if (opts.query !== undefined) {
      vReq.query = opts.query;
    }
    void handler(vReq, res);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as { port: number };

  try {
    const response = await fetch(`http://127.0.0.1:${addr.port}${opts.path}`, {
      method: opts.method || 'GET',
      headers: {
        'x-forwarded-host': 'lucky-draw-test.vercel.app',
        'x-forwarded-proto': 'https',
        ...(opts.headers || {}),
      },
      body:
        opts.preParsedBody === undefined && opts.method === 'POST'
          ? undefined
          : undefined,
    });

    const text = await response.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    const getSetCookie = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const setCookie = getSetCookie ? getSetCookie.call(response.headers) : [];

    return {
      status: response.status,
      setCookie,
      text,
      json,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Vercel serverless auth & catch-all endpoints enforce password, issue HttpOnly cookie, and protect admin APIs', async () => {
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;
  const prevSecret = process.env.ADMIN_SESSION_SECRET;
  const prevVercel = process.env.VERCEL;

  try {
    process.env.ADMIN_PASSWORD_HASH = hashPasswordScrypt('vercel-admin-2026');
    delete process.env.ADMIN_PASSCODE;
    delete process.env.ADMIN_SESSION_SECRET;
    process.env.VERCEL = '1';

    // 1. Initial auth status
    const initialStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(initialStatus.status, 200);
    assert.equal(initialStatus.json?.authenticated, false);
    assert.equal(initialStatus.json?.needsFirstRunSetup, false);
    assert.equal(initialStatus.json?.authSource, 'env');

    // 2. Wrong password returns 401 JSON
    const badLogin = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'wrong-password' },
    });
    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.json?.success, false);
    assert.equal(badLogin.json?.code, 'INVALID_PASSWORD');

    // 3. Valid login with Vercel pre-parsed req.body returns sessionToken + HttpOnly Secure cookie
    const goodLogin = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'vercel-admin-2026' },
    });
    assert.equal(goodLogin.status, 200);
    assert.equal(goodLogin.json?.success, true);
    assert.equal(goodLogin.json?.authenticated, true);
    assert.equal(typeof goodLogin.json?.sessionToken, 'string');

    const setCookieHeader = goodLogin.setCookie[0] || '';
    assert.match(setCookieHeader, /lucky_draw_admin_session=/);
    assert.match(setCookieHeader, /HttpOnly/i);
    assert.match(setCookieHeader, /Secure/i);

    const cookiePair = setCookieHeader.split(';')[0];

    // 4. Auth status recognizes the signed cookie
    const authedStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.equal(authedStatus.status, 200);
    assert.equal(authedStatus.json?.authenticated, true);

    // 5. Protected catch-all route rejects without auth and passes with cookie
    const unauthParticipants = await invokeOverHttp(catchAllHandler, {
      method: 'GET',
      path: '/api/admin/participants?mode=simulation',
    });
    assert.equal(unauthParticipants.status, 401);
    assert.equal(unauthParticipants.json?.code, 'UNAUTHORIZED');

    const authedParticipants = await invokeOverHttp(catchAllHandler, {
      method: 'GET',
      path: '/api/admin/participants?mode=simulation',
      headers: { cookie: cookiePair },
    });
    assert.equal(authedParticipants.status, 200);
    assert.equal(authedParticipants.json?.success, true);
    assert.equal(Array.isArray(authedParticipants.json?.participants), true);

    // 6. Catch-all handles Vercel query.route rewrite style & apps-script-code
    const scriptRes = await invokeOverHttp(catchAllHandler, {
      method: 'GET',
      path: '/?route=admin&route=apps-script-code',
      query: { route: ['admin', 'apps-script-code'] },
      headers: { cookie: cookiePair },
    });
    assert.equal(scriptRes.status, 200);
    assert.equal(scriptRes.json?.success, true);
    assert.equal(typeof scriptRes.json?.code, 'string');

    // 7. Unknown /api route always returns 404 JSON
    const notFoundRes = await invokeOverHttp(catchAllHandler, {
      method: 'GET',
      path: '/api/unknown/endpoint',
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.json?.code, 'API_NOT_FOUND');

    // 8. Logout clears cookie
    const logoutRes = await invokeOverHttp(logoutHandler, {
      method: 'POST',
      path: '/api/admin/auth/logout',
      headers: {
        cookie: cookiePair,
        origin: 'https://lucky-draw-test.vercel.app',
      },
    });
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.json?.success, true);
    assert.match(logoutRes.setCookie[0] || '', /Max-Age=0/);
    const claimWhenConfigured = await invokeOverHttp(
      (await import('../api/admin/auth/claim.ts')).default,
      {
        method: 'POST',
        path: '/api/admin/auth/claim',
        headers: {
          'content-type': 'application/json',
          origin: 'https://lucky-draw-test.vercel.app',
        },
        preParsedBody: { password: 'new-password-123' },
      }
    );
    assert.equal(claimWhenConfigured.status, 409);
    assert.equal(claimWhenConfigured.json?.code, 'ALREADY_CONFIGURED');
    assert.equal(claimWhenConfigured.json?.needsFirstRunSetup, false);

    // 9. Vercel with no env credentials forces standard login + envRequired guidance
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.ADMIN_PASSCODE;
    const unconfiguredStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(unconfiguredStatus.status, 200);
    assert.equal(unconfiguredStatus.json?.needsFirstRunSetup, false);
    assert.equal(unconfiguredStatus.json?.envRequired, true);
    assert.equal(unconfiguredStatus.json?.authSource, 'unconfigured');

    const unconfiguredLogin = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'any-password' },
    });
    assert.equal(unconfiguredLogin.status, 503);
    assert.equal(unconfiguredLogin.json?.code, 'ADMIN_ENV_NOT_CONFIGURED');
  } finally {
    if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = prevHash;
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
    if (prevSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = prevSecret;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});
