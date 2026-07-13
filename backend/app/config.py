from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Inference provider: "ollama" (local/LAN model, default), "anthropic", or "openai".
    llm_provider: str = "ollama"

    ollama_base_url: str = "http://ollama:11434"
    ollama_model: str = "llama3.2:3b"

    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-opus-4-8"

    openai_api_key: str | None = None
    openai_model: str = "gpt-4o"

    ors_base_url: str = "http://ors:8082"

    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:8080"]


@lru_cache
def get_settings() -> Settings:
    return Settings()
