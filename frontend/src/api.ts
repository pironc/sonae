import type {
  ChatMessage,
  ElevationPreference,
  ElevationSample,
  GearCheck,
  GearItem,
  GearItemInput,
  RouteChatResponse,
  RouteInsights,
  RoutePois,
  RoutePlanResponse,
  RouteVisibility,
  SaveRouteRequest,
  SavedRouteDetail,
  SavedRouteSummary,
  SavedRouteWaypoint,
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
  surfacePreference: SurfacePreference,
  elevationPreference: ElevationPreference,
  signal?: AbortSignal,
): Promise<RoutePlanResponse> {
  const response = await fetch("/api/route/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      waypoints,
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

// --- Saved routes ---
// Session-cookie protected; credentials must ride along like the auth calls.

export async function saveRoute(payload: SaveRouteRequest): Promise<SavedRouteDetail> {
  const response = await fetch("/api/routes", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) await throwForStatus(response, "Save route");
  invalidateRoutesCache();
  return response.json();
}

// One-shot cache fed by prefetchSavedRoutes() (e.g. on hover over "My routes").
// `_routesGeneration` is bumped whenever the cache is invalidated or an
// in-flight prefetch is claimed by listSavedRoutes(), so a prefetch that
// resolves afterwards can never write a stale (or already-served) list.
let _routesCache: SavedRouteSummary[] | null = null;
let _routesInflight: Promise<SavedRouteSummary[]> | null = null;
let _routesGeneration = 0;

async function _fetchRoutes(): Promise<SavedRouteSummary[]> {
  const response = await fetch("/api/routes", { credentials: "include" });
  if (!response.ok) await throwForStatus(response, "List routes");
  return response.json();
}

export function prefetchSavedRoutes(): void {
  if (_routesCache || _routesInflight) return;
  const generation = _routesGeneration;
  const request = _fetchRoutes();
  _routesInflight = request;
  request
    .then((r) => {
      if (generation === _routesGeneration) _routesCache = r;
    })
    .catch(() => {})
    .finally(() => {
      if (_routesInflight === request) _routesInflight = null;
    });
}

function invalidateRoutesCache(): void {
  _routesGeneration += 1;
  _routesCache = null;
  _routesInflight = null;
}

export async function listSavedRoutes(): Promise<SavedRouteSummary[]> {
  if (_routesCache) {
    const r = _routesCache;
    _routesCache = null; // serve once, re-fetch next time
    return r;
  }
  if (_routesInflight) {
    // Reuse the in-flight prefetch instead of firing a duplicate request, and
    // claim it so it is served once rather than also landing in the cache.
    const request = _routesInflight;
    _routesInflight = null;
    _routesGeneration += 1;
    try {
      return await request;
    } catch {
      return _fetchRoutes();
    }
  }
  return _fetchRoutes();
}

export async function getSavedRoute(hash: string): Promise<SavedRouteDetail> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}`, {
    credentials: "include",
  });
  if (!response.ok) await throwForStatus(response, "Load route");
  return response.json();
}

export async function deleteSavedRoute(hash: string): Promise<void> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}`, {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) await throwForStatus(response, "Delete route");
  invalidateRoutesCache();
}

export async function updateSavedRoute(
  hash: string,
  patch: {
    title?: string | null;
    description?: string | null;
    visibility?: RouteVisibility;
    is_favourite?: boolean;
    path?: [number, number][];
    geometry?: GeoJSON.Feature<GeoJSON.LineString>;
    distance_km?: number;
    duration_hours?: number | null;
    elevation_gain_m?: number | null;
    elevation_loss_m?: number | null;
    elevation_profile?: ElevationSample[];
    waypoints?: SavedRouteWaypoint[];
    planned_start?: string | null;
    planned_end?: string | null;
  },
): Promise<SavedRouteDetail> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) await throwForStatus(response, "Update route");
  invalidateRoutesCache();
  return response.json();
}

/** Share a route with a Sonae user by email. `user_not_found` (404) means no
 *  account owns that address; `cannot_share_with_self` (400) is self-sharing. */
export async function shareSavedRoute(hash: string, email: string): Promise<SavedRouteDetail> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}/share`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) {
    const code = await detailCode(response);
    throw new Error(code);
  }
  return response.json();
}

export async function unshareSavedRoute(hash: string, email: string): Promise<SavedRouteDetail> {
  const response = await fetch(
    `/api/routes/${encodeURIComponent(hash)}/share?email=${encodeURIComponent(email)}`,
    { method: "DELETE", credentials: "include" },
  );
  if (!response.ok) await throwForStatus(response, "Remove member");
  return response.json();
}

// --- Route insights + gear ---

/** The forecast stored on the route (taken once per route + dates).
 *  `refresh` asks for a new one (owner only; ignored for other viewers). */
export async function getRouteInsights(hash: string, refresh = false): Promise<RouteInsights> {
  const response = await fetch(
    `/api/routes/${encodeURIComponent(hash)}/insights${refresh ? "?refresh=true" : ""}`,
    { credentials: "include" },
  );
  if (!response.ok) await throwForStatus(response, "Route insights");
  return response.json();
}

/** Huts, shelters and water near the line (OSM lookup; can take a while). */
export async function getRoutePois(hash: string): Promise<RoutePois> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}/pois`, {
    credentials: "include",
  });
  if (!response.ok) await throwForStatus(response, "Route places");
  return response.json();
}

