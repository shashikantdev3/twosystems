# Roadmap

twosystems is built in short sprints, each about one week at an evenings-and-weekends pace. Every sprint ends with a review against its exit checks before anything is merged or published. Sprint lengths are targets, not promises.

**Feature work stopped on 25 December 2026**, because the stuck rules are not shown to be better than counting steps ([measurement](stuck-check-measured.md)). The rest of this page is the plan as it stood on that day.

**Current sprint:** the task meter and billed-cost benchmark (below, before Sprint 4), built up to the pilot. The code of Sprints 0 to 3 is built. The Claude Code plugin is out at 0.1.0-alpha.4; npm and PyPI still have 0.1.0-alpha.3. Still open from them: about 300 labelled moments, and the fitted thresholds that need them. Parts of Sprint 5 are built early.

The two long poles are labelling real sessions for calibration and collecting enough real usage for the verified receipt. Both start early and run in the background from Sprint 2 onwards.

## Sprint 0: Foundations

**Goal:** a repository that anyone can understand and build on.

- Repository structure, README, license, NOTICE, citation file, contributing and security guides.
- Architecture overview and the first decision records.
- Shared contracts as JSON Schemas with examples: the event log (`events.jsonl`) and `decisions.lock`.
- Tooling: npm workspaces with TypeScript and Node's built-in test runner; uv with a Python project; continuous integration on Windows, macOS and Linux.
- Accounts: PyPI, Azure DevOps with a VS Code Marketplace publisher, Open VSX, and an OpenRouter test key.

**Exit checks:** CI passes; every schema example validates; the README and architecture match each other.

## Sprint 1: Core engine and first releases

**Goal:** the shared brain, usable from the command line.

- `packages/core`: event log, signals (repeated commands and errors, files changed, tests, context size, idle time against the cache lifetime), state builder with secret redaction, decision engines (OpenRouter decisions API, Ollama, none), decision bands read from `decisions.lock`, holdout assignment, receipt maths.
- Command line: `twosystems hook` (JSON in, JSON out, for agent hooks), `twosystems receipt`, `twosystems doctor`.
- First alpha releases with working code, which also secure the names: npm `twosystems` (the `twosystems` command) and PyPI `twosystems` (the `twosystems-calibrate` command).

**Exit checks:** unit tests for every module; a replay test over recorded events; one live call each to Microsoft-Decision-1 and Jev; no secrets in any logged state.

## Sprint 2: Claude Code plugin

**Goal:** the first real user experience, used daily by the author.

- Mod that listens to prompts, tool calls, finished turns and usage.
- Fresh-start check with a band above the prompt and buttons for clear, compact or keep going.
- Stuck check with stop, add a hint or continue.
- A one-line receipt under each answer and a `/twosystems` command.
- Settings for engine, key, false-alarm budget and holdout.
- Marketplace file at the repository root (`.claude-plugin/marketplace.json`, marketplace name `twosystems`, plugin source `./packages/claude-code`), so the plugin installs straight from GitHub.

**Exit checks:** `claude plugin validate --strict` and `claude plugin test` pass; installs from GitHub on a clean Windows machine; three days of daily use without errors.

**As built (19 October 2026):** a mod (decision 0006) with the portable core copied in. The stuck check asks through Claude Code's own permission dialog, whose No covers both stop and add a hint, and only in the default, accept-edits and plan modes. The band draws in the terminal and the Desktop app; VS Code gets a pane. The receipt line appears only under the next answer after twosystems did something. Until calibration, the false-alarm level is a plain shift of the built-in thresholds. Added beyond the plan: a new-task prompt in a large conversation is held until the user chooses. Validate, 59 plugin tests (Linux and Windows), a real model request and a live terminal check of the permission dialog pass, after three checker rounds (the first found four blockers, all fixed); the Windows install and three days of daily use are the author's to run.

## Sprint 3: Calibration kit (Python)

**Goal:** thresholds that mean what they say.

- `twosystems-calibrate label`: finds candidate moments in local Claude Code sessions and makes labelling them quick, with an optional model pre-label to confirm.
- `twosystems-calibrate fit`: calibrates each decision and picks thresholds with an upper bound on the false-alarm rate, then writes `decisions.lock`.
- `twosystems-calibrate check`: replays a labelled set and fails on drift or a model version change.
- `twosystems-calibrate report`: an HTML report of decisions and savings.
- About 300 labelled moments from the author's own sessions, used to ship default thresholds.

**Exit checks:** fitted thresholds hold on held-out data; fitting is reproducible from the same inputs.

