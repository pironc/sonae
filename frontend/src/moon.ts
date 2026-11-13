/** Moon phase from the date alone (no API).
 *
 * ponytail: mean synodic month from a reference new moon — good to about half
 * a day, plenty for "how bright is the night". Use an ephemeris if rise / set
 * times are ever needed. */
const SYNODIC_DAYS = 29.530588853;
const REFERENCE_NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);

export const MOON_PHASES = [
  "new",
  "waxingCrescent",
  "firstQuarter",
  "waxingGibbous",
  "full",
  "waningGibbous",
  "lastQuarter",
  "waningCrescent",
] as const;

export function moonPhase(date: Date): { phase: (typeof MOON_PHASES)[number]; lit: number } {
  const days = (date.getTime() - REFERENCE_NEW_MOON_MS) / 86_400_000;
  const cycle = (((days % SYNODIC_DAYS) + SYNODIC_DAYS) % SYNODIC_DAYS) / SYNODIC_DAYS;
  return {
    phase: MOON_PHASES[Math.floor(cycle * 8 + 0.5) % 8],
    lit: (1 - Math.cos(2 * Math.PI * cycle)) / 2,
  };
}
