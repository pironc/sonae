import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import HeroMapCanvas from "./HeroMapCanvas";

/**
 * Attio-style hero stage: one large product window over a striped field.
 * Its placement stays clamped between the hero band and the mountain marquee.
 */

/** Home offset as a fraction of the stage size — sits above stage center. */
const HOME = { fx: 0, fy: -0.14 };
const CARD_Z = 40;

const EDGE_PAD = 16; // px gap from hero band / marquee

/** Must match `.lp-stage.is-in .lp-hero-reveal` opacity animation in landing.css. */
const STAGE_FADE_MS = 1650;
/** Keyframe hits opacity 0.4 at 21% — hold the map demo until then. */
const STAGE_FADE_TO_40_MS = Math.round(STAGE_FADE_MS * 0.21);

export default function HeroStage({
  reveal = false,
  /** Fade starts this many ms after the shared hero clock (after title/lede/CTAs). */
  revealDelayMs = 0,
}: {
  reveal?: boolean;
  revealDelayMs?: number;
}) {
  const { t } = useTranslation();
  const [demoActive, setDemoActive] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardEl = useRef<HTMLDivElement>(null);
  const card = useRef({ x: 0, y: 0 });
  const rect = useRef<DOMRect | null>(null);
  const placed = useRef(false); // true after first real layout — resize keeps positions
  const size = useRef({ w: 0, h: 0 });

  // Don't start the in-window map demo until the product window fade has
  // reached 40% opacity (same milestone as the hero cascade keyframes).
  useEffect(() => {
    if (!reveal) {
      setDemoActive(false);
      return;
    }
    const ms = revealDelayMs + STAGE_FADE_TO_40_MS;
    const id = window.setTimeout(() => setDemoActive(true), ms);
    return () => window.clearTimeout(id);
  }, [reveal, revealDelayMs]);

  useEffect(() => {
    const measure = () => {
      rect.current = stageRef.current?.getBoundingClientRect() ?? null;
    };

    const home = () => {
      const w = rect.current?.width ?? 0;
      const h = rect.current?.height ?? 0;
      return { x: HOME.fx * w, y: HOME.fy * h };
    };

    const paint = () => {
      const c = card.current;
      const el = cardEl.current;
      if (!el) return;
      el.style.transform = `translate(calc(-50% + ${c.x.toFixed(2)}px), calc(-50% + ${c.y.toFixed(2)}px))`;
      el.style.zIndex = String(CARD_Z);
    };

    /** Keep the whole card between the hero white band and the marquee. */
    const clamp = (x: number, y: number) => {
      const stage = rect.current ?? stageRef.current?.getBoundingClientRect() ?? null;
      const el = cardEl.current;
      if (!stage || !el) return { x, y };

      const cw = el.offsetWidth || 0;
      const ch = el.offsetHeight || cw * 0.625;
      const scx = stage.left + stage.width / 2;
      const scy = stage.top + stage.height / 2;

      const hero = document.querySelector(".lp-hero");
      const marquee = document.querySelector(".lp-marquee");
      const topLimit = hero
        ? hero.getBoundingClientRect().bottom + EDGE_PAD
        : stage.top + EDGE_PAD;
      const botLimit = marquee
        ? marquee.getBoundingClientRect().top - EDGE_PAD
        : stage.bottom - EDGE_PAD;

      const viewPad = 24;
      const minCx = viewPad + cw / 2;
      const maxCx = window.innerWidth - viewPad - cw / 2;

      let cx = scx + x;
      let cy = scy + y;
      cx = Math.min(maxCx, Math.max(minCx, cx));

      const minCy = topLimit + ch / 2;
      const maxCy = botLimit - ch / 2;
      if (minCy <= maxCy) {
        cy = Math.min(maxCy, Math.max(minCy, cy));
      } else {
        cy = (topLimit + botLimit) / 2;
      }

      return { x: cx - scx, y: cy - scy };
    };

    const layout = (seedHome: boolean) => {
      const prev = size.current;
      measure();
      const r = rect.current;
      if (!r || r.width < 2 || r.height < 2) return;

      const sx = prev.w > 0 ? r.width / prev.w : 1;
      const sy = prev.h > 0 ? r.height / prev.h : 1;
      size.current = { w: r.width, h: r.height };

      const c = card.current;
      if (seedHome) {
        const h = home();
        c.x = h.x;
        c.y = h.y;
      } else {
        c.x *= sx;
        c.y *= sy;
      }
      const p = clamp(c.x, c.y);
      c.x = p.x;
      c.y = p.y;
      paint();
      placed.current = true;
    };

    const onResize = () => layout(!placed.current);

    layout(true);
    const ro = new ResizeObserver(onResize);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener("resize", onResize);

    return () => {
      window.removeEventListener("resize", onResize);
      ro.disconnect();
    };
  }, []);

  return (
    <div
      ref={stageRef}
      className={`lp-stage ${reveal ? "is-in" : ""}`}
      aria-label={t("aria.productPreview")}
      role="group"
    >
      <div className="lp-stage-bg" aria-hidden="true">
        {/* Attio-style depth: bottom glow + pinstripes + top white crater radial */}
        <div className="lp-stage-glow" />
        <div className="lp-stage-stripes" />
        <div className="lp-stage-crater" />
      </div>
      <div
        className="lp-cards lp-hero-reveal"
        style={{ ["--lp-hero-delay" as string]: `${revealDelayMs}ms` }}
      >
        <div
          ref={cardEl}
          className="lp-card main"
          draggable={false}
          onDragStart={(ev) => ev.preventDefault()}
        >
          <div className="lp-media">
            <div className="lp-media-chrome" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
            <div className="lp-media-pane">
              <HeroMapCanvas active={demoActive} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

