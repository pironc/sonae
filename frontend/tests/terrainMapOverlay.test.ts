import { EMPTY_ROUTE, pathDistanceKm } from "../src/pathGeometry";
import {
  TERRAIN_HOVER_LAYER,
  TERRAIN_HOVER_SOURCE_ID,
  TERRAIN_SELECTION_DASH_LAYER,
  TERRAIN_SELECTION_HALO_LAYER,
  TERRAIN_SELECTION_SOURCE_ID,
  addTerrainOverlayLayers,
  syncTerrainHover,
  syncTerrainSelection,
} from "../src/terrainMapOverlay";
import type { ElevationSample } from "../src/types";
import { createFakeMap } from "./fakeMap";

type LatLon = [number, number];

// Equator, 0 -> 2 degrees of longitude.
const PATH: LatLon[] = [
  [0, 0],
  [0, 1],
  [0, 2],
];
const PATH_KM = pathDistanceKm(PATH);

// The terrain profile is downsampled and its distances need not match the
// path's haversine length — here it claims 10 km for the whole route.
const PROFILE: ElevationSample[] = [
  { distance_km: 0, elevation_m: 1000 },
  { distance_km: 5, elevation_m: 1500 },
  { distance_km: 10, elevation_m: 1200 },
];

function ready() {
  const fake = createFakeMap();
  addTerrainOverlayLayers(fake.map);
  return fake;
}

describe("addTerrainOverlayLayers", () => {
  it("adds both sources and all three layers, halo under dashes", () => {
    const fake = ready();
    expect([...fake.sources.keys()].sort()).toEqual(
      [TERRAIN_HOVER_SOURCE_ID, TERRAIN_SELECTION_SOURCE_ID].sort(),
    );
    expect(fake.layers.map((l) => l.id)).toEqual([
      TERRAIN_SELECTION_HALO_LAYER,
      TERRAIN_SELECTION_DASH_LAYER,
      TERRAIN_HOVER_LAYER,
    ]);
    expect(fake.layers[2].source).toBe(TERRAIN_HOVER_SOURCE_ID);
  });

  it("is idempotent (safe to call again after a style reload)", () => {
    const fake = ready();
    expect(() => addTerrainOverlayLayers(fake.map)).not.toThrow();
    expect(fake.api.addSource).toHaveBeenCalledTimes(2);
    expect(fake.api.addLayer).toHaveBeenCalledTimes(3);
  });
});

describe("syncTerrainHover", () => {
  it("is a no-op without a map or before the overlay exists", () => {
    expect(() => syncTerrainHover(null, PATH, PROFILE, 1)).not.toThrow();
    const bare = createFakeMap();
    expect(() => syncTerrainHover(bare.map, PATH, PROFILE, 1)).not.toThrow();
  });

  it.each([
    ["no hover", PATH, null],
    ["no path", null, 3],
    ["single-point path", [[0, 0]] as LatLon[], 3],
  ])("clears the marker with %s", (_label, path, hoverKm) => {
    const fake = ready();
    syncTerrainHover(fake.map, path, PROFILE, hoverKm);
    expect(fake.lastData(TERRAIN_HOVER_SOURCE_ID)).toEqual({
      type: "FeatureCollection",
      features: [],
    });
  });

  it("rescales profile km onto the path and emits a [lon, lat] point", () => {
    const fake = ready();
    // Halfway through the 10 km profile -> halfway along the 2-degree path.
    syncTerrainHover(fake.map, PATH, PROFILE, 5);
    const fc = fake.lastData(TERRAIN_HOVER_SOURCE_ID) as GeoJSON.FeatureCollection<GeoJSON.Point>;
    expect(fc.features).toHaveLength(1);
    const [lon, lat] = fc.features[0].geometry.coordinates;
    expect(lon).toBeCloseTo(1, 6);
    expect(lat).toBeCloseTo(0, 9);
  });

  it("uses GeoJSON [lon, lat] order for off-equator paths", () => {
    const fake = ready();
    const alpine: LatLon[] = [
      [45.8, 6.8],
      [45.9, 6.9],
    ];
    syncTerrainHover(fake.map, alpine, [], 0);
    const fc = fake.lastData(TERRAIN_HOVER_SOURCE_ID) as GeoJSON.FeatureCollection<GeoJSON.Point>;
    expect(fc.features[0].geometry.coordinates).toEqual([6.8, 45.8]);
  });

  it("falls back to raw km when the profile is empty", () => {
    const fake = ready();
    syncTerrainHover(fake.map, PATH, [], PATH_KM / 4);
    const fc = fake.lastData(TERRAIN_HOVER_SOURCE_ID) as GeoJSON.FeatureCollection<GeoJSON.Point>;
    expect(fc.features[0].geometry.coordinates[0]).toBeCloseTo(0.5, 6);
  });

  it("clamps hover beyond the profile end to the route end", () => {
    const fake = ready();
    syncTerrainHover(fake.map, PATH, PROFILE, 50);
    const fc = fake.lastData(TERRAIN_HOVER_SOURCE_ID) as GeoJSON.FeatureCollection<GeoJSON.Point>;
    expect(fc.features[0].geometry.coordinates).toEqual([2, 0]);
  });
});

describe("syncTerrainSelection", () => {
  it("is a no-op without a map", () => {
    expect(() => syncTerrainSelection(null, PATH, PROFILE, { startKm: 0, endKm: 1 })).not.toThrow();
  });

  it.each([
    ["no range", PATH, null],
    ["no path", undefined, { startKm: 0, endKm: 5 }],
  ])("clears the selection with %s", (_label, path, range) => {
    const fake = ready();
    syncTerrainSelection(fake.map, path, PROFILE, range);
    expect(fake.lastData(TERRAIN_SELECTION_SOURCE_ID)).toBe(EMPTY_ROUTE);
  });

  it("draws the rescaled slice as a [lon, lat] LineString", () => {
    const fake = ready();
    // 2.5..7.5 of a 10 km profile -> 0.5..1.5 degrees along the path.
    syncTerrainSelection(fake.map, PATH, PROFILE, { startKm: 2.5, endKm: 7.5 });
    const f = fake.lastData(TERRAIN_SELECTION_SOURCE_ID) as GeoJSON.Feature<GeoJSON.LineString>;
    expect(f.geometry.type).toBe("LineString");
    const lons = f.geometry.coordinates.map(([lon]) => Number(lon.toFixed(6)));
    expect(lons).toEqual([0.5, 1, 1.5]);
    f.geometry.coordinates.forEach(([, lat]) => expect(lat).toBeCloseTo(0, 9));
  });

  it("accepts a range dragged right-to-left", () => {
    const a = ready();
    const b = ready();
    syncTerrainSelection(a.map, PATH, PROFILE, { startKm: 7.5, endKm: 2.5 });
    syncTerrainSelection(b.map, PATH, PROFILE, { startKm: 2.5, endKm: 7.5 });
    expect(a.lastData(TERRAIN_SELECTION_SOURCE_ID)).toEqual(
      b.lastData(TERRAIN_SELECTION_SOURCE_ID),
    );
  });
});
