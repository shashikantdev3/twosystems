// Tests for the task meter. Part of twosystems, created by Shashikant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { TwoSystemsEvent } from "../src/contracts.js";
import { validateEvent, validateEventsJsonl } from "../src/contracts.js";
import { taskRecord } from "../src/records.js";
import { isNewTopic } from "../src/signals.js";
import { PRICES, formatDuration, formatTasks, formatTokens, priceFor, requestCost, summarizeTasks, taskLine } from "../src/tasks.js";

// A real Claude Code session recorded by the plugin on 29 November 2026 (counts
// only; ids and session replaced), with two task records added: the first
// prompt, and a new task at the eighth request. Some usage records name their
// task, the rest are placed by time.
const RECORDED = readFileSync(new URL("../../test/fixtures/tasks/recorded-session.jsonl", import.meta.url), "utf8");
const TASK_1 = "de5a2b1c-2fa3-54c9-b172-bb4ffc3a674a";
const TASK_2 = "f47fbc64-6922-5c5a-88ef-1d979c5307e0";

function parse(text: string): TwoSystemsEvent[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as TwoSystemsEvent);
}

let counter = 0;
const id = () => `00000000-0000-4000-8000-${(counter++).toString(16).padStart(12, "0")}`;
const at = (seconds: number) => new Date(Date.parse("2026-11-29T10:00:00Z") + seconds * 1000).toISOString();

function task(session: string, second: number, reason: "first_prompt" | "clear" | "new_task" = "first_prompt", taskId = id()): TwoSystemsEvent {
  return { v: 1, id: taskId, ts: at(second), type: "task", agent: "claude-code", session, task: { reason } };
}

function usage(session: string, second: number, extra: Partial<{ model: string; taskId: string; input: number; cost: number; estimate: boolean }> = {}): TwoSystemsEvent {
  const event: TwoSystemsEvent = {
    v: 1,
    id: id(),
    ts: at(second),
    type: "usage",
    agent: "claude-code",
    session,
    usage: {
      source: extra.estimate === true ? "estimate" : "exact",
      model: extra.model ?? "claude-opus-5-5",
      input_tokens: extra.input ?? 1_000,
      output_tokens: 100,
      cache_read_tokens: 10_000,
      cache_write_tokens: 500,
    },
  };
  if (extra.taskId !== undefined) event.task_id = extra.taskId;
  if (extra.cost !== undefined && event.type === "usage") event.usage.cost_usd = extra.cost;
  return event;
}

test("the recorded session is a valid event log", () => {
  const result = validateEventsJsonl(RECORDED);
  assert.deepEqual(result.errors, []);
  assert.equal(result.count, 16);
});

test("the recorded session's tasks match a hand count", () => {
  const [first, second, ...rest] = summarizeTasks(parse(RECORDED));
  assert.equal(rest.length, 0);
  assert.ok(first !== undefined && second !== undefined);

  assert.equal(first.taskId, TASK_1);
  assert.equal(first.reason, "first_prompt");
  assert.equal(first.requests, 7);
  assert.deepEqual(first.tokens, { input: 16, output: 9_750, cacheRead: 1_625_100, cacheWrite: 15_623 });
  assert.equal(first.start, "2026-11-29T18:11:55.967Z");
  assert.equal(first.end, "2026-11-29T18:13:35.414Z");
  assert.equal(first.wallMs, 99_447);
  assert.ok(Math.abs(first.costUsd - 0.598199) < 1e-6, `task 1 cost ${first.costUsd}`);
  assert.equal(first.unpriced, 0);

  assert.equal(second.taskId, TASK_2);
  assert.equal(second.reason, "new_task");
  assert.equal(second.requests, 7);
  assert.deepEqual(second.tokens, { input: 14, output: 6_033, cacheRead: 1_745_651, cacheWrite: 11_934 });
  assert.equal(second.wallMs, 124_788);
  assert.ok(Math.abs(second.costUsd - 0.529516) < 1e-6, `task 2 cost ${second.costUsd}`);
});

test("1-hour cache writes are priced at twice the input price", () => {
  const [first, second] = summarizeTasks(parse(RECORDED), { cacheWrite: "1h" });
  assert.ok(Math.abs((first?.costUsd ?? 0) - 0.645068) < 1e-6);
  assert.ok(Math.abs((second?.costUsd ?? 0) - 0.565318) < 1e-6);
});

test("subagents and compactions are priced with 5-minute cache writes, whatever the main conversation uses", () => {
  // 100,000 tokens written on Claude Opus 5.6: $5 per million for five minutes, $8 for an hour.
  const wrote = { source: "exact" as const, model: "claude-opus-5-6", cache_write_tokens: 100_000 };
  const main = { ...wrote, context_tokens: 100_000 };
  const cents = (usage: Parameters<typeof requestCost>[0], cacheWrite: "5m" | "1h") => Math.round((requestCost(usage, cacheWrite) ?? 0) * 100);
  assert.deepEqual([cents(main, "1h"), cents({ ...main, subagent: true }, "1h"), cents(wrote, "1h")], [80, 50, 50]);
  assert.deepEqual([cents(main, "5m"), cents({ ...main, subagent: true }, "5m"), cents(wrote, "5m")], [50, 50, 50]);
});

