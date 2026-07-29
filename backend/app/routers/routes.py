import asyncio
import logging
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone
from typing import TypeVar

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger("uvicorn.error")

from app.config import get_settings
from app.db.session import get_db
from app.inference.factory import get_inference_provider
from app.inference.base import LANDING_CHAT_SYSTEM_PROMPT
from app.models.schemas import (
    ApproachOption,
    CampsiteSuggestion,
    ChatMessage,
    ChatRole,
    Checkpoint,
    ElevationPreference,
    ElevationSample,
    LandingChatRequest,
    LandingChatResponse,
    Metrics,
    ProposedWaypoint,
    ResolvedCampsite,
    RouteChatRequest,
    RouteChatResponse,
    RouteContext,
    RouteMetadata,
    RoutePlanRequest,
    RoutePlanResponse,
    SuggestedWaypoint,
    SurfacePreference,
    Waypoint,
)
from app.routing.factory import get_routing_provider
from app.services.access import (
    ACCESS_TWEAK_HINT,
    AccessLookup,
    AccessPoint,
    ApproachPreview,
    PREFER_HIGHER_HINT,
    build_approach_options,
    find_access_points,
    find_trail_dropoffs,
    format_access_points,
    format_approach_choices,
    format_dropoffs,
    match_access_point,
)
from app.services.camping import find_camp_spot_near
from app.services.candidates import (
    RouteCandidate,
    build_candidates,
    format_candidates,
)
from app.services.geocoding import geocode_places, haversine_km, resolve_trip_anchor
from app.services.meteorology import MAX_FORECAST_DAYS, fetch_checkpoint_metrics, fetch_elevations
from app.services.vectorization import (
    PathCheckpoint,
    build_elevation_profile,
    build_path_checkpoints,
    downsample_to_checkpoints,
    elevation_gain_loss,
    hiking_duration_hours,
    packed_routing_duration_hours,
    sample_evenly_with_distances,
    smooth_elevations,
    snap_to_path,
)

router = APIRouter()

INFERENCE_RETRY_ATTEMPTS = 3
INFERENCE_RETRY_BACKOFF_SECONDS = 1.5
# Propose → measure → revise. Keep small: each attempt is Gemini + Nominatim
# (≈1 req/s) + Valhalla preview (+ optional road attribution).
PLAN_REFINEMENT_ATTEMPTS = 3

T = TypeVar("T")


@router.get("/health", response_model=None)
async def health(db: AsyncSession = Depends(get_db)) -> dict[str, str] | JSONResponse:
    try:
        await db.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001 -- readiness probe: any DB error => not ready
        return JSONResponse(status_code=503, content={"status": "degraded", "db": "down"})
    return {"status": "ok", "db": "up"}


@router.post("/route/plan", response_model=RoutePlanResponse)
async def plan_route(payload: RoutePlanRequest) -> RoutePlanResponse:
    try:
        settings = get_settings()
        provider = get_routing_provider(settings)
        result = await provider.plan(
            payload.waypoints,
            payload.surface_preference,
            payload.elevation_preference,
        )
        snapped_with_index = [
            snap_to_path((wp.lat, wp.lon), result.path) for wp in payload.waypoints
        ]
        snapped = [point for point, _ in snapped_with_index]
        indices = [index for _, index in snapped_with_index]
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"routing failed: {exc}") from exc

    # Elevation is best-effort and independent of routing: a failed/rate-limited
    # elevation lookup must NOT fail the route (which already succeeded above), so
    # it's fetched separately and swallows its own errors, leaving the stats null.
    # Dense path-distance samples (~100–120 m on a 30 km route with 100
    # points) keep the terrain graph sharp. Profile uses raw DEM heights;
    # gain/loss uses a light smooth so DEM jitter doesn't inflate the totals.
    # Cap at ELEVATION_BATCH_SIZE (100) so one plan is one elevation request.
    elevation_gain_m: float | None = None
    elevation_loss_m: float | None = None
    elevation_profile: list[ElevationSample] = []
    # Prefer pack-adjusted Tobler over Valhalla's unloaded pedestrian time.
    duration_hours = packed_routing_duration_hours(result.duration_hours)
    try:
        sampled, distances_km = sample_evenly_with_distances(result.path, 100)
        elevations = await fetch_elevations(sampled)
        smoothed = smooth_elevations(elevations, window=3)
        elevation_gain_m, elevation_loss_m = elevation_gain_loss(smoothed)
        elevation_profile = [
            ElevationSample.model_validate(sample)
            for sample in build_elevation_profile(sampled, elevations, distances_km)
        ]
        # Moving time from the DEM profile (overnight-pack Tobler) — same model
        # as chat checkpoint ETAs, so map stats and the assistant agree.
        profile_hours = hiking_duration_hours(distances_km, smoothed)
        if profile_hours > 0:
            duration_hours = profile_hours
        # Best-effort trail vs street along the profile (terrain graph styling).
        surfaces_fn = getattr(provider, "surfaces_at_distances", None)
        if callable(surfaces_fn) and elevation_profile:
            try:
                kinds = await surfaces_fn(
                    result.path, [s.distance_km for s in elevation_profile]
                )
            except Exception:
                kinds = None
            if kinds is not None and len(kinds) == len(elevation_profile):
                elevation_profile = [
                    sample.model_copy(update={"surface": kind})
                    for sample, kind in zip(elevation_profile, kinds)
                ]
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        pass

    return result.model_copy(
        update={
            "waypoints": snapped,
            "waypoint_path_indices": indices,
            "elevation_gain_m": elevation_gain_m,
            "elevation_loss_m": elevation_loss_m,
            "elevation_profile": elevation_profile,
            "duration_hours": duration_hours,
        }
    )


async def _with_retries(call: Callable[[], Awaitable[T]]) -> T:
    last_error: Exception | None = None
    for attempt in range(INFERENCE_RETRY_ATTEMPTS):
        try:
            return await call()
        except Exception as exc:  # noqa: BLE001 - broad by design, retried below
            last_error = exc
            if attempt < INFERENCE_RETRY_ATTEMPTS - 1:
                await asyncio.sleep(INFERENCE_RETRY_BACKOFF_SECONDS * (attempt + 1))
    raise HTTPException(status_code=502, detail=f"inference failed: {last_error}")


def _resolve_start_offset_hours(planned_start: datetime | None) -> float:
    """Hours between now and `planned_start`, or 0.0 (today's implicit "starts
    right now" behavior) if the hiker didn't give a planned start time."""
    if planned_start is None:
        return 0.0
    if planned_start.tzinfo is None:
        planned_start = planned_start.replace(tzinfo=timezone.utc)
    offset_hours = (planned_start - datetime.now(timezone.utc)).total_seconds() / 3600
    if offset_hours < 0:
        raise HTTPException(status_code=400, detail="planned_start must be in the future")
    if offset_hours > MAX_FORECAST_DAYS * 24:
        raise HTTPException(
            status_code=400,
            detail=f"planned_start is too far out for weather forecasting "
            f"(max {MAX_FORECAST_DAYS} days)",
        )
    return offset_hours


