"""Saved routes: persist a planned route, revisit it, share it, export its GPX.

The full render payload (path, geometry, elevation profile, waypoints, planned
dates) is stored in `routes.meta` (JSONB); `title`, `distance_m`,
`elevation_gain_m` are also mirrored to scalar columns for cheap list queries.
On save, a terrain thumbnail is baked best-effort (MapTiler outdoor-v2 raster
tiles + route line) into `routes.thumbnail` for My Routes cards.

Visibility (`routes.visibility`):
- `private` — owner only.
- `public`  — anyone with the hash (no session needed), e.g. the /r/{hash} page.
- `shared`  — owner + the users in `route_permissions` (viewer rows).

Sharing is by **email**: the target must already be a Sonae user. Adding the
first member auto-promotes a private route to `shared` so the members can
actually see it.
"""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
import uuid

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import cast, func, select, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload, undefer
from sqlalchemy.orm.attributes import flag_modified

from app.auth import service as auth_service
from app.auth.deps import get_current_user, get_current_user_optional
from app.config import get_settings
from app.db.models import (
    PermissionRole,
    Profile,
    Route,
    RoutePermission,
    RouteVisibility,
    User,
)
from app.db.session import get_db
from app.inference.factory import get_inference_provider
from app.models.schemas import (
    GearCheck,
    RouteInsights,
    RouteMember,
    RoutePois,
    SavedRouteDetail,
    SavedRouteSummary,
    SaveRouteRequest,
    ShareMemberRequest,
    UpdateRouteRequest,
)
from app.routers.gear import list_user_gear
from app.routing.factory import get_routing_provider
from app.services.gear import check_gear, gear_check_context
from app.services.insights import build_route_insights
from app.services.meteorology import fetch_elevations
from app.services.pois import find_route_pois
from app.services.terrain import sample_terrain_elevations
from app.services.thumbnail import bake_route_thumbnail
from app.services.vectorization import (
    build_elevation_profile,
    detailed_profile_points,
    sample_evenly_with_distances,
)
from app.utils.geo import clean_latlon_path, downsample_even

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/routes", tags=["saved-routes"])

_HASH_ATTEMPTS = 5
# Cap thumbnail polylines so the My Routes list payload stays light.
_SUMMARY_PATH_MAX = 80


def _new_hash() -> str:
    # 9 random bytes -> 12 url-safe chars, matching routes.public_hash(12).
    return secrets.token_urlsafe(9)[:12]


def _meta_from_payload(payload: SaveRouteRequest | UpdateRouteRequest) -> dict:
    """The JSONB render payload stored in `routes.meta` (save + full-replace patch).

    Callers guarantee `payload.path` is set (required on save; patch only calls
    this on a full geometry replace)."""
    assert payload.path is not None
    return {
        "path": [list(p) for p in payload.path],
        "geometry": payload.geometry,
        "duration_hours": payload.duration_hours,
        "elevation_loss_m": payload.elevation_loss_m,
        "elevation_profile": [s.model_dump() for s in (payload.elevation_profile or [])],
        "waypoints": [w.model_dump() for w in (payload.waypoints or [])],
        "planned_start": payload.planned_start.isoformat() if payload.planned_start else None,
        "planned_end": payload.planned_end.isoformat() if payload.planned_end else None,
    }


def _summary(route: Route) -> SavedRouteSummary:
    meta = route.meta or {}
    return SavedRouteSummary(
        hash=route.public_hash,
        title=route.title,
        description=route.description,
        visibility=route.visibility.value,
        is_favourite=bool(route.is_favourite),
        distance_km=(route.distance_m / 1000.0) if route.distance_m is not None else None,
        elevation_gain_m=route.elevation_gain_m,
        duration_hours=meta.get("duration_hours"),
        path=downsample_even(clean_latlon_path(meta.get("path") or []), _SUMMARY_PATH_MAX),
        has_thumbnail=bool(route.thumbnail_content_type),
        created_at=route.created_at,
        updated_at=route.updated_at,
    )


async def _members(db: AsyncSession, route: Route) -> list[RouteMember]:
    result = await db.execute(
        select(User)
        .options(selectinload(User.profile))
        .join(RoutePermission, RoutePermission.user_id == User.id)
        .where(
            RoutePermission.route_id == route.id,
            RoutePermission.role == PermissionRole.viewer,
        )
    )
    members: list[RouteMember] = []
    for user in result.scalars().all():
        name = user.profile.display_name if user.profile else None
        members.append(RouteMember(email=user.email, display_name=name))
    return members


