import { useEffect, useState } from "react";

/** Animated Talos mark: rounded square ↔ circle.
 *  Hold 3s each; morph 0.375s; light settle only at morph end. */
const SQUARE =
  "M16.00 2.00L18.08 2.00L20.17 2.00L22.25 2.00L24.32 2.13L26.28 2.82L27.95 4.05L29.18 5.72L29.87 7.68L30.00 9.75L30.00 11.83L30.00 13.92L30.00 16.00L30.00 18.08L30.00 20.17L30.00 22.25L29.87 24.32L29.18 26.28L27.95 27.95L26.28 29.18L24.32 29.87L22.25 30.00L20.17 30.00L18.08 30.00L16.00 30.00L13.92 30.00L11.83 30.00L9.75 30.00L7.68 29.87L5.72 29.18L4.05 27.95L2.82 26.28L2.13 24.32L2.00 22.25L2.00 20.17L2.00 18.08L2.00 16.00L2.00 13.92L2.00 11.83L2.00 9.75L2.13 7.68L2.82 5.72L4.05 4.05L5.72 2.82L7.68 2.13L9.75 2.00L11.83 2.00L13.92 2.00Z";

const CIRCLE =
  "M16.00 2.00L17.83 2.12L19.62 2.48L21.36 3.07L23.00 3.88L24.52 4.89L25.90 6.10L27.11 7.48L28.12 9.00L28.93 10.64L29.52 12.38L29.88 14.17L30.00 16.00L29.88 17.83L29.52 19.62L28.93 21.36L28.12 23.00L27.11 24.52L25.90 25.90L24.52 27.11L23.00 28.12L21.36 28.93L19.62 29.52L17.83 29.88L16.00 30.00L14.17 29.88L12.38 29.52L10.64 28.93L9.00 28.12L7.48 27.11L6.10 25.90L4.89 24.52L3.88 23.00L3.07 21.36L2.48 19.62L2.12 17.83L2.00 16.00L2.12 14.17L2.48 12.38L3.07 10.64L3.88 9.00L4.89 7.48L6.10 6.10L7.48 4.89L9.00 3.88L10.64 3.07L12.38 2.48L14.17 2.12Z";

/** Keep in sync with `.logo-dot` jelly animation duration in styles.css */
export const LOGO_MARK_DUR_S = 6.75;

const VALUES = `${SQUARE};${SQUARE};${CIRCLE};${CIRCLE};${SQUARE}`;
// Hold 3s → morph 0.375s → hold 3s → morph 0.375s
const KEY_TIMES = "0;0.444444;0.5;0.944444;1";
// Linear holds; eased morphs (time beziers between consecutive keys)
const KEY_SPLINES = "0 0 1 1;0.4 0.05 0.2 1;0 0 1 1;0.4 0.05 0.2 1";

export default function LogoMark({ className }: { className?: string }) {
  const [reduceMotion, setReduceMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduceMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  return (
    <svg
      className={["logo-dot", !reduceMotion && "logo-dot-jelly", className]
        .filter(Boolean)
        .join(" ")}
      viewBox="0 0 32 32"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
    >
      <path className="logo-dot-shape" fill="currentColor" d={SQUARE}>
        {reduceMotion ? null : (
          <animate
            attributeName="d"
            dur={`${LOGO_MARK_DUR_S}s`}
            repeatCount="indefinite"
            calcMode="spline"
            keyTimes={KEY_TIMES}
            keySplines={KEY_SPLINES}
            values={VALUES}
          />
        )}
      </path>
    </svg>
  );
}
