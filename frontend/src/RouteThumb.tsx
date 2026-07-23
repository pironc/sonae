/** My Routes card preview — baked MapTiler image when available, else SVG path. */

import { useEffect, useId, useState } from "react";

type Props = {
  path: [number, number][];
  /** When true, load `/api/routes/{hash}/thumbnail` (same-origin cookies). */
  hasThumbnail?: boolean;
  routeHash?: string;
  /** Cache-buster (`routes.updated_at`) so a rebake replaces the prior image. */
  updatedAt?: string;
  className?: string;
};

function SvgThumb({ path, className }: { path: [number, number][]; className?: string }) {
  // useId can include colons; strip them so `url(#id)` works in SVG.
  const gradId = `rt${useId().replace(/:/g, "")}`;
  if (path.length < 2) {
    return <div className={className} aria-hidden="true" />;
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [lat, lon] of path) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  const pad = 0.08;
  const latSpan = Math.max(maxLat - minLat, 1e-5);
  const lonSpan = Math.max(maxLon - minLon, 1e-5);
  const padLat = latSpan * pad;
  const padLon = lonSpan * pad;
  minLat -= padLat;
  maxLat += padLat;
  minLon -= padLon;
  maxLon += padLon;

  const w = 320;
  const h = 180;
  const points = path
    .map(([lat, lon]) => {
      const x = ((lon - minLon) / (maxLon - minLon)) * w;
      const y = (1 - (lat - minLat) / (maxLat - minLat)) * h;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg
      className={className}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--surface-soft)" />
          <stop offset="100%" stopColor="var(--surface-strong)" />
        </linearGradient>
      </defs>
      <rect width={w} height={h} fill={`url(#${gradId})`} />
      <g stroke="var(--hairline)" strokeWidth="1" opacity="0.55">
        {Array.from({ length: 6 }, (_, i) => {
          const y = ((i + 1) / 7) * h;
          return <line key={i} x1="0" y1={y} x2={w} y2={y} />;
        })}
      </g>
      <polyline
        points={points}
        fill="none"
        stroke="var(--link)"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function RouteThumb({
  path,
  hasThumbnail,
  routeHash,
  updatedAt,
  className,
}: Props) {
  const [imgFailed, setImgFailed] = useState(false);
  const useImage = Boolean(hasThumbnail && routeHash && !imgFailed);
  const version = updatedAt ? `?v=${encodeURIComponent(updatedAt)}` : "";

  useEffect(() => {
    setImgFailed(false);
  }, [routeHash, updatedAt]);

  if (useImage && routeHash) {
    return (
      <img
        className={className}
        src={`/api/routes/${encodeURIComponent(routeHash)}/thumbnail${version}`}
        alt=""
        loading="lazy"
        decoding="async"
        onError={() => setImgFailed(true)}
      />
    );
  }

  return <SvgThumb path={path} className={className} />;
}