def _owner_display_name(user: User) -> str | None:
    if user.profile and user.profile.display_name:
        return user.profile.display_name
    if user.email:
        return user.email.split("@", 1)[0]
    return None


def _detail(
    route: Route,
    *,
    is_owner: bool,
    members: list[RouteMember],
    owner: User | None,
) -> SavedRouteDetail:
    """`owner` must have `profile` loaded (name, avatar flag + colour)."""
    profile = owner.profile if owner else None
    meta = route.meta or {}
    # Summary already carries a downsampled `path` + `duration_hours`; exclude
    # them so the full-meta kwargs below don't collide (TypeError on save).
    summary = _summary(route).model_dump(exclude={"path", "duration_hours"})
    return SavedRouteDetail(
        **summary,
        is_owner=is_owner,
        owner_display_name=_owner_display_name(owner) if owner else None,
        owner_has_avatar=bool(profile and profile.avatar_content_type),
        owner_avatar_color=profile.avatar_color if profile else None,
        members=members,
        path=meta.get("path", []),
        geometry=meta.get("geometry"),
        duration_hours=meta.get("duration_hours"),
        elevation_loss_m=meta.get("elevation_loss_m"),
        elevation_profile=meta.get("elevation_profile", []),
        waypoints=meta.get("waypoints", []),
        planned_start=meta.get("planned_start"),
        planned_end=meta.get("planned_end"),
    )


async def _get_route(db: AsyncSession, route_hash: str) -> Route:
    result = await db.execute(select(Route).where(Route.public_hash == route_hash))
    route = result.scalar_one_or_none()
    if route is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    return route


async def _owned_route(db: AsyncSession, user: User, route_hash: str) -> Route:
    route = await _get_route(db, route_hash)
    # 404 (not 403) for someone else's route: don't reveal that a hash exists.
    if route.owner_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    return route


async def _can_view(db: AsyncSession, route: Route, user: User | None) -> bool:
    if route.visibility == RouteVisibility.public:
        return True
    if user is None:
        return False
    if route.owner_id == user.id:
        return True
    if route.visibility == RouteVisibility.shared:
        result = await db.execute(
            select(RoutePermission).where(
                RoutePermission.route_id == route.id,
                RoutePermission.user_id == user.id,
            )
        )
        return result.scalar_one_or_none() is not None
    return False


async def _fetch_owner(db: AsyncSession, owner_id: uuid.UUID) -> User | None:
    result = await db.execute(
        select(User).options(selectinload(User.profile)).where(User.id == owner_id)
    )
    return result.scalar_one_or_none()


async def _detail_for(db: AsyncSession, route: Route, user: User | None) -> SavedRouteDetail:
    is_owner = user is not None and route.owner_id == user.id
    members = await _members(db, route) if is_owner else []
    owner = await _fetch_owner(db, route.owner_id)
    return _detail(route, is_owner=is_owner, members=members, owner=owner)


@router.post("", response_model=SavedRouteDetail, status_code=status.HTTP_201_CREATED)
async def save_route(
    payload: SaveRouteRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedRouteDetail:
    meta = _meta_from_payload(payload)

    baked = await bake_route_thumbnail(payload.path)
    thumb_bytes, thumb_ctype = baked if baked else (None, None)

    title = (payload.title or "").strip() or None
    description = (payload.description or "").strip() or None

    # Retry on the (astronomically unlikely) public_hash collision.
    for _ in range(_HASH_ATTEMPTS):
        route = Route(
            owner_id=user.id,
            public_hash=_new_hash(),
            title=title,
            description=description,
            distance_m=payload.distance_km * 1000.0,
            elevation_gain_m=payload.elevation_gain_m,
            visibility=RouteVisibility(payload.visibility),
            is_favourite=bool(payload.is_favourite),
            meta=meta,
            thumbnail=thumb_bytes,
            thumbnail_content_type=thumb_ctype,
        )
        db.add(route)
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            continue
        await db.refresh(route)
        return _detail(
            route,
            is_owner=True,
            members=[],
            owner=user,
        )

    raise HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="hash_generation_failed"
    )


