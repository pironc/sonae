// Route actions shared by the route view page and the My Routes cards.
import type { TFunction } from "i18next";
import { saveRoute } from "./api";
import { buildRouteGpx, downloadGpx, gpxFilename, type NamedPoint } from "./gpx";
import type { RouteVisibility, SavedRouteDetail } from "./types";

/** Link to copy: private routes point at the app view, others at the public page. */
export function routeLinkUrl(hash: string, visibility: RouteVisibility): string {
  return visibility === "private"
    ? `${window.location.origin}/route/${hash}`
    : `${window.location.origin}/r/${hash}`;
}

export function canDuplicateRoute(detail: SavedRouteDetail): boolean {
  return detail.is_owner && !!detail.geometry && detail.path.length >= 2;
}

/** Downloads the route as a .gpx file (no-op for routes with < 2 points). */
export function exportRouteGpx(detail: SavedRouteDetail, t: TFunction): void {
  if (detail.path.length < 2) return;
  const total = detail.waypoints.length;
  const named: NamedPoint[] = detail.waypoints.map((w, i) => ({
    lat: w.lat,
    lon: w.lon,
    name:
      w.label ||
      (i === 0 ? t("map.start") : i === total - 1 ? t("map.end") : `${t("map.waypoint")} ${i}`),
  }));
  const xml = buildRouteGpx({
    title: detail.title,
    path: detail.path,
    elevationProfile: detail.elevation_profile,
    waypoints: named,
    startTimeIso: detail.planned_start,
  });
  downloadGpx(gpxFilename(detail.title), xml);
}

/** Saves a private "(copy)" of the route and returns it. */
export function duplicateRoute(detail: SavedRouteDetail, t: TFunction): Promise<SavedRouteDetail> {
  const base = detail.title?.trim() || t("routes.untitled");
  return saveRoute({
    title: t("routes.copyTitle", { title: base }),
    description: detail.description,
    visibility: "private",
    is_favourite: false,
    path: detail.path,
    // canDuplicateRoute() guarantees geometry is present.
    geometry: detail.geometry!,
    distance_km: detail.distance_km ?? 0,
    duration_hours: detail.duration_hours,
    elevation_gain_m: detail.elevation_gain_m,
    elevation_loss_m: detail.elevation_loss_m,
    elevation_profile: detail.elevation_profile,
    waypoints: detail.waypoints,
    planned_start: detail.planned_start,
    planned_end: detail.planned_end,
  });
}
