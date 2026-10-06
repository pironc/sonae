import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "../usePageTitle";
import { Link, useSearchParams } from "react-router-dom";
import { AuthError, apiVerifyEmailChange } from "../api";
import { useAuth } from "./AuthContext";
import Spinner from "../Spinner";

type Status = "verifying" | "ok" | "error";




/** Landing page for the email-change confirmation link (/verify-email?token=…).
 *  Redeems the token once, then reports the result. */
export default function VerifyEmailPage() {
  const { t } = useTranslation();
  usePageTitle(pageTitle(t("pageTitle.confirmEmail")));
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
      setMessage(t("auth.verifyEmail.tokenMissing"));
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
        const ERROR_MAP: Record<string, string> = {
          invalid_token: t("auth.verifyEmail.errors.invalid_token"),
          email_taken: t("auth.verifyEmail.errors.email_taken"),
          google_linked: t("auth.verifyEmail.errors.google_linked"),
        };
        setMessage(ERROR_MAP[code] ?? t("auth.verifyEmail.failed"));
        console.error(err);
      }
    })();
  }, [params, refresh]);

  return (
    <div className="auth-screen">
      <div className="auth-card">
        {status === "verifying" ? (
          <>
            <h2 className="auth-title">{t("auth.verifyEmail.confirming")}</h2>
            <p className="auth-sub verify-email-row">
              <Spinner />
              <span>{t("auth.verifyEmail.holdOn")}</span>
            </p>
          </>
        ) : status === "ok" ? (
          <>
            <h2 className="auth-title">{t("auth.verifyEmail.confirmed")}</h2>
            <p className="auth-sub">
              {t("auth.verifyEmail.confirmedText")} <strong>{email}</strong>. {t("auth.verifyEmail.useIt")}
            </p>
            <Link className="auth-submit account-modal-save verify-email-btn" to="/settings">
              {t("auth.verifyEmail.goToAccount")}
            </Link>
          </>
        ) : (
          <>
            <h2 className="auth-title">{t("auth.verifyEmail.failed")}</h2>
            <p className="auth-sub">{message}</p>
            <Link className="auth-submit account-modal-save verify-email-btn" to="/settings">
              {t("auth.verifyEmail.backToAccount")}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
