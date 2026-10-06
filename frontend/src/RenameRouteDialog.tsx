import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { updateSavedRoute } from "./api";
import type { SavedRouteDetail, SavedRouteSummary } from "./types";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";

/** Modal for renaming a saved route. Same shape as EmailDialog: owns
 *  field/busy/error state, validates before the API call, never clears the
 *  banner mid-submit, skips busy when a banner is already open, and closes on
 *  success. An unchanged name just closes. */
export default function RenameRouteDialog({
  open,
  route,
  onClose,
  onRenamed,
}: {
  open: boolean;
  route: Pick<SavedRouteSummary, "hash" | "title"> | null;
  onClose: () => void;
  onRenamed: (next: SavedRouteDetail) => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const errorId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [name, setName] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setName(route?.title ?? "");
    setInvalid(false);
    setBusy(false);
    inFlightRef.current = false;
    resetError();
    // Focus and select so typing replaces the current name.
    window.setTimeout(() => fieldRef.current?.select(), 0);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Reset only when the dialog opens, not when `route` refreshes underneath.
  }, [open, resetError]);

  if (!open || !route) return null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!route || busy || inFlightRef.current) return;

    const next = name.trim();
    if (!next) {
      setInvalid(true);
      showError(t("routes.save.enterName"));
      return;
    }
    if (next === (route.title ?? "").trim()) {
      onClose();
      return;
    }

    const showLoading = error === null;
    inFlightRef.current = true;
    if (showLoading) setBusy(true);
    try {
      onRenamed(await updateSavedRoute(route.hash, { title: next }));
      onClose();
    } catch (err) {
      showError(t("routes.save.failed"));
      console.error(err);
    } finally {
      inFlightRef.current = false;
      if (showLoading) setBusy(false);
    }
  }

  const submitLabel = busy ? t("routes.save.saving") : t("common.save");

  return createPortal(
    <div className="confirm-root" role="presentation">
      <button
        type="button"
        className="confirm-backdrop"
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
          {t("routes.rename.title")}
        </h2>
        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />
        <AuthField
          ref={fieldRef}
          label={t("routes.save.name")}
          type="text"
          autoComplete="off"
          maxLength={200}
          invalid={invalid}
          errorId={errorId}
          value={name}
          onChange={(e) => {
            const v = e.target.value;
            setName(v);
            if (invalid && v.trim()) setInvalid(false);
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
