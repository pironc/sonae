/** MapTiler Cloud — Outdoor v2 basemap. Native MapLibre GL style.json. */
export function maptilerApiKey(): string {
  return import.meta.env.VITE_MAPTILER_API_KEY ?? "";
}

export function mapStyleUrl(): string {
  const key = maptilerApiKey();
  if (!key) {
    console.warn("VITE_MAPTILER_API_KEY is not set — map tiles will not load.");
  }
  return `https://api.maptiler.com/maps/outdoor-v2/style.json?key=${key}`;
}
