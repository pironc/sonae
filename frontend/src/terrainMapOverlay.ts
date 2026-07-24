import type { GeoJSONSource, Map as MaplibreMap } from "maplibre-gl";
import {
  EMPTY_ROUTE,
  pathDistanceKm,
  pathSliceBetweenKm,
  pointAtDistanceKm,
} from "./pathGeometry";
import type { ElevationSample } from "./types";

/** Shared MapLibre layers that mirror TerrainProfile hover / drag-select onto the route. */
export const TERRAIN_HOVER_SOURCE_ID = "sonae-terrain-hover";
export const TERRAIN_HOVER_LAYER = "sonae-terrain-hover-layer";
export const TERRAIN_SELECTION_SOURCE_ID = "sonae-terrain-selection";
export const TERRAIN_SELECTION_HALO_LAYER = "sonae-terrain-selection-halo";
export const TERRAIN_SELECTION_DASH_LAYER = "sonae-terrain-selection-dash";

export type TerrainSelectionRange = { startKm: number; endKm: number };

/** White halo + blue dashes + hover cursor. Call after the route line exists. */
export function addTerrainOverlayLayers(map: MaplibreMap): void {
  if (!map.getSource(TERRAIN_SELECTION_SOURCE_ID)) {
    map.addSource(TERRAIN_SELECTION_SOURCE_ID, {
      type: "geojson",
      data: EMPTY_ROUTE,
    });
  }
  if (!map.getLayer(TERRAIN_SELECTION_HALO_LAYER)) {
    map.addLayer({
      id: TERRAIN_SELECTION_HALO_LAYER,
      type: "line",
      source: TERRAIN_SELECTION_SOURCE_ID,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#ffffff",
        "line-width": 8,
        "line-opacity": 0.95,
      },
    });
  }
  if (!map.getLayer(TERRAIN_SELECTION_DASH_LAYER)) {
    map.addLayer({
      id: TERRAIN_SELECTION_DASH_LAYER,
      type: "line",
      source: TERRAIN_SELECTION_SOURCE_ID,
      layout: { "line-cap": "butt", "line-join": "round" },
      paint: {
        "line-color": "#1b61c9",
        "line-width": 5,
        "line-dasharray": [1.25, 1.25],
      },
    });
  }

  if (!map.getSource(TERRAIN_HOVER_SOURCE_ID)) {
    map.addSource(TERRAIN_HOVER_SOURCE_ID, {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });
  }
  if (!map.getLayer(TERRAIN_HOVER_LAYER)) {
    map.addLayer({
      id: TERRAIN_HOVER_LAYER,
      type: "circle",
      source: TERRAIN_HOVER_SOURCE_ID,
      paint: {
        "circle-radius": 6,
        "circle-color": "#ffffff",
        "circle-stroke-width": 2,
        "circle-stroke-color": "#181d26",
      },
    });
  }
}

/** Map profile distance onto the full path length (profile is downsampled). */
function mapProfileKmToPathKm(
  profileKm: number,
  path: [number, number][],
  profile: ElevationSample[],
): number {
  const profileEnd = profile[profile.length - 1]?.distance_km ?? 0;
  const pathLen = pathDistanceKm(path);
  return profileEnd > 0 ? (profileKm / profileEnd) * pathLen : profileKm;
}

export function syncTerrainHover(
  map: MaplibreMap | null,
  path: [number, number][] | null | undefined,
  profile: ElevationSample[],
  hoverKm: number | null,
): void {
  const source = map?.getSource(TERRAIN_HOVER_SOURCE_ID) as GeoJSONSource | undefined;
  if (!source) return;
  if (hoverKm == null || !path || path.length < 2) {
    source.setData({ type: "FeatureCollection", features: [] });
    return;
  }
  const mappedKm = mapProfileKmToPathKm(hoverKm, path, profile);
  const point = pointAtDistanceKm(path, mappedKm);
  if (!point) {
    source.setData({ type: "FeatureCollection", features: [] });
    return;
  }
  const [lat, lon] = point;
  source.setData({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [lon, lat] },
      },
    ],
  });
}

export function syncTerrainSelection(
  map: MaplibreMap | null,
  path: [number, number][] | null | undefined,
  profile: ElevationSample[],
  range: TerrainSelectionRange | null,
): void {
  const source = map?.getSource(TERRAIN_SELECTION_SOURCE_ID) as GeoJSONSource | undefined;
  if (!source) return;
  if (!range || !path || path.length < 2) {
    source.setData(EMPTY_ROUTE);
    return;
  }
  const profileEnd = profile[profile.length - 1]?.distance_km ?? 0;
  const pathLen = pathDistanceKm(path);
  const scale = profileEnd > 0 ? pathLen / profileEnd : 1;
  const slice = pathSliceBetweenKm(path, range.startKm * scale, range.endKm * scale);
  if (slice.length < 2) {
    source.setData(EMPTY_ROUTE);
    return;
  }
  source.setData({
    type: "Feature",
    properties: {},
    geometry: {
      type: "LineString",
      coordinates: slice.map(([lat, lon]) => [lon, lat]),
    },
  });
}
