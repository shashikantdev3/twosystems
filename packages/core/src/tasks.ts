// The task meter: groups usage records into tasks (decision 0008) and adds up,
// per task, wall time, the four token counts and the cost at Anthropic's
// published API prices. Portable: no Node modules, so the Claude Code plugin
// can run it too. Part of twosystems, created by Shashikant.
import type { TaskReason, TwoSystemsEvent, Usage } from "./model.js";
import { money } from "./receipttext.js";

/** Prices in USD per million tokens. */
export interface ModelPrice {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
}

/** When the price table was last checked against Anthropic's pricing page. */
export const PRICES_CHECKED = "2026-12-25";

const p = (input: number, cacheWrite5m: number, cacheWrite1h: number, cacheRead: number, output: number): ModelPrice => ({
  input,
  cacheWrite5m,
  cacheWrite1h,
  cacheRead,
  output,
});

/**
 * Anthropic's first-party API prices (https://platform.claude.com/docs/en/about-claude/pricing),
 * global routing, standard speed, no batch discount. Claude Haiku 5.5 has a
 * second tier for prompts over 100,000 tokens, handled in `priceFor`.
 */
export const PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-fable-5-2": p(8, 10, 16, 0.2, 40),
  "claude-mythos-5-2": p(8, 10, 16, 0.2, 40),
  "claude-fable-5-1": p(10, 12.5, 20, 0.25, 50),
  "claude-mythos-5-1": p(10, 12.5, 20, 0.25, 50),
  "claude-fable-5": p(10, 12.5, 20, 1, 50),
  "claude-mythos-5": p(10, 12.5, 20, 1, 50),
  "claude-opus-5-6": p(4, 5, 8, 0.2, 20),
  "claude-opus-5-5": p(4, 5, 8, 0.2, 20),
  "claude-opus-5": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-8": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-7": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-6": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-5": p(5, 6.25, 10, 0.5, 25),
  "claude-opus-4-1": p(15, 18.75, 30, 1.5, 75),
  "claude-opus-4": p(15, 18.75, 30, 1.5, 75),
  "claude-sonnet-5-6": p(2, 2.5, 4, 0.1, 10),
  "claude-sonnet-5-5": p(2, 2.5, 4, 0.1, 10),
  "claude-sonnet-5": p(2, 2.5, 4, 0.2, 10),
  "claude-sonnet-4-6": p(3, 3.75, 6, 0.3, 15),
  "claude-sonnet-4-5": p(3, 3.75, 6, 0.3, 15),
  "claude-sonnet-4": p(3, 3.75, 6, 0.3, 15),
  "claude-haiku-5-5": p(0.1, 0.125, 0.2, 0.01, 0.5),
  "claude-haiku-4-5": p(1, 1.25, 2, 0.1, 5),
};

const HAIKU_5_5_LONG = p(0.5, 0.625, 1, 0.05, 2.5);
const HAIKU_5_5_LIMIT = 100_000;

/**
 * The price for a model id as Claude Code logs it, or undefined when it is not
 * in the table. A `[1m]` context marker, an `anthropic.` or region prefix
 * (`us.anthropic.`, `global.anthropic.`), a Bedrock version (`-v1:0`) and a
 * date (`-20250929`, `@20250929`) are ignored. These are first-party prices;
 * Bedrock and Vertex set their own.
 */
export function priceFor(model: string | undefined, promptTokens = 0): ModelPrice | undefined {
  if (model === undefined) return undefined;
  const id = model
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/, "")
    .replace(/^(?:[a-z]{2,6}\.)?anthropic\./, "")
    .replace(/-v\d+(?::\d+)?$/, "")
    .replace(/[-@]\d{8}$/, "");
  const price = PRICES[id];
  if (id === "claude-haiku-5-5" && promptTokens > HAIKU_5_5_LIMIT) return HAIKU_5_5_LONG;
  return price;
}

/** Which cache lifetime the main conversation's cache writes were made with. */
export type CacheWrite = "5m" | "1h";

/** The four token counts of one request, missing counts as 0. */
export interface TokenCounts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

function counts(usage: Usage): TokenCounts {
  return {
    input: usage.input_tokens ?? 0,
    output: usage.output_tokens ?? 0,
    cacheRead: usage.cache_read_tokens ?? 0,
    cacheWrite: usage.cache_write_tokens ?? 0,
  };
}

/**
 * What one request cost at API prices, or undefined when its model is not in
 * the price table. A cost the agent reported itself (`cost_usd`) is used as is.
 * `cacheWrite` is for the main conversation: Claude Code writes the cache of a
 * subagent or a compaction for five minutes by default, on every plan. A
 * compaction is the one exact record without a context size.
 */
