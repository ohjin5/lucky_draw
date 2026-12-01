import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateBcrypt12Hash,
  validateNewAdminPassword,
  verifyBcryptHashMatch,
} from './devHashTool.ts';
import { isValidAdminPasswordHashFormat, verifyPasswordBcrypt } from '../../server/auth.ts';

test('validateNewAdminPassword enforces length and confirmation match', () => {
  assert.equal(validateNewAdminPassword('', '').valid, false);
  assert.equal(validateNewAdminPassword('12345', '12345').valid, false);
  assert.equal(validateNewAdminPassword('abcdef12', 'abcdef13').valid, false);
  assert.equal(validateNewAdminPassword('festa-admin-2026!', 'festa-admin-2026!').valid, true);
});

test('generateBcrypt12Hash produces a $2b$12$ hash accepted by server/auth.ts', async () => {
  const samplePassword = 'festa-unit-test-password-2026';
  const hash = await generateBcrypt12Hash(samplePassword);

  assert.match(hash, /^\$2b\$12\$[./A-Za-z0-9]{53}$/);
  assert.equal(isValidAdminPasswordHashFormat(hash), true);
  assert.equal(verifyPasswordBcrypt(samplePassword, hash), true);
  assert.equal(verifyPasswordBcrypt('wrong-password', hash), false);
  assert.equal(await verifyBcryptHashMatch(samplePassword, hash), true);
});
