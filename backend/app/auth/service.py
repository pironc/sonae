"""Auth data operations: users, password identities, and sessions.

Kept separate from the router so the same logic is reused by the Google-OAuth
flow (which adds a `google` AuthIdentity to a possibly pre-existing user -- the
account-linking path).
"""

from __future__ import annotations

import random
import uuid
from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.auth import security
from app.config import get_settings
from app.db.models import AuthIdentity, AuthProvider, Profile, Session as SessionModel, User

settings = get_settings()


def normalize_email(email: str) -> str:
    return email.strip().lower()


_NAME_ADJECTIVES = [
    "Alpine", "Swift", "Rugged", "Lofty", "Bold", "Quiet", "Wild", "Sunlit",
    "Misty", "Nimble", "Hardy", "Windswept", "Granite", "Amber", "Northern", "Lone",
]
_NAME_ANIMALS = [
    "Marmot", "Ibex", "Chamois", "Eagle", "Falcon", "Ptarmigan", "Pika", "Lynx",
    "Fox", "Griffon", "Hare", "Owl", "Raven", "Stag", "Wolf", "Bear",
]


def _avatar_color(seed: str) -> str:
    """Deterministic pastel hue from a string, stored once on the profile."""
    h = 0
    for ch in seed:
        h = ord(ch) + ((h << 5) - h)
    hue = abs(h) % 360
    return f"hsl({hue} 45% 65%)"


def generate_display_name() -> str:
    """A friendly default handle (e.g. "AlpineMarmot482") for users who sign up
    without choosing a name -- they can change it later on the account page."""
    return (
        f"{random.choice(_NAME_ADJECTIVES)}"
        f"{random.choice(_NAME_ANIMALS)}{random.randint(100, 999)}"
    )


async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
    result = await db.execute(
        select(User).options(selectinload(User.profile)).where(User.email == normalize_email(email))
    )
    return result.scalar_one_or_none()


async def get_user_by_id(db: AsyncSession, user_id: uuid.UUID) -> User | None:
    result = await db.execute(
        select(User).options(selectinload(User.profile)).where(User.id == user_id)
    )
    return result.scalar_one_or_none()


async def get_password_identity(db: AsyncSession, user_id: uuid.UUID) -> AuthIdentity | None:
    result = await db.execute(
        select(AuthIdentity).where(
            AuthIdentity.user_id == user_id, AuthIdentity.provider == AuthProvider.password
        )
    )
    return result.scalar_one_or_none()


async def create_user_with_password(
    db: AsyncSession, email: str, password: str, display_name: str | None = None
) -> User:
    email = normalize_email(email)
    user = User(email=email)
    user.profile = Profile(
        display_name=display_name or generate_display_name(),
        avatar_color=_avatar_color(email),
    )
    user.identities = [
        AuthIdentity(
            provider=AuthProvider.password,
            provider_subject=email,
            email=email,
            email_verified=False,
            password_hash=security.hash_password(password),
        )
    ]
    db.add(user)
    await db.flush()
    return user


async def authenticate(db: AsyncSession, email: str, password: str) -> User | None:
    user = await get_user_by_email(db, email)
    if user is None or not user.is_active:
        return None
    identity = await get_password_identity(db, user.id)
    if identity is None or not identity.password_hash:
        return None
    if not security.verify_password(identity.password_hash, password):
        return None
    if security.needs_rehash(identity.password_hash):
        identity.password_hash = security.hash_password(password)
    return user


async def create_session(
    db: AsyncSession,
    user_id: uuid.UUID,
    user_agent: str | None = None,
    ip: str | None = None,
) -> tuple[str, SessionModel]:
    token = security.generate_session_token()
    session = SessionModel(
        user_id=user_id,
        token_hash=security.hash_token(token),
        user_agent=(user_agent or "")[:400] or None,
        ip=ip,
        expires_at=datetime.now(timezone.utc) + timedelta(days=settings.session_ttl_days),
    )
    db.add(session)
    await db.flush()
    return token, session


async def get_user_for_token(db: AsyncSession, token: str | None) -> User | None:
    if not token:
        return None
    result = await db.execute(
        select(SessionModel).where(SessionModel.token_hash == security.hash_token(token))
    )
    session = result.scalar_one_or_none()
    if session is None or session.revoked_at is not None:
        return None
    if session.expires_at <= datetime.now(timezone.utc):
        return None
    return await get_user_by_id(db, session.user_id)


async def revoke_session(db: AsyncSession, token: str | None) -> None:
    if not token:
        return
    result = await db.execute(
        select(SessionModel).where(SessionModel.token_hash == security.hash_token(token))
    )
    session = result.scalar_one_or_none()
    if session is not None and session.revoked_at is None:
        session.revoked_at = datetime.now(timezone.utc)


