import httpx

from app.inference.base import (
    TRIP_ASSISTANT_SYSTEM_PROMPT,
    InferenceProvider,
    build_message_history,
)
from app.i18n import get_llm_prefix
from app.models.schemas import ChatMessage, ChatTurn, RouteContext


class OllamaProvider(InferenceProvider):
    """Talks to Ollama's chat API. `base_url` can point at a container on the same
    compose network, at the host machine, or at another box on the local network —
    switching between local-only and a LAN inference server is just a config change."""

    def __init__(self, base_url: str, model: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model

    async def respond(
        self,
        context: RouteContext,
        messages: list[ChatMessage],
        *,
        lang: str = "en",
        intake_status: str | None = None,
        weather_unavailable: bool = False,
        access_note: str | None = None,
        deliberate: bool = False,
    ) -> ChatTurn:
        prefix = get_llm_prefix(lang)
        system = f"{prefix}\n\n{TRIP_ASSISTANT_SYSTEM_PROMPT}" if prefix else TRIP_ASSISTANT_SYSTEM_PROMPT
        payload = {
            "model": self._model,
            "messages": [
                {"role": "system", "content": system},
                *build_message_history(
                    context,
                    messages,
                    intake_status=intake_status,
                    weather_unavailable=weather_unavailable,
                    access_note=access_note,
                ),
            ],
            "format": ChatTurn.model_json_schema(),
            "stream": False,
            "options": {"temperature": 0.2},
        }
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(f"{self._base_url}/api/chat", json=payload)
            response.raise_for_status()
        content = response.json()["message"]["content"]
        return ChatTurn.model_validate_json(content)

    async def simple_chat(
        self, messages: list[ChatMessage], system_prompt: str, *, lang: str = "en"
    ) -> str:
        prefix = get_llm_prefix(lang)
        full_prompt = f"{prefix}\n\n{system_prompt}" if prefix else system_prompt
        payload = {
            "model": self._model,
            "messages": [
                {"role": "system", "content": full_prompt},
                *[
                    {"role": m.role.value, "content": m.content}
                    for m in messages
                ],
            ],
            "stream": False,
            "options": {"temperature": 0.2},
        }
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(f"{self._base_url}/api/chat", json=payload)
            response.raise_for_status()
        return response.json()["message"]["content"]
