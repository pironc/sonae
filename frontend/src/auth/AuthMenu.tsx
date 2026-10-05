import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { AuthUser } from "../api";
import { useAuth } from "./AuthContext";

function initial(user: AuthUser): string {
  const base = user.display_name || user.email;
  return base.trim().charAt(0).toUpperCase() || "?";
}

function avatarSrc(user: AuthUser): string | null {
  if (user.has_avatar) return "/api/auth/avatar";
  return null;
}

/** "Sign in" when logged out, avatar linking to Settings when logged in. */
export default function AuthMenu() {
  const { t } = useTranslation();
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="auth-menu">
        <span className="auth-avatar skeleton-bone" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="auth-menu">
      {user ? (
        <Link className="auth-menu-user" to="/settings" title={t("nav.accountFor", { email: user.email })}>
          {avatarSrc(user) ? (
            <img className="auth-avatar" src={avatarSrc(user)!} alt="" />
          ) : (
            <span
              className="auth-avatar"
              style={{ backgroundColor: user.avatar_color || undefined }}
            >
              {initial(user)}
            </span>
          )}
        </Link>
      ) : (
        <Link className="auth-menu-signin" to="/login">
          {t("auth.login.submit")}
        </Link>
      )}
    </div>
  );
}
