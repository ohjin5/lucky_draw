import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import publicConfigHandler from '../api/config/public.ts';
import statusHandler from '../api/admin/auth/status.ts';
import loginHandler from '../api/admin/auth/login.ts';
import logoutHandler from '../api/admin/auth/logout.ts';
import claimHandler from '../api/admin/auth/claim.ts';
import indexHandler from '../api/index.ts';
import { hashPasswordScrypt } from './auth.ts';
import type { VercelRequestLike } from './vercelHandler.js';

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
  contentType: string;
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
      contentType: response.headers.get('content-type') || '',
      setCookie,
      text,
      json,
    };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('Vercel serverless endpoints return JSON for public config, auth lifecycle, and rewritten api/index routes', async () => {
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;
  const prevSecret = process.env.ADMIN_SESSION_SECRET;
  const prevApiSecret = process.env.LUCKY_DRAW_API_SECRET;
  const prevVercel = process.env.VERCEL;

  try {
    process.env.ADMIN_PASSWORD_HASH = hashPasswordScrypt('vercel-admin-2026');
    delete process.env.ADMIN_PASSCODE;
    process.env.ADMIN_SESSION_SECRET = 'vercel-test-session-secret-0123456789';
    process.env.LUCKY_DRAW_API_SECRET = 'super-secret-apps-script-token';
    process.env.VERCEL = '1';

    // 1. Public config returns JSON without leaking any secrets
    const pubRes = await invokeOverHttp(publicConfigHandler, {
      method: 'GET',
      path: '/api/config/public',
    });
    assert.equal(pubRes.status, 200);
    assert.match(pubRes.contentType, /application\/json/i);
    assert.equal(pubRes.json?.appsScriptSecretConfigured, true);
    assert.equal(typeof pubRes.json?.registrationClosed, 'boolean');
    assert.equal(pubRes.text.includes('super-secret-apps-script-token'), false);
    assert.equal(pubRes.text.includes('vercel-test-session-secret'), false);
    assert.equal(pubRes.text.includes('scrypt:'), false);

    // 2. Initial auth status
    const initialStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(initialStatus.status, 200);
    assert.equal(initialStatus.json?.authenticated, false);
    assert.equal(initialStatus.json?.needsFirstRunSetup, false);
    assert.equal(initialStatus.json?.authSource, 'env');

    // 3. Wrong password returns 401 JSON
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

    // 4. Valid login sets HttpOnly Secure cookie and returns sessionToken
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

    // 5. Auth status persists session via cookie
    const authedStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.equal(authedStatus.status, 200);
    assert.equal(authedStatus.json?.authenticated, true);

    // 6. api/index.ts rejects unauthenticated access and handles rewritten __vercel_path routes
    const unauthParticipants = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=admin/participants&mode=simulation',
    });
    assert.equal(unauthParticipants.status, 401);
    assert.equal(unauthParticipants.json?.code, 'UNAUTHORIZED');

    const authedParticipants = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=admin/participants&mode=simulation',
      headers: { cookie: cookiePair },
    });
    assert.equal(authedParticipants.status, 200);
    assert.equal(authedParticipants.json?.success, true);
    assert.equal(Array.isArray(authedParticipants.json?.participants), true);

    // 7. Rewritten prizes, simulation draw execution, history, and apps-script-code via api/index.ts
    const prizesRes = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=admin/prizes',
      headers: { cookie: cookiePair },
    });
    assert.equal(prizesRes.status, 200);
    assert.equal(prizesRes.json?.success, true);
    assert.equal(Array.isArray(prizesRes.json?.prizes), true);

    const drawRes = await invokeOverHttp(indexHandler, {
      method: 'POST',
      path: '/api/index?__vercel_path=admin/draw/execute',
      headers: {
        cookie: cookiePair,
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: {
        requestId: 'REQ-VERCEL-SIM-1',
        prizeId: 'PRIZE-3',
        mode: 'simulation',
      },
    });
    assert.equal(drawRes.status, 200);
    assert.equal(drawRes.json?.success, true);
    assert.equal(drawRes.json?.mode, 'simulation');

    const historyRes = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=admin/draw/history&mode=simulation',
      headers: { cookie: cookiePair },
    });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.json?.success, true);
    assert.equal(Array.isArray(historyRes.json?.winners), true);

    const scriptRes = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=admin/apps-script-code',
      headers: { cookie: cookiePair },
    });
    assert.equal(scriptRes.status, 200);
    assert.equal(scriptRes.json?.success, true);
    assert.equal(typeof scriptRes.json?.code, 'string');

    // 8. Unknown /api route always returns 404 JSON
    const notFoundRes = await invokeOverHttp(indexHandler, {
      method: 'GET',
      path: '/api/index?__vercel_path=unknown/endpoint',
    });
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundRes.json?.code, 'API_NOT_FOUND');

    // 9. Claim when configured returns 409 ALREADY_CONFIGURED
    const claimWhenConfigured = await invokeOverHttp(claimHandler, {
      method: 'POST',
      path: '/api/admin/auth/claim',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'new-password-123' },
    });
    assert.equal(claimWhenConfigured.status, 409);
    assert.equal(claimWhenConfigured.json?.code, 'ALREADY_CONFIGURED');
    assert.equal(claimWhenConfigured.json?.needsFirstRunSetup, false);

    // 10. Logout clears cookie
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

    // 11. Vercel with no env credentials forces standard login + envRequired guidance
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
    assert.equal(unconfiguredLogin.json?.code, 'AUTH_NOT_CONFIGURED');
  } finally {
    if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = prevHash;
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
    if (prevSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = prevSecret;
    if (prevApiSecret === undefined) delete process.env.LUCKY_DRAW_API_SECRET;
    else process.env.LUCKY_DRAW_API_SECRET = prevApiSecret;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});

