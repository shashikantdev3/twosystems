# The stuck rules, measured

**The plain rules behind the stuck check are not shown to be better than counting steps.** On 355 public labelled runs, 59% of the runs the rules flagged were really stuck. Flagging the longest runs instead was right 68% of the time. The difference is not statistically significant, so the rules are not proven worse either. There is just no sign that they add anything, so feature work on twosystems stops here.

Measured on 25 December 2026. The scripts are in [`bench/stuck-rules/`](../bench/stuck-rules/README.md).

## The question

The stuck check looks for the same failing command, the same error, no file changing and a very long run. The simplest alternative looks at nothing: it says "this run has taken many steps". When the rules raise an alarm, are they right more often than that?

Only the plain rules were tested. They are the default without a key. The rules of 0.1.0-alpha.4 and those in the commit that added this page raise the same alarms on these runs. The check with a decision model was not tested.

## The plan came first

- **Written before the result.** [The plan](../bench/stuck-rules/PLAN.md) was written before any label was joined to any alarm. Its SHA-256 is `f0bf3025948059a0df4b284605aed6e691245ff7d1086a27db491f6dd20deb81`.
- **One addition.** [The addendum](../bench/stuck-rules/PLAN_ADDENDUM.md) adds two second looks. It was written after the scorer had run on the development tasks and before any test task was scored. Its SHA-256 is `619363b9fa885698394965ff807d99fa678beb42418add039d076f895ac0e061`.
- **What the hashes prove.** They show which text we mean. The plan was not published in advance, so for the order of events you have only our word.
- **No tuning on the test.** The 89 tasks were split by a hash of their names: 18 for building the scripts, 71 for the result. No threshold was changed.
- **The stop rule.** The rules count as better only if the whole 95% interval of the difference is above zero. If not, no more features. The plan refers to this rule by name only, so it is spelled out here.

## The data

The runs come from [cli_trajectory_analysis](https://github.com/xz-Sean/cli_trajectory_analysis) at commit `d80f527918762bdb2dc0c6746964d908198ee10b`: 1,794 runs of command-line coding agents on 89 benchmark tasks, labelled by the authors of the paper credited below.

- **Main group:** the 355 test runs of the OpenHands agent with five models. Their logs hold real exit codes and separate edit tools, as Claude Code's do.
- **Stuck:** a failed run where the authors marked the agent as thrashing after the point of no return, or listed repeated commands among the warning signs before it. That is 88 of the 355 runs (25%).
- **Counting steps:** flag a run when it reaches N tool calls. N was set so that both methods flag the same number of runs, which needs no labels. It came out at about 95 calls.

## The result

Both methods flagged 22 of the 355 runs. The ranges are 95% intervals from resampling whole tasks.

| | Stuck rules | Counting steps |
|---|---|---|
| Flagged runs that were stuck (precision) | 59.1% (35.7 to 81.2) | 68.2% (43.8 to 88.9) |
| Stuck runs that were flagged (recall) | 14.8% (7.4 to 22.1) | 17.0% |
| Calls left after the first alarm, median | 42 | 36 |

**The deciding test:** the rules' precision minus that of counting steps is -9.1 points (-30.0 to 9.1). The interval includes zero, so the rules are not shown to be better.

Two more facts about the rules:

- **They rarely disturb a healthy run.** 9 of the 267 runs that were not stuck had an alarm, and 1 of the 135 runs that passed.
- **They miss most stuck runs.** 75 of 88 had no alarm. In 12 of the 13 they did flag, an alarm came after the labelled start of the trouble.

### Second looks

These were fixed before the test tasks were scored. They decide nothing.

| | Runs flagged | Precision, rules minus counting |
|---|---|---|
| Only runs marked as thrashing count as stuck | 22 | -18.2 points (-38.1 to 3.2) |
| Stuck runs against passed runs only | 14 | 0.0 points (-21.4 to 25.0) |
| All agents, 1,302 runs, failures partly guessed from the text | 60 | +1.7 points (-15.1 to 18.0) |
| Rules that speak more often (the "unsure" band counts too) | 74 | -0.9 points (-13.2 to 10.5) |
| A simple guard instead of our rules: the same command 3 times in 10 calls | 108 | -1.5 points (-10.2 to 7.1) |

None of them clearly beats counting steps. For comparison, counting to 40 calls, a limit already in our code, flags 113 runs: 47% of them are stuck, and it finds 60% of the stuck runs. The full output, with each agent on its own, is in [`results.txt`](../bench/stuck-rules/results.txt).

## The limits

- **The labels are not certain.** A language model drafted them and one author reviewed each run. We found no count of how many labels were changed.
- **There is no agreement figure for the "stuck" labels.** We found none in the paper. Our plan was to work one out from the authors' second label sheet, but that sheet does not hold these labels. For 60 runs, the agreement between two authors on other labels (kappa, where 1 is perfect) was 0.73 on the decisive mistake, 0.62 on the point of no return and 0.44 on the cause. So treat 59% and 68% as rough numbers.
- **Only 22 runs were flagged.** That can show a large difference and nothing smaller. Between the two methods, only 18 runs differ: 9 flagged by the rules alone (6 stuck) and 9 by counting alone (8 stuck).
- **These are benchmark tasks, not real sessions.** Nobody was there to step in, and the agent was not Claude Code.
- **A label describes a whole run.** It says little about whether one alarm came at the right moment.

Could wrong labels hide a benefit? We added three checks after seeing the result, so they decide nothing:

| Main group | Rules | Counting steps | Difference in points |
|---|---|---|---|
| "The run failed its tests" in place of the stuck label, which needs no reviewer | 21 of 22 | 21 of 22 | 0.0 (-13.3 to 14.3) |
| Without the 38 runs whose stuck labels were marked uncertain | 11 of 16 | 11.5 of 16 | -3.1 (-23.1 to 19.0) |
| Only the "repeated commands" label | 7 of 22 | 7 of 22 | 0.0 (-22.2 to 22.2) |

The rules are ahead in none of them. Random label errors can still hide a real difference. A reviewer may also call a long run "thrashing" more easily, which would favour counting steps.

## What follows

- **Feature work stops.** We will not build more on rules that show no benefit over a step counter.
- **What is built stays available**, as an alpha, with this result next to it.
- **Another attempt needs new data.** The 71 test tasks have now been used and cannot give a fair second result.

## Checks on our own work

- A second program that shares no code with the scorer gives the same difference: -9.1 points (-30.8 to 8.7).
- The rules, written again from their description without the repeated-error signal, agree with the shipped code at 12,103 of 12,104 check points.
- The scripts were tidied for publishing after the test. They give the same alarms for all 1,794 runs and the same scores.

## Credit and licence

The runs and labels are the work of the authors of "Failure is a Process: The Anatomy of CLI Coding Agent Trajectories" (Zhao and others, [arXiv 2607.09510](https://arxiv.org/abs/2607.09510)). Their data is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). We did not change it, and we computed the numbers about our rules from it. The authors have not reviewed this page. They ask that the logs are not published as plain text, so nothing here quotes them.
