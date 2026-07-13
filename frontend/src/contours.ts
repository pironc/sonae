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

function reduceLandcoverOpacity(map: maplibregl.Map): void {
  for (const id of ["landcover", "landuse-park", "landuse"]) {
    if (map.getLayer(id)) {
      const current = map.getPaintProperty(id, "fill-opacity");
      const base = typeof current === "number" ? current : 0.75;
      map.setPaintProperty(id, "fill-opacity", Math.min(base * 0.45, 0.35));
    }
  }
}

export function setupContours(map: maplibregl.Map): void {
  const dem = getDemSource();

  map.addSource("terrain-dem", {
    type: "raster-dem",
    encoding: "terrarium",
    tiles: [dem.sharedDemProtocolUrl],
    maxzoom: 12,
    tileSize: 256,
  });

  const terrainBeforeId = map.getLayer("landcover") ? "landcover" : undefined;

  map.addLayer(
    {
      id: "terrain-color-relief",
      type: "color-relief",
      source: "terrain-dem",
      paint: {
        "color-relief-color": [
          "interpolate",
          ["linear"],
          ["elevation"],
          0,
          "#5a9e4b",
          300,
          "#7cb86a",
          700,
          "#9cb878",
          1100,
          "#b8b07a",
          1500,
          "#c4b89a",
          2000,
          "#b8b0a0",
          2600,
          "#9a9590",
          3200,
          "#8a8580",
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
      paint: {
        "hillshade-exaggeration": 0.3,
        "hillshade-shadow-color": "#3d4a35",
        "hillshade-highlight-color": "#ffffff",
        "hillshade-accent-color": "#5a6b4a",
        "hillshade-illumination-direction": 315,
      },
    },
    terrainBeforeId,
  );

  reduceLandcoverOpacity(map);

  map.addSource("contour-source", {
    type: "vector",
    tiles: [
      dem.contourProtocolUrl({
        multiplier: 1,
        overzoom: 1,
        thresholds: {
          // levels[0] drives isoline generation spacing — must be the finest interval
          // at each zoom; use layer filters to hide minors where needed.
          11: [100, 100],
          12: [20, 100],
          13: [10, 50],
          14: [10, 50],
          15: [10, 50],
        },
        contourLayer: "contours",
        elevationKey: "ele",
        levelKey: "level",
      }),
    ],
    minzoom: 11,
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
      minzoom: 11,
      filter: [">", ["get", "level"], 0],
      paint: {
        "line-color": "#8b7355",
        "line-opacity": 0.5,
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
      minzoom: 12,
      filter: ["==", ["get", "level"], 0],
      paint: {
        "line-color": "#8b7355",
        "line-opacity": 0.25,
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
      minzoom: 13,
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
        "text-halo-color": "#f4f1ea",
        "text-halo-width": 1,
      },
    },
    beforeId,
  );
}
