export class SlidingWindowRateLimiter {
  private readonly windows = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const timestamps = (this.windows.get(key) || []).filter((t) => t > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.windows.set(key, timestamps);
      return { allowed: false, retryAfterSec };
    }

    timestamps.push(nowMs);
    this.windows.set(key, timestamps);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export class DuplicateSubmissionGuard {
  private readonly recent = new Map<string, number>();
  private readonly cooldownMs: number;

  constructor(cooldownMs: number) {
    this.cooldownMs = cooldownMs;
  }

  acquire(key: string, nowMs = Date.now()): boolean {
    // Prune expired keys periodically
    if (this.recent.size > 500) {
      for (const [k, ts] of this.recent.entries()) {
        if (nowMs - ts > this.cooldownMs) {
          this.recent.delete(k);
        }
      }
    }

    const last = this.recent.get(key);
    if (last !== undefined && nowMs - last < this.cooldownMs) {
      return false;
    }

    this.recent.set(key, nowMs);
    return true;
  }

  release(key: string): void {
    this.recent.delete(key);
  }
}
