/// <reference types="vite/client" />

declare module "maplibre-contour" {
  import type maplibregl from "maplibre-gl";

  export class DemSource {
    constructor(options: {
      url: string;
      encoding?: "terrarium" | "mapbox";
      maxzoom?: number;
      worker?: boolean;
      cacheSize?: number;
      timeoutMs?: number;
    });
    setupMaplibre(maplibregl: typeof maplibregl): void;
    contourProtocolUrl(options: Record<string, unknown>): string;
    sharedDemProtocolUrl: string;
  }

  const mlcontour: { DemSource: typeof DemSource };
  export default mlcontour;
}
