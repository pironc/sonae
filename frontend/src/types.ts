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

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface ResolvedCampsite {
  lat: number;
  lon: number;
  label: string;
  reason: string;
  arrival_hours: number;
  arrival_iso: string | null;
}

export interface SuggestedWaypoint {
  lat: number;
  lon: number;
  label: string;
}

export interface ApproachOption {
  id: string;
  label: string;
  elevation_m: number;
  drive_min: number | null;
  color_key: string;
  color_hex: string;
  color_label: string;
  lat: number;
  lon: number;
  geometry: GeoJSON.Feature<GeoJSON.LineString>;
}

export interface RouteChatResponse {
  message: ChatMessage;
  route_title: string | null;
  assessment: SafetyAssessment | null;
  campsites: ResolvedCampsite[];
  suggested_waypoints: SuggestedWaypoint[];
  approach_options: ApproachOption[];
}

export type SurfacePreference = "any" | "dirt" | "paved";
export type ElevationPreference = "any" | "maximize" | "minimize";
export type DistanceUnit = "metric" | "imperial";

export interface Waypoint {
  lat: number;
  lon: number;
}

export interface ElevationSample {
  distance_km: number;
  elevation_m: number;
  /** Valhalla edge kind when available — trail (path/track) vs road (street). */
  surface?: "trail" | "road" | null;
}

export interface RoutePlanResponse {
  geometry: GeoJSON.Feature<GeoJSON.LineString>;
  path: [number, number][];
  distance_km: number;
  duration_hours: number;
  elevation_gain_m: number | null;
  elevation_loss_m: number | null;
  elevation_profile: ElevationSample[];
  waypoints: [number, number][];
  waypoint_path_indices: number[];
}

export type RouteVisibility = "private" | "public" | "shared";

export interface SavedRouteWaypoint {
  lat: number;
  lon: number;
  label: string;
}

export interface SaveRouteRequest {
  title: string | null;
  description?: string | null;
  visibility?: RouteVisibility;
  is_favourite?: boolean;
  path: [number, number][];
  geometry: GeoJSON.Feature<GeoJSON.LineString>;
  distance_km: number;
  duration_hours: number | null;
  elevation_gain_m: number | null;
  elevation_loss_m: number | null;
  elevation_profile: ElevationSample[];
  waypoints: SavedRouteWaypoint[];
  planned_start: string | null;
  planned_end: string | null;
}

export interface SavedRouteSummary {
  hash: string;
  title: string | null;
  description: string | null;
  visibility: RouteVisibility;
  is_favourite: boolean;
  distance_km: number | null;
  elevation_gain_m: number | null;
  duration_hours: number | null;
  /** Downsampled [lat, lon] path for SVG fallback when no baked thumbnail. */
  path: [number, number][];
  /** True when GET /api/routes/{hash}/thumbnail has a baked MapTiler preview. */
  has_thumbnail: boolean;
  created_at: string;
  /** Last mutation — appended as `?v=` on the thumbnail URL so rebakes show up. */
  updated_at: string;
}

export interface RouteMember {
  email: string;
  display_name: string | null;
}

export interface SavedRouteDetail extends SavedRouteSummary {
  is_owner: boolean;
  owner_display_name: string | null;
  /** Creator has a profile picture at GET /api/routes/{hash}/owner-avatar. */
  owner_has_avatar: boolean;
  /** Creator's letter-avatar colour (fallback when there's no picture). */
  owner_avatar_color: string | null;
  members: RouteMember[];
  path: [number, number][];
  geometry: GeoJSON.Feature<GeoJSON.LineString> | null;
  duration_hours: number | null;
  elevation_loss_m: number | null;
  elevation_profile: ElevationSample[];
  waypoints: SavedRouteWaypoint[];
  planned_start: string | null;
  planned_end: string | null;
}
