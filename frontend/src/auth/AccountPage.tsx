import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import type { AuthUser } from "../api";
import {
  apiDeleteAvatar,
  apiGoogleLinkStart,
  apiUnlinkGoogle,
  apiUpdateName,
  apiUploadAvatar,
} from "../api";
import EmailDialog from "../EmailDialog";
import ConfirmDialog from "../ConfirmDialog";
import PasswordConfirmDialog from "../PasswordConfirmDialog";
import PasswordDialog from "../PasswordDialog";
import openCenteredPopup from "./openCenteredPopup";
import WipeCopy from "../WipeCopy";
import { SegmentedControl } from "../controls";
import type { DistanceUnit } from "../types";
import { useAuth } from "./AuthContext";
import { useToast } from "../ToastContext";

/** How long the Password-row t("common.updated") / Email-row t("account.email.updated") flash stays. */
const ROW_FLASH_MS = 2000;

function avatarSrc(user: AuthUser | null): string | null {
  if (!user) return null;
  if (user.has_avatar) return "/api/auth/avatar";
  return null;
}

function avatarInitial(user: AuthUser | null): string {
  if (!user) return "?";
  return (user.display_name || user.email || "?").trim().charAt(0).toUpperCase();
}

export default function AccountPage() {
  const { t } = useTranslation();
  const { user, loading, logout, refresh, setUnits } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { toast } = useToast();

  const [busy, setBusy] = useState(false);
  const [nameEditing, setNameEditing] = useState(false);
  const [nameValue, setNameValue] = useState("");
  const [nameSaving, setNameSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const passwordUpdatedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [emailLinkSent, setEmailLinkSent] = useState(false);
  const emailLinkSentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [googleConnectTick, setGoogleConnectTick] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);

  // Avatar
  const [avatarDialogOpen, setAvatarDialogOpen] = useState(false);
  const [avatarDeleteOpen, setAvatarDeleteOpen] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const UNIT_OPTIONS: { value: DistanceUnit; label: string }[] = [
    { value: "metric", label: t("account.units.metric") },
    { value: "imperial", label: t("account.units.imperial") },
  ];
  const LINK_ERRORS: Record<string, string> = {
    google: t("errors.linkGoogleFailed"),
    google_state: t("errors.linkGoogleFailed"),
    google_email: t("errors.linkGoogleFailed"),
    link_expired: "That link request expired — try again.",
    google_taken: "That Google account is already linked to another Sonae user.",
    email_taken: "That Google email is already used by another Sonae account.",
  };

  const hasAvatar = user ? !!user.has_avatar : false;
  const hasPassword = Boolean(user?.has_password);
  const googleLinked = Boolean(user?.google_linked);
  const unitsPref: DistanceUnit =
    user?.units_pref === "imperial" ? "imperial" : "metric";

  function onAvatarClick() {
    if (avatarBusy) return;
    if (hasAvatar) {
      setAvatarDialogOpen(true);
    } else {
      fileInputRef.current?.click();
    }
  }

  async function onFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast("Image too large — max 2 MB.");
      return;
    }
    setAvatarBusy(true);
    try {
      await apiUploadAvatar(file);
      await refresh();
    } catch {
      toast(t("errors.uploadFailed"));
    } finally {
      setAvatarBusy(false);
      // Reset so picking the same file re-fires onChange.
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function onAvatarDelete() {
    setAvatarBusy(true);
    setAvatarDeleteOpen(false);
    try {
      await apiDeleteAvatar();
      await refresh();
      setAvatarDialogOpen(false);
    } catch {
      toast(t("errors.removePictureFailed"));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function onUnitsChange(next: DistanceUnit) {
    if (next === unitsPref) return;
    setBanner(null);
    setUnits(next);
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
      toast(t("account.name.updated"), "success");
    } catch (err: unknown) {
      const code =
        err instanceof Error && "code" in err ? (err as { code: string }).code : "";
      if (code === "too_many_name_changes") {
        setNameEditing(false);
        toast(t("errors.tooManyNameChanges"));
      } else {
        toast(t("errors.nameUpdateFailed"));
      }
    } finally {
      setNameSaving(false);
    }
  }

  function onNameKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Enter") saveName();
    if (e.key === "Escape") setNameEditing(false);
  }

  function openEmailDialog() {
    if (googleLinked) return;
    setBanner(null);
    setEmailLinkSent(false);
    if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
    setEmailOpen(true);
  }

  function onEmailLinkSent(_pendingEmail: string, emailSent: boolean) {
    setEmailLinkSent(true);
    if (emailLinkSentTimer.current) clearTimeout(emailLinkSentTimer.current);
    emailLinkSentTimer.current = setTimeout(() => {
      setEmailLinkSent(false);
      emailLinkSentTimer.current = null;
    }, ROW_FLASH_MS);
    if (emailSent) toast("Verification link sent", "success");
  }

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
    setBanner(LINK_ERRORS[code] ?? t("errors.linkGoogleFailed"));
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
      setBanner(t("account.connections.needPasswordTitle"));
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

  useEffect(() => {
    let pendingOk = false;

    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; ok?: boolean; error?: string } | null;
      if (!data || data.type !== "sonae-oauth-link") return;
      if (data.ok) {
        setBanner(null);
        pendingOk = true;
      } else {
        setBanner(LINK_ERRORS[data.error ?? ""] ?? t("errors.linkGoogleFailed"));
      }
    }

    function onFocus() {
      if (!pendingOk) return;
      pendingOk = false;
      void refresh();
      setGoogleConnectTick((t) => t + 1);
    }

    window.addEventListener("message", onMessage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh]);

  const src = avatarSrc(user);
  const initial = avatarInitial(user);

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
            <div className="account-header-row">
              <h1 className="account-heading">{t("account.title")}</h1>
              <button
                type="button"
                className="account-signout-btn"
                onClick={() => setConfirmSignOut(true)}
                disabled={busy}
                title={t("account.signOut")}
              >
                <svg width="17" height="17" viewBox="0 0 18 18" fill="none" aria-hidden="true">
                  <path
                    d="M7 1H3a2 2 0 00-2 2v12a2 2 0 002 2h4M11 13l4-4-4-4M15 9H7"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            <div className="account-avatar-block">
              {loading ? (
                <span className="account-avatar-lg skeleton-bone" aria-hidden="true" />
              ) : (
              <button
                type="button"
                className="account-avatar-btn"
                onClick={onAvatarClick}
                disabled={avatarBusy}
                aria-label={hasAvatar ? t("account.picture.title") : t("account.picture.upload")}
              >
                {src ? (
                  <img className="account-avatar-lg" src={src} alt="" />
                ) : (
                  <span
                    className="account-avatar-lg"
                    style={{ backgroundColor: user?.avatar_color || undefined }}
                  >
                    {initial}
                  </span>
                )}
              </button>
              )}
              {hasAvatar ? (
                <button
                  type="button"
                  className="account-avatar-remove"
                  onClick={() => setAvatarDeleteOpen(true)}
                  disabled={avatarBusy}
                >
                  {t("common.remove")}
                </button>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="account-avatar-input"
                onChange={onFilePicked}
              />
            </div>

            <dl className="account-rows">
              <div
                className={`account-row account-row-action is-editable${nameEditing ? " is-editing" : ""}`}
                onClick={() => { if (!nameEditing) startEditName(); }}
              >
                <dt>{t("account.name.label")}</dt>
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
                        aria-label={t("account.name.save")}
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
                        aria-label={t("common.cancel")}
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
                className="account-row is-editable"
                onClick={() => {
                  if (googleLinked) {
                    toast(t("errors.googleLinkedToast"), "notice");
                  } else {
                    openEmailDialog();
                  }
                }}
              >
                <dt>{t("account.email.label")}</dt>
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
                      {emailLinkSent ? t("account.email.updated") : user?.email || "—"}
                    </WipeCopy>
                  </span>
                  <span className="account-row-edit-btn" aria-hidden="true">
                    <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                      <path d="M1 9.5v2.5h2.5l7.37-7.37a1.77 1.77 0 00-2.5-2.5L1 9.5z" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                </dd>
              </div>
              <div
                className="account-row account-row-action is-editable"
                onClick={openPasswordDialog}
              >
                <dt>{t("account.password.label")}</dt>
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
                        ? t("common.updated")
                        : hasPassword
                          ? "●●●●●●●●"
                          : t("common.notSet")}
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
                  {t("account.password.googleHint")}
                </p>
              ) : null}
            </dl>
          </section>

          <section className="account-panel">
            <h2 className="account-card-title">{t("account.units.title")}</h2>
            <p className="account-hint account-hint-tight">
              {t("account.units.hint")}
            </p>
            <div className="account-units">
              <SegmentedControl
                options={UNIT_OPTIONS}
                value={unitsPref}
                onChange={onUnitsChange}
              />
            </div>
          </section>

          <section className="account-panel">
            <h2 className="account-card-title">{t("account.connections.title")}</h2>
            <div className="account-connection">
              <div className="account-connection-main">
                <span className="account-connection-brand" aria-hidden="true">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
                    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
                    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
                  </svg>
                </span>
                <div>
                  <div className="account-connection-name">{t("account.connections.google")}</div>
                  <div className="account-connection-meta">
                    <WipeCopy
                      morphKey={googleLinked ? `connected-${googleConnectTick}` : "prompt"}
                      animateInitial={false}
                      as="span"
                    >
                      {googleLinked
                        ? t("account.connections.connected")
                        : t("account.connections.notConnected")}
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
                      ? t("account.connections.disconnectTitle")
                       : t("account.connections.needPasswordTitle")
                  }
                >
                  {t("account.connections.disconnect")}
                </button>
              ) : user?.google_oauth_enabled ? (
                <button
                  type="button"
                  className="account-connection-action"
                  onClick={requestLink}
                  disabled={!hasPassword}
                  title={
                    hasPassword
                      ? t("account.connections.connectTitle")
                       : t("account.connections.needPasswordTitle")
                  }
                >
                  {t("account.connections.connect")}
                </button>
              ) : (
                <span className="account-unlinked">{t("common.unavailable")}</span>
              )}
            </div>
          </section>
        </main>
      </div>

      <ConfirmDialog
        open={confirmSignOut}
        title={t("account.signOutConfirm.title")}
        body={t("account.signOutConfirm.body")}
        confirmLabel={t("account.signOutConfirm.label")}
        busyLabel={t("account.signOutConfirm.busy")}
        busy={busy}
        onCancel={() => {
          if (!busy) setConfirmSignOut(false);
        }}
        onConfirm={onLogoutConfirm}
      />

      <PasswordConfirmDialog
        open={disconnectOpen}
        title={t("account.connections.disconnectTitle")}
        body={t("account.connections.disconnectBody")}
        confirmLabel={t("account.connections.disconnect")}
        busyLabel={t("account.connections.disconnecting")}
        failedMessage={t("errors.unlinkGoogleFailed")}
        passwordRequiredMessage={t("account.connections.needPasswordTitle")}
        onClose={() => setDisconnectOpen(false)}
        onConfirm={onDisconnectConfirm}
      />

      <PasswordConfirmDialog
        open={linkOpen}
        title={t("account.connections.connectTitle")}
        body={t("account.connections.connectBody")}
        confirmLabel={t("common.continue")}
        busyLabel={t("brand.opening")}
        failedMessage={t("errors.linkGoogleFailed")}
        passwordRequiredMessage={t("account.connections.needPasswordTitle")}
        onClose={() => setLinkOpen(false)}
        onConfirm={onLinkConfirm}
      />

      <EmailDialog
        open={emailOpen}
        currentEmail={user?.email || ""}
        onClose={() => setEmailOpen(false)}
        onSent={onEmailLinkSent}
      />

      <PasswordDialog
        open={passwordOpen}
        hasPassword={hasPassword}
        onClose={() => setPasswordOpen(false)}
        onSaved={onPasswordSaved}
      />

      {/* Avatar management dialog */}
      {avatarDialogOpen ? (
        <ConfirmDialog
          open
          title={t("account.picture.title")}
          body={t("account.picture.uploadHint")}
          confirmLabel={t("account.picture.upload")}
          busyLabel={t("account.picture.uploading")}
          busy={avatarBusy}
          onCancel={() => setAvatarDialogOpen(false)}
          onConfirm={() => {
            setAvatarDialogOpen(false);
            fileInputRef.current?.click();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={avatarDeleteOpen}
        title={t("account.picture.removeTitle")}
        body={t("account.picture.removeBody")}
        confirmLabel={t("common.remove")}
        busyLabel={t("account.picture.removing")}
        busy={avatarBusy}
        onCancel={() => setAvatarDeleteOpen(false)}
        onConfirm={onAvatarDelete}
      />

    </div>
  );
}
