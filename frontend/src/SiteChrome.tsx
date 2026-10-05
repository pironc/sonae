import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { appOrigin, hasAuthHint } from "./hosts";
import LogoMark from "./LogoMark";
import LanguageSelector from "./LanguageSelector";
import "./landing.css";

/** Where app CTAs point — decided synchronously from the presence hint so a
 *  logged-out click goes to /login and a logged-in click opens the app. */
export function appTarget(): string {
  const app = appOrigin();
  return hasAuthHint() ? `${app}/` : `${app}/login`;
}

/** App CTA. Navigating to the app is a full cross-origin page load, so we show
 *  a loading state during the gap before the browser unloads. */
export function OpenSonae({
  href,
  className,
  label,
}: {
  href: string;
  className: string;
  label: string;
}) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  // Back button restores this page from the bfcache with state intact — reset
  // so the button doesn't sit on "Opening…" forever.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLoading(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  return (
    <a
      className={className}
      href={href}
      aria-busy={loading}
      onClick={(e) => {
        // Preserve cmd/ctrl/middle-click "open in new tab" behaviour.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        setLoading(true);
        window.location.assign(href);
      }}
    >
      {loading ? (
        <>
          <span className="btn-spinner" aria-hidden="true" />
          {t("brand.opening")}
        </>
      ) : (
        label
      )}
    </a>
  );
}

/** Landing-router scroll handling: `/#faq` lands on the section, any other
 *  navigation starts at the top. Arriving from another page (or a fresh load)
 *  jumps straight there before paint; in-page section links scroll smoothly. */
export function SiteScrollManager() {
  const { pathname, hash } = useLocation();
  const prevPath = useRef<string | null>(null);
  useLayoutEffect(() => {
    const samePage = prevPath.current === pathname;
    prevPath.current = pathname;
    if (!hash) {
      window.scrollTo(0, 0);
      return;
    }
    const id = decodeURIComponent(hash.slice(1));
    const go = (el: HTMLElement) =>
      el.scrollIntoView({ behavior: samePage ? "smooth" : "instant", block: "start" });
    const el = document.getElementById(id);
    if (el) {
      go(el);
      return;
    }
    // Section not mounted yet — retry briefly.
    let tries = 0;
    const timer = window.setInterval(() => {
      const found = document.getElementById(id);
      if (found || ++tries > 20) {
        window.clearInterval(timer);
        if (found) go(found);
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [pathname, hash]);
  return null;
}

/** Sticky landing nav — brand, section links, app CTA, language. */
export function SiteNav() {
  const { t } = useTranslation();
  // Nav gains a glassy background once the page scrolls. One passive listener.
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="lp-nav" data-scrolled={scrolled}>
      <Link to="/" className="lp-brand">
        <LogoMark />
        <span>Sonae</span>
      </Link>
      <nav className="lp-nav-links" aria-label={t("footer.groups.product")}>
        <Link to="/#plan">{t("footer.links.features")}</Link>
        <Link to="/#ask">{t("footer.links.askSonae")}</Link>
        <Link to="/#pricing">{t("footer.links.pricing")}</Link>
        <Link to="/#faq">{t("footer.links.faq")}</Link>
      </nav>
      <div className="lp-nav-end">
        <OpenSonae className="lp-btn primary" href={appTarget()} label={t("brand.launchApp")} />
        <LanguageSelector />
      </div>
    </header>
  );
}

type FooterLink = { key: string; to: string };

const FOOTER_GROUPS: { key: string; links: FooterLink[] }[] = [
  {
    key: "product",
    links: [
      { key: "features", to: "/#plan" },
      { key: "askSonae", to: "/#ask" },
      { key: "pricing", to: "/#pricing" },
      { key: "faq", to: "/#faq" },
    ],
  },
  {
    key: "company",
    links: [
      { key: "about", to: "/about" },
      { key: "contact", to: "/contact" },
    ],
  },
  {
    key: "legal",
    links: [
      { key: "privacy", to: "/privacy" },
      { key: "terms", to: "/terms" },
      { key: "cookies", to: "/cookies" },
    ],
  },
];

/** Dark site footer: brand + app CTA on the left, grouped link columns on the
 *  right, then a hairline and a copyright / language bar. */
export function SiteFooter() {
  const { t } = useTranslation();
  return (
    <footer className="lp-footer">
      <div className="lp-footer-inner">
        <div className="lp-footer-top">
          <div className="lp-footer-brand">
            <Link to="/" className="lp-brand">
              <LogoMark />
              <span>Sonae</span>
            </Link>
            <p>{t("footer.tagline")}</p>
            <OpenSonae className="lp-btn lp-footer-cta" href={appTarget()} label={t("brand.openApp")} />
          </div>
          <div className="lp-footer-cols">
            {FOOTER_GROUPS.map((g) => (
              <nav key={g.key} className="lp-footer-col" aria-label={t(`footer.groups.${g.key}`)}>
                <h2>{t(`footer.groups.${g.key}`)}</h2>
                <ul>
                  {g.links.map((l) => (
                    <li key={l.key}>
                      <Link to={l.to}>{t(`footer.links.${l.key}`)}</Link>
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>
        </div>
        <div className="lp-footer-bottom">
          <span>{t("footer.copyright", { year: new Date().getFullYear() })}</span>
          <LanguageSelector />
        </div>
      </div>
    </footer>
  );
}
