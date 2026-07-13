from abc import ABC, abstractmethod

from app.models.schemas import RouteContext, SafetyAssessment

HAZARD_SYSTEM_PROMPT = """You are Talos, a mountain safety analyst. You receive a JSON \
route context describing a hiking timeline: distance, elevation gain, and a sequence of \
checkpoints with elapsed hours, coordinates, elevation, and local weather metrics \
(temperature, wind speed, low cloud cover fraction).

Evaluate the route for hazards along its timeline and return a structured safety \
assessment. Flag SEVERE_WHITEOUT-style risks when low cloud cover is high at a \
high-elevation checkpoint, flag wind exposure when wind speed is high on an exposed \
segment, and flag thermal risk from low temperatures combined with wind. Reference \
checkpoints by their index in the timeline. Be specific and actionable in hazard \
descriptions."""


class InferenceProvider(ABC):
    @abstractmethod
    async def analyze(self, context: RouteContext) -> SafetyAssessment:
        """Run hazard analysis over a route context and return a structured assessment."""
