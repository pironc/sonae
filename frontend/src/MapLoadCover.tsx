import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import topoPaths from "./assets/topo-paths.json";

const FILL = "#f3f1ec";
/** Index contours — only a hair stronger than intermediates. */
const STROKE_INDEX = "#dbd4c8";
/** Intermediate contours — near-background. */
const STROKE_SOFT = "#e8e3d9";

type TopoPath = {
  /** 1 = index (strong), 0 = intermediate (soft) */
  w: 0 | 1;
  p: [number, number][];
};

type TopoData = {
  vw: number;
  vh: number;
  paths: TopoPath[];
};

type ScreenPt = { x: number; y: number };

const TOPO = topoPaths as TopoData;

function projectPath(
  path: [number, number][],
  ox: number,
  oy: number,
  scale: number,
): ScreenPt[] {
  return path.map(([nx, ny]) => ({
    x: ox + nx * TOPO.vw * scale,
    y: oy + ny * TOPO.vh * scale,
  }));
}

function strokeFull(ctx: CanvasRenderingContext2D, pts: ScreenPt[]): void {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();
}

function paintStatic(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  ox: number,
  oy: number,
  scale: number,
  softW: number,
  indexW: number,
): void {
  ctx.fillStyle = FILL;
  ctx.fillRect(0, 0, w, h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.strokeStyle = STROKE_SOFT;
  ctx.lineWidth = softW;
  for (const item of TOPO.paths) {
    if (item.w) continue;
    strokeFull(ctx, projectPath(item.p, ox, oy, scale));
  }
  ctx.strokeStyle = STROKE_INDEX;
  ctx.lineWidth = indexW;
  for (const item of TOPO.paths) {
    if (!item.w) continue;
    strokeFull(ctx, projectPath(item.p, ox, oy, scale));
  }
}

/**
 * Loading cover over MapLibre — static SRTM contour field until the route is
 * loaded (when applicable) and the map is idle. No traveler animation and no
 * artificial minimum display time; fade as soon as idle fires.
 */
export default function MapLoadCover({ settled }: { settled: boolean }) {
  const { t } = useTranslation();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;

    const layout = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      if (w < 2 || h < 2) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const scale = w / TOPO.vw;
      const ox = 0;
      const oy = (h - TOPO.vh * scale) / 2;
      const base = Math.max(0.8, Math.min(w, h) / 800);
      const softW = base * 0.85;
      const indexW = base * 1.05;

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      paintStatic(ctx, w, h, ox, oy, scale, softW, indexW);
    };

    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={wrapRef}
      className={`map-load-cover${settled ? " is-done" : ""}`}
      aria-hidden={settled}
      aria-busy={!settled}
      aria-label={t("aria.loadingMap")}
      role="status"
    >
      <canvas ref={canvasRef} className="map-load-cover-canvas" aria-hidden="true" />
      {!settled ? (
        <span className="map-load-cover-spinner" aria-hidden="true" />
      ) : null}
    </div>
  );
}
