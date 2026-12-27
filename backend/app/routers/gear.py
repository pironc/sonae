"""The user's gear list: CRUD plus free-text entry through the LLM."""

from __future__ import annotations

import logging
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.deps import get_current_user
from app.config import get_settings
from app.db.models import GearItem, User
from app.db.session import get_db
from app.inference.factory import get_inference_provider
from app.models.schemas import GearItemIn, GearItemOut, GearParseRequest
from app.services.gear import parse_gear_text

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/gear", tags=["gear"])

# Sanity cap per account (also bounds the gear-check prompt).
MAX_GEAR_ITEMS = 100


def _out(item: GearItem) -> GearItemOut:
    return GearItemOut(
        id=str(item.id),
        name=item.name,
        category=item.category,
        brand=item.brand,
        weight_g=item.weight_g,
        warmth=item.warmth,
        comfort_temp_c=item.comfort_temp_c,
        weather_protection=item.weather_protection,
        notes=item.notes,
    )


def _clean(payload: GearItemIn) -> dict:
    data = payload.model_dump()
    data["name"] = data["name"].strip()
    for key in ("brand", "notes"):
        data[key] = (data[key] or "").strip() or None
    if not data["name"]:
        raise HTTPException(status_code=422, detail="name_required")
    return data


async def list_user_gear(db: AsyncSession, user: User) -> list[GearItem]:
    result = await db.execute(
        select(GearItem)
        .where(GearItem.user_id == user.id)
        .order_by(GearItem.category, GearItem.created_at)
    )
    return list(result.scalars().all())


async def _room_left(db: AsyncSession, user: User) -> int:
    count = await db.scalar(
        select(func.count()).select_from(GearItem).where(GearItem.user_id == user.id)
    )
    return MAX_GEAR_ITEMS - (count or 0)


async def _owned_item(db: AsyncSession, user: User, item_id: str) -> GearItem:
    try:
        key = uuid.UUID(item_id)
    except ValueError:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="gear_not_found")
    item = await db.get(GearItem, key)
    # 404 (not 403) for someone else's item, same as saved routes.
    if item is None or item.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="gear_not_found")
    return item


@router.get("", response_model=list[GearItemOut])
async def list_gear(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[GearItemOut]:
    return [_out(item) for item in await list_user_gear(db, user)]


@router.post("", response_model=GearItemOut, status_code=status.HTTP_201_CREATED)
async def create_gear(
    payload: GearItemIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GearItemOut:
    if await _room_left(db, user) < 1:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="gear_limit")
    item = GearItem(user_id=user.id, **_clean(payload))
    db.add(item)
    await db.commit()
    await db.refresh(item)
    return _out(item)


@router.post("/parse", response_model=list[GearItemOut], status_code=status.HTTP_201_CREATED)
async def parse_gear(
    payload: GearParseRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[GearItemOut]:
    """Free-text gear entry: the LLM structures the description and the items
    are saved straight away -- the hiker reviews / edits them afterwards."""
    room = await _room_left(db, user)
    if room < 1:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="gear_limit")
    lang = getattr(request.state, "language", "en")
    try:
        drafts = await parse_gear_text(
            get_inference_provider(get_settings()), payload.text.strip(), lang
        )
    except Exception:  # noqa: BLE001 -- provider / parse failure => one clean error
        logger.exception("Gear parse failed")
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="gear_parse_failed")
    items = [GearItem(user_id=user.id, **_clean(draft)) for draft in drafts[:room]]
    if not items:
        raise HTTPException(status_code=422, detail="gear_parse_empty")
    db.add_all(items)
    await db.commit()
    for item in items:
        await db.refresh(item)
    return [_out(item) for item in items]


@router.put("/{item_id}", response_model=GearItemOut)
async def update_gear(
    item_id: str,
    payload: GearItemIn,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GearItemOut:
    item = await _owned_item(db, user, item_id)
    for key, value in _clean(payload).items():
        setattr(item, key, value)
    await db.commit()
    await db.refresh(item)
    return _out(item)


# No `-> None`: see delete_route in saved_routes.py (FastAPI 204 + PEP 563).
@router.delete("/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_gear(
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    item = await _owned_item(db, user, item_id)
    await db.delete(item)
    await db.commit()
