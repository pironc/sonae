import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { prefetchSavedRoutes } from "./api";
import AdminPage from "./AdminPage";
import App from "./App";
import AppNav from "./AppNav";
import MyRoutesPage from "./MyRoutesPage";
import RouteDetailPage, { viewRouteHashFromPath } from "./RouteDetailPage";
import AccountPage from "./auth/AccountPage";
import { useAuth } from "./auth/AuthContext";

function isEditorPath(pathname: string): boolean {
  return pathname === "/" || /^\/route\/[^/]+\/edit\/?$/.test(pathname);
}

/** Persistent chrome + panes so Map stays mounted across Profile / My Routes /
 *  route view (MapLibre state survives tab switches). */
export default function AppShell() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const onAccount = pathname === "/settings" || pathname.startsWith("/settings?");
  const onRoutes = pathname === "/routes" || pathname.startsWith("/routes/");
  const onRouteView = viewRouteHashFromPath(pathname) != null;
  const onAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  const onMap = isEditorPath(pathname);
  const [accountMounted, setAccountMounted] = useState(onAccount);
  const [routesMounted, setRoutesMounted] = useState(onRoutes);
  const [routeViewMounted, setRouteViewMounted] = useState(onRouteView);
  const [adminMounted, setAdminMounted] = useState(onAdmin);

  useEffect(() => {
    if (onAccount) setAccountMounted(true);
  }, [onAccount]);

  useEffect(() => {
    if (onRoutes) setRoutesMounted(true);
  }, [onRoutes]);

  useEffect(() => {
    if (onRouteView) setRouteViewMounted(true);
  }, [onRouteView]);

  useEffect(() => {
    if (onAdmin && user?.is_admin) setAdminMounted(true);
  }, [onAdmin, user?.is_admin]);

  // Pre-warm the routes cache so /routes renders instantly.
  useEffect(() => {
    prefetchSavedRoutes();
  }, []);

  return (
    <div className="app-shell">
      <AppNav />
      <div className="app-shell-stage">
        <div
          className={onMap ? "app-shell-pane is-active" : "app-shell-pane is-inactive"}
          aria-hidden={!onMap}
        >
          <App />
        </div>
        {routeViewMounted ? (
          <div
            className={
              onRouteView ? "app-shell-pane is-active" : "app-shell-pane is-inactive"
            }
            aria-hidden={!onRouteView}
          >
            <RouteDetailPage />
          </div>
        ) : null}
        {routesMounted ? (
          <div
            className={onRoutes ? "app-shell-pane is-active" : "app-shell-pane is-inactive"}
            aria-hidden={!onRoutes}
          >
            <MyRoutesPage />
          </div>
        ) : null}
        {accountMounted ? (
          <div
            className={
              onAccount ? "app-shell-pane is-active" : "app-shell-pane is-inactive"
            }
            aria-hidden={!onAccount}
          >
            <AccountPage />
          </div>
        ) : null}
        {adminMounted && user?.is_admin ? (
          <div
            className={onAdmin ? "app-shell-pane is-active" : "app-shell-pane is-inactive"}
            aria-hidden={!onAdmin}
          >
            <AdminPage />
          </div>
        ) : null}
      </div>
    </div>
  );
}
