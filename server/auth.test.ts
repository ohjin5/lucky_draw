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
