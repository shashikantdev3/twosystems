"""The study spec: which tasks, which arms, how many repeats, and how to run the agent.

A spec is one JSON file. Paths in it are relative to the spec's own folder.
Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import json
import random
import re
from dataclasses import dataclass, field
from pathlib import Path

NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


class SpecError(ValueError):
    """The spec cannot be used. The message says why."""


@dataclass(frozen=True)
class Task:
    id: str
    repo: str
    commit: str
    prompt: str
    test: list[str]
    hidden_tests: Path | None = None
    hidden_test: list[str] | None = None
    timeout_s: int = 1800
    # A patch applied after checkout, for a task made by planting a bug.
    break_patch: Path | None = None
    # Replace the copy's git history with one commit, so the history cannot give the fix away.
    fresh_history: bool = False


@dataclass(frozen=True)
class Arm:
    name: str
    # Extra words for the agent command, after the shared ones.
    args: list[str] = field(default_factory=list)
    # Run once per arm, in the arm's own config folder, before its first run.
    setup: list[list[str]] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    prompt_prefix: str = ""


@dataclass(frozen=True)
class Spec:
    name: str
    model: str
    agent: list[str]
    tasks: list[Task]
    arms: list[Arm]
    repeats: int
    seed: int
    folder: Path


@dataclass(frozen=True)
class PlannedRun:
    run_id: str
    order: int
    task: str
    arm: str
    repeat: int


def _words(value: object, where: str) -> list[str]:
    if not isinstance(value, list) or not value or not all(isinstance(w, str) for w in value):
        raise SpecError(f"{where} must be a non-empty list of strings")
    return list(value)


def _name(value: object, where: str) -> str:
    if not isinstance(value, str) or not NAME.match(value):
        raise SpecError(f"{where} must be a short name: letters, digits, '.', '_' or '-'")
    return value


def load_spec(path: Path) -> Spec:
    """Read and check a spec file."""
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise SpecError(f"cannot read {path}: {error}") from error
    if not isinstance(raw, dict):
        raise SpecError("the spec must be a JSON object")
    folder = path.resolve().parent

    agent = _words(raw.get("agent"), "agent")
    if not any("{prompt}" in w for w in agent):
        raise SpecError("agent must contain {prompt}")

    tasks: list[Task] = []
    for i, t in enumerate(raw.get("tasks") or []):
        where = f"tasks[{i}]"
        if not isinstance(t, dict):
            raise SpecError(f"{where} must be an object")
        hidden = t.get("hidden_tests")
        hidden_test = t.get("hidden_test")
        if (hidden is None) != (hidden_test is None):
            raise SpecError(f"{where}: hidden_tests and hidden_test go together")
        repo = t.get("repo")
        if not isinstance(repo, str) or not repo:
            raise SpecError(f"{where}.repo must be a git URL or a path")
        if not re.match(r"^(https?://|git@|ssh://|file://)", repo):
            repo = str((folder / repo).resolve())
        for key in ("commit", "prompt"):
            if not isinstance(t.get(key), str) or not t[key]:
                raise SpecError(f"{where}.{key} must be a non-empty string")
        patch = t.get("break_patch")
        if patch is not None and (not isinstance(patch, str) or not (folder / patch).is_file()):
            raise SpecError(f"{where}.break_patch must name a patch file beside the spec")
        tasks.append(
            Task(
                id=_name(t.get("id"), f"{where}.id"),
                repo=repo,
                commit=t["commit"],
                prompt=t["prompt"],
                test=_words(t.get("test"), f"{where}.test"),
                hidden_tests=(folder / hidden).resolve() if isinstance(hidden, str) else None,
                hidden_test=_words(hidden_test, f"{where}.hidden_test") if hidden_test else None,
                timeout_s=int(t.get("timeout_s", 1800)),
                break_patch=(folder / patch).resolve() if isinstance(patch, str) else None,
                fresh_history=bool(t.get("fresh_history", False)),
            )
        )
    if not tasks:
        raise SpecError("tasks must list at least one task")

    arms: list[Arm] = []
    for i, a in enumerate(raw.get("arms") or []):
        where = f"arms[{i}]"
        if not isinstance(a, dict):
            raise SpecError(f"{where} must be an object")
        env = a.get("env", {})
        if not isinstance(env, dict) or not all(isinstance(v, str) for v in env.values()):
            raise SpecError(f"{where}.env must map names to strings")
        arms.append(
            Arm(
                name=_name(a.get("name"), f"{where}.name"),
                args=list(a.get("args", [])),
                setup=[_words(s, f"{where}.setup") for s in a.get("setup", [])],
                env=dict(env),
                prompt_prefix=str(a.get("prompt_prefix", "")),
            )
        )
    if len(arms) != 2:
        raise SpecError("arms must list exactly two arms: the baseline first, then the tool")

    for kind, names in (("task", [t.id for t in tasks]), ("arm", [a.name for a in arms])):
        if len(set(names)) != len(names):
            raise SpecError(f"every {kind} needs its own name")

    repeats = raw.get("repeats", 3)
    if not isinstance(repeats, int) or repeats < 1:
        raise SpecError("repeats must be a whole number, 1 or more")
    return Spec(
        name=_name(raw.get("name"), "name"),
        model=str(raw.get("model", "")),
        agent=agent,
        tasks=tasks,
        arms=arms,
        repeats=repeats,
        seed=int(raw.get("seed", 1)),
        folder=folder,
    )


def plan_runs(spec: Spec) -> list[PlannedRun]:
    """Every task x arm x repeat, in a random order fixed by the seed."""
    runs = [
        (task.id, arm.name, r)
        for task in spec.tasks
        for arm in spec.arms
        for r in range(1, spec.repeats + 1)
    ]
    random.Random(spec.seed).shuffle(runs)
    return [
        PlannedRun(run_id=f"{t}.{a}.{r}", order=i + 1, task=t, arm=a, repeat=r)
        for i, (t, a, r) in enumerate(runs)
    ]
