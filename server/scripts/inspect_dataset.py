import json
from collections import Counter
from pathlib import Path

root = Path(__file__).resolve().parents[1] / "data/raw/twiggy_genie_v1"
restaurants, dishes, intents = [
    json.loads((root / f"{name}.json").read_text(encoding="utf8"))
    for name in ("restaurants", "dishes", "intents")
]
for rows, expected in (
    (restaurants, {f"R{i:03}" for i in range(1, 121)}),
    (dishes, {f"D{i:04}" for i in range(1, 3001)}),
    (intents, set(range(1, 41))),
):
    if len(rows) != len(expected) or {x["id"] for x in rows} != expected:
        raise ValueError("Unexpected or duplicate IDs")
    print(len(rows), sorted(set().union(*(x.keys() for x in rows))))
cities = {r["id"]: r["city"] for r in restaurants}
if Counter(d["restaurant_id"] for d in dishes) != {key: 25 for key in cities}:
    raise ValueError("Expected exactly 25 dishes per restaurant")
print(Counter(cities.values()), Counter(r["is_open"] for r in restaurants))
for key in ("veg_type", "spice_level"):
    print(key, Counter(d[key] for d in dishes))
print("Allergens", Counter(a for d in dishes for a in d["allergens"]))
print("Empty allergen lists", sum(not d["allergens"] for d in dishes))
print("Pune biryanis", sum(cities[d["restaurant_id"]] == "Pune" and
                          "biryani" in d["name"].lower() for d in dishes))
print("Spice House 7", sum(r["name"].strip().lower() == "spice house 7" for r in restaurants))