async def _resolve_campsites(
    suggestions: list[CampsiteSuggestion],
    path_checkpoints: list[PathCheckpoint],
    planned_start: datetime | None,
) -> list[ResolvedCampsite]:
    """Turns the model's checkpoint-index campsite picks into real coordinates.

    The model never emits lat/lon (unreliable); it references a checkpoint.
    We then nudge off cols/crests onto the flattest nearby DEM/OSM pitch when
    possible — camping *on* a coll is rarely practical.
    """
    if not path_checkpoints:
        return []
    resolved: list[ResolvedCampsite] = []
    for suggestion in suggestions:
        index = max(0, min(suggestion.checkpoint_index, len(path_checkpoints) - 1))
        checkpoint = path_checkpoints[index]
        lat, lon = checkpoint.coordinate
        label = suggestion.label
        reason = suggestion.reason

        spot = await find_camp_spot_near(
            lat,
            lon,
            reference_elevation_m=checkpoint.elevation_m,
        )
        if spot is not None:
            lat, lon = spot.lat, spot.lon
            reason = (
                f"{reason.rstrip()} "
                f"(wild pitch on ~{spot.slope_deg:.0f}° ground near the route, "
                f"off the crest)"
            )

        arrival_iso = (
            (planned_start + timedelta(hours=checkpoint.elapsed_hours)).isoformat()
            if planned_start is not None
            else None
        )
        resolved.append(
            ResolvedCampsite(
                lat=lat,
                lon=lon,
                label=label,
                reason=reason,
                arrival_hours=checkpoint.elapsed_hours,
                arrival_iso=arrival_iso,
            )
        )
    return resolved


# Cues in the user's words for planning intake. Status is advisory only
# (passed to the model as intake=…); we never strip emitted waypoints.
_DURATION_HINT = re.compile(
    r"\b("
    r"\d+\s*-?\s*days?|"
    r"day\s*-?\s*hike|overnight|week\s*-?\s*end|weekend|"
    r"tonight|tomorrow|this\s+weekend|"
    r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
    r"january|february|march|april|june|july|august|september|"
    r"october|november|december|"
    r"jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec"
    r")\b"
    r"|(\d{4}-\d{2}-\d{2})",
    re.IGNORECASE,
)
# Split start vs return so "around 12am" alone does not clear the clock topic.
_START_TIME_HINT = re.compile(
    r"\b("
    r"start\s+at|leave\s+at|depart|"
    r"morning|noon|midnight|"
    r"around\s+\d{1,2}\s*(am|pm|:)?|"
    r"at\s+\d{1,2}\s*(am|pm|:)|"
    r"\d{1,2}\s*(am|pm|:00)"
    r")\b",
    re.IGNORECASE,
)
_RETURN_TIME_HINT = re.compile(
    r"\b("
    r"back\s+by|return\s+by|finish\s+by|be\s+back|"
    r"come\s+back|back\s+before|return\s+before|finish\s+before|"
    r"before\s+\d{1,2}\s*(am|pm|:)|"
    r"back\s+(on\s+)?(sunday|monday|evening|afternoon|night)|"
    r"sunday\s+(evening|afternoon|night|morning)|"
    r"need\s+to\s+be\s+back|"
    r"next\s+day.{0,40}\d{1,2}\s*(am|pm)"
    r")\b",
    re.IGNORECASE,
)
_ACCESS_HINT = re.compile(
    r"\b("
    r"car|cars|driving|drive|parking|park\b|trailhead|"
    r"taxi|uber|yandex|ride[\s-]?hail|dropped?\s+off|drop[\s-]?off|"
    r"train|bus|renfe|rodalies|public\s+transport|transit|"
    r"no\s+car|without\s+a?\s*car|walk\s+from\s+(the\s+)?(town|village|station)"
    r")\b",
    re.IGNORECASE,
)
_CAR_ACCESS_HINT = re.compile(
    r"\b(car|cars|driving|drive|parking|park\b|trailhead)\b",
    re.IGNORECASE,
)
_NO_CAR_HINT = re.compile(
    r"\b(train|bus|renfe|rodalies|public\s+transport|transit|taxi|uber|"
    r"no\s+car|without\s+a?\s*car|walk\s+from\s+(the\s+)?(town|village|station))\b",
    re.IGNORECASE,
)
_SLEEP_HINT = re.compile(
    r"\b("
    r"tent|tents|bivouac|bivy|bivvy|wild\s*camp|camping|"
    r"under\s+the\s+stars|open\s+sky|"
    r"refuge|refugi|refugio|hut|cabin|both[y]|"
    r"windproof|shelter|staffed\s+hut"
    r")\b",
    re.IGNORECASE,
)
_SHAPE_HINT = re.compile(
    r"\b("
    r"loop|circuit|round\s*-?\s*trip|out\s+and\s+back|"
    r"same\s+(parking|place|spot|town|start|trailhead|car)|"
    r"back\s+to\s+(the\s+)?(same\s+)?(parking|start|car|trailhead)|"
    r"pickup\s+the\s+car|"
    r"one[\s-]?way|point[\s-]?to[\s-]?point|traverse|"
    r"another\s+(town|village|station)|different\s+(town|village|station)|"
    r"end\s+(elsewhere|somewhere\s+else)|finish\s+elsewhere"
    r")\b",
    re.IGNORECASE,
)
# Flexible end = one-way OK; do not keep asking about a true loop.
_FLEXIBLE_END_HINT = re.compile(
    r"\b("
    r"taxi|uber|yandex|ride[\s-]?hail|"
    r"dropped?\s+off|drop[\s-]?off|"
    r"pick\s*(me\s+)?up|catch\s+a\s+(taxi|bus|ride|cab)|"
    r"anywhere|"
    r"any\s+(road|trailhead|valley|place|spot)|"
    r"don'?t\s+care|"
    r"doesn'?t\s+matter|"
    r"no\s+(need\s+for\s+)?(a\s+)?(true\s+)?loop|"
    r"not\s+(a\s+)?(true\s+)?loop|"
    r"one[\s-]?way|point[\s-]?to[\s-]?point|"
    r"finish\s+(wherever|anywhere)|end\s+wherever|"
    r"different\s+(valley|trailhead|end)"
    r")\b",
    re.IGNORECASE,
)
# Stricter than _SHAPE_HINT: user wants start==end (same parking / true circuit).
_CLOSED_LOOP_HINT = re.compile(
    r"\b("
    r"loop|circuit|round\s*-?\s*trip|"
    r"same\s+(parking|place|spot|trailhead|car|start)|"
    r"back\s+to\s+(the\s+)?(same\s+)?(parking|start|car|trailhead)|"
    r"return\s+to\s+(the\s+)?(same\s+)?(parking|start|car)|"
    r"to\s+(that\s+)?same\s+parking|"
    r"pickup\s+the\s+car|"
    r"hike\s+be\s+a\s+loop"
    r")\b",
    re.IGNORECASE,
)
_SKIP_INTAKE_HINT = re.compile(
    r"\b("
    r"surprise\s+me|you\s+choose|you\s+pick|"
    r"no\s+preference|whatever\s+works|just\s+plan|"
    r"don'?t\s+care\s+about\s+(the\s+)?(details|rest|anything)|"
    r"figure\s+it\s+out"
    r")\b",
    re.IGNORECASE,
)
_BASE_PLACE = re.compile(
    r"\b(?:round\s*trip|loop|circuit|hike|trek|trip|walk)\s+(?:from|near|around|in)\s+"
    r"([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-']*(?:\s+[A-Za-zÀ-ÿ\-']+){0,3})"
    r"|\b(?:near|around|outside)\s+"
    r"([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-']*(?:\s+[A-Za-zÀ-ÿ\-']+){0,3})"
    r"|\bfrom\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-']*(?:\s+[A-Za-zÀ-ÿ\-']+){0,3})"
    r"|\bstarting\s+(?:at|in|from)\s+"
    r"([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-']*(?:\s+[A-Za-zÀ-ÿ\-']+){0,3})"
    r"|\bin\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\-']*(?:\s+[A-Za-zÀ-ÿ\-']+){0,2})"
    r"(?=\s+(?:from|at|,|\.|$))",
    re.IGNORECASE,
)
_PLACE_STOP = frozenset(
    {
        "and",
        "to",
        "for",
        "this",
        "on",
        "with",
        "please",
        "a",
        "an",
        "the",
        "my",
        "our",
        "from",
        "at",
        "am",
        "pm",
        "about",
        "somewhere",
        "anywhere",
        "mountains",
        "mountain",
    }
)


