// Tests for the receipt maths. Part of twosystems, created by Shashikant.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { TwoSystemsEvent } from "../src/contracts.js";
import { validateEvent } from "../src/contracts.js";
import { RECEIPT_RULES, buildReceipt, holdoutSaving, requestTokens, seededRandom } from "../src/receipt.js";
import { formatReceipt, money } from "../src/receipttext.js";

const T0 = Date.parse("2026-10-19T10:00:00Z");
let counter = 0;
const id = () => `00000000-0000-4000-8000-${(counter++).toString(16).padStart(12, "0")}`;
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

const TASK = "0a7a7a7a-0000-4000-8000-000000000000";

/** One request as the Claude Code plugin records it, with its task. */
function usage(session: string, minute: number, context: number, cost?: number): TwoSystemsEvent {
  const u: TwoSystemsEvent = { v: 1, id: id(), ts: at(minute), type: "usage", agent: "claude-code", session, task_id: TASK, usage: { source: "exact", input_tokens: 100, cache_read_tokens: context, output_tokens: 50, context_tokens: context } };
  if (cost !== undefined && u.type === "usage") u.usage.cost_usd = cost;
  return u;
}

function decision(session: string, minute: number, holdout: boolean, cost = 0.00002): TwoSystemsEvent & { type: "decision" } {
  return {
    v: 1,
    id: id(),
    ts: at(minute),
    type: "decision",
    agent: "claude-code",
    session,
    decision: {
      name: "fresh_start",
      engine: { kind: "openrouter", model: "microsoft/microsoft-decision-1-20261009" },
      state_hash: `sha256:${"a".repeat(64)}`,
      probabilities: { continue: 0.05, compact: 0.05, clear: 0.9 },
      suggestion: "clear",
      band: "act",
      holdout,
      cost_usd: cost,
      ...(holdout ? { reason: "holdout" } : {}),
    },
  };
}

test("requestTokens adds up every part, or falls back to the context size", () => {
  assert.equal(requestTokens({ source: "exact", input_tokens: 10, output_tokens: 5, cache_read_tokens: 100, cache_write_tokens: 1 }), 116);
  assert.equal(requestTokens({ source: "estimate", context_tokens: 5000 }), 5000);
  assert.equal(requestTokens({ source: "estimate" }), 0);
});

test("the interval is reproducible, centred on the difference in means and does not depend on the order", () => {
  const heldBack = [10, 12, 11, 13, 12, 10, 11, 12];
  const shown = [5, 6, 5, 7, 6, 5, 6, 5];
  const a = holdoutSaving(heldBack, shown, 1000, seededRandom(1));
  assert.deepEqual(a, holdoutSaving(heldBack, shown, 1000, seededRandom(1)));
  assert.equal(a.mean, 11.375 - 5.625);
  assert.ok(a.low > 0 && a.low < a.mean && a.mean < a.high);
  // Adding the same saving to every shown moment moves the whole interval by it.
  const moved = holdoutSaving(heldBack, shown.map((x) => x - 3), 1000, seededRandom(1));
  for (const part of ["mean", "low", "high"] as const) assert.ok(Math.abs(moved[part] - a[part] - 3) < 1e-9, part);
});

test("with no effect, a small held-back group and skewed costs, both false claims stay rare", () => {
  // Normal draws would hide the problem: a few expensive hours dominate real costs.
  const random = seededRandom(20261225);
  const cost = () => Math.exp(1.2 * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()));
  const worlds = 400;
  let saves = 0;
  let costsMore = 0;
  for (let w = 0; w < worlds; w += 1) {
    const { low, high } = holdoutSaving(Array.from({ length: 22 }, cost), Array.from({ length: 200 }, cost), 400, random);
    if (low > 0) saves += 1;
    if (high < 0) costsMore += 1;
  }
  // 2.5% each is right; 5% leaves room for the luck of 400 worlds. A bootstrap of the means claims a cost increase in about 10%.
  assert.ok(saves / worlds <= 0.05, `false savings ${saves}`);
  assert.ok(costsMore / worlds <= 0.05, `false cost increases ${costsMore}`);
});

test("an empty log gives an empty receipt that asks for more data", () => {
  const r = buildReceipt([]);
  assert.equal(r.decisions.total, 0);
  assert.equal(r.ownCostUsd, 0);
  assert.deepEqual(r.verified, { status: "not_enough_data", shown: 0, heldOut: 0, needed: RECEIPT_RULES.minPerGroup });
});

