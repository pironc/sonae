"""Admin endpoints: stats + destructive wipe of non-admin data.

Gated by `ADMIN_EMAILS` (comma-separated). Keep the calling admin's user row
(profile + auth identities); delete every other user and wipe all routes /
route_permissions.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import service as auth_service
from app.auth.deps import get_current_user
from app.config import get_settings
from app.db.models import Route, RoutePermission, Session, User
from app.db.session import get_db

router = APIRouter(prefix="/admin", tags=["admin"])


def _require_admin(user: User) -> None:
    emails = get_settings().admin_email_set
    if not emails or user.email.lower() not in emails:
        # 404 — don't advertise that an admin API exists.
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="not_found")


class AdminStats(BaseModel):
    users: int
    routes: int
    route_permissions: int
    sessions: int


class WipeRequest(BaseModel):
    password: str = Field(min_length=1, max_length=200)


class WipeResponse(BaseModel):
    status: str = "wiped"
    deleted_users: int
    deleted_routes: int
    deleted_sessions: int


async def _count(db: AsyncSession, model: type) -> int:
    result = await db.execute(select(func.count()).select_from(model))
    return int(result.scalar_one())


@router.get("/stats", response_model=AdminStats)
async def admin_stats(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> AdminStats:
    _require_admin(user)
    return AdminStats(
        users=await _count(db, User),
        routes=await _count(db, Route),
        route_permissions=await _count(db, RoutePermission),
        sessions=await _count(db, Session),
    )


@router.post("/wipe", response_model=WipeResponse)
async def admin_wipe(
    payload: WipeRequest,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> WipeResponse:
    """Delete all app data and every user except the calling admin.

    Requires password step-up. The admin's profile and auth identities stay so
    they can keep using the account.
    """
    _require_admin(user)

    if not await auth_service.user_has_password(db, user.id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="password_required")
    if not await auth_service.verify_current_password(db, user, payload.password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials"
        )

    # Counts before delete (for the response).
    routes_n = await _count(db, Route)
    users_other = await db.execute(
        select(func.count()).select_from(User).where(User.id != user.id)
    )
    users_n = int(users_other.scalar_one())
    # Sessions for other users + revoke admin's other sessions after wipe.
    sessions_other = await db.execute(
        select(func.count()).select_from(Session).where(Session.user_id != user.id)
    )
    sessions_n = int(sessions_other.scalar_one())

    # Order: route_permissions, then routes, then other users (CASCADE cleans
    # their profiles / identities / sessions).
    await db.execute(delete(RoutePermission))
    await db.execute(delete(Route))
    await db.execute(delete(User).where(User.id != user.id))
    # CASCADE on user delete should already drop other users' sessions; this
    # sweep catches any leftovers. The calling admin's current session stays.
    await db.execute(delete(Session).where(Session.user_id != user.id))

    await db.commit()

    return WipeResponse(
        status="wiped",
        deleted_users=users_n,
        deleted_routes=routes_n,
        deleted_sessions=sessions_n,
    )
