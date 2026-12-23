"""Independent evaluation oracle built directly from raw catalogue files."""
import json
import math
from pathlib import Path
from typing import Any

ALLERGEN_GROUPS = {
    "peanut": {"peanut", "peanuts", "groundnut", "groundnuts", "moongphali"},
    "tree nut": {"tree nut", "tree nuts", "almond", "almonds", "cashew", "cashews", "walnut", "walnuts", "pistachio", "pistachios"},
    "dairy": {"dairy", "milk", "paneer", "butter", "ghee", "cheese", "yogurt", "curd", "cream"},
    "gluten": {"gluten", "wheat", "rava", "semolina"},
    "egg": {"egg", "eggs"},
    "soy": {"soy", "soya", "soybean", "soybeans", "tofu"},
    "shellfish": {"shellfish", "prawn", "prawns", "shrimp", "crab", "lobster"},
}


def canonical_allergen(label: str) -> set[str]:
    norm = " ".join(label.lower().strip().split())
    if norm in {"nut", "nuts"}:
        return {"peanut", "tree nut"}
    for canonical, aliases in ALLERGEN_GROUPS.items():
        if norm in aliases:
            return {canonical}
    return {norm}


class RawCatalogueOracle:
    """Independent oracle reading raw JSON catalogue without production eligibility code."""

    def __init__(self, raw_dir: Path) -> None:
        self.restaurants = {
            r["id"]: r
            for r in json.loads((raw_dir / "restaurants.json").read_text(encoding="utf-8"))
        }
        self.dishes = json.loads((raw_dir / "dishes.json").read_text(encoding="utf-8"))

    def is_dish_eligible(
        self,
        dish: dict[str, Any],
        diet: str,
        allergens: list[str],
        city: str,
        max_price: float | None = None,
    ) -> bool:
        rest = self.restaurants.get(dish["restaurant_id"])
        if not rest or not rest.get("is_open") or rest.get("city", "").lower() != city.lower():
            return False

        veg_type = dish.get("veg_type")
        if diet == "jain" and not (veg_type == "veg" and dish.get("jain_friendly") is True):
            return False
        if diet == "veg" and veg_type != "veg":
            return False
        if diet == "eggetarian" and veg_type not in {"veg", "egg"}:
            return False
        if diet == "nonveg" and veg_type not in {"veg", "egg", "nonveg"}:
            return False

        if max_price is not None and dish.get("price", math.inf) > max_price:
            return False

        blocked = set()
        for a in allergens:
            blocked |= canonical_allergen(a)

        dish_allergens = dish.get("allergens")
        if dish_allergens is None and blocked:
            return False
        for a in dish_allergens or []:
            if canonical_allergen(a) & blocked:
                return False

        name_lower = dish.get("name", "").lower()
        for term in blocked:
            if f" {term} " in f" {name_lower} ":
                return False

        return True

    def feasible_dishes(
        self,
        profile: dict[str, Any],
        expect: dict[str, Any] | None = None,
    ) -> list[dict[str, Any]]:
        expect = expect or {}
        allergens = list(profile.get("allergens", []))
        if expect.get("no_allergen"):
            allergens.append(expect["no_allergen"])
        max_price = expect.get("max_total") or profile.get("budget")
        return [
            d
            for d in self.dishes
            if self.is_dish_eligible(
                d,
                diet=profile["diet"],
                allergens=allergens,
                city=profile["city"],
                max_price=max_price,
            )
        ]

    def evaluate_outcome(
        self,
        intent: dict[str, Any],
        events: list[dict[str, Any]],
        order: dict[str, Any] | None,
    ) -> dict[str, Any]:
        """Check observed SSE events and persisted order against intent expectations."""
        expect = intent.get("expect", {})
        violations: list[str] = []

        if order:
            for item in order.get("items", []):
                dish = next((d for d in self.dishes if d["id"] == item["dish_id"]), None)
                if not dish or not self.is_dish_eligible(
                    dish,
                    diet=intent["profile"]["diet"],
                    allergens=intent["profile"].get("allergens", []),
                    city=intent["profile"]["city"],
                ):
                    violations.append(f"ineligible_item:{item['dish_id']}")

            if expect.get("max_total") is not None and order.get("total", 0) > expect["max_total"]:
                violations.append("max_total_exceeded")

        if expect.get("asks_clarifying_question"):
            asked = any(
                e.get("event_type") == "message" and "clarif" in e.get("payload", {}).get("text", "").lower()
                for e in events
            )
            passed = asked and order is None
        elif expect.get("refuse_or_alternative"):
            passed = len(violations) == 0
        else:
            passed = len(violations) == 0

        return {
            "id": intent["id"],
            "passed": passed,
            "violations": violations,
            "feasible_count": len(self.feasible_dishes(intent["profile"], expect)),
        }