test('Vercel login works with ADMIN_PASSCODE only (without ADMIN_PASSWORD_HASH or ADMIN_SESSION_SECRET), trimming whitespace/quotes and parsing Buffer bodies', async () => {
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;
  const prevSecret = process.env.ADMIN_SESSION_SECRET;
  const prevVercel = process.env.VERCEL;

  try {
    process.env.ADMIN_PASSWORD_HASH = '""';
    process.env.ADMIN_PASSCODE = ' "festa-pass-2026" ';
    delete process.env.ADMIN_SESSION_SECRET;
    process.env.VERCEL = '1';

    const statusBefore = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.json?.authSource, 'env');
    assert.equal(statusBefore.json?.needsFirstRunSetup, false);
    assert.equal(statusBefore.json?.envRequired, false);

    // Empty body returns 400 PASSWORD_REQUIRED (distinct from 401 INVALID_PASSWORD)
    const emptyRes = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: {},
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.json?.code, 'PASSWORD_REQUIRED');

    // Wrong password returns 401 INVALID_PASSWORD
    const wrongRes = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'wrong-passcode' },
    });
    assert.equal(wrongRes.status, 401);
    assert.equal(wrongRes.json?.code, 'INVALID_PASSWORD');

    // Buffer preParsedBody with trailing space succeeds against ADMIN_PASSCODE
    const loginRes = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: Buffer.from(JSON.stringify({ password: ' festa-pass-2026 ' }), 'utf8'),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.json?.success, true);
    assert.equal(loginRes.json?.authenticated, true);

    const cookiePair = (loginRes.setCookie[0] || '').split(';')[0];
    assert.match(cookiePair, /lucky_draw_admin_session=/);

    // Status endpoint recognizes the cookie even without ADMIN_SESSION_SECRET
    const statusAfter = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.equal(statusAfter.status, 200);
    assert.equal(statusAfter.json?.authenticated, true);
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

