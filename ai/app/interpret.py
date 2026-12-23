"""Stateless schema-constrained intent delta extraction via Gemini Flash."""
import json
from typing import Any

from google import genai
from google.genai import types

from .contracts import validate

INTERPRET_SYSTEM_PROMPT = """You extract a typed food-ordering intent delta as JSON matching urn:twiggy:intent:v1.
Rules:
- Only extract what the user explicitly stated in the current turn.
- Preserve omitted fields as absent (never invent defaults).
- Never output identity, prices, totals, or approval flags.
- Distinguish positive_query (what the user wants) from dietary_additions and allergen_mentions (exclusions).
- Put ambiguous or unverified terms in unresolved_terms and use action="clarify" if the intent cannot be acted on safely.
- Every item in evidence_spans must quote an exact substring from user_text.
Return ONLY valid JSON."""


class InterpretationError(ValueError):
    """Raised when model output fails contract or span validation."""


def validate_intent_delta(payload: dict[str, Any], user_text: str) -> dict[str, Any]:
    """Validate an intent delta against contracts/intent.schema.json and source spans."""
    if not validate("Intent", payload):
        raise InterpretationError("Intent output failed urn:twiggy:intent:v1 schema validation")

    lowered = user_text.lower()
    for span in payload.get("evidence_spans", []):
        if span["text"].lower() not in lowered:
            raise InterpretationError(f"Evidence span not found in user text: {span['text']}")

    return payload


def interpret_turn(
    user_text: str,
    context: dict[str, Any],
    api_key: str,
    model: str,
    client: Any = None,
) -> dict[str, Any]:
    """Invoke Gemini Flash to extract a validated intent delta from minimized user text."""
    if not user_text.strip():
        raise InterpretationError("Empty user_text cannot be interpreted")

    genai_client = client or genai.Client(api_key=api_key)
    prompt = json.dumps({"user_text": user_text, "context": context}, ensure_ascii=False)

    response = genai_client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=INTERPRET_SYSTEM_PROMPT,
            response_mime_type="application/json",
            temperature=0.0,
        ),
    )

    raw_text = response.text or ""
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise InterpretationError("Interpreter returned non-JSON output") from exc

    if not isinstance(parsed, dict):
        raise InterpretationError("Interpreter output must be a JSON object")

    return validate_intent_delta(parsed, user_text)
