import { useEffect, useRef, useState } from "react";

/**
 * Reveal-on-scroll engine — the same technique Attio's landing uses (no motion
 * library): an IntersectionObserver toggles a boolean, the component adds a CSS
 * class, and the transition lives in landing.css. Reveals once, then disconnects
 * so scrolling back up doesn't re-hide. Respects prefers-reduced-motion by
 * treating "reduce" as "already visible" (never observe, never delay).
 */
export function useInView<T extends HTMLElement>(
  options?: IntersectionObserverInit,
) {
  const ref = useRef<T>(null);
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [inView, setInView] = useState<boolean>(!!reduced);

  useEffect(() => {
    if (reduced) return; // already "in view"; nothing to observe
    const el = ref.current;
    if (!el) return;
    // Already scrolled past → show instantly (no animation on scroll-back).
    if (el.getBoundingClientRect().bottom <= 0) {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          io.disconnect(); // reveal once
        }
      },
      { threshold: 0.15, rootMargin: "0px 0px -10% 0px", ...options },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reduced, options]);

  return { ref, inView };
}
