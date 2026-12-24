"""Step 4: two checks on the result, and how much label errors could matter.

    python check.py DATA [--out out]

1. A second program for the deciding test, sharing no code with score.py.
2. The stuck rules written again from their description, compared with what the shipped code found.
3. Label checks. Added after the result was known, so they decide nothing.

Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import argparse
import collections
import json
import random
import re
from pathlib import Path


def lines(path: Path) -> list[dict]:
    with path.open(encoding="utf-8") as file:
        return [json.loads(line) for line in file]


def difference(runs: list[dict], key: str, rnd: random.Random) -> float | None:
    """Precision of the rules minus precision of the longest runs, ties broken at random."""
    flagged = sum(r["flag"] for r in runs)
    if not flagged:
        return None
    longest = sorted(runs, key=lambda r: (-r["calls"], rnd.random()))[:flagged]
    return (sum(r["flag"] and r[key] for r in runs) - sum(r[key] for r in longest)) / flagged


def bootstrap(runs: list[dict], key: str, samples: int = 4000) -> str:
    rnd = random.Random(99)
    by_task = collections.defaultdict(list)
    for run in runs:
        by_task[run["task"]].append(run)
    tasks = list(by_task)
    values = []
    for _ in range(samples):
        sample = [r for t in rnd.choices(tasks, k=len(tasks)) for r in by_task[t]]
        value = difference(sample, key, rnd)
        if value is not None:
            values.append(value)
    values.sort()
    low, high = values[int(0.025 * len(values))], values[int(0.975 * len(values))]
    return f"{100 * low:.1f} to {100 * high:.1f}"


def longest_stuck(runs: list[dict], key: str) -> float:
    """Positive runs among the longest ones, ties shared evenly."""
    left = sum(r["flag"] for r in runs)
    found = 0.0
    for calls in sorted({r["calls"] for r in runs}, reverse=True):
        group = [r[key] for r in runs if r["calls"] == calls]
        use = min(left, len(group))
        found += sum(group) * use / len(group)
        left -= use
        if not left:
            break
    return found


def report(name: str, runs: list[dict], key: str) -> None:
    flagged = sum(r["flag"] for r in runs)
    right = sum(r["flag"] and r[key] for r in runs)
    counted = longest_stuck(runs, key)
    print(
        f"  {name}: {sum(r[key] for r in runs)} of {len(runs)} runs; rules {right} of {flagged}, "
        f"counting {counted:.1f} of {flagged}; "
        f"difference {100 * (right - counted) / flagged:.1f} ({bootstrap(runs, key)})"
    )


def signals_of(calls: list[tuple[str, bool, bool]]) -> set[str]:
    """The stuck signals, from the description in the README instead of the shipped code.

    The repeated error is left out: it needs the shipped way of telling two errors apart.
    """
    failed = collections.Counter(name for name, ok, _ in calls[-10:] if not ok and name)
    found = set()
    if any(count >= 3 for count in failed.values()):
        found.add("repeated_command")
    if len(calls) >= 10 and not any(edited for _, _, edited in calls[-10:]):
        found.add("no_file_change")
    if len(calls) >= 40:
        found.add("many_tool_calls")
    return found


def compare_rules(steps: list[list], moments: list[dict]) -> tuple[int, int]:
    """Check points where the rewritten rules and the shipped ones agree, and where they do not."""
    calls = []
    for _, tool, command, file, ok, *_ in steps:
        name = re.sub(r"\s+", " ", command.strip())[:380]
        calls.append((name, ok, bool(file) and ok and tool in ("Write", "Edit")))
    shipped = {m["calls"]: set(m["signals"]) for m in moments}
    same = different = start = 0
    last: int | None = None
    for made in range(1, len(calls)):
        if last is not None and made - last < 5:
            continue
        seen = calls[max(start, made - 80) : made]
        found = shipped.get(made, set())
        failures = sum(not ok for _, ok, _ in seen[-10:])
        error_possible = "repeated_error" not in found or failures >= 3
        if signals_of(seen) == found - {"repeated_error"} and error_possible:
            same += 1
        else:
            different += 1
        if made in shipped:
            last = start = made
    return same, different


def main() -> None:
    parser = argparse.ArgumentParser(description="Check the result with separate code.")
    parser.add_argument("data", type=Path, help="your copy of cli_trajectory_analysis")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "out")
    args = parser.parse_args()

    labels_file = args.data / "data" / "traj_data_v2_all89tasks.json"
    labels = {x["case_id"]: x for x in json.loads(labels_file.read_text(encoding="utf-8"))}
    alarms = lines(args.out / "alarms.jsonl")
    runs = [r for r in alarms if r["set"] == "test" and r["logged"]]
    for run in runs:
        label = labels[run["run"]]
        run["flag"] = any(m["band"] == "act" for m in run["moments"])
        run["failed"] = "t_commit" in label
        run["thrash"] = label.get("tail_dominant_behavior") == "thrash_repeat"
        run["repeat"] = "repeated_command" in (label.get("forewarning_types") or [])
        run["stuck"] = run["thrash"] or run["repeat"]
        uncertain = " ".join(map(str, label.get("uncertain_fields") or []))
        run["uncertain"] = bool(re.search("tail|forewarn", uncertain))
    main_group = [r for r in runs if r["main"]]

    print("1. Deciding test, second program")
    report("main group, main label", main_group, "stuck")
    flagged = sum(r["flag"] for r in main_group)
    ordered = sorted(main_group, key=lambda r: -r["calls"])[:flagged]
    longest = {r["run"] for r in ordered}
    rules_only = [r["stuck"] for r in main_group if r["flag"] and r["run"] not in longest]
    count_only = [r["stuck"] for r in main_group if r["run"] in longest and not r["flag"]]
    print(
        f"  flagged by the rules only: {len(rules_only)} runs, {sum(rules_only)} stuck; "
        f"by counting only: {len(count_only)} runs, {sum(count_only)} stuck"
    )

    print("2. Stuck rules rewritten from their description, main group, all 89 tasks")
    moments = {r["run"]: r["moments"] for r in alarms if r["main"]}
    same = different = 0
    with (args.out / "runs.jsonl").open(encoding="utf-8") as file:
        for run in map(json.loads, file):
            if run["run"] in moments:
                yes, no = compare_rules(run["steps"], moments[run["run"]])
                same += yes
                different += no
    print(f"  the same signals at {same} of {same + different} check points")

    print("3. Label checks, added after the result")
    report("'the run failed its tests' in place of the label", main_group, "failed")
    certain = [r for r in main_group if not r["uncertain"]]
    report(f"without {len(main_group) - len(certain)} uncertain runs", certain, "stuck")
    report("repeated-command label only", main_group, "repeat")


if __name__ == "__main__":
    main()
