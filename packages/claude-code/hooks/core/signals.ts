// Signals: cheap facts computed from what the agent did, with no model involved.
// Most moments stop here. A decision model is asked only when a signal fires.
// Part of twosystems, created by Shashikant.
import { followUpSigns } from "./followup.js";
import { sha256 } from "./hash.js";
import { contentWords } from "./words.js";

export { contentWords };

/** One thing that happened in a session, as reported by an adapter. Times are milliseconds since 1970. */
export type Observation =
  /** `words`: the distinct words of the whole prompt, where memory allows, because `text` is cut short. */
  | { kind: "prompt"; at: number; text: string; words?: string[] }
  /** The agent's final answer of a turn, kept only as its distinct words. */
  | { kind: "answer"; at: number; words: string[] }
  | {
      kind: "tool";
      at: number;
      /** Tool name as the agent reports it, for example "bash" or "edit". */
      tool: string;
      /** The shell command, when the tool ran one. */
      command?: string;
      ok: boolean;
      /** First part of the error output when the call failed. */
      error?: string;
      /** Files the call changed. */
      files?: string[];
    }
  | { kind: "context"; at: number; tokens: number; window?: number };

export type StuckSignal =
  | "repeated_command"
  | "repeated_error"
  | "no_file_change"
  | "many_tool_calls";
export type FreshStartSignal = "large_context" | "cache_expired" | "new_prompt_low_overlap" | "follow_up";
export type SignalName = StuckSignal | FreshStartSignal;

/** Thresholds for the rule signals. Plain numbers so they can be tuned and tested. */
export const SIGNAL_RULES = {
  /** How many recent tool calls the stuck signals look at. */
  window: 10,
  /** Times the same failing command must appear in the window. */
  repeatedCommand: 3,
  /** Times the same error must appear in the window. */
  repeatedError: 3,
  /** Tool calls in a row with no file changed. */
  noFileChange: 10,
  /** Tool calls since the last prompt. */
  manyToolCalls: 40,
  /** Share of the context window that counts as large. */
  largeContextShare: 0.5,
  /** Context size that counts as large when the window is unknown. */
  largeContextTokens: 100_000,
  /** Below this size a fresh start saves too little to be worth a suggestion. */
  minContextForFreshStart: 20_000,
  /** Word overlap between the new prompt and recent prompts that counts as a new topic. */
  lowOverlap: 0.1,
  /** A new prompt needs at least this many distinct words for the overlap test. */
  minPromptWords: 4,
} as const;

/** Collapse whitespace so the same command typed twice compares equal. */
export function normalizeCommand(command: string): string {
  return command.trim().replace(/\s+/g, " ").slice(0, 500);
}

// Lines that say a command failed without saying why. They are skipped when
// picking the line that identifies an error.
const GENERIC_ERROR_LINE = /^(?:exit code:? ?\d+|command (?:failed|exited)\b.*|error:?|failed:?|traceback \(most recent call last\):?)$/i;
const SPECIFIC_ERROR_LINE = /error|exception|fail|cannot|can't|not found|denied|undefined|panic|refused|timed? ?out/i;

/**
 * Reduce an error to a fingerprint that stays the same across runs: the most
 * telling line (one that names an error, else the first line with content),
 * lower case, with numbers, hex, paths and quoted text replaced by placeholders.
 */
