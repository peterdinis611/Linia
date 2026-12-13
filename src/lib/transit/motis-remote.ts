/**
 * Durable MOTIS reads via `'use cache: remote'`.
 * Server-only — never import from Client Components.
 * Leave-now + fresh stay on uncached `motisFetch`.
 */

import { cacheLife, cacheTag } from "next/cache";
import { TransitError } from "@/lib/errors";
import { beginMotisWork, noteMotis429 } from "@/lib/motis-load";
import { isAbortError } from "@/lib/transit/client";
import { MOTIS_BASE, USER_AGENT } from "@/lib/transit/motis-config";

export type MotisCacheProfile = "motisPlan" | "motisTrip" | "motisGeocode";

const LIFE = {
  motisPlan: { stale: 45, revalidate: 45, expire: 180 },
  motisTrip: { stale: 300, revalidate: 300, expire: 1_200 },
  motisGeocode: { stale: 1_800, revalidate: 1_800, expire: 7_200 },
} as const;

const RETRY_STATUS = new Set([502, 503, 504]);

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function motisNetworkJson(
  path: string,
  query: string,
  language: string,
): Promise<unknown> {
  const url = new URL(`${MOTIS_BASE}${path}`);
  const params = new URLSearchParams(query);
  params.forEach((value, key) => {
    url.searchParams.append(key, value);
  });

  const init: RequestInit = {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      ...(language
        ? { "Accept-Language": `${language},en;q=0.4` }
        : {}),
    },
    cache: "no-store",
  };

  const endWork = beginMotisWork();
  let lastError: unknown;
  try {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(url, init);
      } catch (error) {
        if (isAbortError(error)) throw error;
        lastError = error;
        if (attempt === 0) {
          await wait(300);
          continue;
        }
        throw new TransitError(
          error instanceof Error ? error.message : "Network request failed",
        );
      }

      if (response.ok) return response.json();
      if (response.status === 429) {
        noteMotis429();
        const detail = await response.text().catch(() => "");
        throw new TransitError(detail || `Request failed (${response.status})`);
      }
      if (attempt === 0 && RETRY_STATUS.has(response.status)) {
        await wait(450);
        continue;
      }
      const detail = await response.text().catch(() => "");
      throw new TransitError(detail || `Request failed (${response.status})`);
    }

    throw new TransitError(
      lastError instanceof Error ? lastError.message : "Network request failed",
    );
  } finally {
    endWork();
  }
}

/** Timed / all-day plan pages (~45–60s). */
export async function motisRemotePlan(
  path: string,
  query: string,
  language: string,
): Promise<unknown> {
  "use cache: remote";
  cacheLife(LIFE.motisPlan);
  cacheTag("motis", "motis:plan");
  return motisNetworkJson(path, query, language);
}

/** Trip detail (~5 min). */
export async function motisRemoteTrip(
  path: string,
  query: string,
  language: string,
): Promise<unknown> {
  "use cache: remote";
  cacheLife(LIFE.motisTrip);
  cacheTag("motis", "motis:trip");
  return motisNetworkJson(path, query, language);
}

/** Geocode / reverse-geocode (~30 min). */
export async function motisRemoteGeocode(
  path: string,
  query: string,
  language: string,
): Promise<unknown> {
  "use cache: remote";
  cacheLife(LIFE.motisGeocode);
  cacheTag("motis", "motis:geocode");
  return motisNetworkJson(path, query, language);
}
