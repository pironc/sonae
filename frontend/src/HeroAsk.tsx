import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { appTarget } from "./SiteChrome";

// Landing hero: a prompt box that types real questions, over a full-bleed,
// faint contour-line ("topo") background.

// Contours are traced from one smooth height field (marching squares), so,
// like on a real topo map, lines never cross. Canvas is 1440×900 (a typical
// full window); summits sit off-centre and one below the bottom edge so lines
// reach every side.
const W = 1440;
const H = 900;
const CELL = 12; // px per grid cell — smaller is smoother, heavier
const LEVELS = 24;

const SUMMITS = [
  { x: 240, y: 440, a: 1.0, sx: 250, sy: 210 },
  { x: 1220, y: 290, a: 1.15, sx: 270, sy: 220 },
  { x: 760, y: 1060, a: 0.85, sx: 420, sy: 250 },
  { x: 1400, y: 900, a: 0.45, sx: 200, sy: 180 },
  { x: -40, y: -20, a: 0.5, sx: 260, sy: 200 },
];

function height(x: number, y: number) {
  let h = 0;
  for (const s of SUMMITS) {
    const dx = (x - s.x) / s.sx;
    const dy = (y - s.y) / s.sy;
    h += s.a * Math.exp(-0.5 * (dx * dx + dy * dy));
  }
  // Gentle undulation so the rings wobble like terrain, not like ellipses.
  return h + 0.05 * Math.sin(x / 97 + y / 151) + 0.03 * Math.sin(x / 61 - y / 79);
}

// Marching-squares segments per case: corners tl=8 tr=4 br=2 bl=1,
// edges 0=top 1=right 2=bottom 3=left.
const CASES: number[][][] = [
  [], [[3, 2]], [[2, 1]], [[3, 1]], [[0, 1]], [[0, 1], [3, 2]], [[0, 2]], [[3, 0]],
  [[3, 0]], [[0, 2]], [[3, 0], [2, 1]], [[0, 1]], [[3, 1]], [[2, 1]], [[3, 2]], [],
];

function traceContours(): string {
  const cols = Math.ceil(W / CELL) + 1;
  const rows = Math.ceil(H / CELL) + 1;
  const v = new Float32Array(cols * rows);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const h = height(i * CELL, j * CELL);
      v[j * cols + i] = h;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
  }
  const out: string[] = [];
  const step = (hi - lo) / (LEVELS + 1);
  for (let k = 1; k <= LEVELS; k++) {
    const L = lo + k * step;
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = v[j * cols + i]; // tl
        const b = v[j * cols + i + 1]; // tr
        const c = v[(j + 1) * cols + i + 1]; // br
        const d = v[(j + 1) * cols + i]; // bl
        const idx = (a > L ? 8 : 0) | (b > L ? 4 : 0) | (c > L ? 2 : 0) | (d > L ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const x0 = i * CELL;
        const y0 = j * CELL;
        const pt = (e: number): string => {
          let x = x0;
          let y = y0;
          if (e === 0) x += (CELL * (L - a)) / (b - a);
          else if (e === 1) (x += CELL), (y += (CELL * (L - b)) / (c - b));
          else if (e === 2) (y += CELL), (x += (CELL * (L - d)) / (c - d));
          else y += (CELL * (L - a)) / (d - a);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        };
        for (const [e1, e2] of CASES[idx]) out.push(`M${pt(e1)}L${pt(e2)}`);
      }
    }
  }
  return out.join("");
}

/** Topo contour lines over the whole hero. Computed once (~20 ms). */
export function HeroContours() {
  const d = useMemo(traceContours, []);
  return (
    <svg className="lp-hero-contours" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** `startAfterMs`: wait this long before typing (the hero's fade-in), or
 *  `null` to hold off entirely (hero not in view yet). */
export function HeroAsk({ startAfterMs }: { startAfterMs: number | null }) {
  const { t } = useTranslation();
  const raw = t("chat.demo", { returnObjects: true });
  const questions = Array.isArray(raw) ? (raw as { q: string }[]).map((d) => d.q) : [];

  // Type a question, hold, erase (faster than typing), next. One 10 ms tick;
  // setInterval, not rAF, so hidden tabs don't freeze it.
  const [text, setText] = useState("");
  const started = useRef(false);
  useEffect(() => {
    if (!questions.length || startAfterMs === null) return;
    const TYPE_EVERY = 2; // ticks per typed character (~22 ms)
    const ERASE_EVERY = 1; // ticks per erased character (~10 ms)
    const HOLD_TICKS = 250; // ~2.5 s on the full question
    const GAP_TICKS = 30; // ~0.3 s on the empty box
    let qi = 0;
    let n = 0;
    let dir: 1 | -1 = 1;
    // First run waits for the fade-in; a later re-run (language switch) doesn't.
    let wait = started.current ? 0 : Math.ceil(startAfterMs / 11);
    started.current = true;
    let tick = 0;
    const id = window.setInterval(() => {
      if (wait > 0) {
        wait--;
        return;
      }
      if (++tick % (dir === 1 ? TYPE_EVERY : ERASE_EVERY) !== 0) return;
      const q = questions[qi % questions.length];
      n += dir;
      if (n >= q.length) {
        dir = -1;
        wait = HOLD_TICKS;
      } else if (n <= 0) {
        dir = 1;
        qi++;
        wait = GAP_TICKS;
      }
      setText(q.slice(0, Math.max(0, n)));
    }, 11);
    return () => window.clearInterval(id);
  }, [questions.join("|"), startAfterMs]); // re-run on language change / start

  const href = appTarget();
  return (
    <div className="lp-hero-ask">
      <a className="lp-hero-prompt" href={href}>
        <span className="lp-hero-prompt-text">
          {text}
          <span className="lp-hero-caret" aria-hidden="true" />
        </span>
        <span className="lp-hero-prompt-send" aria-label={t("footer.links.askSonae")}>
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </a>
    </div>
  );
}