test("subagent requests are left out of the context estimate", () => {
  const d = decision("s1", 10, false);
  const sub = usage("s1", 11.5, 9_000);
  if (sub.type === "usage") sub.usage.subagent = true;
  const events: TwoSystemsEvent[] = [
    usage("s1", 9, 160_000),
    d,
    { v: 1, id: id(), ts: at(11), type: "user_action", agent: "claude-code", session: "s1", user_action: { decision_id: d.id, action: "clear" } },
    sub,
    usage("s1", 12, 20_000),
  ];
  assert.deepEqual(validateEvent(sub), { ok: true, errors: [] });
  assert.equal(buildReceipt(events).estimatedTokensSaved, 160_000 - 20_000);
});

test("an accepted clear is estimated from the context that shrank, times the requests after it", () => {
  const d = decision("s1", 10, false);
  const events: TwoSystemsEvent[] = [
    usage("s1", 1, 150_000),
    usage("s1", 9, 160_000),
    d,
    { v: 1, id: id(), ts: at(11), type: "user_action", agent: "claude-code", session: "s1", user_action: { decision_id: d.id, action: "clear" } },
    usage("s1", 12, 20_000),
    usage("s1", 13, 25_000),
    usage("s1", 14, 30_000),
  ];
  for (const e of events) assert.deepEqual(validateEvent(e), { ok: true, errors: [] });
  const r = buildReceipt(events);
  assert.equal(r.estimatedTokensSaved, (160_000 - 20_000) * 3);
  assert.deepEqual(r.actions, { accepted: 1, declined: 0 });
  assert.equal(r.decisions.shown, 1);
  assert.equal(r.sessions, 1);
});

test("the verified figure appears only when the interval clears zero", () => {
  const events: TwoSystemsEvent[] = [];
  for (let i = 0; i < 50; i += 1) {
    // Moments two hours apart, so their hour-long windows do not overlap.
    const start = i * 120;
    if (i % 2 === 0) {
      // Held back: the session keeps its big context for the next hour.
      events.push(usage(`h${i}`, start - 1, 150_000, 0.05), decision(`h${i}`, start, true), usage(`h${i}`, start + 5, 150_000, 0.05), usage(`h${i}`, start + 10, 150_000, 0.05));
    } else {
      // Shown: the user cleared, and the new session is cheap.
      events.push(usage(`s${i}`, start - 1, 150_000, 0.05), decision(`s${i}`, start, false), usage(`s${i}-new`, start + 5, 20_000, 0.01), usage(`s${i}-new`, start + 10, 20_000, 0.01 + (i % 3) * 0.001));
    }
  }
  const r = buildReceipt(events);
  assert.equal(r.verified.status, "verified");
  if (r.verified.status === "verified") {
    assert.equal(r.verified.unit, "usd");
    assert.ok(r.verified.perMoment.low > 0);
    assert.ok(Math.abs(r.verified.perMoment.mean - 0.079) < 0.002, String(r.verified.perMoment.mean));
  }
  assert.ok(Math.abs(r.ownCostUsd - 50 * 0.00002) < 1e-12);

  const noEffect: TwoSystemsEvent[] = [];
  for (let i = 0; i < 50; i += 1) {
    const start = i * 120;
    const same = 0.02 + (i % 5) * 0.01;
    noEffect.push(usage(`m${i}`, start - 1, 50_000, 0.05), decision(`m${i}`, start, i % 2 === 0), usage(`m${i}`, start + 5, 50_000, same));
  }
  assert.equal(buildReceipt(noEffect).verified.status, "no_clear_effect");
});

test("usage outside the hour after a moment does not count, and estimates never count as verified", () => {
  const events: TwoSystemsEvent[] = [];
  for (let i = 0; i < 40; i += 1) {
    const start = i * 200;
    events.push(usage(`m${i}`, start - 1, 1000, 0.01), decision(`m${i}`, start, i % 2 === 0, 0), usage(`m${i}`, start + 30, 1000, 0.01));
    if (i % 2 === 0) events.push(usage(`m${i}`, start + 61, 900_000, 9));
  }
  const { verified } = buildReceipt(events);
  assert.ok(verified.status === "no_clear_effect", verified.status);
  assert.equal(verified.perMoment.mean, 0);

  const estimates: TwoSystemsEvent[] = [];
  for (let i = 0; i < 60; i += 1) {
    const d = decision(`c${i}`, i * 120, i % 2 === 0);
    estimates.push({ ...d, agent: "copilot" });
    estimates.push({ v: 1, id: id(), ts: at(i * 120 + 5), type: "usage", agent: "copilot", session: `c${i}`, usage: { source: "estimate", context_tokens: 50_000 } });
  }
  assert.deepEqual(buildReceipt(estimates).verified, { status: "not_enough_data", shown: 0, heldOut: 0, needed: RECEIPT_RULES.minPerGroup });
});

