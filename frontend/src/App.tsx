import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { analyzeRoute, planRoute } from "./api";
import { initContourProtocols, setupContours } from "./contours";
import type { SafetyAssessment, SportType, TerrainPreference } from "./types";

const ROUTE_SOURCE_ID = "talos-route";
const WAYPOINTS_SOURCE_ID = "talos-waypoints";
const WAYPOINTS_DOTS_LAYER = "talos-waypoints-dots";
const WAYPOINT_END_LAYER = "talos-waypoint-end";
const DEFAULT_CENTER: [number, number] = [2.1047, 42.3147]; // Planoles
const DEFAULT_ZOOM = 14;

const SPORTS: { value: SportType; label: string }[] = [
  { value: "hiking", label: "Hiking" },
  { value: "trail_running", label: "Trail running" },
  { value: "cycling_road", label: "Road cycling" },
  { value: "cycling_mountain", label: "Mountain biking" },
];

const TERRAINS: { value: TerrainPreference; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "moderate", label: "Moderate" },
  { value: "challenging", label: "Challenging" },
];

interface MapWaypoint {
  id: string;
  lng: number;
  lat: number;
}

type WaypointUpdater = (previous: MapWaypoint[]) => MapWaypoint[];

function waypointLabel(index: number, total: number): string {
  if (index === 0) return "Start";
  if (index === total - 1) return "End";
  return `Waypoint ${index}`;
}

function routeTerminus(
  routeGeometry: GeoJSON.Feature<GeoJSON.LineString> | null,
): [number, number] | null {
  const coords = routeGeometry?.geometry.coordinates;
  if (!coords?.length) return null;
  const last = coords[coords.length - 1];
  return [last[0], last[1]];
}

function waypointsToGeoJSON(
  waypoints: MapWaypoint[],
  routeGeometry: GeoJSON.Feature<GeoJSON.LineString> | null,
  planning: boolean,
): GeoJSON.Feature<GeoJSON.Point>[] {
  const terminus = routeTerminus(routeGeometry);
  const routeReady = !planning && terminus !== null && waypoints.length >= 2;
  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

  waypoints.forEach((wp, index) => {
    const isEnd = index === waypoints.length - 1;
    const isStart = index === 0;
    const role = isStart ? "start" : isEnd ? "end" : "via";

    if (isEnd) {
      if (routeReady) return;
      features.push({
        type: "Feature",
        properties: { role: "end-pending", label: waypointLabel(index, waypoints.length) },
        geometry: { type: "Point", coordinates: [wp.lng, wp.lat] },
      });
      return;
    }

    features.push({
      type: "Feature",
      properties: { role, label: waypointLabel(index, waypoints.length) },
      geometry: { type: "Point", coordinates: [wp.lng, wp.lat] },
    });
  });

  if (routeReady && terminus) {
    features.push({
      type: "Feature",
      properties: { role: "end", label: "End" },
      geometry: { type: "Point", coordinates: terminus },
    });
  }

  return features;
}

const EMPTY_ROUTE: GeoJSON.Feature<GeoJSON.LineString> = {
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: [] },
};

