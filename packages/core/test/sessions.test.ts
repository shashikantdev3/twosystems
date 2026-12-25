// Tests for session notes. Part of twosystems, created by Shashikant.
import { type TestContext, test } from "node:test";
import assert from "node:assert/strict";
import { promises as fsp } from "node:fs";
import { mkdtemp, readFile, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SESSION_LIMITS,
  loadNotes,
  pruneNotes,
  remember,
  savePendingClear,
  shorten,
  storable,
  takePendingClear,
  updateNotes,
} from "../src/sessions.js";

const T0 = Date.parse("2026-10-19T10:00:00Z");
const fakeKey = ["sk-", "or-v1-", "0123456789abcdef".repeat(4)].join("");

test("stored text is redacted and shortened, and keeps its line breaks", () => {
  const long = `line one\nline two ${"x".repeat(1000)}`;
  const short = shorten(long);
  assert.ok(short.length <= SESSION_LIMITS.textChars);
  assert.ok(short.startsWith("line one\nline two"));
  const tool = storable({ kind: "tool", at: T0, tool: "Bash", command: `export KEY=${fakeKey}`, ok: false, error: `bad key ${fakeKey}` });
  assert.ok(!JSON.stringify(tool).includes(fakeKey));
  const prompt = storable({ kind: "prompt", at: T0, text: `use ${fakeKey}` });
  assert.ok(prompt.kind === "prompt" && !prompt.text.includes(fakeKey));
});

test("notes start empty, keep the latest observations in time order, and survive damage", async () => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  const empty = await loadNotes(dir, "claude-code", "s1");
  assert.deepEqual(empty, { v: 1, agent: "claude-code", session: "s1", observations: [], toolCalls: 0, estimatedTokens: 0 });
  await updateNotes(dir, "claude-code", "s1", (notes) => {
    for (let i = 0; i < SESSION_LIMITS.observations + 20; i += 1) remember(notes, { kind: "prompt", at: T0 + (100 - i) * 1000, text: `p${i}` });
  });
  const saved = await loadNotes(dir, "claude-code", "s1");
  assert.equal(saved.observations.length, SESSION_LIMITS.observations);
  const times = saved.observations.map((o) => o.at);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  const [file] = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  assert.ok(file !== undefined);
  if (process.platform !== "win32") assert.equal((await stat(join(dir, file))).mode & 0o777, 0o600);
  await writeFile(join(dir, file), "{ damaged");
  assert.equal((await loadNotes(dir, "claude-code", "s1")).observations.length, 0);
});

test("parallel changes to the same notes are not lost", async () => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      updateNotes(dir, "copilot", "busy", (notes) => {
        notes.toolCalls += 1;
        remember(notes, { kind: "tool", at: T0 + i, tool: "bash", ok: true });
      }),
    ),
  );
  const notes = await loadNotes(dir, "copilot", "busy");
  assert.equal(notes.toolCalls, 25);
  assert.equal(notes.observations.length, 25);
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith(".lock") || f.endsWith(".tmp")), []);
});

/**
 * Make a file operation on some files fail the way Windows does while another
 * program has the file open, so no test needs such a program or its timing.
 * Returns a function that ends it early.
 */
function busy(t: TestContext, name: "readFile" | "rm", files: RegExp, times: number, code = "EBUSY"): () => void {
  const real = fsp[name] as (...args: unknown[]) => Promise<unknown>;
  let left = times;
  const stub = t.mock.method(fsp, name, (...args: unknown[]) => {
    if (left === 0 || !files.test(String(args[0]))) return real.apply(fsp, args);
    left -= 1;
    return Promise.reject(Object.assign(new Error(`${code}: held by another program`), { code }));
  });
  const end = () => {
    stub.mock.restore();
    syncBuiltinESMExports();
  };
  syncBuiltinESMExports();
  t.after(end);
  return end;
}

/** A folder with one session's notes, which hold four tool calls. */
async function fourCalls(): Promise<{ dir: string; name: string; file: string }> {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  await updateNotes(dir, "codex", "s", (notes) => {
    notes.toolCalls = 4;
  });
  const [name] = await readdir(dir);
  assert.ok(name !== undefined);
  return { dir, name, file: join(dir, name) };
}

const oneMore = (dir: string) =>
  updateNotes(dir, "codex", "s", (notes) => {
    notes.toolCalls += 1;
  });

for (const code of ["EBUSY", "EPERM", "EACCES"]) {
  test(`notes another program holds for a moment are read again, not started over (${code})`, async (t) => {
    const { dir } = await fourCalls();
    const end = busy(t, "readFile", /\.json$/, 3, code);
    await oneMore(dir);
    end();
    assert.equal((await loadNotes(dir, "codex", "s")).toolCalls, 5);
  });
}

