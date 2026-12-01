"""Cost per solved task, a paired bootstrap interval, and the decision rule.

The first arm in the spec is the baseline, the second the tool. Cost is never
reported without the pass rate. Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import random
from dataclasses import dataclass, field

# Fixed before any run (see the study plan): promote only for a clear, large saving.
PROMOTE_REDUCTION = 0.15


@dataclass
class ArmTotals:
    runs: int = 0
    solved: int = 0
    cost_usd: float = 0.0

    @property
    def cost_per_solved(self) -> float | None:
        return self.cost_usd / self.solved if self.solved > 0 else None

    @property
    def pass_rate(self) -> float | None:
        return self.solved / self.runs if self.runs > 0 else None


@dataclass
class Report:
    baseline: str
    tool: str
    totals: dict[str, ArmTotals]
    per_task: dict[str, dict[str, ArmTotals]]
    change: float | None
    interval: tuple[float, float] | None
    decision: str
    missing_cost: int
    notes: list[str] = field(default_factory=list)


def _totals(rows: list[dict]) -> ArmTotals:
    t = ArmTotals()
    for r in rows:
        t.runs += 1
        t.solved += 1 if r["passed"] else 0
        t.cost_usd += float(r["cost_usd"])
    return t


def _change(base: ArmTotals, tool: ArmTotals) -> float | None:
    """Relative change in cost per solved task, tool against baseline: -0.2 is 20% cheaper."""
    a, b = base.cost_per_solved, tool.cost_per_solved
    if a is None or b is None or a == 0:
        return None
    return b / a - 1


def bootstrap(
    rows: list[dict], baseline: str, tool: str, samples: int = 5000, seed: int = 1
) -> tuple[float, float] | None:
    """95% interval of the change, resampling tasks (each with all its runs in both arms)."""
    tasks = sorted({r["task"] for r in rows})
    by_task = {
        t: {
            arm: [r for r in rows if r["task"] == t and r["arm"] == arm] for arm in (baseline, tool)
        }
        for t in tasks
    }
    rng = random.Random(seed)
    changes = []
    for _ in range(samples):
        pick = [rng.choice(tasks) for _ in tasks]
        base = _totals([r for t in pick for r in by_task[t][baseline]])
        other = _totals([r for t in pick for r in by_task[t][tool]])
        change = _change(base, other)
        if change is not None:
            changes.append(change)
    if len(changes) < samples * 0.9:
        return None
    changes.sort()
    return changes[int(0.025 * (len(changes) - 1))], changes[int(0.975 * (len(changes) - 1))]


def decide(base: ArmTotals, tool: ArmTotals, change: float | None, interval) -> str:
    if change is None:
        return "no verdict: an arm solved nothing"
    if tool.solved < base.solved or change > 0:
        return "drop or rework"
    if change <= -PROMOTE_REDUCTION and interval is not None and interval[1] < 0:
        return "promote"
    return "keep as prototype"


def build_report(rows: list[dict], arms: list[str], samples: int = 5000) -> Report:
    baseline, tool = arms
    priced = [r for r in rows if isinstance(r.get("cost_usd"), (int, float))]
    missing = len(rows) - len(priced)
    totals = {arm: _totals([r for r in priced if r["arm"] == arm]) for arm in arms}
    per_task: dict[str, dict[str, ArmTotals]] = {}
    for task in sorted({r["task"] for r in priced}):
        per_task[task] = {
            arm: _totals([r for r in priced if r["task"] == task and r["arm"] == arm])
            for arm in arms
        }
    change = _change(totals[baseline], totals[tool])
    interval = bootstrap(priced, baseline, tool, samples) if len(per_task) >= 2 else None
    notes = []
    if missing:
        notes.append(f"{missing} run(s) reported no cost and are left out of every figure.")
    if len(per_task) < 2:
        notes.append("An interval needs at least two tasks.")
    elif interval is None:
        notes.append(
            "No interval: in more than 1 resample in 10 an arm solved nothing. "
            "More tasks or repeats are needed."
        )
    unpaired = [t for t, arm in per_task.items() if any(arm[a].runs == 0 for a in arms)]
    if unpaired:
        notes.append(f"Tasks without runs in both arms: {', '.join(unpaired)}.")
    return Report(
        baseline=baseline,
        tool=tool,
        totals=totals,
        per_task=per_task,
        change=change,
        interval=interval,
        decision=decide(totals[baseline], totals[tool], change, interval),
        missing_cost=missing,
        notes=notes,
    )


def _money(value: float | None) -> str:
    return "-" if value is None else f"${value:.4f}"


def _pct(value: float | None) -> str:
    return "-" if value is None else f"{value * 100:+.1f}%"


def format_report(report: Report) -> str:
    arms = [report.baseline, report.tool]
    lines = [f"Arms: {report.baseline} (baseline) and {report.tool} (tool)."]
    lines.append("")
    lines.append(
        f"{'task':<24}" + "".join(f"{a + ' solved':>18}{a + ' $/solved':>20}" for a in arms)
    )
    for task, by_arm in report.per_task.items():
        cells = "".join(
            f"{f'{t.solved}/{t.runs}':>18}{_money(t.cost_per_solved):>20}"
            for t in (by_arm[a] for a in arms)
        )
        lines.append(f"{task:<24}{cells}")
    cells = "".join(
        f"{f'{t.solved}/{t.runs}':>18}{_money(t.cost_per_solved):>20}"
        for t in (report.totals[a] for a in arms)
    )
    lines.append(f"{'all':<24}{cells}")
    lines.append("")
    interval = (
        "-"
        if report.interval is None
        else f"{_pct(report.interval[0])} to {_pct(report.interval[1])}"
    )
    lines.append(f"Change in cost per solved task: {_pct(report.change)} (95% interval {interval})")
    lines.append(f"Decision: {report.decision}")
    lines.extend(report.notes)
    return "\n".join(lines)
