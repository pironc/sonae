import maplibregl from "maplibre-gl";
import { addScaleControl } from "./mapScale";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "./usePageTitle";
import { Link, useBlocker, useLocation, useNavigate } from "react-router-dom";
import {
  getSavedRoute,
  planRoute,
  saveRoute,
  sendChatMessage,
  updateSavedRoute,
} from "./api";
import ConfirmDialog from "./ConfirmDialog";
import DateRangePicker from "./DateRangePicker";
import LogoMark from "./LogoMark";
import MapLocationSearch, { type PlaceHit } from "./MapLocationSearch";
import { mapStyleUrl } from "./mapConfig";
import TerrainProfile from "./TerrainProfile";
import type {
  ApproachOption,
  ChatMessage,
  ElevationPreference,
  ElevationSample,
  ResolvedCampsite,
  RouteVisibility,
  SafetyAssessment,
  SavedRouteWaypoint,
  SurfacePreference,
} from "./types";
import { formatDistance, formatDuration, formatElevation } from "./units";
import { Dropdown, type PrefOption } from "./controls";
import SaveRouteDialog, { type SaveRouteFormValues } from "./SaveRouteDialog";
import { useUnits } from "./auth/useUnits";
import {
  WAYPOINT_HIT_LAYERS,
  WAYPOINT_VIA_ICON_ID,
  WAYPOINTS_SOURCE_ID,
  addWaypointMarkerLayers,
  waypointDotUrls,
} from "./waypointMarkers";
import {
  EMPTY_ROUTE,
  haversineKm,
  pathDistanceKm,
} from "./pathGeometry";
import {
  addTerrainOverlayLayers,
  syncTerrainHover,
  syncTerrainSelection,
  type TerrainSelectionRange,
} from "./terrainMapOverlay";
import MapLoadCover from "./MapLoadCover";

const ROUTE_SOURCE_ID = "sonae-route";
const PENDING_SEGMENT_SOURCE_ID = "sonae-pending-segment";
const SNAP_PREVIEW_SOURCE_ID = "sonae-snap-preview";
const SNAP_PREVIEW_LAYER = "sonae-snap-preview-layer";
const CAMPSITES_SOURCE_ID = "sonae-campsites";
const CAMPSITES_LAYER = "sonae-campsites-layer";
const CAMPSITE_ICON_ID = "sonae-campsite-tent";
const APPROACH_SOURCE_ID = "sonae-approaches";
const APPROACH_LINE_LAYER = "sonae-approaches-line";
const APPROACH_LINE_DIM_LAYER = "sonae-approaches-line-dim";
const APPROACH_POINTS_SOURCE_ID = "sonae-approach-points";
const APPROACH_POINTS_LAYER = "sonae-approach-points-layer";
const DEFAULT_CENTER: [number, number] = [2.1047, 42.3147]; // Planoles
const DEFAULT_ZOOM = 14;
// Collapses rapid Undo/Redo key-repeat (~20-30ms) and post-drag release into
// a single /route/plan once the burst settles, without adding perceptible lag
// to a normal click.
const ROUTE_PLAN_DEBOUNCE_MS = 60;
// Screen-space radius for "near the drawn path" snap-to-insert previews.
const PATH_SNAP_PX = 22;
// Ignore path-snap candidates that land this close to an existing waypoint so
// we don't stack a via on top of start/end.
const PATH_SNAP_WAYPOINT_CLEAR_PX = 28;
// Mouse must move at least this far before a waypoint mousedown counts as a drag
// (below that, release is a click -- on the start marker that opens the
// End here / Delete end menu when a route already exists).
const WAYPOINT_DRAG_THRESHOLD_PX = 4;
// Or hold this long without moving: also starts a drag (click-and-hold to move
// the start without needing an initial nudge).
const WAYPOINT_DRAG_HOLD_MS = 200;
/** The browser's click lands within a few ms of mouseup; a later click is a
 *  genuine new one, even right after moving a pin. */
const IGNORE_CLICK_AFTER_PRESS_MS = 300;
/** Canvas cursor while a path-snap (insert via / close on start) is armed.
 *  White + with a thin black outline — no surrounding disc. */
const SNAP_ADD_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
    `<path d="M12 5v14M5 12h14" fill="none" stroke="#181d26" stroke-width="3.25" stroke-linecap="round"/>` +
    `<path d="M12 5v14M5 12h14" fill="none" stroke="#ffffff" stroke-width="1.75" stroke-linecap="round"/>` +
    `</svg>`,
)}") 12 12, crosshair`;

// Hiking is the only supported activity, and routing is always trail-biased, so
// there's no activity or path-preference picker. Valhalla routes trail-first by
// default (higher track/hiking willingness); the surface / elevation dropdowns
// below are the only routing knobs the UI exposes.

// Surface / elevation preferences. Valhalla only approximates these (no real
// pedestrian surface-tag costing, no literal min/max elevation) — the UI keeps
// the labels short without best-effort caveats on each option.

function IconSurfaceAny() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M2 11.5c1.2-1.4 2.4-1.4 3.6 0s2.4 1.4 3.6 0 2.4-1.4 3.6 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M2 8c1.2-1.4 2.4-1.4 3.6 0s2.4 1.4 3.6 0 2.4-1.4 3.6 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.55"
      />
    </svg>
  );
}

function IconSurfaceDirt() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M2.5 10.5c1.5-2 3-2.5 5-1s3.5.8 5.5-1.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="4.5" cy="12.5" r="0.9" fill="currentColor" />
      <circle cx="8" cy="13" r="0.7" fill="currentColor" />
      <circle cx="11.5" cy="12.2" r="0.85" fill="currentColor" />
    </svg>
  );
}

function IconSurfacePaved() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.5v11" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M12 2.5v11" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 3.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 7.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 11.5v2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function IconElevationAny() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.5 11.5 5 6.5l3 3 3.5-6 3 8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconElevationMaximize() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.5 13 5.5 6l2.5 3L11 3.5 14.5 13"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconElevationMinimize() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M1.5 9.5c2-1.5 3.5-1.5 5 0s3.5 1.5 5 0 2.5-1.2 3.5-.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}




function IconMoveUp() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 13V3.5M4 7l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconMoveDown() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v9.5M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconRemove() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function IconUndo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {/* Optically centered — previous paths sat low in the box. */}
      <path
        d="M6.5 3.75 3 7.25 6.5 10.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 7.25h7.25a3.75 3.75 0 0 1 0 7.5H8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconRedo() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M11.5 3.75 15 7.25 11.5 10.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 7.25H7.75a3.75 3.75 0 0 0 0 7.5H10"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Reverse start↔end (two opposing arrows), matching common route editors. */
function IconReverse() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M3.5 6.25h9.5M10.5 3.75 13.5 6.25 10.5 8.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M14.5 11.75H5M7.5 9.25 4.5 11.75 7.5 14.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <path
        d="M3.75 5.25h10.5M7 5.25V3.75h4v1.5M5.25 5.25l.6 9h6.3l.6-9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconChat() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3.5c-4.97 0-9 3.36-9 7.5 0 1.83.79 3.51 2.1 4.81-.15 1.2-.66 2.36-1.55 3.29a.4.4 0 0 0 .3.68c1.87-.03 3.42-.66 4.55-1.42 1.1.4 2.32.64 3.6.64 4.97 0 9-3.36 9-7.5s-4.03-8-9-8z"
        fill="currentColor"
      />
    </svg>
  );
}

function IconPencil() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M8.2 2.8l3 3L5 12H2v-3l6.2-6.2z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconBookmark() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3.5 2.5h7v10l-3.5-2.2L3.5 12.5v-10z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconLocate() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconZoomIn() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M4 8h8M8 4v8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconZoomOut() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 8h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function IconCompass() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 3.2l1.4 4.2L8 12.8 6.6 7.4z" fill="currentColor" opacity="0.85" />
    </svg>
  );
}

function IconClose() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3.5 3.5l7 7M10.5 3.5l-7 7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconMinimize() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ~8ms per word: a 50-word reply plays out in ~400ms -- fast enough to never
// feel like waiting, slow enough to read as "the model is talking".
const STREAM_MS_PER_WORD = 8;

/** Reveals `text` word by word (LLM-chatbot style) instead of pasting it all
 * at once. Calls `onProgress` on every reveal step (the parent auto-scrolls
 * the transcript there) and `onDone` once the full text is visible. */
function StreamingText({
  text,
  onProgress,
  onDone,
}: {
  text: string;
  onProgress?: () => void;
  onDone?: () => void;
}) {
  const words = useMemo(() => text.match(/\S+\s*/g) ?? [text], [text]);
  const [visibleCount, setVisibleCount] = useState(0);
  // Keep the callbacks in refs so a re-created closure doesn't restart the
  // animation mid-stream.
  const onProgressRef = useRef(onProgress);
  const onDoneRef = useRef(onDone);
  onProgressRef.current = onProgress;
  onDoneRef.current = onDone;

  useEffect(() => {
    // setInterval (not requestAnimationFrame): rAF stops entirely in hidden/
    // backgrounded tabs, which would freeze the reveal mid-message; an
    // elapsed-time interval keeps going and always catches up in one tick.
    const start = performance.now();
    const timer = setInterval(() => {
      const target = Math.min(
        words.length,
        Math.floor((performance.now() - start) / STREAM_MS_PER_WORD) + 1,
      );
      setVisibleCount(target);
      onProgressRef.current?.();
      if (target >= words.length) {
        clearInterval(timer);
        onDoneRef.current?.();
      }
    }, 16);
    return () => clearInterval(timer);
  }, [words]);

  return <>{words.slice(0, visibleCount).join("")}</>;
}


/** Waiting indicator: a shimmering phrase (Claude/Cursor-style horizontal
 * highlight sweep) that cycles "Thinking." → "Thinking.." → "Thinking..."
 * then rotates to the next trip-relevant verb while the API call is in flight. */
function ThinkingIndicator({ phrases }: { phrases: string[] }) {
  const [phraseIndex, setPhraseIndex] = useState(0);
  const [dotCount, setDotCount] = useState(1);
  useEffect(() => {
    const dotsTimer = setInterval(() => {
      setDotCount((previous) => {
        if (previous >= 3) {
          setPhraseIndex((i) => (i + 1) % phrases.length);
          return 1;
        }
        return previous + 1;
      });
    }, 500);
    return () => clearInterval(dotsTimer);
  }, [phrases]);
  return (
    <div className="chat-bubble assistant thinking" role="status">
      <span className="thinking-text">
        {phrases[phraseIndex]}
        {".".repeat(dotCount)}
      </span>
    </div>
  );
}

interface MapWaypoint {
  id: string;
  lng: number;
  lat: number;
}

type WaypointUpdater = (previous: MapWaypoint[]) => MapWaypoint[];

// Per-waypoint snapped position from the routing engine: [lat, lon], keyed by
// MapWaypoint.id so a point's snap survives edits elsewhere in the list.
type SnappedById = Record<string, [number, number]>;




/** Closest point on segment AB to P, in screen/pixel space. */
function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { x: number; y: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return { x: ax, y: ay, t: 0 };
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return { x: ax + t * dx, y: ay + t * dy, t };
}

interface PathSnapCandidate {
  lng: number;
  lat: number;
  /** Index of the path vertex at the start of the nearest segment. */
  pathIndex: number;
  /** Splice index into the waypoints array (always a via slot, never past end). */
  insertAt: number;
  /** `close-start` = set / manage the end on the start pin (loop). */
  kind?: "via" | "close-start";
}

/** Nearest point on the route polyline within `maxPx` of the cursor.
 * `path` is `[lat, lon][]`. Optional index bounds keep a dragged waypoint
 * between its neighbours so list order stays consistent without a replan. */
function findNearestOnPath(
  mapInstance: maplibregl.Map,
  path: [number, number][],
  point: { x: number; y: number },
  maxPx: number,
  pathIndexMin = 0,
  pathIndexMax = Number.POSITIVE_INFINITY,
): { lng: number; lat: number; pathIndex: number } | null {
  if (path.length < 2) return null;
  const lo = Math.max(0, pathIndexMin);
  const hi = Math.min(path.length - 2, pathIndexMax);

  let best: { lng: number; lat: number; pathIndex: number; dist: number } | null = null;
  for (let i = lo; i <= hi; i++) {
    const a = mapInstance.project([path[i][1], path[i][0]]);
    const b = mapInstance.project([path[i + 1][1], path[i + 1][0]]);
    const nearest = closestPointOnSegment(point.x, point.y, a.x, a.y, b.x, b.y);
    const dist = Math.hypot(nearest.x - point.x, nearest.y - point.y);
    if (dist > maxPx) continue;
    if (best && dist >= best.dist) continue;
    const lngLat = mapInstance.unproject([nearest.x, nearest.y]);
    best = { lng: lngLat.lng, lat: lngLat.lat, pathIndex: i, dist };
  }
  return best ? { lng: best.lng, lat: best.lat, pathIndex: best.pathIndex } : null;
}

/** Find the nearest point on the route for inserting a new via. Returns null
 * when nothing is close enough, or when the nearest spot sits on top of an
 * existing waypoint marker. */
function findPathSnap(
  mapInstance: maplibregl.Map,
  path: [number, number][],
  point: { x: number; y: number },
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
  pathIndexById: Record<string, number>,
  maxPx: number,
): PathSnapCandidate | null {
  if (path.length < 2 || waypoints.length < 2) return null;

  const best = findNearestOnPath(mapInstance, path, point, maxPx);
  if (!best) return null;

  // Don't offer a snap that would land on (or under) an existing marker.
  for (const wp of waypoints) {
    const [lng, lat] = displayPosition(wp, snappedById);
    const screen = mapInstance.project([lng, lat]);
    if (Math.hypot(screen.x - point.x, screen.y - point.y) < PATH_SNAP_WAYPOINT_CLEAR_PX) {
      return null;
    }
  }

  // Insert after the last waypoint whose path index is still at/before the
  // snap, clamped so we always create a via (never replace start/end).
  let insertAt = 1;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const idx = pathIndexById[waypoints[i].id];
    if (idx !== undefined && idx <= best.pathIndex) insertAt = i + 1;
  }
  insertAt = Math.max(1, Math.min(insertAt, waypoints.length - 1));

  return {
    lng: best.lng,
    lat: best.lat,
    pathIndex: best.pathIndex,
    insertAt,
    kind: "via",
  };
}

/** Cursor near the start pin: offer closing the route on start (End here menu).
 *  Same clear radius that suppresses ordinary via snaps on top of markers. */
