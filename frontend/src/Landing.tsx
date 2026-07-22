import { useState } from "react";
import { appOrigin, hasAuthHint } from "./hosts";
import LogoMark from "./LogoMark";

// The landing is intentionally STATIC — no auth state, no session check, so it
// never changes after load. It's just a marketing page with a link into the
// app; the app itself handles sign in / sign up / gating.
const FEATURES: { title: string; body: string }[] = [
  {
    title: "Auto-route planning",
    body: "Snap start, via, and end points to real trails, shaped by path, surface, and elevation preferences — anywhere on Earth.",
  },
  {
    title: "Altitude-aware forecasting",
    body: "Weather mapped to your moving timeline and exact elevation, with a wind-chill 'feels like' the summit actually delivers.",
  },
  {
    title: "AI hazard read",
    body: "A conversational safety assessment — exposure, whiteout risk, and campsite suggestions — grounded in your route's numbers.",
  },
];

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

export default function Landing() {
  const app = appOrigin();
  // Static UI — only the link *target* varies, decided synchronously from the
  // presence hint so a logged-out click goes straight to /login (no bounce)
  // and a logged-in click opens the app directly.
  const target = hasAuthHint() ? `${app}/` : `${app}/login`;

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-brand">
          <LogoMark />
          <span>Talos</span>
        </div>
        <nav className="landing-nav-actions">
          <OpenTalos className="landing-btn primary" href={target} />
        </nav>
      </header>

      <main className="landing-hero">
        <p className="landing-eyebrow">Mountain route intelligence</p>
        <h1>Know the weather that&rsquo;s actually up there.</h1>
        <p className="landing-lede">
          Talos maps your trail and timeline to altitude-adjusted microclimates and an AI hazard
          read — so you understand the conditions before you set out, not after.
        </p>
        <div className="landing-cta">
          <OpenTalos className="landing-btn primary lg" href={target} />
        </div>
      </main>

      <section className="landing-features" aria-label="Features">
        {FEATURES.map((f) => (
          <article className="landing-feature" key={f.title}>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </article>
        ))}
      </section>

      <footer className="landing-footer">
        <span className="landing-brand small">
          <LogoMark />
          Talos
        </span>
        <span>Plan smarter. Hike safer.</span>
      </footer>
    </div>
  );
}
