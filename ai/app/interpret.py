"""Stateless schema-constrained intent delta extraction via Groq."""
import json
import logging
import re
from typing import Any

import httpx

from .contracts import validate

logger = logging.getLogger(__name__)

GROQ_CHAT_COMPLETIONS_URL = "https://api.groq.com/openai/v1/chat/completions"

INTERPRET_SYSTEM_PROMPT = """You extract a typed food-ordering intent delta as JSON matching urn:twiggy:intent:v1.
You must understand ANY natural phrasing in English, Hindi, or Hinglish across all ordering actions and filters.

Allowed JSON keys (additionalProperties is false — omit any unused optional key, NEVER output null):
- action (required): one of
  - "search": finding, showing, recommending, or filtering food, dishes, cuisines, or restaurants (by dish name, cuisine, veg/diet, price, rating, ETA, allergens, or spice), INCLUDING open-ended or vague meal/craving requests like "order me something for dinner", "I'm hungry", "recommend something good", "surprise me", or "kuch tasty khilao" (for these vague requests, OMIT positive_query so top-rated eligible dishes are suggested!)
  - "browse": explicitly just browsing/looking around without committing order constraints
  - "menu": asking to see a specific restaurant's menu (put restaurant ID or restaurant name in target_reference)
  - "add": explicitly asking to add/put/order/grab/throw in a NEW dish into the cart (understand any synonym or casual phrasing in English, Hindi, or Hinglish). Do NOT use "add" for vague meal requests like "order me something for dinner" — use "search" for those!
    - If the dish is ALREADY in context.cart_items (or the user refers to the previous/last item in the cart like "add 4 more", "increase the previous order to 4 more", "add another one", "double it", "make it 2"), prefer action="update" instead of "add"!
    - If a dish ID (like D0001) is given, put it in target_reference.
    - If a dish name is given (no dish ID), put ONLY the dish name in positive_query (do NOT include restaurant name, price, or "add to cart" in positive_query).
    - If a specific unit price is mentioned with "add" (e.g. "of 409", "for ₹186"), put it in limits as {"amount": 409, "comparison": "lte", "scope": "unit"}. If "under 350" / "below 350", use comparison="lt".
  - "update": changing, increasing, decreasing, doubling, setting, bumping, or adding more of an item already in context.cart_items — understand ANY natural phrasing or synonyms (e.g. "make it 2", "make <dish> order 2", "update <dish> to 3", "change qty to 4", "bump it up", "add another <dish>", "add 4 more", "increase the previous order to 4 more items", "get me 3 extra", "one more", "2 less", "reduce by 2", "drop one", "ek aur daal do", "do aur badha do", "kam kar do").
    - Set target_reference to the matching cart item's dish_id from context.cart_items (by name or position). When the user refers to "it", "that", "the previous order", "last item", "previous one", "same one", or doesn't name a dish, set target_reference to context.last_cart_item_id (if present in context). When the user refers to an ordinal position like "first dish", "second main dish", "third item", resolve it to the matching item's dish_id if that index exists in context.cart_items — otherwise keep the ordinal phrase (e.g. "second main dish") in target_reference so the server can ask a friendly clarifying question.
    - Set quantity_operation accurately:
      - "increment": when adding MORE to the existing quantity ("add 4 more" -> quantity=4, "increase to 4 more items" -> quantity=4, "add another" / "one more" / "ek aur" -> quantity=1, "increase by 2" -> quantity=2, "3 extra" -> quantity=3).
      - "decrement": when subtracting from the existing quantity ("remove 2" / "2 less" / "reduce by 2" / "drop one" -> quantity=2 or 1).
      - "set": when specifying a target TOTAL quantity ("make it 2" -> quantity=2, "set to 5" -> quantity=5, "change order to 3" -> quantity=3).
    - IMPORTANT: For phrasing like "increase the previous order to 4 more items" or "add 4 more of the last one", that means +4 MORE on top of the current quantity (quantity_operation="increment", quantity=4). For "make millet khichdi order 2 ..i mean add another", where the user explicitly states a target total (2), use quantity_operation="set", quantity=2.
    - Always extract the EXACT integer quantity mentioned (e.g. 1, 2, 3, 4, 5, ...), NEVER default to 1 when the user specifies another number (words or digits in English/Hindi like "four", "4", "chaar", "चार").
  - "remove": removing, deleting, dropping, ditching, or taking out an item from the cart (put matching dish_id from context.cart_items, dish name, or ordinal phrase like "first dish" / "second dish" in target_reference)
  - "replace": swapping, switching, exchanging, or changing one cart item for another (put old dish_id from context.cart_items, dish name, or ordinal phrase like "first dish" / "second main dish" in target_reference, and the new dish/criteria in positive_query)
  - "clear": clearing, emptying, resetting, or deleting the entire cart
  - "view_cart": viewing cart items or cart total
  - "preview": reviewing order / checking out / preparing to place order
  - "track": checking order status or delivery progress (put order ID in target_reference if given, otherwise omit target_reference)
  - "cancel": cancelling an order (put order ID in target_reference if given, otherwise omit target_reference)
  - "set_constraints": explicitly setting/updating diet, allergies, or budget constraints without searching yet
  - "clarify": ONLY when the message is a bare approval word ("yes", "confirm", "haan"), completely unclear/non-food, or contains an unsupported non-allergen ingredient exclusion (such as "without onion" / "bina pyaaz")
- target_reference (string, optional): dish_id, restaurant_id/name, or order_id
- quantity_operation (optional): "set" | "increment" | "decrement" | "replace" | "remove"
- quantity (integer >= 1, optional)
- servings (integer >= 1, optional)
- positive_query (string, optional): dish or food keywords ONLY (e.g. "masala dosa", "biryani", "paneer"). OMIT positive_query when the user only specifies filters like cuisine, diet, rating, price, or ETA (e.g. "South Indian vegetarian dishes with rating above 4.5 and less than 250" -> do NOT set positive_query), OR when the request is a vague meal/craving phrase like "something for dinner", "anything good", "food for lunch".
- dietary_additions (array of "veg"|"jain"|"eggetarian"|"nonveg", optional): map "vegetarian"/"pure veg" -> "veg", "egg"/"eggetarian" -> "eggetarian", "non-veg"/"chicken"/"meat" -> "nonveg", "jain" -> "jain"
- allergen_mentions (array of strings, optional): allergens to exclude (e.g. "peanut", "dairy", "milk", "gluten", "soy", "tree_nut", "nuts", "shellfish")
- limits (array of {amount, comparison: "lt"|"lte", scope: "order"|"unit"|"person", diners?}, optional):
  - "less than 250" / "below 250" / "under 250" -> comparison="lt" (or "lte" for "up to", "at most", "within", "300 ke andar")
  - Use scope="unit" for per-dish price limits (e.g. "dishes less than 250"), scope="order" for total order/cart budget, scope="person" (with diners) for per-person caps
- max_eta (integer >= 0, optional): maximum delivery time in minutes
- preference_changes (array of {attribute, value}, optional):
  - {"attribute": "cuisine", "value": "<cuisine name>"} for ANY cuisine filter (e.g. "South Indian", "North Indian", "Chinese", "Biryani", "Desserts", "Healthy", "Seafood", "Street Food")
  - {"attribute": "min_rating", "value": "<number>"} for ANY rating filter (e.g. "rating above 4.5" / "4.5+ stars" -> {"attribute": "min_rating", "value": "4.5"})
  - {"attribute": "restaurant", "value": "<restaurant name>"} when filtering by a restaurant name
- evidence_spans (required array of {field, text}): each text MUST be an exact substring from user_text
- unresolved_terms (required array of strings): MUST be [] whenever the request maps to the supported fields above. NEVER put cuisine, rating, price, ETA, diet/veg, allergens, or restaurant names into unresolved_terms.

Rules:
- Understand Hindi, Roman Hindi, and English in the same sentence. Preserve evidence spans in their original script.
- Write positive_query in English or common Latin-script dish names (e.g. "मसाला डोसा दिखाओ" -> "masala dosa"). Keep quantities, cuisine, rating, diet, ETA, and price limits in their typed fields.
- Interpret Hindi number words and digits ("do", "teen", "दो"). Clarify fractional or ambiguous quantities rather than rounding.
- Preserve negation ("bina", "nahi", "without", "no"). Do not put excluded items in positive_query. If an exclusion is not a supported diet or allergen (e.g. "bina pyaaz" alone), use action="clarify" with the exact phrase in unresolved_terms.
- Speech or text saying yes, haan, or confirm is never an order approval (use action="clarify").
- Only extract what the user explicitly stated in the current turn. Never invent defaults, identity, totals, or approval flags.
Return ONLY valid JSON."""


