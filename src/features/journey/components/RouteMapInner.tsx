"use client";

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  IconCollapse,
  IconExpand,
  IconFit,
  IconLayers,
  IconLocate,
  IconMinus,
  IconPlus,
  IconSatellite,
  IconOrbit,
  IconTools,
  IconView3d,
} from "@/components/icons";
import type {
  LngLatBoundsLike,
  Map as MapLibreMap,
  MapMouseEvent,
  StyleSpecification,
} from "maplibre-gl";
import {
  Map,
  MapMarker,
  MapRoute,
  MarkerContent,
  MarkerPopup,
  useMap,
} from "@/components/ui/map";
import { useI18n } from "@/i18n/provider";
import { useTheme } from "@/components/theme/ThemeProvider";
import { carrierName } from "@/lib/carriers";
import {
  delayMinutes,
  isTransitMode,
  legColor,
  legName,
  liveTransitLegIndex,
} from "@/lib/format";
import {
  mapCallStops,
  pathPointsForLeg,
  simplifyPath,
} from "@/lib/transit/path";
import type { Itinerary, Place, SelectedPlace } from "@/lib/transit/types";
import type { MapPickMode } from "../hooks/use-journey-search";
import { itineraryIsLive, legPhase, livePositionOnLeg } from "../lib/progress";
import { itineraryKey } from "../lib/share";
import { tightTransferAtPlace, tightTransfers } from "../lib/ticket-notes";

const EUROPE_CENTER: [number, number] = [10, 50.1];
const CALL_ZOOM = 9;
const CALL_MAX = 28;
const PATH_MAX_POINTS = 200;
/** Other result tracks drawn faded under the selected print. */
export const MAP_ALT_MAX = 4;
const TERRAIN_SOURCE = "linia-terrain";
const HILLSHADE_LAYER = "linia-hillshade";
const VIEW_3D_PITCH = 68;
const VIEW_3D_BEARING = -28;
/** Full turn in ~28s — slow enough to read the wall chart. */
const ORBIT_DEG_PER_SEC = 13;

function prefersReducedMotion() {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

function motionDuration(ms: number) {
  return prefersReducedMotion() ? 0 : ms;
}

function applyTerrain(map: MapLibreMap, on: boolean, night = false) {
  if (on) {
    if (!map.getSource(TERRAIN_SOURCE)) {
      map.addSource(TERRAIN_SOURCE, {
        type: "raster-dem",
        tiles: [
          "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        ],
        encoding: "terrarium",
        tileSize: 256,
        maxzoom: 15,
      });
    }
    map.setTerrain({
      source: TERRAIN_SOURCE,
      exaggeration: night ? 1.55 : 1.7,
    });
    if (!map.getLayer(HILLSHADE_LAYER)) {
      const beforeId = map
        .getStyle()
        ?.layers?.find((layer) => layer.type === "symbol")?.id;
      map.addLayer(
        {
          id: HILLSHADE_LAYER,
          type: "hillshade",
          source: TERRAIN_SOURCE,
          paint: {
            "hillshade-exaggeration": night ? 0.55 : 0.62,
            "hillshade-shadow-color": night ? "#05070c" : "#2a241c",
            "hillshade-highlight-color": night ? "#d7e4f5" : "#fff8ec",
            "hillshade-accent-color": night ? "#6b7f9a" : "#8a7352",
            "hillshade-illumination-direction": 315,
            "hillshade-illumination-anchor": "viewport",
          },
        },
        beforeId,
      );
    }
    try {
      map.setSky(
        night
          ? {
              "sky-color": "#0a1220",
              "horizon-color": "#1a2738",
              "fog-color": "#101820",
              "atmosphere-blend": 0.62,
            }
          : {
              "sky-color": "#9eb8d4",
              "horizon-color": "#e8dfd0",
              "fog-color": "#efe6d8",
              "atmosphere-blend": 0.55,
            },
      );
    } catch {
      // unsupported sky
    }
    return;
  }
  map.setTerrain(null);
  if (map.getLayer(HILLSHADE_LAYER)) {
    map.removeLayer(HILLSHADE_LAYER);
  }
  try {
    map.setSky({});
  } catch {
    // ignore
  }
  if (map.getSource(TERRAIN_SOURCE)) {
    map.removeSource(TERRAIN_SOURCE);
  }
}

function enter3dCamera(map: MapLibreMap) {
  const zoom = map.getZoom();
  map.easeTo({
    pitch: VIEW_3D_PITCH,
    bearing: normalizeBearing(map.getBearing() || VIEW_3D_BEARING),
    zoom: zoom > 5 ? Math.max(zoom - 0.45, map.getMinZoom()) : zoom,
    duration: motionDuration(920),
    easing: (t) => 1 - (1 - t) ** 3,
  });
}

function exit3dCamera(map: MapLibreMap) {
  map.easeTo({
    pitch: 0,
    bearing: 0,
    duration: motionDuration(520),
    easing: (t) => 1 - (1 - t) ** 3,
  });
}

function normalizeBearing(bearing: number) {
  const wrapped = ((bearing % 360) + 360) % 360;
  return wrapped > 180 ? wrapped - 360 : wrapped;
}

const ALT_COLORS_LIGHT = ["#91897d", "#6a645a", "#c0b9ae", "#7a7268"];
const ALT_COLORS_DARK = ["#8b97a8", "#5c6b7e", "#3a4556", "#2a3340"];

type Basemap = "map" | "satellite";

const SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    esri: {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      attribution:
        "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics",
      maxzoom: 19,
    },
    labels: {
      type: "raster",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
      ],
      tileSize: 256,
      maxzoom: 19,
    },
  },
  layers: [
    { id: "esri", type: "raster", source: "esri" },
    { id: "labels", type: "raster", source: "labels" },
  ],
};

