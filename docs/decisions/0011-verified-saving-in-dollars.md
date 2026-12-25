# 0011: The verified saving is in dollars, after our own cost, with an interval from the draw

**Status:** Accepted, 25 December 2026. Replaces the bootstrap interval in decision 0003.

## Context

The receipt promised that our own cost is subtracted. It was only printed next to the figure. Three more things were wrong with the verified figure:

- It counted raw tokens. A cache read counted as much as an output token, which costs at least 50 times more, so a change that saved tokens and broke the cache could look like a saving.
- It left subagents out, so handing work to one looked like a saving.
- A clear cost increase was reported as "no clear effect".

The bootstrap interval also did not hold with a small holdout. Simulated with no effect and one in ten held back, it reported a cost increase in 9 to 12% of runs, where 2.5% is right.

## Decision

- Outcomes are priced at the published API prices, with subagents and compactions. If any request has no known price, the whole comparison falls back to tokens and names the model.
- Only sessions in which every request is recorded take part, which today means the Claude Code plugin's.
- The cost of every check is spread over the suggestions chosen to be shown and taken off.
- The interval comes from drawing the holdout again on the recorded costs (a randomization test, inverted).
- The receipt says when suggestions cost more.

The method and its limits are in [docs/verified-saving.md](../verified-saving.md).

## Consequences

- Figures from earlier versions are not comparable with these.
- `bootstrapSaving` is gone from the npm package; `holdoutSaving` takes its place.
- The price table must be kept up to date, or new models push the figure back to tokens.
- The interval keeps its error rate but is wide. Real savings will often read "no clear effect yet".
