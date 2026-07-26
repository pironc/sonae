import type { ReactElement } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "./AuthContext";

/** Redirect logged-in users away from guest-only routes (login, register). */
export default function RequireGuest({ children }: { children: ReactElement }) {
  const { user, loading } = useAuth();

  if (loading) {
    return <div className="auth-screen" />;
  }

  if (user) {
    return <Navigate to="/" replace />;
  }

  return children;
}
