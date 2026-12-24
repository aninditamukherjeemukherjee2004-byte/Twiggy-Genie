"""Stateless schema-constrained intent delta extraction via Groq."""
import json
from typing import Any

import httpx

from .contracts import validate

GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions"

INTERPRET_SYSTEM_PROMPT = """You extract a typed food-ordering intent delta as JSON matching urn:twiggy:intent:v1.
Allowed JSON keys (additionalProperties is false):
- action (required): one of "browse", "search", "menu", "add", "update", "remove", "replace", "clear", "view_cart", "preview", "track", "cancel", "clarify", "set_constraints"
  - Use "search" when the user asks to find or order a dish/food by name (e.g. "order chicken biryani" -> action="search", positive_query="chicken biryani").
  - Use "add" only when referencing a specific dish ID or previously shown item.
- target_reference (string, optional): dish_id, restaurant_id, or order_id
- quantity_operation (optional): "set" | "increment" | "decrement" | "replace" | "remove"
- quantity (integer >= 1, optional)
- servings (integer >= 1, optional)
- positive_query (string, optional): food/dish/cuisine search terms
- dietary_additions (array of "veg"|"jain"|"eggetarian"|"nonveg", optional)
- allergen_mentions (array of strings, optional)
- limits (array of {amount, comparison: "lt"|"lte", scope: "order"|"unit"|"person", diners?}, optional)
- max_eta (integer >= 0, optional)
- evidence_spans (required array of {field, text}): each text MUST be an exact substring from user_text
- unresolved_terms (required array of strings): empty [] when clear

Rules:
- Only extract what the user explicitly stated in the current turn.
- Preserve omitted fields as absent (never invent defaults).
- Never output identity, prices, totals, or approval flags.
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
    """Invoke Groq to extract a validated intent delta from minimized user text."""
    if not user_text.strip():
        raise InterpretationError("Empty user_text cannot be interpreted")

    prompt = json.dumps({"user_text": user_text, "context": context}, ensure_ascii=False)
    http_client = client or httpx
    response = http_client.post(
        GROQ_CHAT_COMPLETIONS_URL,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json={
            "model": model,
            "messages": [
                {"role": "system", "content": INTERPRET_SYSTEM_PROMPT},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.0,
        },
        timeout=30.0,
    )
    response.raise_for_status()
    data = response.json()
    raw_text = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError as exc:
        raise InterpretationError("Interpreter returned non-JSON output") from exc

    if not isinstance(parsed, dict):
        raise InterpretationError("Interpreter output must be a JSON object")

    return validate_intent_delta(parsed, user_text)
