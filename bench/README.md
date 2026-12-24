# twosystems-bench

A harness for paired billed-cost studies of coding agents (decision 0008): does a tool lower the **cost per solved task** without lowering the **pass rate**? Not published to PyPI; it lives here so the study can be repeated.

## How a study runs

1. A spec (one JSON file) lists the tasks, the two arms (baseline first, then the tool), the model, the repeats and the agent command.
2. `plan` shows every task x arm x repeat in a random order fixed by the seed.
3. `run` works through that order **one run at a time**, so runs never share a cached prefix. Each run gets:
   - a fresh clone of the task's repository at its fixed commit,
   - its arm's own agent config folder (`CLAUDE_CONFIG_DIR`), prepared once by the arm's `setup` commands, for example installing a plugin,
   - a twosystems data folder of its own,
   - none of the variables of a Claude Code session that may have started the harness.
4. After the agent finishes, the task's tests run; then its hidden tests are copied in and run. A run passes only if both pass.
5. One line per run goes to `out/<name>/results.jsonl`: pass or fail, wall time, `total_cost_usd`, tokens and cost per model (`modelUsage`), turns, and the agent's exit. Raw output is kept beside it. A stopped study resumes where it stopped.
6. `report` gives each arm's solved runs and cost per solved task, per task and overall, the change with a 95% paired bootstrap interval (resampling tasks), and the decision rule fixed in advance: **promote** at 15% or more cheaper per solved task with the interval below zero and no fewer tasks solved; **drop or rework** if it solves fewer or costs more; otherwise **keep as prototype**.

## Use

```
uv sync
uv run twosystems-bench plan study.json
uv run twosystems-bench run study.json --limit 2 --yes
uv run twosystems-bench report study.json
```

`run` refuses to start without `--yes`, because each run calls the agent for real. Set a spending cap with your provider first.

## Safety

The agent edits files and runs commands in each run's copy, on this machine. Give it only the tools a task needs (`--permission-mode` and `--allowedTools` in the agent command), never bypass permissions on a machine with anything you care about, and use tasks whose repositories you trust. A container or a spare VM is the safer place for a full study.

## Spec

```json
{
  "name": "supervisor-pilot",
  "model": "claude-opus-5-5",
  "agent": ["claude", "-p", "{prompt}", "--output-format", "json", "--model", "{model}",
            "--permission-mode", "acceptEdits",
            "--allowedTools", "Agent,Bash,Read,Edit,Write,Grep,Glob,WebSearch,WebFetch"],
  "repeats": 1,
  "seed": 20261201,
  "arms": [
    {"name": "plain"},
    {"name": "supervisor",
     "setup": [["claude", "plugin", "marketplace", "add", "shashikantdev3/guessproof"],
               ["claude", "plugin", "install", "supervisor@guessproof", "--scope", "user"]],
     "prompt_prefix": "Use the supervisor skill. "}
  ],
  "tasks": [
    {"id": "search-bug-1", "repo": "https://github.com/OWNER/REPO.git", "commit": "FULL_SHA",
     "prompt": "The checkout total is wrong when a coupon and a gift card are both used. Fix it.",
     "test": ["python", "-m", "pytest", "-q"],
     "hidden_tests": "hidden/search-bug-1", "hidden_test": ["python", "-m", "pytest", "-q", "test_hidden.py"],
     "timeout_s": 1800}
  ]
}
```

- `agent` placeholders: `{prompt}` (required), `{model}`, `{workdir}`. Each arm's `args` are added after it.
- Give both arms the same tool list, so the only difference between them is the tool under test. In `claude -p` a tool that needs permission and is not on `--allowedTools` is refused, so a tool that works through subagents or the web needs `Agent`, `WebSearch` and `WebFetch` there, in both arms.
- In a pilot, check that `per_model` in each run lists every model the tool should use (for a tool that delegates to Claude Haiku, a Haiku entry). If it does not, the run's cost misses that work.
- `repo` is a git URL or a path relative to the spec. `commit` should be a full hash.
- `break_patch` (optional) is a patch applied after checkout, for a task made by planting a bug; `fresh_history: true` replaces the copy's git history with one commit, so `git log` cannot give the fix away.
- `{claude}` in the agent command or an arm's `setup` becomes `BENCH_CLAUDE` when set, else `claude`. On a machine where only the Claude Desktop app's own copy exists, set `BENCH_CLAUDE` to its full path.
- `hidden_tests` is a folder copied into the run's copy after the agent finishes; `hidden_test` runs then.
- The agent needs its own sign-in in each arm's config folder, or `ANTHROPIC_API_KEY` in the environment.

## Studies

A study's tasks and hidden tests are kept out of this repository until its runs are done: an agent that can read the web could otherwise find them. Each study ships with a check that every hidden test fails on the task as given and passes after a known good fix.

[`stuck-rules/`](stuck-rules/README.md) is a separate measurement of the stuck check on public labelled runs. It does not use this harness, calls no model and costs nothing.

## Not yet

- Re-pricing each run with the twosystems price table, and counting worker calls per model from the transcripts.
- Agents other than Claude Code (their headless output differs).

Part of [twosystems](../README.md), created by Shashikant.
