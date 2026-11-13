import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { smoothProfile } from "./profileSmoothing";
import { useTranslation } from "react-i18next";
import type { DistanceUnit, ElevationSample } from "./types";
import { formatDistance, formatElevation } from "./units";

const PAD = { top: 16, right: 12, bottom: 12, left: 12 };
/** Ignore sub-pixel jitters so a plain click doesn't create a tiny selection. */
const SELECT_MIN_KM = 0.05;
const DEFAULT_SIZE = { w: 800, h: 180 };
/** Markers of one kind closer than this (px) are shown as one, with a count. */
const MARKER_MERGE_PX = 18;

interface HoverPoint {
  distanceKm: number;
  elevationM: number;
  gradePct: number;
  x: number;
  y: number;
}

interface RangeSelection {
  startKm: number;
  endKm: number;
}

/** A place shown in the lane under the curve (hut, shelter, water). `km` is profile distance. */
export interface TerrainMarker {
  km: number;
  kind: "hut" | "shelter" | "water";
  label: string;
}

interface SegmentStats {
  distanceKm: number;
  gainM: number;
  lossM: number;
}

function sampleAtDistance(profile: ElevationSample[], distanceKm: number): ElevationSample {
  if (distanceKm <= profile[0].distance_km) return profile[0];
  const last = profile[profile.length - 1];
  if (distanceKm >= last.distance_km) return last;
  for (let i = 1; i < profile.length; i++) {
    const a = profile[i - 1];
    const b = profile[i];
    if (distanceKm <= b.distance_km) {
      const t = (distanceKm - a.distance_km) / (b.distance_km - a.distance_km || 1);
      return {
        distance_km: distanceKm,
        elevation_m: a.elevation_m + t * (b.elevation_m - a.elevation_m),
      };
    }
  }
  return last;
}

/** Slope in % at `distanceKm`, measured across `windowKm` centred on it. */
function gradeAt(profile: ElevationSample[], distanceKm: number, windowKm: number): number {
  const first = profile[0].distance_km;
  const last = profile[profile.length - 1].distance_km;
  const a = Math.max(first, distanceKm - windowKm / 2);
  const b = Math.min(last, distanceKm + windowKm / 2);
  if (b - a <= 0) return 0;
  const rise = sampleAtDistance(profile, b).elevation_m - sampleAtDistance(profile, a).elevation_m;
  return (rise / ((b - a) * 1000)) * 100;
}

function segmentStats(
  profile: ElevationSample[],
  aKm: number,
  bKm: number,
): SegmentStats {
  const startKm = Math.min(aKm, bKm);
  const endKm = Math.max(aKm, bKm);
  const points: ElevationSample[] = [sampleAtDistance(profile, startKm)];
  for (const sample of profile) {
    if (sample.distance_km > startKm && sample.distance_km < endKm) {
      points.push(sample);
    }
  }
  points.push(sampleAtDistance(profile, endKm));

  let gainM = 0;
  let lossM = 0;
  for (let i = 1; i < points.length; i++) {
    const delta = points[i].elevation_m - points[i - 1].elevation_m;
    if (delta > 0) gainM += delta;
    else lossM -= delta;
  }
  return {
    distanceKm: endKm - startKm,
    gainM,
    lossM,
  };
}

/** Round elevation axis to 1/2/5 × 10^n steps (100 m, 200 m, 500 m, …). */
function niceElevationAxis(minElev: number, maxElev: number): {
  yMin: number;
  yMax: number;
  ticks: number[];
} {
  const span = Math.max(maxElev - minElev, 40);
  // ~4-5 intervals: the curve fills the plot instead of floating over empty
  // space down to 0 m.
  const rough = span / 4.5;
  const pow = Math.pow(10, Math.floor(Math.log10(Math.max(rough, 1))));
  const n = rough / pow;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  const step = nice * pow;

  let yMin = Math.floor(minElev / step) * step;
  let yMax = Math.ceil(maxElev / step) * step;
  if (yMax <= yMin) yMax = yMin + step;
  if (minElev - yMin < step * 0.08) yMin -= step;
  if (yMax - maxElev < step * 0.08) yMax += step;
  if (yMin < 0 && minElev >= 0) yMin = 0;

  const ticks: number[] = [];
  for (let v = yMin; v <= yMax + step * 1e-9; v += step) {
    ticks.push(Math.round(v));
  }
  return { yMin, yMax, ticks };
}