# The detailed relative-edit rules only apply once a cart exists.
DISCOVERY_PROMPT = """Parse English/Hindi/Hinglish food requests as JSON. Output only stated fields.
action: search for recommendations, meal requests, dishes, cravings or filters. Use add only
for explicit cart/order requests naming a dish. Other actions: menu, browse, view_cart,
preview, track, cancel, remove, replace, clear, set_constraints, update (quantity edits),
clarify (ambiguous references, bare approval, unsupported exclusions). Never approve.
positive_query: singular dish keywords in English, omit generic words, meal times and
adjectives. For a cuisine or category use cuisine instead. Keep named dishes together.
restaurant: exact requested venue name including numbers, separate from dish.
Use search for food requests with restrictions. Use menu only for a specific venue.
Use set_constraints only to save preferences, not for finding meals. For a vague request
with no preferences use clarify with empty unresolved_terms. Never omit a named dish.
target_reference: explicit ID, menu venue or edit target. quantity: positive integer.
quantity_operation: set/increment/decrement. dietary_additions: array of veg/nonveg/jain/eggetarian.
allergen_mentions: array of exclusions only. Preserve negations. max_eta: integer minutes.
min_rating: number. limits: array of {amount:number,comparison:lt for under or lte for
up to,scope:order or unit or person (include diners)}. Use order unless per-item or per-person.
evidence_spans: array of {field,text} quoting exact substrings. unresolved_terms: [] except
unsupported requirements. Never invent filters, defaults, or IDs."""


