# twosystems

**A cheap, honest watchman for AI coding agents.** twosystems notices when your agent is stuck in a loop or when a fresh start would save tokens, asks a small decision model only when plain rules see something suspicious, and keeps a receipt of what it cost and what it saved.

Created and maintained by **[Shashikant](https://github.com/shashikantdev3)**. Apache License 2.0.

> **Alpha (0.1.0-alpha.5).** The engine, the `twosystems` command and the hook adapters are built and tested against recorded hook payloads. They have not yet been used for long in real sessions, and the thresholds are cautious defaults, not fitted on data. Expect changes. Feedback and issues are welcome: https://github.com/shashikantdev3/twosystems/issues
>
> **Using Claude Code?** The [twosystems plugin](https://github.com/shashikantdev3/twosystems/tree/main/packages/claude-code) is the better choice there: it runs inside Claude Code, needs no Node.js, and reads exact token counts.

## What it does

- **Stuck check.** When the agent runs the same failing command or meets the same error again and again, twosystems asks you before its next step. Allow the step to keep going, or deny it and give the agent a hint. It does not ask in Claude Code's auto and bypass modes, which people choose to be interrupted less, in don't-ask mode, where Claude Code denies a step that would prompt, or in Codex, whose hooks cannot ask. There it shows a note once per loop and never blocks the step, though the step waits for a decision model's answer (at most the timeout, 5 seconds by default). On public labelled runs the plain rules were not shown to be better than simply counting steps ([measurement](https://github.com/shashikantdev3/twosystems/blob/main/docs/stuck-check-measured.md)).
- **Fresh-start check.** When a new prompt looks like a different task, it shows a note suggesting `/clear` or `/compact` (or a new chat). It starts at 20,000 tokens of conversation, system prompt and tools included. With rules only, a large conversation or a long break is not enough by itself; a decision model also judges those when you send a prompt.
- **Receipt.** `twosystems receipt` reports what it did, its own cost, an estimate of tokens saved (labelled as one), and a verified saving from a random holdout once there is enough data ([how it is measured](https://github.com/shashikantdev3/twosystems/blob/main/docs/verified-saving.md)). The verified saving needs every request on record, which today only the Claude Code plugin writes. This hook command sees the last request of a turn, so on its own it keeps saying "not enough data".
- **Task meter.** `twosystems tasks` lists each task's time, requests, tokens and cost at Anthropic API prices (`--days`, `--session`, `--all`, `--cache 5m|1h`, `--json`). Tasks are recorded by the Claude Code plugin; the hook command does not record them yet.

It never acts on its own and never blocks your work because of its own failure: if the model is slow, a key is missing or you are offline, it stays silent and records the moment.

## Install

Node.js 22 or newer.

```bash
npm install --global twosystems@alpha
twosystems doctor
```

## Connect it to your agent

Hooks call `twosystems hook`. Ready-made hook files are in the package's [`hooks/`](https://github.com/shashikantdev3/twosystems/tree/main/packages/core/hooks) folder.

| Agent | Where the hooks go | File to copy | Notes |
|---|---|---|---|
| Claude Code | `~/.claude/settings.json` (or the project's `.claude/settings.json`), under `"hooks"` | `hooks/claude-code.json` | Conversation size is read from the session transcript. Do not use it with `claude -p` or the Agent SDK: Claude Code denies a question before a step there, and hooks cannot see that they run there. The plugin makes no checks there |
| GitHub Copilot (VS Code agent hooks and the Copilot CLI) | `.github/hooks/twosystems.json` in your project, or `~/.copilot/hooks/twosystems.json` for all projects (not both) | `hooks/copilot.json` | VS Code and the CLI read the same folders, so one file serves both. Hooks are a VS Code preview feature; sizes are estimates. In this alpha only the stuck check runs for Copilot: the CLI drops replies to prompt hooks, and the fresh-start note will be switched on for VS Code after a live test. Do not use it with the CLI's autopilot mode or the cloud agent: both treat a question before a step as a denial, and hooks cannot see that mode |
| Codex | `~/.codex/hooks.json`, then approve it with `/hooks` | `hooks/codex.json` | Notes only, never a question. Not yet tried in a live Codex session; its documentation does not say how a failed command reaches a hook, so the stuck check may miss failures |

## Choose how it decides

| Engine | Set | What leaves your machine |
|---|---|---|
| Rules only (default without a key) | nothing | Nothing |
| Microsoft-Decision-1 or TypeSafe Jev on OpenRouter | `OPENROUTER_API_KEY`, and optionally `TWOSYSTEMS_MODEL=typesafe/jev-1.14` | A short summary of the moment (about 600 tokens at most), redacted for secrets |
| A local decision model in Ollama 0.35+ (for example `nimble`, `clef-flash`, `tev1:4b`) | `TWOSYSTEMS_ENGINE=ollama`, `TWOSYSTEMS_MODEL=nimble` | Nothing, unless Ollama runs elsewhere or you use a `:cloud` model |

At OpenRouter's listed price on 19 October 2026 ($0.042 per million input tokens, output free), one decision costs about $0.00003. In a live check that day with twosystems' own questions, Decision-1 cost $0.00001 and Jev $0.00002 per call, answering in 0.5 to 2.7 seconds. Decisions run only when a rule fires, and never use your Claude or Copilot plan.

Other settings: `TWOSYSTEMS_HOLDOUT` (default 0.1), `TWOSYSTEMS_TIMEOUT_MS` (default 5000, at most 10000), `TWOSYSTEMS_CACHE_TTL_S` (default 3600 for Claude Code on a Claude plan, 300 otherwise), `TWOSYSTEMS_HOME` (default `~/.twosystems`), `TWOSYSTEMS_LOCK`, `OLLAMA_HOST`. Run `twosystems --help` for the full list, and `twosystems doctor --live` to try the decision model once.

## Calibrate on your own sessions

`twosystems moments` reads your saved Claude Code sessions (`~/.claude/projects`, or `--from` a folder or file) and replays each one the way the Claude Code plugin watches a live session (before a tool call, after a turn, and when it would hold a typed prompt). Wherever it would have asked its decision model, it keeps a moment in `~/.twosystems/moments.jsonl`: the redacted summary the model would have read, a few redacted lines of what happened next, and a free score from the rules engine. Running it again adds new moments and keeps labels already given, even while `twosystems-calibrate label` is running. `--days <n>` reads only recent sessions; `--window <tokens>` sets the context window when the one the session ran with is not the one inferred (1M tokens when a request went over 200,000, else 200,000).

```bash
twosystems moments                 # find moments
twosystems moments --score         # and ask the decision model about the new ones (remote: sends each summary)
twosystems moments --rescore --labelled-only   # ask again, before twosystems-calibrate check
```

Then label and fit them with the Python tools (`pip install --pre twosystems`): see [twosystems-calibrate](https://github.com/shashikantdev3/twosystems/blob/main/python/README.md). The fitted `decisions.lock` goes to `~/.twosystems/`, where this command and the Claude Code plugin read it.

## Privacy

- `moments.jsonl` (only if you run `twosystems moments`) holds redacted text from your saved sessions, because labelling needs to see what happened. It stays on your machine, readable by you only; `--score` sends each moment's short summary to your decision model, as a live check would.
- The event log (`~/.twosystems/events.jsonl`, plus one file per session in `~/.twosystems/events.d/` from the Claude Code plugin) holds no prompts, code or file contents: only decisions, sizes, costs and a hash of what was judged. `twosystems receipt` reads both.
- Short session notes (recent prompts, commands and errors, redacted and cut to 400 characters) are kept in `~/.twosystems/sessions/` so the checks can see the last few steps. They never leave your machine and are removed once unused for seven days (checked once a day while hooks run). When several hooks run at once, each waits at most three seconds for its turn at the notes and then goes ahead, so that it does not stall your agent; on a very slow machine a note can be lost that way.
- With a remote engine, only the redacted summary of the moment is sent, to the provider you chose.

## Use it from code

```ts
import { evaluate, RulesEngine, builtInLock } from "twosystems";

const engine = new RulesEngine();
const result = await evaluate({
  name: "stuck",
  observations, // prompts, tool calls and context sizes, in time order
  now: Date.now(),
  engine,
  lock: builtInLock(engine.info),
  holdoutRate: 0.1,
  timeoutMs: 5000,
  cacheTtlSeconds: 300,
  agent: "other",
  session: "my-session",
});
// result.show is "pause", "clear" or "compact" when a suggestion should be shown.
```

Also exported: the validators for the shared file formats (`validateEvent`, `validateEventsJsonl`, `validateLock`, `validateMoment`, `parseJson`), the engines, `buildReceipt`, `redact`, and the JSON Schemas as `twosystems/schemas/*`.

## Links

- Source, roadmap and design notes: https://github.com/shashikantdev3/twosystems
- The calibration tools (Python): https://pypi.org/project/twosystems/

Built by Shashikant. If twosystems helps you, a star on GitHub helps others find it.