test("only sessions with every request recorded count as verified, not those of the hook command alone", () => {
  // The hook command records the last request of a turn, exact but without a task.
  const lastOnly = (u: TwoSystemsEvent): TwoSystemsEvent => {
    if (u.type === "usage") delete u.task_id;
    return u;
  };
  const hookOnly = Array.from({ length: 60 }, (_, i) => [
    decision(`k${i}`, i * 120, i % 2 === 0),
    lastOnly(usage(`k${i}`, i * 120 + 5, 50_000, i % 2 === 0 ? 0.5 : 0.01)),
  ]).flat();
  const nothing = { status: "not_enough_data", shown: 0, heldOut: 0, needed: RECEIPT_RULES.minPerGroup };
  assert.deepEqual(buildReceipt(hookOnly).verified, nothing);
  assert.match(formatReceipt(buildReceipt(hookOnly), 30), /not enough data yet \(0 chosen to show and 0 held back with complete usage; 20 of each needed\)/);

  // Someone who moved from the hook command to the plugin: only the plugin's sessions count.
  const plugin = [usage("new", 9_999, 50_000, 0.01), decision("new", 10_000, false)];
  assert.deepEqual(buildReceipt([...hookOnly, ...plugin]).verified, { ...nothing, shown: 1 });
  // What comes after the moment may depend on the draw, so it cannot let a moment in.
  const later = [decision("late", 20_000, false), usage("late", 20_001, 50_000, 0.01)];
  assert.deepEqual(buildReceipt([...hookOnly, ...plugin, ...later]).verified, { ...nothing, shown: 1 });
});

/** 25 held-back and 25 shown moments, two hours apart, each followed by what `after` returns. */
function experiment(after: (heldBack: boolean, minute: number, i: number) => TwoSystemsEvent[], cost = 0): TwoSystemsEvent[] {
  return Array.from({ length: 50 }, (_, i) => [usage(`m${i}`, i * 120 - 1, 10_000, 0.05), decision(`m${i}`, i * 120, i % 2 === 0, cost), ...after(i % 2 === 0, i * 120 + 5, i)]).flat();
}

function request(session: string, minute: number, model: string | undefined, output: number, subagent = false): TwoSystemsEvent {
  const u = usage(session, minute, 10_000);
  if (u.type === "usage") {
    u.usage.output_tokens = output;
    if (model !== undefined) u.usage.model = model;
    if (subagent) u.usage.subagent = true;
  }
  return u;
}

test("the verified figure is priced per request, with the cache lifetime asked for", () => {
  // Shown moments write 10,000 cache tokens less; every request names its model.
  const events = experiment((heldBack, minute, i) => {
    const u = request(`m${i}`, minute, "claude-opus-5-6", 1_000 + (i % 5));
    if (u.type === "usage") u.usage.cache_write_tokens = heldBack ? 20_000 : 10_000;
    return [u];
  });
  for (const [cacheWrite, price] of [["5m", 5], ["1h", 8]] as const) {
    const { verified } = buildReceipt(events, { cacheWrite });
    assert.ok(verified.status === "verified", verified.status);
    assert.equal(verified.unit, "usd");
    assert.ok(Math.abs(verified.perMoment.mean - (10_000 * price) / 1_000_000) < 0.0005, `${cacheWrite}: ${verified.perMoment.mean}`);
  }
});

test("handing work to a subagent is not a saving", () => {
  const events = experiment((heldBack, minute, i) => [request(`m${i}`, minute, "claude-opus-5-6", 5_000 + (i % 3), !heldBack)]);
  assert.equal(buildReceipt(events).verified.status, "no_clear_effect");
});

test("our own cost is taken off the verified figure, and can turn it into a loss", () => {
  // Nothing else differs, and every check costs a cent: one check per shown moment and one per held-back one.
  const events = experiment((_, minute, i) => [request(`m${i}`, minute, "claude-opus-5-6", 1_000)], 0.01);
  const { verified } = buildReceipt(events);
  assert.ok(verified.status === "costs_more", verified.status);
  assert.ok(Math.abs(verified.ownCostUsd - 0.02) < 1e-9);
  assert.ok(Math.abs(verified.perMoment.mean + 0.02) < 1e-9);
});

