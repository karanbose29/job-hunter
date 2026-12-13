import "server-only";

/**
 * A small in-memory limit: `max` calls per key in any `windowMs`. Each server instance counts on
 * its own and forgets when it stops, so this slows abuse down; it is not an exact quota.
 */
export function rateLimiter(max: number, windowMs: number, maxKeys = 10_000) {
  const calls = new Map<string, number[]>();
  return {
    /** Counts this call. Returns 0 when allowed, else the seconds until the next one is. */
    take(key: string, now = Date.now()): number {
      // Keys are in order of their last call, so the expired ones are at the front.
      for (const [k, times] of calls) {
        if (now - times.at(-1)! < windowMs) break;
        calls.delete(k);
      }
      const recent = (calls.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) return Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      calls.delete(key);
      calls.set(key, [...recent, now]);
      while (calls.size > maxKeys) calls.delete(calls.keys().next().value!);
      return 0;
    },
    reset: () => calls.clear(),
  };
}

/** The caller's address. Vercel sets these headers itself and replaces any the caller sent. */
export function clientIp(req: Request): string {
  return req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
}
