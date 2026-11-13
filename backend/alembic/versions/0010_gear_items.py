"""Add gear_items (user kit for the gear check).

Revision ID: 0010_gear_items
Revises: 0009_drop_social_tables
Create Date: 2026-11-13
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op

revision: str = "0010_gear_items"
down_revision: Union[str, None] = "0009_drop_social_tables"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE gear_items (
            id uuid PRIMARY KEY,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name varchar(120) NOT NULL,
            category varchar(32) NOT NULL DEFAULT 'other',
            brand varchar(80),
            weight_g integer,
            warmth integer,
            comfort_temp_c double precision,
            weather_protection varchar(16),
            notes varchar(500),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("CREATE INDEX ix_gear_items_user_id ON gear_items (user_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS gear_items")
