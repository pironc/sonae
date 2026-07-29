import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { maptilerApiKey } from "./mapConfig";

export type PlaceHit = {
  id: string;
  label: string;
  center: [number, number]; // [lng, lat]
};

type Props = {
  onSelect: (place: PlaceHit) => void;
  /** Overrides the default location-search placeholder. */
  placeholder?: string;
};

type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; hits: PlaceHit[] }
  | { status: "error" };

/** Map toolbar place search via MapTiler forward geocoding. */
export default function MapLocationSearch({
  onSelect,
  placeholder,
}: Props) {
  const { t } = useTranslation();
  const resolvedPlaceholder = placeholder ?? t("map.searchPlaceholder");
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<SearchState>({ status: "idle" });
  const [activeIndex, setActiveIndex] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // After a pick (click/Enter), ignore the next query sync so we don't reopen
  // results for the filled-in label — only reopen when the user edits again.
  const skipNextSearchRef = useRef(false);

  useEffect(() => {
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setState({ status: "idle" });
      setOpen(false);
      return;
    }

    setState({ status: "loading" });
    setOpen(true);
    debounceRef.current = setTimeout(() => {
      void searchPlaces(trimmed)
        .then((hits) => {
          setState({ status: "ready", hits });
          setActiveIndex(0);
        })
        .catch((err) => {
          console.error(err);
          setState({ status: "error" });
        });
    }, 280);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const hits = state.status === "ready" ? state.hits : [];

  function choose(hit: PlaceHit) {
    skipNextSearchRef.current = true;
    setQuery(hit.label);
    setOpen(false);
    setState({ status: "idle" });
    onSelect(hit);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open || hits.length === 0) {
      if (e.key === "Escape") setOpen(false);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % hits.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + hits.length) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(hits[activeIndex] ?? hits[0]);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="map-search" ref={rootRef}>
      <label className="map-search-field">
        <svg width="15" height="15" viewBox="0 0 15 15" aria-hidden="true">
          <circle
            cx="6.5"
            cy="6.5"
            r="4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          />
          <path
            d="M10 10l3 3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={resolvedPlaceholder}
          aria-label={resolvedPlaceholder}
          aria-autocomplete="list"
          aria-controls={listId}
          aria-expanded={open}
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {open ? (
        <ul className="map-search-results" id={listId} role="listbox">
          {state.status === "loading" ? (
            <li className="map-search-status">{t("common.search")}...</li>
          ) : state.status === "error" ? (
            <li className="map-search-status">{t("errors.searchFailed")}</li>
          ) : hits.length === 0 ? (
            <li className="map-search-status">{t("errors.noPlaces")}</li>
          ) : (
            hits.map((hit, i) => (
              <li key={hit.id} role="option" aria-selected={i === activeIndex}>
                <button
                  type="button"
                  className={i === activeIndex ? "is-active" : undefined}
                  onMouseEnter={() => setActiveIndex(i)}
                  onClick={() => choose(hit)}
                >
                  {hit.label}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

async function searchPlaces(query: string): Promise<PlaceHit[]> {
  const key = maptilerApiKey();
  if (!key) return [];
  const url =
    `https://api.maptiler.com/geocoding/${encodeURIComponent(query)}.json` +
    `?key=${encodeURIComponent(key)}&limit=6`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`geocode_${response.status}`);
  const data = (await response.json()) as {
    features?: Array<{
      id?: string;
      place_name?: string;
      text?: string;
      center?: [number, number];
      geometry?: { coordinates?: [number, number] };
    }>;
  };
  return (data.features ?? [])
    .map((f, i) => {
      const center = f.center ?? f.geometry?.coordinates;
      if (!center || center.length < 2) return null;
      return {
        id: String(f.id ?? `${center[0]},${center[1]},${i}`),
        label: f.place_name || f.text || query,
        center: [center[0], center[1]] as [number, number],
      };
    })
    .filter((h): h is PlaceHit => h != null);
}
