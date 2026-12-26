"""Evaluation metrics aggregation and Markdown/JSON report formatting."""
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(ordered[idx], 2)


def summarize_results(
    results: list[dict[str, Any]],
    substitutions: list[dict[str, Any]],
    metadata: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Keep all attempts in the denominator, including infeasible requests."""
    attempted = len(results)
    passed = sum(1 for r in results if r["passed"])
    violations = sum(len(r.get("violations", [])) for r in results)
    tool_calls = [r.get("tool_calls", 0) for r in results]
    latencies = [r.get("latency_ms", 0.0) for r in results]

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "metadata": metadata or {},
        "counts": {
            "attempted": attempted,
            "passed": passed,
            "budget_substitutions": len(substitutions),
        },
        "metrics": {
            "task_success_rate": round(passed / attempted, 4) if attempted else 0.0,
            "provider_cost_usd": 0 if (metadata or {}).get("offline") else None,
            "constraint_violations": violations,
            "avg_tool_calls": round(sum(tool_calls) / attempted, 2) if attempted else 0.0,
            "median_latency_ms": percentile(latencies, 50),
            "p95_latency_ms": percentile(latencies, 95),
        },
        "substitutions": substitutions,
        "cases": results,
    }


def render_markdown_report(summary: dict[str, Any]) -> str:
    """Render a concise Markdown evaluation report."""
    m = summary["metrics"]
    c = summary["counts"]
    lines = [
        "# Twiggy Genie Evaluation Report",
        "",
        f"- **Generated:** {summary['generated_at']}",
        f"- **Attempted:** {c['attempted']}",
        f"- **Provider cost:** {'USD 0 (offline)' if m['provider_cost_usd'] == 0 else 'Unavailable'}",
        f"- **Task Success:** {c['passed']}/{c['attempted']} ({m['task_success_rate'] * 100:.1f}%)",
        f"- **Constraint Violations:** {m['constraint_violations']}",
        f"- **Average Tool Calls:** {m['avg_tool_calls']}",
        f"- **Latency (p50 / p95):** {m['median_latency_ms']} ms / {m['p95_latency_ms']} ms",
        f"- **Budget Substitutions Logged:** {c['budget_substitutions']}",
    ]
    if summary["metadata"].get("live_groq"):
        live = sum(any(t["source"] == "groq" for t in r["interpretation"]) for r in summary["cases"])
        lines.extend([
            f"- Cases with Groq interpretation: {live}/{c['attempted']}",
            f"- Additional attempts: {summary['metadata']['retry_count']}",
            "- Latency and tool counts use the final attempt per case, excluding pacing and retry delays.",
        ])
    return "\n".join(lines) + "\n"


def write_report(summary: dict[str, Any], out_dir: Path, stem: str = "latest") -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / f"{stem}.json"
    md_path = out_dir / f"{stem}.md"
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    md_path.write_text(render_markdown_report(summary), encoding="utf-8")
    return json_path, md_path
