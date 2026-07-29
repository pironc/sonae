import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { deleteSavedRoute, getSavedRoute } from "./api";
import ConfirmDialog from "./ConfirmDialog";
import RouteThumb from "./RouteThumb";
import ShareDialog from "./ShareDialog";
import type { DistanceUnit, SavedRouteDetail, SavedRouteSummary } from "./types";
import { formatDistance, formatDuration, formatElevation } from "./units";

type Props = {
  route: SavedRouteSummary;
  unit: DistanceUnit;
  onDeleted: (hash: string) => void;
  onUpdated: (detail: SavedRouteDetail) => void;
};

function formatCreatedAt(iso: string, lang: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(lang, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** One route tile on the My Routes grid — thumbnail, title, stats, share/delete. */
export default function RouteCard({ route, unit, onDeleted, onUpdated }: Props) {
  const { t, i18n } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareDetail, setShareDetail] = useState<SavedRouteDetail | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onPointerDown(e: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  async function handleShare() {
    setMenuOpen(false);
    setBusy(true);
    try {
      setShareDetail(await getSavedRoute(route.hash));
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  function openDeleteConfirm() {
    setMenuOpen(false);
    setDeleteOpen(true);
  }

  async function confirmDelete() {
    if (busy) return;
    setBusy(true);
    try {
      await deleteSavedRoute(route.hash);
      setDeleteOpen(false);
      onDeleted(route.hash);
    } catch (err) {
      console.error(err);
    } finally {
      setBusy(false);
    }
  }

  const label = route.title || t("routes.untitled");

  return (
    <>
      <article className={`route-card${busy ? " is-busy" : ""}`}>
        <Link to={`/route/${route.hash}`} className="route-card-thumb-link" title={t("routes.viewRoute")}>
          <RouteThumb
            path={route.path}
            hasThumbnail={route.has_thumbnail}
            routeHash={route.hash}
            updatedAt={route.updated_at}
            className="route-card-thumb"
          />
        </Link>
        <div className="route-card-body">
          <div className="route-card-meta">
            <time dateTime={route.created_at}>{formatCreatedAt(route.created_at, i18n.language)}</time>
            <div className="route-card-meta-right">
              {route.visibility !== "private" ? (
                <span className="route-card-badge">
                  {route.visibility === "public" ? t("routes.public") : t("routes.shared")}
                </span>
              ) : null}
              <div className="route-card-menu" ref={menuRef}>
                <button
                  type="button"
                  className="route-card-menu-btn"
                  aria-label={t("routes.routeOptions")}
                  aria-expanded={menuOpen}
                  aria-haspopup="menu"
                  disabled={busy}
                  onClick={() => setMenuOpen((o) => !o)}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="3.5" r="1.25" fill="currentColor" />
                    <circle cx="8" cy="8" r="1.25" fill="currentColor" />
                    <circle cx="8" cy="12.5" r="1.25" fill="currentColor" />
                  </svg>
                </button>
                {menuOpen ? (
                  <div className="route-card-dropdown" role="menu">
                    <button type="button" role="menuitem" onClick={handleShare}>
                      {t("common.share")}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      onClick={openDeleteConfirm}
                    >
                      {t("common.delete")}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          <h2 className="route-card-title">
            <Link to={`/route/${route.hash}`}>{label}</Link>
          </h2>
          <ul className="route-card-stats">
            <li title={t("map.distance")}>
              <IconDistance />
              <span>
                {route.distance_km != null ? formatDistance(route.distance_km, unit) : "—"}
              </span>
            </li>
            <li title={t("map.estMovingTime")}>
              <IconTime />
              <span>
                {route.duration_hours != null ? formatDuration(route.duration_hours) : "—"}
              </span>
            </li>
            <li title={t("map.elevationGain")}>
              <IconElevation />
              <span>
                {route.elevation_gain_m != null
                  ? formatElevation(route.elevation_gain_m, unit)
                  : "—"}
              </span>
            </li>
          </ul>
        </div>
      </article>
      <ShareDialog
        open={shareDetail !== null}
        route={shareDetail}
        onClose={() => setShareDetail(null)}
        onUpdated={onUpdated}
      />
      <ConfirmDialog
        open={deleteOpen}
        title={t("routes.deleteConfirm.title")}
        body={
          <>{t("routes.deleteConfirm.body", { name: label })}</>
        }
        confirmLabel={t("routes.deleteConfirm.label")}
        busyLabel={t("routes.deleteConfirm.deleting")}
        busy={busy}
        onCancel={() => {
          if (!busy) setDeleteOpen(false);
        }}
        onConfirm={confirmDelete}
      />
    </>
  );
}

function IconDistance() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M2 10.5l3.2-3.2 2.2 2.2L12 3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconTime() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M7 4.2V7l1.8 1.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconElevation() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <path
        d="M1.5 11.5l3.4-5.2 2.2 2.6 2.4-3.8 3 6.4H1.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}
