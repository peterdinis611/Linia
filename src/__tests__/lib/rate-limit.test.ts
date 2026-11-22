import { afterEach, describe, expect, it } from "vitest";
import {
  clientIpFromHeaders,
  rateLimit,
  resetRateLimitForTests,
} from "@/lib/rate-limit";

describe("rateLimit", () => {
  afterEach(() => {
    resetRateLimitForTests();
  });

  it("allows up to the limit then blocks", () => {
    const key = "test:ip";
    for (let i = 0; i < 3; i += 1) {
      expect(rateLimit(key, { limit: 3, windowMs: 60_000 }).ok).toBe(true);
    }
    const blocked = rateLimit(key, { limit: 3, windowMs: 60_000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it("slides the window open again", () => {
    const key = "test:slide";
    const t0 = 1_000_000;
    expect(rateLimit(key, { limit: 1, windowMs: 1_000, now: t0 }).ok).toBe(
      true,
    );
    expect(rateLimit(key, { limit: 1, windowMs: 1_000, now: t0 + 100 }).ok).toBe(
      false,
    );
    expect(
      rateLimit(key, { limit: 1, windowMs: 1_000, now: t0 + 1_001 }).ok,
    ).toBe(true);
  });

  it("reads the first forwarded IP", () => {
    const headers = new Headers({
      "x-forwarded-for": " 203.0.113.9, 10.0.0.1 ",
    });
    expect(clientIpFromHeaders(headers)).toBe("203.0.113.9");
  });
});
