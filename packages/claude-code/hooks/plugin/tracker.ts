// What the plugin remembers about the running session: recent observations
// per loop (the main conversation and each subagent), when the last stuck
// check ran, questions waiting for an answer, and this session's totals.
// It lives in the module, so a reload of the plugin starts it afresh.
// Part of twosystems, created by Shashikant.
import {
  type Observation,
  type StuckLoop,
  type TaskReason,
  type TwoSystemsEvent,
  type UserActionKind,
  normalizeCommand,
  rememberIn,
  stuckLoop,
} from "../core/portable.js";

/** Tool calls between two model checks for stuck in one loop, as in the hook command. */
export const STUCK_CHECK_EVERY = 5;
/** How long a shown fresh-start suggestion waits for a typed /clear or /compact. */
export const FOLLOW_UP_MS = 15 * 60_000;
/** Subagent loops remembered at most; the oldest is forgotten first. */
const MAX_LOOPS = 32;

export interface Loop {
  observations: Observation[];
  toolCalls: number;
  lastStuckCheck?: number;
  lastStuckCheckAt?: number;
  /** A stuck check is running for this loop, so a parallel call does not start another. */
  checking: boolean;
  /** Keys of the loops a notice was already due for (`stuckLoop`), until a file changes or a new prompt comes. */
  noticed: string[];
}

/** A loop of failures a notice is about, while it is judged or shown, until the agent gets past it. */
export interface Watch extends StuckLoop {
  /** The agent loop it happens in: the main conversation or a subagent. */
  agent: string;
  over: boolean;
}

/**
 * A stuck question handed to Claude Code, waiting for the tool call's outcome.
 * Its decision is already in the log as not shown, so a reload or a crash
 * before the answer cannot drop it from the comparison with the held-back
 * moments. The record is corrected once Claude Code says its dialog appeared.
 */
export interface PendingAsk {
  decisionId: string;
  session: string;
  loop: string;
  tool: string;
  /** The call's input as `stableJson` writes it, to tell parallel calls of one tool apart. */
  input: string;
  event: TwoSystemsEvent & { type: "decision" };
  /** The reason the record carries once the question was shown, if any. */
  reason?: string;
  shown: boolean;
}

/** JSON with object keys sorted, so two equal inputs always compare equal. */
export function stableJson(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) =>
      v !== null && typeof v === "object" && !Array.isArray(v)
        ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : v,
    ) ?? ""
  );
}

/** A fresh-start suggestion the user may still take by typing /clear or /compact. */
export interface FollowUp {
  decisionId: string;
  session: string;
  suggestion: "clear" | "compact";
  at: number;
  tokens: number;
}

/** What twosystems did since the last receipt line. */
export interface Activity {
  checks: number;
  costUsd: number;
  asked: number;
  /** Stuck notices, where there is no dialog to ask in. */
  noticed: number;
  shown: number;
}

/** The task running in the main conversation, for the task meter (decision 0008). */
export interface CurrentTask {
  id: string;
  reason: TaskReason;
  startedAt: number;
  lastAt: number;
  requests: number;
  tokens: number;
  costUsd: number;
  /** Requests whose model has no price, left out of costUsd. */
  unpriced: number;
}

const MAIN = "main";
const none = (): Activity => ({ checks: 0, costUsd: 0, asked: 0, noticed: 0, shown: 0 });

export class Tracker {
  private readonly loops = new Map<string, Loop>();
  private readonly watches = new Set<Watch>();
  /** The stuck notice on the status line. */
  notice: { watch: Watch; text: string } | null = null;
  readonly pendingAsks = new Map<string, PendingAsk>();
  followUp: FollowUp | null = null;
  /** Context size before a fresh start the user took, and after it once known, to report the difference once. */
  beforeFreshStart: { tokens: number; action: "clear" | "compact"; after?: number } | null = null;
  /** Size of the context window, once the session has said. */
  contextWindow: number | undefined;
  /** The model of the main conversation's latest request. */
  model: string | undefined;
  /** Context size when the last fresh-start check ran, so a growing chat is not checked every turn. */
  lastFreshStartTokens = 0;
  /** This session's totals. */
  totals: Activity = none();
  /** What happened since the last receipt line, shown under the next answer. */
  sinceLine: Activity = none();
  /** The task in progress, or null before the first prompt and after /clear. */
  task: CurrentTask | null = null;
  /** Why the next task starts when there is none: the session's first prompt, or the first after /clear. */
  nextTaskReason: "first_prompt" | "clear" = "first_prompt";

