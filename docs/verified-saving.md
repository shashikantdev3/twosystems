# How the verified saving is measured

The receipt shows three figures. The own cost is exact. The estimate is a rough count of tokens not sent again after a suggestion you took. This page is about the third, the verified saving: what it compares, when it appears and what it cannot tell you. The code is [`packages/core/src/receipt.ts`](../packages/core/src/receipt.ts); the decisions behind it are [0003](decisions/0003-verified-savings-by-holdout.md) and [0011](decisions/0011-verified-saving-in-dollars.md).

## What is compared

1. When a check is confident, twosystems draws at random: show the suggestion, or stay silent on purpose. About one in ten is held back (the holdout share).
2. For every such moment it adds up what the agent used in the next 60 minutes: input, output, cache reads and cache writes of every request, subagents and compactions included, at the published API price of the model that ran it.
3. The saving is the average cost after a held-back moment minus the average cost after a moment chosen to be shown. The cost of all of twosystems' own checks is then taken off.

A moment stays on the side the draw put it, even when the suggestion could not appear in time or nobody followed it. Dropping such moments from one side only would tilt the result.

Only sessions in which every request is recorded are counted. Today those are Claude Code sessions with the plugin, whose usage records name their task. The hook command sees only the last request of a turn, so with the hook command alone the receipt keeps saying "not enough data". Whether a session counts is decided by what was recorded before the moment, never by what came after the draw. If the plugin reloads in the middle of a turn, the rest of that turn is not counted, on either side.

If a request in the comparison ran on a model with no known price, the figure is given in tokens and names the model. Tokens are a weaker measure, because a cache read costs a tenth to a fortieth of fresh input.

## When a figure appears

There must be at least 20 moments on each side. With one in ten held back, that is about 200 confident moments. Before that the receipt says "not enough data".

The 95% interval rests on the one thing known to be random, the draw itself. The draw is repeated 2,000 times on the recorded costs, and the interval holds every constant saving those draws cannot tell apart from what was seen (a randomization test, inverted). Then the receipt says one of three things:

- **a saving**, when the whole interval is above zero;
- **that suggestions cost more**, when the whole interval is below zero;
- **no clear effect yet**, otherwise.

## How well it works

Simulated 2,000 times or more per column, with uneven costs that come in clusters, over 60 days with one in ten held back:

| | 4 moments a day | 12 moments a day | What is right |
|---|---|---|---|
| No effect: wrongly reports a cost increase | 2.8% | 2.1% | 2.5% |
| No effect: wrongly reports a saving | 1.9% | 2.0% | 2.5% |
| Suggestions cut the next hour's cost by 30%: finds the saving | 19% | 35% | as high as possible |

So a figure that appears is seldom luck, and its absence says little. Luck is not the only way to be wrong: read the limits below, the first one above all. Most real savings will read "no clear effect yet" for a long time. A larger holdout share gets there sooner and withholds more useful suggestions.

## What it does not tell you

- **A question that waits looks like a saving.** The 60 minutes start at the check. A question, or a prompt held for your choice, pauses the work until you answer; a moment held back on purpose does not. So a late answer leaves less work inside the hour. In a made-up log with the same steady work on both sides, answering every question after five minutes was enough for a false "verified saving". Starting the hour at the answer instead is wrong in the other direction when you would have been away anyway. If you often leave questions waiting, do not trust the figure. A notice pauses nothing and does not have this problem.
- **It is not your bill on a Claude plan.** It is what the same requests cost through the API at standard prices. Fast mode is priced as standard, so its cost reads too low. Cache writes of subagents and compactions are priced at five minutes, Claude Code's default, even if you changed that.
- **It is an average over all kinds of suggestion**, stuck and fresh start together.
- **Looking often finds luck.** The error rates above hold for one look. Someone who opens the receipt every day and stops at the first good one will be fooled more often.
- **Changing the holdout share half-way** mixes periods with different shares, and a change in how you work between them can look like an effect. Start a new period (`--days`) after a change.
- **The hour is a choice.** A saving that shows up later is missed. What moments less than an hour apart share is counted in both, which widens the interval.
- **It covers one person's work.** It says nothing about other people's sessions.
