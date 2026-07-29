import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const STRIP_DAYS = 7;

/** Returns a locale-aware month+year header string, e.g. "January 2026". */
function fmtMonthYear(date: Date, lang: string): string {
  return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" }).format(date);
}

/** Returns e.g. "Wed 12 Jan" for the given ISO date string. */
function prettyDate(iso: string, lang: string): string {
  // Use a 2026 date to get the right month abbreviation
  return new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));
}

/** Single-letter weekday: "S", "M", "T", … */
function weekdayLetter(date: Date, lang: string): string {
  return new Intl.DateTimeFormat(lang, { weekday: "narrow" }).format(date);
}

/** Local-calendar date as `YYYY-MM-DD` (lexicographic order == chronological,
 * so plain string comparison works for range checks). Deliberately not UTC:
 * the hiker picks days in their own timezone. */
function toISODate(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function startOfToday(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
}

type DayState = "start" | "end" | "in" | "none";

interface DateRangePickerProps {
  start: string | null;
  end: string | null;
  onChange: (start: string | null, end: string | null) => void;
}

/** Day-strip range picker with a calendar that expands notch-style (the same
 * card grows downward — not a separate popup). Selects a trip start + end at
 * day granularity. */
export default function DateRangePicker({ start, end, onChange }: DateRangePickerProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [expanded, setExpanded] = useState(false);
  const today = useMemo(() => startOfToday(), []);
  const todayIso = toISODate(today);
  const [view, setView] = useState(() => ({ year: today.getFullYear(), month: today.getMonth() }));
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function onDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setExpanded(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setExpanded(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [expanded]);

  function pick(iso: string) {
    if (iso < todayIso) return;
    if (!start || (start && end)) {
      onChange(iso, null); // begin a new range
    } else if (iso < start) {
      onChange(iso, null); // clicked before the pending start -> restart from here
    } else {
      onChange(start, iso); // complete the range (same day == single-day trip)
      setExpanded(false);
    }
  }

  function dayState(iso: string): DayState {
    if (start && iso === start) return "start";
    if (end && iso === end) return "end";
    if (start && end && iso > start && iso < end) return "in";
    return "none";
  }

  const stripDays = useMemo(
    () => Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i)),
    [today],
  );

  const monthCells = useMemo(() => {
    const startPad = new Date(view.year, view.month, 1).getDay();
    const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
    const cells: (Date | null)[] = Array.from({ length: startPad }, () => null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(new Date(view.year, view.month, d));
    return cells;
  }, [view]);

  const canGoPrev =
    view.year > today.getFullYear() ||
    (view.year === today.getFullYear() && view.month > today.getMonth());

  function shiftMonth(delta: number) {
    setView((v) => {
      const combined = v.month + delta;
      return {
        year: v.year + Math.floor(combined / 12),
        month: ((combined % 12) + 12) % 12,
      };
    });
  }

  const viewDate = new Date(view.year, view.month, 1);
  const dowLetters = useMemo(
    () => Array.from({ length: 7 }, (_, i) => weekdayLetter(new Date(2024, 0, i + 1), lang)),
    [lang],
  );

  const summary = start
    ? end && end !== start
      ? `${prettyDate(start, lang)} – ${prettyDate(end, lang)}`
      : prettyDate(start, lang)
    : t("date.selectDays");

  return (
    <div className={`date-picker ${expanded ? "expanded" : ""}`} ref={ref}>
      <div className="date-strip">
        {stripDays.map((d) => {
          const iso = toISODate(d);
          return (
            <button
              key={iso}
              type="button"
              className={`date-cell ${dayState(iso)}`}
              onClick={() => pick(iso)}
            >
              <span className="date-dow">{weekdayLetter(d, lang)}</span>
              <span className="date-num">{d.getDate()}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="date-expand"
          aria-label={expanded ? t("date.closeCalendar") : t("date.openCalendar")}
          aria-expanded={expanded}
          onClick={() => setExpanded((e) => !e)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M2 6.5h12M5.5 2v2.5M10.5 2v2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <div className="date-calendar">
        <div className="date-cal-header">
          <button type="button" className="date-cal-nav" onClick={() => shiftMonth(-1)} disabled={!canGoPrev} aria-label={t("date.prevMonth")}>
            ‹
          </button>
          <span className="date-cal-title">
            {fmtMonthYear(viewDate, lang)}
          </span>
          <button type="button" className="date-cal-nav" onClick={() => shiftMonth(1)} aria-label={t("date.nextMonth")}>
            ›
          </button>
        </div>
        <div className="date-cal-dow-row">
          {dowLetters.map((letter, i) => (
            <span key={i} className="date-cal-dow">
              {letter}
            </span>
          ))}
        </div>
        <div className="date-cal-grid">
          {monthCells.map((d, i) => {
            if (!d) return <span key={`pad-${i}`} className="date-cal-pad" />;
            const iso = toISODate(d);
            const past = iso < todayIso;
            return (
              <button
                key={iso}
                type="button"
                className={`date-cal-cell ${dayState(iso)}`}
                disabled={past}
                onClick={() => pick(iso)}
              >
                {d.getDate()}
              </button>
            );
          })}
        </div>
      </div>

      <div className="date-summary">{summary}</div>
    </div>
  );
}
