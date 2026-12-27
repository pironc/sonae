import { smoothProfile, smoothingSigmaKm } from "../src/profileSmoothing";
import type { ElevationSample } from "../src/types";

/** Quantised DEM-style staircase: flat 70 m runs, then a sudden +10 m jump. */
function staircase(totalKm: number, stepKm = 0.07): ElevationSample[] {
  const out: ElevationSample[] = [];
  for (let d = 0; d <= totalKm + 1e-9; d += 0.01) {
    out.push({ distance_km: +d.toFixed(3), elevation_m: 1100 + Math.floor(d / stepKm) * 10 });
  }
  return out;
}

function maxGradePct(p: ElevationSample[]): number {
  let max = 0;
  for (let i = 1; i < p.length; i++) {
    const run = (p[i].distance_km - p[i - 1].distance_km) * 1000;
    if (run > 0) max = Math.max(max, Math.abs(p[i].elevation_m - p[i - 1].elevation_m) / run);
  }
  return max * 100;
}

describe("smoothProfile", () => {
  test("resamples evenly across the same distance span", () => {
    const raw = staircase(1.8);
    const out = smoothProfile(raw);
    expect(out).toHaveLength(600); // 181 samples, drawn with at least 600 points
    expect(out[0].distance_km).toBeCloseTo(raw[0].distance_km, 6);
    expect(out[out.length - 1].distance_km).toBeCloseTo(raw[raw.length - 1].distance_km, 6);
    const gap = out[1].distance_km - out[0].distance_km;
    for (let i = 2; i < out.length; i++) {
      expect(out[i].distance_km - out[i - 1].distance_km).toBeCloseTo(gap, 9);
    }
  });

  test("removes violent steepness changes from a quantised staircase", () => {
    const raw = staircase(1.8);
    const out = smoothProfile(raw);
    expect(maxGradePct(raw)).toBeGreaterThan(90); // 10 m over 10 m
    // A 10 m jump spread by the 15 m window climbs 10 / (15 × √(2π)) ≈ 27 % at its steepest.
    expect(maxGradePct(out)).toBeLessThan(28);
  });

  test("keeps the overall trend (interior follows a linear climb)", () => {
    const raw: ElevationSample[] = Array.from({ length: 201 }, (_, i) => ({
      distance_km: i * 0.1,
      elevation_m: 1500 + i * 5,
    }));
    const out = smoothProfile(raw);
    const sigma = smoothingSigmaKm(20, raw.length);
    for (const p of out) {
      if (p.distance_km < 3 * sigma || p.distance_km > 20 - 3 * sigma) continue; // edge windows are truncated
      // Within half a metre: a window half a sample wide ripples by about 11 cm on a steady climb.
      expect(p.elevation_m).toBeCloseTo(1500 + p.distance_km * 50, 0);
    }
  });

  test("carries the nearest sample's surface", () => {
    const raw: ElevationSample[] = Array.from({ length: 101 }, (_, i) => ({
      distance_km: i * 0.01,
      elevation_m: 1000,
      surface: i < 50 ? "trail" : "road",
    }));
    const out = smoothProfile(raw, { points: 11 });
    expect(out[0].surface).toBe("trail");
    expect(out[10].surface).toBe("road");
  });

  test("leaves tiny or degenerate profiles untouched", () => {
    const two: ElevationSample[] = [
      { distance_km: 0, elevation_m: 1 },
      { distance_km: 1, elevation_m: 2 },
    ];
    expect(smoothProfile(two)).toBe(two);
    const flat: ElevationSample[] = [0, 0, 0].map((d) => ({ distance_km: d, elevation_m: 5 }));
    expect(smoothProfile(flat)).toBe(flat);
  });

  test("never draws fewer points than the profile has", () => {
    expect(smoothProfile(staircase(9))).toHaveLength(901);
  });

  test("smoothing window is half the sample spacing, from 15 to 100 m", () => {
    expect(smoothingSigmaKm(1, 101)).toBeCloseTo(0.015, 6); // every 10 m: 5 m, raised to 15 m
    expect(smoothingSigmaKm(20, 201)).toBeCloseTo(0.05, 6); // every 100 m: 50 m
    expect(smoothingSigmaKm(200, 201)).toBeCloseTo(0.1, 6); // every 1 km: 500 m, held at 100 m
  });
});