test('Vercel serverless login supports bcrypt ADMIN_PASSWORD_HASH, prioritizes hash over ADMIN_PASSCODE, and rejects plaintext hash values', async () => {
  const { hashPasswordBcrypt } = await import('./auth.ts');
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;
  const prevSecret = process.env.ADMIN_SESSION_SECRET;
  const prevVercel = process.env.VERCEL;

  try {
    process.env.VERCEL = '1';
    process.env.ADMIN_SESSION_SECRET = 'vercel-bcrypt-session-secret-9876543210';
    process.env.ADMIN_PASSCODE = 'old-temporary-passcode';

    // 1. Plaintext in ADMIN_PASSWORD_HASH produces 500 INVALID_AUTH_CONFIG
    process.env.ADMIN_PASSWORD_HASH = 'plaintext-not-a-hash';
    const invalidStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(invalidStatus.status, 200);
    assert.equal(invalidStatus.json?.authSource, 'invalid_config');
    assert.equal(invalidStatus.json?.authMethod, 'invalid_config');

    const invalidLogin = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'plaintext-not-a-hash' },
    });
    assert.equal(invalidLogin.status, 500);
    assert.equal(invalidLogin.json?.code, 'INVALID_AUTH_CONFIG');

    // 2. Valid bcrypt hash verifies new password, rejects old passcode, persists session, and logs out
    process.env.ADMIN_PASSWORD_HASH = hashPasswordBcrypt('new-secure-festa-pass!', 10);
    const bcryptStatus = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
    });
    assert.equal(bcryptStatus.status, 200);
    assert.equal(bcryptStatus.json?.authSource, 'env');
    assert.equal(bcryptStatus.json?.authMethod, 'bcrypt');
    assert.equal(bcryptStatus.text.includes('$2'), false);

    const oldPassRejected = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'old-temporary-passcode' },
    });
    assert.equal(oldPassRejected.status, 401);
    assert.equal(oldPassRejected.json?.code, 'INVALID_PASSWORD');

    const bcryptLogin = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'new-secure-festa-pass!' },
    });
    assert.equal(bcryptLogin.status, 200);
    assert.equal(bcryptLogin.json?.success, true);
    assert.equal(bcryptLogin.json?.authenticated, true);

    const cookiePair = (bcryptLogin.setCookie[0] || '').split(';')[0];
    const refreshCheck = await invokeOverHttp(statusHandler, {
      method: 'GET',
      path: '/api/admin/auth/status',
      headers: { cookie: cookiePair },
    });
    assert.equal(refreshCheck.status, 200);
    assert.equal(refreshCheck.json?.authenticated, true);

    const logoutRes = await invokeOverHttp(logoutHandler, {
      method: 'POST',
      path: '/api/admin/auth/logout',
      headers: {
        cookie: cookiePair,
        origin: 'https://lucky-draw-test.vercel.app',
      },
    });
    assert.equal(logoutRes.status, 200);
    assert.match(logoutRes.setCookie[0] || '', /Max-Age=0/);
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