type RouteMapInnerProps = {
  itinerary: Itinerary | null;
  /** Other board prints drawn under the selected track. */
  alternatives?: Itinerary[];
  /** Held print for two-up compare. */
  compareItinerary?: Itinerary | null;
  from: SelectedPlace | null;
  to: SelectedPlace | null;
  via: Array<SelectedPlace | null>;
  ends?: SelectedPlace[];
  pendingPick: SelectedPlace | null;
  highlightCarriers?: string[];
  fitKey: number;
  pickMode: MapPickMode;
  full?: boolean;
  lockPins?: boolean;
  onMapClick: (lat: number, lon: number) => void;
  onMarkerDrag: (
    role: "from" | "to" | `via.${number}`,
    lat: number,
    lon: number,
  ) => void;
  onToggleFull?: () => void;
  onOpenStation?: (place: Place) => void;
  onSelectJourney?: (key: string) => void;
};

type PathRole = "selected" | "alt" | "compare";

type PathLeg = {
  id: string;
  journeyKey: string;
  role: PathRole;
  /** MapLibre order: [lng, lat] */
  coordinates: [number, number][];
  color: string;
  dashed: boolean;
  faded: boolean;
  live: boolean;
  delayed: boolean;
  label: string;
};

function samePin(a: SelectedPlace, b: SelectedPlace) {
  return Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;
}

function latLonToLngLat(points: [number, number][]): [number, number][] {
  return points.map(([lat, lon]) => [lon, lat]);
}

function pathWantsHalo(path: PathLeg) {
  return path.role === "selected" && (path.live || (!path.faded && !path.dashed));
}

