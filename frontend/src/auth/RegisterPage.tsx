import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthError } from "../api";
import { useAuth } from "./AuthContext";
import GoogleButton from "./GoogleButton";
import Spinner from "../Spinner";

const FRIENDLY: Record<string, string> = {
  account_exists: "An account with that email already exists — try signing in instead.",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailBad = (v: string) => !EMAIL_RE.test(v.trim());
const passwordBad = (v: string) => v.length < 8;

interface FieldErrors {
  email?: boolean;
  password?: boolean;
}

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function validate(): boolean {
    const next = { email: emailBad(email), password: passwordBad(password) };
    setFieldErrors(next);
    if (next.email && next.password) {
      setError("Enter a valid email and a password of at least 8 characters.");
    } else if (next.email) {
      setError("Please enter a valid email address.");
    } else if (next.password) {
      setError("Your password must be at least 8 characters.");
    }
    return !next.email && !next.password;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!validate()) return;
    setBusy(true);
    try {
      await register(email, password);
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
      <form className="auth-card" onSubmit={onSubmit} noValidate>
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
            id="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (fieldErrors.password && !passwordBad(e.target.value)) {
                setFieldErrors((x) => ({ ...x, password: false }));
              }
            }}
            onBlur={() => {
              if (password !== "") setFieldErrors((x) => ({ ...x, password: passwordBad(password) }));
            }}
            autoComplete="new-password"
            aria-invalid={fieldErrors.password || undefined}
            required
          />
        </label>

        <button type="submit" className="auth-submit" disabled={busy}>
          {busy ? (
            <>
              <Spinner />
              Creating account…
            </>
          ) : (
            "Create account"
          )}
        </button>

        <GoogleButton label="Sign up with Google" />

        <p className="auth-alt">
          Already have an account? <Link to="/login">Sign in</Link>
        </p>
      </form>
    </div>
  );
}
