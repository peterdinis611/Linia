/**
 * Shared-ish plan response cache for this Node process.
 * Coalesces identical "leave now" / timed searches across concurrent users
 * on the same instance. Pair with MOTIS fetch `revalidate` for cross-instance
 * Data Cache on Vercel.
 */

import { createTtlCache } from "@/lib/ttl-cache";
import type { PlanJourneyInput, SelectedPlace } from "@/lib/schemas";
import type { PlanResponse } from "@/lib/transit/types";

function placeKey(place: SelectedPlace) {
  if (place.type === "STOP" && place.id && !place.id.startsWith("coord:")) {
    return `s:${place.id}`;
  }
  return `c:${place.lat.toFixed(4)},${place.lon.toFixed(4)}`;
}

/** Align with client `planCacheKey` "now" buckets (~25s). */
export function serverPlanCacheKey(input: PlanJourneyInput) {
  const via = input.via.map(placeKey).join(">");
  const when = input.allDay
    ? `day:${input.time?.slice(0, 10) ?? ""}`
    : input.time
      ? `at:${input.time}`
      : `now:${Math.floor(Date.now() / 25_000)}`;
  return [
    placeKey(input.from),
    placeKey(input.to),
    via,
    when,
    input.arriveBy ? "1" : "0",
    input.allDay ? "1" : "0",
    input.modeFilter,
    input.distanceFilter ?? "all",
    input.transferFilter,
    input.accessible ? "1" : "0",
    input.bike ? "1" : "0",
    input.night ? "1" : "0",
    input.language ?? "",
    input.paging ?? "first",
    input.pageCursor ?? "",
    (input.seedKeys ?? []).join(","),
  ].join("|");
}

const planCache = createTtlCache<PlanResponse>({
  ttlMs: 45_000,
  max: 64,
});

export function getCachedPlan(key: string) {
  return planCache.peek(key);
}

export async function loadCachedPlan(
  key: string,
  load: () => Promise<PlanResponse>,
  options?: { fresh?: boolean },
) {
  return planCache.get(key, load, options);
}
