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
    """Compute required evaluation metrics with raw and feasibility-adjusted denominators."""
    attempted = len(results)
    passed = sum(1 for r in results if r["passed"])
    feasible_cases = [r for r in results if r.get("feasible_count", 0) > 0]
    feasible_passed = sum(1 for r in feasible_cases if r["passed"])
    violations = sum(len(r.get("violations", [])) for r in results)
    tool_calls = [r.get("tool_calls", 0) for r in results]
    latencies = [r.get("latency_ms", 0.0) for r in results]

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "metadata": metadata or {},
        "counts": {
            "attempted": attempted,
            "passed": passed,
            "feasible_attempted": len(feasible_cases),
            "feasible_passed": feasible_passed,
            "budget_substitutions": len(substitutions),
        },
        "metrics": {
            "task_success_rate": round(passed / attempted, 4) if attempted else 0.0,
            "feasible_task_success_rate": (
                round(feasible_passed / len(feasible_cases), 4) if feasible_cases else 0.0
            ),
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
        f"- **Attempted:** {c['attempted']} (Feasible: {c['feasible_attempted']})",
        f"- **Task Success:** {c['passed']}/{c['attempted']} ({m['task_success_rate'] * 100:.1f}%)",
        f"- **Feasible Task Success:** {c['feasible_passed']}/{c['feasible_attempted']} ({m['feasible_task_success_rate'] * 100:.1f}%)",
        f"- **Constraint Violations:** {m['constraint_violations']}",
        f"- **Average Tool Calls:** {m['avg_tool_calls']}",
        f"- **Latency (p50 / p95):** {m['median_latency_ms']} ms / {m['p95_latency_ms']} ms",
        f"- **Budget Substitutions Logged:** {c['budget_substitutions']}",
    ]
    return "\n".join(lines) + "\n"


def write_report(summary: dict[str, Any], out_dir: Path, stem: str = "latest") -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    json_path = out_dir / f"{stem}.json"
    md_path = out_dir / f"{stem}.md"
    json_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    md_path.write_text(render_markdown_report(summary), encoding="utf-8")
    return json_path, md_path
