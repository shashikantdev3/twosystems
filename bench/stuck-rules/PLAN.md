# Measurement plan: do the twosystems stuck rules find stuck runs better than counting steps?

Written 25 December 2026, before any label of any run was joined to any alarm.

## What I had seen when I wrote this
- The codebook of the dataset, which gives totals over all 1,794 runs (268 runs `thrash_repeat`, 180 runs with `repeated_command`).
- File formats and counts of step types on 18 development tasks. No per-run labels, no outcomes, no alarms.

## Data
- https://github.com/xz-Sean/cli_trajectory_analysis at commit d80f527918762bdb2dc0c6746964d908198ee10b. Archive hashes match the publisher's SHA256SUMS.
- 89 tasks, split by a hash of the task name: 18 development, 71 test. Development tasks are for writing and debugging the converter and the scorer. The reported numbers come from the 71 test tasks, run once.

## Rules under test
- The shipped code of the working copy: `findMoments` (same timing as the plugin), `stuckProbabilities`, the built-in rules threshold 0.80. No setting is changed or tuned.
- An alarm is a moment where the plugin would show its stuck question or notice. It uses only steps before it, and it needs a next step.

## Main group: runs the rules can read as they are
- OpenHands with claude, deepseek-v3.2, gpt5, kimi, qwen. These logs hold real exit codes and separate edit tools, like Claude Code.
- A shell command failed if its recorded exit code is above 0. Exit code -1 means still running, not failed. A Python cell failed if its output holds a traceback. An edit failed if the tool says so.
- `think` and `finish` are not tool calls. File edits count only through the edit tool, as shipped.

## What counts as stuck
- Main label: a failed run where the reviewers marked the behaviour after lock-in as `thrash_repeat`, or listed `repeated_command` among the warning signs before it.
- Everything else is "not stuck", passed runs included. The dataset has no stuck label for passed runs, so an alarm there counts as false by definition.
- Strict label (second look): `thrash_repeat` only.

## Measures, per run
- Precision: share of flagged runs that are stuck. Recall: share of stuck runs that are flagged.
- False alarms: alarms per run that is not stuck; share of passed runs with an alarm.
- Timing: how many calls were left after the first alarm in stuck runs, and whether an alarm came at or after the labelled start.

## Baseline: counting steps
- Flag a run when it reaches N tool calls, with the same calls counted.
- N is set so that the baseline flags the same number of runs as the rules (interpolated between two values of N). This uses no labels.
- Also shown: N = 40, the constant already in the code.

## The one test that decides
- Precision of the rules minus precision of the baseline, at the same number of flagged runs, on the main group and main label.
- 95% interval from 2,000 bootstrap samples of whole tasks, because runs of one task are alike.
- Better: the interval is above 0. Worse: below 0. Else: not shown to be better, and the stop rule applies.

## Second looks, reported but not deciding
1. Strict label. 2. Stuck runs against passed runs only.
3. All scaffolds and models, with failure guessed from the text where there is no exit code, and shell writes counted as edits because those agents have no edit tool. Terminus2 with devstral and gemini is left out: their commands were not logged.
4. A simple repeat guard: the same command 3 times in the last 10 calls, whatever its result.
5. Label quality: agreement between the main labels and the authors' second sheet for 30 runs.

## Known limits, stated in advance
- Labels were drafted by a language model and checked by one person per run; there is no second reviewer for the whole set.
- Benchmark tasks without a person in the loop, not real Claude Code sessions.
- A stuck label is about the whole run, not one moment, so it cannot fit thresholds for single moments.
