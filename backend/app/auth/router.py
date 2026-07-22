"""/api/auth endpoints: register, login, logout, me.

Google OAuth + account-linking land in a later phase; the 409 on an existing
email here is the hook the frontend uses to route into "log in instead" (and,
once OAuth exists, "you signed up with Google -- set a password after proving
ownership").
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import time
from urllib.parse import urlencode, urlparse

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


def _cookie_domain_for(request: Request | None) -> str | None:
    """Use COOKIE_DOMAIN only when the request host actually belongs under it.

    Otherwise fall back to a host-only cookie — needed when Google OAuth
    callbacks on `localhost` while COOKIE_DOMAIN is `.talos.localhost`.
    """
    domain = settings.cookie_domain
    if not domain or request is None:
        return domain or None
    host = (request.url.hostname or "").lower()
    bare = domain.lstrip(".").lower()
    if host == bare or host.endswith("." + bare):
        return domain
    return None


def _set_session_cookie(response: Response, token: str, request: Request | None = None) -> None:
    domain = _cookie_domain_for(request)
    response.set_cookie(
        key=settings.session_cookie_name,
        value=token,
        max_age=settings.session_ttl_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=domain,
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
        domain=domain,
        path="/",
    )


def _clear_session_cookie(response: Response, request: Request | None = None) -> None:
    domain = _cookie_domain_for(request)
    response.delete_cookie(
        key=settings.session_cookie_name,
        domain=domain,
        path="/",
    )
    response.delete_cookie(
        key=settings.auth_hint_cookie_name,
        domain=domain,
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
    _set_session_cookie(response, token, request)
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
    _set_session_cookie(response, token, request)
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
    _clear_session_cookie(response, request)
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


def _public_netloc(request: Request) -> str:
    """Host[:port] as the browser sees it (Vite/nginx may rewrite Host)."""
    forwarded = request.headers.get("x-forwarded-host")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.url.netloc


def _request_origin(request: Request) -> str:
    proto = (request.headers.get("x-forwarded-proto") or request.url.scheme).split(",")[0].strip()
    return f"{proto}://{_public_netloc(request)}"


def _same_public_host(request: Request, origin: str) -> bool:
    """True when the browser host matches origin (port optional on either side)."""
    req_host = _public_netloc(request).lower()
    origin_host = (urlparse(origin).netloc or "").lower()
    if not req_host or not origin_host:
        return False
    rh, _, rp = req_host.partition(":")
    oh, _, op = origin_host.partition(":")
    if rh != oh:
        return False
    if not rp or not op:
        return True
    return rp == op


def _safe_return_to(candidate: str | None, fallback: str) -> str:
    """Allow only localhost / *.localhost return URLs (local OAuth host bounce)."""
    if not candidate:
        return fallback
    try:
        parsed = urlparse(candidate)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("http", "https") or not host:
            return fallback
        if host in ("localhost", "127.0.0.1") or host.endswith(".localhost"):
            return f"{parsed.scheme}://{parsed.netloc}"
    except Exception:  # noqa: BLE001
        return fallback
    return fallback


def _oauth_ticket_secret() -> bytes:
    raw = settings.google_client_secret or settings.google_client_id or "talos-dev"
    return raw.encode("utf-8")


def _sign_oauth_ticket(session_token: str) -> str:
    exp = str(int(time.time()) + 120)
    payload = f"{exp}.{session_token}"
    sig = hmac.new(_oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _verify_oauth_ticket(ticket: str) -> str | None:
    try:
        exp_s, session_token, sig = ticket.rsplit(".", 2)
        if int(exp_s) < int(time.time()):
            return None
        payload = f"{exp_s}.{session_token}"
        expected = hmac.new(
            _oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, sig):
            return None
        return session_token
    except (ValueError, TypeError):
        return None


@router.get("/google/login")
async def google_login(
    request: Request,
    return_to: str | None = None,
) -> RedirectResponse:
    if not google.is_configured():
        raise HTTPException(status_code=503, detail="google_oauth_not_configured")

    callback_origin = _app_base_url()
    # Google forces http redirects onto plain `localhost`, but the app is often
    # opened on app.*.localhost. Bounce the login start onto the callback host
    # so the CSRF state cookie is set where the callback will read it.
    # Compare via X-Forwarded-Host when present — Vite's proxy used to rewrite
    # Host to `backend:8000`, which caused a redirect loop on localhost.
    if not _same_public_host(request, callback_origin):
        ret = _safe_return_to(return_to or _request_origin(request), callback_origin)
        qs = urlencode({"return_to": ret})
        return RedirectResponse(f"{callback_origin}/api/auth/google/login?{qs}")

    state = secrets.token_urlsafe(24)
    response = RedirectResponse(google.authorize_url(state))
    # Host-only on the callback host — never COOKIE_DOMAIN here.
    response.set_cookie(
        "g_oauth_state",
        state,
        max_age=600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=None,
        path="/",
    )
    ret = _safe_return_to(return_to, callback_origin)
    response.set_cookie(
        "g_oauth_return",
        ret,
        max_age=600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        domain=None,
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
    callback_origin = _app_base_url()
    return_to = _safe_return_to(request.cookies.get("g_oauth_return"), callback_origin)

    def _fail(code_name: str) -> RedirectResponse:
        response = RedirectResponse(f"{return_to}/login?error={code_name}")
        response.delete_cookie("g_oauth_state", domain=None, path="/")
        response.delete_cookie("g_oauth_return", domain=None, path="/")
        return response

    if error or not code or not state:
        return _fail("google")
    if state != request.cookies.get("g_oauth_state"):
        return _fail("google_state")

    try:
        token = await google.exchange_code(code)
        userinfo = await google.fetch_userinfo(token["access_token"])
    except Exception:  # noqa: BLE001 -- any provider error -> friendly redirect
        logger.exception("Google OAuth exchange failed")
        return _fail("google")

    email = userinfo.get("email")
    # Only link/create on a Google-verified email -- prevents attaching a Google
    # login to someone else's existing (password) account.
    if not email or not userinfo.get("email_verified"):
        return _fail("google_email")

    user = await service.upsert_google_user(db, userinfo["sub"], email, userinfo.get("name"))
    session_token, _ = await service.create_session(
        db, user.id, request.headers.get("user-agent"), _client_ip(request)
    )
    await db.commit()

    return_host = urlparse(return_to).netloc
    if return_host != urlparse(callback_origin).netloc:
        # Hand the session to the app host (cookie must be set on that host).
        ticket = _sign_oauth_ticket(session_token)
        response = RedirectResponse(f"{return_to}/api/auth/google/finish?ticket={ticket}")
    else:
        response = RedirectResponse(f"{return_to}/")
        _set_session_cookie(response, session_token, request)

    response.delete_cookie("g_oauth_state", domain=None, path="/")
    response.delete_cookie("g_oauth_return", domain=None, path="/")
    return response


@router.get("/google/finish")
async def google_finish(request: Request, ticket: str | None = None) -> RedirectResponse:
    """Redeem a one-time OAuth ticket and set the session cookie on this host."""
    origin = _request_origin(request)
    session_token = _verify_oauth_ticket(ticket or "")
    if not session_token:
        return RedirectResponse(f"{origin}/login?error=google")
    response = RedirectResponse(f"{origin}/")
    _set_session_cookie(response, session_token, request)
    return response
