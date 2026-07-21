import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthError } from "../api";
import { useAuth } from "./AuthContext";

const FRIENDLY: Record<string, string> = {
  account_exists: "An account with that email already exists — try signing in instead.",
};

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await register(email, password, displayName.trim() || undefined);
      navigate("/", { replace: true });
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      setError(FRIENDLY[code] ?? "Something went wrong creating your account. Please try again.");
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={onSubmit}>
        <header className="auth-card-header">
          <span className="logo-dot" />
          <h1>Talos</h1>
        </header>
        <h2 className="auth-title">Create your account</h2>
        <p className="auth-sub">Save routes, activities, and trip plans.</p>

        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}

        <label className="auth-field">
          <span>Name</span>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            autoComplete="name"
            placeholder="Optional"
          />
        </label>
        <label className="auth-field">
          <span>Email</span>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            required
            autoFocus
          />
        </label>
        <label className="auth-field">
          <span>Password</span>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
          <small className="auth-help">At least 8 characters.</small>
        </label>

        <button type="submit" className="auth-submit" disabled={busy}>
          {busy ? "Creating account…" : "Create account"}
        </button>

        <p className="auth-alt">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
        <p className="auth-alt">
          <Link to="/">← Back to the map</Link>
        </p>
      </form>
    </div>
  );
}
