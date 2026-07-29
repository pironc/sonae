/**
 * Landing hero — inert looping mini-replica of the `/` map editor.
 *
 * Basemap + path from `scripts/bake-hero-map.py` (Valhalla Núria → Puigmal →
 * Queralbs on MapTiler outdoor-v2). Trail draws point-to-point as pins land.
 * Demo runs once `active` (hero window fade past 40% opacity). Cursor is
 * parked on the map before that so it doesn't pop in when motion starts.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "./i18n";
import heroMapUrl from "./assets/landing/hero-map.jpg";
import heroMap from "./assets/landing/hero-map.json";
import { waypointDotUrls } from "./waypointMarkers";
import MapLoadCover from "./MapLoadCover";
import TerrainProfile from "./TerrainProfile";
import LogoMark from "./LogoMark";
import type { ElevationSample } from "./types";
import { formatDistance, formatDuration, formatElevation } from "./units";

type Phase = "browse" | "compose" | "dates" | "terrain" | "chat" | "restart";
type CursorKind = "arrow" | "pointer" | "cross" | "ibeam";
/** Product reload cover: topo preview + spinner, then lift. */
type ReloadPhase = "off" | "covering" | "lifting";
type ChatPhase = "closed" | "open" | "typing" | "user" | "thinking" | "reply";

type RouteStats = {
  distance_km: number;
  elevation_gain_m: number;
  elevation_loss_m: number;
  duration_hours: number;
};

type HeroBake = typeof heroMap & {
  leg1_km?: number;
  elevation_profile?: ElevationSample[];
  stats: RouteStats;
  stats_leg1?: RouteStats;
};

const BAKE = heroMap as HeroBake;
const MAP_W = BAKE.width;
const MAP_H = BAKE.height;

type WpKind = "start" | "via" | "end";
const WAYPOINTS = BAKE.waypoints.map((w) => ({
  x: w.x,
  y: w.y,
  kind: w.kind as WpKind,
  label: w.label,
}));

const ROUTE_PATH = BAKE.path as [number, number][];
const LEG_ENDS = BAKE.leg_ends as number[]; // index at end of each leg
const ELEVATION_PROFILE = BAKE.elevation_profile ?? [];
const LEG1_KM =
  BAKE.leg1_km ??
  (ELEVATION_PROFILE.length
    ? ELEVATION_PROFILE[Math.floor(ELEVATION_PROFILE.length / 2)]?.distance_km
    : 0);
const STATS_LEG1 = BAKE.stats_leg1 ?? BAKE.stats;
const STATS_FULL = BAKE.stats;

/** How long each trail leg takes to draw after its click (ms). */
const DRAW_LEG_MS = 1100;
/** Click hold before the cursor leaves for the next target. */
const CLICK_HOLD_MS = 200;
/** Hover on the first trip day before clicking (avoids snap-click). */
const DATE_START_HOVER_MS = 350;
/** Press on the first trip day before moving to the end day. */
const DATE_START_CLICK_MS = 190;

const CHAT_USER = "What will the weather feel like on this hike?";
/** Composer typing speed (ms / character). */
const CHAT_TYPE_MS = 28;
/** Assistant reveal speed (ms / character) — quick AI stream. */
const CHAT_REPLY_MS = 14;
const CHAT_AFTER_TYPE_MS = 320;
const CHAT_THINK_MS = 850;
/** How long the finished reply stays on screen before Save. */
const CHAT_AFTER_REPLY_MS = 3200;

/** Dwell at idle before the first move to Create Route. */
const IDLE_MS = 750;

const T = {
  /** Cursor arrives + clicks Create Route. */
  createPress: 2300,
  panelOpen: 2600,
  /** Click trip start day on the date strip. */
  dateStart: 3400,
  /** Click trip end day (2-day range). */
  dateEnd: 4550,
  pin1: 6000,
  pin2: 7400,
  pin3: 9000,
  terrain: 10500,
  /** Open the chat shell. */
  chatOpen: 11600,
  /** Cursor arrives on the composer input. */
  chatInput: 12750,
  /** Click input and start typing. */
  chatType: 13000,
} as const;

function chatBeatTimes(replyCharCount: number) {
  const typeDur = CHAT_USER.length * CHAT_TYPE_MS;
  const typeEnd = T.chatType + typeDur;
  const sendAt = typeEnd + CHAT_AFTER_TYPE_MS;
  const thinkAt = sendAt + 180;
  const replyAt = thinkAt + CHAT_THINK_MS;
  const replyDur = replyCharCount * CHAT_REPLY_MS;
  const replyDone = replyAt + replyDur;
  /** Hold on the input after send, then ease up into the chat panel. */
  const parkLeaveAt = sendAt + 200;
  const parkAt = parkLeaveAt + 780;
  const saveAt = Math.max(replyDone + CHAT_AFTER_REPLY_MS, parkAt + 900);
  /** Leave the cursor on Save a beat after the click; cover then masks it. */
  const coverAt = saveAt + 650;
  /** Match `.lp-map-reload-in` (80ms) + a beat so teleport is under full opacity. */
  const coverOpaqueAt = coverAt + 100;
  const resetAt = coverAt + 450;
  const revealAt = resetAt + 450;
  const loopAt = revealAt + 350;
  return {
    sendAt,
    thinkAt,
    replyAt,
    replyDone,
    parkLeaveAt,
    parkAt,
    saveAt,
    coverAt,
    coverOpaqueAt,
    resetAt,
    revealAt,
    loopAt,
  };
}

type Pt = { x: number; y: number };

type DemoState = {
  phase: Phase;
  composing: boolean;
  waypoints: number;
  terrainOpen: boolean;
  createPressed: boolean;
  savePressed: boolean;
  rangeStart: string | null;
  rangeEnd: string | null;
  chatPhase: ChatPhase;
  /** Characters typed into the composer (while drafting). */
  composerChars: number;
  /** Characters revealed in the assistant reply. */
  replyChars: number;
  /** Float path index — trail is drawn through this point. */
  drawUntil: number;
  reload: ReloadPhase;
  cursor: {
    x: number;
    y: number;
    visible: boolean;
    click: boolean;
    kind: CursorKind;
  };
};