def _user_text(messages: list[ChatMessage]) -> str:
    return " ".join(m.content for m in messages if m.role is ChatRole.user)


def _extract_base_place(messages: list[ChatMessage]) -> str | None:
    """Best-effort town/massif the hiker named as the trip base."""
    text = _user_text(messages)
    match = _BASE_PLACE.search(text)
    if not match:
        return None
    raw = next((g for g in match.groups() if g), None)
    if not raw:
        return None
    parts: list[str] = []
    for word in raw.split():
        cleaned = word.strip(".,!?;:")
        if cleaned.casefold() in _PLACE_STOP:
            break
        parts.append(cleaned)
    return " ".join(parts) if parts else None


def _waypoints_from_route_title(title: str | None) -> list[ProposedWaypoint]:
    """Parse 'A -> B -> C' titles when the model forgot proposed_waypoints."""
    if not title:
        return []
    normalized = title.replace("→", "->").replace("—", "->").replace("–", "->")
    if "->" not in normalized:
        return []
    parts = [part.strip() for part in normalized.split("->")]
    return [ProposedWaypoint(place_name=part) for part in parts if part]


def _wants_closed_loop(messages: list[ChatMessage]) -> bool:
    return bool(_CLOSED_LOOP_HINT.search(_user_text(messages)))


def _ensure_proposed_closes(
    proposed: list[ProposedWaypoint],
) -> list[ProposedWaypoint]:
    """Append the start place when the model omitted the circuit close."""
    if len(proposed) < 2:
        return proposed
    first = proposed[0].place_name.strip()
    last = proposed[-1].place_name.strip()
    if first.casefold() == last.casefold():
        return proposed
    return [*proposed, ProposedWaypoint(place_name=first)]


_LOOP_CLOSE_KM = 0.3  # ~300 m — same trailhead / parking pad


def _ensure_geocoded_closes(
    suggested: list[SuggestedWaypoint],
) -> list[SuggestedWaypoint]:
    """Force identical start/end coordinates so the router draws a closed circuit.

    Models often narrate a loop while emitting an open ridge traverse
    (A→B→C with C ≠ A). Closing onto the first pin is what the hiker asked for.
    """
    if len(suggested) < 2:
        return suggested
    first = suggested[0]
    last = suggested[-1]
    if haversine_km((first.lat, first.lon), (last.lat, last.lon)) <= _LOOP_CLOSE_KM:
        return [
            *suggested[:-1],
            SuggestedWaypoint(lat=first.lat, lon=first.lon, label=first.label),
        ]
    return [
        *suggested,
        SuggestedWaypoint(lat=first.lat, lon=first.lon, label=first.label),
    ]


def _trip_days(
    messages: list[ChatMessage],
    *,
    planned_start: datetime | None,
    planned_end: datetime | None,
) -> int:
    if planned_start is not None and planned_end is not None:
        return max(1, (planned_end.date() - planned_start.date()).days + 1)
    text = _user_text(messages)
    match = re.search(r"\b(\d+)\s*-?\s*days?\b", text, re.IGNORECASE)
    if match:
        return max(1, min(14, int(match.group(1))))
    if re.search(r"\b(overnight|week\s*-?\s*end|weekend)\b", text, re.IGNORECASE):
        return 2
    return 1


async def _preview_route_stats(
    suggested: list[SuggestedWaypoint],
    *,
    skip_road_check_over_km: float | None = None,
) -> tuple[float, float | None, float | None, float | None, dict[str, float] | None] | None:
    """Run the real router on proposed pins so feasibility uses measured km/gain.

    Also returns surface_stats (trail vs street) when attribution is available.
    Road attribution is skipped for obviously oversized drafts.
    """
    if len(suggested) < 2:
        return None
    settings = get_settings()
    try:
        provider = get_routing_provider(settings)
        result = await provider.plan(
            [Waypoint(lat=wp.lat, lon=wp.lon) for wp in suggested],
            SurfacePreference.dirt,  # bias chat plans toward tracks/paths
            ElevationPreference.any,
        )
    except Exception:
        return None

    major_road_km: float | None = None
    surface: dict[str, float] | None = None
    if skip_road_check_over_km is None or result.distance_km <= skip_road_check_over_km:
        analyze_surface = getattr(provider, "surface_stats", None)
        if callable(analyze_surface):
            try:
                surface = await analyze_surface(result.path)
            except Exception:
                surface = None
        if surface is not None:
            major_road_km = float(surface.get("road_km") or 0.0)
        else:
            analyze_major = getattr(provider, "major_road_km", None)
            if callable(analyze_major):
                try:
                    major_road_km = await analyze_major(result.path)
                except Exception:
                    major_road_km = None

    return (
        result.distance_km,
        result.elevation_gain_m,
        result.elevation_loss_m,
        major_road_km,
        surface,
    )


_TRAIL_NOT_ROAD_HINT = (
    "Pick vias on named footpaths, tracks, or cols — never chain villages along "
    "a main road corridor (N-/C- roads, highways). Start/end at the trail itself "
    "(taxi drop at the path), not hours of street walking. A true hike stays on trail."
)


def _road_hug_critique(
    distance_km: float,
    major_road_km: float | None,
    surface: dict[str, float] | None = None,
) -> str | None:
    """Reject street approaches / low trail share — not a true hike."""
    if distance_km <= 0:
        return None

    approach = float((surface or {}).get("approach_road_km") or 0.0)
    exit_road = float((surface or {}).get("exit_road_km") or 0.0)
    road_km = float((surface or {}).get("road_km") or (major_road_km or 0.0))
    trail_km = float((surface or {}).get("trail_km") or max(0.0, distance_km - road_km))
    share = road_km / distance_km if distance_km > 0 else 0.0
    trail_share = trail_km / distance_km if distance_km > 0 else 0.0

    problems: list[str] = []
    if approach >= 1.5:
        problems.append(f"~{approach:.1f} km of street before the trail starts")
    if exit_road >= 1.5:
        problems.append(f"~{exit_road:.1f} km of street after the trail ends")
    # True hike: majority on trail/path/track. Half-road drafts must die.
    if trail_share < 0.65 and road_km >= 1.0:
        problems.append(
            f"only {trail_share:.0%} trail (~{trail_km:.1f} km) vs "
            f"{share:.0%} road (~{road_km:.1f} km) — need an OSM "
            "hiking_routes= / route_pairs= corridor, not a road walk"
        )
    elif share >= 0.30 and road_km >= 0.8:
        problems.append(
            f"~{share:.0%} of the line is road (~{road_km:.1f} km)"
        )

    if not problems:
        if surface is not None:
            return None
        if major_road_km is None:
            return None
        share = major_road_km / distance_km
        if major_road_km < 1.2 and share < 0.10:
            return None
        if major_road_km < 1.8 and share < 0.15:
            return None
        problems.append(
            f"~{major_road_km:.1f} km of major road ({share:.0%} of the line)"
        )

    return (
        "revise=REQUIRED measured route is not a true hike — "
        + "; ".join(problems)
        + ". Refill proposed_waypoints along hiking_routes=/route_pairs= "
        "(start at a dropoff, mid via on the route name, end at another "
        f"dropoff). {_TRAIL_NOT_ROAD_HINT}"
    )


