import {
  EMPTY_ROUTE,
  haversineKm,
  pathDistanceKm,
  pathSliceBetweenKm,
  pointAtDistanceKm,
} from "../src/pathGeometry";

type LatLon = [number, number];

// One degree of arc on the sphere used by the module (R = 6371.0088 km).
const KM_PER_DEG = (2 * Math.PI * 6371.0088) / 360;

describe("haversineKm", () => {
  it("is zero for identical points", () => {
    expect(haversineKm([45.83, 6.86], [45.83, 6.86])).toBe(0);
  });

  it("measures one degree of latitude / equatorial longitude", () => {
    expect(haversineKm([0, 0], [1, 0])).toBeCloseTo(KM_PER_DEG, 6);
    expect(haversineKm([0, 0], [0, 1])).toBeCloseTo(KM_PER_DEG, 6);
  });

  it("is symmetric", () => {
    const a: LatLon = [48.8566, 2.3522];
    const b: LatLon = [51.5074, -0.1278];
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 9);
  });

  it("matches a known real-world distance (Paris -> London ~344 km)", () => {
    const d = haversineKm([48.8566, 2.3522], [51.5074, -0.1278]);
    expect(d).toBeGreaterThan(342);
    expect(d).toBeLessThan(345);
  });

  it("treats the input as [lat, lon] (longitude shrinks with latitude)", () => {
    // 1 deg of longitude at 60N is half of 1 deg at the equator.
    expect(haversineKm([60, 0], [60, 1])).toBeCloseTo(KM_PER_DEG / 2, 1);
  });

  it("handles antipodal points without NaN", () => {
    expect(haversineKm([0, 0], [0, 180])).toBeCloseTo(Math.PI * 6371.0088, 3);
  });
});

describe("pathDistanceKm", () => {
  it("is zero for empty and single-point paths", () => {
    expect(pathDistanceKm([])).toBe(0);
    expect(pathDistanceKm([[45, 6]])).toBe(0);
  });

  it("sums every segment", () => {
    const path: LatLon[] = [
      [0, 0],
      [0, 1],
      [1, 1],
    ];
    expect(pathDistanceKm(path)).toBeCloseTo(
      haversineKm(path[0], path[1]) + haversineKm(path[1], path[2]),
      9,
    );
  });

  it("ignores duplicate consecutive points", () => {
    expect(pathDistanceKm([[0, 0], [0, 0], [0, 1]])).toBeCloseTo(KM_PER_DEG, 6);
  });
});

describe("pointAtDistanceKm", () => {
  const equator: LatLon[] = [
    [0, 0],
    [0, 1],
    [0, 2],
  ];

  it("returns null for an empty path", () => {
    expect(pointAtDistanceKm([], 1)).toBeNull();
  });

  it("returns the only point of a single-point path", () => {
    expect(pointAtDistanceKm([[45, 6]], 10)).toEqual([45, 6]);
  });

  it("clamps to the start for zero / negative distance", () => {
    expect(pointAtDistanceKm(equator, 0)).toEqual([0, 0]);
    expect(pointAtDistanceKm(equator, -5)).toEqual([0, 0]);
  });

  it("clamps to the end past the path length", () => {
    expect(pointAtDistanceKm(equator, 10_000)).toEqual([0, 2]);
  });

  it("interpolates within the first and later segments", () => {
    const mid = pointAtDistanceKm(equator, KM_PER_DEG / 2)!;
    expect(mid[0]).toBeCloseTo(0, 9);
    expect(mid[1]).toBeCloseTo(0.5, 6);

    const later = pointAtDistanceKm(equator, KM_PER_DEG * 1.25)!;
    expect(later[1]).toBeCloseTo(1.25, 6);
  });

  it("lands exactly on an interior vertex", () => {
    const p = pointAtDistanceKm(equator, KM_PER_DEG)!;
    expect(p[1]).toBeCloseTo(1, 6);
  });

  it("skips zero-length segments instead of dividing by zero", () => {
    const withDup: LatLon[] = [
      [0, 0],
      [0, 0],
      [0, 1],
    ];
    const p = pointAtDistanceKm(withDup, KM_PER_DEG / 4)!;
    expect(Number.isNaN(p[0])).toBe(false);
    expect(p[1]).toBeCloseTo(0.25, 6);
  });
});

describe("pathSliceBetweenKm", () => {
  const path: LatLon[] = [
    [0, 0],
    [0, 1],
    [0, 2],
    [0, 3],
  ];

  it("returns [] for paths with fewer than two points", () => {
    expect(pathSliceBetweenKm([], 0, 1)).toEqual([]);
    expect(pathSliceBetweenKm([[0, 0]], 0, 1)).toEqual([]);
  });

  it("returns the whole path for the full range", () => {
    const slice = pathSliceBetweenKm(path, 0, pathDistanceKm(path));
    expect(slice).toHaveLength(4);
    slice.forEach((pt, i) => {
      expect(pt[0]).toBeCloseTo(path[i][0], 6);
      expect(pt[1]).toBeCloseTo(path[i][1], 6);
    });
  });

  it("interpolates the ends and keeps interior vertices strictly inside the range", () => {
    const slice = pathSliceBetweenKm(path, KM_PER_DEG * 0.5, KM_PER_DEG * 2.5);
    expect(slice.map(([, lon]) => Number(lon.toFixed(6)))).toEqual([0.5, 1, 2, 2.5]);
  });

  it("does not include any vertex when the range sits inside one segment", () => {
    const slice = pathSliceBetweenKm(path, KM_PER_DEG * 1.2, KM_PER_DEG * 1.8);
    expect(slice.map(([, lon]) => Number(lon.toFixed(6)))).toEqual([1.2, 1.8]);
  });

  it("is order-insensitive (start > end)", () => {
    const a = pathSliceBetweenKm(path, KM_PER_DEG * 2.5, KM_PER_DEG * 0.5);
    const b = pathSliceBetweenKm(path, KM_PER_DEG * 0.5, KM_PER_DEG * 2.5);
    expect(a).toEqual(b);
  });

  it("does not duplicate a vertex that coincides with a range boundary", () => {
    const slice = pathSliceBetweenKm(path, KM_PER_DEG, KM_PER_DEG * 2);
    expect(slice).toHaveLength(2);
    expect(slice[0][1]).toBeCloseTo(1, 6);
    expect(slice[1][1]).toBeCloseTo(2, 6);
  });

  it("drops duplicate points from the input path", () => {
    const dup: LatLon[] = [
      [0, 0],
      [0, 1],
      [0, 1],
      [0, 2],
    ];
    const slice = pathSliceBetweenKm(dup, 0, pathDistanceKm(dup));
    expect(slice.map(([, lon]) => Number(lon.toFixed(6)))).toEqual([0, 1, 2]);
  });

  it("returns a degenerate 2-point line for a zero-width range", () => {
    const slice = pathSliceBetweenKm(path, KM_PER_DEG * 1.5, KM_PER_DEG * 1.5);
    expect(slice).toHaveLength(2);
    expect(slice[0]).toEqual(slice[1]);
  });
});

describe("EMPTY_ROUTE", () => {
  it("is an empty GeoJSON LineString feature", () => {
    expect(EMPTY_ROUTE).toEqual({
      type: "Feature",
      properties: {},
      geometry: { type: "LineString", coordinates: [] },
    });
  });
});
