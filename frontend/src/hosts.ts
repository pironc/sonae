// Landing (route.com) vs app (app.route.com) split. The same bundle is served
// on both hosts; we branch on the hostname. Deriving everything from
// window.location means it works for any domain and for the local lvh.me
// equivalents with zero hard-coding.

const APP_PREFIX = "app.";

/** True on the app subdomain (app.route.com / app.lvh.me). */
export function isAppHost(): boolean {
  return window.location.hostname.startsWith(APP_PREFIX);
}

/** Origin of the app subdomain, preserving protocol + port. */
export function appOrigin(): string {
  const { protocol, hostname, port } = window.location;
  const host = hostname.startsWith(APP_PREFIX) ? hostname : APP_PREFIX + hostname;
  return `${protocol}//${host}${port ? `:${port}` : ""}`;
}

/** Origin of the landing (root) domain, preserving protocol + port. */
export function landingOrigin(): string {
  const { protocol, hostname, port } = window.location;
  const host = hostname.startsWith(APP_PREFIX) ? hostname.slice(APP_PREFIX.length) : hostname;
  return `${protocol}//${host}${port ? `:${port}` : ""}`;
}

/** Reads the non-HttpOnly presence hint the backend sets beside the session, so
 *  the static landing can choose a link target synchronously (no round-trip).
 *  The real session is always re-verified by the app's gate — a stale hint at
 *  worst costs one redirect, never access. */
export function hasAuthHint(): boolean {
  return document.cookie.split("; ").includes("talos_auth=1");
}
