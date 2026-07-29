import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { AuthError, apiSetPassword } from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";

/** Modal for setting or changing the account password. Follows EmailDialog's
 *  validation pattern: owns field/busy/error state, checks every field in one
 *  client-side pass (red borders + FormErrorBanner), skips busy spinner when a
 *  banner is already open, and wipes changing labels via WipeCopy. */
export default function PasswordDialog({
  open,
  hasPassword,
  onClose,
  onSaved,
}: {
  open: boolean;
  hasPassword: boolean;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const errorId = useId();
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [invalid, setInvalid] = useState({ current: false, next: false, confirm: false });
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setCurrentPassword("");
    setPassword("");
    setPassword2("");
    setInvalid({ current: false, next: false, confirm: false });
    setBusy(false);
    inFlightRef.current = false;
    resetError();
    firstFieldRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, resetError]);

  if (!open) return null;

  function showFieldError(
    message: string,
    fields: { current: boolean; next: boolean; confirm: boolean },
  ) {
    setInvalid(fields);
    showError(message);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;

    // Validate all fields client-side in one pass (EmailDialog pattern) — light
    // every bad field, never clear the banner to null mid-submit.
    const currentBad = hasPassword && !currentPassword;
    const nextBad = password.length < 8;
    const confirmBad = password2.length < 8 || password !== password2;
    if (currentBad || nextBad || confirmBad) {
      showFieldError(
        currentBad
          ? t("errors.passwordRequired")
          : nextBad
            ? t("errors.passwordTooShort")
            : t("errors.passwordsDontMatch"),
        {
          current: currentBad,
          next: nextBad || confirmBad,
          confirm: nextBad || confirmBad,
        },
      );
      return;
    }

    // If a banner is already up, skip the busy/spinner state — retries
    // shouldn't flash t("account.password.saving") over an existing error.
    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy(true);
    try {
      await apiSetPassword(password, hasPassword ? currentPassword : null);
      await onSaved();
      onClose();
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      if (code === "invalid_credentials") {
        showFieldError(t("errors.currentPasswordIncorrect"), {
          current: true,
          next: false,
          confirm: false,
        });
      } else {
        showError(t("errors.passwordUpdateFailed"));
      }
      console.error(err);
    } finally {
      inFlightRef.current = false;
      if (showLoading) setBusy(false);
    }
  }

  return createPortal(
    <div className={enter.rootClassName} role="presentation">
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
        onSubmit={onSubmit}
        onKeyDown={(e) => submitFormOnEnter(e, busy)}
        noValidate
      >
        <h2 id={titleId} className="confirm-title">
          {hasPassword ? t("account.password.change") : t("account.password.set")}
        </h2>
        {!hasPassword ? (
          <p className="account-hint">
            Add a password to sign in with email, or to unlink Google later.
          </p>
        ) : null}
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        {hasPassword ? (
          <AuthField
            ref={firstFieldRef}
            label={t("auth.fields.currentPassword")}
            type="password"
            autoComplete="current-password"
            invalid={invalid.current}
            errorId={errorId}
            value={currentPassword}
            onChange={(e) => {
              const v = e.target.value;
              setCurrentPassword(v);
              if (invalid.current && v.length > 0) {
                setInvalid((prev) => ({ ...prev, current: false }));
              }
            }}
            required
          />
        ) : null}
        <AuthField
          ref={hasPassword ? undefined : firstFieldRef}
          label={t("auth.fields.newPassword")}
          type="password"
          autoComplete="new-password"
          placeholder={t("auth.fields.passwordPlaceholder")}
          invalid={invalid.next}
          errorId={errorId}
          value={password}
          onChange={(e) => {
            const v = e.target.value;
            setPassword(v);
            if (invalid.next && v.length >= 8) {
              setInvalid((prev) => ({ ...prev, next: false }));
            }
            // Confirm stays red until it matches the (now possibly updated) password.
            if (invalid.confirm && password2.length >= 8 && password2 === v) {
              setInvalid((prev) => ({ ...prev, confirm: false }));
            }
          }}
          required
        />
        <AuthField
          label={t("auth.fields.confirmPassword")}
          type="password"
          autoComplete="new-password"
          placeholder={t("auth.fields.confirmPlaceholder")}
          invalid={invalid.confirm}
          errorId={errorId}
          value={password2}
          onChange={(e) => {
            const v = e.target.value;
            setPassword2(v);
            if (invalid.confirm && v.length >= 8 && v === password) {
              setInvalid((prev) => ({ ...prev, confirm: false }));
            }
          }}
          required
        />
        <div className="confirm-actions account-modal-actions">
          <button
            type="button"
            className="confirm-btn confirm-btn-cancel"
            onClick={onClose}
            disabled={busy}
          >
            {t("common.cancel")}
          </button>
          <button type="submit" className="confirm-btn account-modal-save" disabled={busy}>
            {busy ? <Spinner /> : null}
            <WipeCopy
              morphKey={busy ? t("account.password.saving") : hasPassword ? t("account.password.update") : t("account.password.set")}
              animateInitial={false}
              as="span"
            >
              {busy ? t("account.password.saving") : hasPassword ? t("account.password.update") : t("account.password.set")}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
