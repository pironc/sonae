import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import App from "./App";
import Landing from "./Landing";
import AccountPage from "./auth/AccountPage";
import AuthPage from "./auth/AuthPage";
import { AuthProvider } from "./auth/AuthContext";
import RequireAuth from "./auth/RequireAuth";
import { isAppHost } from "./hosts";
import "./styles.css";

// route.com -> landing; app.route.com -> the app + auth routes.
// /login and /register both render AuthPage so React reconciles (no remount)
// and the card shell stays mounted while mode copy morphs.
const appRoutes = (
  <Routes>
    <Route path="/login" element={<AuthPage />} />
    <Route path="/register" element={<AuthPage />} />
    <Route
      path="/account"
      element={
        <RequireAuth>
          <AccountPage />
        </RequireAuth>
      }
    />
    {/* Everything else (the map app) requires a session. */}
    <Route
      path="/*"
      element={
        <RequireAuth>
          <App />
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
