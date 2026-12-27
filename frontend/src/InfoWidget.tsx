import { type ReactNode } from "react";
import "./info-widget.css";

interface InfoWidgetProps {
  /** Icon rendered inside the top-right circular badge.
   *  Ignored when `status` is set — status drives its own icon. */
  badge?: ReactNode;
  /** Label — top-left, same row as the badge. */
  title: string;
  /** Large data value at the bottom-left. */
  value?: ReactNode;
  /** Slot for bottom-right content (e.g. wind speed). */
  extra?: ReactNode;
  /** Card tint colour. Use `status` for preset colours instead. */
  color?: string;
  /** Preset status — drives colour, badge icon, and badge colour. */
  status?: "suitable" | "limited" | "not-suitable";
  /** Badge circle colour. Defaults to `color` or status colour. */
  badgeColor?: string;
  /** Card variant. */
  variant?: "incomplete" | "daynight" | "moon";
  /** Text shown on hover overlay. */
  hoverText?: ReactNode;
  /** Fill the parent's width (grid cell) instead of the fixed 300px. */
  fluid?: boolean;
  /** Makes the card an action (button semantics, keyboard, pointer cursor). */
  onClick?: () => void;
}

/** Card size: 300px wide (unless `fluid`) × 150px tall. */
const WIDGET_W = 300;
const WIDGET_H = 150;

const STATUS_COLORS: Record<string, string> = {
  suitable: "var(--widget-ok)",
  limited: "var(--widget-warn)",
  "not-suitable": "var(--widget-bad)",
};

/* ---- Status badge SVGs ---- */

function Checkmark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M4 9.5l3 3 7-7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WarningMark() {
  return <span className="iw-qmark">!</span>;
}

function CrossMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
      <path d="M5.5 5.5l7 7M12.5 5.5l-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function QuestionMark() {
  return <span className="iw-qmark">?</span>;
}

const STATUS_ICONS: Record<string, ReactNode> = {
  suitable: <Checkmark />,
  limited: <WarningMark />,
  "not-suitable": <CrossMark />,
};

export default function InfoWidget({
  badge,
  title,
  value,
  extra,
  color,
  status,
  badgeColor,
  variant,
  hoverText,
  fluid,
  onClick,
}: InfoWidgetProps) {
  const resolvedColor = status ? STATUS_COLORS[status] : color ?? "var(--widget-default)";
  const isIncomplete = variant === "incomplete";
  const icon = status
    ? STATUS_ICONS[status]
    : isIncomplete
      ? badge ?? <QuestionMark />
      : badge;
  const isDaynight = variant === "daynight";
  const isMoon = variant === "moon";
  const style = {
    width: fluid ? "100%" : WIDGET_W,
    height: WIDGET_H,
    "--iw-color": resolvedColor,
    "--iw-badge-color": badgeColor ?? resolvedColor,
  } as React.CSSProperties;

  return (
    <div
      className={`iw ${isIncomplete ? "iw-incomplete" : ""} ${isDaynight ? "iw-daynight" : ""} ${isMoon ? "iw-moon" : ""} ${onClick ? "iw-action" : ""}`}
      style={style}
      {...(onClick
        ? {
            role: "button",
            tabIndex: 0,
            onClick,
            onKeyDown: (event: React.KeyboardEvent) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onClick();
              }
            },
          }
        : {})}
    >
      {/* Dot-matrix texture — ::after on .iw, masked to top-right corner */}
      {/* Top row: title (left) + badge (right), vertically centered together */}
      <div className="iw-top">
        <span className="iw-title">{title}</span>
        <span className="iw-badge" aria-hidden="true">
          {icon}
        </span>
      </div>
      {/* Body — value pinned bottom-left, extra pinned bottom-right */}
      <div className="iw-body">
        {value && <span className="iw-value">{value}</span>}
      </div>
      {extra && <div className="iw-extra">{extra}</div>}
      {/* Hover overlay — darkens + shows hoverText */}
      {hoverText && (
        <div className="iw-overlay">
          <p className="iw-overlay-text">{hoverText}</p>
        </div>
      )}
    </div>
  );
}
