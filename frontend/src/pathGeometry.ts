/** Path geometry helpers — paths are `[lat, lon][]` (API / HANDOFF contract). */

const EARTH_RADIUS_KM = 6371.0088;

export function haversineKm(a: [number, number], b: [number, number]): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  // Clamp: float error can push sqrt(h) just past 1 for near-antipodal points.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathDistanceKm(path: [number, number][]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    total += haversineKm(path[i - 1], path[i]);
  }
  return total;
}

/** Point on `path` at cumulative distance `distanceKm`. */
export function pointAtDistanceKm(
  path: [number, number][],
  distanceKm: number,
): [number, number] | null {
  if (path.length === 0) return null;
  if (path.length === 1 || distanceKm <= 0) return path[0];
  let remaining = distanceKm;
  for (let i = 1; i < path.length; i++) {
    const seg = haversineKm(path[i - 1], path[i]);
    if (seg <= 0) continue;
    if (remaining <= seg) {
      const t = remaining / seg;
      const [lat0, lon0] = path[i - 1];
      const [lat1, lon1] = path[i];
      return [lat0 + t * (lat1 - lat0), lon0 + t * (lon1 - lon0)];
    }
    remaining -= seg;
  }
  return path[path.length - 1];
}

/** Sub-polyline of `path` between two cumulative distances (inclusive). */
export function pathSliceBetweenKm(
  path: [number, number][],
  startKm: number,
  endKm: number,
): [number, number][] {
  if (path.length < 2) return [];
  const a = Math.min(startKm, endKm);
  const b = Math.max(startKm, endKm);
  const start = pointAtDistanceKm(path, a);
  const end = pointAtDistanceKm(path, b);
  if (!start || !end) return [];

  const coords: [number, number][] = [start];
  let cumulative = 0;
  for (let i = 1; i < path.length; i++) {
    cumulative += haversineKm(path[i - 1], path[i]);
    if (cumulative > a && cumulative < b) {
      coords.push(path[i]);
    }
    if (cumulative >= b) break;
  }
  coords.push(end);

  const cleaned: [number, number][] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    if (haversineKm(prev, coords[i]) > 1e-5) cleaned.push(coords[i]);
  }
  return cleaned.length >= 2 ? cleaned : coords;
}

export const EMPTY_ROUTE: GeoJSON.Feature<GeoJSON.LineString> = {
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: [] },
};

/** Cumulative distance along `path` to the vertex nearest `point`. */
export function nearestPathKm(path: [number, number][], point: [number, number]): number {
  let cumulative = 0;
  let bestKm = 0;
  let bestGap = Infinity;
  for (let i = 0; i < path.length; i++) {
    if (i > 0) cumulative += haversineKm(path[i - 1], path[i]);
    const gap = haversineKm(path[i], point);
    if (gap < bestGap) {
      bestGap = gap;
      bestKm = cumulative;
    }
  }
  return bestKm;
}
