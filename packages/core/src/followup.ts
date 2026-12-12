// Is a prompt in new words really a new task, or a follow-up? "Commit and push",
// "done, what next?" or a pasted log share few words with the earlier prompts
// and still need the conversation. Plain rules, no model, so they run anywhere.
// Part of twosystems, created by Shashikant.
import { contentWords } from "./words.js";

/** Numbers behind the follow-up signs. Hand-set, not fitted on data. */
export const FOLLOW_UP_RULES = {
  /** A prompt of at most this many words counts as short. */
  shortWords: 12,
  /** The person's own words (without pasted text) must hold at least this many distinct content words to start a task. */
  minOwnWords: 4,
  /** Share of the prompt's words already used in the conversation that makes it a follow-up... */
  sharedShare: 0.3,
  /** ...when at least this many words are shared. */
  sharedWords: 2,
} as const;

/** Why a prompt reads as a follow-up. */
export type FollowUpSign = "opens_as_reply" | "points_back" | "continues_action" | "mostly_pasted" | "shares_words";

// Blocks an app or a paste puts around text: <pasted_content id="1">...</pasted_content>,
// <artifact-view-context ...>...</...>, <system-reminder>. Their names hold a "-" or "_",
// which ordinary HTML in a prompt does not. A block cut off before its end runs to the end.
const WRAPPED = /<([a-z]+(?:[-_][a-z]+)+)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\1>|$)/gi;
const FENCED = /```[\s\S]*?(?:```|$)/g;
/** A line of terminal output or a stack trace, pasted without a wrapper. */
const PASTED_LINE = /^\s*(?:PS [A-Z]:\\|[A-Z]:\\[^ ]*>|\$ |\+ |at \S+ ?\(|at line:\d|Traceback |\S+Error: |error(?:\[|:)|fatal: |warning: )/i;

/** The person's own words in a prompt: pasted and app-added blocks, code and terminal output left out. */
export function ownWords(prompt: string): string {
  return prompt
    .replace(WRAPPED, " ")
    .replace(FENCED, " ")
    .split("\n")
    .filter((line) => !PASTED_LINE.test(line))
    .join("\n")
    .trim();
}

// English, then Hindi in Latin script, with the spellings people type.
const OPENS_AS_REPLY =
  /^(?:ok(?:ay)?|yes|yep|yeah|yup|no|nope|sure|done|pushed|committed|merged|fixed|updated|installed|restarted|connected|thanks|thank you|great|perfect|good|nice|cool|go ahead|go on|go|proceed|continue|please continue|keep going|carry on|next|now|also|and|then|but|so|again|still|actually|wait|same|haan?|han ?ji|ji|theek|thee?k|thik|accha|acha|achha|ab|aur|phir|fir|chalo|nahi+n?|bas|abhi|ho gaya|hogaya|kar diya|kardiya)(?=$|[\s,.!?:;-])/i;

const POINTS_BACK =
  /(?:^|[^\p{L}\p{N}_])(?:it|its|this|that|these|those|them|above|previous|earlier|same|again|last one|yeh|ye|yah|woh|wo|wahi|yahi|isko|usko|isse|usse|iska|uska|iski|uski|isme|usme|inko|unko|inka|unka)(?=$|[^\p{L}\p{N}_])/iu;

const CONTINUES_ACTION =
  /(?:^|[^\p{L}\p{N}_])(?:commit|push|pushed|merge|rebase|revert|undo|redo|rerun|re-run|retry|run|running|status|finished|deploy|publish)(?=$|[^\p{L}\p{N}_])/iu;

/**
 * The signs that a prompt follows up on the conversation. `known` holds the
 * words already used in it: the earlier prompts in full, the agent's last
 * answers, and the commands and files of recent tool calls.
 *
 * Words that point back or name a routine step count only in a short prompt:
 * a long one can say "this repository" or "run the tests" and still be new.
 */
export function followUpSigns(prompt: string, known: ReadonlySet<string>): FollowUpSign[] {
  const own = ownWords(prompt);
  const words = contentWords(own);
  const signs: FollowUpSign[] = [];
  if (words.size < FOLLOW_UP_RULES.minOwnWords && own.length < prompt.trim().length) signs.push("mostly_pasted");
  if (OPENS_AS_REPLY.test(own)) signs.push("opens_as_reply");
  const short = own.split(/\s+/).filter((w) => w !== "").length <= FOLLOW_UP_RULES.shortWords;
  if (short && POINTS_BACK.test(own)) signs.push("points_back");
  if (short && CONTINUES_ACTION.test(own)) signs.push("continues_action");
  let shared = 0;
  for (const word of words) if (known.has(word)) shared += 1;
  if (shared >= FOLLOW_UP_RULES.sharedWords && shared / words.size >= FOLLOW_UP_RULES.sharedShare) signs.push("shares_words");
  return signs;
}
