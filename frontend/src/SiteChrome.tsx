import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { appIsOpen, appOrigin, hasAuthHint } from "./hosts";
import LogoMark from "./LogoMark";
import LanguageSelector from "./LanguageSelector";
import { GITHUB_URL } from "./siteInfo";
import "./landing.css";

/** Where app CTAs point — decided synchronously from the presence hint so a
 *  logged-out click goes to /login and a logged-in click opens the app. With
 *  the live demo closed they point to the code. */
export function appTarget(): string {
  if (!appIsOpen()) return GITHUB_URL;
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

/** Landing-router scroll handling.
 *  - Reload / back-forward: back to where you were, instantly, before the first
 *    paint. We own this (scrollRestoration = "manual") because the browser's
 *    own restore lands *after* our first render: the page flashed the hero,
 *    then crept back down as content settled.
 *  - `/#faq`-style links land on the section (smooth within the same page).
 *  - Any other navigation starts at the top. */
const SCROLL_KEY = "sonae.landing.scroll";

function savedScroll(pathname: string): number | null {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type !== "reload" && nav?.type !== "back_forward") return null;
    const raw = sessionStorage.getItem(SCROLL_KEY);
    const saved = raw ? (JSON.parse(raw) as { path: string; y: number }) : null;
    return saved && saved.path === pathname ? saved.y : null;
  } catch {
    return null; // storage blocked: fall back to the default behaviour
  }
}

export function SiteScrollManager() {
  const { pathname, hash } = useLocation();
  const prevPath = useRef<string | null>(null);

  // Remember the position on the way out (reload, close, navigate away).
  useEffect(() => {
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    const save = () => {
      try {
        sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ path: window.location.pathname, y: window.scrollY }));
      } catch {
        /* storage blocked: nothing to remember */
      }
    };
    window.addEventListener("pagehide", save);
    return () => window.removeEventListener("pagehide", save);
  }, []);

  useLayoutEffect(() => {
    const firstRender = prevPath.current === null;
    const samePage = prevPath.current === pathname;
    prevPath.current = pathname;
    if (firstRender) {
      const y = savedScroll(pathname);
      if (y !== null) {
        // Sections already on screen should just *be* there, not replay their
        // reveal; lift this once the observers have fired.
        const root = document.documentElement;
        root.classList.add("lp-restoring");
        window.scrollTo({ top: y, behavior: "instant" });
        const t = window.setTimeout(() => root.classList.remove("lp-restoring"), 800);
        return () => window.clearTimeout(t);
      }
      if (!hash) return; // fresh visit: already at the top, don't touch it
    }
    if (!hash) {
      // Same path, no hash (e.g. React StrictMode re-running this effect, or a
      // hash being cleared): leave the scroll where it is.
      if (!samePage) window.scrollTo(0, 0);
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
      <div className="lp-nav-end">
        <OpenSonae className="lp-btn primary" href={appTarget()} label={t(appIsOpen() ? "brand.launchApp" : "brand.viewGithub")} />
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
      { key: "faq", to: "/faq" },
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
            <OpenSonae className="lp-btn lp-footer-cta" href={appTarget()} label={t(appIsOpen() ? "brand.openApp" : "brand.viewGithub")} />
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
          <span>
            {t("footer.copyright", { year: new Date().getFullYear() })}{" "}
            {/* Credit for the map picture on the landing. Not translated: this is the wording both ask for. */}
            <span className="lp-footer-credit">
              <a href="https://www.maptiler.com/copyright/">© MapTiler</a>{" "}
              <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
            </span>
          </span>
          <LanguageSelector />
        </div>
      </div>
    </footer>
  );
}