/** Allowed distance-axis steps (km). No 0.2 / 2 / 20 / etc. */
const DISTANCE_TICK_STEPS_KM = [0.1, 0.5, 1, 5, 10, 50, 100];

/** Distance axis ticks: always 0 + max, plus intermediates on fixed km steps. */
function niceDistanceTicks(maxDistKm: number): number[] {
  if (maxDistKm <= 0) return [0];
  const end = Math.round(maxDistKm * 1000) / 1000;
  // Sub-500 m routes: just endpoints (avoids 0.1 / 0.2 / 0.3 clutter).
  if (maxDistKm < 0.5) return [0, end];
  // Aim for ~5 intervals; pick the closest allowed step (never 0.2 / 2 / …).
  const rough = maxDistKm / 5;
  const pool =
    maxDistKm < 2
      ? DISTANCE_TICK_STEPS_KM
      : DISTANCE_TICK_STEPS_KM.filter((step) => step >= 0.5);
  let step = pool[0];
  let bestDiff = Math.abs(step - rough);
  for (const candidate of pool) {
    const diff = Math.abs(candidate - rough);
    if (diff < bestDiff) {
      step = candidate;
      bestDiff = diff;
    }
  }
  // If the step is too fine (e.g. every 1 km on a 12 km route), bump up.
  while (Math.floor(maxDistKm / step) > 7) {
    const index = pool.indexOf(step);
    if (index < 0 || index >= pool.length - 1) break;
    step = pool[index + 1];
  }
  if (step >= maxDistKm) return [0, end];

  const ticks: number[] = [0];
  for (let v = step; v < maxDistKm - step * 0.35; v += step) {
    ticks.push(Math.round(v * 1000) / 1000);
  }
  ticks.push(end);
  return ticks;
}

/** Interactive distance × elevation chart for the route detail footer.
 *
 * The SVG is sized in CSS pixels with a matching viewBox (1:1). We never use
 * preserveAspectRatio=none — that anisotropically stretches the curve and turns
 * the hover circle into an oval. The hover marker is HTML so it stays round
 * even if something else remaps the SVG. */
