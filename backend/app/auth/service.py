"""Auth data operations: users, password identities, and sessions.

Kept separate from the router so the same logic is reusable by the coming
Google-OAuth flow (which will add a `google` AuthIdentity to a possibly
pre-existing user -- the account-linking path).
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


def generate_display_name() -> str:
    """A friendly default handle (e.g. "Alpine Marmot 482") for users who sign up
    without choosing a name -- they can change it later on the account page."""
    return (
        f"{random.choice(_NAME_ADJECTIVES)} "
        f"{random.choice(_NAME_ANIMALS)} {random.randint(100, 999)}"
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
    user.profile = Profile(display_name=display_name or generate_display_name())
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


async def upsert_google_user(
    db: AsyncSession, subject: str, email: str, name: str | None = None
) -> User:
    """Resolve a Google login to a user -- the account-linking path.

    If we've seen this Google `sub` before, return its user. Otherwise link the
    Google identity to an existing account with the same email (the caller must
    have confirmed the Google email is verified), or create a new user.
    """
    email = normalize_email(email)

    identity = await get_google_identity(db, subject)
    if identity is not None:
        return await get_user_by_id(db, identity.user_id)

    user = await get_user_by_email(db, email)
    if user is None:
        user = User(email=email)
        user.profile = Profile(display_name=name or generate_display_name())
        db.add(user)
        await db.flush()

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
