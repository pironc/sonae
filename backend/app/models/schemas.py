from enum import Enum
from typing import Literal

from pydantic import BaseModel, Field


class RouteMetadata(BaseModel):
    total_distance_km: float
    elevation_gain_m: float


class Metrics(BaseModel):
    temperature_c: float
    wind_speed_kmh: float
    low_cloud_fraction_pct: float


class Checkpoint(BaseModel):
    elapsed_hours: float
    coordinate: tuple[float, float]
    elevation_m: float
    metrics: Metrics


class RouteContext(BaseModel):
    route_metadata: RouteMetadata
    timeline_checkpoints: list[Checkpoint]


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


class RouteAnalyzeRequest(BaseModel):
    path: list[tuple[float, float]] = Field(
        ..., min_length=2, description="User-drawn or uploaded route as [lat, lon] pairs."
    )


class SportType(str, Enum):
    hiking = "hiking"
    trail_running = "trail_running"
    cycling_road = "cycling_road"
    cycling_mountain = "cycling_mountain"


class TerrainPreference(str, Enum):
    easy = "easy"
    moderate = "moderate"
    challenging = "challenging"


class Waypoint(BaseModel):
    lat: float
    lon: float


class RoutePlanRequest(BaseModel):
    waypoints: list[Waypoint] = Field(..., min_length=2)
    sport: SportType
    terrain: TerrainPreference


class RoutePlanResponse(BaseModel):
    geometry: dict = Field(..., description="GeoJSON Feature<LineString>, ready to render as-is.")
    path: list[tuple[float, float]] = Field(
        ..., description="Same route as [lat, lon] pairs, ready for /route/analyze as-is."
    )
    distance_km: float
    duration_hours: float