function pathsForItinerary(
  itinerary: Itinerary,
  options: {
    role: PathRole;
    altIndex?: number;
    highlightCarriers: string[];
    nightMap: boolean;
    labelPrefix?: string;
    t: (key: string, params?: Record<string, string | number>) => string;
  },
): PathLeg[] {
  const journey = itineraryKey(itinerary);
  const liveIndex =
    options.role === "selected" ? liveTransitLegIndex(itinerary) : -1;
  const altColor = options.nightMap
    ? ALT_COLORS_DARK[options.altIndex ?? 0] ?? ALT_COLORS_DARK[0]!
    : ALT_COLORS_LIGHT[options.altIndex ?? 0] ?? ALT_COLORS_LIGHT[0]!;
  const compareColor = options.nightMap ? "#ffc857" : "#ffb020";

  return itinerary.legs
    .map((leg, index) => {
      const agency = carrierName(leg);
      const carrierFade =
        options.role === "selected" &&
        options.highlightCarriers.length > 0 &&
        Boolean(agency) &&
        !options.highlightCarriers.includes(agency!);
      const delay = delayMinutes(leg);
      const delayed = (delay ?? 0) > 0 && options.role === "selected";
      const live = index === liveIndex && isTransitMode(leg.mode);
      const dashed =
        options.role === "compare" || !isTransitMode(leg.mode);
      const faded = options.role !== "selected" || carrierFade;
      const coordinates = latLonToLngLat(
        simplifyPath(pathPointsForLeg(leg), PATH_MAX_POINTS),
      );
      const color =
        options.role === "compare"
          ? compareColor
          : options.role === "alt"
            ? altColor
            : delayed
              ? options.nightMap
                ? liftChartColor("#ff3b30")
                : "#e11d2e"
              : options.nightMap
                ? liftChartColor(legColor(leg))
                : legColor(leg);
      return {
        id: [
          options.role,
          journey,
          leg.tripId ?? leg.routeShortName ?? index,
          leg.mode,
          dashed ? "d" : "s",
          faded ? "f" : "o",
          live ? "L" : "x",
          coordinates.length,
        ].join(":"),
        journeyKey: journey,
        role: options.role,
        coordinates,
        color,
        dashed,
        faded,
        live,
        delayed,
        label: [
          options.labelPrefix,
          isTransitMode(leg.mode)
            ? legName(leg)
            : options.t(`modes.${leg.mode}`),
          agency,
          live ? options.t("detail.now") : null,
          delayed && delay != null
            ? options.t("detail.delayLate", { minutes: delay })
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      } satisfies PathLeg;
    })
    .filter((path) => path.coordinates.length > 1);
}

function liftChartColor(hex: string): string {
  const raw = hex.replace("#", "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((char) => char + char)
          .join("")
      : raw;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (luminance >= 0.48) return hex;
  const t = 0.46;
  const mix = (channel: number) => Math.round(channel + (247 - channel) * t);
  return `#${[mix(r), mix(g), mix(b)]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}

function stageFitPadding(map: MapLibreMap): {
  padding: { top: number; bottom: number; left: number; right: number };
  maxZoom: number;
} {
  const fallback = {
    padding: { top: 64, bottom: 96, left: 56, right: 28 },
    maxZoom: 16,
  };
  const stage = map.getContainer().closest(".map-stage");
  if (!(stage instanceof HTMLElement)) return fallback;
  const stageBox = stage.getBoundingClientRect();
  if (stageBox.width < 2 || stageBox.height < 2) return fallback;

  const pin = stage.querySelector(".map-pin-dock");
  const plaque = stage.querySelector(".map-overlay");
  const chrome = stage.querySelector(".map-chrome");
  const pinBox = pin?.getBoundingClientRect();
  const plaqueBox = plaque?.getBoundingClientRect();
  const chromeBox = chrome?.getBoundingClientRect();

  return {
    padding: {
      top: pinBox
        ? Math.max(48, Math.round(pinBox.bottom - stageBox.top + 10))
        : 64,
      left: pinBox
        ? Math.max(48, Math.round(pinBox.right - stageBox.left + 10))
        : 56,
      bottom: plaqueBox
        ? Math.max(56, Math.round(stageBox.bottom - plaqueBox.top + 10))
        : 96,
      right: chromeBox
        ? Math.max(28, Math.round(stageBox.right - chromeBox.left + 10))
        : 28,
    },
    maxZoom: 16,
  };
}

function PinSeal({
  kind,
  mark = "",
}: {
  kind: "from" | "to" | "via" | "pending" | "call" | "xfer" | "now";
  mark?: string;
}) {
  return (
    <span className={`map-pin map-pin-${kind}`} title={mark || undefined}>
      {mark ? <span className="map-seal-mark">{mark}</span> : null}
    </span>
  );
}

export default function RouteMapInner({
  itinerary,
  alternatives = [],
  compareItinerary = null,
  from,
  to,
  via,
  ends = [],
  pendingPick,
  highlightCarriers = [],
  fitKey,
  pickMode,
  full = false,
  lockPins = false,
  onMapClick,
  onMarkerDrag,
  onToggleFull,
  onOpenStation,
  onSelectJourney,
}: RouteMapInnerProps) {
  const { t } = useI18n();
  const now = useNow(Boolean(itinerary && itineraryIsLive(itinerary)));
  const [basemap, setBasemap] = useState<Basemap>("map");
  const [satLabelsReady, setSatLabelsReady] = useState(false);
  const { resolved } = useTheme();
  const nightMap = resolved === "dark";
  const halo = nightMap
    ? "#f3e6c8"
    : basemap === "satellite"
      ? "#181410"
      : "#faf6ec";

  useEffect(() => {
    if (basemap === "satellite") setSatLabelsReady(true);
  }, [basemap]);

  const paths = useMemo<PathLeg[]>(() => {
    const selectedKey = itinerary ? itineraryKey(itinerary) : null;
    const compareKey = compareItinerary
      ? itineraryKey(compareItinerary)
      : null;
    const alts = alternatives
      .filter((item) => {
        const key = itineraryKey(item);
        return key !== selectedKey && key !== compareKey;
      })
      .slice(0, MAP_ALT_MAX);

    const out: PathLeg[] = [];
    alts.forEach((item, altIndex) => {
      out.push(
        ...pathsForItinerary(item, {
          role: "alt",
          altIndex,
          highlightCarriers,
          nightMap,
          labelPrefix: t("map.altTrack", { n: altIndex + 1 }),
          t,
        }),
      );
    });
    if (compareItinerary && compareKey !== selectedKey) {
      out.push(
        ...pathsForItinerary(compareItinerary, {
          role: "compare",
          highlightCarriers,
          nightMap,
          labelPrefix: t("map.compareTrack"),
          t,
        }),
      );
    }
    if (itinerary) {
      out.push(
        ...pathsForItinerary(itinerary, {
          role: "selected",
          highlightCarriers,
          nightMap,
          t,
        }),
      );
    }
    return out;
  }, [
    itinerary,
    alternatives,
    compareItinerary,
    highlightCarriers,
    nightMap,
    t,
  ]);

  const viaPoints = useMemo(
    () => via.filter((stop): stop is SelectedPlace => Boolean(stop)),
    [via],
  );
  const extraEnds = useMemo(
    () =>
      ends.filter(
        (place) =>
          (!from || !samePin(place, from)) && (!to || !samePin(place, to)),
      ),
    [ends, from, to],
  );
  const callSkip = useMemo(
    () =>
      [from, to, pendingPick, ...viaPoints].filter(
        (place): place is SelectedPlace => Boolean(place),
      ),
    [from, to, pendingPick, viaPoints],
  );
  const transferNotes = useMemo(
    () => (itinerary ? tightTransfers(itinerary) : []),
    [itinerary],
  );
  const livePoint = useMemo(() => {
    if (!itinerary) return null;
    const riding = itinerary.legs.find(
      (leg) => isTransitMode(leg.mode) && legPhase(leg, now) === "current",
    );
    const point = riding ? livePositionOnLeg(riding, now) : null;
    return point ? ([point[1], point[0]] as [number, number]) : null;
  }, [itinerary, now]);

  const previewLine = useMemo<[number, number][]>(() => {
    const pins: [number, number][] = [];
    if (from) pins.push([from.lon, from.lat]);
    for (const stop of viaPoints) pins.push([stop.lon, stop.lat]);
    if (to) pins.push([to.lon, to.lat]);
    return pins;
  }, [from, to, viaPoints]);

  const spurLines = useMemo<[number, number][][]>(() => {
    if (!from) return [];
    return extraEnds.map((place) => [
      [from.lon, from.lat],
      [place.lon, place.lat],
    ]);
  }, [from, extraEnds]);

  const previewColor = nightMap ? "#ffc857" : "#ffb020";

  const fitPoints = useMemo<[number, number][]>(() => {
    const fromPaths = paths.flatMap((path) => path.coordinates);
    if (fromPaths.length > 0 && extraEnds.length === 0) return fromPaths;
    const pins: [number, number][] = [...fromPaths];
    if (from) pins.push([from.lon, from.lat]);
    for (const stop of viaPoints) pins.push([stop.lon, stop.lat]);
    if (to) pins.push([to.lon, to.lat]);
    for (const place of extraEnds) pins.push([place.lon, place.lat]);
    return pins;
  }, [paths, from, to, viaPoints, extraEnds]);

  const mapStyles = useMemo(() => {
    if (basemap !== "satellite") return undefined;
    const style = satLabelsReady
      ? SATELLITE_STYLE
      : ({
          ...SATELLITE_STYLE,
          sources: { esri: SATELLITE_STYLE.sources.esri },
          layers: [{ id: "esri", type: "raster" as const, source: "esri" }],
        } satisfies StyleSpecification);
    return { light: style, dark: style };
  }, [basemap, satLabelsReady]);

  const tileSkin = [
    basemap === "map" && !nightMap ? "map-tiles-paper" : "",
    basemap === "map" && nightMap ? "map-tiles-ink" : "",
    nightMap && basemap === "satellite" ? "map-tiles-sat-night" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={`h-full w-full ${tileSkin}`.trim()}>
      <Map
        center={EUROPE_CENTER}
        zoom={4}
        minZoom={2}
        maxZoom={19}
        maxPitch={85}
        pitchWithRotate
        dragRotate
        touchPitch
        touchZoomRotate
        theme={nightMap ? "dark" : "light"}
        styles={mapStyles}
        className={`h-full w-full ${tileSkin}`.trim()}
        attributionControl={{ compact: true }}
      >
        <MapResizer />
        <MapClickCatcher pickMode={pickMode} onClick={onMapClick} />
        <FitPoints points={fitPoints} fitKey={fitKey} />
        <MapToolbar
          basemap={basemap}
          nightMap={nightMap}
          full={full}
          fitPoints={fitPoints}
          onBasemapChange={setBasemap}
          onToggleFull={onToggleFull}
        />
        <JourneyPaths
          paths={paths}
          preview={previewLine}
          spurs={spurLines}
          previewColor={previewColor}
          halo={halo}
          onSelectJourney={onSelectJourney}
        />
        <CallStopMarkers
          itinerary={itinerary}
          skip={callSkip}
          transferNotes={transferNotes}
          pickMode={pickMode}
          onOpenStation={onOpenStation}
        />
        {livePoint ? (
          <MapMarker longitude={livePoint[0]} latitude={livePoint[1]}>
            <MarkerContent className="map-pin-host">
              <PinSeal kind="now" />
            </MarkerContent>
          </MapMarker>
        ) : null}
        {from ? (
          <MapMarker
            longitude={from.lon}
            latitude={from.lat}
            draggable={!lockPins}
            onDragEnd={({ lat, lng }) => onMarkerDrag("from", lat, lng)}
          >
            <MarkerContent className="map-pin-host">
              <PinSeal kind="from" mark="A" />
            </MarkerContent>
            <MarkerPopup className="map-slip">
              <p className="map-slip-kicker">{t("map.origin")}</p>
              <p className="map-slip-name">{from.name}</p>
            </MarkerPopup>
          </MapMarker>
        ) : null}
        {via.map((stop, index) =>
          stop ? (
            <MapMarker
              key={`${stop.id}-${index}`}
              longitude={stop.lon}
              latitude={stop.lat}
              draggable={!lockPins}
              onDragEnd={({ lat, lng }) =>
                onMarkerDrag(`via.${index}`, lat, lng)
              }
            >
              <MarkerContent className="map-pin-host">
                <PinSeal kind="via" mark={String(index + 1)} />
              </MarkerContent>
              <MarkerPopup className="map-slip">
                <p className="map-slip-kicker">{t("map.via")}</p>
                <p className="map-slip-name">
                  {t("map.viaStop", { n: index + 1, name: stop.name })}
                </p>
              </MarkerPopup>
            </MapMarker>
          ) : null,
        )}
        {to ? (
          <MapMarker
            longitude={to.lon}
            latitude={to.lat}
            draggable={!lockPins}
            onDragEnd={({ lat, lng }) => onMarkerDrag("to", lat, lng)}
          >
            <MarkerContent className="map-pin-host">
              <PinSeal kind="to" mark="B" />
            </MarkerContent>
            <MarkerPopup className="map-slip">
              <p className="map-slip-kicker">{t("map.destination")}</p>
              <p className="map-slip-name">{to.name}</p>
            </MarkerPopup>
          </MapMarker>
        ) : null}
        {extraEnds.map((place) => (
          <MapMarker
            key={place.id}
            longitude={place.lon}
            latitude={place.lat}
          >
            <MarkerContent className="map-pin-host">
              <PinSeal kind="to" mark="B" />
            </MarkerContent>
            <MarkerPopup className="map-slip">
              <p className="map-slip-kicker">{t("map.destination")}</p>
              <p className="map-slip-name">{place.name}</p>
            </MarkerPopup>
          </MapMarker>
        ))}
        {pendingPick ? (
          <MapMarker
            longitude={pendingPick.lon}
            latitude={pendingPick.lat}
          >
            <MarkerContent className="map-pin-host">
              <PinSeal kind="pending" mark="·" />
            </MarkerContent>
            <MarkerPopup className="map-slip">
              <p className="map-slip-kicker">
                {t("map.pinned", { name: pendingPick.name })}
              </p>
              <p className="map-slip-name">{pendingPick.name}</p>
            </MarkerPopup>
          </MapMarker>
        ) : null}
      </Map>
    </div>
  );
}

function useNow(live: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, [live]);
  return now;
}

function useNarrowChrome() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 63.99rem)");
    const sync = () => setNarrow(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return narrow;
}

function MapClickCatcher({
  pickMode,
  onClick,
}: {
  pickMode: MapPickMode;
  onClick: (lat: number, lon: number) => void;
}) {
  const { map, isLoaded } = useMap();

  useEffect(() => {
    if (!map) return;
    map.getCanvas().style.cursor = pickMode === "idle" ? "" : "crosshair";
    return () => {
      map.getCanvas().style.cursor = "";
    };
  }, [map, pickMode]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const handle = (event: MapMouseEvent) => {
      const target = event.originalEvent.target as HTMLElement | null;
      if (
        target?.closest(
          ".maplibregl-marker, .maplibregl-popup, .map-chrome, button, a",
        )
      ) {
        return;
      }
      onClick(event.lngLat.lat, event.lngLat.lng);
    };
    map.on("click", handle);
    return () => {
      map.off("click", handle);
    };
  }, [map, isLoaded, onClick]);

  return null;
}

function MapToolbar({
  basemap,
  nightMap,
  full,
  fitPoints,
  onBasemapChange,
  onToggleFull,
}: {
  basemap: Basemap;
  nightMap: boolean;
  full: boolean;
  fitPoints: [number, number][];
  onBasemapChange: (value: Basemap) => void;
  onToggleFull?: () => void;
}) {
  const { map, isLoaded } = useMap();
  const { t } = useI18n();
  const narrow = useNarrowChrome();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [view3d, setView3d] = useState(false);
  const [orbit, setOrbit] = useState(false);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const showTools = !narrow || toolsOpen;
  const view3dRef = useRef(view3d);
  view3dRef.current = view3d;

  useEffect(() => {
    if (!map) return;
    const stage = map.getContainer().closest(".map-stage");
    setHost(stage instanceof HTMLElement ? stage : null);
  }, [map]);

  useEffect(() => {
    if (!narrow) setToolsOpen(false);
  }, [narrow]);

  useEffect(() => {
    if (!map || !isLoaded) return;

    const syncTerrain = () => {
      if (!map.isStyleLoaded()) return;
      applyTerrain(map, view3d, nightMap);
    };

    syncTerrain();

    const onStyle = () => {
      syncTerrain();
      if (!view3dRef.current) return;
      map.jumpTo({
        pitch: Math.max(map.getPitch(), VIEW_3D_PITCH),
        bearing: map.getBearing() || VIEW_3D_BEARING,
      });
    };
    map.on("style.load", onStyle);
    return () => {
      map.off("style.load", onStyle);
      if (map.getTerrain()) applyTerrain(map, false, nightMap);
    };
  }, [map, isLoaded, view3d, nightMap]);

  useEffect(() => {
    if (!map || !isLoaded) return;
    if (view3d) {
      enter3dCamera(map);
      return;
    }
    setOrbit(false);
    exit3dCamera(map);
  }, [map, isLoaded, view3d]);

  useEffect(() => {
    if (!map || !isLoaded || !orbit) return;
    if (!view3d) {
      setView3d(true);
      return;
    }
    if (prefersReducedMotion()) {
      setOrbit(false);
      return;
    }

    let raf = 0;
    let last = performance.now();
    let paused = false;
    let resumeTimer: ReturnType<typeof setTimeout> | null = null;

    const tick = (now: number) => {
      const dt = Math.min(48, now - last);
      last = now;
      if (!paused && !map.isMoving()) {
        map.setBearing(map.getBearing() + (ORBIT_DEG_PER_SEC * dt) / 1000);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const bumpPause = () => {
      paused = true;
      if (resumeTimer) clearTimeout(resumeTimer);
      resumeTimer = setTimeout(() => {
        paused = false;
        last = performance.now();
      }, 1800);
    };
    const stopOrbit = () => setOrbit(false);

    const onVisibility = () => {
      if (document.hidden) stopOrbit();
    };

    map.on("dragstart", bumpPause);
    map.on("rotatestart", bumpPause);
    map.on("pitchstart", bumpPause);
    map.on("zoomstart", bumpPause);
    map.getCanvas().addEventListener("pointerdown", bumpPause);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      cancelAnimationFrame(raf);
      if (resumeTimer) clearTimeout(resumeTimer);
      map.off("dragstart", bumpPause);
      map.off("rotatestart", bumpPause);
      map.off("pitchstart", bumpPause);
      map.off("zoomstart", bumpPause);
      map.getCanvas().removeEventListener("pointerdown", bumpPause);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [map, isLoaded, orbit, view3d]);

  function locateHere() {
    if (!navigator.geolocation || !map) return;
    navigator.geolocation.getCurrentPosition(
      (position) => {
        map.easeTo({
          center: [position.coords.longitude, position.coords.latitude],
          zoom: Math.max(map.getZoom(), 15),
          pitch: view3d ? VIEW_3D_PITCH : map.getPitch(),
          duration: motionDuration(600),
        });
      },
      () => {
        // permission or timeout — stay put
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  }

  function fitTicket() {
    if (!map) return;
    fitMapToPoints(map, fitPoints, view3d);
  }

  function toggleOrbit() {
    setOrbit((on) => {
      const next = !on;
      if (next && !view3d) setView3d(true);
      return next;
    });
  }

  const chrome = (
    <div
      className="map-chrome"
      role="toolbar"
      aria-label={t("map.view")}
      data-collapsed={narrow && !toolsOpen ? "true" : undefined}
    >
      {narrow ? (
        <ChromeButton
          label={toolsOpen ? t("map.hideTools") : t("map.tools")}
          pressed={toolsOpen}
          testId="map-tools"
          onClick={() => setToolsOpen((open) => !open)}
        >
          {toolsOpen ? <IconCollapse /> : <IconTools />}
        </ChromeButton>
      ) : null}
      {showTools ? (
        <>
          <ChromeButton
            label={t("map.mapLabel")}
            pressed={basemap === "map"}
            onClick={() => onBasemapChange("map")}
          >
            <IconLayers />
          </ChromeButton>
          <ChromeButton
            label={t("map.satelliteLabel")}
            pressed={basemap === "satellite"}
            onClick={() => onBasemapChange("satellite")}
          >
            <IconSatellite />
          </ChromeButton>
          <ChromeButton
            label={view3d ? t("map.viewFlat") : t("map.view3d")}
            pressed={view3d}
            testId="map-3d"
            onClick={() =>
              setView3d((on) => {
                if (on) setOrbit(false);
                return !on;
              })
            }
          >
            <IconView3d />
          </ChromeButton>
          <ChromeButton
            label={orbit ? t("map.orbitStop") : t("map.orbit")}
            pressed={orbit}
            testId="map-orbit"
            onClick={toggleOrbit}
          >
            <IconOrbit />
          </ChromeButton>
          <ChromeButton
            label={t("map.here")}
            testId="map-here"
            onClick={locateHere}
          >
            <IconLocate />
          </ChromeButton>
          {fitPoints.length > 0 ? (
            <ChromeButton
              label={t("map.fitTicket")}
              testId="map-fit"
              onClick={fitTicket}
            >
              <IconFit />
            </ChromeButton>
          ) : null}
          {onToggleFull ? (
            <ChromeButton
              label={full ? t("map.exitFullscreen") : t("map.fullscreen")}
              testId="map-fullscreen"
              pressed={full}
              onClick={onToggleFull}
            >
              {full ? <IconCollapse /> : <IconExpand />}
            </ChromeButton>
          ) : null}
          <ChromeButton
            label={t("map.zoomIn")}
            className="map-chrome-zoom"
            testId="map-zoom-in"
            onClick={() => map?.zoomIn({ duration: 200 })}
          >
            <IconPlus />
          </ChromeButton>
          <ChromeButton
            label={t("map.zoomOut")}
            className="map-chrome-zoom"
            testId="map-zoom-out"
            onClick={() => map?.zoomOut({ duration: 200 })}
          >
            <IconMinus />
          </ChromeButton>
        </>
      ) : null}
    </div>
  );

  return host ? createPortal(chrome, host) : null;
}

function fitMapToPoints(
  map: MapLibreMap,
  points: [number, number][],
  view3d = false,
) {
  const pitch = view3d ? Math.max(map.getPitch(), VIEW_3D_PITCH) : 0;
  const bearing = view3d ? map.getBearing() : 0;
  if (points.length === 0) return;
  if (points.length === 1) {
    map.easeTo({
      center: points[0],
      zoom: 15,
      pitch,
      bearing,
      duration: 0,
    });
    return;
  }
  let minLng = points[0]![0];
  let minLat = points[0]![1];
  let maxLng = minLng;
  let maxLat = minLat;
  for (const [lng, lat] of points) {
    minLng = Math.min(minLng, lng);
    maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const { padding, maxZoom } = stageFitPadding(map);
  // Pitched camera needs extra floor so the ticket stays in frame.
  const pitchPad = view3d
    ? {
        top: padding.top + 12,
        right: padding.right + 8,
        bottom: padding.bottom + 36,
        left: padding.left + 8,
      }
    : padding;
  map.fitBounds(
    [
      [minLng, minLat],
      [maxLng, maxLat],
    ] as LngLatBoundsLike,
    {
      padding: pitchPad,
      maxZoom: view3d ? Math.min(maxZoom, 15) : maxZoom,
      duration: 0,
      pitch,
      bearing,
    },
  );
}

function ChromeButton({
  label,
  pressed,
  testId,
  className,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  testId?: string;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      data-on={pressed || undefined}
      data-testid={testId}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function MapResizer() {
  const { map } = useMap();

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    let lastWidth = 0;
    let lastHeight = 0;
    let frame = 0;

    const apply = () => {
      frame = 0;
      const stage = container.closest(".map-stage");
      if (stage instanceof HTMLElement) {
        const style = getComputedStyle(stage);
        if (style.display === "none" || style.visibility === "hidden") return;
      }
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width < 2 || height < 2) return;
      if (width === lastWidth && height === lastHeight) return;
      lastWidth = width;
      lastHeight = height;
      map.resize();
    };
    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(apply);
    };

    apply();
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [map]);

  return null;
}

function CallStopMarkers({
  itinerary,
  skip,
  transferNotes,
  pickMode,
  onOpenStation,
}: {
  itinerary: Itinerary | null;
  skip: SelectedPlace[];
  transferNotes: ReturnType<typeof tightTransfers>;
  pickMode: MapPickMode;
  onOpenStation?: (place: Place) => void;
}) {
  const { map, isLoaded } = useMap();
  const { t } = useI18n();
  const [zoom, setZoom] = useState(4);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const sync = () => setZoom(map.getZoom());
    sync();
    map.on("zoomend", sync);
    return () => {
      map.off("zoomend", sync);
    };
  }, [map, isLoaded]);

  const callStops = useMemo(() => {
    if (!itinerary) return [];
    const all = mapCallStops(itinerary, skip, {
      max: zoom >= CALL_ZOOM ? CALL_MAX : undefined,
    });
    if (zoom >= CALL_ZOOM) return all;
    return all.filter((stop) => tightTransferAtPlace(stop, transferNotes));
  }, [itinerary, skip, transferNotes, zoom]);

  return (
    <>
      {callStops.map((stop, index) => {
        const canBoard = Boolean(
          stop.stopId && onOpenStation && pickMode === "idle",
        );
        const tight = tightTransferAtPlace(stop, transferNotes);
        const label = tight
          ? t("map.tightTransfer", {
              name: stop.name,
              minutes: tight.minutes,
            })
          : t("map.callAt", { name: stop.name });
        return (
          <MapMarker
            key={stop.stopId ?? `${stop.name}-${stop.lat}-${index}`}
            longitude={stop.lon}
            latitude={stop.lat}
            onClick={() => {
              if (!canBoard || !onOpenStation) return;
              onOpenStation(stop);
            }}
          >
            <MarkerContent className="map-pin-host">
              <span title={label}>
                <PinSeal
                  kind={tight ? "xfer" : "call"}
                  mark={tight ? "×" : ""}
                />
              </span>
            </MarkerContent>
            {canBoard ? null : (
              <MarkerPopup className="map-slip">{label}</MarkerPopup>
            )}
          </MapMarker>
        );
      })}
    </>
  );
}

function JourneyPaths({
  paths,
  preview,
  spurs = [],
  previewColor,
  halo,
  onSelectJourney,
}: {
  paths: PathLeg[];
  preview: [number, number][];
  spurs?: [number, number][][];
  previewColor: string;
  halo: string;
  onSelectJourney?: (key: string) => void;
}) {
  return (
    <>
      {paths.length === 0 && preview.length >= 2 ? (
        <MapRoute
          id="preview"
          coordinates={preview}
          color={previewColor}
          width={3.5}
          opacity={0.78}
          dashArray={[2, 2]}
          interactive={false}
        />
      ) : null}
      {spurs.map((spur, index) =>
        spur.length >= 2 ? (
          <MapRoute
            key={`spur-${index}`}
            id={`spur-${index}`}
            coordinates={spur}
            color={previewColor}
            width={2}
            opacity={0.32}
            dashArray={[2, 2]}
            interactive={false}
          />
        ) : null,
      )}
      {paths.map((path) => {
        const liveWeight = path.live ? 2 : 0;
        const wantHalo = pathWantsHalo(path);
        const selectable =
          Boolean(onSelectJourney) && path.role !== "selected";
        const opacity =
          path.role === "compare"
            ? 0.72
            : path.role === "alt"
              ? 0.42
              : path.faded
                ? 0.28
                : 0.96;
        const width =
          path.role === "compare"
            ? 4
            : path.role === "alt"
              ? 3
              : (path.dashed ? 3 : path.faded ? 3 : 5) + liveWeight;
        return (
          <Fragment key={path.id}>
            {wantHalo ? (
              <MapRoute
                id={`${path.id}-halo`}
                coordinates={path.coordinates}
                color={halo}
                width={(path.dashed ? 6 : 8) + liveWeight}
                opacity={path.live ? 0.95 : 0.85}
                dashArray={path.dashed ? [2, 2] : undefined}
                interactive={false}
              />
            ) : null}
            <MapRoute
              id={path.id}
              coordinates={path.coordinates}
              color={path.color}
              width={width}
              opacity={opacity}
              dashArray={path.dashed ? [2, 2] : undefined}
              active={path.role === "selected" && path.live}
              interactive={selectable}
              onClick={
                selectable
                  ? () => onSelectJourney?.(path.journeyKey)
                  : undefined
              }
            />
          </Fragment>
        );
      })}
    </>
  );
}

function FitPoints({
  points,
  fitKey,
}: {
  points: [number, number][];
  fitKey: number;
}) {
  const { map, isLoaded } = useMap();
  const lastKey = useRef<number | null>(null);
  const lastCount = useRef(0);

  useEffect(() => {
    if (!map || !isLoaded) return;
    const appeared = lastCount.current === 0 && points.length > 0;
    const keyChanged = lastKey.current !== fitKey;
    lastCount.current = points.length;

    if (points.length === 0) {
      if (lastKey.current !== null) {
        map.jumpTo({ center: EUROPE_CENTER, zoom: 4 });
      }
      lastKey.current = fitKey;
      return;
    }
    lastKey.current = fitKey;
    if (!keyChanged && !appeared) return;
    fitMapToPoints(map, points, map.getPitch() >= 20);
  }, [map, isLoaded, points, fitKey]);

  return null;
}
