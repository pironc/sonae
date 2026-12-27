import { useEffect, useLayoutEffect, useState, useRef, useCallback, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { usePageTitle } from "./usePageTitle";
import { SiteFooter, SiteNav } from "./SiteChrome";
import { useInView } from "./useInView";
import { HeroAsk, HeroContours } from "./HeroAsk";
import HeroMapCanvas from "./HeroMapCanvas";
import LandingChat from "./LandingChat";
import InfoWidget from "./InfoWidget";
import {
  UpArrow,
  DownArrow,
  WeatherIcon,
  ElevationIcon,
  GearIcon,
  ShelterIcon,
  SunIcon,
  MoonPhaseIcon,
} from "./widgetIcons";
import "./landing.css";

// The landing is intentionally STATIC — no auth state, no session check, so it
// never changes after load. It's a marketing page on the root host (localhost);
// the app on app.* handles sign in / gating. All motion here is plain CSS driven
// by IntersectionObserver + React state — no animation library (the same
// approach attio.com uses). See landing.css.

/** Wraps children in the reveal-on-scroll primitive. `delay` staggers via the
 *  --lp-i CSS variable (each step = 90ms in landing.css). */
function Reveal({
  children,
  as: Tag = "div",
  className = "",
  delay = 0,
}: {
  children: ReactNode;
  as?: "div" | "section" | "article" | "li";
  className?: string;
  delay?: number;
}) {
  const { ref, inView } = useInView<HTMLDivElement>();
  return (
    <Tag
      // @ts-expect-error — ref is valid on every element in the union
      ref={ref}
      className={`lp-reveal ${inView ? "is-in" : ""} ${className}`}
      style={{ ["--lp-i" as string]: delay }}
    >
      {children}
    </Tag>
  );
}

/** Hero cascade step — parent `.lp-hero.is-in` starts one shared clock.
 *  Each step waits until the previous fade is ~20% visually done; the whole
 *  cascade is held back by HERO_START_DELAY_MS. Duration matches the CSS
 *  keyframes (fast to 40%, then ~2.5× slower to finish). */
const HERO_START_DELAY_MS = 333; // was 500; cut by 1/3
const HERO_FADE_MS = 1045; // 220ms @1× to 40% + 825ms @2.5× for the rest
/** Time to reach 20% visual progress under the keyframe curve. */
const HERO_STAGGER_MS = Math.round(HERO_FADE_MS * 0.21 * (0.2 / 0.4)); // ~110ms
/** The prompt (cascade step 2) is fully faded in by then: start typing.
 *  Reduced motion skips the fade, so type right away. */
const HERO_PROMPT_START_MS =
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ? 0
    : HERO_START_DELAY_MS + 2 * HERO_STAGGER_MS + HERO_FADE_MS;

function HeroReveal({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <div
      className={`lp-hero-reveal ${className}`}
      style={{
        // Explicit time avoids flaky calc(var(--lp-i) * …ms) in some browsers.
        ["--lp-hero-delay" as string]: `${HERO_START_DELAY_MS + delay * HERO_STAGGER_MS}ms`,
      }}
    >
      {children}
    </div>
  );
}

const FEATURE_DEMO_IO: IntersectionObserverInit = {
  threshold: 0.35,
  rootMargin: "0px 0px -8% 0px",
};

/** Renders children at a fixed design width and scales them to fit the pane,
 *  so the hero's map UI keeps its original proportions instead of squeezing.
 *  Below 480px (phones) the scaled UI would be unreadable: render natively. */
const FIT_DESIGN_W = 780;
function FitPane({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [k, setK] = useState(1);
  useLayoutEffect(() => {
    const pane = ref.current?.parentElement;
    if (!pane) return;
    const fit = () => {
      const next = pane.clientWidth >= 480 ? Math.min(1, pane.clientWidth / FIT_DESIGN_W) : 1;
      setK(next);
      // Window chrome (title bar) scales with the UI it frames.
      pane.parentElement?.style.setProperty("--fit", String(next));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(pane);
    return () => ro.disconnect();
  }, []);
  const scaled = k < 1;
  return (
    <div
      ref={ref}
      className="lp-fit"
      style={scaled ? { width: FIT_DESIGN_W, height: `${100 / k}%`, transform: `scale(${k})` } : undefined}
    >
      {children}
    </div>
  );
}

/** Media frame. Optional live map demo fills the pane (hero-style loop). */
function Media({
  src,
  alt,
  label,
  children,
  demo,
  className = "",
}: {
  src?: string;
  alt?: string;
  label?: string;
  children?: ReactNode;
  demo?: "routing";
  className?: string;
}) {
  const { ref, inView } = useInView<HTMLDivElement>(FEATURE_DEMO_IO);
  return (
    <div className={`lp-media ${className}`} ref={demo ? ref : undefined}>
      <div className="lp-media-chrome" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div className="lp-media-pane">
        {demo === "routing" ? (
          <FitPane>
            <HeroMapCanvas active={inView} />
          </FitPane>
        ) : src ? (
          <img src={src} alt={alt ?? ""} />
        ) : (
          children
        )}
        {!demo && !src && label && <div className="lp-media-label">{label}</div>}
      </div>
    </div>
  );
}

/** Two identical copies animate −50% for a seamless loop — keep this list long
 *  enough that one set always spans past the viewport on wide screens. */
/** Cycles through children every `intervalMs`, cross-fading between them. */
const CYCLE_MS = 5_000;

function CycleFade({ children }: { children: ReactNode[] }) {
  const [i, setI] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval>>();
  const start = useCallback(() => {
    timer.current = setInterval(() => setI((p) => (p + 1) % children.length), CYCLE_MS);
  }, [children.length]);
  useEffect(() => {
    start();
    return () => clearInterval(timer.current);
  }, [start]);
  if (!children.length) return null;
  return (
    <div style={{ position: "relative", width: 300, height: 150 }}>
      {children.map((child, idx) => (
        <div
          key={idx}
          className={`lp-cycle-fade ${idx === i ? "is-on" : ""}`}
          aria-hidden={idx !== i}
        >
          {child}
        </div>
      ))}
    </div>
  );
}

export default function Landing() {
  const { t } = useTranslation();
  usePageTitle(t("pageTitle.home"));

  // Localised mountain marquee (names live in the locale files, en is the fallback).
  const raw = t("marquee", { returnObjects: true });
  const marquee: string[] = Array.isArray(raw) ? (raw as string[]) : [];

  // One clock for the hero cascade — children only stagger via CSS --lp-i.
  const { ref: heroRef, inView: heroIn } = useInView<HTMLElement>();

  return (
    <div className="lp">
      <SiteNav />

      {/* ---------------- Hero ---------------- */}
      <section
        ref={heroRef}
        className={`lp-hero ${heroIn ? "is-in" : ""}`}
      >
        <HeroContours />
        <div className="lp-hero-body">
          {/* i=0 title → i=1 lede at 20% of title */}
          <HeroReveal delay={0}>
            <h1>{t("hero.title")}</h1>
          </HeroReveal>
          <HeroReveal delay={1}>
            <p className="lp-lede">{t("hero.lede")}</p>
          </HeroReveal>
          <HeroReveal delay={2} className="lp-hero-visual">
            <HeroAsk startAfterMs={heroIn ? HERO_PROMPT_START_MS : null} />
          </HeroReveal>
        </div>
      </section>

      {/* ---------------- Marquee (two identical sets → seamless −50% loop) ---------------- */}
      <div className="lp-marquee" aria-hidden="true">
        <div className="lp-marquee-track">
          {[0, 1].map((copy) => (
            <div className="lp-marquee-set" key={copy}>
              {marquee.map((m) => (
                <span key={`${copy}-${m}`}>{m}</span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* ---------------- Plan ---------------- */}
      <section className="lp-section" id="plan">
        <div className="lp-feature-row reverse plan-bigger">
          <Reveal className="lp-feature-copy">
            <h3>{t("plan.title")}</h3>
            <p>{t("plan.body1")}</p>
            <p>{t("plan.body2")}</p>
          </Reveal>
          <Reveal delay={1}>
            <Media demo="routing" />
          </Reveal>
        </div>
      </section>

      {/* ---------------- Chat ---------------- */}
      <section className="lp-section lp-band" id="ask">
        <Reveal>
          <LandingChat>
            <h2>{t("chat.title")}</h2>
            <p>{t("chat.subtitle")}</p>
          </LandingChat>
        </Reveal>
      </section>

      {/* ---------------- Snapshots ---------------- */}
      <section className="lp-section" id="snapshots">
        <Reveal>
          <div className="lp-section-head">
            <h2>{t("snapshots.title")}</h2>
            <p>{t("snapshots.body")}</p>
          </div>
        </Reveal>
        <div className="lp-widgets">
          <Reveal delay={0}>
            <InfoWidget
              badge={<WeatherIcon />}
              title={t("widgets.weather.title")}
              value={<span className="iw-weather-value">{t("widgets.data.weatherTemp")} <span>{t("widgets.data.windSpeed")}</span></span>}
              color="var(--widget-weather)"
              hoverText={t("widgets.weather.hoverText")}
            />
          </Reveal>
          <Reveal delay={1}>
            <InfoWidget
              badge={<ElevationIcon />}
              title={t("widgets.elevation.title")}
              value={<span className="iw-elev-stats"><span><UpArrow /> {t("widgets.data.elevationUp")}</span><span><DownArrow /> {t("widgets.data.elevationDown")}</span></span>}
              color="var(--widget-elevation)"
              hoverText={t("widgets.elevation.hoverText")}
            />
          </Reveal>
          <Reveal delay={2}>
            <CycleFade>
              <InfoWidget
                badge={<GearIcon />}
                title={t("widgets.gear.title")}
                value={t("widgets.gear.status.suitable")}
                status="suitable"
                hoverText={t("widgets.gear.hoverText.suitable")}
              />
              <InfoWidget
                badge={<GearIcon />}
                title={t("widgets.gear.title")}
                value={t("widgets.gear.status.limited")}
                status="limited"
                hoverText={t("widgets.gear.hoverText.limited")}
              />
              <InfoWidget
                badge={<GearIcon />}
                title={t("widgets.gear.title")}
                value={t("widgets.gear.status.notSuitable")}
                status="not-suitable"
                hoverText={t("widgets.gear.hoverText.notSuitable")}
              />
              <InfoWidget
                title={t("widgets.gear.title")}
                value={t("widgets.gear.status.incomplete")}
                variant="incomplete"
                color="var(--widget-muted)"
                hoverText={t("widgets.gear.hoverText.incomplete")}
              />
            </CycleFade>
          </Reveal>
          <Reveal delay={1}>
            <InfoWidget
              badge={<ShelterIcon />}
              title={t("widgets.refuges.title")}
              value={t("widgets.data.refugeCount")}
              extra={<span>{t("widgets.data.refugeSeason")}</span>}
              color="var(--widget-refuge)"
              hoverText={t("widgets.refuges.hoverText")}
            />
          </Reveal>
          <Reveal delay={2}>
            <InfoWidget
              badge={<SunIcon />}
              title={t("widgets.daylight.title")}
              value={t("widgets.data.daylightTime")}
              variant="daynight"
              color="var(--widget-day)"
              badgeColor="var(--widget-day-badge)"
              hoverText={t("widgets.daylight.hoverText")}
            />
          </Reveal>
          <Reveal delay={3}>
            <InfoWidget
              badge={<MoonPhaseIcon />}
              title={t("widgets.moonPhase.title")}
              value={<span className="iw-moon-value">{t("widgets.data.moonPhaseName")} <span>{t("widgets.data.moonPercent")}</span></span>}
              variant="moon"
              color="var(--widget-moon)"
              badgeColor="var(--widget-moon-badge)"
              hoverText={t("widgets.moonPhase.hoverText")}
            />
          </Reveal>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