# Pack load depends on overnight style — tent is heavier than hut-to-hut.
_PACK_WILD = (12.0, 700.0, 700.0, "10–15 kg tent pack")
_PACK_REFUGE = (14.0, 900.0, 900.0, "8–10 kg refuge pack")
_PACK_DAY = (18.0, 1100.0, 1100.0, "daypack")


def _pack_budgets(messages: list[ChatMessage], *, trip_days: int) -> tuple[float, float, float, str]:
    """Return (km/day, gain/day, loss/day, label) from sleep style + trip length."""
    text = _user_text(messages)
    if trip_days <= 1 and not re.search(
        r"\b(tent|wild\s*camp|bivouac|overnight|refuge|hut)\b", text, re.I
    ):
        return _PACK_DAY
    if re.search(
        r"\b(refuge|refugi|refugio|hut|cabin|staffed\s+hut|gite)\b", text, re.I
    ) and not re.search(r"\b(tent|wild\s*camp|bivouac|bivy)\b", text, re.I):
        return _PACK_REFUGE
    # Default overnight / wild camping / mixed → loaded pack.
    return _PACK_WILD


def _feasibility_critique(
    distance_km: float,
    gain_m: float | None,
    loss_m: float | None,
    *,
    trip_days: int,
    wants_loop: bool,
    km_per_day: float,
    gain_per_day: float,
    loss_per_day: float,
    pack_label: str,
) -> str | None:
    """Overnight-backpack budgets; None means the measured route is acceptable."""
    max_km = trip_days * km_per_day
    # Multi-day: reject stubs that are only a morning walk (e.g. 3 km "overnight").
    min_km = max(10.0, trip_days * km_per_day * 0.45) if trip_days >= 2 else 0.0
    max_gain = trip_days * gain_per_day
    max_loss = trip_days * loss_per_day
    problems: list[str] = []
    if min_km > 0 and distance_km < min_km:
        problems.append(
            f"{distance_km:.0f}km is far too short for {trip_days}d "
            f"(need ~{min_km:.0f}–{max_km:.0f}km)"
        )
    if distance_km > max_km:
        problems.append(f"{distance_km:.0f}km > ~{max_km:.0f}km for {trip_days}d")
    if gain_m is not None and gain_m > max_gain:
        problems.append(f"gain {gain_m:.0f}m > ~{max_gain:.0f}m for {trip_days}d")
    if loss_m is not None and loss_m > max_loss:
        problems.append(f"loss {loss_m:.0f}m > ~{max_loss:.0f}m for {trip_days}d")
    if (
        gain_m is not None
        and loss_m is not None
        and (gain_m + loss_m) > trip_days * (gain_per_day + loss_per_day)
    ):
        problems.append(
            f"total vertical {gain_m + loss_m:.0f}m is too much with a loaded pack"
        )
    if not problems:
        return None
    if wants_loop:
        shape_bit = (
            "Keep a TRUE loop: same parking first and last, different return corridor. "
            "Propose a LOCAL loop from trailheads=/dropoffs=."
        )
    else:
        shape_bit = (
            "This is a ONE-WAY hike (taxi OK): different start and end from "
            "dropoffs=, with enough trail between them for the full trip — not a "
            "3 km stub up one gorge."
        )
    return (
        f"revise=REQUIRED measured d={distance_km:.0f}km"
        + (f" gain={gain_m:.0f}m" if gain_m is not None else "")
        + (f" loss={loss_m:.0f}m" if loss_m is not None else "")
        + f" does not fit a {pack_label} ({'; '.join(problems)}). "
        f"{shape_bit} "
        "Prefer trail corridors between mountain-side access points — forest "
        "trails / minor cols — not famous multi-summit epics. "
        f"Target ~{km_per_day:.0f} km/day and ~{gain_per_day:.0f} m "
        "gain/day. Refill proposed_waypoints; never invent lower km than measured."
    )


def _local_radius_km(trip_days: int, *, one_way: bool = False) -> float:
    """Max crow-flies from start for vias — one-way may reach the next gorge."""
    # ~half-day walk as a radius for loops; one-way gets a bit more for pickup.
    base = min(12.0, 4.0 + trip_days * 3.0)
    if one_way:
        return min(18.0, base + 4.0)
    return base


def _geocode_radius_km(trip_days: int, *, one_way: bool = False) -> float:
    """Nominatim search radius around the start — slightly looser than via critique."""
    return min(20.0, _local_radius_km(trip_days, one_way=one_way) + 4.0)


def _waypoint_span_critique(
    suggested: list[SuggestedWaypoint],
    *,
    trip_days: int,
    one_way: bool = False,
) -> str | None:
    """Reject drafts whose pins are absurdly far — or collapsed into a stub."""
    if len(suggested) < 2:
        return None
    start = suggested[0]
    max_km = _local_radius_km(trip_days, one_way=one_way)
    far: list[str] = []
    farthest = 0.0
    for wp in suggested[1:]:
        dist = haversine_km((start.lat, start.lon), (wp.lat, wp.lon))
        farthest = max(farthest, dist)
        if dist > max_km:
            far.append(f"{wp.label} (~{dist:.0f}km)")
    if far:
        return (
            f"revise=REQUIRED pins outside the local radius (~{max_km:.0f} km of start): "
            f"{', '.join(far)}. Only name places inside that circle around the start "
            "— nearby forest trails, minor cols, viewpoints, or a taxi pickup gate. "
            "Refill proposed_waypoints with LOCAL names only."
        )

    # Multi-day: pins must actually span a trip, not all sit in one parking lot.
    if trip_days >= 2 and farthest < max(3.5, trip_days * 1.5):
        return (
            f"revise=REQUIRED pins collapsed (~{farthest:.1f} km crow span) — that "
            f"only supports a short day walk, not a {trip_days}d overnight. "
            "Spread start → mid-trail vias → a DIFFERENT end (dropoffs= / trail "
            "corridor) so the hike is a real ridge or valley traverse of ~10–20 km."
        )
    return None


def _vias_too_far_critique(
    suggested: list[SuggestedWaypoint],
    *,
    trip_days: int,
    one_way: bool = False,
) -> str | None:
    return _waypoint_span_critique(
        suggested, trip_days=trip_days, one_way=one_way
    )


_LOCAL_LOOP_FORCE = (
    "revise=REQUIRED local overnight loop ONLY. User asked for a 2-day tent trip "
    "from a town parking — NOT multiple summits, NOT the highest peak in the range "
    "unless they named it. Start+end = same mountain-side trailhead. Pick 2–3 nearby "
    "places (forest trails, minor col, viewpoint, hamlet) within a few km of that "
    "parking for a ~18–22 km true loop. Fill proposed_waypoints now. "
    + _TRAIL_NOT_ROAD_HINT
)