test("a clear cost increase is reported as one", () => {
  const events = experiment((heldBack, minute, i) => [request(`m${i}`, minute, "claude-opus-5-6", heldBack ? 1_000 + i : 11_000 + i)]);
  const receipt = buildReceipt(events);
  assert.equal(receipt.verified.status, "costs_more");
  assert.match(formatReceipt(receipt, 30), /Verified saving: +none\. Each suggestion chosen to show cost \$0\.20 more \(saving, 95% interval -\$0\.\d\d to -\$0\.\d\d; at API prices, after our own cost\)/);
});

test("a request with no known price puts the figure in tokens and names the model", () => {
  const events = experiment((heldBack, minute, i) => [request(`m${i}`, minute, i === 7 ? "gpt-x" : "claude-opus-5-6", heldBack ? 9_000 + i : 1_000 + i)], 0.01);
  const receipt = buildReceipt(events);
  assert.ok(receipt.verified.status === "verified", receipt.verified.status);
  assert.equal(receipt.verified.unit, "tokens");
  assert.deepEqual(receipt.verified.unpriced, ["gpt-x"]);
  assert.match(formatReceipt(receipt, undefined), /tokens per suggestion chosen to show \(95% interval [\d,]+ tokens to [\d,]+ tokens; in tokens: no price known for gpt-x\)/);
});

test("amounts of money keep their sign in front", () => {
  assert.deepEqual([0, 0.00002, 0.5, -0.5, -0.00002, -0.000000001].map(money), ["$0.00000", "$0.00002", "$0.50", "-$0.50", "-$0.00002", "$0.00000"]);
});

test("a clear followed by a new session is still estimated", () => {
  const d = decision("old", 10, false);
  const events: TwoSystemsEvent[] = [
    usage("old", 9, 160_000),
    d,
    { v: 1, id: id(), ts: at(11), type: "user_action", agent: "claude-code", session: "old", user_action: { decision_id: d.id, action: "clear" } },
    usage("new", 12, 15_000),
    usage("new", 13, 18_000),
  ];
  assert.equal(buildReceipt(events).estimatedTokensSaved, (160_000 - 15_000) * 2);
});

test("each suggestion counts once, and a clear is followed only into sessions it opened", () => {
  const d = decision("old", 10, false);
  const events: TwoSystemsEvent[] = [
    usage("old", 9, 160_000),
    usage("parallel", 5, 90_000),
    d,
    { v: 1, id: id(), ts: at(11), type: "user_action", agent: "claude-code", session: "old", user_action: { decision_id: d.id, action: "compact" } },
    { v: 1, id: id(), ts: at(12), type: "user_action", agent: "claude-code", session: "old", user_action: { decision_id: d.id, action: "clear" } },
    usage("parallel", 12, 90_000),
    usage("new", 13, 15_000),
    usage("new", 14, 18_000),
  ];
  const r = buildReceipt(events);
  assert.deepEqual(r.actions, { accepted: 1, declined: 0 });
  // Compact was the first answer: the old session's size before, then the first
  // request after it in the sessions that count (the new one), times two requests.
  assert.equal(r.estimatedTokensSaved, (160_000 - 15_000) * 2);
});

test("a suggestion whose moment passed is not counted as seen, but stays in the comparison as assigned", () => {
  const passed = decision("p", 0, false);
  passed.decision.reason = "not_shown";
  const held = decision("q", 0, true);
  const shown = decision("r", 0, false);
  for (const d of [passed, held, shown]) assert.deepEqual(validateEvent(d), { ok: true, errors: [] });
  const r = buildReceipt([passed, held, shown, usage("p", -1, 10_000), usage("q", -1, 10_000), usage("r", -1, 10_000)]);
  assert.equal(r.decisions.total, 3);
  assert.equal(r.decisions.byBand.act, 3);
  assert.equal(r.decisions.shown, 1);
  assert.equal(r.decisions.notShown, 1);
  assert.equal(r.decisions.heldOut, 1);
  // Both moments chosen to be shown are in the comparison, so missing one cannot bias it.
  assert.deepEqual(r.verified, { status: "not_enough_data", shown: 2, heldOut: 1, needed: RECEIPT_RULES.minPerGroup });
});
