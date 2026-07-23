"""Bake MapTiler static-map thumbnails onto routes.

Revision ID: 0004_route_thumbnail
Revises: 0003_route_visibility
Create Date: 2026-07-23
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0004_route_thumbnail"
down_revision: Union[str, None] = "0003_route_visibility"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE routes ADD COLUMN thumbnail BYTEA")
    op.execute(
        "ALTER TABLE routes ADD COLUMN thumbnail_content_type VARCHAR(64)"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE routes DROP COLUMN IF EXISTS thumbnail_content_type")
    op.execute("ALTER TABLE routes DROP COLUMN IF EXISTS thumbnail")