@router.get("", response_model=list[SavedRouteSummary])
async def list_routes(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[SavedRouteSummary]:
    result = await db.execute(
        select(Route)
        .where(Route.owner_id == user.id)
        .order_by(Route.is_favourite.desc(), Route.created_at.desc())
    )
    return [_summary(r) for r in result.scalars().all()]


@router.get("/{route_hash}/thumbnail")
async def get_route_thumbnail(
    route_hash: str,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Baked MapTiler terrain preview for My Routes cards. Same visibility gate as get."""
    result = await db.execute(
        select(Route)
        .options(undefer(Route.thumbnail))
        .where(Route.public_hash == route_hash)
    )
    route = result.scalar_one_or_none()
    if route is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    if not await _can_view(db, route, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    if not route.thumbnail or not route.thumbnail_content_type:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="thumbnail_not_found")
    cache = (
        "public, max-age=86400"
        if route.visibility == RouteVisibility.public
        else "private, max-age=86400"
    )
    return Response(
        content=bytes(route.thumbnail),
        media_type=route.thumbnail_content_type,
        headers={"Cache-Control": cache},
    )


@router.get("/{route_hash}/owner-avatar")
async def get_route_owner_avatar(
    route_hash: str,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The route creator's profile picture for "Created by". Same visibility gate
    (and same 404) as the route itself, so it never reveals a hidden route."""
    route = await _get_route(db, route_hash)
    if not await _can_view(db, route, user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    result = await db.execute(
        select(Profile).options(undefer(Profile.avatar_data)).where(Profile.user_id == route.owner_id)
    )
    profile = result.scalar_one_or_none()
    if not profile or not profile.avatar_data or not profile.avatar_content_type:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="no_avatar")
    cache = (
        "public, max-age=3600"
        if route.visibility == RouteVisibility.public
        else "private, max-age=3600"
    )
    return Response(
        content=bytes(profile.avatar_data),
        media_type=profile.avatar_content_type,
        headers={"Cache-Control": cache},
    )


async def _viewable_route(db: AsyncSession, route_hash: str, user: User | None) -> Route:
    route = await _get_route(db, route_hash)
    if not await _can_view(db, route, user):
        # Same 404 whether the route is private or does not exist.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    return route


# Lookups stored in `routes.meta` so opening a route never re-fetches them:
# - insights:   the forecast for the saved dates (cleared when dates / line change)
# - pois:       huts + water near the line (cleared when the line changes)
# - gear_check: the owner's verdict + a fingerprint of what it was judged on
# - profile_version: the elevation profile has been resampled at full detail
_DERIVED_META_KEYS = ("insights", "pois", "gear_check", "profile_version")
# Elevation API fallback for the detailed profile: 4 requests of 100 points.
_FALLBACK_PROFILE_POINTS = 400


async def _store_meta_key(db: AsyncSession, route: Route, key: str, value: object) -> None:
    """Set one key of `routes.meta` atomically. The page loads the forecast and
    the (slow) places lookup in parallel; a read-modify-write of the whole
    document would let one overwrite the other."""
    await db.execute(
        update(Route)
        .where(Route.id == route.id)
        .values(
            meta=func.jsonb_set(
                func.coalesce(Route.meta, cast({}, JSONB)), [key], cast(value, JSONB)
            ),
            # A cache fill is not an edit: keep updated_at (thumbnail cache key).
            updated_at=Route.updated_at,
        )
    )
    await db.commit()


async def _route_insights(
    db: AsyncSession, route: Route, *, refresh: bool = False
) -> RouteInsights:
    """The stored forecast, or a fresh one (stored when it has data)."""
    meta = route.meta or {}
    stored = meta.get("insights")
    # Camps picked before the huts / water lookup had finished are redone once
    # it is stored (the lookup is slow, so the first forecast doesn't wait on it).
    outdated = stored and not stored.get("with_places") and "pois" in meta
    if stored and not refresh and not outdated:
        return RouteInsights.model_validate(stored)
    insights = await build_route_insights(route.meta or {})
    if insights.status == "ok":
        await _store_meta_key(db, route, "insights", insights.model_dump(mode="json"))
    elif stored:
        # Refresh failed or the dates left the forecast window: keep what we had.
        return RouteInsights.model_validate(stored)
    return insights


@router.get("/{route_hash}/insights", response_model=RouteInsights)
async def get_route_insights(
    route_hash: str,
    refresh: bool = False,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
) -> RouteInsights:
    """Forecast for the planned dates: walking-hours extremes, per-night camp
    conditions, daylight. Same visibility gate as the route. Fetched once and
    stored; `refresh=true` (owner only) takes a new forecast."""
    route = await _viewable_route(db, route_hash, user)
    is_owner = user is not None and route.owner_id == user.id
    return await _route_insights(db, route, refresh=refresh and is_owner)


@router.get("/{route_hash}/pois", response_model=RoutePois)
async def get_route_pois(
    route_hash: str,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
) -> RoutePois:
    """Huts, shelters and water sources near the line. Same visibility gate.
    Looked up once per line and stored."""
    route = await _viewable_route(db, route_hash, user)
    meta = route.meta or {}
    if "pois" in meta:
        return RoutePois(status="ok", pois=meta["pois"])
    path = clean_latlon_path(meta.get("path") or [])
    if len(path) < 2:
        return RoutePois(status="ok")
    pois = await find_route_pois(path, (route.public_hash, len(path), path[0], path[-1]))
    if pois is None:
        return RoutePois(status="unavailable")
    await _store_meta_key(db, route, "pois", [poi.model_dump() for poi in pois])
    return RoutePois(status="ok", pois=pois)


@router.post("/{route_hash}/gear-check", response_model=GearCheck)
async def gear_check(
    route_hash: str,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GearCheck:
    """The *viewer's* gear against this route's forecast nights. The owner's
    verdict is stored and reused until the forecast or their gear changes."""
    route = await _viewable_route(db, route_hash, user)
    items = await list_user_gear(db, user)
    if not items:
        return GearCheck(status="incomplete", reason="no_gear")
    insights = await _route_insights(db, route)
    if insights.status != "ok":
        return GearCheck(status="incomplete", reason="no_forecast")
    context = gear_check_context(
        insights,
        items,
        distance_km=route.distance_m / 1000.0 if route.distance_m is not None else None,
        gain_m=route.elevation_gain_m,
    )
    lang = getattr(request.state, "language", "en")
    is_owner = route.owner_id == user.id
    fingerprint = hashlib.sha256(json.dumps([context, lang]).encode()).hexdigest()
    stored = (route.meta or {}).get("gear_check") or {}
    if is_owner and stored.get("fingerprint") == fingerprint:
        return GearCheck.model_validate(stored["result"])
    try:
        result = await check_gear(get_inference_provider(get_settings()), context, lang)
    except Exception:  # noqa: BLE001 -- provider / parse failure => soft "incomplete"
        logger.exception("Gear check failed")
        return GearCheck(status="incomplete", reason="error")
    if is_owner:
        await _store_meta_key(
            db, route, "gear_check", {"fingerprint": fingerprint, "result": result.model_dump()}
        )
    return result


# Bump when the stored profile's recipe changes: older routes are redone on open.
_PROFILE_VERSION = 2


async def _ensure_detailed_profile(db: AsyncSession, route: Route) -> None:
    """Replace the coarse plan-time profile (100 samples whatever the length)
    with a detailed one, once, and store it: elevations every ~25 m from
    terrain tiles (Open-Meteo's coarser grid as fallback) and trail / road
    re-read from the routing engine at that resolution. Best-effort: on
    failure the current profile stays and the next open tries again."""
    meta = route.meta or {}
    current = meta.get("elevation_profile") or []
    path = clean_latlon_path(meta.get("path") or [])
    if meta.get("profile_version") == _PROFILE_VERSION or len(current) < 2 or len(path) < 2:
        return
    points = detailed_profile_points(current[-1]["distance_km"])
    sampled, distances_km = sample_evenly_with_distances(path, points)
    elevations = await sample_terrain_elevations(sampled)
    if elevations is None:
        # No map key / tiles down: the 100-per-request API, at its own resolution.
        coarse_points = min(points, _FALLBACK_PROFILE_POINTS)
        sampled, distances_km = sample_evenly_with_distances(path, coarse_points)
        try:
            elevations = await fetch_elevations(sampled)
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            return
    profile = build_elevation_profile(sampled, elevations, distances_km)

    kinds: list[str | None] | None = None
    surfaces_fn = getattr(get_routing_provider(get_settings()), "surfaces_at_distances", None)
    if callable(surfaces_fn):
        try:
            kinds = await surfaces_fn(path, [sample["distance_km"] for sample in profile])
        except Exception:  # noqa: BLE001 -- attribution is optional
            kinds = None
    if kinds is None:
        return  # keep the current profile; retry next open
    for sample, kind in zip(profile, kinds):
        sample["surface"] = kind

    await _store_meta_key(db, route, "elevation_profile", profile)
    await _store_meta_key(db, route, "profile_version", _PROFILE_VERSION)
    # Reload rather than assign: a dirty `meta` would later be written back whole.
    await db.refresh(route)


@router.get("/{route_hash}", response_model=SavedRouteDetail)
async def get_route(
    route_hash: str,
    user: User | None = Depends(get_current_user_optional),
    db: AsyncSession = Depends(get_db),
) -> SavedRouteDetail:
    route = await _get_route(db, route_hash)
    if not await _can_view(db, route, user):
        # Same 404 whether the route is private or does not exist.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="route_not_found")
    await _ensure_detailed_profile(db, route)
    return await _detail_for(db, route, user)


@router.patch("/{route_hash}", response_model=SavedRouteDetail)
async def update_route(
    route_hash: str,
    payload: UpdateRouteRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedRouteDetail:
    route = await _owned_route(db, user, route_hash)
    if payload.title is not None:
        route.title = payload.title.strip() or None
    if payload.description is not None:
        route.description = payload.description.strip() or None
    if payload.visibility is not None:
        route.visibility = RouteVisibility(payload.visibility)
    if payload.is_favourite is not None:
        route.is_favourite = bool(payload.is_favourite)

    # Full geometry replace (edit-in-map → Save): refresh meta, scalars, thumbnail.
    if payload.path is not None:
        assert payload.geometry is not None and payload.distance_km is not None
        meta = dict(route.meta or {})
        meta.update(_meta_from_payload(payload))
        # New line: every stored lookup is stale.
        for key in _DERIVED_META_KEYS:
            meta.pop(key, None)
        route.meta = meta
        flag_modified(route, "meta")
        route.distance_m = payload.distance_km * 1000.0
        route.elevation_gain_m = payload.elevation_gain_m
        baked = await bake_route_thumbnail(payload.path)
        if baked:
            # thumbnail is deferred=True; assign + flag so the rebake always flushes.
            route.thumbnail, route.thumbnail_content_type = baked
            flag_modified(route, "thumbnail")

    elif payload.model_fields_set & {"planned_start", "planned_end"}:
        # Dates-only patch from the route page (null clears them).
        meta = dict(route.meta or {})
        for key in ("planned_start", "planned_end"):
            if key in payload.model_fields_set:
                value = getattr(payload, key)
                meta[key] = value.isoformat() if value else None
        # New dates: the forecast and its gear verdict are stale; places are not.
        meta.pop("insights", None)
        meta.pop("gear_check", None)
        route.meta = meta
        flag_modified(route, "meta")

    await db.commit()
    await db.refresh(route)
    return _detail(
        route,
        is_owner=True,
        members=await _members(db, route),
        owner=user,
    )


@router.post("/{route_hash}/share", response_model=SavedRouteDetail)
async def share_route(
    route_hash: str,
    payload: ShareMemberRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedRouteDetail:
    route = await _owned_route(db, user, route_hash)
    target = await auth_service.get_user_by_email(db, payload.email)
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="user_not_found")
    if target.id == user.id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="cannot_share_with_self")

    existing = await db.execute(
        select(RoutePermission).where(
            RoutePermission.route_id == route.id,
            RoutePermission.user_id == target.id,
        )
    )
    if existing.scalar_one_or_none() is None:
        db.add(
            RoutePermission(route_id=route.id, user_id=target.id, role=PermissionRole.viewer)
        )
    # A shared-with member can only see it if the route is actually shared.
    if route.visibility == RouteVisibility.private:
        route.visibility = RouteVisibility.shared
    await db.commit()
    await db.refresh(route)
    return _detail(
        route,
        is_owner=True,
        members=await _members(db, route),
        owner=user,
    )


@router.delete("/{route_hash}/share", response_model=SavedRouteDetail)
async def unshare_route(
    route_hash: str,
    email: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> SavedRouteDetail:
    route = await _owned_route(db, user, route_hash)
    target = await auth_service.get_user_by_email(db, email)
    if target is not None:
        await db.execute(
            RoutePermission.__table__.delete().where(
                RoutePermission.route_id == route.id,
                RoutePermission.user_id == target.id,
            )
        )
        await db.commit()
        await db.refresh(route)
    return _detail(
        route,
        is_owner=True,
        members=await _members(db, route),
        owner=user,
    )


# NB: no `-> None` return annotation. With `from __future__ import annotations`
# it becomes the string "None", which FastAPI reads as a response body and
# rejects for a 204 ("Status code 204 must not have a response body").
@router.delete("/{route_hash}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_route(
    route_hash: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    route = await _owned_route(db, user, route_hash)
    await db.delete(route)
    await db.commit()
