import { beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, unknown>();

vi.mock("@/lib/idb", () => ({
  PREFS_STORE: "prefs",
  openLiniaDb: vi.fn(async () => ({
    transaction: () => {
      const tx = {
        objectStore: () => ({
          get: (key: string) => {
            const request = {
              result: store.get(key),
              onsuccess: null as null | (() => void),
              onerror: null as null | (() => void),
            };
            queueMicrotask(() => request.onsuccess?.());
            return request;
          },
          put: (value: unknown, key: string) => {
            store.set(key, value);
          },
        }),
        oncomplete: null as null | (() => void),
        onerror: null as null | (() => void),
        onabort: null as null | (() => void),
      };
      queueMicrotask(() => tx.oncomplete?.());
      return tx;
    },
  })),
  requestToPromise: async <T>(request: {
    result: T;
    onsuccess: null | (() => void);
  }) =>
    new Promise<T>((resolve) => {
      request.onsuccess = () => resolve(request.result);
    }),
  txDone: async (tx: { oncomplete: null | (() => void) }) =>
    new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
    }),
  publishHall: vi.fn(),
  subscribeHall: () => () => {},
}));

describe("map-perf preference", () => {
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("indexedDB", {});
    vi.resetModules();
  });

  it("defaults to on and persists toggles in IndexedDB", async () => {
    const mapPerf = await import("@/features/journey/lib/map-perf");
    expect(mapPerf.isMapEnabled()).toBe(true);
    expect(mapPerf.toggleMapEnabled()).toBe(false);
    await vi.waitFor(() => {
      expect(store.get("map-enabled")).toBe(false);
    });
    await mapPerf.hydrateMapEnabled();
    expect(mapPerf.isMapEnabled()).toBe(false);
  });

  it("restores a saved off preference", async () => {
    store.set("map-enabled", false);
    const mapPerf = await import("@/features/journey/lib/map-perf");
    await mapPerf.hydrateMapEnabled();
    expect(mapPerf.isMapEnabled()).toBe(false);
  });
});
