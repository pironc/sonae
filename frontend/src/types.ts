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

// --- Route insights (saved-route widgets) + gear ---

export interface WalkingConditions {
  temp_min_c: number;
  temp_max_c: number;
  feels_min_c: number;
  wind_max_kmh: number;
  rain_max_pct: number;
}

/** Overnight conditions (sunset to sunrise) at one place on the route. */
export interface NightPlace {
  /** A mapped hut / roofed shelter, or the route's high / low point. */
  kind: "hut" | "shelter" | "high" | "low";
  name: string | null;
  lat: number;
  lon: number;
  elevation_m: number;
  low_c: number;
  feels_low_c: number;
  wind_max_kmh: number;
}

/** One night of the trip at each place a hiker might sleep (highest first).
 *  Where to stop is the hiker's call; the high and low points bracket the rest. */
export interface NightConditions {
  date: string;
  rain_max_pct: number;
  wind_max_kmh: number;
  /** Mean total cloud cover, sunset to sunrise. */
  cloud_pct: number;
  places: NightPlace[];
}

export interface RouteInsights {
  status: "ok" | "no_dates" | "past" | "too_far" | "unavailable";
  walking: WalkingConditions | null;
  nights: NightConditions[];
  sunrise: string | null;
  sunset: string | null;
  /** Night places include the route's mapped huts. */
  with_places?: boolean;
  /** When the stored forecast was taken. */
  fetched_at?: string | null;
}

export const GEAR_CATEGORIES = [
  "shelter",
  "sleeping_bag",
  "sleeping_pad",
  "insulation",
  "shell",
  "base_layer",
  "legwear",
  "footwear",
  "other",
] as const;
export type GearCategory = (typeof GEAR_CATEGORIES)[number];
export type WeatherProtection = "none" | "resistant" | "waterproof";

/** Only `name` is required — "some jacket" is a valid item. */
export interface GearItemInput {
  name: string;
  category: GearCategory;
  brand: string | null;
  weight_g: number | null;
  /** 1 light … 5 expedition. */
  warmth: number | null;
  /** Sleeping bag comfort rating. */
  comfort_temp_c: number | null;
  weather_protection: WeatherProtection | null;
  notes: string | null;
}

export interface GearItem extends GearItemInput {
  id: string;
}

export interface GearCheck {
  status: "suitable" | "limited" | "not_suitable" | "incomplete";
  /** Why there is no verdict (status = incomplete). */
  reason: "no_gear" | "no_forecast" | "error" | null;
  headline: string | null;
  advice: string[];
}

/** A hut, shelter or water source close to the route line (from OSM). */
export interface RoutePoi {
  kind: "hut" | "shelter" | "water";
  name: string | null;
  lat: number;
  lon: number;
  off_route_m: number;
  /** A hut, or a shelter with a roof to sleep under (not a wind wall). */
  roofed: boolean;
}

export interface RoutePois {
  status: "ok" | "unavailable";
  pois: RoutePoi[];
}
