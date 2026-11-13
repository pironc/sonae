import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import LogoMark from "../LogoMark";

// Split sign-in / register screen (HomeExchange-style): brand + pitch on the
// left, the form card on the right, soft mountain ridges along the bottom.

const W = 1440;
const H = 360;

/** Deterministic 0..1 noise so the art is identical on every load. */
const rnd = (i: number) => {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/** A soft range: the sum of a few wide gaussian hills, normalised so the
 *  highest summit reaches `amp`. Rounded summits, no creases or spikes. */
function range(base: number, amp: number, seed: number, hills = 5): (x: number) => number {
  const bumps = Array.from({ length: hills }, (_, k) => ({
    c: -80 + ((k + 0.5) / hills) * (W + 160) + (rnd(seed * 31 + k) - 0.5) * 140,
    s: 85 + rnd(seed * 17 + k) * 85,
    h: 0.35 + rnd(seed * 7 + k) * 0.65,
  }));
  const raw = (x: number) => {
    let v = 0;
    for (const b of bumps) v += b.h * Math.exp(-((x - b.c) ** 2) / (2 * b.s * b.s));
    return v;
  };
  let peak = 0;
  for (let x = 0; x <= W; x += 8) peak = Math.max(peak, raw(x));
  return (x: number) => base - (amp * raw(x)) / (peak || 1);
}

const area = (y: (x: number) => number) => {
  const pts: string[] = [];
  for (let x = 0; x <= W; x += 8) pts.push(`${x},${y(x).toFixed(1)}`);
  return `M0,${H}L${pts.join("L")}L${W},${H}Z`;
};

// Back to front. The back range's summit sits well below the top of the
// viewBox and its fill fades out upwards, so it never shows an edge, even
// when a wide window crops the top of the art.
const RANGES = [
  { base: 215, amp: 150, seed: 1 },
  { base: 260, amp: 135, seed: 2 },
  { base: 305, amp: 110, seed: 3 },
  { base: 350, amp: 80, seed: 4 },
];
const BACK_TOP = RANGES[0].base - RANGES[0].amp;

/** Soft layered mountain ridges along the bottom of the screen. */
export function AuthRidges() {
  const paths = useMemo(() => RANGES.map((r) => area(range(r.base, r.amp, r.seed))), []);
  return (
    <svg className="auth-ridges" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="auth-ridge-fade" gradientUnits="userSpaceOnUse" x1="0" y1={BACK_TOP} x2="0" y2={BACK_TOP + 150}>
          <stop offset="0%" className="auth-ridge-fade-from" />
          <stop offset="100%" className="auth-ridge-fade-to" />
        </linearGradient>
      </defs>
      {paths.map((d, i) => (
        <path key={i} d={d} className={`is-l${i}`} fill={i === 0 ? "url(#auth-ridge-fade)" : undefined} />
      ))}
    </svg>
  );
}

/** Left column: brand + pitch. */
export function AuthSide() {
  const { t } = useTranslation();
  return (
    <aside className="auth-side">
      <div className="auth-side-copy">
        <div className="auth-side-brand">
          <LogoMark />
          <span>Sonae</span>
        </div>
        <p className="auth-side-tagline">{t("footer.tagline")}</p>
      </div>
    </aside>
  );
}
