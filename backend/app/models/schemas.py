from __future__ import annotations

from datetime import datetime
from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class SportType(str, Enum):
    hiking = "hiking"
    trail_running = "trail_running"


class PathPreference(str, Enum):
    most_direct = "most_direct"
    most_popular = "most_popular"


class SurfacePreference(str, Enum):
    any = "any"
    dirt = "dirt"
    paved = "paved"


class ElevationPreference(str, Enum):
    any = "any"
    maximize = "maximize"
    minimize = "minimize"


class ChatRole(str, Enum):
    user = "user"
    assistant = "assistant"


class Waypoint(BaseModel):
    lat: float
    lon: float


class RouteMetadata(BaseModel):
    total_distance_km: float
    elevation_gain_m: float
    elevation_loss_m: float = Field(
        ...,
        description="Total descent along the downsampled path (metres).",
    )


class Metrics(BaseModel):
    temperature_c: float
    feels_like_c: float = Field(
        ...,
        description="Wind-chill-adjusted apparent temperature (NWS formula when it "
        "applies, otherwise equal to temperature_c) -- what the hiker actually feels, "
        "so the assistant cites a consistent 'feels like' number rather than inventing "
        "one.",
    )
    wind_speed_kmh: float
    low_cloud_fraction_pct: float
    precipitation_probability_pct: float = Field(
        ...,
        description="Hourly probability of precipitation (0-100) at this checkpoint's "
        "anchored forecast hour -- use for rain/snow risk, not inventing amounts.",
    )


class Checkpoint(BaseModel):
    elapsed_hours: float
    coordinate: tuple[float, float]
    elevation_m: float
    metrics: Metrics | None = Field(
        default=None,
        description="Altitude-adjusted weather at this checkpoint when the forecast "
        "lookup succeeded (or was served from cache); null when weather is "
        "temporarily unavailable — terrain/timeline still present.",
    )


class RouteContext(BaseModel):
    route_metadata: RouteMetadata
    timeline_checkpoints: list[Checkpoint]
    planned_start: datetime | None = Field(
        default=None,
        description="Wall-clock time the hiker actually plans to leave, if given -- "
        "anchors the weather in timeline_checkpoints to real calendar hours (see "
        "meteorology.fetch_checkpoint_metrics) instead of assuming the hike starts "
        "the moment this request was made.",
    )
    planned_end: datetime | None = Field(
        default=None,
        description="Last day of the trip, if the hiker picked a multi-day range -- "
        "tells the assistant the trip spans planned_start..planned_end (e.g. one "
        "night) so it can reason about overnight stops. Note: the timeline still "
        "assumes continuous hiking, so per-checkpoint weather is not re-anchored "
        "across the overnight stop.",
    )


class HazardZone(BaseModel):
    checkpoint_index: int
    risk_factor: str
    description: str


class ThermalAssessment(BaseModel):
    peak_chill_c: float
    exposure_risk: str


class SafetyAssessment(BaseModel):
    safety_status: Literal["CLEAR", "WARNING", "CRITICAL"]
    hazard_zones: list[HazardZone]
    thermal_assessment: ThermalAssessment


class CampsiteSuggestion(BaseModel):
    """Overnight camp pick. checkpoint_index only -- never lat/lon (backend resolves)."""

    checkpoint_index: int = Field(..., description="Index into ctx checkpoint rows.")
    label: str = Field(..., description="Short place name.")
    reason: str = Field(..., description="One-sentence rationale.")


class ProposedWaypoint(BaseModel):
    """A place the model wants on a new route. Place names only — never lat/lon."""

    place_name: str = Field(
        ...,
        description="Geocodable place name from map/OSM context — never lat/lon.",
    )


class ChatTurn(BaseModel):
    """Structured model output for every chat turn. Keep Field descriptions short:
    they are embedded in the JSON schema sent with every inference call."""

    narrative: str = Field(..., description="Concise reply; no greeting; no restating user.")
    route_title: str | None = Field(
        default=None,
        description="Arrow-joined places when proposing/analysing a route; null during intake.",
    )
    campsites: list[CampsiteSuggestion] = Field(
        default_factory=list,
        description="Overnight picks below cols/peaks (not on the saddle); "
        "empty if day-trip / irrelevant.",
    )
    assessment: SafetyAssessment | None = Field(
        default=None,
        description="Hazard breakdown; first turn (or fresh assessment); else null.",
    )
    proposed_waypoints: list[ProposedWaypoint] = Field(
        default_factory=list,
        description="Ordered place names for a NEW map route. REQUIRED whenever "
        "narrative proposes a concrete itinerary. True loop: "
        "parking→out→different return via→SAME parking (min 4). "
        "Empty ONLY while asking intake questions, or when picking a "
        "candidates= route (use chosen_route_id instead). Never lat/lon.",
    )
    chosen_route_id: str | None = Field(
        default=None,
        description="When ctx has candidates=, the id (e.g. 'cand-2') of the "
        "pre-measured route you are proposing. Set this INSTEAD of "
        "proposed_waypoints; null while asking a question or if none fit.",
    )


class ChatMessage(BaseModel):
    role: ChatRole
    content: str


