// Session notes: what a hook command remembers between calls. Every hook call is
// a new process, so recent observations are kept in a small file per session
// under ~/.twosystems/sessions. Text is redacted and shortened before it is
// stored, and notes not used for a week are removed (checked once a day).
// Agents may run several hooks at once, so every change to a notes file
// happens under a short lock.
// Part of twosystems, created by Shashikant.
import { mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sha256 } from "./questions.js";
import { shorten, storable } from "./observations.js";
import type { Observation } from "./signals.js";

export { shorten, storable };

export const SESSION_LIMITS = {
  observations: 80,
  textChars: 400,
  keepDays: 7,
  /**
   * Longest wait for another hook to finish with the same notes. Holding the lock
   * takes milliseconds, but Windows file systems and virus scanners can slow it down.
   */
  lockWaitMs: 3000,
  /** A lock older than this was left by a hook that died, and is taken over. */
  staleLockMs: 3000,
} as const;

export interface PendingAsk {
  decisionId: string;
  toolUseId?: string;
  at: number;
}

export interface PendingFreshStart {
  decisionId: string;
  agent: string;
  session: string;
  suggestion: "clear" | "compact";
  at: number;
}

export interface SessionNotes {
  v: 1;
  agent: string;
  session: string;
  observations: Observation[];
  /** Tool calls seen since the notes began. */
  toolCalls: number;
  /** Tool call count at the last stuck check, so the check is not repeated on every call. */
  lastStuckCheck?: number;
  /** Time of the last stuck check: only tool calls after it count as new evidence. */
  lastStuckCheckAt?: number;
  /** Set while one hook runs the stuck check, so a parallel hook does not run it too. */
  stuckCheckClaimedAt?: number;
  /** A stuck question the user has been asked and not yet answered. */
  pendingAsk?: PendingAsk;
  /** Keys of the loops a stuck notice was already due for (`stuckLoop`), until a file changes or a new prompt comes. */
  noticed?: string[];
  /** A fresh-start suggestion shown in this session, waiting for the user to compact. */
  pendingFreshStart?: PendingFreshStart;
  /** What the agent said about the prompt cache when the session resumed. */
  cacheHint?: { expired: boolean; at: number };
  /**
   * Rough size of the conversation: the last size the agent reported, plus about
   * a quarter of a token per character seen since.
   */
  estimatedTokens: number;
  /** True once the agent has reported a real size, so estimates are not logged as usage. */
  sizeReported?: boolean;
  /** The last usage record written, so the same request is not logged twice. */
  lastUsageKey?: string;
}

function key(...parts: string[]): string {
  return sha256(parts.join("\n")).slice(7, 31);
}

function notesFile(dir: string, agent: string, session: string): string {
  return join(dir, `${key(agent, session)}.json`);
}

function freshNotes(agent: string, session: string): SessionNotes {
  return { v: 1, agent, session, observations: [], toolCalls: 0, estimatedTokens: 0 };
}

/** The notes in a file: null when it holds none, because it is damaged or from another version. */
function parseNotes(text: string, agent: string, session: string): SessionNotes | null {
  try {
    const parsed = JSON.parse(text) as Partial<SessionNotes> | null;
    if (parsed?.v !== 1 || parsed.session !== session || !Array.isArray(parsed.observations)) return null;
    return { ...freshNotes(agent, session), ...parsed } as SessionNotes;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// On Windows, a file or folder that another process (often a virus scanner) has
// open can briefly refuse to be renamed, created or removed. These errors pass.
const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);

function isBusy(error: unknown): boolean {
  return BUSY.has((error as NodeJS.ErrnoException).code ?? "");
}

/** Do something with a file, trying again for about a second while another process has it open. */
async function whileBusy<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (!isBusy(error) || attempt >= 20) throw error;
      await sleep(5 + attempt * 5);
    }
  }
}

/**
 * The text of a file, or null when there is no such file. A file that stays
 * unreadable is an error: taking it for "nothing there yet" would save over it.
 */