class InterpretationError(ValueError):
    """Raised when model output fails contract or span validation."""


_RATING_TERM_RE = re.compile(
    r"(?:rating\s*(?:above|over|at\s*least|>=?|>|of)?\s*(\d(?:\.\d+)?)|(\d(?:\.\d+)?)\s*\+?\s*stars?)",
    re.IGNORECASE,
)
_ETA_TERM_RE = re.compile(
    r"(?:eta|delivery|under|within|less\s+than|below|in)?\s*(\d{1,3})\s*(?:min|mins|minutes)\b",
    re.IGNORECASE,
)


def _normalize_spaces(text: str) -> str:
    return " ".join(text.lower().split())


def _clean_payload(payload: dict[str, Any]) -> dict[str, Any]:
    cleaned: dict[str, Any] = {}
    prefs: list[dict[str, str]] = []
    if isinstance(payload.get("preference_changes"), list):
        for item in payload["preference_changes"]:
            if isinstance(item, dict) and item.get("attribute") and item.get("value") is not None:
                prefs.append({"attribute": str(item["attribute"]).strip(), "value": str(item["value"]).strip()})

    for top_key, attr_name in (("cuisine", "cuisine"), ("min_rating", "min_rating"), ("rating", "min_rating"), ("restaurant", "restaurant")):
        val = payload.get(top_key)
        if type(val) in (str, int, float) and str(val).strip():
            if not any(p["attribute"].lower() == attr_name for p in prefs):
                prefs.append({"attribute": attr_name, "value": str(val).strip()})

    for key, value in payload.items():
        if key in ("cuisine", "min_rating", "rating", "restaurant", "preference_changes"):
            continue
        if value is None:
            continue
        if key in ("evidence_spans", "unresolved_terms"):
            cleaned[key] = value
        elif isinstance(value, str) and not value.strip():
            continue
        elif isinstance(value, list) and len(value) == 0:
            continue
        else:
            cleaned[key] = value

    remaining_unresolved: list[str] = []
    for term in cleaned.get("unresolved_terms", []):
        if not isinstance(term, str) or not term.strip():
            continue
        r_match = _RATING_TERM_RE.search(term)
        if r_match:
            val = r_match.group(1) or r_match.group(2)
            if not any(p["attribute"].lower() == "min_rating" for p in prefs):
                prefs.append({"attribute": "min_rating", "value": val})
            continue
        e_match = _ETA_TERM_RE.search(term)
        if e_match and "max_eta" not in cleaned:
            cleaned["max_eta"] = int(e_match.group(1))
            continue
        remaining_unresolved.append(term.strip())

    if prefs:
        cleaned["preference_changes"] = prefs
    cleaned["unresolved_terms"] = remaining_unresolved
    cleaned.setdefault("evidence_spans", [])
    if cleaned.get("action") == "clarify" and not remaining_unresolved and (
        prefs or cleaned.get("positive_query") or cleaned.get("limits") or cleaned.get("dietary_additions") or "max_eta" in cleaned
    ):
        cleaned["action"] = "search"
    return cleaned


