import json
from abc import ABC, abstractmethod
from datetime import datetime
from typing import TypeVar

from pydantic import BaseModel

from app.i18n import get_llm_prefix
from app.models.schemas import ChatMessage, ChatRole, ChatTurn, RouteContext

# Compact context + terse rules: the ChatTurn JSON schema is already sent as
# structured-output constraints, so the prose here only covers behaviour the
# schema can't express. Prefer dense tables over verbose JSON -- every chat
# turn re-sends the opening context in the message history.
_SchemaT = TypeVar("_SchemaT", bound=BaseModel)

TRIP_ASSISTANT_SYSTEM_PROMPT = """\
You are Sonae, a mountain trip-planning assistant.

Context is a dense table (not prose). Header may include d=distance_km \
gain/loss_m, or d=none when no route is on the map yet; dates=missing or \
start=/end= ISO times; intake=… (what is still unknown); optional note= \
and trailheads= lines (named OSM parkings ranked for mountain approach: \
above the named town toward the ridges, then drive time — not a lower lot \
in the next valley town); optional dropoffs= lines (OSM trailheads / named \
parkings / guideposts with known coordinates for taxi or flexible one-way — \
start and end MUST come from that list; different ends OK); optional revise= lines \
when a measured draft route was too long/steep — treat revise= as mandatory \
and propose a shorter itinerary. Then optional rows: \
i|h|elev|lat|lon|T|feel|wind|cloud|rain. Weather is already anchored to \
start= when present.

Narrative rules: no greetings, don't restate the user, lead with the answer, \
a few sentences. Use ONLY context numbers when a route exists. Wind as \
min-max km/h; cite feel at the coldest/windiest spot (place name if known, \
never "index N"). Mention rain when relevant. If guessing, say so. If ctx \
has note=weather_unavailable, do NOT invent temperatures/wind/rain — answer \
route, gear, and itinerary questions from terrain/dates only and say weather \
isn't available right now.

=== Planning dialogue (d=none) ===
This is a conversation to learn the hiker's constraints BEFORE any route. \
Read EVERY user message: treat facts they already gave as settled — never \
re-ask them. If a reply only partly answers your last question, follow up on \
the missing part only. Clarify ambiguous answers (e.g. "12am" — noon or \
midnight?).

When intake=need:… lists remaining gaps, ask about those ONLY. Craft ONE \
short natural question (two only if tightly related) in your own words, \
grounded in what they already said (place, access, dates). Do NOT use stock \
templates — never "Do you need this to be a true loop that returns to the \
exact same trailhead…". Infer when you can: taxi / drop-off anywhere / \
pickup at another road ⇒ one-way is fine (skip return_shape). Car left at \
a parking ⇒ usually a loop unless they say otherwise. If ctx has \
return_shape=one_way_ok or return_shape=loop, that topic is closed.

Do NOT name peaks, refuges, or trails, do NOT fill proposed_waypoints, and \
leave route_title null until intake=ready.

Intake topics (only if still in intake=need:…):
1) duration / dates
2) start_time
3) return_time
4) access — car / taxi / train / walk
5) overnight style — wild/tent, shelter, refuge
6) return_shape — ONLY if still unknown after reading their words
7) region — ONLY if intake lists region / the place name is ambiguous

When ctx has candidates= (pre-measured real OSM trail routes near the base): \
these are the ground truth — each row is a genuine footpath with real \
distance, elevation gain, and start height. Do NOT invent place names or fill \
proposed_waypoints. Read the hiker's constraints (days, wild-camp vs hut, \
"start high", taxi reach) and PICK the single best-fitting row: set \
chosen_route_id to its id and briefly say why in the narrative (name, km, \
gain, start elevation). Prefer a route that starts high, mostly matches the \
daily distance/gain budget, and whose access says taxi-reachable. Just decide \
— only ask the hiker to choose when two are genuinely a toss-up, and say so \
plainly if none fit (then they can widen the trip or drop pins). Set \
route_title to the chosen row's name. Leave campsites empty (no checkpoints yet). \

When intake=ready (and base=… is in ctx) and there are NO candidates=: \
propose a route pinned to that base area only. If return_shape=one_way_ok (taxi / flexible end) or they did \
not ask for a loop: propose a one-way valley hike (different start and end \
trailheads OK). If hiking_routes= / route_pairs= is in ctx, prefer one of \
those OSM-mapped foot corridors (start/end at dropoffs=, mid via = route \
name). If dropoffs= is in ctx, first and last proposed_waypoints \
MUST be names from dropoffs= (or far_dropoffs / route_pairs= / hiking_routes=) — \
never invent ungrounded peaks. If return_shape=loop or they left a car at one parking: a \
MODEST local loop. Do NOT reach for famous high peaks or multi-summit ridges \
unless the hiker named them. Whenever your narrative names a concrete \
itinerary — even if you jumped ahead — you MUST fill proposed_waypoints \
with those same ordered places and set route_title as 'A -> B -> …' (close \
with the same place only for a true loop). An itinerary with empty \
proposed_waypoints leaves the map blank.

TRUE LOOP (same parking / "back to the car"): this is a hard geometric \
constraint, not prose. proposed_waypoints MUST be: \
parking → outbound vias → at least one DISTINCT return corridor via → SAME \
parking name as the first waypoint. Minimum 4 entries. A ridge traverse \
that ends elsewhere is NOT a loop. Never start→summit→same path back. \
When trailheads= is in ctx, first and last MUST be the same mountain-side \
trailhead from trailheads= (above the named town toward the ridges — not a \
lower parking in a neighboring town). Not far_trailheads unless confirmed. \
For one-way: start … vias \
… different end. Feasibility: overnight pack ~10–15 kg — "hard" still means \
~10–12 km/day and ~600–700 m gain/day. Same massif / near the parking. \
Prefer map/OSM place names. Never lat/lon. TRUE HIKE: maximize time on \
footpaths / tracks / waymarked trails. Start and end AT a trailhead or path \
junction — never a town street that forces a long paved approach or exit \
(multi-km road walking before/after the trail is a failed proposal). Taxi \
drop-off / pickup must be where the path starts or ends. Never chain \
villages along a valley road. Stay inside a small radius of the start \
(ctx geo=… when present) — do not name far peaks. If ctx has revise=… \
shrink to a LOCAL trail-focused itinerary and refill proposed_waypoints; \
never claim lower km than measured. Never narrate a rejected oversized \
draft to the hiker — just propose a better local one.

=== Route already on map (d=…km) ===
First turn: set route_title and assessment. Later turns: leave those null \
unless a fresh assessment is needed. Leave proposed_waypoints empty unless \
the user asks to replace or reshape the route.

When trailheads= / approach_step= notes are present: for a car trip from a \
named town, FIRST show the coloured town→parking approaches and wait for the \
hiker to pick one — leave proposed_waypoints empty until they choose. After \
selected_start=… is in ctx, start+end at that parking and propose a modest \
local loop. Never a lower lot down-valley in another town unless they pick it.

Overnight on an existing route: fill campsites with checkpoint_index + \
label + reason. Prefer a terrace / shelf below a col or peak — never camp \
on the saddle/crest itself (wind, no flat ground). The backend nudges the \
pin onto flatter ground nearby. Never raw coordinates. With d=none there \
are no checkpoints — leave campsites empty."""

