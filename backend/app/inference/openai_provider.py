from openai import AsyncOpenAI

from app.inference.base import HAZARD_SYSTEM_PROMPT, InferenceProvider
from app.models.schemas import RouteContext, SafetyAssessment


class OpenAIProvider(InferenceProvider):
    def __init__(self, api_key: str | None, model: str) -> None:
        self._client = AsyncOpenAI(api_key=api_key) if api_key else AsyncOpenAI()
        self._model = model

    async def analyze(self, context: RouteContext) -> SafetyAssessment:
        completion = await self._client.beta.chat.completions.parse(
            model=self._model,
            messages=[
                {"role": "system", "content": HAZARD_SYSTEM_PROMPT},
                {"role": "user", "content": context.model_dump_json()},
            ],
            response_format=SafetyAssessment,
        )
        return completion.choices[0].message.parsed
