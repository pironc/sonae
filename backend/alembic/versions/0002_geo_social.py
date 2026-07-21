"""geo + social foundation: PostGIS, routes, permissions, activities, follows, photos

All PostGIS/geometry lives here, isolated from the auth core in 0001. Written
as explicit SQL so the DDL Postgres runs is fully deterministic (no
GeoAlchemy2/Alembic event interplay to reason about).

Revision ID: 0002_geo_social
Revises: 0001_auth_foundation
Create Date: 2026-07-22
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0002_geo_social"
down_revision: Union[str, None] = "0001_auth_foundation"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS postgis")
    op.execute("CREATE TYPE permission_role AS ENUM ('owner', 'editor', 'viewer')")

    # Optional "home" location on the profile (geometry needs PostGIS -> here).
    op.execute("ALTER TABLE profiles ADD COLUMN home_point geometry(Point, 4326)")

    op.execute(
        """
        CREATE TABLE routes (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            public_hash varchar(12) NOT NULL,
            title varchar(200),
            path geometry(LineStringZ, 4326),
            distance_m double precision,
            elevation_gain_m double precision,
            meta jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE UNIQUE INDEX uq_routes_public_hash ON routes (public_hash)")
    op.execute("CREATE INDEX ix_routes_owner_id ON routes (owner_id)")
    op.execute("CREATE INDEX ix_routes_path_gist ON routes USING gist (path)")

    op.execute(
        """
        CREATE TABLE route_permissions (
            route_id uuid NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role permission_role NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (route_id, user_id)
        )
        """
    )

    op.execute(
        """
        CREATE TABLE activities (
            id uuid PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            route_id uuid REFERENCES routes(id) ON DELETE SET NULL,
            track geometry(LineStringZM, 4326),
            title varchar(200),
            started_at timestamptz,
            duration_s integer,
            meta jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX ix_activities_user_id ON activities (user_id)")
    # Feed: recent activities for a set of users, newest first.
    op.execute("CREATE INDEX ix_activities_user_created ON activities (user_id, created_at DESC)")
    op.execute("CREATE INDEX ix_activities_track_gist ON activities USING gist (track)")

    op.execute(
        """
        CREATE TABLE follows (
            follower_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            followee_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (follower_id, followee_id),
            CONSTRAINT ck_follow_not_self CHECK (follower_id <> followee_id)
        )
        """
    )

    op.execute(
        """
        CREATE TABLE photos (
            id uuid PRIMARY KEY,
            owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            activity_id uuid REFERENCES activities(id) ON DELETE SET NULL,
            route_id uuid REFERENCES routes(id) ON DELETE SET NULL,
            object_key varchar(512) NOT NULL,
            content_type varchar(100),
            width integer,
            height integer,
            bytes integer,
            taken_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX ix_photos_owner_id ON photos (owner_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS photos")
    op.execute("DROP TABLE IF EXISTS follows")
    op.execute("DROP TABLE IF EXISTS activities")
    op.execute("DROP TABLE IF EXISTS route_permissions")
    op.execute("DROP TABLE IF EXISTS routes")
    op.execute("ALTER TABLE profiles DROP COLUMN IF EXISTS home_point")
    op.execute("DROP TYPE IF EXISTS permission_role")
    # PostGIS extension intentionally left in place (may be shared).
