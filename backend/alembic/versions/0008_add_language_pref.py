"""Add language_pref column to profiles.

Revision ID: 0008_add_language_pref
Revises: 0007_add_profile_avatars
Create Date: 2026-07-30
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0008_add_language_pref"
down_revision: Union[str, None] = "0007_add_profile_avatars"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE profiles ADD COLUMN language_pref VARCHAR(8) NOT NULL DEFAULT 'en'"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE profiles DROP COLUMN IF EXISTS language_pref")
