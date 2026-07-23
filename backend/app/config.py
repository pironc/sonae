from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Inference provider: "gemini" (default), "anthropic", "openai", or
    # "ollama" (local/LAN — enable Compose profile `ollama` for the bundled
    # containers).
    llm_provider: str = "gemini"

    ollama_base_url: str = "http://ollama:11434"
    ollama_model: str = "llama3.2:3b"

    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-opus-4-8"

    openai_api_key: str | None = None
    openai_model: str = "gpt-4o"

    # Google AI Studio key (not Vertex AI) -- free tier available, unlike
    # Anthropic/OpenAI which only give trial credits.
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-flash-latest"
    # Reasoning-token budget for planning/candidate-selection turns (deliberate).
    # 0 disables thinking everywhere; weather/analysis turns always use 0.
    gemini_thinking_budget: int = 4096

    # Routing provider: "valhalla" (default) or "ors".
    routing_provider: str = "valhalla"

    # FOSSGIS's free public Valhalla instance -- no signup/API key, and a
    # fair-use rate limit (1 call/user/sec, 100 calls/sec total) far more
    # generous than ORS's hosted free tier (40/min shared across ALL
    # visitors). client_id is sent as X-Client-Id purely as a courtesy so the
    # server operators can identify traffic -- not an auth credential. No
    # formal SLA/uptime guarantee though, since it's volunteer/donation-run.
    valhalla_base_url: str = "https://valhalla1.openstreetmap.de"
    valhalla_client_id: str = "talos-hiking-app"

    # Only used when ROUTING_PROVIDER=ors. Hosted by default -- global
    # coverage, no local OSM data or routing-graph build. Override to point
    # at a self-hosted instance instead (that image serves under a "/ors"
    # servlet context path the public hosted API doesn't have).
    ors_base_url: str = "https://api.openrouteservice.org"
    ors_api_key: str | None = None

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:8080"]

    # --- Database (Phase 1) ---
    # Async SQLAlchemy URL. Defaults to the `db` service in docker-compose;
    # override for a native local Postgres or a managed instance in prod.
    database_url: str = "postgresql+asyncpg://talos:talos@db:5432/talos"

    # --- Sessions / auth cookie ---
    # Opaque server-side sessions: the cookie carries a random token, only its
    # SHA-256 hash is stored in the `sessions` table (a DB leak can't be
    # replayed as a live session). DB-backed on purpose -- it keeps the app
    # tier stateless so it can scale horizontally behind the proxy.
    session_cookie_name: str = "talos_session"
    # Non-HttpOnly presence hint (value "1") set beside the session so the static
    # landing can choose "open the app" vs "go to /login" without a round-trip.
    # Not a credential -- the app gate always re-verifies the real session.
    auth_hint_cookie_name: str = "talos_auth"
    session_ttl_days: int = 30
    # Secure=True requires HTTPS -- keep False for localhost http dev, flip on
    # in prod. SameSite=lax is fine when the app and API share an origin
    # (app.domain.com + app.domain.com/api).
    cookie_secure: bool = False
    cookie_samesite: str = "lax"
    # Set to ".yourdomain.com" in prod so a login on the landing page is shared
    # with app.domain.com (cross-subdomain SSO). None => host-only cookie (dev).
    cookie_domain: str | None = None

    # --- Google OAuth (leave blank to disable; the sign-in button then 503s) ---
    google_client_id: str | None = None
    google_client_secret: str | None = None
    google_redirect_uri: str = "http://localhost:5173/api/auth/google/callback"

    # --- Transactional email (Brevo SMTP relay by default) ---
    # Used to send email-change confirmation links. When unconfigured, the
    # backend logs the link instead of sending (handy for local dev). Brevo:
    # host=smtp-relay.brevo.com, port=587, user=<SMTP login>, password=<SMTP key>,
    # from=<a verified sender in your Brevo account>.
    smtp_host: str = "smtp-relay.brevo.com"
    smtp_port: int = 587
    smtp_user: str | None = None
    # SMTP relay password. Brevo's SMTP password is the "SMTP key" (SMTP & API ->
    # SMTP tab) -- read from BREVO_API_KEY for convenience, or set SMTP_PASSWORD.
    smtp_password: str | None = None
    brevo_api_key: str | None = None
    # Sender address -- MUST be a verified sender/domain in your Brevo account
    # (the SMTP login is not a valid From:). Sends are skipped if unset.
    smtp_from: str | None = None
    smtp_from_name: str = "Talos"
    smtp_starttls: bool = True

    @property
    def smtp_secret(self) -> str | None:
        return self.smtp_password or self.brevo_api_key

    # Public origin of the app (where /verify-email lives) for links in emails.
    # Falls back to the origin derived from google_redirect_uri when unset.
    app_base_url: str | None = None
    # How long an email-change confirmation link stays valid.
    email_change_ttl_minutes: int = 120

    # MapTiler Cloud — same key as the frontend basemap. Used server-side to bake
    # My Routes card thumbnails by stitching outdoor-v2 raster tiles + drawing the
    # route line (Static Maps needs a paid plan; we deliberately avoid it).
    maptiler_api_key: str | None = None

    # Comma-separated emails allowed to use /admin and wipe endpoints.
    # Empty → admin UI/API disabled for everyone.
    admin_emails: str = ""

    @property
    def admin_email_set(self) -> set[str]:
        return {
            part.strip().lower()
            for part in self.admin_emails.split(",")
            if part.strip()
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