  /**
   * Why a main-loop prompt starts a task, or null when it continues the
   * current one. `newTopic` is the rules' verdict on the prompt.
   */
  taskStartFor(newTopic: boolean): TaskReason | null {
    if (this.task === null) return this.nextTaskReason;
    return newTopic ? "new_task" : null;
  }

  startTask(id: string, reason: TaskReason, at: number): void {
    this.task = { id, reason, startedAt: at, lastAt: at, requests: 0, tokens: 0, costUsd: 0, unpriced: 0 };
  }

  /** Count one main-loop request in the current task. */
  countRequest(at: number, tokens: number, costUsd: number | undefined): void {
    const task = this.task;
    if (task === null) return;
    task.requests += 1;
    task.tokens += tokens;
    if (costUsd === undefined) task.unpriced += 1;
    else task.costUsd += costUsd;
    if (at > task.lastAt) task.lastAt = at;
  }

  loop(agentId: string | undefined): Loop {
    const key = agentId ?? MAIN;
    let loop = this.loops.get(key);
    if (loop === undefined) {
      loop = { observations: [], toolCalls: 0, checking: false, noticed: [] };
      this.loops.set(key, loop);
      if (this.loops.size > MAX_LOOPS) {
        for (const old of this.loops.keys()) {
          if (old === MAIN || old === key) continue;
          this.loops.delete(old);
          break;
        }
      }
    }
    return loop;
  }

  key(agentId: string | undefined): string {
    return agentId ?? MAIN;
  }

  get main(): Loop {
    return this.loop(undefined);
  }

  remember(agentId: string | undefined, observation: Observation): void {
    const loop = this.loop(agentId);
    rememberIn(loop.observations, observation);
    const key = this.key(agentId);
    if (observation.kind === "prompt" || (observation.kind === "tool" && (observation.files ?? []).length > 0)) {
      // A new prompt or a changed file is a new attempt: the same error after it is worth a new notice.
      loop.noticed = [];
      this.endWatches(key);
    } else if (observation.kind === "tool" && observation.ok) {
      const command = normalizeCommand(observation.command ?? "");
      this.endWatches(key, (w) => w.calls.some((c) => c.tool === observation.tool && (c.command ?? "") === command));
    }
  }

  /** Watch the loop in the evidence, so a notice about it comes down (or never goes up) once the agent is past it. */
  watch(agentId: string | undefined, evidence: readonly Observation[]): Watch {
    const watch: Watch = { ...stuckLoop(evidence), agent: this.key(agentId), over: false };
    this.watches.add(watch);
    return watch;
  }

  /** Stop watching: every watch of an agent loop, or those `which` picks. */
  endWatches(agent: string, which: (watch: Watch) => boolean = () => true): void {
    for (const watch of this.watches) {
      if (watch.agent !== agent || !which(watch)) continue;
      watch.over = true;
      this.watches.delete(watch);
    }
  }

  /** Put a notice up, unless the agent got past its failures while they were judged. */
  showNotice(watch: Watch, text: string): boolean {
    if (watch.over) return false;
    this.notice = { watch, text };
    this.totals.noticed += 1;
    this.sinceLine.noticed += 1;
    return true;
  }

  /** Take the notice down when the agent is past its failures. True when it came down. */
  noticeEnded(): boolean {
    if (this.notice === null || !this.notice.watch.over) return false;
    this.notice = null;
    return true;
  }

  /** The last context size the main conversation reported, or 0. */
  contextTokens(): number {
    const last = this.main.observations.findLast((o) => o.kind === "context");
    return last?.kind === "context" ? last.tokens : 0;
  }

