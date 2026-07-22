import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthError } from "../api";
import { useAuth } from "./AuthContext";
import GoogleButton from "./GoogleButton";
import Spinner from "../Spinner";

const FRIENDLY: Record<string, string> = {
  invalid_credentials: "Invalid email or password.",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailBad = (v: string) => !EMAIL_RE.test(v.trim());
const passwordBad = (v: string) => v.length === 0;

interface FieldErrors {
  email?: boolean;
  password?: boolean;
}

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function validate(): boolean {
    const next = { email: emailBad(email), password: passwordBad(password) };
    setFieldErrors(next);
    if (next.email || next.password) {
      setError("Please enter a valid email and your password.");
    }
    return !next.email && !next.password;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      setError(FRIENDLY[code] ?? "Something went wrong signing in. Please try again.");
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={onSubmit} noValidate>
        <header className="auth-card-header">
          <span className="logo-dot" />
          <h1>Talos</h1>
        </header>
        <h2 className="auth-title">Welcome back</h2>
        <p className="auth-sub">Sign in to your account.</p>

        {error && (
          <div className="auth-error" role="alert">
            {error}
          </div>
        )}

        <label className="auth-field">
          <span>
            Email{" "}
            <span className="auth-required" aria-hidden="true">
              *
            </span>
          </span>
          <input
            type="email"
            name="email"
            id="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email && !emailBad(e.target.value)) {
                setFieldErrors((x) => ({ ...x, email: false }));
              }
            }}
            onBlur={() => {
              if (email.trim() !== "") setFieldErrors((x) => ({ ...x, email: emailBad(email) }));
            }}
            autoComplete="username"
            aria-invalid={fieldErrors.email || undefined}
            required
            autoFocus
          />
        </label>
        <label className="auth-field">
          <span>
            Password{" "}
            <span className="auth-required" aria-hidden="true">
              *
            </span>
          </span>
          <input
            type="password"
            name="password"
            id="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password && !passwordBad(e.target.value)) {
                setFieldErrors((x) => ({ ...x, password: false }));
              }
            }}
            autoComplete="current-password"
            aria-invalid={fieldErrors.password || undefined}
            required
          />
        </label>

        <button type="submit" className="auth-submit" disabled={busy}>
          {busy ? (
            <>
              <Spinner />
              Signing in…
            </>
          ) : (
            "Sign in"
          )}
        </button>

        <GoogleButton label="Continue with Google" />

        <p className="auth-alt">
          New to Talos? <Link to="/register">Create an account</Link>
        </p>
      </form>
    </div>
  );
}
