import { useEffect, useState, useRef, useCallback, type ReactNode } from "react";
import { appOrigin, hasAuthHint } from "./hosts";
import LogoMark from "./LogoMark";
import { useInView } from "./useInView";
import HeroStage from "./HeroStage";
import FeatureMapCanvas from "./FeatureMapCanvas";
import FloatingPaths from "./FloatingPaths";
import LandingChat from "./LandingChat";
import InfoWidget from "./InfoWidget";
import "./landing.css";

// The landing is intentionally STATIC — no auth state, no session check, so it
// never changes after load. It's a marketing page on the root host (localhost);
// the app on app.* handles sign in / gating. All motion here is plain CSS driven
// by IntersectionObserver + React state — no animation library (the same
// approach attio.com uses). See landing.css.

/** App CTA. Navigating to the app is a full cross-origin page load, so we show
 *  a loading state during the gap before the browser unloads. */
function OpenSonae({
  href,
  className,
  label = "Open Sonae",
}: {
  href: string;
  className: string;
  label?: string;
}) {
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
        label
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

const FEATURE_DEMO_IO: IntersectionObserverInit = {
  threshold: 0.35,
  rootMargin: "0px 0px -8% 0px",
};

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
          <FeatureMapCanvas active={inView} />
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

/* ---- Mock widget icons (reusable SVGs) ---- */

function UpArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M8 3.5v9M4 7.5l4-4 4 4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DownArrow() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
      <path d="M8 12.5v-9M4 8.5l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WeatherIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M6 17.5h10.5a3.8 3.8 0 1 0-3-6.5A4.3 4.3 0 0 0 5.2 13a3 3 0 0 0 .8 4.5z"
        fill="currentColor"
        fillOpacity="0.85"
      />
    </svg>
  );
}

function ElevationIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M3 16l4-5.5 3 3.5L14.5 7.5l6 8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M6 16V8a6 6 0 0 1 12 0v8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="3.5" y="15" width="17" height="6" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9.5 10V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M14.5 10V7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function ShelterIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <path
        d="M3.5 10L12 3.5l8.5 6.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 9v11.5h4v-5h3v5h4V9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="5" fill="currentColor" fillOpacity="0.9" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <line
          key={a}
          x1={12 + 8.5 * Math.cos((a * Math.PI) / 180)}
          y1={12 + 8.5 * Math.sin((a * Math.PI) / 180)}
          x2={12 + 10.5 * Math.cos((a * Math.PI) / 180)}
          y2={12 + 10.5 * Math.sin((a * Math.PI) / 180)}
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

function MoonPhaseIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
      <defs>
        <clipPath id="moon-clip">
          <circle cx="12" cy="12" r="10" />
        </clipPath>
      </defs>
      <circle cx="12" cy="12" r="10" fill="currentColor" />
      <ellipse cx="-2" cy="12" rx="5" ry="10" fill="#0b1228" clipPath="url(#moon-clip)" />
    </svg>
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
          <span>Sonae</span>
        </div>
        <nav className="lp-nav-links" aria-label="Primary">
          <a href="#plan">Plan</a>
          <a href="#snapshots">Snapshot</a>
          <a href="#ask">Ask</a>
          <a href="#start">Start</a>
        </nav>
        <OpenSonae className="lp-btn primary" href={target} />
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
            Sonae maps your trail and timeline to altitude-adjusted microclimates and an AI hazard
            read — so you understand the conditions before you set out, not after.
          </p>
        </HeroReveal>
        <HeroReveal delay={2}>
          <div className="lp-cta" id="start">
            <OpenSonae className="lp-btn primary lg" href={target} />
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

      {/* ---------------- Plan ---------------- */}
      <section className="lp-section" id="plan">
        <div className="lp-feature-row reverse plan-bigger">
          <Reveal className="lp-feature-copy">
            <p className="lp-kicker">Plan</p>
            <h3>Snap any line to real trails</h3>
            <p>
              Drop start, via, and end points anywhere on Earth. Sonae routes them along real paths —
              shaped by your surface and elevation preferences, never a hard-coded trail list.
            </p>
            <ul>
              <li>Foot &amp; trail-biased routing</li>
              <li>Surface + elevation knobs</li>
              <li>Draw or auto-route</li>
            </ul>
          </Reveal>
          <Reveal delay={1}>
            <Media demo="routing" />
          </Reveal>
        </div>
      </section>

      {/* ---------------- Snapshots ---------------- */}
      <section className="lp-section" id="snapshots">
        <Reveal>
          <div className="lp-section-head">
            <h2>Everything you need, at a glance</h2>
            <p>
              Weather, elevation, gear, and shelter — the four things that matter on any route.
            </p>
          </div>
        </Reveal>
        <div className="lp-widgets">
          <InfoWidget
            badge={<WeatherIcon />}
            title="Weather"
            value="2º – 18ºC"
            extra={<span>12 km/h</span>}
            color="#41b9ed"
            hoverText="Sun and clouds with a light northwesterly breeze. No rain expected. Clear visibility above 2000 m."
          />
          <InfoWidget
            badge={<ElevationIcon />}
            title="Elevation"
            value={<span className="iw-elev-stats"><span><UpArrow /> 803 m</span><span><DownArrow /> 734 m</span></span>}
            color="#8b6b4e"
            hoverText="A steady climb over 12.4 km. The steepest pitch hits 22% at the col approach."
          />
          <CycleFade>
            <InfoWidget
              badge={<GearIcon />}
              title="Gear"
              value="Suitable"
              status="suitable"
              hoverText="Your Forclaz 900 down jacket and Salomon Quest boots are built for this. Rated to handle snow and cold down to −5 °C."
            />
            <InfoWidget
              badge={<GearIcon />}
              title="Gear"
              value="Limited"
              status="limited"
              hoverText="Your MH500 shell blocks the wind but has no insulation. The col may drop to 2 °C. Pack a warm mid layer."
            />
            <InfoWidget
              badge={<GearIcon />}
              title="Gear"
              value="Not suitable"
              status="not-suitable"
              hoverText="The MH100 fleece is too light for this route. Rated to 3 °C without wind protection, but the pass can dip below −2 °C."
            />
            <InfoWidget
              title="Gear"
              value="Incomplete"
              variant="incomplete"
              color="#6b7280"
              hoverText="We need more gear data to assess this route. Add an insulating jacket and a sleeping bag to get a full reading."
            />
          </CycleFade>
          <InfoWidget
            badge={<ShelterIcon />}
            title="Refuges"
            value="2–3 days"
            extra={<span>open June–Sept</span>}
            color="#9b7fd4"
            hoverText="Refuge des Conscrits at km 18 and Refuge de la Balme at km 32. Both open for the season. Book early, weekends fill up fast."
          />
          <InfoWidget
            badge={<SunIcon />}
            title="Daylight"
            value="06:12 – 20:45"
            variant="daynight"
            color="#3b7fba"
            badgeColor="#4a8ac5"
            hoverText={<>14h33m of daylight<br />Civil twilight until 21:20</>}
          />
          <InfoWidget
            badge={<MoonPhaseIcon />}
            title="Moon Phase"
            value={<span className="iw-moon-value">Waxing Gibbous <span>94%</span></span>}
            variant="moon"
            color="#e8d5a3"
            badgeColor="#c9b87e"
            hoverText={<>Bright moonlight extends safe hiking past sunset<br />Good for pre-dawn alpine starts<br />Moonrise at 16:22, sets at 04:08</>}
          />
        </div>
      </section>

      {/* ---------------- Ask ---------------- */}
      <section className="lp-section" id="ask">
        <div className="lp-feature-row top ask-chat-only">
          <Reveal className="lp-feature-copy">
            <p className="lp-kicker">Ask</p>
            <h3>Chat with a mountain guide</h3>
            <p>
              Ask about conditions, gear, routes, or weather. Sonae reads real forecast data
              and terrain — so you get an informed answer, not a generic one.
            </p>
          </Reveal>
          <Reveal delay={1}>
              <LandingChat />
          </Reveal>
        </div>
      </section>

      {/* ---------------- CTA band ---------------- */}
      <Reveal className="lp-cta-band">
        <FloatingPaths />
        <h2>Plan smarter. Hike safer.</h2>
        <p>
          Draw your route, read the mountain, and set out knowing what&rsquo;s waiting up there.
        </p>
        <div className="lp-cta" style={{ justifyContent: "center" }}>
          <OpenSonae className="lp-btn primary lg" href={target} label="Start Planning" />
        </div>
      </Reveal>

      <footer className="lp-footer">
        <span className="lp-brand" style={{ fontSize: 15 }}>
          <LogoMark />
          Sonae
        </span>
        <span>© {new Date().getFullYear()} Sonae · Plan smarter. Hike safer.</span>
      </footer>
    </div>
  );
}