async def get_google_identity(db: AsyncSession, subject: str) -> AuthIdentity | None:
    result = await db.execute(
        select(AuthIdentity).where(
            AuthIdentity.provider == AuthProvider.google,
            AuthIdentity.provider_subject == subject,
        )
    )
    return result.scalar_one_or_none()


async def user_has_google(db: AsyncSession, user_id: uuid.UUID) -> bool:
    result = await db.execute(
        select(AuthIdentity.id).where(
            AuthIdentity.user_id == user_id,
            AuthIdentity.provider == AuthProvider.google,
        ).limit(1)
    )
    return result.scalar_one_or_none() is not None


async def user_auth_status(db: AsyncSession, user_id: uuid.UUID) -> tuple[bool, bool]:
    """Single-query check: (google_linked, has_password)."""
    result = await db.execute(
        select(AuthIdentity.provider, AuthIdentity.password_hash).where(
            AuthIdentity.user_id == user_id
        )
    )
    has_google = False
    has_password = False
    for provider, pw_hash in result.all():
        if provider == AuthProvider.google:
            has_google = True
        elif provider == AuthProvider.password and pw_hash:
            has_password = True
    return has_google, has_password


async def user_has_password(db: AsyncSession, user_id: uuid.UUID) -> bool:
    identity = await get_password_identity(db, user_id)
    return identity is not None and bool(identity.password_hash)


async def verify_current_password(db: AsyncSession, user: User, password: str) -> bool:
    """Step-up check: does `password` match the user's stored password? False
    when the account has no password identity."""
    identity = await get_password_identity(db, user.id)
    if identity is None or not identity.password_hash:
        return False
    return security.verify_password(identity.password_hash, password)


class PasswordError(Exception):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


async def set_or_update_password(
    db: AsyncSession,
    user: User,
    password: str,
    current_password: str | None = None,
) -> None:
    """Set a password for an OAuth-only account, or change an existing one."""
    identity = await get_password_identity(db, user.id)
    if identity is None or not identity.password_hash:
        db.add(
            AuthIdentity(
                user_id=user.id,
                provider=AuthProvider.password,
                provider_subject=normalize_email(user.email),
                email=normalize_email(user.email),
                email_verified=False,
                password_hash=security.hash_password(password),
            )
        )
        await db.flush()
        return

    if not current_password or not security.verify_password(
        identity.password_hash, current_password
    ):
        raise PasswordError("invalid_credentials")
    identity.password_hash = security.hash_password(password)
    await db.flush()


class EmailChangeError(Exception):
    """Raised when a logged-in user cannot change their account email."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


async def validate_email_change(
    db: AsyncSession,
    user: User,
    new_email: str,
    current_password: str,
) -> str:
    """Check that `user` may change to `new_email`, without mutating anything.

    Returns the normalized new email on success. Raises `EmailChangeError`
    otherwise. Only permitted for accounts *without* a Google identity: a
    linked Google login pins the account to Google's verified address, so the
    user must unlink Google first. This rule is enforced here (not just in the
    UI) so a direct API call can't bypass it. Re-authentication with the
    current password is required; a non-Google account always has a password.
    """
    new_email = normalize_email(new_email)

    if await user_has_google(db, user.id):
        raise EmailChangeError("google_linked")

    identity = await get_password_identity(db, user.id)
    if identity is None or not identity.password_hash:
        # Shouldn't happen (no google + no password = unreachable account), but
        # guard so we never strand the account.
        raise EmailChangeError("password_required")
    if not current_password or not security.verify_password(
        identity.password_hash, current_password
    ):
        raise EmailChangeError("invalid_credentials")

    if new_email == normalize_email(user.email):
        raise EmailChangeError("unchanged")

    existing = await get_user_by_email(db, new_email)
    if existing is not None and existing.id != user.id:
        raise EmailChangeError("email_taken")

    return new_email


async def apply_email_change(db: AsyncSession, user: User, new_email: str) -> User:
    """Apply a previously-validated email change (called after link confirm).

    Re-checks the invariants because time has passed since validation: Google
    may have been linked, or the address claimed by someone else in between.
    """
    new_email = normalize_email(new_email)

    if await user_has_google(db, user.id):
        raise EmailChangeError("google_linked")

    existing = await get_user_by_email(db, new_email)
    if existing is not None and existing.id != user.id:
        raise EmailChangeError("email_taken")

    if new_email == normalize_email(user.email):
        return user  # Already applied (e.g. link clicked twice).

    user.email = new_email
    # Keep the password identity in sync: for the password provider the
    # `provider_subject` *is* the email (and carries a unique constraint).
    identity = await get_password_identity(db, user.id)
    if identity is not None:
        identity.email = new_email
        identity.provider_subject = new_email
        identity.email_verified = True
    await db.flush()
    return user


class GoogleLinkError(Exception):
    """Raised when a logged-in user cannot attach/detach a Google identity."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


