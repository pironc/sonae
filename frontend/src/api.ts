import type {
  ChatMessage,
  ElevationPreference,
  PathPreference,
  RouteChatResponse,
  RoutePlanResponse,
  SportType,
  SurfacePreference,
  Waypoint,
} from "./types";

async function throwForStatus(response: Response, action: string): Promise<never> {
  if (response.status === 429) {
    throw new Error("Too many requests right now -- please wait a few seconds and try again.");
  }
  const detail = await response.text();
  throw new Error(`${action} failed (${response.status}): ${detail}`);
}

export async function sendChatMessage(
  path: [number, number][] | null,
  sport: SportType,
  plannedStart: string | null,
  plannedEnd: string | null,
  messages: ChatMessage[],
  selectedApproachId: string | null = null,
): Promise<RouteChatResponse> {
  const response = await fetch("/api/route/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: path ?? [],
      sport,
      planned_start: plannedStart,
      planned_end: plannedEnd,
      messages,
      selected_approach_id: selectedApproachId,
    }),
  });

  if (!response.ok) {
    await throwForStatus(response, "Route chat");
  }

  return response.json();
}

export async function planRoute(
  waypoints: Waypoint[],
  sport: SportType,
  pathPreference: PathPreference,
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  signal?: AbortSignal,
): Promise<RoutePlanResponse> {
  const response = await fetch("/api/route/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      waypoints,
      sport,
      path_preference: pathPreference,
      surface_preference: surfacePreference,
      elevation_preference: elevationPreference,
    }),
    signal,
  });

  if (!response.ok) {
    await throwForStatus(response, "Route planning");
  }

  return response.json();
}
