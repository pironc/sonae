"""/api/auth endpoints: register, login, logout, me.

Google OAuth + account-linking land in a later phase; the 409 on an existing
email here is the hook the frontend uses to route into "log in instead" (and,
once OAuth exists, "you signed up with Google -- set a password after proving
ownership").
"""

from __future__ import annotations

import logging
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import google, service
from app.auth.deps import get_current_user
from app.config import get_settings
from app.db.models import User
from app.db.session import get_db

settings = get_settings()
router = APIRouter(prefix="/auth", tags=["auth"])


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)
    display_name: str | None = Field(default=None, max_length=120)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class UserOut(BaseModel):
    id: str
    email: str
    display_name: str | None = None

    @classmethod
    def from_user(cls, user: User) -> "UserOut":
        display = user.profile.display_name if user.profile else None
        return cls(id=str(user.id), email=user.email, display_name=display)


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else None


def _set_session_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_ttl_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain or None,
        path="/",
    )
    # Client-readable presence hint (NOT the session) so the static landing can
    # link straight to /login when logged out, avoiding a needless bounce.
    response.set_cookie(
        key=settings.auth_hint_cookie_name,
        value="1",
        max_age=settings.session_ttl_days * 24 * 3600,
        httponly=False,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain or None,
        path="/",
    )


def _clear_session_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.session_cookie_name,
        domain=settings.cookie_domain or None,
        path="/",
    )
    response.delete_cookie(
        key=settings.auth_hint_cookie_name,
        domain=settings.cookie_domain or None,
        path="/",
    )


@router.post("/register", response_model=UserOut, status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    email = service.normalize_email(payload.email)
    if await service.get_user_by_email(db, email) is not None:
        # Converge on the existing account instead of creating a duplicate.
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="account_exists")

    user = await service.create_user_with_password(db, email, payload.password, payload.display_name)
    token, _ = await service.create_session(
        db, user.id, request.headers.get("user-agent"), _client_ip(request)
    )
    await db.commit()
    _set_session_cookie(response, token)
    return UserOut.from_user(user)


@router.post("/login", response_model=UserOut)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    user = await service.authenticate(db, payload.email, payload.password)
    if user is None:
        # Deliberately generic -- don't reveal whether the email exists.
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials")
    token, _ = await service.create_session(
        db, user.id, request.headers.get("user-agent"), _client_ip(request)
    )
    await db.commit()
    _set_session_cookie(response, token)
    return UserOut.from_user(user)


@router.post("/logout")
async def logout(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> Response:
    token = request.cookies.get(settings.session_cookie_name)
    await service.revoke_session(db, token)
    await db.commit()
    # Return an explicit empty 204 (FastAPI forbids a declared body on 204).
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_session_cookie(response)
    return response


@router.get("/me", response_model=UserOut)
async def me(user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.from_user(user)


logger = logging.getLogger("uvicorn.error")


def _app_base_url() -> str:
    """The app's origin, derived from the configured OAuth callback URL."""
    marker = "/api/auth/google/callback"
    uri = settings.google_redirect_uri
    return uri[: -len(marker)] if uri.endswith(marker) else uri


@router.get("/google/login")
async def google_login() -> RedirectResponse:
    if not google.is_configured():
        raise HTTPException(status_code=503, detail="google_oauth_not_configured")
    state = secrets.token_urlsafe(24)
    response = RedirectResponse(google.authorize_url(state))
    # Short-lived state cookie -> CSRF protection checked on the callback.
    response.set_cookie(
        "g_oauth_state",
        state,
        max_age=600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=settings.cookie_domain or None,
        path="/",
    )
    return response


@router.get("/google/callback")
async def google_callback(
    request: Request,
    db: AsyncSession = Depends(get_db),
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    app_base = _app_base_url()
    if error or not code or not state:
        return RedirectResponse(f"{app_base}/login?error=google")
    if state != request.cookies.get("g_oauth_state"):
        return RedirectResponse(f"{app_base}/login?error=google_state")

    try:
        token = await google.exchange_code(code)
        userinfo = await google.fetch_userinfo(token["access_token"])
    except Exception:  # noqa: BLE001 -- any provider error -> friendly redirect
        logger.exception("Google OAuth exchange failed")
        return RedirectResponse(f"{app_base}/login?error=google")

    email = userinfo.get("email")
    # Only link/create on a Google-verified email -- prevents attaching a Google
    # login to someone else's existing (password) account.
    if not email or not userinfo.get("email_verified"):
        return RedirectResponse(f"{app_base}/login?error=google_email")

    user = await service.upsert_google_user(db, userinfo["sub"], email, userinfo.get("name"))
    session_token, _ = await service.create_session(
        db, user.id, request.headers.get("user-agent"), _client_ip(request)
    )
    await db.commit()

    response = RedirectResponse(f"{app_base}/")
    _set_session_cookie(response, session_token)
    response.delete_cookie("g_oauth_state", domain=settings.cookie_domain or None, path="/")
    return response
