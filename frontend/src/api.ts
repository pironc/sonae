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

// --- Auth ---
// All auth calls send credentials so the session cookie rides along (needed
// once the app and API live on different subdomains).

export interface AuthUser {
  id: string;
  email: string;
  display_name: string | null;
  google_linked?: boolean;
  has_password?: boolean;
  google_oauth_enabled?: boolean;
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

export async function apiRegister(
  email: string,
  password: string,
  displayName?: string,
): Promise<AuthUser> {
  const response = await fetch("/api/auth/register", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, display_name: displayName ?? null }),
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

/** Starts an email change: the backend emails a confirmation link to the new
 *  address. The email only changes once that link is opened (apiVerifyEmailChange). */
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
