import test from 'node:test';
import assert from 'node:assert/strict';
import { DuplicateSubmissionGuard, SlidingWindowRateLimiter } from './rateLimit.ts';

test('SlidingWindowRateLimiter enforces limit and recovers after window expires', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  assert.equal(limiter.check('1.2.3.4', 1000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 2000).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 3000).allowed, true);

  const blocked = limiter.check('1.2.3.4', 4000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec, 7);

  // After window expires for oldest entry (1000 + 10000 = 11000)
  assert.equal(limiter.check('1.2.3.4', 11001).allowed, true);
});

test('DuplicateSubmissionGuard blocks rapid double clicks and respects release', () => {
  const guard = new DuplicateSubmissionGuard(5000);
  assert.equal(guard.acquire('보안팀:홍길동', 1000), true);
  assert.equal(guard.acquire('보안팀:홍길동', 2000), false);
  guard.release('보안팀:홍길동');
  assert.equal(guard.acquire('보안팀:홍길동', 2500), true);
});
