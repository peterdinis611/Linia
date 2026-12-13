"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { HallLoader } from "@/components/status/HallLoader";
import { useI18n } from "@/i18n/provider";
import { transitAgencies } from "@/lib/carriers";
import {
  delayMinutes,
  formatClockRange,
  isTransitMode,
  legName,
  liveTransitLegIndex,
} from "@/lib/format";
import { pathPointsForLeg } from "@/lib/transit/path";
import type { Itinerary, Place, SelectedPlace, TransitAlert } from "@/lib/transit/types";
import type { MapPickMode, RouteMode } from "../hooks/use-journey-search";
import type { RecentSearch } from "../lib/recent";
import type { PinnedSearch } from "../lib/pinned";
import {
  getMapEnabledSnapshot,
  setMapEnabled,
  subscribeMapEnabled,
} from "../lib/map-perf";
import { BOARD_MAP_ZOOM, roleForMapClick } from "../lib/pins";
import { itineraryKey } from "../lib/share";
import { HallTape } from "./AlertStrip";
import { QuickRoutes } from "./QuickRoutes";

const MAP_ALT_CHIP_MAX = 4;
/** Cap alternatives passed into the map (also exported for callers). */
export const MAP_ALT_MAX = 4;

const RouteMapInner = dynamic(() => import("./RouteMapInner"), {
  ssr: false,
  loading: () => <MapLoading />,
});

function MapLoading() {
  const { t } = useI18n();
  return (
    <div className="map-loading" data-testid="map-loading">
      <HallLoader label={t("map.loading")} />
    </div>
  );
}

type RouteMapProps = {
  itinerary: Itinerary | null;
  alternatives?: Itinerary[];
  compareItinerary?: Itinerary | null;
  from: SelectedPlace | null;
  to: SelectedPlace | null;
  via: Array<SelectedPlace | null>;
  ends?: SelectedPlace[];
  routeMode: RouteMode;
  highlightCarriers?: string[];
  fitKey: number;
  pickMode: MapPickMode;
  pendingPick: SelectedPlace | null;
  pinBusy: boolean;
  pocketed: boolean;
  lockPins?: boolean;
  onTogglePocket: () => void;
  onPickModeChange: (mode: MapPickMode) => void;
  onMapClick: (lat: number, lon: number, zoom: number) => void | Promise<boolean | void>;
  onMarkerDrag: (
    role: "from" | "to" | `via.${number}`,
    lat: number,
    lon: number,
  ) => void;
  onAssignPending: (role: "from" | "to" | "via") => void;
  onOpenStation?: (place: Place) => void;
  onSelectJourney?: (key: string) => void;
  recents?: RecentSearch[];
  pins?: PinnedSearch[];
  routeAlerts?: TransitAlert[];
  onRecentSelect?: (item: RecentSearch) => void;
  onPinnedSelect?: (item: PinnedSearch) => void;
};

