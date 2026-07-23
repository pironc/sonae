import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { listSavedRoutes } from "./api";
import RouteCard from "./RouteCard";
import { useUnits } from "./auth/useUnits";
import type { SavedRouteDetail, SavedRouteSummary } from "./types";

type LoadState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; routes: SavedRouteSummary[] };

/** Strava-style My Routes grid at `/routes` — cards open the view page. */
export default function MyRoutesPage() {
  const { pathname } = useLocation();
  const unit = useUnits();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");

  const reload = useCallback(() => {
    setRefreshing(true);
    listSavedRoutes()
      .then((routes) => setState({ status: "ready", routes }))
      .catch((err) => {
        console.error(err);
        setState({ status: "error" });
      })
      .finally(() => setRefreshing(false));
  }, []);

  // Load on mount and whenever this pane is shown again (e.g. after a save).
  useEffect(() => {
    if (pathname === "/routes" || pathname.startsWith("/routes/")) {
      setState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
      reload();
    }
  }, [pathname, reload]);

  // ⌥R / Alt+R refreshes the list without a full page reload.
  useEffect(() => {
    const onRoutes = pathname === "/routes" || pathname.startsWith("/routes/");
    if (!onRoutes) return;
    function onKey(event: KeyboardEvent) {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key !== "r" && event.key !== "R") return;
      if (event.repeat || event.isComposing) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      if (!refreshing) reload();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pathname, reload, refreshing]);

  const routes = state.status === "ready" ? state.routes : [];
  const filtered = query.trim()
    ? routes.filter((r) =>
        (r.title || "Untitled route").toLowerCase().includes(query.trim().toLowerCase()),
      )
    : routes;

  const listBusy = state.status === "loading" || refreshing;

  function handleDeleted(hash: string) {
    setState((prev) =>
      prev.status === "ready"
        ? { status: "ready", routes: prev.routes.filter((r) => r.hash !== hash) }
        : prev,
    );
  }

  function handleUpdated(detail: SavedRouteDetail) {
    setState((prev) =>
      prev.status === "ready"
        ? {
            status: "ready",
            routes: prev.routes.map((r) =>
              r.hash === detail.hash
                ? {
                    ...r,
                    title: detail.title,
                    visibility: detail.visibility,
                    distance_km: detail.distance_km,
                    elevation_gain_m: detail.elevation_gain_m,
                    duration_hours: detail.duration_hours,
                    path: detail.path.length ? detail.path : r.path,
                    has_thumbnail: detail.has_thumbnail,
                  }
                : r,
            ),
          }
        : prev,
    );
  }

  return (
    <div className="my-routes-page">
      <div className="my-routes-shell">
        <header className="my-routes-header" aria-busy={listBusy}>
          <div className="my-routes-header-main">
            <h1>My Routes</h1>
            <button
              type="button"
              className="my-routes-refresh"
              aria-label="Refresh routes"
              title="Refresh routes (⌥R)"
              aria-busy={listBusy}
              onClick={() => {
                if (!listBusy) reload();
              }}
            >
              <RefreshIcon />
            </button>
          </div>
        </header>

        <div className="my-routes-toolbar">
          <label className="my-routes-search">
            <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true">
              <circle
                cx="6.5"
                cy="6.5"
                r="4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
              <path
                d="M10 10l3 3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
              />
            </svg>
            <input
              type="search"
              placeholder="Search for keywords"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search routes"
            />
          </label>
        </div>

        {state.status === "error" ? (
          <p className="my-routes-status error">
            Couldn’t load your routes.{" "}
            <button type="button" className="linkish" onClick={reload}>
              Try again
            </button>
          </p>
        ) : filtered.length === 0 ? (
          <div
            className="my-routes-empty"
            aria-busy={listBusy && !query.trim()}
          >
            {listBusy && !query.trim() ? (
              <span className="my-routes-list-spinner" aria-label="Loading routes" />
            ) : (
              <p>{query.trim() ? "No routes match that search." : "No saved routes"}</p>
            )}
          </div>
        ) : (
          <div className="route-card-grid">
            {filtered.map((route) => (
              <RouteCard
                key={route.hash}
                route={route}
                unit={unit}
                onDeleted={handleDeleted}
                onUpdated={handleUpdated}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function RefreshIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12.0789 2.25C7.2854 2.25 3.34478 5.913 2.96055 10.5833H2.00002C1.69614 10.5833 1.42229 10.7667 1.30655 11.0477C1.19081 11.3287 1.25606 11.6517 1.47178 11.8657L3.15159 13.5324C3.444 13.8225 3.91567 13.8225 4.20808 13.5324L5.88789 11.8657C6.10361 11.6517 6.16886 11.3287 6.05312 11.0477C5.93738 10.7667 5.66353 10.5833 5.35965 10.5833H4.4668C4.84652 6.75167 8.10479 3.75 12.0789 3.75C14.8484 3.75 17.2727 5.20845 18.6156 7.39279C18.8325 7.74565 19.2944 7.85585 19.6473 7.63892C20.0002 7.42199 20.1104 6.96007 19.8934 6.60721C18.2871 3.99427 15.3873 2.25 12.0789 2.25Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <path
        d="M20.8411 10.4666C20.549 10.1778 20.0789 10.1778 19.7867 10.4666L18.1005 12.1333C17.8841 12.3471 17.8184 12.6703 17.9339 12.9517C18.0495 13.233 18.3235 13.4167 18.6277 13.4167H19.5268C19.1455 17.2462 15.8759 20.25 11.8828 20.25C9.10026 20.25 6.66586 18.7903 5.31796 16.6061C5.10042 16.2536 4.63833 16.1442 4.28583 16.3618C3.93334 16.5793 3.82393 17.0414 4.04146 17.3939C5.65407 20.007 8.56406 21.75 11.8828 21.75C16.6906 21.75 20.6475 18.0892 21.0331 13.4167H22.0002C22.3043 13.4167 22.5783 13.233 22.6939 12.9517C22.8095 12.6703 22.7437 12.3471 22.5274 12.1333L20.8411 10.4666Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}
