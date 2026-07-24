import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiGoogleLinkStart, apiUnlinkGoogle } from "../api";
import ConfirmDialog from "../ConfirmDialog";
import PasswordConfirmDialog from "../PasswordConfirmDialog";
import PasswordDialog from "../PasswordDialog";
import EmailDialog from "../EmailDialog";
import openCenteredPopup from "./openCenteredPopup";
import WipeCopy from "../WipeCopy";
import { SegmentedControl } from "../controls";
import type { DistanceUnit } from "../types";
import { useAuth } from "./AuthContext";

type Section = "profile" | "settings";

const UNIT_OPTIONS: { value: DistanceUnit; label: string }[] = [
  { value: "metric", label: "Metric" },
  { value: "imperial", label: "Imperial" },
];

const LINK_ERRORS: Record<string, string> = {
  google: "Couldn't link Google. Please try again.",
  google_state: "Google link expired — try again.",
  google_email: "Google didn't return a verified email.",
  link_expired: "That link request expired — try again.",
  google_taken: "That Google account is already linked to another Sonae user.",
  email_taken: "That Google email is already used by another Sonae account.",
};

/** How long the Password-row "Updated" / Email-row "Link sent" flash stays. */
const ROW_FLASH_MS = 2000;

function sectionFromParams(params: URLSearchParams): Section {
  return params.get("section") === "settings" ? "settings" : "profile";
}

