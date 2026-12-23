"""End-to-end evaluation runner executing supplied intents against live REST/MCP."""
import argparse
import asyncio
import json
from pathlib import Path
import time
from typing import Any
from uuid import uuid4

import httpx

from .oracle import RawCatalogueOracle
from .report import summarize_results, write_report

DEFAULT_EVAL_BUDGET = 1000


def parse_sse_events(raw: str) -> list[dict[str, Any]]:
    events: list[dict[str, Any]] = []
    for chunk in raw.split("\n\n"):
        for line in chunk.splitlines():
            if line.startswith("data: "):
                events.append(json.loads(line[6:]))
                break
    return events


async def run_intent(
    client: httpx.AsyncClient,
    base_url: str,
    intent: dict[str, Any],
    oracle: RawCatalogueOracle,
    default_budget: float,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    profile = dict(intent["profile"])
    substitution = None
    if "budget" not in profile or profile["budget"] is None:
        profile["budget"] = default_budget
        substitution = {"intent_id": intent["id"], "substituted_budget": default_budget}

    started = time.perf_counter()
    token_res = await client.post(f"{base_url}/api/eval/token", json=profile)
    token_res.raise_for_status()
    token = token_res.json()["token"]

    stream_res = await client.post(
        f"{base_url}/api/chat/stream",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "turn_id": f"eval-{intent['id']}-{uuid4().hex[:8]}",
            "expected_turn_version": 0,
            "message": intent["text"],
        },
    )
    stream_res.raise_for_status()
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    events = parse_sse_events(stream_res.text)
    tool_calls = sum(1 for e in events if e.get("event_type") == "tool_summary")
    order_snap = next(
        (
            e["payload"]["order"]
            for e in events
            if e.get("event_type") == "snapshot" and e.get("payload", {}).get("kind") == "order"
        ),
        None,
    )

    outcome = oracle.evaluate_outcome(intent, events, order_snap)
    outcome["tool_calls"] = tool_calls
    outcome["latency_ms"] = round(elapsed_ms, 2)
    return outcome, substitution


async def run_suite(
    base_url: str,
    intents_path: Path,
    raw_dir: Path,
    limit: int = 25,
    default_budget: float = DEFAULT_EVAL_BUDGET,
) -> dict[str, Any]:
    intents = json.loads(intents_path.read_text(encoding="utf-8"))[:limit]
    oracle = RawCatalogueOracle(raw_dir)
    results: list[dict[str, Any]] = []
    substitutions: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=30.0) as client:
        for intent in intents:
            outcome, sub = await run_intent(client, base_url, intent, oracle, default_budget)
            results.append(outcome)
            if sub:
                substitutions.append(sub)

    return summarize_results(
        results,
        substitutions,
        metadata={"base_url": base_url, "intent_count": len(intents)},
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Run Twiggy Genie end-to-end evaluation")
    parser.add_argument("--base-url", default="http://localhost:3000")
    parser.add_argument(
        "--intents",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "server/data/raw/twiggy_genie_v1/intents.json",
    )
    parser.add_argument(
        "--raw-dir",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "server/data/raw/twiggy_genie_v1",
    )
    parser.add_argument("--limit", type=int, default=25)
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "evals/results/dataset",
    )
    args = parser.parse_args()

    summary = asyncio.run(run_suite(args.base_url, args.intents, args.raw_dir, limit=args.limit))
    json_path, md_path = write_report(summary, args.out_dir)
    print(f"Wrote {json_path} and {md_path}")


if __name__ == "__main__":
    main()
