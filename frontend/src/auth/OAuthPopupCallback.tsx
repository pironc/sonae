import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "../usePageTitle";
import { useSearchParams } from "react-router-dom";

/** Finisher page for the Google-link **popup**. The OAuth round-trip lands here
 *  (session cookie already set); we report the outcome to the opener via
 *  postMessage and close. If there's no opener (e.g. the popup was blocked and
 *  this loaded in the main tab), fall back to navigating to the account page. */
export default function OAuthPopupCallback() {
  const { t } = useTranslation();
  usePageTitle(pageTitle(t("auth.login.busy")));
  const [params] = useSearchParams();

  useEffect(() => {
    const error = params.get("error");
    const message = { type: "sonae-oauth-link", ok: !error, error: error || null };
    // Same-origin only: this page is served from the app origin, and AccountPage
    // verifies event.origin against its own origin.
    if (window.opener && !window.opener.closed) {
      try {
        window.opener.postMessage(message, window.location.origin);
      } catch {
        /* opener gone / cross-origin — fall through to close */
      }
      window.close();
      return;
    }
    // No opener: not a popup. Send the user back to settings with the outcome.
    const to = error
      ? `/settings?error=${encodeURIComponent(error)}`
      : "/settings";
    window.location.replace(to);
  }, [params]);

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h2 className="auth-title">{t("auth.oauth.finishing")}</h2>
        <p className="auth-sub verify-email-row">
          <span className="btn-spinner" aria-hidden="true" />
          <span>{t("auth.oauth.closeWindow")}</span>
        </p>
      </div>
    </div>
  );
}