test("a record's task_id wins over its time", () => {
  const t1 = task("s", 0);
  const t2 = task("s", 100, "new_task");
  const late = usage("s", 150, { taskId: t1.id });
  const [a, b] = summarizeTasks([t1, t2, late, usage("s", 160)]);
  assert.equal(a?.requests, 1);
  assert.equal(a?.end, late.ts);
  assert.equal(b?.requests, 1);
});

test("a task_id the log does not hold falls back to time", () => {
  const t1 = task("s", 0);
  const [a] = summarizeTasks([t1, usage("s", 5, { taskId: "11111111-1111-4111-8111-111111111111" })]);
  assert.equal(a?.taskId, t1.id);
  assert.equal(a?.requests, 1);
});

test("requests before the first task record are reported apart", () => {
  const t1 = task("s", 60, "clear");
  const [before, after] = summarizeTasks([usage("s", 10), usage("s", 20), t1, usage("s", 70)]);
  assert.equal(before?.reason, "before_first_task");
  assert.equal(before?.taskId, null);
  assert.equal(before?.requests, 2);
  assert.equal(before?.wallMs, 10_000);
  assert.equal(after?.reason, "clear");
  assert.equal(after?.requests, 1);
});

test("a task with no requests has no tokens and no wall time", () => {
  const [a] = summarizeTasks([task("s", 0)]);
  assert.equal(a?.requests, 0);
  assert.equal(a?.wallMs, 0);
  assert.equal(a?.costUsd, 0);
});

test("sessions are kept apart, estimates are not counted, and a record read twice counts once", () => {
  const u = usage("a", 5);
  const tasks = summarizeTasks([task("a", 0), task("b", 0), u, u, usage("b", 5, { estimate: true }), usage("b", 6)]);
  assert.deepEqual(
    tasks.map((t) => [t.session, t.requests]),
    [
      ["a", 1],
      ["b", 1],
    ],
  );
});

test("an unknown model is counted as unpriced, and a cost the agent reported is used as is", () => {
  const [a] = summarizeTasks([task("s", 0), usage("s", 1, { model: "gpt-x" }), usage("s", 2, { model: "gpt-x", cost: 0.25 })]);
  assert.equal(a?.unpriced, 1);
  assert.equal(a?.costUsd, 0.25);
});

test("model ids are matched however Claude Code or a cloud spells them", () => {
  assert.equal(priceFor("claude-sonnet-4-5-20250929"), PRICES["claude-sonnet-4-5"]);
  assert.equal(priceFor("us.anthropic.claude-opus-4-7-v1:0"), PRICES["claude-opus-4-7"]);
  assert.equal(priceFor("global.anthropic.claude-sonnet-4-6"), PRICES["claude-sonnet-4-6"]);
  assert.equal(priceFor("claude-opus-4-5@20251101"), PRICES["claude-opus-4-5"]);
  assert.equal(priceFor("claude-opus-5-5[1m]"), PRICES["claude-opus-5-5"]);
  assert.equal(priceFor("Claude-Haiku-5-5"), PRICES["claude-haiku-5-5"]);
  assert.equal(priceFor("claude-unknown-9"), undefined);
  assert.equal(priceFor(undefined), undefined);
});

test("a compaction, recorded without its model, is priced as its session's latest main request", () => {
  const compaction = (session: string, second: number) => {
    const u = usage(session, second);
    if (u.type === "usage") delete u.usage.model;
    return u;
  };
  const sub = usage("s", 2, { model: "claude-haiku-5-5" });
  if (sub.type === "usage") sub.usage.subagent = true;
  const [a] = summarizeTasks([task("s", 0), usage("s", 1, { model: "claude-sonnet-5-6" }), sub, compaction("s", 3), usage("s", 4)]);
  assert.equal(a?.unpriced, 0);
  assert.equal(a?.byModel["claude-sonnet-5-6"]?.requests, 2);
  // Nothing before it: the first request after it says the model.
  const [b] = summarizeTasks([task("t", 0), compaction("t", 1), usage("t", 2)]);
  assert.equal(b?.byModel["claude-opus-5-5"]?.requests, 2);
  // A session that never names one stays unpriced.
  const [c] = summarizeTasks([task("u", 0), compaction("u", 1)]);
  assert.equal(c?.unpriced, 1);
  assert.match(taskLine(c!), /1 not priced \(unknown\)$/);
});

test("Claude Haiku 5.5 prompts over 100,000 tokens use the higher prices", () => {
  assert.equal(priceFor("claude-haiku-5-5", 100_000)?.input, 0.1);
  assert.equal(priceFor("claude-haiku-5-5", 100_001)?.input, 0.5);
  const cost = requestCost({ source: "exact", model: "claude-haiku-5-5", input_tokens: 1, cache_read_tokens: 100_000, output_tokens: 0 });
  assert.ok(Math.abs((cost ?? 0) - (0.5 + 100_000 * 0.05) / 1_000_000) < 1e-12);
});

