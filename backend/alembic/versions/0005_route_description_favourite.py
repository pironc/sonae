"""Add route description + favourite flag.

Revision ID: 0005_route_description_favourite
Revises: 0004_route_thumbnail
Create Date: 2026-07-23
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0005_route_description_favourite"
down_revision: Union[str, None] = "0004_route_thumbnail"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TABLE routes ADD COLUMN description TEXT")
    op.execute(
        "ALTER TABLE routes ADD COLUMN is_favourite BOOLEAN "
        "NOT NULL DEFAULT false"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE routes DROP COLUMN IF EXISTS is_favourite")
    op.execute("ALTER TABLE routes DROP COLUMN IF EXISTS description")
