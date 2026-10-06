import maplibregl from "maplibre-gl";
import type { DistanceUnit } from "./types";

/** Distance scale bar (100 m, 200 m, 1 km… / ft, mi) that updates with zoom.
 *  Bottom-left, stacked with the attribution button on the editor map.
 *  Call `.setUnit()` on the returned control when the units preference changes. */
export function addScaleControl(map: maplibregl.Map, unit: DistanceUnit): maplibregl.ScaleControl {
  const control = new maplibregl.ScaleControl({ maxWidth: 110, unit });
  map.addControl(control, "bottom-left");
  return control;
}
