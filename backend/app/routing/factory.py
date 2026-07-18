from app.config import Settings
from app.routing.base import RoutingProvider


def get_routing_provider(settings: Settings) -> RoutingProvider:
    if settings.routing_provider == "valhalla":
        from app.routing.valhalla_provider import ValhallaRoutingProvider

        return ValhallaRoutingProvider(settings.valhalla_base_url, settings.valhalla_client_id)

    if settings.routing_provider == "ors":
        from app.routing.ors_provider import OrsRoutingProvider

        return OrsRoutingProvider(settings.ors_base_url, settings.ors_api_key)

    raise ValueError(f"Unknown ROUTING_PROVIDER: {settings.routing_provider!r}")
