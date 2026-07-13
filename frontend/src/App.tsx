import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { analyzeRoute, planRoute } from "./api";
import type { SafetyAssessment, SportType, TerrainPreference } from "./types";

const ROUTE_SOURCE_ID = "talos-route";
const WAYPOINTS_SOURCE_ID = "talos-waypoints";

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

function waypointsToGeoJSON(waypoints: MapWaypoint[]): GeoJSON.Feature<GeoJSON.Point>[] {
  return waypoints.map((wp, index) => ({
    type: "Feature",
    properties: {
      role: index === 0 ? "start" : index === waypoints.length - 1 ? "end" : "via",
      label: String(index + 1),
    },
    geometry: { type: "Point", coordinates: [wp.lng, wp.lat] },
  }));
}

const EMPTY_ROUTE: GeoJSON.Feature<GeoJSON.LineString> = {
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: [] },
};

export default function App() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [waypoints, setWaypoints] = useState<MapWaypoint[]>([]);
  const [sport, setSport] = useState<SportType>("hiking");
  const [terrain, setTerrain] = useState<TerrainPreference>("moderate");
  const [routeGeometry, setRouteGeometry] = useState<GeoJSON.Feature<GeoJSON.LineString> | null>(null);
  const [routePath, setRoutePath] = useState<[number, number][] | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<SafetyAssessment | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);

  useEffect(() => {
    if (!mapContainer.current || map.current) return;

    const instance = new maplibregl.Map({
      container: mapContainer.current,
      style: "/pyrenees-style.json",
      center: [0.7, 42.7], // midpoint of the France-Spain border
      zoom: 8,
    });

    // MapLibre can measure the container before its layout (absolute-inset,
    // 100% height up the parent chain) has actually settled, locking the
    // canvas at a small default size until some later resize event happens
    // to fire. Forcing one resize a frame after construction fixes it.
    requestAnimationFrame(() => instance.resize());

    instance.on("load", () => {
      instance.addSource(ROUTE_SOURCE_ID, { type: "geojson", data: EMPTY_ROUTE });
      instance.addLayer({
        id: ROUTE_SOURCE_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        paint: { "line-color": "#3b82f6", "line-width": 4 },
      });

      instance.addSource(WAYPOINTS_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      instance.addLayer({
        id: WAYPOINTS_SOURCE_ID,
        type: "circle",
        source: WAYPOINTS_SOURCE_ID,
        paint: {
          "circle-radius": 7,
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
          "circle-color": [
            "match",
            ["get", "role"],
            "start",
            "#16a34a",
            "end",
            "#dc2626",
            "#3b82f6",
          ],
        },
      });
      // No numeric labels on the pins themselves: the style has no `glyphs`
      // source configured (no font server set up), and MapLibre hard-errors
      // on any "text-field" layer without one. The panel's waypoint list
      // already shows each point's position/order.
    });

    instance.on("click", (event) => {
      setWaypoints((previous) => [
        ...previous,
        { id: crypto.randomUUID(), lng: event.lngLat.lng, lat: event.lngLat.lat },
      ]);
    });

    map.current = instance;
    return () => instance.remove();
  }, []);

  // Waypoint markers reflect raw clicks directly -- no transformation.
  useEffect(() => {
    const source = map.current?.getSource(WAYPOINTS_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData({ type: "FeatureCollection", features: waypointsToGeoJSON(waypoints) });
  }, [waypoints]);

  // Any waypoint change invalidates the previously built route/analysis.
  useEffect(() => {
    setRouteGeometry(null);
    setRoutePath(null);
    setAssessment(null);
    setPlanError(null);
    setAnalyzeError(null);
  }, [waypoints]);

  // The route line only ever renders exactly what the backend returned.
  useEffect(() => {
    const source = map.current?.getSource(ROUTE_SOURCE_ID) as maplibregl.GeoJSONSource | undefined;
    source?.setData(routeGeometry ?? EMPTY_ROUTE);
  }, [routeGeometry]);

  async function handleBuildRoute() {
    setPlanning(true);
    setPlanError(null);
    try {
      const result = await planRoute(
        waypoints.map((wp) => ({ lat: wp.lat, lon: wp.lng })),
        sport,
        terrain,
      );
      setRouteGeometry(result.geometry);
      setRoutePath(result.path);
    } catch (err) {
      setPlanError(err instanceof Error ? err.message : String(err));
    } finally {
      setPlanning(false);
    }
  }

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
    setWaypoints((previous) => previous.filter((wp) => wp.id !== id));
  }

  function handleMoveWaypoint(index: number, direction: -1 | 1) {
    setWaypoints((previous) => {
      const next = [...previous];
      const target = index + direction;
      if (target < 0 || target >= next.length) return previous;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function handleClear() {
    setWaypoints([]);
  }

  return (
    <div className="app">
      <div id="map" ref={mapContainer} />
      <div className="panel">
        <h1>Talos</h1>
        <p>Click the map to add a waypoint ({waypoints.length}).</p>

        {waypoints.length > 0 && (
          <ul className="waypoints">
            {waypoints.map((wp, index) => (
              <li key={wp.id}>
                <span className="waypoint-label">
                  {index === 0 ? "Start" : index === waypoints.length - 1 ? "End" : `Via ${index}`}
                </span>
                <span className="waypoint-coords">
                  {wp.lat.toFixed(4)}, {wp.lng.toFixed(4)}
                </span>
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

        <button onClick={handleBuildRoute} disabled={waypoints.length < 2 || planning}>
          {planning ? "Building..." : "Build Route"}
        </button>
        <button className="secondary" onClick={handleClear}>
          Clear
        </button>
        {planError && <p style={{ color: "#f87171" }}>{planError}</p>}

        {routeGeometry && (
          <>
            <button onClick={handleAnalyze} disabled={analyzing}>
              {analyzing ? "Analyzing..." : "Analyze Route"}
            </button>
            {analyzeError && <p style={{ color: "#f87171" }}>{analyzeError}</p>}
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
