// Step 2: run the shipped stuck rules over every converted run. Knows nothing about labels.
//   npm run build            (once, from the repository root)
//   node replay.mjs [OUT]    (OUT is the folder convert.py wrote to; "out" beside this file by default)
// Part of twosystems, created by Shashikant.
import { createReadStream, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, "out"));
const core = process.env.TWOSYSTEMS_CORE ?? join(here, "../../packages/core/dist/src");
const load = (file) => import(pathToFileURL(join(resolve(core), file)).href);
const { findMoments, MOMENT_RULES } = await load("moments.js");
const { SIGNAL_RULES, normalizeCommand } = await load("signals.js");
const { stuckProbabilities } = await load("engines/rules.js");
const { applyThresholds, defaultLock } = await load("lock.js");

const FULL_LOGS = new Set(["claude", "deepseek-v3.2", "gpt5", "kimi", "qwen"]);
const limits = defaultLock({ kind: "rules" }).decisions.stuck.thresholds;
console.log("signals", JSON.stringify(SIGNAL_RULES));
console.log("check at most every", MOMENT_RULES.stuckCheckEvery, "calls; thresholds", JSON.stringify(limits));

/** Every moment the rules mark, by the number of calls made before it, with the band the shipped thresholds give it. */
function moments(steps, shellWritesCount) {
  const events = [{ kind: "prompt", at: 0, text: "Solve the task.", images: false }];
  steps.forEach(([, tool, command, file, ok, guess, writes, text], index) => {
    const good = ok ?? guess;
    const at = (index + 1) * 1000;
    const id = `c${index}`;
    const edits = shellWritesCount && writes && tool === "Bash";
    const input = {
      ...(command ? { command } : {}),
      ...(file ? { file_path: file } : {}),
      ...(edits ? { file_path: "(shell)" } : {}),
    };
    events.push({ kind: "tool_use", at, id, tool: edits ? "Write" : tool, input });
    events.push({ kind: "tool_result", at: at + 500, id, ok: good, text: good ? "" : text });
  });
  return findMoments(events, { agent: "claude-code", session: "s", cacheTtlSeconds: 3600 })
    .filter((moment) => moment.decision === "stuck")
    .map((moment) => {
      const p = stuckProbabilities(moment.signals);
      const round = (value) => Math.round(value * 1e4) / 1e4;
      const { band } = applyThresholds({ progressing: round(p.progressing), stuck: round(p.stuck) }, limits);
      return { calls: new Date(moment.at).getTime() / 1000 - 1, band, signals: moment.signals };
    });
}

/** For comparison, a simple guard: the same command three times in the last ten calls, whatever its result. */
function repeatGuard(steps) {
  const found = [];
  for (let made = 3; made < steps.length; made += 1) {
    const counts = new Map();
    for (const [, , command] of steps.slice(Math.max(0, made - 10), made)) {
      if (!command) continue;
      const key = normalizeCommand(command);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if ([...counts.values()].some((count) => count >= 3)) found.push(made);
  }
  return found;
}

const lines = [];
for await (const line of createInterface({ input: createReadStream(join(out, "runs.jsonl"), "utf8") })) {
  const { run, task, scaffold, model, set, steps } = JSON.parse(line);
  const full = FULL_LOGS.has(model);
  lines.push(
    JSON.stringify({
      run,
      task,
      scaffold,
      set,
      calls: steps.length,
      main: scaffold === "openhands" && full,
      // Terminus2 with the other two models did not log its commands.
      logged: scaffold !== "terminus2" || full,
      stepOf: steps.map(([number]) => number),
      guard: repeatGuard(steps),
      moments: moments(steps, scaffold !== "openhands"),
    }),
  );
}
writeFileSync(join(out, "alarms.jsonl"), `${lines.join("\n")}\n`);
console.log(lines.length, "runs replayed");
