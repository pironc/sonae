import React from "react";
import ReactDOM from "react-dom/client";
import "./i18n"; // side-effect: initialises i18next before render
import {
  BrowserRouter,
  Route,
  RouterProvider,
  Routes,
  createBrowserRouter,
} from "react-router-dom";
import AppShell from "./AppShell";
import Landing from "./Landing";
import SitePage from "./SitePages";
import { SiteScrollManager } from "./SiteChrome";
import { SITE_PAGES } from "./siteInfo";
import AuthPage from "./auth/AuthPage";
import VerifyEmailPage from "./auth/VerifyEmailPage";
import OAuthPopupCallback from "./auth/OAuthPopupCallback";
import PublicRoutePage from "./PublicRoutePage";
import { AuthProvider } from "./auth/AuthContext";
import RequireAuth from "./auth/RequireAuth";
import RequireGuest from "./auth/RequireGuest";
import { ToastProvider } from "./ToastContext";
import ErrorBoundary from "./ErrorBoundary";
import { isAppHost } from "./hosts";
import "./styles.css";

// route.com -> landing; app.route.com -> the app + auth routes.
// /login and /register both render AuthPage so React reconciles (no remount)
// and the card shell stays mounted while mode copy morphs.
// Map + Profile share AppShell so the map stays mounted across tab switches.
// Data router so edit-mode can useBlocker for unsaved-change guards.
const appRouter = createBrowserRouter([
  {
    path: "/login",
    element: (
      <RequireGuest>
        <AuthPage />
      </RequireGuest>
    ),
  },
  {
    path: "/register",
    element: (
      <RequireGuest>
        <AuthPage />
      </RequireGuest>
    ),
  },
  // Public: reachable from an email link, possibly without a session.
  { path: "/verify-email", element: <VerifyEmailPage /> },
  // Popup finisher for Google linking — posts the result to the opener.
  { path: "/oauth/callback", element: <OAuthPopupCallback /> },
  // Public shared-route view — no session needed for public routes.
  { path: "/r/:hash", element: <PublicRoutePage /> },
  {
    path: "/*",
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
  },
]);

// Footer pages (pricing, FAQ, legal…) share the landing nav + footer.
const landingRoutes = (
  <>
    <SiteScrollManager />
    <Routes>
      {SITE_PAGES.map((page) => (
        <Route key={page} path={`/${page}`} element={<SitePage page={page} />} />
      ))}
      <Route path="/*" element={<Landing />} />
    </Routes>
  </>
);

// AuthProvider wraps only the app branch: the landing is static and must not
// touch the session (no /api/auth/me), so it can never flash between states.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isAppHost() ? (
        <AuthProvider>
          <ToastProvider>
            <RouterProvider router={appRouter} />
          </ToastProvider>
        </AuthProvider>
      ) : (
        <BrowserRouter>{landingRoutes}</BrowserRouter>
      )}
    </ErrorBoundary>
  </React.StrictMode>,
);
