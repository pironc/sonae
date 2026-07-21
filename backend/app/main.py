from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.router import router as auth_router
from app.config import get_settings
from app.routers.routes import router

settings = get_settings()

app = FastAPI(title="Talos", description="Mountain route planner API")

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
