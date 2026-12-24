"""Step 1: turn the raw logs into one compact line per run.

    python convert.py DATA [--out out]

DATA is your own copy of the dataset (see README.md); nothing is downloaded.
The archives are read in memory and never unpacked, and the labels are never opened.
The output quotes the logs, so keep it on your machine.

Part of twosystems, created by Shashikant.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import tarfile
from pathlib import Path

SCAFFOLDS = ("openhands", "miniswe", "terminus2")
# OpenHands with these models logs real exit codes and separate edit tools.
FULL_LOGS = {"claude", "deepseek-v3.2", "gpt5", "kimi", "qwen"}
DEVELOPMENT_TASKS = 18
# SHA-256 of the archives at the measured commit, as the publisher lists them.
ARCHIVES = {
    "openhands": "56eaaab1eea94ef4b0cfbddd763045db0a3ae26d1ff466fd06d69d8c2a2c67dc",
    "miniswe": "d28fb843e30ccd0d1217452f0f0d5910d36447a436bfa0c65550647833bbfc33",
    "terminus2": "31843d9750017ecb50fbacb5d7b498e2dfbc850793da58196e01f402cb80be99",
}

EXIT_CODE = re.compile(r"\[exit_code=(-?\d+), working_dir=[^\]]*\]\s*$")
TRAILER = re.compile(
    r"(\n?\[The command completed with exit code -?\d+\.[^\]]*\])?"
    r"\n?\[exit_code=-?\d+, working_dir=[^\]]*\]\s*$"
)
CALL = re.compile(r"(TOOL_CALL|TOOL|EDITOR_[A-Z_]+)\s*([a-z_]+)?")
EDIT_LINE = re.compile(r"\[edit ([^\]]+)\] (\w+)")
FILE_PATH = re.compile(r'"path":\s*"([^"]+)"')
TOOL_ERROR = re.compile(r"\s*ERROR")
# A shell command that seems to write a file.
SHELL_WRITE = re.compile(
    r"(?<![0-9&<>])>{1,2}\s*(?!/dev/null|&)[\w./~$\"'{]|\btee\b|\bsed\s+(-\w+\s+)*-i"
    r"|\bapply_patch\b|\bpatch\s+-p|\b(cp|mv)\s+\S"
)
# Text that suggests a failure, for logs without an exit code.
LOOKS_FAILED = re.compile(
    r"Traceback \(most recent call last\)"
    r"|^\s*(?:error|fatal|ERROR|Error|FATAL)\b[:\[ ]"
    r"|^\w*(?:Error|Exception): "
    r"|: (?:command )?not found\s*$"
    r"|No such file or directory|Permission denied"
    r"|^\S+: (?:cannot|failed|error)"
    r"|\bmake(?:\[\d+\])?: \*\*\*"
    r"|Segmentation fault|syntax error",
    re.M,
)


def split_tasks(tasks: set[str]) -> set[str]:
    """The development tasks: the first 18 by a hash of the task name."""

    def rank(task: str) -> str:
        return hashlib.sha256(("twosystems-stuck-1:" + task).encode()).hexdigest()

    return set(sorted(sorted(tasks), key=rank)[:DEVELOPMENT_TASKS])


def read_step(scaffold: str, model: str, command: str, result: str) -> tuple | None:
    """One log step as (tool, command, file, ok, guessed ok, text), or None when it is no tool call.

    ok is None where the log does not say whether the step worked.
    """
    guess = not LOOKS_FAILED.search(result)
    if scaffold != "openhands":
        return ("Bash", command.strip(), None, None, guess, result)
    no_error = not TOOL_ERROR.match(result)
    if model not in FULL_LOGS:
        edit = EDIT_LINE.match(command)
        if edit:
            tool = "Read" if edit.group(2) == "view" else "Edit"
            return (tool, "", edit.group(1), None, no_error, result)
        return ("Bash", command.strip(), None, None, guess, result)
    call = CALL.match(command)
    if call and (call.group(1) != "TOOL" or call.group(2)):
        kind, name = call.group(1), call.group(2) or ""
        if kind.startswith("EDITOR_"):
            path = FILE_PATH.search(command)
            tool = {"EDITOR_CREATE": "Write", "EDITOR_VIEW": "Read"}.get(kind, "Edit")
            file = path.group(1) if path else "(unnamed file)"
            return (tool, "", file, no_error, no_error, result)
        if name in ("think", "finish"):
            return None
        if name == "execute_ipython_cell":
            ok = "Traceback (most recent call last)" not in result
            return ("Python", "", None, ok, ok, result)
        return (name, "", None, no_error, no_error, result)
    code = EXIT_CODE.search(result)
    # -1 means the command is still running, which is not a failure.
    ok = int(code.group(1)) <= 0 if code else no_error
    return ("Bash", command.strip(), None, ok, guess, TRAILER.sub("", result))


def read_archive(path: Path) -> dict[tuple[str, str], dict[int, tuple[str, str]]]:
    """Every run in one archive: (task, model) to its steps by number."""
    runs: dict[tuple[str, str], dict[int, tuple[str, str]]] = collections.defaultdict(dict)
    with tarfile.open(path) as archive:
        for member in archive:
            parts = member.name.split("/")
            if not member.isfile() or not parts[-1].endswith(".jsonl"):
                continue
            content = archive.extractfile(member)
            number = re.search(r"\d+", parts[-1])
            assert content is not None and number is not None
            step = json.loads(content.read().decode("utf-8", "replace").split("\n")[0])
            runs[(parts[-4], parts[-2])][int(number.group())] = (
                step["command"] or "",
                step["terminal_result"] or "",
            )
    return runs


def check_archive(path: Path, expected: str) -> None:
    with path.open("rb") as file:
        actual = hashlib.sha256(file.read()).hexdigest()
    if actual != expected:
        print(f"warning: {path.name} is not the measured version; the numbers will differ")


def main() -> None:
    parser = argparse.ArgumentParser(description="Raw logs to one compact line per run.")
    parser.add_argument("data", type=Path, help="your copy of cli_trajectory_analysis")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "out")
    args = parser.parse_args()

    archives = {
        name: args.data / "raw_trajectories" / f"merged_trajectories_{name}.tar.gz"
        for name in SCAFFOLDS
    }
    for name, path in archives.items():
        check_archive(path, ARCHIVES[name])
    tasks = json.loads((args.data / "data" / "merged_tasks.json").read_text(encoding="utf-8"))
    if isinstance(tasks, dict):
        names = set(tasks)
    else:
        names = {t.get("task_id") or t.get("task") or t.get("name") for t in tasks}
    development = split_tasks(names)
    print(f"{len(names)} tasks: {len(development)} development, {len(names - development)} test")

    args.out.mkdir(parents=True, exist_ok=True)
    with (args.out / "runs.jsonl").open("w", encoding="utf-8", newline="\n") as out:
        for scaffold in SCAFFOLDS:
            runs = calls = 0
            for (task, model), steps in sorted(read_archive(archives[scaffold]).items()):
                rows = []
                for number in sorted(steps):
                    step = read_step(scaffold, model, *steps[number])
                    if step is None:
                        continue
                    tool, command, file, ok, guess, text = step
                    writes = tool == "Bash" and bool(SHELL_WRITE.search(command))
                    rows.append(
                        [number, tool, command[:3000], file, ok, guess, writes, text[:4000]]
                    )
                record = {
                    "run": f"{task}__{scaffold}__{model}",
                    "task": task,
                    "scaffold": scaffold,
                    "model": model,
                    "set": "dev" if task in development else "test",
                    "steps": rows,
                }
                out.write(json.dumps(record) + "\n")
                runs += 1
                calls += len(rows)
            print(f"{scaffold}: {runs} runs, {calls} tool calls")


if __name__ == "__main__":
    main()