test("every price follows the published cache multipliers", () => {
  const cheapReads: Record<string, number> = {
    "claude-fable-5-2": 0.025,
    "claude-mythos-5-2": 0.025,
    "claude-fable-5-1": 0.025,
    "claude-mythos-5-1": 0.025,
    "claude-opus-5-6": 0.05,
    "claude-opus-5-5": 0.05,
    "claude-sonnet-5-6": 0.05,
    "claude-sonnet-5-5": 0.05,
  };
  for (const [model, price] of Object.entries(PRICES)) {
    const close = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    assert.ok(close(price.cacheWrite5m, price.input * 1.25), `${model} 5m write`);
    assert.ok(close(price.cacheWrite1h, price.input * 2), `${model} 1h write`);
    // Claude Fable 5 and Mythos 5 list $1 cache reads, 0.1x of their $10 input.
    assert.ok(close(price.cacheRead, price.input * (cheapReads[model] ?? 0.1)), `${model} cache read`);
  }
});

test("a task record from the shared builder fits the event schema", () => {
  for (const reason of ["first_prompt", "clear", "new_task"] as const) {
    const record = taskRecord({ agent: "claude-code", session: "s-1", adapterVersion: "0.1.0" }, Date.parse("2026-11-29T10:00:00Z"), reason);
    assert.deepEqual(validateEvent(record).errors, []);
    assert.deepEqual(record.task, { reason });
  }
});

test("a prompt that shares almost no words with the recent ones is a new topic", () => {
  const prompts = ["fix the login bug in the auth module", "the login form still fails in the auth flow"].map((text, i) => ({ kind: "prompt" as const, at: i, text }));
  assert.equal(isNewTopic(prompts, "write marketing copy for the pricing page hero banner"), true);
  assert.equal(isNewTopic(prompts, "the auth module login bug is back again today"), false);
  assert.equal(isNewTopic([], "write marketing copy for the pricing page hero banner"), false);
  assert.equal(isNewTopic(prompts, "thanks"), false);
});

test("durations and token counts read the way people say them", () => {
  assert.deepEqual([0, 999, 45_000, 99_447, 3_600_000, 3_900_000].map(formatDuration), ["0s", "1s", "45s", "1m 39s", "1h 00m", "1h 05m"]);
  assert.deepEqual([950, 1_234, 41_700, 1_650_489, 12_000_000].map(formatTokens), ["950", "1.23k", "41.7k", "1.65M", "12.0M"]);
});

test("subagent requests count in their task, with a breakdown by model", () => {
  const t1 = task("s", 0);
  const sub = usage("s", 3, { model: "claude-haiku-5-5", input: 50 });
  if (sub.type === "usage") sub.usage.subagent = true;
  const [a] = summarizeTasks([t1, usage("s", 1), sub, usage("s", 5)]);
  assert.equal(a?.requests, 3);
  assert.equal(a?.subagentRequests, 1);
  assert.deepEqual(Object.keys(a?.byModel ?? {}).sort(), ["claude-haiku-5-5", "claude-opus-5-5"]);
  const haiku = a?.byModel["claude-haiku-5-5"];
  assert.equal(haiku?.requests, 1);
  assert.equal(haiku?.subagentRequests, 1);
  assert.deepEqual(haiku?.tokens, { input: 50, output: 100, cacheRead: 10_000, cacheWrite: 500 });
  const opus = a?.byModel["claude-opus-5-5"];
  assert.ok(Math.abs((haiku?.costUsd ?? 0) + (opus?.costUsd ?? 0) - (a?.costUsd ?? 0)) < 1e-12);
  assert.match(taskLine(a!), /; 1 by subagents$/);
});

test("the task list says what each task cost and what the costs mean", () => {
  const all = summarizeTasks(parse(RECORDED));
  const text = formatTasks(all, "5m");
  assert.match(text, /^2 tasks \(UTC\):\n {2}2026-11-29 18:11 {2}first prompt +1m 39s, 7 requests, 1\.65M tokens \(98% cache reads\), \$0\.60\n/);
  assert.match(text, /with 5-minute cache writes\. On a Claude plan you pay the plan, not these\.$/);
  assert.match(formatTasks(all, "1h", 1), /^Last 1 of 2 tasks \(UTC\):\n.*new topic/);
  assert.equal(formatTasks([], "1h"), "No tasks recorded yet.");
  const unpriced = summarizeTasks([...parse(RECORDED).slice(0, 1), { ...usage("s-recorded", 0, { model: "gpt-x" }), ts: "2026-11-29T18:12:00.000Z" }]);
  assert.match(taskLine(unpriced[0]!), /1 request, .* tokens \(\d+% cache reads\), 1 not priced \(gpt-x\)$/);
});
