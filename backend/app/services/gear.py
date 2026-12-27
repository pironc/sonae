"""LLM helpers for the gear feature: free-text gear entry and the per-route
gear check (sleep system + shelter against the forecast nights)."""

from __future__ import annotations

from app.db.models import GearItem
from app.inference.base import InferenceProvider
from app.models.schemas import (
    GearCheck,
    GearDrafts,
    GearItemIn,
    GearVerdict,
    RouteInsights,
)
from app.services.meteorology import WEATHER_CACHE_TTL_SECONDS, _TtlCache

GEAR_PARSE_SYSTEM_PROMPT = """\
You turn a hiker's quick description of their gear into structured items.

One item per piece of gear mentioned; never invent gear that is not mentioned. \
Keep the hiker's wording for `name` (tidy capitalisation; include the model \
name when given). Fill `brand` only when stated or unmistakable from the model \
name. Pick the closest `category`; use "other" for stoves, packs, poles, etc.

Fill specs only when you know them for that exact product or the hiker stated \
them; otherwise leave them null -- a null is better than a guess:
- weight_g: grams.
- comfort_temp_c: sleeping bags / quilts only, comfort (not limit) rating.
- warmth: 1-5 for clothing and sleeping gear (1 summer-light, 3 three-season, \
5 expedition). Words like "warm" or "light" from the hiker are enough to set it.
- weather_protection: none / resistant / waterproof, for shells, shelters, footwear.
- notes: short facts that matter in bad weather or at night (e.g. "double wall, \
removable fly", "R-value 4.2", "800 fill down"). Null when nothing is known.
"""

GEAR_CHECK_SYSTEM_PROMPT = """\
You are Sonae's gear check. Decide whether the hiker's own gear suits this \
trip, judging the nights first: sleeping bag and pad against the overnight \
lows and wind, shelter against rain and wind. Then the walking hours: \
insulation and shell against the coldest feels-like and rain.

The hiker decides where to stop, so nights are given per place, not at one \
camp: each mapped hut or roofed shelter on the route, plus the route's high \
point and low point, which bracket anywhere else they might pitch. Judge \
across that range and say where the kit works: e.g. fine at the huts and \
lower ground but not for a night near the high point.

Context is a dense table. trip= line, walk= extremes over daylight hours, \
then per night a row night|date|rain_pct|cloud_pct followed by its place rows \
place|elev_m|low_c|feel_c|wind_kmh (no night rows for a day hike), then gear \
rows category|name|brand|warmth_1to5|comfort_c|protection|weight_g|notes \
("-" = unknown).

status:
- suitable: the kit covers every place, the high point included, with margin.
- limited: it works at some places (lower ground, the huts) but not all, or \
is workable but uncomfortable; say up to what elevation it holds.
- not_suitable: a real safety gap even at the mildest place (e.g. bag comfort \
well above the low there, no waterproof shelter with rain likely and no hut).
- incomplete: an essential for this trip is missing from the list (overnight \
needs a sleeping bag, and a shelter unless a hut is on the route) or specs \
are too vague to judge.

headline: the verdict's main reason in one sentence, naming the item and the \
number that drives it. advice: up to 4 short sentences, most important first. \
Cover, when relevant: sleeping bag margin and the elevation where it runs \
out; whether the rainfly is needed, or can stay off on a dry clear night to \
see the stars (only suggest this when rain_pct is low AND cloud_pct is low, \
and say which night); wind; total carried weight only if notable.

Use ONLY the numbers in the context, and do not describe conditions it does \
not show (no frost, snow or frozen ground unless the lows are below 0). When \
a spec is unknown, reason from the product name if you know it and say that \
you are estimating. Never mention gear the hiker does not own except to say \
what is missing.
"""

_check_cache = _TtlCache(WEATHER_CACHE_TTL_SECONDS)

_PLACE_LABEL = {
    "hut": "hut",
    "shelter": "shelter",
    "high": "route high point",
    "low": "route low point",
}


def _cell(value: object) -> str:
    return "-" if value is None or value == "" else str(value).replace("|", "/").replace("\n", " ")


def gear_rows(items: list[GearItem]) -> str:
    return "\n".join(
        "|".join(
            _cell(v)
            for v in (
                item.category,
                item.name,
                item.brand,
                item.warmth,
                item.comfort_temp_c,
                item.weather_protection,
                item.weight_g,
                item.notes,
            )
        )
        for item in items
    )


def gear_check_context(
    insights: RouteInsights,
    items: list[GearItem],
    *,
    distance_km: float | None,
    gain_m: float | None,
) -> str:
    walking = insights.walking
    assert walking is not None
    trip = (
        f"trip=d:{_cell(distance_km and round(distance_km, 1))}km "
        f"gain:{_cell(gain_m and round(gain_m))}m nights:{len(insights.nights)}"
    )
    walk = (
        f"walk=T:{walking.temp_min_c:g}..{walking.temp_max_c:g} feel_min:{walking.feels_min_c:g} "
        f"wind_max:{walking.wind_max_kmh:g} rain_max:{walking.rain_max_pct:g}"
    )
    lines = [trip, walk]
    for index, night in enumerate(insights.nights, start=1):
        lines.append(f"night {index}|{night.date}|{night.rain_max_pct:g}|{night.cloud_pct:g}")
        lines += [
            f"{_cell(place.name) if place.name else _PLACE_LABEL[place.kind]}|"
            f"{place.elevation_m:g}|{place.low_c:g}|{place.feels_low_c:g}|{place.wind_max_kmh:g}"
            for place in night.places
        ]
    return "\n".join(lines) + "\ngear:\n" + gear_rows(items)


async def parse_gear_text(provider: InferenceProvider, text: str, lang: str) -> list[GearItemIn]:
    drafts = await provider.structured(
        GEAR_PARSE_SYSTEM_PROMPT, text, GearDrafts, lang=lang, max_tokens=4096
    )
    return drafts.items


async def check_gear(provider: InferenceProvider, context: str, lang: str) -> GearCheck:
    """Verdict for one context table; cached so revisiting the page (same
    forecast, same gear) does not re-bill the model."""
    cached = _check_cache.get((context, lang))
    if isinstance(cached, GearCheck):
        return cached
    verdict = await provider.structured(GEAR_CHECK_SYSTEM_PROMPT, context, GearVerdict, lang=lang)
    result = GearCheck(status=verdict.status, headline=verdict.headline, advice=verdict.advice)
    _check_cache.set((context, lang), result)
    return result
