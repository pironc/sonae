from app.config import Settings
from app.inference.base import InferenceProvider
from app.inference.ollama_provider import OllamaProvider


def get_inference_provider(settings: Settings) -> InferenceProvider:
    if settings.llm_provider == "ollama":
        return OllamaProvider(settings.ollama_base_url, settings.ollama_model)

    if settings.llm_provider == "anthropic":
        from app.inference.anthropic_provider import AnthropicProvider

        return AnthropicProvider(settings.anthropic_api_key, settings.anthropic_model)

    if settings.llm_provider == "openai":
        from app.inference.openai_provider import OpenAIProvider

        return OpenAIProvider(settings.openai_api_key, settings.openai_model)

    if settings.llm_provider == "gemini":
        from app.inference.gemini_provider import GeminiProvider

        return GeminiProvider(
            settings.gemini_api_key,
            settings.gemini_model,
            thinking_budget=settings.gemini_thinking_budget,
        )

    raise ValueError(f"Unknown LLM_PROVIDER: {settings.llm_provider!r}")
