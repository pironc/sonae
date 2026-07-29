/**
 * Feature-row chat-planning demo — Ask Sonae for a one-day Medeu → Big Almaty
 * Peak hike; waypoints and the trail appear on the map. Soft-resets by clearing
 * pins and closing chat (no loading cover).
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import heroMapUrl from "./assets/landing/almaty-map.jpg";
import heroMap from "./assets/landing/almaty-map.json";
import { waypointDotUrls } from "./waypointMarkers";
import LogoMark from "./LogoMark";

type CursorKind = "arrow" | "pointer" | "ibeam";
type ChatPhase = "closed" | "open" | "typing" | "user" | "thinking" | "reply";
type WpKind = "start" | "via" | "end";
type Pt = { x: number; y: number };

type HeroBake = typeof heroMap & { leg_ends?: number[] };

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
const LEG_ENDS = (BAKE.leg_ends as number[]) ?? [];
const LEG1 = LEG_ENDS[0] ?? Math.floor((ROUTE_PATH.length - 1) / 2);
const LEG2 = LEG_ENDS[1] ?? ROUTE_PATH.length - 1;

const CHAT_USER = "Plan a one-day hike from Medeu up Big Almaty Peak";
const CHAT_REPLY =
  "Here's a solid day push from Medeu via Kim-Asar to Big Almaty Peak — about 19 km with roughly 2,000 m of climb. I've dropped the waypoints on your map.";
const ROUTE_TITLE = "Medeu → Big Almaty Peak";

const CHAT_TYPE_MS = 26;
const CHAT_REPLY_MS = 12;
const CLICK_HOLD_MS = 200;
const IDLE_MS = 700;

const T = {
  /** Cursor arrives on the FAB. */
  fabPress: 1800,
  chatOpen: 2100,
  chatInput: 2800,
  chatType: 3100,
} as const;

function beatTimes() {
  const typeDur = CHAT_USER.length * CHAT_TYPE_MS;
  const typeEnd = T.chatType + typeDur;
  const sendAt = typeEnd + 280;
  const thinkAt = sendAt + 160;
  const replyAt = thinkAt + 900;
  const replyDur = CHAT_REPLY.length * CHAT_REPLY_MS;
  const replyDone = replyAt + replyDur;
  /** Pins + trail appear while / just after the reply lands. */
  const routeAt = replyAt + Math.min(900, replyDur * 0.45);
  const routeDone = routeAt + 2200;
  /** Hold the finished route, then clear pins + close chat. */
  const resetAt = Math.max(replyDone, routeDone) + 1600;
  const loopAt = resetAt + 900;
  return {
    sendAt,
    thinkAt,
    replyAt,
    replyDone,
    routeAt,
    routeDone,
    resetAt,
    loopAt,
  };
}

const BEATS = beatTimes();

type DemoState = {
  composing: boolean;
  waypoints: number;
  chatPhase: ChatPhase;
  composerChars: number;
  replyChars: number;
  showTitle: boolean;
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
  chatPhase: "closed",
  composerChars: 0,
  replyChars: 0,
  showTitle: false,
  drawUntil: 0,
  cursor: { x: 80, y: 60, visible: true, click: false, kind: "arrow" },
};

/** Chat FAB / open-shell geometry for the feature map (no footer). */
const CHAT_EDGE = 10;
const CHAT_FAB = 36;

function chatFabCenter(stageW: number, stageH: number): Pt {
  return {
    x: stageW - CHAT_EDGE - CHAT_FAB / 2,
    y: stageH - CHAT_EDGE - CHAT_FAB / 2,
  };
}

function chatComposerCenter(stageW: number, stageH: number): Pt {
  // Match `.lp-map.is-feature.is-chat .lp-map-chat-shell.is-open` (~188×200).
  const shellW = Math.min(188, stageW * 0.44);
  return {
    x: stageW - CHAT_EDGE - shellW + 36,
    y: stageH - CHAT_EDGE - 20,
  };
}

