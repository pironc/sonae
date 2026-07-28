from openai import AsyncOpenAI

from app.inference.base import (
    TRIP_ASSISTANT_SYSTEM_PROMPT,
    InferenceProvider,
    build_message_history,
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
        intake_status: str | None = None,
        weather_unavailable: bool = False,
        access_note: str | None = None,
        deliberate: bool = False,
    ) -> ChatTurn:
        completion = await self._client.beta.chat.completions.parse(
            model=self._model,
            messages=[
                {"role": "system", "content": TRIP_ASSISTANT_SYSTEM_PROMPT},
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
        self, messages: list[ChatMessage], system_prompt: str
    ) -> str:
        completion = await self._client.chat.completions.create(
            model=self._model,
            messages=[
                {"role": "system", "content": system_prompt},
                *[
                    {"role": m.role.value, "content": m.content}
                    for m in messages
                ],
            ],
            max_completion_tokens=1024,
        )
        content = completion.choices[0].message.content
        return content or ""
