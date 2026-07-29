"""/api/auth endpoints: register, login, logout, me, password, email change, and
Google OAuth (login/callback/finish, link-start, unlink).

The 409 on an existing email here is the hook the frontend uses to route into
"log in instead" (and "you signed up with Google -- set a password after proving
ownership").
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets
import time
import uuid
from urllib.parse import urlencode, urlparse

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy.orm import undefer
from typing import Literal

from app.auth import google, mailer, service
from app.auth.deps import get_current_user
from app.config import get_settings
from app.db.models import Profile, User
from app.db.session import get_db
from app.i18n import email_strings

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
    units_pref: Literal["metric", "imperial"] = "metric"
    language_pref: Literal["en", "zh", "fr", "es", "ru"] = "en"
    avatar_color: str | None = None
    has_avatar: bool = False
    google_linked: bool = False
    has_password: bool = False
    google_oauth_enabled: bool = False
    is_admin: bool = False

    @classmethod
    def from_user(
        cls,
        user: User,
        *,
        google_linked: bool = False,
        has_password: bool = False,
        google_oauth_enabled: bool | None = None,
        is_admin: bool = False,
    ) -> "UserOut":
        display = user.profile.display_name if user.profile else None
        color = user.profile.avatar_color if user.profile else None
        has_av = bool(user.profile.avatar_content_type) if user.profile else False
        units = user.profile.units_pref if user.profile else "metric"
        if units not in ("metric", "imperial"):
            units = "metric"
        lang = user.profile.language_pref if user.profile else "en"
        if lang not in ("en", "zh", "fr", "es", "ru"):
            lang = "en"
        return cls(
            id=str(user.id),
            email=user.email,
            display_name=display,
            avatar_color=color,
            has_avatar=has_av,
            units_pref=units,  # type: ignore[arg-type]
            language_pref=lang,  # type: ignore[arg-type]
            google_linked=google_linked,
            has_password=has_password,
            google_oauth_enabled=(
                google.is_configured() if google_oauth_enabled is None else google_oauth_enabled
            ),
            is_admin=is_admin,
        )


class PasswordRequest(BaseModel):
    password: str = Field(min_length=8, max_length=200)
    # Required when the account already has a password.
    current_password: str | None = Field(default=None, max_length=200)


class UnitsRequest(BaseModel):
    """Persist distance/elevation display units on the user profile."""

    units_pref: Literal["metric", "imperial"]


class LanguageRequest(BaseModel):
    """Persist display language on the user profile."""

    language_pref: Literal["en", "zh", "fr", "es", "ru"]


class UpdateProfileRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)


# ponytail: in-process rate limiter; move to Redis if multi-worker.
_name_change_log: dict[uuid.UUID, list[float]] = {}
_NAME_CHANGE_LIMIT = 3
_NAME_CHANGE_WINDOW_S = 300  # 5 minutes

_email_change_log: dict[uuid.UUID, list[float]] = {}
_EMAIL_CHANGE_LIMIT = 1
_EMAIL_CHANGE_WINDOW_S = 600  # 10 minutes

# ponytail: in-process rate limiter; move to Redis if multi-worker.
_login_attempts: dict[str, list[float]] = {}
_LOGIN_LIMIT = 10
_LOGIN_WINDOW_S = 60


def _check_login_rate(ip: str | None) -> None:
    """Raise 429 if *ip* has exceeded the login-attempt limit."""
    if not ip:
        return  # can't rate-limit without an IP
    now = time.monotonic()
    if ip in _login_attempts:
        _login_attempts[ip] = [t for t in _login_attempts[ip] if now - t < _LOGIN_WINDOW_S]
        if len(_login_attempts[ip]) >= _LOGIN_LIMIT:
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail="rate_limit")
    else:
        _login_attempts[ip] = []
    _login_attempts[ip].append(now)


class UpdateEmailRequest(BaseModel):
    email: EmailStr


class EmailChangeRequest(BaseModel):
    email: EmailStr
    # Re-auth: the current password must be re-entered to change the email.
    current_password: str = Field(min_length=1, max_length=200)


class EmailChangeResponse(BaseModel):
    status: str
    email: EmailStr
    email_sent: bool


class EmailVerifyRequest(BaseModel):
    token: str = Field(min_length=1, max_length=2000)


class EmailVerifyResponse(BaseModel):
    status: str
    email: EmailStr


class GoogleLinkStartRequest(BaseModel):
    # Step-up: the current password must be re-entered to authorize linking.
    current_password: str = Field(min_length=1, max_length=200)


class GoogleLinkStartResponse(BaseModel):
    # Short-lived, password-proven token the popup hands to /google/login.
    token: str


class GoogleUnlinkRequest(BaseModel):
    # Step-up: re-enter the current password to authorize unlinking.
    current_password: str = Field(min_length=1, max_length=200)


async def _user_out(db: AsyncSession, user: User) -> UserOut:
    admin_emails = get_settings().admin_email_set
    google_linked, has_password = await service.user_auth_status(db, user.id)
    # Lazy backfill: existing users get their avatar color on first /me.
    if user.profile and not user.profile.avatar_color:
        user.profile.avatar_color = service._avatar_color(user.email)
        await db.flush()
    return UserOut.from_user(
        user,
        google_linked=google_linked,
        has_password=has_password,
        is_admin=bool(admin_emails) and user.email.lower() in admin_emails,
    )


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return request.client.host if request.client else None


def _cookie_domain_for(request: Request | None) -> str | None:
    """Use COOKIE_DOMAIN only when the request host actually belongs under it.

    Otherwise fall back to a host-only cookie — needed when Google OAuth
    callbacks on `localhost` while COOKIE_DOMAIN is `.sonae.localhost`.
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
    _check_login_rate(_client_ip(request))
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
    return await _user_out(db, user)


