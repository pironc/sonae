"""Add visitor tracking table (anonymous IP + country + first/last seen + count).

Revision ID: 0006_add_visitor_tracking
Revises: 0005_route_description_favourite
Create Date: 2026-07-27
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0006_add_visitor_tracking"
down_revision: Union[str, None] = "0005_route_description_favourite"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        "CREATE TABLE visitors ("
        "  ip          VARCHAR(64) PRIMARY KEY,"
        "  country     VARCHAR(64),"
        "  first_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),"
        "  last_seen   TIMESTAMPTZ NOT NULL DEFAULT now(),"
        "  visit_count INTEGER NOT NULL DEFAULT 1"
        ")"
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS visitors")