export default function TerrainProfile({
  profile,
  unit,
  onHoverDistance,
  onSelectionChange,
  markers,
  summary,
}: {
  profile: ElevationSample[];
  unit: DistanceUnit;
  /** Places along the route (route page: huts, water), grouped when close. */
  markers?: TerrainMarker[];
  /** Show high point / low point / steepest grade beside the legend. */
  summary?: boolean;
  onHoverDistance?: (distanceKm: number | null) => void;
  onSelectionChange?: (range: { startKm: number; endKm: number } | null) => void;
}) {
  const { t } = useTranslation();
  const svgRef = useRef<SVGSVGElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [hover, setHover] = useState<HoverPoint | null>(null);
  const [selection, setSelection] = useState<RangeSelection | null>(null);
  const [draft, setDraft] = useState<RangeSelection | null>(null);
  const dragRef = useRef<{ anchorKm: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const sync = () => {
      const w = Math.max(1, Math.round(el.clientWidth));
      const h = Math.max(1, Math.round(el.clientHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
    // Re-bind when the chart mounts after an empty profile fills in.
  }, [profile.length]);

  // Display-only smoothing (even curve, no stair-steps). Selection gain/loss
  // below still uses the raw `profile` so the numbers stay accurate.
  const shown = useMemo(() => smoothProfile(profile), [profile]);

  const chart = useMemo(() => {
    if (shown.length < 2) return null;
    const viewW = size.w;
    const viewH = size.h;
    const maxDist = Math.max(...shown.map((p) => p.distance_km), 0.001);
    const elevs = shown.map((p) => p.elevation_m);
    const minElev = Math.min(...elevs);
    const maxElev = Math.max(...elevs);
    const { yMin, yMax, ticks } = niceElevationAxis(minElev, maxElev);
    const distanceTicks = niceDistanceTicks(maxDist);
    const innerW = Math.max(1, viewW - PAD.left - PAD.right);
    const innerH = Math.max(1, viewH - PAD.top - PAD.bottom);

    const xAt = (d: number) => PAD.left + (d / maxDist) * innerW;
    const yAt = (e: number) => PAD.top + ((yMax - e) / (yMax - yMin || 1)) * innerH;

    const pointCmd = (p: ElevationSample, first: boolean) =>
      `${first ? "M" : "L"}${xAt(p.distance_km).toFixed(1)},${yAt(p.elevation_m).toFixed(1)}`;

    const line = shown.map((p, i) => pointCmd(p, i === 0)).join(" ");
    const area = `${line} L${xAt(maxDist).toFixed(1)},${(PAD.top + innerH).toFixed(1)} L${xAt(0).toFixed(1)},${(PAD.top + innerH).toFixed(1)} Z`;

    // Split into trail (dotted) vs road (solid) runs for the stroke overlay.
    type SurfaceSeg = { surface: "trail" | "road"; d: string };
    const surfaceSegments: SurfaceSeg[] = [];
    const hasSurface = shown.some((p) => p.surface === "trail" || p.surface === "road");
    if (hasSurface) {
      let run: ElevationSample[] = [shown[0]];
      let runSurface: "trail" | "road" =
        shown[0].surface === "road" ? "road" : "trail";
      const flush = () => {
        if (run.length < 2) return;
        surfaceSegments.push({
          surface: runSurface,
          d: run.map((p, i) => pointCmd(p, i === 0)).join(" "),
        });
      };
      for (let i = 1; i < shown.length; i++) {
        const kind: "trail" | "road" =
          shown[i].surface === "road" ? "road" : "trail";
        if (kind !== runSurface) {
          // Include the boundary point on both segments so the stroke meets.
          run.push(shown[i]);
          flush();
          run = [shown[i]];
          runSurface = kind;
        } else {
          run.push(shown[i]);
        }
      }
      flush();
    }

    // Grade is read over ~100 m (longer on long routes) so DEM noise between
    // neighbouring samples doesn't show up as a cliff.
    const gradeWindowKm = Math.max(0.1, maxDist / 100);
    let steepest = 0;
    for (const p of shown) {
      steepest = Math.max(steepest, Math.abs(gradeAt(shown, p.distance_km, gradeWindowKm)));
    }

    return {
      minElev: Math.min(minElev, ...profile.map((p) => p.elevation_m)),
      maxElev: Math.max(maxElev, ...profile.map((p) => p.elevation_m)),
      gradeWindowKm,
      steepest,
      viewW,
      viewH,
      maxDist,
      yMin,
      yMax,
      ticks,
      distanceTicks,
      xAt,
      yAt,
      line,
      area,
      surfaceSegments,
      hasSurface,
      innerW,
      innerH,
    };
  }, [shown, profile, size]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelection(null);
        setDraft(null);
        dragRef.current = null;
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    function endDrag() {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setDraft((current) => {
        if (!drag.moved || !current) {
          setSelection(null);
          return null;
        }
        const span = Math.abs(current.endKm - current.startKm);
        if (span < SELECT_MIN_KM) {
          setSelection(null);
          return null;
        }
        setSelection({
          startKm: Math.min(current.startKm, current.endKm),
          endKm: Math.max(current.startKm, current.endKm),
        });
        return null;
      });
    }
    window.addEventListener("mouseup", endDrag);
    return () => window.removeEventListener("mouseup", endDrag);
  }, []);

  // Places sit in a slim lane along the bottom of the plot (water on one row,
  // huts on the row above) instead of pins on the curve; neighbours of the
  // same kind closer than a marker's width merge into one counted marker.
  const markerGroups = useMemo(() => {
    if (!chart || !markers?.length) return [];
    type Placed = { marker: TerrainMarker; x: number };
    const groups: { kind: TerrainMarker["kind"]; x: number; labels: string[] }[] = [];
    const lanes = { water: "water", hut: "hut", shelter: "hut" } as const;
    for (const lane of ["water", "hut"] as const) {
      const xs: Placed[] = markers
        .filter((marker) => lanes[marker.kind] === lane)
        .map((marker) => ({
          marker,
          x: chart.xAt(Math.max(0, Math.min(chart.maxDist, marker.km))),
        }))
        .sort((a, b) => a.x - b.x);
      let run: Placed[] = [];
      const flush = () => {
        if (run.length === 0) return;
        groups.push({
          kind: run[0].marker.kind,
          x: (run[0].x + run[run.length - 1].x) / 2,
          labels: run.map((item) => item.marker.label),
        });
        run = [];
      };
      for (const item of xs) {
        if (run.length > 0 && item.x - run[run.length - 1].x > MARKER_MERGE_PX) flush();
        run.push(item);
      }
      flush();
    }
    return groups;
  }, [chart, markers]);

  const activeRange = draft ?? selection;
  const showSelection =
    activeRange != null &&
    Math.abs(activeRange.endKm - activeRange.startKm) >= SELECT_MIN_KM;

  useEffect(() => {
    if (!onSelectionChange) return;
    if (showSelection && activeRange) {
      onSelectionChange({
        startKm: Math.min(activeRange.startKm, activeRange.endKm),
        endKm: Math.max(activeRange.startKm, activeRange.endKm),
      });
    } else {
      onSelectionChange(null);
    }
  }, [showSelection, activeRange, onSelectionChange]);

  if (!chart || profile.length < 2) {
    return (
      <div className="terrain-chart terrain-chart-empty">
        <div className="terrain-plot">
          <div className="terrain-y-axis" aria-hidden="true">
            <span className="terrain-y-label" style={{ top: "8%" }}>
              —
            </span>
            <span className="terrain-y-label" style={{ top: "92%" }}>
              —
            </span>
          </div>
          <div className="terrain-plot-main">
            <div className="terrain-svg-wrap terrain-svg-wrap-empty" />
            <div className="terrain-x-axis" aria-hidden="true">
              <span className="terrain-x-label is-start" style={{ left: "0%" }}>
                0
              </span>
              <span className="terrain-x-label is-end" style={{ left: "100%" }}>
                —
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const layout = chart;

  function clientToViewX(clientX: number): number {
    const svg = svgRef.current;
    if (!svg) return PAD.left;
    const rect = svg.getBoundingClientRect();
    // SVG is sized 1:1 with the viewBox, so screen offset == view X.
    return ((clientX - rect.left) / Math.max(rect.width, 1)) * layout.viewW;
  }

  function distanceFromClientX(clientX: number): number {
    const viewX = clientToViewX(clientX);
    const clamped = Math.max(PAD.left, Math.min(layout.viewW - PAD.right, viewX));
    return ((clamped - PAD.left) / layout.innerW) * layout.maxDist;
  }

  function updateHover(distanceKm: number) {
    const sample = sampleAtDistance(shown, distanceKm);
    setHover({
      distanceKm: sample.distance_km,
      elevationM: sample.elevation_m,
      gradePct: gradeAt(shown, sample.distance_km, layout.gradeWindowKm),
      x: layout.xAt(sample.distance_km),
      y: layout.yAt(sample.elevation_m),
    });
    onHoverDistance?.(sample.distance_km);
  }

  function clearHover() {
    if (dragRef.current) return;
    setHover(null);
    onHoverDistance?.(null);
  }

  function onPointerDown(event: MouseEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const distanceKm = distanceFromClientX(event.clientX);
    dragRef.current = { anchorKm: distanceKm, moved: false };
    setDraft({ startKm: distanceKm, endKm: distanceKm });
    updateHover(distanceKm);
  }

  function onMove(event: MouseEvent<SVGSVGElement>) {
    const distanceKm = distanceFromClientX(event.clientX);
    updateHover(distanceKm);

    const drag = dragRef.current;
    if (!drag) return;
    if (Math.abs(distanceKm - drag.anchorKm) >= SELECT_MIN_KM) {
      drag.moved = true;
    }
    setDraft({ startKm: drag.anchorKm, endKm: distanceKm });
  }

  const activeStats =
    showSelection && activeRange
      ? segmentStats(profile, activeRange.startKm, activeRange.endKm)
      : null;

  const tooltipLeftPct =
    showSelection && activeRange
      ? ((layout.xAt(Math.min(activeRange.startKm, activeRange.endKm)) +
          layout.xAt(Math.max(activeRange.startKm, activeRange.endKm))) /
          2 /
          layout.viewW) *
        100
      : hover
        ? (hover.x / layout.viewW) * 100
        : 0;

  return (
    <div className="terrain-chart">
      <div className="terrain-plot">
        <div className="terrain-y-axis" aria-hidden="true">
          {layout.ticks.map((elev) => (
            <span
              key={elev}
              className="terrain-y-label"
              style={{ top: `${(layout.yAt(elev) / layout.viewH) * 100}%` }}
            >
              {formatElevation(elev, unit)}
            </span>
          ))}
        </div>

        <div className="terrain-plot-main">
          {(layout.hasSurface || summary) && (
            <div className="terrain-surface-legend">
              {layout.hasSurface && (
                <>
                  <span aria-hidden="true">
                    <i className="terrain-surface-swatch is-trail" />
                    {t("map.trail")}
                  </span>
                  <span aria-hidden="true">
                    <i className="terrain-surface-swatch is-road" />
                    {t("map.road")}
                  </span>
                </>
              )}
              {summary && (
                <span className="terrain-summary">
                  <span>
                    {t("map.terrainHigh")} <b>{formatElevation(layout.maxElev, unit)}</b>
                  </span>
                  <span>
                    {t("map.terrainLow")} <b>{formatElevation(layout.minElev, unit)}</b>
                  </span>
                  <span>
                    {t("map.terrainSteepest")} <b>{Math.round(layout.steepest)}%</b>
                  </span>
                </span>
              )}
            </div>
          )}
          <div className="terrain-svg-wrap" ref={plotRef}>
            <svg
              ref={svgRef}
              className={`terrain-svg ${draft ? "selecting" : ""}`}
              width={layout.viewW}
              height={layout.viewH}
              viewBox={`0 0 ${layout.viewW} ${layout.viewH}`}
              preserveAspectRatio="xMinYMin meet"
              role="img"
              aria-label={t("map.terrainAria")}
              onMouseDown={onPointerDown}
              onMouseMove={onMove}
              onMouseLeave={clearHover}
            >
              {layout.ticks.map((elev) => (
                <line
                  key={elev}
                  x1={PAD.left}
                  y1={layout.yAt(elev)}
                  x2={layout.viewW - PAD.right}
                  y2={layout.yAt(elev)}
                  className="terrain-grid"
                />
              ))}

              <path d={layout.area} className="terrain-fill" />
              {layout.hasSurface && layout.surfaceSegments.length > 0 ? (
                layout.surfaceSegments.map((seg, index) => (
                  <path
                    key={index}
                    d={seg.d}
                    className={
                      seg.surface === "road"
                        ? "terrain-line terrain-line-road"
                        : "terrain-line terrain-line-trail"
                    }
                    fill="none"
                  />
                ))
              ) : (
                <path d={layout.line} className="terrain-line" fill="none" />
              )}

              {showSelection && activeRange && (
                <rect
                  className="terrain-selection"
                  x={layout.xAt(Math.min(activeRange.startKm, activeRange.endKm))}
                  y={PAD.top}
                  width={Math.abs(
                    layout.xAt(activeRange.endKm) - layout.xAt(activeRange.startKm),
                  )}
                  height={layout.innerH}
                />
              )}

              {hover && (
                <line
                  x1={hover.x}
                  y1={showSelection ? hover.y : PAD.top}
                  x2={hover.x}
                  y2={PAD.top + layout.innerH}
                  className="terrain-crosshair"
                />
              )}

              {showSelection && activeRange && (
                <g className="terrain-hover">
                  <line
                    x1={layout.xAt(Math.min(activeRange.startKm, activeRange.endKm))}
                    y1={PAD.top}
                    x2={layout.xAt(Math.min(activeRange.startKm, activeRange.endKm))}
                    y2={PAD.top + layout.innerH}
                    className="terrain-crosshair"
                  />
                  <line
                    x1={layout.xAt(Math.max(activeRange.startKm, activeRange.endKm))}
                    y1={PAD.top}
                    x2={layout.xAt(Math.max(activeRange.startKm, activeRange.endKm))}
                    y2={PAD.top + layout.innerH}
                    className="terrain-crosshair"
                  />
                </g>
              )}
            </svg>

            {markerGroups.map((group) => (
              <span
                key={`${group.kind}-${group.x.toFixed(1)}`}
                className={`terrain-place is-${group.kind}${group.labels.length > 1 ? " is-group" : ""}`}
                style={{ left: group.x }}
                title={group.labels.join("\n")}
                aria-label={group.labels.join(", ")}
              >
                {group.labels.length > 1 ? group.labels.length : null}
              </span>
            ))}

            {hover && (
              <div
                className="terrain-hover-dot"
                style={{ left: hover.x, top: hover.y }}
                aria-hidden="true"
              />
            )}
          </div>

          <div className="terrain-x-axis" aria-hidden="true">
            {layout.distanceTicks.map((dist, index) => {
              const isStart = index === 0;
              const isEnd = index === layout.distanceTicks.length - 1;
              return (
                <span
                  key={`${dist}-${index}`}
                  className={`terrain-x-label${isStart ? " is-start" : ""}${isEnd ? " is-end" : ""}`}
                  style={{ left: `${(layout.xAt(dist) / layout.viewW) * 100}%` }}
                >
                  {isStart ? "0" : formatDistance(dist, unit)}
                </span>
              );
            })}
          </div>

          {showSelection && activeStats ? (
            <div
              className="terrain-tooltip terrain-tooltip-selection"
              style={{ left: `${tooltipLeftPct}%` }}
            >
              <span>{formatDistance(activeStats.distanceKm, unit)}</span>
              <span className="terrain-tooltip-sep">·</span>
              <span className="terrain-gain">+{formatElevation(activeStats.gainM, unit)}</span>
              <span className="terrain-tooltip-sep">·</span>
              <span className="terrain-loss">−{formatElevation(activeStats.lossM, unit)}</span>
            </div>
          ) : (
            hover && (
              <div className="terrain-tooltip" style={{ left: `${tooltipLeftPct}%` }}>
                <span>{formatDistance(hover.distanceKm, unit)}</span>
                <span className="terrain-tooltip-sep">·</span>
                <span>{formatElevation(hover.elevationM, unit)}</span>
                <span className="terrain-tooltip-sep">·</span>
                <span>
                  {hover.gradePct > 0 ? "+" : hover.gradePct < 0 ? "−" : ""}
                  {Math.abs(Math.round(hover.gradePct))}%
                </span>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
