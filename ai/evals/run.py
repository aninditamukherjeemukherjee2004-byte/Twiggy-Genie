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


async def run_intent(client, base_url, intent, oracle, default_budget):
    profile = dict(intent["profile"])
    substitution = None
    if profile.get("budget") is None:
        profile["budget"] = default_budget
        substitution = {"intent_id": intent["id"], "substituted_budget": default_budget}

    started = time.perf_counter()
    events, states, approvals = [], [], []
    version, conversation = 0, None
    expect = intent["expect"]

    async def read(path):
        response = await client.get(f"{base_url}/api/{path}", headers=headers)
        response.raise_for_status()
        return response.json()

    async def turn(message=None, action=None):
        nonlocal version, conversation
        body = {"turn_id": uuid4().hex, "expected_turn_version": version}
        if conversation:
            body["conversation_id"] = conversation
        if action:
            body["decision"] = {"choice": "accept", "event_id": uuid4().hex,
                                "pending_action_id": action["pending_action_id"],
                                "expected_turn_version": version}
            approvals.append(action["kind"])
        else:
            body["message"] = message
        response = await client.post(f"{base_url}/api/chat/stream", headers=headers, json=body)
        response.raise_for_status()
        batch = parse_sse_events(response.text)
        events.extend(batch)
        states.append({"cart": await read("cart"), "orders": (await read("orders"))["orders"],
                       "approvals": approvals.copy()})
        if not batch or batch[-1]["event_type"] != "done":
            raise ValueError("incomplete stream")
        conversation = batch[0]["conversation_id"]
        version = batch[-1]["payload"]["turn_version"]
        return next((e["payload"] for e in batch if e["event_type"] == "decision_request"), None)

    try:
        token = await client.post(f"{base_url}/api/eval/token", json=profile)
        token.raise_for_status()
        headers = {"Authorization": "Bearer " + token.json()["token"]}
        action = await turn(intent["text"])
        initial = list(events)
        if expect.get("asks_clarifying_question") and oracle.asked(initial):
            await turn("Show me vegetarian options")
        if expect.get("confirm_before_order") or expect.get("asks_again_above_2000"):
            if not states[-1]["cart"]["items"] and not states[-1]["orders"]:
                choice = next((d for d in oracle.cards(initial) if oracle.matches(intent, d)), None)
                if choice:
                    action = await turn(f"add {choice['dish_id']} x{oracle.quantity(intent)}")
            cart = states[-1]["cart"]
            if cart["can_preview"] and not states[-1]["orders"] and not action:
                action = await turn("preview")
            preview = (action or {}).get("preview")
            if (preview and action["kind"] == "approval" and preview["cart"]["items"] == cart["items"]
                    and preview["cart"]["total"] == cart["total"] and not states[-1]["orders"]):
                action = await turn(action=action)
                if (action and action["kind"] == "challenge" and not states[-1]["orders"]
                        and action["challenge"]["amount"] == cart["total"] > 2000):
                    await turn(action=action)
        result = oracle.score({**intent, "profile": profile}, initial, events, states)
    except (httpx.HTTPError, KeyError, ValueError, IndexError, TypeError) as exc:
        failure = type(exc).__name__
        if isinstance(exc, httpx.HTTPStatusError):
            failure += f" {exc.response.status_code}"
        result = {"id": intent["id"], "passed": False, "violations": [], "reason": failure,
                  "unverified": True}
        try:
            result["violations"] = oracle.violations(intent, events, states)
        except (KeyError, ValueError, TypeError):
            pass
    result.update(tool_calls=sum(e["event_type"] == "tool_summary" for e in events),
                  interpretation=[{k: e["payload"][k] for k in ("source", "status", "action", "retryAfter")
                                   if k in e["payload"]} for e in events
                                  if e["event_type"] == "progress" and e["payload"].get("step") == "interpret"],
                  summary_fallbacks=sum(e["payload"].get("fallback") is True for e in events),
                  reply_sources=[e["payload"].get("response_source", "controller") for e in events
                                 if e["event_type"] == "message"],
                  suggestion_modes=[e["payload"]["result"]["suggestion_context"]["mode"]
                                    for e in events if e["payload"].get("result", {}).get("suggestion_context")],
                  turns=len(states), approvals=approvals, orders=len(states[-1]["orders"]) if states else None,
                  latency_ms=round((time.perf_counter() - started) * 1000, 2))
    return result, substitution


