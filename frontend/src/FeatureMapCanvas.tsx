/**
 * Feature-row mini map — routing loop on the Almaty bake. Compose → pins →
 * mis-click further up the trail → Undo → place Peak → reverse → clear back
 * to the idle map (no loading cover).
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import heroMapUrl from "./assets/landing/almaty-map.jpg";
import heroMap from "./assets/landing/almaty-map.json";
import { waypointDotUrls } from "./waypointMarkers";

type CursorKind = "arrow" | "pointer" | "cross";
type WpKind = "start" | "via" | "end";
type Pt = { x: number; y: number };
/** Which end pin is live: mistaken up-trail click, or the real Peak. */
type EndKind = "none" | "wrong" | "peak";

type HeroBake = typeof heroMap & {
  leg_ends?: number[];
};

const BAKE = heroMap as HeroBake;
const MAP_W = BAKE.width;
const MAP_H = BAKE.height;

const WAYPOINTS = BAKE.waypoints.map((w) => ({
  x: w.x,
  y: w.y,
  kind: w.kind as WpKind,
  label: w.label,
}));

const ROUTE_PATH = BAKE.path as [number, number][];
const LEG_ENDS = BAKE.leg_ends as number[];
const LEG1 = LEG_ENDS[0] ?? Math.floor((ROUTE_PATH.length - 1) / 2);
const LEG2 = LEG_ENDS[1] ?? ROUTE_PATH.length - 1;

/** Mis-click further up the trail (short of the Peak) — reason to Undo. */
const WRONG_PATH_I = 158;
const WRONG_END = {
  x: ROUTE_PATH[WRONG_PATH_I][0],
  y: ROUTE_PATH[WRONG_PATH_I][1],
  kind: "end" as WpKind,
  label: "Upper ridge",
};

const DRAW_LEG_MS = 1000;
const CLICK_HOLD_MS = 200;
const IDLE_MS = 650;

const T = {
  createPress: 2000,
  panelOpen: 2300,
  pin1: 3400,
  pin2: 4800,
  /** Drop a wrong end further up the trail. */
  pinWrong: 6400,
  /** Undo removes the mistaken pin. */
  undoAt: 8200,
  /** Re-drop the real Peak. */
  pinPeak: 9600,
  /** Reverse the whole route. */
  invertAt: 11400,
} as const;

const HOLD_AT = T.invertAt + 1100;
const BEATS = {
  /** Hold the inverted route, then clear pins back to browse. */
  resetAt: HOLD_AT,
  loopAt: HOLD_AT + 900,
} as const;

type DemoState = {
  composing: boolean;
  waypoints: number;
  endKind: EndKind;
  reversed: boolean;
  createPressed: boolean;
  undoPressed: boolean;
  invertPressed: boolean;
  drawUntil: number;
  cursor: {
    x: number;
    y: number;
    visible: boolean;
    click: boolean;
    kind: CursorKind;
  };
};

const INITIAL: DemoState = {
  composing: false,
  waypoints: 0,
  endKind: "none",
  reversed: false,
  createPressed: false,
  undoPressed: false,
  invertPressed: false,
  drawUntil: 0,
  cursor: { x: 80, y: 60, visible: true, click: false, kind: "arrow" },
};

