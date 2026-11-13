from openai import AsyncOpenAI

from app.inference.base import (
    TRIP_ASSISTANT_SYSTEM_PROMPT,
    InferenceProvider,
    build_message_history,
    localized_system_prompt,
)
from app.models.schemas import ChatMessage, ChatTurn, RouteContext


class OpenAIProvider(InferenceProvider):
    def __init__(self, api_key: str | None, model: str) -> None:
        self._client = AsyncOpenAI(api_key=api_key) if api_key else AsyncOpenAI()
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
        system = localized_system_prompt(TRIP_ASSISTANT_SYSTEM_PROMPT, lang)
        completion = await self._client.beta.chat.completions.parse(
            model=self._model,
            messages=[
                {"role": "system", "content": system},
                *build_message_history(
                    context,
                    messages,
                    intake_status=intake_status,
                    weather_unavailable=weather_unavailable,
                    access_note=access_note,
                ),
            ],
            response_format=ChatTurn,
        )
        return completion.choices[0].message.parsed

    async def simple_chat(
        self, messages: list[ChatMessage], system_prompt: str, *, lang: str = "en", max_tokens: int = 1024
    ) -> str:
        full_prompt = localized_system_prompt(system_prompt, lang)
        completion = await self._client.chat.completions.create(
            model=self._model,
            messages=[
                {"role": "system", "content": full_prompt},
                *[
                    {"role": m.role.value, "content": m.content}
                    for m in messages
                ],
            ],
            max_completion_tokens=max_tokens,
        )
        content = completion.choices[0].message.content
        return content or ""
