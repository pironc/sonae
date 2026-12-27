import type { DistanceUnit } from "./types";

const KM_TO_MILES = 0.621371;
const M_TO_FEET = 3.28084;

export function formatDistance(km: number, unit: DistanceUnit, approximate = false): string {
  const prefix = approximate ? "~" : "";
  if (unit === "imperial") {
    return `${prefix}${(km * KM_TO_MILES).toFixed(1)} mi`;
  }
  return `${prefix}${km.toFixed(1)} km`;
}

export function formatElevation(meters: number, unit: DistanceUnit): string {
  if (unit === "imperial") {
    return `${Math.round(meters * M_TO_FEET)} ft`;
  }
  return `${Math.round(meters)} m`;
}

export function formatDuration(hours: number, approximate = false): string {
  const prefix = approximate ? "~" : "";
  // Round the total first so 59.5+ min carries into the hour ("2h 0m", not "1h 60m").
  const totalMinutes = Math.round(hours * 60);
  const wholeHours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (wholeHours === 0) return `${prefix}${minutes}m`;
  return `${prefix}${wholeHours}h ${minutes}m`;
}

/** "−3°" (metric, °C) or "27°" (imperial, °F); `withUnit` appends C / F. */
export function formatTemp(celsius: number, unit: DistanceUnit, withUnit = false): string {
  const value = Math.round(unit === "imperial" ? (celsius * 9) / 5 + 32 : celsius);
  // Math.round can yield -0; show a typographic minus for real negatives only.
  const text = value < 0 ? `−${Math.abs(value)}` : `${Math.abs(value)}`;
  return `${text}°${withUnit ? (unit === "imperial" ? "F" : "C") : ""}`;
}

export function formatWind(kmh: number, unit: DistanceUnit): string {
  if (unit === "imperial") return `${Math.round(kmh * KM_TO_MILES)} mph`;
  return `${Math.round(kmh)} km/h`;
}
