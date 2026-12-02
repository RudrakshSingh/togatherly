import crypto from "node:crypto";
import { WORKSPACE_LIMITS } from "@togetherly/config";

export function generateSixDigitInviteCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function hashInviteCode(code: string, pepper = process.env.INVITE_CODE_PEPPER ?? "togetherly-dev-pepper"): string {
  return crypto
    .createHmac("sha256", pepper)
    .update(code.trim())
    .digest("hex");
}

export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxAttempts: number;
  private readonly windowMs: number;

  constructor(
    maxAttempts: number = WORKSPACE_LIMITS.JOIN_RATE_LIMIT_MAX_ATTEMPTS,
    windowMs: number = WORKSPACE_LIMITS.JOIN_RATE_LIMIT_WINDOW_MS
  ) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  checkAndConsume(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    if (this.hits.size > 500) {
      for (const [k, timestamps] of this.hits.entries()) {
        if (timestamps.every((ts) => ts <= cutoff)) {
          this.hits.delete(k);
        }
      }
    }
    const existing = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (existing.length >= this.maxAttempts) {
      const oldest = existing[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, existing);
      return { allowed: false, retryAfterSec };
    }

    existing.push(now);
    this.hits.set(key, existing);
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(key?: string): void {
    if (key) {
      this.hits.delete(key);
    } else {
      this.hits.clear();
    }
  }
}