export default function App() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const commitWaypointsRef = useRef<(updater: WaypointUpdater) => void>(() => {});

  const [waypoints, setWaypoints] = useState<MapWaypoint[]>([]);
  const [history, setHistory] = useState<MapWaypoint[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const [zoomLevel, setZoomLevel] = useState(DEFAULT_ZOOM);
  const [sport, setSport] = useState<SportType>("hiking");
  const [terrain, setTerrain] = useState<TerrainPreference>("moderate");
  const [routeGeometry, setRouteGeometry] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(null);
  const [routePath, setRoutePath] = useState<[number, number][] | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<SafetyAssessment | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  const commitWaypoints = useCallback((updater: WaypointUpdater) => {
    setWaypoints((previous) => {
      const next = updater(previous);
      setHistoryIndex((index) => {
        setHistory((entries) => [...entries.slice(0, index + 1), next]);
        return index + 1;
      });
      return next;
    });
  }, []);

  useEffect(() => {
    commitWaypointsRef.current = commitWaypoints;
  }, [commitWaypoints]);

  const undo = useCallback(() => {
    if (historyIndex === 0) return;
    const nextIndex = historyIndex - 1;
    setHistoryIndex(nextIndex);
    setWaypoints(history[nextIndex]);
  }, [history, historyIndex]);

  const redo = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIndex = historyIndex + 1;
    setHistoryIndex(nextIndex);
    setWaypoints(history[nextIndex]);
  }, [history, historyIndex]);

  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    initContourProtocols();

    const instance = new maplibregl.Map({
      container: mapContainer.current,
      style: "/pyrenees-style.json",
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
    });

    requestAnimationFrame(() => instance.resize());

    const syncZoom = () => {
      setZoomLevel(Math.round(instance.getZoom() * 10) / 10);
    };

    instance.on("load", () => {
      setupContours(instance);
      syncZoom();

      instance.addSource(ROUTE_SOURCE_ID, { type: "geojson", data: EMPTY_ROUTE });
      instance.addLayer({
        id: ROUTE_SOURCE_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#2563eb",
          "line-width": 5,
          "line-opacity": 0.9,
        },
      });

      instance.addSource(WAYPOINTS_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      instance.addLayer({
        id: WAYPOINTS_DOTS_LAYER,
        type: "circle",
        source: WAYPOINTS_SOURCE_ID,
        filter: ["in", ["get", "role"], ["literal", ["start", "via", "end-pending"]]],
        paint: {
          "circle-radius": 7,
          "circle-color": "#ffffff",
          "circle-stroke-width": 2,
          "circle-stroke-color": "#000000",
        },
      });
      instance.addLayer({
        id: WAYPOINT_END_LAYER,
        type: "symbol",
        source: WAYPOINTS_SOURCE_ID,
        filter: ["==", ["get", "role"], "end"],
        layout: {
          "icon-image": "finish",
          "icon-size": 1.1,
          "icon-allow-overlap": true,
        },
      });
    });

    instance.on("zoom", syncZoom);
    instance.on("moveend", syncZoom);

    instance.on("click", (event) => {
      commitWaypointsRef.current((previous) => [
        ...previous,
        { id: crypto.randomUUID(), lng: event.lngLat.lng, lat: event.lngLat.lat },
      ]);
    });

    map.current = instance;
    return () => {
      instance.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.key.toLowerCase() !== "z") return;
      event.preventDefault();
      if (event.shiftKey) {
        redo();
      } else {
        undo();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  useEffect(() => {
    const source = map.current?.getSource(WAYPOINTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData({
      type: "FeatureCollection",
      features: waypointsToGeoJSON(waypoints, routeGeometry, planning),
    });
  }, [waypoints, routeGeometry, planning]);

  useEffect(() => {
    const source = map.current?.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData(routeGeometry ?? EMPTY_ROUTE);
  }, [routeGeometry]);

  useEffect(() => {
    if (waypoints.length < 2) {
      setRouteGeometry(null);
      setRoutePath(null);
      setPlanError(null);
      setAssessment(null);
      setAnalyzeError(null);
      return;
    }

    let cancelled = false;
    setPlanning(true);
    setPlanError(null);
    setAssessment(null);
    setAnalyzeError(null);

    planRoute(
      waypoints.map((wp) => ({ lat: wp.lat, lon: wp.lng })),
      sport,
      terrain,
    )
      .then((result) => {
        if (cancelled) return;
        setRouteGeometry(result.geometry);
        setRoutePath(result.path);
      })
      .catch((err) => {
        if (cancelled) return;
        setPlanError(err instanceof Error ? err.message : String(err));
        setRouteGeometry(null);
        setRoutePath(null);
      })
      .finally(() => {
        if (!cancelled) setPlanning(false);
      });

    return () => {
      cancelled = true;
    };
  }, [waypoints, sport, terrain]);

  async function handleAnalyze() {
    if (!routePath) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    setAssessment(null);
    try {
      const result = await analyzeRoute(routePath);
      setAssessment(result);
    } catch (err) {
      setAnalyzeError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  }

  function handleRemoveWaypoint(id: string) {
    commitWaypoints((previous) => previous.filter((wp) => wp.id !== id));
  }

  function handleMoveWaypoint(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= waypoints.length) return;
    commitWaypoints((previous) => {
      const next = [...previous];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function handleClear() {
    setHistory([[]]);
    setHistoryIndex(0);
    setWaypoints([]);
  }

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  return (
    <div className="app">
      <div id="map" ref={mapContainer} />
      <div className="zoom-badge" aria-live="polite">
        z{zoomLevel.toFixed(1)}
      </div>
      <div className="panel">
        <h1>Talos</h1>
        <p>
          Click the map to add a waypoint ({waypoints.length}). Route builds automatically.
          {planning && " Building route…"}
        </p>

        {waypoints.length > 0 && (
          <ul className="waypoints">
            {waypoints.map((wp, index) => (
              <li key={wp.id}>
                <span className="waypoint-label">{waypointLabel(index, waypoints.length)}</span>
                <button onClick={() => handleMoveWaypoint(index, -1)} disabled={index === 0} title="Move up">
                  &uarr;
                </button>
                <button
                  onClick={() => handleMoveWaypoint(index, 1)}
                  disabled={index === waypoints.length - 1}
                  title="Move down"
                >
                  &darr;
                </button>
                <button onClick={() => handleRemoveWaypoint(wp.id)} title="Remove">
                  &times;
                </button>
              </li>
            ))}
          </ul>
        )}

        <label>
          Sport
          <select value={sport} onChange={(event) => setSport(event.target.value as SportType)}>
            {SPORTS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label>
          Terrain
          <select value={terrain} onChange={(event) => setTerrain(event.target.value as TerrainPreference)}>
            {TERRAINS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <div className="panel-actions">
          <button className="secondary" onClick={undo} disabled={!canUndo} title="Undo (⌘Z / Ctrl+Z)">
            Undo
          </button>
          <button className="secondary" onClick={redo} disabled={!canRedo} title="Redo (⌘⇧Z / Ctrl+Shift+Z)">
            Redo
          </button>
          <button className="secondary" onClick={handleClear}>
            Clear
          </button>
        </div>
        {planError && <p className="error">{planError}</p>}

        {routeGeometry && (
          <>
            <button onClick={handleAnalyze} disabled={analyzing || planning}>
              {analyzing ? "Analyzing..." : "Analyze Route"}
            </button>
            {analyzeError && <p className="error">{analyzeError}</p>}
          </>
        )}

        {assessment && (
          <div className="hazard">
            <span className={`status ${assessment.safety_status}`}>{assessment.safety_status}</span>
            <p>
              Peak chill: {assessment.thermal_assessment.peak_chill_c}&deg;C (
              {assessment.thermal_assessment.exposure_risk})
            </p>
            {assessment.hazard_zones.map((zone, index) => (
              <p key={index}>
                <strong>#{zone.checkpoint_index}</strong> {zone.risk_factor} &mdash; {zone.description}
              </p>
            ))}
            {assessment.hazard_zones.length === 0 && <p>No hazards detected.</p>}
          </div>
        )}
      </div>
    </div>
  );
}
