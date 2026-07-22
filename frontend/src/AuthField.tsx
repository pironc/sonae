import { forwardRef, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";

type AuthFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className"> & {
  /** Visible label text above the input. */
  label: ReactNode;
  /** Red border when true (paired with a message in the FormErrorBanner). */
  invalid?: boolean;
  /** id of the FormErrorBanner to link via aria-describedby when invalid. */
  errorId?: string;
  /** Show the red required asterisk (default true — matches the auth screen). */
  requiredMark?: boolean;
};

/** Enter in an input = same path as clicking the form's primary submit.
 *  Needed for `type="email"` (and matches AuthPage): browsers don't always
 *  fire submit from Enter the way a click on the CTA does. */
export function submitFormOnEnter(event: KeyboardEvent<HTMLFormElement>, busy = false) {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  const target = event.target as HTMLElement;
  if (target.tagName !== "INPUT") return;
  event.preventDefault();
  if (busy) return;
  event.currentTarget.requestSubmit();
}

/** The one labelled text field used across the auth screen and account dialogs,
 *  so every form field looks and behaves identically: label + red required
 *  asterisk, `aria-invalid` red border, and `aria-describedby` pointing at the
 *  shared error banner. Forwards its ref so callers can focus it. */
const AuthField = forwardRef<HTMLInputElement, AuthFieldProps>(function AuthField(
  { label, invalid, errorId, requiredMark = true, ...input },
  ref,
) {
  return (
    <label className="auth-field">
      <span>
        {label}
        {requiredMark ? (
          <>
            {" "}
            <span className="auth-required" aria-hidden="true">
              *
            </span>
          </>
        ) : null}
      </span>
      <input
        {...input}
        ref={ref}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid && errorId ? errorId : undefined}
      />
    </label>
  );
});

export default AuthField;
