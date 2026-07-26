import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiGoogleLinkStart, apiUnlinkGoogle, apiUpdateEmail, apiUpdateName } from "../api";
import ConfirmDialog from "../ConfirmDialog";
import PasswordConfirmDialog from "../PasswordConfirmDialog";
import PasswordDialog from "../PasswordDialog";
import openCenteredPopup from "./openCenteredPopup";
import WipeCopy from "../WipeCopy";
import { SegmentedControl } from "../controls";
import type { DistanceUnit } from "../types";
import { useAuth } from "./AuthContext";
import { useToast } from "../ToastContext";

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

export default function AccountPage() {
  const { user, logout, refresh, setUnits } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();

  const [busy, setBusy] = useState(false);
  const [nameEditing, setNameEditing] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [nameSaving, setNameSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [emailEditing, setEmailEditing] = useState(false);
  const [emailValue, setEmailValue] = useState("");
  const [emailSaving, setEmailSaving] = useState(false);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const [unitsBusy, setUnitsBusy] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const passwordUpdatedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  function startEditName() {
    setNameValue(user?.display_name || "");
    setNameEditing(true);
  }

  async function saveName() {
    const trimmed = nameValue.trim();
    if (!trimmed || trimmed === (user?.display_name || "")) {
      setNameEditing(false);
      return;
    }
    setNameSaving(true);
    try {
      await apiUpdateName(trimmed);
      await refresh();
      setNameEditing(false);
      toast("Name updated", "success");
    } catch (err: unknown) {
      const code =
        err instanceof Error && "code" in err ? (err as { code: string }).code : "";
      if (code === "too_many_name_changes") {
        setNameEditing(false);
        toast("You're doing that too fast — please retry later.");
      } else {
        toast("Couldn't update name. Please try again.");
      }
    } finally {
      setNameSaving(false);
    }
  }

  function onNameKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") saveName();
    if (e.key === "Escape") setNameEditing(false);
  }

  function startEditEmail() {
    setEmailValue(user?.email || "");
    setEmailEditing(true);
  }

  async function saveEmail() {
    const trimmed = emailValue.trim();
    if (!trimmed || trimmed === (user?.email || "")) {
      setEmailEditing(false);
      return;
    }
    setEmailSaving(true);
    try {
      const result = await apiUpdateEmail(trimmed);
      setEmailEditing(false);
      setEmailLinkSent(true);
      if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
      emailLinkSentTimer.current = setTimeout(() => {
        setEmailLinkSent(false);
        emailLinkSentTimer.current = null;
      }, ROW_FLASH_MS);
      if (result.email_sent) toast("Verification link sent", "success");
    } catch (err: unknown) {
      const code =
        err instanceof Error && "code" in err ? (err as { code: string }).code : "";
      if (code === "too_many_email_changes") {
        setEmailEditing(false);
        toast("You're doing that too fast — please retry later.");
      } else {
        toast("Couldn't update email. Please try again.");
      }
    } finally {
      setEmailSaving(false);
    }
  }

  function onEmailKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") saveEmail();
    if (e.key === "Escape") setEmailEditing(false);
  }

  useEffect(() => {
    if (emailEditing && emailInputRef.current) emailInputRef.current.focus();
  }, [emailEditing]);

  useEffect(() => {
    if (nameEditing && nameInputRef.current) nameInputRef.current.focus();
  }, [nameEditing]);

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
        return next;
      },
      { replace: true },
    );
    navigate("/settings", { replace: true });
  }, [params, setParams]);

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
        <main className="account-main">
          {banner ? (
            <div className="auth-error is-static" role="alert">
              <span>{banner}</span>
            </div>
          ) : null}

          <section className="account-panel">
            <h1 className="account-heading">Account</h1>

            <div className="account-avatar-block" aria-hidden="true">
              <span className="account-avatar-lg">
                {(user?.display_name || user?.email || "?").trim().charAt(0).toUpperCase()}
              </span>
            </div>

            <dl className="account-rows">
              <div
                className={`account-row account-row-action is-editable${nameEditing ? " is-editing" : ""}`}
                onClick={() => { if (!nameEditing) startEditName(); }}
              >
                <dt>Name</dt>
                <dd className="account-row-value">
                  {nameEditing ? (
                    <input
                      ref={nameInputRef}
                      className="account-name-input"
                      type="text"
                      value={nameValue}
                      onChange={(e) => setNameValue(e.target.value)}
                      onKeyDown={onNameKeyDown}
                      disabled={nameSaving}
                      maxLength={120}
                      autoComplete="off"
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span className="account-row-status">
                      {user?.display_name || "—"}
                    </span>
                  )}
                  {nameEditing ? (
                    <span className="account-edit-actions">
                      <button
                        type="button"
                        className="account-row-edit-btn is-confirm"
                        onClick={saveName}
                        disabled={nameSaving}
                        aria-label="Save name"
                      >
                        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                          <path d="M2 7.5L5.5 11L12 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="account-row-edit-btn is-cancel"
                        onClick={() => setNameEditing(false)}
                        disabled={nameSaving}
                        aria-label="Cancel"
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      </button>
                    </span>
                  ) : (
                    <span className="account-row-edit-btn" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <path d="M1 9.5v2.5h2.5l7.37-7.37a1.77 1.77 0 00-2.5-2.5L1 9.5z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                </dd>
              </div>
              <div
                className={
                  googleLinked
                    ? "account-row is-locked"
                    : `account-row is-editable${emailEditing ? " is-editing" : ""}`
                }
                onClick={() => {
                  if (!googleLinked && !emailEditing) startEditEmail();
                }}
              >
                <dt>Email</dt>
                <dd className="account-row-value">
                  {emailEditing ? (
                    <input
                      ref={emailInputRef}
                      className="account-name-input"
                      type="email"
                      value={emailValue}
                      onChange={(e) => setEmailValue(e.target.value)}
                      onKeyDown={onEmailKeyDown}
                      disabled={emailSaving}
                      autoComplete="off"
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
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
                  )}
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
                  ) : emailEditing ? (
                    <span className="account-edit-actions">
                      <button
                        type="button"
                        className="account-row-edit-btn is-confirm"
                        onClick={saveEmail}
                        disabled={emailSaving}
                        aria-label="Save email"
                      >
                        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                          <path d="M2 7.5L5.5 11L12 3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        className="account-row-edit-btn is-cancel"
                        onClick={() => setEmailEditing(false)}
                        disabled={emailSaving}
                        aria-label="Cancel"
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                          <path d="M1 1l10 10M11 1L1 11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                        </svg>
                      </button>
                    </span>
                  ) : (
                    <span className="account-row-edit-btn" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                        <path d="M1 9.5v2.5h2.5l7.37-7.37a1.77 1.77 0 00-2.5-2.5L1 9.5z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  )}
                </dd>
              </div>
              <div
                className="account-row account-row-action is-editable"
                onClick={openPasswordDialog}
              >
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
                  <span className="account-row-edit-btn" aria-hidden="true">
                    <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                      <path d="M1 9.5v2.5h2.5l7.37-7.37a1.77 1.77 0 00-2.5-2.5L1 9.5z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </dd>
              </div>
              {!hasPassword && googleLinked ? (
                <p className="account-hint account-hint-bottom">
                  You signed in with Google. Add a password to sign in with email, or to unlink
                  Google later.
                </p>
              ) : null}
            </dl>
          </section>

          <section className="account-panel">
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
          </section>

          <section className="account-panel">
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
          </section>

          <section className="account-panel">
            <button
              type="button"
              className="account-nav-item account-nav-signout"
              onClick={() => setConfirmSignOut(true)}
              disabled={busy}
            >
              Sign out
            </button>
          </section>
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

    </div>
  );
}
