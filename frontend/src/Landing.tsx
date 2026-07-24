import { useEffect, useState, type ReactNode } from "react";
import { appOrigin, hasAuthHint } from "./hosts";
import LogoMark from "./LogoMark";
import { useInView } from "./useInView";
import HeroStage from "./HeroStage";
import "./landing.css";

// The landing is intentionally STATIC — no auth state, no session check, so it
// never changes after load. It's a marketing page on the root host (localhost);
// the app on app.* handles sign in / gating. All motion here is plain CSS driven
// by IntersectionObserver + React state — no animation library (the same
// approach attio.com uses). See landing.css.

/** "Open Talos" CTA. Navigating to the app is a full cross-origin page load, so
 *  we show a loading state during the gap before the browser unloads. */
function OpenTalos({ href, className }: { href: string; className: string }) {
  const [loading, setLoading] = useState(false);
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
          Opening…
        </>
      ) : (
        "Open Talos"
      )}
    </a>
  );
}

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
/** Extra pause after CTAs start before the product window fades in. */
const HERO_STAGE_AFTER_CTA_MS = 320;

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

/** Media frame. Renders `src` as an <img> today; swap to <video> when your own
 *  product clips are ready — the `.lp-media` frame styling is identical:
 *    <video src="/demo.mp4" autoPlay muted loop playsInline /> */
function Media({
  src,
  alt,
  label,
  children,
}: {
  src?: string;
  alt?: string;
  label?: string;
  children?: ReactNode;
}) {
  return (
    <div className="lp-media">
      <div className="lp-media-chrome" aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
      <div className="lp-media-pane">
        {src ? <img src={src} alt={alt ?? ""} /> : children}
        {!src && label && <div className="lp-media-label">{label}</div>}
      </div>
    </div>
  );
}

/** Two identical copies animate −50% for a seamless loop — keep this list long
 *  enough that one set always spans past the viewport on wide screens. */
const MARQUEE = [
  // Alps
  "Mont Blanc",
  "Matterhorn",
  "Monte Rosa",
  "Eiger",
  "Jungfrau",
  "Grossglockner",
  "Gran Paradiso",
  "Ortler",
  "Triglav",
  "Zugspitze",
  "Tre Cime",
  // Pyrenees
  "Aneto",
  "Monte Perdido",
  "Vignemale",
  "Posets",
  "Pic du Midi d'Ossau",
  "Pedraforca",
  // Caucasus & Central Asia
  "Elbrus",
  "Kazbek",
  "Khan Tengri",
  "Belukha",
  "Ismoil Somoni",
  // Africa
  "Kilimanjaro",
  "Mount Kenya",
  "Toubkal",
  "Ras Dashen",
  // Andes & Patagonia
  "Aconcagua",
  "Chimborazo",
  "Cotopaxi",
  "Huayna Potosí",
  "Fitz Roy",
  "Cerro Torre",
  // North America
  "Denali",
  "Mount Rainier",
  "Grand Teton",
  "Mount Whitney",
  "Longs Peak",
  // Greater ranges & Oceania
  "Everest",
  "K2",
  "Annapurna",
  "Fuji",
  "Aoraki",
];

const FEATURES = [
  {
    kicker: "Plan",
    title: "Snap any line to real trails",
    body: "Drop start, via, and end points anywhere on Earth. Talos routes them along real paths — shaped by your surface and elevation preferences, never a hard-coded trail list.",
    bullets: ["Foot & trail-biased routing", "Surface + elevation knobs", "Draw or auto-route"],
    label: "Replace with your routing demo clip",
  },
  {
    kicker: "Forecast",
    title: "Weather mapped to your timeline",
    body: "Conditions are resolved to your moving position and exact elevation — one batched forecast, altitude-adjusted, so the numbers match what the summit actually delivers.",
    bullets: ["Altitude-adjusted microclimate", "Wind-chill 'feels like'", "Per-checkpoint timeline"],
    label: "Replace with your forecast demo clip",
  },
];

const STAGES = [
  {
    title: "Discovery",
    desc: "Describe a massif in plain language — Talos finds candidate routes from live OSM geometry.",
    label: "Discovery demo",
  },
  {
    title: "Assessment",
    desc: "A conversational hazard read: exposure, whiteout risk, and turnaround calls grounded in your route's numbers.",
    label: "Hazard assessment demo",
  },
  {
    title: "Camps",
    desc: "Campsite suggestions returned as checkpoint indices along your line — anchored to the terrain, not guessed.",
    label: "Campsite planning demo",
  },
];

/** Sticky left rail of tabs that auto-advance; the right stage cross-fades to
 *  the active panel. Clicking a tab selects it and restarts the timer. */
