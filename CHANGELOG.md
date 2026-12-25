# Changelog

All notable changes to twosystems are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0-alpha.5] - 2026-12-25

npm `twosystems` 0.1.0-alpha.5, PyPI `twosystems` 0.1.0a5 and the Claude Code plugin 0.1.0-alpha.5: a stuck notice in the modes where twosystems does not ask, a verified saving in dollars, and the measurement that ended feature work. On npm and PyPI this version also brings the changes of 0.1.0-alpha.4, which was never published there.

### Added

- **A stuck notice where twosystems does not ask** (decision 0010). People choose auto and bypass modes to be interrupted less, and don't-ask mode denies a step that would prompt. In auto, don't-ask and bypass modes, and where the permission mode is not known, the Claude Code plugin shows a status line entry and one short message when the agent seems stuck. It runs beside the step and never stops or delays it, speaks once per loop, and has its own setting (`stuck_notice`, on by default). It is recorded with the reason `notice`, `notice_holdout` or `notice_not_shown`, takes part in the holdout, and is never counted as taken or declined.
- The receipt says when suggestions cost more than they saved, and how many suggestions were only a notice.
- [docs/stuck-check-measured.md](docs/stuck-check-measured.md): the plain stuck rules measured on 355 public labelled runs. They are not shown to be better than counting steps (59% against 68% of flagged runs really stuck, difference not significant), so feature work stops. The plan and the scripts are in `bench/stuck-rules/`.
- [docs/verified-saving.md](docs/verified-saving.md): how the verified saving is measured, how often it is wrong in simulation, and what it cannot tell you.
- Claude Opus 5.6 and Claude Sonnet 5.6 in the price table (checked on 25 December 2026). `twosystems tasks` and `/twosystems` name the models they have no price for.

### Changed

- **The verified saving is in dollars at API prices, after our own cost** (decision 0011). It was in raw tokens, left subagents out, and only printed our own cost next to it. When a request has no known price the figure falls back to tokens and names the model. Figures from earlier versions are not comparable.
- It counts only sessions in which every request is recorded, which today means the Claude Code plugin's. The hook command records the last request of a turn, so with it alone the receipt says "not enough data".
- Its 95% interval comes from drawing the holdout again on the recorded costs. In simulations with no effect and one in ten held back, the earlier bootstrap interval reported a cost increase in 9 to 12% of runs, where 2.5% is right.
- `twosystems moments` keeps stuck moments from every permission mode, so there are more to label.
- With a remote decision model, the plugin now sends its short redacted summary in auto, don't-ask, bypass and unknown modes too, where it used to make no stuck check. Switching `stuck_notice` off stops that.
- In the npm package, `RECEIPT_RULES.resamples` is now `RECEIPT_RULES.redraws`.

### Fixed

- **The hook command could block a step.** It sent "ask" in every permission mode, and Claude Code's don't-ask mode denies a call that would prompt. It now asks only in the default, accept-edits and plan modes, and shows a note in the others or when the mode is not known. One case is left: in `claude -p` and the Agent SDK Claude Code denies an "ask" in every mode, and the hook cannot see that it runs there. Do not use the hook command there; the plugin makes no checks there.
- **The Codex stuck check never reached the user**, because Codex hooks do not support "ask". It now shows a note. Still not tried in a live Codex session.
- A stuck question in the Claude Code plugin is logged when it is asked, not when it is settled. A reload or a crash while the dialog was up used to drop it from one side of the holdout comparison.
- The hook command no longer loses a session's notes when another program, such as a virus scanner, holds the file for a moment. It took a file it could not read for an empty one and saved over it. Now it tries again for about a second, then skips that one note. A damaged file is kept aside as `.broken`.
- Cache writes of subagents and compactions are priced at five minutes, Claude Code's default for them. On a Claude plan they were priced as one-hour writes, 60% too much for that part.
- Compactions, which Claude Code reports without a model, are priced as the conversation's own model instead of being left out of a task's cost.
- The README and architecture page said System 2 can be switched on. It is not built; they now say so. The roadmap said alpha.4 was on npm and PyPI; both have alpha.3.

### Removed

- `bootstrapSaving` from the npm package. `holdoutSaving` takes its place.

## [0.1.0-alpha.4] - 2026-12-12

npm `twosystems` 0.1.0-alpha.4, PyPI `twosystems` 0.1.0a4 and the Claude Code plugin 0.1.0-alpha.4: the task meter, and fewer false alarms with rules only.

### Changed (rules only, the default without a key)

