export interface HazardZone {
  checkpoint_index: number;
  risk_factor: string;
  description: string;
}

export interface ThermalAssessment {
  peak_chill_c: number;
  exposure_risk: string;
}

export interface SafetyAssessment {
  safety_status: "CLEAR" | "WARNING" | "CRITICAL";
  hazard_zones: HazardZone[];
  thermal_assessment: ThermalAssessment;
}

export type SportType = "hiking" | "trail_running" | "cycling_road" | "cycling_mountain";
export type TerrainPreference = "easy" | "moderate" | "challenging";

export interface Waypoint {
  lat: number;
  lon: number;
}

export interface RoutePlanResponse {
  geometry: GeoJSON.Feature<GeoJSON.LineString>;
  path: [number, number][];
  distance_km: number;
  duration_hours: number;
}