function findStartCloseSnap(
  mapInstance: maplibregl.Map,
  point: { x: number; y: number },
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
): PathSnapCandidate | null {
  if (waypoints.length < 2) return null;
  const start = waypoints[0];
  const [lng, lat] = displayPosition(start, snappedById);
  const screen = mapInstance.project([lng, lat]);
  if (Math.hypot(screen.x - point.x, screen.y - point.y) > PATH_SNAP_WAYPOINT_CLEAR_PX) {
    return null;
  }
  return { lng, lat, pathIndex: 0, insertAt: -1, kind: "close-start" };
}

/** True when start and end pins sit on top of each other (or nearly so) in
 *  screen space — the Delete menu then offers Delete start / Delete end. */
function startAndEndPinsNear(
  mapInstance: maplibregl.Map,
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
): boolean {
  if (waypoints.length < 2) return false;
  const start = waypoints[0];
  const end = waypoints[waypoints.length - 1];
  if (start.id === end.id) return true;
  const [sLng, sLat] = displayPosition(start, snappedById);
  const [eLng, eLat] = displayPosition(end, snappedById);
  const a = mapInstance.project([sLng, sLat]);
  const b = mapInstance.project([eLng, eLat]);
  return Math.hypot(a.x - b.x, a.y - b.y) <= PATH_SNAP_WAYPOINT_CLEAR_PX;
}

// Waypoint marker icons live in waypointMarkers.ts (shared with route preview).

/** Draws a rounded pin with a white triangular "tent" glyph for AI-suggested
 * campsite markers, on the blue accent so it reads as an app-placed suggestion
 * distinct from the user's own green/white/checkered waypoints. */
function buildCampsiteIcon(): { width: number; height: number; data: Uint8Array } {
  const size = 44; // pixelRatio 2 -> 22px logical marker
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const radius = size / 2 - 3;

  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#2563eb";
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();

  // Tent: a triangle with a centre pole notch.
  const w = radius * 1.05;
  const h = radius * 0.82;
  const baseY = center + h / 2;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(center, center - h / 2); // apex
  ctx.lineTo(center - w / 2, baseY); // bottom-left
  ctx.lineTo(center - w * 0.08, baseY); // notch left
  ctx.lineTo(center, center - h * 0.1); // inner peak
  ctx.lineTo(center + w * 0.08, baseY); // notch right
  ctx.lineTo(center + w / 2, baseY); // bottom-right
  ctx.closePath();
  ctx.fill();

  const imageData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(imageData.data.buffer) };
}

/** Short human ETA for a campsite marker: a local wall-clock label when the
 * trip has a planned start ("Sat 15:42"), otherwise elapsed hours in ("≈4h in"). */
function formatCampsiteEta(campsite: ResolvedCampsite, t: TFunction, lang: string): string {
  if (campsite.arrival_iso) {
    const d = new Date(campsite.arrival_iso);
    return d.toLocaleString(lang, { weekday: "short", hour: "2-digit", minute: "2-digit" });
  }
  const h = campsite.arrival_hours;
  return h < 1
    ? t("map.campEtaMinutes", { value: Math.round(h * 60) })
    : t("map.campEtaHours", { value: h.toFixed(1) });
}

/** A single waypoint's display position: its routing-engine-snapped location
 * if we've ever successfully computed one for it, otherwise its raw click
 * location. snappedById only ever gains an entry for a waypoint once it was
 * actually part of a resolved 2+-point route, so a *freshly* placed lone
 * point (never yet part of one) naturally has no entry and shows raw -- but
 * a lone point left over after undoing back down to it keeps showing at its
 * last snapped spot instead of jumping back to the original raw click. */
function displayPosition(wp: MapWaypoint, snappedById: SnappedById): [number, number] {
  const snapped = snappedById[wp.id];
  // snappedById stores [lat, lon] (matching the API contract); GeoJSON Point
  // coordinates are [lng, lat].
  return snapped ? [snapped[1], snapped[0]] : [wp.lng, wp.lat];
}

/** Places each waypoint marker at its routing-engine-snapped position (once
 * known for that specific point) instead of the raw click location, so
 * markers sit on the trail the route line is actually drawn along. A newly
 * placed end (not yet snapped) still uses the checkered end icon -- it's
 * always going to be the finish, so previewing it as a white via was wrong. */
function waypointsToGeoJSON(
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
  labelOf: (index: number, total: number) => string,
): GeoJSON.Feature<GeoJSON.Point>[] {
  return waypoints.map((wp, index) => {
    const isEnd = index === waypoints.length - 1;
    const isStart = index === 0;
    // Lone point (start and end) keeps start styling until a second exists.
    const role = isStart ? "start" : isEnd ? "end" : "via";
    const [lng, lat] = displayPosition(wp, snappedById);

    return {
      type: "Feature",
      properties: {
        id: wp.id,
        role,
        label: labelOf(index, waypoints.length),
      },
      geometry: { type: "Point", coordinates: [lng, lat] },
    };
  });
}

/** Merge live snaps with any prefix snaps from `lastResolved` so a brief
 * snappedById lag after undo can't flash the black pending segment over a
 * route we already know how to draw. */
function snapsForPendingPreview(
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
  lastResolved: ResolvedRoute | null,
): SnappedById {
  if (
    !lastResolved ||
    waypoints.length === 0 ||
    waypoints.length > lastResolved.waypointIds.length
  ) {
    return snappedById;
  }
  for (let i = 0; i < waypoints.length; i++) {
    if (waypoints[i].id !== lastResolved.waypointIds[i]) return snappedById;
  }
  const merged: SnappedById = { ...snappedById };
  for (const wp of waypoints) {
    if (!merged[wp.id] && lastResolved.snappedPointById[wp.id]) {
      merged[wp.id] = lastResolved.snappedPointById[wp.id];
    }
  }
  return merged;
}

/** Ephemeral straight-line preview while `/route/plan` is in flight for
 * *newly added* trailing waypoints. Not part of history. Never redraws
 * segments that are already covered by `lastResolved` (so undo to a prefix
 * of a compounded route can't resurrect the black wait line). */
function pendingPreviewLine(
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
  planning: boolean,
  lastResolved: ResolvedRoute | null = null,
): GeoJSON.Feature<GeoJSON.LineString> | null {
  if (!planning || waypoints.length < 2) return null;

  // How much of the current list is already a prefix of the last solid route?
  let covered = 0;
  if (lastResolved) {
    while (
      covered < waypoints.length &&
      covered < lastResolved.waypointIds.length &&
      waypoints[covered].id === lastResolved.waypointIds[covered]
    ) {
      covered++;
    }
  }
  // Undo/restore to a known prefix — nothing is waiting on the API.
  if (covered >= waypoints.length) return null;

  const snaps = snapsForPendingPreview(waypoints, snappedById, lastResolved);
  const newPoints = waypoints.slice(covered);
  if (newPoints.every((wp) => snaps[wp.id])) return null;

  // Anchor on the last covered point (or the first new point) so the preview
  // only spans the still-unresolved tail.
  const anchoredStart = Math.max(0, covered - 1);
  const segment = waypoints.slice(anchoredStart);
  if (segment.length < 2) return null;

  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "LineString",
      coordinates: segment.map((wp) => {
        const [lng, lat] = displayPosition(wp, snaps);
        return [lng, lat];
      }),
    },
  };
}


/** Snapshot of the last successfully-resolved route, kept alongside the
 * waypoint ids/preferences it was computed for -- lets a later removal of
 * only the *trailing* waypoint(s) reuse this instead of recomputing (see
 * truncateFromPrefix). `pathIndexById`/`snappedPointById` are keyed by
 * MapWaypoint.id, restricted to ids still present at each truncation step.
 * `approximate` is true when distance/duration were derived client-side
 * (truncation) rather than returned fresh by the backend. */
interface ResolvedRoute {
  waypointIds: string[];
  surfacePreference: SurfacePreference;
  elevationPreference: ElevationPreference;
  path: [number, number][];
  geometry: GeoJSON.Feature<GeoJSON.LineString>;
  pathIndexById: Record<string, number>;
  snappedPointById: Record<string, [number, number]>;
  distanceKm: number;
  durationHours: number;
  elevationGainM: number | null;
  elevationLossM: number | null;
  elevationProfile: ElevationSample[];
  approximate: boolean;
}

/** Identifies a waypoint list + surface/elevation preferences combination
 * exactly (order and coordinates matter). Used to cache resolved routes so
 * revisiting an
 * exact past state -- most notably Redo -- can restore instantly instead of
 * recomputing. Coordinates are required: the same ids at new lat/lng must
 * miss the cache and re-hit `/route/plan`. */
function routeSignature(
  waypoints: MapWaypoint[],
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
): string {
  return `${surfacePreference}|${elevationPreference}|${waypoints
    .map((wp) => `${wp.id}@${wp.lat.toFixed(5)},${wp.lng.toFixed(5)}`)
    .join(";")}`;
}

/** Nearest vertex index on `path` ([lat, lon][]) to `point`. */
function nearestPathIndex(path: [number, number][], point: [number, number]): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = haversineKm(path[i], point);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

/** If `waypoints` is exactly the leading run of `resolved` (same ids, same
 * order, just fewer trailing ones) under the same preferences, the route
 * for `waypoints` is already known: routing engines compute each leg
 * independently, so dropping the tail can't change the legs that remain.
 * Returns the truncated route (path/geometry cut exactly at the new last
 * waypoint's snapped position, distance/duration approximated client-side),
 * or null if a fresh computation is needed. */
function truncateFromPrefix(
  waypoints: MapWaypoint[],
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  resolved: ResolvedRoute | null,
): ResolvedRoute | null {
  if (!resolved) return null;
  if (
    resolved.surfacePreference !== surfacePreference ||
    resolved.elevationPreference !== elevationPreference
  ) {
    return null;
  }
  if (waypoints.length < 2 || waypoints.length >= resolved.waypointIds.length) return null;
  for (let i = 0; i < waypoints.length; i++) {
    if (waypoints[i].id !== resolved.waypointIds[i]) return null;
  }

  const lastId = waypoints[waypoints.length - 1].id;
  const snapped = resolved.snappedPointById[lastId];
  if (!snapped) return null;
  // Prefer the engine-provided index; fall back to nearest path vertex so a
  // missing/stale index can't force undo into the black pending segment.
  const cutIndex =
    resolved.pathIndexById[lastId] !== undefined
      ? resolved.pathIndexById[lastId]
      : nearestPathIndex(resolved.path, snapped);

  const path: [number, number][] = [...resolved.path.slice(0, cutIndex + 1), snapped];
  const geometry: GeoJSON.Feature<GeoJSON.LineString> = {
    type: "Feature",
    properties: {},
    geometry: {
      type: "LineString",
      coordinates: [
        ...resolved.geometry.geometry.coordinates.slice(0, cutIndex + 1),
        [snapped[1], snapped[0]],
      ],
    },
  };

  const waypointIds = waypoints.map((wp) => wp.id);
  const pathIndexById: Record<string, number> = {};
  const snappedPointById: Record<string, [number, number]> = {};
  for (const id of waypointIds) {
    const point = resolved.snappedPointById[id];
    if (!point) continue;
    snappedPointById[id] = point;
    pathIndexById[id] =
      resolved.pathIndexById[id] !== undefined
        ? resolved.pathIndexById[id]
        : nearestPathIndex(path, point);
  }
  if (!snappedPointById[lastId]) return null;

  const distanceKm = pathDistanceKm(path);
  const ratio = resolved.distanceKm > 0 ? distanceKm / resolved.distanceKm : 0;
  const durationHours = resolved.durationHours * ratio;
  // Elevation of a truncated prefix isn't exactly recomputable client-side (no
  // per-vertex elevations here), so scale by the distance ratio -- rough, hence
  // flagged `approximate`; the next real plan replaces it with exact figures.
  const scale = (value: number | null) => (value == null ? null : Math.round(value * ratio));
  // Keep profile samples that still fall within the truncated distance.
  const elevationProfile = resolved.elevationProfile.filter((s) => s.distance_km <= distanceKm + 1e-6);

  return {
    waypointIds,
    surfacePreference,
    elevationPreference,
    path,
    geometry,
    pathIndexById,
    snappedPointById,
    distanceKm,
    durationHours,
    elevationGainM: scale(resolved.elevationGainM),
    elevationLossM: scale(resolved.elevationLossM),
    elevationProfile,
    approximate: true,
  };
}

/** When a via is inserted onto the already-drawn trail (path snap), reuse the
 *  solid geometry — no `/route/plan` and no black pending segment. */
function insertViaIntoResolved(
  waypoints: MapWaypoint[],
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  resolved: ResolvedRoute | null,
): ResolvedRoute | null {
  if (!resolved) return null;
  if (
    resolved.surfacePreference !== surfacePreference ||
    resolved.elevationPreference !== elevationPreference
  ) {
    return null;
  }
  if (waypoints.length !== resolved.waypointIds.length + 1) return null;

  let insertAt = -1;
  let resolvedIdx = 0;
  for (let i = 0; i < waypoints.length; i++) {
    if (
      resolvedIdx < resolved.waypointIds.length &&
      waypoints[i].id === resolved.waypointIds[resolvedIdx]
    ) {
      resolvedIdx++;
      continue;
    }
    if (insertAt >= 0) return null;
    insertAt = i;
  }
  if (insertAt < 0 || resolvedIdx !== resolved.waypointIds.length) return null;
  // Vias only — not a new start or a new trailing end.
  if (insertAt === 0 || insertAt === waypoints.length - 1) return null;

  const via = waypoints[insertAt];
  const pathIndex = nearestPathIndex(resolved.path, [via.lat, via.lng]);
  const onPath = resolved.path[pathIndex];
  // Must be on the drawn trail (snap), not a free click beside it.
  if (haversineKm(onPath, [via.lat, via.lng]) > 0.04) return null;

  return {
    ...resolved,
    waypointIds: waypoints.map((wp) => wp.id),
    pathIndexById: { ...resolved.pathIndexById, [via.id]: pathIndex },
    snappedPointById: {
      ...resolved.snappedPointById,
      [via.id]: [via.lat, via.lng],
    },
  };
}

/** Prefer an exact cache hit; then an exact match on `lastResolved` (undo of a
 * still-pending trailing add); on-trail via insert (reuse geometry); otherwise
 * truncate a longer resolved route that shares this waypoint id prefix. */
