import maplibregl from "maplibre-gl";
import { addScaleControl } from "./mapScale";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "./usePageTitle";
import { IconMore } from "./menuIcons";
import RouteActionsMenu from "./RouteActionsMenu";
import { canDuplicateRoute, duplicateRoute, exportRouteGpx, routeLinkUrl } from "./routeActions";
import RenameRouteDialog from "./RenameRouteDialog";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { deleteSavedRoute, getSavedRoute, updateSavedRoute } from "./api";
import ConfirmDialog from "./ConfirmDialog";
import { mapStyleUrl } from "./mapConfig";
import ShareDialog from "./ShareDialog";
import { nearestPathKm, pathDistanceKm } from "./pathGeometry";
import RouteInsights, { TripDates, useRouteConditions } from "./RouteInsights";
import TerrainProfile, { type TerrainMarker } from "./TerrainProfile";
import { useUnits } from "./auth/useUnits";
import type { RoutePoi, SavedRouteDetail } from "./types";
import { formatDistance, formatDuration, formatElevation, formatTemp } from "./units";
import {
  WAYPOINTS_SOURCE_ID,
  addWaypointMarkerLayers,
  savedWaypointsGeoJSON,
} from "./waypointMarkers";
import {
  addTerrainOverlayLayers,
  syncTerrainHover,
  syncTerrainSelection,
  type TerrainSelectionRange,
} from "./terrainMapOverlay";
import MapLoadCover from "./MapLoadCover";

const ROUTE_LINE_COLOR = "#2563eb";
const PLACES_SOURCE_ID = "sonae-route-places";
const PLACES_LAYER = "sonae-route-places-layer";

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; detail: SavedRouteDetail };

/** `/route/{hash}` view page — not the map editor. Breadcrumb + meta sidebar +
 *  map/elevation. Edit opens `/route/{hash}/edit`. */
