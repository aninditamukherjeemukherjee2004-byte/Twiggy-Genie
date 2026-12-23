"""Grounded reply generation over sanitized Dish evidence."""
import json
from typing import Any

from google import genai
from google.genai import types

GENERATE_SYSTEM_PROMPT = """You summarize eligible food options strictly from the provided sanitized dish evidence.
Rules:
- Only cite evidence_id values present in the input evidence list.
- Never invent prices, ratings, ETAs, or allergen safety.
- If coverage_status is "unknown" or "incomplete", never claim the dish is allergen-free.
Return ONLY JSON with keys:
- selected_evidence_ids: list of strings
- explanation_categories: object mapping evidence_id to list of short category tags
- summary: concise plain-text summary referencing only provided facts."""

ALLOWED_EVIDENCE_KEYS = {
    "evidence_id",
    "dish_id",
    "restaurant_id",
    "display_name",
    "price",
    "currency",
    "diet_class",
    "jain_status",
    "listed_allergens",
    "coverage_status",
    "spice",
    "rating",
    "eta_minutes",
    "eligible",
}


def sanitize_evidence(evidence: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Strip untrusted free text (such as raw descriptions) and private fields."""
    return [
        {k: item[k] for k in ALLOWED_EVIDENCE_KEYS if k in item}
        for item in evidence
        if item.get("eligible") is True and "evidence_id" in item
    ]


def deterministic_fallback(evidence: list[dict[str, Any]]) -> dict[str, Any]:
    """Build a deterministic card-backed response when model generation is unavailable or invalid."""
    sanitized = sanitize_evidence(evidence)
    ids = [item["evidence_id"] for item in sanitized]
    if not sanitized:
        return {
            "selected_evidence_ids": [],
            "explanation_categories": {},
            "summary": "No eligible dishes matched your active constraints.",
            "grounded": True,
            "fallback": True,
        }

    lines = [
        f"{item['display_name']} (INR {item['price']})"
        for item in sanitized[:5]
    ]
    return {
        "selected_evidence_ids": ids[:5],
        "explanation_categories": {eid: ["verified_catalogue_match"] for eid in ids[:5]},
        "summary": "Eligible options: " + ", ".join(lines) + ".",
        "grounded": True,
        "fallback": True,
    }


def validate_grounded_reply(
    reply: dict[str, Any],
    sanitized: list[dict[str, Any]],
) -> dict[str, Any]:
    """Reject replies citing unknown evidence IDs or invalid structures."""
    valid_ids = {item["evidence_id"] for item in sanitized}
    selected = reply.get("selected_evidence_ids")
    categories = reply.get("explanation_categories")
    summary = reply.get("summary")

    if (
        not isinstance(selected, list)
        or not isinstance(categories, dict)
        or not isinstance(summary, str)
        or not summary.strip()
    ):
        raise ValueError("Invalid generator output shape")

    if any(not isinstance(eid, str) or eid not in valid_ids for eid in selected):
        raise ValueError("Generator cited unknown evidence_id")

    if any(eid not in valid_ids for eid in categories):
        raise ValueError("Generator explanation_categories cited unknown evidence_id")

    return {
        "selected_evidence_ids": selected,
        "explanation_categories": categories,
        "summary": summary.strip(),
        "grounded": True,
        "fallback": False,
    }


def generate_grounded_reply(
    user_query: str,
    evidence: list[dict[str, Any]],
    api_key: str,
    model: str,
    client: Any = None,
) -> dict[str, Any]:
    """Generate a grounded summary over sanitized evidence, falling back deterministically on failure."""
    sanitized = sanitize_evidence(evidence)
    if not sanitized:
        return deterministic_fallback(sanitized)

    try:
        genai_client = client or genai.Client(api_key=api_key)
        prompt = json.dumps({"query": user_query, "evidence": sanitized}, ensure_ascii=False)
        response = genai_client.models.generate_content(
            model=model,
            contents=prompt,
            config=types.GenerateContentConfig(
                system_instruction=GENERATE_SYSTEM_PROMPT,
                response_mime_type="application/json",
                temperature=0.2,
            ),
        )
        parsed = json.loads(response.text or "")
        if not isinstance(parsed, dict):
            raise ValueError("Generator output must be an object")
        return validate_grounded_reply(parsed, sanitized)
    except Exception:
        return deterministic_fallback(sanitized)
