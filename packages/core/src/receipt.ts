// Receipt maths: what twosystems did, what it cost, and what it saved.
// Three figures, never mixed up: our own cost (exact), an estimate (labelled as
// one), and a verified figure from the random holdout that is shown only when
// its confidence interval clears zero. The method is written down in
// docs/verified-saving.md.
// Part of twosystems, created by Shashikant.
import type { Band, TwoSystemsEvent, Usage } from "./model.js";
import { NOTICE_REASONS } from "./notice.js";
import { type TaskOptions, requestCost, withModels } from "./tasks.js";

type DecisionEvent = TwoSystemsEvent & { type: "decision" };
type UsageEvent = TwoSystemsEvent & { type: "usage" };

/** Settings for the verified figure. */
export const RECEIPT_RULES = {
  /** Fewest moments needed in each group (shown and held out) before comparing them. */
  minPerGroup: 20,
  /** How long after a moment its usage counts towards the outcome. */
  windowMinutes: 60,
  /** How many times the holdout's coin flips are drawn again for the confidence interval. */
  redraws: 2000,
  /** Requests after an accepted suggestion that the estimate counts at most. */
  maxRequestsCounted: 50,
} as const;

export interface Interval {
  mean: number;
  low: number;
  high: number;
}

export interface Receipt {
  sessions: number;
  decisions: {
    total: number;
    byBand: Record<Band, number>;
    /** Suggestions the user saw, notices included. */
    shown: number;
    /** Stuck suggestions among them that were only a notice, with nothing to answer (decision 0010). */
    notices: number;
    /** Suggestions due to be shown whose moment passed before they could appear. */
    notShown: number;
    /** Moments where a suggestion was due but held back on purpose. */
    heldOut: number;
  };
  actions: { accepted: number; declined: number };
  /** What twosystems itself spent on decision models, in US dollars. */
  ownCostUsd: number;
  /** Context tokens not sent again after accepted suggestions. An estimate, not a measurement. */
  estimatedTokensSaved: number;
  verified:
    | { status: "not_enough_data"; shown: number; heldOut: number; needed: number }
    | {
        /** `verified`: the whole interval is above zero. `costs_more`: all of it is below zero. */
        status: "no_clear_effect" | "verified" | "costs_more";
        /** `usd` at API prices, or `tokens` when a request in the comparison has no known price. */
        unit: "usd" | "tokens";
        /** Saved per suggestion chosen to be shown. In `usd` our own cost is already taken off. */
        perMoment: Interval;
        /** Our own cost per suggestion chosen to be shown, taken off `perMoment` when it is in `usd`. */
        ownCostUsd: number;
        /** The models with no known price that put the figure in tokens. */
        unpriced: string[];
        shown: number;
        heldOut: number;
      };
}

function ms(ts: string): number {
  return Date.parse(ts);
}

/** Tokens a request used: everything sent and received, or the context size when that is all we know. */
export function requestTokens(usage: Usage): number {
  const parts = [usage.input_tokens, usage.output_tokens, usage.cache_read_tokens, usage.cache_write_tokens];
  const known = parts.filter((p): p is number => p !== undefined);
  return known.length > 0 ? known.reduce((a, b) => a + b, 0) : (usage.context_tokens ?? 0);
}

/** Small, fast, seedable random numbers so the same log always gives the same receipt. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Index of the first usage record strictly after the given time. The list is in time order.
function firstAfter(series: readonly UsageEvent[], at: number): number {
  let lo = 0;
  let hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ms((series[mid] as UsageEvent).ts) <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sumOf(values: readonly number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function percentile(sorted: readonly number[], p: number): number {
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return a + (b - a) * (index - lo);
}

/**
 * What the shown moments saved: the mean of the held-back ones minus the mean of
 * the shown ones, with a 95% interval. Positive means the shown ones used less.
 *
 * The interval rests on the one thing known to be random: which moments were
 * held back. The coin flips are drawn again many times, keeping the group sizes,
 * and the interval holds every constant saving those draws cannot tell apart
 * from what was seen (a randomization test, inverted). A bootstrap of the two
 * means is not used, because the held-back group is small and costs are skewed:
 * simulated with no effect and a 10% holdout, it reported a cost increase in 9
 * to 12% of runs, where 2.5% is right.
 */
