import { Link } from "react-router-dom";
import type { AuthUser } from "../api";
import { useAuth } from "./AuthContext";

function initial(user: AuthUser): string {
  const base = user.display_name || user.email;
  return base.trim().charAt(0).toUpperCase() || "?";
}

/** Account control for the product nav: "Sign in" when logged out, avatar
 *  linking to Profile when logged in. */
export default function AuthMenu() {
  const { user, loading } = useAuth();
  if (loading) return null;

  return (
    <div className="auth-menu">
      {user ? (
        <Link className="auth-menu-user" to="/account" title={`${user.email} — account`}>
          <span className="auth-avatar">{initial(user)}</span>
        </Link>
      ) : (
        <Link className="auth-menu-signin" to="/login">
          Sign in
        </Link>
      )}
    </div>
  );
}
