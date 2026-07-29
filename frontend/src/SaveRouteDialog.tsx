import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import AuthField, { submitFormOnEnter } from "./AuthField";
import FormErrorBanner, { useFormErrorBanner } from "./FormErrorBanner";
import { SegmentedControl } from "./controls";
import Spinner from "./Spinner";
import WipeCopy from "./WipeCopy";
import useConfirmEnter from "./useConfirmEnter";
import type { RouteVisibility } from "./types";

export type SaveRouteFormValues = {
  title: string;
  description: string;
  visibility: Extract<RouteVisibility, "private" | "public">;
  is_favourite: boolean;
};

const PRIVACY_OPTION_VALUES: {
  value: SaveRouteFormValues["visibility"];
  label: string;
}[] = [
  { value: "public", label: "routes.save.everyone" },
  { value: "private", label: "routes.save.onlyYou" },
];

/** Collect title, description, privacy, and favourite before save.
 *  Mirrors Strava's Save route modal; {t("routes.save.editRoute")} just dismisses. */
export default function SaveRouteDialog({
  open,
  defaultTitle,
  defaultDescription = null,
  defaultVisibility = "private",
  defaultFavourite = false,
  busy,
  onClose,
  onSave,
}: {
  open: boolean;
  defaultTitle: string | null;
  defaultDescription?: string | null;
  defaultVisibility?: SaveRouteFormValues["visibility"];
  defaultFavourite?: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (values: SaveRouteFormValues) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const errorId = useId();
  const descId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const enter = useConfirmEnter(open);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] =
    useState<SaveRouteFormValues["visibility"]>("private");
  const [favourite, setFavourite] = useState(false);
  const [titleInvalid, setTitleInvalid] = useState(false);
  const inFlightRef = useRef(false);
  const { error, errorGen, showError, resetError } = useFormErrorBanner();

  useEffect(() => {
    if (!open) return;
    setTitle((defaultTitle || "").trim());
    setDescription((defaultDescription || "").trim());
    setVisibility(defaultVisibility);
    setFavourite(defaultFavourite);
    setTitleInvalid(false);
    inFlightRef.current = false;
    resetError();
    window.setTimeout(() => nameRef.current?.focus(), 0);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !inFlightRef.current) onCloseRef.current();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    open,
    defaultTitle,
    defaultDescription,
    defaultVisibility,
    defaultFavourite,
    resetError,
  ]);

  if (!open) return null;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || inFlightRef.current) return;
    const trimmed = title.trim();
    if (!trimmed) {
      setTitleInvalid(true);
      showError(t("routes.save.enterName"));
      return;
    }
    setTitleInvalid(false);
    inFlightRef.current = true;
    try {
      await onSave({
        title: trimmed,
        description: description.trim(),
        visibility,
        is_favourite: favourite,
      });
    } catch (err) {
      console.error(err);
      showError(t("routes.save.failed"));
    } finally {
      inFlightRef.current = false;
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
        className={`${enter.dialogClassName} save-route-dialog`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={error ? errorId : undefined}
        onSubmit={onSubmit}
        onKeyDown={(e) => submitFormOnEnter(e, busy)}
        noValidate
      >
        <h2 id={titleId} className="confirm-title">
          {t("routes.save.title")}
        </h2>

        <FormErrorBanner error={error} errorGen={errorGen} id={errorId} />

        <AuthField
          ref={nameRef}
          label={t("routes.save.name")}
          type="text"
          autoComplete="off"
          maxLength={200}
          placeholder={t("routes.save.namePlaceholder")}
          value={title}
          invalid={titleInvalid}
          errorId={errorId}
          disabled={busy}
          onChange={(e) => {
            const v = e.target.value;
            setTitle(v);
            if (titleInvalid && v.trim()) setTitleInvalid(false);
          }}
        />

        <label className="auth-field" htmlFor={descId}>
          <span>{t("routes.save.description")}</span>
          <textarea
            id={descId}
            className="auth-textarea"
            rows={4}
            maxLength={4000}
            placeholder={t("routes.save.descriptionPlaceholder")}
            value={description}
            disabled={busy}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>

        <div className="save-route-privacy">
          <span className="field-label">{t("routes.save.privacy")}</span>
          <SegmentedControl
            options={PRIVACY_OPTION_VALUES.map(o => ({ ...o, label: t(o.label) }))}
            value={visibility}
            onChange={setVisibility}
          />
          <p className="share-caption">
            {visibility === "public"
              ? t("routes.share.visibility.public.caption")
              : t("routes.share.visibility.private.caption")}
          </p>
        </div>

        <div className="save-route-favourite">
          <div>
            <span className="save-route-favourite-label">{t("routes.save.favourite")}</span>
            <p className="share-caption">{t("routes.save.favouriteCaption")}</p>
          </div>
          <button
            type="button"
            className={`route-star-btn${favourite ? " is-on" : ""}`}
            aria-pressed={favourite}
            aria-label={favourite ? t("routes.favourites.remove") : t("routes.favourites.add")}
            disabled={busy}
            onClick={() => setFavourite((v) => !v)}
          >
            <StarIcon filled={favourite} />
          </button>
        </div>

        <div className="confirm-actions">
          <button
            type="button"
            className="confirm-btn confirm-btn-cancel"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            {t("routes.save.editRoute")}
          </button>
          <button type="submit" className="confirm-btn account-modal-save" disabled={busy}>
            {busy ? <Spinner /> : null}
            <WipeCopy morphKey={busy ? "saving" : "save"} animateInitial={false} as="span">
              {busy ? t("routes.save.saving") : t("routes.save.saveRoute")}
            </WipeCopy>
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      {filled ? (
        <path
          fill="currentColor"
          d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.7 6.6 19.6l1-6.1L3.2 9.2l6.1-.9L12 2.8z"
        />
      ) : (
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          d="M12 2.8l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 16.7 6.6 19.6l1-6.1L3.2 9.2l6.1-.9L12 2.8z"
        />
      )}
    </svg>
  );
}
