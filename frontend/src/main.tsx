import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import AppShell from "./AppShell";
import Landing from "./Landing";
import AuthPage from "./auth/AuthPage";
import VerifyEmailPage from "./auth/VerifyEmailPage";
import OAuthPopupCallback from "./auth/OAuthPopupCallback";
import PublicRoutePage from "./PublicRoutePage";
import { AuthProvider } from "./auth/AuthContext";
import RequireAuth from "./auth/RequireAuth";
import { isAppHost } from "./hosts";
import "./styles.css";

// route.com -> landing; app.route.com -> the app + auth routes.
// /login and /register both render AuthPage so React reconciles (no remount)
// and the card shell stays mounted while mode copy morphs.
// Map + Profile share AppShell so the map stays mounted across tab switches.
const appRoutes = (
  <Routes>
    <Route path="/login" element={<AuthPage />} />
    <Route path="/register" element={<AuthPage />} />
    {/* Public: reachable from an email link, possibly without a session. */}
    <Route path="/verify-email" element={<VerifyEmailPage />} />
    {/* Popup finisher for Google linking — posts the result to the opener. */}
    <Route path="/oauth/callback" element={<OAuthPopupCallback />} />
    {/* Public shared-route view — no session needed for public routes. */}
    <Route path="/r/:hash" element={<PublicRoutePage />} />
    <Route
      path="/*"
      element={
        <RequireAuth>
          <AppShell />
        </RequireAuth>
      }
    />
  </Routes>
);

const landingRoutes = (
  <Routes>
    <Route path="/*" element={<Landing />} />
  </Routes>
);

// AuthProvider wraps only the app branch: the landing is static and must not
// touch the session (no /api/auth/me), so it can never flash between states.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      {isAppHost() ? <AuthProvider>{appRoutes}</AuthProvider> : landingRoutes}
    </BrowserRouter>
  </React.StrictMode>,
);
