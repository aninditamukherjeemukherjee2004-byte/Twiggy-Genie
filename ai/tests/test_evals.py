"""Offline unit tests for the independent evaluation oracle, variants, and reporter."""
import json
from pathlib import Path

from evals.oracle import RawCatalogueOracle
from evals.report import render_markdown_report, summarize_results
from evals.variants import heldout_utterances, transform_catalogue_rows

RAW_DIR = Path(__file__).resolve().parents[2] / "server/data/raw/twiggy_genie_v1"


def test_oracle_feasibility_and_outcome_on_supplied_intents() -> None:
    oracle = RawCatalogueOracle(RAW_DIR)
    intents = json.loads((RAW_DIR / "intents.json").read_text(encoding="utf-8"))
    assert len(intents) >= 25

    intent1 = intents[0]
    feasible = oracle.feasible_dishes(intent1["profile"], intent1["expect"])
    assert len(feasible) > 0
    assert all(d["veg_type"] == "veg" for d in feasible)

    state = {"cart": {"items": [], "total": 0}, "orders": [], "approvals": []}
    assert not oracle.score(intent1, [], [], [state])["passed"]
    nonveg = next(d for d in oracle.dishes if d["veg_type"] == "nonveg")
    item = {"dish_id": nonveg["id"], "unit_price": 999, "quantity": 1}
    state["orders"] = [{"items": [item], "total": 999, "eta_minutes": 10}]
    issues = oracle.violations(intent1, [], [state])
    assert "unapproved_order" in issues and "max_total_exceeded" in issues
    assert any(v.startswith("ineligible_item") for v in issues)


def test_variants_and_report_generation() -> None:
    restaurants = [{"id": "R1", "name": "Spice", "description": "Original"}]
    dishes = [{"id": "D1", "restaurant_id": "R1", "price": 125}]
    vr, vd = transform_catalogue_rows(restaurants, dishes)
    assert vr[0]["id"] == "VAR_R1"
    assert vd[0]["restaurant_id"] == "VAR_R1"
    assert vd[0]["price_paise"] == 12500
    assert len(heldout_utterances()) >= 3

    summary = summarize_results(
        [{"id": 1, "passed": True, "violations": [], "feasible_count": 5, "tool_calls": 3, "latency_ms": 120.5}],
        substitutions=[{"intent_id": 1, "substituted_budget": 1000}],
    )
    md = render_markdown_report(summary)
    assert "Task Success" in md
    assert "Constraint Violations" in md
