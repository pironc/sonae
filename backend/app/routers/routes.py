import asyncio

import httpx
from fastapi import APIRouter, HTTPException

from app.config import get_settings
from app.inference.factory import get_inference_provider
from app.models.schemas import (
    Checkpoint,
    RouteAnalyzeRequest,
    RouteContext,
    RouteMetadata,
    RoutePlanRequest,
    RoutePlanResponse,
    SafetyAssessment,
)
from app.services.meteorology import fetch_checkpoint_metrics, fetch_elevations
from app.services.routing import compute_route
from app.services.vectorization import build_path_checkpoints, downsample_to_checkpoints

router = APIRouter()

INFERENCE_RETRY_ATTEMPTS = 3
INFERENCE_RETRY_BACKOFF_SECONDS = 1.5


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@router.post("/route/plan", response_model=RoutePlanResponse)
async def plan_route(payload: RoutePlanRequest) -> RoutePlanResponse:
    try:
        return await compute_route(
            get_settings().ors_base_url, payload.waypoints, payload.sport, payload.terrain
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail=f"routing failed: {exc}") from exc


@router.post("/route/analyze", response_model=SafetyAssessment)
async def analyze_route(payload: RouteAnalyzeRequest) -> SafetyAssessment:
    simplified_path = downsample_to_checkpoints(payload.path)
    elevations = await fetch_elevations(simplified_path)
    path_checkpoints, total_distance_km, elevation_gain_m = build_path_checkpoints(
        simplified_path, elevations
    )

    metrics = await asyncio.gather(
        *(
            fetch_checkpoint_metrics(
                cp.coordinate[0], cp.coordinate[1], cp.elevation_m, cp.elapsed_hours
            )
            for cp in path_checkpoints
        )
    )

    context = RouteContext(
        route_metadata=RouteMetadata(
            total_distance_km=total_distance_km, elevation_gain_m=elevation_gain_m
        ),
        timeline_checkpoints=[
            Checkpoint(
                elapsed_hours=cp.elapsed_hours,
                coordinate=cp.coordinate,
                elevation_m=cp.elevation_m,
                metrics=metric,
            )
            for cp, metric in zip(path_checkpoints, metrics)
        ],
    )

    provider = get_inference_provider(get_settings())
    last_error: Exception | None = None
    for attempt in range(INFERENCE_RETRY_ATTEMPTS):
        try:
            return await provider.analyze(context)
        except Exception as exc:  # noqa: BLE001 - broad by design, retried below
            last_error = exc
            if attempt < INFERENCE_RETRY_ATTEMPTS - 1:
                await asyncio.sleep(INFERENCE_RETRY_BACKOFF_SECONDS * (attempt + 1))

    raise HTTPException(status_code=502, detail=f"inference failed: {last_error}")
