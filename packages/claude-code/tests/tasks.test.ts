// The task meter inside Claude Code: task records, the task id on every
// request, the status line and /twosystems. Part of twosystems, created by Shashikant.
import { expect, test } from "claude-code/testing";
import { type World, start, turn, world } from "./world.js";

const OPTIONS = { options: { engine: "rules", holdout: 0 } };
const SESSION = "7f9c2a1e-0d3b-4c55-9a77-1b2c3d4e5f60";
const PRESENTATION = { isFullscreen: false, columns: 100 };

const tasks = (w: World) => w.events().filter((e) => e["type"] === "task");
const usage = (w: World) => w.events().filter((e) => e["type"] === "usage");

test("the first prompt starts a task, and its requests carry the task's id", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  await turn($, w, "add a dark mode toggle to settings");
  await turn($, w, "make the dark mode toggle remember the choice in settings");
  const started = tasks(w);
  expect(started.length).toBe(1);
  expect(started[0]?.["task"]).toEqual({ reason: "first_prompt" });
  const id = started[0]?.["id"];
  expect(usage(w).map((u) => u["task_id"])).toEqual([id, id]);
});

test("a prompt on a new topic starts a new task", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  await turn($, w, "fix the login bug in the auth module");
  await turn($, w, "write marketing copy for the pricing page hero banner");
  const started = tasks(w);
  expect(started.map((t) => (t["task"] as { reason: string }).reason)).toEqual(["first_prompt", "new_task"]);
  expect(usage(w).map((u) => u["task_id"])).toEqual(started.map((t) => t["id"]));
});

test("after /clear the next prompt starts a task marked clear", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  await turn($, w, "fix the login bug in the auth module");
  await $.session.end({ reason: "clear", sessionId: SESSION, resume: { kind: "none" } } as never);
  await turn($, w, "fix the login bug in the auth module again");
  expect(tasks(w).map((t) => (t["task"] as { reason: string }).reason)).toEqual(["first_prompt", "clear"]);
});

test("the status line shows the running task at API prices", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  w.usage = { input: 1_500, cacheRead: 40_000 };
  await turn($, w, "add a dark mode toggle to settings");
  // 1,500 input, 200 output and 40,000 cache reads on Claude Opus 5.5: $0.006 + $0.004 + $0.008.
  expect(w.statuses.at(-1)).toBe("twosystems: task 0s, 41.7k tokens, $0.02 at API prices");
});

test("a subagent's request is recorded in the task, marked, with the model it ran on", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  w.usage = { input: 1_500, cacheRead: 40_000 };
  await turn($, w, "add a dark mode toggle to settings");
  w.usage = { input: 100, cacheRead: 9_000, model: "claude-haiku-5-5" };
  const stream = $.turn.step({ turnId: "sub-1", index: 0, model: "claude-haiku-5-5", messageCount: 2, agentId: "agent-3" } as never);
  for await (const _ of stream) {
    // Drain the stream.
  }
  await stream.result;
  const [main, sub] = usage(w);
  expect(main?.["usage"] !== undefined && (main["usage"] as Record<string, unknown>)["subagent"] === undefined).toBe(true);
  const subUsage = sub?.["usage"] as Record<string, unknown> | undefined;
  expect([subUsage?.["model"], subUsage?.["subagent"]]).toEqual(["claude-haiku-5-5", true]);
  expect(sub?.["task_id"]).toBe(main?.["task_id"]);
  // The task now holds 41,700 + 9,300 tokens; Claude Haiku 5.5 adds $0.0002 to Opus's $0.018.
  expect(w.statuses.at(-1)).toBe("twosystems: task 5s, 51.0k tokens, $0.02 at API prices");
});

test("/twosystems lists this session's tasks and says what the costs mean", OPTIONS, async ($, on) => {
  const w = world(on);
  await start($);
  await turn($, w, "fix the login bug in the auth module");
  await turn($, w, "write marketing copy for the pricing page hero banner");
  const out = await $.command.run({ command: "twosystems", args: "", origin: { kind: "composer" }, presentation: PRESENTATION });
  const text = out.text ?? "";
  expect(text).toContain("Task meter, this session: 2 tasks (UTC):");
  expect(text).toContain("first prompt");
  expect(text).toContain("new topic");
  expect(text).toContain("Costs are at Anthropic API prices");
  expect(text).toContain("1-hour cache writes");
});

test("before any prompt, /twosystems says there are no tasks yet", OPTIONS, async ($, on) => {
  world(on);
  await start($);
  const out = await $.command.run({ command: "twosystems", args: "", origin: { kind: "composer" }, presentation: PRESENTATION });
  expect(out.text ?? "").toContain("Task meter: no tasks in this session yet.");
});
