/**
 * Server-side MOTIS entry: routes cacheable reads through `'use cache: remote'`.
 * Import only from Route Handlers, Server Actions, and other server modules.
 */

import { motisFetch } from "@/lib/transit/client";
import {
  motisRemoteGeocode,
  motisRemotePlan,
  motisRemoteTrip,
} from "@/lib/transit/motis-remote";

export async function motisServerFetch(
  path: string,
  params: URLSearchParams,
  options?: { language?: string; revalidate?: number; signal?: AbortSignal },
) {
  const language = options?.language ?? "";
  const query = params.toString();
  const revalidate = options?.revalidate;

  if (revalidate) {
    if (options?.signal?.aborted) {
      throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
    }
    if (path.startsWith("/v1/geocode") || path.startsWith("/v1/reverse-geocode")) {
      return motisRemoteGeocode(path, query, language);
    }
    if (path.startsWith("/v5/trip")) {
      return motisRemoteTrip(path, query, language);
    }
    if (path.startsWith("/v5/plan") && revalidate >= 45) {
      return motisRemotePlan(path, query, language);
    }
  }

  return motisFetch(path, params, options);
}