function Showcase() {
  const [active, setActive] = useState(0);
  const TAB_MS = 5000;
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return; // no auto-advance under reduced motion
    const id = window.setInterval(
      () => setActive((i) => (i + 1) % STAGES.length),
      TAB_MS,
    );
    return () => window.clearInterval(id);
  }, [active]); // reset the timer whenever the active tab changes

  return (
    <div className="lp-showcase">
      <div className="lp-showcase-rail" role="tablist" aria-label="How it works">
        {STAGES.map((s, i) => (
          <button
            key={s.title}
            role="tab"
            aria-selected={active === i}
            className="lp-tab"
            style={{ ["--lp-tab-ms" as string]: `${TAB_MS}ms` }}
            onClick={() => setActive(i)}
          >
            <span className="lp-tab-title">{s.title}</span>
            <span className="lp-tab-desc">{s.desc}</span>
            <span className="lp-tab-progress" aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="lp-showcase-stage">
        {STAGES.map((s, i) => (
          <div
            key={s.title}
            className={`lp-showcase-panel ${active === i ? "is-active" : ""}`}
            role="tabpanel"
            aria-hidden={active !== i}
          >
            {/* Swap each <Media> for your own product clip. */}
            <Media label={`Replace with your ${s.label.toLowerCase()} clip`}>
              <div className="lp-media-label">{s.label}</div>
            </Media>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Landing() {
  const app = appOrigin();
  // Static UI — only the link *target* varies, decided synchronously from the
  // presence hint so a logged-out click goes to /login and a logged-in click
  // opens the app directly.
  const target = hasAuthHint() ? `${app}/` : `${app}/login`;

  // Nav gains a glassy background once the page scrolls. One passive listener,
  // no library. (The hero stage manages its own scroll-driven reveal.)
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // One clock for the hero cascade — children only stagger via CSS --lp-i.
  const { ref: heroRef, inView: heroIn } = useInView<HTMLElement>();

  return (
    <div className="lp">
      <header className="lp-nav" data-scrolled={scrolled}>
        <div className="lp-brand">
          <LogoMark />
          <span>Talos</span>
        </div>
        <nav className="lp-nav-links" aria-label="Primary">
          <a href="#plan">Plan</a>
          <a href="#how">How it works</a>
          <a href="#start">Start</a>
        </nav>
        <OpenTalos className="lp-btn primary" href={target} />
      </header>

      {/* ---------------- Hero ---------------- */}
      <section
        ref={heroRef}
        className={`lp-hero ${heroIn ? "is-in" : ""}`}
      >
        {/* i=0 title → i=1 lede at 20% → i=2 buttons at 20% of lede */}
        <HeroReveal delay={0}>
          <h1>Know the weather that&rsquo;s actually up there.</h1>
        </HeroReveal>
        <HeroReveal delay={1}>
          <p className="lp-lede">
            Talos maps your trail and timeline to altitude-adjusted microclimates and an AI hazard
            read — so you understand the conditions before you set out, not after.
          </p>
        </HeroReveal>
        <HeroReveal delay={2}>
          <div className="lp-cta" id="start">
            <OpenTalos className="lp-btn primary lg" href={target} />
            <a className="lp-btn ghost lg" href="#how">
              See how it works
            </a>
          </div>
        </HeroReveal>
      </section>

      {/* Window starts well after CTAs, with a slower fade of its own */}
      <HeroStage
        reveal={heroIn}
        revealDelayMs={
          HERO_START_DELAY_MS + 2 * HERO_STAGGER_MS + HERO_STAGE_AFTER_CTA_MS
        }
      />

      {/* ---------------- Marquee (two identical sets → seamless −50% loop) ---------------- */}
      <div className="lp-marquee" aria-hidden="true">
        <div className="lp-marquee-track">
          {[0, 1].map((copy) => (
            <div className="lp-marquee-set" key={copy}>
              {MARQUEE.map((m) => (
                <span key={`${copy}-${m}`}>{m}</span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* ---------------- Feature rows ---------------- */}
      <section className="lp-section" id="plan">
        <Reveal className="lp-section-head">
          <p className="lp-kicker">The pipeline</p>
          <h2>From a drawn line to a decision you can trust.</h2>
          <p>
            Every route flows through the same pipeline: snap to real paths, resolve altitude-aware
            weather along your timeline, then get a grounded hazard read.
          </p>
        </Reveal>

        {FEATURES.map((f, i) => (
          <div
            className={`lp-feature-row ${i % 2 ? "reverse" : ""}`}
            key={f.title}
          >
            <Reveal className="lp-feature-copy">
              <p className="lp-kicker">{f.kicker}</p>
              <h3>{f.title}</h3>
              <p>{f.body}</p>
              <ul>
                {f.bullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </Reveal>
            <Reveal delay={1}>
              <Media label={f.label}>
                <div className="lp-media-label">{f.label}</div>
              </Media>
            </Reveal>
          </div>
        ))}
      </section>

      {/* ---------------- Sticky tabbed showcase ---------------- */}
      <section className="lp-section" id="how">
        <Reveal className="lp-section-head">
          <p className="lp-kicker">How it works</p>
          <h2>An AI read that stays grounded in your route.</h2>
          <p>
            Discovery, assessment, and campsite planning — each answer anchored to the terrain and
            the numbers, never invented.
          </p>
        </Reveal>
        <Reveal>
          <Showcase />
        </Reveal>
      </section>

      {/* ---------------- CTA band ---------------- */}
      <Reveal className="lp-cta-band">
        <h2>Plan smarter. Hike safer.</h2>
        <p>
          Draw your route, read the mountain, and set out knowing what&rsquo;s waiting at altitude.
        </p>
        <div className="lp-cta" style={{ justifyContent: "center" }}>
          <OpenTalos className="lp-btn primary lg" href={target} />
        </div>
      </Reveal>

      {/* ---------------- Footer ---------------- */}
      <footer className="lp-footer">
        <span className="lp-brand" style={{ fontSize: 15 }}>
          <LogoMark />
          Talos
        </span>
        <span>© {new Date().getFullYear()} Talos · Plan smarter. Hike safer.</span>
      </footer>
    </div>
  );
}
