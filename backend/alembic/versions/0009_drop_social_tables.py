"""Drop the unused social tables: activities, follows, photos.

They were created schema-only in 0002 and never wired to any feature. No enum
types or sequences were created for them; their indexes go with the tables.
`downgrade()` recreates them exactly as 0002 defined them.

Revision ID: 0009_drop_social_tables
Revises: 0008_add_language_pref
Create Date: 2026-10-05
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0009_drop_social_tables"
down_revision: Union[str, None] = "0008_add_language_pref"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # photos references activities, so it goes first.
    op.execute("DROP TABLE IF EXISTS photos")
    op.execute("DROP TABLE IF EXISTS follows")
    op.execute("DROP TABLE IF EXISTS activities")


def downgrade() -> None:
    # Verbatim DDL from 0002_geo_social (PostGIS is still installed by 0002).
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