def validate_intent_delta(payload: dict[str, Any], user_text: str) -> dict[str, Any]:
    """Validate an intent delta against contracts/intent.schema.json and source spans."""
    cleaned = _clean_payload(payload)
    if not validate("Intent", cleaned):
        raise InterpretationError("Intent output failed urn:twiggy:intent:v1 schema validation")

    lowered = _normalize_spaces(user_text)
    for span in cleaned.get("evidence_spans", []):
        if _normalize_spaces(span["text"]) not in lowered:
            raise InterpretationError(f"Evidence span not found in user text: {span['text']}")

    return cleaned


def _parse_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            try:
                parsed = json.loads(text[start : end + 1])
            except json.JSONDecodeError as exc:
                raise InterpretationError("Interpreter returned non-JSON output") from exc
        else:
            raise InterpretationError("Interpreter returned non-JSON output")

    if not isinstance(parsed, dict):
        raise InterpretationError("Interpreter output must be a JSON object")
    return parsed


def interpret_turn(
    user_text: str,
    context: dict[str, Any],
    api_key: str,
    model: str,
    client: Any = None,
    fallback_model: str | None = None,
) -> dict[str, Any]:
    """Invoke Groq to extract a validated intent delta from minimized user text."""
    if not user_text.strip():
        raise InterpretationError("Empty user_text cannot be interpreted")

    prompt = json.dumps({"user_text": user_text, "context": context}, ensure_ascii=False)
    http_client = client or httpx
    attempts: list[tuple[str, bool]] = [(model, True)]
    if fallback_model and fallback_model != model:
        attempts.append((fallback_model, True))
    attempts.append((model, False))

    last_error: Exception | None = None
    for idx, (target_model, use_json_mode) in enumerate(attempts):
        body: dict[str, Any] = {
            "model": target_model,
            "messages": [
                {"role": "system", "content": INTERPRET_SYSTEM_PROMPT if context.get("cart_items") else DISCOVERY_PROMPT},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.0,
        }
        if target_model.startswith("openai/gpt-oss-"):
            body["reasoning_effort"] = "low"
        if use_json_mode:
            body["response_format"] = {"type": "json_object"}
        try:
            response = http_client.post(
                GROQ_CHAT_COMPLETIONS_URL,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=30.0,
            )
            response.raise_for_status()
            data = response.json()
            raw_text = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
            parsed = _parse_json_object(raw_text)
            return validate_intent_delta(parsed, user_text)
        except InterpretationError as exc:
            last_error = exc
            logger.warning(
                "Groq /interpret attempt %d validation failed (model=%s, json_mode=%s): %s",
                idx + 1,
                target_model,
                use_json_mode,
                exc,
            )
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            last_error = exc
            logger.warning(
                "Groq /interpret attempt %d failed (model=%s, json_mode=%s, status=%s)",
                idx + 1,
                target_model,
                use_json_mode,
                status,
            )
            if status in (401, 403, 429):
                raise
            # Retry on 400 (e.g. json_validate_failed) or transient 5xx.
            if status not in (400, 500, 502, 503, 504):
                raise
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last_error = exc
            logger.warning(
                "Groq /interpret attempt %d transport error (model=%s): %s",
                idx + 1,
                target_model,
                type(exc).__name__,
            )

    if last_error is not None:
        raise last_error
    raise InterpretationError("Interpreter failed without a response")
