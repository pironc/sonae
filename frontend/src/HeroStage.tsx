import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import HeroMapCanvas from "./HeroMapCanvas";

/**
 * Attio-style hero stage: one large draggable product window over a striped
 * field. Stays where dropped; travel is clamped between the hero band (above)
 * and the mountain marquee (below).
 */

type Card = { x: number; y: number; z: number };

const HOME = [{ fx: 0, fy: -0.14, z: 40 }]; // sit above stage center

const EDGE_PAD = 16; // px gap from hero band / marquee

/** Main window width as % of the stage — scrolls from START → END. */
const MAIN_W_START = 78;
const MAIN_W_END = 88;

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
  const [demoActive, setDemoActive] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const cardEls = useRef<(HTMLDivElement | null)[]>([]);
  const cards = useRef<Card[]>(HOME.map((h) => ({ x: 0, y: 0, z: h.z })));
  const drag = useRef<{ i: number; grabX: number; grabY: number } | null>(null);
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

    const toStage = (cx: number, cy: number) => {
      const r = rect.current ?? stageRef.current?.getBoundingClientRect() ?? null;
      if (!r) return { px: 0, py: 0 };
      return { px: cx - r.left - r.width / 2, py: cy - r.top - r.height / 2 };
    };

    const home = (i: number) => {
      const w = rect.current?.width ?? 0;
      const h = rect.current?.height ?? 0;
      const H = HOME[i];
      return { x: H.fx * w, y: H.fy * h };
    };

    const paint = (i: number) => {
      const c = cards.current[i];
      const el = cardEls.current[i];
      if (!el) return;
      el.style.transform = `translate(calc(-50% + ${c.x.toFixed(2)}px), calc(-50% + ${c.y.toFixed(2)}px))`;
      el.style.zIndex = String(c.z);
    };

    /** Keep the whole card between the hero white band and the marquee. */
    const clamp = (i: number, x: number, y: number) => {
      const stage = rect.current ?? stageRef.current?.getBoundingClientRect() ?? null;
      const el = cardEls.current[i];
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

    const endDrag = () => {
      const d = drag.current;
      if (!d) return;
      cardEls.current[d.i]?.classList.remove("grabbing");
      const p = clamp(d.i, cards.current[d.i].x, cards.current[d.i].y);
      cards.current[d.i].x = p.x;
      cards.current[d.i].y = p.y;
      paint(d.i);
      drag.current = null;
    };

    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (e.buttons === 0) {
        endDrag();
        return;
      }
      measure();
      const { px, py } = toStage(e.clientX, e.clientY);
      const p = clamp(d.i, px - d.grabX, py - d.grabY);
      cards.current[d.i].x = p.x;
      cards.current[d.i].y = p.y;
      // Re-seat grab when clamped so reversing direction has no dead zone.
      d.grabX = px - p.x;
      d.grabY = py - p.y;
      paint(d.i);
    };

    const onUp = (e: PointerEvent) => {
      if (!drag.current) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      endDrag();
    };

    window.addEventListener("pointermove", onMove, { capture: true });
    window.addEventListener("pointerup", onUp, { capture: true });
    window.addEventListener("pointercancel", onUp, { capture: true });
    window.addEventListener("lostpointercapture", onUp, { capture: true });

    const layout = (seedHome: boolean) => {
      const prev = size.current;
      measure();
      const r = rect.current;
      if (!r || r.width < 2 || r.height < 2) return;

      const sx = prev.w > 0 ? r.width / prev.w : 1;
      const sy = prev.h > 0 ? r.height / prev.h : 1;
      size.current = { w: r.width, h: r.height };

      for (let i = 0; i < cards.current.length; i++) {
        if (drag.current?.i === i) continue;
        if (seedHome) {
          const h = home(i);
          cards.current[i].x = h.x;
          cards.current[i].y = h.y;
        } else {
          cards.current[i].x *= sx;
          cards.current[i].y *= sy;
        }
        const p = clamp(i, cards.current[i].x, cards.current[i].y);
        cards.current[i].x = p.x;
        cards.current[i].y = p.y;
        paint(i);
      }
      placed.current = true;
    };

    const onResize = () => {
      layout(!placed.current);
      applyScrollZoom();
    };

    const reclampAll = () => {
      measure();
      for (let i = 0; i < cards.current.length; i++) {
        if (drag.current?.i === i) continue;
        const p = clamp(i, cards.current[i].x, cards.current[i].y);
        cards.current[i].x = p.x;
        cards.current[i].y = p.y;
        paint(i);
      }
    };

    /** Map stage scroll position → main window width (70% → 80%). */
    const applyScrollZoom = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) {
        stage.style.setProperty("--lp-main-w", `${MAIN_W_START}%`);
        return;
      }
      const r = stage.getBoundingClientRect();
      const vh = window.innerHeight;
      // Zoom while the stage climbs through the upper half of the viewport.
      const startY = vh * 0.62;
      const endY = vh * 0.18;
      const raw = (startY - r.top) / Math.max(1, startY - endY);
      const t = Math.min(1, Math.max(0, raw));
      // Ease-out so the last stretch of zoom feels soft.
      const eased = 1 - (1 - t) * (1 - t);
      const w = MAIN_W_START + (MAIN_W_END - MAIN_W_START) * eased;
      stage.style.setProperty("--lp-main-w", `${w.toFixed(2)}%`);
    };

    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        applyScrollZoom();
        reclampAll();
      });
    };

    layout(true);
    applyScrollZoom();
    const ro = new ResizeObserver(onResize);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.removeEventListener("pointermove", onMove, { capture: true });
      window.removeEventListener("pointerup", onUp, { capture: true });
      window.removeEventListener("pointercancel", onUp, { capture: true });
      window.removeEventListener("lostpointercapture", onUp, { capture: true });
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      ro.disconnect();
    };
  }, []);

  const startDrag = (i: number, e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* window listeners still cover it */
    }

    rect.current = stageRef.current?.getBoundingClientRect() ?? rect.current;
    const r = rect.current;
    const px = r ? e.clientX - r.left - r.width / 2 : 0;
    const py = r ? e.clientY - r.top - r.height / 2 : 0;
    const c = cards.current[i];

    drag.current = { i, grabX: px - c.x, grabY: py - c.y };
    cards.current.forEach((cc, j) => {
      cc.z = j === i ? 100 : HOME[j].z;
      const el = cardEls.current[j];
      if (el) el.style.zIndex = String(cc.z);
    });
    cardEls.current[i]?.classList.add("grabbing");
  };

  const CARDS: { cls: string; label?: string; content: ReactNode }[] = [
    { cls: "main", content: <HeroMapCanvas active={demoActive} /> },
  ];

  return (
    <div
      ref={stageRef}
      className={`lp-stage ${reveal ? "is-in" : ""}`}
      aria-label="Product preview"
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
        {CARDS.map((card, i) => (
          <div
            key={i}
            ref={(el) => {
              cardEls.current[i] = el;
            }}
            className={`lp-card ${card.cls}`}
            draggable={false}
            onDragStart={(ev) => ev.preventDefault()}
            onPointerDown={(ev) => startDrag(i, ev)}
          >
            <div className="lp-media">
              <div className="lp-media-chrome" aria-hidden="true">
                <i />
                <i />
                <i />
              </div>
              <div className="lp-media-pane">
                {card.content}
                {card.label && <div className="lp-media-label">{card.label}</div>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