export default function AccountPage() {
  const { user, logout, refresh, setUnits } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const section = sectionFromParams(params);

  const [busy, setBusy] = useState(false);
  const [unitsBusy, setUnitsBusy] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const passwordUpdatedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailLinkSent, setEmailLinkSent] = useState(false);
  const emailLinkSentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  // Google link/unlink step-up dialogs (each re-collects the password).
  const [linkOpen, setLinkOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  const hasPassword = Boolean(user?.has_password);
  const googleLinked = Boolean(user?.google_linked);
  const unitsPref: DistanceUnit =
    user?.units_pref === "imperial" ? "imperial" : "metric";

  async function onUnitsChange(next: DistanceUnit) {
    if (next === unitsPref || unitsBusy) return;
    setUnitsBusy(true);
    setBanner(null);
    try {
      await setUnits(next);
    } catch (err) {
      console.error(err);
      setBanner("Couldn't update units. Please try again.");
    } finally {
      setUnitsBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    return () => {
      if (passwordUpdatedTimer.current) clearTimeout(passwordUpdatedTimer.current);
      if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
    };
  }, []);

  useEffect(() => {
    const code = params.get("error");
    if (!code) return;
    setBanner(LINK_ERRORS[code] ?? "Couldn't link Google. Please try again.");
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("error");
        next.set("section", "settings");
        return next;
      },
      { replace: true },
    );
  }, [params, setParams]);

  function go(next: Section) {
    if (next === section) return;
    setBanner(null);
    setParams({ section: next }, { replace: true });
  }

  async function onLogoutConfirm() {
    setBusy(true);
    try {
      await logout();
      setConfirmSignOut(false);
      navigate("/login", { replace: true });
    } finally {
      setBusy(false);
    }
  }

  function openPasswordDialog() {
    setBanner(null);
    setPasswordUpdated(false);
    if (passwordUpdatedTimer.current) clearTimeout(passwordUpdatedTimer.current);
    setPasswordOpen(true);
  }

  async function onPasswordSaved() {
    await refresh();
    setPasswordUpdated(true);
    if (passwordUpdatedTimer.current) clearTimeout(passwordUpdatedTimer.current);
    passwordUpdatedTimer.current = setTimeout(() => {
      setPasswordUpdated(false);
      passwordUpdatedTimer.current = null;
    }, ROW_FLASH_MS);
  }

  function openEmailDialog() {
    if (googleLinked) return;
    setBanner(null);
    setEmailLinkSent(false);
    if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
    setEmailOpen(true);
  }

  function onEmailLinkSent(_pendingEmail: string, _emailSent: boolean) {
    setEmailLinkSent(true);
    if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
    emailLinkSentTimer.current = setTimeout(() => {
      setEmailLinkSent(false);
      emailLinkSentTimer.current = null;
    }, ROW_FLASH_MS);
  }

  function requestDisconnect() {
    setBanner(null);
    if (!hasPassword) {
      setBanner("Set a password before unlinking Google.");
      return;
    }
    setDisconnectOpen(true);
  }

  async function onDisconnectConfirm(password: string) {
    await apiUnlinkGoogle(password);
    await refresh();
  }

  function requestLink() {
    setBanner(null);
    setLinkOpen(true);
  }

  async function onLinkConfirm(password: string) {
    // Verify the password *before* opening any OAuth window — a wrong password
    // must only show the dialog error, not flash a popup / start Google.
    // window.open after await can be blocked; fall back to a full-page redirect.
    const { token } = await apiGoogleLinkStart(password);
    const returnTo = `${window.location.origin}/oauth/callback`;
    const url = `${window.location.origin}/api/auth/google/login?return_to=${encodeURIComponent(
      returnTo,
    )}&link=${encodeURIComponent(token)}`;
    const popup = openCenteredPopup(url, "sonae-google-link");
    if (!popup || popup.closed) {
      window.location.href = url;
    }
  }

  // Result of the Google-link popup (posted by /oauth/callback on this origin).
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; ok?: boolean; error?: string } | null;
      if (!data || data.type !== "sonae-oauth-link") return;
      if (data.ok) {
        setBanner(null);
        void refresh();
      } else {
        setBanner(LINK_ERRORS[data.error ?? ""] ?? "Couldn't link Google. Please try again.");
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [refresh]);

  return (
    <div className="account-page">
      <div className="account-shell">
        <nav className="account-nav" aria-label="Account">
          <button
            type="button"
            className={section === "profile" ? "account-nav-item is-active" : "account-nav-item"}
            onClick={() => go("profile")}
          >
            Profile
          </button>
          <button
            type="button"
            className={section === "settings" ? "account-nav-item is-active" : "account-nav-item"}
            onClick={() => go("settings")}
          >
            Settings
          </button>
          <button
            type="button"
            className="account-nav-item account-nav-signout"
            onClick={() => setConfirmSignOut(true)}
            disabled={busy}
          >
            Sign out
          </button>
        </nav>

        <main className="account-main">
          {banner ? (
            <div className="auth-error is-static" role="alert">
              <span>{banner}</span>
            </div>
          ) : null}

          <div key={section} className="account-section">
            {section === "profile" ? (
              <div className="account-columns">
                <section className="account-panel">
                  <h1 className="account-heading">Profile</h1>
                  <p className="account-lede">How you appear in Sonae.</p>

                  <div className="account-avatar-block" aria-hidden="true">
                    <span className="account-avatar-lg">
                      {(user?.display_name || user?.email || "?").trim().charAt(0).toUpperCase()}
                    </span>
                  </div>

                  <dl className="account-rows">
                    <div className="account-row">
                      <dt>Name</dt>
                      <dd>{user?.display_name || "—"}</dd>
                    </div>
                    <div className="account-row">
                      <dt>Email</dt>
                      <dd>{user?.email || "—"}</dd>
                    </div>
                  </dl>
                </section>

                <aside className="account-aside">
                  <div className="account-card">
                    <h2 className="account-card-title">Account</h2>
                    <p className="account-aside-email">{user?.email}</p>
                    <button
                      type="button"
                      className="account-aside-link"
                      onClick={() => go("settings")}
                    >
                      View settings
                    </button>
                  </div>
                  <div className="account-card">
                    <h2 className="account-card-title">Connections</h2>
                    <p className="account-aside-meta">
                      Google:{" "}
                      <WipeCopy
                        morphKey={googleLinked ? "connected" : "disconnected"}
                        animateInitial={false}
                        as="span"
                        className={googleLinked ? "account-linked" : "account-unlinked"}
                      >
                        {googleLinked ? "Connected" : "Not connected"}
                      </WipeCopy>
                    </p>
                    <button
                      type="button"
                      className="account-aside-link"
                      onClick={() => go("settings")}
                    >
                      Manage connections
                    </button>
                  </div>
                </aside>
              </div>
            ) : (
              <section className="account-panel account-panel-wide">
                <h1 className="account-heading">Settings</h1>
                <p className="account-lede">
                  Sign-in methods, display units, and account security.
                </p>

                <div className="account-card">
                  <h2 className="account-card-title">Units</h2>
                  <p className="account-hint account-hint-tight">
                    Distance and elevation across the map, My Routes, and route pages.
                  </p>
                  <div className={`account-units${unitsBusy ? " is-busy" : ""}`}>
                    <SegmentedControl
                      options={UNIT_OPTIONS}
                      value={unitsPref}
                      onChange={onUnitsChange}
                    />
                  </div>
                </div>

                <div className="account-card">
                  <h2 className="account-card-title">Account</h2>
                  <dl className="account-rows account-rows-compact">
                    <div
                      className={
                        googleLinked ? "account-row account-row-action is-locked" : "account-row account-row-action"
                      }
                    >
                      <dt>Email</dt>
                      <dd className="account-row-value">
                        <span
                          className={
                            emailLinkSent ? "account-row-status is-success" : "account-row-status"
                          }
                          aria-live="polite"
                        >
                          <WipeCopy
                            morphKey={emailLinkSent ? "sent" : user?.email || "—"}
                            animateInitial={false}
                            as="span"
                          >
                            {emailLinkSent ? "Link sent" : user?.email || "—"}
                          </WipeCopy>
                        </span>
                        {googleLinked ? (
                          <span
                            className="account-inline-btn is-disabled account-lock"
                            tabIndex={0}
                            role="note"
                            aria-label="Unlink Google to change your email"
                          >
                            Edit
                            <span className="account-lock-bubble" role="tooltip">
                              Your email is managed by Google. Unlink Google below to change it.
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="account-inline-btn"
                            onClick={openEmailDialog}
                          >
                            Edit
                          </button>
                        )}
                      </dd>
                    </div>
                    <div className="account-row account-row-action">
                      <dt>Password</dt>
                      <dd className="account-row-value">
                        <span
                          className={
                            passwordUpdated
                              ? "account-row-status is-success"
                              : hasPassword
                                ? "account-row-status is-mask"
                                : "account-row-status is-unset"
                          }
                          aria-live="polite"
                        >
                          <WipeCopy
                            morphKey={passwordUpdated ? "updated" : hasPassword ? "mask" : "unset"}
                            animateInitial={false}
                            as="span"
                          >
                            {passwordUpdated
                              ? "Updated"
                              : hasPassword
                                ? "●●●●●●●●"
                                : "Not set"}
                          </WipeCopy>
                        </span>
                        <button
                          type="button"
                          className="account-inline-btn"
                          onClick={openPasswordDialog}
                        >
                          {hasPassword ? "Edit" : "Set password"}
                        </button>
                      </dd>
                    </div>
                  </dl>
                  {!hasPassword && googleLinked ? (
                    <p className="account-hint">
                      You signed in with Google. Add a password to sign in with email, or to unlink
                      Google later.
                    </p>
                  ) : null}
                </div>

                <div className="account-card">
                  <h2 className="account-card-title">Connections</h2>
                  <div className="account-connection">
                    <div className="account-connection-main">
                      <span className="account-connection-brand" aria-hidden="true">
                        G
                      </span>
                      <div>
                        <div className="account-connection-name">Google</div>
                        <div className="account-connection-meta">
                          <WipeCopy
                            morphKey={googleLinked ? "connected" : "prompt"}
                            animateInitial={false}
                            as="span"
                          >
                            {googleLinked
                              ? "Connected"
                              : "Sign in with your Google account"}
                          </WipeCopy>
                        </div>
                      </div>
                    </div>
                    {googleLinked ? (
                      <button
                        type="button"
                        className="account-connection-action"
                        onClick={requestDisconnect}
                        disabled={busy || !hasPassword}
                        title={
                          hasPassword
                            ? "Remove Google from this account"
                            : "Set a password before unlinking Google"
                        }
                      >
                        Disconnect
                      </button>
                    ) : user?.google_oauth_enabled ? (
                      <button
                        type="button"
                        className="account-connection-action"
                        onClick={requestLink}
                        disabled={!hasPassword}
                        title={
                          hasPassword
                            ? "Connect your Google account"
                            : "Set a password before connecting Google"
                        }
                      >
                        Connect with Google
                      </button>
                    ) : (
                      <span className="account-unlinked">Unavailable</span>
                    )}
                  </div>
                  {googleLinked && !hasPassword ? (
                    <p className="account-hint">Set a password before you can disconnect Google.</p>
                  ) : null}
                </div>
              </section>
            )}
          </div>
        </main>
      </div>

      <ConfirmDialog
        open={confirmSignOut}
        title="Sign out?"
        body="You'll need to sign in again to plan routes and chat with Sonae."
        confirmLabel="Sign out"
        busyLabel="Signing out…"
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmSignOut(false);
        }}
        onConfirm={onLogoutConfirm}
      />

      <PasswordConfirmDialog
        open={disconnectOpen}
        title="Disconnect Google?"
        body="Enter your password to confirm. You'll still sign in with your email and password, and can reconnect Google anytime."
        confirmLabel="Disconnect"
        busyLabel="Disconnecting…"
        failedMessage="Couldn't unlink Google. Please try again."
        passwordRequiredMessage="Set a password before unlinking Google."
        onClose={() => setDisconnectOpen(false)}
        onConfirm={onDisconnectConfirm}
      />

      <PasswordConfirmDialog
        open={linkOpen}
        title="Connect Google"
        body="Enter your password to confirm, then finish in the Google window that opens."
        confirmLabel="Continue"
        busyLabel="Opening…"
        failedMessage="Couldn't start Google linking. Please try again."
        passwordRequiredMessage="Set a password before linking Google."
        onClose={() => setLinkOpen(false)}
        onConfirm={onLinkConfirm}
      />

      <PasswordDialog
        open={passwordOpen}
        hasPassword={hasPassword}
        onClose={() => setPasswordOpen(false)}
        onSaved={onPasswordSaved}
      />

      <EmailDialog
        open={emailOpen}
        currentEmail={user?.email || ""}
        onClose={() => setEmailOpen(false)}
        onSent={onEmailLinkSent}
      />
    </div>
  );
}