  /**
   * Claim the stuck check for a loop if it is due. Only tool calls after the
   * last check count as evidence, so an allowed step is not asked about again
   * on the same old failures. For a notice, failures it was already due for are
   * not judged again. Returns the evidence, or null when not due.
   */
  claimStuckCheck(agentId: string | undefined, notice = false): Observation[] | null {
    const loop = this.loop(agentId);
    const due = loop.lastStuckCheck === undefined || loop.toolCalls - loop.lastStuckCheck >= STUCK_CHECK_EVERY;
    if (!due || loop.checking || [...this.pendingAsks.values()].some((p) => p.loop === this.key(agentId))) return null;
    const since = loop.lastStuckCheckAt;
    const evidence = loop.observations.filter((o) => o.kind !== "tool" || since === undefined || o.at > since);
    if (notice && loop.noticed.length > 0 && loop.noticed.includes(stuckLoop(evidence).key)) return null;
    loop.checking = true;
    return evidence;
  }

  /** Finish a claimed check; `decided` is false when no signal fired and no record was made. */
  finishStuckCheck(agentId: string | undefined, decided: boolean, at: number): void {
    const loop = this.loop(agentId);
    loop.checking = false;
    if (!decided) return;
    loop.lastStuckCheck = loop.toolCalls;
    loop.lastStuckCheckAt = at;
  }

  /**
   * The stuck question a permission dialog is about to show: the open one in
   * that loop for the same tool and the same input. Claude Code's permission
   * request carries no call id, so the input tells parallel calls apart.
   */
  askFor(agentId: string | undefined, tool: string, input: unknown): PendingAsk | undefined {
    const loop = this.key(agentId);
    const key = stableJson(input);
    for (const pending of this.pendingAsks.values()) {
      if (pending.loop === loop && pending.tool === tool && !pending.shown && pending.input === key) return pending;
    }
    return undefined;
  }

  /** Take the pending asks of a loop (or of every loop), for a turn or session that ended first. */
  takeAsksOf(agentId: string | undefined | "every"): PendingAsk[] {
    const key = agentId === "every" ? null : this.key(agentId);
    const taken: PendingAsk[] = [];
    for (const [id, pending] of this.pendingAsks) {
      if (key !== null && pending.loop !== key) continue;
      taken.push(pending);
      this.pendingAsks.delete(id);
    }
    return taken;
  }

  /**
   * The follow-up for a /clear or /compact the user took, if a suggestion was
   * shown recently; it is used up. Either action counts as acting on it.
   */
  takeFollowUp(now: number): FollowUp | null {
    const follow = this.followUp;
    this.followUp = null;
    if (follow === null || now - follow.at > FOLLOW_UP_MS) return null;
    return follow;
  }

  /** The main conversation was cleared: forget it, keep the session's totals. The next prompt starts a task. */
  cleared(reason: "clear" | "resume" = "clear"): void {
    this.loops.delete(MAIN);
    this.endWatches(MAIN);
    this.lastFreshStartTokens = 0;
    this.task = null;
    this.nextTaskReason = reason === "clear" ? "clear" : "first_prompt";
  }

  /** The main conversation was compacted: its old size no longer applies. */
  compacted(): void {
    this.main.observations = this.main.observations.filter((o) => o.kind !== "context");
    this.lastFreshStartTokens = 0;
  }

  countCheck(costUsd: number | undefined, line = true): void {
    for (const activity of line ? [this.totals, this.sinceLine] : [this.totals]) {
      activity.checks += 1;
      if (costUsd !== undefined) activity.costUsd += costUsd;
    }
  }

  countAsked(): void {
    this.totals.asked += 1;
    this.sinceLine.asked += 1;
  }

  countShown(): void {
    this.totals.shown += 1;
    this.sinceLine.shown += 1;
  }

  /** Start counting again after a receipt line was shown. */
  lineShown(): void {
    this.sinceLine = none();
  }
}

/** Claude Code's own words when the user says No in the permission dialog or interrupts the call. */
const USER_REFUSED = /doesn't want to proceed with this tool use|tool use was rejected|interrupted by user/i;

/**
 * How a stuck question was answered, read from the tool call's outcome. A
 * failing tool is still a step the user let run; only Claude Code's own
 * refusal wording, or a refusal by a hook, counts as stopping.
 */
export function askOutcome(result: { deny?: string; isError?: boolean; text?: string }): UserActionKind {
  if (result.deny !== undefined) return "stop";
  if (result.isError === true && USER_REFUSED.test(result.text ?? "")) return "stop";
  return "keep_going";
}
