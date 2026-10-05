import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlagIcon } from "./flags";
import { useAuthContext } from "./auth/AuthContext";
import "./language-selector.css";

const LANGS: { code: string; native: string }[] = [
  { code: "en", native: "English" },
  { code: "zh", native: "中文" },
  { code: "fr", native: "Français" },
  { code: "es", native: "Español" },
  { code: "ru", native: "Русский" },
];

export default function LanguageSelector() {
  const { t, i18n } = useTranslation();
  const auth = useAuthContext();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const cur = LANGS.find((l) => l.code === i18n.language)?.code ?? "en";

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function handleChange(code: string) {
    void i18n.changeLanguage(code);
    setOpen(false);
    // Persist to backend when authenticated, fallback to localStorage otherwise.
    if (auth) void auth.setLanguage(code);
  }

  return (
    <div ref={ref} className="ls-wrap">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("aria.selectLanguage")}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="ls-btn"
      >
        <FlagIcon locale={cur} />
      </button>

      {open && (
        <ul role="listbox" aria-label={t("aria.selectLanguage")} className="ls-dropdown">
          {LANGS.map((l) => {
            const active = l.code === cur;
            return (
              <li key={l.code}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => handleChange(l.code)}
                  className={`ls-opt ${active ? "is-on" : ""}`}
                >
                  <FlagIcon locale={l.code} />
                  <span className="ls-opt-name">{l.native}</span>
                  {active && (
                    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" className="ls-check">
                      <path d="M3 8l3 3 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