async def link_google_to_user(
    db: AsyncSession,
    user: User,
    subject: str,
    email: str,
    *,
    avatar_data: bytes | None = None,
    avatar_content_type: str | None = None,
) -> User:
    """Attach a Google identity to the currently signed-in account.

    Adopts Google's verified email as the account email (and keeps the password
    identity's `provider_subject` in sync). That matches the Settings copy —
    once linked, the address is managed by Google and can't be edited until
    unlink. Safety: Google email must be verified (caller), linking is password
    step-up'd, a Google `sub` already on another user is `google_taken`, and a
    Google email already owned by another Sonae user is `email_taken`.
    """
    email = normalize_email(email)

    existing = await get_google_identity(db, subject)
    if existing is not None:
        if existing.user_id == user.id:
            return user
        raise GoogleLinkError("google_taken")

    if await user_has_google(db, user.id):
        return user

    if email != normalize_email(user.email):
        taken = await get_user_by_email(db, email)
        if taken is not None and taken.id != user.id:
            raise GoogleLinkError("email_taken")
        user.email = email
        identity_pw = await get_password_identity(db, user.id)
        if identity_pw is not None:
            identity_pw.email = email
            identity_pw.provider_subject = email
            identity_pw.email_verified = True

    if avatar_data and user.profile and not user.profile.avatar_content_type:
        user.profile.avatar_data = avatar_data
        user.profile.avatar_content_type = avatar_content_type

    db.add(
        AuthIdentity(
            user_id=user.id,
            provider=AuthProvider.google,
            provider_subject=subject,
            email=email,
            email_verified=True,
        )
    )
    await db.flush()
    return user


async def unlink_google_from_user(
    db: AsyncSession, user: User, current_password: str | None = None
) -> None:
    """Remove the Google identity. Requires a password so the account stays
    usable, AND (step-up) that the current password be re-entered correctly."""
    identity_pw = await get_password_identity(db, user.id)
    if identity_pw is None or not identity_pw.password_hash:
        raise GoogleLinkError("password_required")
    if not current_password or not security.verify_password(
        identity_pw.password_hash, current_password
    ):
        raise GoogleLinkError("invalid_credentials")
    result = await db.execute(
        select(AuthIdentity).where(
            AuthIdentity.user_id == user.id,
            AuthIdentity.provider == AuthProvider.google,
        )
    )
    identity = result.scalar_one_or_none()
    if identity is None:
        return
    await db.delete(identity)
    await db.flush()


async def upsert_google_user(
    db: AsyncSession, subject: str, email: str, name: str | None = None,
    *,
    avatar_data: bytes | None = None,
    avatar_content_type: str | None = None,
) -> User:
    """Resolve a Google login to a user -- the account-linking path.

    If we've seen this Google `sub` before, return its user. Otherwise link the
    Google identity to an existing account with the same email (the caller must
    have confirmed the Google email is verified), or create a new user.
    Google's profile picture is downloaded once and stored as avatar_data.
    """
    email = normalize_email(email)

    # "Has a picture?" checks read avatar_content_type, never avatar_data: that
    # column is deferred, and touching it unloaded in async raises MissingGreenlet
    # (a 500 on the Google callback). The two are always set/cleared together.
    identity = await get_google_identity(db, subject)
    if identity is not None:
        user = await get_user_by_id(db, identity.user_id)
        if avatar_data and user and user.profile and not user.profile.avatar_content_type:
            user.profile.avatar_data = avatar_data
            user.profile.avatar_content_type = avatar_content_type
        return user

    user = await get_user_by_email(db, email)
    if user is None:
        user = User(email=email)
        user.profile = Profile(
            display_name=name or generate_display_name(),
            avatar_data=avatar_data,
            avatar_content_type=avatar_content_type,
            avatar_color=_avatar_color(email),
        )
        db.add(user)
        await db.flush()
    elif avatar_data and user.profile and not user.profile.avatar_content_type:
        user.profile.avatar_data = avatar_data
        user.profile.avatar_content_type = avatar_content_type

    db.add(
        AuthIdentity(
            user_id=user.id,
            provider=AuthProvider.google,
            provider_subject=subject,
            email=email,
            email_verified=True,
        )
    )
    await db.flush()
    return user
