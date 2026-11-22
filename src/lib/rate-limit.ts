/**
 * Process-local sliding-window rate limit.
 * On multi-instance hosts also put a WAF/Firewall rule in front —
 * this still collapses scrapers hitting a single lambda.
 */

export type RateLimitResult = {
  ok: boolean;
  remaining: number;
  resetMs: number;
  limit: number;
};

type Bucket = {
  hits: number[];
};

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 4_000;

function prune(now: number) {
  if (buckets.size <= MAX_KEYS) return;
  for (const [key, bucket] of buckets) {
    if (bucket.hits.length === 0 || (bucket.hits.at(-1) ?? 0) < now - 120_000) {
      buckets.delete(key);
    }
    if (buckets.size <= MAX_KEYS * 0.8) break;
  }
  while (buckets.size > MAX_KEYS) {
    const oldest = buckets.keys().next().value;
    if (!oldest) break;
    buckets.delete(oldest);
  }
}

export function rateLimit(
  key: string,
  options: { limit: number; windowMs: number; now?: number },
): RateLimitResult {
  const now = options.now ?? Date.now();
  const windowStart = now - options.windowMs;
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { hits: [] };
    buckets.set(key, bucket);
    prune(now);
  }
  bucket.hits = bucket.hits.filter((at) => at > windowStart);
  if (bucket.hits.length >= options.limit) {
    const oldest = bucket.hits[0] ?? now;
    return {
      ok: false,
      remaining: 0,
      resetMs: Math.max(0, oldest + options.windowMs - now),
      limit: options.limit,
    };
  }
  bucket.hits.push(now);
  return {
    ok: true,
    remaining: Math.max(0, options.limit - bucket.hits.length),
    resetMs: options.windowMs,
    limit: options.limit,
  };
}

/** Test helper — wipe in-memory buckets. */
export function resetRateLimitForTests() {
  buckets.clear();
}

export function clientIpFromHeaders(
  headerList: Headers | { get(name: string): string | null },
): string {
  const forwarded = headerList.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = headerList.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  return "unknown";
}

export const PLAN_RATE = { limit: 24, windowMs: 60_000 } as const;
export const ACTION_RATE = { limit: 90, windowMs: 60_000 } as const;

export function rateLimitHeaders(result: RateLimitResult): HeadersInit {
  return {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "Retry-After": String(Math.max(1, Math.ceil(result.resetMs / 1000))),
  };
}