export default function FeatureChatMapCanvas({
  active = false,
}: {
  active?: boolean;
}) {
  const { t } = useTranslation();
  const [s, setS] = useState<DemoState>(INITIAL);
  const dots = waypointDotUrls();
  const stageRef = useRef<HTMLDivElement>(null);
  const basemapRef = useRef<HTMLDivElement>(null);
  const chatBodyRef = useRef<HTMLDivElement>(null);
  const loopRef = useRef(0);
  const pathCacheRef = useRef(new Map<number, Pt[]>());

  useEffect(() => {
    const el = chatBodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [s.chatPhase, s.composerChars, s.replyChars, s.showTitle]);

  useEffect(() => {
    if (!active) {
      const park = () => {
        const stage = stageRef.current?.getBoundingClientRect();
        const basemap = basemapRef.current?.getBoundingClientRect();
        const idle =
          stage && basemap
            ? mapToStage(MAP_W * 0.3, MAP_H * 0.35, basemap, stage)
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
        chatPhase: "reply",
        composerChars: CHAT_USER.length,
        replyChars: CHAT_REPLY.length,
        showTitle: true,
        drawUntil: LEG2,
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
      routeAt,
      resetAt,
      loopAt,
    } = BEATS;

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
          ? mapToStage(MAP_W * 0.3, MAP_H * 0.35, basemap, stage)
          : { x: 70, y: 55 };
      const fab =
        stage != null ? chatFabCenter(stage.width, stage.height) : idle;
      const input =
        stage != null ? chatComposerCenter(stage.width, stage.height) : idle;
      const loop = loopRef.current;

      const next: DemoState = {
        composing: false,
        waypoints: 0,
        chatPhase: "closed",
        composerChars: 0,
        replyChars: 0,
        showTitle: false,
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
      } else if (t < T.fabPress - 160) {
        const moveEnd = T.fabPress - 160;
        const u = clamp((t - IDLE_MS) / Math.max(1, moveEnd - IDLE_MS), 0, 1);
        const kind: CursorKind = u > 0.78 ? "pointer" : "arrow";
        next.cursor = move(idle, fab, u, kind, 1);
      } else if (t < T.chatOpen) {
        next.cursor = {
          visible: true,
          x: fab.x,
          y: fab.y,
          click: t < T.fabPress + CLICK_HOLD_MS,
          kind: "pointer",
        };
      } else if (t < T.chatInput) {
        next.chatPhase = "open";
        const moveStart = T.chatOpen + 60;
        const u = clamp((t - moveStart) / Math.max(1, T.chatInput - moveStart), 0, 1);
        const kind: CursorKind = u > 0.7 ? "ibeam" : "pointer";
        next.cursor = move(fab, input, u, kind, 2);
      } else if (t < T.chatType) {
        next.chatPhase = "open";
        next.cursor = {
          visible: true,
          x: input.x,
          y: input.y,
          click: t < T.chatInput + CLICK_HOLD_MS,
          kind: "ibeam",
        };
      } else if (t < sendAt) {
        next.chatPhase = "typing";
        next.composerChars = Math.min(
          CHAT_USER.length,
          Math.floor((t - T.chatType) / CHAT_TYPE_MS),
        );
        next.cursor = {
          visible: true,
          x: input.x,
          y: input.y,
          click: false,
          kind: "ibeam",
        };
      } else if (t < thinkAt) {
        next.chatPhase = "user";
        next.composerChars = CHAT_USER.length;
        next.cursor = {
          visible: true,
          x: input.x,
          y: input.y,
          click: t < sendAt + CLICK_HOLD_MS,
          kind: "pointer",
        };
      } else if (t < replyAt) {
        next.chatPhase = "thinking";
        next.composerChars = CHAT_USER.length;
        const hoverX = input.x + 12;
        const hoverY = input.y - 40;
        const thinkMoveMs = 380;
        if (t < thinkAt + thinkMoveMs) {
          const u = clamp((t - thinkAt) / thinkMoveMs, 0, 1);
          next.cursor = move({ x: input.x, y: input.y }, { x: hoverX, y: hoverY }, u, "arrow", 12);
        } else {
          next.cursor = {
            visible: true,
            x: hoverX,
            y: hoverY,
            click: false,
            kind: "arrow",
          };
        }
      } else if (t < resetAt) {
        next.chatPhase = "reply";
        next.composerChars = CHAT_USER.length;
        next.replyChars = Math.min(
          CHAT_REPLY.length,
          Math.floor((t - replyAt) / CHAT_REPLY_MS),
        );
        next.showTitle = t >= replyAt + 200;
        next.cursor = {
          visible: true,
          x: input.x + 8,
          y: input.y - 48,
          click: false,
          kind: "arrow",
        };

        if (t >= routeAt) {
          next.composing = true;
          const u = clamp((t - routeAt) / 2200, 0, 1);
          if (u < 0.22) {
            next.waypoints = 1;
            next.drawUntil = 0;
          } else if (u < 0.55) {
            next.waypoints = 2;
            next.drawUntil = lerp(0, LEG1, ease((u - 0.22) / 0.33));
          } else {
            next.waypoints = 3;
            next.drawUntil = lerp(LEG1, LEG2, ease((u - 0.55) / 0.45));
          }
          if (t >= replyDone) next.replyChars = CHAT_REPLY.length;
        }
      } else {
        // Soft reset — clear route + collapse chat to the FAB idle map.
        const resetMoveMs = 420;
        if (t < resetAt + resetMoveMs) {
          const from = { x: input.x + 8, y: input.y - 48 };
          const to = { x: idle.x, y: idle.y };
          const u = clamp((t - resetAt) / resetMoveMs, 0, 1);
          next.cursor = move(from, to, u, "arrow", 13);
        } else {
          next.cursor = {
            visible: true,
            x: idle.x,
            y: idle.y,
            click: false,
            kind: "arrow",
          };
        }
      }

      if (t >= T.chatOpen && t < resetAt && next.chatPhase === "closed") {
        next.chatPhase = "open";
      }

      setS(next);
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      running = false;
      cancelAnimationFrame(raf);
    };
  }, [active]);

  const liveWaypoints = WAYPOINTS.slice(0, s.waypoints).map((w, i) => ({
    ...w,
    kind: roleAt(i, s.waypoints),
  }));
  const drawn = partialPath(ROUTE_PATH, s.drawUntil);
  const routeD = pathD(drawn);
  const routeVisible = drawn.length >= 2;

  return (
    <div
      className={`lp-map is-feature is-chat${s.composing ? " is-composing" : ""}`}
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
            <span>
              {s.waypoints === 0
                ? t("chat.placeholder.ask")
                : t("map.searchHintPlace")}
            </span>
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
          <div className="lp-map-create">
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

        <div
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
                  {t("chat.placeholder.ask")} — it finds real trails and drops them on
                  your map.
                </p>
              ) : null}
              {s.chatPhase === "user" ||
              s.chatPhase === "thinking" ||
              s.chatPhase === "reply" ? (
                <div className="chat-turn chat-turn-user">
                  <div className="chat-bubble user">{CHAT_USER}</div>
                </div>
              ) : null}
              {s.chatPhase === "thinking" ? (
                <div className="chat-turn chat-turn-assistant">
                  <div className="chat-bubble assistant thinking">
                    <span className="thinking-text">{t("chat.thinking.finding")}</span>
                  </div>
                </div>
              ) : null}
              {s.chatPhase === "reply" && s.replyChars > 0 ? (
                <div className="chat-turn chat-turn-assistant">
                  {s.showTitle ? (
                    <div className="chat-title-bubble">{ROUTE_TITLE}</div>
                  ) : null}
                  <div className="chat-bubble assistant">
                    {CHAT_REPLY.slice(0, s.replyChars)}
                    {s.replyChars < CHAT_REPLY.length ? (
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
                    {CHAT_USER.slice(0, s.composerChars) || (
                      <span className="lp-map-chat-placeholder">{t("chat.placeholder.compose")}</span>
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

        <div
          className={`lp-map-cursor is-${s.cursor.kind}${s.cursor.visible ? " is-on" : ""}${s.cursor.click ? " is-click" : ""}`}
          style={{ left: s.cursor.x, top: s.cursor.y }}
        >
          {s.cursor.kind === "arrow" && <CursorArrow />}
          {s.cursor.kind === "pointer" && <CursorPointer />}
          {s.cursor.kind === "ibeam" && <CursorIBeam />}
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
