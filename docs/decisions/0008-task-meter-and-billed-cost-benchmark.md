# 0008: A task meter, and a benchmark that measures the bill

**Status:** Accepted, 29 November 2026 (open points at the end)

## Context

twosystems promises savings that are checked, not claimed (decision 0003). Many token and context tools report large savings from their own counters, but independent paired tests of the bill found small savings, none, or higher costs: Quesma on rtk, the JetBrains AI blog on caveman and ponytail, and Weinberger and Hozez ("Token Reduction Is Not Cost Reduction", arXiv 2607.12161). Prompt caching is the main reason: most input is re-read from the cache at a fraction of the price, so cutting tokens can break the cache and cost more.

Nobody using an agent sees what one task cost. The Claude Code plugin already records exact usage for every request (input, output, cache read and cache write tokens), but only as totals in the receipt.

## Decision

- **Task meter.** The core groups usage records into tasks and reports, per task: wall time, the four token counts, and the cost at the provider's published prices. A task starts at the first prompt of a session, after `/clear`, or at a prompt the rules see as a new task, and ends where the next one starts. The exact rule is fixed in the shared schema with examples, so both languages agree. It uses only the local event log; nothing new leaves the machine. Shown by `twosystems tasks` and a line in the plugin.
- **Benchmark harness.** A harness in this repository runs coding tasks with an agent in headless mode, with a tool switched off and on, and records what the provider reports for every request.
  - Paired design: every task runs with the tool off and on, at least 3 times each, in a random order, one run at a time, so that runs never share a cached prefix (concurrent runs can, which distorts cost; see arXiv 2611.22238).
  - Measures: provider-reported usage per request including cache reads and writes; billed cost at the prices on the run date; pass rate from the task's own tests; cost per solved task; paired bootstrap intervals. Cost is never reported without the pass rate.
  - Claude Code first; Codex and the Copilot CLI later, as their headless modes allow.
  - Tools under test are set up by named, scripted steps, so any run can be repeated. twosystems itself is one of them.
  - Results: per-run usage, outcomes and the exact versions of agent, model and tool are published as open data. Prompts and transcripts are not, unless the task set is public and the run holds nothing private.
- **Small pilot first.** A few tasks, baseline only, to measure the cost per run before committing a budget to the full study.

## Consequences

- The task meter is useful on its own and can ship before the harness.
- The harness spends real API credits. The pilot sizes the budget; the full study runs only within an agreed cap.
- Standard task sets such as SWE-bench Verified grade inside Linux containers, so the harness needs Docker (or WSL2 with Docker on Windows), or a task set that grades with plain local test runs.
- Three repeats per arm give wide intervals for small effects. The results say so, rather than claim a difference the data cannot show.
- A tool can change what the agent does, not only how many tokens it sends. The paired runs measure the whole effect, as a user would pay for it.

## Open points

- The API budget for the pilot and the full study.
- The task set and how it is graded.
- The final list of tools under test.
- Whether the task meter ships first as its own alpha release.
