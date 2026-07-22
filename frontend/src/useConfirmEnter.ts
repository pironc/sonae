import { useLayoutEffect, useState } from "react";

/** One-shot enter animation for confirm *dialogs* (not the gray backdrop).
 *
 *  Reference: `EmailDialog`. The dimmed backdrop must stay visually static for
 *  the life of the open overlay — never animate it, and never `disabled={busy}`
 *  it (global `button:disabled { opacity: 0.4 }` fades the gray during the API
 *  check that surfaces “Current password is incorrect”). Only the dialog card
 *  uses `.is-entering`, cleared on a timer so a later error/busy re-render
 *  cannot replay the entrance. */
export default function useConfirmEnter(open: boolean) {
  const [entering, setEntering] = useState(false);

  useLayoutEffect(() => {
    if (!open) {
      setEntering(false);
      return;
    }
    setEntering(true);
    // Slightly longer than confirm-dialog-in (0.22s). Timeout — not animationend —
    // so a child WipeCopy/banner animation cannot keep `entering` stuck true,
    // and prefers-reduced-motion (animation: none) still clears the class.
    const t = window.setTimeout(() => setEntering(false), 280);
    return () => clearTimeout(t);
  }, [open]);

  return {
    entering,
    rootClassName: "confirm-root",
    backdropClassName: "confirm-backdrop",
    dialogClassName: entering
      ? "confirm-dialog account-modal is-entering"
      : "confirm-dialog account-modal",
    plainDialogClassName: entering ? "confirm-dialog is-entering" : "confirm-dialog",
  };
}
