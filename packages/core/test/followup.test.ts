// Follow-up signs: prompts in new words that still need the conversation, in
// English and in mixed Hindi and English. Every prompt here is made up.
// Part of twosystems, created by Shashikant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { type FollowUpSign, followUpSigns, ownWords } from "../src/followup.js";
import { RulesEngine, freshStartProbabilities } from "../src/engines/rules.js";
import { applyThresholds, defaultLock } from "../src/lock.js";
import { rememberIn, storable, wordsOf } from "../src/observations.js";
import { type Observation, type SignalName, freshStartSignals, isNewTopic } from "../src/signals.js";

const NOTHING = new Set<string>();

/** A conversation about a login bug, with the size the fresh-start check needs. */
function conversation(answer = "The login bug is fixed and the auth tests pass."): Observation[] {
  const list: Observation[] = [];
  rememberIn(list, { kind: "prompt", at: 1, text: "fix the login bug in the auth module" });
  rememberIn(list, { kind: "tool", at: 2, tool: "Edit", ok: true, files: ["src/session_store.ts"] });
  rememberIn(list, { kind: "tool", at: 3, tool: "Bash", ok: true, command: "docker compose restart gateway" });
  rememberIn(list, { kind: "context", at: 4, tokens: 60_000, window: 200_000 });
  rememberIn(list, { kind: "answer", at: 5, words: wordsOf(answer) });
  return list;
}

const signalsFor = (prompt: string, observations = conversation(), now = 10) =>
  freshStartSignals({ observations, prompt, now, cacheTtlSeconds: 3600 });

/** What the rules engine would suggest for these signals at the default thresholds. */
function rulesSay(signals: readonly SignalName[]): string {
  const thresholds = defaultLock(new RulesEngine().info).decisions.fresh_start?.thresholds ?? {};
  const { band, suggestion } = applyThresholds(freshStartProbabilities(signals), thresholds);
  return band === "act" ? (suggestion ?? "") : "silent";
}

const FOLLOW_UPS: Array<[string, FollowUpSign]> = [
  ["commit everything and push to main", "continues_action"],
  ["is the nightly export loop running properly?", "continues_action"],
  ["pushed, give me release notes for customers", "opens_as_reply"],
  ["Done. What should happen with billing invoices next?", "opens_as_reply"],
  ["okay now write customer emails about pricing", "opens_as_reply"],
  ["can you make this shorter for customers", "points_back"],
  ["haan theek hai, pricing page bhi update karo", "opens_as_reply"],
  ["ab customers ke liye ek email likh do", "opens_as_reply"],
  ["isko thoda simple bana do customers ke liye", "points_back"],
  ["push kar diya, agla kaam kya bacha hai", "continues_action"],
  ['<pasted_content id="1f">\nPS C:\\work> npm start\nCannot find module express\n</pasted_content>', "mostly_pasted"],
  ['<app-view-context tab="2">{"selected":["a1","b2","c3"],"mode":"edit"}</app-view-context> why?', "mostly_pasted"],
];

const NEW_TASKS = [
  "write marketing copy for the pricing page hero banner",
  "Create a Python script that renames photos by the date they were taken",
  "Plan a five day trip to Kerala with a budget of 40,000 rupees for two people",
  "mujhe LinkedIn ke liye Kubernetes par ek naya carousel banana hai, 8 slides",
  "ek naya project banao jisme expense tracker ho, React aur SQLite ke saath",
];

test("follow-ups in new words are recognised, in English and in Hinglish", () => {
  for (const [prompt, sign] of FOLLOW_UPS) {
    assert.ok(followUpSigns(prompt, NOTHING).includes(sign), `${prompt}: ${JSON.stringify(followUpSigns(prompt, NOTHING))}`);
    assert.equal(rulesSay(signalsFor(prompt)), "silent", prompt);
    assert.equal(isNewTopic(conversation(), prompt), false, prompt);
  }
});

test("a prompt on a new topic is still a new task, in English and in Hinglish", () => {
  for (const prompt of NEW_TASKS) {
    assert.deepEqual(followUpSigns(prompt, NOTHING), [], prompt);
    assert.deepEqual(signalsFor(prompt), ["new_prompt_low_overlap"], prompt);
    assert.equal(rulesSay(signalsFor(prompt)), "clear", prompt);
    assert.equal(isNewTopic(conversation(), prompt), true, prompt);
  }
});

test("pointing back or naming a routine step counts only in a short prompt", () => {
  const long = "Create a landing page for a bakery with opening hours, a photo gallery and a contact form, and run it on port 8080 so this can be reviewed";
  assert.deepEqual(followUpSigns(long, NOTHING), []);
});

test("a prompt that answers the agent's last message, or names its files or commands, is a follow-up", () => {
  const asks = conversation("Which colour should the invoices use: teal or orange? The footer logo also needs a size.");
  const reply = "teal invoices, orange footer logo";
  assert.deepEqual(signalsFor(reply, asks), ["new_prompt_low_overlap", "follow_up"]);
  assert.equal(isNewTopic(conversation(), reply), true);
  assert.equal(isNewTopic(conversation(), "why does session_store.ts need the gateway restart twice"), false);
});

test("a follow-up to the end of a long prompt is seen, though its stored text is cut short", () => {
  const list: Observation[] = [];
  rememberIn(list, { kind: "prompt", at: 1, text: `${"background notes about the quarterly report ".repeat(20)} Finally draw the revenue heatmap by region.` });
  rememberIn(list, { kind: "context", at: 2, tokens: 60_000 });
  const prompt = "revenue heatmap region labels overlap badly";
  assert.deepEqual(signalsFor(prompt, list), ["new_prompt_low_overlap", "follow_up"]);
});

test("the words of whole prompts stay in memory and never reach the hook command's notes", () => {
  const kept: Observation[] = [];
  rememberIn(kept, { kind: "prompt", at: 1, text: "rotate the key sk-or-v1-0123456789abcdef0123456789abcdef0123456789abcdef before Friday" });
  const [prompt] = kept;
  assert.ok(prompt?.kind === "prompt" && prompt.words?.includes("rotate") === true);
  assert.equal(JSON.stringify(prompt).includes("0123456789abcdef0123456789abcdef"), false);
  assert.equal("words" in storable(prompt), false);
});

test("size alone and a break alone never make the rules speak; a new task after a break does", () => {
  assert.equal(rulesSay(["large_context"]), "silent");
  assert.equal(rulesSay(["cache_expired"]), "silent");
  assert.equal(rulesSay(["large_context", "cache_expired"]), "silent");
  const later = 2 * 3600_000;
  assert.equal(rulesSay(signalsFor("pushed, what about the password reset?", conversation(), later)), "silent");
  const back = signalsFor("write marketing copy for the pricing page hero banner", conversation(), later);
  assert.deepEqual(back, ["cache_expired", "new_prompt_low_overlap"]);
  assert.equal(rulesSay(back), "clear");
});

test("only wrapped blocks, code and terminal lines are taken out of a prompt; HTML the person writes about stays", () => {
  assert.equal(ownWords('look at <pasted_content id="1">a b c</pasted_content> please'), "look at   please");
  assert.equal(ownWords("make the <button> and <footer> tags bigger"), "make the <button> and <footer> tags bigger");
  assert.equal(ownWords("why?\nPS C:\\work> git push\nfatal: no upstream branch"), "why?");
  // A long unclosed tag must not take long to read.
  const started = performance.now();
  ownWords(`${"<a_b ".repeat(20_000)}`);
  assert.ok(performance.now() - started < 2_000);
});