const INITIAL: DemoState = {
  phase: "browse",
  composing: false,
  waypoints: 0,
  terrainOpen: false,
  createPressed: false,
  savePressed: false,
  rangeStart: null,
  rangeEnd: null,
  chatPhase: "closed",
  composerChars: 0,
  replyChars: 0,
  drawUntil: 0,
  reload: "off",
  // Visible from first paint — parked until the demo starts moving it.
  cursor: { x: 80, y: 60, visible: true, click: false, kind: "arrow" },
};

function toISODate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function prettyDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "numeric", month: "short" }).format(dt);
}

/** Next Sat–Sun pair relative to the viewer's local today (always in the 7-day strip). */
function nextWeekendTrip(today: Date): { startIso: string; endIso: string } {
  const day = today.getDay(); // 0 = Sun … 6 = Sat
  if (day === 6) {
    return { startIso: toISODate(today), endIso: toISODate(addDays(today, 1)) };
  }
  if (day === 0) {
    // Sunday — next weekend
    return {
      startIso: toISODate(addDays(today, 6)),
      endIso: toISODate(addDays(today, 7)),
    };
  }
  const toSat = 6 - day;
  return {
    startIso: toISODate(addDays(today, toSat)),
    endIso: toISODate(addDays(today, toSat + 1)),
  };
}

function demoWeatherReply(startIso: string, endIso: string): string {
  const startLabel = prettyDate(startIso);
  const endLabel = prettyDate(endIso);
  return (
    `Cold on the crest — about −2°C on ${startLabel}, wind chill near −8°C. ` +
    `Base + mid + hard shell. Light rain possible on ${endLabel} toward Queralbs — waterproof in the lid.`
  );
}

function dayState(
  iso: string,
  start: string | null,
  end: string | null,
): "start" | "end" | "in" | "none" {
  if (start && iso === start) return "start";
  if (end && iso === end) return "end";
  if (start && end && iso > start && iso < end) return "in";
  return "none";
}

function pathD(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) d += `L${pts[i][0]},${pts[i][1]}`;
  return d;
}

