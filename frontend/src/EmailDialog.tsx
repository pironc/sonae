import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { AuthError, apiChangeEmail } from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Modal for changing the account email. Same shape as PasswordDialog: owns
 *  field/busy/error state, validates all fields in one client-side pass, never
 *  clears the banner mid-submit, skips busy when a banner is already open, and
 *  closes on success so the Settings row can flash (no stacked "inbox" state). */
export default function EmailDialog({
  open,
  currentEmail,
  onClose,
  onSent,
}: {
  open: boolean;
  currentEmail: string;
  onClose: () => void;
  /** Called after the confirmation email is queued (or logged). Dialog closes. */
  onSent: (pendingEmail: string, emailSent: boolean) => void;
}) {
  const titleId = useId();
  const errorId = useId();
  const firstFieldRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [email, setEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [invalid, setInvalid] = useState({ email: false, password: false });
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setEmail("");
    setCurrentPassword("");
    setInvalid({ email: false, password: false });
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

  function showFieldError(message: string, fields: { email: boolean; password: boolean }) {
    setInvalid(fields);
    showError(message);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;

    const next = email.trim();
    const emailBad = !next || !EMAIL_RE.test(next);
    const sameEmail = !emailBad && next.toLowerCase() === currentEmail.trim().toLowerCase();
    const passwordBad = !currentPassword;
    if (emailBad || sameEmail || passwordBad) {
      showFieldError(
        emailBad
          ? "Enter a valid email address."
          : sameEmail
            ? "That's already your email."
            : "Enter your current password.",
        { email: emailBad || sameEmail, password: passwordBad },
      );
      return;
    }

    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy(true);
    try {
      const result = await apiChangeEmail(next, currentPassword);
      onSent(result.email, result.email_sent);
      onClose();
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      if (code === "invalid_credentials") {
        showFieldError("Current password is incorrect.", { email: false, password: true });
      } else if (code === "email_taken") {
        showFieldError("That email is already in use.", { email: true, password: false });
      } else if (code === "google_linked") {
        showError("Unlink Google before changing your email.");
      } else {
        showError("Couldn't send the confirmation email. Please try again.");
      }
      console.error(err);
    } finally {
      inFlightRef.current = false;
      if (showLoading) setBusy(false);
    }
  }

  const submitLabel = busy ? "Saving…" : "Update email";

  return createPortal(
    <div className={enter.rootClassName} role="presentation">
      <button
        type="button"
        className={enter.backdropClassName}
        aria-label="Dismiss"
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
          Change email
        </h2>
        <p className="account-hint">
          You'll use the new address to sign in. Your current email is{" "}
          <strong>{currentEmail}</strong>.
        </p>
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <AuthField
          ref={firstFieldRef}
          label="New email"
          type="email"
          autoComplete="email"
          invalid={invalid.email}
          errorId={errorId}
          value={email}
          onChange={(e) => {
            const v = e.target.value;
            setEmail(v);
            if (invalid.email && EMAIL_RE.test(v.trim())) {
              setInvalid((prev) => ({ ...prev, email: false }));
            }
          }}
          required
        />
        <AuthField
          label="Current password"
          type="password"
          autoComplete="current-password"
          invalid={invalid.password}
          errorId={errorId}
          value={currentPassword}
          onChange={(e) => {
            const v = e.target.value;
            setCurrentPassword(v);
            if (invalid.password && v.length > 0) {
              setInvalid((prev) => ({ ...prev, password: false }));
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
            Cancel
          </button>
          <button type="submit" className="confirm-btn account-modal-save" disabled={busy}>
            {busy ? <Spinner /> : null}
            <WipeCopy morphKey={submitLabel} animateInitial={false} as="span">
              {submitLabel}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