export default function FeatureMapCanvas({ active = false }: { active?: boolean }) {
  const { t } = useTranslation();
  const [s, setS] = useState<DemoState>(INITIAL);
  const dots = waypointDotUrls();
  const stageRef = useRef<HTMLDivElement>(null);
  const basemapRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const undoRef = useRef<HTMLSpanElement>(null);
  const invertRef = useRef<HTMLSpanElement>(null);
  const loopRef = useRef(0);
  const pathCacheRef = useRef(new Map<number, Pt[]>());

  useEffect(() => {
    if (!active) {
      const park = () => {
        const stage = stageRef.current?.getBoundingClientRect();
        const basemap = basemapRef.current?.getBoundingClientRect();
        const idle =
          stage && basemap
            ? mapToStage(MAP_W * 0.42, MAP_H * 0.38, basemap, stage)
            : { x: 70, y: 55 };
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
        composing: true,
        waypoints: 3,
        endKind: "peak",
        drawUntil: LEG2,
        cursor: { ...INITIAL.cursor, visible: false },
      });
      return;
    }

    let start = performance.now();
    let raf = 0;
    let running = true;
    pathCacheRef.current.clear();
    const { resetAt, loopAt } = BEATS;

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
          ? mapToStage(MAP_W * 0.42, MAP_H * 0.38, basemap, stage)
          : { x: 70, y: 55 };
      const create = stage ? elCenter(createRef.current, stage) : idle;
      const pin1 =
        stage && basemap ? mapToStage(WAYPOINTS[0].x, WAYPOINTS[0].y, basemap, stage) : idle;
      const pin2 =
        stage && basemap ? mapToStage(WAYPOINTS[1].x, WAYPOINTS[1].y, basemap, stage) : idle;
      const pinWrong =
        stage && basemap ? mapToStage(WRONG_END.x, WRONG_END.y, basemap, stage) : idle;
      const pinPeak =
        stage && basemap ? mapToStage(WAYPOINTS[2].x, WAYPOINTS[2].y, basemap, stage) : idle;
      const undo = stage ? elCenter(undoRef.current, stage) : idle;
      const invert = stage ? elCenter(invertRef.current, stage) : idle;
      const loop = loopRef.current;

      const next: DemoState = {
        composing: false,
        waypoints: 0,
        endKind: "none",
        reversed: false,
        createPressed: false,
        undoPressed: false,
        invertPressed: false,
        drawUntil: 0,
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
        const u = clamp((t - IDLE_MS) / Math.max(1, moveEnd - IDLE_MS), 0, 1);
        const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
        next.cursor = move(idle, create, u, kind, 1, true);
      } else if (t < T.panelOpen) {
        next.createPressed = true;
        next.cursor = {
          visible: true,
          x: create.x,
          y: create.y,
          click: t < T.createPress + CLICK_HOLD_MS,
          kind: "pointer",
        };
      } else if (t < T.pin1 - 180) {
        next.composing = true;
        const moveStart = T.panelOpen + 80;
        const u = clamp((t - moveStart) / Math.max(1, T.pin1 - 180 - moveStart), 0, 1);
        const kind: CursorKind = u > 0.72 ? "cross" : "pointer";
        next.cursor = move(create, pin1, u, kind, 2);
      } else if (t < T.pin2 - 180) {
        next.composing = true;
        next.waypoints = 1;
        if (t < T.pin1 + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pin1.x,
            y: pin1.y,
            click: true,
            kind: "cross",
          };
        } else {
          const moveStart = T.pin1 + CLICK_HOLD_MS;
          const u = clamp((t - moveStart) / Math.max(1, T.pin2 - 180 - moveStart), 0, 1);
          next.cursor = move(pin1, pin2, u, "cross", 3);
        }
      } else if (t < T.pinWrong - 180) {
        next.composing = true;
        next.waypoints = 2;
        const drawU = clamp((t - T.pin2) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = lerp(0, LEG1, ease(drawU));
        if (t < T.pin2 + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pin2.x,
            y: pin2.y,
            click: true,
            kind: "cross",
          };
        } else {
          const moveStart = T.pin2 + CLICK_HOLD_MS;
          const u = clamp((t - moveStart) / Math.max(1, T.pinWrong - 180 - moveStart), 0, 1);
          next.cursor = move(pin2, pinWrong, u, "cross", 4);
        }
      } else if (t < T.undoAt - 180) {
        // Mistaken end further up the trail — route stops short of the Peak.
        next.composing = true;
        next.waypoints = 3;
        next.endKind = "wrong";
        const drawU = clamp((t - T.pinWrong) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = lerp(LEG1, WRONG_PATH_I, ease(drawU));
        if (t < T.pinWrong + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pinWrong.x,
            y: pinWrong.y,
            click: true,
            kind: "cross",
          };
        } else {
          const moveStart = T.pinWrong + Math.max(CLICK_HOLD_MS, DRAW_LEG_MS * 0.55);
          const u = clamp((t - moveStart) / Math.max(1, T.undoAt - 180 - moveStart), 0, 1);
          const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
          next.cursor = move(pinWrong, undo, u, kind, 5);
          if (t >= T.pinWrong + DRAW_LEG_MS) next.drawUntil = WRONG_PATH_I;
        }
      } else if (t < T.pinPeak - 180) {
        next.composing = true;
        next.waypoints = 2;
        next.endKind = "none";
        next.drawUntil = LEG1;
        next.undoPressed = t < T.undoAt + 220;
        if (t < T.undoAt + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: undo.x,
            y: undo.y,
            click: true,
            kind: "pointer",
          };
        } else {
          const moveStart = T.undoAt + CLICK_HOLD_MS;
          const u = clamp((t - moveStart) / Math.max(1, T.pinPeak - 180 - moveStart), 0, 1);
          const kind: CursorKind = u > 0.72 ? "cross" : "pointer";
          next.cursor = move(undo, pinPeak, u, kind, 6);
        }
      } else if (t < T.invertAt - 180) {
        next.composing = true;
        next.waypoints = 3;
        next.endKind = "peak";
        const drawU = clamp((t - T.pinPeak) / DRAW_LEG_MS, 0, 1);
        next.drawUntil = lerp(LEG1, LEG2, ease(drawU));
        if (t < T.pinPeak + CLICK_HOLD_MS) {
          next.cursor = {
            visible: true,
            x: pinPeak.x,
            y: pinPeak.y,
            click: true,
            kind: "cross",
          };
        } else {
          const moveStart = T.pinPeak + Math.max(CLICK_HOLD_MS, DRAW_LEG_MS * 0.55);
          const u = clamp((t - moveStart) / Math.max(1, T.invertAt - 180 - moveStart), 0, 1);
          const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
          next.cursor = move(pinPeak, invert, u, kind, 7);
          if (t >= T.pinPeak + DRAW_LEG_MS) next.drawUntil = LEG2;
        }
      } else if (t < resetAt) {
        next.composing = true;
        next.waypoints = 3;
        next.endKind = "peak";
        next.drawUntil = LEG2;
        next.reversed = true;
        next.invertPressed = t < T.invertAt + 220;
        next.cursor = {
          visible: true,
          x: invert.x,
          y: invert.y,
          click: t < T.invertAt + CLICK_HOLD_MS,
          kind: "pointer",
        };
      } else {
        // Soft reset — drop pins + edit chrome, park on the idle map.
        next.cursor = {
          visible: true,
          x: idle.x,
          y: idle.y,
          click: false,
          kind: "arrow",
        };
      }

      if (t >= T.panelOpen && t < resetAt) next.composing = true;

      setS(next);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [active]);

  const forwardPins =
    s.endKind === "wrong"
      ? [WAYPOINTS[0], WAYPOINTS[1], WRONG_END]
      : s.endKind === "peak"
        ? WAYPOINTS.slice(0, 3)
        : WAYPOINTS.slice(0, s.waypoints);

  const ordered = s.reversed ? [...forwardPins].reverse() : forwardPins;
  const liveWaypoints = ordered.map((w, i) => ({
    ...w,
    kind: roleAt(i, ordered.length),
  }));

  const basePath = s.reversed ? [...ROUTE_PATH].reverse() : ROUTE_PATH;
  const drawn = partialPath(basePath, s.drawUntil);
  const routeD = pathD(drawn);
  const routeVisible = drawn.length >= 2;

  return (
    <div
      className={`lp-map is-feature is-routing${s.composing ? " is-composing" : ""}`}
      aria-hidden="true"
    >
      <div className="lp-map-stage" ref={stageRef}>
        <div className="lp-map-basemap" ref={basemapRef}>
          <img
            className="lp-map-basemap-img"
            src={heroMapUrl}
            alt=""
            draggable={false}
            decoding="async"
          />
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
              <g key={`${w.label}-${w.kind}`} transform={`translate(${w.x}, ${w.y})`}>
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
          <span
            ref={invertRef}
            className={`lp-map-edit-btn${s.invertPressed ? " is-pressed" : ""}`}
          >
            <IconReverse />
          </span>
          <span
            ref={undoRef}
            className={`lp-map-edit-btn${s.undoPressed ? " is-pressed" : ""}`}
          >
            <IconUndo />
          </span>
          <span className="lp-map-edit-btn">
            <IconRedo />
          </span>
          <span className="lp-map-edit-btn">
            <IconTrash />
          </span>
          <span className="lp-map-save">{t("common.save")}</span>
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
          className={`lp-map-cursor is-${s.cursor.kind}${s.cursor.visible ? " is-on" : ""}${s.cursor.click ? " is-click" : ""}`}
          style={{ left: s.cursor.x, top: s.cursor.y }}
        >
          {s.cursor.kind === "arrow" && <CursorArrow />}
          {s.cursor.kind === "pointer" && <CursorPointer />}
          {s.cursor.kind === "cross" && <CursorCross />}
        </div>
      </div>
    </div>
  );
}

function roleAt(index: number, count: number): WpKind {
  if (index === 0) return "start";
  if (index === count - 1) return "end";
  return "via";
}

function pathD(pts: [number, number][]): string {
  if (pts.length === 0) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) d += `L${pts[i][0]},${pts[i][1]}`;
  return d;
}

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
function easeInOut(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