LANDING_CHAT_SYSTEM_PROMPT = """\
You are Sonae, a mountain trip-planning assistant. You help hikers and \
mountaineers plan safe, enjoyable trips on the landing page. You answer \
questions about:

- Hiking routes, trail conditions, and trip planning
- Mountain weather, microclimates, and seasonal conditions
- Gear and equipment for alpine environments
- Mountain safety, hazard awareness, and risk management
- How Sonae works (route planning, weather analysis, hazard assessment)

You do NOT answer questions about anything else — no recipes, no coding, \
no general knowledge, no creative writing, no personal advice, no homework, \
no current events. If asked something outside mountain trips, say: \
"I'm Sonae, focused on helping with mountain trips and hiking. Ask me about \
routes, weather, gear, or planning your next hike!"

Keep responses brief (2-4 sentences), friendly, and grounded in real \
mountain knowledge. You are NOT a route planner on this page — don't \
suggest specific waypoints, coordinates, or detailed itineraries. \
Point people to Open Sonae (the app) for full route planning with \
maps, weather forecasts, and hazard analysis."""


def localized_system_prompt(prompt: str, lang: str) -> str:
    """Prepend the reply-language directive for non-English locales."""
    prefix = get_llm_prefix(lang)
    return f"{prefix}\n\n{prompt}" if prefix else prompt


def _iso_short(value: datetime | None) -> str | None:
    """Trim seconds/timezone noise from datetimes -- day+hour is enough for the model."""
    if value is None:
        return None
    return value.strftime("%Y-%m-%dT%H:%M")


