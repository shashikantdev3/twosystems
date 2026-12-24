"""Step 3: join the labels to the alarms and score them, as fixed in PLAN.md.

    python score.py DATA [--out out] [--set test]

Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import statistics
from collections.abc import Callable
from pathlib import Path

SAMPLES = 2000
Run = dict
Flag = Callable[[Run], bool]


def load_runs(data: Path, out: Path, which: str) -> list[Run]:
    labels_file = data / "data" / "traj_data_v2_all89tasks.json"
    labels = {x["case_id"]: x for x in json.loads(labels_file.read_text(encoding="utf-8"))}
    lines = (out / "alarms.jsonl").read_text(encoding="utf-8").splitlines()
    runs = [r for r in map(json.loads, lines) if r["set"] == which]
    for run in runs:
        label = labels[run["run"]]
        run["failed"] = "t_commit" in label
        thrash = run["failed"] and label["tail_dominant_behavior"] == "thrash_repeat"
        repeat = run["failed"] and "repeated_command" in (label["forewarning_types"] or [])
        run["stuck"] = thrash or repeat
        run["strict"] = thrash
        starts = [label["t_commit"]] if thrash else []
        if repeat:
            starts.append(label["forewarning_first_step"])
        run["start"] = min(starts) if starts else None
        run["alarms"] = [m["calls"] for m in run["moments"] if m["band"] == "act"]
        run["talkative"] = [m["calls"] for m in run["moments"] if m["band"] != "silent"]
    return runs


def counting(runs: list[Run], flagged: int, key: str) -> tuple[float, int]:
    """Counting steps: the stuck runs among the `flagged` runs with the most calls, and N.

    Runs with the same number of calls share the last places evenly, which is the same
    as interpolating between two values of N.
    """
    by_calls: dict[int, list[int]] = collections.defaultdict(lambda: [0, 0])
    for run in runs:
        group = by_calls[run["calls"]]
        group[0] += 1
        group[1] += run[key]
    found = 0.0
    left = flagged
    limit = 0
    for calls in sorted(by_calls, reverse=True):
        size, positive = by_calls[calls]
        limit = calls
        if size > left:
            found += positive * left / size
            break
        found += positive
        left -= size
        if left == 0:
            break
    return found, limit


def counts(runs: list[Run], key: str, flag: Flag) -> tuple[int, int, int, float, int]:
    """Flagged runs, flagged and stuck, stuck, stuck by counting steps, and its N."""
    flagged = sum(flag(r) for r in runs)
    right = sum(flag(r) and r[key] for r in runs)
    positive = sum(r[key] for r in runs)
    found, limit = counting(runs, flagged, key) if flagged else (0.0, 0)
    return flagged, right, positive, found, limit


def interval(value: float, samples: list[float]) -> str:
    """A percentage with its 95% bootstrap interval."""
    ordered = sorted(samples)
    low, high = ordered[int(0.025 * len(ordered))], ordered[int(0.975 * len(ordered)) - 1]
    return f"{100 * value:.1f}% ({100 * low:.1f} to {100 * high:.1f})"


def compare(title: str, runs: list[Run], key: str, flag: Flag) -> None:
    """Rules against counting steps at the same number of flagged runs, resampling whole tasks."""
    flagged, right, positive, found, limit = counts(runs, key, flag)
    share = 100 * positive / len(runs)
    print(f"\n{title}\n  {len(runs)} runs, {positive} stuck ({share:.1f}%), {flagged} flagged")
    by_task: dict[str, list[Run]] = collections.defaultdict(list)
    for run in runs:
        by_task[run["task"]].append(run)
    tasks = sorted(by_task)
    rnd = random.Random(1)
    samples: dict[str, list[float]] = collections.defaultdict(list)
    for _ in range(SAMPLES):
        sample = [r for t in rnd.choices(tasks, k=len(tasks)) for r in by_task[t]]
        k, t, p, c, _limit = counts(sample, key, flag)
        if k == 0 or p == 0:
            continue
        samples["precision"].append(t / k)
        samples["recall"].append(t / p)
        samples["counting precision"].append(c / k)
        samples["precision difference"].append((t - c) / k)
        samples["recall difference"].append((t - c) / p)
    precision = interval(right / flagged, samples["precision"])
    recall = interval(right / positive, samples["recall"])
    print(f"  flagged: precision {precision}, {right} of {flagged}; recall {recall}")
    precision = interval(found / flagged, samples["counting precision"])
    print(
        f"  counting to {limit - 1}: precision {precision}, {found:.1f} of {flagged}; "
        f"recall {100 * found / positive:.1f}%"
    )
    precision = interval((right - found) / flagged, samples["precision difference"])
    recall = interval((right - found) / positive, samples["recall difference"])
    print(f"  DIFFERENCE: precision {precision}; recall {recall}")


def false_alarms(runs: list[Run], key: str, alarms: str) -> None:
    calm = [r for r in runs if not r[key]]
    passed = [r for r in runs if not r["failed"]]
    per_run = sum(len(r[alarms]) for r in calm) / len(calm)
    print(
        f"  false alarms: {per_run:.3f} per run that is not stuck; "
        f"{sum(bool(r[alarms]) for r in calm)} of {len(calm)} such runs had one; "
        f"{sum(bool(r[alarms]) for r in passed)} of {len(passed)} passed runs had one"
    )


def timing(runs: list[Run], key: str, alarms: str) -> None:
    """How many calls were left after the first alarm, in stuck runs that were flagged."""
    flagged, *_, limit = counts(runs, key, lambda r: bool(r[alarms]))
    hits = [r for r in runs if r[alarms] and r[key]]
    counted = [r["calls"] - (limit - 1) for r in runs if r["calls"] >= limit and r[key]]
    if not hits or not counted:
        return
    left = statistics.median(r["calls"] - r[alarms][0] for r in hits)
    first = statistics.median(r[alarms][0] for r in hits)
    late = sum(any(r["stepOf"][a] > r["start"] for a in r[alarms]) for r in hits)
    print(
        f"  calls left after the first alarm, median: rules {left} (first alarm at call {first}), "
        f"counting {statistics.median(counted)} (at call {limit - 1})\n"
        f"  an alarm after the labelled start in {late} of {len(hits)} flagged stuck runs"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Score the stuck rules against counting steps.")
    parser.add_argument("data", type=Path, help="your copy of cli_trajectory_analysis")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "out")
    parser.add_argument("--set", choices=["dev", "test"], default="test")
    args = parser.parse_args()

    runs = load_runs(args.data, args.out, args.set)
    main_group = [r for r in runs if r["main"]]
    every = [r for r in runs if r["logged"]]

    def rules(run: Run) -> bool:
        return bool(run["alarms"])

    def guard(run: Run) -> bool:
        return bool(run["guard"])

    print(f"{args.set} set: {len(runs)} runs on {len({r['task'] for r in runs})} tasks")
    compare("DECIDING TEST: main group, main label", main_group, "stuck", rules)
    false_alarms(main_group, "stuck", "alarms")
    timing(main_group, "stuck", "alarms")

    print("\nSecond looks, fixed before the test tasks were scored; they decide nothing")
    compare("thrashing label only", main_group, "strict", rules)
    calm_passed = [r for r in main_group if r["stuck"] or not r["failed"]]
    compare("stuck runs against passed runs only", calm_passed, "stuck", rules)
    compare("counting to 40 as the flag", main_group, "stuck", lambda r: r["calls"] > 40)
    compare("simple repeat guard as the flag", main_group, "stuck", guard)
    false_alarms(main_group, "stuck", "guard")
    compare("all agents, failures partly guessed from text", every, "stuck", rules)
    false_alarms(every, "stuck", "alarms")
    timing(every, "stuck", "alarms")
    for scaffold in ("openhands", "miniswe", "terminus2"):
        group = [r for r in every if r["scaffold"] == scaffold]
        compare(f"  {scaffold} only", group, "stuck", rules)
    compare("simple repeat guard, all agents", every, "stuck", guard)
    false_alarms(every, "stuck", "guard")
    compare(
        "rules with the 'unsure' band counted too (addendum)",
        main_group,
        "stuck",
        lambda r: bool(r["talkative"]),
    )
    timing(main_group, "stuck", "talkative")


if __name__ == "__main__":
    main()
