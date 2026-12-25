/**
 * Counts failed attempts in a sliding window. Successful sign-ins cost nothing, so a
 * committee room behind one public address is not locked out. In memory: resets on restart.
 */
export function createRateLimiter(limit: number, windowMs: number) {
  const failures = new Map<string, number[]>();
  const recent = (key: string, now: number) => (failures.get(key) ?? []).filter((t) => now - t < windowMs);
  return {
    isBlocked: (key: string, now = Date.now()) => recent(key, now).length >= limit,
    fail(key: string, now = Date.now()) {
      failures.set(key, [...recent(key, now), now]);
      if (failures.size > 5000) for (const k of failures.keys()) if (!recent(k, now).length) failures.delete(k);
    },
  };
}
