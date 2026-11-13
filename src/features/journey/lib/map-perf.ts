/**
 * Wall-map performance preference.
 * When off, MapLibre never mounts — hall search still works on weak devices.
 */

import {
  openLiniaDb,
  PREFS_STORE,
  publishHall,
  requestToPromise,
  subscribeHall,
  txDone,
} from "@/lib/idb";

const MAP_KEY = "map-enabled";

/** null = not hydrated yet; then use device heuristic until IDB answers. */
let cached: boolean | null = null;
const mapBus = new EventTarget();

function notifyMap() {
  mapBus.dispatchEvent(new Event("change"));
}

/** Guess a light default before / without a saved preference. */
export function devicePrefersLiteMap(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  try {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return true;
    }
    const mem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    if (typeof mem === "number" && mem > 0 && mem <= 2) return true;
    if (
      typeof navigator.hardwareConcurrency === "number" &&
      navigator.hardwareConcurrency > 0 &&
      navigator.hardwareConcurrency <= 2
    ) {
      return true;
    }
    // Save-Data / slow network hint
    const conn = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (conn?.saveData) return true;
    if (conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") {
      return true;
    }
  } catch {
    // private / unsupported
  }
  return false;
}

async function writeMapEnabled(value: boolean): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = await openLiniaDb();
    const tx = db.transaction(PREFS_STORE, "readwrite");
    const done = txDone(tx);
    tx.objectStore(PREFS_STORE).put(value, MAP_KEY);
    await done;
    publishHall("prefs");
  } catch {
    // private mode / blocked storage
  }
}

export async function hydrateMapEnabled(): Promise<boolean> {
  if (typeof indexedDB === "undefined") {
    cached ??= !devicePrefersLiteMap();
    return cached;
  }
  try {
    const db = await openLiniaDb();
    const tx = db.transaction(PREFS_STORE, "readonly");
    const value = await requestToPromise(
      tx.objectStore(PREFS_STORE).get(MAP_KEY),
    );
    if (value === false) cached = false;
    else if (value === true) cached = true;
    else cached = !devicePrefersLiteMap();
  } catch {
    cached ??= !devicePrefersLiteMap();
  }
  return cached;
}

export function isMapEnabled(): boolean {
  if (cached !== null) return cached;
  return !devicePrefersLiteMap();
}

export function setMapEnabled(value: boolean): void {
  if (cached === value) return;
  cached = value;
  notifyMap();
  void writeMapEnabled(value);
}

export function toggleMapEnabled(): boolean {
  const next = !isMapEnabled();
  setMapEnabled(next);
  return next;
}

export function getMapEnabledSnapshot() {
  return isMapEnabled();
}

export function subscribeMapEnabled(onChange: () => void) {
  const onLocal = () => onChange();
  mapBus.addEventListener("change", onLocal);
  void hydrateMapEnabled().then(() => onChange());
  const stopHall = subscribeHall("prefs", () => {
    void hydrateMapEnabled().then(() => onChange());
  });
  return () => {
    mapBus.removeEventListener("change", onLocal);
    stopHall();
  };
}
