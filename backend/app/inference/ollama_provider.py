import httpx

from app.inference.base import HAZARD_SYSTEM_PROMPT, InferenceProvider
from app.models.schemas import RouteContext, SafetyAssessment


class OllamaProvider(InferenceProvider):
    """Talks to Ollama's chat API. `base_url` can point at a container on the same
    compose network, at the host machine, or at another box on the local network —
    switching between local-only and a LAN inference server is just a config change."""

    def __init__(self, base_url: str, model: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model

    async def analyze(self, context: RouteContext) -> SafetyAssessment:
        payload = {
            "model": self._model,
            "messages": [
                {"role": "system", "content": HAZARD_SYSTEM_PROMPT},
                {"role": "user", "content": context.model_dump_json()},
            ],
            "format": SafetyAssessment.model_json_schema(),
            "stream": False,
            "options": {"temperature": 0.2},
        }
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(f"{self._base_url}/api/chat", json=payload)
            response.raise_for_status()
        content = response.json()["message"]["content"]
        return SafetyAssessment.model_validate_json(content)
