"""route visibility flag: private / public / shared

Adds the `visibility` enum column to `routes` so a saved route can be kept
private (default), made public via its hash, or shared with specific members
(via route_permissions). Written as explicit SQL to match 0002's style.

Revision ID: 0003_route_visibility
Revises: 0002_geo_social
Create Date: 2026-07-23
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0003_route_visibility"
down_revision: Union[str, None] = "0002_geo_social"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("CREATE TYPE route_visibility AS ENUM ('private', 'public', 'shared')")
    op.execute(
        "ALTER TABLE routes ADD COLUMN visibility route_visibility "
        "NOT NULL DEFAULT 'private'"
    )


def downgrade() -> None:
    op.execute("ALTER TABLE routes DROP COLUMN IF EXISTS visibility")
    op.execute("DROP TYPE IF EXISTS route_visibility")
