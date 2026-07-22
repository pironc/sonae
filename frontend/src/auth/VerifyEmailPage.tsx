import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AuthError, apiVerifyEmailChange } from "../api";
import { useAuth } from "./AuthContext";
import Spinner from "../Spinner";

type Status = "verifying" | "ok" | "error";

const ERRORS: Record<string, string> = {
  invalid_token: "This confirmation link is invalid or has expired. Request a new one from your account settings.",
  email_taken: "That email is now in use by another account.",
  google_linked: "Google was linked to this account, so its email can't be changed. Unlink Google first.",
};

/** Landing page for the email-change confirmation link (/verify-email?token=…).
 *  Redeems the token once, then reports the result. */
export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { refresh } = useAuth();
  const [status, setStatus] = useState<Status>("verifying");
  const [email, setEmail] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    // StrictMode double-invokes effects in dev; the token is single-shot copy,
    // but guard so we don't fire two requests.
    if (ran.current) return;
    ran.current = true;

    const token = params.get("token");
    if (!token) {
      setStatus("error");
      setMessage("This link is missing its confirmation token.");
      return;
    }
    (async () => {
      try {
        const result = await apiVerifyEmailChange(token);
        setEmail(result.email);
        setStatus("ok");
        await refresh();
      } catch (err) {
        const code = err instanceof AuthError ? err.code : "unknown";
        setStatus("error");
        setMessage(ERRORS[code] ?? "Couldn't confirm your email. Please try again.");
        console.error(err);
      }
    })();
  }, [params, refresh]);

  return (
    <div className="auth-screen">
      <div className="auth-card">
        {status === "verifying" ? (
          <>
            <h2 className="auth-title">Confirming your email…</h2>
            <p className="auth-sub verify-email-row">
              <Spinner />
              <span>Hold on a moment.</span>
            </p>
          </>
        ) : status === "ok" ? (
          <>
            <h2 className="auth-title">Email confirmed</h2>
            <p className="auth-sub">
              Your sign-in email is now <strong>{email}</strong>. Use it next time you log in.
            </p>
            <Link className="auth-submit account-modal-save verify-email-btn" to="/account?section=settings">
              Go to account
            </Link>
          </>
        ) : (
          <>
            <h2 className="auth-title">Couldn't confirm email</h2>
            <p className="auth-sub">{message}</p>
            <Link className="auth-submit account-modal-save verify-email-btn" to="/account?section=settings">
              Back to account
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
