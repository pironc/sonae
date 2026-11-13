import type { ElevationSample } from "./types";

// Display-only smoothing for the elevation profile chart. Raw DEM samples are
// quantised (flat steps then sudden jumps). We Gaussian-smooth elevation over
// distance just enough to hide that, then resample evenly so hover
// interpolation stays on the curve. Gain/loss stats keep using the raw profile.

/** Smoothing window (Gaussian sigma) follows the sample spacing, not the route
 *  length: about half a sample either side, 15–100 m. A detailed profile keeps
 *  its ridges and notches; a coarse one is drawn nearly as sampled instead of
 *  being blurred into a single hump. */
export function smoothingSigmaKm(totalKm: number, samples: number): number {
  const spacingKm = totalKm / Math.max(1, samples - 1);
  return Math.min(0.1, Math.max(0.015, spacingKm * 0.5));
}

export function smoothProfile(
  profile: ElevationSample[],
  { points, sigmaKm }: { points?: number; sigmaKm?: number } = {},
): ElevationSample[] {
  if (profile.length < 3) return profile;
  const start = profile[0].distance_km;
  const end = profile[profile.length - 1].distance_km;
  const span = end - start;
  if (!(span > 0)) return profile;
  const sigma = sigmaKm ?? smoothingSigmaKm(span, profile.length);
  const reach = sigma * 3; // weights beyond 3σ are negligible
  // Never fewer output points than the profile has: resampling must not
  // throw away detail the samples carry.
  const n = Math.max(2, points ?? Math.max(600, profile.length));

  const out: ElevationSample[] = [];
  let lo = 0; // first raw index inside the window (monotone two-pointer)
  let near = 0; // raw index nearest the output distance (for `surface`)
  for (let k = 0; k < n; k++) {
    const d = start + (span * k) / (n - 1);
    while (lo < profile.length - 1 && profile[lo].distance_km < d - reach) lo++;
    let wSum = 0;
    let eSum = 0;
    for (let i = lo; i < profile.length && profile[i].distance_km <= d + reach; i++) {
      const dx = (profile[i].distance_km - d) / sigma;
      const w = Math.exp(-0.5 * dx * dx);
      wSum += w;
      eSum += w * profile[i].elevation_m;
    }
    while (
      near < profile.length - 1 &&
      Math.abs(profile[near + 1].distance_km - d) <= Math.abs(profile[near].distance_km - d)
    ) {
      near++;
    }
    out.push({
      distance_km: d,
      // Sparse profiles can leave a window empty — fall back to the nearest sample.
      elevation_m: wSum > 0 ? eSum / wSum : profile[near].elevation_m,
      surface: profile[near].surface,
    });
  }
  return out;
}