- **New task:** low word overlap is no longer enough. A prompt that reads as a follow-up gets a new signal, `follow_up`, and the rules stay silent: it opens as a reply ("done", "now", "haan"), points back ("this", "isko"), names a routine step ("commit", "push", "run"), is mostly pasted text, or reuses words from the conversation. Earlier prompts are now compared in full (they were cut to 400 characters), together with the agent's last answers, recent commands and file names, all kept in memory only. English and Hindi in Latin script are covered. A decision model is still asked about these prompts, and sees the signal. The rules miss some real new tasks in exchange.
- **Long break:** twosystems no longer checks on the break itself, with any engine. It waits for the next prompt, and the rules speak only if that looks like a new task. `twosystems moments` no longer makes `idle` moments; files that hold them stay valid.
- **Large conversation:** still silent with rules only, now on purpose and documented. No reliable offline sign that the work is finished was found.
- **Stuck:** the rules threshold is 0.80 (was 0.85), so the same error, or the same failing command, three times with no file changed now asks. No other combination of signals crosses the line at the default level. The medium and high false-alarm levels move with it, to 0.75 and 0.70.
- The task meter starts a new task by the same stricter rule.
- The READMEs say what rules-only mode can and cannot do, that the new-task check starts at 20,000 tokens with the system prompt and tools included, and that it runs only where prompts can be held (the terminal).
- Decision record 0009, and a design note for a quiet stuck notice in the modes without a dialog (not built).

### Added