async function readText(path: string): Promise<string | null> {
  try {
    return await whileBusy(() => readFile(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function writeAtomic(path: string, text: string): Promise<void> {
  const temp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temp, text, { encoding: "utf8", mode: 0o600 });
  try {
    await whileBusy(() => rename(temp, path));
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Hold a lock while fn runs. The lock is a folder, which the file system
 * creates atomically. If another hook holds it for too long, carry on without
 * it: losing one observation is better than stalling the agent.
 */
async function withLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const lock = `${path}.lock`;
  const deadline = Date.now() + SESSION_LIMITS.lockWaitMs;
  let held = false;
  while (!held) {
    try {
      await mkdir(lock);
      held = true;
    } catch (error) {
      // EEXIST: another hook holds the lock. A busy error on Windows usually means the
      // previous lock folder is still being deleted. Both mean: wait and try again.
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && !isBusy(error)) break;
      if (Date.now() > deadline) break;
      if (code !== "EEXIST") {
        await sleep(5 + Math.random() * 10);
        continue;
      }
      const age = await stat(lock).then(
        (s) => Date.now() - s.mtimeMs,
        () => 0,
      );
      if (age > SESSION_LIMITS.staleLockMs) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
      else await sleep(5 + Math.random() * 10);
    }
  }
  try {
    return await fn();
  } finally {
    if (held) await rm(lock, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Read the notes for a session without changing them. Throws when the file is there but cannot be read. */
export async function loadNotes(dir: string, agent: string, session: string): Promise<SessionNotes> {
  const text = await readText(notesFile(dir, agent, session));
  return (text === null ? null : parseNotes(text, agent, session)) ?? freshNotes(agent, session);
}

/**
 * Change the notes for a session under the lock: read the latest version, let
 * change() update it, and save it, keeping only the most recent observations.
 * Throws, and changes nothing, when the file is there but cannot be read: the
 * hook then ends quietly, and one lost change is better than losing them all.
 *
 * Damaged notes cannot be repaired, and keeping them would switch the checks off
 * for the rest of the session. So it starts over, and the damaged file is kept
 * aside for a look: one copy per session, pruned after a week like the notes.
 */
export async function updateNotes<T>(
  dir: string,
  agent: string,
  session: string,
  change: (notes: SessionNotes) => T,
): Promise<{ notes: SessionNotes; result: T }> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = notesFile(dir, agent, session);
  return withLock(path, async () => {
    const text = await readText(path);
    const saved = text === null ? null : parseNotes(text, agent, session);
    if (text !== null && saved === null) await whileBusy(() => rename(path, `${path}.broken`));
    const notes = saved ?? freshNotes(agent, session);
    const result = change(notes);
    notes.observations = notes.observations.slice(-SESSION_LIMITS.observations);
    await writeAtomic(path, JSON.stringify(notes));
    return { notes, result };
  });
}

/** Add an observation to the notes, redacted and in time order. */
export function remember(notes: SessionNotes, observation: Observation): void {
  notes.observations.push(storable(observation));
  notes.observations.sort((a, b) => a.at - b.at);
}

// A /clear starts a new session, so a clear suggestion is linked by agent and
// project folder rather than by session.
function pendingFile(dir: string, agent: string, cwd: string): string {
  return join(dir, `pending-${key(agent, cwd)}.json`);
}

export async function savePendingClear(dir: string, cwd: string, pending: PendingFreshStart): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeAtomic(pendingFile(dir, pending.agent, cwd), JSON.stringify(pending));
}

/**
 * Take the pending clear suggestion for this agent and folder if it is recent
 * enough, and forget it. A file that stays unreadable is left for the next try.
 * One that was read but cannot be removed still counts: the receipt takes only
 * the first answer to a suggestion.
 */
export async function takePendingClear(
  dir: string,
  agent: string,
  cwd: string,
  now: number,
  maxAgeMs: number,
): Promise<PendingFreshStart | null> {
  const path = pendingFile(dir, agent, cwd);
  try {
    const text = await readText(path);
    if (text === null) return null;
    const pending = JSON.parse(text) as PendingFreshStart;
    await whileBusy(() => rm(path, { force: true })).catch(() => undefined);
    return now - pending.at <= maxAgeMs ? pending : null;
  } catch {
    return null;
  }
}

/**
 * Remove notes and leftovers not touched for a week. Runs at most once a day,
 * using a marker file's time. Errors are ignored: this is housekeeping.
 */
export async function pruneNotes(dir: string, now: number): Promise<void> {
  const marker = join(dir, ".last-prune");
  try {
    const last = await stat(marker).then(
      (s) => s.mtimeMs,
      () => 0,
    );
    if (now - last < 86_400_000) return;
    await writeFile(marker, "");
    await utimes(marker, now / 1000, now / 1000);
    for (const name of await readdir(dir)) {
      if (name.startsWith(".")) continue;
      const path = join(dir, name);
      const info = await stat(path);
      if (now - info.mtimeMs > SESSION_LIMITS.keepDays * 86_400_000) await rm(path, { recursive: true, force: true });
    }
  } catch {
    // Nothing to prune.
  }
}
