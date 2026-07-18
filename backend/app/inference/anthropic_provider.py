from anthropic import AsyncAnthropic

from app.inference.base import (
    TRIP_ASSISTANT_SYSTEM_PROMPT,
    InferenceProvider,
    build_message_history,
)
from app.models.schemas import ChatMessage, ChatTurn, RouteContext


class AnthropicProvider(InferenceProvider):
    def __init__(self, api_key: str | None, model: str) -> None:
        self._client = AsyncAnthropic(api_key=api_key) if api_key else AsyncAnthropic()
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
        response = await self._client.messages.parse(
            model=self._model,
            max_tokens=2048,
            system=TRIP_ASSISTANT_SYSTEM_PROMPT,
            messages=build_message_history(
            context,
            messages,
            intake_status=intake_status,
            weather_unavailable=weather_unavailable,
            access_note=access_note,
        ),
            output_format=ChatTurn,
        )
        return response.parsed_output
