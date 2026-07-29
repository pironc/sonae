import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { AuthError } from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";

/** Step-up password confirmation before a sensitive action (link/unlink Google).
 *
 *  Same ownership model as EmailDialog / PasswordDialog: owns field, busy, and
 *  error state; validates; awaits `onConfirm`; surfaces failures in-place (red
 *  field + banner, password kept). Banner opens once, then only wipes text on a
 *  new message — never clear the error to null mid-submit. Callers that need a
 *  popup (Google link) must verify the password inside `onConfirm` *before*
 *  opening any window so a bad password never starts OAuth. */
export default function PasswordConfirmDialog({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  busyLabel,
  failedMessage = "Couldn't confirm. Please try again.",
  passwordRequiredMessage = "Set a password before continuing.",
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  busyLabel?: string;
  failedMessage?: string;
  passwordRequiredMessage?: string;
  onConfirm: (password: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const errorId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const { t } = useTranslation();
  const resolvedBusyLabel = busyLabel ?? t("common.working");
  const enter = useConfirmEnter(open);

  const [password, setPassword] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setInvalid(false);
    setBusy(false);
    inFlightRef.current = false;
    resetError();
    fieldRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, resetError]);

  if (!open) return null;

  function showFieldError(message: string) {
    setInvalid(true);
    showError(message);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;

    // Don't clear an already-open banner: a new error should wipe the text in
    // place instead of collapsing/expanding the bubble again.
    if (!password) {
      showFieldError(t("errors.passwordRequired"));
      return;
    }

    // If a banner is already up, skip the busy/spinner state — retries
    // shouldn't flash the busy label over an existing error.
    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy(true);
    try {
      await onConfirm(password);
      onClose();
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      if (code === "invalid_credentials") {
        showFieldError(t("errors.currentPasswordIncorrect"));
      } else if (code === "password_required") {
        showFieldError(passwordRequiredMessage);
      } else {
        showError(failedMessage);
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
          {title}
        </h2>
        {body ? <p className="account-hint">{body}</p> : null}
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <AuthField
          ref={fieldRef}
          label={t("auth.fields.currentPassword")}
          type="password"
          autoComplete="current-password"
          invalid={invalid}
          errorId={errorId}
          value={password}
          onChange={(e) => {
            const v = e.target.value;
            setPassword(v);
            if (invalid && v.length > 0) setInvalid(false);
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
            <WipeCopy morphKey={busy ? resolvedBusyLabel : confirmLabel} animateInitial={false} as="span">
              {busy ? resolvedBusyLabel : confirmLabel}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
