import type { RoutePlanResponse, SafetyAssessment, SportType, TerrainPreference, Waypoint } from "./types";

export async function analyzeRoute(path: [number, number][]): Promise<SafetyAssessment> {
  const response = await fetch("/api/route/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Route analysis failed (${response.status}): ${detail}`);
  }

  return response.json();
}

export async function planRoute(
  waypoints: Waypoint[],
  sport: SportType,
  terrain: TerrainPreference,
): Promise<RoutePlanResponse> {
  const response = await fetch("/api/route/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ waypoints, sport, terrain }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Route planning failed (${response.status}): ${detail}`);
  }

  return response.json();
}
