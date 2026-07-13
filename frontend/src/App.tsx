import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { useEffect, useRef, useState } from "react";
import { analyzeRoute } from "./api";
import type { SafetyAssessment } from "./types";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN as string | undefined;
const ROUTE_SOURCE_ID = "talos-route";

export default function App() {
  const mapContainer = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const [points, setPoints] = useState<mapboxgl.LngLat[]>([]);
  const [assessment, setAssessment] = useState<SafetyAssessment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!MAPBOX_TOKEN || !mapContainer.current || map.current) return;

    mapboxgl.accessToken = MAPBOX_TOKEN;
    const instance = new mapboxgl.Map({
      container: mapContainer.current,
      style: "mapbox://styles/mapbox/outdoors-v12",
      center: [0.6, 42.85], // central Pyrenees
      zoom: 9,
    });

    instance.on("load", () => {
      instance.addSource(ROUTE_SOURCE_ID, {
        type: "geojson",
        data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [] } },
      });
      instance.addLayer({
        id: ROUTE_SOURCE_ID,
        type: "line",
        source: ROUTE_SOURCE_ID,
        paint: { "line-color": "#3b82f6", "line-width": 4 },
      });
    });

    instance.on("click", (event) => {
      setPoints((previous) => [...previous, event.lngLat]);
    });

    map.current = instance;
    return () => instance.remove();
  }, []);

  useEffect(() => {
    const source = map.current?.getSource(ROUTE_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
    source?.setData({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: points.map((p) => [p.lng, p.lat]) },
    });
  }, [points]);

  async function handleAnalyze() {
    setLoading(true);
    setError(null);
    setAssessment(null);
    try {
      // Backend expects [lat, lon] pairs; Mapbox gives us [lng, lat].
      const path: [number, number][] = points.map((p) => [p.lat, p.lng]);
      const result = await analyzeRoute(path);
      setAssessment(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function handleClear() {
    setPoints([]);
    setAssessment(null);
    setError(null);
  }

  return (
    <div className="app">
      <div id="map" ref={mapContainer} />
      <div className="panel">
        <h1>Talos</h1>
        {!MAPBOX_TOKEN && <p>Set VITE_MAPBOX_TOKEN in .env to enable the map.</p>}
        <p>Click the map to draw a route ({points.length} point{points.length === 1 ? "" : "s"}).</p>
        <button onClick={handleAnalyze} disabled={points.length < 2 || loading}>
          {loading ? "Analyzing..." : "Analyze Route"}
        </button>
        <button className="secondary" onClick={handleClear}>
          Clear
        </button>

        {error && <p style={{ color: "#f87171" }}>{error}</p>}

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
