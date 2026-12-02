"""Runs a study one run at a time: fresh clone, agent, tests, one result line.

Every run starts from a clean copy of the task's repository at its fixed
commit, with a config folder of its own arm, so runs cannot affect each other.
Hidden tests are copied in only after the agent has finished.
Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import time
from dataclasses import asdict
from datetime import datetime, timezone
from pathlib import Path

from .spec import Arm, PlannedRun, Spec, Task, plan_runs

# Variables from a Claude Code session that started the harness must not leak
# into the runs: they would make the agent think it runs inside that session.
LEAKY_PREFIXES = ("CLAUDECODE", "CLAUDE_CODE_", "CLAUDE_AGENT_SDK", "CLAUDE_PID", "CLAUDE_PREVIEW")


def clean_env(extra: dict[str, str]) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.startswith(LEAKY_PREFIXES)}
    env.update(extra)
    return env


def _git(args: list[str], cwd: Path | None = None) -> None:
    subprocess.run(["git", *args], cwd=cwd, check=True, capture_output=True, text=True)


def mirror(task: Task, cache: Path) -> Path:
    """A bare mirror of the task's repository, cloned once and reused."""
    target = cache / f"{task.id}.git"
    if not target.exists():
        cache.mkdir(parents=True, exist_ok=True)
        _git(["clone", "--quiet", "--mirror", task.repo, str(target)])
    return target


def remove_tree(path: Path) -> None:
    """Delete a folder this harness made, read-only git files included (Windows)."""

    def unlock(func, target, _info) -> None:
        os.chmod(target, stat.S_IWRITE)
        func(target)

    if path.exists():
        shutil.rmtree(path, onerror=unlock)


def fresh_copy(task: Task, cache: Path, workdir: Path) -> None:
    """A clean copy at the task's commit, with its bug planted and its history replaced if asked."""
    remove_tree(workdir)
    _git(["clone", "--quiet", "--no-hardlinks", str(mirror(task, cache)), str(workdir)])
    _git(["checkout", "--quiet", "--detach", task.commit], cwd=workdir)
    if task.break_patch is not None:
        _git(["apply", "--whitespace=nowarn", str(task.break_patch)], cwd=workdir)
    if task.fresh_history:
        remove_tree(workdir / ".git")
        _git(["init", "--quiet"], cwd=workdir)
        _git(["add", "--all"], cwd=workdir)
        _git(
            [
                "-c",
                "user.name=bench",
                "-c",
                "user.email=bench@example.invalid",
                "commit",
                "--quiet",
                "-m",
                "Snapshot",
            ],
            cwd=workdir,
        )


def claude_command() -> str:
    """The Claude Code command to use for `{claude}`: BENCH_CLAUDE, else `claude` on PATH."""
    return os.environ.get("BENCH_CLAUDE", "claude")


def _fill(words: list[str], values: dict[str, str]) -> list[str]:
    out = []
    for word in words:
        for key, value in values.items():
            word = word.replace("{" + key + "}", value)
        out.append(word)
    return out


def _tail(text: str, limit: int = 2000) -> str:
    return text[-limit:]


def _passes(command: list[str], cwd: Path, env: dict[str, str], timeout: int) -> tuple[bool, str]:
    try:
        done = subprocess.run(
            command, cwd=cwd, env=env, capture_output=True, text=True, timeout=timeout
        )
    except subprocess.TimeoutExpired:
        return False, "timed out"
    except OSError as error:
        return False, f"could not start: {error}"
    return done.returncode == 0, _tail(done.stdout + done.stderr)