**As built so far (20 October 2026):** the tools are done and tested; the labelling is the author's next step. Moments come from the TypeScript core, not from Python (decision 0007): `twosystems moments` replays saved Claude Code sessions at the plugin's own check points (before a tool call, after a turn, after an idle spell, and when it would hold a prompt) and keeps every moment where it would have asked the decision model, with the summary it would have sent; `--score` and `--rescore` ask the decision model. `twosystems-calibrate label`, `fit`, `check` and `report` work on that file, `moments.jsonl` (a new shared schema, written by both languages under one lock file). The fit picks one act threshold per decision by fixed-sequence testing with a one-sided Clopper-Pearson bound, and tests on a quarter of the sessions kept out by a hash of the session id. The Claude Code plugin now uses a fitted `decisions.lock` from the twosystems folder, and every adapter drops a lock fitted on another model version. The first checker review failed on one blocker (a score with an odd model version could drop labelled moments) and eleven other findings; all are fixed. Still to do: label about 300 moments, fit, ship the fitted thresholds as the new defaults.

## Next: Task meter and billed-cost benchmark

**Goal:** show what each task costs, and measure whether token-saving tools, twosystems included, really lower the bill (decision 0008).

- Task meter: per-task wall time, input, output, cache read and cache write tokens, and cost, from the local event log; `twosystems tasks` and a line in the Claude Code plugin.
- Benchmark harness: paired runs of real coding tasks with a tool off and on, at least 3 repeats each, one run at a time; provider-reported usage including cache reads and writes; pass rate next to cost.
- A small baseline pilot to measure the cost per run before the full study.
- Later in this track: tips after a task on how it could have used fewer tokens, each backed by evidence from the session and labelled as an estimate; then the full study and a write-up.

**As built so far (25 December 2026):** the task meter and the harness are done and tested. The pilot has not run: it needs an API budget. Built alongside: a stuck notice for the modes where twosystems does not ask (decision 0010).

**Exit checks:** the task meter matches a hand count on a recorded session; one task runs through the harness with the tool off and on and records the provider's usage; the pilot reports its cost per run and pass rate.

## Sprint 4: VS Code extension and Copilot hooks

**Goal:** reach the many developers who use GitHub Copilot in VS Code.

- Extension that installs the hook file only after the user agrees, stores keys in VS Code secret storage, and shows a status bar counter, notifications with buttons, and a receipt view for both Copilot and Claude Code.
- Copilot hooks: the stuck check asks before the next tool call and stops the agent only when the user chooses stop; the fresh-start check shows a warning and offers a new chat.
- Packaged `.vsix`, tested with Copilot on Windows and with Cursor through Open VSX.

**Exit checks:** works on a fresh VS Code profile; uninstalling removes the hook file; Copilot receipts are clearly labelled as estimates.

## Sprint 5: Honest receipt and evaluation

**Goal:** savings numbers that survive scrutiny.

- The 10% holdout running in both adapters; confidence intervals; the verified figure appears only when the interval clears zero; our own overhead is subtracted. **Built** (decision 0011), except that the VS Code adapter does not exist yet.
- Privacy tests for redaction; behaviour checks for timeouts, missing keys and offline use.
- Export decisions as ProvenKit AI Decision Records (`twosystems export --aidr`), once ProvenKit's canonical hashing follows RFC 8785, so a TypeScript writer and ProvenKit's Python checker compute the same hashes.
- Close the one known one-sided gap in the Claude Code plugin: a stuck decision was written only when its question settled, so a reload or a killed process lost it. **Built:** it is written when the question is asked.
- Documentation site. The written method for how savings are measured is **done** ([verified-saving.md](verified-saving.md)).
- Recovery cost: tokens spent rebuilding context after a fresh start.

**Exit checks:** a complete receipt from the author's real usage, with intervals; all privacy tests pass.

## Sprint 6: Release v1.0

**Goal:** one version, installable from every channel.

- Release workflows: PyPI and npm through trusted publishing, VS Code Marketplace through `vsce`, Open VSX through `ovsx`, the Claude Code marketplace through a tagged version, and a GitHub Release with notes.
- Install tests on Windows, macOS and Linux following the README alone.
- Launch material: a short demo GIF, a write-up with the measured numbers, and a Hindi walkthrough on DevWithData.
- Optional: submission to Anthropic's plugin directory.

**Exit checks:** v1.0.0 installs from PyPI, npm, the VS Code Marketplace, Open VSX, the Claude Code marketplace and GitHub, following only the published instructions.

## After v1

- Codex: the hook file and the stuck notice ship already; try them in a live Codex session and fix what differs.
- Reasoning-effort picker, shipped only if it beats existing routers on measured results.
- Signed checkpoints for the ProvenKit decision records, anchored outside the machine (moved up: the export itself is in Sprint 5).
- Gemini CLI and other agents as their hook systems allow.
