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

test('getAuthStatus flags malformed ADMIN_PASSWORD_HASH as invalid_config (even when ADMIN_PASSCODE exists) and validates both bcrypt and scrypt hashes', async () => {
  const {
    getAuthStatus,
    hashPasswordBcrypt,
    hashPasswordScrypt,
    isValidAdminPasswordHashFormat,
    verifyAdminPassword,
  } = await import('./auth.ts');
  const prevHash = process.env.ADMIN_PASSWORD_HASH;
  const prevPass = process.env.ADMIN_PASSCODE;

  try {
    // Plaintext in ADMIN_PASSWORD_HASH must NEVER be treated as valid or fall back to ADMIN_PASSCODE
    process.env.ADMIN_PASSWORD_HASH = 'plaintext-secret-value';
    process.env.ADMIN_PASSCODE = 'legacy-passcode-2026';
    const invalidStatus = getAuthStatus();
    assert.equal(invalidStatus.authSource, 'invalid_config');
    assert.equal(invalidStatus.authMethod, 'invalid_config');
    assert.equal(verifyAdminPassword('plaintext-secret-value'), false);
    assert.equal(verifyAdminPassword('legacy-passcode-2026'), false);
    assert.equal(isValidAdminPasswordHashFormat('plaintext-secret-value'), false);

    // Valid bcrypt hash takes priority over ADMIN_PASSCODE
    const bcryptHash = hashPasswordBcrypt('festa-bcrypt-2026', 10);
    assert.match(bcryptHash, /^\$2[aby]\$10\$/);
    assert.equal(isValidAdminPasswordHashFormat(bcryptHash), true);
    process.env.ADMIN_PASSWORD_HASH = bcryptHash;
    const bcryptStatus = getAuthStatus();
    assert.equal(bcryptStatus.authSource, 'env');
    assert.equal(bcryptStatus.authMethod, 'bcrypt');
    assert.equal(verifyAdminPassword('festa-bcrypt-2026'), true);
    assert.equal(verifyAdminPassword('legacy-passcode-2026'), false);
    assert.equal(verifyAdminPassword('wrong-password'), false);

    // Legacy scrypt hash remains supported
    const scryptHash = hashPasswordScrypt('festa-admin-2026');
    assert.equal(isValidAdminPasswordHashFormat(scryptHash), true);
    process.env.ADMIN_PASSWORD_HASH = scryptHash;
    const scryptStatus = getAuthStatus();
    assert.equal(scryptStatus.authSource, 'env');
    assert.equal(scryptStatus.authMethod, 'scrypt');
    assert.equal(verifyAdminPassword('festa-admin-2026'), true);
    assert.equal(verifyAdminPassword('wrong-password'), false);

    // Unset ADMIN_PASSWORD_HASH falls back to temporary ADMIN_PASSCODE
    process.env.ADMIN_PASSWORD_HASH = '';
    const passStatus = getAuthStatus();
    assert.equal(passStatus.authSource, 'env');
    assert.equal(passStatus.authMethod, 'passcode');
    assert.equal(verifyAdminPassword('legacy-passcode-2026'), true);
  } finally {
    if (prevHash === undefined) delete process.env.ADMIN_PASSWORD_HASH;
    else process.env.ADMIN_PASSWORD_HASH = prevHash;
    if (prevPass === undefined) delete process.env.ADMIN_PASSCODE;
    else process.env.ADMIN_PASSCODE = prevPass;
  }
});