/** Slice the baked path through a float index (smooth tip while drawing). */
function partialPath(pts: [number, number][], endF: number): [number, number][] {
  if (pts.length === 0 || endF <= 0) return [];
  const max = pts.length - 1;
  const end = Math.min(max, Math.max(0, endF));
  const i = Math.floor(end);
  const f = end - i;
  const out: [number, number][] = pts.slice(0, i + 1).map((p) => [p[0], p[1]]);
  if (f > 1e-4 && i < max) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

/** App roles: index 0 = start, last = end, middle = via. */
function roleAt(index: number, count: number): WpKind {
  if (index === 0) return "start";
  if (index === count - 1) return "end";
  return "via";
}

/** Truncate the baked profile to `maxKm` (interpolates the tip). */
function sliceProfile(profile: ElevationSample[], maxKm: number): ElevationSample[] {
  if (profile.length < 2 || maxKm <= 0) return [];
  const last = profile[profile.length - 1];
  if (maxKm >= last.distance_km - 1e-6) return profile;

  const out: ElevationSample[] = [];
  for (let i = 0; i < profile.length; i++) {
    const s = profile[i];
    if (s.distance_km <= maxKm + 1e-9) {
      out.push(s);
      continue;
    }
    if (i === 0) return [];
    const prev = profile[i - 1];
    const t = (maxKm - prev.distance_km) / (s.distance_km - prev.distance_km || 1);
    out.push({
      distance_km: maxKm,
      elevation_m: prev.elevation_m + t * (s.elevation_m - prev.elevation_m),
    });
    break;
  }
  return out.length >= 2 ? out : [];
}

/** Project bake Mercator px → stage-local px (object-fit cover + xMidYMin / top). */
function mapToStage(wx: number, wy: number, basemap: DOMRect, stage: DOMRect): Pt {
  const scale = Math.max(basemap.width / MAP_W, basemap.height / MAP_H);
  return {
    x: basemap.left - stage.left + (wx - MAP_W / 2) * scale + basemap.width / 2,
    y: basemap.top - stage.top + wy * scale,
  };
}

function elCenter(el: Element | null, stage: DOMRect): Pt {
  if (!el) return { x: 0, y: 0 };
  const r = el.getBoundingClientRect();
  return {
    x: r.left - stage.left + r.width / 2,
    y: r.top - stage.top + r.height / 2,
  };
}

/** Closed chat FAB center in stage space — stable while the shell morphs open. */
const LP_FOOTER_H = 44;
const LP_TERRAIN_H = 118;
const LP_CHAT_FAB = 36;
const LP_CHAT_EDGE = 10;

function chatFabCenter(stageW: number, stageH: number, terrainOpen: boolean): Pt {
  const lift = LP_FOOTER_H + (terrainOpen ? LP_TERRAIN_H : 0) + LP_CHAT_EDGE;
  return {
    x: stageW - LP_CHAT_EDGE - LP_CHAT_FAB / 2,
    y: stageH - lift - LP_CHAT_FAB / 2,
  };
}

/** Center of the open chat composer input (leftish — where the caret types). */
function chatComposerCenter(
  stageW: number,
  stageH: number,
  terrainOpen: boolean,
): Pt {
  const bottomLift = LP_FOOTER_H + (terrainOpen ? LP_TERRAIN_H : 0) + LP_CHAT_EDGE;
  const shellW = Math.min(240, Math.max(160, stageW - 52));
  // Shell grows from bottom-right; caret sits in the left of the input row.
  return {
    x: stageW - LP_CHAT_EDGE - shellW + 40,
    y: stageH - bottomLift - 22,
  };
}

/** Hover park: bottom-right of the open chat shell, still above the input. */
function chatHoverPark(
  stageW: number,
  stageH: number,
  terrainOpen: boolean,
): Pt {
  const bottomLift = LP_FOOTER_H + (terrainOpen ? LP_TERRAIN_H : 0) + LP_CHAT_EDGE;
  return {
    x: stageW - LP_CHAT_EDGE - 28,
    y: stageH - bottomLift - 56,
  };
}

export default function HeroMapCanvas({ active = false }: { active?: boolean }) {
  const { t, i18n } = useTranslation();
  const [s, setS] = useState<DemoState>(INITIAL);
  const dots = waypointDotUrls();
  const stageRef = useRef<HTMLDivElement>(null);
  const basemapRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const dateStartRef = useRef<HTMLButtonElement>(null);
  const dateEndRef = useRef<HTMLButtonElement>(null);
  const terrainRef = useRef<HTMLDivElement>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const saveRef = useRef<HTMLSpanElement>(null);
  const loopRef = useRef(0);
  const pathCacheRef = useRef(new Map<number, Pt[]>());

  const trip = useMemo(() => {
    const today = startOfToday();
    // 8 days so a Sun→next-Sun weekend still fits the strip.
    const strip = Array.from({ length: 8 }, (_, i) => addDays(today, i));
    const { startIso, endIso } = nextWeekendTrip(today);
    const startIdx = Math.max(
      0,
      strip.findIndex((d) => toISODate(d) === startIso),
    );
    const endIdx = Math.max(
      startIdx + 1,
      strip.findIndex((d) => toISODate(d) === endIso),
    );
    return { strip, startIso, endIso, startIdx, endIdx };
  }, []);

  const weatherReply = useMemo(
    () => demoWeatherReply(trip.startIso, trip.endIso),
    [trip.startIso, trip.endIso],
  );
  const displayReply = useMemo(
    () => t("heroDemo.weatherReply", { start: prettyDate(trip.startIso), end: prettyDate(trip.endIso) }),
    [t, trip.startIso, trip.endIso],
  );
  const beats = useMemo(
    () => chatBeatTimes(weatherReply.length),
    [weatherReply.length],
  );
  const chatBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chatBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [s.chatPhase, s.composerChars, s.replyChars]);

  useEffect(() => {
    if (!active) {
      // Keep the cursor parked on the map while the hero fades in / waits,
      // so it never pops in from nowhere when the demo starts.
      const park = () => {
        const stage = stageRef.current?.getBoundingClientRect();
        const basemap = basemapRef.current?.getBoundingClientRect();
        const idle =
          stage && basemap
            ? mapToStage(MAP_W * 0.22, MAP_H * 0.28, basemap, stage)
            : { x: 80, y: 60 };
        setS({
          ...INITIAL,
          cursor: {
            x: idle.x,
            y: idle.y,
            visible: true,
            click: false,
            kind: "arrow",
          },
        });
      };
      park();
      const stageEl = stageRef.current;
      if (!stageEl || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(park);
      ro.observe(stageEl);
      return () => ro.disconnect();
    }

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setS({
        ...INITIAL,
        phase: "compose",
        composing: true,
        waypoints: 3,
        drawUntil: ROUTE_PATH.length - 1,
        rangeStart: trip.startIso,
        rangeEnd: trip.endIso,
        terrainOpen: true,
        chatPhase: "reply",
        composerChars: CHAT_USER.length,
        replyChars: weatherReply.length,
        cursor: { ...INITIAL.cursor, visible: false },
      });
      return;
    }

    let start = performance.now();
    let raf = 0;
    let running = true;
    pathCacheRef.current.clear();
    const {
      sendAt,
      thinkAt,
      replyAt,
      replyDone,
      parkLeaveAt,
      parkAt,
      saveAt,
      coverAt,
      coverOpaqueAt,
      resetAt,
      revealAt,
      loopAt,
    } = beats;

    const tick = (now: number) => {
      if (!running) return;
      let t = now - start;
      if (t >= loopAt) {
        start = now;
        t = 0;
        loopRef.current += 1;
        pathCacheRef.current.clear();
      }

      const stageEl = stageRef.current;
      const basemapEl = basemapRef.current;
      const stage = stageEl?.getBoundingClientRect();
      const basemap = basemapEl?.getBoundingClientRect();

      const idle: Pt =
        stage && basemap
          ? mapToStage(MAP_W * 0.22, MAP_H * 0.28, basemap, stage)
          : { x: 80, y: 60 };
      const create = stage ? elCenter(createRef.current, stage) : idle;
      const dayA = stage ? elCenter(dateStartRef.current, stage) : idle;
      const dayB = stage ? elCenter(dateEndRef.current, stage) : idle;
      const pin1 =
        stage && basemap ? mapToStage(WAYPOINTS[0].x, WAYPOINTS[0].y, basemap, stage) : idle;
      const pin2 =
        stage && basemap ? mapToStage(WAYPOINTS[1].x, WAYPOINTS[1].y, basemap, stage) : idle;
      const pin3 =
        stage && basemap ? mapToStage(WAYPOINTS[2].x, WAYPOINTS[2].y, basemap, stage) : idle;
      const terrain = stage ? elCenter(terrainRef.current, stage) : idle;
      const chatFab =
        stage != null
          ? chatFabCenter(stage.width, stage.height, true)
          : idle;
      const chatInput =
        stage != null
          ? chatComposerCenter(stage.width, stage.height, true)
          : idle;
      const chatPark =
        stage != null
          ? chatHoverPark(stage.width, stage.height, true)
          : idle;
      const save = stage ? elCenter(saveRef.current, stage) : idle;

      const leg1 = LEG_ENDS[0] ?? Math.floor((ROUTE_PATH.length - 1) / 2);
      const leg2 = LEG_ENDS[1] ?? ROUTE_PATH.length - 1;
      const loop = loopRef.current;

      const next: DemoState = {
        phase: "browse",
        composing: false,
        waypoints: 0,
        terrainOpen: false,
        createPressed: false,
        savePressed: false,
        rangeStart: null,
        rangeEnd: null,
        chatPhase: "closed",
        composerChars: 0,
        replyChars: 0,
        drawUntil: 0,
        reload: "off",
        cursor: { x: idle.x, y: idle.y, visible: false, click: false, kind: "arrow" },
      };

      const move = (
        from: Pt,
        to: Pt,
        u: number,
        kind: CursorKind,
        tag: number,
        visible = true,
        click = false,
      ) => {
        const seed = pathSeed(tag, from, to, loop);
        let path = pathCacheRef.current.get(seed);
        if (!path) {
          path = windMousePath(from, to, seed);
          pathCacheRef.current.set(seed, path);
        }
        const p = samplePath(path, easeInOut(clamp(u, 0, 1)));
        return { visible, x: p.x, y: p.y, click, kind };
      };

      if (t < IDLE_MS) {
        next.cursor = {
          visible: true,
          x: idle.x,
          y: idle.y,
          click: false,
          kind: "arrow",
        };
      } else if (t < T.createPress - 200) {
        const moveEnd = T.createPress - 200;
        const u = clamp((t - IDLE_MS) / (moveEnd - IDLE_MS), 0, 1);
        const kind: CursorKind = u > 0.72 ? "pointer" : "arrow";
        next.cursor = move(idle, create, u, kind, 1, true);
      } else if (t < T.panelOpen) {
        next.createPressed = true;
        next.cursor = {
          visible: true,
          x: create.x,
          y: create.y,
          click: true,
          kind: "pointer",
        };
      } else if (t < T.dateStart) {
        // Panel open — pick trip start day on the strip.
        next.composing = true;
        next.phase = "dates";
        if (t < T.panelOpen + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: create.x,
            y: create.y,
            click: false,
            kind: "pointer",
          };
        } else {
          const u = clamp(
            (t - (T.panelOpen + CLICK_HOLD_MS)) /
              (T.dateStart - T.panelOpen - CLICK_HOLD_MS),
            0,
            1,
          );
          const kind: CursorKind = u > 0.75 ? "pointer" : "arrow";
          next.cursor = move(create, dayA, u, kind, 2);
        }
      } else if (t < T.dateEnd) {
        next.composing = true;
        next.phase = "dates";
        const leaveAt = T.dateStart + DATE_START_HOVER_MS + DATE_START_CLICK_MS;
        if (t < leaveAt) {
          // Land → hover → click, so the first day doesn't feel snap-tapped.
          const clicking = t >= T.dateStart + DATE_START_HOVER_MS;
          if (clicking) next.rangeStart = trip.startIso;
          next.cursor = {
            visible: true,
            x: dayA.x,
            y: dayA.y,
            click: clicking,
            kind: "pointer",
          };
        } else {
          next.rangeStart = trip.startIso;
          const u = clamp(
            (t - leaveAt) / (T.dateEnd - leaveAt),
            0,
            1,
          );
          next.cursor = move(dayA, dayB, u, "pointer", 3);
        }
      } else if (t < T.pin1) {
        // Dates set — head to the first map pin.
        next.composing = true;
        next.phase = "compose";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        if (t < T.dateEnd + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: dayB.x,
            y: dayB.y,
            click: true,
            kind: "pointer",
          };
        } else {
          const u = clamp(
            (t - (T.dateEnd + CLICK_HOLD_MS)) / (T.pin1 - T.dateEnd - CLICK_HOLD_MS),
            0,
            1,
          );
          const kind: CursorKind = u > 0.85 ? "cross" : u < 0.15 ? "pointer" : "arrow";
          next.cursor = move(dayB, pin1, u, kind, 4);
        }
      } else if (t < T.pin2) {
        next.composing = true;
        next.phase = "compose";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 1;
        next.drawUntil = 0;
        if (t < T.pin1 + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pin1.x,
            y: pin1.y,
            click: true,
            kind: "cross",
          };
        } else {
          const u = clamp(
            (t - (T.pin1 + CLICK_HOLD_MS)) / (T.pin2 - T.pin1 - CLICK_HOLD_MS),
            0,
            1,
          );
          next.cursor = move(pin1, pin2, u, "cross", 5);
        }
      } else if (t < T.pin3) {
        next.composing = true;
        next.phase = "compose";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 2;
        const drawU = clamp((t - T.pin2) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = lerp(0, leg1, ease(drawU));
        if (t < T.pin2 + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pin2.x,
            y: pin2.y,
            click: true,
            kind: "cross",
          };
        } else {
          const u = clamp(
            (t - (T.pin2 + CLICK_HOLD_MS)) / (T.pin3 - T.pin2 - CLICK_HOLD_MS),
            0,
            1,
          );
          next.cursor = move(pin2, pin3, u, "cross", 6);
        }
      } else if (t < T.terrain) {
        next.composing = true;
        next.phase = "compose";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 3;
        next.drawUntil = Math.max(
          leg1,
          lerp(leg1, leg2, ease(clamp((t - T.pin3) / DRAW_LEG_MS, 0, 1))),
        );
        if (t < T.pin3 + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pin3.x,
            y: pin3.y,
            click: true,
            kind: "cross",
          };
        } else {
          const u = clamp(
            (t - (T.pin3 + CLICK_HOLD_MS)) / (T.terrain - T.pin3 - CLICK_HOLD_MS),
            0,
            1,
          );
          const kind: CursorKind = u > 0.78 ? "pointer" : u < 0.12 ? "cross" : "arrow";
          next.cursor = move(pin3, terrain, u, kind, 7);
        }
      } else if (t < T.chatOpen) {
        next.composing = true;
        next.phase = "terrain";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 3;
        next.drawUntil = leg2;
        next.terrainOpen = true;
        if (t < T.terrain + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: terrain.x,
            y: terrain.y,
            click: true,
            kind: "pointer",
          };
        } else {
          const u = clamp(
            (t - (T.terrain + CLICK_HOLD_MS)) /
              (T.chatOpen - T.terrain - CLICK_HOLD_MS),
            0,
            1,
          );
          const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
          next.cursor = move(terrain, chatFab, u, kind, 8);
        }
      } else if (t < saveAt) {
        // Open chat → move to input → I-beam type → park above input → Save.
        next.composing = true;
        next.phase = "chat";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 3;
        next.drawUntil = leg2;
        next.terrainOpen = true;

        if (t >= replyAt) {
          next.chatPhase = "reply";
          next.composerChars = 0;
          next.replyChars = Math.min(
            displayReply.length,
            Math.floor((t - replyAt) / CHAT_REPLY_MS) + 1,
          );
        } else if (t >= thinkAt) {
          next.chatPhase = "thinking";
          next.composerChars = 0;
        } else if (t >= sendAt) {
          next.chatPhase = "user";
          next.composerChars = 0;
        } else if (t >= T.chatType) {
          next.chatPhase = "typing";
          next.composerChars = Math.min(
            CHAT_USER.length,
            Math.floor((t - T.chatType) / CHAT_TYPE_MS) + 1,
          );
        } else {
          next.chatPhase = "open";
          next.composerChars = 0;
        }

        if (t < T.chatOpen + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: chatFab.x,
            y: chatFab.y,
            click: true,
            kind: "pointer",
          };
        } else if (t < T.chatInput) {
          // Smooth move from FAB into the composer (no teleport).
          const u = clamp(
            (t - (T.chatOpen + CLICK_HOLD_MS)) /
              (T.chatInput - T.chatOpen - CLICK_HOLD_MS),
            0,
            1,
          );
          // Keep pointer/arrow until nearly there — hotspot swap to I-beam only on land.
          const kind: CursorKind = u > 0.92 ? "ibeam" : u > 0.4 ? "arrow" : "pointer";
          next.cursor = move(chatFab, chatInput, u, kind, 10);
        } else if (t < T.chatType) {
          // Land + click the input with the I-beam, same hotspot (no offset jump).
          next.cursor = {
            visible: true,
            x: chatInput.x,
            y: chatInput.y,
            click: t < T.chatInput + CLICK_HOLD_MS,
            kind: "ibeam",
          };
        } else if (t < parkLeaveAt) {
          // Stay on the input through typing, send, and a short post-send beat.
          next.cursor = {
            visible: true,
            x: chatInput.x,
            y: chatInput.y,
            click: false,
            kind: "ibeam",
          };
        } else if (t < parkAt) {
          // Sent → wait done → ease up into the chat panel (above the input).
          const u = clamp(
            (t - parkLeaveAt) / Math.max(1, parkAt - parkLeaveAt),
            0,
            1,
          );
          const kind: CursorKind = u < 0.18 ? "ibeam" : "arrow";
          next.cursor = move(chatInput, chatPark, u, kind, 11);
        } else if (t < replyDone + 500) {
          // Hover in the panel while the reply streams.
          next.cursor = {
            visible: true,
            x: chatPark.x,
            y: chatPark.y,
            click: false,
            kind: "arrow",
          };
        } else {
          const moveStart = replyDone + 500;
          const u = clamp((t - moveStart) / Math.max(1, saveAt - moveStart), 0, 1);
          const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
          next.cursor = move(chatPark, save, u, kind, 9);
        }
      } else if (t < coverAt) {
        // Stay on Save through the click — don't vanish mid-press; the cover hides it.
        next.composing = true;
        next.phase = "chat";
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.waypoints = 3;
        next.drawUntil = leg2;
        next.terrainOpen = true;
        next.chatPhase = "reply";
        next.replyChars = displayReply.length;
        next.savePressed = true;
        next.cursor = {
          visible: true,
          x: save.x,
          y: save.y,
          click: t < saveAt + 240,
          kind: "pointer",
        };
      }

      if (t >= T.panelOpen && t < coverAt) next.composing = true;
      if (t >= T.dateStart + DATE_START_HOVER_MS && t < coverAt) {
        next.rangeStart = trip.startIso;
      }
      if (t >= T.dateEnd && t < coverAt) next.rangeEnd = trip.endIso;
      if (t >= T.pin1 && t < coverAt) next.waypoints = Math.max(next.waypoints, 1);
      if (t >= T.pin2 && t < coverAt) {
        next.waypoints = Math.max(next.waypoints, 2);
        const drawU = clamp((t - T.pin2) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = Math.max(next.drawUntil, lerp(0, leg1, ease(drawU)));
      }
      if (t >= T.pin3 && t < coverAt) {
        next.waypoints = 3;
        const drawU = clamp((t - T.pin3) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = Math.max(next.drawUntil, lerp(leg1, leg2, ease(drawU)));
      }
      if (t >= T.pin3 + DRAW_LEG_MS && t < coverAt) next.drawUntil = leg2;
      if (t >= T.terrain && t < coverAt) next.terrainOpen = true;
      if (t >= T.chatOpen && t < coverAt) {
        if (next.chatPhase === "closed") next.chatPhase = "open";
      }

      if (t >= coverAt && t < resetAt) {
        next.phase = "restart";
        next.composing = true;
        next.waypoints = 3;
        next.drawUntil = leg2;
        next.terrainOpen = true;
        next.rangeStart = trip.startIso;
        next.rangeEnd = trip.endIso;
        next.chatPhase = "reply";
        next.replyChars = displayReply.length;
        next.savePressed = true;
        next.reload = "covering";
        // Stay on Save while the cover fades in; teleport only once opaque.
        if (t < coverOpaqueAt) {
          next.cursor = {
            visible: true,
            x: save.x,
            y: save.y,
            click: false,
            kind: "pointer",
          };
        } else {
          next.cursor = {
            visible: true,
            x: idle.x,
            y: idle.y,
            click: false,
            kind: "arrow",
          };
        }
      } else if (t >= resetAt && t < revealAt) {
        next.phase = "browse";
        next.composing = false;
        next.waypoints = 0;
        next.drawUntil = 0;
        next.terrainOpen = false;
        next.chatPhase = "closed";
        next.reload = "covering";
        // Already at idle under the cover — visible when it lifts.
        next.cursor = {
          visible: true,
          x: idle.x,
          y: idle.y,
          click: false,
          kind: "arrow",
        };
      } else if (t >= revealAt) {
        next.phase = "browse";
        next.composing = false;
        next.waypoints = 0;
        next.drawUntil = 0;
        next.terrainOpen = false;
        next.chatPhase = "closed";
        next.reload = "lifting";
        next.cursor = {
          visible: true,
          x: idle.x,
          y: idle.y,
          click: false,
          kind: "arrow",
        };
      }

      setS(next);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [active, beats, trip.endIso, trip.startIso, weatherReply.length]);

  const liveWaypoints = WAYPOINTS.slice(0, s.waypoints).map((w, i) => ({
    ...w,
    kind: roleAt(i, s.waypoints),
  }));
  // Stats fill in once a route exists (2+ pins), then update for the full trip.
  const stats =
    s.waypoints >= 3 ? STATS_FULL : s.waypoints >= 2 ? STATS_LEG1 : null;
  const showStats = stats != null && s.phase !== "restart";
  const drawn = partialPath(ROUTE_PATH, s.drawUntil);
  const routeD = pathD(drawn);
  const routeVisible = drawn.length >= 2;
  // Terrain opens as a step with the planned profile (leg 1 → full), not drawn fraction.
  const fullKm =
    ELEVATION_PROFILE.length > 0
      ? ELEVATION_PROFILE[ELEVATION_PROFILE.length - 1].distance_km
      : 0;
  const terrainProfile =
    s.waypoints >= 3
      ? ELEVATION_PROFILE
      : s.waypoints >= 2
        ? sliceProfile(ELEVATION_PROFILE, Math.min(LEG1_KM || fullKm, fullKm))
        : [];
  const searchHint =
    s.waypoints === 0
      ? t("map.searchHintCreate")
      : t("map.searchHintPlace");

  return (
    <div
      className={`lp-map${s.composing ? " is-composing" : ""}${s.terrainOpen ? " is-terrain" : ""}`}
      aria-hidden="true"
    >
      <aside className={`lp-map-panel${s.composing ? " is-open" : ""}`}>
        <div className="lp-map-panel-banner">
          <span>{t("map.buildRoute")}</span>
          <span className="lp-map-panel-close">
            <IconClose />
          </span>
        </div>
        <div className="lp-map-panel-search">
          <div className="lp-map-search-field">
            <IconSearch />
            <span>{searchHint}</span>
          </div>
        </div>
        <div className="lp-map-panel-scroll">
          <p className="lp-map-section-label">{t("map.waypoints")}</p>
          <ul className="lp-map-waypoints">
            {liveWaypoints.map((w) => (
              <li key={w.label} className="is-in">
                <img className="lp-map-dot" src={dots[w.kind]} alt="" />
                <span>{w.label}</span>
              </li>
            ))}
            {s.waypoints === 0 && (
              <li className="lp-map-empty">{t("map.noWaypoints")}</li>
            )}
          </ul>
          <p className="lp-map-section-label">{t("map.preferences")}</p>
          <div className="lp-map-prefs">
            <span>{t("map.surfacePreferences.any")}</span>
            <span>{t("map.elevationPreferences.any")}</span>
          </div>
          <p className="lp-map-section-label">{t("map.askSonae")}</p>
          <label className="lp-map-field-label">{t("map.tripDates")}</label>
          <div className="lp-map-dates date-picker">
            <div className="date-strip">
              {trip.strip.map((d, i) => {
                const iso = toISODate(d);
                const isStart = i === trip.startIdx;
                const isEnd = i === trip.endIdx;
                return (
                  <button
                    key={iso}
                    type="button"
                    ref={
                      isStart ? dateStartRef : isEnd ? dateEndRef : undefined
                    }
                    className={`date-cell ${dayState(iso, s.rangeStart, s.rangeEnd)}`}
                    tabIndex={-1}
                  >
                    <span className="date-dow">{new Intl.DateTimeFormat(i18n.language, { weekday: "narrow" }).format(d)}</span>
                    <span className="date-num">{d.getDate()}</span>
                  </button>
                );
              })}
            </div>
            <div className="date-summary">
              {s.rangeStart
                ? s.rangeEnd && s.rangeEnd !== s.rangeStart
                  ? `${prettyDate(s.rangeStart)} – ${prettyDate(s.rangeEnd)}`
                  : prettyDate(s.rangeStart)
                : "Select your trip days"}
            </div>
          </div>
          <div className="lp-map-ask">{t("map.askSonae")}</div>
        </div>
      </aside>

      <div className="lp-map-stage" ref={stageRef}>
        <div className="lp-map-basemap" ref={basemapRef}>
          <img
            className="lp-map-basemap-img"
            src={heroMapUrl}
            alt=""
            draggable={false}
            decoding="async"
          />
          {/* Same box as the image so path/pins stay locked to the basemap. */}
          <svg
            className="lp-map-svg"
            viewBox={`0 0 ${MAP_W} ${MAP_H}`}
            preserveAspectRatio="xMidYMin slice"
          >
            {routeVisible && (
              <path
                d={routeD}
                fill="none"
                stroke="#fff"
                strokeWidth="8"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.92}
              />
            )}
            {routeVisible && (
              <path
                className="lp-map-route"
                d={routeD}
                fill="none"
                stroke="#2563eb"
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {liveWaypoints.map((w) => (
              <g key={w.label} transform={`translate(${w.x}, ${w.y})`}>
                <g className="lp-map-pin-pop">
                  <image
                    href={dots[w.kind]}
                    x={-10.8}
                    y={-10.8}
                    width={21.6}
                    height={21.6}
                  />
                </g>
              </g>
            ))}
          </svg>
        </div>

        <div className={`lp-map-float-left${s.composing ? " is-hidden" : ""}`}>
          <div className="lp-map-float-search">
            <IconSearch />
            <span>{t("map.searchPlaceholder")}</span>
          </div>
          <div
            ref={createRef}
            className={`lp-map-create${s.createPressed ? " is-pressed" : ""}`}
          >
            <IconPencil />
            {t("map.createRoute")}
          </div>
        </div>

        <div className={`lp-map-edit${s.composing ? " is-open" : ""}`}>
          <span className="lp-map-edit-btn">
            <IconReverse />
          </span>
          <span className="lp-map-edit-btn">
            <IconUndo />
          </span>
          <span className="lp-map-edit-btn">
            <IconRedo />
          </span>
          <span className="lp-map-edit-btn">
            <IconTrash />
          </span>
          <span
            ref={saveRef}
            className={`lp-map-save${s.savePressed ? " is-pressed" : ""}`}
          >
            {t("common.save")}
          </span>
        </div>

        <div className="lp-map-float-right">
          <div className="lp-map-routes">
            <IconBookmark />
            {t("map.myRoutes")}
            <span aria-hidden="true">›</span>
          </div>
          <div className="lp-map-zoom">z12.0</div>
        </div>

        <div className="lp-map-controls">
          <span className="lp-map-ctrl">
            <IconLocate />
          </span>
          <div className="lp-map-ctrl-stack">
            <span className="lp-map-ctrl">
              <IconZoomIn />
            </span>
            <span className="lp-map-ctrl">
              <IconZoomOut />
            </span>
          </div>
          <span className="lp-map-ctrl">
            <IconCompass />
          </span>
          <span className="lp-map-ctrl lp-map-ctrl-3d">3D</span>
        </div>

        <div
          ref={chatRef}
          className={`lp-map-chat-shell${s.chatPhase !== "closed" ? " is-open" : ""}`}
        >
          <span className="lp-map-chat-fab" aria-hidden="true">
            <IconChat />
          </span>
          <div className="lp-map-chat-panel">
            <header className="lp-map-chat-header">
              <LogoMark />
              <span>{t("chat.assistant")}</span>
            </header>
            <div className="lp-map-chat-body" ref={chatBodyRef}>
              {s.chatPhase === "open" || s.chatPhase === "typing" ? (
                <p className="lp-map-chat-hint">
                  {t("chat.placeholder.ask")}
                </p>
              ) : null}
              {s.chatPhase === "user" ||
              s.chatPhase === "thinking" ||
              s.chatPhase === "reply" ? (
                <div className="chat-turn chat-turn-user">
                  <div className="chat-bubble user">{t("heroDemo.chatUser")}</div>
                </div>
              ) : null}
              {s.chatPhase === "thinking" ? (
                <div className="chat-turn chat-turn-assistant">
                  <div className="chat-bubble assistant thinking">
                    <span className="thinking-text">{t("chat.thinking.checking")}...</span>
                  </div>
                </div>
              ) : null}
              {s.chatPhase === "reply" && s.replyChars > 0 ? (
                <div className="chat-turn chat-turn-assistant">
                  <div className="chat-bubble assistant">
                    {displayReply.slice(0, s.replyChars)}
                    {s.replyChars < displayReply.length ? (
                      <span className="lp-map-chat-caret" aria-hidden="true" />
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
            <div
              className={`lp-map-chat-composer${s.chatPhase === "typing" ? " is-typing" : ""}`}
            >
              <div className="lp-map-chat-input">
                {s.chatPhase === "typing" || s.chatPhase === "open" ? (
                  <>
                    {t("heroDemo.chatUser").slice(0, s.composerChars) || (
                      <span className="lp-map-chat-placeholder">
                        {t("chat.placeholder.compose")}
                      </span>
                    )}
                    {s.chatPhase === "typing" ? (
                      <span className="lp-map-chat-caret is-input" aria-hidden="true" />
                    ) : null}
                  </>
                ) : (
                  <span className="lp-map-chat-placeholder">{t("chat.placeholder.compose")}</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="lp-map-footer">
          <div className="lp-map-stats">
            <div className="lp-map-stat">
              <b>
                {showStats
                  ? formatDistance(stats!.distance_km, "metric")
                  : "—"}
              </b>
              <span>{t("map.distance")}</span>
            </div>
            <div className="lp-map-stat">
              <b>
                {showStats
                  ? formatElevation(stats!.elevation_gain_m, "metric")
                  : "—"}
              </b>
              <span>{t("map.elevationGain")}</span>
            </div>
            <div className="lp-map-stat">
              <b>
                {showStats
                  ? formatElevation(stats!.elevation_loss_m, "metric")
                  : "—"}
              </b>
              <span>{t("map.elevationLoss")}</span>
            </div>
            <div className="lp-map-stat">
              <b>
                {showStats
                  ? formatDuration(stats!.duration_hours)
                  : "—"}
              </b>
              <span>{t("map.estMovingTime")}</span>
            </div>
          </div>
          <div
            ref={terrainRef}
            className={`lp-map-terrain-btn${s.terrainOpen ? " is-open" : ""}`}
          >
            {t("map.showTerrain")}
            <svg className="lp-map-chevron" width="12" height="12" viewBox="0 0 12 12">
              <path
                d="M2.5 4.5L6 8l3.5-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </div>

        <div className={`lp-map-terrain${s.terrainOpen ? " is-open" : ""}`}>
          {terrainProfile.length >= 2 ? (
            <div className="lp-map-terrain-body">
              <TerrainProfile profile={terrainProfile} unit="metric" />
            </div>
          ) : null}
        </div>

        <div
          className={`lp-map-cursor is-${s.cursor.kind}${s.cursor.visible ? " is-on" : ""}${s.cursor.click ? " is-click" : ""}`}
          style={{ left: s.cursor.x, top: s.cursor.y }}
        >
          {s.cursor.kind === "arrow" && <CursorArrow />}
          {s.cursor.kind === "pointer" && <CursorPointer />}
          {s.cursor.kind === "cross" && <CursorCross />}
          {s.cursor.kind === "ibeam" && <CursorIBeam />}
        </div>
      </div>

      {s.reload !== "off" ? (
        <div className="lp-map-reload">
          <MapLoadCover settled={s.reload === "lifting"} />
        </div>
      ) : null}
    </div>
  );
}

/* ---- Demo cursors (OS-like arrow / pointer + app snap cross) ------------- */

function CursorArrow() {
  return (
    <svg width="16" height="20" viewBox="0 0 16 20" aria-hidden="true">
      <path
        d="M1 1l4.2 15.2 2.6-5.1 5.6-1.2L1 1z"
        fill="#fff"
        stroke="#181d26"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CursorPointer() {
  return (
    <svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true">
      <path
        d="M6.2 1.4c.7-.3 1.4.2 1.4 1v7.2h.4V5.2c0-.9.7-1.4 1.4-1.2.6.2 1 .8 1 1.4v4.6h.3V7.4c0-.9.7-1.4 1.4-1.2.6.2 1 .8 1 1.4v3.4h.3V9.2c0-.8.7-1.3 1.3-1.1.6.2.9.7.9 1.3v6.2c0 2.4-1.4 4.2-3.8 4.2H9.6c-1.6 0-2.6-.6-3.4-1.6L3.2 13.2c-.5-.7-.3-1.6.5-1.9.6-.3 1.3 0 1.6.5l1 1.6V2.4c0-.6.4-1.1.9-1z"
        fill="#fff"
        stroke="#181d26"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Same white + black-outline cross as App.tsx SNAP_ADD_CURSOR. */
function CursorCross() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 5v14M5 12h14"
        fill="none"
        stroke="#181d26"
        strokeWidth="3.25"
        strokeLinecap="round"
      />
      <path
        d="M12 5v14M5 12h14"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Text I-beam (serif I) for clicking into the chat composer. */
function CursorIBeam() {
  return (
    <svg width="12" height="20" viewBox="0 0 12 20" aria-hidden="true">
      <path
        d="M2 1.5h8M6 1.5v17M2 18.5h8"
        fill="none"
        stroke="#181d26"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M2 1.5h8M6 1.5v17M2 18.5h8"
        fill="none"
        stroke="#ffffff"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/* ---- Mini icons (match App.tsx map chrome) -------------------------------- */

function IconSearch() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="6" cy="6" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M9.2 9.2L12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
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
      <path d="M4 8h8M8 4v8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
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

function IconChat() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 3.5c-4.97 0-9 3.36-9 7.5 0 1.83.79 3.51 2.1 4.81-.15 1.2-.66 2.36-1.55 3.29a.4.4 0 0 0 .3.68c1.87-.03 3.42-.66 4.55-1.42 1.1.4 2.32.64 3.6.64 4.97 0 9-3.36 9-7.5s-4.03-8-9-8z"
        fill="currentColor"
      />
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

function IconUndo() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M4.5 6.5H9a2.5 2.5 0 1 1 0 5H7.5M4.5 6.5L6.2 4.8M4.5 6.5l1.7 1.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconRedo() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M9.5 6.5H5a2.5 2.5 0 1 0 0 5h1.5M9.5 6.5L7.8 4.8M9.5 6.5L7.8 8.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconReverse() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M4 4.5h6M10 4.5L8.2 2.8M10 4.5L8.2 6.2M10 9.5H4M4 9.5l1.8 1.7M4 9.5l1.8-1.7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M3.5 4h7M5.5 4V3h3v1M4.5 4l.4 7h4.2l.4-7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Seeded PRNG (Mulberry32) — stable WindMouse paths within a segment. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pathSeed(tag: number, a: Pt, b: Pt, loop: number) {
  return (
    (Math.imul(tag + 1, 0x9e3779b9) ^
      Math.imul(Math.round(a.x), 73856093) ^
      Math.imul(Math.round(a.y), 19349663) ^
      Math.imul(Math.round(b.x), 83492791) ^
      Math.imul(Math.round(b.y), 50331439) ^
      Math.imul(loop + 1, 0x85ebca6b)) >>>
    0
  );
}

/**
 * WindMouse — gravity toward the target + mild wind for a gentle curve.
 * Steps are clamped so the path never overshoots (no arrive-past / bounce-back).
 */
function windMousePath(start: Pt, dest: Pt, seed: number): Pt[] {
  const dist0 = Math.hypot(dest.x - start.x, dest.y - start.y);
  if (dist0 < 1.5) return [start, dest];

  const G = 11;
  const W0 = 1.0;
  const D0 = 36;
  let M = Math.min(18, Math.max(9, dist0 / 26));
  const rand = mulberry32(seed);
  const sqrt3 = Math.sqrt(3);
  const sqrt5 = Math.sqrt(5);

  let x = start.x;
  let y = start.y;
  let vx = 0;
  let vy = 0;
  let wx = 0;
  let wy = 0;
  const out: Pt[] = [{ x, y }];

  for (let guard = 0; guard < 2500; guard++) {
    const dx = dest.x - x;
    const dy = dest.y - y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) break;

    const Wmag = Math.min(W0, dist);
    if (dist >= D0) {
      wx = wx / sqrt3 + (2 * rand() - 1) * (Wmag / sqrt5);
      wy = wy / sqrt3 + (2 * rand() - 1) * (Wmag / sqrt5);
    } else {
      // Approach: kill wind and bleed speed — settle onto the target.
      wx = 0;
      wy = 0;
      M = Math.max(2.5, Math.min(M, dist * 0.45));
      vx *= 0.72;
      vy *= 0.72;
    }

    vx += wx + (G * dx) / dist;
    vy += wy + (G * dy) / dist;
    const vMag = Math.hypot(vx, vy);
    if (vMag > M) {
      const clip = M / 2 + rand() * (M / 2);
      vx = (vx / vMag) * clip;
      vy = (vy / vMag) * clip;
    }

    // Never step past the destination (avoids the visual "boing").
    const step = Math.hypot(vx, vy);
    if (step >= dist - 0.5 || vx * dx + vy * dy <= 0) {
      out.push({ x: dest.x, y: dest.y });
      break;
    }

    x += vx;
    y += vy;
    const last = out[out.length - 1];
    if (Math.hypot(x - last.x, y - last.y) >= 0.35) {
      out.push({ x, y });
    }
  }

  const tip = out[out.length - 1];
  if (!tip || Math.hypot(tip.x - dest.x, tip.y - dest.y) > 0.5) {
    out.push({ x: dest.x, y: dest.y });
  }
  return out;
}

/** Arc-length sample along a WindMouse polyline (u in 0…1). */
function samplePath(pts: Pt[], u: number): Pt {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1 || u <= 0) return pts[0];
  if (u >= 1) return pts[pts.length - 1];

  const dists: number[] = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    dists.push(total);
  }
  if (total < 1e-4) return pts[pts.length - 1];

  const target = u * total;
  let i = 1;
  while (i < dists.length && dists[i] < target) i++;
  const i0 = Math.max(0, i - 1);
  const i1 = Math.min(pts.length - 1, i);
  const seg = dists[i1] - dists[i0] || 1;
  const f = (target - dists[i0]) / seg;
  return {
    x: lerp(pts[i0].x, pts[i1].x, f),
    y: lerp(pts[i0].y, pts[i1].y, f),
  };
}

function clamp(n: number, a: number, b: number) {
  return Math.min(b, Math.max(a, n));
}
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}
function ease(t: number) {
  return t * t * (3 - 2 * t);
}
/** Slow at the ends, quicker in the middle — more natural cursor travel. */
function easeInOut(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
