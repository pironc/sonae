import { useCallback, useRef, useState } from "react";
import WipeCopy from "./WipeCopy";

/** Banner state for auth forms and account dialogs.
 *
 *  Matches AuthPage: the slot opens once when the first error arrives; a later
 *  different message only wipes the text (via `errorGen`) without collapsing
 *  and re-expanding the bubble. Setting the same message again is a no-op for
 *  the banner (callers still update field `invalid` flags separately). */
export function useFormErrorBanner() {
  const [error, setError] = useState<string | null>(null);
  const [errorGen, setErrorGen] = useState(0);
  const errorRef = useRef<string | null>(null);
  errorRef.current = error;

  const showError = useCallback((message: string) => {
    if (errorRef.current === message) return;
    setError(message);
    setErrorGen((g) => g + 1);
  }, []);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const resetError = useCallback(() => {
    setError(null);
    setErrorGen(0);
  }, []);

  return { error, errorGen, showError, clearError, resetError };
}

/** The animated error banner used across auth forms and account dialogs.
 *
 *  It expands from the top (the `.auth-error-slot` grid-rows morph) and the
 *  message wipes in via {@link WipeCopy} — never a static block that pops in and
 *  shoves the layout below it. Keep errors *above* the fields so surfacing one
 *  grows the form downward rather than nudging the submit button.
 *
 *  Pass `errorGen` from {@link useFormErrorBanner} so a text change wipes in
 *  place; the same gen never re-wipes. Do not clear `error` to null mid-submit
 *  or the slot will collapse and re-open. */
export default function FormErrorBanner({
  error,
  errorGen = 0,
  id,
}: {
  error: string | null;
  /** Bumped when the message changes so WipeCopy re-wipes; stable across
   *  identical retries so the bubble doesn't re-animate. */
  errorGen?: number;
  /** Optional id so invalid fields can point at it via aria-describedby. */
  id?: string;
}) {
  // Keep the last message mounted while the slot closes so we only animate
  // grid-rows/opacity — never unmount the bubble chrome on a text update.
  const shownRef = useRef<string | null>(null);
  if (error) shownRef.current = error;
  const shown = error ?? shownRef.current;

  return (
    <div className={error ? "auth-error-slot is-open" : "auth-error-slot"} aria-live="polite">
      <div className="auth-error-slot-inner">
        <div
          className="auth-error"
          id={id}
          role={error ? "alert" : undefined}
          aria-hidden={error ? undefined : true}
        >
          {shown ? (
            <>
              <svg
                className="auth-error-icon"
                width="16"
                height="16"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M8 4.5v5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <circle cx="8" cy="11.5" r="0.85" fill="currentColor" />
              </svg>
              <WipeCopy morphKey={errorGen} className="auth-error-text" as="span">
                {shown}
              </WipeCopy>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
