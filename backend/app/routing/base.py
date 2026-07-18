from abc import ABC, abstractmethod

from app.models.schemas import (
    ElevationPreference,
    PathPreference,
    RoutePlanResponse,
    SportType,
    SurfacePreference,
    Waypoint,
)


class RoutingProvider(ABC):
    @abstractmethod
    async def plan(
        self,
        waypoints: list[Waypoint],
        sport: SportType,
        path_preference: PathPreference,
        surface_preference: SurfacePreference,
        elevation_preference: ElevationPreference,
    ) -> RoutePlanResponse:
        """Snap waypoints into a route matching the given preferences and return it."""
