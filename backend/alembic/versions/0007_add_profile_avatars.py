"""Add avatar upload + color columns to profiles.

Revision ID: 0007_add_profile_avatars
Revises: 0006_add_visitor_tracking
Create Date: 2026-07-27
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0007_add_profile_avatars"
down_revision: Union[str, None] = "0006_add_visitor_tracking"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE profiles ADD COLUMN avatar_data BYTEA")
    op.execute("ALTER TABLE profiles ADD COLUMN avatar_content_type VARCHAR(64)")
    op.execute("ALTER TABLE profiles ADD COLUMN avatar_color VARCHAR(24)")
    # Backfill existing profiles with a deterministic hsl() from their user's email.
    op.execute(
        "UPDATE profiles SET avatar_color = "
        "CASE "
        "  WHEN users.email IS NOT NULL THEN "
        "    'hsl(' || ("
        "      ('x' || substr(md5(users.email), 1, 8))::bit(32)::bigint % 360"
        "    )::text || ' 45% 65%)' "
        "  ELSE 'hsl(210 45% 65%)' "
        "END "
        "FROM users WHERE profiles.user_id = users.id AND profiles.avatar_color IS NULL"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE profiles DROP COLUMN IF EXISTS avatar_color")
    op.execute("ALTER TABLE profiles DROP COLUMN IF EXISTS avatar_content_type")
    op.execute("ALTER TABLE profiles DROP COLUMN IF EXISTS avatar_data")