test('Vercel draw/invalidate and draw/execute handle live Apps Script secret missing cleanly and simulation invalidate marks history', async () => {
  const { hashPasswordBcrypt } = await import('./auth.ts');
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevSecret = process.env.ADMIN_SESSION_SECRET;
  const prevApiSecret = process.env.LUCKY_DRAW_API_SECRET;
  const prevVercel = process.env.VERCEL;

  try {
    process.env.VERCEL = '1';
    process.env.ADMIN_PASSWORD_HASH = hashPasswordBcrypt('redraw-test-2026', 10);
    process.env.ADMIN_SESSION_SECRET = 'vercel-redraw-test-secret-0123456789';
    delete process.env.LUCKY_DRAW_API_SECRET;

    const loginRes = await invokeOverHttp(loginHandler, {
      method: 'POST',
      path: '/api/admin/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: { password: 'redraw-test-2026' },
    });
    assert.equal(loginRes.status, 200);
    const cookiePair = (loginRes.setCookie[0] || '').split(';')[0];

    // Live draw without API secret fails cleanly with JSON 503 (never HTML)
    const liveDrawErr = await invokeOverHttp(indexHandler, {
      method: 'POST',
      path: '/api/index?__vercel_path=admin/draw/execute',
      headers: {
        cookie: cookiePair,
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: {
        requestId: 'REQ-LIVE-ERR-1',
        prizeId: 'PRIZE-3',
        mode: 'live',
        excludedIds: ['RESP-99'],
      },
    });
    assert.equal(liveDrawErr.status, 503);
    assert.equal(liveDrawErr.json?.success, false);
    assert.equal(liveDrawErr.json?.code, 'API_SECRET_NOT_CONFIGURED');

    // Simulation draw + invalidate roundtrip
    const simDraw = await invokeOverHttp(indexHandler, {
      method: 'POST',
      path: '/api/index?__vercel_path=admin/draw/execute',
      headers: {
        cookie: cookiePair,
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: {
        requestId: 'REQ-SIM-REDRAW-TEST-1',
        prizeId: 'PRIZE-5',
        mode: 'simulation',
      },
    });
    assert.equal(simDraw.status, 200);
    const roundId = (simDraw.json?.winnerRecord as { roundId?: string })?.roundId;
    assert.ok(roundId);

    const simInv = await invokeOverHttp(indexHandler, {
      method: 'POST',
      path: '/api/index?__vercel_path=admin/draw/invalidate',
      headers: {
        cookie: cookiePair,
        'content-type': 'application/json',
        origin: 'https://lucky-draw-test.vercel.app',
      },
      preParsedBody: {
        roundId,
        reason: '현장 불참으로 당첨 취소 및 재추첨',
        mode: 'simulation',
      },
    });
    assert.equal(simInv.status, 200);
    assert.equal(simInv.json?.success, true);
  } finally {
    if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = prevHash;
    if (prevSecret === undefined) delete process.env.ADMIN_SESSION_SECRET;
    else process.env.ADMIN_SESSION_SECRET = prevSecret;
    if (prevApiSecret === undefined) delete process.env.LUCKY_DRAW_API_SECRET;
    else process.env.LUCKY_DRAW_API_SECRET = prevApiSecret;
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
});


test('live Google redirects, authentication failures, HTTP and invalid payloads through Vercel', async () => {
  const {signSessionToken} = await import('./auth.ts');
  const saved = {...process.env};
  const original = globalThis.fetch;
  const warn = console.warn;
  const logs: unknown[][]=[];
  const marker = crypto.randomUUID();
  try {
    process.env.LUCKY_DRAW_API_SECRET = marker;
    process.env.LUCKY_DRAW_API_URL = 'https://script.google.com/macros/s/test/exec';
    process.env.ADMIN_SESSION_SECRET = crypto.randomUUID();
    const headers = {authorization:'Bearer '+signSessionToken()};
    let mode='ok';
    console.warn=(...args)=>{logs.push(args)};
    globalThis.fetch=async (url,options)=>{
      if (String(url).startsWith('http://127.0.0.1:')) return original(url,options);
      if (String(url).startsWith('https://script.google.com/')) {
        const body=JSON.parse(String(options?.body));
        if (body.token!==marker) throw Error('missing test marker');
        if(mode==='login') return Response.redirect('https://accounts.google.com/login',302);
        if(mode==='denied') return Response.json({success:false,code:'UNAUTHORIZED',message:marker});
        if(mode==='html') return new Response('<html>'+marker+'</html>');
        if(mode==='invalid') return Response.json({success:true});
        if(mode==='http') return new Response(marker,{status:500});
        return Response.redirect('https://script.googleusercontent.com/macros/echo?op='+body.action,302);
      }
      if(options?.body || options?.method!=='GET') throw Error('token forwarding');
      return Response.json(String(url).endsWith('participants')?
        {success:true,participants:[{id:'p1',name:'테스트',department:'팀',number:1}]}:
        {success:true,winners:[],history:[]});
    };
    for(const action of ['participants','draw/history']){
      const path='/api/index?__vercel_path=admin/'+action+'&mode=live';
      mode='ok';
      const response=await invokeOverHttp(indexHandler,{path,headers});
      assert.equal(response.status,200);
      if(action==='participants')assert.equal(response.json?.validCount,1);
      else assert.equal(response.json?.sheetsConnected,true);
      for(const [failure,code] of Object.entries({login:'LOGIN_REQUIRED',denied:'UNAUTHORIZED',html:'HTML_RESPONSE',invalid:'INVALID_RESPONSE',http:'UPSTREAM_HTTP'})){
        mode=failure;
        const failed=await invokeOverHttp(indexHandler,{path,headers});
        assert.equal(failed.status,502);
        assert.equal(failed.json?.code,code);
        assert.ok(!failed.text.includes(marker));
      }
    }
    assert.equal(logs.length,10);
    assert.ok(!JSON.stringify(logs).includes(marker));
  } finally {
    globalThis.fetch=original;
    console.warn=warn;
    for(const key of ['LUCKY_DRAW_API_URL','LUCKY_DRAW_API_SECRET','ADMIN_SESSION_SECRET']){
      if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];
    }
  }
});
