import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Navigate } from "react-router-dom";
import {
  AuthError,
  apiAdminStats,
  apiAdminWipe,
  type AdminStats,
  type AdminWipeResult,
} from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import { useAuth } from "./auth/AuthContext";
import useConfirmEnter from "./useConfirmEnter";

/** Admin-only danger zone: collection counts + wipe everything except this account. */
export default function AdminPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [lastWipe, setLastWipe] = useState<AdminWipeResult | null>(null);

  useEffect(() => {
    if (!user?.is_admin) return;
    let active = true;
    (async () => {
      try {
        const next = await apiAdminStats();
        if (active) {
          setStats(next);
          setStatsError(null);
        }
      } catch {
        if (active) setStatsError(t("errors.adminLoadFailed"));
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.is_admin, lastWipe]);

  if (!user?.is_admin) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="admin-page">
      <div className="admin-shell">
        <header className="admin-header">
          <h1>{t("admin.title")}</h1>
          <p className="admin-lede">{t("admin.lede")}</p>
        </header>

        <section className="admin-card" aria-labelledby="admin-counts-title">
          <h2 id="admin-counts-title">Collections</h2>
          {statsError ? <p className="admin-error">{statsError}</p> : null}
          {stats ? (
            <ul className="admin-stats">
              <li>
                <span>{t("admin.stats.users")}</span>
                <strong>{stats.users}</strong>
              </li>
              <li>
                <span>{t("admin.stats.routes")}</span>
                <strong>{stats.routes}</strong>
              </li>
              <li>
                <span>{t("admin.stats.routePermissions")}</span>
                <strong>{stats.route_permissions}</strong>
              </li>
              <li>
                <span>{t("admin.stats.sessions")}</span>
                <strong>{stats.sessions}</strong>
              </li>
              <li>
                <span>{t("admin.stats.activities")}</span>
                <strong>{stats.activities}</strong>
              </li>
              <li>
                <span>{t("admin.stats.follows")}</span>
                <strong>{stats.follows}</strong>
              </li>
              <li>
                <span>{t("admin.stats.photos")}</span>
                <strong>{stats.photos}</strong>
              </li>
            </ul>
          ) : !statsError ? (
            <p className="hint">{t("admin.stats.loading")}</p>
          ) : null}
          {lastWipe ? (
            <p className="admin-wipe-result" role="status">
              {t("admin.wipe.result", {
                users: lastWipe.deleted_users,
                routes: lastWipe.deleted_routes,
                other: lastWipe.deleted_sessions,
              })}
            </p>
          ) : null}
        </section>

        <section className="admin-card admin-danger" aria-labelledby="admin-wipe-title">
          <h2 id="admin-wipe-title">{t("admin.wipe.title")}</h2>
          <p>
            Deletes <strong>all routes</strong> (including yours), activities, follows,
            photos, and <strong>every user except</strong> {user.email}. Your login
            stays so you can keep working.
          </p>
          <button
            type="button"
            className="confirm-btn confirm-btn-danger"
            onClick={() => setWipeOpen(true)}
          >
            Wipe all data…
          </button>
        </section>
      </div>

      <AdminWipeDialog
        open={wipeOpen}
        onClose={() => setWipeOpen(false)}
        onWiped={(result) => setLastWipe(result)}
      />
    </div>
  );
}

function AdminWipeDialog({
  open,
  onClose,
  onWiped,
}: {
  open: boolean;
  onClose: () => void;
  onWiped: (result: AdminWipeResult) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const errorId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [password, setPassword] = useState("");
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setPasswordInvalid(false);
    setBusy(false);
    inFlightRef.current = false;
    resetError();
    window.setTimeout(() => passwordRef.current?.focus(), 0);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !inFlightRef.current) onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, resetError]);

  if (!open) return null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;

    if (!password) {
      setPasswordInvalid(true);
      showError(t("errors.passwordRequired"));
      return;
    }
    setPasswordInvalid(false);

    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy(true);
    try {
      const result = await apiAdminWipe(password);
      onWiped(result);
      onClose();
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      if (code === "invalid_credentials") {
        setPasswordInvalid(true);
        showError(t("errors.currentPasswordIncorrect"));
      } else if (code === "password_required") {
        setPasswordInvalid(true);
        showError(t("errors.passwordBeforeGoogle"));
      } else {
        showError(t("errors.wipeFailed"));
      }
    } finally {
      inFlightRef.current = false;
      if (showLoading) setBusy(false);
    }
  }

  return createPortal(
    <div className={enter.rootClassName}>
      <button
        type="button"
        className={enter.backdropClassName}
        aria-label={t("aria.dismiss")}
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <form
        className={enter.dialogClassName}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={error ? errorId : undefined}
        onSubmit={onSubmit}
        onKeyDown={(e) => submitFormOnEnter(e, busy)}
        noValidate
      >
        <h2 id={titleId} className="confirm-title">
          Wipe all data?
        </h2>
        <p className="confirm-copy">
          This permanently deletes every route and every user except your admin
          account. Re-enter your password to confirm.
        </p>
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <AuthField
          ref={passwordRef}
          label={t("auth.fields.currentPassword")}
          type="password"
          autoComplete="current-password"
          value={password}
          invalid={passwordInvalid}
          errorId={errorId}
          disabled={busy}
          onChange={(e) => {
            setPassword(e.target.value);
            setPasswordInvalid(false);
          }}
        />
        <div className="confirm-actions">
          <button
            type="button"
            className="confirm-btn confirm-btn-cancel"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            Cancel
          </button>
          <button type="submit" className="confirm-btn confirm-btn-danger" disabled={busy}>
            {busy ? <Spinner /> : null}
            <WipeCopy morphKey={busy ? "wiping" : "wipe"} animateInitial={false} as="span">
              {busy ? "Wiping…" : "Wipe everything"}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
