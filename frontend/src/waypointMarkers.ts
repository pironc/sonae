import type { Map as MaplibreMap } from "maplibre-gl";

/** Shared MapLibre source / layer / image ids for start / via / end markers. */
export const WAYPOINTS_SOURCE_ID = "talos-waypoints";
export const WAYPOINTS_DOTS_LAYER = "talos-waypoints-dots";
export const WAYPOINT_VIA_LAYER = "talos-waypoint-via";
export const WAYPOINT_VIA_ICON_ID = "talos-waypoint-via-target";
export const WAYPOINT_END_LAYER = "talos-waypoint-end";
export const WAYPOINT_END_ICON_ID = "talos-waypoint-end-checkered";

export const WAYPOINT_HIT_LAYERS = [
  WAYPOINTS_DOTS_LAYER,
  WAYPOINT_VIA_LAYER,
  WAYPOINT_END_LAYER,
];

type MapIcon = { width: number; height: number; data: Uint8Array };

/** Checkered end marker (pixelRatio 2 → ~20px on map). */
export function buildCheckeredCircleIcon(): MapIcon {
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const strokeWidth = 3;
  const radius = size / 2 - strokeWidth;

  ctx.save();
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, size, size);
  const squares = 3;
  const gridSize = radius * 1.54;
  const step = gridSize / squares;
  const gridOffset = center - gridSize / 2;
  for (let row = 0; row < squares; row++) {
    for (let col = 0; col < squares; col++) {
      if ((row + col) % 2 !== 0) {
        ctx.fillStyle = "#000000";
        ctx.fillRect(gridOffset + col * step, gridOffset + row * step, step, step);
      }
    }
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.lineWidth = strokeWidth;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();

  const imageData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(imageData.data.buffer) };
}

/** Via "target" ring (pixelRatio 2 → ~18px on map). */
export function buildTargetCircleIcon(): MapIcon {
  const size = 36;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const outerRadius = size / 2 - 1;
  const ringOuterRadius = outerRadius * 0.7;
  const innerRadius = outerRadius * 0.45;

  const disc = (radius: number, color: string) => {
    ctx.beginPath();
    ctx.arc(center, center, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  disc(outerRadius, "#ffffff");
  disc(ringOuterRadius, "#000000");
  disc(innerRadius, "#ffffff");

  const imageData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(imageData.data.buffer) };
}

/** Green start dot for sidebar list parity with the map circle layer. */
export function buildStartDotIcon(): MapIcon {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const center = size / 2;
  const radius = size / 2 - 2;
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fillStyle = "#16a34a";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#ffffff";
  ctx.stroke();
  const imageData = ctx.getImageData(0, 0, size, size);
  return { width: size, height: size, data: new Uint8Array(imageData.data.buffer) };
}

let waypointDotCache: Record<"start" | "via" | "end", string> | null = null;

/** PNG data URLs matching on-map start / via / end markers (for lists). */
export function waypointDotUrls(): Record<"start" | "via" | "end", string> {
  if (waypointDotCache) return waypointDotCache;
  const toUrl = (icon: MapIcon) => {
    const canvas = document.createElement("canvas");
    canvas.width = icon.width;
    canvas.height = icon.height;
    const ctx = canvas.getContext("2d")!;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(icon.data), icon.width, icon.height),
      0,
      0,
    );
    return canvas.toDataURL();
  };
  waypointDotCache = {
    start: toUrl(buildStartDotIcon()),
    via: toUrl(buildTargetCircleIcon()),
    end: toUrl(buildCheckeredCircleIcon()),
  };
  return waypointDotCache;
}

export function ensureWaypointImages(map: MaplibreMap): void {
  if (!map.hasImage(WAYPOINT_VIA_ICON_ID)) {
    map.addImage(WAYPOINT_VIA_ICON_ID, buildTargetCircleIcon(), { pixelRatio: 2 });
  }
  if (!map.hasImage(WAYPOINT_END_ICON_ID)) {
    map.addImage(WAYPOINT_END_ICON_ID, buildCheckeredCircleIcon(), { pixelRatio: 2 });
  }
}

/** Start = green circle, via = target icon, end = checkered — same as the editor. */
export function addWaypointMarkerLayers(
  map: MaplibreMap,
  sourceId: string = WAYPOINTS_SOURCE_ID,
): void {
  ensureWaypointImages(map);

  if (!map.getLayer(WAYPOINTS_DOTS_LAYER)) {
    map.addLayer({
      id: WAYPOINTS_DOTS_LAYER,
      type: "circle",
      source: sourceId,
      filter: ["==", ["get", "role"], "start"],
      paint: {
        "circle-radius": 7,
        "circle-color": "#16a34a",
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
      },
    });
  }

  if (!map.getLayer(WAYPOINT_VIA_LAYER)) {
    map.addLayer({
      id: WAYPOINT_VIA_LAYER,
      type: "symbol",
      source: sourceId,
      filter: ["==", ["get", "role"], "via"],
      layout: {
        "icon-image": WAYPOINT_VIA_ICON_ID,
        "icon-allow-overlap": true,
      },
    });
  }

  if (!map.getLayer(WAYPOINT_END_LAYER)) {
    map.addLayer({
      id: WAYPOINT_END_LAYER,
      type: "symbol",
      source: sourceId,
      filter: ["==", ["get", "role"], "end"],
      layout: {
        "icon-image": WAYPOINT_END_ICON_ID,
        "icon-allow-overlap": true,
      },
    });
  }
}

/** GeoJSON for saved-route waypoints (`lat`/`lon`). Lone pin uses start styling. */
export function savedWaypointsGeoJSON(
  waypoints: Array<{ lat: number; lon: number }>,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: waypoints.map((w, index) => {
      const isStart = index === 0;
      const isEnd = index === waypoints.length - 1;
      const role = isStart ? "start" : isEnd ? "end" : "via";
      return {
        type: "Feature",
        properties: { role },
        geometry: { type: "Point", coordinates: [w.lon, w.lat] },
      };
    }),
  };
}