export function RouteMap({
  itinerary,
  alternatives = [],
  compareItinerary = null,
  from,
  to,
  via,
  ends = [],
  routeMode,
  highlightCarriers = [],
  fitKey,
  pickMode,
  pendingPick,
  pinBusy,
  pocketed,
  lockPins = false,
  onTogglePocket,
  onPickModeChange,
  onMapClick,
  onMarkerDrag,
  onAssignPending,
  onOpenStation,
  onSelectJourney,
  recents = [],
  pins = [],
  routeAlerts = [],
  onRecentSelect,
  onPinnedSelect,
}: RouteMapProps) {
  const { locale, t } = useI18n();
  const stageId = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const mapOn = useSyncExternalStore(
    subscribeMapEnabled,
    getMapEnabledSnapshot,
    () => true,
  );
  const viaNames =
    routeMode === "via"
      ? via
          .filter((stop): stop is SelectedPlace => Boolean(stop))
          .map((stop) => stop.name)
      : [];
  const nextIdleRole = roleForMapClick("idle", { from, to, via });
  const hintRole = pickMode !== "idle" ? pickMode : nextIdleRole;
  const caption =
    from && to
      ? [from.name, ...viaNames, to.name].join(" → ")
      : from
        ? from.name
        : pendingPick
          ? t("map.pinned", { name: pendingPick.name })
          : t("map.europe");
  const carriers = itinerary ? transitAgencies(itinerary) : [];
  const transitLegs =
    itinerary?.legs.filter((leg) => isTransitMode(leg.mode)).slice(0, 4) ?? [];
  const liveIndex = itinerary ? liveTransitLegIndex(itinerary) : -1;
  const liveLeg = liveIndex >= 0 ? itinerary?.legs[liveIndex] : undefined;
  const liveDelay = liveLeg ? delayMinutes(liveLeg) : null;
  const liveLine = liveLeg ? legName(liveLeg) : "";
  const selectedKey = itinerary ? itineraryKey(itinerary) : null;
  const compareKey = compareItinerary
    ? itineraryKey(compareItinerary)
    : null;
  const trackChoices = (() => {
    const rows: Array<{
      key: string;
      label: string;
      kind: "selected" | "alt" | "compare";
    }> = [];
    if (itinerary && selectedKey) {
      rows.push({
        key: selectedKey,
        label: formatClockRange(
          itinerary.startTime,
          itinerary.endTime,
          locale,
        ),
        kind: "selected",
      });
    }
    if (compareItinerary && compareKey && compareKey !== selectedKey) {
      rows.push({
        key: compareKey,
        label: formatClockRange(
          compareItinerary.startTime,
          compareItinerary.endTime,
          locale,
        ),
        kind: "compare",
      });
    }
    for (const item of alternatives.slice(0, MAP_ALT_CHIP_MAX)) {
      const key = itineraryKey(item);
      if (key === selectedKey || key === compareKey) continue;
      if (rows.some((row) => row.key === key)) continue;
      rows.push({
        key,
        label: formatClockRange(item.startTime, item.endTime, locale),
        kind: "alt",
      });
    }
    return rows;
  })();

  const approximate = Boolean(
    itinerary &&
      itinerary.legs.some(
        (leg) =>
          !leg.legGeometry?.points && pathPointsForLeg(leg).length > 1,
      ),
  );

  useEffect(() => {
    if (!mapOn) {
      setMapReady(false);
      setFull(false);
      if (pickMode !== "idle") onPickModeChange("idle");
      return;
    }
    if (full) {
      setMapReady(true);
      return;
    }
    const node = stageRef.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setMapReady(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setMapReady(true);
      },
      { rootMargin: "160px", threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [full, mapOn, pickMode, onPickModeChange]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (full) {
        setFull(false);
        return;
      }
      if (pickMode !== "idle") onPickModeChange("idle");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [full, pickMode, onPickModeChange]);

  return (
    <>
      <button
        type="button"
        className="map-pocket"
        data-testid="map-pocket"
        data-open={!pocketed}
        aria-expanded={!pocketed}
        aria-controls={stageId}
        onClick={onTogglePocket}
      >
        <span className="map-pocket-fold" aria-hidden="true" />
        <span className="map-pocket-copy">
          <span className="kicker">{t("map.pocketKicker")}</span>
          <span className="map-pocket-line">{caption}</span>
        </span>
        <span className="stamp">{pocketed ? t("map.unfold") : t("map.fold")}</span>
      </button>
      <div
        ref={stageRef}
        id={stageId}
        data-pick={pickMode}
        data-map-off={!mapOn || undefined}
        className={`map-stage${pickMode !== "idle" ? " map-stage-picking" : ""}${full ? " map-stage-full" : ""}`}
      >
      {!mapOn ? (
        <div className="map-off" data-testid="map-off">
          <p className="kicker">{t("map.perfOffKicker")}</p>
          <p className="map-off-title">{t("map.perfOffTitle")}</p>
          <p className="map-off-body">{t("map.perfOffBody")}</p>
          <button
            type="button"
            className="stamp"
            data-testid="map-perf-enable"
            onClick={() => setMapEnabled(true)}
          >
            {t("map.perfEnable")}
          </button>
        </div>
      ) : mapReady ? (
        <RouteMapInner
          itinerary={itinerary}
          alternatives={alternatives.slice(0, MAP_ALT_MAX)}
          compareItinerary={compareItinerary}
          from={from}
          to={to}
          via={via}
          ends={ends}
          pendingPick={pendingPick}
          highlightCarriers={highlightCarriers}
          fitKey={fitKey}
          pickMode={pickMode}
          full={full}
          lockPins={lockPins}
          onMapClick={async (lat, lon, zoom) => {
            const opened = await onMapClick(lat, lon, zoom);
            if (opened && full) setFull(false);
            return opened;
          }}
          onMarkerDrag={onMarkerDrag}
          onToggleFull={() => setFull((value) => !value)}
          onSelectJourney={onSelectJourney}
          onOpenStation={
            onOpenStation
              ? (place) => {
                  if (full) setFull(false);
                  onOpenStation(place);
                }
              : undefined
          }
        />
      ) : (
        <div className="h-full w-full" data-testid="map-pending" />
      )}
      {mapOn ? (
      <>
      <div className="map-pin-dock pointer-events-none">
        <div className="map-pin-bar pointer-events-auto">
          <PickStamp
            label={t("map.origin")}
            longLabel={t("map.pinOrigin")}
            testId="pin-origin"
            active={pickMode === "from"}
            onClick={() => onPickModeChange(pickMode === "from" ? "idle" : "from")}
          />
          {routeMode === "board" ? null : (
            <>
          <PickStamp
            label={t("map.destination")}
            longLabel={t("map.pinDestination")}
            testId="pin-destination"
            active={pickMode === "to"}
            onClick={() => onPickModeChange(pickMode === "to" ? "idle" : "to")}
          />
          <PickStamp
            label={t("map.via")}
            longLabel={t("map.pinVia")}
            testId="pin-via"
            active={pickMode === "via"}
            onClick={() => onPickModeChange(pickMode === "via" ? "idle" : "via")}
          />
            </>
          )}
        </div>
        {pickMode === "idle" && (recents.length > 0 || pins.length > 0) ? (
          <div className="map-quick-routes pointer-events-auto">
            <QuickRoutes
              compact
              maxRecents={3}
              recents={recents}
              pins={pins}
              onRecentSelect={onRecentSelect}
              onPinnedSelect={onPinnedSelect}
            />
          </div>
        ) : null}
      </div>
      <div className="map-overlay pointer-events-none">
        {routeAlerts.length > 0 && pickMode === "idle" ? (
          <div className="map-hall-tape pointer-events-auto">
            <HallTape alerts={routeAlerts} kicker={t("alerts.route")} />
          </div>
        ) : null}
        <div
          className="map-plaque pointer-events-auto"
          data-picking={pickMode !== "idle" || undefined}
          data-live={liveLeg ? "true" : undefined}
        >
          <p className="kicker">{t("map.pocketKicker")}</p>
          {pickMode !== "idle" ? (
            <p className="map-plaque-title">
              {pinBusy
                ? t("map.reading")
                : t("map.picking", {
                    target:
                      pickMode === "from"
                        ? t("map.targetOrigin")
                        : pickMode === "to"
                          ? t("map.targetDestination")
                          : t("map.targetVia"),
                  })}
            </p>
          ) : (
            <>
              <p className="map-plaque-title">
                {pinBusy ? t("map.reading") : caption}
              </p>
              {from || to ? (
                <p className="map-plaque-legend" aria-hidden="true">
                  {from ? (
                    <span className="map-seal-mini map-pin-from">A</span>
                  ) : null}
                  {from && to ? (
                    <span className="map-plaque-arrow">→</span>
                  ) : null}
                  {viaNames.map((_, index) => (
                    <span key={index} className="map-seal-mini map-pin-via">
                      {index + 1}
                    </span>
                  ))}
                  {to ? (
                    <span className="map-seal-mini map-pin-to">B</span>
                  ) : null}
                </p>
              ) : null}
              {pendingPick ? (
                <div className="map-plaque-assign">
                  <button
                    type="button"
                    className="stamp"
                    onClick={() => onAssignPending("from")}
                  >
                    {t("map.origin")}
                  </button>
                  <button
                    type="button"
                    className="stamp"
                    onClick={() => onAssignPending("via")}
                  >
                    {t("map.via")}
                  </button>
                  <button
                    type="button"
                    className="stamp"
                    onClick={() => onAssignPending("to")}
                  >
                    {t("map.destination")}
                  </button>
                </div>
              ) : null}
              {!pendingPick && hintRole !== "pending" && routeMode !== "board" ? (
                <p className="map-plaque-hint">
                  {t("map.clickToSet", {
                    target:
                      hintRole === "from"
                        ? t("map.targetOrigin")
                        : hintRole === "to"
                          ? t("map.targetDestination")
                          : t("map.targetVia"),
                  })}
                </p>
              ) : null}
              {!pendingPick && pickMode === "idle" ? (
                <p className="map-plaque-hint">{t("map.clickForBoard")}</p>
              ) : null}
              {approximate ? (
                <p className="map-plaque-hint">{t("map.approximate")}</p>
              ) : null}
              {trackChoices.length > 1 && onSelectJourney ? (
                <div
                  className="map-track-rails"
                  role="listbox"
                  aria-label={t("map.tracks")}
                  data-testid="map-track-rails"
                >
                  {trackChoices.map((track) => (
                    <button
                      key={track.key}
                      type="button"
                      role="option"
                      className="map-track-rail"
                      data-kind={track.kind}
                      data-on={track.kind === "selected"}
                      aria-selected={track.kind === "selected"}
                      onClick={() => onSelectJourney(track.key)}
                    >
                      <span className="map-track-swatch" aria-hidden="true" />
                      <span className="map-track-label">{track.label}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {liveLeg && liveLine ? (
                <p
                  className="map-plaque-live"
                  data-testid="map-live-leg"
                  data-delayed={liveDelay != null && liveDelay > 0}
                >
                  {liveDelay != null && liveDelay > 0
                    ? t("map.delayedLeg", {
                        line: liveLine,
                        delay: t("detail.delayLate", {
                          minutes: liveDelay,
                        }),
                      })
                    : t("map.liveLeg", { line: liveLine })}
                </p>
              ) : null}
              {(carriers.length > 0 || transitLegs.length > 0) && (
                <div className="map-plaque-chips">
                  {carriers.map((name) => (
                    <span key={name} className="map-chip">
                      {name}
                    </span>
                  ))}
                  {transitLegs.map((leg, index) => (
                    <span
                      key={`${leg.startTime}-${index}`}
                      className="map-chip map-chip-line"
                    >
                      {legName(leg) && legName(leg) !== "Walk"
                        ? legName(leg)
                        : t(`modes.${leg.mode}`)}
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
      </>
      ) : null}
      </div>
    </>
  );
}

function PickStamp({
  label,
  longLabel,
  active,
  testId,
  onClick,
}: {
  label: string;
  longLabel: string;
  active: boolean;
  testId: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="stamp"
      data-testid={testId}
      data-on={active}
      aria-pressed={active}
      aria-label={longLabel}
      title={longLabel}
      onClick={onClick}
    >
      <span className="map-pin-long">{longLabel}</span>
      <span className="map-pin-short">{label}</span>
    </button>
  );
}
