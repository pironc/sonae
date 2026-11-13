import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Option shape for the custom Dropdown: a value, label and leading icon. */
export type PrefOption<T extends string> = {
  value: T;
  label: string;
  icon: ReactNode;
};

/** Two-or-more mutually-exclusive choices as a hairline-bordered toggle; the
 * active option gets the near-black fill with a sliding indicator. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const [indicator, setIndicator] = useState<{ left: number; width: number }>({ left: 0, width: 0 });
  const [ready, setReady] = useState(false);
  /** True only when the user clicked — suppress animation on external re-renders
   * (language switch, window resize). */
  const fromClick = useRef(false);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const btn = root.querySelector<HTMLElement>(`[data-seg-value="${value}"]`);
    if (!btn) return;

    const wasClick = fromClick.current;
    fromClick.current = false;

    const measure = () => {
      const rr = root.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const style = getComputedStyle(root);
      const bl = parseFloat(style.borderLeftWidth) || 0;
      setIndicator({ left: br.left - rr.left - bl, width: br.width });
    };

    // Only animate when the user clicked — language changes skip the slide.
    // Enable the transition in the same commit as the move (not a frame later),
    // otherwise the very first click jumps instead of sliding.
    if (wasClick) setReady(true);
    measure();
    if (wasClick) {
      const ro = new ResizeObserver(measure);
      ro.observe(root);
      ro.observe(btn);
      window.addEventListener("resize", measure);
      return () => {
        ro.disconnect();
        window.removeEventListener("resize", measure);
      };
    } else {
      // Jump instantly, no animation — ResizeObserver keeps position synced.
      setReady(false);
      const ro = new ResizeObserver(() => {
        const rr = root.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        const style = getComputedStyle(root);
        const bl = parseFloat(style.borderLeftWidth) || 0;
        setIndicator({ left: br.left - rr.left - bl, width: br.width });
        setReady(false);
      });
      ro.observe(root);
      ro.observe(btn);
      return () => ro.disconnect();
    }
  }, [value, options]);

  function handleClick(v: T) {
    fromClick.current = true;
    onChange(v);
  }

  return (
    <div ref={ref} className="segmented" role="group">
      <span
        className={`segmented-indicator${ready ? " is-ready" : ""}`}
        style={{ left: indicator.left, width: indicator.width }}
        aria-hidden="true"
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-seg-value={option.value}
          className={option.value === value ? "active" : ""}
          aria-pressed={option.value === value}
          onClick={() => handleClick(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Custom dropdown (not a native <select>, so it's styleable and consistent
 * across platforms). Shows the current selection with a leading icon + chevron;
 * opens a menu of the same. Closes on select, Escape, or an outside click. */
export function Dropdown<T extends string>({
  options,
  value,
  onChange,
}: {
  options: PrefOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={`dropdown ${open ? "open" : ""}`} ref={ref}>
      <button
        type="button"
        className="dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((previous) => !previous)}
      >
        <span className="dropdown-trigger-main">
          {current?.icon && <span className="dropdown-icon">{current.icon}</span>}
          <span>{current?.label}</span>
        </span>
        <svg className="dropdown-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="dropdown-menu" role="listbox">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`dropdown-item ${option.value === value ? "active" : ""}`}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span className="dropdown-item-row">
                <span className="dropdown-item-main">
                  <span className="dropdown-icon">{option.icon}</span>
                  <span className="dropdown-item-label">{option.label}</span>
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
