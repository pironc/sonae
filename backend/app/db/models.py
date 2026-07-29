"""SQLAlchemy 2.0 ORM models for Sonae (Phase 1 foundation).

Design notes
------------
* `users` is a *lightweight identity* row; profile data lives 1:1 in `profiles`
  and login credentials in `auth_identities` (one row per method). That split
  is what makes account-linking clean: a password identity and a google
  identity can point at the same user.
* Sessions are server-side and opaque: only the SHA-256 hash of the cookie
  token is stored, never the token itself.
* `routes` is wired to the UI (save / list / load / delete / share via
  `routers/saved_routes.py`), with private / public / shared visibility live.
  `route_permissions` backs the sharing feature. The rest of the social
  foundation (`activities`, `follows`, `photos`) is schema-only until later
  phases.
"""

from __future__ import annotations

import enum
import uuid
from datetime import datetime

from geoalchemy2 import Geometry
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    Enum as SAEnum,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    desc,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.ids import uuid7
from app.db.session import Base


class AuthProvider(str, enum.Enum):
    password = "password"
    google = "google"


class PermissionRole(str, enum.Enum):
    owner = "owner"
    editor = "editor"
    viewer = "viewer"


class RouteVisibility(str, enum.Enum):
    private = "private"
    public = "public"
    shared = "shared"


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid7)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


def _updated() -> Mapped[datetime]:
    return mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = _pk()
    # Stored lowercased; case-insensitive uniqueness enforced in the service.
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True, nullable=False)
    username: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    profile: Mapped["Profile"] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan"
    )
    identities: Mapped[list["AuthIdentity"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )
    sessions: Mapped[list["Session"]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class Profile(Base):
    __tablename__ = "profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    display_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    bio: Mapped[str | None] = mapped_column(String(500), nullable=True)
    avatar_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    avatar_data: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True, nullable=True)
    avatar_content_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    avatar_color: Mapped[str | None] = mapped_column(String(24), nullable=True)
    units_pref: Mapped[str] = mapped_column(
        String(16), nullable=False, default="metric", server_default="metric"
    )
    language_pref: Mapped[str] = mapped_column(
        String(8), nullable=False, default="en", server_default="en"
    )
    # Optional "home" location -- a geospatial touch even on the profile.
    home_point = mapped_column(
        Geometry(geometry_type="POINT", srid=4326, spatial_index=False), nullable=True
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    user: Mapped["User"] = relationship(back_populates="profile")


class AuthIdentity(Base):
    __tablename__ = "auth_identities"
    __table_args__ = (
        # No two identities share a provider subject (google `sub`, or the
        # email for password identities)...
        UniqueConstraint("provider", "provider_subject", name="uq_identity_provider_subject"),
        # ...and a user has at most one identity per provider.
        UniqueConstraint("user_id", "provider", name="uq_identity_user_provider"),
    )

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    provider: Mapped[AuthProvider] = mapped_column(
        SAEnum(AuthProvider, name="auth_provider", create_type=False), nullable=False
    )
    # google: the OAuth `sub`; password: the account email (lowercased).
    provider_subject: Mapped[str] = mapped_column(String(320), nullable=False)
    # Only set for the password provider.
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # The email this identity is tied to (google's verified email, or the
    # account email for password) -- the join key for account-linking.
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    email_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()

    user: Mapped["User"] = relationship(back_populates="identities")


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # SHA-256 hex of the raw cookie token; the raw token never touches the DB.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(400), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = _created()
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), index=True, nullable=False
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped["User"] = relationship(back_populates="sessions")


# --------------------------------------------------------------------------
# Geospatial + social foundation (built now, wired to the UI in later phases)
# --------------------------------------------------------------------------


class Route(Base):
    __tablename__ = "routes"

    id: Mapped[uuid.UUID] = _pk()
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # Short, non-enumerable code for /r/{public_hash} share links (B-tree).
    public_hash: Mapped[str] = mapped_column(String(12), unique=True, index=True, nullable=False)
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # private (owner only) / public (anyone with the hash) / shared (owner +
    # route_permissions members).
    visibility: Mapped[RouteVisibility] = mapped_column(
        SAEnum(RouteVisibility, name="route_visibility", create_type=False),
        nullable=False,
        default=RouteVisibility.private,
        server_default="private",
    )
    is_favourite: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Planned line with elevation (Z). GiST index created explicitly in the
    # migration; distance predicates cast to ::geography for metres.
    path = mapped_column(
        Geometry(geometry_type="LINESTRINGZ", srid=4326, spatial_index=False), nullable=True
    )
    distance_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    elevation_gain_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Flexible cache: checkpoint timeline, weather snapshot, ChatTurn assessment.
    meta: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    # Baked My Routes card preview (MapTiler outdoor tiles + polyline, no waypoints).
    # Deferred so list/detail payloads don't pull tens of KB per row.
    thumbnail: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True, nullable=True)
    thumbnail_content_type: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class RoutePermission(Base):
    __tablename__ = "route_permissions"

    route_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("routes.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    role: Mapped[PermissionRole] = mapped_column(
        SAEnum(PermissionRole, name="permission_role", create_type=False), nullable=False
    )
    created_at: Mapped[datetime] = _created()


class Activity(Base):
    __tablename__ = "activities"
    # Feed query: recent activities for a set of users, newest first.
    __table_args__ = (Index("ix_activities_user_created", "user_id", desc("created_at")),)

    id: Mapped[uuid.UUID] = _pk()
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    # Keep the activity log even if the referenced route is deleted.
    route_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("routes.id", ondelete="SET NULL"), nullable=True
    )
    # Recorded track with elevation + time (M dimension).
    track = mapped_column(
        Geometry(geometry_type="LINESTRINGZM", srid=4326, spatial_index=False), nullable=True
    )
    title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_s: Mapped[int | None] = mapped_column(Integer, nullable=True)
    meta: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = _updated()


class Follow(Base):
    __tablename__ = "follows"
    __table_args__ = (CheckConstraint("follower_id <> followee_id", name="ck_follow_not_self"),)

    follower_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    followee_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = _created()


class Photo(Base):
    __tablename__ = "photos"

    id: Mapped[uuid.UUID] = _pk()
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )
    activity_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("activities.id", ondelete="SET NULL"), nullable=True
    )
    route_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("routes.id", ondelete="SET NULL"), nullable=True
    )
    # Object-storage key (S3/R2/MinIO); the bytes never live in Postgres.
    object_key: Mapped[str] = mapped_column(String(512), nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    bytes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    taken_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = _created()


class Visitor(Base):
    """Anonymous visitor tracking: unique IP, first/last request, hit count."""

    __tablename__ = "visitors"

    ip: Mapped[str] = mapped_column(String(64), primary_key=True)
    country: Mapped[str | None] = mapped_column(String(64), nullable=True)
    first_seen: Mapped[datetime] = _created()
    last_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    visit_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