export function holdoutSaving(
  heldBack: readonly number[],
  shown: readonly number[],
  redraws: number = RECEIPT_RULES.redraws,
  random: () => number = seededRandom(heldBack.length * 7919 + shown.length),
): Interval {
  const values = [...heldBack, ...shown];
  const held = heldBack.length;
  const total = sumOf(values);
  const difference = (heldSum: number) => heldSum / held - (total - heldSum) / shown.length;
  const mean = difference(sumOf(heldBack));
  const order = values.map((_, i) => i);
  const savings: number[] = [];
  for (let r = 0; r < redraws; r += 1) {
    let heldSum = 0;
    let swapped = 0; // moments drawn as held back that were really shown
    for (let i = 0; i < held; i += 1) {
      const j = i + Math.floor(random() * (order.length - i));
      const pick = order[j] as number;
      order[j] = order[i] as number;
      order[i] = pick;
      heldSum += values[pick] as number;
      if (pick >= held) swapped += 1;
    }
    // Drawing the very same split says nothing about the size of the saving.
    if (swapped > 0) savings.push((mean - difference(heldSum)) / (swapped / held + swapped / shown.length));
  }
  savings.sort((a, b) => a - b);
  // Sums of the same costs in another order differ in the last digits, which must not read as an effect.
  const noise = (Math.abs(total) / values.length) * 1e-9;
  const clean = (x: number) => (Math.abs(x) <= noise ? 0 : x);
  return { mean: clean(mean), low: clean(percentile(savings, 0.025)), high: clean(percentile(savings, 0.975)) };
}

function groupBy(list: readonly UsageEvent[], key: (u: UsageEvent) => string): Map<string, UsageEvent[]> {
  const groups = new Map<string, UsageEvent[]>();
  for (const u of list) {
    const k = key(u);
    const group = groups.get(k);
    if (group === undefined) groups.set(k, [u]);
    else group.push(u);
  }
  return groups;
}

/**
 * Build a receipt from events, which may come from many sessions and agents.
 *
 * After a /clear the agent starts a new session, so what happens after a
 * moment is followed per agent, across sessions, not per session. Other
 * sessions of the same agent in that hour add noise to both groups equally,
 * because the holdout is random; they do not bias the comparison. What moments
 * less than an hour apart share is counted in both.
 */
