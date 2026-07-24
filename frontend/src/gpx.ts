// GPX 1.1 export — turns a planned Sonae route into a file that hikers can load
// into Gaia GPS, OsmAnd, Garmin/Komoot, etc. for offline navigation in the
// field. This is the bridge that makes the planner usable on the trail: Sonae
// plans (weather + hazards), the GPX carries the line + elevation + named
// waypoints out to whatever navigator the hiker already trusts.

import type { ElevationSample, ResolvedCampsite } from "./types";

const EARTH_RADIUS_KM = 6371.0088;

/** A named point rendered as a GPX <wpt> (route waypoints, camps). */
export interface NamedPoint {
  lat: number;
  lon: number;
  name: string;
  desc?: string;
}

function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const lat1 = toRad(a[0]);
  const lat2 = toRad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** XML text-node / attribute escaping. */
function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Elevation (m) at cumulative distance `km` along the route, linearly
 * interpolated from the terrain profile. Returns null when there is no profile
 * to interpolate from, so the caller can omit <ele> rather than emit a zero.
 */
function elevationAtKm(profile: ElevationSample[], km: number): number | null {
  if (profile.length === 0) return null;
  if (km <= profile[0].distance_km) return profile[0].elevation_m;
  const last = profile[profile.length - 1];
  if (km >= last.distance_km) return last.elevation_m;
  for (let i = 1; i < profile.length; i += 1) {
    const prev = profile[i - 1];
    const next = profile[i];
    if (km <= next.distance_km) {
      const span = next.distance_km - prev.distance_km;
      if (span <= 0) return prev.elevation_m;
      const t = (km - prev.distance_km) / span;
      return prev.elevation_m + t * (next.elevation_m - prev.elevation_m);
    }
  }
  return last.elevation_m;
}

/**
 * Build a GPX 1.1 document for a planned route: one <trk> (with per-point
 * elevation interpolated from the terrain profile) plus <wpt> markers for the
 * named route waypoints and any suggested campsites.
 */
export function buildRouteGpx(params: {
  title: string | null;
  path: [number, number][];
  elevationProfile: ElevationSample[];
  waypoints: NamedPoint[];
  campsites?: ResolvedCampsite[];
  startTimeIso?: string | null;
}): string {
  const { path, elevationProfile, waypoints, campsites = [], startTimeIso } = params;
  const name = params.title?.trim() || "Sonae route";

  // Cumulative distance so each track point can borrow the right elevation.
  const trkpts: string[] = [];
  let cumKm = 0;
  for (let i = 0; i < path.length; i += 1) {
    if (i > 0) cumKm += haversineKm(path[i - 1], path[i]);
    const [lat, lon] = path[i];
    const ele = elevationAtKm(elevationProfile, cumKm);
    const eleTag = ele != null ? `<ele>${ele.toFixed(1)}</ele>` : "";
    trkpts.push(`      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${eleTag}</trkpt>`);
  }

  const wpts: string[] = [];
  const pushWpt = (p: NamedPoint) => {
    const desc = p.desc ? `\n    <desc>${esc(p.desc)}</desc>` : "";
    wpts.push(
      `  <wpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">\n    <name>${esc(p.name)}</name>${desc}\n  </wpt>`,
    );
  };
  waypoints.forEach(pushWpt);
  campsites.forEach((c) =>
    pushWpt({ lat: c.lat, lon: c.lon, name: `⛺ ${c.label}`, desc: c.reason }),
  );

  const metaTime = startTimeIso ? `\n    <time>${esc(startTimeIso)}</time>` : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Sonae" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">
  <metadata>
    <name>${esc(name)}</name>${metaTime}
  </metadata>
${wpts.join("\n")}${wpts.length ? "\n" : ""}  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${trkpts.join("\n")}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Filesystem-safe slug for the download filename. */
export function gpxFilename(title: string | null): string {
  const base =
    (title ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "sonae-route";
  return `${base}.gpx`;
}

/** Trigger a browser download of `xml` as `filename`. */
export function downloadGpx(filename: string, xml: string): void {
  const blob = new Blob([xml], { type: "application/gpx+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