def agent_report(stdout: str) -> dict:
    """The agent's final JSON (for Claude Code, `claude -p --output-format json`), or {}."""
    for line in reversed(stdout.strip().splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                value = json.loads(line)
            except ValueError:
                continue
            if isinstance(value, dict):
                return value
    try:
        value = json.loads(stdout)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def per_model(report: dict) -> dict:
    """Tokens and cost per model as Claude Code reports them (`modelUsage`)."""
    usage = report.get("modelUsage")
    if not isinstance(usage, dict):
        return {}
    keep = (
        "inputTokens",
        "outputTokens",
        "cacheReadInputTokens",
        "cacheCreationInputTokens",
        "costUSD",
    )
    return {
        model: {k: v for k, v in numbers.items() if k in keep}
        for model, numbers in usage.items()
        if isinstance(numbers, dict)
    }


def setup_arm(arm: Arm, config: Path, env: dict[str, str], log: Path) -> None:
    """Prepare an arm's own config folder once, for example by installing a plugin."""
    marker = config / ".bench-setup-done"
    if marker.exists():
        return
    config.mkdir(parents=True, exist_ok=True)
    with log.open("a", encoding="utf-8") as out:
        for words in arm.setup:
            command = _fill(words, {"claude": claude_command()})
            done = subprocess.run(command, env=env, capture_output=True, text=True, timeout=600)
            out.write(f"$ {' '.join(command)}\n{done.stdout}{done.stderr}\n")
            if done.returncode != 0:
                raise RuntimeError(f"setup of arm {arm.name} failed: {' '.join(command)}")
    marker.write_text("ok\n", encoding="utf-8")


def run_one(spec: Spec, planned: PlannedRun, out: Path, keep_workdir: bool = False) -> dict:
    task = next(t for t in spec.tasks if t.id == planned.task)
    arm = next(a for a in spec.arms if a.name == planned.arm)
    run_dir = out / "runs" / planned.run_id
    workdir = run_dir / "work"
    config = out / "config" / arm.name
    run_dir.mkdir(parents=True, exist_ok=True)
    env = clean_env(
        {
            **arm.env,
            "CLAUDE_CONFIG_DIR": str(config),
            "TWOSYSTEMS_HOME": str(run_dir / "twosystems"),
        }
    )
    setup_arm(arm, config, env, out / "config" / f"{arm.name}.setup.log")
    fresh_copy(task, out / "cache", workdir)

    prompt = f"{arm.prompt_prefix}{task.prompt}"
    values = {
        "prompt": prompt,
        "model": spec.model,
        "workdir": str(workdir),
        "claude": claude_command(),
    }
    command = _fill(spec.agent, values)
    command += arm.args
    started = datetime.now(timezone.utc).isoformat(timespec="seconds")
    clock = time.monotonic()
    timed_out = False
    try:
        done = subprocess.run(
            command, cwd=workdir, env=env, capture_output=True, text=True, timeout=task.timeout_s
        )
        stdout, stderr, code = done.stdout, done.stderr, done.returncode
    except subprocess.TimeoutExpired as error:
        timed_out = True
        stdout = error.stdout if isinstance(error.stdout, str) else ""
        stderr, code = "", None
    wall_s = round(time.monotonic() - clock, 3)
    (run_dir / "agent.stdout.txt").write_text(stdout, encoding="utf-8")
    (run_dir / "agent.stderr.txt").write_text(stderr, encoding="utf-8")
    report = agent_report(stdout)

    passed, test_tail = _passes(task.test, workdir, env, task.timeout_s)
    hidden_passed: bool | None = None
    if task.hidden_tests is not None and task.hidden_test is not None:
        shutil.copytree(task.hidden_tests, workdir, dirs_exist_ok=True)
        hidden_passed, hidden_tail = _passes(task.hidden_test, workdir, env, task.timeout_s)
        test_tail += "\n--- hidden ---\n" + hidden_tail
    (run_dir / "tests.txt").write_text(test_tail, encoding="utf-8")

    result = {
        **asdict(planned),
        "started": started,
        "wall_s": wall_s,
        "agent_exit": code,
        "timed_out": timed_out,
        "passed": passed and hidden_passed is not False,
        "visible_tests_passed": passed,
        "hidden_tests_passed": hidden_passed,
        "cost_usd": report.get("total_cost_usd"),
        "num_turns": report.get("num_turns"),
        "is_error": report.get("is_error"),
        "per_model": per_model(report),
        "usage": report.get("usage") if isinstance(report.get("usage"), dict) else None,
        "model": spec.model,
    }
    if not keep_workdir:
        remove_tree(workdir)
    return result


def read_results(path: Path) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            rows.append(json.loads(line))
    return rows


def run_study(
    spec: Spec,
    out: Path,
    limit: int | None = None,
    keep_workdirs: bool = False,
    say=print,
) -> list[dict]:
    """Run the planned runs not yet in results.jsonl, in plan order, one at a time."""
    out.mkdir(parents=True, exist_ok=True)
    results_path = out / "results.jsonl"
    done = {r["run_id"] for r in read_results(results_path)}
    todo = [p for p in plan_runs(spec) if p.run_id not in done]
    if limit is not None:
        todo = todo[:limit]
    new = []
    for planned in todo:
        say(f"run {planned.order}: {planned.task} / {planned.arm} / repeat {planned.repeat}")
        result = run_one(spec, planned, out, keep_workdirs)
        with results_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps(result) + "\n")
        cost = result["cost_usd"]
        cost_text = f"${cost:.4f}" if isinstance(cost, (int, float)) else "no cost reported"
        say(f"  {'pass' if result['passed'] else 'fail'}, {result['wall_s']}s, {cost_text}")
        new.append(result)
    return new
