from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.router import router as auth_router
from app.config import get_settings
from app.routers.admin import router as admin_router
from app.routers.routes import router
from app.routers.saved_routes import router as saved_routes_router

settings = get_settings()

app = FastAPI(title="Sonae", description="Mountain route planner API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    # Cookies (the session) must be allowed to ride cross-origin requests; this
    # requires an explicit origin list (not "*"), which cors_origins already is.
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(router, prefix="/api")
app.include_router(auth_router, prefix="/api")
app.include_router(saved_routes_router, prefix="/api")
app.include_router(admin_router, prefix="/api")
