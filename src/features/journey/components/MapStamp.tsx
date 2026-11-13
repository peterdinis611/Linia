"use client";

import { useSyncExternalStore } from "react";
import { useI18n } from "@/i18n/provider";
import {
  getMapEnabledSnapshot,
  subscribeMapEnabled,
  toggleMapEnabled,
} from "../lib/map-perf";

export function MapStamp() {
  const { t } = useI18n();
  const on = useSyncExternalStore(
    subscribeMapEnabled,
    getMapEnabledSnapshot,
    () => true,
  );

  return (
    <button
      type="button"
      className="sound-stamp"
      data-on={on}
      data-testid="map-perf"
      aria-pressed={on}
      aria-label={t("map.perfToggle")}
      title={on ? t("map.perfOn") : t("map.perfOff")}
      onClick={() => toggleMapEnabled()}
    >
      {on ? t("map.perfOn") : t("map.perfOff")}
    </button>
  );
}