_LOCAL_ONE_WAY_FORCE = (
    "revise=REQUIRED local overnight ONE-WAY hike (taxi drop-off + pickup). "
    "Start and end MUST be DIFFERENT names from dropoffs=. Pick a trail corridor "
    "between two mountain-side access points (~12–22 km total, wild camp mid-way) "
    "— not a 3 km stub up one road, not a multi-summit epic. Fill "
    "proposed_waypoints now. "
    + _TRAIL_NOT_ROAD_HINT
)


def _local_geo_note(
    *, trip_days: int, base_place: str | None, one_way: bool = False
) -> str:
    radius = _local_radius_km(trip_days, one_way=one_way)
    where = base_place or "the start"
    end_bit = (
        " End may be another dropoff in a neighboring gorge within that radius."
        if one_way
        else " For a loop, start and end are the same parking."
    )
    return (
        f"geo=REQUIRED every proposed_waypoint must geocode within ~{radius:.0f} km "
        f"of {where} / the start access point.{end_bit} Do not name distant peaks "
        "or famous massif highlights outside that circle."
    )


def _refine_force(*, wants_loop: bool, attempt: int) -> str | None:
    if attempt < 1:
        return None
    return _LOCAL_LOOP_FORCE if wants_loop else _LOCAL_ONE_WAY_FORCE


def _parking_from_approach_id(
    approach_id: str | None,
    points: list[AccessPoint],
) -> AccessPoint | None:
    if not approach_id or not points:
        return None
    match = re.match(r"^approach-(\d+)$", approach_id.strip(), re.IGNORECASE)
    if match:
        index = int(match.group(1)) - 1
        if 0 <= index < len(points):
            return points[index]
    return match_access_point(approach_id, points)


def _approach_to_schema(preview: ApproachPreview) -> ApproachOption:
    return ApproachOption(
        id=preview.id,
        label=preview.label,
        elevation_m=preview.elevation_m,
        drive_min=preview.drive_min,
        color_key=preview.color_key,
        color_hex=preview.color_hex,
        color_label=preview.color_label,
        lat=preview.lat,
        lon=preview.lon,
        geometry={
            "type": "Feature",
            "properties": {
                "id": preview.id,
                "label": preview.label,
                "color_key": preview.color_key,
                "color_hex": preview.color_hex,
            },
            "geometry": {
                "type": "LineString",
                "coordinates": [[lon, lat] for lat, lon in preview.path],
            },
        },
    )


def _fallback_approach_narrative(
    options: list[ApproachPreview],
    *,
    town: str | None,
) -> str:
    where = town or "town"
    lines = [
        f"From {where}, here are drive-in trailheads on the map — each colour is a "
        "different approach. Pick one to start the hike from:",
    ]
    for opt in options:
        drive = f"{opt.drive_min:.0f} min drive" if opt.drive_min is not None else "drive"
        lines.append(
            f"• {opt.label} ({opt.color_label}) — {drive}, ~{opt.elevation_m:.0f} m"
        )
    lines.append("Tap a choice below (or name the parking) and I’ll propose the loop next.")
    return "\n".join(lines)

def _shape_known(text: str) -> bool:
    """True when loop vs one-way is stated or clearly implied (e.g. taxi anywhere)."""
    if _SHAPE_HINT.search(text) or _FLEXIBLE_END_HINT.search(text):
        return True
    return False


def _planning_intake(
    messages: list[ChatMessage],
    *,
    has_calendar_dates: bool,
    region_ambiguous: bool = False,
) -> tuple[bool, str]:
    """Return (ready_to_propose, intake_status_for_ctx).

    Status lists only *remaining* gaps. The model must craft its own question
    from that list + the conversation — never a stock template.
    """
    text = _user_text(messages)
    if _SKIP_INTAKE_HINT.search(text):
        return True, "ready"

    missing: list[str] = []
    inferred: list[str] = []
    if region_ambiguous:
        missing.append("region")
    if not (has_calendar_dates or _DURATION_HINT.search(text)):
        missing.append("duration")
    if not _START_TIME_HINT.search(text):
        missing.append("start_time")
    if not _RETURN_TIME_HINT.search(text):
        missing.append("return_time")
    if not _ACCESS_HINT.search(text):
        missing.append("access")
    if not _SLEEP_HINT.search(text):
        missing.append("sleep")
    if not _shape_known(text):
        missing.append("return_shape")
    elif _FLEXIBLE_END_HINT.search(text) and not _CLOSED_LOOP_HINT.search(text):
        inferred.append("return_shape=one_way_ok")
    elif _CLOSED_LOOP_HINT.search(text):
        inferred.append("return_shape=loop")

    if not missing:
        status = "ready"
        if inferred:
            status = "ready;" + ";".join(inferred)
        return True, status
    status = "need:" + ",".join(missing)
    if inferred:
        status += ";" + ";".join(inferred)
    return False, status


def _match_candidate(
    chosen_id: str | None, candidates: list[RouteCandidate]
) -> RouteCandidate | None:
    """Resolve the model's chosen_route_id, tolerating name / bare-number picks."""
    if not chosen_id or not candidates:
        return None
    needle = " ".join(chosen_id.strip().casefold().split())
    for candidate in candidates:
        if candidate.id.casefold() == needle:
            return candidate
    for candidate in candidates:
        if needle == candidate.name.casefold() or (
            len(needle) >= 4 and needle in candidate.name.casefold()
        ):
            return candidate
    match = re.search(r"(\d+)", needle)
    if match:
        index = int(match.group(1)) - 1
        if 0 <= index < len(candidates):
            return candidates[index]
    return None


def _candidate_waypoints(candidate: RouteCandidate) -> list[SuggestedWaypoint]:
    """Ordered start→…→finish markers along the chosen corridor for the map.

    Several vias (not just the two endpoints) keep the frontend's Valhalla
    redraw hugging the real mapped trail instead of cutting its own line.
    """
    vias = candidate.vias
    out: list[SuggestedWaypoint] = []
    for index, (lat, lon) in enumerate(vias):
        if index == 0:
            label = candidate.name
        elif index == len(vias) - 1:
            label = "Finish"
        else:
            label = "via"
        out.append(SuggestedWaypoint(lat=lat, lon=lon, label=label))
    return out


def _candidates_overview(candidates: list[RouteCandidate]) -> str:
    """Human fallback when the model returns no narrative for the candidates."""
    lines = ["Here are trail routes I found near there — tell me which fits:"]
    for candidate in candidates:
        gain = "" if candidate.gain_m is None else f", +{int(candidate.gain_m)} m"
        lines.append(
            f"• {candidate.name} — ~{candidate.length_km:.0f} km{gain}, "
            f"starts ~{candidate.start_elev_m:.0f} m"
        )
    return "\n".join(lines)


