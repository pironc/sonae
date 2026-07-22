import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "./AuthContext";
import Spinner from "../Spinner";
import LogoMark from "../LogoMark";

export default function AccountPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  async function onLogout() {
    setBusy(true);
    try {
      await logout();
      navigate("/", { replace: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <header className="auth-card-header">
          <LogoMark />
          <h1>Talos</h1>
        </header>
        <h2 className="auth-title account-title">Your account</h2>

        <dl className="account-list">
          <div>
            <dt>Name</dt>
            <dd>{user?.display_name || "—"}</dd>
          </div>
          <div>
            <dt>Email</dt>
            <dd>{user?.email}</dd>
          </div>
        </dl>

        <button type="button" className="auth-submit" onClick={onLogout} disabled={busy}>
          {busy ? (
            <>
              <Spinner />
              Logging out…
            </>
          ) : (
            "Log out"
          )}
        </button>

        <p className="auth-alt">
          <Link to="/">← Back to the map</Link>
        </p>
      </div>
    </div>
  );
}