test("notes that stay unreadable are left as they are, and only this change is skipped", async (t) => {
  const { dir, name, file } = await fourCalls();
  const before = await readFile(file, "utf8");
  const end = busy(t, "readFile", /\.json$/, Number.POSITIVE_INFINITY);
  await assert.rejects(oneMore(dir), { code: "EBUSY" });
  end();
  assert.equal(await readFile(file, "utf8"), before);
  assert.deepEqual(await readdir(dir), [name]);
  await oneMore(dir);
  assert.equal((await loadNotes(dir, "codex", "s")).toolCalls, 5);
});

test("damaged notes are kept aside, one copy for a week, and the session starts over", async () => {
  const { dir, name, file } = await fourCalls();
  for (const damaged of ["{ damaged", "", "null", '{"v":2,"session":"s","observations":[]}']) {
    await writeFile(file, damaged);
    await oneMore(dir);
    assert.equal((await loadNotes(dir, "codex", "s")).toolCalls, 1, damaged);
    assert.equal(await readFile(`${file}.broken`, "utf8"), damaged);
    assert.deepEqual((await readdir(dir)).sort(), [name, `${name}.broken`]);
  }
  const now = Date.now();
  const eightDays = (now - 8 * 86_400_000) / 1000;
  await utimes(`${file}.broken`, eightDays, eightDays);
  await pruneNotes(dir, now);
  assert.deepEqual((await readdir(dir)).sort(), [".last-prune", name]);
});

test("a lock left behind by a dead hook is taken over", async () => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  await updateNotes(dir, "codex", "s", () => undefined);
  const [file] = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  const lock = join(dir, `${file ?? ""}.lock`);
  const { mkdir } = await import("node:fs/promises");
  await mkdir(lock);
  const old = (Date.now() - 60_000) / 1000;
  await utimes(lock, old, old);
  const started = Date.now();
  await updateNotes(dir, "codex", "s", (notes) => {
    notes.toolCalls = 7;
  });
  assert.ok(Date.now() - started < 1000);
  assert.equal((await loadNotes(dir, "codex", "s")).toolCalls, 7);
});

test("a pending clear is found by agent and folder, once, and only while recent", async () => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  const pending = { decisionId: "d1", agent: "claude-code", session: "old", suggestion: "clear" as const, at: T0 };
  await savePendingClear(dir, "/work/a", pending);
  assert.equal(await takePendingClear(dir, "claude-code", "/work/b", T0 + 1000, 60_000), null);
  assert.equal(await takePendingClear(dir, "copilot", "/work/a", T0 + 1000, 60_000), null);
  assert.deepEqual(await takePendingClear(dir, "claude-code", "/work/a", T0 + 1000, 60_000), pending);
  assert.equal(await takePendingClear(dir, "claude-code", "/work/a", T0 + 1000, 60_000), null);
  await savePendingClear(dir, "/work/a", pending);
  assert.equal(await takePendingClear(dir, "claude-code", "/work/a", T0 + 120_000, 60_000), null);
});

test("a pending clear in a busy file is still found, and an answer that was read is not dropped", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  const pending = { decisionId: "d1", agent: "claude-code", session: "old", suggestion: "clear" as const, at: T0 };
  const take = () => takePendingClear(dir, "claude-code", "/work/a", T0 + 1000, 60_000);
  for (const operation of ["readFile", "rm"] as const) {
    await savePendingClear(dir, "/work/a", pending);
    const end = busy(t, operation, /pending-/, 3);
    assert.deepEqual(await take(), pending, operation);
    end();
    assert.deepEqual(await readdir(dir), [], operation);
  }
  // Never readable: no answer now, and the file waits for the next try.
  await savePendingClear(dir, "/work/a", pending);
  const readable = busy(t, "readFile", /pending-/, Number.POSITIVE_INFINITY);
  assert.equal(await take(), null);
  readable();
  // Read but never removable: the answer counts all the same.
  const removable = busy(t, "rm", /pending-/, Number.POSITIVE_INFINITY);
  assert.deepEqual(await take(), pending);
  removable();
  assert.deepEqual(await take(), pending);
  assert.equal(await take(), null);
});

test("old notes are pruned at most once a day", async () => {
  const dir = await mkdtemp(join(tmpdir(), "twosystems-notes-"));
  const now = Date.now();
  const stale = join(dir, "stale.json");
  const fresh = join(dir, "fresh.json");
  await writeFile(stale, "{}");
  await writeFile(fresh, "{}");
  const eightDays = (now - 8 * 86_400_000) / 1000;
  await utimes(stale, eightDays, eightDays);
  await pruneNotes(dir, now);
  assert.deepEqual((await readdir(dir)).sort(), [".last-prune", "fresh.json"]);
  await writeFile(stale, "{}");
  await utimes(stale, eightDays, eightDays);
  await pruneNotes(dir, now + 3_600_000);
  assert.ok((await readdir(dir)).includes("stale.json"), "pruned twice in a day");
});
