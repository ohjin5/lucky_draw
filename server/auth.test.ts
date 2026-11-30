import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import {
  isRequestAuthenticated,
  signSessionToken,
  verifySessionToken,
} from './auth.ts';

test('signSessionToken and verifySessionToken roundtrip succeeds and rejects tampering', () => {
  const token = signSessionToken();
  assert.equal(verifySessionToken(token), true);
  assert.equal(verifySessionToken(`${token}tampered`), false);
  assert.equal(verifySessionToken('invalid'), false);
  assert.equal(verifySessionToken(undefined), false);
});

test('isRequestAuthenticated accepts signed cookie or Authorization Bearer token', () => {
  const token = signSessionToken();

  const cookieReq = {
    headers: {
      cookie: `lucky_draw_admin_session=${encodeURIComponent(token)}`,
    },
  } as unknown as Request;
  assert.equal(isRequestAuthenticated(cookieReq), true);

  const bearerReq = {
    headers: {
      authorization: `Bearer ${token}`,
    },
  } as unknown as Request;
  assert.equal(isRequestAuthenticated(bearerReq), true);

  const unauthReq = {
    headers: {
      authorization: 'Bearer bogus.token',
    },
  } as unknown as Request;
  assert.equal(isRequestAuthenticated(unauthReq), false);
});

test('getAuthStatus flags malformed ADMIN_PASSWORD_HASH as invalid_config and validates scrypt hashes', async () => {
  const { getAuthStatus, hashPasswordScrypt, verifyAdminPassword } = await import('./auth.ts');
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;

  try {
    process.env.ADMIN_PASSWORD_HASH = 'invalid-hash-format';
    process.env.ADMIN_PASSCODE = '';
    assert.equal(getAuthStatus().authSource, 'invalid_config');
    assert.equal(verifyAdminPassword('anything'), false);

    process.env.ADMIN_PASSWORD_HASH = hashPasswordScrypt('festa-admin-2026');
    assert.equal(getAuthStatus().authSource, 'env');
    assert.equal(verifyAdminPassword('festa-admin-2026'), true);
    assert.equal(verifyAdminPassword('wrong-password'), false);
  } finally {
    if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = prevHash;
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
  }
});

