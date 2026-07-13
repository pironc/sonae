import mlcontour from "maplibre-contour";
import maplibregl from "maplibre-gl";

let demSource: InstanceType<typeof mlcontour.DemSource> | null = null;

function terrainTileUrl(): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/tiles/terrain/{z}/{x}/{y}`;
}

function getDemSource(): InstanceType<typeof mlcontour.DemSource> {
  if (!demSource) {
    // worker:false — the Vite-bundled blob worker fetches DEM tiles with a
    // relative URL that never hits nginx (no /tiles/terrain requests in logs).
    demSource = new mlcontour.DemSource({
      url: terrainTileUrl(),
      encoding: "terrarium",
      maxzoom: 12,
      worker: false,
      cacheSize: 120,
      timeoutMs: 15_000,
    });
    demSource.setupMaplibre(maplibregl);
  }
  return demSource;
}

/** Register contour tile protocols before the map is created. */
export function initContourProtocols(): void {
  getDemSource();
}

function setupTerrainShading(map: maplibregl.Map, dem: InstanceType<typeof mlcontour.DemSource>): void {
  map.addSource("terrain-dem", {
    type: "raster-dem",
    encoding: "terrarium",
    tiles: [dem.sharedDemProtocolUrl],
    maxzoom: 12,
    tileSize: 256,
  });

  const terrainBeforeId = map.getLayer("landcover-underlay") ? "landcover-underlay" : undefined;

  // Peak-only elevation tint: flat open-land color below 1200 m (matches background),
  // subtle gray lightening above 1500 m. OSM landcover carries valley/slope greens.
  // Low zoom: faint tint only — avoids DEM seam noise while breaking up flat green.
  map.addLayer(
    {
      id: "terrain-color-relief",
      type: "color-relief",
      source: "terrain-dem",
      minzoom: 11,
      paint: {
        "color-relief-opacity": [
          "interpolate",
          ["linear"],
          ["zoom"],
          11,
          0.12,
          13,
          0.16,
          14,
          0.2,
        ],
        "color-relief-color": [
          "interpolate",
          ["linear"],
          ["elevation"],
          0,
          "#D8E8B0",
          1200,
          "#D8E8B0",
          1500,
          "#d8d4cc",
          2000,
          "#c8c4bc",
          2600,
          "#b8b4ac",
          3200,
          "#a8a49c",
        ],
      },
    },
    terrainBeforeId,
  );

  map.addLayer(
    {
      id: "terrain-hillshade",
      type: "hillshade",
      source: "terrain-dem",
      minzoom: 12,
      paint: {
        "hillshade-exaggeration": [
          "interpolate",
          ["linear"],
          ["zoom"],
          12,
          0.08,
          14,
          0.18,
        ],
        "hillshade-shadow-color": "#4a4540",
        "hillshade-highlight-color": "#ffffff",
        "hillshade-accent-color": "#8a8580",
        "hillshade-illumination-direction": 315,
      },
    },
    terrainBeforeId,
  );
}

export function setupContours(map: maplibregl.Map): void {
  const dem = getDemSource();

  setupTerrainShading(map, dem);

  map.addSource("contour-source", {
    type: "vector",
    tiles: [
      dem.contourProtocolUrl({
        multiplier: 1,
        overzoom: 1,
        thresholds: {
          // levels[0] drives isoline generation spacing — must be the finest interval
          // at each zoom; use layer filters to hide minors where needed.
          // z14+: 20 m minors + 100 m majors; z15+: 10 m + 50 m.
          14: [20, 100],
          15: [10, 50],
        },
        contourLayer: "contours",
        elevationKey: "ele",
        levelKey: "level",
      }),
    ],
    minzoom: 14,
    maxzoom: 15,
  });

  // Above landcover fills, below roads (Strava-style placement).
  const beforeId = map.getLayer("road-motorway-casing") ? "road-motorway-casing" : undefined;

  map.addLayer(
    {
      id: "contour-lines-major",
      type: "line",
      source: "contour-source",
      "source-layer": "contours",
      minzoom: 14,
      filter: [">", ["get", "level"], 0],
      paint: {
        "line-color": "#8b7355",
        "line-opacity": 0.35,
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.6, 12, 0.65, 14, 0.9, 16, 1.2],
      },
      layout: { "line-join": "round" },
    },
    beforeId,
  );

  map.addLayer(
    {
      id: "contour-lines-minor",
      type: "line",
      source: "contour-source",
      "source-layer": "contours",
      minzoom: 14,
      filter: ["==", ["get", "level"], 0],
      paint: {
        "line-color": "#8b7355",
        "line-opacity": 0.18,
        "line-width": ["interpolate", ["linear"], ["zoom"], 12, 0.7, 14, 0.8, 16, 1.0],
      },
      layout: { "line-join": "round" },
    },
    beforeId,
  );

  map.addLayer(
    {
      id: "contour-labels",
      type: "symbol",
      source: "contour-source",
      "source-layer": "contours",
      minzoom: 15,
      filter: [">", ["get", "level"], 0],
      layout: {
        "symbol-placement": "line",
        "text-field": ["concat", ["to-string", ["get", "ele"]], " m"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 9,
        "text-max-angle": 30,
        "text-rotation-alignment": "map",
        "text-pitch-alignment": "viewport",
        "symbol-spacing": 350,
      },
      paint: {
        "text-color": "#8a7d6b",
        "text-halo-color": "#D8E8B0",
        "text-halo-width": 1,
      },
    },
    beforeId,
  );
}
