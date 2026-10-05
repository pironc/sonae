import type { Map as MaplibreMap } from "maplibre-gl";

/** Minimal in-memory stand-in for the slice of the MapLibre API the overlay
 *  helpers touch (sources, layers, images). */
export function createFakeMap() {
  const sources = new Map<string, { spec: unknown; setData: jest.Mock }>();
  const layers: Array<{ id: string; [k: string]: unknown }> = [];
  const images = new Set<string>();

  const api = {
    getSource: jest.fn((id: string) => sources.get(id)),
    addSource: jest.fn((id: string, spec: unknown) => {
      if (sources.has(id)) throw new Error(`Source "${id}" already exists`);
      sources.set(id, { spec, setData: jest.fn() });
    }),
    getLayer: jest.fn((id: string) => layers.find((l) => l.id === id)),
    addLayer: jest.fn((layer: { id: string }) => {
      if (layers.some((l) => l.id === layer.id)) throw new Error(`Layer "${layer.id}" exists`);
      layers.push(layer);
    }),
    hasImage: jest.fn((id: string) => images.has(id)),
    addImage: jest.fn((id: string) => {
      images.add(id);
    }),
  };

  return {
    map: api as unknown as MaplibreMap,
    api,
    sources,
    layers,
    images,
    /** Last payload passed to `setData` on a source. */
    lastData(id: string): unknown {
      const calls = sources.get(id)?.setData.mock.calls ?? [];
      return calls.length ? calls[calls.length - 1][0] : undefined;
    },
  };
}
