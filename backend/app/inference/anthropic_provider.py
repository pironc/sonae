from anthropic import AsyncAnthropic

from app.inference.base import HAZARD_SYSTEM_PROMPT, InferenceProvider
from app.models.schemas import RouteContext, SafetyAssessment


class AnthropicProvider(InferenceProvider):
    def __init__(self, api_key: str | None, model: str) -> None:
        self._client = AsyncAnthropic(api_key=api_key) if api_key else AsyncAnthropic()
        self._model = model

    async def analyze(self, context: RouteContext) -> SafetyAssessment:
        response = await self._client.messages.parse(
            model=self._model,
            max_tokens=2048,
            system=HAZARD_SYSTEM_PROMPT,
            messages=[{"role": "user", "content": context.model_dump_json()}],
            output_format=SafetyAssessment,
        )
        return response.parsed_output
