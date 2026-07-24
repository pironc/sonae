import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { shareSavedRoute, unshareSavedRoute, updateSavedRoute } from "./api";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import { SegmentedControl } from "./controls";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";
import type { RouteVisibility, SavedRouteDetail } from "./types";

const VISIBILITY_OPTIONS: { value: RouteVisibility; label: string }[] = [
  { value: "private", label: "Private" },
  { value: "shared", label: "Shared" },
  { value: "public", label: "Public" },
];

const VISIBILITY_CAPTION: Record<RouteVisibility, string> = {
  private: "Only you can see this route.",
  shared: "Only the people you add below can open the link.",
  public: "Anyone with the link can view this route.",
};

/** Manage a saved route's visibility and shared members. Unlike the account
 *  form dialogs this is a live-management panel (changes apply immediately),
 *  but it borrows the same modal shell + error-banner conventions. */
export default function ShareDialog({
  open,
  route,
  onClose,
  onUpdated,
}: {
  open: boolean;
  route: SavedRouteDetail | null;
  onClose: () => void;
  onUpdated: (detail: SavedRouteDetail) => void;
}) {
  const titleId = useId();
  const errorId = useId();
  const emailRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [detail, setDetail] = useState<SavedRouteDetail | null>(route);
  const [email, setEmail] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setDetail(route);
    setEmail("");
    setInvalid(false);
    setBusy(false);
    setCopied(false);
    resetError();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, route, resetError]);

  if (!open || !detail) return null;

  const shareUrl = `${window.location.origin}/r/${detail.hash}`;

  function apply(next: SavedRouteDetail) {
    setDetail(next);
    onUpdated(next);
  }

  async function changeVisibility(visibility: RouteVisibility) {
    if (!detail || visibility === detail.visibility || busy) return;
    setBusy(true);
    resetError();
    try {
      apply(await updateSavedRoute(detail.hash, { visibility }));
    } catch (err) {
      console.error(err);
      showError("Couldn't change who can see this route.");
    } finally {
      setBusy(false);
    }
  }

  async function onAddMember(event: FormEvent) {
    event.preventDefault();
    if (!detail || busy) return;
    const value = email.trim();
    if (!value || !value.includes("@")) {
      setInvalid(true);
      showError("Enter the email of the person to share with.");
      return;
    }
    setBusy(true);
    try {
      const next = await shareSavedRoute(detail.hash, value);
      apply(next);
      setEmail("");
      setInvalid(false);
      resetError();
    } catch (err) {
      const code = err instanceof Error ? err.message : "unknown";
      setInvalid(true);
      if (code === "user_not_found") {
        showError("No Sonae account uses that email yet.");
      } else if (code === "cannot_share_with_self") {
        showError("That's your own account.");
      } else {
        showError("Couldn't share with that person. Please try again.");
      }
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  async function removeMember(memberEmail: string) {
    if (!detail || busy) return;
    setBusy(true);
    resetError();
    try {
      apply(await unshareSavedRoute(detail.hash, memberEmail));
    } catch (err) {
      console.error(err);
      showError("Couldn't remove that person. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      console.error(err);
      showError("Couldn't copy the link — select and copy it manually.");
    }
  }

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
      <div
        className={`${enter.dialogClassName} share-dialog`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <h2 id={titleId} className="confirm-title">
          Share route
        </h2>
        <p className="account-hint">{detail.title || "Untitled route"}</p>

        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />

        <label className="field-label">Who can see it</label>
        <SegmentedControl
          options={VISIBILITY_OPTIONS}
          value={detail.visibility}
          onChange={changeVisibility}
        />
        <p className="share-caption">{VISIBILITY_CAPTION[detail.visibility]}</p>

        {detail.visibility !== "private" && (
          <div className="share-link-row">
            <input className="share-link-input" readOnly value={shareUrl} aria-label="Share link" />
            <button type="button" className="confirm-btn confirm-btn-cancel share-copy" onClick={copyLink}>
              <WipeCopy morphKey={copied ? "Copied" : "Copy"} animateInitial={false} as="span">
                {copied ? "Copied" : "Copy"}
              </WipeCopy>
            </button>
          </div>
        )}

        {detail.visibility === "shared" && (
          <>
            <form className="share-add" onSubmit={onAddMember} onKeyDown={(e) => submitFormOnEnter(e, busy)} noValidate>
              <AuthField
                ref={emailRef}
                label="Add someone by email"
                type="email"
                autoComplete="off"
                invalid={invalid}
                errorId={errorId}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (invalid && e.target.value.includes("@")) setInvalid(false);
                }}
              />
              <button type="submit" className="confirm-btn account-modal-save share-add-btn" disabled={busy}>
                Add
              </button>
            </form>

            {detail.members.length > 0 ? (
              <ul className="share-members">
                {detail.members.map((m) => (
                  <li key={m.email}>
                    <span className="share-member-name">{m.display_name || m.email}</span>
                    {m.display_name && <span className="share-member-email">{m.email}</span>}
                    <button
                      type="button"
                      className="share-member-remove"
                      onClick={() => removeMember(m.email)}
                      disabled={busy}
                      aria-label={`Remove ${m.email}`}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="share-caption">No one added yet.</p>
            )}
          </>
        )}

        <div className="confirm-actions account-modal-actions">
          <button type="button" className="confirm-btn account-modal-save" onClick={onClose} disabled={busy}>
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