export function errorFingerprint(error: string): string {
  const lines = error
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const useful = lines.filter((l) => !GENERIC_ERROR_LINE.test(l));
  const line = useful.find((l) => SPECIFIC_ERROR_LINE.test(l)) ?? useful[0] ?? lines[0] ?? "";
  return line
    .toLowerCase()
    .replace(/(["'`]).*?\1/g, "<s>")
    .replace(/(?:[a-z]:)?[\\/][^\s:]+/g, "<path>")
    .replace(/\b0x[0-9a-f]+\b/g, "<hex>")
    .replace(/\b[0-9a-f]{7,}\b/g, "<hex>")
    .replace(/\d+(?:\.\d+)?/g, "<n>")
    .replace(/\s+/g, " ")
    .slice(0, 200);
}

function toolCalls(observations: readonly Observation[]): Extract<Observation, { kind: "tool" }>[] {
  return observations.filter((o): o is Extract<Observation, { kind: "tool" }> => o.kind === "tool");
}

/** The value that appears most often, when it appears at least `times` times. */
function repeated(values: string[], times: number): string | undefined {
  const counts = new Map<string, number>();
  let best: string | undefined;
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (best === undefined || (counts.get(value) ?? 0) > (counts.get(best) ?? 0)) best = value;
  }
  return best !== undefined && (counts.get(best) ?? 0) >= times ? best : undefined;
}

/** Tool calls since the latest prompt. */
function callsSincePrompt(observations: readonly Observation[]): Extract<Observation, { kind: "tool" }>[] {
  return toolCalls(observations.slice(observations.findLastIndex((o) => o.kind === "prompt") + 1));
}

/** The command that keeps failing and the error that keeps coming back in the recent calls, where there is one. */
function repeats(sincePrompt: Extract<Observation, { kind: "tool" }>[]): { command?: string; error?: string } {
  const failed = sincePrompt.slice(-SIGNAL_RULES.window).filter((c) => !c.ok);
  const command = repeated(failed.filter((c) => c.command).map((c) => normalizeCommand(c.command ?? "")), SIGNAL_RULES.repeatedCommand);
  const error = repeated(
    failed.filter((c) => c.error).map((c) => errorFingerprint(c.error ?? "")).filter((e) => e.length > 0),
    SIGNAL_RULES.repeatedError,
  );
  return { ...(command === undefined ? {} : { command }), ...(error === undefined ? {} : { error }) };
}

export interface StuckLoop {
  /** The same for the same failures. A hash, so it can be kept without keeping the text. */
  key: string;
  /** The calls that keep failing: once one of them works, the agent is past the loop. Empty for many steps without a failure. */
  calls: { tool: string; command?: string }[];
}

/**
 * The loop behind the stuck signals: the error that keeps coming back, else
 * the command that keeps failing, else just many steps. A notice is shown once
 * per loop.
 */
export function stuckLoop(observations: readonly Observation[]): StuckLoop {
  const calls = callsSincePrompt(observations);
  const { command, error } = repeats(calls);
  const name = error !== undefined ? `error\n${error}` : command !== undefined ? `command\n${command}` : "steps";
  const failing = calls.filter(
    (c) =>
      !c.ok &&
      (error !== undefined ? errorFingerprint(c.error ?? "") === error : command !== undefined && normalizeCommand(c.command ?? "") === command),
  );
  return {
    key: sha256(name).slice("sha256:".length, "sha256:".length + 16),
    calls: failing.map((c) => ({ tool: c.tool, ...(c.command === undefined ? {} : { command: normalizeCommand(c.command) }) })),
  };
}

/** Signals that the agent may be stuck. Observations must be in time order. */
export function stuckSignals(observations: readonly Observation[]): StuckSignal[] {
  const signals: StuckSignal[] = [];
  const sincePrompt = callsSincePrompt(observations);
  const { command, error } = repeats(sincePrompt);
  if (command !== undefined) signals.push("repeated_command");
  if (error !== undefined) signals.push("repeated_error");

  const tail = sincePrompt.slice(-SIGNAL_RULES.noFileChange);
  if (tail.length >= SIGNAL_RULES.noFileChange && tail.every((c) => (c.files ?? []).length === 0)) {
    signals.push("no_file_change");
  }

  if (sincePrompt.length >= SIGNAL_RULES.manyToolCalls) signals.push("many_tool_calls");
  return signals;
}

/** Share of the new prompt's words that already appeared in the earlier prompts, from 0 to 1. */
export function promptOverlap(newPrompt: string, earlierPrompts: readonly string[]): number {
  const fresh = contentWords(newPrompt);
  if (fresh.size === 0) return 1;
  const seen = new Set<string>();
  for (const prompt of earlierPrompts) for (const word of contentWords(prompt)) seen.add(word);
  let shared = 0;
  for (const word of fresh) if (seen.has(word)) shared += 1;
  return shared / fresh.size;
}

export interface FreshStartInput {
  /** Everything before the new prompt, in time order. */
  observations: readonly Observation[];
  /** The prompt the user is about to send. */
  prompt: string;
  /** When the prompt was submitted. */
  now: number;
  /** How long the model provider keeps the prompt cache, in seconds. */
  cacheTtlSeconds: number;
}

/** Signals that starting fresh may help before the new prompt is sent. */
export function freshStartSignals(input: FreshStartInput): FreshStartSignal[] {
  const { observations, prompt, now, cacheTtlSeconds } = input;
  const context = observations.findLast((o) => o.kind === "context");
  const tokens = context?.kind === "context" ? context.tokens : 0;
  if (tokens < SIGNAL_RULES.minContextForFreshStart) return [];

  const signals: FreshStartSignal[] = [];
  const window = context?.kind === "context" ? context.window : undefined;
  const large =
    window !== undefined && window > 0
      ? tokens / window >= SIGNAL_RULES.largeContextShare
      : tokens >= SIGNAL_RULES.largeContextTokens;
  if (large) signals.push("large_context");

  const last = observations.at(-1);
  if (last !== undefined && now - last.at >= cacheTtlSeconds * 1000) signals.push("cache_expired");

  if (lowOverlap(observations, prompt)) {
    signals.push("new_prompt_low_overlap");
    if (followUpSigns(prompt, knownWords(observations)).length > 0) signals.push("follow_up");
  }
  return signals;
}

/** Words already used in the conversation: earlier prompts in full, the agent's last answers, recent commands and file names. */
function knownWords(observations: readonly Observation[]): Set<string> {
  const known = new Set<string>();
  const add = (words: Iterable<string>) => {
    for (const word of words) known.add(word);
  };
  for (const o of observations) {
    if (o.kind === "prompt") add(o.words ?? contentWords(o.text));
    else if (o.kind === "tool") {
      if (o.command !== undefined) add(contentWords(o.command));
      for (const file of o.files ?? []) add(contentWords(file.split(/[\\/]/).at(-1) ?? ""));
    }
  }
  for (const o of observations.filter((x) => x.kind === "answer").slice(-2)) if (o.kind === "answer") add(o.words);
  return known;
}

/**
 * True when a prompt looks like a new task: it shares almost no words with the
 * last five prompts and shows no sign of following up on the conversation. It
 * has no size limit, unlike the fresh-start check. The task meter uses it to
 * start a new task.
 */
export function isNewTopic(observations: readonly Observation[], prompt: string): boolean {
  return lowOverlap(observations, prompt) && followUpSigns(prompt, knownWords(observations)).length === 0;
}

/** True when a prompt shares almost no words with the last five prompts: the rule behind `new_prompt_low_overlap`. */
function lowOverlap(observations: readonly Observation[], prompt: string): boolean {
  const earlier = observations.filter((o) => o.kind === "prompt").map((o) => (o.kind === "prompt" ? o.text : ""));
  if (earlier.length === 0 || contentWords(prompt).size < SIGNAL_RULES.minPromptWords) return false;
  return promptOverlap(prompt, earlier.slice(-5)) < SIGNAL_RULES.lowOverlap;
}
