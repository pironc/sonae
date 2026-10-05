import {
  WAYPOINTS_DOTS_LAYER,
  WAYPOINTS_SOURCE_ID,
  WAYPOINT_END_ICON_ID,
  WAYPOINT_END_LAYER,
  WAYPOINT_HIT_LAYERS,
  WAYPOINT_VIA_ICON_ID,
  WAYPOINT_VIA_LAYER,
  addWaypointMarkerLayers,
  savedWaypointsGeoJSON,
} from "../src/waypointMarkers";
import { createFakeMap } from "./fakeMap";

describe("savedWaypointsGeoJSON", () => {
  const roles = (n: number) =>
    savedWaypointsGeoJSON(Array.from({ length: n }, (_, i) => ({ lat: i, lon: i }))).features.map(
      (f) => f.properties?.role,
    );

  it("returns an empty collection for no waypoints", () => {
    expect(savedWaypointsGeoJSON([])).toEqual({ type: "FeatureCollection", features: [] });
  });

  it("styles a lone pin as the start", () => {
    expect(roles(1)).toEqual(["start"]);
  });

  it("assigns start / via / end roles by position", () => {
    expect(roles(2)).toEqual(["start", "end"]);
    expect(roles(4)).toEqual(["start", "via", "via", "end"]);
  });

  it("converts {lat, lon} to GeoJSON [lon, lat]", () => {
    const fc = savedWaypointsGeoJSON([{ lat: 45.83, lon: 6.86 }]);
    expect(fc.features[0].geometry).toEqual({ type: "Point", coordinates: [6.86, 45.83] });
  });
});

describe("addWaypointMarkerLayers", () => {
  // Pre-register the icons so the canvas-based icon builders are not needed.
  function withIcons() {
    const fake = createFakeMap();
    fake.images.add(WAYPOINT_VIA_ICON_ID);
    fake.images.add(WAYPOINT_END_ICON_ID);
    return fake;
  }

  it("adds one layer per role, filtered on the `role` property", () => {
    const fake = withIcons();
    addWaypointMarkerLayers(fake.map);
    expect(fake.layers.map((l) => [l.id, l.source, l.filter])).toEqual([
      [WAYPOINTS_DOTS_LAYER, WAYPOINTS_SOURCE_ID, ["==", ["get", "role"], "start"]],
      [WAYPOINT_VIA_LAYER, WAYPOINTS_SOURCE_ID, ["==", ["get", "role"], "via"]],
      [WAYPOINT_END_LAYER, WAYPOINTS_SOURCE_ID, ["==", ["get", "role"], "end"]],
    ]);
    expect(fake.api.addImage).not.toHaveBeenCalled();
  });

  it("wires symbol layers to the registered icons", () => {
    const fake = withIcons();
    addWaypointMarkerLayers(fake.map);
    const layout = (id: string) =>
      (fake.layers.find((l) => l.id === id)?.layout as Record<string, unknown>)["icon-image"];
    expect(layout(WAYPOINT_VIA_LAYER)).toBe(WAYPOINT_VIA_ICON_ID);
    expect(layout(WAYPOINT_END_LAYER)).toBe(WAYPOINT_END_ICON_ID);
  });

  it("honours a custom source id", () => {
    const fake = withIcons();
    addWaypointMarkerLayers(fake.map, "saved-route-waypoints");
    expect(new Set(fake.layers.map((l) => l.source))).toEqual(new Set(["saved-route-waypoints"]));
  });

  it("is idempotent", () => {
    const fake = withIcons();
    addWaypointMarkerLayers(fake.map);
    expect(() => addWaypointMarkerLayers(fake.map)).not.toThrow();
    expect(fake.layers).toHaveLength(3);
  });

  it("exposes every marker layer as a hit-test target", () => {
    expect(WAYPOINT_HIT_LAYERS).toEqual([WAYPOINTS_DOTS_LAYER, WAYPOINT_VIA_LAYER, WAYPOINT_END_LAYER]);
  });
});