class RouteChatRequest(BaseModel):
    path: list[tuple[float, float]] = Field(
        default_factory=list,
        description="Route as [lat, lon] pairs. Empty when chatting before a route "
        "exists (trip planning from place names).",
    )
    sport: SportType
    planned_start: datetime | None = Field(
        default=None,
        description="When the hiker actually plans to start -- if omitted, weather "
        "is fetched as if the hike starts right now (only when a path is present).",
    )
    planned_end: datetime | None = Field(
        default=None,
        description="Last day of a multi-day trip, if the hiker picked a range.",
    )
    messages: list[ChatMessage] = Field(
        ...,
        min_length=1,
        description="Full conversation so far, including the assistant's own prior "
        "replies. The first turn (a single user message) opens the analysis; every "
        "message is answered with the same structured shape.",
    )
    selected_approach_id: str | None = Field(
        default=None,
        description="Id of a previously offered ApproachOption the hiker picked. "
        "When set, the backend plans the hike from that parking instead of "
        "re-offering entry-point choices.",
    )


class ResolvedCampsite(BaseModel):
    """A CampsiteSuggestion after the backend has resolved its checkpoint index to
    a real on-route coordinate and arrival time -- ready for the map to render."""

    lat: float
    lon: float
    label: str
    reason: str
    arrival_hours: float = Field(
        ..., description="Elapsed hiking hours from the start to this camp (continuous-pace estimate)."
    )
    arrival_iso: str | None = Field(
        default=None,
        description="Wall-clock arrival (planned_start + arrival_hours) as ISO 8601, "
        "when planned_start was given; else null.",
    )


class SuggestedWaypoint(BaseModel):
    """A chat-proposed place after geocoding — ready for the map to place markers."""

    lat: float
    lon: float
    label: str


class ApproachOption(BaseModel):
    """Car approach from the named place (town centre) to a trailhead parking."""

    id: str = Field(..., description="Stable id, e.g. approach-1.")
    label: str = Field(..., description="Parking / trailhead name.")
    elevation_m: float
    drive_min: float | None = Field(
        default=None, description="Drive time from town centre in minutes."
    )
    color_key: str = Field(..., description="Token key matching the map line colour.")
    color_hex: str = Field(..., description="Hex for MapLibre paint (mirrors CSS token).")
    color_label: str = Field(
        ..., description="Human colour name for chat (e.g. Terracotta)."
    )
    lat: float
    lon: float
    geometry: dict = Field(
        ...,
        description="GeoJSON Feature<LineString> town→parking, coordinates [lon, lat].",
    )


class RouteChatResponse(BaseModel):
    message: ChatMessage
    route_title: str | None = Field(
        default=None,
        description="Arrow-joined route summary for the 'title' bubble, when the model "
        "set one this turn (typically the first turn).",
    )
    assessment: SafetyAssessment | None = Field(
        default=None,
        description="Structured hazard breakdown, when the model produced one this turn.",
    )
    campsites: list[ResolvedCampsite] = Field(
        default_factory=list,
        description="Resolved campsite markers (real coordinates + ETA) for the map, "
        "when the model suggested any this turn.",
    )
    suggested_waypoints: list[SuggestedWaypoint] = Field(
        default_factory=list,
        description="Geocoded waypoints from a chat-proposed route. When non-empty, "
        "the client should replace the map waypoints with these (order preserved).",
    )
    approach_options: list[ApproachOption] = Field(
        default_factory=list,
        description="Coloured drive lines from the named place to candidate parkings. "
        "When non-empty, preview them and wait for a pick before applying a hike.",
    )


class RoutePlanRequest(BaseModel):
    waypoints: list[Waypoint] = Field(..., min_length=2)
    sport: SportType
    path_preference: PathPreference = PathPreference.most_popular
    surface_preference: SurfacePreference = SurfacePreference.any
    elevation_preference: ElevationPreference = ElevationPreference.any


class ElevationSample(BaseModel):
    distance_km: float
    elevation_m: float
    surface: Literal["trail", "road"] | None = Field(
        default=None,
        description="Best-effort Valhalla edge kind at this sample: trail (path/track) "
        "or road (street). Null when attribution is unavailable.",
    )


class RoutePlanResponse(BaseModel):
    geometry: dict = Field(..., description="GeoJSON Feature<LineString>, ready to render as-is.")
    path: list[tuple[float, float]] = Field(
        ..., description="Same route as [lat, lon] pairs, ready for /route/chat as-is."
    )
    distance_km: float
    duration_hours: float
    elevation_gain_m: float | None = Field(
        default=None,
        description="Total ascent over the route in metres, from a best-effort "
        "Open-Meteo elevation sampling. Null if the elevation lookup failed (routing "
        "still succeeds without it).",
    )
    elevation_loss_m: float | None = Field(
        default=None,
        description="Total descent over the route in metres (best-effort; null if the "
        "elevation lookup failed).",
    )
    elevation_profile: list[ElevationSample] = Field(
        default_factory=list,
        description="Evenly sampled distance/elevation pairs along the route for the "
        "terrain graph. Empty if the elevation lookup failed.",
    )
    waypoints: list[tuple[float, float]] = Field(
        default_factory=list,
        description="Each input waypoint snapped onto the returned path, in the "
        "same order as the request -- for marker placement that matches the "
        "trail the route line actually follows, not the raw click location.",
    )
    waypoint_path_indices: list[int] = Field(
        default_factory=list,
        description="For each snapped waypoint (same order as `waypoints`), the "
        "index into `path`/`geometry.coordinates` marking the start of the "
        "segment it falls on. Lets a client truncate the path/geometry exactly "
        "at a given waypoint without a fresh route computation -- e.g. when "
        "trailing waypoints are removed, the remaining prefix's route is "
        "unchanged.",
    )