@router.post("/login", response_model=UserOut)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    _check_login_rate(_client_ip(request))
    user = await service.authenticate(db, payload.email, payload.password)
    if user is None:
        # Deliberately generic -- don't reveal whether the email exists.
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials")
    token, _ = await service.create_session(
        db, user.id, request.headers.get("user-agent"), _client_ip(request)
    )
    await db.commit()
    _set_session_cookie(response, token, request)
    return await _user_out(db, user)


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
async def me(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    return await _user_out(db, user)


@router.patch("/units", response_model=UserOut)
async def update_units(
    payload: UnitsRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    if user.profile is None:
        user.profile = Profile(display_name=service.generate_display_name())
        db.add(user.profile)
    user.profile.units_pref = payload.units_pref
    await db.commit()
    await db.refresh(user)
    return await _user_out(db, user)


@router.patch("/language", response_model=UserOut)
async def update_language(
    payload: LanguageRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    if user.profile is None:
        user.profile = Profile(display_name=service.generate_display_name())
        db.add(user.profile)
    user.profile.language_pref = payload.language_pref
    await db.commit()
    await db.refresh(user)
    return await _user_out(db, user)


@router.patch("/profile", response_model=UserOut)
async def update_profile(
    payload: UpdateProfileRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    now = time.time()
    if user.id in _name_change_log:
        _name_change_log[user.id] = [
            t for t in _name_change_log[user.id] if now - t < _NAME_CHANGE_WINDOW_S
        ]
        if len(_name_change_log[user.id]) >= _NAME_CHANGE_LIMIT:
            raise HTTPException(status_code=429, detail="too_many_name_changes")
    else:
        _name_change_log[user.id] = []
    _name_change_log[user.id].append(now)

    if user.profile is None:
        user.profile = Profile(display_name=payload.display_name)
        db.add(user.profile)
    else:
        user.profile.display_name = payload.display_name
    await db.commit()
    await db.refresh(user)
    return await _user_out(db, user)


@router.post("/password", response_model=UserOut)
async def set_password(
    payload: PasswordRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    try:
        await service.set_or_update_password(
            db, user, payload.password, payload.current_password
        )
    except service.PasswordError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail=exc.code
        ) from exc
    await db.commit()
    return await _user_out(db, user)


_EMAIL_CHANGE_STATUS = {
    "google_linked": status.HTTP_409_CONFLICT,
    "email_taken": status.HTTP_409_CONFLICT,
    "invalid_credentials": status.HTTP_401_UNAUTHORIZED,
    "password_required": status.HTTP_400_BAD_REQUEST,
    "unchanged": status.HTTP_400_BAD_REQUEST,
}


@router.patch("/email", response_model=EmailChangeResponse)
async def start_email_change(
    payload: UpdateEmailRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> EmailChangeResponse:
    """Start an email change (no password re-auth, session is enough).
    Rate-limited to 1 per 10 minutes. Sends a verification link."""
    now = time.time()
    if user.id in _email_change_log:
        _email_change_log[user.id] = [
            t for t in _email_change_log[user.id] if now - t < _EMAIL_CHANGE_WINDOW_S
        ]
        if len(_email_change_log[user.id]) >= _EMAIL_CHANGE_LIMIT:
            raise HTTPException(status_code=429, detail="too_many_email_changes")
    else:
        _email_change_log[user.id] = []
    _email_change_log[user.id].append(now)

    new_email = payload.email.lower().strip()
    existing = await service.get_user_by_email(db, new_email)
    if existing and existing.id != user.id:
        raise HTTPException(status_code=409, detail="email_taken")
    if new_email == user.email.lower():
        raise HTTPException(status_code=400, detail="unchanged")

    lang = getattr(request.state, "language", "en")
    token = _sign_email_change(str(user.id), new_email)
    verify_url = f"{_app_url(request)}/verify-email?token={token}"
    sent = await mailer.send_mail(
        to=new_email,
        subject=email_strings(lang)["subject"],
        html=_email_change_html(verify_url, new_email, lang=lang),
        text=_email_change_text(verify_url, new_email, lang=lang),
    )
    await mailer.send_mail(
        to=user.email,
        subject=email_strings(lang)["notice_subject"],
        html=_email_change_notice_html(new_email, lang=lang),
        text=_email_change_notice_text(new_email, lang=lang),
    )
    return EmailChangeResponse(status="verification_sent", email=new_email, email_sent=sent)


@router.post("/email", response_model=EmailChangeResponse)
async def change_email(
    payload: EmailChangeRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> EmailChangeResponse:
    """Start an email change: validate + re-auth, then email a confirmation
    link to the *new* address. The change only lands once the link is clicked
    (`/auth/email/verify`). Nothing is mutated here."""
    try:
        new_email = await service.validate_email_change(
            db, user, payload.email, payload.current_password
        )
    except service.EmailChangeError as exc:
        raise HTTPException(
            status_code=_EMAIL_CHANGE_STATUS.get(exc.code, status.HTTP_400_BAD_REQUEST),
            detail=exc.code,
        ) from exc

    lang = getattr(request.state, "language", "en")
    token = _sign_email_change(str(user.id), new_email)
    verify_url = f"{_app_url(request)}/verify-email?token={token}"
    sent = await mailer.send_mail(
        to=new_email,
        subject=email_strings(lang)["subject"],
        html=_email_change_html(verify_url, new_email, lang=lang),
        text=_email_change_text(verify_url, new_email, lang=lang),
    )
    # Best-effort heads-up to the current address (security hygiene). Never let
    # its failure affect the response.
    await mailer.send_mail(
        to=user.email,
        subject=email_strings(lang)["notice_subject"],
        html=_email_change_notice_html(new_email, lang=lang),
        text=_email_change_notice_text(new_email, lang=lang),
    )
    return EmailChangeResponse(status="verification_sent", email=new_email, email_sent=sent)


@router.post("/email/verify", response_model=EmailVerifyResponse)
async def verify_email_change(
    payload: EmailVerifyRequest,
    db: AsyncSession = Depends(get_db),
) -> EmailVerifyResponse:
    """Redeem an email-change confirmation link. No session required -- the
    signed token authenticates the request (it may be opened on any device)."""
    verified = _verify_email_change(payload.token)
    if verified is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_token")
    user_id, new_email = verified
    try:
        user = await service.get_user_by_id(db, uuid.UUID(user_id))
    except ValueError:
        user = None
    if user is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid_token")
    try:
        await service.apply_email_change(db, user, new_email)
    except service.EmailChangeError as exc:
        raise HTTPException(
            status_code=_EMAIL_CHANGE_STATUS.get(exc.code, status.HTTP_400_BAD_REQUEST),
            detail=exc.code,
        ) from exc
    await db.commit()
    return EmailVerifyResponse(status="ok", email=new_email)


@router.post("/google/link/start", response_model=GoogleLinkStartResponse)
async def google_link_start(
    payload: GoogleLinkStartRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> GoogleLinkStartResponse:
    """Step-up gate for linking Google: verify the current password, then mint a
    short-lived signed token the popup passes to /google/login. Linking only
    happens with such a token (auto-minting from the bare session was removed),
    so a hijacked open session alone can't attach a Google identity."""
    if not await service.user_has_password(db, user.id):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="password_required")
    if not await service.verify_current_password(db, user, payload.current_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="invalid_credentials")
    return GoogleLinkStartResponse(token=_sign_link_intent(str(user.id)))


@router.post("/google/unlink", response_model=UserOut)
async def unlink_google(
    payload: GoogleUnlinkRequest,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    try:
        await service.unlink_google_from_user(db, user, payload.current_password)
    except service.GoogleLinkError as exc:
        status_code = (
            status.HTTP_401_UNAUTHORIZED
            if exc.code == "invalid_credentials"
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=status_code, detail=exc.code) from exc
    await db.commit()
    return await _user_out(db, user)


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


def _oauth_redirect_uri(request: Request) -> str:
    """Derive the OAuth redirect URI from the request for localhost dev so it
    works on any port without config changes; fall back to the configured value
    for production (where Google requires pre-registered HTTPS URIs).

    Google only permits http for plain ``localhost`` (not ``*.localhost``
    subdomains), so rewrite any subdomain variant to ``localhost``. """
    origin = _request_origin(request)
    host = (urlparse(origin).hostname or "").lower()
    if host in ("localhost", "127.0.0.1", "::1"):
        return f"{origin}/api/auth/google/callback"
    if host.endswith(".localhost"):
        port = f":{urlparse(origin).port}" if urlparse(origin).port else ""
        return f"{urlparse(origin).scheme}://localhost{port}/api/auth/google/callback"
    return settings.google_redirect_uri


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


def _app_host() -> str:
    """Hostname of the app's own public origin (APP_BASE_URL or the OAuth-derived
    origin) — allowed as a return target alongside localhost."""
    return (urlparse(settings.app_base_url or _app_base_url()).hostname or "").lower()


def _safe_return_to(candidate: str | None, fallback: str) -> str:
    """Allow only localhost / *.localhost / the app's own host as return URLs
    (optional path, no open redirect)."""
    if not candidate:
        return fallback
    try:
        parsed = urlparse(candidate)
        host = (parsed.hostname or "").lower()
        if parsed.scheme not in ("http", "https") or not host:
            return fallback
        app_host = _app_host()
        allowed = (
            host in ("localhost", "127.0.0.1")
            or host.endswith(".localhost")
            or (bool(app_host) and (host == app_host or host.endswith("." + app_host)))
        )
        if not allowed:
            return fallback
        path = parsed.path or ""
        if path and (not path.startswith("/") or "//" in path):
            return fallback
        base = f"{parsed.scheme}://{parsed.netloc}"
        return f"{base}{path}" if path else base
    except Exception:  # noqa: BLE001
        return fallback


def _oauth_error_url(return_to: str, code: str) -> str:
    """Send OAuth failures back to the return path when it's a page that handles
    the `error` query itself (/account, or the popup finisher /oauth/callback);
    otherwise fall back to /login."""
    parsed = urlparse(return_to)
    path = (parsed.path or "").rstrip("/")
    if path.endswith("/account") or path.endswith("/oauth/callback"):
        sep = "&" if parsed.query else "?"
        return f"{return_to}{sep}error={code}"
    origin = f"{parsed.scheme}://{parsed.netloc}"
    return f"{origin}/login?error={code}"


def _oauth_success_url(return_to: str) -> str:
    parsed = urlparse(return_to)
    if parsed.path and parsed.path not in ("", "/"):
        return return_to
    return f"{return_to.rstrip('/')}/"


def _oauth_ticket_secret() -> bytes:
    raw = settings.google_client_secret or settings.google_client_id
    if not raw:
        raise RuntimeError("Google OAuth not configured (missing client_secret and client_id)")
    return raw.encode("utf-8")


def _sign_oauth_ticket(session_token: str, return_to: str) -> str:
    exp = str(int(time.time()) + 120)
    payload = f"{exp}\n{session_token}\n{return_to}"
    body = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def _verify_oauth_ticket(ticket: str) -> tuple[str, str] | None:
    try:
        body, sig = ticket.rsplit(".", 1)
        pad = "=" * (-len(body) % 4)
        payload = base64.urlsafe_b64decode(body + pad).decode("utf-8")
        exp_s, session_token, return_to = payload.split("\n", 2)
        if int(exp_s) < int(time.time()):
            return None
        expected = hmac.new(
            _oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, sig):
            return None
        return session_token, return_to
    except (ValueError, TypeError):
        return None


def _sign_link_intent(user_id: str) -> str:
    exp = str(int(time.time()) + 600)
    payload = f"{exp}.{user_id}"
    sig = hmac.new(_oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def _verify_link_intent(ticket: str | None) -> str | None:
    if not ticket:
        return None
    try:
        exp_s, user_id, sig = ticket.rsplit(".", 2)
        if int(exp_s) < int(time.time()):
            return None
        payload = f"{exp_s}.{user_id}"
        expected = hmac.new(
            _oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, sig):
            return None
        return user_id
    except (ValueError, TypeError):
        return None


def _app_url(request: Request) -> str:
    """Public origin of the app (where /verify-email lives). Prefer an explicit
    APP_BASE_URL; otherwise derive it from the OAuth redirect (both point at the
    frontend), which is correct for localhost dev and prod alike."""
    return (settings.app_base_url or _app_base_url()).rstrip("/")


def _sign_email_change(user_id: str, new_email: str) -> str:
    exp = str(int(time.time()) + settings.email_change_ttl_minutes * 60)
    payload = f"{exp}\n{user_id}\n{new_email}"
    body = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(_oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def _verify_email_change(ticket: str) -> tuple[str, str] | None:
    try:
        body, sig = ticket.rsplit(".", 1)
        pad = "=" * (-len(body) % 4)
        payload = base64.urlsafe_b64decode(body + pad).decode("utf-8")
        exp_s, user_id, new_email = payload.split("\n", 2)
        if int(exp_s) < int(time.time()):
            return None
        expected = hmac.new(
            _oauth_ticket_secret(), payload.encode("utf-8"), hashlib.sha256
        ).hexdigest()
        if not hmac.compare_digest(expected, sig):
            return None
        return user_id, new_email
    except (ValueError, TypeError):
        return None


def _email_change_text(verify_url: str, new_email: str, *, lang: str = "en") -> str:
    t = email_strings(lang)
    return t["text"].format(url=verify_url, new_email=new_email)


def _email_change_html(verify_url: str, new_email: str, *, lang: str = "en") -> str:
    t = email_strings(lang)
    hours = settings.email_change_ttl_minutes // 60
    return f"""\
<div style="font-family:Inter,Arial,sans-serif;color:#181d26;line-height:1.5">
  <h2 style="font-weight:500;margin:0 0 12px">{t['html_intro']}</h2>
  <p style="margin:0 0 16px;color:#333840">
    {t['html_intro'].format(new_email=new_email)}
  </p>
  <p style="margin:0 0 20px">
    <a href="{verify_url}"
       style="display:inline-block;background:#181d26;color:#fff;text-decoration:none;
              padding:10px 18px;border-radius:12px;font-size:14px">{t['html_button']}</a>
  </p>
  <p style="margin:0 0 8px;color:#6b7280;font-size:13px">
    {t['html_validity'].format(hours=hours)}
  </p>
  <p style="margin:0;color:#9297a0;font-size:12px;word-break:break-all">{verify_url}</p>
</div>"""


def _email_change_notice_text(new_email: str, *, lang: str = "en") -> str:
    t = email_strings(lang)
    return t["notice_text"].format(new_email=new_email)


def _email_change_notice_html(new_email: str, *, lang: str = "en") -> str:
    t = email_strings(lang)
    return f"""\
<div style="font-family:Inter,Arial,sans-serif;color:#181d26;line-height:1.5">
  <h2 style="font-weight:500;margin:0 0 12px">{t['notice_html_title']}</h2>
  <p style="margin:0 0 16px;color:#333840">
    {t['notice_text'].format(new_email=new_email)}
  </p>
  <p style="margin:0;color:#6b7280;font-size:13px">
    If this wasn't you, your account is unchanged &mdash; we recommend changing
    your password.
  </p>
</div>"""


@router.get("/google/login")
async def google_login(
    request: Request,
    db: AsyncSession = Depends(get_db),
    return_to: str | None = None,
    link: str | None = None,
) -> RedirectResponse:
    if not google.is_configured():
        raise HTTPException(status_code=503, detail="google_oauth_not_configured")

    redirect_uri = _oauth_redirect_uri(request)
    callback_origin = redirect_uri.removesuffix("/api/auth/google/callback")
    # Linking requires an explicit, password step-up'd token from
    # /google/link/start (carried through the localhost bounce as `link`). We no
    # longer auto-mint a link-intent from the bare session -- a live session
    # alone must not be able to attach a Google identity.
    link_ticket = link

    # Google forces http redirects onto plain `localhost`, but the app is often
    # opened on app.*.localhost. Bounce the login start onto the callback host
    # so the CSRF state cookie is set where the callback will read it.
    # Compare via X-Forwarded-Host when present — Vite's proxy used to rewrite
    # Host to `backend:8000`, which caused a redirect loop on localhost.
    if not _same_public_host(request, callback_origin):
        ret = _safe_return_to(return_to or _request_origin(request), callback_origin)
        params: dict[str, str] = {"return_to": ret}
        if link_ticket:
            params["link"] = link_ticket
        return RedirectResponse(f"{callback_origin}/api/auth/google/login?{urlencode(params)}")

    state = secrets.token_urlsafe(24)
    response = RedirectResponse(google.authorize_url(state, redirect_uri))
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
    if link_ticket:
        response.set_cookie(
            "g_oauth_link",
            link_ticket,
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
        response = RedirectResponse(_oauth_error_url(return_to, code_name))
        response.delete_cookie("g_oauth_state", domain=None, path="/")
        response.delete_cookie("g_oauth_return", domain=None, path="/")
        response.delete_cookie("g_oauth_link", domain=None, path="/")
        return response

    if error or not code or not state:
        return _fail("google")
    if state != request.cookies.get("g_oauth_state"):
        return _fail("google_state")

    # Derive the redirect URI the same way /google/login did so the token
    # exchange matches (Google requires the same redirect_uri in both calls).
    redirect_uri = _oauth_redirect_uri(request)

    try:
        token = await google.exchange_code(code, redirect_uri)
        userinfo = await google.fetch_userinfo(token["access_token"])
    except Exception:  # noqa: BLE001 -- any provider error -> friendly redirect
        logger.exception("Google OAuth exchange failed")
        return _fail("google")

    email = userinfo.get("email")
    # Only link/create on a Google-verified email -- prevents attaching a Google
    # login to someone else's existing (password) account.
    if not email or not userinfo.get("email_verified"):
        return _fail("google_email")

    subject = userinfo["sub"]
    picture_url = userinfo.get("picture") or None
    # Download Google's picture once — don't hotlink their CDN forever.
    avatar_bytes: bytes | None = None
    avatar_ct: str | None = None
    if picture_url:
        try:
            async with httpx.AsyncClient(timeout=10) as pic_client:
                r = await pic_client.get(picture_url)
                if r.status_code == 200 and r.headers.get("content-type", "").startswith("image/"):
                    avatar_bytes = r.content
                    avatar_ct = r.headers["content-type"]
        except Exception:
            pass  # soft-fail; profile falls back to colored initial
    existing_session = request.cookies.get(settings.session_cookie_name)
    link_cookie = request.cookies.get("g_oauth_link")

    if link_cookie:
        # LINK path -- attaching Google to an existing account. Requires a valid,
        # password step-up'd token (minted by /google/link/start); a bare
        # session is not enough. Adopts Google's verified email as the account
        # email (`link_google_to_user`); fails with email_taken if another user
        # already owns that address.
        link_user_id = _verify_link_intent(link_cookie)
        link_user = None
        if link_user_id is not None:
            try:
                link_user = await service.get_user_by_id(db, uuid.UUID(link_user_id))
            except ValueError:
                link_user = None
        if link_user is None:
            return _fail("link_expired")
        try:
            await service.link_google_to_user(
                db, link_user, subject, email,
                avatar_data=avatar_bytes, avatar_content_type=avatar_ct,
            )
        except service.GoogleLinkError as exc:
            return _fail(exc.code)
        # Keep the caller signed in: reuse their session if it's the same user,
        # otherwise mint one (the session cookie may not have crossed the bounce).
        current = await service.get_user_for_token(db, existing_session)
        if current is not None and current.id == link_user.id:
            session_token = existing_session
        else:
            session_token, _ = await service.create_session(
                db, link_user.id, request.headers.get("user-agent"), _client_ip(request)
            )
    else:
        # SIGN-IN path (Google verified the email; upsert links same-email).
        user = await service.upsert_google_user(
            db, subject, email, userinfo.get("name"),
            avatar_data=avatar_bytes, avatar_content_type=avatar_ct,
        )
        session_token, _ = await service.create_session(
            db, user.id, request.headers.get("user-agent"), _client_ip(request)
        )
    await db.commit()

    success_url = _oauth_success_url(return_to)
    return_host = urlparse(return_to).netloc
    if return_host != urlparse(callback_origin).netloc:
        # Hand the session to the app host (cookie must be set on that host).
        ticket = _sign_oauth_ticket(session_token, success_url)
        finish_base = f"{urlparse(return_to).scheme}://{return_host}"
        response = RedirectResponse(f"{finish_base}/api/auth/google/finish?ticket={ticket}")
    else:
        response = RedirectResponse(success_url)
        _set_session_cookie(response, session_token, request)

    response.delete_cookie("g_oauth_state", domain=None, path="/")
    response.delete_cookie("g_oauth_return", domain=None, path="/")
    response.delete_cookie("g_oauth_link", domain=None, path="/")
    return response


@router.get("/google/finish")
async def google_finish(request: Request, ticket: str | None = None) -> RedirectResponse:
    """Redeem a one-time OAuth ticket and set the session cookie on this host."""
    origin = _request_origin(request)
    verified = _verify_oauth_ticket(ticket or "")
    if not verified:
        return RedirectResponse(f"{origin}/login?error=google")
    session_token, return_to = verified
    response = RedirectResponse(_oauth_success_url(return_to))
    _set_session_cookie(response, session_token, request)
    return response


# ── Avatar ────────────────────────────────────────────────────────────────


@router.get("/avatar")
async def get_avatar(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Response:
    """Serve the uploaded avatar image bytes (not Google's URL). 404 if none."""
    from sqlalchemy import select as _sel
    result = await db.execute(
        _sel(Profile)
        .options(undefer(Profile.avatar_data))
        .where(Profile.user_id == user.id)
    )
    profile = result.scalar_one_or_none()
    if not profile or not profile.avatar_data or not profile.avatar_content_type:
        raise HTTPException(status_code=404, detail="no_avatar")
    return Response(
        content=bytes(profile.avatar_data),
        media_type=profile.avatar_content_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.put("/avatar")
async def upload_avatar(
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    """Upload a profile picture (max 2 MB). Replaces any existing one."""
    if not user.profile:
        user.profile = Profile(display_name=service.generate_display_name())
        db.add(user.profile)
    data = await file.read()
    if len(data) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="avatar_too_large")
    content_type = file.content_type or "image/jpeg"
    if content_type not in ("image/jpeg", "image/png", "image/webp", "image/gif"):
        content_type = "image/jpeg"
    user.profile.avatar_data = data
    user.profile.avatar_content_type = content_type
    flag_modified(user.profile, "avatar_data")
    await db.commit()
    await db.refresh(user)
    return await _user_out(db, user)


@router.delete("/avatar")
async def delete_avatar(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UserOut:
    """Remove the uploaded avatar (Google picture is unaffected)."""
    if user.profile and user.profile.avatar_content_type is not None:
        user.profile.avatar_data = None
        user.profile.avatar_content_type = None
        flag_modified(user.profile, "avatar_data")
        await db.commit()
        await db.refresh(user)
    return await _user_out(db, user)