async def _plan_from_candidates(
    *,
    provider,
    context: RouteContext,
    messages: list[ChatMessage],
    intake_status: str | None,
    weather_unavailable: bool,
    access_note: str | None,
    candidates: list[RouteCandidate],
    lang: str = "en",
) -> RouteChatResponse:
    """Let the model pick a pre-measured corridor; draw it, or relay its question.

    No geocoding round-trip: the chosen candidate already carries real geometry,
    so a valid pick becomes suggested_waypoints directly. A null pick means the
    model asked the hiker to choose / clarify — we relay that narrative.
    """
    cand_ctx = "\n".join(
        part for part in (access_note, format_candidates(candidates)) if part
    )
    turn = await _with_retries(
        lambda: provider.respond(
            context,
            messages,
            intake_status=intake_status,
            weather_unavailable=weather_unavailable,
            access_note=cand_ctx,
            deliberate=True,
            lang=lang,
        )
    )
    chosen = _match_candidate(turn.chosen_route_id, candidates)
    narrative = (turn.narrative or "").strip()

    if chosen is None:
        return RouteChatResponse(
            message=ChatMessage(
                role=ChatRole.assistant,
                content=narrative or _candidates_overview(candidates),
            ),
            route_title=turn.route_title,
            assessment=None,
            campsites=[],
            suggested_waypoints=[],
            approach_options=[],
        )

    if not narrative:
        gain = "" if chosen.gain_m is None else f", +{int(chosen.gain_m)} m"
        narrative = (
            f"{chosen.name} — ~{chosen.length_km:.0f} km{gain}, starting around "
            f"{chosen.start_elev_m:.0f} m. Taxi to the trailhead and wild-camp "
            "midway; I've drawn it on the map."
        )
    return RouteChatResponse(
        message=ChatMessage(role=ChatRole.assistant, content=narrative),
        route_title=turn.route_title or chosen.name,
        assessment=None,
        campsites=[],
        suggested_waypoints=_candidate_waypoints(chosen),
        approach_options=[],
    )


