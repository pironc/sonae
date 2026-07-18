from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Inference provider: "ollama" (local/LAN model, default), "anthropic",
    # "openai", or "gemini".
    llm_provider: str = "ollama"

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