export function buildReceipt(events: readonly TwoSystemsEvent[], options: TaskOptions = {}): Receipt {
  const sorted = [...events].sort((a, b) => ms(a.ts) - ms(b.ts));
  const decisions = sorted.filter((e): e is DecisionEvent => e.type === "decision");
  const allUsage = sorted.filter((e): e is UsageEvent => e.type === "usage");
  // Subagent requests carry their own, smaller contexts, so the context estimate
  // follows the main conversation only.
  const usage = allUsage.filter((u) => u.usage.subagent !== true);
  const usageBySession = groupBy(usage, (u) => `${u.agent}\n${u.session}`);
  const usageByAgent = groupBy(usage, (u) => u.agent);
  // The verified figure counts measured usage only, never estimates, and counts
  // subagents, or handing work to one would look like a saving. It needs every
  // request, so only records that name their task count: the Claude Code plugin
  // writes those, while the hook command sees just the last request of a turn.
  const complete = withModels(allUsage.filter((u) => u.usage.source === "exact")).filter((u) => u.task_id !== undefined);
  const completeByAgent = groupBy(complete, (u) => u.agent);
  const completeSince = new Map<string, number>();
  for (const u of complete) {
    const k = `${u.agent}\n${u.session}`;
    if (!completeSince.has(k)) completeSince.set(k, ms(u.ts));
  }
  const windowMs = RECEIPT_RULES.windowMinutes * 60_000;
  const within = (series: readonly UsageEvent[], from: number) =>
    series.slice(firstAfter(series, from), firstAfter(series, from + windowMs));

  const byBand: Record<Band, number> = { act: 0, unsure: 0, silent: 0, not_evaluated: 0 };
  let ownCostUsd = 0;
  const decisionById = new Map<string, DecisionEvent>();
  for (const d of decisions) {
    byBand[d.decision.band] += 1;
    ownCostUsd += d.decision.cost_usd ?? 0;
    decisionById.set(d.id, d);
  }
  // Every moment the coin was flipped for stays in the comparison, as it was
  // assigned: dropping moments from one group after the flip would bias it. A
  // suggestion whose moment passed before it could appear (reason "not_shown",
  // "notice_not_shown" for a notice) is therefore still in the shown group; it
  // only waters the effect down, and it is not counted as one the user saw.
  const due = decisions.filter((d) => d.decision.band === "act" && d.decision.suggestion !== undefined);
  const assigned = due.filter((d) => !d.decision.holdout);
  const heldOut = due.filter((d) => d.decision.holdout);
  const count = (reason: string) => assigned.filter((d) => d.decision.reason === reason).length;
  const notShown = count("not_shown") + count(NOTICE_REASONS.notShown);

  // Estimate: when the user cleared or compacted after a suggestion, the context
  // that shrank is not sent again with each later request in the next hour.
  // When a session's requests started, so a clear can be followed into the new
  // session it opens without counting other windows that were already running.
  const sessionStart = new Map<string, number>();
  for (const u of usage) {
    const k = `${u.agent}\n${u.session}`;
    if (!sessionStart.has(k)) sessionStart.set(k, ms(u.ts));
  }
  let accepted = 0;
  let declined = 0;
  let estimatedTokensSaved = 0;
  const answered = new Set<string>();
  for (const action of sorted) {
    if (action.type !== "user_action") continue;
    const source = decisionById.get(action.user_action.decision_id);
    // Each suggestion counts once, by the user's first answer to it.
    if (source === undefined || answered.has(source.id)) continue;
    answered.add(source.id);
    const taken = action.user_action.action;
    if (taken === "dismissed" || taken === "ignored" || taken === "keep_going" || taken === "continue") {
      declined += 1;
      continue;
    }
    accepted += 1;
    if (taken !== "clear" && taken !== "compact") continue;
    const at = ms(action.ts);
    const own = usageBySession.get(`${source.agent}\n${source.session}`) ?? [];
    const before = own.slice(0, firstAfter(own, at)).findLast((u) => u.usage.context_tokens !== undefined);
    const after = within(usageByAgent.get(source.agent) ?? [], at)
      .filter((u) => u.session === source.session || (sessionStart.get(`${u.agent}\n${u.session}`) ?? 0) > at)
      .slice(0, RECEIPT_RULES.maxRequestsCounted);
    const next = after.find((u) => u.usage.context_tokens !== undefined);
    if (before === undefined || next === undefined) continue;
    const shrink = Math.max(0, (before.usage.context_tokens ?? 0) - (next.usage.context_tokens ?? 0));
    estimatedTokensSaved += shrink * after.length;
  }

  const sessions = new Set(sorted.map((e) => `${e.agent}\n${e.session}`)).size;
  const base = {
    sessions,
    decisions: { total: decisions.length, byBand, shown: assigned.length - notShown, notices: count(NOTICE_REASONS.shown), notShown, heldOut: heldOut.length },
    actions: { accepted, declined },
    ownCostUsd,
    estimatedTokensSaved,
  };

  // Verified: compare what the agent cost in the hour after a suggestion chosen to be
  // shown with the hour after a held-back one, in sessions with complete usage. Only
  // what was recorded before the moment decides that, so the draw cannot affect it.
  const measured = (d: DecisionEvent) => (completeSince.get(`${d.agent}\n${d.session}`) ?? Infinity) <= ms(d.ts);
  const shownMeasured = assigned.filter(measured);
  const heldMeasured = heldOut.filter(measured);
  if (shownMeasured.length < RECEIPT_RULES.minPerGroup || heldMeasured.length < RECEIPT_RULES.minPerGroup) {
    return {
      ...base,
      verified: { status: "not_enough_data", shown: shownMeasured.length, heldOut: heldMeasured.length, needed: RECEIPT_RULES.minPerGroup },
    };
  }
  const following = (d: DecisionEvent) => within(completeByAgent.get(d.agent) ?? [], ms(d.ts));
  const cost = (u: UsageEvent) => requestCost(u.usage, options.cacheWrite);
  const noPrice = [...shownMeasured, ...heldMeasured].flatMap(following).filter((u) => cost(u) === undefined);
  const unpriced = [...new Set(noPrice.map((u) => u.usage.model ?? "a request that names no model"))].sort();
  const unit: "usd" | "tokens" = unpriced.length === 0 ? "usd" : "tokens";
  const outcome = (d: DecisionEvent) => sumOf(following(d).map((u) => (unit === "usd" ? (cost(u) ?? 0) : requestTokens(u.usage))));
  // Every check in these sessions costs us, whatever came of it, so the whole of it
  // is spread over the suggestions that could have saved something.
  const ownCost = sumOf(decisions.filter(measured).map((d) => d.decision.cost_usd ?? 0)) / shownMeasured.length;
  const saving = holdoutSaving(heldMeasured.map(outcome), shownMeasured.map(outcome));
  const off = unit === "usd" ? ownCost : 0;
  const perMoment: Interval = { mean: saving.mean - off, low: saving.low - off, high: saving.high - off };
  return {
    ...base,
    verified: {
      status: perMoment.low > 0 ? "verified" : perMoment.high < 0 ? "costs_more" : "no_clear_effect",
      unit,
      perMoment,
      ownCostUsd: ownCost,
      unpriced,
      shown: shownMeasured.length,
      heldOut: heldMeasured.length,
    },
  };
}