@router.post("/route/chat", response_model=RouteChatResponse)
async def chat_about_route(payload: RouteChatRequest, request: Request) -> RouteChatResponse:
    lang = getattr(request.state, "language", "en")
    weather_unavailable = False
    if len(payload.path) >= 2:
        start_offset_hours = _resolve_start_offset_hours(payload.planned_start)
        simplified_path = downsample_to_checkpoints(payload.path)
        try:
            elevations = await fetch_elevations(simplified_path)
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            # Terrain still usable with flat elevations; weather will be skipped.
            elevations = [0.0] * len(simplified_path)
            weather_unavailable = True

        path_checkpoints, total_distance_km, elevation_gain_m, elevation_loss_m = (
            build_path_checkpoints(simplified_path, elevations)
        )

        metrics: list[Metrics] | None
        if weather_unavailable:
            metrics = None
        else:
            try:
                metrics = await fetch_checkpoint_metrics(
                    [
                        (
                            cp.coordinate[0],
                            cp.coordinate[1],
                            cp.elevation_m,
                            cp.elapsed_hours,
                        )
                        for cp in path_checkpoints
                    ],
                    start_offset_hours,
                )
            except (httpx.HTTPError, KeyError, ValueError, TypeError):
                # Follow-ups (tweaks, gear, itinerary) should still work; the
                # model sees note=weather_unavailable instead of a hard 502.
                metrics = None
                weather_unavailable = True

        context = RouteContext(
            route_metadata=RouteMetadata(
                total_distance_km=total_distance_km,
                elevation_gain_m=elevation_gain_m,
                elevation_loss_m=elevation_loss_m,
            ),
            timeline_checkpoints=[
                Checkpoint(
                    elapsed_hours=cp.elapsed_hours,
                    coordinate=cp.coordinate,
                    elevation_m=cp.elevation_m,
                    metrics=None if metrics is None else metrics[index],
                )
                for index, cp in enumerate(path_checkpoints)
            ],
            planned_start=payload.planned_start,
            planned_end=payload.planned_end,
        )
    else:
        # No route on the map yet — planning mode (place names / ask for dates).
        # Skip weather offset validation; dates are only hints for the model here.
        path_checkpoints = []
        context = RouteContext(
            route_metadata=RouteMetadata(
                total_distance_km=0.0,
                elevation_gain_m=0.0,
                elevation_loss_m=0.0,
            ),
            timeline_checkpoints=[],
            planned_start=payload.planned_start,
            planned_end=payload.planned_end,
        )

    provider = get_inference_provider(get_settings())
    has_calendar = payload.planned_start is not None or payload.planned_end is not None

    base_place = _extract_base_place(payload.messages)
    anchor_coord: tuple[float, float] | None = None
    region_ambiguous = False
    if path_checkpoints:
        # Route already on the map — pin replacement geocodes to it (not a
        # fresh town lookup). Start of the path is enough for a 75 km viewbox.
        anchor_coord = path_checkpoints[0].coordinate
    elif base_place:
        anchor_coord, region_ambiguous, _region_labels = await resolve_trip_anchor(base_place)

    # Only run intake gating when there is no route yet (planning from chat).
    if path_checkpoints:
        intake_ready, intake_status = True, None
    else:
        intake_ready, intake_status = _planning_intake(
            payload.messages,
            has_calendar_dates=has_calendar,
            region_ambiguous=region_ambiguous,
        )
        if base_place and intake_status and intake_status != "ready":
            intake_status = f"{intake_status};base={base_place}"
        elif base_place and intake_ready:
            intake_status = f"ready;base={base_place}"

    # When the hiker asks to start higher / use parking / skip the valley,
    # or plans a car loop from a base town, look up real OSM parkings reachable
    # by drive from that town, ranked mountain-side (above town) then distance.
    access_lookup = AccessLookup([], False, base_place, None, [])
    access_note: str | None = None
    from_town: tuple[float, float] | None = None
    latest_user = " ".join(
        m.content for m in payload.messages if m.role is ChatRole.user
    )
    wants_loop = _wants_closed_loop(payload.messages)
    wants_car = bool(_CAR_ACCESS_HINT.search(latest_user)) and not bool(
        _NO_CAR_HINT.search(latest_user)
    )
    # Parking / drive lookups are for car trips only — taxi/transit must not
    # fan out 20 Valhalla auto routes (silent multi-minute hangs).
    wants_access_lookup = wants_car and (
        bool(ACCESS_TWEAK_HINT.search(latest_user))
        or wants_loop
        or base_place is not None
    )
    # Taxi / flexible end: OSM trailheads + named parkings (no Valhalla drives).
    wants_dropoff_lookup = (not wants_car) and base_place is not None and (
        bool(_NO_CAR_HINT.search(latest_user))
        or bool(_FLEXIBLE_END_HINT.search(latest_user))
        or intake_ready
    )
    logger.info(
        "chat: messages=%s intake=%s base=%s car=%s access_lookup=%s dropoffs=%s",
        len(payload.messages),
        intake_status,
        base_place,
        wants_car,
        wants_access_lookup,
        wants_dropoff_lookup,
    )
    if wants_access_lookup:
        settings = get_settings()
        # Prefer the *named* town as the drive origin, not crow-flies near a
        # ridge parking approached from another valley.
        if base_place:
            if not path_checkpoints and anchor_coord is not None:
                from_town = anchor_coord
            else:
                town_coord, _, _ = await resolve_trip_anchor(base_place)
                from_town = town_coord
        elif anchor_coord is not None:
            from_town = anchor_coord

        access_lookup = await find_access_points(
            path=payload.path if len(payload.path) >= 2 else None,
            center=anchor_coord if len(payload.path) < 2 else None,
            from_town=from_town,
            town_label=base_place,
            drive_base_url=settings.valhalla_base_url,
            drive_client_id=settings.valhalla_client_id,
            prefer_higher=bool(PREFER_HIGHER_HINT.search(latest_user)),
        )
        access_note = format_access_points(access_lookup)
    elif wants_dropoff_lookup:
        settings = get_settings()
        if base_place:
            if not path_checkpoints and anchor_coord is not None:
                from_town = anchor_coord
            else:
                town_coord, _, _ = await resolve_trip_anchor(base_place)
                from_town = town_coord
        elif anchor_coord is not None:
            from_town = anchor_coord

        # Light Valhalla auto checks (≤6) — confirm taxi can reach mountain ends.
        access_lookup = await find_trail_dropoffs(
            center=anchor_coord if len(payload.path) < 2 else None,
            from_town=from_town,
            town_label=base_place,
            drive_base_url=settings.valhalla_base_url,
            drive_client_id=settings.valhalla_client_id,
        )
        trip_days_hint = _trip_days(
            payload.messages,
            planned_start=payload.planned_start,
            planned_end=payload.planned_end,
        )
        km_hint, _, _, _ = _pack_budgets(payload.messages, trip_days=trip_days_hint)
        access_note = format_dropoffs(
            access_lookup,
            min_pair_km=max(8.0, trip_days_hint * km_hint * 0.4),
            max_pair_km=max(16.0, trip_days_hint * km_hint),
        )

    access_points = (
        list(access_lookup.points)
        + list(access_lookup.far_highs)
        + list(access_lookup.hiking_routes)
    )

    chosen_parking = _parking_from_approach_id(
        payload.selected_approach_id, access_lookup.points
    )
    if chosen_parking is None and access_lookup.points:
        # Typed pick: "Start from Parking X (Teal route)."
        last_user = next(
            (m.content for m in reversed(payload.messages) if m.role is ChatRole.user),
            "",
        )
        chosen_parking = match_access_point(last_user, access_lookup.points)

    # Approach preview: coloured town→parking drives before any hiking proposal.
    if (
        wants_car
        and not path_checkpoints
        and from_town is not None
        and access_lookup.points
        and chosen_parking is None
        and (intake_ready or base_place is not None)
    ):
        settings = get_settings()
        previews = await build_approach_options(
            from_town,
            access_lookup.points,
            base_url=settings.valhalla_base_url,
            client_id=settings.valhalla_client_id,
        )
        if previews:
            approach_note = format_approach_choices(previews, town=base_place)
            approach_ctx = "\n".join(
                part for part in (access_note, approach_note) if part
            )
            turn = await _with_retries(
                lambda: provider.respond(
                    context,
                    payload.messages,
                    intake_status=intake_status,
                    weather_unavailable=weather_unavailable,
                    access_note=approach_ctx,
                    lang=lang,
                )
            )
            narrative = (turn.narrative or "").strip() or _fallback_approach_narrative(
                previews, town=base_place
            )
            # Ensure colour labels appear even if the model skipped them.
            if not any(p.color_label.casefold() in narrative.casefold() for p in previews):
                narrative = (
                    f"{narrative.rstrip()}\n\n"
                    + _fallback_approach_narrative(previews, town=base_place)
                )
            return RouteChatResponse(
                message=ChatMessage(role=ChatRole.assistant, content=narrative),
                route_title=None,
                assessment=None,
                campsites=[],
                suggested_waypoints=[],
                approach_options=[_approach_to_schema(p) for p in previews],
            )

    # Geocode + via radius around the chosen / best mountain-side parking.
    if chosen_parking is not None and not path_checkpoints:
        anchor_coord = (chosen_parking.lat, chosen_parking.lon)
        selected_bit = (
            f"selected_start={chosen_parking.name} — MUST be first and last "
            "proposed_waypoint (same parking loop). Do not switch trailheads."
        )
        access_note = "\n".join(part for part in (access_note, selected_bit) if part)
    elif access_lookup.points and not path_checkpoints:
        best_lot = access_lookup.points[0]
        anchor_coord = (best_lot.lat, best_lot.lon)

    # Parking chosen but intake still open — keep talking, don't propose the hike yet.
    if (
        chosen_parking is not None
        and not intake_ready
        and not path_checkpoints
    ):
        turn = await _with_retries(
            lambda: provider.respond(
                context,
                payload.messages,
                intake_status=intake_status,
                weather_unavailable=weather_unavailable,
                access_note=access_note,
                lang=lang,
            )
        )
        return RouteChatResponse(
            message=ChatMessage(role=ChatRole.assistant, content=turn.narrative),
            route_title=None,
            assessment=None,
            campsites=[],
            suggested_waypoints=[],
            approach_options=[],
        )

    trip_days = _trip_days(
        payload.messages,
        planned_start=payload.planned_start,
        planned_end=payload.planned_end,
    )
    km_per_day, gain_per_day, loss_per_day, pack_label = _pack_budgets(
        payload.messages, trip_days=trip_days
    )
    one_way = not wants_loop

    # Geometry-first planning: when real OSM trail corridors are available (taxi
    # / flexible-end trips), let the model SELECT a pre-measured candidate route
    # rather than invent place names to geocode. Only falls through to the
    # legacy name-proposal loop if no candidate could be built.
    if (
        access_lookup.corridors
        and not path_checkpoints
        and not wants_car
        and intake_ready
    ):
        settings = get_settings()
        candidates = await build_candidates(
            lookup=access_lookup,
            town_coord=from_town or anchor_coord,
            trip_days=trip_days,
            km_per_day=km_per_day,
            gain_per_day=gain_per_day,
            one_way=one_way,
            drive_base_url=settings.valhalla_base_url,
            drive_client_id=settings.valhalla_client_id,
        )
        logger.info(
            "chat: candidate flow corridors=%s candidates=%s",
            len(access_lookup.corridors),
            len(candidates),
        )
        if candidates:
            return await _plan_from_candidates(
                provider=provider,
                context=context,
                messages=payload.messages,
                intake_status=intake_status,
                weather_unavailable=weather_unavailable,
                access_note=access_note,
                candidates=candidates,
                lang=lang,
            )
    geo_note = _local_geo_note(
        trip_days=trip_days, base_place=base_place, one_way=one_way
    )
    refine_note = "\n".join(part for part in (access_note, geo_note) if part)
    turn = None
    suggested: list[SuggestedWaypoint] = []
    narrative = ""
    route_title = None
    measured: tuple[
        float, float | None, float | None, float | None, dict[str, float] | None
    ] | None = None
    last_critique: str | None = None
    geocode_radius = _geocode_radius_km(trip_days, one_way=one_way)

    for attempt in range(PLAN_REFINEMENT_ATTEMPTS):
        turn = await _with_retries(
            lambda note=refine_note: provider.respond(
                context,
                payload.messages,
                intake_status=intake_status,
                weather_unavailable=weather_unavailable,
                access_note=note,
                lang=lang,
            )
        )

        proposed = list(turn.proposed_waypoints)
        if not proposed:
            proposed = _waypoints_from_route_title(turn.route_title)
        if wants_loop and proposed:
            proposed = _ensure_proposed_closes(proposed)

        route_title = (
            turn.route_title if (proposed or path_checkpoints or intake_ready) else None
        )
        narrative = turn.narrative
        suggested = []

        if not proposed:
            break

        geocoded = await geocode_places(
            [wp.place_name for wp in proposed],
            anchor=anchor_coord,
            anchor_label=base_place,
            max_radius_km=geocode_radius,
            access_points=access_points,
        )
        suggested = [
            SuggestedWaypoint(lat=lat, lon=lon, label=label)
            for label, lat, lon in geocoded
        ]
        if wants_loop and len(suggested) >= 2:
            suggested = _ensure_geocoded_closes(suggested)

        # Prefer the ranked mountain-side lot as start/end when the model drifts
        # (car true loops only — never force a one-way taxi onto the same pin).
        if wants_loop and access_lookup.points and len(suggested) >= 2:
            best = chosen_parking or access_lookup.points[0]
            start = suggested[0]
            start_is_known = match_access_point(
                start.label, access_lookup.points
            ) or match_access_point(start.label, access_lookup.far_highs)
            start_far = match_access_point(start.label, access_lookup.far_highs)
            force_home = chosen_parking is not None or start_far
            if force_home or not start_is_known:
                if force_home or haversine_km(
                    (start.lat, start.lon), (best.lat, best.lon)
                ) > 1.5:
                    home = SuggestedWaypoint(
                        lat=best.lat, lon=best.lon, label=best.name
                    )
                    mid = suggested[1:-1] if len(suggested) > 2 else []
                    suggested = [home, *mid, home]
        elif not wants_loop and access_points and len(suggested) >= 2:
            # Snap start/end onto catalog dropoffs when names match (one-way OK).
            start_hit = match_access_point(suggested[0].label, access_points)
            end_hit = match_access_point(suggested[-1].label, access_points)
            if start_hit is not None:
                suggested[0] = SuggestedWaypoint(
                    lat=start_hit.lat, lon=start_hit.lon, label=start_hit.name
                )
            if end_hit is not None:
                suggested[-1] = SuggestedWaypoint(
                    lat=end_hit.lat, lon=end_hit.lon, label=end_hit.name
                )

        if len(suggested) < 2:
            # Quietly ask for local names — don't dump a failed epic on the user.
            catalog_hint = (
                " Use ONLY names from dropoffs=/trailheads= in ctx."
                if access_note and ("dropoffs=" in access_note or "trailheads=" in access_note)
                else " with OSM names of nearby trails/cols/parkings only."
            )
            last_critique = (
                f"revise=REQUIRED could not geocode enough local places within "
                f"~{geocode_radius:.0f} km of the start. Refill proposed_waypoints"
                f"{catalog_hint}"
            )
            refine_note = "\n".join(
                part
                for part in (
                    access_note,
                    geo_note,
                    last_critique,
                    _refine_force(wants_loop=wants_loop, attempt=1),
                )
                if part
            )
            suggested = []
            continue

        # Drop absurd pin spans before calling the router (avoids 200 km "drafts").
        span_critique = _waypoint_span_critique(
            suggested, trip_days=trip_days, one_way=one_way
        )
        if span_critique is not None:
            last_critique = span_critique
            refine_note = "\n".join(
                part
                for part in (
                    access_note,
                    geo_note,
                    span_critique,
                    _refine_force(wants_loop=wants_loop, attempt=attempt),
                )
                if part
            )
            suggested = []
            continue

        measured = await _preview_route_stats(
            suggested,
            skip_road_check_over_km=max(trip_days * km_per_day * 2.5, 40.0),
        )
        if measured is None:
            last_critique = (
                "revise=REQUIRED router could not build that line — pick closer "
                "local trail vias around the start parking."
            )
            refine_note = "\n".join(
                part for part in (access_note, geo_note, last_critique) if part
            )
            suggested = []
            continue

        distance_km, gain_m, loss_m, major_road_km, surface_stats = measured
        # Wildly oversized = geocode/proposal mismatch — revise quietly, never surface.
        max_budget_km = trip_days * km_per_day
        if distance_km > max(max_budget_km * 2.5, 40.0):
            critique = (
                f"revise=REQUIRED measured d={distance_km:.0f}km is nonsense for a "
                f"local {trip_days}d trip (budget ~{max_budget_km:.0f}km). Pins were "
                "too far apart or on the wrong corridor. Refill proposed_waypoints "
                f"with ONLY places inside ~{_local_radius_km(trip_days, one_way=one_way):.0f} km of "
                "the start — a modest trail corridor (one-way OK) or local loop."
            )
        else:
            critique = _vias_too_far_critique(
                suggested, trip_days=trip_days, one_way=one_way
            )
            if critique is None:
                critique = _road_hug_critique(distance_km, major_road_km, surface_stats)
            if critique is None:
                critique = _feasibility_critique(
                    distance_km,
                    gain_m,
                    loss_m,
                    trip_days=trip_days,
                    wants_loop=wants_loop,
                    km_per_day=km_per_day,
                    gain_per_day=gain_per_day,
                    loss_per_day=loss_per_day,
                    pack_label=pack_label,
                )
        last_critique = critique
        if critique is None:
            # Title must match pins that actually routed — not an ungrounded epic.
            if suggested:
                route_title = " -> ".join(wp.label for wp in suggested)
            break

        force = _refine_force(wants_loop=wants_loop, attempt=attempt)
        refine_note = "\n".join(
            part for part in (access_note, geo_note, critique, force) if part
        )
        suggested = []  # don't leave a bad line on the map between attempts

    # All quiet retries exhausted — never dump a 200 km "alpine draft" on the user.
    if last_critique is not None and not suggested:
        route_title = None
        shape = "local loop" if wants_loop else "local route"
        catalog = access_lookup.points[:4]
        route_names = [t.name for t in access_lookup.hiking_routes[:3]]
        if route_names or catalog:
            bits: list[str] = []
            if route_names:
                bits.append(
                    "Mapped hiking routes nearby:\n"
                    + "\n".join(f"• {n}" for n in route_names)
                )
            if catalog:
                # Junction / trailhead names already carry "(~X m)"; only append
                # elevation for named parkings/huts that don't, so we never emit
                # "Road end (~1165 m) (~1165 m)".
                bits.append(
                    "Trail access / drop-offs:\n"
                    + "\n".join(
                        f"• {p.name}"
                        if "m)" in p.name
                        else f"• {p.name} (~{p.elevation_m:.0f} m)"
                        for p in catalog
                    )
                )
            narrative = (
                f"I couldn't lock a modest {shape} onto the map yet. "
                "Try one of these (or drop pins yourself):\n"
                + "\n".join(bits)
            )
        else:
            narrative = (
                f"I couldn't lock a modest {shape} onto the map yet from those "
                "place names. Name a nearby col, forest track, or parking above "
                f"{base_place or 'your start'}, or drop a couple of pins yourself — "
                "I'll route from there."
            )
        measured = None

    if turn is None:
        raise HTTPException(status_code=502, detail="inference failed")

    if wants_loop and 2 <= len(suggested) < 4:
        narrative = (
            f"{narrative.rstrip()} "
            "(I've closed the route back to the start parking — if the line "
            "still hugs one ridge, ask me to add a lower valley return via.)"
        )

    return RouteChatResponse(
        message=ChatMessage(role=ChatRole.assistant, content=narrative),
        route_title=route_title,
        assessment=turn.assessment if path_checkpoints and not weather_unavailable else None,
        campsites=await _resolve_campsites(
            turn.campsites, path_checkpoints, payload.planned_start
        ),
        suggested_waypoints=suggested,
        # Approach options only ship from the early return above; this main
        # proposal path never has any.
        approach_options=[],
    )


@router.post("/landing/chat", response_model=LandingChatResponse)
async def landing_chat(payload: LandingChatRequest, request: Request) -> LandingChatResponse:
    """Public chat for the landing page — restrictive system prompt, plain text."""
    lang = getattr(request.state, "language", "en")
    provider = get_inference_provider(get_settings())
    try:
        content = await provider.simple_chat(
            payload.messages, LANDING_CHAT_SYSTEM_PROMPT, lang=lang
        )
    except Exception:
        logger.exception("Landing chat call failed")
        content = "I'm having trouble right now — try again in a moment."
    return LandingChatResponse(
        message=ChatMessage(role=ChatRole.assistant, content=content)
    )
