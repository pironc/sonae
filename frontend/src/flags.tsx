import type { ReactElement, SVGProps } from "react";

// All flags share a 24×18 (4:3) viewBox so they render as identical rounded
// rectangles regardless of each country's official ratio.
const svg = {
  viewBox: "0 0 24 18",
  width: "100%",
  height: "100%",
  preserveAspectRatio: "xMidYMid meet" as const,
};

// A 5-pointed star, outer radius 1, one tip pointing up, centred at (0,0).
const STAR =
  "M0,-1 L0.225,-0.309 L0.951,-0.309 L0.363,0.118 L0.588,0.809 " +
  "L0,0.382 L-0.588,0.809 L-0.363,0.118 L-0.951,-0.309 L-0.225,-0.309 Z";

export function BritishFlag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svg} {...props}>
      <rect width="24" height="18" fill="#012169" />
      <path d="M0,0 24,18 M24,0 0,18" stroke="#FFFFFF" strokeWidth="3.6" />
      <path d="M0,0 24,18 M24,0 0,18" stroke="#C8102E" strokeWidth="1.6" />
      <path d="M12,0 V18 M0,9 H24" stroke="#FFFFFF" strokeWidth="6" />
      <path d="M12,0 V18 M0,9 H24" stroke="#C8102E" strokeWidth="3.6" />
    </svg>
  );
}

export function FrenchFlag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svg} {...props}>
      <rect width="8" height="18" fill="#0055A4" />
      <rect x="8" width="8" height="18" fill="#FFFFFF" />
      <rect x="16" width="8" height="18" fill="#EF4135" />
    </svg>
  );
}

export function SpanishFlag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svg} {...props}>
      <rect width="24" height="18" fill="#AA151B" />
      <rect y="4.5" width="24" height="9" fill="#F1BF00" />
    </svg>
  );
}

export function RussianFlag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svg} {...props}>
      <rect width="24" height="18" fill="#FFFFFF" />
      <rect y="6" width="24" height="6" fill="#0039A6" />
      <rect y="12" width="24" height="6" fill="#D52B1E" />
    </svg>
  );
}

export function ChineseFlag(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...svg} {...props}>
      <rect width="24" height="18" fill="#DE2910" />
      <g fill="#FFDE00">
        <path d={STAR} transform="translate(6 6) scale(3)" />
        <path d={STAR} transform="translate(11.5 2.5) rotate(237.5) scale(1.1)" />
        <path d={STAR} transform="translate(13.5 5) rotate(262.4) scale(1.1)" />
        <path d={STAR} transform="translate(13.5 8.5) rotate(288.4) scale(1.1)" />
        <path d={STAR} transform="translate(11.5 11) rotate(312.3) scale(1.1)" />
      </g>
    </svg>
  );
}

const FLAGS: Record<string, (props: SVGProps<SVGSVGElement>) => ReactElement> = {
  en: BritishFlag,
  zh: ChineseFlag,
  fr: FrenchFlag,
  es: SpanishFlag,
  ru: RussianFlag,
};

/** A small rounded flag for the given locale. Default frame: 20×15. */
export function FlagIcon({ locale, className }: { locale: string; className?: string }) {
  const Flag = FLAGS[locale] ?? FLAGS.en;
  return (
    <span
      aria-hidden
      className={className ?? ""}
      style={{
        display: "inline-flex",
        flexShrink: 0,
        overflow: "hidden",
        width: 20,
        height: 15,
        borderRadius: 3,
        boxShadow: "inset 0 0 0 0.5px rgba(0,0,0,0.12)",
      }}
    >
      <Flag />
    </span>
  );
}