export function requestCost(usage: Usage, cacheWrite: CacheWrite = "5m"): number | undefined {
  if (usage.cost_usd !== undefined) return usage.cost_usd;
  const c = counts(usage);
  const price = priceFor(usage.model, c.input + c.cacheRead + c.cacheWrite);
  if (price === undefined) return undefined;
  const mainConversation = usage.subagent !== true && usage.context_tokens !== undefined;
  const write = cacheWrite === "1h" && mainConversation ? price.cacheWrite1h : price.cacheWrite5m;
  return (c.input * price.input + c.cacheRead * price.cacheRead + c.cacheWrite * write + c.output * price.output) / 1_000_000;
}

type UsageEvent = TwoSystemsEvent & { type: "usage" };
type TaskEvent = TwoSystemsEvent & { type: "task" };

/**
 * Fills in the model of requests recorded without one, for pricing. Claude Code
 * reports a compaction's tokens but not its model, so the request is taken to
 * have run on the model of its session's latest main-conversation request
 * before it, or of the first one after it. Expects records in time order.
 */
export function withModels(usage: readonly UsageEvent[]): UsageEvent[] {
  const latest = new Map<string, string>();
  for (const u of usage) {
    if (u.usage.model !== undefined && u.usage.subagent !== true && !latest.has(u.session)) latest.set(u.session, u.usage.model);
  }
  return usage.map((u) => {
    if (u.usage.model !== undefined) {
      if (u.usage.subagent !== true) latest.set(u.session, u.usage.model);
      return u;
    }
    const model = latest.get(u.session);
    return model === undefined ? u : { ...u, usage: { ...u.usage, model } };
  });
}

/** One task's totals. */
export interface TaskSummary {
  session: string;
  /** The task record's id, or null for the requests before the session's first task record. */
  taskId: string | null;
  /** Why the task started; `before_first_task` for requests the adapter saw before any task record. */
  reason: TaskReason | "before_first_task";
  /** The task record's time, or the first request's for `before_first_task`. */
  start: string;
  /** The last request's time, or `start` when there was none. */
  end: string;
  wallMs: number;
  requests: number;
  tokens: TokenCounts;
  /** Cost at API prices of the requests that could be priced. */
  costUsd: number;
  /** Requests whose model is not in the price table, left out of `costUsd`. */
  unpriced: number;
  /** Requests subagents made; they are included in the totals above. */
  subagentRequests: number;
  /** The same totals per model (`unknown` when its session never named one), main conversation and subagents together. */
  byModel: Record<string, ModelShare>;
}

/** One model's part of a task. */
export interface ModelShare {
  requests: number;
  subagentRequests: number;
  tokens: TokenCounts;
  costUsd: number;
  unpriced: number;
}

export interface TaskOptions {
  /** The cache lifetime of the main conversation's writes: 1h on a Claude plan in Claude Code, 5m with an API key. */
  cacheWrite?: CacheWrite;
}

/**
 * Groups exact usage records into tasks, per session, by the rule in
 * schemas/README.md: a record goes to the task its `task_id` names; without
 * one (or naming a task not in the log), to the latest task record of its
 * session at or before its time; before any task record, to a
 * `before_first_task` part. Estimated usage (snapshots) is not counted.
 * Returns tasks in session order (first seen), then by start time.
 */
export function summarizeTasks(events: readonly TwoSystemsEvent[], options: TaskOptions = {}): TaskSummary[] {
  const cacheWrite = options.cacheWrite ?? "5m";
  const sessions = new Map<string, { tasks: TaskEvent[]; usage: UsageEvent[] }>();
  const seen = new Set<string>();
  for (const event of events) {
    if (event.type !== "task" && event.type !== "usage") continue;
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    let s = sessions.get(event.session);
    if (s === undefined) sessions.set(event.session, (s = { tasks: [], usage: [] }));
    if (event.type === "task") s.tasks.push(event);
    else if (event.usage.source === "exact") s.usage.push(event);
  }

  const out: TaskSummary[] = [];
  for (const [session, s] of sessions) {
    const tasks = [...s.tasks].sort((a, b) => time(a.ts) - time(b.ts));
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const groups = new Map<string | null, UsageEvent[]>(tasks.map((t) => [t.id, []]));
    for (const u of withModels([...s.usage].sort((a, b) => time(a.ts) - time(b.ts)))) {
      let owner: string | null = u.task_id !== undefined && byId.has(u.task_id) ? u.task_id : null;
      if (owner === null) {
        for (const t of tasks) if (time(t.ts) <= time(u.ts)) owner = t.id;
      }
      const group = groups.get(owner) ?? [];
      group.push(u);
      groups.set(owner, group);
    }
    const before = groups.get(null);
    if (before !== undefined && before.length > 0) {
      const first = before.reduce((a, b) => (time(b.ts) < time(a.ts) ? b : a));
      out.push(summarize(session, null, "before_first_task", first.ts, before, cacheWrite));
    }
    for (const t of tasks) out.push(summarize(session, t.id, t.task.reason, t.ts, groups.get(t.id) ?? [], cacheWrite));
  }
  return out;
}

