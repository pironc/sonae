import asyncio
import logging

from google import genai
from google.genai import types

from app.inference.base import (
    TRIP_ASSISTANT_SYSTEM_PROMPT,
    InferenceProvider,
    build_message_history,
)
from app.i18n import get_llm_prefix
from app.models.schemas import ChatMessage, ChatTurn, RouteContext

# Gemini calls the model's own turns "model", not "assistant" like every other
# provider's SDK and our own ChatMessage.role -- translated at the call site.
_GEMINI_ROLE_BY_ROLE = {"user": "user", "assistant": "model"}

# Gemini 3 / flash-latest attaches opaque thought_signature bytes on parts.
# google-genai logs via logger name "google_genai.types" (underscore — not
# "google.genai.types") whenever response_schema triggers .parsed. Harmless;
# we only need the JSON text.
_GENAI_TYPES_LOG = logging.getLogger("google_genai.types")


class _DropThoughtSignatureNoise(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        return "non-text parts in the response" not in record.getMessage()


if not any(isinstance(f, _DropThoughtSignatureNoise) for f in _GENAI_TYPES_LOG.filters):
    _GENAI_TYPES_LOG.addFilter(_DropThoughtSignatureNoise())


def _text_from_response(response: types.GenerateContentResponse) -> str:
    """Concatenate model text parts, skipping thoughts / signatures."""
    candidates = response.candidates or []
    if not candidates:
        raise ValueError("Gemini returned no candidates")
    content = candidates[0].content
    parts = (content.parts if content is not None else None) or []
    chunks: list[str] = []
    for part in parts:
        if getattr(part, "thought", None):
            continue
        text = getattr(part, "text", None)
        if isinstance(text, str) and text:
            chunks.append(text)
    if not chunks:
        raise ValueError("Gemini returned no text parts")
    return "".join(chunks)


def _chat_turn_from_response(response: types.GenerateContentResponse) -> ChatTurn:
    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, ChatTurn):
        return parsed
    if isinstance(parsed, dict):
        return ChatTurn.model_validate(parsed)
    return ChatTurn.model_validate_json(_text_from_response(response))


class GeminiProvider(InferenceProvider):
    def __init__(
        self, api_key: str | None, model: str, *, thinking_budget: int = 4096
    ) -> None:
        # Hard ceiling so a stalled Gemini call cannot hang chat forever
        # (uvicorn only logs the request when it finishes).
        http_options = types.HttpOptions(timeout=90_000)
        self._client = (
            genai.Client(api_key=api_key, http_options=http_options)
            if api_key
            else genai.Client(http_options=http_options)
        )
        self._model = model
        # Reasoning tokens for planning/selection turns (deliberate=True). Route
        # planning is a multi-constraint spatial task — with a zero budget flash
        # picks poorly; a modest budget markedly improves candidate selection.
        # Weather/analysis turns omit thinking_config (fast); deliberate sets budget.
        self._thinking_budget = thinking_budget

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
        history = build_message_history(
            context,
            messages,
            intake_status=intake_status,
            weather_unavailable=weather_unavailable,
            access_note=access_note,
        )
        contents = [
            types.Content(
                role=_GEMINI_ROLE_BY_ROLE[turn["role"]], parts=[types.Part(text=turn["content"])]
            )
            for turn in history
        ]
        # gemini-flash-latest rejects thinking_budget=0 (400 INVALID_ARGUMENT).
        # Omit thinking_config on fast turns; only set it for deliberate planning.
        gen_config: types.GenerateContentConfigDict = {
            "system_instruction": (f"{get_llm_prefix(lang)}\n\n{TRIP_ASSISTANT_SYSTEM_PROMPT}" if get_llm_prefix(lang) else TRIP_ASSISTANT_SYSTEM_PROMPT),
            "response_mime_type": "application/json",
            "response_json_schema": ChatTurn.model_json_schema(),
        }
        if deliberate:
            gen_config["thinking_config"] = types.ThinkingConfig(
                thinking_budget=self._thinking_budget,
                include_thoughts=False,
            )
        try:
            response = await asyncio.wait_for(
                self._client.aio.models.generate_content(
                    model=self._model,
                    contents=contents,
                    config=types.GenerateContentConfig(**gen_config),
                ),
                timeout=95.0,
            )
        except asyncio.TimeoutError as exc:
            raise TimeoutError("Gemini generate_content timed out after 95s") from exc
        return _chat_turn_from_response(response)

    async def simple_chat(
        self, messages: list[ChatMessage], system_prompt: str, *, lang: str = "en"
    ) -> str:
        prefix = get_llm_prefix(lang)
        full_prompt = f"{prefix}\n\n{system_prompt}" if prefix else system_prompt
        contents = [
            types.Content(
                role=_GEMINI_ROLE_BY_ROLE.get(m.role.value, m.role.value),
                parts=[types.Part(text=m.content)],
            )
            for m in messages
        ]
        try:
            response = await asyncio.wait_for(
                self._client.aio.models.generate_content(
                    model=self._model,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        system_instruction=full_prompt,
                    ),
                ),
                timeout=60.0,
            )
        except asyncio.TimeoutError as exc:
            raise TimeoutError("Gemini simple_chat timed out after 60s") from exc
        return _text_from_response(response)