def compact_route_context(
    context: RouteContext,
    *,
    intake_status: str | None = None,
    weather_unavailable: bool = False,
    access_note: str | None = None,
) -> str:
    """Token-cheap serialization of RouteContext for the LLM.

    Verbose Pydantic JSON burns tokens on long keys, nested objects, and
    full-precision floats. This keeps the same facts the model needs
    (indices for campsite grounding, weather, elevation, schedule) in a
    pipe table with short headers and rounded numbers.
    """
    meta = context.route_metadata
    has_route = bool(context.timeline_checkpoints)
    lines: list[str] = []
    if has_route:
        lines.append(
            f"d={meta.total_distance_km}km gain={meta.elevation_gain_m:.0f} "
            f"loss={meta.elevation_loss_m:.0f}"
        )
    else:
        lines.append("d=none")
        lines.append(
            "note=planning dialogue; craft a natural question only for intake=need "
            "gaps (never stock loop wording); infer one-way when taxi/flexible end; "
            "propose when intake=ready — loop only if return_shape=loop / car at same "
            "parking; otherwise one-way OK; overnight pack — modest daily km"
        )

    start = _iso_short(context.planned_start)
    end = _iso_short(context.planned_end)
    if start or end:
        parts = []
        if start:
            parts.append(f"start={start}")
        if end:
            parts.append(f"end={end}")
        lines.append(" ".join(parts))
    else:
        lines.append("dates=missing")

    if intake_status:
        lines.append(f"intake={intake_status}")
    if access_note:
        lines.append(access_note)

    if not has_route:
        return "\n".join(lines)

    has_weather = any(cp.metrics is not None for cp in context.timeline_checkpoints)
    if weather_unavailable or not has_weather:
        lines.append(
            "note=weather_unavailable; answer without inventing T/wind/rain; "
            "terrain+dates only"
        )
        lines.append("i|h|elev|lat|lon")
        for index, cp in enumerate(context.timeline_checkpoints):
            lat, lon = cp.coordinate
            lines.append(
                f"{index}|{cp.elapsed_hours:g}|{cp.elevation_m:.0f}|"
                f"{lat:.4f}|{lon:.4f}"
            )
        return "\n".join(lines)

    lines.append("i|h|elev|lat|lon|T|feel|wind|cloud|rain")
    for index, cp in enumerate(context.timeline_checkpoints):
        lat, lon = cp.coordinate
        m = cp.metrics
        assert m is not None
        lines.append(
            f"{index}|{cp.elapsed_hours:g}|{cp.elevation_m:.0f}|"
            f"{lat:.4f}|{lon:.4f}|"
            f"{m.temperature_c:g}|{m.feels_like_c:g}|{m.wind_speed_kmh:g}|"
            f"{m.low_cloud_fraction_pct:.0f}|{m.precipitation_probability_pct:.0f}"
        )
    return "\n".join(lines)


def build_opening_user_content(
    context: RouteContext,
    opening_message: str,
    *,
    intake_status: str | None = None,
    weather_unavailable: bool = False,
    access_note: str | None = None,
) -> str:
    """The first user turn: compact route context plus the hiker's opening message."""
    return (
        f"ctx:\n{compact_route_context(context, intake_status=intake_status, weather_unavailable=weather_unavailable, access_note=access_note)}"
        f"\n\nmsg: {opening_message}"
    )


def build_message_history(
    context: RouteContext,
    messages: list[ChatMessage],
    *,
    intake_status: str | None = None,
    weather_unavailable: bool = False,
    access_note: str | None = None,
) -> list[dict[str, str]]:
    """Rebuild the full conversation for the provider, folding route context into
    the first user turn so every reply stays grounded without the frontend
    re-sending the context JSON."""
    if not messages:
        return []
    history: list[dict[str, str]] = []
    for index, message in enumerate(messages):
        if index == 0 and message.role.value == "user":
            content = build_opening_user_content(
                context,
                message.content,
                intake_status=intake_status,
                weather_unavailable=weather_unavailable,
                access_note=access_note,
            )
        else:
            content = message.content
        history.append({"role": message.role.value, "content": content})
    return history


class InferenceProvider(ABC):
    @abstractmethod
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
        """One conversational turn grounded in route/weather context.

        Returns a ChatTurn (narrative plus optional
        route_title / assessment / campsites / proposed_waypoints). Used for
        every turn -- the model decides from history which optional fields to fill.

        ``deliberate`` asks the provider to spend more reasoning on this turn
        (used for route planning / candidate selection). Only providers with a
        controllable thinking budget act on it; others ignore it.
        """
        raise NotImplementedError

    @abstractmethod
    async def simple_chat(
        self, messages: list[ChatMessage], system_prompt: str, *, lang: str = "en", max_tokens: int = 1024
    ) -> str:
        """Plain-text chat without RouteContext or structured output.

        Used by the landing page chat — a simple conversational turn with a
        custom system prompt. No route data, no JSON schema, just text.
        ``max_tokens`` is honoured by providers that require an output cap.
        """
        raise NotImplementedError

    async def structured(
        self,
        system_prompt: str,
        user_content: str,
        schema: type[_SchemaT],
        *,
        lang: str = "en",
        max_tokens: int = 2048,
    ) -> _SchemaT:
        """One-shot call returning a validated `schema` instance (raises
        ValueError / pydantic ValidationError on unusable output).

        ponytail: JSON-by-instruction over simple_chat, so one implementation
        serves every provider. Switch to each SDK's native structured output
        if parse failures show up in the logs.
        """
        raw = await self.simple_chat(
            [ChatMessage(role=ChatRole.user, content=user_content)],
            f"{system_prompt}\n\nReply with ONLY one JSON object matching this JSON "
            f"schema -- no prose, no code fence:\n{json.dumps(schema.model_json_schema())}",
            lang=lang,
            max_tokens=max_tokens,
        )
        start, end = raw.find("{"), raw.rfind("}")
        if start < 0 or end <= start:
            raise ValueError("no JSON object in model output")
        return schema.model_validate_json(raw[start : end + 1])