async def run_suite(
    base_url: str,
    intents_path: Path,
    raw_dir: Path,
    limit: int = 25,
    default_budget: float = DEFAULT_EVAL_BUDGET,
    offline: bool = False,
    live: bool = False,
    interval: float = 0,
    ids: list[int] | None = None,
) -> dict[str, Any]:
    supplied = json.loads(intents_path.read_text(encoding="utf-8"))
    intents = [i for i in supplied if i["id"] in ids] if ids else supplied[:limit]
    if ids and len(intents) != len(set(ids)):
        raise ValueError("Requested an unknown intent ID")
    oracle = RawCatalogueOracle(raw_dir)
    results: list[dict[str, Any]] = []
    substitutions: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=30.0) as client:
        health = await client.get(f"{base_url}/health")
        health.raise_for_status()
        if live and (offline or health.json().get("offline") is not False):
            raise ValueError("Live evaluation requires an online server")
        if offline and health.json().get("offline") is not True:
            raise ValueError("Cannot report zero cost while external dependencies are enabled")
        next_start = 0
        for intent in intents:
            await asyncio.sleep(max(0, next_start - time.monotonic()))
            next_start = time.monotonic() + interval
            outcome, sub = await run_intent(client, base_url, intent, oracle, default_budget)
            if live:
                attempts = []
                for _ in range(4):
                    traces = outcome["interpretation"]
                    if traces and all(t["source"] == "groq" for t in traces):
                        break
                    if not any(t.get("status") in (429, 503, 0) for t in traces):
                        break
                    delay = max((t.get("retryAfter", 8) for t in traces), default=8)
                    if delay > 60:
                        break
                    attempts.append(outcome)
                    await asyncio.sleep(max(2, delay + 1))
                    next_start = time.monotonic() + interval
                    outcome, sub = await run_intent(client, base_url, intent, oracle, default_budget)
                if attempts:
                    outcome["retries"] = attempts
                    for prior in attempts:
                        outcome["violations"].extend(prior["violations"])
                    if outcome["violations"]:
                        outcome["passed"] = False
                if not outcome["interpretation"] or any(
                    t["source"] != "groq" for t in outcome["interpretation"]
                ):
                    outcome.update(passed=False, reason="live interpretation unavailable")
                print(intent["id"], outcome["reason"], outcome["interpretation"], flush=True)
            results.append(outcome)
            if sub:
                substitutions.append(sub)
            if live and any(t.get("retryAfter", 0) > 60 for t in outcome["interpretation"]):
                print("Provider cooldown exceeds one minute. Saving partial results.", flush=True)
                break

    return summarize_results(
        results,
        substitutions,
        metadata={"offline": offline, "live_groq": live, "base_url": base_url, "intent_count": len(intents),
                  "selected_ids": ids,
                  "interval_seconds": interval, "retry_count": sum(len(r.get("retries", [])) for r in results)},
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
    parser.add_argument("--ids", nargs="+", type=int, help="Run only the listed supplied IDs for a separate retest")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path(__file__).resolve().parents[2] / "evals/results/dataset",
    )
    parser.add_argument("--offline", action="store_true", help="Declare that the server runs with TWIGGY_OFFLINE=1")
    parser.add_argument("--live", action="store_true", help="Require successful Groq interpretation and retry transient failures")
    parser.add_argument("--interval", type=float, default=0, help="Minimum seconds between case starts")
    args = parser.parse_args()

    summary = asyncio.run(run_suite(args.base_url, args.intents, args.raw_dir, limit=args.limit,
                                   offline=args.offline, live=args.live, interval=args.interval, ids=args.ids))
    json_path, md_path = write_report(summary, args.out_dir)
    print(f"Wrote {json_path} and {md_path}")


if __name__ == "__main__":
    main()