export default function RouteDetailPage() {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const hash = viewRouteHashFromPath(pathname);
  const unit = useUnits();
  // Map is created once; the scale bar follows later units changes via setUnit.
  const scaleControlRef = useRef<maplibregl.ScaleControl | null>(null);
  const unitRef = useRef(unit);
  unitRef.current = unit;
  useEffect(() => {
    scaleControlRef.current?.setUnit(unit);
  }, [unit]);
  const [state, setState] = useState<LoadState>({ status: "idle" });
  const [shareOpen, setShareOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [favouriteBusy, setFavouriteBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [terrainHoverKm, setTerrainHoverKm] = useState<number | null>(null);
  const [terrainSelectionKm, setTerrainSelectionKm] =
    useState<TerrainSelectionRange | null>(null);
  const [mapReady, setMapReady] = useState(false);
  /** False until style, route, waypoints, and camera are settled (no movement). */
  const [mapSettled, setMapSettled] = useState(false);
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const reload = useCallback((routeHash: string) => {
    setState({ status: "loading" });
    setMapSettled(false);
    setMapReady(false);
    getSavedRoute(routeHash)
      .then((detail) => setState({ status: "ready", detail }))
      .catch((err) => {
        console.error(err);
        setState({ status: "error" });
      });
  }, []);

  useEffect(() => {
    if (!hash) {
      setState({ status: "idle" });
      return;
    }
    reload(hash);
  }, [hash, reload]);

  const detail = state.status === "ready" ? state.detail : null;
  // Pane stays mounted under AppShell — only own the tab title while visible.
  usePageTitle(
    pageTitle(detail ? detail.title || t("routes.untitled") : t("map.myRoutes")),
    hash != null,
  );
  const conditions = useRouteConditions(detail);
  // Huts (roofed) and water near the line, pinned on the elevation graph and
  // marked on the map: where to stop is the hiker's call.
  const places = useMemo(
    () => (conditions.pois?.pois ?? []).filter((poi) => poi.roofed || poi.kind === "water"),
    [conditions.pois],
  );
  // A hut's label carries its coldest forecast night, so the answer to "how
  // cold is it there" sits on the hut itself (map hover, graph pin).
  const placeLabel = useCallback(
    (poi: RoutePoi) => {
      const name = poi.name ?? t(`insights.markers.${poi.kind}`);
      const nights = (conditions.insights?.nights ?? [])
        .flatMap((night) => night.places)
        .filter((place) => place.lat === poi.lat && place.lon === poi.lon);
      if (nights.length === 0) return name;
      const coldest = nights.reduce((min, place) => (place.low_c < min.low_c ? place : min));
      return `${name} · ${formatElevation(coldest.elevation_m, unit)} · ${t(
        "insights.markers.nightLow",
        {
          low: formatTemp(coldest.low_c, unit, true),
          feels: formatTemp(coldest.feels_low_c, unit, true),
        },
      )}`;
    },
    [conditions.insights, t, unit],
  );
  // Located on the full path, then scaled to the (resampled) profile's km.
  const terrainMarkers = useMemo<TerrainMarker[]>(() => {
    if (!detail || detail.path.length < 2 || detail.elevation_profile.length < 2) return [];
    const pathKm = pathDistanceKm(detail.path);
    const profileKm = detail.elevation_profile[detail.elevation_profile.length - 1].distance_km;
    const scale = pathKm > 0 ? profileKm / pathKm : 1;
    return places.map((poi) => ({
      km: nearestPathKm(detail.path, [poi.lat, poi.lon]) * scale,
      kind: poi.kind,
      label: placeLabel(poi),
    }));
  }, [detail, places, placeLabel]);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  /** Rebuild the map only when the route identity changes — not on metadata
   *  patches (favourite, visibility, title) that replace `detail`. */
  const mapRouteKey = detail?.hash ?? null;

  useEffect(() => {
    const route = detailRef.current;
    if (!mapRouteKey || !route || !mapContainer.current) return;
    let cancelled = false;
    setTerrainHoverKm(null);
    setTerrainSelectionKm(null);
    setMapReady(false);
    setMapSettled(false);
    const map = new maplibregl.Map({
      container: mapContainer.current,
      style: mapStyleUrl(),
      center: route.path.length ? [route.path[0][1], route.path[0][0]] : [0, 0],
      zoom: 11,
      attributionControl: false,
      interactive: true,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    scaleControlRef.current = addScaleControl(map, unitRef.current);

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(mapContainer.current);

    map.on("load", () => {
      if (cancelled) return;
      map.resize();
      if (route.geometry) {
        map.addSource("route", { type: "geojson", data: route.geometry });
        map.addLayer({
          id: "route-line",
          type: "line",
          source: "route",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ROUTE_LINE_COLOR, "line-width": 5 },
        });
      }
      addTerrainOverlayLayers(map);
      // Huts / shelters and water near the line (filled in when the lookup lands).
      const token = (name: string) =>
        getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      map.addSource(PLACES_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: PLACES_LAYER,
        type: "circle",
        source: PLACES_SOURCE_ID,
        paint: {
          "circle-radius": ["case", ["==", ["get", "kind"], "water"], 4, 6],
          "circle-color": [
            "case",
            ["==", ["get", "kind"], "water"],
            token("--widget-water"),
            token("--widget-refuge"),
          ],
          "circle-stroke-width": 2,
          "circle-stroke-color": token("--canvas"),
        },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 10 });
      map.on("mouseenter", PLACES_LAYER, (event) => {
        const feature = event.features?.[0];
        if (!feature || feature.geometry.type !== "Point") return;
        map.getCanvas().style.cursor = "pointer";
        popup
          .setLngLat(feature.geometry.coordinates as [number, number])
          .setText(String(feature.properties?.label ?? ""))
          .addTo(map);
      });
      map.on("mouseleave", PLACES_LAYER, () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });
      if (route.waypoints.length > 0) {
        map.addSource(WAYPOINTS_SOURCE_ID, {
          type: "geojson",
          data: savedWaypointsGeoJSON(route.waypoints),
        });
        addWaypointMarkerLayers(map);
      }
      if (route.path.length >= 2) {
        const bounds = new maplibregl.LngLatBounds();
        route.path.forEach(([lat, lon]) => bounds.extend([lon, lat]));
        map.fitBounds(bounds, { padding: 56, maxZoom: 15, duration: 0 });
      }
      setMapReady(true);
      // Reveal as soon as this view is idle (route + tiles painted). No min delay.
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
      mapRef.current = null;
      setMapReady(false);
      setMapSettled(false);
      // Removing the map destroys its controls — drop the stale scale bar so the
      // units effect can't call setUnit() on it (StrictMode re-runs effects).
      scaleControlRef.current = null;
      map.remove();
    };
  }, [mapRouteKey]);

  useEffect(() => {
    if (!mapReady) return;
    const source = mapRef.current?.getSource(PLACES_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: places.map((poi) => ({
        type: "Feature",
        properties: { kind: poi.kind, label: placeLabel(poi) },
        // MapLibre is [lng, lat]; the API is [lat, lon].
        geometry: { type: "Point", coordinates: [poi.lon, poi.lat] },
      })),
    });
  }, [mapReady, places, placeLabel]);

  useEffect(() => {
    if (!detail || !mapReady) return;
    syncTerrainHover(mapRef.current, detail.path, detail.elevation_profile, terrainHoverKm);
  }, [detail, mapReady, terrainHoverKm]);

  useEffect(() => {
    if (!detail || !mapReady) return;
    syncTerrainSelection(
      mapRef.current,
      detail.path,
      detail.elevation_profile,
      terrainSelectionKm,
    );
  }, [detail, mapReady, terrainSelectionKm]);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  function handleExport() {
    if (!detail) return;
    exportRouteGpx(detail, t);
    setMenuOpen(false);
  }

  async function handleCopyUrl() {
    if (!detail) return;
    try {
      await navigator.clipboard.writeText(routeLinkUrl(detail.hash, detail.visibility));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (err) {
      console.error(err);
    }
    // Menu stays open so the "Copied" confirmation is visible in place.
  }

  async function handleDuplicate() {
    if (!detail || !canDuplicateRoute(detail)) return;
    setMenuOpen(false);
    setBusy(true);
    try {
      const copy = await duplicateRoute(detail, t);
      navigate(`/route/${copy.hash}`);
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFavourite() {
    if (!detail?.is_owner || favouriteBusy || busy) return;
    setFavouriteBusy(true);
    try {
      const next = await updateSavedRoute(detail.hash, {
        is_favourite: !detail.is_favourite,
      });
      setState({ status: "ready", detail: next });
    } catch (err) {
      console.error(err);
    } finally {
      setFavouriteBusy(false);
    }
  }

  function openDeleteConfirm() {
    if (!detail?.is_owner) return;
    setMenuOpen(false);
    setDeleteOpen(true);
  }

  async function confirmDelete() {
    if (!detail?.is_owner || busy) return;
    setBusy(true);
    try {
      await deleteSavedRoute(detail.hash);
      setDeleteOpen(false);
      navigate("/routes");
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  if (!hash || state.status === "idle") {
    return <div className="route-detail-page" aria-hidden="true" />;
  }

  if (state.status === "error") {
    return (
      <div className="route-detail-page">
        <div className="route-detail-shell">
          <nav className="route-detail-crumb" aria-label={t("aria.breadcrumb")}>
            <Link to="/routes">{t("routes.title")}</Link>
            <span aria-hidden="true">/</span>
            <span>{t("common.unavailable")}</span>
          </nav>
          <div className="route-detail-empty">
            <h1>{t("errors.routeNotFound")}</h1>
            <p>{t("errors.routeNotFoundDescription")}</p>
            <Link to="/routes" className="route-detail-primary">
              {t("routes.backToRoutes")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const loading = state.status === "loading" || !detail;
  const awaitingReveal = !mapSettled;
  const title = detail?.title || t("routes.untitled");
  const created = detail ? formatCreatedAt(detail.created_at, i18n.language) : "";
  const visibilityLabel =
    detail?.visibility === "public"
      ? t("routes.public")
      : detail?.visibility === "shared"
        ? t("routes.shared")
        : t("routes.private");

  return (
    <div
      className={`route-detail-page${busy ? " is-busy" : ""}${
        awaitingReveal ? " is-skeleton" : ""
      }`}
      aria-busy={awaitingReveal}
      aria-label={awaitingReveal ? t("aria.loadingRoute") : undefined}
    >
      <div className="route-detail-shell">
        <div className="route-detail-layout">
          <section className="route-detail-visuals" aria-label={t("aria.routeMapElevation")}>
            <div className="route-detail-map-frame">
              <div className="route-detail-map" ref={mapContainer} />
              <MapLoadCover settled={mapSettled} />
              {!loading && detail?.is_owner ? (
                <button
                  type="button"
                  className={`route-star-btn route-detail-map-star${
                    detail.is_favourite ? " is-on" : ""
                  }`}
                  aria-pressed={detail.is_favourite}
                  aria-label={
                    detail.is_favourite
                      ? t("routes.favourites.remove")
                      : t("routes.favourites.add")
                  }
                  disabled={favouriteBusy || busy}
                  onClick={handleToggleFavourite}
                >
                  <StarIcon filled={detail.is_favourite} />
                </button>
              ) : null}
            </div>
            {loading ? (
              <span className="skeleton-bone skeleton-terrain" aria-hidden="true" />
            ) : detail && detail.elevation_profile.length >= 2 ? (
              <div className="route-detail-terrain">
                <TerrainProfile
                  profile={detail.elevation_profile}
                  unit={unit}
                  onHoverDistance={setTerrainHoverKm}
                  onSelectionChange={setTerrainSelectionKm}
                  markers={terrainMarkers}
                  summary
                />
              </div>
            ) : (
              <p className="hint route-detail-no-terrain">{t("map.noElevation")}</p>
            )}
            {!loading && detail ? (
              <RouteInsights detail={detail} unit={unit} conditions={conditions} />
            ) : null}
          </section>

          {loading || !detail ? (
            <aside className="route-detail-meta" aria-hidden="true">
              <span className="skeleton-bone skeleton-title" />
              <div className="route-detail-actions">
                <span className="skeleton-bone skeleton-btn" />
                <span className="skeleton-bone skeleton-btn-icon" />
              </div>
              <ul className="route-detail-stats">
                {[0, 1, 2, 3].map((i) => (
                  <li key={i}>
                    <span className="skeleton-bone skeleton-stat-icon" />
                    <div className="skeleton-stat-copy">
                      <span className="skeleton-bone skeleton-stat-label" />
                      <span className="skeleton-bone skeleton-stat-value" />
                    </div>
                  </li>
                ))}
              </ul>
              <div className="route-detail-creator">
                <span className="skeleton-bone skeleton-creator-label" />
                <div className="route-detail-creator-row">
                  <span className="skeleton-bone skeleton-avatar" />
                  <div className="skeleton-stat-copy">
                    <span className="skeleton-bone skeleton-creator-name" />
                    <span className="skeleton-bone skeleton-creator-meta" />
                  </div>
                </div>
              </div>
            </aside>
          ) : (
            <aside className="route-detail-meta">
              <h1 className="route-detail-title">{title}</h1>

              <div className="route-detail-actions">
                {detail.is_owner ? (
                  <Link
                    to={`/route/${detail.hash}/edit`}
                    className="route-detail-secondary route-detail-edit"
                  >
                    {t("common.edit")}
                  </Link>
                ) : (
                  <Link
                    to={`/route/${detail.hash}/edit`}
                    className="route-detail-secondary route-detail-edit"
                  >
                    {t("routes.openInEditor")}
                  </Link>
                )}
                <div className="route-detail-more" ref={menuRef}>
                  <button
                    type="button"
                    className={`route-detail-icon-btn${menuOpen ? " is-open" : ""}`}
                    aria-label={t("routes.moreActions")}
                    aria-expanded={menuOpen}
                    aria-haspopup="menu"
                    disabled={busy}
                    onClick={() => setMenuOpen((o) => !o)}
                  >
                    <IconMore />
                  </button>
                  {menuOpen ? (
                    <RouteActionsMenu
                      isOwner={detail.is_owner}
                      copied={copied}
                      canDuplicate={canDuplicateRoute(detail)}
                      onRename={() => {
                        setMenuOpen(false);
                        setRenameOpen(true);
                      }}
                      onDuplicate={handleDuplicate}
                      onCopyLink={handleCopyUrl}
                      onVisibility={() => {
                        setMenuOpen(false);
                        setShareOpen(true);
                      }}
                      onExport={handleExport}
                      onDelete={openDeleteConfirm}
                    />
                  ) : null}
                </div>
              </div>

              {detail.description ? (
                <p className="route-detail-description">{detail.description}</p>
              ) : null}

              <ul className="route-detail-stats">
                <li>
                  <IconDistance />
                  <div>
                    <span className="route-detail-stat-label">{t("map.distance")}</span>
                    <span className="route-detail-stat-value">
                      {detail.distance_km != null
                        ? formatDistance(detail.distance_km, unit)
                        : "—"}
                    </span>
                  </div>
                </li>
                <li>
                  <IconElevation />
                  <div>
                    <span className="route-detail-stat-label">{t("map.elevationGain")}</span>
                    <span className="route-detail-stat-value">
                      {detail.elevation_gain_m != null
                        ? formatElevation(detail.elevation_gain_m, unit)
                        : "—"}
                    </span>
                  </div>
                </li>
                <li>
                  <IconElevationLoss />
                  <div>
                    <span className="route-detail-stat-label">{t("map.elevationLoss")}</span>
                    <span className="route-detail-stat-value">
                      {detail.elevation_loss_m != null
                        ? formatElevation(detail.elevation_loss_m, unit)
                        : "—"}
                    </span>
                  </div>
                </li>
                <li>
                  <IconTime />
                  <div>
                    <span className="route-detail-stat-label">{t("map.estMovingTime")}</span>
                    <span className="route-detail-stat-value">
                      {detail.duration_hours != null
                        ? formatDuration(detail.duration_hours)
                        : "—"}
                    </span>
                  </div>
                </li>
              </ul>

              <div className="route-detail-creator">
                <span className="route-detail-creator-label">{t("routes.createdBy")}</span>
                <div className="route-detail-creator-row">
                  {detail.owner_has_avatar ? (
                    <img
                      className="route-detail-avatar"
                      src={`/api/routes/${detail.hash}/owner-avatar`}
                      alt=""
                    />
                  ) : (
                    <span
                      className="route-detail-avatar"
                      style={detail.owner_avatar_color ? { backgroundColor: detail.owner_avatar_color, color: "var(--on-primary)" } : undefined}
                      aria-hidden="true"
                    >
                      {(detail.owner_display_name || "?").charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div>
                    <div className="route-detail-creator-name">
                      {detail.owner_display_name || t("routes.hiker")}
                    </div>
                    <div className="route-detail-creator-meta">
                      {created}
                      <span aria-hidden="true"> · </span>
                      {visibilityLabel}
                    </div>
                  </div>
                </div>
              </div>

              <TripDates
                key={detail.hash}
                detail={detail}
                onDetailChange={(next) => setState({ status: "ready", detail: next })}
              />
            </aside>
          )}
        </div>
      </div>

      <RenameRouteDialog
        open={renameOpen}
        route={renameOpen && detail ? detail : null}
        onClose={() => setRenameOpen(false)}
        onRenamed={(next) => setState({ status: "ready", detail: next })}
      />
      <ShareDialog
        open={shareOpen}
        route={shareOpen && detail ? detail : null}
        onClose={() => setShareOpen(false)}
        onUpdated={(next) => setState({ status: "ready", detail: next })}
      />
      <ConfirmDialog
        open={deleteOpen}
        title={t("routes.deleteConfirm.title")}
        body={
          <>{t("routes.deleteConfirm.body", { name: title })}</>
        }
        confirmLabel={t("routes.deleteConfirm.label")}
        busyLabel={t("routes.deleteConfirm.deleting")}
        busy={busy}
        onCancel={() => {
          if (!busy) setDeleteOpen(false);
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

export function viewRouteHashFromPath(pathname: string): string | null {
  // View only — `/route/{hash}/edit` is the editor.
  const match = pathname.match(/^\/route\/([^/]+)\/?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

function formatCreatedAt(iso: string, lang: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(lang, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      {filled ? (
        <path
          fill="currentColor"
          d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.7 6.6 19.6l1-6.1L3.2 9.2l6.1-.9L12 2.8z"
        />
      ) : (
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.7 6.6 19.6l1-6.1L3.2 9.2l6.1-.9L12 2.8z"
        />
      )}
    </svg>
  );
}

function IconDistance() {
  return (
    <svg width="18" height="18" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M2 10.5l3.2-3.2 2.2 2.2L12 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTime() {
  return (
    <svg width="18" height="18" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M7 4.2V7l1.8 1.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconElevation() {
  return (
    <svg width="18" height="18" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M1.5 11.5l3.4-5.2 2.2 2.6 2.4-3.8 3 6.4H1.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconElevationLoss() {
  return (
    <svg width="18" height="18" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M1.5 2.5l3.4 5.2 2.2-2.6 2.4 3.8 3-6.4H1.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