/** The signed-in viewer's gear against this route's forecast (LLM call). */
export async function checkRouteGear(hash: string): Promise<GearCheck> {
  const response = await fetch(`/api/routes/${encodeURIComponent(hash)}/gear-check`, {
    method: "POST",
    credentials: "include",
  });
  if (!response.ok) await throwForStatus(response, "Gear check");
  return response.json();
}

async function gearRequest<T>(path: string, method: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/gear${path}`, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // Machine-readable `detail` (gear_limit, gear_parse_failed, …) for friendly copy.
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.status === 204 ? (undefined as T) : response.json();
}

export const listGear = () => gearRequest<GearItem[]>("", "GET");
export const createGear = (item: GearItemInput) => gearRequest<GearItem>("", "POST", item);
export const updateGear = (id: string, item: GearItemInput) =>
  gearRequest<GearItem>(`/${encodeURIComponent(id)}`, "PUT", item);
export const deleteGear = (id: string) =>
  gearRequest<void>(`/${encodeURIComponent(id)}`, "DELETE");
/** Free-text entry: the backend structures the description and saves the items. */
export const parseGear = (text: string) => gearRequest<GearItem[]>("/parse", "POST", { text });

// --- Auth ---
// All auth calls send credentials so the session cookie rides along (needed
// once the app and API live on different subdomains).

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  avatar_color: string | null;
  has_avatar: boolean;
  units_pref?: "metric" | "imperial";
  language_pref?: "en" | "zh" | "fr" | "es" | "ru";
  google_linked?: boolean;
  has_password?: boolean;
  google_oauth_enabled?: boolean;
  /** True when the account email is in ADMIN_EMAILS. */
  is_admin?: boolean;
}

/** Carries the backend's machine-readable `detail` code (e.g. "account_exists",
 *  "invalid_credentials") so pages can map it to friendly copy. */
export class AuthError extends Error {
  code: string;
  status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = "AuthError";
    this.code = code;
    this.status = status;
  }
}

async function detailCode(response: Response): Promise<string> {
  try {
    const data = await response.json();
    if (typeof data?.detail === "string") return data.detail;
  } catch {
    /* non-JSON body */
  }
  return `http_${response.status}`;
}

export async function apiMe(): Promise<AuthUser | null> {
  const response = await fetch("/api/auth/me", { credentials: "include" });
  if (response.status === 401) return null;
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiRegister(email: string, password: string): Promise<AuthUser> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiLogin(email: string, password: string): Promise<AuthUser> {
  const response = await fetch("/api/auth/login", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiLogout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
}

export async function apiUpdateName(displayName: string): Promise<AuthUser> {
  const response = await fetch("/api/auth/profile", {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ display_name: displayName }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiUpdateUnits(
  unitsPref: "metric" | "imperial",
): Promise<AuthUser> {
  const response = await fetch("/api/auth/units", {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ units_pref: unitsPref }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiUpdateLanguage(
  languagePref: "en" | "zh" | "fr" | "es" | "ru",
): Promise<AuthUser> {
  const response = await fetch("/api/auth/language", {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ language_pref: languagePref }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiSetPassword(
  password: string,
  currentPassword?: string | null,
): Promise<AuthUser> {
  const response = await fetch("/api/auth/password", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      password,
      current_password: currentPassword ?? null,
    }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export interface EmailChangeResult {
  status: string;
  email: string;
  email_sent: boolean;
}

/** Starts an email change (requires the current password): the backend emails a
 *  confirmation link to the new address, and the email only changes once that
 *  link is opened (apiVerifyEmailChange). */
export async function apiChangeEmail(
  email: string,
  currentPassword: string,
): Promise<EmailChangeResult> {
  const response = await fetch("/api/auth/email", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, current_password: currentPassword }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

/** Redeems the email-change confirmation link (no session required). */
export async function apiVerifyEmailChange(
  token: string,
): Promise<{ status: string; email: string }> {
  const response = await fetch("/api/auth/email/verify", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

/** Step-up gate for linking Google: verifies the current password and returns a
 *  short-lived token the popup hands to /google/login. */
export async function apiGoogleLinkStart(currentPassword: string): Promise<{ token: string }> {
  const response = await fetch("/api/auth/google/link/start", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: currentPassword }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiUnlinkGoogle(currentPassword: string): Promise<AuthUser> {
  const response = await fetch("/api/auth/google/unlink", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ current_password: currentPassword }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

// --- Admin ---

export interface AdminStats {
  users: number;
  routes: number;
  route_permissions: number;
  sessions: number;
}

export interface AdminWipeResult {
  status: string;
  deleted_users: number;
  deleted_routes: number;
  deleted_sessions: number;
}

export async function apiAdminStats(): Promise<AdminStats> {
  const response = await fetch("/api/admin/stats", { credentials: "include" });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiAdminWipe(password: string): Promise<AdminWipeResult> {
  const response = await fetch("/api/admin/wipe", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiUploadAvatar(file: File): Promise<AuthUser> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch("/api/auth/avatar", {
    method: "PUT",
    credentials: "include",
    body: form,
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}

export async function apiDeleteAvatar(): Promise<AuthUser> {
  const response = await fetch("/api/auth/avatar", {
    method: "DELETE",
    credentials: "include",
  });
  if (!response.ok) throw new AuthError(await detailCode(response), response.status);
  return response.json();
}