function resolveLocalRoute(
  waypoints: MapWaypoint[],
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  cache: Map<string, ResolvedRoute>,
  lastResolved: ResolvedRoute | null,
): ResolvedRoute | null {
  const signature = routeSignature(waypoints, surfacePreference, elevationPreference);
  const cached = cache.get(signature);
  if (cached) return cached;

  // Undo while a replan is in flight: lastResolved is already exactly this
  // waypoint list *at these coordinates* (snaps still match). Same ids at new
  // lat/lng (e.g. after dragging a pin) must NOT reuse lastResolved — that
  // snapped markers back to the pre-drag trail.
  if (
    lastResolved &&
    waypoints.length >= 2 &&
    lastResolved.surfacePreference === surfacePreference &&
    lastResolved.elevationPreference === elevationPreference &&
    lastResolved.waypointIds.length === waypoints.length &&
    waypoints.every((wp, i) => wp.id === lastResolved.waypointIds[i]) &&
    waypoints.every((wp) => {
      const snap = lastResolved.snappedPointById[wp.id];
      if (!snap) return false;
      return Math.abs(wp.lat - snap[0]) < 1e-5 && Math.abs(wp.lng - snap[1]) < 1e-5;
    })
  ) {
    return lastResolved;
  }

  const inserted = insertViaIntoResolved(
    waypoints,
    surfacePreference,
    elevationPreference,
    lastResolved,
  );
  if (inserted) return inserted;

  const fromLast = truncateFromPrefix(
    waypoints,
    surfacePreference,
    elevationPreference,
    lastResolved,
  );
  if (fromLast) return fromLast;

  for (const candidate of cache.values()) {
    const viaInsert = insertViaIntoResolved(
      waypoints,
      surfacePreference,
      elevationPreference,
      candidate,
    );
    if (viaInsert) return viaInsert;
    const truncated = truncateFromPrefix(
      waypoints,
      surfacePreference,
      elevationPreference,
      candidate,
    );
    if (truncated) return truncated;
  }
  return null;
}

/** When a route resolves, cache it and every leading prefix (2..n-1 points).
 * Rapid clicks often share one /route/plan call, so intermediate history
 * steps never got their own response — without these prefixes, undo falls
 * through to the black pending preview. */
function cacheResolvedWithPrefixes(
  resolved: ResolvedRoute,
  waypoints: MapWaypoint[],
  cache: Map<string, ResolvedRoute>,
) {
  if (
    waypoints.length !== resolved.waypointIds.length ||
    !waypoints.every((wp, i) => wp.id === resolved.waypointIds[i])
  ) {
    return;
  }

  const put = (route: ResolvedRoute, wps: MapWaypoint[]) => {
    const sig = routeSignature(wps, route.surfacePreference, route.elevationPreference);
    const existing = cache.get(sig);
    if (existing && !existing.approximate && route.approximate) return;
    cache.set(sig, route);
  };

  put(resolved, waypoints);
  for (let len = waypoints.length - 1; len >= 2; len--) {
    const prefix = waypoints.slice(0, len);
    const truncated = truncateFromPrefix(
      prefix,
      resolved.surfacePreference,
      resolved.elevationPreference,
      resolved,
    );
    if (truncated) put(truncated, prefix);
  }
}

function editRouteHashFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/route\/([^/]+)\/edit\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

