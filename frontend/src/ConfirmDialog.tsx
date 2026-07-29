import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";

/** Lightweight confirm modal — Cancel (secondary) + confirm (danger by default). */
export default function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  busyLabel,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  busyLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const resolvedCancel = cancelLabel ?? t("common.cancel");
  const resolvedConfirm = confirmLabel ?? t("common.confirm");
  const resolvedBusy = busyLabel ?? t("common.working");
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const enter = useConfirmEnter(open);

  useEffect(() => {
    if (!open) return;
    cancelRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onCancelRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  if (!open) return null;

  const actionLabel = busy ? resolvedBusy : resolvedConfirm;

  return createPortal(
    <div className={enter.rootClassName} role="presentation">
      <button
        type="button"
        className={enter.backdropClassName}
        aria-label={t("aria.dismiss")}
        onClick={() => {
          if (!busy) onCancel();
        }}
      />
      <div
        className={enter.plainDialogClassName}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="confirm-title">
          {title}
        </h2>
        {body ? <div className="confirm-body">{body}</div> : null}
        <div className="confirm-actions">
          <button
            ref={cancelRef}
            type="button"
            className="confirm-btn confirm-btn-cancel"
            onClick={onCancel}
            disabled={busy}
          >
            {resolvedCancel}
          </button>
          <button
            type="button"
            className="confirm-btn confirm-btn-danger"
            onClick={onConfirm}
            disabled={busy}
          >
            <WipeCopy morphKey={actionLabel} animateInitial={false} as="span">
              {actionLabel}
            </WipeCopy>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
