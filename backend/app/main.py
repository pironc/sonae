from __future__ import annotations

import asyncio
import logging

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth.router import router as auth_router
from app.config import get_settings
from app.db.session import AsyncSessionLocal
from app.i18n import SUPPORTED_LANGS
from app.routers.admin import router as admin_router
from app.routers.gear import router as gear_router
from app.routers.routes import router
from app.routers.saved_routes import router as saved_routes_router

settings = get_settings()


class VisitorMiddleware:
    """Upsert anonymous visitor on every request (IP, country, first/last seen, count)."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            ip = self._client_ip(scope)
            if ip:
                asyncio.create_task(self._track(ip))
        await self.app(scope, receive, send)

    @staticmethod
    def _client_ip(scope: Scope) -> str | None:
        for header, value in scope.get("headers", []):
            if header == b"x-forwarded-for":
                ip = value.decode("latin-1").split(",")[0].strip()[:64]
                if VisitorMiddleware._is_private(ip):
                    return None
                return ip
        client = scope.get("client")
        if client:
            return client[0]
        return None

    @staticmethod
    def _is_private(ip: str) -> bool:
        return ip.startswith(("127.", "10.", "192.168.", "172.16.", "172.17.",
                              "172.18.", "172.19.", "172.20.", "172.21.", "172.22.",
                              "172.23.", "172.24.", "172.25.", "172.26.", "172.27.",
                              "172.28.", "172.29.", "172.30.", "172.31.",
                              "::1", "fc", "fd"))

    @staticmethod
    async def _resolve_country(ip: str) -> str | None:
        try:
            async with httpx.AsyncClient(timeout=3) as client:
                r = await client.get(f"http://ip-api.com/json/{ip}?fields=country")
                if r.status_code == 200:
                    return (r.json().get("country") or None)
        except Exception:
            pass
        return None

    @staticmethod
    async def _track(ip: str) -> None:
        try:
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    text("SELECT 1 FROM visitors WHERE ip = :ip"), {"ip": ip}
                )
                is_new = result.scalar() is None
                if is_new:
                    country = await VisitorMiddleware._resolve_country(ip)
                    await db.execute(
                        text("INSERT INTO visitors (ip, country) VALUES (:ip, :country)"),
                        {"ip": ip, "country": country},
                    )
                else:
                    await db.execute(
                        text(
                            "UPDATE visitors SET last_seen = now(), "
                            "visit_count = visit_count + 1 WHERE ip = :ip"
                        ),
                        {"ip": ip},
                    )
                await db.commit()
        except Exception:
            logger = logging.getLogger(__name__)
            logger.warning("visitor track failed for %s", ip, exc_info=True)


app = FastAPI(title="Sonae", description="Mountain route planner API")

app.add_middleware(VisitorMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router, prefix="/api")
app.include_router(auth_router, prefix="/api")
app.include_router(saved_routes_router, prefix="/api")
app.include_router(admin_router, prefix="/api")
app.include_router(gear_router, prefix="/api")

@app.middleware("http")
async def locale_middleware(request: Request, call_next):
    accept = request.headers.get("Accept-Language", "en")
    tag = accept.split(",")[0].split(";")[0].strip()
    primary = tag.split("-")[0].lower()[:8]
    request.state.language = primary if primary in SUPPORTED_LANGS else "en"
    return await call_next(request)
