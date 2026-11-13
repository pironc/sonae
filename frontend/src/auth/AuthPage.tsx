import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { flushSync } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthError } from "../api";
import WipeCopy from "../WipeCopy";
import LanguageSelector from "../LanguageSelector";
import { AuthRidges, AuthSide } from "./AuthSide";
import { useAuth } from "./AuthContext";
import GoogleButton from "./GoogleButton";
import Spinner from "../Spinner";
import LogoMark from "../LogoMark";
import { submitFormOnEnter } from "../AuthField";

type Mode = "login" | "register";

/** After this idle with no field focused, printable keys go into the email input. */
const TYPE_TO_EMAIL_ARM_MS = 450;

import { useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "../usePageTitle";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const emailBad = (v: string) => !EMAIL_RE.test(v.trim());
const passwordBad = (v: string, mode: Mode) =>
  mode === "login" ? v.length === 0 : v.length < 8;

interface InvalidFields {
  email: boolean;
  password: boolean;
  confirm: boolean;
}

const CLEAR_INVALID: InvalidFields = { email: false, password: false, confirm: false };

/** Full-width wipe slot so every line finishes in the same duration (not content-width). */
export default function AuthPage() {
  const { t } = useTranslation();
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const mode: Mode = location.pathname.startsWith("/register") ? "register" : "login";
  usePageTitle(pageTitle(t(mode === "register" ? "pageTitle.register" : "auth.login.submit")));
  const from = (location.state as { from?: string } | null)?.from ?? "/";

  const FRIENDLY: Record<string, string> = {
    invalid_credentials: t("errors.invalidCredentials"),
    account_exists: t("errors.accountExists"),
  };

  const copy =
    mode === "login"
      ? {
          title: t("auth.login.title"),
          sub: t("auth.login.subtitle"),
          submit: t("auth.login.submit"),
          busy: t("auth.login.busy"),
          altLead: t("auth.login.footer"),
          altLink: { to: "/register", label: t("auth.login.footerLink") },
        }
      : {
          title: t("auth.register.title"),
          sub: t("auth.register.subtitle"),
          submit: t("auth.register.submit"),
          busy: t("auth.register.busy"),
          altLead: t("auth.register.footer"),
          altLink: { to: "/login", label: t("auth.register.footerLink") },
        };

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  /** Which inputs get a red border — messages always live in the banner. */
  const [invalid, setInvalid] = useState<InvalidFields>(CLEAR_INVALID);
  const [error, setError] = useState<string | null>(null);
  /** Only advances when banner copy changes — same message must not re-wipe. */
  const [errorGen, setErrorGen] = useState(0);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const emailValueRef = useRef("");
  const typeArmedRef = useRef(false);
  const typeArmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  busyRef.current = busy;
  emailValueRef.current = email;

  useEffect(() => {
    setError(null);
    setInvalid(CLEAR_INVALID);
    setPassword("");
    setPassword2("");
  }, [mode]);

  // Type-to-email: when no field is focused for a beat, printable keys mean
  // "start typing the email" (common login-screen pattern).
  useEffect(() => {
    function fieldFocused() {
      const el = document.activeElement;
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        el.isContentEditable
      );
    }

    function clearArmTimer() {
      if (typeArmTimerRef.current !== null) {
        clearTimeout(typeArmTimerRef.current);
        typeArmTimerRef.current = null;
      }
    }

    function disarm() {
      clearArmTimer();
      typeArmedRef.current = false;
    }

    function armSoon() {
      clearArmTimer();
      typeArmedRef.current = false;
      typeArmTimerRef.current = setTimeout(() => {
        if (!fieldFocused()) typeArmedRef.current = true;
      }, TYPE_TO_EMAIL_ARM_MS);
    }

    function onFocusIn() {
      if (fieldFocused()) disarm();
      else armSoon();
    }

    function onFocusOut() {
      // Focus may land on another field in the same tick.
      queueMicrotask(() => {
        if (fieldFocused()) disarm();
        else armSoon();
      });
    }

    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (!typeArmedRef.current || busyRef.current) return;
      if (event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.isComposing) return;
      if (fieldFocused()) return;
      // Printable char only — not Tab/Enter/arrows/shortcuts.
      if (event.key.length !== 1) return;
      if (event.key === " ") return;

      event.preventDefault();
      disarm();
      const ch = event.key;
      const input = emailRef.current;
      if (!input) return;
      const next = emailValueRef.current + ch;
      emailValueRef.current = next;
      input.focus();
      setEmail(next);
      if (!emailBad(next)) {
        setInvalid((inv) => (inv.email ? { ...inv, email: false } : inv));
      }
    }

    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("keydown", onKeyDown);
    if (fieldFocused()) disarm();
    else armSoon();

    return () => {
      clearArmTimer();
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mode]);

  function showBannerError(message: string, fields: InvalidFields) {
    setInvalid(fields);
    if (error === message) return;
    setError(message);
    setErrorGen((g) => g + 1);
  }

  function clearFieldInvalid(field: keyof InvalidFields) {
    setInvalid((prev) => {
      if (!prev[field]) return prev;
      return { ...prev, [field]: false };
    });
  }

  // Drop the banner once nothing is highlighted anymore.
  useEffect(() => {
    if (!invalid.email && !invalid.password && !invalid.confirm && error) {
      setError(null);
    }
  }, [invalid, error]);

  /** Clear the password from the DOM before leaving this mode so Safari/macOS
   *  doesn't offer to save credentials for a switch that isn't a real signup/login. */
  function onSwitchMode() {
    flushSync(() => {
      setPassword("");
      setPassword2("");
      setInvalid(CLEAR_INVALID);
      setError(null);
    });
  }

  function validate(): boolean {
    const emailInvalid = emailBad(email);
    const passwordInvalid = passwordBad(password, mode);
    // Register: if either new-password field isn't properly filled, light both.
    const confirmInvalid =
      mode === "register" && (passwordInvalid || password !== password2);

    if (!emailInvalid && !passwordInvalid && !confirmInvalid) return true;

    const message =
      emailInvalid && passwordInvalid
        ? t("errors.invalidCredentials")
        : emailInvalid
          ? t("errors.invalidEmail")
          : mode === "login"
            ? t("errors.passwordRequired")
            : passwordInvalid
              ? t("errors.passwordTooShort")
              : t("errors.passwordsDontMatch");

    showBannerError(message, {
      email: emailInvalid,
      password: passwordInvalid || confirmInvalid,
      confirm: confirmInvalid,
    });
    return false;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Don't clear an already-open banner here: a new error should wipe the
    // text in place instead of collapsing/expanding the bubble again.
    if (!validate()) return;
    // If a banner is already up, skip the busy/spinner state — retries
    // shouldn't flash "Signing in…" over an existing error.
    const showLoading = error === null;
    if (showLoading) setBusy(true);
    try {
      if (mode === "login") {
        await login(email, password);
        navigate(from, { replace: true });
      } else {
        await register(email, password);
        navigate("/", { replace: true });
      }
    } catch (err) {
      const code = err instanceof AuthError ? err.code : "unknown";
      const fallback =
        mode === "login"
          ? t("errors.signInFailed")
          : t("errors.createAccountFailed");
      const message = FRIENDLY[code] ?? fallback;
      // Credential / unknown failures: both fields. Account-exists: email only.
      const fields: InvalidFields =
        code === "account_exists"
          ? { email: true, password: false, confirm: false }
          : { email: true, password: true, confirm: mode === "register" };
      showBannerError(message, fields);
      console.error(err);
    } finally {
      if (showLoading) setBusy(false);
    }
  }

  /** Enter in email/password = same path as clicking Sign in / Create account. */
  function onFormKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    submitFormOnEnter(event, busy);
  }

  return (
    <div className="auth-screen is-split">
      <AuthRidges />
      <AuthSide />
      <div className="auth-card">
        <form
          className="auth-form"
          onSubmit={onSubmit}
          onKeyDown={onFormKeyDown}
          noValidate
        >
          <header className="auth-card-header">
            <div className="auth-card-brand">
              <LogoMark />
              <h1>Sonae</h1>
            </div>
            <LanguageSelector />
          </header>

          <WipeCopy morphKey={mode} className="auth-title" as="h2">
            {copy.title}
          </WipeCopy>
          <WipeCopy morphKey={mode} className="auth-sub" as="p">
            {copy.sub}
          </WipeCopy>

          <div
            className={error ? "auth-error-slot is-open" : "auth-error-slot"}
            aria-live="polite"
          >
            <div className="auth-error-slot-inner">
              <div
                className="auth-error"
                id="auth-banner-error"
                role={error ? "alert" : undefined}
                aria-hidden={error ? undefined : true}
              >
                {error ? (
                  <>
                    <svg
                      className="auth-error-icon"
                      width="16"
                      height="16"
                      viewBox="0 0 16 16"
                      aria-hidden="true"
                    >
                      <circle
                        cx="8"
                        cy="8"
                        r="7"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                      />
                      <path
                        d="M8 4.5v5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                      <circle cx="8" cy="11.5" r="0.85" fill="currentColor" />
                    </svg>
                    <WipeCopy morphKey={errorGen} className="auth-error-text" as="span">
                      {error}
                    </WipeCopy>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <label className="auth-field">
            <span>
              {t("auth.fields.email")}{" "}
              <span className="auth-required" aria-hidden="true">
                {t("auth.fields.required")}
              </span>
            </span>
            <input
              ref={emailRef}
              type="email"
              name="email"
              id="email"
              value={email}
              onChange={(e) => {
                const value = e.target.value;
                setEmail(value);
                if (invalid.email && !emailBad(value)) clearFieldInvalid("email");
              }}
              autoComplete="username"
              placeholder={t("auth.fields.emailPlaceholder")}
              aria-invalid={invalid.email || undefined}
              aria-describedby={invalid.email && error ? "auth-banner-error" : undefined}
              required
              autoFocus
            />
          </label>
          <label className="auth-field">
            <span>
              {t("auth.fields.password")}{" "}
              <span className="auth-required" aria-hidden="true">
                {t("auth.fields.required")}
              </span>
            </span>
            <input
              type="password"
              name="password"
              id={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => {
                const value = e.target.value;
                setPassword(value);
                if (invalid.password && !passwordBad(value, mode)) {
                  clearFieldInvalid("password");
                }
                if (
                  mode === "register" &&
                  invalid.confirm &&
                  password2.length >= 8 &&
                  password2 === value
                ) {
                  clearFieldInvalid("confirm");
                }
              }}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              placeholder={mode === "register" ? t("auth.fields.passwordPlaceholder") : undefined}
              aria-invalid={invalid.password || undefined}
              aria-describedby={invalid.password && error ? "auth-banner-error" : undefined}
              required
            />
          </label>
          {mode === "register" ? (
            <label className="auth-field">
              <span>
                {t("auth.fields.confirmPassword")}{" "}
                <span className="auth-required" aria-hidden="true">
                  {t("auth.fields.required")}
                </span>
              </span>
              <input
                type="password"
                name="password-confirm"
                id="new-password-confirm"
                value={password2}
                onChange={(e) => {
                  const value = e.target.value;
                  setPassword2(value);
                  if (invalid.confirm && value.length >= 8 && value === password) {
                    clearFieldInvalid("confirm");
                  }
                }}
                autoComplete="new-password"
                placeholder={t("auth.fields.confirmPlaceholder")}
                aria-invalid={invalid.confirm || undefined}
                aria-describedby={invalid.confirm && error ? "auth-banner-error" : undefined}
                required
              />
            </label>
          ) : null}

          <button
            type="submit"
            className="auth-submit"
            disabled={busy}
            /* Keep focus in the field so blur doesn't race submit validation. */
            onMouseDown={(e) => e.preventDefault()}
          >
            {busy ? (
              <>
                <Spinner />
                <WipeCopy morphKey={copy.busy} as="span">
                  {copy.busy}
                </WipeCopy>
              </>
            ) : (
              <WipeCopy morphKey={mode} as="span">
                {copy.submit}
              </WipeCopy>
            )}
          </button>
        </form>

        <GoogleButton label={t("auth.google.label")} />

        {/* Outside the <form> so a mode switch isn't "abandoning" credentials. */}
        <WipeCopy morphKey={mode} className="auth-alt" as="p">
          {copy.altLead}{" "}
          <Link to={copy.altLink.to} onClick={onSwitchMode}>
            {copy.altLink.label}
          </Link>
        </WipeCopy>

      </div>
    </div>
  );
}