function summarize(
  session: string,
  taskId: string | null,
  reason: TaskSummary["reason"],
  start: string,
  usage: readonly UsageEvent[],
  cacheWrite: CacheWrite,
): TaskSummary {
  const all = emptyShare();
  const byModel: Record<string, ModelShare> = {};
  let end = start;
  for (const u of usage) {
    const c = counts(u.usage);
    const cost = requestCost(u.usage, cacheWrite);
    const model = u.usage.model ?? "unknown";
    for (const share of [all, (byModel[model] ??= emptyShare())]) {
      share.requests += 1;
      if (u.usage.subagent === true) share.subagentRequests += 1;
      share.tokens.input += c.input;
      share.tokens.output += c.output;
      share.tokens.cacheRead += c.cacheRead;
      share.tokens.cacheWrite += c.cacheWrite;
      if (cost === undefined) share.unpriced += 1;
      else share.costUsd += cost;
    }
    if (time(u.ts) > time(end)) end = u.ts;
  }
  return {
    session,
    taskId,
    reason,
    start,
    end,
    wallMs: Math.max(0, time(end) - time(start)),
    requests: all.requests,
    tokens: all.tokens,
    costUsd: all.costUsd,
    unpriced: all.unpriced,
    subagentRequests: all.subagentRequests,
    byModel,
  };
}

function emptyShare(): ModelShare {
  return { requests: 0, subagentRequests: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, unpriced: 0 };
}

function time(ts: string): number {
  const t = Date.parse(ts);
  return Number.isFinite(t) ? t : 0;
}

/** A duration as people read it: 45s, 3m 12s, 1h 05m. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** A token count, short: 950, 12.3k, 1.62M. */
export function formatTokens(n: number): string {
  if (n < 1_000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1_000).toFixed(n < 10_000 ? 2 : 1)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 2 : 1)}M`;
}

/** All tokens a task sent and received. */
export function totalTokens(t: TokenCounts): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite;
}

const REASON_TEXT: Record<TaskSummary["reason"], string> = {
  first_prompt: "first prompt",
  clear: "after /clear",
  new_task: "new topic",
  before_first_task: "before tracking",
};

/** One task in a few words: "3m 12s, 7 requests, 1.65M tokens (98% cache reads), $0.60". */
export function taskLine(t: TaskSummary): string {
  const total = totalTokens(t.tokens);
  const share = total > 0 ? ` (${Math.round((t.tokens.cacheRead / total) * 100)}% cache reads)` : "";
  const cost = t.requests > t.unpriced ? `, ${money(t.costUsd)}` : "";
  const names = Object.keys(t.byModel).filter((model) => (t.byModel[model]?.unpriced ?? 0) > 0);
  const unpriced = t.unpriced > 0 ? `, ${t.unpriced} not priced (${names.join(", ")})` : "";
  const sub = t.subagentRequests > 0 ? `; ${t.subagentRequests} by subagents` : "";
  return `${formatDuration(t.wallMs)}, ${t.requests} ${t.requests === 1 ? "request" : "requests"}, ${formatTokens(total)} tokens${share}${cost}${unpriced}${sub}`;
}

/** What the costs mean, said once wherever they are shown. */
export function costNote(cacheWrite: CacheWrite): string {
  return `Costs are at Anthropic API prices (checked ${PRICES_CHECKED}) with ${cacheWrite === "1h" ? "1-hour cache writes (5-minute for subagents and compactions)" : "5-minute cache writes"}. On a Claude plan you pay the plan, not these.`;
}

/** The task meter as text, oldest first, at most `limit` tasks (the newest). Times are UTC. */
export function formatTasks(tasks: readonly TaskSummary[], cacheWrite: CacheWrite, limit = 20): string {
  if (tasks.length === 0) return "No tasks recorded yet.";
  const shown = [...tasks].sort((a, b) => time(a.start) - time(b.start)).slice(-limit);
  const lines = shown.map((t) => `  ${t.start.slice(0, 16).replace("T", " ")}  ${REASON_TEXT[t.reason].padEnd(15)} ${taskLine(t)}`);
  const head = shown.length < tasks.length ? `Last ${shown.length} of ${tasks.length} tasks (UTC):` : `${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} (UTC):`;
  return [head, ...lines, costNote(cacheWrite)].join("\n");
}
