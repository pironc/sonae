"""Async SQLAlchemy engine, session factory, and FastAPI DB dependency.

The SQLAlchemy async pool is a real per-process connection pool -- the first
scaling lever for Postgres. For multi-process / multi-replica deployments a
PgBouncer tier can be slotted in front later (with asyncpg + transaction
pooling, set `statement_cache_size=0`); nothing here needs to change for that.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import get_settings

settings = get_settings()

engine = create_async_engine(
    settings.database_url,
    pool_pre_ping=True,  # transparently recycle connections dropped by the server
    pool_size=10,
    max_overflow=20,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    """Declarative base shared by every ORM model and by Alembic's metadata."""


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
