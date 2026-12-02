"""Harness tests with a stub agent and toy git repositories: no model is called.

Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from twosystems_bench.cli import main
from twosystems_bench.runner import _fill, claude_command, fresh_copy, read_results, run_study
from twosystems_bench.spec import SpecError, load_spec, plan_runs
from twosystems_bench.stats import ArmTotals, build_report, decide, format_report

STUB = str(Path(__file__).with_name("stub_agent.py"))
GIT = ["git", "-c", "user.name=bench", "-c", "user.email=bench@example.invalid"]


def make_repo(folder: Path) -> str:
    """A repository whose add() is wrong; returns the commit."""
    folder.mkdir(parents=True)
    (folder / "calc.py").write_text("def add(a, b):\n    return a - b\n", encoding="utf-8")
    (folder / "check.py").write_text("import calc\nassert calc.add(2, 3) == 5\n", encoding="utf-8")
    subprocess.run([*GIT, "init", "-q"], cwd=folder, check=True)
    subprocess.run([*GIT, "add", "."], cwd=folder, check=True)
    subprocess.run([*GIT, "commit", "-q", "-m", "toy"], cwd=folder, check=True)
    head = subprocess.run(["git", "rev-parse", "HEAD"], cwd=folder, capture_output=True, text=True)
    return head.stdout.strip()


def write_spec(tmp: Path, **overrides) -> Path:
    commit = make_repo(tmp / "toy")
    hidden = tmp / "hidden" / "t1"
    hidden.mkdir(parents=True)
    (hidden / "hidden_check.py").write_text(
        "import calc\nassert calc.add(-1, 1) == 0\n", encoding="utf-8"
    )
    hidden2 = tmp / "hidden" / "t2"
    hidden2.mkdir(parents=True)
    (hidden2 / "hidden_check.py").write_text(
        "import calc\nassert calc.sub(3, 1) == 2\n", encoding="utf-8"
    )
    setup = [
        sys.executable,
        "-c",
        "import os; open(os.path.join(os.environ['CLAUDE_CONFIG_DIR'], 'plugin.txt'), 'w')",
    ]
    spec = {
        "name": "toy",
        "model": "claude-opus-5-5",
        "agent": [sys.executable, STUB, "{prompt}"],
        "repeats": 1,
        "seed": 7,
        "arms": [
            {"name": "plain", "env": {"STUB_COST": "0.10"}},
            {
                "name": "tool",
                "env": {"STUB_COST": "0.05"},
                "setup": [setup],
                "prompt_prefix": "Use the tool. ",
            },
        ],
        "tasks": [
            {
                "id": "t1",
                "repo": "toy",
                "commit": commit,
                "prompt": "Fix add.",
                "test": [sys.executable, "check.py"],
                "hidden_tests": "hidden/t1",
                "hidden_test": [sys.executable, "hidden_check.py"],
            },
            {
                "id": "t2",
                "repo": "toy",
                "commit": commit,
                "prompt": "Fix add and add sub.",
                "test": [sys.executable, "check.py"],
                "hidden_tests": "hidden/t2",
                "hidden_test": [sys.executable, "hidden_check.py"],
            },
        ],
    }
    spec.update(overrides)
    path = tmp / "study.json"
    path.write_text(json.dumps(spec), encoding="utf-8")
    return path


def test_a_planted_bug_is_applied_and_the_history_cannot_give_it_away(tmp_path: Path) -> None:
    path = write_spec(tmp_path)
    patch = tmp_path / "break.patch"
    patch.write_text(
        "diff --git a/check.py b/check.py\n--- a/check.py\n+++ b/check.py\n@@ -1,2 +1,2 @@\n"
        " import calc\n-assert calc.add(2, 3) == 5\n+assert calc.add(2, 3) == 6\n",
        encoding="utf-8",
    )
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw["tasks"][0].update({"break_patch": "break.patch", "fresh_history": True})
    path.write_text(json.dumps(raw), encoding="utf-8")
    task = load_spec(path).tasks[0]
    work = tmp_path / "copy"
    fresh_copy(task, tmp_path / "cache", work)
    assert "== 6" in (work / "check.py").read_text(encoding="utf-8")
    log = subprocess.run(["git", "log", "--oneline"], cwd=work, capture_output=True, text=True)
    assert log.stdout.strip().endswith("Snapshot") and len(log.stdout.strip().splitlines()) == 1
    status = subprocess.run(["git", "status", "--short"], cwd=work, capture_output=True, text=True)
    assert status.stdout == ""


def test_a_missing_break_patch_is_named(tmp_path: Path) -> None:
    path = write_spec(tmp_path)
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw["tasks"][0]["break_patch"] = "nowhere.patch"
    path.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(SpecError, match="break_patch must name a patch file"):
        load_spec(path)


def test_claude_comes_from_bench_claude_when_set(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("BENCH_CLAUDE", raising=False)
    assert claude_command() == "claude"
    monkeypatch.setenv("BENCH_CLAUDE", r"C:\Apps\claude.exe")
    assert _fill(["{claude}", "-p", "{prompt}"], {"claude": claude_command(), "prompt": "hi"}) == [
        r"C:\Apps\claude.exe",
        "-p",
        "hi",
    ]


def test_a_study_runs_each_pair_once_in_a_fixed_random_order(tmp_path: Path) -> None:
    spec = load_spec(write_spec(tmp_path))
    runs = plan_runs(spec)
    assert len(runs) == 4
    assert sorted((r.task, r.arm) for r in runs) == [
        ("t1", "plain"),
        ("t1", "tool"),
        ("t2", "plain"),
        ("t2", "tool"),
    ]
    assert [r.run_id for r in runs] == [r.run_id for r in plan_runs(spec)]


def test_runs_are_isolated_graded_with_hidden_tests_and_resumed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setenv("CLAUDE_CODE_SESSION_ID", "outer-session")
    spec = load_spec(write_spec(tmp_path))
    out = tmp_path / "out"
    first = run_study(spec, out, limit=3, say=lambda _: None)
    assert len(first) == 3
    rest = run_study(spec, out, say=lambda _: None)
    assert len(rest) == 1
    assert run_study(spec, out, say=lambda _: None) == []

    rows = {r["run_id"]: r for r in read_results(out / "results.jsonl")}
    assert set(rows) == {"t1.plain.1", "t1.tool.1", "t2.plain.1", "t2.tool.1"}
    # The stub fixes add() but never writes sub(), so only t1 passes its hidden test.
    assert rows["t1.plain.1"]["passed"] is True
    assert rows["t2.plain.1"]["visible_tests_passed"] is True
    assert rows["t2.plain.1"]["hidden_tests_passed"] is False
    assert rows["t2.plain.1"]["passed"] is False
    assert rows["t1.tool.1"]["cost_usd"] == 0.05
    assert rows["t1.tool.1"]["per_model"] == {
        "claude-opus-5-5": {"inputTokens": 10, "outputTokens": 20, "costUSD": 0.05}
    }

    for run_id, row in rows.items():
        report = json.loads((out / "runs" / run_id / "agent.stdout.txt").read_text("utf-8"))
        assert report["leaked"] is False, run_id
        assert report["plugin"] is (row["arm"] == "tool"), run_id
        assert report["prompt"].startswith("Use the tool. ") is (row["arm"] == "tool")
        assert not (out / "runs" / run_id / "work").exists()


def test_the_report_gives_cost_per_solved_task_and_the_decision(tmp_path: Path) -> None:
    spec = load_spec(write_spec(tmp_path))
    out = tmp_path / "out"
    run_study(spec, out, say=lambda _: None)
    report = build_report(read_results(out / "results.jsonl"), ["plain", "tool"], samples=500)
    assert report.totals["plain"].solved == report.totals["tool"].solved == 1
    assert report.change == pytest.approx(-0.5)
    # Task t2 is never solved, so many resamples hold no solved task: no interval, no promotion.
    assert report.interval is None
    assert report.decision == "keep as prototype"
    text = format_report(report)
    assert "Change in cost per solved task: -50.0% (95% interval -)" in text
    assert "No interval: in more than 1 resample in 10 an arm solved nothing." in text


def test_a_clear_saving_on_every_task_is_promoted() -> None:
    rows = [
        {"task": t, "arm": arm, "passed": True, "cost_usd": cost}
        for t in ("a", "b", "c")
        for arm, cost in (("plain", 1.0), ("tool", 0.6))
    ]
    report = build_report(rows, ["plain", "tool"], samples=500)
    assert report.change == pytest.approx(-0.4)
    assert report.interval == (pytest.approx(-0.4), pytest.approx(-0.4))
    assert report.decision == "promote"


@pytest.mark.parametrize(
    ("base", "tool", "change", "interval", "decision"),
    [
        (ArmTotals(6, 5, 5.0), ArmTotals(6, 4, 2.0), -0.5, (-0.6, -0.4), "drop or rework"),
        (ArmTotals(6, 5, 5.0), ArmTotals(6, 5, 6.0), 0.2, (0.1, 0.3), "drop or rework"),
        (ArmTotals(6, 5, 5.0), ArmTotals(6, 5, 4.5), -0.1, (-0.2, 0.0), "keep as prototype"),
        (ArmTotals(6, 5, 5.0), ArmTotals(6, 5, 4.0), -0.2, (-0.4, 0.05), "keep as prototype"),
        (ArmTotals(6, 5, 5.0), ArmTotals(6, 6, 4.0), -0.33, (-0.5, -0.1), "promote"),
        (
            ArmTotals(6, 0, 5.0),
            ArmTotals(6, 5, 4.0),
            None,
            None,
            "no verdict: an arm solved nothing",
        ),
    ],
)
def test_the_decision_rule(base, tool, change, interval, decision) -> None:
    assert decide(base, tool, change, interval) == decision


def test_runs_without_a_reported_cost_are_named_and_left_out() -> None:
    rows = [
        {"task": "a", "arm": "plain", "passed": True, "cost_usd": 1.0},
        {"task": "a", "arm": "tool", "passed": True, "cost_usd": None},
    ]
    report = build_report(rows, ["plain", "tool"], samples=100)
    assert report.missing_cost == 1
    assert report.decision == "no verdict: an arm solved nothing"
    assert any("reported no cost" in n for n in report.notes)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"agent": ["claude", "-p"]}, "agent must contain {prompt}"),
        ({"arms": [{"name": "only"}]}, "exactly two arms"),
        ({"repeats": 0}, "repeats must be"),
        ({"name": "has spaces"}, "name must be a short name"),
    ],
)
def test_a_bad_spec_says_what_is_wrong(tmp_path: Path, change: dict, message: str) -> None:
    with pytest.raises(SpecError, match=message):
        load_spec(write_spec(tmp_path, **change))


def test_run_asks_for_yes_before_spending(tmp_path: Path, capsys: pytest.CaptureFixture) -> None:
    spec = write_spec(tmp_path)
    assert main(["run", str(spec), "--out", str(tmp_path / "out")]) == 2
    assert "--yes" in capsys.readouterr().err
    assert not (tmp_path / "out" / "results.jsonl").exists()
    assert main(["plan", str(spec)]) == 0
    assert "4 runs: 2 tasks x 2 arms x 1 repeats." in capsys.readouterr().out
