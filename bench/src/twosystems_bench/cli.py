"""twosystems-bench: plan, run and report a paired billed-cost study.

Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .runner import read_results, run_study
from .spec import SpecError, load_spec, plan_runs
from .stats import build_report, format_report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="twosystems-bench", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p_plan = sub.add_parser("plan", help="list the runs in the order they will run")
    p_plan.add_argument("spec", type=Path)
    p_run = sub.add_parser("run", help="run the runs not done yet, one at a time")
    p_run.add_argument("spec", type=Path)
    p_run.add_argument("--out", type=Path, default=None, help="results folder (default out/<name>)")
    p_run.add_argument("--limit", type=int, default=None, help="run at most this many now")
    p_run.add_argument("--keep-workdirs", action="store_true", help="keep each run's copy")
    p_run.add_argument("--yes", action="store_true", help="confirm that the runs may spend money")
    p_report = sub.add_parser("report", help="cost per solved task and the decision")
    p_report.add_argument("spec", type=Path)
    p_report.add_argument("--out", type=Path, default=None)
    args = parser.parse_args(argv)

    try:
        spec = load_spec(args.spec)
    except SpecError as error:
        print(f"spec: {error}", file=sys.stderr)
        return 2
    out = args.out if getattr(args, "out", None) else Path("out") / spec.name

    if args.command == "plan":
        runs = plan_runs(spec)
        for r in runs:
            print(f"{r.order:>4}  {r.task:<24} {r.arm:<16} repeat {r.repeat}")
        print(f"{len(runs)} runs: {len(spec.tasks)} tasks x 2 arms x {spec.repeats} repeats.")
        return 0

    if args.command == "run":
        if not args.yes:
            print(
                "Runs call the agent for real and may spend money. Set a spending cap with your "
                "provider, then add --yes.",
                file=sys.stderr,
            )
            return 2
        run_study(spec, out, args.limit, args.keep_workdirs)
        return 0

    rows = read_results(out / "results.jsonl")
    if not rows:
        print(f"No results in {out / 'results.jsonl'} yet.")
        return 0
    print(format_report(build_report(rows, [a.name for a in spec.arms])))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
