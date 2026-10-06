import maplibregl from "maplibre-gl";
import { addScaleControl } from "./mapScale";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "./usePageTitle";
import { Link, useParams } from "react-router-dom";
import { getSavedRoute } from "./api";
import { buildRouteGpx, downloadGpx, gpxFilename, type NamedPoint } from "./gpx";
import LogoMark from "./LogoMark";
import MapLoadCover from "./MapLoadCover";
import { mapStyleUrl } from "./mapConfig";
import { useUnits } from "./auth/useUnits";
import type { SavedRouteDetail } from "./types";
import { formatDistance, formatDuration, formatElevation } from "./units";
import {
  WAYPOINTS_SOURCE_ID,
  addWaypointMarkerLayers,
  savedWaypointsGeoJSON,
} from "./waypointMarkers";

// Matches the solid route line color used on the main map (MapLibre paint takes
// a concrete value, not a CSS token — same as App.tsx).
const ROUTE_LINE_COLOR = "#2563eb";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; detail: SavedRouteDetail };

/** Read-only public view of a shared route at /r/:hash. Works without a session
 *  for public routes; private/unknown hashes resolve to a friendly not-found. */
export default function PublicRoutePage() {
  const { t } = useTranslation();
  const { hash } = useParams<{ hash: string }>();
  const unit = useUnits();
  // Map is created once; the scale bar follows later units changes via setUnit.
  const scaleControlRef = useRef<maplibregl.ScaleControl | null>(null);
  const unitRef = useRef(unit);
  unitRef.current = unit;
  useEffect(() => {
    scaleControlRef.current?.setUnit(unit);
  }, [unit]);
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [mapSettled, setMapSettled] = useState(false);
  const mapContainer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hash) {
      setState({ status: "error" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading" });
    setMapSettled(false);
    getSavedRoute(hash)
      .then((detail) => {
        if (!cancelled) setState({ status: "ready", detail });
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setState({ status: "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [hash]);

  const detail = state.status === "ready" ? state.detail : null;
  usePageTitle(pageTitle(detail?.title || t("pageTitle.sharedRoute")));

  useEffect(() => {
    if (!detail || !mapContainer.current) return;
    let cancelled = false;
    setMapSettled(false);
    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: mapStyleUrl(),
      center: detail.path.length ? [detail.path[0][1], detail.path[0][0]] : [0, 0],
      zoom: 11,
      attributionControl: false,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    scaleControlRef.current = addScaleControl(map, unitRef.current);

    // The map can initialize before the flex container has its final size,
    // leaving the canvas at MapLibre's 400x300 fallback. Keep it synced.
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(mapContainer.current);

    map.on("load", () => {
      if (cancelled) return;
      map.resize();
      if (detail.geometry) {
        map.addSource("route", { type: "geojson", data: detail.geometry });
        map.addLayer({
          id: "route-line",
          type: "line",
          source: "route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ROUTE_LINE_COLOR, "line-width": 5 },
        });
      }
      if (detail.waypoints.length > 0) {
        map.addSource(WAYPOINTS_SOURCE_ID, {
          type: "geojson",
          data: savedWaypointsGeoJSON(detail.waypoints),
        });
        addWaypointMarkerLayers(map);
      }
      if (detail.path.length >= 2) {
        const bounds = new maplibregl.LngLatBounds();
        detail.path.forEach(([lat, lon]) => bounds.extend([lon, lat]));
        map.fitBounds(bounds, { padding: 70, maxZoom: 15, duration: 0 });
      }
      const onIdle = () => {
        if (cancelled) return;
        requestAnimationFrame(() => {
          if (!cancelled) setMapSettled(true);
        });
      };
      map.once("idle", onIdle);
      map.triggerRepaint();
    });

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      setMapSettled(false);
      // Removing the map destroys its controls — drop the stale scale bar so the
      // units effect can't call setUnit() on it (StrictMode re-runs effects).
      scaleControlRef.current = null;
      map.remove();
    };
  }, [detail]);

  const handleExport = useMemo(
    () => () => {
      if (!detail) return;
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
    },
    [detail, t],
  );

  if (state.status === "error") {
    return (
      <div className="public-route public-route-centered">
        <div className="public-route-notfound">
          <h1>{t("errors.routeNotFound")}</h1>
          <p className="hint">{t("errors.routeNotFoundDescription")}</p>
          <Link to="/" className="confirm-btn account-modal-save public-route-cta">
            {t("brand.name")}
          </Link>
        </div>
      </div>
    );
  }

  const loading = state.status === "loading" || !detail;
  const awaitingReveal = !mapSettled;

  return (
    <div
      className={`public-route${awaitingReveal ? " is-skeleton" : ""}`}
      aria-busy={awaitingReveal}
      aria-label={awaitingReveal ? t("aria.loadingRoute") : undefined}
    >
      <header className="public-route-header" aria-hidden={loading || undefined}>
        <Link
          to="/"
          className="public-route-brand"
          aria-label="Sonae"
          tabIndex={loading ? -1 : undefined}
        >
          <LogoMark />
          <span>Sonae</span>
        </Link>
        <div className="public-route-heading">
          {loading ? (
            <span className="skeleton-bone skeleton-public-title" />
          ) : (
            <h1>{detail.title || t("routes.shared")}</h1>
          )}
        </div>
      </header>

      <div className="public-route-map-frame">
        <div className="public-route-map" ref={mapContainer} />
        <MapLoadCover settled={mapSettled} />
      </div>

      <div className="public-route-detail" aria-hidden={loading || undefined}>
        {loading ? (
          <>
            {[0, 1, 2, 3].map((i) => (
              <div className="detail-stat skeleton-public-stat" key={i}>
                <span className="skeleton-bone skeleton-public-stat-value" />
                <span className="skeleton-bone skeleton-public-stat-label" />
              </div>
            ))}
            <span className="skeleton-bone skeleton-public-export" />
          </>
        ) : (
          <>
            <div className="detail-stat">
              <span className="detail-value">
                {detail.distance_km != null ? formatDistance(detail.distance_km, unit) : "—"}
              </span>
              <span className="detail-label">{t("map.distance")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {detail.elevation_gain_m != null
                  ? formatElevation(detail.elevation_gain_m, unit)
                  : "—"}
              </span>
              <span className="detail-label">{t("map.elevationGain")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {detail.elevation_loss_m != null
                  ? formatElevation(detail.elevation_loss_m, unit)
                  : "—"}
              </span>
              <span className="detail-label">{t("map.elevationLoss")}</span>
            </div>
            <div className="detail-stat">
              <span className="detail-value">
                {detail.duration_hours != null ? formatDuration(detail.duration_hours) : "—"}
              </span>
              <span className="detail-label">{t("map.estMovingTime")}</span>
            </div>
            <button
              type="button"
              className="route-save public-route-export"
              onClick={handleExport}
              disabled={detail.path.length < 2}
              title={t("routes.export.downloadTitle")}
            >
              {t("routes.export.gpx")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
