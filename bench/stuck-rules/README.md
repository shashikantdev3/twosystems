# The stuck rules against counting steps

The scripts behind [the measurement](../../docs/stuck-check-measured.md). They use a copy of the data that you get yourself. They download nothing, call no model and cost nothing.

## What you need

- Node.js 22 or newer and Python 3.10 or newer. No other packages.
- Your own copy of [cli_trajectory_analysis](https://github.com/xz-Sean/cli_trajectory_analysis) at commit `d80f527918762bdb2dc0c6746964d908198ee10b`. Leave the three archives in `raw_trajectories/` packed: the scripts read them in memory. `convert.py` warns when an archive is not the measured version.

## Run it

From this folder, with `DATA` as the path to your copy. Build the core once first, with `npm ci` and `npm run build` in the root of this repository.

```
python convert.py DATA
node replay.mjs
python score.py DATA
python check.py DATA
```

| File | What it does |
|---|---|
| [`PLAN.md`](PLAN.md), [`PLAN_ADDENDUM.md`](PLAN_ADDENDUM.md) | The plan, unchanged since before the test tasks were scored |
| `convert.py` | Turns the raw logs into one line per run. Never opens the labels |
| `replay.mjs` | Runs the shipped stuck rules over every run. Knows nothing about labels |
| `score.py` | Joins the labels and scores the rules against counting steps. `--set dev` scores the 18 development tasks |
| `check.py` | Scores the deciding test with separate code, checks the replay against rewritten rules, and tries other labels |
| [`results.txt`](results.txt) | What `score.py` and `check.py` print |

`out/` holds quotes from the logs, which in turn quote benchmark tasks. Git ignores it. Please do not publish it: the authors of the data ask that the logs are not put online as plain text.

`replay.mjs` tests the rules of the version you built, so a later change to the rules can change the numbers. The published ones hold for 0.1.0-alpha.4 and for the commit that added this folder.

## Credit

Data: Zhao and others, "Failure is a Process: The Anatomy of CLI Coding Agent Trajectories", [arXiv 2607.09510](https://arxiv.org/abs/2607.09510), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The scripts here are part of [twosystems](../../README.md), created by Shashikant, under the Apache License 2.0.