/** Resolve a CSS length (e.g. `min(360px, 40vw)` → px) from `.map-area`. */
function readMapCssPx(varName: string, fallback: number): number {
  const area = document.querySelector(".app .map-area");
  if (!(area instanceof HTMLElement)) return fallback;
  const raw = getComputedStyle(area).getPropertyValue(varName).trim();
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

/** fitBounds padding for the *visible* map — inset past the compose panel,
 *  route footer, and floating chrome so the line isn't clipped at the edges. */
function mapFitPadding(composing: boolean): maplibregl.PaddingOptions {
  const edge = 56;
  const topChrome = 52; // edit toolbar / search row
  const rightChrome = 52; // My Routes + zoom badge
  const panelW = composing ? readMapCssPx("--map-route-panel-width", 360) : 0;
  const bottomChrome = readMapCssPx("--map-bottom-chrome", 68);
  return {
    top: edge + topChrome,
    right: edge + rightChrome,
    bottom: edge + bottomChrome,
    left: edge + panelW,
  };
}

/** Fingerprint of editable route state — used to detect unsaved edits on `/edit`. */
function editDirtyKey(
  waypoints: MapWaypoint[],
  snappedById: SnappedById,
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  rangeStart: string | null,
  rangeEnd: string | null,
): string {
  const pts = waypoints
    .map((wp) => {
      const snap = snappedById[wp.id];
      if (snap) return `${snap[0].toFixed(5)},${snap[1].toFixed(5)}`;
      return `${wp.lat.toFixed(5)},${wp.lng.toFixed(5)}`;
    })
    .join(";");
  return [
    surfacePreference,
    elevationPreference,
    rangeStart ?? "",
    rangeEnd ?? "",
    pts,
  ].join("|");
}

/** Map editor paths: the fresh map and `/route/{hash}/edit`. */
export function isEditorPath(pathname: string): boolean {
  return pathname === "/" || /^\/route\/[^/]+\/edit\/?$/.test(pathname);
}

export default function App() {
  const { t, i18n } = useTranslation();
  const waypointLabel = useCallback(
    (index: number, total: number): string => {
      if (index === 0) return t("map.start");
      if (index === total - 1) return t("map.end");
      return `${t("map.waypoint")} ${index}`;
    },
    [t],
  );
  /** Approach colour names come from the backend in English; localise by key. */
  const approachColorLabel = (option: ApproachOption): string =>
    t(`map.approachColors.${option.color_key}`, { defaultValue: option.color_label });
  const navigate = useNavigate();
  const location = useLocation();
  const urlRouteHash = editRouteHashFromPath(location.pathname);
  const isEditing = urlRouteHash != null;
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapAreaRef = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [mapSettled, setMapSettled] = useState(false);
  /** True while a saved-route deep-link load (+ replan) is in flight — keeps
   *  topo cover up and shows a spinner in the compose panel. */
  const [routeRevealPending, setRouteRevealPending] = useState(
    () => editRouteHashFromPath(location.pathname) != null,
  );
  const commitWaypointsRef = useRef<(updater: WaypointUpdater) => void>(() => {});
  // Last successfully-resolved route, for instant local truncation when only
  // trailing waypoints are removed (see truncateFromPrefix) -- doesn't need to
  // be React state since it's read/written only inside the planning effect.
  const lastResolvedRef = useRef<ResolvedRoute | null>(null);
  // Every resolved route ever seen this session, keyed by routeSignature --
  // lets Redo (and revisiting any other exact past waypoint state) restore
  // instantly instead of recomputing, the same way Undo's truncation does.
  const resolvedCacheRef = useRef<Map<string, ResolvedRoute>>(new Map());
  // Latest values for map event handlers (registered once on load).
  const waypointsRef = useRef<MapWaypoint[]>([]);
  const snappedByIdRef = useRef<SnappedById>({});
  const routePathRef = useRef<[number, number][] | null>(null);
  const pathSnapRef = useRef<PathSnapCandidate | null>(null);
  /** Opens the waypoint Delete menu from one-shot map listeners. */
  const openWaypointMenuRef = useRef<
    (clientX: number, clientY: number, waypointId: string) => void
  >(() => {});
  const draggingRef = useRef<{
    id: string;
    /** True when this drag started on the route's start waypoint. */
    isStart: boolean;
    startX: number;
    startY: number;
    /** True once the pointer moved past the threshold or the hold timer fired. */
    moved: boolean;
    holdTimer: ReturnType<typeof setTimeout> | null;
    /** Latest pointer — used to re-snap when Cmd/Ctrl is pressed mid-drag. */
    lastPoint: { x: number; y: number; lng: number; lat: number } | null;
    /** Screen position for the start-end menu if the press stays a click. */
    clientX: number;
    clientY: number;
  } | null>(null);
  // While true, the planning effect skips network calls -- waypoint drags
  // update the marker live; any drag that actually moved replans on mouseup.
  const suppressPlanRef = useRef(false);
  // Monotonic id so a stale /route/plan response can't wipe a newer route
  // (or collapse the terrain profile) after the user has already added points.
  const planRequestIdRef = useRef(0);
  /** Swallow the browser click that follows releasing a pin (it would otherwise
   *  add a waypoint). A time window, not a "next click" flag: MapLibre emits no
   *  click after a real drag, so a flag would eat the user's next genuine click. */
  const ignoreClicksUntilRef = useRef(0);
  // Browse vs create: map clicks only place waypoints while composing.
  const composingRef = useRef(false);

  const [waypoints, setWaypoints] = useState<MapWaypoint[]>([]);
  const [waypointsCollapsed, setWaypointsCollapsed] = useState(false);
  const [history, setHistory] = useState<MapWaypoint[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState(0);
  // Refs mirror history so rapid clicks can't lose intermediate undo steps to
  // batched/nested setState races (each click must be its own Cmd+Z).
  const historyRef = useRef<MapWaypoint[][]>([[]]);
  const historyIndexRef = useRef(0);
  // Filled once syncRouteForWaypoints is defined; commitWaypoints calls it in
  // the same click/undo event so the solid route updates before paint.
  const syncRouteForWaypointsRef = useRef<
    (next: MapWaypoint[], mode: "undo" | "edit") => void
  >(() => {});
  const [surfacePreference, setSurfacePreference] = useState<SurfacePreference>("any");
  const [elevationPreference, setElevationPreference] = useState<ElevationPreference>("any");
  const unitPreference = useUnits();
  // Map is created once; the scale bar follows later units changes via setUnit.
  const scaleControlRef = useRef<maplibregl.ScaleControl | null>(null);
  const unitPreferenceRef = useRef(unitPreference);
  unitPreferenceRef.current = unitPreference;
  useEffect(() => {
    scaleControlRef.current?.setUnit(unitPreference);
  }, [unitPreference]);
  const [zoomLevel, setZoomLevel] = useState(DEFAULT_ZOOM);
  const [routeGeometry, setRouteGeometry] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(null);
  const [routePath, setRoutePath] = useState<[number, number][] | null>(null);
  const [routeStats, setRouteStats] = useState<{
    distanceKm: number;
    durationHours: number;
    elevationGainM: number | null;
    elevationLossM: number | null;
    approximate: boolean;
  } | null>(null);
  const [elevationProfile, setElevationProfile] = useState<ElevationSample[]>([]);
  const [terrainOpen, setTerrainOpen] = useState(false);
  /** Distance along the route currently hovered on the terrain graph, or null. */
  const [terrainHoverKm, setTerrainHoverKm] = useState<number | null>(null);
  /** Graph selection range in profile-km, mirrored onto the trail. */
  const [terrainSelectionKm, setTerrainSelectionKm] =
    useState<TerrainSelectionRange | null>(null);
  // Per-waypoint (by id, not array index) snapped position -- see
  // waypointsToGeoJSON/pendingPreviewLine for why keying by id matters.
  const [snappedById, setSnappedById] = useState<SnappedById>({});
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [rangeEnd, setRangeEnd] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [assessment, setAssessment] = useState<SafetyAssessment | null>(null);
  const [routeTitle, setRouteTitle] = useState<string | null>(null);
  // Map pane stays mounted under AppShell — own the tab title only on "/" or the editor.
  const editingRoute = editRouteHashFromPath(location.pathname) != null;
  usePageTitle(
    pageTitle(
      editingRoute
        ? t("pageTitle.editing", { name: routeTitle || t("routes.untitled") })
        : t("nav.map"),
    ),
    editingRoute || location.pathname === "/",
  );
  // After save, leave the editor for the route view at `/route/{hash}`.
  // Editor deep-links use `/route/{hash}/edit` (My Routes lives at `/routes`).
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  /** Prefill Save dialog when updating an existing `/route/{hash}/edit` route. */
  const [saveDefaults, setSaveDefaults] = useState<{
    description: string | null;
    visibility: "private" | "public";
    is_favourite: boolean;
    /** Keep `shared` on update unless the user picks Everyone. */
    preserveShared: boolean;
  } | null>(null);
  /** Delete menu when clicking any start / via / end pin.
   *  When start+end overlap, `pair` offers Delete start / Delete end. */
  const [waypointMenu, setWaypointMenu] = useState<{
    x: number;
    y: number;
    placement: "above" | "below";
  } & (
    | { kind: "single"; waypointId: string }
    | { kind: "pair" }
  ) | null>(null);

  /** Baseline fingerprint after an edit-route load — dirty when current differs. */
  const [editBaseline, setEditBaseline] = useState<string | null>(null);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  /** Skip one SPA navigation block (post-save / confirmed discard). */
  const skipLeaveBlockRef = useRef(false);
  // Skip re-fetch when we just saved / loaded this hash ourselves.
  const loadedHashRef = useRef<string | null>(null);
  const [campsites, setCampsites] = useState<ResolvedCampsite[]>([]);
  const [approachOptions, setApproachOptions] = useState<ApproachOption[]>([]);
  const [selectedApproachId, setSelectedApproachId] = useState<string | null>(null);
  const [hoveredApproachId, setHoveredApproachId] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  // Shimmer placeholder cycling
  const [shimmerIdx, setShimmerIdx] = useState(0);
  const [shimmerKey, setShimmerKey] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  // Route composer (floating panel): Create Route / edit URL / existing pins.
  const [composing, setComposing] = useState(
    () => editRouteHashFromPath(location.pathname) != null,
  );
  const [locating, setLocating] = useState(false);
  const [pitch3d, setPitch3d] = useState(false);
  // Index of the assistant message currently being revealed word-by-word;
  // null when nothing is streaming.
  const [streamingIndex, setStreamingIndex] = useState<number | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<HTMLTextAreaElement>(null);

  const scrollTranscriptToBottom = useCallback(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  // Keep the newest content in view whenever the transcript grows or the
  // thinking indicator appears (streaming progress scrolls via onProgress).
  // streamingIndex/campsites matter too: the hazard card and campsite list
  // are held back until the stream finishes, so they add height below the
  // last streamed line and need one more scroll when they pop in.
  useEffect(() => {
    scrollTranscriptToBottom();
  }, [messages, chatSending, chatError, chatOpen, streamingIndex, campsites, approachOptions, scrollTranscriptToBottom]);

  useEffect(() => {
    composingRef.current = composing;
    if (!composing) setWaypointMenu(null);
    const canvas = map.current?.getCanvas();
    if (!canvas || draggingRef.current?.moved) return;
    canvas.style.cursor = composing ? SNAP_ADD_CURSOR : "grabbing";
  }, [composing]);

  openWaypointMenuRef.current = (clientX, clientY, waypointId) => {
    const area = mapAreaRef.current;
    const instance = map.current;
    if (!area || !instance) return;
    const rect = area.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const live = waypointsRef.current;
    const isStartOrEnd =
      live.length >= 2 &&
      (live[0].id === waypointId || live[live.length - 1].id === waypointId);
    const pair =
      isStartOrEnd &&
      startAndEndPinsNear(instance, live, snappedByIdRef.current);
    const menuH = pair ? 84 : 48;
    const gap = 18;
    const topSafe = 56; // edit toolbar / search
    const bottomChrome = readMapCssPx("--map-bottom-chrome", 68);
    const spaceAbove = y - topSafe;
    const spaceBelow = rect.height - y - bottomChrome;
    // Prefer above the pin; only open below when the top would clip harder.
    const placement: "above" | "below" =
      spaceAbove >= menuH + gap || spaceAbove >= spaceBelow ? "above" : "below";
    setWaypointMenu(
      pair
        ? { x, y, placement, kind: "pair" }
        : { x, y, placement, kind: "single", waypointId },
    );
  };

  const closeWaypointMenu = useCallback(() => setWaypointMenu(null), []);

  const handleDeleteWaypointFromMenu = useCallback(() => {
    const menu = waypointMenu;
    setWaypointMenu(null);
    if (!menu || menu.kind !== "single") return;
    const id = menu.waypointId;
    commitWaypointsRef.current((previous) => previous.filter((wp) => wp.id !== id));
  }, [waypointMenu]);

  const handleDeleteStartFromMenu = useCallback(() => {
    setWaypointMenu(null);
    commitWaypointsRef.current((previous) =>
      previous.length < 1 ? previous : previous.slice(1),
    );
  }, []);

  const handleDeleteEndFromMenu = useCallback(() => {
    setWaypointMenu(null);
    commitWaypointsRef.current((previous) =>
      previous.length < 2 ? previous : previous.slice(0, -1),
    );
  }, []);

  // Entering `/route/{hash}/edit` should open the composer and keep it open.
  useEffect(() => {
    if (urlRouteHash) setComposing(true);
  }, [urlRouteHash]);

  // Focus the composer whenever the panel opens.
  useEffect(() => {
    if (chatOpen) chatInputRef.current?.focus();
  }, [chatOpen]);

  // Cycle shimmer placeholder text when idle.
  const idle = messages.length === 0 && !chatSending;
  const CHAT_QUESTIONS: string[] = useMemo(() => {
    const raw = t("chat.questions", { returnObjects: true });
    return Array.isArray(raw) ? (raw as string[]) : [];
  }, [t]);
  useEffect(() => {
    if (!idle || CHAT_QUESTIONS.length === 0) return;
    const timer = setInterval(() => {
      setShimmerIdx((i) => (i + 1) % CHAT_QUESTIONS.length);
      setShimmerKey((k) => k + 1);
    }, 4200);
    return () => clearInterval(timer);
  }, [idle, CHAT_QUESTIONS.length]);

  // Persist is offered whenever a complete route is on the map. In edit mode,
  // Save stays off until the hiker changes something (and while the route loads).
  const editFingerprint = useMemo(
    () =>
      editDirtyKey(
        waypoints,
        snappedById,
        surfacePreference,
        elevationPreference,
        rangeStart,
        rangeEnd,
      ),
    [
      waypoints,
      snappedById,
      surfacePreference,
      elevationPreference,
      rangeStart,
      rangeEnd,
    ],
  );

  const isDirty =
    isEditing && editBaseline != null && editFingerprint !== editBaseline;

  const canSaveRoute =
    routePath != null &&
    routePath.length >= 2 &&
    routeStats != null &&
    routeGeometry != null &&
    !routeRevealPending &&
    (!isEditing || isDirty);

  // Capture baseline once the edit deep-link has finished loading onto the map.
  useEffect(() => {
    if (!isEditing) {
      setEditBaseline(null);
      return;
    }
    if (routeRevealPending) return;
    if (editBaseline != null) return;
    if (waypoints.length < 2) return;
    setEditBaseline(editFingerprint);
  }, [
    isEditing,
    routeRevealPending,
    editBaseline,
    editFingerprint,
    waypoints.length,
  ]);

  // Tab close / refresh — browser-native “leave site?” when edits are unsaved.
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  const leaveBlocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (skipLeaveBlockRef.current) {
      skipLeaveBlockRef.current = false;
      return false;
    }
    if (!isDirty) return false;
    return currentLocation.pathname !== nextLocation.pathname;
  });

  useEffect(() => {
    if (leaveBlocker.state === "blocked") setLeaveConfirmOpen(true);
  }, [leaveBlocker.state]);

  // Persist the current route so it can be revisited later. Waypoints are
  // stored at their snapped (on-trail) positions. Editing `/route/{hash}/edit`
  // updates that hash; a fresh compose creates a new route. On success, leave
  // the editor for the view page at `/route/{hash}`.
  const handleSaveRoute = useCallback(
    async (values: SaveRouteFormValues) => {
      if (!routePath || routePath.length < 2 || !routeStats || !routeGeometry) {
        throw new Error("route_incomplete");
      }
      setSaving(true);
      setSaveError(null);
      try {
        const total = waypoints.length;
        const named: SavedRouteWaypoint[] = waypoints.map((wp, index) => {
          const snapped = snappedById[wp.id];
          const [lat, lon] = snapped ?? [wp.lat, wp.lng];
          return { lat, lon, label: waypointLabel(index, total) };
        });
        const visibility: RouteVisibility =
          saveDefaults?.preserveShared && values.visibility === "private"
            ? "shared"
            : values.visibility;
        const body = {
          title: values.title,
          description: values.description || null,
          visibility,
          is_favourite: values.is_favourite,
          path: routePath,
          geometry: routeGeometry,
          distance_km: routeStats.distanceKm,
          duration_hours: routeStats.durationHours,
          elevation_gain_m: routeStats.elevationGainM,
          elevation_loss_m: routeStats.elevationLossM,
          elevation_profile: elevationProfile,
          waypoints: named,
          planned_start: rangeStart,
          planned_end: rangeEnd,
        };
        const editingHash = editRouteHashFromPath(location.pathname);
        const saved = editingHash
          ? await updateSavedRoute(editingHash, body)
          : await saveRoute(body);
        loadedHashRef.current = saved.hash;
        setRouteTitle(values.title);
        setSaveDialogOpen(false);
        // Leaving `/edit` for the view page — don't trip the unsaved guard.
        skipLeaveBlockRef.current = true;
        setEditBaseline(null);
        navigate(`/route/${saved.hash}`, { replace: true });
      } catch (err) {
        console.error(err);
        setSaveError(t("errors.saveFailed"));
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [
      routePath,
      routeStats,
      routeGeometry,
      waypoints,
      snappedById,
      elevationProfile,
      rangeStart,
      rangeEnd,
      navigate,
      location.pathname,
      saveDefaults,
    ],
  );

  const commitWaypoints = useCallback((updater: WaypointUpdater) => {
    // Apply the updater against the ref (not inside setState) so history is
    // pushed exactly once per user action. Mutating historyRef inside a
    // setState updater is unsafe: React Strict Mode double-invokes updaters
    // in dev, which recorded phantom waypoint entries — undo then stepped
    // through those ghosts and showed the black pending line.
    const previous = waypointsRef.current;
    const next = updater(previous);
    if (next === previous) return;
    const snapshot = next.map((wp) => ({ ...wp }));

    const tip = historyRef.current[historyIndexRef.current];
    const sameAsTip =
      tip != null &&
      tip.length === snapshot.length &&
      tip.every(
        (wp, i) =>
          wp.id === snapshot[i].id &&
          wp.lat === snapshot[i].lat &&
          wp.lng === snapshot[i].lng,
      );
    if (!sameAsTip) {
      const newIndex = historyIndexRef.current + 1;
      const newHistory = [
        ...historyRef.current.slice(0, historyIndexRef.current + 1),
        snapshot,
      ];
      historyRef.current = newHistory;
      historyIndexRef.current = newIndex;
      setHistory(newHistory);
      setHistoryIndex(newIndex);
    }

    waypointsRef.current = snapshot;
    setWaypoints(snapshot);
    syncRouteForWaypointsRef.current(snapshot, "edit");
  }, []);

  /** Apply an AI-proposed route as a new undo baseline. Cmd+Z must not peel
   * the route back to empty / pre-AI pins — further chat updates call this
   * again; manual pin edits after that remain undoable down to this baseline. */
  const commitAiWaypoints = useCallback((next: MapWaypoint[]) => {
    const snapshot = next.map((wp) => ({ ...wp }));
    historyRef.current = [snapshot];
    historyIndexRef.current = 0;
    setHistory([snapshot]);
    setHistoryIndex(0);
    waypointsRef.current = snapshot;
    setWaypoints(snapshot);
    syncRouteForWaypointsRef.current(snapshot, "edit");
  }, []);

  // Re-apply a saved route to the map: drop its waypoints in as a fresh baseline
  // (which re-plans the line) and mark it saved so Save stays unlocked.
  const handleLoadSavedRoute = useCallback(
    async (hash: string) => {
      setSaveError(null);
      setRouteRevealPending(true);
      // Drop any previous solid/pending route so the cover can't fade against
      // stale geometry while the new plan is still in flight.
      setRouteGeometry(null);
      setRoutePath(null);
      setRouteStats(null);
      setElevationProfile([]);
      setSnappedById({});
      setPlanning(false);
      lastResolvedRef.current = null;
      try {
        const detail = await getSavedRoute(hash);
        if (detail.waypoints.length < 2) {
          setSaveError(t("errors.noWaypoints"));
          setRouteRevealPending(false);
          return;
        }
        const loaded: MapWaypoint[] = detail.waypoints.map((w) => ({
          id: crypto.randomUUID(),
          lat: w.lat,
          lng: w.lon,
        }));
        commitAiWaypoints(loaded);
        setRouteTitle(detail.title);
        setSaveDefaults({
          description: detail.description,
          visibility: detail.visibility === "public" ? "public" : "private",
          is_favourite: detail.is_favourite,
          preserveShared: detail.visibility === "shared",
        });
        loadedHashRef.current = hash;
        setComposing(true);
        if (detail.planned_start) setRangeStart(detail.planned_start);
        if (detail.planned_end) setRangeEnd(detail.planned_end);
        const instance = map.current;
        if (instance) {
          const bounds = new maplibregl.LngLatBounds();
          loaded.forEach((wp) => bounds.extend([wp.lng, wp.lat]));
          instance.fitBounds(bounds, {
            padding: mapFitPadding(true),
            maxZoom: 15,
            duration: 0,
          });
        }
      } catch (err) {
        console.error(err);
        setSaveError(t("errors.loadFailed"));
        setRouteRevealPending(false);
      }
    },
    [commitAiWaypoints],
  );

  // Keep topo cover up through saved-route fetch + replan until the new route
  // is fully resolved (no black pending segments) and the map has painted it.
  useEffect(() => {
    if (!routeRevealPending) return;
    if (planning) return;
    // Plan failed — don't spin forever.
    if (planError) {
      setRouteRevealPending(false);
      return;
    }
    // Wait until /route/plan (or a local resolve) has produced a solid path
    // with snaps for every pin — otherwise we'd fade onto black pending lines.
    if (waypoints.length < 2) return;
    if (!routeGeometry || !routePath || routePath.length < 2) return;
    if (!waypoints.every((wp) => snappedById[wp.id])) return;

    const instance = map.current;
    if (!instance) {
      setRouteRevealPending(false);
      return;
    }
    const bounds = new maplibregl.LngLatBounds();
    for (const [lat, lon] of routePath) bounds.extend([lon, lat]);
    if (!bounds.isEmpty()) {
      instance.fitBounds(bounds, {
        padding: mapFitPadding(true),
        maxZoom: 15,
        duration: 0,
      });
    }
    let cancelled = false;
    const onIdle = () => {
      if (cancelled) return;
      requestAnimationFrame(() => {
        if (!cancelled) setRouteRevealPending(false);
      });
    };
    instance.once("idle", onIdle);
    instance.triggerRepaint();
    return () => {
      cancelled = true;
      instance.off("idle", onIdle);
    };
  }, [
    routeRevealPending,
    planning,
    planError,
    routeGeometry,
    routePath,
    waypoints,
    snappedById,
  ]);

  // Deep-link Edit → `/route/{hash}/edit`: load when the URL hash differs from
  // what we already have on the map. Layout effect arms the panel spinner
  // before paint so waypoints/prefs never flash empty mid-load.
  useLayoutEffect(() => {
    if (!urlRouteHash) return;
    if (loadedHashRef.current === urlRouteHash) return;
    setEditBaseline(null);
    setRouteRevealPending(true);
  }, [urlRouteHash]);

  useEffect(() => {
    if (!urlRouteHash) return;
    if (loadedHashRef.current === urlRouteHash) return;
    void handleLoadSavedRoute(urlRouteHash);
  }, [urlRouteHash, handleLoadSavedRoute]);

  useEffect(() => {
    commitWaypointsRef.current = commitWaypoints;
  }, [commitWaypoints]);

  useEffect(() => {
    // During an active drag the mousemove handler owns waypointsRef. Syncing
    // from React state here races mid-drag updates and can restore pre-drag
    // coordinates on mouseup (marker snaps back, then a stale replan runs).
    if (draggingRef.current?.moved) return;
    waypointsRef.current = waypoints;
  }, [waypoints]);

  // Drop the collapsed flag once the list is short again so re-growing
  // starts expanded.
  useEffect(() => {
    if (waypoints.length < 7) setWaypointsCollapsed(false);
  }, [waypoints.length]);

  useEffect(() => {
    snappedByIdRef.current = snappedById;
  }, [snappedById]);

  useEffect(() => {
    routePathRef.current = routePath;
  }, [routePath]);

  /** Keep snapped positions only for waypoints that still exist. */
  const pruneSnapsTo = useCallback((nextWaypoints: MapWaypoint[]) => {
    const keep = new Set(nextWaypoints.map((wp) => wp.id));
    setSnappedById((previous) => {
      let changed = false;
      const next: SnappedById = {};
      for (const [id, value] of Object.entries(previous)) {
        if (keep.has(id)) next[id] = value;
        else changed = true;
      }
      return changed ? next : previous;
    });
  }, []);

  /** Apply a locally-known route and its snaps so undo never falls back to the
   * black pending segment when the truncated/cached geometry is already available. */
  const applyLocalResolved = useCallback((resolved: ResolvedRoute) => {
    setRouteGeometry(resolved.geometry);
    setRoutePath(resolved.path);
    setRouteStats({
      distanceKm: resolved.distanceKm,
      durationHours: resolved.durationHours,
      elevationGainM: resolved.elevationGainM,
      elevationLossM: resolved.elevationLossM,
      approximate: resolved.approximate,
    });
    setElevationProfile(resolved.elevationProfile);
    setSnappedById({ ...resolved.snappedPointById });
    setPlanError(null);
    setPlanning(false);
    lastResolvedRef.current = resolved;
  }, []);

  /**
   * Instantly align geometry/snaps with `next` when a cached/truncated route
   * exists. `mode`:
   * - `undo` — shortened history step: drop a stale longer solid route if we
   *   can't truncate, so undo can't flash the removed leg as black pending.
   * - `edit` — add/remove/reorder: keep the previous solid route while a new
   *   trailing point is still pending (black preview); only drop geometry when
   *   the list got shorter and we have no local replacement.
   */
  const syncRouteForWaypoints = useCallback(
    (next: MapWaypoint[], mode: "undo" | "edit") => {
      const local = resolveLocalRoute(
        next,
        surfacePreference,
        elevationPreference,
        resolvedCacheRef.current,
        lastResolvedRef.current,
      );
      if (local) {
        const signature = routeSignature(next, surfacePreference, elevationPreference);
        // Prefer a non-approximate cache hit over a freshly truncated prefix
        // (exact backend stats beat distance-scaled ones).
        const existing = resolvedCacheRef.current.get(signature);
        if (existing && !existing.approximate && local.approximate) {
          applyLocalResolved(existing);
          return;
        }
        resolvedCacheRef.current.set(signature, local);
        applyLocalResolved(local);
        return;
      }

      pruneSnapsTo(next);
      // Pending preview is gated on `planning` — clear it on undo/shorten so we
      // never "revert into" the black wait line; the planning effect will turn
      // it back on only if a real network replan is required.
      setPlanning(false);
      const last = lastResolvedRef.current;
      const shortened = last != null && next.length < last.waypointIds.length;
      if (mode === "undo" || shortened) {
        setRouteGeometry(null);
        setRoutePath(null);
        setRouteStats(null);
        setElevationProfile([]);
      }
    },
    [applyLocalResolved, elevationPreference, pruneSnapsTo, surfacePreference],
  );

  useEffect(() => {
    syncRouteForWaypointsRef.current = syncRouteForWaypoints;
  }, [syncRouteForWaypoints]);

  const restoreWaypoints = useCallback(
    (restored: MapWaypoint[]) => {
      setWaypoints(restored);
      waypointsRef.current = restored;
      syncRouteForWaypoints(restored, "undo");
    },
    [syncRouteForWaypoints],
  );

  // Sync TerrainProfile hover / drag-select onto the drawn trail (shared with route preview).
  useEffect(() => {
    syncTerrainHover(map.current, routePath, elevationProfile, terrainHoverKm);
  }, [terrainHoverKm, routePath, elevationProfile]);

  useEffect(() => {
    syncTerrainSelection(map.current, routePath, elevationProfile, terrainSelectionKm);
  }, [terrainSelectionKm, routePath, elevationProfile]);

  // Clear the trail cursor when the terrain panel closes.
  useEffect(() => {
    if (!terrainOpen) {
      setTerrainHoverKm(null);
      setTerrainSelectionKm(null);
    }
  }, [terrainOpen]);

  const undo = useCallback(() => {
    if (historyIndexRef.current === 0) return;
    const nextIndex = historyIndexRef.current - 1;
    const restored = historyRef.current[nextIndex].map((wp) => ({ ...wp }));
    historyIndexRef.current = nextIndex;
    setHistoryIndex(nextIndex);
    // Invalidate in-flight plans and drop the wait visual before restoring —
    // black pending is not a history state.
    planRequestIdRef.current += 1;
    setPlanning(false);
    const pendingSource = map.current?.getSource(PENDING_SEGMENT_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    pendingSource?.setData(EMPTY_ROUTE);
    restoreWaypoints(restored);
  }, [restoreWaypoints]);

  const redo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    const nextIndex = historyIndexRef.current + 1;
    const restored = historyRef.current[nextIndex].map((wp) => ({ ...wp }));
    historyIndexRef.current = nextIndex;
    setHistoryIndex(nextIndex);
    planRequestIdRef.current += 1;
    setPlanning(false);
    const pendingSource = map.current?.getSource(PENDING_SEGMENT_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    pendingSource?.setData(EMPTY_ROUTE);
    restoreWaypoints(restored);
  }, [restoreWaypoints]);

  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    const instance = new maplibregl.Map({
      container: mapContainer.current,
      style: mapStyleUrl(),
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      maxPitch: 70,
      // We'll add a compact "i" ourselves so we can pin it bottom-left
      // (above the overlapping route footer).
      attributionControl: false,
    });
    instance.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-left",
    );
    scaleControlRef.current = addScaleControl(instance, unitPreferenceRef.current);
    instance.getCanvas().style.cursor = composingRef.current
      ? SNAP_ADD_CURSOR
      : "grabbing";

    // MapLibre starts compact mode with the attribution panel open
    // (`maplibregl-compact-show`). Keep forcing it closed until the user
    // clicks the "i" — style/source updates would otherwise re-expand it.
    let attributionExpandedByUser = false;
    const collapseAttribution = () => {
      if (attributionExpandedByUser) return;
      const attrib = instance.getContainer().querySelector(".maplibregl-ctrl-attrib");
      if (!attrib) return;
      attrib.classList.remove("maplibregl-compact-show");
      attrib.removeAttribute("open");
    };
    const onAttribClick = (event: Event) => {
      const target = event.target as Element | null;
      if (target?.closest?.(".maplibregl-ctrl-attrib-button")) {
        attributionExpandedByUser = true;
      }
    };
    instance.getContainer().addEventListener("click", onAttribClick, true);
    collapseAttribution();
    instance.on("load", collapseAttribution);
    instance.on("sourcedata", collapseAttribution);
    instance.on("styledata", collapseAttribution);

    requestAnimationFrame(() => instance.resize());

    const syncZoom = () => {
      setZoomLevel(Math.round(instance.getZoom() * 10) / 10);
    };

    instance.on("load", () => {
      syncZoom();
      instance.addSource(ROUTE_SOURCE_ID, { type: "geojson", data: EMPTY_ROUTE });
      instance.addLayer({
        id: ROUTE_SOURCE_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#2563eb",
          "line-width": 5,
          "line-opacity": 0.9,
        },
      });

      instance.addSource(PENDING_SEGMENT_SOURCE_ID, { type: "geojson", data: EMPTY_ROUTE });
      instance.addLayer({
        id: PENDING_SEGMENT_SOURCE_ID,
        type: "line",
        source: PENDING_SEGMENT_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#000000",
          "line-width": 3,
          "line-opacity": 0.5,
        },
      });

      instance.addSource(WAYPOINTS_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      addWaypointMarkerLayers(instance);

      // Hover preview when the cursor is near the drawn route -- same via icon,
      // slightly transparent so it reads as "about to insert".
      instance.addSource(SNAP_PREVIEW_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      instance.addLayer({
        id: SNAP_PREVIEW_LAYER,
        type: "symbol",
        source: SNAP_PREVIEW_SOURCE_ID,
        layout: {
          "icon-image": WAYPOINT_VIA_ICON_ID,
          "icon-allow-overlap": true,
        },
        paint: { "icon-opacity": 0.7 },
      });

      // Terrain-graph hover / selection (shared with route preview).
      addTerrainOverlayLayers(instance);

      instance.addSource(CAMPSITES_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      if (!instance.hasImage(CAMPSITE_ICON_ID)) {
        instance.addImage(CAMPSITE_ICON_ID, buildCampsiteIcon(), { pixelRatio: 2 });
      }
      // Icon only -- labels + ETAs live in the sidebar campsite list, so the map
      // layer stays independent of whatever glyph fonts the basemap style ships.
      instance.addLayer({
        id: CAMPSITES_LAYER,
        type: "symbol",
        source: CAMPSITES_SOURCE_ID,
        layout: {
          "icon-image": CAMPSITE_ICON_ID,
          "icon-allow-overlap": true,
          "icon-anchor": "bottom",
        },
      });

      // Coloured town→parking approach previews (before the hiking route).
      instance.addSource(APPROACH_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      instance.addLayer({
        id: APPROACH_LINE_DIM_LAYER,
        type: "line",
        source: APPROACH_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color_hex"],
          "line-width": 3,
          "line-opacity": 0.35,
        },
      });
      instance.addLayer({
        id: APPROACH_LINE_LAYER,
        type: "line",
        source: APPROACH_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["get", "color_hex"],
          "line-width": 5,
          "line-opacity": 0.95,
        },
      });
      instance.addSource(APPROACH_POINTS_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      instance.addLayer({
        id: APPROACH_POINTS_LAYER,
        type: "circle",
        source: APPROACH_POINTS_SOURCE_ID,
        paint: {
          "circle-radius": 7,
          "circle-color": ["get", "color_hex"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });

      // Idle = style rendered and tiles for this view loaded. No min cover delay.
      instance.once("idle", () => {
        requestAnimationFrame(() => {
          if (map.current === instance) setMapSettled(true);
        });
      });
      instance.triggerRepaint();
    });

    instance.on("zoom", syncZoom);
    instance.on("moveend", syncZoom);

    const setSnapPreview = (snap: PathSnapCandidate | null) => {
      pathSnapRef.current = snap;
      const source = instance.getSource(SNAP_PREVIEW_SOURCE_ID) as
        | maplibregl.GeoJSONSource
        | undefined;
      if (!source) return;
      source.setData({
        type: "FeatureCollection",
        features: snap
          ? [
              {
                type: "Feature",
                properties: {},
                geometry: { type: "Point", coordinates: [snap.lng, snap.lat] },
              },
            ]
          : [],
      });
    };

    const clearSnapPreview = () => setSnapPreview(null);

    const activateDrag = (drag: NonNullable<typeof draggingRef.current>) => {
      if (drag.moved) return;
      drag.moved = true;
      if (drag.holdTimer != null) {
        clearTimeout(drag.holdTimer);
        drag.holdTimer = null;
      }
      suppressPlanRef.current = true;
      instance.dragPan.disable();
      instance.getCanvas().style.cursor = "grabbing";
      clearSnapPreview();
    };

    const beginWaypointPress = (event: maplibregl.MapLayerMouseEvent) => {
      const feature = event.features?.[0];
      const id = feature?.properties?.id as string | undefined;
      if (!id) return;
      const role = feature?.properties?.role as string | undefined;
      const isStart = role === "start";
      // Don't steal the map's click yet -- a short press on the start marker
      // opens End here / Delete end. Drag only starts after move or hold.
      event.preventDefault();
      clearSnapPreview();
      const oe = event.originalEvent;
      const press = {
        id,
        isStart,
        startX: event.point.x,
        startY: event.point.y,
        moved: false,
        holdTimer: null as ReturnType<typeof setTimeout> | null,
        lastPoint: {
          x: event.point.x,
          y: event.point.y,
          lng: event.lngLat.lng,
          lat: event.lngLat.lat,
        },
        clientX: oe.clientX,
        clientY: oe.clientY,
      };
      draggingRef.current = press;
      press.holdTimer = setTimeout(() => {
        if (draggingRef.current === press && !press.moved) activateDrag(press);
      }, WAYPOINT_DRAG_HOLD_MS);
    };

    /** Place the dragged pin at `lng`/`lat` (cursor or trail-snapped). */
    const applyDragPosition = (
      drag: NonNullable<typeof draggingRef.current>,
      lng: number,
      lat: number,
    ) => {
      const dragged = waypointsRef.current.map((wp) =>
        wp.id === drag.id ? { ...wp, lng, lat } : wp,
      );
      waypointsRef.current = dragged;
      setWaypoints(dragged);
      // Clear the old on-trail snap so the marker follows the cursor / path
      // snap until mouseup commits and /route/plan runs.
      setSnappedById((previous) => {
        if (!(drag.id in previous)) return previous;
        const next = { ...previous };
        delete next[drag.id];
        return next;
      });
    };

    /** Snap to the current trail when nearby, unless Cmd/Ctrl is held. */
    const resolveDragTarget = (
      drag: NonNullable<typeof draggingRef.current>,
      point: { x: number; y: number },
      lngLat: { lng: number; lat: number },
      disableSnap: boolean,
    ): { lng: number; lat: number } => {
      if (disableSnap) {
        return { lng: lngLat.lng, lat: lngLat.lat };
      }
      const path = routePathRef.current;
      const resolved = lastResolvedRef.current;
      const live = waypointsRef.current;
      if (!path || !resolved || live.length < 2) {
        return { lng: lngLat.lng, lat: lngLat.lat };
      }
      const movedIdx = live.findIndex((wp) => wp.id === drag.id);
      let pathIndexMin = 0;
      let pathIndexMax = path.length - 2;
      if (movedIdx > 0) {
        pathIndexMin = resolved.pathIndexById[live[movedIdx - 1].id] ?? 0;
      }
      if (movedIdx >= 0 && movedIdx < live.length - 1) {
        pathIndexMax = resolved.pathIndexById[live[movedIdx + 1].id] ?? path.length - 2;
      }
      const nearest = findNearestOnPath(
        instance,
        path,
        point,
        PATH_SNAP_PX,
        pathIndexMin,
        pathIndexMax,
      );
      if (!nearest) {
        return { lng: lngLat.lng, lat: lngLat.lat };
      }
      return { lng: nearest.lng, lat: nearest.lat };
    };

    for (const layerId of WAYPOINT_HIT_LAYERS) {
      instance.on("mousedown", layerId, beginWaypointPress);
    }

    instance.on("mousemove", (event) => {
      const drag = draggingRef.current;
      if (drag) {
        drag.lastPoint = {
          x: event.point.x,
          y: event.point.y,
          lng: event.lngLat.lng,
          lat: event.lngLat.lat,
        };
        const dx = event.point.x - drag.startX;
        const dy = event.point.y - drag.startY;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < WAYPOINT_DRAG_THRESHOLD_PX) return;
          activateDrag(drag);
        }

        const disableSnap =
          event.originalEvent.metaKey || event.originalEvent.ctrlKey;
        const target = resolveDragTarget(
          drag,
          event.point,
          event.lngLat,
          disableSnap,
        );
        applyDragPosition(drag, target.lng, target.lat);
        return;
      }

      const path = routePathRef.current;
      const resolved = lastResolvedRef.current;

      // Browse / idle map: pan hand. Edit mode: + everywhere except on pins.
      if (!composingRef.current) {
        clearSnapPreview();
        instance.getCanvas().style.cursor = "grabbing";
        return;
      }

      const hits = instance.queryRenderedFeatures(event.point, {
        layers: WAYPOINT_HIT_LAYERS,
      });
      const live = waypointsRef.current;
      const canSnap = Boolean(path && resolved && live.length >= 2);
      const startClose = canSnap
        ? findStartCloseSnap(instance, event.point, live, snappedByIdRef.current)
        : null;

      if (hits.length > 0) {
        // Existing start / via / end — grab to drag (start still shows close preview).
        if (startClose) setSnapPreview(startClose);
        else clearSnapPreview();
        instance.getCanvas().style.cursor = "grab";
        return;
      }

      if (startClose) {
        setSnapPreview(startClose);
      } else if (canSnap && path && resolved) {
        setSnapPreview(
          findPathSnap(
            instance,
            path,
            event.point,
            live,
            snappedByIdRef.current,
            resolved.pathIndexById,
            PATH_SNAP_PX,
          ),
        );
      } else {
        clearSnapPreview();
      }
      instance.getCanvas().style.cursor = SNAP_ADD_CURSOR;
    });

    instance.on("mouseleave", () => {
      if (!draggingRef.current?.moved) {
        clearSnapPreview();
        instance.getCanvas().style.cursor = "";
      }
    });

    const refreshDragSnapFromModifiers = (event: KeyboardEvent) => {
      const drag = draggingRef.current;
      if (!drag?.moved || !drag.lastPoint) return;
      if (event.key !== "Meta" && event.key !== "Control") return;
      // keydown of Cmd/Ctrl disables snap; keyup re-enables unless the other
      // modifier is still held.
      const disableSnap =
        event.type === "keydown" ? true : event.metaKey || event.ctrlKey;
      const target = resolveDragTarget(
        drag,
        { x: drag.lastPoint.x, y: drag.lastPoint.y },
        { lng: drag.lastPoint.lng, lat: drag.lastPoint.lat },
        disableSnap,
      );
      applyDragPosition(drag, target.lng, target.lat);
    };

    const endWaypointPress = () => {
      const drag = draggingRef.current;
      if (!drag) return;
      draggingRef.current = null;
      if (drag.holdTimer != null) clearTimeout(drag.holdTimer);
      instance.dragPan.enable();
      instance.getCanvas().style.cursor = composingRef.current
        ? SNAP_ADD_CURSOR
        : "grabbing";

      if (!drag.moved) {
        // Short click on any pin → Delete menu. Hold/drag still moves the pin.
        suppressPlanRef.current = false;
        ignoreClicksUntilRef.current = performance.now() + IGNORE_CLICK_AFTER_PRESS_MS;
        if (waypointsRef.current.some((wp) => wp.id === drag.id)) {
          openWaypointMenuRef.current(drag.clientX, drag.clientY, drag.id);
        }
        return;
      }

      ignoreClicksUntilRef.current = performance.now() + IGNORE_CLICK_AFTER_PRESS_MS;
      const snapshot = waypointsRef.current.map((wp) => ({ ...wp }));
      suppressPlanRef.current = false;
      // Always replan after a drag — even an on-trail snap can change the
      // corridor (e.g. collapsing an out-and-back loop). Snap only affects
      // where the pin was dropped, not whether we call /route/plan.
      commitWaypointsRef.current(() => snapshot);
    };

    window.addEventListener("mouseup", endWaypointPress);
    window.addEventListener("keydown", refreshDragSnapFromModifiers);
    window.addEventListener("keyup", refreshDragSnapFromModifiers);

    instance.on("click", (event) => {
      if (!composingRef.current) return;
      if (performance.now() < ignoreClicksUntilRef.current) {
        ignoreClicksUntilRef.current = 0;
        return;
      }
      const hits = instance.queryRenderedFeatures(event.point, { layers: WAYPOINT_HIT_LAYERS });
      // Pins open the Delete menu on mouseup; click fallback if mouseup missed.
      if (hits.length > 0) {
        const id = hits[0]?.properties?.id as string | undefined;
        if (id && waypointsRef.current.some((wp) => wp.id === id)) {
          const oe = event.originalEvent;
          openWaypointMenuRef.current(oe.clientX, oe.clientY, id);
        }
        return;
      }

      const snap = pathSnapRef.current;
      if (snap) {
        if (snap.kind === "close-start") {
          // Near the start pin: close the loop by appending a new end there.
          clearSnapPreview();
          const endId = crypto.randomUUID();
          commitWaypointsRef.current((previous) => {
            if (previous.length < 1) return previous;
            const [lng, lat] = displayPosition(previous[0], snappedByIdRef.current);
            return [...previous, { id: endId, lng, lat }];
          });
          return;
        }
        // Id is fixed outside the updater so a Strict Mode double-invoke
        // can't invent two different via points for one click.
        const viaId = crypto.randomUUID();
        const { lng, lat, insertAt } = snap;
        commitWaypointsRef.current((previous) => {
          if (previous.length < 2) return previous;
          const next = [...previous];
          next.splice(insertAt, 0, { id: viaId, lng, lat });
          return next;
        });
        clearSnapPreview();
        return;
      }

      const endId = crypto.randomUUID();
      const { lng, lat } = event.lngLat;
      commitWaypointsRef.current((previous) => [
        ...previous,
        { id: endId, lng, lat },
      ]);
    });

    map.current = instance;

    return () => {
      window.removeEventListener("mouseup", endWaypointPress);
      window.removeEventListener("keydown", refreshDragSnapFromModifiers);
      window.removeEventListener("keyup", refreshDragSnapFromModifiers);
      instance.off("load", collapseAttribution);
      instance.off("sourcedata", collapseAttribution);
      instance.off("styledata", collapseAttribution);
      instance.getContainer().removeEventListener("click", onAttribClick, true);
      // Removing the map destroys its controls — drop the stale scale bar so the
      // units effect can't call setUnit() on it (StrictMode re-runs effects).
      scaleControlRef.current = null;
      instance.remove();
      map.current = null;
      setMapSettled(false);
    };
  }, []);

  // Same action as the toolbar's Save button.
  const openSaveDialog = useCallback(() => {
    if (!canSaveRoute || saving) return;
    setSaveError(null);
    setSaveDialogOpen(true);
  }, [canSaveRoute, saving]);

  // Cmd/Ctrl+S on the map saves the route instead of the browser's "Save page
  // as…". Only while the map is the visible pane (AppShell keeps it mounted
  // under My Routes / Profile); swallowed even when there's nothing to save.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      if (!isEditorPath(window.location.pathname)) return;
      event.preventDefault();
      if (!saveDialogOpen) openSaveDialog();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openSaveDialog, saveDialogOpen]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.key.toLowerCase() !== "z") return;
      // Let the browser handle undo inside the chat composer / other fields.
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  useEffect(() => {
    if (!waypointMenu) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setWaypointMenu(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [waypointMenu]);

  useEffect(() => {
    const source = map.current?.getSource(WAYPOINTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: waypointsToGeoJSON(waypoints, snappedById, waypointLabel),
    });
  }, [waypoints, snappedById]);

  useEffect(() => {
    const source = map.current?.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData(routeGeometry ?? EMPTY_ROUTE);
  }, [routeGeometry]);

  useEffect(() => {
    const source = map.current?.getSource(PENDING_SEGMENT_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    source?.setData(
      pendingPreviewLine(waypoints, snappedById, planning, lastResolvedRef.current) ??
        EMPTY_ROUTE,
    );
  }, [waypoints, snappedById, planning]);

  // Push AI-suggested campsites onto the map and smoothly fly the camera to
  // frame them (the "unzoom / pan / zoom" the response promises the hiker).
  useEffect(() => {
    const instance = map.current;
    const source = instance?.getSource(CAMPSITES_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!instance || !source) return;

    source.setData({
      type: "FeatureCollection",
      features: campsites.map((camp) => ({
        type: "Feature",
        properties: { label: camp.label },
        geometry: { type: "Point", coordinates: [camp.lon, camp.lat] },
      })),
    });

    if (campsites.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    campsites.forEach((camp) => bounds.extend([camp.lon, camp.lat]));
    // Include the route start for context so a single campsite doesn't zoom in
    // to a featureless close-up.
    if (routePath && routePath.length > 0) {
      bounds.extend([routePath[0][1], routePath[0][0]]);
    }
    instance.fitBounds(bounds, {
      padding: mapFitPadding(composingRef.current),
      maxZoom: 15,
      duration: 1300,
    });
  }, [campsites, routePath]);

  // Coloured car approaches (town → parking) before a hike is committed.
  useEffect(() => {
    const instance = map.current;
    const lineSource = instance?.getSource(APPROACH_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    const pointSource = instance?.getSource(APPROACH_POINTS_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!lineSource || !pointSource) return;

    const activeId = hoveredApproachId ?? selectedApproachId;
    lineSource.setData({
      type: "FeatureCollection",
      features: approachOptions.map((opt) => ({
        ...opt.geometry,
        properties: {
          ...(opt.geometry.properties ?? {}),
          id: opt.id,
          color_hex: opt.color_hex,
          label: opt.label,
        },
      })),
    });
    pointSource.setData({
      type: "FeatureCollection",
      features: approachOptions.map((opt) => ({
        type: "Feature" as const,
        properties: {
          id: opt.id,
          color_hex: opt.color_hex,
          label: opt.label,
        },
        geometry: {
          type: "Point" as const,
          coordinates: [opt.lon, opt.lat],
        },
      })),
    });

    if (instance?.getLayer(APPROACH_LINE_LAYER)) {
      if (activeId) {
        instance.setFilter(APPROACH_LINE_LAYER, ["==", ["get", "id"], activeId]);
        instance.setFilter(APPROACH_LINE_DIM_LAYER, ["!=", ["get", "id"], activeId]);
      } else {
        instance.setFilter(APPROACH_LINE_LAYER, null);
        instance.setFilter(APPROACH_LINE_DIM_LAYER, ["literal", false]);
      }
    }

    if (instance && approachOptions.length > 0) {
      const bounds = new maplibregl.LngLatBounds();
      approachOptions.forEach((opt) => {
        bounds.extend([opt.lon, opt.lat]);
        const coords = opt.geometry.geometry?.coordinates;
        if (Array.isArray(coords)) {
          for (const c of coords) {
            if (Array.isArray(c) && c.length >= 2) {
              bounds.extend([Number(c[0]), Number(c[1])]);
            }
          }
        }
      });
      if (!bounds.isEmpty()) {
        instance.fitBounds(bounds, {
          padding: mapFitPadding(composingRef.current),
          maxZoom: 13,
          duration: 1000,
        });
      }
    }
  }, [approachOptions, hoveredApproachId, selectedApproachId]);

  useEffect(() => {
    // Live drag updates the marker only; mouseup clears suppress and replans.
    if (suppressPlanRef.current) return;

    // Invalidate in-flight /route/plan calls from a previous waypoint list
    // (rapid clicks, Cmd+Z, etc.) so a late response can't revive a removed leg
    // or leave the black pending segment stuck on the map.
    const requestId = ++planRequestIdRef.current;

    if (waypoints.length < 2) {
      setRouteGeometry(null);
      setRoutePath(null);
      setRouteStats(null);
      setElevationProfile([]);
      // Do not close the terrain panel here — the user may be editing the
      // route (undo / remove / re-add). Only Clear collapses it.
      setPlanError(null);
      setMessages([]);
      setAssessment(null);
      setRouteTitle(null);
      setCampsites([]);
      setApproachOptions([]);
      setSelectedApproachId(null);
      setHoveredApproachId(null);
      setChatError(null);
      setStreamingIndex(null);
      // Keep lastResolved so redo/undo back to a 2+ point prefix can restore
      // distance/elevation instantly from memory instead of flashing empty/0.
      return;
    }

    const signature = routeSignature(waypoints, surfacePreference, elevationPreference);

    const local = resolveLocalRoute(
      waypoints,
      surfacePreference,
      elevationPreference,
      resolvedCacheRef.current,
      lastResolvedRef.current,
    );
    if (local) {
      const existing = resolvedCacheRef.current.get(signature);
      if (existing && !existing.approximate && local.approximate) {
        applyLocalResolved(existing);
        return;
      }
      resolvedCacheRef.current.set(signature, local);
      applyLocalResolved(local);
      return;
    }

    setPlanning(true);
    setPlanError(null);

    const controller = new AbortController();
    const timer = setTimeout(() => {
      planRoute(
        waypoints.map((wp) => ({ lat: wp.lat, lon: wp.lng })),
        surfacePreference,
        elevationPreference,
        controller.signal,
      )
        .then((result) => {
          if (requestId !== planRequestIdRef.current) return;
          // Stale responses must not apply snaps/geometry for an older waypoint
          // list — that left the black pending segment dangling to a new point.
          const live = waypointsRef.current;
          if (
            live.length !== waypoints.length ||
            !live.every(
              (wp, index) =>
                wp.id === waypoints[index].id &&
                Math.abs(wp.lat - waypoints[index].lat) < 1e-5 &&
                Math.abs(wp.lng - waypoints[index].lng) < 1e-5,
            )
          ) {
            return;
          }
          setRouteGeometry(result.geometry);
          setRoutePath(result.path);
          setRouteStats({
            distanceKm: result.distance_km,
            durationHours: result.duration_hours,
            elevationGainM: result.elevation_gain_m,
            elevationLossM: result.elevation_loss_m,
            approximate: false,
          });
          setElevationProfile(result.elevation_profile ?? []);
          setSnappedById(() => {
            const next: SnappedById = {};
            live.forEach((wp, index) => {
              next[wp.id] = result.waypoints[index];
            });
            return next;
          });

          const pathIndexById: Record<string, number> = {};
          const snappedPointById: Record<string, [number, number]> = {};
          live.forEach((wp, index) => {
            pathIndexById[wp.id] = result.waypoint_path_indices[index];
            snappedPointById[wp.id] = result.waypoints[index];
          });
          const resolved: ResolvedRoute = {
            waypointIds: live.map((wp) => wp.id),
            surfacePreference,
            elevationPreference,
            path: result.path,
            geometry: result.geometry,
            pathIndexById,
            snappedPointById,
            distanceKm: result.distance_km,
            durationHours: result.duration_hours,
            elevationGainM: result.elevation_gain_m,
            elevationLossM: result.elevation_loss_m,
            elevationProfile: result.elevation_profile ?? [],
            approximate: false,
          };
          lastResolvedRef.current = resolved;
          cacheResolvedWithPrefixes(resolved, live, resolvedCacheRef.current);
        })
        .catch((err) => {
          if (requestId !== planRequestIdRef.current) return;
          if (err instanceof DOMException && err.name === "AbortError") return;
          const raw = err instanceof Error ? err.message : String(err);
          console.error("route plan failed:", err);
          setPlanError(
            raw.includes("400") || raw.toLowerCase().includes("valhalla")
              ? t("errors.routingFailed")
              : t("errors.planFailed"),
          );
          setRouteGeometry(null);
          setRoutePath(null);
          setRouteStats(null);
          setElevationProfile([]);
        })
        .finally(() => {
          if (requestId === planRequestIdRef.current) setPlanning(false);
        });
    }, ROUTE_PLAN_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [applyLocalResolved, waypoints, surfacePreference, elevationPreference]);

  /** Human error copy instead of raw backend/fetch text -- the real error goes
   * to the console for debugging. Only genuinely actionable causes get their
   * own message; everything else is a generic "try again". */
  function friendlyChatError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    if (raw.includes("too far out")) {
      return t("errors.dateTooFar");
    }
    if (raw.includes("Too many requests")) {
      return t("errors.rateLimited");
    }
    if (raw.includes("weather lookup failed")) {
      return t("errors.weatherFailed");
    }
    return t("errors.chatError");
  }

  /** Sends `nextMessages` (already ending with the user's message) to the
   * backend. Kept separate from handleSendChat so Retry can re-deliver the
   * same conversation without appending a duplicate user message. */
  async function deliverChat(
    nextMessages: ChatMessage[],
    approachId: string | null = selectedApproachId,
  ) {
    setChatSending(true);
    setChatError(null);

    // The picker gives day-granularity local dates (YYYY-MM-DD). Anchor the
    // start to a sensible morning departure (08:00 local) so the weather window
    // lines up with a real hiking day, and convert to ISO (with the browser's
    // offset) so the backend anchors the forecast correctly.
    const plannedStartIso = rangeStart ? new Date(`${rangeStart}T08:00:00`).toISOString() : null;
    const plannedEndIso = rangeEnd ? new Date(`${rangeEnd}T08:00:00`).toISOString() : null;

    try {
      const result = await sendChatMessage(
        routePath && routePath.length >= 2 ? routePath : null,
        plannedStartIso,
        plannedEndIso,
        nextMessages,
        approachId,
      );
      setMessages([...nextMessages, result.message]);
      setStreamingIndex(nextMessages.length); // reveal the new reply word-by-word
      if (result.route_title) setRouteTitle(result.route_title);
      if (result.assessment) setAssessment(result.assessment);
      // Keep existing markers when a turn returns none (a non-camping
      // follow-up); replace them only when the AI suggests a fresh set.
      if (result.campsites.length > 0) setCampsites(result.campsites);

      const approaches = result.approach_options ?? [];
      if (approaches.length > 0) {
        setApproachOptions(approaches);
        setSelectedApproachId(null);
      }

      const suggested = result.suggested_waypoints ?? [];
      if (suggested.length >= 2) {
        setApproachOptions([]);
        setSelectedApproachId(approachId);
        commitAiWaypoints(
          suggested.map((wp) => ({
            id: crypto.randomUUID(),
            lat: wp.lat,
            lng: wp.lon,
          })),
        );
        const instance = map.current;
        if (instance) {
          const bounds = new maplibregl.LngLatBounds();
          suggested.forEach((wp) => bounds.extend([wp.lon, wp.lat]));
          instance.fitBounds(bounds, {
            padding: mapFitPadding(composingRef.current),
            maxZoom: 13,
            duration: 1200,
          });
        }
      }
    } catch (err) {
      console.error("route chat failed:", err);
      setChatError(friendlyChatError(err));
    } finally {
      setChatSending(false);
    }
  }

  function handleSendChat() {
    const text = chatInput.trim();
    if (!text || chatSending) return;
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    setChatInput("");
    void deliverChat(nextMessages);
  }

  function handleSelectApproach(option: ApproachOption) {
    if (chatSending) return;
    setSelectedApproachId(option.id);
    setHoveredApproachId(option.id);
    const text = t("chat.startFromApproach", {
      label: option.label,
      color: approachColorLabel(option),
    });
    const nextMessages: ChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextMessages);
    void deliverChat(nextMessages, option.id);
  }

  /** The failed conversation still ends with the user's message (it stays in
   * the transcript on error), so retrying is just re-delivering it as-is. */
  function handleRetryChat() {
    if (chatSending || messages.length === 0) return;
    void deliverChat(messages);
  }

  function handleRemoveWaypoint(id: string) {
    commitWaypoints((previous) => previous.filter((wp) => wp.id !== id));
  }

  function handleMoveWaypoint(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= waypoints.length) return;
    commitWaypoints((previous) => {
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  const handleClear = useCallback(() => {
    historyRef.current = [[]];
    historyIndexRef.current = 0;
    setHistory([[]]);
    setHistoryIndex(0);
    setWaypoints([]);
    waypointsRef.current = [];
    setSnappedById({});
    setTerrainOpen(false);
    lastResolvedRef.current = null;
    resolvedCacheRef.current.clear();
    planRequestIdRef.current += 1;
    setPlanning(false);
    setRouteGeometry(null);
    setRoutePath(null);
    setRouteStats(null);
    setElevationProfile([]);
    setRouteTitle(null);
    setSaveDefaults(null);
    setWaypointMenu(null);
    setCampsites([]);
    setAssessment(null);
    setMessages([]);
    setSaveError(null);
    loadedHashRef.current = null;
    setEditBaseline(null);
    if (editRouteHashFromPath(window.location.pathname)) {
      skipLeaveBlockRef.current = true;
      navigate("/", { replace: true });
    }
  }, [navigate]);

  const requestClear = useCallback(() => {
    if (isEditing && isDirty) {
      setLeaveConfirmOpen(true);
      return;
    }
    handleClear();
  }, [isEditing, isDirty, handleClear]);

  const confirmDiscardEdits = useCallback(() => {
    setLeaveConfirmOpen(false);
    if (leaveBlocker.state === "blocked") {
      leaveBlocker.proceed?.();
      return;
    }
    // Trash while editing with unsaved changes — drop the draft and leave.
    skipLeaveBlockRef.current = true;
    handleClear();
  }, [leaveBlocker, handleClear]);

  const cancelDiscardEdits = useCallback(() => {
    setLeaveConfirmOpen(false);
    if (leaveBlocker.state === "blocked") leaveBlocker.reset?.();
  }, [leaveBlocker]);

  /** Flip start↔end (and vias) so the route is hiked the other way. */
  const handleReverseRoute = useCallback(() => {
    if (waypointsRef.current.length < 2) return;
    commitWaypoints((previous) => [...previous].reverse());
  }, [commitWaypoints]);

  // "Create New Route" from My Routes: clear the editor, open composer, stay on `/`.
  // Map tab from `/route/{hash}/edit`: wipe back to a fresh idle map (no compose).
  useEffect(() => {
    const state = location.state as {
      clearRoute?: boolean;
      resetMap?: boolean;
    } | null;
    if (!state?.clearRoute && !state?.resetMap) return;

    if (state.resetMap) {
      handleClear();
      setComposing(false);
      setChatOpen(false);
      setChatInput("");
      setChatError(null);
      setChatSending(false);
      setStreamingIndex(null);
      setRangeStart(null);
      setRangeEnd(null);
      setSurfacePreference("any");
      setElevationPreference("any");
      setApproachOptions([]);
      setSelectedApproachId(null);
      setHoveredApproachId(null);
      setSaveDialogOpen(false);
      setLeaveConfirmOpen(false);
      navigate("/", { replace: true, state: null });
      return;
    }

    handleClear();
    setComposing(true);
    navigate("/", { replace: true, state: null });
  }, [location.state, navigate, handleClear]);

  const handleCreateRoute = useCallback(() => {
    setComposing(true);
  }, []);

  const handlePlaceSearch = useCallback((place: PlaceHit) => {
    map.current?.flyTo({
      center: place.center,
      zoom: Math.max(map.current.getZoom(), 12),
      essential: true,
    });
  }, []);

  const handleZoomBy = useCallback((delta: number) => {
    const instance = map.current;
    if (!instance) return;
    instance.zoomTo(instance.getZoom() + delta, { duration: 200 });
  }, []);

  const handleResetNorth = useCallback(() => {
    map.current?.easeTo({ bearing: 0, duration: 350 });
  }, []);

  const handleToggle3d = useCallback(() => {
    setPitch3d((prev) => {
      const next = !prev;
      map.current?.easeTo({ pitch: next ? 55 : 0, duration: 400 });
      return next;
    });
  }, []);

  const handleLocateMe = useCallback(() => {
    if (!navigator.geolocation) {
      console.error("Geolocation is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        const center: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        map.current?.flyTo({
          center,
          zoom: Math.max(map.current.getZoom(), 13),
          essential: true,
        });
      },
      (err) => {
        setLocating(false);
        console.error(err);
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30_000 },
    );
  }, []);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;
  // Start + end + 5 vias = 7 total. Collapse only once the list gets long.
  const viaCount = Math.max(0, waypoints.length - 2);
  const canCollapseWaypoints = viaCount >= 5;
  const showWaypointList = waypoints.length > 0 && !(canCollapseWaypoints && waypointsCollapsed);

  const SURFACE_PREFERENCES: PrefOption<SurfacePreference>[] = [
    { value: "any", label: t("map.surfacePreferences.any"), icon: <IconSurfaceAny /> },
    { value: "dirt", label: t("map.surfacePreferences.preferDirt"), icon: <IconSurfaceDirt /> },
    { value: "paved", label: t("map.surfacePreferences.preferPaved"), icon: <IconSurfacePaved /> },
  ];
  const ELEVATION_PREFERENCES: PrefOption<ElevationPreference>[] = [
    { value: "any", label: t("map.elevationPreferences.any"), icon: <IconElevationAny /> },
    { value: "maximize", label: t("map.elevationPreferences.more"), icon: <IconElevationMaximize /> },
    { value: "minimize", label: t("map.elevationPreferences.less"), icon: <IconElevationMinimize /> },
  ];

  return (
    <div className={`app${composing ? " is-composing" : ""}`}>
      <div
        ref={mapAreaRef}
        className={`map-area${terrainOpen ? " terrain-open" : ""}`}
      >
        <div className="map-canvas-wrap">
          <div id="map" ref={mapContainer} />
          <MapLoadCover settled={mapSettled && !routeRevealPending} />
        </div>

        <div
          className={`map-float-left${composing ? " is-hidden" : ""}`}
          aria-hidden={composing}
        >
          <div className="map-search-host">
            <MapLocationSearch onSelect={handlePlaceSearch} />
          </div>
          <button
            type="button"
            className="map-toolbar-create"
            onClick={handleCreateRoute}
            tabIndex={composing ? -1 : 0}
          >
            <IconPencil />
            {t("map.createRoute")}
          </button>
        </div>

        <div
          className={`map-edit-float${composing ? " is-open" : ""}`}
          role="toolbar"
          aria-label={t("aria.routeEditing")}
          aria-hidden={!composing}
        >
          <button
            type="button"
            className="map-edit-btn"
            onClick={handleReverseRoute}
            disabled={waypoints.length < 2}
            title={t("map.reverseRoute")}
            aria-label={t("map.reverseRoute")}
            tabIndex={composing ? 0 : -1}
          >
            <IconReverse />
          </button>
          <button
            type="button"
            className="map-edit-btn"
            onClick={undo}
            disabled={!canUndo}
            title={t("aria.undoShortcut")}
            aria-label={t("map.undo")}
            tabIndex={composing ? 0 : -1}
          >
            <IconUndo />
          </button>
          <button
            type="button"
            className="map-edit-btn"
            onClick={redo}
            disabled={!canRedo}
            title={t("aria.redoShortcut")}
            aria-label={t("map.redo")}
            tabIndex={composing ? 0 : -1}
          >
            <IconRedo />
          </button>
          <button
            type="button"
            className="map-edit-btn map-edit-btn-danger"
            onClick={requestClear}
            disabled={waypoints.length === 0}
            title={t("map.clearRoute")}
            aria-label={t("map.clearRoute")}
            tabIndex={composing ? 0 : -1}
          >
            <IconTrash />
          </button>
          <button
            type="button"
            className="map-edit-save"
            onClick={openSaveDialog}
            disabled={!canSaveRoute || saving}
            title={
              isEditing && !isDirty
                ? t("map.saveDisabledHint")
                : t("map.saveHint")
            }
            tabIndex={composing ? 0 : -1}
          >
            {t("common.save")}
          </button>
        </div>

        <div className="map-float-right">
          <Link to="/routes" className="map-toolbar-routes">
            <IconBookmark />
            {t("map.myRoutes")}
            <span aria-hidden="true">›</span>
          </Link>
          <div className="zoom-badge" aria-live="polite">
            z{zoomLevel.toFixed(1)}
          </div>
        </div>

        <div
          className={`map-float-controls${composing ? " is-compose-left" : ""}`}
          aria-label={t("aria.mapControls")}
        >
          <button
            type="button"
            className="map-ctrl-btn"
            onClick={handleLocateMe}
            disabled={locating}
            title={t("map.whereAmI")}
            aria-label={t("map.findMe")}
          >
            <IconLocate />
          </button>
          <div className="map-ctrl-stack">
            <button
              type="button"
              className="map-ctrl-btn"
              onClick={() => handleZoomBy(1)}
              title={t("map.zoomIn")}
              aria-label={t("map.zoomIn")}
            >
              <IconZoomIn />
            </button>
            <button
              type="button"
              className="map-ctrl-btn"
              onClick={() => handleZoomBy(-1)}
              title={t("map.zoomOut")}
              aria-label={t("map.zoomOut")}
            >
              <IconZoomOut />
            </button>
          </div>
          <button
            type="button"
            className="map-ctrl-btn"
            onClick={handleResetNorth}
            title={t("map.resetNorth")}
            aria-label={t("map.resetNorth")}
          >
            <IconCompass />
          </button>
          <button
            type="button"
            className={`map-ctrl-btn${pitch3d ? " is-active" : ""}`}
            onClick={handleToggle3d}
            title={pitch3d ? t("map.view2d") : t("map.view3d")}
            aria-label={pitch3d ? t("map.switch2d") : t("map.switch3d")}
            aria-pressed={pitch3d}
          >
            3D
          </button>
        </div>

        <aside
          className={`map-route-panel${composing ? " is-open" : ""}`}
          aria-hidden={!composing}
          ref={(el) => {
            if (!el) return;
            if (composing) el.removeAttribute("inert");
            else el.setAttribute("inert", "");
          }}
        >
          <header className="map-route-panel-banner">
            <h2>{isEditing ? t("map.modifyRoute") : t("map.buildRoute")}</h2>
            {isEditing ? null : (
              <button
                type="button"
                className="map-route-panel-close"
                onClick={() => setComposing(false)}
                title={t("map.closeRoute")}
                aria-label={t("map.closeRoute")}
              >
                <IconClose />
              </button>
            )}
          </header>
          <div className="map-route-panel-search">
            {composing ? (
              <MapLocationSearch
                onSelect={handlePlaceSearch}
                placeholder={t("map.searchHint")}
              />
            ) : null}
          </div>
          <div className="map-route-panel-scroll">
          {routeRevealPending ? (
            <div
              className="map-route-panel-loading"
              role="status"
              aria-live="polite"
              aria-label={t("map.loadingRoute")}
            >
              <span className="map-route-panel-spinner" aria-hidden="true" />
            </div>
          ) : (
            <>
        <section className="panel-section map-route-panel-head">
          <div className="map-route-panel-title-row">
            {waypoints.length === 0 ? (
              <p className="map-route-empty">
                {t("map.emptyHint")}
              </p>
            ) : (
              <h3>{t("map.waypoints")}</h3>
            )}
          </div>

          {canCollapseWaypoints && (
            <button
              type="button"
              className={`waypoint-collapse ${waypointsCollapsed ? "collapsed" : ""}`}
              aria-expanded={!waypointsCollapsed}
              onClick={() => setWaypointsCollapsed((c) => !c)}
            >
              <svg
                className="waypoint-collapse-chevron"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                aria-hidden="true"
              >
                <path
                  d="M2.5 4.5L6 8l3.5-3.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              {waypointsCollapsed ? t("common.expand") : t("common.collapse")}
            </button>
          )}

          {showWaypointList && (
            <ul className="waypoints">
              {waypoints.map((wp, index) => (
                <li key={wp.id}>
                  <img
                    className="waypoint-dot"
                    src={
                      waypointDotUrls()[
                        index === 0 ? "start" : index === waypoints.length - 1 ? "end" : "via"
                      ]
                    }
                    alt=""
                    aria-hidden="true"
                  />
                  <span className="waypoint-label">{waypointLabel(index, waypoints.length)}</span>
                  <button
                    className="waypoint-icon-btn"
                    onClick={() => handleMoveWaypoint(index, -1)}
                    disabled={index === 0}
                    title={t("map.moveUp")}
                    aria-label={t("map.moveUp")}
                  >
                    <IconMoveUp />
                  </button>
                  <button
                    className="waypoint-icon-btn"
                    onClick={() => handleMoveWaypoint(index, 1)}
                    disabled={index === waypoints.length - 1}
                    title={t("map.moveDown")}
                    aria-label={t("map.moveDown")}
                  >
                    <IconMoveDown />
                  </button>
                  <button
                    className="waypoint-icon-btn waypoint-remove"
                    onClick={() => handleRemoveWaypoint(wp.id)}
                    title={t("common.remove")}
                    aria-label={t("common.remove")}
                  >
                    <IconRemove />
                  </button>
                </li>
              ))}
            </ul>
          )}

          {planError && <p className="error">{planError}</p>}
          {saveError && <p className="error">{saveError}</p>}
        </section>

        <section className="panel-section">
          <h2>{t("map.preferences")}</h2>
          <div className="pref-dropdowns">
            <Dropdown
              options={SURFACE_PREFERENCES}
              value={surfacePreference}
              onChange={setSurfacePreference}
            />
            <Dropdown
              options={ELEVATION_PREFERENCES}
              value={elevationPreference}
              onChange={setElevationPreference}
            />
          </div>
        </section>

        <section className="panel-section chat-section">
          <h2>{t("map.askSonae")}</h2>
          <label className="field-label">{t("map.tripDates")}</label>
          <DateRangePicker
            start={rangeStart}
            end={rangeEnd}
            onChange={(start, end) => {
              setRangeStart(start);
              setRangeEnd(end);
            }}
          />
          <button
            type="button"
            className="ask-sonae-btn"
            onClick={() => setChatOpen(true)}
          >
            <IconChat />
            {t("map.askSonae")}
          </button>
        </section>
            </>
          )}
          </div>
        </aside>

        {/* Single morphing shell: bubble → panel (sibling of footer for z-index). */}
        <div
          className={`chat-shell${chatOpen ? " open" : ""}`}
          role={chatOpen ? "dialog" : undefined}
          aria-label={chatOpen ? t("chat.assistant") : undefined}
          aria-hidden={false}
        >
          <button
            type="button"
            className="chat-shell-hit"
            onClick={() => setChatOpen(true)}
            title={t("map.askSonae")}
            aria-label={t("map.openChatAria")}
            tabIndex={chatOpen ? -1 : 0}
            aria-hidden={chatOpen}
          />

          <span className="chat-shell-icon" aria-hidden="true">
            <IconChat />
          </span>

          <div className="chat-shell-ui" aria-hidden={!chatOpen}>
            <header className="chat-panel-header">
              <LogoMark />
              <span className="chat-panel-title">Sonae</span>
              <button
                type="button"
                className="chat-panel-minimize"
                onClick={() => setChatOpen(false)}
                title={t("map.minimize")}
                aria-label={t("map.minimizeChat")}
                tabIndex={chatOpen ? 0 : -1}
              >
                <IconMinimize />
              </button>
            </header>

            <div className="chat-panel-body" ref={transcriptRef}>
              {messages.length === 0 && !chatSending ? (
                <p className="hint">{t("chat.placeholder.ask")}</p>
              ) : null}

              {messages.map((message, index) => (
                <div key={index} className={`chat-turn chat-turn-${message.role}`}>
                  {index === 1 && routeTitle && (
                    <div className="chat-title-bubble">{routeTitle}</div>
                  )}
                  <div className={`chat-bubble ${message.role}`}>
                    {index === streamingIndex ? (
                      <StreamingText
                        text={message.content}
                        onProgress={scrollTranscriptToBottom}
                        onDone={() => setStreamingIndex(null)}
                      />
                    ) : (
                      message.content
                    )}
                  </div>
                  {index === 1 && assessment && streamingIndex !== 1 && (
                    <div className={`hazard hazard-${assessment.safety_status.toLowerCase()}`}>
                      <span className={`status ${assessment.safety_status}`}>
                        {t(`chat.safetyStatus.${assessment.safety_status}`, { defaultValue: assessment.safety_status })}
                      </span>
                      <p>
                        {t("chat.peakChill", {
                          temp: assessment.thermal_assessment.peak_chill_c,
                          risk: assessment.thermal_assessment.exposure_risk,
                        })}
                      </p>
                      {assessment.hazard_zones.map((zone, zoneIndex) => (
                        <p key={zoneIndex}>
                          <strong>#{zone.checkpoint_index}</strong> {zone.risk_factor} &mdash;{" "}
                          {zone.description}
                        </p>
                      ))}
                      {assessment.hazard_zones.length === 0 && <p>{t("map.noHazards")}</p>}
                    </div>
                  )}
                </div>
              ))}

              {campsites.length > 0 && streamingIndex === null && !chatSending && (
                <div className="campsite-list">
                  <h3>{t("map.suggestedCamps")}</h3>
                  {campsites.map((camp, index) => (
                    <div key={index} className="campsite-item">
                      <span className="campsite-marker" aria-hidden="true" />
                      <span className="campsite-text">
                        <span className="campsite-label">{camp.label}</span>
                        <span className="campsite-reason">{camp.reason}</span>
                      </span>
                      <span className="campsite-eta">{formatCampsiteEta(camp, t, i18n.language)}</span>
                    </div>
                  ))}
                </div>
              )}

              {approachOptions.length > 0 && streamingIndex === null && !chatSending && (
                <div className="approach-list">
                  <h3>{t("map.startFrom")}</h3>
                  {approachOptions.map((opt) => {
                    const active =
                      hoveredApproachId === opt.id || selectedApproachId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`approach-item${active ? " is-active" : ""}`}
                        onMouseEnter={() => setHoveredApproachId(opt.id)}
                        onMouseLeave={() => setHoveredApproachId(null)}
                        onFocus={() => setHoveredApproachId(opt.id)}
                        onBlur={() => setHoveredApproachId(null)}
                        onClick={() => handleSelectApproach(opt)}
                        tabIndex={chatOpen ? 0 : -1}
                      >
                        <span
                          className="approach-swatch"
                          style={{ background: `var(--approach-${opt.color_key}, ${opt.color_hex})` }}
                          aria-hidden="true"
                        />
                        <span className="approach-text">
                          <span className="approach-label">{opt.label}</span>
                          <span className="approach-meta">
                            {approachColorLabel(opt)}
                            {opt.drive_min != null ? ` · ${Math.round(opt.drive_min)} min` : ""}
                            {` · ${Math.round(opt.elevation_m)} m`}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {chatSending && <ThinkingIndicator phrases={[t("chat.thinking.thinking"), t("chat.thinking.reading"), t("chat.thinking.checking"), t("chat.thinking.weighing")]} />}

              {chatError && !chatSending && (
                <div className="chat-error">
                  <p>{chatError}</p>
                  <button type="button" onClick={handleRetryChat} tabIndex={chatOpen ? 0 : -1}>
                    {t("chat.error.retry")}
                  </button>
                </div>
              )}
            </div>

            <div className="chat-panel-composer">
              <label className="sr-only" htmlFor="chat-input">
                {messages.length === 0 ? t("chat.placeholder.compose") : t("chat.placeholder.followUp")}
              </label>
              <div className="chat-composer-input">
                <textarea
                  id="chat-input"
                  ref={chatInputRef}
                  value={chatInput}
                  onChange={(event) => setChatInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      handleSendChat();
                    }
                  }}
                  placeholder={
                    idle ? undefined : messages.length === 0 ? t("chat.placeholder.compose") : t("chat.placeholder.followUp")
                  }
                  disabled={chatSending}
                  tabIndex={chatOpen ? 0 : -1}
                  rows={2}
                />
                {idle && chatInput === "" && (
                  <div className="chat-wipe-overlay" aria-hidden="true">
                    <span className="chat-wipe-text" key={shimmerKey}>
                      {CHAT_QUESTIONS[shimmerIdx] || ""}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="route-footer">
          <div className="route-detail-bar">
            <div className="detail-stat">
              <span className="detail-value">
                {routeStats
                  ? formatDistance(routeStats.distanceKm, unitPreference, routeStats.approximate)
                  : "—"}
              </span>
              <span className="detail-label">{t("map.distance")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {routeStats?.elevationGainM != null
                  ? `${routeStats.approximate ? "~" : ""}${formatElevation(routeStats.elevationGainM, unitPreference)}`
                  : "—"}
              </span>
              <span className="detail-label">{t("map.elevationGain")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {routeStats?.elevationLossM != null
                  ? `${routeStats.approximate ? "~" : ""}${formatElevation(routeStats.elevationLossM, unitPreference)}`
                  : "—"}
              </span>
              <span className="detail-label">{t("map.elevationLoss")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {routeStats
                  ? formatDuration(routeStats.durationHours, routeStats.approximate)
                  : "—"}
              </span>
              <span className="detail-label">{t("map.estMovingTime")}</span>
            </div>
            <div className="route-detail-actions">
              <button
                type="button"
                className={`terrain-toggle ${terrainOpen ? "open" : ""}`}
                onClick={() => setTerrainOpen((open) => !open)}
                aria-expanded={terrainOpen}
                aria-controls="terrain-panel"
              >
                {t("map.showTerrain")}
                <svg
                  className="terrain-chevron"
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                >
                  <path
                    d="M2.5 4.5L6 8l3.5-3.5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </div>
          <div
            className={`terrain-panel ${terrainOpen ? "open" : ""}`}
            id="terrain-panel"
            aria-hidden={!terrainOpen}
          >
            <div className="terrain-panel-clip">
              <div className="terrain-panel-body">
                <TerrainProfile
                  profile={elevationProfile}
                  unit={unitPreference}
                  onHoverDistance={setTerrainHoverKm}
                  onSelectionChange={setTerrainSelectionKm}
                />
              </div>
            </div>
          </div>
        </div>

        {waypointMenu ? (
          <>
            <button
              type="button"
              className="map-start-menu-backdrop"
              aria-label={t("aria.dismiss")}
              onClick={closeWaypointMenu}
            />
            <div
              className={`map-start-menu is-${waypointMenu.placement}`}
              style={{ left: waypointMenu.x, top: waypointMenu.y }}
              role="menu"
              aria-label={t("map.waypoint")}
            >
              {waypointMenu.kind === "pair" ? (
                <>
                  <button
                    type="button"
                    className="map-start-menu-item"
                    role="menuitem"
                    onClick={handleDeleteStartFromMenu}
                  >
                    <img
                      className="map-start-menu-icon"
                      src={waypointDotUrls().start}
                      alt=""
                      aria-hidden="true"
                    />
                    {t("map.deleteStart")}
                  </button>
                  <button
                    type="button"
                    className="map-start-menu-item"
                    role="menuitem"
                    onClick={handleDeleteEndFromMenu}
                  >
                    <img
                      className="map-start-menu-icon"
                      src={waypointDotUrls().end}
                      alt=""
                      aria-hidden="true"
                    />
                    {t("map.deleteEnd")}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="map-start-menu-item"
                  role="menuitem"
                  onClick={handleDeleteWaypointFromMenu}
                >
                  {t("common.delete")}
                </button>
              )}
            </div>
          </>
        ) : null}
      </div>
      <SaveRouteDialog
        open={saveDialogOpen}
        defaultTitle={routeTitle}
        defaultDescription={saveDefaults?.description ?? null}
        defaultVisibility={saveDefaults?.visibility ?? "private"}
        defaultFavourite={saveDefaults?.is_favourite ?? false}
        busy={saving}
        onClose={() => {
          if (!saving) setSaveDialogOpen(false);
        }}
        onSave={handleSaveRoute}
      />
      <ConfirmDialog
        open={leaveConfirmOpen}
        title={t("map.discardTitle")}
        body={t("map.discardBody")}
        confirmLabel={t("map.discardLabel")}
        cancelLabel={t("map.keepEditing")}
        onCancel={cancelDiscardEdits}
        onConfirm={confirmDiscardEdits}
      />
    </div>
  );
}