- A `task` event type in the event log, marking where a task starts (`first_prompt`, `clear` or `new_task`), and an optional `task_id` on other records saying which task they belong to (decision 0008). It holds no prompt text. Valid and invalid examples and six shared edge cases cover it in both languages. Adapters released before this version treat a `task` record as a line they cannot read.
- The task meter in the core (`summarizeTasks`, portable): per task, wall time, requests, input, output, cache read and cache write tokens, and the cost at Anthropic's published API prices, with the 5-minute or 1-hour cache write price. Requests before a session's first task record are reported apart; models not in the price table are counted, not guessed. A price table checked on 29 November 2026 (`PRICES`, `priceFor`, `requestCost`), including the Claude Haiku 5.5 tier above 100,000 prompt tokens. Tested on a recorded session against a hand count.
- The Claude Code plugin records tasks: a task record at the first prompt, after `/clear`, and at a prompt on a new topic (`isNewTopic`, the fresh-start check's word-overlap rule without its size limit), and the task's id on every request and compaction. The status line shows the running task's time, tokens and cost at API prices, and `/twosystems` lists the session's tasks.
- `twosystems tasks` (npm): each task's time, requests, tokens and cost, with `--days`, `--session`, `--all`, `--cache 5m|1h` and `--json`.
- Subagent usage in the task meter. The plugin now records every subagent request too, marked with `usage.subagent: true` (a new optional field in the event format) and the model it ran on. The task meter counts them and breaks each task down by model (`byModel`, `subagentRequests`), so delegating to a cheaper model shows up in the cost instead of disappearing from it. The receipt's context and savings figures still follow the main conversation only.
- `bench/`: the benchmark harness from decision 0008, not published. A JSON spec of tasks, two arms, model, repeats and agent command; runs one at a time in a seeded random order, each in a fresh clone at a fixed commit with its arm's own agent config and none of the outer Claude Code session's variables; visible tests, then hidden tests copied in after the agent; one result line per run with cost and per-model usage from `claude -p --output-format json`; resumes where it stopped; refuses to run without `--yes`. `report` gives cost per solved task per arm, a 95% paired bootstrap interval over tasks, and the decision rule fixed in advance. Tested end to end with a stub agent; a CI job runs it on Linux and Windows.
- The harness gains `break_patch` (a task made by planting a bug), `fresh_history` (one-commit history in each run's copy) and a `{claude}` placeholder (`BENCH_CLAUDE`). Study tasks stay out of the repository until their runs are done.

### Fixed

- `twosystems moments` no longer takes the notes Claude Code adds about side sessions for prompts the person typed.
- The Claude Code plugin passes `claude plugin validate --strict` with Claude Code 2.1.330 as well as 2.1.303: the tests give the band the newer `isCollapsed` prop and read request bodies given as base64, and the plugin has an icon.

## [0.1.0-alpha.3] - 2026-10-20

npm `twosystems` 0.1.0-alpha.3, PyPI `twosystems` 0.1.0a3 and the Claude Code plugin 0.1.0-alpha.3: the calibration kit.

### Added (Sprint 3: calibration kit)

- `twosystems moments` (npm): reads saved Claude Code sessions line by line and replays each one at the Claude Code plugin's check points (before a tool call, after a turn, after an idle spell, and when a typed prompt would be held), with the window the session ran with, keeping every moment where twosystems would have asked its decision model: the redacted summary it would have sent and a few redacted lines of what happened next. Every moment gets a free rules score; `--score` and `--rescore` ask the configured decision model. Labels survive a new export, even when the summary comes out different; copies from forked or resumed sessions are dropped unless labelled; a damaged moments file, or one with an id used twice, is never overwritten; a score that cannot be stored is dropped, never the moment.
- `twosystems-calibrate label`: one key per moment, one session at a time in turn in a fixed shuffled order, the question worded for what started the check, saved at every answer onto the file as it is on disk, with skip, undo and quit; the model's answer is hidden unless `--show-model` is given.
- `twosystems-calibrate fit`: one act threshold per decision, chosen by fixed-sequence testing from 1.00 down so that the one-sided Clopper-Pearson upper bound on false alarms stays at the target (default 5% at 95% confidence) with the confidence kept honest, on the answers of one model version; tested on a quarter of the sessions kept aside by a hash of the session id, with a verdict only when the test has enough acts. Reproducible: the same labels give the same `decisions.lock`. With too few labels it says how many acts it needs.
- `twosystems-calibrate check`: fails on a reworded question, a new model version, drift between each moment's last two scorings, or false alarms above the target.
- `twosystems-calibrate report`: one self-contained HTML page with the labels, what each act threshold would do, the fitted thresholds and what twosystems did.
- `twosystems-calibrate validate moments FILE`.
- A new shared format, `moments.jsonl` (`schemas/moment.schema.json`), validated by both languages with the same messages, written by both under one lock file and readable by its owner only, and shared threshold cases so the Python fit and the TypeScript runtime agree on what a threshold does.
- The npm package exports `validateMoment`, `validateMomentText` and the moment types.
- Text is cut on whole characters everywhere it is stored or sent, and half characters in the input are replaced, so an emoji at a cut point can no longer leave invalid text behind.
- Decision record 0007: calibration from replayed sessions, split between the core and the Python package.

### Changed

- The Claude Code plugin uses a fitted `~/.twosystems/decisions.lock` when there is one (checked by hand, since the schema validator cannot run inside Claude Code), and `/twosystems` says per decision whether it applies; the false-alarm level setting then no longer applies.
- A lock entry fitted on another model version than the one answering is not used: the built-in thresholds apply and the decision is recorded as a lock mismatch.
- Thresholds apply to the probabilities rounded to four places, as the event log records them.
- A decision missing from a lock keeps the built-in thresholds without being recorded as a lock mismatch.

## [0.1.0-alpha.2] - 2026-10-19

npm `twosystems` 0.1.0-alpha.2, PyPI `twosystems` 0.1.0a2, and the first Claude Code plugin.

### Added (Sprint 2: Claude Code plugin)

- The twosystems plugin for Claude Code, a mod that runs inside Claude Code with no Node.js (needs Claude Code 2.1.303 or newer). Install: `/plugin install twosystems --marketplace shashikantdev3/twosystems`.
- Stuck check through Claude Code's own permission dialog, only in the permission modes that show it: Yes lets the step run, No stops so the user can tell Claude what to try instead. An answer is recorded only once Claude Code reports that its dialog appeared and no other hook answered it (checked in a live terminal session).
- Fresh-start band above the prompt with Clear, Compact and Keep going (terminal and Desktop app; a pane in VS Code), after a turn in a large conversation and after an idle spell longer than the prompt cache lifetime.
- A prompt typed in the terminal that looks like a new task in a large conversation is held until the user chooses Clear then send, Compact then send, Send as is, or Edit (can be switched off). It is sent as the user's own words. It is never dropped: it goes back into the prompt box after any draft, or keeps waiting in the band when the box is busy.
- Exact usage for every main-loop request and every compaction, a receipt line under the next answer after twosystems did something, a status line entry, and `/twosystems` with the settings and the receipt.
- Settings in `/config`: engine, OpenRouter key (in secure storage), model, Ollama address, false-alarm level, holdout, cache lifetime, prompt holding, receipt line and timeout.
- A marketplace file at the repository root, and a CI job that runs `claude plugin validate --strict` and `claude plugin test` on Linux and Windows.
- Decision record 0006: the plugin is a mod, with one event file per session.

### Changed

- The event log is now `~/.twosystems/events.jsonl` plus one file per session in `~/.twosystems/events.d/`. `twosystems receipt` and `doctor` read both and count each event once.
- The core's shared logic no longer touches Node: contract types, a plain-TypeScript SHA-256 (checked against node:crypto), ids, observations, record builders, the receipt text and messages moved into modules reachable from `portable.ts`. Engines take any fetch and the pipeline any timer. A test fails if anything reachable from `portable.ts` imports a Node module.
- `scripts/check-release.mjs` also checks the plugin's version.
- A suggestion recorded with reason `not_shown` (its moment passed before it could appear) is not counted as shown, but stays in the verified comparison as the random draw assigned it, so missed moments dilute the measured effect toward zero rather than tilt the comparison. The receipt shows how many there were (`Receipt.decisions.notShown`).
- `twosystems receipt` and `doctor` no longer stop when `events.d` is a file rather than a folder.

## [0.1.0-alpha.1] - 2026-10-19

First alpha: npm `twosystems` 0.1.0-alpha.1 and PyPI `twosystems` 0.1.0a1.

### Added (Sprint 1: core engine)

- Rule signals, computed locally for free: repeated failing command, repeated error, no file changed, many tool calls, large conversation, prompt cache probably expired, and a new prompt that looks like a different task.
- A short summary of the moment for the decision model, redacted for secrets (provider keys, tokens, private keys, connection strings, passwords, emails and long random strings) and capped at 2,400 characters. The event log stores only its hash.
- Decision engines: OpenRouter decisions API (Microsoft-Decision-1 by default, TypeSafe Jev), Ollama's local decisions endpoint (`/v1/systemone`), and a rules-only engine that needs no key.
- Two typed questions (stuck, fresh start) with stable hashes for `decisions.lock`; built-in cautious thresholds until a fitted lock exists; fitted thresholds used only for the engine and question they were fitted on.
- A 10% random holdout by default, and receipt maths: own cost, an estimate of context tokens not sent again, and a verified saving with a 95% bootstrap interval that is shown only when it clears zero.
- The `twosystems` command: `hook` (Claude Code, GitHub Copilot in VS Code, the Copilot CLI and Codex; for Copilot only the stuck check in this alpha), `receipt` and `doctor` (with `--live` for one real call per question). The hook always answers with valid JSON and exit code 0.
- Ready-made hook files in `packages/core/hooks/`: Claude Code, GitHub Copilot (one file for VS Code and the Copilot CLI) and Codex.
- Local session notes between hook calls, redacted, cut to 400 characters, changed under a short lock, and removed once unused for seven days.
- Tests for every module, a replay test over four recorded hook sessions, and a release workflow with trusted publishing to PyPI and npm.
- Decision record 0005: one hook command, with local session notes.

### Added (Sprint 0: foundations)

- Repository structure, README, license (Apache-2.0), NOTICE and citation file.
- Contributing guide, security policy, issue and pull request templates, CODEOWNERS.
- Architecture overview, first decision records and the sprint roadmap.
- JSON Schemas for the event log (`events.schema.json`) and `decisions.lock` (`decisions-lock.schema.json`), with valid and invalid examples.
- TypeScript core package with typed validators for both files (`validateEvent`, `validateEventsJsonl`, `validateLock`).
- Python package with the same validators and a `twosystems-calibrate validate` command.
- Contract tests in both languages that run the same shared examples.
- Continuous integration on Windows, macOS and Linux (Node 22 and 24; Python 3.10 to 3.14 on Linux, 3.10 and 3.14 on Windows and macOS).
- One strict rule set in both languages: RFC 3339 timestamps with a time zone and no leap seconds, plain UUIDs, no NaN or out-of-range numbers, a 16 KiB limit per event and 1 MiB per lock, and the same line splitting for event logs (Windows line endings and a leading byte order mark are accepted).
- 193 shared edge cases with the expected verdict and exact error messages (`schemas/examples/edge-cases.json`), run by both test suites.
- Hardened parsing in both languages: text must be well-formed Unicode, nesting is limited to 32 levels (checked in one pass before parsing, so deep input cannot crash Python), and repeated keys are rejected.
- Error messages are fixed sentences that never repeat a rejected value; field names other than short plain names are hidden.
- Repeated items in arrays are found with one equality rule and one linear check in both languages (ajv's built-in check skipped some duplicates, and jsonschema's compared every pair).
- Value limits: at most 4,096 values per event and 65,536 per lock, checked before the schema. For values built in code, shared objects count once per place and the text in strings and field names must also fit the size limit. The worst inputs within the limits take up to about a second in TypeScript and about 5 seconds in Python.
- `twosystems-calibrate validate` reads at most the size limit of a lock and 64 MiB of an events log, checks a log one line at a time, and prints at most 100 problems, so huge, endless or very broken files are reported quickly.
- `engine.model` and `engine.model_version` in a lock follow the same short-identifier rule as in events.
- The Python source archive leaves out the tests, which need the shared examples from the repository root.
- Invalid examples now state the field each one must be rejected at.
- Tighter privacy in the event schema: identifiers are short tokens without spaces, `reason` is a code, calibration parameters are numbers only.
- `parseJson`, `validateEventText` and `validateLockText` in the core; `parse_json`, `validate_event_text` and `validate_lock_text` in Python.
